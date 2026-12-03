// @vitest-environment jsdom
/**
 * 「剧集资源」页签：本剧所有资源（包括备用资源）与老素材引用合成一张列表；
 * 分类下拉在本集与本剧之间双向同步；高级分类/重绘面板完全移除。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import type { EpisodeRecord } from '../src/workbench/episodes.ts'
import type { ResourceRecord } from '../src/workbench/records.ts'

afterEach(cleanup)

const STAMP = '2026-12-02T00:00:00.000Z'

function resource(id: string, name: string, kind: ResourceRecord['kind'] = 'role'): ResourceRecord {
  return {
    schemaVersion: 1, id, projectId: 'prj-1', kind, name, scope: 'project',
    createdAt: STAMP, updatedAt: STAMP,
  } as ResourceRecord
}

function episode(id: string, refs: string[] = []): EpisodeRecord {
  return {
    schemaVersion: 1, id, projectId: 'prj-1', no: 0, title: '第0集',
    script: { text: '', updatedAt: STAMP },
    segments: [], storyboards: [],
    resourceRefs: refs.map((resourceId, index) => ({
      resourceId, category: 'role' as const, order: index + 1,
    })),
    assetRefs: [], createdAt: STAMP, updatedAt: STAMP,
  }
}

function setup() {
  const host = fakeApi({ episodes: [episode('ep-1', ['res-used'])] })
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '测试剧', createdAt: STAMP, updatedAt: STAMP,
  } as never)
  host.resources.push(
    resource('res-used', '已用角色'),
    resource('res-spare', '备用场景', 'scene'),
    resource('res-prop', '备用道具', 'prop'),
  )
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  return { host, view }
}

function setupSharedResource() {
  const host = fakeApi({
    episodes: [episode('ep-1', ['res-1']), episode('ep-2', ['res-1'])],
  })
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '测试剧', createdAt: STAMP, updatedAt: STAMP,
  } as never)
  host.resources.push(resource('res-1', '共享资源'))
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  return { host, view }
}

async function openSeriesTab(view: ReturnType<typeof render>) {
  await waitFor(() => {
    expect(view.container.querySelector('[data-episode-resource-view="all"]')).not.toBeNull()
  })
  fireEvent.click(view.container.querySelector('[data-episode-resource-view="all"]') as HTMLElement)
  await waitFor(() => {
    expect(view.container.querySelector('[data-series-resources]')).not.toBeNull()
  })
}

describe('剧集资源列表', () => {
  it('页签叫「剧集资源」，默认是一张和本集已选同款的列表', async () => {
    const { view } = setup()
    const tab = await waitFor(() => {
      const node = view.container.querySelector('[data-episode-resource-view="all"]') as HTMLElement
      expect(node).not.toBeNull()
      return node
    })
    expect(tab.textContent).toContain(en.episodeResourcesAll)
    await openSeriesTab(view)

    const pane = view.container.querySelector('[data-workbench-pane="paneResources"]') as HTMLElement
    expect(pane.querySelector('[data-resource-tab]')).toBeNull()
    expect(pane.querySelectorAll('[data-series-resource-row]')).toHaveLength(3)
    const spare = pane.querySelector('[data-series-resource-row="res-spare"]') as HTMLElement
    expect(spare.classList.contains('iv-row')).toBe(true)
    expect(spare.querySelector('.iv-chip')?.textContent).toContain(en.kindScene)
    expect(spare.textContent).toContain('备用场景')
  })

  it('没有被任何集使用的资源也留在列表里，可以加进本集', async () => {
    const { view } = setup()
    await openSeriesTab(view)
    const pane = view.container.querySelector('[data-workbench-pane="paneResources"]') as HTMLElement
    expect(pane.textContent).toContain('备用道具')

    const add = pane.querySelector('[data-episode-add-resource="res-spare"]') as HTMLElement
    expect(add).not.toBeNull()
    fireEvent.click(add)
    await waitFor(() => {
      expect(pane.querySelector('[data-episode-add-resource="res-spare"]')).toBeNull()
    })
    expect(pane.querySelector('[data-episode-add-resource="res-used"]')).toBeNull()
  })

  it('资源引用的 mp4 即使没登记进素材库，也按视频预览而不是图片', async () => {
    const { host, view } = setup()
    host.resources.push({
      ...resource('res-video', '备用视频', 'prop'),
      assetPath: '/tmp/outputs/clip.mp4',
    } as ResourceRecord)
    await openSeriesTab(view)
    const pane = view.container.querySelector('[data-workbench-pane="paneResources"]') as HTMLElement
    const preview = pane.querySelector('[data-series-preview-resource="res-video"]') as HTMLElement
    expect(preview).not.toBeNull()
    fireEvent.click(preview)
    await waitFor(() => {
      expect(view.container.querySelector('[data-preview-video-thumb]')).not.toBeNull()
    })
    fireEvent.click(view.container.querySelector('[data-preview-play]') as HTMLElement)
    await waitFor(() => {
      const video = view.container.querySelector('[data-dock-preview] video') as HTMLVideoElement
      expect(video).not.toBeNull()
      expect(video.hasAttribute('controls')).toBe(true)
      expect(video.getAttribute('src')).toContain('clip.mp4')
    })
  })

  it('从素材加入本集时同步登记到本剧资源', async () => {
    const host = fakeApi({
      episodes: [episode('ep-1')],
      assets: [{
        schemaVersion: 4, id: 'ast-1', projectId: 'prj-1', kind: 'video',
        path: '/tmp/outputs/new-clip.mp4', bytes: 2048, createdAt: STAMP,
      }] as never,
    })
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '测试剧', createdAt: STAMP, updatedAt: STAMP,
    } as never)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    const add = await waitFor(() => {
      const node = view.container.querySelector('[data-episode-add-asset="ast-1"]')
      expect(node).toBeTruthy()
      return node as HTMLElement
    })
    fireEvent.click(add)

    const created = await waitFor(() => {
      const found = host.resources.find(item => item.assetPath === '/tmp/outputs/new-clip.mp4')
      expect(found).toBeTruthy()
      return found!
    })
    expect(created.kind).toBe('scene')
    expect(created.name).toBe('new-clip.mp4')
    await waitFor(() => {
      expect(view.container.querySelector(`[data-episode-resource-ref="${created.id}"]`)).toBeTruthy()
      expect(view.container.querySelector('[data-episode-asset-ref="ast-1"]')).toBeNull()
    })
    await openSeriesTab(view)
    expect(view.container.querySelector(`[data-series-resource-row="${created.id}"]`)).toBeTruthy()
  })

  it('本集改分类，本剧资源与其它集的同文件引用一起变', async () => {
    const { host, view } = setupSharedResource()
    const row = await waitFor(() => {
      const node = view.container.querySelector('[data-episode-resource-ref="res-1"]')
      expect(node).toBeTruthy()
      return node as HTMLElement
    })
    fireEvent.change(row.querySelector('select') as HTMLSelectElement, { target: { value: 'scene' } })
    await waitFor(() => {
      expect(host.resources[0]?.folder).toBe('scene')
      expect(host.episodes.every(ep => ep.resourceRefs[0]?.category === 'scene')).toBe(true)
    })
    await openSeriesTab(view)
    expect((view.container.querySelector('[data-series-resource-category="res-1"]') as HTMLSelectElement).value)
      .toBe('scene')
  })

  it('剧集资源改分类，反向同步所有集', async () => {
    const { host, view } = setupSharedResource()
    await openSeriesTab(view)
    const select = view.container.querySelector('[data-series-resource-category="res-1"]') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'prop' } })
    await waitFor(() => {
      expect(host.resources[0]?.folder).toBe('prop')
      expect(host.episodes.every(ep => ep.resourceRefs[0]?.category === 'prop')).toBe(true)
    })
    fireEvent.click(view.container.querySelector('[data-episode-resource-view="selected"]') as HTMLElement)
    await waitFor(() => {
      const row = view.container.querySelector('[data-episode-resource-ref="res-1"]') as HTMLElement
      expect((row.querySelector('select') as HTMLSelectElement).value).toBe('prop')
    })
  })

  it('搜索框按名称过滤；高级分类与重绘面板不再存在', async () => {
    const { view } = setup()
    await openSeriesTab(view)
    const filter = view.container.querySelector('[data-resource-filter]') as HTMLInputElement
    fireEvent.change(filter, { target: { value: '备用' } })
    await waitFor(() => {
      const pane = view.container.querySelector('[data-workbench-pane="paneResources"]') as HTMLElement
      expect(pane.querySelectorAll('[data-series-resource-row]')).toHaveLength(2)
    })
    expect(view.container.querySelector('[data-resource-folders-toggle]')).toBeNull()
    expect(view.container.querySelector('[data-res-folders]')).toBeNull()
    expect(view.container.querySelector('[data-resource-tab]')).toBeNull()
  })
})
