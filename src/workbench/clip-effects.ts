/**
 * 时间轴片段表现力（P1-3）：**片段属性关键帧** + 调色预设 + 字幕预设。
 *
 * 与已有的「运动轨迹关键帧」（`MotionPanel` + `motion-track` 资源）分开：那套动的是
 * 画布里某个元素的轨迹，这里动的是**时间轴片段本身**的画面变换 / 不透明度 / 音量，
 * 导出时落到 ffmpeg 的 `scale` / `crop` / `blend` / `volume` 表达式上。
 *
 * 三条约定：
 * - 关键帧时间是**相对片段起点**的毫秒（与 `inMs` 无关），导出时 `t` 也从 0 起算，
 *   所以同一个片段换素材、改入点都不会让动画漂移。
 * - 表达式一律由这个模块生成（纯函数），渲染层只做拼接 —— 曲线怎么插值只有一处定义。
 * - 越界即拒，不做静默截断（与 `timeline.ts` 的校验风格一致）。
 */
import type { SubtitleStyle } from './timeline.ts'

/** 片段上的一组属性关键帧（同一个数组、按属性稀疏覆盖）。 */
export interface ClipKeyframe {
  /** 相对片段起点的毫秒（0 = 片段开头）。 */
  readonly atMs: number
  /** 不透明度（0–1，视频片段）。 */
  readonly opacity?: number
  /** 缩放倍数（1–3，视频片段；导出用「放大后裁窗」实现，只放大不缩小）。 */
  readonly scale?: number
  /** 水平位移（百分比，-50–50；正值向右）。只有缩放 > 1 时才有可移动余量。 */
  readonly x?: number
  /** 垂直位移（百分比，-50–50；正值向下）。 */
  readonly y?: number
  /** 音量倍数（0–2，音频片段）。 */
  readonly volume?: number
  /**
   * 缓动（加法字段，`P2`）：作用于**本帧到下一帧**这一段，缺省 = 线性。
   * 同一行定义的多个属性共用这一个缓动；旧文档没有该字段，插值与导出表达式逐字节不变。
   */
  readonly ease?: KeyframeEase
}

/** 关键帧数量与取值上限。 */
export const KEYFRAME_LIMITS = {
  /** 单片段最多多少个关键帧（挡住畸形载荷，够表达常规动效）。 */
  count: 24,
  opacity: { min: 0, max: 1 },
  scale: { min: 1, max: 3 },
  offset: { min: -50, max: 50 },
  volume: { min: 0, max: 2 },
} as const

/** 关键帧属性名。 */
export type KeyframeProp = 'opacity' | 'scale' | 'x' | 'y' | 'volume'

/**
 * 关键帧缓动（`P2`）：二次曲线，够用且能在 ffmpeg 表达式里精确复刻。
 * 缺省不写 = 线性；`in` 先慢后快、`out` 先快后慢、`in-out` 两端慢中间快。
 */
export type KeyframeEase = 'in' | 'out' | 'in-out'
/** 允许的缓动取值（白名单）。 */
export const KEYFRAME_EASES: readonly KeyframeEase[] = ['in', 'out', 'in-out']

/** 参与表达式生成的属性（与画面/音量分别对应）。 */
export const KEYFRAME_PROPS: readonly KeyframeProp[] = ['opacity', 'scale', 'x', 'y', 'volume']

const PROP_RANGES: Record<KeyframeProp, { min: number; max: number }> = {
  opacity: KEYFRAME_LIMITS.opacity,
  scale: KEYFRAME_LIMITS.scale,
  x: KEYFRAME_LIMITS.offset,
  y: KEYFRAME_LIMITS.offset,
  volume: KEYFRAME_LIMITS.volume,
}

