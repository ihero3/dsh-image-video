/**
 * 技能包（`P2-2`）：把**技能 + 提示词 + 工作流模板**打成一份 JSON，换机器导进去就能用。
 *
 * 为什么是 JSON 而不是 zip：技能包里全是文本（提示词模板、节点参数），没有字节资产。
 * 项目包（`package.ts`）用目录是因为要装素材文件，技能包不需要；单个 `.json` 的好处是
 * 能直接看、能 diff、能贴进聊天窗口，也不会引入 zip 读写依赖。
 *
 * 三条纪律：
 * 1. **幂等**：同一批输入两次导出得到**逐字节相同**的包（条目排序 + 键序稳定 + sha256 校验和），
 *    这样"换机器导出/导入"能真正比对，而不是每次都是新文件。
 * 2. **不覆盖**：导入时同 id 一律生成副本（`id-copy`），内置技能 id 永不占用。用户的技能是
 *    他自己改过的版本，包里那份是别人给的，静默盖掉是最糟的选择。
 * 3. **逐条拒收**：一条技能 id 带路径字符、提示词超长、字段类型不对，只拒这一条并报出
 *    `path`（`skills[3]`），不因为一条脏数据废掉整包。
 *
 * 不做：云市场、签名证书、按需拉取。包的信任模型是"用户自己拿到的文件"。
 *
 * @module dsh-image-video/workbench/skill-pack
 */
import { createHash } from 'node:crypto'
import {
  MAX_SKILL_NAME_LENGTH, normalizeSkillDescription, normalizeSkillName, normalizeSkillPrompt,
  SKILL_KINDS, type SkillKind,
} from './skills.ts'

/** 包格式版本（形状变了才 bump；加法字段不 bump）。 */
export const SKILL_PACK_FORMAT_VERSION = 1

/** 包的归属标记：防止把项目包 `manifest.json` 当技能包导进来。 */
export const SKILL_PACK_PLUGIN = 'dsh-image-video'

/** 包类型标记。 */
export const SKILL_PACK_KIND = 'skill-pack'

/** 三类条目的数量上限（防一份"包"把技能库塞爆）。 */
export const MAX_PACK_SKILLS = 200
export const MAX_PACK_PROMPTS = 200
export const MAX_PACK_WORKFLOWS = 50

/** 提示词正文上限（与技能正文同量级：都是长文模板）。 */
export const MAX_PACK_PROMPT_TEXT = 40_000

/** 包名与版本号的长度上限。 */
export const MAX_PACK_NAME_LENGTH = 80
export const MAX_PACK_VERSION_LENGTH = 20

/**
 * 作者署名的长度上限（与审片评论的作者名同口径：都是"一个人名"，60 字够长了）。
 *
 * 署名是**可选的**：老包没有这个字段，导入侧不能因此拒收；导出侧不填就不写这个键，
 * 保证同一批技能在"没填署名"时仍然逐字节复现旧包。
 */
export const MAX_PACK_AUTHOR_LENGTH = 60

/** 版本号形状：`1` / `1.0` / `2026.12.04` / `1.0.0-beta`。 */
const VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$/u

/** 提示词 id 形状（与技能 id 同口径，方便将来落成独立文件）。 */
const PACK_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u

/** 包里的一条技能（只有内容，没有本地状态：启用/禁用是导入后的事）。 */
export interface SkillPackSkillEntry {
  readonly kind: SkillKind
  readonly id: string
  readonly name: string
  readonly description: string
  readonly prompt: string
}

/** 包里的一条提示词（`projectId`/`episodeId` 不随包走：那是本机的归属关系）。 */
export interface SkillPackPromptEntry {
  readonly id: string
  readonly name: string
  readonly text: string
  readonly category?: string
  readonly fields?: Readonly<Record<string, string>>
}

/** 包里的一条工作流模板。 */
export interface SkillPackWorkflowEntry {
  readonly name: string
  readonly nodes: readonly unknown[]
  readonly edges: readonly unknown[]
}

