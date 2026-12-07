/**
 * `media/transcribe` 的文本后处理接线（`P1-6`）。
 *
 * 用 mock 隔离 ffmpeg 抽音轨与 ASR 网关，只钉住宿主这一层的契约：
 * 开关透传、原文/原始时间码保留、notes 合并、默认不传时零影响。
 */
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const probeFfmpeg = vi.fn(async () => ({ available: true, path: '/fake/ffmpeg' }))
const transcribe = vi.fn(async () => ({
  text: '這是一個test，',
  cues: [
    { index: 1, startMs: 0, endMs: 1000, text: '這是第一句。' },
    { index: 2, startMs: 1000, endMs: 2000, text: '這是第二句。' },
  ],
  srt: 'x',
  model: 'whisper-1',
  notes: ['上游说明'],
}))

vi.mock('../src/media/ffmpeg.ts', async () => {
  const actual = await vi.importActual<typeof import('../src/media/ffmpeg.ts')>('../src/media/ffmpeg.ts')
  return { ...actual, probeFfmpeg: (...args: unknown[]) => probeFfmpeg(...args) }
})
vi.mock('../src/media/asr.ts', async () => {
  const actual = await vi.importActual<typeof import('../src/media/asr.ts')>('../src/media/asr.ts')
  return { ...actual, extractAudioForAsr: async () => ({ audioPath: '/tmp/fake.wav', cleanup: async () => {} }) }
})

import { createWorkbenchHandler } from '../src/host/rpc.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import { GenerationRegistry } from '../src/workbench/cancel.ts'
import { WorkflowRunner } from '../src/workbench/runner.ts'
import { RenderRegistry } from '../src/media/render-registry.ts'
import { RenderService } from '../src/media/render.ts'

async function harness() {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-trclean-'))
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-trclean-out-'))
  const store = new WorkbenchStore({ directory: dataDir })
  const registry = new GenerationRegistry()
  const runner = new WorkflowRunner({
    store, newRunId: () => 'run-1',
    generateImage: { async execute() { throw new Error('unused') } },
    generateVideo: { async execute() { throw new Error('unused') } },
  })
  const renders = new RenderRegistry({ render: new RenderService({ outputsDir }) })
  const handler = createWorkbenchHandler({
    provider: 'threevideo', outputsDir, store, registry, runner, renders,
    defaults: () => ({ mediaMode: 'image', imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: null, videoProvider: 'threevideo', videoAspectRatio: '16:9', videoDuration: 5 }),
    asr: {
      status: async () => ({ available: true, model: 'whisper-1' }),
      transcribe: (input) => transcribe(input),
    },
  })
  async function ok<T>(endpoint: string, payload?: unknown): Promise<T> {
    const result = await handler(endpoint, payload, new AbortController().signal, {} as never)
    if (!result.ok) throw new Error(`refused: ${result.error.code} ${result.error.message}`)
    return result.value as T
  }
  return { ok, outputsDir }
}

beforeEach(() => { probeFfmpeg.mockClear(); transcribe.mockClear() })

describe('media/transcribe 文本后处理接线', () => {
  it('不传 textClean：原样返回，不带 rawText/rawCues（向后兼容）', async () => {
    const { ok } = await harness()
    const result = await ok<Record<string, unknown>>('media/transcribe', { path: 'voice.wav' })
    expect(result.text).toBe('這是一個test，')
    expect(result.rawText).toBeUndefined()
    expect(result.rawCues).toBeUndefined()
    expect(result.notes).toEqual(['上游说明'])
  })

  it('传 textClean：清标点与空格、保留原文与原始时间码、合并 notes', async () => {
    const { ok } = await harness()
    const result = await ok<{
      text: string
      cues: readonly { text: string }[]
      rawText: string
      rawCues: readonly { text: string; startMs: number }[]
      notes: readonly string[]
      textClean: Record<string, boolean>
      srt: string
    }>('media/transcribe', {
      path: 'voice.wav',
      textClean: { punctuation: true, mixedSpacing: true, toSimplified: true },
    })
    // 全文只做繁简，不补标点/空格（避免改服务端原文）；逐条字幕才做完整规范化
    expect(result.text).toBe('这是一个test，')
    expect(result.cues[0]?.text).toBe('这是第一句。')
    // 原文原样带出，界面可对照
    expect(result.rawText).toBe('這是一個test，')
    expect(result.rawCues[0]).toMatchObject({ text: '這是第一句。', startMs: 0 })
    // 上游 notes 与清理说明合在一起，不丢上游原因
    expect(result.notes).toContain('上游说明')
    expect(result.notes.some(note => note.includes('常见字'))).toBe(true)
    expect(result.textClean).toMatchObject({ punctuation: true, mixedSpacing: true, toSimplified: true })
    expect(result.srt).toContain('这是第一句。')
  })

  it('开断句时带估算说明，且未改服务端返回的 rawCues', async () => {
    transcribe.mockImplementationOnce(async () => ({
      text: '第一句话内容比较长啊。第二句话内容也不短呢。',
      cues: [{ index: 1, startMs: 0, endMs: 4000, text: '第一句话内容比较长啊。第二句话内容也不短呢。' }],
      srt: 'x', model: 'whisper-1',
    }))
    const { ok } = await harness()
    const result = await ok<{
      cues: readonly unknown[]
      rawCues: readonly unknown[]
      notes: readonly string[]
    }>('media/transcribe', { path: 'voice.wav', textClean: { sentenceSplit: true } })
    expect(result.cues.length).toBeGreaterThan(1)
    expect(result.rawCues).toHaveLength(1)
    expect(result.notes.some(note => note.includes('估算'))).toBe(true)
  })
})
