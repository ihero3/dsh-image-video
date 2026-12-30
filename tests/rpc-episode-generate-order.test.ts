/**
 * `episodes/generate` 的生成顺序护栏（F-24）。
 *
 * 用户口径：「在本剧剧集生成剧集按钮点击后，先生成本集的角色、服化道等等，再执行剧本分镜，
 * 这样分镜就有可以引用的角色服化道了，要不然引用功能一直没看到。」
 *
 * 所以生成端点必须：有文本模型时先跑资产富化（提取 + 建资源 + 写提示词），再落分镜；
 * 分镜一落库就带引用。已移除「无模型走规则」：没配文本模型时如实报错（界面弹登录框），
 * 不脑造引用。富化失败不阻断剧本落库。
 */
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createWorkbenchHandler } from '../src/host/rpc.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import { GenerationRegistry } from '../src/workbench/cancel.ts'
import { WorkflowRunner } from '../src/workbench/runner.ts'
import { RenderRegistry } from '../src/media/render-registry.ts'
import { RenderService } from '../src/media/render.ts'

/** 结构草案：正文与画面提示词都点名「林夏 / 天台」，好让引用能命中。 */
function planOf(count: number): string {
  return JSON.stringify({
    episodes: Array.from({ length: count }, (_, index) => ({
      title: `雨夜${index + 1}`,
      script: '林夏在天台撑伞。',
      segments: [{
        promptText: '林夏站在天台',
        shots: [{ shot: '撑伞', imagePrompt: '林夏在天台撑伞', videoPrompt: '林夏撑伞走来' }],
      }],
    })),
  })
}
const PLAN = planOf(1)

/**
 * 文本模型替身：按请求文案分支。
 * - 结构草案请求含「编剧兼分镜师」；
 * - 提取请求含各分区独有 marker（会说话或行动的角色 / 场景与地点 / …）；
 * - 提示词请求以「主体：」开头。
 */
function fakeLlm(plan?: (requested: number) => string): { llm: unknown; prompts: string[] } {
  const prompts: string[] = []
  const categories: ReadonlyArray<{ marker: string; items: Array<{ name: string; note: string }> }> = [
    { marker: '会说话或行动的角色', items: [{ name: '林夏', note: '红围巾' }] },
    { marker: '场景与地点', items: [{ name: '天台', note: '雨夜霓虹' }] },
    { marker: '服装与服饰装扮', items: [{ name: '风衣', note: '深色' }] },
    { marker: '道具与器物', items: [{ name: '雨伞', note: '黑伞' }] },
  ]
  return {
    prompts,
    llm: {
      prepareCall: async () => ({
        config: {},
        stream: async function* (options: unknown) {
          const messages = (options as { messages?: Array<{ content?: Array<{ text?: string }> }> }).messages ?? []
          const prompt = messages[0]?.content?.[0]?.text ?? ''
          prompts.push(prompt)
          let reply: string
          if (prompt.includes('编剧兼分镜师')) {
            // 按提示里的「共 N 集」返回对应集数，验证多集生成
            const requested = Number(/共 (\d+) 集/.exec(prompt)?.[1] ?? '1')
            reply = plan === undefined ? planOf(requested) : plan(requested)
          }
          else if (prompt.startsWith('{"seconds":')) {
            // 落库前逐镜补帧：按 seconds 逐秒回真实画面
            const requested = JSON.parse(prompt) as { seconds: number }
            reply = JSON.stringify({
              frames: Array.from({ length: requested.seconds }, (_, index) => ({
                second: index + 1, frame_prompt: `第 ${index + 1} 秒画面`,
              })),
              final_prompt: '逐秒补齐后的核心 prompt',
            })
          }
          else if (/主体：(.+)/.test(prompt)) reply = `${/主体：(.+)/.exec(prompt)![1]!.trim()} 的定妆提示词`
          else reply = JSON.stringify(categories.find(entry => prompt.includes(entry.marker))?.items ?? [])
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: reply }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
          yield { type: 'finish', reason: 'stop' }
        },
      }),
    },
  }
}

