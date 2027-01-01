/**
 * Workbench host face: the one RPC channel the browser half calls.
 *
 * The channel carries the connection's result envelope — structured refusals
 * instead of thrown errors — and every answer stays free of credentials and of
 * paths beyond the configured output directory. Today it answers only the
 * health check; the project / asset / task endpoints join the same channel in
 * later phases. The channel name and the health shape live in
 * `src/workbench-contract.ts`, which both halves import, so the browser bundle
 * carries them without pulling in any host code.
 */
import { planStoryboard } from '../workbench/storyboard.ts'
import { WorkbenchHostError } from './error-codes.ts'
import { DEFAULT_SHOT_DURATION, planPipeline, type PipelineOptions, type PipelineShot } from '../workbench/pipeline.ts'
import { planDub } from '../workbench/voice.ts'
import { buildComposePrompt, normalizeComposeCrop } from '../workbench/compose.ts'
import { MEDIA_REWRITE_MAX_TOKENS, pickDefaultTextModel, rewritePromptWithSkill } from '../workbench/prompt-rewrite.ts'
import {
  REA_VIDEO_DEEP_SYSTEM, ReaVideoRunError, ReaVideoUnavailableError,
  reaVideoEvidenceText, reaVideoReportLink, runReaVideoDecompose,
} from '../workbench/rea-video.ts'
import { downloadVideoFromUrl } from '../workbench/video-downloader.ts'
import type { PromptSkillService } from '../prompt-skills.ts'
import { cropImage } from '../media/image-crop.ts'
import { planRatioSlices } from '../workbench/derive-ratios.ts'
import {
  buildReviewFileName, buildReviewManifest, buildReviewProxyFormat,
  coerceReviewNotes, parseReviewNotes, planReviewTargets,
} from '../workbench/review-package.ts'
import type { ReviewManifest, ReviewShare } from '../workbench/review-package.ts'
import { DEFAULT_REVIEW_BASE_URL, uploadReviewPackage } from '../workbench/review-upload.ts'
import { hasExportSelection, resolveExportFormat, sameExportFormat, type ExportSelection } from '../workbench/export-selection.ts'
import { catalogConsistencyIssues, cardsForProviderCatalog, isRetiredModel, isTextModelEntry, modelCards, providerModelKind, providerModelsFromIds } from '../media/model-catalog.ts'
import { compareCardsAgainstRegistry, type ModelRegistryProbe } from '../media/model-health.ts'
import { assertPromptAllowed, scanPrompt } from '../media/prompt-safety.ts'
import { TtsNotReadyError, type TtsAudioFormat, type TtsAvailability, type TtsRequest, type TtsService } from '../media/tts.ts'
import { AsrNotReadyError, extractAudioForAsr, type AsrService } from '../media/asr.ts'
import { ExportHistory } from '../workbench/exports.ts'
import { PromptLibrary } from '../workbench/prompts.ts'
import {
  FRAME_PROMPT_MAX_TOKENS, FRAME_PROMPT_SYSTEM,
  buildFramePromptUserMessage, fallbackFramePrompts, framePromptParts,
  parseFramePromptOutput, type FramePromptAssets,
  type FramePromptInput, type FramePromptResult,
} from '../workbench/frame-prompt.ts'
import { SkillLibrary, type SkillKind } from '../workbench/skills.ts'
import {
  buildSkillPack, inspectSkillPack, planSkillPackImport,
  skillPackFileName,
} from '../workbench/skill-pack.ts'
import {
  buildCloudPack, getCloudPackBundle, getCloudSubmission,
  listCloudDefinitions, listCloudPacks, listCloudSubmissions,
  listCloudSubscriptions, listCloudTeams, promoteCloudPack,
  reviewCloudSubmission, submitCloudPack, subscribeCloudPack,
  type CloudDefinition, type CloudPackSummary,
} from '../workbench/skill-cloud.ts'
import {
  addCloudMember, createCloudProject, deleteCloudMedia,
  listCloudMedia, listCloudProjects, listCloudRevisions,
  ProjectCloudError, pullCloudSync, pushCloudSync,
  type CloudProjectMember, type CloudProjectRevision, type CloudProject,
  type CloudSyncSnapshot,
} from '../workbench/project-cloud.ts'
import { ProjectMediaUploadError, uploadCloudMedia, type MediaSpec } from '../workbench/project-media-upload.ts'
import { exportEpisode } from '../workbench/episode-export.ts'
import { buildScreenplayPackMarkdown } from '../workbench/screenplay-export.ts'
import { duplicateClip, splitClipAt } from '../workbench/edits.ts'
import { copyFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { extname } from 'node:path'
import { extractOutcome } from '../workbench/ledger.ts'
import { newWorkbenchId } from '../workbench/records.ts'
import { makeSubtitleIds } from '../workbench/subtitles.ts'
import { parseSrt, serializeSrt } from '../workbench/srt.ts'
import { cleanSubtitleText } from '../workbench/subtitle-text.ts'
import { parseVtt, serializeVtt } from '../workbench/vtt.ts'
import { findDuplicateAssets } from '../workbench/duplicates.ts'
import { sha256File } from '../workbench/package.ts'
import { listDiagnosticLogs } from './diagnostics-log.ts'
import { createAuthRpcHandler, readThreevideoAccessToken } from './auth.ts'
import { createAuthSettingsStore } from './auth-settings.ts'
import { summarizePreflight } from './assembly.ts'
import { formatDuration, predictRenderMs } from '../media/render-predict.ts'
import { inspectProjectPackage } from '../workbench/package.ts'
import { renderOverview } from '../media/render-registry.ts'
import { reportAssetUsage } from '../workbench/usage.ts'
import { sizeReport } from '../workbench/size-report.ts'
import { projectStats } from '../workbench/project-stats.ts'
import { estimateExport, formatBytes } from '../workbench/estimate.ts'
import type { Context } from '@deepseek-ai/cordis'
// Type-only: pulls the host connection merge (`ctx.connection`) and the handler signature.
import type { ConnectionRpcHandler, HostConnectionRpc } from '@deepseek-ai/dsh-client-connection'
import { groupRenderSets, retryError } from '../media/render-registry.ts'
import { PLUGIN_VERSION } from '../version.ts'
import { WORKBENCH_RPC_CHANNEL, type PluginUpdateStatus, type WorkbenchHealth, type WorkbenchOptions } from '../workbench-contract.ts'
import { checkForUpdate } from './update-check.ts'
import type { RevealResult } from './reveal.ts'
import { callGatewayText, callGatewayVision, imageDataURI, type GatewayContentPart, type GatewayTextCredentials } from './gateway-text.ts'
import {
  IMAGE_SIZE_OPTIONS, IMAGE_STYLE_OPTIONS, MAX_VIDEO_DURATION,
  MIN_VIDEO_DURATION, PROVIDERS, VIDEO_ASPECT_RATIOS,
  VIDEO_MODEL_DEFAULT_RESOLUTION, VIDEO_MODEL_RESOLUTIONS, VIDEO_RESOLUTIONS,
} from '../runtime-defaults.ts'
import type { WorkbenchStore } from '../workbench/store.ts'
import {
  PUBLISH_PLATFORM_REV, buildPublishFileName, buildPublishMeta,
  normalizePublishRequest, resolvePlatform,
} from '../workbench/publish-spec.ts'
import type { RenderPublishOptions } from '../media/render.ts'
import { listOutputs, mediaKindOf, renameGeneratedOutput, type OutputFile } from '../workbench/outputs.ts'
import { dirname, join, resolve, sep } from 'node:path'
import { mkdir, stat, unlink, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { probeFfmpeg } from '../media/ffmpeg.ts'
import { detectBeatsFromFile } from '../media/beat-detect.ts'
import { anchorQcIssue, inspectExportQc, QC_MAX_ASSETS } from '../media/export-qc.ts'
import { probeMediaSpec } from '../media/render.ts'
import { planRetention } from '../media/retention.ts'
import { EXPORT_PRESETS } from '../workbench/presets.ts'
import { DEFAULT_CLIP_DURATION_MS, positiveDurationMs } from '../workbench/clip-duration.ts'
import { buildPublishPackage, extractCoverCandidates, isInsideOutputs, openStudioUrl, type PublishPackageDeskMeta } from './publish-desk.ts'
import {
  DEFAULT_PUBLISH_CDP_ENDPOINT, listPublishCdpTargets, runOneClickPublish,
  type PublishCdpPhase, type PublishCdpProgressEvent, type OneClickStep,
} from './publish-cdp.ts'
import type { PublishAssistMode, PublishCopy } from '../workbench/publish-desk.ts'
import { readPublishRecords, removePublishRecord, savePublishRecord } from '../workbench/publish-ledger.ts'
import { checkInlineTimelineBounds, findClipOverruns, validateTimeline } from '../workbench/validate.ts'
import type { TimelineRecord } from '../workbench/timeline.ts'
import type { RenderJob } from '../media/render-registry.ts'
import { timelineDurationMs } from '../workbench/timeline.ts'
import { exportProjectPackage, exportResourcePackage, importProjectPackage, importResourcePackage } from '../workbench/package.ts'
import { buildLocalSyncSnapshot, readSyncBase, writeSyncBase } from '../workbench/project-sync-local.ts'
import type { GenerationRegistry } from '../workbench/cancel.ts'
import type { GenerationTool, WorkflowRunner } from '../workbench/runner.ts'
import { BackgroundJobManager } from '../workbench/background-job-manager.ts'
import { MediaTaskCancelledError, MediaTaskScheduler } from '../workbench/media-task-scheduler.ts'
import {
  BACKGROUND_JOB_STATUSES, isBackgroundEndpoint,
  type BackgroundJobRecord, type BackgroundJobStatus, type BackgroundJobSummary,
} from '../workbench/background-jobs.ts'
import type { RenderRegistry } from '../media/render-registry.ts'
import {
  normalizeMediaKind, normalizeProjectName, normalizeResourceKind,
  normalizeResourceName, WORKBENCH_SCHEMA_VERSION, type GenerationJob,
  type GenerationJobItem, type GenerationJobReview, type GenerationJobSlice, describeRoleCards,
  type MotionKeyframe, type ResourceKind, type ResourceRecord,
} from '../workbench/records.ts'
import type { EpisodeRecord, EpisodeRefAction, EpisodeRefInput, SegmentInput, SegmentRecord, SegmentRef, ShotBeat, ShotFrame } from '../workbench/episodes.ts'
import { distributeDurationToShots, normalizeEpisodeCard, normalizeShotBeats, withShotFieldFallback } from '../workbench/episodes.ts'
import { checkRhythm, type RhythmReport } from '../workbench/rhythm-check.ts'
import { splitDialogue } from '../workbench/dub-lines.ts'
import { autoLinkResourceRefs } from '../workbench/auto-link.ts'
import { frameAssets, prepareShotDefaults, shotDefaultText } from '../workbench/shot-defaults.ts'
import { buildSplitInput, parseSplitProposals, SCRIPT_SPLIT_SYSTEM, SCRIPT_SPLIT_SYSTEM_EXACT } from '../workbench/script-split.ts'
import {
  DEFAULT_PLAN_EPISODES, DEFAULT_PLAN_SEGMENTS, DEFAULT_PLAN_SHOTS,
  DEFAULT_PLAN_SHOT_SEC, MIN_AI_SHOT_SEC, MAX_AI_SHOT_SEC,
  buildCountSuggestionPrompt, buildEpisodePlanPrompt, parseCountSuggestion,
  parseEpisodePlan, planEpisodesByRules, type EpisodePlanEpisode,
  type EpisodePlanRequest, type EpisodePlanSegment, type EpisodePlanShot,
  MAX_PLAN_EPISODES, MAX_PLAN_SEGMENTS, MAX_PLAN_SHOTS,
  autoCountsForScript, buildOutlinePrompt, buildGapPatchPrompt,
  normalizeEpisodeTargetSec, outlineEpisodesByRules, parseEpisodeOutline,
  sliceScriptByOutline, splitScriptForPlanning, type EpisodeOutlineItem,
} from '../workbench/episode-plan.ts'
import { dedupeSegmentsByCoverage, freshPatchSegments, highlightsRule, inspectEpisodeMarkers, isHighlightClaimed, missingParagraphs, missingStoryCoverage, paragraphCoverageRule, sliceScriptByEpisodes, titleWithEpisodeNumber } from '../workbench/episode-slice.ts'
import { enforceRoleAppearance, inferRoleAppearanceFromPlan } from '../workbench/role-appearance.ts'
import { buildSceneAnchors, enforceSceneAnchors, resolveSceneNames, sceneAnchorRule, sceneManifestRule } from '../workbench/scene-anchor.ts'
import {
  buildExtractPrompt, parseExtractItems, sceneKey, type ExtractCategory,
  type ExtractItem,
} from '../workbench/entity-extract.ts'
import { mapWithConcurrency } from '../workbench/concurrency.ts'
import { requestedSkillIds, resolveSkillStack, type SkillStackResolution } from '../workbench/skill-compose.ts'
import type { StoryboardShot } from '../workbench/storyboard.ts'
import type { StoryboardEntityLibrary } from '../workbench/storyboard-plan.ts'
import { planStoryboardWithModel, replanStoryboardShot, type StoryboardModelCaller } from './storyboard-llm.ts'
import { extractScriptBytes, readScriptFile } from './script-import.ts'
import { BlockAssembler, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, GenerateOptions, LlmRuntime } from '@deepseek-ai/dsh-llm'
import type { AttachmentStore } from '@deepseek-ai/dsh-attachment'
import { saveImageAttachment } from '../media.ts'

export { WORKBENCH_RPC_CHANNEL }
export type { WorkbenchHealth }

/**
 * What happened when this process tried to register the channel.
 *
 * The failure this surfaces is worth stating plainly: `connection.rpc.handle()`
 * registers its web route on the **context that read the service**, so a caller
 * whose context cannot see `webServer` makes the registration throw — and all the
 * browser half ever sees is `HTTP 405`. Recording it here (and serving it from
 * `/image-video/status`) turns that silent 405 into a readable fact.
 */
export interface WorkbenchRpcStatus {
  /** Channel the workbench registers under. */
  readonly channel: string
  /** `true` once the web route exists. */
  readonly registered: boolean
  /** `true` while the plugin is still waiting for the deferred injects. */
  readonly awaiting: boolean
  /** 注册成功走的是哪条路径：`raw` = 未代理 service，`public` = `connection.rpc.handle`。 */
  readonly via?: 'raw' | 'public'
  /** Registration failure message, when it threw. */
  readonly error?: string
}

let status: WorkbenchRpcStatus = { channel: WORKBENCH_RPC_CHANNEL, registered: false, awaiting: false }

/** Read the host-side registration state (served by `/image-video/status`). */
export function workbenchRpcStatus(): WorkbenchRpcStatus {
  return status
}

/** Host facts the channel answers with, plus the store behind the project API. */
/** 批量登记/导入的单次上限（防一次性放大）。 */
const MAX_BULK_ATTACH = 200

/**
 * 解析生成产物的命名上下文：当前剧集名 + 选中集数。
 * 项目已被删除时返回 undefined，让产物保持生成工具的原始文件名。
 */
async function resolveOutputNaming(
  store: WorkbenchStore,
  projectId: string,
  episodeId: string | undefined,
): Promise<{ projectName: string; episodeNo?: number } | undefined> {
  const project = (await store.listProjects()).find(candidate => candidate.id === projectId)
  if (project === undefined) return undefined
  if (episodeId === undefined) return { projectName: project.name }
  const episode = (await store.listEpisodes(projectId)).find(candidate => candidate.id === episodeId)
  return episode === undefined ? { projectName: project.name } : { projectName: project.name, episodeNo: episode.no }
}

export interface WorkbenchRpcDeps {
  /** Configured provider name (`threevideo` | `wanx` | `minimax` | `seedance`). */
  provider: string
  /** Resolved absolute output directory. */
  outputsDir: string
  /** Projects, assets, resources and the task ledger (phase 2). */
  store: WorkbenchStore
  /** In-flight generations the workbench may cancel. */
  registry: GenerationRegistry
  /** 图运行器（`T4-4`）。 */
  runner: WorkflowRunner
  /** 导出任务表（`T5-5`）。 */
  renders: RenderRegistry
  /**
   * 媒体生成排队器：缺省时 `media/generate` 保持原来的直接开跑（测试宿主
   * 可以不带并发队列）；插件运行时由 index 注入，页面切走也不影响排队。
   */
  readonly mediaTasks?: MediaTaskScheduler
  /**
   * 通用后台任务调度器。缺省时由 {@link createWorkbenchHandler} 自己建一个
   * （挂在本 handler 的 store 上），`background/*` 端点始终可用。
   */
  background?: BackgroundJobManager
  /**
   * 生成适配器（`A145`）：与对话里的 `generate_image` / `generate_video` **是同一对工具**
   * （由 index 用 `proxyTool` 注入），所以参数语义、计费口径、账本与取消完全一致。
   * 缺省时不提供 `media/generate`（测试宿主可以不带生成能力）。
   */
  readonly generate?: { readonly image: GenerationTool; readonly video: GenerationTool }
  /** 素材探测缓存（`A77`；未注入时退回每次直连探测）。 */
  probeCache?: { get: (file: string) => Promise<{ width?: number; height?: number; fps?: number; durationMs?: number; hasAudio: boolean } | undefined> }
  /** 诊断收集器（`A9`）；缺省时端点返回空错误列表。 */
  readonly diagnostics?: { snapshot: () => { errors: readonly unknown[]; errorCount: number } }
  /**
   * 语音服务（TTS / 语音克隆 / 长文本异步）：缺省表示宿主没装配语音
   * （`voice/status` 会如实说明原因，不会假装可用）。
   */
  readonly voice?: TtsService
  /**
   * 语音转写服务（ASR）：缺省表示宿主没装配转写
   * （`media/transcribe` 会如实报「未装配」，不会退回假字幕）。
   */
  readonly asr?: AsrService
  /** 生效默认值视图（`T2-11`）；缺省时不带该字段。 */
  defaults?: () => Record<string, string | number | null>
  /**
   * 生效默认模型（图片 / 视频各一个）：配置显式值优先，否则服务商内置默认。
   * 界面用它回答"不选模型时到底会用哪个"，而不是只写一个「自动」（`T2-11`：
   * 模型名由宿主下发，客户端不内置）。
   */
  defaultModels?: () => { readonly image?: string; readonly video?: string; readonly resolution?: string }
  /** 在系统文件管理器里打开本地产物目录（人工清理用；缺省时界面只显示路径）。 */
  revealOutputs?: () => Promise<RevealResult>
  /** 在系统文件管理器里定位并选中某个产物文件（缺省时界面退回只显示路径）。 */
  revealFile?: (file: string) => Promise<RevealResult>
  /** 在系统文件管理器里打开技能目录（缺省时界面只显示路径）。 */
  revealPath?: (directory: string) => Promise<RevealResult>
  /** 唤起系统默认浏览器打开平台创作页（可注入替身，生产缺省用白名单实现）。 */
  readonly openStudio?: typeof openStudioUrl
  /**
   * `P2-5.4`：只读探测宿主 `browserUse` 服务是否有已注册 provider。
   * 注册时惰性包一层 `ctx.get('browserUse')`（失败返回 undefined），**绝不写进插件顶层必需 inject**，
   * 否则宿主未装 browser-use 时整个工作台都加载不了。
   */
  readonly browserUse?: () => { readonly providerName?: string } | undefined
  /** 双技能库（缺省时按工作台数据目录惰性创建）。 */
  skills?: SkillLibrary
  /** 现场探测服务商模型目录（`GET /models`）；缺省时能力卡只能标「无法校验」。 */
  probeModels?: () => Promise<ModelRegistryProbe>
  /**
   * 网关 OpenAI 兼容文本调用所需的端点与凭证；缺省时网关文本模型不并入下拉。
   * 与生图/生视频共用同一账号凭证，交由 `callGatewayText` 调用 `/chat/completions`。
   */
  readonly gatewayText?: () => Promise<GatewayTextCredentials | undefined>
  /** 网关服务商名（如 threevideo）；llm/models 用它标记走网关文本调用的模型。 */
  readonly gatewayProvider?: string
  /**
   * rea-video 本地 CLI（可选）：提取提示词的深度逆向模式使用。
   * 缺省时不做 CLI 取证，只按模型同口径分析。
   */
  reaVideo?: { readonly command?: string; readonly vlm?: boolean }
  /**
   * video-downloader（kangarooking-skills）本地脚本：提取提示词页 URL 视频源用。
   * `script` 留空自动查找；`python` 为解释器；`quality` 为平台下载画质偏好。
   */
  videoDownloader?: { readonly script?: string; readonly python?: string; readonly quality?: string }
  /** 逐字段来源（override / settings / none）；缺省时不带该字段，界面也就不标来源。 */
  defaultSources?: () => NonNullable<WorkbenchHealth['defaultsSources']>
  /** 默认值编辑器的可选项；缺省时不带该字段。 */
  options?: () => WorkbenchOptions
  /**
   * 文本模型服务（`ctx.llm`）：剧本自动拆段用。
   * 缺省时 `llm/models` 与 `episodes/split` 如实报错，界面降级为手动加段。
   */
  readonly llm?: LlmRuntime
  /**
   * 提示词辅助 skill 管道（三个内置 skill + 云端/工作台技能库）。
   * 缺省时 `prompt-skills/list` 返回空列表；没选技能时工具不加载任何技能。
   */
  readonly promptSkills?: PromptSkillService
  /**
   * 附件服务（`ctx.attachments`）：把引用的图片 / 视频帧交给文本模型提取提示词。
   * 缺省时选模型提取会如实报错；不选模型仍可退回宿主视觉适配器。
   */
  readonly attachments?: AttachmentStore
  /**
   * 版本检查的注入点（`update/check`）：缺省用 {@link checkForUpdate} 真打 registry，
   * 测试用它给确定答案，避免用例依赖外网。
   */
  readonly updateStatus?: (force: boolean) => Promise<PluginUpdateStatus>
  /**
   * 读「登录 www」的 access token（`review/upload` 建包要 `jwtAuth`）。
   * 缺省时按未登录处理并明确报错——审片链路不再有「悄悄 401」这条路。
   */
  readonly reviewAuth?: () => Promise<string | undefined>
  /**
   * 云端技能库地址与 fetch 注入点（B3）。缺省走 `DSH_SKILL_LIBRARY_BASE_URL` /
   * `DSH_REVIEW_BASE_URL` / 内置域名与全局 fetch；测试用注入钉住 endpoint/payload。
   */
  readonly cloudBaseUrl?: string
  readonly cloudFetch?: typeof fetch
}

/**
 * 默认值编辑器的可选项：直接复用协议层的白名单，避免界面允许值与被拒值分叉。
 *
 * 服务端下发而不是客户端内置——浏览器包里出现服务商名会被
 * `tests/client-no-hardcoding.test.ts` 判为部署配置泄漏（`T2-11`）。
 * @returns 与协议层校验同源的下拉选项。
 */
export function workbenchOptions(): WorkbenchOptions {
  // 每模型时长范围取自能力卡（单一真源），前端快速生成/默认值的时长下拉随所选模型切换
  const videoDurationOptions: Record<string, { min: number; max: number }> = {}
  for (const card of modelCards('video')) {
    if (card.duration === undefined) continue
    videoDurationOptions[card.id] = { min: card.duration.minSec, max: card.duration.maxSec }
  }
  return {
    // minimax 只有视频能力，不作为图片服务商选项
    imageProviders: PROVIDERS.filter(provider => provider !== 'minimax'),
    videoProviders: [...PROVIDERS],
    imageSizes: IMAGE_SIZE_OPTIONS,
    imageStyles: IMAGE_STYLE_OPTIONS.filter(option => option.id !== '').map(option => option.id),
    videoAspectRatios: [...VIDEO_ASPECT_RATIOS],
    videoDuration: { min: MIN_VIDEO_DURATION, max: MAX_VIDEO_DURATION },
    videoDurationOptions,
    // 分辨率：每模型三档 + 默认值，都从宿主事实推导，浏览器包不内置模型名（T2-11）。
    // 旧字段 videoResolutions/videoResolutionModels 保留给旧调用方；新界面优先按模型查 map。
    videoResolutions: [...VIDEO_RESOLUTIONS],
    videoResolutionModels: Object.keys(VIDEO_MODEL_RESOLUTIONS),
    videoResolutionOptions: VIDEO_MODEL_RESOLUTIONS,
    videoResolutionDefaults: VIDEO_MODEL_DEFAULT_RESOLUTION,
  }
}

/**
 * Build the channel handler.
 * @param deps - host facts the answers are built from.
 * @returns the connection RPC handler.
 */
/**
 * Lazily built export history bound to the workbench data directory.
 * @param deps - handler dependencies.
 * @returns shared history instance.
 */
/**
 * 把「一键流水线」的编排请求变成一张已保存的工作流（`P0-2`）。
 *
 * 复用：分镜拆解 `planStoryboard`（A-7）+ 画布执行器；本函数只做装配与落库。
 * 风格约束默认取项目里第一条 `style` 资源的 note（用户不用重复填）。
 * @param deps - RPC 依赖（store 等）。
 * @param payload - RPC 载荷（projectId / script / 选项）。
 * @returns 已保存的工作流 id 与编排诊断。
 * @throws {Error} 剧本为空、项目未知、或严格模式下缺物料。
 */
async function composePipeline(
  deps: WorkbenchRpcDeps,
  payload: unknown,
  signal?: AbortSignal,
): Promise<{
  workflowId: string
  name: string
  mode: string
  shots: number
  nodes: number
  warnings: string[]
  missingResources: string[]
  matchedResources: Array<{ name: string; resourceId: string; kind: string }>
  /** `B5`：逐镜明细（时长 / 提示词），界面据此做"可编辑分镜"；旧宿主没有该字段。 */
  shotDetails: Array<{ index: number; shot: string; duration: number; imagePrompt: string; videoPrompt: string }>
  /** `B-20`：分镜是谁拆的（`model` = 文本模型，`rules` = 规则拆解）。 */
  source: 'model' | 'rules'
  /** `B-20`：模型拆出的实体库（局部重拆时客户端原样回传）。 */
  entities?: StoryboardEntityLibrary
}> {
  const projectId = text(payload, 'projectId')
  const script = text(payload, 'script')
  const resources = await deps.store.listResources(projectId)
  const styleResource = resources.find(resource => resource.kind === 'style' && (resource.note ?? '') !== '')
  const rawMode = field(payload, 'mode')
  const mode = rawMode === 'text-to-video' || rawMode === 'video-to-video' || rawMode === 'image-to-video' ? rawMode : undefined
  const options: PipelineOptions = {
    ...mode === undefined ? {} : { mode },
    ...optionalNumber(payload, 'shots') === undefined ? {} : { shots: optionalNumber(payload, 'shots') as number },
    ...optionalText(payload, 'imageModel') === undefined ? {} : { imageModel: optionalText(payload, 'imageModel') as string },
    ...optionalText(payload, 'videoModel') === undefined ? {} : { videoModel: optionalText(payload, 'videoModel') as string },
    ...optionalText(payload, 'ratio') === undefined ? {} : { ratio: optionalText(payload, 'ratio') as string },
    ...optionalNumber(payload, 'duration') === undefined ? {} : { duration: optionalNumber(payload, 'duration') as number },
    ...field(payload, 'strictResources') === true ? { strictResources: true } : {},
    // `B5`：用户在界面改过的逐镜时长（下标对应分镜）；脏值由域层兜底
    ...Array.isArray(field(payload, 'shotDurations'))
      ? {
        shotDurations: (field(payload, 'shotDurations') as unknown[])
          .filter((entry): entry is number => typeof entry === 'number' && Number.isFinite(entry)),
      }
      : {},
    // `B2` 视频生视频（复刻）：参考视频路径
    ...optionalText(payload, 'referenceVideo') === undefined ? {} : { referenceVideo: optionalText(payload, 'referenceVideo') as string },
    ...optionalText(payload, 'styleNote') === undefined
      ? styleResource?.note === undefined ? {} : { styleNote: styleResource.note }
      : { styleNote: optionalText(payload, 'styleNote') as string },
  }
  // `B-18`：显式挑选的物料 id（可选；不给就走剧本自动匹配）
  const rawResourceIds = field(payload, 'resourceIds')
  const resourceIds = Array.isArray(rawResourceIds)
    ? rawResourceIds.filter((entry): entry is string => typeof entry === 'string' && entry !== '')
    : undefined
  // `B-20`：选了文本模型就让模型拆分镜；失败如实回落规则拆解并写进诊断
  const warnings: string[] = []
  const choice = optionalModelChoice(payload)
  const skill = await resolveEndpointSkills(deps, payload, CREATIVE_SKILL_KINDS, warnings)
  if (skill.prompt !== undefined && choice === undefined) {
    warnings.push('技能只在文本模型拆解时生效：本次用规则拆解，技能未应用')
  }
  if (choice === undefined) warnings.push('未选择文本模型：本次用规则拆解')
  let planned: readonly PipelineShot[] | undefined
  let entities: StoryboardEntityLibrary | undefined
  if (choice !== undefined) {
    try {
      const caller = await createStoryboardCaller(deps, choice.provider, choice.model, signal)
      if (caller === undefined) throw new WorkbenchHostError('HOST_NO_TEXT_MODEL_SERVICE')
      const modelPlan = await planStoryboardWithModel(caller, {
        script,
        ...options.shots === undefined ? {} : { shots: options.shots },
        ...skill.prompt === undefined ? {} : { skillPrompt: skill.prompt },
        ...signal === undefined ? {} : { signal },
      })
      const duration = options.duration ?? DEFAULT_SHOT_DURATION
      planned = modelPlan.shots.map((shot, index) => ({
        index: index + 1,
        shot: shot.shot,
        duration,
        imagePrompt: shot.imagePrompt,
        videoPrompt: shot.videoPrompt,
      }))
      entities = modelPlan.library
    } catch (error) {
      warnings.push(`文本模型拆解失败：${error instanceof Error ? error.message : String(error)}；已回落到规则拆解`)
    }
  }
  const draft = planPipeline({
    script,
    options: resourceIds === undefined ? options : { ...options, resourceIds },
    resources: resources.map(resource => ({
      id: resource.id, kind: resource.kind, name: resource.name,
      ...resource.note === undefined ? {} : { note: resource.note },
    })),
    ...planned === undefined ? {} : { planned },
  })
  const stored = await deps.store.saveWorkflow({
    projectId,
    name: draft.name,
    nodes: draft.nodes,
    edges: draft.edges,
  })
  return {
    workflowId: stored.id,
    name: stored.name,
    mode: draft.mode,
    shots: draft.diagnostics.shots,
    nodes: draft.diagnostics.nodes,
    warnings: [...warnings, ...draft.diagnostics.warnings],
    missingResources: [...draft.diagnostics.missingResources],
    matchedResources: draft.diagnostics.matchedResources.map(entry => ({ ...entry })),
    // `shots` 这个字段历史上是"分镜数"（number），不能占用；逐镜明细单独给
    shotDetails: draft.shots.map(shot => ({ ...shot })),
    source: planned === undefined ? 'rules' : 'model',
    ...entities === undefined ? {} : { entities },
  }
}

function exportHistoryFor(deps: WorkbenchRpcDeps): ExportHistory {
  return new ExportHistory({ directory: dirname(deps.outputsDir) })
}

/** 发布记录账本目录：优先 workbench 数据目录，老布局退回 outputs 父目录。 */
function publishLedgerDir(deps: WorkbenchRpcDeps): string {
  return deps.store?.directory ?? dirname(deps.outputsDir)
}

/**
 * Lazily built prompt library bound to the workbench data directory.
 * @param deps - handler dependencies.
 * @returns shared library instance.
 */
function promptLibraryFor(deps: WorkbenchRpcDeps): PromptLibrary {
  return new PromptLibrary({
    directory: deps.store.directory,
    // 老版本写在 outputs 父目录；升级后读得到、改一次就迁到 workbench 目录。
    legacyDirectory: dirname(deps.outputsDir),
  })
}

/** 每个 handler 实例一份技能库，避免每次端点调用都重新读索引。 */
const skillLibraries = new WeakMap<WorkbenchRpcDeps, SkillLibrary>()

/**
 * Lazily built skill library bound to the workbench data directory.
 * @param deps - handler dependencies.
 * @returns shared library instance.
 */
function skillLibraryFor(deps: WorkbenchRpcDeps): SkillLibrary {
  const existing = deps.skills ?? skillLibraries.get(deps)
  if (existing !== undefined) return existing
  const created = new SkillLibrary({ directory: deps.store.directory })
  skillLibraries.set(deps, created)
  return created
}

/**
 * 读技能包内容：桌面壳给本地路径，网页给 base64（浏览器拿不到真实路径）。
 *
 * JSON 解析失败要给"这不是合法 JSON"，而不是把 `SyntaxError` 原样抛给界面——
 * 用户看到 `Unexpected token < in JSON at position 0` 根本不知道发生了什么
 * （常见于把 HTML 错误页当成包下载下来）。
 * @param payload - RPC 载荷。
 * @returns 解析后的包内容。
 * @throws {Error} 两者都没给、文件读不到或不是合法 JSON 时。
 */
async function readSkillPackPayload(payload: unknown): Promise<unknown> {
  const base64 = optionalText(payload, 'base64')
  const raw = base64 === undefined || base64 === ''
    ? await readFile(text(payload, 'path'), 'utf8')
    : Buffer.from(base64, 'base64').toString('utf8')
  try {
    return JSON.parse(raw)
  } catch (error) {
    throw new Error(`技能包不是合法 JSON：${error instanceof Error ? error.message : String(error)}`)
  }
}

/** 云端技能库地址：与审片共用域名，允许环境变量覆盖（测试也可直接注入 deps）。 */
function cloudBaseUrl(deps: WorkbenchRpcDeps): string {
  return deps.cloudBaseUrl ?? process.env.DSH_SKILL_LIBRARY_BASE_URL
    ?? process.env.DSH_REVIEW_BASE_URL ?? DEFAULT_REVIEW_BASE_URL
}

/** 云端技能库登录态：复用审片用的 www token，没有就明确报错，不静默 401。 */
async function cloudBearer(deps: WorkbenchRpcDeps): Promise<string> {
  const bearer = deps.reviewAuth === undefined ? undefined : await deps.reviewAuth()
  if (bearer === undefined || bearer.trim() === '') {
    throw new WorkbenchHostError('HOST_NOT_SIGNED_IN_CLOUD_SKILLS')
  }
  return bearer
}

/**
 * 云端散条技能清单按登录态缓存一份（B6）。
 *
 * 服务端一次给回全部条目且正文很长（当前 907 条约 11MB）；切分类、搜索、单条导入
 * 都从这份缓存取，不在宿主进程里反复拉。换账号必须重拉——旧账号可见的条目不能
 * 借给新账号用。`force` 只用于面板的「刷新」，拉取失败时旧缓存原样留着。
 */
interface CloudDefinitionCache {
  readonly bearer: string
  readonly definitions: readonly CloudDefinition[]
  readonly bySlug: ReadonlyMap<string, CloudDefinition>
}
const cloudDefinitionCaches = new WeakMap<WorkbenchRpcDeps, CloudDefinitionCache>()

async function cachedCloudDefinitions(
  deps: WorkbenchRpcDeps,
  signal: AbortSignal | undefined,
  force = false,
): Promise<CloudDefinitionCache> {
  const bearer = await cloudBearer(deps)
  const cached = cloudDefinitionCaches.get(deps)
  if (!force && cached?.bearer === bearer) return cached
  const definitions = await listCloudDefinitions({
    baseUrl: cloudBaseUrl(deps),
    bearer,
    ...deps.cloudFetch === undefined ? {} : { fetch: deps.cloudFetch },
    ...signal === undefined ? {} : { signal },
  })
  const next: CloudDefinitionCache = {
    bearer,
    definitions,
    bySlug: new Map(definitions.map(entry => [entry.slug, entry])),
  }
  cloudDefinitionCaches.set(deps, next)
  return next
}

/** 云项目复用同一登录态，但文案要说清是项目同步，不能报成技能库。 */
async function projectCloudBearer(deps: WorkbenchRpcDeps): Promise<string> {
  const bearer = deps.reviewAuth === undefined ? undefined : await deps.reviewAuth()
  if (bearer === undefined || bearer.trim() === '') {
    throw new WorkbenchHostError('HOST_NOT_SIGNED_IN_CLOUD_SYNC')
  }
  return bearer
}

/** 云项目的注入边界：baseUrl/fetch 与技能库共用，token 走同一份登录态。 */
async function projectCloudRequest(deps: WorkbenchRpcDeps, signal?: AbortSignal) {
  return {
    baseUrl: cloudBaseUrl(deps),
    bearer: await projectCloudBearer(deps),
    ...deps.cloudFetch === undefined ? {} : { fetch: deps.cloudFetch },
    ...signal === undefined ? {} : { signal },
  }
}

/**
 * 审核 / 晋升之后回给界面的包状态。
 *
 * 只带"状态变了没"这一组字段：审核不改名字与版本，界面上要更新的只有状态 chip。
 */
function reviewResultView(pack: CloudPackSummary): {
  id: string
  slug: string
  name: string
  version: string
  visibility: string
  status?: string
  reviewNote?: string
} {
  return {
    id: pack.id,
    slug: pack.slug,
    name: pack.name,
    version: pack.version,
    visibility: pack.visibility,
    ...pack.status === undefined ? {} : { status: pack.status },
    ...pack.reviewNote === undefined ? {} : { reviewNote: pack.reviewNote },
  }
}

/** 评论文件体积上限：正常一包评论几百 KB 就够，8 MB 之外基本是拿错文件了。 */
const MAX_REVIEW_FILE_BYTES = 8 * 1024 * 1024

/**
 * 读评审人带回来的评论文件（桌面壳给真实路径）。
 * @param path - 用户给的路径。
 * @returns 文件原文。
 * @throws {Error} 读不到、不是文件或超过体积上限时（如实说原因，不静默当空评论）。
 */
async function readNotesFile(path: string): Promise<string> {
  const info = await stat(path).catch(() => undefined)
  if (info === undefined || !info.isFile()) throw new Error(`读不到评论文件：${path}`)
  if (info.size > MAX_REVIEW_FILE_BYTES) {
    throw new Error(`评论文件 ${info.size} 字节，超过 ${MAX_REVIEW_FILE_BYTES} 字节上限`)
  }
  return readFile(path, 'utf8')
}

/**
 * 解码网页壳传来的评论文本（浏览器读不到本地文件，只能把内容塞进载荷）。
 * @param base64 - base64 文本。
 * @returns 文件原文。
 * @throws {Error} 超过体积上限时。
 */
function decodeNotesBase64(base64: string): string {
  const decoded = Buffer.from(base64, 'base64')
  if (decoded.byteLength > MAX_REVIEW_FILE_BYTES) {
    throw new Error(`评论文本 ${decoded.byteLength} 字节，超过 ${MAX_REVIEW_FILE_BYTES} 字节上限`)
  }
  return decoded.toString('utf8')
}

/**
 * 读渲染时落盘的审片清单（`<基名>.review.json` 边车文件）。
 *
 * 上传必须以**渲染时那份清单**为准：它记录的锚点与时长是那版画面的，用「现在的时间轴」
 * 重算一遍再配上旧视频，评审人就会在错的位置上写意见（而且一切看起来都正常）。
 * @param path - 边车文件路径。
 * @returns 清单；读不到或形状不对时 `undefined`（调用方退回重算并如实提示）。
 */
async function readReviewSidecar(path: string): Promise<ReviewManifest | undefined> {
  const content = await readFile(path, 'utf8').catch(() => undefined)
  if (content === undefined) return undefined
  try {
    const parsed = JSON.parse(content) as Partial<ReviewManifest>
    if (parsed.kind !== 'review-package' || !Array.isArray(parsed.targets)) return undefined
    return parsed as ReviewManifest
  } catch {
    return undefined
  }
}

/**
 * 把一条已完成的审片包渲染传上服务器，换一条链接。
 *
 * 三个判断点，都是「看起来能跑、坏了很难查」的那类：
 * - **清单以渲染时的边车文件为准**（见 {@link readReviewSidecar}）；读不到才退回重算并写进 `warnings`。
 * - **字幕以同名 `.srt` 文件是否存在为准**，不按当前时间轴有没有字幕片段判断——那可能在渲染之后又改了。
 * - **评论取当前的**（不走边车）：上一轮的意见要带给评审人当上下文，而「已处理」状态由上传模块剥掉。
 * @param deps - 宿主依赖。
 * @param input.timeline - 要发出去的时间轴。
 * @param input.project - 所属项目。
 * @param input.job - 已完成的渲染任务（必须带 `.review.json` 边车与 `outputPath`）。
 * @param input.baseUrl - 审片服务地址（缺省走环境变量或内置域名）。
 * @returns 链接 + 上传明细 + 需要如实告知的偏差。
 */
async function shareReview(deps: WorkbenchRpcDeps, input: {
  timeline: TimelineRecord
  project: { id: string; name: string }
  job: RenderJob
  baseUrl?: string
  /** www 登录态 token：建包端点要 jwtAuth，评审人读与留言仍公开。 */
  bearer?: string
}): Promise<Record<string, unknown>> {
  const proxyPath = input.job.outputPath
  if (proxyPath === undefined) throw new WorkbenchHostError('HOST_REVIEW_NO_PROXY_PATH')
  const notes = await deps.store.listReviewNotes(input.timeline.id)
  const warnings: string[] = []
  const sidecar = input.job.sidecarPath === undefined
    ? undefined
    : await readReviewSidecar(input.job.sidecarPath)
  if (sidecar === undefined) {
    warnings.push('渲染时的审片清单已不在，锚点按当前时间轴重算：若这期间改过剪辑，评审人的评论可能与画面对不上')
  }
  const base = sidecar ?? buildReviewManifest({
    timeline: input.timeline,
    project: { id: input.project.id, name: input.project.name },
    fileName: buildReviewFileName({ projectName: input.project.name, timelineName: input.timeline.name }),
  })
  // 评论是「此刻的」，锚点与时长是「渲染那版画面的」：两者各取权威来源
  const manifest: ReviewManifest = { ...base, notes }
  const subtitlePath = proxyPath.replace(/\.[^./\\]+$/, '.srt')
  const hasSubtitle = (await stat(subtitlePath).catch(() => undefined))?.isFile() === true
  const uploaded = await uploadReviewPackage({
    baseUrl: input.baseUrl ?? process.env.DSH_REVIEW_BASE_URL ?? DEFAULT_REVIEW_BASE_URL,
    ...input.bearer === undefined ? {} : { bearer: input.bearer },
    manifest,
    proxyPath,
    ...hasSubtitle ? { subtitlePath } : {},
    notes,
  })
  const share: ReviewShare = {
    timelineId: input.timeline.id,
    reviewId: uploaded.reviewId,
    reviewUrl: uploaded.reviewUrl,
    fileName: manifest.proxy.fileName,
    targetCount: manifest.targets.length,
    noteCount: notes.length,
    createdAt: new Date().toISOString(),
  }
  const shares = await deps.store.saveReviewShare(share)
  return {
    share,
    shares,
    reviewUrl: uploaded.reviewUrl,
    reviewId: uploaded.reviewId,
    uploadedBytes: uploaded.uploadedBytes,
    subtitleUploaded: uploaded.subtitleUploaded,
    notesImported: uploaded.notesImported,
    notesSkipped: uploaded.notesSkipped,
    warnings,
  }
}

/**
 * 收集"已存在什么"，用于判冲突与决定工作流模板能不能落地。
 * @param deps - 宿主依赖。
 * @param projectId - 目标项目（缺省 = 没有打开项目，工作流模板会逐条拒收）。
 * @returns 已存在的 id / 名称。
 */
async function skillPackExistingFor(deps: WorkbenchRpcDeps, projectId: string | undefined) {
  const skills = await skillLibraryFor(deps).list()
  return {
    skillIds: skills.map(skill => skill.id),
    skillNames: skills.map(skill => skill.name),
    promptIds: (await promptLibraryFor(deps).list()).map(prompt => prompt.id),
    workflowNames: projectId === undefined
      ? []
      : (await deps.store.listWorkflows(projectId)).map(workflow => workflow.name),
    allowWorkflows: projectId !== undefined,
  }
}

/** 上游已解析好的合成正文：同一次生成链路内避免各步骤重复读库 / 重复告警。 */
function precomposedSkillPrompt(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined
  const value = (payload as Record<string, unknown>)['skillPrompt']
  return typeof value === 'string' ? value : undefined
}

/**
 * 创作类端点的合法技能类型。
 *
 * 界面各技能选择器统一读 `production` 库（9672251 起「技能下拉统一」，内置制作技能就在其中）；
 * 历史 `director` 技能仍允许，避免旧工程 / 旧草稿突然失效。`reverse` 不属于创作类。
 * kind 白名单写死在宿主，用户不能通过 payload 伪造。
 */
const CREATIVE_SKILL_KINDS: readonly SkillKind[] = ['production', 'director']

/**
 * 端点统一技能栈解析：按端点期望 kind 校验，跳过原因原地追加到 warnings。
 *
 * @param deps - RPC 依赖（技能库）。
 * @param payload - RPC 载荷（`skillIds` / `skillId`）。
 * @param kind - 端点期望的技能类型，用户不能伪造。
 * @param warnings - 调用方的警告汇总（原地追加）。
 * @param requiredLabel - 给出时表示「没有可用技能」必须报错（如提示词改写）。
 * @returns 合成正文、实际注入的技能与摘要。
 */
async function resolveEndpointSkills(
  deps: WorkbenchRpcDeps,
  payload: unknown,
  kind: SkillKind | readonly SkillKind[],
  warnings?: string[],
  requiredLabel?: string,
): Promise<SkillStackResolution> {
  const stack = await resolveSkillStack(skillLibraryFor(deps), payload, {
    kind,
    ...requiredLabel === undefined ? {} : { required: true, fallbackLabel: requiredLabel },
  })
  if (warnings !== undefined) warnings.push(...stack.warnings)
  return stack
}

/**
 * 剧本 / 富化端点的技能栈。
 *
 * 剧本 / 富化端点的技能栈（与其余创作类端点同一白名单：production + 历史 director）。
 */
async function resolveProductionSkillStack(
  deps: WorkbenchRpcDeps,
  payload: unknown,
  warnings: string[],
): Promise<SkillStackResolution> {
  return await resolveEndpointSkills(deps, payload, CREATIVE_SKILL_KINDS, warnings)
}

/** 需要让浏览器半边按 code 分支（如 409 冲突三选一）时，用这个错误保留 code 与附加数据。 */
class WorkbenchEndpointError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message)
    this.name = 'WorkbenchEndpointError'
  }
}

/** 一个 handler 实例对应的后台任务调度器（按 deps 对象挂，不污染传入对象/不冻结 getter）。 */
const backgroundManagers = new WeakMap<WorkbenchRpcDeps, BackgroundJobManager>()

/** 取 handler 的后台任务调度器；`background/*` 端点没有它时应报错而不是静默无效。 */
function backgroundManagerOf(deps: WorkbenchRpcDeps): BackgroundJobManager {
  const manager = deps.background ?? backgroundManagers.get(deps)
  if (manager === undefined) throw new WorkbenchHostError('HOST_BACKGROUND_SCHEDULER_MISSING')
  return manager
}

/** 列表视图：去掉 payload/result，轮询不需要把大结果反复搬过通道。 */
function summarizeBackgroundJob(job: BackgroundJobRecord): BackgroundJobSummary {
  return {
    schemaVersion: job.schemaVersion,
    id: job.id,
    kind: job.kind,
    lane: job.lane,
    endpoint: job.endpoint,
    status: job.status,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...job.summary === undefined ? {} : { summary: job.summary },
    ...job.projectId === undefined ? {} : { projectId: job.projectId },
    ...job.episodeId === undefined ? {} : { episodeId: job.episodeId },
    ...job.segmentId === undefined ? {} : { segmentId: job.segmentId },
    ...job.shotId === undefined ? {} : { shotId: job.shotId },
    ...job.origin === undefined ? {} : { origin: job.origin },
    ...job.dedupeKey === undefined ? {} : { dedupeKey: job.dedupeKey },
    ...job.startedAt === undefined ? {} : { startedAt: job.startedAt },
    ...job.finishedAt === undefined ? {} : { finishedAt: job.finishedAt },
    ...job.error === undefined ? {} : { error: job.error },
    ...job.errorCode === undefined ? {} : { errorCode: job.errorCode },
    ...job.errorDetails === undefined ? {} : { errorDetails: job.errorDetails },
    ...job.attempts === undefined ? {} : { attempts: job.attempts },
  }
}

/** 从请求载荷里取一句可展示的摘要（客户端只发 endpoint + payload）。 */
function backgroundSummaryFrom(endpoint: string, payload: unknown): string {
  if (typeof payload === 'object' && payload !== null) {
    const record = payload as Record<string, unknown>
    for (const key of ['prompt', 'script', 'text', 'name', 'title', 'path', 'packageDir', 'fileName', 'source', 'slug']) {
      const value = record[key]
      if (typeof value === 'string' && value.trim() !== '') {
        const line = value.replace(/\s+/gu, ' ').trim()
        return line.length > 72 ? `${line.slice(0, 72)}…` : line
      }
    }
    if (Array.isArray(record['paths'])) {
      const first = record['paths'].find((item): item is string => typeof item === 'string')
      if (first !== undefined) return first
    }
  }
  return endpoint
}

/** 从载荷里抄出项目 / 集 / 段 / 镜归属，列表可按项目过滤。 */
function backgroundMetaFrom(payload: unknown): {
  readonly projectId?: string
  readonly episodeId?: string
  readonly segmentId?: string
  readonly shotId?: string
} {
  if (typeof payload !== 'object' || payload === null) return {}
  const record = payload as Record<string, unknown>
  const pick = (key: string): string | undefined => {
    const value = record[key]
    return typeof value === 'string' && value !== '' ? value : undefined
  }
  const projectId = pick('projectId')
  const episodeId = pick('episodeId')
  const segmentId = pick('segmentId')
  const shotId = pick('shotId')
  return {
    ...projectId === undefined ? {} : { projectId },
    ...episodeId === undefined ? {} : { episodeId },
    ...segmentId === undefined ? {} : { segmentId },
    ...shotId === undefined ? {} : { shotId },
  }
}

/** 带 `dispose` 的 handler：注册方在解析/卸载时释放后台任务。 */
export type WorkbenchRpcHandler = ConnectionRpcHandler & { readonly dispose: () => void }

export function createWorkbenchHandler(deps: WorkbenchRpcDeps): WorkbenchRpcHandler {
  const ownsManager = deps.background === undefined
  const manager = deps.background ?? new BackgroundJobManager({
    store: deps.store,
    run: (endpoint, payload, signal) => answer(deps, endpoint, payload, signal),
  })
  if (ownsManager) backgroundManagers.set(deps, manager)
  const handler = (async (endpoint: string, payload: unknown, signal?: AbortSignal) => {
    try {
      const value = await answer(deps, endpoint, payload, signal)
      return { ok: true, value }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const explicit = error instanceof WorkbenchEndpointError ? error : undefined
      // 云端项目的错误码要原样穿信封：服务端 message 是写死的中文，浏览器只能靠 code
      // 换成本地文案（409 冲突已经单独包成 WorkbenchEndpointError，这里不抢它的 details）。
      const projectCloud = error instanceof ProjectCloudError ? error : undefined
      const hostError = error instanceof WorkbenchHostError ? error : undefined
      return {
        ok: false,
        error: {
          code: explicit?.code ?? projectCloud?.code ?? hostError?.code ?? (message.startsWith('unknown workbench endpoint') ? 'workbench/unknown-endpoint'
            : message.startsWith('invalid workbench payload') ? 'workbench/invalid-payload'
            : 'workbench/failed'),
          message,
          details: explicit?.details ?? {},
        },
      }
    }
  }) as unknown as WorkbenchRpcHandler
  ;(handler as { dispose: () => void }).dispose = () => { manager.dispose() }
  return handler as WorkbenchRpcHandler
}

/**
 * Answer one endpoint. Payloads are read field by field through {@link field}, so a
 * malformed request fails with a named error instead of a TypeError deep in the store.
 * @param deps - host facts.
 * @param endpoint - channel-relative endpoint.
 * @param payload - raw request payload.
 * @param signal - caller cancellation, forwarded to model calls.
 * @returns the endpoint's value.
 */
/** 探测缓存 TTL：同一实例 60 秒内不重复打服务商（刷新按钮显式绕开）。 */
const MODEL_PROBE_TTL_MS = 60_000

/** 每个 handler 实例（= 每个插件加载）一份缓存，避免测试之间互相污染。 */
const modelProbeCache = new WeakMap<WorkbenchRpcDeps, { at: number; probe: ModelRegistryProbe }>()

/**
 * 取一次服务商目录探测结果：默认走缓存，`refresh` 强制重新探测。
 * 探测失败不是异常路径——返回 `ok:false` 的 probe，界面如实显示"无法校验（原因）"。
 * @param deps - handler 依赖（探测能力可选）。
 * @param refresh - 是否绕开缓存。
 * @returns 一次探测结果。
 */
async function probeModelCatalog(deps: WorkbenchRpcDeps, refresh: boolean): Promise<ModelRegistryProbe> {
  const cached = modelProbeCache.get(deps)
  const now = Date.now()
  let probe: ModelRegistryProbe
  if (!refresh && cached !== undefined && now - cached.at < MODEL_PROBE_TTL_MS) {
    probe = cached.probe
  } else if (deps.probeModels === undefined) {
    probe = { attemptedAt: new Date().toISOString(), ok: false, ids: [], reason: '宿主未装配模型目录探测' }
  } else {
    probe = await deps.probeModels()
  }
  // 已下线模型不进入任何响应（卡片、模型选择器、目录详情都基于这份探测结果）。
  if (probe.ok) {
    const ids = probe.ids.filter(id => !isRetiredModel(id))
    if (ids.length !== probe.ids.length) probe = { ...probe, ids }
  }
  // 只缓存成功探测：凭证缺失/网络抖动导致的失败不能锁死 60 秒，
  // 否则用户刚连上账号或恢复网络后，下拉仍会继续显示旧的静态卡片。
  if (probe.ok) modelProbeCache.set(deps, { at: now, probe })
  else modelProbeCache.delete(deps)
  return probe
}

/** 拆段请求的输出上限：一段 2–3 句提示词，40 段也远低于该预算。 */
const SPLIT_MAX_TOKENS = 4096

/**
 * 调所选文本模型把剧本拆成分段，并逐段落库。
 *
 * 剧本优先取载荷里的 `script`（用户可能还没等自动保存），缺省才回到集记录。
 * 新分段继承模块级选择：图片模型 / 视频模型 / 导演技能。
 * @param deps - RPC 依赖（含文本模型服务）。
 * @param payload - 载荷：episodeId / provider / model / script / 三类默认值。
 * @param signal - 取消信号，透传给模型调用。
 * @returns 新建立的分段与最新集记录。
 * @throws {Error} 缺文本模型服务、剧本为空或超长、模型输出无法解析、落库失败时。
 */
async function splitEpisode(
  deps: WorkbenchRpcDeps,
  payload: unknown,
  signal?: AbortSignal,
): Promise<{ episode: EpisodeRecord, created: readonly SegmentRecord[]; warnings: readonly string[] }> {
  const llm = deps.llm
  if (llm === undefined) throw new WorkbenchHostError('HOST_NO_TEXT_MODEL_SPLIT')
  const warnings: string[] = []
  const skill = await resolveEndpointSkills(deps, payload, CREATIVE_SKILL_KINDS, warnings)
  const episodeId = text(payload, 'episodeId')
  const provider = text(payload, 'provider')
  const model = text(payload, 'model')
  const episode = await deps.store.getEpisode(episodeId)
  const supplied = optionalText(payload, 'script')
  const requestedCount = optionalNumber(payload, 'segments')
  const input = buildSplitInput(
    supplied === undefined || supplied.trim() === '' ? episode.script.text : supplied,
    requestedCount,
  )
  const raw = await callTextOnce(
    deps, { provider, model },
    skill.prompt === undefined ? input : `${input}\n\n${skill.prompt}`,
    { maxTokens: SPLIT_MAX_TOKENS, system: requestedCount === undefined ? SCRIPT_SPLIT_SYSTEM : SCRIPT_SPLIT_SYSTEM_EXACT },
    signal,
  )
  let proposals = parseSplitProposals(raw)
  // 用户指定了段数：模型多给就截到前 N 段（后续段落被丢掉，符合"按 N 段拆"）；
  // 模型少给不编造画面，界面按实际回显的段数告知用户。
  if (requestedCount !== undefined && proposals.length > requestedCount) {
    proposals = proposals.slice(0, requestedCount)
  }
  const imageModel = optionalText(payload, 'imageModel')
  const videoModel = optionalText(payload, 'videoModel')
  const skillId = optionalText(payload, 'skillId')
  const hasNewSkillField = typeof payload === 'object' && payload !== null
    && Array.isArray((payload as Record<string, unknown>)['skillIds'])
  const skillFields = hasNewSkillField && skill.skills.length > 0
    ? { skillIds: skill.skills.map(entry => entry.id), ...skill.digest === undefined ? {} : { skillDigest: skill.digest } }
    : {}
  const fullResources = await deps.store.listResources(episode.projectId)
  const resources = fullResources.map(resource => ({
    id: resource.id, kind: resource.kind, name: resource.name,
    ...resource.note === undefined ? {} : { note: resource.note },
  }))
  const created: SegmentRecord[] = []
  // 一次拆段产生的所有分段 / 分镜在同一个写事务里落库，只写盘一次。
  await deps.store.batch(async () => {
    try {
      for (const proposal of proposals) {
        const segment = await deps.store.createSegment(episodeId, {
          promptText: proposal.promptText,
          ...proposal.durationSec === undefined ? {} : { durationSec: proposal.durationSec },
          ...imageModel === undefined || imageModel === '' ? {} : { imageModel },
          ...videoModel === undefined || videoModel === '' ? {} : { videoModel },
          ...skillId === undefined || skillId === '' ? {} : { skillId },
          ...skillFields,
        })
        created.push(segment)
        // 「集生成段」顺带出分镜：段落提示词走确定性拆解，模型给的五个字段整段继承，
        // 每镜都补齐字段兜底与 finalPrompt，同步到工作流时直接可用，不必再点一次「生成分镜脚本」。
        const planned = planStoryboard({ script: proposal.promptText, resources })
        const durations = distributeDurationToShots(segment.durationSec, planned.shots.length)
        const shots = planned.shots.map((shot, index) => {
          const defaults = prepareShotDefaults(`${shot.imagePrompt} ${shot.videoPrompt}`, fullResources, durations[index]!, shot)
          return withShotFieldFallback({
            // 规则拆解自带的 finalPrompt 先丢掉：段落上模型给的字段要参与合成，否则会留着旧版本。
            finalPrompt: undefined,
            id: newWorkbenchId('shot'),
            order: index + 1,
            durationSec: durations[index]!,
            imagePrompt: shot.imagePrompt,
            videoPrompt: shot.videoPrompt,
            refs: defaults.refs,
            frames: defaults.frames,
            framesSource: 'rule' as const,
            ...shot.shotSize === undefined ? {} : { shotSize: shot.shotSize },
            ...shot.lighting === undefined ? {} : { lighting: shot.lighting },
            ...shot.dialogue === undefined ? {} : { dialogue: shot.dialogue },
            ...shot.sound === undefined ? {} : { sound: shot.sound },
            ...shot.camera === undefined ? {} : { camera: shot.camera },
            ...proposal.shotSize === undefined ? {} : { shotSize: proposal.shotSize },
            ...proposal.lighting === undefined ? {} : { lighting: proposal.lighting },
            ...proposal.dialogue === undefined ? {} : { dialogue: proposal.dialogue },
            ...proposal.sound === undefined ? {} : { sound: proposal.sound },
            ...proposal.camera === undefined ? {} : { camera: proposal.camera },
          })
        })
        await deps.store.upsertStoryboard({
          episodeId,
          segmentId: segment.id,
          ...skillId === undefined || skillId === '' ? {} : { skillId },
          ...skillFields,
          shots,
        })
      }
    } catch (error) {
      throw new Error(`已创建 ${created.length} 段后失败：${error instanceof Error ? error.message : String(error)}`)
    }
  })
  return { episode: await deps.store.getEpisode(episodeId), created, warnings }
}

/** 分镜拆解单步的模型输出上限：一条提示词几十字，60 条也远低于该预算。 */
const STORYBOARD_STEP_MAX_TOKENS = 4096

/** 「剧本 → 集 → 分段 → 分镜」整棵结构的模型输出上限（多集多段时体积最大）。 */
const EPISODE_PLAN_MAX_TOKENS = 16_384

/**
 * 单次分镜规划调用允许的最大原文字符数。
 * 超过就按句边界切块、逐块调用再合并，让单次输出不随单集字数膨胀而撑爆 16384 token。
 * 取 2400 字：约 10~16 镜、每镜十几个字段，输出约 4~6k token，留足余量；
 * 短剧常见 200~1500 字/集，不会触发分块，行为与原来一致。
 */
const PLAN_CHUNK_CHARS = 2400

/** 逐集生成时的并发上限：再高容易撞文本模型限流，2 集同时足够快。 */
const EPISODE_PLAN_CONCURRENCY = 2

/** 后台 worker 的并发集数：同时 claim 两集，状态更新走 CAS 不互相覆盖。 */
const WORKER_CONCURRENCY = 2

/**
 * 后台生成任务的在跑集合：同一个 job 只允许一个 worker 循环，防止重复点击 / 切 tab 重连
 * 导致同一集被并发跑两次。worker 结束（跑完 / 取消 / 异常）时移除。
 */
const runningGenerationWorkers = new Map<string, AbortController>()

/** 方案 C 一键发布实时进度：面板按 jobId 轮询阶段百分比，并可请求在安全点中止。 */
interface OneClickJobState {
  readonly jobId: string
  readonly platform: string
  phase: PublishCdpPhase | string
  status: 'running' | 'ok' | 'skipped' | 'blocked'
  percent: number
  steps: OneClickStep[]
  detail?: string
  aborted: boolean
  finished: boolean
  updatedAt: number
}
const oneClickJobs = new Map<string, OneClickJobState>()

function oneClickJobView(job: OneClickJobState): Record<string, unknown> {
  return {
    jobId: job.jobId,
    platform: job.platform,
    phase: job.phase,
    status: job.status,
    percent: job.percent,
    steps: job.steps,
    ...job.detail === undefined ? {} : { detail: job.detail },
    aborted: job.aborted,
    finished: job.finished,
  }
}

/**
 * 组装生成请求：三级数量缺省用产品默认值。
 * @param payload - RPC 载荷。
 * @returns 领域层的生成请求。
 */
function readEpisodePlanRequest(payload: unknown): EpisodePlanRequest {
  const episodes = optionalNumber(payload, 'episodes')
  const segments = optionalNumber(payload, 'segments')
  const shots = optionalNumber(payload, 'shots')
  const shotDurationSec = optionalNumber(payload, 'shotDurationSec')
  // 单集目标时长单独归一：它不是「手填三级数量」，所以不计入 manualOverride，
  // 否则只填目标时会把集 / 段 / 镜数量一起锁成缺省值。
  const episodeTargetSec = normalizeEpisodeTargetSec(optionalNumber(payload, 'episodeTargetSec'))
  return {
    script: optionalText(payload, 'script') ?? '',
    brief: optionalText(payload, 'brief') ?? '',
    episodes: episodes ?? DEFAULT_PLAN_EPISODES,
    segments: segments ?? DEFAULT_PLAN_SEGMENTS,
    shots: shots ?? DEFAULT_PLAN_SHOTS,
    shotDurationSec: shotDurationSec ?? DEFAULT_PLAN_SHOT_SEC,
    ...episodeTargetSec === undefined ? {} : { episodeTargetSec },
    // 任一数量或时长由调用方显式给出，就视为手动模式：AI 不得自行规划这些值。
    manualOverride: episodes !== undefined || segments !== undefined || shots !== undefined || shotDurationSec !== undefined,
    minEpisodes: optionalNumber(payload, 'minEpisodes'),
  }
}

/**
 * 单集镜头总时长与目标时长的偏差提示（±10% 内不提示）。
 *
 * 只提示、不改结构：镜头内容由模型决定，按比例拉伸会把动作时长改错；
 * 界面需要知道「这一集实际多长」，而不是被悄悄改成目标值。
 */
function warnTargetDeviation(
  episode: EpisodePlanEpisode,
  targetSec: number | undefined,
  warnings: string[] | undefined,
  label: string,
): void {
  if (targetSec === undefined || warnings === undefined) return
  const total = episode.segments.reduce(
    (sum, segment) => sum + segment.shots.reduce((shotSum, shot) => shotSum + shot.durationSec, 0),
    0,
  )
  if (total <= 0 || Math.abs(total - targetSec) <= targetSec * 0.1) return
  warnings.push(`${label}镜头总时长约 ${total} 秒，与单集目标 ${targetSec} 秒偏差超过 10%（估算，未拍摄 / 未实测）`)
}

/**
 * 生成路径的对白结构化收尾：模型没给 `speaker` 但台词写成「林夏：你来了」时，
 * 复用配音模块的 `splitDialogue` 拆出说话人并把台词洗干净（同一套前缀口径，
 * 避免解析层与配音行各猜一套）。模型给了 `speaker` 就原样保留，台词不动。
 * @param speaker - 模型给的说话人。
 * @param dialogue - 模型给的台词。
 * @returns 只含非空字段的 `{ speaker?, dialogue? }`。
 */
function splitGeneratedDialogue(
  speaker: string | undefined,
  dialogue: string | undefined,
): { readonly speaker?: string, readonly dialogue?: string } {
  const explicit = (speaker ?? '').trim()
  const raw = (dialogue ?? '').trim()
  if (raw === '') return explicit === '' ? {} : { speaker: explicit }
  if (explicit !== '') return { speaker: explicit, dialogue: raw }
  const parsed = splitDialogue(raw)
  return parsed.speaker === undefined
    ? { dialogue: parsed.text }
    : { speaker: parsed.speaker, dialogue: parsed.text }
}

/**
 * 生成「集 → 分段 → 分镜」草案：选了文本模型就让模型写剧本并拆分，
 * 没有模型（或模型失败仍有剧本）时用规则拆分。
 * @param deps - RPC 依赖（含文本模型服务）。
 * @param payload - 载荷：projectId / script / brief / 三级数量 / 模型。
 * @param signal - 取消信号，透传给模型调用。
 * @returns 结构草案（集号缺省，由落库阶段分配）。
 * @throws {Error} 剧本与创意都为空、模型失败且无剧本可拆、模型输出不可用时。
 */
/**
 * 重点认领：保证原文引号里的关键句（诗句 / 对白）完整落在一个镜头里，不被拆散。
 * 判定按关键词覆盖（允许改写措辞）；完全缺席时补进本集正文；被拆到多个镜头时，
 * 把完整原句写回第一个命中镜头的 dialogue，避免"一首诗分两个镜头"却都不完整。
 */
function claimHighlights(
  episode: EpisodePlanEpisode,
  highlights: readonly string[],
  warnings: string[] | undefined,
  episodeNo: number,
): EpisodePlanEpisode {
  if (highlights.length === 0) return episode
  const shots = episode.segments.flatMap(segment => segment.shots)
  const textOf = (shot: EpisodePlanShot): string => [
    shot.shot, shot.dialogue ?? '', shot.videoPrompt, shot.finalPrompt ?? '',
  ].join('\n')
  const fullyMissing: string[] = []
  const split: string[] = []
  for (const highlight of highlights) {
    const parts = highlight.split(/[，。！？、；：\s,!?;:]+/u).filter(part => part.length >= 2)
    if (parts.length === 0) continue
    // 统计每条重点片段命中在哪些镜头
    const hitShots = new Set<number>()
    for (const [index, shot] of shots.entries()) {
      const text = textOf(shot)
      if (parts.some(part => text.includes(part))) hitShots.add(index)
    }
    if (hitShots.size === 0) {
      fullyMissing.push(highlight)
    } else if (hitShots.size > 1) {
      split.push(highlight)
    }
  }
  if (fullyMissing.length === 0 && split.length === 0) return episode
  if (split.length > 0) {
    warnings?.push(`第 ${episodeNo} 集有 ${split.length} 条关键句曾被拆到多个镜头，已合并到首个命中镜头`)
  }
  // 每句拆散的重点都补回它自己命中的第一个镜头；一条只补一次，避免重复堆叠。
  const applied = new Set<string>()
  const segments = episode.segments.map(segment => ({
    ...segment,
    shots: segment.shots.map(shot => {
      const text = textOf(shot)
      const target = split.find(highlight => !applied.has(highlight) && highlight
        .split(/[，。！？、；：\s,!?;:]+/u)
        .filter(part => part.length >= 2)
        .some(part => text.includes(part)))
      if (target === undefined) return shot
      applied.add(target)
      // 该镜头台词里已含这句金句的主要片段就不再追加，避免同一句重复出现多次
      const existingDialogue = shot.dialogue ?? ''
      const targetParts = target.split(/[，。！？、；：\s,!?;:]+/u).filter(part => part.length >= 2)
      const alreadyThere = targetParts.length > 0
        && targetParts.filter(part => existingDialogue.includes(part)).length / targetParts.length >= 0.6
      if (alreadyThere) return shot
      const dialogue = existingDialogue === '' ? target : `${existingDialogue}\n${target}`
      return { ...shot, dialogue }
    }),
  }))
  const script = fullyMissing.length === 0 ? episode.script
    : [episode.script, ...fullyMissing].filter(text => text.trim() !== '').join('\n')
  return { ...episode, script, segments }
}

async function draftEpisodePlan(
  deps: WorkbenchRpcDeps,
  payload: unknown,
  signal?: AbortSignal,
  warnings?: string[],
  skillStack?: SkillStackResolution,
): Promise<readonly EpisodePlanEpisode[]> {
  const request = readEpisodePlanRequest(payload)
  const targetSec = normalizeEpisodeTargetSec(request.episodeTargetSec)
  if (request.script.trim() === '' && request.brief.trim() === '') {
    throw new WorkbenchHostError('HOST_SCRIPT_OR_BRIEF_FOR_PLAN')
  }
  const projectId = optionalText(payload, 'projectId') ?? ''
  const resources = projectId === '' ? [] : await deps.store.listResources(projectId)
  // 外貌基线不再作为「让模型复述」的文本注入生成提示词——实测模型照着锁定表
  // 会在 imagePrompt 里自造「角色名：外貌」「角色名锁定：外貌」等开放写法，反复产生
  // 脏外貌 / 年龄碎片，正则永远追不完。改为模型只写角色名与画面，外貌由落库前
  // enforceRoleAppearance 唯一一次确定性注入（savedRoles 在 finalizePlan 里读）。
  const sceneAnchors = buildSceneAnchors(resources)
  // 场景清单单一真源：把已登记的标准场景名喂给规划提示词，要求 location 逐字照抄、一段一场景。
  const sceneNames = resources.filter(resource => resource.kind === 'scene').map(resource => resource.name)
  const roleCardsText = [
    describeRoleCards(resources),
    sceneAnchorRule(sceneAnchors),
    sceneManifestRule(sceneNames),
  ].filter(text => text !== '').join('\n')
  const rules = (): readonly EpisodePlanEpisode[] => planEpisodesByRules(
    request,
    resources.map(resource => ({
      id: resource.id,
      kind: resource.kind,
      name: resource.name,
      ...resource.note === undefined ? {} : { note: resource.note },
    })),
  )
  const choice = optionalModelChoice(payload)
  const llm = deps.llm
  // 已移除「无模型走规则」：没配置文本模型时明确报错，由界面弹出登录框引导配置。
  if (choice === undefined || llm === undefined) {
    // 区分两种原因：载荷没带模型（前端/任务没传）与宿主没装配文本模型服务。
    throw new Error(choice === undefined
      ? '请先配置文本模型，再生成剧本（生成请求未携带模型）'
      : '请先配置文本模型，再生成剧本（宿主未提供文本模型服务）')
  }
  // 制作技能正文注入生成剧本提示词；同一条链路只在入口解析一次，避免跳过原因重复上报。
  const base = skillStack ?? await resolveProductionSkillStack(deps, payload, warnings ?? [])
  // 没显式选技能就不注入任何技能正文（不再自动并入内置分集/分镜 stage 技能）。
  const planSkillPrompt = base.prompt ?? ''
  const callPlanModel = async (prompt: string): Promise<string> =>
    callTextOnce(deps, choice, prompt, { maxTokens: EPISODE_PLAN_MAX_TOKENS }, signal)
  // 统一收尾：以项目级角色外貌基线强制统一到全部集的所有 imagePrompt
  // （外貌逐字一致、服饰可换、引号内台词与署名不动）。
  // 基线优先读项目已存的那份（首集生成时落库），逐集重做时共享同一份，不各推断各的；
  // 项目还没有基线时（首集首次生成）才从本集推断并持久化。
  // 不依赖额外模型调用抽外貌表——实测网关 403/429 会让那一步静默失效、跨集外貌照样漂移。
  // 剧情漏镜不再用「把原文贴进画面」的假兜底：由单集生成里的定向补镜调用真正补镜头，
  // 补不出只如实告警，绝不制造念白式假镜头。
  const finalizePlan = async (plan: readonly EpisodePlanEpisode[]): Promise<readonly EpisodePlanEpisode[]> => {
    const deduped = plan.map(episode => {
      const kept = dedupeSegmentsByCoverage(episode.segments, episode.script, 0.8)
      if (kept.length < episode.segments.length) {
        warnings?.push(`有 ${episode.segments.length - kept.length} 个分段与前文剧情重复，已去重`)
      }
      return { ...episode, segments: kept }
    })
    let roles = await deps.store.getRoleAppearance(projectId)
    if (roles.length === 0 && deduped.length > 0) {
      roles = await deps.store.ensureRoleAppearance(projectId, inferRoleAppearanceFromPlan(deduped[0]!))
    }
    const lockedAppearance = enforceRoleAppearance(deduped, roles)
    // 场景外观锚点：只认地点名 / 括号别名精确相等，归属不到或有歧义就不注入、如实告警，
    // 绝不把粗粒度场景描述套到细粒度地点上帮倒忙。
    const anchored = enforceSceneAnchors(lockedAppearance, sceneAnchors)
    if (anchored.unmatched.length > 0) {
      warnings?.push(`有 ${anchored.unmatched.length} 处地点未唯一匹配场景库，未注入场景外观锚点：${anchored.unmatched.slice(0, 6).join('、')}`)
    }
    return anchored.plan
  }
  try {
    // 逐集队列的单集锁：payload 带了 lockedEpisode 时，本集边界已由建任务阶段定死，
    // 只构造一个切片走「有标记」路径。绝不能交给下面的无标记分支让模型重新分集。
    const lockedNoRaw = (payload as Record<string, unknown>).lockedEpisode
    const lockedNo = typeof lockedNoRaw === 'number' && Number.isFinite(lockedNoRaw) && lockedNoRaw >= 1 ? lockedNoRaw : undefined
    const lockedTitle = optionalText(payload, 'lockedTitle') ?? ''
    const lockedSlice = lockedNo === undefined ? undefined : [{
      no: lockedNo,
      title: lockedTitle,
      script: request.script,
      highlights: [...new Set([...request.script.matchAll(/[“「"]([^”」"]{2,60})[”」"]/gu)].map(m => (m[1] ?? '').trim()).filter(t => t !== ''))],
    }]
    const slices = lockedSlice ?? sliceScriptByEpisodes(request.script)
    if (slices !== undefined) {
      // 有「第 N 集」标记：代码已确定分集，逐集各发一次小调用。
      // 模型只处理本集切片，输出量小；重点清单随提示词下发，要求逐条认领。
      const perEpisode = await mapWithConcurrency(slices, EPISODE_PLAN_CONCURRENCY, async slice => {
        const sliceRequest: EpisodePlanRequest = {
          ...request,
          script: slice.script,
          // 单集调用：集数下限为 1，不让字数安全线在这里误导模型多分集。
          episodes: 1,
          minEpisodes: 1,
        }
        // 该集失败时的兜底：只用这一集的切片做规则拆分，不影响其他集。
        const fallbackForSlice = (errorText: string): EpisodePlanEpisode => {
          warnings?.push(`[规则兜底] 第 ${slice.no} 集生成失败（${errorText}），该集已用规则拆分补齐`)
          const rulePlan = planEpisodesByRules(sliceRequest, resources.map(resource => ({
            id: resource.id, kind: resource.kind, name: resource.name,
            ...resource.note === undefined ? {} : { note: resource.note },
          })))
          // 标题沿用原文标记行（如「猫鼠初交手，三宝被盗」），不拼「第 N 集」——
          // 系统集号是 0 起，拼 1 起编号会和界面错位。
          const fallback = {
            ...(rulePlan[0] ?? { title: '', script: slice.script, segments: [] }),
            title: slice.title === '' ? `第 ${slice.no} 集` : slice.title,
          }
          // 兜底集也要保住原文重点：把没被认领的重点补进正文。
          const haystack = [
            fallback.script,
            ...fallback.segments.flatMap(segment => segment.shots.flatMap(shot => [
              shot.shot, shot.dialogue ?? '', shot.videoPrompt, shot.finalPrompt ?? '',
            ])),
          ].join('\n')
          const missing = slice.highlights.filter(text => !isHighlightClaimed(text, haystack))
          return missing.length === 0 ? fallback
            : { ...fallback, script: [fallback.script, ...missing].filter(t => t.trim() !== '').join('\n') }
        }
        try {
          // 重点清单 + 段落覆盖清单一并下发：前者护引号内容，后者护无引号的叙事段落。
          // 按句边界把本集切成若干块、每块单独调用一次模型，让单次输出不随单集字数膨胀而撑爆
          // 16384 token；短集（≤ PLAN_CHUNK_CHARS）只有一块，行为与原来逐字节一致。
          // 各块产出的是本块的分段与分镜，按原文顺序拼回一集，再走下面原有的覆盖 / 补镜 / 校验。
          const chunks = splitScriptForPlanning(slice.script, PLAN_CHUNK_CHARS)
          // 解析单块输出时放宽段数上限（整集由多块拼成，每块都该被完整解析，不被默认段数截断）。
          const parseChunkRequest: EpisodePlanRequest = {
            ...sliceRequest,
            segments: MAX_PLAN_SEGMENTS,
            shots: MAX_PLAN_SHOTS,
            manualOverride: true,
          }
          const coverageOf = (chunk: string): string => [
            highlightsRule(slice.highlights),
            paragraphCoverageRule(chunk),
          ].filter(text => text !== '').join('\n')
          // 规则兜底所需的资源视图，供个别块降块仍失败时按真实画面句局部补齐。
          const ruleResources = resources.map(resource => ({
            id: resource.id, kind: resource.kind, name: resource.name,
            ...resource.note === undefined ? {} : { note: resource.note },
          }))
          // 规划一段文本对应的分镜（一次模型调用 + 解析）；解析失败返回 undefined，绝不静默造假。
          const planText = async (text: string, coverage: string): Promise<EpisodePlanEpisode | undefined> => {
            // 目标时长是整集口径，分块不套用，避免每块都按整集时长凑镜头；
            // 合并后由 warnTargetDeviation 对整集统一判断偏差。
            const chunkRequest: EpisodePlanRequest = {
              ...sliceRequest,
              script: text,
              episodeTargetSec: undefined,
            }
            const raw = await callPlanModel(buildEpisodePlanPrompt(
              chunkRequest, planSkillPrompt, coverage, roleCardsText,
            ))
            try { return parseEpisodePlan(raw, parseChunkRequest)[0] } catch { return undefined }
          }
          // 规划一个块：原样重试一次；仍失败则按句边界降块重切（约减半），逐子块独立规划后拼回。
          // 降块降低单次输出体积，规避超 16384 token 截断或格式跑偏，成功块不因邻块失败而作废。
          const planChunk = async (chunk: string, extraRule: string): Promise<{
            readonly segments: readonly EpisodePlanSegment[]
            readonly title: string
          } | undefined> => {
            const coverage = [coverageOf(chunk), extraRule].filter(text => text !== '').join('\n')
            let entry = await planText(chunk, coverage)
            if (entry === undefined || entry.segments.length === 0) entry = await planText(chunk, coverage)
            if (entry !== undefined && entry.segments.length > 0) return { segments: entry.segments, title: entry.title }
            if (chunk.length <= 2) return undefined
            const halves = splitScriptForPlanning(chunk, Math.max(400, Math.floor(chunk.length / 2)))
            if (halves.length < 2) return undefined
            const merged: EpisodePlanSegment[] = []
            let halfTitle = ''
            for (const half of halves) {
              const halfCoverage = [coverageOf(half), extraRule].filter(text => text !== '').join('\n')
              const halfEntry = await planText(half, halfCoverage)
              if (halfEntry !== undefined && halfEntry.segments.length > 0) {
                merged.push(...halfEntry.segments)
                if (halfTitle === '' && halfEntry.title !== '') halfTitle = halfEntry.title
              }
            }
            return merged.length > 0 ? { segments: merged, title: halfTitle } : undefined
          }
          const planEpisode = async (extraRule: string): Promise<EpisodePlanEpisode | undefined> => {
            const segments: EpisodePlanSegment[] = []
            let title = ''
            let degradedChunks = 0
            for (const [chunkIndex, chunk] of chunks.entries()) {
              const planned = await planChunk(chunk, extraRule)
              if (planned !== undefined && planned.segments.length > 0) {
                if (title === '' && planned.title !== '') title = planned.title
                segments.push(...planned.segments)
                continue
              }
              // 降块重切仍失败：只对这一块按规则拆真实画面句补齐，如实告警、不整集作废，
              // 绝不用原文冒充画面；用户可对这一块单独重算。
              let ruleSegments: readonly EpisodePlanSegment[] = []
              try {
                const rulePlan = planEpisodesByRules(
                  { ...sliceRequest, script: chunk, episodes: 1, minEpisodes: 1 },
                  ruleResources,
                )
                ruleSegments = rulePlan[0]?.segments ?? []
              } catch {
                ruleSegments = []
              }
              if (ruleSegments.length > 0) {
                segments.push(...ruleSegments)
                degradedChunks += 1
                warnings?.push(`[局部兜底] 第 ${slice.no} 集第 ${chunkIndex + 1} 块未出精细分镜，已按规则拆真实画面句补齐（${chunk.length} 字），可手动重算`)
              } else {
                warnings?.push(`[局部兜底] 第 ${slice.no} 集第 ${chunkIndex + 1} 块无可用画面（${chunk.length} 字），已跳过`)
              }
            }
            if (degradedChunks > 0) warnings?.push(`[局部降级] 第 ${slice.no} 集有 ${degradedChunks}/${chunks.length} 块未出精细分镜，已按规则补齐，可在该集手动重算`)
            return segments.length === 0 ? undefined : { title, script: slice.script, segments }
          }
          // 模型偶发只吐 1 个敷衍镜头（如「花果山之日」4 秒），解析仍算合法但内容废了。
          // 这种"明显过薄"的输出不能再照单全收：重试一次，仍过薄才走规则兜底。
          const tooThin = (episode: EpisodePlanEpisode | undefined): boolean => {
            if (episode === undefined) return true
            const shots = episode.segments.flatMap(segment => segment.shots)
            const totalSec = shots.reduce((sum, shot) => sum + shot.durationSec, 0)
            const target = targetSec
            return shots.length < 2 || (target !== undefined && totalSec < target * 0.5)
          }
          let episode = await planEpisode('')
          if (tooThin(episode)) {
            warnings?.push(`第 ${slice.no} 集模型只给了过薄的分镜，已重试一次`)
            episode = await planEpisode('')
          }
          // 剧情级覆盖校验：正文由代码用原文覆盖后 missingParagraphs 永远为空，
          // 真正决定画面的是 segments 与 shots。missingStoryCoverage 同时抓「引号金句没镜头」
          // 与「无引号叙事整段没镜头」（如杭州结义、东京受封）。检出漏镜直接走下面的定向补镜，
          // 不再整集从头重跑所有块（那样既成倍放大调用量，也可能把已覆盖的剧情重排乱）。
          // 补不出只如实告警，绝不把原文贴进 imagePrompt 制造念白式假镜头。
          const uncoveredGaps = (episode: EpisodePlanEpisode): readonly string[] =>
            missingStoryCoverage(slice.script, episode)
          if (episode === undefined) return fallbackForSlice('模型没有返回可用镜头')
          if (tooThin(episode)) return fallbackForSlice('模型分镜过薄（镜头数或时长明显不足）')
          // 针对漏掉的剧情原文发一次定向补镜，模型输出 segments 后合并进本集。
          let gaps = uncoveredGaps(episode)
          if (gaps.length > 0) {
            try {
              const patchRaw = await callPlanModel(buildGapPatchPrompt(
                gaps, slice.script, planSkillPrompt, roleCardsText,
              ))
              // 补镜可能针对多处剧情输出多个分段 / 多镜，解析时放宽段数与镜数上限，
              // 避免被默认 3 段 / 4 镜截断丢掉后半补镜；parseEpisodePlan 内部仍会夹到合法上限。
              const patchRequest: EpisodePlanRequest = {
                ...sliceRequest,
                segments: 20, shots: 20, manualOverride: true,
              }
              const patchSegments = parseEpisodePlan(patchRaw, patchRequest)[0]?.segments ?? []
              // 补镜只保留「已有分镜尚未覆盖」的段，避免把已覆盖剧情再添一遍造成重复与顺序错乱
              const fresh = freshPatchSegments(episode.segments, patchSegments, slice.script, 0.85)
              if (fresh.length > 0) {
                episode = { ...episode, segments: [...episode.segments, ...fresh] }
                warnings?.push(`第 ${slice.no} 集针对漏掉的 ${gaps.length} 处剧情补了 ${fresh.length} 个分段`)
              } else {
                warnings?.push(`第 ${slice.no} 集定向补镜没有带来新镜头，漏掉的 ${gaps.length} 处剧情未落镜`)
              }
            } catch (error) {
              warnings?.push(`第 ${slice.no} 集定向补镜失败：${error instanceof Error ? error.message : String(error)}`)
            }
          }
          // 补镜后仍缺：如实告警，不制造假镜头
          const stillMissing = uncoveredGaps(episode)
          if (stillMissing.length > 0) {
            warnings?.push(`第 ${slice.no} 集仍有 ${stillMissing.length} 处剧情无镜头：${stillMissing.map(g => g.slice(0, 24)).join('；')}`)
          }
          // 标题沿用原文分集标记（逐集队列的 lockedTitle 也走这里），正文由代码填原文，
          // 不让模型改标题/改写正文——从根上杜绝标题漂移与丢段 / 结尾截断。
          const withOriginal = {
            ...episode,
            ...(slice.title === '' ? {} : { title: slice.title }),
            script: slice.script,
          }
          const missing = missingParagraphs(slice.script, episode.script)
          if (missing.length > 0) {
            warnings?.push(`第 ${slice.no} 集模型正文漏了 ${missing.length} 段，已用原文覆盖补齐`)
          }
          // 重点认领校验：原文引号内容若在解析结果里整体缺席，追加到本集正文并留痕，
          // 保证「留诗」这类关键句不会被模型改写时顺手丢掉。允许改写措辞，按关键词覆盖判定。
          const claimed = claimHighlights(withOriginal, slice.highlights, warnings, slice.no)
          warnTargetDeviation(claimed, targetSec, warnings, `第 ${slice.no} 集`)
          return claimed
        } catch (error) {
          return fallbackForSlice(error instanceof Error ? error.message : String(error))
        }
      })
      // 每集都已落定（成功或本集兜底），不再因为一集失败毁掉整部剧。
      const episodes = perEpisode.map(entry => entry.ok && entry.value !== undefined
        ? entry.value
        : {
          title: slices[perEpisode.indexOf(entry)]!.title || `第 ${slices[perEpisode.indexOf(entry)]!.no} 集`,
          script: slices[perEpisode.indexOf(entry)]!.script,
          segments: [],
        })
      return await finalizePlan(episodes)
    }
    // 没有分集标记：走原路径，导演技能给约束，模型按剧情划分
    const raw = await callPlanModel(buildEpisodePlanPrompt(request, planSkillPrompt, undefined, roleCardsText))
    const episodes = parseEpisodePlan(raw, request)
    episodes.forEach((episode, index) => {
      warnTargetDeviation(episode, targetSec, warnings, `第 ${index + 1} 集`)
    })
    return await finalizePlan(episodes)
  } catch (error) {
    // 有剧本就还能按规则拆；只有创意时只能如实报错，不编造内容
    if (request.script.trim() !== '') {
      warnings?.push(`[规则兜底] 分镜生成失败：${error instanceof Error ? error.message : String(error)}`)
      return rules()
    }
    throw error
  }
}

/**
 * 剧本 → 富化资产 → 集 / 分段 / 分镜一次落库。
 *
 * 顺序是产品硬要求：先按剧本文本跑角色 / 场景 / 服装 / 道具提取并建资源（只产文本），
 * 再落分镜，这样 `materializeEpisodePlan` 里的 `prepareShotDefaults` 读到的资源库已经
 * 有新资产，分镜一落库就带引用。已移除「无模型走规则」：没配文本模型时 draftEpisodePlan
 * 直接报错，因此走到这里的必然有模型。富化失败不阻断剧本落库，错误进 warnings。
 * @param deps - RPC 依赖（store / llm）。
 * @param payload - 载荷：projectId / script / brief / 模型 / 三级数量等。
 * @param signal - 取消信号，透传给所有模型调用。
 * @returns 受影响集与富化警告。
 */
async function generateEpisodesWithAssets(
  deps: WorkbenchRpcDeps,
  payload: unknown,
  signal?: AbortSignal,
): Promise<{
  episodes: EpisodeRecord[]
  warnings: readonly string[]
  usedSkillIds?: readonly string[]
  skillDigest?: string
}> {
  const choice = optionalModelChoice(payload)
  const warnings: string[] = []
  // 一次解析，供草案 / 富化 / 落库共用；跳过的技能只在这里记一次 warning。
  const skillStack = await resolveProductionSkillStack(deps, payload, warnings)
  // 富化前置：先用原始剧本建场景 / 角色等资源，让分镜规划能读到场景清单与外观锚点，
  // 从源头保证 sceneHeading.location 与场景资源名同源，不再靠事后字符串猜对齐。
  // 富化是附加动作：失败不阻断剧本落库，只如实提示。
  if (choice !== undefined && deps.llm !== undefined) {
    // 只给 idea/brief 让模型写剧本时载荷里没有 script，前置富化必须当空跳过；
    // 否则 text() 会先抛「script must be a non-empty string」，模型根本没机会写剧本。
    const script = (optionalText(payload, 'script') ?? '').trim()
    if (script !== '') {
      try {
        const enriched = await createEpisodeAssetsFromScript(deps, {
          projectId: text(payload, 'projectId'),
          script,
          choice,
          skillStack,
          signal,
        })
        warnings.push(...enriched.warnings)
      } catch (error) {
        warnings.push(`资产自动富化失败：${messageOf(error)}`)
      }
    }
  }
  // 再出结构草案：逐集失败的原因由 draftEpisodePlan 写进 warnings，如实显示给用户。
  const plan = await draftEpisodePlan(deps, payload, signal, warnings, skillStack)
  const episodes = await materializeEpisodePlan(deps, payload, plan, skillStack, warnings, signal)
  return {
    episodes,
    warnings,
    ...skillStack.skills.length === 0 ? {} : {
      usedSkillIds: skillStack.skills.map(skill => skill.id),
      ...skillStack.digest === undefined ? {} : { skillDigest: skillStack.digest },
    },
  }
}

// ── 两阶段批量生成任务 ────────────────────────────────────────────────
// start：代码按标记切片建任务；step：一次 RPC 只跑一集，完成即落库；review：机械校验。

/** 简单字符串哈希（FNV-1a）：只用于幂等判定，不用于安全用途。 */
function scriptFingerprint(script: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < script.length; index += 1) {
    hash ^= script.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16)
}

/** 建批量任务：切片 + 幂等检查，不调模型。 */
async function startGenerationJob(deps: WorkbenchRpcDeps, payload: unknown): Promise<GenerationJob> {
  const projectId = text(payload, 'projectId')
  const script = text(payload, 'script')
  // 有「第 N 集」标记走代码切片；无标记时用 AI 确认过的分集表按句边界切原文。
  // 收集因正文为空被跳过的集，写进 job.warnings 让用户知道少了几集（不静默丢弃）。
  const skippedEpisodes: Array<{ no: number, title: string }> = []
  const marked = sliceScriptByEpisodes(script, skipped => { skippedEpisodes.push(...skipped) })
  const outlines = field(payload, 'outlines')
  const slices = marked !== undefined && marked.length >= 2
    ? marked
    : Array.isArray(outlines) && outlines.length >= 2
      ? sliceScriptByOutline(script, outlines.length, outlines.map(item =>
        typeof item === 'object' && item !== null && typeof (item as { title?: unknown }).title === 'string'
          ? (item as { title: string }).title : ''))
      : undefined
  if (slices === undefined || slices.length < 2) {
    // 软降级提示：说清"识别到什么、为什么不够、下一步怎么办"，而不是让用户对着
    // 「需要至少两个标记」猜。正常 UI 已用同一套判定先做了 AI 分集，这里只是最后防线。
    const inspection = inspectEpisodeMarkers(script)
    const detail = inspection.warning === undefined
      ? '剧本里没有可识别的「第 N 集」标记'
      : inspection.warning
    throw new Error(`${detail}；请先在界面点「生成剧本」让它自动分集，或把分集标题写成「第1集 / 第2集」各占一行`)
  }
  const fingerprint = scriptFingerprint(`${script}|${slices.map(slice => slice.no + slice.title).join(',')}`)
  const existing = await deps.store.findActiveGenerationJob(projectId, fingerprint)
  if (existing !== undefined) return existing
  const stamp = new Date().toISOString()
  const chosenSkill = optionalText(payload, 'skillId')
  const chosenProvider = optionalText(payload, 'provider')
  const chosenModel = optionalText(payload, 'model')
  // 复用当前选中的空集：只有它确实空（无正文、无分段）才让第一集填进去，
  // 避免项目里一直挂着一个没用的「第 0 集」。非空集绝不复用，防止覆盖用户已填内容。
  const selectedEpisodeId = optionalText(payload, 'episodeId')
  let reusableEpisodeId: string | undefined
  if (selectedEpisodeId !== undefined && selectedEpisodeId !== '') {
    const selected = await deps.store.getEpisode(selectedEpisodeId)
    if (selected !== undefined && selected.projectId === projectId
      && selected.script.text.trim() === '' && selected.segments.length === 0) {
      reusableEpisodeId = selected.id
    }
  }
  // 资产富化不放在建任务里——它要打多次模型，同步等会拖垮 jobs/start（前端 Failed to fetch）。
  // 改由前端在队列全部完成后单独调 episodes/enrich-assets，那时集已落库、资源照样能建齐。
  const job: GenerationJob = {
    schemaVersion: WORKBENCH_SCHEMA_VERSION,
    id: `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    projectId,
    createdAt: stamp,
    updatedAt: stamp,
    scriptHash: fingerprint,
    status: 'running',
    ...chosenSkill === undefined || chosenSkill === '' ? {} : { skillId: chosenSkill },
    ...chosenProvider === undefined || chosenProvider === '' ? {} : { provider: chosenProvider },
    ...chosenModel === undefined || chosenModel === '' ? {} : { model: chosenModel },
    ...reusableEpisodeId === undefined ? {} : { targetEpisodeId: reusableEpisodeId },
    ...skippedEpisodes.length === 0 ? {} : {
      warnings: [`以下分集标记下没有正文，已跳过未生成：${skippedEpisodes
        .map(slice => `第${slice.no}集${slice.title === '' ? '' : `「${slice.title}」`}`).join('、')}。补上正文后可重新生成。`],
    },
    slices: slices.map(slice => ({
      no: slice.no, title: slice.title, script: slice.script, highlights: slice.highlights,
    })),
    items: slices.map(slice => ({ no: slice.no, status: 'pending', attempts: 0 })),
  }
  return deps.store.saveGenerationJob(job)
}

/**
 * 从本集告警里提取「局部兜底 / 局部降级」的非致命提示，挂到任务项上如实显示。
 * 与 `[规则兜底]`（整集失败）区分：局部降级集照常落库成功，但用户仍该知道哪几块是规则补齐的。
 */
export function localDegradationWarning(warnings: readonly string[]): string | undefined {
  const summary = warnings.find(warning => warning.startsWith('[局部降级]'))
  if (summary !== undefined) return summary.slice(0, 400)
  const detail = warnings.find(warning => warning.startsWith('[局部兜底]'))
  return detail === undefined ? undefined : detail.slice(0, 400)
}

/** 处理一集：模型出分段分镜 → 落库 → 写回任务状态。一次 RPC 只跑一集。 */
async function runGenerationJobStep(
  deps: WorkbenchRpcDeps,
  payload: unknown,
  signal?: AbortSignal,
): Promise<GenerationJobItem> {
  const jobId = text(payload, 'jobId')
  const job = await deps.store.getGenerationJob(jobId)
  if (job === undefined) throw new Error(`任务 ${jobId} 不存在`)
  if (job.status === 'cancelled') throw new WorkbenchHostError('HOST_TASK_CANCELLED')
  // 默认只取 pending 集；失败集进入"死信清单"，只有界面显式指定 retryNo 才重放，
  // 避免无限自动重试（对应死信队列的 redrive 语义）。
  const retryNo = optionalNumber(payload, 'retryNo')
  const next = retryNo === undefined
    ? job.items.find(item => item.status === 'pending')
    : job.items.find(item => item.no === retryNo && item.status === 'failed')
  if (next === undefined) return job.items[job.items.length - 1]!
  const slice = job.slices.find(candidate => candidate.no === next.no)
  if (slice === undefined) throw new Error(`任务里没有第 ${next.no} 集的切片`)

  const mark = async (patch: Partial<GenerationJobItem>): Promise<GenerationJobItem> => {
    // 每次写回前重读最新 job：生成期间用户可能点了取消（jobs/stop 把 status 改成 cancelled）。
    // 用入口旧快照整体替换会把 cancelled 覆盖回 running，且这集明明取消了还落库。
    const current = await deps.store.getGenerationJob(jobId)
    if (current === undefined || current.status === 'cancelled') {
      return { ...next, status: 'failed', error: '任务已取消' }
    }
    // 用 CAS 只改这一个 item，不整体替换 job——避免覆盖并发写入（取消、其他集回写）。
    const updatedItem = await deps.store.patchGenerationJobItem(
      jobId, next.no, patch, undefined,
    )
    return updatedItem ?? { ...next, ...patch }
  }

  await mark({ status: 'running', attempts: next.attempts + 1 })
  try {
    // 文本模型必须从 job 里取：step 的 payload 只有 jobId/retryNo，不带模型，
    // 之前这里漏传导致每集都报「请先配置文本模型」。step 显式传的模型优先兜底。
    const rawPayload = payload as Record<string, unknown>
    const stepProvider = optionalText(rawPayload, 'provider') ?? job.provider
    const stepModel = optionalText(rawPayload, 'model') ?? job.model
    const singlePayload = {
      ...rawPayload,
      // projectId 必须从 job 补：前端 step 只传 jobId/retryNo，
      // 少了它 draft/落库的 payload 校验会报「projectId must be a non-empty string」。
      projectId: job.projectId,
      ...stepProvider === undefined ? {} : { provider: stepProvider },
      ...stepModel === undefined ? {} : { model: stepModel },
      script: slice.script,
      // 逐集生成锁：告诉 draft 这就是确定的第 N 集（标题来自原文标记），
      // 不许再让模型自由分集、改标题——否则 5 集会被模型重拆成别的内容。
      lockedEpisode: slice.no,
      lockedTitle: slice.title,
      ...job.skillId === undefined ? {} : { skillId: job.skillId },
      // 第一集复用建任务时选中的空集（就地填成第一集，不给「第0集」留位置）；
      // 重试时以该集已记的 episodeId 为准；其余集照旧新建。
      ...next.episodeId !== undefined ? { episodeId: next.episodeId }
        : job.targetEpisodeId !== undefined && next.no === job.slices[0]?.no
          ? { episodeId: job.targetEpisodeId } : {},
    }
    const warnings: string[] = []
    const plan = await draftEpisodePlan(deps, singlePayload, signal, warnings)
    if (plan.length === 0) throw new WorkbenchHostError('HOST_MODEL_NO_EPISODE_PLAN')
    const fallbackWarning = warnings.find(warning => warning.startsWith('[规则兜底]'))
    if (fallbackWarning !== undefined) {
      return mark({ status: 'failed', error: `第 ${slice.no} 集分镜生成失败，已阻止用原文冒充画面，请重试（${fallbackWarning.slice(0, 120)}）` })
    }
    const records = await materializeEpisodePlan(deps, singlePayload, [plan[0]!], undefined, warnings, signal)
    const episodeId = records[0]?.id
    if (episodeId === undefined) throw new WorkbenchHostError('HOST_EPISODE_SAVE_FAILED')
    return mark({
      status: 'succeeded', episodeId, error: undefined,
      ...localDegradationWarning(warnings) === undefined ? {}
        : { warning: localDegradationWarning(warnings) },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return mark({ status: 'failed', error: message })
  }
}

/**
 * 后台 worker 专用：生成一集，状态更新走 store.patchGenerationJobItem（原子 CAS），
 * 不整体替换 job——否则并发的两集各持旧 items 快照，后写的会覆盖先写的 state。
 * 生成逻辑与 runGenerationJobStep 保持一致（同一套 draft + materialize + 逐集锁）。
 */
async function generateClaimedEpisode(
  deps: WorkbenchRpcDeps,
  job: GenerationJob,
  slice: GenerationJobSlice,
  item: GenerationJobItem,
  payload: unknown,
  signal?: AbortSignal,
): Promise<void> {
  const rawPayload = payload as Record<string, unknown>
  const stepProvider = optionalText(rawPayload, 'provider') ?? job.provider
  const stepModel = optionalText(rawPayload, 'model') ?? job.model
  const singlePayload = {
    ...rawPayload,
    projectId: job.projectId,
    ...stepProvider === undefined ? {} : { provider: stepProvider },
    ...stepModel === undefined ? {} : { model: stepModel },
    script: slice.script,
    lockedEpisode: slice.no,
    lockedTitle: slice.title,
    ...job.skillId === undefined ? {} : { skillId: job.skillId },
    ...item.episodeId !== undefined ? { episodeId: item.episodeId }
      : job.targetEpisodeId !== undefined && item.no === job.slices[0]?.no
        ? { episodeId: job.targetEpisodeId } : {},
  }
  try {
    const warnings: string[] = []
    const plan = await draftEpisodePlan(deps, singlePayload, signal, warnings)
    if (plan.length === 0) throw new WorkbenchHostError('HOST_MODEL_NO_EPISODE_PLAN')
    // 规则兜底意味着模型分镜生成失败、只能把原文贴成画面。绝不静默冒充成功落库，
    // 而是把该集标记为 failed 并给出可操作的重试提示，让用户能在任务卡片看到。
    const fallbackWarning = warnings.find(warning => warning.startsWith('[规则兜底]'))
    if (fallbackWarning !== undefined) {
      await deps.store.patchGenerationJobItem(job.id, item.no, {
        status: 'failed', error: `第 ${slice.no} 集分镜生成失败，已阻止用原文冒充画面，请重试（${fallbackWarning.slice(0, 120)}）`,
      }, 'running')
      return
    }
    // 模型返回后、落库前再查一次：取消可能发生在模型调用期间（signal 只中断请求，
    // 已经返回的这一步不能再写库，否则用户取消后仍冒出新集）。
    const latest = await deps.store.getGenerationJob(job.id)
    if (latest === undefined || latest.status !== 'running' || signal?.aborted === true) return
    const records = await materializeEpisodePlan(deps, singlePayload, [plan[0]!], undefined, warnings, signal)
    const episodeId = records[0]?.id
    if (episodeId === undefined) throw new WorkbenchHostError('HOST_EPISODE_SAVE_FAILED')
    await deps.store.patchGenerationJobItem(job.id, item.no, {
      status: 'succeeded', episodeId, error: undefined,
      ...localDegradationWarning(warnings) === undefined ? {}
        : { warning: localDegradationWarning(warnings) },
    }, 'running')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await deps.store.patchGenerationJobItem(job.id, item.no, {
      status: 'failed', error: message,
    }, 'running')
  }
}

/**
 * 后台跑完一个生成任务的所有集：每批 claim 最多两个 pending 集并发跑，跑完再 claim 下一批。
 *
 * 并发安全：claim 走 store.patchGenerationJobItem 的 CAS（pending→running），
 * 只有抢到的集才生成；状态更新同样走 CAS，各集互不覆盖（store 内部串行化 patch）。
 * 与前端逐集 await 的区别：宿主侧长任务不占 RPC 连接，不撞连接超时 Failed to fetch；
 * 状态存 store，切 tab / 关页面都不中断。取消由每批前的 job.status 检查生效。
 *
 * @returns 是否真的启动了一个 worker（false 表示这个 job 已有 worker 在跑，避免重复）。
 */
/**
 * 后台 worker 开跑前的场景清单前置。
 *
 * 逐集队列路径原本不调富化，场景库在规划时为空，导致 sceneManifestRule 无清单可喂、
 * 模型在 scenesPresent 里自由发挥、落库精确挂接全落空，只能等整批完成后 enrichEpisodeAssets
 * 回填（名字对不上，场景引用大面积缺失）。
 *
 * 这里在 claim 第一集前建齐场景资源（categories:['scene']），让每集规划都能从清单封闭选择、
 * 落库精确挂接。长剧本按 SCENE_EXTRACT_CHUNK_CHARS 分块提取、跨块按 sceneKey 归一去重，
 * 每块单独送模型避免一次读整本漏场景 / 撞 4096 输出上限，单块失败只写 warning 不阻断。
 * 只在场景库为空时执行（重生成不重复建）；角色 / 服装 / 道具仍由收尾富化按原节奏处理。
 */
async function preseedSceneAssetsForWorker(
  deps: WorkbenchRpcDeps,
  job: GenerationJob,
  payload: unknown,
  signal: AbortSignal,
): Promise<void> {
  const rawPayload = payload as Record<string, unknown>
  const provider = optionalText(rawPayload, 'provider') ?? job.provider
  const model = optionalText(rawPayload, 'model') ?? job.model
  if (provider === undefined || model === undefined || deps.llm === undefined) return
  const existing = await deps.store.listResources(job.projectId)
  if (existing.some(resource => resource.kind === 'scene')) return
  const script = job.slices.map(slice => slice.script).join('\n').trim()
  if (script === '') return
  const warnings: string[] = []
  try {
    const enriched = await createEpisodeAssetsFromScript(deps, {
      projectId: job.projectId,
      script,
      choice: { provider, model },
      categories: ['scene'],
      sceneChunkChars: SCENE_EXTRACT_CHUNK_CHARS,
      signal,
    })
    warnings.push(...enriched.warnings)
  } catch (error) {
    warnings.push(`场景清单预提取失败（${error instanceof Error ? error.message : String(error)}），本批场景引用可能偏少，可在生成后手动补选`)
  }
  if (warnings.length === 0) return
  const latest = await deps.store.getGenerationJob(job.id)
  if (latest !== undefined && latest.status === 'running') {
    await deps.store.saveGenerationJob({
      ...latest,
      warnings: [...latest.warnings ?? [], ...warnings],
      updatedAt: new Date().toISOString(),
    }).catch(() => undefined)
  }
}

export function runGenerationWorker(deps: WorkbenchRpcDeps, jobId: string, payload: unknown): boolean {
  if (runningGenerationWorkers.has(jobId)) return false
  const controller = new AbortController()
  runningGenerationWorkers.set(jobId, controller)
  void (async () => {
    try {
      // 场景清单前置：claim 第一集前先建场景资源，让逐集规划与落库挂引用同源。
      const kickoff = await deps.store.getGenerationJob(jobId)
      if (kickoff !== undefined && kickoff.status === 'running' && !controller.signal.aborted) {
        await preseedSceneAssetsForWorker(deps, kickoff, payload, controller.signal)
      }
      // 每批 claim 最多 WORKER_CONCURRENCY 个 pending 集并发跑；失败集是死信，不自动重试。
      for (let guard = 0; guard < 1000; guard += 1) {
        if (controller.signal.aborted) break
        const job = await deps.store.getGenerationJob(jobId)
        if (job === undefined || job.status !== 'running') break
        const pending = job.items.filter(item => item.status === 'pending')
        if (pending.length === 0) break
        // CAS claim：pending → running。并发 worker 只有一个能抢到同一集（patch 内部串行化）。
        const claimed: Array<{ slice: GenerationJobSlice; item: GenerationJobItem }> = []
        for (const item of pending.slice(0, WORKER_CONCURRENCY)) {
          const got = await deps.store.patchGenerationJobItem(
            jobId, item.no, { status: 'running', attempts: item.attempts + 1 }, 'pending',
          )
          if (got === undefined) continue // 被别的 worker 抢走或状态变了
          const slice = job.slices.find(candidate => candidate.no === item.no)
          if (slice !== undefined) claimed.push({ slice, item: got })
        }
        if (claimed.length === 0) continue
        // 这批并发跑，全部结束再 claim 下一批。取消时 signal 会中断在途模型调用。
        await Promise.all(claimed.map(({ slice, item }) =>
          generateClaimedEpisode(deps, job, slice, item, payload, controller.signal)))
      }
      // 全部结束：把 running 收敛成 completed（失败集保留，界面照实显示）。
      // 并发下个别集可能出现"内容已落库但状态没回写"而卡在 running：
      // 收敛前按 episodeId 兜底——有 episodeId 说明内容在，标 succeeded；否则标 failed。
      // 绝不让 job completed 却留 running 残项（前端会少算成功数、进度对不上）。
      const final = await deps.store.getGenerationJob(jobId)
      if (final !== undefined && final.status === 'running') {
        const settledItems: GenerationJobItem[] = []
        for (const item of final.items) {
          if (item.status !== 'running') { settledItems.push(item); continue }
          // 只信本次成功回写的 episodeId——generateClaimedEpisode 落库后才写它。
          // 不能按集号猜：重生成场景下该集号早有旧集，会把"本次失败"误判成功并挂到旧集上。
          let landed = false
          if (item.episodeId !== undefined) {
            landed = await deps.store.getEpisode(item.episodeId).then(() => true).catch(() => false)
          }
          settledItems.push(landed
            ? { ...item, status: 'succeeded' as const }
            : { ...item, status: 'failed' as const, error: '生成未完成（无落库结果）' })
        }
        await deps.store.saveGenerationJob({
          ...final, items: settledItems, status: 'completed', updatedAt: new Date().toISOString(),
        })
      }
    } catch (error) {
      // 后台任务的异常只落账本，不冒泡到 RPC（调用方早已拿到 ack）。
      const job = await deps.store.getGenerationJob(jobId).catch(() => undefined)
      if (job !== undefined && job.status === 'running') {
        // job 状态没有 'failed'：整体收敛为 completed，具体失败留在 items 里照实显示。
        const failedItems = job.items.map(item => item.status === 'running'
          ? { ...item, status: 'failed' as const, error: error instanceof Error ? error.message : String(error) }
          : item)
        await deps.store.saveGenerationJob({
          ...job, items: failedItems, status: 'completed', updatedAt: new Date().toISOString(),
        }).catch(() => undefined)
      }
    } finally {
      runningGenerationWorkers.delete(jobId)
    }
  })()
  return true
}

/** 全部完成后用 stage-review 的规则做机械校验（不调模型）。 */
async function reviewGenerationJob(deps: WorkbenchRpcDeps, payload: unknown): Promise<readonly GenerationJobReview[]> {
  const jobId = text(payload, 'jobId')
  const job = await deps.store.getGenerationJob(jobId)
  if (job === undefined) throw new Error(`任务 ${jobId} 不存在`)
  const reviews: GenerationJobReview[] = []
  for (const item of job.items) {
    if (item.status !== 'succeeded' || item.episodeId === undefined) continue
    const episode = await deps.store.getEpisode(item.episodeId)
    const slice = job.slices.find(candidate => candidate.no === item.no)
    if (episode === undefined || slice === undefined) continue
    const issues: string[] = []
    const script = episode.script?.text ?? ''
    if (missingParagraphs(slice.script, script).length > 0) issues.push('正文有段落缺失')
    for (const highlight of slice.highlights) {
      if (!isHighlightClaimed(highlight, script)) issues.push(`重点未认领：${highlight.slice(0, 20)}`)
    }
    for (const board of episode.storyboards) {
      for (const shot of board.shots) {
        const sec = shot.durationSec
        if (typeof sec === 'number' && (sec < MIN_AI_SHOT_SEC || sec > MAX_AI_SHOT_SEC)) {
          issues.push(`第 ${shot.order} 镜时长 ${sec} 秒越界`)
        }
      }
    }
    reviews.push({ no: item.no, passed: issues.length === 0, issues })
  }
  const allDone = job.items.every(item => item.status === 'succeeded')
  const updated: GenerationJob = {
    ...job, review: reviews,
    status: allDone ? 'completed' : job.status,
    updatedAt: new Date().toISOString(),
  }
  await deps.store.saveGenerationJob(updated)
  return reviews
}

/**
 * 步一：只出分集表（标题 + 六字段卡片），不写正文、不落库。
 *
 * 有模型就让模型按剧情转折切集；没模型但有剧本按原文规则切分，并如实告知未填写字段；
 * 只有创意没有模型时报错（不凭空编一张表）。模型输出不可用且有剧本时回落规则。
 * @param deps - RPC 依赖（store / llm）。
 * @param payload - 载荷：projectId / script / brief / episodes / provider / model / 技能。
 * @param signal - 取消信号，透传给模型调用。
 * @returns 分集表与来源标记。
 * @throws {Error} 素材为空、只有创意却没模型、模型失败且无剧本可回落时。
 */
async function outlineEpisodes(
  deps: WorkbenchRpcDeps,
  payload: unknown,
  signal?: AbortSignal,
): Promise<{
  episodes: readonly EpisodeOutlineItem[]
  warnings: readonly string[]
  source: 'model' | 'rules'
  usedSkillIds?: readonly string[]
  skillDigest?: string
}> {
  const script = optionalText(payload, 'script') ?? ''
  const brief = optionalText(payload, 'brief') ?? ''
  if (script.trim() === '' && brief.trim() === '') throw new WorkbenchHostError('HOST_SCRIPT_OR_BRIEF_REQUIRED')
  const requested = optionalNumber(payload, 'episodes')
  const warnings: string[] = []
  const skillStack = await resolveProductionSkillStack(deps, payload, warnings)
  const outlineProjectId = optionalText(payload, 'projectId')
  const roleCards = outlineProjectId === undefined
    ? ''
    : describeRoleCards(await deps.store.listResources(outlineProjectId))
  const skillFields = skillStack.skills.length === 0 ? {} : {
    usedSkillIds: skillStack.skills.map(skill => skill.id),
    ...skillStack.digest === undefined ? {} : { skillDigest: skillStack.digest },
  }
  const ruleOutline = (): readonly EpisodeOutlineItem[] => outlineEpisodesByRules(script, requested ?? 0)
  const choice = optionalModelChoice(payload)
  const llm = deps.llm
  if (choice === undefined || llm === undefined) {
    if (script.trim() === '') throw new WorkbenchHostError('HOST_SELECT_TEXT_MODEL')
    warnings.push('未选择文本模型：分集表由规则按原文切分，目标 / 冲突 / 爽点 / 钩子未填写')
    return { episodes: ruleOutline(), warnings, source: 'rules', ...skillFields }
  }
  const request: EpisodePlanRequest = {
    script,
    brief,
    episodes: requested ?? DEFAULT_PLAN_EPISODES,
    segments: DEFAULT_PLAN_SEGMENTS,
    shots: DEFAULT_PLAN_SHOTS,
    shotDurationSec: DEFAULT_PLAN_SHOT_SEC,
    // 只有「集数」被显式指定才算手填：段 / 镜数量与分集表无关，不能混进来。
    manualOverride: requested !== undefined,
    // 自动模式给一个按字数算出的集数下限，长剧本才不会只切出两三行。
    minEpisodes: requested === undefined ? autoCountsForScript(script).episodes : undefined,
  }
  try {
    const raw = await callTextOnce(
      deps, choice, buildOutlinePrompt(request, skillStack.prompt, roleCards),
      { maxTokens: EPISODE_PLAN_MAX_TOKENS }, signal,
    )
    return {
      episodes: parseEpisodeOutline(raw, requested ?? MAX_PLAN_EPISODES),
      warnings,
      source: 'model',
      ...skillFields,
    }
  } catch (error) {
    // 有剧本还能按原文切；只有创意时只能如实报错，不编造分集表。
    if (script.trim() === '') throw error
    warnings.push(`分集表模型输出不可用（${messageOf(error)}），已按原文规则切分`)
    return { episodes: ruleOutline(), warnings, source: 'rules', ...skillFields }
  }
}

/**
 * 节奏体检：纯规则、零模型、只读 store（`P0-2`）。
 *
 * `episodeId` 缺省检查整个项目（按集号排序），给了就只查这一集；
 * 单集模式不评估「全剧付费卡点」，避免拿局部当全局。
 * @param deps - RPC 依赖（只用 store）。
 * @param payload - 载荷：projectId / episodeId?。
 * @returns 体检报告。
 * @throws {Error} 缺剧集 id 或指定集不存在时。
 */
async function rhythmCheck(deps: WorkbenchRpcDeps, payload: unknown): Promise<RhythmReport> {
  const projectId = text(payload, 'projectId')
  const episodeId = optionalText(payload, 'episodeId')
  const locale = requestLocale(payload)
  const episodes = [...await deps.store.listEpisodes(projectId)].sort((left, right) => left.no - right.no)
  if (episodeId === undefined) return checkRhythm(episodes, { locale })
  const target = episodes.filter(episode => episode.id === episodeId)
  if (target.length === 0) throw new Error(locale === 'en' ? 'Unknown episode' : '未知的集')
  return checkRhythm(target, { singleEpisode: true, locale })
}

/**
 * 让文本模型按剧本内容推荐集 / 每集段 / 每段镜三个数量（不落库）。
 *
 * 与结构生成分开，响应只要三个整数；结果夹取到合法区间后回填到界面，用户仍可手改。
 * @param deps - RPC 依赖（含文本模型服务）。
 * @param payload - 载荷：script / brief / provider / model。
 * @param signal - 取消信号，透传给模型调用。
 * @returns 三个数量。
 * @throws {Error} 没有文本模型、素材为空或模型输出不可用时。
 */
async function suggestEpisodeCounts(
  deps: WorkbenchRpcDeps,
  payload: unknown,
  signal?: AbortSignal,
): Promise<{ episodes: number, segments: number, shots: number }> {
  const choice = optionalModelChoice(payload)
  const llm = deps.llm
  if (choice === undefined || llm === undefined) throw new WorkbenchHostError('HOST_SELECT_TEXT_MODEL')
  const script = optionalText(payload, 'script') ?? ''
  const brief = optionalText(payload, 'brief') ?? ''
  if (script.trim() === '' && brief.trim() === '') throw new WorkbenchHostError('HOST_SCRIPT_OR_BRIEF_REQUIRED')
  const raw = await callTextOnce(
    deps, choice, buildCountSuggestionPrompt(script, brief), { maxTokens: 512 }, signal,
  )
  return parseCountSuggestion(raw)
}

interface PlannedShotDefaults {
  readonly refs: readonly SegmentRef[]
  readonly frames: readonly ShotFrame[]
  readonly framesSource: 'llm' | 'rule'
  readonly beats?: readonly ShotBeat[]
}

/** 落库前逐镜补帧的并发上限：并发受控，单镜独立、失败隔离，避免打爆文本模型与网关限流。 */
const FRAME_FILL_CONCURRENCY = 2

/**
 * 用文本模型为一镜生成满秒数的逐秒帧；输出不合 JSON 契约或调用失败时返回 null，由调用方回落。
 * 与手点「生成逐秒提示词」共用同一套单镜契约，不另起分叉。
 */
async function callFramePromptOnce(
  deps: WorkbenchRpcDeps,
  choice: { provider: string; model: string },
  input: FramePromptInput,
  signal?: AbortSignal,
): Promise<FramePromptResult | null> {
  try {
    const text = await callTextOnce(
      deps, choice, buildFramePromptUserMessage(input),
      { maxTokens: FRAME_PROMPT_MAX_TOKENS, system: FRAME_PROMPT_SYSTEM }, signal,
    )
    return parseFramePromptOutput(text, input.durationSec)
  } catch {
    return null
  }
}

/**
 * 落库前一次性准备所有镜头的资源引用与逐秒帧。
 *
 * 规则先从 imagePrompt 拆出真实画面句（不填占位）；仅对「画面句数 < 镜头秒数」的镜头，
 * 用受控并发逐镜调一次文本模型按秒补齐（带剧情节拍 / 对白 / 音效 / 运镜，画质对齐整镜画面）。
 * 单镜调用失败或输出不合法时保留规则真实帧并如实告警，不连累其他镜头、不填占位、不造假。
 * 场景引用仍按场景清单归一到标准名、逐个精确挂接。
 */
async function prepareShotFrames(
  deps: WorkbenchRpcDeps,
  choice: { provider: string; model: string } | undefined,
  plan: readonly EpisodePlanEpisode[],
  resources: readonly ResourceRecord[],
  warnings: string[],
  signal?: AbortSignal,
): Promise<ReadonlyMap<string, PlannedShotDefaults>> {
  const prepared = new Map<string, PlannedShotDefaults>()
  const sparse: Array<{ key: string; input: FramePromptInput }> = []
  const sceneNames = resources.filter(resource => resource.kind === 'scene').map(resource => resource.name)
  for (const [episodeIndex, episode] of plan.entries()) {
    for (const [segmentIndex, segment] of episode.segments.entries()) {
      const locations = resolveSceneNames(segment.sceneHeading?.location, segment.scenesPresent, sceneNames)
      const hints = {
        ...segment.charactersPresent === undefined ? {} : { characters: segment.charactersPresent },
        ...locations.length === 0 ? {} : { locations },
      }
      for (const [shotIndex, shot] of segment.shots.entries()) {
        const key = `${episodeIndex}:${segmentIndex}:${shotIndex}`
        const defaults = prepareShotDefaults(
          `${shot.imagePrompt} ${shot.videoPrompt}`, resources, shot.durationSec, shot, hints,
        )
        prepared.set(key, {
          refs: defaults.refs,
          frames: defaults.frames,
          framesSource: 'rule',
          ...shot.beats === undefined ? {} : { beats: shot.beats },
        })
        const input: FramePromptInput = {
          durationSec: shot.durationSec,
          imagePrompt: shot.imagePrompt,
          videoPrompt: shot.videoPrompt,
          shotSize: shot.shotSize,
          lighting: shot.lighting,
          camera: shot.camera,
          dialogue: shot.dialogue,
          sound: shot.sound,
          assets: frameAssets(defaults.refs, resources),
          ...shot.beats === undefined ? {} : { beats: shot.beats },
        }
        // 只对画面句数不足秒数的镜头补帧；句数够的镜头规则分桶已能出满真实画面，不额外调模型
        if (framePromptParts(input).length < shot.durationSec) sparse.push({ key, input })
      }
    }
  }
  if (sparse.length === 0) return prepared
  if (choice === undefined || deps.llm === undefined) {
    warnings.push(`有 ${sparse.length} 个镜头画面句数少于秒数，未配置文本模型，已按真实画面出帧、未填占位；可点「生成逐秒提示词」按秒补齐`)
    return prepared
  }
  let failed = 0
  await mapWithConcurrency(sparse, FRAME_FILL_CONCURRENCY, async ({ key, input }) => {
    const result = await callFramePromptOnce(deps, choice, input, signal)
    if (result === null) {
      failed += 1
      return
    }
    const prev = prepared.get(key)
    if (prev !== undefined) prepared.set(key, { ...prev, frames: [...result.frames], framesSource: 'llm' })
  })
  if (failed > 0) {
    warnings.push(`有 ${failed} 个镜头逐秒帧按秒补齐未成功，已保留规则拆出的真实画面帧（未填占位）；可点「生成逐秒提示词」单独补齐`)
  }
  return prepared
}

/**
 * 把结构草案落库：目标集先更新剧本，其余按需新建；分段与分镜逐段落库。
 *
 * 落库是追加语义：不清空用户已有的分段 / 分镜，失败时已写入的部分保留并如实报出集数。
 * @param deps - RPC 依赖（store）。
 * @param payload - 载荷：projectId / 可选 episodeId / 模型与技能默认值。
 * @param plan - 结构草案。
 * @returns 受影响集的完整记录（含新分段与分镜）。
 * @throws {Error} 项目或集不存在、字段不合法，或中途落库失败时。
 */
async function materializeEpisodePlan(
  deps: WorkbenchRpcDeps,
  payload: unknown,
  plan: readonly EpisodePlanEpisode[],
  skillStack?: SkillStackResolution,
  warnings?: string[],
  signal?: AbortSignal,
): Promise<EpisodeRecord[]> {
  const projectId = text(payload, 'projectId')
  let targetId = optionalText(payload, 'episodeId')
  // 逐集队列：本集来自原文的集号（1 起），标题编号用它而不是本次 plan 的下标，
  // 否则每次只落一集时 index 恒为 0，所有集都会被写成「第一集」。
  const lockedRaw = (payload as Record<string, unknown>).lockedEpisode
  const lockedNo = typeof lockedRaw === 'number' && Number.isFinite(lockedRaw) && lockedRaw >= 1 ? lockedRaw : undefined
  const imageModel = optionalText(payload, 'imageModel')
  const videoModel = optionalText(payload, 'videoModel')
  const skillIds = skillStack?.skills.map(skill => skill.id) ?? []
  const skillDigest = skillStack?.digest
  // 只有新字段 `skillIds` 显式出现时才落新记录字段：旧 payload 只给 skillId 时
  // 记录逐字节保持原样，旧工程 / 旧项目包零迁移。
  const hasNewSkillField = typeof payload === 'object' && payload !== null
    && Array.isArray((payload as Record<string, unknown>)['skillIds'])
  const legacySkillId = hasNewSkillField ? undefined : optionalText(payload, 'skillId')
  const skillFields = hasNewSkillField
    ? skillIds.length > 0 ? { skillIds, ...skillDigest === undefined ? {} : { skillDigest } } : {}
    // 旧 payload 只给 `skillId`：新字段一个不写，但旧字段照旧落到新记录上（与旧行为一致）。
    : legacySkillId === undefined ? {} : { skillId: legacySkillId }
  const resources = await deps.store.listResources(projectId)
  // 逐秒帧补帧在写事务之前完成：句数不足的镜头受控并发逐镜补，失败隔离、如实告警。
  const prepared = await prepareShotFrames(
    deps, optionalModelChoice(payload), plan, resources, warnings ?? [], signal,
  )
  const created: EpisodeRecord[] = []
  // 整份草案在一个写事务里落库：几百次 create/update 只落盘一次，避免生成后被全量写盘风暴打爆堆。
  await deps.store.batch(async () => {
    try {
      for (const [index, entry] of plan.entries()) {
        const target = targetId
        // 只有第一集落在目标集上，后续集都新建
        targetId = undefined
        let episode: EpisodeRecord
        // 逐集队列（lockedNo 存在）：集号按原文分集序号锁定，不靠创建先后——
        // 并发下两集同时建，谁先落库谁拿小号的错位就不会发生。
        // 复用优先级：用户选中的 target（第一集）> 该集号已有集 > 新建在指定集号。
        // target 必须优先——用户选了某一集重做，就不能按集号去覆盖另一集的内容。
        if (lockedNo !== undefined) {
          const no = lockedNo - 1
          // 第一集优先落在用户选中的 target 上（重做用户指定的那一集）
          const targetEpisode = index === 0 && target !== undefined && target !== ''
            ? await deps.store.getEpisode(target).catch(() => undefined)
            : undefined
          const existing = targetEpisode === undefined ? await deps.store.getEpisodeByNo(projectId, no) : undefined
          const reuse = targetEpisode ?? existing
          if (reuse === undefined) {
            episode = await deps.store.createEpisode(projectId, { ...entry.title === '' ? {} : { title: entry.title }, no })
          } else {
            // 复用前清空旧分段（连带分镜）——否则重生成会把新内容追加到旧内容后面，集里新旧混杂、段数翻倍。
            const oldSegments = await deps.store.listSegments(reuse.id)
            for (const old of oldSegments) await deps.store.deleteSegment(old.id)
            episode = await deps.store.updateEpisode(reuse.id, entry.title === '' ? {} : { title: entry.title })
          }
        } else {
          episode = target === undefined || target === ''
            ? await deps.store.createEpisode(projectId, entry.title === '' ? {} : { title: entry.title })
            : await deps.store.updateEpisode(target, entry.title === '' ? {} : { title: entry.title })
        }
        // 标题统一加「第 N 集：」前缀，序号用本次生成的顺序（第一集、第二集…），
        // 不用 episode.no——当前选中的集 no 可能不是 0，用 no 会让「第一集」变成「第二集」。
        // 编剧骨架（钩子/冲突/爽点）继续拼进 remark：旧路径行为不变、旧界面照旧可见。
        const skeletonParts = [
          ...entry.hook === undefined || entry.hook === '' ? [] : [`钩子：${entry.hook}`],
          ...entry.conflict === undefined || entry.conflict === '' ? [] : [`冲突：${entry.conflict}`],
          ...entry.payoff === undefined || entry.payoff === '' ? [] : [`爽点：${entry.payoff}`],
        ]
        // 分集表：顶层骨架优先，卡片补 logline / goal / paywall；没有非空梗概就不落卡（旧行为不变）。
        const card = entry.card === undefined || entry.card.logline.trim() === ''
          ? undefined
          : normalizeEpisodeCard({
            logline: entry.card.logline,
            goal: entry.card.goal,
            conflict: entry.conflict ?? entry.card.conflict,
            payoff: entry.payoff ?? entry.card.payoff,
            hook: entry.hook ?? entry.card.hook,
            paywall: entry.card.paywall,
          })
        episode = await deps.store.updateEpisode(episode.id, {
          title: titleWithEpisodeNumber(entry.title, lockedNo === undefined ? index : lockedNo - 1),
          ...skeletonParts.length === 0 ? {} : { remark: skeletonParts.join('\n') },
          ...card === undefined ? {} : { card },
        })
        if (entry.script !== '') episode = await deps.store.updateEpisode(episode.id, { script: entry.script })
        for (const [segmentIndex, segment] of entry.segments.entries()) {
          const saved = await deps.store.createSegment(episode.id, {
            promptText: segment.promptText,
            durationSec: segment.durationSec,
            ...segment.sceneHeading === undefined ? {} : { sceneHeading: segment.sceneHeading },
            ...segment.charactersPresent === undefined ? {} : { charactersPresent: segment.charactersPresent },
            ...segment.scenesPresent === undefined ? {} : { scenesPresent: segment.scenesPresent },
            ...imageModel === undefined || imageModel === '' ? {} : { imageModel },
            ...videoModel === undefined || videoModel === '' ? {} : { videoModel },
            ...skillFields,
          })
          if (segment.shots.length === 0) continue
          await deps.store.upsertStoryboard({
            episodeId: episode.id,
            segmentId: saved.id,
            ...skillFields,
            shots: segment.shots.map((shot, shotIndex) => {
              const planned = prepared.get(`${index}:${segmentIndex}:${shotIndex}`)
              const speech = splitGeneratedDialogue(shot.speaker, shot.dialogue)
              // 生成落库即补齐兜底字段与最终提示词：否则客户端收尾补全会对每张分镜表各发一次
              // storyboards/save，几百张并发回写把宿主堆吃满（见 store.save 注释）。
              return withShotFieldFallback({
                order: shotIndex + 1,
                durationSec: shot.durationSec,
                imagePrompt: shot.imagePrompt,
                videoPrompt: shot.videoPrompt,
                refs: planned?.refs ?? [],
                frames: planned?.frames ?? [],
                framesSource: planned?.framesSource ?? 'rule',
                ...planned?.beats === undefined ? {} : { beats: planned.beats },
                ...shot.shotSize === undefined ? {} : { shotSize: shot.shotSize },
                ...shot.lighting === undefined ? {} : { lighting: shot.lighting },
                ...speech.speaker === undefined ? {} : { speaker: speech.speaker },
                ...speech.dialogue === undefined ? {} : { dialogue: speech.dialogue },
                ...shot.sound === undefined ? {} : { sound: shot.sound },
                ...shot.camera === undefined ? {} : { camera: shot.camera },
                ...shot.blocking === undefined ? {} : { blocking: shot.blocking },
                ...shot.trajectory === undefined ? {} : { trajectory: shot.trajectory },
                ...shot.stage === undefined ? {} : { stage: shot.stage },
                ...shot.finalPrompt === undefined ? {} : { finalPrompt: shot.finalPrompt },
              })
            }),
          })
        }
        created.push(await deps.store.getEpisode(episode.id))
      }
    } catch (error) {
      throw new Error(`已生成 ${created.length} 集后失败：${error instanceof Error ? error.message : String(error)}`)
    }
  })
  return created
}

/** 实体提取的最大输出 token（一屏角色 / 道具列表足够）。 */
const ENTITY_EXTRACT_MAX_TOKENS = 4_096

/**
 * 读提取分区：未知值直接报错——静默按角色处理会把结果错位到另一个标签页。
 * @param payload - RPC 载荷。
 * @returns 分区名。
 * @throws {Error} `category` 不是三个已知分区之一时。
 */
function readExtractCategory(payload: unknown): ExtractCategory {
  const value = optionalText(payload, 'category')
  if (value === 'role' || value === 'scene' || value === 'costume' || value === 'prop' || value === 'voice' || value === 'motion') return value
  throw new Error('未知的提取分区')
}

/** 生成剧本后可自动富化的资产分区：角色 / 场景 / 服装 / 道具。 */
const ENRICH_CATEGORIES: readonly ExtractCategory[] = ['role', 'scene', 'costume', 'prop']

/** 富化时同时发起的模型调用上限：降到 2，避免并发打爆服务商限流返回空（曾导致角色/道具提取失败）。 */
const ENRICH_CONCURRENCY = 2

/** 提取分区 → 资源种类（服装归 costume，其余同名）。 */
function enrichResourceKind(category: ExtractCategory): ResourceKind {
  return category === 'role' ? 'role' : category === 'scene' ? 'scene' : category === 'costume' ? 'costume' : 'prop'
}

/** 分区的中文名，只用在 warnings 里，避免把内部枚举抛给用户。 */
function enrichCategoryLabel(category: ExtractCategory): string {
  return category === 'role' ? '角色' : category === 'scene' ? '场景' : category === 'costume' ? '服装' : '道具'
}

/** 读可选的分区清单；缺省四类，未知值直接报错，不静默丢弃。 */
function readEnrichCategories(payload: unknown): readonly ExtractCategory[] {
  const raw = field(payload, 'categories')
  if (raw === undefined) return ENRICH_CATEGORIES
  if (!Array.isArray(raw)) throw new Error('categories 必须是字符串数组')
  const picked = raw.filter((entry): entry is ExtractCategory =>
    entry === 'role' || entry === 'scene' || entry === 'costume' || entry === 'prop')
  if (picked.length === 0) throw new Error('categories 至少要包含 role / scene / costume / prop 之一')
  return picked
}

/** 分块提取场景的块大小与块数上限：兼顾网关限流（连续 6 次即 429）与长剧本覆盖。 */
const SCENE_EXTRACT_CHUNK_CHARS = 3200
const SCENE_EXTRACT_MAX_CHUNKS = 6

/**
 * 长剧本场景清单分块提取：按句边界切块，每块单独送模型、并传本块文本做证据校验，
 * 跨块按 sceneKey 归一去重（「花果山·山巅」与「花果山山巅」只建一条），
 * 单块失败只进 warnings 不阻断其余块。串行发送，避免放大网关限流撞 429。
 */
async function extractSceneItemsChunked(
  deps: WorkbenchRpcDeps,
  input: {
    script: string
    choice: { provider: string; model: string }
    skillPrompt?: string
    signal?: AbortSignal
    chunkChars: number
  },
): Promise<{ items: ExtractItem[]; warnings: string[] }> {
  const rawChunks = splitScriptForPlanning(input.script, input.chunkChars)
  // 块数超上限时把尾部并入最后一块：调用次数有界、内容不丢。
  const chunks = rawChunks.length <= SCENE_EXTRACT_MAX_CHUNKS
    ? rawChunks
    : [
        ...rawChunks.slice(0, SCENE_EXTRACT_MAX_CHUNKS - 1),
        rawChunks.slice(SCENE_EXTRACT_MAX_CHUNKS - 1).join(''),
      ]
  const warnings: string[] = []
  const seen = new Set<string>()
  const items: ExtractItem[] = []
  for (let index = 0; index < chunks.length; index += 1) {
    if (input.signal?.aborted === true) throw new DOMException('Aborted', 'AbortError')
    const chunk = chunks[index]!
    try {
      const result = await extractEntities(deps, {
        script: chunk,
        category: 'scene',
        provider: input.choice.provider,
        model: input.choice.model,
        ...input.skillPrompt === undefined ? {} : { skillPrompt: input.skillPrompt },
      }, input.signal)
      for (const item of result.items) {
        const key = sceneKey(item.name)
        if (seen.has(key)) continue
        seen.add(key)
        items.push(item)
      }
    } catch (error) {
      // 单块没有提到任何场景是合法结果（模型按约定返回空数组），
      // parseExtractItems 对空数组会报「模型没有返回可用的条目」——不算失败、不告警。
      if (messageOf(error).includes('模型没有返回可用的条目')) continue
      if (input.signal?.aborted) throw error
      warnings.push(`场景提取失败（第 ${index + 1}/${chunks.length} 块）：${messageOf(error)}`)
    }
  }
  if (items.length === 0 && warnings.length === 0 && chunks.length > 0) {
    warnings.push('场景提取失败：未从剧本中提取到任何场景')
  }
  return { items, warnings }
}

/**
 * 剧本文本 → 资产：按分区提取实体、同名资源跳过、其余新建并把提示词写进 `note`。
 *
 * 只产文本不出图，也不碰分镜引用：引用由落库阶段的 `prepareShotDefaults` 或
 * `enrichEpisodeAssets` 的回填负责。抽成共享函数让「生成时先富化再落分镜」和
 * 「生成后单独富化」两条路径走同一套提取 / 建资源逻辑，不再各写一份。
 * 单类提取或单条提示词失败只进 `warnings`，不影响其余实体。
 */
async function createEpisodeAssetsFromScript(
  deps: WorkbenchRpcDeps,
  input: {
    projectId: string
    script: string
    choice: { provider: string; model: string }
    /** 已解析的技能栈；`prompt` 是合成正文，内部步骤不再各自读库。 */
    skillStack?: SkillStackResolution
    categories?: readonly ExtractCategory[]
    /** 显式传入时对 scene 分区按此字数分块提取；缺省仍是整本一次，调用点行为不变。 */
    sceneChunkChars?: number
    signal?: AbortSignal
  },
): Promise<{
  resources: Array<{ id: string; name: string; kind: ResourceKind; prompt: string }>
  warnings: string[]
}> {
  const { projectId, script, choice, skillStack, signal } = input
  const warnings: string[] = []
  const existing: ResourceRecord[] = [...await deps.store.listResources(projectId)]
  const categories = input.categories ?? ENRICH_CATEGORIES
  // 网关文本模型（threevideo）限流紧（实测连续 6 次即 429、Retry-After 35 秒），
  // 富化的第二阶段「逐实体生成定妆提示词」是调用量大头：5 集剧本能提取十几条，
  // 串行也要十几次调用，直接撞限流拖垮富化 RPC（failed to fetch）。
  // 故网关场景直接复用第一层提取已给出的 note 当提示词，只保留 4 次实体提取，
  // 并把并发降为 1；宿主 provider 不受网关限流，保持原有精修流程。
  const isGateway = deps.gatewayProvider !== undefined && choice.provider === deps.gatewayProvider
  const concurrency = isGateway ? 1 : ENRICH_CONCURRENCY

  // 第一层：四类实体提取。四类彼此独立，结果按类别下标收集，warnings 顺序仍然稳定。
  // 仅当调用点显式给了 sceneChunkChars 且本批含 scene 时，scene 走分块提取；
  // 其余分区与其余调用点仍是整本一次，逐字节不变。
  const sceneChunkChars = input.sceneChunkChars
  const extracted = await mapWithConcurrency(categories, concurrency, async category => {
    if (category === 'scene' && sceneChunkChars !== undefined) {
      const chunked = await extractSceneItemsChunked(deps, {
        script,
        choice,
        ...skillStack?.prompt === undefined ? {} : { skillPrompt: skillStack.prompt },
        signal,
        chunkChars: sceneChunkChars,
      })
      warnings.push(...chunked.warnings)
      return chunked.items
    }
    return (await extractEntities(deps, {
      script,
      category,
      provider: choice.provider,
      model: choice.model,
      ...skillStack?.prompt === undefined ? {} : { skillPrompt: skillStack.prompt },
    }, signal)).items
  })
  categories.forEach((category, index) => {
    const result = extracted[index]!
    if (!result.ok) warnings.push(`${enrichCategoryLabel(category)}提取失败：${messageOf(result.error)}`)
  })

  // 先摊平所有待建条目并做同名去重，再并行生成定妆提示词——这一步是耗时大头。
  // 去重必须在并行之前完成，避免并发写入时同名资源被重复创建。
  type Pending = { readonly category: ExtractCategory; readonly item: ExtractItem; readonly kind: ResourceKind }
  const pending: Pending[] = []
  for (let index = 0; index < categories.length; index += 1) {
    const result = extracted[index]!
    if (!result.ok) continue
    const category = categories[index]!
    const kind = enrichResourceKind(category)
    for (const item of result.value) {
      if (existing.some(resource => resource.kind === kind && resource.name === item.name)) continue
      // 同一批提取里同名也只留一条
      if (pending.some(entry => entry.kind === kind && entry.item.name === item.name)) continue
      pending.push({ category, item, kind })
    }
  }

  // 网关场景省掉逐实体定妆提示词这一次大头调用，直接用第一层提取的 note；
  // 宿主场景仍逐个精修。
  const prompts = isGateway
    ? pending.map(entry => ({ ok: true as const, value: entry.item.note }))
    : await mapWithConcurrency(pending, ENRICH_CONCURRENCY, async entry => {
      return (await generatePromptText(deps, {
        subject: entry.item.name,
        kind: entry.kind,
        note: entry.item.note,
        provider: choice.provider,
        model: choice.model,
        ...skillStack?.prompt === undefined ? {} : { skillPrompt: skillStack.prompt },
      }, signal)).text
    })

  const created: Array<{ id: string; name: string; kind: ResourceKind; prompt: string }> = []
  // 一批资产共用一个写事务：模型调用在外层，循环内只有内存写入与一次落盘。
  await deps.store.batch(async () => {
    for (let index = 0; index < pending.length; index += 1) {
      const entry = pending[index]!
      const result = prompts[index]!
      let prompt = ''
      if (result.ok) prompt = result.value
      else warnings.push(`「${entry.item.name}」提示词生成失败：${messageOf(result.error)}`)
      // 二次定妆提示词失败或为空时，用第一次提取已拿到的说明兜底——零 token，
      // 且保证资源不因二次生成失败而丢掉描述（角色卡默认值/提示词就取自这个 note）。
      let note = prompt.trim() === '' ? entry.item.note : prompt
      // 服装的穿着者标记必须保留：generatePromptText 把 note 当"剧本线索"重写，
      // 不保证保留「穿着者=X」，而 auto-link 正是靠这个标记按角色自动挂引用。
      if (entry.kind === 'costume') {
        const wearer = /穿着者\s*[=：:]\s*([^\r\n,，、；;]+)/.exec(entry.item.note)?.[1]?.trim() ?? ''
        if (wearer !== '' && !note.includes(`穿着者=${wearer}`)) {
          note = `穿着者=${wearer}；${note}`
        }
      }
      const resource = await deps.store.createResource({
        projectId,
        kind: entry.kind,
        name: entry.item.name,
        // 并发富化（双标签页 / 重复点击）时同项目同 kind 同名只建一条，
        // 后来的调用拿已有资源 id，引用照样能挂上。
        skipDuplicate: true,
        ...note.trim() === '' ? {} : { note },
      })
      existing.push(resource)
      // 并发富化时 skipDuplicate 可能返回别的调用刚建的资源；那不算本次新建，不重复上报。
      if (!created.some(item => item.id === resource.id)) {
        created.push({ id: resource.id, name: resource.name, kind: entry.kind, prompt: note })
      }
    }
  })
  return { resources: created, warnings }
}

/**
 * 生成剧本后的资产自动富化：剧本 → 资产 → 分镜引用，全程只产文本、不出图。
 *
 * 顺序：读这些集的剧本 → 按分区提取实体 → 同名资源跳过、其余新建并把提示词写进 `note`
 * → 把资源按分镜提示词文本补进 `shot.refs`（只补无歧义、已引用的不重复）。
 * 单类提取或单条提示词失败只进 `warnings`，不影响其余实体；没有任何剧本时如实报错。
 */
async function enrichEpisodeAssets(
  deps: WorkbenchRpcDeps,
  payload: unknown,
  signal?: AbortSignal,
): Promise<{
  resources: ReadonlyArray<{ id: string; name: string; kind: ResourceKind; prompt: string }>
  prompts: number
  linkedShots: number
  warnings: readonly string[]
  usedSkillIds?: readonly string[]
  skillDigest?: string
}> {
  const projectId = text(payload, 'projectId')
  const episodeIds = stringArray(payload, 'episodeIds')
  if (episodeIds.length === 0) throw new Error('先选一集再自动生成角色 / 场景 / 道具')
  const choice = optionalModelChoice(payload)
  if (choice === undefined) throw new WorkbenchHostError('HOST_SELECT_TEXT_MODEL_AUTO')
  const episodes = await Promise.all(episodeIds.map(id => deps.store.getEpisode(id)))
  const script = episodes
    .map(episode => episode.script.text.trim() === ''
      ? episode.segments.map(segment => segment.promptText).join('\n')
      : episode.script.text)
    .join('\n')
    .trim()
  if (script === '') throw new Error('这些集还没有剧本，无法提取角色 / 场景 / 道具')
  const warnings: string[] = []
  const skillStack = await resolveProductionSkillStack(deps, payload, warnings)
  const enriched = await createEpisodeAssetsFromScript(deps, {
    projectId,
    script,
    choice,
    skillStack,
    categories: readEnrichCategories(payload),
    signal,
  })
  const created = enriched.resources
  warnings.push(...enriched.warnings)
  let linkedShots = 0
  const all = await deps.store.listResources(projectId)
  const sceneNames = all.filter(resource => resource.kind === 'scene').map(resource => resource.name)
  // 多集所有分镜表的引用回填合并为一次落盘。
  await deps.store.batch(async () => {
    for (const episode of episodes) {
      for (const storyboard of episode.storyboards) {
        // 从分镜表所属段落取显式实体名，和首次落库同一口径：出场角色/地点按名称挂，
        // 服装按穿着者带出。队列完成后才富化的资源照样能靠这条通道补上引用。
        const segment = episode.segments.find(item => item.id === storyboard.segmentId)
        const locations = resolveSceneNames(segment?.sceneHeading?.location, segment?.scenesPresent, sceneNames)
        const hints = segment === undefined ? undefined : {
          ...segment.charactersPresent === undefined ? {} : { characters: segment.charactersPresent },
          ...locations.length === 0 ? {} : { locations },
        }
        let changed = false
        const shots = storyboard.shots.map(shot => {
          const added = autoLinkResourceRefs(shotDefaultText(shot), all, shot.refs, hints)
          if (added.length === 0) return shot
          changed = true
          linkedShots += 1
          return { ...shot, refs: [...shot.refs, ...added] }
        })
        if (!changed) continue
        // 必须带 id：upsertStoryboard 不带 id 会新建一张分镜表，原表的 refs 就永远补不上。
        await deps.store.upsertStoryboard({
          id: storyboard.id,
          episodeId: episode.id,
          segmentId: storyboard.segmentId,
          ...storyboard.skillId === undefined || storyboard.skillId === '' ? {} : { skillId: storyboard.skillId },
          ...storyboard.skillIds === undefined ? {} : { skillIds: storyboard.skillIds },
          ...storyboard.skillDigest === undefined ? {} : { skillDigest: storyboard.skillDigest },
          shots,
        })
      }
    }
  })
  return {
    resources: created,
    prompts: created.filter(resource => resource.prompt !== '').length,
    linkedShots,
    warnings,
    ...skillStack.skills.length === 0 ? {} : {
      usedSkillIds: skillStack.skills.map(skill => skill.id),
      ...skillStack.digest === undefined ? {} : { skillDigest: skillStack.digest },
    },
  }
}

/**
 * 从剧本提取实体：把剧本与分区要求交给文本模型，返回可入库的候选列表。
 * @param deps - RPC 依赖（含文本模型服务）。
 * @param payload - 载荷：script / category / provider / model / instructions（可选提取提示词）。
 * @param signal - 取消信号，透传给模型调用。
 * @returns 候选条目（名称 + 说明）。
 * @throws {Error} 剧本为空、没有可用文本模型、模型输出不可用时。
 */
async function extractEntities(
  deps: WorkbenchRpcDeps,
  payload: unknown,
  signal?: AbortSignal,
): Promise<{ items: readonly ExtractItem[]; warnings?: readonly string[] }> {
  const script = optionalText(payload, 'script')?.trim() ?? ''
  if (script === '') throw new Error('请先把剧本写进当前集')
  const category = readExtractCategory(payload)
  const choice = optionalModelChoice(payload)
  const isGateway = deps.gatewayProvider !== undefined && choice?.provider === deps.gatewayProvider
  if (choice === undefined || (deps.llm === undefined && !isGateway)) throw new WorkbenchHostError('HOST_SELECT_TEXT_MODEL_EXTRACT')
  // 实体提取：只用显式选择的技能；没选技能就只用基础提取要求，不套内置默认技能。
  const composed = precomposedSkillPrompt(payload)
  const stack = composed === undefined ? await resolveEndpointSkills(deps, payload, CREATIVE_SKILL_KINDS) : undefined
  const skill = { prompt: composed ?? stack?.prompt }
  const extra = [optionalText(payload, 'instructions'), skill.prompt]
    .filter((part): part is string => part !== undefined && part.trim() !== '')
    .join('\n')
  // 并发富化时模型端偶发返回空 / 非 JSON（限流最常见），一次失败就丢一类资产太可惜。
  // 重试 1 次；仍失败才把错误交回调用方记 warning，并且错误带上模型返回片段便于定位。
  const prompt = buildExtractPrompt(script, category, extra)
  const raw = await callTextWithRetry(
    deps, choice, prompt,
    {
      maxTokens: ENTITY_EXTRACT_MAX_TOKENS, system: undefined,
      // 解析也纳入重试：模型偶发返回分组标题/说明而非条目数组时，重试一次再决定失败。
      validate: text => { parseExtractItems(text, category, script) },
    },
    signal,
  )
  return { items: parseExtractItems(raw, category, script), ...stack?.warnings.length === 0 || stack === undefined ? {} : { warnings: stack.warnings } }
}

/** 给耗时任务加总时限：超时就 reject，绝不让一个 RPC 请求无限挂着。 */
export function withTimeout<T>(task: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label}超时（${Math.round(ms / 1000)} 秒），已跳过`)), ms)
    task.then(
      value => { clearTimeout(timer); resolve(value) },
      error => { clearTimeout(timer); reject(error) },
    )
  })
}

/**
 * 单次文本模型调用：网关 provider 走 OpenAI 兼容 `/chat/completions`，
 * 其余走宿主 `dsh-llm.prepareCall`。返回纯文本，空内容由调用方判空并触发重试。
 */
async function callTextOnce(
  deps: WorkbenchRpcDeps,
  choice: { provider: string; model: string },
  prompt: string,
  opts: { maxTokens: number; system?: string },
  signal?: AbortSignal,
): Promise<string> {
  if (deps.gatewayProvider !== undefined && choice.provider === deps.gatewayProvider) {
    if (deps.gatewayText === undefined) throw new WorkbenchHostError('HOST_GATEWAY_CREDENTIALS_UNAVAILABLE')
    const credentials = await deps.gatewayText()
    if (credentials === undefined) throw new WorkbenchHostError('HOST_GATEWAY_CREDENTIALS_UNAVAILABLE')
    return callGatewayText({ credentials, model: choice.model, prompt, maxTokens: opts.maxTokens, system: opts.system, signal })
  }
  const prepared = await deps.llm!.prepareCall(
    { provider: choice.provider, model: choice.model, maxTokens: opts.maxTokens },
    signal,
  )
  const options: GenerateOptions = {
    ...prepared.config,
    messages: [createUserMessage({
      content: [{ type: 'text', text: prompt }],
      source: { kind: 'user' },
    })],
    ...opts.system === undefined ? {} : { system: opts.system },
    ...signal === undefined ? {} : { signal },
  }
  const assembler = new BlockAssembler()
  for await (const chunk of prepared.stream(options)) assembler.push(chunk)
  return assembler.blocks()
    .filter((block): block is Extract<typeof block, { type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join('\n')
    .trim()
}

/**
 * 文本模型调用 + 一次重试。失败信息带上模型返回的前 120 字，
 * 让「模型返回的结构里没有条目」这类错误能看出是限流空返回还是格式跑偏。
 */
async function callTextWithRetry(
  deps: WorkbenchRpcDeps,
  choice: { provider: string; model: string },
  prompt: string,
  opts: { maxTokens: number; system?: string; validate?: (text: string) => void },
  signal?: AbortSignal,
): Promise<string> {
  let lastError = ''
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (signal?.aborted === true) throw new DOMException('Aborted', 'AbortError')
    try {
      const text = await callTextOnce(deps, choice, prompt, opts, signal)
      if (text === '') { lastError = '模型返回空内容' }
      else if (opts.validate !== undefined) {
        // 格式跑偏（如服装提取返回分组标题而非 JSON 数组）也算失败，触发重试；
        // 否则一次跑偏就丢整类资产，调用方在外面解析失败时已经没有重试机会。
        try {
          opts.validate(text)
          return text
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error)
        }
      } else return text
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
    // 退避一小段再重试；被取消就不再等
    if (attempt === 0 && (signal === undefined || !signal.aborted)) {
      await new Promise(resolve => setTimeout(resolve, 200))
    }
  }
  throw new Error(`${lastError}（重试 1 次仍失败；请稍后重试或换文本模型）`)
}

/** 提示词生成的输出上限：一段定妆描述远低于该预算。 */
const PROMPT_WRITE_MAX_TOKENS = 1024

/** 提示词生成的系统口径：只写可直接出图的中文提示词，不解释、不列清单。 */
const PROMPT_WRITE_SYSTEM = [
  '你是影视定妆与美术提示词助手。',
  '根据用户给出的主体名称与线索，写一段可直接用于生图模型的中文提示词。',
  '按「外观特征 → 服装与配件 → 气质与姿态 → 光线与画面风格」的顺序写成一段，不要 Markdown、不要列表、不要解释。',
  '剧本给了线索就以线索为准，不要编造与线索冲突的内容；线索不足时可合理补全常见细节。',
].join('\n')

/**
 * 生成一段可出图的提示词（角色定妆 / 场景 / 道具通用）。
 *
 * 与 `entities/extract` 的分工：提取是「剧本 → 候选列表」，这里只处理**单个主体**，
 * 输出一段纯文本。落库（本集提示词库 / 角色卡默认值）由界面决定，宿主不写盘。
 * @param deps - RPC 依赖（含文本模型服务）。
 * @param payload - 载荷：subject / kind / note / instructions / skillId / provider / model。
 * @param signal - 取消信号，透传给模型调用。
 * @returns 生成好的提示词文本。
 * @throws {Error} 主体为空、没有可用文本模型、模型没有返回内容时。
 */
async function generatePromptText(
  deps: WorkbenchRpcDeps,
  payload: unknown,
  signal?: AbortSignal,
): Promise<{ text: string; warnings?: readonly string[] }> {
  const subject = optionalText(payload, 'subject')?.trim() ?? ''
  if (subject === '') throw new Error('先给一个主体名称（角色 / 场景 / 道具），再生成提示词')
  const choice = optionalModelChoice(payload)
  const llm = deps.llm
  if (choice === undefined || llm === undefined) throw new WorkbenchHostError('HOST_SELECT_TEXT_MODEL_REWRITE')
  // 技能不可用时不阻断：生成提示词是纯文本任务，按内置口径也能出结果
  const composed = precomposedSkillPrompt(payload)
  const stack = composed === undefined ? await resolveEndpointSkills(deps, payload, CREATIVE_SKILL_KINDS) : undefined
  const skill = { prompt: composed ?? stack?.prompt }
  const kind = optionalText(payload, 'kind')?.trim() ?? ''
  const note = optionalText(payload, 'note')?.trim() ?? ''
  const instructions = optionalText(payload, 'instructions')?.trim() ?? ''
  const brief = [
    `主体：${subject}`,
    kind === '' ? '' : `类型：${kind}`,
    note === '' ? '' : `剧本线索：${note}`,
    instructions === '' ? '' : `额外要求：${instructions}`,
    skill.prompt ?? '',
  ].filter(part => part.trim() !== '').join('\n')
  const text = await callTextWithRetry(
    deps, choice, brief,
    { maxTokens: PROMPT_WRITE_MAX_TOKENS, system: PROMPT_WRITE_SYSTEM },
    signal,
  )
  return { text, ...stack === undefined || stack.warnings.length === 0 ? {} : { warnings: stack.warnings } }
}

/** 从载荷里读资产名数组；只接受字符串数组，缺项按空数组，不猜资源。 */
function framePromptAssets(payload: unknown): FramePromptAssets {
  const source = payload as Record<string, unknown>
  const read = (key: string): string[] => {
    const value = source[key]
    if (!Array.isArray(value)) return []
    return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
      .map(item => item.trim())
  }
  return { roles: read('roles'), scenes: read('scenes'), props: read('props'), trajectories: read('trajectories') }
}

/**
 * 逐秒关键帧提示词：结构化输入 → N 条 frame_prompt + 下游视频节点核心 Prompt。
 * 不生成图片（那是真实计费）；无模型或模型输出不合法时按规则回落并带 warnings。
 */
async function generateFramePrompts(
  deps: WorkbenchRpcDeps,
  payload: unknown,
  signal?: AbortSignal,
): Promise<FramePromptResult> {
  const record = payload as Record<string, unknown>
  const durationSec = typeof record.durationSec === 'number' && Number.isInteger(record.durationSec)
    && record.durationSec >= 1 && record.durationSec <= 30 ? record.durationSec : undefined
  if (durationSec === undefined) throw new Error('逐秒关键帧需要 1..30 秒的整数时长')
  const imagePrompt = optionalText(payload, 'imagePrompt')?.trim() ?? ''
  if (imagePrompt === '') throw new Error('先写分镜提示词，再生成逐秒关键帧')
  const beats = normalizeShotBeats((payload as Record<string, unknown>).beats)
  const input: FramePromptInput = {
    durationSec,
    imagePrompt,
    videoPrompt: optionalText(payload, 'videoPrompt')?.trim() ?? '',
    shotSize: optionalText(payload, 'shotSize')?.trim() ?? '',
    lighting: optionalText(payload, 'lighting')?.trim() ?? '',
    camera: optionalText(payload, 'camera')?.trim() ?? '',
    dialogue: optionalText(payload, 'dialogue')?.trim() ?? '',
    sound: optionalText(payload, 'sound')?.trim() ?? '',
    assets: framePromptAssets(payload),
    ...beats.length === 0 ? {} : { beats },
  }
  const choice = optionalModelChoice(payload)
  const llm = deps.llm
  // 已移除「无模型走规则」：没配置文本模型时明确报错，由界面弹出登录框引导配置。
  if (choice === undefined || llm === undefined) {
    throw new WorkbenchHostError('HOST_CONFIGURE_TEXT_MODEL_FRAMES')
  }
  const skill = await resolveEndpointSkills(deps, payload, CREATIVE_SKILL_KINDS)
  const brief = [buildFramePromptUserMessage(input), skill.prompt ?? '']
    .filter(part => part.trim() !== '').join('\n')
  try {
    const text = await callTextOnce(
      deps, choice, brief, { maxTokens: FRAME_PROMPT_MAX_TOKENS, system: FRAME_PROMPT_SYSTEM }, signal,
    )
    const parsed = parseFramePromptOutput(text, durationSec)
      ?? fallbackFramePrompts(input, '模型输出不符合逐秒帧 JSON 契约，已按规则回落')
    return skill.warnings.length === 0 ? parsed : { ...parsed, warnings: [...parsed.warnings, ...skill.warnings] }
  } catch (error) {
    const fallback = fallbackFramePrompts(input, `模型生成逐秒帧失败：${error instanceof Error ? error.message : String(error)}`)
    return skill.warnings.length === 0 ? fallback : { ...fallback, warnings: [...fallback.warnings, ...skill.warnings] }
  }
}

/**
 * 读请求里可选的文本模型选择（`B-20`）。
 * provider 与 model 必须成对出现：只给一半当作"不启用模型拆解"，不猜默认值。
 * @param payload - RPC 载荷。
 * @returns 成对的模型选择；缺任一半时 `undefined`。
 */
function optionalModelChoice(payload: unknown): { provider: string; model: string } | undefined {
  const provider = optionalText(payload, 'provider')
  const model = optionalText(payload, 'model')
  if (provider === undefined || provider === '' || model === undefined || model === '') return undefined
  return { provider, model }
}

/**
 * 按导演技能把快速创建的提示词改写一遍。
 *
 * 这是文本模型步骤，不写盘、不调生成接口；改写结果由客户端再交给 media/generate。
 * 技能不可用、没有文本模型、模型空返回都响亮报错，不静默退回原提示词——
 * 否则用户会以为技能已经生效。
 * @param deps - RPC 依赖（技能库与文本模型服务）。
 * @param payload - 载荷：prompt / skillId / mediaMode / provider / model。
 * @param signal - 取消信号，透传给模型调用。
 * @returns 改写后的纯文本提示词。
 */
async function rewriteMediaPrompt(
  deps: WorkbenchRpcDeps,
  payload: unknown,
  signal?: AbortSignal,
): Promise<{ text: string }> {
  const rawPrompt = optionalText(payload, 'prompt')?.trim() ?? ''
  if (rawPrompt === '') throw new Error('先写提示词，再按技能改写')
  if (requestedSkillIds(payload).length === 0) throw new Error('请先选择一个导演技能')
  const llm = deps.llm
  if (llm === undefined) throw new Error('当前宿主未提供文本模型服务，无法按技能改写提示词')
  const skill = await resolveEndpointSkills(deps, payload, CREATIVE_SKILL_KINDS, undefined, '没有可用技能，无法按技能改写提示词')
  if (skill.prompt === undefined) throw new Error('技能不可用，无法改写提示词')
  const choice = optionalModelChoice(payload) ?? await pickDefaultTextModel(llm)
  if (choice === undefined) throw new WorkbenchHostError('HOST_NO_TEXT_MODEL_FOR_SKILL')
  // 客户端文本区可能还留着技能标记，改写前去掉，避免标记混进结果
  const prompt = rawPrompt.replace(/【@[^】]+】/gu, '').trim()
  return {
    text: await rewritePromptWithSkill({
      llm,
      prompt,
      skillPrompt: skill.prompt,
      mediaMode: optionalText(payload, 'mediaMode') === 'video' ? 'video' : 'image',
      choice,
      textCall: (picked, prompt, system, callSignal) =>
        callTextOnce(deps, picked, prompt, { maxTokens: MEDIA_REWRITE_MAX_TOKENS, system }, callSignal),
      ...signal === undefined ? {} : { signal },
    }),
  }
}

/**
 * 提示词提取的输出上限：分镜剧本类逆向技能会输出多镜 JSON，给足预算。
 * 一段普通提示词仍远低于该预算。
 */
const PROMPT_EXTRACT_MAX_TOKENS = 4096

/** 一段视频最多交给模型多少帧：足够看出走位/转场，又不至于撑爆视觉请求。 */
const MAX_EXTRACT_VIDEO_FRAMES = 6
/** 深度逆向模式多给几帧：要和 rea-video 的逐镜取证对齐。 */
const MAX_DEEP_EXTRACT_VIDEO_FRAMES = 12
/** 深度逆向比普通提取多留输出预算（报告 + 逐镜提示词）。 */
const PROMPT_EXTRACT_DEEP_MAX_TOKENS = 16_384

/** 没给提取要点时使用的中性口径。 */
const PROMPT_EXTRACT_DEFAULT_POINTS = '提取可直接用于生图或生视频的中文提示词：主体、风格、材质与光线、构图与镜头细节。'

/** 提取提示词的系统口径：技能优先，其余情况只描述画面里确实存在的内容。 */
const PROMPT_EXTRACT_SYSTEM = [
  '你是生图、分镜与视频逆向的助手。',
  '阅读用户给出的画面（视频会按时间顺序给出多帧，并标注时间点），按用户消息里的要求输出。',
  '用户消息里如有逆向 Skill 指令，严格按该 Skill 要求的字段、格式与篇幅输出（包括 JSON）；Skill 的格式要求优先于下面的默认写法。',
  '没有 Skill 指令时：只描述画面中确实存在的内容，不要编造品牌、文字或画面外的信息；按「主体 → 风格 → 材质/光线 → 构图与镜头细节」的顺序写成一段，不要使用 Markdown。',
  '无论哪种情况，只写从画面能确认的内容；看不清的字段留空或在 notes 里说明，不要编造。',
].join('\n')

/** 视频扩展名：这些引用需要按时间轴抽帧才能交给视觉模型。 */
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.m4v', '.webm'])

/** 图片扩展名 → 内容类型；未知扩展名按 PNG 交给附件服务。 */
const IMAGE_CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

/** 提取输入的一帧画面。 */
interface ExtractFrame {
  readonly data: Uint8Array
  readonly contentType: string
  readonly name: string
  /** 视频帧的时间点（秒）；图片与时长未知的视频帧没有该字段。 */
  readonly atSec?: number
}

/** 一次提取的画面批次及其临时资源。 */
interface ExtractFrameBatch {
  readonly frames: readonly ExtractFrame[]
  readonly isVideo: boolean
  /** 视频总时长（秒），用来告诉模型时间轴；图片或探测不到时没有。 */
  readonly durationSec?: number
  /** 视频抽帧时创建的临时目录；图片输入没有该清理动作。 */
  readonly cleanup?: () => Promise<void>
}

/** 视频时长 → 均匀抽样的时间点（秒）；时长未知时单独一帧且不带时间。 */
function sampleVideoFrameTimes(durationSec: number, maxFrames = MAX_EXTRACT_VIDEO_FRAMES): number[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return []
  const count = Math.min(maxFrames, Math.max(1, Math.round(durationSec)))
  return Array.from({ length: count }, (_, index) => {
    const midpoint = durationSec * (index + 0.5) / count
    return Math.round(Math.min(midpoint, Math.max(0, durationSec - 0.05)) * 100) / 100
  })
}

/** 秒数 → 给模型看的短标签（一位小数）。 */
function formatFrameTime(seconds: number): string {
  return String(Math.round(seconds * 10) / 10)
}

/** 用 ffmpeg 抽一帧到 target；取消信号会终止子进程。 */
async function extractVideoFrame(
  ffmpeg: string,
  path: string,
  atSec: number,
  target: string,
  signal?: AbortSignal,
): Promise<void> {
  await new Promise<void>((resolveCall, rejectCall) => {
    const child = spawn(ffmpeg, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-ss', String(atSec), '-i', path,
      '-frames:v', '1', '-vf', 'scale=1280:-2', target,
    ], { stdio: 'ignore' })
    const onAbort = (): void => { child.kill('SIGKILL') }
    signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', error => {
      signal?.removeEventListener('abort', onAbort)
      rejectCall(error)
    })
    child.on('close', code => {
      signal?.removeEventListener('abort', onAbort)
      if (code === 0) resolveCall()
      else rejectCall(new Error(`ffmpeg 提取视频帧失败（退出码 ${String(code)}）`))
    })
  })
}

/**
 * 把引用路径变成可交给视觉模型的画面：图片读字节，视频按时间轴均匀抽最多 6 帧。
 *
 * 之前视频只取第 1 秒一帧，分镜 / 走位类技能拿不到时间变化；多帧 + 时间标注后，
 * 「短剧节拍逆向」「视频分镜剧本逆向」「角色走位调度逆向」才有可用的输入。
 * @param path - 素材绝对路径。
 * @param signal - 取消信号；取消会终止 ffmpeg。
 * @returns 帧批次与可选清理动作。
 * @throws {Error} 视频引用但宿主没有可用的 ffmpeg，或取帧失败时。
 */
async function readExtractFrames(path: string, signal?: AbortSignal, maxFrames = MAX_EXTRACT_VIDEO_FRAMES): Promise<ExtractFrameBatch> {
  if (!VIDEO_EXTENSIONS.has(extname(path).toLowerCase())) {
    const contentType = IMAGE_CONTENT_TYPES[extname(path).toLowerCase()] ?? 'image/png'
    return {
      frames: [{ data: await readFile(path), contentType, name: basename(path) }],
      isVideo: false,
    }
  }
  const probe = await probeFfmpeg()
  const ffmpeg = probe.path
  if (!probe.available || ffmpeg === undefined) {
    throw new Error(`提取视频提示词需要 ffmpeg：${probe.message ?? '未找到可执行文件'}`)
  }
  const spec = await probeMediaSpec(ffmpeg, path)
  const durationSec = spec?.durationMs === undefined ? undefined : spec.durationMs / 1000
  const times = durationSec === undefined ? [] : sampleVideoFrameTimes(durationSec, maxFrames)
  const dir = await mkdtemp(join(tmpdir(), 'dsh-image-video-extract-'))
  try {
    const frames: ExtractFrame[] = []
    if (times.length === 0) {
      const name = `${basename(path, extname(path))}-frame-01.jpg`
      await extractVideoFrame(ffmpeg, path, 1, join(dir, name), signal)
      frames.push({ data: await readFile(join(dir, name)), contentType: 'image/jpeg', name })
    } else {
      for (const [index, atSec] of times.entries()) {
        const name = `${basename(path, extname(path))}-frame-${String(index + 1).padStart(2, '0')}.jpg`
        await extractVideoFrame(ffmpeg, path, atSec, join(dir, name), signal)
        frames.push({ data: await readFile(join(dir, name)), contentType: 'image/jpeg', name, atSec })
      }
    }
    return {
      frames,
      isVideo: true,
      ...durationSec === undefined ? {} : { durationSec },
      cleanup: async () => { await rm(dir, { recursive: true, force: true }) },
    }
  } catch (thrown) {
    await rm(dir, { recursive: true, force: true })
    throw thrown
  }
}

/**
 * 提示词提取（`A-5`）：图片 / 视频 → 可编辑提示词。
 * 选了文本模型就一次调用一个引用；没选时退回宿主视觉适配器。
 * @param deps - RPC 依赖（文本模型 / 附件 / 视觉适配器）。
 * @param payload - 载荷：path / skillId / instructions / provider / model。
 * @param signal - 取消信号。
 * @returns 提取出的提示词文本。
 * @throws {Error} 既没有文本模型也没有视觉适配器、或模型没有返回结果时。
 */
async function extractPromptByPath(
  deps: WorkbenchRpcDeps,
  payload: unknown,
  signal?: AbortSignal,
): Promise<{ text: string; warnings?: readonly string[]; sourcePath?: string }> {
  const rawPath = optionalText(payload, 'path')?.trim() ?? ''
  const sourceUrl = optionalText(payload, 'url')?.trim() ?? ''
  if (rawPath === '' && sourceUrl === '') throw new Error('提示词提取缺少 path 或 url')
  if (rawPath !== '' && sourceUrl !== '') throw new Error('提示词提取的 path 与 url 只能二选一')
  let path = rawPath
  let sourcePath: string | undefined
  if (sourceUrl !== '') {
    const downloaded = await downloadVideoFromUrl({
      url: sourceUrl,
      outputsDir: deps.outputsDir,
      ...deps.videoDownloader === undefined ? {} : { options: deps.videoDownloader },
      ...signal === undefined ? {} : { signal },
    })
    path = downloaded.path
    sourcePath = downloaded.path
  }
  // 原来绕过 resolver 直连 get()：禁用 / kind 不符的技能也会进提示词，未知 id 直接抛错。
  const skill = await resolveEndpointSkills(deps, payload, 'reverse')
  const skillPrompt = skill.prompt
  const points = optionalText(payload, 'instructions')?.trim()
  const deepRequested = field(payload, 'reaVideo') === true
  const isVideo = VIDEO_EXTENSIONS.has(extname(path).toLowerCase())
  const deepMode = deepRequested && isVideo
  const guidance = [skillPrompt?.trim(), points === undefined || points === '' ? undefined : points]
    .filter((part): part is string => part !== undefined && part !== '')
    .join('\n\n')

  // 深度逆向：先在本地跑 rea-video 做确定性取证；CLI 缺失/失败绝不阻断，
  // 退回文本模型按同口径分析，并在结果里如实说明。
  let cliArtifact: Awaited<ReturnType<typeof runReaVideoDecompose>> | undefined
  let deepWarning = ''
  if (deepMode && deps.reaVideo !== undefined) {
    try {
      cliArtifact = await runReaVideoDecompose({
        videoPath: path,
        outputsDir: deps.outputsDir,
        options: deps.reaVideo,
        ...signal === undefined ? {} : { signal },
      })
    } catch (error) {
      if (signal?.aborted === true) throw error
      if (error instanceof ReaVideoUnavailableError) {
        deepWarning = `未找到 rea-video CLI（${error.message}）；以下由文本模型按同口径分析。安装：https://github.com/JuneYaooo/rea-video`
      } else if (error instanceof ReaVideoRunError) {
        deepWarning = `rea-video CLI 取证失败（${error.message}）；以下回退到文本模型分析。`
      } else {
        deepWarning = `rea-video CLI 取证失败（${error instanceof Error ? error.message : String(error)}）；以下回退到文本模型分析。`
      }
    }
  } else if (deepMode) {
    deepWarning = '未启用 rea-video 本地 CLI：以下由文本模型按同口径分析。'
  }
  const evidence = cliArtifact === undefined ? '' : reaVideoEvidenceText(cliArtifact)

  const choice = optionalModelChoice(payload)
  if (!deepMode && choice === undefined) {
    const vision = (deps as unknown as { generate?: { vision?: GenerationTool } }).generate?.vision
    if (vision === undefined) {
      throw new Error('提示词提取需要模型：请选择文本模型，或让宿主注入 vision 适配器')
    }
    const controller = new AbortController()
    const value = await vision.execute(
      guidance === '' ? { image: path } : { image: path, instructions: guidance },
      { signal: controller.signal },
    )
    const outcome = extractOutcome(value)
    if (outcome.outputPath === undefined) throw new Error('视觉模型没有返回提示词结果')
    return {
      text: outcome.outputPath,
      ...skill.warnings.length === 0 ? {} : { warnings: skill.warnings },
      ...sourcePath === undefined ? {} : { sourcePath },
    }
  }
  const llm = deps.llm
  if (llm === undefined) throw new Error('当前宿主未提供文本模型服务，无法提取提示词')
  const effectiveChoice = deepMode ? choice ?? await pickDefaultTextModel(llm) : choice
  if (effectiveChoice === undefined) {
    throw new WorkbenchHostError('HOST_NO_MODEL_FOR_REVERSE')
  }
  const attachments = deps.attachments
  if (attachments === undefined) throw new Error('当前宿主未提供附件服务，无法把引用画面交给文本模型')
  // 深度模式且 CLI 给了逐镜联系表时，直接用它们做视觉证据（比均匀 12 帧更贴镜头）；
  // 没装 CLI 或没有联系表时，退回均匀抽帧。
  const shotSheets = deepMode && cliArtifact !== undefined && cliArtifact.shotImages.length > 0
    ? cliArtifact.shotImages
    : undefined
  const batch: ExtractFrameBatch = shotSheets === undefined
    ? await readExtractFrames(
        path,
        signal,
        deepMode ? MAX_DEEP_EXTRACT_VIDEO_FRAMES : MAX_EXTRACT_VIDEO_FRAMES,
      )
    : {
        frames: shotSheets.map(image => ({
          data: image.data,
          contentType: 'image/jpeg',
          name: `rea-video 镜头 #${image.index} 联系表`,
        })),
        isVideo: true,
      }
  try {
    const instruction = deepMode
      ? [
          '【本次任务：rea-video 深度逆向】',
          '请结合下面抽取的帧和（如有）rea-video 工具取证，按系统要求的 Markdown 报告结构输出。',
          points === undefined || points === ''
            ? ''
            : `\n【用户补充的提取要点】\n${points}`,
          cliArtifact === undefined
            ? '\n【rea-video 工具取证】未安装或未取得 CLI 结果；请只根据画面帧分析，声音/包装等没有证据的项写无法确认。'
            : `\n【rea-video 工具取证（确定性，优先于模型猜测）】\n${evidence}`,
        ].filter(part => part !== '').join('\n')
      : guidance === '' ? PROMPT_EXTRACT_DEFAULT_POINTS : guidance
    const content: ContentBlock[] = []
    if (shotSheets !== undefined) {
      const labels = shotSheets.map(image => `#${image.index}`).join('、')
      content.push({
        type: 'text',
        text: `${instruction}\n\n下面是 rea-video 的逐镜联系表（本批包含镜头 ${labels}）；每张是单个镜头的联系表，请与工具取证里的镜头号对应；其余镜头按工具取证的时间线文本分析。`,
      })
    } else if (batch.isVideo) {
      const duration = batch.durationSec === undefined ? '' : `（约 ${formatFrameTime(batch.durationSec)} 秒）`
      const labels = batch.frames
        .map((frame, index) => frame.atSec === undefined
          ? `第 ${index + 1} 帧`
          : `第 ${index + 1} 帧 ${formatFrameTime(frame.atSec)} 秒`)
        .join('、')
      content.push({
        type: 'text',
        text: `${instruction}\n\n参考视频${duration}按时间顺序抽取了 ${batch.frames.length} 帧：${labels}。只使用这些帧观察到的信息；帧与帧之间没有给出的中间过程不要凭空补写。`
          + (deepMode ? '这些帧用于视觉复核；逐镜切点与确定性证据以 rea-video 工具取证为准。' : ''),
      })
    } else {
      content.push({ type: 'text', text: instruction })
    }
    const isGateway = deps.gatewayProvider !== undefined && effectiveChoice.provider === deps.gatewayProvider
    let raw: string
    if (isGateway) {
      // 网关 provider 走 OpenAI 兼容多模态 /chat/completions（图片转 data URI），
      // 不经过宿主 llm 的适配器注册表与附件通道。
      if (deps.gatewayText === undefined) throw new WorkbenchHostError('HOST_GATEWAY_CREDENTIALS_UNAVAILABLE')
      const credentials = await deps.gatewayText()
      if (credentials === undefined) throw new WorkbenchHostError('HOST_GATEWAY_CREDENTIALS_UNAVAILABLE')
      const parts: GatewayContentPart[] = content
        .filter((part): part is Extract<typeof part, { type: 'text' }> => part.type === 'text')
        .map(part => ({ type: 'text', text: part.text }))
      for (const frame of batch.frames) {
        parts.push({ type: 'image_url', image_url: { url: imageDataURI(frame.data, frame.contentType) } })
      }
      raw = await callGatewayVision({
        credentials, model: effectiveChoice.model, parts,
        maxTokens: deepMode ? PROMPT_EXTRACT_DEEP_MAX_TOKENS : PROMPT_EXTRACT_MAX_TOKENS,
        system: deepMode ? REA_VIDEO_DEEP_SYSTEM : PROMPT_EXTRACT_SYSTEM,
        signal,
      })
    } else {
      for (const [index, frame] of batch.frames.entries()) {
        const ref = await saveImageAttachment(attachments, frame.data, frame.contentType, frame.name)
        if (shotSheets !== undefined) {
          content.push({ type: 'text', text: frame.name })
        } else if (frame.atSec !== undefined) {
          content.push({ type: 'text', text: `第 ${index + 1} 帧 · ${formatFrameTime(frame.atSec)} 秒` })
        }
        content.push({ type: 'image', attachment: ref })
      }
      const prepared = await llm.prepareCall(
        {
          provider: effectiveChoice.provider,
          model: effectiveChoice.model,
          maxTokens: deepMode ? PROMPT_EXTRACT_DEEP_MAX_TOKENS : PROMPT_EXTRACT_MAX_TOKENS,
        },
        signal,
        // 逆向提取只要最终正文：优先关掉思考，避免推理把输出预算吃光后正文为空。
        (controls, model) => {
          const efforts = model.reasoning?.efforts ?? []
          const target = efforts.find(effort => String(effort.id) === 'off') ?? efforts[0]
          return target === undefined ? controls : { ...controls, reasoningEffort: target.id }
        },
      )
      const options: GenerateOptions = {
        ...prepared.config,
        messages: [createUserMessage({ content, source: { kind: 'user' } })],
        system: deepMode ? REA_VIDEO_DEEP_SYSTEM : PROMPT_EXTRACT_SYSTEM,
        ...signal === undefined ? {} : { signal },
      }
      const assembler = new BlockAssembler()
      for await (const chunk of prepared.stream(options)) assembler.push(chunk)
      const blocks = assembler.blocks()
      raw = blocks
        .filter((block): block is Extract<typeof block, { type: 'text' }> => block.type === 'text')
        .map(block => block.text)
        .join('')
        .trim()
      if (raw === '') {
        const finish = assembler.finish
        let reason: string
        if (finish.kind === 'max-tokens') reason = '输出达到上限（思考可能占满了预算）'
        else if (finish.kind === 'tool-calls') reason = '模型返回了工具调用而不是正文'
        else if (finish.kind === 'error') reason = `模型调用报错（${finish.failure.message}）`
        else if (finish.kind === 'aborted') reason = '模型调用被取消'
        else reason = '模型返回了空内容'
        const reasoningChars = blocks
          .filter((block): block is Extract<typeof block, { type: 'reasoning' }> => block.type === 'reasoning')
          .map(block => block.text)
          .join('')
          .trim().length
        throw new Error(`模型没有返回提示词结果：${reason}${reasoningChars === 0 ? '' : `；思考内容 ${reasoningChars} 字`}`)
      }
    }
    const warnings = [
      ...skill.warnings,
      ...deepWarning === '' ? [] : [deepWarning],
    ]
    if (!deepMode) {
      return { text: raw, ...warnings.length === 0 ? {} : { warnings }, ...sourcePath === undefined ? {} : { sourcePath } }
    }
    let result = raw
    if (deepWarning !== '') result = `${deepWarning}\n\n${result}`
    if (cliArtifact !== undefined) {
      const sections: string[] = []
      if (cliArtifact.summary.trim() !== '') {
        sections.push(`### rea-video 工具取证摘要\n${cliArtifact.summary.trim()}`)
      }
      sections.push(`完整报告：[report.html](${reaVideoReportLink(cliArtifact)})`)
      result = `${result}\n\n---\n\n${sections.join('\n\n')}`
    }
    return { text: result, ...warnings.length === 0 ? {} : { warnings }, ...sourcePath === undefined ? {} : { sourcePath } }
  } finally {
    await batch.cleanup?.()
  }
}

/**
 * 用宿主文本模型服务构造分镜拆解调用器。
 * @param deps - RPC 依赖（含文本模型服务）。
 * @param provider - 服务商路由键。
 * @param model - 模型 id。
 * @param signal - 取消信号（透传到每一次流式调用）。
 * @returns 调用器；宿主未装配文本模型服务时 `undefined`。
 * @throws {Error} 模型不可用 / 无凭证时（由调用方决定是否回落）。
 */
async function createStoryboardCaller(
  deps: WorkbenchRpcDeps,
  provider: string,
  model: string,
  signal?: AbortSignal,
): Promise<StoryboardModelCaller | undefined> {
  const llm = deps.llm
  if (llm === undefined) return undefined
  const choice = { provider, model }
  return async call => callTextOnce(
    deps, choice, call.input,
    { maxTokens: STORYBOARD_STEP_MAX_TOKENS, system: call.system },
    call.signal ?? signal,
  )
}

/**
 * 按资源名在分镜文本里是否出现，回填"这次拆解用到了哪些资源"。
 * @param shots - 分镜表。
 * @param resources - 项目资源。
 * @returns 命中的资源 id（按资源顺序，去重）。
 */
function referencedResourceIds(
  shots: readonly StoryboardShot[],
  resources: readonly { readonly id: string; readonly name: string }[],
): string[] {
  const text = shots.map(shot => `${shot.shot}${shot.characters.join('')}${shot.scene ?? ''}${shot.imagePrompt}${shot.videoPrompt}`).join('\n')
  return resources.filter(resource => text.includes(resource.name)).map(resource => resource.id)
}

/**
 * 校验客户端回传的实体库（线路边界，不信任形状）。
 * @param value - 请求里的 `entities` 字段。
 * @returns 合法的实体库；缺字段或结构不对时 `undefined`（局部重拆退化为只按剧本改）。
 */
function readEntityLibrary(value: unknown): StoryboardEntityLibrary | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const read = (key: 'roles' | 'props' | 'scenes'): Array<{ kind: 'role' | 'prop' | 'scene'; name: string; prompt: string }> | undefined => {
    const entries = record[key]
    if (!Array.isArray(entries)) return undefined
    const kind = key === 'roles' ? 'role' : key === 'props' ? 'prop' : 'scene'
    const parsed: Array<{ kind: 'role' | 'prop' | 'scene'; name: string; prompt: string }> = []
    for (const entry of entries) {
      if (typeof entry !== 'object' || entry === null) continue
      const item = entry as Record<string, unknown>
      if (typeof item['name'] !== 'string' || typeof item['prompt'] !== 'string') continue
      parsed.push({ kind, name: item['name'], prompt: item['prompt'] })
    }
    return parsed
  }
  const roles = read('roles')
  const props = read('props')
  const scenes = read('scenes')
  if (roles === undefined || props === undefined || scenes === undefined) return undefined
  return { roles, props, scenes }
}

/**
 * 上传成片前探一下时长与分辨率。
 *
 * 为什么非探不可：服务端 `Confirm` 只做 HEAD 校验字节数，**不探测媒体**，
 * 库里那三列全来自上传申请体。客户端不送就恒为 0，网页成片列表显示 `0:00`、
 * 详情页显示 `0×0`（2026-12-11 真机发现）。
 *
 * 探测失败一律回落 `undefined`（不发射这几个字段），上传照常——网页靠媒体自身
 * 的元数据也能播，最多少一行信息，不该因此挡住上传。
 */
async function probedMediaSpec(path: string): Promise<MediaSpec | undefined> {
  try {
    const probe = await probeFfmpeg()
    if (!probe.available) return undefined
    const spec = await probeMediaSpec(probe.path ?? 'ffmpeg', path)
    if (spec === undefined) return undefined
    return { ...spec.durationMs === undefined ? {} : { durationMs: spec.durationMs },
      ...spec.width === undefined ? {} : { width: spec.width },
      ...spec.height === undefined ? {} : { height: spec.height } }
  } catch {
    return undefined
  }
}

/**
 * 入轨时探测素材真实时长（2026-11-29）。
 *
 * 与 `assets/probe` 同一套路径边界，但**探测失败不是错误**：ffmpeg 不可用、文件
 * 还没落盘、格式不认识都返回 `undefined`，调用方回落 3s 兜底，入轨照常完成。
 */
async function probedAssetDurationMs(deps: WorkbenchRpcDeps, relative: string): Promise<number | undefined> {
  try {
    const absolute = resolve(deps.outputsDir, relative)
    const known = new Set(await deps.store.referencedAssetPaths())
    const inside = absolute === deps.outputsDir || absolute.startsWith(`${deps.outputsDir}${sep}`)
    if (!inside && !known.has(relative)) return undefined
    // 注入了缓存就直接用（缓存内部已处理 ffmpeg）；没有再自己探一次
    const spec = deps.probeCache === undefined
      ? await (async () => {
        const probe = await probeFfmpeg()
        return probe.available ? probeMediaSpec(probe.path ?? 'ffmpeg', absolute) : undefined
      })()
      : await deps.probeCache.get(absolute)
    return positiveDurationMs(spec)
  } catch {
    return undefined
  }
}

async function answer(deps: WorkbenchRpcDeps, endpoint: string, payload: unknown, signal?: AbortSignal): Promise<unknown> {
  switch (endpoint) {
    // ---- 通用后台任务：提交秒回、宿主执行、切页/断线不丢状态 ---------------------
    case 'background/submit': {
      const manager = backgroundManagerOf(deps)
      const target = text(payload, 'endpoint')
      if (!isBackgroundEndpoint(target)) {
        throw new Error(`invalid workbench payload: endpoint ${target} 不能作为后台任务执行`)
      }
      const jobPayload = field(payload, 'payload')
      if (jobPayload === undefined) throw new Error('invalid workbench payload: payload is required')
      const meta = backgroundMetaFrom(jobPayload)
      const summary = optionalText(payload, 'summary') ?? backgroundSummaryFrom(target, jobPayload)
      const projectId = optionalText(payload, 'projectId') ?? meta.projectId
      const episodeId = optionalText(payload, 'episodeId') ?? meta.episodeId
      const segmentId = optionalText(payload, 'segmentId') ?? meta.segmentId
      const shotId = optionalText(payload, 'shotId') ?? meta.shotId
      const job = await manager.submit({
        endpoint: target,
        payload: jobPayload,
        summary,
        ...projectId === undefined ? {} : { projectId },
        ...episodeId === undefined ? {} : { episodeId },
        ...segmentId === undefined ? {} : { segmentId },
        ...shotId === undefined ? {} : { shotId },
        ...optionalText(payload, 'origin') === undefined ? { origin: target } : { origin: optionalText(payload, 'origin') as string },
        ...optionalText(payload, 'dedupeKey') === undefined ? {} : { dedupeKey: optionalText(payload, 'dedupeKey') as string },
      })
      return { job }
    }
    case 'background/get':
      return { job: await backgroundManagerOf(deps).get(text(payload, 'id')) }
    case 'background/list': {
      const raw = optionalStringArray(payload, 'statuses')
      const statuses = raw === undefined
        ? undefined
        : raw.filter((value): value is BackgroundJobStatus => (BACKGROUND_JOB_STATUSES as readonly string[]).includes(value))
      const jobs = await backgroundManagerOf(deps).list({
        ...optionalText(payload, 'projectId') === undefined ? {} : { projectId: optionalText(payload, 'projectId') as string },
        ...statuses === undefined ? {} : { statuses },
        ...optionalNumber(payload, 'limit') === undefined ? {} : { limit: optionalNumber(payload, 'limit') as number },
      })
      return { jobs: jobs.map(summarizeBackgroundJob) }
    }
    case 'background/cancel':
      return { cancelled: await backgroundManagerOf(deps).cancel(text(payload, 'id')) }
    case 'background/retry':
      return { job: await backgroundManagerOf(deps).retry(text(payload, 'id')) }
    case 'health': {
      const value: WorkbenchHealth = {
        plugin: 'dsh-image-video',
        version: PLUGIN_VERSION,
        channel: WORKBENCH_RPC_CHANNEL,
        provider: deps.provider,
        outputsDir: deps.outputsDir,
        at: new Date().toISOString(),
        ...deps.defaults === undefined ? {} : {
          defaults: (() => {
            const view = deps.defaults!()
            // 模型/分辨率没有覆盖值时，用宿主解析出的实际默认填充，让「当前生效参数」显示真实值
            // （与高级参数「默认模型：xxx」同一口径），而不是「未设置」。null 仍表示无覆盖。
            const resolved = deps.defaultModels?.()
            return {
              ...view,
              ...view.imageModel === null && resolved?.image !== undefined ? { imageModel: resolved.image } : {},
              ...view.videoModel === null && resolved?.video !== undefined ? { videoModel: resolved.video } : {},
              ...view.videoResolution === null && resolved?.resolution !== undefined ? { videoResolution: resolved.resolution } : {},
            }
          })(),
        },
        ...deps.defaultSources === undefined ? {} : { defaultsSources: deps.defaultSources() },
        ...deps.options === undefined ? {} : { options: deps.options() },
      }
      return value
    }
    // 「有没有新版本」只读一端：结果交界面展示，更新动作交给 DSH 插件管理。
    case 'update/check': {
      const force = field(payload, 'force') === true
      const check = deps.updateStatus ?? ((skipCache: boolean) => checkForUpdate({ installed: PLUGIN_VERSION, force: skipCache }))
      return check(force)
    }
    // ---- 阶段 2 首个切片：项目 / 素材 / 产物清单 ----------------------------------
    case 'projects/list':
      return { projects: await deps.store.listProjects() }
    case 'projects/create':
      // 校验放在 handler 这层，错误码才能准确报成 invalid-payload（store 仍持有规则本身）
      return { project: await deps.store.createProject(validated(() => normalizeProjectName(field(payload, 'name')))) }
    // ---- P2-3 L2：云端项目镜像（根 /v1/projects，走 www 登录态） -------------------
    // 这一组只转发协议层，不碰本地项目库：本地目录仍是唯一真源，云端只是元数据镜像。
    case 'projects/cloud-list': {
      const projects: readonly CloudProject[] = await listCloudProjects(await projectCloudRequest(deps, signal))
      return { projects }
    }
    case 'projects/cloud-create': {
      const project = await createCloudProject({
        ...await projectCloudRequest(deps, signal),
        name: text(payload, 'name'),
        clientKey: text(payload, 'clientKey'),
      })
      return { project }
    }
    case 'projects/cloud-pull': {
      const projectId = text(payload, 'projectId')
      const raw = field(payload, 'revision')
      const revision = raw === undefined || raw === null ? undefined : Number(raw)
      if (revision !== undefined && (!Number.isInteger(revision) || revision < 0)) {
        throw new Error('revision 必须是非负整数')
      }
      const exactRevision = field(payload, 'exactRevision') === true
      const snapshot: CloudSyncSnapshot | undefined = await pullCloudSync({
        ...await projectCloudRequest(deps, signal),
        projectId,
        ...revision === undefined ? {} : { revision },
        ...exactRevision ? { exactRevision: true } : {},
      })
      // 304 必须和「远端是空项目」分开：前者不改本地，后者会真的拿到 revision=0 空壳。
      return snapshot === undefined ? { modified: false } : { modified: true, snapshot }
    }
    case 'projects/cloud-push': {
      const projectId = text(payload, 'projectId')
      const baseRevision = Number(field(payload, 'baseRevision'))
      if (!Number.isInteger(baseRevision) || baseRevision < 0) throw new Error('baseRevision 必须是非负整数')
      const summary = field(payload, 'summary')
      if (summary === undefined) throw new Error('summary 必填')
      try {
        const revision = await pushCloudSync({
          ...await projectCloudRequest(deps, signal),
          projectId,
          baseRevision,
          contentHash: optionalText(payload, 'contentHash') ?? '',
          summary,
          syncJson: text(payload, 'syncJson'),
        })
        return { revision }
      } catch (error) {
        // 冲突要带远端 syncJson 和双方 summary，浏览器才做得出只读的差异面板。
        if (error instanceof ProjectCloudError && error.code === 'SYNC_CONFLICT') {
          throw new WorkbenchEndpointError('SYNC_CONFLICT', error.message,
            error.conflict === undefined ? {} : { conflict: error.conflict })
        }
        throw error
      }
    }
    case 'projects/cloud-revisions': {
      const revisions: readonly CloudProjectRevision[] = await listCloudRevisions({
        ...await projectCloudRequest(deps, signal),
        projectId: text(payload, 'projectId'),
      })
      return { revisions }
    }
    case 'projects/cloud-members': {
      const member: CloudProjectMember = await addCloudMember({
        ...await projectCloudRequest(deps, signal),
        projectId: text(payload, 'projectId'),
        email: text(payload, 'email'),
        role: text(payload, 'role'),
      })
      return { member }
    }
    // P2-4 L3-A：云端成片库。项目 id 是**云端** id；字节只从 outputs 目录出
    // （路径边界在宿主这层校验，协议层不碰文件系统）。
    case 'projects/cloud-media-list': {
      const projectId = text(payload, 'projectId')
      const media = await listCloudMedia({ ...await projectCloudRequest(deps, signal), projectId })
      return {
        media,
        // 网页端只读页面地址：面板要能给出「点这里看」的真实链接，而不是让人自己拼。
        webUrl: `${cloudBaseUrl(deps).replace(/\/+$/, '')}/projects/${encodeURIComponent(projectId)}`,
      }
    }
    case 'projects/cloud-media-upload': {
      const projectId = text(payload, 'projectId')
      const root = resolve(deps.outputsDir)
      const absolute = resolve(root, text(payload, 'path'))
      if (absolute !== root && !absolute.startsWith(`${root}${sep}`)) {
        throw new WorkbenchHostError('HOST_CLOUD_MEDIA_OUTPUT_SCOPE')
      }
      const revision = Number(field(payload, 'revision'))
      try {
        const media = await uploadCloudMedia({
          cloud: await projectCloudRequest(deps, signal),
          projectId,
          filePath: absolute,
          // 服务端确认只做 HEAD（拿字节数），时长/分辨率得客户端送——不送网页端就是 0:00。
          probe: path => probedMediaSpec(path),
          ...Number.isInteger(revision) && revision > 0 ? { revision } : {},
        })
        return { media }
      } catch (error) {
        // code 要穿过信封（413 超限 / 409 没传上），界面才能说清楚断在哪一步。
        if (error instanceof ProjectMediaUploadError) {
          throw new WorkbenchEndpointError(error.code ?? 'MEDIA_UPLOAD_FAILED', error.message)
        }
        throw error
      }
    }
    case 'projects/cloud-media-delete': {
      await deleteCloudMedia({
        ...await projectCloudRequest(deps, signal),
        projectId: text(payload, 'projectId'),
        mediaId: text(payload, 'mediaId'),
      })
      return { deleted: true }
    }
    // 本地快照：由 `toSyncSlice(manifest)` 产出（与导出项目包同源），不写盘、不复制素材。
    // 拆成独立端点是因为「生成在宿主、提交在协议层」：浏览器侧不该自己拼 syncJson。
    case 'projects/cloud-local': {
      const snapshot = await buildLocalSyncSnapshot({
        store: deps.store,
        projectId: text(payload, 'projectId'),
      })
      return { snapshot }
    }
    // 同步基线（上次成功提交/拉取的完整 syncJson）：几百 KB，落 workbench 目录而不是 localStorage。
    // 读不到返回 `null` 而不是 `{}`——"没有基线"必须与"基线是空的"分开。
    case 'projects/cloud-base-read':
      return { base: await readSyncBase(deps.store, text(payload, 'projectId')) ?? null }
    case 'projects/cloud-base-save': {
      const revision = Number(field(payload, 'revision'))
      if (!Number.isInteger(revision) || revision < 0) throw new Error('revision 必须是非负整数')
      await writeSyncBase(deps.store, text(payload, 'projectId'), {
        revision,
        syncJson: text(payload, 'syncJson'),
        contentHash: optionalText(payload, 'contentHash') ?? '',
        savedAt: new Date().toISOString(),
      })
      return { saved: true }
    }
    // 冲突三选一的「另存为新项目」：本地复制一份（记录复制、媒体文件不复制）。
    case 'projects/duplicate':
      return {
        project: await deps.store.duplicateProject(
          text(payload, 'projectId'),
          optionalText(payload, 'name'),
        ),
      }
    // 拉取落地：把远端 syncJson 导入为**新项目**（结构导入），原项目一个字不动。
    // 首次拉取与冲突里的「拉取后重做」同一条路：宁可多一个副本，也不静默覆盖本地编辑。
    case 'projects/cloud-import': {
      const syncJson = text(payload, 'syncJson')
      let parsed: Record<string, unknown>
      try {
        parsed = JSON.parse(syncJson) as Record<string, unknown>
      } catch {
        throw new Error('syncJson 不是合法 JSON，不能导入')
      }
      const projectSection = parsed.project as { name?: unknown } | undefined
      if (typeof projectSection?.name !== 'string') throw new Error('syncJson 缺少 project.name，不能导入')
      const directory = await mkdtemp(join(tmpdir(), 'dsh-cloud-sync-'))
      try {
        // 复用项目包导入器：写一份 manifest.json，structure-only 让缺素材片段保留占位。
        await writeFile(join(directory, 'manifest.json'), `${JSON.stringify(parsed, null, 2)}\n`, 'utf8')
        const imported = await deps.store.batch(() => importProjectPackage({
          store: deps.store, packageDir: directory, outputsDir: deps.outputsDir, promptLibrary: promptLibraryFor(deps),
          mode: 'structure-only',
          nameSuffix: optionalText(payload, 'nameSuffix') ?? '（云端）',
        }))
        return { imported }
      } finally {
        await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(() => undefined)
      }
    }
    case 'projects/remove':
      return { removed: await deps.store.removeProject(text(payload, 'id')) }
    case 'assets/list':
      return { assets: await deps.store.listAssets(optionalText(payload, 'projectId')) }
    // `A152`：批量登记素材（「登记全部未登记产物」一次调用，避免 N 次往返）
    case 'assets/attach-many': {
      const projectId = text(payload, 'projectId')
      const items = field(payload, 'items')
      if (!Array.isArray(items)) throw new Error('items 必须是数组')
      let created = 0
      const results: unknown[] = []
      await deps.store.batch(async () => {
        for (const item of items.slice(0, MAX_BULK_ATTACH)) {
          const record = (item ?? {}) as Record<string, unknown>
          const path = typeof record.path === 'string' ? record.path.trim() : ''
          if (path === '') continue
          const kind = typeof record.kind === 'string' && record.kind !== ''
            ? record.kind
            : mediaKindOf(path) ?? 'image'
          const bytes = typeof record.bytes === 'number' ? record.bytes : undefined
          const attached = await deps.store.attachAsset({
            projectId, path, kind,
            ...bytes === undefined ? {} : { bytes },
          })
          if (attached.created) created += 1
          results.push(attached.asset)
        }
      })
      return { created, assets: results }
    }
    case 'assets/attach': {
      const attached = await deps.store.attachAsset({
        projectId: text(payload, 'projectId'),
        path: text(payload, 'path'),
        kind: validated(() => normalizeMediaKind(text(payload, 'kind'))),
        bytes: optionalNumber(payload, 'bytes'),
        provider: optionalText(payload, 'provider'),
        model: optionalText(payload, 'model'),
        prompt: optionalText(payload, 'prompt'),
      })
      return attached
    }
    // 对话卡片入口的后端（`T6-1`）：卡片只给一个文件路径，由宿主决定放进哪个项目/时间轴
    case 'assets/quick-add': {
      // Track B 传 `{ projectId, assetId?, path? }`：优先按素材 id 解析真实路径
      const assetId = optionalText(payload, 'assetId')
      let path = optionalText(payload, 'path')
      if (path === undefined && assetId !== undefined) {
        const projectId = optionalText(payload, 'projectId')
        const assets = projectId === undefined ? [] : await deps.store.listAssets(projectId)
        path = assets.find(asset => asset.id === assetId)?.path
      }
      if (path === undefined) throw new Error('提示词提取需要 path 或 assetId')
      const explicit = optionalText(payload, 'projectId')
      const listed = await deps.store.listProjects()
      const project = explicit !== undefined && explicit !== ''
        ? listed.find(candidate => candidate.id === explicit)
        : listed[0]
      const target = project ?? await deps.store.createProject('对话素材')
      // 显式 kind 优先（图片/视频/音频都收），否则按扩展名推断；推断不出才退回 video
      const declaredKind = field(payload, 'kind')
      const kind = declaredKind === 'image' || declaredKind === 'video' || declaredKind === 'audio'
        ? declaredKind
        : mediaKindOf(path) ?? 'video'
      // 卡片只给路径，字节数由宿主补：先量一下，量不到就不写
      const { stat } = await import('node:fs/promises')
      const size = await stat(path).then(info => info.size).catch(() => undefined)
      const attached = await deps.store.attachAsset({
        projectId: target.id, path, kind,
        ...size === undefined ? {} : { bytes: size },
        ...optionalText(payload, 'prompt') === undefined ? {} : { prompt: optionalText(payload, 'prompt') },
        ...optionalText(payload, 'model') === undefined ? {} : { model: optionalText(payload, 'model') },
        ...optionalText(payload, 'provider') === undefined ? {} : { provider: optionalText(payload, 'provider') },
      })
      if (field(payload, 'intoTimeline') !== true) {
        return { projectId: target.id, projectName: target.name, asset: attached.asset, created: attached.created }
      }
      // 放进时间轴：用该项目最近的时间轴；没有就建一条三轨的
      const timelines = await deps.store.listTimelines(target.id)
      const existing = timelines[0]
      const base = existing ?? await deps.store.saveTimeline({
        projectId: target.id, name: `${target.name} 成片`,
        tracks: [
          { id: 'v1', kind: 'video', clips: [] },
          { id: 'a1', kind: 'audio', clips: [] },
          { id: 's1', kind: 'subtitle', clips: [] },
        ],
      })
      // 显式传入优先；没传就按素材真实时长，探测不到才用兜底值
      const rawDuration = field(payload, 'durationMs')
      const declaredDurationMs = typeof rawDuration === 'number' && Number.isFinite(rawDuration)
        ? Math.max(1, Math.round(rawDuration))
        : undefined
      const probedDurationMs = declaredDurationMs === undefined && (kind === 'video' || kind === 'audio')
        ? await probedAssetDurationMs(deps, path)
        : undefined
      const durationMs = declaredDurationMs ?? probedDurationMs ?? DEFAULT_CLIP_DURATION_MS
      let clipId = ''
      const tracks = base.tracks.map(track => {
        if (track.kind !== 'video') return { ...track, clips: [...track.clips] }
        const end = track.clips.reduce((longest, clip) => Math.max(longest, clip.startMs + clip.durationMs), 0)
        clipId = newWorkbenchId('clip')
        return { ...track, clips: [...track.clips, { id: clipId, assetPath: attached.asset.path, startMs: end, durationMs }] }
      })
      const saved = await deps.store.saveTimeline({
        id: base.id, projectId: base.projectId, name: base.name,
        tracks, frameRate: base.frameRate, burnSubtitles: base.burnSubtitles,
      })
      return { projectId: target.id, projectName: target.name, asset: attached.asset, created: attached.created, timelineId: saved.id, clipId }
    }
    // `A-2`：批量删除素材（多选删除一次调用，避免 N 次往返）
    case 'assets/remove-many': {
      const raw = field(payload, 'ids')
      if (!Array.isArray(raw)) throw new Error('ids 必须是字符串数组')
      const ids = raw.filter((entry): entry is string => typeof entry === 'string' && entry !== '')
      const force = field(payload, 'force') === true
      let removed = 0
      const skipped: Array<{ id: string; reason: string }> = []
      await deps.store.batch(async () => {
        for (const id of ids.slice(0, 200)) {
          try {
            const ok = await deps.store.removeAsset(id, force ? { force: true } : {})
            if (ok) removed += 1
            else skipped.push({ id, reason: '不存在' })
          } catch (error) {
            skipped.push({ id, reason: error instanceof Error ? error.message : String(error) })
          }
        }
      })
      return { removed, skipped }
    }
    case 'assets/remove':
      return {
        removed: await deps.store.removeAsset(text(payload, 'id'), field(payload, 'force') === true ? { force: true } : {}),
      }
    case 'projects/rename': {
      const id = text(payload, 'id')
      const project = await deps.store.renameProject(id, validated(() => normalizeProjectName(field(payload, 'name'))))
      if (project === undefined) throw new Error(`unknown project: ${id}`)
      return { project }
    }
    // ---- 创作资源（阶段 2）------------------------------------------------------
    case 'resources/list': {
      const kind = optionalText(payload, 'kind')
      const folder = optionalText(payload, 'folder')
      const resources = await deps.store.listResources(
        text(payload, 'projectId'),
        kind === undefined ? undefined : validated(() => normalizeResourceKind(kind)),
        folder === undefined || folder === '' ? undefined : folder,
      )
      // `B-7`：同时给出该项目的分类清单（扁平），界面不用自己聚合
      const all = await deps.store.listResources(text(payload, 'projectId'))
      const folders = [...new Set(all.map(resource => resource.folder).filter((entry): entry is string => entry !== undefined))].sort((left, right) => left.localeCompare(right, 'zh'))
      return { resources, folders }
    }
    case 'resources/create':
      return {
        resource: await deps.store.createResource({
          projectId: text(payload, 'projectId'),
          kind: validated(() => normalizeResourceKind(text(payload, 'kind'))),
          name: validated(() => normalizeResourceName(field(payload, 'name'))),
          note: optionalText(payload, 'note'),
          ...optionalText(payload, 'folder') === undefined ? {} : { folder: optionalText(payload, 'folder') as string },
          ...field(payload, 'keyframes') === undefined ? {} : { keyframes: field(payload, 'keyframes') },
          ...optionalText(payload, 'assetPath') === undefined ? {} : { assetPath: optionalText(payload, 'assetPath') as string },
          ...Array.isArray(field(payload, 'assetPaths')) ? { assetPaths: (field(payload, 'assetPaths') as unknown[]).filter((entry): entry is string => typeof entry === 'string') } : {},
          ...field(payload, 'roleCard') === undefined ? {} : { roleCard: field(payload, 'roleCard') },
        }),
      }
    // `A153`：改资源（改名 / 备注 / 参考图；`assetPath: null` 表示清除参考图）
    case 'resources/update': {
      const id = text(payload, 'id')
      const resource = await deps.store.updateResource(id, {
        ...field(payload, 'name') === undefined ? {} : { name: field(payload, 'name') },
        ...optionalText(payload, 'note') === undefined ? {} : { note: optionalText(payload, 'note') as string },
        ...field(payload, 'folder') === undefined
          ? {}
          : { folder: field(payload, 'folder') === null ? null : text(payload, 'folder') },
        ...field(payload, 'assetPath') === undefined
          ? {}
          : { assetPath: field(payload, 'assetPath') === null ? null : text(payload, 'assetPath') },
        ...field(payload, 'assetPaths') === undefined
          ? {}
          : { assetPaths: field(payload, 'assetPaths') === null ? null : (field(payload, 'assetPaths') as unknown[]).filter((entry): entry is string => typeof entry === 'string') },
        ...field(payload, 'roleCard') === undefined
          ? {}
          : { roleCard: field(payload, 'roleCard') },
        ...field(payload, 'keyframes') === undefined
          ? {}
          : {
            keyframes: field(payload, 'keyframes') === null
              ? null
              : field(payload, 'keyframes') as readonly MotionKeyframe[],
          },
      })
      if (resource === undefined) throw new Error(`unknown resource: ${id}`)
      return { resource }
    }
    case 'resources/remove':
      return {
        removed: await deps.store.removeResource(text(payload, 'id'), field(payload, 'force') === true ? { force: true } : {}),
      }
    case 'tasks/list': {
      const limit = optionalNumber(payload, 'limit')
      const projectId = optionalText(payload, 'projectId')
      const episodeId = optionalText(payload, 'episodeId')
      return { tasks: await deps.store.listTasks(limit ?? undefined, projectId, episodeId) }
    }
    // ---- 集 / 分段 / 分镜（剧集四层结构）----------------------------------------
    case 'episodes/list':
      return { episodes: await deps.store.listEpisodes(text(payload, 'projectId')) }
    case 'episodes/create':
      return {
        episode: await deps.store.createEpisode(text(payload, 'projectId'), {
          ...field(payload, 'no') === undefined ? {} : { no: field(payload, 'no') },
          ...field(payload, 'title') === undefined ? {} : { title: field(payload, 'title') },
          ...field(payload, 'card') === undefined ? {} : { card: field(payload, 'card') },
        }),
      }
    case 'episodes/get':
      return { episode: await deps.store.getEpisode(text(payload, 'id')) }
    case 'episodes/update':
      return {
        episode: await deps.store.updateEpisode(text(payload, 'id'), {
          ...field(payload, 'no') === undefined ? {} : { no: field(payload, 'no') },
          ...field(payload, 'title') === undefined ? {} : { title: field(payload, 'title') },
          ...field(payload, 'remark') === undefined ? {} : { remark: field(payload, 'remark') },
          ...field(payload, 'card') === undefined ? {} : { card: field(payload, 'card') },
          ...field(payload, 'script') === undefined ? {} : { script: field(payload, 'script') },
        }),
      }
    case 'episodes/remove':
      return { removed: await deps.store.deleteEpisode(text(payload, 'id'), field(payload, 'force') === true) }
    case 'episodes/reorder':
      return {
        episodes: await deps.store.reorderEpisodes(text(payload, 'projectId'), stringArray(payload, 'order')),
      }
    case 'episodes/resources':
      return {
        refs: await deps.store.episodeResources(text(payload, 'id'), episodeRefAction(payload), refInput(payload)),
      }
    case 'episodes/assets':
      return {
        refs: await deps.store.episodeAssets(text(payload, 'id'), episodeRefAction(payload), refInput(payload)),
      }
    case 'segments/list':
      return { segments: await deps.store.listSegments(text(payload, 'episodeId')) }
    case 'segments/create':
      return { segment: await deps.store.createSegment(text(payload, 'episodeId'), segmentInput(payload)) }
    case 'segments/update':
      return { segment: await deps.store.updateSegment(text(payload, 'id'), segmentInput(payload)) }
    case 'segments/remove':
      return { removed: await deps.store.deleteSegment(text(payload, 'id')) }
    // 剧本自动拆段：交给所选文本模型按剧情/场景切分，并逐段落库。
    case 'episodes/split':
      return await splitEpisode(deps, payload, signal)
    // 剧本 → 集 → 分段 → 分镜：一次生成整棵结构并落库（每级都能再手动增删）。
    case 'episodes/generate':
      return await generateEpisodesWithAssets(deps, payload, signal)
    // 两阶段批量生成：start 建任务、step 跑一集、status 读进度、stop 取消、review 机械校验
    case 'jobs/start':
      return { job: await startGenerationJob(deps, payload) }
    case 'jobs/step':
      return { item: await runGenerationJobStep(deps, payload, signal) }
    // 后台跑完整个任务：秒回 ack，宿主异步循环逐集生成，前端轮询 status 看进度。
    // 这样前端不再 await 长 RPC，不会撞连接超时；切 tab / 关页面也不中断。
    case 'jobs/run-worker': {
      const jobId = text(payload, 'jobId')
      const job = await deps.store.getGenerationJob(jobId)
      if (job === undefined) throw new WorkbenchHostError('HOST_TASK_NOT_FOUND')
      const started = runGenerationWorker(deps, jobId, payload)
      return { started, jobId }
    }
    case 'jobs/status':
      return { job: await deps.store.getGenerationJob(text(payload, 'jobId')) }
    case 'jobs/list':
      return { jobs: await deps.store.listGenerationJobs(text(payload, 'projectId')) }
    case 'jobs/stop': {
      const jobId = text(payload, 'jobId')
      const job = await deps.store.getGenerationJob(jobId)
      if (job === undefined) throw new WorkbenchHostError('HOST_TASK_NOT_FOUND')
      // 中断在途 worker 的模型调用，避免取消后本批仍落库。
      runningGenerationWorkers.get(jobId)?.abort()
      const stopped: GenerationJob = { ...job, status: 'cancelled', updatedAt: new Date().toISOString() }
      return { job: await deps.store.saveGenerationJob(stopped) }
    }
    case 'jobs/review':
      return { review: await reviewGenerationJob(deps, payload) }
    // 生成剧本后的资产富化：提取角色 / 场景 / 服装 / 道具 → 建资源并写提示词 → 按分镜补引用（只产文本，不出图）
    case 'episodes/enrich-assets':
      return await enrichEpisodeAssets(deps, payload, signal)
    // 自动取数：按剧本内容让模型推荐集 / 段 / 镜三级数量，不落库。
    case 'episodes/suggestCounts':
      return await suggestEpisodeCounts(deps, payload, signal)
    // 分集表：剧本 / 一句话创意 → 分集表（标题 + 卡片），界面据此直接建集（一步）。
    case 'episodes/outline':
      return await outlineEpisodes(deps, payload, signal)
    // 节奏体检：纯规则、零模型，只读 store。
    case 'episodes/rhythm-check':
      return await rhythmCheck(deps, payload)
    // 剧本实体提取：剧本生成页的角色 / 场景 / 道具·服装三个分区共用。
    case 'entities/extract':
      return await extractEntities(deps, payload, signal)
    // 文本模型目录：剧本模块「模型」选择器的候选（宿主 ctx.llm，与图片/视频服务商无关）。
    case 'llm/models': {
      const llm = deps.llm
      if (llm === undefined) throw new WorkbenchHostError('HOST_NO_TEXT_MODEL_SERVICE')
      const models: Array<{ provider: string; providerName: string; id: string; name: string }> = []
      const failures: Array<{ provider: string; message: string }> = []
      for (const provider of llm.listProviders()) {
        try {
          const listed = await llm.listModels(provider.id)
          for (const entry of listed) {
            // 生图 / 生视频模型也能从 llm 目录里列出来，但文本模型选择器不该看到它们。
            // 只按模型 id / 模态过滤：threevideo 等网关下的 deepseek-flash / deepseek-v4-pro
            // 是真正可用的文本模型，必须保留。
            if (!isTextModelEntry({ ...entry, provider: provider.id })) continue
            models.push({ provider: provider.id, providerName: provider.name, id: entry.id, name: entry.name })
          }
        } catch (error) {
          // 单个服务商的目录不可用不该拖垮其它服务商：如实记下原因，界面只列成功的那部分
          failures.push({ provider: provider.id, message: error instanceof Error ? error.message : String(error) })
        }
      }
      // 服务商网关目录里的文本模型也并入下拉：宿主 llm 未注册 threevideo 适配器，
      // 但这些模型可由网关自身的 /chat/completions 直接调用（见 callTextOnce/gateway-text）。
      // 仅当宿主注入了网关文本凭证时并入，避免旧宿主出现点了必崩的幽灵项。
      if (deps.gatewayText !== undefined && deps.gatewayProvider !== undefined) {
        const gateway = deps.gatewayProvider
        const compact = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/gu, '')
        const existing = new Set(models.map(model => `${model.provider}::${compact(model.id)}`))
        const probe = await probeModelCatalog(deps, false)
        if (probe.ok) {
          for (const id of probe.ids) {
            if (providerModelKind(id) !== 'text') continue
            const key = `${gateway}::${compact(id)}`
            if (existing.has(key)) continue
            existing.add(key)
            models.push({ provider: gateway, providerName: gateway, id, name: id })
          }
        }
      }
      return { models, failures }
    }
    case 'storyboards/list':
      return { storyboards: await deps.store.listStoryboards(text(payload, 'episodeId')) }
    case 'storyboards/get':
      return { storyboard: await deps.store.getStoryboard(text(payload, 'id')) }
    case 'storyboards/save':
      return {
        storyboard: await deps.store.upsertStoryboard({
          ...field(payload, 'id') === undefined ? {} : { id: text(payload, 'id') },
          ...field(payload, 'episodeId') === undefined ? {} : { episodeId: text(payload, 'episodeId') },
          segmentId: text(payload, 'segmentId'),
          ...field(payload, 'skillId') === undefined ? {} : { skillId: field(payload, 'skillId') },
          ...field(payload, 'skillIds') === undefined ? {} : { skillIds: field(payload, 'skillIds') },
          ...field(payload, 'skillDigest') === undefined ? {} : { skillDigest: field(payload, 'skillDigest') },
          shots: field(payload, 'shots') ?? [],
        }),
      }
    case 'storyboards/remove':
      return { removed: await deps.store.deleteStoryboard(text(payload, 'id')) }
    case 'episodes/export': {
      const episodeId = text(payload, 'episodeId')
      return {
        export: await exportEpisode({
          store: deps.store,
          episodeId,
          targetDir: join(deps.outputsDir, 'episodes', episodeId),
        }),
      }
    }
    // 编剧协作包（体检报告 9.4 P2）：分集表 / 人物小传 / 场景表 / 连续性清单，一份 Markdown。
    // 纯文本、零模型、零付费；缺字段照实写占位，导出永远不拦创作。
    case 'episodes/export-screenplay': {
      const projectId = text(payload, 'projectId')
      const episodes = await deps.store.listEpisodes(projectId)
      const resources = await deps.store.listResources(projectId)
      const project = (await deps.store.listProjects()).find(item => item.id === projectId)
      const markdown = buildScreenplayPackMarkdown({
        projectName: project?.name ?? '未命名项目',
        episodes,
        resources,
      })
      const dir = join(deps.outputsDir, 'screenplay', projectId)
      await mkdir(dir, { recursive: true })
      const path = join(dir, 'screenplay.md')
      await writeFile(path, markdown, 'utf8')
      return { screenplay: { path, markdown, episodes: episodes.length } }
    }
    // 单集导入：浏览器没有真实路径，走 base64 文本；桌面壳也可传 path。
    case 'episodes/import': {
      const projectId = text(payload, 'projectId')
      const base64 = optionalText(payload, 'base64')
      const content = base64 === undefined
        ? await readFile(text(payload, 'path'), 'utf8')
        : Buffer.from(base64, 'base64').toString('utf8')
      let manifest: unknown
      try {
        manifest = JSON.parse(content)
      } catch {
        throw new WorkbenchHostError('HOST_IMPORT_INVALID_JSON')
      }
      return { imported: await deps.store.importEpisode({ projectId, manifest }) }
    }
    // ---- 双技能库（导演库 / 逆向库）--------------------------------------------
    case 'prompt-skills/list': {
      return { skills: deps.promptSkills?.list() ?? [] }
    }
    case 'skills/list': {
      const kind = optionalText(payload, 'kind')
      return {
        skills: await skillLibraryFor(deps).list({
          ...kind === undefined ? {} : { kind },
          ...field(payload, 'enabled') === true ? { enabledOnly: true } : {},
        }),
      }
    }
    case 'skills/get':
      return { skill: await skillLibraryFor(deps).get(text(payload, 'id')) }
    case 'skills/save':
      return {
        skill: await skillLibraryFor(deps).save({
          ...optionalText(payload, 'id') === undefined ? {} : { id: optionalText(payload, 'id') as string },
          kind: text(payload, 'kind'),
          name: text(payload, 'name'),
          description: optionalText(payload, 'description') ?? '',
          prompt: text(payload, 'prompt'),
        }),
      }
    case 'skills/import':
      return {
        skill: await skillLibraryFor(deps).import({
          kind: text(payload, 'kind'),
          source: text(payload, 'source'),
        }),
      }
    case 'skills/toggle': {
      const enabled = field(payload, 'enabled')
      if (typeof enabled !== 'boolean') throw new Error('invalid workbench payload: enabled must be a boolean')
      return { skill: await skillLibraryFor(deps).toggle(text(payload, 'id'), enabled) }
    }
    case 'skills/remove':
      return { removed: await skillLibraryFor(deps).remove(text(payload, 'id')) }
    case 'skills/reveal': {
      const directory = await skillLibraryFor(deps).directoryOf(text(payload, 'id'))
      const reveal = deps.revealPath === undefined
        ? { ok: false, path: directory, reason: '宿主未装配目录打开能力' }
        : await deps.revealPath(directory)
      return { reveal }
    }
    // ---- 技能包（`P2-2`）：技能 + 提示词 + 工作流模板打成一份 JSON -------------------
    case 'skills/export-pack': {
      const library = skillLibraryFor(deps)
      const all = await library.list()
      const idsField = field(payload, 'skillIds')
      if (idsField !== undefined && !Array.isArray(idsField)) {
        // 静默当成"没指定"会把全部技能都打进去：用户以为只导了 3 条，实际是 200 条
        throw new Error('invalid workbench payload: skillIds must be an array of skill ids')
      }
      const requested = Array.isArray(idsField)
        ? idsField.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
        : undefined
      const includeBuiltins = field(payload, 'includeBuiltins') === true
      const projectId = optionalText(payload, 'projectId')
      // 内置技能是插件自带的：同一版本的插件到哪台机器都有，默认不带（包更小、diff 更干净）；
      // 要"自包含"就显式勾上，换到别的插件版本时包里的那份仍然能用。
      const chosen = all.filter(skill =>
        (requested === undefined ? (includeBuiltins || !skill.builtin) : requested.includes(skill.id)))
      // 提示词：给了项目就带"本项目的 + 全局的"，没给项目只带全局的（别的剧集的提示词不该混进来）
      const prompts = (await promptLibraryFor(deps).list())
        .filter(prompt => projectId === undefined
          ? prompt.projectId === undefined
          : prompt.projectId === undefined || prompt.projectId === projectId)
      const workflows = projectId === undefined ? [] : await deps.store.listWorkflows(projectId)
      const pack = buildSkillPack({
        skills: chosen.map(skill => ({
          kind: skill.kind, id: skill.id, name: skill.name,
          description: skill.description, prompt: skill.prompt,
        })),
        prompts: prompts.map(prompt => ({
          id: prompt.id, name: prompt.name, text: prompt.text,
          ...prompt.category === undefined ? {} : { category: prompt.category },
          ...prompt.fields === undefined ? {} : { fields: prompt.fields },
        })),
        workflows: workflows.map(workflow => ({
          name: workflow.name, nodes: workflow.nodes, edges: workflow.edges,
        })),
        ...optionalText(payload, 'name') === undefined ? {} : { name: optionalText(payload, 'name') },
        ...optionalText(payload, 'version') === undefined ? {} : { version: optionalText(payload, 'version') },
        // 署名随包走：换机器后包里没有任何账号信息，这是"谁整理的"唯一线索
        ...optionalText(payload, 'author') === undefined ? {} : { author: optionalText(payload, 'author') },
      })
      // 安全边界：导出是写盘动作，只落在 packages/skill-packs/ 之下
      const base = resolve(deps.outputsDir, '..', 'packages', 'skill-packs')
      const target = resolve(base, skillPackFileName(pack.name, pack.version))
      if (!target.startsWith(base + sep)) throw new Error('技能包文件名越界：拒绝写入')
      await mkdir(base, { recursive: true })
      const body = `${JSON.stringify(pack, undefined, 2)}\n`
      await writeFile(target, body, 'utf8')
      return {
        pack: {
          path: target, bytes: Buffer.byteLength(body, 'utf8'), checksum: pack.checksum,
          name: pack.name, version: pack.version,
          ...pack.author === undefined ? {} : { author: pack.author },
          skills: pack.skills.length, prompts: pack.prompts.length, workflows: pack.workflows.length,
        },
      }
    }
    // 预检与导入都吃「本地路径」或「浏览器粘进来的 base64」：桌面壳给路径，网页给文本。
    case 'skills/inspect-pack': {
      const raw = await readSkillPackPayload(payload)
      const projectId = optionalText(payload, 'projectId')
      return { inspection: inspectSkillPack(raw, await skillPackExistingFor(deps, projectId)) }
    }
    case 'skills/import-pack': {
      const raw = await readSkillPackPayload(payload)
      const projectId = optionalText(payload, 'projectId')
      const plan = planSkillPackImport(raw, await skillPackExistingFor(deps, projectId))
      const library = skillLibraryFor(deps)
      const promptsLibrary = promptLibraryFor(deps)
      const rejected = [...plan.rejected]
      let skills = 0
      let prompts = 0
      let workflows = 0
      for (const skill of plan.skills) {
        try {
          await library.save({
            id: skill.id, kind: skill.kind, name: skill.name,
            description: skill.description, prompt: skill.prompt,
          })
          skills += 1
        } catch (error) {
          // 单条写不进去就记下来继续：不能因为一条让用户以为"整包都没导进来"
          rejected.push({ path: `skills:${skill.id}`, reason: error instanceof Error ? error.message : String(error) })
        }
      }
      for (const prompt of plan.prompts) {
        try {
          await promptsLibrary.save({
            id: prompt.id, name: prompt.name, text: prompt.text,
            ...prompt.category === undefined ? {} : { category: prompt.category },
            ...prompt.fields === undefined ? {} : { fields: prompt.fields },
          })
          prompts += 1
        } catch (error) {
          rejected.push({ path: `prompts:${prompt.id}`, reason: error instanceof Error ? error.message : String(error) })
        }
      }
      await deps.store.batch(async () => {
        for (const workflow of plan.workflows) {
          // 计划里没有 projectId 时工作流已经进 rejected 了；这里再挡一次，避免把
          // "undefined" 当项目 id 传给 store 变成一个看不懂的报错
          if (projectId === undefined) continue
          try {
            await deps.store.saveWorkflow({
              projectId, name: workflow.name,
              nodes: workflow.nodes, edges: workflow.edges,
            })
            workflows += 1
          } catch (error) {
            rejected.push({ path: `workflows:${workflow.name}`, reason: error instanceof Error ? error.message : String(error) })
          }
        }
      })
      return { imported: { skills, prompts, workflows, copied: plan.copied, rejected } }
    }
    // ---- 云端技能库（B3）：列包 → 取原料 → 本地拼包 → 复用现有导入纪律 ---------------
    case 'skills/cloud-list': {
      const packs: readonly CloudPackSummary[] = await listCloudPacks({
        baseUrl: cloudBaseUrl(deps),
        bearer: await cloudBearer(deps),
        ...deps.cloudFetch === undefined ? {} : { fetch: deps.cloudFetch },
        ...signal === undefined ? {} : { signal },
      })
      return { packs }
    }
    // ---- 云端散条技能（B6）：列条目 → 按 slug 单条导入 ----------------------------
    // 服务端只给"整批条目"端点（没有按 slug 取单条），宿主按登录态缓存整批；
    // 正文不回给界面，只在本地导入时从缓存里取。
    case 'skills/cloud-definitions': {
      const cache = await cachedCloudDefinitions(deps, signal, field(payload, 'force') === true)
      return {
        definitions: cache.definitions.map(entry => ({
          slug: entry.slug, kind: entry.kind, name: entry.name, description: entry.description,
          version: entry.version, origin: entry.origin, labels: entry.labels,
          ...entry.sourceUrl === undefined ? {} : { sourceUrl: entry.sourceUrl },
        })),
        total: cache.definitions.length,
      }
    }
    case 'skills/cloud-import-definition': {
      const slug = text(payload, 'slug')
      const cache = await cachedCloudDefinitions(deps, signal)
      const definition = cache.bySlug.get(slug)
      if (definition === undefined) throw new Error(`云端没有这条技能：${slug}`)
      const library = skillLibraryFor(deps)
      const existing = new Set((await library.list()).map(skill => skill.id))
      let id = definition.slug
      let copy = 0
      while (existing.has(id)) {
        copy += 1
        id = `${definition.slug}-copy-${copy}`
      }
      // 同 id 一律生成副本：云端重导入不能把用户在本机改过的版本盖掉。
      const skill = await library.save({
        id,
        kind: definition.kind,
        name: copy === 0 ? definition.name : `${definition.name}（导入${copy}）`,
        description: definition.description,
        prompt: definition.prompt,
        source: definition.sourceUrl ?? `cloud:${definition.slug}`,
      })
      return { skill, copied: copy > 0 }
    }
    case 'skills/cloud-sync': {
      const bearer = await cloudBearer(deps)
      const id = text(payload, 'id')
      const version = optionalText(payload, 'version')
      const projectId = optionalText(payload, 'projectId')
      const bundle = await getCloudPackBundle({
        baseUrl: cloudBaseUrl(deps),
        bearer,
        id,
        ...version === undefined ? {} : { version },
        ...deps.cloudFetch === undefined ? {} : { fetch: deps.cloudFetch },
        ...signal === undefined ? {} : { signal },
      })
      const pack = buildCloudPack(bundle)
      // 与手动导入走同一个 case：同 id 生成副本、坏条目逐条拒收、工作流缺项目进 rejected。
      const result = await answer(deps, 'skills/import-pack', {
        base64: Buffer.from(JSON.stringify(pack), 'utf8').toString('base64'),
        ...projectId === undefined ? {} : { projectId },
      }, signal) as { imported: {
        skills: number; prompts: number; workflows: number; copied: readonly string[]; rejected: readonly unknown[]
      } }
      // 导入成功后再记订阅：内容已经落地了，这一步只是"记下我手上有哪一版"。
      // 失败不推翻导入结果（技能已经进库了），只把原因带回去让面板提示。
      let subscribed = false
      let subscribeError: string | undefined
      try {
        await subscribeCloudPack({
          baseUrl: cloudBaseUrl(deps),
          bearer,
          packSlug: bundle.pack.slug,
          version: pack.version,
          ...deps.cloudFetch === undefined ? {} : { fetch: deps.cloudFetch },
          ...signal === undefined ? {} : { signal },
        })
        subscribed = true
      } catch (error) {
        subscribeError = error instanceof Error ? error.message : String(error)
      }
      return {
        imported: result.imported,
        pack: {
          name: pack.name, version: pack.version, checksum: pack.checksum,
          skills: pack.skills.length, prompts: pack.prompts.length, workflows: pack.workflows.length,
        },
        subscribed,
        ...subscribeError === undefined ? {} : { subscribeError },
      }
    }
    // 订阅清单（B4）：只回版本与内容指纹，包内容按需再取。
    case 'skills/cloud-subscriptions': {
      const subscriptions = await listCloudSubscriptions({
        baseUrl: cloudBaseUrl(deps),
        bearer: await cloudBearer(deps),
        ...deps.cloudFetch === undefined ? {} : { fetch: deps.cloudFetch },
        ...signal === undefined ? {} : { signal },
      })
      return { subscriptions }
    }
    // 投稿（B5）：把一份本地技能包投进团队待审区。
    //
    // 复用 `planSkillPackImport` 做规范化（它本来就是"把任意包变成可落地的三段条目"），
    // 但**不落地到本地库**——投稿是上行动作，本地一个字节都不改。包里被拒收的条目
    // 原样带回去，让用户知道"这几条没投上去"。
    case 'skills/cloud-submit': {
      const teamId = Number(field(payload, 'teamId'))
      if (!Number.isFinite(teamId) || teamId <= 0) throw new WorkbenchHostError('HOST_SKILL_SUBMIT_NEEDS_TEAM')
      const raw = await readSkillPackPayload(payload)
      const inspection = inspectSkillPack(raw)
      if (!inspection.compatible) {
        throw new Error(`这份包不能投稿：${inspection.reason ?? '格式不认识'}`)
      }
      // 空 existing：投稿不做"同 id 生成副本"——重命名是导入到本地库才需要的事。
      const plan = planSkillPackImport(raw, {})
      if (plan.skills.length === 0 && plan.prompts.length === 0 && plan.workflows.length === 0) {
        throw new WorkbenchHostError('HOST_SKILL_SUBMIT_EMPTY')
      }
      const submission = await submitCloudPack({
        baseUrl: cloudBaseUrl(deps),
        bearer: await cloudBearer(deps),
        teamId,
        name: inspection.name,
        version: inspection.version,
        ...optionalText(payload, 'slug') === undefined ? {} : { slug: optionalText(payload, 'slug') },
        skills: plan.skills,
        prompts: plan.prompts,
        workflows: plan.workflows,
        ...deps.cloudFetch === undefined ? {} : { fetch: deps.cloudFetch },
        ...signal === undefined ? {} : { signal },
      })
      return { submission, rejected: plan.rejected }
    }
    // 可投稿的团队列表（B5）：投稿面板选目标用。
    case 'skills/cloud-teams': {
      const teams = await listCloudTeams({
        baseUrl: cloudBaseUrl(deps),
        bearer: await cloudBearer(deps),
        ...deps.cloudFetch === undefined ? {} : { fetch: deps.cloudFetch },
        ...signal === undefined ? {} : { signal },
      })
      return { teams }
    }
    // 待审投稿（B5）：团队成员看别人投上来的包；观察者也能看，只是审不了。
    //
    // 不传 status：服务端默认给 pending + rejected——"已通过"的包已经在团队库里，
    // 走 cloud-list 看就行，不必在待审区重复列一遍。
    case 'skills/cloud-submissions': {
      const teamId = Number(field(payload, 'teamId'))
      if (!Number.isFinite(teamId) || teamId <= 0) throw new Error('看待审投稿需要先选一个团队')
      const submissions = await listCloudSubmissions({
        baseUrl: cloudBaseUrl(deps),
        bearer: await cloudBearer(deps),
        teamId,
        ...deps.cloudFetch === undefined ? {} : { fetch: deps.cloudFetch },
        ...signal === undefined ? {} : { signal },
      })
      return { submissions }
    }
    // 投稿全文：审核人要能读到作者私有条目的正文，所以单独走一条端点。
    //
    // 回给界面的形状收窄成"够审的"：技能与提示词带正文，工作流只给节点与连线数
    // （画布 JSON 太大，面板里也看不出好坏）。
    case 'skills/cloud-submission': {
      const bundle = await getCloudSubmission({
        baseUrl: cloudBaseUrl(deps),
        bearer: await cloudBearer(deps),
        id: text(payload, 'id'),
        ...deps.cloudFetch === undefined ? {} : { fetch: deps.cloudFetch },
        ...signal === undefined ? {} : { signal },
      })
      return {
        submission: {
          pack: {
            id: bundle.pack.id,
            slug: bundle.pack.slug,
            name: bundle.pack.name,
            version: bundle.pack.version,
            visibility: bundle.pack.visibility,
            ...bundle.pack.status === undefined ? {} : { status: bundle.pack.status },
            ...bundle.pack.reviewNote === undefined ? {} : { reviewNote: bundle.pack.reviewNote },
            ...bundle.pack.selfReviewed === undefined ? {} : { selfReviewed: bundle.pack.selfReviewed },
          },
          counts: {
            skills: bundle.skills.length,
            prompts: bundle.prompts.length,
            workflows: bundle.workflows.length,
          },
          skills: bundle.skills.map(entry => ({
            kind: entry.kind,
            name: entry.name,
            description: entry.description,
            prompt: entry.prompt,
          })),
          prompts: bundle.prompts.map(entry => ({ name: entry.name, text: entry.text })),
          workflows: bundle.workflows.map(entry => ({
            name: entry.name,
            nodes: entry.nodes.length,
            edges: entry.edges.length,
          })),
        },
      }
    }
    // 审核（B5）：通过 / 驳回。权限由服务端现查，插件不猜自己是不是审核人。
    case 'skills/cloud-review': {
      const decision = text(payload, 'decision')
      if (decision !== 'approve' && decision !== 'reject') {
        throw new WorkbenchHostError('HOST_SKILL_REVIEW_DECISION')
      }
      const note = optionalText(payload, 'note')
      const pack = await reviewCloudSubmission({
        baseUrl: cloudBaseUrl(deps),
        bearer: await cloudBearer(deps),
        packId: text(payload, 'packId'),
        decision,
        ...note === undefined ? {} : { note },
        ...deps.cloudFetch === undefined ? {} : { fetch: deps.cloudFetch },
        ...signal === undefined ? {} : { signal },
      })
      return { pack: reviewResultView(pack) }
    }
    // 晋升官方库（B5）：仅平台管理员，非管理员由服务端回 403，界面如实显示。
    case 'skills/cloud-promote': {
      const pack = await promoteCloudPack({
        baseUrl: cloudBaseUrl(deps),
        bearer: await cloudBearer(deps),
        packId: text(payload, 'packId'),
        ...deps.cloudFetch === undefined ? {} : { fetch: deps.cloudFetch },
        ...signal === undefined ? {} : { signal },
      })
      return { pack: reviewResultView(pack) }
    }
    // ---- 工作流文档（阶段 4）----------------------------------------------------
    case 'workflows/list':
      return { workflows: await deps.store.listWorkflows(text(payload, 'projectId')) }
    case 'workflows/save':
      return {
        workflow: await deps.store.saveWorkflow({
          id: optionalText(payload, 'id'),
          projectId: text(payload, 'projectId'),
          name: optionalText(payload, 'name'),
          nodes: field(payload, 'nodes') ?? [],
          edges: field(payload, 'edges') ?? [],
        }),
      }
    case 'workflows/sync-episode': {
      // 分镜同步的比例跟随宿主运行时的视频比例（设置里默认 9:16），不再写死 16:9
      const ratio = deps.defaults?.().videoAspectRatio
      const aspectRatio = typeof ratio === 'string' && (VIDEO_ASPECT_RATIOS as readonly string[]).includes(ratio)
        ? ratio
        : undefined
      return { workflow: await deps.store.syncEpisodeWorkflow(text(payload, 'episodeId'), aspectRatio) }
    }
    // 画布 → 剧本的反向同步：按节点 shotId 回写已存在镜头的分镜字段。
    case 'workflows/sync-shot-fields':
      return { updated: await deps.store.syncShotFieldsFromWorkflow(text(payload, 'workflowId')) }
    case 'workflows/remove':
      return { removed: await deps.store.removeWorkflow(text(payload, 'id')) }
    // ---- 运行（阶段 4，T4-4）----------------------------------------------------
    case 'workflows/run': {
      const workflowId = text(payload, 'workflowId')
      const workflow = await deps.store.findWorkflow(workflowId)
      if (workflow === undefined) throw new Error(`unknown workflow: ${workflowId}`)
      // `only` = 部分运行；`exactOnly=true` 时恰好这些节点（「只跑这个节点」，不连带下游），
      // 缺省连下游一起跑（「重试」语义）。未选中节点在记录里如实标 `skipped / not part of this run`。
      const only = optionalStringArray(payload, 'only')
      const exactOnly = field(payload, 'exactOnly') === true
      return { run: await deps.runner.begin(workflow, only === undefined ? {} : { only, exactOnly }) }
    }
    case 'workflows/runs':
      return {
        runs: await deps.store.listRuns(text(payload, 'projectId'), optionalText(payload, 'workflowId')),
      }
    case 'workflows/run-cancel':
      return { cancelled: deps.runner.cancel(text(payload, 'runId')) }
    case 'workflows/run-retry': {
      const runId = text(payload, 'runId')
      const previous = await deps.store.findRun(runId)
      if (previous === undefined) throw new Error(`unknown run: ${runId}`)
      return { run: await deps.runner.retry(previous) }
    }
    // ---- 一键自动流水线（`P0-2`）：剧本 → 分镜 →（生图）→ 生视频 的编排与起跑 ----------
    // 与画布同一套执行语义：这里只负责"把剧本编排成图"，执行仍走 `deps.runner`。
    case 'pipelines/compose': {
      const pipeline = await composePipeline(deps, payload, signal)
      return { pipeline }
    }
    case 'pipelines/run': {
      const pipeline = await composePipeline(deps, payload, signal)
      const workflow = await deps.store.findWorkflow(pipeline.workflowId)
      if (workflow === undefined) throw new Error(`unknown workflow: ${pipeline.workflowId}`)
      return { pipeline, run: await deps.runner.begin(workflow) }
    }
    // ---- 语音（TTS）：计划 / 同步合成 / 语音克隆 / 长文本异步 ----------
    case 'voice/status': {
      return { voice: await voiceStatus(deps) }
    }
    case 'voice/plan': {
      const timelineId = text(payload, 'timelineId')
      const timeline = await deps.store.findTimeline(timelineId)
      if (timeline === undefined) throw new Error(`unknown timeline: ${timelineId}`)
      return {
        plan: planDub(timeline),
        voice: await voiceStatus(deps),
      }
    }
    case 'voice/synthesize': {
      // 未配置时**绝不假装成功**：给机器码 + 可操作原因（界面直接展示）
      const service = requireTts(deps)
      const audio = await service.synthesize(ttsRequest(payload), signal)
      return { audio }
    }
    case 'voice/clone': {
      const service = requireTts(deps)
      const sample = await cloneSample(deps, payload)
      try {
        const voiceId = optionalText(payload, 'voiceId')
        const name = optionalText(payload, 'name')
        const previewText = optionalText(payload, 'text')
        const model = optionalText(payload, 'model')
        const clone = await service.clone({
          audioPath: sample.path,
          ...voiceId === undefined || voiceId.trim() === '' ? {} : { voiceId: voiceId.trim() },
          ...name === undefined || name.trim() === '' ? {} : { name: name.trim() },
          ...previewText === undefined || previewText.trim() === '' ? {} : { previewText: previewText.trim() },
          ...model === undefined || model.trim() === '' ? {} : { model: model.trim() },
        }, signal)
        return { clone }
      } finally {
        await sample.cleanup()
      }
    }
    case 'voice/synthesize-async': {
      const service = requireTts(deps)
      const task = await service.submitAsync(ttsRequest(payload), signal)
      return { task }
    }
    // 长文本合成的「提交 + 轮询到落盘」整段交给宿主后台任务：客户端切页/刷新
    // 都不影响它继续跑；任务中心与统一账本能看到状态。
    case 'voice/synthesize-wait': {
      const service = requireTts(deps)
      const task = await service.synthesizeAsync(ttsRequest(payload), signal)
      if (task.status !== 'succeeded' || task.audio === undefined) {
        throw new Error(task.error ?? `语音任务状态：${task.status}`)
      }
      return { audio: task.audio }
    }
    case 'voice/async-status': {
      const service = requireTts(deps)
      const taskId = text(payload, 'taskId')
      const spoken = optionalText(payload, 'text')
      const task = await service.queryAsync(taskId, {
        signal,
        ...spoken === undefined || spoken.trim() === '' ? {} : { text: spoken },
      })
      return { task }
    }
    // 时间轴一致性校验（`A34`）：可传 timelineId，也可直接传一份未保存的 document 做保存前预检
    case 'timelines/validate': {
      const inline = field(payload, 'document')
      const timelineId = optionalText(payload, 'timelineId')
      const locale = requestLocale(payload)
      let document: TimelineRecord | undefined
      if (inline !== undefined && typeof inline === 'object') {
        // 未保存文档不受存储层规模校验保护 → 这里补边界，超限直接给出可操作错误
        const problem = checkInlineTimelineBounds(inline)
        if (problem !== undefined) throw new Error(problem)
        document = inline as TimelineRecord
      } else if (timelineId !== undefined) {
        document = await deps.store.findTimeline(timelineId)
        if (document === undefined) throw new Error(`找不到时间轴 ${timelineId}；先用 timelines/list`)
      } else {
        throw new Error('timelines/validate 需要 timelineId 或 document')
      }
      const known = new Set(await deps.store.referencedAssetPaths())
      const issues = [...validateTimeline(document, { knownAssetPaths: known, locale })]
      // `A45`：探测真实素材时长，找出"片段比素材还长"（导出后半段没画面，用户很难自查）
      try {
        const probe = await probeFfmpeg()
        if (probe.available) {
          const paths = [...new Set(document.tracks
            .flatMap(track => track.clips)
            .map(clip => clip.assetPath)
            .filter((path): path is string => typeof path === 'string'))].slice(0, 20)
          const durations = new Map<string, number>()
          for (const relative of paths) {
            const absolute = resolve(deps.outputsDir, relative)
            const spec = deps.probeCache === undefined
              ? await probeMediaSpec(probe.path ?? 'ffmpeg', absolute)
              : await deps.probeCache.get(absolute)
            if (spec?.durationMs !== undefined) durations.set(relative, spec.durationMs)
          }
          issues.push(...findClipOverruns(document, durations, 120, locale))
        }
      } catch {
        // 探测失败不影响校验结果（只是少了这一项检查）
      }
      return { ok: issues.length === 0, issues }
    }
    // `A132`：素材库按项目统计（谁最占地方；只报告）
    case 'assets/project-stats': {
      const projects = await deps.store.listProjects()
      const assets = (await Promise.all(projects.map(project => deps.store.listAssets(project.id)))).flat()
      const timelines = (await Promise.all(projects.map(project => deps.store.listTimelines(project.id)))).flat()
      return { stats: projectStats(projects.map(project => ({ id: project.id, name: project.name })), assets, timelines) }
    }
    // `A116`：素材体积排行（Top N + 总量/中位数/占比；只报告）
    case 'assets/size-report': {
      const projects = await deps.store.listProjects()
      const assets = (await Promise.all(projects.map(project => deps.store.listAssets(project.id)))).flat()
      const timelines = (await Promise.all(projects.map(project => deps.store.listTimelines(project.id)))).flat()
      const usage = reportAssetUsage(assets, timelines)
      const unusedPaths = new Set(usage.assets.filter(row => row.unused).map(row => row.assetPath))
      const report = sizeReport(
        assets.map(asset => ({ path: asset.path, ...asset.bytes === undefined ? {} : { bytes: asset.bytes }, unused: unusedPaths.has(asset.path) })),
        { ...optionalNumber(payload, 'topN') === undefined ? {} : { topN: optionalNumber(payload, 'topN') as number } },
      )
      return { size: report }
    }
    // `A112`：素材内容去重检测（按大小分组 + 仅同大小算 sha256；只报告不删除）
    case 'assets/duplicates': {
      const projects = await deps.store.listProjects()
      const assets = (await Promise.all(projects.map(project => deps.store.listAssets(project.id)))).flat()
      const report = await findDuplicateAssets(
        assets.map(asset => ({ path: asset.path, ...asset.bytes === undefined ? {} : { bytes: asset.bytes } })),
        async path => sha256File(resolve(deps.outputsDir, path)).catch(() => undefined),
        { ...optionalNumber(payload, 'maxHashFiles') === undefined ? {} : { maxHashFiles: optionalNumber(payload, 'maxHashFiles') as number } },
      )
      return { duplicates: report }
    }
    // `A82`：素材利用率报告（哪些素材从未被时间轴用过；只报告不删除）
    case 'assets/usage': {
      const projectId = optionalText(payload, 'projectId')
      const projects = projectId === undefined || projectId === ''
        ? await deps.store.listProjects()
        : (await deps.store.listProjects()).filter(project => project.id === projectId)
      const assets = (await Promise.all(projects.map(project => deps.store.listAssets(project.id)))).flat()
      const timelines = (await Promise.all(projects.map(project => deps.store.listTimelines(project.id)))).flat()
      const report = reportAssetUsage(assets, timelines)
      return {
        summary: report.summary,
        assets: report.assets.map(row => ({
          path: row.assetPath, projectId: row.projectId, kind: row.kind,
          ...row.bytes === undefined ? {} : { bytes: row.bytes },
          timesUsed: row.timesUsed, unused: row.unused,
          timelines: row.timelines.map(entry => ({ id: entry.timelineId, name: entry.timelineName, clips: entry.clips })),
        })),
      }
    }
    // 素材探测（`A44`）：真实时长/分辨率/帧率/有无音轨，供界面拖拽与 Agent 预估
    case 'assets/probe': {
      const relative = text(payload, 'path')
      const absolute = resolve(deps.outputsDir, relative)
      const known = new Set(await deps.store.referencedAssetPaths())
      const inside = absolute === deps.outputsDir || absolute.startsWith(`${deps.outputsDir}${sep}`)
      if (!inside && !known.has(relative)) {
        throw new Error(`只能探测 outputs 目录内或已登记的素材（收到 ${relative}）`)
      }
      const probe = await probeFfmpeg()
      if (!probe.available) throw new Error(probe.message ?? 'ffmpeg 不可用，无法探测素材')
      const spec = deps.probeCache === undefined
        ? await probeMediaSpec(probe.path ?? 'ffmpeg', absolute)
        : await deps.probeCache.get(absolute)
      if (spec === undefined) throw new Error(`探测失败：${relative} 可能不是有效媒体文件`)
      return { path: relative, spec }
    }
    // 导出预设（`A31` 内置 + `A48` 用户自定义）：界面/Agent 共用同一套平台尺寸口径
    case 'presets/list': {
      const custom = await deps.store.listExportPresets()
      return {
        presets: [
          ...EXPORT_PRESETS.map(preset => ({ ...preset, custom: false })),
          ...custom.map(preset => ({ ...preset, custom: true })),
        ],
      }
    }
    case 'presets/save': {
      const preset = await deps.store.saveExportPreset({
        ...optionalText(payload, 'id') === undefined ? {} : { id: optionalText(payload, 'id') as string },
        name: field(payload, 'name'),
        width: Number(field(payload, 'width') ?? 0),
        height: Number(field(payload, 'height') ?? 0),
        frameRate: Number(field(payload, 'frameRate') ?? 0),
        ...optionalNumber(payload, 'bitrateKbps') === undefined ? {} : { bitrateKbps: optionalNumber(payload, 'bitrateKbps') as number },
      })
      return { preset }
    }
    case 'presets/remove':
      return { removed: await deps.store.removeExportPreset(text(payload, 'id')) }
    // 诊断快照（`A9`）：版本、数据规模、渲染队列、近错；出问题不用翻日志
    case 'diagnostics': {
      const data = await deps.store.stats()
      const jobs = deps.renders.list()
      const running = jobs.filter(job => job.status === 'running' && job.queued !== true).length
      const queued = jobs.filter(job => job.queued === true).length
      // `A18`：输出目录实际占用（配合 `maintenance/retention` 判断要不要清理）
      const outputs = await listOutputs(deps.outputsDir)
      const outputBytes = outputs.reduce((sum, file) => sum + Math.max(0, file.bytes), 0)
      const stamps = outputs
        .map(file => Date.parse(file.modifiedAt ?? ''))
        .filter(value => Number.isFinite(value))
        .sort((left, right) => left - right)
      const referencedFiles = (await deps.store.referencedAssetPaths()).length
      const logFiles = await listDiagnosticLogs(join(deps.store.directory, 'diagnostics.log')).catch(() => [])
      return {
        logFiles,
        plugin: { name: 'dsh-image-video', version: PLUGIN_VERSION },
        provider: deps.provider,
        outputsDir: deps.outputsDir,
        data,
        renders: {
          running, queued,
          recent: jobs.slice(0, 5).map(job => ({ id: job.id, status: job.status, percent: job.percent, queued: job.queued ?? false })),
          stats: deps.renders.stats(),
        },
        runs: { running: data.runningRuns },
        cache: { nodeResults: data.nodeCache },
        outputs: {
          files: outputs.length,
          bytes: outputBytes,
          referenced: referencedFiles,
          ...stamps.length === 0 ? {} : {
            oldestAt: new Date(stamps[0] as number).toISOString(),
            newestAt: new Date(stamps[stamps.length - 1] as number).toISOString(),
          },
        },
        errors: deps.diagnostics?.snapshot() ?? { errors: [], errorCount: 0 },
      }
    }
    // 资源使用记录（`R-QCK-3`）
    case 'resources/usage':
      return {
        usage: await deps.store.listResourceUsage({
          ...optionalText(payload, 'resourceId') === undefined ? {} : { resourceId: optionalText(payload, 'resourceId') },
          ...optionalText(payload, 'projectId') === undefined ? {} : { projectId: optionalText(payload, 'projectId') },
        }),
      }
    // ---- 项目包（阶段 8，T8-1）---------------------------------------------------
    case 'packages/export': {
      const projectId = text(payload, 'projectId')
      const target = optionalText(payload, 'targetDir')
      const base = resolve(deps.outputsDir, '..', 'packages')
      const chosen = target === undefined || target === '' ? resolve(base, projectId) : resolve(target)
      // 安全边界：导出是**写盘**动作，只允许落在 packages/ 之下（防止任意路径写入）
      if (chosen !== base && !chosen.startsWith(base + sep)) {
        throw new Error(`导出目录必须在 ${base} 之下（收到 ${chosen}）：这是安全边界，避免任意路径写入。`)
      }
      const { manifestPath, manifest } = await exportProjectPackage({
        store: deps.store, projectId, targetDir: chosen, promptLibrary: promptLibraryFor(deps),
      })
      return { package: { manifestPath, formatVersion: manifest.formatVersion, assets: manifest.assets.length, missing: manifest.missing.length } }
    }
    // `A152`：把任意本地媒体文件批量导入 outputs 目录并登记为项目素材。
    // 复制（而不是引用外部路径）是为了让 `/outputs/<name>` 预览链路继续可用。
    case 'media/import': {
      const projectId = text(payload, 'projectId')
      const raw = field(payload, 'paths')
      if (!Array.isArray(raw)) throw new Error('paths 必须是字符串数组')
      const sources = raw.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
      if (sources.length === 0) throw new Error('没有可导入的文件')
      if (sources.length > MAX_BULK_ATTACH) throw new Error(`一次最多导入 ${String(MAX_BULK_ATTACH)} 个文件`)
      const root = resolve(deps.outputsDir)
      // 输出目录可能还没建（插件只在导入项目包时创建过）：复制前先确保它存在，
      // 否则 copyFile 会因目标目录缺失报 ENOENT，表现为「导入文件加不进去」。
      await mkdir(root, { recursive: true })
      const imported: unknown[] = []
      const skipped: Array<{ path: string; reason: string }> = []
      await deps.store.batch(async () => {
        for (const source of sources) {
          try {
            const info = await stat(source)
            if (!info.isFile()) { skipped.push({ path: source, reason: '不是普通文件' }); continue }
            const extension = extname(source).toLowerCase()
            const kind = mediaKindOf(source)
            if (kind === undefined) { skipped.push({ path: source, reason: `不支持的扩展名 ${extension}` }); continue }
            const safeName = basename(source).replace(/[^\w.-]/gu, '_')
            const target = resolve(root, `${String(Date.now())}-${safeName}`)
            if (target !== root && !target.startsWith(`${root}${sep}`)) {
              skipped.push({ path: source, reason: '目标路径越界' })
              continue
            }
            await copyFile(source, target)
            const attached = await deps.store.attachAsset({ projectId, path: target, kind, bytes: info.size })
            imported.push(attached.asset)
          } catch (error) {
            skipped.push({ path: source, reason: error instanceof Error ? error.message : String(error) })
          }
        }
      })
      return { imported: imported.length, assets: imported, skipped }
    }
    // `A145`：工作台内直接生成（「快速创作」的生成入口）——复用对话里同一对工具，
    // 成功的产物自动登记为项目素材，并写一条任务账本记录（面板能看到）。
    // `A-4`：融合生图 —— 选角色/场景/物品（创作资源）→ 收集其参考图与描述 → 一次生成并登记素材
    case 'media/compose': {
      const projectId = text(payload, 'projectId')
      const prompt = text(payload, 'prompt')
      // `B-6`：block 级风险在提交前就拒绝（不花钱）；warn 级随结果回传提醒
      const promptRisk = scanPrompt(prompt)
      assertPromptAllowed(promptRisk, '融合生图提示词')
      const tool = deps.generate?.image
      if (tool === undefined) throw new WorkbenchHostError('HOST_GENERATION_ADAPTER_MISSING')
      // Track B 的界面按角色/场景/物品分组传参；两套入参都接受，统一成 id 列表
      const collected: string[] = []
      for (const key of ['resourceIds', 'roles', 'scenes', 'props'] as const) {
        const raw = field(payload, key)
        if (!Array.isArray(raw)) continue
        collected.push(...raw.filter((entry): entry is string => typeof entry === 'string' && entry !== ''))
      }
      const resourceIds = [...new Set(collected)]
      const resources = (await deps.store.listResources(projectId)).filter(resource => resourceIds.includes(resource.id))
      const images: string[] = []
      /** 场景图（kind=scene）的第一个参考图：cropScene 优先裁它。 */
      let sceneImage: string | undefined
      for (const resource of resources) {
        const extra = resource as unknown as { assetPaths?: readonly string[]; assetPath?: string }
        const paths = extra.assetPaths ?? (extra.assetPath === undefined ? [] : [extra.assetPath])
        if (resource.kind === 'scene' && sceneImage === undefined) sceneImage = paths[0]
        images.push(...paths)
      }
      // `B-3`：姿态 / 镜头 / 裁剪（纯函数拼词；未知 id 会响亮报错而不是被静默丢弃）
      const pose = optionalText(payload, 'pose')
      const lens = optionalText(payload, 'lens')
      const styleNote = optionalText(payload, 'styleNote')
      const composedPrompt = buildComposePrompt({
        prompt,
        ...pose === undefined || pose === '' ? {} : { pose },
        ...lens === undefined || lens === '' ? {} : { lens },
        ...styleNote === undefined || styleNote === '' ? {} : { styleNote },
        subjects: resources.map(resource => ({
          kind: resource.kind, name: resource.name,
          ...resource.note === undefined ? {} : { note: resource.note },
        })),
      })
      const crop = normalizeComposeCrop(field(payload, 'cropScene'))
      let cropped: { path: string; bytes: number; width: number; height: number } | undefined
      if (crop !== undefined) {
        const targetPath = sceneImage ?? images[0]
        if (targetPath === undefined) {
          throw new WorkbenchHostError('HOST_CROP_NEEDS_REFERENCE')
        }
        cropped = await cropImage({ sourcePath: targetPath, crop, outputsDir: deps.outputsDir })
        const index = images.indexOf(targetPath)
        if (index >= 0) images[index] = cropped.path
        else images.unshift(cropped.path)
      }
      const args: Record<string, unknown> = { prompt: composedPrompt }
      if (images.length > 0) args.images = images
      const size = optionalText(payload, 'size')
      if (size !== undefined) args.size = size
      const model = optionalText(payload, 'model')
      if (model !== undefined) args.model = model
      const promptSkill = optionalText(payload, 'promptSkill')
      if (promptSkill !== undefined && promptSkill !== '') args.promptSkill = promptSkill
      const controller = new AbortController()
      const value = await tool.execute(args, { signal: controller.signal })
      const outcome = extractOutcome(value)
      if (outcome.outputPath === undefined) throw new WorkbenchHostError('HOST_GENERATION_NO_OUTPUT')
      const info = await stat(outcome.outputPath).catch(() => undefined)
      const attached = await deps.store.attachAsset({
        projectId, path: outcome.outputPath, kind: 'image',
        ...info === undefined ? {} : { bytes: info.size },
      })
      return {
        path: outcome.outputPath, asset: attached.asset,
        referencedImages: images.length, resourceIds: resources.map(resource => resource.id),
        composedPrompt,
        ...pose === undefined || pose === '' ? {} : { pose },
        ...lens === undefined || lens === '' ? {} : { lens },
        ...cropped === undefined ? {} : { cropped },
        ...promptRisk.hits.length === 0 ? {} : { promptWarnings: promptRisk.advice },
      }
    }
    case 'media/generate': {
      const mediaMode = optionalText(payload, 'mediaMode') === 'video' ? 'video' : 'image'
      const tool = mediaMode === 'video' ? deps.generate?.video : deps.generate?.image
      if (tool === undefined) throw new Error(`生成能力未装配：此宿主没有注入 ${mediaMode} 生成适配器`)
      const prompt = text(payload, 'prompt')
      // `B-6`：block 级风险在提交前就拒绝（不花钱）；warn 级随结果回传提醒
      const promptRisk = scanPrompt(prompt)
      assertPromptAllowed(promptRisk, mediaMode === 'video' ? '视频提示词' : '图片提示词')
      const model = optionalText(payload, 'model')
      const image = optionalText(payload, 'image')
      const args = mediaMode === 'video'
        ? {
            prompt,
            ...optionalNumber(payload, 'duration') === undefined ? {} : { duration: optionalNumber(payload, 'duration') as number },
            ...model === undefined ? {} : { model },
            ...optionalText(payload, 'aspectRatio') === undefined ? {} : { aspectRatio: optionalText(payload, 'aspectRatio') as string },
            ...image === undefined ? {} : { image },
            ...optionalText(payload, 'resolution') === undefined ? {} : { resolution: optionalText(payload, 'resolution') as string },
            // 视频提示词辅助 skill：只透传显式选择；留空 = 不加载技能
            ...optionalText(payload, 'promptSkill') === undefined || optionalText(payload, 'promptSkill') === ''
              ? {}
              : { promptSkill: optionalText(payload, 'promptSkill') as string },
          }
        : {
            prompt,
            ...optionalText(payload, 'size') === undefined ? {} : { size: optionalText(payload, 'size') as string },
            ...model === undefined ? {} : { model },
            ...image === undefined ? {} : { image },
            ...Array.isArray(field(payload, 'images')) ? { images: field(payload, 'images') } : {},
            // 提示词辅助 skill：只透传显式选择；留空 = 不加载技能
            ...optionalText(payload, 'promptSkill') === undefined || optionalText(payload, 'promptSkill') === ''
              ? {}
              : { promptSkill: optionalText(payload, 'promptSkill') as string },
          }
      // Track B 申请（B-3）：视频编辑的多素材序列与"含真人"开关原样透传给工具
      if (Array.isArray(field(payload, 'media'))) (args as Record<string, unknown>).media = field(payload, 'media')
      if (field(payload, 'realPerson') === true) (args as Record<string, unknown>).realPerson = true
      // `B-4`：续写是显式意图，原样透传给工具（由工具做「必须有参考视频」的校验）
      if (field(payload, 'continuation') === true) (args as Record<string, unknown>).continuation = true
      const projectId = optionalText(payload, 'projectId')
      const tracked = projectId !== undefined && projectId !== ''
      // `A147`：`wait:false` 时立即返回 taskId，前端轮询 `tasks/running` / `tasks/list` 拿结果。
      // 非阻塞模式必须绑定项目（否则结果没有地方可查，等于丢结果）。
      const wait = field(payload, 'wait') !== false
      if (!wait && !tracked) throw new Error('非阻塞模式（wait:false）必须传 projectId：否则生成结果无处可查')
      const startedAt = new Date().toISOString()
      const taskEpisodeId = optionalText(payload, 'episodeId')
      const taskSegmentId = optionalText(payload, 'segmentId')
      const taskShotId = optionalText(payload, 'shotId')
      const taskOrigin = optionalText(payload, 'origin')
      const taskBatchId = optionalText(payload, 'batchId')
      // 宿主侧并发队列：先落 `queued`，轮到槽位才真正开跑。页面切走 / RPC 断开都不影响
      // 排队与执行；客户端只读任务账本。没有注入队列时（测试宿主）保持原来的直接开跑。
      const scheduler = deps.mediaTasks
      let task: { id: string } | undefined
      if (tracked) {
        task = await deps.store.recordTask({
          kind: mediaMode, status: scheduler === undefined ? 'running' : 'queued', provider: deps.provider, prompt,
          projectId, startedAt,
          ...taskEpisodeId === undefined ? {} : { episodeId: taskEpisodeId },
          ...taskSegmentId === undefined ? {} : { segmentId: taskSegmentId },
          ...taskShotId === undefined ? {} : { shotId: taskShotId },
          ...taskOrigin === undefined ? {} : { origin: taskOrigin },
          ...taskBatchId === undefined ? {} : { batchId: taskBatchId },
        })
      }
      // `A146`：把这次生成登记进取消表 —— 面板用 `tasks/cancel`（或 `tasks/running` 找到它）就能中断，
      // 取消后任务落 `cancelled` 而不是一直转圈。未绑定项目时也能取消，只是不写账本。
      // 取消表只在**真正开跑**时登记：排队中的任务没有 controller，取消走调度器。
      const generationId = task?.id ?? newWorkbenchId('gen')
      let controller: AbortController | undefined
      const run = async (): Promise<Record<string, unknown>> => {
      const runStartedAt = new Date().toISOString()
      controller = deps.registry.register(generationId, mediaMode, runStartedAt)
      if (task !== undefined) {
        await deps.store.updateTask(task.id, { status: 'running' }).catch(() => undefined)
      }
      try {
        const value = await tool.execute(args, { signal: controller.signal })
        const outcome = extractOutcome(value)
        if (outcome.outputPath === undefined) throw new WorkbenchHostError('HOST_GENERATION_NO_OUTPUT')
        const generatedPath = outcome.outputPath
        // 命名规则：<剧集名>-E<集数>-<序号>；旧文件不改名，序号每集从 001 递增
        const naming = tracked ? await resolveOutputNaming(deps.store, projectId as string, taskEpisodeId) : undefined
        const outputPath = naming === undefined
          ? generatedPath
          : await renameGeneratedOutput(generatedPath, naming).catch(() => generatedPath)
        let asset: unknown
        if (tracked) {
          asset = (await deps.store.attachAsset({
            projectId: projectId as string, path: outputPath, kind: mediaMode,
            ...outcome.bytes === undefined ? {} : { bytes: outcome.bytes },
            provider: deps.provider, prompt,
          })).asset
        }
        if (task !== undefined) {
          await deps.store.updateTask(task.id, {
            status: 'succeeded', outputPath,
            ...outcome.bytes === undefined ? {} : { bytes: outcome.bytes },
            // 实际跑的是哪家：开跑时只能写激活服务商，模型自动路由回退时这里才是真值。
            // 拿不到回执就不传，别把账本写成猜测。
            ...outcome.provider === undefined ? {} : { provider: outcome.provider },
            ...outcome.model === undefined ? {} : { model: outcome.model },
            // 模型自动切换 / 降级说明随任务账本留存，快速创作轮询完成后也能告知用户。
            ...outcome.notes === undefined ? {} : { notes: outcome.notes },
          })
        }
        return {
          mediaMode, path: outputPath,
          ...outcome.bytes === undefined ? {} : { bytes: outcome.bytes },
          // `P2-1` provider 回执：客户端据此显示「这镜是谁跑的」并统计健康度。
          // 缺字段时界面按「未知」处理，不猜。
          ...outcome.provider === undefined ? {} : { provider: outcome.provider },
          ...outcome.model === undefined ? {} : { model: outcome.model },
          ...outcome.notes === undefined ? {} : { notes: outcome.notes },
          ...asset === undefined ? {} : { asset },
          ...task === undefined ? {} : { taskId: task.id },
          ...promptRisk.hits.length === 0 ? {} : { promptWarnings: promptRisk.advice },
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const cancelled = controller?.signal.aborted === true || error instanceof MediaTaskCancelledError
        if (task !== undefined) {
          await deps.store.updateTask(task.id, {
            status: cancelled ? 'cancelled' : 'failed',
            ...cancelled ? {} : { error: message },
          }).catch(() => undefined)
        }
        if (cancelled) throw new WorkbenchHostError('HOST_GENERATION_CANCELLED')
        throw new Error(message)
      } finally {
        deps.registry.release(generationId)
      }
      }
      if (scheduler !== undefined) {
        const scheduled = scheduler.submit(generationId, run)
        if (!wait) {
          // 后台跑：失败只落账本，不冒泡到 RPC（调用方已经拿到 taskId 了）
          void scheduled.catch(() => undefined)
          return { pending: true, taskId: generationId, mediaMode }
        }
        return await scheduled
      }
      if (!wait) {
        // 后台跑：失败只落账本，不冒泡到 RPC（因为调用方已经拿到 taskId 了）
        void run().catch(() => undefined)
        return { pending: true, taskId: generationId, mediaMode }
      }
      return await run()
    }
    // `A118`：字幕导出为 SRT
    case 'subtitles/export': {
      const timelineId = text(payload, 'timelineId')
      const timeline = await deps.store.findTimeline(timelineId)
      if (timeline === undefined) throw new Error(`unknown timeline: ${timelineId}`)
      const trackId = optionalText(payload, 'trackId')
      const tracks = timeline.tracks.filter(track => track.kind === 'subtitle' && (trackId === undefined || trackId === '' || track.id === trackId))
      if (tracks.length === 0) throw new WorkbenchHostError('HOST_NO_SUBTITLE_TRACK')
      const cues = tracks.flatMap(track => track.clips.map(clip => ({
        index: 0,
        startMs: clip.startMs,
        endMs: clip.startMs + clip.durationMs,
        text: clip.text ?? '',
      }))).filter(cue => cue.text.trim() !== '')
      const format = optionalText(payload, 'format') === 'vtt' ? 'vtt' : 'srt'
      return {
        text: format === 'vtt' ? serializeVtt(cues) : serializeSrt(cues),
        format,
        cues: cues.length,
        srt: serializeSrt(cues), // 兼容旧调用方
      }
    }
    // `A118`：SRT 导入为字幕片段（replace 默认 true：替换该字幕轨的片段）
    case 'subtitles/import': {
      const timelineId = text(payload, 'timelineId')
      const timeline = await deps.store.findTimeline(timelineId)
      if (timeline === undefined) throw new Error(`unknown timeline: ${timelineId}`)
      const format = optionalText(payload, 'format') === 'vtt' ? 'vtt' : 'srt'
      const payloadText = typeof field(payload, 'text') === 'string' ? field(payload, 'text') as string : text(payload, 'srt')
      const parsed = format === 'vtt' ? parseVtt(payloadText) : parseSrt(payloadText)
      if (parsed.cues.length === 0) throw new WorkbenchHostError('HOST_SRT_NO_CUES')
      const offsetMs = optionalNumber(payload, 'offsetMs') ?? 0
      const newId = makeSubtitleIds('srt')
      const clips = parsed.cues.map(cue => ({
        id: newId(), text: cue.text, startMs: Math.max(0, Math.round(cue.startMs + offsetMs)), durationMs: Math.max(1, Math.round(cue.endMs - cue.startMs)),
      }))
      const trackId = optionalText(payload, 'trackId')
      const existingTrack = timeline.tracks.find(track => track.kind === 'subtitle' && (trackId === undefined || trackId === '' || track.id === trackId))
      const replace = field(payload, 'replace') !== false
      const tracks = existingTrack === undefined
        ? [...timeline.tracks, { id: newWorkbenchId('trk'), kind: 'subtitle' as const, clips }]
        : timeline.tracks.map(track => track.id === existingTrack.id
            ? { ...track, clips: replace ? clips : [...track.clips, ...clips] }
            : track)
      const saved = await deps.store.saveTimeline({ id: timeline.id, projectId: timeline.projectId, name: timeline.name, tracks, frameRate: timeline.frameRate, burnSubtitles: timeline.burnSubtitles, ...timeline.exportFormat === undefined ? {} : { exportFormat: timeline.exportFormat } })
      return { timeline: saved, imported: clips.length, skipped: parsed.skipped.length }
    }
    // `A96`：项目包预检（只读，不落地任何数据）
    case 'packages/inspect':
      return {
        inspection: await inspectProjectPackage({
          packageDir: text(payload, 'packageDir'),
          store: deps.store,
          ...field(payload, 'verifyFiles') === true ? { verifyFiles: true } : {},
        }),
      }
    case 'packages/import': {
      const result = await deps.store.batch(() => importProjectPackage({
        store: deps.store,
        packageDir: text(payload, 'packageDir'),
        outputsDir: deps.outputsDir,
        promptLibrary: promptLibraryFor(deps),
        ...field(payload, 'mode') === 'structure-only' ? { mode: 'structure-only' as const } : {},
      }))
      return { imported: result }
    }
    case 'packages/export-resources': {
      const projectId = text(payload, 'projectId')
      const target = optionalText(payload, 'targetDir')
      const base = resolve(deps.outputsDir, '..', 'packages')
      const chosen = target === undefined || target === '' ? resolve(base, `${projectId}-resources`) : resolve(target)
      if (chosen !== base && !chosen.startsWith(base + sep)) {
        throw new Error(`资源包目录必须在 ${base} 之下（收到 ${chosen}）：这是安全边界，避免任意路径写入。`)
      }
      const { manifestPath, manifest } = await exportResourcePackage({ store: deps.store, projectId, targetDir: chosen })
      return { package: { manifestPath, formatVersion: manifest.formatVersion, resources: manifest.resources.length } }
    }
    case 'packages/import-resources': {
      const strategy = field(payload, 'strategy')
      const result = await deps.store.batch(() => importResourcePackage({
        store: deps.store,
        projectId: text(payload, 'projectId'),
        packageDir: text(payload, 'packageDir'),
        ...strategy === 'rename' || strategy === 'replace' || strategy === 'skip' ? { strategy } : {},
      }))
      return { imported: result }
    }
    // ---- `B-6`：模型能力卡 + 提示词风险校验 -------------------------------------------
    case 'models/catalog': {
      // `refresh`：界面刷新按钮要求现场重探服务商目录，而不是再读一遍静态清单
      const refresh = (payload as { refresh?: unknown } | undefined)?.refresh === true
      const probe = await probeModelCatalog(deps, refresh)
      // 卡片清单跟着服务商目录走：目录里有的生图/生视频模型才给卡，
      // 目录里新增、未登记能力的模型自动补最小卡；目录里没有的旧卡不再展示。
      const cards = cardsForProviderCatalog(probe)
      return {
        cards,
        consistencyIssues: catalogConsistencyIssues(cards),
        generatedAt: new Date().toISOString(),
        // 「不选模型会用哪个」：宿主解析好再下发，界面直接显示默认模型名
        ...deps.defaultModels === undefined ? {} : { defaults: deps.defaultModels() },
        live: {
          probe,
          // 只对实际下发的卡片算结论；探测失败时 cards 退回静态清单，结论全部 unknown
          targets: compareCardsAgainstRegistry(cards, probe),
          // 目录原样返回（含文本/语音等），模型详情顶部据此展示“服务商到底返回了什么”
          models: providerModelsFromIds(probe.ok ? probe.ids : []),
        },
      }
    }
    // 默认值编辑器的白名单：编辑器打开时现取一次，避免只靠 health 那次快照
    case 'defaults/options':
      return { options: workbenchOptions() }
    case 'prompts/check': {
      const raw = field(payload, 'text')
      const text = typeof raw === 'string' ? raw : ''
      return { report: scanPrompt(text) }
    }
    // ---- 媒体能力（阶段 5）：ffmpeg 是否可用、什么版本、编码器齐不齐 ----------------
    // `A-7` / `B-20`：剧本 → 分镜表。选了文本模型走四步拆解，否则走确定性规则拆解；
    // 模型失败**如实回落**并在 `warnings` 里说明，不让界面以为"模型拆的就是这份"。
    case 'storyboard/plan': {
      const projectId = text(payload, 'projectId')
      const script = text(payload, 'script')
      const resources = await deps.store.listResources(projectId)
      const target = optionalNumber(payload, 'shots')
      const choice = optionalModelChoice(payload)
      const stack = await resolveEndpointSkills(deps, payload, CREATIVE_SKILL_KINDS)
      const skill = stack
      if (choice !== undefined) {
        try {
          const caller = await createStoryboardCaller(deps, choice.provider, choice.model, signal)
          if (caller === undefined) throw new WorkbenchHostError('HOST_NO_TEXT_MODEL_SERVICE')
          const modelPlan = await planStoryboardWithModel(caller, {
            script,
            ...target === undefined ? {} : { shots: target },
            ...skill.prompt === undefined ? {} : { skillPrompt: skill.prompt },
            ...signal === undefined ? {} : { signal },
          })
          return {
            shots: modelPlan.shots,
            referencedResourceIds: referencedResourceIds(modelPlan.shots, resources),
            source: 'model' as const,
            entities: modelPlan.library,
            warnings: skill.warnings,
          }
        } catch (error) {
          const fallback = planStoryboard({
            script,
            ...target === undefined ? {} : { shots: target },
            resources: resources.map(resource => ({
              id: resource.id, kind: resource.kind, name: resource.name,
              ...resource.note === undefined ? {} : { note: resource.note },
            })),
          })
          return {
            ...fallback,
            source: 'rules' as const,
            warnings: [...skill.warnings, `文本模型拆解失败：${error instanceof Error ? error.message : String(error)}；已回落到规则拆解`],
          }
        }
      }
      // 已移除「无模型走规则」：没配置文本模型时明确报错，由界面弹出登录框引导配置。
      // 模型调用失败的规则回落（上方 catch）保留，那是异常兜底，不是「没配置模型」。
      throw new WorkbenchHostError('HOST_CONFIGURE_TEXT_MODEL_STORYBOARD')
    }
    // `B-20`：剧本文件导入（txt / md / docx / pdf，宿主侧解析后回纯文本）
    case 'scripts/import': {
      // 浏览器用 `<input type="file">` 上传时没有真实路径，改交文件名 + base64 字节
      const base64 = optionalText(payload, 'base64')
      if (base64 !== undefined) {
        return { script: await extractScriptBytes(text(payload, 'fileName'), Buffer.from(base64, 'base64')) }
      }
      return { script: await readScriptFile(text(payload, 'path')) }
    }
    // `B-20` 局部重拆：只重写指定的一镜，其余镜头原样保留（不推翻全表）。
    case 'storyboard/replan': {
      const script = text(payload, 'script')
      const index = Math.round(optionalNumber(payload, 'index') ?? 0)
      const rawShots = field(payload, 'shots')
      if (!Array.isArray(rawShots) || rawShots.length === 0) throw new WorkbenchHostError('HOST_LOCAL_REPLAN_NEEDS_STORYBOARD')
      const shots = rawShots
        .filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null)
        .map((entry, position) => ({
          index: position + 1,
          shot: typeof entry['shot'] === 'string' ? entry['shot'] : '',
          characters: Array.isArray(entry['characters'])
            ? (entry['characters'] as unknown[]).filter((name): name is string => typeof name === 'string')
            : [],
          ...typeof entry['scene'] === 'string' && entry['scene'] !== '' ? { scene: entry['scene'] } : {},
          imagePrompt: typeof entry['imagePrompt'] === 'string' ? entry['imagePrompt'] : '',
          videoPrompt: typeof entry['videoPrompt'] === 'string' ? entry['videoPrompt'] : '',
        }))
      if (index < 1 || index > shots.length) throw new Error(`镜号 ${index} 不在 1–${shots.length} 范围内`)
      const choice = optionalModelChoice(payload)
      if (choice === undefined) throw new WorkbenchHostError('HOST_SELECT_TEXT_MODEL_REFINE')
      const caller = await createStoryboardCaller(deps, choice.provider, choice.model, signal)
      if (caller === undefined) throw new WorkbenchHostError('HOST_NO_TEXT_MODEL_REFINE')
      const entities = readEntityLibrary(field(payload, 'entities'))
      const stack = await resolveEndpointSkills(deps, payload, CREATIVE_SKILL_KINDS)
      const skill = stack
      const next = await replanStoryboardShot(caller, {
        script,
        shots,
        index,
        ...entities === undefined ? {} : { library: entities },
        ...skill.prompt === undefined ? {} : { skillPrompt: skill.prompt },
        ...signal === undefined ? {} : { signal },
      })
      return { shots: next, ...skill.warnings.length === 0 ? {} : { warnings: skill.warnings } }
    }
    // `A-11`：导出历史（独立 exports.json；按项目可查，供界面展示成功/失败/重试）
    case 'exports/list': {
      const projectId = optionalText(payload, 'projectId')
      const limit = Math.min(200, Math.max(1, Math.round(optionalNumber(payload, 'limit') ?? 50)))
      const all = await exportHistoryFor(deps).list(projectId === undefined || projectId === '' ? undefined : projectId)
      return { exports: all.slice(0, limit) }
    }
    case 'exports/record': {
      const record = await exportHistoryFor(deps).start({
        projectId: text(payload, 'projectId'),
        timelineId: text(payload, 'timelineId'),
      })
      return { export: record }
    }
    case 'exports/update': {
      const updated = await exportHistoryFor(deps).update(text(payload, 'id'), {
        ...optionalText(payload, 'status') === undefined ? {} : { status: optionalText(payload, 'status') as 'queued' | 'running' | 'succeeded' | 'failed' },
        ...optionalText(payload, 'outputPath') === undefined ? {} : { outputPath: optionalText(payload, 'outputPath') as string },
        ...optionalNumber(payload, 'bytes') === undefined ? {} : { bytes: optionalNumber(payload, 'bytes') as number },
        ...optionalText(payload, 'error') === undefined ? {} : { error: optionalText(payload, 'error') as string },
        ...optionalNumber(payload, 'elapsedSeconds') === undefined ? {} : { elapsedSeconds: optionalNumber(payload, 'elapsedSeconds') as number },
      })
      if (updated === undefined) throw new Error(`unknown export: ${String(field(payload, 'id'))}`)
      return { export: updated }
    }
    // 在文件管理器里定位某条导出记录的产物（历史里点文件名就是它）
    case 'exports/reveal': {
      const id = text(payload, 'id')
      const record = (await exportHistoryFor(deps).list()).find(entry => entry.id === id)
      if (record === undefined) throw new Error(`unknown export: ${id}`)
      const outputPath = record.outputPath
      if (outputPath === undefined) {
        return { reveal: { ok: false, path: '', reason: '这条导出还没有产物文件（未跑完或已失败）' } }
      }
      // 只允许定位 outputs 目录内的文件：exports.json 是可手改的，
      // 不能把历史记录当成"宿主替你打开任意路径"的入口
      const root = resolve(deps.outputsDir)
      const target = resolve(outputPath)
      if (target !== root && !target.startsWith(root + sep)) {
        return { reveal: { ok: false, path: outputPath, reason: '产物不在本机产物目录内，宿主不去打开它' } }
      }
      if (deps.revealFile === undefined) {
        return { reveal: { ok: false, path: outputPath, reason: '宿主未装配文件定位能力' } }
      }
      return { reveal: await deps.revealFile(target) }
    }
    // ---- `P2-5.1a` 发布工作台：独立账本 + 就绪包 + 创作页 + 封面候选 ---------------
    case 'publish/records': {
      const projectId = optionalText(payload, 'projectId')
      const timelineId = optionalText(payload, 'timelineId')
      const all = await readPublishRecords(publishLedgerDir(deps), projectId)
      return { records: timelineId === undefined || timelineId === ''
        ? all
        : all.filter(entry => entry.timelineId === timelineId) }
    }
    case 'publish/record-save': {
      const raw = field(payload, 'record')
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('publish/record-save 需要 record 对象')
      }
      const record = raw as Parameters<typeof savePublishRecord>[1]
      if (typeof record.id !== 'string' || record.id === '' || typeof record.projectId !== 'string') {
        throw new Error('publish/record-save 的 record 缺少 id / projectId')
      }
      return { record: await savePublishRecord(publishLedgerDir(deps), record) }
    }
    case 'publish/record-remove': {
      const recordId = text(payload, 'recordId')
      return { removed: await removePublishRecord(publishLedgerDir(deps), recordId) }
    }
    case 'publish/open-studio': {
      return await (deps.openStudio ?? openStudioUrl)(text(payload, 'platform'))
    }
    case 'publish/browser-assist-status': {
      // 实时只读：宿主 browser-use 服务只暴露 providerName；不代装、不改宿主配置。
      const service = deps.browserUse?.()
      if (service === undefined) return { servicePresent: false, recommendation: 'no-service' }
      const providerName = typeof service.providerName === 'string' && service.providerName.trim() !== ''
        ? service.providerName.trim() : undefined
      return {
        servicePresent: true,
        ...providerName === undefined ? {} : { providerName },
        recommendation: providerName === undefined ? 'no-provider' : 'ready',
      }
    }
    case 'publish/cdp-status': {
      // 一键发布（方案 C）：只读探测专用浏览器 CDP 与已打开的平台页面。
      const endpoint = optionalText(payload, 'endpoint') ?? DEFAULT_PUBLISH_CDP_ENDPOINT
      try {
        const targets = await listPublishCdpTargets({ endpoint })
        return {
          reachable: true, endpoint,
          targets: targets.filter(entry => entry.type === 'page')
            .map(entry => ({ id: entry.id, title: entry.title ?? '', url: entry.url })),
        }
      } catch (error) {
        return {
          reachable: false, endpoint, targets: [],
          reason: error instanceof Error ? error.message : String(error),
        }
      }
    }
    case 'publish/one-click': {
      const platform = text(payload, 'platform')
      const videoPath = text(payload, 'videoPath')
      const copyRaw = field(payload, 'copy')
      const copy: PublishCopy = copyRaw !== null && typeof copyRaw === 'object' && !Array.isArray(copyRaw)
        ? {
          title: typeof (copyRaw as Record<string, unknown>).title === 'string' ? String((copyRaw as Record<string, unknown>).title) : '',
          description: typeof (copyRaw as Record<string, unknown>).description === 'string' ? String((copyRaw as Record<string, unknown>).description) : '',
          tags: Array.isArray((copyRaw as Record<string, unknown>).tags)
            ? ((copyRaw as Record<string, unknown>).tags as unknown[]).filter((entry): entry is string => typeof entry === 'string')
            : [],
        }
        : { title: '', description: '', tags: [] }
      const allowPublish = field(payload, 'allowPublish') === true
      const authorizedAt = optionalText(payload, 'authorizedAt')
      const endpoint = optionalText(payload, 'endpoint')
      const rawCoverAtMs = field(payload, 'coverAtMs')
      const locale = optionalText(payload, 'locale') === 'en' ? 'en' as const : 'zh' as const
      const jobId = optionalText(payload, 'jobId')
        ?? `cdp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const job: OneClickJobState = {
        jobId, platform, phase: 'prepare', status: 'running', percent: 0,
        steps: [], aborted: false, finished: false, updatedAt: Date.now(),
      }
      oneClickJobs.set(jobId, job)
      const onProgress = (event: PublishCdpProgressEvent): void => {
        job.phase = event.key
        job.status = event.status
        job.percent = event.percent
        job.steps = [...job.steps]
        job.detail = event.detail
        job.updatedAt = Date.now()
      }
      let result
      try {
        result = await runOneClickPublish(
          {
            platform, videoPath, copy, allowPublish,
            ...authorizedAt === undefined ? {} : { authorizedAt },
            coverAtMs: typeof rawCoverAtMs === 'number' ? rawCoverAtMs : undefined,
            plannedAt: optionalText(payload, 'plannedAt'),
            locale,
          },
          {
            ...endpoint === undefined || endpoint === '' ? {} : { endpoint },
            onProgress,
            shouldAbort: () => job.aborted,
          },
        )
      } finally {
        job.finished = true
        job.updatedAt = Date.now()
        // 仅保留最近 20 个任务快照，避免长时间运行积累内存
        if (oneClickJobs.size > 20) {
          const oldest = [...oneClickJobs.values()].sort((a, b) => a.updatedAt - b.updatedAt)[0]
          if (oldest !== undefined && oldest.finished && oldest.jobId !== jobId) oneClickJobs.delete(oldest.jobId)
        }
      }
      const recordId = optionalText(payload, 'recordId')
      if (result.status === 'published' && recordId !== undefined && recordId !== '') {
        const ledgerDir = publishLedgerDir(deps)
        const existing = await readPublishRecords(ledgerDir)
        const record = existing.find(entry => entry.id === recordId)
        if (record !== undefined) {
          const now = new Date().toISOString()
          const postUrl = result.postUrl
          const prevPost = record.platformPosts?.[platform]
          await savePublishRecord(ledgerDir, {
            ...record,
            updatedAt: now,
            artifacts: { ...record.artifacts, ...postUrl === undefined ? {} : { postUrl } },
            platformPosts: {
              ...record.platformPosts,
              [platform]: { ...prevPost, ...postUrl === undefined ? {} : { postUrl }, postedAt: now },
            },
            browserAssist: {
              mode: allowPublish ? 'auto-publish' : 'prefill-only',
              ...authorizedAt === undefined ? {} : { authorizedAt },
              status: 'published',
              ...postUrl === undefined ? {} : { postUrl },
            },
          })
        }
      }
      return { ...result, jobId }
    }
    case 'publish/one-click-status': {
      const jobId = optionalText(payload, 'jobId')
      const job = jobId === undefined
        ? [...oneClickJobs.values()].sort((a, b) => b.updatedAt - a.updatedAt)[0]
        : oneClickJobs.get(jobId)
      return { progress: job === undefined ? undefined : oneClickJobView(job) }
    }
    case 'publish/one-click-cancel': {
      const jobId = optionalText(payload, 'jobId')
      let stopped = 0
      for (const job of oneClickJobs.values()) {
        if (job.finished) continue
        if (jobId !== undefined && job.jobId !== jobId) continue
        job.aborted = true
        job.updatedAt = Date.now()
        stopped += 1
      }
      return { stopped: stopped > 0 }
    }
    case 'publish/package': {
      const recordId = text(payload, 'recordId')
      const copyRaw = field(payload, 'copy')
      let copy: PublishCopy | undefined
      if (copyRaw !== null && copyRaw !== undefined && typeof copyRaw === 'object') {
        const value = copyRaw as Record<string, unknown>
        copy = {
          title: typeof value.title === 'string' ? value.title : '',
          description: typeof value.description === 'string' ? value.description : '',
          tags: Array.isArray(value.tags)
            ? value.tags.filter((entry): entry is string => typeof entry === 'string')
            : typeof value.tags === 'string' ? [value.tags] : [],
        }
      }
      const filesRaw = field(payload, 'files')
      let files: { readonly kind: string, readonly path: string }[] | undefined
      if (Array.isArray(filesRaw)) {
        files = filesRaw
          .filter((entry): entry is { kind: string, path: string } =>
            typeof entry === 'object' && entry !== null
            && typeof (entry as { kind?: unknown }).kind === 'string'
            && typeof (entry as { path?: unknown }).path === 'string')
          .map(entry => ({ kind: entry.kind, path: entry.path }))
      } else {
        // 缺省从该时间轴最近一次成功导出 + 发布记录引用推导，界面不必手拼绝对路径
        const timelineId = optionalText(payload, 'timelineId')
        const derived: { kind: string, path: string }[] = []
        if (timelineId !== undefined && timelineId !== '') {
          const latest = (await exportHistoryFor(deps).list())
            .find(entry => entry.timelineId === timelineId && entry.status === 'succeeded' && entry.outputPath !== undefined
              && isInsideOutputs(entry.outputPath, deps.outputsDir))
          if (latest?.outputPath !== undefined) derived.push({ kind: 'video', path: latest.outputPath })
          const saved = (await readPublishRecords(publishLedgerDir(deps))).find(entry => entry.id === recordId)
          for (const [kind, path] of [
            ['cover', saved?.artifacts.coverPath],
            ['manifest', saved?.artifacts.manifestPath],
          ] as const) {
            if (path !== undefined && isInsideOutputs(path, deps.outputsDir)) derived.push({ kind, path })
          }
        }
        files = derived
      }
      const destDir = optionalText(payload, 'destDir')
      const deskRaw = field(payload, 'publishDesk')
      let publishDesk: PublishPackageDeskMeta | undefined
      if (deskRaw !== null && deskRaw !== undefined && typeof deskRaw === 'object') {
        const desk = deskRaw as Record<string, unknown>
        const readinessRaw = desk.readiness
        const readiness = readinessRaw !== null && readinessRaw !== undefined && typeof readinessRaw === 'object'
          ? {
            required: Array.isArray((readinessRaw as Record<string, unknown>).required)
              ? ((readinessRaw as Record<string, unknown>).required as unknown[]).filter((v): v is string => typeof v === 'string')
              : [],
            recommended: Array.isArray((readinessRaw as Record<string, unknown>).recommended)
              ? ((readinessRaw as Record<string, unknown>).recommended as unknown[]).filter((v): v is string => typeof v === 'string')
              : [],
          }
          : undefined
        const assistRaw = desk.assist
        const assist = assistRaw !== null && assistRaw !== undefined && typeof assistRaw === 'object'
          ? (() => {
            const value = assistRaw as Record<string, unknown>
            const mode: PublishAssistMode | undefined =
              value.mode === 'prefill-only' || value.mode === 'auto-publish' ? value.mode : undefined
            return {
              ...mode === undefined ? {} : { mode },
              ...typeof value.authorizedAt === 'string' ? { authorizedAt: value.authorizedAt } : {},
              ...typeof value.status === 'string' ? { status: value.status } : {},
            }
          })()
          : undefined
        publishDesk = {
          ...typeof desk.coverAtMs === 'number' && Number.isFinite(desk.coverAtMs) ? { coverAtMs: desk.coverAtMs } : {},
          ...Array.isArray(desk.slices)
            ? { slices: desk.slices.filter((v): v is string => typeof v === 'string') }
            : {},
          ...typeof desk.plannedAt === 'string' ? { plannedAt: desk.plannedAt } : {},
          ...readiness === undefined ? {} : { readiness },
          ...assist === undefined ? {} : { assist },
        }
      }
      return await buildPublishPackage({
        outputsDir: deps.outputsDir,
        recordId,
        ...optionalText(payload, 'platform') === undefined ? {} : { platform: optionalText(payload, 'platform') as string },
        ...copy === undefined ? {} : { copy },
        files,
        ...destDir === undefined || destDir === '' ? {} : { destDir },
        ...publishDesk === undefined ? {} : { publishDesk },
      })
    }
    case 'timelines/cover-candidates': {
      const timelineId = text(payload, 'timelineId')
      const timeline = await deps.store.findTimeline(timelineId)
      if (timeline === undefined) throw new Error(`unknown timeline: ${timelineId}`)
      const atMsRaw = field(payload, 'atMs')
      const atMs = Array.isArray(atMsRaw)
        ? atMsRaw.filter((entry): entry is number => typeof entry === 'number' && Number.isFinite(entry) && entry >= 0)
        : undefined
      return await extractCoverCandidates({
        outputsDir: deps.outputsDir, timeline,
        exportsFile: join(dirname(deps.outputsDir), 'exports.json'),
        ...atMs === undefined ? {} : { atMs },
      })
    }
    // `A-5`：提示词库（独立 JSON 文件，不动项目 schema）
    case 'prompts/list': {
      const projectId = optionalText(payload, 'projectId')
      const episodeId = optionalText(payload, 'episodeId')
      return {
        prompts: await promptLibraryFor(deps).list({
          ...projectId === undefined ? {} : { projectId },
          ...episodeId === undefined ? {} : { episodeId },
        }),
      }
    }
    case 'prompts/save': {
      const projectId = optionalText(payload, 'projectId')
      const episodeId = optionalText(payload, 'episodeId')
      const prompt = await promptLibraryFor(deps).save({
        ...optionalText(payload, 'id') === undefined ? {} : { id: optionalText(payload, 'id') as string },
        name: text(payload, 'name'),
        text: text(payload, 'text'),
        ...optionalText(payload, 'category') === undefined ? {} : { category: optionalText(payload, 'category') as string },
        ...optionalText(payload, 'source') === undefined ? {} : { source: optionalText(payload, 'source') as 'manual' | 'extract' | 'template' },
        ...projectId === undefined ? {} : { projectId },
        ...episodeId === undefined ? {} : { episodeId },
      })
      return { prompt }
    }
    case 'prompts/remove':
      return { removed: await promptLibraryFor(deps).remove(text(payload, 'id')) }
    // `A-5`：图片 / 视频 → 提示词提取。没有模型时如实报错（`R-BND-4` 不伪造结果）。
    case 'prompts/extract':
      return await extractPromptByPath(deps, payload, signal)
    // `A-5` 补充：给单个主体写一段可出图的提示词（角色卡「生成角色提示词」用）。
    case 'prompts/generate':
      return await generatePromptText(deps, payload, signal)
    case 'storyboard/frame-prompts':
      return await generateFramePrompts(deps, payload, signal)
    // 快速创建：按导演技能改写生图 / 生视频提示词（纯文本步骤，不写盘）。
    case 'media/rewrite-prompt':
      return await rewriteMediaPrompt(deps, payload, signal)
    case 'media/ffmpeg': {
      // 允许带一个 path 做"检查指定副本"的诊断（UI 的重新检查按钮用默认路径）
      const candidate = optionalText(payload, 'path')
      return {
        ffmpeg: await probeFfmpeg(candidate === undefined || candidate === ''
          ? {}
          : { candidates: [candidate], strict: true }),
      }
    }
    // `P1-6`：语音转写（口播 → 带时间码字幕）。先抽 16k 单声道 wav，再交 ASR 服务。
    // 为什么在宿主抽：视频动辄上百 MB，超端点上传上限；且转写只关心人声。
    case 'media/transcribe': {
      if (deps.asr === undefined) throw new AsrNotReadyError('此宿主没有装配转写服务')
      const relative = text(payload, 'path')
      const absolute = resolve(deps.outputsDir, relative)
      const known = new Set(await deps.store.referencedAssetPaths())
      const inside = absolute === deps.outputsDir || absolute.startsWith(`${deps.outputsDir}${sep}`)
      if (!inside && !known.has(relative)) {
        throw new Error(`只能转写 outputs 目录内或已登记的素材（收到 ${relative}）`)
      }
      const probe = await probeFfmpeg()
      if (!probe.available) throw new Error(probe.message ?? 'ffmpeg 不可用，无法抽音轨')
      const language = optionalText(payload, 'language')
      const model = optionalText(payload, 'model')
      const prompt = optionalText(payload, 'prompt')
      // `P1-6` 文本后处理：显式开关才动文本，默认原样返回，老调用方零影响。
      // 原文与原始时间码一并带出，界面可对照，改坏了能退回。
      const rawClean = field(payload, 'textClean')
      const textClean = typeof rawClean === 'object' && rawClean !== null ? rawClean as Record<string, unknown> : undefined
      const extracted = await extractAudioForAsr({ ffmpegPath: probe.path ?? 'ffmpeg', sourcePath: absolute })
      try {
        const result = await deps.asr.transcribe({
          filePath: extracted.audioPath,
          ...language === undefined ? {} : { language },
          ...model === undefined ? {} : { model },
          ...prompt === undefined ? {} : { prompt },
        })
        if (textClean === undefined) return { ...result, path: relative }
        const picked = {
          ...typeof textClean.punctuation === 'boolean' ? { punctuation: textClean.punctuation } : {},
          ...typeof textClean.sentenceSplit === 'boolean' ? { sentenceSplit: textClean.sentenceSplit } : {},
          ...typeof textClean.mixedSpacing === 'boolean' ? { mixedSpacing: textClean.mixedSpacing } : {},
          ...typeof textClean.toSimplified === 'boolean' ? { toSimplified: textClean.toSimplified } : {},
        }
        const cleaned = cleanSubtitleText(result.cues, result.text, picked)
        return {
          ...result,
          path: relative,
          text: cleaned.text,
          cues: cleaned.cues,
          srt: cleaned.cues.length === 0 ? '' : serializeSrt(cleaned.cues),
          notes: [...result.notes ?? [], ...cleaned.notes],
          rawText: result.text,
          rawCues: result.cues,
          textClean: picked,
        }
      } finally {
        // 临时 wav 只在这次调用里有意义，不清理会在临时目录里攒下整部片子的音轨
        await extracted.cleanup()
      }
    }
    // ---- 时间轴（阶段 5）--------------------------------------------------------
    case 'timelines/list':
      return { timelines: await deps.store.listTimelines(text(payload, 'projectId')) }
    // `A-9`：客户端可直接分割/复制片段（此前只有工具动作，UI 无法调用）
    case 'timelines/split-clip': {
      const timeline = await deps.store.findTimeline(text(payload, 'timelineId'))
      if (timeline === undefined) throw new Error(`unknown timeline: ${String(field(payload, 'timelineId'))}`)
      const split = splitClipAt(timeline.tracks, text(payload, 'clipId'), Math.max(0, Math.round(optionalNumber(payload, 'atMs') ?? 0)), () => newWorkbenchId('clip'))
      const saved = await deps.store.saveTimeline({
        id: timeline.id, projectId: timeline.projectId, name: timeline.name, tracks: split.tracks,
        frameRate: timeline.frameRate, burnSubtitles: timeline.burnSubtitles,
        ...timeline.exportFormat === undefined ? {} : { exportFormat: timeline.exportFormat },
      })
      return { timeline: saved, leftId: split.leftId, rightId: split.rightId }
    }
    case 'timelines/copy-clip': {
      const timeline = await deps.store.findTimeline(text(payload, 'timelineId'))
      if (timeline === undefined) throw new Error(`unknown timeline: ${String(field(payload, 'timelineId'))}`)
      const copy = duplicateClip(timeline.tracks, text(payload, 'clipId'), () => newWorkbenchId('clip'))
      const tracks = (copy as unknown as { tracks: typeof timeline.tracks }).tracks
      const saved = await deps.store.saveTimeline({
        id: timeline.id, projectId: timeline.projectId, name: timeline.name, tracks,
        frameRate: timeline.frameRate, burnSubtitles: timeline.burnSubtitles,
        ...timeline.exportFormat === undefined ? {} : { exportFormat: timeline.exportFormat },
      })
      return { timeline: saved }
    }
    case 'timelines/save':
      return {
        timeline: await deps.store.saveTimeline({
          id: optionalText(payload, 'id'),
          projectId: text(payload, 'projectId'),
          name: optionalText(payload, 'name'),
          tracks: field(payload, 'tracks') ?? [],
          ...typeof field(payload, 'frameRate') === 'number' ? { frameRate: field(payload, 'frameRate') as number } : {},
          ...typeof field(payload, 'burnSubtitles') === 'boolean' ? { burnSubtitles: field(payload, 'burnSubtitles') as boolean } : {},
          ...field(payload, 'exportFormat') === undefined ? {} : { exportFormat: field(payload, 'exportFormat') },
          ...typeof field(payload, 'normalizeLoudness') === 'boolean' ? { normalizeLoudness: field(payload, 'normalizeLoudness') as boolean } : {},
          ...optionalText(payload, 'burnLanguage') === undefined ? {} : { burnLanguage: optionalText(payload, 'burnLanguage') },
        }),
      }
    case 'timelines/remove':
      return { removed: await deps.store.removeTimeline(text(payload, 'id')) }
    // `P1` BGM 节拍检测：解码音频估 BPM 与相位，只回结果、不落库（拍点由界面写进轨道）
    case 'timelines/detect-beats': {
      const assetPath = text(payload, 'assetPath')
      const probe = await probeFfmpeg()
      if (!probe.available || probe.path === undefined) {
        throw new Error(probe.message ?? 'ffmpeg 不可用，无法检测节拍')
      }
      const detected = await detectBeatsFromFile(probe.path, resolve(deps.outputsDir, assetPath))
      if (detected === undefined) {
        throw new WorkbenchHostError('HOST_NO_STABLE_BEAT')
      }
      return detected
    }
    // ---- 导出（阶段 5，T5-5）----------------------------------------------------
    // `A86`：整条时间轴复制为副本（素材引用共享，不复制文件）
    case 'timelines/duplicate': {
      const timelineId = text(payload, 'timelineId')
      const name = optionalText(payload, 'name')
      const timeline = await deps.store.duplicateTimeline(timelineId, name === undefined ? {} : { name })
      return { timeline }
    }
    // `A84`：导出前体检 —— 一次拿到"能不能导 / 会有多大 / 有没有素材浪费"
    case 'timelines/preflight': {
      const timelineId = text(payload, 'timelineId')
      const locale = requestLocale(payload)
      const timeline = await deps.store.findTimeline(timelineId)
      if (timeline === undefined) throw new Error(`unknown timeline: ${timelineId}`)
      const known = new Set(await deps.store.referencedAssetPaths())
      const issues = [...validateTimeline(timeline, { knownAssetPaths: known, locale })]
      // 与 timelines/validate 相同的"片段比素材长"检查（有上限、可失败）
      try {
        const probe = await probeFfmpeg()
        if (probe.available) {
          const paths = [...new Set(timeline.tracks.flatMap(track => track.clips)
            .map(clip => clip.assetPath)
            .filter((path): path is string => typeof path === 'string'))].slice(0, 20)
          const durations = new Map<string, number>()
          for (const relative of paths) {
            const absolute = resolve(deps.outputsDir, relative)
            const spec = deps.probeCache === undefined
              ? await probeMediaSpec(probe.path ?? 'ffmpeg', absolute)
              : await deps.probeCache.get(absolute)
            if (spec?.durationMs !== undefined) durations.set(relative, spec.durationMs)
          }
          issues.push(...findClipOverruns(timeline, durations, 120, locale))
        }
      } catch {
        // 探测失败只影响这一项检查，不影响体检结果
      }
      const estimate = estimateExport(timeline)
      const usage = reportAssetUsage(
        await deps.store.listAssets(timeline.projectId),
        await deps.store.listTimelines(timeline.projectId),
      )
      const blocking = issues.filter(issue => issue.code !== 'overlap' && issue.code !== 'subtitle-burn-overlap')
      // `F-64` 导出前质检（`qc: true` 才跑）：黑屏 / 长静音 / 削波这类**素材内容**问题，
      // 结构校验看不见。问题按 `inMs`/`speed` 映射回时间轴位置，界面点了能跳过去。
      // 质检是建议不是阻断：`ok` 仍只表示结构问题，老调用方读到的字段一个没变。
      let qc: Array<{
        readonly kind: string
        readonly message: string
        readonly assetPath: string
        readonly trackId?: string
        readonly clipId?: string
        readonly startMs?: number
      }> | undefined
      let qcNotes: string[] | undefined
      if (field(payload, 'qc') === true) {
        const qcIssues: NonNullable<typeof qc> = []
        const notes: string[] = []
        const ffmpeg = await probeFfmpeg()
        if (!ffmpeg.available || ffmpeg.path === undefined) {
          notes.push(locale === 'en' ? 'ffmpeg unavailable; skipped visual/audio QC'
            : (ffmpeg.message ?? 'ffmpeg 不可用，跳过画面/声音质检'))
        } else {
          const paths = [...new Set(timeline.tracks.flatMap(track => track.clips)
            .map(clip => clip.assetPath)
            .filter((path): path is string => typeof path === 'string' && path !== ''))]
          for (const relative of paths.slice(0, QC_MAX_ASSETS)) {
            const scanned = await inspectExportQc(ffmpeg.path, resolve(deps.outputsDir, relative), { locale })
            if (scanned === undefined) {
              notes.push(locale === 'en'
                ? `${relative}: could not read (missing file or decode error); skipped`
                : `${relative}：ffmpeg 没读出来（文件缺失或解码失败），这条没质检`)
              continue
            }
            if (scanned.dropped > 0) {
              notes.push(locale === 'en'
                ? `${relative}: too many issues; showing first ${scanned.issues.length} (${scanned.dropped} more)`
                : `${relative}：问题太多，只列了前 ${scanned.issues.length} 条（还有 ${scanned.dropped} 条）`)
            }
            for (const issue of scanned.issues) {
              const anchor = anchorQcIssue(timeline.tracks, relative, issue)
              qcIssues.push({
                kind: issue.kind,
                message: locale === 'en' ? `${relative}: ${issue.message}` : `${relative}：${issue.message}`,
                assetPath: relative,
                ...anchor === undefined ? {} : { trackId: anchor.trackId, clipId: anchor.clipId, startMs: anchor.startMs },
              })
            }
          }
          if (paths.length > QC_MAX_ASSETS) {
            notes.push(locale === 'en'
              ? `Too many assets: checked first ${QC_MAX_ASSETS} of ${paths.length}`
              : `素材太多：只质检了前 ${QC_MAX_ASSETS} 个（共 ${paths.length} 个）`)
          }
        }
        qc = qcIssues
        if (notes.length > 0) qcNotes = notes
      }
      const summaryLine = summarizePreflight({
        blockingIssues: blocking.length,
        humanBytes: formatBytes(estimate.estimatedBytes),
        humanPredicted: formatDuration(
          predictRenderMs({ durationMs: estimate.durationMs, width: estimate.width, height: estimate.height, frameRate: estimate.frameRate }, deps.renders.exportSamples()),
          locale,
        ),
        durationAndAspect: locale === 'en'
          ? `${Math.round(estimate.durationMs / 1000)}s / ${estimate.aspect}`
          : `${Math.round(estimate.durationMs / 1000)} 秒 / ${estimate.aspect}`,
        unusedAssets: usage.summary.unused,
        ...usage.summary.unused > 0 ? { unusedBytes: formatBytes(usage.summary.unusedBytes) } : {},
        locale,
      })
      return {
        ok: issues.length === 0,
        issues,
        estimate: { ...estimate, humanBytes: formatBytes(estimate.estimatedBytes) },
        usage: usage.summary,
        summaryLine,
        ...qc === undefined ? {} : { qc },
        ...qcNotes === undefined ? {} : { qcNotes },
      }
    }
    // `A80`：导出预估（时长/规格/预估体积），可传 overrides 预览"换成 4K 会有多大"
    case 'timelines/estimate': {
      const timelineId = text(payload, 'timelineId')
      const timeline = await deps.store.findTimeline(timelineId)
      if (timeline === undefined) throw new Error(`unknown timeline: ${timelineId}`)
      // 预估与导出同口径：档位先换算成规格，再让显式 width/height/frameRate 覆盖（数值优先）
      const estimateSelection = exportSelectionFrom(payload)
      const estimateFormat = hasExportSelection(estimateSelection)
        ? resolveExportFormat(timeline.exportFormat, estimateSelection)
        : undefined
      const estimate = estimateExport(timeline, {
        ...estimateFormat === undefined ? {} : { width: estimateFormat.width, height: estimateFormat.height, frameRate: estimateFormat.frameRate },
        ...optionalNumber(payload, 'width') === undefined ? {} : { width: optionalNumber(payload, 'width') as number },
        ...optionalNumber(payload, 'height') === undefined ? {} : { height: optionalNumber(payload, 'height') as number },
        ...optionalNumber(payload, 'frameRate') === undefined ? {} : { frameRate: optionalNumber(payload, 'frameRate') as number },
        ...optionalNumber(payload, 'bitrateKbps') === undefined ? {} : { bitrateKbps: optionalNumber(payload, 'bitrateKbps') as number },
      })
      const predicted = predictRenderMs(
        { durationMs: estimate.durationMs, width: estimate.width, height: estimate.height, frameRate: estimate.frameRate },
        deps.renders.exportSamples(),
      )
      return {
        estimate: {
          ...estimate,
          humanBytes: formatBytes(estimate.estimatedBytes),
          predictedRenderMs: predicted,
          humanPredicted: formatDuration(predicted),
        },
      }
    }
    case 'timelines/render': {
      const timelineId = text(payload, 'timelineId')
      const timeline = await deps.store.findTimeline(timelineId)
      if (timeline === undefined) throw new Error(`unknown timeline: ${timelineId}`)
      const projectId = optionalText(payload, 'projectId')
      if (projectId !== undefined && projectId !== '' && projectId !== timeline.projectId) {
        throw new Error(`timeline ${timelineId} does not belong to project ${projectId}`)
      }
      // `B2`：导出条给的是档位（480P/2K、24–60fps、16:9/9:16…），渲染器只认 exportFormat。
      // 换算在这里做，且只覆盖**本次**导出——不改存储里的时间轴。
      const selection = exportSelectionFrom(payload)
      const resolved = hasExportSelection(selection) ? resolveExportFormat(timeline.exportFormat, selection) : undefined
      // `P2-4` 发布级导出：平台 → 规范文件名 + 平台封面 + 交付清单。
      // 清单内容在这里算好再交给渲染器（渲染器不认识平台语义，只管把文件名与字段落盘）。
      const publishRequest = normalizePublishRequest(field(payload, 'publish'))
      let publish: RenderPublishOptions | undefined
      if (publishRequest !== undefined) {
        const platform = resolvePlatform(publishRequest.platform)
        const projectName = (await deps.store.listProjects()).find(project => project.id === timeline.projectId)?.name
        const meta = buildPublishMeta(
          {
            platform,
            ...publishRequest.title === undefined ? {} : { title: publishRequest.title },
            ...publishRequest.description === undefined ? {} : { description: publishRequest.description },
            ...publishRequest.tags === undefined ? {} : { tags: publishRequest.tags },
          },
          { ...projectName === undefined ? {} : { project: projectName }, episode: timeline.name, date: new Date().toISOString().slice(0, 10) },
        )
        publish = {
          fileName: publishRequest.fileName ?? buildPublishFileName({
            ...projectName === undefined ? {} : { project: projectName },
            episode: timeline.name,
            platform,
          }),
          cover: {
            width: platform.coverWidth, height: platform.coverHeight,
            ...publishRequest.coverAtMs === undefined ? {} : { atMs: publishRequest.coverAtMs },
          },
          manifest: {
            platform: platform.id,
            platformName: platform.name,
            platformRev: PUBLISH_PLATFORM_REV,
            title: meta.title,
            description: meta.description,
            tags: meta.tags,
            ...meta.warnings.length === 0 ? {} : { publishWarnings: meta.warnings.map(warning => warning.message) },
          },
        }
      }
      return {
        render: deps.renders.start(timeline, {
          ...publish === undefined ? {} : { publish },
          ...optionalNumber(payload, 'priority') === undefined ? {} : { priority: optionalNumber(payload, 'priority') as number },
          ...field(payload, 'retryTransient') === true ? { retryTransient: true } : {},
          ...optionalNumber(payload, 'thumbnailAtMs') === undefined ? {} : { thumbnailAtMs: optionalNumber(payload, 'thumbnailAtMs') as number },
          ...optionalText(payload, 'subtitleFormat') === 'vtt' ? { subtitleFormat: 'vtt' as const } : {},
          ...resolved === undefined || sameExportFormat(resolved, timeline.exportFormat) ? {} : { exportFormat: resolved },
        }),
      }
    }
    // ---- `P2-3` L1 审片包：proxy + 同名 srt + `<基名>.review.json`（本地产物，不上传）-------
    case 'review/export': {
      const timelineId = text(payload, 'timelineId')
      const timeline = await deps.store.findTimeline(timelineId)
      if (timeline === undefined) throw new Error(`unknown timeline: ${timelineId}`)
      const project = (await deps.store.listProjects()).find(candidate => candidate.id === timeline.projectId)
      if (project === undefined) throw new Error(`unknown project: ${timeline.projectId}`)
      // 没有画面片段就没有可审的东西：直接拒，别渲一个 0 秒的 proxy 让评审人对着黑屏
      if (planReviewTargets(timeline).length === 0) {
        throw new WorkbenchHostError('HOST_REVIEW_NEEDS_VIDEO')
      }
      const fileName = buildReviewFileName({ projectName: project.name, timelineName: timeline.name })
      // 再导一次要把评审人已经写回来的意见带上，否则新一轮导出等于把上一轮的评论抹掉
      const review = buildReviewManifest({
        timeline, project: { id: project.id, name: project.name }, fileName,
        existing: await deps.store.listReviewNotes(timelineId),
      })
      const render = deps.renders.start(timeline, {
        fileName,
        // 代理档位只压分辨率与码率：帧率沿用时间轴，评审人才能和成片逐帧对照
        exportFormat: buildReviewProxyFormat(timeline),
        sidecar: { suffix: '.review.json', content: review },
      })
      return { render, review }
    }
    // ---- `P2-3` L1 审片评论：读回来、导进来（都不涉及网络与账号）-----------------
    case 'review/notes': {
      const timelineId = text(payload, 'timelineId')
      if (await deps.store.findTimeline(timelineId) === undefined) {
        throw new Error(`unknown timeline: ${timelineId}`)
      }
      return { notes: await deps.store.listReviewNotes(timelineId) }
    }
    case 'review/notes-import': {
      const timelineId = text(payload, 'timelineId')
      const timeline = await deps.store.findTimeline(timelineId)
      if (timeline === undefined) throw new Error(`unknown timeline: ${timelineId}`)
      const project = (await deps.store.listProjects()).find(candidate => candidate.id === timeline.projectId)
      if (project === undefined) throw new Error(`unknown project: ${timeline.projectId}`)
      // 桌面壳给本地路径；网页壳拿不到真实路径，传 base64 文本（与 `episodes/import` 同一口径）
      const base64 = optionalText(payload, 'base64')
      const content = base64 === undefined || base64 === ''
        ? await readNotesFile(text(payload, 'path'))
        : decodeNotesBase64(base64)
      let parsed: unknown
      try {
        parsed = JSON.parse(content)
      } catch {
        throw new WorkbenchHostError('HOST_REVIEW_NOTES_INVALID_JSON')
      }
      const existing = await deps.store.listReviewNotes(timelineId)
      // 校验用的是**本包清单**（锚点与时长），所以必须按当前时间轴重算一份，
      // 不能信文件里自报的 targets——那可能来自另一个版本的片子。
      const manifest = buildReviewManifest({
        timeline,
        project: { id: project.id, name: project.name },
        fileName: buildReviewFileName({ projectName: project.name, timelineName: timeline.name }),
      })
      const result = parseReviewNotes(parsed, manifest, existing)
      const saved = await deps.store.saveReviewNotes(timelineId, result.notes)
      return { ...result, notes: saved }
    }
    // 整份写回（目前只有「标记已处理 / 撤销」用）。走整份覆盖而不是补丁：评论是同一份
    // 文档的一个字段，补丁式接口会让「删一条」另开一个端点、两处并发写入各说各话。
    case 'review/notes-save': {
      const timelineId = text(payload, 'timelineId')
      const timeline = await deps.store.findTimeline(timelineId)
      if (timeline === undefined) throw new Error(`unknown timeline: ${timelineId}`)
      // 不校验目标是否还在时间轴上：片段被删后评论仍是「孤儿」要留着，不是脏数据
      const notes = coerceReviewNotes(field(payload, 'notes'), timelineDurationMs(timeline.tracks))
      return { notes: await deps.store.saveReviewNotes(timelineId, notes) }
    }
    // ---- `P2-3` L1 上传：把导出好的代理版换成一条可以发给评审人的链接 --------------
    //
    // 为什么单独一步、不并进 `review/export`：渲染要几十秒到几分钟，上传又取决于网速，
    // 两个都可能失败且失败原因完全不同（编码参数错 vs 服务器连不上）。分开之后「导出」永远是
    // 本地动作，断网也能用；上传失败还能拿已导出的三件套手工发出去。
    case 'review/upload': {
      // 建包端点是 `jwtAuth`（主站登录态）：没有 token 就直说去登录，
      // 不要发出去换一个 401 让用户猜是哪一步、为什么。
      const bearer = deps.reviewAuth === undefined ? undefined : await deps.reviewAuth()
      if (bearer === undefined) {
        throw new WorkbenchHostError('HOST_NOT_SIGNED_IN_REVIEW')
      }
      const timelineId = text(payload, 'timelineId')
      const timeline = await deps.store.findTimeline(timelineId)
      if (timeline === undefined) throw new Error(`unknown timeline: ${timelineId}`)
      const project = (await deps.store.listProjects()).find(candidate => candidate.id === timeline.projectId)
      if (project === undefined) throw new Error(`unknown project: ${timeline.projectId}`)

      const wanted = optionalText(payload, 'renderId')
      const all = deps.renders.list()
      if (wanted !== undefined) {
        const job = all.find(candidate => candidate.id === wanted)
        if (job === undefined) throw new Error(`找不到渲染任务 ${wanted}：刷新渲染列表再试`)
        if (job.timelineId !== timelineId) throw new Error(`渲染任务 ${wanted} 不属于这条时间轴`)
        if (job.status !== 'succeeded' || job.outputPath === undefined) {
          throw new Error(`渲染任务 ${wanted} 还没完成（${job.status}）：等导出完再上传`)
        }
        // 普通成片不上传：它没有审片清单，硬发出去评审人就没有「这一镜」的留言入口
        if (job.sidecarPath === undefined || !job.sidecarPath.endsWith('.review.json')) {
          throw new WorkbenchHostError('HOST_RENDER_NOT_REVIEW_PACKAGE')
        }
        return await shareReview(deps, {
          timeline, project, job, baseUrl: optionalText(payload, 'baseUrl'), bearer,
        })
      }
      // 没指定就用最近一次**已完成的审片包**：`list()` 的顺序不保证，按完成时间挑
      const done = all
        .filter(job => job.timelineId === timelineId && job.status === 'succeeded'
          && job.outputPath !== undefined && job.sidecarPath?.endsWith('.review.json') === true)
        .sort((left, right) => (left.finishedAt ?? '').localeCompare(right.finishedAt ?? ''))
      const latest = done[done.length - 1]
      if (latest === undefined) {
        // 还在渲染要说清楚：只说「没有审片包」会让人以为点击没生效，其实是导出还没完
        const busy = all.find(job => job.timelineId === timelineId && job.status === 'running'
          && job.sidecarPath?.endsWith('.review.json') === true)
        if (busy !== undefined) {
          throw new Error(`审片包还在渲染（${busy.percent}%）：等它完成再上传`)
        }
        throw new WorkbenchHostError('HOST_REVIEW_NO_FINISHED_PACKAGE')
      }
      return await shareReview(deps, {
        timeline, project, job: latest, baseUrl: optionalText(payload, 'baseUrl'), bearer,
      })
    }
    // ---- 已发出去的审片链接（界面重开还能再发一次，不至于每次都要重传）-----
    case 'review/shares': {
      const timelineId = text(payload, 'timelineId')
      if (await deps.store.findTimeline(timelineId) === undefined) {
        throw new Error(`unknown timeline: ${timelineId}`)
      }
      return { shares: await deps.store.listReviewShares(timelineId) }
    }
    case 'timelines/renders':
      // `A56`：成片集归组（按项目+时间轴；只读聚合、纯加法字段，老客户端不受影响）
      {
        const projectId = optionalText(payload, 'projectId')
        const renders = deps.renders.list(projectId)
        return { renders, sets: groupRenderSets(renders) }
      }
    // ---- `B-5` 多比例切片：一条时间轴 → 多种画幅各自导出（只编码，不重新生成）---------
    case 'timelines/render-ratios': {
      const timelineId = text(payload, 'timelineId')
      const timeline = await deps.store.findTimeline(timelineId)
      if (timeline === undefined) throw new Error(`unknown timeline: ${timelineId}`)
      const rawRatios = field(payload, 'ratios')
      if (!Array.isArray(rawRatios)) throw new Error('ratios 必须是字符串数组（如 ["9:16","1:1"]）')
      const ratios = rawRatios.filter((entry): entry is string => typeof entry === 'string' && entry !== '')
      const { slices, warnings } = planRatioSlices({ timeline, ratios })
      const priority = optionalNumber(payload, 'priority')
      const thumbnailAtMs = optionalNumber(payload, 'thumbnailAtMs')
      const jobs = slices.map(slice => deps.renders.start(slice.timeline, {
        ...priority === undefined ? {} : { priority },
        ...thumbnailAtMs === undefined ? {} : { thumbnailAtMs },
      }))
      return {
        timelineId,
        slices: slices.map(slice => ({ ratio: slice.ratio, width: slice.width, height: slice.height })),
        jobs,
        warnings,
      }
    }

    // `A59` 一键重试：用原时间轴与原优先级重跑（适合瞬时失败：机器忙/超时；必然失败会再报同样的错）
    case 'timelines/render-retry': {
      const renderId = text(payload, 'renderId')
      const previous = deps.renders.list().find(job => job.id === renderId)
      if (previous === undefined) throw new Error(`找不到渲染任务 ${renderId}：先用 timelines/renders 看现有任务`)
      const blocked = retryError(previous)
      if (blocked !== undefined) throw new Error(blocked)
      const timeline = await deps.store.findTimeline(previous.timelineId)
      if (timeline === undefined) throw new Error(`原时间轴 ${previous.timelineId} 已删除，无法重试：请重新选择时间轴导出`)
      // 按**原规格**重跑：用户选 2K 失败后重试，不能悄悄退回时间轴默认的 720p
      const recordedFormat = deps.renders.exportFormatOf(previous.id)
      const render = deps.renders.start(timeline, {
        ...previous.priority === undefined ? {} : { priority: previous.priority },
        ...recordedFormat === undefined ? {} : { exportFormat: recordedFormat },
      })
      return { render, retriedFrom: previous.id }
    }
    // `A90`：导出队列全景（正在跑/排队/最近成败/吞吐与耗时分布）
    case 'renders/overview':
      {
        const stats = deps.renders.stats()
        return {
          overview: renderOverview(deps.renders.list(), {
            ...stats.durationMs === undefined ? {} : { p50Ms: stats.durationMs.p50, p90Ms: stats.durationMs.p90 },
            samples: stats.finished,
          }),
        }
      }
    case 'timelines/render-cancel':
      return { cancelled: deps.renders.cancel(text(payload, 'renderId')) }
    // `A104`：数据完整性巡检（只报告不修复）
    case 'maintenance/integrity':
      return { integrity: await deps.store.integrityReport() }
    // `A94`：工作台文档归档（默认 dryRun 只算不删；归档追加到旁路文件，不丢历史）
    case 'maintenance/archive':
      return await deps.store.archiveOlderThan({
        ...optionalNumber(payload, 'olderThanDays') === undefined ? {} : { olderThanDays: optionalNumber(payload, 'olderThanDays') as number },
        ...typeof field(payload, 'dryRun') === 'boolean' ? { dryRun: field(payload, 'dryRun') as boolean } : {},
      })
    // ---- 维护：把幂等上线前留下的重复素材记录合并 -------------------------------
    case 'maintenance/retention': {
      // `A15`：输出目录配额清理。默认 dryRun，只算不删；被素材库引用的文件永不动
      const files = (await listOutputs(deps.outputsDir)).map(file => ({
        name: file.name, bytes: file.bytes, mtimeMs: Date.parse(file.modifiedAt ?? '') || 0,
      }))
      const referenced = new Set((await deps.store.referencedAssetPaths()).map(path => path.split('/').pop() ?? path))
      const plan = planRetention(files, {
        ...optionalNumber(payload, 'maxBytes') === undefined ? {} : { maxBytes: optionalNumber(payload, 'maxBytes') },
        ...optionalNumber(payload, 'maxFiles') === undefined ? {} : { maxFiles: optionalNumber(payload, 'maxFiles') },
        ...optionalNumber(payload, 'keepNewest') === undefined ? {} : { keepNewest: optionalNumber(payload, 'keepNewest') },
        protect: referenced,
      })
      const dryRun = field(payload, 'dryRun') !== false
      let deleted = 0
      if (!dryRun) {
        for (const file of plan.removed) {
          // 只删 outputs 目录里的、名字里不含路径分隔符的（防目录穿越）
          if (file.name.includes('/') || file.name.includes('\\')) continue
          try {
            await unlink(join(deps.outputsDir, file.name))
            deleted += 1
          } catch {
            // 删不掉的跳过（可能正被播放器占用）
          }
        }
      }
      return {
        dryRun, deleted,
        plan: {
          remove: plan.removed.map(file => ({ name: file.name, bytes: file.bytes })),
          keptFiles: plan.keptFiles, keptBytes: plan.keptBytes, freedBytes: plan.freedBytes, overQuota: plan.overQuota,
        },
        hint: dryRun ? '这是预演：确认无误后用 dryRun=false 真正清理' : '已按计划清理',
      }
    }
    case 'maintenance/compact':
      return { removed: await deps.store.compactAssets() }
    case 'tasks/get':
      return { task: await deps.store.getTask(text(payload, 'id')) }
    case 'tasks/cancel': {
      const id = text(payload, 'id')
      // 排队中的任务还没进取消表：先让宿主队列摘掉它，并把账本如实写「排队时已取消」。
      if (deps.mediaTasks?.cancel(id) === true) {
        await deps.store.updateTask(id, { status: 'cancelled', error: '排队时已取消' }).catch(() => undefined)
        return { cancelled: true }
      }
      return { cancelled: deps.registry.cancel(id) }
    }
    case 'tasks/running':
      return { running: deps.registry.list() }
    case 'tasks/assign': {
      const id = text(payload, 'id')
      const task = await deps.store.updateTask(id, { projectId: text(payload, 'projectId') })
      if (task === undefined) throw new Error(`unknown task: ${id}`)
      return { task }
    }
    // 打开本地产物目录：只唤起文件管理器，绝不删除任何东西（清理由用户自己做）
    case 'outputs/reveal': {
      const reveal = deps.revealOutputs === undefined
        ? { ok: false, path: deps.outputsDir, reason: '宿主未装配目录打开能力' }
        : await deps.revealOutputs()
      return { reveal }
    }
    case 'outputs/list': {
      const limit = optionalNumber(payload, 'limit')
      const outputs: OutputFile[] = await listOutputs(deps.outputsDir, limit ?? undefined)
      return { outputs, directory: deps.outputsDir }
    }
    default:
      throw new Error(`unknown workbench endpoint: ${endpoint}`)
  }
}

/**
 * Run a payload validation, re-tagging its failure so the client sees
 * `workbench/invalid-payload` instead of a generic failure.
 * @param validate - validator to run.
 * @returns the validated value.
 */
function validated<T>(validate: () => T): T {
  try {
    return validate()
  } catch (error) {
    throw new Error(`invalid workbench payload: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Read one required string field. */
function text(payload: unknown, key: string): string {
  const value = field(payload, key)
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`invalid workbench payload: ${key} must be a non-empty string`)
  }
  return value
}

/** Read one optional string field. */
function optionalText(payload: unknown, key: string): string | undefined {
  const value = field(payload, key)
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error(`invalid workbench payload: ${key} must be a string`)
  return value
}

/** 界面提示语言：客户端按当前 locale 透传，未传时保持中文以兼容老调用方。 */
function requestLocale(payload: unknown): 'zh' | 'en' {
  return optionalText(payload, 'locale') === 'en' ? 'en' : 'zh'
}

/** Read one optional number field. */
function optionalNumber(payload: unknown, key: string): number | undefined {
  const value = field(payload, key)
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`invalid workbench payload: ${key} must be a finite number`)
  }
  return value
}

/**
 * 读取导出条的三个档位（`B2`）。
 *
 * 与 `width/height/frameRate` 并存：档位是界面语言（480P/2K、16:9…），
 * 数值是程序语言，两者都支持，数值优先（见各调用点）。
 */
function exportSelectionFrom(payload: unknown): ExportSelection {
  const resolution = optionalText(payload, 'resolution')
  const fps = optionalNumber(payload, 'fps')
  const aspect = optionalText(payload, 'aspect')
  const formatPayload = field(payload, 'format')
  let format: ExportSelection['format']
  if (formatPayload !== undefined) {
    const width = optionalNumber(formatPayload, 'width')
    const height = optionalNumber(formatPayload, 'height')
    const formatFps = optionalNumber(formatPayload, 'frameRate')
    const bitrateKbps = optionalNumber(formatPayload, 'bitrateKbps')
    format = {
      width: width ?? 0, height: height ?? 0, frameRate: formatFps ?? 0,
      ...bitrateKbps === undefined ? {} : { bitrateKbps },
    }
  }
  return {
    ...format === undefined ? {} : { format },
    ...resolution === undefined ? {} : { resolution },
    ...fps === undefined ? {} : { fps },
    ...aspect === undefined ? {} : { aspect },
  }
}

/** Read one required string array field. */
function stringArray(payload: unknown, key: string): string[] {
  const value = field(payload, key)
  if (!Array.isArray(value) || value.some(entry => typeof entry !== 'string')) {
    throw new Error(`invalid workbench payload: ${key} must be a string array`)
  }
  return value
}

/** Read an optional string array field; an explicitly empty array is a misuse. */
function optionalStringArray(payload: unknown, key: string): string[] | undefined {
  const value = field(payload, key)
  if (value === undefined || value === null) return undefined
  const parsed = stringArray(payload, key)
  if (parsed.length === 0) throw new Error(`invalid workbench payload: ${key} must be a non-empty string array`)
  return parsed
}

/** Read the episode reference action (`list` / `add` / `remove` / `move`). */
function episodeRefAction(payload: unknown): EpisodeRefAction {
  const value = field(payload, 'action')
  if (value === 'list') return 'list'
  if (value === 'add') return 'add'
  if (value === 'remove') return 'remove'
  if (value === 'move') return 'move'
  throw new Error('invalid workbench payload: action must be list/add/remove/move')
}

/** Read the optional fields shared by resource and asset references. */
function refInput(payload: unknown): EpisodeRefInput {
  return {
    ...field(payload, 'resourceId') === undefined ? {} : { resourceId: field(payload, 'resourceId') },
    ...field(payload, 'assetId') === undefined ? {} : { assetId: field(payload, 'assetId') },
    ...field(payload, 'category') === undefined ? {} : { category: field(payload, 'category') },
    ...field(payload, 'order') === undefined ? {} : { order: field(payload, 'order') },
  }
}

/** Read the optional fields shared by segment create and update. */
function segmentInput(payload: unknown): SegmentInput {
  const keys = ['promptText', 'sceneHeading', 'charactersPresent', 'scenesPresent', 'durationSec', 'order', 'imageModel', 'videoModel', 'videoResolution', 'textModel', 'skillId', 'skillIds', 'skillDigest', 'refs'] as const
  const input: Record<string, unknown> = {}
  for (const key of keys) {
    const value = field(payload, key)
    if (value !== undefined) input[key] = value
  }
  return input
}

/** 克隆样本体积上限（与语音服务内部口径一致，在这里先拦掉明显的错误）。 */
const MAX_CLONE_UPLOAD_BYTES = 20 * 1024 * 1024

/** 语音可用性：宿主没装配语音服务时如实说明（不抛错，界面据此禁用按钮）。 */
async function voiceStatus(deps: WorkbenchRpcDeps): Promise<TtsAvailability> {
  if (deps.voice === undefined) {
    return {
      available: false,
      provider: 'threevideo',
      reason: '当前宿主没有装配语音服务（voice 依赖缺失）：升级到带语音能力的宿主版本',
      voices: [],
    }
  }
  return await deps.voice.status()
}

/** 取语音服务；缺失时抛可操作错误（机器码 `tts/not-ready`）。 */
function requireTts(deps: WorkbenchRpcDeps): TtsService {
  if (deps.voice === undefined) {
    throw new TtsNotReadyError('当前宿主没有装配语音服务（voice 依赖缺失）：升级到带语音能力的宿主版本')
  }
  return deps.voice
}

/** 读可选的音频封装字段。 */
function audioFormat(payload: unknown): TtsAudioFormat | undefined {
  const value = optionalText(payload, 'responseFormat') ?? optionalText(payload, 'format')
  if (value === undefined || value.trim() === '') return undefined
  const normalized = value.trim().toLowerCase()
  if (normalized === 'mp3' || normalized === 'wav' || normalized === 'pcm'
    || normalized === 'flac' || normalized === 'ogg' || normalized === 'aac') {
    return normalized
  }
  throw new Error(`invalid workbench payload: responseFormat 必须是 mp3/wav/pcm/flac/ogg/aac 之一，收到 ${value}`)
}

/** 读多人对话/音效参考音频（接受 `[{audioUrl}]`、`[{audio_url}]`、`['url']` 三种形态）。 */
function ttsReferences(payload: unknown): Array<{ audioUrl: string }> | undefined {
  const value = field(payload, 'references')
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) throw new Error('invalid workbench payload: references must be an array')
  const references = value.map((entry, index) => {
    if (typeof entry === 'string' && entry.trim() !== '') return { audioUrl: entry.trim() }
    if (typeof entry === 'object' && entry !== null) {
      const record = entry as Record<string, unknown>
      const url = record.audioUrl ?? record.audio_url ?? record.url
      if (typeof url === 'string' && url.trim() !== '') return { audioUrl: url.trim() }
    }
    throw new Error(`invalid workbench payload: references[${index}] 需要 audioUrl / audio_url / url`)
  })
  return references.length === 0 ? undefined : references
}

/** 读一次合成请求（`text` 必填，其余可选且只在有值时下发）。 */
function ttsRequest(payload: unknown): TtsRequest {
  const spoken = text(payload, 'text')
  const voiceId = optionalText(payload, 'voiceId') ?? optionalText(payload, 'voice')
  const model = optionalText(payload, 'model')
  const speed = optionalNumber(payload, 'speed')
  const pitch = optionalNumber(payload, 'pitch')
  const volume = optionalNumber(payload, 'volume')
  const instruction = optionalText(payload, 'instruction')
  const responseFormat = audioFormat(payload)
  const references = ttsReferences(payload)
  return {
    text: spoken,
    ...voiceId === undefined || voiceId.trim() === '' ? {} : { voiceId: voiceId.trim() },
    ...model === undefined || model.trim() === '' ? {} : { model: model.trim() },
    ...speed === undefined ? {} : { speed },
    ...pitch === undefined ? {} : { pitch },
    ...volume === undefined ? {} : { volume },
    ...instruction === undefined || instruction.trim() === '' ? {} : { instruction: instruction.trim() },
    ...responseFormat === undefined ? {} : { responseFormat },
    ...references === undefined ? {} : { references },
  }
}

/**
 * 定位克隆样本：`audioPath`（outputs 内或已登记素材）或 `audioBase64`（浏览器上传）。
 * 上传的字节写到临时目录，调用方用完即删（不污染 outputs）。
 */
async function cloneSample(
  deps: WorkbenchRpcDeps,
  payload: unknown,
): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const base64 = optionalText(payload, 'audioBase64')
  if (base64 !== undefined && base64.trim() !== '') {
    const cleaned = base64.trim().replace(/^data:audio\/[a-z0-9.+-]+;base64,/i, '')
    const bytes = Buffer.from(cleaned, 'base64')
    if (bytes.byteLength === 0) throw new Error('voice/clone: audioBase64 解码为空')
    if (bytes.byteLength > MAX_CLONE_UPLOAD_BYTES) {
      throw new Error(`voice/clone: 样本 ${(bytes.byteLength / 1024 / 1024).toFixed(1)}MB 超过 20MB 上限`)
    }
    const rawName = (optionalText(payload, 'filename') ?? 'clone-sample').replace(/[^\w.-]/gu, '_')
    const extension = extname(rawName) === '' ? '.wav' : extname(rawName)
    const directory = await mkdtemp(join(tmpdir(), 'dsh-voice-clone-'))
    const path = join(directory, `${basename(rawName, extname(rawName)) || 'sample'}${extension}`)
    await writeFile(path, bytes)
    return { path, cleanup: async () => { await rm(directory, { recursive: true, force: true }) } }
  }
  const relative = optionalText(payload, 'audioPath') ?? optionalText(payload, 'path')
  if (relative === undefined || relative.trim() === '') {
    throw new Error('voice/clone 需要 audioPath（宿主路径）或 audioBase64（浏览器上传的样本）')
  }
  const value = relative.trim()
  const absolute = resolve(deps.outputsDir, value)
  const inside = absolute === deps.outputsDir || absolute.startsWith(`${deps.outputsDir}${sep}`)
  const known = new Set(await deps.store.referencedAssetPaths())
  if (!inside && !known.has(value)) {
    throw new Error(`克隆样本必须在 outputs 目录内或已登记素材中：${value}`)
  }
  return { path: absolute, cleanup: async () => {} }
}

/** Read one field out of an untyped payload. */
function field(payload: unknown, key: string): unknown {
  if (typeof payload !== 'object' || payload === null) {
    if (payload === undefined) return undefined
    throw new Error('invalid workbench payload: expected an object')
  }
  return (payload as Record<string, unknown>)[key]
}

/**
 * Register the channel on this plugin's fiber: the disposer lifts it on unload,
 * so a disabled plugin leaves no callable endpoint behind.
 * @param ctx - host context already carrying the `connection` service.
 * @param deps - host facts the answers are built from.
 */
/** 原始（未代理）连接服务上的通道注册入口，只在 `rpc.handle` 抛错时兜底使用。 */
interface RawHostConnection {
  readonly register?: (owner: Context, channel: string, handler: ConnectionRpcHandler) => () => Promise<void>
}

/** 把任意 `unknown` 转成可读的错误文本。 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 注册工作台通道：**优先**走未代理的原始 service，公开入口兜底。
 *
 * 现场失败（DSH 现行版本）：`connection` 是 Cordis 的 traceable 代理，`rpc`
 * getter 内部把 owner 解析成了**提供 connection 的插件自己的 ctx**（它只注入
 * 过 credentials），于是 `owner.effect(() => owner.webServer.register(…))`
 * 抛出 `cannot get property "webServer" without inject`，通道根本没建起来，
 * 页面每个请求都 405。`/image-video/status` 的 `rpc.error` 记的就是这条。
 *
 * 原始 service 路径已在现场验证可用：用 `Symbol.for('cordis.original')` 取回
 * 未代理实例，直接以**调用方 ctx**（已注入 webServer）调用它的内部 `register`。
 * 因此有 `register` 就先走它；没有（或调用失败）再退回公开的 `rpc.handle`。
 * 两条都失败时把两个错误一起上报，方便现场定位。
 */
function registerRpcChannel(
  ctx: Context,
  connection: object,
  channel: string,
  handler: ConnectionRpcHandler,
): { readonly remove: () => Promise<void>; readonly via: 'raw' | 'public' } {
  const raw = (connection as unknown as Record<symbol, unknown>)[Symbol.for('cordis.original')] as
    | RawHostConnection
    | undefined
  let rawError: unknown
  if (raw !== undefined && typeof raw.register === 'function') {
    try {
      return { remove: raw.register(ctx, channel, handler), via: 'raw' }
    } catch (error) {
      rawError = error
    }
  }
  // 公开入口只在实际要用到时才读：老版本 DSH 的 `rpc` getter 会捕获一个指向
  // connection 插件自身 ctx 的 owner（见上方注释），读它本身无害，但没必要在
  // raw 路径可用时先去碰它；留给「raw 缺失/失败」的兜底分支即可。
  const rpc = (connection as { readonly rpc?: HostConnectionRpc }).rpc
  if (rpc !== undefined) {
    try {
      return { remove: rpc.handle(channel, handler), via: 'public' }
    } catch (error) {
      throw rawError === undefined
        ? error
        : new Error(`原始 service register 失败：${messageOf(rawError)}；公开 rpc.handle 也失败：${messageOf(error)}`)
    }
  }
  throw rawError ?? new Error('connection.rpc is unavailable')
}

export function registerWorkbenchRpc(ctx: Context, deps: WorkbenchRpcDeps): void {
  status = { ...status, awaiting: true }
  ctx.effect(() => {
    const connection = ctx.get('connection')
    // Effect callbacks must hand back a disposer; with no connection there is
    // nothing to lift, so the channel simply never exists.
    if (connection === undefined) return () => {}
    try {
      // 文本模型服务是可选的：宿主没装配 ctx.llm 时客户端会收到明确报错，手动加段照常可用。
      const workbench = createWorkbenchHandler({
        ...deps,
        llm: deps.llm ?? ctx.get('llm'),
        browserUse: deps.browserUse ?? (() => {
          try {
            return ctx.get('browserUse') as { readonly providerName?: string } | undefined
          } catch {
            // 宿主未装 browser-use 或未注入该服务：如实报 no-service，不影响其它端点
            return undefined
          }
        }),
        // 审片建包复用「登录 www」的 token：这里把读凭证的能力借给工作台端点，
        // 免得为一个 token 再走一遍登录闭环（token 明文仍只在宿主内流转）。
        reviewAuth: deps.reviewAuth ?? (() => readThreevideoAccessToken(ctx)),
      })
      // 同一个通道按前缀分流：`auth/*` 走登录闭环 dispatcher，其余仍是工作台端点。
      // 共用一条通道让浏览器半边只持有一个 ConnectionHandle（凭证明文只在宿主内流转）。
      // 长期配置（接口地址 / 最近服务商）落在工作台数据目录：重启后仍然有效，无过期。
      // 测试或裸上下文里目录可能缺失，此时退化成进程内配置而不是让通道注册失败。
      const directory = deps.store?.directory
      const auth = createAuthRpcHandler(ctx, typeof directory === 'string' && directory !== ''
        ? { settings: createAuthSettingsStore(join(directory, 'auth-settings.json')) }
        : {})
      const handler: ConnectionRpcHandler = async (endpoint, payload, signal, peer) =>
        endpoint.startsWith('auth/') ? auth(endpoint, payload) : workbench(endpoint, payload, signal, peer)
      const registered = registerRpcChannel(ctx, connection, WORKBENCH_RPC_CHANNEL, handler)
      status = { channel: WORKBENCH_RPC_CHANNEL, registered: true, awaiting: false, via: registered.via }
      return () => {
        status = { channel: WORKBENCH_RPC_CHANNEL, registered: false, awaiting: false }
        workbench.dispose()
        void registered.remove()
      }
    } catch (error) {
      // 不抛出：注册失败不该连累工具与既有路由，但必须被记录（见 WorkbenchRpcStatus）。
      status = {
        channel: WORKBENCH_RPC_CHANNEL,
        registered: false,
        awaiting: false,
        error: error instanceof Error ? error.message : String(error),
      }
      return () => {}
    }
  }, 'dsh-image-video: workbench RPC channel')
}
