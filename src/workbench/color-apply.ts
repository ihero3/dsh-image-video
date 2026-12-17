/**
 * 整集调色套用（`F-65`）：把一档调色一次写到本集所有视频片段，或整集清除。
 *
 * 为什么单独一个纯函数：调色本来是**片段级**字段（`TimelineClip.color`），逐片段点
 * 一集几十个镜头就是几十次重复操作。套用本身没有新语义，只是批量写——但"覆盖了谁"
 * 必须先算清楚给用户看，所以放在域层单测，界面只负责确认与提示。
 *
 * 口径：
 * - 只碰**视频轨**的片段（字幕/音频没有调色字段，算 `skipped`）；
 * - 恒等档（全默认值 / `preset: 'none'`）等价于清除，不写空字段；
 * - 已经是目标档的片段不重写、不算 `changed`（与字幕预设套用同一口径）；
 * - 原本有**另一套**调色的片段计入 `overwritten`（界面据此弹确认）。
 *
 * @module dsh-image-video/workbench/color-apply
 */
import { COLOR_GRADE_DEFAULTS, COLOR_GRADE_RANGES, type ClipColorGrade } from './clip-effects.ts'
import type { TimelineTrack } from './timeline.ts'

/** 套用结果。 */
export interface ColorApplyResult {
  /** 新轨道（没有任何改动时**原样返回**，调用方据此跳过落库）。 */
  readonly tracks: readonly TimelineTrack[]
  /** 真被改写的片段数（已经是目标档的不算）。 */
  readonly changed: number
  /** 其中原本已有另一套调色、被覆盖的片段数。 */
  readonly overwritten: number
  /** 看得到但改不了的片段数（字幕/音频轨）。 */
  readonly skipped: number
}

/** 归一化后的调色（恒等档 → `undefined`）。 */
type NormalizedGrade = {
  preset?: Exclude<NonNullable<ClipColorGrade['preset']>, 'none'>
  brightness?: number
  contrast?: number
  saturation?: number
  hue?: number
  lutFile?: string
}

/**
 * 归一化一档调色：夹到合法区间、去掉恒等值与空值。
 *
 * 夹取与 UI 的 `clamp` 同一口径：这个函数是写入文档前的最后一道，
 * 没有它，一个越界值会一路写到宿主校验才炸（保存失败，还看不出是哪一步传坏了）。
 *
 * @param grade - 原始档位。
 * @returns 归一化档位；没有任何有效值时 `undefined`（等于"没有调色"）。
 */
export function normalizeColorGrade(grade: ClipColorGrade | undefined): ClipColorGrade | undefined {
  if (grade === undefined) return undefined
  const next: NormalizedGrade = {}
  if (grade.preset !== undefined && grade.preset !== 'none') next.preset = grade.preset
  const lut = grade.lutFile?.trim() ?? ''
  if (lut !== '') next.lutFile = lut
  for (const key of ['brightness', 'contrast', 'saturation', 'hue'] as const) {
    const value = grade[key]
    if (value === undefined || !Number.isFinite(value)) continue
    const range = COLOR_GRADE_RANGES[key]
    const clamped = Math.min(range.max, Math.max(range.min, value))
    // 恒等值不落库（与宿主归一化同一口径）
    if (clamped === COLOR_GRADE_DEFAULTS[key]) continue
    next[key] = Math.round(clamped * 1000) / 1000
  }
  return Object.keys(next).length === 0 ? undefined : next
}

/**
 * 两档调色是否等价（`preset: 'none'` 与缺省等价，`lutFile` 忽略首尾空格）。
 * @param left - 左。
 * @param right - 右。
 * @returns 等价时 true。
 */
export function sameColorGrade(left: ClipColorGrade | undefined, right: ClipColorGrade | undefined): boolean {
  const normalizedLeft = normalizeColorGrade(left)
  const normalizedRight = normalizeColorGrade(right)
  if (normalizedLeft === undefined || normalizedRight === undefined) return normalizedLeft === normalizedRight
  return (['preset', 'brightness', 'contrast', 'saturation', 'hue', 'lutFile'] as const)
    .every(key => normalizedLeft[key] === normalizedRight[key])
}

/**
 * 把一档调色套到整条时间轴的所有视频片段。
 * @param tracks - 现有轨道。
 * @param grade - 目标档位；`undefined` 或恒等档 = 整集清除调色。
 * @returns 新轨道与计数（`changed` 为 0 时 `tracks` 就是传入那个数组）。
 */
export function applyColorGradeToVideoClips(
  tracks: readonly TimelineTrack[],
  grade: ClipColorGrade | undefined,
): ColorApplyResult {
  const target = normalizeColorGrade(grade)
  let changed = 0
  let overwritten = 0
  let skipped = 0
  const nextTracks = tracks.map(track => {
    if (track.kind !== 'video') {
      skipped += track.clips.length
      return track
    }
    let trackChanged = false
    const clips = track.clips.map(clip => {
      if (target === undefined) {
        // 清除：本来就没有调色的片段不动，也不留一个 `color: undefined` 的键
        if (clip.color === undefined) return clip
        changed += 1
        overwritten += 1
        trackChanged = true
        const cleared = { ...clip }
        delete cleared.color
        return cleared
      }
      if (sameColorGrade(clip.color, target)) return clip
      if (clip.color !== undefined) overwritten += 1
      changed += 1
      trackChanged = true
      return { ...clip, color: target }
    })
    return trackChanged ? { ...track, clips } : track
  })
  return { tracks: changed === 0 ? tracks : nextTracks, changed, overwritten, skipped }
}
