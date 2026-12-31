/**
 * 插件配置类型与 Schemastery schema。所有部署可变参数都通过 Config 暴露，
 * 不存在硬编码可调参数；切换服务商只需改 `provider` 字段，HMR 自动重载。
 * @module dsh-image-video/config
 */

import z from '@deepseek-ai/schemastery'

/** 支持的生成服务商。minimax 为 MiniMax 官方平台直连（仅视频），threevideo 为聚合器（所有模型）。 */
export type Provider = 'threevideo' | 'wanx' | 'minimax' | 'seedance'

/**
 * 0.3.x 使用的聚合器 id。1.0 起改名为 `threevideo`；配置里仍接受旧值，
 * 加载时归一，避免升级用户一开开关就报 ValidationError。
 */
export type LegacyProvider = 'threerouter'

/** 配置里服务商字段的合法取值（含旧 id）。 */
export type ProviderField = Provider | LegacyProvider

/** 单个服务商的凭证与自定义接口地址。 */
export interface ProviderCredentials {
  /** 服务商 API Key；切换 provider 后对应 key 立即生效。 */
  apiKey: string
  /**
   * API Key 的凭证引用名；apiKey 留空时按此引用经凭证缝解析，例如桌面端登录后
   * 写入的 Key。留空表示不使用引用。
   */
  apiKeyEnv: string
  /** 自定义接口地址，留空使用服务商默认端点。 */
  baseURL?: string
}

/**
 * 按凭证引用名解析密钥值的回调。生成工具的 execute 内由插件经 `ctx.credentials`
 * 构造，使配置只携带引用、不内联明文凭证。
 * @param ref - 凭证引用名（POSIX 环境变量式标识符）。
 * @returns 引用当前解析到的值；引用未配置或凭证服务缺失时为 undefined。
 */
export type ApiKeyResolver = (ref: string) => Promise<string | undefined>

/** 水印位置（四角之一）。 */
export type WatermarkPosition = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left'

/**
 * 品牌水印后处理配置。所有尺寸类参数都是**相对图片宽/高的比例**，
 * 保证同一套配置对不同尺寸出图观感一致。
 */
export interface WatermarkConfig {
  /** 是否对最终图片/视频合成品牌水印（关闭时图片与视频流程完全不受影响）。 */
  enabled: boolean
  /** 水印名称（用户自定义；空串表示不加水印）。 */
  text: string
  /** 主文字不透明度（0-1）。 */
  opacity: number
  /** 水印位置：四角之一。 */
  position: WatermarkPosition
  /** 字号占图片宽度的比例。 */
  fontSizeRatio: number
  /** 水平留白占图片宽度的比例。 */
  marginXRatio: number
  /** 垂直留白占图片高度的比例。 */
  marginYRatio: number
  /** 是否给水印加柔光（浅色底图上也看得见）。 */
  glowEnabled: boolean
  /** 柔光颜色。 */
  glowColor: string
  /** 柔光半径占字号的比例。 */
  glowBlurRatio: number
}

import type { TtsSettings } from './media/tts.ts'
import type { AsrSettings } from './media/asr.ts'

