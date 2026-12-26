/**
 * dsh-image-video — DeepSeek Harness 插件：文生图与文生视频工具。
 *
 * 注册两个模型可调用工具：
 *   - `generate_image`：文生图，支持 万象（wanx）/ Seedance2.5 切换。路由支持图片输入时，工具结果
 *     携带 image 块经现有消息图片渲染内嵌显示；否则回退纯文本摘要。附件字节走 attachment 服务，落地 outputs/
 *   - `generate_video`：文生短视频（上限 10s），后台异步轮询，不阻塞对话，结果落地 outputs/
 *
 * 生命周期遵循 Cordis 规范：`TaskManager` 在构造时通过 `ctx.effect()` 注册卸载清理函数，
 * 插件卸载时框架自动调用该清理函数，取消所有排队中的生成任务、清理轮询定时器，杜绝内存泄漏。
 *
 * 服务依赖声明：
 *   - `tools`（必需）：工具注册表，`inject` 顶部声明，缺失则插件不加载。
 *   - `attachments`（generate_image 必需）：通过 `ctx.inject(['attachments'], cb)` 显式声明，
 *     当 attachment 服务挂载时注册 generate_image；服务撤销时 fiber dispose 自动注销工具。
 *     不在工具执行体内部运行时 `ctx.get` 读取未声明的服务。
 *   - `webServer`（可选，桌面环境提供）：通过 `ctx.inject(['webServer'], cb)` 显式声明，
 *     挂载时注册 outputs/ 只读媒体路由（仅 127.0.0.1 回环），供桌面客户端内嵌
 *     播放器加载生成结果；服务缺失（纯 CLI 会话）时跳过，不影响工具注册。
 *   - generate_video 不依赖 attachments，始终注册。
 *
 * 组合兼容：`cordis.patch.yml` 用 `- insert:` 新增 `image-video` 行，不覆盖任何现有插件行；
 * 依赖均通过官方服务接口交互，不假设其他插件内部实现。
 *
 * @module dsh-image-video
 */

import { parseRetentionPolicy } from './host/assembly.ts'
import { join } from 'node:path'
import { appendDiagnosticLog } from './host/diagnostics-log.ts'
import { ProbeCache } from './media/probe-cache.ts'
import { probeMediaSpec } from './media/render.ts'
import { probeFfmpeg } from './media/ffmpeg.ts'
import { extractVideoTailFrame } from './media/tail-frame.ts'
import { sep } from 'node:path'
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type { LlmRuntime } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-tools'
import { Config, hasConfiguredCredentials, normalizeConfig, normalizeProviderName, resolveActiveProvider, resolveAsrCredentials, resolveTtsCredentials } from './config.ts'
import type { ApiKeyResolver } from './config.ts'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { Provider } from './config.ts'
import { registerOutputsRoute, type MediaWebServer } from './media-route.ts'
import { resolveOutputsDir } from './media.ts'
import { extractPersistedDefaults, registerDefaultsRoute, VIDEO_MODEL_DEFAULT_RESOLUTION } from './runtime-defaults.ts'
import { createRuntimeDefaultsStore, resolveDefaultsSources, resolveDefaultsView, resolveEffectiveWatermark } from './runtime-defaults.ts'
import { registerMediaModeInjection } from './media-mode-injection.ts'
import { registerWorkbenchRpc, workbenchOptions } from './host/rpc.ts'
import { resolveEffectiveModel } from './media/builtin-models.ts'
import { revealDirectory, revealFile } from './host/reveal.ts'
import { probeModelRegistry } from './media/model-health.ts'
import { SEEDANCE_VIDEO_IDS } from './media/model-catalog.ts'
import { DiagnosticsCollector } from './host/diagnostics.ts'
import { registerWorkbenchStatusRoute } from './host/status-route.ts'
import { resolveWorkbenchDirectory, WorkbenchStore } from './workbench/store.ts'
import { SkillLibrary } from './workbench/skills.ts'
import { PromptSkillService } from './prompt-skills.ts'
import { withTaskLedger } from './workbench/ledger.ts'
import { GenerationRegistry } from './workbench/cancel.ts'
import { MediaTaskScheduler } from './workbench/media-task-scheduler.ts'
import { WorkflowRunner, type GenerationTool } from './workbench/runner.ts'
import { RenderRegistry } from './media/render-registry.ts'
import { planRetention } from './media/retention.ts'
import { listOutputs } from './workbench/outputs.ts'
import { RenderService } from './media/render.ts'
import { createTtsService } from './media/tts.ts'
import { createAsrService } from './media/asr.ts'
import { VoiceCloneLibrary } from './workbench/voice-clones.ts'
import { TaskManager } from './task-manager.ts'
import { createGenerateImageTool } from './tools/generate-image.ts'
import { createGenerateVideoTool } from './tools/generate-video.ts'
import { createWorkbenchTools } from './tools/workbench.ts'
import { createCloneVoiceTool, createGenerateSpeechTool } from './tools/speech.ts'

