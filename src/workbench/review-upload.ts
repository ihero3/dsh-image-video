/**
 * 审片包上传（`P2-3` L1 的服务端那一半，客户端侧）。
 *
 * 一段话交代清楚这条链：本地导出的是**三件套**（`proxy.mp4` + 同名 `.srt` + `<基名>.review.json`），
 * 这里把其中真正需要出网的两样（代理视频、字幕）传上去，并把清单一并交上去换成一条链接：
 *
 * ```
 * POST  {base}/v1/reviews            建包（清单 + 已有评论一次带上去）→ reviewId / uploadUrl / manageToken
 * PUT   {uploadUrl}                  直传代理视频（**流式**，300 MB 不进内存）
 * PUT   {base}/v1/reviews/:id/subtitle   字幕原文（有才传）
 * POST  {base}/v1/reviews/:id/finalize   收尾：校验落盘、SRT→VTT、转 ready
 * ```
 *
 * 三条纪律，与本地侧同源：
 * - **一次审片 = 一条链接**：上传失败/想换片就重新建包，绝不往已经发出去的链接上覆盖画面
 *   （评审人拿着旧时间码去评论新画面＝静默错配，这类错最难发现）。
 * - **评论只上行不认状态**：本地已有的评论随包带上去给评审人当上下文，但 `resolved` 一律剥掉——
 *   「已处理」是作者本地的事，后端不接受这个字段的回写（`I-2` 单向默认）。
 * - **不静默失败**：每一步的 HTTP 状态与后端 `error.code` 都进消息，界面能说清是哪一步断的。
 */
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { pipeline } from 'node:stream/promises'
import type { ReviewManifest, ReviewNote, ReviewUploadResult } from './review-package.ts'

/**
 * 默认审片服务地址（可用环境变量 `DSH_REVIEW_BASE_URL` 覆盖）。
 *
 * 审片已并入主站后端，路由在**根** `/v1/reviews`（与网关 `/v1/*` 同级，
 * nginx 把 `/api|v1|...` 一起反代到 Go）；团队面板的 `/api/v1/team/reviews`
 * 是网页那一侧的事，插件不走它。不再是独立部署的 `review.threevideo.com`。
 */
export const DEFAULT_REVIEW_BASE_URL = 'https://www.threevideo.com'

/** 单个代理视频上限，与后端 `MAX_PROXY_BYTES` 同源（300 MB）。 */
export const MAX_REVIEW_UPLOAD_BYTES = 300 * 1024 * 1024

/** JSON 接口的超时：建包/收尾都是短请求，卡住要能报出来，不能一直转圈。 */
const JSON_TIMEOUT_MS = 20_000

/** 建包失败等 HTTP 错误：带上阶段与后端错误码，界面照原样说清楚。 */
export class ReviewUploadError extends Error {
  readonly stage: string
  readonly status?: number
  readonly code?: string

  constructor(stage: string, message: string, options: { status?: number; code?: string } = {}) {
    super(`${stage}失败：${message}`)
    this.name = 'ReviewUploadError'
    this.stage = stage
    if (options.status !== undefined) this.status = options.status
    if (options.code !== undefined) this.code = options.code
  }
}

/**
 * 规整服务地址：只认 http/https，去掉末尾斜杠。
 *
 * 为什么不在调用处随便拼字符串：`base + '/v1/reviews'` 遇到末尾斜杠就是 `//v1/reviews`，
 * 有的反代直接 404；而 `ftp://` 之类拼出来的地址 fetch 才炸，错误信息跟真实原因差得远。
 * @param raw - 用户填/默认的地址。
 * @returns 规整后的地址（无末尾斜杠）。
 * @throws {ReviewUploadError} 协议不认识或地址为空。
 */
