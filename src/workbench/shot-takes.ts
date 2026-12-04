/**
 * 分镜级重拍的领域规则（`P0-4`）。
 *
 * 这里只有纯函数：不碰存储、不调生成、不读 DOM。为什么要单独一层：重拍最容易出的
 * 事故是「生成了新 take，但时间轴还挂着旧片段 / 旧 take 被覆盖 / 异步任务轮询重复登记」。
 * 把这三件事写成可断言的纯函数，UI 与轮询只负责调用，行为就能被单测钉死。
 *
 * 口径：
 * - 重拍**不改时长、不挪片段**：镜头时长沿用时间轴原值，字幕轨完全不动；
 * - take 按 `id` 幂等，异步视频的 `taskId` 直接做 id，轮询重复看到同一任务不会多记；
 * - 旧 take 保留可切回，超过 {@link MAX_SHOT_TAKES} 丢最旧的。
 */
import { newWorkbenchId } from './records.ts'
import { MAX_SHOT_TAKES, type ShotRecord, type ShotTake } from './episodes.ts'
import type { TimelineClip, TimelineTrack } from './timeline.ts'

/** 登记一条重拍产物所需的输入。 */
export interface ShotTakeInput {
  readonly kind: ShotTake['kind']
  readonly assetPath: string
  readonly createdAt: string
  readonly prompt?: string
  readonly model?: string
  /** 异步任务的 id：有它就能去重，轮询重复回调不会叠加 take。 */
  readonly taskId?: string
}

/**
 * 生成一条 take。
 *
 * 有 `taskId` 时 id 直接由它派生——这是刻意的选择：同一个异步任务无论被轮询看到
 * 多少次，登记的都是同一条记录，不需要额外的「已登记」标记。
 */
export function createShotTake(input: ShotTakeInput): ShotTake {
  const id = input.taskId === undefined || input.taskId.trim() === ''
    ? newWorkbenchId('take')
    : `take-${input.taskId.trim()}`
  return {
    id,
    kind: input.kind,
    assetPath: input.assetPath,
    createdAt: input.createdAt,
    ...input.prompt === undefined || input.prompt.trim() === '' ? {} : { prompt: input.prompt.trim() },
    ...input.model === undefined || input.model.trim() === '' ? {} : { model: input.model.trim() },
    ...input.taskId === undefined || input.taskId.trim() === '' ? {} : { taskId: input.taskId.trim() },
  }
}

/** 登记一条 take：重复登记返回原对象（引用相等），新 take 自动成为当前选择。 */
export function addShotTake(shot: ShotRecord, take: ShotTake): ShotRecord {
  const takes = shot.takes ?? []
  if (takes.some(existing => existing.id === take.id)) return shot
  const kept = [...takes, take].slice(-MAX_SHOT_TAKES)
  return { ...shot, takes: kept, activeTakeId: take.id }
}

/** 切换当前 take；id 不存在或已是当前选择时返回原对象。 */
export function selectShotTake(shot: ShotRecord, takeId: string): ShotRecord {
  const takes = shot.takes ?? []
  if (!takes.some(take => take.id === takeId)) return shot
  if (shot.activeTakeId === takeId) return shot
  return { ...shot, activeTakeId: takeId }
}

/**
 * 当前 take：优先 `activeTakeId`，失效时回落到最新一条。
 * 旧镜头没有 takes 时返回 undefined，调用方继续用镜头自身的提示词生成。
 */
export function activeShotTake(shot: ShotRecord): ShotTake | undefined {
  const takes = shot.takes ?? []
  if (takes.length === 0) return undefined
  const selected = takes.find(take => take.id === shot.activeTakeId)
  return selected ?? takes[takes.length - 1]
}

/**
 * 把时间轴上归属该镜头的所有片段换成新产物。
 *
 * 只改 `assetPath`：起点、时长、源内偏移、速度、淡入淡出、转场、字幕样式全部保留，
 * 因此成片总时长和字幕不会漂移。字幕轨不参与（字幕走对白，不是媒体产物）。
 *
 * @returns 没有匹配片段、或已经指向新产物时返回**原数组**（引用相等），调用方可据此跳过落库。
 */
export function replaceShotTimelineAsset(
  tracks: readonly TimelineTrack[], shotId: string, assetPath: string,
): TimelineTrack[] {
  let changed = false
  const next = tracks.map(track => {
    if (track.kind === 'subtitle') return track
    let trackChanged = false
    const clips = track.clips.map(clip => {
      if (clip.shotId !== shotId || clip.assetPath === assetPath) return clip
      trackChanged = true
      return { ...clip, assetPath, inMs: 0 }
    })
    if (!trackChanged) return track
    changed = true
    return { ...track, clips }
  })
  return changed ? next : tracks as TimelineTrack[]
}

/**
 * 某镜头在给定产物上是否已有时间轴片段（用于「重拍后提示替换」而不是盲插新片段）。
 */
export function hasShotTimelineClip(tracks: readonly TimelineTrack[], shotId: string): boolean {
  return tracks.some(track => track.kind !== 'subtitle' && track.clips.some(clip => clip.shotId === shotId))
}

/**
 * 时间轴上该镜头的可替换片段（检查器/替换提示用）。
 * 与 {@link replaceShotTimelineAsset} 同口径：只算视频/音频轨，字幕走对白不参与。
 */
export function shotTimelineClips(tracks: readonly TimelineTrack[], shotId: string): TimelineClip[] {
  return tracks
    .filter(track => track.kind !== 'subtitle')
    .flatMap(track => track.clips.filter(clip => clip.shotId === shotId))
}
