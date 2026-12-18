// @vitest-environment jsdom
/**
 * `A31/A48` 导出预设：宿主三端点对界面可达（D3 断链修复的门禁）。
 *
 * 两层断言缺一不可：
 * 1. `createWorkbenchApi` + 假 rpc 钉住 endpoint/payload——内存替身证明不了映射对不对；
 * 2. 真界面钉住"列得出、应用得上、存得进、删得掉"——宿主有端点但 UI 没入口正是断链本身。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { createWorkbenchApi } from '../src/client/api.ts'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

function machine(reply: (endpoint: string, payload: Record<string, unknown>) => unknown) {
  const calls: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
  const api = createWorkbenchApi({
    rpc: {
      call: async (_channel: string, endpoint: string, payload: Record<string, unknown>) => {
        calls.push({ endpoint, payload })
        return reply(endpoint, payload)
      },
    },
  } as never)
  return { api, calls }
}

async function renderTimeline() {
  const host = fakeApi({
    assets: [{
      schemaVersion: 1, id: 'ast-v', projectId: 'prj-1', kind: 'video',
      path: '/tmp/outputs/clip.mp4', bytes: 1024, createdAt: '2026-10-16T00:00:00.000Z',
    }],
  })
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '导出项目',
    createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
  })
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
  await waitFor(() => { expect(view.container.querySelector('[data-timeline-lane="video"]')).toBeTruthy() })
  return { host, view }
}

describe('presets/* 端点映射（假 rpc）', () => {
  it('列 / 存 / 删打到正确端点，载荷原样透传，save 回执补 custom', async () => {
    const listed = { id: 'douyin-vertical', name: '抖音竖屏', width: 1080, height: 1920, frameRate: 30, custom: false }
    const { api, calls } = machine(endpoint => {
      if (endpoint === 'presets/list') return { ok: true, value: { presets: [listed] } }
      if (endpoint === 'presets/save') return {
        ok: true,
        value: { preset: { id: 'preset-1', name: '我的方图', width: 1080, height: 1080, frameRate: 30 } },
      }
      return { ok: true, value: { removed: true } }
    })

    expect(await api.listExportPresets()).toEqual([listed])
    const saved = await api.saveExportPreset({
      name: '我的方图', width: 1080, height: 1080, frameRate: 30, bitrateKbps: 8000,
    })
    // 宿主 save 回执是 ExportPresetRecord（没有 custom），客户端补齐成统一视图
    expect(saved).toMatchObject({ id: 'preset-1', custom: true })
    expect(await api.removeExportPreset('preset-1')).toBe(true)

    expect(calls).toEqual([
      { endpoint: 'presets/list', payload: {} },
      {
        endpoint: 'presets/save',
        payload: { name: '我的方图', width: 1080, height: 1080, frameRate: 30, bitrateKbps: 8000 },
      },
      { endpoint: 'presets/remove', payload: { id: 'preset-1' } },
    ])
  })
})

describe('导出预设界面闭环', () => {
  it('列得出内置预设；选中后写精确规格并把档位切到「沿用」，预览当场对得上', async () => {
    const { host, view } = await renderTimeline()
    const select = await waitFor(() => {
      const found = view.container.querySelector('[data-timeline-export-preset-select]') as HTMLSelectElement | null
      expect(found).toBeTruthy()
      expect(found !== null && found.options.length > 1).toBe(true)
      return found as HTMLSelectElement
    })
    expect(host.calls).toContain('presets/list')

    // 竖屏预设：若档位还是 landscape 会被重算回横屏，正好钉住「沿用」这一跳
    fireEvent.change(select, { target: { value: 'douyin-vertical' } })
    await waitFor(() => {
      const spec = view.container.querySelector('[data-timeline-export-spec]') as HTMLElement | null
      expect(spec?.textContent).toContain('1080×1920')
    })
    expect((view.container.querySelector('[data-timeline-export-aspect]') as HTMLSelectElement).value).toBe('')
    expect((view.container.querySelector('[data-timeline-export-resolution]') as HTMLSelectElement).value).toBe('default')

    // 精确规格经既有去抖落库，不是只在界面上显示
    await waitFor(() => {
      expect(host.timelines[0]?.exportFormat).toMatchObject({ width: 1080, height: 1920, frameRate: 30, bitrateKbps: 8000 })
    })
  })

  it('当前规格存成自定义预设后下拉多一条，删除按钮随后消失', async () => {
    const { host, view } = await renderTimeline()
    const select = await waitFor(() => view.container.querySelector('[data-timeline-export-preset-select]') as HTMLSelectElement | null)
    expect(select).toBeTruthy()
    const before = (select as HTMLSelectElement).options.length

    fireEvent.change(view.container.querySelector('[data-timeline-export-preset-name]') as HTMLInputElement, {
      target: { value: '我的方图' },
    })
    fireEvent.click(view.container.querySelector('[data-timeline-export-preset-save]') as HTMLElement)

    await waitFor(() => {
      expect(host.calls).toContain('presets/save')
      const after = view.container.querySelector('[data-timeline-export-preset-select]') as HTMLSelectElement
      expect(after.options.length).toBe(before + 1)
    })
    expect(host.exportPresets.some(preset => preset.name === '我的方图')).toBe(true)

    const remove = await waitFor(() => {
      const found = view.container.querySelector('[data-timeline-export-preset-remove]') as HTMLElement | null
      expect(found).toBeTruthy()
      return found as HTMLElement
    })
    fireEvent.click(remove)
    await waitFor(() => {
      expect(host.calls).toContain('presets/remove')
      expect(host.exportPresets.some(preset => preset.name === '我的方图')).toBe(false)
    })
  })
})