export function normalizeReviewBaseUrl(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed === '') throw new ReviewUploadError('建包', '审片服务地址是空的')
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new ReviewUploadError('建包', `审片服务地址不是合法 URL：${trimmed}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ReviewUploadError('建包', `审片服务地址只支持 http/https，收到 ${url.protocol}`)
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

/**
 * 组装建包载荷。
 *
 * 字段名照抄后端契约（`server.mjs` 的 `POST /v1/reviews`），少一个就是 422；
 * 评论在这里剥掉 `resolved`：后端只 append，不接受作者本地状态的回写。
 * @param manifest - 审片清单。
 * @param notes - 要随包带上去的已有评论。
 * @returns 建包请求体。
 */
export function buildReviewCreatePayload(
  manifest: ReviewManifest,
  notes: readonly ReviewNote[],
): Record<string, unknown> {
  return {
    projectName: manifest.project.name,
    timelineId: manifest.timeline.id,
    timelineName: manifest.timeline.name,
    durationMs: manifest.timeline.durationMs,
    frameRate: manifest.timeline.frameRate,
    proxy: {
      width: manifest.proxy.width,
      height: manifest.proxy.height,
      bitrateKbps: manifest.proxy.bitrateKbps,
    },
    targets: manifest.targets.map(target => ({
      targetKind: target.targetKind,
      targetId: target.targetId,
      index: target.index,
      startMs: target.startMs,
      endMs: target.endMs,
    })),
    ...notes.length === 0
      ? {}
      : {
          notes: notes.map(note => ({
            targetKind: note.targetKind,
            targetId: note.targetId,
            ...note.atMs === undefined ? {} : { atMs: note.atMs },
            author: note.author,
            body: note.body,
          })),
        },
  }
}

/** 从后端错误体里挖出 `code` / `message`（拿不到就退回原始文本的头部）。 */
function parseFailureBody(text: string): { message: string; code?: string } {
  try {
    const parsed = JSON.parse(text) as { error?: { code?: unknown; message?: unknown } }
    const code = typeof parsed.error?.code === 'string' ? parsed.error.code : undefined
    const message = typeof parsed.error?.message === 'string' ? parsed.error.message : undefined
    if (message !== undefined) return code === undefined ? { message } : { message, code }
  } catch {
    // 非 JSON（反代 502 的 HTML 之类）：下面按纯文本截一段，仍然比「未知错误」有信息
  }
  const head = text.replace(/\s+/g, ' ').trim().slice(0, 200)
  return { message: head === '' ? '（响应体为空）' : head }
}

/** 发一个 JSON 请求（建包/收尾这类短请求），非 2xx 抛 {@link ReviewUploadError}。 */
async function postJson(
  stage: string,
  url: string,
  payload: unknown,
  bearer?: string,
): Promise<Record<string, unknown>> {
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...bearer === undefined ? {} : { authorization: `Bearer ${bearer}` },
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(JSON_TIMEOUT_MS),
    })
  } catch (error) {
    throw new ReviewUploadError(stage, `连不上审片服务（${error instanceof Error ? error.message : String(error)}）`)
  }
  const text = await response.text()
  if (!response.ok) {
    const failure = parseFailureBody(text)
    throw new ReviewUploadError(stage, `${response.status} ${failure.message}`, {
      status: response.status,
      ...failure.code === undefined ? {} : { code: failure.code },
    })
  }
  try {
    return text.trim() === '' ? {} : JSON.parse(text) as Record<string, unknown>
  } catch {
    throw new ReviewUploadError(stage, '服务端返回的不是 JSON')
  }
}

/**
 * 流式 PUT 一个文件。**不用 `fetch`**：`fetch` 传流要 `duplex:'half'` 且拿不到逐块写失败的现场；
 * `http.request` + `pipeline` 是「边读边写」，300 MB 的代理视频不会进内存，磁盘出错也能立刻抛出。
 * @param url - 目标地址（后端建的预签名直传地址）。
 * @param filePath - 本地文件。
 * @param bytes - 文件字节数（拿来显式写 `content-length`）。
 * @param stage - 出错时挂在哪个阶段。
 */
async function putFile(
  url: string,
  filePath: string,
  bytes: number,
  stage: string,
): Promise<void> {
  const target = new URL(url)
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest
  const status = await new Promise<{ code: number; body: string }>((resolve, reject) => {
    const request = send(target, {
      method: 'PUT',
      headers: { 'content-type': 'video/mp4', 'content-length': String(bytes) },
    }, response => {
      const chunks: string[] = []
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => { chunks.push(chunk) })
      response.on('end', () => { resolve({ code: response.statusCode ?? 0, body: chunks.join('') }) })
    })
    request.on('error', error => { reject(new ReviewUploadError(stage, error.message)) })
    void pipeline(createReadStream(filePath), request).catch((error: Error) => { reject(new ReviewUploadError(stage, error.message)) })
  })
  if (status.code < 200 || status.code >= 300) {
    const failure = parseFailureBody(status.body)
    throw new ReviewUploadError(stage, `${status.code} ${failure.message}`, {
      status: status.code,
      ...failure.code === undefined ? {} : { code: failure.code },
    })
  }
}

/** 字幕原文 PUT（HTTP 204，无响应体）。 */
async function putText(
  stage: string,
  url: string,
  text: string,
  bearer: string,
): Promise<void> {
  let response: Response
  try {
    response = await fetch(url, {
      method: 'PUT',
      headers: { 'content-type': 'text/plain; charset=utf-8', authorization: `Bearer ${bearer}` },
      body: text,
      signal: AbortSignal.timeout(JSON_TIMEOUT_MS),
    })
  } catch (error) {
    throw new ReviewUploadError(stage, `连不上审片服务（${error instanceof Error ? error.message : String(error)}）`)
  }
  if (!response.ok) {
    const failure = parseFailureBody(await response.text())
    throw new ReviewUploadError(stage, `${response.status} ${failure.message}`, {
      status: response.status,
      ...failure.code === undefined ? {} : { code: failure.code },
    })
  }
}

/**
 * 把一份审片包传上去，换一条可以发出去的链接。
 *
 * 副作用只有「网络上多了一条审片对象」；返回的 `reviewUrl` 由调用方决定要不要记住
 * （宿主记进 `workbench.json`，下次打开界面还能再发一次）。
 * @param input.baseUrl - 审片服务地址（会先过 {@link normalizeReviewBaseUrl}）。
 * @param input.manifest - 审片清单（锚点与时长以它为准）。
 * @param input.proxyPath - 本地 `proxy.mp4` 绝对路径。
 * @param input.subtitlePath - 同名字幕绝对路径（没有就不传）。
 * @param input.notes - 已有评论（随包带上去，评审人一打开就能看到上一轮意见）。
 * @returns 链接与上传明细。
 * @throws {ReviewUploadError} 任一步失败（带阶段与后端错误码）。
 */
export async function uploadReviewPackage(input: {
  baseUrl: string
  /** www 登录态 access token：建包端点走 `jwtAuth`，缺了就是 401。 */
  bearer?: string
  manifest: ReviewManifest
  proxyPath: string
  subtitlePath?: string
  notes?: readonly ReviewNote[]
}): Promise<ReviewUploadResult> {
  const base = normalizeReviewBaseUrl(input.baseUrl)
  const info = await stat(input.proxyPath).catch(() => undefined)
  if (info === undefined || info.size === 0) {
    // 上传一个空文件最坏：后端拒了还好，真收下就是评审人对着黑屏，比报错更难查
    throw new ReviewUploadError('上传代理视频', '代理视频不存在或为空：先导出审片包')
  }
  if (info.size > MAX_REVIEW_UPLOAD_BYTES) {
    throw new ReviewUploadError('上传代理视频', `代理视频 ${info.size} 字节，超过 ${MAX_REVIEW_UPLOAD_BYTES} 上限`)
  }

  const created = await postJson('建包', `${base}/v1/reviews`,
    buildReviewCreatePayload(input.manifest, input.notes ?? []), input.bearer)
  const reviewId = typeof created.reviewId === 'string' ? created.reviewId : ''
  const uploadUrl = typeof created.uploadUrl === 'string' ? created.uploadUrl : ''
  const manageToken = typeof created.manageToken === 'string' ? created.manageToken : ''
  if (reviewId === '' || uploadUrl === '' || manageToken === '') {
    throw new ReviewUploadError('建包', '服务端没回 reviewId / uploadUrl / manageToken')
  }

  await putFile(uploadUrl, input.proxyPath, info.size, '上传代理视频')

  let subtitleUploaded = false
  if (input.subtitlePath !== undefined) {
    const subtitle = await readFile(input.subtitlePath, 'utf8').catch(() => undefined)
    if (subtitle !== undefined && subtitle.trim() !== '') {
      await putText('上传字幕', `${base}/v1/reviews/${encodeURIComponent(reviewId)}/subtitle`, subtitle, manageToken)
      subtitleUploaded = true
    }
  }

  const finalized = await postJson('收尾',
    `${base}/v1/reviews/${encodeURIComponent(reviewId)}/finalize`, {}, manageToken)
  const reviewUrl = typeof finalized.reviewUrl === 'string'
    ? finalized.reviewUrl
    : `${base}/r/${reviewId}`

  const imported = created.import as { imported?: unknown; skipped?: unknown } | undefined
  const skipped = Array.isArray(imported?.skipped)
    ? (imported.skipped as Array<{ index?: unknown; reason?: unknown }>).map(entry => ({
        index: typeof entry.index === 'number' ? entry.index : 0,
        reason: typeof entry.reason === 'string' ? entry.reason : 'unknown',
      }))
    : []
  return {
    reviewId,
    reviewUrl,
    uploadedBytes: info.size,
    subtitleUploaded,
    notesImported: typeof imported?.imported === 'number' ? imported.imported : 0,
    notesSkipped: skipped,
  }
}
