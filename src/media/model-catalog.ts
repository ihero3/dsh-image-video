/**
 * 模型能力卡（`B-6`）：把"选哪个模型"从猜测变成可查的事实。
 *
 * 竞品用一篇营销页介绍模型；我们要的是**决策所需的最小信息**：擅长什么、支持哪些玩法
 * （首尾帧/参考图/参考视频）、时长与分辨率上限、成本档位、提示词怎么写。
 *
 * 硬约束（与代码事实保持一致，见 `runtime-defaults.ts`）：
 * - `REFERENCE_VIDEO_CAPABLE_MODELS = ['happywan','wan3.0-video']` —— 支持参考视频/编辑/续写；
 * - `MULTI_FRAME_CAPABLE_MODELS = ['happywan','MiniMax-H3','MiniMax-H3-Highspeed','minimax-h3','wan3.0-video']` —— 多关键帧/参考素材；
 * - `VIDEO_DURATION_UNSUPPORTED` 里的模型**不能**自定义时长（传了会被上游拒绝）；
 * - 能力卡只描述"我们实际接入并验证过"的模型，不写没验证过的猜测（`verified` 字段）；
 *   HappyWan 的能力来自阿里云官方 API 文档，当前网关目录里可探测到。
 *
 * 能力卡只从**宿主端点**下发（`models/catalog`），不进客户端 bundle：
 * 客户端产物里出现服务商/模型名会被 `client-no-hardcoding` 判为部署事实泄漏。
 *
 * @module dsh-image-video/media/model-catalog
 */
import {
  MULTI_FRAME_CAPABLE_MODELS, REFERENCE_VIDEO_CAPABLE_MODELS, VIDEO_DURATION_UNSUPPORTED,
} from '../runtime-defaults.ts'

/** 卡片描述的一个能力项：支持/不支持 + 人话说明。 */
export interface CapabilityFlag {
  readonly supported: boolean
  readonly note?: string
}

/** 一张模型能力卡。 */
export interface ModelCapabilityCard {
  /** 模型 id（调用 `model` 参数时用它）。 */
  readonly id: string
  /** 展示名。 */
  readonly name: string
  /** 厂商家族（用于归组展示）。 */
  readonly family: string
  /** 能用于哪些生成类型。 */
  readonly kinds: ReadonlyArray<'image' | 'video'>
  /** 一句话擅长。 */
  readonly strength: string
  /** 成本档位（低/中/高，用于粗排）。 */
  readonly costTier: 'low' | 'medium' | 'high'
  /** 视频类：时长能力。图片类无此字段。 */
  readonly duration?: {
    readonly minSec: number
    readonly maxSec: number
    /** true = 支持自定义时长；false = 上游按内置档位出片。 */
    readonly customizable: boolean
    readonly note?: string
  }
  /** 支持的宽高比。 */
  readonly aspectRatios: readonly string[]
  /** 视频类：分辨率档位。 */
  readonly resolutions?: readonly string[]
  /** 按分辨率列的价格（元/秒），用于能力卡展示；没有就不显示价格表。 */
  readonly resolutionPricing?: readonly {
    readonly resolution: string
    /** 输出视频 元/秒。 */
    readonly outputPerSec: number
    /** 输入视频 元/秒。 */
    readonly inputPerSec: number
  }[]
  /** 玩法支持矩阵。 */
  readonly features: {
    /** 首帧驱动（图生视频）。 */
    readonly imageToVideo: boolean
    /** 首尾帧。 */
    readonly firstLastFrame: CapabilityFlag
    /** 多关键帧（按时间点排参考图）。 */
    readonly multiFrame: CapabilityFlag
    /** 参考视频（编辑 / 续写）。 */
    readonly referenceVideo: CapabilityFlag
    /** 音频/对口型。 */
    readonly audio: CapabilityFlag
  }
  /** 提示词建议（来自实测与官方文档的经验）。 */
  readonly promptTips: readonly string[]
  /** 事实来源：`verified` = 我们实测过；`catalog` = 以服务商目录为准，未逐项实测。 */
  readonly verified: boolean
  /** true = 服务商目录自动补出的卡：只保证 id 存在，能力矩阵尚未登记。 */
  readonly unregistered?: boolean
}

