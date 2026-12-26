/**
 * 视频水印后处理测试：本机有 ffmpeg 时真实造片 → 叠字 → 抽帧核对；
 * 关闭 / 名称为空时原视频必须保持不变（默认不加水印）。
 */
import { describe, it, expect } from 'vitest'
import { execFile } from 'node:child_process'
import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { applyVideoWatermark } from '../src/media/video-watermark.ts'
import type { WatermarkConfig } from '../src/config.ts'

const execFileAsync = promisify(execFile)

const hasFfmpeg = await (async () => {
  try {
    await execFileAsync('ffmpeg', ['-version'])
    return true
  } catch {
    return false
  }
})()

const baseConfig: WatermarkConfig = {
  enabled: true,
  text: 'Brand',
  opacity: 0.68,
  position: 'bottom-right',
  fontSizeRatio: 0.032,
  marginXRatio: 0.028,
  marginYRatio: 0.012,
  glowEnabled: true,
  glowColor: '#ffffff',
  glowBlurRatio: 0.18,
}

/** 抽一帧并统计偏白的像素（原片是纯蓝，没有 R/G 高的像素）。 */
async function whitePixels(video: string, frame: string): Promise<number> {
  await execFileAsync('ffmpeg', ['-y', '-v', 'error', '-ss', '0.5', '-i', video, '-frames:v', '1', frame])
  const { data } = await sharp(frame).raw().toBuffer({ resolveWithObject: true })
  let count = 0
  for (let index = 0; index < data.length; index += 3) {
    if ((data[index] ?? 0) > 80 && (data[index + 1] ?? 0) > 80) count += 1
  }
  return count
}

describe.skipIf(!hasFfmpeg)('视频水印后处理', () => {
  it('启用 + 有名称 → 真实叠字；关闭 / 名称为空 → 原视频不变', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-video-wm-'))
    try {
      const source = join(dir, 'src.mp4')
      const before = join(dir, 'before.mp4')
      await execFileAsync('ffmpeg', [
        '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=320x240:d=1:r=25',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', source,
      ])
      await copyFile(source, before)
      const originalSize = (await stat(source)).size

      const watermarked = await applyVideoWatermark(source, baseConfig)
      expect(watermarked.applied).toBe(true)
      expect(watermarked.bytes).toBeGreaterThan(0)
      expect((await stat(source)).size).toBe(watermarked.bytes)
      expect((await stat(source)).size).not.toBe(originalSize)
      expect(await whitePixels(before, join(dir, 'before.png'))).toBe(0)
      expect(await whitePixels(source, join(dir, 'after.png'))).toBeGreaterThan(0)

      const disabled = await applyVideoWatermark(source, { ...baseConfig, enabled: false })
      expect(disabled.applied).toBe(false)
      expect(disabled.note).toBeUndefined()
      expect((await stat(source)).size).toBe(watermarked.bytes)

      const noName = await applyVideoWatermark(source, { ...baseConfig, text: '   ' })
      expect(noName.applied).toBe(false)
      expect(noName.note).toContain('水印名称为空')
      expect((await stat(source)).size).toBe(watermarked.bytes)
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  })
})
