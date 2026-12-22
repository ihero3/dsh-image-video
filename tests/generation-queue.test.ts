import { describe, expect, it } from 'vitest'
import {
  DEFAULT_GENERATION_LIMIT,
  MAX_GENERATION_LIMIT,
  cancelAllTasks,
  cancelQueuedTasks,
  cancelTask,
  createGenerationQueue,
  enqueueTask,
  finishTask,
  isQueueIdle,
  nextRunnableTasks,
  queuePositions,
  resetQueue,
  retryFailedTasks,
  retryTask,
  setGenerationLimit,
  startTask,
  summarizeQueue,
  taskById,
} from '../src/workbench/generation-queue.ts'

const item = (id: string, mode: 'image' | 'video' = 'image') => ({
  id, key: `${mode}:${id}`, label: `镜 ${id}`, mode,
})

/** 入队 + 开跑，返回队列（把三行的仪式压成一行）。 */
function runTo(queue: ReturnType<typeof createGenerationQueue>, ids: readonly string[]) {
  let next = queue
  for (const id of ids) {
    next = startTask(next, id)
  }
  return next
}

describe('生成队列（P2-1）', () => {
  it('默认并发 2，非法上限夹到 1..MAX', () => {
    expect(createGenerationQueue().limit).toBe(DEFAULT_GENERATION_LIMIT)
    expect(createGenerationQueue(0).limit).toBe(1)
    expect(createGenerationQueue(99).limit).toBe(MAX_GENERATION_LIMIT)
    expect(createGenerationQueue(Number.NaN).limit).toBe(DEFAULT_GENERATION_LIMIT)
    expect(setGenerationLimit(createGenerationQueue(), 3).limit).toBe(3)
    // 已经在跑的不因改上限被中断，只是之后挑任务变多
    expect(setGenerationLimit(createGenerationQueue(), 3).tasks).toEqual([])
  })

  it('同 key 重复入队不叠第二条，返回已有任务并标 added:false', () => {
    let queue = createGenerationQueue()
    const first = enqueueTask(queue, item('shot-1'))
    queue = first.queue
    const again = enqueueTask(queue, item('shot-1'))
    expect(again.added).toBe(false)
    expect(again.task.id).toBe('shot-1')
    expect(again.queue.tasks).toHaveLength(1)
    // 在跑时同样挡住
    queue = startTask(queue, 'shot-1')
    expect(enqueueTask(queue, item('shot-1')).added).toBe(false)
    // 图/视频是两个 key，互不挡
    expect(enqueueTask(queue, item('shot-1', 'video')).added).toBe(true)
  })

  it('按 seq 先来先跑，并发不超过上限', () => {
    let queue = createGenerationQueue(2)
    for (const id of ['a', 'b', 'c', 'd']) queue = enqueueTask(queue, item(id)).queue
    const first = nextRunnableTasks(queue)
    expect(first.map(task => task.id)).toEqual(['a', 'b'])
    queue = runTo(queue, first.map(task => task.id))
    // 两条跑着，槽位用满 → 不再挑
    expect(nextRunnableTasks(queue)).toEqual([])
    queue = finishTask(queue, 'a', { ok: true })
    expect(nextRunnableTasks(queue).map(task => task.id)).toEqual(['c'])
  })

  it('并发上限只是客户端自律：limit=1 时严格串行', () => {
    let queue = createGenerationQueue(1)
    for (const id of ['a', 'b', 'c']) queue = enqueueTask(queue, item(id)).queue
    queue = startTask(queue, 'a')
    expect(nextRunnableTasks(queue)).toEqual([])
    queue = finishTask(queue, 'a', { ok: true })
    expect(nextRunnableTasks(queue).map(task => task.id)).toEqual(['b'])
  })

  it('startTask 只对 queued 生效，重复调用不会把 attempts 加两次', () => {
    let queue = enqueueTask(createGenerationQueue(), item('a')).queue
    queue = startTask(queue, 'a')
    expect(taskById(queue, 'a')?.attempts).toBe(1)
    const again = startTask(queue, 'a')
    expect(again).toBe(queue)
    expect(taskById(again, 'a')?.attempts).toBe(1)
  })

  it('失败带走原因，重试回到 queued 并保留原 seq（排到未开始的之前）', () => {
    let queue = createGenerationQueue(1)
    for (const id of ['a', 'b']) queue = enqueueTask(queue, item(id)).queue
    queue = startTask(queue, 'a')
    queue = finishTask(queue, 'a', { ok: false, error: '限流 429' })
    expect(taskById(queue, 'a')).toMatchObject({ status: 'failed', error: '限流 429', attempts: 1 })
    queue = retryTask(queue, 'a')
    expect(taskById(queue, 'a')).toMatchObject({ status: 'queued', attempts: 1 })
    expect(taskById(queue, 'a')?.error).toBeUndefined()
    expect(nextRunnableTasks(queue).map(task => task.id)).toEqual(['a'])
    // 重试再跑一次，attempts 累加到 2
    queue = startTask(queue, 'a')
    expect(taskById(queue, 'a')?.attempts).toBe(2)
  })

  it('取消排队中的任务立刻退出队列，位次重排', () => {
    let queue = createGenerationQueue(1)
    for (const id of ['a', 'b', 'c']) queue = enqueueTask(queue, item(id)).queue
    expect([...queuePositions(queue)]).toEqual([['a', 1], ['b', 2], ['c', 3]])
    queue = cancelTask(queue, 'b')
    expect(taskById(queue, 'b')?.status).toBe('cancelled')
    expect([...queuePositions(queue)]).toEqual([['a', 1], ['c', 2]])
    expect(nextRunnableTasks(queue).map(task => task.id)).toEqual(['a'])
  })

  it('取消在跑的任务只标记；迟到的结果被丢弃，不会翻回已生成', () => {
    let queue = enqueueTask(createGenerationQueue(), item('a')).queue
    queue = startTask(queue, 'a')
    queue = cancelTask(queue, 'a')
    expect(taskById(queue, 'a')?.status).toBe('cancelled')
    const late = finishTask(queue, 'a', { ok: true })
    expect(late).toBe(queue)
    expect(taskById(late, 'a')?.status).toBe('cancelled')
    // 失败的迟到结果同样不覆盖
    expect(taskById(finishTask(queue, 'a', { ok: false, error: 'x' }), 'a')?.status).toBe('cancelled')
  })

  it('取消全部：排队的与在跑的都不再推进，已完成的保留', () => {
    let queue = createGenerationQueue(2)
    for (const id of ['a', 'b', 'c']) queue = enqueueTask(queue, item(id)).queue
    queue = runTo(queue, ['a', 'b'])
    queue = finishTask(queue, 'a', { ok: true })
    queue = cancelAllTasks(queue)
    expect(summarizeQueue(queue)).toEqual({ queued: 0, running: 0, succeeded: 1, failed: 0, cancelled: 2, total: 3 })
    expect(isQueueIdle(queue)).toBe(true)
  })

  it('只取消排队中（F5）：在跑的不动，结果照常登记而不是被丢弃', () => {
    let queue = createGenerationQueue(2)
    for (const id of ['a', 'b', 'c', 'd']) queue = enqueueTask(queue, item(id)).queue
    queue = runTo(queue, ['a', 'b']) // a/b 在跑，c/d 排队
    queue = cancelQueuedTasks(queue)
    expect(taskById(queue, 'a')?.status).toBe('running')
    expect(taskById(queue, 'b')?.status).toBe('running')
    expect(taskById(queue, 'c')?.status).toBe('cancelled')
    expect(taskById(queue, 'd')?.status).toBe('cancelled')
    // 关键：在飞任务的结果不再被 cancel 丢弃（同步 RPC 已计费，图必须留下来）
    const settled = finishTask(queue, 'a', { ok: true })
    expect(taskById(settled, 'a')?.status).toBe('succeeded')
    // 取消排队中后队列仍忙（还有 a/b 在跑），不会被误判为空闲
    expect(isQueueIdle(queue)).toBe(false)
  })

  it('汇总与空闲判断：还有排队或在跑就不算结束', () => {
    let queue = createGenerationQueue()
    queue = enqueueTask(queue, item('a')).queue
    expect(isQueueIdle(queue)).toBe(false)
    queue = startTask(queue, 'a')
    expect(isQueueIdle(queue)).toBe(false)
    queue = finishTask(queue, 'a', { ok: false, error: '模型不可用' })
    expect(isQueueIdle(queue)).toBe(true)
    expect(summarizeQueue(queue)).toMatchObject({ failed: 1, total: 1 })
  })

  it('失败/取消能一键重试，成功的不会被重跑', () => {
    let queue = createGenerationQueue(3)
    for (const id of ['a', 'b', 'c']) queue = enqueueTask(queue, item(id)).queue
    queue = runTo(queue, ['a', 'b', 'c'])
    queue = finishTask(queue, 'a', { ok: true })
    queue = finishTask(queue, 'b', { ok: false, error: 'x' })
    queue = cancelTask(queue, 'c')
    queue = retryFailedTasks(queue)
    expect(taskById(queue, 'a')?.status).toBe('succeeded')
    expect(taskById(queue, 'b')?.status).toBe('queued')
    expect(taskById(queue, 'c')?.status).toBe('queued')
  })

  it('reset 清空任务并把序号归零，保留并发上限', () => {
    let queue = createGenerationQueue(3)
    queue = enqueueTask(queue, item('a')).queue
    const fresh = resetQueue(queue)
    expect(fresh).toEqual({ tasks: [], limit: 3, seq: 0 })
  })

  it('成功结算记下实际服务商/模型与降级说明，失败与重试都清掉', () => {
    let queue = enqueueTask(createGenerationQueue(), item('a')).queue
    queue = startTask(queue, 'a')
    queue = finishTask(queue, 'a', {
      ok: true, provider: 'threevideo', model: 'wan2.5-t2i', notes: ['模型自动路由回退：由 threevideo 提交'],
    })
    expect(taskById(queue, 'a')).toMatchObject({
      status: 'succeeded', provider: 'threevideo', model: 'wan2.5-t2i',
      notes: ['模型自动路由回退：由 threevideo 提交'],
    })

    // 同 id 再入队（重拍同一镜）：旧记录的 provider 不跟着新一次尝试
    queue = enqueueTask(queue, item('a')).queue
    expect(taskById(queue, 'a')?.provider).toBeUndefined()
    expect(taskById(queue, 'a')?.model).toBeUndefined()
    expect(taskById(queue, 'a')?.notes).toBeUndefined()

    // 失败也要清：别把上一次成功的那家挂在新一次失败上（重试路径 variant 更易踩）
    queue = startTask(queue, 'a')
    queue = finishTask(queue, 'a', {
      ok: true, provider: 'wanx', model: 'wan2.5',
    })
    queue = enqueueTask(queue, item('a')).queue
    queue = startTask(queue, 'a')
    queue = finishTask(queue, 'a', { ok: false, error: '502' })
    expect(taskById(queue, 'a')).toMatchObject({ status: 'failed', error: '502' })
    expect(taskById(queue, 'a')?.provider).toBeUndefined()
    // 失败后可重试，重试同样不带上次结论
    queue = retryTask(queue, 'a')
    expect(taskById(queue, 'a')?.provider).toBeUndefined()
  })

  it('宿主没回执时成功也不编 provider，空串同理', () => {
    let queue = enqueueTask(createGenerationQueue(), item('a')).queue
    queue = startTask(queue, 'a')
    queue = finishTask(queue, 'a', { ok: true, provider: '', model: '', notes: [] })
    expect(taskById(queue, 'a')?.status).toBe('succeeded')
    expect(taskById(queue, 'a')?.provider).toBeUndefined()
    expect(taskById(queue, 'a')?.model).toBeUndefined()
    expect(taskById(queue, 'a')?.notes).toBeUndefined()
  })

  it('结束后同 id 可再次入队（重拍同一镜），旧记录被替换而不是并存', () => {
    let queue = enqueueTask(createGenerationQueue(), item('a')).queue
    queue = startTask(queue, 'a')
    queue = finishTask(queue, 'a', { ok: true })
    const again = enqueueTask(queue, item('a'))
    expect(again.added).toBe(true)
    expect(again.queue.tasks).toHaveLength(1)
    expect(taskById(again.queue, 'a')?.status).toBe('queued')
    expect(taskById(again.queue, 'a')?.attempts).toBe(0)
  })
})