/** 服务商 `/models` 返回的模型类型（目录本身不返回类型，这里按已知卡与命名规则推断）。 */
export type ProviderModelKind = 'image' | 'video' | 'text' | 'audio' | 'other'

/** 服务商目录里的一个模型（模型详情原样展示用）。 */
export interface ProviderModelView {
  readonly id: string
  readonly name: string
  readonly kind: ProviderModelKind
}

/** 视频通用宽高比（与 `VIDEO_ASPECT_RATIOS` 一致）。 */
const VIDEO_RATIOS = ['16:9', '9:16', '1:1'] as const
/** 图片常用比例。 */
const IMAGE_RATIOS = ['1:1', '3:4', '4:3', '16:9', '9:16'] as const

/** 生成能力卡（顺序即推荐展示顺序：先默认/通用，再专项）。 */
export const MODEL_CARDS: readonly ModelCapabilityCard[] = [
  {
    id: 'qwen-image-3.0',
    name: 'Qwen Image 3.0',
    family: 'qwen',
    kinds: ['image'],
    strength: '通用文生图/图生图，中文提示词友好，出图稳定',
    costTier: 'low',
    aspectRatios: IMAGE_RATIOS,
    features: {
      imageToVideo: false,
      firstLastFrame: { supported: false },
      multiFrame: { supported: false, note: '图片模型不谈多关键帧' },
      referenceVideo: { supported: false },
      audio: { supported: false },
    },
    promptTips: [
      '主体 + 环境 + 光线 + 风格四段式最容易出好图',
      '融合生图时先用「姿态/镜头」预设，再补一句动作描述',
      '多参考图（≥2 张）会按序作为底图/风格参考，首图权重最高',
    ],
    verified: true,
  },
  {
    id: 'minimax-image-01',
    name: 'MiniMax Image 01',
    family: 'minimax',
    kinds: ['image'],
    strength: '通用文生图/图生图；画面干净、构图稳，写实与产品图表现好',
    costTier: 'low',
    aspectRatios: IMAGE_RATIOS,
    features: {
      imageToVideo: false,
      firstLastFrame: { supported: false },
      multiFrame: { supported: false, note: '图片模型不谈多关键帧' },
      referenceVideo: { supported: false },
      audio: { supported: false },
    },
    promptTips: [
      '主体 + 材质 + 光线写清楚，比堆形容词有效',
      '要风格化就点名「摄影 / 插画 / 3D」，否则由模型自由发挥',
      '尺寸选接近目标比例的档位，减少后续裁切',
    ],
    verified: true,
  },
  {
    id: 'minimax-h3',
    name: 'MiniMax H3',
    family: 'minimax',
    kinds: ['video'],
    strength: '图生视频默认模型，支持首尾帧与多关键帧，动作自然',
    costTier: 'medium',
    duration: { minSec: 1, maxSec: 30, customizable: true },
    aspectRatios: VIDEO_RATIOS,
    resolutions: ['768P', '2K'],
    resolutionPricing: [
      { resolution: '768P', outputPerSec: 0.50, inputPerSec: 0.50 },
      { resolution: '2K', outputPerSec: 0.80, inputPerSec: 0.80 },
    ],
    features: {
      imageToVideo: true,
      firstLastFrame: { supported: true },
      multiFrame: { supported: true, note: '按 position 传 0s/1s… 的关键帧序列' },
      referenceVideo: { supported: false, note: '参考视频/续写请用 HappyWan 或 wan3.0-video' },
      audio: { supported: true, note: '部分版本支持有声；以服务商能力为准' },
    },
    promptTips: [
      '写"镜头怎么动 + 主体做什么"，不要只写画面内容',
      '首帧已经决定构图，提示词里别再描述构图',
      '时长 >10s 时建议拆成两个镜头再拼',
    ],
    verified: true,
  },
  {
    id: 'MiniMax-H3-Highspeed',
    name: 'MiniMax-H3-Highspeed',
    family: 'minimax',
    kinds: ['video'],
    strength: '兼顾质量与速度，适合日常内容创作',
    costTier: 'medium',
    duration: { minSec: 1, maxSec: 30, customizable: true },
    aspectRatios: VIDEO_RATIOS,
    resolutions: ['480P', '768P'],
    resolutionPricing: [
      { resolution: '480P', outputPerSec: 0.26, inputPerSec: 0.26 },
      { resolution: '768P', outputPerSec: 0.40, inputPerSec: 0.40 },
    ],
    features: {
      imageToVideo: true,
      firstLastFrame: { supported: true },
      multiFrame: { supported: true, note: '按 position 传 0s/1s… 的关键帧序列' },
      referenceVideo: { supported: false, note: '参考视频/续写请用 HappyWan 或 wan3.0-video' },
      audio: { supported: true, note: '部分版本支持有声；以服务商能力为准' },
    },
    promptTips: [
      '写"镜头怎么动 + 主体做什么"，不要只写画面内容',
      '首帧已经决定构图，提示词里别再描述构图',
      '时长 >10s 时建议拆成两个镜头再拼',
    ],
    verified: true,
  },
  {
    id: 'wan3.0-video',
    name: 'Wan 3.0 Video',
    family: 'wan',
    kinds: ['video'],
    strength: 'All-in-One：既能参考图/多关键帧，也能参考视频做「编辑」与「续写」',
    costTier: 'high',
    duration: { minSec: 1, maxSec: 30, customizable: true },
    aspectRatios: [...VIDEO_RATIOS, 'adaptive'],
    resolutions: ['480P', '720P', '1080P'],
    resolutionPricing: [
      { resolution: '480P', outputPerSec: 0.30, inputPerSec: 0.30 },
      { resolution: '720P', outputPerSec: 0.60, inputPerSec: 0.60 },
      { resolution: '1080P', outputPerSec: 1.20, inputPerSec: 1.20 },
    ],
    features: {
      imageToVideo: true,
      firstLastFrame: { supported: true },
      multiFrame: { supported: true },
      referenceVideo: { supported: true, note: '编辑（改内容）与续写（往后接）都走它' },
      audio: { supported: false },
    },
    promptTips: [
      '编辑：明确说"替换/改成/去掉"什么，保留原片动作由模型负责',
      '续写：用 continuation=true，提示词只写"接下来发生什么"',
      '参考视频越长越贵，先把要改的片段剪出来再传',
    ],
    verified: true,
  },
  {
    id: 'happywan',
    name: 'HappyWan',
    family: 'happywan',
    kinds: ['video'],
    strength: '全能视频：文生 / 首尾帧 / 参考图·视频·音频，支持视频编辑与延长；单次 30 秒（官方 45 秒），可输出对白、配乐与音效',
    costTier: 'high',
    duration: { minSec: 2, maxSec: 30, customizable: true, note: '官方支持 2–45 秒；插件当前单次上限 30 秒' },
    aspectRatios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive'],
    resolutions: ['480P', '720P', '1080P'],
    resolutionPricing: [
      { resolution: '480P', outputPerSec: 0.30, inputPerSec: 0.30 },
      { resolution: '720P', outputPerSec: 0.60, inputPerSec: 0.60 },
      { resolution: '1080P', outputPerSec: 1.20, inputPerSec: 1.20 },
    ],
    features: {
      imageToVideo: true,
      firstLastFrame: { supported: true },
      multiFrame: { supported: true, note: '参考图可多张；按时间点排关键帧时以网关路由为准' },
      referenceVideo: { supported: true, note: '视频编辑/延长：media 传 reference_video + 编辑意图' },
      audio: { supported: true, note: '默认输出有声视频（对白/配乐/音效）' },
    },
    promptTips: [
      '全能参考：用「图1 / 视频1 / 音频1」指代素材，按编号写清每份素材的用途',
      '编辑：明确说「替换/改成/去掉」什么，保留原片动作交给模型；续写用 continuation=true',
      '首帧/尾帧与参考素材（reference_*）互斥，不能在同一请求里混用',
      '官方支持最长 45 秒；当前插件单次上限 30 秒，超长请先分段再拼',
    ],
    verified: true,
  },
  {
    id: 'wan2.2-t2v-plus',
    name: 'Wan 2.2 T2V Plus',
    family: 'wan',
    kinds: ['video'],
    strength: '纯文生视频，画风扎实',
    costTier: 'low',
    duration: { minSec: 1, maxSec: 30, customizable: false, note: '上游按内置档位出片：传 duration 会被拒绝（工具会自动丢弃）' },
    aspectRatios: VIDEO_RATIOS,
    resolutions: ['480P', '768P', '2K'],
    features: {
      imageToVideo: false,
      firstLastFrame: { supported: false },
      multiFrame: { supported: false },
      referenceVideo: { supported: false },
      audio: { supported: false },
    },
    promptTips: ['不支持图生视频：别传 image/media', '时长交给上游档位，不要纠结秒数'],
    verified: true,
  },
  {
    id: 'wan2.7-t2v',
    name: 'Wan 2.7 T2V',
    family: 'wan',
    kinds: ['video'],
    strength: '纯文生视频，提示词遵循度高',
    costTier: 'medium',
    duration: { minSec: 1, maxSec: 30, customizable: false, note: '上游按内置档位出片（工具会自动丢弃 duration）' },
    aspectRatios: VIDEO_RATIOS,
    resolutions: ['480P', '768P', '2K'],
    features: {
      imageToVideo: false,
      firstLastFrame: { supported: false },
      multiFrame: { supported: false },
      referenceVideo: { supported: false },
      audio: { supported: false },
    },
    promptTips: ['不支持图生视频', '把"运镜 + 主体动作 + 光线"写清楚，胜过多写形容词'],
    verified: true,
  },
] as const

