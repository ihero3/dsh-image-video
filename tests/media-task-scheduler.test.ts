/**
 * 宿主侧媒体生成队列：页面切走不影响排队 / 执行。
 *
 * `MediaTaskScheduler` 只负责「排队与轮到才跑」；任务账本与取消注册表仍是
 * RPC 的职责。这里钉住并发上限、排队取消与卸载清理。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  MediaTaskCancelledError, MediaTaskScheduler,
} from '../src/workbench/media-task-scheduler.ts'

function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(r => { resolve = r })
  return { promise, resolve }
}

describe('MediaTaskScheduler', () => {
  it('最多两路同时执行，其余按提交顺序排队', async () => {
    const scheduler = new MediaTaskScheduler({ maxConcurrent: 2 })
    const started: string[] = []
    const gates: Array<() => void> = []
    const run = (id: string): Promise<string> => scheduler.submit(id, async () => {
      started.push(id)
      await new Promise<void>(resolve => { gates.push(resolve) })
      return id
    })

    const first = run('a')
    const second = run('b')
    const third = run('c')
    await Promise.resolve()
    expect(started).toEqual(['a', 'b'])
    expect(scheduler.queuePosition('c')).toBe(1)
    expect(scheduler.activeCount).toBe(2)

    gates.shift()!()
    await first
    // 腾出槽位后第三条才开跑
    await vi.waitFor(() => { expect(started).toEqual(['a', 'b', 'c']) })
    // 取消排队中的任务：从队列摘掉并 reject
    const fourth = run('d')
    expect(scheduler.cancel('d')).toBe(true)
    await expect(fourth).rejects.toBeInstanceOf(MediaTaskCancelledError)
    expect(scheduler.queuedIds()).toEqual([])

    gates.shift()!()
    gates.shift()!()
    expect(await second).toBe('b')
    expect(await third).toBe('c')
  })

  it('取消正在执行的任务不由调度器负责（交给取消注册表）', async () => {
    const scheduler = new MediaTaskScheduler({ maxConcurrent: 1 })
    const gate = deferred()
    const running = scheduler.submit('run-1', async () => {
      await gate.promise
      return 'ok'
    })
    await Promise.resolve()
    expect(scheduler.cancel('run-1')).toBe(false)
    gate.resolve()
    expect(await running).toBe('ok')
  })

  it('卸载时拒绝所有排队任务，不把它们留在队列里', async () => {
    const scheduler = new MediaTaskScheduler({ maxConcurrent: 1 })
    const gate = deferred()
    const first = scheduler.submit('first', async () => {
      await gate.promise
      return 'ok'
    })
    const second = scheduler.submit('second', async () => 'never')
    scheduler.dispose()
    await expect(second).rejects.toBeInstanceOf(MediaTaskCancelledError)
    expect(scheduler.queuedIds()).toEqual([])
    gate.resolve()
    await expect(first).resolves.toBe('ok')
  })
})
