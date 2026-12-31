/**
 * File-backed workbench store: one JSON document under the plugin's own data
 * directory, written atomically (tmp + rename) so a crash never leaves a
 * half-written project file behind.
 *
 * The store owns *records*, not files: registering an asset records the path of a
 * file that already exists under the output directory, and removing an asset (or
 * a project) removes records only — deleting media is a separate, explicit act
 * (`D2`: hard delete with a confirmation, and never a cascade over user files).
 */
import { constants } from 'node:fs'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  newWorkbenchId, normalizeMediaKind, normalizeProjectName, normalizeTaskStatus, WORKBENCH_SCHEMA_VERSION,
  normalizeKeyframes, normalizeResourceFolder, normalizeResourceKind, normalizeResourceName, normalizeResourceScope, normalizeRoleCard,
  assetSortTimestamp,
  type AssetRecord, type MediaKind, type MotionKeyframe, type ProjectRecord, type ResourceKind, type ResourceRecord,
  type RoleCard, type TaskRecord, type TaskStatus,
} from './records.ts'
import { normalizeGraph, type WorkflowRecord, type WorkflowRunNodeRecord, type WorkflowRunRecord } from './workflow.ts'
import { MAX_NODE_CACHE, type CachedNodeResult } from './node-cache.ts'
import type { ExportPresetRecord, GenerationJob, GenerationJobItem, ResourceUsageRecord } from './records.ts'
import type {
  BackgroundJobInput, BackgroundJobLane, BackgroundJobRecord, BackgroundJobStatus,
} from './background-jobs.ts'
import { appendReviewShare } from './review-package.ts'
import type { ReviewNote, ReviewNotesRecord, ReviewShare, ReviewSharesRecord } from './review-package.ts'
import { planArchive } from './archive.ts'
import { inspectIntegrity } from './integrity.ts'
import { sanitizeRoleAppearances, type RoleAppearance } from './role-appearance.ts'
import { duplicateTimeline, DEFAULT_FRAME_RATE, normalizeExportFormat, normalizeTimelineTracks, type TimelineRecord, type TimelineTrack } from './timeline.ts'
import { buildEpisodeWorkflow, episodeWorkflowId } from './storyboard-workflow.ts'
import { applyShotFieldPatches, collectShotFieldPatches } from './shot-fields-sync.ts'
import { buildImportedEpisode, type EpisodeImportResult } from './episode-import.ts'
import { describeReferences, findAssetReferences, findResourceReferences } from './references.ts'
import {
  applyReorder, DEFAULT_EPISODE_REF_CATEGORY, emptySegment, EPISODE_REF_CATEGORIES, FIRST_EPISODE_NO, FIRST_ORDER, newEpisode, nextOrder,
  normalizeEpisodeNo, normalizeEpisodeRefCategory, normalizeEpisodeCard, normalizeEpisodeTitle, normalizeOptionalId,
  normalizeCharactersPresent, normalizePromptText, normalizeRemark, normalizeSceneHeading, normalizeScenesPresent, normalizeScriptText, normalizeSegmentDuration, normalizeSegmentRefs,
  normalizeShots, type EpisodeAssetRef, type EpisodeInput, type EpisodePatch, type EpisodeRecord,
  type EpisodeRefAction, type EpisodeRefInput, type EpisodeRefCategory, type EpisodeResourceRef,
  type SegmentInput, type SegmentPatch, type SegmentRecord, type StoryboardInput, type StoryboardRecord,
} from './episodes.ts'
import { normalizeSkillIdList } from './skill-compose.ts'

/**
 * 技能栈落库字段：新字段 `skillIds` 优先，旧 `skillId` 保留兼容。
 *
 * 有 `skillIds` 时把主技能同时写进 `skillId`，让尚未迁移的旧界面仍显示主技能；
 * 只有旧字段时完全照旧，不写新字段（单技能记录保持逐字节不变）。
 */
function skillStackFields(input: {
  readonly skillId?: unknown
  readonly skillIds?: unknown
  readonly skillDigest?: unknown
}, label: string): {
  readonly skillId?: string
  readonly skillIds?: readonly string[]
  readonly skillDigest?: string
  readonly clearSkill: boolean
} {
  const digest = normalizeOptionalId(input.skillDigest, '技能摘要')
  if (input.skillIds === undefined) {
    const skillId = normalizeOptionalId(input.skillId, label)
    return {
      ...skillId === undefined ? {} : { skillId },
      ...digest === undefined ? {} : { skillDigest: digest },
      clearSkill: false,
    }
  }
  const ids = normalizeSkillIdList(input.skillIds)
  return {
    ...ids.length === 0 ? {} : { skillId: ids[0], skillIds: ids },
    ...digest === undefined ? {} : { skillDigest: digest },
    clearSkill: ids.length === 0,
  }
}

/** One stored document: every project and asset the workbench knows about. */
export interface WorkbenchDocument {
  schemaVersion: number
  projects: ProjectRecord[]
  assets: AssetRecord[]
  /** Generation history; kept when a project is removed (the file still exists). */
  tasks: TaskRecord[]
  /** Reusable creative resources (roles, scenes, props, brands, styles, voices). */
  resources: ResourceRecord[]
  /** Workflow documents (one per project, plus copies the user made). */
  workflows: WorkflowRecord[]
  /** Workflow runs, newest last (bounded when written). */
  runs: WorkflowRunRecord[]
  /** Timeline documents (阶段 5). */
  timelines: TimelineRecord[]
  /** 跨运行的成功结果缓存（`R-FLW-5`），按 at 淘汰。 */
  nodeCache: CachedNodeResult[]
  /** 资源使用记录（`R-QCK-3`）。 */
  resourceUsage: ResourceUsageRecord[]
  /** 用户自定义导出预设（`A48`）。 */
  exportPresets: ExportPresetRecord[]
  /** 集（episode）：剧集下的第二层实体，含分段与分镜。 */
  episodes: EpisodeRecord[]
  /**
   * 审片评论（`P2-3` L1）：一条时间轴一份，评审人带回来的意见。
   * 不进 `timeline.json`——评论不是渲染输入，混进去会让导出指纹跟着评论变。
   */
  reviewNotes: ReviewNotesRecord[]
  /**
   * 审片链接（`P2-3` L1）：一条时间轴一份，记的是「这一版画面发到哪儿去了」。
   * 同样不进 `timeline.json`——链接不是渲染输入。
   */
  reviewShares: ReviewSharesRecord[]
  /** 批量生成任务（两阶段流水线），按创建顺序存放。 */
  generationJobs: GenerationJob[]
  /** 通用后台任务（文本 / 媒体 / 文件云同步），按创建顺序存放。 */
  backgroundJobs: BackgroundJobRecord[]
  /** 项目级角色外貌基线（首集确定后持久化，逐集重做共享，避免跨集漂移）。 */
  roleAppearanceByProject?: Record<string, readonly RoleAppearance[]>
}

/** Facts the store is constructed with. */
export interface WorkbenchStoreOptions {
  /** Directory holding `workbench.json` (created on first write). */
  readonly directory: string
  /** Clock override, for deterministic tests. */
  readonly now?: () => Date
}

/** What the host records when a generation call finishes. */
export interface TaskInput {
  readonly kind: MediaKind | string
  readonly status: TaskStatus | string
  readonly provider?: string
  readonly model?: string
  readonly prompt?: string
  readonly outputPath?: string
  readonly bytes?: number
  readonly projectId?: string
  readonly episodeId?: string
  readonly segmentId?: string
  readonly shotId?: string
  /** 发起面 / 批次标识（页面卸载后找回任务状态用）。 */
  readonly origin?: string
  readonly batchId?: string
  readonly error?: string
  /** 宿主自述的降级 / 自动切换说明。 */
  readonly notes?: readonly string[]
  /** When the call started (defaults to now). */
  readonly startedAt?: string
}

/** 新建后台任务的输入：在客户端提交字段上补上宿主决定的 lane / 状态。 */
export interface BackgroundJobCreate extends BackgroundJobInput {
  readonly lane?: BackgroundJobLane
  readonly kind?: BackgroundJobLane
  readonly status?: BackgroundJobStatus
}

/** 后台任务允许更新的字段（只增不删，终态一经写入不再退回 running）。 */
export interface BackgroundJobPatch {
  readonly status?: BackgroundJobStatus
  readonly startedAt?: string
  readonly finishedAt?: string
  readonly error?: string
  readonly errorCode?: string
  readonly errorDetails?: Record<string, unknown>
  readonly result?: unknown
  readonly attempts?: number
  readonly summary?: string
}

/** What may be changed on an existing task afterwards. */
export interface TaskPatch {
  readonly status?: TaskStatus | string
  readonly outputPath?: string
  readonly bytes?: number
  readonly projectId?: string
  readonly episodeId?: string
  readonly segmentId?: string
  readonly shotId?: string
  readonly origin?: string
  readonly batchId?: string
  readonly error?: string
  /**
   * 结算时补的**实际**服务商/模型。开跑时只能写装配时的激活服务商，遇到模型自动
   * 路由回退就到不了这里；不补的话账本会一直声称是首发那家。
   */
  readonly provider?: string
  readonly model?: string
  /** 宿主自述的降级 / 自动切换说明（如模型额度不足切换到备选模型）。 */
  readonly notes?: readonly string[]
}

/** What the client may register as an asset. */
export interface AssetInput {
  readonly projectId: string
  readonly path: string
  readonly kind: MediaKind | string
  readonly bytes?: number
  readonly provider?: string
  readonly model?: string
  readonly prompt?: string
}

/**
 * Projects and assets on disk.
 */
/** 任务账本最多保留多少条（规模化：账本只留最近这批，避免 JSON 无界膨胀）。 */
export const MAX_TASKS = 1000
/** 通用后台任务保留条数（带完整 payload/result，比媒体账本更重，留最近 100 条）。 */
export const MAX_BACKGROUND_JOBS = 100
/**
 * 后台任务载荷落盘上限（JSON 字符数）。超过这个大小的请求（base64 音频 / 整份
 * 剧本导入等）只在本进程 map 里保留，不复制进 workbench.json；重启后这类
 * queued 任务会如实标记失败，而不是带着空载荷乱跑。
 */
export const MAX_BACKGROUND_PAYLOAD_CHARS = 64_000

/** 空文档（首次启动、旧版本留证后重开、坏文件兜底共用一份定义）。 */
function emptyDocument(): WorkbenchDocument {
  return {
    schemaVersion: WORKBENCH_SCHEMA_VERSION, projects: [], assets: [], tasks: [], resources: [], workflows: [],
    runs: [], timelines: [], nodeCache: [], resourceUsage: [], exportPresets: [], episodes: [], reviewNotes: [],
    reviewShares: [], generationJobs: [], backgroundJobs: [], roleAppearanceByProject: {},
  }
}

/**
 * 清理「项目已删、记录还在」的孤儿数据。
 * 判定依据只有项目存在性（projectId 不在 projects 里），与剧本内容无关、不碰任何真实项目的数据。
 * 只清占空间最大的 episodes / generationJobs / backgroundJobs 三类；
 * tasks 历史账本按既有契约保留（产物文件仍在磁盘上），roleAppearanceByProject
 * 允许先于项目落库且体积极小，启动时不清、仅由 removeProject 显式级联删除。
 * @param document - 归一化后的完整文档。
 * @returns 清理后的文档与被删掉的孤儿条数（0 表示无需写回磁盘）。
 */
export function pruneOrphanRecords(document: WorkbenchDocument): {
  readonly document: WorkbenchDocument
  readonly removed: number
} {
  const live = new Set(document.projects.map(project => project.id))
  const episodes = document.episodes.filter(episode => live.has(episode.projectId))
  const generationJobs = document.generationJobs.filter(job => live.has(job.projectId))
  // backgroundJobs.projectId 可选：无归属的全局任务不是孤儿，保留
  const backgroundJobs = document.backgroundJobs.filter(job => job.projectId === undefined || live.has(job.projectId))
  const removed = (document.episodes.length - episodes.length)
    + (document.generationJobs.length - generationJobs.length)
    + (document.backgroundJobs.length - backgroundJobs.length)
  if (removed === 0) return { document, removed: 0 }
  return { document: { ...document, episodes, generationJobs, backgroundJobs }, removed }
}

export class WorkbenchStore {
  /** Absolute directory holding the document. */
  readonly directory: string
  private readonly file: string
  private readonly now: () => Date
  private cache: WorkbenchDocument | undefined
  /** Shared first read: concurrent mutations must land on one document, not one copy each. */
  private loading: Promise<WorkbenchDocument> | undefined
  /** 串行化 generationJob item 的 CAS 更新：并发 worker claim 同一集时前一个先落定。 */
  private jobItemPatchChain: Promise<unknown> = Promise.resolve()
  /** Distinguishes temporary files written by queued saves within this process. */
  private writeSequence = 0
  /** 真实落盘次数（压测与诊断用；`A8`/`A9`）。 */
  writeCount = 0
  /** 上次成功落盘内容的摘要（相同则跳过写盘；只留摘要，不在内存里长期多挂一份整文档字符串）。 */
  private lastDigest: string | undefined
  /** 有未落盘的改动。并发 save 只置脏，由唯一的 drain 循环合并成最多一次在途写 + 一次尾写。 */
  private dirty = false
  /** 正在写盘的单飞 promise；`undefined` 表示当前没有写。 */
  private saving: Promise<void> | undefined
  /** 等待下一次成功落盘的调用方（同一批写共享结果，不再各自持有整份序列化字符串）。 */
  private waiters: Array<{ resolve: () => void; reject: (error: unknown) => void }> = []
  /** `batch()` 嵌套深度；>0 时 save 只置脏不写盘，由最外层结束时统一落盘。 */
  private batchDepth = 0

  /**
   * @param options - directory and optional clock.
   */
  constructor(options: WorkbenchStoreOptions) {
    this.directory = options.directory
    this.file = join(options.directory, 'workbench.json')
    this.now = options.now ?? (() => new Date())
  }

