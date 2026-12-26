/**
 * 运行时生成默认值（runtime defaults）：桌面 composer 的「文本/图片/视频」tab
 * 会在会话中途切换服务商/比例/风格/时长，这些覆盖值只存内存、不落盘——
 * 设置页（cordis.patch.yml 持久 config）仍是持久层，插件重载后覆盖值清空、
 * 回落 settings 持久值。这样避免任何配置写入触发宿主 scheduleRestart 重启
 * 整个应用，实现「切换立即生效」。
 *
 * 本文件同时提供回环 REST 路由 `/image-video/defaults`（GET 读当前覆盖值、
 * POST 写入），供桌面渲染进程在同源下调用；复用 media-route.ts 的安全边界：
 * 仅当 webServer 绑定 127.0.0.1 时注册，非本机回环一律不暴露。
 *
 * 请求协议（JSON）：
 *   - GET  → 200，十个字段齐全，值为「运行时覆盖 ?? settings 持久默认 ?? 内置兜底」
 *     的合并视图。六个用户可见字段（{@link DISPLAY_DEFAULT_KEYS}）永远有值：
 *     未配置也解析出 {@link BUILT_IN_DEFAULTS}，界面不会出现「未设置」；
 *     只有 `mediaMode` 可以 `null`（null = 文本模式，不是"没配"）。
 *   - POST → body 为对象，仅接受十个已知键；值为 `null`（清除覆盖，回落
 *     settings 持久默认 → 内置兜底）或合法值；含未知键 / 非法值 / 不可解析 JSON → 400。
 *   - 其他方法 → 405。
 *
 * @module dsh-image-video/runtime-defaults
 */

import type { MediaWebServer } from './media-route.ts'
import type { Config, Provider, WatermarkConfig, WatermarkPosition } from './config.ts'

/**
 * 运行时覆盖值集合。字段语义与 generate_image / generate_video 工具的
 * 服务商/参数选择一一对应：`undefined` = 未覆盖，取参链继续往下走
 * （settings 持久值 → 内置兜底 {@link BUILT_IN_DEFAULTS}）。
 * `imageSize` 为映射后的尺寸串（如 '1024*1024'），`videoAspectRatio` 为比例串
 * （如 '16:9'），`imageStyle` 为风格 id（见 {@link IMAGE_STYLE_OPTIONS}）。
 */
/**
 * composer 媒体 tab 模式：'text' 为默认聊天模式；'image' / 'video' 令宿主在用户轮次
 * 进入模型请求前注入「必须调用生成工具」的指令（见 media-mode-injection.ts）。
 */
export type MediaMode = 'text' | 'image' | 'video'

export interface RuntimeDefaults {
  /**
   * composer 媒体 tab 模式覆盖；undefined / 'text' 不注入生成指令。
   * 纯运行时概念：settings 没有对应持久字段。
   * 注意：输入形式（文本/图片/视频/音频）本来就都合法，所以这一项**不是**用户可见
   * 参数（见 {@link DISPLAY_DEFAULT_KEYS}）；字段保留只为兼容既有 POST / health 契约
   * 与媒体模式注入逻辑。
   */
  mediaMode?: MediaMode
  /** 图片服务商覆盖（'threevideo' | 'wanx' | 'seedance'，minimax 无图片能力）；undefined 跟随 settings，再缺省用内置兜底。 */
  imageProvider?: Provider
  /** 图片尺寸覆盖（'宽*高'）；undefined 跟随 settings，再缺省用内置兜底。 */
  imageSize?: string
  /** 图片风格 id 覆盖；undefined 跟随 settings，再缺省用内置兜底（不拼接风格后缀）。 */
  imageStyle?: string
  /** 默认图片模型 id；undefined / '' 跟随服务商内置默认模型。 */
  imageModel?: string
  /** 视频服务商覆盖；undefined 跟随 settings，再缺省用内置兜底。 */
  videoProvider?: Provider
  /** 默认视频模型 id；undefined / '' 跟随服务商内置默认模型。 */
  videoModel?: string
  /** 默认视频分辨率档位（如 '768P'）；undefined / '' 跟随模型默认档位。 */
  videoResolution?: string
  /** 视频宽高比覆盖（如 '16:9'）；undefined 跟随 settings，再缺省用内置兜底。 */
  videoAspectRatio?: string
  /** 视频时长覆盖（秒，1-30）；undefined 跟随 settings，再缺省用内置兜底。 */
  videoDuration?: number
  /**
   * 图片品牌水印开关覆盖；undefined 跟随 settings（config.watermark.enabled），
   * 再缺省用内置兜底。与其余默认值同属一个运行时覆盖体系：工作台改了立即生效，
   * 重载后回落 settings 持久层，不触发宿主重启。
   */
  watermarkEnabled?: boolean
  /** 水印文字覆盖（trim 后 1-40 字）；undefined / '' 跟随 settings 文字。 */
  watermarkText?: string
}

/** POST /image-video/defaults 接受的单字段写入：null 清除覆盖，否则为合法值。 */
export type RuntimeDefaultsPatch = {
  [K in keyof RuntimeDefaults]: RuntimeDefaults[K] | null
}

