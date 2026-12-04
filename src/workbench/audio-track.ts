/**
 * 逐行配音 → 时间轴音频轨（`P0-3` 入轨段），纯函数。
 *
 * 排布口径（与 P1-5「只补缺、不重排」同一套哲学）：
 * - **有画面片段**：音频起点对齐该镜视频片段的 `startMs`（音画同起点是剪辑默认语义）；
 *   时长取「真实音频时长」与「镜头时长」的较小者——素材比画面长不该挤压下一句；
 * - **没有画面片段**：**延后到所有对齐行排完之后**，按镜号顺序接在音频轨末尾。
 *   不塞进画面之间的空档，是因为那会把这句台词甩到成片之外的黑场尾上（有声无画面），
 *   音画彻底脱节；压在相邻画面上属于剪辑常规的 voice-over，比拉长黑场更可接受。
 *   越界由 {@link overdubOverflowMs} 如实提示，不自动裁。
 * - **已有音频片段**（同 `shotId`）：一律跳过，不覆盖用户可能手工调过的起点；
 * - 同一镜的多行（一个镜头只有一行，这里是防御）：只占一次位置。
 *
 * 不负责落库：调用方拿 `tracks` 走一次 `timelines/save`，并把计数做成提示。
 *
 * @module dsh-image-video/workbench/audio-track
 */
import type { TimelineClip, TimelineTrack } from './timeline.ts'
import { effectiveDurationMs, timelineDurationMs } from './timeline.ts'

/** 一行合成成功的配音（字段来自 `voice/synthesize` 的产物）。 */
export interface DubAudio {
  readonly shotId: string
  /** outputs 内的相对路径。 */
  readonly path: string
  /** 真实时长（毫秒）；`estimated` 为 true 表示这是估算值。 */
  readonly durationMs: number
  readonly estimated?: boolean
}

/** 铺音频轨的输入。 */
export interface DubAudioTrackInput {
  readonly tracks: readonly TimelineTrack[]
  /** 按镜号顺序排好的配音（顺序决定「无画面片段」时的落点）。 */
  readonly audios: readonly DubAudio[]
  /** 镜头 id → 画面片段起点（毫秒）；没有画面的镜头不给键。 */
  readonly videoStartByShot: Readonly<Record<string, number | undefined>> | ReadonlyMap<string, number | undefined>
  /** 镜头 id → 镜头时长（毫秒），用于把过长的音频裁到画面内。 */
  readonly shotSlotMs?: Readonly<Record<string, number | undefined>>
}

/** 铺音频轨的结果。 */
export interface DubAudioTrackPlan {
  readonly tracks: readonly TimelineTrack[]
  readonly added: number
  /** 已存在同镜音频片段而跳过（重复点击不堆副本）。 */
  readonly skipped: number
}

/** 片段 id：同一镜重复铺也只会拿到一个新 id，已有 id 一律避让。 */
function clipIdFor(shotId: string, used: Set<string>): string {
  const base = `clip-dub-${shotId.replace(/[^a-zA-Z0-9_-]/g, '-')}`
  let id = base
  let suffix = 2
  while (used.has(id)) id = `${base}-${suffix++}`
  used.add(id)
  return id
}

/**
 * 把合成好的配音铺进音频轨。
 * @param input - 见 {@link DubAudioTrackInput}。
 * @returns 新轨道数组与计数；没有任何可铺行时**原样返回同一个数组**（调用方据此判断不必落库）。
 */