/** 校验后的关键帧（字段可能被裁剪成归一化形状）。 */
function normalizeKeyframe(raw: unknown, clipId: string, index: number): ClipKeyframe {
  if (typeof raw !== 'object' || raw === null) throw new Error(`clip ${clipId} keyframe ${index} must be an object`)
  const value = raw as Record<string, unknown>
  const atMs = value.atMs
  if (typeof atMs !== 'number' || !Number.isFinite(atMs) || atMs < 0) {
    throw new Error(`clip ${clipId} keyframe ${index} atMs must be a non-negative number`)
  }
  const normalized: { atMs: number } & Partial<Record<KeyframeProp, number>> = {
    atMs: Math.round(atMs),
  }
  let defined = 0
  for (const prop of KEYFRAME_PROPS) {
    const candidate = value[prop]
    if (candidate === undefined) continue
    const range = PROP_RANGES[prop]
    if (typeof candidate !== 'number' || !Number.isFinite(candidate)) {
      throw new Error(`clip ${clipId} keyframe ${index} ${prop} must be a number`)
    }
    if (candidate < range.min || candidate > range.max) {
      throw new Error(`clip ${clipId} keyframe ${index} ${prop} must be between ${range.min} and ${range.max}`)
    }
    normalized[prop] = Math.round(candidate * 1000) / 1000
    defined += 1
  }
  if (defined === 0) throw new Error(`clip ${clipId} keyframe ${index} needs at least one property`)
  // 缓动（P2）：只认白名单；不写就是线性，不落库。
  let ease: KeyframeEase | undefined
  if (value.ease !== undefined) {
    if (typeof value.ease !== 'string' || !KEYFRAME_EASES.includes(value.ease as KeyframeEase)) {
      throw new Error(`clip ${clipId} keyframe ${index} ease must be one of ${KEYFRAME_EASES.join('/')}`)
    }
    ease = value.ease as KeyframeEase
  }
  return ease === undefined ? normalized : { ...normalized, ease }
}

/**
 * 校验并归一化关键帧数组：按时间升序、同一时间点不允许重复、时间不越过片段末尾。
 * @param raw - 原始取值（缺省 = 无关键帧）。
 * @param clipId - 出错定位用。
 * @param durationMs - 片段在时间轴上占用的时长（变速折算后，关键帧也按它计时）。
 * @returns 归一化后的关键帧（无则空数组）。
 * @throws {Error} 结构/取值不合法时。
 */
export function normalizeKeyframes(raw: unknown, clipId: string, durationMs: number): ClipKeyframe[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw new Error(`clip ${clipId} keyframes must be an array`)
  if (raw.length > KEYFRAME_LIMITS.count) {
    throw new Error(`clip ${clipId} has more than ${KEYFRAME_LIMITS.count} keyframes`)
  }
  const normalized = raw.map((item, index) => normalizeKeyframe(item, clipId, index))
  normalized.sort((left, right) => left.atMs - right.atMs)
  for (let index = 0; index < normalized.length; index += 1) {
    const current = normalized[index]!
    if (current.atMs > durationMs) {
      throw new Error(`clip ${clipId} keyframe at ${current.atMs}ms is outside the clip (${durationMs}ms)`)
    }
    const previous = normalized[index - 1]
    if (previous !== undefined && previous.atMs === current.atMs) {
      throw new Error(`clip ${clipId} has two keyframes at ${current.atMs}ms`)
    }
  }
  return normalized
}

/**
 * 把关键帧收进片段时长内（改时长 / 改变速时用）。
 *
 * 为什么要有这一步：关键帧时间是**片段内坐标**，用户把片段从 3s 裁到 1s 之后，
 * 2s 处那一帧就越界了，而宿主校验是「越界即拒」——不先收进来，用户只是拖了一下片段
 * 右边的手柄，保存就会报错。收法是把越界的帧**压到末尾**（保留它设的值），
 * 同一时间点合并成一条（保留更靠后的那条，动画形状最接近原意），而不是整条丢掉。
 * @param keyframes - 关键帧。
 * @param durationMs - 新的片段占用时长（变速折算后）。
 * @returns 收拢后的关键帧（可能为空）。
 */
export function fitKeyframesToClip(keyframes: readonly ClipKeyframe[] | undefined, durationMs: number): ClipKeyframe[] {
  if (keyframes === undefined || keyframes.length === 0) return []
  const limit = Math.max(0, Math.round(durationMs))
  const fitted = [...keyframes]
    .map(keyframe => (keyframe.atMs > limit ? { ...keyframe, atMs: limit } : keyframe))
    .sort((left, right) => left.atMs - right.atMs)
  const merged: ClipKeyframe[] = []
  for (const keyframe of fitted) {
    const previous = merged[merged.length - 1]
    // 压到末尾后撞在一起：后一条覆盖前一条的属性（没写的属性保留）
    if (previous !== undefined && previous.atMs === keyframe.atMs) {
      merged[merged.length - 1] = { ...previous, ...keyframe }
      continue
    }
    merged.push(keyframe)
  }
  return merged
}

