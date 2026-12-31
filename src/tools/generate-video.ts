/**
 * generate_video 工具：文生视频 + 图生视频（image 首帧驱动），支持 threevideo（聚合器）/
 * 万象（wanx，百炼直连）/ MiniMax 官方平台 / Seedance（火山方舟），按模型家族自动路由。
 * 提交任务后后台轮询直到完成，下载视频到 outputs/ 目录。
 * 视频生成耗时较长（1-5 分钟），轮询过程不产生中间输出，仅最终结果返回模型，
 * 不阻塞对话上下文。时长上限 45 秒，由 schema 与运行时双重校验（各模型具体范围见能力卡）。
 * @module dsh-image-video/tools/generate-video
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ContentBlock } from '@deepseek-ai/dsh-llm/types'
import type { ApiKeyResolver, NormalizedConfig, Provider, WatermarkConfig } from '../config.ts'
import { hasConfiguredCredentials, resolveProviderCredentials } from '../config.ts'
import type { RuntimeDefaultsStore } from '../runtime-defaults.ts'
import {
  BUILT_IN_DEFAULTS, extractPersistedDefaults, resolveDefaultsView, resolveModelCandidates,
  MULTI_FRAME_CAPABLE_MODELS, REFERENCE_VIDEO_CAPABLE_MODELS,
} from '../runtime-defaults.ts'
import { builtinVideoModel } from '../media/builtin-models.ts'
import { isRetiredModel } from '../media/model-catalog.ts'
import { canTryNextModel, fallbackErrorSummary, fallbackModelCandidates, fallbackReasonLabel } from '../model-fallback.ts'
import type { TaskManager } from '../task-manager.ts'
import { wanxAdapter } from '../providers/wanx.ts'
import { seedanceAdapter } from '../providers/seedance.ts'
import { threevideoAdapter } from '../providers/threevideo.ts'
import { minimaxAdapter } from '../providers/minimax.ts'
import type { ProviderAdapter, VideoGenParams, SubmitResult, HttpOpts } from '../providers/types.ts'
import type { VideoMediaInput } from '../media.ts'
import { downloadAndSave, createVideoContent, resolveImageReference, compressVideoFirstFrame, resolveVideoMedia, writeOutputFile } from '../media.ts'
import type { CompareLayout } from '../compare.ts'
import { renderComparison } from '../compare.ts'
import { applyVideoWatermark } from '../media/video-watermark.ts'
import { assertContinuation, composeVideoPrompt, resolveVideoDuration, videoMode, type VideoMode } from '../media/video-intent.ts'
import type { PromptSkillService } from '../prompt-skills.ts'
import { formatGenerationSettings, type MediaPromptParameters } from '../workbench/media-prompt.ts'

/** 视频时长上限（秒），强制规范（最长单次模型 happywan 支持 45 秒）。 */
const MAX_VIDEO_DURATION = 45

/** 工具依赖。 */
export interface GenerateVideoDeps {
  config: NormalizedConfig
  taskManager: TaskManager
  /** 运行时默认值存储：composer 热更新覆盖值优先于 settings 持久值。 */
  runtimeDefaults: RuntimeDefaultsStore
  /**
   * 已解析为绝对路径的 outputsDir（插件唯一解析点，见 index.apply）。
   * 与图片链路共用同一个目录，杜绝旁路产物；缺省时回退 config.outputsDir。
   */
  outputsDir?: string
  /** API Key 的凭证引用解析器（插件经 `ctx.credentials` 构造）。 */
  resolveApiKey: ApiKeyResolver
  /**
   * 视频提示词辅助 skill 管道。缺省（测试或旧宿主）时跳过提示词改写与参数注入，
   * 保持原有视频生成链路不变。
   */
  promptSkills?: PromptSkillService
  /**
   * 品牌水印配置（与图片共用同一份运行时覆盖）；缺省回落到 config.watermark。
   * 只有 enabled=true 且填写了水印名称时才会给视频后处理加水印；默认关闭。
   */
  watermarkConfig?: () => WatermarkConfig
}

/**
 * 创建 generate_video 工具定义。
 * 工具参数：prompt（必填）、duration（可选，1–45 秒；-1 = 保持参考视频原时长）、model（可选）、aspectRatio（可选）、
 * image（可选首帧图片，传了即图生视频）、resolution（可选分辨率档位）。
 */