/**
 * 取能力卡。
 * @param kind - 可选：只取图片或视频能力卡。
 * @returns 能力卡列表（`verified` 的排在前面）。
 */
export function modelCards(kind?: 'image' | 'video'): readonly ModelCapabilityCard[] {
  const cards = kind === undefined ? MODEL_CARDS : MODEL_CARDS.filter(card => card.kinds.includes(kind))
  return [...cards].sort((left, right) => Number(right.verified) - Number(left.verified))
}

/** 归一化模型 id：大小写与分隔符差异不视为不同模型（与服务商目录探测同口径）。 */
function compactModelId(id: string): string {
  return id.trim().toLowerCase().replace(/[^a-z0-9]+/gu, '')
}

/** 已登记卡片按归一化 id 查表；用于给目录里的已知模型补能力信息。 */
const CARD_BY_COMPACT_ID = new Map(MODEL_CARDS.map(card => [compactModelId(card.id), card]))

/** 明确知道类型、但尚未登记成完整能力卡的模型。 */
const PROVIDER_KIND_BY_ID: Readonly<Record<string, ProviderModelKind>> = {
  happywan: 'video',
  'happywan-prime': 'video',
  'image-01': 'image',
}

const AUDIO_MODEL_PATTERN = /(?:^|[-_.])(?:audio|tts|speech|voice|asr|whisper|sensevoice|transcri(?:be|ption))(?=$|[-_.\d])/i
const IMAGE_MODEL_PATTERN = /(?:^|[-_.])(?:image|img|t2i|i2i|seedream|seededit|dall-?e|flux|imagen|kolors|sdxl)(?=$|[-_.\d])/i
const VIDEO_MODEL_PATTERN = /(?:^|[-_.])(?:video|t2v|i2v|v2v|seedance|hailuo|sora|veo|kling|runway|happywan|minimax[-_]h\d)(?=$|[-_.\d])/i
const TEXT_MODEL_PATTERN = /(?:^|[-_.])(?:gpt|chatgpt|claude|deepseek|gemini|llama|mistral|glm|kimi|qwen|moonshot|doubao|ernie|hunyuan|minimax[-_]m\d|o\d)(?=$|[-_.\d])/i

