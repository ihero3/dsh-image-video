/**
 * 语音转写（ASR）契约测试：`vi.stubGlobal` 拦截 fetch，不发真实请求。
 *
 * 重点不是"能转"，而是三种「不能装作能转」的情形：
 * 1. 端点只回全文、没有分段时间码 → 绝不编时间码；
 * 2. 端点不认 `verbose_json` → 退回 `json` 只重试一次，并如实记录；
 * 3. 鉴权/配额/5xx → 原样抛出，不重试（按音频时长计费）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AsrNotReadyError, MAX_ASR_UPLOAD_BYTES, asrMimeFromPath, createAsrService, effectiveAsrLanguage,
  effectiveAsrModel, explainAsrUpstreamError, extractAudioForAsr, parseTranscription,
} from '../src/media/asr.ts'
import type { AsrSettings } from '../src/media/asr.ts'
import { GenerationError } from '../src/http-client.ts'

const BASE = 'https://gateway.test/v1'
const SETTINGS: AsrSettings = {
  apiKey: '', apiKeyEnv: '', baseURL: '', model: '', language: '',
}

interface Call { url: string; method: string; headers: Record<string, string>; form?: FormData }

/** 拦截 fetch：按顺序吐出给定响应（最后一条重复使用）。 */
function stubFetch(...responses: Array<{ body: unknown; status?: number; headers?: Record<string, string> }>): Call[] {
  const calls: Call[] = []
  let index = 0
  vi.stubGlobal('fetch', async (url: URL | string, init: RequestInit = {}) => {
    calls.push({
      url: String(url),
      method: init.method ?? 'GET',
      headers: (init.headers ?? {}) as Record<string, string>,
      ...init.body instanceof FormData ? { form: init.body } : {},
    })
    const current = responses[Math.min(index, responses.length - 1)]!
    index += 1
    const status = current.status ?? 200
    return new Response(JSON.stringify(current.body), {
      status,
      headers: { 'Content-Type': 'application/json', ...current.headers },
    })
  })
  return calls
}

const dirs: string[] = []
afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

async function temp(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-asr-'))
  dirs.push(directory)
  return directory
}

function service(overrides: Partial<AsrSettings> = {}, credentials: () => Promise<{ apiKey: string; baseURL: string }> = async () => ({ apiKey: 'sk-test', baseURL: BASE })) {
  return createAsrService({
    settings: { ...SETTINGS, ...overrides },
    timeoutMs: 5_000,
    retryTimes: 0,
    resolveCredentials: credentials,
    readFile: async () => new Uint8Array([1, 2, 3, 4]),
  })
}