async function harness(options: { llm?: unknown } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-gen-order-'))
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-gen-order-out-'))
  await writeFile(join(outputsDir, 'clip.mp4'), 'mp4')
  const store = new WorkbenchStore({ directory: dataDir, now: () => new Date('2026-12-10T00:00:00.000Z') })
  const runner = new WorkflowRunner({
    store,
    newRunId: () => 'run-1',
    generateImage: { async execute() { return { localPath: join(outputsDir, 'shot.png'), bytes: 10 } } },
    generateVideo: { async execute() { return { videoPath: join(outputsDir, 'clip.mp4'), bytes: 20 } } },
  })
  const renders = new RenderRegistry({ render: new RenderService({ outputsDir }), registerAsset: async () => {} })
  const handler = createWorkbenchHandler({
    provider: 'threevideo', outputsDir, store, registry: new GenerationRegistry(), runner, renders,
    ...options.llm === undefined ? {} : { llm: options.llm as never },
    defaults: () => ({
      mediaMode: 'image', imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: null,
      videoProvider: 'threevideo', videoAspectRatio: '16:9', videoDuration: 5,
    }),
  })
  const project = await store.createProject('生成顺序测试')
  async function call(endpoint: string, payload?: unknown) {
    return await handler(endpoint, payload, new AbortController().signal, {} as never)
  }
  async function ok<T>(endpoint: string, payload?: unknown): Promise<T> {
    const result = await call(endpoint, payload)
    if (!result.ok) throw new Error(`refused: ${result.error.code} ${result.error.message}`)
    return result.value as T
  }
  return { ok, call, store, project }
}

interface GenerateResult {
  readonly episodes: Array<{
    readonly id: string
    readonly storyboards: Array<{
      readonly shots: Array<{
        readonly shotSize?: string
        readonly lighting?: string
        readonly camera?: string
        readonly finalPrompt?: string
        readonly frames?: ReadonlyArray<{ readonly framePrompt: string }>
      }>
    }>
  }>
  readonly warnings: readonly string[]
}

