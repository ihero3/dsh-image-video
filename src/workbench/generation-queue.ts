/**
 * 生成队列（`P2-1`）——纯状态机，不碰 React、不发请求。
 *
 * 这条队列只回答三个问题：**谁在跑、谁在等、跑完了算什么**。真正的网络调用由
 * 调用方（`use-generation-queue`）拿着 `run` 回调去执行，本模块不认 provider、
 * 不认超时，所以能在单测里把并发与取消的全部边角一次跑完。
 *
 * 状态只有五个，没有「暂停/重试中」之类的中间态：
 *
 * | 从 | 到 | 由谁触发 |
 * | --- | --- | --- |
 * | （无） | `queued` | `enqueueTask`（同 key 在途时直接忽略） |
 * | `queued` | `running` | `startTask`（只由 `nextRunnableTasks` 挑出来） |
 * | `running` | `succeeded` / `failed` | `finishTask` |
 * | `queued` / `running` | `cancelled` | `cancelTask` |
 * | `failed` / `cancelled` | `queued` | `retryTask` |
 *
 * 两条容易踩的规则：
 *
 * 1. **`running → cancelled` 不会真正中止上游请求**。客户端的 `generateMedia` 是
 *    一次 RPC，宿主已经开始计费，我们只能做到"结果回来时丢掉"。界面上必须写清
 *    「取消只停排队，已发出的请求仍会跑完」，别让用户以为省钱。
 * 2. **迟到结果必须丢**。取消发生在请求返回之前时，`finishTask` 看到 `cancelled`
 *    就原样返回——否则界面上刚取消的镜头会突然变成"已生成"。
 */
export type GenerationTaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'

/** 队列只服务图/视频两种生成（音频没有"一镜一条"的对应物，别把 `MediaKind` 直接拿来用）。 */
export type GenerationMode = 'image' | 'video'

/** 一条排队中的生成任务。`key` 是单飞键，`seq` 决定排队顺序（也是界面上的位次）。 */
export interface GenerationTask {
  readonly id: string
  /** 单飞键：同一镜、同一模式最多一个在途任务，重复提交不会叠出第二条。 */
  readonly key: string
  /** 给人看的名字（界面用在队列行上），不参与任何逻辑。 */
  readonly label: string
  readonly mode: GenerationMode
  readonly status: GenerationTaskStatus
  /** 已经开跑的次数（含当前这次）。重试后自增，用来如实显示"第 2 次尝试"。 */
  readonly attempts: number
  readonly error?: string
  readonly seq: number
  /**
   * 上一次成功时**实际**服务商与模型（宿主回报，`P2-1` 的 provider 回执）。
   *
   * 为什么记在任务上而不是只留提示：`deps.provider` 是装配时的激活服务商，遇到
   * 模型自动路由回退时跟真正跑的那家不是同一个；界面要能显示「这镜其实是 X 跑的」。
   * 失败与重试后清空，避免把上次的结论挂在新一次尝试上。
   */
  readonly provider?: string
  readonly model?: string
  /** 宿主回传的降级说明（如「模型自动路由回退：…最终由 X 提交」）。 */
  readonly notes?: readonly string[]
}

export interface GenerationQueue {
  readonly tasks: readonly GenerationTask[]
  /** 同时 `running` 的上限。宿主侧还有自己的限流，这里只是客户端自律。 */
  readonly limit: number
  /** 下一个入队序号。 */
  readonly seq: number
}

export interface GenerationSummary {
  readonly queued: number
  readonly running: number
  readonly succeeded: number
  readonly failed: number
  readonly cancelled: number
  readonly total: number
}

/** 默认并发 2：两条图片请求已经能把常见服务商的单分钟配额吃满，再多只会撞限流。 */
export const DEFAULT_GENERATION_LIMIT = 2
export const MAX_GENERATION_LIMIT = 4

const clampLimit = (limit: number): number => {
  if (!Number.isFinite(limit)) return DEFAULT_GENERATION_LIMIT
  return Math.min(MAX_GENERATION_LIMIT, Math.max(1, Math.floor(limit)))
}

export function createGenerationQueue(limit: number = DEFAULT_GENERATION_LIMIT): GenerationQueue {
  return { tasks: [], limit: clampLimit(limit), seq: 0 }
}

