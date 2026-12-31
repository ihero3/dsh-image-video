/**
 * 后台逐集路径的场景清单前置（内容无关夹具）。
 *
 * 症状：逐集队列原本规划时不调富化，场景库为空，模型在 scenesPresent 里自由发挥，
 * 落库精确挂接全落空，只能等整批完成后回填（名字对不上，场景引用大面积缺失）。
 *
 * 契约：
 * - worker 开跑前建齐场景库，场景库在每集规划前就位、规划提示词能读到清单；
 * - 短剧本单块，长剧本按块提取、跨块按 sceneKey 归一去重、单块失败不阻断；
 * - 场景库已有场景时不重复提取；
 * - 场景提取失败不阻断逐集生成，如实写进 job.warnings。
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

const SCRIPT = [
  '**第 1 集对应：甲处起**',
  '甲在甲处取丙物。',
  '**第 2 集对应：乙处承**',
  '甲转到乙处与乙交谈。',
].join('\n')

function planJson(scene: string): string {
  return JSON.stringify({
    episodes: [{
      title: '合成标题',
      segments: [{
        promptText: '合成分段',
        scenesPresent: [scene],
        sceneHeading: { intExt: 'int', location: scene, timeOfDay: 'day' },
        charactersPresent: ['甲'],
        shots: [
          { shot: '镜头一', imagePrompt: '甲取丙物的可见画面', videoPrompt: '镜头缓推', durationSec: 5 },
          { shot: '镜头二', imagePrompt: '甲把丙物收起的画面', videoPrompt: '镜头缓拉', durationSec: 5 },
        ],
      }],
    }],
  })
}

/** 假文本模型：按提示词分支，并记录规划请求到来时场景库是否已就位。 */
function fakeLlm(options: { failSceneExtract?: boolean } = {}) {
  let sceneExtractCalls = 0
  let planCalls = 0
  const sceneReadyAtPlan: boolean[] = []
  let storeRef: WorkbenchStore | undefined
  let projectId = ''

  const llm = {
    prepareCall: async () => ({
      config: {},
      stream: async function* (input: unknown) {
        const messages = (input as { messages?: Array<{ content?: Array<{ text?: string }> }> }).messages ?? []
        const prompt = messages[0]?.content?.[0]?.text ?? ''
        let reply: string
        if (prompt.includes('逐场列出剧本里出现的每一处地点')) {
          sceneExtractCalls += 1
          reply = options.failSceneExtract === true
            ? '{坏掉的 JSON'
            : JSON.stringify([{ name: '甲处', note: '甲在甲处取丙物' }, { name: '乙处', note: '甲转到乙处' }])
        }
        else if (prompt.includes('编剧兼分镜师')) {
          planCalls += 1
          const scenes = storeRef === undefined ? [] : await storeRef.listResources(projectId)
          sceneReadyAtPlan.push(scenes.some(resource => resource.kind === 'scene'))
          // 规划提示词若能读到场景清单，模型就照抄清单名填 scenesPresent
          const scene = prompt.includes('已登记场景清单') && prompt.includes('甲处') ? '甲处' : '自由发挥的地点'
          reply = planJson(scene)
        }
        else if (prompt.startsWith('{"seconds":')) {
          const requested = JSON.parse(prompt) as { seconds: number }
          reply = JSON.stringify({
            frames: Array.from({ length: requested.seconds }, (_, i) => ({
              second: i + 1, frame_prompt: `第 ${i + 1} 秒画面`,
            })),
            final_prompt: '核心 prompt',
          })
        }
        else if (/主体：(.+)/.test(prompt)) reply = '定妆提示词'
        else reply = '[]'
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: reply }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
        yield { type: 'finish', reason: 'stop' }
      },
    }),
  }
  return {
    llm,
    bind: (store: WorkbenchStore, pid: string) => { storeRef = store; projectId = pid },
    stats: () => ({ sceneExtractCalls, planCalls, sceneReadyAtPlan }),
  }
}

