/**
 * 区间删除 + 合拢（`P1-6` 粗剪的机械那一半，2026-12-04 第十一轮）。
 *
 * 用途：删掉时间轴上一段（最常见的来源是**一句字幕**），并把后面所有片段整体左移，
 * 不留空隙。剪辑里这叫 ripple delete——ASR 那边给出时间码之后，「删一句废词」
 * 就是删它覆盖的区间；没有 ASR 时，台词生成的字幕轨、SRT 导入、手工加的字幕同样适用。
 *
 * 四条口径（都是踩过或差点踩到的）：
 * - **时长有两套坐标系**：`clip.durationMs` 是**源内**截取长度（导出 `-t` 用），时间轴上
 *   实际占用是 `effectiveDurationMs = durationMs / speed`。切掉 Δ 的时间轴时长，源内要扣
 *   `Δ × speed`，否则变速片段越删越短。`inMs` 同理按 `speed` 折算。
 * - **切在片段中间要一分为二**，右半是新片段：`inMs` 往后挪、转场丢弃（拆开后它的上一段
 *   是同一素材的左半，连续帧交叉淡化会闪）、关键帧整体左移再裁到新长度。
 * - **片段尾被削掉时转场一起丢**：转场是「与下一段交界」的语义，交界没了还留着只会让导出
 *   多算一次 `xfade`。淡入淡出按新长度收敛（淡入 + 淡出不能超过片段本身）。
 * - **一次只删一段**：多句废词让用户一句一句删，撤销也就一步一句，比「批量删完再猜哪句
 *   删错了」好用。
 */
import { fitKeyframesToClip, type ClipKeyframe } from './clip-effects.ts'
import { effectiveDurationMs, type TimelineClip, type TimelineTrack } from './timeline.ts'

/** 要删掉的时间区间（时间轴毫秒，左闭右开）。 */
export interface CutRange {
  readonly startMs: number
  readonly endMs: number
}

/** 区间删除的结果。 */
export interface CutResult {
  readonly tracks: readonly TimelineTrack[]
  /** 被整段删掉的片段数。 */
  readonly removed: number
  /** 被削短的片段数（一分为二的两半各算一条）。 */
  readonly trimmed: number
  /** 一分为二的片段数。 */
  readonly split: number
  /** 实际删掉的时间（毫秒）。 */
  readonly removedMs: number
  /** 因此被丢弃的转场数。 */
  readonly droppedTransitions: number
}

/** 关键帧窗口：丢掉 `[0, fromMs)` 里的帧，其余左移 `fromMs`，再裁到新长度。 */
function windowKeyframes(
  keyframes: readonly ClipKeyframe[] | undefined,
  fromMs: number,
  spanMs: number,
): ClipKeyframe[] | undefined {
  if (keyframes === undefined || keyframes.length === 0) return undefined
  const kept = keyframes
    .filter(keyframe => keyframe.atMs >= fromMs)
    .map(keyframe => ({ ...keyframe, atMs: Math.max(0, Math.round(keyframe.atMs - fromMs)) }))
  if (kept.length === 0) return undefined
  const fitted = fitKeyframesToClip(kept, spanMs)
  return fitted.length === 0 ? undefined : fitted
}

/** 换掉关键帧字段（`undefined` 表示整段没有关键帧，字段直接不写）。 */
function withKeyframes(clip: TimelineClip, keyframes: ClipKeyframe[] | undefined): TimelineClip {
  if (keyframes !== undefined) return { ...clip, keyframes }
  if (clip.keyframes === undefined) return clip
  const { keyframes: _dropped, ...rest } = clip
  return rest as TimelineClip
}

/** 去掉转场字段；返回是否真的去掉了。 */
function withoutTransition(clip: TimelineClip): { clip: TimelineClip; dropped: boolean } {
  if (clip.transition === undefined) return { clip, dropped: false }
  const { transition: _transition, transitionDurationMs: _duration, ...rest } = clip
  return { clip: rest as TimelineClip, dropped: true }
}

/** 去掉淡入淡出（新的一段开头不该从黑场淡入）。 */
function withoutFade(clip: TimelineClip): TimelineClip {
  if (clip.fade === undefined) return clip
  const { fade: _fade, ...rest } = clip
  return rest as TimelineClip
}

/** 按时间轴时长重算 `durationMs`（源内长度 = 时间轴时长 × 速度）。 */
function resize(clip: TimelineClip, spanMs: number): TimelineClip {
  const speed = clip.speed ?? 1
  return { ...clip, durationMs: Math.max(1, Math.round(spanMs * speed)) }
}

