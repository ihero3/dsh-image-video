/**
 * `episodes/expand`（步二）：按分集表展开一集，落库且不回落规则。
 *
 * 断言真实送进模型的提示词（分集表六字段都在）、卡片原样落库、顶层骨架回填，
 * 以及「没模型 / 分集表不合法 / 模型失败」三种如实报错。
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
import type { EpisodeRecord } from '../src/workbench/episodes.ts'

const OUTLINE = {
  title: '家宴拆穿',
  card: {
    logline: '假女婿第一顿饭被拆穿', goal: '混过家宴', conflict: '真千金翻出工牌',
    payoff: '工牌背面是印章', hook: '太子爷拎着外卖站在门口', paywall: true,
  },
}

const EXPANDED = JSON.stringify({
  episodes: [{
    title: '模型自己起的标题',
    script: '家宴厅里，假女婿举杯。真千金翻出工牌。',
    hook: '太子爷拎着外卖站在门口',
    conflict: '真千金翻出工牌',
    payoff: '工牌背面是印章',
    card: { logline: '假女婿第一顿饭被拆穿' },
    segments: [{
      promptText: '家宴厅，众人围坐，假女婿举杯。',
      shots: [{ shot: '假女婿举杯', imagePrompt: '家宴厅中景', videoPrompt: '缓慢推近', durationSec: 5 }],
    }],
  }],
})

function fakeLlm(options: { fail?: boolean } = {}): { llm: unknown; prompts: string[] } {
  const prompts: string[] = []
  return {
    prompts,
    llm: {
      prepareCall: async () => ({
        config: {},
        stream: async function* (input: unknown) {
          const messages = (input as { messages?: Array<{ content?: Array<{ text?: string }> }> }).messages ?? []
          prompts.push(messages[0]?.content?.[0]?.text ?? '')
          if (options.fail === true) throw new Error('模型挂了')
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: EXPANDED }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: EXPANDED } }
          yield { type: 'finish', reason: 'stop' }
        },
      }),
    },
  }
}

async function harness(llm: unknown) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-expand-'))
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-expand-out-'))
  await writeFile(join(outputsDir, 'clip.mp4'), 'mp4')
  const store = new WorkbenchStore({ directory: dataDir, now: () => new Date('2026-12-15T00:00:00.000Z') })
  const library = new SkillLibrary({ directory: dataDir })
  const runner = new WorkflowRunner({
    store,
    newRunId: () => 'run-1',
    generateImage: { async execute() { return { localPath: join(outputsDir, 'shot.png'), bytes: 10 } } },
    generateVideo: { async execute() { return { videoPath: join(outputsDir, 'clip.mp4'), bytes: 20 } } },
  })
  const renders = new RenderRegistry({ render: new RenderService({ outputsDir }), registerAsset: async () => {} })
  const handler = createWorkbenchHandler({
    provider: 'threevideo', outputsDir, store, registry: new GenerationRegistry(), runner, renders, skills: library,
    ...llm === undefined ? {} : { llm: llm as never },
    defaults: () => ({
      mediaMode: 'image', imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: null,
      videoProvider: 'threevideo', videoAspectRatio: '9:16', videoDuration: 5,
    }),
  })
  const project = await store.createProject('展开测试')
  const ok = async <T>(endpoint: string, payload?: unknown): Promise<T> => {
    const result = await handler(endpoint, payload, new AbortController().signal, {} as never)
    if (!result.ok) throw new Error(`refused: ${result.error.code} ${result.error.message}`)
    return result.value as T
  }
  return { ok, store, library, projectId: project.id }
}

interface ExpandResult {
  readonly episode: EpisodeRecord
  readonly warnings: readonly string[]
  readonly usedSkillIds?: readonly string[]
  readonly skillDigest?: string
}

describe('episodes/expand（步二：单集展开）', () => {
  it('分集表六字段进提示词，卡片原样落库，顶层骨架回填', async () => {
    const fake = fakeLlm()
    const { ok, store, library, projectId } = await harness(fake.llm)
    const skill = await library.save({ kind: 'production', name: '主技能', prompt: 'EXPAND_RULE_甲' })
    await store.createResource({
      projectId, kind: 'role', name: '假女婿',
      roleCard: { identity: '假女婿', goal: '混过家宴' },
    })

    const result = await ok<ExpandResult>('episodes/expand', {
      projectId, outline: OUTLINE, provider: 'deepseek', model: 'deepseek-chat', skillIds: [skill.id],
    })

    const prompt = fake.prompts[0] ?? ''
    expect(prompt).toContain('EXPAND_RULE_甲')
    expect(prompt).toContain('角色卡（人物动机与信息差以此为准）')
    expect(prompt).toContain('假女婿｜身份：假女婿｜目标：混过家宴')
    expect(prompt).toContain('只写这一集')
    expect(prompt).toContain('假女婿第一顿饭被拆穿')
    expect(prompt).toContain('混过家宴')
    expect(prompt).toContain('真千金翻出工牌')
    expect(prompt).toContain('工牌背面是印章')
    expect(prompt).toContain('太子爷拎着外卖站在门口')
    expect(prompt).toContain('付费卡点集：是')

    // 标题用分集表的（加第 N 集前缀），卡片原样落库
    expect(result.episode.title).toBe('第一集：家宴拆穿')
    expect(result.episode.card).toEqual(OUTLINE.card)
    expect(result.episode.segments).toHaveLength(1)
    expect(result.episode.storyboards).toHaveLength(1)
    expect(result.episode.script.text).toContain('工牌')
    // 顶层骨架仍拼进 remark（旧路径可见）
    expect(result.episode.remark).toContain('钩子：太子爷拎着外卖站在门口')
    expect(result.usedSkillIds).toEqual([skill.id])
    expect(result.skillDigest).toMatch(/^[0-9a-f]{64}$/)

    const persisted = await store.getEpisode(result.episode.id)
    expect(persisted.card).toEqual(OUTLINE.card)
  })

  it('没选模型：如实报错且不落库', async () => {
    const { ok, store, projectId } = await harness(undefined)
    const before = (await store.listEpisodes(projectId)).length
    await expect(ok('episodes/expand', { projectId, outline: OUTLINE }))
      .rejects.toThrow(/请先选择一个文本模型/)
    expect((await store.listEpisodes(projectId)).length).toBe(before)
  })

  it('分集表缺梗概 / 不是对象：如实报错', async () => {
    const fake = fakeLlm()
    const { ok, projectId } = await harness(fake.llm)
    await expect(ok('episodes/expand', {
      projectId, provider: 'deepseek', model: 'deepseek-chat', outline: { title: '无梗概', card: { goal: '混过家宴' } },
    })).rejects.toThrow(/分集表不合法/)
    await expect(ok('episodes/expand', {
      projectId, provider: 'deepseek', model: 'deepseek-chat',
    })).rejects.toThrow(/请先填写本集分集表/)
    expect(fake.prompts).toHaveLength(0)
  })

  it('模型失败：不回落规则，报错且不落库', async () => {
    const failing = fakeLlm({ fail: true })
    const { ok, store, projectId } = await harness(failing.llm)
    const before = (await store.listEpisodes(projectId)).length
    await expect(ok('episodes/expand', {
      projectId, outline: OUTLINE, provider: 'deepseek', model: 'deepseek-chat',
    })).rejects.toThrow(/本集展开失败/)
    expect((await store.listEpisodes(projectId)).length).toBe(before)
  })
})
