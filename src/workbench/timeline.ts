/**
 * 时间轴（阶段 5）的模型与校验：轨道（video/audio/subtitle）+ clip。
 *
 * 边界（`R-TML-1`）：模型**只存引用**——素材用宿主 `outputs/` 里的路径引用、字幕用文本，
 * 文档里**不允许内联字节**（base64/data URL 一律拒），这样时间轴记录可 diff、可携带、
 * 也能直接进阶段 8 的项目包。
 */
import {
  normalizeColorGrade, normalizeFontFile, normalizeKeyframes, type ClipColorGrade, type ClipKeyframe,
} from './clip-effects.ts'
import { BEAT_BPM_RANGE, type BeatGrid } from './beat-grid.ts'

/** 轨道种类。 */
export type TrackKind = 'video' | 'audio' | 'subtitle'

/** 字幕样式（`T5-3` 用；先落在模型里，渲染时再解释）。 */
export interface SubtitleStyle {
  readonly fontSize?: number
  readonly color?: string
  /**
   * 字幕位置：`bottom-safe` 是竖屏安全区（9:16 底部留出平台 UI 遮挡区，`P2`），
   * 只有显式选它才改变 y 坐标，旧的 top/middle/bottom 渲染位置逐字节不变。
   */
  readonly position?: 'top' | 'middle' | 'bottom' | 'bottom-safe'
  /** 描边宽度（像素，0–20；`P1-3`）。导出用 drawtext 的 `borderw`。 */
  readonly outlineWidth?: number
  /** 描边颜色（`#rrggbb`；只在有描边宽度时生效）。 */
  readonly outlineColor?: string
  /** 底色（`#rrggbb`；配合 `backgroundOpacity` 做色块字幕）。 */
  readonly backgroundColor?: string
  /** 底色不透明度（0–1，缺省 0.6）。 */
  readonly backgroundOpacity?: number
  /** 色块内边距（像素，0–40，缺省 8）。 */
  readonly boxPadding?: number
  /**
   * 自定义字体文件路径（`P1-3` 字体族）：本机绝对路径，扩展名限 ttf/otf/ttc。
   * 渲染时该文件存在就走 `fontfile=`，不存在退回全局字体并给 warnings。
   */
  readonly fontFile?: string
}