/**
 * 推断服务商目录里某个模型的类型。`/models` 只给 id（没有 modality），
 * 所以顺序是：已登记能力卡 → 明确 id → 音频 → 图片 → 视频 → 文本 → 其他。
 * 宁可落到“其他”，也不把文本模型误当生成模型塞进下拉。
 */
export function providerModelKind(id: string): ProviderModelKind {
  const lower = id.trim().toLowerCase()
  if (lower === '') return 'other'
  const known = CARD_BY_COMPACT_ID.get(compactModelId(lower))
  if (known !== undefined) return known.kinds.includes('image') ? 'image' : 'video'
  const exact = PROVIDER_KIND_BY_ID[lower]
  if (exact !== undefined) return exact
  if (AUDIO_MODEL_PATTERN.test(lower)) return 'audio'
  if (IMAGE_MODEL_PATTERN.test(lower)) return 'image'
  if (VIDEO_MODEL_PATTERN.test(lower)) return 'video'
  if (TEXT_MODEL_PATTERN.test(lower)) return 'text'
  return 'other'
}

/** 从目录 id 自动补一张“已列出但能力未登记”的卡；只有 id 与类型是确定的。 */
function unregisteredCard(id: string, kind: 'image' | 'video'): ModelCapabilityCard {
  return {
    id,
    name: id,
    family: 'provider',
    kinds: [kind],
    strength: '',
    costTier: 'medium',
    aspectRatios: [],
    features: {
      imageToVideo: false,
      firstLastFrame: { supported: false, note: '能力未登记' },
      multiFrame: { supported: false, note: '能力未登记' },
      referenceVideo: { supported: false, note: '能力未登记' },
      audio: { supported: false, note: '能力未登记' },
    },
    promptTips: [],
    verified: false,
    unregistered: true,
  }
}

