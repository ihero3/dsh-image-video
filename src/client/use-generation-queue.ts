/**
 * 生成队列的 React 外壳（`P2-1`）：把纯状态机 `generation-queue.ts` 接上真实的
 * `run` 回调，负责「开跑 / 收尾 / 继续挑下一个」。
 *
 * 状态机本身是纯函数，所有异步只在这里出现，所以并发上限、取消、重试的语义都能
 * 在 `tests/generation-queue.test.ts` 里不碰 React 就跑完；这个 hook 只需要被一条
 * 集成用例盯住（提交三条、并发 2、取消一条）。
 *
 * **切页保活**：主面板是 keyed slot，切到别的面板时整个工作台会卸载。队列与
 * 已经发出的 promise 如果绑在组件 state 上会一起丢——用户切回来只看到空队列，
 * 宿主任务其实还在跑。所以队列状态放进按 `(api 实例, 集)` 分桶的模块级 holder：
 * 组件卸载后 holder 仍在，`.then` 收尾只会通知 holder；重新挂载后直接读回最新
 * 队列。真实任务执行与状态推进都在宿主账本（`media/generate` + `wait:false`），
 * 这里只是观察者，页面卸载不会取消任何任务。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  cancelAllTasks, cancelQueuedTasks, cancelTask, createGenerationQueue, enqueueTask, finishTask, isQueueIdle,
  nextRunnableTasks, queuePositions, resetQueue, retryFailedTasks, retryTask, startTask,
  summarizeQueue,
} from '../workbench/generation-queue.ts'
import type { GenerationMode, GenerationQueue, GenerationSummary, GenerationTask } from '../workbench/generation-queue.ts'
import { MediaTaskCancelledError } from './media-task-wait.ts'

export interface GenerationQueueItem {
  readonly id: string
  /** 单飞键：同键只允许一个在途任务。 */
  readonly key: string
  readonly label: string
  readonly mode: GenerationMode
  /**
   * 执行体。成功时可以回报宿主给出的实际服务商/模型——队列把它记在任务上，
   * 界面据此显示「这镜是谁跑的」并累计健康度。不回报就按「未知」处理。
   */
  readonly run: () => Promise<GenerationRunResult | void>
}

/** 一次成功生成可以回报的元信息（`P2-1` provider 回执）。 */
export interface GenerationRunResult {
  readonly provider?: string
  readonly model?: string
  readonly notes?: readonly string[]
}

export interface GenerationQueueController {
  readonly queue: GenerationQueue
  readonly summary: GenerationSummary
  /** 任务 id → 排队位次（1 起）。在跑与已结束的不在里面。 */
  readonly positions: ReadonlyMap<string, number>
  /** 批量入队并立刻尝试开跑；同 key 在途的会被忽略，返回被忽略的 id。 */
  readonly submit: (items: readonly GenerationQueueItem[]) => readonly string[]
  readonly cancel: (id: string) => void
  readonly cancelAll: () => void
  /** 只取消还没发出的排队任务；在飞的不动（`F5`：同步 RPC 无法中断，别制造假象）。 */
  readonly cancelQueued: () => void
  readonly retry: (id: string) => void
  readonly retryFailed: () => void
  /** 清空任务表（新一轮批量开始前调用，避免上一轮的成功/失败计数串进来）。 */
  readonly reset: () => void
  readonly isIdle: boolean
}

interface QueueHolder {
  queue: GenerationQueue
  runners: Map<string, () => Promise<GenerationRunResult | void>>
  onSettled?: (task: GenerationTask, error: string | undefined) => void
  listeners: Set<() => void>
}

/** 每个 API 实例一份「集 → 队列」桶；API 实例存活多久，切页保活就多久。 */
const queueHolders = new WeakMap<object, Map<string, QueueHolder>>()

function createHolder(limit: number | undefined): QueueHolder {
  return {
    queue: createGenerationQueue(limit),
    runners: new Map(),
    listeners: new Set(),
  }
}

function holderFor(owner: object, storeKey: string, limit: number | undefined): QueueHolder {
  let buckets = queueHolders.get(owner)
  if (buckets === undefined) {
    buckets = new Map()
    queueHolders.set(owner, buckets)
  }
  const existing = buckets.get(storeKey)
  if (existing !== undefined) return existing
  const holder = createHolder(limit)
  buckets.set(storeKey, holder)
  return holder
}

function notify(holder: QueueHolder): void {
  for (const listener of holder.listeners) listener()
}

function apply(holder: QueueHolder, next: GenerationQueue): void {
  if (next === holder.queue) return
  holder.queue = next
  notify(holder)
}

/**
 * 挑出还能开跑的任务并逐个发出去；每个 settle 后重新挑，直到队列空或槽位用满。
 *
 * 这是模块级函数：组件卸载后异步 `.then` 仍然回调到同一个 holder，队列状态
 * 与收尾结果都会保留下来，重新挂载即可读回。
 */
