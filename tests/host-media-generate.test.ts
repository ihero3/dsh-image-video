/**
 * 工作台内直接生成 `media/generate`（Track A / A145）。
 *
 * 用假生成工具断言契约，**不调用真实生成**（不花钱）。
 */
import { mkdtemp, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createWorkbenchHandler } from '../src/host/rpc.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import { GenerationRegistry } from '../src/workbench/cancel.ts'
import { WorkflowRunner } from '../src/workbench/runner.ts'
import { RenderRegistry } from '../src/media/render-registry.ts'
import { RenderService } from '../src/media/render.ts'
import type { GenerationTool } from '../src/workbench/runner.ts'

async function harness(options: { image?: GenerationTool; video?: GenerationTool } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-gen-rpc-'))
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-gen-out-'))
  const store = new WorkbenchStore({ directory: dataDir })
  const registry = new GenerationRegistry()
  const runner = new WorkflowRunner({
    store,
    newRunId: () => 'run-1',
    generateImage: { async execute() { return { localPath: join(outputsDir, 'x.png'), bytes: 1 } } },
    generateVideo: { async execute() { return { videoPath: join(outputsDir, 'x.mp4'), bytes: 1 } } },
  })
  const renders = new RenderRegistry({ render: new RenderService({ outputsDir }) })
  const handler = createWorkbenchHandler({
    provider: 'threevideo', outputsDir, store, registry, runner, renders,
    defaults: () => ({ mediaMode: 'image', imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: null, videoProvider: 'threevideo', videoAspectRatio: '16:9', videoDuration: 5 }),
    ...options.image === undefined && options.video === undefined ? {} : {
      generate: {
        image: options.image ?? ({ async execute() { throw new Error('no image tool') } }),
        video: options.video ?? ({ async execute() { throw new Error('no video tool') } }),
      },
    },
  })
  async function call(endpoint: string, payload?: unknown) {
    return handler(endpoint, payload, new AbortController().signal, {} as never)
  }
  async function ok<T>(endpoint: string, payload?: unknown): Promise<T> {
    const result = await call(endpoint, payload)
    if (!result.ok) throw new Error(`refused: ${result.error.code} ${result.error.message}`)
    return result.value as T
  }
  const project = await store.createProject('生成测试')
  return { ok, call, store, outputsDir, project }
}

