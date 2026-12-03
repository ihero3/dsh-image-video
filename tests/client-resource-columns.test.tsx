// @vitest-environment jsdom
/**
 * 资源面板不再按角色/场景/道具分栏（2026-12-02）：一张剧集资源列表显示全部类型，
 * 新建资源的入口也随高级视图一起移除；搜索框仍按名称/备注过滤。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import type { ResourceRecord } from '../src/workbench/records.ts'

afterEach(cleanup)

const STAMP = '2026-12-02T00:00:00.000Z'

function resource(id: string, kind: ResourceRecord['kind'], name: string): ResourceRecord {
  return {
    schemaVersion: 1, id, projectId: 'prj-1', kind, name, scope: 'project',
    createdAt: STAMP, updatedAt: STAMP,
  }
}

function renderResources() {
  const host = fakeApi()
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '物料项目', createdAt: STAMP, updatedAt: STAMP,
  } as never)
  host.resources.push(
    resource('res-r1', 'role', '林萧'),
    resource('res-s1', 'scene', '雨夜街道'),
    resource('res-p1', 'prop', '旧相机'),
    resource('res-v1', 'voice', '低沉男声'),
  )
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  return { host, view }
}

/** 剧集资源列表里当前可见的资源名。 */
function visibleResourceNames(view: ReturnType<typeof render>): string[] {
  return [...view.container.querySelectorAll('[data-series-resource-row] .iv-row-main')]
    .map(row => row.textContent ?? '')
}

describe('剧集资源是一张列表', () => {
  it('不再有类型分栏，所有 kind 同屏展示', async () => {
    const { view } = renderResources()
    await waitFor(() => { expect(visibleResourceNames(view)).toHaveLength(4) })
    const pane = view.container.querySelector('[data-workbench-pane="paneResources"]') as HTMLElement
    expect(pane.querySelector('[data-resource-tab]')).toBeNull()
    expect(pane.querySelector('[data-resource-create]')).toBeNull()
    expect(pane.querySelector('[data-resource-name]')).toBeNull()
    expect(visibleResourceNames(view).join('|')).toContain('林萧')
    expect(visibleResourceNames(view).join('|')).toContain('雨夜街道')
    expect(visibleResourceNames(view).join('|')).toContain('低沉男声')
  })

  it('搜索框按名称过滤，清空后恢复', async () => {
    const { view } = renderResources()
    await waitFor(() => { expect(visibleResourceNames(view)).toHaveLength(4) })
    fireEvent.change(view.container.querySelector('[data-resource-filter]') as HTMLElement, {
      target: { value: '苏晚' },
    })
    await waitFor(() => { expect(visibleResourceNames(view)).toHaveLength(0) })
    fireEvent.change(view.container.querySelector('[data-resource-filter]') as HTMLElement, {
      target: { value: '雨夜' },
    })
    await waitFor(() => {
      expect(visibleResourceNames(view)).toEqual(['雨夜街道'])
    })
    fireEvent.change(view.container.querySelector('[data-resource-filter]') as HTMLElement, {
      target: { value: '' },
    })
    await waitFor(() => { expect(visibleResourceNames(view)).toHaveLength(4) })
  })
})