export { Config } from './config.ts'
export type { Config as ConfigType, Provider, ProviderCredentials, WatermarkConfig, WatermarkPosition } from './config.ts'
export { applyImageWatermark, buildWatermarkSvg, fitFontSize } from './watermark.ts'
export type { WatermarkResult } from './watermark.ts'
export { TaskManager } from './task-manager.ts'
export type { TaskQueryFn } from './task-manager.ts'
export { GenerationError, isAsyncImageUnavailableError, isUnknownSubmitStateError, isModelNotAcceptedError, isQuotaExhaustedError } from './http-client.ts'
export type { ErrorKind, RequestOptions, RequestResult } from './http-client.ts'
export {
  AsyncTransportUnavailableError,
  DEFAULT_RECOVERY_BUDGET,
  TRANSPORT_PROBE_TTL_MS,
  canFallbackToNextProvider,
  consumeSubmitBudget,
  createImageTransaction,
  reportTransaction,
  resolveImageTransport,
  runImageTransaction,
  submitBudget,
  unknownStateError,
} from './image-transaction.ts'
export type {
  ImageTransaction,
  ImageTransport,
  RecoveryBudget,
  TransactionReport,
  TransactionStatus,
  TransportProbeCache,
  UnknownStatePolicy,
} from './image-transaction.ts'
export { formatPreflightNote, looksLikeVideoModel, resolveImagePreflight } from './image-preflight.ts'
export type { ImagePreflight } from './image-preflight.ts'
export { wanxAdapter } from './providers/wanx.ts'
export { seedanceAdapter } from './providers/seedance.ts'
export { threevideoAdapter } from './providers/threevideo.ts'
export type { ProviderAdapter, ImageGenParams, VideoGenParams, SubmitResult, TaskQueryResult, AsyncImageSubmit, ImageAsyncCapability } from './providers/types.ts'
export { createGenerateImageTool } from './tools/generate-image.ts'
export { createGenerateVideoTool } from './tools/generate-video.ts'
export {
  applyImageStyle,
  createRuntimeDefaultsStore,
  createDefaultsRouteHandler,
  DEFAULTS_ROUTE_PATH,
  extractPersistedDefaults,
  IMAGE_SIZE_OPTIONS,
  IMAGE_STYLE_OPTIONS,
  parseDefaultsPatch,
  registerDefaultsRoute,
  resolveDefaultsSources,
  resolveDefaultsView,
  resolveEffectiveWatermark,
} from './runtime-defaults.ts'
export type { MediaMode, PersistedDefaultsView, RuntimeDefaults, RuntimeDefaultsPatch, RuntimeDefaultsSources, RuntimeDefaultsSource, RuntimeDefaultsStore, RuntimeDefaultsView } from './runtime-defaults.ts'
export { registerMediaModeInjection, renderMediaModeInstruction } from './media-mode-injection.ts'
export type { MediaModeInjectionOptions } from './media-mode-injection.ts'
export {
  DEFAULT_PROMPT_SKILL, DEFAULT_VIDEO_PROMPT_SKILL, BUNDLED_PROMPT_SKILLS, PromptSkillService, registerPromptSkills, detectExplicitSkillInSession, PROMPT_SKILL_PROVIDER,
} from './prompt-skills.ts'
export type {
  PromptSkillApplyResult, PromptSkillLibraryLike, PromptSkillPipeline, PromptSkillSummary, ResolvedPromptSkill,
} from './prompt-skills.ts'
export {
  REFERENCE_IMAGE_LABEL_PREFIX, referenceImageLabel, referenceImageNumber, referenceImagePromptLabelList, referenceImagePromptLabels,
} from './workbench/reference-images.ts'

/** Cordis 插件名，用于 loader 诊断。 */
export const name = 'image-video'

