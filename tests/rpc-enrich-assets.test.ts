/**
 * 生成剧本后的资产自动富化（`F-20`）。
 *
 * 用户口径：「生成剧本后同时也自动生成角色、场景、道具……每个镜头分镜里面自动引用这些服化道，
 * 不能没有服化道就不展示引用了。所以这里都是文本处理，你就直接给都处理了。」
 *
 * 所以这个端点必须真做三件事：提取 → 建资源并写提示词 → 按分镜文本补引用，全程不出图。
 * 单类 / 单条失败只进 warnings 不中断，缺剧本或缺模型如实报错而不是静默返回空。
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
import type { ResourceRecord } from '../src/workbench/records.ts'

/** 提取分区 → 模型该返回的候选；按 `buildExtractPrompt` 里的分区口径文案分支。 */
// marker 取当前 CATEGORY_BRIEF 里各分区独有的短语；提示词改口径时这里要跟着改。
const CATEGORY_REPLIES: ReadonlyArray<{ readonly marker: string; readonly items: Array<{ name: string; note: string }> }> = [
  { marker: '会说话或行动的角色', items: [{ name: '林夏', note: '红围巾' }, { name: '老周', note: '修伞匠' }] },
  { marker: '场景与地点', items: [{ name: '天台', note: '雨夜霓虹' }] },
  { marker: '服装与服饰装扮', items: [{ name: '红围巾', note: '羊毛粗织' }] },
  { marker: '道具与器物', items: [{ name: '油纸伞', note: '竹骨' }] },
]

/** 生成提示词（`generatePromptText`）的请求以「主体：」开头。 */
const PROMPT_SUBJECT = /主体：(.+)/

interface FakeLlm {
  readonly llm: { prepareCall: () => Promise<{ config: Record<string, unknown>; stream: (options: unknown) => AsyncGenerator<unknown> }> }
  readonly prompts: string[]
}

/**
 * 文本模型替身：按请求文案分支返回提取 JSON 或一段提示词。
 * @param failOn - 命中该文案时抛错，用来验证「单类失败只进 warnings」。
 */
function fakeLlm(failOn?: string): FakeLlm {
  const prompts: string[] = []
  return {
    prompts,
    llm: {
      prepareCall: async () => ({
        config: {},
        stream: async function* (options: unknown) {
          const messages = (options as { messages?: Array<{ content?: Array<{ text?: string }> }> }).messages ?? []
          const prompt = messages[0]?.content?.[0]?.text ?? ''
          prompts.push(prompt)
          if (failOn !== undefined && prompt.includes(failOn)) throw new Error('模型临时不可用')
          const subject = PROMPT_SUBJECT.exec(prompt)?.[1]
          const reply = subject !== undefined
            ? `${subject.trim()} 的定妆提示词：红围巾、短发、雨衣`
            : JSON.stringify(CATEGORY_REPLIES.find(entry => prompt.includes(entry.marker))?.items ?? [])
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: reply }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
          yield { type: 'finish', reason: 'stop' }
        },
      }),
    },
  }
}

