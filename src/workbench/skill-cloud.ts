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

function array(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error(`云端技能库返回的 ${path} 不是数组`)
  return value
}

async function getJson(url: string, req: SkillCloudRequest, allowStatus: readonly number[] = []): Promise<unknown> {
  const impl = req.fetch ?? globalThis.fetch
  const headers: Record<string, string> = { accept: 'application/json' }
  if (req.bearer.trim() === '') throw new Error('还没登录 www.threevideo.com：先登录再拉取云端技能库')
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
    if (response.status === 401) throw new Error('还没登录 www.threevideo.com：先登录再拉取云端技能库')
    throw new Error(`云端技能库 HTTP ${response.status}：${message}`)
  }
  return response.json()
}

async function postJson(url: string, body: unknown, req: SkillCloudRequest): Promise<unknown> {
  const impl = req.fetch ?? globalThis.fetch
  if (req.bearer.trim() === '') throw new Error('还没登录 www.threevideo.com：先登录再同步订阅')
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
    if (response.status === 401) throw new Error('还没登录 www.threevideo.com：先登录再同步订阅')
    throw new Error(`云端技能库 HTTP ${response.status}：${message}`)
  }
  return response.json()
}

function base(req: SkillCloudRequest): string {
  return req.baseUrl.replace(/\/+$/, '')
}

/** `GET /api/v1/skills/packs`：列出当前登录用户可见的包。 */
export async function listCloudPacks(req: SkillCloudRequest): Promise<readonly CloudPackSummary[]> {
  const body = record(await getJson(`${base(req)}/api/v1/skills/packs`, req), 'packs 响应')
  return array(body.packs, 'packs').map((raw, index) => {
    const item = record(raw, `packs[${index}]`)
    const path = `packs[${index}]`
    return {
      id: text(item.id, `${path}.id`),
      slug: text(item.slug, `${path}.slug`),
      name: text(item.name, `${path}.name`),
      description: optionalText(item.description, `${path}.description`) ?? '',
      version: text(item.version, `${path}.version`),
      visibility: text(item.visibility, `${path}.visibility`),
      origin: optionalText(item.origin, `${path}.origin`) ?? '',
      updatedAt: optionalText(item.updatedAt, `${path}.updatedAt`) ?? '',
    }
  })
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
  const body = record(await getJson(`${base(req)}/api/v1/skills/packs/${encodeURIComponent(id)}${query}`, req), 'pack 响应')
  const packEntry = record(body.pack, 'pack')
  const pack: CloudPackSummary = {
    id: text(packEntry.id, 'pack.id'),
    slug: text(packEntry.slug, 'pack.slug'),
    name: text(packEntry.name, 'pack.name'),
    description: optionalText(packEntry.description, 'pack.description') ?? '',
    version: text(packEntry.version, 'pack.version'),
    visibility: text(packEntry.visibility, 'pack.visibility'),
    origin: optionalText(packEntry.origin, 'pack.origin') ?? '',
    updatedAt: optionalText(packEntry.updatedAt, 'pack.updatedAt') ?? '',
  }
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
    return { id, name: text(item.name, `teams[${index}].name`) }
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
