/**
 * 画布—时间轴联动的领域规则（`P1-5`）。
 *
 * 画布与时间轴各有自己的 id 体系：节点 `n1` / 片段 `clip-xxx` 互不认识。
 * 两边唯一稳定的桥是 `shotId`：同步图把镜头 id 写进 `storyboard`/`image-generate`/
 * `video-generate` 节点的 `params.shotId`，任务与片段也都带同一个 id。
 * 本模块只做纯函数：定位节点、规划整集入轨、找可更新的片段并应用更新。
 *
 * 三条硬口径：
 * - **只补缺、不重排**：已有片段（用户改过起点/时长/转场）原样保留，重复规划不追加副本；
 * - **更新按片段 id + shotId 双匹配**，绝不因为同镜头就误伤别的片段；
 * - **只换产物路径**：更新时不改起点、时长、速度、字幕与转场，成片时长不漂移。
 *
 * @module dsh-image-video/workbench/canvas-timeline
 */
import type { ShotRecord } from './episodes.ts'
import { activeShotTake } from './shot-takes.ts'
import { effectiveDurationMs, type TimelineClip, type TimelineTrack } from './timeline.ts'
import type { WorkflowNode, WorkflowRunRecord } from './workflow.ts'

/** 节点 `params.shotId` → 镜头 id（空串按「无」处理）。 */
export function shotIdOfNode(node: WorkflowNode): string | undefined {
  const value = node.params.shotId
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * 镜头 → 画布节点：优先该镜的视频生成节点（产物就是进轨的那段），
 * 其次任意视频节点、图片节点，最后才退回带同一个 `shotId` 的其他节点。
 */
export function findCanvasNodeForShot(
  nodes: readonly WorkflowNode[], shotId: string,
): WorkflowNode | undefined {
  const matches = nodes.filter(node => shotIdOfNode(node) === shotId)
  return matches.find(node => node.kind === 'video-generate' && node.id === `vid-${shotId}`)
    ?? matches.find(node => node.kind === 'video-generate')
    ?? matches.find(node => node.kind === 'image-generate')
    ?? matches[0]
}

/** 一次运行里的产物：来自成功节点的 `outputPath`。 */
export interface ShotNodeOutput {
  readonly nodeId: string
  readonly path: string
  readonly kind: 'image' | 'video'
}

/**
 * 从运行记录里取每个镜头**最新**的节点产物。
 *
 * 运行记录的数组顺序在不同 UI 路径下不保证（历史回看会选中旧运行），
 * 所以按 `startedAt` 排序而不是「取第一条」，避免把旧产物当成新产物提示更新。
 */
export function latestOutputsByShot(
  nodes: readonly WorkflowNode[], runs: readonly WorkflowRunRecord[],
): ReadonlyMap<string, ShotNodeOutput> {
  const current = new Map(nodes.map(node => [node.id, node]))
  const candidates: { readonly startedAt: string; readonly runId: string; readonly shotId: string; readonly output: ShotNodeOutput }[] = []
  for (const run of runs) {
    for (const nodeRun of run.nodeRuns) {
      if (nodeRun.status !== 'succeeded') continue
      const path = nodeRun.outputPath?.trim() ?? ''
      if (path === '') continue
      // 当前图里有这个节点就用当前图的 shotId；否则退回运行快照，老运行也能认出来
      const node = current.get(nodeRun.nodeId)
        ?? run.graph.nodes.find(candidate => candidate.id === nodeRun.nodeId)
      if (node === undefined || (node.kind !== 'video-generate' && node.kind !== 'image-generate')) continue
      const shotId = shotIdOfNode(node)
      if (shotId === undefined) continue
      candidates.push({
        startedAt: run.startedAt, runId: run.id, shotId,
        output: { nodeId: node.id, path, kind: node.kind === 'video-generate' ? 'video' : 'image' },
      })
    }
  }
  candidates.sort((left, right) => right.startedAt.localeCompare(left.startedAt) || right.runId.localeCompare(left.runId))
  const outputs = new Map<string, ShotNodeOutput>()
  for (const candidate of candidates) {
    if (!outputs.has(candidate.shotId)) outputs.set(candidate.shotId, candidate.output)
  }
  return outputs
}

/**
 * 镜头进轨用的产物：优先当前选中的视频 take（重拍后的结果），
 * 没有 take 时用画布节点最新的视频产物。图片节点产物不铺视频轨。
 */
export function videoPathForShot(
  shot: ShotRecord, outputs: ReadonlyMap<string, ShotNodeOutput>,
): string | undefined {
  const take = activeShotTake(shot)
  if (take?.kind === 'video' && take.assetPath.trim() !== '') return take.assetPath
  const output = outputs.get(shot.id)
  return output?.kind === 'video' ? output.path : undefined
}

/** 一段媒体的引用与时长（时长缺省时由调用方给默认值）。 */
export interface ShotMediaRef {
  readonly path: string
  readonly durationMs?: number
}

/** 整集入轨的输入。 */
export interface EpisodeTimelineInput {
  readonly shots: readonly ShotRecord[]
  readonly tracks: readonly TimelineTrack[]
  /** 镜头 id → 视频产物路径（由 {@link videoPathForShot} 或任务账本算出）。 */
  readonly videoByShot: Readonly<Record<string, ShotMediaRef | undefined>>
  /** 镜头 id → 配音产物路径；有才铺音频轨，不凭空造音频。 */
  readonly audioByShot?: Readonly<Record<string, ShotMediaRef | undefined>>
  readonly defaultDurationMs?: number
}

/** 整集入轨的结果：走这条路径落库，调用方只拿计数做提示。 */
export interface EpisodeTimelinePlan {
  readonly tracks: readonly TimelineTrack[]
  readonly addedVideo: number
  readonly addedAudio: number
  /** 没有可用视频产物、且时间轴上还没有该镜片段的镜头 id。 */
  readonly missing: readonly string[]
}

/** 片段 id 里的镜头 id 只保留安全字符，避免带斜杠/空格的 id 变成怪 id。 */
function safeClipId(shotId: string): string {
  return `clip-shot-${shotId.replace(/[^a-zA-Z0-9_-]/g, '-')}`
}

/**
 * 按分镜顺序把缺失的镜头补进视频轨（和可选音频轨）。
 *
 * 起点接在该轨末尾，已有片段的起点/时长/转场完全不动；同一 `shotId` 已有片段
 * （包括用户在别处手工入轨的那条）直接跳过，因此重复点击不会堆副本。
 */
export function planEpisodeTimeline(input: EpisodeTimelineInput): EpisodeTimelinePlan {
  const { shots, tracks, videoByShot, audioByShot = {}, defaultDurationMs = 5000 } = input
  const usedIds = new Set(tracks.flatMap(track => track.clips.map(clip => clip.id)))
  const uniqueId = (shotId: string): string => {
    const base = safeClipId(shotId)
    let id = base
    let suffix = 2
    while (usedIds.has(id)) id = `${base}-${suffix++}`
    usedIds.add(id)
    return id
  }
  const videoTrack = tracks.find(track => track.kind === 'video')
  const audioTrack = tracks.find(track => track.kind === 'audio')
  // 用折算后的实际占用时长接尾，变速片段不会被后面的新片段压住
  const cursor = (track: TimelineTrack | undefined): number => track === undefined ? 0 : track.clips.reduce(
    (end, clip) => Math.max(end, clip.startMs + effectiveDurationMs(clip)), 0,
  )
  let videoCursor = cursor(videoTrack)
  let nextVideo: TimelineClip[] | undefined
  let nextAudio: TimelineClip[] | undefined
  let addedVideo = 0
  let addedAudio = 0
  const missing: string[] = []
  const ordered = [...shots].sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))

  for (const shot of ordered) {
    const hasVideo = videoTrack?.clips.some(clip => clip.shotId === shot.id) ?? false
    const media = videoByShot[shot.id]
    if (hasVideo || media === undefined || media.path.trim() === '') {
      if (!hasVideo) missing.push(shot.id)
      continue
    }
    const durationMs = media.durationMs !== undefined && Number.isFinite(media.durationMs) && media.durationMs > 0
      ? Math.round(media.durationMs)
      : defaultDurationMs
    const clip: TimelineClip = {
      id: uniqueId(shot.id), startMs: videoCursor, durationMs,
      assetPath: media.path, shotId: shot.id,
    }
    nextVideo = [...(nextVideo ?? videoTrack?.clips ?? []), clip]
    videoCursor += durationMs
    addedVideo += 1

    const hasAudio = audioTrack?.clips.some(existing => existing.shotId === shot.id) ?? false
    const voice = audioByShot[shot.id]
    if (!hasAudio && voice !== undefined && voice.path.trim() !== '') {
      nextAudio = [...(nextAudio ?? audioTrack?.clips ?? []), {
        id: uniqueId(shot.id), startMs: clip.startMs, durationMs,
        assetPath: voice.path, shotId: shot.id,
      }]
      addedAudio += 1
    }
  }

  if (addedVideo === 0 && addedAudio === 0) return { tracks, addedVideo, addedAudio, missing }
  const result = tracks.map(track => {
    if (track.kind === 'video' && nextVideo !== undefined) return { ...track, clips: nextVideo }
    if (track.kind === 'audio' && nextAudio !== undefined) return { ...track, clips: nextAudio }
    return track
  })
  if (nextVideo !== undefined && videoTrack === undefined) {
    result.push({ id: 'track-video', kind: 'video', clips: nextVideo })
  }
  if (nextAudio !== undefined && audioTrack === undefined) {
    result.push({ id: 'track-audio', kind: 'audio', clips: nextAudio })
  }
  return { tracks: result, addedVideo, addedAudio, missing }
}

