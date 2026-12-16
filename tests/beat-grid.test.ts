/**
 * BGM 节拍网格（`P1`）：检测算法、拍点展开、吸附目标合并。
 *
 * 三层证据：
 * ① 域层：`beatGrid` 是加法字段，只允许音频轨、BPM 夹在 40–240；
 * ② 纯函数：拍点按 bpm/相位算出来（不落库几百个点），与手打切点合并成吸附目标；
 * ③ 检测：合成节拍信号能量稳定，真机 ffmpeg 解码 WAV 后仍能估出同一 BPM。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { normalizeTimelineTracks } from '../src/workbench/timeline.ts'
import {
  beatIntervalMs, beatTimes, MAX_BEAT_LINES, mergeSnapTargets, nearestBeatMs,
} from '../src/workbench/beat-grid.ts'
import { detectBeatsFromFile, detectBeatsFromSamples, beatDecodeArgs } from '../src/media/beat-detect.ts'
import { FFMPEG } from './ffmpeg-path.ts'

const dirs: string[] = []
afterAll(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))) })

/** 合成一段"鼓点"：每拍一记 90Hz 衰减正弦，其余静音。 */
function clickTrack(bpm: number, seconds: number, offsetMs = 0, sampleRate = 22050): Int16Array {
  const total = Math.round(seconds * sampleRate)
  const samples = new Int16Array(total)
  const interval = 60 / bpm
  const clickSamples = Math.round(0.03 * sampleRate)
  for (let beat = 0; ; beat += 1) {
    const at = offsetMs / 1000 + beat * interval
    if (at >= seconds) break
    const start = Math.round(at * sampleRate)
    for (let index = 0; index < clickSamples && start + index < total; index += 1) {
      const decay = Math.exp(-index / (0.006 * sampleRate))
      samples[start + index] = Math.round(14000 * decay * Math.sin((2 * Math.PI * 90 * index) / sampleRate))
    }
  }
  return samples
}

