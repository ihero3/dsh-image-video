/**
 * 后台任务调度器（宿主侧）。
 *
 * 目标不是「把 RPC 改成异步」这么简单，而是让**任务本身**脱离客户端调用而存在：
 * - 提交后立刻返回账本记录（queued），执行在宿主内推进；
 * - 状态（queued → running → succeeded / failed / cancelled）写进 `WorkbenchStore`，
 *   客户端切页 / 重新挂载 / 刷新后按记录就能看到真实状态；
 * - 文本 / 媒体 / 文件三个分道各有并发上限，多个任务可以同时推进，互不饿死；
 * - 页面卸载、RPC 断开都不触发取消；只有显式 `cancel` 或插件卸载才会中止；
 * - 进程重启后：`running` 一律如实标失败（无法继续），`queued` 可以安全恢复排队
 *   （它还没真正开始）。
 *
 * 这里不认任何具体端点：执行体由调用方注入（宿主用 RPC 分发函数）。这样
 * 端点语义留在 `host/rpc.ts`，调度与持久化只在这一处。
 *
 * @module dsh-image-video/workbench/background-job-manager
 */
import { backgroundLaneFor, type BackgroundJobInput, type BackgroundJobLane, type BackgroundJobRecord } from './background-jobs.ts'
import type { BackgroundJobCreate, WorkbenchStore } from './store.ts'

/** 默认并发：模型、媒体、文件各两路，合计最多六路同时推进。 */
export const DEFAULT_BACKGROUND_CONCURRENCY: Readonly<Record<BackgroundJobLane, number>> = {
  text: 2,
  media: 2,
  io: 2,
}

/** 执行体：调用方提供，按端点跑真实逻辑；收到 abort 应尽快收手。 */
export type BackgroundJobRunner = (
  endpoint: string,
  payload: unknown,
  signal: AbortSignal,
) => Promise<unknown>

export interface BackgroundJobManagerOptions {
  readonly store: WorkbenchStore
  readonly run: BackgroundJobRunner
  /** 覆盖各分道并发上限（测试与性能调参用）。 */
  readonly concurrency?: Partial<Record<BackgroundJobLane, number>>
  readonly now?: () => Date
  readonly onError?: (message: string) => void
}

/** 一个正在跑的任务。 */
interface ActiveRun {
  readonly controller: AbortController
}

/**
 * 后台任务调度器。一个插件实例一份。
 */
export class BackgroundJobManager {
  private readonly store: WorkbenchStore
  private readonly run: BackgroundJobRunner
  private readonly now: () => Date
  private readonly onError: (message: string) => void
  private readonly concurrency: Record<BackgroundJobLane, number>
  private readonly jobs = new Map<string, BackgroundJobRecord>()
  /** 完整请求载荷（含未落盘的大载荷），执行 / 重试时用；列表与账本只带摘要。 */
  private readonly payloads = new Map<string, unknown>()
  private readonly active = new Map<string, ActiveRun>()
  private readonly lanes: Record<BackgroundJobLane, string[]> = { text: [], media: [], io: [] }
  private readonly ready: Promise<void>
  private disposed = false

  constructor(options: BackgroundJobManagerOptions) {
    this.store = options.store
    this.run = options.run
    this.now = options.now ?? (() => new Date())
    this.onError = options.onError ?? ((message: string) => { console.warn(`image-video background: ${message}`) })
    this.concurrency = {
      text: positiveLimit(options.concurrency?.text, DEFAULT_BACKGROUND_CONCURRENCY.text),
      media: positiveLimit(options.concurrency?.media, DEFAULT_BACKGROUND_CONCURRENCY.media),
      io: positiveLimit(options.concurrency?.io, DEFAULT_BACKGROUND_CONCURRENCY.io),
    }
    this.ready = this.recover().catch(error => {
      this.onError(`恢复后台任务失败：${error instanceof Error ? error.message : String(error)}`)
    })
  }

  /** 等恢复流程结束（提交 / 查询前调用，避免读到恢复一半的状态）。 */
  async waitForRecovery(): Promise<void> {
    await this.ready
  }

