/**
 * 宿主侧媒体生成队列（`media/generate` + `wait:false`）：
 * - 并发由宿主控制，超出上限的任务先落 queued；
 * - 页面切走 / RPC 断开不取消任务；
 * - 排队中的任务可以从任务账本取消，如实写「排队时已取消」。
 */
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createWorkbenchHandler } from '../src/host/rpc.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import { GenerationRegistry } from '../src/workbench/cancel.ts'
import { WorkflowRunner } from '../src/workbench/runner.ts'
import { RenderRegistry } from '../src/media/render-registry.ts'
import { RenderService } from '../src/media/render.ts'
import { MediaTaskScheduler } from '../src/workbench/media-task-scheduler.ts'
import type { GenerationTool } from '../src/workbench/runner.ts'

function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(r => { resolve = r })
  return { promise, resolve }
}

async function harness(options: { image: GenerationTool; concurrency?: number }) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-media-queue-'))
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-media-queue-out-'))
  const store = new WorkbenchStore({ directory: dataDir })
  const registry = new GenerationRegistry()
  const runner = new WorkflowRunner({
    store,
    newRunId: () => 'run-1',
    generateImage: { async execute() { return { localPath: join(outputsDir, 'x.png') } } },
    generateVideo: { async execute() { return { videoPath: join(outputsDir, 'x.mp4') } } },
  })
  const renders = new RenderRegistry({ render: new RenderService({ outputsDir }) })
  const mediaTasks = new MediaTaskScheduler({ maxConcurrent: options.concurrency ?? 1 })
  const handler = createWorkbenchHandler({
    provider: 'threevideo', outputsDir, store, registry, runner, renders, mediaTasks,
    generate: {
      image: options.image,
      video: { async execute() { throw new Error('no video') } },
    },
  })
  async function ok<T>(endpoint: string, payload?: unknown): Promise<T> {
    const result = await handler(endpoint, payload, new AbortController().signal, {} as never)
    if (!result.ok) throw new Error(`refused: ${result.error.code} ${result.error.message}`)
    return result.value as T
  }
  const project = await store.createProject('媒体队列测试')
  return { ok, store, outputsDir, project, mediaTasks, handler }
}

describe('media/generate 宿主排队', () => {
  it('第二条超出并发后落 queued；取消它后不会执行', async () => {
    const toolStarted: string[] = []
    const gates: Array<() => void> = []
    const image: GenerationTool = {
      async execute(args) {
        toolStarted.push(String((args as { prompt: string }).prompt))
        await new Promise<void>(resolve => { gates.push(resolve) })
        return { localPath: join(tmpdir(), 'dsh-media-queue-unused.png'), bytes: 1 }
      },
    }
    const { ok, project } = await harness({ image })
    const first = await ok<{ pending: boolean; taskId: string }>('media/generate', {
      mediaMode: 'image', prompt: 'first', projectId: project.id, wait: false,
    })
    await vi.waitFor(async () => {
      const row = await ok<{ task?: { status?: string } }>('tasks/get', { id: first.taskId })
      expect(row.task?.status).toBe('running')
    })
    const second = await ok<{ pending: boolean; taskId: string }>('media/generate', {
      mediaMode: 'image', prompt: 'second', projectId: project.id, wait: false,
    })
    expect(second.pending).toBe(true)
    const queued = await ok<{ task?: { status?: string } }>('tasks/get', { id: second.taskId })
    expect(queued.task?.status).toBe('queued')
    expect(toolStarted).toEqual(['first'])

    const cancel = await ok<{ cancelled: boolean }>('tasks/cancel', { id: second.taskId })
    expect(cancel.cancelled).toBe(true)
    const cancelled = await ok<{ task?: { status?: string; error?: string } }>('tasks/get', { id: second.taskId })
    expect(cancelled.task?.status).toBe('cancelled')
    expect(cancelled.task?.error).toContain('排队时已取消')

    gates.shift()!()
    await vi.waitFor(async () => {
      const row = await ok<{ task?: { status?: string } }>('tasks/get', { id: first.taskId })
      expect(row.task?.status).toBe('succeeded')
    })
    expect(toolStarted).toEqual(['first'])
  })

  it('正在执行的生成被取消时，任务写 cancelled 而不是 failed', async () => {
    const gate = deferred()
    const image: GenerationTool = {
      async execute(_args, exec) {
        const signal = (exec as { signal?: AbortSignal } | undefined)?.signal
        await new Promise<void>((resolve, reject) => {
          if (signal?.aborted === true) { reject(new Error('aborted')); return }
          gate.promise.then(resolve, reject)
          signal?.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true })
        })
        return { localPath: 'unused.png', bytes: 1 }
      },
    }
    const { ok, project } = await harness({ image })
    const started = await ok<{ taskId: string }>('media/generate', {
      mediaMode: 'image', prompt: 'running', projectId: project.id, wait: false,
    })
    await vi.waitFor(async () => {
      const row = await ok<{ task?: { status?: string } }>('tasks/get', { id: started.taskId })
      expect(row.task?.status).toBe('running')
    })
    expect((await ok<{ cancelled: boolean }>('tasks/cancel', { id: started.taskId })).cancelled).toBe(true)
    await vi.waitFor(async () => {
      const row = await ok<{ task?: { status?: string } }>('tasks/get', { id: started.taskId })
      expect(row.task?.status).toBe('cancelled')
    })
    gate.resolve()
  })
})