/** 某个属性上有取值的采样点（时间升序）；`ease` 是该点之后那一段的缓动。 */
function pointsFor(
  keyframes: readonly ClipKeyframe[] | undefined,
  prop: KeyframeProp,
): { atMs: number; value: number; ease?: KeyframeEase }[] {
  if (keyframes === undefined) return []
  const points: { atMs: number; value: number; ease?: KeyframeEase }[] = []
  for (const keyframe of keyframes) {
    const value = keyframe[prop]
    if (value === undefined) continue
    points.push({ atMs: keyframe.atMs, value, ...keyframe.ease === undefined ? {} : { ease: keyframe.ease } })
  }
  return points
}

/** 属性是否有关键帧（有任何采样点）。 */
export function hasKeyframes(keyframes: readonly ClipKeyframe[] | undefined, prop: KeyframeProp): boolean {
  return pointsFor(keyframes, prop).length > 0
}

/**
 * 把 0–1 的线性进度按缓动曲线换算（`P2`）。
 *
 * 二次曲线不是随手挑的：它能在 ffmpeg 表达式里用四则运算精确复刻，
 * 所以预览插值与导出画面走的是同一条曲线，不会「预览顺滑、成片突变」。
 * @param ratio - 线性进度（会被夹到 0–1）。
 * @param ease - 缓动；缺省线性。
 * @returns 缓动后的进度。
 */
export function easeRatio(ratio: number, ease: KeyframeEase | undefined): number {
  const value = Math.min(1, Math.max(0, ratio))
  if (ease === 'in') return value * value
  if (ease === 'out') return 1 - (1 - value) * (1 - value)
  if (ease === 'in-out') {
    return value < 0.5 ? 2 * value * value : 1 - 2 * (1 - value) * (1 - value)
  }
  return value
}

/**
 * 按左侧关键帧的缓动取某个时间点的值（超出两端就保持端点值，与剪辑软件的「保持」一致）。
 * @param keyframes - 关键帧。
 * @param prop - 属性。
 * @param atMs - 相对片段起点的时间。
 * @returns 插值结果；该属性没有关键帧时 `undefined`。
 */
export function interpolateKeyframes(
  keyframes: readonly ClipKeyframe[] | undefined,
  prop: KeyframeProp,
  atMs: number,
): number | undefined {
  const points = pointsFor(keyframes, prop)
  if (points.length === 0) return undefined
  const first = points[0]!
  if (atMs <= first.atMs) return first.value
  const last = points[points.length - 1]!
  if (atMs >= last.atMs) return last.value
  for (let index = 1; index < points.length; index += 1) {
    const right = points[index]!
    if (atMs > right.atMs) continue
    const left = points[index - 1]!
    const span = right.atMs - left.atMs
    if (span <= 0) return right.value
    const ratio = (atMs - left.atMs) / span
    return left.value + (right.value - left.value) * easeRatio(ratio, left.ease)
  }
  return last.value
}

/** 数字写成 ffmpeg 表达式里的定长小数（去掉多余的 0，避免表达式过长）。 */
function num(value: number): string {
  if (!Number.isFinite(value)) return '0'
  const trimmed = value.toFixed(4).replace(/\.?0+$/u, '')
  return trimmed === '' || trimmed === '-' ? '0' : trimmed
}

/**
 * 把关键帧编成 ffmpeg 时间表达式（变量 = 秒，片段起点为 0）。
 *
 * 形状是一串嵌套 `if(lt(t,T1), ramp1, if(lt(t,T2), ramp2, ... 末值))`：
 * 每段按左侧关键帧的 `ease` 做二次缓动（缺省线性），与 {@link interpolateKeyframes}
 * 完全同一条曲线（有单测锁住；真机 ffmpeg 也跑过含嵌套 `if` 的表达式）。
 *
 * 时间变量名要按滤镜区分：`scale`/`crop`/`volume` 用 `t`，而 `blend` 的表达式里
 * 小写 `t` **未定义**（它的时间戳变量是大写 `T`）——写成小写会报
 * `Undefined constant or missing '('`，排查起来很像引号问题，其实是变量名。
 * @param keyframes - 关键帧。
 * @param prop - 属性。
 * @param timeVar - 时间变量名（`t` 或 `T`）。
 * @returns 表达式；该属性没有关键帧时 `undefined`。
 */
