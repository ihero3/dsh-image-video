// @vitest-environment jsdom
/**
 * 一集一画布（2026-12-02）：工作流画布按顶部集选择器取当集的图，
 * 并提供「导入本集工作流」把分镜同步成当集图。
 *
 * 覆盖的是客户端联动；宿主 `workflows/sync-episode` 的幂等语义由
 * `workbench-episode-sync-export.test.ts` 钉住，这里用内存替身。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import type { EpisodeRecord } from '../src/workbench/episodes.ts'
import type { WorkflowRecord } from '../src/workbench/workflow.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

const STAMP = '2026-11-09T00:00:00.000Z'

function episode(id: string, no: number): EpisodeRecord {
  return {
    schemaVersion: 1, id, projectId: 'prj-1', no, title: `第${no}集`,
    script: { text: '', updatedAt: STAMP },
    segments: [], storyboards: [], resourceRefs: [], assetRefs: [],
    createdAt: STAMP, updatedAt: STAMP,
  }
}

function workflow(id: string, name: string, nodeCount = 0): WorkflowRecord {
  return {
    schemaVersion: 1, id, projectId: 'prj-1', name,
    nodes: Array.from({ length: nodeCount }, (_, index) => ({
      id: `n${index}`, kind: 'image-generate' as const,
      position: { x: index * 200, y: 0 }, params: { prompt: 'x' },
    })),
    edges: [], createdAt: STAMP, updatedAt: STAMP,
  }
}

async function setup(input: {
  episodes: readonly EpisodeRecord[]
  workflows?: readonly WorkflowRecord[]
}) {
  const host = fakeApi({ episodes: [...input.episodes], workflows: [...(input.workflows ?? [])] })
  host.projects.push({ schemaVersion: 1, id: 'prj-1', name: '测试剧', createdAt: STAMP, updatedAt: STAMP } as never)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  await waitFor(() => { expect(view.container.querySelector('[data-episode-select]')).toBeTruthy() })
  fireEvent.click(screen.getByRole('button', { name: en.modeWorkflow }))
  return { host, view, canvas: () => view.container.querySelector('[data-workbench-pane="paneCanvas"]') as HTMLElement }
}

describe('一集一画布', () => {
  it('进入工作流模式先取当集的图，不拿项目里第一张工作流冒充', async () => {
    const { canvas } = await setup({
      episodes: [episode('ep-1', 1), episode('ep-2', 2)],
      // 第一张是 ep-2 的图：旧逻辑取 rows[0] 会把 ep-2 的图显示在 ep-1 上
      workflows: [workflow('wfl-ep-ep-2', '第二集'), workflow('wfl-ep-ep-1', '第一集')],
    })
    await waitFor(() => {
      expect(canvas().getAttribute('data-workflow-id')).toBe('wfl-ep-ep-1')
    })
  })

  it('切换顶部集选择器，画布跟着换到那一集的图', async () => {
    const { view, canvas } = await setup({
      episodes: [episode('ep-1', 1), episode('ep-2', 2)],
      workflows: [workflow('wfl-ep-ep-1', '第一集'), workflow('wfl-ep-ep-2', '第二集')],
    })
    await waitFor(() => { expect(canvas().getAttribute('data-workflow-id')).toBe('wfl-ep-ep-1') })
    const select = view.container.querySelector('[data-episode-select]') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'ep-2' } })
    await waitFor(() => {
      expect(canvas().getAttribute('data-workflow-id')).toBe('wfl-ep-ep-2')
    })
  })

  it('当集还没导入过时给一张固定 id 空图，一键导入后画布换成同步的图', async () => {
    const { host, view, canvas } = await setup({ episodes: [episode('ep-1', 1)] })
    await waitFor(() => {
      expect(canvas().getAttribute('data-workflow-id')).toBe('wfl-ep-ep-1')
    })
    const button = view.container.querySelector('[data-workflow-import-episode="true"]') as HTMLButtonElement
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    await waitFor(() => {
      expect(host.calls).toContain('workflows/sync-episode')
      expect(canvas().getAttribute('data-workflow-id')).toBe('wfl-ep-ep-1')
    })
  })

  it('切集前把当集未落库的画布改动先写盘，不吞掉刚加的节点', async () => {
    const { host, view, canvas } = await setup({
      episodes: [episode('ep-1', 1), episode('ep-2', 2)],
      workflows: [workflow('wfl-ep-ep-1', '第一集'), workflow('wfl-ep-ep-2', '第二集')],
    })
    await waitFor(() => { expect(canvas().getAttribute('data-workflow-id')).toBe('wfl-ep-ep-1') })
    // 加一个节点后立刻切集（在 800ms 去抖自动保存触发前），验证切集路径主动落库
    // 节点库精简后 `script` 已隐藏（libraryHidden），改用节点库里仍在的 `image-generate`；
    // 这两条测的是「加节点 → 自动落库」而不是某一节点种类。
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeImageGenerate}` }))
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-save]')?.getAttribute('data-workflow-save')).toBe('dirty')
    })
    const select = view.container.querySelector('[data-episode-select]') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'ep-2' } })
    await waitFor(() => {
      expect(canvas().getAttribute('data-workflow-id')).toBe('wfl-ep-ep-2')
      const first = host.workflows.find(row => row.id === 'wfl-ep-ep-1')
      expect(first?.nodes).toHaveLength(1)
    })
  })

  it('当前图有节点时一键导入先确认，取消则不调用同步', async () => {
    const { host, view, canvas } = await setup({
      episodes: [episode('ep-1', 1)],
      workflows: [workflow('wfl-ep-ep-1', '第一集', 2)],
    })
    await waitFor(() => { expect(canvas().getAttribute('data-workflow-id')).toBe('wfl-ep-ep-1') })
    fireEvent.click(view.container.querySelector('[data-workflow-import-episode="true"]') as HTMLElement)
    const cancel = view.container.querySelector('[data-workflow-replace-cancel="true"]') as HTMLElement
    expect(cancel).toBeTruthy()
    fireEvent.click(cancel)
    await waitFor(() => {
      expect(host.calls).not.toContain('workflows/sync-episode')
    })
  })
})
