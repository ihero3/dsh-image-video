// @vitest-environment jsdom
/**
 * 客户端测试共享夹具：内存假宿主 + 座位 props + 常见交互助手。
 *
 * 放在 `tests/client-*.ts`（非 `.test.ts`）里：vitest 的 include 只收
 * `tests/**\/*.test.ts(x)`，所以它不会被当成套件执行；命名带 `client` 前缀，
 * 落在 Track B 的文件所有权范围内（`src/client/**` + `tests/*client*`）。
 *
 * `workbench.client.test.tsx` 与 B1–B13 的各客户端测试共用这一份，避免
 * 每个文件各抄一遍 200 行的假 API——两份假宿主漂移比没有复用更糟。
 */
import type { ReactNode } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { setWorkbenchField } from '../src/client/workbench-store.ts'
import { expect } from 'vitest'
import type { WorkbenchProps } from '../src/client/Workbench.tsx'
import type { PluginUpdateStatus } from '../src/workbench-contract.ts'
import { en } from '../src/client/locales.ts'
import type { AssetDuplicatesReport, AssetProjectStats, AssetSizeReport, BrowserAssistStatusView, CloudSkillDefinitionView, CloudSkillSubmissionView, CoverCandidatesView, ExportRecord, OneClickProgressView, OpenStudioView, PromptRecord, PromptSkillOption, PublishPackageView, RunningGeneration, SpeechAudioView, TimelinePreflightView, VoiceCloneView, VoiceStatus, VoiceSynthesizeInput, WorkbenchApi } from '../src/client/api.ts'
import type { PublishRecord } from '../src/workbench/publish-desk.ts'
import type { CloudProject, CloudProjectMedia } from '../src/workbench/project-cloud.ts'
import type { AssetRecord, ExportPresetRecord, ProjectRecord, ResourceRecord, TaskRecord } from '../src/workbench/records.ts'
import type { IntegrityReport } from '../src/workbench/integrity.ts'
import { EXPORT_PRESETS } from '../src/workbench/presets.ts'
import type { WorkflowRecord, WorkflowRunRecord } from '../src/workbench/workflow.ts'
import type { TimelineRecord, TimelineTrack } from '../src/workbench/timeline.ts'
import type { OutputFile } from '../src/workbench/outputs.ts'
import type { EpisodeRecord, EpisodeRefCategory, SegmentRecord, SegmentRef, ShotRecord, ShotTake, StoryboardRecord } from '../src/workbench/episodes.ts'
import { distributeDurationToShots, normalizeShotFrames, withGeneratedFinalPrompt } from '../src/workbench/episodes.ts'
import { planStoryboard } from '../src/workbench/storyboard.ts'
import type { SkillRecord } from '../src/workbench/skills.ts'
import { buildSkillPack, inspectSkillPack, planSkillPackImport } from '../src/workbench/skill-pack.ts'
import type { CloudPackBundle, CloudPackSummary, CloudSubscription } from '../src/workbench/skill-cloud.ts'
// 审片包替身用**真实域函数**算清单（替身应该仿真宿主，不能自己编锚点/规格）
import {
  buildReviewFileName, buildReviewManifest, coerceReviewNotes, parseReviewNotes, planReviewTargets,
  type ReviewManifest, type ReviewNote, type ReviewShare,
} from '../src/workbench/review-package.ts'

/** Host-supplied dropdown values (the browser bundle carries none of these). */
export const OPTIONS = {
  imageProviders: ['threevideo', 'wanx', 'seedance'],
  videoProviders: ['threevideo', 'wanx', 'minimax', 'seedance'],
  imageSizes: [
    { id: '1:1', label: '1:1', size: '1024*1024' },
    { id: '4:3', label: '4:3', size: '1152*864' },
  ],
  imageStyles: ['photo', 'illustration', '3d', 'anime', 'ink'],
  videoAspectRatios: ['16:9', '9:16', '1:1'],
  videoDuration: { min: 1, max: 30 },
  videoDurationOptions: {
    'minimax-h3': { min: 4, max: 15 },
    'seedance-2.5': { min: 4, max: 30 },
    'seedance-2.0-mini': { min: 4, max: 15 },
    happywan: { min: 2, max: 45 },
    'wan3-video': { min: 2, max: 30 },
  },
  videoResolutions: ['480P', '768P', '2K'],
  videoResolutionModels: ['minimax-h3'],
  videoResolutionOptions: {
    'minimax-h3': ['480P', '768P', '2K'],
    happywan: ['480P', '720P', '1080P'],
    'wan3-video': ['480P', '720P', '1080P'],
  },
  videoResolutionDefaults: { 'minimax-h3': '768P', happywan: '720P', 'wan3-video': '720P' },
}

export const HEALTH = {
  plugin: 'dsh-image-video' as const, version: '0.3.1', channel: '/image-video',
  provider: 'threevideo', outputsDir: '/tmp/outputs', at: '2026-10-14T00:00:00.000Z',
  options: OPTIONS,
}

/** Outputs the fake host offers. */
export const OUTPUT_IMAGE: OutputFile = {
  name: 'shot.png', path: '/tmp/outputs/shot.png', kind: 'image', bytes: 2048, modifiedAt: '2026-10-14T10:00:00.000Z',
}
export const OUTPUT_VIDEO: OutputFile = {
  name: 'clip.mp4', path: '/tmp/outputs/clip.mp4', kind: 'video', bytes: 4_096_000, modifiedAt: '2026-10-14T09:00:00.000Z',
}

