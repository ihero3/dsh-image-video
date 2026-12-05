/**
 * 一键流水线的**交付段**（`P0-2`）：把已成功生成的镜头产物铺成一条视频轨，
 * 交给调用方存时间轴并起渲染。现有编排链止于生视频，这一段把它接到成片。
 *
 * 三条口径：
 * - **纯函数**：只吃逐镜明细与运行记录，不碰存储、不发起渲染，能被单测钉死；
 * - **复用既有入轨规则**：片段排布走 {@link planEpisodeTimeline}，不另造一套时间轴语义
 *   （只补缺、按镜号排序、时长用折算后的实际占用）；
 * - **诚实**：没有成功产物的镜头列进 `missing`，不拿旧产物冒充本次结果；
 *   同一镜有多条运行记录时取**最新**一次成功产物，避免续跑后还铺旧文件。
 *
 * @module dsh-image-video/workbench/pipeline-delivery
 */
import type { ShotRecord } from './episodes.ts'
import { planEpisodeTimeline, type EpisodeTimelinePlan } from './canvas-timeline.ts'
import { DEFAULT_SHOT_DURATION, pipelineShotId, type PipelineShot } from './pipeline.ts'
import type { WorkflowNode, WorkflowRunRecord } from './workflow.ts'

/** 从节点 id / `shotId` 参数里认出这是流水线第几镜（只认视频节点）。 */
function videoShotIndexOf(node: WorkflowNode): number | undefined {
  const shotId = node.params.shotId
  if (typeof shotId === 'string') {
    const matched = /^pipe-shot-(\d+)$/.exec(shotId.trim())
    if (matched !== null) return Number(matched[1])
  }
  const byId = /^shot(\d+)-video$/.exec(node.id)
  return byId === null ? undefined : Number(byId[1])
}

/** 交付编排输入。 */
export interface PipelineDeliveryInput {
  /** 编排时的逐镜明细（镜号 / 秒数 / 提示词），旧宿主没回传时由调用方本地补。 */
  readonly shots: readonly PipelineShot[]
  readonly runs: readonly WorkflowRunRecord[]
  /** 逐镜秒数缺失时的兜底（默认 6 秒，与编排器一致）。 */
  readonly defaultDurationMs?: number
}

/** 交付编排结果：时间轴文档要的 tracks + 可照做的提示。 */
export interface PipelineDeliveryPlan extends EpisodeTimelinePlan {
  /** 真正铺上轨的视频产物数（与 `addedVideo` 同义，便于界面直接读）。 */
  readonly attached: number
  /** 有产物却没铺上的镜号（升序）。 */
  readonly missingShots: readonly number[]
}

/**
 * 按镜号把成功运行的视频产物铺成一条视频轨。
 *
 * 片段 `shotId` 与节点 `params.shotId` 用同一个 {@link pipelineShotId}，
 * 因此这条时间轴存盘后仍能与画布节点、任务账本互认（重拍回链不会断）。
 */
export function planPipelineDelivery(input: PipelineDeliveryInput): PipelineDeliveryPlan {
  const { shots, runs } = input
  const fallbackMs = input.defaultDurationMs === undefined || !Number.isFinite(input.defaultDurationMs) || input.defaultDurationMs <= 0
    ? DEFAULT_SHOT_DURATION * 1000
    : Math.round(input.defaultDurationMs)
  const candidates: { readonly startedAt: string; readonly runId: string; readonly index: number; readonly path: string }[] = []
  for (const run of runs) {
    for (const nodeRun of run.nodeRuns) {
      if (nodeRun.status !== 'succeeded') continue
      const path = nodeRun.outputPath?.trim() ?? ''
      if (path === '') continue
      const node = run.graph.nodes.find(candidate => candidate.id === nodeRun.nodeId)
      if (node === undefined || node.kind !== 'video-generate') continue
      const index = videoShotIndexOf(node)
      if (index === undefined) continue
      candidates.push({ startedAt: run.startedAt, runId: run.id, index, path })
    }
  }
  // 与画布「最新产物」同口径：按运行时间倒序，同一时刻再按 runId 倒序（稳定可测）
  candidates.sort((left, right) => right.startedAt.localeCompare(left.startedAt) || right.runId.localeCompare(left.runId))
  const paths = new Map<number, string>()
  for (const candidate of candidates) {
    if (!paths.has(candidate.index)) paths.set(candidate.index, candidate.path)
  }

  const ordered = [...shots].sort((left, right) => left.index - right.index)
  const records: ShotRecord[] = ordered.map(shot => ({
    id: pipelineShotId(shot.index),
    order: shot.index,
    durationSec: shot.duration,
    imagePrompt: shot.imagePrompt,
    videoPrompt: shot.videoPrompt,
    refs: [],
  }))
  const videoByShot: Record<string, { readonly path: string; readonly durationMs: number } | undefined> = {}
  for (const shot of ordered) {
    const path = paths.get(shot.index)
    if (path === undefined) continue
    const seconds = Number.isFinite(shot.duration) && shot.duration > 0 ? shot.duration : DEFAULT_SHOT_DURATION
    videoByShot[pipelineShotId(shot.index)] = { path, durationMs: Math.round(seconds * 1000) }
  }
  const planned = planEpisodeTimeline({ shots: records, tracks: [], videoByShot, defaultDurationMs: fallbackMs })
  const missingShots = ordered
    .filter(shot => paths.get(shot.index) === undefined)
    .map(shot => shot.index)
    .sort((left, right) => left - right)
  return {
    tracks: planned.tracks,
    addedVideo: planned.addedVideo,
    addedAudio: planned.addedAudio,
    missing: planned.missing,
    attached: planned.addedVideo,
    missingShots,
  }
}