export interface Config {
  /** 当前激活的服务商，切换后立即生效（HMR）。旧值 `threerouter` 会在加载时归一为 `threevideo`。 */
  provider: ProviderField
  /** Threevideo 凭证；provider=threevideo 时使用（支持图片+视频）。 */
  threevideo: ProviderCredentials
  /**
   * 0.3.x 的聚合器凭证块（旧 id `threerouter`）。仅用于升级兼容：加载时并入
   * `threevideo`，新块里已填的字段优先。
   */
  threerouter?: ProviderCredentials
  /** 万象（wanx）凭证；provider=wanx 时使用。 */
  wanx: ProviderCredentials
  /** MiniMax 官方平台凭证；provider=minimax 时使用（图片与视频）。 */
  minimax: ProviderCredentials
  /** Seedance2.5 凭证；provider=seedance 时使用。 */
  seedance: ProviderCredentials
  /** 默认图片服务商；留空跟随激活服务商。 */
  defaultImageProvider: '' | ProviderField
  /** 默认视频服务商；留空跟随激活服务商，adapter 使用其内置默认模型。 */
  defaultVideoProvider: '' | ProviderField
  /** 默认图片模型；留空使用 adapter 内置默认模型。 */
  defaultImageModel: string
  /** 默认视频模型；留空使用 adapter 内置默认模型。 */
  defaultVideoModel: string
  /** 默认视频分辨率档位（如 "768P"）；留空使用当前模型默认档位。 */
  defaultVideoResolution: string
  /** 默认图片尺寸，形如 "1024*1024"。 */
  defaultImageSize: string
  /** 默认视频时长（秒），上限 30；具体模型能力由上游校验。 */
  defaultVideoDuration: number
  /**
   * 图片提交传输方式：
   * - `auto`：优先异步网关（幂等 + 超时找回），服务商不支持或探测到不可用时降级同步；
   * - `async`：强制异步，端点不可用即响亮失败（上线验收口径）；
   * - `sync`：强制同步单次提交（无幂等，仅保证「不自动重提」）。
   */
  imageTransport: 'auto' | 'async' | 'sync'
  /**
   * 提交结果未知（超时/断连/5xx 且按幂等键反查无果）后的策略：
   * - `fail`：不自动重提，响亮失败并回报 request_id（默认，最保守）；
   * - `resubmit-same-key`：用同一个幂等键再提交一次（服务端按键去重，不会重复生成）。
   */
  imageUnknownStatePolicy: 'fail' | 'resubmit-same-key'
  /** 单次 HTTP 请求超时（毫秒）。 */
  timeoutMs: number
  /** 视频任务轮询间隔（毫秒）。 */
  pollIntervalMs: number
  /** 视频任务整体轮询超时（毫秒）；默认 30 分钟，超时只停止等待、不重提。 */
  pollTimeoutMs: number
  /** 可重试错误的最大重试次数（仅作用于幂等的读取类请求；生图提交永远不重试）。 */
  retryTimes: number
  /** 生成媒体落地目录，相对路径基于进程 cwd 解析；插件启动时解析为绝对路径并打日志。 */
  outputsDir: string
  /**
   * rea-video 本地 CLI（可选）：提取提示词页勾选「深度逆向」时，用它的确定性取证
   * 补强报告。`command` 留空 = 不用 CLI（仍由文本模型按同口径分析）。
   */
  reaVideo: {
    command: string
    vlm: boolean
  }
  /**
   * video-downloader（kangarooking-skills）本地脚本：提取提示词页的 URL 视频源用。
   * `script` 留空自动查找；`python` 是运行脚本的解释器；`quality` 是下载画质偏好。
   */
  videoDownloader: {
    script: string
    python: string
    quality: '1080p' | '720p' | '480p' | 'best'
  }
  /** 图片最终结果的品牌水印后处理。 */
  watermark: WatermarkConfig
  /**
   * 语音（TTS）：同步合成 / 语音克隆 / 长文本异步。凭证与端点留空时**回落激活的
   * 生成服务商**——语音与生图/生视频走同一个网关账号，用户不必配两遍 Key。
   */
  tts: TtsSettings
  asr: AsrSettings
}

/** 服务商凭证 schema，复用于 threevideo/wanx/minimax/seedance。apiKey 可空（未激活的 provider 留空）。 */
const ProviderCredentialsSchema: z<ProviderCredentials> = z.object({
  apiKey: z.string().default('').description('服务商 API Key；未激活的 provider 可留空'),
  apiKeyEnv: z.string().role('credential-ref').default('').description('API Key 的凭证引用名；apiKey 留空时按此引用解析，留空表示不使用引用'),
  baseURL: z.string().default('').description('自定义接口地址，留空使用默认端点'),
})