/** 内存态运行时默认值存储。 */
export interface RuntimeDefaultsStore {
  /** 当前覆盖值快照（只读视图；未覆盖字段不出现在对象上）。 */
  get(): Readonly<RuntimeDefaults>
  /** 合并写入：null 删除该字段覆盖，其余覆盖写入；返回新快照。 */
  patch(patch: RuntimeDefaultsPatch): Readonly<RuntimeDefaults>
  /** 清空全部覆盖（插件卸载语义；路由层暂不暴露）。 */
  reset(): void
}

/** 创建内存态运行时默认值存储。 */
export function createRuntimeDefaultsStore(): RuntimeDefaultsStore {
  let current: RuntimeDefaults = {}
  return {
    get: () => ({ ...current }),
    patch(patch) {
      const next: RuntimeDefaults = { ...current }
      for (const [key, value] of Object.entries(patch) as Array<[keyof RuntimeDefaults, RuntimeDefaultsPatch[keyof RuntimeDefaults]]>) {
        if (value === null) {
          delete next[key]
        } else {
          // 已由 parseDefaultsPatch 归一化：直接写入合法覆盖值
          ;(next as Record<string, unknown>)[key] = value
        }
      }
      current = next
      return { ...current }
    },
    reset() {
      current = {}
    },
  }
}

/** 图片风格选项：id 即协议值，label 供下拉 UI 展示；'' = 自动（不拼接后缀）。 */
export const IMAGE_STYLE_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: '', label: '自动' },
  { id: 'photo', label: '摄影' },
  { id: 'illustration', label: '插画' },
  { id: '3d', label: '3D 渲染' },
  { id: 'anime', label: '动漫' },
  { id: 'ink', label: '水墨' },
] as const

/** 风格 id → 英文提示词后缀（对所有服务商通用：直接拼接进 prompt，不改 API 参数）。 */
const STYLE_SUFFIXES: Record<string, string> = {
  photo: 'photorealistic style, professional photography, high detail',
  illustration: 'flat illustration style, clean vector art',
  '3d': '3D render style, octane render, soft studio lighting',
  anime: 'anime style, cel shading, vibrant colors',
  ink: 'Chinese ink painting style, expressive brush strokes',
}

/**
 * 把风格 id 拼接为英文提示词后缀（生成服务端通用做法：对所有 provider 生效）。
 * @param prompt - 原始提示词。
 * @param style - 风格 id；undefined / '' / 白名单外一律原样返回。
 * @returns 实际发给服务商的提示词。
 */
export function applyImageStyle(prompt: string, style: string | undefined): string {
  if (style === undefined || style === '') return prompt
  const suffix = STYLE_SUFFIXES[style]
  if (suffix === undefined) return prompt
  const trimmed = prompt.trim()
  // 末尾已有分隔符时避免重复逗号
  if (/[,,，、]$/.test(trimmed)) return `${trimmed} ${suffix}`
  return `${trimmed}, ${suffix}`
}

/** 图片尺寸白名单（'宽*高'）；'' 由协议层表示「自动（清除覆盖）」，不在表内。 */
export const IMAGE_SIZE_OPTIONS: ReadonlyArray<{ id: string; label: string; size: string }> = [
  { id: '1:1', label: '1:1', size: '1024*1024' },
  { id: '4:3', label: '4:3', size: '1152*864' },
  { id: '3:4', label: '3:4', size: '1152*1536' },
  { id: '16:9', label: '16:9', size: '1280*720' },
  { id: '9:16', label: '9:16', size: '720*1280' },
] as const

/**
 * 视频宽高比白名单（导出供 workbench 下拉选项复用，与协议层校验同源）。
 * 3:4 / 4:3 是竖屏/横屏的常见物料比例（小红书竖图、横屏封面），与 16:9 同级，
 * 顺序即下拉顺序：通用横 → 通用竖（默认）→ 方形 → 竖图 → 横图。
 */
export const VIDEO_ASPECT_RATIOS: ReadonlyArray<string> = ['16:9', '9:16', '1:1', '3:4', '4:3'] as const

/** 视频时长下限（与 generate_video 工具的强制规范一致）。 */
export const MIN_VIDEO_DURATION = 1
/** 视频时长上限。 */
export const MAX_VIDEO_DURATION = 30

/** 水印文字最大长度（trim 后）：工作台输入框与协议层校验共用同一上限。 */
export const MAX_WATERMARK_TEXT_LENGTH = 40
/** 水印文字内置兜底：未配置 settings 且无运行时覆盖时使用。 */
export const BUILT_IN_WATERMARK_TEXT = 'Threevideo'

/** 合法服务商清单（与 config.ts 的 Provider 联合一一对应），供协议层白名单校验（导出供 workbench 下拉选项复用）。 */
export const PROVIDERS: ReadonlyArray<Provider> = ['threevideo', 'wanx', 'minimax', 'seedance'] as const

