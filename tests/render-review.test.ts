/**
 * 审片包落盘（`P2-3` L1）：真跑 ffmpeg，验证 proxy 是**代理档位**、srt 与 review.json 与它同名成组。
 *
 * 只断言「参数传下去了」证明不了这些：规格要实测（`probeMediaSpec`），文件名要对得上磁盘，
 * 清单里的时长要与真实成片一致。
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { RenderRegistry } from '../src/media/render-registry.ts'
import { RenderService, probeMediaSpec } from '../src/media/render.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'
import {
  REVIEW_PROXY_BITRATE_KBPS, buildReviewManifest, buildReviewProxyFormat,
} from '../src/workbench/review-package.ts'
import { FFMPEG } from './ffmpeg-path.ts'

/** 等到任务不再 running（宿主用例不许固定 sleep）。 */
async function pollUntil<T>(probe: () => Promise<T>, done: (value: T) => boolean, timeoutMs = 60_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (done(value) || Date.now() > deadline) return value
    await new Promise(resolve => setTimeout(resolve, 40))
  }
}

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
function timeline(video: string): TimelineRecord {
  return {
    schemaVersion: 4, id: 'tml-review', projectId: 'prj-1', name: '第1集', frameRate: 30, burnSubtitles: false,
    // 成片规格是 1080p：代理必须**真的降下来**，只改文件名不算
    exportFormat: { width: 1920, height: 1080, frameRate: 30 },
    tracks: [
      { id: 'v1', kind: 'video', clips: [{ id: 'c1', shotId: 's1', assetPath: video, startMs: 0, durationMs: 1000 }] },
      { id: 's1', kind: 'subtitle', clips: [{ id: 'sub1', text: '第一句', startMs: 0, durationMs: 900 }] },
    ],
    createdAt: '', updatedAt: '',
  }
}

describe('审片包落盘（P2-3 L1）', () => {
  it('proxy 按代理档位出片，srt 与 review.json 与它同名成组', async () => {
    const work = await temp('dsh-review-work-')
    const outputs = await temp('dsh-review-out-')
    const video = await makeVideo(work, 'v.mp4', 1)
    const source = timeline(video)
    const service = new RenderService({ outputsDir: outputs })
    const review = buildReviewManifest({
      timeline: source, project: { id: 'prj-1', name: '霓虹雨夜' }, fileName: '霓虹雨夜-第1集-审片.mp4',
      now: () => new Date('2026-12-05T10:00:00.000Z'),
    })

    // 走 `RenderRegistry.start`（RPC 真正调的入口）：一是证明 `fileName / exportFormat /
    // sidecar` 三个选项都穿过了队列，二是覆盖「排队中 status 仍是 running」的等待口径
    const registry = new RenderRegistry({ render: service })
    const job = registry.start(source, {
      fileName: '霓虹雨夜-第1集-审片.mp4',
      exportFormat: buildReviewProxyFormat(source),
      sidecar: { suffix: '.review.json', content: review },
    })
    const done = await pollUntil(async () => registry.get(job.id), current => current?.status !== 'running')
    expect(done?.status).toBe('succeeded')
    expect(done?.error).toBeUndefined()
    const result = { outputPath: done?.outputPath ?? '', sidecarPath: done?.sidecarPath }

    // 三件套同名成组（srt 由渲染器写、任务快照里不带路径，所以直接查磁盘）
    expect(basename(result.outputPath)).toBe('霓虹雨夜-第1集-审片.mp4')
    expect((await stat(join(outputs, '霓虹雨夜-第1集-审片.srt'))).size).toBeGreaterThan(0)
    expect(result.sidecarPath).toBeDefined()
    expect(basename(result.sidecarPath!)).toBe('霓虹雨夜-第1集-审片.review.json')

    // 实测规格：真的降到 640x360，不是 1080p 换个名字
    const spec = await probeMediaSpec(FFMPEG, result.outputPath)
    expect(spec?.width).toBe(640)
    expect(spec?.height).toBe(360)

    // 清单内容与磁盘一致：时长、文件名、锚点
    const written = JSON.parse(await readFile(result.sidecarPath!, 'utf8')) as typeof review
    expect(written.proxy).toEqual({
      fileName: '霓虹雨夜-第1集-审片.mp4', width: 640, height: 360, bitrateKbps: REVIEW_PROXY_BITRATE_KBPS,
    })
    expect(written.timeline.durationMs).toBe(1000)
    expect(written.subtitle).toEqual({ fileName: '霓虹雨夜-第1集-审片.srt' })
    expect(written.targets).toEqual([{ targetKind: 'shot', targetId: 's1', index: 1, startMs: 0, endMs: 1000 }])
    expect(written.exportedAt).toBe('2026-12-05T10:00:00.000Z')
    // proxy 不该是个上百 MB 的东西：1 秒 640x360@800k 落在几百 KB 内
    expect((await stat(result.outputPath)).size).toBeLessThan(400 * 1024)
  })

  it('伴生后缀带路径分隔符直接拒（路径穿越），不写文件', async () => {
    const work = await temp('dsh-review-bad-')
    const outputs = await temp('dsh-review-bad-out-')
    const video = await makeVideo(work, 'v.mp4', 1)
    const service = new RenderService({ outputsDir: outputs })
    await expect(service.render({ ...timeline(video), exportFormat: buildReviewProxyFormat(timeline(video)) }, {
      fileName: '坏后缀.mp4',
      sidecar: { suffix: '/../evil.json', content: {} },
    })).rejects.toThrow(/非法的伴生文件后缀/)
  })
})
