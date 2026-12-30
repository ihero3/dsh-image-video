/**
 * `RenderService`（`T5-5`）：时间轴快照 → ffmpeg filter graph → 进度/取消/输出校验。
 *
 * 三条设计取舍：
 * - **快照冻结**：渲染一开始就把时间轴深拷贝成快照，之后用户继续编辑**不会**影响
 *   进行中的这次渲染（`R-TML-5`）。
 * - **进度靠 `-progress pipe:1`**：按 `out_time_ms` 报百分比，不猜、不假装。
 * - **失败要能照着修**：素材丢失 / 磁盘满 / 编码器不支持 / ffmpeg 缺失都给机器码 +
 *   一句话下一步（`R-TML-5`/`R-TML-6`）。
 */
import { serializeSrt, formatTimecode } from '../workbench/srt.ts'
import { serializeVtt } from '../workbench/vtt.ts'
import { spawn } from 'node:child_process'
import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { FFMPEG_PATH_ENV, probeFfmpeg, type FfmpegProbe } from './ffmpeg.ts'
import { safeOutputFileName } from '../media-route.ts'
import { estimateMaxCharsForWidth, wrapSubtitleLines } from '../workbench/subtitles.ts'
import {
  colorGradeFilters, hasTransform, keyframeExpression, lut3dFilter, maxTransformScale,
  type ClipColorGrade, type ClipKeyframe,
} from '../workbench/clip-effects.ts'
import type { TimelineRecord, TimelineTrack } from '../workbench/timeline.ts'
import {
  DEFAULT_EXPORT_FORMAT, MAX_TRACK_VOLUME, effectiveDurationMs, normalizeExportFormat, timelineDurationMs,
  transitionDurationMs, type SpeedCurve, type TimelineExportFormat, type VoiceEnhancePreset,
} from '../workbench/timeline.ts'

/** 渲染用的时间轴快照（冻结后与原文档再无关系）。 */
export interface TimelineSnapshot {
  readonly id: string
  readonly frameRate: number
  readonly burnSubtitles: boolean
  /** 导出规格（冻结后不受后续编辑影响）。 */
  readonly exportFormat: TimelineExportFormat
  /** 是否做响度归一化（`A20`）。 */
  readonly normalizeLoudness: boolean
  /** 只烧哪种语言的字幕（`A42`；缺省烧全部字幕轨）。 */
  readonly burnLanguage?: string
  readonly durationMs: number
  readonly tracks: readonly TimelineTrack[]
}

/** 一段画面：要么是素材 clip，要么是补的黑场。 */
export type VideoSegment =
  | {
      readonly kind: 'clip'
      readonly clipId: string
      readonly assetPath: string
      readonly inMs: number
      readonly durationMs: number
      /** 变速倍数；占用长度 = durationMs / speed，与时间轴同口径。 */
      readonly speed?: number
      /** 速度曲线（`P2`）：片段总时长不变，只在内部改节奏。 */
      readonly speedCurve?: SpeedCurve
      /** 淡入淡出时长（毫秒）。 */
      readonly fade?: number
      /** 画面裁剪（像素，相对源）。 */
      readonly crop?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
      /** 与上一个片段的转场（`A13b`）：类型 + 生效时长（毫秒）。 */
      readonly transition?: string
      readonly transitionMs?: number
      /** 片段属性关键帧（`P1-3`）：变换/不透明度，时间是相对片段起点。 */
      readonly keyframes?: readonly ClipKeyframe[]
      /** 调色（`P1-3`）。 */
      readonly color?: ClipColorGrade
    }
  | { readonly kind: 'filler'; readonly durationMs: number }

/** 一次渲染的进度。 */
export interface RenderProgress {
  readonly percent: number
  readonly outTimeMs: number
}

/** 渲染结果。 */
export interface RenderResult {
  readonly outputPath: string
  readonly bytes: number
  readonly durationMs: number
  /** 同时导出的字幕文件（`A120`；时间轴没有字幕片段时不存在）。 */
  readonly subtitlePath?: string
  /** 成片缩略图（`A124`；抽第 1 秒的一帧）。 */
  readonly thumbnailPath?: string
  /**
   * 成片能出但要提醒一句的情况（`A13b` 收尾，2026-11-29）：
   * 目前只有"素材比片段短、尾部被定格补齐"。不拦导出，但要让用户知道哪几段是静止的。
   */
  readonly warnings?: readonly string[]
  /** 发布级封面（`P2-4`；按平台推荐尺寸抽帧，只在请求了 publish 时存在）。 */
  readonly coverPath?: string
  /** 交付清单 `json`（`P2-4`；与成片同名，含平台/规格/文案/文件清单）。 */
  readonly manifestPath?: string
  /** 随片 JSON 伴生文件（`P2-3` L1 审片包；`<成片基名>.review.json`）。 */
  readonly sidecarPath?: string
}

/**
 * 发布级导出的附加参数（`P2-4`）。
 *
 * 渲染器只认「文件名 / 封面尺寸 / 要写进清单的字段」，**不认识平台**——平台语义
 * （文案上限、封面画幅从哪来）由 `workbench/publish-spec.ts` 解析后传进来，
 * 这样渲染器不必跟着平台规格改。
 */
export interface RenderPublishOptions {
  /** 自定义文件名（只给文件名，不含路径；由 `safeOutputFileName` 再校验一次）。 */
  readonly fileName?: string
  /** 封面尺寸与抽帧位置（缺省位置放片头 1 秒，超长夹到片尾）。 */
  readonly cover?: { readonly width: number; readonly height: number; readonly atMs?: number }
  /** 追加写进清单的字段（平台、标题、描述、话题、提示等）。 */
  readonly manifest?: Readonly<Record<string, unknown>>
}

/**
 * 随片 JSON 伴生文件（`P2-3` L1）。
 *
 * 和成片**同目录、同基名、不同后缀**：`<成片基名>.review.json`。这样一支片的
 * proxy / srt / 清单 永远是一组，导出目录里同时存在多支片子也不会错配。
 */
export interface RenderSidecarOptions {
  /** 文件名后缀部分（只给后缀，如 `.review.json`；不含路径分隔符）。 */
  readonly suffix: string
  /** 写进去的内容（调用方算好，渲染器不解释；`JSON.stringify` 直接落盘）。 */
  readonly content: object
}

/**
 * 伴生文件后缀是否安全：必须以 `.` 开头，且不含路径分隔符、`..`、NUL。
 * 只允许后缀（不允许整段文件名）——成片基名由渲染器决定，后缀跟着走就不会跑到别的目录。
 * @param suffix - 如 `.review.json`。
 */
export function isSafeSidecarSuffix(suffix: string): boolean {
  if (!suffix.startsWith('.') || suffix === '.' || suffix === '..') return false
  return !suffix.includes('/') && !suffix.includes('\\') && !suffix.includes('\0') && !suffix.includes('..')
}

/** 渲染失败的机器码。 */
export type RenderErrorCode =
  | 'MEDIA_FFMPEG_UNAVAILABLE'
  | 'MEDIA_FFMPEG_ENCODER_MISSING'
  | 'MEDIA_ASSET_MISSING'
  | 'MEDIA_TIMELINE_OVERLAP'
  | 'MEDIA_TIMELINE_EMPTY'
  | 'MEDIA_DISK_FULL'
  | 'MEDIA_ENCODER_UNSUPPORTED'
  | 'MEDIA_RENDER_FAILED'
  | 'MEDIA_RENDER_CANCELLED'
  | 'MEDIA_OUTPUT_INVALID'

/** 带机器码与可操作文案的渲染错误。 */
export class RenderError extends Error {
  readonly code: RenderErrorCode

  constructor(code: RenderErrorCode, message: string) {
    super(message)
    this.name = 'RenderError'
    this.code = code
  }
}

/** 画布尺寸（一期固定 720p，避免不同尺寸素材拼不上）。 */
export const RENDER_WIDTH = 1280
export const RENDER_HEIGHT = 720
/** 时长容差：导出时长与时间轴时长允许差 ±1 帧。 */
export function frameToleranceMs(frameRate: number): number {
  return 1000 / Math.max(1, frameRate)
}

/** 深拷贝成快照：之后改原文档不影响本次渲染。 */
export function freezeTimeline(timeline: TimelineRecord): TimelineSnapshot {
  const tracks = timeline.tracks.map(track => ({
    ...track,
    clips: track.clips.map(clip => ({
      ...clip,
      ...clip.style === undefined ? {} : { style: { ...clip.style } },
    })),
  }))
  // 总时长必须走 timelineDurationMs（它按变速折算）——早先这里另算一遍原始 durationMs，
  // 导致 2 倍速片段后面被补了 0.5s 黑场，成片长度与时间轴不一致（`A13` 抓到的真 bug）。
  const durationMs = timelineDurationMs(tracks)
  return {
    id: timeline.id, frameRate: timeline.frameRate, burnSubtitles: timeline.burnSubtitles,
    exportFormat: normalizeExportFormat(timeline.exportFormat), normalizeLoudness: timeline.normalizeLoudness === true,
    ...timeline.burnLanguage === undefined ? {} : { burnLanguage: timeline.burnLanguage }, durationMs, tracks,
  }
}

