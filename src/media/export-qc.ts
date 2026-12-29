/**
 * 导出前质检（`F-64`）：把 ffmpeg 的黑场 / 静音 / 削波检测结果翻译成"能定位的问题"。
 *
 * 存在意义：时间轴校验（`workbench/validate.ts`）只看文档结构，看不了**素材内容**——
 * 黑屏 3 秒、整段没人声、爆音削波这类问题只有解码后才看得见，等成片导出来才发现，
 * 返工成本就是一次完整渲染。这里在导出前扫一遍素材，把问题落在时间轴的具体毫秒上。
 *
 * 三层：
 * - {@link parseQcStderr} 纯函数：解析 ffmpeg 的 stderr（可单测，不碰进程）；
 * - {@link inspectExportQc}：调 ffmpeg 解一遍素材（`-f null`，不落文件）再交给上面那层；
 * - {@link anchorQcIssue} 纯函数：把素材内部时间换算成时间轴位置（含 `inMs`/`speed`）。
 *
 * @module dsh-image-video/media/export-qc
 */
import { spawn } from 'node:child_process'
import type { TimelineTrack } from '../workbench/timeline.ts'

/** 质检问题类型。 */
export type ExportQcKind = 'black' | 'silence' | 'loud'

/** 一条质检问题（时间都是**素材内部**毫秒）。 */
export interface ExportQcIssue {
  readonly kind: ExportQcKind
  readonly startMs?: number
  readonly endMs?: number
  /** 面向人的一句话：哪里有问题 + 大概怎么改。 */
  readonly message: string
}

/** 黑场判定下限（秒）：短于这个时长多半是转场/闪白，不值得报警。 */
export const QC_BLACK_MIN_MS = 500
/** 静音判定下限（秒）：台词之间的正常停顿不该被报成问题。 */
export const QC_SILENCE_MIN_MS = 2000
/** 削波判定：峰值到达 0 dB 附近就是已经削了（-0.1 dB 容差）。 */
export const QC_CLIP_PEAK_DB = -0.1
/** 一次质检最多列多少条问题（再多界面也读不过来）。 */
export const QC_MAX_ISSUES = 40
/** 一次预检最多扫多少个素材（每个素材都要解码一遍，排队等太久不如先给前几个）。 */
export const QC_MAX_ASSETS = 8
/** 单次质检最多扫多少秒（与节拍检测同一口径：5 分钟）。 */
export const QC_MAX_SECONDS = 300

/** 质检参数。 */
export interface ExportQcLimits {
  readonly blackMinMs: number
  readonly silenceMinMs: number
  readonly clipPeakDb: number
  readonly maxIssues: number
}

/** 默认阈值。 */
export const EXPORT_QC_LIMITS: ExportQcLimits = {
  blackMinMs: QC_BLACK_MIN_MS,
  silenceMinMs: QC_SILENCE_MIN_MS,
  clipPeakDb: QC_CLIP_PEAK_DB,
  maxIssues: QC_MAX_ISSUES,
}

/** 解析结果。 */
export interface ExportQcParseResult {
  readonly issues: readonly ExportQcIssue[]
  /** 被条数上限截掉的问题数（0 = 全列出来了）。 */
  readonly dropped: number
}

/**
 * 把毫秒格式化成 `分:秒.十分位`（`0:03.2`）。
 * @param ms - 毫秒（负数按 0）。
 * @returns 时间串。
 */
