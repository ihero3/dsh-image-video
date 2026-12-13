/**
 * 语音转写（ASR）：把音频里的口播转成带时间码的字幕（`P1-6` 的转写那一半）。
 *
 * 网关契约（与 `media/tts.ts` 同一族、OpenAI 兼容）：
 * - `POST {base}/audio/transcriptions` —— multipart，字段 `file` / `model` /
 *   `language` / `response_format`；`response_format=verbose_json` 时返回
 *   `{ text, language, duration, segments: [{ start, end, text }] }`，`start/end` 是**秒**（浮点）。
 *
 * 设计口径（与生图/生视频/语音一致）：
 * 1. **绝不伪造时间码**。服务端只回全文（没有 `segments`）时，`cues` 为空、`text` 照给，
 *    并附一条 `notes` 说明原因——让上层决定是「只显示全文」还是「拒绝导入字幕轨」。
 *    编造一条 0 到总时长的字幕会让后续「删这句」把整段口播一起删掉。
 * 2. **不自动重试**。转写按音频时长计费，请求抵达上游就可能已计费；超时/断连如实失败。
 *    唯一例外是 `response_format` 不被支持（400）：那次请求没产出任何结果，退回 `json` 重试一次。
 * 3. 凭证优先级与 TTS 一致：`asr` 段 → 激活的生成服务商，用户通常只有一把 Key。
 *
 * @module dsh-image-video/media/asr
 */