async function harness(options: { llm?: unknown; gatewayProvider?: string; gatewayText?: unknown } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-enrich-'))
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-enrich-out-'))
  await writeFile(join(outputsDir, 'clip.mp4'), 'mp4')
  const store = new WorkbenchStore({ directory: dataDir, now: () => new Date('2026-12-09T00:00:00.000Z') })
  const runner = new WorkflowRunner({
    store,
    newRunId: () => 'run-1',
    generateImage: { async execute() { return { localPath: join(outputsDir, 'shot.png'), bytes: 10 } } },
    generateVideo: { async execute() { return { videoPath: join(outputsDir, 'clip.mp4'), bytes: 20 } } },
  })
  const renders = new RenderRegistry({ render: new RenderService({ outputsDir }), registerAsset: async () => {} })
  const handler = createWorkbenchHandler({
    provider: 'threevideo',
    outputsDir,
    store,
    registry: new GenerationRegistry(),
    runner,
    renders,
    ...options.llm === undefined ? {} : { llm: options.llm as never },
    ...options.gatewayProvider === undefined ? {} : { gatewayProvider: options.gatewayProvider },
    ...options.gatewayText === undefined ? {} : { gatewayText: options.gatewayText as never },
    defaults: () => ({
      mediaMode: 'image',
      imageProvider: 'threevideo',
      imageSize: '1024*1024',
      imageStyle: null,
      videoProvider: 'threevideo',
      videoAspectRatio: '16:9',
      videoDuration: 5,
    }),
  })
  const project = await store.createProject('富化测试')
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

interface EnrichResult {
  readonly resources: ReadonlyArray<{ id: string; name: string; kind: string; prompt: string }>
  readonly prompts: number
  readonly linkedShots: number
  readonly warnings: readonly string[]
}

/** 建一集：剧本两个句子 → 规则拆出 2 个分镜，提示词继承剧本原文里的角色/场景名。 */
async function seedEpisode(store: WorkbenchStore, projectId: string): Promise<string> {
  const episode = await store.createEpisode(projectId, { title: '雨夜' })
  await store.updateEpisode(episode.id, { script: '林夏在天台撑红伞。老周递来油纸伞。' })
  const segment = await store.createSegment(episode.id, { promptText: '天台相遇', durationSec: 6 })
  await store.upsertStoryboard({
    segmentId: segment.id,
    shots: [
      { id: 'shot-1', order: 1, durationSec: 6, imagePrompt: '林夏在天台', videoPrompt: '撑红伞走来', refs: [] },
      { id: 'shot-2', order: 2, durationSec: 6, imagePrompt: '老周递伞', videoPrompt: '油纸伞特写', refs: [] },
    ],
  })
  return episode.id
}

describe('episodes/enrich-assets', () => {
  it('四类实体都建成资源、写好提示词，并按分镜文本补引用', async () => {
    const fake = fakeLlm()
    const { ok, store, project } = await harness({ llm: fake.llm })
    const episodeId = await seedEpisode(store, project.id)

    const result = await ok<EnrichResult>('episodes/enrich-assets', {
      projectId: project.id,
      episodeIds: [episodeId],
      provider: 'deepseek',
      model: 'deepseek-chat',
    })

    expect(result.resources.map(item => `${item.kind}:${item.name}`).sort()).toEqual([
      'costume:红围巾',
      'prop:油纸伞',
      'role:林夏',
      'role:老周',
      'scene:天台',
    ])
    // 五条资源都拿到了提示词文本，没有一条是空壳
    expect(result.prompts).toBe(5)
    expect(result.resources.every(item => item.prompt.includes('定妆提示词'))).toBe(true)
    expect(result.warnings).toEqual([])

    // 提示词写进了资源 note，后续手改提示词与出图都从这儿取
    const stored = await store.listResources(project.id)
    expect(stored).toHaveLength(5)
    expect(stored.find(item => item.name === '林夏')?.note).toContain('定妆提示词')

    // 关键：分镜里真的补上了 refs（用户抱怨的就是「没有服化道就不展示引用」）
    expect(result.linkedShots).toBe(2)
    const episode = await store.getEpisode(episodeId)
    const shots = episode.storyboards[0]!.shots
    const nameOf = (id: string): string => stored.find(item => item.id === id)?.name ?? ''
    // 按文本实事求是地引：镜头 1 文本里有「林夏 / 天台」，服装「红围巾」没写进分镜就不硬塞
    expect(shots[0]!.refs.map(ref => nameOf(ref.id)).sort()).toEqual(['天台', '林夏'])
    expect(shots[1]!.refs.map(ref => nameOf(ref.id)).sort()).toEqual(['油纸伞', '老周'])
  })

  it('网关 provider 富化只发 4 次实体提取、省掉逐实体定妆提示词，用提取 note 兜底', async () => {
    const seen: Array<{ url: string, body: unknown }> = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String((input as { url?: string }).url ?? '')
      const body = init?.body === undefined ? undefined : JSON.parse(String(init.body))
      seen.push({ url, body })
      const prompt = String((body as { messages?: Array<{ content?: string }> })?.messages?.[0]?.content ?? '')
      const reply = JSON.stringify(CATEGORY_REPLIES.find(entry => prompt.includes(entry.marker))?.items ?? [])
      return new Response(JSON.stringify({ choices: [{ message: { content: reply } }] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch
    try {
      const { ok, store, project } = await harness({
        gatewayProvider: 'threevideo',
        gatewayText: async () => ({ baseURL: 'https://www.threevideo.com/v1', apiKey: 'test' }),
      })
      const episodeId = await seedEpisode(store, project.id)
      const result = await ok<EnrichResult>('episodes/enrich-assets', {
        projectId: project.id,
        episodeIds: [episodeId],
        provider: 'threevideo',
        model: 'deepseek-flash',
      })
      // 只发 4 类实体提取，无逐实体定妆提示词（否则会是 4 + 5 = 9 次）
      expect(seen).toHaveLength(4)
      expect(seen.every(item => item.url.includes('/chat/completions'))).toBe(true)
      expect(result.resources).toHaveLength(5)
      expect(result.warnings).toEqual([])
      expect(result.linkedShots).toBe(2)
      // 提示词取第一层提取的 note，不是空壳
      const stored = await store.listResources(project.id)
      expect(stored.find(item => item.name === '林夏')?.note).toBe('红围巾')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('只产文本不出图：资源不挂参考图，也没有任何媒体文件写入', async () => {
    const fake = fakeLlm()
    const { ok, store, project } = await harness({ llm: fake.llm })
    const episodeId = await seedEpisode(store, project.id)
    await ok<EnrichResult>('episodes/enrich-assets', {
      projectId: project.id,
      episodeIds: [episodeId],
      provider: 'deepseek',
      model: 'deepseek-chat',
    })
    const stored: readonly ResourceRecord[] = await store.listResources(project.id)
    expect(stored.every(item => item.assetPath === undefined && item.assetPaths === undefined)).toBe(true)
    // 一次提取 + 每条实体一次提示词，全是文本调用
    expect(fake.prompts.every(prompt => !prompt.includes('生成图片'))).toBe(true)
  })

  it('同名同种资源已存在时跳过，不重复建也不覆盖原 note', async () => {
    const fake = fakeLlm()
    const { ok, store, project } = await harness({ llm: fake.llm })
    const episodeId = await seedEpisode(store, project.id)
    const existing = await store.createResource({ projectId: project.id, kind: 'role', name: '林夏', note: '手写的旧备注' })

    const result = await ok<EnrichResult>('episodes/enrich-assets', {
      projectId: project.id,
      episodeIds: [episodeId],
      provider: 'deepseek',
      model: 'deepseek-chat',
    })
    expect(result.resources.map(item => item.name)).not.toContain('林夏')
    expect(result.resources).toHaveLength(4)
    const stored = await store.listResources(project.id)
    expect(stored.filter(item => item.kind === 'role' && item.name === '林夏')).toHaveLength(1)
    expect(stored.find(item => item.id === existing.id)?.note).toBe('手写的旧备注')
  })

  it('单类提取失败只进 warnings，其余三类照常建资源并补引用', async () => {
    const fake = fakeLlm('会说话或行动的角色')
    const { ok, store, project } = await harness({ llm: fake.llm })
    const episodeId = await seedEpisode(store, project.id)

    const result = await ok<EnrichResult>('episodes/enrich-assets', {
      projectId: project.id,
      episodeIds: [episodeId],
      provider: 'deepseek',
      model: 'deepseek-chat',
    })
    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0]).toContain('角色提取失败')
    expect(result.warnings[0]).toContain('模型临时不可用')
    expect(result.resources.map(item => item.kind).sort()).toEqual(['costume', 'prop', 'scene'])
    expect(result.linkedShots).toBeGreaterThan(0)
  })

  it('已有引用的镜头不重复追加', async () => {
    const fake = fakeLlm()
    const { ok, store, project } = await harness({ llm: fake.llm })
    const episodeId = await seedEpisode(store, project.id)
    await ok<EnrichResult>('episodes/enrich-assets', {
      projectId: project.id,
      episodeIds: [episodeId],
      provider: 'deepseek',
      model: 'deepseek-chat',
    })
    const first = await store.getEpisode(episodeId)
    const refCount = first.storyboards[0]!.shots[0]!.refs.length

    const again = await ok<EnrichResult>('episodes/enrich-assets', {
      projectId: project.id,
      episodeIds: [episodeId],
      provider: 'deepseek',
      model: 'deepseek-chat',
    })
    // 幂等：资源不重复建，引用不重复加
    expect(again.resources).toEqual([])
    expect(again.linkedShots).toBe(0)
    const second = await store.getEpisode(episodeId)
    expect(second.storyboards[0]!.shots[0]!.refs).toHaveLength(refCount)
  })

  it('只跑指定分区；未知分区如实报错', async () => {
    const fake = fakeLlm()
    const { ok, call, store, project } = await harness({ llm: fake.llm })
    const episodeId = await seedEpisode(store, project.id)

    const result = await ok<EnrichResult>('episodes/enrich-assets', {
      projectId: project.id,
      episodeIds: [episodeId],
      provider: 'deepseek',
      model: 'deepseek-chat',
      categories: ['role'],
    })
    expect(result.resources.map(item => item.name).sort()).toEqual(['林夏', '老周'])

    const refused = await call('episodes/enrich-assets', {
      projectId: project.id,
      episodeIds: [episodeId],
      provider: 'deepseek',
      model: 'deepseek-chat',
      categories: ['voice'],
    })
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error.message).toContain('role / scene / costume / prop')
  })

  it('并发富化同一集不应建出同名重复资源', async () => {
    const fake = fakeLlm()
    const { ok, store, project } = await harness({ llm: fake.llm })
    const episodeId = await seedEpisode(store, project.id)
    const payload = { projectId: project.id, episodeIds: [episodeId], provider: 'deepseek', model: 'deepseek-chat' }
    // 两个调用同时发起，模拟双标签页/重复点击
    const [a, b] = await Promise.all([
      ok<EnrichResult>('episodes/enrich-assets', payload),
      ok<EnrichResult>('episodes/enrich-assets', payload),
    ])
    const resources = await store.listResources(project.id)
    const names = resources.map(r => `${r.kind}:${r.name}`)
    const dupes = names.filter((n, i) => names.indexOf(n) !== i)
    console.log('并发后资源数:', resources.length, '| 重复:', dupes.join(',') || '无',
      '| 两次新建:', a.resources.length, '+', b.resources.length)
    expect(dupes).toEqual([])
  })

  it('没选模型时不猜模型，如实报错', async () => {
    const fake = fakeLlm()
    const { call, store, project } = await harness({ llm: fake.llm })
    const episodeId = await seedEpisode(store, project.id)
    const refused = await call('episodes/enrich-assets', { projectId: project.id, episodeIds: [episodeId] })
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error.message).toContain('请选择文本模型')
  })

  it('没有剧本时如实报错，不静默返回空结果', async () => {
    const fake = fakeLlm()
    const { call, store, project } = await harness({ llm: fake.llm })
    const episode = await store.createEpisode(project.id)
    const refused = await call('episodes/enrich-assets', {
      projectId: project.id,
      episodeIds: [episode.id],
      provider: 'deepseek',
      model: 'deepseek-chat',
    })
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error.message).toContain('还没有剧本')
  })

  it('剧本正文为空但分段有提示词时，用分段拼接兜底', async () => {
    const fake = fakeLlm()
    const { ok, store, project } = await harness({ llm: fake.llm })
    const episode = await store.createEpisode(project.id)
    // 只写了分段没写整段剧本：这是常见状态，不该被判成「没有剧本」
    const segment = await store.createSegment(episode.id, { promptText: '林夏在天台撑伞', durationSec: 3 })
    await store.upsertStoryboard({
      segmentId: segment.id,
      shots: [{ id: 'shot-1', order: 1, durationSec: 3, imagePrompt: '林夏在天台', videoPrompt: '撑伞', refs: [] }],
    })
    const result = await ok<EnrichResult>('episodes/enrich-assets', {
      projectId: project.id,
      episodeIds: [episode.id],
      provider: 'deepseek',
      model: 'deepseek-chat',
    })
    expect(result.resources.length).toBeGreaterThan(0)
  })

  it('集 id 为空时拒绝，避免把整个项目的分镜全改一遍', async () => {
    const fake = fakeLlm()
    const { call, project } = await harness({ llm: fake.llm })
    const refused = await call('episodes/enrich-assets', {
      projectId: project.id,
      episodeIds: [],
      provider: 'deepseek',
      model: 'deepseek-chat',
    })
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error.message).toContain('先选一集')
  })
})