/** 插件配置 schema，默认服务商为 threevideo（图片+视频统一入口），wanx/seedance 可选。 */
export const Config: z<Config> = z.object({
  provider: z.union(['threevideo', 'threerouter', 'wanx', 'minimax', 'seedance']).default('threevideo').description('激活的生成服务商（旧值 threerouter 等价于 threevideo）'),
  threevideo: ProviderCredentialsSchema.default({ apiKey: '' }).description('Threevideo 凭证（默认服务商，聚合器）'),
  threerouter: ProviderCredentialsSchema.description('0.3.x 旧聚合器凭证块；仅升级兼容，加载时并入 threevideo（新块已填字段优先）'),
  wanx: ProviderCredentialsSchema.default({ apiKey: '' }).description('万象（wanx）凭证'),
  minimax: ProviderCredentialsSchema.default({ apiKey: '' }).description('MiniMax 官方平台凭证（仅视频）'),
  seedance: ProviderCredentialsSchema.default({ apiKey: '' }).description('Seedance2.5 凭证'),
  defaultImageProvider: z.union(['', 'threevideo', 'threerouter', 'wanx', 'minimax', 'seedance']).default('').description('默认图片服务商，留空跟随激活服务商'),
  defaultVideoProvider: z.union(['', 'threevideo', 'threerouter', 'wanx', 'minimax', 'seedance']).default('').description('默认视频服务商，留空跟随激活服务商'),
  defaultImageModel: z.string().default('').description('默认图片模型，留空使用服务商内置默认模型'),
  defaultVideoModel: z.string().default('').description('默认视频模型，留空使用服务商内置默认模型'),
  defaultVideoResolution: z.string().default('').description('默认视频分辨率档位，如 768P；留空使用当前模型默认档位'),
  defaultImageSize: z.string().default('3:4').description('默认图片尺寸/比例，如 3:4（qwen/wan 系自动换算为宽*高，threevideo/方舟换算为宽x高）'),
  defaultVideoDuration: z.number().default(5).min(1).max(45).description('默认视频时长（秒），上限 45，各模型具体范围由能力卡校验'),
  imageTransport: z.union(['auto', 'async', 'sync']).default('auto').description('图片提交传输：auto 优先异步（幂等+超时找回）并按需降级，async 强制异步，sync 强制同步单次提交'),
  imageUnknownStatePolicy: z.union(['fail', 'resubmit-same-key']).default('fail').description('提交状态未知时的策略：fail 不重提（默认），resubmit-same-key 用同一幂等键重提一次（服务端按键去重）'),
  timeoutMs: z.number().default(60_000).min(1_000).description('单次 HTTP 请求超时（毫秒）'),
  pollIntervalMs: z.number().default(5_000).min(1_000).description('视频任务轮询间隔（毫秒）'),
  pollTimeoutMs: z.number().default(1_800_000).min(10_000).description('视频任务整体轮询超时（毫秒，默认 30 分钟）；超时只停止等待，不重新提交'),
  retryTimes: z.number().default(3).min(0).max(10).description('可重试错误的最大重试次数（仅读取类请求；生图提交永远不重试）'),
  outputsDir: z.string().default('./outputs').description('生成媒体落地目录（插件唯一解析点，启动时打绝对路径日志）'),
  reaVideo: z.object({
    command: z.string().default('rea-video').description('rea-video CLI 可执行文件/路径；留空停用 CLI 取证（仍可走模型同口径分析）'),
    vlm: z.boolean().default(false).description('是否给 rea-video decompose 传 --vlm（需要它自己的 VLM 配置/环境变量）'),
  }).default({ command: 'rea-video', vlm: false })
    .description('rea-video 深度逆向（可选，本地 CLI）；提取提示词页勾选深度逆向时使用'),
  videoDownloader: z.object({
    script: z.string().default('').description('video-downloader 的 scripts/download_video.py 路径；留空自动查找（也支持 VIDEO_DOWNLOADER_SCRIPT/DIR）'),
    python: z.string().default('python3').description('运行 video-downloader 的 Python 可执行文件'),
    quality: z.union(['1080p', '720p', '480p', 'best']).default('1080p').description('平台视频下载画质偏好；没有该档位时由 skill 回退最高可用'),
  }).default({ script: '', python: 'python3', quality: '1080p' })
    .description('video-downloader Skill：提取提示词页的视频 URL 下载（只下载，不开 ASR/VLM）'),
  watermark: z.object({
    enabled: z.boolean().default(false).description('是否对最终图片/视频合成品牌水印；默认关闭，工作台「设置」可运行时覆盖，无需重启'),
    text: z.string().default('').description('水印名称（用户自定义）；留空不加水印；工作台「设置」可运行时覆盖（1-40 字）'),
    opacity: z.number().default(0.68).min(0).max(1).description('主文字不透明度'),
    position: z.union(['bottom-right', 'bottom-left', 'top-right', 'top-left']).default('bottom-right').description('水印位置'),
    fontSizeRatio: z.number().default(0.032).min(0.005).max(0.2).description('字号占图片宽度比例'),
    marginXRatio: z.number().default(0.028).min(0).max(0.3).description('水平留白占比'),
    marginYRatio: z.number().default(0.012).min(0).max(0.3).description('垂直留白占比'),
    glowEnabled: z.boolean().default(true).description('是否加柔光'),
    glowColor: z.string().default('#ffffff').description('柔光颜色'),
    glowBlurRatio: z.number().default(0.18).min(0).max(1).description('柔光半径占字号比例'),
  }).default({
    enabled: false,
    text: '',
    opacity: 0.68,
    position: 'bottom-right',
    fontSizeRatio: 0.032,
    marginXRatio: 0.028,
    marginYRatio: 0.012,
    glowEnabled: true,
    glowColor: '#ffffff',
    glowBlurRatio: 0.18,
  }).description('图片/视频最终结果的品牌水印后处理（仅在用户启用且填写水印名称时生效）'),
  tts: z.object({
    provider: z.union(['threevideo']).default('threevideo').description('语音服务通道（与生成同一网关）'),
    apiKey: z.string().default('').description('语音服务的 API Key；留空走凭证引用，再留空回落激活服务商的凭证'),
    apiKeyEnv: z.string().role('credential-ref').default('THREEVIDEO_TTS_API_KEY').description('TTS API Key 的凭证引用名；解析不到时回落激活服务商的 Key'),
    baseURL: z.string().default('').description('语音接口地址，留空跟随激活服务商的 baseURL（形如 https://www.threerouter.com/v1）'),
    model: z.string().default('').description('同步合成模型，留空使用内置默认（qwen-audio-3.1-tts-flash）'),
    defaultVoice: z.string().default('').description('默认音色 id（网关预设音色或复刻音色 mmxvc_…），留空按模型内置默认'),
    voices: z.array(z.object({
      id: z.string(),
      name: z.string(),
      languages: z.array(z.string()).default([]),
      gender: z.union(['female', 'male', 'neutral']).default('neutral'),
    })).default([]).description('可选预设音色清单（复刻出来的音色由宿主另行持久化）'),
    responseFormat: z.union(['mp3', 'wav', 'pcm', 'flac', 'ogg', 'aac']).default('mp3').description('默认音频封装（同步合成的 response_format）'),
    cloneModel: z.string().default('').description('语音克隆模型，留空使用内置默认（speech-2.8-hd）'),
    instruction: z.string().default('').description('默认语气指令（如「用温柔的语气，语速稍慢」），留空不发送该字段'),
    asyncThresholdChars: z.number().default(800).min(0).description('超过该字数时工具自动改走长文本异步端点（0 = 从不自动切换）'),
  }).default({
    provider: 'threevideo', apiKey: '', apiKeyEnv: 'THREEVIDEO_TTS_API_KEY',
    baseURL: '', model: '', defaultVoice: '', voices: [], responseFormat: 'mp3',
    cloneModel: '', instruction: '', asyncThresholdChars: 800,
  }).description('语音（TTS）：同步合成 / 语音克隆 / 长文本异步；空凭证回落激活服务商的 Key'),
  asr: z.object({
    apiKey: z.string().default('').description('转写服务的 API Key；留空走凭证引用，再留空回落 tts / 激活服务商'),
    apiKeyEnv: z.string().role('credential-ref').default('THREEVIDEO_ASR_API_KEY').description('转写 Key 的凭证引用名；解析不到时依次回落 tts 与激活服务商'),
    baseURL: z.string().default('').description('转写接口地址，留空跟随 tts / 激活服务商的 baseURL（形如 https://www.threerouter.com/v1）'),
    model: z.string().default('').description('转写模型，留空使用内置默认（whisper-1）'),
    language: z.string().default('').description('默认语言代码（zh / en / ja …），留空让服务端自动识别'),
  }).default({ apiKey: '', apiKeyEnv: 'THREEVIDEO_ASR_API_KEY', baseURL: '', model: '', language: '' })
    .description('语音转写（ASR）：口播 → 带时间码字幕；空凭证依次回落 tts 段与激活服务商'),
})

