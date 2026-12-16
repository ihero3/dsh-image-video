/**
 * 速度曲线（`P2`）：片段总时长不变，只改内部节奏。
 *
 * 三层证据：
 * ① 域层：`speedCurve` 是加法字段，只允许视频片段（音频 atempo 不支持动态倍率）；
 * ② 导出参数：有曲线时用取逆后的 `setpts` 表达式，没曲线时仍走旧的固定倍率分支；
 * ③ 真机 ffmpeg：表达式能被解析，且成片时长仍约等于原时长（总时长不变是这套设计的承诺）。
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { normalizeTimelineTracks, type TimelineRecord } from '../src/workbench/timeline.ts'
import { buildRenderArgs, freezeTimeline, planVideoSegments, speedCurveSetpts } from '../src/media/render.ts'
import { FFMPEG } from './ffmpeg-path.ts'

const dirs: string[] = []
afterAll(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))) })

function run(args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(FFMPEG, [...args], (error, _stdout, stderr) => {
      error === null ? resolve(stderr) : reject(error)
    })
  })
}

function timeline(extra: Record<string, unknown> = {}): TimelineRecord {
  return {
    schemaVersion: 1, id: 'tml-speed', projectId: 'prj-1', name: '速度曲线', frameRate: 30, burnSubtitles: false,
    tracks: [{
      id: 'v1', kind: 'video',
      clips: [{ id: 'v', assetPath: '/tmp/outputs/clip.mp4', startMs: 0, durationMs: 2000, ...extra }],
    }],
    createdAt: '', updatedAt: '',
  }
}

describe('speedCurve 文档字段（归一化）', () => {
  it('视频片段接受三种曲线；缺省不写字段', () => {
    for (const curve of ['in', 'out', 'in-out'] as const) {
      const tracks = normalizeTimelineTracks([{
        id: 'v1', kind: 'video', clips: [{ id: 'v', assetPath: '/tmp/a.mp4', startMs: 0, durationMs: 1000, speedCurve: curve }],
      }])
      expect(tracks[0]!.clips[0]!.speedCurve).toBe(curve)
    }
    const legacy = normalizeTimelineTracks([{
      id: 'v1', kind: 'video', clips: [{ id: 'v', assetPath: '/tmp/a.mp4', startMs: 0, durationMs: 1000 }],
    }])
    expect('speedCurve' in legacy[0]!.clips[0]!).toBe(false)
  })

  it('未知取值与非视频片段一律拒收', () => {
    expect(() => normalizeTimelineTracks([{
      id: 'v1', kind: 'video', clips: [{ id: 'v', assetPath: '/tmp/a.mp4', startMs: 0, durationMs: 1000, speedCurve: 'warp' }],
    }])).toThrow(/speedCurve/)
    expect(() => normalizeTimelineTracks([{
      id: 'a1', kind: 'audio', clips: [{ id: 'a', assetPath: '/tmp/a.wav', startMs: 0, durationMs: 1000, speedCurve: 'in' }],
    }])).toThrow(/only allowed on video/)
  })
})

describe('速度曲线进导出链', () => {
  it('planVideoSegments 透传曲线，算出的占位时长不变（仍按平均倍率）', () => {
    const segments = planVideoSegments(freezeTimeline(timeline({ speed: 2, speedCurve: 'out' })))
    expect(segments[0]).toMatchObject({ kind: 'clip', speed: 2, speedCurve: 'out' })
    // 2s 源 + 2 倍速 = 1s 占位；曲线不改变总时长
    expect(freezeTimeline(timeline({ speed: 2, speedCurve: 'out' })).durationMs).toBe(1000)
  })

  it('有曲线用 setpts 表达式，没曲线仍走旧的固定倍率分支', () => {
    const graph = (record: TimelineRecord): string => {
      const args = buildRenderArgs(freezeTimeline(record), { outputPath: '/tmp/out.mp4' })
      return args[args.indexOf('-filter_complex') + 1] ?? ''
    }
    expect(graph(timeline({ speed: 2, speedCurve: 'in' }))).toContain("setpts='")
    expect(graph(timeline({ speed: 2, speedCurve: 'in' }))).toContain('sqrt(')
    expect(graph(timeline({ speed: 2 }))).toContain('setpts=0.5000*PTS')
    expect(graph(timeline())).not.toContain('setpts=')
  })

  it('三种曲线生成不同的表达式形状', () => {
    const durationMs = 2000
    expect(speedCurveSetpts(1, durationMs, 'in')).toContain('sqrt(min(1,max(0,')
    expect(speedCurveSetpts(1, durationMs, 'out')).toContain('1-sqrt(min(1,max(0,')
    expect(speedCurveSetpts(1, durationMs, 'in-out')).toContain('if(lt(')
    // 平均倍率 2 时输出时长 1s，表达式末尾按 1.0000/TB 换算
    expect(speedCurveSetpts(2, durationMs, 'in')).toContain('*1.0000/TB')
  })
})

describe('真机 ffmpeg：速度曲线表达式可用且总时长不变', () => {
  it('2s 素材套 in-out 曲线后成片仍约 2s', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'speed-curve-'))
    dirs.push(dir)
    const output = join(dir, 'curve.mp4')
    const expression = speedCurveSetpts(1, 2000, 'in-out')
    await run(['-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=30:duration=2',
      '-vf', `setpts='${expression}',fps=30,format=yuv420p`, '-t', '2',
      '-c:v', 'libx264', '-preset', 'ultrafast', output])
    expect((await stat(output)).size).toBeGreaterThan(1000)

    // 解一遍成片，从 ffmpeg 自己的进度行读时长（不引 ffprobe）
    const stderr = await run(['-hide_banner', '-i', output, '-f', 'null', '-'])
    const times = [...stderr.matchAll(/time=(\d+):(\d+):(\d+\.\d+)/gu)]
    const last = times[times.length - 1]
    expect(last).toBeTruthy()
    const seconds = Number(last![1]) * 3600 + Number(last![2]) * 60 + Number(last![3])
    expect(seconds).toBeGreaterThan(1.8)
    expect(seconds).toBeLessThan(2.4)
  })
})