/**
 * 「当前生效参数」条对用户可见的默认值字段，顺序即界面顺序。
 *
 * `mediaMode` 刻意不在其中：文本/图片/视频/音频都是合法输入形式，「输入模式」不是
 * 用户需要配的参数（用户签字的功能清单 A4）。字段本身仍保留在 {@link RuntimeDefaults}
 * / {@link RuntimeDefaultsView} 里，只为兼容既有 POST 协议与媒体模式注入。
 */
export const DISPLAY_DEFAULT_KEYS = [
  'imageProvider',
  'imageSize',
  'imageStyle',
  'videoProvider',
  'videoAspectRatio',
  'videoDuration',
] as const

/** 用户可见默认值字段名。 */
export type DisplayDefaultKey = (typeof DISPLAY_DEFAULT_KEYS)[number]

/**
 * 内置兜底默认值：运行时覆盖与 settings 持久默认都没有时，最终解析出的生效值。
 *
 * 为什么要有这一层：界面顶栏要显示「当前生效参数」，而"未设置"对用户是无信息量的
 * ——用户需要一个能直接开工的组合（聚合器 + 1:1 + 摄影 + 竖屏 + 10 秒）。
 * 因此这六项在任何情况下都非 null，来源标 `none`（= 内置兜底，见
 * {@link RuntimeDefaultsSource}）。
 *
 * 取值约束（由 tests/runtime-defaults.test.ts 守住，不要手写协议层不认的值）：
 * `imageSize` 用 1:1 对应的协议尺寸 `1024*1024`（IMAGE_SIZE_OPTIONS 的 size，不是 id）；
 * `imageStyle` 用 IMAGE_STYLE_OPTIONS 里 label 为「摄影」的 id `photo`（'' = 自动，
 * 不能当默认值，否则等于没风格）；服务商须在 {@link PROVIDERS} 内。
 * 视频默认走 threevideo 聚合器（与「视频固定 Threevideo」的项目约定一致）。
 */
export const BUILT_IN_DEFAULTS: Readonly<Required<Pick<RuntimeDefaults, DisplayDefaultKey>>> = {
  imageProvider: 'threevideo',
  imageSize: '1024*1024',
  imageStyle: 'photo',
  videoProvider: 'threevideo',
  videoAspectRatio: '9:16',
  videoDuration: 10,
}

/** 值是否为合法服务商（'' / 未知值均拒绝）。 */
function isProvider(value: string): value is Provider {
  return (PROVIDERS as ReadonlyArray<string>).includes(value)
}

/**
 * 模型家族规则：按厂商关键词对显式 model 参数做小写包含匹配，得到该模型的家族
 * 候选服务商。维护点按「厂商」而非「模型 id」——新模型（wan3.0、qwen-video、
 * minimax 新版本等）自动命中家族规则，无需逐个登记。
 *
 * 家族事实（2026-09）：threevideo 是聚合器，出所有家族的模型（wan/minimax/seedance
 * 及文本/图片模型）；wanx（阿里百炼）、minimax（官方平台，仅视频）、seedance（火山方舟）
 * 是家族直连商。规则数组顺序即匹配优先级（更具体的家族在前）。
 */
export const MODEL_FAMILY_RULES: ReadonlyArray<{
  /** 家族名（厂商体系）。 */
  family: string
  /** 小写包含匹配的关键词，任一命中即视为该家族。 */
  keywords: readonly string[]
  /** 家族候选服务商（有序）：家族直连商在前，聚合器兜底在后。 */
  providers: readonly Provider[]
  /** 适用生成类型；minimax 官方平台 image_generation 支持图片（t2i + 主体一致性 i2i）。 */
  kinds: ReadonlyArray<'image' | 'video'>
}> = [
  { family: 'minimax', keywords: ['minimax', 'hailuo'], providers: ['minimax', 'threevideo'], kinds: ['video', 'image'] },
  { family: 'seedance', keywords: ['doubao', 'seedance', 'seedream'], providers: ['seedance', 'threevideo'], kinds: ['image', 'video'] },
  // 一条 wan 规则覆盖 wan* 与 wanx*（"wanx2.1-t2i-turbo" 同样包含 "wan"）。
  { family: 'wan', keywords: ['wan'], providers: ['wanx', 'threevideo'], kinds: ['image', 'video'] },
] as const

/**
 * 不支持自定义时长的视频模型集合：上游按模型内置档位出片，请求携带 duration 会被
 * 原样拒绝（"duration customization is not supported"）。工具层对命中模型丢弃
 * duration，并在结果 notes 中透明注明。列表按上游实测维护；当前已接入的视频模型
 * 均未登记为不支持自定义时长，后续实测到则追加。
 */
export const VIDEO_DURATION_UNSUPPORTED: ReadonlySet<string> = new Set()

/**
 * 每个视频模型可选的分辨率档位（界面/工作流按模型取这一段）。
 * 与各模型能力卡的价格表（model-catalog.ts 的 resolutionPricing / clipPricing）保持一致：
 * - wan3 / HappyWan：480P / 720P / 1080P，默认 720P；
 * - MiniMax H3：768P / 2K，默认 768P；
 * - MiniMax-H3-Highspeed：480P / 768P，默认 768P；
 * - Seedance 2.0 / 2.5：480p / 720p / 1080p / 4K，默认 720p（与卡片 clipPricing 同源）；
 * - Seedance 2.0-mini / 2.0-fast / 2.5-flash：480p / 720p，默认 720p。
 *
 * 大小写并存是上游档位格式差异：wan3/HappyWan/MiniMax 用大写，Seedance 用小写，
 * resolution 会原样传给网关（大小写敏感），不可强行归一。
 */
