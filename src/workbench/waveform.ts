/**
 * 音频波形（P1-3）：把解码后的采样折成固定桶数的峰值，画在时间轴片段上。
 *
 * 为什么单独一层：取样是纯计算，**不能放进 React state**（一段 3 分钟 48k 音频有
 * 860 万采样，存进组件状态就是每次渲染重算 + 内存翻倍）。界面按 `assetPath` 缓存
 * 桶数组，这里只负责「采样 → 桶」这一步，方便单测与复用。
 */

/** 峰值折桶的默认桶数（1280px 宽片段上足够细，又不至于画不动）。 */
export const DEFAULT_WAVEFORM_BUCKETS = 240
/** 单次最多折多少桶（挡住畸值把画布撑爆）。 */
export const MAX_WAVEFORM_BUCKETS = 2000

/**
 * 采样折成峰值桶：每桶取绝对值最大值，并夹到 0–1。
 * @param samples - 单声道采样（-1..1）；多声道请先在调用侧做平均或取最大。
 * @param buckets - 桶数（1–2000）。
 * @returns 长度等于 `buckets` 的峰值数组；空采样时全 0。
 */
export function computeWaveformPeaks(samples: ArrayLike<number>, buckets: number = DEFAULT_WAVEFORM_BUCKETS): number[] {
  const count = Math.max(1, Math.min(MAX_WAVEFORM_BUCKETS, Math.round(buckets)))
  const peaks = new Array<number>(count).fill(0)
  const total = samples.length
  if (total === 0) return peaks
  // 采样数少于桶数时按比例放大：一个采样覆盖多个桶，波形不至于变成几根孤立的针
  for (let bucket = 0; bucket < count; bucket += 1) {
    const from = Math.floor((bucket * total) / count)
    const to = Math.max(from + 1, Math.floor(((bucket + 1) * total) / count))
    let peak = 0
    for (let index = from; index < to && index < total; index += 1) {
      const value = Math.abs(samples[index] ?? 0)
      if (value > peak) peak = value
    }
    peaks[bucket] = Math.min(1, peak)
  }
  return peaks
}

/**
 * 把多声道交错采样折成单声道（取各声道绝对值最大，保证左右声道都听得见的峰值都能看到）。
 * @param channels - 交错采样。
 * @param channelCount - 声道数（≥1）。
 * @returns 单声道采样；声道数为 1 时原样返回。
 */
export function toMonoSamples(channels: ArrayLike<number>, channelCount: number): Float32Array {
  const width = Math.max(1, Math.round(channelCount))
  if (width === 1) return Float32Array.from(channels)
  const length = Math.floor(channels.length / width)
  const mono = new Float32Array(length)
  for (let index = 0; index < length; index += 1) {
    let peak = 0
    for (let channel = 0; channel < width; channel += 1) {
      const value = Math.abs(channels[index * width + channel] ?? 0)
      if (value > peak) peak = value
    }
    // 保留符号没有意义（波形只画幅度），但保留原值让下游还能做别的计算
    mono[index] = peak
  }
  return mono
}

/**
 * 波形缓存键：同一素材换分辨率/桶数才失效，单纯换片段不必重解码。
 * @param assetPath - 素材路径（宿主给的可能是反斜杠路径）。
 * @param buckets - 桶数。
 * @returns 缓存键。
 */
export function waveformCacheKey(assetPath: string, buckets: number): string {
  const name = assetPath.split(/[\\/]/).pop() ?? assetPath
  return `${name}@${Math.max(1, Math.round(buckets))}`
}

/**
 * 片段内的波形切片：按 `inMs` 与时长从整段峰值里截一段（片段可能只用了素材中间一截）。
 * @param peaks - 整段素材的峰值桶。
 * @param assetDurationMs - 素材总时长（毫秒）；≤0 时原样返回。
 * @param inMs - 片段在素材内的入点。
 * @param durationMs - 片段截取的素材长度（未变速折算）。
 * @param buckets - 目标桶数（通常等于画布像素宽 / 2）。
 * @returns 目标长度的峰值数组。
 */
export function sliceWaveform(
  peaks: readonly number[],
  assetDurationMs: number,
  inMs: number,
  durationMs: number,
  buckets: number,
): number[] {
  const count = Math.max(1, Math.min(MAX_WAVEFORM_BUCKETS, Math.round(buckets)))
  if (peaks.length === 0 || assetDurationMs <= 0) return new Array<number>(count).fill(0)
  const start = Math.max(0, Math.min(1, inMs / assetDurationMs))
  const end = Math.max(start, Math.min(1, (inMs + Math.max(1, durationMs)) / assetDurationMs))
  const slice: number[] = []
  for (let bucket = 0; bucket < count; bucket += 1) {
    const from = Math.floor((start + ((end - start) * bucket) / count) * peaks.length)
    const to = Math.max(from + 1, Math.floor((start + ((end - start) * (bucket + 1)) / count) * peaks.length))
    let peak = 0
    for (let index = from; index < to && index < peaks.length; index += 1) {
      const value = peaks[index] ?? 0
      if (value > peak) peak = value
    }
    slice.push(peak)
  }
  return slice
}
