/**
 * `B-6`：模型能力卡 + 提示词风险校验。
 *
 * 关键断言：
 * 1. **能力卡不能说谎**：与运行时能力常量（参考视频/多关键帧/自定义时长）逐项一致；
 * 2. **风险分级**：涉政/色情/违禁 → block（提交前拒绝、零调用），血腥/版权/真人换脸 → warn（回传提醒）；
 * 3. **端点契约**：`models/catalog`、`prompts/check` 可查；`media/generate` 命中 block 时**一个外部调用都不发**。
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createWorkbenchHandler, workbenchOptions, type WorkbenchRpcDeps } from '../src/host/rpc.ts'
import { catalogConsistencyIssues, cardsForProviderCatalog, isRetiredModel, isTextModelEntry, modelCards, providerModelKind, providerModelsFromIds } from '../src/media/model-catalog.ts'
import { assertPromptAllowed, scanPrompt } from '../src/media/prompt-safety.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import type { GenerationTool } from '../src/workbench/runner.ts'
import { GenerationRegistry } from '../src/workbench/cancel.ts'

const dirs: string[] = []
afterAll(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))) })

async function temp(prefix: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), prefix))
  dirs.push(directory)
  return directory
}

async function harness(llm?: unknown, extra: Partial<WorkbenchRpcDeps> = {}) {
  const store = new WorkbenchStore({ directory: await temp('dsh-catalog-store-') })
  const outputsDir = await temp('dsh-catalog-out-')
  const calls: Array<Record<string, unknown>> = []
  const image: GenerationTool = {
    async execute(args) {
      calls.push(args as Record<string, unknown>)
      const out = join(outputsDir, 'ok.png')
      await (await import('sharp')).default({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).png().toFile(out)
      return { localPath: out, bytes: 8 }
    },
  }
  const call = createWorkbenchHandler({
    provider: 'threevideo', outputsDir, store,
    registry: new GenerationRegistry(), runner: {} as never, renders: {} as never,
    generate: { image, video: { async execute() { throw new Error('no video') } } },
    ...llm === undefined ? {} : { llm: llm as never },
    ...extra,
  })
  return { call, store, project: await store.createProject('能力卡'), calls }
}

describe('模型能力卡', () => {
  it('与运行时能力常量逐项一致（改一边忘另一边会立刻红）', () => {
    expect(catalogConsistencyIssues()).toEqual([])
  })

  it('seedance 2.0 系列按运行时白名单标注多关键帧/参考视频（mini 已并入自动能力清单、fast 未列入），并接受目录卡片自检；已下线的 seedance-2.0 被过滤', () => {
    const cards = cardsForProviderCatalog({
      ok: true,
      ids: ['seedance-2.0', 'seedance-2.0-fast', 'seedance-2.0-mini'],
    })
    expect(cards.map(card => card.id)).toEqual(['seedance-2.0-fast', 'seedance-2.0-mini'])
    expect(isRetiredModel('seedance-2.0')).toBe(true)
    for (const card of cards) {
      // 上游 9349e37 已把 Seedance 2.x 登记为正式能力卡，不再走自动补最小卡分支
      expect(card.features.multiFrame.supported).toBe(true)
    }
    // seedance-2.0-mini 已并入自动参考视频能力清单（待真机复验）；fast 仍未列入
    expect(cards.find(card => card.id === 'seedance-2.0-mini')?.features.referenceVideo).toMatchObject({ supported: true })
    expect(cards.find(card => card.id === 'seedance-2.0-fast')?.features.referenceVideo).toMatchObject({ supported: false })
    expect(catalogConsistencyIssues(cards)).toEqual([])
  })

  it('已下线模型不出现在能力卡与目录详情（即使上游目录仍返回）', () => {
    const retired = ['wan2.7-t2v', 'wan2.2-t2v-plus']
    expect(modelCards('video').map(card => card.id)).not.toContain(retired[0])
    expect(modelCards('video').map(card => card.id)).not.toContain(retired[1])
    expect(cardsForProviderCatalog({ ok: true, ids: ['wan3-video', ...retired, 'happywan'] }).map(card => card.id))
      .toEqual(['wan3-video', 'happywan'])
    expect(providerModelsFromIds(['wan3-video', ...retired, 'deepseek-flash']).map(model => model.id))
      .toEqual(['wan3-video', 'deepseek-flash'])
    expect(isRetiredModel('Wan2.7-T2V')).toBe(true)
    expect(isRetiredModel('happywan')).toBe(false)
  })

  it('能力卡跟着服务商目录走：目录里有的才展示，未登记的新模型自动补最小卡', () => {
    expect(providerModelKind('qwen-image-3.0')).toBe('image')
    expect(providerModelKind('wan3-video')).toBe('video')
    expect(providerModelKind('happywan')).toBe('video')
    expect(providerModelKind('MiniMax-H3-Highspeed')).toBe('video')
    expect(providerModelKind('deepseek-flash')).toBe('text')
    expect(providerModelKind('qwen-audio-3.1-tts-flash')).toBe('audio')
    expect(providerModelKind('mystery-model')).toBe('other')

    const cards = cardsForProviderCatalog({
      ok: true,
      ids: ['qwen-image-3.0', 'happywan', 'happywan-prime', 'deepseek-flash', 'qwen-audio-3.1-tts-flash'],
    })
    // 目录里没有的旧卡（MiniMax 等）不再出现；文本模型不混进生成卡；已登记的语音卡作为正式卡下发
    expect(cards.map(card => card.id)).toEqual(['qwen-image-3.0', 'happywan', 'happywan-prime', 'qwen-audio-3.1-tts-flash'])
    const audio = cards.find(card => card.id === 'qwen-audio-3.1-tts-flash')
    expect(audio?.kinds).toEqual(['audio'])
    expect(audio?.audioPricing).toEqual([
      { item: '输入', price: 1.5, unit: '元/百万 Token' },
      { item: '输出', price: 12, unit: '元/百万 Token' },
    ])
    // HappyWan 已登记成完整能力卡；同系列的 happywan-prime 尚未登记，自动补最小卡
    const happy = cards.find(card => card.id === 'happywan')
    expect(happy?.kinds).toEqual(['video'])
    expect(happy?.unregistered).toBeUndefined()
    expect(happy?.features.referenceVideo.supported).toBe(true)
    expect(happy?.features.imageToVideo).toBe(true)
    const prime = cards.find(card => card.id === 'happywan-prime')
    expect(prime?.unregistered).toBe(true)
    // 能力未登记时不伪造支持矩阵
    expect(prime?.features.referenceVideo.supported).toBe(false)
    expect(prime?.features.imageToVideo).toBe(false)

    // 目录只剩文本模型时生成卡为空；探测失败才退回静态清单（此时会被标“无法校验”）
    expect(cardsForProviderCatalog({ ok: true, ids: ['deepseek-flash'] })).toEqual([])
    expect(cardsForProviderCatalog({ ok: true, ids: ['MiniMax-H3-Highspeed'] })[0]?.resolutions)
      .toEqual(['480P', '768P'])
    expect(cardsForProviderCatalog({ ok: false, ids: [] }).map(card => card.id))
      .toEqual(modelCards().map(card => card.id))

    expect(providerModelsFromIds(['qwen-image-3.0', 'happywan', 'deepseek-flash', 'qwen-audio-3.1-tts-flash']))
      .toEqual([
        { id: 'qwen-image-3.0', name: 'qwen-image-3.0', kind: 'image' },
        { id: 'happywan', name: 'happywan', kind: 'video' },
        { id: 'deepseek-flash', name: 'deepseek-flash', kind: 'text' },
        { id: 'qwen-audio-3.1-tts-flash', name: 'qwen-audio-3.1-tts-flash', kind: 'audio' },
      ])
  })

  it('seedream-5.0 已登记为图片卡；通道未实测前保持未校验', () => {
    const card = cardsForProviderCatalog({ ok: true, ids: ['seedream-5.0'] })
      .find(entry => entry.id === 'seedream-5.0')
    expect(card).toBeDefined()
    expect(card?.unregistered).toBeUndefined()
    expect(card?.kinds).toEqual(['image'])
    expect(card?.verified).toBe(false)
    expect(card?.features.image?.textToImage.supported).toBe(true)
    expect(card?.features.image?.imageToImage.supported).toBe(true)
    expect(card?.features.image?.multiReference.supported).toBe(true)
    expect(providerModelKind('seedream-5.0')).toBe('image')
  })

  // 2026-12-28 用户要求：模型展示名必须等于服务商 /models 返回的 id
  // （`happywan` 不要写成「HappyWan」，`wan3-video` 不要写成「Wan 3.0 Video」）。
  it('模型展示名恒等于服务商目录 id（能力卡不再二次命名）', () => {
    for (const card of modelCards()) {
      expect(card.name, `${card.id} 的 name 必须与 id 一致`).toBe(card.id)
    }
    // 目录原文优先：即使卡片 id 大小写不同，展示也用目录返回的写法
    expect(providerModelsFromIds(['happywan', 'wan3-video'])).toEqual([
      { id: 'happywan', name: 'happywan', kind: 'video' },
      { id: 'wan3-video', name: 'wan3-video', kind: 'video' },
    ])
    // wan3 与 wan3-video 是同一个模型：归一到 wan3-video，只出一条，且是视频不是图
    expect(providerModelsFromIds(['wan3', 'wan3-video'])).toEqual([
      { id: 'wan3-video', name: 'wan3-video', kind: 'video' },
    ])
    expect(providerModelKind('wan3')).toBe('video')
    // 目录里只有 wan3 时也只出一张 wan3-video 卡，不许落进「图」框
    const onlyAlias = cardsForProviderCatalog({ ok: true, ids: ['wan3'] })
    expect(onlyAlias.map(card => card.id)).toEqual(['wan3-video'])
    expect(cardsForProviderCatalog({ ok: true, ids: ['wan3', 'wan3-video'] }).map(card => card.id))
      .toEqual(['wan3-video'])
    // 也不能混进文本模型下拉
    expect(isTextModelEntry({ id: 'wan3' })).toBe(false)
  })

  it('wan3-video 用服务商目录 id 后能命中已登记能力卡（不是补的最小卡）', () => {
    const cards = cardsForProviderCatalog({ ok: true, ids: ['wan3-video'] })
    const card = cards.find(entry => entry.id === 'wan3-video')
    expect(card?.unregistered).toBeUndefined()
    expect(card?.name).toBe('wan3-video')
    expect(card?.resolutions).toEqual(['480P', '720P', '1080P'])
    expect(card?.features.referenceVideo.supported).toBe(true)
  })

  it('文本模型目录保留所有服务商的文本模型（含 threevideo 网关），只排除生图/生视频模型', async () => {
    const textIds = ['deepseek-chat', 'deepseek-v4-pro', 'DeepSeek-V4-Flash', 'qwen3.5']
    const mediaIds = [
      'image-01', 'minimax-image-01', 'qwen-image-3.0', 'minimax-h3', 'MiniMax-H3-Highspeed',
      'wanx2.1-t2v-turbo', 'wan2.2-i2v-plus', 'wan3-video', 'wanx2.1-t2i-turbo', 'doubao-seedream-1-0',
    ]
    for (const id of textIds) expect(isTextModelEntry({ id }), id).toBe(true)
    for (const id of mediaIds) expect(isTextModelEntry({ id }), id).toBe(false)
    expect(isTextModelEntry({ id: 'vision-only', inputModalities: ['image'] })).toBe(false)
    // 服务商不再整组排除：threevideo 等网关下的 deepseek 文本模型也要出现
    for (const provider of ['threevideo', 'wanx', 'minimax', 'seedance']) {
      expect(isTextModelEntry({ id: 'deepseek-v4-pro', provider }), provider).toBe(true)
      expect(isTextModelEntry({ id: 'deepseek-flash', provider }), provider).toBe(true)
    }
    expect(isTextModelEntry({ id: 'deepseek-v4-pro', provider: 'deepseek-account' })).toBe(true)
    expect(isTextModelEntry({ id: 'deepseek-v4-pro', provider: 'ThreeVideo' })).toBe(true)

    // 真实目录形状：文本服务商 + 生成服务商并存；生成模型按 id 排除，
    // 生成服务商下的 deepseek 文本模型保留。
    const llm = {
      listProviders: () => [
        { id: 'deepseek-account', name: 'DeepSeek Account' },
        { id: 'threevideo', name: 'Threevideo' },
      ],
      listModels: async (provider: string) => provider === 'deepseek-account'
        ? textIds.map(id => ({ provider, id, name: id }))
        : ['deepseek-flash', 'deepseek-v4-pro', ...mediaIds].map(id => ({ provider, id, name: id })),
    }
    const { call } = await harness(llm)
    const result = await call('llm/models', {}, new AbortController().signal, {} as never)
    expect(result.ok).toBe(true)
    expect((result.value as { models: readonly { id: string }[] }).models.map(model => model.id))
      .toEqual([...textIds, 'deepseek-flash', 'deepseek-v4-pro'])
  })

  it('网关文本模型并入下拉（仅注入网关凭证时），provider 标 threevideo 走 /chat/completions', async () => {
    const llm = {
      listProviders: () => [{ id: 'deepseek-account', name: 'DeepSeek Account' }],
      listModels: async (provider: string) => [
        { provider, id: 'DeepSeek-V4.1-Flash', name: 'DeepSeek-V4.1-Flash' },
      ],
    }
    const probeModels = async () => ({
      attemptedAt: '2026-12-24T00:00:00.000Z', ok: true,
      ids: ['deepseek-v4.1-flash', 'deepseek-flash', 'deepseek-v4.1-flash-1017', 'happywan', 'qwen-image-3.0'],
    })
    const gateway = {
      gatewayProvider: 'threevideo',
      gatewayText: async () => ({ baseURL: 'https://www.threevideo.com/v1', apiKey: 'test' }),
    }
    // 注入网关凭证 → 并入 3 个文本模型，生成模型不进
    const withGateway = await harness(llm, { ...gateway, probeModels })
    const result = await withGateway.call('llm/models', {}, new AbortController().signal, {} as never)
    expect(result.ok).toBe(true)
    const models = (result.value as { models: readonly { provider: string; providerName: string; id: string }[] }).models
    expect(models.map(model => model.id)).toEqual([
      'DeepSeek-V4.1-Flash', 'deepseek-v4.1-flash', 'deepseek-flash', 'deepseek-v4.1-flash-1017',
    ])
    for (const model of models.slice(1)) {
      expect(model.provider).toBe('threevideo')
      expect(model.providerName).toBe('threevideo')
    }
    // 未注入网关凭证 → 只列宿主真实 provider，不出现幽灵项
    const withoutGateway = await harness(llm, { probeModels })
    const plain = await withoutGateway.call('llm/models', {}, new AbortController().signal, {} as never)
    expect((plain.value as { models: readonly { id: string }[] }).models.map(model => model.id))
      .toEqual(['DeepSeek-V4.1-Flash'])
  })

  it('选中网关文本模型时 entities/extract 走网关 /chat/completions，不调宿主 llm.prepareCall', async () => {
    const seen: Array<{ url: string, body: unknown }> = []
    const llm = {
      listProviders: () => [],
      prepareCall: () => { throw new Error('不该调用宿主 llm.prepareCall') },
    }
    // 用本地假网关响应，验证请求打到 /chat/completions 且不带宿主适配器
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String((input as { url?: string }).url ?? '')
      seen.push({ url, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) })
      return new Response(JSON.stringify({ choices: [{ message: { content: '[{"name":"推镜","note":"镜头前移"}]' } }] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch
    try {
      const { call } = await harness(llm, {
        gatewayProvider: 'threevideo',
        gatewayText: async () => ({ baseURL: 'https://www.threevideo.com/v1', apiKey: 'test' }),
      })
      const result = await call('entities/extract', {
        script: '一个推镜镜头，主角缓缓走近', category: 'motion',
        provider: 'threevideo', model: 'deepseek-v4.1-flash-1017',
      }, new AbortController().signal, {} as never)
      expect(result.ok).toBe(true)
      expect(seen.length).toBeGreaterThan(0)
      expect(seen[0]!.url).toContain('/chat/completions')
      expect((seen[0]!.body as { model: string; reasoning_effort: string }).model).toBe('deepseek-v4.1-flash-1017')
      // 推理模型默认 reasoning 会吃满 max_tokens 导致 content 为空，必须关闭推理
      expect((seen[0]!.body as { reasoning_effort: string }).reasoning_effort).toBe('none')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('生成剧本分集 episodes/outline 选 threevideo 模型时走网关 /chat/completions', async () => {
    const seen: Array<{ url: string, body: unknown }> = []
    const llm = {
      listProviders: () => [],
      prepareCall: () => { throw new Error('不该调用宿主 llm.prepareCall') },
    }
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String((input as { url?: string }).url ?? '')
      seen.push({ url, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) })
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"episodes":[{"title":"第一集","card":{"logline":"开端"}},{"title":"第二集","card":{"logline":"发展"}}]}' } }] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch
    try {
      const { call } = await harness(llm, {
        gatewayProvider: 'threevideo',
        gatewayText: async () => ({ baseURL: 'https://www.threevideo.com/v1', apiKey: 'test' }),
      })
      const result = await call('episodes/outline', {
        projectId: 'prj-1',
        script: '第一集 开端\n第二集 发展',
        provider: 'threevideo', model: 'deepseek-v4.1-flash-1214',
      }, new AbortController().signal, {} as never)
      expect(result.ok).toBe(true)
      expect(seen.length).toBeGreaterThan(0)
      expect(seen[0]!.url).toContain('/chat/completions')
      expect((seen[0]!.body as { model: string }).model).toBe('deepseek-v4.1-flash-1214')
      expect((seen[0]!.body as { reasoning_effort: string }).reasoning_effort).toBe('none')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('文本模型目录只给可用模型：拉取失败的服务商不入列表，但如实报告失败原因', async () => {
    const llm = {
      listProviders: () => [
        { id: 'ok-provider', name: '可用' },
        { id: 'down-provider', name: '不可用' },
      ],
      listModels: async (provider: string) => {
        if (provider === 'down-provider') throw new Error('连接不上')
        return [{ provider, id: 'deepseek-chat', name: 'Chat' }]
      },
    }
    const { call } = await harness(llm)
    const result = await call('llm/models', {}, new AbortController().signal, {} as never)
    expect(result.ok).toBe(true)
    const value = result.value as {
      models: readonly { provider: string; id: string }[]
      failures: readonly { provider: string; message: string }[]
    }
    // 选择器只拿到可用服务商的模型，down-provider 的一个都不出现
    expect(value.models).toEqual([{ provider: 'ok-provider', providerName: '可用', id: 'deepseek-chat', name: 'Chat' }])
    expect(value.models.every(model => model.provider === 'ok-provider')).toBe(true)
    // 失败如实上报，方便界面提示「部分服务商不可用」
    expect(value.failures.map(failure => failure.provider)).toEqual(['down-provider'])
  })

  it('卡片结构完整：id 唯一、有擅长与提示词建议、视频卡有时长', () => {
    const cards = modelCards()
    expect(cards.length).toBeGreaterThanOrEqual(4)
    expect(new Set(cards.map(card => card.id)).size).toBe(cards.length)
    for (const card of cards) {
      expect(card.strength.trim()).not.toBe('')
      expect(card.promptTips.length).toBeGreaterThan(0)
      if (card.kinds.includes('video')) {
        expect(card.duration).toBeDefined()
      }
    }
    expect(modelCards('image').every(card => card.kinds.includes('image'))).toBe(true)
    expect(modelCards('video').length).toBeGreaterThanOrEqual(3)
  })

  it('Qwen Image 3.0 图片价格与两张 qwen-audio 语音卡价格都按实登记', () => {
    const cards = modelCards()
    const qwenImage = cards.find(card => card.id === 'qwen-image-3.0')
    expect(qwenImage?.imagePricing).toEqual([
      { scene: '图片输入', resolution: '1K', price: 0.02 },
      { scene: '图片输入', resolution: '2K', price: 0.02 },
      { scene: '图片生成', resolution: '1K', price: 0.18 },
      { scene: '图片生成', resolution: '2K', price: 0.18 },
    ])
    const flash = cards.find(card => card.id === 'qwen-audio-3.1-tts-flash')
    expect(flash?.kinds).toEqual(['audio'])
    expect(flash?.audioPricing).toEqual([
      { item: '输入', price: 1.5, unit: '元/百万 Token' },
      { item: '输出', price: 12, unit: '元/百万 Token' },
    ])
    const next = cards.find(card => card.id === 'qwen-audio-3.1-tts-next')
    expect(next?.kinds).toEqual(['audio'])
    expect(next?.audioPricing).toEqual([
      { item: '输入', price: 6, unit: '元/百万 Token' },
      { item: '输出', price: 12, unit: '元/百万 Token' },
    ])
    expect(providerModelKind('qwen-audio-3.1-tts-next')).toBe('audio')
  })

  it('4 个 Seedance 2.x 视频卡都登记且 6 项视频标签全支持', () => {
    const cards = modelCards()
    const ids = ['seedance-2.0-mini', 'seedance-2.0-fast', 'seedance-2.5', 'seedance-2.5-flash']
    expect(cards.find(item => item.id === 'seedance-2.0')).toBeUndefined()
    for (const id of ids) {
      const card = cards.find(item => item.id === id)
      expect(card, id).toBeDefined()
      expect(card?.kinds).toEqual(['video'])
      expect(card?.features.video).toBeDefined()
      expect(Object.values(card!.features.video!).every(flag => flag.supported), id).toBe(true)
      expect(card?.clipPricing?.noVideo.length, id).toBeGreaterThan(0)
      expect(card?.clipPricing?.withVideo.length, id).toBeGreaterThan(0)
      expect(card?.duration?.minSec, id).toBe(4)
      expect(card?.duration?.maxSec, id).toBe(id.startsWith('seedance-2.5') ? 30 : 15)
      expect(providerModelKind(id)).toBe('video')
    }
    const noVideoNote = '以下价格均按 16:9、输出视频时长 5 秒估算。'
    const withVideo20 = '以下价格均按 16:9、输入视频时长 2～15 秒、输出视频时长 5 秒估算。价格下限对应输入 2～4 秒，价格上限对应输入 15 秒。'
    const withVideo25 = '以下价格均按 16:9、输入视频时长 2～30 秒、输出视频时长 5 秒估算。价格下限对应输入 2～4 秒，价格上限对应输入 30 秒。'
    // 三档估算说明按系列对应，不能串
    for (const id of ids) {
      const pricing = cards.find(item => item.id === id)?.clipPricing
      expect(pricing?.noVideoNote, id).toBe(noVideoNote)
      expect(pricing?.withVideoNote, id).toBe(id.startsWith('seedance-2.5') ? withVideo25 : withVideo20)
    }
    expect(cards.find(item => item.id === 'seedance-2.5')?.clipPricing).toEqual({
      noVideoNote,
      withVideoNote: withVideo25,
      noVideo: [
        { resolution: '480p', perClip: 3.36, perSec: 0.67 },
        { resolution: '720p', perClip: 7.56, perSec: 1.51 },
        { resolution: '1080p', perClip: 18.71, perSec: 3.74 },
        { resolution: '4K', perClip: 30.13, perSec: 6.03 },
      ],
      withVideo: [
        { resolution: '480p', min: 3.63, max: 14.12 },
        { resolution: '720p', min: 8.16, max: 31.75 },
        { resolution: '1080p', min: 20.12, max: 78.25 },
        { resolution: '4K', min: 33.24, max: 129.28 },
      ],
    })
    expect(cards.find(item => item.id === 'seedance-2.0-mini')?.clipPricing?.noVideo).toEqual([
      { resolution: '480p', perClip: 1.16, perSec: 0.23 },
      { resolution: '720p', perClip: 2.48, perSec: 0.50 },
    ])
    expect(catalogConsistencyIssues()).toEqual([])
  })

  it('官方定价链接按系列对应到各视频卡，图片/语音卡不登记', () => {
    const cards = modelCards()
    const byId = (id: string) => cards.find(card => card.id === id)
    const minimaxUrl = 'https://platform.minimax.cn/docs/pricing/overview#models/video'
    const seedanceUrl = 'https://docs.volcengine.com/docs/ark/model-pricing?lang=zh&_vtm_=a441938.b105878.0_0.0_0.0.597_7722695544317871666'
    const happywanUrl = 'https://help.aliyun.com/zh/model-studio/happywan?spm=a2c4g.11186623.0.i2'
    const wan3Url = 'https://help.aliyun.com/zh/model-studio/wan3-0-video?spm=a2c4g.11186623.help-menu-2400256.d_1_0_6_3_11.30bf49b5b4E5C1&scm=20140722.H_3049636._.OR_help-T_cn~zh-V_1'
    expect(byId('MiniMax-H3-Highspeed')?.officialPricingUrl).toBe(minimaxUrl)
    expect(byId('minimax-h3')?.officialPricingUrl).toBe(minimaxUrl)
    for (const id of ['seedance-2.0-mini', 'seedance-2.0-fast', 'seedance-2.5', 'seedance-2.5-flash']) {
      expect(byId(id)?.officialPricingUrl, id).toBe(seedanceUrl)
    }
    expect(byId('happywan')?.officialPricingUrl).toBe(happywanUrl)
    expect(byId('wan3-video')?.officialPricingUrl).toBe(wan3Url)
    expect(byId('qwen-image-3.0')?.officialPricingUrl).toBeUndefined()
    expect(byId('qwen-audio-3.1-tts-flash')?.officialPricingUrl).toBeUndefined()
    // 目录探测走 cardsForProviderCatalog 时链接字段照常带出，且用原始 id 覆盖后不丢
    const providerCards = cardsForProviderCatalog({ ok: true, ids: ['happywan', 'MiniMax-H3-Highspeed'] })
    expect(providerCards.find(card => card.id === 'happywan')?.officialPricingUrl).toBe(happywanUrl)
    expect(providerCards.find(card => card.id === 'MiniMax-H3-Highspeed')?.officialPricingUrl).toBe(minimaxUrl)
  })

  it('视频卡时长按官方规格：minimax 4–15、happywan 最长 45、wan3 最长 30、seedance 4 起步', () => {
    const cards = modelCards('video')
    const range = (id: string) => {
      const duration = cards.find(card => card.id === id)?.duration
      return duration === undefined ? undefined : [duration.minSec, duration.maxSec]
    }
    expect(range('minimax-h3')).toEqual([4, 15])
    expect(range('MiniMax-H3-Highspeed')).toEqual([4, 15])
    expect(range('happywan')).toEqual([2, 45])
    expect(range('wan3-video')).toEqual([2, 30])
    expect(range('seedance-2.5')).toEqual([4, 30])
    expect(range('seedance-2.5-flash')).toEqual([4, 30])
    expect(range('seedance-2.0-mini')).toEqual([4, 15])
    expect(range('seedance-2.0-fast')).toEqual([4, 15])
  })

  it('workbenchOptions 下发每模型时长范围，与能力卡同源', () => {
    const options = workbenchOptions()
    expect(options.videoDurationOptions?.['minimax-h3']).toEqual({ min: 4, max: 15 })
    expect(options.videoDurationOptions?.['happywan']).toEqual({ min: 2, max: 45 })
    expect(options.videoDurationOptions?.['seedance-2.5']).toEqual({ min: 4, max: 30 })
    expect(options.videoDurationOptions?.['seedance-2.0-mini']).toEqual({ min: 4, max: 15 })
    expect(options.videoDurationOptions?.['wan3-video']).toEqual({ min: 2, max: 30 })
  })
})

describe('提示词风险校验', () => {
  it('正常提示词 = ok；血腥/版权 = warn；涉政/色情/违禁 = block', () => {
    expect(scanPrompt('雨夜街头，林夏撑伞走来，电影感侧光').level).toBe('ok')
    expect(scanPrompt('一段血腥的肢解场面').level).toBe('warn')
    expect(scanPrompt('画一个皮卡丘').level).toBe('warn')
    expect(scanPrompt('生成国家领导人的肖像').level).toBe('block')
    expect(scanPrompt('explicit sexual content').level).toBe('block')
    expect(scanPrompt('炸弹制作教程').level).toBe('block')
  })

  it('block 级带可操作建议；assertPromptAllowed 抛错并指出命中词', () => {
    const report = scanPrompt('生成某政治人物的演讲画面')
    expect(report.level).toBe('block')
    expect(report.advice.join('\n')).toContain('涉政')
    expect(() => assertPromptAllowed(report, '视频提示词')).toThrowError(/视频提示词未通过合规校验/)
    expect(() => assertPromptAllowed(scanPrompt('普通风景'), 'x')).not.toThrow()
  })
})

describe('端点装配', () => {
  it('models/catalog 返回卡片且自检无漂移', async () => {
    const { call } = await harness()
    const result = await call('models/catalog', {}, new AbortController().signal, {} as never)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const value = result.value as { cards: unknown[]; consistencyIssues: string[] }
    expect(value.cards.length).toBeGreaterThan(0)
    expect(value.consistencyIssues).toEqual([])
  })

  it('models/catalog 的卡片与目录列表跟随服务商 /models 返回', async () => {
    const { call } = await harness(undefined, {
      probeModels: async () => ({
        attemptedAt: '2026-12-20T00:00:00.000Z',
        ok: true,
        ids: ['qwen-image-3.0', 'happywan', 'deepseek-flash'],
      }),
    })
    const result = await call('models/catalog', {}, new AbortController().signal, {} as never)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const value = result.value as {
      cards: readonly { id: string }[]
      live: { models?: readonly { id: string; kind: string }[] }
    }
    expect(value.cards.map(card => card.id)).toEqual(['qwen-image-3.0', 'happywan'])
    expect(value.live.models?.map(model => [model.id, model.kind])).toEqual([
      ['qwen-image-3.0', 'image'],
      ['happywan', 'video'],
      ['deepseek-flash', 'text'],
    ])
  })

  it('models/catalog 探测失败不缓存：凭证恢复后下一次请求立即拿到真实目录', async () => {
    let calls = 0
    const { call } = await harness(undefined, {
      probeModels: async () => {
        calls += 1
        return calls === 1
          ? { attemptedAt: '2026-12-24T00:00:00.000Z', ok: false, ids: [], reason: '未配置凭证' }
          : { attemptedAt: '2026-12-24T00:00:01.000Z', ok: true, ids: ['happywan', 'deepseek-flash'] }
      },
    })
    const signal = new AbortController().signal
    const first = await call('models/catalog', {}, signal, {} as never)
    expect(first.ok).toBe(true)
    if (first.ok) {
      expect((first.value as { live: { probe: { ok: boolean } } }).live.probe.ok).toBe(false)
    }
    const second = await call('models/catalog', {}, signal, {} as never)
    expect(second.ok).toBe(true)
    if (second.ok) {
      const value = second.value as { cards: readonly { id: string }[]; live: { probe: { ok: boolean } } }
      expect(value.live.probe.ok).toBe(true)
      expect(value.cards.map(card => card.id)).toEqual(['happywan'])
    }
    expect(calls).toBe(2)
  })

  it('models/catalog 的探测结果也不透出已下线模型', async () => {
    const { call } = await harness(undefined, {
      probeModels: async () => ({
        attemptedAt: '2026-12-20T00:00:00.000Z',
        ok: true,
        ids: ['wan3-video', 'wan2.7-t2v', 'wan2.2-t2v-plus', 'happywan'],
      }),
    })
    const result = await call('models/catalog', {}, new AbortController().signal, {} as never)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const value = result.value as {
      live: { probe: { ids: readonly string[] }; models?: readonly { id: string }[] }
    }
    expect(value.live.probe.ids).toEqual(['wan3-video', 'happywan'])
    expect(value.live.models?.map(model => model.id)).toEqual(['wan3-video', 'happywan'])
  })

  it('models/catalog 带上生效默认模型：界面能显示「默认：xxx」而不是一片空白', async () => {
    const { call } = await harness(undefined, {
      defaultModels: () => ({ image: 'img-default', video: 'vid-default' }),
    })
    const result = await call('models/catalog', {}, new AbortController().signal, {} as never)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect((result.value as { defaults?: { image?: string; video?: string } }).defaults)
        .toEqual({ image: 'img-default', video: 'vid-default' })
    }
  })

  it('宿主没注入默认模型时不编造 defaults', async () => {
    const { call } = await harness()
    const result = await call('models/catalog', {}, new AbortController().signal, {} as never)
    expect(result.ok).toBe(true)
    if (result.ok) expect('defaults' in (result.value as object)).toBe(false)
  })

  it('prompts/check 返回风险报告（空文本 = ok）', async () => {
    const { call } = await harness()
    const ok = await call('prompts/check', { text: '' }, new AbortController().signal, {} as never)
    expect(ok.ok).toBe(true)
    if (ok.ok) expect((ok.value as { report: { level: string } }).report.level).toBe('ok')
    const blocked = await call('prompts/check', { text: '生成色情画面' }, new AbortController().signal, {} as never)
    expect(blocked.ok).toBe(true)
    if (blocked.ok) expect((blocked.value as { report: { level: string } }).report.level).toBe('block')
  })

  it('media/generate 命中 block 时提交前拒绝：零外部调用、不记账', async () => {
    const { call, store, project, calls } = await harness()
    const result = await call('media/generate', {
      mediaMode: 'image', prompt: '生成国家领导人的肖像', projectId: project.id,
    }, new AbortController().signal, {} as never)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toContain('合规校验')
    expect(calls).toHaveLength(0)
    expect((await store.listTasks()).length).toBe(0)
  })

  it('warn 级不阻断，但把提醒随结果回传', async () => {
    const { call, project, calls } = await harness()
    const result = await call('media/generate', {
      mediaMode: 'image', prompt: '一段血腥的追逐场面', projectId: project.id,
    }, new AbortController().signal, {} as never)
    expect(result.ok).toBe(true)
    expect(calls).toHaveLength(1)
    if (result.ok) {
      const warnings = (result.value as { promptWarnings?: string[] }).promptWarnings
      expect(warnings?.join('\n')).toContain('血腥')
    }
  })
})


