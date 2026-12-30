/**
 * `episodes/generate` 的多技能叠加端到端门禁。
 *
 * 只断言 payload 收到 skillIds 证明不了映射——这里用假 llm 断言**真正送进模型的提示词**
 * 含两条技能正文且顺序正确，同时核对落库字段与跳过告警。
 */
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createWorkbenchHandler } from '../src/host/rpc.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import { SkillLibrary } from '../src/workbench/skills.ts'
import { GenerationRegistry } from '../src/workbench/cancel.ts'
import { WorkflowRunner } from '../src/workbench/runner.ts'
import { RenderRegistry } from '../src/media/render-registry.ts'
import { RenderService } from '../src/media/render.ts'

const PLAN = JSON.stringify({
  episodes: [{
    title: '雨夜',
    script: '林夏在天台撑伞。',
    segments: [{
      promptText: '林夏站在天台',
      shots: [{ shot: '撑伞', imagePrompt: '林夏在天台撑伞', videoPrompt: '林夏撑伞走来' }],
    }],
  }],
})

function fakeLlm(): { llm: unknown; prompts: string[]; systems: string[] } {
  const prompts: string[] = []
  const systems: string[] = []
  const categories: ReadonlyArray<{ marker: string; items: Array<{ name: string; note: string }> }> = [
    { marker: '只提取剧本里有名字', items: [{ name: '林夏', note: '红围巾' }] },
    { marker: '场景与地点', items: [{ name: '天台', note: '雨夜霓虹' }] },
    { marker: '服装与服饰', items: [{ name: '风衣', note: '深色' }] },
    { marker: '道具与器物', items: [{ name: '雨伞', note: '黑伞' }] },
  ]
  return {
    prompts,
    systems,
    llm: {
      prepareCall: async () => ({
        config: {},
        stream: async function* (options: unknown) {
          const messages = (options as { messages?: Array<{ content?: Array<{ text?: string }> }> }).messages ?? []
          const prompt = messages[0]?.content?.[0]?.text ?? ''
          const system = (options as { system?: string }).system ?? ''
          prompts.push(prompt)
          systems.push(system)
          let reply: string
          if (system.includes('第一步')) reply = JSON.stringify([{ name: '林夏', prompt: '红围巾' }])
          else if (system.includes('第二步') || system.includes('第三步')) reply = '[]'
          else if (system.includes('第四步')) reply = JSON.stringify([{ shot: '撑伞', roles: ['林夏'], props: [], scene: '', action: '撑伞', shotSize: '中景', lighting: '冷蓝', dialogue: '', sound: '雨声', camera: '缓慢推近' }])
          else if (prompt.includes('编剧兼分镜师')) reply = PLAN
          else if (system.includes('关键帧提示词编写器') && prompt.includes('"seconds"')) {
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

interface Harness {
  readonly ok: <T>(endpoint: string, payload?: unknown) => Promise<T>
  readonly call: (endpoint: string, payload?: unknown) => Promise<unknown>
  readonly store: WorkbenchStore
  readonly projectId: string
}

async function harness(llm: unknown, dataDir: string, library: SkillLibrary): Promise<Harness> {
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-skill-stack-out-'))
  await writeFile(join(outputsDir, 'clip.mp4'), 'mp4')
  const store = new WorkbenchStore({ directory: dataDir, now: () => new Date('2026-12-15T00:00:00.000Z') })
  const runner = new WorkflowRunner({
    store,
    newRunId: () => 'run-1',
    generateImage: { async execute() { return { localPath: join(outputsDir, 'shot.png'), bytes: 10 } } },
    generateVideo: { async execute() { return { videoPath: join(outputsDir, 'clip.mp4'), bytes: 20 } } },
  })
  const renders = new RenderRegistry({ render: new RenderService({ outputsDir }), registerAsset: async () => {} })
  const handler = createWorkbenchHandler({
    provider: 'threevideo', outputsDir, store, registry: new GenerationRegistry(), runner, renders,
    skills: library,
    ...llm === undefined ? {} : { llm: llm as never },
    defaults: () => ({
      mediaMode: 'image', imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: null,
      videoProvider: 'threevideo', videoAspectRatio: '16:9', videoDuration: 5,
    }),
  })
  const project = await store.createProject('技能叠加测试')
  const call = async (endpoint: string, payload?: unknown) =>
    await handler(endpoint, payload, new AbortController().signal, {} as never)
  return {
    store,
    projectId: project.id,
    call,
    async ok<T>(endpoint: string, payload?: unknown): Promise<T> {
      const result = await handler(endpoint, payload, new AbortController().signal, {} as never)
      if (!result.ok) throw new Error(`refused: ${result.error.code} ${result.error.message}`)
      return result.value as T
    },
  }
}

interface GenerateResult {
  readonly episodes: readonly { id: string }[]
  readonly warnings: readonly string[]
  readonly usedSkillIds?: readonly string[]
  readonly skillDigest?: string
}

async function setup(llm: unknown) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-skill-stack-'))
  const library = new SkillLibrary({ directory: dataDir })
  return { ...await harness(llm, dataDir, library), library }
}

describe('episodes/generate · 多技能叠加', () => {
  it('两条制作技能真进草案与定妆提示词，主技能在前且落库可核对', async () => {
    const fake = fakeLlm()
    const { ok, store, projectId, library } = await setup(fake.llm)
    const primary = await library.save({ kind: 'production', name: '主技能', prompt: 'PRIMARY_RULE_甲' })
    const extra = await library.save({ kind: 'production', name: '增强技能', prompt: 'EXTRA_RULE_乙' })
    const result = await ok<GenerateResult>('episodes/generate', {
      projectId,
      script: '林夏在天台撑伞。',
      provider: 'deepseek', model: 'deepseek-chat',
      episodes: 1, segments: 1, shots: 1,
      skillIds: [primary.id, extra.id],
    })

    const planPrompt = fake.prompts[0]!
    expect(planPrompt).toContain('PRIMARY_RULE_甲')
    expect(planPrompt).toContain('EXTRA_RULE_乙')
    expect(planPrompt.indexOf('PRIMARY_RULE_甲')).toBeLessThan(planPrompt.indexOf('EXTRA_RULE_乙'))
    expect(planPrompt).toContain('冲突以主技能为准')
    // 富化阶段的定妆提示词也拿到合成正文，而不是只拿到第一条
    expect(fake.prompts.some(prompt => prompt.startsWith('主体：') && prompt.includes('EXTRA_RULE_乙'))).toBe(true)

    expect(result.usedSkillIds).toEqual([primary.id, extra.id])
    expect(result.skillDigest).toMatch(/^[0-9a-f]{64}$/)
    expect(result.warnings).toEqual([])
    const episode = await store.getEpisode(result.episodes[0]!.id)
    expect(episode.segments[0]!.skillIds).toEqual([primary.id, extra.id])
    expect(episode.segments[0]!.skillDigest).toBe(result.skillDigest)
    expect(episode.storyboards[0]!.skillIds).toEqual([primary.id, extra.id])
    expect(episode.storyboards[0]!.skillDigest).toBe(result.skillDigest)
  })

  it('禁用 / 异 kind 技能被跳过，正常技能生效且告警如实返回', async () => {
    const fake = fakeLlm()
    const { ok, library, projectId } = await setup(fake.llm)
    const primary = await library.save({ kind: 'production', name: '主技能', prompt: 'PRIMARY_RULE_甲' })
    const disabled = await library.save({ kind: 'production', name: '禁用技能', prompt: 'DISABLED_RULE_禁' })
    await library.toggle(disabled.id, false)
    // director 是本端点的历史合法 kind；异 kind 用逆向技能验证
    const director = await library.save({ kind: 'reverse', name: '逆向技能', prompt: 'REVERSE_RULE_异' })

    const result = await ok<GenerateResult>('episodes/generate', {
      projectId,
      script: '林夏在天台撑伞。',
      provider: 'deepseek', model: 'deepseek-chat',
      episodes: 1, segments: 1, shots: 1,
      skillIds: [disabled.id, director.id, primary.id],
    })
    expect(result.usedSkillIds).toEqual([primary.id])
    expect(result.warnings.some(text => text.includes('已禁用'))).toBe(true)
    expect(result.warnings.some(text => text.includes('不能用于本次 production/director 任务'))).toBe(true)
    expect(fake.prompts[0]).toContain('PRIMARY_RULE_甲')
    expect(fake.prompts[0]).not.toContain('DISABLED_RULE_禁')
    expect(fake.prompts[0]).not.toContain('REVERSE_RULE_异')
  })

  it('旧 payload 只给 skillId：提示词正文逐字节等于技能原文，记录不写新字段', async () => {
    const fake = fakeLlm()
    const { ok, store, projectId, library } = await setup(fake.llm)
    const primary = await library.save({ kind: 'production', name: '主技能', prompt: 'PRIMARY_RULE_甲' })
    const result = await ok<GenerateResult>('episodes/generate', {
      projectId,
      script: '林夏在天台撑伞。',
      provider: 'deepseek', model: 'deepseek-chat',
      episodes: 1, segments: 1, shots: 1,
      skillId: primary.id,
    })

    expect(fake.prompts[0]).toContain('PRIMARY_RULE_甲')
    expect(fake.prompts[0]).not.toContain('附加技能')
    const episode = await store.getEpisode(result.episodes[0]!.id)
    expect(episode.segments[0]!.skillIds).toBeUndefined()
    expect(episode.segments[0]!.skillDigest).toBeUndefined()
    expect(episode.storyboards[0]!.skillIds).toBeUndefined()
  })

  it('历史 director 技能仍可用于剧本生成（不被 production 白名单误伤）', async () => {
    const fake = fakeLlm()
    const { ok, projectId, library } = await setup(fake.llm)
    const director = await library.save({ kind: 'director', name: '导演技能', prompt: 'DIRECT_RULE_甲' })
    const result = await ok<GenerateResult>('episodes/generate', {
      projectId,
      script: '林夏在天台撑伞。',
      provider: 'deepseek', model: 'deepseek-chat',
      episodes: 1, segments: 1, shots: 1,
      skillIds: [director.id],
    })
    expect(result.warnings).toEqual([])
    expect(result.usedSkillIds).toEqual([director.id])
    expect(fake.prompts[0]).toContain('DIRECT_RULE_甲')
  })

  it('提示词改写端点接受 production 技能：界面下拉读的就是制作库', async () => {
    const fake = fakeLlm()
    const { call, library } = await setup(fake.llm)
    const prod = await library.save({ kind: 'production', name: '制作技能', prompt: 'PROD_REWRITE_丙' })
    const result = await call('media/rewrite-prompt', {
      prompt: '雨夜天台', skillIds: [prod.id], mediaMode: 'image',
      provider: 'deepseek', model: 'deepseek-chat',
    }) as { ok: boolean; value?: { text?: string }; error?: { message: string } }
    expect(result.ok).toBe(true)
    expect(fake.systems.some(line => line.includes('PROD_REWRITE_丙')) || fake.prompts.some(line => line.includes('PROD_REWRITE_丙'))).toBe(true)
  })

  it('分镜规划接受 production 技能：技能正文真送进模型系统提示', async () => {
    const fake = fakeLlm()
    const { call, projectId, library } = await setup(fake.llm)
    const prod = await library.save({ kind: 'production', name: '制作技能', prompt: 'PROD_PLAN_丁' })
    const result = await call('storyboard/plan', {
      projectId, script: '林夏在天台撑伞。', skillIds: [prod.id],
      provider: 'deepseek', model: 'deepseek-chat',
    }) as { ok: boolean; value?: { warnings?: readonly string[] }; error?: { message: string } }
    expect(result.ok).toBe(true)
    expect(result.value?.warnings?.some(text => text.includes('不能用于本次'))).toBe(false)
    expect(fake.systems.some(line => line.includes('PROD_PLAN_丁'))).toBe(true)
  })

  it('多技能端点认 skillIds：空数组时不靠旧 skillId 蒙混过关', async () => {
    const { call, projectId } = await setup(fakeLlm().llm)
    const result = await call('media/rewrite-prompt', {
      prompt: '雨夜天台', skillId: 'skl-any', skillIds: [], mediaMode: 'image',
    }) as { ok: boolean; error?: { message: string } }
    expect(result.ok).toBe(false)
    expect(result.error?.message).toContain('请先选择一个导演技能')
  })

  it('超过 3 条直接报错，不静默截断', async () => {
    const fake = fakeLlm()
    const { call, projectId } = await setup(fake.llm)
    const result = await call('episodes/generate', {
      projectId,
      script: '林夏在天台撑伞。',
      provider: 'deepseek', model: 'deepseek-chat',
      episodes: 1, segments: 1, shots: 1,
      skillIds: ['skl-a', 'skl-b', 'skl-c', 'skl-d'],
    }) as { ok: boolean; error?: { message: string } }
    expect(result.ok).toBe(false)
    expect(result.error?.message).toContain('技能叠加最多 3 条')
  })

  it('没选技能时不自动注入内置分集/分镜 stage 技能', async () => {
    const fake = fakeLlm()
    const { ok, call, projectId } = await setup(fake.llm)
    await ok('episodes/generate', {
      projectId,
      script: '林夏在天台撑伞。',
      provider: 'deepseek', model: 'deepseek-chat',
      episodes: 1, segments: 1, shots: 1,
    })
    const episodePrompt = [...fake.prompts, ...fake.systems].join('\n')
    expect(episodePrompt).not.toContain('分集规划师')
    expect(episodePrompt).not.toContain('分镜调度师')

    await call('storyboard/plan', {
      projectId, script: '林夏在天台撑伞。',
      provider: 'deepseek', model: 'deepseek-chat',
    })
    const planPrompt = [...fake.prompts, ...fake.systems].join('\n')
    expect(planPrompt).not.toContain('分镜调度师')
  })
})
