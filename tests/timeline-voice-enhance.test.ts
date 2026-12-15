/**
 * 人声增强（`P2`）：旁白 / 对白轨的一键处理。
 *
 * 分三层钉住：
 * ① 域层：只认白名单预设、只在音频轨上有效，缺省不写（旧文档零迁移）；
 * ② 导出参数：`planAudioTracks` 透传预设，filter graph 在**拼接之后、淡出之前**插入
 *    `highpass → afftdn → deesser → equalizer → acompressor`，没设预设时逐字节同旧；
 * ③ 真机 ffmpeg：两档预设都能被当前 ffmpeg 接受并产出非空音频（滤镜名/参数写错会直接失败）。
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  normalizeTimelineTracks, VOICE_ENHANCE_PRESETS, type TimelineRecord,
} from '../src/workbench/timeline.ts'
import { buildRenderArgs, freezeTimeline, planAudioTracks, voiceEnhanceChain } from '../src/media/render.ts'
import { FFMPEG } from './ffmpeg-path.ts'

const dirs: string[] = []
afterAll(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))) })

function timeline(trackExtra: Record<string, unknown> = {}): TimelineRecord {
  return {
    schemaVersion: 1, id: 'tml-voice', projectId: 'prj-1', name: '人声增强', frameRate: 30, burnSubtitles: false,
    tracks: [
      { id: 'v1', kind: 'video', clips: [{ id: 'v', assetPath: '/tmp/outputs/v.mp4', startMs: 0, durationMs: 2000 }] },
      {
        id: 'a1', kind: 'audio',
        clips: [{ id: 'a', assetPath: '/tmp/outputs/voice.wav', startMs: 0, durationMs: 2000 }],
        ...trackExtra,
      },
    ],
    createdAt: '', updatedAt: '',
  }
}

function filterGraph(record: TimelineRecord): string {
  const args = buildRenderArgs(freezeTimeline(record), { outputPath: '/tmp/out.mp4' })
  return args[args.indexOf('-filter_complex') + 1] ?? ''
}

describe('voiceEnhance 文档字段（归一化）', () => {
  it('两档预设都接受并原样保留；缺省不写字段', () => {
    for (const preset of VOICE_ENHANCE_PRESETS) {
      const tracks = normalizeTimelineTracks([{ id: 'a1', kind: 'audio', clips: [], voiceEnhance: preset }])
      expect(tracks[0]!.voiceEnhance).toBe(preset)
    }
    const legacy = normalizeTimelineTracks([{ id: 'a1', kind: 'audio', clips: [] }])
    expect('voiceEnhance' in legacy[0]!).toBe(false)
  })

  it('未知预设与非音频轨一律拒收', () => {
    expect(() => normalizeTimelineTracks([{ id: 'a1', kind: 'audio', clips: [], voiceEnhance: 'max' }])).toThrow(/voiceEnhance/)
    expect(() => normalizeTimelineTracks([{ id: 'v1', kind: 'video', clips: [], voiceEnhance: 'clean' }])).toThrow(/only allowed on audio/)
  })
})

describe('人声增强进导出链', () => {
  it('planAudioTracks 透传预设，缺省不带字段', () => {
    expect(planAudioTracks(freezeTimeline(timeline({ voiceEnhance: 'strong' })))[0]!.voiceEnhance).toBe('strong')
    expect('voiceEnhance' in planAudioTracks(freezeTimeline(timeline()))[0]!).toBe(false)
  })

  it('滤镜链在轨内拼接之后、淡入淡出之前插入', () => {
    const graph = filterGraph(timeline({ voiceEnhance: 'strong', fadeMs: 300 }))
    expect(graph).toContain('highpass=f=95')
    expect(graph).toContain('afftdn')
    expect(graph).toContain('acompressor')
    // 顺序：concat → 人声增强 → afade
    expect(graph.indexOf('concat=n=1')).toBeLessThan(graph.indexOf('highpass'))
    expect(graph.indexOf('highpass')).toBeLessThan(graph.indexOf('afade'))
  })

  it('没设预设时完全不出现这些人声滤镜（旧文档输出不变）', () => {
    const graph = filterGraph(timeline({ fadeMs: 300 }))
    expect(graph).not.toContain('afftdn')
    expect(graph).not.toContain('deesser')
    expect(graph).not.toContain('acompressor')
  })

  it('两档预设的链不一样：强档降噪更狠、压缩比更高', () => {
    expect(voiceEnhanceChain('clean')).toContain('afftdn=nr=12')
    expect(voiceEnhanceChain('strong')).toContain('afftdn=nr=18')
    expect(voiceEnhanceChain('clean')).toContain('ratio=3')
    expect(voiceEnhanceChain('strong')).toContain('ratio=4')
  })
})

describe('真机 ffmpeg：预设滤镜链可用', () => {
  it('clean / strong 都能处理 0.5s 音频并产出非空 wav', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'voice-enhance-'))
    dirs.push(dir)
    for (const preset of VOICE_ENHANCE_PRESETS) {
      const output = join(dir, `${preset}.wav`)
      await new Promise<void>((resolve, reject) => {
        execFile(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error',
          '-f', 'lavfi', '-i', 'sine=frequency=220:duration=0.5',
          '-af', voiceEnhanceChain(preset), '-c:a', 'pcm_s16le', output],
          error => { error === null ? resolve() : reject(error) })
      })
      expect((await stat(output)).size, `${preset} 输出为空`).toBeGreaterThan(1000)
    }
  })
})