  /**
   * 批量写事务：批内所有 store 写操作只改内存并标记脏，最外层结束时只落盘一次。
   *
   * 用来把「循环里逐条 create/update」的 N 次整文档写盘压成 1 次——整份文档序列化 +
   * 写临时文件 + rename + 镜像 `.bak` 的成本随每次调用线性叠加，几百次就是 GB 级临时字符串。
   * 批内异常也会把已改内容落盘（追加语义），再把原错误抛给调用方。
   * @param work - 批内要执行的写操作。
   * @returns `work` 的返回值。
   */
  async batch<T>(work: () => Promise<T> | T): Promise<T> {
    this.batchDepth += 1
    let result: T | undefined
    let failure: unknown
    let failed = false
    try {
      result = await work()
    } catch (error) {
      failed = true
      failure = error
    }
    this.batchDepth -= 1
    if (this.batchDepth === 0 && this.dirty) {
      try {
        await this.flush()
      } catch (error) {
        if (!failed) {
          failed = true
          failure = error
        }
      }
    }
    if (failed) throw failure
    return result as T
  }

  /** Read every project, newest first. */
  async listProjects(): Promise<ProjectRecord[]> {
    const document = await this.load()
    return [...document.projects].sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  }

  /**
   * Create a project.
   * @param name - user-supplied name (trimmed, validated).
   * @returns the stored record.
   */
  async createProject(name: unknown): Promise<ProjectRecord> {
    const document = await this.load()
    const stamp = this.now().toISOString()
    const project: ProjectRecord = {
      schemaVersion: WORKBENCH_SCHEMA_VERSION,
      id: newWorkbenchId('prj'),
      name: normalizeProjectName(name),
      createdAt: stamp,
      updatedAt: stamp,
    }
    document.projects.push(project)
    await this.save(document)
    return project
  }

  /**
   * 复制一个项目（`P2-3` L2-E「冲突 → 另存为新项目」用）。
   *
   * 只复制**记录**，不复制媒体文件：素材仍指向原路径（store 管记录不管文件，`D2`）。
   * 时间轴 / 集 / 工作流 / 资源都换新 id，跨记录引用（分段的 `refs`、集对素材/资源的
   * 引用、使用记录里的 `resourceId`）同步改到新 id，否则副本会指回原项目。
   * 任务账本与审片评论不复制：前者是历史，后者是「那一版画面」的意见，副本没发过片。
   *
   * @param id - 源项目 id。
   * @param name - 新项目名（缺省「原名（副本）」）。
   * @returns 新项目记录。
   * @throws {Error} 源项目不存在、或名字非法时。
   */
  async duplicateProject(id: string, name?: unknown): Promise<ProjectRecord> {
    const document = await this.load()
    const source = document.projects.find(candidate => candidate.id === id)
    if (source === undefined) throw new Error(`unknown project: ${id}`)
    const stamp = this.now().toISOString()
    const project: ProjectRecord = {
      schemaVersion: WORKBENCH_SCHEMA_VERSION,
      id: newWorkbenchId('prj'),
      name: normalizeProjectName(name ?? `${source.name}（副本）`),
      createdAt: stamp,
      updatedAt: stamp,
    }
    const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
    const assetIds = new Map<string, string>()
    const resourceIds = new Map<string, string>()
    const remap = (kind: 'resource' | 'asset', refId: string): string =>
      (kind === 'resource' ? resourceIds.get(refId) : assetIds.get(refId)) ?? refId

    for (const asset of document.assets.filter(candidate => candidate.projectId === id)) {
      const copy: AssetRecord = { ...clone(asset), id: newWorkbenchId('ast'), projectId: project.id }
      assetIds.set(asset.id, copy.id)
      document.assets.push(copy)
    }
    for (const resource of document.resources.filter(candidate => candidate.projectId === id)) {
      const copy: ResourceRecord = { ...clone(resource), id: newWorkbenchId('res'), projectId: project.id }
      resourceIds.set(resource.id, copy.id)
      document.resources.push(copy)
    }
    // 时间轴片段靠 `shotId` 指回分镜；集的 id 变了但分镜 id 保留，所以这里不用改片段。
    for (const timeline of document.timelines.filter(candidate => candidate.projectId === id)) {
      document.timelines.push({ ...clone(timeline), id: newWorkbenchId('tml'), projectId: project.id })
    }
    for (const workflow of document.workflows.filter(candidate => candidate.projectId === id)) {
      document.workflows.push({ ...clone(workflow), id: newWorkbenchId('wfl'), projectId: project.id })
    }
    for (const episode of document.episodes.filter(candidate => candidate.projectId === id)) {
      const copy = clone(episode)
      const episodeId = newWorkbenchId('ep')
      document.episodes.push({
        ...copy,
        id: episodeId,
        projectId: project.id,
        createdAt: stamp,
        updatedAt: stamp,
        segments: copy.segments.map(segment => ({
          ...segment,
          episodeId,
          refs: segment.refs.map(ref => ({ ...ref, id: remap(ref.kind, ref.id) })),
        })),
        storyboards: copy.storyboards.map(storyboard => ({
          ...storyboard,
          episodeId,
          shots: storyboard.shots.map(shot => ({
            ...shot,
            refs: shot.refs.map(ref => ({ ...ref, id: remap(ref.kind, ref.id) })),
          })),
        })),
        resourceRefs: copy.resourceRefs.map(ref => ({ ...ref, resourceId: resourceIds.get(ref.resourceId) ?? ref.resourceId })),
        assetRefs: copy.assetRefs.map(ref => ({ ...ref, assetId: assetIds.get(ref.assetId) ?? ref.assetId })),
      })
    }
    for (const usage of document.resourceUsage.filter(candidate => candidate.projectId === id)) {
      document.resourceUsage.push({
        ...clone(usage),
        projectId: project.id,
        resourceId: resourceIds.get(usage.resourceId) ?? usage.resourceId,
      })
    }
    document.projects.push(project)
    await this.save(document)
    return project
  }

  /**
   * Remove a project and its asset records (never the media files themselves).
   * @param id - project id.
   * @returns `true` when a project was removed.
   */
  async removeProject(id: string): Promise<boolean> {
    const document = await this.load()
    const before = document.projects.length
    document.projects = document.projects.filter(project => project.id !== id)
    if (document.projects.length === before) return false
    document.assets = document.assets.filter(asset => asset.projectId !== id)
    document.resources = document.resources.filter(resource => resource.projectId !== id)
    document.workflows = document.workflows.filter(workflow => workflow.projectId !== id)
    document.runs = document.runs.filter(run => run.projectId !== id)
    // 先记下要删的时间轴 id：评论按 timelineId 存，不先收集就会留下孤儿记录
    const droppedTimelines = new Set(
      document.timelines.filter(timeline => timeline.projectId === id).map(timeline => timeline.id),
    )
    document.timelines = document.timelines.filter(timeline => timeline.projectId !== id)
    document.reviewNotes = document.reviewNotes.filter(entry => !droppedTimelines.has(entry.timelineId))
    document.reviewShares = document.reviewShares.filter(entry => !droppedTimelines.has(entry.timelineId))
    document.resourceUsage = document.resourceUsage.filter(usage => usage.projectId !== id)
    // 这几类曾漏删、随反复删项目/重建测试越攒越大（约占 14MB 文件的 90%）。
    // tasks 历史账本按既有契约保留（产物文件仍在磁盘上，见 listTasks 注释）。
    document.episodes = document.episodes.filter(episode => episode.projectId !== id)
    document.generationJobs = document.generationJobs.filter(job => job.projectId !== id)
    document.backgroundJobs = document.backgroundJobs.filter(job => job.projectId !== id)
    if (document.roleAppearanceByProject !== undefined && id in document.roleAppearanceByProject) {
      const rest = { ...document.roleAppearanceByProject }
      delete rest[id]
      document.roleAppearanceByProject = rest
    }
    await this.save(document)
    return true
  }

  /**
   * List assets, newest first.
   * @param projectId - 来源剧集；缺省时返回全局素材库（素材库对所有剧集可见）。
   * @returns the asset records.
   */
  async listAssets(projectId?: string): Promise<AssetRecord[]> {
    const document = await this.load()
    return document.assets
      .filter(asset => projectId === undefined || asset.projectId === projectId)
      .sort((left, right) => assetSortTimestamp(right).localeCompare(assetSortTimestamp(left)))
  }

  /**
   * Register an existing file as an asset of a project.
   *
   * Idempotent per (project, path): registering the same file twice returns the
   * existing record, so double-clicking "register" cannot produce two assets for
   * one file.
   * @param input - project, path and media facts.
   * @returns the record, plus whether this call created it.
   * @throws {Error} when the project is unknown.
   */
  async attachAsset(input: AssetInput): Promise<{ asset: AssetRecord; created: boolean }> {
    const document = await this.load()
    const project = document.projects.find(candidate => candidate.id === input.projectId)
    if (project === undefined) throw new Error(`unknown project: ${input.projectId}`)
    const existing = document.assets.find(asset => asset.projectId === project.id && asset.path === input.path)
    if (existing !== undefined) return { asset: existing, created: false }
    const fileInfo = await stat(input.path).catch(() => undefined)
    const asset: AssetRecord = {
      schemaVersion: WORKBENCH_SCHEMA_VERSION,
      id: newWorkbenchId('ast'),
      projectId: project.id,
      kind: normalizeMediaKind(input.kind),
      path: input.path,
      bytes: input.bytes ?? 0,
      createdAt: this.now().toISOString(),
      ...fileInfo === undefined ? {} : { modifiedAt: fileInfo.mtime.toISOString() },
      ...input.provider === undefined ? {} : { provider: input.provider },
      ...input.model === undefined ? {} : { model: input.model },
      ...input.prompt === undefined ? {} : { prompt: input.prompt },
    }
    document.assets.push(asset)
    // 记录是只读的：替换整条而不是改字段
    document.projects = document.projects.map(candidate =>
      candidate.id === project.id ? { ...candidate, updatedAt: asset.createdAt } : candidate)
    await this.save(document)
    return { asset, created: true }
  }

  /**
   * Remove one asset record.
   * @param id - asset id.
   * @returns `true` when a record was removed.
   */
  async removeAsset(id: string, options: { force?: boolean } = {}): Promise<boolean> {
    const document = await this.load()
    const asset = document.assets.find(candidate => candidate.id === id)
    if (asset === undefined) return false
    // 被引用就先拦下，并把"谁在引用"说清楚（`R-MED-2`）
    const hits = findAssetReferences(document, asset)
    if (hits.length > 0 && options.force !== true) {
      throw new Error(`素材 ${asset.path} 正被引用：${describeReferences(hits)}。确认要删就在界面上再确认一次（force）。`)
    }
    document.assets = document.assets.filter(candidate => candidate.id !== id)
    await this.save(document)
    return true
  }

  /**
   * Rename a project.
   * @param id - project id.
   * @param name - validated new name.
   * @returns the updated record, or `undefined` when the id is unknown.
   */
  async renameProject(id: string, name: unknown): Promise<ProjectRecord | undefined> {
    const document = await this.load()
    const current = document.projects.find(project => project.id === id)
    if (current === undefined) return undefined
    const renamed: ProjectRecord = {
      ...current, name: normalizeProjectName(name), updatedAt: this.now().toISOString(),
    }
    document.projects = document.projects.map(project => (project.id === id ? renamed : project))
    await this.save(document)
    return renamed
  }

  /**
   * List a project's resources, newest first.
   * @param projectId - project id.
   * @param kind - optional kind filter.
   * @returns the records.
   */
  async listResources(projectId: string, kind?: ResourceKind, folder?: string): Promise<ResourceRecord[]> {
    const document = await this.load()
    const folderFilter = folder === undefined || folder === '' ? undefined : folder
    return document.resources
      .filter(resource => resource.projectId === projectId
        && (kind === undefined || resource.kind === kind)
        && (folderFilter === undefined || (resource.folder ?? '') === folderFilter))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  }

  /**
   * Create a resource inside a project.
   * @param input - project, kind, name and optional note.
   * @returns the stored record.
   * @throws {Error} when the project is unknown.
   */
  /**
   * Find one resource by id（`B-7`：资源闭环端点按 id 直接取，不要求调用方先知道 projectId）。
   * @param id - resource id.
   * @returns the record, or `undefined` when unknown.
   */
  async findResource(id: string): Promise<ResourceRecord | undefined> {
    const document = await this.load()
    return document.resources.find(resource => resource.id === id)
  }

  async createResource(input: {
    projectId: string
    kind: ResourceKind | string
    name: unknown
    note?: string
    /** 分类（`B-7`）：扁平文件夹名；空 = 未分类。 */
    folder?: string
    /** 参考图（`A153`）：定妆照 / 参考素材路径。 */
    assetPath?: string
    /** 多张参考图（`A-3`）：首图为底图。 */
    assetPaths?: readonly string[]
    /** 角色卡（P1）：只有 `role` 资源用；空对象 = 不写。 */
    roleCard?: unknown
    keyframes?: unknown
    scope?: unknown
    /**
     * 并发幂等：同项目 + 同 kind + 同名已存在时返回已有资源，不再新建。
     * 供富化等可能并发调用的方使用；默认 false 保持原有"总能新建"语义。
     */
    skipDuplicate?: boolean
  }): Promise<ResourceRecord> {
    const document = await this.load()
    const project = document.projects.find(candidate => candidate.id === input.projectId)
    if (project === undefined) throw new Error(`unknown project: ${input.projectId}`)
    if (input.skipDuplicate === true) {
      const wantedName = normalizeResourceName(input.name)
      const wantedKind = normalizeResourceKind(input.kind)
      const found = document.resources.find(resource => (
        resource.projectId === project.id && resource.kind === wantedKind && resource.name === wantedName
      ))
      if (found !== undefined) return found
    }
    const stamp = this.now().toISOString()
    const resource: ResourceRecord = {
      schemaVersion: WORKBENCH_SCHEMA_VERSION,
      id: newWorkbenchId('res'),
      projectId: project.id,
      kind: normalizeResourceKind(input.kind),
      name: normalizeResourceName(input.name),
      // V1 只写 project（`R-COL-1`）；入参给了别的也照实校验，未来放开时再说
      scope: normalizeResourceScope(input.scope),
      // 轨迹资源必须带合法关键帧；其它资源给了关键帧也一并校验（越界一律拒）
      ...input.keyframes === undefined && normalizeResourceKind(input.kind) !== 'motion-track' ? {}
        : { keyframes: normalizeKeyframes(input.keyframes) },
      createdAt: stamp,
      updatedAt: stamp,
      ...input.note === undefined || input.note === '' ? {} : { note: input.note },
      ...normalizeResourceFolder(input.folder) === undefined ? {} : { folder: normalizeResourceFolder(input.folder) },
      ...input.assetPath === undefined || input.assetPath === '' ? {} : { assetPath: input.assetPath },
      ...input.assetPaths === undefined || input.assetPaths.length === 0 ? {} : { assetPaths: [...input.assetPaths] },
      ...normalizeRoleCard(input.roleCard) === undefined ? {} : { roleCard: normalizeRoleCard(input.roleCard) },
    }
    document.resources.push(resource)
    document.projects = document.projects.map(candidate =>
      candidate.id === project.id ? { ...candidate, updatedAt: stamp } : candidate)
    await this.save(document)
    return resource
  }

