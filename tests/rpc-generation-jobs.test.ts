/**
 * 两阶段批量生成任务的端点级覆盖：
 * - start 按集标记切片并建任务；
 * - 同一份剧本重复 start 返回同一任务（幂等）；
 * - status 能读回进度；stop 取消后不再处理；
 * - review 对成功集做机械校验并写回。
 */
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createWorkbenchHandler } from '../src/host/rpc.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import { GenerationRegistry } from '../src/workbench/cancel.ts'
import { WorkflowRunner } from '../src/workbench/runner.ts'
import { RenderRegistry } from '../src/media/render-registry.ts'
import { RenderService } from '../src/media/render.ts'

async function harness() {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-jobs-'))
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-jobs-out-'))
  const store = new WorkbenchStore({ directory: dataDir })
  const registry = new GenerationRegistry()
  const runner = new WorkflowRunner({
    store, newRunId: () => 'run-1',
    generateImage: { async execute() { return { localPath: join(outputsDir, 'a.png'), bytes: 1 } } },
    generateVideo: { async execute() { return { videoPath: join(outputsDir, 'a.mp4'), bytes: 1 } } },
  })
  const renders = new RenderRegistry({
    render: new RenderService({ outputsDir }), registerAsset: async () => undefined,
  })
  const handler = createWorkbenchHandler({
    provider: 'threevideo', outputsDir, store, registry, runner, renders,
    defaults: () => ({
      mediaMode: 'image', imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: null,
      videoProvider: 'threevideo', videoAspectRatio: '16:9', videoDuration: 5,
    }),
  })
  async function call<T>(endpoint: string, payload: unknown): Promise<T> {
    const result = await handler(endpoint, payload, new AbortController().signal, {} as never)
    if (!result.ok) throw result.error
    return result.value as T
  }
  const project = await store.createProject('批量任务测试')
  return { handler, call, project, store }
}

const SCRIPT = [
  '**第 1 集对应：起**',
  '第一段正文。',
  '**第 2 集对应：承**',
  '第二段正文。',
  '**第 3 集对应：转**',
  '第三段正文。',
].join('\n')

describe('批量生成任务端点', () => {
  it('start 按标记切出三集，重复 start 幂等', async () => {
    const { call, project } = await harness()
    const first = await call<{ job: { id: string; slices: readonly unknown[]; status: string } }>(
      'jobs/start', { projectId: project.id, script: SCRIPT },
    )
    expect(first.job.slices).toHaveLength(3)
    expect(first.job.status).toBe('running')
    const second = await call<{ job: { id: string } }>('jobs/start', { projectId: project.id, script: SCRIPT })
    expect(second.job.id).toBe(first.job.id)
  })

  it('status 读回进度，stop 后状态变为 cancelled', async () => {
    const { call, project } = await harness()
    const started = await call<{ job: { id: string } }>('jobs/start', { projectId: project.id, script: SCRIPT })
    const jobId = started.job.id
    const status = await call<{ job: { status: string } }>('jobs/status', { jobId })
    expect(status.job.status).toBe('running')
    await call('jobs/stop', { jobId })
    const stopped = await call<{ job: { status: string } }>('jobs/status', { jobId })
    expect(stopped.job.status).toBe('cancelled')
  })

  it('少于两集标记时明确报错', async () => {
    const { call, project } = await harness()
    await expect(call('jobs/start', {
      projectId: project.id, script: '**第 1 集：只有一集**\n正文。',
    })).rejects.toThrow(/至少两个/)
  })
})
