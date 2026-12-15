/**
 * 云端技能库（B3）的纯协议层：列包、取包原料、在本地拼成 skill-pack。
 *
 * 服务端只存条目，`GET /api/v1/skills/packs/:id` 返回的是与本地 `buildSkillPack`
 * 入参对齐的**原料**（{name,version,skills,prompts,workflows}），不是带 checksum 的成品包。
 * 拼包与校验和必须留在插件侧——Go 不复刻 `stableStringify` 的 JS 语义（B1 已定）。
 *
 * 这一层不做网络之外的决定：没有登录态、没有本地落盘、不导入，只有「取回什么」
 * 和「怎么变成包」。宿主负责注入 bearer 与 fetch，界面负责把结果显示给用户。
 *
 * @module dsh-image-video/workbench/skill-cloud
 */
import { buildSkillPack, type SkillPack, type SkillPackPromptEntry, type SkillPackSkillEntry, type SkillPackWorkflowEntry } from './skill-pack.ts'
import { SKILL_KINDS, type SkillKind } from './skills.ts'

/** 云端包列表里的一条（列表端点不返回成员，只给元数据）。 */
export interface CloudPackSummary {
  readonly id: string
  readonly slug: string
  readonly name: string
  readonly description: string
  readonly version: string
  readonly visibility: string
  readonly origin: string
  readonly updatedAt: string
  /**
   * 审核状态（B5：pending / approved / rejected）。
   *
   * 老服务端不下发这个字段——缺省表示"没有审核概念"，界面别自己补默认值。
   */
  readonly status?: string
  /** 最近一次审核意见（驳回时必有）。 */
  readonly reviewNote?: string
  /** 审核人就是作者本人：单人团队自审，把事实标出来而不是假装有第三方把关。 */
  readonly selfReviewed?: boolean
}

/** 云端包详情：成员形状与本地 skill-pack 的入参一致。 */
export interface CloudPackBundle {
  readonly pack: CloudPackSummary
  readonly name: string
  readonly version: string
  readonly skills: readonly SkillPackSkillEntry[]
  readonly prompts: readonly SkillPackPromptEntry[]
  readonly workflows: readonly SkillPackWorkflowEntry[]
}

/** 网络请求的可注入边界。 */
export interface SkillCloudRequest {
  readonly baseUrl: string
  /** www 登录态；缺失时宿主要在调用前给出明确提示，这里也挡一道。 */
  readonly bearer: string
  readonly fetch?: typeof fetch
  readonly signal?: AbortSignal
}

/**
 * 一条订阅状态（`GET /api/v1/skills/sync`）。
 *
 * 只带版本与内容指纹，不带包内容：清单要能随手拉，十几 MB 的正文按需再取。
 * `outdated` 由服务端按"订阅时锁定的版本 vs 云端当前版本"给出；
 * 指纹变化则意味着**内容**变了（版本号没动也可能变），本地据此提示"可更新"。
 */
export interface CloudSubscription {
  readonly packSlug: string
  /** false = 包已删除或对我不可见；记录仍在，但拿不到名字与内容。 */
  readonly available: boolean
  readonly name?: string
  readonly version?: string
  /** 订阅时锁定的版本；空表示跟随最新。 */
  readonly lockedVersion?: string
  readonly visibility?: string
  readonly fingerprint?: string
  readonly outdated: boolean
  readonly counts?: { readonly skills: number; readonly prompts: number; readonly workflows: number }
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`云端技能库返回的 ${path} 不是对象`)
  }
  return value as Record<string, unknown>
}

function text(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`云端技能库返回的 ${path} 不是非空字符串`)
  }
  return value
}

function optionalText(value: unknown, path: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  return text(value, path)
}

/**
 * 只取非空字符串，取不到就 `undefined`，**不抛**。
 *
 * 给纯展示字段用：团队名是脏的（空串 / 纯空白 / 类型不对）不该让整条记录报废——
 * 记录的主键（id）没问题，投稿与审核就还能正常走。
 */
function looseText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function array(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error(`云端技能库返回的 ${path} 不是数组`)
  return value
}