export function keyframeExpression(
  keyframes: readonly ClipKeyframe[] | undefined,
  prop: KeyframeProp,
  timeVar: 't' | 'T' = 't',
): string | undefined {
  const points = pointsFor(keyframes, prop)
  if (points.length === 0) return undefined
  const first = points[0]!
  if (points.length === 1) return num(first.value)
  let expression = num(points[points.length - 1]!.value)
  for (let index = points.length - 1; index >= 1; index -= 1) {
    const right = points[index]!
    const left = points[index - 1]!
    const span = Math.max(1, right.atMs - left.atMs) / 1000
    const start = left.atMs / 1000
    // 本段：left + (right-left) * eased((t-start)/span)；缓动与 `easeRatio` 同一条曲线
    const ratio = `(${timeVar}-${num(start)})/${num(span)}`
    const eased = left.ease === 'in'
      ? `(${ratio})*(${ratio})`
      : left.ease === 'out'
        ? `1-(1-${ratio})*(1-${ratio})`
        : left.ease === 'in-out'
          ? `if(lt(${ratio},0.5),2*(${ratio})*(${ratio}),1-2*(1-${ratio})*(1-${ratio}))`
          : ratio
    const ramp = `${num(left.value)}+${num(right.value - left.value)}*${eased}`
    expression = `if(lt(${timeVar},${num(right.atMs / 1000)}),${ramp},${expression})`
  }
  // 起点之前保持首值（第一段从 t=0 就开始插值，这里补上首值兜底）
  return `if(lt(${timeVar},${num(first.atMs / 1000)}),${num(first.value)},${expression})`
}

/**
 * 画面变换是否启用（缩放或位移任一有关键帧）。
 * @param keyframes - 关键帧。
 * @returns 需要走「放大 + 裁窗」链路时为 true。
 */
export function hasTransform(keyframes: readonly ClipKeyframe[] | undefined): boolean {
  return hasKeyframes(keyframes, 'scale') || hasKeyframes(keyframes, 'x') || hasKeyframes(keyframes, 'y')
}

/**
 * 变换需要的最大放大倍数（决定中间画布尺寸）。
 * @param keyframes - 关键帧。
 * @returns ≥1 的倍数（没有缩放关键帧时为 1）。
 */
export function maxTransformScale(keyframes: readonly ClipKeyframe[] | undefined): number {
  const points = pointsFor(keyframes, 'scale')
  if (points.length === 0) return 1
  return Math.min(KEYFRAME_LIMITS.scale.max, Math.max(1, ...points.map(point => point.value)))
}

/* ------------------------------------------------------------------ 调色 */

/** 调色预设（等效 LUT 的固定 look，用 `eq`/`colorbalance`/`curves` 拼出来）。 */
export type ColorPreset = 'none' | 'warm' | 'cool' | 'mono' | 'vivid' | 'film'

/** 允许的调色预设。 */
export const COLOR_PRESETS: readonly ColorPreset[] = ['none', 'warm', 'cool', 'mono', 'vivid', 'film']

/** 片段调色（预设 + 手动 HSL）。 */
export interface ClipColorGrade {
  readonly preset?: ColorPreset
  /** 亮度（-1–1，缺省 0）。 */
  readonly brightness?: number
  /** 对比度（0–2，缺省 1）。 */
  readonly contrast?: number
  /** 饱和度（0–3，缺省 1）。 */
  readonly saturation?: number
  /** 色相旋转（-180–180 度，缺省 0）。 */
  readonly hue?: number
  /**
   * 自定义 3D LUT 文件名（`P1-3`）：只接受 outputs 目录下的文件名（不含路径分隔符），
   * 扩展名 `.cube`。渲染时拼到 outputs 目录、验存在性；缺失只报 warning 并跳过，不拒导出。
   */
  readonly lutFile?: string
}

/** 调色取值上限。 */
export const COLOR_GRADE_RANGES = {
  brightness: { min: -1, max: 1 },
  contrast: { min: 0, max: 2 },
  saturation: { min: 0, max: 3 },
  hue: { min: -180, max: 180 },
} as const

/** 调色的「没动过」取值（等于这些值就不写字段）。 */
export const COLOR_GRADE_DEFAULTS = { brightness: 0, contrast: 1, saturation: 1, hue: 0 } as const

