// @vitest-environment jsdom
/**
 * `P1-5` 画布—时间轴联动的客户端行为：节点产物入轨、片段回开画布、整集入轨与重跑更新提示。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi } from './client-fake-api.ts'
import type { EpisodeRecord, SegmentRecord, ShotRecord, StoryboardRecord } from '../src/workbench/episodes.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'
import { defaultParams, type WorkflowRecord, type WorkflowRunRecord } from '../src/workbench/workflow.ts'

afterEach(cleanup)

const STAMP = '2026-12-04T00:00:00.000Z'

function project(): Record<string, unknown> {
  return { schemaVersion: 1, id: 'prj-1', name: '测试剧', createdAt: STAMP, updatedAt: STAMP }
}

function shot(id: string, order: number, extra: Partial<ShotRecord> = {}): ShotRecord {
  return { id, order, durationSec: 3, imagePrompt: '图', videoPrompt: '视频', refs: [], ...extra }
}

function episode(shots: readonly ShotRecord[], segmentExtra: Partial<SegmentRecord> = {}): EpisodeRecord {
  const segment: SegmentRecord = {
    schemaVersion: 1, id: 'seg-1', episodeId: 'ep-1', order: 1, durationSec: 6,
    promptText: '开场', refs: [], ...segmentExtra,
  }
  const storyboard: StoryboardRecord = {
    schemaVersion: 1, id: 'sb-1', episodeId: 'ep-1', segmentId: segment.id, shots: [...shots], updatedAt: STAMP,
  }
  return {
    schemaVersion: 1, id: 'ep-1', projectId: 'prj-1', no: 1, title: '第1集',
    script: { text: '', updatedAt: STAMP }, segments: [segment], storyboards: [storyboard],
    resourceRefs: [], assetRefs: [], createdAt: STAMP, updatedAt: STAMP,
  }
}

function workflow(): WorkflowRecord {
  return {
    schemaVersion: 1, id: 'wfl-ep-ep-1', projectId: 'prj-1', name: '第1集 分镜',
    nodes: [
      { id: 'vid-s1', kind: 'video-generate', position: { x: 0, y: 0 }, params: { ...defaultParams('video-generate'), shotId: 's1' } },
      { id: 'vid-s2', kind: 'video-generate', position: { x: 300, y: 0 }, params: { ...defaultParams('video-generate'), shotId: 's2' } },
    ],
    edges: [], createdAt: STAMP, updatedAt: STAMP,
  }
}

function run(paths: Record<string, string>): WorkflowRunRecord {
  return {
    schemaVersion: 1, id: 'run-1', workflowId: 'wfl-ep-ep-1', projectId: 'prj-1', status: 'succeeded',
    graph: { nodes: workflow().nodes, edges: [] }, startedAt: STAMP,
    nodeRuns: Object.entries(paths).map(([nodeId, outputPath]) => ({
      nodeId, kind: 'video-generate' as const, status: 'succeeded' as const,
      outputPath, startedAt: STAMP,
    })),
  }
}

function timeline(clips: TimelineRecord['tracks'][number]['clips']): TimelineRecord {
  return {
    schemaVersion: 1, id: 'tml-1', projectId: 'prj-1', name: '成片', frameRate: 30,
    tracks: [
      { id: 'track-video', kind: 'video', clips: [...clips] },
      { id: 'track-audio', kind: 'audio', clips: [] },
      { id: 'track-subtitle', kind: 'subtitle', clips: [] },
    ],
    burnSubtitles: true, createdAt: STAMP, updatedAt: STAMP,
  }
}

function renderWorkbench(host: ReturnType<typeof fakeApi>) {
  host.projects.push(project() as never)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  return { host, view }
}

describe('P1-5 canvas timeline link', () => {
  it('节点视频产物一键入轨（带 shotId），片段可回开画布定位到产出节点', async () => {
    const host = fakeApi({
      episodes: [episode([shot('s1', 1), shot('s2', 2)])],
      workflows: [workflow()],
      runs: [run({ 'vid-s1': '/outputs/s1.mp4' })],
      timelines: [timeline([])],
      assetProbe: () => ({ durationMs: 3000 }),
    })
    const { view } = renderWorkbench(host)
    fireEvent.click(await screen.findByRole('button', { name: en.modeWorkflow }))
    const button = await waitFor(() => {
      const element = view.container.querySelector('[data-workflow-node-add-timeline="vid-s1"]')
      if (element === null) throw new Error('视频节点入轨按钮没出现')
      return element as HTMLElement
    })
    expect(view.container.querySelector('[data-workflow-node-add-timeline="vid-s2"]')).toBeNull()
    fireEvent.click(button)
    await waitFor(() => { expect(host.timelines[0]?.tracks[0]?.clips).toHaveLength(1) })
    const clip = host.timelines[0]!.tracks[0]!.clips[0]!
    expect(clip).toMatchObject({ shotId: 's1', assetPath: '/outputs/s1.mp4', durationMs: 3000 })

    fireEvent.click(screen.getByRole('button', { name: en.modeTimeline }))
    const openButton = await waitFor(() => {
      const element = view.container.querySelector(`[data-timeline-insp-open-canvas="${clip.id}"]`)
      if (element === null) throw new Error('回开画布按钮没出现')
      return element as HTMLElement
    })
    expect((openButton as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(openButton)
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-canvas]')?.getAttribute('data-workflow-selected')).toBe('vid-s1')
    })
  })

  it('整集入轨按钮已移除（入口下沉到画布节点 / 时间轴，端点与字典保留可逆）', async () => {
    const host = fakeApi({
      episodes: [episode([shot('s1', 1), shot('s2', 2)])],
      workflows: [workflow()],
      runs: [run({ 'vid-s1': '/outputs/s1.mp4' })],
      timelines: [timeline([])],
    })
    const { view } = renderWorkbench(host)
    fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
    await waitFor(() => { expect(view.container.querySelector('[data-episode-workspace="ep-1"]')).toBeTruthy() })
    // 用户口径：本集工作区不再外露「整集入轨」，只删入口，宿主端点与中英字典都保留
    expect(view.container.querySelector('[data-episode-add-to-timeline]')).toBeNull()
  })

  it('节点重跑后出现可更新提示，应用时只换产物路径不改剪辑参数', async () => {
    const oldClip = {
      id: 'clip-old', shotId: 's1', assetPath: '/outputs/old.mp4', startMs: 0, durationMs: 3000,
      speed: 2, fade: 200, transition: 'fade' as const,
    }
    const host = fakeApi({
      episodes: [episode([shot('s1', 1)])],
      workflows: [workflow()],
      runs: [run({ 'vid-s1': '/outputs/s1-new.mp4' })],
      timelines: [timeline([oldClip])],
    })
    const { view } = renderWorkbench(host)
    // 运行记录只在进入画布模式时读取（既有口径）：先让画布加载一次 run，再切时间轴
    fireEvent.click(await screen.findByRole('button', { name: en.modeWorkflow }))
    await waitFor(() => { expect(view.container.querySelector('[data-workflow-canvas]')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: en.modeTimeline }))
    const chip = await waitFor(() => {
      const element = view.container.querySelector('[data-timeline-updatable-count="1"]')
      if (element === null) throw new Error('可更新提示没出现')
      return element as HTMLElement
    })
    fireEvent.click(chip)
    fireEvent.click(await screen.findByRole('button', { name: en.timelineClipUpdatesApply }))
    await waitFor(() => {
      expect(host.timelines[0]?.tracks[0]?.clips[0]?.assetPath).toBe('/outputs/s1-new.mp4')
    })
    expect(host.timelines[0]!.tracks[0]!.clips[0]).toMatchObject({
      startMs: 0, durationMs: 3000, speed: 2, fade: 200, transition: 'fade',
    })
    expect(view.container.querySelector('[data-timeline-updatable-count]')).toBeNull()
  })

  it('片段检查器的独立重拍按钮只重新生成这一镜', async () => {
    const clip = { id: 'clip-s1', shotId: 's1', assetPath: '/outputs/old.mp4', startMs: 0, durationMs: 3000 }
    const host = fakeApi({
      episodes: [episode([shot('s1', 1), shot('s2', 2)])],
      workflows: [workflow()],
      timelines: [timeline([clip])],
      assetProbe: () => ({ durationMs: 3000 }),
    })
    const { view } = renderWorkbench(host)
    fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
    const clipEl = await waitFor(() => {
      const element = view.container.querySelector('[data-timeline-clip="clip-s1"]')
      if (element === null) throw new Error('片段没出现')
      return element as HTMLElement
    })
    fireEvent.click(clipEl)
    const button = await waitFor(() => {
      const element = view.container.querySelector('[data-timeline-insp-retake="clip-s1"]')
      if (element === null) throw new Error('片段上的独立重拍按钮没出现')
      return element as HTMLButtonElement
    })
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    await waitFor(() => { expect(host.generatePayloads).toHaveLength(1) })
    expect(host.generatePayloads[0]).toMatchObject({
      mediaMode: 'video', shotId: 's1', episodeId: 'ep-1', segmentId: 'seg-1',
    })
    expect(host.generatePayloads[0]?.shotId).not.toBe('s2')
  })

  it('单镜重拍继承分段模型/分辨率，并带上站位', async () => {
    const clip = { id: 'clip-s1', shotId: 's1', assetPath: '/outputs/old.mp4', startMs: 0, durationMs: 3000 }
    const host = fakeApi({
      episodes: [episode([shot('s1', 1, { blocking: '林夏站在左侧' })], {
        videoModel: 'segment-video', videoResolution: '720P',
      })],
      workflows: [workflow()],
      timelines: [timeline([clip])],
      assetProbe: () => ({ durationMs: 3000 }),
    })
    const { view } = renderWorkbench(host)
    fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
    const clipEl = await waitFor(() => {
      const element = view.container.querySelector('[data-timeline-clip="clip-s1"]')
      if (element === null) throw new Error('片段没出现')
      return element as HTMLElement
    })
    fireEvent.click(clipEl)
    const button = await waitFor(() => {
      const element = view.container.querySelector('[data-timeline-insp-retake="clip-s1"]')
      if (element === null) throw new Error('片段上的独立重拍按钮没出现')
      return element as HTMLButtonElement
    })
    fireEvent.click(button)
    await waitFor(() => { expect(host.generatePayloads).toHaveLength(1) })
    expect(host.generatePayloads[0]).toMatchObject({
      model: 'segment-video', resolution: '720P',
    })
    expect(String(host.generatePayloads[0]?.prompt)).toContain('站位')
  })

  it('画布生成节点上的独立重拍按钮登记新 take，不连带其它镜', async () => {
    const host = fakeApi({
      episodes: [episode([shot('s1', 1), shot('s2', 2)])],
      workflows: [workflow()],
      timelines: [timeline([])],
    })
    const { view } = renderWorkbench(host)
    fireEvent.click(await screen.findByRole('button', { name: en.modeWorkflow }))
    const button = await waitFor(() => {
      const element = view.container.querySelector('[data-workflow-node-retake="vid-s1"]')
      if (element === null) throw new Error('画布节点上的独立重拍按钮没出现')
      return element as HTMLButtonElement
    })
    // ReactFlow 会在挂载后重排节点，waitFor 拿到的元素可能已被替换；点击前再取一次当前 DOM。
    expect(button).toBeTruthy()
    fireEvent.click(view.container.querySelector('[data-workflow-node-retake="vid-s1"]') as HTMLButtonElement)
    await waitFor(() => { expect(host.generatePayloads).toHaveLength(1) })
    expect(host.generatePayloads[0]).toMatchObject({
      mediaMode: 'video', shotId: 's1', episodeId: 'ep-1', segmentId: 'seg-1',
    })
  })
})
