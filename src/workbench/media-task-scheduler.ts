/**
 * 媒体生成任务的宿主侧并发队列。
 *
 * 以前 `media/generate` 收到请求就直接开跑：客户端（快速创作 / 分镜 / 批量）
 * 各自有并发上限，但命令行长这样绕不过去，而且多个页面同时提交时会把服务商
 * 打满。这里把并发控制挪到宿主：任务先落 `queued`，轮到槽位才真正执行。
 * 客户端只是观察者——页面切走、RPC 断开都不影响排队与执行。
 *
 * 这个队列只做「排队 + 轮到才跑」，不碰业务：任务记录、取消注册表仍由
 * `host/rpc.ts` 维护。取消排队中的任务会以 {@link MediaTaskCancelledError}
 * 拒绝它的执行 promise，让调用方如实写「排队时已取消」。
 *
 * @module dsh-image-video/workbench/media-task-scheduler
 */

/** 排队时被取消 / 插件卸载中断。 */
export class MediaTaskCancelledError extends Error {
  readonly code = 'media-task-cancelled'

  constructor(message = '生成已取消') {
    super(message)
    this.name = 'MediaTaskCancelledError'
  }
}

interface PendingTask {
  readonly id: string
  readonly run: () => Promise<unknown>
  readonly resolve: (value: unknown) => void
  readonly reject: (error: unknown) => void
}

export interface MediaTaskSchedulerOptions {
  /** 同时最多跑几个生成；默认 2（与服务商限流和既有客户端队列口径一致）。 */
  readonly maxConcurrent?: number
}

/** 宿主侧媒体生成调度器。 */
export class MediaTaskScheduler {
  private readonly maxConcurrent: number
  private readonly pending: PendingTask[] = []
  private active = 0
  private disposed = false

  constructor(options: MediaTaskSchedulerOptions = {}) {
    const raw = options.maxConcurrent ?? 2
    this.maxConcurrent = Number.isFinite(raw) ? Math.max(1, Math.floor(raw)) : 2
  }

  /**
   * 排队一个任务。返回的 promise 在真正执行完后结算。
   * @param id - 任务账本 id（取消时按它定位）。
   * @param run - 执行体；只在轮到时调用。
   */
  submit<T>(id: string, run: () => Promise<T>): Promise<T> {
    if (this.disposed) return Promise.reject(new MediaTaskCancelledError('插件卸载中断'))
    return new Promise<T>((resolve, reject) => {
      this.pending.push({
        id,
        run: run as () => Promise<unknown>,
        resolve: resolve as (value: unknown) => void,
        reject,
      })
      this.pump()
    })
  }

  /**
   * 取消一个**仍在排队**的任务。正在执行的任务走 `GenerationRegistry.cancel`。
   * @param id - 任务 id。
   * @returns 是否确实从队列里摘掉了一个任务。
   */
  cancel(id: string): boolean {
    const index = this.pending.findIndex(task => task.id === id)
    if (index < 0) return false
    const [task] = this.pending.splice(index, 1)
    task?.reject(new MediaTaskCancelledError('排队时已取消'))
    return true
  }

  /** 该任务是否还在排队（1 起 = 排队位次）。 */
  queuePosition(id: string): number | undefined {
    const index = this.pending.findIndex(task => task.id === id)
    return index < 0 ? undefined : index + 1
  }

  /** 当前排队中的任务 id（按先后顺序）。 */
  queuedIds(): string[] {
    return this.pending.map(task => task.id)
  }

  /** 当前正在执行的数量。 */
  get activeCount(): number {
    return this.active
  }

  /**
   * 插件卸载：拒绝所有排队任务（不把它们留在「排队中」）。
   * 在飞任务由调用方通过注册表 / 工具信号收尾。
   */
  dispose(): void {
    this.disposed = true
    for (const task of this.pending.splice(0, this.pending.length)) {
      task.reject(new MediaTaskCancelledError('插件卸载中断'))
    }
  }

  private pump(): void {
    while (!this.disposed && this.active < this.maxConcurrent && this.pending.length > 0) {
      const task = this.pending.shift()
      if (task === undefined) return
      this.active += 1
      void Promise.resolve()
        .then(() => task.run())
        .then(task.resolve, task.reject)
        .finally(() => {
          this.active -= 1
          this.pump()
        })
    }
  }
}