export const VIDEO_MODEL_RESOLUTIONS: Readonly<Record<string, readonly string[]>> = {
  'wan3.0-video': ['480P', '720P', '1080P'],
  happywan: ['480P', '720P', '1080P'],
  'happywan-prime': ['480P', '720P', '1080P'],
  'minimax-h3': ['768P', '2K'],
  'MiniMax-H3': ['768P', '2K'],
  'MiniMax-H3-Highspeed': ['480P', '768P'],
  'seedance-2.0-mini': ['480p', '720p'],
  'seedance-2.0-fast': ['480p', '720p'],
  'seedance-2.5': ['480p', '720p', '1080p', '4K'],
  'seedance-2.5-flash': ['480p', '720p'],
}

/**
 * 视频分辨率档位的并集（兼容旧调用方与兜底；新界面按 {@link VIDEO_MODEL_RESOLUTIONS}
 * 的模型专属列表展示）。从模型档位表自动派生去重，避免两处手工维护漂移。
 * 档位不带「默认」项——空串由调用方单独表示「跟随模型默认」。
 */
export const VIDEO_RESOLUTIONS: readonly string[] = [
  ...new Set(Object.values(VIDEO_MODEL_RESOLUTIONS).flat()),
]

/**
 * 未显式指定 resolution 时的模型默认档位。Threevideo 的 MiniMax 系要求请求携带
 * resolution（缺失时上游 400）；wan3 / HappyWan 默认 720P，Seedance 默认 720p。
 * 空串在界面上表现为「自动（跟随当前生效值）」，实际落到这里。
 */
export const VIDEO_MODEL_DEFAULT_RESOLUTION: Readonly<Record<string, string>> = {
  'wan3.0-video': '720P',
  happywan: '720P',
  'happywan-prime': '720P',
  'minimax-h3': '768P',
  'MiniMax-H3': '768P',
  'MiniMax-H3-Highspeed': '768P',
  'seedance-2.0-mini': '720p',
  'seedance-2.0-fast': '720p',
  'seedance-2.5': '720p',
  'seedance-2.5-flash': '720p',
}

/**
 * 支持多关键帧（media[]）的视频模型列表，按优先序排列。
 * media 存在且未显式指定模型时自动选择首项。seedance-2.0-mini 排第一：它是
 * 当前网关的默认视频模型（性价比高），且支持多关键帧；HappyWan 次之，支持
 * 首帧/尾帧/多张参考图/参考视频；MiniMax 系保留给仍提供这些模型的账号。
 * seedance 2.0 系列（标准 / fast / mini）与 2.5 系列（2.5 / 2.5-flash）上游已支持多关键帧，一并列入；
 * 后续新增模型直接追加即可。
 */
export const MULTI_FRAME_CAPABLE_MODELS: ReadonlyArray<string> = [
  'seedance-2.0-mini', 'happywan', 'MiniMax-H3', 'MiniMax-H3-Highspeed', 'minimax-h3', 'wan3.0-video',
  'seedance-2.0-fast', 'seedance-2.5', 'seedance-2.5-flash',
]

/**
 * 支持参考视频（视频编辑/延长）的视频模型列表，按优先序排列。
 * HappyWan 与 wan3.0-video 都是 All-in-One 视频模型：按 `input.media[].type`
 * 与提示词意图自动路由任务类型，`reference_video` 素材 + 编辑意图提示词
 * （"替换""改成""去掉"等）即「保留原片构图与动作、只改写指定元素」。
 * 未显式指定模型时用首项 HappyWan：默认视频模型 seedance-2.0-mini 不在此
 * 能力清单里，参考视频/续写仍由支持该能力的模型兜底。
 *
 * 注意这里只列「自动模式可直接用」的模型；显式选择才放行的模型见
 * {@link REFERENCE_VIDEO_EXPLICIT_MODELS}。
 */
export const REFERENCE_VIDEO_CAPABLE_MODELS: ReadonlyArray<string> = ['happywan', 'wan3.0-video']

/**
 * 仅显式选择时才允许参考视频的模型（待真机复验）。
 *
 * seedance-2.0-mini 的卡片、定价表（「含视频」档）与探测目录都按支持视频输入登记，
 * 但 2026-12-24 曾把它从参考视频能力清单移出，依据是「默认改 seedance 后参考视频被
 * 上游报不支持」。2026-12-26 Threevideo 侧只读核对（uid=2，两次复现窗口）确认
 * `POST /v1/media/generations` 从未收到请求、`media_tasks` 全 0 —— 该报错实际来自
 * 本地拦截（`generate-video.ts` 的能力校验），不是上游证据。因此先放开「显式选择」
 * 做真机验证：显式值原样提交，自动模式仍回落到 {@link REFERENCE_VIDEO_CAPABLE_MODELS}
 * 首项 happywan，避免未经验证的能力影响默认链路。
 *
 * 真机确认可用后移入 REFERENCE_VIDEO_CAPABLE_MODELS；若上游明确拒绝，则移除本项、
 * 恢复响亮报错并补 UI 提示。修改任何一侧都要同步 `model-catalog.ts` 的卡片与自检。
 */
