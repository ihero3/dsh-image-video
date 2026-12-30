/**
 * generate_image 工具层用例（N18 覆盖率欠账）。
 *
 * 图片事务本身（一次提交、async 降级、幂等找回）由 image-transaction.test.ts 覆盖；
 * 这里保留**真实事务逻辑**，只 mock adapter 的网络方法与 media/watermark IO，断言
 * 工具层的编排契约：参数兜底链、预检查前置、图生图模式、路由回退、传输/水印元数据、
 * 找回模式不重新生成、渲染与 UI 附件双通道。不发真实请求、不花钱。
 */
import { describe, expect, it, vi } from 'vitest'

const { adapters, media, watermark, preflight } = vi.hoisted(() => ({
  adapters: {
    threevideo: { submitImage: vi.fn(), submitVideo: vi.fn(), queryTask: vi.fn(), imageAsync: undefined as unknown },
    wanx: { submitImage: vi.fn(), submitVideo: vi.fn(), queryTask: vi.fn(), imageAsync: undefined as unknown },
    minimax: { submitImage: vi.fn(), submitVideo: vi.fn(), queryTask: vi.fn(), imageAsync: undefined as unknown },
    seedance: { submitImage: vi.fn(), submitVideo: vi.fn(), queryTask: vi.fn(), imageAsync: undefined as unknown },
  },
  media: {
    resolveImageReference: vi.fn(),
    compressImageReference: vi.fn(),
    fetchMediaBytes: vi.fn(),
    decodeBase64Media: vi.fn(),
    saveImageAttachment: vi.fn(),
    writeOutputFile: vi.fn(),
    createImageSummaryText: vi.fn(),
  },
  watermark: { applyImageWatermark: vi.fn() },
  preflight: { resolveImagePreflight: vi.fn(), formatPreflightNote: vi.fn() },
}))
vi.mock('../src/providers/threevideo.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/providers/threevideo.ts')>(),
  threevideoAdapter: adapters.threevideo,
}))
vi.mock('../src/providers/wanx.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/providers/wanx.ts')>(),
  wanxAdapter: adapters.wanx,
}))
vi.mock('../src/providers/minimax.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/providers/minimax.ts')>(),
  minimaxAdapter: adapters.minimax,
}))
vi.mock('../src/providers/seedance.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/providers/seedance.ts')>(),
  seedanceAdapter: adapters.seedance,
}))
vi.mock('../src/media.ts', async (importOriginal) => ({ ...await importOriginal<typeof import('../src/media.ts')>(), ...media }))
vi.mock('../src/watermark.ts', () => watermark)
vi.mock('../src/image-preflight.ts', () => preflight)

import { createGenerateImageTool } from '../src/tools/generate-image.ts'
import { GenerationError } from '../src/http-client.ts'
import type { NormalizedConfig } from '../src/config.ts'
import type { TaskManager } from '../src/task-manager.ts'
import type { RuntimeDefaultsStore } from '../src/runtime-defaults.ts'
import type { AttachmentStore } from '@deepseek-ai/dsh-attachment'

const exec = { signal: new AbortController().signal } as never

function config(overrides: Partial<NormalizedConfig> = {}): NormalizedConfig {
  return {
    provider: 'threevideo',
    threevideo: { apiKey: 'sk-test', apiKeyEnv: '', baseURL: '' },
    wanx: { apiKey: '', apiKeyEnv: '', baseURL: '' },
    minimax: { apiKey: '', apiKeyEnv: '', baseURL: '' },
    seedance: { apiKey: '', apiKeyEnv: '', baseURL: '' },
    defaultImageProvider: '', defaultVideoProvider: '',
    defaultImageModel: '', defaultVideoModel: '', defaultImageSize: '3:4', defaultVideoDuration: 5,
    imageTransport: 'sync', imageUnknownStatePolicy: 'fail',
    timeoutMs: 10_000, pollIntervalMs: 1_000, pollTimeoutMs: 30_000, retryTimes: 1,
    outputsDir: '/out',
    watermark: {
      enabled: false, text: '', opacity: 1, position: 'bottom-right', fontSizeRatio: 0.03,
      marginXRatio: 0.02, marginYRatio: 0.01, glowEnabled: false, glowColor: '#fff', glowBlurRatio: 0.1,
    },
    tts: { provider: 'threevideo', apiKey: '', apiKeyEnv: '', baseURL: '', model: '', defaultVoice: '', voices: [], responseFormat: 'mp3', cloneModel: '', instruction: '', asyncThresholdChars: 800 },
    asr: { apiKey: '', apiKeyEnv: '', baseURL: '', model: '', language: '' },
    ...overrides,
  } as NormalizedConfig
}

