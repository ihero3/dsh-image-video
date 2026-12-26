/**
 * 视频品牌水印后处理（图片水印的同一套 WatermarkConfig）。
 *
 * 图片走 sharp 内存合成；视频需要 ffmpeg：下载到 outputs 后用同一套
 * `buildWatermarkSvg` 生成透明 PNG，再 overlay 到整段视频上。这样图片与视频
 * 共用位置、透明度、字号与柔光配置，避免两套观感。
 *
 * 失败开放：水印是装饰性后处理，任何异常或缺少 ffmpeg 都不能让用户的付费视频丢失，
 * 因此失败时保留原视频并返回原因，由结果 notes 如实告知。
 *
 * @module dsh-image-video/media/video-watermark
 */
import { spawn } from 'node:child_process'
import { rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import sharp from 'sharp'
import type { WatermarkConfig } from '../config.ts'
import { buildWatermarkSvg } from '../watermark.ts'
import { probeFfmpeg } from './ffmpeg.ts'
import { probeMediaSpec } from './render.ts'

export interface VideoWatermarkResult {
  /** 是否真的把水印叠进了成片（关闭 / 名称为空 / 失败时为 false）。 */
  readonly applied: boolean
  /** 水印后成片字节数（仅在 applied=true 时返回）。 */
  readonly bytes?: number
  /** 未应用时的原因（供结果 notes 透明告知）；正常应用或缺省不返回。 */
  readonly note?: string
}

let tempSequence = 0

/** 与 outputs 同目录的临时文件名（pid + 递增序号，避免并发撞名）。 */
function tempPath(inputPath: string, extension: string): string {
  return join(dirname(inputPath), `.wm-${process.pid}-${++tempSequence}${extension}`)
}

/** Windows 上文件可能被占用/杀软扫描短暂拒绝 rename，退避重试。 */
async function renameWithRetry(source: string, target: string): Promise<void> {
  let lastError: unknown
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await rename(source, target)
      return
    } catch (error) {
      lastError = error
      await new Promise(resolve => setTimeout(resolve, 60 * (attempt + 1)))
    }
  }
  throw lastError instanceof Error ? lastError : new Error('临时视频重命名失败')
}

/** 运行 ffmpeg（参数数组、不经过 shell），收集 stderr 供失败说明。 */
function runFfmpeg(
  ffmpegPath: string,
  args: readonly string[],
  signal?: AbortSignal,
): Promise<{ code: number; stderr: string }> {
  return new Promise(resolve => {
    const child = spawn(ffmpegPath, [...args], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr?.on('data', (chunk: Buffer | string) => {
      if (stderr.length < 4_000) stderr += String(chunk)
    })
    const onAbort = (): void => { child.kill() }
    signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', error => {
      signal?.removeEventListener('abort', onAbort)
      resolve({ code: -1, stderr: error.message })
    })
    child.on('close', code => {
      signal?.removeEventListener('abort', onAbort)
      resolve({ code: code ?? -1, stderr })
    })
  })
}

/**
 * 给已落盘的视频加品牌水印（原地替换，失败保留原视频）。
 * @param inputPath - outputs 里的最终视频文件。
 * @param config - 水印配置（enabled / text 已由运行时默认值解析）。
 * @param signal - 取消信号（取消时 kill ffmpeg，失败开放保留原视频）。
 * @returns 是否应用、最终字节数与未应用原因。
 */
export async function applyVideoWatermark(
  inputPath: string,
  config: WatermarkConfig,
  signal?: AbortSignal,
): Promise<VideoWatermarkResult> {
  const text = config.text.trim()
  if (!config.enabled) return { applied: false }
  if (text === '') {
    return { applied: false, note: '视频水印未合成：水印名称为空，已保留原视频' }
  }
  const probe = await probeFfmpeg()
  if (!probe.available || probe.path === undefined) {
    return { applied: false, note: `视频水印未合成：${probe.message ?? '未找到 ffmpeg'}，已保留原视频` }
  }
  const spec = await probeMediaSpec(probe.path, inputPath)
  if (spec?.width === undefined || spec.height === undefined) {
    return { applied: false, note: '视频水印未合成：无法读取视频尺寸，已保留原视频' }
  }
  const videoPath = tempPath(inputPath, '.mp4')
  const watermarkPath = tempPath(inputPath, '.png')
  try {
    const svg = buildWatermarkSvg(spec.width, spec.height, text, config)
    const png = await sharp(Buffer.from(svg)).png().toBuffer()
    await writeFile(watermarkPath, png)
    const result = await runFfmpeg(probe.path, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', inputPath,
      '-i', watermarkPath,
      '-filter_complex', '[0:v][1:v]overlay=0:0:format=auto[v]',
      '-map', '[v]', '-map', '0:a?',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
      '-c:a', 'copy', '-movflags', '+faststart',
      videoPath,
    ], signal)
    if (result.code !== 0) {
      const detail = result.stderr.trim() === '' ? '' : `：${result.stderr.trim().slice(0, 160)}`
      return { applied: false, note: `视频水印未合成（ffmpeg 退出码 ${result.code}${detail}），已保留原视频` }
    }
    const info = await stat(videoPath)
    if (info.size <= 0) {
      return { applied: false, note: '视频水印未合成（输出为空），已保留原视频' }
    }
    await renameWithRetry(videoPath, inputPath)
    return { applied: true, bytes: info.size }
  } catch (error) {
    return {
      applied: false,
      note: `视频水印未合成（${error instanceof Error ? error.message : String(error)}），已保留原视频`,
    }
  } finally {
    await rm(watermarkPath, { force: true, maxRetries: 3, retryDelay: 50 }).catch(() => {})
    await rm(videoPath, { force: true, maxRetries: 3, retryDelay: 50 }).catch(() => {})
  }
}