/**
 * 把视频轨排成"片段 + 黑场填充"的序列。
 * @param snapshot - 冻结快照。
 * @returns 顺序片段；同一轨道内重叠会抛 `MEDIA_TIMELINE_OVERLAP`。
 */
export function planVideoSegments(snapshot: TimelineSnapshot): VideoSegment[] {
  const track = snapshot.tracks.find(candidate => candidate.kind === 'video')
  if (track === undefined || track.clips.length === 0) {
    throw new RenderError('MEDIA_TIMELINE_EMPTY', '时间轴的视频轨还是空的：先从素材面板往视频轨加入片段再导出。')
  }
  const ordered = [...track.clips].sort((left, right) => left.startMs - right.startMs)
  const segments: VideoSegment[] = []
  let cursor = 0
  for (const clip of ordered) {
    if (clip.startMs < cursor) {
      throw new RenderError('MEDIA_TIMELINE_OVERLAP', `视频轨上片段 ${clip.id} 与前一片段重叠（${clip.startMs}ms < ${cursor}ms）：请把起点错开或缩短前一片段。`)
    }
    if (clip.startMs > cursor) segments.push({ kind: 'filler', durationMs: clip.startMs - cursor })
    const assetPath = clip.assetPath
    if (assetPath === undefined) {
      throw new RenderError('MEDIA_ASSET_MISSING', `片段 ${clip.id} 没有素材路径：重新从素材面板选一次。`)
    }
    segments.push({
      kind: 'clip', clipId: clip.id, assetPath, inMs: clip.inMs ?? 0, durationMs: clip.durationMs,
      ...clip.speed === undefined ? {} : { speed: clip.speed },
      ...clip.speedCurve === undefined ? {} : { speedCurve: clip.speedCurve },
      ...clip.fade === undefined ? {} : { fade: clip.fade },
      ...clip.crop === undefined ? {} : { crop: clip.crop },
      ...clip.transition === undefined ? {} : { transition: clip.transition, transitionMs: transitionDurationMs(clip) },
      ...clip.keyframes === undefined || clip.keyframes.length === 0 ? {} : { keyframes: clip.keyframes },
      ...clip.color === undefined ? {} : { color: clip.color },
    })
    // 时间轴占位按**变速折算后**的时长算（与 timelineDurationMs 保持一致）
    cursor = clip.startMs + effectiveDurationMs(clip)
  }
  // 视频轨比字幕轨短时，尾部补黑让总时长与快照一致
  if (snapshot.durationMs > cursor) segments.push({ kind: 'filler', durationMs: snapshot.durationMs - cursor })
  return segments
}

/**
 * 速度曲线（`P2`）的 `setpts` 表达式：把「输出进度 → 源进度」的二次曲线**取逆**，
 * 让片段在总时长不变的前提下先慢后快 / 先快后慢（平均倍率仍是 `speed`）。
 *
 * 为什么取逆：`setpts` 拿到的是源时间 `T`（秒），要算它该出现在输出的哪一刻，
 * 而曲线定义的是「输出 → 源」。二次曲线有闭式逆，只用 `sqrt`，不需要查表或近似。
 * 末尾 `/TB` 把秒换算成时间基单位；涉及 `if` 的表达式由调用方加单引号包住。
 * @param speed - 平均倍率（缺省 1）。
 * @param durationMs - 片段源时长（毫秒）。
 * @param curve - 曲线。
 * @returns `setpts='...'` 引号内的表达式。
 */
export function speedCurveSetpts(speed: number, durationMs: number, curve: SpeedCurve): string {
  const safeSpeed = Math.max(0.01, Number.isFinite(speed) ? speed : 1)
  const sourceSec = Math.max(0.001, durationMs / 1000)
  const outSec = sourceSec / safeSpeed
  const q = `(T/${sourceSec.toFixed(4)})`
  const progress = curve === 'in'
    ? `sqrt(min(1,max(0,${q})))`
    : curve === 'out'
      ? `1-sqrt(min(1,max(0,1-${q})))`
      : `if(lt(${q},0.5),sqrt(max(0,${q})/2),1-sqrt(max(0,1-${q})/2))`
  return `(${progress})*${outSec.toFixed(4)}/TB`
}

/** 转义 drawtext 的文本与字体路径。 */
function escapeDrawtext(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/:/g, '\\:').replace(/%/g, '\\%')
}

/** `#rrggbb` → ffmpeg 颜色（可带 alpha：`0x000000@0.6`）。 */
function ffColor(hex: string, alpha?: number): string {
  const base = `0x${hex.replace('#', '')}`
  return alpha === undefined ? base : `${base}@${Math.max(0, Math.min(1, alpha)).toFixed(2)}`
}

/** 尺寸偶数化（滤镜要求偶数宽高，奇数会让 yuv420p 编码报错）。 */
function evenSize(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2)
}

/**
 * 变换关键帧 → 缩放/平移滤镜串（`P1-3`）。
 *
 * 思路：尺寸变化交给 `scale`（`eval=frame` 按帧改），位置变化交给 `crop`
 * （`x`/`y` 表达式按帧改，输出尺寸固定）。中间画布按最大倍数预留，来回平移才不会露黑边。
 *
 * 平移量按**当前缩放带来的实际余量**归一化（余量 = `width*(zoom-1)`），不是按画布百分比：
 * 按画布百分比的话，片段最后几帧才放大到 2 倍时，前面 zoom=1 的帧也会被推进中间画布的黑底里，
 * 用户看到的是「画面滑出去、边上黑一块」。归一化后 zoom=1 时余量为 0、pan 自动不生效，
 * zoom 顶到最大值时 pan=±50 刚好贴边，全程不会露出画布黑底。
 * @param keyframes - 关键帧。
 * @param width - 导出宽。
 * @param height - 导出高。
 * @returns 滤镜串（不含首尾逗号）。
 */
export function transformGeometry(
  keyframes: readonly ClipKeyframe[] | undefined,
  width: number,
  height: number,
): string {
  const zoom = keyframeExpression(keyframes, 'scale') ?? '1'
  const panX = keyframeExpression(keyframes, 'x') ?? '0'
  const panY = keyframeExpression(keyframes, 'y') ?? '0'
  const factor = maxTransformScale(keyframes)
  const stageWidth = evenSize(width * factor)
  const stageHeight = evenSize(height * factor)
  // 余量 = 当前画面比取景框多出来的宽度；pan 取 ±50 时刚好走满这条余量
  const marginX = `${width}*((${zoom})-1)/2`
  const marginY = `${height}*((${zoom})-1)/2`
  const cropX = `max(0,min(iw-${width},(iw-${width})/2+(${panX})/50*(${marginX})))`
  const cropY = `max(0,min(ih-${height},(ih-${height})/2+(${panY})/50*(${marginY})))`
  return [
    `scale=w='trunc(${width}*(${zoom})/2)*2':h='trunc(${height}*(${zoom})/2)*2':force_original_aspect_ratio=decrease:eval=frame`,
    `pad=${stageWidth}:${stageHeight}:(ow-iw)/2:(oh-ih)/2`,
    `crop=${width}:${height}:'${cropX}':'${cropY}'`,
  ].join(',')
}

/** 字幕烧录用的字体（Windows / macOS 常见中文字体，找不到就退回 ffmpeg 内置）。 */
export const SUBTITLE_FONT_CANDIDATES: readonly string[] = [
  // Windows 上给 drawtext 显式 fontfile，避免依赖 fontconfig 默认配置（gyan.dev 等构建会打 Fontconfig error）。
  'C:/Windows/Fonts/msyh.ttc',
  'C:/Windows/Fonts/simhei.ttf',
  'C:/Windows/Fonts/simsun.ttc',
  'C:/Windows/Fonts/arial.ttf',
  '/System/Library/Fonts/PingFang.ttc',
  '/System/Library/Fonts/STHeiti Light.ttc',
  '/Library/Fonts/Arial Unicode.ttf',
]

/**
 * 拼出渲染用的 ffmpeg 参数（纯函数，便于断言）。
 * @param snapshot - 冻结快照。
 * @param options - 输出路径、字体、画布尺寸。
 * @returns `ffmpeg` 参数数组（不含可执行文件本身）。
 */
