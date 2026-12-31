/**
 * 模型能力卡（`B-6`）：把"选哪个模型"从猜测变成可查的事实。
 *
 * 竞品用一篇营销页介绍模型；我们要的是**决策所需的最小信息**：擅长什么、支持哪些玩法
 * （首尾帧/参考图/参考视频）、时长与分辨率上限、成本档位、提示词怎么写。
 *
 * 硬约束（与代码事实保持一致，见 `runtime-defaults.ts`）：
 * - `REFERENCE_VIDEO_CAPABLE_MODELS = ['seedance-2.0-mini','happywan','wan3-video']` —— 参考视频/编辑/续写（首项是系统默认视频模型）；
 * - `MULTI_FRAME_CAPABLE_MODELS = ['seedance-2.0-mini','happywan','MiniMax-H3','MiniMax-H3-Highspeed','minimax-h3','wan3-video','seedance-2.0','seedance-2.0-fast','seedance-2.5','seedance-2.5-flash']` —— 多关键帧/参考素材；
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
  /**
   * 展示名。**恒等于服务商 `/models` 返回的 id**（2026-12-28 用户要求）：
   * 界面不再给模型起「Wan 3.0 Video」「HappyWan」这类二次命名，避免用户对着
   * 漂亮名字找不到该填哪个 id。改 id 时 name 必须一起改，有测试守这条。
   */
  readonly name: string
  /** 厂商家族（用于归组展示）。 */
  readonly family: string
  /** 能用于哪些生成类型。 */
  readonly kinds: ReadonlyArray<'image' | 'video' | 'audio'>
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
  /** 视频类：计费系数（用于把官方定价换算成本项目实际扣费）；未登记时不显示值。 */
  readonly coefficient?: string
  /** 官方定价页链接（能力卡「和官方定价一致：」后渲染成可点击链接）；未登记时不显示链接。 */
  readonly officialPricingUrl?: string
  /** 按分辨率列的价格（元/秒），用于能力卡展示；没有就不显示价格表。 */
  readonly resolutionPricing?: readonly {
    readonly resolution: string
    /** 输出视频 元/秒。 */
    readonly outputPerSec: number
    /** 输入视频 元/秒。 */
    readonly inputPerSec: number
  }[]
  /** 按「个」计价的视频价格（区分输入是否包含视频），用于能力卡展示；没有就不显示。 */
  readonly clipPricing?: {
    /** 不含视频输入的估算说明（挂在组标题后的括号里）。 */
    readonly noVideoNote?: string
    /** 含视频输入的估算说明（挂在组标题后的括号里）。 */
    readonly withVideoNote?: string
    /** 不含视频输入：按分辨率列单价（元/个）与折合价（元/秒）。 */
    readonly noVideo: readonly {
      readonly resolution: string
      readonly perClip: number
      readonly perSec: number
    }[]
    /** 含视频输入：按分辨率列价格范围（元/个，下限～上限）。 */
    readonly withVideo: readonly {
      readonly resolution: string
      readonly min: number
      readonly max: number
    }[]
  }
  /** 图片类价格（元/张，按场景 × 分辨率），用于能力卡展示；没有就不显示。 */
  readonly imagePricing?: readonly {
    readonly scene: string
    readonly resolution: string
    /** 参考价格 元/张。 */
    readonly price: number
  }[]
  /** 语音类价格（计费项 / 单价 / 单位），用于能力卡展示；没有就不显示。 */
  readonly audioPricing?: readonly {
    readonly item: string
    readonly price: number
    readonly unit: string
  }[]
  /** 玩法支持矩阵。 */
  readonly features: {
    /** 文生视频（纯文字生成，无输入图）；仅视频卡有，图片卡无。 */
    readonly textToVideo?: CapabilityFlag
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
    /** 图片类玩法支持矩阵（仅图片卡用；视频卡无此字段）。 */
    readonly image?: {
      /** 文生图。 */
      readonly textToImage: CapabilityFlag
      /** 图生图（参考图编辑/风格迁移）。 */
      readonly imageToImage: CapabilityFlag
      /** 多图参考（多张参考图/角色一致性）。 */
      readonly multiReference: CapabilityFlag
    }
    /**
     * 视频类「展示用」玩法矩阵（仅视频卡用）。与上面的路由字段分离：
     * 上面 referenceVideo/audio 等字段被 model-fallback 用于选模型，不能为展示好看而改；
     * 这里按用户定义只影响能力卡上标签的绿/灰。缺省时展示回退到上面的路由字段。
     */
    readonly video?: {
      readonly textToVideo: CapabilityFlag
      readonly imageToVideo: CapabilityFlag
      readonly multiReference: CapabilityFlag
      readonly referenceVideo: CapabilityFlag
      readonly audio: CapabilityFlag
      readonly firstLastFrame: CapabilityFlag
    }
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
/** 图片输出分辨率档位（像素尺寸，与 IMAGE_SIZE_OPTIONS 一致），用于能力卡展示。 */
const IMAGE_RESOLUTIONS = ['1024*1024', '1152*864', '1152*1536', '1280*720', '720*1280'] as const

/** Seedance 2.x 视频模型：支持文生/图生视频、多图参考、参考视频、首尾帧、音频。 */
export const SEEDANCE_VIDEO_IDS = [
  'seedance-2.0-mini',
  'seedance-2.0-fast',
  'seedance-2.5',
  'seedance-2.5-flash',
] as const

/** 官方定价页链接：能力卡「和官方定价一致：」后渲染成可点击跳转。 */
const OFFICIAL_PRICING_URL = {
  minimax: 'https://platform.minimax.cn/docs/pricing/overview#models/video',
  seedance: 'https://docs.volcengine.com/docs/ark/model-pricing?lang=zh&_vtm_=a441938.b105878.0_0.0_0.0.597_7722695544317871666',
  happywan: 'https://help.aliyun.com/zh/model-studio/happywan?spm=a2c4g.11186623.0.i2',
  wan3Video: 'https://help.aliyun.com/zh/model-studio/wan3-0-video?spm=a2c4g.11186623.help-menu-2400256.d_1_0_6_3_11.30bf49b5b4E5C1&scm=20140722.H_3049636._.OR_help-T_cn~zh-V_1',
} as const

/** Seedance 2.x 三档估算说明（按用户定价表原文）。 */
const SEEDANCE_NO_VIDEO_NOTE = '以下价格均按 16:9、输出视频时长 5 秒估算。'
const SEEDANCE_WITH_VIDEO_NOTE_2_0 = '以下价格均按 16:9、输入视频时长 2～15 秒、输出视频时长 5 秒估算。价格下限对应输入 2～4 秒，价格上限对应输入 15 秒。'
const SEEDANCE_WITH_VIDEO_NOTE_2_5 = '以下价格均按 16:9、输入视频时长 2～30 秒、输出视频时长 5 秒估算。价格下限对应输入 2～4 秒，价格上限对应输入 30 秒。'

/** Seedance 2.x 按「个」计价（16:9、输出 5 秒估算），分辨率 → 不含视频 / 含视频。 */
const SEEDANCE_CLIP_PRICING: Record<(typeof SEEDANCE_VIDEO_IDS)[number], Omit<NonNullable<ModelCapabilityCard['clipPricing']>, 'noVideoNote' | 'withVideoNote'>> = {
  'seedance-2.0-mini': {
    noVideo: [
      { resolution: '480p', perClip: 1.16, perSec: 0.23 },
      { resolution: '720p', perClip: 2.48, perSec: 0.50 },
    ],
    withVideo: [
      { resolution: '480p', min: 1.27, max: 2.81 },
      { resolution: '720p', min: 2.72, max: 6.05 },
    ],
  },
  'seedance-2.0-fast': {
    noVideo: [
      { resolution: '480p', perClip: 1.86, perSec: 0.37 },
      { resolution: '720p', perClip: 4.00, perSec: 0.80 },
    ],
    withVideo: [
      { resolution: '480p', min: 1.99, max: 4.42 },
      { resolution: '720p', min: 4.28, max: 9.50 },
    ],
  },
  'seedance-2.5': {
    noVideo: [
      { resolution: '480p', perClip: 3.36, perSec: 0.67 },
      { resolution: '720p', perClip: 7.56, perSec: 1.51 },
      { resolution: '1080p', perClip: 18.71, perSec: 3.74 },
      { resolution: '4K', perClip: 30.13, perSec: 6.03 },
    ],
    withVideo: [
      { resolution: '480p', min: 3.63, max: 14.12 },
      { resolution: '720p', min: 8.16, max: 31.75 },
      { resolution: '1080p', min: 20.12, max: 78.25 },
      { resolution: '4K', min: 33.24, max: 129.28 },
    ],
  },
  'seedance-2.5-flash': {
    noVideo: [
      { resolution: '480p', perClip: 2.21, perSec: 0.44 },
      { resolution: '720p', perClip: 4.97, perSec: 0.99 },
    ],
    withVideo: [
      { resolution: '480p', min: 2.42, max: 9.42 },
      { resolution: '720p', min: 5.44, max: 21.17 },
    ],
  },
}

/** 按 id 生成同规格的 Seedance 视频能力卡，价格按「个」口径填入。 */
function seedanceVideoCards(): readonly ModelCapabilityCard[] {
  return SEEDANCE_VIDEO_IDS.map(id => ({
    id,
    name: id,
    family: 'seedance',
    kinds: ['video'] as const,
    strength: 'Seedance 2.x 全能力视频：文生/图生视频、多图参考、参考视频、首尾帧、音频',
    costTier: 'medium' as const,
    // Seedance 2.5 系列 4–30 秒，2.0 系列 4–15 秒
    duration: { minSec: 4, maxSec: id.startsWith('seedance-2.5') ? 30 : 15, customizable: true },
    aspectRatios: [...VIDEO_RATIOS],
    resolutions: SEEDANCE_CLIP_PRICING[id]?.noVideo.map(row => row.resolution),
    officialPricingUrl: OFFICIAL_PRICING_URL.seedance,
    clipPricing: {
      ...SEEDANCE_CLIP_PRICING[id],
      noVideoNote: SEEDANCE_NO_VIDEO_NOTE,
      withVideoNote: id.startsWith('seedance-2.5') ? SEEDANCE_WITH_VIDEO_NOTE_2_5 : SEEDANCE_WITH_VIDEO_NOTE_2_0,
    },
    features: {
      textToVideo: { supported: true },
      imageToVideo: true,
      firstLastFrame: { supported: true },
      multiFrame: { supported: true },
      // 参考视频/续写的路由口径：自动/显式都看 `REFERENCE_VIDEO_CAPABLE_MODELS`
      // （seedance-2.0-mini 系统默认首项，HappyWan / wan3-video 备选）。
      // 其他 Seedance 2.x 仍未列入，待真机证据再动。
      referenceVideo: listedIn(REFERENCE_VIDEO_CAPABLE_MODELS, id)
        ? { supported: true, note: id === 'seedance-2.0-mini' ? '系统默认视频模型，支持参考视频（自动/显式均可用，待真机复验）' : '支持参考视频/续写' }
        : { supported: false, note: '参考视频/续写请用 seedance-2.0-mini、HappyWan 或 wan3-video' },
      audio: { supported: true },
      video: {
        textToVideo: { supported: true },
        imageToVideo: { supported: true },
        multiReference: { supported: true },
        referenceVideo: { supported: true },
        audio: { supported: true },
        firstLastFrame: { supported: true },
      },
    },
    promptTips: [
      '用「图1 / 视频1 / 音频1」指代素材，按编号写清每份素材用途',
      '首尾帧与参考素材（reference_*）互斥，不能在同一请求里混用',
    ],
    verified: true,
  }))
}

/** 生成能力卡（顺序即推荐展示顺序：先默认/通用，再专项）。 */
export const MODEL_CARDS: readonly ModelCapabilityCard[] = [
  ...seedanceVideoCards(),
  {
    id: 'qwen-image-3.0',
    name: 'qwen-image-3.0',
    family: 'qwen',
    kinds: ['image'],
    strength: '通用文生图/图生图，中文提示词友好，出图稳定',
    costTier: 'low',
    aspectRatios: IMAGE_RATIOS,
    resolutions: IMAGE_RESOLUTIONS,
    imagePricing: [
      { scene: '图片输入', resolution: '1K', price: 0.02 },
      { scene: '图片输入', resolution: '2K', price: 0.02 },
      { scene: '图片生成', resolution: '1K', price: 0.18 },
      { scene: '图片生成', resolution: '2K', price: 0.18 },
    ],
    features: {
      imageToVideo: false,
      firstLastFrame: { supported: false },
      multiFrame: { supported: false, note: '图片模型不谈多关键帧' },
      referenceVideo: { supported: false },
      audio: { supported: false },
      image: {
        textToImage: { supported: true },
        imageToImage: { supported: true },
        multiReference: { supported: true },
      },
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
    name: 'minimax-image-01',
    family: 'minimax',
    kinds: ['image'],
    strength: '通用文生图/图生图；画面干净、构图稳，写实与产品图表现好',
    costTier: 'low',
    aspectRatios: IMAGE_RATIOS,
    resolutions: IMAGE_RESOLUTIONS,
    features: {
      imageToVideo: false,
      firstLastFrame: { supported: false },
      multiFrame: { supported: false, note: '图片模型不谈多关键帧' },
      referenceVideo: { supported: false },
      audio: { supported: false },
      image: {
        textToImage: { supported: true },
        imageToImage: { supported: true },
        multiReference: { supported: true },
      },
    },
    promptTips: [
      '主体 + 材质 + 光线写清楚，比堆形容词有效',
      '要风格化就点名「摄影 / 插画 / 3D」，否则由模型自由发挥',
      '尺寸选接近目标比例的档位，减少后续裁切',
    ],
    verified: true,
  },
  {
    id: 'MiniMax-H3-Image',
    name: 'MiniMax-H3-Image',
    family: 'minimax',
    kinds: ['image'],
    strength: '文生图与图片编辑，支持 1K / 2K / 4K，可按 1–3 张参考图编辑',
    costTier: 'medium',
    aspectRatios: IMAGE_RATIOS,
    resolutions: ['1K（1024×1024）', '2K（2048×2048）', '4K（4096×4096）'],
    imagePricing: [
      { scene: '文生图', resolution: '1K', price: 0.1430 },
      { scene: '文生图', resolution: '2K', price: 0.1531 },
      { scene: '文生图', resolution: '4K', price: 0.4522 },
      { scene: '图片编辑（1张参考图）', resolution: '1K', price: 0.1744 },
      { scene: '图片编辑（1张参考图）', resolution: '2K', price: 0.1747 },
      { scene: '图片编辑（1张参考图）', resolution: '4K', price: 0.4809 },
      { scene: '图片编辑（3张参考图）', resolution: '1K', price: 0.2346 },
      { scene: '图片编辑（3张参考图）', resolution: '2K', price: 0.2746 },
      { scene: '图片编辑（3张参考图）', resolution: '4K', price: 0.5211 },
    ],
    features: {
      imageToVideo: false,
      firstLastFrame: { supported: false },
      multiFrame: { supported: false, note: '图片模型不谈多关键帧' },
      referenceVideo: { supported: false },
      audio: { supported: false },
      image: {
        textToImage: { supported: true },
        imageToImage: { supported: true },
        multiReference: { supported: true },
      },
    },
    promptTips: [
      '文生图按「主体 + 环境 + 光线 + 风格」描述，先结构后风格',
      '图片编辑要明确说「改什么、保留什么」，参考图按需选 1 张或 3 张（档位不同价）',
    ],
    verified: true,
  },
  {
    // 2026-12-30：能力按火山方舟 Seedream 5.0 系列官方文档登记；本机 Threevideo
    // 分组的 seedream-5.0 通道连续返回 HTTP 502，尚未成功出图，所以标为未校验，
    // 不把“目录已列出”或官方文档当成“本机实测通过”。
    id: 'seedream-5.0',
    name: 'seedream-5.0',
    family: 'seedance',
    kinds: ['image'],
    strength: 'Seedream 5.0 系列图片模型；官方文档标注支持文生图、单图生图与多参考图',
    costTier: 'medium',
    aspectRatios: IMAGE_RATIOS,
    resolutions: IMAGE_RESOLUTIONS,
    features: {
      imageToVideo: false,
      firstLastFrame: { supported: false },
      multiFrame: { supported: false, note: '图片模型不谈多关键帧' },
      referenceVideo: { supported: false },
      audio: { supported: false },
      image: {
        textToImage: { supported: true, note: 'Seedream 5.0 系列官方文档标注；本机通道尚未实测' },
        imageToImage: { supported: true, note: 'Seedream 5.0 系列官方文档标注；本机通道尚未实测' },
        multiReference: { supported: true, note: 'Seedream 5.0 系列官方文档标注；本机通道尚未实测' },
      },
    },
    promptTips: [
      '主体 + 环境 + 光线 + 风格四段式描述，先结构后风格',
      '图片编辑先说「改什么、保留什么」，多参考图按「图1 / 图2」标清用途',
      '一次只做一种编辑意图，避免在同一句里混合多项修改',
    ],
    verified: false,
  },
  {
    id: 'minimax-h3',
    name: 'minimax-h3',
    family: 'minimax',
    kinds: ['video'],
    strength: '图生视频默认模型，支持首尾帧与多关键帧，动作自然',
    costTier: 'medium',
    duration: { minSec: 4, maxSec: 15, customizable: true },
    aspectRatios: VIDEO_RATIOS,
    resolutions: ['768P', '2K'],
    officialPricingUrl: OFFICIAL_PRICING_URL.minimax,
    resolutionPricing: [
      { resolution: '768P', outputPerSec: 0.50, inputPerSec: 0.50 },
      { resolution: '2K', outputPerSec: 0.80, inputPerSec: 0.80 },
    ],
    features: {
      textToVideo: { supported: true },
      imageToVideo: true,
      firstLastFrame: { supported: true },
      multiFrame: { supported: true, note: '按 position 传 0s/1s… 的关键帧序列' },
      referenceVideo: { supported: false, note: '参考视频/续写请用 HappyWan 或 wan3-video' },
      audio: { supported: true, note: '部分版本支持有声；以服务商能力为准' },
      video: {
        textToVideo: { supported: true },
        imageToVideo: { supported: true },
        multiReference: { supported: true },
        referenceVideo: { supported: true },
        audio: { supported: true },
        firstLastFrame: { supported: true },
      },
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
    duration: { minSec: 4, maxSec: 15, customizable: true },
    aspectRatios: VIDEO_RATIOS,
    resolutions: ['480P', '768P'],
    officialPricingUrl: OFFICIAL_PRICING_URL.minimax,
    resolutionPricing: [
      { resolution: '480P', outputPerSec: 0.26, inputPerSec: 0.26 },
      { resolution: '768P', outputPerSec: 0.40, inputPerSec: 0.40 },
    ],
    features: {
      textToVideo: { supported: true },
      imageToVideo: true,
      firstLastFrame: { supported: true },
      multiFrame: { supported: true, note: '按 position 传 0s/1s… 的关键帧序列' },
      referenceVideo: { supported: false, note: '参考视频/续写请用 HappyWan 或 wan3-video' },
      audio: { supported: true, note: '部分版本支持有声；以服务商能力为准' },
      video: {
        textToVideo: { supported: true },
        imageToVideo: { supported: true },
        multiReference: { supported: true },
        referenceVideo: { supported: true },
        audio: { supported: true },
        firstLastFrame: { supported: true },
      },
    },
    promptTips: [
      '写"镜头怎么动 + 主体做什么"，不要只写画面内容',
      '首帧已经决定构图，提示词里别再描述构图',
      '时长 >10s 时建议拆成两个镜头再拼',
    ],
    verified: true,
  },
  {
    id: 'wan3-video',
    name: 'wan3-video',
    family: 'wan',
    kinds: ['video'],
    strength: 'All-in-One：既能参考图/多关键帧，也能参考视频做「编辑」与「续写」',
    costTier: 'high',
    duration: { minSec: 2, maxSec: 30, customizable: true },
    aspectRatios: [...VIDEO_RATIOS, 'adaptive'],
    resolutions: ['480P', '720P', '1080P'],
    officialPricingUrl: OFFICIAL_PRICING_URL.wan3Video,
    resolutionPricing: [
      { resolution: '480P', outputPerSec: 0.30, inputPerSec: 0.30 },
      { resolution: '720P', outputPerSec: 0.60, inputPerSec: 0.60 },
      { resolution: '1080P', outputPerSec: 1.20, inputPerSec: 1.20 },
    ],
    features: {
      textToVideo: { supported: true },
      imageToVideo: true,
      firstLastFrame: { supported: true },
      multiFrame: { supported: true },
      referenceVideo: { supported: true, note: '编辑（改内容）与续写（往后接）都走它' },
      audio: { supported: false },
      video: {
        textToVideo: { supported: true },
        imageToVideo: { supported: true },
        multiReference: { supported: true },
        referenceVideo: { supported: true },
        audio: { supported: true },
        firstLastFrame: { supported: true },
      },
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
    name: 'happywan',
    family: 'happywan',
    kinds: ['video'],
    strength: '全能视频：文生 / 首尾帧 / 参考图·视频·音频，支持视频编辑与延长；单次最长 45 秒，可输出对白、配乐与音效',
    costTier: 'high',
    duration: { minSec: 2, maxSec: 45, customizable: true, note: '官方支持 2–45 秒' },
    aspectRatios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive'],
    resolutions: ['480P', '720P', '1080P'],
    officialPricingUrl: OFFICIAL_PRICING_URL.happywan,
    resolutionPricing: [
      { resolution: '480P', outputPerSec: 0.30, inputPerSec: 0.30 },
      { resolution: '720P', outputPerSec: 0.60, inputPerSec: 0.60 },
      { resolution: '1080P', outputPerSec: 1.20, inputPerSec: 1.20 },
    ],
    features: {
      textToVideo: { supported: true },
      imageToVideo: true,
      firstLastFrame: { supported: true },
      multiFrame: { supported: true, note: '参考图可多张；按时间点排关键帧时以网关路由为准' },
      referenceVideo: { supported: true, note: '视频编辑/延长：media 传 reference_video + 编辑意图' },
      audio: { supported: true, note: '默认输出有声视频（对白/配乐/音效）' },
      video: {
        textToVideo: { supported: true },
        imageToVideo: { supported: true },
        multiReference: { supported: true },
        referenceVideo: { supported: true },
        audio: { supported: true },
        firstLastFrame: { supported: true },
      },
    },
    promptTips: [
      '全能参考：用「图1 / 视频1 / 音频1」指代素材，按编号写清每份素材的用途',
      '编辑：明确说「替换/改成/去掉」什么，保留原片动作交给模型；续写用 continuation=true',
      '首帧/尾帧与参考素材（reference_*）互斥，不能在同一请求里混用',
      '官方支持最长 45 秒，超长内容请分段再拼接',
    ],
    verified: true,
  },
  {
    id: 'speech-2.8-hd',
    name: 'speech-2.8-hd',
    family: 'speech',
    kinds: ['audio'],
    strength: '语音合成：同步与异步长文本，按万字符计费',
    costTier: 'low',
    aspectRatios: [],
    audioPricing: [
      { item: '同步语音合成', price: 3.50, unit: '元/万字符' },
      { item: '异步长文本语音合成', price: 3.50, unit: '元/万字符' },
    ],
    features: {
      imageToVideo: false,
      firstLastFrame: { supported: false },
      multiFrame: { supported: false },
      referenceVideo: { supported: false },
      audio: { supported: false },
    },
    promptTips: [
      '短文本用同步语音合成，长文本走异步长文本语音合成',
      '按万字符计费，注意文本长度与标点停顿',
    ],
    verified: true,
  },
  {
    id: 'qwen-audio-3.1-tts-flash',
    name: 'qwen-audio-3.1-tts-flash',
    family: 'qwen',
    kinds: ['audio'],
    strength: '语音合成：按百万 Token 计费，输入 1.5 元、输出 12 元',
    costTier: 'low',
    aspectRatios: [],
    audioPricing: [
      { item: '输入', price: 1.5, unit: '元/百万 Token' },
      { item: '输出', price: 12, unit: '元/百万 Token' },
    ],
    features: {
      imageToVideo: false,
      firstLastFrame: { supported: false },
      multiFrame: { supported: false },
      referenceVideo: { supported: false },
      audio: { supported: false },
    },
    promptTips: [
      '输入/输出分别按百万 Token 计费，输出单价高于输入',
      '长文本注意控制 Token 总量，避免输出费用累积',
    ],
    verified: true,
  },
  {
    id: 'qwen-audio-3.1-tts-next',
    name: 'qwen-audio-3.1-tts-next',
    family: 'qwen',
    kinds: ['audio'],
    strength: '语音合成：按百万 Token 计费，输入 6 元、输出 12 元',
    costTier: 'low',
    aspectRatios: [],
    audioPricing: [
      { item: '输入', price: 6, unit: '元/百万 Token' },
      { item: '输出', price: 12, unit: '元/百万 Token' },
    ],
    features: {
      imageToVideo: false,
      firstLastFrame: { supported: false },
      multiFrame: { supported: false },
      referenceVideo: { supported: false },
      audio: { supported: false },
    },
    promptTips: [
      '输入/输出分别按百万 Token 计费，输出单价高于输入',
      '长文本注意控制 Token 总量，避免输出费用累积',
    ],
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

/**
 * 服务商目录里的同义 id：只要指向同一个模型就归一成一个 id。
 *
 * `wan3` 与 `wan3-video` 是同一个 Wan 3.0 视频模型（2026-12-28 用户确认：
 * 「wan3 对应 wan3-video，对应成一个；wan3 不是图」）。上游 `/v1/models` 把两个
 * 都列出来了，不归一的话界面会出现「图」框里一张 wan3 卡 + 视频框里一张
 * wan3-video 卡，看起来像两个模型。统一按 `wan3-video` 展示与匹配。
 */
const MODEL_ID_ALIASES: Readonly<Record<string, string>> = { wan3: 'wan3-video' }

/** 把同义 id 收敛到唯一 id；非别名原样返回（保留上游大小写）。 */
function canonicalModelId(id: string): string {
  const trimmed = id.trim()
  return MODEL_ID_ALIASES[trimmed.toLowerCase()] ?? trimmed
}

/**
 * 已下线模型：用户确认不再提供。上游目录（`/v1/models`）可能仍会返回这些 id，
 * 因此能力卡、模型选择器与详情目录统一过滤；工具层也会拒绝显式指定。
 * 比较口径与能力卡一致（大小写 / 连接符不敏感）。
 */
const RETIRED_MODEL_IDS = new Set([
  'wan2.7-t2v',
  'wan2.2-t2v-plus',
  // 2026-12-24 用户确认 seedance-2.0 不支持：卡片/目录/选择器统一过滤，即使上游目录仍列出
  'seedance-2.0',
].map(compactModelId))

/** 模型是否已下线（不再提供）。 */
export function isRetiredModel(id: string): boolean {
  return RETIRED_MODEL_IDS.has(compactModelId(canonicalModelId(id)))
}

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
  const lower = canonicalModelId(id).toLowerCase()
  if (lower === '') return 'other'
  const known = CARD_BY_COMPACT_ID.get(compactModelId(lower))
  if (known !== undefined) {
    if (known.kinds.includes('audio')) return 'audio'
    return known.kinds.includes('image') ? 'image' : 'video'
  }
  const exact = PROVIDER_KIND_BY_ID[lower]
  if (exact !== undefined) return exact
  if (AUDIO_MODEL_PATTERN.test(lower)) return 'audio'
  if (IMAGE_MODEL_PATTERN.test(lower)) return 'image'
  if (VIDEO_MODEL_PATTERN.test(lower)) return 'video'
  if (TEXT_MODEL_PATTERN.test(lower)) return 'text'
  return 'other'
}

/** 模型 id 是否在运行时能力清单里（大小写不敏感）。 */
function listedIn(list: readonly string[], id: string): boolean {
  return list.some(model => model.toLowerCase() === id.toLowerCase())
}

/**
 * 从目录 id 自动补一张“已列出但能力未登记”的卡；只有 id 与类型是确定的。
 * 多关键帧 / 参考视频这类有运行时白名单的能力直接按白名单标注，其余才留“能力未登记”；
 * 卡片仍保留 `unregistered: true`，不冒充完整能力卡。
 */
function unregisteredCard(id: string, kind: 'image' | 'video'): ModelCapabilityCard {
  const multiFrame = kind === 'video' && listedIn(MULTI_FRAME_CAPABLE_MODELS, id)
  const referenceVideo = kind === 'video' && listedIn(REFERENCE_VIDEO_CAPABLE_MODELS, id)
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
      multiFrame: multiFrame
        ? { supported: true, note: '支持多关键帧（运行时能力清单）' }
        : { supported: false, note: '能力未登记' },
      referenceVideo: referenceVideo
        ? { supported: true, note: '支持参考视频（运行时能力清单）' }
        : { supported: false, note: '能力未登记' },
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
    // 同义 id（wan3 → wan3-video）先归一再去重：目录同时列出两个时只出一张卡。
    const canonical = canonicalModelId(id)
    if (isRetiredModel(canonical)) continue
    const key = compactModelId(canonical)
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    const known = CARD_BY_COMPACT_ID.get(key)
    if (known !== undefined) {
      // 用服务商返回的原始 id（大小写/连接符原样保留），调用时才能对上目录。
      cards.push(known.id === canonical ? known : { ...known, id: canonical })
      continue
    }
    const kind = providerModelKind(canonical)
    if (kind === 'image' || kind === 'video') cards.push(unregisteredCard(canonical, kind))
  }
  return cards
}

/** 服务商目录原样列表（含文本/语音/其他），供模型详情展示“目录里到底有什么”。 */
export function providerModelsFromIds(ids: readonly string[]): readonly ProviderModelView[] {
  const seen = new Set<string>()
  const models: ProviderModelView[] = []
  for (const id of ids) {
    // 同义 id 归一成一个（wan3 与 wan3-video 是同一个模型），只展示规范 id。
    const canonical = canonicalModelId(id)
    if (isRetiredModel(canonical)) continue
    const key = compactModelId(canonical)
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    // 展示名只认服务商目录里的 id（能力卡 name 与 id 同值），上游改名也不会显示旧名字。
    models.push({ id: canonical, name: canonical, kind: providerModelKind(canonical) })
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
  // 服务商目录里的 `wan3`（与 wan3-video 同一个视频模型，见 MODEL_ID_ALIASES）：
  // id 里没有 image/video 字样，靠规则认不出来，必须排除在文本模型下拉之外。
  'wan3',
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

/**
 * 自检：能力卡与运行时能力常量必须一致（改一边忘另一边 = 卡片骗人）。
 * 默认检查静态能力卡；宿主也可传入当前服务商目录下发的卡片（含 unregistered
 * 最小卡），让服务商目录里动态出现的 seedance 等模型同样接受自检。
 */
export function catalogConsistencyIssues(cards: readonly ModelCapabilityCard[] = MODEL_CARDS): readonly string[] {
  const issues: string[] = []
  for (const card of cards) {
    if (!card.kinds.includes('video')) continue
    const supportsRefVideo = listedIn(REFERENCE_VIDEO_CAPABLE_MODELS, card.id)
    if (card.features.referenceVideo.supported !== supportsRefVideo) {
      issues.push(`${card.id}: referenceVideo 能力与 REFERENCE_VIDEO_CAPABLE_MODELS 不一致`)
    }
    const supportsMulti = listedIn(MULTI_FRAME_CAPABLE_MODELS, card.id)
    if (card.features.multiFrame.supported !== supportsMulti) {
      issues.push(`${card.id}: multiFrame 能力与 MULTI_FRAME_CAPABLE_MODELS 不一致`)
    }
    const durationLocked = listedIn([...VIDEO_DURATION_UNSUPPORTED], card.id)
    if (card.duration !== undefined && card.duration.customizable === durationLocked) {
      issues.push(`${card.id}: 自定义时长能力与 VIDEO_DURATION_UNSUPPORTED 不一致`)
    }
  }
  return issues
}
