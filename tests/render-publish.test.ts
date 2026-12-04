/**
 * 发布级导出（`P2-4`）：规范文件名 + 平台封面 + 交付清单。
 *
 * 真跑 ffmpeg：封面必须是**正好**平台推荐的尺寸（16:9 成片抽 3:4 封面要补边而不是拉伸），
 * 清单里的规格/时长/文件必须与磁盘上真实产出一致——只断言"参数传下去了"证明不了这些。
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { RenderService, probeMediaSpec } from '../src/media/render.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'
import { resolvePlatform } from '../src/workbench/publish-spec.ts'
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
function timeline(video: string, subtitle = false): TimelineRecord {
  return {
    schemaVersion: 4, id: 'tml-pub', projectId: 'prj-1', name: '第1集', frameRate: 30, burnSubtitles: subtitle,
    exportFormat: { width: 320, height: 180, frameRate: 30 },
    tracks: [
      { id: 'v1', kind: 'video', clips: [{ id: 'c1', assetPath: video, startMs: 0, durationMs: 1000 }] },
      ...subtitle
        ? [{
            id: 's1', kind: 'subtitle' as const,
            clips: [{ id: 'sub1', text: '第一句', startMs: 0, durationMs: 900 }],
          }]
        : [],
    ],
    createdAt: '', updatedAt: '',
  }
}

describe('publish export (P2-4)', () => {
  it('writes the planned file name, a platform-sized cover and a manifest', async () => {
    const work = await temp('dsh-pub-work-')
    const outputs = await temp('dsh-pub-out-')
    const video = await makeVideo(work, 'v.mp4', 1)
    const service = new RenderService({ outputsDir: outputs })
    const platform = resolvePlatform('douyin')
    const result = await service.render(timeline(video, true), {
      publish: {
        fileName: '霓虹雨夜-第1集-douyin.mp4',
        cover: { width: platform.coverWidth, height: platform.coverHeight, atMs: 200 },
        manifest: { platform: platform.id, title: '霓虹雨夜 · 第1集', tags: ['科幻'] },
      },
    })
    // 成片用规范文件名（不是时间戳随机名）
    expect(basename(result.outputPath)).toBe('霓虹雨夜-第1集-douyin.mp4')
    // 封面与成片同名 `.jpg`，且尺寸正好是平台的封面尺寸（不是 480 宽缩略图）
    expect(result.coverPath).toBeDefined()
    expect(basename(result.coverPath!)).toBe('霓虹雨夜-第1集-douyin.jpg')
    const coverSpec = await probeMediaSpec(FFMPEG, result.coverPath!)
    expect(coverSpec?.width).toBe(platform.coverWidth)
    expect(coverSpec?.height).toBe(platform.coverHeight)
    // 清单与成片同名 `.json`，内容对得上磁盘
    expect(result.manifestPath).toBeDefined()
    expect(basename(result.manifestPath!)).toBe('霓虹雨夜-第1集-douyin.json')
    const manifest = JSON.parse(await readFile(result.manifestPath!, 'utf8')) as Record<string, unknown>
    expect(manifest.schemaVersion).toBe(1)
    expect(manifest.platform).toBe('douyin')
    expect(manifest.title).toBe('霓虹雨夜 · 第1集')
    expect(manifest.durationMs).toBe(result.durationMs)
    expect(manifest.bytes).toBe((await stat(result.outputPath)).size)
    expect(manifest.format).toMatchObject({ width: 320, height: 180, frameRate: 30 })
    expect(manifest.files).toMatchObject({
      video: '霓虹雨夜-第1集-douyin.mp4',
      cover: '霓虹雨夜-第1集-douyin.jpg',
      subtitle: '霓虹雨夜-第1集-douyin.srt',
    })
  }, 90_000)

  it('still exports the video when the cover cannot be extracted', async () => {
    const work = await temp('dsh-pub2-work-')
    const outputs = await temp('dsh-pub2-out-')
    const video = await makeVideo(work, 'v.mp4', 1)
    const service = new RenderService({ outputsDir: outputs })
    // 封面位置远超片长：抽帧会被夹到片尾前，不该影响成片与清单
    const result = await service.render(timeline(video), {
      publish: { fileName: 'pub.mp4', cover: { width: 1080, height: 1440, atMs: 999_999 } },
    })
    expect((await stat(result.outputPath)).size).toBeGreaterThan(1000)
    expect(result.manifestPath).toBeDefined()
  }, 90_000)

  it('leaves the old behaviour untouched when no publish options are given', async () => {
    const work = await temp('dsh-pub3-work-')
    const outputs = await temp('dsh-pub3-out-')
    const video = await makeVideo(work, 'v.mp4', 1)
    const service = new RenderService({ outputsDir: outputs })
    const result = await service.render(timeline(video), { fileName: 'plain.mp4' })
    expect(basename(result.outputPath)).toBe('plain.mp4')
    // 没请求发布规格 → 不产出封面与清单（老流程零变化）
    expect(result.coverPath).toBeUndefined()
    expect(result.manifestPath).toBeUndefined()
    expect(result.thumbnailPath).toMatch(/-thumb\.jpg$/u)
  }, 90_000)
})