export const REFERENCE_VIDEO_EXPLICIT_MODELS: ReadonlyArray<string> = ['seedance-2.0-mini']

/**
 * 构建候选服务商序列（工具层按序尝试提交，回退语义见工具实现）：
 * ① 配置链服务商（会话选定 > settings 默认 > 激活服务商）——配置优先原则；
 * ② 显式 model 参数命中 {@link MODEL_FAMILY_RULES} 时的家族候选（直连商在前）；
 * ③ threevideo 聚合器兜底——其目录覆盖所有家族的模型，永远作为最后候选。
 * 未配置 key 的候选一律跳过（不会在提交阶段撞「未配置 API Key」）。
 * @param kind - 生成类型（minimax 家族仅参与视频候选）。
 * @param explicitModel - 工具显式 model 参数；undefined / 空串表示未指定（无家族匹配）。
 * @param configChain - 配置链解析出的服务商（可为 undefined）。
 * @param hasKey - 判断服务商是否已配置 key（工具层以 peekProviderCredentials 实现）。
 * @returns 去重后的候选服务商有序列表；可能为空 = 没有任何已配置凭证（工具层响亮报错）。
 */
export function resolveModelCandidates(
  kind: 'image' | 'video',
  explicitModel: string | undefined,
  configChain: Provider | undefined,
  hasKey: (provider: Provider) => boolean,
): Provider[] {
  // 视频生成在本项目中固定走 Threevideo（用户明确要求，禁止 OpenArt 及
  // 其他直连服务商回退）。图片生成仍保留原有家族候选逻辑。
  if (kind === 'video') {
    return hasKey('threevideo') ? ['threevideo'] : []
  }
  const candidates: Provider[] = []
  const push = (provider: Provider): void => {
    if (!candidates.includes(provider) && hasKey(provider)) candidates.push(provider)
  }
  if (configChain) push(configChain)
  if (explicitModel) {
    const lower = explicitModel.toLowerCase()
    for (const rule of MODEL_FAMILY_RULES) {
      if (!rule.kinds.includes(kind)) continue
      if (rule.keywords.some((keyword) => lower.includes(keyword))) {
        for (const provider of rule.providers) push(provider)
        break
      }
    }
  }
  push('threevideo')
  return candidates
}

/** defaults 路由路径（exact 匹配；桌面渲染进程同源调用）。 */
export const DEFAULTS_ROUTE_PATH = '/image-video/defaults'

/**
 * GET / POST 响应体：十字段齐全，值为「运行时覆盖 ?? settings 持久默认 ?? 内置兜底」。
 * 六个用户可见字段永远非 null（{@link BUILT_IN_DEFAULTS} 兜底）；只有 `mediaMode`
 * 可为 null（null = 文本模式）。
 */
export type RuntimeDefaultsView = RuntimeDefaultsPatch

/**
 * settings 持久默认值视图：{@link extractPersistedDefaults} 从 config 提取出的
 * 合法默认值子集，未提取的字段不出现在对象上（undefined → 合并时跳过）。
 */
export type PersistedDefaultsView = Partial<RuntimeDefaults>

/**
 * 从插件持久 config 提取 settings 默认值，作为 defaults 路由合并视图的回落层。
 * 白名单/范围守卫：服务商须命中 PROVIDERS 白名单（空串 = 跟随激活服务商，不
 * 提取）、imageSize 须命中 IMAGE_SIZE_OPTIONS 白名单、videoDuration 须 1-30 整数；
 * settings 手填的遗留越界值一律忽略（composer 显示「自动」，工具用内置默认），
 * 避免把非法持久值经合并视图当作生效值回显。
 * @param config - 已由 Schemastery 填充默认值的插件配置。
 */
export function extractPersistedDefaults(config: Config): PersistedDefaultsView {
  const persisted: PersistedDefaultsView = {}
  // 水印的 settings 层：cordis.patch.yml 里 config.watermark.enabled / text。
  // 工作台运行时覆盖优先于这一层；重载后回落到它（不会再触发宿主重启）。
  if (typeof config.watermark?.enabled === 'boolean') {
    persisted.watermarkEnabled = config.watermark.enabled
  }
  const watermarkText = config.watermark?.text?.trim() ?? ''
  if (watermarkText !== '' && watermarkText.length <= MAX_WATERMARK_TEXT_LENGTH) {
    persisted.watermarkText = watermarkText
  }
  if (isProvider(config.defaultImageProvider)) {
    persisted.imageProvider = config.defaultImageProvider
  }
  if (IMAGE_SIZE_OPTIONS.some((option) => option.size === config.defaultImageSize)) {
    persisted.imageSize = config.defaultImageSize
  }
  if (typeof config.defaultImageModel === 'string' && config.defaultImageModel.trim() !== '') {
    persisted.imageModel = config.defaultImageModel.trim()
  }
  if (isProvider(config.defaultVideoProvider)) {
    persisted.videoProvider = config.defaultVideoProvider
  }
  if (typeof config.defaultVideoModel === 'string' && config.defaultVideoModel.trim() !== '') {
    persisted.videoModel = config.defaultVideoModel.trim()
  }
  if (typeof config.defaultVideoResolution === 'string' && config.defaultVideoResolution.trim() !== '') {
    persisted.videoResolution = config.defaultVideoResolution.trim()
  }
  if (
    Number.isInteger(config.defaultVideoDuration) &&
    config.defaultVideoDuration >= MIN_VIDEO_DURATION &&
    config.defaultVideoDuration <= MAX_VIDEO_DURATION
  ) {
    persisted.videoDuration = config.defaultVideoDuration
  }
  return persisted
}

