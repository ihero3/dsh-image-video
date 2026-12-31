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
import { createWorkbenchHandler, withTimeout } from '../src/host/rpc.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import { GenerationRegistry } from '../src/workbench/cancel.ts'
import { WorkflowRunner } from '../src/workbench/runner.ts'
import { RenderRegistry } from '../src/media/render-registry.ts'
import { RenderService } from '../src/media/render.ts'

async function harness(llm?: unknown) {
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
    ...llm === undefined ? {} : { llm: llm as never },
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

/** 合法的一集草案：至少两镜，避免新契约「过薄/规则兜底 = 失败」把它拦下。 */
const STEP_PLAN = JSON.stringify({
  episodes: [{
    title: '第 1 集',
    script: '第一段正文。',
    segments: [{
      promptText: '第一段正文',
      shots: [
        { shot: '镜头1', imagePrompt: '第一段正文画面一', videoPrompt: '画面一推进', durationSec: 5 },
        { shot: '镜头2', imagePrompt: '第一段正文画面二', videoPrompt: '画面二拉远', durationSec: 5 },
      ],
    }],
  }],
})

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

  it('全部集失败的任务不再复用，再点生成建新任务', async () => {
    const { call, project, store } = await harness()
    const first = await call<{ job: { id: string; items: readonly { no: number }[] } }>(
      'jobs/start', { projectId: project.id, script: SCRIPT },
    )
    // 把这一任务改成「每集都失败」，模拟队列全灭的旧任务
    const failed = await store.getGenerationJob(first.job.id)
    if (failed === undefined) throw new Error('任务不存在')
    await store.saveGenerationJob({
      ...failed,
      items: failed.items.map(item => ({ ...item, status: 'failed' as const, error: '旧错误' })),
    })
    const second = await call<{ job: { id: string } }>('jobs/start', { projectId: project.id, script: SCRIPT })
    expect(second.job.id).not.toBe(first.job.id)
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

  it('jobs/list 按项目列出任务（最新在后），跨项目隔离，且反映 stop 后的状态', async () => {
    const { call, store } = await harness()
    const projectA = await store.createProject('列表项目 A')
    const projectB = await store.createProject('列表项目 B')
    const first = await call<{ job: { id: string } }>('jobs/start', { projectId: projectA.id, script: SCRIPT })
    const second = await call<{ job: { id: string } }>('jobs/start', {
      projectId: projectA.id, script: SCRIPT + '\n补充情节。',
    })
    await call('jobs/start', { projectId: projectB.id, script: SCRIPT })

    const listA = await call<{ jobs: readonly { id: string; status: string }[] }>(
      'jobs/list', { projectId: projectA.id },
    )
    // 只列本项目，且最新在后（断点续跑取最后一条进行中的即可）
    expect(listA.jobs.map(job => job.id)).toEqual([first.job.id, second.job.id])
    const listB = await call<{ jobs: readonly { id: string }[] }>('jobs/list', { projectId: projectB.id })
    expect(listB.jobs).toHaveLength(1)
    expect(listB.jobs[0]!.id).not.toBe(first.job.id)

    // stop 之后 list 读到的是 cancelled，前端据此不会把已停任务接回
    await call('jobs/stop', { jobId: second.job.id })
    const afterStop = await call<{ jobs: readonly { id: string; status: string }[] }>(
      'jobs/list', { projectId: projectA.id },
    )
    expect(afterStop.jobs.find(job => job.id === second.job.id)?.status).toBe('cancelled')
  })

  it('少于两集标记时明确报错，并给出可操作的 AI 分集提示', async () => {
    const { call, project } = await harness()
    await expect(call('jobs/start', {
      projectId: project.id, script: '**第 1 集：只有一集**\n正文。',
    })).rejects.toThrow(/AI 分集/)
  })

  it('建任务时锁定文本模型，逐集 step 不再报「请先配置文本模型」', async () => {
    // 假模型返回合法草案；重点是模型/provider 从 job 补齐，step 能跑成功，
    // 错误绝不能再是「请先配置文本模型」——那说明模型没传进 step。
    const seen: string[] = []
    const fake = {
      prepareCall: async () => ({
        config: {},
        stream: async function* () {
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: STEP_PLAN }
          seen.push('called')
          yield { type: 'block-end', index: 0, block: { type: 'text', text: STEP_PLAN } }
        },
      }),
    }
    const { call, project, store } = await harness(fake)
    const started = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: SCRIPT, provider: 'threerouter', model: 'deepseek-v4-pro',
    })
    expect(started.job.id).toBeTruthy()
    const saved = await store.getGenerationJob(started.job.id)
    expect(saved?.provider).toBe('threerouter')
    expect(saved?.model).toBe('deepseek-v4-pro')

    const step = await call<{ item: { status: string; error?: string } }>('jobs/step', { jobId: started.job.id })
    expect(seen.length).toBeGreaterThan(0)
    // 模型、projectId 都从 job 补齐后，逐集草案能正常解析并落库——不再因缺参数失败。
    expect(step.item.status).toBe('succeeded')
    expect(step.item.episodeId).toBeTruthy()
    expect(step.item.error).toBeUndefined()
  })

  it('逐集生成不重新分集：标题沿用原文标记、正文逐字保留、序号跟着集号走', async () => {
    const fake = {
      prepareCall: async () => ({
        config: {},
        stream: async function* () {
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: STEP_PLAN }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: STEP_PLAN } }
        },
      }),
    }
    const { call, project, store } = await harness(fake)
    const started = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: SCRIPT, provider: 'threerouter', model: 'deepseek-v4-pro',
    })
    // 逐集跑完三集
    for (let i = 0; i < 3; i += 1) {
      const step = await call<{ item: { status: string } }>('jobs/step', { jobId: started.job.id })
      expect(step.item.status).toBe('succeeded')
    }
    const done = await store.getGenerationJob(started.job.id)
    expect(done?.items.filter(item => item.status === 'succeeded').length).toBe(3)
    // 每集标题用原文标记行（起/承/转）+ 正确中文序号，绝不是三次「第一集」
    const titles = await Promise.all((done?.items ?? []).map(async item => {
      const episode = await store.getEpisode(item.episodeId!)
      return episode?.title ?? ''
    }))
    expect(titles[0]).toContain('第一集')
    expect(titles[0]).toContain('起')
    expect(titles[1]).toContain('第二集')
    expect(titles[1]).toContain('承')
    expect(titles[2]).toContain('第三集')
    expect(titles[2]).toContain('转')
    expect(new Set(titles).size).toBe(3)
    // 正文逐字保留原文片段，没有被模型改写掉
    const first = await store.getEpisode(done!.items[0]!.episodeId!)
    expect(first?.script?.text).toContain('第一段正文')
  })

  it('第一集填进选中的空集（不留第0集），非空集不复用', async () => {
    const fake = {
      prepareCall: async () => ({
        config: {},
        stream: async function* () {
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: STEP_PLAN }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: STEP_PLAN } }
        },
      }),
    }
    const { call, project, store } = await harness(fake)
    // 项目自带的空集（首集 no=0）
    const empty = await store.createEpisode(project.id)
    expect(empty.script.text.trim()).toBe('')

    const started = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: SCRIPT, episodeId: empty.id,
      provider: 'threerouter', model: 'deepseek-v4-pro',
    })
    const savedJob = await store.getGenerationJob(started.job.id)
    expect(savedJob?.targetEpisodeId).toBe(empty.id)

    const step = await call<{ item: { status: string; episodeId?: string } }>('jobs/step', { jobId: started.job.id })
    expect(step.item.status).toBe('succeeded')
    // 第一集复用空集 id，标题填成第一集
    expect(step.item.episodeId).toBe(empty.id)
    const filled = await store.getEpisode(empty.id)
    expect(filled?.title).toContain('第一集')
    expect(filled?.title).toContain('起')

    // 非空集不复用：另起一个任务传一个已写了正文的集，targetEpisodeId 不记录
    const written = await store.createEpisode(project.id)
    await store.updateEpisode(written.id, { script: { text: '用户已写的正文', updatedAt: new Date().toISOString() } })
    // 换一份剧本避免被第一个任务的幂等逻辑复用
    const script2 = SCRIPT.replace('起', '起二').replace('承', '承二')
    const start2 = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: script2, episodeId: written.id,
      provider: 'threerouter', model: 'deepseek-v4-pro',
    })
    const job2 = await store.getGenerationJob(start2.job.id)
    expect(job2?.targetEpisodeId).toBeUndefined()
  })

  it('耗时任务超时后 reject，正常任务不受影响（防止富化拖垮 jobs/start）', async () => {
    const slow = new Promise<string>(() => { /* 永不 resolve，模拟富化卡住 */ })
    await expect(withTimeout(slow, 30, '资产自动富化')).rejects.toThrow('资产自动富化超时')
    await expect(withTimeout(Promise.resolve('ok'), 1000, '资产自动富化')).resolves.toBe('ok')
  })

  it('run-worker 两集并发：同时只有 2 集在跑，状态不互相覆盖（CAS claim）', async () => {
    let inFlight = 0
    let maxInFlight = 0
    const fake = {
      prepareCall: async () => ({
        config: {},
        stream: async function* (options: unknown) {
          // 只统计结构草案调用（无 system）；逐秒帧补齐是另一类模型调用，
          // 不计入「同时只有 2 集在跑」的并发度断言。
          const counted = (options as { system?: string }).system === undefined
          if (counted) {
            inFlight += 1
            maxInFlight = Math.max(maxInFlight, inFlight)
          }
          // 让先启动的那集慢一点，制造"后完成的先写"的竞态窗口
          await new Promise<void>(resolve => { setTimeout(resolve, 20) })
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: STEP_PLAN }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: STEP_PLAN } }
          if (counted) inFlight -= 1
        },
      }),
    }
    const { call, project, store } = await harness(fake)
    const started = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: SCRIPT, provider: 'threerouter', model: 'deepseek-v4-pro',
    })
    await call('jobs/run-worker', { jobId: started.job.id })
    // 轮询等全部完成
    for (let i = 0; i < 200; i += 1) {
      const job = await store.getGenerationJob(started.job.id)
      if (job !== undefined && !job.items.some(item => item.status === 'pending' || item.status === 'running')) break
      await new Promise<void>(resolve => { setTimeout(resolve, 20) })
    }
    const done = await store.getGenerationJob(started.job.id)
    // 关键断言：三集都成功（没有互相覆盖回 pending），且并发度恰好 2
    expect(done?.items.filter(item => item.status === 'succeeded').length).toBe(3)
    expect(maxInFlight).toBe(2)
  })

  it('run-worker 秒回 ack，宿主后台跑完所有集，重复调用不启动第二个 worker', async () => {
    const fake = {
      prepareCall: async () => ({
        config: {},
        stream: async function* () {
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: STEP_PLAN }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: STEP_PLAN } }
        },
      }),
    }
    const { call, project, store } = await harness(fake)
    const started = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: SCRIPT, provider: 'threerouter', model: 'deepseek-v4-pro',
    })
    // 秒回 ack：run-worker 不 await 任何一集的生成
    const ack = await call<{ started: boolean; jobId: string }>('jobs/run-worker', { jobId: started.job.id })
    expect(ack).toEqual({ started: true, jobId: started.job.id })
    // 紧接第二次调用：同一 job 已有 worker，不重复启动
    const second = await call<{ started: boolean }>('jobs/run-worker', { jobId: started.job.id })
    expect(second.started).toBe(false)
    // 后台异步跑完三集：轮询 store 直到没有 pending（worker 内部不占 RPC）
    for (let i = 0; i < 100; i += 1) {
      const job = await store.getGenerationJob(started.job.id)
      if (job !== undefined && !job.items.some(item => item.status === 'pending' || item.status === 'running')) break
      await new Promise<void>(resolve => { setTimeout(resolve, 20) })
    }
    const done = await store.getGenerationJob(started.job.id)
    expect(done?.items.filter(item => item.status === 'succeeded').length).toBe(3)
  })

  it('并发生成后集的 no 按分集序号分配（0/1/2），不因落库先后错位、不新建多余集', async () => {
    let inFlight = 0
    const fake = {
      prepareCall: async () => ({
        config: {},
        stream: async function* () {
          inFlight += 1
          // 让先启动的集更慢，制造"后完成的先落库"的竞态
          await new Promise<void>(resolve => { setTimeout(resolve, inFlight === 1 ? 30 : 5) })
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: STEP_PLAN }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: STEP_PLAN } }
          inFlight -= 1
        },
      }),
    }
    const { call, project, store } = await harness(fake)
    const started = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: SCRIPT, provider: 'threerouter', model: 'deepseek-v4-pro',
    })
    await call('jobs/run-worker', { jobId: started.job.id })
    for (let i = 0; i < 200; i += 1) {
      const job = await store.getGenerationJob(started.job.id)
      if (job !== undefined && !job.items.some(item => item.status === 'pending' || item.status === 'running')) break
      await new Promise<void>(resolve => { setTimeout(resolve, 20) })
    }
    const episodes = await store.listEpisodes(project.id)
    // 恰好三集，no 为 0/1/2，且标题编号与 no 对应（第一集→no0）
    expect(episodes).toHaveLength(3)
    const byNo = [...episodes].sort((a, b) => a.no - b.no)
    expect(byNo.map(e => e.no)).toEqual([0, 1, 2])
    expect(byNo[0]!.title).toContain('第一集')
    expect(byNo[1]!.title).toContain('第二集')
    expect(byNo[2]!.title).toContain('第三集')
  })

  it('模型只给一个敷衍镜头（过薄）时会重试，不直接落库成 1 镜', async () => {
    let planCalls = 0
    const planWith = (shots: number): string => JSON.stringify({
      episodes: [{
        title: '石头裂开',
        script: '一块石头裂开，猴子爬出来。',
        segments: [{
          promptText: '石头裂开',
          shots: Array.from({ length: shots }, (_, index) => ({
            shot: `镜头${index + 1}`,
            imagePrompt: `石头裂开，猴子爬出来，第${index + 1}镜`,
            durationSec: 5,
          })),
        }],
      }],
    })
    const fake = {
      prepareCall: async () => ({
        config: {},
        stream: async function* (options: unknown) {
          // 逐秒帧补齐是另一类调用；只对结构草案（无 system）计数，避免打乱过薄重试的次序。
          const isPlan = (options as { system?: string }).system === undefined
          if (isPlan) planCalls += 1
          // 第一次给 1 镜（过薄），之后给 3 镜正常
          const raw = isPlan ? (planCalls === 1 ? planWith(1) : planWith(3)) : ''
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: raw }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: raw } }
        },
      }),
    }
    const { call, project, store } = await harness(fake)
    const started = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: SCRIPT, provider: 'threerouter', model: 'deepseek-v4-pro',
    })
    await call('jobs/run-worker', { jobId: started.job.id })
    for (let i = 0; i < 200; i += 1) {
      const job = await store.getGenerationJob(started.job.id)
      if (job !== undefined && !job.items.some(item => item.status === 'pending' || item.status === 'running')) break
      await new Promise<void>(resolve => { setTimeout(resolve, 20) })
    }
    const episodes = await store.listEpisodes(project.id)
    const first = episodes[0]
    const shots = (first?.storyboards ?? []).reduce((sum, sb) => sum + sb.shots.length, 0)
    // 过薄输出触发重试，最终落库不是 1 镜
    expect(shots).toBeGreaterThan(1)
  })

  it('重生成到已有集：先清空旧分段，不出现分镜翻倍', async () => {
    const fake = {
      prepareCall: async () => ({
        config: {},
        stream: async function* () {
          const plan = JSON.stringify({ episodes: [{ title: '起', script: '正文', segments: [{
            promptText: '段', shots: [{ shot: '镜', imagePrompt: '画面', videoPrompt: '动', durationSec: 5 }],
          }] }] })
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: plan }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: plan } }
        },
      }),
    }
    const { call, project, store } = await harness(fake)
    const s1 = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: SCRIPT, provider: 'p', model: 'm',
    })
    await call('jobs/step', { jobId: s1.job.id })
    const first = await store.listEpisodes(project.id)
    const seg1 = first[0]!.segments.length
    // 换指纹再生成到同一批集号
    const s2 = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: SCRIPT + '\n补充', provider: 'p', model: 'm',
    })
    await call('jobs/step', { jobId: s2.job.id })
    const second = await store.listEpisodes(project.id)
    // 复用集必须清空旧分段，段数不翻倍
    expect(second[0]!.segments.length).toBe(seg1)
  })

  it('选中非首集空壳时，不覆盖其他集里用户已写的内容', async () => {
    const fake = {
      prepareCall: async () => ({
        config: {},
        stream: async function* () {
          const plan = JSON.stringify({ episodes: [{ title: '起', script: '正文', segments: [{
            promptText: '段', shots: [{ shot: '镜', imagePrompt: '画面', videoPrompt: '动', durationSec: 5 }],
          }] }] })
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: plan }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: plan } }
        },
      }),
    }
    const { call, project, store } = await harness(fake)
    const ep0 = await store.createEpisode(project.id)
    const ep1 = await store.createEpisode(project.id)
    // no=0 的集有用户手写内容
    await store.updateEpisode(ep0.id, {
      script: { text: '用户珍贵正文', updatedAt: new Date().toISOString() },
    })
    // 用户选中 no=1 的空壳
    const started = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: SCRIPT, episodeId: ep1.id, provider: 'p', model: 'm',
    })
    await call('jobs/step', { jobId: started.job.id })
    const after0 = await store.getEpisode(ep0.id)
    // no=0 的用户内容必须原样保留
    expect(after0!.script.text).toContain('用户珍贵正文')
    expect(after0!.segments.length).toBe(0)
  })

  it('Bug3确认: 残留 running 项且该集号有旧集时，收敛如何判定', async () => {
    const { call, project, store } = await harness()
    // 造一个 no=0 的旧集（模拟"本次失败但旧集还在"）
    const oldEpisode = await store.createEpisode(project.id)
    // 直接造一个 job：status=running，第一集 item=残留 running，没有 pending
    const now = new Date().toISOString()
    const jobId = 'job-stuck-test'
    await store.saveGenerationJob({
      schemaVersion: 1 as never,
      id: jobId,
      projectId: project.id,
      createdAt: now,
      updatedAt: now,
      scriptHash: 'stuck',
      status: 'running',
      slices: [{ no: 1, title: '起', script: '正文', highlights: [] }],
      items: [{ no: 1, status: 'running', attempts: 1 }],
    })
    // 触发 worker：无 pending → 直接进入收敛段
    await call('jobs/run-worker', { jobId })
    // 等收敛完成
    for (let i = 0; i < 100; i += 1) {
      const j = await store.getGenerationJob(jobId)
      if (j?.status === 'completed') break
      await new Promise<void>(resolve => { setTimeout(resolve, 10) })
    }
    const done = await store.getGenerationJob(jobId)
    const item = done!.items[0]!
    console.log('收敛后 status:', item.status, '| episodeId:', item.episodeId ?? '无', '| error:', item.error ?? '无')
    console.log('旧集 id:', oldEpisode.id)
    // 该集号有旧集但本次没回写 episodeId → 必须判失败，不能挂到旧集上
    expect(item.episodeId).toBeUndefined()
    expect(item.status).toBe('failed')
  })

  it('Bug新1: step 生成中点取消，job 不应被回滚成 running', async () => {
    // 模型调用故意慢，制造"step 读 job 后、mark 写回前"取消的窗口
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const fake = {
      prepareCall: async () => ({
        config: {},
        stream: async function* () {
          await gate
          const plan = JSON.stringify({ episodes: [{ title: '起', script: '正文', segments: [{
            promptText: '段', shots: [{ shot: '镜', imagePrompt: '画面', videoPrompt: '动', durationSec: 5 }],
          }] }] })
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: plan }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: plan } }
        },
      }),
    }
    const { call, project, store } = await harness(fake)
    const started = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: SCRIPT, provider: 'p', model: 'm',
    })
    const jobId = started.job.id
    // step 在跑（卡在 gate），此时取消
    const stepPromise = call('jobs/step', { jobId })
    await new Promise<void>(resolve => { setTimeout(resolve, 30) })
    await call('jobs/stop', { jobId })
    release()
    await stepPromise.catch(() => undefined)
    const after = await store.getGenerationJob(jobId)
    console.log('取消后 job status:', after?.status)
    // 期望：取消后保持 cancelled，不被 step 的 mark 覆盖回 running
    expect(after?.status).toBe('cancelled')
  })

  it('Bug新2: worker 生成中途取消，取消后是否仍落库', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let calls = 0
    const fake = {
      prepareCall: async () => ({
        config: {},
        stream: async function* () {
          calls += 1
          await gate
          const plan = JSON.stringify({ episodes: [{ title: '起', script: '正文', segments: [{
            promptText: '段', shots: [{ shot: '镜', imagePrompt: '画面', videoPrompt: '动', durationSec: 5 }],
          }] }] })
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: plan }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: plan } }
        },
      }),
    }
    const { call, project, store } = await harness(fake)
    const started = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: SCRIPT, provider: 'p', model: 'm',
    })
    const jobId = started.job.id
    const before = (await store.listEpisodes(project.id)).length
    void call('jobs/run-worker', { jobId }).catch(() => undefined)
    await new Promise<void>(resolve => { setTimeout(resolve, 50) })
    await call('jobs/stop', { jobId })
    release()
    await new Promise<void>(resolve => { setTimeout(resolve, 100) })
    const after = await store.getGenerationJob(jobId)
    const episodes = await store.listEpisodes(project.id)
    console.log('取消后 job status:', after?.status, '| start前集数:', before, '| 取消后集数:', episodes.length,
      '| 模型调用:', calls)
    // 期望：取消后不该比 start 时多落库新集
    expect(episodes.length).toBe(before)
  })

  it('空正文集被跳过时，job.warnings 告知用户少了几集', async () => {
    const { call, project, store } = await harness()
    // 3 个标记，第 2 集无正文
    const script = [
      '**第 1 集：起**', '第一段正文。',
      '**第 2 集：承**', '',
      '**第 3 集：转**', '第三段正文。',
    ].join('\n')
    const started = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script,
    })
    const job = await store.getGenerationJob(started.job.id)
    console.log('job warnings:', job?.warnings?.join(' | ') ?? '无')
    // 只切出 2 集
    expect(job?.slices).toHaveLength(2)
    // 且有明确提示哪集被跳过
    expect(job?.warnings?.join('')).toContain('第2集')
    expect(job?.warnings?.join('')).toContain('没有正文')
  })
})
