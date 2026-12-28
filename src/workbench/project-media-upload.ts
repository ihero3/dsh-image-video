/**
 * P2-4 L3-A 成片上传：申请票据 → 直传字节 → 确认落桶。
 *
 * 只传**成片/封面/字幕**，素材字节仍只在本机（唯一真源）。这条链与审片
 * （`review-upload.ts`）同一套已验证的时序，区别只有一点：确认之后服务端会
 * 按 `created_at` 裁掉最老的成片，插件这边不用管。
 *
 * 三条纪律：
 * - **流式上传**：1 GB 的成片不进内存，`pipeline(createReadStream, request)` 边读边写。
 * - **失败回滚**：申请票据时服务端已经落了一行 `bytes=0` 的待确认记录；
 *   传字节或确认失败要把它删掉，不留播不了的幽灵条目。
 * - **不静默成功**：确认端点的 409 `MEDIA_NOT_UPLOADED` 照原样抛（阶段 + 状态 + code），
 *   界面能说清是「没传上去」而不是「传完了但列表没刷出来」。
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { extname } from 'node:path'
import { pipeline } from 'node:stream/promises'
import {
  confirmCloudMedia, createCloudMediaUpload, deleteCloudMedia, ProjectCloudError,
  type CloudProjectMedia, type ProjectCloudRequest,
} from './project-cloud.ts'

/** 单文件上限，与服务端 `MaxProjectMediaBytes` 同源（1 GB）。 */
export const MAX_CLOUD_MEDIA_BYTES = 1024 * 1024 * 1024

/**
 * 探测结果里用得上的三项。
 *
 * 与 `media/render.ts` 的 `probeMediaSpec` 同形（那里返回 `{width,height,fps,durationMs,hasAudio}`），
 * 这里只声明上传需要的那部分，好让测试不必造一个完整的 spec。
 */
export interface MediaSpec {
  readonly durationMs?: number
  readonly width?: number
  readonly height?: number
}

/** 只认正整数：0 / NaN / 负数一律当"没探到"，别把它们塞进申请体。 */
function positiveInt(value: number | undefined): number | undefined {
  return value !== undefined && Number.isInteger(value) && value > 0 ? value : undefined
}

/** 扩展名 → 上传时的 `content-type`（presigned PUT 未签 content-type，写对就行）。 */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.m4v': 'video/x-m4v',
}

/**
 * 服务端 `domain.mediaExtsForKind(video)` 的同源白名单。**本地先拒**：
 * 不然要等「申请地址」打了个来回才收到 422，白等一次网络。
 * 不含 mkv —— 浏览器 `<video>` 放不了 matroska，传上去只会是「看得见放不了」。
 */
const UPLOADABLE_VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'webm', 'm4v'])

/** 上传失败：带阶段（申请地址/上传/确认）与服务端错误码，界面照原样说清楚。 */
export class ProjectMediaUploadError extends Error {
  readonly stage: string
  readonly status?: number
  readonly code?: string

  constructor(stage: string, message: string, options: { status?: number; code?: string } = {}) {
    super(`${stage}失败：${message}`)
    this.name = 'ProjectMediaUploadError'
    this.stage = stage
    if (options.status !== undefined) this.status = options.status
    if (options.code !== undefined) this.code = options.code
  }
}

/** 从错误体里挖 `code` / `message`（与审片同一套：兼容 `{error:{...}}` 与顶层 `{code,message}`）。 */
function failureOf(text: string): { message: string; code?: string } {
  try {
    const parsed = JSON.parse(text) as {
      error?: { code?: unknown; message?: unknown }
      code?: unknown
      message?: unknown
    }
    const nested = parsed.error ?? parsed
    const code = typeof nested.code === 'string' ? nested.code : undefined
    const message = typeof nested.message === 'string' ? nested.message : undefined
    if (message !== undefined) return code === undefined ? { message } : { message, code }
  } catch {
    // 非 JSON（反代 502 的 HTML 之类）：截一段原文，比「未知错误」有信息
  }
  const head = text.replace(/\s+/g, ' ').trim().slice(0, 200)
  return { message: head === '' ? '（响应体为空）' : head }
}

/**
 * 流式 PUT 一个文件。**不用 `fetch`**：1 GB 的体量拿不到逐块失败的现场，
 * 而 `http.request` + `pipeline` 是边读边写，磁盘出错能立刻中断。
 * @param url - presigned 直传地址。
 * @param filePath - 本地文件。
 * @param bytes - 显式写 `content-length`（S3 不接受 chunked 的 presigned PUT）。
 * @param contentType - 按扩展名推的 MIME。
 * @param stage - 出错时挂在哪个阶段。
 */
async function putFileStream(
  url: string,
  filePath: string,
  bytes: number,
  contentType: string,
  stage: string,
): Promise<void> {
  const target = new URL(url)
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest
  const status = await new Promise<{ code: number; body: string }>((resolve, reject) => {
    const request = send(target, {
      method: 'PUT',
      headers: { 'content-type': contentType, 'content-length': String(bytes) },
    }, response => {
      const chunks: string[] = []
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => { chunks.push(chunk) })
      response.on('end', () => { resolve({ code: response.statusCode ?? 0, body: chunks.join('') }) })
    })
    request.on('error', error => { reject(new ProjectMediaUploadError(stage, error.message)) })
    void pipeline(createReadStream(filePath), request)
      .catch((error: Error) => { reject(new ProjectMediaUploadError(stage, error.message)) })
  })
  if (status.code < 200 || status.code >= 300) {
    const failure = failureOf(status.body)
    throw new ProjectMediaUploadError(stage, `${status.code} ${failure.message}`, {
      status: status.code,
      ...failure.code === undefined ? {} : { code: failure.code },
    })
  }
}

