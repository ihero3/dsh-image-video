/**
 * P2-3 L2 云端项目镜像的纯协议层：六个端点、统一错误体、409 冲突携带远端正文。
 *
 * 与 `skill-cloud.ts` 同一条纪律：这里只管「发什么、收什么、失败是什么」，
 * 不碰本地项目目录、不写 store、不替用户选边。bearer / fetch 由宿主注入，
 * 所以这一层在 Node 与浏览器两边都能被测试直接钉住。
 *
 * 路径是根 `/v1/projects`（与审片同前缀规则），不是面板的 `/api/v1/*`。
 *
 * @module dsh-image-video/workbench/project-cloud
 */

/** 网络请求边界；baseUrl 是 www 根地址（含/不含尾部斜杠都行）。 */
export interface ProjectCloudRequest {
  readonly baseUrl: string
  /** www 登录态；空串在这里就挡掉，不发匿名请求。 */
  readonly bearer: string
  readonly fetch?: typeof fetch
  readonly signal?: AbortSignal
}

/** `GET /v1/projects` / POST 的项目视图。 */
export interface CloudProject {
  readonly id: string
  readonly clientKey: string
  readonly name: string
  readonly role: string
  readonly latestRevision: number
  /** 只有列表端点带这个字段；建项目响应没有。 */
  readonly updatedAt?: string
}

/** `GET /v1/projects/:id/sync` 的快照；409 的 `current` 同形状。 */
export interface CloudSyncSnapshot {
  readonly revision: number
  readonly contentHash: string
  readonly summary: unknown
  readonly syncJson: string
  readonly accountName: string
  readonly createdAt: string
}

/** 409 的附加信息：双方摘要 + 远端正文（P.3 字段级差异的素材）。 */
export interface ProjectSyncConflictView {
  readonly current: CloudSyncSnapshot
  readonly yours: { readonly summary: unknown }
}

/** 服务端错误体 `{error:{code,message}}` 的客户端形态。 */
export class ProjectCloudError extends Error {
  readonly status: number
  readonly code: string
  readonly conflict?: ProjectSyncConflictView

  constructor(message: string, status: number, code: string, conflict?: ProjectSyncConflictView) {
    super(message)
    this.name = 'ProjectCloudError'
    this.status = status
    this.code = code
    if (conflict !== undefined) this.conflict = conflict
  }
}

/** 版本摘要（列表不含 syncJson 正文）。 */
export interface CloudProjectRevision {
  readonly revision: number
  readonly summary: unknown
  readonly accountName: string
  readonly createdAt: string
}

/** 成员管理结果。 */
export interface CloudProjectMember {
  readonly projectId: string
  readonly userId: number
  readonly email: string
  readonly role: string
}

/**
 * 成片库条目（`GET /v1/projects/:id/media` 的一行）。
 *
 * `url` 是服务端现签的短过期下载地址（浏览器直接喂 `<video src>`），
 * 列表里不带就说明对象已被清理，界面不该假装能播。
 */
export interface CloudProjectMedia {
  readonly id: string
  /** `video` | `cover` | `subtitle`（服务端枚举，客户端不自己发明值）。 */
  readonly kind: string
  readonly fileName: string
  readonly bytes: number
  readonly durationMs: number
  readonly width: number
  readonly height: number
  /** 上传时对应的云端项目版本（0 = 未关联）。 */
  readonly revision: number
  readonly accountName: string
  readonly createdAt: string
  /** 客户端上传时流式计算的 SHA-256；存量行可能为空。 */
  readonly contentHash?: string
  readonly url?: string
}

/** `POST /:id/media/upload-url` 的直传票据。 */
export interface CloudMediaUploadTicket {
  readonly mediaId: string
  readonly uploadUrl: string
  readonly expiresAt: string
  /** 服务端内容去重命中：字节已在云端，直接带回既有条目，无需 PUT / 确认。 */
  readonly duplicate?: boolean
  readonly media?: CloudProjectMedia
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`云端项目返回的 ${path} 不是对象`)
  }
  return value as Record<string, unknown>
}