/** In-memory stand-in for the host API, recording the calls it received. */
export function fakeApi(options: {
  failHealth?: string
  tasks?: TaskRecord[]
  assets?: AssetRecord[]
  running?: RunningGeneration[]
  referencedAssetIds?: readonly string[]
  workflows?: WorkflowRecord[]
  runs?: WorkflowRunRecord[]
  timelines?: TimelineRecord[]
  /** `timelines/detect-beats` 替身：缺省回 120BPM/0ms；传 Error 模拟检测失败。 */
  beats?: { bpm: number; offsetMs: number; confidence: number } | Error
  /** `timelines/preflight` 替身（`F-64`）：缺省"可以导出、无质检问题"；传 Error 模拟检查失败。 */
  preflight?: TimelinePreflightView | Error
  ffmpeg?: { available: boolean; code?: string; message?: string; version?: string; path?: string }
  /** `assets/probe` 替身：按路径给真实时长；不给/返回 undefined 时入轨回落 3s 兜底。 */
  assetProbe?: (path: string) => ({ durationMs?: number; hasAudio?: boolean } | undefined) | Promise<{ durationMs?: number; hasAudio?: boolean } | undefined>
  defaults?: Record<string, string | number | null>
  /** 默认值逐字段来源（`T2-15` 之后新增；未给时界面不标来源）。 */
  defaultsSources?: Record<string, 'override' | 'settings' | 'none'>
  /** 让 health 不下发 `options`（模拟"编辑器拿不到白名单"的现场问题）。 */
  omitHealthOptions?: boolean
  /** `B-6`：`modelsCatalog` 返回的实时段（测试替身；给了就带上，用于断言"刷新真的重探"）。 */
  modelLive?: { probe: { attemptedAt: string; ok: boolean; ids: readonly string[]; reason?: string }, targets: Record<string, { status: 'available' | 'missing' | 'unknown'; detail?: string }> }
  /** 生效默认视频模型（L1 分辨率下拉显隐判断用）；缺省 minimax-h3。 */
  modelDefaultVideo?: string
  /**
   * 测试态默认停在哪个生成方式页签。产品初始值是「生视频」，
   * 但绝大多数既有用例构造的是生图场景，所以测试替身默认预置为 `image`；
   * 需要验证产品默认时传 `app-default`（不预置，走真实 INITIAL）。
   */
  initialCreateTab?: 'image' | 'video' | 'app-default'
  /** 提示词辅助 skill 选项（测试替身）；缺省给三个内置 skill。 */
  promptSkills?: readonly PromptSkillOption[]
  /** 默认值白名单（测试替身）；不给时 `defaults/options` 返回最小白名单。 */
  defaultsOptions?: { imageProviders: readonly string[], videoProviders: readonly string[], imageSizes: readonly { id: string, label: string, size: string }[], imageStyles: readonly string[], videoAspectRatios: readonly string[], videoDuration: { min: number, max: number }, videoDurationOptions?: Readonly<Record<string, { min: number, max: number }>>, videoResolutions?: readonly string[], videoResolutionModels?: readonly string[], videoResolutionOptions?: Readonly<Record<string, readonly string[]>>, videoResolutionDefaults?: Readonly<Record<string, string>> }
  /** `A-5` 提示词库初始内容（B-10 测试替身）。 */
  prompts?: PromptRecord[]
  /** `B-11` 体检三端点的返回（测试替身）。 */
  sizeReport?: AssetSizeReport
  /** `outputs/reveal` 的返回（测试替身）：默认成功并回显 outputsDir。 */
  revealResult?: { ok: boolean; path: string; reason?: string }
  /** `P2-5.1a` 发布工作台替身：让 `renderTimeline` 直接返回完成态（省掉轮询）。 */
  publishRenderImmediate?: boolean
  /** `P2-5.2` 批次取消替身：渲染一直保持 running，直到 `cancelRender` 置为 cancelled。 */
  publishRenderHang?: boolean
  /** `P2-5.8` 生成就绪包进度替身：running 渲染进度百分比。 */
  publishRenderPercent?: number
  /** `P2-5.1a` 发布工作台替身：记录账本、就绪包、创作页、封面候选。 */
  publishRecords?: PublishRecord[]
  publishPackage?: PublishPackageView
  /** `P2-5.4`：记录 `buildPublishPackage` 的入参，核对 `publishDesk` 交接块。 */
  publishPackageRequests?: Parameters<WorkbenchApi['buildPublishPackage']>[0][]
  openStudioResult?: OpenStudioView
  browserAssistStatus?: BrowserAssistStatusView
  oneClickPublish?: WorkbenchApi['oneClickPublish']
  oneClickStatus?: OneClickProgressView
  coverCandidates?: CoverCandidatesView
  /** `P2-5.1b`：登录态与云端项目列表（决定云端/审片出口可用性）。 */
  signedIn?: boolean
  cloudProjects?: CloudProject[]
  cloudMediaWebUrl?: string
  /** `P2-5.1b`：云端上传失败注入或自定义实现（用来测失败不连坐与单步重跑）。 */
  uploadCloudMediaError?: string
  uploadCloudMedia?: (input: { projectId: string, path: string, revision?: number }) => Promise<CloudProjectMedia>
  duplicates?: AssetDuplicatesReport
  projectStats?: AssetProjectStats
  /** `P2-3`：`reviewExport` 直接返回完成态（省掉轮询；用来断言完成后的界面）。 */
  reviewImmediate?: boolean
  /** `P2-3` L1：时间轴上已有的审片评论（按 timelineId 给；角标用例用）。 */
  reviewNotes?: Readonly<Record<string, readonly ReviewNote[]>>
  /** `P2-3` L1：已发出去的审片链接（按 timelineId 给；「重开界面还能再发」用例用）。 */
  reviewShares?: Readonly<Record<string, readonly ReviewShare[]>>
  /** `P2-3` L1：让 `reviewUpload` 抛这个错（测「上传失败的提示」）。 */
  reviewUploadError?: string
  /** `update/check` 的答案（测试替身）：缺省「已是最新」；传 Error 模拟查询失败。 */
  update?: PluginUpdateStatus | Error
  /** 语音可用性（测试替身）：不给时返回「未配置凭证」的可用性；可传函数以模拟克隆后音色变多。 */
  voiceStatus?: VoiceStatus | (() => VoiceStatus | Promise<VoiceStatus>)  /** 合成替身：默认抛错（未配置凭证的宿主就长这样）。 */
  voiceSynthesize?: (input: VoiceSynthesizeInput) => Promise<{ audio: SpeechAudioView }>
  /** 克隆替身：默认抛错。 */
  voiceClone?: (input: { audioPath?: string; audioBase64?: string; filename?: string; voiceId?: string; name?: string; text?: string }) => Promise<{ clone: VoiceCloneView }>
  /** `B-16`：导出历史初始内容（测试替身）。 */
  exports?: ExportRecord[]
  /** `A48`：自定义导出预设初始内容（测试替身）；内置预设由 `EXPORT_PRESETS` 自动补。 */
  exportPresets?: ExportPresetRecord[]
  /** `A104`：完整性巡检回执（测试替身）；缺省返回健康报告。 */
  integrity?: IntegrityReport
  /** 集（剧集四层结构）初始内容（测试替身）。 */
  episodes?: EpisodeRecord[]
  /** 输出目录里的产物（测试替身）：不给时是 shot.png + clip.mp4。 */
  outputs?: OutputFile[]
  /** 双技能库初始内容（测试替身）。 */
  skills?: SkillRecord[]
  /** `B3` 云端库替身：可见包列表与点导入时返回的原料。 */
  cloudPacks?: readonly CloudPackSummary[]
  /** `B6` 云端散条技能替身：`prompt` 在假宿主里可见，真宿主只留在宿主缓存。 */
  cloudDefinitions?: readonly (CloudSkillDefinitionView & { readonly prompt?: string })[]
  cloudBundle?: CloudPackBundle
  cloudError?: string
  /** `B4` 订阅清单初始内容（测试替身）；导入成功后替身会自己追加一条。 */
  cloudSubscriptions?: readonly CloudSubscription[]
  /** `B5` 团队列表替身（投稿要选目标团队）。 */
  cloudTeams?: readonly { readonly id: number; readonly name: string }[]
  /** `B5` 团队列表失败注入：用来区分"没有团队"与"拉取失败"。 */
  cloudTeamsError?: string
  /** `B5` 投稿替身：缺省按成功返回一个 pending 包。 */
  cloudSubmitError?: string
  /** `B5` 待审队列初始内容（审核面板用）。 */
  cloudSubmissions?: readonly CloudPackSummary[]
  /** `B5` 投稿全文替身：点"看全文"时返回这份。 */
  cloudSubmission?: CloudSkillSubmissionView
  /** `B5` 审核 / 晋升替身的失败注入。 */
  cloudReviewError?: string
  cloudPromoteError?: string
} = {}) {
  const projects: ProjectRecord[] = []
  const assets: AssetRecord[] = [...(options.assets ?? [])]
  const tasks: TaskRecord[] = [...(options.tasks ?? [])]
  const resources: ResourceRecord[] = []
  /** 集（剧集四层结构）：默认空，测试需要时显式给。 */
  const episodeRecords: EpisodeRecord[] = [...(options.episodes ?? [])]
  /** 双技能库（内存态）。 */
  const skillRecords: SkillRecord[] = [...(options.skills ?? [])]
  let skillSequence = skillRecords.length
  /** `B6`：已经点过「导入此条」的 slug（断言界面确实走了单条导入）。 */
  const importedDefinitions: string[] = []
  /** `B5`：投稿请求留档，用例据此断言"投了什么、投给哪个团队"。 */
  const submittedPacks: { readonly teamId: number; readonly path?: string; readonly base64?: string }[] = []
  /** `B5`：待审队列（内存态）——审核通过后从队列里消失，与真实服务端同语义。 */
  let cloudSubmissions: readonly CloudPackSummary[] = [...(options.cloudSubmissions ?? [])]
  /** `B5`：审核与晋升请求留档。 */
  const reviewedPacks: { readonly packId: string; readonly decision: 'approve' | 'reject'; readonly note?: string }[] = []
  const promotedPacks: string[] = []
  /** `B4` 订阅清单（内存态）：导入成功后追加，模拟服务端记下"我手上有这一版"。 */
  let cloudSubscriptions: readonly CloudSubscription[] = [...(options.cloudSubscriptions ?? [])]
  /** 技能包（`P2-2`）：替身里是一份 JSON + 最近一次导出的路径。测试可拿它验导入流程。 */
  let skillPack: unknown
  let skillPackPath: string | undefined
  const workflows: WorkflowRecord[] = [...(options.workflows ?? [])]
  const runs: WorkflowRunRecord[] = [...(options.runs ?? [])]
  const fakeApiOptions = options
  const timelines: TimelineRecord[] = [...(options.timelines ?? [])]
  /** `P2-3` L1 审片评论（替身内存态，与宿主同语义：按 timelineId 一份，整份覆盖）。 */
  const noteStores = new Map<string, ReviewNote[]>(
    Object.entries(options.reviewNotes ?? {}).map(([timelineId, list]) => [timelineId, [...list]]),
  )
  /** `P2-3` L1 审片链接（替身内存态，新的在前，与宿主同语义）。 */
  const shareStores = new Map<string, ReviewShare[]>(
    Object.entries(options.reviewShares ?? {}).map(([timelineId, list]) => [timelineId, [...list]]),
  )
  let runSequence = 0
  let renderJobs: Array<{ id: string; timelineId: string; projectId: string; status: 'running' | 'succeeded' | 'cancelled' | 'failed'; percent: number; startedAt: string; outputPath?: string; bytes?: number; durationMs?: number; error?: string; sidecarPath?: string }> = []
  let renderPolls = 0
  /** `renderTimeline` 最近一次收到的导出选项（B6 测试断言用）。 */
  let lastExportOptions: import('../src/client/api.ts').TimelineExportOptions | undefined
  const savedDefaults: Array<Record<string, string | number | boolean | null>> = []
  // `P2-5` 发布账本替身要能被用例直接读回（不传初始值时也给一个稳定数组）
  options.publishRecords ??= []
  const calls: string[] = []
  /** `assets/probe` 收到的路径（断言入轨前确实探测过）。 */
  const probePaths: string[] = []
  /** `tasks/running` 的在飞生成（`F3` 测试替身）：测试可直接改 `startedAt` 推进时间。 */
  const runningGenerations: RunningGeneration[] = [...(options.running ?? [])]
  /** 被时间轴引用的素材 id（`A-2` 测试替身）：不带 force 删这些会进 skipped。 */
  const referencedAssetIds = new Set<string>(options.referencedAssetIds ?? [])
  /** `workflows/run` 收到的入参（B4 单节点运行断言用）。 */
  const runPayloads: Array<{ workflowId: string; only?: readonly string[] }> = []
  const syncShotFieldPayloads: Array<{ workflowId: string }> = []
  /** `B-9`：`composeMedia` 收到的入参（测试断言用，含 B-3 参数化字段）。 */
  const composePayloads: Array<{ projectId: string; prompt: string; resourceIds?: readonly string[]; pose?: string; lens?: string; styleNote?: string; cropScene?: unknown }> = []
  /** `B-10`：`extractPrompt` 收到的入参（测试断言用）。 */
  const extractInputs: Array<{ path?: string; url?: string; instructions?: string; provider?: string; model?: string; skillId?: string; skillIds?: readonly string[]; reaVideo?: boolean }> = []
  /** `B-15`：`planStoryboard` 收到的入参（测试断言用）。 */
  const storyboardPayloads: Array<{ projectId: string; script: string; shots?: number }> = []
  /** `B-4`：`generateMedia` 收到的入参（含续写意图与集归属，测试断言用）。 */
  const generatePayloads: Array<{
    mediaMode: 'image' | 'video'
    prompt: string
    projectId?: string
    continuation?: boolean
    episodeId?: string
    segmentId?: string
    shotId?: string
    model?: string
    size?: string
    /** `L1`：生视频分辨率档位。 */
    resolution?: string
    /** `P1-4` 补全：引用解析出来的参考图（按序，首图=底图）。 */
    images?: readonly string[]
  }> = []
  /** `P1-6`：`transcribeMedia` 收到的入参（测试断言用）。 */
  const transcribePayloads: Array<{
    path: string; language?: string; model?: string; prompt?: string
    textClean?: { punctuation?: boolean; sentenceSplit?: boolean; mixedSpacing?: boolean; toSimplified?: boolean }
  }> = []
  /** `entities/extract` 收到的入参（角色提取提示词测试断言用）。 */
  const entityExtractInputs: Array<{ category: string; provider: string; model: string; instructions?: string; skillId?: string }> = []
  /** `B-6`：`modelsCatalog` 返回的卡片（测试替身，固定两份）。 */
  const modelCards: Array<{ id: string; name: string }> = [
    { id: 'm1', name: 'Model One' },
    { id: 'm2', name: 'Model Two' },
  ]
  /** `B-5`：`renderRatioSlices` 收到的入参（测试断言用）。 */
  const ratioPayloads: Array<{ timelineId: string; ratios: readonly string[] }> = []
  /** `P2-3`：`reviewExport` 收到的 timelineId（审片包断言用）。 */
  const reviewRequests: string[] = []
  /** `P2-3` L1：`importReviewNotes` 收到的载荷（路径 / base64 分支断言用）。 */
  const reviewImportRequests: Array<{ timelineId: string; path?: string; base64?: string }> = []
  /** `P2-3` L1：`reviewUpload` 收到的载荷（renderId / baseUrl 断言用）。 */
  const reviewUploadRequests: Array<{ timelineId: string; renderId?: string; baseUrl?: string }> = []
  /** `P2-3` L1：`saveReviewNotes` 收到的整份写回（标记已处理断言用）。 */
  const reviewSaveRequests: Array<{ timelineId: string; notes: readonly ReviewNote[] }> = []
  /** 每次 `renderTimeline` 的入参（批量导出断言用）。 */
  const renderRequests: Array<{ timelineId: string; options?: Parameters<typeof api.renderTimeline>[2] }> = []
  /** `F-64`：`preflightTimeline` 收到的入参（断言「导出前检查」确实带了 qc）。 */
  const preflightRequests: Array<{ timelineId: string; qc?: boolean }> = []
  /** `B-18`：`composePipeline`/`runPipeline` 收到的入参（测试断言用）。 */
  const pipelinePayloads: Array<{ projectId: string; script: string; resourceIds?: readonly string[] }> = []
  /** `B-10`：提示词库（内存态，`savePrompt`/`removePrompt` 会改它）。 */
  const prompts: PromptRecord[] = [...(options.prompts ?? [])]
  let promptSequence = prompts.length
  /** `A-5` 补充：`generatePrompt` 收到的入参（测试断言用）。 */
  const promptGenerateInputs: Array<{ subject: string; kind?: string; note?: string; provider?: string; model?: string }> = []
  /** 逐秒提示词生成收到的入参（测试断言模型选择用）。 */
  const framePromptInputs: Array<{ provider?: string; model?: string; durationSec: number }> = []
  /** `B-16`：导出历史（内存态，`recordExport`/`updateExport` 会改它）。 */
  const exportRecords: ExportRecord[] = [...(options.exports ?? [])]
  let exportSequence = exportRecords.length
  /** `A48`：导出预设内存态（内置 + 自定义，与宿主 presets/list 同口径）。 */
  const exportPresets: Array<ExportPresetRecord & { custom: boolean }> = [
    ...EXPORT_PRESETS.map(preset => ({ ...preset, createdAt: '', custom: false })),
    ...(options.exportPresets ?? []).map(preset => ({ ...preset, custom: true })),
  ]
  let exportPresetSequence = options.exportPresets?.length ?? 0
  let duplicateSequence = 0
  let counter = 0
  const api: WorkbenchApi = {
  // `A152`：批量登记 / 批量导入（测试替身）
  attachAssets: async input => {
    calls.push('assets/attach-many')
    const created: AssetRecord[] = []
    for (const item of input.items) {
      if (item.kind !== 'image' && item.kind !== 'video' && item.kind !== 'audio') continue
      if (assets.some(asset => asset.projectId === input.projectId && asset.path === item.path)) continue
      counter += 1
      const asset: AssetRecord = {
        schemaVersion: 1, id: `ast-${counter}`, projectId: input.projectId, kind: item.kind,
        path: item.path, bytes: item.bytes ?? 0, createdAt: `2026-10-14T02:00:0${counter}.000Z`,
      }
      assets.push(asset)
      created.push(asset)
    }
    return { created: created.length, assets: created }
  },
  importMedia: async input => ({ imported: input.paths.length, assets: [], skipped: [] }),
  // `P1-6`：语音转写（测试替身）。默认回两段带时间码的字幕；测试可覆写本方法模拟
  // 「只回全文没有分段」或「端点 502」。
  transcribeMedia: async input => {
    transcribePayloads.push({
      path: input.path,
      ...input.textClean === undefined ? {} : { textClean: input.textClean },
    })
    return {
      text: '转写第一句 转写第二句',
      cues: [
        { index: 1, startMs: 0, endMs: 1000, text: '转写第一句' },
        { index: 2, startMs: 1000, endMs: 2500, text: '转写第二句' },
      ],
      srt: '1\n00:00:00,000 --> 00:00:01,000\n转写第一句\n',
      model: 'whisper-1',
      path: input.path,
    }
  },
  // `A149`：工作台内生成（测试替身）。图片立即"登记"一张素材；视频返回 pending + taskId。
  generateMedia: async input => {
    generatePayloads.push({
      mediaMode: input.mediaMode, prompt: input.prompt,
      ...input.projectId === undefined ? {} : { projectId: input.projectId },
      ...input.continuation === true ? { continuation: true } : {},
      ...input.episodeId === undefined ? {} : { episodeId: input.episodeId },
      ...input.segmentId === undefined ? {} : { segmentId: input.segmentId },
      ...input.shotId === undefined ? {} : { shotId: input.shotId },
      ...input.model === undefined ? {} : { model: input.model },
      ...input.size === undefined ? {} : { size: input.size },
      ...input.resolution === undefined ? {} : { resolution: input.resolution },
      ...input.images === undefined ? {} : { images: input.images },
      ...input.promptSkill === undefined ? {} : { promptSkill: input.promptSkill },
    })
    if (input.mediaMode === 'video') {
      // 任务 id 必须唯一：固定 id 会让同时排两条视频的任务列表出现重复 key（React 会报
      // 「two children with the same key」，把真正的告警淹掉）。取当前已有条数自增。
      const task = {
        schemaVersion: 4, id: `tsk-generate-video-${tasks.length + 1}`, kind: 'video', status: 'running',
        prompt: input.prompt, projectId: input.projectId,
        createdAt: '2026-10-21T00:00:00.000Z', updatedAt: '2026-10-21T00:00:00.000Z',
      }
      tasks.push(task as never)
      // `P2-1`：真实宿主现在会回报实际服务商；替身默认带上，用例可覆写本方法模拟「没有回执」
      return {
        mediaMode: 'video', pending: true, taskId: task.id,
        provider: 'threevideo', ...input.model === undefined ? {} : { model: input.model },
      }
    }
    const asset = {
      // 同理：素材 id 唯一，否则连出两张图时列表里会出现重复 key
      schemaVersion: 4, id: `ast-generated-${assets.length + 1}`, projectId: input.projectId ?? 'prj-1', kind: 'image',
      path: '/tmp/outputs/generated.png', bytes: 2048, prompt: input.prompt,
      createdAt: '2026-10-21T00:00:00.000Z',
    }
    assets.push(asset as never)
    return {
      mediaMode: 'image', path: asset.path, bytes: 2048, asset: asset as never,
      provider: 'threevideo', model: input.model ?? 'wan2.5-t2i',
    }
  },
  // `B-9`：融合生图（测试替身）。记录入参并"登记"一张合成素材。
  composeMedia: async input => {
    calls.push('media/compose')
    composePayloads.push(input)
    const asset = {
      schemaVersion: 4, id: `ast-composed-${assets.length + 1}`, projectId: input.projectId, kind: 'image',
      path: '/tmp/outputs/composed.png', bytes: 3072, prompt: input.prompt,
      createdAt: '2026-10-22T00:00:00.000Z',
    }
    assets.push(asset as never)
    return { mediaMode: 'image', path: asset.path, bytes: 3072, asset: asset as never }
  },
  // `B-10`：从图片提取结构化提示词（测试替身，返回固定四字段）。
  extractPrompt: async input => {
    calls.push('prompts/extract')
    extractInputs.push(input)
    return { style: 'cinematic', subject: 'a courier in the rain', material: 'neon reflections', details: 'shallow depth of field' }
  },
  // `A-5` 补充：给单个主体写提示词（测试替身）。记录入参，回一段带主体名的固定文本。
  generatePrompt: async input => {
    calls.push('prompts/generate')
    promptGenerateInputs.push(input)
    return { text: `${input.subject}：黑发、旧夹克，站在雨里，冷色霓虹光，电影感浅景深` }
  },
  // 逐秒帧替身：按 durationSec 回填固定帧，不生成图片、不产生随机结果。
  generateFramePrompts: async input => {
    calls.push('storyboard/frame-prompts')
    framePromptInputs.push({
      durationSec: input.durationSec,
      ...input.provider === undefined ? {} : { provider: input.provider },
      ...input.model === undefined ? {} : { model: input.model },
    })
    return {
      frames: Array.from({ length: input.durationSec }, (_, index) => ({
        second: index + 1, framePrompt: `${input.imagePrompt}（第 ${index + 1} 秒）`,
      })),
      finalPrompt: input.imagePrompt,
      source: 'llm' as const,
      warnings: [],
    }
  },
  // 快速创建：按导演技能改写提示词（测试替身）。返回带标记的改写文本，
  // 让测试能确认生成请求拿到的是改写结果而不是原始输入。
  rewriteMediaPrompt: async input => {
    calls.push('media/rewrite-prompt')
    return { text: `${input.prompt}（已按技能改写）` }
  },
  listPrompts: async filter => {
    calls.push('prompts/list')
    return prompts
      .filter(record => filter?.episodeId === undefined || record.episodeId === filter.episodeId)
      .filter(record => filter?.projectId === undefined || record.projectId === filter.projectId)
  },
  savePrompt: async input => {
    calls.push('prompts/save')
    const existing = input.id === undefined ? undefined : prompts.find(record => record.id === input.id)
    if (existing !== undefined) {
      const updated: PromptRecord = {
        ...existing, name: input.name, text: input.text,
        ...input.category === undefined ? {} : { category: input.category },
        ...input.source === undefined ? {} : { source: input.source },
        ...input.tags === undefined ? {} : { tags: input.tags },
        ...(input.projectId ?? existing.projectId) === undefined
          ? {} : { projectId: input.projectId ?? existing.projectId },
        ...(input.episodeId ?? existing.episodeId) === undefined
          ? {} : { episodeId: input.episodeId ?? existing.episodeId },
      }
      prompts[prompts.indexOf(existing)] = updated
      return updated
    }
    promptSequence += 1
    const record: PromptRecord = {
      id: `prm-${promptSequence}`, name: input.name, text: input.text,
      ...input.category === undefined ? {} : { category: input.category },
      ...input.source === undefined ? {} : { source: input.source },
      ...input.tags === undefined ? {} : { tags: input.tags },
      ...input.projectId === undefined ? {} : { projectId: input.projectId },
      ...input.episodeId === undefined ? {} : { episodeId: input.episodeId },
      createdAt: '2026-10-22T00:00:00.000Z',
    }
    prompts.unshift(record)
    return record
  },
  removePrompt: async id => {
    calls.push('prompts/remove')
    const index = prompts.findIndex(record => record.id === id)
    if (index < 0) return false
    prompts.splice(index, 1)
    return true
  },
  // `B-15`：剧本 → 分镜表（测试替身）。记录入参，返回固定的两镜拆解。
  planStoryboard: async input => {
    calls.push('storyboard/plan')
    storyboardPayloads.push(input)
    return {
      shots: [
        withGeneratedFinalPrompt({
          index: 1, shot: '镜头一：晨光落在杯口', characters: [],
          shotSize: '近景', lighting: '晨光', camera: '固定机位',
          imagePrompt: '晨光落在杯口；电影感构图，主体清晰，光影统一',
          videoPrompt: '晨光落在杯口；镜头运动克制，画面连贯，时长约 5 秒',
        }),
        withGeneratedFinalPrompt({
          index: 2, shot: '镜头二：热气缓慢升腾', characters: [],
          shotSize: '特写', lighting: '柔光', camera: '缓慢推近',
          imagePrompt: '热气缓慢升腾；电影感构图，主体清晰，光影统一',
          videoPrompt: '热气缓慢升腾；镜头运动克制，画面连贯，时长约 5 秒',
        }),
      ],
      referencedResourceIds: [],
    }
  },
  // 单镜重拆（测试替身）：只改命中那一镜的两段提示词，其余原样返回。
  replanStoryboard: async input => {
    calls.push('storyboard/replan')
    return {
      shots: input.shots.map(candidate => candidate.index === input.index
        ? { ...candidate, imagePrompt: `重拆画面 ${candidate.index}`, videoPrompt: `重拆运镜 ${candidate.index}` }
        : candidate),
    }
  },
  // `B-16`：导出历史（测试替身）。list 按项目过滤；record 追加 queued；
  // update 原地改状态/产物/原因/耗时；未知 id 如实抛错（与宿主一致）。
  listExports: async input => {
    calls.push('exports/list')
    return input?.projectId === undefined
      ? [...exportRecords]
      : exportRecords.filter(record => record.projectId === input.projectId)
  },
  recordExport: async input => {
    calls.push('exports/record')
    exportSequence += 1
    const stamp = '2026-10-23T00:00:00.000Z'
    const record: ExportRecord = {
      id: `exp-${exportSequence}`, projectId: input.projectId, timelineId: input.timelineId,
      status: 'queued', startedAt: stamp, updatedAt: stamp,
    }
    exportRecords.unshift(record)
    return record
  },
  updateExport: async input => {
    calls.push('exports/update')
    const index = exportRecords.findIndex(record => record.id === input.id)
    if (index < 0) throw new Error(`unknown export: ${input.id}`)
    const current = exportRecords[index]!
    const updated: ExportRecord = {
      ...current,
      ...input.status === undefined ? {} : { status: input.status },
      ...input.outputPath === undefined ? {} : { outputPath: input.outputPath },
      ...input.bytes === undefined ? {} : { bytes: input.bytes },
      ...input.error === undefined ? {} : { error: input.error },
      ...input.elapsedSeconds === undefined ? {} : { elapsedSeconds: input.elapsedSeconds },
      updatedAt: '2026-10-23T00:01:00.000Z',
    }
    exportRecords[index] = updated
    return updated
  },
  // 导出历史里「在文件夹中显示」：记一条调用并按记录回路径；
  // `revealResult` 有值就照它返回（用来演打不开文件管理器的情形）。
  revealExport: async id => {
    calls.push('exports/reveal')
    const record = exportRecords.find(entry => entry.id === id)
    if (record?.outputPath === undefined) return { ok: false, path: '', reason: '这条导出还没有产物文件' }
    return options.revealResult ?? { ok: true, path: record.outputPath }
  },
    health: async () => {
      calls.push('health')
      if (options.failHealth !== undefined) throw new Error(options.failHealth)
      const { options: healthOptions, ...rest } = HEALTH
      return {
        ...rest,
        ...options.omitHealthOptions === true ? {} : { options: healthOptions },
        ...options.defaults === undefined ? {} : { defaults: options.defaults },
        ...options.defaultsSources === undefined ? {} : { defaultsSources: options.defaultsSources },
      }
    },
    // `L1` 版本检查：默认「已是最新」；需要「有新版本」的用例传 `update`。
    checkUpdate: async force => {
      calls.push(force ? 'update/check:force' : 'update/check')
      const answer = options.update ?? {
        package: 'dsh-image-video' as const, installed: HEALTH.version, latest: HEALTH.version, newer: false, checkedAt: HEALTH.at,
      }
      if (answer instanceof Error) throw answer
      return answer
    },
    // auth/*：默认是「未登录、凭证缝可用、一个服务商」。连接弹层的用例按需覆盖。
    authHealth: async () => ({
      ready: true, credentials: true, signedIn: options.signedIn === true, hasKey: options.signedIn === true, provider: 'threevideo',
      providers: [{ id: 'threevideo', label: 'Threevideo', settable: true, testable: true }],
    }),
    authLogin: async input => ({
      success: true, email: input.email, username: 'tester', balance: 12,
      hasKey: true, keyLast4: 'abcd', credentialsWritten: true,
    }),
    authLogout: async () => ({ success: true }),
    authProfile: async () => ({
      signedIn: true, email: 'tester@example.com', username: 'tester', balance: 12, hasKey: true, keyLast4: 'abcd',
    }),
    authSetKey: async input => ({
      success: true, provider: input.provider ?? 'threevideo', keyLast4: 'wxyz', configured: true,
    }),
    authTestKey: async () => ({ valid: true, testable: true }),
    authKeyState: async provider => ({ provider: provider ?? 'threevideo', configured: false }),
    authSetEndpoint: async input => ({ provider: input.provider, baseUrl: input.baseUrl }),
    authReset: async input => ({ success: true, provider: input?.provider ?? 'threevideo', configured: false }),
    authInviteLink: async () => ({ url: 'https://example.com/register' }),
    listProjects: async () => { calls.push('projects/list'); return [...projects] },
    // `P2-3 L2-D`：云同步替身（默认空远端；需要具体形状时用 api 覆写的用例自己包一层）。
    listCloudProjects: async () => { calls.push('projects/cloud-list'); return options.cloudProjects ?? [] },
    createCloudProject: async input => {
      calls.push('projects/cloud-create')
      return { id: 'pj_fake', clientKey: input.clientKey, name: input.name, role: 'owner', latestRevision: 0 }
    },
    pullCloudProjectSync: async () => { calls.push('projects/cloud-pull'); return { modified: false } },
    pushCloudProjectSync: async input => {
      calls.push('projects/cloud-push')
      return { revision: input.baseRevision + 1 }
    },
    listCloudProjectRevisions: async () => { calls.push('projects/cloud-revisions'); return [] },
    addCloudProjectMember: async input => {
      calls.push('projects/cloud-members')
      return { projectId: input.projectId, userId: 2, email: input.email, role: input.role }
    },
    // `P2-4 L3-A`：云端成片（默认"云端空、上传直接成功"；具体形状由用例覆写）。
    listCloudProjectMedia: async () => {
      calls.push('projects/cloud-media-list')
      return { media: [], webUrl: options.cloudMediaWebUrl ?? 'https://www.example.test/projects/pj_fake' }
    },
    uploadCloudProjectMedia: async input => {
      calls.push('projects/cloud-media-upload')
      if (options.uploadCloudMediaError !== undefined) throw new Error(options.uploadCloudMediaError)
      if (options.uploadCloudMedia !== undefined) return options.uploadCloudMedia(input)
      return {
        id: 'md_fake', kind: 'video', fileName: input.path.split(/[\\/]/).pop() ?? 'fake.mp4',
        bytes: 1024, durationMs: 0, width: 0, height: 0, revision: input.revision ?? 0,
        accountName: 'fake', createdAt: '2026-12-11T00:00:00.000Z',
      }
    },
    deleteCloudProjectMedia: async () => { calls.push('projects/cloud-media-delete'); return true },
    // `P2-3 L2-E`：本地快照与基线（默认"没有基线、空快照"，具体形状由用例覆写）。
    buildCloudProjectSnapshot: async () => {
      calls.push('projects/cloud-local')
      return {
        syncJson: '{"assets":[],"resources":[],"timelines":[],"workflows":[],"tasks":[]}',
        contentHash: 'hash-fake',
        summary: { projectName: '假项目', assets: 0, timelines: 0, workflows: 0, totalDurationMs: 0, missing: 0, pluginVersion: '0.0.0' },
        assets: 0,
        missing: [],
      }
    },
    readCloudProjectBase: async () => { calls.push('projects/cloud-base-read'); return null },
    saveCloudProjectBase: async () => { calls.push('projects/cloud-base-save'); return true },
    duplicateProject: async input => {
      calls.push('projects/duplicate')
      counter += 1
      const project: ProjectRecord = {
        schemaVersion: 1, id: `prj-copy-${counter}`, name: input.name ?? '副本',
        createdAt: '2026-10-14T00:00:09.000Z', updatedAt: '2026-10-14T00:00:09.000Z',
      }
      projects.push(project)
      return project
    },
    createProject: async (name) => {
      calls.push('projects/create')
      counter += 1
      const project: ProjectRecord = {
        schemaVersion: 1, id: `prj-${counter}`, name,
        createdAt: `2026-10-14T00:00:0${counter}.000Z`, updatedAt: `2026-10-14T00:00:0${counter}.000Z`,
      }
      projects.push(project)
      return project
    },
    removeProject: async (id) => {
      calls.push('projects/remove')
      const index = projects.findIndex(project => project.id === id)
      if (index < 0) return false
      projects.splice(index, 1)
      return true
    },
    listAssets: async projectId => {
      calls.push('assets/list')
      // 素材库全局：缺省参数返回全部（与宿主一致）
      return projectId === undefined ? assets : assets.filter(asset => asset.projectId === projectId)
    },
    attachAsset: async input => {
      calls.push('assets/attach')
      const existing = assets.find(asset => asset.projectId === input.projectId && asset.path === input.path)
      if (existing !== undefined) return { asset: existing, created: false }
      counter += 1
      const asset: AssetRecord = {
        schemaVersion: 1, id: `ast-${counter}`, projectId: input.projectId, kind: input.kind,
        path: input.path, bytes: input.bytes ?? 0, createdAt: `2026-10-14T01:00:0${counter}.000Z`,
      }
      assets.push(asset)
      return { asset, created: true }
    },
    removeAsset: async (id) => {
      calls.push('assets/remove')
      const index = assets.findIndex(asset => asset.id === id)
      if (index < 0) return false
      assets.splice(index, 1)
      return true
    },
    // `A-2`：批量删除（测试替身）。不存在的 id 进 skipped；force 才能删被引用的。
    removeAssets: async input => {
      calls.push('assets/remove-many')
      let removed = 0
      const skipped: Array<{ id: string; reason: string }> = []
      for (const id of input.ids.slice(0, 200)) {
        const index = assets.findIndex(asset => asset.id === id)
        if (index < 0) { skipped.push({ id, reason: '不存在' }); continue }
        const referenced = referencedAssetIds.size > 0 && referencedAssetIds.has(id)
        if (referenced && input.force !== true) {
          skipped.push({ id, reason: '素材被时间轴引用，需 force' })
          continue
        }
        assets.splice(index, 1)
        removed += 1
      }
      return { removed, skipped }
    },
    renameProject: async (id, name) => {
      calls.push('projects/rename')
      const index = projects.findIndex(project => project.id === id)
      const updated = { ...projects[index]!, name }
      projects[index] = updated
      return updated
    },
    listResources: async (projectId, kind) => {
      calls.push('resources/list')
      return resources.filter(resource => resource.projectId === projectId && (kind === undefined || resource.kind === kind))
    },
    createResource: async input => {
      calls.push('resources/create')
      counter += 1
      const resource: ResourceRecord = {
        schemaVersion: 1, id: `res-${counter}`, projectId: input.projectId, kind: input.kind, name: input.name,
        createdAt: '2026-10-14T02:00:00.000Z', updatedAt: '2026-10-14T02:00:00.000Z',
        scope: 'project',
        ...input.note === undefined ? {} : { note: input.note },
        ...input.folder === undefined || input.folder === '' ? {} : { folder: input.folder },
        ...input.assetPath === undefined ? {} : { assetPath: input.assetPath },
        ...input.assetPaths === undefined || input.assetPaths.length === 0 ? {} : { assetPaths: [...input.assetPaths] },
        ...input.roleCard === undefined ? {} : { roleCard: input.roleCard },
        ...input.keyframes === undefined || input.keyframes.length === 0 ? {} : { keyframes: [...input.keyframes] },
      }
      resources.push(resource)
      return resource
    },
    // `A153`/`A-3`：改资源（测试替身）。按宿主口径合并：
    // `assetPaths` 传数组=整组替换、`null`=清除；`assetPath: null` 清旧单图；不传=保留。
    updateResource: async input => {
      calls.push('resources/update')
      const index = resources.findIndex(resource => resource.id === input.id)
      if (index < 0) throw new Error(`unknown resource: ${input.id}`)
      const current = resources[index]!
      const mutable: Record<string, unknown> = { ...current }
      if (input.name !== undefined) mutable.name = input.name
      if (input.note !== undefined) mutable.note = input.note
      if (input.folder !== undefined) {
        if (input.folder === null) delete mutable.folder
        else mutable.folder = input.folder
      }
      if (input.assetPath !== undefined) {
        if (input.assetPath === null) delete mutable.assetPath
        else mutable.assetPath = input.assetPath
      }
      if (input.assetPaths !== undefined) {
        if (input.assetPaths === null) delete mutable.assetPaths
        else mutable.assetPaths = [...input.assetPaths]
      }
      if (input.roleCard !== undefined) {
        if (input.roleCard === null) delete mutable.roleCard
        else mutable.roleCard = input.roleCard
      }
      if (input.keyframes !== undefined) {
        if (input.keyframes === null) delete mutable.keyframes
        else mutable.keyframes = [...input.keyframes]
      }
      const updated = mutable as unknown as ResourceRecord
      resources[index] = updated
      return updated
    },
    removeResource: async (id) => {
      calls.push('resources/remove')
      const index = resources.findIndex(resource => resource.id === id)
      if (index < 0) return false
      resources.splice(index, 1)
      return true
    },
    listTasks: async () => { calls.push('tasks/list'); return [...tasks] },
    getTask: async id => tasks.find(task => task.id === id),
    listBackgroundJobs: async () => [],
    getBackgroundJob: async () => undefined,
    cancelBackgroundJob: async () => false,
    retryBackgroundJob: async () => undefined,
    listEpisodes: async projectId => episodeRecords.filter(episode => episode.projectId === projectId),
    createEpisode: async (projectId, input) => {
      const no = episodeRecords.filter(episode => episode.projectId === projectId).length + 1
      const created: EpisodeRecord = {
        schemaVersion: 1, id: `ep-${episodeRecords.length + 1}`, projectId, no,
        title: (input?.title as string | undefined) ?? `Episode ${no}`,
        ...input?.card === undefined ? {} : { card: input.card as EpisodeRecord['card'] },
        script: { text: '', updatedAt: '2026-11-09T00:00:00.000Z' },
        segments: [], storyboards: [], resourceRefs: [], assetRefs: [],
        createdAt: '2026-11-09T00:00:00.000Z', updatedAt: '2026-11-09T00:00:00.000Z',
      }
      episodeRecords.push(created)
      return created
    },
    getEpisode: async id => {
      const found = episodeRecords.find(episode => episode.id === id)
      if (found === undefined) throw new Error(`未知的集：${id}`)
      return found
    },
    rhythmCheck: async () => ({
      findings: [],
      checkedEpisodes: 0,
      skipped: [],
      limits: {
        episodeSecMin: 60, episodeSecMax: 180, shotsMin: 15, shotsMax: 30,
        shotSecMin: 2, shotSecMax: 5, openingHookSec: 3, maxFindingsPerEpisode: 12,
      },
    }),
    updateEpisode: async (id, patch) => {
      const index = episodeRecords.findIndex(episode => episode.id === id)
      if (index < 0) throw new Error(`未知的集：${id}`)
      const current = episodeRecords[index]!
      const text = typeof patch.script === 'object' && patch.script !== null
        ? String((patch.script as { text?: unknown }).text ?? '')
        : current.script.text
      const updated: EpisodeRecord = {
        ...current,
        ...typeof patch.no === 'number' ? { no: patch.no } : {},
        ...typeof patch.title === 'string' ? { title: patch.title } : {},
        ...patch.card === undefined ? {} : { card: patch.card as EpisodeRecord['card'] },
        script: { text, updatedAt: '2026-11-09T00:00:00.000Z' },
      }
      episodeRecords[index] = updated
      return updated
    },
    removeEpisode: async (id, force) => {
      const index = episodeRecords.findIndex(episode => episode.id === id)
      if (index < 0) return false
      if (!force && tasks.some(task => task.episodeId === id)) throw new Error('有 1 个关联任务')
      episodeRecords.splice(index, 1)
      return true
    },
    reorderEpisodes: async (projectId, order) => {
      const scoped = episodeRecords.filter(episode => episode.projectId === projectId)
      return order.map((id, index) => {
        const found = scoped.find(episode => episode.id === id)
        if (found === undefined) throw new Error(`未知的集：${id}`)
        const updated = { ...found, no: index + 1 }
        episodeRecords[episodeRecords.indexOf(found)] = updated
        return updated
      })
    },
    episodeResources: async (id, action, input) => {
      const episode = await api.getEpisode(id)
      const refs = [...episode.resourceRefs]
      if (action === 'list') return refs
      if (action === 'add' && input?.resourceId !== undefined) {
        const found = resources.find(resource => resource.id === input.resourceId)
        refs.push({
          resourceId: String(input.resourceId),
          category: (input.category as EpisodeRefCategory | undefined) ?? (found?.folder as EpisodeRefCategory | undefined) ?? 'ungrouped',
          order: refs.length + 1,
        })
      }
      if (action === 'remove') {
        const kept = refs.filter(ref => ref.resourceId !== input?.resourceId)
        episodeRecords[episodeRecords.indexOf(episode)] = { ...episode, resourceRefs: kept }
        return kept
      }
      if (action === 'move' && input?.category !== undefined) {
        for (let index = 0; index < refs.length; index += 1) {
          const current = refs[index]!
          if (current.resourceId === input.resourceId) {
            refs[index] = { ...current, category: input.category as EpisodeRefCategory }
          }
        }
      }
      episodeRecords[episodeRecords.indexOf(episode)] = { ...episode, resourceRefs: refs }
      return refs
    },
    episodeAssets: async (id, action, input) => {
      const episode = await api.getEpisode(id)
      const refs = [...episode.assetRefs]
      if (action === 'list') return refs
      if (action === 'add' && input?.assetId !== undefined) {
        refs.push({
          assetId: String(input.assetId),
          category: (input.category as EpisodeRefCategory | undefined) ?? 'ungrouped',
          order: refs.length + 1,
        })
      }
      if (action === 'remove') {
        const kept = refs.filter(ref => ref.assetId !== input?.assetId)
        episodeRecords[episodeRecords.indexOf(episode)] = { ...episode, assetRefs: kept }
        return kept
      }
      if (action === 'move' && input?.category !== undefined) {
        for (let index = 0; index < refs.length; index += 1) {
          const current = refs[index]!
          if (current.assetId === input.assetId) {
            refs[index] = { ...current, category: input.category as EpisodeRefCategory }
          }
        }
      }
      episodeRecords[episodeRecords.indexOf(episode)] = { ...episode, assetRefs: refs }
      return refs
    },
    listSegments: async episodeId => (await api.getEpisode(episodeId)).segments,
    createSegment: async (episodeId, input) => {
      const episode = await api.getEpisode(episodeId)
      const requestedIds = Array.isArray(input?.skillIds)
        ? input.skillIds.filter((id): id is string => typeof id === 'string' && id !== '')
        : undefined
      const legacySkill = typeof input?.skillId === 'string' && input.skillId !== '' ? input.skillId : undefined
      const skillId = requestedIds === undefined ? legacySkill : requestedIds[0]
      const segment: SegmentRecord = {
        schemaVersion: 1, id: `seg-${episode.segments.length + 1}`, episodeId,
        order: episode.segments.length + 1,
        durationSec: Number(input?.durationSec ?? 5),
        promptText: String(input?.promptText ?? ''),
        ...typeof input?.imageModel === 'string' && input.imageModel !== '' ? { imageModel: input.imageModel } : {},
        ...typeof input?.videoModel === 'string' && input.videoModel !== '' ? { videoModel: input.videoModel } : {},
        ...skillId === undefined ? {} : { skillId },
        ...requestedIds === undefined || requestedIds.length === 0 ? {} : { skillIds: requestedIds },
        refs: [],
      }
      episodeRecords[episodeRecords.indexOf(episode)] = { ...episode, segments: [...episode.segments, segment] }
      return segment
    },
    updateSegment: async (id, patch) => {
      for (const [index, episode] of episodeRecords.entries()) {
        const segment = episode.segments.find(candidate => candidate.id === id)
        if (segment === undefined) continue
        const requestedIds = Array.isArray(patch.skillIds)
          ? patch.skillIds.filter((value): value is string => typeof value === 'string' && value !== '')
          : undefined
        const stackField = requestedIds === undefined
          ? {}
          : requestedIds.length === 0
            ? { skillId: undefined, skillIds: undefined }
            : { skillId: requestedIds[0], skillIds: requestedIds }
        const legacySkill = requestedIds !== undefined
          ? {}
          : typeof patch.skillId === 'string' ? { skillId: patch.skillId === '' ? undefined : patch.skillId } : {}
        const updated: SegmentRecord = {
          ...segment,
          ...typeof patch.promptText === 'string' ? { promptText: patch.promptText } : {},
          ...typeof patch.durationSec === 'number' ? { durationSec: patch.durationSec } : {},
          ...typeof patch.imageModel === 'string' ? { imageModel: patch.imageModel === '' ? undefined : patch.imageModel } : {},
          ...typeof patch.videoModel === 'string' ? { videoModel: patch.videoModel === '' ? undefined : patch.videoModel } : {},
          ...typeof patch.videoResolution === 'string' ? { videoResolution: patch.videoResolution === '' ? undefined : patch.videoResolution } : {},
          ...legacySkill,
          ...stackField,
          ...patch.sceneHeading === undefined ? {} : { sceneHeading: patch.sceneHeading as SegmentRecord['sceneHeading'] },
          ...patch.charactersPresent === undefined ? {} : { charactersPresent: patch.charactersPresent as SegmentRecord['charactersPresent'] },
          ...patch.refs === undefined ? {} : { refs: patch.refs },
        }
        episodeRecords[index] = {
          ...episode,
          segments: episode.segments.map(candidate => (candidate.id === id ? updated : candidate)),
        }
        return updated
      }
      throw new Error(`未知的分段：${id}`)
    },
    removeSegment: async id => {
      for (const [index, episode] of episodeRecords.entries()) {
        const segment = episode.segments.find(candidate => candidate.id === id)
        if (segment === undefined) continue
        episodeRecords[index] = {
          ...episode,
          segments: episode.segments.filter(candidate => candidate.id !== id),
          storyboards: episode.storyboards.filter(candidate => candidate.segmentId !== id),
        }
        return segment
      }
      throw new Error(`未知的分段：${id}`)
    },
    // 文本模型目录恒有一条：让剧本模块的「模型」下拉在测试里可选，不依赖宿主 llm。
    listTextModels: async () => ({
      models: [{ provider: 'fake', providerName: 'Fake', id: 'fake-text', name: 'Fake text' }],
      failures: [],
    }),
    // 音色状态夹具：默认未配置凭证；给了 voiceStatus 就用调用方的（可用性/克隆音色测试用）。
    voiceStatus: async () => (typeof options.voiceStatus === 'function' ? await options.voiceStatus() : options.voiceStatus) ?? {
      available: false,
      provider: 'threevideo',
      reason: '语音服务未配置 API Key：音色卡与配音计划可用，合成暂不可用',
      voices: [
        { id: 'v-male', name: '低沉男声', gender: 'male' as const, languages: ['zh'] },
        { id: 'v-female', name: '清亮女声', gender: 'female' as const, languages: ['zh'] },
      ],
      defaultVoice: 'v-male',
    },
    voiceSynthesize: options.voiceSynthesize ?? (async () => { throw new Error('语音服务未配置 API Key') }),
    voiceClone: options.voiceClone ?? (async () => { throw new Error('语音服务未配置 API Key') }),
    // 拆段夹具：按空行切分剧本，逐段建记录（真实拆段由宿主调模型完成）。
    splitEpisode: async input => {
      const source = (input.script ?? '').split(/\n{2,}/).map(part => part.trim()).filter(part => part !== '')
      // 指定段数时与规则模式同口径：多截少复用，测试替身才能验到 UI 传参。
      const wanted = input.segments
      const chunks = wanted === undefined || source.length === 0
        ? source
        : Array.from({ length: wanted }, (_, index) => source[index % source.length]!)
      const created: SegmentRecord[] = []
      for (const chunk of chunks) {
        const segment = await api.createSegment(input.episodeId, {
          promptText: chunk,
          imageModel: input.imageModel ?? '',
          videoModel: input.videoModel ?? '',
          skillId: input.skillId ?? '',
        })
        created.push(segment)
        // 与宿主一致：集生成段顺带出分镜，测试里也要能看到六字段与最终提示词。
        const planned = planStoryboard({ script: chunk })
        const durations = distributeDurationToShots(segment.durationSec, planned.shots.length)
        const shots: ShotRecord[] = planned.shots.map((shot, index) => withGeneratedFinalPrompt({
          id: `shot-fake-${segment.id}-${index}`,
          order: index + 1,
          durationSec: durations[index]!,
          imagePrompt: shot.imagePrompt,
          videoPrompt: shot.videoPrompt,
          refs: [],
          ...shot.shotSize === undefined ? {} : { shotSize: shot.shotSize },
          ...shot.lighting === undefined ? {} : { lighting: shot.lighting },
          ...shot.camera === undefined ? {} : { camera: shot.camera },
        }))
        await api.saveStoryboard({
          episodeId: input.episodeId, segmentId: segment.id,
          ...input.skillId === undefined || input.skillId === '' ? {} : { skillId: input.skillId },
          shots,
        })
      }
      return { episode: await api.getEpisode(input.episodeId), created }
    },
    // 资产富化夹具：真实提取 / 建资源 / 补引用由宿主完成，这里只满足契约。
    enrichEpisodeAssets: async () => ({ resources: [], prompts: 0, linkedShots: 0, warnings: [] }),
    // 建议集数夹具（F2）：按固定三级数量回，真实估算由宿主调模型完成。
    suggestEpisodeCounts: async () => ({ episodes: 5, segments: 4, shots: 6 }),
    // 步一分集表夹具：按请求集数出几行标题 + 梗概（真实切分由宿主完成）。
    outlineEpisodes: async input => {
      const count = Math.max(1, Math.min(12, Math.round(input.episodes ?? 3)))
      return {
        episodes: Array.from({ length: count }, (_, index) => ({
          title: `第${index + 1}集要点`,
          card: { logline: `第${index + 1}集一句话梗概` },
        })),
        warnings: [],
        source: 'model' as const,
      }
    },
    // 剧本结构夹具：按请求的三级数量建集 / 段 / 镜（真实生成由宿主调模型完成）。
    generateEpisodes: async input => {
      const episodeCount = Math.max(1, Math.min(12, Math.round(input.episodes ?? 1)))
      const segmentCount = Math.max(1, Math.min(20, Math.round(input.segments ?? 3)))
      const shotCount = Math.max(1, Math.min(20, Math.round(input.shots ?? 4)))
      const created: EpisodeRecord[] = []
      let targetId = input.episodeId
      for (let episodeIndex = 0; episodeIndex < episodeCount; episodeIndex += 1) {
        const episode = targetId === undefined || targetId === ''
          ? await api.createEpisode(input.projectId, {})
          : await api.updateEpisode(targetId, {})
        targetId = undefined
        if ((input.script ?? '').trim() !== '') await api.updateEpisode(episode.id, { script: { text: input.script } })
        for (let segmentIndex = 0; segmentIndex < segmentCount; segmentIndex += 1) {
          const segment = await api.createSegment(episode.id, {
            promptText: `第${episodeIndex}集 第${segmentIndex + 1}段`,
            imageModel: input.imageModel ?? '',
            videoModel: input.videoModel ?? '',
            skillId: input.skillId ?? '',
          })
          await api.saveStoryboard({
            episodeId: episode.id,
            segmentId: segment.id,
            shots: Array.from({ length: shotCount }, (_, shotIndex) => ({
              order: shotIndex + 1,
              durationSec: input.shotDurationSec ?? 6,
              imagePrompt: `镜头 ${shotIndex + 1}`,
              videoPrompt: `镜头 ${shotIndex + 1}`,
              refs: [],
            })),
          })
        }
        created.push(await api.getEpisode(episode.id))
      }
      return { episodes: created }
    },
    // 批量生成夹具：真实模型调用在宿主；这里给空任务结构，供界面测试渲染。
    startGenerationJob: async input => ({
      id: `fake-job-${input.projectId}`, projectId: input.projectId, scriptHash: 'fake', status: 'running' as const,
      slices: [], items: [],
    }),
    runGenerationJobStep: async () => ({ no: 1, status: 'succeeded' as const, attempts: 1 }),
    runGenerationWorkerJob: async input => ({ started: true, jobId: input.jobId }),
    getGenerationJob: async () => undefined,
    listGenerationJobs: async () => [],
    stopGenerationJob: async jobId => ({
      id: jobId, projectId: '', scriptHash: 'fake', status: 'cancelled' as const, slices: [], items: [],
    }),
    reviewGenerationJob: async () => [],
    // 剧本实体提取夹具：按分区回固定候选，真实提取由宿主调模型完成。
    extractEntities: async input => {
      calls.push('entities/extract')
      entityExtractInputs.push({
        category: input.category, provider: input.provider, model: input.model,
        ...input.instructions === undefined ? {} : { instructions: input.instructions },
        ...input.skillId === undefined ? {} : { skillId: input.skillId },
      })
      const names = input.category === 'role' ? ['林夏', '老周']
        : input.category === 'scene' ? ['雨夜街头']
          : input.category === 'costume' ? ['红色雨衣']
            : input.category === 'voice' ? ['林夏（音色）']
              : input.category === 'motion' ? ['推进镜头'] : ['红伞']
      return { items: names.map(name => ({ name, note: `${input.category} 说明` })) }
    },
    listStoryboards: async episodeId => (await api.getEpisode(episodeId)).storyboards,
    getStoryboard: async id => {
      for (const episode of episodeRecords) {
        const found = episode.storyboards.find(storyboard => storyboard.id === id)
        if (found !== undefined) return found
      }
      throw new Error(`未知的分镜：${id}`)
    },
    saveStoryboard: async input => {
      calls.push('storyboard/save')
      const episode = await api.getEpisode(
        episodeRecords.find(candidate => candidate.segments.some(segment => segment.id === input.segmentId))?.id ?? '',
      )
      // `.shots` 是宿主侧的 JSON 入参：替身按 `ShotRecord` 字段收窄，非法项直接丢弃。
      const shots: ShotRecord[] = Array.isArray(input.shots)
        ? input.shots.flatMap((item, index): ShotRecord[] => {
            if (typeof item !== 'object' || item === null) return []
            const entry = item as Record<string, unknown>
            const refs: SegmentRef[] = Array.isArray(entry.refs)
              ? entry.refs.flatMap((ref, position): SegmentRef[] => {
                  if (typeof ref !== 'object' || ref === null) return []
                  const value = ref as Record<string, unknown>
                  const kind: SegmentRef['kind'] | undefined = value.kind === 'resource' ? 'resource' : value.kind === 'asset' ? 'asset' : undefined
                  if (kind === undefined || typeof value.id !== 'string') return []
                  return [{ kind, id: value.id, order: typeof value.order === 'number' ? value.order : position + 1 }]
                })
              : []
            return [{
              id: typeof entry.id === 'string' ? entry.id : `shot-${index + 1}`,
              order: typeof entry.order === 'number' ? entry.order : index + 1,
              durationSec: typeof entry.durationSec === 'number' ? entry.durationSec : 5,
              imagePrompt: typeof entry.imagePrompt === 'string' ? entry.imagePrompt : '',
              videoPrompt: typeof entry.videoPrompt === 'string' ? entry.videoPrompt : '',
              ...typeof entry.imageModel === 'string' ? { imageModel: entry.imageModel } : {},
              ...typeof entry.videoModel === 'string' ? { videoModel: entry.videoModel } : {},
              refs,
              ...typeof entry.shotSize === 'string' ? { shotSize: entry.shotSize } : {},
              ...typeof entry.lighting === 'string' ? { lighting: entry.lighting } : {},
              ...typeof entry.dialogue === 'string' ? { dialogue: entry.dialogue } : {},
              ...typeof entry.sound === 'string' ? { sound: entry.sound } : {},
              ...typeof entry.camera === 'string' ? { camera: entry.camera } : {},
              ...typeof entry.blocking === 'string' ? { blocking: entry.blocking } : {},
              ...typeof entry.finalPrompt === 'string' ? { finalPrompt: entry.finalPrompt } : {},
              // 逐秒帧按真实宿主口径收窄，别在替身里静默丢掉（否则界面用例看不到效果）。
              ...(() => {
                const frames = Array.isArray(entry.frames)
                  ? normalizeShotFrames(entry.frames, typeof entry.durationSec === 'number' ? entry.durationSec : 5)
                  : []
                return frames.length === 0 ? {} : { frames }
              })(),
              ...entry.framesSource === 'llm' || entry.framesSource === 'rule' || entry.framesSource === 'manual'
                ? { framesSource: entry.framesSource } : {},
              ...typeof entry.promptMicroEdit === 'string' && entry.promptMicroEdit !== ''
                ? { promptMicroEdit: entry.promptMicroEdit } : {},
              // `P0-4`/`P1-2`：宿主按白名单收 takes 与当前选择；替身同样要收，
              // 否则「重拍登记 / 宫格换 take」在用例里永远看不到效果。
              ...Array.isArray(entry.takes)
                ? {
                    takes: (entry.takes as ShotTake[]).flatMap((take): ShotTake[] =>
                      typeof take !== 'object' || take === null
                        || (take.kind !== 'image' && take.kind !== 'video')
                        || typeof take.assetPath !== 'string' || typeof take.id !== 'string'
                        ? []
                        : [{
                            id: take.id, kind: take.kind, assetPath: take.assetPath,
                            createdAt: typeof take.createdAt === 'string' ? take.createdAt : '2026-11-09T00:00:00.000Z',
                            ...typeof take.prompt === 'string' ? { prompt: take.prompt } : {},
                            ...typeof take.model === 'string' ? { model: take.model } : {},
                            ...typeof take.taskId === 'string' ? { taskId: take.taskId } : {},
                          }]),
                  }
                : {},
              ...typeof entry.activeTakeId === 'string' ? { activeTakeId: entry.activeTakeId } : {},
            }]
          })
        : []
      const storyboardIds = Array.isArray(input.skillIds)
        ? input.skillIds.filter((value): value is string => typeof value === 'string' && value !== '')
        : undefined
      const storyboard: StoryboardRecord = {
        schemaVersion: 1, id: input.id ?? `sb-${episode.storyboards.length + 1}`,
        episodeId: episode.id, segmentId: input.segmentId,
        ...storyboardIds === undefined
          ? typeof input.skillId === 'string' && input.skillId !== '' ? { skillId: input.skillId } : {}
          : storyboardIds.length === 0 ? {} : { skillId: storyboardIds[0], skillIds: storyboardIds },
        shots,
        updatedAt: '2026-11-09T00:00:00.000Z',
      }
      episodeRecords[episodeRecords.indexOf(episode)] = {
        ...episode,
        storyboards: [...episode.storyboards.filter(candidate => candidate.id !== storyboard.id), storyboard],
      }
      return storyboard
    },
    removeStoryboard: async id => {
      for (const [index, episode] of episodeRecords.entries()) {
        const found = episode.storyboards.find(storyboard => storyboard.id === id)
        if (found === undefined) continue
        episodeRecords[index] = {
          ...episode,
          storyboards: episode.storyboards.filter(candidate => candidate.id !== id),
        }
        return found
      }
      throw new Error(`未知的分镜：${id}`)
    },
    listPromptSkills: async () => options.promptSkills ?? [
      { name: 'prompt-expand', description: '提示词扩写', mediaMode: 'image' },
      { name: 'prompt-optimize', description: '提示词四维优化', mediaMode: 'image' },
      { name: 'prompt-visualize', description: '抽象情绪转视觉描述', mediaMode: 'image' },
      { name: 'video-prompt-assist', description: '视频提示词辅助', mediaMode: 'video' },
    ],
    listSkills: async (kind, enabledOnly) => skillRecords.filter(skill =>
      (kind === undefined || skill.kind === kind) && (enabledOnly !== true || skill.enabled)),
    getSkill: async id => {
      const found = skillRecords.find(skill => skill.id === id)
      if (found === undefined) throw new Error(`未知的技能：${id}`)
      return found
    },
    saveSkill: async input => {
      const now = '2026-11-09T00:00:00.000Z'
      const record: SkillRecord = {
        schemaVersion: 1, id: input.id ?? `skl-${skillSequence += 1}`, kind: input.kind,
        name: input.name, description: input.description ?? '', prompt: input.prompt,
        builtin: false, enabled: true, createdAt: now, updatedAt: now,
      }
      const index = skillRecords.findIndex(skill => skill.id === record.id)
      if (index >= 0) skillRecords[index] = record
      else skillRecords.push(record)
      return record
    },
    importSkill: async input => {
      const now = '2026-11-09T00:00:00.000Z'
      const name = input.source.split(/[\\/]/).filter(Boolean).pop() ?? 'imported'
      const record: SkillRecord = {
        schemaVersion: 1, id: `skl-${skillSequence += 1}`, kind: input.kind,
        name, description: '', prompt: 'imported skill prompt', builtin: false, enabled: true,
        source: input.source, createdAt: now, updatedAt: now,
      }
      skillRecords.push(record)
      return record
    },
    toggleSkill: async (id, enabled) => {
      const index = skillRecords.findIndex(skill => skill.id === id)
      const found = skillRecords[index]
      if (found === undefined) throw new Error(`未知的技能：${id}`)
      const updated = { ...found, enabled }
      skillRecords[index] = updated
      return updated
    },
    removeSkill: async id => {
      const found = skillRecords.find(skill => skill.id === id)
      if (found === undefined) throw new Error(`未知的技能：${id}`)
      if (found.builtin) throw new Error('内置技能只读：不能删除，只能禁用')
      skillRecords.splice(skillRecords.indexOf(found), 1)
      return true
    },
    revealSkill: async id => ({ ok: true, path: `/tmp/skills/${id}` }),
    exportSkillPack: async input => {
      const chosen = skillRecords.filter(skill =>
        (input.skillIds === undefined ? true : input.skillIds.includes(skill.id))
        && (input.includeBuiltins === true || !skill.builtin))
      const chosenWorkflows = input.projectId === undefined
        ? []
        : workflows.filter(workflow => workflow.projectId === input.projectId)
      const pack = buildSkillPack({
        skills: chosen.map(skill => ({
          kind: skill.kind, id: skill.id, name: skill.name,
          description: skill.description, prompt: skill.prompt,
        })),
        workflows: chosenWorkflows.map(workflow => ({ name: workflow.name, nodes: workflow.nodes, edges: workflow.edges })),
        ...input.name === undefined ? {} : { name: input.name },
        ...input.version === undefined ? {} : { version: input.version },
        ...input.author === undefined ? {} : { author: input.author },
      })
      skillPack = pack
      skillPackPath = `/tmp/skill-packs/${pack.name}-v${pack.version}.json`
      return {
        path: skillPackPath, bytes: JSON.stringify(pack).length, checksum: pack.checksum,
        name: pack.name, version: pack.version,
        ...pack.author === undefined ? {} : { author: pack.author },
        skills: pack.skills.length, prompts: 0, workflows: pack.workflows.length,
      }
    },
    inspectSkillPack: async input => {
      const raw = input.base64 === undefined
        ? skillPack
        : JSON.parse(Buffer.from(input.base64, 'base64').toString('utf8'))
      if (raw === undefined) throw new Error(`技能包不存在：${input.path ?? '(未提供)'}`)
      return inspectSkillPack(raw, {
        skillIds: skillRecords.map(skill => skill.id),
        skillNames: skillRecords.map(skill => skill.name),
        promptIds: [],
        workflowNames: workflows.map(workflow => workflow.name),
        allowWorkflows: input.projectId !== undefined,
      })
    },
    importSkillPack: async input => {
      const raw = input.base64 === undefined
        ? skillPack
        : JSON.parse(Buffer.from(input.base64, 'base64').toString('utf8'))
      if (raw === undefined) throw new Error(`技能包不存在：${input.path ?? '(未提供)'}`)
      const plan = planSkillPackImport(raw, {
        skillIds: skillRecords.map(skill => skill.id),
        skillNames: skillRecords.map(skill => skill.name),
        promptIds: [],
        workflowNames: workflows.map(workflow => workflow.name),
        allowWorkflows: input.projectId !== undefined,
      })
      const now = '2026-11-09T00:00:00.000Z'
      for (const skill of plan.skills) {
        skillRecords.push({
          schemaVersion: 1, id: skill.id, kind: skill.kind, name: skill.name,
          description: skill.description, prompt: skill.prompt, builtin: false, enabled: true,
          createdAt: now, updatedAt: now,
        })
      }
      for (const workflow of plan.workflows) {
        if (input.projectId === undefined) continue
        const record: WorkflowRecord = {
          id: `fake-imported-${workflows.length + 1}`, projectId: input.projectId,
          name: workflow.name, nodes: workflow.nodes as WorkflowRecord['nodes'],
          edges: workflow.edges as WorkflowRecord['edges'], createdAt: now, updatedAt: now,
        }
        workflows.push(record)
      }
      return {
        skills: plan.skills.length, prompts: plan.prompts.length, workflows: plan.workflows.length,
        copied: plan.copied, rejected: plan.rejected,
      }
    },
    listCloudSkillPacks: async () => {
      calls.push('skills/cloud-list')
      if (options.cloudError !== undefined) throw new Error(options.cloudError)
      return options.cloudPacks ?? []
    },
    listCloudSkillDefinitions: async () => {
      calls.push('skills/cloud-definitions')
      if (options.cloudError !== undefined) throw new Error(options.cloudError)
      return (options.cloudDefinitions ?? []).map(entry => ({
        slug: entry.slug, kind: entry.kind, name: entry.name, description: entry.description,
        version: entry.version, origin: entry.origin, labels: entry.labels,
        ...entry.sourceUrl === undefined ? {} : { sourceUrl: entry.sourceUrl },
      }))
    },
    importCloudSkillDefinition: async input => {
      calls.push('skills/cloud-import-definition')
      if (options.cloudError !== undefined) throw new Error(options.cloudError)
      importedDefinitions.push(input.slug)
      const definition = (options.cloudDefinitions ?? []).find(entry => entry.slug === input.slug)
      if (definition === undefined) throw new Error(`云端技能条目不存在：${input.slug}`)
      let id = definition.slug
      let copy = 0
      while (skillRecords.some(skill => skill.id === id)) {
        copy += 1
        id = `${definition.slug}-copy-${copy}`
      }
      const now = new Date().toISOString()
      const skill: SkillRecord = {
        schemaVersion: 1, id, kind: definition.kind,
        name: copy === 0 ? definition.name : `${definition.name}（导入${copy}）`,
        description: definition.description,
        prompt: definition.prompt ?? '云端提示词',
        builtin: false, enabled: true,
        source: definition.sourceUrl ?? `cloud:${definition.slug}`,
        createdAt: now, updatedAt: now,
      }
      skillRecords.push(skill)
      return { skill, copied: copy > 0 }
    },
    listCloudSkillSubscriptions: async () => {
      calls.push('skills/cloud-subscriptions')
      if (options.cloudError !== undefined) throw new Error(options.cloudError)
      return cloudSubscriptions
    },
    listCloudSkillTeams: async () => {
      calls.push('skills/cloud-teams')
      if (options.cloudTeamsError !== undefined) throw new Error(options.cloudTeamsError)
      return options.cloudTeams ?? []
    },
    submitCloudSkillPack: async input => {
      calls.push('skills/cloud-submit')
      if (options.cloudSubmitError !== undefined) throw new Error(options.cloudSubmitError)
      submittedPacks.push(input)
      // 与真实服务端一致：投出去的包立刻进本团队待审队列（作者自己看得到）。
      const submittedId = `pack-sub-${submittedPacks.length}`
      cloudSubmissions = [
        ...cloudSubmissions,
        {
          id: submittedId, slug: `sub-abcd1234-${input.teamId}`, name: '投稿包', description: '',
          version: '1.0', visibility: 'private', origin: '', status: 'pending',
          updatedAt: '2026-12-10T00:00:00Z',
        },
      ]
      return {
        submission: {
          id: submittedId,
          slug: `sub-abcd1234-${input.teamId}`,
          name: '投稿包', version: '1.0', status: 'pending',
          counts: { skills: 1, prompts: 0, workflows: 0 },
        },
        rejected: [],
      }
    },
    listCloudSkillSubmissions: async input => {
      calls.push('skills/cloud-submissions')
      if (options.cloudError !== undefined) throw new Error(options.cloudError)
      // 与真实服务端一致：默认只回待审 + 已驳回，已通过的包在团队库里。
      return cloudSubmissions.filter(item => item.status !== 'approved')
        .filter(() => input.teamId > 0)
    },
    getCloudSkillSubmission: async id => {
      calls.push('skills/cloud-submission')
      const found = options.cloudSubmission
      if (found === undefined || found.pack.id !== id) throw new Error(`投稿不存在：${id}`)
      return found
    },
    reviewCloudSkillSubmission: async input => {
      calls.push('skills/cloud-review')
      if (options.cloudReviewError !== undefined) throw new Error(options.cloudReviewError)
      reviewedPacks.push(input)
      const target = cloudSubmissions.find(item => item.id === input.packId)
      const status = input.decision === 'approve' ? 'approved' : 'rejected'
      cloudSubmissions = cloudSubmissions.map(item => item.id === input.packId
        ? { ...item, status, ...input.note === undefined ? {} : { reviewNote: input.note } }
        : item)
      return {
        pack: {
          id: input.packId,
          slug: target?.slug ?? input.packId,
          name: target?.name ?? '投稿包',
          version: target?.version ?? '1.0',
          visibility: input.decision === 'approve' ? 'team' : 'private',
          status,
          ...input.note === undefined ? {} : { reviewNote: input.note },
        },
      }
    },
    promoteCloudSkillPack: async input => {
      calls.push('skills/cloud-promote')
      if (options.cloudPromoteError !== undefined) throw new Error(options.cloudPromoteError)
      promotedPacks.push(input.packId)
      const target = (options.cloudPacks ?? []).find(item => item.id === input.packId)
      return {
        pack: {
          id: input.packId,
          slug: target?.slug ?? input.packId,
          name: target?.name ?? '技能包',
          version: target?.version ?? '1.0',
          visibility: 'official',
          status: 'approved',
        },
      }
    },
    syncCloudSkillPack: async input => {
      calls.push('skills/cloud-sync')
      if (options.cloudError !== undefined) throw new Error(options.cloudError)
      const bundle = options.cloudBundle
      if (bundle === undefined) throw new Error(`云端技能包不存在：${input.id}`)
      const pack = buildSkillPack({
        skills: bundle.skills, prompts: bundle.prompts, workflows: bundle.workflows,
        name: bundle.name, version: bundle.version,
      })
      const imported = await api.importSkillPack({
        base64: Buffer.from(JSON.stringify(pack), 'utf8').toString('base64'),
        ...input.projectId === undefined ? {} : { projectId: input.projectId },
      })
      // 与真实宿主一致：导入成功就记订阅，并把指纹换成刚导入的这份内容。
      const slug = bundle.pack?.slug ?? input.id
      cloudSubscriptions = [
        ...cloudSubscriptions.filter(entry => entry.packSlug !== slug),
        {
          packSlug: slug, available: true, name: pack.name, version: pack.version,
          lockedVersion: pack.version, outdated: false,
          counts: {
            skills: pack.skills.length, prompts: pack.prompts.length, workflows: pack.workflows.length,
          },
        },
      ]
      return {
        imported,
        pack: {
          name: pack.name, version: pack.version, checksum: pack.checksum,
          skills: pack.skills.length, prompts: pack.prompts.length, workflows: pack.workflows.length,
        },
        subscribed: true,
      }
    },
    importEpisode: async input => {
      calls.push('episodes/import')
      const parsed = JSON.parse(Buffer.from(input.base64, 'base64').toString('utf8')) as {
        episode?: { title?: string; script?: string }
      }
      const no = episodeRecords.filter(episode => episode.projectId === input.projectId).length + 1
      const created: EpisodeRecord = {
        schemaVersion: 1, id: `ep-import-${episodeRecords.length + 1}`, projectId: input.projectId, no,
        title: parsed.episode?.title ?? `第${no + 1}集`,
        script: { text: parsed.episode?.script ?? '', updatedAt: '2026-11-09T00:00:00.000Z' },
        segments: [], storyboards: [], resourceRefs: [], assetRefs: [],
        createdAt: '2026-11-09T00:00:00.000Z', updatedAt: '2026-11-09T00:00:00.000Z',
      }
      episodeRecords.push(created)
      return { episode: created, warnings: [] }
    },
    exportEpisode: async episodeId => {
      calls.push('episodes/export')
      return {
        manifestPath: `/tmp/outputs/episodes/${episodeId}/episode.json`,
        manifest: {
          formatVersion: 1, plugin: 'dsh-image-video', exportedAt: '2026-11-09T00:00:00.000Z', projectId: 'prj-1',
          episode: { id: episodeId, no: 1, title: '第1集', script: '', durationSec: 0 },
          segments: [], files: [], missing: [],
        },
      }
    },
    exportScreenplay: async projectId => {
      calls.push('episodes/export-screenplay')
      return {
        path: `/tmp/outputs/screenplay/${projectId}/screenplay.md`,
        markdown: '# 编剧协作包\n',
        episodes: episodeRecords.length,
      }
    },
    syncEpisodeWorkflow: async episodeId => {
      calls.push('workflows/sync-episode')
      const existing = workflows.find(item => item.id === `wfl-ep-${episodeId}`)
      if (existing !== undefined) return existing
      const created: WorkflowRecord = {
        schemaVersion: 1, id: `wfl-ep-${episodeId}`, projectId: 'prj-1', name: '第1集 分镜',
        nodes: [], edges: [], createdAt: '2026-11-09T00:00:00.000Z', updatedAt: '2026-11-09T00:00:00.000Z',
      }
      workflows.push(created)
      return created
    },
    syncShotFields: async workflowId => {
      calls.push('workflows/sync-shot-fields')
      syncShotFieldPayloads.push({ workflowId })
      return syncShotFieldPayloads.length
    },
    // `F3`：在飞生成快照（宿主注册表口径，带 startedAt）
    listRunningTasks: async () => { calls.push('tasks/running'); return [...runningGenerations] },
    runWorkflow: async (workflowId, only, exactOnly) => {
      calls.push('workflows/run')
      runPayloads.push({
        workflowId,
        ...only === undefined ? {} : { only },
        ...exactOnly === true ? { exactOnly: true } : {},
      })
      runSequence += 1
      const run: WorkflowRunRecord = {
        schemaVersion: 1, id: `run-${runSequence}`, workflowId, projectId: 'prj-1', status: 'succeeded',
        graph: { nodes: [], edges: [] },
        nodeRuns: [{
          nodeId: 'i', kind: 'image-generate', status: 'succeeded',
          startedAt: '2026-10-15T00:00:00.000Z', outputPath: '/tmp/out/shot.png',
        }],
        startedAt: '2026-10-15T00:00:00.000Z', finishedAt: '2026-10-15T00:00:00.000Z',
      }
      runs.unshift(run)
      return run
    },
    listRuns: async () => { calls.push('workflows/runs'); return [...runs] },
    cancelRun: async (runId) => {
      calls.push('workflows/run-cancel')
      const run = runs.find(candidate => candidate.id === runId)
      if (run === undefined) return false
      runs[runs.indexOf(run)] = { ...run, status: 'cancelled' }
      return true
    },
    retryRun: async (runId) => {
      calls.push('workflows/run-retry')
      const previous = runs.find(candidate => candidate.id === runId)
      runSequence += 1
      const run: WorkflowRunRecord = {
        schemaVersion: 1, id: `run-${runSequence}`, workflowId: previous?.workflowId ?? 'wfl-1',
        projectId: previous?.projectId ?? 'prj-1', status: 'running', graph: { nodes: [], edges: [] },
        nodeRuns: [], startedAt: '2026-10-15T00:00:01.000Z',
      }
      runs.unshift(run)
      return run
    },
    // `B-11`：素材库体检三端点（测试替身）。未提供报告时返回空结果，
    // 让测试只声明它关心的那份数据。
    revealOutputs: async () => {
      calls.push('outputs/reveal')
      return options.revealResult ?? { ok: true, path: '/tmp/outputs' }
    },
    assetSizeReport: async () => {
      calls.push('assets/size-report')
      return options.sizeReport ?? { totalBytes: 0, topBytes: 0, topShare: 0, medianBytes: 0, count: 0, top: [] }
    },
    assetDuplicates: async () => {
      calls.push('assets/duplicates')
      return options.duplicates ?? { groups: [], reclaimableBytes: 0, hashedFiles: 0, skippedFiles: 0 }
    },
    assetProjectStats: async () => {
      calls.push('assets/project-stats')
      return options.projectStats ?? { totalBytes: 0, projects: [], topShare: 0 }
    },
    probeFfmpeg: async () => {
      calls.push('media/ffmpeg')
      return options.ffmpeg ?? { available: true, version: '7.1.1', path: '/opt/homebrew/bin/ffmpeg', encoders: { h264: true, aac: true } }
    },
    probeAsset: async path => {
      calls.push('assets/probe')
      probePaths.push(path)
      const spec = await options.assetProbe?.(path)
      return { path, spec: { hasAudio: false, ...spec } }
    },
    saveDefaults: async (patch) => { calls.push('defaults/save'); savedDefaults.push(patch) },
    listResourceUsage: async () => { calls.push('resources/usage'); return [] },
    renderTimeline: async (timelineId, _projectId, options) => {
      calls.push('timelines/render')
      lastExportOptions = options
      // 批量导出要断言「每条时间轴各自的档位/发布预设」，只留最后一次不够
      renderRequests.push({ timelineId, options })
      renderJobs = fakeApiOptions.publishRenderImmediate === true
        ? [{
          id: 'render-1', timelineId, projectId: 'prj-1', status: 'succeeded', percent: 100,
          startedAt: '2026-10-16T00:00:00.000Z', finishedAt: '2026-10-16T00:00:02.000Z',
          outputPath: '/tmp/outputs/成片-douyin.mp4',
          coverPath: '/tmp/outputs/成片-douyin.jpg',
          manifestPath: '/tmp/outputs/成片-douyin.json',
        }]
        : [{ id: 'render-1', timelineId, projectId: 'prj-1', status: 'running', percent: fakeApiOptions.publishRenderPercent ?? 0, startedAt: '2026-10-16T00:00:00.000Z' }]
      return renderJobs[0]!
    },
    // `P2-3` L1：审片包替身。清单用**真实域函数**算（替身要仿真宿主，不能自己编锚点），
    // 任务照普通渲染排队——审片包就是一条渲染任务。
    reviewExport: async timelineId => {
      calls.push('review/export')
      reviewRequests.push(timelineId)
      const timeline = timelines.find(row => row.id === timelineId)
        ?? { schemaVersion: 1 as const, id: timelineId, projectId: 'prj-1', name: '时间轴', frameRate: 30, tracks: [], burnSubtitles: true, createdAt: '2026-10-16T00:00:00.000Z', updatedAt: '2026-10-16T00:00:00.000Z' }
      const project = projects.find(row => row.id === timeline.projectId)
      const fileName = buildReviewFileName({ projectName: project?.name ?? '项目', timelineName: timeline.name })
      const review = buildReviewManifest({ timeline, project: { id: timeline.projectId, name: project?.name ?? '项目' }, fileName })
      // 真实路径是排队 → 轮询出进度；`reviewImmediate` 只给"完成后界面"用例省掉等待
      const done = options.reviewImmediate === true
      renderJobs = [{
        id: 'review-1', timelineId, projectId: timeline.projectId,
        status: done ? 'succeeded' : 'running', percent: done ? 100 : 0,
        startedAt: '2026-10-16T00:00:00.000Z',
        ...done
          ? {
              outputPath: `/tmp/outputs/${fileName}`, bytes: 4096, durationMs: 1000,
              sidecarPath: `/tmp/outputs/${fileName.replace(/\.[^.]+$/, '')}.review.json`,
            }
          : {},
      }]
      renderPolls = 0
      return { render: renderJobs[0]!, review }
    },
    // `P2-3` L1 评论：替身照宿主口径校验（同一份 `parseReviewNotes`），
    // 只有「贴 JSON」这条路能真跑；`path` 分支替身没有文件系统，只回显路径。
    listReviewNotes: async timelineId => {
      calls.push('review/notes')
      return [...(noteStores.get(timelineId) ?? [])]
    },
    importReviewNotes: async input => {
      calls.push('review/notes-import')
      reviewImportRequests.push(input)
      const existing = noteStores.get(input.timelineId) ?? []
      if (input.path !== undefined) {
        return { notes: [...existing], added: 0, duplicates: 0, rejected: [] }
      }
      const timeline = timelines.find(row => row.id === input.timelineId)
      const fileName = buildReviewFileName({ projectName: '项目', timelineName: timeline?.name ?? '时间轴' })
      const manifest: ReviewManifest = timeline === undefined
        ? {
            formatVersion: 1, plugin: 'dsh-image-video', kind: 'review-package',
            exportedAt: '2026-10-16T00:00:00.000Z',
            project: { id: 'prj-1', name: '项目' },
            timeline: { id: input.timelineId, name: '时间轴', durationMs: 0, frameRate: 30 },
            proxy: { fileName, width: 640, height: 360, bitrateKbps: 800 },
            subtitle: null, targets: [], notes: [],
          }
        : buildReviewManifest({ timeline, project: { id: timeline.projectId, name: '项目' }, fileName })
      const bytes = Uint8Array.from(atob(input.base64 ?? ''), character => character.charCodeAt(0))
      const result = parseReviewNotes(JSON.parse(new TextDecoder().decode(bytes)), manifest, existing)
      noteStores.set(input.timelineId, [...result.notes])
      return result
    },
    // `P2-3` L1：标记已处理 = 整份写回。替身跑**真** `coerceReviewNotes`（与宿主同一道校验），
    // 形状不对照样抛错——界面那句「保存失败要退回原样」才有得测。
    saveReviewNotes: async (timelineId, notes) => {
      calls.push('review/notes-save')
      reviewSaveRequests.push({ timelineId, notes: [...notes] })
      const timeline = timelines.find(row => row.id === timelineId)
      const durationMs = timeline === undefined
        ? 0
        : buildReviewManifest({
            timeline, project: { id: timeline.projectId, name: '项目' }, fileName: 'probe.mp4',
          }).timeline.durationMs
      const saved = coerceReviewNotes(notes, durationMs)
      noteStores.set(timelineId, saved)
      return saved
    },
    // `P2-3` L1 上传：替身不出网，但按宿主口径记一条链接并回同一形状。
    // 失败注入放最前面：真宿主也是先失败再什么都不会发生，链路顺序不能颠倒。
    reviewUpload: async input => {
      calls.push('review/upload')
      reviewUploadRequests.push({ ...input })
      if (options.reviewUploadError !== undefined) throw new Error(options.reviewUploadError)
      const timeline = timelines.find(row => row.id === input.timelineId)
      const fileName = buildReviewFileName({ projectName: '项目', timelineName: timeline?.name ?? '时间轴' })
      const share: ReviewShare = {
        timelineId: input.timelineId, reviewId: 'rv_abcdefghijklmnopqrstuvwxyz',
        reviewUrl: 'https://review.example.test/r/rv_abcdefghijklmnopqrstuvwxyz',
        fileName, targetCount: timeline === undefined ? 0 : planReviewTargets(timeline).length,
        noteCount: (noteStores.get(input.timelineId) ?? []).length,
        createdAt: '2026-10-16T00:00:00.000Z',
      }
      const shares = [share, ...(shareStores.get(input.timelineId) ?? [])]
      shareStores.set(input.timelineId, shares)
      return {
        share, shares, reviewUrl: share.reviewUrl, uploadedBytes: 4096,
        subtitleUploaded: true, notesImported: share.noteCount, notesSkipped: [], warnings: [],
      }
    },
    listReviewShares: async timelineId => {
      calls.push('review/shares')
      return [...(shareStores.get(timelineId) ?? [])]
    },
    listRenders: async () => {
      calls.push('timelines/renders')
      // 第二次轮询就"渲染完成"，模拟真实进度收尾
      renderPolls += 1
      if (options.publishRenderHang !== true && renderPolls > 1 && renderJobs[0] !== undefined) {
        renderJobs = [{ ...renderJobs[0]!, status: 'succeeded', percent: 100, outputPath: '/tmp/outputs/movie.mp4', bytes: 2048, durationMs: 1000 }]
      }
      return [...renderJobs]
    },
    cancelRender: async (renderId) => {
      calls.push('timelines/render-cancel')
      if (renderJobs[0]?.id !== renderId) return false
      renderJobs = [{ ...renderJobs[0]!, status: 'cancelled', error: '渲染已取消' }]
      return true
    },
    listTimelines: async () => {
      calls.push('timelines/list')
      return [...timelines]
    },
    saveTimeline: async (input) => {
      calls.push('timelines/save')
      const stamp = '2026-10-16T00:00:00.000Z'
      const existing = input.id === undefined ? undefined : timelines.find(row => row.id === input.id)
      const record: TimelineRecord = {
        schemaVersion: 1, id: existing?.id ?? `tml-${timelines.length + 1}`, projectId: input.projectId,
        name: input.name ?? '未命名时间轴', frameRate: input.frameRate ?? 30,
        burnSubtitles: input.burnSubtitles ?? existing?.burnSubtitles ?? true,
        tracks: input.tracks as TimelineTrack[], createdAt: existing?.createdAt ?? stamp, updatedAt: stamp,
        ...input.exportFormat === undefined ? {} : { exportFormat: input.exportFormat },
        ...input.normalizeLoudness === undefined ? {} : { normalizeLoudness: input.normalizeLoudness },
      }
      const index = timelines.findIndex(row => row.id === record.id)
      if (index < 0) timelines.push(record)
      else timelines[index] = record
      return record
    },
    removeTimeline: async (id) => {
      calls.push('timelines/remove')
      const index = timelines.findIndex(row => row.id === id)
      if (index < 0) return false
      timelines.splice(index, 1)
      return true
    },
    // R1 / A86：整条复制为副本——替身仿真宿主 store：片段 id 重生成、素材路径共享、名字去重
    duplicateTimeline: async (input) => {
      calls.push('timelines/duplicate')
      const source = timelines.find(row => row.id === input.timelineId)
      if (source === undefined) throw new Error(`找不到时间轴 ${input.timelineId}`)
      const baseName = input.name !== undefined && input.name.trim() !== '' ? input.name.trim() : `${source.name} 副本`
      const taken = new Set(timelines.filter(row => row.projectId === source.projectId).map(row => row.name))
      let uniqueName = baseName
      for (let index = 2; taken.has(uniqueName); index += 1) uniqueName = `${baseName} ${index}`
      const record: TimelineRecord = {
        schemaVersion: 1, id: `tml-dup-${++duplicateSequence}`, projectId: source.projectId,
        name: uniqueName, frameRate: source.frameRate, burnSubtitles: source.burnSubtitles,
        tracks: source.tracks.map(track => ({
          ...track, clips: track.clips.map(clip => ({ ...clip, id: `dup-${clip.id}` })),
        })),
        createdAt: '2026-10-16T00:00:00.000Z', updatedAt: '2026-10-16T00:00:00.000Z',
        ...source.exportFormat === undefined ? {} : { exportFormat: source.exportFormat },
        ...source.normalizeLoudness === undefined ? {} : { normalizeLoudness: source.normalizeLoudness },
      }
      timelines.push(record)
      return record
    },
    listExportPresets: async () => {
      calls.push('presets/list')
      return exportPresets.map(preset => ({ ...preset }))
    },
    saveExportPreset: async input => {
      calls.push('presets/save')
      const existing = input.id === undefined ? undefined : exportPresets.find(preset => preset.id === input.id)
      if (input.id !== undefined && existing === undefined) throw new Error(`找不到要更新的导出预设 ${input.id}`)
      const record: ExportPresetRecord & { custom: boolean } = {
        id: existing?.id ?? `preset-test-${++exportPresetSequence}`,
        name: input.name,
        width: input.width, height: input.height, frameRate: input.frameRate,
        ...input.bitrateKbps === undefined ? {} : { bitrateKbps: input.bitrateKbps },
        createdAt: existing?.createdAt ?? '2026-12-18T00:00:00.000Z',
        custom: true,
      }
      if (existing === undefined) exportPresets.push(record)
      else exportPresets[exportPresets.indexOf(existing)] = record
      return record
    },
    removeExportPreset: async id => {
      calls.push('presets/remove')
      const index = exportPresets.findIndex(preset => preset.id === id && preset.custom)
      if (index < 0) return false
      exportPresets.splice(index, 1)
      return true
    },
    preflightTimeline: async (timelineId, input) => {
      calls.push('timelines/preflight')
      preflightRequests.push({ timelineId, ...input?.qc === true ? { qc: true } : {} })
      if (options.preflight instanceof Error) throw options.preflight
      const base: TimelinePreflightView = options.preflight ?? {
        ok: true,
        issues: [],
        estimate: { durationMs: 0, width: 1920, height: 1080, frameRate: 30, estimatedBytes: 0, humanBytes: '0 B', aspect: '16:9' },
        usage: { total: 0, unused: 0, unusedBytes: 0 },
        summaryLine: '可以导出；约 0 B；导出预计 0 秒；素材都在用',
      }
      return input?.qc === true && base.qc === undefined ? { ...base, qc: [] } : base
    },
    detectBeats: async () => {
      calls.push('timelines/detect-beats')
      if (options.beats instanceof Error) throw options.beats
      return options.beats ?? { bpm: 120, offsetMs: 0, confidence: 0.62 }
    },
    listWorkflows: async (projectId) => {
      calls.push('workflows/list')
      return workflows.filter(workflow => workflow.projectId === projectId)
    },
    saveWorkflow: async input => {
      calls.push('workflows/save')
      const stamp = '2026-10-15T00:00:00.000Z'
      const existing = workflows.find(workflow => workflow.id === input.id)
      const record: WorkflowRecord = {
        schemaVersion: 1,
        id: existing?.id ?? `wfl-${workflows.length + 1}`,
        projectId: input.projectId,
        name: input.name ?? '未命名工作流',
        nodes: input.nodes as WorkflowRecord['nodes'],
        edges: input.edges as WorkflowRecord['edges'],
        createdAt: existing?.createdAt ?? stamp,
        updatedAt: stamp,
      }
      if (existing === undefined) workflows.push(record)
      else workflows[workflows.indexOf(existing)] = record
      return record
    },
    removeWorkflow: async (id) => {
      calls.push('workflows/remove')
      const index = workflows.findIndex(workflow => workflow.id === id)
      if (index < 0) return false
      workflows.splice(index, 1)
      return true
    },
    compactAssets: async () => {
      calls.push('maintenance/compact')
      const seen = new Map<string, AssetRecord>()
      let removed = 0
      for (const asset of [...assets]) {
        const key = `${asset.projectId}:${asset.path}`
        if (seen.has(key)) { removed += 1; assets.splice(assets.indexOf(asset), 1); continue }
        seen.set(key, asset)
      }
      return removed
    },
    cancelTask: async (id) => {
      calls.push('tasks/cancel')
      const index = tasks.findIndex(task => task.id === id)
      if (index < 0) return false
      tasks[index] = { ...tasks[index]!, status: 'cancelled' }
      return true
    },
    assignTask: async (id, projectId) => {
      calls.push('tasks/assign')
      const index = tasks.findIndex(task => task.id === id)
      const updated = { ...tasks[index]!, projectId }
      tasks[index] = updated
      return updated
    },
    listOutputs: async () => { calls.push('outputs/list'); return options.outputs ?? [OUTPUT_IMAGE, OUTPUT_VIDEO] },
    // `P2-5.1a` 发布工作台端点替身：只记端点与返回空/默认结果，不伪造发布成功
    listPublishRecords: async input => {
      calls.push('publish/records')
      const all = options.publishRecords ?? []
      return input?.projectId === undefined ? all : all.filter(record => record.projectId === input.projectId)
    },
    savePublishRecord: async record => {
      calls.push('publish/record-save')
      const all = options.publishRecords ?? []
      const index = all.findIndex(entry => entry.id === record.id)
      if (index === -1) all.unshift(record)
      else all[index] = record
      return record
    },
    removePublishRecord: async recordId => {
      calls.push('publish/record-remove')
      const all = options.publishRecords ?? []
      const index = all.findIndex(entry => entry.id === recordId)
      if (index === -1) return false
      all.splice(index, 1)
      return true
    },
    buildPublishPackage: async input => {
      calls.push('publish/package')
      options.publishPackageRequests?.push(input)
      return options.publishPackage ?? {
        packageDir: `/tmp/outputs/publish/${input.recordId}`,
        files: [], missing: [],
      }
    },
    openPublishStudio: async platform => {
      calls.push('publish/open-studio')
      return options.openStudioResult ?? { ok: true, url: `https://studio.example/${platform}` }
    },
    browserAssistStatus: async () => {
      calls.push('publish/browser-assist-status')
      return options.browserAssistStatus ?? { servicePresent: false, recommendation: 'no-service' }
    },
    publishCdpStatus: async () => {
      calls.push('publish/cdp-status')
      return { reachable: false, endpoint: 'http://127.0.0.1:9223', targets: [] }
    },
    oneClickPublish: async input => {
      calls.push('publish/one-click')
      return options.oneClickPublish?.(input) ?? {
        status: 'awaiting-user', platform: input.platform, steps: [], stopReason: 'fake api',
      }
    },
    oneClickStatus: async jobId => {
      calls.push('publish/one-click-status')
      return options.oneClickStatus ?? {
        jobId: jobId ?? 'fake-job', platform: 'douyin', phase: 'prepare', status: 'running',
        percent: 0, steps: [], aborted: false, finished: false,
      }
    },
    oneClickCancel: async () => {
      calls.push('publish/one-click-cancel')
      return { stopped: true }
    },
    coverCandidates: async () => {
      calls.push('timelines/cover-candidates')
      return options.coverCandidates ?? { frames: [], reason: '当前没有可抽帧的成片' }
    },
    getDiagnostics: async () => {
      calls.push('diagnostics')
      return {
        plugin: { name: 'dsh-image-video', version: '0.3.1' },
        provider: 'threevideo', outputsDir: '/tmp/outputs',
        data: { projects: 1, assets: 1, tasks: 0, resources: 0, runningRuns: 0, writeCount: 1, fileBytes: 2048 },
        renders: {
          running: 0, queued: 0,
          recent: [],
          stats: { finished: 3, failed: 0, cancelled: 1, durationMs: { p50: 1000, p90: 2000 } },
        },
        runs: { running: 0 },
        cache: { nodeResults: 0 },
        outputs: { files: 2, bytes: 4_098_048, referenced: 1, oldestAt: '2026-10-14T09:00:00.000Z', newestAt: '2026-10-14T10:00:00.000Z' },
        errors: { errors: [], errorCount: 0 },
      }
    },
    checkIntegrity: async () => {
      calls.push('maintenance/integrity')
      return options.integrity ?? {
        healthy: true, counts: { total: 0, dangling: 0, orphans: 0 }, issues: [],
      }
    },
    // `B-6`：模型能力卡（测试替身，固定两份）。
    modelsCatalog: async (callOptions?: { refresh?: boolean }) => {
      calls.push(callOptions?.refresh === true ? 'models/catalog?refresh' : 'models/catalog')
      return {
        cards: modelCards.map(card => ({
          id: card.id, name: card.name, family: 'test', kinds: ['image', 'video'] as const,
          strength: 'balanced', costTier: 'medium', aspectRatios: ['16:9', '9:16', '1:1'],
          features: {
            imageToVideo: true,
            firstLastFrame: { supported: false },
            multiFrame: { supported: false },
            referenceVideo: { supported: true },
            audio: { supported: false },
          },
          promptTips: ['keep prompts short'], verified: true,
        })),
        consistencyIssues: [],
        defaults: { video: options.modelDefaultVideo ?? 'minimax-h3' },
        ...options.modelLive === undefined ? {} : { live: options.modelLive },
      }
    },
    // 默认值编辑器的白名单（测试替身）
    defaultsOptions: async () => {
      calls.push('defaults/options')
      return options.defaultsOptions ?? {
        imageProviders: ['threevideo'],
        videoProviders: ['threevideo'],
        imageSizes: [{ id: '1:1', label: '1:1', size: '1024*1024' }],
        imageStyles: ['photo'],
        videoAspectRatios: ['16:9'],
        videoDuration: { min: 1, max: 30 },
        videoDurationOptions: {
          'minimax-h3': { min: 4, max: 15 },
          'seedance-2.5': { min: 4, max: 30 },
          'seedance-2.0-mini': { min: 4, max: 15 },
          happywan: { min: 2, max: 45 },
          'wan3-video': { min: 2, max: 30 },
        },
        videoResolutions: ['480P', '768P', '2K'],
        videoResolutionModels: ['minimax-h3'],
        videoResolutionOptions: {
          'minimax-h3': ['480P', '768P', '2K'],
          happywan: ['480P', '720P', '1080P'],
          'wan3-video': ['480P', '720P', '1080P'],
        },
        videoResolutionDefaults: { 'minimax-h3': '768P', happywan: '720P', 'wan3-video': '720P' },
            }
    },
    // `B-5`：多比例切片（测试替身）。短边不变：9:16=720×1280、1:1=720×720、4:3=960×720。
    renderRatioSlices: async input => {
      calls.push('timelines/render-ratios')
      ratioPayloads.push({ timelineId: input.timelineId, ratios: input.ratios })
      const dims: Record<string, [number, number]> = { '9:16': [720, 1280], '1:1': [720, 720], '4:3': [960, 720] }
      return {
        slices: input.ratios.map(ratio => {
          const [width, height] = dims[ratio] ?? [720, 1280]
          return { ratio, width, height }
        }),
        jobs: input.ratios.map((ratio, index) => ({
          id: `rj-${index}`, timelineId: input.timelineId, projectId: 'prj-1',
          status: 'queued', percent: 0, startedAt: '2026-10-16T00:00:00.000Z',
        })),
        warnings: [],
      }
    },
    // `B-7`：资源 + 分类（`listResourcesWithFolders` 测试替身）。
    listResourcesWithFolders: async (projectId, kind) => {
      calls.push('resources/list')
      const filtered = resources.filter(resource => resource.projectId === projectId && (kind === undefined || resource.kind === kind))
      const folders = Array.from(new Set(filtered.map(resource => resource.folder).filter((folder): folder is string => folder !== undefined && folder !== '')))
      return { resources: filtered, folders }
    },
    // `P0-2`/`B-18`：一键流水线编排与起跑（测试替身）。记录入参（含手动挑的 resourceIds）。
    composePipeline: async input => {
      calls.push('pipelines/compose')
      pipelinePayloads.push({ projectId: input.projectId, script: input.script, ...input.resourceIds === undefined ? {} : { resourceIds: input.resourceIds } })
      return {
        workflowId: 'wfl-1', name: 'pipeline', mode: input.mode ?? 'image-to-video', shots: input.shots ?? 4, nodes: 3,
        warnings: [], missingResources: [],
        ...input.resourceIds === undefined ? {} : { matchedResources: input.resourceIds.map(id => ({ name: id, resourceId: id, kind: 'role' })) },
      }
    },
    runPipeline: async input => {
      calls.push('pipelines/run')
      pipelinePayloads.push({ projectId: input.projectId, script: input.script, ...input.resourceIds === undefined ? {} : { resourceIds: input.resourceIds } })
      return {
        pipeline: {
          workflowId: 'wfl-1', name: 'pipeline', mode: input.mode ?? 'image-to-video', shots: input.shots ?? 4, nodes: 3,
          warnings: [], missingResources: [],
          ...input.resourceIds === undefined ? {} : { matchedResources: input.resourceIds.map(id => ({ name: id, resourceId: id, kind: 'role' })) },
        },
        run: {
          schemaVersion: 1, id: 'run-1', workflowId: 'wfl-1', projectId: input.projectId, status: 'succeeded',
          graph: { nodes: [], edges: [] }, nodeRuns: [], startedAt: '2026-10-15T00:00:00.000Z', finishedAt: '2026-10-15T00:00:00.000Z',
        },
      }
    },
  }
  // 测试态预置页签（见 options.initialCreateTab 注释）；`app-default` 不预置，走产品 INITIAL。
  if ((options.initialCreateTab ?? 'image') !== 'app-default') {
    setWorkbenchField(api, 'createTab', options.initialCreateTab ?? 'image')
  }
  return { api, calls, probePaths, projects, assets, tasks, resources, workflows, timelines, publishRecords: options.publishRecords!, savedDefaults, runPayloads, runningGenerations, referencedAssetIds, composePayloads, extractInputs, entityExtractInputs, promptGenerateInputs, framePromptInputs, prompts, exportOptions: () => lastExportOptions, storyboardPayloads, syncShotFieldPayloads, exports: exportRecords, exportPresets, generatePayloads, transcribePayloads, modelCards, ratioPayloads, renderRequests, reviewRequests, reviewImportRequests, reviewSaveRequests, reviewUploadRequests, preflightRequests, reviewNotes: noteStores, reviewShares: shareStores, pipelinePayloads, episodes: episodeRecords, skills: skillRecords, submittedPacks, reviewedPacks, promotedPacks, importedDefinitions, cloudSubmissions: () => cloudSubmissions }
}

