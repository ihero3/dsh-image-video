// @vitest-environment jsdom
/**
 * 资源面板简化（2026-12-02）：高级「分类与重绘计划」、类型分栏、新建资源、
 * 行内参考图管理全部移除。留下的只有「剧集资源 / 本集已选」两张同款列表。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import type { ResourceRecord } from '../src/workbench/records.ts'

afterEach(cleanup)

const STAMP = '2026-12-02T00:00:00.000Z'

/** 一部剧 + 一条带参考图的资源；没有集时默认显示剧集资源列表。 */
async function renderResources() {
  const host = fakeApi()
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '测试剧', createdAt: STAMP, updatedAt: STAMP,
  } as never)
  host.resources.push({
    schemaVersion: 1, id: 'res-1', projectId: 'prj-1', kind: 'role', name: '女主', scope: 'project',
    createdAt: STAMP, updatedAt: STAMP, assetPaths: ['/tmp/outputs/a.png'],
  } as ResourceRecord)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  await waitFor(() => {
    expect(view.container.querySelector('[data-series-resource-row="res-1"]')).toBeTruthy()
  })
  return { host, view }
}

describe('资源面板只留列表', () => {
  it('高级开关、类型分栏、新建与参考图管理都不再出现', async () => {
    const { view } = await renderResources()
    const pane = view.container.querySelector('[data-workbench-pane="paneResources"]') as HTMLElement
    for (const selector of [
      '[data-resource-folders-toggle]',
      '[data-res-folders]',
      '[data-resource-tab]',
      '[data-resource-create]',
      '[data-resource-row]',
      '[data-resource-expand]',
      '[data-resource-refs-manage]',
      '[data-resource-refs-editor]',
    ]) {
      expect(pane.querySelector(selector)).toBeNull()
    }
    expect(pane.textContent).not.toContain('高级：分类与重绘计划')
  })

  it('剧集资源行仍然有缩略图和分类下拉', async () => {
    const { view } = await renderResources()
    const row = view.container.querySelector('[data-series-resource-row="res-1"]') as HTMLElement
    expect((row.querySelector('img.iv-ref-picker-thumb') as HTMLImageElement).getAttribute('src'))
      .toBe('/outputs/a.png')
    const select = row.querySelector('[data-series-resource-category="res-1"]') as HTMLSelectElement
    expect(select).toBeTruthy()
    expect(select.value).toBe('ungrouped')
  })
})