describe('media/generate (A145)', () => {
  it('generates an image, files it as a project asset and records the task', async () => {
    const calls: unknown[] = []
    const { ok, store, outputsDir, project } = await harness({
      image: { async execute(args) { calls.push(args); return { localPath: join(outputsDir, 'gen.png'), bytes: 4096 } } },
    })
    const result = await ok<{ mediaMode: string; path: string; bytes: number; asset: { id: string; path: string }; taskId?: string }>(
      'media/generate', { mediaMode: 'image', prompt: '一只猫', size: '1024*1024', projectId: project.id },
    )
    expect(result.mediaMode).toBe('image')
    expect(result.path).toContain('gen.png')
    expect(result.bytes).toBe(4096)
    expect(result.asset.path).toBe(result.path)
    // 入参透传到工具（size 原样）
    expect(calls[0]).toMatchObject({ prompt: '一只猫', size: '1024*1024' })
    // 素材进了项目
    const { ok: ok2 } = { ok }
    const assets = await ok2<{ assets: Array<{ path: string }> }>('assets/list', { projectId: project.id })
    expect(assets.assets.some(asset => asset.path === result.path)).toBe(true)
    // 任务账本记录成功
    const tasks = await ok2<{ tasks: Array<{ status: string; kind: string; outputPath?: string }> }>('tasks/list', {})
    const done = tasks.tasks.find(task => task.status === 'succeeded' && task.outputPath === result.path)
    expect(done?.kind).toBe('image')
    void store
  })

  it('reports the provider that actually ran and files it into the task ledger (P2-1 回执)', async () => {
    const { ok, outputsDir, project } = await harness({
      image: {
        async execute() {
          // 工具能报出真正提交的服务商/模型：宿主必须原样带出，别用 deps.provider 顶替
          return {
            localPath: join(outputsDir, 'routed.png'), bytes: 12,
            provider: 'wanx', model: 'wan2.5-t2i',
            notes: ['模型自动路由回退：threevideo 不接受该模型；最终由 wanx 提交'],
          }
        },
      },
    })
    const result = await ok<{ provider?: string; model?: string; notes?: string[]; taskId?: string }>(
      'media/generate', { mediaMode: 'image', prompt: '一只猫', projectId: project.id },
    )
    expect(result.provider).toBe('wanx')
    expect(result.model).toBe('wan2.5-t2i')
    expect(result.notes?.[0]).toContain('最终由 wanx 提交')
    // 账本同步补上实际服务商（开跑时只能写激活服务商 threevideo）与回退说明
    const tasks = await ok<{ tasks: Array<{ id: string; provider?: string; model?: string; notes?: string[] }> }>('tasks/list', {})
    const row = tasks.tasks.find(task => task.id === result.taskId)
    expect(row).toMatchObject({ provider: 'wanx', model: 'wan2.5-t2i' })
    expect(row?.notes?.[0]).toContain('最终由 wanx 提交')
  })

  it('host tool without a provider report keeps the response free of guesses', async () => {
    const { ok, outputsDir, project } = await harness({
      image: { async execute() { return { localPath: join(outputsDir, 'plain.png'), bytes: 1 } } },
    })
    const result = await ok<{ provider?: string; model?: string }>(
      'media/generate', { mediaMode: 'image', prompt: '一只狗', projectId: project.id },
    )
    // 没有回执就不带字段：客户端据此显示「未知」，而不是标成 threevideo
    expect(result.provider).toBeUndefined()
    expect(result.model).toBeUndefined()
  })

  it('names generated files after the series and episode, numbering per episode', async () => {
    let count = 0
    const { ok, store, outputsDir, project } = await harness({
      image: {
        async execute() {
          count += 1
          const localPath = join(outputsDir, `1792171131781-0${count}.png`)
          await writeFile(localPath, 'x')
          return { localPath, bytes: 1 }
        },
      },
    })
    // 旧的时间戳命名文件保持原样，也不参与新序号计数
    await writeFile(join(outputsDir, '1792171131781-legacy.png'), 'x')
    const episode = await store.createEpisode(project.id, { no: 3 })
    const otherEpisode = await store.createEpisode(project.id, { no: 4 })

    const first = await ok<{ path: string }>('media/generate', {
      mediaMode: 'image', prompt: 'a', projectId: project.id, episodeId: episode.id,
    })
    const second = await ok<{ path: string }>('media/generate', {
      mediaMode: 'image', prompt: 'b', projectId: project.id, episodeId: episode.id,
    })
    const other = await ok<{ path: string }>('media/generate', {
      mediaMode: 'image', prompt: 'c', projectId: project.id, episodeId: otherEpisode.id,
    })
    expect(first.path).toBe(join(outputsDir, '生成测试-E03-001.png'))
    expect(second.path).toBe(join(outputsDir, '生成测试-E03-002.png'))
    // 每集独立从 001 开始
    expect(other.path).toBe(join(outputsDir, '生成测试-E04-001.png'))
    expect((await readdir(outputsDir))).toContain('1792171131781-legacy.png')
  })

  it('generates a video and passes video-specific params through', async () => {
    const calls: Array<Record<string, unknown>> = []
    const { ok, outputsDir } = await harness({
      video: { async execute(args) { calls.push(args as Record<string, unknown>); return { videoPath: join(outputsDir, 'gen.mp4'), bytes: 9000 } } },
    })
    const result = await ok<{ mediaMode: string; path: string }>('media/generate', {
      mediaMode: 'video', prompt: '海浪', duration: 6, aspectRatio: '9:16',
    })
    expect(result.mediaMode).toBe('video')
    expect(result.path).toContain('gen.mp4')
    expect(calls[0]).toMatchObject({ prompt: '海浪', duration: 6, aspectRatio: '9:16' })
  })

  it('forwards the video media[] sequence and realPerson flag (B-3 申请，A 认领)', async () => {
    const calls: Array<Record<string, unknown>> = []
    const { ok, outputsDir } = await harness({
      video: { async execute(args) { calls.push(args as Record<string, unknown>); return { videoPath: join(outputsDir, 'edited.mp4'), bytes: 2 } } },
    })
    await ok('media/generate', {
      mediaMode: 'video',
      prompt: '把背景换成雪夜街道，保留原片动作',
      duration: 5,
      media: [
        { image: 'last-frame.png', type: 'last_frame' },
        { video: 'source.mp4', type: 'reference_video' },
      ],
      realPerson: true,
    })
    // 原样透传给 generate_video：工具侧按 type/position 解释，宿主不该改写或丢字段
    expect(calls[0]).toMatchObject({
      prompt: '把背景换成雪夜街道，保留原片动作',
      media: [
        { image: 'last-frame.png', type: 'last_frame' },
        { video: 'source.mp4', type: 'reference_video' },
      ],
      realPerson: true,
    })
  })

  it('forwards the explicit continuation intent (B-4 续写)', async () => {
    const calls: Array<Record<string, unknown>> = []
    const { ok, outputsDir } = await harness({
      video: { async execute(args) { calls.push(args as Record<string, unknown>); return { videoPath: join(outputsDir, 'continued.mp4'), bytes: 3 } } },
    })
    await ok('media/generate', {
      mediaMode: 'video',
      prompt: '镜头拉远，雨势变大',
      continuation: true,
      media: [{ video: 'source.mp4', type: 'reference_video' }],
    })
    // 宿主的职责只是原样透传；"必须有参考视频"的校验由工具负责
    expect(calls[0]).toMatchObject({ continuation: true })
  })

  it('refuses clearly when no generation adapter is wired', async () => {
    const { call } = await harness()
    const result = await call('media/generate', { prompt: '随便' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toContain('生成能力未装配')
  })

  it('surfaces a failed generation and marks the task failed', async () => {
    const { call, ok, project } = await harness({
      image: { async execute() { throw new Error('服务商 429 限流') } },
    })
    const result = await call('media/generate', { prompt: 'x', projectId: project.id })
    expect(result.ok).toBe(false)
    const tasks = await ok<{ tasks: Array<{ status: string; error?: string }> }>('tasks/list', {})
    expect(tasks.tasks.some(task => task.status === 'failed' && (task.error ?? '').includes('429'))).toBe(true)
  })
})

describe('media/generate cancellation (A146)', () => {
  it('can be cancelled from the workbench and lands as cancelled, not stuck running', async () => {
    let aborted = false
    const hanging: GenerationTool = {
      async execute(_args, exec) {
        const signal = (exec as { signal?: AbortSignal } | undefined)?.signal
        await new Promise<never>((_resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('超时（测试兜底）')), 5_000)
          signal?.addEventListener('abort', () => {
            aborted = true
            clearTimeout(timer)
            reject(new Error('aborted'))
          })
        })
        return { path: 'never.png' }
      },
    }
    const { call, ok, project } = await harness({ image: hanging })
    const pending = call('media/generate', { mediaMode: 'image', prompt: '慢图', projectId: project.id })
    // 等它登记成任务
    let taskId: string | undefined
    for (let attempt = 0; attempt < 40 && taskId === undefined; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 25))
      const tasks = await ok<{ tasks: Array<{ id: string; status: string }> }>('tasks/list', {})
      taskId = tasks.tasks.find(task => task.status === 'running')?.id
    }
    expect(taskId).toBeDefined()
    // 取消表里能看到它（列表与取消表分开登记，机器忙时会有几帧的先后差，轮询等它出现）
    let listed = false
    for (let attempt = 0; attempt < 40 && !listed; attempt += 1) {
      const running = await ok<{ running: Array<{ id: string; kind: string }> }>('tasks/running', {})
      listed = running.running.some(row => row.id === taskId && row.kind === 'image')
      if (!listed) await new Promise(resolve => setTimeout(resolve, 25))
    }
    expect(listed).toBe(true)
    // 从工作台取消
    const cancelled = await ok<{ cancelled: boolean }>('tasks/cancel', { id: taskId })
    expect(cancelled.cancelled).toBe(true)
    const result = await pending
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toContain('已取消')
    expect(aborted).toBe(true)
    // 任务落 cancelled（不是一直 running，也不是 failed）
    const after = await ok<{ tasks: Array<{ id: string; status: string }> }>('tasks/list', {})
    expect(after.tasks.find(task => task.id === taskId)?.status).toBe('cancelled')
    // 取消表已清理
    const runningAfter = await ok<{ running: Array<{ id: string }> }>('tasks/running', {})
    expect(runningAfter.running.some(row => row.id === taskId)).toBe(false)
  }, 20_000)
})

