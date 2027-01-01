/**
 * The browser half's typed face over the `/image-video` channel.
 *
 * Endpoint names and result shapes are mirrored by hand (the host half is a
 * different bundle), so this file is the single place the client names them —
 * `tests/client-rpc-transport.test.ts` pins the channel and the route form, and
 * the host handler's own tests pin the payloads.
 */
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import { WORKBENCH_RPC_CHANNEL, type PluginUpdateStatus, type WorkbenchHealth, type WorkbenchOptions } from '../workbench-contract.ts'
import type { AssetRecord, MediaKind, MotionKeyframe, ProjectRecord, ResourceKind, ResourceRecord, RoleCard, TaskRecord } from '../workbench/records.ts'
import type { WorkflowRecord, WorkflowRunRecord } from '../workbench/workflow.ts'
import type {
  EpisodeAssetRef, EpisodeInput, EpisodePatch, EpisodeRecord, EpisodeRefAction, EpisodeRefInput,
  EpisodeResourceRef, FinalPromptSource, SegmentInput, SegmentPatch, SegmentRecord, StoryboardInput, StoryboardRecord,
} from '../workbench/episodes.ts'
import { withShotFieldFallback } from './shot-fields.ts'
import type { SkillKind, SkillRecord } from '../workbench/skills.ts'
import type { SkillPackInspection } from '../workbench/skill-pack.ts'
import type { CloudPackSummary, CloudSubscription, CloudTeam } from '../workbench/skill-cloud.ts'
import type {
  CloudProject, CloudProjectMedia, CloudProjectMember, CloudProjectRevision, CloudSyncSnapshot, ProjectSyncConflictView,
} from '../workbench/project-cloud.ts'
import type { LocalSyncSnapshot, SyncBaseRecord } from '../workbench/project-sync-local.ts'
import type { ImportResult as PackageImportResult, PackageInspection } from '../workbench/package.ts'
import type { ExtractCategory, ExtractItem } from '../workbench/entity-extract.ts'
import type { EpisodeExportResult } from '../workbench/episode-export.ts'
import type { ScreenplayExportResult } from '../workbench/screenplay-export.ts'
import type { EpisodeOutlineItem } from '../workbench/episode-plan.ts'
import type { RhythmReport } from '../workbench/rhythm-check.ts'
import type { IntegrityReport } from '../workbench/integrity.ts'
import type { EpisodeImportResult } from '../workbench/episode-import.ts'
import type { PipelineMode, PipelineShot } from '../workbench/pipeline.ts'
import type { TimelineRecord } from '../workbench/timeline.ts'
import type { FfmpegProbe } from '../media/ffmpeg.ts'
import type { ResourceUsageRecord } from '../workbench/records.ts'
import type { RenderJob } from '../media/render-registry.ts'
import type {
  ReviewManifest, ReviewNote, ReviewNoteImport, ReviewShare,
} from '../workbench/review-package.ts'
import type { OutputFile } from '../workbench/outputs.ts'
import type { PublishCopy, PublishExitKind, PublishRecord } from '../workbench/publish-desk.ts'
import type {
  BackgroundJobRecord, BackgroundJobStatus, BackgroundJobSummary,
} from '../workbench/background-jobs.ts'
// Type-only: the host half owns the auth value shapes; importing them keeps the client
// face and the dispatcher from drifting (the names never reach the bundle).
import type {
  AuthHealthValue, AuthKeyState, AuthLoginValue, AuthProfileValue, AuthProvider, AuthSetKeyValue, AuthTestKeyValue,
  AuthEndpointValue, AuthResetValue, AuthInviteValue,
} from '../host/auth.ts'

/** `assets/probe` 的返回：素材真实规格，供入轨时回填时长（2026-11-29）。 */
export interface AssetProbeView {
  readonly path: string
  readonly spec: {
    readonly width?: number
    readonly height?: number
    readonly fps?: number
    readonly durationMs?: number
    readonly hasAudio: boolean
  }
}

/** Export parameters the export panel lets the user pick (B6). */
/**
 * 发布级导出参数（`P2-4`）。
 *
 * 只是**透传**给宿主：文件名/封面尺寸/元数据模板都在域层 `publish-spec.ts` 里算，
 * 客户端算一遍只为预览（两边同一份域函数，不会各有各的口径）。
 */
export interface PublishExportOptions {
  /** Platform preset id（`douyin` / `channels` / `xiaohongshu` / `bilibili` / `youtube` / `generic`）。 */
  platform: string
  /** 标题（可含 `{project}` `{episode}` `{date}` `{shots}` 占位符）。 */
  title?: string
  /** 描述（同上）。 */
  description?: string
  /** 话题/标签（不带 `#` 也行）。 */
  tags?: readonly string[]
  /** 封面抽帧位置（毫秒）。 */
  coverAtMs?: number
  /** 自定义文件名（不含路径）。 */
  fileName?: string
}

export interface TimelineExportOptions {
  /** Resolution preset id: `default` | `480` | `768` | `2k`. */
  resolution?: string
  /** Target frames per second. */
  fps?: number
  /** Aspect-ratio preset id: `landscape` | `portrait` | `square` | `vertical`. */
  aspect?: string
  /** 发布规格（`P2-4`）：带上就产出规范文件名 + 平台封面 + 交付清单。 */
  publish?: PublishExportOptions
  /** 精确导出规格（`P2-5.2` 多平台批次）：与档位互斥，优先于 resolution/fps/aspect。 */
  format?: {
    readonly width: number
    readonly height: number
    readonly frameRate: number
    readonly bitrateKbps?: number
  }
}

/** 导出前质检的一条问题（`F-64`，`timelines/preflight` 的 `qc`）。 */
export interface TimelinePreflightQcIssue {
  readonly kind: 'black' | 'silence' | 'loud'
  readonly message: string
  /** 相对 outputs 的素材路径（问题出在哪段素材）。 */
  readonly assetPath: string
  /** 映射回时间轴的位置（毫秒）：能落到具体片段才有，界面点了可跳播放头。 */
  readonly startMs?: number
  readonly trackId?: string
  readonly clipId?: string
}

/**
 * `timelines/preflight` 的返回（`A84` 体检 + `F-64` 质检）。
 *
 * `ok` 只表示**结构**上能不能导；质检问题是建议（黑屏/静音/削波），不阻断导出。
 */
export interface TimelinePreflightView {
  readonly ok: boolean
  readonly issues: readonly {
    readonly code: string
    readonly message: string
    readonly trackId?: string
    readonly clipId?: string
  }[]
  readonly estimate: {
    readonly durationMs: number
    readonly width: number
    readonly height: number
    readonly frameRate: number
    readonly estimatedBytes: number
    readonly humanBytes: string
    readonly aspect: string
  }
  readonly usage: { readonly total: number; readonly unused: number; readonly unusedBytes: number }
  readonly summaryLine: string
  /** 传 `qc: true` 才有；没跑质检时字段不存在。 */
  readonly qc?: readonly TimelinePreflightQcIssue[]
  /** 质检没跑全时的如实说明（ffmpeg 不可用、素材太多、解码失败…）。 */
  readonly qcNotes?: readonly string[]
}

/** 诊断快照（`A9`）：出问题不用翻日志。结构与宿主 `diagnostics` 端点对齐。 */
export interface WorkbenchDiagnostics {
  readonly plugin: { readonly name: string; readonly version: string }
  readonly provider: string
  readonly outputsDir: string
  readonly data: Record<string, unknown>
  readonly renders: {
    readonly running: number
    readonly queued: number
    readonly recent: readonly { readonly id: string; readonly status: string; readonly percent: number; readonly queued: boolean }[]
    readonly stats?: { readonly finished: number; readonly failed: number; readonly cancelled: number; readonly durationMs?: { readonly p50: number; readonly p90: number } }
  }
  readonly runs: { readonly running: number }
  readonly cache: { readonly nodeResults?: number }
  readonly outputs: {
    readonly files: number
    readonly bytes: number
    readonly referenced: number
    readonly oldestAt?: string
    readonly newestAt?: string
  }
  readonly errors: { readonly errors: readonly { readonly source: string; readonly code?: string; readonly message: string; readonly at: string }[]; readonly errorCount: number }
}

/** `media/generate` 的返回（`A145`/`A147`）。 */
export interface MediaGenerateResult {
  readonly mediaMode?: 'image' | 'video'
  readonly path?: string
  readonly bytes?: number
  readonly asset?: AssetRecord
  readonly taskId?: string
  /** `wait:false` 时为 true：结果要自己轮询 `listTasks` 拿。 */
  readonly pending?: boolean
  /**
   * **实际**提交的服务商与模型（`P2-1` 回执）。缺省表示宿主没回报——界面按「未知」
   * 处理，不拿激活服务商顶替（模型自动路由回退时两者不是同一个）。
   */
  readonly provider?: string
  readonly model?: string
  /** 宿主自述的降级说明（如「模型自动路由回退：…最终由 X 提交」）。 */
  readonly notes?: readonly string[]
}

/**
 * 一次语音转写的结果（`P1-6` / `media/transcribe`）。
 *
 * `cues` 为空表示服务端只回了全文、没给分段时间码——界面必须如实说明，
 * 不能拿全文去凑一条覆盖整段音频的字幕（那样「删这句」会删掉整段口播）。
 */
export interface TranscriptionView {
  /** 转写全文。 */
  readonly text: string
  /** 带时间码的字幕（毫秒）。 */
  readonly cues: readonly { readonly index: number, readonly startMs: number, readonly endMs: number, readonly text: string }[]
  /** 由 `cues` 序列化出的 SRT；`cues` 为空时是空串。 */
  readonly srt: string
  readonly language?: string
  readonly durationMs?: number
  readonly model: string
  /** 如实告知的降级/缺失（如「端点不支持 verbose_json」）。 */
  readonly notes?: readonly string[]
  /** 相对 outputs 的源文件路径。 */
  readonly path: string
  /** `P1-6`：文本后处理前的原文；未开启 `textClean` 时不存在。 */
  readonly rawText?: string
  /** `P1-6`：文本后处理前的原始字幕；未开启 `textClean` 时不存在。 */
  readonly rawCues?: readonly { readonly index: number, readonly startMs: number, readonly endMs: number, readonly text: string }[]
  /** `P1-6`：实际生效的清理开关。 */
  readonly textClean?: SubtitleTextCleanOptions
}

/** `P1-6` 转写文本后处理开关。断句默认关（会按字数估算时间码）。 */
export interface SubtitleTextCleanOptions {
  readonly punctuation?: boolean
  readonly sentenceSplit?: boolean
  readonly mixedSpacing?: boolean
  readonly toSimplified?: boolean
}

/**
 * `tasks/running` 的一条在飞生成（`F3`）：客户端据此算"已用时"。
 * 宿主注册表在生成**开始前**就落账，所以拿到 taskId 时这条一定在。
 */
export interface RunningGeneration {
  readonly id: string
  readonly kind: MediaKind
  /** 调用开始的 ISO 8601 时间戳。 */
  readonly startedAt: string
}

/** `media/generate` 的一条参考素材（`G4` 尾帧/参考视频）：与工具 `media[]` 同构。 */
export interface MediaReference {
  readonly image?: string
  readonly video?: string
  readonly type?: string
  readonly position?: string
}

/**
 * `G3` 融合生图的返回（`A-4` `media/compose`）：与 `media/generate` 同构。
 * 宿主解析选中资源的参考图、缺图降级为纯文生，并登记素材。
 */
export interface ComposeMediaResult {
  readonly mediaMode?: 'image' | 'video'
  readonly path?: string
  readonly bytes?: number
  readonly asset?: AssetRecord
  readonly taskId?: string
  /** 宿主实际使用的参考图（可选回显；未返回时客户端用本地预览值）。 */
  readonly referencePaths?: readonly string[]
}

/**
 * `G1` 从图片提取的结构化提示词（`A-5` `prompts/extract`）。
 * 字段名以宿主为准；客户端对缺失字段容错（拼接时跳过），不伪造内容。
 */
export interface ExtractedPrompt {
  readonly style?: string
  readonly subject?: string
  readonly material?: string
  readonly details?: string
  /** 宿主拼好的整段提示词（有则优先使用）。 */
  readonly text?: string
  /** 技能被跳过等非阻断说明。 */
  readonly warnings?: readonly string[]
  /** URL 源下载后发布到 outputs 顶层的视频路径。 */
  readonly sourcePath?: string
}

/** 提示词库记录（`A-5` `prompts/list|save|remove`）。 */
export interface PromptRecord {
  readonly id: string
  readonly name: string
  readonly text: string
  readonly category?: string
  /** 来源：手动添加 / 图片提取 / 项目包默认模板。 */
  readonly source?: 'manual' | 'extract' | 'template'
  readonly tags?: readonly string[]
  /** 归属剧集 / 集；本集提示词库按 `episodeId` 过滤。 */
  readonly projectId?: string
  readonly episodeId?: string
  readonly createdAt?: string
}

/** 分镜表的一个镜头（`A-7` `storyboard/plan` 返回的 `shots[]` 条目）。 */
export interface StoryboardShot {
  /** 1-based 镜头序号。 */
  readonly index: number
  /** 镜头描述（该镜头第一句，截断展示）。 */
  readonly shot: string
  /** 从创作资源里识别到的角色名。 */
  readonly characters: readonly string[]
  /** 识别到的场景名（可能没有）。 */
  readonly scene?: string
  /** 图片提示词。 */
  readonly imagePrompt: string
  /** 视频提示词。 */
  readonly videoPrompt: string
  /** 分镜表结构化字段与最终提示词：生成路径会尽量带上，老规则/老数据可能没有。 */
  readonly shotSize?: string
  readonly lighting?: string
  /** 说话人（对白结构化）：模型给了才写，配音行优先用它。 */
  readonly speaker?: string
  readonly dialogue?: string
  readonly sound?: string
  readonly camera?: string
  readonly finalPrompt?: string
}

/** `storyboard/plan` 的返回（`A-7` / `B-20`）：镜头表 + 实际引用到的资源 id。 */
export interface StoryboardPlan {
  readonly shots: readonly StoryboardShot[]
  readonly referencedResourceIds: readonly string[]
  /** 这份分镜是谁拆的：`model` = 文本模型四步拆解，`rules` = 确定性规则拆解。 */
  readonly source?: 'model' | 'rules'
  /** 模型拆出的实体库（角色/道具/场景）：界面展示，并在局部重拆时原样回传。 */
  readonly entities?: StoryboardEntityLibraryView
  /** 非阻断说明（如"模型失败已回落规则拆解"）。 */
  readonly warnings?: readonly string[]
}

/** 一个实体（角色/道具/场景）及其独立提示词（`B-20`）。 */
export interface StoryboardEntityView {
  readonly kind: 'role' | 'prop' | 'scene'
  readonly name: string
  readonly prompt: string
}

/** 实体库：四步拆解里前三步的产物。 */
export interface StoryboardEntityLibraryView {
  readonly roles: readonly StoryboardEntityView[]
  readonly props: readonly StoryboardEntityView[]
  readonly scenes: readonly StoryboardEntityView[]
}

/** 剧本文件导入结果（`B-20` `scripts/import`）。 */
export interface ImportedScriptView {
  readonly fileName: string
  readonly text: string
  readonly bytes: number
}

/**
 * 导出预设（内置 `A31` + 用户自定义 `A48`）的客户端视图。
 *
 * 宿主 `presets/list` 把两者合并返回，用 `custom` 区分；界面据此渲染并决定能不能删。
 * 自定义预设带 `createdAt`，内置的没有。
 */
export interface ExportPresetView {
  readonly id: string
  readonly name: string
  readonly width: number
  readonly height: number
  readonly frameRate: number
  readonly bitrateKbps?: number
  readonly custom: boolean
  readonly createdAt?: string
}

/** 导出历史状态（`A-11`）：与宿主 `exports.json` 的记录同构。 */
export type ExportStatus = 'queued' | 'running' | 'succeeded' | 'failed'