/** 改并发上限：只影响之后挑任务，已经在跑的不动。 */
export function setGenerationLimit(queue: GenerationQueue, limit: number): GenerationQueue {
  const next = clampLimit(limit)
  return next === queue.limit ? queue : { ...queue, limit: next }
}

export interface EnqueueInput {
  readonly id: string
  readonly key: string
  readonly label: string
  readonly mode: GenerationMode
}

/**
 * 入队。同 `key` 已有 `queued` / `running` 任务时**直接返回原队列**，并把那条已有
 * 任务交给调用方（界面据此提示"这一镜已在队列里"而不是静默吞掉）。
 */
export function enqueueTask(
  queue: GenerationQueue,
  input: EnqueueInput,
): { readonly queue: GenerationQueue; readonly task: GenerationTask; readonly added: boolean } {
  const running = queue.tasks.find(task => task.key === input.key && (task.status === 'queued' || task.status === 'running'))
  if (running !== undefined) return { queue, task: running, added: false }
  // 同 id 但已结束（失败/取消/成功）：允许再次入队，用新 seq 排到队尾
  const task: GenerationTask = {
    id: input.id,
    key: input.key,
    label: input.label,
    mode: input.mode,
    status: 'queued',
    attempts: 0,
    seq: queue.seq + 1,
  }
  return {
    queue: { ...queue, tasks: [...queue.tasks.filter(item => item.id !== input.id), task], seq: queue.seq + 1 },
    task,
    added: true,
  }
}

/**
 * 挑出这一轮该开跑的任务：按 `seq` 先来先跑，受两点约束——总并发不超过 `limit`，
 * 且同 `key` 不并行（同一镜连点两次"生成"只应消耗一次额度）。
 */
export function nextRunnableTasks(queue: GenerationQueue): readonly GenerationTask[] {
  let slots = queue.limit - queue.tasks.filter(task => task.status === 'running').length
  if (slots <= 0) return []
  const busyKeys = new Set(queue.tasks.filter(task => task.status === 'running').map(task => task.key))
  const picked: GenerationTask[] = []
  for (const task of [...queue.tasks].sort((left, right) => left.seq - right.seq)) {
    if (slots <= 0) break
    if (task.status !== 'queued' || busyKeys.has(task.key)) continue
    picked.push(task)
    busyKeys.add(task.key)
    slots -= 1
  }
  return picked
}

/** `queued → running`。非 `queued` 的 id 原样返回（幂等，重复调用不会把 `attempts` 加两次）。 */
export function startTask(queue: GenerationQueue, id: string): GenerationQueue {
  const target = queue.tasks.find(task => task.id === id)
  if (target === undefined || target.status !== 'queued') return queue
  return {
    ...queue,
    tasks: queue.tasks.map(task => (task.id === id ? { ...task, status: 'running', attempts: task.attempts + 1 } : task)),
  }
}

/**
 * 一次结算：成功时带上宿主回报的实际服务商/模型与降级说明（拿不到就不带）。
 */
export type GenerationOutcome =
  | { readonly ok: true, readonly provider?: string, readonly model?: string, readonly notes?: readonly string[] }
  | { readonly ok: false, readonly error: string }

/**
 * `running → succeeded | failed`。
 * 任务已被取消时**丢弃这次结果**（返回原队列）——取消后不该再冒出"已生成"。
 */
export function finishTask(queue: GenerationQueue, id: string, outcome: GenerationOutcome): GenerationQueue {
  const target = queue.tasks.find(task => task.id === id)
  if (target === undefined || target.status !== 'running') return queue
  return {
    ...queue,
    tasks: queue.tasks.map(task => {
      if (task.id !== id) return task
      if (!outcome.ok) return { ...task, status: 'failed', error: outcome.error, provider: undefined, model: undefined, notes: undefined }
      return {
        ...task,
        status: 'succeeded',
        error: undefined,
        ...outcome.provider === undefined || outcome.provider === '' ? {} : { provider: outcome.provider },
        ...outcome.model === undefined || outcome.model === '' ? {} : { model: outcome.model },
        ...outcome.notes === undefined || outcome.notes.length === 0 ? {} : { notes: outcome.notes },
      }
    }),
  }
}

