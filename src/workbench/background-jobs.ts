/**
 * 后台任务契约（宿主与客户端共用，**不 import 任何 Node / React 模块**）。
 *
 * 为什么单独抽这一层：工作台上大多数耗时操作（模型生成、转写、入库、云同步）
 * 以前都是「客户端发一个长 RPC，宿主等到做完才返回」。页面一卸载，调用方
 * 的回调就没了，界面也就丢了「它在跑」这条事实。这里把「任务」本身变成
 * 宿主账本里的一条记录：客户端只负责提交与读状态，执行与状态变化留在宿主。
 *
 * 两条规则：
 * - `BACKGROUND_ENDPOINTS` 是**白名单**：只有明确认定为长任务、且结果可 JSON
 *   序列化的端点才能被包成后台任务，避免把 `background/*` 自己或控制类端点
 *   递归包进去；
 * - 分道（lane）只是并发上限的归属，不改变端点语义。文本 / 媒体 / 文件三类
 *   各自排队，互不饿死。
 *
 * @module dsh-image-video/workbench/background-jobs
 */

/** 后台任务终态与中间态。 */
export type BackgroundJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'

/** All statuses, in lifecycle order. */
export const BACKGROUND_JOB_STATUSES: readonly BackgroundJobStatus[] = [
  'queued', 'running', 'succeeded', 'failed', 'cancelled',
]

/** 并发分道：模型文本 / 媒体生成 / 文件与云同步。 */
export type BackgroundJobLane = 'text' | 'media' | 'io'

/** All lanes, in display order. */
export const BACKGROUND_JOB_LANES: readonly BackgroundJobLane[] = ['text', 'media', 'io']

/**
 * 允许被包成后台任务的长端点。
 *
 * 不在这里的端点保持原来的同步调用（查询、控制、已自带后台语义的
 * `media/generate`、`workflows/run`、`timelines/render*` 都不在名单里）。
 */
export const BACKGROUND_ENDPOINTS: readonly string[] = [
  // 剧本 / 分镜 / 实体：全部要打文本模型，单次可能几十秒到几分钟
  'episodes/generate',
  'episodes/split',
  'episodes/enrich-assets',
  'episodes/outline',
  'episodes/suggestCounts',
  'entities/extract',
  'storyboard/plan',
  'storyboard/replan',
  'storyboard/frame-prompts',
  'prompts/extract',
  'prompts/generate',
  'media/rewrite-prompt',
  'scripts/import',
  // 媒体：转写 / 裁剪 / 融合生图 / 语音
  'media/compose',
  'media/transcribe',
  'media/import',
  'voice/synthesize',
  'voice/synthesize-wait',
  'voice/clone',
  // 剧集 / 审片 / 云端的文件与网络长任务
  'episodes/export',
  'episodes/export-screenplay',
  'episodes/import',
  'packages/export',
  'packages/import',
  'packages/export-resources',
  'packages/import-resources',
  'packages/inspect',
  'skills/export-pack',
  'skills/inspect-pack',
  'skills/import-pack',
  'skills/cloud-sync',
  'skills/cloud-submit',
  'skills/cloud-review',
  'skills/cloud-promote',
  'skills/cloud-import-definition',
  'projects/cloud-push',
  'projects/cloud-pull',
  'projects/cloud-media-upload',
  'projects/cloud-media-delete',
  'projects/cloud-import',
  'projects/duplicate',
  'review/export',
  'review/upload',
  'review/notes-import',
  'pipelines/compose',
  'pipelines/run',
  'timelines/detect-beats',
  'timelines/preflight',
  'timelines/estimate',
  // 维护类：扫全量素材 / 归档 / 压缩
  'maintenance/integrity',
  'maintenance/archive',
  'maintenance/retention',
  'maintenance/compact',
  'assets/duplicates',
  'assets/size-report',
  'assets/project-stats',
  'assets/usage',
]

const BACKGROUND_ENDPOINT_SET: ReadonlySet<string> = new Set(BACKGROUND_ENDPOINTS)