/**
 * 校验自定义 LUT 文件名：只收文件名（不含路径分隔符/`..`/NUL）+ `.cube` 扩展名。
 *
 * 为什么只收文件名：渲染器会把它拼到 outputs 目录下。允许路径分隔符就等于给了
 * 一个「导出时读任意本机文件」的口子，与 sidecar 后缀同一类安全边界。
 */
export function normalizeLutFile(raw: unknown, clipId: string): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined
  if (typeof raw !== 'string') throw new Error(`clip ${clipId} color.lutFile must be a string`)
  if (/[\\/\0]/.test(raw) || raw === '..' || raw.includes('..')) {
    throw new Error(`clip ${clipId} color.lutFile must be a file name inside outputs, not a path`)
  }
  if (!/\.cube$/iu.test(raw)) throw new Error(`clip ${clipId} color.lutFile must end with .cube`)
  return raw
}

/**
 * LUT 文件名 → ffmpeg `lut3d` 滤镜（路径用单引号包好，由调用方拼到绝对路径）。
 * 返回空数组表示没有 LUT。
 */
export function lut3dFilter(lutAbsolutePath: string | undefined): string[] {
  return lutAbsolutePath === undefined ? [] : [`lut3d=file='${lutAbsolutePath.replace(/'/gu, "\\'")}'`]
}

/**
 * 校验并归一化调色参数；全部为缺省值时返回 `undefined`（不写进文档，旧时间轴字节不变）。
 * @param raw - 原始取值。
 * @param clipId - 出错定位用。
 * @returns 归一化调色或 `undefined`。
 * @throws {Error} 结构/取值不合法时。
 */
export function normalizeColorGrade(raw: unknown, clipId: string): ClipColorGrade | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object') throw new Error(`clip ${clipId} color must be an object`)
  const value = raw as Record<string, unknown>
  const normalized: { preset?: ColorPreset; brightness?: number; contrast?: number; saturation?: number; hue?: number; lutFile?: string } = {}
  const lutFile = normalizeLutFile(value.lutFile, clipId)
  if (lutFile !== undefined) normalized.lutFile = lutFile
  if (value.preset !== undefined) {
    if (typeof value.preset !== 'string' || !COLOR_PRESETS.includes(value.preset as ColorPreset)) {
      throw new Error(`clip ${clipId} color.preset must be one of ${COLOR_PRESETS.join('/')}`)
    }
    if (value.preset !== 'none') normalized.preset = value.preset as ColorPreset
  }
  for (const key of ['brightness', 'contrast', 'saturation', 'hue'] as const) {
    const candidate = value[key]
    if (candidate === undefined) continue
    const range = COLOR_GRADE_RANGES[key]
    if (typeof candidate !== 'number' || !Number.isFinite(candidate)) {
      throw new Error(`clip ${clipId} color.${key} must be a number`)
    }
    if (candidate < range.min || candidate > range.max) {
      throw new Error(`clip ${clipId} color.${key} must be between ${range.min} and ${range.max}`)
    }
    // 恒等值（亮度 0 / 对比 1 / 饱和 1 / 色相 0）不写进文档：否则「没调过色」也会多一个字段
    if (candidate === COLOR_GRADE_DEFAULTS[key]) continue
    normalized[key] = Math.round(candidate * 1000) / 1000
  }
  return Object.keys(normalized).length === 0 ? undefined : normalized
}

/**
 * 调色参数 → ffmpeg 滤镜串（不含首尾逗号）。
 *
 * 预设是「固定参数组合」而非 3D LUT 文件：仓库里不带 .cube 资源，用 `colorbalance`
 * 做冷暖分离、`eq` 做对比/饱和、`curves` 做胶片肩部，效果可复现且不依赖外部文件。
 * @param grade - 归一化后的调色。
 * @returns 滤镜数组（可直接 `,` 拼接）。
 */
