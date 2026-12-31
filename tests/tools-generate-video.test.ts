/**
 * generate_video 工具层用例（N18 覆盖率欠账）。
 *
 * 用假 adapter 与假 media IO 断言**编排契约**：时长上限、模型取值链、候选回退、
 * 续写/参考视频能力校验、notes 透明告知、对比片失败降级、输出映射与渲染。
 * 真实 HTTP/ffmpeg 由 providers.test.ts / media-*.test.ts 负责，这里不花钱、不出真片。
 */
import { describe, expect, it, vi } from 'vitest'

// ── 隔离外部边界：四个服务商 adapter + media/compare IO ──────────────────────
// vi.mock 工厂被提升到文件顶部，桩对象必须用 vi.hoisted 声明。
const { adapters, media, renderComparison, videoWatermark } = vi.hoisted(() => ({
  adapters: {
    threevideo: { submitImage: vi.fn(), submitVideo: vi.fn(), queryTask: vi.fn() },
    wanx: { submitImage: vi.fn(), submitVideo: vi.fn(), queryTask: vi.fn() },
    minimax: { submitImage: vi.fn(), submitVideo: vi.fn(), queryTask: vi.fn() },
    seedance: { submitImage: vi.fn(), submitVideo: vi.fn(), queryTask: vi.fn() },
  },
  media: {
    resolveVideoMedia: vi.fn(),
    resolveImageReference: vi.fn(),
    compressVideoFirstFrame: vi.fn(),
    downloadAndSave: vi.fn(),
    writeOutputFile: vi.fn(),
  },
  renderComparison: vi.fn(),
  videoWatermark: { applyVideoWatermark: vi.fn() },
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
vi.mock('../src/media.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/media.ts')>(),
  ...media,
}))
vi.mock('../src/compare.ts', () => ({ renderComparison }))
vi.mock('../src/media/video-watermark.ts', () => videoWatermark)

import { createGenerateVideoTool } from '../src/tools/generate-video.ts'
import { GenerationError } from '../src/http-client.ts'
import type { NormalizedConfig, WatermarkConfig } from '../src/config.ts'
import type { RuntimeDefaultsStore } from '../src/runtime-defaults.ts'
import type { TaskManager } from '../src/task-manager.ts'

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
    imageTransport: 'auto', imageUnknownStatePolicy: 'fail',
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

function harness(overrides: {
  config?: Partial<NormalizedConfig>
  runtime?: Partial<ReturnType<RuntimeDefaultsStore['get']>>
  poll?: (...args: unknown[]) => Promise<{ mediaUrl: string; elapsedMs: number }>
  promptSkills?: unknown
  watermarkConfig?: () => WatermarkConfig
} = {}) {
  const runtime = {
    mediaMode: 'video', imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: null,
    videoProvider: 'threevideo', videoAspectRatio: '16:9', videoDuration: 5,
    ...overrides.runtime,
  }
  const runtimeDefaults = { get: () => runtime } as unknown as RuntimeDefaultsStore
  const poll = vi.fn(overrides.poll ?? (async () => ({ mediaUrl: 'https://cdn/clip.mp4', elapsedMs: 1200 })))
  const taskManager = { pollUntilDone: poll } as unknown as TaskManager
  const resolveApiKey = vi.fn(async () => 'sk-from-ref')
  const tool = createGenerateVideoTool({
    config: config(overrides.config), taskManager, runtimeDefaults, outputsDir: '/out', resolveApiKey,
    ...(overrides.promptSkills === undefined ? {} : { promptSkills: overrides.promptSkills as never }),
    ...(overrides.watermarkConfig === undefined ? {} : { watermarkConfig: overrides.watermarkConfig }),
  })
  return { tool, poll, resolveApiKey }
}

function okSubmit(overrides: Record<string, unknown> = {}) {
  return { taskId: 'vid_1', async: true, mediaType: 'video' as const, ...overrides }
}