export function planDubAudioTrack(input: DubAudioTrackInput): DubAudioTrackPlan {
  const { tracks, audios, shotSlotMs = {} } = input
  const startOf = (shotId: string): number | undefined => (
    input.videoStartByShot instanceof Map
      ? input.videoStartByShot.get(shotId)
      : (input.videoStartByShot as Readonly<Record<string, number | undefined>>)[shotId]
  )
  const audioTrack = tracks.find(track => track.kind === 'audio')
  const existing = audioTrack?.clips ?? []
  const placed = new Set(existing.map(clip => clip.shotId).filter((id): id is string => typeof id === 'string' && id !== ''))
  const used = new Set(tracks.flatMap(track => track.clips.map(clip => clip.id)))
  const added: TimelineClip[] = []
  let skipped = 0
  /** 音频轨的「末尾」游标：已有片段与本次已排片段的最大终点，无画面行从这里接上。 */
  let cursor = existing.reduce((max, clip) => Math.max(max, clip.startMs + effectiveDurationMs(clip)), 0)

  /**
   * 排序：先排**有画面**的行（音画对齐优先），再排无画面的行（接末尾补白）。
   * 两批内部都保持传入顺序，即镜号顺序。
   */
  const aligned: DubAudio[] = []
  const trailing: DubAudio[] = []
  for (const audio of audios) {
    // 空路径不铺（宿主 normalizeTimelineTracks 会拒），时长非正数也不铺（播放不出来）
    if (audio.path.trim() === '' || !Number.isFinite(audio.durationMs) || audio.durationMs <= 0) continue
    if (placed.has(audio.shotId)) { skipped += 1; continue }
    if (startOf(audio.shotId) === undefined) trailing.push(audio)
    else aligned.push(audio)
  }

  /** 落一个片段并按实际终点推进游标。 */
  const push = (audio: DubAudio, startMs: number): void => {
    const slot = shotSlotMs[audio.shotId]
    const duration = Math.max(1, Math.round(
      slot !== undefined && slot > 0 ? Math.min(audio.durationMs, slot) : audio.durationMs,
    ))
    added.push({ id: clipIdFor(audio.shotId, used), startMs, durationMs: duration, assetPath: audio.path, shotId: audio.shotId })
    placed.add(audio.shotId)
    cursor = Math.max(cursor, startMs + duration)
  }

  for (const audio of aligned) push(audio, Math.max(0, Math.round(startOf(audio.shotId)!)))
  for (const audio of trailing) push(audio, cursor)

  if (added.length === 0) return { tracks, added: 0, skipped }
  const nextClips = [...existing, ...added].sort((left, right) => left.startMs - right.startMs)
  const result = audioTrack === undefined
    ? [...tracks, { id: 'track-audio', kind: 'audio' as const, clips: nextClips }]
    : tracks.map(track => (track.kind === 'audio' ? { ...track, clips: nextClips } : track))
  return { tracks: result, added: added.length, skipped }
}

/**
 * 从轨道里读出「镜头 id → 画面片段起点」，供 {@link planDubAudioTrack} 对齐画面。
 * 同一镜有多条视频片段时取**最早**那条（音画对齐以第一次出现为准）。
 * @param tracks - 时间轴轨道。
 * @returns 镜头 id → 起点毫秒。
 */
export function videoStartsByShot(tracks: readonly TimelineTrack[]): Record<string, number> {
  const map: Record<string, number> = {}
  for (const track of tracks) {
    if (track.kind !== 'video') continue
    for (const clip of track.clips) {
      const shotId = clip.shotId
      if (shotId === undefined || shotId === '') continue
      const current = map[shotId]
      if (current === undefined || clip.startMs < current) map[shotId] = clip.startMs
    }
  }
  return map
}

/**
 * 音频轨铺完后还会不会超出画面总长：超出部分在成片里是「有声无画面」的黑场，
 * 界面要如实提示（不自动裁，用户可能就是要尾音收在画面外）。
 * @param tracks - 铺好之后的轨道。
 * @returns 需要提示的越界毫秒数；0 表示音频完全在画面内。
 */
export function overdubOverflowMs(tracks: readonly TimelineTrack[]): number {
  const video = tracks.filter(track => track.kind === 'video')
  const audio = tracks.filter(track => track.kind === 'audio')
  if (video.length === 0 || audio.length === 0) return 0
  return Math.max(0, timelineDurationMs(audio) - timelineDurationMs(video))
}
