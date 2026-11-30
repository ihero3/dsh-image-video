/**
 * 素材入轨的时长口径（2026-11-29）。
 *
 * 以前三条入轨路径（拖拽、素材选择器、Agent）都把 `durationMs` 写死成 3000，
 * 10 秒的片子进时间轴也只占 3 秒，监视器总时长随之错得离谱。现在统一先探测
 * 素材真实时长；探测不到（ffmpeg 不可用、文件不在、不是有效媒体）才回落兜底值。
 *
 * 这段逻辑被浏览器端与宿主/Agent 共用，放域层免得三处各写一份"有效数字"判断。
 */

/** 探测不到时的兜底片段时长（毫秒）。 */
export const DEFAULT_CLIP_DURATION_MS = 3000

/** 探测结果里我们关心的部分（与 `probeMediaSpec` 同构）。 */
export interface DurationProbeSpec {
  readonly durationMs?: number
}

/**
 * 探测结果里可用的真实时长；没有有效值时返回 `undefined`。
 *
 * 只有正数、有限、非 NaN 的毫秒值才算数，坏数据绝不写进时间轴。
 */
export function positiveDurationMs(spec: DurationProbeSpec | undefined): number | undefined {
  const ms = spec?.durationMs
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.round(ms) : undefined
}

/** 探测结果 → 片段时长；探测不到时回落兜底值。 */
export function resolveClipDurationMs(
  spec: DurationProbeSpec | undefined,
  fallback: number = DEFAULT_CLIP_DURATION_MS,
): number {
  return positiveDurationMs(spec) ?? fallback
}