/**
 * 读取指定服务商的凭证，不校验 key 非空。供候选服务商构建时的 key 过滤
 * （resolveModelCandidates 用它跳过未配置 key 的候选），不抛错。
 */
export function peekProviderCredentials(config: Config, provider: Provider): ProviderCredentials {
  return provider === 'threevideo' ? config.threevideo
    : provider === 'wanx' ? config.wanx
    : provider === 'minimax' ? config.minimax
    : config.seedance
}

/**
 * 服务商是否声明了凭证来源：明文 `apiKey` 或 `apiKeyEnv` 引用。
 * 供候选服务商过滤使用——不解析引用值（解析是异步的，且只在真正提交时做一次）。
 * @param config - 已校验的插件配置。
 * @param provider - 目标服务商。
 * @returns 明文或引用任一非空为 true。
 */
export function hasConfiguredCredentials(config: Config, provider: Provider): boolean {
  const creds = peekProviderCredentials(config, provider)
  return creds.apiKey.trim().length > 0 || (creds.apiKeyEnv ?? '').trim().length > 0
}

/**
 * 解析指定服务商的凭证，校验非空。供按模型自动路由的生成工具使用：
 * composer 选中某服务商分组下的模型时，工具以该服务商的凭证直连。
 *
 * 取值优先级：明文 `apiKey` > `apiKeyEnv` 引用经凭证缝解析的值。引用使部署可
 * 只声明凭证名（如桌面端登录写入的 Key），不把明文写进配置文件。
 * @param config - 已校验的插件配置。
 * @param provider - 目标服务商。
 * @param resolveApiKey - 按引用名解析凭证值的回调，由插件经 `ctx.credentials` 构造。
 * @returns 服务商凭证与端点。
 * @throws 当明文与引用都取不到非空 API Key 时（报错指明缺 key 的 provider 字段）。
 */