  /**
   * Update one resource record (name / note / reference image).
   * @param id - resource id.
   * @param patch - fields to change; `assetPath: null` clears the reference image.
   * @returns the updated record, or `undefined` when the id is unknown.
   */
  async updateResource(id: string, patch: {
    name?: unknown
    note?: string
    /** 分类：字符串设置、`null` 清除（回到未分类）、`undefined` 不改。 */
    folder?: string | null
    assetPath?: string | null
    assetPaths?: readonly string[] | null
    /** 角色卡：传对象整卡替换（空对象 = 清空）、`null` 清除、`undefined` 不改。 */
    roleCard?: unknown
    /** 轨迹关键帧：传数组整组替换、`null` 清除、`undefined` 不改。 */
    keyframes?: readonly MotionKeyframe[] | null
  }): Promise<ResourceRecord | undefined> {
    const document = await this.load()
    const index = document.resources.findIndex(resource => resource.id === id)
    if (index === -1) return undefined
    const current = document.resources[index]!
    const next: ResourceRecord = {
      ...current,
      updatedAt: this.now().toISOString(),
      ...patch.name === undefined ? {} : { name: normalizeResourceName(patch.name) },
      ...patch.note === undefined ? {} : patch.note === '' ? { note: undefined as never } : { note: patch.note },
      ...patch.folder === undefined
        ? {}
        : patch.folder === null ? { folder: undefined as never } : normalizeResourceFolder(patch.folder) === undefined
          ? { folder: undefined as never }
          : { folder: normalizeResourceFolder(patch.folder) as string },
      ...patch.assetPath === undefined ? {} : patch.assetPath === null ? { assetPath: undefined as never } : { assetPath: patch.assetPath },
      ...patch.assetPaths === undefined ? {} : patch.assetPaths === null ? { assetPaths: undefined as never } : { assetPaths: [...patch.assetPaths] },
      ...patch.roleCard === undefined ? {}
        : patch.roleCard === null ? { roleCard: undefined as never }
          : normalizeRoleCard(patch.roleCard) === undefined ? { roleCard: undefined as never }
            : { roleCard: normalizeRoleCard(patch.roleCard) as RoleCard },
      // 轨迹关键帧：换组走宿主统一校验，`null` 清空（仅轨迹资源可无帧）
      ...patch.keyframes === undefined ? {}
        : patch.keyframes === null ? { keyframes: undefined as never }
          : { keyframes: normalizeKeyframes(patch.keyframes) },
    }
    // 显式清除时把键删掉（而不是留 `undefined`，避免落库出现 `"note": null` 这类脏值）
    const cleaned: ResourceRecord = { ...next }
    const mutable = cleaned as unknown as Record<string, unknown>
    if (mutable.note === undefined) delete mutable.note
    if (mutable.folder === undefined) delete mutable.folder
    if (mutable.assetPath === undefined) delete mutable.assetPath
    if (mutable.assetPaths === undefined) delete mutable.assetPaths
    if (mutable.roleCard === undefined) delete mutable.roleCard
    if (mutable.keyframes === undefined) delete mutable.keyframes
    document.resources[index] = cleaned
    await this.save(document)
    return cleaned
  }

  /**
   * Remove one resource record.
   * @param id - resource id.
   * @returns `true` when a record was removed.
   */
  async removeResource(id: string, options: { force?: boolean } = {}): Promise<boolean> {
    const document = await this.load()
    const resource = document.resources.find(candidate => candidate.id === id)
    if (resource === undefined) return false
    const hits = findResourceReferences(document, id)
    if (hits.length > 0 && options.force !== true) {
      throw new Error(`创作资源「${resource.name}」正被引用：${describeReferences(hits)}。确认要删就在界面上再确认一次（force）。`)
    }
    document.resources = document.resources.filter(candidate => candidate.id !== id)
    await this.save(document)
    return true
  }

  /**
   * List a project's workflow documents, newest first.
   * @param projectId - project id.
   * @returns the records.
   */
  async listWorkflows(projectId: string): Promise<WorkflowRecord[]> {
    const document = await this.load()
    return document.workflows
      .filter(workflow => workflow.projectId === projectId)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  }

  /**
   * Create or update a workflow document.
   * @param input - id to update (optional), project, name, nodes and edges.
   * @returns the stored record.
   * @throws {Error} when the project is unknown or the graph is malformed.
   */
  async saveWorkflow(input: {
    id?: string
    projectId: string
    name?: unknown
    nodes: unknown
    edges: unknown
  }): Promise<WorkflowRecord> {
    const document = await this.load()
    const project = document.projects.find(candidate => candidate.id === input.projectId)
    if (project === undefined) throw new Error(`unknown project: ${input.projectId}`)
    const graph = normalizeGraph(input.nodes, input.edges)
    const stamp = this.now().toISOString()
    const existing = input.id === undefined ? undefined : document.workflows.find(row => row.id === input.id)
    const name = input.name === undefined || input.name === '' ? '未命名工作流' : String(input.name).slice(0, 80)
    const record: WorkflowRecord = {
      schemaVersion: 1,
      id: input.id ?? existing?.id ?? newWorkbenchId('wfl'),
      projectId: project.id,
      name,
      nodes: graph.nodes,
      edges: graph.edges,
      createdAt: existing?.createdAt ?? stamp,
      updatedAt: stamp,
    }
    document.workflows = existing === undefined
      ? [...document.workflows, record]
      : document.workflows.map(row => (row.id === record.id ? record : row))
    await this.save(document)
    return record
  }

  /**
   * 把一集的分镜同步成固定的工作流文档（幂等：同一份分镜重复同步只更新同一份图）。
   * @param episodeId - 集 id。
   * @param ratio - 视频比例（跟随宿主运行时设置；缺省 16:9 兜底）。
   * @returns 同步后的工作流记录。
   * @throws {Error} 集不存在或本集没有分镜镜头时。
   */
  async syncEpisodeWorkflow(episodeId: string, ratio?: string): Promise<WorkflowRecord> {
    const episode = await this.getEpisode(episodeId)
    const graph = buildEpisodeWorkflow(episode, ratio)
    return this.saveWorkflow({
      id: graph.id,
      projectId: episode.projectId,
      name: graph.name,
      nodes: graph.nodes,
      edges: graph.edges,
    })
  }

  /**
   * 导入一份单集清单：在目标剧集下**新建**一集（集号追加到末尾），不覆盖任何现有集。
   * @param input.projectId - 导入目标剧集。
   * @param input.manifest - 已解析的 episode.json 内容。
   * @returns 新集与清单完整性提示。
   * @throws {Error} 剧集不存在、集号越界或清单不合法时。
   */
  async importEpisode(input: { projectId: string; manifest: unknown }): Promise<EpisodeImportResult> {
    const document = await this.load()
    this.assertProject(document, input.projectId)
    const siblings = document.episodes.filter(episode => episode.projectId === input.projectId)
    const fallback = siblings.length === 0 ? FIRST_EPISODE_NO : Math.max(...siblings.map(episode => episode.no)) + 1
    const no = normalizeEpisodeNo(fallback, fallback)
    if (siblings.some(episode => episode.no === no)) throw new Error(`第${no + 1}集已存在，无法导入`)
    const result = buildImportedEpisode({
      manifest: input.manifest, projectId: input.projectId, no, stamp: this.now().toISOString(),
    })
    document.episodes.push(result.episode)
    await this.save(document)
    return result
  }

  /**
   * Remove one workflow document.
   * @param id - workflow id.
   * @returns `true` when a record was removed.
   */
  async removeWorkflow(id: string): Promise<boolean> {
    const document = await this.load()
    const before = document.workflows.length
    document.workflows = document.workflows.filter(workflow => workflow.id !== id)
    if (document.workflows.length === before) return false
    await this.save(document)
    return true
  }

  /**
   * Find one workflow document by id.
   * @param id - workflow id.
   * @returns the record, or `undefined`.
   */
  async findWorkflow(id: string): Promise<WorkflowRecord | undefined> {
    const document = await this.load()
    return document.workflows.find(workflow => workflow.id === id)
  }

  /**
   * Find one workflow run by id.
   * @param id - run id.
   * @returns the record, or `undefined`.
   */
  async findRun(id: string): Promise<WorkflowRunRecord | undefined> {
    const document = await this.load()
    return document.runs.find(run => run.id === id)
  }

  /**
   * List a project's timelines, newest first.
   * @param projectId - project id.
   * @returns the records.
   */
  async listTimelines(projectId: string): Promise<TimelineRecord[]> {
    const document = await this.load()
    return document.timelines
      .filter(timeline => timeline.projectId === projectId)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  }

  /**
   * Find one timeline by id.
   * @param id - timeline id.
   * @returns the record, or `undefined`.
   */
  async findTimeline(id: string): Promise<TimelineRecord | undefined> {
    const document = await this.load()
    return document.timelines.find(timeline => timeline.id === id)
  }

  /**
   * 读一条时间轴上的审片评论。
   * @param timelineId - 时间轴 id。
   * @returns 评论（没有记录时是空数组，不抛错——评论丢了不该连带时间轴打不开）。
   */
  async listReviewNotes(timelineId: string): Promise<ReviewNote[]> {
    const document = await this.load()
    const record = document.reviewNotes.find(entry => entry.timelineId === timelineId)
    return record === undefined ? [] : [...record.notes]
  }

  /**
   * 覆盖保存一条时间轴的审片评论（评论只会被 append，所以整份替换是安全的）。
   * @param timelineId - 时间轴 id。
   * @param notes - 完整评论列表；给空数组就是清空该条记录（不留在文件里空耗）。
   * @returns 保存后的评论。
   */
  async saveReviewNotes(timelineId: string, notes: readonly ReviewNote[]): Promise<ReviewNote[]> {
    const document = await this.load()
    const rest = document.reviewNotes.filter(entry => entry.timelineId !== timelineId)
    const kept = [...notes]
    document.reviewNotes = kept.length === 0
      ? rest
      : [...rest, { timelineId, notes: kept, updatedAt: this.now().toISOString() }]
    await this.save(document)
    return kept
  }

  /**
   * 读一条时间轴发出去过的审片链接（新的在前）。
   * @param timelineId - 时间轴 id。
   * @returns 链接列表（没有记录时是空数组，不抛错）。
   */
  async listReviewShares(timelineId: string): Promise<ReviewShare[]> {
    const document = await this.load()
    const record = document.reviewShares.find(entry => entry.timelineId === timelineId)
    return record === undefined ? [] : [...record.shares]
  }

  /**
   * 记一条新发出去的审片链接（同 `reviewId` 覆盖，最多留 `MAX_REVIEW_SHARES` 条）。
   *
   * 只 append 不删：每次重新发都是一条**新**链接，旧链接上还可能有评审人的意见没收回来，
   * 从本地记录里抹掉它就等于把这层关系忘了。
   * @param share - 上传成功后拿到的链接信息。
   * @returns 记完之后的整份链接（新的在前）。
   */
  async saveReviewShare(share: ReviewShare): Promise<ReviewShare[]> {
    const document = await this.load()
    const rest = document.reviewShares.filter(entry => entry.timelineId !== share.timelineId)
    const previous = document.reviewShares.find(entry => entry.timelineId === share.timelineId)
    const shares = appendReviewShare(previous?.shares ?? [], share)
    document.reviewShares = [...rest, { timelineId: share.timelineId, shares, updatedAt: this.now().toISOString() }]
    await this.save(document)
    return shares
  }

  /**
   * Create or update a timeline document.
   * @param input - id (update), project, name, tracks and frame rate.
   * @returns the stored record.
   * @throws {Error} when the project is unknown or the tracks are malformed.
   */
  async saveTimeline(input: {
    id?: string
    projectId: string
    name?: string
    tracks: unknown
    frameRate?: number
    burnSubtitles?: boolean
    exportFormat?: unknown
    normalizeLoudness?: boolean
    burnLanguage?: string
  }): Promise<TimelineRecord> {
    const document = await this.load()
    const project = document.projects.find(candidate => candidate.id === input.projectId)
    if (project === undefined) throw new Error(`unknown project: ${input.projectId}`)
    const tracks: readonly TimelineTrack[] = normalizeTimelineTracks(input.tracks)
    const stamp = this.now().toISOString()
    const existing = input.id === undefined ? undefined : document.timelines.find(row => row.id === input.id)
    const record: TimelineRecord = {
      schemaVersion: 1,
      id: existing?.id ?? newWorkbenchId('tml'),
      projectId: project.id,
      name: input.name === undefined || input.name === '' ? '未命名时间轴' : input.name.slice(0, 80),
      frameRate: input.frameRate ?? existing?.frameRate ?? DEFAULT_FRAME_RATE,
      tracks,
      burnSubtitles: input.burnSubtitles ?? existing?.burnSubtitles ?? true,
      exportFormat: normalizeExportFormat(input.exportFormat ?? existing?.exportFormat),
      normalizeLoudness: input.normalizeLoudness ?? existing?.normalizeLoudness ?? false,
      ...input.burnLanguage === undefined && existing?.burnLanguage === undefined ? {} : { burnLanguage: input.burnLanguage ?? existing?.burnLanguage },
      createdAt: existing?.createdAt ?? stamp,
      updatedAt: stamp,
    }
    document.timelines = existing === undefined
      ? [...document.timelines, record]
      : document.timelines.map(row => (row.id === record.id ? record : row))
    await this.save(document)
    return record
  }

