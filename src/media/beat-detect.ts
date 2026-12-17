/**
 * BGM 节拍检测（`P1` 卡点）：解码 PCM → 能量起音 → 自相关估 BPM → 相位搜索。
 *
 * 分两层：
 * - {@link detectBeatsFromSamples} 是**纯函数**（不碰文件、不碰进程），可以用合成节拍信号单测；
 * - {@link detectBeatsFromFile} 只负责调 ffmpeg 把任意音视频解成单声道 PCM，再交给上面那层。
 *
 * 口径：只估 60–180 BPM（短剧 BGM 的实际区间），不做变速、不做小节/和弦识别；
 * 节拍不稳就返回 `undefined` 让界面如实说"没听出来"，而不是硬塞一个假 BPM。
 *
 * @module dsh-image-video/media/beat-detect
 */
import { spawn } from 'node:child_process'

/** 检测结果。 */
export interface DetectedBeats {
  /** 每分钟拍数（保留两位小数）。 */
  readonly bpm: number
  /** 第一拍相对解码起点的偏移（毫秒）。 */
  readonly offsetMs: number
  /** 自相关峰值（0–1，越大越像稳定节拍；给界面判断可信度用）。 */
  readonly confidence: number
}

/** 解码采样率：22050 足够分辨鼓点包络，又是 44100 的一半，解码更快。 */
export const BEAT_ANALYSIS_SAMPLE_RATE = 22050
/** 最多分析多少秒（5 分钟；再长的 BGM 短剧用不到，也避免一次性读太多内存）。 */
export const BEAT_ANALYSIS_MAX_SECONDS = 300
/** 检测区间（BPM）。 */
export const BEAT_DETECT_BPM_RANGE = { min: 60, max: 180 } as const
/** 置信度下限：低于它宁可不报，也不给一个看着专业却对不上鼓点的数。 */
export const MIN_BEAT_CONFIDENCE = 0.08
/** 能量帧长与帧移（采样点）：1024/512 ≈ 46ms/23ms 一帧。 */
const FRAME_SIZE = 1024
const HOP_SIZE = 512

/**
 * 从单声道 16 位 PCM 里估 BPM 与相位。
 * @param samples - 采样点（-32768..32767）。
 * @param sampleRate - 采样率（Hz）。
 * @returns 检测结果；素材太短、全静音或节拍不稳时 `undefined`。
 */