async function getJson(url: string, req: SkillCloudRequest, allowStatus: readonly number[] = []): Promise<unknown> {
  const impl = req.fetch ?? globalThis.fetch
  const headers: Record<string, string> = { accept: 'application/json' }
  if (req.bearer.trim() === '') throw new Error('还没登录 threevideo 网站：先登录再拉取云端技能库')
  headers.authorization = `Bearer ${req.bearer}`
  const response = await impl(url, {
    method: 'GET',
    headers,
    ...req.signal === undefined ? {} : { signal: req.signal },
  })
  // 老版本服务端没有这个端点时按"没有数据"处理，而不是让整个面板报错。
  if (allowStatus.includes(response.status)) return undefined
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    let message = body.slice(0, 300)
    try {
      const parsed = JSON.parse(body) as { error?: { message?: unknown } }
      if (typeof parsed.error?.message === 'string' && parsed.error.message !== '') message = parsed.error.message
    } catch { /* 非 JSON 响应就保留原文片段 */ }
    if (response.status === 401) throw new Error('还没登录 threevideo 网站：先登录再拉取云端技能库')
    throw new Error(`云端技能库 HTTP ${response.status}：${message}`)
  }
  return response.json()
}

async function postJson(url: string, body: unknown, req: SkillCloudRequest): Promise<unknown> {
  const impl = req.fetch ?? globalThis.fetch
  if (req.bearer.trim() === '') throw new Error('还没登录 threevideo 网站：先登录再同步订阅')
  const response = await impl(url, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${req.bearer}`,
    },
    body: JSON.stringify(body),
    ...req.signal === undefined ? {} : { signal: req.signal },
  })
  if (!response.ok) {
    const raw = await response.text().catch(() => '')
    let message = raw.slice(0, 300)
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: unknown } }
      if (typeof parsed.error?.message === 'string' && parsed.error.message !== '') message = parsed.error.message
    } catch { /* 非 JSON 响应就保留原文片段 */ }
    if (response.status === 401) throw new Error('还没登录 threevideo 网站：先登录再同步订阅')
    throw new Error(`云端技能库 HTTP ${response.status}：${message}`)
  }
  return response.json()
}

function base(req: SkillCloudRequest): string {
  return req.baseUrl.replace(/\/+$/, '')
}

/** 解析一条包元数据；审核字段只在下发时出现，缺失就不塞默认值。 */
function packSummary(raw: unknown, path: string): CloudPackSummary {
  const item = record(raw, path)
  const summary: CloudPackSummary = {
    id: text(item.id, `${path}.id`),
    slug: text(item.slug, `${path}.slug`),
    name: text(item.name, `${path}.name`),
    description: optionalText(item.description, `${path}.description`) ?? '',
    version: text(item.version, `${path}.version`),
    visibility: text(item.visibility, `${path}.visibility`),
    origin: optionalText(item.origin, `${path}.origin`) ?? '',
    updatedAt: optionalText(item.updatedAt, `${path}.updatedAt`) ?? '',
  }
  const status = optionalText(item.status, `${path}.status`)
  const reviewNote = optionalText(item.reviewNote, `${path}.reviewNote`)
  return {
    ...summary,
    ...status === undefined ? {} : { status },
    ...reviewNote === undefined ? {} : { reviewNote },
    // 只有明确 true 才标：服务端只在 reviewedBy==author 时才发这个键。
    ...item.selfReviewed === true ? { selfReviewed: true } : {},
  }
}

/** `GET /api/v1/skills/packs`：列出当前登录用户可见的包。 */
export async function listCloudPacks(req: SkillCloudRequest): Promise<readonly CloudPackSummary[]> {
  const body = record(await getJson(`${base(req)}/api/v1/skills/packs`, req), 'packs 响应')
  return array(body.packs, 'packs').map((raw, index) => packSummary(raw, `packs[${index}]`))
}

/**
 * 云端单条技能条目（未打包的散条，B6）。
 *
 * `prompt` 一并取回：服务端没有「按 slug 取单条」的端点，宿主拿到整批后按 slug
 * 建索引，单条导入时才不会为一条再拉一次 11MB 的清单。界面只收元数据摘要，
 * 正文不进渲染进程。
 */
export interface CloudDefinition {
  readonly slug: string
  readonly kind: SkillKind
  readonly name: string
  readonly description: string
  readonly prompt: string
  readonly version: string
  readonly origin: string
  readonly labels: readonly string[]
  readonly sourceUrl?: string
}

function definitionFrom(raw: unknown, path: string): CloudDefinition {
  const item = record(raw, path)
  const slug = text(item.slug ?? item.id, `${path}.slug`)
  const kind = text(item.kind, `${path}.kind`)
  // 用统一的类型表校验，避免新增 kind 时漏改这里（production 曾因硬编码漏改导致下拉为空）
  if (!SKILL_KINDS.includes(kind as SkillKind)) {
    throw new Error(`云端技能库返回的 ${path}.kind 不是 ${SKILL_KINDS.join(' / ')}`)
  }
  const sourceUrl = optionalText(item.sourceUrl, `${path}.sourceUrl`)
  const labels = item.labels === undefined || item.labels === null
    ? []
    : [...new Set(array(item.labels, `${path}.labels`)
      .filter((label): label is string => typeof label === 'string' && label.trim() !== '')
      .map(label => label.trim()))]
  return {
    slug,
    kind: kind as SkillKind,
    name: text(item.name, `${path}.name`),
    description: optionalText(item.description, `${path}.description`) ?? '',
    prompt: text(item.prompt, `${path}.prompt`),
    version: optionalText(item.version, `${path}.version`) ?? '',
    origin: optionalText(item.origin, `${path}.origin`) ?? '',
    labels,
    ...sourceUrl === undefined ? {} : { sourceUrl },
  }
}

/**
 * `GET /api/v1/skills/definitions?limit=1000`：列出所有可见的散条技能（B6）。
 *
 * 服务端目前只有 limit 没有 offset；一次取满 1000（覆盖当前 907 条）再由界面
 * 做分类 / 搜索 / 分页，比每次切分类都重拉一遍大 JSON 划算。上限是硬约束，
 * 真超过 1000 条时应由服务端补分页，不能把 limit 无限放大。
 */
export async function listCloudDefinitions(req: SkillCloudRequest & { readonly limit?: number }): Promise<readonly CloudDefinition[]> {
  const requested = req.limit === undefined ? 1000 : Math.floor(req.limit)
  const limit = Number.isFinite(requested) ? Math.max(1, Math.min(1000, requested)) : 1000
  const body = record(await getJson(`${base(req)}/api/v1/skills/definitions?limit=${limit}`, req), 'definitions 响应')
  return array(body.skills, 'skills').map((raw, index) => definitionFrom(raw, `skills[${index}]`))
}

/**
 * 包全文（`/packs/:id` 与 `/submissions/:id` 同一个响应形状）。
 *
 * 抽出来是因为审核路径必须能读到"作者私有条目"的正文，而这两条端点的装配逻辑
 * 在服务端是同一份 `writeBundle`——解析也该只有一份，否则迟早对不齐。
 */
function bundleFrom(value: unknown, label: string): CloudPackBundle {
  const body = record(value, label)
  const pack = packSummary(body.pack, 'pack')
  const skills = array(body.skills, 'skills').map((raw, index): SkillPackSkillEntry => {
    const item = record(raw, `skills[${index}]`)
    const path = `skills[${index}]`
    return {
      kind: text(item.kind, `${path}.kind`) as SkillPackSkillEntry['kind'],
      id: text(item.id, `${path}.id`),
      name: text(item.name, `${path}.name`),
      description: optionalText(item.description, `${path}.description`) ?? '',
      prompt: text(item.prompt, `${path}.prompt`),
    }
  })
  const prompts = array(body.prompts, 'prompts').map((raw, index): SkillPackPromptEntry => {
    const item = record(raw, `prompts[${index}]`)
    const path = `prompts[${index}]`
    const entry: SkillPackPromptEntry = {
      id: text(item.id, `${path}.id`),
      name: text(item.name, `${path}.name`),
      text: text(item.text, `${path}.text`),
    }
    const category = optionalText(item.category, `${path}.category`)
    if (category !== undefined) return { ...entry, category }
    // 服务端对空 fields 是「省略」而不是 null；这里再挡一道，避免脏数据进包。
    if (item.fields !== undefined && item.fields !== null) {
      const fields = record(item.fields, `${path}.fields`)
      const mapped: Record<string, string> = {}
      for (const [key, value] of Object.entries(fields)) {
        if (typeof value !== 'string') throw new Error(`云端技能库返回的 ${path}.fields.${key} 不是字符串`)
        mapped[key] = value
      }
      return { ...entry, fields: mapped }
    }
    return entry
  })
  const workflows = array(body.workflows, 'workflows').map((raw, index): SkillPackWorkflowEntry => {
    const item = record(raw, `workflows[${index}]`)
    const path = `workflows[${index}]`
    return {
      name: text(item.name, `${path}.name`),
      nodes: array(item.nodes, `${path}.nodes`),
      edges: array(item.edges, `${path}.edges`),
    }
  })
  return {
    pack,
    name: optionalText(body.name, 'name') ?? pack.name,
    version: optionalText(body.version, 'version') ?? pack.version,
    skills, prompts, workflows,
  }
}

/** `GET /api/v1/skills/packs/:id?id=...`：取一份包的全部原料。 */
export async function getCloudPackBundle(req: SkillCloudRequest & {
  readonly id: string
  readonly version?: string
}): Promise<CloudPackBundle> {
  const id = text(req.id, '包 id')
  const query = req.version === undefined || req.version === ''
    ? ''
    : `?version=${encodeURIComponent(req.version)}`
  return bundleFrom(
    await getJson(`${base(req)}/api/v1/skills/packs/${encodeURIComponent(id)}${query}`, req),
    'pack 响应',
  )
}

/** 把云端原料拼成本地技能包：排序、校验和、逐条拒收都沿用 `buildSkillPack`。 */
export function buildCloudPack(bundle: CloudPackBundle): SkillPack {
  return buildSkillPack({
    skills: bundle.skills,
    prompts: bundle.prompts,
    workflows: bundle.workflows,
    name: bundle.name,
    version: bundle.version,
  })
}

function number(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`云端技能库返回的 ${path} 不是数字`)
  }
  return value
}

function subscription(raw: unknown, index: number): CloudSubscription {
  const path = `subscriptions[${index}]`
  const item = record(raw, path)
  const packSlug = text(item.packSlug, `${path}.packSlug`)
  if (item.available !== true) {
    // 包没了 / 不可见：服务端只回 slug，其余字段不该猜。
    return { packSlug, available: false, outdated: false }
  }
  const counts = item.counts === undefined || item.counts === null ? undefined : record(item.counts, `${path}.counts`)
  return {
    packSlug,
    available: true,
    ...(optionalText(item.name, `${path}.name`) === undefined ? {} : { name: text(item.name, `${path}.name`) }),
    ...(optionalText(item.version, `${path}.version`) === undefined ? {} : { version: text(item.version, `${path}.version`) }),
    ...(optionalText(item.lockedVersion, `${path}.lockedVersion`) === undefined
      ? {}
      : { lockedVersion: text(item.lockedVersion, `${path}.lockedVersion`) }),
    ...(optionalText(item.visibility, `${path}.visibility`) === undefined
      ? {}
      : { visibility: text(item.visibility, `${path}.visibility`) }),
    ...(optionalText(item.fingerprint, `${path}.fingerprint`) === undefined
      ? {}
      : { fingerprint: text(item.fingerprint, `${path}.fingerprint`) }),
    outdated: item.outdated === true,
    ...counts === undefined ? {} : {
      counts: {
        skills: number(counts.skills, `${path}.counts.skills`),
        prompts: number(counts.prompts, `${path}.counts.prompts`),
        workflows: number(counts.workflows, `${path}.counts.workflows`),
      },
    },
  }
}

/**
 * `GET /api/v1/skills/sync`：我订阅的包现在是什么版本、内容指纹变了没。
 *
 * 老服务端没有这个端点（404）时返回空清单而不是抛错：面板照常能列包、能导入，
 * 只是没有"已订阅"标记——降级要比整块功能挂掉好。
 */
export async function listCloudSubscriptions(req: SkillCloudRequest): Promise<readonly CloudSubscription[]> {
  const body = await getJson(`${base(req)}/api/v1/skills/sync`, req, [404])
  if (body === undefined) return []
  const parsed = record(body, 'sync 响应')
  return array(parsed.subscriptions ?? [], 'subscriptions').map(subscription)
}

/**
 * `POST /api/v1/skills/subscribe`：订阅 / 取消订阅（幂等）。
 *
 * 订阅的是包：`version` 非空表示"我手上是这个版本"，云端发新版后同步会报 outdated；
 * 空表示跟随最新。
 */
export async function subscribeCloudPack(req: SkillCloudRequest & {
  readonly packSlug: string
  readonly version?: string
  readonly subscribed?: boolean
}): Promise<CloudSubscription> {
  const packSlug = text(req.packSlug, '包 slug')
  const body = record(await postJson(`${base(req)}/api/v1/skills/subscribe`, {
    packSlug,
    ...req.version === undefined || req.version === '' ? {} : { version: req.version },
    ...req.subscribed === undefined ? {} : { subscribed: req.subscribed },
  }, req), 'subscribe 响应')
  return subscription(body.subscription, 0)
}

/** 一个可投稿的团队（`GET /api/v1/teams`）。 */
export interface CloudTeam {
  readonly id: number
  readonly name: string
}

/**
 * `GET /api/v1/teams`：列出我加入的团队，供投稿时选目标。
 *
 * 团队端点是 www 的老接口，响应是 `{code,data:{items:[...]}}` 的分页壳，
 * 与技能库那套 `{error:{code,message}}` 不同——两种形状都在这里消化掉，
 * 上层只看到 `CloudTeam[]`。
 *
 * **团队名允许为空**：线上确实存在 `name` 为空串的历史团队（`ensureDefaultTeam`
 * 用用户名兜底，但更早的数据不一定填过）。团队名只是展示用，`id` 才是投稿与审核
 * 认的那个键——为一条脏数据把整个投稿/审核功能挡死是错的。空名兜底成 `#<id>`，
 * 让用户至少能选、能投，再回 www 后台把名字补上。
 */
export async function listCloudTeams(req: SkillCloudRequest): Promise<readonly CloudTeam[]> {
  const body = record(await getJson(`${base(req)}/api/v1/teams`, req), 'teams 响应')
  const data = record(body.data, 'teams.data')
  return array(data.items, 'teams.data.items').map((raw, index) => {
    const item = record(raw, `teams[${index}]`)
    const id = item.id
    if (typeof id !== 'number' || !Number.isFinite(id) || id <= 0) {
      throw new Error(`云端技能库返回的 teams[${index}].id 不是正整数`)
    }
    const name = looseText(item.name) ?? looseText(item.slug) ?? `#${id}`
    return { id, name }
  })
}

/** 投稿结果：待审包的标识与状态。 */
export interface CloudSubmission {
  readonly id: string
  readonly slug: string
  readonly name: string
  readonly version: string
  readonly status: string
  readonly counts: { readonly skills: number; readonly prompts: number; readonly workflows: number }
}

/**
 * `POST /api/v1/skills/submit`：把一份包投进团队待审区。
 *
 * 投完**不等于**进团队库：服务端建的是 `status=pending` 的包，只有作者看得到，
 * 团队成员审过才翻成 team。这里不做本地状态变更——待审状态的真源在云端。
 */
export async function submitCloudPack(req: SkillCloudRequest & {
  readonly teamId: number
  readonly name: string
  readonly version: string
  readonly description?: string
  readonly slug?: string
  readonly skills: readonly SkillPackSkillEntry[]
  readonly prompts: readonly SkillPackPromptEntry[]
  readonly workflows: readonly SkillPackWorkflowEntry[]
}): Promise<CloudSubmission> {
  if (!Number.isFinite(req.teamId) || req.teamId <= 0) throw new Error('投稿需要先选一个团队')
  const body = record(await postJson(`${base(req)}/api/v1/skills/submit`, {
    teamId: req.teamId,
    name: text(req.name, '包名'),
    version: text(req.version, '包版本'),
    ...req.description === undefined || req.description === '' ? {} : { description: req.description },
    ...req.slug === undefined || req.slug === '' ? {} : { slug: req.slug },
    skills: req.skills,
    prompts: req.prompts,
    workflows: req.workflows,
  }, req), 'submit 响应')
  const pack = record(body.pack, 'submit.pack')
  const counts = record(body.counts, 'submit.counts')
  return {
    id: text(pack.id, 'submit.pack.id'),
    slug: text(pack.slug, 'submit.pack.slug'),
    name: text(pack.name, 'submit.pack.name'),
    version: text(pack.version, 'submit.pack.version'),
    status: text(pack.status, 'submit.pack.status'),
    counts: {
      skills: number(counts.skills, 'submit.counts.skills'),
      prompts: number(counts.prompts, 'submit.counts.prompts'),
      workflows: number(counts.workflows, 'submit.counts.workflows'),
    },
  }
}

/**
 * `GET /api/v1/skills/submissions?teamId=&status=`：某团队的待审 / 已驳回投稿。
 *
 * 只有团队成员能看（viewer 也能看，但不能审）。默认由服务端取 pending+rejected；
 * 显式传 `statuses` 才覆盖。
 */
export async function listCloudSubmissions(req: SkillCloudRequest & {
  readonly teamId: number
  readonly statuses?: readonly string[]
}): Promise<readonly CloudPackSummary[]> {
  if (!Number.isFinite(req.teamId) || req.teamId <= 0) throw new Error('看待审投稿需要先选一个团队')
  const query = new URLSearchParams({ teamId: String(req.teamId) })
  for (const status of req.statuses ?? []) {
    if (status.trim() !== '') query.append('status', status.trim())
  }
  const body = record(
    await getJson(`${base(req)}/api/v1/skills/submissions?${query.toString()}`, req),
    'submissions 响应',
  )
  return array(body.submissions, 'submissions').map((raw, index) => packSummary(raw, `submissions[${index}]`))
}

/**
 * `GET /api/v1/skills/submissions/:id`：取一份投稿的全文供审核。
 *
 * 待审包的条目是作者的私有内容——按正常可见性审核人看不见，但"审这份投稿"必须
 * 能读全文，所以服务端单独开了这条路径。返回形状与 `/packs/:id` 一致。
 */
export async function getCloudSubmission(req: SkillCloudRequest & {
  readonly id: string
}): Promise<CloudPackBundle> {
  const id = text(req.id, '投稿 id')
  return bundleFrom(
    await getJson(`${base(req)}/api/v1/skills/submissions/${encodeURIComponent(id)}`, req),
    'submission 响应',
  )
}

/** 审核决定：只有通过 / 驳回两个值，不做"打回修改"之外的中间态。 */
export type CloudReviewDecision = 'approve' | 'reject'

/**
 * `POST /api/v1/skills/review`：通过或驳回一份投稿。
 *
 * 权限由服务端现查（member 及以上，viewer 只能看）。驳回时 note 必填，这是服务端的
 * 硬约束；这里提前挡一道，省一次往返。
 */
export async function reviewCloudSubmission(req: SkillCloudRequest & {
  readonly packId: string
  readonly decision: CloudReviewDecision
  readonly note?: string
}): Promise<CloudPackSummary> {
  const packId = text(req.packId, '包 id')
  if (req.decision !== 'approve' && req.decision !== 'reject') {
    throw new Error('审核决定只能是 approve 或 reject')
  }
  const note = req.note?.trim() ?? ''
  if (req.decision === 'reject' && note === '') throw new Error('驳回需要写审核意见：作者要据此改稿')
  const body = record(await postJson(`${base(req)}/api/v1/skills/review`, {
    packId,
    decision: req.decision,
    ...note === '' ? {} : { note },
  }, req), 'review 响应')
  return packSummary(body.pack, 'review.pack')
}

/**
 * `POST /api/v1/skills/promote`：把已通过的团队包晋升进官方库（仅平台管理员）。
 *
 * 插件不猜自己是不是管理员：按钮给了，服务端 403 就如实显示——权限口径只有服务端一份。
 */
export async function promoteCloudPack(req: SkillCloudRequest & {
  readonly packId: string
}): Promise<CloudPackSummary> {
  const packId = text(req.packId, '包 id')
  const body = record(await postJson(`${base(req)}/api/v1/skills/promote`, { packId }, req), 'promote 响应')
  return packSummary(body.pack, 'promote.pack')
}