/** 画面裁剪（像素，相对源；宽高必须是偶数且 ≥2）。 */
export interface ClipCrop {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 跨段转场类型（对应 ffmpeg `xfade` 的 transition 名；`A13b`）。 */
export type ClipTransition = 'fade' | 'wipeleft' | 'circleopen'
/** 允许的转场类型（白名单）。 */
export const CLIP_TRANSITIONS: readonly ClipTransition[] = ['fade', 'wipeleft', 'circleopen']
/** 转场时长上限（毫秒）。 */
export const MAX_CLIP_TRANSITION_MS = 2000
/** 转场时长缺省值（毫秒）。 */
export const DEFAULT_CLIP_TRANSITION_MS = 400

/** 变速的允许范围。 */
export const CLIP_SPEED_RANGE = { min: 0.25, max: 4 } as const

/**
 * 速度曲线（`P2`）：片段在**总时长不变**的前提下做二次变速。
 * 缺省不写 = 匀速；`in` 先慢后快、`out` 先快后慢、`in-out` 两端慢中间快。
 * 只对视频片段生效——音频链的 `atempo` 不支持动态倍率，不假装能变。
 */
export type SpeedCurve = 'in' | 'out' | 'in-out'
/** 允许的速度曲线（白名单）。 */
export const SPEED_CURVES: readonly SpeedCurve[] = ['in', 'out', 'in-out']
/** 淡入淡出时长上限（毫秒）。 */
export const MAX_CLIP_FADE_MS = 2000
/** 音频轨淡入淡出时长上限（毫秒，`A20`）。 */
export const MAX_TRACK_FADE_MS = 5000
/** 音频轨交叉淡化时长上限（毫秒，`A30`）。 */
export const MAX_TRACK_CROSSFADE_MS = 3000
/** 语言标记的合法长度范围（`A42`）。 */
export const TRACK_LANGUAGE_RANGE = { min: 1, max: 16 } as const
/** 侧链压低范围（分贝，`A33`）。 */
export const DUCKING_DB_RANGE = { min: -30, max: 0 } as const
/** 侧链压低缺省值（分贝，`A33`）。 */
export const DEFAULT_DUCKING_DB = -12
/**
 * 人声增强预设（`P2`）：旁白 / 对白轨的一键处理。
 *
 * 参数全部内置、确定性（高通 + 降噪 + 齿音 + EQ + 压缩），不给任意参数——
 * 短剧台词「听得清」靠的是固定一套靠谱的链，而不是把半成品调音台丢给用户。
 */
export type VoiceEnhancePreset = 'clean' | 'strong'
/** 允许的人声增强预设（白名单）。 */
export const VOICE_ENHANCE_PRESETS: readonly VoiceEnhancePreset[] = ['clean', 'strong']
/** 一条轨道最多多少个情绪切点（挡住畸形载荷，也挡住"每帧打一个点"）。 */
export const MAX_TRACK_CUT_POINTS = 200

/** 时间轴上的一个片段。 */
export interface TimelineClip {
  readonly id: string
  /**
   * 归属的分镜 id（P0-4 单镜重拍回链，加法字段）：旧时间轴没有，读取时按「无」处理。
   * 与 `TaskRecord.shotId` 同一套 id，用于「重拍这一镜」后定位并替换对应片段；
   * `normalizeTimelineTracks` 只做格式校验，不校验该镜头是否仍存在（删镜后片段允许保留）。
   */
  readonly shotId?: string
  /** 素材引用：宿主 outputs 里的文件路径（视频/音频轨必填）。 */
  readonly assetPath?: string
  /**
   * 结构导入（L2 元数据同步）的缺文件占位：允许 `assetPath` 为空，
   * 片段结构/时长/分镜回链都保留，界面必须显示占位卡而不是空轨道。
   * 普通片段一律不带这个字段；空路径没有它仍然被拒。
   */
  readonly missingAsset?: true
  /** 字幕文本（字幕轨必填）。 */
  readonly text?: string
  /**
   * 说话人（字幕轨，加法字段）：与分镜的 `speaker` 同一套口径（`P1` 对白结构化）。
   * 旧时间轴没有，读取时按「无」处理；有它时「按说话人分色」优先用它，其次才认
   * 字幕文本里的「名字：」前缀。
   */
  readonly speaker?: string
  /** 时间轴上的起点（毫秒）。 */
  readonly startMs: number
  /** 持续时长（毫秒）。 */
  readonly durationMs: number
  /** 源内偏移（裁剪起点，毫秒）。 */
  readonly inMs?: number
  /**
   * 播放速度（0.25–4，缺省 1）：`2` = 两倍速，时间轴上占用的时长减半。
   * 所有占位计算（时长/播放头/导出排布）都按**折算后**时长算，见 {@link effectiveDurationMs}。
   */
  readonly speed?: number
  /**
   * 速度曲线（`P2`，加法字段）：总时长不变，只改变片段时间轴上的疏密节奏；
   * `speed` 仍是**平均**倍率。缺省不写 = 匀速，旧文档输出逐字节不变。
   */
  readonly speedCurve?: SpeedCurve
  /** 淡入淡出时长（毫秒，0–2000；缺省无效果）。导出用 ffmpeg `fade` 实现（`A13`）。 */
  readonly fade?: number
  /** 画面裁剪（像素，相对源；导出时在缩放前应用）。 */
  readonly crop?: ClipCrop
  /**
   * 与**上一个片段**之间的转场（`A13b`）。用 ffmpeg `xfade` 实现：两段在成片里重叠
   * `transitionDurationMs`，但**时间轴总时长不扣重叠**（2026-11-29 定案，见
   * {@link timelineDurationMs}）——A 段用 `tpad` 多给一截尾巴与 B 开头混叠，画布/预览/
   * 字幕/音轨都不必跟着漂移。与空白（填充黑场）相邻时转场不生效。
   */
  readonly transition?: ClipTransition
  /** 转场时长（毫秒，0–2000；缺省 400）。 */
  readonly transitionDurationMs?: number
  /**
   * 片段属性关键帧（`P1-3`）：不透明度 / 缩放 / 位移 / 音量，时间是**相对片段起点**的毫秒。
   * 与画布的「运动轨迹关键帧」不是一回事——那套动元素，这套动片段本身。
   * 导出落到 ffmpeg 的 `scale`/`crop`/`blend`/`volume` 表达式（见 `workbench/clip-effects.ts`）。
   */
  readonly keyframes?: readonly ClipKeyframe[]
  /**
   * 调色（`P1-3`）：预设 look + 手动亮度/对比/饱和/色相。全部缺省时字段不写，旧时间轴字节不变。
   */
  readonly color?: ClipColorGrade
  readonly style?: SubtitleStyle
}

/** 一条轨道。 */
export interface TimelineTrack {
  readonly id: string
  readonly kind: TrackKind
  readonly clips: readonly TimelineClip[]
  readonly muted?: boolean
  /** 轨道音量倍数（0–2；1 = 原音量，0 = 静音）。导出时按 `volume=` 应用。 */
  readonly volume?: number
  /**
   * 语言标记（`A42`，主要给字幕轨用，如 `zh` / `en`）：配合 `timeline.burnLanguage`
   * 决定烧哪一条字幕轨，避免多语言字幕叠在一起。
   */
  readonly language?: string
  /** 音频轨淡入淡出时长（毫秒，0–5000；缺省无效果）。导出用 `afade` 实现（`A20`）。 */
  readonly fadeMs?: number
  /**
   * 相邻音频片段之间的**交叉淡化**时长（毫秒，0–3000；缺省 0 = 直接拼接）。
   * 导出用 `acrossfade` 实现（`A30`）：两段重叠该时长，因此音轨总长会相应变短。
   * 只对**首尾相接**的片段生效；中间有空档时回落到普通拼接。
   */
  readonly crossfadeMs?: number
  /**
   * 侧链压缩（`A33`）：本轨是"被压"的背景音乐，`duckUnderTrackId` 指向触发它的音轨
   * （通常是旁白轨），旁白一响就把本轨压低 `duckingDb` 分贝。缺省不启用。
   */
  readonly duckUnderTrackId?: string
  /** 侧链压低的分贝数（-30..0，缺省 -12；仅在 `duckUnderTrackId` 存在时生效）。 */
  readonly duckingDb?: number
  /**
   * 情绪切点（毫秒，升序去重；`P1` BGM 打点）：BGM 段落 / 情绪转折的时间点，
   * 拖音频片段手柄时被吸到这些点上，卡点不必靠手抖对齐。
   * 只在音频轨用；旧文档没有这个字段，读取按「无」处理（字段缺省不写）。
   */
  readonly cutPoints?: readonly number[]
  /**
   * 人声增强预设（`P2`，仅音频轨）：旁白 / 对白轨的一键处理，导出时插入
   * 高通 + 降噪 + 齿音 + EQ + 压缩；缺省不写 = 完全不做处理，旧文档逐字节不变。
   */
  readonly voiceEnhance?: VoiceEnhancePreset
  /**
   * 节拍网格（`P1`，仅音频轨）：检测出的 BPM 与第一拍相位；拍点由
   * `beat-grid.ts` 的 `beatTimes` 随时算出，**不**落库几百个点。
   * 缺省不写 = 没检测过（旧文档逐字节不变），网格与手打 `cutPoints` 互不覆盖。
   */
  readonly beatGrid?: BeatGrid
}

/**
 * 片段在时间轴上**实际占用**的时长（变速折算后）。
 * @param clip - 片段。
 * @returns 毫秒（至少 1）。
 */
export function effectiveDurationMs(clip: TimelineClip): number {
  const speed = clip.speed ?? 1
  return Math.max(1, Math.round(clip.durationMs / speed))
}

/** 轨道音量上限（`R-TML-4`：允许增益到 2 倍，超了就是削波，交给用户自己负责）。 */
export const MAX_TRACK_VOLUME = 2

/**
 * 把一个情绪切点加进轨道（取整、升序、去重、上限）。
 *
 * 在播放头附近反复点「打点」不该堆出一排差 1ms 的点：它们吸附时等价，却会让
 * 文档越写越大。同一毫秒只留一个；已满 {@link MAX_TRACK_CUT_POINTS} 或取值
 * 不在合法区间时原样返回（调用方比对长度就知道「没加上」）。
 * @param points - 现有切点；缺省按空处理。
 * @param ms - 新切点（毫秒）。
 * @returns 新的切点数组（升序）。
 */
export function addCutPoint(points: readonly number[] | undefined, ms: number): readonly number[] {
  const base = points ?? []
  if (!Number.isFinite(ms)) return base
  const rounded = Math.round(ms)
  if (rounded < 0 || rounded > MAX_CLIP_DURATION_MS) return base
  if (base.includes(rounded)) return base
  if (base.length >= MAX_TRACK_CUT_POINTS) return base
  return [...base, rounded].sort((left, right) => left - right)
}

/** 时间轴文档。 */
/** 导出规格（`R-TML-5` / 总任务书 §7.3）：分辨率、帧率、码率。 */
export interface TimelineExportFormat {
  readonly width: number
  readonly height: number
  readonly frameRate: number
  /** 视频码率（kbps，可选；缺省由编码器 CRF 决定）。 */
  readonly bitrateKbps?: number
}

/** 默认导出规格：720p30（与 V1 的固定行为一致）。 */
export const DEFAULT_EXPORT_FORMAT: TimelineExportFormat = { width: 1280, height: 720, frameRate: 30 }
/** 允许的帧率档位。 */
export const EXPORT_FRAME_RATES: readonly number[] = [24, 25, 30, 60]
/** 分辨率范围（偶数、2 的倍数；下限 128，上限 4096）。 */
export const EXPORT_DIMENSION_RANGE = { min: 128, max: 4096 } as const
/** 码率范围（kbps）。 */
export const EXPORT_BITRATE_RANGE = { min: 500, max: 50_000 } as const

/**
 * 校验并归一化导出规格。
 * @param raw - 原始取值；缺省即默认 720p30。
 * @returns 归一化规格。
 * @throws {Error} 尺寸/帧率/码率越界时（不静默截断）。
 */
export function normalizeExportFormat(raw: unknown): TimelineExportFormat {
  if (raw === undefined || raw === null) return DEFAULT_EXPORT_FORMAT
  if (typeof raw !== 'object') throw new Error('timeline exportFormat must be an object')
  const value = raw as Record<string, unknown>
  const dimension = (key: 'width' | 'height'): number => {
    const candidate = value[key] ?? DEFAULT_EXPORT_FORMAT[key]
    if (typeof candidate !== 'number' || !Number.isFinite(candidate)) {
      throw new Error(`exportFormat ${key} must be a finite number`)
    }
    const rounded = Math.round(candidate)
    if (rounded % 2 !== 0) throw new Error(`exportFormat ${key} must be an even number (got ${rounded})`)
    if (rounded < EXPORT_DIMENSION_RANGE.min || rounded > EXPORT_DIMENSION_RANGE.max) {
      throw new Error(`exportFormat ${key} must be between ${EXPORT_DIMENSION_RANGE.min} and ${EXPORT_DIMENSION_RANGE.max}`)
    }
    return rounded
  }
  const frameRate = value.frameRate ?? DEFAULT_EXPORT_FORMAT.frameRate
  if (typeof frameRate !== 'number' || !EXPORT_FRAME_RATES.includes(Math.round(frameRate))) {
    throw new Error(`exportFormat frameRate must be one of ${EXPORT_FRAME_RATES.join('/')}`)
  }
  let bitrateKbps: number | undefined
  if (value.bitrateKbps !== undefined) {
    const candidate = value.bitrateKbps
    if (typeof candidate !== 'number' || !Number.isFinite(candidate)) {
      throw new Error('exportFormat bitrateKbps must be a finite number')
    }
    const rounded = Math.round(candidate)
    if (rounded < EXPORT_BITRATE_RANGE.min || rounded > EXPORT_BITRATE_RANGE.max) {
      throw new Error(`exportFormat bitrateKbps must be between ${EXPORT_BITRATE_RANGE.min} and ${EXPORT_BITRATE_RANGE.max}`)
    }
    bitrateKbps = rounded
  }
  return {
    width: dimension('width'), height: dimension('height'), frameRate: Math.round(frameRate),
    ...bitrateKbps === undefined ? {} : { bitrateKbps },
  }
}

export interface TimelineRecord {
  readonly schemaVersion: 1
  readonly id: string
  readonly projectId: string
  readonly name: string
  readonly frameRate: number
  readonly tracks: readonly TimelineTrack[]
  /** 导出时是否把字幕烧进画面（`T5-3`）：关掉时字幕数据仍保留，只是不烧录。 */
  readonly burnSubtitles: boolean
  /** 导出规格（分辨率/帧率/码率）；缺省 720p30。 */
  readonly exportFormat?: TimelineExportFormat
  /**
   * 只烧哪一条语言的字幕轨（`A42`）：缺省时沿用老行为（烧所有字幕轨）。
   * 设了但没有任何轨道匹配 → 校验器会报 `dangling-burn-language`。
   */
  readonly burnLanguage?: string
  /** 导出时做响度归一化（`loudnorm`，目标 -16 LUFS；`A20`）。缺省关。 */
  readonly normalizeLoudness?: boolean
  readonly createdAt: string
  readonly updatedAt: string
}

/** 默认帧率（预览/导出对齐用）。 */
export const DEFAULT_FRAME_RATE = 30
/** 一次时间轴最多多少 clip（挡住畸形载荷）。 */
export const MAX_TIMELINE_CLIPS = 400
/** 单个 clip 最长 30 分钟。 */
export const MAX_CLIP_DURATION_MS = 30 * 60 * 1000
/** 单条字幕文本上限。 */
export const MAX_SUBTITLE_LENGTH = 2000
/** 字幕说话人长度上限（与 `dub-lines` 的「名字：」前缀识别上限一致，防止整句台词被当人名）。 */
export const MAX_SUBTITLE_SPEAKER_LENGTH = 12
/** 素材引用路径上限（超过这个长度基本就是把字节塞进来了）。 */
const MAX_ASSET_PATH_LENGTH = 1024

const TRACK_KINDS: readonly TrackKind[] = ['video', 'audio', 'subtitle']

/** 判断一个引用是不是"内联字节"（data URL / base64 大块）。 */
export function looksInlinedBytes(value: string): boolean {
  if (value.startsWith('data:')) return true
  if (value.length > MAX_ASSET_PATH_LENGTH) return true
  // 长 base64 片段（>=512 连续 base64 字符）按内联字节处理
  return /[A-Za-z0-9+/]{512,}={0,2}/.test(value)
}

function numberField(
  value: unknown,
  what: string,
  options: { min: number; max: number; integer?: boolean },
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${what} must be a finite number`)
  if (value < options.min || value > options.max) {
    throw new Error(`${what} must be between ${options.min} and ${options.max}`)
  }
  // 毫秒类字段取整；倍数类（如 speed）必须保留小数，否则 1.5 会被悄悄变成 2（`A29` 修的 bug）
  if (options.integer === false) return Math.round(value * 100) / 100
  return Math.round(value)
}

/**
 * 校验并归一化轨道。
 * @param raw - 待校验的轨道数组。
 * @returns 归一化后的轨道。
 * @throws {Error} 结构不合法、含内联字节、或超出规模上限时。
 */
export function normalizeTimelineTracks(raw: unknown): TimelineTrack[] {
  if (!Array.isArray(raw)) throw new Error('timeline tracks must be an array')
  const seenClipIds = new Set<string>()
  let clipCount = 0
  const tracks = raw.map((candidate, trackIndex) => {
    if (typeof candidate !== 'object' || candidate === null) throw new Error('timeline track must be an object')
    const track = candidate as Record<string, unknown>
    const kind = track.kind
    if (typeof kind !== 'string' || !TRACK_KINDS.includes(kind as TrackKind)) {
      throw new Error(`track ${trackIndex} kind must be one of video/audio/subtitle`)
    }
    const clips = track.clips
    if (!Array.isArray(clips)) throw new Error(`track ${trackIndex} clips must be an array`)
    const normalized = clips.map((rawClip, clipIndex) => {
      if (typeof rawClip !== 'object' || rawClip === null) throw new Error('timeline clip must be an object')
      const clip = rawClip as Record<string, unknown>
      const id = typeof clip.id === 'string' && clip.id !== '' ? clip.id : undefined
      if (id === undefined) throw new Error(`track ${trackIndex} clip ${clipIndex} needs a non-empty id`)
      if (seenClipIds.has(id)) throw new Error(`duplicate timeline clip id: ${id}`)
      seenClipIds.add(id)
      clipCount += 1
      if (clipCount > MAX_TIMELINE_CLIPS) throw new Error(`timeline has more than ${MAX_TIMELINE_CLIPS} clips`)

      const startMs = numberField(clip.startMs, `clip ${id} startMs`, { min: 0, max: MAX_CLIP_DURATION_MS })
      const durationMs = numberField(clip.durationMs, `clip ${id} durationMs`, { min: 1, max: MAX_CLIP_DURATION_MS })
      const inMs = clip.inMs === undefined
        ? undefined
        : numberField(clip.inMs, `clip ${id} inMs`, { min: 0, max: MAX_CLIP_DURATION_MS })

      // 变速 / 淡入淡出 / 裁剪（`A13`）：越界一律拒，不做静默截断
      const speed = clip.speed === undefined
        ? undefined
        : numberField(clip.speed, `clip ${id} speed`, { min: CLIP_SPEED_RANGE.min, max: CLIP_SPEED_RANGE.max, integer: false })
      // 速度曲线（P2）：白名单 + 只允许视频片段（音频 atempo 不支持动态倍率）
      let speedCurve: SpeedCurve | undefined
      if (clip.speedCurve !== undefined) {
        if (typeof clip.speedCurve !== 'string' || !SPEED_CURVES.includes(clip.speedCurve as SpeedCurve)) {
          throw new Error(`clip ${id} speedCurve must be one of ${SPEED_CURVES.join('/')}`)
        }
        if (kind !== 'video') throw new Error(`clip ${id} speedCurve is only allowed on video clips`)
        speedCurve = clip.speedCurve as SpeedCurve
      }
      const fade = clip.fade === undefined
        ? undefined
        : numberField(clip.fade, `clip ${id} fade`, { min: 0, max: MAX_CLIP_FADE_MS })
      let crop: ClipCrop | undefined
      if (clip.crop !== undefined) {
        if (typeof clip.crop !== 'object' || clip.crop === null) throw new Error(`clip ${id} crop must be an object`)
        const raw = clip.crop as Record<string, unknown>
        const even = (key: 'width' | 'height'): number => {
          const value = numberField(raw[key], `clip ${id} crop.${key}`, { min: 2, max: MAX_CLIP_DURATION_MS })
          const rounded = Math.round(value)
          if (rounded % 2 !== 0) throw new Error(`clip ${id} crop.${key} must be an even number`)
          return rounded
        }
        crop = {
          x: Math.round(numberField(raw.x, `clip ${id} crop.x`, { min: 0, max: MAX_CLIP_DURATION_MS })),
          y: Math.round(numberField(raw.y, `clip ${id} crop.y`, { min: 0, max: MAX_CLIP_DURATION_MS })),
          width: even('width'),
          height: even('height'),
        }
      }
      let transition: ClipTransition | undefined
      if (clip.transition !== undefined) {
        if (typeof clip.transition !== 'string' || !CLIP_TRANSITIONS.includes(clip.transition as ClipTransition)) {
          throw new Error(`clip ${id} transition must be one of ${CLIP_TRANSITIONS.join('/')}`)
        }
        transition = clip.transition as ClipTransition
      }
      const transitionDurationMs = clip.transitionDurationMs === undefined
        ? undefined
        : Math.round(numberField(clip.transitionDurationMs, `clip ${id} transitionDurationMs`, { min: 0, max: MAX_CLIP_TRANSITION_MS }))

      // 分镜回链（P0-4）：只收「非空字符串」，空串/非字符串一律拒，不做静默丢弃。
      let shotId: string | undefined
      if (clip.shotId !== undefined) {
        if (typeof clip.shotId !== 'string' || clip.shotId.trim() === '') {
          throw new Error(`clip ${id} shotId must be a non-empty string`)
        }
        shotId = clip.shotId.trim()
      }

      // 表现力（P1-3）：关键帧按**折算后**时长校验（时间轴上的坐标），调色缺省不写字段。
      const slotMs = Math.max(1, Math.round(durationMs / (speed ?? 1)))
      const keyframes = normalizeKeyframes(clip.keyframes, id, slotMs)
      const color = normalizeColorGrade(clip.color, id)

      const extras = {
        ...shotId === undefined ? {} : { shotId },
        ...transition === undefined ? {} : { transition },
        ...transitionDurationMs === undefined ? {} : { transitionDurationMs },
        ...speed === undefined ? {} : { speed },
        ...speedCurve === undefined ? {} : { speedCurve },
        ...fade === undefined ? {} : { fade },
        ...crop === undefined ? {} : { crop },
        ...keyframes.length === 0 ? {} : { keyframes },
        ...color === undefined ? {} : { color },
      }

      if (kind === 'subtitle') {
        const text = typeof clip.text === 'string' ? clip.text : ''
        if (text.trim() === '') throw new Error(`subtitle clip ${id} needs text`)
        if (text.length > MAX_SUBTITLE_LENGTH) throw new Error(`subtitle clip ${id} text is too long`)
        const style = normalizeSubtitleStyle(clip.style, id)
        // 说话人（加法字段）：只收非空字符串，长度与 `dub-lines` 的前缀识别同口径；
        // 空串视同没写（不写字段），与旧文档零差异。
        let speaker: string | undefined
        if (clip.speaker !== undefined) {
          if (typeof clip.speaker !== 'string') throw new Error(`subtitle clip ${id} speaker must be a string`)
          const trimmed = clip.speaker.trim()
          if (trimmed !== '') {
            if (trimmed.length > MAX_SUBTITLE_SPEAKER_LENGTH) {
              throw new Error(`subtitle clip ${id} speaker must be at most ${MAX_SUBTITLE_SPEAKER_LENGTH} characters`)
            }
            speaker = trimmed
          }
        }
        return {
          id, text, startMs, durationMs,
          ...inMs === undefined ? {} : { inMs },
          ...speaker === undefined ? {} : { speaker },
          ...extras,
          ...Object.keys(style).length === 0 ? {} : { style },
        }
      }

      const assetPath = typeof clip.assetPath === 'string' ? clip.assetPath : ''
      // L2 结构导入：只有显式标记 missingAsset 的占位片段才允许没有路径。
      // 不带标记的片段（包括手滑传空串）照旧拒——不能让校验口子变成"空轨道也能过"。
      const missingAsset = clip.missingAsset === true
      if (assetPath.trim() === '' && !missingAsset) throw new Error(`${kind} clip ${id} needs an assetPath`)
      if (looksInlinedBytes(assetPath)) {
        throw new Error(`${kind} clip ${id} must reference a file path, not inlined bytes (R-TML-1)`)
      }
      return {
        id,
        ...assetPath === '' ? {} : { assetPath },
        startMs, durationMs,
        ...inMs === undefined ? {} : { inMs },
        ...missingAsset ? { missingAsset: true as const } : {},
        ...extras,
      }
    })
    // 音量：缺省不写（= 1）；给非法值一律拒，不做静默截断
    let volume: number | undefined
    if (track.volume !== undefined) {
      if (typeof track.volume !== 'number' || !Number.isFinite(track.volume)) {
        throw new Error(`track ${trackIndex} volume must be a finite number`)
      }
      if (track.volume < 0 || track.volume > MAX_TRACK_VOLUME) {
        throw new Error(`track ${trackIndex} volume must be between 0 and ${MAX_TRACK_VOLUME}`)
      }
      volume = Math.round(track.volume * 100) / 100
    }
    let fadeMs: number | undefined
    if (track.fadeMs !== undefined) {
      fadeMs = Math.round(numberField(track.fadeMs, `track ${trackIndex} fadeMs`, { min: 0, max: MAX_TRACK_FADE_MS }))
    }
    let crossfadeMs: number | undefined
    if (track.crossfadeMs !== undefined) {
      crossfadeMs = Math.round(numberField(track.crossfadeMs, `track ${trackIndex} crossfadeMs`, { min: 0, max: MAX_TRACK_CROSSFADE_MS }))
    }
    let language: string | undefined
    if (track.language !== undefined) {
      if (typeof track.language !== 'string' || track.language.trim() === '') {
        throw new Error(`track ${trackIndex} language must be a non-empty string`)
      }
      const trimmed = track.language.trim()
      if (trimmed.length > TRACK_LANGUAGE_RANGE.max) throw new Error(`track ${trackIndex} language is too long`)
      language = trimmed
    }

    let duckUnderTrackId: string | undefined
    if (track.duckUnderTrackId !== undefined) {
      if (typeof track.duckUnderTrackId !== 'string' || track.duckUnderTrackId === '') {
        throw new Error(`track ${trackIndex} duckUnderTrackId must be a non-empty track id`)
      }
      duckUnderTrackId = track.duckUnderTrackId
    }
    let duckingDb: number | undefined
    if (track.duckingDb !== undefined) {
      duckingDb = numberField(track.duckingDb, `track ${trackIndex} duckingDb`, { min: DUCKING_DB_RANGE.min, max: DUCKING_DB_RANGE.max, integer: false })
    }
    // 情绪切点（P1）：越界/畸形一律拒，不静默截断；排序去重后回写，空数组视同没写。
    let cutPoints: number[] | undefined
    if (track.cutPoints !== undefined) {
      if (!Array.isArray(track.cutPoints)) throw new Error(`track ${trackIndex} cutPoints must be an array`)
      if (track.cutPoints.length > MAX_TRACK_CUT_POINTS) {
        throw new Error(`track ${trackIndex} cutPoints must have at most ${MAX_TRACK_CUT_POINTS} entries`)
      }
      const points = track.cutPoints.map((point, pointIndex) =>
        numberField(point, `track ${trackIndex} cutPoints[${pointIndex}]`, { min: 0, max: MAX_CLIP_DURATION_MS }))
      const deduped = [...new Set(points)].sort((left, right) => left - right)
      if (deduped.length > 0) cutPoints = deduped
    }
    // 人声增强（P2）：只认白名单预设，且只在音频轨上有意义；写错一律拒。
    let voiceEnhance: VoiceEnhancePreset | undefined
    if (track.voiceEnhance !== undefined) {
      if (typeof track.voiceEnhance !== 'string'
        || !VOICE_ENHANCE_PRESETS.includes(track.voiceEnhance as VoiceEnhancePreset)) {
        throw new Error(`track ${trackIndex} voiceEnhance must be one of ${VOICE_ENHANCE_PRESETS.join('/')}`)
      }
      if (kind !== 'audio') throw new Error(`track ${trackIndex} voiceEnhance is only allowed on audio tracks`)
      voiceEnhance = track.voiceEnhance as VoiceEnhancePreset
    }
    // 节拍网格（P1）：BPM 夹在 40–240、相位必须是非负毫秒；只认音频轨。
    let beatGrid: BeatGrid | undefined
    if (track.beatGrid !== undefined) {
      if (typeof track.beatGrid !== 'object' || track.beatGrid === null) {
        throw new Error(`track ${trackIndex} beatGrid must be an object`)
      }
      const raw = track.beatGrid as Record<string, unknown>
      const bpm = numberField(raw.bpm, `track ${trackIndex} beatGrid.bpm`, {
        min: BEAT_BPM_RANGE.min, max: BEAT_BPM_RANGE.max, integer: false,
      })
      const offsetMs = Math.round(numberField(raw.offsetMs ?? 0, `track ${trackIndex} beatGrid.offsetMs`, {
        min: 0, max: MAX_CLIP_DURATION_MS,
      }))
      if (kind !== 'audio') throw new Error(`track ${trackIndex} beatGrid is only allowed on audio tracks`)
      beatGrid = { bpm, offsetMs }
    }
    return {
      id: typeof track.id === 'string' && track.id !== '' ? track.id : `track-${trackIndex + 1}`,
      kind: kind as TrackKind,
      clips: normalized,
      ...track.muted === true ? { muted: true } : {},
      ...volume === undefined ? {} : { volume },
      ...fadeMs === undefined ? {} : { fadeMs },
      ...crossfadeMs === undefined ? {} : { crossfadeMs },
      ...language === undefined ? {} : { language },
      ...duckUnderTrackId === undefined ? {} : { duckUnderTrackId },
      ...duckingDb === undefined ? {} : { duckingDb },
      ...cutPoints === undefined ? {} : { cutPoints },
      ...voiceEnhance === undefined ? {} : { voiceEnhance },
      ...beatGrid === undefined ? {} : { beatGrid },
    }
  })
  return tracks
}

/** 字幕样式允许的取值范围（越界即拒绝，避免风格面板把畸值写进文档）。 */
export const SUBTITLE_FONT_SIZE_RANGE = { min: 8, max: 200 } as const
/** 字幕描边/色块内边距范围（`P1-3`）。 */
export const SUBTITLE_OUTLINE_RANGE = { min: 0, max: 20 } as const
export const SUBTITLE_BOX_PADDING_RANGE = { min: 0, max: 40 } as const
const SUBTITLE_POSITIONS: readonly NonNullable<SubtitleStyle['position']>[] = ['top', 'middle', 'bottom', 'bottom-safe']

/**
 * 校验并归一化字幕样式。
 * @param raw - 待校验的样式对象。
 * @param clipId - 出错时用于定位的 clip id。
 * @returns 归一化样式，未给字段时返回空对象。
 * @throws {Error} 取值越界或类型不对时。
 */
export function normalizeSubtitleStyle(raw: unknown, clipId: string): SubtitleStyle {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object') throw new Error(`subtitle clip ${clipId} style must be an object`)
  const style = raw as Record<string, unknown>
  const normalized: {
    fontSize?: number
    color?: string
    position?: SubtitleStyle['position']
    outlineWidth?: number
    outlineColor?: string
    backgroundColor?: string
    backgroundOpacity?: number
    boxPadding?: number
    fontFile?: string
  } = {}
  if (style.fontSize !== undefined) {
    if (typeof style.fontSize !== 'number' || !Number.isFinite(style.fontSize)) {
      throw new Error(`subtitle clip ${clipId} fontSize must be a number`)
    }
    if (style.fontSize < SUBTITLE_FONT_SIZE_RANGE.min || style.fontSize > SUBTITLE_FONT_SIZE_RANGE.max) {
      throw new Error(`subtitle clip ${clipId} fontSize must be between ${SUBTITLE_FONT_SIZE_RANGE.min} and ${SUBTITLE_FONT_SIZE_RANGE.max}`)
    }
    normalized.fontSize = Math.round(style.fontSize)
  }
  if (style.color !== undefined) {
    if (typeof style.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(style.color)) {
      throw new Error(`subtitle clip ${clipId} color must be a #rrggbb value`)
    }
    normalized.color = style.color
  }
  if (style.position !== undefined) {
    if (typeof style.position !== 'string' || !SUBTITLE_POSITIONS.includes(style.position as NonNullable<SubtitleStyle['position']>)) {
      throw new Error(`subtitle clip ${clipId} position must be one of ${SUBTITLE_POSITIONS.join('/')}`)
    }
    normalized.position = style.position as SubtitleStyle['position']
  }
  // 描边 / 底色（P1-3）：只做「宽度 + 颜色」与「底色 + 不透明度 + 内边距」两组，
  // 宽度给 0 视同不描边（不写字段），避免出现「有颜色没宽度」的半残样式。
  if (style.outlineWidth !== undefined) {
    if (typeof style.outlineWidth !== 'number' || !Number.isFinite(style.outlineWidth)) {
      throw new Error(`subtitle clip ${clipId} outlineWidth must be a number`)
    }
    if (style.outlineWidth < SUBTITLE_OUTLINE_RANGE.min || style.outlineWidth > SUBTITLE_OUTLINE_RANGE.max) {
      throw new Error(`subtitle clip ${clipId} outlineWidth must be between ${SUBTITLE_OUTLINE_RANGE.min} and ${SUBTITLE_OUTLINE_RANGE.max}`)
    }
    const width = Math.round(style.outlineWidth)
    if (width > 0) normalized.outlineWidth = width
  }
  if (style.outlineColor !== undefined) {
    if (typeof style.outlineColor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(style.outlineColor)) {
      throw new Error(`subtitle clip ${clipId} outlineColor must be a #rrggbb value`)
    }
    if (normalized.outlineWidth !== undefined) normalized.outlineColor = style.outlineColor
  }
  if (style.backgroundOpacity !== undefined) {
    if (typeof style.backgroundOpacity !== 'number' || !Number.isFinite(style.backgroundOpacity)
      || style.backgroundOpacity < 0 || style.backgroundOpacity > 1) {
      throw new Error(`subtitle clip ${clipId} backgroundOpacity must be between 0 and 1`)
    }
    normalized.backgroundOpacity = Math.round(style.backgroundOpacity * 100) / 100
  }
  if (style.boxPadding !== undefined) {
    if (typeof style.boxPadding !== 'number' || !Number.isFinite(style.boxPadding)) {
      throw new Error(`subtitle clip ${clipId} boxPadding must be a number`)
    }
    if (style.boxPadding < SUBTITLE_BOX_PADDING_RANGE.min || style.boxPadding > SUBTITLE_BOX_PADDING_RANGE.max) {
      throw new Error(`subtitle clip ${clipId} boxPadding must be between ${SUBTITLE_BOX_PADDING_RANGE.min} and ${SUBTITLE_BOX_PADDING_RANGE.max}`)
    }
    normalized.boxPadding = Math.round(style.boxPadding)
  }
  if (style.backgroundColor !== undefined) {
    if (typeof style.backgroundColor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(style.backgroundColor)) {
      throw new Error(`subtitle clip ${clipId} backgroundColor must be a #rrggbb value`)
    }
    normalized.backgroundColor = style.backgroundColor
    // 有底色才补缺省内边距/不透明度，保证「设了底色就有可见色块」
    normalized.backgroundOpacity = normalized.backgroundOpacity ?? 0.6
    normalized.boxPadding = normalized.boxPadding ?? 8
  }
  const fontFile = normalizeFontFile(style.fontFile, clipId)
  if (fontFile !== undefined) normalized.fontFile = fontFile
  return normalized
}