export function detectBeatsFromSamples(samples: Int16Array, sampleRate: number): DetectedBeats | undefined {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) return undefined
  if (samples.length < FRAME_SIZE * 4) return undefined
  const frameCount = Math.floor((samples.length - FRAME_SIZE) / HOP_SIZE) + 1
  if (frameCount < 32) return undefined

  // ① 每帧能量（RMS）
  const energy = new Float64Array(frameCount)
  for (let frame = 0; frame < frameCount; frame += 1) {
    const start = frame * HOP_SIZE
    let sum = 0
    for (let index = 0; index < FRAME_SIZE; index += 1) {
      const value = (samples[start + index] ?? 0) / 32768
      sum += value * value
    }
    energy[frame] = Math.sqrt(sum / FRAME_SIZE)
  }

  // ② 起音包络：能量的正向差分，负值截零——拍点落在"突然变响"的位置
  const novelty = new Float64Array(frameCount)
  let maxNovelty = 0
  for (let frame = 1; frame < frameCount; frame += 1) {
    const delta = Math.max(0, (energy[frame] ?? 0) - (energy[frame - 1] ?? 0))
    novelty[frame] = delta
    if (delta > maxNovelty) maxNovelty = delta
  }
  if (maxNovelty <= 0) return undefined

  // ③ 自相关 + 梳状打分定拍周期（先去掉均值，避免整体能量偏置把峰值拉平）
  const frameRate = sampleRate / HOP_SIZE
  const maxLag = Math.ceil((frameRate * 60) / BEAT_DETECT_BPM_RANGE.min)
  if (frameCount < maxLag * 3) return undefined

  let mean = 0
  for (const value of novelty) mean += value
  mean /= frameCount
  const centered = new Float64Array(frameCount)
  let variance = 0
  for (let frame = 0; frame < frameCount; frame += 1) {
    const value = (novelty[frame] ?? 0) - mean
    centered[frame] = value
    variance += value * value
  }
  if (variance <= 0) return undefined

  // 自相关伸长到 4 倍周期：梳状打分要看 2/3/4 倍处是否同样对齐
  const maxSearchLag = Math.min(frameCount - 1, maxLag * 4)
  const autocorr = new Float64Array(maxSearchLag + 2)
  for (let lag = 1; lag <= maxSearchLag; lag += 1) {
    let sum = 0
    for (let frame = 0; frame + lag < frameCount; frame += 1) sum += (centered[frame] ?? 0) * (centered[frame + lag] ?? 0)
    autocorr[lag] = sum / variance
  }
  // 非整数 lag 线性插值：500ms 一拍的周期是 21.54 帧，只取整数会让峰值在相邻帧之间来回跳
  const autocorrAt = (lag: number): number => {
    if (lag <= 0 || lag > maxSearchLag) return 0
    const lower = Math.floor(lag)
    const weight = lag - lower
    return (autocorr[lower] ?? 0) * (1 - weight) + (autocorr[lower + 1] ?? 0) * weight
  }
  /**
   * 某个 BPM 的梳状得分：真周期在 1/2/3/4 倍处都对得齐，
   * 只对上单一周期（例如把两拍当一拍）的候选分更低。
   */
  const scoreFor = (bpm: number): number => {
    const candidate = (frameRate * 60) / bpm
    let sum = 0
    let count = 0
    for (let multiple = 1; multiple <= 4; multiple += 1) {
      const lag = candidate * multiple
      if (lag >= frameCount - 1) break
      sum += autocorrAt(lag)
      count += 1
    }
    return count === 0 ? 0 : sum / count
  }
  let bestBpm = BEAT_DETECT_BPM_RANGE.min
  let bestScore = -Infinity
  for (let bpm = BEAT_DETECT_BPM_RANGE.min; bpm <= BEAT_DETECT_BPM_RANGE.max; bpm += 1) {
    const score = scoreFor(bpm)
    if (score > bestScore) {
      bestScore = score
      bestBpm = bpm
    }
  }
  // 倍频纠偏：半拍也明显对齐时取快的一档——短剧按 8 分音符切比把两拍当一拍有用
  if (bestBpm * 2 <= BEAT_DETECT_BPM_RANGE.max) {
    const doubled = scoreFor(bestBpm * 2)
    if (doubled >= bestScore * 0.85) {
      bestBpm *= 2
      bestScore = doubled
    }
  }
  // 抛物线细化：±1BPM 三点拟合，落到亚 BPM
  const leftScore = scoreFor(bestBpm - 1)
  const rightScore = scoreFor(bestBpm + 1)
  const curved = leftScore - 2 * bestScore + rightScore
  const shift = curved === 0 ? 0 : Math.max(-0.5, Math.min(0.5, (0.5 * (leftScore - rightScore)) / curved))
  const bpm = bestBpm + shift
  if (!Number.isFinite(bpm) || bpm < BEAT_DETECT_BPM_RANGE.min || bpm > BEAT_DETECT_BPM_RANGE.max) return undefined
  const confidence = bestScore
  const period = (frameRate * 60) / bpm

  // ④ 相位：在一拍内以 1/4 帧为步长滑一遍，取能对上最多起音的位置。
  // 用 floor 而不是 round：起音落在"这一帧里"（帧号 = floor(时刻 / 帧移)），
  // 带着小数相位才能与它逐拍对齐；整数相位在 500ms/120BPM 这种非整帧周期上会错半拍。
  const frameMs = (HOP_SIZE / sampleRate) * 1000
  const phaseSteps = Math.max(1, Math.ceil(period * 4))
  let bestPhase = 0
  let bestPhaseScore = -1
  for (let step = 0; step < phaseSteps; step += 1) {
    const phase = step / 4
    let score = 0
    for (let beat = 0; ; beat += 1) {
      const index = Math.floor(phase + beat * period)
      if (index >= frameCount) break
      score += novelty[index] ?? 0
    }
    if (score > bestPhaseScore) {
      bestPhaseScore = score
      bestPhase = phase
    }
  }
  if (confidence < MIN_BEAT_CONFIDENCE) return undefined

  return {
    bpm: Math.round(bpm * 100) / 100,
    // 相位落在"能量帧的起点"，而这一帧的窗口有 46ms 宽：加半个窗口把偏早的系统误差补回来，
    // 否则拍点线会整体比鼓点早约 25ms（听不出来，但卡点时会差小半帧）。
    offsetMs: Math.round(bestPhase * frameMs + ((FRAME_SIZE / 2) / sampleRate) * 1000),
    confidence: Math.round(confidence * 1000) / 1000,
  }
}