async function harness(llm: unknown) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-scene-preseed-'))
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-scene-preseed-out-'))
  const store = new WorkbenchStore({ directory: dataDir })
  const runner = new WorkflowRunner({
    store, newRunId: () => 'run-1',
    generateImage: { async execute() { return { localPath: join(outputsDir, 'a.png'), bytes: 1 } } },
    generateVideo: { async execute() { return { videoPath: join(outputsDir, 'a.mp4'), bytes: 1 } } },
  })
  const renders = new RenderRegistry({
    render: new RenderService({ outputsDir }), registerAsset: async () => undefined,
  })
  const handler = createWorkbenchHandler({
    provider: 'threevideo', outputsDir, store, registry: new GenerationRegistry(), runner, renders,
    llm: llm as never,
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
  const project = await store.createProject('场景前置测试')
  return { call, project, store }
}

async function waitWorkerDone(store: WorkbenchStore, jobId: string) {
  for (let i = 0; i < 300; i += 1) {
    const job = await store.getGenerationJob(jobId)
    if (job !== undefined && !job.items.some(item => item.status === 'pending' || item.status === 'running')) return job
    await new Promise<void>(resolve => { setTimeout(resolve, 20) })
  }
  return await store.getGenerationJob(jobId)
}

/** 内容无关的长剧本：跨 3 块、超过 20 处场景、含跨块同名的间隔符变体。 */
const FILLER = '这是与剧情无关的中性叙述文字，用于把剧本撑到分块阈值以上。'.repeat(12)
const LONG_SCRIPT = [
  '**第 1 集对应：起**',
  ...Array.from({ length: 9 }, (_, i) => `甲在【甲处${i + 1}】活动，${FILLER}`),
  '**第 2 集对应：承**',
  ...Array.from({ length: 9 }, (_, i) => `甲转到【乙处${i + 1}】活动，${FILLER}`),
  '**第 3 集对应：转**',
  // 与第 1 块的「甲处1」仅差间隔符，跨块应按 sceneKey 归一成一条
  ...Array.from({ length: 9 }, (_, i) => `甲来到【甲处·${i + 1}】与【丙处${i + 1}】，${FILLER}`),
].join('\n')

/** 按块回显本块出现的【场景】标记的假文本模型，验证分块与跨块去重。 */
function chunkedFakeLlm(options: { failMarker?: string } = {}) {
  let sceneExtractCalls = 0
  const seenPrompts: string[] = []
  const llm = {
    prepareCall: async () => ({
      config: {},
      stream: async function* (input: unknown) {
        const messages = (input as { messages?: Array<{ content?: Array<{ text?: string }> }> }).messages ?? []
        const prompt = messages[0]?.content?.[0]?.text ?? ''
        let reply: string
        if (prompt.includes('逐场列出剧本里出现的每一处地点')) {
          sceneExtractCalls += 1
          seenPrompts.push(prompt)
          if (options.failMarker !== undefined && prompt.includes(options.failMarker)) reply = '{坏掉的 JSON'
          else {
            const names = [...new Set([...prompt.matchAll(/【([^】]+)】/gu)].map(m => m[1]!))]
            reply = JSON.stringify(names.map(name => ({ name, note: `原文「${name}」出现在剧本中` })))
          }
        }
        else if (prompt.includes('编剧兼分镜师')) reply = planJson('自由发挥的地点')
        else if (prompt.startsWith('{"seconds":')) {
          const requested = JSON.parse(prompt) as { seconds: number }
          reply = JSON.stringify({
            frames: Array.from({ length: requested.seconds }, (_, i) => ({
              second: i + 1, frame_prompt: `第 ${i + 1} 秒画面`,
            })),
            final_prompt: '核心 prompt',
          })
        }
        else if (/主体：(.+)/.test(prompt)) reply = '定妆提示词'
        else reply = '[]'
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: reply }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
        yield { type: 'finish', reason: 'stop' }
      },
    }),
  }
  return { llm, stats: () => ({ sceneExtractCalls, seenPrompts }) }
}