/**
 * 取某个时间点上某类轨道的活动 clip。
 *
 * **预览与导出共用这一份边界判断**（`R-TML-3`）：预览显示哪一段、导出从哪一段切，
 * 都来自这里，所以"预览切换点"与"导出切换点"不会各算一套。
 * @param tracks - 轨道。
 * @param kind - 轨道种类。
 * @param timeMs - 播放头位置（毫秒）。
 * @returns 该时刻的活动 clip，没有则 `undefined`。
 */
export function activeClipAt(
  tracks: readonly TimelineTrack[],
  kind: TrackKind,
  timeMs: number,
): TimelineClip | undefined {
  return tracks
    .filter(track => track.kind === kind)
    .flatMap(track => track.clips)
    .find(clip => timeMs >= clip.startMs && timeMs < clip.startMs + effectiveDurationMs(clip))
}

/**
 * 时间轴总时长 = 所有 clip 结束点的最大值（预览与导出口径一致，`R-TML-3`）。
 *
 * 转场**不缩短总时长**（2026-11-29 修正）。早先这里按"两段重叠就扣掉转场时长"算，
 * 但片段是按绝对位置摆在轴上的：三段 10s + 每处 500ms 转场被算成 29.5s，
 * 而 ffmpeg 的 xfade 实际只产 28s —— 导出校验于是报"相差超过 1 帧"，用户拿不到成片。
 * 现在转场在成片里用「A 的末帧 + B 的开头」混叠实现（见 `buildRenderArgs`），
 * 总长度与轴上的绝对位置一一对应，字幕与音轨也不会跟着漂移。
 */