export async function resolveProviderCredentials(
  config: Config,
  provider: Provider,
  resolveApiKey: ApiKeyResolver,
): Promise<{ provider: Provider; apiKey: string; baseURL: string }> {
  const creds = peekProviderCredentials(config, provider)
  const literal = creds.apiKey.trim()
  const ref = (creds.apiKeyEnv ?? '').trim()
  let apiKey: string | undefined = literal === '' ? undefined : literal
  if (apiKey === undefined && ref !== '') {
    apiKey = (await resolveApiKey(ref))?.trim() || undefined
  }
  if (apiKey === undefined) {
    throw new Error(
      `dsh-image-video: 服务商 ${provider} 未配置 API Key，请设置 ${provider}.apiKey，`
      + `或把 ${provider}.apiKeyEnv 指向已配置的凭证`,
    )
  }
  return {
    provider,
    apiKey,
    baseURL: creds.baseURL?.trim() || defaultBaseURL(provider),
  }
}

/**
 * 归一后的插件配置：服务商字段已收窄为当前 id，旧凭证块已并入 `threevideo`。
 * 插件入口用它替代原始配置传给下游，下游因此不再需要处理旧 id。
 */
export interface NormalizedConfig extends Omit<Config, 'provider' | 'defaultImageProvider' | 'defaultVideoProvider'> {
  provider: Provider
  defaultImageProvider: '' | Provider
  defaultVideoProvider: '' | Provider
}