/**
 * 能力卡跟着服务商目录走：探测成功时只返回目录里有的图片/视频模型，
 * 目录里新增、尚未登记能力的模型自动补一张最小卡（`unregistered`）。
 * 探测失败时退回静态清单，避免整页空白——此时卡片会被标为“无法校验”。
 */
export function cardsForProviderCatalog(
  probe: { readonly ok: boolean; readonly ids: readonly string[] },
): readonly ModelCapabilityCard[] {
  if (!probe.ok) return modelCards()
  const seen = new Set<string>()
  const cards: ModelCapabilityCard[] = []
  for (const id of probe.ids) {
    const key = compactModelId(id)
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    const known = CARD_BY_COMPACT_ID.get(key)
    if (known !== undefined) {
      // 用服务商返回的原始 id（大小写/连接符原样保留），调用时才能对上目录。
      cards.push(known.id === id ? known : { ...known, id })
      continue
    }
    const kind = providerModelKind(id)
    if (kind === 'image' || kind === 'video') cards.push(unregisteredCard(id, kind))
  }
  return cards
}

/** 服务商目录原样列表（含文本/语音/其他），供模型详情展示“目录里到底有什么”。 */
export function providerModelsFromIds(ids: readonly string[]): readonly ProviderModelView[] {
  const seen = new Set<string>()
  const models: ProviderModelView[] = []
  for (const id of ids) {
    const key = compactModelId(id)
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    const known = CARD_BY_COMPACT_ID.get(key)
    models.push({ id, name: known?.name ?? id, kind: providerModelKind(id) })
  }
  return models
}