/** Props for one render; the seat binds far more than this component reads. */
export function clientProps(overrides: { visible?: boolean; fullscreen?: boolean; api?: WorkbenchApi; maintenancePanes?: boolean; autoCheckUpdate?: boolean; openPluginPage?: () => void; registerDictionaries?: (dicts: { zh: Record<string, string>, en: Record<string, string> }) => void } = {}): WorkbenchProps {
  const useTabInfo = () => ({
    sidebar: { expanded: true, fullscreen: overrides.fullscreen ?? false },
    panel: { id: 'pane-1' },
    tab: { visible: overrides.visible ?? true },
  })
  return {
    kind: 'dsh-image-video-workbench',
    t: (key: keyof typeof en) => en[key],
    useTabInfo,
    api: overrides.api ?? fakeApi().api,
    ...overrides.maintenancePanes === undefined ? {} : { maintenancePanes: overrides.maintenancePanes },
    ...overrides.autoCheckUpdate === undefined ? {} : { autoCheckUpdate: overrides.autoCheckUpdate },
    ...overrides.openPluginPage === undefined ? {} : { openPluginPage: overrides.openPluginPage },
    ...overrides.registerDictionaries === undefined ? {} : { registerDictionaries: overrides.registerDictionaries },
    // 用例自己摆项目状态：默认关掉"没有剧集就自动建一部"，避免项目数断言多一条
    autoCreateSeries: false,
    // 同理关掉首次启动演示：用例要显式传 seedDemo: true 才会落演示数据
    seedDemo: false,
  } as unknown as WorkbenchProps
}