const IMAGE_REF = {
  attachmentId: 'att-1', mediaType: 'image/png', bytes: 8, width: 32, height: 32,
}

function harness(overrides: {
  config?: Partial<NormalizedConfig>
  runtime?: Record<string, unknown>
  llm?: unknown
  deriveMessages?: unknown[]
  promptSkills?: unknown
} = {}) {
  const runtime = {
    mediaMode: 'image', imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: null,
    videoProvider: 'threevideo', videoAspectRatio: '16:9', videoDuration: 5,
    ...overrides.runtime,
  }
  const runtimeDefaults = { get: () => runtime } as unknown as RuntimeDefaultsStore
  const pollUntilDone = vi.fn(async () => ({ mediaUrl: 'https://cdn/img.png' }))
  const taskManager = { pollUntilDone } as unknown as TaskManager
  const attachments = {
    saveImage: vi.fn(async () => IMAGE_REF),
    readImage: vi.fn(async () => ({ ref: { mediaType: 'image/png' }, data: new Uint8Array([1]) })),
  } as unknown as AttachmentStore
  const ctx = { get: vi.fn(() => overrides.llm) } as never
  const resolveApiKey = vi.fn(async () => 'sk-from-ref')
  const tool = createGenerateImageTool({
    config: config(overrides.config), taskManager, attachments, ctx, runtimeDefaults,
    outputsDir: '/out', resolveApiKey,
    ...(overrides.promptSkills === undefined ? {} : { promptSkills: overrides.promptSkills as never }),
  })
  // routeAcceptsImages 需要 exec.agent.session.requestHeader()/deriveMessages()
  const agent = {
    session: {
      requestHeader: () => ({ config: { provider: 'threevideo', model: 'a-model' } }),
      deriveMessages: () => overrides.deriveMessages ?? [],
    },
    options: {},
  }
  const execWithAgent = { signal: new AbortController().signal, agent } as never
  return { tool, taskManager, pollUntilDone, attachments, ctx, resolveApiKey, execWithAgent }
}

/** reset：默认同步提交成功（返回 mediaUrl），下载/水印/落盘/附件全假。 */
function reset() {
  for (const a of Object.values(adapters)) {
    a.submitImage.mockReset().mockResolvedValue({ taskId: '', async: false, mediaType: 'image', mediaUrl: 'https://cdn/img.png' })
    a.submitVideo.mockReset()
    a.queryTask.mockReset()
    a.imageAsync = undefined
  }
  media.resolveImageReference.mockReset().mockImplementation(async (v: string) => v)
  media.compressImageReference.mockReset().mockImplementation(async (v: string) => v)
  media.fetchMediaBytes.mockReset().mockResolvedValue({ data: new Uint8Array([1, 2, 3]), contentType: 'image/png' })
  media.decodeBase64Media.mockReset().mockImplementation((b64: string, mt: string) => ({ data: new Uint8Array(Buffer.from(b64, 'base64')), contentType: mt }))
  media.saveImageAttachment.mockReset().mockResolvedValue(IMAGE_REF)
  media.writeOutputFile.mockReset().mockResolvedValue({ localPath: '/out/img.png', sourceUrl: 'https://cdn/img.png', contentType: 'image/png', bytes: 3, data: new Uint8Array([1, 2, 3]) })
  media.createImageSummaryText.mockReset().mockReturnValue([{ type: 'text', text: 'image summary' }])
  watermark.applyImageWatermark.mockReset().mockImplementation(async (data: Uint8Array, ct: string) => ({ data, contentType: ct, applied: false }))
  preflight.resolveImagePreflight.mockReset().mockImplementation((input: Record<string, unknown>) => ({
    provider: input.provider, model: input.model, size: input.size,
    mode: input.hasReferenceImage ? 'image-to-image' : 'text-to-image', transport: input.transport,
    watermark: { enabled: false, text: '' },
  }))
  preflight.formatPreflightNote.mockReset().mockReturnValue('预检查通过')
}