function pumpHolder(holder: QueueHolder): void {
  for (const task of nextRunnableTasks(holder.queue)) {
    apply(holder, startTask(holder.queue, task.id))
    const run = holder.runners.get(task.id)
    if (run === undefined) {
      // 入队却没带执行体属调用方 bug：如实标失败，别让槽位永久被占
      apply(holder, finishTask(holder.queue, task.id, { ok: false, error: '任务没有执行体' }))
      holder.onSettled?.(task, '任务没有执行体')
      continue
    }
    void run().then(
      (result: GenerationRunResult | void) => {
        const settled = finishTask(holder.queue, task.id, {
          ok: true,
          ...result === undefined || result === null ? {} : {
            ...result.provider === undefined ? {} : { provider: result.provider },
            ...result.model === undefined ? {} : { model: result.model },
            ...result.notes === undefined ? {} : { notes: result.notes },
          },
        })
        apply(holder, settled)
        // 已取消的任务只丢结果、不回调——否则「取消后仍报已生成」。
        // 回调传**结算后**的那条，让调用方能读到 `provider` / `model` / `notes`。
        const updated = settled.tasks.find(item => item.id === task.id)
        if (updated?.status === 'succeeded') holder.onSettled?.(updated, undefined)
        pumpHolder(holder)
      },
      (error: unknown) => {
        // 宿主账本里被显式取消：队列也落 cancelled，别把用户取消记成服务商失败。
        if (error instanceof MediaTaskCancelledError) {
          apply(holder, cancelTask(holder.queue, task.id))
          pumpHolder(holder)
          return
        }
        const message = error instanceof Error ? error.message : String(error)
        const settled = finishTask(holder.queue, task.id, { ok: false, error: message })
        apply(holder, settled)
        const updated = settled.tasks.find(item => item.id === task.id)
        if (updated?.status === 'failed') holder.onSettled?.(updated, message)
        pumpHolder(holder)
      },
    )
  }
}

/**
 * @param options.limit - 并发上限（默认 2）；改这个值只影响之后挑任务。
 * @param options.onSettled - 每条任务结束时回调（成功与失败都调），用于刷新素材与提示。
 * @param options.owner - 宿主 API 实例（状态桶的键；传了才跨卸载保活）。
 * @param options.storeKey - 桶内键（本集工作区传集 id，保证一集一条队列）。
 */
export function useGenerationQueue(options: {
  readonly limit?: number
  readonly onSettled?: (task: GenerationTask, error: string | undefined) => void
  readonly owner?: object
  readonly storeKey?: string
} = {}): GenerationQueueController {
  const localHolder = useRef<QueueHolder>()
  const holder = options.owner !== undefined && options.storeKey !== undefined
    ? holderFor(options.owner, options.storeKey, options.limit)
    : (localHolder.current ?? (localHolder.current = createHolder(options.limit)))
  holder.onSettled = options.onSettled

  // holder 不在 React state 里：用强制重渲染订阅它的变化。组件卸载时退订，
  // 但 holder 与异步链继续活着；重新挂载再订阅并读到最新队列。
  const [, forceRender] = useState(0)
  useEffect(() => {
    const listener = (): void => { forceRender(current => current + 1) }
    holder.listeners.add(listener)
    // 挂载与订阅之间可能已有异步结算：先对齐一次
    forceRender(current => current + 1)
    return () => { holder.listeners.delete(listener) }
  }, [holder])

  /**
   * 注意：任务结算后**不删** `runners`。重试要用同一个执行体，删了就只能报
   * 「任务没有执行体」。条目由 `reset()` 统一清，数量上限就是一轮批量的大小。
   */
  const submit = useCallback((items: readonly GenerationQueueItem[]): readonly string[] => {
    const ignored: string[] = []
    let next = holder.queue
    for (const item of items) {
      const result = enqueueTask(next, item)
      next = result.queue
      if (result.added) holder.runners.set(item.id, item.run)
      else ignored.push(item.id)
    }
    apply(holder, next)
    pumpHolder(holder)
    return ignored
  }, [holder])

  const cancel = useCallback((id: string): void => {
    apply(holder, cancelTask(holder.queue, id))
    // 取消不删执行体：重试还要用它
  }, [holder])

  const cancelAll = useCallback((): void => {
    apply(holder, cancelAllTasks(holder.queue))
  }, [holder])

  const cancelQueued = useCallback((): void => {
    apply(holder, cancelQueuedTasks(holder.queue))
  }, [holder])

  const retry = useCallback((id: string): void => {
    apply(holder, retryTask(holder.queue, id))
    pumpHolder(holder)
  }, [holder])

  const retryFailed = useCallback((): void => {
    apply(holder, retryFailedTasks(holder.queue))
    pumpHolder(holder)
  }, [holder])

  const reset = useCallback((): void => {
    holder.runners.clear()
    apply(holder, resetQueue(holder.queue))
  }, [holder])

  return {
    queue: holder.queue,
    summary: summarizeQueue(holder.queue),
    positions: queuePositions(holder.queue),
    submit,
    cancel,
    cancelAll,
    cancelQueued,
    retry,
    retryFailed,
    reset,
    isIdle: isQueueIdle(holder.queue),
  }
}