function text(value: unknown, path: string): string {
  if (typeof value !== 'string' || value === '') throw new Error(`云端项目返回的 ${path} 不是字符串`)
  return value
}

function optionalText(value: unknown, path: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  return text(value, path)
}

function wholeNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error(`云端项目返回的 ${path} 不是非负整数`)
  }
  return value
}

function array(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error(`云端项目返回的 ${path} 不是数组`)
  return value
}

function looseText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/** 读错误体里的 code：它参与分支判断，message 只用于展示。 */
function errorParts(raw: unknown): { code: string; message: string } {
  const body = record(raw, '错误响应')
  // /v1/projects 系列端点实测返回顶层 {code,message}（401 是
  // {"code":"UNAUTHORIZED","message":"Authorization header is required"}），
  // 不是网关风格 {error:{code,message}}。两种都要认：只认后者的话，401 会在
  // 解析阶段抛"错误响应.error 不是对象"，面板永远进不了"未登录"分支。
  const nested = typeof body.error === 'object' && body.error !== null && !Array.isArray(body.error)
    ? body.error as Record<string, unknown>
    : body
  const code = looseText(nested.code) ?? 'UNKNOWN'
  const message = looseText(nested.message) ?? `云端项目 HTTP 请求失败`
  return { code, message }
}

function conflictFrom(raw: unknown): ProjectSyncConflictView | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const body = raw as Record<string, unknown>
  if (typeof body.current !== 'object' || body.current === null || Array.isArray(body.current)) return undefined
  const yoursRaw = typeof body.yours === 'object' && body.yours !== null && !Array.isArray(body.yours)
    ? (body.yours as Record<string, unknown>)
    : undefined
  return {
    current: snapshotFrom(body.current, 'conflict.current'),
    yours: { summary: yoursRaw?.summary },
  }
}

async function request(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  req: ProjectCloudRequest,
  body?: unknown,
  allowStatus: readonly number[] = [],
): Promise<{ status: number; body?: unknown }> {
  const impl = req.fetch ?? globalThis.fetch
  if (req.bearer.trim() === '') throw new Error('还没登录 threevideo 网站：先登录再同步云端项目')
  const headers: Record<string, string> = {
    accept: 'application/json',
    authorization: `Bearer ${req.bearer}`,
  }
  if (body !== undefined) headers['content-type'] = 'application/json'
  const response = await impl(url, {
    method,
    headers,
    ...body === undefined ? {} : { body: JSON.stringify(body) },
    ...req.signal === undefined ? {} : { signal: req.signal },
  })
  if (allowStatus.includes(response.status)) return { status: response.status }
  if (!response.ok) {
    const raw = await response.text().catch(() => '')
    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { /* 非 JSON 就只保留原文片段 */ }
    const parts = parsed === undefined
      ? { code: 'UNKNOWN', message: raw.slice(0, 300) || `HTTP ${response.status}` }
      : errorParts(parsed)
    if (response.status === 401) {
      throw new ProjectCloudError('还没登录 threevideo 网站：先登录再同步云端项目', 401, parts.code)
    }
    throw new ProjectCloudError(
      `云端项目 HTTP ${response.status}：${parts.message}`,
      response.status,
      parts.code,
      // code 硬校验：只有服务端明确回 SYNC_CONFLICT 才带冲突素材，
      // 不能靠状态码猜（409 也可能是别的原因）。
      response.status === 409 && parts.code === 'SYNC_CONFLICT' ? conflictFrom(parsed) : undefined,
    )
  }
  if (response.status === 204) return { status: response.status }
  return { status: response.status, body: await response.json() }
}

function base(req: ProjectCloudRequest): string {
  return `${req.baseUrl.replace(/\/+$/, '')}/v1/projects`
}