/**
 * 合并为响应视图：运行时覆盖优先，缺失回落 settings 持久默认，仍缺省 → 内置兜底
 * （{@link BUILT_IN_DEFAULTS}）。兜底层保证用户可见的六项永远有值，界面不会再出现
 * 「未设置」；`mediaMode` 没有兜底（null 就是文本模式，不能编一个"默认输入模式"）。
 * 风格与视频比例是纯运行时概念（settings 无对应持久字段），只可能是覆盖或内置值。
 */
function toView(defaults: Readonly<RuntimeDefaults>, persisted: PersistedDefaultsView): RuntimeDefaultsView {
  return {
    mediaMode: defaults.mediaMode ?? null,
    imageProvider: defaults.imageProvider ?? persisted.imageProvider ?? BUILT_IN_DEFAULTS.imageProvider,
    imageSize: defaults.imageSize ?? persisted.imageSize ?? BUILT_IN_DEFAULTS.imageSize,
    imageStyle: defaults.imageStyle ?? persisted.imageStyle ?? BUILT_IN_DEFAULTS.imageStyle,
    // 模型/分辨率没有固定内置兜底：留空表示跟随服务商/模型默认，返回 null 给界面标「跟随」
    imageModel: defaults.imageModel ?? persisted.imageModel ?? null,
    videoProvider: defaults.videoProvider ?? persisted.videoProvider ?? BUILT_IN_DEFAULTS.videoProvider,
    videoModel: defaults.videoModel ?? persisted.videoModel ?? null,
    videoResolution: defaults.videoResolution ?? persisted.videoResolution ?? null,
    videoAspectRatio: defaults.videoAspectRatio ?? persisted.videoAspectRatio ?? BUILT_IN_DEFAULTS.videoAspectRatio,
    videoDuration: defaults.videoDuration ?? persisted.videoDuration ?? BUILT_IN_DEFAULTS.videoDuration,
    // 水印两字段：覆盖 > settings > 内置兜底。文字兜底与 schema 默认一致（Threevideo），
    // 这样即使旧配置没有 watermark 块，界面也有确定值、不会显示「未设置」。
    watermarkEnabled: defaults.watermarkEnabled ?? persisted.watermarkEnabled ?? false,
    watermarkText: defaults.watermarkText ?? persisted.watermarkText ?? BUILT_IN_WATERMARK_TEXT,
  }
}

/**
 * 合并为「运行时覆盖 ?? settings 持久默认 ?? 内置兜底」的当前生效视图。defaults 路由、
 * 媒体模式注入与 health 快照共用这一个取值口径，避免三处各算一遍。
 * @param store - 运行时覆盖存储。
 * @param persisted - settings 持久默认回落层；缺省为空。
 * @returns 当前生效默认值视图（用户可见六项保证非 null）。
 */
export function resolveDefaultsView(
  store: RuntimeDefaultsStore,
  persisted: PersistedDefaultsView = {},
): RuntimeDefaultsView {
  return toView(store.get(), persisted)
}

/**
 * 校验并归一化 POST body 为存储 patch。严格协议：仅接受十个已知键；
 * null 清除覆盖；'' 表示「清除覆盖」（归一化为 null，随后回落 settings → 内置兜底）；
 * 其余值按字段白名单/范围校验。
 * @param body - 已 JSON.parse 的请求体（可能是任意值）。
 * @returns 归一化后的 patch；校验失败返回错误信息（字符串）。
 */