  /**
   * 提交一个后台任务。同 `dedupeKey` 已在排队/运行时直接返回原任务。
   * @param input - 端点、载荷与归属。
   * @returns 新建（或复用）的任务记录。
   */
  async submit(input: BackgroundJobInput): Promise<BackgroundJobRecord> {
    await this.ready
    if (this.disposed) throw new Error('后台任务调度器已停止')
    if (input.dedupeKey !== undefined && input.dedupeKey !== '') {
      const active = [...this.jobs.values()].find(job => job.dedupeKey === input.dedupeKey
        && (job.status === 'queued' || job.status === 'running'))
      if (active !== undefined) return active
      const stored = await this.store.findActiveBackgroundJob(input.dedupeKey)
      if (stored !== undefined) {
        this.jobs.set(stored.id, stored)
        if (stored.payloadOmitted !== true) this.payloads.set(stored.id, stored.payload)
        return stored
      }
    }
    const lane = backgroundLaneFor(input.endpoint)
    const created: BackgroundJobCreate = {
      endpoint: input.endpoint,
      payload: input.payload,
      summary: input.summary,
      projectId: input.projectId,
      episodeId: input.episodeId,
      segmentId: input.segmentId,
      shotId: input.shotId,
      origin: input.origin,
      dedupeKey: input.dedupeKey,
      lane,
      kind: lane,
      status: 'queued',
    }
    const job = await this.store.createBackgroundJob(created)
    this.jobs.set(job.id, job)
    // 大载荷可能没进账本，但本进程仍要拿着它执行。
    this.payloads.set(job.id, input.payload)
    this.enqueue(job.id, job.lane)
    return job
  }

  /** 按 id 取任务。 */
  async get(id: string): Promise<BackgroundJobRecord | undefined> {
    await this.ready
    const cached = this.jobs.get(id)
    if (cached !== undefined) return cached
    const stored = await this.store.getBackgroundJob(id)
    if (stored !== undefined) {
      this.jobs.set(id, stored)
      if (stored.payloadOmitted !== true) this.payloads.set(id, stored.payload)
    }
    return stored
  }

