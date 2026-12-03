// @vitest-environment jsdom
/**
 * 精简后的剧集资源列表：面板标题跟当前剧集走，搜索仍按名称/备注匹配，
 * 参考图缩略图可点开预览；行内编辑 / 使用记录 / "用选中素材"等入口已删除。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import type { ResourceRecord } from '../src/workbench/records.ts'

afterEach(cleanup)

const STAMP = '2026-11-03T00:00:00.000Z'

function resource(id: string, name: string, extra: Partial<ResourceRecord> = {}): ResourceRecord {
  return {
    schemaVersion: 1, id, projectId: 'prj-1', kind: 'role', name, scope: 'project',
    createdAt: STAMP, updatedAt: STAMP, ...extra,
  } as ResourceRecord
}

async function renderLibrary() {
  const host = fakeApi()
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '测试剧', createdAt: STAMP, updatedAt: STAMP,
  } as never)
  host.resources.push(
    resource('res-1', '女主', {
      note: '短发，红裙',
      assetPaths: ['/tmp/outputs/a.png', '/tmp/outputs/b.png'],
    }),
    resource('res-2', '路人', { note: '长发' }),
  )
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  await waitFor(() => {
    expect(view.container.querySelector('[data-series-resource-row="res-1"]')).toBeTruthy()
  })
  return { host, view }
}

describe('剧集资源列表', () => {
  it('面板标题跟当前剧集走', async () => {
    const { view } = await renderLibrary()
    const title = view.container.querySelector('[data-resource-pane-title]') as HTMLElement
    expect(title.textContent).toBe(en.paneResourcesNamed.replace('{series}', '测试剧'))
  })

  it('按名称与备注过滤，空态可一键清空', async () => {
    const { view } = await renderLibrary()
    const filter = view.container.querySelector('[data-resource-filter]') as HTMLInputElement
    expect(filter.getAttribute('aria-label')).toBe(en.resourceFilterPlaceholder)

    fireEvent.change(filter, { target: { value: '短发' } })
    await waitFor(() => {
      expect(view.container.querySelector('[data-series-resource-row="res-2"]')).toBeNull()
      expect(view.container.querySelector('[data-series-resource-row="res-1"]')).toBeTruthy()
    })
    fireEvent.change(filter, { target: { value: '不存在的人' } })
    await waitFor(() => {
      expect(view.container.querySelector('[data-series-resources-empty="true"]')).toBeTruthy()
    })
    expect(view.container.textContent).toContain(en.resourceFilterEmpty)
    fireEvent.click(view.container.querySelector('[data-resource-filter-clear]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-series-resource-row="res-2"]')).toBeTruthy()
    })
  })

  it('首张参考图可点开预览，高级编辑入口不再出现', async () => {
    const { view } = await renderLibrary()
    const thumb = await waitFor(() => {
      const node = view.container.querySelector('[data-series-preview-resource="res-1"]')
      expect(node).toBeTruthy()
      return node as HTMLElement
    })
    fireEvent.click(thumb)
    await waitFor(() => {
      const preview = view.container.querySelector('[data-workbench-pane="panePreview"] img') as HTMLImageElement
      expect(preview.getAttribute('src')).toContain('a.png')
    })
    for (const selector of [
      '[data-resource-expand]',
      '[data-resource-edit]',
      '[data-resource-meta-editor]',
      '[data-resource-use-selected]',
    ]) {
      expect(view.container.querySelector(selector)).toBeNull()
    }
  })
})