function projectFrom(raw: unknown, path: string): CloudProject {
  const item = record(raw, path)
  const project: CloudProject = {
    id: text(item.id, `${path}.id`),
    clientKey: text(item.clientKey, `${path}.clientKey`),
    name: text(item.name, `${path}.name`),
    role: text(item.role, `${path}.role`),
    latestRevision: wholeNumber(item.latestRevision, `${path}.latestRevision`),
  }
  const updatedAt = optionalText(item.updatedAt, `${path}.updatedAt`)
  return updatedAt === undefined ? project : { ...project, updatedAt }
}

function snapshotFrom(raw: unknown, path: string): CloudSyncSnapshot {
  const item = record(raw, path)
  return {
    revision: wholeNumber(item.revision, `${path}.revision`),
    contentHash: optionalText(item.contentHash, `${path}.contentHash`) ?? '',
    summary: item.summary,
    syncJson: typeof item.syncJson === 'string' ? item.syncJson : '',
    accountName: optionalText(item.accountName, `${path}.accountName`) ?? '',
    createdAt: optionalText(item.createdAt, `${path}.createdAt`) ?? '',
  }
}

/** `GET /v1/projects`：按 membership 过滤后的项目列表（带 clientKey 供反查）。 */
export async function listCloudProjects(req: ProjectCloudRequest): Promise<readonly CloudProject[]> {
  const body = record((await request('GET', base(req), req)).body, 'projects 响应')
  return array(body.projects, 'projects').map((raw, index) => projectFrom(raw, `projects[${index}]`))
}

/** `POST /v1/projects`：按 (owner, clientKey) 幂等建项目（服务端 200/201 都接受）。 */
export async function createCloudProject(req: ProjectCloudRequest & {
  readonly name: string
  readonly clientKey: string
}): Promise<CloudProject> {
  const name = req.name.trim()
  const clientKey = req.clientKey.trim()
  if (name === '' || clientKey === '') throw new Error('云端项目需要 name 与 clientKey')
  const body = record((await request('POST', base(req), req, { name, clientKey })).body, 'create 响应')
  return projectFrom(body.project, 'create.project')
}

/**
 * `GET /v1/projects/:id/sync?revision=`：命中版本返回 `undefined`（304）。
 *
 * 不把 304 包装成"空快照"——那会让上层误以为远端没内容、把本地空栈当真源。
 *
 * `exactRevision=true` 走另一条语义：`GET /v1/projects/:id/revisions/:revision/sync`，
 * 精确取回某个**历史版本**的正文（供「拉取历史版本为副本」），不做 304 条件判断。
 */
export async function pullCloudSync(req: ProjectCloudRequest & {
  readonly projectId: string
  readonly revision?: number
  readonly exactRevision?: boolean
}): Promise<CloudSyncSnapshot | undefined> {
  if (req.projectId.trim() === '') throw new Error('拉取云端项目需要 projectId')
  const projectBase = `${base(req)}/${encodeURIComponent(req.projectId)}`
  if (req.exactRevision === true) {
    if (!Number.isInteger(req.revision) || req.revision === undefined || req.revision < 0) {
      throw new Error('拉取指定历史版本需要非负整数 revision')
    }
    const historical = await request(
      'GET', `${projectBase}/revisions/${encodeURIComponent(String(req.revision))}/sync`, req,
    )
    return snapshotFrom(historical.body, '历史版本响应')
  }
  const query = req.revision === undefined ? '' : `?revision=${encodeURIComponent(String(req.revision))}`
  const response = await request('GET', `${projectBase}/sync${query}`, req, undefined, [304])
  if (response.status === 304 || response.body === undefined) return undefined
  return snapshotFrom(response.body, 'sync 响应')
}

