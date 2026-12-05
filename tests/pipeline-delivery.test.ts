/**
 * `P0-2` 交付段：流水线产物 → 时间轴片段的纯函数契约。
 *
 * 盯四件事：按镜号排序与逐镜时长、缺产物如实列缺失、最新运行覆盖旧产物、
 * 只认成功的视频节点（生图/失败节点不得冒充成片片段）。
 */
import { describe, expect, it } from 'vitest'
import { planPipeline, type PipelineShot } from '../src/workbench/pipeline.ts'
import { planPipelineDelivery } from '../src/workbench/pipeline-delivery.ts'
import type { WorkflowNode, WorkflowRunRecord } from '../src/workbench/workflow.ts'

const SHOTS: readonly PipelineShot[] = [
  { index: 1, shot: '镜头一', duration: 4, imagePrompt: 'a', videoPrompt: 'A' },
  { index: 2, shot: '镜头二', duration: 6, imagePrompt: 'b', videoPrompt: 'B' },
  { index: 3, shot: '镜头三', duration: 3, imagePrompt: 'c', videoPrompt: 'C' },
]

function node(id: string, kind: WorkflowNode['kind'], shotId?: string): WorkflowNode {
  return {
    id, kind, position: { x: 0, y: 0 },
    params: shotId === undefined ? {} : { shotId },
  }
}

function run(id: string, startedAt: string, entries: readonly {
  readonly nodeId: string
  readonly kind: WorkflowNode['kind']
  readonly status: 'succeeded' | 'failed'
  readonly path?: string
  readonly shotId?: string
}[]): WorkflowRunRecord {
  const nodes = entries.map(entry => node(entry.nodeId, entry.kind, entry.shotId))
  return {
    schemaVersion: 1, id, workflowId: 'wfl-1', projectId: 'prj-1', status: 'succeeded',
    startedAt,
    graph: { nodes, edges: [] },
    nodeRuns: entries.map(entry => ({
      nodeId: entry.nodeId, kind: entry.kind, status: entry.status,
      startedAt, outputPath: entry.path,
    })),
  }
}

describe('planPipelineDelivery（流水线交付段）', () => {
  it('按镜号铺视频轨：逐镜时长、起点累加、shotId 与画布节点同源', () => {
    const result = planPipelineDelivery({
      shots: SHOTS,
      runs: [run('run-1', '2026-12-05T10:00:00.000Z', [
        { nodeId: 'shot3-video', kind: 'video-generate', status: 'succeeded', path: 'outputs/c.mp4', shotId: 'pipe-shot-3' },
        { nodeId: 'shot1-video', kind: 'video-generate', status: 'succeeded', path: 'outputs/a.mp4', shotId: 'pipe-shot-1' },
        { nodeId: 'shot2-video', kind: 'video-generate', status: 'succeeded', path: 'outputs/b.mp4', shotId: 'pipe-shot-2' },
      ])],
    })
    expect(result.attached).toBe(3)
    expect(result.missing).toEqual([])
    expect(result.missingShots).toEqual([])
    expect(result.tracks).toHaveLength(1)
    const clips = result.tracks[0]!.clips
    expect(clips.map(clip => [clip.shotId, clip.startMs, clip.durationMs, clip.assetPath])).toEqual([
      ['pipe-shot-1', 0, 4000, 'outputs/a.mp4'],
      ['pipe-shot-2', 4000, 6000, 'outputs/b.mp4'],
      ['pipe-shot-3', 10000, 3000, 'outputs/c.mp4'],
    ])
  })

  it('缺产物只列缺失镜号，不拿图片或失败节点凑数', () => {
    const result = planPipelineDelivery({
      shots: SHOTS,
      runs: [run('run-1', '2026-12-05T10:00:00.000Z', [
        { nodeId: 'shot1-image', kind: 'image-generate', status: 'succeeded', path: 'outputs/a.png', shotId: 'pipe-shot-1' },
        { nodeId: 'shot2-video', kind: 'video-generate', status: 'failed' },
      ])],
    })
    expect(result.attached).toBe(0)
    expect(result.tracks).toEqual([])
    expect(result.missingShots).toEqual([1, 2, 3])
  })

  it('部分成功时保留顺序且跳过缺镜，成片时长不按缺镜留空档', () => {
    const result = planPipelineDelivery({
      shots: SHOTS,
      runs: [run('run-1', '2026-12-05T10:00:00.000Z', [
        { nodeId: 'shot1-video', kind: 'video-generate', status: 'succeeded', path: 'outputs/a.mp4', shotId: 'pipe-shot-1' },
        { nodeId: 'shot3-video', kind: 'video-generate', status: 'succeeded', path: 'outputs/c.mp4', shotId: 'pipe-shot-3' },
      ])],
    })
    expect(result.attached).toBe(2)
    expect(result.missingShots).toEqual([2])
    expect(result.tracks[0]!.clips.map(clip => [clip.shotId, clip.startMs])).toEqual([
      ['pipe-shot-1', 0], ['pipe-shot-3', 4000],
    ])
  })

  it('同一镜有多条运行记录时取最新成功产物，续跑后不铺旧文件', () => {
    const result = planPipelineDelivery({
      shots: SHOTS,
      runs: [
        run('run-old', '2026-12-05T09:00:00.000Z', [
          { nodeId: 'shot1-video', kind: 'video-generate', status: 'succeeded', path: 'outputs/old.mp4', shotId: 'pipe-shot-1' },
        ]),
        run('run-new', '2026-12-05T11:00:00.000Z', [
          { nodeId: 'shot1-video', kind: 'video-generate', status: 'succeeded', path: 'outputs/new.mp4', shotId: 'pipe-shot-1' },
        ]),
      ],
    })
    expect(result.attached).toBe(1)
    expect(result.tracks[0]!.clips[0]!.assetPath).toBe('outputs/new.mp4')
  })

  it('编排节点带稳定 shotId，交付产物才能与画布/账本互认', () => {
    const draft = planPipeline({ script: '雨夜街头，林夏撑伞走来。她抬眼看向霓虹招牌。', options: { shots: 2, mode: 'text-to-video' } })
    expect(draft.nodes.map(node => node.params.shotId)).toEqual(['pipe-shot-1', 'pipe-shot-2'])
  })
})