const TEXT_ENDPOINTS: ReadonlySet<string> = new Set([
  'episodes/generate',
  'episodes/split',
  'episodes/enrich-assets',
  'episodes/outline',
  'episodes/suggestCounts',
  'entities/extract',
  'storyboard/plan',
  'storyboard/replan',
  'storyboard/frame-prompts',
  'prompts/extract',
  'prompts/generate',
  'media/rewrite-prompt',
  'media/transcribe',
  'pipelines/compose',
  'pipelines/run',
])

const MEDIA_ENDPOINTS: ReadonlySet<string> = new Set([
  'media/compose',
  'voice/synthesize',
  'voice/synthesize-wait',
  'voice/clone',
])

/** 是否是可以包成后台任务的端点（白名单判定）。 */
export function isBackgroundEndpoint(endpoint: string): boolean {
  return BACKGROUND_ENDPOINT_SET.has(endpoint)
}

/** 端点所属并发分道；未知端点按文件类处理（更保守，不抢模型并发）。 */
export function backgroundLaneFor(endpoint: string): BackgroundJobLane {
  if (TEXT_ENDPOINTS.has(endpoint)) return 'text'
  if (MEDIA_ENDPOINTS.has(endpoint)) return 'media'
  return 'io'
}

/**
 * 一条后台任务在账本里的形状。
 *
 * `endpoint` + `payload` 是重试与宿主重启后恢复排队任务所需的执行说明；
 * `result` 只在成功时写入，客户端取回后仍按原契约解析（不在这里做业务裁剪）。
 * 字段都是加法式的，旧账本缺字段时按空值兜底。
 */
export interface BackgroundJobRecord {
  readonly schemaVersion: number
  readonly id: string
  /** 给人看的分组（`text` / `media` / `io`），与 lane 一致。 */
  readonly kind: BackgroundJobLane
  readonly lane: BackgroundJobLane
  /** 端点标识（仅内部/诊断用，不直接展示给用户）。 */
  readonly endpoint: string
  /** 提交时的请求载荷；重试与恢复时需要。超大载荷只保留在进程内，见 `payloadOmitted`。 */
  readonly payload: unknown
  /** 载荷过大未落盘（本进程仍可执行；重启后无法自动恢复 / 重试）。 */
  readonly payloadOmitted?: boolean
  /** 一行摘要（提示词 / 文件名 / 模式），任务中心展示用。 */
  readonly summary?: string
  readonly status: BackgroundJobStatus
  /** 归属（有就填，客户端据此按项目/集过滤）。 */
  readonly projectId?: string
  readonly episodeId?: string
  readonly segmentId?: string
  readonly shotId?: string
  /** 发起面（如 `quick-image`、`episode-shot`），用于切回页面后找回。 */
  readonly origin?: string
  /** 单飞键：同键处于 queued/running 时直接返回原任务。 */
  readonly dedupeKey?: string
  readonly createdAt: string
  readonly startedAt?: string
  readonly updatedAt: string
  readonly finishedAt?: string
  readonly error?: string
  /** 结构化错误码（如 `SYNC_CONFLICT`）；有就保留，供界面分支处理。 */
  readonly errorCode?: string
  /** 错误详情（只保留对象形态；不猜/不补）。 */
  readonly errorDetails?: Record<string, unknown>
  readonly result?: unknown
  /** 第几次尝试（重试会递增；首跑为 1）。 */
  readonly attempts?: number
}

/**
 * 列表视图：去掉请求载荷与结果（两者都可能很大），只保留状态与归属。
 * 任务中心轮询用这个；要看结果/重试再用 `background/get` 取完整记录。
 */
export type BackgroundJobSummary = Omit<BackgroundJobRecord, 'payload' | 'result'>

/** 创建任务时允许客户端提供的元数据（其余字段由宿主生成）。 */
export interface BackgroundJobInput {
  readonly endpoint: string
  readonly payload: unknown
  readonly summary?: string
  readonly projectId?: string
  readonly episodeId?: string
  readonly segmentId?: string
  readonly shotId?: string
  readonly origin?: string
  readonly dedupeKey?: string
}