export function colorGradeFilters(grade: ClipColorGrade | undefined): string[] {
  if (grade === undefined) return []
  const filters: string[] = []
  switch (grade.preset) {
    case 'warm':
      filters.push('colorbalance=rs=0.06:bs=-0.06:rm=0.05:bm=-0.05:rh=0.03:bh=-0.03')
      break
    case 'cool':
      filters.push('colorbalance=rs=-0.06:bs=0.06:rm=-0.05:bm=0.05:rh=-0.03:bh=0.03')
      break
    case 'mono':
      filters.push('hue=s=0', 'eq=contrast=1.08:brightness=0.01')
      break
    case 'vivid':
      filters.push('eq=saturation=1.35:contrast=1.08')
      break
    case 'film':
      filters.push('curves=preset=medium_contrast', 'colorbalance=rs=-0.04:bs=0.05:rh=0.05:bh=-0.04')
      break
    default:
      break
  }
  const eq: string[] = []
  if (grade.brightness !== undefined && grade.brightness !== 0) eq.push(`brightness=${num(grade.brightness)}`)
  if (grade.contrast !== undefined && grade.contrast !== 1) eq.push(`contrast=${num(grade.contrast)}`)
  if (grade.saturation !== undefined && grade.saturation !== 1) eq.push(`saturation=${num(grade.saturation)}`)
  if (eq.length > 0) filters.push(`eq=${eq.join(':')}`)
  if (grade.hue !== undefined && grade.hue !== 0) filters.push(`hue=h=${num(grade.hue)}`)
  return filters
}

/* -------------------------------------------------------------- 字体族 */

/** 允许的字幕字体文件扩展名（drawtext 的 fontfile 只认这些真实字体文件）。 */
export const SUBTITLE_FONT_EXTENSIONS: readonly string[] = ['.ttf', '.otf', '.ttc']

/**
 * 校验自定义字体路径：本机绝对路径 + 字体扩展名 + 不含 NUL。
 *
 * 只做**形状**校验，不检查文件是否存在——那是渲染器的事（缺失要退回内置字体并给 warnings，
 * 而不是在保存时间轴时就拒收，否则用户还没把字体拷过来就没法编辑）。
 * Windows 路径（`C:\...`）与 POSIX 路径（`/...`）都收，UNC 也收。
 */
export function normalizeFontFile(raw: unknown, clipId: string): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined
  if (typeof raw !== 'string') throw new Error(`subtitle clip ${clipId} fontFile must be a string`)
  if (raw.includes('\0')) throw new Error(`subtitle clip ${clipId} fontFile contains NUL`)
  const isAbsolute = /^(?:[A-Za-z]:[\\/]|\/|\\\\)/u.test(raw)
  if (!isAbsolute) throw new Error(`subtitle clip ${clipId} fontFile must be an absolute path`)
  const ext = raw.slice(Math.max(raw.lastIndexOf('.'), raw.lastIndexOf('\\'), raw.lastIndexOf('/'))).toLowerCase()
  if (!SUBTITLE_FONT_EXTENSIONS.includes(ext)) {
    throw new Error(`subtitle clip ${clipId} fontFile must end with ${SUBTITLE_FONT_EXTENSIONS.join('/')}`)
  }
  return raw
}

/* -------------------------------------------------------------- 字幕预设 */

/** 字幕预设 id。 */
export type SubtitlePresetId = 'plain' | 'outline' | 'box' | 'flower' | 'vertical'

/** 一套字幕预设（点一下就整组套用，避免用户逐项调）。 */
export interface SubtitlePreset {
  readonly id: SubtitlePresetId
  readonly style: SubtitleStyle
  /**
   * 版式（字号 / 位置）：只有**版式模板**才带，套用时覆盖片段自己的字号与位置。
   * 普通样式预设不写它，「套用不改版式」的承诺对它们仍然成立。
   */
  readonly layout?: {
    readonly fontSize?: number
    readonly position?: SubtitleStyle['position']
  }
}

/**
 * 五套字幕预设：纯白 / 描边 / 底色块 / 花字 / 竖屏安全区。
 *
 * 样式预设只覆盖**样式字段**，字号与位置沿用片段已有的值（套预设不该把用户排好的版式打乱）。
 * 花字（`flower`）走「高饱和字色 + 粗深色描边」；竖屏安全区（`vertical`）是唯一的版式模板：
 * 字号 48 + `bottom-safe`（导出时字幕落在画面 78% 处，给平台底部 UI 留出遮挡区）。
 */
export const SUBTITLE_PRESETS: readonly SubtitlePreset[] = [
  { id: 'plain', style: { color: '#ffffff' } },
  { id: 'outline', style: { color: '#ffffff', outlineColor: '#000000', outlineWidth: 4 } },
  { id: 'box', style: { color: '#ffffff', backgroundColor: '#000000', backgroundOpacity: 0.6, boxPadding: 8 } },
  { id: 'flower', style: { color: '#ffe14d', outlineColor: '#2b1400', outlineWidth: 8 } },
  {
    id: 'vertical',
    style: { color: '#ffffff', outlineColor: '#000000', outlineWidth: 6 },
    layout: { fontSize: 48, position: 'bottom-safe' },
  },
]