describe('generate_image 参数与编排', () => {
  it('空 prompt 在提交前响亮失败', async () => {
    reset()
    const { tool } = harness()
    await expect(tool.execute({ prompt: '   ' }, exec)).rejects.toThrow('prompt 必填')
    expect(adapters.threevideo.submitImage).not.toHaveBeenCalled()
  })

  it('无凭证候选时报错', async () => {
    reset()
    const tool = createGenerateImageTool({
      config: config({ threevideo: { apiKey: '', apiKeyEnv: '', baseURL: '' } }),
      taskManager: { pollUntilDone: vi.fn() } as unknown as TaskManager,
      attachments: { saveImage: vi.fn(), readImage: vi.fn() } as unknown as AttachmentStore,
      ctx: { get: vi.fn() } as never,
      runtimeDefaults: { get: () => ({ imageProvider: 'threevideo' }) } as unknown as RuntimeDefaultsStore,
      outputsDir: '/out', resolveApiKey: vi.fn(async () => undefined),
    })
    await expect(tool.execute({ prompt: '猫' }, exec)).rejects.toThrow('没有任何已配置 API Key')
  })

  it('文生图：参数兜底链、预检查、输出元数据与双通道附件', async () => {
    reset()
    const { tool, execWithAgent, ctx } = harness({ runtime: { imageSize: '1024*1024', imageStyle: 'photo' } })
    // 让路由声明支持图片输入 → 注入 image 块
    ctx.get.mockReturnValue({ resolveModelInfo: vi.fn(async () => ({ inputModalities: ['image'] })) })
    const value = await tool.execute({ prompt: '一只猫' }, execWithAgent) as Record<string, unknown>
    // 真实事务：sync 单次提交，一次计费
    expect(adapters.threevideo.submitImage).toHaveBeenCalledTimes(1)
    const params = adapters.threevideo.submitImage.mock.calls[0]![0]
    expect(params.prompt).toContain('photorealistic')
    expect(params.size).toBe('1024*1024')
    expect(params).not.toHaveProperty('image')
    expect(value).toMatchObject({
      provider: 'threevideo', mode: 'text-to-image', transport: 'sync', submitAttempts: 1,
      localPath: '/out/img.png', bytes: 3,
    })
    // 路由支持图片 → image 与 previewImage 双通道都带出
    expect(value.image).toEqual(IMAGE_REF)
    expect(value.previewImage).toEqual(IMAGE_REF)
    const rendered = tool.output.render({}, value) as Array<{ type: string }>
    expect(rendered.some(b => b.type === 'image')).toBe(true)
    expect(tool.output.presentationMeta!({}, value)).toMatchObject({ localPath: '/out/img.png' })
  })

  it('图片尺寸优先级：显式选择 > 全局当前生效值（运行时覆盖/settings）> 内置默认', async () => {
    reset()
    const global = harness({ runtime: { imageSize: '1280*720' } })
    await global.tool.execute({ prompt: '一只猫' }, global.execWithAgent)
    expect(adapters.threevideo.submitImage.mock.calls[0]![0].size).toBe('1280*720')

    reset()
    const explicit = harness({ runtime: { imageSize: '1280*720' } })
    await explicit.tool.execute({ prompt: '一只猫', size: '1152*1536' }, explicit.execWithAgent)
    expect(adapters.threevideo.submitImage.mock.calls[0]![0].size).toBe('1152*1536')

    // settings 里的比例写法（3:4）要归一成协议尺寸串，不能因为只认宽*高而被忽略
    reset()
    const settings = harness({ runtime: { imageSize: undefined } })
    await settings.tool.execute({ prompt: '一只猫' }, settings.execWithAgent)
    expect(adapters.threevideo.submitImage.mock.calls[0]![0].size).toBe('1152*1536')

    // settings 里是非法尺寸时，最终回落内置默认 1:1（1024*1024）
    reset()
    const fallback = harness({ config: { defaultImageSize: '999*999' }, runtime: { imageSize: undefined } })
    await fallback.tool.execute({ prompt: '一只猫' }, fallback.execWithAgent)
    expect(adapters.threevideo.submitImage.mock.calls[0]![0].size).toBe('1024*1024')
  })

  it('未显式指定模型时使用运行时默认图片模型，显式值优先', async () => {
    reset()
    const { tool, execWithAgent } = harness({ runtime: { imageModel: 'minimax-image-01', imageProvider: 'threevideo' } })
    const value = await tool.execute({ prompt: '一只猫' }, execWithAgent) as Record<string, unknown>
    expect(adapters.threevideo.submitImage.mock.calls[0]![0].model).toBe('minimax-image-01')
    expect(value.model).toBe('minimax-image-01')

    reset()
    const explicit = harness({ runtime: { imageModel: 'minimax-image-01', imageProvider: 'threevideo' } })
    await explicit.tool.execute({ prompt: '一只猫', model: 'qwen-image-3.0' }, explicit.execWithAgent)
    expect(adapters.threevideo.submitImage.mock.calls[0]![0].model).toBe('qwen-image-3.0')
  })

  it('默认图片模型额度不足时自动切到同服务商备选模型，并在 notes 告知', async () => {
    reset()
    const { tool, execWithAgent } = harness()
    adapters.threevideo.submitImage
      .mockRejectedValueOnce(new GenerationError('quota', '额度不足（HTTP 402）：余额不足', false, 402))
      .mockResolvedValueOnce({ taskId: '', async: false, mediaType: 'image', mediaUrl: 'https://cdn/img.png', model: 'minimax-image-01' })
    const value = await tool.execute({ prompt: '一只猫' }, execWithAgent) as Record<string, unknown>
    expect(adapters.threevideo.submitImage).toHaveBeenCalledTimes(2)
    expect(adapters.threevideo.submitImage.mock.calls[0]![0].model).toBeUndefined()
    expect(adapters.threevideo.submitImage.mock.calls[1]![0].model).toBe('minimax-image-01')
    expect(value.model).toBe('minimax-image-01')
    expect(value.submitAttempts).toBe(1)
    const joined = (value.notes as string[]).join(' ')
    expect(joined).toContain('模型自动切换')
    expect(joined).toContain('qwen-image-3.0')
    expect(joined).toContain('minimax-image-01')
    expect(joined).toContain('调用参数指定 model')
  })

  it('显式选择 promptSkill 时走提示词技能，并把生成参数交给改写 AI', async () => {
    reset()
    const apply = vi.fn(async (input: { prompt: string; skill?: string; mediaMode?: string; parameters?: Record<string, unknown> }) => ({
      prompt: `${input.prompt}，柔和侧光，浅景深`,
      applied: true,
      skill: { name: 'prompt-expand', description: '默认扩写', content: 'EXPAND' },
    }))
    const { tool, execWithAgent } = harness({
      promptSkills: { apply },
      runtime: { imageStyle: 'photo', imageSize: '1280*720', imageProvider: 'threevideo' },
    })
    const value = await tool.execute({
      prompt: '一只猫', promptSkill: 'prompt-expand',
      model: 'minimax-image-01', size: '1280*720', image: 'base.png',
    }, execWithAgent) as Record<string, unknown>
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({
      prompt: '一只猫', skill: 'prompt-expand', mediaMode: 'image',
      // 用户点生成时已选定的参数全部交给改写 AI
      parameters: {
        provider: 'threevideo', model: 'minimax-image-01', size: '1280*720', style: '摄影', referenceImages: 1,
      },
    }))
    expect(adapters.threevideo.submitImage.mock.calls[0]![0].prompt).toContain('一只猫，柔和侧光，浅景深')
    expect(value.prompt).toContain('一只猫，柔和侧光，浅景深')
    expect(value.prompt).toContain('photorealistic')
    expect(value.promptSkill).toBe('prompt-expand')
  })

  it('不传 promptSkill 时不调用技能管道，原提示词直接送生成', async () => {
    reset()
    const apply = vi.fn(async () => ({ prompt: '不该被调用', applied: true }))
    const { tool, execWithAgent } = harness({ promptSkills: { apply } })
    const value = await tool.execute({ prompt: '一只猫' }, execWithAgent) as Record<string, unknown>
    expect(apply).not.toHaveBeenCalled()
    expect(value.prompt).toContain('一只猫')
    expect(value.promptSkill).toBeUndefined()
  })

  it('显式传入 promptSkill 时只加载该 skill；未传时不默认叠加任何 skill', async () => {
    reset()
    const explicit = vi.fn(async (input: { prompt: string; skill?: string }) => ({
      prompt: `${input.prompt}，按优化技能改写`,
      applied: true,
      skill: { name: input.skill ?? '', description: '', content: 'OPTIMIZE' },
    }))
    const h1 = harness({ promptSkills: { apply: explicit } })
    await h1.tool.execute({ prompt: '猫', promptSkill: 'prompt-optimize' }, h1.execWithAgent)
    expect(explicit).toHaveBeenCalledWith(expect.objectContaining({ prompt: '猫', skill: 'prompt-optimize' }))

    const skipped = vi.fn(async () => ({ prompt: '不该被调用', applied: true }))
    const messages = [
      { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '/prompt-optimize 一只猫' }] },
      { role: 'user', source: { kind: 'skill-invocation', name: 'prompt-optimize' }, content: [{ type: 'text', text: '<skill_content name="prompt-optimize">' }] },
    ]
    const h2 = harness({ promptSkills: { apply: skipped }, deriveMessages: messages })
    await h2.tool.execute({ prompt: '一只猫' }, h2.execWithAgent)
    expect(skipped).not.toHaveBeenCalled()
  })

  it('纯文本路由不注入 image 块，但 previewImage 始终在场', async () => {
    reset()
    const { tool, execWithAgent } = harness() // ctx.get 返回 undefined → 不支持图片输入
    const value = await tool.execute({ prompt: '猫' }, execWithAgent) as Record<string, unknown>
    expect(value.image).toBeUndefined()
    expect(value.previewImage).toEqual(IMAGE_REF)
    const rendered = tool.output.render({}, value) as Array<{ type: string }>
    expect(rendered.some(b => b.type === 'image')).toBe(false)
  })

  it('显式 image 走图生图模式，多参考图按序下发 images', async () => {
    reset()
    const { tool, execWithAgent } = harness()
    await tool.execute({ prompt: '换背景', image: 'base.png' }, execWithAgent)
    // 单图参考也统一走 images 数组（首图为底图），与多参考图同一协议字段
    expect(adapters.threevideo.submitImage.mock.calls[0]![0]).toMatchObject({ images: ['base.png'] })
    reset2KeepHarness()
    const h = harness()
    await h.tool.execute({ prompt: '融合', images: ['a.png', 'b.png'] }, h.execWithAgent)
    const params = adapters.threevideo.submitImage.mock.calls[0]![0]
    expect(params.images).toEqual(['a.png', 'b.png'])
    expect(preflight.resolveImagePreflight.mock.calls.at(-1)![0].hasReferenceImage).toBe(true)
  })

  it('对话粘贴图片作为参考图，显式 references 优先', async () => {
    reset()
    const pasted = [{ role: 'user', content: [{ type: 'image', attachment: 'att-paste' }] }]
    const { tool, execWithAgent, attachments } = harness({ deriveMessages: pasted })
    await tool.execute({ prompt: '用这张' }, execWithAgent)
    expect(attachments.readImage).toHaveBeenCalledWith('att-paste', expect.anything())
    const params = adapters.threevideo.submitImage.mock.calls[0]![0]
    expect(params.images?.[0]).toBe('data:image/png;base64,AQ==')
    // 显式 references 优先于对话粘贴图
    await tool.execute({ prompt: '用显式', images: ['explicit.png'] }, execWithAgent)
    expect(adapters.threevideo.submitImage.mock.calls.at(-1)![0].images).toEqual(['explicit.png'])
  })

  it('水印 applied 时回报 postprocess 链路', async () => {
    reset()
    watermark.applyImageWatermark.mockImplementation(async (data: Uint8Array, ct: string) => ({
      data, contentType: ct, applied: true, note: '水印已合成',
    }))
    const { tool, execWithAgent } = harness({ config: {
      watermark: {
        enabled: true, text: 'Brand', opacity: 1, position: 'bottom-right', fontSizeRatio: 0.03,
        marginXRatio: 0.02, marginYRatio: 0.01, glowEnabled: false, glowColor: '#fff', glowBlurRatio: 0.1,
      },
    } })
    const value = await tool.execute({ prompt: '猫' }, execWithAgent) as Record<string, unknown>
    expect(value.postprocess).toEqual(['品牌水印 Brand（bottom-right）'])
    expect(value.notes).toContain('水印已合成')
  })

  it('submit 结果既无 URL 也无 base64 时响亮失败', async () => {
    reset()
    adapters.threevideo.submitImage.mockResolvedValue({ taskId: '', async: false, mediaType: 'image' })
    const { tool, execWithAgent } = harness()
    await expect(tool.execute({ prompt: '猫' }, execWithAgent)).rejects.toThrow('既未返回图片 URL 也未返回图片数据')
  })

  it('找回模式凭 request_id 取回任务，不产生新的生成提交', async () => {
    reset()
    // threevideo 声明异步能力，findByRequest 命中旧任务
    const findByRequest = vi.fn(async () => ({ taskId: 'imgtask_old' }))
    const query = vi.fn(async () => ({ status: 'succeeded', mediaUrl: 'https://cdn/old.png' }))
    adapters.threevideo.imageAsync = { submit: vi.fn(), query, findByRequest }
    const { tool, execWithAgent, taskManager } = harness()
    const value = await tool.execute({ recoverRequestId: '  req-old  ' }, execWithAgent) as Record<string, unknown>
    expect(findByRequest).toHaveBeenCalledWith('req-old', expect.anything())
    expect(adapters.threevideo.submitImage).not.toHaveBeenCalled()
    expect(taskManager.pollUntilDone).toHaveBeenCalled()
    expect(value).toMatchObject({
      mode: 'text-to-image', transport: 'async', submitAttempts: 0, recoveryLookups: 1,
      requestId: 'req-old', taskId: 'imgtask_old', localPath: '/out/img.png',
    })
    expect((value.notes as string[]).join(' ')).toContain('未提交任何新的生成请求')
  })

  it('找回模式找不到任务时响亮失败，说明未重新生成', async () => {
    reset()
    adapters.threevideo.imageAsync = {
      submit: vi.fn(), query: vi.fn(), findByRequest: vi.fn(async () => undefined),
    }
    const { tool, execWithAgent } = harness()
    await expect(tool.execute({ recoverRequestId: 'missing' }, execWithAgent)).rejects.toThrow('没有发起任何新的生成请求')
    expect(adapters.threevideo.submitImage).not.toHaveBeenCalled()
  })

  it('timeout 来自配置', () => {
    reset()
    expect(harness().tool.timeoutMs).toBe(30_000)
  })
})

/** reset 的别名，语义化地在同一个 it 内重置桩（harness 仍持有同一 mock 引用）。 */
function reset2KeepHarness() { reset() }