import { basename, extname, join } from 'node:path'
import { readFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { GenerationError, requestMultipart } from '../http-client.ts'
import { serializeSrt } from '../workbench/srt.ts'
import type { SrtCue } from '../workbench/srt.ts'

/** 默认转写模型（OpenAI 兼容端点通用名）。 */
export const DEFAULT_ASR_MODEL = 'whisper-1'

/**
 * 单次上传字节上限。OpenAI 兼容端点普遍限制 25MB；
 * 视频请先抽音轨（`extractAudioForAsr`），16k 单声道 wav 每分钟约 1.9MB。
 */
export const MAX_ASR_UPLOAD_BYTES = 25 * 1024 * 1024

/** 插件配置里的 `asr` 段（字段与 schema 输出一一对应）。 */
export interface AsrSettings {
  readonly apiKey: string
  readonly apiKeyEnv: string
  readonly baseURL: string
  readonly model: string
  /** 语言代码（`zh` / `en` / …）；空 = 让服务端自动识别。 */
  readonly language: string
}

/** 一次转写请求。 */
export interface AsrRequest {
  /** 本地音频路径（宿主已做路径边界校验）。 */
  readonly filePath: string
  readonly language?: string
  readonly model?: string
  /** 提示词（专有名词纠错用；空 = 不发该字段）。 */
  readonly prompt?: string
  readonly signal?: AbortSignal
}

/** 一次转写结果。 */
export interface AsrResult {
  /** 全文（服务端给的原文，可能为空串）。 */
  readonly text: string
  /** 带时间码的字幕；`[]` 表示服务端没给分段（见 `notes`）。 */
  readonly cues: readonly SrtCue[]
  /** 由 `cues` 序列化出的 SRT；`cues` 为空时是空串。 */
  readonly srt: string
  readonly language?: string
  /** 音频时长（服务端回传，仅作参考，不参与计算）。 */
  readonly durationMs?: number
  readonly model: string
  /** 如实告知的降级/缺失情况。 */
  readonly notes?: readonly string[]
}

/** 转写未配置/凭证缺失时的可操作错误（机器码 `asr/not-ready`）。 */
export class AsrNotReadyError extends Error {
  readonly code = 'asr/not-ready'
  constructor(reason: string) {
    super(`语音转写还不可用：${reason}`)
    this.name = 'AsrNotReadyError'
  }
}

/** 服务层向界面暴露的可用性视图。 */
export interface AsrAvailability {
  readonly available: boolean
  readonly reason?: string
  readonly model?: string
  readonly baseURL?: string
  readonly language?: string
}

/** 转写服务：宿主/界面共用的唯一入口。 */
export interface AsrService {
  status(): Promise<AsrAvailability>
  transcribe(input: AsrRequest): Promise<AsrResult>
}

export interface AsrServiceOptions {
  readonly settings: AsrSettings | undefined
  readonly timeoutMs: number
  readonly retryTimes: number
  /** 解析凭证与端点（`asr` 段优先，回落激活服务商）。 */
  readonly resolveCredentials: () => Promise<{ readonly apiKey: string; readonly baseURL: string }>
  /** 读文件字节（测试注入；默认 `fs.readFile`）。 */
  readonly readFile?: (path: string) => Promise<Uint8Array>
}

/** 生效模型：调用参数 > 配置 > 内置默认。 */
export function effectiveAsrModel(settings: AsrSettings | undefined, requested?: string): string {
  return (requested ?? '').trim() || (settings?.model ?? '').trim() || DEFAULT_ASR_MODEL
}

/** 生效语言：调用参数 > 配置 > 空（自动识别）。 */
export function effectiveAsrLanguage(settings: AsrSettings | undefined, requested?: string): string {
  return (requested ?? '').trim() || (settings?.language ?? '').trim()
}

/** 上传时的 MIME：按扩展名猜，猜不到按 `application/octet-stream`（服务端按内容判）。 */
export function asrMimeFromPath(path: string): string {
  switch (extname(path).toLowerCase()) {
    case '.wav': return 'audio/wav'
    case '.mp3': return 'audio/mpeg'
    case '.m4a':
    case '.mp4': return 'audio/mp4'
    case '.flac': return 'audio/flac'
    case '.ogg':
    case '.opus': return 'audio/ogg'
    case '.webm': return 'audio/webm'
    case '.aac': return 'audio/aac'
    default: return 'application/octet-stream'
  }
}

/**
 * 把 OpenAI 兼容的转写响应解析成字幕。
 *
 * 容忍三种形态：`segments` 数组（标准 verbose_json）、只有 `text`、以及
 * `{ result: {...} }` 包一层（部分网关写法）。**不做时间码猜测**。
 * @param data - 响应体（JSON 解析后的值）。
 * @returns 全文、字幕与需如实告知的说明。
 * @throws {GenerationError} 响应不是对象时的任务级错误。
 */
export function parseTranscription(data: unknown): {
  text: string
  cues: SrtCue[]
  language?: string
  durationMs?: number
  notes: string[]
} {
  const notes: string[] = []
  const root = (typeof data === 'object' && data !== null ? data : undefined) as Record<string, unknown> | undefined
  const payload = root !== undefined && typeof root.result === 'object' && root.result !== null
    ? root.result as Record<string, unknown>
    : root
  if (payload === undefined) {
    throw new GenerationError('task', '转写响应不是 JSON 对象：端点可能返回了 HTML 错误页或空响应', false)
  }

  const rawText = typeof payload.text === 'string' ? payload.text : ''
  const language = typeof payload.language === 'string' && payload.language !== '' ? payload.language : undefined
  const durationMs = typeof payload.duration === 'number' && Number.isFinite(payload.duration) && payload.duration > 0
    ? Math.round(payload.duration * 1000)
    : undefined

  const cues: SrtCue[] = []
  const rawSegments = Array.isArray(payload.segments) ? payload.segments : []
  for (const item of rawSegments) {
    if (typeof item !== 'object' || item === null) continue
    const segment = item as Record<string, unknown>
    const start = typeof segment.start === 'number' && Number.isFinite(segment.start) ? segment.start : undefined
    const end = typeof segment.end === 'number' && Number.isFinite(segment.end) ? segment.end : undefined
    const text = typeof segment.text === 'string' ? segment.text.trim() : ''
    if (start === undefined || end === undefined || text === '') continue
    // 零长度/倒序的分段直接丢（不是夹到 1ms）：这类分段在字幕轨上会变成一条闪现字幕，
    // 保留它只会让「按句删」多出一个删不掉的 1ms 残片
    if (end <= start) continue
    const startMs = Math.max(0, Math.round(start * 1000))
    // 四舍五入后可能塌成同一毫秒，兜到至少 1ms
    const endMs = Math.max(startMs + 1, Math.round(end * 1000))
    cues.push({ index: cues.length + 1, startMs, endMs, text })
  }

  if (rawSegments.length > 0 && cues.length === 0) {
    notes.push('服务端返回的分段没有可用的时间码或文本，已全部跳过')
  }
  if (cues.length === 0) {
    notes.push('服务端没有返回分段时间码：只能拿到全文，无法直接生成字幕轨'
      + '（需要 response_format=verbose_json 且端点支持分段）')
  }
  const text = rawText.trim() !== '' ? rawText : cues.map(cue => cue.text).join(' ')
  if (text.trim() === '' && cues.length === 0) {
    notes.push('转写结果为空：确认这段音频里确实有人声')
  }
  return {
    text,
    cues,
    ...language === undefined ? {} : { language },
    ...durationMs === undefined ? {} : { durationMs },
    notes,
  }
}

/**
 * 把上游 5xx（尤其 502 Bad Gateway）包装成可操作的报错。
 *
 * 只改文案，**不改分类与状态码**：5xx 仍属「提交状态未知」，插件绝不自动重试
 * （转写按时长计费，重试可能重复扣费，见文件头口径 2 与 http-client 的
 * `isUnknownSubmitStateError`）。让用户一眼看出这是上游网关故障而非本地配置问题，
 * 并知道下一步：稍后手动重试 / 确认服务商端点状态 / 换一个可用 baseURL。
 * 非 5xx（401、400 等）原样返回，各自的专门提示已足够。
 */
export function explainAsrUpstreamError(error: unknown): unknown {
  if (!(error instanceof GenerationError)) return error
  const status = error.status
  if (status === undefined || status < 500) return error
  const hint = status === 502
    ? '语音转写网关当前返回 HTTP 502（上游服务不可用），这不是本地配置问题：'
    : `语音转写服务返回 HTTP ${status}（上游故障）：`
  const guidance = status === 502
    ? '转写按音频时长计费且 502 属「提交状态未知」，插件不会自动重试，以免重复扣费或掩盖故障；'
      + '可稍后手动重试、在服务商后台确认转写端点状态，或换一个可用的 baseURL。'
      + '若换任何 model 都是同样 502、且几十毫秒内就返回，说明网关侧转写通道未配置（实测 threevideo 即如此），'
      + '需联系服务商开通转写能力——把下面的网关请求号一并给对方可加速定位。'
    : '插件不会自动重试（按时长计费），请稍后手动重试或检查服务商状态。'
  const rid = error.requestId === undefined ? '' : `网关请求号（X-Request-Id）：${error.requestId}。`
  return new GenerationError(
    error.kind,
    `${hint}${guidance}${rid}服务端原文：${error.message}`,
    false,
    status,
    error.retryAfterMs,
    error.code,
    error.requestId,
  )
}

/** 转写服务工厂。 */
export function createAsrService(options: AsrServiceOptions): AsrService {
  const { settings, timeoutMs } = options
  const read = options.readFile ?? (async (path: string) => readFile(path))

  /** 解析凭证；缺凭证时抛带机器码的可操作错误。 */
  async function credentials(): Promise<{ apiKey: string; baseURL: string }> {
    try {
      const creds = await options.resolveCredentials()
      if (creds.apiKey.trim() === '') throw new Error('API Key 为空')
      return { apiKey: creds.apiKey, baseURL: creds.baseURL.replace(/\/+$/, '') }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw new AsrNotReadyError(
        `${detail}。请在「连接服务」里登录网关账号，或为 asr.apiKey / threevideo.apiKey 配置 Key`,
      )
    }
  }

  return {
    async status(): Promise<AsrAvailability> {
      try {
        const creds = await credentials()
        return {
          available: true,
          model: effectiveAsrModel(settings),
          baseURL: creds.baseURL,
          ...effectiveAsrLanguage(settings) === '' ? {} : { language: effectiveAsrLanguage(settings) },
        }
      } catch (error) {
        return { available: false, reason: error instanceof Error ? error.message : String(error) }
      }
    },

    async transcribe(input: AsrRequest): Promise<AsrResult> {
      const creds = await credentials()
      const model = effectiveAsrModel(settings, input.model)
      const language = effectiveAsrLanguage(settings, input.language)
      const bytes = await read(input.filePath)
      if (bytes.byteLength === 0) throw new GenerationError('task', `音频文件是空的：${basename(input.filePath)}`, false)
      if (bytes.byteLength > MAX_ASR_UPLOAD_BYTES) {
        throw new GenerationError(
          'task',
          `音频超过上传上限（${Math.round(MAX_ASR_UPLOAD_BYTES / 1024 / 1024)}MB，当前 `
          + `${(bytes.byteLength / 1024 / 1024).toFixed(1)}MB）：先用 ffmpeg 抽音轨再转写`,
          false,
        )
      }

      /** 组一次表单（`response_format` 是唯一会变的字段）。 */
      const buildForm = (format: 'verbose_json' | 'json'): FormData => {
        const form = new FormData()
        // 文件名带上原扩展名：端点按扩展名判容器格式
        form.append('file', new Blob([bytes], { type: asrMimeFromPath(input.filePath) }), basename(input.filePath))
        form.append('model', model)
        form.append('response_format', format)
        if (language !== '') form.append('language', language)
        if (input.prompt !== undefined && input.prompt.trim() !== '') form.append('prompt', input.prompt.trim())
        return form
      }

      const notes: string[] = []
      const send = async (format: 'verbose_json' | 'json'): Promise<unknown> => {
        const result = await requestMultipart({
          url: `${creds.baseURL}/audio/transcriptions`,
          // 不设 Content-Type：让 fetch 按 boundary 自己编码
          headers: { 'Authorization': `Bearer ${creds.apiKey}` },
          form: buildForm(format),
          timeoutMs,
          // 转写按时长计费，不自动重试（见文件头口径 2）
          retryTimes: 0,
          ...input.signal === undefined ? {} : { signal: input.signal },
        })
        return result.data
      }

      let data: unknown
      try {
        data = await send('verbose_json')
      } catch (error) {
        // 端点不认 verbose_json：这次没产出结果，退回 json 重试一次（不重复计费）
        const rejected = error instanceof GenerationError
          && error.status === 400
          && /response_format|verbose/i.test(error.message)
        if (!rejected) throw explainAsrUpstreamError(error)
        notes.push('端点不支持 response_format=verbose_json，已退回 json（大概率拿不到分段时间码）')
        try {
          data = await send('json')
        } catch (retryError) {
          throw explainAsrUpstreamError(retryError)
        }
      }

      const parsed = parseTranscription(data)
      const allNotes = [...notes, ...parsed.notes]
      return {
        text: parsed.text,
        cues: parsed.cues,
        srt: parsed.cues.length === 0 ? '' : serializeSrt(parsed.cues),
        model,
        ...parsed.language === undefined ? {} : { language: parsed.language },
        ...parsed.durationMs === undefined ? {} : { durationMs: parsed.durationMs },
        ...allNotes.length === 0 ? {} : { notes: allNotes },
      }
    },
  }
}

/** 抽音轨用的命令执行器（与 `media/ffmpeg.ts` 的 `RunCommand` 同形，便于注入）。 */
export type AsrRunCommand = (file: string, args: readonly string[]) => Promise<{ code: number; stdout: string; stderr: string }>

const defaultAsrRun: AsrRunCommand = (file, args) => new Promise(resolve => {
  execFile(file, [...args], { timeout: 180_000 }, (error, stdout, stderr) => {
    const code = error === null ? 0 : typeof (error as { code?: unknown }).code === 'number'
      ? (error as { code: number }).code
      : 1
    resolve({ code, stdout: stdout ?? '', stderr: stderr ?? '' })
  })
})

/**
 * 把任意音视频抽成**转写用的 16k 单声道 wav**。
 *
 * 为什么一定要抽：视频原文件动辄上百 MB，超过端点 25MB 上限；而转写只关心人声，
 * 16k 单声道已经超过 whisper 的输入采样率，再高只是白传。每分钟约 1.9MB。
 * @param options.ffmpegPath - 已探测到的 ffmpeg（宿主里不保证在 PATH 上）。
 * @param options.sourcePath - 源音视频绝对路径。
 * @param options.run - 命令执行器（测试注入）。
 * @param options.tmpDir - 临时目录（默认系统临时目录）。
 * @returns 临时 wav 路径与清理回调（调用方务必 `finally` 里清）。
 * @throws {GenerationError} ffmpeg 执行失败时带 stderr 尾部，便于定位坏文件。
 */
export async function extractAudioForAsr(options: {
  ffmpegPath: string
  sourcePath: string
  run?: AsrRunCommand
  tmpDir?: string
}): Promise<{ audioPath: string; cleanup: () => Promise<void> }> {
  const run = options.run ?? defaultAsrRun
  const dir = options.tmpDir ?? tmpdir()
  const audioPath = join(dir, `dsh-asr-${randomBytes(6).toString('hex')}.wav`)
  const result = await run(options.ffmpegPath, [
    '-y', '-v', 'error', '-i', options.sourcePath,
    '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le',
    audioPath,
  ])
  if (result.code !== 0) {
    const tail = result.stderr.trim().split('\n').slice(-3).join(' / ')
    throw new GenerationError(
      'task',
      `抽音轨失败（ffmpeg 退出码 ${result.code}）：${tail || '没有输出'}`
      + '。确认这个文件里确实有音轨（纯画面素材转写不出东西）',
      false,
    )
  }
  return { audioPath, cleanup: async () => { await unlink(audioPath).catch(() => {}) } }
}