/**
 * 把预设套到现有样式上：去掉预设不带的字段（否则描边套回纯白会残留黑边）。
 *
 * 字号 / 位置 / 字体默认沿用片段已有的值；带 `layout` 的版式模板（竖屏安全区）
 * 会覆盖字号与位置——这是它和其它预设唯一的差别。
 * @param current - 现有样式。
 * @param presetId - 预设 id。
 * @returns 新样式。
 */
export function applySubtitlePreset(current: SubtitleStyle | undefined, presetId: SubtitlePresetId): SubtitleStyle {
  const preset = SUBTITLE_PRESETS.find(item => item.id === presetId)
  const base: SubtitleStyle = {
    ...current?.fontSize === undefined ? {} : { fontSize: current.fontSize },
    ...current?.position === undefined ? {} : { position: current.position },
    // 字体是独立于预设的选择（换描边/底色不该把用户选的字体清掉）
    ...current?.fontFile === undefined ? {} : { fontFile: current.fontFile },
  }
  return { ...base, ...preset?.layout, ...preset?.style }
}

/**
 * 反查一套样式当前属于哪套预设。
 *
 * 先逐套精确比对（`applySubtitlePreset` 的产物与当前样式逐键相同即算命中），花字与描边
 * 都带描边宽度、只靠「有没有描边」分不开；都没命中时回落到旧启发式——有描边宽度即描边，
 * 其次有底色即色块，否则纯白。这是**启发式**（用户可能只手动设了描边色），结论只用于
 * 展示与批量套用，不影响导出。
 */
export function subtitlePresetOf(style: SubtitleStyle | undefined): SubtitlePresetId {
  if (style !== undefined) {
    for (const preset of SUBTITLE_PRESETS) {
      if (sameSubtitleStyle(style, applySubtitlePreset(style, preset.id))) return preset.id
    }
  }
  if (style?.outlineWidth !== undefined) return 'outline'
  return style?.backgroundColor === undefined ? 'plain' : 'box'
}

/** 批量套用结果：新片段数组（无改动时原样返回入参）+ 真正改动的条数。 */
export interface SubtitlePresetBatch<C> {
  readonly clips: readonly C[]
  readonly changed: number
}

/** 两套样式是否等价（逐键比较；缺键与 `undefined` 都算「没设」，避免误报改动）。 */
function sameSubtitleStyle(left: SubtitleStyle | undefined, right: SubtitleStyle): boolean {
  const keys = new Set([...Object.keys(left ?? {}), ...Object.keys(right)])
  for (const key of keys) {
    const before = (left as Record<string, unknown> | undefined)?.[key]
    const after = (right as Record<string, unknown>)[key]
    if (before !== after) return false
  }
  return true
}

/**
 * 把一套字幕预设一次套到多条字幕片段上（一集几十条字幕，逐条点预设是真实的手工成本）。
 *
 * 口径与单条 {@link applySubtitlePreset} **完全一致**：只覆盖样式字段，字号 / 位置 / 字体
 * 沿用每条自己的值——批量套用不会把用户逐条排好的位置与字号抹平，这是它和「把这条的样式
 * 复制给全部」的关键差别（后者会把位置一起刷平）。唯一例外是带 `layout` 的版式模板
 * （竖屏安全区）：它会按模板统一字号与位置。
 *
 * 已经是该样式的片段原样返回（同一个对象引用），`changed` 只数真正改了的条数；
 * `changed === 0` 时连数组都原样返回，界面据此如实说「本来就是这套，无需套用」。
 *
 * @param clips - 目标片段（只读，不改入参）。
 * @param presetId - 预设 id。
 * @returns 新片段数组与改动条数。
 */
export function applySubtitlePresetToClips<C extends { readonly style?: SubtitleStyle }>(
  clips: readonly C[], presetId: SubtitlePresetId,
): SubtitlePresetBatch<C> {
  let changed = 0
  const next = clips.map(clip => {
    const style = applySubtitlePreset(clip.style, presetId)
    if (sameSubtitleStyle(clip.style, style)) return clip
    changed += 1
    // 泛型展开只换 style 一个字段，其余键（id/时间/文本）原样带过去。
    return { ...clip, style } as C
  })
  return { clips: changed === 0 ? clips : next, changed }
}
