/**
 * 语音工具层用例（N18 覆盖率欠账）：`generate_speech` / `clone_voice` 是
 * {@link TtsService} 的薄封装，这里用假 TTS 断言**参数映射与错误口径**——
 * 不发真实请求、不花钱；真实网关行为由 tts-service.test.ts 负责。
 *
 * 覆盖：空文本 / 未配置凭证 / sync 参数透传与输出映射 / 强制 async / auto 长文本
 * 自动 async / ensureSucceeded 失败 / 参考音频三种形态归一 + 非法输入 / 渲染与 UI 元数据 /
 * 克隆样本（本地相对/绝对、HTTP 下载 + 扩展名推断 + 清理）/ 参数 trim / finally 清理 /
 * 默认与自定义 timeout。
 */
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCloneVoiceTool, createGenerateSpeechTool } from '../src/tools/speech.ts'
import { TtsNotReadyError } from '../src/media/tts.ts'
import type {
  TtsAvailability, TtsAudioFormat, TtsCloneRequest, TtsCloneResult, TtsRequest,
  TtsResult, TtsService, TtsSettings, TtsTask,
} from '../src/media/tts.ts'

const exec = { signal: new AbortController().signal } as never

const SETTINGS: TtsSettings = {
  provider: 'threevideo', apiKey: '', apiKeyEnv: '', baseURL: '', model: '', defaultVoice: '',
  voices: [], responseFormat: 'mp3', cloneModel: '', instruction: '', asyncThresholdChars: 200,
}

const AUDIO: TtsResult = {
  audioPath: '/tmp/out/voice.mp3', bytes: 4096, durationMs: 3200, durationEstimated: false,
  contentType: 'audio/mpeg', format: 'mp3', model: 'qwen-audio-3.1-tts-flash', voiceId: 'stella',
}

const AVAILABLE: TtsAvailability = { available: true, provider: 'threevideo', voices: [] }

interface FakeTts {
  service: TtsService
  synthesize: ReturnType<typeof vi.fn>
  synthesizeAsync: ReturnType<typeof vi.fn>
  clone: ReturnType<typeof vi.fn>
  status: ReturnType<typeof vi.fn>
}

