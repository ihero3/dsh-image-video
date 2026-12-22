/**
 * 生成队列的 React 外壳（`P2-1`）：把纯状态机 `generation-queue.ts` 接上真实的
 * `run` 回调，负责「开跑 / 收尾 / 继续挑下一个」。
 *
 * 状态机本身是纯函数，所有异步只在这里出现，所以并发上限、取消、重试的语义都能
 * 在 `tests/generation-queue.test.ts` 里不碰 React 就跑完；这个 hook 只需要被一条
 * 集成用例盯住（提交三条、并发 2、取消一条）。
 */
import { useCallback, useRef, useState } from 'react'
import {
  cancelAllTasks, cancelQueuedTasks, cancelTask, createGenerationQueue, enqueueTask, finishTask, isQueueIdle,
  nextRunnableTasks, queuePositions, resetQueue, retryFailedTasks, retryTask, startTask,
  summarizeQueue,
} from '../workbench/generation-queue.ts'
import type { GenerationMode, GenerationQueue, GenerationSummary, GenerationTask } from '../workbench/generation-queue.ts'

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

/**
 * @param options.limit - 并发上限（默认 2）；改这个值只影响之后挑任务。
 * @param options.onSettled - 每条任务结束时回调（成功与失败都调），用于刷新素材与提示。
 */
export function useGenerationQueue(options: {
  readonly limit?: number
  readonly onSettled?: (task: GenerationTask, error: string | undefined) => void
} = {}): GenerationQueueController {
  const [queue, setQueue] = useState<GenerationQueue>(() => createGenerationQueue(options.limit))
  // 状态机是纯函数，但「开跑 → 异步 → 收尾 → 再挑」这条链要读到最新队列，
  // 用 ref 做同步镜像，避免把副作用塞进 setState 的 updater。
  const queueRef = useRef<GenerationQueue>(queue)
  const runners = useRef(new Map<string, () => Promise<GenerationRunResult | void>>())
  const onSettledRef = useRef(options.onSettled)
  onSettledRef.current = options.onSettled

  const apply = useCallback((next: GenerationQueue): void => {
    queueRef.current = next
    setQueue(next)
  }, [])

  /** 挑出还能开跑的任务并逐个发出去；每个 settle 后重新挑，直到队列空或槽位用满。 */
  const pumpRef = useRef<() => void>(() => {})
  pumpRef.current = (): void => {
    for (const task of nextRunnableTasks(queueRef.current)) {
      apply(startTask(queueRef.current, task.id))
      const run = runners.current.get(task.id)
      if (run === undefined) {
        // 入队却没带执行体属调用方 bug：如实标失败，别让槽位永久被占
        apply(finishTask(queueRef.current, task.id, { ok: false, error: '任务没有执行体' }))
        onSettledRef.current?.(task, '任务没有执行体')
        continue
      }
      void run().then(
        (result: GenerationRunResult | void) => {
          const settled = finishTask(queueRef.current, task.id, {
            ok: true,
            ...result === undefined || result === null ? {} : {
              ...result.provider === undefined ? {} : { provider: result.provider },
              ...result.model === undefined ? {} : { model: result.model },
              ...result.notes === undefined ? {} : { notes: result.notes },
            },
          })
          apply(settled)
          // 已取消的任务只丢结果、不回调——否则「取消后仍报已生成」。
          // 回调传**结算后**的那条，让调用方能读到 `provider` / `model` / `notes`。
          const updated = settled.tasks.find(item => item.id === task.id)
          if (updated?.status === 'succeeded') onSettledRef.current?.(updated, undefined)
          pumpRef.current()
        },
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error)
          const settled = finishTask(queueRef.current, task.id, { ok: false, error: message })
          apply(settled)
          const updated = settled.tasks.find(item => item.id === task.id)
          if (updated?.status === 'failed') onSettledRef.current?.(updated, message)
          pumpRef.current()
        },
      )
    }
  }

  /**
   * 注意：任务结算后**不删** `runners`。重试要用同一个执行体，删了就只能报
   * 「任务没有执行体」。条目由 `reset()` 统一清，数量上限就是一轮批量的大小。
   */
  const submit = useCallback((items: readonly GenerationQueueItem[]): readonly string[] => {
    const ignored: string[] = []
    let next = queueRef.current
    for (const item of items) {
      const result = enqueueTask(next, item)
      next = result.queue
      if (result.added) runners.current.set(item.id, item.run)
      else ignored.push(item.id)
    }
    apply(next)
    pumpRef.current()
    return ignored
  }, [apply])

  const cancel = useCallback((id: string): void => {
    apply(cancelTask(queueRef.current, id))
    // 取消不删执行体：重试还要用它
  }, [apply])

  const cancelAll = useCallback((): void => {
    apply(cancelAllTasks(queueRef.current))
  }, [apply])

  const cancelQueued = useCallback((): void => {
    apply(cancelQueuedTasks(queueRef.current))
  }, [apply])

  const retry = useCallback((id: string): void => {
    apply(retryTask(queueRef.current, id))
    pumpRef.current()
  }, [apply])

  const retryFailed = useCallback((): void => {
    apply(retryFailedTasks(queueRef.current))
    pumpRef.current()
  }, [apply])

  const reset = useCallback((): void => {
    runners.current.clear()
    apply(resetQueue(queueRef.current))
  }, [apply])

  return {
    queue,
    summary: summarizeQueue(queue),
    positions: queuePositions(queue),
    submit,
    cancel,
    cancelAll,
    cancelQueued,
    retry,
    retryFailed,
    reset,
    isIdle: isQueueIdle(queue),
  }
}
