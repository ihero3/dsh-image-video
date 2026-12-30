/**
 * 跨段转场（Track A / A13b）：`xfade` 链、总时长口径、真机拼接验证。
 *
 * 口径（2026-11-29 修正）：转场**不缩短**时间轴总时长——片段按绝对位置摆，成片长度必须
 * 与轴一一对应，否则字幕/音轨会整体前移，导出校验还会判"时长不符"直接失败。
 * 做法是 A 多给一段尾巴（`tpad` 末帧定格）与 B 的开头混叠，见 `buildRenderArgs`。
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { CLIP_TRANSITIONS, normalizeTimelineTracks, timelineDurationMs } from '../src/workbench/timeline.ts'
import { RenderService, buildRenderArgs, freezeTimeline } from '../src/media/render.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'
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
      '-i', `testsrc=size=320x240:rate=30:duration=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', output],
      error => { error === null ? resolve() : reject(error) })
  })
  return output
}
function timeline(videos: string[], transition = true): TimelineRecord {
  return {
    schemaVersion: 2, id: 'tml-xfade', projectId: 'prj-1', name: '转场', frameRate: 30, burnSubtitles: false,
    tracks: [{
      id: 'v1', kind: 'video', clips: videos.map((video, index) => ({
        id: `c${index}`, assetPath: video, startMs: index * 1000, durationMs: 1000,
        ...transition && index > 0 ? { transition: 'fade' as const, transitionDurationMs: 400 } : {},
      })),
    }],
    createdAt: '', updatedAt: '',
  }
}

describe('transition model (A13b)', () => {
  it('validates the whitelist and keeps the timeline duration intact', () => {
    expect(CLIP_TRANSITIONS).toContain('fade')
    expect(() => normalizeTimelineTracks([{
      id: 'v1', kind: 'video', clips: [
        { id: 'a', assetPath: '/tmp/a.mp4', startMs: 0, durationMs: 1000 },
        { id: 'b', assetPath: '/tmp/b.mp4', startMs: 1000, durationMs: 1000, transition: 'flash' as never },
      ],
    }])).toThrow(/transition must be one of/)

    const record = timeline(['/tmp/a.mp4', '/tmp/b.mp4'])
    // 2 段各 1s：转场只在成片里叠画面，不占用时间轴长度 → 仍是 2000ms
    expect(timelineDurationMs(record.tracks)).toBe(2000)
    expect(timelineDurationMs(timeline(['/tmp/a.mp4', '/tmp/b.mp4'], false).tracks)).toBe(2000)
  })
})

describe('xfade rendering (A13b)', () => {
  it('builds an xfade chain only when transitions are present', () => {
    const withFx = buildRenderArgs(freezeTimeline(timeline(['/tmp/a.mp4', '/tmp/b.mp4'])), { outputPath: '/tmp/out.mp4' })
    const filter = withFx[withFx.indexOf('-filter_complex') + 1] ?? ''
    expect(filter).toContain('xfade=transition=fade:duration=0.400:offset=')
    expect(filter).not.toContain('concat=n=2')

    const withoutFx = buildRenderArgs(freezeTimeline(timeline(['/tmp/a.mp4', '/tmp/b.mp4'], false)), { outputPath: '/tmp/out.mp4' })
    const plain = withoutFx[withoutFx.indexOf('-filter_complex') + 1] ?? ''
    expect(plain).not.toContain('xfade=')
    expect(plain).toContain('concat=n=2')
  })

  it('exports two 1s clips joined by a 0.4s transition as ~2s (真机，零生成花费)', async () => {
    const work = await temp('dsh-xfade-work-')
    const outputs = await temp('dsh-xfade-out-')
    const first = await makeVideo(work, 'a.mp4', 1)
    const second = await makeVideo(work, 'b.mp4', 1)
    const service = new RenderService({ outputsDir: outputs })
    const result = await service.render(timeline([first, second]))
    expect(result.bytes).toBeGreaterThan(1000)
    // 成片长度 = 时间轴长度：转场叠在 A 的尾巴上，不吞掉任何一段的时间
    expect(Math.abs(result.durationMs - 2000)).toBeLessThanOrEqual(120)
  }, 60_000)

  it('normalizes timebase across mixed concat/xfade chains (2026-12-29 timebase mismatch)', () => {
    const record = timeline(['/tmp/a.mp4', '/tmp/b.mp4', '/tmp/c.mp4', '/tmp/d.mp4'])
    // 第 2→3 段不放转场：链条变成 xfade → concat → xfade
    const clips = record.tracks[0]!.clips
    delete clips[2]!.transition
    const args = buildRenderArgs(freezeTimeline(record), { outputPath: '/tmp/out.mp4' })
    const filter = args[args.indexOf('-filter_complex') + 1] ?? ''
    expect(filter).toContain('settb=expr=1/30')
    expect(filter).toContain('setpts=N/(30*TB)')
    expect(filter).toContain('xfade=transition=fade:duration=0.400')
  }, 15_000)

  it('renders mixed concat/xfade chains without timebase mismatch (真机)', async () => {
    const work = await temp('dsh-mixed-work-')
    const outputs = await temp('dsh-mixed-out-')
    const videos = await Promise.all(['a.mp4', 'b.mp4', 'c.mp4', 'd.mp4'].map(name => makeVideo(work, name, 1)))
    const record = timeline(videos)
    // 0→1 转场、1→2 直连 concat、2→3 再转场：concat 输出的 1/1000000 timebase 必须归一
    delete record.tracks[0]!.clips[2]!.transition
    const service = new RenderService({ outputsDir: outputs })
    const result = await service.render(record)
    expect(result.bytes).toBeGreaterThan(1000)
    expect(Math.abs(result.durationMs - 4000)).toBeLessThanOrEqual(150)
  }, 90_000)

  it('pads a clip whose asset is shorter than its slot instead of failing the export (真机)', async () => {
    const work = await temp('dsh-short-work-')
    const outputs = await temp('dsh-short-out-')
    const short = await makeVideo(work, 'short.mp4', 1)
    const service = new RenderService({ outputsDir: outputs })
    // 素材只有 1s，片段却占 3s：早先成片只有 1s，导出直接报"时长相差超过 1 帧"
    const result = await service.render({
      schemaVersion: 2, id: 'tml-short', projectId: 'prj-1', name: '短素材', frameRate: 30, burnSubtitles: false,
      tracks: [{ id: 'v1', kind: 'video', clips: [{ id: 'c0', assetPath: short, startMs: 0, durationMs: 3000 }] }],
      createdAt: '', updatedAt: '',
    })
    expect(Math.abs(result.durationMs - 3000)).toBeLessThanOrEqual(120)
    expect(result.warnings?.[0] ?? '').toContain('c0')
  }, 60_000)
})
