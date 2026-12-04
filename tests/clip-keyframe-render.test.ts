/**
 * P1-3 导出链路：关键帧（变换/不透明度/音量）+ 调色 + 字幕描边底色。
 *
 * 这里是**真跑 ffmpeg** 的用例：关键帧最终要落到 `scale`/`crop`/`blend`/`volume` 的
 * 时间表达式上，光断言字符串证明不了成片对。因此除了滤镜串，还用 `signalstats`
 * 量真实画面的平均亮度（不透明度曲线）与色度（调色）。
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { RenderService, buildRenderArgs, freezeTimeline } from '../src/media/render.ts'
import type { TimelineClip, TimelineRecord } from '../src/workbench/timeline.ts'
import { normalizeTimelineTracks } from '../src/workbench/timeline.ts'
import { FFMPEG } from './ffmpeg-path.ts'

const dirs: string[] = []
afterAll(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))) })
async function temp(prefix: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), prefix))
  dirs.push(directory)
  return directory
}
async function makeVideo(dir: string, name: string, seconds = 1): Promise<string> {
  const output = join(dir, name)
  await new Promise<void>((resolve, reject) => {
    execFile(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
      '-i', `testsrc=size=320x180:rate=30:duration=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', output],
      error => { error === null ? resolve() : reject(error) })
  })
  return output
}
/** 纯色片源：亮度变化只可能来自「露出黑底」，不会被彩条自身的内容变化干扰。 */
async function makeSolid(dir: string, name: string, seconds = 1): Promise<string> {
  const output = join(dir, name)
  await new Promise<void>((resolve, reject) => {
    execFile(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
      '-i', `color=c=gray:s=320x180:r=30:d=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', output],
      error => { error === null ? resolve() : reject(error) })
  })
  return output
}
/** 取某一时刻那一帧的平均亮度/色度（`signalstats`）。 */
async function frameStats(file: string, atSeconds: number, key: 'YAVG' | 'SATAVG'): Promise<number> {
  const stderr = await new Promise<string>((resolve, reject) => {
    execFile(FFMPEG, ['-hide_banner', '-nostdin', '-ss', String(atSeconds), '-i', file, '-frames:v', '1',
      '-vf', `signalstats,metadata=print:key=lavfi.signalstats.${key}`, '-f', 'null', '-'],
    (error, _stdout, out) => { error === null ? resolve(out) : reject(error) })
  })
  const match = new RegExp(`lavfi\\.signalstats\\.${key}=(\\d+(?:\\.\\d+)?)`).exec(stderr)
  if (match === null) throw new Error(`没取到 ${key}：${stderr.slice(0, 200)}`)
  return Number(match[1])
}
function timeline(video: string, extra: Partial<TimelineClip> = {}, subtitle = false): TimelineRecord {
  return {
    schemaVersion: 3, id: 'tml-kf', projectId: 'prj-1', name: '关键帧', frameRate: 30, burnSubtitles: subtitle,
    tracks: [
      { id: 'v1', kind: 'video', clips: [{ id: 'c1', assetPath: video, startMs: 0, durationMs: 1000, ...extra }] },
      ...subtitle
        ? [{
            id: 's1', kind: 'subtitle' as const,
            clips: [{
              id: 'sub1', text: '描边字幕', startMs: 0, durationMs: 1000,
              style: { outlineWidth: 3, outlineColor: '#ff0000', backgroundColor: '#000000', backgroundOpacity: 0.5 },
            }],
          }]
        : [],
    ],
    createdAt: '', updatedAt: '',
  }
}

describe('keyframes in the filter graph (P1-3)', () => {
  it('replaces the fixed scale/pad with an animated zoom window and blends opacity', () => {
    const snapshot = freezeTimeline(timeline('/tmp/a.mp4', {
      keyframes: [
        { atMs: 0, opacity: 0, scale: 1, x: 0 },
        { atMs: 500, opacity: 0.6, scale: 1.6, x: -20 },
        { atMs: 1000, opacity: 1, scale: 1.2, x: 10 },
      ],
    }))
    const args = buildRenderArgs(snapshot, { outputPath: '/tmp/out.mp4', width: 320, height: 180, frameRate: 30 })
    const filter = args[args.indexOf('-filter_complex') + 1] ?? ''
    // 变换：按帧改尺寸 + 中间画布 + 固定画布裁窗
    expect(filter).toContain('scale=w=\'trunc(320*(')
    expect(filter).toContain(':eval=frame')
    expect(filter).toContain('crop=320:180:')
    // 平移按「当前缩放的余量」归一化（不是画布百分比）：zoom=1 时余量为 0，pan 自动失效
    expect(filter).toContain('/50*(320*(')
    // 不透明度：与纯黑按表达式混合（3 个关键帧 → 两段 ramp）
    expect(filter).toContain('blend=all_expr=')
    expect(filter).toContain('if(lt(T,0.5)')
    expect(filter).toContain('if(lt(T,1)')
  })

  it('keeps the old graph untouched when a clip has no keyframes or color', () => {
    const args = buildRenderArgs(freezeTimeline(timeline('/tmp/a.mp4')), { outputPath: '/tmp/out.mp4' })
    const filter = args[args.indexOf('-filter_complex') + 1] ?? ''
    expect(filter).not.toContain('blend=')
    expect(filter).not.toContain('eval=frame')
    expect(filter).toContain('scale=1280:720:force_original_aspect_ratio=decrease')
  })

  it('attaches volume automation to audio clips', () => {
    const record: TimelineRecord = {
      ...timeline('/tmp/a.mp4'),
      tracks: [
        { id: 'v1', kind: 'video', clips: [{ id: 'c1', assetPath: '/tmp/a.mp4', startMs: 0, durationMs: 1000 }] },
        {
          id: 'a1', kind: 'audio',
          clips: [{
            id: 'a-1', assetPath: '/tmp/a.wav', startMs: 0, durationMs: 1000,
            keyframes: [{ atMs: 0, volume: 0 }, { atMs: 1000, volume: 1 }],
          }],
        },
      ],
    }
    const args = buildRenderArgs(freezeTimeline(record), { outputPath: '/tmp/out.mp4' })
    const filter = args[args.indexOf('-filter_complex') + 1] ?? ''
    expect(filter).toContain("volume=volume='if(lt(t,0),0,")
    expect(filter).toContain(':eval=frame')
  })

  it('adds outline and box to drawtext', () => {
    const args = buildRenderArgs(freezeTimeline(timeline('/tmp/a.mp4', {}, true)), { outputPath: '/tmp/out.mp4' })
    const filter = args[args.indexOf('-filter_complex') + 1] ?? ''
    expect(filter).toContain('borderw=3')
    expect(filter).toContain('bordercolor=0xff0000')
    expect(filter).toContain('box=1')
    expect(filter).toContain('boxcolor=0x000000@0.50')
    expect(filter).toContain('boxborderw=8')
  })
})

describe('real render with keyframes and grading (P1-3)', () => {
  it('exports 3 keyframes with a real opacity ramp', async () => {
    const work = await temp('dsh-kf-work-')
    const outputs = await temp('dsh-kf-out-')
    const video = await makeVideo(work, 'v.mp4', 1)
    const service = new RenderService({ outputsDir: outputs })
    const result = await service.render(timeline(video, {
      keyframes: [
        { atMs: 0, opacity: 0.05, scale: 1, x: 0 },
        { atMs: 500, opacity: 0.5, scale: 1.3, x: -10 },
        { atMs: 950, opacity: 1, scale: 1.1, x: 5 },
      ],
    }), { fileName: 'kf.mp4' })
    expect(result.bytes).toBeGreaterThan(1000)
    expect(Math.abs(result.durationMs - 1000)).toBeLessThanOrEqual(70)
    // 不透明度曲线：开头接近黑场，结尾恢复原样
    const early = await frameStats(result.outputPath, 0.05, 'YAVG')
    const late = await frameStats(result.outputPath, 0.9, 'YAVG')
    expect(early).toBeLessThan(late - 12)
  }, 90_000)

  it('applies a mono look that is reproducible in the exported file', async () => {
    const work = await temp('dsh-color-work-')
    const outputs = await temp('dsh-color-out-')
    const video = await makeVideo(work, 'v.mp4', 0.6)
    const service = new RenderService({ outputsDir: outputs })
    const plain = await service.render(timeline(video), { fileName: 'plain.mp4' })
    const mono = await service.render(timeline(video, { color: { preset: 'mono' } }), { fileName: 'mono.mp4' })
    // 灰度化后饱和度应当趋近 0；原片是彩条（饱和度很高）
    const plainSat = await frameStats(plain.outputPath, 0.1, 'SATAVG')
    const monoSat = await frameStats(mono.outputPath, 0.1, 'SATAVG')
    expect(plainSat).toBeGreaterThan(20)
    expect(monoSat).toBeLessThan(1)
  }, 90_000)

  it('does not slide the picture into the black stage before the zoom kicks in', async () => {
    const work = await temp('dsh-pan-work-')
    const outputs = await temp('dsh-pan-out-')
    // 纯灰底：画面里有黑就只能是「平移把画面推出了取景框」
    const video = await makeSolid(work, 'v.mp4', 0.6)
    const service = new RenderService({ outputsDir: outputs })
    const plain = await service.render(timeline(video), { fileName: 'plain.mp4' })
    // 开头 zoom=1 却已经 pan=50%，末尾才放大到 2 倍：
    // 中间画布是按「最大倍数」预留的，如果 pan 按画布百分比算，开头这半秒会被推进黑底里。
    const panned = await service.render(timeline(video, {
      keyframes: [{ atMs: 0, scale: 1, x: 50 }, { atMs: 550, scale: 2, x: 0 }],
    }), { fileName: 'pan.mp4' })
    const plainLuma = await frameStats(plain.outputPath, 0.05, 'YAVG')
    const pannedLuma = await frameStats(panned.outputPath, 0.05, 'YAVG')
    // 余量归一化后 pan 在 zoom=1 时几乎没有可移动空间，露不出黑底：
    // 平均亮度基本不动（老算法会把右半屏换成黑，亮度直接腰斩）
    expect(plainLuma).toBeGreaterThan(100)
    expect(Math.abs(pannedLuma - plainLuma)).toBeLessThan(6)
  }, 90_000)

  it('keeps normalized keyframes inside the clip after a round trip', () => {
    const [track] = normalizeTimelineTracks([{
      id: 'v1', kind: 'video', clips: [{
        id: 'c1', assetPath: '/tmp/a.mp4', startMs: 0, durationMs: 1000,
        keyframes: [{ atMs: 0, opacity: 0 }, { atMs: 600, opacity: 1 }],
      }],
    }])
    const snapshot = freezeTimeline({
      schemaVersion: 3, id: 't', projectId: 'p', name: 'n', frameRate: 30, burnSubtitles: false,
      tracks: track === undefined ? [] : [track], createdAt: '', updatedAt: '',
    })
    expect(snapshot.tracks[0]?.clips[0]?.keyframes).toHaveLength(2)
  })
})