/** 每个用例前恢复 adapter/ media 默认行为。 */
function reset() {
  for (const a of Object.values(adapters)) {
    a.submitVideo.mockReset().mockResolvedValue(okSubmit())
    a.submitImage.mockReset().mockResolvedValue(okSubmit())
    a.queryTask.mockReset()
  }
  media.resolveVideoMedia.mockReset().mockImplementation(async (m: unknown) => m)
  media.resolveImageReference.mockReset().mockImplementation(async (v: string) => `data:image/png;base64,${v}`)
  media.compressVideoFirstFrame.mockReset().mockImplementation(async (v: string) => v)
  media.downloadAndSave.mockReset().mockResolvedValue({ localPath: '/out/clip.mp4', sourceUrl: 'https://cdn/clip.mp4', bytes: 2048 })
  media.writeOutputFile.mockReset().mockResolvedValue({ localPath: '/out/compare.mp4' })
  renderComparison.mockReset().mockResolvedValue({ data: new Uint8Array(), contentType: 'video/mp4', layout: 'side-by-side', width: 1080, height: 608 })
  videoWatermark.applyVideoWatermark.mockReset().mockResolvedValue({ applied: false })
}

describe('generate_video 参数与编排', () => {
  it('时长超上限/低于下限在提交前响亮失败', async () => {
    reset()
    const { tool } = harness()
    await expect(tool.execute({ prompt: '猫', duration: 46 }, exec)).rejects.toThrow('1-45')
    await expect(tool.execute({ prompt: '猫', duration: 0 }, exec)).rejects.toThrow('1-45')
    expect(adapters.threevideo.submitVideo).not.toHaveBeenCalled()
  })

  it('无凭证服务商全部跳过后报错', async () => {
    reset()
    const tool = createGenerateVideoTool({
      config: config({ threevideo: { apiKey: '', apiKeyEnv: '', baseURL: '' } }),
      taskManager: { pollUntilDone: vi.fn() } as unknown as TaskManager,
      runtimeDefaults: { get: () => ({ videoProvider: 'threevideo', videoDuration: 5 }) } as unknown as RuntimeDefaultsStore,
      resolveApiKey: vi.fn(async () => undefined),
    })
    await expect(tool.execute({ prompt: '猫' }, exec)).rejects.toThrow('没有任何已配置 API Key')
  })

  it('文生视频：默认时长/比例来自 runtime，输出与渲染正确', async () => {
    reset()
    const { tool, poll } = harness({ runtime: { videoDuration: 7 } })
    const value = await tool.execute({ prompt: '猫奔跑' }, exec) as Record<string, unknown>
    expect(adapters.threevideo.submitVideo).toHaveBeenCalledTimes(1)
    expect(adapters.threevideo.submitVideo.mock.calls[0]![0]).toMatchObject({
      prompt: '猫奔跑', duration: 7, aspectRatio: '16:9',
    })
    expect(poll).toHaveBeenCalledTimes(1)
    expect(value).toMatchObject({
      provider: 'threevideo', prompt: '猫奔跑', duration: 7, mode: 'text-to-video',
      resolution: '', model: '', localPath: '/out/clip.mp4', bytes: 2048, elapsedMs: 1200,
    })
    const rendered = tool.output.render({}, value) as Array<{ type: string }>
    expect(rendered.length).toBeGreaterThan(0)
    expect(tool.output.presentationMeta!({}, value)).toMatchObject({ localPath: '/out/clip.mp4' })
  })

  it('纯文本自动比例未覆盖运行时默认时用内置默认 9:16，提示词与实发参数一致', async () => {
    reset()
    const apply = vi.fn(async () => ({ prompt: '原样', applied: false }))
    const { tool } = harness({ runtime: { videoAspectRatio: undefined }, promptSkills: { apply } })
    const value = await tool.execute({ prompt: '海面日落' }, exec) as Record<string, unknown>
    expect(adapters.threevideo.submitVideo.mock.calls[0]![0]).toMatchObject({ aspectRatio: '9:16' })
    expect(String(value.prompt)).toContain('- Aspect Ratio: 9:16')
  })

  it('带参考图等 media 时自动比例跟随全局配置并提交，不再写 auto', async () => {
    reset()
    const apply = vi.fn(async () => ({ prompt: '原样', applied: false }))
    const { tool } = harness({ runtime: { videoAspectRatio: '9:16' }, promptSkills: { apply } })
    media.resolveVideoMedia.mockResolvedValue([{ type: 'reference_image', url: 'data:image/png;base64,A' }])
    const value = await tool.execute({
      prompt: '让画面动起来',
      media: [{ image: '/out/ref.png', type: 'reference_image' }],
    }, exec) as Record<string, unknown>
    const params = adapters.threevideo.submitVideo.mock.calls[0]![0] as Record<string, unknown>
    expect(params.aspectRatio).toBe('9:16')
    expect(String(value.prompt)).toContain('- Aspect Ratio: 9:16')
    expect(String(value.prompt)).not.toContain('- Aspect Ratio: auto')
  })

  it('带参考图时显式比例优先于全局配置', async () => {
    reset()
    const apply = vi.fn(async () => ({ prompt: '原样', applied: false }))
    const { tool } = harness({ runtime: { videoAspectRatio: '9:16' }, promptSkills: { apply } })
    media.resolveVideoMedia.mockResolvedValue([{ type: 'reference_image', url: 'data:image/png;base64,A' }])
    const value = await tool.execute({
      prompt: '让画面动起来', aspectRatio: '16:9',
      media: [{ image: '/out/ref.png', type: 'reference_image' }],
    }, exec) as Record<string, unknown>
    const params = adapters.threevideo.submitVideo.mock.calls[0]![0] as Record<string, unknown>
    expect(params.aspectRatio).toBe('16:9')
    expect(String(value.prompt)).toContain('- Aspect Ratio: 16:9')
  })

  it('视频水印默认关闭；启用并填写名称后调用后处理并更新字节/notes', async () => {
    reset()
    const watermarkConfig = (): WatermarkConfig => ({
      enabled: true, text: '我的水印', opacity: 0.68, position: 'bottom-right', fontSizeRatio: 0.032,
      marginXRatio: 0.028, marginYRatio: 0.012, glowEnabled: true, glowColor: '#ffffff', glowBlurRatio: 0.18,
    })
    videoWatermark.applyVideoWatermark.mockResolvedValue({ applied: true, bytes: 4096 })
    const { tool } = harness({ config: { watermark: watermarkConfig() }, watermarkConfig })
    const value = await tool.execute({ prompt: '猫奔跑' }, exec) as Record<string, unknown>
    expect(videoWatermark.applyVideoWatermark).toHaveBeenCalledTimes(1)
    expect(videoWatermark.applyVideoWatermark.mock.calls[0]![0]).toBe('/out/clip.mp4')
    expect(videoWatermark.applyVideoWatermark.mock.calls[0]![1]).toMatchObject({ enabled: true, text: '我的水印' })
    expect(value.bytes).toBe(4096)
    expect((value.notes as string[]).join(' ')).toContain('品牌水印 我的水印')
  })

  it('视频水印默认关闭时不调用后处理', async () => {
    reset()
    const { tool } = harness()
    const value = await tool.execute({ prompt: '猫奔跑' }, exec) as Record<string, unknown>
    expect(videoWatermark.applyVideoWatermark).not.toHaveBeenCalled()
    expect(value.bytes).toBe(2048)
  })

  it('未显式指定模型/分辨率时使用运行时默认，显式值优先', async () => {
    reset()
    const { tool } = harness({ runtime: { videoModel: 'happywan', videoResolution: '720P' } })
    const value = await tool.execute({ prompt: '猫奔跑' }, exec) as Record<string, unknown>
    expect(adapters.threevideo.submitVideo.mock.calls[0]![0]).toMatchObject({
      model: 'happywan', resolution: '720P',
    })
    expect(value.resolution).toBe('720P')

    reset()
    const explicit = harness({ runtime: { videoModel: 'happywan', videoResolution: '720P' } })
    await explicit.tool.execute({
      prompt: '猫奔跑', model: 'wan3-video', resolution: '480P',
    }, exec)
    expect(adapters.threevideo.submitVideo.mock.calls[0]![0]).toMatchObject({
      model: 'wan3-video', resolution: '480P',
    })
  })

  it('参考视频尊重运行时默认；无默认或默认不支持时回落到清单首项 seedance-2.0-mini', async () => {
    reset()
    const frames = [{ video: '/out/src.mp4', type: 'reference_video' }]
    media.resolveVideoMedia.mockResolvedValue([{ type: 'reference_video', url: 'data:video/mp4;base64,AAA' }])
    const capable = harness({ runtime: { videoModel: 'wan3-video' } })
    await capable.tool.execute({ prompt: '把猫换成狗', media: frames }, exec)
    expect(adapters.threevideo.submitVideo.mock.calls[0]![0]).toMatchObject({ model: 'wan3-video' })

    reset()
    media.resolveVideoMedia.mockResolvedValue([{ type: 'reference_video', url: 'data:video/mp4;base64,AAA' }])
    const systemDefault = harness()
    await systemDefault.tool.execute({ prompt: '把猫换成狗', media: frames }, exec)
    expect(adapters.threevideo.submitVideo.mock.calls[0]![0]).toMatchObject({ model: 'seedance-2.0-mini' })

    reset()
    media.resolveVideoMedia.mockResolvedValue([{ type: 'reference_video', url: 'data:video/mp4;base64,AAA' }])
    const incompatible = harness({ runtime: { videoModel: 'minimax-h3' } })
    await incompatible.tool.execute({ prompt: '把猫换成狗', media: frames }, exec)
    expect(adapters.threevideo.submitVideo.mock.calls[0]![0]).toMatchObject({ model: 'seedance-2.0-mini' })
  })

  it('显式选择 seedance-2.0-mini 时参考视频原样提交（自动模式也默认 seedance-2.0-mini）', async () => {
    reset()
    const frames = [
      { video: '/out/src.mp4', type: 'reference_video' },
      { image: '/out/person.png', type: 'reference_image' },
    ]
    media.resolveVideoMedia.mockResolvedValue([
      { type: 'reference_video', url: 'data:video/mp4;base64,AAA' },
      { type: 'reference_image', url: 'data:image/png;base64,BBB' },
    ])
    const { tool } = harness({ runtime: { videoModel: 'seedance-2.0-mini', videoAspectRatio: '9:16' } })
    await tool.execute({ prompt: '用参考图替换视频中的女角', model: 'seedance-2.0-mini', media: frames }, exec)
    const params = adapters.threevideo.submitVideo.mock.calls[0]![0] as Record<string, unknown>
    expect(params).toMatchObject({ model: 'seedance-2.0-mini', aspectRatio: '9:16' })
    expect(params.media).toEqual([
      { type: 'reference_video', url: 'data:video/mp4;base64,AAA' },
      { type: 'reference_image', url: 'data:image/png;base64,BBB' },
    ])
  })

  it('显式 duration/model/aspectRatio/resolution 覆盖默认值，首帧图走图生视频', async () => {
    reset()
    const { tool } = harness()
    await tool.execute({ prompt: '动', duration: 3, model: 'wan2.5-i2v', aspectRatio: '9:16', resolution: '480P', image: 'frame.png' }, exec)
    expect(adapters.threevideo.submitVideo.mock.calls[0]![0]).toMatchObject({
      duration: 3, model: 'wan2.5-i2v', aspectRatio: '9:16', resolution: '480P',
      image: 'data:image/png;base64,frame.png',
    })
  })

  it('已下线模型不再提供：显式指定直接报错，旧默认配置回落到内置默认', async () => {
    reset()
    const { tool } = harness()
    await expect(tool.execute({ prompt: '猫', model: 'wan2.7-t2v' }, exec)).rejects.toThrow('已下线')
    expect(adapters.threevideo.submitVideo).not.toHaveBeenCalled()

    const stale = harness({ config: { defaultVideoModel: 'wan2.2-t2v-plus' } })
    await stale.tool.execute({ prompt: '猫' }, exec)
    expect(adapters.threevideo.submitVideo).toHaveBeenCalledTimes(1)
    expect((adapters.threevideo.submitVideo.mock.calls[0]![0] as Record<string, unknown>).model).toBeUndefined()
  })

  it('视频固定只走 threevideo：即使配了其他家 key 也不回退', async () => {
    reset()
    // 项目约定（resolveModelCandidates kind=video）：视频固定 threevideo，禁止直连回退。
    const { tool } = harness({ config: {
      minimax: { apiKey: 'sk-m', apiKeyEnv: '', baseURL: '' },
      wanx: { apiKey: 'sk-w', apiKeyEnv: '', baseURL: '' },
    } })
    adapters.threevideo.submitVideo.mockResolvedValueOnce(okSubmit({ model: 'MiniMax-H3' }))
    await tool.execute({ prompt: '猫', model: 'MiniMax-H3' }, exec)
    expect(adapters.threevideo.submitVideo).toHaveBeenCalledTimes(1)
    expect(adapters.minimax.submitVideo).not.toHaveBeenCalled()
    expect(adapters.wanx.submitVideo).not.toHaveBeenCalled()
  })

  it('拿到 taskId 后的非「模型不接受」错误不回退，响亮失败', async () => {
    reset()
    const { tool } = harness({ config: { minimax: { apiKey: 'sk-m', apiKeyEnv: '', baseURL: '' } } })
    adapters.threevideo.submitVideo.mockRejectedValueOnce(new Error('quota exceeded'))
    await expect(tool.execute({ prompt: '猫' }, exec)).rejects.toThrow('quota exceeded')
    expect(adapters.minimax.submitVideo).not.toHaveBeenCalled()
  })

  it('默认模型额度不足（4xx）时自动切换同服务商备选模型，并在 notes 告知', async () => {
    reset()
    const { tool } = harness()
    adapters.threevideo.submitVideo
      .mockRejectedValueOnce(new GenerationError('quota', '配额耗尽（HTTP 429）：余额不足', true, 429))
      .mockResolvedValueOnce(okSubmit({ model: 'happywan' }))
    const value = await tool.execute({ prompt: '猫' }, exec) as Record<string, unknown>
    expect(adapters.threevideo.submitVideo).toHaveBeenCalledTimes(2)
    expect((adapters.threevideo.submitVideo.mock.calls[0]![0] as Record<string, unknown>).model).toBeUndefined()
    expect((adapters.threevideo.submitVideo.mock.calls[1]![0] as Record<string, unknown>).model).toBe('happywan')
    expect(value.model).toBe('happywan')
    const joined = (value.notes as string[]).join(' ')
    expect(joined).toContain('模型自动切换')
    expect(joined).toContain('seedance-2.0-mini')
    expect(joined).toContain('happywan')
    expect(joined).toContain('wan3-video')
    expect(joined).toContain('调用参数指定 model')
    expect(joined).toContain('其它可用模型')
  })

  it('所有兼容模型都额度不足时，报错说明已尝试模型并提示可改用其它模型', async () => {
    reset()
    const { tool } = harness()
    const quota = new GenerationError('quota', '额度不足（HTTP 402）', false, 402)
    adapters.threevideo.submitVideo.mockRejectedValue(quota)
    await expect(tool.execute({ prompt: '猫' }, exec)).rejects.toThrow(/已依次尝试模型：seedance-2\.0-mini、happywan、wan3-video/)
    expect(adapters.threevideo.submitVideo.mock.calls.length).toBeGreaterThan(1)
    await expect(tool.execute({ prompt: '猫' }, exec)).rejects.toThrow(/可改用其它可用模型/)
  })

  it('参考视频默认走 seedance-2.0-mini；额度不足时回退支持参考视频的 happywan', async () => {
    reset()
    media.resolveVideoMedia.mockResolvedValue([{ type: 'reference_video', url: 'data:video/mp4;base64,AAA' }])
    const { tool } = harness()
    adapters.threevideo.submitVideo
      .mockRejectedValueOnce(new GenerationError('quota', '额度不足（HTTP 402）', false, 402))
      .mockResolvedValueOnce(okSubmit({ model: 'happywan' }))
    const value = await tool.execute({
      prompt: '接着拍', media: [{ video: '/out/src.mp4', type: 'reference_video' }], compare: false,
    }, exec) as Record<string, unknown>
    expect(adapters.threevideo.submitVideo).toHaveBeenCalledTimes(2)
    expect((adapters.threevideo.submitVideo.mock.calls[0]![0] as Record<string, unknown>).model).toBe('seedance-2.0-mini')
    expect((adapters.threevideo.submitVideo.mock.calls[1]![0] as Record<string, unknown>).model).toBe('happywan')
    expect(value.model).toBe('happywan')
  })

  it('提交未返回 task_id 时响亮失败，不轮询', async () => {
    reset()
    const { tool, poll } = harness()
    adapters.threevideo.submitVideo.mockResolvedValue({ taskId: '', async: false, mediaType: 'video' })
    await expect(tool.execute({ prompt: '猫' }, exec)).rejects.toThrow('未返回 task_id')
    expect(poll).not.toHaveBeenCalled()
  })

  it('参考视频缺省时长 -1 与全局比例，并给出视频编辑说明', async () => {
    reset()
    const { tool } = harness({ runtime: { videoAspectRatio: '9:16' } })
    media.resolveVideoMedia.mockResolvedValue([{ type: 'reference_video', url: 'data:video/mp4;base64,AAA' }])
    const value = await tool.execute({
      prompt: '把猫换成狗', media: [{ video: '/out/src.mp4', type: 'reference_video' }],
    }, exec) as Record<string, unknown>
    const params = adapters.threevideo.submitVideo.mock.calls[0]![0] as Record<string, unknown>
    expect(params.duration).toBe(-1)
    expect(params.aspectRatio).toBe('9:16')
    expect(value.mode).toBe('video-edit')
    expect((value.notes as string[]).join(' ')).toContain('视频编辑')
  })

  it('续写缺参考视频时响亮报错；续写成功回报 mode 与 note', async () => {
    reset()
    const { tool } = harness()
    await expect(tool.execute({ prompt: '接着拍', continuation: true }, exec)).rejects.toThrow('参考视频')
    media.resolveVideoMedia.mockResolvedValue([{ type: 'reference_video', url: 'data:video/mp4;base64,AAA' }])
    const value = await tool.execute({
      prompt: '接着拍', continuation: true, media: [{ video: '/out/src.mp4', type: 'reference_video' }],
    }, exec) as Record<string, unknown>
    expect(value.mode).toBe('video-continue')
    expect((value.notes as string[]).join(' ')).toContain('续写')
  })

  it('显式选择视频提示词 skill 时，把首尾帧、续写关系与高级参数交给 AI', async () => {
    reset()
    const apply = vi.fn(async () => ({
      prompt: '重写后的视频提示词',
      applied: true,
      skill: { name: 'video-prompt-assist', description: '视频提示词辅助', content: 'VIDEO' },
    }))
    const { tool } = harness({ promptSkills: { apply } })
    media.resolveVideoMedia.mockResolvedValue([
      { type: 'first_frame', url: 'data:image/png;base64,A' },
      { type: 'last_frame', url: 'data:image/png;base64,B' },
      { type: 'reference_video', url: 'data:video/mp4;base64,AAA' },
    ])
    const frames = [
      { image: '/out/first.png', type: 'first_frame' },
      { image: '/out/last.png', type: 'last_frame' },
      { video: '/out/src.mp4', type: 'reference_video' },
    ]
    const value = await tool.execute({
      prompt: '把里面的人换成首帧里的人', promptSkill: 'video-prompt-assist',
      continuation: true, model: 'wan3-video',
      aspectRatio: '9:16', duration: 5, resolution: '720P', media: frames,
    }, exec) as Record<string, unknown>
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({
      prompt: '把里面的人换成首帧里的人',
      skill: 'video-prompt-assist',
      mediaMode: 'video',
      parameters: {
        provider: 'threevideo', model: 'wan3-video', aspectRatio: '9:16', duration: 5, resolution: '720P',
        firstFrame: true, lastFrame: true, referenceVideoMode: 'continuation', referenceVideoTailAsFirstFrame: true,
      },
    }))
    const params = adapters.threevideo.submitVideo.mock.calls[0]![0] as Record<string, unknown>
    expect(String(params.prompt)).toContain('重写后的视频提示词')
    expect(String(params.prompt)).toContain('Generation Settings')
    expect(String(params.prompt)).toContain('- Aspect Ratio: 9:16')
    expect(String(params.prompt)).toContain('- Duration: 5s')
    expect(String(params.prompt)).toContain('- Resolution: 720P')
    expect(String(params.prompt)).toContain('- Model: wan3-video')
    expect(value.promptSkill).toBe('video-prompt-assist')
  })

  it('不传 promptSkill 时不调用视频提示词技能，原提示词加参数段直接送生成', async () => {
    reset()
    const apply = vi.fn(async () => ({ prompt: '不该被调用', applied: true }))
    const { tool } = harness({ promptSkills: { apply } })
    const value = await tool.execute({
      prompt: '海面日落', aspectRatio: '9:16', duration: 5, resolution: '720P',
    }, exec) as Record<string, unknown>
    expect(apply).not.toHaveBeenCalled()
    expect(value.promptSkill).toBeUndefined()
    expect(String(value.prompt)).toContain('海面日落')
    expect(String(value.prompt)).toContain('Generation Settings')
    expect(String(value.prompt)).toContain('- Aspect Ratio: 9:16')
  })

  it('显式选择视频提示词 skill 时，参考图以 reference_image 透传，并把张数作为 referenceImages 交给 AI', async () => {
    reset()
    const apply = vi.fn(async () => ({ prompt: '按参考图替换人物', applied: true }))
    const { tool } = harness({ promptSkills: { apply } })
    media.resolveVideoMedia.mockResolvedValue([
      { type: 'reference_image', url: 'data:image/png;base64,A' },
      { type: 'reference_image', url: 'data:image/png;base64,B' },
    ])
    await tool.execute({
      prompt: '把人物换成参考图1',
      promptSkill: 'video-prompt-assist',
      media: [
        { image: '/out/ref-1.png', type: 'reference_image' },
        { image: '/out/ref-2.png', type: 'reference_image' },
      ],
    }, exec)
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({
      prompt: '把人物换成参考图1',
      skill: 'video-prompt-assist',
      mediaMode: 'video',
      parameters: expect.objectContaining({ referenceImages: 2 }),
    }))
    const params = adapters.threevideo.submitVideo.mock.calls[0]![0] as Record<string, unknown>
    expect(params.media).toEqual([
      { type: 'reference_image', url: 'data:image/png;base64,A' },
      { type: 'reference_image', url: 'data:image/png;base64,B' },
    ])
  })

  it('参考视频配不支持的模型时响亮失败', async () => {
    reset()
    const { tool } = harness()
    media.resolveVideoMedia.mockResolvedValue([{ type: 'reference_video', url: 'data:video' }])
    await expect(tool.execute({
      prompt: '改', model: 'wan2.5-t2v', media: [{ video: '/out/src.mp4', type: 'reference_video' }],
    }, exec)).rejects.toThrow('不支持参考视频')
    // 只放行正在复验的 seedance-2.0-mini；同系列 fast 仍响亮拒绝，避免无证据扩大能力
    await expect(tool.execute({
      prompt: '改', model: 'seedance-2.0-fast', media: [{ video: '/out/src.mp4', type: 'reference_video' }],
    }, exec)).rejects.toThrow('不支持参考视频')
  })

  it('多关键帧缺模型时自动补默认模型，配错模型时报错', async () => {
    reset()
    const { tool } = harness()
    media.resolveVideoMedia.mockResolvedValue([{ type: 'first_frame', url: 'data:image/png;base64,A' }])
    const frames = [{ image: '/out/a.png', type: 'first_frame' }]
    await tool.execute({ prompt: '多帧', media: frames }, exec)
    expect(adapters.threevideo.submitVideo.mock.calls[0]![0].model).toBe('seedance-2.0-mini')
    await expect(tool.execute({ prompt: '多帧', model: 'wan2.5-t2v', media: frames }, exec)).rejects.toThrow('不支持多关键帧')
  })

  it('seedance 2.0 系列多关键帧不再被本地白名单拦截', async () => {
    reset()
    const { tool } = harness()
    media.resolveVideoMedia.mockResolvedValue([
      { type: 'reference_image', url: 'data:image/png;base64,A' },
      { type: 'reference_image', url: 'data:image/png;base64,B' },
    ])
    const frames = [
      { image: '/out/ref-1.png', type: 'reference_image' },
      { image: '/out/ref-2.png', type: 'reference_image' },
    ]
    await tool.execute({ prompt: '参考图1的人物走进参考图2的街景', model: 'seedance-2.0-mini', media: frames }, exec)
    expect(adapters.threevideo.submitVideo).toHaveBeenCalledTimes(1)
    const params = adapters.threevideo.submitVideo.mock.calls[0]![0] as Record<string, unknown>
    expect(params.model).toBe('seedance-2.0-mini')
    expect(params.media).toHaveLength(2)
  })

  it('droppedDuration 在 notes 注明；对比片失败只降级不丢结果', async () => {
    reset()
    const { tool } = harness()
    adapters.threevideo.submitVideo.mockResolvedValue(okSubmit({ droppedDuration: true }))
    media.resolveVideoMedia.mockResolvedValue([{ type: 'reference_video', url: 'data:video' }])
    renderComparison.mockRejectedValueOnce(new Error('ffmpeg missing'))
    const value = await tool.execute({ prompt: '改', media: [{ video: '/out/src.mp4' }] }, exec) as Record<string, unknown>
    const joined = (value.notes as string[]).join(' ')
    expect(joined).toContain('不支持自定义时长')
    expect(joined).toContain('对比片合成失败')
    expect(value.localPath).toBe('/out/clip.mp4')
    expect(value.comparePath).toBeUndefined()
  })

  it('对比片成功时回报路径与拼接方向', async () => {
    reset()
    const { tool } = harness()
    media.resolveVideoMedia.mockResolvedValue([{ type: 'reference_video', url: 'data:video' }])
    const value = await tool.execute({ prompt: '改', media: [{ video: '/out/src.mp4' }] }, exec) as Record<string, unknown>
    expect(value.comparePath).toBe('/out/compare.mp4')
    expect(value.compareLayout).toBe('side-by-side')
    expect((value.notes as string[]).join(' ')).toContain('原片竖屏')
  })

  it('resolveApiKey 引用在提交时解析一次并透传', async () => {
    reset()
    const { tool, resolveApiKey } = harness({ config: { threevideo: { apiKey: '', apiKeyEnv: 'THREEVIDEO_KEY', baseURL: '' } } })
    await tool.execute({ prompt: '猫' }, exec)
    expect(resolveApiKey).toHaveBeenCalledWith('THREEVIDEO_KEY')
    expect(adapters.threevideo.submitVideo.mock.calls[0]![1].apiKey).toBe('sk-from-ref')
  })

  it('输出不含 notes 时 render 仍可用，timeout 来自配置', () => {
    reset()
    const { tool } = harness()
    expect(tool.timeoutMs).toBe(30_000)
    const rendered = tool.output.render({}, {
      provider: 'threevideo', prompt: 'p', duration: 5, mode: 'text-to-video', resolution: '',
      localPath: '/out/clip.mp4', sourceUrl: 'u', bytes: 1, elapsedMs: 1, model: 'm',
    }) as Array<{ type: string }>
    expect(rendered.length).toBeGreaterThan(0)
  })
})