/**
 * 必需服务依赖：`tools`（工具注册表）。
 * `attachments` 不在此声明——它由 `generate_image` 通过 `ctx.inject` 按需声明，
 * 缺失时仅 generate_image 不注册，generate_video 与插件本身不受影响。
 */
export const inject = ['tools']

/**
 * 插件入口：创建任务管理器（注册卸载清理），注册 generate_image / generate_video 工具。
 *
 * `generate_image` 通过 `ctx.inject(['attachments'], cb)` 显式声明对 attachment 服务的依赖：
 * callback 接收已注入 attachments 的子上下文，从中读取服务实例构造时注入工具，
 * 不在执行体内部运行时 `ctx.get` 读取。attachments 服务撤销时，该 fiber dispose，
 * `ctx.tools.register` 的 disposer 自动注销工具。
 *
 * `generate_video` 不依赖 attachments，始终注册。工具注册的 disposer 由 `ctx.tools.register`
 * 内部经 effect 注册，fiber dispose 时自动清理。
 *
 * @param ctx - 插件上下文。
 * @param rawConfig - 已由 Schemastery 填充默认值的插件配置（可能含 0.3.x 的旧服务商命名）。
 */
export function apply(ctx: Context, rawConfig: Config): void {
  // 旧配置归一（threerouter → threevideo、旧凭证块并入 threevideo）：下游只面对当前命名。
  const config = normalizeConfig(rawConfig)
  // outputsDir 的**唯一解析点**：相对路径按进程 cwd 解析成绝对路径后，生成/下载/
  // 水印后处理/只读媒体路由全部使用这一个结果。这样「图片到底写到了哪个目录」
  // 有唯一答案，不会再出现模型结果在 A 目录、后处理结果在 B 目录的旁路产物。
  const outputsDir = resolveOutputsDir(config.outputsDir)

  // 工作台数据（项目/素材/任务账本）：目录由输出目录派生，全进程一个实例，
  // 生成工具的账本写入与 RPC 端点读写共用它。
  // 诊断收集器（`A9`）：只留最近 50 条错误，不落盘、不含提示词
  const diagnostics = new DiagnosticsCollector()
  const workbenchStore = new WorkbenchStore({ directory: resolveWorkbenchDirectory(outputsDir) })
  // 工作台技能库（本地 + 云端同步导入）与提示词辅助 skill 管道共用同一实例。
  const skillLibrary = new SkillLibrary({ directory: workbenchStore.directory })
  const promptSkills = new PromptSkillService(ctx, { library: skillLibrary })
  // 把三个内置提示词辅助 skill 注册到 DSH 的 skills 服务；
  // ctx.get('skills') 缺失或注册失败时内部静默跳过，不影响原有生图。
  promptSkills.registerBundled()

  // `A100`：诊断事件同时落盘（脱敏口径沿用 Collector；按 1MB × 3 份轮转）
  const diagnosticLogPath = join(workbenchStore.directory, 'diagnostics.log')
  const recordDiagnostic = (entry: { level: 'info' | 'warn' | 'error'; event: string; message?: string }): void => {
    void appendDiagnosticLog({ path: diagnosticLogPath, entry: { at: new Date().toISOString(), ...entry } }).catch(() => undefined)
  }

  // 在飞的生成任务：账本包装器按 taskId 注册可取消句柄，RPC 的 tasks/cancel 掐它。
  const generationRegistry = new GenerationRegistry()
  // 媒体生成宿主队列：最多两路同时跑，其余排队。页面切走不影响排队与执行。
  // `media/generate` 的 wait:false 只回任务号；执行体由宿主推进并写账本。
  const mediaTasks = new MediaTaskScheduler({ maxConcurrent: 2 })
  ctx.effect(() => () => { mediaTasks.dispose() }, 'dsh-image-video: media task scheduler')

  // 上次进程留下的"运行中"条目本进程无法再取消，启动时如实收尾（避免永远显示运行中）。
  void workbenchStore.failStaleRunning('宿主重启中断（无法继续等待该任务）').catch(() => {})
  void workbenchStore.failStaleRuns('宿主重启中断（无法继续执行这次运行）').catch(() => {})

  // 生效配置摘要（不含 key 明文）：把「哪个 profile/patch 生效、默认服务商与默认模型
  // 究竟是什么、图片提交走哪条传输、水印开没开、结果落到哪个绝对目录」一次性写进
  // 宿主日志，便于在 web/desktop 多 profile 场景定位配置来源，消除「用了哪个服务商/
  // 模型/目录」只能靠推断的问题。
  const keyState = (provider: Provider): string =>
    hasConfiguredCredentials(config, provider) ? '已配置' : '未配置'
  const configuredProviders = (['threevideo', 'wanx', 'minimax', 'seedance'] as const)
    .filter(provider => hasConfiguredCredentials(config, provider))
  ctx.logger.info(
    `dsh-image-video 生效配置：provider=${config.provider}`
    + ` defaultVideoProvider=${config.defaultVideoProvider || '(跟随激活服务商)'}`
    + ` defaultImageProvider=${config.defaultImageProvider || '(跟随激活服务商)'}`
    + ` defaultVideoModel=${config.defaultVideoModel || '(服务商内置默认)'}`
    + ` defaultImageModel=${config.defaultImageModel || '(服务商内置默认)'}`
    + ` defaultImageSize=${config.defaultImageSize}`
    + ` imageTransport=${config.imageTransport}`
    + ` imageUnknownStatePolicy=${config.imageUnknownStatePolicy}`
    + ` watermark=${config.watermark.enabled ? `${config.watermark.text}@${config.watermark.position}` : '关闭'}`
    + ` outputsDir=${outputsDir}`
    + ` keys{threevideo=${keyState('threevideo')}, wanx=${keyState('wanx')}, minimax=${keyState('minimax')}, seedance=${keyState('seedance')}}`,
  )

  // 四个服务商都没有凭证：工具仍会注册成功，但每次调用都在本地直接失败
  // （候选服务商全被跳过）。这条警告在加载时就说明「装了 ≠ 能用」与去哪里补
  // 凭证，避免用户把它当成安装失败。
  if (configuredProviders.length === 0) {
    ctx.logger.warn(
      'dsh-image-video：四个服务商都没有配置 API Key，generate_image / generate_video 每次调用都会直接失败。'
      + '请在工作台右上角「连接服务」里登录或填入自己的 Key，'
      + '或在 cordis.patch.yml 里为 threevideo / wanx / minimax / seedance 设置 apiKey 或 apiKeyEnv。',
    )
  }

  // 任务管理器：构造时通过 ctx.effect() 注册卸载清理函数，
  // 插件卸载时自动取消所有排队任务、清理轮询定时器。
  const taskManager = new TaskManager(ctx, config)

  // API Key 解析：生成工具每次执行时经凭证缝读取 `apiKeyEnv` 引用的值
  // （如桌面端登录后写入的 Key），使配置只携带引用、不内联明文；每次操作重新
  // 解析，凭证变更无需重启即生效。凭证服务或引用缺失都返回 undefined，由
  // resolveProviderCredentials 回落明文 apiKey 或响亮报错。
  const resolveApiKey: ApiKeyResolver = async (ref) => {
    const validated = credentialRef(ref)
    const credentials = ctx.get('credentials')
    if (credentials === undefined) return undefined
    return (await credentials.resolve(validated))?.value
  }

  // 语音（TTS）服务：同步合成 / 语音克隆 / 长文本异步。
  // 凭证与端点默认**回落激活的生成服务商**（语音与生图/生视频同一个网关账号），
  // 因此默认配置在已登录的机器上开箱可用；克隆音色（mmxvc_…）落库到工作台数据目录，
  // 否则用户复刻完就再也找不回自己的音色。
  const voiceCloneLibrary = new VoiceCloneLibrary({ directory: workbenchStore.directory })
  const ttsService = createTtsService({
    settings: config.tts,
    outputsDir,
    timeoutMs: config.timeoutMs,
    retryTimes: config.retryTimes,
    resolveCredentials: () => resolveTtsCredentials(config, resolveApiKey),
    clones: () => voiceCloneLibrary.list(),
    saveClone: async voice => { await voiceCloneLibrary.save(voice) },
    // 真实时长优先：ffprobe 可用时就不用「按字数估算」
    probeDurationMs: async file => {
      const available = await probeFfmpeg()
      if (!available.available) return undefined
      return (await probeMediaSpec(available.path ?? 'ffmpeg', file))?.durationMs
    },
  })

  // 语音转写（ASR）：口播 → 带时间码字幕。凭证先看 asr 段，再回落 tts 段
  // （语音与转写同一个网关账号，用户通常只有一把 Key）。
  const asrService = createAsrService({
    settings: config.asr,
    timeoutMs: config.timeoutMs,
    retryTimes: config.retryTimes,
    resolveCredentials: () => resolveAsrCredentials(config, resolveApiKey),
  })

  // 运行时生成默认值：桌面 composer 热更新覆盖值的内存态存储（不落盘，
  // 重载后回落 settings 持久值，避免任何配置写入触发宿主重启）。
  const runtimeDefaults = createRuntimeDefaultsStore()

  // settings 持久默认回落层：defaults 路由与媒体模式注入共用同一取值口径。
  // 结构化日志（`T7-3`）：一行一个 JSON 事件，字段（taskId/runId/renderId/服务商/耗时）可串联
  const logEntry = (entry: Record<string, unknown>): void => {
    ctx.logger?.info?.(`image-video ${JSON.stringify(entry)}`)
    // `A100`：同时落盘，便于事后排查（只写事件名与摘要，不写提示词/绝对路径）
    recordDiagnostic({
      level: entry.level === 'warn' || entry.level === 'error' ? entry.level : 'info',
      event: typeof entry.event === 'string' ? entry.event : 'workbench',
      ...typeof entry.message === 'string' ? { message: entry.message } : {},
    })
  }
  const persistedDefaults = extractPersistedDefaults(config)
  // 水印开关/名称走运行时覆盖：每次生成现算，工作台「设置」改了立即生效。
  // 图片与视频共用这一份配置，默认关闭 + 名称为空 = 不加水印。
  const effectiveWatermark = () => resolveEffectiveWatermark(
    config.watermark,
    resolveDefaultsView(runtimeDefaults, persistedDefaults),
  )

  // 图运行器要复用**同一对**生成工具（参数语义、账本、取消都一致）。
  // generate_image 只在 attachments 注入回调里注册，顺序不定，所以这里放槽位、
  // 用惰性代理调用；服务缺失时给出诚实错误，而不是伪造成功。
  const generationTools: { image?: GenerationTool; video?: GenerationTool; speech?: GenerationTool } = {}
  // 提示词提取的可选服务：由各自的 ctx.inject 填槽，未装配时端点如实报错
  const extractServices: { attachments?: AttachmentStore; llm?: LlmRuntime } = {}
  const proxyTool = (slot: 'image' | 'video' | 'speech'): GenerationTool => ({
    async execute(args, exec) {
      const tool = generationTools[slot]
      if (tool === undefined) throw new Error(`generate_${slot} is unavailable in this host`)
      return tool.execute(args, exec)
    },
  })

  // generate_image：显式声明 attachments 依赖。
  // callback 在 attachments 服务可用时执行，fiber-scoped 注册工具；
  // 服务撤销时 fiber dispose，工具自动注销。对齐官方 read-image 模式。
  ctx.inject(['attachments'], (imageCtx) => {
    const attachments = imageCtx.get('attachments')
    // ctx.inject 回调保证 attachments 已注入；defensive check 仅防御直接调用方
    if (!attachments) return
    // 传入插件根 ctx 供 generate_image 在 execute 内解析 llm 服务以判定图片能力门。
    const imageTool = withTaskLedger(
      createGenerateImageTool({
        config, taskManager, attachments, ctx, runtimeDefaults, outputsDir, resolveApiKey, promptSkills,
        // 水印开关/名称走运行时覆盖：每次交付现算，工作台改了立即生效。
        watermarkConfig: effectiveWatermark,
      }),
      { store: workbenchStore, registry: generationRegistry, kind: 'image', log: logEntry },
    )
    imageCtx.tools.register(imageTool)
    generationTools.image = imageTool as unknown as GenerationTool
    imageCtx.effect(() => {
      extractServices.attachments = attachments
      return () => { extractServices.attachments = undefined }
    }, 'dsh-image-video: prompt extraction attachments')
  })

  // 文本模型服务：提示词提取按所选模型读图；未装配时端点如实报错。
  ctx.inject(['llm'], (llmCtx) => {
    const llm = llmCtx.get('llm')
    if (!llm) return
    llmCtx.effect(() => {
      extractServices.llm = llm
      return () => { extractServices.llm = undefined }
    }, 'dsh-image-video: prompt extraction llm')
  })

  // generate_video：不依赖 attachments，始终注册。
  const videoTool = withTaskLedger(
    createGenerateVideoTool({ config, taskManager, runtimeDefaults, outputsDir, resolveApiKey, promptSkills, watermarkConfig: effectiveWatermark }),
    { store: workbenchStore, registry: generationRegistry, kind: 'video', log: logEntry },
  )
  ctx.tools.register(videoTool)
  generationTools.video = videoTool as unknown as GenerationTool

  // 语音工具：generate_speech（TTS）/ clone_voice（语音克隆）。
  // 与工作台「合成试听」共用同一个 ttsService，参数语义、落盘目录与错误口径完全一致。
  const speechDeps = { tts: ttsService, settings: config.tts, outputsDir, timeoutMs: 600_000 }
  const speechTool = createGenerateSpeechTool(speechDeps)
  ctx.tools.register(speechTool)
  ctx.tools.register(createCloneVoiceTool(speechDeps))
  // P0-3：画布 voice-synthesize 节点复用同一个语音工具（参数/落盘/错误口径与对话一致）。
  generationTools.speech = speechTool as unknown as GenerationTool

  // outputs 媒体路由：webServer 服务可用时把 outputs/ 目录以只读方式暴露给
  // 渲染进程（/outputs/<文件名>），桌面客户端 toolview 据此内嵌加载生成的
  // 视频/图片；仅回环地址注册，非 127.0.0.1 不暴露。路由注销随 fiber 卸载。
  ctx.inject(['webServer'], (mediaCtx) => {
    const webServer = mediaCtx.get('webServer') as MediaWebServer | undefined
    if (!webServer) return
    const disposeRoute = registerOutputsRoute(webServer, outputsDir)
    // host 非 127.0.0.1 时不注册，无路由可注销
    if (disposeRoute) mediaCtx.effect(() => disposeRoute, 'dsh-image-video: outputs media route')

    // defaults 热更新路由：桌面渲染进程同源 GET/POST /image-video/defaults，
    // composer 切换模型/比例/风格/时长立即生效（仅内存，不触发重启）；
    // GET/POST 响应为「运行时覆盖 ?? settings 持久默认」合并视图，持久默认经
    // extractPersistedDefaults 白名单守卫提取。同样仅回环注册，注销随 fiber 卸载。
    const disposeDefaults = registerDefaultsRoute(webServer, runtimeDefaults, persistedDefaults)
    if (disposeDefaults) mediaCtx.effect(() => disposeDefaults, 'dsh-image-video: runtime defaults route')

    // 工作台状态路由（GET /image-video/status，仅回环）：把宿主侧 RPC 通道的注册结果
    // 直接摊开给页面——通道缺席时客户端只会看到 HTTP 405，这里能读到"已注册/仍在等
    // 注入/注册报错"。与 defaults 同一条已验证可用的注册路径，因此它是可靠的诊断口。
    const disposeStatus = registerWorkbenchStatusRoute(webServer, { provider: config.provider, outputsDir })
    if (disposeStatus) mediaCtx.effect(() => disposeStatus, 'dsh-image-video: workbench status route')
  })

  // 媒体模式注入：composer 选到图片/视频 tab 时，在用户轮次进入模型请求前追加
  // 「直接调用生成工具」的指令（见 media-mode-injection.ts）。agents 服务可用时
  // 注册，注销随 fiber 卸载；服务缺失（纯 CLI 会话）时跳过，不影响工具注册。
  ctx.inject(['agents'], (agentCtx) => {
    registerMediaModeInjection(agentCtx, { store: runtimeDefaults, persisted: persistedDefaults })
  })

  // 工作台 RPC（右栏客户端半边的唯一宿主入口，见 host/rpc.ts）：目前只暴露健康
  // 检查，项目/素材/任务/渲染的端点后续加进同一通道。通道随 fiber 卸载撤销，禁用
  // 插件后调用即失败。
  //
  // **必须同时注入 `webServer`**：`connection.rpc.handle()` 把 Web 路由注册在
  // 「读取该服务的 ctx」（见 `HostConnectionService.callerCtx`），即 `rpcCtx`；
  // 而 `webServer` 未在该子上下文中注入时 `owner.webServer.register` 会抛错、路由
  // 静默缺席，浏览器侧只能看到 `HTTP 405`（2026-10-14 现场踩到并修掉）。
  ctx.inject(['connection', 'webServer'], (rpcCtx) => {
    // 导出服务：成功产物自动登记成素材，出现在素材面板里（`T5-5`）
  const renderService = new RenderService({
    // 用插件已经解析好的绝对目录，不要回落到可能是相对路径的 config 字段
    outputsDir,
  })
  // `A38`：导出完成后给"保留建议"——只在配置了上限时计算，**只报告不删除**
  const retentionHint = async (): Promise<{ files: number; bytes: number; removeCount: number; freedBytes: number; overQuota: boolean } | undefined> => {
    const policy = parseRetentionPolicy(process.env)
    if (policy === undefined) return undefined
    const files = (await listOutputs(outputsDir)).map(file => ({
      name: file.name, bytes: file.bytes, mtimeMs: Date.parse(file.modifiedAt ?? '') || 0,
    }))
    const plan = planRetention(files, {
      ...policy.maxFiles === undefined ? {} : { maxFiles: policy.maxFiles },
      ...policy.maxBytes === undefined ? {} : { maxBytes: policy.maxBytes },
      protect: new Set(await workbenchStore.referencedAssetPaths()),
    })
    return {
      files: files.length,
      bytes: files.reduce((sum, file) => sum + file.bytes, 0),
      removeCount: plan.removed.length,
      freedBytes: plan.freedBytes,
      overQuota: plan.overQuota,
    }
  }
  // `A77`：素材探测缓存（同一素材重复探测不再起 ffmpeg 进程；素材变则自动失效）
  const probeCache = new ProbeCache({
    probe: async file => {
      const available = await probeFfmpeg()
      if (!available.available) return undefined
      return probeMediaSpec(available.path ?? 'ffmpeg', file)
    },
  })

  const renderRegistry = new RenderRegistry({
    render: renderService,
    retention: retentionHint,
    registerAsset: async job => {
      if (job.outputPath === undefined) return
      await workbenchStore.attachAsset({
        projectId: job.projectId, path: job.outputPath, kind: 'video',
        bytes: job.bytes, provider: config.provider, prompt: `时间轴导出（${job.timelineId}）`,
      })
    },
    onError: message => {
      ctx.logger?.warn?.(`image-video workbench: ${message}`)
      diagnostics.recordError('runner', message)
    },
  })
  // 进程重启后遗留的"运行中"导出按失败收尾，避免永远转圈
  renderRegistry.failStale('宿主重启中断（无法继续这次导出）')

    // 图运行器复用对话里的同一对生成工具（参数语义一致，账本/取消自动继承）
    const workflowRunner = new WorkflowRunner({
      store: workbenchStore,
      generateImage: proxyTool('image'),
      generateVideo: proxyTool('video'),
      generateSpeech: proxyTool('speech'),
      // 首尾帧链接：下一镜抽上一镜成片的尾帧当首帧（抽不到由运行器回落到本镜首帧图）
      extractTailFrame: extractVideoTailFrame,
      log: logEntry,
      onError: message => { ctx.logger?.warn?.(`image-video workbench: ${message}`) },
    })
    registerWorkbenchRpc(rpcCtx, {
    diagnostics,
      provider: config.provider, outputsDir, store: workbenchStore, registry: generationRegistry,
      mediaTasks,
      runner: workflowRunner, renders: renderRegistry,
      // 工作台技能库与提示词辅助 skill 管道（含云端/本地 production 技能）
      skills: skillLibrary,
      promptSkills,
      // `A145`：工作台内直接生成复用同一对工具（参数语义/计费/账本一致）
      generate: { image: proxyTool('image'), video: proxyTool('video') },
      // 提示词提取：文本模型 + 附件服务（未装配时端点如实报错）
      get llm() { return extractServices.llm },
      get attachments() { return extractServices.attachments },
      // 语音：同步合成 / 语音克隆 / 长文本异步（端点见 docs/API-SURFACE.md 的 voice/*）
      voice: ttsService,
      // 转写：口播 → 带时间码字幕（端点见 docs/API-SURFACE.md 的 media/transcribe）
      asr: asrService,
      probeCache,
      // 生效默认值：与 composer 注入用同一口径（运行时覆盖 ?? settings 持久默认）
      defaults: () => resolveDefaultsView(runtimeDefaults, persistedDefaults) as Record<string, string | number | null>,
      // 每个字段的来源（override / settings / none）：界面只在「已覆盖」时挂徽章
      defaultSources: () => resolveDefaultsSources(runtimeDefaults, persistedDefaults),
      // 生效默认模型：工作台默认值覆盖 → 配置显式值 → 服务商内置默认。
      // 工作台「当前生效参数」里保存的模型/分辨率经 view 合并后在这里下发，才算真正生效。
      defaultModels: () => {
        const view = resolveDefaultsView(runtimeDefaults, persistedDefaults)
        const video = resolveEffectiveModel(
          (view.videoProvider ?? config.provider) as string,
          view.videoModel ?? config.defaultVideoModel,
          'video',
        )
        return {
          image: resolveEffectiveModel(
            (view.imageProvider ?? config.provider) as string,
            view.imageModel ?? config.defaultImageModel,
            'image',
          ),
          video,
          // 工作台默认分辨率 > 当前视频模型的档位默认值（与高级参数「720P」同一口径）
          resolution: view.videoResolution ?? (video === undefined ? undefined : VIDEO_MODEL_DEFAULT_RESOLUTION[video]),
        }
      },
      // 打开本地产物目录：只在文件管理器里定位，不删任何东西（人工清理）
      revealOutputs: () => revealDirectory(outputsDir),
      // 导出历史里点产物：在文件管理器里定位并选中这个文件
      revealFile: (file: string) => revealFile(file),
      // 打开技能目录：技能库与 workbench.json 同目录，只唤起文件管理器
      revealPath: (directory: string) => revealDirectory(directory),
      // 模型能力卡的"实时可用性"：现场问服务商模型目录，失败如实返回原因（不伪造可用）
      probeModels: async () => {
        try {
          const active = await resolveActiveProvider(config, resolveApiKey)
          const probe = await probeModelRegistry({ baseUrl: active.baseURL, apiKey: active.apiKey })
          // threevideo 网关的 /v1/models 目前不列出 Seedance 2.x，但账号实际可用：
          // 探测成功时把这 5 个 id 并入目录最前面，让目录 chips、能力卡与可用性比对一致，
          // 且 Seedance 排在视频列表首位。探测失败仍如实返回，不伪造可用。
          if (probe.ok && active.provider === 'threevideo') {
            const seen = new Set(probe.ids.map(id => id.trim().toLowerCase()))
            const extra = SEEDANCE_VIDEO_IDS.filter(id => !seen.has(id.toLowerCase()))
            if (extra.length > 0) return { ...probe, ids: [...extra, ...probe.ids] }
          }
          return probe
        } catch (error) {
          return {
            attemptedAt: new Date().toISOString(),
            ok: false,
            ids: [],
            reason: `未解析到服务商凭证：${error instanceof Error ? error.message : String(error)}`.slice(0, 160),
          }
        }
      },
      // 网关文本调用：与生图/生视频共用同一账号凭证，供 /chat/completions 调网关目录里的文本模型
      gatewayProvider: normalizeProviderName(config.provider),
      gatewayText: async () => {
        try {
          const active = await resolveActiveProvider(config, resolveApiKey)
          return active.provider === 'threevideo' && active.apiKey !== ''
            ? { baseURL: active.baseURL, apiKey: active.apiKey }
            : undefined
        } catch {
          return undefined
        }
      },
      // 下拉白名单由宿主下发：浏览器包不内置服务商名（`T2-11`）
      options: workbenchOptions,
      // rea-video 深度逆向（可选本地 CLI）；提取提示词页勾选深度逆向时使用
      reaVideo: { command: config.reaVideo.command, vlm: config.reaVideo.vlm },
      videoDownloader: {
        script: config.videoDownloader.script,
        python: config.videoDownloader.python,
        quality: config.videoDownloader.quality,
      },
    })

  // Agent 工具面（`T6-3`）：项目/素材/时间轴/工作流/任务。注册在 effect 内，
  // 卸载时随 fiber 注销（回滚=摘掉这段注册）。
  for (const tool of createWorkbenchTools({
    store: workbenchStore, renders: renderRegistry, runner: workflowRunner, registry: generationRegistry,
    outputsDir,
    // `A63`：与 `assets/probe` 端点同一套边界（只允许 outputs 内或已登记素材）
    probeAsset: async relative => {
      const absolute = resolve(outputsDir, relative)
      const known = new Set(await workbenchStore.referencedAssetPaths())
      const inside = absolute === outputsDir || absolute.startsWith(`${outputsDir}${sep}`)
      if (!inside && !known.has(relative)) return undefined
      const probe = await probeFfmpeg()
      if (!probe.available) return undefined
      return probeMediaSpec(probe.path ?? 'ffmpeg', absolute)
    },
  })) {
    ctx.tools.register(tool)
  }
  })
}