export function parseDefaultsPatch(body: unknown): { ok: true; patch: RuntimeDefaultsPatch } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, error: '请求体必须是 JSON 对象' }
  }
  const record = body as Record<string, unknown>
  const KNOWN_KEYS: ReadonlyArray<keyof RuntimeDefaults> = ['mediaMode', 'imageProvider', 'imageSize', 'imageStyle', 'imageModel', 'videoProvider', 'videoModel', 'videoResolution', 'videoAspectRatio', 'videoDuration', 'watermarkEnabled', 'watermarkText']
  for (const key of Object.keys(record)) {
    if (!KNOWN_KEYS.includes(key as keyof RuntimeDefaults)) {
      return { ok: false, error: `未知字段: ${key}` }
    }
  }
  const patch: Record<string, string | number | boolean | null> = {}
  for (const key of KNOWN_KEYS) {
    const value = record[key]
    // 键缺失 = 不修改该字段（undefined 跳过）
    if (value === undefined) continue
    if (value === null || value === '') {
      patch[key] = null
      continue
    }
    if (key === 'mediaMode') {
      if (typeof value !== 'string' || (value !== 'text' && value !== 'image' && value !== 'video')) {
        return { ok: false, error: 'mediaMode 必须是 text / image / video 之一' }
      }
      patch[key] = value
      continue
    }
    if (key === 'imageProvider' || key === 'videoProvider') {
      if (typeof value !== 'string' || !isProvider(value)) {
        return { ok: false, error: `${key} 必须是 ${PROVIDERS.join(' / ')} 之一` }
      }
      patch[key] = value
      continue
    }
    if (key === 'imageSize') {
      if (typeof value !== 'string' || !IMAGE_SIZE_OPTIONS.some((option) => option.size === value)) {
        return { ok: false, error: `imageSize 必须是白名单尺寸之一: ${IMAGE_SIZE_OPTIONS.map((o) => o.size).join(' / ')}` }
      }
      patch[key] = value
      continue
    }
    if (key === 'imageStyle') {
      if (typeof value !== 'string' || !IMAGE_STYLE_OPTIONS.some((option) => option.id === value && option.id !== '')) {
        return { ok: false, error: `imageStyle 必须是白名单风格之一: ${IMAGE_STYLE_OPTIONS.filter((o) => o.id !== '').map((o) => o.id).join(' / ')}` }
      }
      patch[key] = value
      continue
    }
    // 模型 id 与分辨率档位由服务商目录动态决定，插件不内置白名单：只校验非空字符串。
    if (key === 'imageModel' || key === 'videoModel' || key === 'videoResolution') {
      if (typeof value !== 'string' || value.trim() === '') {
        return { ok: false, error: `${key} 必须是非空字符串` }
      }
      patch[key] = value.trim()
      continue
    }
    if (key === 'videoAspectRatio') {
      if (typeof value !== 'string' || !VIDEO_ASPECT_RATIOS.includes(value)) {
        return { ok: false, error: `videoAspectRatio 必须是 ${VIDEO_ASPECT_RATIOS.join(' / ')} 之一` }
      }
      patch[key] = value
      continue
    }
    // 水印开关：只接受布尔（'' 已在上面按「清除覆盖」处理）；null 回落 settings。
    if (key === 'watermarkEnabled') {
      if (typeof value !== 'boolean') {
        return { ok: false, error: 'watermarkEnabled 必须是 true / false' }
      }
      patch[key] = value
      continue
    }
    // 水印文字：trim 后 1-40 字；'' / 空白 = 清除覆盖回落 settings 文字。
    if (key === 'watermarkText') {
      if (typeof value !== 'string') {
        return { ok: false, error: 'watermarkText 必须是字符串' }
      }
      const trimmed = value.trim()
      if (trimmed.length > MAX_WATERMARK_TEXT_LENGTH) {
        return { ok: false, error: `watermarkText 最多 ${MAX_WATERMARK_TEXT_LENGTH} 字` }
      }
      patch[key] = trimmed === '' ? null : trimmed
      continue
    }
    // videoDuration：1-30 整数
    if (typeof value !== 'number' || !Number.isInteger(value) || value < MIN_VIDEO_DURATION || value > MAX_VIDEO_DURATION) {
      return { ok: false, error: `videoDuration 必须是 ${MIN_VIDEO_DURATION}-${MAX_VIDEO_DURATION} 的整数秒` }
    }
    patch[key] = value
  }
  return { ok: true, patch: patch as RuntimeDefaultsPatch }
}

/**
 * 创建 defaults 路由 handler。GET 返回「运行时覆盖 ?? settings 持久默认 ?? 内置兜底」
 * 合并视图；POST 校验写入并返回合并视图；非 GET/POST 405；请求体不可解析或校验
 * 失败 400。
 * @param store - 运行时默认值存储。
 * @param persisted - settings 持久默认回落层（{@link extractPersistedDefaults}
 *   提取；未提供时用空对象，即不回落 settings，直接到内置兜底）。
 */
export function createDefaultsRouteHandler(
  store: RuntimeDefaultsStore,
  persisted: PersistedDefaultsView = {},
): (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void> {
  return async (req, res) => {
    const sendJson = (status: number, payload: unknown): void => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(payload))
    }
    if (req.method === 'GET') {
      sendJson(200, toView(store.get(), persisted))
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'GET, POST' })
      res.end()
      return
    }
    const chunks: Buffer[] = []
    const body: string = await new Promise((resolve) => {
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      req.on('error', () => resolve(''))
    })
    let parsed: unknown
    try {
      parsed = body === '' ? undefined : JSON.parse(body)
    } catch {
      sendJson(400, { error: '请求体不是合法 JSON' })
      return
    }
    const result = parseDefaultsPatch(parsed)
    if (!result.ok) {
      sendJson(400, { error: result.error })
      return
    }
    sendJson(200, toView(store.patch(result.patch), persisted))
  }
}