describe('episodes/generate · 先富化再落分镜', () => {
  it('选模型时先建资源再落分镜：分镜一落库就带引用，warnings 如实回传', async () => {
    const fake = fakeLlm()
    const { ok, store, project } = await harness({ llm: fake.llm })
    const result = await ok<GenerateResult>('episodes/generate', {
      projectId: project.id,
      script: '林夏在天台撑伞。',
      provider: 'deepseek', model: 'deepseek-chat',
      episodes: 1, segments: 1, shots: 1,
    })

    // 富化前置：四类提取 → 每条实体写提示词 → 结构草案，让分镜规划读到场景清单
    expect(fake.prompts.some(prompt => prompt.includes('会说话或行动的角色'))).toBe(true)
    expect(fake.prompts.some(prompt => prompt.includes('主体：林夏'))).toBe(true)
    const planPrompt = fake.prompts.find(prompt => prompt.includes('编剧兼分镜师'))
    expect(planPrompt).toBeDefined()
    // 场景清单单一真源已喂给规划提示词
    expect(planPrompt).toContain('已登记场景清单')
    expect(planPrompt).toContain('天台')

    // 资源已建好，提示词写进 note
    const resources = await store.listResources(project.id)
    expect(resources.map(item => `${item.kind}:${item.name}`).sort()).toEqual([
      'costume:风衣', 'prop:雨伞', 'role:林夏', 'scene:天台',
    ])
    expect(resources.find(item => item.name === '林夏')?.note).toContain('定妆提示词')

    // 关键：没有单独调 enrich-assets，分镜落库时就带上了引用
    const episode = await store.getEpisode(result.episodes[0]!.id)
    const nameOf = (id: string): string => resources.find(item => item.id === id)?.name ?? ''
    const shot = episode.storyboards[0]!.shots[0]!
    expect(shot.refs.map(ref => nameOf(ref.id)).sort()).toEqual(['天台', '林夏'])
    expect(result.warnings).toEqual([])
  })

  it('没选模型时如实报错，不脑造资源与分镜引用', async () => {
    // 已移除「无模型走规则」：没配文本模型时直接报错，由界面弹登录框引导配置，
    // 不再静默跳过富化产出一份没有引用的剧本。
    const { call, store, project } = await harness()
    const result = await call('episodes/generate', {
      projectId: project.id,
      script: '林夏在天台撑伞。',
      episodes: 1, segments: 1, shots: 1,
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toContain('请先配置文本模型')
    // 失败路径不落任何资源，避免界面出现「有分镜但没引用」的中间态
    expect(await store.listResources(project.id)).toEqual([])
  })

  it('多集生成：每集都落分镜，每集都能各自同步工作流（不再只有第 0 集有图）', async () => {
    const fake = fakeLlm()
    const { ok, store, project } = await harness({ llm: fake.llm })
    const result = await ok<GenerateResult>('episodes/generate', {
      projectId: project.id,
      script: '林夏在天台撑伞。',
      provider: 'deepseek', model: 'deepseek-chat',
      episodes: 3, segments: 1, shots: 1,
    })
    expect(result.episodes).toHaveLength(3)
    // 每一集都有分镜，因此每一集的 syncEpisodeWorkflow 都能成功（旧数据里后续集是空集会抛错）
    for (const episode of result.episodes) {
      const full = await store.getEpisode(episode.id)
      expect(full.storyboards[0]!.shots.length).toBeGreaterThan(0)
      const workflow = await store.syncEpisodeWorkflow(episode.id)
      expect(workflow.id).toBe(`wfl-ep-${episode.id}`)
      expect(workflow.nodes.some(node => node.kind === 'storyboard')).toBe(true)
    }
    // 三张工作流 id 互不相同，一集一图不互相覆盖
    const ids = result.episodes.map(episode => `wfl-ep-${episode.id}`)
    expect(new Set(ids).size).toBe(3)
  })

  it('富化失败不阻断剧本落库：分镜照常生成，错误进 warnings', async () => {
    const llm = {
      prepareCall: async () => ({
        config: {},
        stream: async function* (options: unknown) {
          const messages = (options as { messages?: Array<{ content?: Array<{ text?: string }> }> }).messages ?? []
          const prompt = messages[0]?.content?.[0]?.text ?? ''
          if (prompt.includes('编剧兼分镜师')) {
            yield { type: 'block-start', index: 0, blockType: 'text' }
            yield { type: 'text-delta', index: 0, text: PLAN }
            yield { type: 'block-end', index: 0, block: { type: 'text', text: PLAN } }
            yield { type: 'finish', reason: 'stop' }
            return
          }
          throw new Error('模型额度不足')
        },
      }),
    }
    const { ok, store, project } = await harness({ llm })
    const result = await ok<GenerateResult>('episodes/generate', {
      projectId: project.id,
      script: '林夏在天台撑伞。',
      provider: 'deepseek', model: 'deepseek-chat',
      episodes: 1, segments: 1, shots: 1,
    })
    expect(result.episodes).toHaveLength(1)
    expect(result.warnings.some(item => item.includes('提取失败'))).toBe(true)
    const episode = await store.getEpisode(result.episodes[0]!.id)
    expect(episode.storyboards[0]!.shots).toHaveLength(1)
  })

  it('多集落库折叠为极少写盘，且返回的镜头字段齐全（客户端兜底回写 0 次）', async () => {
    const fake = fakeLlm()
    const { ok, store, project } = await harness({ llm: fake.llm })
    const before = store.writeCount
    const result = await ok<GenerateResult>('episodes/generate', {
      projectId: project.id,
      script: '林夏在天台撑伞。',
      provider: 'deepseek', model: 'deepseek-chat',
      episodes: 3, segments: 1, shots: 1,
    })
    // 旧实现逐条 create/update 全量写盘（3 集 × 多条 + 4 个资源）；现在富化、落库各一个写事务
    expect(store.writeCount - before).toBeLessThanOrEqual(2)
    for (const episode of result.episodes) {
      for (const storyboard of episode.storyboards) {
        for (const shot of storyboard.shots) {
          expect(shot.shotSize).toBeTruthy()
          expect(shot.lighting).toBeTruthy()
          expect(shot.camera).toBeTruthy()
          expect(shot.finalPrompt).toBeTruthy()
        }
      }
    }
  })

  it('模型给超长分镜提示词时，规则逐秒帧收敛到 800 字、生成不再整批失败', async () => {
    // 复现用户现场：分镜提示词超过 800 字，旧实现生成的 framePrompt 超限，
    // upsertStoryboard 校验直接抛「逐秒关键帧[0].framePrompt 最多 800 个字符」，整批 0 集。
    const longPrompt = '林夏在雨夜天台撑伞，霓虹倒影落进水洼。'.repeat(60)
    const fake = fakeLlm(() => JSON.stringify({
      episodes: [{
        title: '雨夜',
        script: '林夏在天台撑伞。',
        segments: [{
          promptText: '林夏站在天台',
          shots: [{ shot: '撑伞', imagePrompt: longPrompt, videoPrompt: longPrompt }],
        }],
      }],
    }))
    const { ok, project } = await harness({ llm: fake.llm })
    const result = await ok<GenerateResult>('episodes/generate', {
      projectId: project.id,
      script: '林夏在天台撑伞。',
      provider: 'deepseek', model: 'deepseek-chat',
      episodes: 1, segments: 1, shots: 1,
    })
    const shots = result.episodes.flatMap(episode => episode.storyboards.flatMap(storyboard => storyboard.shots))
    expect(shots.length).toBeGreaterThan(0)
    for (const shot of shots) {
      for (const frame of shot.frames ?? []) expect(frame.framePrompt.length).toBeLessThanOrEqual(800)
      expect(shot.finalPrompt!.length).toBeLessThanOrEqual(20_000)
    }
    expect(fake.prompts.length).toBeGreaterThan(0)
  })
})