/**
 * 文本模型选择器的目录过滤：生图 / 生视频模型不能混进「剧本模型」「分段模型」等下拉。
 *
 * 判定顺序：能力卡里登记过的生成模型 → 聚合器别名 → 明显的生成任务标记（t2i / i2v / video…）
 * → 只做生成任务的模型家族。没有明确生成标记的模型一律保留，避免误伤新接入的文本模型。
 */
export interface TextModelCatalogEntry {
  readonly id: string
  /** 所属服务商路由键（只用于展示分组，不再按服务商整组排除）。 */
  readonly provider?: string
  readonly inputModalities?: readonly ('text' | 'image')[]
}

const MEDIA_MODEL_IDS = new Set([
  ...MODEL_CARDS.map(card => card.id.toLowerCase()),
  // MiniMax 官方原生图片模型名，和能力卡里的聚合器别名不同
  'image-01',
])
const MEDIA_MODEL_ID_PATTERN = /(?:^|[-_])(?:image|img|t2i|i2i|t2v|i2v|v2v|video)(?:[-_]|$)/i
const MEDIA_ONLY_FAMILY_PATTERN = /(?:^|[-_])(?:seedream|seedance|hailuo)(?:[-_]|$)/i
/**
 * 文本模型目录过滤：按**模型本身**区分，不按服务商整组排除。
 *
 * 用户要求把上游绑定账号下的所有文本模型都列出来——生成服务商网关里也会挂
 * `deepseek-flash` / `deepseek-v4-pro` 这类可用的文本模型，不能因为服务商名字
 * 叫 threevideo 就把它们一起藏掉。
 *
 * 判定顺序（任一命中即排除）：
 * 1. 能力卡登记过的生成模型、MiniMax 原生图片名；
 * 2. id 上的生成任务标记（t2i / i2v / video…）与纯生成家族（seedream / seedance / hailuo）；
 * 3. 显式模态声明里不含 text 的条目。
 *
 * 没有明确生成标记的模型一律保留，避免误伤新接入的文本模型。
 */
export function isTextModelEntry(entry: TextModelCatalogEntry): boolean {
  const id = entry.id.trim().toLowerCase()
  if (id === '') return false
  if (MEDIA_MODEL_IDS.has(id)) return false
  if (MEDIA_MODEL_ID_PATTERN.test(id) || MEDIA_ONLY_FAMILY_PATTERN.test(id)) return false
  // 模态是显式声明时，至少要接受文本输入才配叫文本模型；缺省目录不据此猜测。
  const modalities = entry.inputModalities
  if (modalities !== undefined && modalities.length > 0 && !modalities.includes('text')) return false
  return true
}

/** 自检：能力卡与运行时能力常量必须一致（改一边忘另一边 = 卡片骗人）。 */
export function catalogConsistencyIssues(): readonly string[] {
  const issues: string[] = []
  for (const card of MODEL_CARDS) {
    if (!card.kinds.includes('video')) continue
    const supportsRefVideo = REFERENCE_VIDEO_CAPABLE_MODELS.some(model => model.toLowerCase() === card.id.toLowerCase())
    if (card.features.referenceVideo.supported !== supportsRefVideo) {
      issues.push(`${card.id}: referenceVideo 能力与 REFERENCE_VIDEO_CAPABLE_MODELS 不一致`)
    }
    const supportsMulti = MULTI_FRAME_CAPABLE_MODELS.some(model => model.toLowerCase() === card.id.toLowerCase())
    if (card.features.multiFrame.supported !== supportsMulti) {
      issues.push(`${card.id}: multiFrame 能力与 MULTI_FRAME_CAPABLE_MODELS 不一致`)
    }
    const durationLocked = [...VIDEO_DURATION_UNSUPPORTED].some(model => model.toLowerCase() === card.id.toLowerCase())
    if (card.duration !== undefined && card.duration.customizable === durationLocked) {
      issues.push(`${card.id}: 自定义时长能力与 VIDEO_DURATION_UNSUPPORTED 不一致`)
    }
  }
  return issues
}