describe('后台 worker 场景清单前置', () => {
  it('claim 第一集前建好场景库，规划提示词读到清单，落库精确挂上场景引用', async () => {
    const fake = fakeLlm()
    const { call, project, store } = await harness(fake.llm)
    fake.bind(store, project.id)
    const started = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: SCRIPT, provider: 'threerouter', model: 'deepseek-v4-pro',
    })
    await call('jobs/run-worker', { jobId: started.job.id })
    const done = await waitWorkerDone(store, started.job.id)
    const stats = fake.stats()
    expect(done?.items.filter(item => item.status === 'succeeded').length).toBe(2)
    expect(stats.sceneExtractCalls).toBe(1)
    expect(stats.planCalls).toBeGreaterThan(0)
    // 每次规划请求到来时场景库都已就位
    expect(stats.sceneReadyAtPlan.every(Boolean)).toBe(true)
    // 场景库确实建好，且镜头引用精确挂上场景
    const scenes = (await store.listResources(project.id)).filter(r => r.kind === 'scene')
    expect(scenes.map(s => s.name).sort()).toEqual(['乙处', '甲处'].sort())
    const episodes = await store.listEpisodes(project.id)
    const sceneRefIds = new Set(scenes.map(s => s.id))
    let shotsWithScene = 0
    for (const ep of episodes) {
      for (const board of ep.storyboards) {
        for (const shot of board.shots) {
          if (shot.refs.some(ref => sceneRefIds.has(ref.id))) shotsWithScene += 1
        }
      }
    }
    expect(shotsWithScene).toBeGreaterThan(0)
  })

  it('已有场景库时不重复提取', async () => {
    const fake = fakeLlm()
    const { call, project, store } = await harness(fake.llm)
    await store.createResource({ projectId: project.id, kind: 'scene', name: '已有场景' })
    fake.bind(store, project.id)
    const started = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: SCRIPT, provider: 'threerouter', model: 'deepseek-v4-pro',
    })
    await call('jobs/run-worker', { jobId: started.job.id })
    await waitWorkerDone(store, started.job.id)
    expect(fake.stats().sceneExtractCalls).toBe(0)
  })

  it('场景提取失败不阻断生成，并把告警写进 job.warnings', async () => {
    const fake = fakeLlm({ failSceneExtract: true })
    const { call, project, store } = await harness(fake.llm)
    fake.bind(store, project.id)
    const started = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: SCRIPT, provider: 'threerouter', model: 'deepseek-v4-pro',
    })
    await call('jobs/run-worker', { jobId: started.job.id })
    const done = await waitWorkerDone(store, started.job.id)
    expect(done?.items.filter(item => item.status === 'succeeded').length).toBe(2)
    expect(done?.warnings?.some(w => w.includes('场景提取失败'))).toBe(true)
  })

  it('长剧本分块提取，跨块同名的间隔符变体归一，场景总数突破单块 20 条上限', async () => {
    const fake = chunkedFakeLlm()
    const { call, project, store } = await harness(fake.llm)
    const started = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: LONG_SCRIPT, provider: 'threerouter', model: 'deepseek-v4-pro',
    })
    await call('jobs/run-worker', { jobId: started.job.id })
    const done = await waitWorkerDone(store, started.job.id)
    const stats = fake.stats()
    expect(done?.items.filter(item => item.status === 'succeeded').length).toBe(3)
    // 确实分了多块，且块数受上限约束（不撞网关限流）
    expect(stats.sceneExtractCalls).toBeGreaterThan(1)
    expect(stats.sceneExtractCalls).toBeLessThanOrEqual(6)
    // 每块只送本块文本，证据校验就地成立
    expect(stats.seenPrompts.every(p => p.includes('剧本：'))).toBe(true)
    const scenes = (await store.listResources(project.id)).filter(r => r.kind === 'scene')
    // 甲处1..9 与 甲处·1..9 归一，加乙处1..9、丙处1..9 = 27 条，突破单块 20 上限
    expect(scenes.length).toBeGreaterThan(20)
    const keys = scenes.map(s => s.name.normalize('NFKC').replace(/[\s·・\-—_]/gu, ''))
    expect(new Set(keys).size).toBe(keys.length)
    // 归一后每个名字唯一，且「甲处·1」与「甲处1」只留一条
    expect(scenes.filter(s => s.name.replace(/·/gu, '') === '甲处1').length).toBe(1)
  })

  it('长剧本某一块提取失败不阻断其余块，失败如实告警', async () => {
    const fake = chunkedFakeLlm({ failMarker: '乙处5' })
    const { call, project, store } = await harness(fake.llm)
    const started = await call<{ job: { id: string } }>('jobs/start', {
      projectId: project.id, script: LONG_SCRIPT, provider: 'threerouter', model: 'deepseek-v4-pro',
    })
    await call('jobs/run-worker', { jobId: started.job.id })
    const done = await waitWorkerDone(store, started.job.id)
    expect(done?.items.filter(item => item.status === 'succeeded').length).toBe(3)
    expect(done?.warnings?.some(w => w.includes('场景提取失败（第'))).toBe(true)
    // 其余块建出的场景照常入库、可供规划引用
    const scenes = (await store.listResources(project.id)).filter(r => r.kind === 'scene')
    expect(scenes.length).toBeGreaterThan(0)
  })
})