export function timelineDurationMs(tracks: readonly TimelineTrack[]): number {
  return tracks.reduce((longest, track) => {
    const end = track.clips.reduce((sum, clip) => Math.max(sum, clip.startMs + effectiveDurationMs(clip)), 0)
    return Math.max(longest, end)
  }, 0)
}

/**
 * 片段与其**上一个片段**之间实际生效的转场时长（毫秒）。
 * @param clip - 当前片段。
 * @param previous - 上一个片段（没有则不生效）。
 * @returns 0 表示不转场。
 */
export function transitionOverlapMs(clip: TimelineClip, previous: TimelineClip | undefined): number {
  if (previous === undefined || clip.transition === undefined) return 0
  return Math.min(
    transitionDurationMs(clip),
    Math.floor(Math.min(effectiveDurationMs(clip), effectiveDurationMs(previous)) / 2),
  )
}

/**
 * 转场时长（缺省 400ms，按 0–2000 夹取）。
 * @param clip - 片段。
 * @returns 毫秒。
 */
export function transitionDurationMs(clip: TimelineClip): number {
  const value = clip.transitionDurationMs ?? DEFAULT_CLIP_TRANSITION_MS
  return Math.max(0, Math.min(MAX_CLIP_TRANSITION_MS, Math.round(value)))
}

/**
 * 复制一条时间轴为副本（`A86`）：轨道/片段/效果/规格/字幕语言全部保留，
 * **片段 id 与时间轴 id 重新生成**（同一条时间轴内 id 必须唯一），素材路径**共享**
 * （不复制文件，副本与原版引用同一批素材）。
 *
 * @param timeline - 原时间轴。
 * @param options - 新 id 与新名字。
 * @returns 副本（未保存）。
 */
export function duplicateTimeline(
  timeline: TimelineRecord,
  options: { newId: string; newName: string; newClipId: (prefix: string, index: number) => string },
): TimelineRecord {
  return {
    ...timeline,
    id: options.newId,
    name: options.newName,
    tracks: timeline.tracks.map((track, trackIndex) => ({
      ...track,
      clips: track.clips.map((clip, clipIndex) => ({
        ...clip,
        id: options.newClipId(`${track.kind[0] ?? 'c'}${trackIndex}`, clipIndex),
      })),
    })),
  }
}