/** 一份技能包。 */
export interface SkillPack {
  readonly formatVersion: number
  readonly plugin: typeof SKILL_PACK_PLUGIN
  readonly pack: typeof SKILL_PACK_KIND
  readonly name: string
  readonly version: string
  /**
   * 作者署名（可选）。包是文件，换机器后没有任何账号信息，署名只能随包走——
   * 这是"这个包是谁整理的"唯一的线索，也是导入时决定要不要信任内容的提示。
   * 它进校验和：改了署名就算包被改过。
   */
  readonly author?: string
  readonly exportedAt: string
  readonly skills: readonly SkillPackSkillEntry[]
  readonly prompts: readonly SkillPackPromptEntry[]
  readonly workflows: readonly SkillPackWorkflowEntry[]
  /** 前七个字段（除自身）的 sha256，用于发现"包被改过"。 */
  readonly checksum: string
}

/** 单条被拒收的条目。 */
export interface SkillPackIssue {
  /** 在包里的位置，如 `skills[3]` / `prompts`。 */
  readonly path: string
  readonly reason: string
}

/** 已存在的条目（用于判冲突；只给 id / 名称，不需要整条记录）。 */
export interface SkillPackExisting {
  readonly skillIds?: readonly string[]
  /** 已有技能名（生成副本时用来避免"两条同名"）。 */
  readonly skillNames?: readonly string[]
  readonly promptIds?: readonly string[]
  readonly workflowNames?: readonly string[]
  /**
   * 能否落地工作流模板。`false`（比如没有打开项目）时，包里的模板逐条进 `rejected`
   * 而不是被静默丢掉——用户要知道"这部分没导进来"。
   */
  readonly allowWorkflows?: boolean
}

/** 预检结果（只读，不落地）。 */
export interface SkillPackInspection {
  readonly compatible: boolean
  readonly reason?: string
  readonly formatVersion: number
  readonly name: string
  readonly version: string
  /** 作者署名（包里有才给）：面板据此显示"这个包是谁整理的"。 */
  readonly author?: string
  readonly exportedAt?: string
  readonly checksum: { readonly declared?: string; readonly actual: string; readonly matches: boolean }
  readonly counts: {
    readonly skills: number
    readonly director: number
    readonly reverse: number
    readonly production: number
    readonly prompts: number
    readonly workflows: number
  }
  /** 同 id 已存在的条目：导入会生成副本而不是覆盖。 */
  readonly conflicts: readonly { readonly section: 'skill' | 'prompt' | 'workflow'; readonly id: string; readonly name: string }[]
  readonly rejected: readonly SkillPackIssue[]
  readonly warnings: readonly string[]
}

/** 导入计划：`skills`/`prompts`/`workflows` 里的 id 与名称已经换好，直接写给存储即可。 */
export interface SkillPackImportPlan {
  readonly skills: readonly SkillPackSkillEntry[]
  readonly prompts: readonly SkillPackPromptEntry[]
  readonly workflows: readonly SkillPackWorkflowEntry[]
  readonly rejected: readonly SkillPackIssue[]
  /** 生成副本的条目（`原 id → 新 id`），用于如实汇报"没覆盖你原来那条"。 */
  readonly copied: readonly string[]
}

/**
 * 稳定序列化：对象键排序、`undefined` 丢掉，其余原样。
 *
 * 校验和必须与键序无关，否则宿主与客户端的 JSON 序列化差异（以及手改缩进）会让
 * 同一个包算出两个哈希，"包被改过"的提示就成了狼来了。
 * @param value - 任意 JSON 值。
 * @returns 规范化字符串。
 */