  /**
   * Remove one timeline.
   * @param id - timeline id.
   * @returns `true` when a record was removed.
   */
  async removeTimeline(id: string): Promise<boolean> {
    const document = await this.load()
    const before = document.timelines.length
    document.timelines = document.timelines.filter(timeline => timeline.id !== id)
    if (document.timelines.length === before) return false
    // 评论跟着时间轴走：留下孤儿记录只会在文件里越攒越多，且 id 复用时会串到别的片子上
    document.reviewNotes = document.reviewNotes.filter(entry => entry.timelineId !== id)
    document.reviewShares = document.reviewShares.filter(entry => entry.timelineId !== id)
    await this.save(document)
    return true
  }

  /**
   * 导入外来的任务记录（`T8-2`）：**一律转 `imported-idle`**，绝不自动续跑。
   * @param projectId - 归属项目。
   * @param tasks - 包里的任务记录。
   * @returns 导入条数。
   */
  async importTasks(projectId: string, tasks: readonly TaskRecord[]): Promise<number> {
    const document = await this.load()
    const stamp = this.now().toISOString()
    for (const task of tasks) {
      document.tasks.push({
        ...task,
        id: newWorkbenchId('task'),
        projectId,
        status: 'imported-idle',
        updatedAt: stamp,
      })
    }
    if (tasks.length > 0) await this.save(document)
    return tasks.length
  }

  /**
   * 查一条成功结果缓存。
   * @param key - 指纹。
   * @returns 命中的记录，或 `undefined`。
   */
  async lookupNodeCache(key: string): Promise<CachedNodeResult | undefined> {
    const document = await this.load()
    return document.nodeCache.find(entry => entry.key === key)
  }

  /**
   * 记一条成功结果缓存（有界：超过上限淘汰最旧的）。
   * @param entry - 缓存记录。
   */
  async rememberNodeCache(entry: CachedNodeResult): Promise<void> {
    const document = await this.load()
    document.nodeCache = [
      entry,
      ...document.nodeCache.filter(existing => existing.key !== entry.key),
    ].slice(0, MAX_NODE_CACHE)
    await this.save(document)
  }

  /**
   * 读项目的角色外貌基线（首集生成后持久化；逐集重做共享同一份，避免跨集漂移）。
   * @param projectId - 项目 id。
   * @returns 角色外貌表；项目还没有基线时返回空数组。
   */
  async getRoleAppearance(projectId: string): Promise<readonly RoleAppearance[]> {
    const document = await this.load()
    // 旧项目可能存着旧口径的脏基线，读时按「脸型五官 + 年龄 + 毛色」清洗，自动自愈
    return sanitizeRoleAppearances(document.roleAppearanceByProject?.[projectId] ?? [])
  }

  /**
   * 写项目的角色外貌基线；只在项目还没有有效基线时写入（首集定稿），避免后续集覆盖。
   * 若旧基线全为脏词（清洗后为空），允许用新推断的干净基线覆盖，实现老项目自愈。
   * @param projectId - 项目 id。
   * @param roles - 角色外貌表。
   * @returns 实际生效的基线（已有有效基线则返回旧值，不覆盖）。
   */
  async ensureRoleAppearance(projectId: string, roles: readonly RoleAppearance[]): Promise<readonly RoleAppearance[]> {
    const document = await this.load()
    const existing = sanitizeRoleAppearances(document.roleAppearanceByProject?.[projectId] ?? [])
    if (existing.length > 0) return existing
    const clean = sanitizeRoleAppearances(roles)
    if (clean.length === 0) return []
    document.roleAppearanceByProject = {
      ...document.roleAppearanceByProject,
      [projectId]: clean,
    }
    await this.save(document)
    return clean
  }

  /**
   * 素材库引用的全部文件路径（`A15` 输出清理的保护名单）。
   * @returns 路径数组（去重）。
   */
  async referencedAssetPaths(): Promise<string[]> {
    const document = await this.load()
    return [...new Set(document.assets.map(asset => asset.path))]
  }

  /**
   * 数据规模快照（`A9` 诊断用）：各实体条数、真实落盘次数、数据文件字节数。
   * @returns 计数（只读，不触发写盘）。
   */
  async stats(): Promise<{
    projects: number; assets: number; tasks: number; resources: number; workflows: number
    runs: number; timelines: number; nodeCache: number; resourceUsage: number
    runningRuns: number; writeCount: number; fileBytes: number
  }> {
    const document = await this.load()
    const fileBytes = await stat(this.file).then(info => info.size).catch(() => 0)
    return {
      projects: document.projects.length, assets: document.assets.length, tasks: document.tasks.length,
      resources: document.resources.length, workflows: document.workflows.length, runs: document.runs.length,
      timelines: document.timelines.length, nodeCache: document.nodeCache.length,
      resourceUsage: document.resourceUsage.length, writeCount: this.writeCount, fileBytes,
      runningRuns: document.runs.filter(run => run.status === 'running').length,
    }
  }

  /**
   * 列出用户自定义导出预设（`A48`，新的在前）。
   * @returns 预设数组。
   */
  async listExportPresets(): Promise<ExportPresetRecord[]> {
    const document = await this.load()
    return [...document.exportPresets].sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  }

  /**
   * 新建/覆盖一个自定义导出预设（`A48`）。
   * @param input - 名称与规格（规格走 `normalizeExportFormat` 校验）。
   * @returns 保存后的预设。
   * @throws {Error} 名称非法/重名、规格非法时。
   */
  async saveExportPreset(input: {
    id?: string
    name: unknown
    width: number
    height: number
    frameRate: number
    bitrateKbps?: number
  }): Promise<ExportPresetRecord> {
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (name === '' || name.length > 40) throw new Error('预设名称必须是 1–40 个字符')
    const format = normalizeExportFormat({
      width: input.width, height: input.height, frameRate: input.frameRate,
      ...input.bitrateKbps === undefined ? {} : { bitrateKbps: input.bitrateKbps },
    })
    const document = await this.load()
    const duplicated = document.exportPresets.some(preset => preset.name === name && preset.id !== input.id)
    if (duplicated) throw new Error(`已有同名导出预设「${name}」：换个名字`)
    const existing = input.id === undefined ? undefined : document.exportPresets.find(preset => preset.id === input.id)
    // R6：给了 id 却找不到 → 明确报错。早先会**静默新建**，调用方以为在更新、实际在造数据
    if (input.id !== undefined && existing === undefined) {
      throw new Error(`找不到要更新的导出预设 ${input.id}：先用 presets/list 确认，或去掉 id 表示新建`)
    }
    const record: ExportPresetRecord = {
      id: existing?.id ?? newWorkbenchId('preset'),
      name,
      width: format.width, height: format.height, frameRate: format.frameRate,
      ...format.bitrateKbps === undefined ? {} : { bitrateKbps: format.bitrateKbps },
      createdAt: existing?.createdAt ?? this.now().toISOString(),
    }
    document.exportPresets = existing === undefined
      ? [...document.exportPresets, record]
      : document.exportPresets.map(preset => preset.id === existing.id ? record : preset)
    await this.save(document)
    return record
  }

  /**
   * 删除一个自定义导出预设（`A48`）。
   * @param id - 预设 id。
   * @returns 是否删掉了。
   */
  async removeExportPreset(id: string): Promise<boolean> {
    const document = await this.load()
    const next = document.exportPresets.filter(preset => preset.id !== id)
    if (next.length === document.exportPresets.length) return false
    document.exportPresets = next
    await this.save(document)
    return true
  }

  /**
   * 工作台数据完整性巡检（`A104`，只报告不修复）。
   * @returns 完整性报告。
   */
  async integrityReport(): Promise<import('./integrity.ts').IntegrityReport> {
    const document = await this.load()
    return inspectIntegrity(document as unknown as Parameters<typeof inspectIntegrity>[0])
  }