export function buildRenderArgs(snapshot: TimelineSnapshot, options: {
  outputPath: string
  fontFile?: string
  /** 字幕片段自定义字体 → 存在性检查后的真实路径；不存在的不放进这张表。 */
  clipFontFiles?: Readonly<Record<string, string>>
  /** 片段自定义 LUT → outputs 下的绝对路径；不存在的不放进这张表。 */
  clipLutFiles?: Readonly<Record<string, string>>
  width?: number
  height?: number
  frameRate?: number
  format?: TimelineExportFormat
}): string[] {
  const segments = planVideoSegments(snapshot)
  const format = options.format ?? snapshot.exportFormat ?? DEFAULT_EXPORT_FORMAT
  const width = options.width ?? format.width ?? RENDER_WIDTH
  const height = options.height ?? format.height ?? RENDER_HEIGHT
  const fps = options.frameRate ?? format.frameRate ?? snapshot.frameRate
  const bitrateKbps = format.bitrateKbps
  const args: string[] = ['-y', '-hide_banner', '-nostdin', '-loglevel', 'error', '-progress', 'pipe:1']

  const audioTracks = planAudioTracks(snapshot)
  segments.forEach(segment => {
    if (segment.kind === 'filler') {
      args.push('-f', 'lavfi', '-t', (segment.durationMs / 1000).toFixed(3),
        '-i', `color=c=black:s=${width}x${height}:r=${fps}`)
      return
    }
    if (segment.inMs > 0) args.push('-ss', (segment.inMs / 1000).toFixed(3))
    args.push('-t', (segment.durationMs / 1000).toFixed(3), '-i', segment.assetPath)
  })
  // 音轨的输入排在画面输入之后：下面按 videoSegments.length + 偏移 计算输入下标
  audioTracks.forEach(track => {
    track.segments.forEach(segment => {
      if (segment.kind === 'filler') {
        args.push('-f', 'lavfi', '-t', (segment.durationMs / 1000).toFixed(3), '-i', 'anullsrc=r=48000:cl=stereo')
        return
      }
      if (segment.inMs > 0) args.push('-ss', (segment.inMs / 1000).toFixed(3))
      args.push('-t', (segment.durationMs / 1000).toFixed(3), '-i', segment.assetPath)
    })
  })

  const chains: string[] = []
  const labels: string[] = []
  /** 每段在成片里占的时长（毫秒）：变速折算后的时长；补的黑场就是它的 durationMs。 */
  const segmentMs = (segment: (typeof segments)[number]): number => segment.kind === 'filler'
    ? segment.durationMs
    : Math.max(1, Math.round(segment.durationMs / (segment.speed ?? 1)))
  /**
   * 转场重叠（`A13b`）：只发生在视频轨相邻两段都是素材片段时，且不能超过任一侧的一半。
   * 与 {@link transitionOverlapMs} 同口径（那边按 clip 算，这里按排布好的片段算）。
   */
  const overlaps = segments.map((segment, index) => {
    if (index === 0 || segment.kind !== 'clip') return 0
    const previous = segments[index - 1]
    if (previous === undefined || previous.kind !== 'clip') return 0
    return Math.min(segment.transitionMs ?? 0, Math.floor(Math.min(segmentMs(segment), segmentMs(previous)) / 2))
  })
  /**
   * 尾部余量（毫秒）：下一段与本段有转场时，本段要多给 `o` 毫秒的尾巴。
   *
   * 为什么不是"两段重叠、总长缩短"：片段是按绝对位置摆的，缩短会让时间轴后端整体前移
   * （字幕、音轨就此漂移，总长也对不上——导出校验会直接判失败）。改成 A 多给尾巴、
   * B 从自己的起点开始混叠，成片时长就与时间轴逐段对齐。
   */
  const padMs = (index: number): number => overlaps[index + 1] ?? 0
  segments.forEach((segment, index) => {
    // 每个片段：裁剪 → 调色（`P1-3`）→ 变速(setpts) → 淡入淡出 → 帧率 → 缩放补边（`A13`）
    // → 末帧补尾 + 截到段长（`A13b`/2026-11-29：素材比片段短时定格补齐，不再产出短成片）
    const pre: string[] = []
    if (segment.kind === 'clip') {
      if (segment.crop !== undefined) {
        pre.push(`crop=${segment.crop.width}:${segment.crop.height}:${segment.crop.x}:${segment.crop.y}`)
      }
      // 调色放在缩放之前：按源分辨率算，比放大到画布后再算便宜
      pre.push(...colorGradeFilters(segment.color))
      // 自定义 LUT（`P1-3`）：放在调色参数之后；存在性在 start 里验过，这里只查表
      if (segment.color?.lutFile !== undefined) {
        pre.push(...lut3dFilter(options.clipLutFiles?.[segment.clipId]))
      }
      if (segment.speedCurve !== undefined) {
        // 速度曲线（`P2`）：总时长仍按平均倍率，只在片段内部把时间疏密改成曲线
        pre.push(`setpts='${speedCurveSetpts(segment.speed ?? 1, segment.durationMs, segment.speedCurve)}'`)
      } else if (segment.speed !== undefined && segment.speed !== 1) {
        pre.push(`setpts=${(1 / segment.speed).toFixed(4)}*PTS`)
      }
      if (segment.fade !== undefined && segment.fade > 0) {
        const effective = Math.max(1, Math.round(segment.durationMs / (segment.speed ?? 1)))
        const fadeMs = Math.min(segment.fade, Math.floor(effective / 2))
        if (fadeMs > 0) {
          const seconds = (fadeMs / 1000).toFixed(3)
          const outStart = ((effective - fadeMs) / 1000).toFixed(3)
          pre.push(`fade=t=in:st=0:d=${seconds}`, `fade=t=out:st=${outStart}:d=${seconds}`)
        }
      }
    }
    const prefix = pre.length === 0 ? '' : `${pre.join(',')},`
    // 段长 = 本段内容 + 转场需要的尾巴；`tpad` 先无条件补足（素材短、静帧都靠它兜住），
    // `trim` 再截到段长。两者一起把"每段到底多长"变成确定值，成片总长才能与时间轴相等。
    const slotMs = segmentMs(segment) + padMs(index)
    const slot = (slotMs / 1000).toFixed(3)
    const hold = segment.kind === 'clip'
      ? `,tpad=stop_mode=clone:stop_duration=${slot},trim=duration=${slot}`
      : ''
    // 变换关键帧（`P1-3`）：先放大到「最大倍数 × 画布」的中间画布，再用固定画布尺寸的
    // `crop` 做数字变焦 + 平移。这么绕是因为 `scale` 能按帧改尺寸、`crop` 能按帧改位置，
    // 但两者的输出尺寸必须固定——所以尺寸变化交给 scale，位置变化交给 crop。
    const keyframes = segment.kind === 'clip' ? segment.keyframes : undefined
    const geometry = segment.kind === 'clip' && hasTransform(keyframes)
      ? transformGeometry(keyframes, width, height)
      : `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`
    // 不透明度关键帧：把这一帧与纯黑按 alpha 混合（`blend` 的时间变量是**大写 `T`**）。
    // 放在 `tpad/trim` 之后，时间基与最终段长一致，曲线末尾不会被尾巴改写。
    // 没有不透明度关键帧时保持老链路（输出标签不变），旧工程导出结果零改动。
    const opacity = segment.kind === 'clip' ? keyframeExpression(keyframes, 'opacity', 'T') : undefined
    const contentLabel = opacity === undefined ? `v${index}` : `v${index}i`
    // 显式钉住每段输出的 timebase = 1/fps：tpad/trim/blend 之后不变量仍是 1/fps，
    // 这样与下面拼接链的 xfade 输入一致（2026-12-29：concat 会把 timebase 重置成 1/1000000）。
    chains.push(
      `[${index}:v]${prefix}${geometry},setsar=1,fps=${fps},format=yuv420p${hold},settb=expr=1/${fps}[${contentLabel}]`,
    )
    if (opacity !== undefined) {
      chains.push(
        `color=c=black:s=${width}x${height}:r=${fps}:d=${slot},format=yuv420p[bg${index}]`,
        `[v${index}i][bg${index}]blend=all_expr='A*(${opacity})+B*(1-(${opacity}))'[v${index}]`,
      )
    }
    labels.push(`[v${index}]`)
  })
  /** 视频拼接（`A13b`）：段间有转场时改用 `xfade` 链，没有转场时沿用 `concat`（零回归）。 */
  const hasTransition = overlaps.some(ms => ms > 0)
  if (!hasTransition) {
    const concat = `${labels.join('')}concat=n=${segments.length}:v=1:a=0`
    chains.push(`${concat},settb=expr=1/${fps}[vcat]`)
  } else {
    let accumulator = labels[0]!
    // 累加器当前可用的流长度（含本段为此后转场多给的尾巴）
    let accumulatorMs = segmentMs(segments[0]!) + padMs(0)
    // concat/xfade 混合链里，concat 会把输出 timebase 重置为 AV_TIME_BASE(1/1000000)，
    // 而 xfade 要求两路输入 timebase 一致；每次拼接输出都归一回 1/fps 并重排帧 PTS。
    const normalize = `settb=expr=1/${fps},setpts=N/(${fps}*TB)`
    for (let index = 1; index < segments.length; index += 1) {
      const segment = segments[index]!
      const overlapMs = overlaps[index] ?? 0
      const output = `x${index}`
      if (overlapMs > 0) {
        const transition = segment.kind === 'clip' ? segment.transition ?? 'fade' : 'fade'
        // 混叠从 A 的**内容末尾**开始（A 的尾巴正好被这段混叠吃掉，B 从自己的起点接上）
        const offsetMs = Math.max(0, accumulatorMs - overlapMs)
        chains.push(
          `${accumulator}[v${index}]xfade=transition=${transition}:duration=${(overlapMs / 1000).toFixed(3)}:offset=${(offsetMs / 1000).toFixed(3)},${normalize}[${output}]`,
        )
        accumulatorMs = offsetMs + segmentMs(segment) + padMs(index)
      } else {
        chains.push(`${accumulator}[v${index}]concat=n=2:v=1:a=0,${normalize}[${output}]`)
        accumulatorMs += segmentMs(segment) + padMs(index)
      }
      accumulator = `[${output}]`
    }
    chains.push(`${accumulator}null[vcat]`)
  }

  // 字幕：只烧 subtitle 轨，按各自起止时间 show/hide；关掉烧录就整段不生成
  const drawFilters: string[] = []
  if (snapshot.burnSubtitles) {
    // `A42`：设了 burnLanguage 就只烧该语言的字幕轨；没设就沿用老行为（所有字幕轨）
    const subtitleTracks = snapshot.tracks.filter(track => track.kind === 'subtitle'
      && (snapshot.burnLanguage === undefined || track.language === snapshot.burnLanguage))
    for (const clip of subtitleTracks.flatMap(track => track.clips)) {
      const fontSize = clip.style?.fontSize ?? 32
      const color = (clip.style?.color ?? '#ffffff').replace('#', '0x')
      // 竖屏安全区（`P2`）：bottom-safe 抬到 78% 处，给平台底部 UI 留遮挡区；
      // 其余位置保持旧坐标，旧时间轴出片逐字节不变。
      const y = clip.style?.position === 'top'
        ? 'h*0.08'
        : clip.style?.position === 'middle'
          ? '(h-text_h)/2'
          : clip.style?.position === 'bottom-safe' ? 'h*0.78' : 'h*0.85'
      // 字体族（`P1-3`）：片段指定了自己的字体且文件存在就用它，否则退回全局探测到的字体。
      // 存在性在 start 里验过，这里只查表；浏览器预览不需要字体文件（drawtext 只在导出时生效）。
      const chosenFont = clip.id === undefined ? undefined : options.clipFontFiles?.[clip.id] ?? options.fontFile
      const fontPart = chosenFont === undefined ? '' : `fontfile='${escapeDrawtext(chosenFont)}':`
      // 描边 / 底色（`P1-3`）：描边只在宽度 > 0 时输出；底色缺省 60% 不透明 + 8px 内边距
      const outlineWidth = clip.style?.outlineWidth ?? 0
      const border = outlineWidth > 0
        ? `:borderw=${outlineWidth}:bordercolor=${ffColor(clip.style?.outlineColor ?? '#000000')}`
        : ''
      const box = clip.style?.backgroundColor === undefined
        ? ''
        : `:box=1:boxcolor=${ffColor(clip.style.backgroundColor, clip.style.backgroundOpacity ?? 0.6)}`
          + `:boxborderw=${clip.style.boxPadding ?? 8}`
      // 多行排版（`A25`）：按画面宽度折行；`\n` 用占位符穿过转义，最后还原成 drawtext 的换行
      const maxChars = estimateMaxCharsForWidth(width, fontSize)
      const wrapped = wrapSubtitleLines(clip.text ?? '', maxChars).replace(/\n/g, '\u0001')
      const escaped = escapeDrawtext(wrapped).split('\u0001').join('\\n')
      drawFilters.push(
        `drawtext=${fontPart}text='${escaped}':fontsize=${fontSize}:fontcolor=${color}${border}${box}:`
        + `line_spacing=${Math.round(fontSize * 0.28)}:`
        + `x=(w-text_w)/2:y=${y}:enable='between(t,${(clip.startMs / 1000).toFixed(3)},${((clip.startMs + clip.durationMs) / 1000).toFixed(3)})'`,
      )
    }
  }
  if (drawFilters.length === 0) {
    chains.push(`[vcat]null[vout]`)
  } else {
    chains.push(`[vcat]${drawFilters.join(',')}[vout]`)
  }

  // 音轨：每段先 aresample+volume，轨内 concat，轨间再 amix（>1 轨时）
  const audioLabels: string[] = []
  let audioInput = segments.length
  audioTracks.forEach((track, trackIndex) => {
    const labels: string[] = []
    track.segments.forEach((segment, segmentIndex) => {
      const label = `a${trackIndex}_${segmentIndex}`
      const tempo = segment.kind === 'clip' ? atempoChain(segment.speed) : ''
      // 音量关键帧（`P1-3`）：必须在 aresample 之后按时间轴时间（`t`）取曲线；
      // 曲线之后仍乘轨道音量，两者语义独立（片段自动化 × 轨推子）。
      const automation = segment.kind === 'clip'
        ? keyframeExpression(segment.keyframes, 'volume')
        : undefined
      const volumeAutomation = automation === undefined
        ? ''
        : `volume=volume='${automation}':eval=frame,`
      chains.push(
        `[${audioInput}:a]${tempo}aresample=48000,aformat=channel_layouts=stereo,${volumeAutomation}volume=${track.volume.toFixed(2)}[${label}]`,
      )
      labels.push(`[${label}]`)
      audioInput += 1
    })
    const out = `at${trackIndex}`
    // `A30`：全部首尾相接且设了 crossfadeMs → 用 acrossfade 交叉淡化；否则普通拼接
    const allClips = track.segments.every(segment => segment.kind === 'clip')
    if (track.crossfadeMs > 0 && allClips && labels.length > 1) {
      const segmentMs = (index: number): number => {
        const segment = track.segments[index]!
        return segment.kind === 'filler'
          ? segment.durationMs
          : Math.max(1, Math.round(segment.durationMs / (segment.speed ?? 1)))
      }
      let accumulator = labels[0]!
      for (let index = 1; index < labels.length; index += 1) {
        const next = `ac${trackIndex}_${index}`
        // `acrossfade` 要求时长不超过任一侧片段的一半，否则 ffmpeg 报错 → 逐对夹取
        const pairFade = Math.min(track.crossfadeMs, Math.floor(Math.min(segmentMs(index - 1), segmentMs(index)) / 2))
        if (pairFade <= 0) {
          chains.push(`${accumulator}${labels[index]}concat=n=2:v=0:a=1[${next}]`)
        } else {
          chains.push(`${accumulator}${labels[index]}acrossfade=d=${(pairFade / 1000).toFixed(3)}:c1=tri:c2=tri[${next}]`)
        }
        accumulator = `[${next}]`
      }
      chains.push(`${accumulator}anull[${out}]`)
    } else {
      chains.push(`${labels.join('')}concat=n=${labels.length}:v=0:a=1[${out}]`)
    }
    // 人声增强（`P2`）：轨内拼接之后、淡入淡出之前处理，淡入淡出作用在处理后的信号上
    let trackOut = out
    if (track.voiceEnhance !== undefined) {
      const enhanced = `ve${trackIndex}`
      chains.push(`[${out}]${voiceEnhanceChain(track.voiceEnhance)}[${enhanced}]`)
      trackOut = enhanced
    }
    // 淡入淡出（`A20`）：轨内总长 = 快照时长（间隙已补静音），所以淡出从末尾往前推
    if (track.fadeMs > 0) {
      const fadeSeconds = (track.fadeMs / 1000).toFixed(3)
      const outStart = Math.max(0, (snapshot.durationMs - track.fadeMs) / 1000).toFixed(3)
      chains.push(`[${trackOut}]afade=t=in:st=0:d=${fadeSeconds},afade=t=out:st=${outStart}:d=${fadeSeconds}[atf${trackIndex}]`)
      audioLabels.push(`[atf${trackIndex}]`)
    } else {
      audioLabels.push(`[${trackOut}]`)
    }
  })
  // 侧链压缩（`A33`）：被压轨 × 触发轨 → sidechaincompress（ratio 由压低分贝数换算）
  audioTracks.forEach((track, trackIndex) => {
    // 自指（music 压 music）会让同一个标签被用两次 → ffmpeg 直接报错，这里必须跳过
    if (track.duckUnderTrackId === undefined || track.duckUnderTrackId === track.trackId) return
    const trigger = audioTracks.findIndex(candidate => candidate.trackId === track.duckUnderTrackId)
    if (trigger < 0) return
    const label = audioLabels[trackIndex]
    const triggerLabel = audioLabels[trigger]
    if (label === undefined || triggerLabel === undefined) return
    const ratio = Math.max(2, Math.min(20, Math.abs(track.duckingDb ?? -12) / 1.5)).toFixed(1)
    const ducked = `duck${trackIndex}`
    // 触发轨的信号要被用两次（侧链输入 + 最终混音）→ 必须先 asplit，否则 ffmpeg 报标签已被消费
    const triggerBranch = `sct${trackIndex}`
    chains.push(`${triggerLabel}asplit=2[${triggerBranch}a][${triggerBranch}b]`)
    chains.push(`${label}[${triggerBranch}a]sidechaincompress=threshold=0.02:ratio=${ratio}:attack=10:release=300:makeup=1[${ducked}]`)
    audioLabels[trackIndex] = `[${ducked}]`
    audioLabels[trigger] = `[${triggerBranch}b]`
  })

  if (audioLabels.length === 1) {
    chains.push(`${audioLabels[0]}anull[aout]`)
  } else if (audioLabels.length > 1) {
    chains.push(`${audioLabels.join('')}amix=inputs=${audioLabels.length}:duration=longest:normalize=0[aout]`)
  }
  // 响度归一化（`A20`）：单遍 loudnorm，目标 -16 LUFS / 真峰 -1.5 dBTP
  const audioOut = snapshot.normalizeLoudness && audioLabels.length > 0 ? 'aoutn' : 'aout'
  if (audioOut === 'aoutn') {
    chains.push('[aout]loudnorm=I=-16:TP=-1.5:LRA=11[aoutn]')
  }

  args.push('-filter_complex', chains.join(';'))
  args.push('-map', '[vout]')
  if (audioLabels.length === 0) {
    args.push('-an')
  } else {
    args.push('-map', `[${audioOut}]`, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2')
  }
  args.push('-c:v', 'libx264', '-preset', 'veryfast',
    ...bitrateKbps === undefined ? ['-crf', '20'] : ['-b:v', `${bitrateKbps}k`],
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', options.outputPath)
  return args
}

/** 一条要参与混音的音轨（已排除静音/零音量轨）。 */
export interface PlannedAudioTrack {
  readonly trackId: string
  readonly volume: number
  /** 淡入淡出时长（毫秒，`A20`）。 */
  readonly fadeMs: number
  /** 相邻片段交叉淡化时长（毫秒，`A30`；0 = 普通拼接）。 */
  readonly crossfadeMs: number
  /** 侧链压缩（`A33`）：被哪条轨触发，以及压低多少分贝。 */
  readonly duckUnderTrackId?: string
  readonly duckingDb?: number
  /** 人声增强预设（`P2`）：缺省 = 不处理。 */
  readonly voiceEnhance?: VoiceEnhancePreset
  readonly segments: readonly VideolessSegment[]
}

/** 音轨片段（结构与画面片段一致，只是来源是音频文件）。 */
export type VideolessSegment =
  | {
      readonly kind: 'clip'
      readonly clipId: string
      readonly assetPath: string
      readonly inMs: number
      /** 源素材上截取的长度（未折算）。 */
      readonly durationMs: number
      /** 变速倍数；占位长度 = durationMs / speed，与画面同口径。 */
      readonly speed?: number
      /** 音量关键帧（`P1-3`；只有 `volume` 属性会被用到）。 */
      readonly keyframes?: readonly ClipKeyframe[]
    }
  | { readonly kind: 'filler'; readonly durationMs: number }

/**
 * ffmpeg `atempo` 只接受 0.5–2 倍，超出范围须串多个滤镜。
 * 0.25 → 0.5×0.5，4 → 2×2；1 返回空串（不插滤镜）。
 */
export function atempoChain(speed: number | undefined): string {
  let remaining = speed ?? 1
  if (!Number.isFinite(remaining) || remaining <= 0) remaining = 1
  const parts: string[] = []
  while (remaining < 0.5) { parts.push('atempo=0.5000'); remaining *= 2 }
  while (remaining > 2) { parts.push('atempo=2.0000'); remaining /= 2 }
  if (Math.abs(remaining - 1) > 1e-6) parts.push(`atempo=${remaining.toFixed(4)}`)
  return parts.length === 0 ? '' : `${parts.join(',')},`
}

/**
 * 人声增强滤镜链（`P2`）：高通去低频轰鸣 → FFT 降噪 → 齿音抑制 → 3kHz 存在感 EQ → 压缩。
 *
 * 参数固定、和用户素材无关：`clean` 轻度处理，`strong` 加强降噪 / 压缩并抬 3kHz，
 * 适合手机录制、房间混响重的旁白。链尾用 makeup 增益把压缩后的整体响度补回来。
 * @param preset - 预设（白名单在域层校验）。
 * @returns 逗号分隔的 ffmpeg 音频滤镜串。
 */
export function voiceEnhanceChain(preset: VoiceEnhancePreset): string {
  return preset === 'strong'
    ? 'highpass=f=95,afftdn=nr=18:nf=-28,deesser=i=0.4,'
      + 'equalizer=f=3000:width_type=o:width=1.2:g=3,'
      + 'acompressor=threshold=0.063:ratio=4:attack=3:release=100:makeup=2'
    : 'highpass=f=80,afftdn=nr=12:nf=-30,deesser=i=0.25,'
      + 'equalizer=f=3000:width_type=o:width=1.4:g=2,'
      + 'acompressor=threshold=0.089:ratio=3:attack=5:release=120:makeup=1.5'
}

/**
 * 规划参与导出的音轨（`R-TML-4`）：静音轨与 0 音量轨直接不输出；轨内重叠报错；
 * 间隙与尾部补静音，保证与画面等长。
 * @param snapshot - 冻结快照。
 * @returns 需要混音的音轨（可能为空 = 输出无音轨）。
 */
export function planAudioTracks(snapshot: TimelineSnapshot): PlannedAudioTrack[] {
  const tracks: PlannedAudioTrack[] = []
  for (const track of snapshot.tracks.filter(candidate => candidate.kind === 'audio')) {
    if (track.muted === true || (track.volume ?? 1) <= 0) continue
    if (track.clips.length === 0) continue
    const volume = Math.min(MAX_TRACK_VOLUME, Math.max(0, track.volume ?? 1))
    const ordered = [...track.clips].sort((left, right) => left.startMs - right.startMs)
    const segments: VideolessSegment[] = []
    let cursor = 0
    for (const clip of ordered) {
      if (clip.startMs < cursor) {
        throw new RenderError('MEDIA_TIMELINE_OVERLAP', `音轨 ${track.id} 上片段 ${clip.id} 与前一片段重叠：请把起点错开或缩短前一片段。`)
      }
      if (clip.startMs > cursor) segments.push({ kind: 'filler', durationMs: clip.startMs - cursor })
      const assetPath = clip.assetPath
      if (assetPath === undefined) {
        throw new RenderError('MEDIA_ASSET_MISSING', `音轨片段 ${clip.id} 没有素材路径：重新选一次音频素材。`)
      }
      segments.push({
        kind: 'clip', clipId: clip.id, assetPath, inMs: clip.inMs ?? 0, durationMs: clip.durationMs,
        ...clip.speed === undefined ? {} : { speed: clip.speed },
        ...clip.keyframes === undefined || clip.keyframes.length === 0 ? {} : { keyframes: clip.keyframes },
      })
      // 与画面同口径：占位长度按变速折算；画面用 effectiveDurationMs，这里音轨不能再用原值，
      // 否则 amix=duration=longest 会把成片拉长到原时长，导出校验报「时长相差超过 1 帧」。
      cursor = clip.startMs + effectiveDurationMs(clip)
    }
    if (snapshot.durationMs > cursor) segments.push({ kind: 'filler', durationMs: snapshot.durationMs - cursor })
    tracks.push({
      trackId: track.id, volume,
      fadeMs: Math.max(0, Math.min(5000, Math.round(track.fadeMs ?? 0))),
      crossfadeMs: Math.max(0, Math.min(3000, Math.round(track.crossfadeMs ?? 0))),
      ...track.duckUnderTrackId === undefined ? {} : {
        duckUnderTrackId: track.duckUnderTrackId,
        duckingDb: Math.max(-30, Math.min(0, track.duckingDb ?? -12)),
      },
      ...track.voiceEnhance === undefined ? {} : { voiceEnhance: track.voiceEnhance },
      segments,
    })
  }
  return tracks
}

/** 跑 ffmpeg 并解析 `-progress` 输出。 */
export interface RenderRunner {
  (args: {
    readonly ffmpegPath: string
    readonly args: readonly string[]
    readonly signal?: AbortSignal
    readonly onProgress?: (progress: RenderProgress) => void
    readonly durationMs: number
  }): Promise<void>
}

/** 默认 runner：spawn ffmpeg、解析 out_time_ms、abort 时杀进程。 */
export const defaultRenderRunner: RenderRunner = async ({ ffmpegPath, args, signal, onProgress, durationMs }) => {
  await new Promise<void>((resolve, reject) => {
    // 只有 Windows 的批处理包装（.cmd/.bat）才过 shell——生产 ffmpeg 是 .exe，直接 spawn 更快也更准：
    // 走了 shell 的话，「可执行文件不存在」会变成 cmd 的一句「不是内部或外部命令」+ 退出码 1，
    // 于是本该报 `MEDIA_FFMPEG_UNAVAILABLE` 的情况被误判成普通渲染失败。直接 spawn 才有 ENOENT。
    const needsShell = process.platform === 'win32' && /\.(cmd|bat)$/iu.test(ffmpegPath)
    const child = spawn(ffmpegPath, [...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: needsShell,
    })
    let stderr = ''
    let settled = false
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      if (error === undefined) resolve()
      else reject(error)
    }
    const onAbort = (): void => {
      child.kill('SIGKILL')
      finish(new RenderError('MEDIA_RENDER_CANCELLED', '渲染已取消：已停掉 ffmpeg 并清理半成品。'))
    }
    if (signal?.aborted === true) { onAbort(); return }
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout?.on('data', chunk => {
      for (const line of String(chunk).split('\n')) {
        const match = /^out_time_ms=(\d+)/.exec(line.trim())
        if (match === null || onProgress === undefined) continue
        const outTimeMs = Number(match[1]) / 1000
        onProgress({ outTimeMs, percent: durationMs <= 0 ? 0 : Math.min(100, Math.round((outTimeMs / durationMs) * 100)) })
      }
    })
    child.stderr?.on('data', chunk => { stderr += String(chunk) })
    child.on('error', error => finish(new RenderError('MEDIA_FFMPEG_UNAVAILABLE', `ffmpeg 无法启动：${error.message}`)))
    child.on('close', code => {
      signal?.removeEventListener('abort', onAbort)
      if (settled) return
      if (code === 0) { finish(); return }
      const text = stderr.trim()
      // Windows 上带 --enable-fontconfig 的静态 ffmpeg（如 gyan.dev 构建）在字体初始化时会打印
      // `Fontconfig error: Cannot load default config file: ...` 警告，但它本身不导致渲染失败；
      // 若不先剔掉，里面的 "not found" 会命中下方的编码器判据，把真正的报错截断掩盖掉。
      const diagnostics = text.split(/\r?\n/).filter(line => !/^\s*Fontconfig error:/i.test(line)).join('\n').trim()
      if (/No space left on device|ENOSPC/i.test(diagnostics)) {
        finish(new RenderError('MEDIA_DISK_FULL', '磁盘空间不足：清出空间再导出。'))
        return
      }
      if (/Unknown encoder|Encoder\s+[^\n]*not found|Unrecognized option|No such filter/i.test(diagnostics)) {
        finish(new RenderError('MEDIA_ENCODER_UNSUPPORTED', `这份 ffmpeg 缺需要的编码器：${(diagnostics || text).slice(0, 200)}`))
        return
      }
      if (/No such file or directory/i.test(diagnostics)) {
        finish(new RenderError('MEDIA_ASSET_MISSING', `素材读不到（可能已被移动或删除）：${diagnostics.slice(0, 200)}`))
        return
      }
      // Windows shell spawn：找不到可执行文件时 cmd.exe 在 stderr 打印而不是触发 Node 的 error 事件
      if (/not recognized as an internal or external command|The system cannot find the (path|file) specified/i.test(diagnostics)) {
        finish(new RenderError('MEDIA_FFMPEG_UNAVAILABLE', `ffmpeg 无法启动：${diagnostics.split('\n')[0]}`))
        return
      }
      const detail = diagnostics === '' ? text.slice(-300) : diagnostics.slice(0, 300)
      finish(new RenderError('MEDIA_RENDER_FAILED', `ffmpeg 渲染失败（退出码 ${code}）：${detail}`))
    })
  })
}

/** 渲染服务。 */
export class RenderService {
  /** 输出目录统一解析成绝对路径：素材记录里存相对路径会让后续 ffmpeg/预览都找不到文件。 */
  private readonly outputsDir: string

  constructor(private readonly deps: {
    readonly outputsDir: string
    readonly now?: () => Date
    readonly run?: RenderRunner
    /** ffmpeg 探测（测试可注入；默认探测本机）。 */
    readonly probe?: () => Promise<FfmpegProbe>
  }) {
    this.outputsDir = isAbsolute(deps.outputsDir) ? deps.outputsDir : resolve(deps.outputsDir)
  }

  /**
   * 把一个时间轴渲染成 mp4。
   * @param timeline - 当前时间轴文档（内部会先冻结成快照）。
   * @param options - 输出文件名、取消信号、进度回调。
   * @returns 输出路径、字节数与实测时长。
   * @throws {RenderError} 见 {@link RenderErrorCode}。
   */
  async render(timeline: TimelineRecord, options: {
    signal?: AbortSignal
    onProgress?: (progress: RenderProgress) => void
    fileName?: string
    /** 封面帧位置（`A126`，毫秒；默认第 1 秒）。 */
    thumbnailAtMs?: number
    /** 随片字幕格式（`A130`；默认 srt）。 */
    subtitleFormat?: 'srt' | 'vtt'
    /** 发布级附加产物（`P2-4`）：自定义文件名、平台封面、交付清单。 */
    publish?: RenderPublishOptions
    /**
     * 随片落一个 JSON 伴生文件（`P2-3` L1 审片包）：内容由调用方算好，渲染器只管落盘。
     *
     * 为什么不复用 `publish.manifest`：那份清单的语义是「交付给平台的规格与文案」，
     * 审片包要写的是「锚点 + 评论位」，两者会各自长，混在一个字段里迟早互相牵制。
     */
    sidecar?: RenderSidecarOptions
  } = {}): Promise<RenderResult> {
    // 先校验文件名再做任何重活：写侧与读侧（media-route）对称防护。公共 API 一旦被
    // RPC 透传，未校验的 fileName 就是路径穿越；非法值直接拒，不探测 ffmpeg、不建目录。
    const stamp = this.deps.now?.() ?? new Date()
    // 发布级导出优先用规范文件名（`项目-集-平台.mp4`）：导出目录里一眼能认出是哪一支
    const requestedName = options.publish?.fileName ?? options.fileName ?? `${stamp.getTime()}-${Math.random().toString(36).slice(2, 8)}.mp4`
    const fileName = safeOutputFileName(requestedName, this.outputsDir)
    if (fileName === undefined) {
      throw new RenderError('MEDIA_OUTPUT_INVALID', `非法的输出文件名：${requestedName}（只允许 outputs 内的文件名，不含路径分隔符）`)
    }
    // 伴生文件后缀同样先验：路径穿越不该等到成片渲完才被发现
    if (options.sidecar !== undefined && !isSafeSidecarSuffix(options.sidecar.suffix)) {
      throw new RenderError('MEDIA_OUTPUT_INVALID', `非法的伴生文件后缀：${options.sidecar.suffix}（只允许像 .review.json 这样的后缀）`)
    }
    const outputPath = join(this.outputsDir, fileName)

    const snapshot = freezeTimeline(timeline)
    const probe = await (this.deps.probe ?? (() => probeFfmpeg()))()
    if (!probe.available) {
      throw new RenderError(
        probe.code === 'MEDIA_FFMPEG_ENCODER_MISSING' ? 'MEDIA_FFMPEG_ENCODER_MISSING' : 'MEDIA_FFMPEG_UNAVAILABLE',
        probe.message ?? `ffmpeg 不可用，无法导出；可设 ${FFMPEG_PATH_ENV} 指向可用副本后重试。`,
      )
    }
    const segments = planVideoSegments(snapshot)
    // 素材存在性检查要覆盖音频轨：独立音频文件（wav/mp3）现在能入轨，缺失时
    // 也要给出和视频一致的 MEDIA_ASSET_MISSING，而不是让 ffmpeg 报一句看不懂的 I/O 错。
    const checkedPaths: { assetPath: string; clipId: string }[] = segments
      .filter((segment): segment is Extract<VideoSegment, { kind: 'clip' }> => segment.kind === 'clip')
      .map(segment => ({ assetPath: segment.assetPath, clipId: segment.clipId }))
    for (const track of planAudioTracks(snapshot)) {
      for (const segment of track.segments) {
        if (segment.kind === 'clip') checkedPaths.push({ assetPath: segment.assetPath, clipId: segment.clipId })
      }
    }
    const missing = await Promise.all(checkedPaths
      .map(async entry => ({ entry, exists: await stat(entry.assetPath).then(() => true).catch(() => false) })))
    const gone = missing.find(entry => !entry.exists)
    if (gone !== undefined) {
      throw new RenderError('MEDIA_ASSET_MISSING', `素材不存在：${gone.entry.assetPath}（片段 ${gone.entry.clipId}）。重新登记素材或换一个片段。`)
    }

    await mkdir(dirname(outputPath), { recursive: true })
    const burnSubtitleClips = snapshot.burnSubtitles
      ? snapshot.tracks.filter(track => track.kind === 'subtitle').flatMap(track => track.clips)
      : []
    const fontFile = burnSubtitleClips.length > 0
      ? await firstExisting([...(process.env.DSH_SUBTITLE_FONT === undefined ? [] : [process.env.DSH_SUBTITLE_FONT]), ...SUBTITLE_FONT_CANDIDATES])
      : undefined
    const tolerance = frameToleranceMs(snapshot.frameRate)
    const warnings: string[] = []
    // 自定义字体（`P1-3`）：逐片段验存在性。缺失只退回内置字体并给 warnings，不拒导出——
    // 用户可能还没把字体拷到本机，硬拒会把整条时间轴卡死在「明明画面没问题」的报错上。
    const clipFontFiles: Record<string, string> = {}
    for (const clip of burnSubtitleClips) {
      const requested = clip.style?.fontFile
      if (requested === undefined || clip.id === undefined) continue
      if (await stat(requested).then(() => true).catch(() => false)) {
        clipFontFiles[clip.id] = requested
      } else {
        warnings.push(`字幕片段 ${clip.id} 指定的字体找不到：${requested}（本次用内置字体导出）`)
      }
    }
    // 自定义 LUT（`P1-3`）：文件名拼到 outputs 目录。缺失/非法只退回无 LUT 并给 warnings，
    // 不拒导出（LUT 是锦上添花，丢了自己那档调色仍在）。
    const clipLutFiles: Record<string, string> = {}
    for (const segment of segments) {
      if (segment.kind !== 'clip') continue
      const requested = segment.color?.lutFile
      if (requested === undefined) continue
      const absolute = join(this.outputsDir, requested)
      if (await stat(absolute).then(() => true).catch(() => false)) {
        clipLutFiles[segment.clipId] = absolute
      } else {
        warnings.push(`片段 ${segment.clipId} 的 LUT 文件找不到：${requested}（本次跳过该 LUT）`)
      }
    }
    // 素材比片段短：ffmpeg 只会按素材实际长度出片（成片就短了，早先表现为"导出时长与时间轴
    // 相差超过 1 帧"这种看不出症结的报错）。渲染时会用末帧定格补齐，这里同时把它说清楚。
    const probePath = probe.path ?? 'ffmpeg'
    const assetMs = new Map<string, number | undefined>()
    await Promise.all([...new Set(segments
      .filter((segment): segment is Extract<VideoSegment, { kind: 'clip' }> => segment.kind === 'clip')
      .map(segment => segment.assetPath))].map(async assetPath => {
      assetMs.set(assetPath, (await probeMediaSpec(probePath, assetPath).catch(() => undefined))?.durationMs)
    }))
    for (const segment of segments) {
      if (segment.kind !== 'clip') continue
      const total = assetMs.get(segment.assetPath)
      if (total === undefined) continue
      const needed = segment.inMs + segment.durationMs
      if (needed - total > tolerance + 1) {
        warnings.push(`片段 ${segment.clipId} 的素材只有 ${(total / 1000).toFixed(1)}s，片段要 ${(needed / 1000).toFixed(1)}s：尾部 ${((needed - total) / 1000).toFixed(1)}s 会用末帧定格补齐，想有画面就换更长的素材。`)
      }
    }
    const format = snapshot.exportFormat ?? DEFAULT_EXPORT_FORMAT
    const args = buildRenderArgs(snapshot, {
      outputPath, format,
      ...fontFile === undefined ? {} : { fontFile },
      clipFontFiles,
      clipLutFiles,
    })
    const run = this.deps.run ?? defaultRenderRunner

    try {
      await run({ ffmpegPath: probe.path ?? 'ffmpeg', args, ...options.signal === undefined ? {} : { signal: options.signal }, durationMs: snapshot.durationMs, ...options.onProgress === undefined ? {} : { onProgress: options.onProgress } })
    } catch (error) {
      // 取消或失败都不留半成品
      await rm(outputPath, { force: true }).catch(() => undefined)
      throw error
    }

    const info = await stat(outputPath).catch(() => undefined)
    if (info === undefined || info.size === 0) {
      throw new RenderError('MEDIA_OUTPUT_INVALID', `导出没有产生有效文件：${outputPath}`)
    }
    const measured = await measureDuration(probe.path ?? 'ffmpeg', outputPath)
    if (measured !== undefined) {
      if (Math.abs(measured - snapshot.durationMs) > tolerance + 1) {
        const delta = Math.round(measured - snapshot.durationMs)
        // 报错要指向症结：能定位到具体片段就直接点名，别让用户去猜"是不是解码问题"
        throw new RenderError(
          'MEDIA_OUTPUT_INVALID',
          `导出时长 ${Math.round(measured)}ms 与时间轴 ${snapshot.durationMs}ms 相差 ${Math.abs(delta)}ms（容差 ${tolerance.toFixed(1)}ms）。`
          + (warnings.length > 0
            ? `素材比片段短：${warnings.join('；')}`
            : '先确认素材能正常播放（不是半截文件或损坏的下载），再换掉对应片段重试。'),
        )
      }
    }
    // 规格复核：导出参数可配之后，必须确认产物**真的是这个规格**（不能只信参数）
    const spec = await probeMediaSpec(probe.path ?? 'ffmpeg', outputPath)
    if (spec !== undefined && spec.width !== undefined && spec.height !== undefined) {
      if (spec.width !== format.width || spec.height !== format.height) {
        throw new RenderError(
          'MEDIA_OUTPUT_INVALID',
          `导出分辨率 ${spec.width}x${spec.height} 与请求的 ${format.width}x${format.height} 不一致：检查素材能否解码到该尺寸。`,
        )
      }
      if (spec.fps !== undefined && Math.abs(spec.fps - format.frameRate) > 1) {
        throw new RenderError(
          'MEDIA_OUTPUT_INVALID',
          `导出帧率 ${spec.fps} 与请求的 ${format.frameRate} 不一致：检查素材帧率与滤镜链。`,
        )
      }
    }
    // `A120`：时间轴有字幕片段时，顺手把 SRT 写在成片旁边（成片 + 字幕一起交付）
    let subtitlePath: string | undefined
    const subtitleClips = snapshot.tracks
      .filter(track => track.kind === 'subtitle')
      .flatMap(track => track.clips)
      .filter(clip => (clip.text ?? '').trim() !== '')
    if (subtitleClips.length > 0) {
      const cues = subtitleClips.map(clip => ({
        index: 0, startMs: clip.startMs, endMs: clip.startMs + clip.durationMs, text: clip.text ?? '',
      }))
      const format = options.subtitleFormat === 'vtt' ? 'vtt' : 'srt'
      subtitlePath = outputPath.replace(/\.[^.]+$/, '') + `.${format}`
      await writeFile(subtitlePath, format === 'vtt' ? serializeVtt(cues) : serializeSrt(cues), 'utf8')
    }
    // `A124`：抽一帧做缩略图（界面列表/分享预览用）；失败不影响成片
    // `R8`：封面帧位置超出片长时夹到片尾前 100ms —— 否则 ffmpeg 抽不到帧、用户"没有封面"却不知为何
    const outputMs = measured ?? snapshot.durationMs
    const thumbnailAt = Math.max(0, Math.min(options.thumbnailAtMs ?? 1000, Math.max(0, outputMs - 100)))
    const thumbnailPath = await this.extractThumbnail(outputPath, thumbnailAt).catch(() => undefined)
    const resultDuration = measured ?? snapshot.durationMs
    // `P2-4`：发布级封面（按平台推荐尺寸抽帧，与列表缩略图的 480 宽是两回事）
    const coverAt = Math.max(0, Math.min(options.publish?.cover?.atMs ?? thumbnailAt, Math.max(0, resultDuration - 100)))
    const coverPath = options.publish?.cover === undefined
      ? undefined
      : await this.extractThumbnail(outputPath, coverAt, {
        width: options.publish.cover.width, height: options.publish.cover.height, suffix: '',
      }).catch(() => undefined)
    // `P2-4`：交付清单。**失败不挡成片**——清单是便利产物，编码成功就该能用
    // 没请求发布规格就不写清单：老流程（时间戳文件名 + 缩略图）零变化，导出目录不多一个 json
    const manifestPath = options.publish === undefined ? undefined : await this.writeManifest(outputPath, {
      ...options.publish?.manifest ?? {},
      fileName,
      format: { width: format.width, height: format.height, frameRate: format.frameRate, ...format.bitrateKbps === undefined ? {} : { bitrateKbps: format.bitrateKbps } },
      durationMs: resultDuration,
      bytes: info.size,
      files: {
        video: fileName,
        // 用 `basename` 而不是 `slice(lastIndexOf('/'))`：Windows 给的是反斜杠路径，
        // 只按 `/` 切会把整条 `C://...` 写进清单（与 `/outputs/` 路由同款坑）
        ...coverPath === undefined ? {} : { cover: basename(coverPath) },
        ...subtitlePath === undefined ? {} : { subtitle: basename(subtitlePath) },
      },
      ...warnings.length === 0 ? {} : { warnings },
      generatedAt: stamp.toISOString(),
    }).catch(() => undefined)
    // `P2-3` L1：随片 JSON（审片清单）。与成片同基名、只换后缀，所以多支片同目录也不会错配。
    // 和交付清单一样：**失败不挡成片**——编码已经成功，缺一份清单不该让用户重渲。
    const sidecarPath = options.sidecar === undefined
      ? undefined
      : await this.writeSidecar(outputPath, options.sidecar).catch(() => undefined)
    return {
      outputPath, bytes: info.size, durationMs: resultDuration,
      ...subtitlePath === undefined ? {} : { subtitlePath },
      ...thumbnailPath === undefined ? {} : { thumbnailPath },
      ...coverPath === undefined ? {} : { coverPath },
      ...manifestPath === undefined ? {} : { manifestPath },
      ...sidecarPath === undefined ? {} : { sidecarPath },
      ...warnings.length === 0 ? {} : { warnings },
    }
  }

  /**
   * 写随片 JSON（`P2-3` L1 审片包）：`<成片基名><suffix>`，落在成片同目录。
   * @param videoPath - 成片路径。
   * @param sidecar - 后缀 + 内容。
   * @returns 伴生文件路径。
   * @throws {RenderError} 后缀含路径分隔符（路径穿越）时。
   */
  private async writeSidecar(videoPath: string, sidecar: RenderSidecarOptions): Promise<string> {
    const suffix = sidecar.suffix
    if (!isSafeSidecarSuffix(suffix)) {
      throw new RenderError('MEDIA_OUTPUT_INVALID', `非法的伴生文件后缀：${suffix}（只允许像 .review.json 这样的后缀）`)
    }
    const target = videoPath.replace(/\.[^.]+$/, '') + suffix
    await writeFile(target, `${JSON.stringify(sidecar.content, null, 2)}\n`, 'utf8')
    return target
  }

  /**
   * 写交付清单（`P2-4`）：与成片同名的 `.json`。
   * @param videoPath - 成片路径（清单放在同目录）。
   * @param payload - 清单内容。
   * @returns 清单路径。
   */
  private async writeManifest(videoPath: string, payload: Record<string, unknown>): Promise<string> {
    const manifestPath = videoPath.replace(/\.[^./]+$/, '') + '.json'
    await writeFile(manifestPath, `${JSON.stringify({ schemaVersion: 1, ...payload }, undefined, 2)}\n`, 'utf8')
    return manifestPath
  }

  /**
   * 抽一帧做缩略图（`A124`）：取第 1 秒（短片取中点），缩到 480 宽，输出 jpg。
   * @param videoPath - 成片路径。
   * @returns 缩略图路径；失败返回 undefined（不影响成片）。
   */
  private async extractThumbnail(videoPath: string, atMs = 1000, size?: {
    readonly width: number
    readonly height: number
    /** 文件名后缀（封面用空串，即与成片同名 `.jpg`；缩略图用 `-thumb`）。 */
    readonly suffix?: string
  }): Promise<string | undefined> {
    const probe = await (this.deps.probe ?? (() => probeFfmpeg()))()
    const ffmpegPath = probe.path ?? 'ffmpeg'
    const base = videoPath.replace(/\.[^./]+$/, '')
    const thumbnailPath = base + (size?.suffix ?? '-thumb') + '.jpg'
    // ffmpeg 的 -ss 用点分隔毫秒（SRT 的逗号写法会被拒）
    const seek = formatTimecode(Math.max(0, Math.round(atMs))).replace(',', '.')
    // 封面要**正好**是平台尺寸：先等比缩到框内再补边，避免 16:9 成片抽出 3:4 时被拉变形
    const filter = size === undefined
      ? 'scale=480:-2'
      : `scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease,`
        + `pad=${size.width}:${size.height}:(ow-iw)/2:(oh-ih)/2`
    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-ss', seek, '-i', videoPath, '-frames:v', '1', '-vf', filter, thumbnailPath]
    const ok = await new Promise<boolean>(resolve => {
      const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'ignore'] })
      child.on('error', () => resolve(false))
      child.on('close', code => resolve(code === 0))
    })
    if (!ok) return undefined
    const info = await stat(thumbnailPath).catch(() => undefined)
    return info !== undefined && info.size > 0 ? thumbnailPath : undefined
  }
}