  /**
   * 列任务（最新在前）。
   * @param filter - 可选项目 / 状态 / 数量。
   * @returns 记录列表。
   */
  async list(filter: {
    readonly projectId?: string
    readonly statuses?: readonly BackgroundJobRecord['status'][]
    readonly limit?: number
  } = {}): Promise<BackgroundJobRecord[]> {
    await this.ready
    const allowed = filter.statuses === undefined ? undefined : new Set(filter.statuses)
    return [...this.jobs.values()]
      .filter(job => filter.projectId === undefined || job.projectId === filter.projectId)
      .filter(job => allowed === undefined || allowed.has(job.status))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, Math.max(0, filter.limit ?? 200))
  }

  /**
   * 取消任务：排队中的直接摘掉，运行中的发 abort。终态立刻写 `cancelled`，
   * 之后执行体即使回来也不覆盖（避免「取消后突然成功」）。
   * @param id - 任务 id。
   * @returns 是否确实取消了一个活动任务。
   */
  async cancel(id: string): Promise<boolean> {
    await this.ready
    const job = this.jobs.get(id) ?? await this.store.getBackgroundJob(id)
    if (job === undefined) return false
    this.jobs.set(id, job)
    if (job.status !== 'queued' && job.status !== 'running') return false
    this.removeFromLane(id, job.lane)
    this.active.get(id)?.controller.abort()
    this.active.delete(id)
    const stamp = this.now().toISOString()
    const updated: BackgroundJobRecord = {
      ...job, status: 'cancelled', finishedAt: stamp, updatedAt: stamp,
      error: job.status === 'queued' ? '排队时已取消' : '已取消',
    }
    this.jobs.set(id, updated)
    const stored = await this.store.updateBackgroundJob(id, {
      status: 'cancelled', finishedAt: stamp,
      error: updated.error,
    }, { ifStatus: ['queued', 'running'] }).catch(error => {
      this.onError(`写入取消状态失败：${error instanceof Error ? error.message : String(error)}`)
      return undefined
    })
    // 账本里已经先一步进入终态（完成/失败）：以后者为准，取消没有生效。
    if (stored !== undefined && stored.status !== 'cancelled') {
      this.jobs.set(id, stored)
      return false
    }
    return true
  }

  /**
   * 重试一个已失败 / 已取消的任务：用同样的端点与载荷新建一条记录，
   * 不复用旧 id（保留历史与当时的错误）。
   * @param id - 要重试的任务。
   * @returns 新任务；原任务不是终态失败时返回 `undefined`。
   */
  async retry(id: string): Promise<BackgroundJobRecord | undefined> {
    await this.ready
    const job = this.jobs.get(id) ?? await this.store.getBackgroundJob(id)
    if (job === undefined || (job.status !== 'failed' && job.status !== 'cancelled')) return undefined
    // 大载荷没有落盘、进程内也没了：不能拿空载荷重试。
    if (job.payloadOmitted === true && !this.payloads.has(id)) return undefined
    const next = await this.submit({
      endpoint: job.endpoint,
      payload: this.payloads.get(id) ?? job.payload,
      ...job.summary === undefined ? {} : { summary: job.summary },
      ...job.projectId === undefined ? {} : { projectId: job.projectId },
      ...job.episodeId === undefined ? {} : { episodeId: job.episodeId },
      ...job.segmentId === undefined ? {} : { segmentId: job.segmentId },
      ...job.shotId === undefined ? {} : { shotId: job.shotId },
      ...job.origin === undefined ? {} : { origin: job.origin },
    })
    const attempts = (job.attempts ?? 1) + 1
    const promoted = await this.store.updateBackgroundJob(next.id, { attempts }).catch(() => undefined)
    if (promoted !== undefined) this.jobs.set(next.id, promoted)
    return promoted ?? next
  }

  /**
   * 插件卸载：中止在飞任务并如实写失败；排队任务保持 queued，下次加载可恢复。
   * 不抛错（disposer 不应拖垮卸载流程）。
   */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    const stamp = this.now().toISOString()
    for (const [id, run] of this.active) {
      run.controller.abort(new Error('插件卸载中断'))
      const job = this.jobs.get(id)
      if (job !== undefined && job.status === 'running') {
        const failed: BackgroundJobRecord = {
          ...job, status: 'failed', finishedAt: stamp, updatedAt: stamp,
          error: '插件卸载中断（任务未完成；需要时请手动重试）',
        }
        this.jobs.set(id, failed)
        void this.store.updateBackgroundJob(id, {
          status: 'failed', finishedAt: stamp, error: failed.error,
        }, { ifStatus: ['running'] }).catch(() => undefined)
      }
    }
    this.active.clear()
    for (const lane of Object.keys(this.lanes) as BackgroundJobLane[]) this.lanes[lane].length = 0
  }

  /** 进程启动恢复：running 无法继续 → failed；queued 还没开始 → 重新排队。 */
  private async recover(): Promise<void> {
    // 一些测试宿主 / 旧装配只实现了任务账本的一小部分：没有 store 或没有后台任务表
    // 就当作没有待恢复任务，不要为缺实现打一整屏恢复失败日志。
    const store = this.store as unknown as { listBackgroundJobs?: unknown } | undefined
    if (store === undefined || typeof store.listBackgroundJobs !== 'function') return
    const stored = await this.store.listBackgroundJobs({ limit: 500 })
    for (const job of stored) {
      this.jobs.set(job.id, job)
      if (job.payloadOmitted !== true) this.payloads.set(job.id, job.payload)
      if (job.status === 'running') {
        const stamp = this.now().toISOString()
        const failed: BackgroundJobRecord = {
          ...job, status: 'failed', finishedAt: stamp, updatedAt: stamp,
          error: '宿主重启中断（原任务无法继续；需要时请手动重试）',
        }
        this.jobs.set(job.id, failed)
        const stored = await this.store.updateBackgroundJob(job.id, {
          status: 'failed', finishedAt: stamp, error: failed.error,
        }, { ifStatus: ['running'] }).catch(() => undefined)
        if (stored !== undefined) this.jobs.set(job.id, stored)
        continue
      }
      if (job.status === 'queued') {
        if (job.payloadOmitted === true) {
          // 大载荷没有落盘：不能拿空载荷去跑，如实收尾让用户重新执行一次。
          const stamp = this.now().toISOString()
          const error = '宿主重启前任务载荷过大未保存，无法自动恢复；请重新执行一次'
          const failed: BackgroundJobRecord = {
            ...job, status: 'failed', finishedAt: stamp, updatedAt: stamp, error,
          }
          this.jobs.set(job.id, failed)
          const saved = await this.store.updateBackgroundJob(job.id, {
            status: 'failed', finishedAt: stamp, error,
          }, { ifStatus: ['queued'] }).catch(() => undefined)
          if (saved !== undefined) this.jobs.set(job.id, saved)
          continue
        }
        this.enqueue(job.id, job.lane)
      }
    }
  }

  /** 加入分道队列并尝试开跑。 */
  private enqueue(id: string, lane: BackgroundJobLane): void {
    if (this.disposed) return
    if (!this.lanes[lane].includes(id)) this.lanes[lane].push(id)
    this.pump(lane)
  }

  /** 从一个分道里摘掉排队项。 */
  private removeFromLane(id: string, lane: BackgroundJobLane): void {
    const queue = this.lanes[lane]
    const index = queue.indexOf(id)
    if (index >= 0) queue.splice(index, 1)
  }

  /** 填满该分道的并发槽位。 */
  private pump(lane: BackgroundJobLane): void {
    if (this.disposed) return
    while (this.activeCount(lane) < this.concurrency[lane]) {
      const id = this.lanes[lane].shift()
      if (id === undefined) return
      const job = this.jobs.get(id)
      if (job === undefined || job.status !== 'queued') continue
      void this.execute(job)
    }
  }

  private activeCount(lane: BackgroundJobLane): number {
    let count = 0
    for (const id of this.active.keys()) {
      if (this.jobs.get(id)?.lane === lane) count += 1
    }
    return count
  }

  /** 跑一个任务：状态机 + 结果落库 + 异常兜底。 */
  private async execute(job: BackgroundJobRecord): Promise<void> {
    const controller = new AbortController()
    this.active.set(job.id, { controller })
    try {
      const startedAt = this.now().toISOString()
      // 只有账本里仍是 queued 才能开跑：并发排队期间被取消（或别的进程改过状态）
      // 时不能再执行，也不能把终态写回 running。
      const started = await this.store.updateBackgroundJob(
        job.id, { status: 'running', startedAt }, { ifStatus: ['queued'] },
      ).catch(error => {
        this.onError(`写入运行状态失败：${error instanceof Error ? error.message : String(error)}`)
        return undefined
      })
      if (started !== undefined && started.status !== 'running') {
        this.jobs.set(job.id, started)
        if (started.status === 'cancelled' && !controller.signal.aborted) controller.abort()
        return
      }
      if (started !== undefined) this.jobs.set(job.id, started)
      else this.jobs.set(job.id, { ...job, status: 'running', startedAt, updatedAt: startedAt })

      const result = await this.run(job.endpoint, this.payloads.get(job.id) ?? job.payload, controller.signal)
      // 取消 / 卸载后回来的结果一律丢弃，不把终态改回成功。
      const current = this.jobs.get(job.id)
      if (controller.signal.aborted || current?.status !== 'running') return
      const finishedAt = this.now().toISOString()
      const stored = await this.store.updateBackgroundJob(
        job.id,
        { status: 'succeeded', finishedAt, result },
        // started 写入失败时账本可能仍是 queued；成功仍应被记录（取消过的不会）。
        { ifStatus: ['running', 'queued'] },
      ).catch(() => undefined)
      if (stored !== undefined) this.jobs.set(job.id, stored)
      else this.jobs.set(job.id, { ...current, status: 'succeeded', finishedAt, updatedAt: finishedAt, result })
    } catch (error) {
      const current = this.jobs.get(job.id)
      if (controller.signal.aborted || current?.status !== 'running') return
      const finishedAt = this.now().toISOString()
      const message = error instanceof Error ? error.message : String(error)
      // 端点错误可能带结构化 code / details（如云同步 409 冲突）：后台任务不能
      // 把它简化成一句话，否则界面拿不到分支处理所需的机器码。
      const structured = error as { code?: unknown; details?: unknown } | null
      const errorCode = typeof structured?.code === 'string' ? structured.code : undefined
      const errorDetails = typeof structured?.details === 'object' && structured.details !== null
        ? structured.details as Record<string, unknown>
        : undefined
      const stored = await this.store.updateBackgroundJob(job.id, {
        status: 'failed', finishedAt, error: message,
        ...errorCode === undefined ? {} : { errorCode },
        ...errorDetails === undefined ? {} : { errorDetails },
      }, { ifStatus: ['running', 'queued'] }).catch(() => undefined)
      if (stored !== undefined) this.jobs.set(job.id, stored)
      else {
        this.jobs.set(job.id, {
          ...current, status: 'failed', finishedAt, updatedAt: finishedAt, error: message,
          ...errorCode === undefined ? {} : { errorCode },
          ...errorDetails === undefined ? {} : { errorDetails },
        })
      }
    } finally {
      this.active.delete(job.id)
      this.pump(job.lane)
    }
  }
}

/** 把并发上限收成正整数；非法值退回默认。 */
function positiveLimit(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  return Math.max(1, Math.floor(value))
}