  /**
   * 归档历史记录（`A94`）：把"已结束且够旧"的任务/运行记录搬到旁路文件（追加，不丢历史）。
   * @param options - 天数与 dryRun（默认 dryRun=true，只算不删）。
   * @returns 归档计划（含实际归档条数与估算字节）。
   */
  async archiveOlderThan(options: { olderThanDays?: number; dryRun?: boolean } = {}): Promise<{ archivedTasks: number; archivedRuns: number; estimatedBytes: number; dryRun: boolean; olderThanDays: number }> {
    const document = await this.load()
    const plan = planArchive(document, {
      nowMs: this.now().getTime(),
      ...options.olderThanDays === undefined ? {} : { olderThanDays: options.olderThanDays },
      ...options.dryRun === undefined ? {} : { dryRun: options.dryRun },
    })
    const result = {
      archivedTasks: plan.tasks.length,
      archivedRuns: plan.runs.length,
      estimatedBytes: plan.estimatedBytes,
      dryRun: plan.dryRun,
      olderThanDays: plan.olderThanDays,
    }
    if (plan.dryRun || (plan.tasks.length === 0 && plan.runs.length === 0)) return result
    // 追加写旁路文件：保留历史，主文档瘦身
    const archivePath = join(this.directory, 'workbench.archive.json')
    const previous = await readFile(archivePath, 'utf8').then(text => JSON.parse(text) as { tasks?: unknown[]; runs?: unknown[] }).catch(() => ({ tasks: [], runs: [] }))
    const next = {
      tasks: [...(previous.tasks ?? []), ...plan.tasks],
      runs: [...(previous.runs ?? []), ...plan.runs],
    }
    await writeFile(archivePath, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    const taskIds = new Set(plan.tasks.map(task => task.id))
    const runIds = new Set(plan.runs.map(run => String((run as { id?: unknown }).id)))
    document.tasks = document.tasks.filter(task => !taskIds.has(task.id))
    document.runs = document.runs.filter(run => !runIds.has(String((run as { id?: unknown }).id)))
    await this.save(document)
    return result
  }

  /**
   * 复制一条时间轴为副本（`A86`）：名字默认「原名 副本」，重名自动加序号。
   * @param id - 原时间轴 id。
   * @param options - 可选新名字。
   * @returns 新时间轴。
   * @throws {Error} 原时间轴不存在时。
   */
  async duplicateTimeline(id: string, options: { name?: string } = {}): Promise<TimelineRecord> {
    const document = await this.load()
    const source = document.timelines.find(candidate => candidate.id === id)
    if (source === undefined) throw new Error(`找不到时间轴 ${id}`)
    const baseName = options.name?.trim() !== undefined && options.name!.trim() !== '' ? options.name!.trim() : `${source.name} 副本`
    const taken = new Set(document.timelines.filter(candidate => candidate.projectId === source.projectId).map(candidate => candidate.name))
    let uniqueName = baseName
    for (let index = 2; taken.has(uniqueName); index += 1) uniqueName = `${baseName} ${index}`
    const copy = duplicateTimeline(source, {
      newId: newWorkbenchId('tml'),
      newName: uniqueName,
      newClipId: (prefix, index) => `${prefix}-${newWorkbenchId('c')}-${index}`,
    })
    const saved = await this.saveTimeline({
      id: copy.id, projectId: copy.projectId, name: copy.name, tracks: copy.tracks,
      frameRate: copy.frameRate, burnSubtitles: copy.burnSubtitles,
      ...copy.exportFormat === undefined ? {} : { exportFormat: copy.exportFormat },
      ...copy.normalizeLoudness === undefined ? {} : { normalizeLoudness: copy.normalizeLoudness },
      ...copy.burnLanguage === undefined ? {} : { burnLanguage: copy.burnLanguage },
    })
    return saved
  }

  /**
   * 记一批资源使用记录（`R-QCK-3`）：同 (resourceId, assetPath) 只留最新一条。
   * @param entries - 使用记录。
   */
  async recordResourceUsage(entries: readonly ResourceUsageRecord[]): Promise<number> {
    if (entries.length === 0) return 0
    const document = await this.load()
    const keys = new Set(entries.map(entry => `${entry.resourceId}|${entry.assetPath}`))
    document.resourceUsage = [
      ...entries,
      ...document.resourceUsage.filter(existing => !keys.has(`${existing.resourceId}|${existing.assetPath}`)),
    ].slice(0, 2000)
    await this.save(document)
    return entries.length
  }

  /**
   * 查资源使用记录：资源库据此显示"被哪些素材用过"。
   * @param options.resourceId - 只看某个资源。
   * @param options.projectId - 只看某个项目。
   * @returns 记录（最新在前）。
   */
  async listResourceUsage(options: { resourceId?: string; projectId?: string } = {}): Promise<ResourceUsageRecord[]> {
    const document = await this.load()
    return document.resourceUsage
      .filter(entry => (options.resourceId === undefined || entry.resourceId === options.resourceId)
        && (options.projectId === undefined || entry.projectId === options.projectId))
      .sort((left, right) => right.at.localeCompare(left.at))
  }

  /**
   * Collapse duplicate asset records (same project + same path) into the earliest one.
   *
   * Idempotent registration landed after some duplicates were already written, and the
   * panel showed one row per record. Deduplication has to happen *here* because the
   * process caches the document in memory — an outside edit would be overwritten by
   * the next save.
   * @returns how many records were removed.
   */
  async compactAssets(): Promise<number> {
    const document = await this.load()
    // 刷新入口同时校准实际文件时间：旧记录只存登记时间 createdAt，批量补登记会把
    // 很早生成的产物统一记成现在；这里用真实 mtime 回填 modifiedAt（供最新优先排序）。
    const stamped = await Promise.all(document.assets.map(async (asset): Promise<AssetRecord> => {
      const info = await stat(asset.path).catch(() => undefined)
      if (info === undefined || !info.isFile()) return asset
      const modifiedAt = info.mtime.toISOString()
      return asset.modifiedAt === modifiedAt ? asset : { ...asset, modifiedAt }
    }))
    const changedTimes = stamped.some((asset, index) => asset !== document.assets[index])
    const seen = new Map<string, AssetRecord>()
    const kept: AssetRecord[] = []
    for (const asset of stamped) {
      const key = `${asset.projectId}\u0000${asset.path}`
      const previous = seen.get(key)
      if (previous === undefined) { seen.set(key, asset); kept.push(asset); continue }
      const earliest = asset.createdAt < previous.createdAt ? asset : previous
      if (earliest === asset) kept[kept.indexOf(previous)] = asset
      seen.set(key, earliest)
    }
    const removed = document.assets.length - kept.length
    if (removed === 0 && !changedTimes) return 0
    document.assets = kept
    await this.save(document)
    return removed
  }

  /**
   * Append one workflow-run record.
   * @param run - the record to store.
   * @returns the stored record.
   */
  async recordRun(run: WorkflowRunRecord): Promise<WorkflowRunRecord> {
    const document = await this.load()
    document.runs.push(run)
    // 只保留最近 50 次运行，避免台账本无界增长
    if (document.runs.length > 50) document.runs = document.runs.slice(-50)
    await this.save(document)
    return run
  }

  /**
   * Patch a workflow run in place.
   * @param id - run id.
   * @param patch - fields to replace.
   * @returns the updated record, or `undefined` when the id is unknown.
   */
  async updateRun(id: string, patch: Partial<Omit<WorkflowRunRecord, 'id' | 'schemaVersion'>>): Promise<WorkflowRunRecord | undefined> {
    const document = await this.load()
    const current = document.runs.find(run => run.id === id)
    if (current === undefined) return undefined
    const updated: WorkflowRunRecord = { ...current, ...patch }
    document.runs = document.runs.map(run => (run.id === id ? updated : run))
    await this.save(document)
    return updated
  }

  /**
   * List workflow runs, newest first.
   * @param projectId - project id.
   * @param workflowId - optional workflow filter.
   * @returns the records.
   */
  async listRuns(projectId: string, workflowId?: string): Promise<WorkflowRunRecord[]> {
    const document = await this.load()
    return document.runs
      .filter(run => run.projectId === projectId && (workflowId === undefined || run.workflowId === workflowId))
      .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
  }

  /**
   * Close runs (and their in-flight nodes) left `running` by a process that went away.
   * @param reason - message filed with each closed run.
   * @returns how many runs were closed.
   */
  async failStaleRuns(reason: string): Promise<number> {
    const document = await this.load()
    const stamp = this.now().toISOString()
    let closed = 0
    document.runs = document.runs.map(run => {
      if (run.status !== 'running') return run
      closed += 1
      return {
        ...run, status: 'failed' as const, error: reason, finishedAt: stamp,
        nodeRuns: run.nodeRuns.map(node => (node.status === 'succeeded' || node.status === 'failed' || node.status === 'cancelled' || node.status === 'skipped'
          ? node
          : { ...node, status: 'cancelled' as const, error: reason, finishedAt: stamp })) as readonly WorkflowRunNodeRecord[],
      }
    })
    if (closed > 0) await this.save(document)
    return closed
  }

  /**
   * Record one generation attempt.
   * @param input - what the tool reported.
   * @returns the stored record.
   */
  async recordTask(input: TaskInput): Promise<TaskRecord> {
    const document = await this.load()
    const stamp = this.now().toISOString()
    const task: TaskRecord = {
      schemaVersion: WORKBENCH_SCHEMA_VERSION,
      id: newWorkbenchId('tsk'),
      kind: normalizeMediaKind(input.kind),
      status: normalizeTaskStatus(input.status),
      createdAt: input.startedAt ?? stamp,
      updatedAt: stamp,
      ...input.provider === undefined ? {} : { provider: input.provider },
      ...input.model === undefined ? {} : { model: input.model },
      ...input.prompt === undefined ? {} : { prompt: input.prompt },
      ...input.outputPath === undefined ? {} : { outputPath: input.outputPath },
      ...input.bytes === undefined ? {} : { bytes: input.bytes },
      ...input.projectId === undefined ? {} : { projectId: input.projectId },
      ...input.episodeId === undefined ? {} : { episodeId: input.episodeId },
      ...input.segmentId === undefined ? {} : { segmentId: input.segmentId },
      ...input.shotId === undefined ? {} : { shotId: input.shotId },
      ...input.origin === undefined ? {} : { origin: input.origin },
      ...input.batchId === undefined ? {} : { batchId: input.batchId },
      ...input.error === undefined ? {} : { error: input.error },
      ...input.notes === undefined || input.notes.length === 0 ? {} : { notes: [...input.notes] },
    }
    document.tasks.push(task)
    if (document.tasks.length > MAX_TASKS) document.tasks = document.tasks.slice(-MAX_TASKS)
    await this.save(document)
    return task
  }

  /**
   * Change an existing task (status, output, project).
   * @param id - task id.
   * @param patch - fields to change.
   * @returns the updated record, or `undefined` when the id is unknown.
   */
  async updateTask(id: string, patch: TaskPatch): Promise<TaskRecord | undefined> {
    const document = await this.load()
    const current = document.tasks.find(task => task.id === id)
    if (current === undefined) return undefined
    const updated: TaskRecord = {
      ...current,
      ...patch.status === undefined ? {} : { status: normalizeTaskStatus(patch.status) },
      ...patch.outputPath === undefined ? {} : { outputPath: patch.outputPath },
      ...patch.bytes === undefined ? {} : { bytes: patch.bytes },
      ...patch.projectId === undefined ? {} : { projectId: patch.projectId },
      ...patch.episodeId === undefined ? {} : { episodeId: patch.episodeId },
      ...patch.segmentId === undefined ? {} : { segmentId: patch.segmentId },
      ...patch.shotId === undefined ? {} : { shotId: patch.shotId },
      ...patch.origin === undefined ? {} : { origin: patch.origin },
      ...patch.batchId === undefined ? {} : { batchId: patch.batchId },
      ...patch.error === undefined ? {} : { error: patch.error },
      ...patch.provider === undefined || patch.provider === '' ? {} : { provider: patch.provider },
      ...patch.model === undefined || patch.model === '' ? {} : { model: patch.model },
      ...patch.notes === undefined ? {} : { notes: [...patch.notes] },
      updatedAt: this.now().toISOString(),
    }
    document.tasks = document.tasks.map(task => (task.id === id ? updated : task))
    await this.save(document)
    return updated
  }

  /**
   * 取一条生成任务（按 id）。客户端跟踪 `wait:false` 的宿主任务时用。
   * @param id - 任务 id。
   * @returns 记录；不存在时为 `undefined`。
   */
  async getTask(id: string): Promise<TaskRecord | undefined> {
    const document = await this.load()
    return document.tasks.find(task => task.id === id)
  }

  /**
   * List recorded generations, newest first.
   * @param limit - maximum entries.
   * @param projectId - restrict to one project (tasks filed into it).
   * @param episodeId - restrict to one episode.
   * @returns the records.
   */
  async listTasks(limit = 50, projectId?: string, episodeId?: string): Promise<TaskRecord[]> {
    const document = await this.load()
    return document.tasks
      .filter(task => projectId === undefined || task.projectId === projectId)
      .filter(task => episodeId === undefined || task.episodeId === episodeId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, Math.max(0, limit))
  }

  /**
   * 新建一条通用后台任务。
   *
   * 只负责落记录；执行与状态推进由 `BackgroundJobManager` 负责。保留的
   * `payload` 让宿主重启后可以恢复尚未开始的任务，`result` 让切回页面的
   * 客户端无需重新执行即可取回结果。
   * @param input - 端点、载荷与归属信息。
   * @returns 新建的记录（id 与时间戳由这里生成）。
   */
  async createBackgroundJob(input: BackgroundJobCreate): Promise<BackgroundJobRecord> {
    const document = await this.load()
    const stamp = this.now().toISOString()
    const lane = input.lane ?? input.kind ?? 'io'
    let payloadStored: unknown = input.payload
    let payloadOmitted = false
    try {
      const serialized = JSON.stringify(input.payload)
      if (serialized === undefined || serialized.length > MAX_BACKGROUND_PAYLOAD_CHARS) {
        payloadStored = null
        payloadOmitted = true
      }
    } catch {
      payloadStored = null
      payloadOmitted = true
    }
    const job: BackgroundJobRecord = {
      schemaVersion: WORKBENCH_SCHEMA_VERSION,
      id: newWorkbenchId('bg'),
      endpoint: input.endpoint,
      payload: payloadStored,
      ...payloadOmitted ? { payloadOmitted: true } : {},
      kind: lane,
      lane,
      status: input.status ?? 'queued',
      createdAt: stamp,
      updatedAt: stamp,
      ...input.summary === undefined || input.summary === '' ? {} : { summary: input.summary },
      ...input.projectId === undefined ? {} : { projectId: input.projectId },
      ...input.episodeId === undefined ? {} : { episodeId: input.episodeId },
      ...input.segmentId === undefined ? {} : { segmentId: input.segmentId },
      ...input.shotId === undefined ? {} : { shotId: input.shotId },
      ...input.origin === undefined ? {} : { origin: input.origin },
      ...input.dedupeKey === undefined ? {} : { dedupeKey: input.dedupeKey },
      attempts: 1,
    }
    document.backgroundJobs.push(job)
    this.pruneBackgroundJobs(document)
    await this.save(document)
    return job
  }

  /**
   * 改一条后台任务的状态 / 结果 / 错误。
   * @param id - 任务 id。
   * @param patch - 允许更新的字段。
   * @returns 更新后的记录；不存在时为 `undefined`。
   */
  async updateBackgroundJob(
    id: string,
    patch: BackgroundJobPatch,
    options: { readonly ifStatus?: readonly BackgroundJobStatus[] } = {},
  ): Promise<BackgroundJobRecord | undefined> {
    const document = await this.load()
    const current = document.backgroundJobs.find(job => job.id === id)
    if (current === undefined) return undefined
    // 条件更新：终态一旦写入，迟到的 running / succeeded / failed 都不能再覆盖它。
    // 取消与执行完成同时到达时，store 里的先到者胜出，调用方据返回值对齐内存。
    if (options.ifStatus !== undefined && !options.ifStatus.includes(current.status)) return current
    const updated: BackgroundJobRecord = {
      ...current,
      ...patch.status === undefined ? {} : { status: patch.status },
      ...patch.startedAt === undefined ? {} : { startedAt: patch.startedAt },
      ...patch.finishedAt === undefined ? {} : { finishedAt: patch.finishedAt },
      ...patch.error === undefined ? {} : { error: patch.error },
      ...patch.errorCode === undefined ? {} : { errorCode: patch.errorCode },
      ...patch.errorDetails === undefined ? {} : { errorDetails: patch.errorDetails },
      ...patch.result === undefined ? {} : { result: patch.result },
      ...patch.attempts === undefined ? {} : { attempts: patch.attempts },
      ...patch.summary === undefined ? {} : { summary: patch.summary },
      updatedAt: this.now().toISOString(),
    }
    document.backgroundJobs = document.backgroundJobs.map(job => (job.id === id ? updated : job))
    await this.save(document)
    return updated
  }

  /** 取一条后台任务。 */
  async getBackgroundJob(id: string): Promise<BackgroundJobRecord | undefined> {
    const document = await this.load()
    return document.backgroundJobs.find(job => job.id === id)
  }

  /**
   * 列后台任务（最新在前）。
   * @param filter - 可选项目 / 状态 / 数量过滤。
   * @returns 记录列表。
   */
  async listBackgroundJobs(filter: {
    readonly projectId?: string
    readonly statuses?: readonly BackgroundJobStatus[]
    readonly limit?: number
  } = {}): Promise<BackgroundJobRecord[]> {
    const document = await this.load()
    const allowed = filter.statuses === undefined ? undefined : new Set(filter.statuses)
    return document.backgroundJobs
      .filter(job => filter.projectId === undefined || job.projectId === filter.projectId)
      .filter(job => allowed === undefined || allowed.has(job.status))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, Math.max(0, filter.limit ?? 200))
  }

  /** 找同单飞键、仍在排队 / 运行中的任务。 */
  async findActiveBackgroundJob(dedupeKey: string): Promise<BackgroundJobRecord | undefined> {
    const document = await this.load()
    return document.backgroundJobs.find(job => job.dedupeKey === dedupeKey
      && (job.status === 'queued' || job.status === 'running'))
  }

  /**
   * 只保留最近的任务：活动任务永不淘汰，完成后最多留 `MAX_BACKGROUND_JOBS` 条，
   * 避免带大结果的旧任务把整份 JSON 拖肥。
   */
  private pruneBackgroundJobs(document: WorkbenchDocument): void {
    if (document.backgroundJobs.length <= MAX_BACKGROUND_JOBS) return
    const active = document.backgroundJobs.filter(job => job.status === 'queued' || job.status === 'running')
    const room = Math.max(0, MAX_BACKGROUND_JOBS - active.length)
    const done = room === 0
      ? []
      : document.backgroundJobs
        .filter(job => job.status !== 'queued' && job.status !== 'running')
        .slice(-room)
    const keep = new Set([...active, ...done])
    document.backgroundJobs = document.backgroundJobs.filter(job => keep.has(job))
  }

  /**
   * 列出一个剧集的集，按集号排序。
   *
   * 空剧集（含重构前的老剧集）首次访问时补建一个空的 Episode #1：旧剧集级剧本 / 分镜
   * 不迁移、不再展示，只保证集视图可用。
   * @param projectId - 剧集 id。
   * @returns 该剧集的集。
   * @throws {Error} 剧集不存在时。
   */
  /** 列出项目的批量生成任务（最新在后）。 */
  async listGenerationJobs(projectId: string): Promise<GenerationJob[]> {
    const document = await this.load()
    this.assertProject(document, projectId)
    return document.generationJobs.filter(job => job.projectId === projectId)
  }

  /** 按 id 取任务；不存在返回 undefined。 */
  async getGenerationJob(jobId: string): Promise<GenerationJob | undefined> {
    const document = await this.load()
    return document.generationJobs.find(job => job.id === jobId)
  }

  /**
   * 按剧本哈希找可续跑的任务，用于幂等判定。
   * 全部集失败的任务不算「可续跑」：它只会让下次点生成时拿回一堆旧错误，
   * 而新一次生成应建新任务。有 pending / running 或成功集的任务才复用。
   */
  async findActiveGenerationJob(projectId: string, scriptHash: string): Promise<GenerationJob | undefined> {
    const document = await this.load()
    return document.generationJobs.find(job => job.projectId === projectId
      && job.scriptHash === scriptHash
      && job.status !== 'cancelled'
      && job.items.some(item => item.status !== 'failed'))
  }

  /** 新建或整体替换一条任务（状态更新走这个，简单可靠）。 */
  async saveGenerationJob(job: GenerationJob): Promise<GenerationJob> {
    const document = await this.load()
    this.assertProject(document, job.projectId)
    const index = document.generationJobs.findIndex(candidate => candidate.id === job.id)
    if (index >= 0) document.generationJobs[index] = job
    else document.generationJobs.push(job)
    await this.save(document)
    return job
  }

