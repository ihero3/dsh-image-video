/**
 * 节拍网格（`P1` BGM 卡点）：BPM + 相位 → 时间轴上的拍点，用于网格显示与卡点吸附。
 *
 * 为什么只存两个数：3 分钟 120BPM 有 360 拍，若把每一拍都写成 `cutPoints` 会撞
 * `MAX_TRACK_CUT_POINTS`（200）上限，而且 BPM 一改就要重写几百个点。存
 * `{bpm, offsetMs}`、拍点随时算出来——落盘小、可改，与手打情绪切点互不干扰。
 *
 * 本模块零依赖（不 import 时间轴），这样域层校验、客户端渲染、宿主检测三处
 * 共用同一套拍点算法，不会各算一份算出不一样的格子。
 *
 * @module dsh-image-video/workbench/beat-grid
 */

/** 一条音频轨的节拍网格。 */
export interface BeatGrid {
  /** 每分钟拍数（40–240）。 */
  readonly bpm: number
  /** 第一拍相对时间轴 0 的偏移（毫秒，0 ≤ offsetMs < 一拍）。 */
  readonly offsetMs: number
}

/** BPM 允许范围：低于 40 已不像"拍"，高于 240 是舞曲碎拍，对短剧切镜没有指导意义。 */
export const BEAT_BPM_RANGE = { min: 40, max: 240 } as const
/** 泳道最多画多少条拍点线（防畸形 BPM × 超长时间轴把 DOM 撑爆）。 */
export const MAX_BEAT_LINES = 800
/** 吸附目标最多合并多少拍（30 分钟 @40BPM 也只有 1200 拍，留足余量）。 */
export const MAX_BEAT_SNAP_POINTS = 4000

/**
 * 一拍多少毫秒。
 * @param bpm - 每分钟拍数。
 * @returns 毫秒（bpm 非法时按 1 兜底，避免除零）。
 */
export function beatIntervalMs(bpm: number): number {
  if (!Number.isFinite(bpm) || bpm <= 0) return 60000
  return 60000 / bpm
}

/**
 * 把网格展开成拍点时间（毫秒，升序）。
 *
 * 只覆盖 `[0, totalMs]`：时间轴之外的拍点对吸附与显示都没有意义，
 * 算出来还会让数组无谓变长。
 * @param grid - 节拍网格。
 * @param totalMs - 时间轴总时长。
 * @param limit - 最多返回多少个（默认泳道上限）。
 * @returns 拍点毫秒数组。
 */
export function beatTimes(grid: BeatGrid, totalMs: number, limit = MAX_BEAT_LINES): readonly number[] {
  const interval = beatIntervalMs(grid.bpm)
  const first = Number.isFinite(grid.offsetMs) ? grid.offsetMs : 0
  if (!Number.isFinite(interval) || interval <= 0 || !Number.isFinite(totalMs) || totalMs <= 0) return []
  if (limit <= 0 || first > totalMs) return []
  const count = Math.ceil((totalMs - first) / interval)
  const out: number[] = []
  for (let index = 0; index <= count && out.length < limit; index += 1) {
    const at = Math.round(first + index * interval)
    if (at < 0) continue
    if (at > totalMs) break
    out.push(at)
  }
  return out
}

/**
 * 离某个时刻最近的一拍（闭式求，不展开数组）。
 * @param grid - 节拍网格。
 * @param ms - 时刻（毫秒）。
 * @returns 拍点毫秒；网格非法或算出来为负时 `undefined`。
 */
export function nearestBeatMs(grid: BeatGrid, ms: number): number | undefined {
  const interval = beatIntervalMs(grid.bpm)
  if (!Number.isFinite(interval) || interval <= 0 || !Number.isFinite(ms)) return undefined
  const index = Math.round((ms - grid.offsetMs) / interval)
  const at = Math.round(grid.offsetMs + index * interval)
  return at < 0 ? undefined : at
}

/**
 * 合并吸附目标：手打情绪切点 ∪ 节拍网格。
 *
 * 两边都没有时返回 `undefined`——与加网格之前完全一致（没有吸附），
 * 不会因为"多了个空网格"让拖动行为变样。
 * @param cutPoints - 情绪切点（毫秒）。
 * @param grid - 节拍网格；缺省表示没检测过。
 * @param totalMs - 时间轴总时长。
 * @returns 升序去重的吸附目标；为空时 `undefined`。
 */
export function mergeSnapTargets(
  cutPoints: readonly number[] | undefined,
  grid: BeatGrid | undefined,
  totalMs: number,
): readonly number[] | undefined {
  const beats = grid === undefined ? [] : beatTimes(grid, totalMs, MAX_BEAT_SNAP_POINTS)
  const merged = [...new Set([...(cutPoints ?? []), ...beats])].sort((left, right) => left - right)
  return merged.length === 0 ? undefined : merged
}