export function formatQcTime(ms: number): string {
  const total = Math.max(0, Math.round(ms))
  const seconds = Math.floor(total / 1000)
  const tenths = Math.floor((total % 1000) / 100)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}.${tenths}`
}

/** ffmpeg 的秒数字段 → 毫秒；非法值返回 undefined。 */
function secondsToMs(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 1000) : undefined
}

/** 一个闭区间（素材内部毫秒）。 */
interface QcSpan {
  readonly startMs: number
  readonly endMs?: number
}

/** `blackdetect` 的输出：`black_start:0 black_end:2.96 black_duration:2.96`。 */
function parseBlackSpans(stderr: string): QcSpan[] {
  const spans: QcSpan[] = []
  for (const match of stderr.matchAll(/black_start:\s*([\d.]+)(?:\s+black_end:\s*([\d.]+))?/gu)) {
    const startMs = secondsToMs(match[1])
    if (startMs === undefined) continue
    const endMs = secondsToMs(match[2])
    spans.push(endMs === undefined ? { startMs } : { startMs, endMs })
  }
  return spans
}

/**
 * `silencedetect` 的输出：开始与结束分两行打（`silence_start: 1.2` /
 * `silence_end: 2.4 | silence_duration: 1.2`），按出现顺序配对。
 * 文件在静音中结束时会只有 start 没有 end——那种算不出时长，不报。
 */
function parseSilenceSpans(stderr: string): QcSpan[] {
  const starts: number[] = []
  const ends: number[] = []
  for (const match of stderr.matchAll(/silence_start:\s*(-?[\d.]+)/gu)) {
    const value = secondsToMs(match[1])
    if (value !== undefined) starts.push(value)
  }
  for (const match of stderr.matchAll(/silence_end:\s*(-?[\d.]+)/gu)) {
    const value = secondsToMs(match[1])
    if (value !== undefined) ends.push(value)
  }
  return starts.map((startMs, index) => {
    const endMs = ends[index]
    return endMs === undefined ? { startMs } : { startMs, endMs }
  })
}

/**
 * 峰值电平：`volumedetect` 的 `max_volume:` 与 `astats` 的 `Peak level dB:` 都认。
 * @returns 峰值（dB，取最大）；没有任何电平行时 undefined。
 */
function parsePeakDb(stderr: string): number | undefined {
  let peak: number | undefined
  for (const match of stderr.matchAll(/(?:max_volume|Peak level dB):\s*(-?[\d.]+)\s*dB/gu)) {
    const value = Number(match[1])
    if (!Number.isFinite(value)) continue
    if (peak === undefined || value > peak) peak = value
  }
  return peak
}

/**
 * 解析 ffmpeg 质检输出（纯函数）。
 * @param stderr - ffmpeg 的 stderr（`-v info` 级别）。
 * @param limits - 阈值（默认 {@link EXPORT_QC_LIMITS}）。
 * @returns 问题清单（按时间升序，最多 `limits.maxIssues` 条）+ 被截掉的条数。
 */
export function parseQcStderr(
  stderr: string,
  limits: ExportQcLimits = EXPORT_QC_LIMITS,
  locale: 'zh' | 'en' = 'zh',
): ExportQcParseResult {
  const issues: ExportQcIssue[] = []
  const text = QC_TEXT[locale]

  for (const span of parseBlackSpans(stderr)) {
    if (span.endMs === undefined) continue
    const duration = span.endMs - span.startMs
    if (duration < limits.blackMinMs) continue
    issues.push({
      kind: 'black',
      startMs: span.startMs,
      endMs: span.endMs,
      message: text.black(formatQcTime(span.startMs), formatQcTime(span.endMs), (duration / 1000).toFixed(1)),
    })
  }

  for (const span of parseSilenceSpans(stderr)) {
    if (span.endMs === undefined) continue
    const duration = span.endMs - span.startMs
    if (duration < limits.silenceMinMs) continue
    issues.push({
      kind: 'silence',
      startMs: span.startMs,
      endMs: span.endMs,
      message: text.silence(formatQcTime(span.startMs), formatQcTime(span.endMs), (duration / 1000).toFixed(1)),
    })
  }

  const peak = parsePeakDb(stderr)
  if (peak !== undefined && peak >= limits.clipPeakDb) {
    issues.push({
      kind: 'loud',
      message: text.loud(peak.toFixed(1)),
    })
  }

  // 没有时间的（削波）排最后：它们不指向具体某一秒，但同样要说
  const ordered = [...issues].sort((left, right) => (left.startMs ?? Infinity) - (right.startMs ?? Infinity))
  return { issues: ordered.slice(0, limits.maxIssues), dropped: Math.max(0, ordered.length - limits.maxIssues) }
}

/** 质检执行参数。 */
export interface ExportQcOptions {
  readonly maxSeconds?: number
  /** 解码超时（毫秒）：坏文件不该把预检挂死。 */
  readonly timeoutMs?: number
  /** 提示文案语言（默认中文，英文界面由 RPC 透传）。 */
  readonly locale?: 'zh' | 'en'
}

/** 质检提示双语模板。 */
const QC_TEXT = {
  zh: {
    black: (start: string, end: string, sec: string) =>
      `素材里 ${start}–${end}（${sec} 秒）是黑屏：素材可能没渲染成功，或者这段本来就是空镜。`,
    silence: (start: string, end: string, sec: string) =>
      `素材里 ${start}–${end}（${sec} 秒）完全没有声音：确认配音 / BGM 是不是漏了。`,
    loud: (peak: string) =>
      `音频峰值 ${peak} dB 已经削波：导出会有爆音，把这段素材的音量降 1–2 dB 再导。`,
  },
  en: {
    black: (start: string, end: string, sec: string) =>
      `Black screen in the asset at ${start}–${end} (${sec}s): the clip may not have rendered, or it may be an intentional blank shot.`,
    silence: (start: string, end: string, sec: string) =>
      `Completely silent at ${start}–${end} (${sec}s): check whether voiceover / BGM is missing.`,
    loud: (peak: string) =>
      `Audio peak ${peak} dB is clipping: export will distort. Lower this clip's volume by 1–2 dB before exporting.`,
  },
} as const