describe('转写：POST /audio/transcriptions', () => {
  it('verbose_json 的分段时间码 → 毫秒字幕 + SRT 往返可解析', async () => {
    const calls = stubFetch({
      body: {
        text: ' 今天下午三点开会。 请准时参加。',
        language: 'zh',
        duration: 3.5,
        segments: [
          { id: 0, start: 0, end: 1.25, text: ' 今天下午三点开会。' },
          { id: 1, start: 1.25, end: 3.5, text: '请准时参加。' },
        ],
      },
    })
    const result = await service({ model: 'whisper-1', language: 'zh' }).transcribe({ filePath: '/tmp/x.wav' })

    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe(`${BASE}/audio/transcriptions`)
    expect(calls[0]!.method).toBe('POST')
    expect(calls[0]!.headers.Authorization).toBe('Bearer sk-test')
    // 不设 Content-Type：必须让 fetch 自己按 boundary 编码
    expect(calls[0]!.headers['Content-Type']).toBeUndefined()
    expect(calls[0]!.form?.get('model')).toBe('whisper-1')
    expect(calls[0]!.form?.get('language')).toBe('zh')
    expect(calls[0]!.form?.get('response_format')).toBe('verbose_json')

    expect(result.cues).toEqual([
      { index: 1, startMs: 0, endMs: 1250, text: '今天下午三点开会。' },
      { index: 2, startMs: 1250, endMs: 3500, text: '请准时参加。' },
    ])
    expect(result.language).toBe('zh')
    expect(result.durationMs).toBe(3500)
    expect(result.model).toBe('whisper-1')
    expect(result.notes).toBeUndefined()
    // SRT 是给现有导入链路直接吃的，必须能被解析回同样的时间码
    expect(result.srt).toContain('00:00:00,000 --> 00:00:01,250')
    expect(result.srt).toContain('00:00:01,250 --> 00:00:03,500')
  })

  it('端点只回全文没有分段 → cues 为空、SRT 为空，并如实说明（绝不编时间码）', async () => {
    stubFetch({ body: { text: '整段口播的文字' } })
    const result = await service().transcribe({ filePath: '/tmp/x.mp3' })
    expect(result.cues).toEqual([])
    expect(result.srt).toBe('')
    expect(result.text).toBe('整段口播的文字')
    expect(result.notes?.[0]).toContain('没有返回分段时间码')
  })

  it('零长度/倒序/空文本的分段被丢掉，其余保留', async () => {
    stubFetch({
      body: {
        segments: [
          { start: 0, end: 0, text: '零长度' },
          { start: 5, end: 4, text: '倒序' },
          { start: 2, end: 3, text: '   ' },
          { start: 3, end: 4.5, text: ' 正常一句 ' },
        ],
      },
    })
    const result = await service().transcribe({ filePath: '/tmp/x.wav' })
    expect(result.cues).toEqual([{ index: 1, startMs: 3000, endMs: 4500, text: '正常一句' }])
    // 没有全文时用分段拼
    expect(result.text).toBe('正常一句')
  })

  it('端点不认 verbose_json（400）→ 退回 json 重试一次，并记录降级', async () => {
    const calls = stubFetch(
      { status: 400, body: { error: { message: 'unsupported response_format: verbose_json' } } },
      { body: { text: '只有全文' } },
    )
    const result = await service().transcribe({ filePath: '/tmp/x.wav' })
    expect(calls).toHaveLength(2)
    expect(calls[0]!.form?.get('response_format')).toBe('verbose_json')
    expect(calls[1]!.form?.get('response_format')).toBe('json')
    expect(result.notes?.[0]).toContain('不支持 response_format=verbose_json')
    expect(result.cues).toEqual([])
  })

  it('5xx 不重试（按音频时长计费），502 给出上游故障的明确报错且保留服务端原文', async () => {
    const calls = stubFetch({ status: 502, body: { error: { message: 'Audio file request failed' } } })
    await expect(service().transcribe({ filePath: '/tmp/x.wav' }))
      .rejects.toThrow(/502.*上游服务不可用.*不会自动重试.*Audio file request failed/)
    expect(calls).toHaveLength(1)
    // 502 不是格式问题，不该被"退回 json"逻辑吞掉
    expect(calls[0]!.form?.get('response_format')).toBe('verbose_json')
  })

  it('500/503 同样给出上游故障说明但不重试', async () => {
    for (const status of [500, 503]) {
      const calls = stubFetch({ status, body: { error: { message: 'boom' } } })
      await expect(service().transcribe({ filePath: '/tmp/x.wav' }))
        .rejects.toThrow(new RegExp(`HTTP ${status}.*上游故障.*boom`))
      expect(calls).toHaveLength(1)
    }
  })

  it('非 5xx 错误不被包装成「上游故障」（401 保留 key 提示）', async () => {
    stubFetch({ status: 401, body: { error: { message: 'invalid api key' } } })
    const caught = await service().transcribe({ filePath: '/tmp/x.wav' }).catch(error => error)
    expect(caught).toBeInstanceOf(Error)
    expect(caught.message).toMatch(/鉴权失败/)
    expect(caught.message).not.toMatch(/上游故障/)
  })

  it('502 带上网关 X-Request-Id，报错里给单号便于提工单（实测 threevideo 就是这种 502）', async () => {
    const calls = stubFetch({
      status: 502,
      body: { error: { message: 'Audio file request failed' } },
      headers: { 'X-Request-Id': 'c19db781-e34f-434e-89a6-59849d3e0fe3' },
    })
    const caught = await service().transcribe({ filePath: '/tmp/x.wav' }).catch(error => error) as GenerationError
    expect(calls).toHaveLength(1)
    expect(caught.requestId).toBe('c19db781-e34f-434e-89a6-59849d3e0fe3')
    expect(caught.message).toContain('网关请求号（X-Request-Id）：c19db781-e34f-434e-89a6-59849d3e0fe3')
    // 「换任何 model 都同样 502」这条实测结论要出现在提示里，避免用户反复换模型
    expect(caught.message).toMatch(/几十毫秒|转写通道未配置/)
  })

  it('explainAsrUpstreamError：非 GenerationError 与 4xx 原样返回，5xx 保留 status/code 且标不可重试', () => {
    expect(explainAsrUpstreamError(new Error('plain'))).toBeInstanceOf(Error)
    const notReady = new AsrNotReadyError('no key')
    expect(explainAsrUpstreamError(notReady)).toBe(notReady)
    const e400 = new GenerationError('task', 'bad format', false, 400)
    expect(explainAsrUpstreamError(e400)).toBe(e400)
    const e502 = new GenerationError('network', 'gateway err', true, 502, undefined, 'GW_502', 'rid-1')
    const wrapped = explainAsrUpstreamError(e502) as GenerationError
    expect(wrapped).toBeInstanceOf(GenerationError)
    expect(wrapped.status).toBe(502)
    expect(wrapped.code).toBe('GW_502')
    expect(wrapped.retryable).toBe(false)
    expect(wrapped.requestId).toBe('rid-1')
    expect(wrapped.message).toMatch(/上游服务不可用.*gateway err/)
    expect(wrapped.message).toContain('X-Request-Id）：rid-1')
  })

  it('401 归类为鉴权错误，提示指到 key 配置', async () => {
    stubFetch({ status: 401, body: { error: { message: 'invalid api key' } } })
    await expect(service().transcribe({ filePath: '/tmp/x.wav' })).rejects.toThrow(/鉴权失败|401/)
  })

  it('空文件与超过上传上限都在发请求前就拒绝', async () => {
    const calls = stubFetch({ body: { text: '不该走到这里' } })
    const empty = createAsrService({
      settings: SETTINGS, timeoutMs: 1_000, retryTimes: 0,
      resolveCredentials: async () => ({ apiKey: 'k', baseURL: BASE }),
      readFile: async () => new Uint8Array(),
    })
    await expect(empty.transcribe({ filePath: '/tmp/empty.wav' })).rejects.toThrow(/音频文件是空的/)

    const big = createAsrService({
      settings: SETTINGS, timeoutMs: 1_000, retryTimes: 0,
      resolveCredentials: async () => ({ apiKey: 'k', baseURL: BASE }),
      readFile: async () => new Uint8Array(MAX_ASR_UPLOAD_BYTES + 1),
    })
    await expect(big.transcribe({ filePath: '/tmp/big.wav' })).rejects.toThrow(/超过上传上限/)
    expect(calls).toHaveLength(0)
  })

  it('拿不到凭证时 status 如实报不可用，transcribe 抛 asr/not-ready', async () => {
    const broken = service({}, async () => { throw new Error('未登录') })
    const status = await broken.status()
    expect(status.available).toBe(false)
    expect(status.reason).toContain('未登录')
    await expect(broken.transcribe({ filePath: '/tmp/x.wav' })).rejects.toBeInstanceOf(AsrNotReadyError)
  })

  it('生效模型/语言：调用参数 > 配置 > 内置默认', () => {
    expect(effectiveAsrModel(undefined)).toBe('whisper-1')
    expect(effectiveAsrModel({ ...SETTINGS, model: 'asr-large' })).toBe('asr-large')
    expect(effectiveAsrModel({ ...SETTINGS, model: 'asr-large' }, 'other')).toBe('other')
    expect(effectiveAsrLanguage(undefined)).toBe('')
    expect(effectiveAsrLanguage({ ...SETTINGS, language: 'zh' })).toBe('zh')
    expect(effectiveAsrLanguage({ ...SETTINGS, language: 'zh' }, 'en')).toBe('en')
    expect(asrMimeFromPath('/a/b.wav')).toBe('audio/wav')
    expect(asrMimeFromPath('/a/b.MP3')).toBe('audio/mpeg')
    expect(asrMimeFromPath('/a/b.unknown')).toBe('application/octet-stream')
  })

  it('parseTranscription 容忍 { result: {...} } 包一层，非对象则报任务级错误', () => {
    const wrapped = parseTranscription({ result: { text: '包了一层', segments: [{ start: 0, end: 1, text: '包了一层' }] } })
    expect(wrapped.text).toBe('包了一层')
    expect(wrapped.cues).toHaveLength(1)
    expect(() => parseTranscription('<html>502 Bad Gateway</html>')).toThrow(/不是 JSON 对象/)
  })
})