/** 16 位单声道 WAV（测试自己写头，避免依赖 ffmpeg 的 lavfi 引号规则）。 */
function wavBuffer(samples: Int16Array, sampleRate: number): Buffer {
  const data = Buffer.alloc(samples.length * 2)
  for (let index = 0; index < samples.length; index += 1) data.writeInt16LE(samples[index] ?? 0, index * 2)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

describe('beatGrid 文档字段（归一化）', () => {
  const track = (extra: Record<string, unknown>, kind = 'audio'): unknown => [{
    id: 'a1', kind, clips: [{ id: 'a', assetPath: '/tmp/a.mp3', startMs: 0, durationMs: 3000 }], ...extra,
  }]

  it('音频轨接受 bpm/相位；缺省不写字段', () => {
    const tracks = normalizeTimelineTracks(track({ beatGrid: { bpm: 128, offsetMs: 250 } }))
    expect(tracks[0]!.beatGrid).toEqual({ bpm: 128, offsetMs: 250 })
    const legacy = normalizeTimelineTracks(track({}))
    expect('beatGrid' in legacy[0]!).toBe(false)
  })

  it('BPM 越界、相位越界、非音频轨一律拒收', () => {
    expect(() => normalizeTimelineTracks(track({ beatGrid: { bpm: 39, offsetMs: 0 } }))).toThrow(/beatGrid\.bpm/)
    expect(() => normalizeTimelineTracks(track({ beatGrid: { bpm: 241, offsetMs: 0 } }))).toThrow(/beatGrid\.bpm/)
    expect(() => normalizeTimelineTracks(track({ beatGrid: { bpm: 120, offsetMs: -1 } }))).toThrow(/beatGrid\.offsetMs/)
    expect(() => normalizeTimelineTracks(track({ beatGrid: { bpm: 120, offsetMs: 0 } }, 'video')))
      .toThrow(/only allowed on audio/)
  })
})

describe('拍点展开与吸附目标', () => {
  it('bpm 120 = 每 500ms 一拍，按相位偏移', () => {
    expect(beatIntervalMs(120)).toBe(500)
    expect(beatTimes({ bpm: 120, offsetMs: 0 }, 2000)).toEqual([0, 500, 1000, 1500, 2000])
    expect(beatTimes({ bpm: 120, offsetMs: 250 }, 2000)).toEqual([250, 750, 1250, 1750])
    // 时间轴之外与非法取值都不产出
    expect(beatTimes({ bpm: 120, offsetMs: 0 }, 0)).toEqual([])
    expect(beatTimes({ bpm: 120, offsetMs: 5000 }, 2000)).toEqual([])
  })

  it('最多画到上限，不会把 DOM 撑爆', () => {
    expect(beatTimes({ bpm: 240, offsetMs: 0 }, 600000)).toHaveLength(MAX_BEAT_LINES)
  })

  it('nearestBeatMs 取最近一拍，负数时刻返回 undefined', () => {
    expect(nearestBeatMs({ bpm: 120, offsetMs: 0 }, 730)).toBe(500)
    expect(nearestBeatMs({ bpm: 120, offsetMs: 0 }, 760)).toBe(1000)
    expect(nearestBeatMs({ bpm: 120, offsetMs: 0 }, -900)).toBeUndefined()
  })

  it('合并吸附目标：切点 ∪ 拍点，去重升序；两样都没有时 undefined', () => {
    expect(mergeSnapTargets(undefined, undefined, 2000)).toBeUndefined()
    expect(mergeSnapTargets([], undefined, 2000)).toBeUndefined()
    expect(mergeSnapTargets([200], { bpm: 120, offsetMs: 0 }, 1000)).toEqual([0, 200, 500, 1000])
    expect(mergeSnapTargets(undefined, { bpm: 120, offsetMs: 0 }, 1000)).toEqual([0, 500, 1000])
  })
})

/** 拍点与真实鼓点的距离（按一拍取模：相位等价于 offset ± n×interval）。 */
function phaseDistance(offsetMs: number, intervalMs: number, targetMs: number): number {
  const remainder = (((offsetMs - targetMs) % intervalMs) + intervalMs) % intervalMs
  return Math.min(remainder, intervalMs - remainder)
}

describe('节拍检测（纯函数）', () => {
  it('120 BPM 合成节拍：BPM 与相位都估得准', () => {
    const detected = detectBeatsFromSamples(clickTrack(120, 8), 22050)
    expect(detected).toBeTruthy()
    expect(detected!.bpm).toBeGreaterThan(116)
    expect(detected!.bpm).toBeLessThan(124)
    // 鼓点落在 500/1000/…ms；相位换算成同一拍内比较（首拍与音频起点重合时检测不到 onset）
    expect(phaseDistance(detected!.offsetMs, 500, 500)).toBeLessThan(40)
    expect(detected!.confidence).toBeGreaterThan(0.08)
  })

  it('带相位的 90 BPM 也能对上一拍的位置', () => {
    const detected = detectBeatsFromSamples(clickTrack(90, 10, 200), 22050)
    expect(detected).toBeTruthy()
    expect(detected!.bpm).toBeGreaterThan(86)
    expect(detected!.bpm).toBeLessThan(94)
    expect(phaseDistance(detected!.offsetMs, 60000 / 90, 200)).toBeLessThan(40)
    expect(phaseDistance(detected!.offsetMs, 60000 / 90, 200 + 60000 / 90)).toBeLessThan(40)
  })

  it('静音 / 太短的素材返回 undefined，不硬编一个 BPM', () => {
    expect(detectBeatsFromSamples(new Int16Array(22050 * 5), 22050)).toBeUndefined()
    expect(detectBeatsFromSamples(clickTrack(120, 1), 22050)).toBeUndefined()
  })

  it('解码参数固定为单声道 16 位裸 PCM（不落临时文件）', () => {
    const args = beatDecodeArgs('/tmp/a.mp3', 22050, 300)
    expect(args.join(' ')).toContain('-ac 1 -ar 22050')
    expect(args).toContain('s16le')
    expect(args[args.length - 1]).toBe('pipe:1')
    expect(args.join(' ')).not.toMatch(/-vn\s*.*\.wav/u)
  })
})

describe('真机 ffmpeg：解码 WAV 后检测', () => {
  it('ffmpeg 解出的 PCM 与内存信号同样能估出 120 BPM', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'beat-detect-'))
    dirs.push(dir)
    const file = join(dir, 'click.wav')
    await writeFile(file, wavBuffer(clickTrack(120, 6), 22050))
    const detected = await detectBeatsFromFile(FFMPEG, file)
    expect(detected).toBeTruthy()
    expect(detected!.bpm).toBeGreaterThan(116)
    expect(detected!.bpm).toBeLessThan(124)
  })
})