/** `PUT /v1/projects/:id/sync`：提交新版本，返回服务端递增后的 revision。 */
export async function pushCloudSync(req: ProjectCloudRequest & {
  readonly projectId: string
  readonly baseRevision: number
  readonly contentHash: string
  readonly summary: unknown
  readonly syncJson: string
}): Promise<number> {
  if (req.projectId.trim() === '') throw new Error('提交云端项目需要 projectId')
  if (!Number.isInteger(req.baseRevision) || req.baseRevision < 0) throw new Error('baseRevision 必须是非负整数')
  if (req.summary === undefined) throw new Error('summary 必填')
  if (typeof req.syncJson !== 'string') throw new Error('syncJson 必须是字符串')
  const bytes = new TextEncoder().encode(req.syncJson).byteLength
  if (bytes > 2 * 1024 * 1024) throw new ProjectCloudError('syncJson 超过 2 MB', 413, 'SYNC_TOO_LARGE')
  const body = record((await request('PUT', `${base(req)}/${encodeURIComponent(req.projectId)}/sync`, req, {
    baseRevision: req.baseRevision,
    contentHash: req.contentHash,
    summary: req.summary,
    syncJson: req.syncJson,
  })).body, 'push 响应')
  return wholeNumber(body.revision, 'push.revision')
}

/** `GET /v1/projects/:id/revisions`：最近 10 条摘要，不含正文。 */
export async function listCloudRevisions(req: ProjectCloudRequest & {
  readonly projectId: string
}): Promise<readonly CloudProjectRevision[]> {
  if (req.projectId.trim() === '') throw new Error('查看版本需要 projectId')
  const body = record((await request('GET', `${base(req)}/${encodeURIComponent(req.projectId)}/revisions`, req)).body, 'revisions 响应')
  return array(body.revisions, 'revisions').map((raw, index) => {
    const path = `revisions[${index}]`
    const item = record(raw, path)
    return {
      revision: wholeNumber(item.revision, `${path}.revision`),
      summary: item.summary,
      accountName: optionalText(item.accountName, `${path}.accountName`) ?? '',
      createdAt: optionalText(item.createdAt, `${path}.createdAt`) ?? '',
    }
  })
}

/** `POST /v1/projects/:id/members`：仅 owner 可用，邮箱须是已注册 www 用户。 */
export async function addCloudMember(req: ProjectCloudRequest & {
  readonly projectId: string
  readonly email: string
  readonly role: string
}): Promise<CloudProjectMember> {
  if (req.projectId.trim() === '') throw new Error('添加成员需要 projectId')
  const email = req.email.trim()
  const role = req.role.trim()
  if (email === '' || role === '') throw new Error('添加成员需要 email 与 role')
  const body = record((await request('POST', `${base(req)}/${encodeURIComponent(req.projectId)}/members`, req, {
    email, role,
  })).body, 'member 响应')
  const member = record(body.member, 'member.member')
  return {
    projectId: text(member.projectId, 'member.projectId'),
    userId: wholeNumber(member.userId, 'member.userId'),
    email: text(member.email, 'member.email'),
    role: text(member.role, 'member.role'),
  }
}

// ---- P2-4 L3-A：云端成片库（`/v1/projects/:id/media`） ------------------------------
// 三个 JSON 端点在这里；字节直传（presigned PUT）在 `project-media-upload.ts`，
// 因为那一步要流式读盘，不能拖进浏览器半边会误引的 node 依赖。

function mediaFrom(raw: unknown, path: string): CloudProjectMedia {
  const item = record(raw, path)
  const url = optionalText(item.url, `${path}.url`)
  const media: CloudProjectMedia = {
    id: text(item.id, `${path}.id`),
    kind: text(item.kind, `${path}.kind`),
    fileName: optionalText(item.fileName, `${path}.fileName`) ?? '',
    bytes: wholeNumber(item.bytes, `${path}.bytes`),
    durationMs: wholeNumber(item.durationMs, `${path}.durationMs`),
    width: wholeNumber(item.width, `${path}.width`),
    height: wholeNumber(item.height, `${path}.height`),
    revision: wholeNumber(item.revision, `${path}.revision`),
    accountName: optionalText(item.accountName, `${path}.accountName`) ?? '',
    createdAt: optionalText(item.createdAt, `${path}.createdAt`) ?? '',
  }
  return url === undefined ? media : { ...media, url }
}

/**
 * `POST /v1/projects/:id/media/upload-url`：申请直传地址。
 *
 * 服务端此时就落了一行 `bytes=0` 的待确认记录——所以拿到票据却传失败时必须
 * 显式删除（见 `project-media-upload.ts`），否则列表里会留一条永远播不了的幽灵。
 */