/** 取消：`queued` 立刻退出队列，`running` 只标记（见文件头第 1 条）。 */
export function cancelTask(queue: GenerationQueue, id: string): GenerationQueue {
  const target = queue.tasks.find(task => task.id === id)
  if (target === undefined || (target.status !== 'queued' && target.status !== 'running')) return queue
  return { ...queue, tasks: queue.tasks.map(task => (task.id === id ? { ...task, status: 'cancelled' } : task)) }
}

export function cancelAllTasks(queue: GenerationQueue): GenerationQueue {
  return {
    ...queue,
    tasks: queue.tasks.map(task =>
      task.status === 'queued' || task.status === 'running' ? { ...task, status: 'cancelled' } : task),
  }
}

/**
 * 只取消还**没发出**的 `queued` 任务，`running` 一律不动（`F5`）。
 *
 * 为什么不全取消：图片生成走同步 RPC，`run()` 阻塞期间宿主已经开始计费，客户端拿不到
 * 可中断的 taskId；把 `running` 标成 `cancelled` 只会让结果回来时被 `finishTask` 丢掉，
 * 造成「界面说已取消、钱照扣、图还丢了」的三重假象。排队中的请求还没发出，取消它们
 * 是真的不花钱——所以只做这部分，在飞的如实让它跑完并登记产物。
 */
export function cancelQueuedTasks(queue: GenerationQueue): GenerationQueue {
  return {
    ...queue,
    tasks: queue.tasks.map(task => task.status === 'queued' ? { ...task, status: 'cancelled' } : task),
  }
}

/**
 * 重试：失败/取消的任务回到队列，沿用原 `seq` 所以排在尚未开始的任务前面。
 * 上一次的失败原因与 provider 结论一起清掉——它们不属于这一次尝试。
 */
export function retryTask(queue: GenerationQueue, id: string): GenerationQueue {
  const target = queue.tasks.find(task => task.id === id)
  if (target === undefined || (target.status !== 'failed' && target.status !== 'cancelled')) return queue
  return {
    ...queue,
    tasks: queue.tasks.map(task => (task.id === id
      ? { ...task, status: 'queued', error: undefined, provider: undefined, model: undefined, notes: undefined }
      : task)),
  }
}

/** 重试当前所有失败/取消的任务，返回新队列。 */
export function retryFailedTasks(queue: GenerationQueue): GenerationQueue {
  return {
    ...queue,
    tasks: queue.tasks.map(task =>
      task.status === 'failed' || task.status === 'cancelled'
        ? { ...task, status: 'queued', error: undefined, provider: undefined, model: undefined, notes: undefined }
        : task),
  }
}

/** 界面上的「第 n 位」：只数还在排队的，`seq` 小的在前。 */
export function queuePositions(queue: GenerationQueue): ReadonlyMap<string, number> {
  const positions = new Map<string, number>()
  let index = 0
  for (const task of [...queue.tasks].sort((left, right) => left.seq - right.seq)) {
    if (task.status !== 'queued') continue
    index += 1
    positions.set(task.id, index)
  }
  return positions
}

export function taskById(queue: GenerationQueue, id: string): GenerationTask | undefined {
  return queue.tasks.find(task => task.id === id)
}

export function summarizeQueue(queue: GenerationQueue): GenerationSummary {
  const count = (status: GenerationTaskStatus): number => queue.tasks.filter(task => task.status === status).length
  return {
    queued: count('queued'),
    running: count('running'),
    succeeded: count('succeeded'),
    failed: count('failed'),
    cancelled: count('cancelled'),
    total: queue.tasks.length,
  }
}

/** 队列是否已经全部结束（没有排队也没有在跑）——批量生成的收尾判断。 */
export function isQueueIdle(queue: GenerationQueue): boolean {
  return queue.tasks.every(task => task.status !== 'queued' && task.status !== 'running')
}

/** 清掉已结束的任务，回到空队列（保留并发上限）。 */
export function resetQueue(queue: GenerationQueue): GenerationQueue {
  return { tasks: [], limit: queue.limit, seq: 0 }
}