  /**
   * 原子更新任务里的单个 item（并发 worker 专用）。
   *
   * 与 saveGenerationJob 的"整体替换"不同：这里每次都从最新 cache 里找到 job 和 item，
   * 只替换那一个 item，避免两个并发各持旧 items 快照、后写覆盖先写。
   * `expectedStatus` 提供 CAS 语义：只有 item 当前状态匹配才改（抢同一集时只有一个成功），
   * 不匹配返回 undefined，调用方据此跳过。
   */
  async patchGenerationJobItem(
    jobId: string,
    no: number,
    patch: Partial<GenerationJobItem>,
    expectedStatus?: GenerationJobItem['status'],
  ): Promise<GenerationJobItem | undefined> {
    // 串到链尾：load → CAS 判断 → 改 → save 全程不与其他 patch 交错，
    // 两个并发同时 claim 第 N 集时只有一个能通过 expectedStatus 检查。
    const run = async (): Promise<GenerationJobItem | undefined> => {
      const document = await this.load()
      const job = document.generationJobs.find(candidate => candidate.id === jobId)
      if (job === undefined) return undefined
      const index = job.items.findIndex(item => item.no === no)
      if (index < 0) return undefined
      const current = job.items[index]!
      if (expectedStatus !== undefined && current.status !== expectedStatus) return undefined
      const next = { ...current, ...patch } as GenerationJobItem
      const updatedJob = { ...job, items: job.items.map((item, i) => i === index ? next : item) }
      document.generationJobs = document.generationJobs.map(candidate => candidate.id === jobId ? updatedJob : candidate)
      await this.save(document)
      return next
    }
    const result = this.jobItemPatchChain.then(run, run)
    this.jobItemPatchChain = result.catch(() => undefined)
    return result
  }

  async listEpisodes(projectId: string): Promise<EpisodeRecord[]> {
    const document = await this.load()
    this.assertProject(document, projectId)
    let episodes = document.episodes.filter(episode => episode.projectId === projectId)
    if (episodes.length === 0) {
      const stamp = this.now().toISOString()
      const created = newEpisode(projectId, FIRST_EPISODE_NO, normalizeEpisodeTitle(undefined, FIRST_EPISODE_NO), stamp)
      document.episodes.push(created)
      await this.save(document)
      episodes = [created]
    }
    return [...episodes].sort((left, right) => left.no - right.no)
  }

  /**
   * 新建一集；集号缺省取当前最大值 +1（首集是第 0 集）。
   * @param projectId - 剧集 id。
   * @param input - 可选的标题、集号与分集表卡片。
   * @returns 新建的集。
   * @throws {Error} 剧集不存在、集号冲突或字段不合法时。
   */
  async createEpisode(projectId: string, input: EpisodeInput = {}): Promise<EpisodeRecord> {
    const document = await this.load()
    this.assertProject(document, projectId)
    const siblings = document.episodes.filter(episode => episode.projectId === projectId)
    const nextNo = siblings.length === 0
      ? FIRST_EPISODE_NO
      : Math.max(...siblings.map(episode => episode.no)) + 1
    const no = normalizeEpisodeNo(input.no, nextNo)
    if (siblings.some(episode => episode.no === no)) throw new Error(`第${no + 1}集已存在`)
    const stamp = this.now().toISOString()
    const card = normalizeEpisodeCard(input.card)
    const episode: EpisodeRecord = {
      ...newEpisode(projectId, no, normalizeEpisodeTitle(input.title, no), stamp),
      ...card === undefined ? {} : { card },
    }
    document.episodes.push(episode)
    await this.save(document)
    return episode
  }

  /**
   * 读取一整集（含分段、分镜与两类引用）。
   * @param episodeId - 集 id。
   * @returns 集记录。
   * @throws {Error} 集不存在时。
   */
  async getEpisode(episodeId: string): Promise<EpisodeRecord> {
    const document = await this.load()
    return this.findEpisode(document, episodeId)
  }

  /**
   * 按项目内的集号查集（生成时按 slice 序号复用/建集用）。
   * @returns 命中的集；同号多条时取数组里第一条，没有则 undefined。
   */
  async getEpisodeByNo(projectId: string, no: number): Promise<EpisodeRecord | undefined> {
    const document = await this.load()
    return document.episodes.find(episode => episode.projectId === projectId && episode.no === no)
  }

  /**
   * 部分更新一集；`script` 传字符串或 `{ text }` 都会刷新 `updatedAt`。
   * 改集号会按剧集内唯一校验；默认标题（`第n集`）跟随新集号。
   * @param episodeId - 集 id。
   * @param patch - 要改的字段。
   * @returns 更新后的集。
   * @throws {Error} 集不存在、集号冲突或字段不合法时。
   */
  async updateEpisode(episodeId: string, patch: EpisodePatch): Promise<EpisodeRecord> {
    const document = await this.load()
    const current = this.findEpisode(document, episodeId)
    const no = patch.no === undefined ? current.no : normalizeEpisodeNo(patch.no, current.no)
    if (no !== current.no) {
      const clash = document.episodes.some(episode => (
        episode.projectId === current.projectId && episode.id !== current.id && episode.no === no
      ))
      if (clash) throw new Error(`第${no + 1}集已存在`)
    }
    const stamp = this.now().toISOString()
    const remark = patch.remark === undefined ? undefined : normalizeRemark(patch.remark)
    const card = patch.card === undefined ? undefined : normalizeEpisodeCard(patch.card)
    // 旧默认标题「第0集」与新版「第1集」都视为可随集号改写的默认标题，避免存量集卡住。
    const isDefaultTitle = current.title === `第${current.no}集` || current.title === `第${current.no + 1}集`
    const title = patch.title === undefined
      ? isDefaultTitle && no !== current.no ? `第${no + 1}集` : current.title
      : normalizeEpisodeTitle(patch.title, no)
    const updated: EpisodeRecord = {
      ...current,
      no,
      title,
      ...patch.remark === undefined ? {} : remark === undefined ? { remark: undefined } : { remark },
      ...patch.card === undefined ? {} : card === undefined ? { card: undefined } : { card },
      ...patch.script === undefined ? {} : { script: { text: normalizeScriptText(readScriptText(patch.script)), updatedAt: stamp } },
      updatedAt: stamp,
    }
    this.replaceEpisode(document, updated)
    await this.save(document)
    return updated
  }

  /**
   * 删除一集；有归属任务时必须 `force`。
   * @param episodeId - 集 id。
   * @param force - 有归属任务时是否强制删除。
   * @returns 被删除的集。
   * @throws {Error} 集不存在，或存在归属任务且未 `force` 时。
   */
  async deleteEpisode(episodeId: string, force = false): Promise<EpisodeRecord> {
    const document = await this.load()
    const current = this.findEpisode(document, episodeId)
    const related = document.tasks.filter(task => task.episodeId === episodeId)
    if (related.length > 0 && !force) {
      throw new Error(`第${current.no + 1}集有 ${related.length} 个关联任务；确认后请传 force`)
    }
    document.episodes = document.episodes.filter(episode => episode.id !== episodeId)
    // 任务账本是历史记录：保留任务，只清掉悬空的集归属，避免按已删除的集继续筛选。
    document.tasks = document.tasks.map(task => (task.episodeId === episodeId ? { ...task, episodeId: undefined } : task))
    // 一集一图：集没了，固定 id 的画布也没有镜头可回写，留着就是点开全是失效 shotId 的孤儿。
    // 只按确定性 id 删这一张，用户自己复制的工作流（随机 id）不动。
    document.workflows = document.workflows.filter(workflow => workflow.id !== episodeWorkflowId(episodeId))
    await this.save(document)
    return current
  }

  /**
   * 重排一个剧集的集顺序，并把集号重编为 0..n-1；默认标题跟随集号。
   * @param projectId - 剧集 id。
   * @param order - 目标集 id 顺序。
   * @returns 重排后的集。
   * @throws {Error} 顺序不完整或含未知 id 时。
   */
  async reorderEpisodes(projectId: string, order: readonly string[]): Promise<EpisodeRecord[]> {
    const document = await this.load()
    this.assertProject(document, projectId)
    const current = document.episodes.filter(episode => episode.projectId === projectId).sort((left, right) => left.no - right.no)
    const reordered = applyReorder(current, order, '集')
    const stamp = this.now().toISOString()
    const next = reordered.map((episode, index): EpisodeRecord => {
      const no = index + FIRST_EPISODE_NO
      return {
        ...episode,
        no,
        title: episode.title === `第${episode.no}集` || episode.title === `第${episode.no + 1}集`
          ? `第${no + 1}集`
          : episode.title,
        updatedAt: stamp,
      }
    })
    document.episodes = document.episodes.map(episode => next.find(candidate => candidate.id === episode.id) ?? episode)
    await this.save(document)
    return next
  }

  /**
   * 集对剧集资源库的引用：list / add / remove / move（move 是剪切语义，改分类并改顺序）。
   * @param episodeId - 集 id。
   * @param action - 动作。
   * @param input - 资源 id、分类与目标顺序。
   * @returns 更新后的引用列表（按 order 排序）。
   * @throws {Error} 集 / 资源不存在，或动作参数不合法时。
   */
  async episodeResources(episodeId: string, action: EpisodeRefAction, input: EpisodeRefInput = {}): Promise<EpisodeResourceRef[]> {
    const document = await this.load()
    const current = this.findEpisode(document, episodeId)
    const resourceId = requireRefId(input.resourceId, 'resourceId')
    if (action === 'list') return [...current.resourceRefs].sort((left, right) => left.order - right.order)
    if (action === 'add' || action === 'move') {
      const resource = document.resources.find(candidate => candidate.id === resourceId && candidate.projectId === current.projectId)
      if (resource === undefined) throw new Error(`本剧集没有该资源：${resourceId}`)
    }
    const existing = current.resourceRefs.find(ref => ref.resourceId === resourceId)
    if (action === 'add' && existing !== undefined) throw new Error(`该资源已在本集引用中：${resourceId}`)
    if ((action === 'remove' || action === 'move') && existing === undefined) throw new Error(`该资源不在本集引用中：${resourceId}`)
    const category = input.category === undefined
      ? existing?.category ?? resolveRefCategory(document, current.projectId, resourceId)
      : normalizeEpisodeRefCategory(input.category)
    const rest = current.resourceRefs.filter(ref => ref.resourceId !== resourceId)
    const refs = action === 'remove'
      ? reindexRefs(rest)
      : arrangeResourceRefs(rest, { resourceId, category }, input.order)
    const updated: EpisodeRecord = { ...current, resourceRefs: refs, updatedAt: this.now().toISOString() }
    this.replaceEpisode(document, updated)
    await this.save(document)
    return refs
  }

  /**
   * 集对全局素材库的引用：list / add / remove / move。
   * @param episodeId - 集 id。
   * @param action - 动作。
   * @param input - 素材 id、分类与目标顺序。
   * @returns 更新后的引用列表（按 order 排序）。
   * @throws {Error} 集 / 素材不存在，或动作参数不合法时。
   */
  async episodeAssets(episodeId: string, action: EpisodeRefAction, input: EpisodeRefInput = {}): Promise<EpisodeAssetRef[]> {
    const document = await this.load()
    const current = this.findEpisode(document, episodeId)
    const assetId = requireRefId(input.assetId, 'assetId')
    if (action === 'list') return [...current.assetRefs].sort((left, right) => left.order - right.order)
    if ((action === 'add' || action === 'move') && !document.assets.some(candidate => candidate.id === assetId)) {
      throw new Error(`素材库里没有该素材：${assetId}`)
    }
    const existing = current.assetRefs.find(ref => ref.assetId === assetId)
    if (action === 'add' && existing !== undefined) throw new Error(`该素材已在本集引用中：${assetId}`)
    if ((action === 'remove' || action === 'move') && existing === undefined) throw new Error(`该素材不在本集引用中：${assetId}`)
    const category = input.category === undefined
      ? existing?.category ?? 'ungrouped'
      : normalizeEpisodeRefCategory(input.category)
    const rest = current.assetRefs.filter(ref => ref.assetId !== assetId)
    const refs = action === 'remove'
      ? reindexAssetRefs(rest)
      : arrangeAssetRefs(rest, { assetId, category }, input.order)
    const updated: EpisodeRecord = { ...current, assetRefs: refs, updatedAt: this.now().toISOString() }
    this.replaceEpisode(document, updated)
    await this.save(document)
    return refs
  }

  /**
   * 列出集内分段，按集内顺序排序。
   * @param episodeId - 集 id。
   * @returns 分段列表。
   * @throws {Error} 集不存在时。
   */
  async listSegments(episodeId: string): Promise<SegmentRecord[]> {
    const document = await this.load()
    return sortByOrder(this.findEpisode(document, episodeId).segments)
  }

  /**
   * 新建一条分段；顺序缺省追加到末尾。
   * @param episodeId - 集 id。
   * @param input - 提示词、时长、模型、技能与引用。
   * @returns 新建的分段。
   * @throws {Error} 集不存在或字段不合法时。
   */
  async createSegment(episodeId: string, input: SegmentInput = {}): Promise<SegmentRecord> {
    const document = await this.load()
    const current = this.findEpisode(document, episodeId)
    const imageModel = normalizeOptionalId(input.imageModel, '图片模型')
    const videoModel = normalizeOptionalId(input.videoModel, '视频模型')
    const videoResolution = normalizeOptionalId(input.videoResolution, '视频分辨率')
    const textModel = normalizeOptionalId(input.textModel, '文本模型')
    const skill = skillStackFields(input, 'director 技能')
    const sceneHeading = normalizeSceneHeading(input.sceneHeading)
    const charactersPresent = normalizeCharactersPresent(input.charactersPresent)
    const scenesPresent = normalizeScenesPresent(input.scenesPresent)
    const segment: SegmentRecord = {
      ...emptySegment(episodeId),
      order: resolveOrder(input.order, nextOrder(current.segments)),
      durationSec: normalizeSegmentDuration(input.durationSec),
      promptText: normalizePromptText(input.promptText),
      ...sceneHeading === undefined ? {} : { sceneHeading },
      ...charactersPresent === undefined ? {} : { charactersPresent },
      ...scenesPresent === undefined ? {} : { scenesPresent },
      ...imageModel === undefined ? {} : { imageModel },
      ...videoModel === undefined ? {} : { videoModel },
      ...videoResolution === undefined ? {} : { videoResolution },
      ...textModel === undefined ? {} : { textModel },
      ...skill.skillId === undefined ? {} : { skillId: skill.skillId },
      ...skill.skillIds === undefined ? {} : { skillIds: skill.skillIds },
      ...skill.skillDigest === undefined ? {} : { skillDigest: skill.skillDigest },
      refs: normalizeSegmentRefs(input.refs),
    }
    const segments = insertSegment(current.segments, segment)
    const updated: EpisodeRecord = { ...current, segments, updatedAt: this.now().toISOString() }
    this.replaceEpisode(document, updated)
    await this.save(document)
    return segments.find(candidate => candidate.id === segment.id) as SegmentRecord
  }