export function stableStringify(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(item => stableStringify(item)).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`
}

/** 参与校验和的内容（不含 `checksum` 自身）。 */
function checksumPayload(input: {
  readonly formatVersion?: unknown
  readonly plugin?: unknown
  readonly pack?: unknown
  readonly name?: unknown
  readonly version?: unknown
  readonly author?: unknown
  readonly skills?: unknown
  readonly prompts?: unknown
  readonly workflows?: unknown
}): string {
  return stableStringify({
    formatVersion: input.formatVersion,
    plugin: input.plugin,
    pack: input.pack,
    name: input.name,
    version: input.version,
    // `undefined` 会被 `stableStringify` 整键丢掉：老包（没有 author）算出来的哈希
    // 与加字段之前完全一致，不需要 bump 格式版本。
    author: input.author,
    skills: input.skills ?? [],
    prompts: input.prompts ?? [],
    workflows: input.workflows ?? [],
  })
}

/**
 * 计算校验和。
 * @param input - 包内容（`checksum` 会被忽略）。
 * @returns 64 位十六进制 sha256。
 */
export function skillPackChecksum(input: {
  readonly formatVersion?: unknown
  readonly plugin?: unknown
  readonly pack?: unknown
  readonly name?: unknown
  readonly version?: unknown
  readonly author?: unknown
  readonly skills?: unknown
  readonly prompts?: unknown
  readonly workflows?: unknown
}): string {
  return createHash('sha256').update(checksumPayload(input)).digest('hex')
}

/**
 * 打包用的文件名（不含目录）：`<名字>-v<版本>.json`，非法字符折 `-`。
 * @param name - 包名。
 * @param version - 版本号。
 * @returns 文件名。
 */
export function skillPackFileName(name: string, version: string): string {
  // 包名连点号都不留：`../../etc/passwd` 这类"名字"落到文件名里会长得像路径穿越，
  // 虽然 `resolve` 之后仍在目标目录内，但一个带 `..` 的文件名本身就会让运维紧张。
  const base = name.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/-+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 40) || 'skill-pack'
  const tail = version.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/[.-]{2,}/gu, '.').replace(/^[.-]+|[.-]+$/gu, '').slice(0, MAX_PACK_VERSION_LENGTH) || '1.0.0'
  return `${base}-v${tail}.json`
}

/** 校验包名。 */
function normalizePackName(value: unknown): string {
  if (value === undefined || value === null || value === '') return '技能包'
  if (typeof value !== 'string') throw new Error('技能包名称必须是字符串')
  const name = value.trim()
  if (name === '') return '技能包'
  if (name.length > MAX_PACK_NAME_LENGTH) {
    throw new Error(`技能包名称最多 ${MAX_PACK_NAME_LENGTH} 个字符（收到 ${name.length}）`)
  }
  return name
}

/** 校验版本号。 */
function normalizePackVersion(value: unknown): string {
  if (value === undefined || value === null || value === '') return '1.0.0'
  if (typeof value !== 'string') throw new Error('技能包版本号必须是字符串')
  const version = value.trim()
  if (!VERSION_PATTERN.test(version)) {
    throw new Error(`技能包版本号只能是 1–${MAX_PACK_VERSION_LENGTH} 个字母/数字/._-（收到 ${version}）`)
  }
  return version
}

/**
 * 校验作者署名（导出侧口径：给了就必须是干净的一行字）。
 *
 * 空串 / 纯空白视为"没填"，返回 `undefined`——导出侧据此**不写这个键**，
 * 这样"没填署名"的包与加字段之前的包逐字节相同。
 * @param value - 原始值。
 * @returns 规整后的署名，或 `undefined`。
 * @throws {Error} 类型不对或超长时（导出侧应当直接失败）。
 */
function normalizePackAuthor(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error('技能包作者署名必须是字符串')
  // 控制字符会把"一行署名"变成多行，落到日志和提示里就是伪造第二条消息
  const author = value.replace(/[\u0000-\u001f\u007f]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (author === '') return undefined
  if (author.length > MAX_PACK_AUTHOR_LENGTH) {
    throw new Error(`作者署名最多 ${MAX_PACK_AUTHOR_LENGTH} 个字符（收到 ${author.length}）`)
  }
  return author
}

/**
 * 读作者署名（导入侧口径：脏了只警告，绝不因此拒整包）。
 *
 * 署名是给人看的元数据，不是内容；一个 80 字的署名不该让 200 条技能导不进来。
 * @param value - 包里的原始值。
 * @returns 署名与警告（都可能没有）。
 */
function readPackAuthor(value: unknown): { readonly author?: string; readonly warning?: string } {
  if (value === undefined || value === null) return {}
  try {
    const author = normalizePackAuthor(value)
    return author === undefined ? {} : { author }
  } catch (error) {
    const raw = typeof value === 'string' ? value : ''
    const author = normalizePackAuthor(raw.slice(0, MAX_PACK_AUTHOR_LENGTH))
    const reason = error instanceof Error ? error.message : String(error)
    return {
      ...author === undefined ? {} : { author },
      warning: `作者署名不合法（${reason}）：已按截断处理，内容不受影响`,
    }
  }
}

/**
 * 组装一份技能包（导出侧）。
 *
 * 条目会按 `kind` → `id` / `id` / `name` 排序，校验和也据此计算：同一批输入两次打包
 * 得到逐字节相同的文件，用户能拿 `diff` 判断"这版和上版差在哪"。
 * @param input - 三类条目 + 包名/版本/时钟。
 * @returns 技能包。
 * @throws {Error} 条目超量、id 重复或字段不合法时（导出侧应当直接失败，不能产出坏包）。
 */
export function buildSkillPack(input: {
  readonly skills: readonly SkillPackSkillEntry[]
  readonly prompts?: readonly SkillPackPromptEntry[]
  readonly workflows?: readonly SkillPackWorkflowEntry[]
  readonly name?: unknown
  readonly version?: unknown
  /** 作者署名（可选）：换机器后没有账号信息，署名只能随包走。 */
  readonly author?: unknown
  readonly now?: Date
}): SkillPack {
  const name = normalizePackName(input.name)
  const version = normalizePackVersion(input.version)
  const author = normalizePackAuthor(input.author)
  const rawPrompts = input.prompts ?? []
  const rawWorkflows = input.workflows ?? []
  if (input.skills.length > MAX_PACK_SKILLS) throw new Error(`技能包最多 ${MAX_PACK_SKILLS} 条技能（收到 ${input.skills.length}）`)
  if (rawPrompts.length > MAX_PACK_PROMPTS) throw new Error(`技能包最多 ${MAX_PACK_PROMPTS} 条提示词（收到 ${rawPrompts.length}）`)
  if (rawWorkflows.length > MAX_PACK_WORKFLOWS) throw new Error(`技能包最多 ${MAX_PACK_WORKFLOWS} 个工作流模板（收到 ${rawWorkflows.length}）`)

  const seen = new Set<string>()
  const skills: SkillPackSkillEntry[] = []
  for (const entry of input.skills) {
    const kind = normalizeKindStrict(entry.kind)
    const id = normalizeSkillIdOrThrow(entry.id)
    const key = `${kind}:${id}`
    if (seen.has(key)) throw new Error(`技能包里有重复条目：${key}`)
    seen.add(key)
    skills.push({
      kind, id,
      name: normalizeSkillName(entry.name),
      description: normalizeSkillDescription(entry.description),
      prompt: normalizeSkillPrompt(entry.prompt),
    })
  }
  const prompts: SkillPackPromptEntry[] = rawPrompts.map(entry => normalizePromptOrThrow(entry))
  const workflows: SkillPackWorkflowEntry[] = rawWorkflows.map(entry => normalizeWorkflowOrThrow(entry))

  const sortedSkills = [...skills].sort((left, right) =>
    SKILL_KINDS.indexOf(left.kind) - SKILL_KINDS.indexOf(right.kind) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
  const sortedPrompts = [...prompts].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
  const sortedWorkflows = [...workflows].sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))

  const head = {
    formatVersion: SKILL_PACK_FORMAT_VERSION,
    plugin: SKILL_PACK_PLUGIN,
    pack: SKILL_PACK_KIND,
    name,
    version,
    ...author === undefined ? {} : { author },
    exportedAt: (input.now ?? new Date()).toISOString(),
    skills: sortedSkills,
    prompts: sortedPrompts,
    workflows: sortedWorkflows,
  } as const
  return { ...head, checksum: skillPackChecksum(head) }
}

/** 解析后的包内容（不含 `checksum`：那是文件完整性的事，不是模型的一部分）。 */
interface ParsedPack {
  readonly formatVersion: number
  readonly name: string
  readonly version: string
  readonly author?: string
  readonly exportedAt?: string
  readonly skills: readonly SkillPackSkillEntry[]
  readonly prompts: readonly SkillPackPromptEntry[]
  readonly workflows: readonly SkillPackWorkflowEntry[]
  readonly rejected: readonly SkillPackIssue[]
  /** 头部层面的提示（校验和不符、未知字段等）。 */
  readonly warnings: readonly string[]
}

/**
 * 解析包头的致命问题：抛错（不是技能包 / 版本不认识 / 结构不对）。
 * @param raw - 原始 JSON。
 * @returns 版本号。
 * @throws {Error} 无法识别时。
 */
function parsePackHeader(raw: unknown): number {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('技能包必须是一个 JSON 对象')
  const entry = raw as Record<string, unknown>
  if (entry.pack !== SKILL_PACK_KIND) {
    throw new Error('这不是技能包（缺 "pack": "skill-pack" 标记）；项目包请用「导入项目包」')
  }
  if (entry.plugin !== SKILL_PACK_PLUGIN) throw new Error('这不是本插件导出的技能包（plugin 不匹配）')
  const version = typeof entry.formatVersion === 'number' ? entry.formatVersion : 0
  if (version < 1 || version > SKILL_PACK_FORMAT_VERSION) {
    throw new Error(`技能包格式 v${version} 不认识（本版本支持 1..${SKILL_PACK_FORMAT_VERSION}）：请升级插件后再导入`)
  }
  return version
}

/** 逐条解析：坏条目进 `rejected`，好条目留下。 */
function parsePack(raw: unknown): ParsedPack {
  const formatVersion = parsePackHeader(raw)
  const entry = raw as Record<string, unknown>
  const rejected: SkillPackIssue[] = []
  const warnings: string[] = []
  const declared = typeof entry.checksum === 'string' ? entry.checksum : undefined
  const actual = skillPackChecksum(entry)
  if (declared === undefined) {
    warnings.push('这个包没有校验和：无法判断内容是否被改动过（仍可导入）')
  } else if (declared !== actual) {
    warnings.push('包内容与校验和不符：文件可能被改动或传输时损坏，导入前请确认来源')
  }

  const rawSkills = entry.skills
  const rawPrompts = entry.prompts
  const rawWorkflows = entry.workflows
  const authorField = readPackAuthor(entry.author)
  if (authorField.warning !== undefined) warnings.push(authorField.warning)
  if (rawSkills !== undefined && !Array.isArray(rawSkills)) throw new Error('技能包的 skills 必须是数组')
  if (rawPrompts !== undefined && !Array.isArray(rawPrompts)) throw new Error('技能包的 prompts 必须是数组')
  if (rawWorkflows !== undefined && !Array.isArray(rawWorkflows)) throw new Error('技能包的 workflows 必须是数组')

  const skills: SkillPackSkillEntry[] = []
  const skillIds = new Set<string>()
  ;(rawSkills ?? []).forEach((item, index) => {
    if (skills.length >= MAX_PACK_SKILLS) {
      rejected.push({ path: `skills[${index}]`, reason: `超过 ${MAX_PACK_SKILLS} 条上限，后面的不再导入` })
      return
    }
    const parsed = trySkill(item)
    if ('reason' in parsed) {
      rejected.push({ path: `skills[${index}]`, reason: parsed.reason })
      return
    }
    // 同 id 出现两次：第二条拒收（不是静默合并——合并会让"改了哪条"变得不可知）
    if (skillIds.has(`${parsed.kind}:${parsed.id}`)) {
      rejected.push({ path: `skills[${index}]`, reason: `同一包里重复的技能 id：${parsed.kind}/${parsed.id}` })
      return
    }
    skillIds.add(`${parsed.kind}:${parsed.id}`)
    skills.push(parsed)
  })

  const prompts: SkillPackPromptEntry[] = []
  const promptIds = new Set<string>()
  ;(rawPrompts ?? []).forEach((item, index) => {
    if (prompts.length >= MAX_PACK_PROMPTS) {
      rejected.push({ path: `prompts[${index}]`, reason: `超过 ${MAX_PACK_PROMPTS} 条上限，后面的不再导入` })
      return
    }
    const parsed = tryPrompt(item)
    if ('reason' in parsed) {
      rejected.push({ path: `prompts[${index}]`, reason: parsed.reason })
      return
    }
    // 没写 id 的提示词不参与判重（导入时统一发新 id）
    if (parsed.id !== '' && promptIds.has(parsed.id)) {
      rejected.push({ path: `prompts[${index}]`, reason: `同一包里重复的提示词 id：${parsed.id}` })
      return
    }
    if (parsed.id !== '') promptIds.add(parsed.id)
    prompts.push(parsed)
  })

  const workflows: SkillPackWorkflowEntry[] = []
  const workflowNames = new Set<string>()
  ;(rawWorkflows ?? []).forEach((item, index) => {
    if (workflows.length >= MAX_PACK_WORKFLOWS) {
      rejected.push({ path: `workflows[${index}]`, reason: `超过 ${MAX_PACK_WORKFLOWS} 条上限，后面的不再导入` })
      return
    }
    const parsed = tryWorkflow(item)
    if ('reason' in parsed) {
      rejected.push({ path: `workflows[${index}]`, reason: parsed.reason })
      return
    }
    if (workflowNames.has(parsed.name)) {
      rejected.push({ path: `workflows[${index}]`, reason: `同一包里重复的模板名：${parsed.name}` })
      return
    }
    workflowNames.add(parsed.name)
    workflows.push(parsed)
  })

  return {
    formatVersion,
    name: typeof entry.name === 'string' && entry.name.trim() !== '' ? entry.name.trim() : '技能包',
    version: typeof entry.version === 'string' && entry.version.trim() !== '' ? entry.version.trim() : '1.0.0',
    ...authorField.author === undefined ? {} : { author: authorField.author },
    ...typeof entry.exportedAt === 'string' ? { exportedAt: entry.exportedAt } : {},
    skills, prompts, workflows, rejected, warnings,
  }
}

/**
 * 预检一份技能包（只读）：兼容性、条数、同 id 冲突、被拒条目、校验和。
 * @param raw - 包内容（`JSON.parse` 后的对象）。
 * @param existing - 已存在的 id / 名称（用来判冲突）。
 * @returns 预检结果；致命问题不抛错，而是 `compatible: false` + `reason`。
 */
export function inspectSkillPack(raw: unknown, existing: SkillPackExisting = {}): SkillPackInspection {
  let parsed: ParsedPack
  try {
    parsed = parsePack(raw)
  } catch (error) {
    return {
      compatible: false,
      reason: error instanceof Error ? error.message : String(error),
      formatVersion: 0, name: '', version: '',
      checksum: { actual: '', matches: false },
      counts: { skills: 0, director: 0, reverse: 0, production: 0, prompts: 0, workflows: 0 },
      conflicts: [], rejected: [], warnings: [],
    }
  }
  const entry = raw as Record<string, unknown>
  const declared = typeof entry.checksum === 'string' ? entry.checksum : undefined
  const actual = skillPackChecksum(entry)
  const skillIds = new Set(existing.skillIds ?? [])
  const promptIds = new Set(existing.promptIds ?? [])
  const workflowNames = new Set(existing.workflowNames ?? [])
  const conflicts: Array<{ section: 'skill' | 'prompt' | 'workflow'; id: string; name: string }> = []
  for (const skill of parsed.skills) {
    if (skillIds.has(skill.id)) conflicts.push({ section: 'skill', id: skill.id, name: skill.name })
  }
  for (const prompt of parsed.prompts) {
    if (promptIds.has(prompt.id)) conflicts.push({ section: 'prompt', id: prompt.id, name: prompt.name })
  }
  for (const workflow of parsed.workflows) {
    if (workflowNames.has(workflow.name)) conflicts.push({ section: 'workflow', id: workflow.name, name: workflow.name })
  }
  const warnings = [...parsed.warnings]
  if (parsed.skills.length === 0 && parsed.prompts.length === 0 && parsed.workflows.length === 0) {
    warnings.push('这个包里没有任何可导入的条目')
  }
  if (conflicts.length > 0) {
    warnings.push(`有 ${conflicts.length} 条与已有条目同 id / 同名：导入会生成副本，不会覆盖你现在的内容`)
  }
  if (existing.allowWorkflows === false && parsed.workflows.length > 0) {
    warnings.push(`包里有 ${parsed.workflows.length} 个工作流模板，但当前没有打开项目：这部分不会导入`)
  }
  return {
    compatible: true,
    formatVersion: parsed.formatVersion,
    name: parsed.name,
    version: parsed.version,
    ...parsed.author === undefined ? {} : { author: parsed.author },
    ...parsed.exportedAt === undefined ? {} : { exportedAt: parsed.exportedAt },
    checksum: { ...declared === undefined ? {} : { declared }, actual, matches: declared === actual },
    counts: {
      skills: parsed.skills.length,
      director: parsed.skills.filter(skill => skill.kind === 'director').length,
      reverse: parsed.skills.filter(skill => skill.kind === 'reverse').length,
      production: parsed.skills.filter(skill => skill.kind === 'production').length,
      prompts: parsed.prompts.length,
      workflows: parsed.workflows.length,
    },
    conflicts, rejected: parsed.rejected, warnings,
  }
}

/**
 * 生成导入计划：为新条目分配 id / 名称，冲突的换新 id 并加「（导入）」后缀。
 *
 * 纯函数、不写盘——宿主拿到计划逐条写，测试也能直接断言"到底会写成什么"。
 * @param raw - 包内容。
 * @param existing - 已存在的 id / 名称 + 能否落地工作流。
 * @returns 计划（含被拒条目与"生成了副本"的清单）。
 * @throws {Error} 包本身无法识别时（与 `inspectSkillPack` 不同，这里没有可降级的结果）。
 */
export function planSkillPackImport(raw: unknown, existing: SkillPackExisting = {}): SkillPackImportPlan {
  const parsed = parsePack(raw)
  const takenSkillIds = new Set(existing.skillIds ?? [])
  const takenSkillNames = new Set(existing.skillNames ?? [])
  const takenPromptIds = new Set(existing.promptIds ?? [])
  const takenWorkflowNames = new Set(existing.workflowNames ?? [])
  const rejected: SkillPackIssue[] = [...parsed.rejected]
  const copied: string[] = []

  const skills: SkillPackSkillEntry[] = []
  for (const skill of parsed.skills) {
    const clash = takenSkillIds.has(skill.id)
    const id = clash ? uniqueSuffix(skill.id, takenSkillIds, '-copy') : skill.id
    const name = takenSkillNames.has(skill.name) || clash
      ? uniqueName(skill.name, takenSkillNames, '（导入）')
      : skill.name
    takenSkillIds.add(id)
    takenSkillNames.add(name)
    if (clash) copied.push(`${skill.id} → ${id}`)
    skills.push({ ...skill, id, name: clampName(name) })
  }

  const prompts: SkillPackPromptEntry[] = []
  for (const prompt of parsed.prompts) {
    // 提示词 id 不做路径解释，但必须"像 id"：不像的就发一个新 id（不拒收，内容本身是好的）
    const shaped = PACK_ID_PATTERN.test(prompt.id)
    const clash = !shaped || takenPromptIds.has(prompt.id)
    const id = clash ? uniqueSuffix(shaped ? prompt.id : 'prm', takenPromptIds, '-copy') : prompt.id
    takenPromptIds.add(id)
    if (shaped && clash) copied.push(`${prompt.id} → ${id}`)
    prompts.push({ ...prompt, id })
  }

  const workflows: SkillPackWorkflowEntry[] = []
  if (existing.allowWorkflows === false) {
    for (const [index] of parsed.workflows.entries()) {
      rejected.push({
        path: `workflows[${index}]`,
        reason: '没有指定目标项目：工作流模板需要一个项目才能落地（先打开或新建一个项目再导入）',
      })
    }
  } else {
    for (const workflow of parsed.workflows) {
      const clash = takenWorkflowNames.has(workflow.name)
      const name = clash ? uniqueName(workflow.name, takenWorkflowNames, '（导入）') : workflow.name
      takenWorkflowNames.add(name)
      if (clash) copied.push(`${workflow.name} → ${name}`)
      workflows.push({ ...workflow, name })
    }
  }

  return { skills, prompts, workflows, rejected, copied }
}

/** 名称长度兜底（加后缀可能超上限）。 */
function clampName(name: string): string {
  return name.length <= MAX_SKILL_NAME_LENGTH ? name : name.slice(0, MAX_SKILL_NAME_LENGTH)
}

/**
 * 生成不冲突的 id：`base-copy` / `base-copy-2` / …
 *
 * 会把 base 截短以给后缀留位置——技能 id 上限 64 字符，`fox` 加 `-copy-12` 不能越界。
 */
function uniqueSuffix(base: string, taken: ReadonlySet<string>, suffix: string): string {
  const room = 64 - suffix.length - 2
  const stem = base.length > room ? base.slice(0, room) : base
  let candidate = `${stem}${suffix}`
  for (let index = 2; taken.has(candidate); index += 1) candidate = `${stem}${suffix}-${index}`
  return candidate
}

/** 生成不冲突的名称：`名字（导入）` / `名字（导入 2）` / … */
function uniqueName(base: string, taken: ReadonlySet<string>, suffix: string): string {
  const stem = base.length > MAX_SKILL_NAME_LENGTH - 12 ? base.slice(0, MAX_SKILL_NAME_LENGTH - 12) : base
  let candidate = `${stem}${suffix}`
  for (let index = 2; taken.has(candidate); index += 1) candidate = `${stem}${suffix} ${index}`
  return candidate
}

/** 严格校验库类型（导出侧）。 */
function normalizeKindStrict(value: unknown): SkillKind {
  if (typeof value === 'string' && SKILL_KINDS.includes(value as SkillKind)) return value as SkillKind
  throw new Error(`技能库类型必须是 ${SKILL_KINDS.join(' / ')}（收到 ${String(value)}）`)
}

/** 严格校验技能 id（导出侧）。 */
function normalizeSkillIdOrThrow(value: unknown): string {
  if (typeof value !== 'string' || !PACK_ID_PATTERN.test(value.trim())) {
    throw new Error(`技能 id 必须是 1–64 个字母/数字/_/-，且不能包含路径字符（收到 ${String(value)}）`)
  }
  return value.trim()
}

/** 严格校验提示词（导出侧）。 */
function normalizePromptOrThrow(entry: SkillPackPromptEntry): SkillPackPromptEntry {
  const parsed = tryPrompt(entry)
  if ('reason' in parsed) throw new Error(parsed.reason)
  return parsed
}

/** 严格校验工作流模板（导出侧）。 */
function normalizeWorkflowOrThrow(entry: SkillPackWorkflowEntry): SkillPackWorkflowEntry {
  const parsed = tryWorkflow(entry)
  if ('reason' in parsed) throw new Error(parsed.reason)
  return parsed
}

/** 宽松解析一条技能：好就返回条目，坏就返回原因。 */
function trySkill(raw: unknown): SkillPackSkillEntry | { readonly reason: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { reason: '技能条目必须是对象' }
  const entry = raw as Record<string, unknown>
  try {
    const kind = normalizeKindStrict(entry.kind)
    const id = normalizeSkillIdOrThrow(entry.id)
    return {
      kind, id,
      name: normalizeSkillName(entry.name),
      description: normalizeSkillDescription(entry.description),
      prompt: normalizeSkillPrompt(entry.prompt),
    }
  } catch (error) {
    return { reason: error instanceof Error ? error.message : String(error) }
  }
}

/** 宽松解析一条提示词。 */
function tryPrompt(raw: unknown): SkillPackPromptEntry | { readonly reason: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { reason: '提示词条目必须是对象' }
  const entry = raw as Record<string, unknown>
  if (typeof entry.name !== 'string' || entry.name.trim() === '') return { reason: '提示词名称不能为空' }
  if (entry.name.trim().length > MAX_SKILL_NAME_LENGTH) return { reason: `提示词名称最多 ${MAX_SKILL_NAME_LENGTH} 个字符` }
  if (typeof entry.text !== 'string' || entry.text.trim() === '') return { reason: '提示词内容不能为空' }
  if (entry.text.trim().length > MAX_PACK_PROMPT_TEXT) return { reason: `提示词内容最多 ${MAX_PACK_PROMPT_TEXT} 个字符` }
  const fields: Record<string, string> = {}
  if (entry.fields !== undefined) {
    if (typeof entry.fields !== 'object' || entry.fields === null || Array.isArray(entry.fields)) {
      return { reason: '提示词 fields 必须是字符串到字符串的对象' }
    }
    for (const [key, value] of Object.entries(entry.fields as Record<string, unknown>)) {
      if (typeof value !== 'string') return { reason: `提示词 fields.${key} 必须是字符串` }
      fields[key] = value
    }
  }
  return {
    id: typeof entry.id === 'string' ? entry.id.trim() : '',
    name: entry.name.trim(),
    text: entry.text.trim(),
    ...typeof entry.category === 'string' && entry.category.trim() !== '' ? { category: entry.category.trim() } : {},
    ...Object.keys(fields).length === 0 ? {} : { fields },
  }
}

/** 宽松解析一条工作流模板：只做形状校验，节点参数由 `normalizeGraph` 在落地时再审。 */
function tryWorkflow(raw: unknown): SkillPackWorkflowEntry | { readonly reason: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { reason: '工作流模板必须是对象' }
  const entry = raw as Record<string, unknown>
  if (typeof entry.name !== 'string' || entry.name.trim() === '') return { reason: '工作流模板名不能为空' }
  if (!Array.isArray(entry.nodes)) return { reason: '工作流模板缺少 nodes 数组' }
  if (!Array.isArray(entry.edges)) return { reason: '工作流模板缺少 edges 数组' }
  return { name: entry.name.trim(), nodes: entry.nodes, edges: entry.edges }
}
