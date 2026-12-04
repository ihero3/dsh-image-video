/**
 * `P1-5` 画布—时间轴联动：把「映射稳定 / 不破坏已有剪辑 / 不更新错片段」钉成纯函数用例。
 */
import { describe, expect, it } from 'vitest'
import {
  applyClipUpdates, findCanvasNodeForShot, findUpdatableClips, latestOutputsByShot,
  planEpisodeTimeline, shotIdOfNode, videoPathForShot,
} from '../src/workbench/canvas-timeline.ts'
import type { ShotRecord } from '../src/workbench/episodes.ts'
import type { TimelineTrack } from '../src/workbench/timeline.ts'
import { defaultParams, type WorkflowNode, type WorkflowRunRecord } from '../src/workbench/workflow.ts'

function node(id: string, kind: WorkflowNode['kind'], shotId?: string): WorkflowNode {
  return {
    id, kind, position: { x: 0, y: 0 },
    params: { ...defaultParams(kind), ...(shotId === undefined ? {} : { shotId }) },
  }
}

function shot(id: string, order: number, extra: Partial<ShotRecord> = {}): ShotRecord {
  return { id, order, durationSec: 3, imagePrompt: '图', videoPrompt: '视频', refs: [], ...extra }
}

function run(id: string, startedAt: string, nodes: readonly WorkflowNode[], outputs: readonly (readonly [string, string])[]): WorkflowRunRecord {
  return {
    schemaVersion: 1, id, workflowId: 'wfl-1', projectId: 'prj-1', status: 'succeeded',
    graph: { nodes, edges: [] }, startedAt,
    nodeRuns: outputs.map(([nodeId, outputPath]) => ({
      nodeId, kind: 'video-generate', status: 'succeeded' as const, outputPath, startedAt,
    })),
  }
}

