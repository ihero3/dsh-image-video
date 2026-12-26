/**
 * 宿主后台任务调度器：提交秒回、状态落库、分道并发、取消、恢复与错误码。
 *
 * 这是「切页 / 断线不丢任务」的宿主半边护栏：页面只是观察者，任务状态以这里的
 * 账本与恢复逻辑为准。
 */
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BackgroundJobManager, DEFAULT_BACKGROUND_CONCURRENCY,
} from '../src/workbench/background-job-manager.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'

const managers: BackgroundJobManager[] = []

afterEach(() => {
  for (const manager of managers.splice(0)) manager.dispose()
})

async function makeStore(): Promise<WorkbenchStore> {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-bg-jobs-'))
  return new WorkbenchStore({ directory, now: () => new Date('2026-12-26T00:00:00.000Z') })
}

function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(r => { resolve = r })
  return { promise, resolve }
}

describe('BackgroundJobManager', () => {
  it('提交秒回 queued，后台执行并把结果持久化', async () => {
    const store = await makeStore()
    const started = deferred()
    const gate = deferred()
    const manager = new BackgroundJobManager({
      store,
      run: async (endpoint, payload) => {
        started.resolve()
        await gate.promise
        return { endpoint, payload }
      },
    })
    managers.push(manager)

    const job = await manager.submit({
      endpoint: 'episodes/outline', payload: { projectId: 'prj-1' },
      projectId: 'prj-1', summary: '分集表',
    })
    expect(job.status).toBe('queued')
    expect(job.lane).toBe('text')
    await started.promise
    await vi.waitFor(async () => {
      expect((await manager.get(job.id))?.status).toBe('running')
    })
    gate.resolve()
    await vi.waitFor(async () => {
      expect((await manager.get(job.id))?.status).toBe('succeeded')
    })
    const stored = await store.getBackgroundJob(job.id)
    expect(stored?.status).toBe('succeeded')
    expect(stored?.result).toEqual({ endpoint: 'episodes/outline', payload: { projectId: 'prj-1' } })
  })

  it('文本分道最多同时跑两路，其余排队', async () => {
    const store = await makeStore()
    let inFlight = 0
    let peak = 0
    let completed = 0
    const gates: Array<() => void> = []
    const manager = new BackgroundJobManager({
      store,
      run: async (endpoint, payload) => {
        inFlight += 1
        peak = Math.max(peak, inFlight)
        await new Promise<void>(resolve => { gates.push(resolve) })
        inFlight -= 1
        completed += 1
        return payload
      },
    })
    managers.push(manager)

    const jobs = await Promise.all(Array.from({ length: 4 }, (_, index) => manager.submit({
      endpoint: 'episodes/outline', payload: { index },
    })))
    await vi.waitFor(() => { expect(gates).toHaveLength(2) })
    expect(peak).toBe(2)
    expect(DEFAULT_BACKGROUND_CONCURRENCY.text).toBe(2)

    // 释放闸门直到四条都跑完（新任务开跑后才会新建闸门）
    while (completed < 4) {
      if (gates.length > 0) gates.shift()!()
      await new Promise(resolve => { setTimeout(resolve, 0) })
    }
    await vi.waitFor(async () => {
      const list = await manager.list()
      expect(list.every(job => job.status === 'succeeded')).toBe(true)
    })
    expect(peak).toBe(2)
    expect(jobs).toHaveLength(4)
  })

  it('同 dedupeKey 在飞时复用原任务，不重复执行', async () => {
    const store = await makeStore()
    const gate = deferred()
    let calls = 0
    const manager = new BackgroundJobManager({
      store,
      run: async () => { calls += 1; await gate.promise; return {} },
    })
    managers.push(manager)

    const first = await manager.submit({ endpoint: 'episodes/outline', payload: {}, dedupeKey: 'same' })
    const second = await manager.submit({ endpoint: 'episodes/outline', payload: {}, dedupeKey: 'same' })
    expect(second.id).toBe(first.id)
    gate.resolve()
    await vi.waitFor(async () => { expect((await manager.get(first.id))?.status).toBe('succeeded') })
    expect(calls).toBe(1)
  })

  it('取消排队中的任务：摘掉队列并如实写 cancelled，执行体不会跑', async () => {
    const store = await makeStore()
    const started = deferred()
    const gate = deferred()
    const seen: string[] = []
    const manager = new BackgroundJobManager({
      store,
      concurrency: { text: 1 },
      run: async (_endpoint, payload) => {
        seen.push(String((payload as { tag: string }).tag))
        if (seen.length === 1) started.resolve()
        await gate.promise
        return {}
      },
    })
    managers.push(manager)

    const first = await manager.submit({ endpoint: 'episodes/outline', payload: { tag: 'first' } })
    await started.promise
    const second = await manager.submit({ endpoint: 'episodes/outline', payload: { tag: 'second' } })
    expect((await manager.get(second.id))?.status).toBe('queued')

    expect(await manager.cancel(second.id)).toBe(true)
    await vi.waitFor(async () => { expect((await manager.get(second.id))?.status).toBe('cancelled') })
    gate.resolve()
    await vi.waitFor(async () => { expect((await manager.get(first.id))?.status).toBe('succeeded') })
    expect(seen).toEqual(['first'])
  })

  it('取消运行中的任务会 abort 执行信号，结果回来也不覆盖 cancelled', async () => {
    const store = await makeStore()
    const started = deferred()
    const manager = new BackgroundJobManager({
      store,
      run: async (_endpoint, _payload, signal) => {
        started.resolve()
        await new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true })
        })
        return { late: true }
      },
    })
    managers.push(manager)

    const job = await manager.submit({ endpoint: 'episodes/outline', payload: {} })
    await started.promise
    expect(await manager.cancel(job.id)).toBe(true)
    await vi.waitFor(async () => { expect((await manager.get(job.id))?.status).toBe('cancelled') })
    const stored = await store.getBackgroundJob(job.id)
    expect(stored?.status).toBe('cancelled')
    expect(stored?.result).toBeUndefined()
  })

  it('超大载荷不写入账本，但当前进程仍按完整载荷执行', async () => {
    const store = await makeStore()
    const payload = { script: 'x'.repeat(100_000) }
    let seen: unknown
    const manager = new BackgroundJobManager({
      store,
      run: async (_endpoint, actual) => { seen = actual; return { ok: true } },
    })
    managers.push(manager)
    const job = await manager.submit({ endpoint: 'episodes/outline', payload })
    expect(job.payloadOmitted).toBe(true)
    expect((await store.getBackgroundJob(job.id))?.payload).toBeNull()
    await vi.waitFor(async () => { expect((await manager.get(job.id))?.status).toBe('succeeded') })
    expect(seen).toEqual(payload)
  })

  it('重启恢复时，载荷未落盘的 queued 任务如实失败而不是带空载荷执行', async () => {
    const store = await makeStore()
    const queued = await store.createBackgroundJob({
      endpoint: 'episodes/outline', payload: { script: 'x'.repeat(100_000) }, lane: 'text', status: 'queued',
    })
    expect(queued.payloadOmitted).toBe(true)
    let ran = false
    const manager = new BackgroundJobManager({ store, run: async () => { ran = true; return {} } })
    managers.push(manager)
    await manager.waitForRecovery()
    const restored = await manager.get(queued.id)
    expect(restored?.status).toBe('failed')
    expect(restored?.error).toContain('载荷过大未保存')
    expect(ran).toBe(false)
  })

  it('端点抛出的结构化 code / details 会保留到失败记录', async () => {
    const store = await makeStore()
    const manager = new BackgroundJobManager({
      store,
      run: async () => {
        throw Object.assign(new Error('远端已有更新版本'), { code: 'SYNC_CONFLICT', details: { current: 'r2' } })
      },
    })
    managers.push(manager)
    const job = await manager.submit({ endpoint: 'projects/cloud-push', payload: {}, projectId: 'prj-1' })
    await vi.waitFor(async () => { expect((await manager.get(job.id))?.status).toBe('failed') })
    const stored = await store.getBackgroundJob(job.id)
    expect(stored).toMatchObject({
      status: 'failed', error: '远端已有更新版本', errorCode: 'SYNC_CONFLICT', errorDetails: { current: 'r2' },
    })
  })

  it('重启恢复：running 如实收尾为失败，queued 重新排队执行', async () => {
    const store = await makeStore()
    const running = await store.createBackgroundJob({
      endpoint: 'episodes/outline', payload: {}, lane: 'text', status: 'running',
    })
    const queued = await store.createBackgroundJob({
      endpoint: 'episodes/outline', payload: { tag: 'resume' }, lane: 'text', status: 'queued',
    })
    const manager = new BackgroundJobManager({ store, run: async () => ({ resumed: true }) })
    managers.push(manager)
    await manager.waitForRecovery()

    expect((await manager.get(running.id))?.status).toBe('failed')
    expect((await manager.get(running.id))?.error).toContain('宿主重启中断')
    await vi.waitFor(async () => { expect((await manager.get(queued.id))?.status).toBe('succeeded') })
    expect((await store.getBackgroundJob(queued.id))?.result).toEqual({ resumed: true })
  })

  it('插件卸载：在飞任务写失败，排队任务保持 queued 留给下次恢复', async () => {
    const store = await makeStore()
    const started = deferred()
    const gate = deferred()
    const manager = new BackgroundJobManager({
      store,
      concurrency: { text: 1 },
      run: async () => { started.resolve(); await gate.promise; return {} },
    })
    managers.push(manager)

    const first = await manager.submit({ endpoint: 'episodes/outline', payload: {} })
    await started.promise
    const second = await manager.submit({ endpoint: 'episodes/outline', payload: {} })
    manager.dispose()

    await vi.waitFor(async () => {
      expect((await store.getBackgroundJob(first.id))?.status).toBe('failed')
    })
    expect((await store.getBackgroundJob(second.id))?.status).toBe('queued')
    gate.resolve()
  })
})