describe('media/generate non-blocking mode (A147)', () => {
  it('returns a taskId immediately and the result is pollable', async () => {
    const { call, ok, project, outputsDir } = await harness({
      image: {
        async execute() {
          await new Promise(resolve => setTimeout(resolve, 300))
          return { path: join(outputsDir, 'slow.png'), bytes: 777 }
        },
      },
    })
    const started = Date.now()
    const result = await call('media/generate', { mediaMode: 'image', prompt: '慢图', projectId: project.id, wait: false })
    const elapsed = Date.now() - started
    expect(result.ok).toBe(true)
    // 关键：不该等生成完成才返回
    expect(elapsed).toBeLessThan(250)
    if (!result.ok) return
    const value = result.value as { pending: boolean; taskId: string }
    expect(value.pending).toBe(true)
    expect(value.taskId.length).toBeGreaterThan(0)

    // 轮询到成功，并且素材已登记
    let status = ''
    for (let attempt = 0; attempt < 60 && status !== 'succeeded'; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 25))
      const tasks = await ok<{ tasks: Array<{ id: string; status: string; outputPath?: string }> }>('tasks/list', {})
      const row = tasks.tasks.find(task => task.id === value.taskId)
      status = row?.status ?? ''
      if (status === 'succeeded') expect(row?.outputPath).toContain('slow.png')
    }
    expect(status).toBe('succeeded')
    const assets = await ok<{ assets: Array<{ path: string }> }>('assets/list', { projectId: project.id })
    expect(assets.assets.some(asset => asset.path.includes('slow.png'))).toBe(true)
  }, 20_000)

  it('refuses non-blocking without a project (result would be unqueryable)', async () => {
    const { call } = await harness({ image: { async execute() { return { path: '/tmp/x.png' } } } })
    const result = await call('media/generate', { prompt: 'x', wait: false })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toContain('必须传 projectId')
  })
})