export async function createCloudMediaUpload(req: ProjectCloudRequest & {
  readonly projectId: string
  readonly kind: string
  readonly fileName: string
  readonly bytes: number
  readonly durationMs?: number
  readonly width?: number
  readonly height?: number
  readonly revision?: number
  readonly contentHash?: string
}): Promise<CloudMediaUploadTicket> {
  if (req.projectId.trim() === '') throw new Error('上传成片需要 projectId')
  if (req.kind.trim() === '' || req.fileName.trim() === '') throw new Error('上传成片需要 kind 与 fileName')
  if (!Number.isInteger(req.bytes) || req.bytes <= 0) throw new Error('上传成片需要非零字节数')
  const body = record((await request('POST', `${base(req)}/${encodeURIComponent(req.projectId)}/media/upload-url`, req, {
    kind: req.kind,
    fileName: req.fileName,
    bytes: req.bytes,
    durationMs: req.durationMs ?? 0,
    width: req.width ?? 0,
    height: req.height ?? 0,
    revision: req.revision ?? 0,
    ...req.contentHash === undefined || req.contentHash === '' ? {} : { contentHash: req.contentHash },
  })).body, 'upload-url 响应')
  // 去重命中时服务端只回 duplicate + media，没有上传地址；不能按老契约硬解析 mediaId/uploadUrl。
  if (body.duplicate === true) {
    return {
      mediaId: optionalText(body.mediaId, 'upload-url.mediaId') ?? '',
      uploadUrl: optionalText(body.uploadUrl, 'upload-url.uploadUrl') ?? '',
      expiresAt: optionalText(body.expiresAt, 'upload-url.expiresAt') ?? '',
      duplicate: true,
      ...body.media === undefined ? {} : { media: mediaFrom(body.media, 'upload-url.media') },
    }
  }
  return {
    mediaId: text(body.mediaId, 'upload-url.mediaId'),
    uploadUrl: text(body.uploadUrl, 'upload-url.uploadUrl'),
    expiresAt: optionalText(body.expiresAt, 'upload-url.expiresAt') ?? '',
  }
}

/** `POST /v1/projects/:id/media`：确认对象已落桶（服务端 HEAD 校验大小），回填并裁剪。 */
export async function confirmCloudMedia(req: ProjectCloudRequest & {
  readonly projectId: string
  readonly mediaId: string
}): Promise<CloudProjectMedia> {
  if (req.projectId.trim() === '') throw new Error('确认成片需要 projectId')
  if (req.mediaId.trim() === '') throw new Error('确认成片需要 mediaId')
  const body = record((await request('POST', `${base(req)}/${encodeURIComponent(req.projectId)}/media`, req, {
    mediaId: req.mediaId,
  })).body, 'media 确认响应')
  return mediaFrom(body.media, 'media')
}

/** `GET /v1/projects/:id/media`：列表（每条都自带现签下载地址）。 */
export async function listCloudMedia(req: ProjectCloudRequest & {
  readonly projectId: string
}): Promise<readonly CloudProjectMedia[]> {
  if (req.projectId.trim() === '') throw new Error('查看成片需要 projectId')
  const body = record((await request('GET', `${base(req)}/${encodeURIComponent(req.projectId)}/media`, req)).body, 'media 响应')
  return array(body.media, 'media').map((raw, index) => mediaFrom(raw, `media[${index}]`))
}

/** `DELETE /v1/projects/:id/media/:mediaId`：DB 行与对象一起删。 */
export async function deleteCloudMedia(req: ProjectCloudRequest & {
  readonly projectId: string
  readonly mediaId: string
}): Promise<void> {
  if (req.projectId.trim() === '') throw new Error('删除成片需要 projectId')
  if (req.mediaId.trim() === '') throw new Error('删除成片需要 mediaId')
  await request('DELETE', `${base(req)}/${encodeURIComponent(req.projectId)}/media/${encodeURIComponent(req.mediaId)}`, req)
}