  /**
   * 部分更新一条分段；改 `order` 即移动位置。
   * @param segmentId - 分段 id。
   * @param patch - 要改的字段。
   * @returns 更新后的分段。
   * @throws {Error} 分段不存在或字段不合法时。
   */
  async updateSegment(segmentId: string, patch: SegmentPatch): Promise<SegmentRecord> {
    const document = await this.load()
    const { episode, segment } = this.findSegment(document, segmentId)
    const imageModel = normalizeOptionalId(patch.imageModel, '图片模型')
    const videoModel = normalizeOptionalId(patch.videoModel, '视频模型')
    const videoResolution = normalizeOptionalId(patch.videoResolution, '视频分辨率')
    const textModel = normalizeOptionalId(patch.textModel, '文本模型')
    const skill = skillStackFields(patch, 'director 技能')
    const sceneHeading = patch.sceneHeading === undefined ? undefined : normalizeSceneHeading(patch.sceneHeading)
    const charactersPresent = patch.charactersPresent === undefined ? undefined : normalizeCharactersPresent(patch.charactersPresent)
    const scenesPresent = patch.scenesPresent === undefined ? undefined : normalizeScenesPresent(patch.scenesPresent)
    const next: SegmentRecord = {
      ...segment,
      ...patch.promptText === undefined ? {} : { promptText: normalizePromptText(patch.promptText) },
      ...patch.durationSec === undefined ? {} : { durationSec: normalizeSegmentDuration(patch.durationSec) },
      ...patch.sceneHeading === undefined ? {} : sceneHeading === undefined ? { sceneHeading: undefined } : { sceneHeading },
      ...patch.charactersPresent === undefined ? {} : charactersPresent === undefined ? { charactersPresent: undefined } : { charactersPresent },
      ...patch.scenesPresent === undefined ? {} : scenesPresent === undefined ? { scenesPresent: undefined } : { scenesPresent },
      ...patch.imageModel === undefined ? {} : { imageModel },
      ...patch.videoModel === undefined ? {} : { videoModel },
      ...patch.videoResolution === undefined ? {} : { videoResolution },
      ...patch.textModel === undefined ? {} : { textModel },
      // 空 skillIds 是显式「本次无技能」：清掉旧主技能，而不是静默沿用。
      ...skill.clearSkill ? { skillId: undefined, skillIds: undefined, skillDigest: undefined } : {},
      ...skill.skillId === undefined ? {} : { skillId: skill.skillId },
      ...skill.skillIds === undefined ? {} : { skillIds: skill.skillIds },
      ...skill.skillDigest === undefined ? {} : { skillDigest: skill.skillDigest },
      ...patch.refs === undefined ? {} : { refs: normalizeSegmentRefs(patch.refs) },
    }
    const rest = episode.segments.filter(candidate => candidate.id !== segmentId)
    const segments = patch.order === undefined
      ? sortByOrder([...rest, next])
      : insertSegment(rest, { ...next, order: resolveOrder(patch.order, rest.length + FIRST_ORDER) })
    const updated: EpisodeRecord = { ...episode, segments, updatedAt: this.now().toISOString() }
    this.replaceEpisode(document, updated)
    await this.save(document)
    return updated.segments.find(candidate => candidate.id === segmentId) as SegmentRecord
  }

  /**
   * 删除一条分段；同一分段下的分镜一并删除。
   * @param segmentId - 分段 id。
   * @returns 被删除的分段。
   * @throws {Error} 分段不存在时。
   */
  async deleteSegment(segmentId: string): Promise<SegmentRecord> {
    const document = await this.load()
    const { episode, segment } = this.findSegment(document, segmentId)
    const updated: EpisodeRecord = {
      ...episode,
      segments: reindexOrder(episode.segments.filter(candidate => candidate.id !== segmentId)),
      storyboards: episode.storyboards.filter(storyboard => storyboard.segmentId !== segmentId),
      updatedAt: this.now().toISOString(),
    }
    this.replaceEpisode(document, updated)
    await this.save(document)
    return segment
  }

  /**
   * 列出集内分镜。
   * @param episodeId - 集 id。
   * @returns 分镜列表。
   * @throws {Error} 集不存在时。
   */
  async listStoryboards(episodeId: string): Promise<StoryboardRecord[]> {
    const document = await this.load()
    return [...this.findEpisode(document, episodeId).storyboards]
  }

  /**
   * 读取一组分镜。
   * @param storyboardId - 分镜 id。
   * @returns 分镜记录。
   * @throws {Error} 分镜不存在时。
   */
  async getStoryboard(storyboardId: string): Promise<StoryboardRecord> {
    const document = await this.load()
    for (const episode of document.episodes) {
      const found = episode.storyboards.find(storyboard => storyboard.id === storyboardId)
      if (found !== undefined) return found
    }
    throw new Error(`未知的分镜：${storyboardId}`)
  }

  /**
   * 写入一组分镜：无 `id` 新建，有 `id` 整组替换；同时回填分段的 `storyboardId`。
   * @param input - 分段 id、可选分镜 id、技能与镜头数组。
   * @returns 写入后的分镜。
   * @throws {Error} 分段 / 分镜不存在、跨集写入或镜头不合法时。
   */
  async upsertStoryboard(input: StoryboardInput): Promise<StoryboardRecord> {
    const document = await this.load()
    const { episode } = this.findSegment(document, input.segmentId)
    if (input.episodeId !== undefined && input.episodeId !== episode.id) {
      throw new Error(`分段属于第${episode.no + 1}集，不能写入 ${input.episodeId}`)
    }
    const existing = input.id === undefined ? undefined : episode.storyboards.find(storyboard => storyboard.id === input.id)
    if (input.id !== undefined && existing === undefined) throw new Error(`未知的分镜：${input.id}`)
    const skill = skillStackFields(input, 'reverse 技能')
    const stamp = this.now().toISOString()
    const storyboard: StoryboardRecord = {
      schemaVersion: WORKBENCH_SCHEMA_VERSION,
      id: existing?.id ?? newWorkbenchId('sb'),
      episodeId: episode.id,
      segmentId: input.segmentId,
      ...skill.skillId === undefined ? {} : { skillId: skill.skillId },
      ...skill.skillIds === undefined ? {} : { skillIds: skill.skillIds },
      ...skill.skillDigest === undefined ? {} : { skillDigest: skill.skillDigest },
      shots: normalizeShots(input.shots),
      updatedAt: stamp,
    }
    const storyboards = existing === undefined
      ? [...episode.storyboards, storyboard]
      : episode.storyboards.map(candidate => (candidate.id === storyboard.id ? storyboard : candidate))
    const segments = episode.segments.map(candidate => (
      candidate.id === input.segmentId ? { ...candidate, storyboardId: storyboard.id } : candidate
    ))
    const updated: EpisodeRecord = { ...episode, storyboards, segments, updatedAt: stamp }
    this.replaceEpisode(document, updated)
    await this.save(document)
    return storyboard
  }

  /**
   * 画布 → 剧本的反向字段回写：按工作流节点的 `shotId` 改已存在镜头的分镜字段。
   *
   * 只改字段、不增删镜头、不碰分段与剧集结构；`shotId` 在剧本里找不到就跳过（画布可能被
   * 手工改过 id，绝不因此新建镜头）。返回实际改动的镜头数，供界面提示与测试断言。
   * @param workflowId - 已保存的工作流 id（从 store 读最新图，不信任客户端传来的图）。
   * @returns 改动的镜头数。
   * @throws {Error} 工作流不存在时。
   */
  async syncShotFieldsFromWorkflow(workflowId: string): Promise<number> {
    const document = await this.load()
    const workflow = document.workflows.find(candidate => candidate.id === workflowId)
    if (workflow === undefined) throw new Error(`未知的工作流：${workflowId}`)
    const patches = collectShotFieldPatches(workflow)
    if (patches.size === 0) return 0

    let changed = 0
    for (const episode of document.episodes) {
      const storyboards = applyShotFieldPatches(episode.storyboards, patches)
      if (storyboards.every((storyboard, index) => storyboard === episode.storyboards[index])) continue
      changed += storyboards.reduce((total, storyboard, index) => (
        total + storyboard.shots.reduce((count, shot, shotIndex) => (
          shot === episode.storyboards[index]?.shots[shotIndex] ? count : count + 1
        ), 0)
      ), 0)
      this.replaceEpisode(document, { ...episode, storyboards, updatedAt: this.now().toISOString() })
    }
    if (changed > 0) await this.save(document)
    return changed
  }

  /**
   * 删除一组分镜，并清掉分段的 `storyboardId` 回填。
   * @param storyboardId - 分镜 id。
   * @returns 被删除的分镜。
   * @throws {Error} 分镜不存在时。
   */
  async deleteStoryboard(storyboardId: string): Promise<StoryboardRecord> {
    const document = await this.load()
    const episode = document.episodes.find(candidate => candidate.storyboards.some(storyboard => storyboard.id === storyboardId))
    if (episode === undefined) throw new Error(`未知的分镜：${storyboardId}`)
    const removed = episode.storyboards.find(storyboard => storyboard.id === storyboardId) as StoryboardRecord
    const updated: EpisodeRecord = {
      ...episode,
      storyboards: episode.storyboards.filter(storyboard => storyboard.id !== storyboardId),
      segments: episode.segments.map(segment => (
        segment.storyboardId === storyboardId ? { ...segment, storyboardId: undefined } : segment
      )),
      updatedAt: this.now().toISOString(),
    }
    this.replaceEpisode(document, updated)
    await this.save(document)
    return removed
  }

  /**
   * 校验剧集存在。
   * @param document - 当前文档。
   * @param projectId - 剧集 id。
   * @throws {Error} 剧集不存在时。
   */
  private assertProject(document: WorkbenchDocument, projectId: string): void {
    if (!document.projects.some(project => project.id === projectId)) throw new Error(`未知的剧集：${projectId}`)
  }

  /**
   * 查找一集。
   * @param document - 当前文档。
   * @param episodeId - 集 id。
   * @returns 集记录。
   * @throws {Error} 集不存在时。
   */
  private findEpisode(document: WorkbenchDocument, episodeId: string): EpisodeRecord {
    const episode = document.episodes.find(candidate => candidate.id === episodeId)
    if (episode === undefined) throw new Error(`未知的集：${episodeId}`)
    return episode
  }

  /**
   * 跨集查找一条分段。
   * @param document - 当前文档。
   * @param segmentId - 分段 id。
   * @returns 所属集与分段。
   * @throws {Error} 分段不存在时。
   */
  private findSegment(document: WorkbenchDocument, segmentId: string): { episode: EpisodeRecord; segment: SegmentRecord } {
    for (const episode of document.episodes) {
      const segment = episode.segments.find(candidate => candidate.id === segmentId)
      if (segment !== undefined) return { episode, segment }
    }
    throw new Error(`未知的分段：${segmentId}`)
  }

  /**
   * 用新记录替换文档里的同一集。
   * @param document - 当前文档。
   * @param next - 更新后的集。
   */
  private replaceEpisode(document: WorkbenchDocument, next: EpisodeRecord): void {
    document.episodes = document.episodes.map(episode => (episode.id === next.id ? next : episode))
  }

  /**
   * Close generations that were still `running` when the process went away.
   *
   * Without this, a crash or a host restart would leave rows reading "running"
   * forever, and the workbench would offer to cancel something that no longer
   * exists.
   * @param reason - message filed with each closed task.
   * @returns how many records were closed.
   */
  async failStaleRunning(reason: string): Promise<number> {
    const document = await this.load()
    const stamp = this.now().toISOString()
    let closed = 0
    document.tasks = document.tasks.map(task => {
      // 排队中的任务也属于上一个进程：本进程没有它的执行体，留在界面上只会
      // 永远显示「排队中」却永远不会开跑。与 running 一样如实收尾。
      if (task.status !== 'running' && task.status !== 'queued') return task
      closed += 1
      return { ...task, status: 'failed' as TaskStatus, error: reason, updatedAt: stamp }
    })
    if (closed > 0) await this.save(document)
    return closed
  }

  /**
   * 清理「项目已删、记录还在」的孤儿数据。
   * 判定依据只有项目存在性（projectId 不在项目表里），与剧本内容无关：
   * 只清 episodes / generationJobs / backgroundJobs / roleAppearanceByProject，
   * tasks 历史账本按既有契约保留（产物文件仍在磁盘上）。返回是否发生清理，
   * 供 readDocument 决定是否写回磁盘完成瘦身。
   */
  static pruneOrphans(document: WorkbenchDocument): { document: WorkbenchDocument; removed: number } {
    return pruneOrphanRecords(document)
  }

  /** 把任意读到的对象补成完整文档（缺字段补默认值）。 */
  private normalize(raw: Partial<WorkbenchDocument>): WorkbenchDocument {
    return {
      schemaVersion: raw.schemaVersion ?? WORKBENCH_SCHEMA_VERSION,
      projects: raw.projects ?? [],
      assets: raw.assets ?? [],
      tasks: raw.tasks ?? [],
      resources: raw.resources ?? [],
      workflows: raw.workflows ?? [],
      runs: raw.runs ?? [],
      timelines: raw.timelines ?? [],
      nodeCache: raw.nodeCache ?? [],
      resourceUsage: raw.resourceUsage ?? [],
      exportPresets: raw.exportPresets ?? [],
      episodes: raw.episodes ?? [],
      reviewNotes: (raw.reviewNotes ?? []).filter(record => typeof record?.timelineId === 'string'),
      // 链接只做形状层过滤：`reviewUrl` 不是字符串的条目留着也没用，读到界面还得再防一遍
      reviewShares: (raw.reviewShares ?? []).filter(record => typeof record?.timelineId === 'string'
        && Array.isArray(record.shares)),
      // 批量生成任务：旧工作台没有这个字段，缺就当空
      generationJobs: (raw.generationJobs ?? []).filter(record => typeof record?.id === 'string'
        && Array.isArray(record.slices) && Array.isArray(record.items)),
      // 通用后台任务：旧工作台没有这个字段，形状不对的条目不进内存（免得执行时读空端点）
      backgroundJobs: (raw.backgroundJobs ?? []).filter(record => typeof record?.id === 'string'
        && typeof record?.endpoint === 'string'),
      // 项目级角色外貌基线：旧工作台没有这个字段，缺就当空
      roleAppearanceByProject: raw.roleAppearanceByProject ?? {},
    }
  }