/** 一条导出尝试（`A-11` `exports/list` 的条目；`exports/record|update` 的读写形状）。 */
export interface ExportRecord {
  readonly id: string
  readonly projectId: string
  readonly timelineId: string
  /** 成品文件路径（queued/running 时缺省）。 */
  readonly outputPath?: string
  readonly bytes?: number
  readonly status: ExportStatus
  /** 失败原因（宿主原样返回，界面如实展示）。 */
  readonly error?: string
  /** 实际耗时秒数（宿主知道时才给）。 */
  readonly elapsedSeconds?: number
  readonly startedAt: string
  readonly updatedAt: string
}

/** `assets/size-report` 返回的条目（`A116`/B-11）：`sizeReport` 的 Top 项。 */
export interface AssetSizeEntry {
  readonly path: string
  readonly bytes: number
  /** 从未被任何时间轴引用。 */
  readonly unused?: boolean
}

/** `assets/size-report` 返回（`A116`/B-11）。 */
export interface AssetSizeReport {
  readonly totalBytes: number
  readonly topBytes: number
  /** Top N 占总量的比例（0–1）。 */
  readonly topShare: number
  readonly medianBytes: number
  readonly count: number
  readonly top: readonly AssetSizeEntry[]
}

/** `assets/duplicates` 的一个重复组（`A112`/B-11）。 */
export interface AssetDuplicateGroup {
  /** 内容相同的素材路径；第一个是建议保留的。 */
  readonly paths: readonly string[]
  /** 单份字节数。 */
  readonly bytes: number
  /** 建议保留的路径。 */
  readonly keep: string
  readonly reclaimableBytes: number
}

/** `assets/duplicates` 返回（`A112`/B-11）。 */
export interface AssetDuplicatesReport {
  readonly groups: readonly AssetDuplicateGroup[]
  readonly reclaimableBytes: number
  readonly hashedFiles: number
  readonly skippedFiles: number
}

/** `assets/project-stats` 返回的一个项目（`A132`/B-11）。 */
export interface AssetProjectStat {
  readonly projectId: string
  readonly name: string
  readonly assets: number
  readonly bytes: number
  /** 被时间轴引用到的字节。 */
  readonly usedBytes: number
  readonly timelines: number
}

/** `assets/project-stats` 返回（`A132`/B-11）。 */
export interface AssetProjectStats {
  readonly totalBytes: number
  readonly projects: readonly AssetProjectStat[]
  readonly topShare: number
}

/** 音色：网关预设音色，或本机复刻（克隆）出来的音色。 */
export interface VoiceProfile {
  readonly id: string
  readonly name: string
  readonly languages?: string[]
  readonly gender?: 'female' | 'male' | 'neutral'
  /** `system` = 网关预设；`clone` = 本机复刻（id 形如 `mmxvc_…`）。 */
  readonly kind?: 'system' | 'clone'
  /** 复刻音色使用的 TTS 模型。 */
  readonly model?: string
  /** 复刻样本来源名。 */
  readonly source?: string
  readonly createdAt?: string
}

/** 语音可用性（`voice/status`）。 */
export interface VoiceStatus {
  readonly available: boolean
  readonly provider: string
  readonly reason?: string
  readonly voices: readonly VoiceProfile[]
  readonly defaultVoice?: string
  readonly model?: string
  /** 克隆使用的模型（`speech-2.8-hd` 等）。 */
  readonly cloneModel?: string
  /** 生效的网关基地址（排查「端点没部署」用）。 */
  readonly baseURL?: string
  /** 超过该字数建议改走异步端点（0 = 不自动切换）。 */
  readonly asyncThresholdChars?: number
}

/** 一次合成结果（`voice/synthesize`）。 */
export interface SpeechAudioView {
  readonly audioPath: string
  readonly bytes: number
  readonly durationMs: number
  /** true = 时长按字数估算（没探测到真实时长）。 */
  readonly durationEstimated: boolean
  readonly contentType: string
  readonly format: string
  readonly model: string
  readonly voiceId: string
  readonly notes?: readonly string[]
}

/** 合成请求（同步与异步共用）。 */
export interface VoiceSynthesizeInput {
  readonly text: string
  readonly voiceId?: string
  readonly model?: string
  /** 语速倍数 0.5–2。 */
  readonly speed?: number
  /** 音调倍数 0.5–2（仅 MiniMax 系模型生效）。 */
  readonly pitch?: number
  /** 音量 0–2（仅 MiniMax 系模型生效）。 */
  readonly volume?: number
  /** 语气指令，如「用温柔的语气，语速稍慢」。 */
  readonly instruction?: string
  readonly responseFormat?: 'mp3' | 'wav' | 'pcm' | 'flac' | 'ogg' | 'aac'
  /** 多人对话/音效参考音频地址。 */
  readonly references?: ReadonlyArray<{ readonly audioUrl: string }>
}

/** 语音克隆结果（`voice/clone`）。 */
export interface VoiceCloneView {
  readonly voiceId: string
  readonly name: string
  readonly model: string
  readonly fileId: string | number
  readonly voice: VoiceProfile
}

/** 长文本异步任务（`voice/synthesize-async` / `voice/async-status`）。 */
export interface VoiceTaskView {
  readonly taskId: string
  readonly status: 'submitted' | 'running' | 'succeeded' | 'failed'
  readonly model: string
  readonly audio?: SpeechAudioView
  readonly error?: string
  readonly notes?: readonly string[]
}

/** 一条配音行（与字幕片段一一对应）。 */
export interface DubLineView {
  readonly clipId: string
  readonly text: string
  readonly chars: number
  readonly slotMs: number
  readonly estimatedMs: number
  readonly warning?: string
}

/** 配音计划（`voice/plan`，零花费）。 */
export interface DubPlanView {
  readonly lines: readonly DubLineView[]
  readonly totalChars: number
  readonly estimatedMs: number
  readonly warnings: readonly string[]
}

/** 模型能力卡（`B-6`，`models/catalog` 下发；字段只用于展示，不参与生成逻辑）。 */
export interface ModelCardView {
  readonly id: string
  readonly name: string
  readonly family: string
  readonly kinds: readonly ('image' | 'video' | 'audio')[]
  readonly strength: string
  readonly costTier: 'low' | 'medium' | 'high'
  readonly duration?: { readonly minSec: number; readonly maxSec: number; readonly customizable: boolean; readonly note?: string }
  readonly aspectRatios: readonly string[]
  readonly resolutions?: readonly string[]
  /** 视频类：计费系数（宿主目录下发；未登记时卡片显示占位）。 */
  readonly coefficient?: string
  /** 官方定价页链接（宿主目录下发；「和官方定价一致：」后渲染成可点击链接）。 */
  readonly officialPricingUrl?: string
  readonly resolutionPricing?: readonly {
    readonly resolution: string
    readonly outputPerSec: number
    readonly inputPerSec: number
  }[]
  readonly clipPricing?: {
    readonly noVideoNote?: string
    readonly withVideoNote?: string
    readonly noVideo: readonly {
      readonly resolution: string
      readonly perClip: number
      readonly perSec: number
    }[]
    readonly withVideo: readonly {
      readonly resolution: string
      readonly min: number
      readonly max: number
    }[]
  }
  readonly imagePricing?: readonly {
    readonly scene: string
    readonly resolution: string
    readonly price: number
  }[]
  readonly audioPricing?: readonly {
    readonly item: string
    readonly price: number
    readonly unit: string
  }[]
  readonly features: {
    readonly textToVideo?: { readonly supported: boolean; readonly note?: string }
    readonly imageToVideo: boolean
    readonly firstLastFrame: { readonly supported: boolean; readonly note?: string }
    readonly multiFrame: { readonly supported: boolean; readonly note?: string }
    readonly referenceVideo: { readonly supported: boolean; readonly note?: string }
    readonly audio: { readonly supported: boolean; readonly note?: string }
    readonly image?: {
      readonly textToImage: { readonly supported: boolean; readonly note?: string }
      readonly imageToImage: { readonly supported: boolean; readonly note?: string }
      readonly multiReference: { readonly supported: boolean; readonly note?: string }
    }
    readonly video?: {
      readonly textToVideo: { readonly supported: boolean; readonly note?: string }
      readonly imageToVideo: { readonly supported: boolean; readonly note?: string }
      readonly multiReference: { readonly supported: boolean; readonly note?: string }
      readonly referenceVideo: { readonly supported: boolean; readonly note?: string }
      readonly audio: { readonly supported: boolean; readonly note?: string }
      readonly firstLastFrame: { readonly supported: boolean; readonly note?: string }
    }
  }
  readonly promptTips: readonly string[]
  readonly verified: boolean
  /** 服务商目录自动补出的卡：能力信息尚未登记。 */
  readonly unregistered?: boolean
}

/** 多比例切片的一条结果（`B-5`，`timelines/render-ratios`）：比例与实导尺寸。 */
export interface RatioSlice {
  readonly ratio: string
  readonly width: number
  readonly height: number
}

/** 多比例切片的整体返回（`B-5`）：各比例一次导出（只编码，不重新生成）。 */
export interface RenderRatioResult {
  readonly slices: readonly RatioSlice[]
  readonly jobs: readonly RenderJob[]
  readonly warnings: readonly string[]
}

/** 一键流水线里被显式匹配上的物料（`B-18`，`matchedResources` 回显）。 */
export interface PipelineMatchedResource {
  readonly name: string
  readonly resourceId: string
  readonly kind: string
}

