// @vitest-environment jsdom
/**
 * 资源的参考图管理入口已随高级视图删除（2026-12-02）：不再有行内编辑器、
 * 「挂选中素材/移除/清空」按钮。但资源本体的参考图仍然要显示、能点开预览。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import type { ResourceRecord } from '../src/workbench/records.ts'

afterEach(cleanup)

const STAMP = '2026-12-02T00:00:00.000Z'

function renderResources() {
  const host = fakeApi({
    assets: [
      {
        schemaVersion: 4, id: 'ast-1', projectId: 'prj-1', kind: 'image',
        path: '/tmp/outputs/face-a.png', bytes: 2048, createdAt: STAMP,
      },
    ] as never,
  })
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '资料库', createdAt: STAMP, updatedAt: STAMP,
  } as never)
  host.resources.push({
    schemaVersion: 1, id: 'res-1', projectId: 'prj-1', kind: 'role', name: '林萧', scope: 'project',
    createdAt: STAMP, updatedAt: STAMP, assetPath: '/tmp/outputs/face-a.png',
  } as ResourceRecord)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  return { host, view }
}

describe('剧集资源里的参考图', () => {
  it('缩略图还在，管理入口全删掉', async () => {
    const { view } = renderResources()
    const thumb = await waitFor(() => {
      const found = view.container.querySelector('[data-series-resource-row="res-1"] img.iv-ref-picker-thumb')
      expect(found).toBeTruthy()
      return found as HTMLImageElement
    })
    expect(thumb.getAttribute('src')).toBe('/outputs/face-a.png')
    for (const selector of [
      '[data-resource-expand]',
      '[data-resource-attach]',
      '[data-resource-refs-manage]',
      '[data-resource-refs-editor]',
      '[data-resource-ref]',
      '[data-resource-refs-add]',
      '[data-resource-refs-clear]',
    ]) {
      expect(view.container.querySelector(selector)).toBeNull()
    }
  })

  it('点击缩略图仍能进预览', async () => {
    const { view } = renderResources()
    const thumb = await waitFor(() => {
      const found = view.container.querySelector('[data-series-preview-resource="res-1"]')
      expect(found).toBeTruthy()
      return found as HTMLElement
    })
    fireEvent.click(thumb)
    await waitFor(() => {
      expect(view.container.querySelector('[data-preview-actions="image"]')).toBeTruthy()
    })
  })
})