/**
 * 把 defaults 路由注册进 webServer。仅回环地址注册：host 非 127.0.0.1 时返回
 * undefined 且不注册——运行时覆盖值属本机会话状态，不暴露到局域网。
 * @param webServer - webServer 服务实例（结构类型，见 media-route.ts）。
 * @param store - 运行时默认值存储。
 * @param persisted - settings 持久默认回落层（同 {@link createDefaultsRouteHandler}）。
 * @returns 路由注销函数；未注册返回 undefined。
 */
export function registerDefaultsRoute(
  webServer: MediaWebServer,
  store: RuntimeDefaultsStore,
  persisted: PersistedDefaultsView = {},
): (() => void) | undefined {
  if (webServer.host !== '127.0.0.1') return undefined
  return webServer.register({
    kind: 'exact',
    path: DEFAULTS_ROUTE_PATH,
    handler: createDefaultsRouteHandler(store, persisted),
  })
}

/**
 * 一个默认值字段的取值来源：
 * - `'override'`：运行时覆盖（composer / 工作台改过）。
 * - `'settings'`：settings 持久默认。
 * - `'none'`：前两层都没有 → 落到内置兜底（{@link BUILT_IN_DEFAULTS}）。
 *   语义上等同 "builtin"：对 {@link DISPLAY_DEFAULT_KEYS} 这六项，`none` 一定伴随一个
 *   非 null 的生效值（所以界面**不能**把 `none` 解读成「未设置」）；`mediaMode` 没有
 *   内置兜底，`none` 在这里才真的是"没有值"（= 文本模式）。
 *   沿用 `none` 这个名字是为了不改 `WorkbenchHealth.defaultsSources` 的既有契约
 *   （客户端与 rpc 都已按三者穷举），避免为了一个标签去动客户端联合类型。
 */
export type RuntimeDefaultsSource = 'override' | 'settings' | 'none'

/** 十个字段各自的来源，与 {@link RuntimeDefaultsView} 同形状。 */
export type RuntimeDefaultsSources = { [K in keyof RuntimeDefaults]: RuntimeDefaultsSource }

/**
 * 逐字段标注当前生效值来自哪一层：运行时覆盖 > settings 持久默认 > 内置兜底（`none`）。
 * 只解释"值从哪来"，不改取值口径——与 {@link resolveDefaultsView} 必须同源，
 * 否则界面会出现"显示 1024*1024 却标成未设置"这种自相矛盾。
 * `mediaMode` / `imageStyle` / `videoAspectRatio` 是纯运行时概念（settings 无对应字段），
 * 因此只会出现 override 或 none。
 * @param store - 运行时覆盖存储。
 * @param persisted - settings 持久默认回落层；缺省为空。
 * @returns 十个字段各自的来源。
 */
export function resolveDefaultsSources(
  store: RuntimeDefaultsStore,
  persisted: PersistedDefaultsView = {},
): RuntimeDefaultsSources {
  const current = store.get()
  const sourceOf = <K extends keyof RuntimeDefaults>(key: K): RuntimeDefaultsSource =>
    current[key] !== undefined ? 'override' : persisted[key] !== undefined ? 'settings' : 'none'
  return {
    mediaMode: sourceOf('mediaMode'),
    imageProvider: sourceOf('imageProvider'),
    imageSize: sourceOf('imageSize'),
    imageStyle: sourceOf('imageStyle'),
    imageModel: sourceOf('imageModel'),
    videoProvider: sourceOf('videoProvider'),
    videoModel: sourceOf('videoModel'),
    videoResolution: sourceOf('videoResolution'),
    videoAspectRatio: sourceOf('videoAspectRatio'),
    videoDuration: sourceOf('videoDuration'),
    watermarkEnabled: sourceOf('watermarkEnabled'),
    watermarkText: sourceOf('watermarkText'),
  }
}

/**
 * 生成工具执行时使用的最终水印配置：以 settings 里的完整 watermark 块为底
 * （位置/字号/透明度/柔光等仍来自持久配置），只把**开关与文字**两字段替换为
 * 运行时覆盖值。这样工作台改水印立即生效，且无需重启、无需写 cordis 配置。
 *
 * 纯函数，便于单测钉住「覆盖只动两字段、其余保持 settings」的边界。
 * @param settings - 插件持久配置里的 watermark 块。
 * @param view - resolveDefaultsView 的当前生效视图（含 watermarkEnabled/watermarkText）。
 * @returns 交给 applyImageWatermark 的完整配置。
 */
export function resolveEffectiveWatermark(settings: WatermarkConfig, view: RuntimeDefaultsView): WatermarkConfig {
  return {
    ...settings,
    enabled: view.watermarkEnabled ?? settings.enabled,
    text: view.watermarkText ?? settings.text,
  }
}

/** 水印位置白名单（配置 schema 四角之一，导出供文档/测试对齐）。 */
export const WATERMARK_POSITIONS: ReadonlyArray<WatermarkPosition> = ['bottom-right', 'bottom-left', 'top-right', 'top-left'] as const