/** 融合生图裁剪框（归一化 0..1，`B-3`）。 */
export interface ComposeCropView {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 一键流水线入参（`P0-2`）：剧本 + 可选编排参数。 */
export interface PipelineRunInput {
  readonly projectId: string
  readonly script: string
  /** 物料生成模式（`B2`）：图生视频 / 文生视频 / 视频生视频（复刻，不经过生图）。 */
  readonly mode?: PipelineMode
  readonly shots?: number
  readonly imageModel?: string
  readonly videoModel?: string
  readonly ratio?: string
  readonly duration?: number
  /**
   * 逐镜时长覆盖（秒，`B5`）：用户在「生成分镜」里逐条改过的每镜时长，
   * 下标与分镜一一对应；缺项 / 非正数由宿主回落到 `duration`。
   */
  readonly shotDurations?: readonly number[]
  /**
   * 参考视频（`B2`）：路径 / URL，**仅** `video-to-video` 使用，
   * 落在视频节点的 `referenceVideo` 参数上（与画布同名参数一致）。
   */
  readonly referenceVideo?: string
  readonly strictResources?: boolean
  readonly styleNote?: string
  /** 显式指定物料资源 id（`B-18`）：给了就按指定资源编排，缺 id 仍走剧本自动匹配。 */
  readonly resourceIds?: readonly string[]
  /** `B-20`：用于拆分镜的文本模型（服务商路由键）；与 `model` 成对出现才启用，缺省走规则拆解。 */
  readonly provider?: string
  /** `B-20`：用于拆分镜的文本模型 id。 */
  readonly model?: string
  /** `B-20`：增强分镜提示词的导演技能 id（缺省不叠加技能；`skillIds` 存在时以它为准）。 */
  readonly skillId?: string
  /** 多技能叠加：按注入顺序排列的导演技能 id，第一条为主。 */
  readonly skillIds?: readonly string[]
}

/** 一键流水线编排结果（已落库的工作流 + 诊断）。 */
export interface PipelineResult {
  readonly workflowId: string
  readonly name: string
  readonly mode: string
  readonly shots: number
  readonly nodes: number
  readonly warnings: readonly string[]
  readonly missingResources: readonly string[]
  /** 实际匹配上的物料（`B-18` 回显；旧宿主不返回时客户端不渲染该区）。 */
  readonly matchedResources?: readonly PipelineMatchedResource[]
  /**
   * 逐镜明细（`B5`：镜号 / 本镜时长 / 画面提示词 / 视频提示词），界面据此做「可编辑分镜」。
   * 字段名不叫 `shots`：那个历史上是**分镜数**（number），不能占用。
   * 旧宿主不返回时客户端用同一个纯函数 `planPipeline` 在本地补一份（口径一致）。
   */
  readonly shotDetails?: readonly PipelineShot[]
  /** `B-20`：分镜是文本模型拆的还是规则拆的（旧宿主不返回时不展示来源）。 */
  readonly source?: 'model' | 'rules'
  /** `B-20`：模型拆出的实体库（局部重拆时原样回传）。 */
  readonly entities?: StoryboardEntityLibraryView
}

/** 一次模型目录探测的结果（与服务商 API 同源，失败如实给原因）。 */
/** `outputs/reveal` 的结果：失败时带上路径与原因，界面让用户手动打开。 */
export interface RevealResultView {
  readonly ok: boolean
  readonly path: string
  readonly reason?: string
}

/** `publish/package` 的结果：只写小文本文件，大产物用绝对路径引用。 */
export interface PublishPackageView {
  readonly packageDir: string
  readonly files: readonly { readonly kind: string, readonly path: string }[]
  readonly missing: readonly string[]
}

/** `publish/open-studio` 的结果：只打开平台预设白名单 URL。 */
export interface OpenStudioView {
  readonly ok: boolean
  readonly url: string
  readonly reason?: string
}

/** `publish/browser-assist-status` 的结果：只读探测宿主 browserUse 服务（不代表当前 Session 已 attach）。 */
export interface BrowserAssistStatusView {
  readonly servicePresent: boolean
  readonly providerName?: string
  readonly recommendation: 'ready' | 'no-provider' | 'no-service'
}

/** `publish/cdp-status` 的结果：专用浏览器 CDP 直连状态与已打开页面。 */
export interface PublishCdpStatusView {
  readonly reachable: boolean
  readonly endpoint: string
  readonly targets: readonly { readonly id: string, readonly title: string, readonly url: string }[]
  readonly reason?: string
}

/** `publish/one-click-status` 的结果：实时阶段进度与可取消状态。 */
export interface OneClickProgressView {
  readonly jobId: string
  readonly platform: string
  readonly phase: string
  readonly status: 'running' | 'ok' | 'skipped' | 'blocked'
  readonly percent: number
  readonly steps: readonly { readonly key: string, readonly status: 'ok' | 'skipped' | 'blocked', readonly detail?: string }[]
  readonly detail?: string
  readonly aborted: boolean
  readonly finished: boolean
}

/** `publish/one-click` 的结果：直连 CDP 执行后的结构化状态。 */
export interface OneClickPublishView {
  readonly status: 'published' | 'awaiting-user' | 'failed'
  readonly jobId?: string
  readonly platform: string
  readonly pageUrl?: string
  readonly postUrl?: string
  readonly fields?: Readonly<Record<string, string>>
  readonly steps: readonly { readonly key: string, readonly status: 'ok' | 'skipped' | 'blocked', readonly detail?: string }[]
  readonly stopReason?: string
  readonly fallbackText?: string
}

/** `timelines/cover-candidates` 的结果：候选封面帧。 */
export interface CoverCandidateView {
  readonly atMs: number
  readonly url: string
  readonly path: string
}

export interface CoverCandidatesView {
  readonly frames: readonly CoverCandidateView[]
  readonly approximate?: boolean
  readonly reason?: string
}

export interface ModelRegistryProbeView {
  readonly attemptedAt: string
  readonly ok: boolean
  readonly ids: readonly string[]
  readonly reason?: string
}

/** 单张卡片的实时可用性（`models/catalog` 的 `live.targets`）。 */
export interface ModelLiveStatusView {
  readonly status: 'available' | 'missing' | 'unknown'
  readonly detail?: string
}

/** `models/catalog` 的完整响应：静态卡片 + 实时可用性。 */
export interface ModelCatalogView {
  readonly cards: readonly ModelCardView[]
  readonly consistencyIssues: readonly string[]
  /**
   * 生效默认模型（宿主解析：配置显式值 → 服务商内置默认）。
   * 界面用它回答"不选模型时会用哪个"，而不是只显示一个「自动」。
   * 宿主未下发时缺省（界面就不显示默认名，也不编造）。
   */
  readonly defaults?: { readonly image?: string; readonly video?: string; readonly resolution?: string }
  /** 宿主未装配探测能力时缺省。 */
  readonly live?: {
    readonly probe: ModelRegistryProbeView
    readonly targets: Readonly<Record<string, ModelLiveStatusView>>
    /** 服务商 `/models` 的原样目录（含文本/语音等）；旧宿主可能不下发。 */
    readonly models?: readonly ModelProviderEntryView[]
  }
}

/** 服务商目录里的一个模型（模型详情原样展示用）。 */
export interface ModelProviderEntryView {
  readonly id: string
  readonly name: string
  readonly kind: 'image' | 'video' | 'text' | 'audio' | 'other'
}

/** 文本模型选项（剧本模块的「模型」选择器；来自宿主 `ctx.llm`）。 */
export interface TextModelOption {
  /** 服务商路由键（请求时原样回传）。 */
  readonly provider: string
  /** 服务商显示名（分组用）。 */
  readonly providerName: string
  /** 模型 id（请求时原样回传）。 */
  readonly id: string
  /** 模型显示名。 */
  readonly name: string
}

/** 文本模型目录：成功的服务商合并成一张表，失败的服务商单独报告。 */
export interface TextModelCatalog {
  readonly models: readonly TextModelOption[]
  readonly failures: ReadonlyArray<{ readonly provider: string; readonly message: string }>
}

/** 自动拆段的入参：剧本可显式给（未必已自动保存），模型与默认值来自模块级选择。 */
export interface SplitEpisodeInput {
  readonly episodeId: string
  /** 文本模型的服务商路由键。 */
  readonly provider: string
  /** 文本模型 id。 */
  readonly model: string
  /** 剧本正文；缺省用集记录里已保存的剧本。 */
  readonly script?: string
  /** 目标段数（1–40）；不填走模型/规则自定。规则模式按句数均分到该段数。 */
  readonly segments?: number
  /** 新分段继承的图片模型。 */
  readonly imageModel?: string
  /** 新分段继承的视频模型。 */
  readonly videoModel?: string
  /** 新分段继承的导演 Skill。 */
  readonly skillId?: string
  /** 多技能叠加：新分段继承的技能 id 列表，第一条为主。 */
  readonly skillIds?: readonly string[]
}

/** 自动拆段的结果：新建的分段与最新集记录。 */
export interface SplitEpisodeResult {
  readonly episode: EpisodeRecord
  readonly created: readonly SegmentRecord[]
}

/** 生成剧本后的资产自动富化：只产文本、不出图。 */
export interface EnrichEpisodeAssetsInput {
  readonly projectId: string
  /** 参与提取与引用回填的集（生成剧本后传本次落库的全部集）。 */
  readonly episodeIds: readonly string[]
  readonly provider: string
  readonly model: string
  /** 只跑哪几类；缺省 role / scene / costume / prop。 */
  readonly categories?: readonly ('role' | 'scene' | 'costume' | 'prop')[]
  /** 多技能叠加：按顺序注入的制作技能 id，第一条为主；`skillId` 仅作旧字段兼容。 */
  readonly skillIds?: readonly string[]
  readonly skillId?: string
}

export interface EnrichEpisodeAssetsResult {
  /** 本次新建的资源（`prompt` 为写进 note 的提示词文本，空串表示生成失败）。 */
  readonly resources: ReadonlyArray<{
    readonly id: string
    readonly name: string
    readonly kind: string
    readonly prompt: string
  }>
  /** 成功生成提示词的资源数。 */
  readonly prompts: number
  /** 被补上引用的镜头数。 */
  readonly linkedShots: number
  /** 失败原因（单类提取或单条提示词失败），不阻断其余实体。 */
  readonly warnings: readonly string[]
  /** 本次实际注入的技能与正文摘要（无技能时缺省）。 */
  readonly usedSkillIds?: readonly string[]
  readonly skillDigest?: string
}

/** 剧本结构生成：一段剧本或一句话创意 → 集 → 分段 → 分镜。 */
export interface GenerateEpisodesInput {
  readonly projectId: string
  /** 落在哪一集：缺省时整批新建；给了就把第一集写进它，其余仍新建。 */
  readonly episodeId?: string
  /** 已写好的剧本；空串表示让模型按 `brief` 先写剧本。 */
  readonly script?: string
  /** 一句话创意：剧本为空时由模型写成剧本。 */
  readonly brief?: string
  /** 文本模型的服务商路由键与模型 id；缺省时只用规则拆已有剧本。 */
  readonly provider?: string
  readonly model?: string
  /** 集数 / 每集分段数 / 每段分镜数。 */
  readonly episodes?: number
  readonly segments?: number
  readonly shots?: number
  /** 每镜时长（秒）。 */
  readonly shotDurationSec?: number
  /**
   * 单集目标时长（秒）：给了就按「时长 ÷ 每镜秒数」反推镜数，
   * 并要求全集合计镜头时长贴近它（±10%）。缺省表示不按时长约束。
   */
  readonly episodeTargetSec?: number
  /** 新分段继承的图片 / 视频模型与导演 Skill。 */
  readonly imageModel?: string
  readonly videoModel?: string
  /** 旧字段：单技能 id，仅在 `skillIds` 未提供时生效。 */
  readonly skillId?: string
  /** 多技能叠加：按顺序注入的制作技能 id，第一条为主；上限 3 条，超出报错。 */
  readonly skillIds?: readonly string[]
}

/** 剧本结构生成的结果：受影响集的完整记录（含新分段与分镜）与富化警告。 */
export interface GenerateEpisodesResult {
  readonly episodes: readonly EpisodeRecord[]
  /** 生成时资产自动富化的警告（选了模型才富化；没选模型会提示跳过原因）。 */
  readonly warnings?: readonly string[]
  /** 本次实际注入的技能与正文摘要（无技能时缺省），用于复现与界面提示。 */
  readonly usedSkillIds?: readonly string[]
  readonly skillDigest?: string
}

/** 两阶段批量生成：传给界面的任务快照类型（与宿主 records 保持一致）。 */
export interface GenerationJobView {
  readonly id: string
  readonly projectId: string
  readonly scriptHash: string
  readonly status: 'preparing' | 'running' | 'reviewing' | 'completed' | 'cancelled'
  /** 建任务时锁定的文本模型：逐集生成与断点续跑都用它。 */
  readonly provider?: string
  readonly model?: string
  readonly slices: readonly { readonly no: number; readonly title: string }[]
  readonly items: readonly {
    readonly no: number
    readonly status: 'pending' | 'running' | 'succeeded' | 'failed'
    readonly episodeId?: string
    readonly error?: string
    /** 非致命的局部降级告警（个别块已按规则补齐），成功也如实显示。 */
    readonly warning?: string
    readonly attempts: number
  }[]
  readonly review?: readonly { readonly no: number; readonly passed: boolean; readonly issues: readonly string[] }[]
  /** 建任务时全局富化的非致命警告，前端如实显示但不阻断逐集生成。 */
  readonly warnings?: readonly string[]
}

/** 批量任务输入：剧本由界面整本传入，宿主按标记切片。 */
export interface GenerationJobInput {
  readonly projectId: string
  readonly script: string
  readonly provider?: string
  readonly model?: string
  readonly skillId?: string
  /** 当前选中的集：宿主只在它是空壳时才把第一集填进去，避免留下无用的「第0集」。 */
  readonly episodeId?: string
  /** 已确认的分集表（无「第 N 集」标记时由 AI 分集得到）；宿主按它切正文，不再依赖标记。 */
  readonly outlines?: readonly { readonly title: string }[]
}

/** 自动取数：让文本模型按剧本推荐集 / 每集段 / 每段分镜数。 */
export interface SuggestEpisodeCountsInput {
  readonly script: string
  readonly brief?: string
  readonly provider: string
  readonly model: string
}

/** 步一：剧本 / 一句话创意 → 分集表（不落库，界面改完再逐集展开）。 */
export interface OutlineEpisodesInput {
  readonly projectId?: string
  /** 已有剧本；按原文划集，不改写剧情。 */
  readonly script?: string
  /** 一句话创意：剧本为空时由模型先想分集表。 */
  readonly brief?: string
  /** 期望集数；缺省按剧情自动（模型）或按字数（规则兜底）。 */
  readonly episodes?: number
  readonly provider?: string
  readonly model?: string
  /** 旧字段：单技能 id，仅在 `skillIds` 未提供时生效。 */
  readonly skillId?: string
  /** 多技能叠加：按顺序注入的制作技能 id，第一条为主。 */
  readonly skillIds?: readonly string[]
}

/** 步一结果：分集表与来源（模型 / 规则兜底）。 */
export interface OutlineEpisodesResult {
  /** 分集表，按集序排列；不落库，可改后再展开。 */
  readonly episodes: readonly EpisodeOutlineItem[]
  /** 规则兜底 / 技能跳过等非致命提示。 */
  readonly warnings: readonly string[]
  /** `model` = 模型产出；`rules` = 按原文规则切分（只填标题与梗概）。 */
  readonly source: 'model' | 'rules'
  readonly usedSkillIds?: readonly string[]
  readonly skillDigest?: string
}

/** 节奏体检入参：`episodeId` 缺省检查整个项目。 */
export interface RhythmCheckInput {
  readonly projectId: string
  readonly episodeId?: string
  /** 提示文案语言（由界面按当前 locale 透传）。 */
  readonly locale?: 'zh' | 'en'
}

/** 模型推荐的三级数量（已夹取到合法区间）。 */
export interface EpisodeCountSuggestion {
  readonly episodes: number
  readonly segments: number
  readonly shots: number
}

/** 剧本实体提取的分区：角色 / 场景 / 道具·服装。 */
export type ExtractCategoryInput = ExtractCategory

/** 剧本实体提取：从当前集剧本里挑出可入库的候选（角色 / 场景 / 道具·服装）。 */
export interface ExtractEntitiesInput {
  /** 剧本原文（调用方保证非空）。 */
  readonly script: string
  /** 提取分区，对应剧本生成页的三个提取标签页。 */
  readonly category: ExtractCategoryInput
  /** 文本模型：提取必须走模型，没有模型不使用这条。 */
  readonly provider: string
  readonly model: string
  /** 用户针对本分区写的提取提示词（Skill token 已由客户端清理）。 */
  readonly instructions?: string
  /** 选中的 Skill：宿主把它的提示词并入提取要求。 */
  readonly skillId?: string
  readonly skillIds?: readonly string[]
}

/** 提取结果：同名已去重、条数已截断。 */
export interface ExtractEntitiesResult {
  readonly items: readonly ExtractItem[]
  /** 技能被跳过等非阻断说明。 */
  readonly warnings?: readonly string[]
}

/** 技能包导出参数（`P2-2`）。 */
export interface SkillPackExportInput {
  /** 只打包这些技能 id；缺省 = 全部用户技能（+ `includeBuiltins` 时的内置技能）。 */
  readonly skillIds?: readonly string[]
  /** 是否把内置技能也打进包（内置是插件自带，默认不带）。 */
  readonly includeBuiltins?: boolean
  /** 顺带打包这个项目的工作流模板与该项目的提示词。 */
  readonly projectId?: string
  readonly name?: string
  readonly version?: string
  /** 作者署名（可选）：写进包里随文件走，导入方能看到"谁整理的"。 */
  readonly author?: string
}

/** 技能包的输入源：桌面壳给路径，网页给 base64。 */
export interface SkillPackSourceInput {
  readonly path?: string
  readonly base64?: string
  /** 目标项目：没有它就导不了包里的工作流模板。 */
  readonly projectId?: string
}

/** 导出结果。 */
export interface SkillPackExportView {
  readonly path: string
  readonly bytes: number
  readonly checksum: string
  readonly name: string
  readonly version: string
  /** 实际写进包的署名（没填就没有这个字段）。 */
  readonly author?: string
  readonly skills: number
  readonly prompts: number
  readonly workflows: number
}

/** 导入结果：写进去几条、哪些生成了副本、哪些被拒（带原因）。 */
export interface SkillPackImportView {
  readonly skills: number
  readonly prompts: number
  readonly workflows: number
  readonly copied: readonly string[]
  readonly rejected: readonly { readonly path: string; readonly reason: string }[]
}

/** 云端散条技能（B6）：宿主只回元数据，正文留在宿主缓存里供单条导入。 */
export interface CloudSkillDefinitionView {
  readonly slug: string
  readonly kind: SkillKind
  readonly name: string
  readonly description: string
  readonly version: string
  readonly origin: string
  readonly labels: readonly string[]
  readonly sourceUrl?: string
}

/** 单条导入回执：`copied` 表示云端 id 在本地已存在，落的是副本。 */
export interface CloudSkillDefinitionImportView {
  readonly skill: SkillRecord
  readonly copied: boolean
}

/** 云端包拉取结果：本地落了多少 + 远端那份包的元信息 + 是否记下了订阅。 */
export interface CloudSkillPackSyncView {
  readonly imported: SkillPackImportView
  readonly pack: {
    readonly name: string
    readonly version: string
    readonly checksum: string
    readonly skills: number
    readonly prompts: number
    readonly workflows: number
  }
  /** 导入成功后是否把订阅记到了云端（B4）；失败不影响已导入的技能。 */
  readonly subscribed: boolean
  readonly subscribeError?: string
}

/** 投稿结果（B5）：投出去的是一份待审包，不是已经进团队库的资产。 */
export interface CloudSkillSubmitView {
  readonly submission: {
    readonly id: string
    readonly slug: string
    readonly name: string
    readonly version: string
    readonly status: string
    readonly counts: { readonly skills: number; readonly prompts: number; readonly workflows: number }
  }
  /** 包里被拒收的条目（不拦整包，原样带回来告诉用户）。 */
  readonly rejected: readonly { readonly path: string; readonly reason: string }[]
}

/**
 * 一份投稿的全文（B5 审核用）。
 *
 * 技能与提示词带正文（审核人要判断内容质量），工作流只给规模——画布 JSON 太大，
 * 面板里也看不出好坏，真要看得去 www 后台。
 */
export interface CloudSkillSubmissionView {
  readonly pack: {
    readonly id: string
    readonly slug: string
    readonly name: string
    readonly version: string
    readonly visibility: string
    readonly status?: string
    readonly reviewNote?: string
    readonly selfReviewed?: boolean
  }
  readonly counts: { readonly skills: number; readonly prompts: number; readonly workflows: number }
  readonly skills: readonly {
    readonly kind: string
    readonly name: string
    readonly description: string
    readonly prompt: string
  }[]
  readonly prompts: readonly { readonly name: string; readonly text: string }[]
  readonly workflows: readonly { readonly name: string; readonly nodes: number; readonly edges: number }[]
}

/** 审核 / 晋升之后的包状态回执（只带变了的字段）。 */
export interface CloudSkillReviewView {
  readonly pack: {
    readonly id: string
    readonly slug: string
    readonly name: string
    readonly version: string
    readonly visibility: string
    readonly status?: string
    readonly reviewNote?: string
  }
}

/** 宿主下发的提示词辅助 skill 选项。 */
export interface PromptSkillOption {
  readonly name: string
  readonly description: string
  /** 该 skill 服务的媒体类型（图片 / 视频）。 */
  readonly mediaMode: 'image' | 'video'
}

export interface WorkbenchApi {
  /** Host facts (version, provider, output directory). */
  health: () => Promise<WorkbenchHealth>
  /** `update/check`：npm 上有没有比本机新的版本（`force` 跳过宿主缓存）。 */
  checkUpdate: (force?: boolean) => Promise<PluginUpdateStatus>
  /** `auth/health`：凭证缝是否可用、登录态、余额、Key 末四位与服务商清单。 */
  authHealth: () => Promise<AuthHealthValue>
  /** `auth/login`：账号登录并自动开通/复用 Key（明文只留在宿主）。 */
  authLogin: (input: { readonly email: string, readonly password: string, readonly turnstileToken?: string }) => Promise<AuthLoginValue>
  /** `auth/logout`：清会话并撤销本插件写入的 Key。 */
  authLogout: () => Promise<{ readonly success: true }>
  /** `auth/profile`：刷新账号资料（余额 / Key 末四位）。 */
  authProfile: () => Promise<AuthProfileValue>
  /** `auth/set-key`：把已有 Key 写进凭证缝（本地模型可只保存接口地址）。 */
  authSetKey: (input: { readonly apiKey: string, readonly provider?: AuthProvider, readonly test?: boolean, readonly baseUrl?: string }) => Promise<AuthSetKeyValue>
  /** `auth/test-key`：只测连通性，不写盘。 */
  authTestKey: (input: { readonly apiKey?: string, readonly provider?: AuthProvider, readonly baseUrl?: string }) => Promise<AuthTestKeyValue>
  /** `auth/key-state`：某个服务商的脱敏 Key 状态。 */
  authKeyState: (provider?: AuthProvider) => Promise<AuthKeyState>
  /** `auth/set-endpoint`：长期保存服务商接口根地址（如本地模型）。 */
  authSetEndpoint: (input: { readonly provider: AuthProvider, readonly baseUrl: string }) => Promise<AuthEndpointValue>
  /** `auth/reset`：恢复默认配置（清接口地址与已存 Key，不影响登录态）。 */
  authReset: (input?: { readonly provider?: AuthProvider }) => Promise<AuthResetValue>
  /** `auth/invite-link`：注册 / 邀请链接。 */
  authInviteLink: () => Promise<AuthInviteValue>
  /** Every project, newest first. */
  listProjects: () => Promise<ProjectRecord[]>
  /** Create a project from a user-supplied name. */
  createProject: (name: string) => Promise<ProjectRecord>
  /** `projects/cloud-list`：云端项目列表（带 clientKey，可反查远端 id）。 */
  listCloudProjects: () => Promise<readonly CloudProject[]>
  /** `projects/cloud-create`：按 (owner, clientKey) 幂等建云端项目。 */
  createCloudProject: (input: { readonly name: string; readonly clientKey: string }) => Promise<CloudProject>
  /** `projects/cloud-pull`：拉最新 syncJson；modified=false 表示 304；exactRevision=true 精确取历史版本。 */
  pullCloudProjectSync: (input: {
    readonly projectId: string
    readonly revision?: number
    readonly exactRevision?: boolean
  }) => Promise<ProjectCloudPullView>
  /** `projects/cloud-push`：提交 syncJson；冲突抛 `WorkbenchRpcError('SYNC_CONFLICT')`。 */
  pushCloudProjectSync: (input: {
    readonly projectId: string
    readonly baseRevision: number
    readonly contentHash: string
    readonly summary: unknown
    readonly syncJson: string
  }) => Promise<ProjectCloudPushView>
  /** `projects/cloud-revisions`：最近 10 条版本摘要（不含正文）。 */
  listCloudProjectRevisions: (projectId: string) => Promise<readonly CloudProjectRevision[]>
  /** `projects/cloud-members`：owner 添加 editor/viewer。 */
  addCloudProjectMember: (input: {
    readonly projectId: string
    readonly email: string
    readonly role: string
  }) => Promise<CloudProjectMember>
  /** `projects/cloud-media-list`：云端成片列表 + 网页端只读页面地址。 */
  listCloudProjectMedia: (projectId: string) => Promise<ProjectCloudMediaView>
  /** `projects/cloud-media-upload`：把 outputs 里的一个视频传成云端成片。 */
  uploadCloudProjectMedia: (input: {
    readonly projectId: string
    readonly path: string
    readonly revision?: number
  }) => Promise<CloudProjectMedia>
  /** `projects/cloud-media-delete`：删掉一条云端成片（DB 行 + 对象）。 */
  deleteCloudProjectMedia: (input: {
    readonly projectId: string
    readonly mediaId: string
  }) => Promise<boolean>
  /** `projects/cloud-local`：本地项目快照（syncJson/哈希/摘要），纯读、不写盘。 */
  buildCloudProjectSnapshot: (projectId: string) => Promise<LocalSyncSnapshot>
  /** `projects/cloud-base-read`：上次同步基线；`null` = 本机没有基线（≠ 远端版本 0）。 */
  readCloudProjectBase: (projectId: string) => Promise<SyncBaseRecord | null>
  /** `projects/cloud-base-save`：提交/拉取成功后落基线。 */
  saveCloudProjectBase: (input: {
    readonly projectId: string
    readonly revision: number
    readonly syncJson: string
    readonly contentHash?: string
  }) => Promise<boolean>
  /** `projects/duplicate`：本地复制项目（冲突「另存为新项目」，媒体文件不复制）。 */
  duplicateProject: (input: { readonly projectId: string; readonly name?: string }) => Promise<ProjectRecord>
  /** `projects/cloud-import`：把远端 syncJson 导入为新项目（结构导入，缺素材留占位）。 */
  importCloudProjectSync: (input: {
    readonly syncJson: string
    readonly nameSuffix?: string
  }) => Promise<PackageImportResult>
  /** `packages/inspect`：项目包只读预检（`A96`，不落地任何数据）。 */
  inspectProjectPackage: (packageDir: string, verifyFiles?: boolean) => Promise<PackageInspection>
  /** `packages/import`：导入项目包；`structure-only` 只导结构。 */
  importProjectPackage: (input: {
    readonly packageDir: string
    readonly mode?: 'merge' | 'structure-only'
  }) => Promise<PackageImportResult>
  /** Remove a project (records only; media files stay on disk). */
  removeProject: (id: string) => Promise<boolean>
  /** 全局素材库（缺省）或某个来源剧集的素材，最新在前。 */
  listAssets: (projectId?: string) => Promise<AssetRecord[]>
  /** Register an existing output file as an asset of a project. */
  attachAsset: (input: {
    projectId: string
    path: string
    kind: MediaKind
    bytes?: number
    provider?: string
    model?: string
    prompt?: string
  }) => Promise<{ asset: AssetRecord; created: boolean }>
  /** Remove one asset record. */
  removeAsset: (id: string, force?: boolean) => Promise<boolean>
  /**
   * 批量删除素材（`A-2`）：一次调用删多条（宿主单次 ≤200）。
   * 不存在的 id 与被引用的素材进 `skipped` 并带原因，不中断整批。
   */
  removeAssets: (input: {
    readonly ids: readonly string[]
    readonly force?: boolean
  }) => Promise<{ readonly removed: number; readonly skipped: readonly { readonly id: string; readonly reason: string }[] }>
  /** Rename a project. */
  renameProject: (id: string, name: string) => Promise<ProjectRecord>
  /** One project's resources, newest first (optionally one kind). */
  listResources: (projectId: string, kind?: ResourceKind) => Promise<ResourceRecord[]>
  /** 资源 + 分类清单（`B-7`）：界面做分类侧栏时用；`folder` 过滤空=未分类。 */
  listResourcesWithFolders: (projectId: string, kind?: ResourceKind, folder?: string) =>
    Promise<{ readonly resources: readonly ResourceRecord[]; readonly folders: readonly string[] }>
  /** Create a resource inside a project. */
  createResource: (input: {
    projectId: string
    kind: ResourceKind
    name: string
    note?: string
    /** 分类（`B-7`）：扁平文件夹名，空 = 未分类。 */
    folder?: string
    assetPath?: string
    /** 多张参考图（`A-3`）：首图视为底图；与 `assetPath` 同时给时以本字段为准。 */
    assetPaths?: readonly string[]
    /** 角色卡（P1）：身份 / 目标 / 秘密 / 与主角关系 / 反转身份，只有 role 资源用。 */
    roleCard?: RoleCard
    /** 轨迹资源（`motion-track`）的关键帧；宿主会校验时间递增与坐标范围。 */
    keyframes?: readonly MotionKeyframe[]
  }) => Promise<ResourceRecord>
  /** Remove one resource record. */
  removeResource: (id: string, force?: boolean) => Promise<boolean>
  /**
   * 改资源（`A153`/`A-3`）：改名 / 备注 / 参考图。
   * `assetPath: null` 清除单图；`assetPaths` 传数组=整组替换，`null`=清除；
   * 不传=保留。追加一张 = 读当前值 concat 后再传（客户端读写改写）。
   */
  updateResource: (input: {
    id: string
    name?: string
    note?: string
    /** 分类：字符串设置、`null` 清除、不传保留（`B-7`）。 */
    folder?: string | null
    assetPath?: string | null
    assetPaths?: readonly string[] | null
    /** 角色卡：整卡替换；`null` 清除；不传保留。 */
    roleCard?: RoleCard | null
    /** 轨迹关键帧：传数组整组替换，`null` 清除；不传保留。 */
    keyframes?: readonly MotionKeyframe[] | null
  }) => Promise<ResourceRecord>
  /** 批量登记素材（`A152`）：一次登记多条，避免 N 次往返。 */
  attachAssets: (input: {
    readonly projectId: string
    readonly items: readonly { readonly path: string; readonly kind?: string; readonly bytes?: number }[]
  }) => Promise<{ readonly created: number; readonly assets: readonly AssetRecord[] }>
  /** 从本地路径批量导入媒体并登记为项目素材（`A152`，文件会复制进 outputs）。 */
  importMedia: (input: {
    readonly projectId: string
    readonly paths: readonly string[]
  }) => Promise<{
    readonly imported: number
    readonly assets: readonly AssetRecord[]
    readonly skipped: readonly { readonly path: string; readonly reason: string }[]
  }>
  listTasks: (limit?: number, projectId?: string, episodeId?: string) => Promise<TaskRecord[]>
  /** 按 id 取一条任务（跟踪 `wait:false` 的宿主任务用）。 */
  getTask: (id: string) => Promise<TaskRecord | undefined>
  /** 剧集下的集；空剧集首次访问会自动补建第 0 集。 */
  listEpisodes: (projectId: string) => Promise<EpisodeRecord[]>
  /** 新建一集；集号冲突如实报错。 */
  createEpisode: (projectId: string, input?: EpisodeInput) => Promise<EpisodeRecord>
  /** 单集详情（含剧本、分段、分镜与两类引用）。 */
  getEpisode: (id: string) => Promise<EpisodeRecord>
  /** 修改集标题 / 备注 / 剧本。 */
  updateEpisode: (id: string, patch: EpisodePatch) => Promise<EpisodeRecord>
  /** 删除一集；有归属任务时需 `force`，只删元引用并保留下游文件。 */
  removeEpisode: (id: string, force?: boolean) => Promise<boolean>
  /** 重排集，集号重编为 1..n。 */
  reorderEpisodes: (projectId: string, order: readonly string[]) => Promise<EpisodeRecord[]>
  /** 集级资源库引用（只存 id）。 */
  episodeResources: (id: string, action: EpisodeRefAction, input?: EpisodeRefInput) => Promise<EpisodeResourceRef[]>
  /** 全局素材库引用（只存 id）。 */
  episodeAssets: (id: string, action: EpisodeRefAction, input?: EpisodeRefInput) => Promise<EpisodeAssetRef[]>
  /** 一集的分段，按顺序号排列。 */
  listSegments: (episodeId: string) => Promise<SegmentRecord[]>
  /** 新建分段。 */
  createSegment: (episodeId: string, input?: SegmentInput) => Promise<SegmentRecord>
  /** 修改分段；改 `order` 即移动位置。 */
  updateSegment: (id: string, patch: SegmentPatch) => Promise<SegmentRecord>
  /** 删除分段（同段分镜一并删除）。 */
  removeSegment: (id: string) => Promise<SegmentRecord>
  /** 可用的文本模型（剧本模块的「模型」选择器）；宿主未装配文本模型服务时如实报错。 */
  listTextModels: () => Promise<TextModelCatalog>
  /** 调文本模型把剧本拆成分段并落库（新建，不覆盖已有分段）。 */
  splitEpisode: (input: SplitEpisodeInput) => Promise<SplitEpisodeResult>
  /** 生成剧本结构：剧本/创意 → 集 → 分段 → 分镜（追加落库，不覆盖已有内容）。 */
  generateEpisodes: (input: GenerateEpisodesInput, signal?: AbortSignal) => Promise<GenerateEpisodesResult>
  /** 两阶段批量生成：建任务（切片 + 限时富化）。signal 用于取消超时前的富化等待。 */
  startGenerationJob: (input: GenerationJobInput) => Promise<GenerationJobView>
  /** 跑一集，完成立即落库；前端逐集调用直到没有 pending/failed。 */
  runGenerationJobStep: (input: { readonly jobId: string; readonly provider?: string; readonly model?: string; readonly retryNo?: number }, signal?: AbortSignal) => Promise<GenerationJobView['items'][number]>
  /** 后台跑完整个任务：宿主秒回 ack，异步循环逐集生成；前端轮询 status 看进度。 */
  runGenerationWorkerJob: (input: { readonly jobId: string; readonly provider?: string; readonly model?: string }) => Promise<{ readonly started: boolean; readonly jobId: string }>
  /** 读任务进度（断点续跑用）。 */
  getGenerationJob: (jobId: string) => Promise<GenerationJobView | undefined>
  /** 列出项目任务。 */
  listGenerationJobs: (projectId: string) => Promise<readonly GenerationJobView[]>
  /** 取消任务（当前集跑完后停止）。 */
  stopGenerationJob: (jobId: string) => Promise<GenerationJobView>
  /** 全部完成后机械校验。 */
  reviewGenerationJob: (jobId: string) => Promise<readonly { readonly no: number; readonly passed: boolean; readonly issues: readonly string[] }[]>
  /** 生成剧本后的资产自动富化：提取角色/场景/服装/道具 → 建资源写提示词 → 按分镜补引用（不出图）。 */
  enrichEpisodeAssets: (input: EnrichEpisodeAssetsInput, signal?: AbortSignal) => Promise<EnrichEpisodeAssetsResult>
  /** 自动取数：让文本模型按剧本推荐集 / 每集段 / 每段分镜数（不落库）。 */
  suggestEpisodeCounts: (input: SuggestEpisodeCountsInput) => Promise<EpisodeCountSuggestion>
  /** 分集表：剧本 / 一句话创意 → 分集表（标题 + 卡片，不落库；界面据此直接建集）。 */
  outlineEpisodes: (input: OutlineEpisodesInput) => Promise<OutlineEpisodesResult>
  /** 节奏体检：纯规则、零模型；`episodeId` 缺省检查整个项目。 */
  rhythmCheck: (input: RhythmCheckInput) => Promise<RhythmReport>
  /** 从剧本提取实体（角色 / 场景 / 道具·服装）：只返回候选，入库逐条走 `createResource`。 */
  extractEntities: (input: ExtractEntitiesInput) => Promise<ExtractEntitiesResult>
  /** 一集的分镜（按分段归属）。 */
  listStoryboards: (episodeId: string) => Promise<StoryboardRecord[]>
  /** 单组分镜。 */
  getStoryboard: (id: string) => Promise<StoryboardRecord>
  /** 保存分镜：无 `id` 新建、有 `id` 整组替换。 */
  saveStoryboard: (input: StoryboardInput) => Promise<StoryboardRecord>
  /** 删除一组分镜。 */
  removeStoryboard: (id: string) => Promise<StoryboardRecord>
  /** 技能库列表；`kind` 缺省列出两库。 */
  listSkills: (kind?: SkillKind, enabledOnly?: boolean) => Promise<SkillRecord[]>
  /** 提示词辅助 skill 列表（三个内置 skill + DSH skills 服务可用时由宿主下发）。 */
  listPromptSkills: () => Promise<readonly PromptSkillOption[]>
  /** 单条技能。 */
  getSkill: (id: string) => Promise<SkillRecord>
  /** 新建 / 修改一条用户技能（内置只读）。 */
  saveSkill: (input: {
    readonly id?: string
    readonly kind: SkillKind
    readonly name: string
    readonly description?: string
    readonly prompt: string
  }) => Promise<SkillRecord>
  /** 从本地路径或 https URL 导入技能（.json / .zip / 目录）。 */
  importSkill: (input: { readonly kind: SkillKind; readonly source: string }) => Promise<SkillRecord>
  /** 启用 / 禁用技能（内置也可禁用）。 */
  toggleSkill: (id: string, enabled: boolean) => Promise<SkillRecord>
  /** 删除用户技能（内置只读）。 */
  removeSkill: (id: string) => Promise<boolean>
  /** 在文件管理器里打开技能目录。 */
  revealSkill: (id: string) => Promise<RevealResultView>
  /** 把技能 / 提示词 / 工作流模板打包成一份 JSON（`P2-2`）。 */
  exportSkillPack: (input: SkillPackExportInput) => Promise<SkillPackExportView>
  /** 预检技能包：条数、同 id 冲突、被拒条目、校验和（不落地）。 */
  inspectSkillPack: (input: SkillPackSourceInput) => Promise<SkillPackInspection>
  /** 导入技能包：同 id 生成副本，坏条目逐条拒收（返回计划里的计数与拒收原因）。 */
  importSkillPack: (input: SkillPackSourceInput) => Promise<SkillPackImportView>
  /** 列出 www 云端技能库里当前登录用户可见的包（B3）。 */
  listCloudSkillPacks: () => Promise<readonly CloudPackSummary[]>
  /** 列出云端未打包的散条技能（B6）：宿主按登录态缓存，正文不进界面。 */
  listCloudSkillDefinitions: (input?: { readonly force?: boolean }) => Promise<readonly CloudSkillDefinitionView[]>
  /** 按 slug 导入一条云端技能（B6）：同 id 生成副本，不覆盖本地改过的版本。 */
  importCloudSkillDefinition: (input: { readonly slug: string }) => Promise<CloudSkillDefinitionImportView>
  /** 拉取一个云端包并在本地拼包导入；同 id 生成副本，不覆盖用户改过的版本（B3）。 */
  syncCloudSkillPack: (input: {
    readonly id: string
    readonly version?: string
    readonly projectId?: string
  }) => Promise<CloudSkillPackSyncView>
  /** 我的订阅清单（B4）：云端当前版本 + 内容指纹，用于标记"已订阅 / 有更新"。 */
  listCloudSkillSubscriptions: () => Promise<readonly CloudSubscription[]>
  /** 我加入的团队（B5）：投稿时选目标团队。 */
  listCloudSkillTeams: () => Promise<readonly CloudTeam[]>
  /** 把一份技能包投进团队待审区（B5）：只上传，不改本地库。 */
  submitCloudSkillPack: (input: {
    readonly teamId: number
    readonly path?: string
    readonly base64?: string
    readonly slug?: string
  }) => Promise<CloudSkillSubmitView>
  /** 某团队的待审 / 已驳回投稿（B5）：团队成员才看得到。 */
  listCloudSkillSubmissions: (input: { readonly teamId: number }) => Promise<readonly CloudPackSummary[]>
  /** 取一份投稿的全文供审核（B5）：待审包的条目是作者私有内容，只有这条路径读得到。 */
  getCloudSkillSubmission: (id: string) => Promise<CloudSkillSubmissionView>
  /** 通过 / 驳回一份投稿（B5）：驳回必须写意见。 */
  reviewCloudSkillSubmission: (input: {
    readonly packId: string
    readonly decision: 'approve' | 'reject'
    readonly note?: string
  }) => Promise<CloudSkillReviewView>
  /** 把已通过的团队包晋升进官方库（B5）：仅平台管理员，其他人由服务端拒绝。 */
  promoteCloudSkillPack: (input: { readonly packId: string }) => Promise<CloudSkillReviewView>
  /** 导出单集（剧本 + 分段 + 分镜 + 引用素材副本）到输出目录。 */
  exportEpisode: (episodeId: string) => Promise<EpisodeExportResult>
  /**
   * 导出编剧协作包（分集表 / 人物小传 / 场景表 / 连续性清单 Markdown）到输出目录。
   * 纯文本、零模型：缺失字段写占位，不阻断创作。
   */
  exportScreenplay: (projectId: string) => Promise<ScreenplayExportResult>
  /** 导入单集清单，在目标剧集下新建一集（不覆盖现有集）。 */
  importEpisode: (input: { readonly projectId: string; readonly base64: string }) => Promise<EpisodeImportResult>
  /** 把本集分镜同步成固定的工作流文档（幂等）。 */
  syncEpisodeWorkflow: (episodeId: string) => Promise<WorkflowRecord>
  /** 反向同步：把画布上改过的分镜字段回写剧本，返回改动镜头数。 */
  syncShotFields: (workflowId: string) => Promise<number>
  /**
   * 在飞生成快照（`F3`）：宿主取消表里还活着的生成，带 `startedAt`。
   * 生成进度条没有百分比时，用它算"已用时"（`生成中 · 12s`）。
   */
  listRunningTasks: () => Promise<RunningGeneration[]>
  /** 后台任务列表（文本 / 媒体 / 文件云同步）；宿主账本，切页/刷新后仍可读。 */
  listBackgroundJobs: (filter?: {
    readonly projectId?: string
    readonly statuses?: readonly BackgroundJobStatus[]
    readonly limit?: number
  }) => Promise<readonly BackgroundJobSummary[]>
  /** 单条后台任务（断点续看 / 任务中心点开）。 */
  getBackgroundJob: (id: string) => Promise<BackgroundJobRecord | undefined>
  /** 取消一个排队中或运行中的后台任务。 */
  cancelBackgroundJob: (id: string) => Promise<boolean>
  /** 重试一个失败 / 已取消的后台任务（新建一条，保留旧记录）。 */
  retryBackgroundJob: (id: string) => Promise<BackgroundJobRecord | undefined>
  /**
   * 工作台内直接生成（`A145`）：图片走同步；视频建议 `wait:false`，
   * 立刻拿 `taskId` 再轮询 `listTasks`，生成中可用 `cancelTask` 取消。
   *
   * `F2`：`images` 为**按序**多参考图（首图=底图，其余=风格/脸部参考）；
   * 传了 `images` 就**不要**再传 `image`（工具侧 `image` 优先，会盖掉整组）。
   * `G4`：`media` 为视频参考素材序列（尾帧/参考视频），`realPerson` 为真人勾选透传。
   * `B-4`：`continuation: true` 为显式「续写」意图（必须有参考视频，宿主校验，不静默降级）。
   */
  generateMedia: (input: {
    readonly mediaMode: 'image' | 'video'
    readonly prompt: string
    readonly projectId?: string
    readonly size?: string
    readonly model?: string
    readonly image?: string
    readonly images?: readonly string[]
    readonly media?: readonly MediaReference[]
    readonly realPerson?: boolean
    readonly duration?: number
    readonly aspectRatio?: string
    readonly resolution?: string
    readonly wait?: boolean
    /** 提示词辅助 skill：只认显式选择；缺省表示不加载任何技能。 */
    readonly promptSkill?: string
    /** 显式续写（`B-4`）：紧接参考视频往后拍；缺参考视频时宿主响亮报错。 */
    readonly continuation?: boolean
    /** 集归属（集重构 M2）：就地生成时把任务挂到集 / 分段 / 镜头。 */
    readonly episodeId?: string
    readonly segmentId?: string
    readonly shotId?: string
    /** 发起面（切回页面后把宿主任务重新挂回对应界面的依据）。 */
    readonly origin?: string
    /** 批量提交批次标识（同一批的统计/取消按它归组）。 */
    readonly batchId?: string
  }) => Promise<MediaGenerateResult>
  /**
   * 融合生图（`G3`/`A-4`）：把选中的角色/场景/物品**资源 id**连同提示词交宿主，
   * 由宿主解析各自参考图、缺图降级为纯文生、拼装后生成并登记素材。
   * 端点未落地时这里会抛错——界面如实展示，不伪造成功。
   */
  composeMedia: (input: {
    readonly projectId: string
    readonly prompt: string
    /** 选中创作资源的 id（角色/场景/物品混排，宿主按各自主键拼装参考图与描述）。 */
    readonly resourceIds: readonly string[]
    /** 姿态预设 id（`B-3`，如 standing/sitting/walking/fighting/looking-up…）。 */
    readonly pose?: string
    /** 镜头类别 id（`B-3`，如 wide/medium/closeup/high-angle/low-angle/overhead…）。 */
    readonly lens?: string
    /** 追加风格约束（`B-3`）。 */
    readonly styleNote?: string
    /** 场景裁剪（`B-3`）：归一化坐标，裁的是选中的场景参考图（裁剪图会替换原图送模型）。 */
    readonly cropScene?: ComposeCropView
    readonly size?: string
    readonly model?: string
  }) => Promise<ComposeMediaResult>
  /** 模型能力卡（`B-6`）：选型建议 + 能力矩阵；`consistencyIssues` 非空说明卡片与运行时能力漂移。 */
  modelsCatalog: (options?: { readonly refresh?: boolean }) => Promise<ModelCatalogView>
  /** 默认值编辑器的白名单：编辑弹层打开时现取，避免只靠 health 那一次快照。 */
  defaultsOptions: () => Promise<WorkbenchOptions>
  /** 多比例切片（`B-5`）：一条成片按多种画幅各导出一次（只编码，不重新生成）。 */
  renderRatioSlices: (input: {
    readonly timelineId: string
    readonly ratios: readonly string[]
    readonly priority?: number
  }) => Promise<RenderRatioResult>
  /**
   * 提示词提取（`G1`/`A-5`）：图片 / 视频路径 → 结构化提示词（风格/主体/材质/细节）。
   * 传 `provider`+`model` 时由该文本模型提取；不可用时宿主返回清晰错误，界面如实展示。
   */
  extractPrompt: (input: {
    /** 本地图片 / 视频路径；与 url 二选一。 */
    readonly path?: string
    /** 视频 URL（平台链接经 video-downloader，直链直接下载）；与 path 二选一。 */
    readonly url?: string
    readonly skillId?: string
    readonly skillIds?: readonly string[]
    /** 提取要点与大纲；为空时用内置口径。 */
    readonly instructions?: string
    readonly provider?: string
    readonly model?: string
    /** rea-video 深度逆向（视频）：先跑本地 CLI 取证，再输出 Markdown 报告；没装 CLI 时模型同口径分析。 */
    readonly reaVideo?: boolean
  }, signal?: AbortSignal) => Promise<ExtractedPrompt>
  /**
   * 提示词生成（`A-5` 补充）：给一个主体名（角色 / 场景 / 道具）+ 可选说明，
   * 让文本模型写出可直接出图的定妆提示词。返回纯文本，落库由调用方决定。
   */
  generatePrompt: (input: {
    readonly subject: string
    readonly kind?: string
    readonly note?: string
    readonly instructions?: string
    readonly skillId?: string
    readonly skillIds?: readonly string[]
    readonly provider?: string
    readonly model?: string
  }) => Promise<{ readonly text: string; readonly warnings?: readonly string[] }>
  /** 逐秒关键帧提示词：只生成文本与下游视频节点核心 Prompt，不生成图片。 */
  generateFramePrompts: (input: {
    readonly durationSec: number
    readonly imagePrompt: string
    readonly videoPrompt?: string
    readonly shotSize?: string
    readonly lighting?: string
    readonly camera?: string
    readonly dialogue?: string
    readonly sound?: string
    readonly roles?: readonly string[]
    readonly scenes?: readonly string[]
    readonly props?: readonly string[]
    readonly trajectories?: readonly string[]
    readonly skillId?: string
    readonly skillIds?: readonly string[]
    readonly provider?: string
    readonly model?: string
  }) => Promise<{
    readonly frames: readonly { readonly second: number; readonly framePrompt: string }[]
    readonly finalPrompt: string
    readonly source: 'llm' | 'rule'
    readonly warnings: readonly string[]
  }>
  /**
   * 快速创建：按导演技能把提示词改写一遍。只返回纯文本，
   * 真正的生成仍由调用方另发 generateMedia。
   */
  rewriteMediaPrompt: (input: {
    readonly prompt: string
    readonly skillId: string
    readonly skillIds?: readonly string[]
    readonly mediaMode: 'image' | 'video'
    readonly provider?: string
    readonly model?: string
  }) => Promise<{ readonly text: string }>
  /** 剧本 → 分镜表（`A-7`）。传 `provider`+`model` 时走文本模型四步拆解（`B-20`）。 */
  planStoryboard: (input: {
    projectId: string
    script: string
    shots?: number
    provider?: string
    model?: string
    /** 选中的导演 Skill：宿主的 storyboard/plan 已支持，客户端此前漏传导致选了不生效。 */
    skillId?: string
    skillIds?: readonly string[]
  }) => Promise<StoryboardPlan>
  /** 局部重拆（`B-20`）：只重写指定的一镜，其余镜头原样保留。 */
  replanStoryboard: (input: {
    script: string
    index: number
    shots: readonly StoryboardShot[]
    provider?: string
    model?: string
    entities?: StoryboardEntityLibraryView
    skillId?: string
    skillIds?: readonly string[]
  }) => Promise<{ shots: readonly StoryboardShot[]; warnings?: readonly string[] }>
  /**
   * 导入剧本文件（`B-20`）：txt / md / docx / pdf，由宿主解析成纯文本。
   * 浏览器上传交 `fileName` + `base64`（没有真实路径）；本地路径仍可用 `path`。
   */
  importScript: (input: { readonly path?: string; readonly fileName?: string; readonly base64?: string }) => Promise<ImportedScriptView>
  /** 提示词库列表（`A-5`）；`episodeId` 只取本集提示词。 */
  listPrompts: (filter?: { readonly projectId?: string; readonly episodeId?: string }) => Promise<PromptRecord[]>
  /** 存入/更新一条提示词（`A-5`）。 */
  savePrompt: (input: {
    readonly id?: string
    readonly name: string
    readonly text: string
    readonly category?: string
    readonly source?: 'manual' | 'extract' | 'template'
    readonly tags?: readonly string[]
    readonly projectId?: string
    readonly episodeId?: string
  }) => Promise<PromptRecord>
  /** 删除一条提示词（`A-5`）。 */
  removePrompt: (id: string) => Promise<boolean>
  /**
   * 导出历史（`A-11` `exports/list`）：按项目可查，新的在前。
   * 宿主单次最多 200 条、缺省 50 条；`projectId` 缺省查全部项目。
   */
  listExports: (input?: { readonly projectId?: string; readonly limit?: number }) => Promise<ExportRecord[]>
  /** 记录一次导出尝试（`A-11` `exports/record`）：初始状态 `queued`。 */
  recordExport: (input: { readonly projectId: string; readonly timelineId: string }) => Promise<ExportRecord>
  /** 更新导出尝试的状态/产物/失败原因/耗时（`A-11` `exports/update`）。 */
  updateExport: (input: {
    readonly id: string
    readonly status?: ExportStatus
    readonly outputPath?: string
    readonly bytes?: number
    readonly error?: string
    readonly elapsedSeconds?: number
  }) => Promise<ExportRecord>
  /**
   * 在系统文件管理器里定位某条导出的产物并选中它（`exports/reveal`）。
   * 失败时如实返回路径与原因，界面让用户手动打开父目录。
   */
  revealExport: (id: string) => Promise<RevealResultView>
  /** Probe ffmpeg (availability, version, encoders); `path` checks a specific copy. */
  probeFfmpeg: (path?: string) => Promise<FfmpegProbe>
  /** `assets/probe`：探测素材真实时长/分辨率，入轨时回填 `durationMs`。 */
  probeAsset: (path: string) => Promise<AssetProbeView>
  /** 写运行时默认值覆盖（`R-CFG-2`）：与 composer 的 settings 走同一条路（留空 = 清除覆盖，水印开关为布尔）。 */
  saveDefaults: (patch: Record<string, string | number | boolean | null>) => Promise<void>
  /** 资源使用记录（`R-QCK-3`）：资源库据此显示「被哪些素材用过」。 */
  listResourceUsage: (options?: { resourceId?: string; projectId?: string }) => Promise<ResourceUsageRecord[]>
  /** Start rendering a timeline into an mp4 (returns the job to poll). */
  renderTimeline: (timelineId: string, projectId?: string, options?: TimelineExportOptions) => Promise<RenderJob>
  /**
   * 审片包（`P2-3` L1 本地侧）：起一个**代理档位**渲染任务（长边 640 / 800k / 帧率沿用），
   * 并在成片旁落同名 `.srt` 与 `<基名>.review.json`。
   *
   * 只写本地 outputs，**不上传、不需要账号**——`review` 是清单内容（锚点 + 已有评论），
   * 客户端拿它算角标，别指望它带网络信息。返回的任务按 `listRenders` 轮询。
   */
  reviewExport: (timelineId: string) => Promise<{ readonly render: RenderJob; readonly review: ReviewManifest }>
  /**
   * 读这条时间轴上保存的审片评论（时间轴角标用）。
   *
   * 读不出来时客户端按「还没有评论」处理——评论丢了不该连带时间轴打不开。
   */
  listReviewNotes: (timelineId: string) => Promise<readonly ReviewNote[]>
  /**
   * 导入评审人带回来的评论（`P2-3` L1）。
   *
   * 校验在宿主做（用**当前时间轴**重算锚点），客户端只传原文：桌面壳给 `path`，
   * 网页壳读不到本地文件，把内容以 `base64` 塞进载荷。返回里带 `rejected`
   * （每条带下标与原因），界面必须如实点名，不许静默少几条。
   */
  importReviewNotes: (input: {
    timelineId: string
    path?: string
    base64?: string
  }) => Promise<ReviewNoteImport>
  /**
   * 整份写回这条时间轴的评论（本地「标记已处理 / 撤销」用）。
   *
   * 宿主按当前时间轴时长校验时间码与形状，形状不对就**报错**而不是静默丢：
   * 整份覆盖时悄悄少几条，等于替用户删了评审意见。
   */
  saveReviewNotes: (timelineId: string, notes: readonly ReviewNote[]) => Promise<readonly ReviewNote[]>
  /**
   * 把已导出的审片包传上服务器，换一条发给评审人的链接（`P2-3` L1 服务端那一半）。
   *
   * 不是「导出 + 上传」两步合一：渲染与上传失败原因完全不同（编码 vs 网络），
   * 分开之后断网也能导出、上传失败还能拿三件套手工发。`renderId` 缺省 = 最近一次完成的审片包。
   */
  reviewUpload: (input: {
    timelineId: string
    renderId?: string
    baseUrl?: string
  }) => Promise<{
    readonly share: ReviewShare
    readonly shares: readonly ReviewShare[]
    readonly reviewUrl: string
    readonly uploadedBytes: number
    readonly subtitleUploaded: boolean
    readonly notesImported: number
    readonly notesSkipped: readonly { readonly index: number; readonly reason: string }[]
    /** 宿主如实报的偏差（如「渲染时的清单已不在，锚点按当前时间轴重算」），界面要点名。 */
    readonly warnings: readonly string[]
  }>
  /** 这条时间轴发出去过的审片链接（新的在前）：界面重开还能再发一次，不必重传。 */
  listReviewShares: (timelineId: string) => Promise<readonly ReviewShare[]>
  /** Export jobs, newest first. */
  listRenders: (projectId?: string) => Promise<RenderJob[]>
  /** Cancel a running export. */
  cancelRender: (renderId: string) => Promise<boolean>
  /** One project's timeline documents, newest first. */
  listTimelines: (projectId: string) => Promise<TimelineRecord[]>
  /** Create or update a timeline document. */
  saveTimeline: (input: {
    id?: string
    projectId: string
    name?: string
    tracks: unknown
    frameRate?: number
    burnSubtitles?: boolean
    exportFormat?: TimelineRecord['exportFormat']
    normalizeLoudness?: boolean
  }) => Promise<TimelineRecord>
  /** Remove one timeline document. */
  removeTimeline: (id: string) => Promise<boolean>
  /** `A86` 整条复制为副本：片段 id 重新生成、素材共享不复制文件、名字自动去重（原时间轴不动）。 */
  duplicateTimeline: (input: { timelineId: string; name?: string }) => Promise<TimelineRecord>
  /** 导出预设（内置 + 自定义）：导出条展示与应用。 */
  listExportPresets: () => Promise<readonly ExportPresetView[]>
  /** 新建/覆盖自定义导出预设；传 id 表示更新（宿主找不到会明确报错）。 */
  saveExportPreset: (input: {
    id?: string
    name: string
    width: number
    height: number
    frameRate: number
    bitrateKbps?: number
  }) => Promise<ExportPresetView>
  /** 删除一个自定义导出预设；内置预设删不掉（宿主返回 false）。 */
  removeExportPreset: (id: string) => Promise<boolean>
  /**
   * 导出前体检（`A84` + `F-64`）：结构问题、体积/耗时预估、素材浪费；
   * 传 `qc: true` 再扫一遍素材内容（黑屏 / 长静音 / 削波）。质检只是建议，不阻断导出。
   */
  preflightTimeline: (timelineId: string, options?: { qc?: boolean, locale?: 'zh' | 'en' }) => Promise<TimelinePreflightView>
  /**
   * 检测一段音频的节拍（`P1` BGM 卡点）：宿主用 ffmpeg 解码后回 BPM 与第一拍相位，
   * 不落库——拍点由界面写回轨道（`beatGrid`）。
   */
  detectBeats: (input: { assetPath: string }) => Promise<{ bpm: number; offsetMs: number; confidence: number }>
  /** One project's workflow documents, newest first. */
  listWorkflows: (projectId: string) => Promise<WorkflowRecord[]>
  /** Create or update a workflow document. */
  saveWorkflow: (input: {
    id?: string
    projectId: string
    name?: string
    nodes: unknown
    edges: unknown
  }) => Promise<WorkflowRecord>
  /** Remove one workflow document. */
  removeWorkflow: (id: string) => Promise<boolean>
  /** Merge duplicate asset records; returns how many were removed. */
  compactAssets: () => Promise<number>
  /**
   * Start a run of the stored workflow. `only` limits the run to those nodes.
   * `exactOnly=true` runs exactly those nodes (「只跑这个节点」); the default also runs
   * their downstream (the retry semantic). Without `only` the whole graph runs.
   */
  runWorkflow: (workflowId: string, only?: readonly string[], exactOnly?: boolean) => Promise<WorkflowRunRecord>
  /** 一键流水线：把剧本编排成工作流（只落库、不起跑）。`signal` 取消后宿主会中断模型调用。 */
  composePipeline: (input: PipelineRunInput, signal?: AbortSignal) => Promise<PipelineResult>
  /** 一键流水线：编排并立刻起跑（剧本 → 分镜 → 生图 → 生视频）。 */
  /**
   * 语音转写（`P1-6`）：把一段音视频里的人声转成带时间码的字幕。
   * 宿主负责抽 16k 单声道 wav，再交转写服务；`cues` 为空时要如实提示。
   */
  transcribeMedia: (input: {
    /** 相对 outputs 的路径（或已登记素材的路径）。 */
    readonly path: string
    readonly language?: string
    readonly model?: string
    /** 专有名词纠错提示词。 */
    readonly prompt?: string
    /** `P1-6` 文本后处理；不传则原样返回（向后兼容）。 */
    readonly textClean?: SubtitleTextCleanOptions
  }) => Promise<TranscriptionView>
  /** 语音可用性：未配置凭证时 `available: false` + 可读原因。 */
  voiceStatus: () => Promise<VoiceStatus>
  /** 从时间轴字幕生成配音计划（零花费；只读）。 */
  voicePlan: (timelineId: string) => Promise<{ plan: DubPlanView; voice: VoiceStatus }>
  /** 同步合成一段语音（落盘到 outputs/）。 */
  voiceSynthesize: (input: VoiceSynthesizeInput) => Promise<{ audio: SpeechAudioView }>
  /** 长文本合成：宿主提交并轮询到落盘，整段作为后台任务执行。 */
  voiceSynthesizeWait: (input: VoiceSynthesizeInput) => Promise<{ audio: SpeechAudioView }>
  /**
   * 语音克隆：上传样本（`audioPath` 宿主路径或 `audioBase64` 浏览器上传）复刻成音色。
   * @param input - 样本与可选的音色名/试听文本。
   */
  voiceClone: (input: {
    readonly audioPath?: string
    readonly audioBase64?: string
    readonly filename?: string
    readonly voiceId?: string
    readonly name?: string
    readonly text?: string
    readonly model?: string
  }) => Promise<{ clone: VoiceCloneView }>
  /** 提交长文本异步合成任务。 */
  voiceSubmitAsync: (input: VoiceSynthesizeInput) => Promise<{ task: VoiceTaskView }>
  /** 查询长文本异步任务（成功时音频已落盘）。 */
  voiceAsyncStatus: (input: { taskId: string; text?: string }) => Promise<{ task: VoiceTaskView }>
  runPipeline: (input: PipelineRunInput) => Promise<{ pipeline: PipelineResult; run: WorkflowRunRecord }>
  /** Run records for a project (optionally one workflow), newest first. */
  listRuns: (projectId: string, workflowId?: string) => Promise<WorkflowRunRecord[]>
  /** Cancel a running workflow run. */
  cancelRun: (runId: string) => Promise<boolean>
  /** Retry only the failed nodes of a run. */
  retryRun: (runId: string) => Promise<WorkflowRunRecord>
  /** Cancel one running generation (aborts the provider call). */
  cancelTask: (id: string) => Promise<boolean>
  /** File a recorded generation into a project. */
  assignTask: (id: string, projectId: string) => Promise<TaskRecord>
  /** B-11 素材库体检：Top N/总量/中位数/占比，标注是否未使用（`assets/size-report`）。 */
  assetSizeReport: (topN?: number) => Promise<AssetSizeReport>
  /** 在系统文件管理器里打开本地产物目录（不删除任何东西）。 */
  revealOutputs: () => Promise<RevealResultView>
  /** B-11 内容去重：按大小分组 sha256，给建议保留项与可回收字节（`assets/duplicates`）。 */
  assetDuplicates: (maxHashFiles?: number) => Promise<AssetDuplicatesReport>
  /** B-11 项目统计：素材数/总字节/被引用字节/时间轴数，按占用降序（`assets/project-stats`）。 */
  assetProjectStats: () => Promise<AssetProjectStats>
  /** Newest media files under the output directory. */
  listOutputs: (limit?: number) => Promise<OutputFile[]>
  /** `P2-5` 发布记录独立账本（按项目/时间轴过滤，新的在前）。 */
  listPublishRecords: (input?: { projectId?: string, timelineId?: string }) => Promise<PublishRecord[]>
  savePublishRecord: (record: PublishRecord) => Promise<PublishRecord>
  removePublishRecord: (recordId: string) => Promise<boolean>
  /** 整理发布就绪包（只写文案/说明/manifest，不复制 mp4）。 */
  buildPublishPackage: (input: {
    recordId: string
    timelineId?: string
    platform?: string
    copy?: PublishCopy
    files?: readonly { readonly kind: string, readonly path: string }[]
    exits?: readonly PublishExitKind[]
    destDir?: string
    /** `P2-5.4` 宿主 Agent 交接元数据（写进 `package-manifest.json.publishDesk`）。 */
    publishDesk?: {
      readonly coverAtMs?: number
      readonly slices?: readonly string[]
      readonly plannedAt?: string
      readonly readiness?: { readonly required: readonly string[], readonly recommended: readonly string[] }
      readonly assist?: {
        readonly mode?: 'prefill-only' | 'auto-publish'
        readonly authorizedAt?: string
        readonly status?: string
      }
    }
  }) => Promise<PublishPackageView>
  /** 唤起系统默认浏览器打开平台创作页（白名单 URL）。 */
  openPublishStudio: (platform: string) => Promise<OpenStudioView>
  /** 只读探测宿主 browser-use 服务与 provider（不代表当前会话已 attach）。 */
  browserAssistStatus: () => Promise<BrowserAssistStatusView>
  /** 只读探测专用浏览器 CDP 端点与页面列表（方案 C 一键发布）。 */
  publishCdpStatus: (endpoint?: string) => Promise<PublishCdpStatusView>
  /** 一键发布：插件直连 CDP 完成上传/回填/代点并返回结构化结果。 */
  oneClickPublish: (input: {
    readonly jobId?: string
    readonly recordId?: string
    readonly platform: string
    readonly videoPath: string
    readonly copy: PublishCopy
    readonly allowPublish: boolean
    readonly authorizedAt?: string
    readonly coverAtMs?: number
    readonly plannedAt?: string
    readonly endpoint?: string
    readonly locale?: 'zh' | 'en'
  }) => Promise<OneClickPublishView>
  /** 查询一键发布实时阶段进度（面板进度条轮询）。 */
  oneClickStatus: (jobId?: string) => Promise<OneClickProgressView | undefined>
  /** 请求在下一个安全点停止一键发布（绝不点终态发布按钮）。 */
  oneClickCancel: (jobId?: string) => Promise<{ stopped: boolean }>
  /** 抽取候选封面帧（缺省 0.5s / 25% / 50% / 75%）。 */
  coverCandidates: (timelineId: string, atMs?: readonly number[]) => Promise<CoverCandidatesView>
  /** 诊断快照：版本、数据规模、渲染队列、输出占用、近错。 */
  getDiagnostics: () => Promise<WorkbenchDiagnostics>
  /** 数据完整性巡检（`A104`）：只读报告悬空引用与孤儿记录，不修复。 */
  checkIntegrity: () => Promise<IntegrityReport>
}

/**
 * 宿主返回的失败不再只剩一句 message：云同步的 409 要靠 code 分支，
 * details 里带的是只读差异素材（current.syncJson + yours.summary）。
 */
export class WorkbenchRpcError extends Error {
  readonly code?: string
  readonly details?: Record<string, unknown>