describe('抽音轨（extractAudioForAsr）', () => {
  it('固定输出 16k 单声道 wav，cleanup 删掉临时文件', async () => {
    const dir = await temp()
    const seen: string[][] = []
    const result = await extractAudioForAsr({
      ffmpegPath: 'ffmpeg',
      sourcePath: '/out/clip.mp4',
      tmpDir: dir,
      run: async (file, args) => {
        expect(file).toBe('ffmpeg')
        seen.push([...args])
        // 模拟 ffmpeg 真的写出文件
        await writeFile(args.at(-1) as string, 'RIFF')
        return { code: 0, stdout: '', stderr: '' }
      },
    })
    expect(seen[0]).toEqual([
      '-y', '-v', 'error', '-i', '/out/clip.mp4',
      '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le',
      result.audioPath,
    ])
    expect(result.audioPath.endsWith('.wav')).toBe(true)
    expect((await readFile(result.audioPath, 'utf8'))).toBe('RIFF')
    await result.cleanup()
    await expect(readFile(result.audioPath)).rejects.toThrow()
  })

  it('ffmpeg 失败时抛带 stderr 尾部的可操作错误', async () => {
    await expect(extractAudioForAsr({
      ffmpegPath: 'ffmpeg',
      sourcePath: '/out/silent.mp4',
      tmpDir: tmpdir(),
      run: async () => ({ code: 1, stdout: '', stderr: 'clip.mp4: Output file does not contain any stream' }),
    })).rejects.toThrow(/抽音轨失败.*Output file does not contain any stream/)
  })
})
