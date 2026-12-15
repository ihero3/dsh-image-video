/**
 * `episodes/outline`（步一）：只出分集表、不落库。
 *
 * 断言真实送进模型的提示词（技能正文 + 卡片字段），以及无模型 / 模型失败的回落口径。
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

const OUTLINE = JSON.stringify({
  episodes: [
    { title: '家宴拆穿', card: { logline: '假女婿第一顿饭被拆穿', goal: '混过家宴', conflict: '真千金翻出工牌', payoff: '工牌背面是印章', hook: '太子爷拎着外卖站在门口', paywall: true } },
    { title: '外卖到门', card: { logline: '真太子爷亲自送外卖', hook: '他到底认不认这个爹' } },
  ],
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
          const prompt = messages[0]?.content?.[0]?.text ?? ''
          prompts.push(prompt)
          if (options.fail === true) throw new Error('模型挂了')
          const reply = OUTLINE
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: reply }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
          yield { type: 'finish', reason: 'stop' }
        },
      }),
    },
  }
}

interface OutlineResult {
  readonly episodes: readonly { title: string, card: { logline: string, hook?: string, paywall?: boolean } }[]
  readonly warnings: readonly string[]
  readonly source: 'model' | 'rules'
  readonly usedSkillIds?: readonly string[]
  readonly skillDigest?: string
}

async function harness(llm: unknown) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-outline-'))
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-outline-out-'))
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
  const project = await store.createProject('分集表测试')
  const ok = async <T>(endpoint: string, payload?: unknown): Promise<T> => {
    const result = await handler(endpoint, payload, new AbortController().signal, {} as never)
    if (!result.ok) throw new Error(`refused: ${result.error.code} ${result.error.message}`)
    return result.value as T
  }
  const call = (endpoint: string, payload?: unknown) =>
    handler(endpoint, payload, new AbortController().signal, {} as never)
  return { ok, call, store, library, projectId: project.id }
}

const SCRIPT = '第1集 家宴\n假女婿混进家宴。\n第2集 外卖\n太子爷拎着外卖站在门口。'

describe('episodes/outline（步一：分集表）', () => {
  it('把技能正文与卡片字段送进模型，返回模型来源，不落库', async () => {
    const fake = fakeLlm()
    const { ok, store, library, projectId } = await harness(fake.llm)
    const skill = await library.save({ kind: 'production', name: '主技能', prompt: 'OUTLINE_RULE_甲' })
    const before = (await store.listEpisodes(projectId)).length
    await store.createResource({
      projectId, kind: 'role', name: '假女婿', note: '黑西装',
      roleCard: { identity: '假女婿', secret: '工牌背面是印章' },
    })

    const result = await ok<OutlineResult>('episodes/outline', {
      projectId, script: SCRIPT, provider: 'deepseek', model: 'deepseek-chat', skillIds: [skill.id],
    })

    expect(fake.prompts).toHaveLength(1)
    expect(fake.prompts[0]).toContain('OUTLINE_RULE_甲')
    // 角色卡只进文字提示词（note 外观不进这段）
    expect(fake.prompts[0]).toContain('角色卡（人物动机与信息差以此为准）')
    expect(fake.prompts[0]).toContain('假女婿｜身份：假女婿｜秘密：工牌背面是印章')
    expect(fake.prompts[0]).not.toContain('黑西装')
    expect(fake.prompts[0]).toContain('只出分集表')
    expect(fake.prompts[0]).toContain('logline')
    expect(fake.prompts[0]).toContain('paywall')
    expect(result.source).toBe('model')
    expect(result.episodes).toHaveLength(2)
    expect(result.episodes[0]!.title).toBe('家宴拆穿')
    expect(result.episodes[0]!.card.paywall).toBe(true)
    expect(result.usedSkillIds).toEqual([skill.id])
    expect(result.skillDigest).toMatch(/^[0-9a-f]{64}$/)
    // 分集表是草稿：集数不变、剧本没被写进任何一集
    const after = await store.listEpisodes(projectId)
    expect(after).toHaveLength(before)
    expect(after.every(episode => episode.script.text === '')).toBe(true)
  })

  it('没模型但有剧本：按原文规则切分并说明未填字段', async () => {
    const { ok, projectId } = await harness(undefined)
    const result = await ok<OutlineResult>('episodes/outline', { projectId, script: SCRIPT })
    expect(result.source).toBe('rules')
    expect(result.episodes.map(item => item.title)).toEqual(['家宴', '外卖'])
    expect(result.episodes[0]!.card).toEqual({ logline: '假女婿混进家宴' })
    expect(result.warnings.some(text => text.includes('未选择文本模型'))).toBe(true)
  })

  it('只有创意却没有模型 / 素材全空：如实报错', async () => {
    const { ok, projectId } = await harness(undefined)
    await expect(ok('episodes/outline', { projectId, brief: '假女婿被当场拆穿' }))
      .rejects.toThrow(/请先选择一个文本模型/)
    await expect(ok('episodes/outline', { projectId }))
      .rejects.toThrow(/请先写剧本/)
  })

  it('模型失败且有剧本：回落规则并记录原因；只有创意则报错', async () => {
    const failing = fakeLlm({ fail: true })
    const { ok, projectId } = await harness(failing.llm)
    const result = await ok<OutlineResult>('episodes/outline', {
      projectId, script: SCRIPT, provider: 'deepseek', model: 'deepseek-chat',
    })
    expect(result.source).toBe('rules')
    expect(result.episodes).toHaveLength(2)
    expect(result.warnings.some(text => text.includes('分集表模型输出不可用'))).toBe(true)

    const second = fakeLlm({ fail: true })
    const briefOnly = await harness(second.llm)
    await expect(briefOnly.ok('episodes/outline', {
      projectId: briefOnly.projectId, brief: '假女婿被当场拆穿', provider: 'deepseek', model: 'deepseek-chat',
    })).rejects.toThrow(/模型挂了/)
  })

  it('runs the rhythm check with zero model calls', async () => {
    const fake = fakeLlm()
    const { ok, projectId } = await harness(fake.llm)
    const report = await ok<{ findings: unknown[], checkedEpisodes: number }>(
      'episodes/rhythm-check', { projectId },
    )
    expect(report.checkedEpisodes).toBe(0)
    expect(report.findings).toEqual([])
    expect(fake.prompts).toHaveLength(0)
  })
})
