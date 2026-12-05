// @vitest-environment jsdom
/**
 * `P0-2` 对话式计划卡：计划阶段零花费、参数只来自明确表达、确认后才执行。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Workbench } from '../src/client/Workbench.tsx'
import { createWorkbenchApi } from '../src/client/api.ts'
import { en } from '../src/client/locales.ts'
import type { WorkflowRunRecord } from '../src/workbench/workflow.ts'
import { cleanup, clientProps, fakeApi, fireEvent, render, screen, waitFor } from './client-fake-api.ts'

afterEach(cleanup)

function renderScriptPage() {
  const host = fakeApi()
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '雨夜',
    createdAt: '2026-12-04T00:00:00.000Z', updatedAt: '2026-12-04T00:00:00.000Z',
  })
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(screen.getByRole('button', { name: en.modeScript }))
  return { host, view }
}

async function fillScript(view: ReturnType<typeof renderScriptPage>['view'], text: string): Promise<void> {
  const input = await waitFor(() => {
    const found = view.container.querySelector<HTMLTextAreaElement>('[data-pipeline-script="true"]')
    expect(found).toBeTruthy()
    return found as HTMLTextAreaElement
  })
  fireEvent.change(input, { target: { value: text } })
}

describe('P0-2 对话式计划卡', () => {
  it('生成计划只调 pipelines/compose，不碰付费生成；确认后才执行', async () => {
    const { host, view } = renderScriptPage()
    await fillScript(view, '雨夜。男人撑伞走过巷口。车灯亮起。')
    const details = view.container.querySelector<HTMLDetailsElement>('[data-pipeline-plan-details="true"]')
    expect(details).toBeTruthy()
    if (details !== null) details.open = true

    fireEvent.change(view.container.querySelector('[data-pipeline-intent-input="true"]') as HTMLTextAreaElement, {
      target: { value: '把这段剧本做成 30 秒竖屏成片' },
    })
    fireEvent.click(view.container.querySelector('[data-pipeline-intent-compose="true"]') as HTMLButtonElement)

    await waitFor(() => {
      expect(view.container.querySelector('[data-pipeline-intent-plan="true"]')).toBeTruthy()
    })
    expect(host.calls).toContain('pipelines/compose')
    expect(host.calls).not.toContain('media/generate')
    expect(view.container.querySelector('[data-pipeline-intent-recognized="true"]')?.textContent)
      .toContain('9:16')
    expect(view.container.querySelector('[data-pipeline-intent-recognized="true"]')?.textContent)
      .toContain('每镜 10 秒')
    expect(view.container.querySelector('[data-pipeline-intent-budget="true"]')?.textContent)
      .toContain('8')

    fireEvent.click(view.container.querySelector('[data-pipeline-intent-run="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(host.calls).toContain('workflows/run') })
  })

  it('没有剧本时不发编排请求', async () => {
    const { host, view } = renderScriptPage()
    // 等剧本卡挂载（项目加载完成后按钮才可用），否则点的是还没接线的按钮
    await fillScript(view, '')
    const details = view.container.querySelector<HTMLDetailsElement>('[data-pipeline-plan-details="true"]')
    if (details !== null) details.open = true
    fireEvent.click(view.container.querySelector('[data-pipeline-intent-compose="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.textContent).toContain(en.pipelinePlanNoScript) })
    expect(host.calls).not.toContain('pipelines/compose')
  })

  it('失败记录可只重跑失败节点：run.only + exactOnly，不走 retryRun', async () => {
    const { host, view } = renderScriptPage()
    await fillScript(view, '雨夜。男人撑伞走过巷口。')
    const failedRun: WorkflowRunRecord = {
      schemaVersion: 1, id: 'run-failed', workflowId: 'wfl-1', projectId: 'prj-1',
      status: 'failed', graph: { nodes: [], edges: [] },
      startedAt: '2026-12-05T00:00:00.000Z',
      nodeRuns: [
        { nodeId: 'shot-2', kind: 'image-generate', status: 'failed', startedAt: '2026-12-05T00:00:01.000Z', error: 'quota' },
        { nodeId: 'shot-1', kind: 'image-generate', status: 'succeeded', startedAt: '2026-12-05T00:00:02.000Z' },
      ],
    }
    host.api.listRuns = async () => [failedRun]
    const details = view.container.querySelector<HTMLDetailsElement>('[data-pipeline-plan-details="true"]')
    if (details !== null) details.open = true
    fireEvent.change(view.container.querySelector('[data-pipeline-intent-input="true"]') as HTMLTextAreaElement, {
      target: { value: '把这段剧本做成竖屏成片' },
    })
    fireEvent.click(view.container.querySelector('[data-pipeline-intent-compose="true"]') as HTMLButtonElement)
    const resume = await waitFor(() => {
      const found = view.container.querySelector<HTMLButtonElement>('[data-pipeline-intent-resume-exact="run-failed"]')
      expect(found).toBeTruthy()
      return found as HTMLButtonElement
    })

    fireEvent.click(resume)
    await waitFor(() => {
      expect(host.runPayloads.at(-1)).toEqual({ workflowId: 'wfl-1', only: ['shot-2'], exactOnly: true })
    })
    expect(host.calls).not.toContain('workflows/run-retry')
  })

  it('成功后可把产物铺成时间轴并起导出：先 saveTimeline 再 renderTimeline', async () => {
    const { host, view } = renderScriptPage()
    await fillScript(view, '雨夜。男人撑伞走过巷口。车灯亮起。月色很冷。')
    const succeededRun: WorkflowRunRecord = {
      schemaVersion: 1, id: 'run-ok', workflowId: 'wfl-1', projectId: 'prj-1',
      status: 'succeeded', startedAt: '2026-12-05T00:00:00.000Z',
      graph: {
        nodes: [
          { id: 'shot1-video', kind: 'video-generate', position: { x: 0, y: 0 }, params: { shotId: 'pipe-shot-1' } },
          { id: 'shot2-video', kind: 'video-generate', position: { x: 0, y: 0 }, params: { shotId: 'pipe-shot-2' } },
        ],
        edges: [],
      },
      nodeRuns: [
        {
          nodeId: 'shot1-video', kind: 'video-generate', status: 'succeeded',
          startedAt: '2026-12-05T00:00:01.000Z', outputPath: 'outputs/shot1.mp4',
        },
        {
          nodeId: 'shot2-video', kind: 'video-generate', status: 'succeeded',
          startedAt: '2026-12-05T00:00:02.000Z', outputPath: 'outputs/shot2.mp4',
        },
      ],
    }
    host.api.listRuns = async () => [succeededRun]
    const details = view.container.querySelector<HTMLDetailsElement>('[data-pipeline-plan-details="true"]')
    if (details !== null) details.open = true
    fireEvent.click(view.container.querySelector('[data-pipeline-intent-compose="true"]') as HTMLButtonElement)

    const deliver = await waitFor(() => {
      const found = view.container.querySelector<HTMLButtonElement>('[data-pipeline-intent-deliver="true"]')
      expect(found).toBeTruthy()
      expect(found?.disabled).toBe(false)
      return found as HTMLButtonElement
    })
    fireEvent.click(deliver)
    await waitFor(() => {
      expect(view.container.querySelector('[data-pipeline-intent-delivered]')).toBeTruthy()
    })
    expect(host.calls).toContain('timelines/save')
    expect(host.calls).toContain('timelines/render')
    expect(host.calls.indexOf('timelines/save')).toBeLessThan(host.calls.indexOf('timelines/render'))
    const saved = host.timelines.at(-1)
    expect(saved?.tracks[0]?.clips.map(clip => [clip.shotId, clip.assetPath])).toEqual([
      ['pipe-shot-1', 'outputs/shot1.mp4'],
      ['pipe-shot-2', 'outputs/shot2.mp4'],
    ])
  })

  it('no successful output keeps the delivery button disabled', async () => {
    const { host, view } = renderScriptPage()
    await fillScript(view, '雨夜。男人撑伞走过巷口。')
    host.api.listRuns = async () => []
    const details = view.container.querySelector<HTMLDetailsElement>('[data-pipeline-plan-details="true"]')
    if (details !== null) details.open = true
    fireEvent.click(view.container.querySelector('[data-pipeline-intent-compose="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelector('[data-pipeline-intent-plan="true"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-pipeline-intent-delivery="true"]')).toBeNull()
    expect(host.calls).not.toContain('timelines/save')
    expect(host.calls).not.toContain('timelines/render')
  })

  it('timeline save/render endpoints are bound at the transport level', async () => {
    const endpoints: Array<{ endpoint: string; payload: unknown }> = []
    const api = createWorkbenchApi({
      rpc: {
        call: async (_channel: string, endpoint: string, payload: unknown) => {
          endpoints.push({ endpoint, payload })
          return { ok: true, value: endpoint === 'timelines/save' ? { timeline: { id: 'tml-9' } } : { render: { id: 'render-9' } } }
        },
      },
    } as never)
    const timeline = await api.saveTimeline({ projectId: 'prj-1', name: '成片', tracks: [] })
    await api.renderTimeline(timeline.id, 'prj-1')
    expect(endpoints.map(entry => entry.endpoint)).toEqual(['timelines/save', 'timelines/render'])
    expect(endpoints[1]?.payload).toEqual({ timelineId: 'tml-9', projectId: 'prj-1' })
  })

  it('binds run.only + exactOnly to workflows/run at the transport level', async () => {
    // 替身只证明界面调了 api.runWorkflow；端点/载荷写错时界面用例仍会全绿。
    const endpoints: Array<{ endpoint: string; payload: unknown }> = []
    const api = createWorkbenchApi({
      rpc: {
        call: async (_channel: string, endpoint: string, payload: unknown) => {
          endpoints.push({ endpoint, payload })
          return { ok: true, value: { run: { id: 'run-2' } } }
        },
      },
    } as never)
    await api.runWorkflow('wfl-1', ['shot-2'], true)
    expect(endpoints).toEqual([{
      endpoint: 'workflows/run',
      payload: { workflowId: 'wfl-1', only: ['shot-2'], exactOnly: true },
    }])
  })
})