  constructor(message: string, code?: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'WorkbenchRpcError'
    if (code !== undefined) this.code = code
    if (details !== undefined) this.details = details
  }
}

/** `projects/cloud-pull`：304 与「远端空项目」必须分开表达。 */
export interface ProjectCloudPullView {
  readonly modified: boolean
  readonly snapshot?: CloudSyncSnapshot
}

/** `projects/cloud-push`：服务端递增后的 revision。 */
export interface ProjectCloudPushView {
  readonly revision: number
}

/** `projects/cloud-media-list`：云端成片 + 网页端只读页面地址（由宿主拼）。 */
export interface ProjectCloudMediaView {
  readonly media: readonly CloudProjectMedia[]
  /** 形如 `https://www.threevideo.com/projects/<云项目id>`；空串表示宿主没给出。 */
  readonly webUrl: string
}

/** 409 的 details 形状由宿主钉死，这里只声明，不重复解析。 */
export type ProjectCloudConflictDetails = { readonly conflict: ProjectSyncConflictView }

/**
 * Build the API over a client connection.
 * @param connection - the client connection handle (`ctx.get('connection')`).
 * @returns the typed API.
 */
/** 分镜兜底回写的最大并发：既避免旧版本兼容回写打爆宿主写盘，又不至于一次只发一条。 */
const BACKFILL_CONCURRENCY = 4

export function createWorkbenchApi(connection: ConnectionHandle): WorkbenchApi {
  /** 轮询后台任务状态的间隔（毫秒）。宿主在跑，客户端只是读账本，不需要更密。 */
  const BACKGROUND_POLL_MS = 700

  /** 打个原始端点（不经过后台任务包装；后台端点自身也走这里）。 */
  async function rawCall<T>(endpoint: string, payload: unknown = {}, signal?: AbortSignal): Promise<T> {
    const result = await connection.rpc.call(WORKBENCH_RPC_CHANNEL, endpoint, payload, signal)
    if (!result.ok) {
      const error = result.error as { code?: string; message?: string; details?: Record<string, unknown> } | undefined
      throw new WorkbenchRpcError(error?.message ?? `workbench ${endpoint} failed`, error?.code, error?.details)
    }
    return result.value as T
  }

  /** 睡一会儿；页面切换/标签隐藏都不影响宿主任务，这里只是客户端读取节奏。 */
  function sleep(ms: number): Promise<void> {
    return new Promise(resolve => { setTimeout(resolve, ms) })
  }

  /**
   * 等一个后台任务终态。只读宿主账本；支持显式 abort（用户取消动作），
   * 组件卸载本身不会走到这里——调用方不要把 unmount 的 signal 传进来。
   */
  async function waitBackgroundJob<T>(jobId: string, signal?: AbortSignal): Promise<T> {
    let failures = 0
    // 显式读一次：TS 的控制流会把 `aborted` 收窄成 false 后不再放宽，这里每轮重新问。
    const aborted = (): boolean => signal?.aborted === true
    for (;;) {
      if (aborted()) {
        await rawCall('background/cancel', { id: jobId }).catch(() => undefined)
        // R5：message 保持中文兜底，code 供 UI 层按语言翻译（client-error-locale.ts）
        throw new WorkbenchRpcError('后台任务已取消', 'BACKGROUND_JOB_CANCELLED')
      }
      let job: BackgroundJobRecord | undefined
      try {
        job = (await rawCall<{ job: BackgroundJobRecord | undefined }>('background/get', { id: jobId }, signal)).job
        failures = 0
      } catch (error) {
        if (aborted()) {
          await rawCall('background/cancel', { id: jobId }).catch(() => undefined)
          throw error
        }
        failures += 1
        if (failures >= 10) throw error
        await sleep(BACKGROUND_POLL_MS)
        continue
      }
      if (job === undefined) throw new WorkbenchRpcError('后台任务不存在（可能已被清理）', 'BACKGROUND_JOB_MISSING')
      if (job.status === 'succeeded') return job.result as T
      if (job.status === 'failed') {
        throw new WorkbenchRpcError(job.error ?? '后台任务失败', job.errorCode ?? 'BACKGROUND_JOB_FAILED', job.errorDetails)
      }
      if (job.status === 'cancelled') {
        throw new WorkbenchRpcError(job.error ?? '后台任务已取消', job.errorCode ?? 'BACKGROUND_JOB_CANCELLED', job.errorDetails)
      }
      await sleep(BACKGROUND_POLL_MS)
    }
  }

  /**
   * 对白名单里的长端点：先提交成宿主后台任务再等结果。
   *
   * 页面卸载 / 网络瞬断都不会取消宿主任务；只有调用方显式 abort 才取消。
   * 哪些方法是长任务由每个 API 方法自己声明（调用点写着 `callBackground`），
   * 客户端不再背一份端点清单；宿主仍按白名单复核。
   */
  async function callBackground<T>(endpoint: string, payload: unknown = {}, signal?: AbortSignal): Promise<T> {
    const job = await rawCall<{ job: BackgroundJobRecord }>('background/submit', { endpoint, payload })
    return await waitBackgroundJob<T>(job.job.id, signal)
  }

  /** 普通（短）端点：直接调用。 */
  async function call<T>(endpoint: string, payload: unknown = {}, signal?: AbortSignal): Promise<T> {
    return await rawCall<T>(endpoint, payload, signal)
  }

  /**
   * 集记录里的分镜字段兜底。旧版宿主落库时没有六字段（或给了 null），
   * 界面属性框会全空；读回时补齐，用户看到的永远是可编辑的结构化字段。
   */
  function normalizeEpisode(episode: EpisodeRecord): EpisodeRecord {
    return {
      ...episode,
      storyboards: episode.storyboards.map(storyboard => ({
        ...storyboard,
        shots: storyboard.shots.map(shot => withShotFieldFallback(shot)),
      })),
    }
  }

  /**
   * 宿主直接落库的分镜（剧生成 / 集生成）也要把兜底字段写回去，工作流才拿得到提示词。
   * 只对真正有变化的表发保存，且**限制并发**（`BACKFILL_CONCURRENCY`）：宿主旧版本缺字段时
   * 几十上百张表一次性并发回写会放大成整文档写盘风暴。单条失败不抛——这步是收尾补全，
   * 不该让"剧本已生成"显示成 Failed to fetch。
   * @returns 保存失败的分镜数；0 表示全部成功。
   */
  async function backfillEpisodeShots(episodes: readonly EpisodeRecord[]): Promise<number> {
    const pending: Array<Record<string, unknown>> = []
    for (const episode of episodes) {
      for (const storyboard of episode.storyboards) {
        const shots = storyboard.shots.map(shot => withShotFieldFallback(shot))
        if (shots.every((shot, index) => shot === storyboard.shots[index])) continue
        pending.push({
          id: storyboard.id,
          episodeId: episode.id,
          segmentId: storyboard.segmentId,
          ...storyboard.skillId === undefined ? {} : { skillId: storyboard.skillId },
          shots,
        })
      }
    }
    if (pending.length === 0) return 0
    let failed = 0
    let cursor = 0
    const worker = async (): Promise<void> => {
      while (cursor < pending.length) {
        const entry = pending[cursor]!
        cursor += 1
        try {
          await call('storyboards/save', entry)
        } catch {
          failed += 1
        }
      }
    }
    await Promise.all(Array.from(
      { length: Math.min(BACKFILL_CONCURRENCY, pending.length) },
      () => worker(),
    ))
    return failed
  }

  return {
    health: () => call<WorkbenchHealth>('health'),
    checkUpdate: force => call<PluginUpdateStatus>('update/check', force === true ? { force: true } : {}),
    authHealth: () => call<AuthHealthValue>('auth/health'),
    authLogin: input => call<AuthLoginValue>('auth/login', input),
    authLogout: () => call<{ success: true }>('auth/logout'),
    authProfile: () => call<AuthProfileValue>('auth/profile'),
    authSetKey: input => call<AuthSetKeyValue>('auth/set-key', input),
    authTestKey: input => call<AuthTestKeyValue>('auth/test-key', input),
    authKeyState: provider => call<AuthKeyState>('auth/key-state', provider === undefined ? {} : { provider }),
    authSetEndpoint: input => call<AuthEndpointValue>('auth/set-endpoint', input),
    authReset: input => call<AuthResetValue>('auth/reset', input ?? {}),
    authInviteLink: () => call<AuthInviteValue>('auth/invite-link', {}),
    listProjects: async () => (await call<{ projects: ProjectRecord[] }>('projects/list')).projects,
    createProject: async name => (await call<{ project: ProjectRecord }>('projects/create', { name })).project,
    listCloudProjects: async () => (await call<{ projects: readonly CloudProject[] }>('projects/cloud-list', {})).projects,
    createCloudProject: async input =>
      (await call<{ project: CloudProject }>('projects/cloud-create', input)).project,
    pullCloudProjectSync: input => callBackground<ProjectCloudPullView>('projects/cloud-pull', input),
    pushCloudProjectSync: input => callBackground<ProjectCloudPushView>('projects/cloud-push', input),
    listCloudProjectRevisions: async projectId =>
      (await call<{ revisions: readonly CloudProjectRevision[] }>('projects/cloud-revisions', { projectId })).revisions,
    addCloudProjectMember: async input =>
      (await call<{ member: CloudProjectMember }>('projects/cloud-members', input)).member,
    listCloudProjectMedia: async projectId =>
      call<ProjectCloudMediaView>('projects/cloud-media-list', { projectId }),
    uploadCloudProjectMedia: async input =>
      (await callBackground<{ media: CloudProjectMedia }>('projects/cloud-media-upload', input)).media,
    deleteCloudProjectMedia: async input =>
      (await callBackground<{ deleted: boolean }>('projects/cloud-media-delete', input)).deleted,
    buildCloudProjectSnapshot: async projectId =>
      (await call<{ snapshot: LocalSyncSnapshot }>('projects/cloud-local', { projectId })).snapshot,
    readCloudProjectBase: async projectId =>
      (await call<{ base: SyncBaseRecord | null }>('projects/cloud-base-read', { projectId })).base,
    saveCloudProjectBase: async input =>
      (await call<{ saved: boolean }>('projects/cloud-base-save', input)).saved,
    duplicateProject: async input =>
      (await callBackground<{ project: ProjectRecord }>('projects/duplicate', input)).project,
    importCloudProjectSync: async input =>
      (await callBackground<{ imported: PackageImportResult }>('projects/cloud-import', input)).imported,
    inspectProjectPackage: async (packageDir, verifyFiles) =>
      (await callBackground<{ inspection: PackageInspection }>(
        'packages/inspect', { packageDir, ...verifyFiles === true ? { verifyFiles: true } : {} },
      )).inspection,
    importProjectPackage: async input =>
      (await callBackground<{ imported: PackageImportResult }>('packages/import', input)).imported,
    removeProject: async id => (await call<{ removed: boolean }>('projects/remove', { id })).removed,
    listAssets: async projectId => (await call<{ assets: AssetRecord[] }>(
      'assets/list', projectId === undefined ? {} : { projectId },
    )).assets,
    attachAsset: input => call<{ asset: AssetRecord; created: boolean }>('assets/attach', input),
    removeAsset: async (id, force) => (await call<{ removed: boolean }>('assets/remove', force === true ? { id, force: true } : { id })).removed,
    removeAssets: input => call<{ removed: number; skipped: Array<{ id: string; reason: string }> }>('assets/remove-many', input),
    renameProject: async (id, name) => (await call<{ project: ProjectRecord }>('projects/rename', { id, name })).project,
    listResources: async (projectId, kind) =>
      (await call<{ resources: ResourceRecord[] }>('resources/list', { projectId, kind })).resources,
    listResourcesWithFolders: async (projectId, kind, folder) =>
      call<{ resources: ResourceRecord[]; folders: string[] }>('resources/list', {
        projectId,
        ...kind === undefined ? {} : { kind },
        ...folder === undefined || folder === '' ? {} : { folder },
      }),
    modelsCatalog: async options => call<ModelCatalogView>('models/catalog', options?.refresh === true ? { refresh: true } : {}),
    defaultsOptions: async () => (await call<{ options: WorkbenchOptions }>('defaults/options')).options,
    renderRatioSlices: input => call<{
      slices: Array<{ ratio: string; width: number; height: number }>
      jobs: RenderJob[]
      warnings: string[]
    }>('timelines/render-ratios', input),
    createResource: async input => (await call<{ resource: ResourceRecord }>('resources/create', input)).resource,
    removeResource: async (id, force) => (await call<{ removed: boolean }>('resources/remove', force === true ? { id, force: true } : { id })).removed,
    getTask: async id => (await rawCall<{ task: TaskRecord | undefined }>('tasks/get', { id })).task,
    listTasks: async (limit, projectId, episodeId) => (await call<{ tasks: TaskRecord[] }>('tasks/list', {
      ...limit === undefined ? {} : { limit },
      ...projectId === undefined ? {} : { projectId },
      ...episodeId === undefined ? {} : { episodeId },
    })).tasks,
    listEpisodes: async projectId =>
      (await call<{ episodes: EpisodeRecord[] }>('episodes/list', { projectId })).episodes.map(normalizeEpisode),
    createEpisode: async (projectId, input) =>
      normalizeEpisode((await call<{ episode: EpisodeRecord }>('episodes/create', { projectId, ...(input ?? {}) })).episode),
    getEpisode: async id => normalizeEpisode((await call<{ episode: EpisodeRecord }>('episodes/get', { id })).episode),
    updateEpisode: async (id, patch) => (await call<{ episode: EpisodeRecord }>('episodes/update', { id, ...patch })).episode,
    removeEpisode: async (id, force) =>
      (await call<{ removed: boolean }>('episodes/remove', force === true ? { id, force: true } : { id })).removed,
    reorderEpisodes: async (projectId, order) =>
      (await call<{ episodes: EpisodeRecord[] }>('episodes/reorder', { projectId, order })).episodes,
    episodeResources: async (id, action, input) =>
      (await call<{ refs: EpisodeResourceRef[] }>('episodes/resources', { id, action, ...(input ?? {}) })).refs,
    episodeAssets: async (id, action, input) =>
      (await call<{ refs: EpisodeAssetRef[] }>('episodes/assets', { id, action, ...(input ?? {}) })).refs,
    listSegments: async episodeId => (await call<{ segments: SegmentRecord[] }>('segments/list', { episodeId })).segments,
    createSegment: async (episodeId, input) =>
      (await call<{ segment: SegmentRecord }>('segments/create', { episodeId, ...(input ?? {}) })).segment,
    updateSegment: async (id, patch) => (await call<{ segment: SegmentRecord }>('segments/update', { id, ...patch })).segment,
    removeSegment: async id => (await call<{ removed: SegmentRecord }>('segments/remove', { id })).removed,
    listTextModels: () => call<TextModelCatalog>('llm/models'),
    splitEpisode: async input => {
      const result = await callBackground<SplitEpisodeResult>('episodes/split', input)
      // 回填要用宿主原样返回的镜头比对，先用归一化结果就永远「没变化」了。
      // 回填失败只影响兜底字段，不阻断已完成的拆分。
      await backfillEpisodeShots([result.episode])
      return { ...result, episode: normalizeEpisode(result.episode) }
    },
    generateEpisodes: async (input, signal) => {
      const result = await callBackground<GenerateEpisodesResult>('episodes/generate', { ...input }, signal)
      // 收尾补全失败不该让"剧本已生成"变成 Failed to fetch——backfill 内部已吞掉单条失败。
      await backfillEpisodeShots(result.episodes)
      return { ...result, episodes: result.episodes.map(normalizeEpisode) }
    },
    startGenerationJob: async input => (await call<{ job: GenerationJobView }>('jobs/start', { ...input })).job,
    runGenerationJobStep: async (input, signal) => {
      const result = await call<{ item: GenerationJobView['items'][number] }>('jobs/step', { ...input }, signal)
      return result.item
    },
    runGenerationWorkerJob: async input =>
      call<{ started: boolean; jobId: string }>('jobs/run-worker', { ...input }),
    getGenerationJob: async jobId => (await call<{ job: GenerationJobView | undefined }>('jobs/status', { jobId })).job,
    listGenerationJobs: async projectId => (await call<{ jobs: readonly GenerationJobView[] }>('jobs/list', { projectId })).jobs,
    stopGenerationJob: async jobId => (await call<{ job: GenerationJobView }>('jobs/stop', { jobId })).job,
    reviewGenerationJob: async jobId => (await call<{ review: readonly { readonly no: number; readonly passed: boolean; readonly issues: readonly string[] }[] }>('jobs/review', { jobId })).review,
    enrichEpisodeAssets: (input, signal) =>
      callBackground<EnrichEpisodeAssetsResult>('episodes/enrich-assets', { ...input }, signal),
    suggestEpisodeCounts: input => callBackground<EpisodeCountSuggestion>('episodes/suggestCounts', { ...input }),
    outlineEpisodes: input => callBackground<OutlineEpisodesResult>('episodes/outline', { ...input }),
    rhythmCheck: input => call<RhythmReport>('episodes/rhythm-check', { ...input }),
    extractEntities: input => callBackground<ExtractEntitiesResult>('entities/extract', { ...input }),
    listStoryboards: async episodeId =>
      (await call<{ storyboards: StoryboardRecord[] }>('storyboards/list', { episodeId })).storyboards.map(storyboard => ({
        ...storyboard,
        shots: storyboard.shots.map(shot => withShotFieldFallback(shot)),
      })),
    getStoryboard: async id => {
      const storyboard = (await call<{ storyboard: StoryboardRecord }>('storyboards/get', { id })).storyboard
      return { ...storyboard, shots: storyboard.shots.map(shot => withShotFieldFallback(shot)) }
    },
    saveStoryboard: async input => {
      const shots = Array.isArray(input.shots)
        ? input.shots.map(shot => typeof shot === 'object' && shot !== null
          ? withShotFieldFallback(shot as FinalPromptSource)
          : shot)
        : input.shots
      return (await call<{ storyboard: StoryboardRecord }>('storyboards/save', { ...input, shots })).storyboard
    },
    removeStoryboard: async id => (await call<{ removed: StoryboardRecord }>('storyboards/remove', { id })).removed,
    listPromptSkills: async () => (await call<{ skills: PromptSkillOption[] }>('prompt-skills/list', {})).skills,
    listSkills: async (kind, enabledOnly) => (await call<{ skills: SkillRecord[] }>('skills/list', {
      ...kind === undefined ? {} : { kind },
      ...enabledOnly === true ? { enabled: true } : {},
    })).skills,
    getSkill: async id => (await call<{ skill: SkillRecord }>('skills/get', { id })).skill,
    saveSkill: async input => (await call<{ skill: SkillRecord }>('skills/save', input)).skill,
    importSkill: async input => (await call<{ skill: SkillRecord }>('skills/import', input)).skill,
    toggleSkill: async (id, enabled) => (await call<{ skill: SkillRecord }>('skills/toggle', { id, enabled })).skill,
    removeSkill: async id => (await call<{ removed: boolean }>('skills/remove', { id })).removed,
    revealSkill: async id => (await call<{ reveal: RevealResultView }>('skills/reveal', { id })).reveal,
    exportSkillPack: async input => (await callBackground<{ pack: SkillPackExportView }>('skills/export-pack', input)).pack,
    inspectSkillPack: async input => (await callBackground<{ inspection: SkillPackInspection }>('skills/inspect-pack', input)).inspection,
    importSkillPack: async input => (await callBackground<{ imported: SkillPackImportView }>('skills/import-pack', input)).imported,
    listCloudSkillPacks: async () => (await call<{ packs: readonly CloudPackSummary[] }>('skills/cloud-list', {})).packs,
    listCloudSkillDefinitions: async input => (await call<{ definitions: readonly CloudSkillDefinitionView[] }>(
      'skills/cloud-definitions', input ?? {},
    )).definitions,
    importCloudSkillDefinition: async input => callBackground<CloudSkillDefinitionImportView>('skills/cloud-import-definition', input),
    syncCloudSkillPack: async input => callBackground<CloudSkillPackSyncView>('skills/cloud-sync', input),
    listCloudSkillSubscriptions: async () =>
      (await call<{ subscriptions: readonly CloudSubscription[] }>('skills/cloud-subscriptions', {})).subscriptions,
    listCloudSkillTeams: async () => (await call<{ teams: readonly CloudTeam[] }>('skills/cloud-teams', {})).teams,
    submitCloudSkillPack: async input => callBackground<CloudSkillSubmitView>('skills/cloud-submit', input),
    listCloudSkillSubmissions: async input =>
      (await call<{ submissions: readonly CloudPackSummary[] }>('skills/cloud-submissions', input)).submissions,
    getCloudSkillSubmission: async id =>
      (await call<{ submission: CloudSkillSubmissionView }>('skills/cloud-submission', { id })).submission,
    reviewCloudSkillSubmission: async input => callBackground<CloudSkillReviewView>('skills/cloud-review', input),
    promoteCloudSkillPack: async input => callBackground<CloudSkillReviewView>('skills/cloud-promote', input),
    exportEpisode: async episodeId => (await callBackground<{ export: EpisodeExportResult }>('episodes/export', { episodeId })).export,
    exportScreenplay: async projectId =>
      (await callBackground<{ screenplay: ScreenplayExportResult }>('episodes/export-screenplay', { projectId })).screenplay,
    importEpisode: async input => (await callBackground<{ imported: EpisodeImportResult }>('episodes/import', input)).imported,
    syncEpisodeWorkflow: async episodeId => (await call<{ workflow: WorkflowRecord }>('workflows/sync-episode', { episodeId })).workflow,
    syncShotFields: async workflowId => (await call<{ updated: number }>('workflows/sync-shot-fields', { workflowId })).updated,
    listRunningTasks: async () => (await call<{ running: RunningGeneration[] }>('tasks/running')).running,
    listBackgroundJobs: async filter => (await rawCall<{ jobs: BackgroundJobSummary[] }>('background/list', {
      ...filter?.projectId === undefined ? {} : { projectId: filter.projectId },
      ...filter?.statuses === undefined ? {} : { statuses: filter.statuses },
      ...filter?.limit === undefined ? {} : { limit: filter.limit },
    })).jobs,
    getBackgroundJob: async id => (await rawCall<{ job: BackgroundJobRecord | undefined }>('background/get', { id })).job,
    cancelBackgroundJob: async id => (await rawCall<{ cancelled: boolean }>('background/cancel', { id })).cancelled,
    retryBackgroundJob: async id => (await rawCall<{ job: BackgroundJobRecord | undefined }>('background/retry', { id })).job,
    probeFfmpeg: async path => (await call<{ ffmpeg: FfmpegProbe }>('media/ffmpeg', path === undefined ? {} : { path })).ffmpeg,
    probeAsset: async path => call<AssetProbeView>('assets/probe', { path }),
    saveDefaults: async patch => {
      const response = await fetch('/image-video/defaults', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!response.ok) {
        const text = await response.text().catch(() => '')
        throw new Error(`默认值没写进去（HTTP ${response.status}）：${text.slice(0, 200)}`)
      }
    },
    listResourceUsage: async options =>
      (await call<{ usage: ResourceUsageRecord[] }>('resources/usage', options ?? {})).usage,
    renderTimeline: async (timelineId, projectId, options) =>
      (await call<{ render: RenderJob }>('timelines/render', {
        timelineId,
        ...(projectId !== undefined ? { projectId } : {}),
        ...(options !== undefined ? { resolution: options.resolution, fps: options.fps, aspect: options.aspect } : {}),
        ...(options?.format === undefined ? {} : { format: options.format }),
        ...(options?.publish === undefined ? {} : { publish: options.publish }),
      })).render,
    reviewExport: async timelineId => callBackground<{ render: RenderJob; review: ReviewManifest }>('review/export', { timelineId }),
    listReviewNotes: async timelineId =>
      (await call<{ notes: ReviewNote[] }>('review/notes', { timelineId })).notes,
    importReviewNotes: async input => callBackground<ReviewNoteImport>('review/notes-import', input),
    saveReviewNotes: async (timelineId, notes) =>
      (await call<{ notes: ReviewNote[] }>('review/notes-save', { timelineId, notes })).notes,
    reviewUpload: async input => await callBackground<{
      share: ReviewShare; shares: ReviewShare[]; reviewUrl: string; uploadedBytes: number
      subtitleUploaded: boolean; notesImported: number
      notesSkipped: Array<{ index: number; reason: string }>; warnings: string[]
    }>('review/upload', input),
    listReviewShares: async timelineId =>
      (await call<{ shares: ReviewShare[] }>('review/shares', { timelineId })).shares,
    listRenders: async projectId =>
      (await call<{ renders: RenderJob[] }>('timelines/renders', projectId === undefined ? {} : { projectId })).renders,
    cancelRender: async renderId => (await call<{ cancelled: boolean }>('timelines/render-cancel', { renderId })).cancelled,
    listTimelines: async projectId =>
      (await call<{ timelines: TimelineRecord[] }>('timelines/list', { projectId })).timelines,
    saveTimeline: async input => (await call<{ timeline: TimelineRecord }>('timelines/save', input)).timeline,
    removeTimeline: async id => (await call<{ removed: boolean }>('timelines/remove', { id })).removed,
    duplicateTimeline: async input =>
      (await call<{ timeline: TimelineRecord }>('timelines/duplicate', input)).timeline,
    listExportPresets: async () => (await call<{ presets: ExportPresetView[] }>('presets/list', {})).presets,
    saveExportPreset: async input => ({
      ...(await call<{ preset: Omit<ExportPresetView, 'custom'> }>('presets/save', input)).preset,
      custom: true,
    }),
    removeExportPreset: async id => (await call<{ removed: boolean }>('presets/remove', { id })).removed,
    preflightTimeline: async (timelineId, options) => callBackground<TimelinePreflightView>(
      'timelines/preflight',
      { timelineId, ...options },
    ),
    detectBeats: async input => callBackground<{
      bpm: number; offsetMs: number; confidence: number
    }>('timelines/detect-beats', input),
    listWorkflows: async projectId =>
      (await call<{ workflows: WorkflowRecord[] }>('workflows/list', { projectId })).workflows,
    saveWorkflow: async input => (await call<{ workflow: WorkflowRecord }>('workflows/save', input)).workflow,
    removeWorkflow: async id => (await call<{ removed: boolean }>('workflows/remove', { id })).removed,
    compactAssets: async () => (await callBackground<{ removed: number }>('maintenance/compact', {})).removed,
    runWorkflow: async (workflowId, only, exactOnly) =>
      (await call<{ run: WorkflowRunRecord }>('workflows/run', {
        workflowId,
        ...only === undefined ? {} : { only },
        ...exactOnly === true ? { exactOnly: true } : {},
      })).run,
    composePipeline: (input, signal) =>
      callBackground<{ pipeline: PipelineResult }>('pipelines/compose', input, signal).then(result => result.pipeline),
    runPipeline: input => callBackground<{ pipeline: PipelineResult; run: WorkflowRunRecord }>('pipelines/run', input),
    transcribeMedia: input => callBackground<TranscriptionView>('media/transcribe', input),
    voiceStatus: async () => (await call<{ voice: VoiceStatus }>('voice/status', {})).voice,
    voicePlan: input => call<{ plan: DubPlanView; voice: VoiceStatus }>('voice/plan', { timelineId: input }),
    voiceSynthesize: input => callBackground<{ audio: SpeechAudioView }>('voice/synthesize', input),
    voiceSynthesizeWait: input => callBackground<{ audio: SpeechAudioView }>('voice/synthesize-wait', input),
    voiceClone: input => callBackground<{ clone: VoiceCloneView }>('voice/clone', input),
    voiceSubmitAsync: input => call<{ task: VoiceTaskView }>('voice/synthesize-async', input),
    voiceAsyncStatus: input => call<{ task: VoiceTaskView }>('voice/async-status', input),
    listRuns: async (projectId, workflowId) =>
      (await call<{ runs: WorkflowRunRecord[] }>('workflows/runs', { projectId, workflowId })).runs,
    cancelRun: async runId => (await call<{ cancelled: boolean }>('workflows/run-cancel', { runId })).cancelled,
    retryRun: async runId => (await call<{ run: WorkflowRunRecord }>('workflows/run-retry', { runId })).run,
    cancelTask: async id => (await call<{ cancelled: boolean }>('tasks/cancel', { id })).cancelled,
    attachAssets: input => call<{ created: number; assets: AssetRecord[] }>('assets/attach-many', input),
    updateResource: input => call<{ resource: ResourceRecord }>('resources/update', input).then(result => result.resource),
    importMedia: input => callBackground<{ imported: number; assets: AssetRecord[]; skipped: Array<{ path: string; reason: string }> }>('media/import', input),
    generateMedia: input => call<MediaGenerateResult>('media/generate', input),
    composeMedia: input => callBackground<ComposeMediaResult>('media/compose', input),
    extractPrompt: (input, signal) => callBackground<ExtractedPrompt>('prompts/extract', input, signal),
    generatePrompt: input => callBackground<{ text: string }>('prompts/generate', input),
    generateFramePrompts: input => callBackground<{
      frames: { second: number; framePrompt: string }[]
      finalPrompt: string
      source: 'llm' | 'rule'
      warnings: string[]
    }>('storyboard/frame-prompts', input),
    rewriteMediaPrompt: input => callBackground<{ text: string }>('media/rewrite-prompt', input),
    planStoryboard: async input => {
      const plan = await callBackground<StoryboardPlan>('storyboard/plan', input)
      return { ...plan, shots: plan.shots.map(shot => withShotFieldFallback(shot)) }
    },
    replanStoryboard: async input => ({
      shots: (await callBackground<{ shots: StoryboardShot[] }>('storyboard/replan', input)).shots
        .map(shot => withShotFieldFallback(shot)),
    }),
    importScript: async input => (await callBackground<{ script: ImportedScriptView }>('scripts/import', input)).script,
    listPrompts: async filter => (await call<{ prompts: PromptRecord[] }>('prompts/list', {
      ...filter?.projectId === undefined ? {} : { projectId: filter.projectId },
      ...filter?.episodeId === undefined ? {} : { episodeId: filter.episodeId },
    })).prompts,
    savePrompt: async input => (await call<{ prompt: PromptRecord }>('prompts/save', input)).prompt,
    removePrompt: async id => (await call<{ removed: boolean }>('prompts/remove', { id })).removed,
    listExports: async input => {
      const response = await call<{ exports: ExportRecord[] }>('exports/list', {
        ...input?.projectId === undefined ? {} : { projectId: input.projectId },
        ...input?.limit === undefined ? {} : { limit: input.limit },
      })
      return response.exports
    },
    recordExport: async input => (await call<{ export: ExportRecord }>('exports/record', input)).export,
    updateExport: async input => (await call<{ export: ExportRecord }>('exports/update', input)).export,
    revealExport: async id => (await call<{ reveal: RevealResultView }>('exports/reveal', { id })).reveal,
    assignTask: async (id, projectId) => (await call<{ task: TaskRecord }>('tasks/assign', { id, projectId })).task,
    revealOutputs: async () => (await call<{ reveal: RevealResultView }>('outputs/reveal', {})).reveal,
    assetSizeReport: async topN =>
      (await callBackground<{ size: AssetSizeReport }>('assets/size-report', topN === undefined ? {} : { topN })).size,
    assetDuplicates: async maxHashFiles =>
      (await callBackground<{ duplicates: AssetDuplicatesReport }>('assets/duplicates', maxHashFiles === undefined ? {} : { maxHashFiles })).duplicates,
    assetProjectStats: async () => (await callBackground<{ stats: AssetProjectStats }>('assets/project-stats')).stats,
    listOutputs: async limit => (await call<{ outputs: OutputFile[] }>('outputs/list', { limit })).outputs,
    listPublishRecords: async input => (await call<{ records: PublishRecord[] }>('publish/records', input ?? {})).records,
    savePublishRecord: async record => (await call<{ record: PublishRecord }>('publish/record-save', { record })).record,
    removePublishRecord: async recordId => (await call<{ removed: boolean }>('publish/record-remove', { recordId })).removed,
    buildPublishPackage: async input => await call<PublishPackageView>('publish/package', input),
    openPublishStudio: async platform => await call<OpenStudioView>('publish/open-studio', { platform }),
    browserAssistStatus: async () => await call<BrowserAssistStatusView>('publish/browser-assist-status', {}),
    publishCdpStatus: async endpoint => await call<PublishCdpStatusView>('publish/cdp-status',
      endpoint === undefined ? {} : { endpoint }),
    oneClickPublish: async input => await call<OneClickPublishView>('publish/one-click', input),
    oneClickStatus: async jobId => (await call<{ progress?: OneClickProgressView }>('publish/one-click-status',
      jobId === undefined ? {} : { jobId })).progress,
    oneClickCancel: async jobId => await call<{ stopped: boolean }>('publish/one-click-cancel',
      jobId === undefined ? {} : { jobId }),
    coverCandidates: async (timelineId, atMs) => await call<CoverCandidatesView>('timelines/cover-candidates', {
      timelineId,
      ...atMs === undefined ? {} : { atMs },
    }),
    getDiagnostics: () => call<WorkbenchDiagnostics>('diagnostics'),
    checkIntegrity: async () => (await callBackground<{ integrity: IntegrityReport }>('maintenance/integrity', {})).integrity,
  }
}