describe('media/generate prompt skill', () => {
  it('forwards the explicit promptSkill to the image tool; omitting it keeps the host default', async () => {
    const calls: Array<Record<string, unknown>> = []
    const { ok, outputsDir, project } = await harness({
      image: { async execute(args) { calls.push(args as Record<string, unknown>); return { localPath: join(outputsDir, 'skill.png'), bytes: 1 } } },
    })
    await ok('media/generate', { mediaMode: 'image', prompt: '一只猫', promptSkill: 'prompt-optimize', projectId: project.id })
    expect(calls[0]).toMatchObject({ prompt: '一只猫', promptSkill: 'prompt-optimize' })
    await ok('media/generate', { mediaMode: 'image', prompt: '一只狗', projectId: project.id })
    expect(calls[1]?.promptSkill).toBeUndefined()
    // 省略 promptSkill 时由工具按媒体类型加载默认 skill
    expect(calls[1]).toMatchObject({ prompt: '一只狗' })
  })

  it('forwards promptSkill to the video tool as well', async () => {
    const calls: Array<Record<string, unknown>> = []
    const { ok, outputsDir, project } = await harness({
      video: { async execute(args) { calls.push(args as Record<string, unknown>); return { videoPath: join(outputsDir, 'skill.mp4'), bytes: 1 } } },
    })
    await ok('media/generate', { mediaMode: 'video', prompt: '镜头推进', promptSkill: 'prompt-visualize', projectId: project.id })
    expect(calls[0]).toMatchObject({ prompt: '镜头推进', promptSkill: 'prompt-visualize' })
  })
})