/** 一条待更新的片段：必须同时带轨道 id 与片段 id，防止同名镜头误伤。 */
export interface ClipUpdate {
  readonly trackId: string
  readonly clipId: string
  readonly shotId: string
  readonly path: string
}

/**
 * 节点重跑后，找出「有更新产物、但片段还指向旧文件」的视频片段。
 * 只认视频节点产物与视频轨，音频/字幕不参与，避免拿图去换音频片段。
 */
export function findUpdatableClips(
  tracks: readonly TimelineTrack[], outputs: ReadonlyMap<string, ShotNodeOutput>,
): readonly ClipUpdate[] {
  const updates: ClipUpdate[] = []
  for (const track of tracks) {
    if (track.kind !== 'video') continue
    for (const clip of track.clips) {
      const shotId = clip.shotId
      if (shotId === undefined || shotId === '') continue
      const output = outputs.get(shotId)
      if (output === undefined || output.kind !== 'video' || output.path === clip.assetPath) continue
      updates.push({ trackId: track.id, clipId: clip.id, shotId, path: output.path })
    }
  }
  return updates
}

/**
 * 应用更新：只有 `trackId + clipId + shotId` 三项全对上才换 `assetPath`；
 * 起点、时长、源内偏移、速度、转场与字幕都保留，成片总时长不会漂移。
 */
export function applyClipUpdates(
  tracks: readonly TimelineTrack[], updates: readonly ClipUpdate[],
): readonly TimelineTrack[] {
  if (updates.length === 0) return tracks
  const byClip = new Map(updates.map(update => [update.clipId, update]))
  let changed = false
  const next = tracks.map(track => {
    if (!track.clips.some(clip => byClip.has(clip.id))) return track
    const clips = track.clips.map(clip => {
      const update = byClip.get(clip.id)
      if (update === undefined || update.trackId !== track.id || update.shotId !== clip.shotId) return clip
      if (update.path === clip.assetPath) return clip
      changed = true
      return { ...clip, assetPath: update.path, inMs: 0 }
    })
    return { ...track, clips }
  })
  return changed ? next : tracks
}
