/**
 * 导出前质检（`F-64`）：ffmpeg 输出解析、时间轴落点换算、真机冒烟。
 *
 * 三层证据：
 * ① 纯解析：固定 stderr 夹具（黑场/静音/峰值）→ 问题清单，阈值与条数上限都生效；
 * ② 落点：素材内时间按 `inMs`/`speed` 换算回时间轴毫秒，落在裁剪区间外不硬指；
 * ③ 真机：造一段黑屏视频与一段静音 WAV，ffmpeg 跑出来仍能被解析成同一类问题。
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it } from 'vitest'
import {
  anchorQcIssue, EXPORT_QC_LIMITS, formatQcTime, inspectExportQc, parseQcStderr, qcFfmpegArgs,
} from '../src/media/export-qc.ts'
import type { TimelineTrack } from '../src/workbench/timeline.ts'
import { FFMPEG, hasFfmpeg } from './ffmpeg-path.ts'

const run = promisify(execFile)
const dirs: string[] = []
afterAll(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))) })

/** 一段真实的 ffmpeg stderr（节选自 blackdetect + silencedetect + volumedetect 的输出）。 */
const STDERR = [
  '[blackdetect @ 000001df7f14ad40] black_start:1.2 black_end:4.6 black_duration:3.4',
  '[silencedetect @ 000001df7f14ad40] silence_start: 0.3',
  '[silencedetect @ 000001df7f14ad40] silence_start: 5',
  '[Parsed_volumedetect_1 @ 000001df7f14a740] mean_volume: -21.1 dB',
  '[Parsed_volumedetect_1 @ 000001df7f14a740] max_volume: -17.7 dB',
  '[silencedetect @ 000001df7f14ad40] silence_end: 3.4 | silence_duration: 3.1',
  '[blackdetect @ 000001df7f14ad40] black_start:8 black_end:8.2 black_duration:0.2',
].join('\n')

describe('parseQcStderr（纯解析）', () => {
  it('locale=en 输出英文质检提示，默认仍为中文', () => {
    const stderr = [
      'black_start:1.2 black_end:4.6 black_duration:3.4',
      'silence_start: 0.3',
      'silence_end: 3.4 | silence_duration: 3.1',
      'max_volume: -0.1 dB',
    ].join('\n')
    const en = parseQcStderr(stderr, EXPORT_QC_LIMITS, 'en')
    expect(en.issues.map(issue => issue.kind)).toEqual(['silence', 'black', 'loud'])
    expect(en.issues.every(issue => /[\u4e00-\u9fff]/.test(issue.message) === false)).toBe(true)
    expect(en.issues[1]?.message).toContain('Black screen')
    expect(en.issues[2]?.message).toContain('clipping')
    expect(parseQcStderr(stderr).issues[1]?.message).toContain('黑屏')
  })

  it('黑场/静音按阈值过滤，短闪黑与短停顿不报', () => {
    const { issues, dropped } = parseQcStderr(STDERR)
    expect(dropped).toBe(0)
    // 黑场 1.2–4.6（3.4s）保留；8–8.2（0.2s）被 0.5s 下限滤掉
    const black = issues.filter(issue => issue.kind === 'black')
    expect(black).toHaveLength(1)
    expect(black[0]!.startMs).toBe(1200)
    expect(black[0]!.endMs).toBe(4600)
    expect(black[0]!.message).toContain('0:01.2–0:04.6')
    expect(black[0]!.message).toContain('3.4 秒')
    // 静音 0.3–3.4（3.1s）保留；5 之后没有结束行（文件在静音中结束）→ 不报
    const silence = issues.filter(issue => issue.kind === 'silence')
    expect(silence).toHaveLength(1)
    expect(silence[0]!.startMs).toBe(300)
    expect(silence[0]!.endMs).toBe(3400)
    // 峰值 -17.7dB 没削波 → 不报
    expect(issues.some(issue => issue.kind === 'loud')).toBe(false)
  })

  it('峰值到 0dB 判削波，且不指向具体某一秒', () => {
    const { issues } = parseQcStderr(`${STDERR}\n[Parsed_volumedetect_1 @ 0x1] max_volume: -0.0 dB`)
    const loud = issues.filter(issue => issue.kind === 'loud')
    expect(loud).toHaveLength(1)
    expect(loud[0]!.startMs).toBeUndefined()
    expect(loud[0]!.message).toContain('削波')
    // 没时间的排最后：界面按顺序读，"整段削波"不该插在某个具体时间点前面
    expect(issues[issues.length - 1]!.kind).toBe('loud')
  })

  it('问题按时间升序，超过上限如实报被截掉的条数', () => {
    const many = Array.from({ length: 6 }, (_, index) => `black_start:${index * 2} black_end:${index * 2 + 1} black_duration:1`)
      .join('\n')
    const { issues, dropped } = parseQcStderr(many, { ...EXPORT_QC_LIMITS, maxIssues: 4 })
    expect(issues).toHaveLength(4)
    expect(dropped).toBe(2)
    expect(issues.map(issue => issue.startMs)).toEqual([0, 2000, 4000, 6000])
  })

  it('formatQcTime 给的是人能读的 分:秒.十分位', () => {
    expect(formatQcTime(0)).toBe('0:00.0')
    expect(formatQcTime(3200)).toBe('0:03.2')
    expect(formatQcTime(75_900)).toBe('1:15.9')
  })

  it('ffmpeg 参数与判定阈值同一份常量', () => {
    const args = qcFfmpegArgs('/tmp/a.mp4')
    expect(args.join(' ')).toContain('blackdetect=d=0.5:pix_th=0.10')
    expect(args.join(' ')).toContain('silencedetect=n=-45dB:d=2')
    expect(args.join(' ')).toContain('volumedetect')
    // 只解码不落文件：null muxer 是"扫一遍"的关键
    expect(args[args.length - 1]).toBe('-')
    expect(args).toContain('null')
  })
})

