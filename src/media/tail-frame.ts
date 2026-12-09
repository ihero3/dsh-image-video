/**
 * 视频**尾帧**提取（分镜视频首尾帧链接）。
 *
 * 目的只有一个：让"上一镜的最后一帧"成为"下一镜视频的第一帧"，跨镜动作才连得上。
 * 与 `host/rpc.ts` 里"提取提示词取第 1 秒一帧"不同——那里要看画面内容，取开头更稳；
 * 这里要的是**收尾那一帧**，所以从尾部回退 `TAIL_FRAME_SEEK_SECONDS` 再逐帧覆盖写同一个
 * 文件（image2 muxer 的 `-update 1` 语义），最终落盘的就是最后解码出的那一帧。
 *
 * 失败口径（owner 已确认）：抽不到就**回落本镜首帧图**，由调用方决定；本函数只如实抛错，
 * 不返回空文件、不伪造一张黑图。
 */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { probeFfmpeg } from './ffmpeg.ts'

/** 从尾部回退的秒数：只解码最后一小段，兼顾"真的最后一帧"与耗时。 */
export const TAIL_FRAME_SEEK_SECONDS = 0.5

/** 尾帧长边上限：视频产出最高 1080P，压到 1280 足够当下一镜首帧。 */
const TAIL_FRAME_LONG_EDGE = 1280

/**
 * 抽出一段视频的最后一帧，落到临时 jpg。
 *
 * @param path - 视频绝对路径。
 * @param signal - 取消信号；取消会终止 ffmpeg。
 * @returns 临时 jpg 的绝对路径（调用方负责用完删除）。
 * @throws {Error} 宿主没有可用的 ffmpeg、或 ffmpeg 提取失败时。
 */
export async function extractVideoTailFrame(path: string, signal?: AbortSignal): Promise<string> {
  const probe = await probeFfmpeg()
  const ffmpeg = probe.path
  if (!probe.available || ffmpeg === undefined) {
    throw new Error(`提取视频尾帧需要 ffmpeg：${probe.message ?? '未找到可执行文件'}`)
  }
  const out = join(tmpdir(), `dsh-tail-${randomBytes(6).toString('hex')}.jpg`)
  try {
    await new Promise<void>((resolveCall, rejectCall) => {
      const child = spawn(ffmpeg, [
        '-y', '-hide_banner', '-loglevel', 'error',
        // 从尾部回退一小段再解码；`-update 1` 让每一帧都覆盖写同一个文件，最后一帧留下
        '-sseof', `-${TAIL_FRAME_SEEK_SECONDS}`, '-i', path,
        '-update', '1', '-q:v', '2', '-vf', `scale=${TAIL_FRAME_LONG_EDGE}:-2`, out,
      ], { stdio: 'ignore' })
      const onAbort = (): void => { child.kill('SIGKILL') }
      signal?.addEventListener('abort', onAbort, { once: true })
      child.on('error', rejectCall)
      child.on('close', code => {
        signal?.removeEventListener('abort', onAbort)
        if (code === 0) resolveCall()
        else rejectCall(new Error(`ffmpeg 提取视频尾帧失败（退出码 ${String(code)}）`))
      })
    })
  } catch (thrown) {
    await rm(out, { force: true }).catch(() => {})
    throw thrown
  }
  // 退出码 0 但没落盘（坏容器 / 零帧视频）：同样按失败处理，不把空路径交给视频工具
  const written = await stat(out).then(item => item.size > 0).catch(() => false)
  if (!written) {
    await rm(out, { force: true }).catch(() => {})
    throw new Error('ffmpeg 没有产出尾帧（视频可能没有可解码的画面帧）')
  }
  return out
}