/** Create the first project through the UI and wait for it to land. */
export async function createProject(host: ReturnType<typeof fakeApi>, name: string): Promise<void> {
  fireEvent.change(screen.getByLabelText(en.newProject), { target: { value: name } })
  fireEvent.click(screen.getByRole('button', { name: en.create }))
  await waitFor(() => { expect(host.projects).toHaveLength(1) })
}

/**
 * 切到内容生产页的生成方式标签（生图 / 融合生图 / 生视频），并等对应面板出现。
 * @param view - `render` 返回的视图。
 * @param tab - 目标生成方式。
 */
export async function openCreateTab(view: { container: HTMLElement }, tab: 'image' | 'video'): Promise<void> {
  const tabButton = await waitFor(() => {
    const element = view.container.querySelector(`[data-create-tab="${tab}"]`)
    if (element === null) throw new Error(`missing create tab: ${tab}`)
    return element as HTMLElement
  })
  fireEvent.click(tabButton)
  await waitFor(() => { expect(view.container.querySelector(`[data-create-panel="${tab}"]`)).toBeTruthy() })
}

/**
 * 在素材列表里**选中**某个素材（生成表单「用选中素材」的取值来源）。
 * 注意与点开预览区分：点行只算"看一眼"，不会选中，必须点复选框。
 * @param view - `render` 返回的视图。
 * @param name - 素材文件名（`baseName`）。
 */