describe('anchorQcIssue（素材时间 → 时间轴位置）', () => {
  const tracks: TimelineTrack[] = [{
    id: 'track-video', kind: 'video',
    clips: [
      // 从素材第 2 秒开始用，2 倍速：素材内 3s 落在时间轴 1500 + 500 = 2000ms
      { id: 'c1', assetPath: 'clip.mp4', startMs: 1500, durationMs: 4000, inMs: 2000, speed: 2 },
    ],
  }]

  it('按 inMs/speed 换算', () => {
    expect(anchorQcIssue(tracks, 'clip.mp4', { kind: 'black', startMs: 3000, message: '' }))
      .toEqual({ trackId: 'track-video', clipId: 'c1', startMs: 2000 })
  })

  it('落在裁剪区间外、换素材、没有时间都不硬指', () => {
    // 素材内 1s 在 inMs=2000 之前，这段根本没用到
    expect(anchorQcIssue(tracks, 'clip.mp4', { kind: 'black', startMs: 1000, message: '' })).toBeUndefined()
    expect(anchorQcIssue(tracks, 'other.mp4', { kind: 'black', startMs: 3000, message: '' })).toBeUndefined()
    expect(anchorQcIssue(tracks, 'clip.mp4', { kind: 'loud', message: '' })).toBeUndefined()
  })
})

describe.skipIf(!hasFfmpeg)('真机 ffmpeg：黑屏与静音都能扫出来', () => {
  it('黑屏视频报黑场、静音 WAV 报静音且不报削波', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'export-qc-'))
    dirs.push(dir)
    const black = join(dir, 'black.mp4')
    const silent = join(dir, 'silent.wav')
    await run(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=160x120:r=10', '-t', '2', '-pix_fmt', 'yuv420p', black])
    await run(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '4', '-c:a', 'pcm_s16le', silent])

    const video = await inspectExportQc(FFMPEG, black)
    expect(video).toBeTruthy()
    const blackIssue = video!.issues.find(issue => issue.kind === 'black')
    expect(blackIssue).toBeTruthy()
    expect(blackIssue!.startMs).toBeLessThan(200)

    const audio = await inspectExportQc(FFMPEG, silent)
    expect(audio).toBeTruthy()
    const silenceIssue = audio!.issues.find(issue => issue.kind === 'silence')
    expect(silenceIssue).toBeTruthy()
    expect(silenceIssue!.startMs).toBeLessThan(200)
    expect(audio!.issues.some(issue => issue.kind === 'loud')).toBe(false)
  }, 60_000)
})