describe('canvas timeline link', () => {
  it('镜头 → 节点优先同镜的视频节点，空 shotId 不算映射', () => {
    const nodes = [
      node('sb-s1', 'storyboard', 's1'),
      node('img-s1', 'image-generate', 's1'),
      node('vid-s1', 'video-generate', 's1'),
      node('vid-other', 'video-generate', '  '),
    ]
    expect(findCanvasNodeForShot(nodes, 's1')?.id).toBe('vid-s1')
    expect(shotIdOfNode(nodes[3]!)).toBeUndefined()
    expect(findCanvasNodeForShot(nodes, 'missing')).toBeUndefined()
  })

  it('节点产物按 startedAt 取最新，失败节点和旧运行不参与', () => {
    const nodes = [node('vid-s1', 'video-generate', 's1'), node('img-s2', 'image-generate', 's2')]
    const older = run('run-1', '2026-12-04T09:00:00.000Z', nodes, [['vid-s1', '/outputs/old.mp4']])
    const newer = run('run-2', '2026-12-04T10:00:00.000Z', nodes, [['vid-s1', '/outputs/new.mp4'], ['img-s2', '/outputs/s2.png']])
    const outputs = latestOutputsByShot(nodes, [older, newer])
    expect(outputs.get('s1')?.path).toBe('/outputs/new.mp4')
    expect(outputs.get('s2')).toMatchObject({ kind: 'image', path: '/outputs/s2.png' })
    // 数组顺序反了也该拿到同一条：靠 startedAt 而不是「第一条」
    expect(latestOutputsByShot(nodes, [newer, older]).get('s1')?.path).toBe('/outputs/new.mp4')
  })

  it('进轨产物优先当前视频 take，其次节点视频产物，图片产物不铺视频轨', () => {
    const nodes = [node('vid-s1', 'video-generate', 's1'), node('img-s2', 'image-generate', 's2')]
    const outputs = latestOutputsByShot(nodes, [
      run('r1', '2026-12-04T10:00:00.000Z', nodes, [['vid-s1', '/outputs/node.mp4'], ['img-s2', '/outputs/s2.png']]),
    ])
    expect(videoPathForShot(shot('s1', 1), outputs)).toBe('/outputs/node.mp4')
    expect(videoPathForShot(shot('s2', 2), outputs)).toBeUndefined()
    const retaken = shot('s1', 1, {
      takes: [
        { id: 'take-1', kind: 'video', assetPath: '/outputs/take-1.mp4', createdAt: '2026-12-04T10:01:00.000Z' },
      ],
      activeTakeId: 'take-1',
    })
    expect(videoPathForShot(retaken, outputs)).toBe('/outputs/take-1.mp4')
  })

  it('整集入轨按镜号补缺，已有片段与转场参数不动，音频同起点对齐', () => {
    const original: TimelineTrack[] = [
      {
        id: 'track-video', kind: 'video', clips: [
          { id: 'clip-keep', shotId: 's2', assetPath: '/outputs/keep.mp4', startMs: 0, durationMs: 2000, transition: 'fade' },
        ],
      },
    ]
    const plan = planEpisodeTimeline({
      shots: [shot('s1', 1), shot('s2', 2), shot('s3', 3)],
      tracks: original,
      videoByShot: {
        s1: { path: '/outputs/s1.mp4', durationMs: 1500 },
        s2: { path: '/outputs/new-s2.mp4' },
        s3: { path: '/outputs/s3.mp4', durationMs: 2500 },
      },
      audioByShot: { s1: { path: '/outputs/s1.wav' } },
      defaultDurationMs: 4000,
    })
    expect(plan.addedVideo).toBe(2)
    expect(plan.addedAudio).toBe(1)
    expect(plan.missing).toEqual([])
    const video = plan.tracks.find(track => track.kind === 'video')!
    expect(video.clips[0]).toBe(original[0]!.clips[0])
    expect(video.clips.slice(1)).toMatchObject([
      { id: 'clip-shot-s1', shotId: 's1', startMs: 2000, durationMs: 1500, assetPath: '/outputs/s1.mp4' },
      { id: 'clip-shot-s3', shotId: 's3', startMs: 3500, durationMs: 2500, assetPath: '/outputs/s3.mp4' },
    ])
    const audio = plan.tracks.find(track => track.kind === 'audio')!
    expect(audio.clips).toMatchObject([
      { shotId: 's1', startMs: 2000, durationMs: 1500, assetPath: '/outputs/s1.wav' },
    ])
  })

  it('重复规划不堆副本；缺产物的镜头如实列入 missing', () => {
    const shots = [shot('s1', 1), shot('s2', 2)]
    const first = planEpisodeTimeline({
      shots, tracks: [], videoByShot: { s1: { path: '/outputs/s1.mp4' } },
    })
    expect(first.addedVideo).toBe(1)
    expect(first.missing).toEqual(['s2'])
    // 同一份输入重复点：既不堆副本，也不换引用
    const second = planEpisodeTimeline({
      shots, tracks: first.tracks, videoByShot: { s1: { path: '/outputs/s1.mp4' } },
    })
    expect(second.tracks).toBe(first.tracks)
    expect(second.addedVideo).toBe(0)
    // 后来产的镜头补进来时，已有片段仍然不碰
    const third = planEpisodeTimeline({
      shots, tracks: second.tracks, videoByShot: { s1: { path: '/outputs/s1.mp4' }, s2: { path: '/outputs/s2.mp4' } },
    })
    expect(third.addedVideo).toBe(1)
    expect(third.tracks[0]!.clips[0]).toBe(second.tracks[0]!.clips[0])
  })

  it('入轨 id 对脏 shotId 做安全化，撞 id 时另起后缀', () => {
    const plan = planEpisodeTimeline({
      shots: [shot('a/b c', 1), shot('a-b-c', 2)],
      tracks: [{ id: 'track-video', kind: 'video', clips: [{ id: 'clip-shot-a-b-c', startMs: 0, durationMs: 1000 }] }],
      videoByShot: { 'a/b c': { path: '/outputs/1.mp4' }, 'a-b-c': { path: '/outputs/2.mp4' } },
    })
    expect(plan.tracks[0]!.clips.map(clip => clip.id)).toEqual(['clip-shot-a-b-c', 'clip-shot-a-b-c-2', 'clip-shot-a-b-c-3'])
  })

  it('重跑提示只列视频轨上路径变了的片段，三元组不全匹配就不更新', () => {
    const tracks: TimelineTrack[] = [
      {
        id: 'track-video', kind: 'video', clips: [
          { id: 'c1', shotId: 's1', assetPath: '/outputs/old.mp4', startMs: 0, durationMs: 3000, speed: 2, fade: 200, transition: 'fade' },
          { id: 'c2', shotId: 's2', assetPath: '/outputs/old2.mp4', startMs: 3000, durationMs: 2000 },
        ],
      },
      { id: 'track-audio', kind: 'audio', clips: [{ id: 'a1', shotId: 's1', assetPath: '/outputs/old.mp3', startMs: 0, durationMs: 3000 }] },
    ]
    const outputs = new Map([
      ['s1', { nodeId: 'vid-s1', path: '/outputs/new.mp4', kind: 'video' as const }],
      ['s2', { nodeId: 'vid-s2', path: '/outputs/new2.mp4', kind: 'video' as const }],
    ])
    const updates = findUpdatableClips(tracks, outputs)
    expect(updates).toHaveLength(2)
    const applied = applyClipUpdates(tracks, [updates[0]!])
    const clip = applied[0]!.clips[0]!
    expect(clip).toMatchObject({ assetPath: '/outputs/new.mp4', startMs: 0, durationMs: 3000, speed: 2, fade: 200, transition: 'fade' })
    expect(applied[0]!.clips[1]).toBe(tracks[0]!.clips[1])
    expect(applied[1]).toBe(tracks[1])
    expect(applyClipUpdates(tracks, [{ ...updates[0]!, trackId: 'wrong-track' }])).toBe(tracks)
    expect(applyClipUpdates(tracks, [])).toBe(tracks)
  })

  it('没有新产物或路径已一致时不提示更新', () => {
    const tracks: TimelineTrack[] = [
      { id: 'track-video', kind: 'video', clips: [{ id: 'c1', shotId: 's1', assetPath: '/outputs/new.mp4', startMs: 0, durationMs: 3000 }] },
    ]
    const outputs = new Map([['s1', { nodeId: 'vid-s1', path: '/outputs/new.mp4', kind: 'video' as const }]])
    expect(findUpdatableClips(tracks, outputs)).toEqual([])
    expect(findUpdatableClips(tracks, new Map())).toEqual([])
  })
})