/** 找到第一个存在的文件。 */
async function firstExisting(paths: readonly string[]): Promise<string | undefined> {
  for (const path of paths) {
    if (await stat(path).then(() => true).catch(() => false)) return path
  }
  return undefined
}

/**
 * 用 `ffmpeg -i` 的输出探测产物规格（不依赖 ffprobe 单独安装）。
 * @param ffmpegPath - ffmpeg 可执行文件。
 * @param file - 待探测文件。
 * @returns 宽/高/帧率/是否含音轨；解析不出来时为 `undefined`。
 */
export async function probeMediaSpec(
  ffmpegPath: string,
  file: string,
): Promise<{ width?: number; height?: number; fps?: number; durationMs?: number; hasAudio: boolean } | undefined> {
  const stream = await new Promise<{ stderr: string; ok: boolean }>(resolve => {
    const child = spawn(ffmpegPath, ['-hide_banner', '-i', file], { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr?.on('data', chunk => { stderr += String(chunk) })
    child.on('error', () => resolve({ stderr: '', ok: false }))
    child.on('close', () => resolve({ stderr, ok: true }))
  })
  if (!stream.ok) return undefined
  const hasAudio = /Stream #\d+:\d+.*: Audio: /.test(stream.stderr)
  const duration = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(stream.stderr)
  const durationMs = duration === null
    ? undefined
    : Math.round((Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3])) * 1000)
  const video = /Stream #\d+:\d+.*: Video: .*?(\d{2,5})x(\d{2,5})/.exec(stream.stderr)
  if (video === null) {
    return hasAudio || durationMs !== undefined
      ? { hasAudio, ...durationMs === undefined ? {} : { durationMs } }
      : undefined
  }
  const fpsMatch = /(\d+(?:\.\d+)?) fps/.exec(stream.stderr)
  return {
    width: Number(video[1]), height: Number(video[2]), hasAudio,
    ...fpsMatch === null ? {} : { fps: Number(fpsMatch[1]) },
    ...durationMs === undefined ? {} : { durationMs },
  }
}

/** 用 `ffmpeg -i` 的输出量一下真实时长（不依赖 ffprobe 是否单独安装）。 */
export async function measureDuration(ffmpegPath: string, file: string): Promise<number | undefined> {
  return new Promise(resolve => {
    const child = spawn(ffmpegPath, ['-hide_banner', '-i', file], { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr?.on('data', chunk => { stderr += String(chunk) })
    child.on('error', () => resolve(undefined))
    child.on('close', () => {
      const match = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(stderr)
      if (match === null) { resolve(undefined); return }
      const [, hours, minutes, seconds] = match
      resolve((Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000)
    })
  })
}