/**
 * 素材面工具栏里的刷新按钮：顶栏也有一个同名的刷新，所以按面板范围取。
 * @param container - 渲染容器（通常是 `view.container`）。
 * @returns 可点击的素材面刷新按钮（等到它可用再返回）。
 */
export async function refreshAssets(container: HTMLElement): Promise<HTMLButtonElement> {
  const pane = container.querySelector<HTMLElement>('[data-workbench-pane=paneAssets]')
  if (pane === null) throw new Error('assets pane is not rendered')
  const button = within(pane).getByRole<HTMLButtonElement>('button', { name: en.refresh })
  await waitFor(() => { expect(button.disabled).toBe(false) })
  return button
}

/**
 * jsdom 不实现媒体播放：挂载 `<video>` 的测试先补上 `play`/`pause`。
 * @returns 恢复原实现的函数，调用方放进 `afterAll`。
 */
export function stubMediaPlayback(): () => void {
  const originalPlay = HTMLMediaElement.prototype.play
  const originalPause = HTMLMediaElement.prototype.pause
  HTMLMediaElement.prototype.play = () => Promise.resolve()
  HTMLMediaElement.prototype.pause = () => {}
  return () => {
    HTMLMediaElement.prototype.play = originalPlay
    HTMLMediaElement.prototype.pause = originalPause
  }
}

/** Re-export so test files need one import for render/screen/waitFor too. */
export { cleanup, render, screen, waitFor, fireEvent }
export type { ReactNode }
