/**
 * 通用后台任务端点（`background/*`）：
 * - 白名单端点提交后秒回任务号，宿主异步执行并写结果；
 * - 客户端按 `background/get` 轮询即可拿到终态；
 * - 不在白名单的端点被拒，避免把控制类端点递归包进后台任务。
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

async function harness() {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-bg-rpc-'))
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-bg-rpc-out-'))
  const store = new WorkbenchStore({ directory: dataDir })
  const runner = new WorkflowRunner({
    store,
    generateImage: { async execute() { return { localPath: join(outputsDir, 'x.png') } } },
    generateVideo: { async execute() { return { videoPath: join(outputsDir, 'x.mp4') } } },
  })
  const handler = createWorkbenchHandler({
    provider: 'threevideo', outputsDir, store,
    registry: new GenerationRegistry(), runner,
    renders: new RenderRegistry({ render: new RenderService({ outputsDir }) }),
  })
  async function ok<T>(endpoint: string, payload?: unknown): Promise<T> {
    const result = await handler(endpoint, payload, new AbortController().signal, {} as never)
    if (!result.ok) throw new Error(`refused: ${result.error.code} ${result.error.message}`)
    return result.value as T
  }
  async function call(endpoint: string, payload?: unknown) {
    return handler(endpoint, payload, new AbortController().signal, {} as never)
  }
  const project = await store.createProject('后台任务测试')
  return { ok, call, project, store, handler }
}

describe('background/* 通用后台任务', () => {
  it('提交白名单端点秒回任务，宿主异步执行并保存结果', async () => {
    const { ok, project } = await harness()
    const submitted = await ok<{ job: { id: string; status: string; endpoint: string; lane: string } }>(
      'background/submit', {
        endpoint: 'maintenance/integrity',
        payload: {},
        projectId: project.id,
        summary: '完整性巡检',
      },
    )
    expect(submitted.job.status).toBe('queued')
    expect(submitted.job.endpoint).toBe('maintenance/integrity')
    expect(submitted.job.lane).toBe('io')

    let job: { status: string; result?: { integrity?: unknown } } | undefined
    await vi.waitFor(async () => {
      job = (await ok<{ job?: { status: string; result?: { integrity?: unknown } } }>(
        'background/get', { id: submitted.job.id },
      )).job
      expect(job?.status).toBe('succeeded')
    })
    expect(job?.result?.integrity).toBeTruthy()

    const listed = await ok<{ jobs: Array<{ id: string; payload?: unknown; result?: unknown }> }>(
      'background/list', { projectId: project.id },
    )
    expect(listed.jobs.map(item => item.id)).toContain(submitted.job.id)
    // 列表只给状态与归属：大载荷/结果不随每次轮询搬过通道
    expect(listed.jobs.find(item => item.id === submitted.job.id)?.payload).toBeUndefined()
    expect(listed.jobs.find(item => item.id === submitted.job.id)?.result).toBeUndefined()
  })

  it('非白名单端点不进入后台队列，按无效载荷拒绝', async () => {
    const { call } = await harness()
    const result = await call('background/submit', {
      endpoint: 'media/generate', payload: { prompt: 'x' }, projectId: 'prj-1',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('workbench/invalid-payload')
      expect(result.error.message).toContain('不能作为后台任务执行')
    }
  })
})