/** 流式算 SHA-256：1 GB 成片不进内存，供服务端做内容去重。 */
async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(filePath), hash)
  return hash.digest('hex')
}

/**
 * 把一个本地视频传成项目成片。
 *
 * 调用前 `filePath` 必须已经通过宿主的 outputs 目录边界检查（宿主管这事，
 * 这一层只负责字节与协议，不做路径策略）。
 * @param input.cloud - 协议层请求（baseUrl/bearer/fetch/signal）。
 * @param input.projectId - **云端**项目 id（不是本地项目 id）。
 * @param input.filePath - 本地成片绝对路径。
 * @param input.revision - 上传时对应的云端项目版本（0/缺省 = 未关联）。
 * @param input.probe - 探测时长/分辨率的注入点（宿主给 ffmpeg，测试给替身）。
 * @returns 确认后的条目（带服务端现签的下载地址）。
 * @throws {ProjectMediaUploadError} 申请/上传/确认任一步失败（带阶段与 code）。
 */
export async function uploadCloudMedia(input: {
  readonly cloud: ProjectCloudRequest
  readonly projectId: string
  readonly filePath: string
  readonly revision?: number
  readonly probe?: (filePath: string) => Promise<MediaSpec | undefined>
}): Promise<CloudProjectMedia> {
  const info = await stat(input.filePath).catch(() => undefined)
  if (info === undefined || !info.isFile() || info.size === 0) {
    // 空文件传上去最坏：确认端点头像过了，网页端对着黑屏，比报错难查得多
    throw new ProjectMediaUploadError('上传成片', '文件不存在或为空')
  }
  if (info.size > MAX_CLOUD_MEDIA_BYTES) {
    throw new ProjectMediaUploadError(
      '上传成片',
      `${info.size} 字节超过 ${MAX_CLOUD_MEDIA_BYTES} 上限：传 720p 代理或裁短再传`,
      { code: 'MEDIA_TOO_LARGE', status: 413 },
    )
  }
  const fileName = input.filePath.split(/[\\/]/).pop() ?? input.filePath
  const extension = extname(fileName).toLowerCase()
  // 没有扩展名时服务端按 kind 兜底成 mp4（照顾「第01集 成片」这类导出命名），本地跟着放行
  if (extension !== '' && !UPLOADABLE_VIDEO_EXTENSIONS.has(extension.slice(1))) {
    throw new ProjectMediaUploadError(
      '上传成片',
      `成片格式 ${extension} 不能上传：网页播放器只支持 mp4 / mov / webm / m4v（mkv 请先导出 mp4）`,
      { code: 'MEDIA_BAD_NAME', status: 422 },
    )
  }
  const contentType = CONTENT_TYPES[extension] ?? 'application/octet-stream'

  // 时长/分辨率**必须由客户端送**：服务端 Confirm 只做 HEAD 拿字节数，不探测媒体
  // （2026-12-11 真机实测：不送就恒为 0，网页列表显示 0:00、详情页显示 0×0）。
  // 探测失败不进错误路径：网页靠媒体自身的元数据也能播，只是列表少一行信息。
  const spec = input.probe === undefined
    ? undefined
    : await input.probe(input.filePath).catch(() => undefined)
  const durationMs = positiveInt(spec?.durationMs)
  const width = positiveInt(spec?.width)
  const height = positiveInt(spec?.height)

  const contentHash = await sha256File(input.filePath).catch(() => undefined)
  let ticket: Awaited<ReturnType<typeof createCloudMediaUpload>>
  try {
    ticket = await createCloudMediaUpload({
      ...input.cloud,
      projectId: input.projectId,
      kind: 'video',
      fileName,
      bytes: info.size,
      revision: input.revision ?? 0,
      ...contentHash === undefined ? {} : { contentHash },
      ...durationMs === undefined ? {} : { durationMs },
      ...width === undefined ? {} : { width },
      ...height === undefined ? {} : { height },
    })
  } catch (error) {
    throw wrap('申请上传地址', error)
  }
  // 服务端内容去重命中：直接回既有条目，不 PUT、不确认、不产生新版本条目。
  if (ticket.duplicate === true && ticket.media !== undefined) return ticket.media

  try {
    await putFileStream(ticket.uploadUrl, input.filePath, info.size, contentType, '上传成片')
  } catch (error) {
    await rollback(input.cloud, input.projectId, ticket.mediaId)
    throw error
  }

  try {
    return await confirmCloudMedia({
      ...input.cloud,
      projectId: input.projectId,
      mediaId: ticket.mediaId,
    })
  } catch (error) {
    // 409 说明对象没落桶（网络断了 / 空间满），待确认行必须删掉才能再传
    await rollback(input.cloud, input.projectId, ticket.mediaId)
    throw wrap('确认上传', error)
  }
}

/** 把协议层的错误换成带阶段的错误；已经是本层错误就原样抛（别套两层「失败」）。 */
function wrap(stage: string, error: unknown): ProjectMediaUploadError {
  if (error instanceof ProjectMediaUploadError) return error
  if (error instanceof ProjectCloudError) {
    return new ProjectMediaUploadError(stage, error.message, { status: error.status, code: error.code })
  }
  return new ProjectMediaUploadError(stage, error instanceof Error ? error.message : String(error))
}

/** 删掉传失败的待确认行。**失败不覆盖原始错误**：用户要知道的是「为什么没传上」。 */
async function rollback(
  cloud: ProjectCloudRequest,
  projectId: string,
  mediaId: string,
): Promise<void> {
  try {
    await deleteCloudMedia({ ...cloud, projectId, mediaId })
  } catch {
    // 留一条 bytes=0 的幽灵也不该挡住真正的报错；服务端读取时会顺带清理超期待确认行
  }
}