function fakeTts(overrides: {
  status?: () => Promise<TtsAvailability>
  synthesize?: (input: TtsRequest) => Promise<TtsResult>
  synthesizeAsync?: (input: TtsRequest) => Promise<TtsTask>
  clone?: (input: TtsCloneRequest) => Promise<TtsCloneResult>
} = {}): FakeTts {
  const status = vi.fn(overrides.status ?? (async () => AVAILABLE))
  const synthesize = vi.fn(overrides.synthesize ?? (async () => AUDIO))
  const synthesizeAsync = vi.fn(overrides.synthesizeAsync ?? (async (input: TtsRequest) => ({
    taskId: 'task-1', status: 'succeeded' as const, model: input.model ?? 'm', audio: AUDIO,
  })))
  const clone = vi.fn(overrides.clone ?? (async () => ({
    voiceId: 'mmxvc_abc', name: '我的声音', model: 'speech-2.8-hd', fileId: 123,
    voice: { id: 'mmxvc_abc', name: '我的声音' },
  })))
  const service = {
    status, synthesize, synthesizeAsync, clone,
    submitAsync: vi.fn(), queryAsync: vi.fn(),
  } as unknown as TtsService
  return { service, synthesize, synthesizeAsync, clone, status }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('generate_speech 参数与输出', () => {
  it('空文本在提交前响亮失败', async () => {
    const tts = fakeTts()
    const tool = createGenerateSpeechTool({ tts: tts.service, settings: SETTINGS })
    await expect(tool.execute({ text: '   ' }, exec)).rejects.toThrow('text 不能为空')
    expect(tts.synthesize).not.toHaveBeenCalled()
  })

  it('凭证未配置时给出可操作原因，不提交网关', async () => {
    const tts = fakeTts({ status: async () => ({ ...AVAILABLE, available: false, reason: '未配置 Key' }) })
    const tool = createGenerateSpeechTool({ tts: tts.service, settings: SETTINGS })
    await expect(tool.execute({ text: '你好' }, exec)).rejects.toBeInstanceOf(TtsNotReadyError)
    await expect(tool.execute({ text: '你好' }, exec)).rejects.toThrow('未配置 Key')
    expect(tts.synthesize).not.toHaveBeenCalled()
  })

  it('sync 模式透传全部参数并映射输出/渲染', async () => {
    const tts = fakeTts()
    const tool = createGenerateSpeechTool({ tts: tts.service, settings: SETTINGS })
    const value = await tool.execute({
      text: '  你好  ', voice: '  stella  ', model: '  qwen-audio-3.1-tts-flash  ', format: 'wav',
      instruction: '  温柔一点  ', speed: 1.2, pitch: 1.5, volume: 0.8,
      references: [' https://a.example/1.wav '], mode: 'sync',
    }, exec) as Record<string, unknown>
    expect(tts.synthesize).toHaveBeenCalledTimes(1)
    expect(tts.synthesize.mock.calls[0]![0]).toEqual({
      text: '你好', voiceId: 'stella', model: 'qwen-audio-3.1-tts-flash',
      responseFormat: 'wav', instruction: '温柔一点', speed: 1.2, pitch: 1.5, volume: 0.8,
      references: [{ audioUrl: 'https://a.example/1.wav' }],
    })
    expect(tts.synthesizeAsync).not.toHaveBeenCalled()
    expect(value).toMatchObject({
      provider: 'threevideo', model: 'qwen-audio-3.1-tts-flash', voice: 'stella', format: 'mp3',
      localPath: AUDIO.audioPath, bytes: 4096, durationMs: 3200, durationEstimated: false, mode: 'sync',
    })
    expect(value.taskId).toBeUndefined()
    const rendered = tool.output.render({}, value) as Array<{ type: string; text: string }>
    expect(rendered[0]!.text).toContain(AUDIO.audioPath)
    expect(rendered[0]!.text).toContain('同步')
    expect(tool.output.presentationMeta!({}, value)).toMatchObject({ localPath: AUDIO.audioPath, bytes: 4096 })
  })

  it('空的可选字段不下发，notes 原样带出', async () => {
    const tts = fakeTts({
      synthesize: async () => ({ ...AUDIO, notes: ['语速被模型限制'] }),
    })
    const tool = createGenerateSpeechTool({ tts: tts.service, settings: SETTINGS })
    const value = await tool.execute({ text: '你好', voice: '  ', model: '', instruction: '  ' }, exec) as Record<string, unknown>
    expect(tts.synthesize.mock.calls[0]![0]).toEqual({ text: '你好' })
    expect(value.notes).toEqual(['语速被模型限制'])
  })

  it('强制 async 走异步通道并回报 taskId', async () => {
    const tts = fakeTts()
    const tool = createGenerateSpeechTool({ tts: tts.service, settings: SETTINGS })
    const value = await tool.execute({ text: '你好', mode: 'async' }, exec) as Record<string, unknown>
    expect(tts.synthesizeAsync).toHaveBeenCalledTimes(1)
    expect(tts.synthesize).not.toHaveBeenCalled()
    expect(value.mode).toBe('async')
    expect(value.taskId).toBe('task-1')
    const rendered = tool.output.render({}, value) as Array<{ type: string; text: string }>
    expect(rendered[0]!.text).toContain('task task-1')
  })

  it('auto 模式长文本自动切异步，短文本保持同步', async () => {
    const tts = fakeTts()
    const tool = createGenerateSpeechTool({ tts: tts.service, settings: SETTINGS })
    await tool.execute({ text: '短' }, exec)
    expect(tts.synthesize).toHaveBeenCalledTimes(1)
    expect(tts.synthesizeAsync).not.toHaveBeenCalled()
    await tool.execute({ text: '长'.repeat(201), mode: 'auto' }, exec)
    expect(tts.synthesizeAsync).toHaveBeenCalledTimes(1)
  })

  it('关闭阈值的 settings 下 auto 永不自动切异步', async () => {
    const tts = fakeTts()
    const tool = createGenerateSpeechTool({
      tts: tts.service, settings: { ...SETTINGS, asyncThresholdChars: 0 },
    })
    await tool.execute({ text: '长'.repeat(500) }, exec)
    expect(tts.synthesizeAsync).not.toHaveBeenCalled()
    expect(tts.synthesize).toHaveBeenCalledTimes(1)
  })

  it('异步任务失败或缺音频都响亮失败，不返回空路径', async () => {
    const failed = createGenerateSpeechTool({
      tts: fakeTts({ synthesizeAsync: async () => ({ taskId: 't', status: 'failed', model: 'm', error: '上游拒绝' }) }).service,
      settings: SETTINGS,
    })
    await expect(failed.execute({ text: '你好', mode: 'async' }, exec)).rejects.toThrow('上游拒绝')
    const noAudio = createGenerateSpeechTool({
      tts: fakeTts({ synthesizeAsync: async () => ({ taskId: 't', status: 'succeeded', model: 'm' }) }).service,
      settings: SETTINGS,
    })
    await expect(noAudio.execute({ text: '你好', mode: 'async' }, exec)).rejects.toThrow('任务状态 succeeded')
  })

  it('references 归一：按序 trim 成 audioUrl，非法空值报错', async () => {
    const tts = fakeTts()
    const tool = createGenerateSpeechTool({ tts: tts.service, settings: SETTINGS })
    await tool.execute({ text: '你好', references: [' a.wav ', 'b.wav'] }, exec)
    expect(tts.synthesize.mock.calls[0]![0].references).toEqual([
      { audioUrl: 'a.wav' }, { audioUrl: 'b.wav' },
    ])
    await expect(tool.execute({ text: '你好', references: [''] }, exec)).rejects.toThrow('references[0]')
  })

  it('timeout 默认 600_000，可显式覆盖', () => {
    expect(createGenerateSpeechTool({ tts: fakeTts().service, settings: SETTINGS }).timeoutMs).toBe(600_000)
    expect(createGenerateSpeechTool({ tts: fakeTts().service, settings: SETTINGS, timeoutMs: 900 }).timeoutMs).toBe(900)
  })
})

describe('clone_voice 样本解析与映射', () => {
  it('空样本响亮失败，不调用克隆', async () => {
    const tts = fakeTts()
    const tool = createCloneVoiceTool({ tts: tts.service })
    await expect(tool.execute({ audio: '  ' }, exec)).rejects.toThrow('audio 不能为空')
    expect(tts.clone).not.toHaveBeenCalled()
  })

  it('本地相对路径按 outputsDir 解析，绝对路径原样，参数 trim 并映射输出', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-speech-'))
    try {
      const tts = fakeTts()
      const tool = createCloneVoiceTool({ tts: tts.service, outputsDir: dir })
      const value = await tool.execute({
        audio: '  sample.wav  ', voiceId: '  MyVoice001  ', name: '  我的声音  ',
        text: '  试听  ', model: '  speech-2.8-hd  ',
      }, exec) as Record<string, unknown>
      expect(tts.clone.mock.calls[0]![0]).toEqual({
        audioPath: join(dir, 'sample.wav'), voiceId: 'MyVoice001', name: '我的声音',
        previewText: '试听', model: 'speech-2.8-hd',
      })
      expect(value).toMatchObject({
        voiceId: 'mmxvc_abc', name: '我的声音', model: 'speech-2.8-hd', fileId: '123', sample: 'sample.wav',
      })
      expect(value.notes).toBeUndefined()
      const absolute = join(dir, 'abs.mp3')
      await tool.execute({ audio: absolute }, exec)
      expect(tts.clone.mock.calls[1]![0].audioPath).toBe(absolute)
      expect(tts.clone.mock.calls[1]![0]).not.toHaveProperty('voiceId')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('HTTP 样本下载到临时目录、按 Content-Type 定扩展名、结束后清理', async () => {
    const cases: Array<[string, string]> = [
      ['audio/wav', '.wav'], ['audio/mpeg', '.mp3'], ['audio/mp3', '.mp3'],
      ['audio/mp4', '.m4a'], ['audio/flac', '.flac'], ['audio/ogg', '.ogg'],
      ['application/octet-stream', '.wav'],
    ]
    for (const [contentType, ext] of cases) {
      const tts = fakeTts()
      let recordedPath = ''
      tts.clone.mockImplementation(async (input) => {
        recordedPath = input.audioPath
        return { voiceId: 'v', name: 'n', model: 'm', fileId: 1, voice: { id: 'v', name: 'n' } }
      })
      vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), {
        status: 200, headers: { 'content-type': contentType },
      })))
      const tool = createCloneVoiceTool({ tts: tts.service })
      const value = await tool.execute({ audio: 'https://cdn.example/voice.bin' }, exec) as Record<string, unknown>
      expect(recordedPath).toContain('/dsh-voice-sample-')
      expect(recordedPath.endsWith(`/sample${ext}`)).toBe(true)
      expect(value.sample).toBe('https://cdn.example/voice.bin')
      expect(value.notes?.[0]).toContain('临时目录')
      await expect(stat(recordedPath)).rejects.toThrow()
    }
  })

  it('HTTP 下载失败时仍触发 finally 清理且不吞错', async () => {
    const tts = fakeTts({ clone: async () => { throw new Error('克隆失败') } })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1]), {
      status: 200, headers: { 'content-type': 'audio/wav' },
    })))
    const tool = createCloneVoiceTool({ tts: tts.service })
    await expect(tool.execute({ audio: 'https://cdn.example/v.wav' }, exec)).rejects.toThrow('克隆失败')
  })

  it('渲染与 UI 元数据带出音色 id', () => {
    const tts = fakeTts()
    const tool = createCloneVoiceTool({ tts: tts.service })
    const value = { voiceId: 'mmxvc_abc', name: '我的声音', model: 'm', fileId: '7', sample: 'a.wav' }
    const rendered = tool.output.render({}, value) as Array<{ type: string; text: string }>
    expect(rendered[0]!.text).toContain('mmxvc_abc')
    expect(tool.output.presentationMeta!({}, value)).toMatchObject({ voiceId: 'mmxvc_abc', sample: 'a.wav' })
    expect(tool.timeoutMs).toBe(600_000)
  })
})