/**
 * 质检用的 ffmpeg 参数：一遍解出黑场、静音与峰值电平（`-f null` 不写文件）。
 *
 * 阈值与 {@link EXPORT_QC_LIMITS} 同一份常量，避免"界面说 2 秒、ffmpeg 按 1 秒筛"。
 * @param file - 绝对路径。
 * @param maxSeconds - 最多扫多少秒。
 * @returns 参数表。
 */
export function qcFfmpegArgs(file: string, maxSeconds = QC_MAX_SECONDS): readonly string[] {
  return [
    '-hide_banner', '-nostdin', '-v', 'info',
    '-t', String(maxSeconds),
    '-i', file,
    // 黑场：整帧亮度低于 10% 持续 0.5 秒
    '-vf', `blackdetect=d=${QC_BLACK_MIN_MS / 1000}:pix_th=0.10`,
    // 静音：低于 -45dB 持续 2 秒；顺带取峰值电平（volumedetect 在结束时汇总一行）
    '-af', `silencedetect=n=-45dB:d=${QC_SILENCE_MIN_MS / 1000},volumedetect`,
    '-f', 'null', '-',
  ]
}

/**
 * 扫描一个素材并解析质检结果。
 * @param ffmpegPath - ffmpeg 可执行文件（宿主统一解析）。
 * @param file - 绝对路径。
 * @param options - 扫描时长/超时。
 * @returns 解析结果；ffmpeg 跑失败或超时时 undefined（调用方如实说明"这条没查"）。
 */
export async function inspectExportQc(
  ffmpegPath: string,
  file: string,
  options: ExportQcOptions = {},
): Promise<ExportQcParseResult | undefined> {
  const chunks: Buffer[] = []
  let bytes = 0
  // stderr 可能很长（进度行），只留前 2MB：检测行都很短，足够
  const limitBytes = 2_000_000
  const code = await new Promise<number>(resolve => {
    const child = spawn(ffmpegPath, qcFfmpegArgs(file, options.maxSeconds), { windowsHide: true })
    const timer = setTimeout(() => { child.kill() }, options.timeoutMs ?? 30_000)
    // 没有 stdout（`-f null -`），排空即可
    child.stdout.resume()
    child.stderr.on('data', (chunk: Buffer) => {
      if (bytes >= limitBytes) return
      const slice = chunk.subarray(0, limitBytes - bytes)
      chunks.push(slice)
      bytes += slice.length
    })
    child.on('error', () => { clearTimeout(timer); resolve(1) })
    child.on('close', value => { clearTimeout(timer); resolve(value ?? 0) })
  })
  if (code !== 0) return undefined
  return parseQcStderr(Buffer.concat(chunks, bytes).toString('utf8'), EXPORT_QC_LIMITS, options.locale ?? 'zh')
}

/** 质检问题在时间轴上的落点。 */
export interface QcAnchor {
  readonly trackId: string
  readonly clipId: string
  /** 时间轴位置（毫秒）。 */
  readonly startMs: number
}

/**
 * 把一条素材内部时间换算成时间轴位置（纯函数）。
 *
 * 口径与预览/导出一致：素材内 `inMs` 对应片段起点，`speed` 倍数决定时间轴疏密
 * （时间轴时长 = `durationMs / speed`）。
 * @param tracks - 时间轴轨道。
 * @param assetPath - 素材相对路径。
 * @param issue - 质检问题。
 * @returns 落点；问题没有时间、或没有片段引用这段素材（或落在裁剪区间之外）时 undefined。
 */
export function anchorQcIssue(
  tracks: readonly TimelineTrack[],
  assetPath: string,
  issue: ExportQcIssue,
): QcAnchor | undefined {
  const sourceMs = issue.startMs
  if (sourceMs === undefined) return undefined
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (clip.assetPath !== assetPath) continue
      const inMs = clip.inMs ?? 0
      if (sourceMs < inMs || sourceMs > inMs + clip.durationMs) continue
      const speed = clip.speed ?? 1
      return { trackId: track.id, clipId: clip.id, startMs: Math.round(clip.startMs + (sourceMs - inMs) / speed) }
    }
  }
  return undefined
}