/** 淡入淡出收敛到新长度的一半。 */
function clampFade(clip: TimelineClip, spanMs: number): TimelineClip {
  if (clip.fade === undefined) return clip
  const limit = Math.max(0, Math.floor(spanMs / 2))
  if (clip.fade <= limit) return clip
  return limit === 0 ? withoutFade(clip) : { ...clip, fade: limit }
}

/**
 * 删除一个时间区间，并把切口之后的片段整体左移合拢。
 *
 * 三条轨一起处理：只改一条会让音画/字幕错位，比不删更糟。
 *
 * @param tracks - 轨道。
 * @param range - 要删的区间（时间轴毫秒）；`endMs <= startMs` 时原样返回。
 * @param newId - 拆分产生的新片段 id 生成器。
 * @returns 新轨道与统计。
 */
export function cutTimelineRange(
  tracks: readonly TimelineTrack[],
  range: CutRange,
  newId: () => string,
): CutResult {
  const a = Math.max(0, Math.round(range.startMs))
  const b = Math.round(range.endMs)
  if (!(b > a)) {
    return { tracks, removed: 0, trimmed: 0, split: 0, removedMs: 0, droppedTransitions: 0 }
  }
  const cutLen = b - a
  let removed = 0
  let trimmed = 0
  let splitCount = 0
  let droppedTransitions = 0
  /** 内容真正到哪儿结束：切口落在内容之后时，报「删了 0 秒」而不是报区间长度。 */
  const contentEnd = tracks.reduce(
    (longest, track) => track.clips.reduce(
      (sum, clip) => Math.max(sum, clip.startMs + effectiveDurationMs(clip)),
      longest,
    ),
    0,
  )

  const nextTracks = tracks.map(track => {
    const clips: TimelineClip[] = []
    for (const clip of track.clips) {
      const span = effectiveDurationMs(clip)
      const start = clip.startMs
      const end = start + span

      // 完全在切口之前：不动
      if (end <= a) { clips.push(clip); continue }
      // 完全在切口之后：整体左移
      if (start >= b) { clips.push({ ...clip, startMs: start - cutLen }); continue }
      // 完全落在切口里：整段删
      if (start >= a && end <= b) { removed += 1; continue }

      // 只有尾巴被削：留前半
      if (start < a && end <= b) {
        const spanNext = a - start
        const dropped = withoutTransition(clip)
        if (dropped.dropped) droppedTransitions += 1
        const left = withKeyframes(dropped.clip, windowKeyframes(clip.keyframes, 0, spanNext))
        clips.push(clampFade(resize(left, spanNext), spanNext))
        trimmed += 1
        continue
      }

      // 只有头被削：`inMs` 往后挪，起点落在切口左边界（左移后正好是 a）
      if (start >= a) {
        const spanNext = end - b
        const delta = b - start
        const speed = clip.speed ?? 1
        const dropped = withoutTransition(clip)
        if (dropped.dropped) droppedTransitions += 1
        const shifted = withKeyframes(dropped.clip, windowKeyframes(clip.keyframes, delta, spanNext))
        const moved: TimelineClip = {
          ...shifted,
          startMs: a,
          inMs: (clip.inMs ?? 0) + Math.round(delta * speed),
        }
        clips.push(clampFade(resize(moved, spanNext), spanNext))
        trimmed += 1
        continue
      }

      // 切口整段落在片段内部：一分为二，右半贴到切口左边界
      const leftSpan = a - start
      const rightSpan = end - b
      const delta = b - start
      const speed = clip.speed ?? 1
      const left = clampFade(
        resize(withKeyframes(clip, windowKeyframes(clip.keyframes, 0, leftSpan)), leftSpan),
        leftSpan,
      )
      const rightHead = withoutFade(withoutTransition(clip).clip)
      const rightBase = withKeyframes(rightHead, windowKeyframes(clip.keyframes, delta, rightSpan))
      const right: TimelineClip = clampFade(
        resize({
          ...rightBase,
          id: newId(),
          startMs: a,
          inMs: (clip.inMs ?? 0) + Math.round(delta * speed),
        }, rightSpan),
        rightSpan,
      )
      if (clip.transition !== undefined) droppedTransitions += 1
      clips.push(left, right)
      trimmed += 2
      splitCount += 1
    }
    return { ...track, clips }
  })

  return {
    tracks: nextTracks,
    removed,
    trimmed,
    split: splitCount,
    removedMs: a >= contentEnd ? 0 : Math.min(cutLen, contentEnd - a),
    droppedTransitions,
  }
}