/** 解码参数（测试可缩短时长/换采样率）。 */
export interface BeatDetectOptions {
  readonly sampleRate?: number
  readonly maxSeconds?: number
  /** 解码超时（毫秒）：坏文件不该把请求挂死。 */
  readonly timeoutMs?: number
}

/** ffmpeg 解码参数：只出单声道 16 位裸 PCM 到 stdout。 */
export function beatDecodeArgs(file: string, sampleRate: number, maxSeconds: number): readonly string[] {
  return [
    '-hide_banner', '-nostdin', '-v', 'error',
    '-t', String(maxSeconds),
    '-i', file,
    '-vn', '-ac', '1', '-ar', String(sampleRate),
    '-acodec', 'pcm_s16le', '-f', 's16le', 'pipe:1',
  ]
}

/**
 * 解码一个音视频文件并检测节拍。
 * @param ffmpegPath - ffmpeg 可执行文件（宿主统一解析，不在这里找）。
 * @param file - 绝对路径。
 * @param options - 采样率/时长/超时。
 * @returns 检测结果；解码失败、无音轨或节拍不稳时 `undefined`。
 */
export async function detectBeatsFromFile(
  ffmpegPath: string,
  file: string,
  options: BeatDetectOptions = {},
): Promise<DetectedBeats | undefined> {
  const sampleRate = options.sampleRate ?? BEAT_ANALYSIS_SAMPLE_RATE
  const maxSeconds = options.maxSeconds ?? BEAT_ANALYSIS_MAX_SECONDS
  const limitBytes = sampleRate * 2 * maxSeconds
  const chunks: Buffer[] = []
  let bytes = 0
  const code = await new Promise<number>(resolve => {
    const child = spawn(ffmpegPath, beatDecodeArgs(file, sampleRate, maxSeconds), { windowsHide: true })
    const timer = setTimeout(() => { child.kill() }, options.timeoutMs ?? 20_000)
    child.stdout.on('data', (chunk: Buffer) => {
      if (bytes >= limitBytes) return
      const slice = chunk.subarray(0, limitBytes - bytes)
      chunks.push(slice)
      bytes += slice.length
    })
    // stderr 只用来排空管道，避免子进程写满缓冲卡住
    child.stderr.resume()
    child.on('error', () => { clearTimeout(timer); resolve(1) })
    child.on('close', value => { clearTimeout(timer); resolve(value ?? 0) })
  })
  const sampleCount = Math.floor(bytes / 2)
  if (code !== 0 || sampleCount === 0) return undefined
  const buffer = Buffer.concat(chunks, bytes)
  // Buffer 的底层 ArrayBuffer 可能带偏移，逐样本读最稳（也避免共享内存的坑）
  const samples = new Int16Array(sampleCount)
  for (let index = 0; index < sampleCount; index += 1) samples[index] = buffer.readInt16LE(index * 2)
  return detectBeatsFromSamples(samples, sampleRate)
}
