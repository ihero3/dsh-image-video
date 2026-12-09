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

async function getJson(url: string, req: SkillCloudRequest): Promise<unknown> {
  const impl = req.fetch ?? globalThis.fetch
  const headers: Record<string, string> = { accept: 'application/json' }
  if (req.bearer.trim() === '') throw new Error('还没登录 www.threevideo.com：先登录再拉取云端技能库')
  headers.authorization = `Bearer ${req.bearer}`
  const response = await impl(url, {
    method: 'GET',
    headers,
    ...req.signal === undefined ? {} : { signal: req.signal },
  })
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
