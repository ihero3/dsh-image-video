// @vitest-environment jsdom
/**
 * R1 / A86 断链修复门禁：`timelines/duplicate`（整条复制为副本）此前宿主端点、
 * store、纯函数、文档、测试五层齐全，但 UI 与 agent 零调用——文档说有、用户够不着。
 *
 * 两层断言缺一不可：
 * 1. `createWorkbenchApi` + 假 rpc 钉住 endpoint/payload——内存替身证明不了映射对不对；
 * 2. 真界面钉住"点得到、副本进列表、视图切到副本、原时间轴不动"。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { createWorkbenchApi } from '../src/client/api.ts'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

afterEach(cleanup)

const STAMP = '2026-10-16T00:00:00.000Z'

function timeline(): TimelineRecord {
  return {
    schemaVersion: 1, id: 'tml-1', projectId: 'prj-1', name: '主片', frameRate: 30,
    tracks: [{
      id: 'v1', kind: 'video',
      clips: [{ id: 'c1', assetPath: 'a.mp4', startMs: 0, durationMs: 2000 }],
    }],
    burnSubtitles: false, createdAt: STAMP, updatedAt: STAMP,
  }
}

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

describe('timelines/duplicate 端点映射（假 rpc）', () => {
  it('打到 timelines/duplicate，载荷原样透传，回执取 timeline', async () => {
    const copy = { ...timeline(), id: 'tml-2', name: '主片 副本' }
    const { api, calls } = machine(endpoint => {
      if (endpoint === 'timelines/duplicate') return { ok: true, value: { timeline: copy } }
      throw new Error(`unexpected endpoint: ${endpoint}`)
    })

    const record = await api.duplicateTimeline({ timelineId: 'tml-1', name: '主片 副本' })
    expect(record.id).toBe('tml-2')
    expect(calls).toEqual([{ endpoint: 'timelines/duplicate', payload: { timelineId: 'tml-1', name: '主片 副本' } }])
  })

  it('不带 name 时载荷不含字段（宿主按「原名 副本」去重命名）', async () => {
    const { api, calls } = machine(() => ({ ok: true, value: { timeline: { ...timeline(), id: 'tml-2' } } }))
    await api.duplicateTimeline({ timelineId: 'tml-1' })
    expect(calls[0]).toEqual({ endpoint: 'timelines/duplicate', payload: { timelineId: 'tml-1' } })
  })
})

describe('时间轴复制 UI（真界面）', () => {
  async function renderWithTimeline() {
    const host = fakeApi({ timelines: [timeline()] })
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '复制项目',
      createdAt: STAMP, updatedAt: STAMP,
    } as never)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-lane="video"]')).toBeTruthy() })
    return { host, view }
  }

  const select = (container: HTMLElement): HTMLSelectElement =>
    container.querySelector<HTMLSelectElement>('[data-timeline-select="true"]')!
  const duplicateButton = (container: HTMLElement): HTMLElement =>
    container.querySelector<HTMLElement>('[data-timeline-duplicate="true"]')!

  it('单条时间轴时切换器与复制按钮都渲染', async () => {
    const { view } = await renderWithTimeline()
    expect(select(view.container).options.length).toBe(1)
    expect(duplicateButton(view.container)).toBeTruthy()
  })

  it('点复制：打到 duplicate 端点、副本进列表、视图切到副本、原时间轴不动', async () => {
    const { host, view } = await renderWithTimeline()
    fireEvent.click(duplicateButton(view.container))

    await waitFor(() => { expect(host.calls).toContain('timelines/duplicate') })
    const selector = select(view.container)
    await waitFor(() => { expect(selector.options.length).toBe(2) })
    await waitFor(() => { expect(selector.value).not.toBe('tml-1') })

    // 视图真的切到了副本：副本片段 id 重生成、素材路径共享（A86 语义）
    const active = host.timelines.find(row => row.id === selector.value)!
    expect(active.name).toBe('主片 副本')
    const copyClip = active.tracks.find(track => track.kind === 'video')!.clips[0]!
    const sourceClip = host.timelines.find(row => row.id === 'tml-1')!.tracks.find(track => track.kind === 'video')!.clips[0]!
    expect(copyClip.id).not.toBe(sourceClip.id)
    expect(copyClip.assetPath).toBe(sourceClip.assetPath)

    // 成功提示如实说明原时间轴未动（用 CSS 限定提示条——getByText 会同时命中下拉选项）
    await waitFor(() => {
      const bar = document.querySelector('.iv-notice')
      expect(bar?.textContent ?? '').toContain('主片 副本')
    })
    // 原时间轴仍在列表里可选
    expect([...selector.options].map(option => option.text)).toContain('主片')
  })

  it('切换器选回原时间轴，视图跟着切回', async () => {
    const { host, view } = await renderWithTimeline()
    fireEvent.click(duplicateButton(view.container))
    await waitFor(() => { expect(select(view.container).options.length).toBe(2) })

    fireEvent.change(select(view.container), { target: { value: 'tml-1' } })
    await waitFor(() => { expect(select(view.container).value).toBe('tml-1') })
    await waitFor(() => {
      const active = host.timelines.find(row => row.id === 'tml-1')!
      expect(active.name).toBe('主片')
    })
  })
})
