/**
 * 渲染输出文件名加固（第九节 9.3）：`RenderService.render({fileName})` 是公共 API，
 * 必须与只读的 media-route 用同一套 basename 白名单；否则 RPC 一旦透传就是写侧路径穿越。
 * 用「反向证明」口径：非法名在探测 ffmpeg 之前就拒（probe 计数为 0）。
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RenderService } from '../src/media/render.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

const emptyTimeline = { tracks: [] } as unknown as TimelineRecord

describe('render output filename hardening', () => {
  it('rejects path traversal and non-file names before any ffmpeg probe', async () => {
    const outputsDir = await mkdtemp(join(tmpdir(), 'iv-render-name-'))
    let probes = 0
    try {
      const service = new RenderService({
        outputsDir,
        probe: async () => { probes += 1; return { available: false, message: 'probe 不该被调用' } },
      })
      for (const fileName of ['../escape.mp4', 'sub/dir.mp4', '..\\escape.mp4', 'C:\\x\\y.mp4', '', '.', '..']) {
        await expect(service.render(emptyTimeline, { fileName })).rejects.toMatchObject({ code: 'MEDIA_OUTPUT_INVALID' })
      }
      expect(probes).toBe(0)
    } finally {
      await rm(outputsDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  })

  it('accepts a plain basename (guard is not over-broad)', async () => {
    const outputsDir = await mkdtemp(join(tmpdir(), 'iv-render-name-'))
    try {
      const service = new RenderService({
        outputsDir,
        probe: async () => ({ available: false, message: 'ffmpeg 不可用（预期的护栏探测）' }),
      })
      // 文件名通过校验后应继续到 ffmpeg 探测，而不是 MEDIA_OUTPUT_INVALID。
      await expect(service.render(emptyTimeline, { fileName: 'take-01.mp4' }))
        .rejects.toMatchObject({ code: 'MEDIA_FFMPEG_UNAVAILABLE' })
    } finally {
      await rm(outputsDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  })
})