export function createGenerateVideoTool(deps: GenerateVideoDeps) {
  const { config, taskManager, runtimeDefaults, resolveApiKey, watermarkConfig } = deps
  const outputsDir = deps.outputsDir ?? config.outputsDir
  // settings 持久默认只读一次；运行时覆盖每次执行实时取，合并口径与工作台「当前生效参数」同源。
  const persistedDefaults = extractPersistedDefaults(config)

  return defineTool({
    name: 'generate_video',
    description:
      '根据文本提示词生成短视频；传入 image（首帧图片）时为图生视频，让图片动起来。'
      + '服务商选择：配置链服务商优先（composer 会话选定 > 配置默认服务商 > 激活服务商，默认 threevideo 聚合器）；'
      + '视频生成固定通过 Threevideo 提交（项目约定，禁止切换到 OpenArt 或其他直连服务商），'
      + '不使用任何其他服务商回退。'
      + '模型取值：调用参数 model > 运行时默认视频模型（defaultVideoModel 可在工作台修改）> 能力自动路由 > 服务商内置默认模型（threevideo 默认 seedance-2.0-mini）。'
      + '若当前模型被上游明确拒绝或额度 / 余额不足（4xx 且未创建任务），会自动切换同一服务商下能力兼容的其它模型，并在结果 notes 说明实际模型与可换用的模型；也可显式传 model 指定其它模型。'
      + '不要自行编写脚本或直接调用服务商 API。'
      + `视频时长上限 ${MAX_VIDEO_DURATION} 秒；具体模型能力由上游校验，命中不支持自定义时长的模型时会在结果 notes 注明。`
      + '生成完成后视频保存到本地 outputs/ 目录；按用户配置可选加品牌水印（默认关闭，需在设置里启用并填写水印名称）。'
      + '提示词辅助 skill：只有显式传 promptSkill 时才加载该 skill，并结合首帧、尾帧、参考视频（续写/复刻）与高级参数生成最终提示词；'
      + '不传则不加载技能，原始提示词直接进入生成（仍会附带 Generation Settings 参数段）。'
      + '参数：prompt（提示词，必填）、duration（时长秒数，1-45；传 -1 表示保持参考视频原时长/由模型智能决定）、model（模型名，可选，留空依次使用运行时默认视频模型、配置默认或服务商内置默认模型）、'
      + 'aspectRatio（宽高比，可选；优先级：调用参数 > 全局当前生效比例 > 内置默认 9:16。文生视频、图生视频、多关键帧、参考视频都按这个最终比例提交给上游，未显式指定时跟随全局配置）、image（首帧图片：本地路径/URL，可选，单图时用）、'
      + 'media（参考素材序列：数组，每项含 image 路径/URL 或 video 路径/URL，可带 type 与 position；'
      + '传 video 即「视频编辑」——把参考视频交给 wan3-video，配合提示词里的编辑意图（如"替换""改成""去掉"）改内容而保留原片动作，'
      + '此时 model 缺省为支持参考视频的能力默认模型、ratio 缺省跟随全局默认比例（内置 9:16）、duration 缺省 -1；适用于 HappyWan / MiniMax-H3 / wan3-video，此时 image 字段忽略）、continuation（续写模式：把参考视频往后接）、resolution（分辨率档位，可选：wan3/HappyWan 480P/720P/1080P 默认 720P；MiniMax H3 768P/2K 默认 768P；MiniMax-H3-Highspeed 480P/768P 默认 768P；留空使用运行时默认分辨率/模型默认）、'
      + 'compare（是否额外产出「原片 / 复刻」对比片，可选，存在参考视频时缺省 true；拼接方向按原片画幅自动选择——竖屏（3:4、9:16）左右并排，横屏（4:3、16:9）上下堆叠）。',

    parameters: {
      prompt: {
        type: 'string',
        required: true,
        description: '描述要生成的视频内容，支持中英文。',
      },
      duration: {
        type: 'integer',
        description: `视频时长（秒），范围 1-${MAX_VIDEO_DURATION}；传 -1 表示保持参考视频原时长（参考视频未指定时自动取 -1）。`
          + '留空使用运行时默认时长（参考视频/续写为 -1）。具体模型能力由上游校验。',
      },
      model: {
        type: 'string',
        description: '指定模型名称。留空依次使用运行时默认视频模型、配置默认或服务商内置默认模型（图生视频用对应服务的 i2v 默认模型；参考视频/续写只使用支持参考视频的模型）。',
      },
      aspectRatio: {
        type: 'string',
        description: '视频宽高比，如 16:9、9:16、1:1。优先级：调用参数 > 全局当前生效比例 > 内置默认 9:16；留空跟随全局配置（无覆盖时 9:16）。无论文生视频、图生视频、多关键帧还是参考视频，最终都会把这个比例提交给上游。',
      },
      image: {
        type: 'string',
        description: '首帧图片，用于图生视频（让图片动起来）：本地文件路径、http(s) URL 或 data URL。单图时用，与 media 二选一。',
      },
      media: {
        type: 'array',
        description: '参考素材序列（HappyWan / MiniMax-H3 / wan3-video）：每项为 {image|video, type?, position?}，适配器转换为服务端的 type/url。'
          + '传 video 即视频编辑：保留参考视频的构图与动作，按提示词替换/增删元素（缺省 type=reference_video）。存在时 image 字段忽略。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            image: { type: 'string', description: '参考图：本地路径 / http(s) URL / data URL' },
            video: { type: 'string', description: '参考视频（视频编辑用）：本地路径 / http(s) URL；本地文件超过阈值时自动压缩，建议 ≤15 秒、720p 以内' },
            type: { type: 'string', description: '素材类型，缺省按字段与 position 推断：first_frame / last_frame / reference_image / reference_video（传 video 时缺省值）' },
            position: { type: 'string', description: "参考图对应时间点，如 '0s' / '1s' / 'first_frame' / 'last_frame'" },
          },
        },
      },
      resolution: {
        type: 'string',
        description: '分辨率档位：wan3-video / happywan 可选 480P/720P/1080P（默认 720P）；minimax-h3 / MiniMax-H3 可选 768P/2K（默认 768P）；MiniMax-H3-Highspeed 可选 480P/768P（默认 768P）。留空使用运行时默认分辨率/模型默认。',
      },
      compare: {
        type: 'boolean',
        description: '是否额外产出一条「原片 / 复刻」对比片（左原片右复刻，或上原片下复刻）。'
          + '存在参考视频时缺省开启；拼接方向按原片画幅自动选择：竖屏（3:4、9:16）左右并排，横屏（4:3、16:9）上下堆叠。',
      },
      continuation: {
        type: 'boolean',
        description: '**续写模式**：把参考视频往后接（保持人物/场景/镜头/画风一致），而不是改原片内容。'
          + '需要 media 里传 {video, type:"reference_video"}；缺省时长 -1 = 按原片时长续写。'
          + '与「视频编辑」的区别：续写是"接着往下拍"，编辑是"改这一条已有画面"。',
      },
      promptSkill: {
        type: 'string',
        description: '视频提示词辅助 skill 名称（video-prompt-assist / prompt-expand / prompt-optimize / prompt-visualize 或云端/技能库技能名）；留空则不使用任何技能（原始提示词直接进入生成）。',
      },
    },

    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          provider: { type: 'string', required: true },
          prompt: { type: 'string', required: true },
          promptSkill: { type: 'string', description: '本次实际应用的视频提示词辅助 skill 名称；未加载 skill 时省略。' },
          duration: { type: 'integer', required: true },
          mode: { type: 'string', required: true },
          resolution: { type: 'string', required: true },
          localPath: { type: 'string', required: true },
          sourceUrl: { type: 'string', required: true },
          bytes: { type: 'integer', required: true },
          elapsedMs: { type: 'integer', required: true },
          model: { type: 'string', description: '实际发给上游的模型名（含服务商内置默认），供用户核对本次到底用了哪个模型。' },
          comparePath: { type: 'string', description: '原片 / 复刻对比片本地路径（存在参考视频且未禁用 compare 时生成）。' },
          compareLayout: {
            type: 'string',
            enum: ['side-by-side', 'stacked'],
            description: '对比片拼接方向：原片竖屏左右并排（side-by-side）、原片横屏上下堆叠（stacked）。',
          },
          notes: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args, value): ContentBlock[] => {
        const v = value as GenerateVideoOutput
        return createVideoContent(v.localPath, v.bytes, v.sourceUrl, {
          prompt: v.prompt,
          provider: v.provider,
          model: v.model,
          mode: v.mode,
          duration: v.duration,
          resolution: v.resolution,
          ...(v.comparePath === undefined ? {} : { comparePath: v.comparePath }),
          ...(v.notes ? { notes: v.notes } : {}),
        })
      },
      // UI-only 通道：与 generate_image 一致，把展示字段经 tool/result 事件持久化到
      // ToolResultNode.meta，桌面客户端 keyed toolview 据此内嵌视频播放器；对模型不可见。
      presentationMeta: (_args, value) => {
        const v = value as GenerateVideoOutput
        return {
          provider: v.provider,
          model: v.model,
          prompt: v.prompt,
          duration: v.duration,
          localPath: v.localPath,
          sourceUrl: v.sourceUrl,
          bytes: v.bytes,
          ...(v.comparePath === undefined ? {} : { comparePath: v.comparePath }),
          ...(v.compareLayout === undefined ? {} : { compareLayout: v.compareLayout }),
          ...(v.notes ? { notes: v.notes } : {}),
        }
      },
    },

    async execute(args, exec) {
      const typedArgs = args as {
        prompt: string
        duration?: number
        model?: string
        aspectRatio?: string
        image?: string
        media?: VideoMediaInput[]
        resolution?: string
        compare?: boolean
        continuation?: boolean
        promptSkill?: string
      }

      // 参考视频的**原始**输入（本地路径或 http URL）：素材经 resolveVideoMedia 后会变成
      // data URL，而 ffmpeg 读不了 data URL，所以对比片必须用这里保留的原值。
      const referenceVideoInput = typedArgs.media?.find((m) =>
        typeof m.video === 'string' && m.video.trim() !== ''
        && (m.type ?? 'reference_video') === 'reference_video')?.video

      // 参考素材先解析：media 优先于 image；video 条目即「视频编辑」（保留原片动作、按提示词改写内容）。
      const mediaRef = typedArgs.media ? await resolveVideoMedia(typedArgs.media) : undefined
      const hasMedia = !!mediaRef
      const hasRefVideo = mediaRef?.some((m) => m.type === 'reference_video') ?? false

      // `B-4`：续写是显式意图（不靠参数猜）。缺参考视频时立刻响亮报错，绝不静默降级成普通生成。
      const continuation = typedArgs.continuation === true
      assertContinuation({ continuation, hasRefVideo })

      // 参数兜底优先级：工具显式参数 > composer 运行时覆盖值 > settings 持久值。
      // 参考视频/续写缺省 duration=-1：由服务端保持原片时长（官方视频编辑建议值）。
      // 运行时双重校验时长上限（schema 已约束，此处防御性检查）；-1 是「保持原片时长」哨兵值。
      const runtime = runtimeDefaults.get()
      const effectiveDefaults = resolveDefaultsView(runtimeDefaults, persistedDefaults)
      const duration = resolveVideoDuration({
        continuation,
        ...typedArgs.duration === undefined ? {} : { explicit: typedArgs.duration },
        fallback: hasRefVideo ? -1 : runtime.videoDuration ?? config.defaultVideoDuration,
      })
      if (duration !== -1 && (duration < 1 || duration > MAX_VIDEO_DURATION)) {
        throw new Error(`视频时长必须在 1-${MAX_VIDEO_DURATION} 秒之间（-1 表示保持参考视频原时长），当前为 ${duration}`)
      }
      // 分辨率也遵循「调用参数 > 运行时默认 > 模型默认」；类型里运行时值可能是 null/空串。
      const resolution = typedArgs.resolution?.trim() || runtime.videoResolution?.trim() || undefined

      // 服务商选择：构建候选序列——配置链优先（composer 覆盖 > settings 默认 > 激活
      // 服务商）→ 显式 model 命中家族规则的直连商 → threevideo 聚合器兜底；
      // 未配置 key 的候选自动跳过，全部候选均无凭证时响亮报错。
      const preferred: Provider | undefined = runtime.videoProvider
        ?? (config.defaultVideoProvider === '' ? undefined : config.defaultVideoProvider)
      const candidates = resolveModelCandidates(
        'video',
        typedArgs.model,
        preferred ?? config.provider,
        (p) => hasConfiguredCredentials(config, p),
      )
      if (candidates.length === 0) {
        throw new Error('dsh-image-video：没有任何已配置 API Key 的服务商，请至少为一个服务商配置 apiKey 或 apiKeyEnv')
      }
      const adapterFor = (p: Provider): ProviderAdapter => p === 'threevideo' ? threevideoAdapter
        : p === 'wanx' ? wanxAdapter
        : p === 'minimax' ? minimaxAdapter
        : seedanceAdapter

      // 本地路径在此解析为 data URL，适配器只接收 URL / data URL；
      // 超大首帧先压缩（实测 ~3MB data URL 提交会被网关拖到超时，压缩后秒收）
      const imageRef = typedArgs.image
        ? await compressVideoFirstFrame(await resolveImageReference(typedArgs.image))
        : undefined
      // 模型取值链：调用参数 model > 运行时默认 videoModel（工作台「当前生效参数」）
      // > 配置 defaultVideoModel > 能力自动路由 > adapter 内置默认。
      // 参考视频只使用能力清单内的模型：显式选错的仍响亮报错；未显式指定时若运行时
      // 默认本身支持参考视频就尊重它（用户全局换成什么就用什么），否则落到清单首项
      // seedance-2.0-mini（系统默认，不再默认 happywan）。
      const configuredVideoModel = (runtime.videoModel || config.defaultVideoModel || '').trim()
      let model = typedArgs.model
        || (hasRefVideo
          ? (configuredVideoModel !== '' && REFERENCE_VIDEO_CAPABLE_MODELS.includes(configuredVideoModel)
            ? configuredVideoModel
            : REFERENCE_VIDEO_CAPABLE_MODELS[0])
          : configuredVideoModel)
        || undefined

      // 已下线模型不再提供：显式指定直接报错；旧的默认配置值视为失效，回落到
      // 服务商内置默认（界面 defaultModels 同样会忽略它，见 builtin-models.ts）。
      if (model !== undefined && isRetiredModel(model)) {
        if (typedArgs.model !== undefined && typedArgs.model.trim() !== '') {
          throw new Error(`模型「${model}」已下线、不再提供，请改用其它视频模型，或留空使用默认模型。`)
        }
        model = undefined
      }

      // 参考素材能力校验：参考视频与多关键帧要求不同，分别响亮报错，不静默失败。
      if (hasRefVideo) {
        if (model && !REFERENCE_VIDEO_CAPABLE_MODELS.includes(model)) {
          throw new Error(`模型「${model}」不支持参考视频（视频编辑）。请使用 ${REFERENCE_VIDEO_CAPABLE_MODELS.join('、')}`)
        }
      } else if (hasMedia) {
        if (model && !MULTI_FRAME_CAPABLE_MODELS.includes(model)) {
          throw new Error(`模型「${model}」不支持多关键帧。请使用支持多帧的模型：${MULTI_FRAME_CAPABLE_MODELS.join('、')}`)
        }
        if (!model) {
          model = MULTI_FRAME_CAPABLE_MODELS[0]
        }
      }

      // 视频提示词辅助 skill：把本次选定的素材角色与高级参数一并交给 AI。
      // - 首帧：起始画面锚点；尾帧：结束画面锚点；
      // - 续写：参考视频尾帧作为动作/构图延续锚点（同时有用户首帧时作为身份/场景覆盖锚点）；
      // - 非续写：参考视频作为复刻模板（运镜/动作/人物替换）；
      // - 视频比例/时长/分辨率/模型进入 Generation Settings；比例写实际发送值。
      const hasFirstFrame = hasMedia
        ? (mediaRef?.some((entry) => entry.type === 'first_frame') ?? false)
        : imageRef !== undefined
      const hasLastFrame = mediaRef?.some((entry) => entry.type === 'last_frame') ?? false
      const videoReferenceImageCount = mediaRef?.filter((entry) => entry.type === 'reference_image').length ?? 0
      const referenceVideoMode = hasRefVideo ? (continuation ? 'continuation' : 'replicate') : undefined
      // 比例优先级（2026-12-30 用户明确）：显式选择 > 全局生效值（运行时覆盖 > settings > 内置默认）> 9:16。
      // 不再按「有没有素材」分叉：无论文生视频、参考图、首帧还是参考视频，都把最终比例交给上游。
      const videoAspectRatio = typedArgs.aspectRatio?.trim()
        || effectiveDefaults.videoAspectRatio
        || BUILT_IN_DEFAULTS.videoAspectRatio
      const requestedPromptSkill = typedArgs.promptSkill?.trim() ?? ''
      let promptParameters: MediaPromptParameters | undefined
      let effectivePrompt = typedArgs.prompt
      let appliedPromptSkill: string | undefined
      if (deps.promptSkills !== undefined) {
        promptParameters = {
          provider: preferred ?? config.provider,
          ...(model === undefined || model === '' ? {} : { model }),
          aspectRatio: videoAspectRatio,
          duration,
          ...(resolution === undefined ? {} : { resolution }),
          ...(hasFirstFrame ? { firstFrame: true } : {}),
          ...(hasLastFrame ? { lastFrame: true } : {}),
          ...(videoReferenceImageCount > 0 ? { referenceImages: videoReferenceImageCount } : {}),
          ...(referenceVideoMode === undefined ? {} : { referenceVideoMode }),
          ...(continuation && hasRefVideo ? { referenceVideoTailAsFirstFrame: true } : {}),
        }
        // 只有用户显式选了 promptSkill 才调用改写；不选就保留原始提示词，
        // 仅由下方统一追加 Generation Settings 参数段。
        if (requestedPromptSkill !== '') {
          const prepared = await deps.promptSkills.apply({
            prompt: typedArgs.prompt,
            skill: requestedPromptSkill,
            mediaMode: 'video',
            parameters: promptParameters,
            signal: exec.signal,
          })
          effectivePrompt = prepared.prompt
          if (prepared.applied && prepared.skill !== undefined) appliedPromptSkill = prepared.skill.name
        }
      }
      // 先去掉 PromptSkillService 可能已追加到末尾的 Generation Settings 段，
      // 再补续写固定要求，最后统一追加设置段——保证设置段始终位于最终提示词末尾。
      const settings = promptParameters === undefined ? undefined : formatGenerationSettings(promptParameters)
      const basePrompt = settings === undefined
        ? effectivePrompt
        : effectivePrompt.replace(/(^|\n)Generation Settings\s*\n(?:- .*\n?)*$/u, '').trimEnd()
      const composedPrompt = composeVideoPrompt({ prompt: basePrompt, continuation })
      const finalPrompt = settings === undefined || /(^|\n)Generation Settings\s*(\n|$)/u.test(composedPrompt)
        ? composedPrompt
        : `${composedPrompt.trim()}\n\n${settings}`
      /** 换模型重试时，Generation Settings 里的 Model 同步改成实际要用的模型。 */
      const promptForModel = (attemptModel: string | undefined): string => {
        if (attemptModel === model) return finalPrompt
        const attemptComposed = composeVideoPrompt({ prompt: basePrompt, continuation })
        if (promptParameters === undefined) return attemptComposed
        const attemptSettings = formatGenerationSettings({
          ...promptParameters,
          ...(attemptModel === undefined ? { model: undefined } : { model: attemptModel }),
        })
        return /(^|\n)Generation Settings\s*(\n|$)/u.test(attemptComposed)
          ? attemptComposed
          : `${attemptComposed.trim()}\n\n${attemptSettings}`
      }
      const buildVideoParams = (attemptModel: string | undefined): VideoGenParams => ({
        prompt: promptForModel(attemptModel),
        duration,
        model: attemptModel,
        aspectRatio: videoAspectRatio,
        // media 存在时 image 忽略（适配器以 media 为准）
        image: hasMedia ? undefined : imageRef,
        media: mediaRef,
        resolution,
      })

      // 按候选序提交：模型不被接受或上游明确额度不足（4xx，未创建任务）时，
      // 先在同一服务商内换能力兼容的备选模型，再换下一个候选服务商（视频固定
      // threevideo，实际只在同一服务商内换模型）。鉴权/网络/超时、以及任何
      // 「提交状态未知」的失败一律立即结束，绝不重复生成、双重扣费。
      // 切换链写入 notes 透明告知用户「已自动改用哪个模型、还能选哪些模型」。
      let provider: Provider | undefined
      let adapter: ProviderAdapter | undefined
      let httpOpts: HttpOpts | undefined
      let submitResult: SubmitResult | undefined
      let submittedModel: string | undefined
      const fallbackNotes: string[] = []
      const triedModels: string[] = []
      let lastError: unknown
      for (const candidate of candidates) {
        const creds = await resolveProviderCredentials(config, candidate, resolveApiKey)
        const candidateAdapter = adapterFor(candidate)
        const candidateOpts: HttpOpts = {
          apiKey: creds.apiKey,
          baseURL: creds.baseURL,
          timeoutMs: config.timeoutMs,
          retryTimes: config.retryTimes,
          signal: exec.signal,
        }
        const initialModel = model ?? builtinVideoModel(candidate, hasFirstFrame)
        const fallbackModels = fallbackModelCandidates({
          kind: 'video',
          provider: candidate,
          tried: initialModel,
          hasReferenceVideo: hasRefVideo,
          hasMedia,
          hasImage: !hasMedia && imageRef !== undefined,
          aspectRatio: videoAspectRatio,
          resolution,
          duration,
        })
        const modelsToTry: Array<string | undefined> = [model, ...fallbackModels]
        for (let index = 0; index < modelsToTry.length; index += 1) {
          const attemptModel = modelsToTry[index]
          const attemptLabel = attemptModel ?? initialModel ?? '服务商默认模型'
          if (!triedModels.includes(attemptLabel)) triedModels.push(attemptLabel)
          try {
            const attemptResult = await candidateAdapter.submitVideo(buildVideoParams(attemptModel), candidateOpts)
            submitResult = attemptResult
            provider = candidate
            adapter = candidateAdapter
            httpOpts = candidateOpts
            submittedModel = attemptModel
            break
          } catch (err) {
            lastError = err
            if (!canTryNextModel(err)) throw err
            const nextModel = modelsToTry[index + 1]
            const nextLabel = nextModel === undefined ? '其它服务商' : nextModel
            fallbackNotes.push(
              `${attemptLabel} ${fallbackReasonLabel(err)}（${fallbackErrorSummary(err)}），`
              + (nextModel === undefined ? '已尝试完可用备选模型' : `切换 ${nextLabel} 重试`),
            )
          }
        }
        if (submitResult !== undefined) break
      }
      if (!submitResult || !provider || !adapter || !httpOpts) {
        if (lastError instanceof Error && triedModels.length > 1) {
          const original = lastError.message
          throw new Error(
            `${original}；已依次尝试模型：${triedModels.join('、')}。`
            + '可改用其它可用模型（调用参数指定 model，或修改默认视频模型 defaultVideoModel），或检查账户余额 / 额度',
          )
        }
        throw lastError instanceof Error ? lastError : new Error(`视频提交失败：所有候选服务商均不接受模型 ${model ?? '（服务商默认）'}`)
      }
      if (!submitResult.taskId) {
        throw new Error('视频任务提交失败：未返回 task_id')
      }

      // 透明告知 notes：模型能力导致的 duration 丢弃 + 候选回退链（无降级时为空数组，不输出）
      // 实际模型以适配器回报为准（含服务商内置默认兜底），避免用配置推断模型。
      const actualModel = submitResult.model ?? submittedModel ?? model ?? ''
      const notes: string[] = []
      if (continuation) notes.push('续写：基于参考视频继续生成，保持人物/场景/镜头/画风一致（时长 -1 = 沿用原片时长）')
      if (hasRefVideo) {
        const videoCount = mediaRef?.filter((m) => m.type === 'reference_video').length ?? 0
        const assetCount = (mediaRef?.length ?? 0) - videoCount
        notes.push(`视频编辑：提交 ${videoCount} 段参考视频 + ${assetCount} 张参考素材，`
          + '由上游保留参考视频的构图与动作、按提示词改写内容'
          + `${assetCount > 0 ? '（提示词需包含「替换 / 改成 / 去掉」等编辑意图才会触发改写）' : ''}`)
        if (duration === -1) {
          notes.push('duration=-1：时长由服务端按参考视频原时长决定，不使用配置默认时长')
        }
      }
      if (submitResult.droppedDuration) {
        notes.push(`当前模型 ${actualModel || '（服务商内置默认）'} 不支持自定义时长，已忽略 duration=${duration} 秒，实际时长由上游模型默认决定`)
      }
      if (fallbackNotes.length > 0) {
        const triedKeys = new Set(triedModels.map(item => item.toLowerCase()))
        const alternatives = fallbackModelCandidates({
          kind: 'video',
          provider,
          tried: actualModel,
          hasReferenceVideo: hasRefVideo,
          hasMedia,
          hasImage: !hasMedia && imageRef !== undefined,
          aspectRatio: videoAspectRatio,
          resolution,
          duration,
        }).filter(model => !triedKeys.has(model.toLowerCase())).slice(0, 4)
        notes.push(
          `模型自动切换（原模型额度不足或不可用）：${fallbackNotes.join('；')}；`
          + `本次实际使用 ${actualModel || '（服务商内置默认）'}。`
          + (alternatives.length > 0 ? `其它可用模型：${alternatives.join('、')}；` : '')
          + '可在调用参数指定 model 或修改默认视频模型来使用其它模型',
        )
      }

      // 后台轮询直到完成——轮询过程不产生中间输出，仅最终结果返回模型
      const pollResult = await taskManager.pollUntilDone(
        submitResult.taskId,
        adapter,
        httpOpts,
        exec.signal,
      )

      // 下载视频到 outputs/ 目录
      const downloadOpts = { timeoutMs: config.timeoutMs, retryTimes: config.retryTimes, signal: exec.signal }
      const saved = await downloadAndSave(pollResult.mediaUrl, outputsDir, '.mp4', downloadOpts)

      // 品牌水印（默认关闭）：只有用户显式启用水印并填写名称时才给成片叠字。
      // 失败开放——保留原视频并写 notes，不让装饰性后处理丢掉用户的付费结果。
      let finalBytes = saved.bytes
      const watermarkSettings = watermarkConfig?.() ?? config.watermark
      if (watermarkSettings.enabled) {
        const videoWatermark = await applyVideoWatermark(saved.localPath, watermarkSettings, exec.signal)
        if (videoWatermark.applied) {
          notes.push(`品牌水印 ${watermarkSettings.text}（${watermarkSettings.position}）`)
          if (videoWatermark.bytes !== undefined) finalBytes = videoWatermark.bytes
        } else if (videoWatermark.note !== undefined) {
          notes.push(videoWatermark.note)
        }
      }

      // 原片 / 复刻对比片：参考视频存在时缺省生成，方向由原片画幅决定（见 compare.ts）。
      // 失败只写 notes 降级——复刻结果已经下载完成，不能因为合成对比片而丢掉它。
      let comparePath: string | undefined
      let compareLayout: CompareLayout | undefined
      if ((typedArgs.compare ?? true) && hasRefVideo && referenceVideoInput !== undefined) {
        try {
          const comparison = await renderComparison({
            source: referenceVideoInput,
            result: saved.localPath,
            signal: exec.signal,
          })
          const written = await writeOutputFile(comparison.data, comparison.contentType, outputsDir, '.mp4')
          comparePath = written.localPath
          compareLayout = comparison.layout
          notes.push(`对比片：${comparison.layout === 'side-by-side' ? '原片竖屏 → 左右并排' : '原片横屏 → 上下堆叠'}，`
            + `${comparison.width}×${comparison.height}，已保存 ${written.localPath}`)
        } catch (err) {
          notes.push(`对比片合成失败（不影响复刻结果）：${err instanceof Error ? err.message : String(err)}`)
        }
      }

      const output: GenerateVideoOutput = {
        provider,
        prompt: finalPrompt,
        ...(appliedPromptSkill === undefined ? {} : { promptSkill: appliedPromptSkill }),
        duration,
        mode: videoMode({ continuation, hasRefVideo, hasImage: imageRef !== undefined }),
        resolution: resolution ?? '',
        model: actualModel,
        localPath: saved.localPath,
        sourceUrl: saved.sourceUrl,
        bytes: finalBytes,
        elapsedMs: pollResult.elapsedMs,
        ...(comparePath === undefined ? {} : { comparePath }),
        ...(compareLayout === undefined ? {} : { compareLayout }),
        ...(notes.length > 0 ? { notes } : {}),
      }
      return output
    },

    presentCall: (args) => ({
      card: 'generic',
      title: '生成视频',
      kind: 'other',
      rawInput: args,
    }),

    // 视频生成耗时较长，设置协作式超时为轮询整体超时
    timeoutMs: config.pollTimeoutMs,
  })
}

/** generate_video 工具输出值。 */
interface GenerateVideoOutput {
  provider: string
  prompt: string
  /** 本次实际应用的视频提示词辅助 skill 名称；未加载 skill 时省略。 */
  promptSkill?: string
  duration: number
  /** 生成模式：text-to-video / image-to-video / video-edit（编辑原片）/ video-continue（续写原片）。 */
  mode: VideoMode
  /** 请求携带的分辨率档位；未指定为空字符串。 */
  resolution: string
  /** 实际发给上游的模型名（含服务商内置默认），逐次调用如实回报。 */
  model: string
  localPath: string
  sourceUrl: string
  bytes: number
  elapsedMs: number
  /** 原片 / 复刻对比片本地路径（存在参考视频且未禁用 compare 时生成）。 */
  comparePath?: string
  /** 对比片拼接方向：原片竖屏左右并排、原片横屏上下堆叠。 */
  compareLayout?: CompareLayout
  /** 透明告知：模型能力导致的参数降级说明（如模型丢弃自定义时长）；无降级时缺省。 */
  notes?: string[]
}