/**
 * 把配置里的服务商名归一到当前 id。
 * @param value - 配置值，可能是 0.3.x 的旧 id `threerouter`。
 * @returns 当前服务商 id。
 */
export function normalizeProviderName(value: ProviderField): Provider {
  return value === 'threerouter' ? 'threevideo' : value
}

/**
 * 把 0.3.x 的旧命名归一到当前命名：`threerouter` → `threevideo`，旧凭证块
 * 并入 `threevideo`（新块里已填的字段优先）。升级用户的 patch 里可能还留着旧值，
 * 不归一会在加载时直接 ValidationError，表现为「打开开关就报异常」。
 * @param config - 通过 schema 校验的配置（可能含旧 id 与旧凭证块）。
 * @returns 服务商 id 与凭证块都按当前命名归一后的配置。
 */
export function normalizeConfig(config: Config): NormalizedConfig {
  return {
    ...config,
    provider: normalizeProviderName(config.provider),
    defaultImageProvider: config.defaultImageProvider === '' ? '' : normalizeProviderName(config.defaultImageProvider),
    defaultVideoProvider: config.defaultVideoProvider === '' ? '' : normalizeProviderName(config.defaultVideoProvider),
    threevideo: mergeLegacyCredentials(config.threevideo, config.threerouter),
  }
}

/** 旧凭证块并入新块：逐字段取新块的非空值，其余继承旧块。 */
function mergeLegacyCredentials(current: ProviderCredentials, legacy: ProviderCredentials | undefined): ProviderCredentials {
  if (legacy === undefined) return current
  const baseURL = (current.baseURL ?? '').trim() === '' ? legacy.baseURL : current.baseURL
  return {
    apiKey: current.apiKey.trim() === '' ? legacy.apiKey : current.apiKey,
    apiKeyEnv: (current.apiKeyEnv ?? '').trim() === '' ? (legacy.apiKeyEnv ?? '') : current.apiKeyEnv,
    ...(baseURL === undefined || baseURL.trim() === '' ? {} : { baseURL }),
  }
}

/**
 * 解析当前激活服务商的凭证，校验非空。配置错误在首次调用时响亮失败。
 * @param config - 已校验的插件配置。
 * @param resolveApiKey - 按引用名解析凭证值的回调。
 * @returns 激活服务商的凭证与端点。
 * @throws 当激活服务商既无明文 API Key 也无法解析其引用时。
 */
export async function resolveActiveProvider(
  config: Config,
  resolveApiKey: ApiKeyResolver,
): Promise<{ provider: Provider; apiKey: string; baseURL: string }> {
  return resolveProviderCredentials(config, normalizeProviderName(config.provider), resolveApiKey)
}

/** 服务商默认接口地址。 */
function defaultBaseURL(provider: Provider): string {
  switch (provider) {
    case 'threevideo': return 'https://www.threevideo.com/v1'
    case 'wanx': return 'https://dashscope.aliyuncs.com/api/v1'
    case 'minimax': return 'https://api.minimaxi.com/v1'
    case 'seedance': return 'https://ark.cn-beijing.volces.com/api/v3'
  }
}