  /** Read the document, caching it after the first read. */
  private async load(): Promise<WorkbenchDocument> {
    if (this.cache !== undefined) return this.cache
    this.loading ??= this.readDocument()
    return this.loading
  }

  /** Perform the one read that populates {@link cache}. */
  private async readDocument(): Promise<WorkbenchDocument> {
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8')) as Record<string, unknown>
      // 预发布阶段只认当前 schema：没有迁移链，也不猜字段。旧版本文件整份留证后
      // 以空工作台重开——宁可让开发期的数据留在 `.legacy-v<N>` 里，也不要把半懂的
      // 字段写回磁盘。
      const declared = typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : WORKBENCH_SCHEMA_VERSION
      if (declared !== WORKBENCH_SCHEMA_VERSION) {
        const backup = `${this.file}.legacy-v${declared}`
        await copyFile(this.file, backup).catch(() => undefined)
        console.warn(
          `image-video workbench: 数据是 v${declared}，当前只支持 v${WORKBENCH_SCHEMA_VERSION}；`
          + `已留证到 ${backup}，以空工作台继续`,
        )
        this.cache = emptyDocument()
        await this.save(this.cache).catch(() => undefined)
        return this.cache
      }
      const normalized = this.normalize(parsed as Partial<WorkbenchDocument>)
      const { document, removed } = pruneOrphanRecords(normalized)
      this.cache = document
      // 启动时自愈：历史删项目遗留的孤儿一次清掉并写回磁盘，让重启后文件真正瘦身。
      // 失败不阻断读取（下次启动仍会再试），只当内存中已清干净。
      if (removed > 0) await this.save(this.cache).catch(() => undefined)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        // 商用底线：**数据坏了也不能把用户卡死**。
        // 顺序：主文件 → `<file>.bak`（上次成功保存的副本）→ 把坏文件留证后以空工作台继续。
        const reason = error instanceof Error ? error.message : String(error)
        const backup = `${this.file}.bak`
        const recovered = await readFile(backup, 'utf8').then(text => JSON.parse(text)).catch(() => undefined)
        if (recovered !== undefined && typeof recovered === 'object' && recovered !== null) {
          this.cache = pruneOrphanRecords(this.normalize(recovered as Partial<WorkbenchDocument>)).document
          await copyFile(this.file, `${this.file}.corrupt-${Date.now()}`).catch(() => undefined)
          return this.cache
        }
        await copyFile(this.file, `${this.file}.corrupt-${Date.now()}`).catch(() => undefined)
        throw new Error(
          `工作台数据文件读不出来（${this.file}）：${reason}。`
          + `已把坏文件留证为 .corrupt-*；可以删掉原文件让插件以空工作台重来，`
          + `或者把一份可用的 ${this.file}.bak 放回去再重启。`,
          { cause: error },
        )
      }
      this.cache = emptyDocument()
    }
    return this.cache
  }

  /**
   * 标记改动并落盘。
   *
   * 关键点：**不在调用时序列化整份文档**。过去每次 save 都在入队前 `JSON.stringify`
   * 一份整文档字符串，几百个并发保存同时驻留数百份（每份按 UTF-16 算约 2× 字节数），
   * 宿主 4 GB 堆在生成剧本后的回写风暴里被瞬间打满。现改为：
   * - 同一时刻只有一个 drain 循环在跑，最多 1 份在途序列化字符串；
   * - 写盘期间到达的并发 save 只置脏并挂到同一个 waiter 列表，一次尾写一起落盘；
   * - `batch()` 内所有 save 只置脏，事务结束统一写一次；
   * - 摘要相同则跳过写盘（sha256 只留摘要，不长期持有整份字符串）。
   */
  private async save(document: WorkbenchDocument): Promise<void> {
    this.cache = document
    this.dirty = true
    if (this.batchDepth > 0) return
    await this.flush()
  }

  /** 请求一次落盘：与在途写合并，返回的 promise 在包含本次改动的写成功后 resolve。 */
  private flush(): Promise<void> {
    if (this.batchDepth > 0) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      this.waiters.push({ resolve, reject })
      this.ensureDrain()
    })
  }

  /** 保证有且只有一个 drain 在跑；drain 收尾瞬间新到的 save 会再拉起一轮，避免等待者悬空。 */
  private ensureDrain(): void {
    if (this.saving !== undefined) return
    this.saving = this.drain().finally(() => {
      this.saving = undefined
      if (this.dirty) this.ensureDrain()
    })
  }

  /** 单飞写循环：只要还有未落盘的脏标记，就串行写一次并唤醒这一批的等待者。 */
  private async drain(): Promise<void> {
    while (this.dirty) {
      this.dirty = false
      const waiters = this.waiters
      this.waiters = []
      try {
        await this.writeOnce()
        for (const waiter of waiters) waiter.resolve()
      } catch (error) {
        for (const waiter of waiters) waiter.reject(error)
      }
    }
  }

  /** 真正写一次磁盘：临时文件 + rename 原子替换，再用硬链接镜像 `.bak`。 */
  private async writeOnce(): Promise<void> {
    const document = this.cache
    if (document === undefined) return
    // 紧凑序列化：美化缩进对程序读取无价值，却让内存临时字符串与磁盘文件都大出三成。
    const serialized = `${JSON.stringify(document)}\n`
    const digest = createHash('sha256').update(serialized).digest('hex')
    // 没有变化就别碰磁盘（轮询/重复保存很常见，省掉无意义的写放大）
    if (digest === this.lastDigest) return
    await mkdir(dirname(this.file), { recursive: true })
    this.writeSequence += 1
    const temporary = `${this.file}.${process.pid}.${this.writeSequence}.tmp`
    try {
      await writeFile(temporary, serialized, 'utf8')
      // Windows 的 rename 在目标被占用（杀软/编辑器）时可能短暂失败，重试几次再放弃。
      await renameWithRetry(temporary, this.file)
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined)
      throw error
    }
    this.writeCount += 1
    this.lastDigest = digest
    // 成功落盘后再镜像一份 .bak：这是"损坏自动恢复"的数据来源，
    // 且镜像的是**最新成功状态**（恢复时不丢最后一次保存）
    await this.refreshBackup()
  }

  /**
   * 把最新主文件镜像为 `.bak`。
   *
   * 用 `COPYFILE_FICLONE`：macOS/APFS 上走写时复制克隆（近乎零成本、不复制数据），且
   * `.bak` 与主文件是**互相独立**的——别人原地覆写主文件不会连带改坏备份（硬链接做不到这点）；
   * 不支持克隆的文件系统（如 Windows NTFS/FAT）由 Node 自动退回普通复制，仍保持独立与可用。
   */
  private async refreshBackup(): Promise<void> {
    const backup = `${this.file}.bak`
    await copyFile(this.file, backup, constants.COPYFILE_FICLONE).catch(() => undefined)
  }
}

/**
 * 跨平台原子替换：rename 失败（Windows 目标文件被占用 / 杀软扫描）时短暂退避重试。
 * @param source - 已写好的临时文件。
 * @param target - 目标文件。
 */
async function renameWithRetry(source: string, target: string): Promise<void> {
  let lastError: unknown
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await rename(source, target)
      return
    } catch (error) {
      lastError = error
      await new Promise(resolve => setTimeout(resolve, 20 * (attempt + 1)))
    }
  }
  throw lastError
}

/**
 * Where a deployment keeps its workbench data, derived from the output
 * directory so no extra configuration is needed: `<outputsDir>/../image-video-workbench`.
 * @param outputsDir - absolute output directory in use.
 * @returns the absolute data directory.
 */
export function resolveWorkbenchDirectory(outputsDir: string): string {
  return join(dirname(outputsDir), 'image-video-workbench')
}

/**
 * 按集内顺序号排序。
 * @param items - 带 `order` 的条目。
 * @returns 排序后的副本。
 */
function sortByOrder<T extends { readonly order: number }>(items: readonly T[]): T[] {
  return [...items].sort((left, right) => left.order - right.order)
}

/**
 * 把分段顺序号重编为 1..n，删段后保持连续。
 * @param segments - 分段列表。
 * @returns 重编号后的分段。
 */
function reindexOrder(segments: readonly SegmentRecord[]): SegmentRecord[] {
  return sortByOrder(segments).map((segment, index) => ({ ...segment, order: index + FIRST_ORDER }))
}

/**
 * 把一条分段插到目标顺序位置，并重编全部顺序号。
 * @param segments - 现有分段（不含待插入项）。
 * @param segment - 待插入分段；其 `order` 是目标位置。
 * @returns 插入并重编号后的分段。
 */
function insertSegment(segments: readonly SegmentRecord[], segment: SegmentRecord): SegmentRecord[] {
  const sorted = sortByOrder(segments)
  const index = Math.min(Math.max(segment.order - FIRST_ORDER, 0), sorted.length)
  return [...sorted.slice(0, index), segment, ...sorted.slice(index)]
    .map((entry, position) => ({ ...entry, order: position + FIRST_ORDER }))
}

/**
 * 校验顺序号。
 * @param value - 原始输入；缺省用调用方给的位置。
 * @param fallback - 缺省位置。
 * @returns 正整数顺序号。
 * @throws {Error} 非正整数时。
 */
function resolveOrder(value: unknown, fallback: number): number {
  if (value === undefined || value === null) return Math.max(fallback, FIRST_ORDER)
  if (typeof value !== 'number' || !Number.isInteger(value) || value < FIRST_ORDER) {
    throw new Error('顺序必须是正整数')
  }
  return value
}

/**
 * 校验集级引用动作里的对象 id。
 * @param value - 原始输入。
 * @param label - 错误信息里的字段名。
 * @returns 去空白后的 id。
 * @throws {Error} 非字符串或为空时。
 */
function requireRefId(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label} 必须是非空字符串`)
  return value.trim()
}

/**
 * 取出剧本正文：兼容纯字符串与 `{ text }` 两种入参。
 * @param value - 原始输入。
 * @returns 待校验的正文值。
 */
function readScriptText(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value
  return (value as { text?: unknown }).text
}

/**
 * 按资源自身的分类给出集内引用分类（2026-12-02 起 `folder` 是本集/本剧共用的下拉值）。
 * 老资源没有 `folder` 时回落 `kind`；`brand` 等不可入集的分类落到「未分组」。
 * @param document - 当前文档。
 * @param projectId - 剧集 id。
 * @param resourceId - 资源 id。
 * @returns 集内引用分类。
 */
function resolveRefCategory(document: WorkbenchDocument, projectId: string, resourceId: string): EpisodeRefCategory {
  const resource = document.resources.find(candidate => candidate.id === resourceId && candidate.projectId === projectId)
  if (resource === undefined) return DEFAULT_EPISODE_REF_CATEGORY
  return EPISODE_REF_CATEGORIES.find(category => category === resource.folder)
    ?? EPISODE_REF_CATEGORIES.find(category => category === resource.kind)
    ?? DEFAULT_EPISODE_REF_CATEGORY
}

/**
 * 把资源引用顺序号重编为 1..n。
 * @param refs - 资源引用。
 * @returns 重编号后的引用。
 */
function reindexRefs(refs: readonly EpisodeResourceRef[]): EpisodeResourceRef[] {
  return sortByOrder(refs).map((ref, index) => ({ ...ref, order: index + FIRST_ORDER }))
}

/**
 * 把素材引用顺序号重编为 1..n。
 * @param refs - 素材引用。
 * @returns 重编号后的引用。
 */
function reindexAssetRefs(refs: readonly EpisodeAssetRef[]): EpisodeAssetRef[] {
  return sortByOrder(refs).map((ref, index) => ({ ...ref, order: index + FIRST_ORDER }))
}

/**
 * 把一个资源引用插到目标顺序位置，并重编全部顺序号。
 * @param refs - 现有引用（不含待插入项）。
 * @param ref - 待插入的引用（`order` 由本函数填充）。
 * @param order - 目标位置。
 * @returns 插入并重编号后的引用。
 */
function arrangeResourceRefs(
  refs: readonly EpisodeResourceRef[],
  ref: Pick<EpisodeResourceRef, 'resourceId' | 'category'>,
  order: unknown,
): EpisodeResourceRef[] {
  const sorted = sortByOrder(refs)
  const target = resolveOrder(order, sorted.length + FIRST_ORDER)
  const index = Math.min(Math.max(target - FIRST_ORDER, 0), sorted.length)
  return [...sorted.slice(0, index), { ...ref, order: target }, ...sorted.slice(index)]
    .map((entry, position) => ({ ...entry, order: position + FIRST_ORDER }))
}

/**
 * 把一个素材引用插到目标顺序位置，并重编全部顺序号。
 * @param refs - 现有引用（不含待插入项）。
 * @param ref - 待插入的引用（`order` 由本函数填充）。
 * @param order - 目标位置。
 * @returns 插入并重编号后的引用。
 */
function arrangeAssetRefs(
  refs: readonly EpisodeAssetRef[],
  ref: Pick<EpisodeAssetRef, 'assetId' | 'category'>,
  order: unknown,
): EpisodeAssetRef[] {
  const sorted = sortByOrder(refs)
  const target = resolveOrder(order, sorted.length + FIRST_ORDER)
  const index = Math.min(Math.max(target - FIRST_ORDER, 0), sorted.length)
  return [...sorted.slice(0, index), { ...ref, order: target }, ...sorted.slice(index)]
    .map((entry, position) => ({ ...entry, order: position + FIRST_ORDER }))
}