/**
 * 解析语音（TTS）凭证与端点。
 *
 * 取值优先级（每一项都留空时回落下一层）：
 * 1. `tts.apiKey` 明文 → `tts.apiKeyEnv` 引用；
 * 2. 都不行时回落**激活的生成服务商**凭证（语音与生图/生视频同一网关账号，
 *    用户通常只有一把 Key）；
 * 3. `baseURL`：`tts.baseURL` > 回落凭证的 baseURL > 服务商默认地址。
 *
 * 这样默认配置（tts 段全空）在已登录网关的机器上开箱可用；而把 `tts.baseURL`
 * 指到另一台站点时，Key 仍可复用。
 * @param config - 已校验的插件配置。
 * @param resolveApiKey - 按引用名解析凭证值的回调。
 * @returns 语音服务凭证、端点与来源（`tts` 段 / 回落激活服务商）。
 * @throws 当 tts 段与激活服务商都拿不到非空 API Key 时。
 */
export async function resolveTtsCredentials(
  config: Config,
  resolveApiKey: ApiKeyResolver,
): Promise<{ provider: 'threevideo'; apiKey: string; baseURL: string; source: 'tts' | 'provider' }> {
  const tts = config.tts
  const literal = tts.apiKey.trim()
  const ref = (tts.apiKeyEnv ?? '').trim()
  let apiKey = literal !== '' ? literal : undefined
  if (apiKey === undefined && ref !== '') {
    apiKey = (await resolveApiKey(ref))?.trim() || undefined
  }
  if (apiKey !== undefined) {
    return {
      provider: 'threevideo',
      apiKey,
      baseURL: tts.baseURL.trim() || defaultBaseURL('threevideo'),
      source: 'tts',
    }
  }
  // 回落激活服务商：同一把 Key 也覆盖语音端点（网关按 Key 分组路由）
  const active = normalizeProviderName(config.provider)
  let fallback: { apiKey: string; baseURL: string }
  try {
    fallback = await resolveProviderCredentials(config, active, resolveApiKey)
  } catch {
    throw new Error(
      '语音服务未配置 API Key：请在工作台「连接服务」里登录网关，'
      + '或为 tts.apiKey / threevideo.apiKey 配置 Key',
    )
  }
  return {
    provider: 'threevideo',
    apiKey: fallback.apiKey,
    baseURL: tts.baseURL.trim() || fallback.baseURL || defaultBaseURL('threevideo'),
    source: 'provider',
  }
}

/**
 * 解析转写（ASR）凭证与端点。
 *
 * 取值优先级：`asr.apiKey` → `asr.apiKeyEnv` → **tts 段**（含其自身回落激活服务商的
 * 口径）。转写与语音同一个网关账号，用户通常只有一把 Key，没必要再配第二把；
 * 而 `asr.baseURL` 只在显式填写时覆盖，否则沿用 tts / 服务商地址。
 *
 * @param config - 已校验的插件配置。
 * @param resolveApiKey - 按引用名解析凭证值的回调。
 * @returns 转写凭证、端点与来源（`asr` 段 / `tts` 段或其回落）。
 * @throws 当三层都拿不到非空 API Key 时。
 */
export async function resolveAsrCredentials(
  config: Config,
  resolveApiKey: ApiKeyResolver,
): Promise<{ apiKey: string; baseURL: string; source: 'asr' | 'tts' }> {
  const asr = config.asr
  const literal = asr.apiKey.trim()
  const ref = (asr.apiKeyEnv ?? '').trim()
  let apiKey = literal !== '' ? literal : undefined
  if (apiKey === undefined && ref !== '') {
    apiKey = (await resolveApiKey(ref))?.trim() || undefined
  }
  if (apiKey !== undefined) {
    return {
      apiKey,
      baseURL: asr.baseURL.trim() || defaultBaseURL('threevideo'),
      source: 'asr',
    }
  }
  const fallback = await resolveTtsCredentials(config, resolveApiKey)
  return {
    apiKey: fallback.apiKey,
    baseURL: asr.baseURL.trim() || fallback.baseURL || defaultBaseURL('threevideo'),
    source: 'tts',
  }
}
