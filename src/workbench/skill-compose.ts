/**
 * 多技能叠加：把多条技能正文按确定顺序合成一条提示词。
 *
 * 技能仍是纯 prompt 模板，不解析依赖、不调工具、不增加模型调用次数。
 * 单技能时正文逐字节原样返回，旧 payload（`skillId`）行为完全不变。
 *
 * 这个文件只放可单测的纯逻辑；磁盘 IO 由调用方注入（`resolveSkillStack` 的 library）。
 *
 * @module dsh-image-video/workbench/skill-compose
 */

import { createHash } from 'node:crypto'
import { normalizeSkillId, type SkillKind, type SkillRecord } from './skills.ts'

/** 一次调用最多叠加几条技能：控输入 token 与注意力稀释。 */
export const MAX_SKILL_STACK_SIZE = 3

/** 合成后正文的长度上限（与单条技能正文上限一致）。 */
export const MAX_SKILL_STACK_PROMPT_LENGTH = 40_000

/** 合成时能拿到的最小技能信息；`SkillRecord` 天然满足。 */
export interface ComposeSkillSource {
  readonly name: string
  readonly prompt: string
}

/** 解析技能栈所需的最小库接口；宿主注入 `SkillLibrary`，测试注入假对象。 */
export interface SkillStackLibrary {
  get(id: string): Promise<SkillRecord>
}

/** 解析结果。 */
export interface SkillStackResolution {
  /** 合成后的正文；无可用技能时缺省，单技能时与旧 prompt 逐字节相同。 */
  readonly prompt?: string
  /** 实际注入的技能，按注入顺序（已去重、已跳过不可用项）。 */
  readonly skills: readonly SkillRecord[]
  /** sha256(`${ids.join('|')}\u0000${prompt}`)；无技能时缺省。 */
  readonly digest?: string
  /** 被跳过 / 被拒的原因，逐条可照做。 */
  readonly warnings: readonly string[]
}

/** 解析选项。 */
export interface ResolveSkillStackOptions {
  /** 端点期望的技能类型（可给多个：历史入口传 director，新入口也接受 production）；不传则不校验。 */
  readonly kind?: SkillKind | readonly SkillKind[]
  /** 全部技能不可用时是否报错（如提示词改写必须有技能）。 */
  readonly required?: boolean
  /** 无技能 / 技能不可用时的内置口径说明，写进 warning。 */
  readonly fallbackLabel?: string
}

/**
 * 读「本次要注入哪些技能」：新字段 `skillIds` 优先（空数组也生效），
 * 未提供时回落到旧的单值 `skillId`。
 *
 * @param payload - RPC 载荷。
 * @returns 去重后的 id 列表；无技能时空数组。
 * @throws {Error} `skillIds` 不是数组、超出上限或单条 id 不合法时。
 */
export function requestedSkillIds(payload: unknown): string[] {
  if (typeof payload !== 'object' || payload === null) return []
  const raw = (payload as Record<string, unknown>)['skillIds']
  if (raw === undefined) {
    const single = (payload as Record<string, unknown>)['skillId']
    if (typeof single !== 'string' || single.trim() === '') return []
    return [normalizeSkillId(single)]
  }
  return normalizeSkillIdList(raw)
}

/**
 * 校验并归一化技能 id 列表：去空白、按 id 去重（保留首次出现）、限制条数。
 *
 * @param value - 原始输入，必须是字符串数组。
 * @throws {Error} 非数组、超过 3 条或单条 id 不合法时。
 */
export function normalizeSkillIdList(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error('invalid payload: skillIds must be an array')
  if (value.length > MAX_SKILL_STACK_SIZE) {
    throw new Error(`技能叠加最多 ${MAX_SKILL_STACK_SIZE} 条（当前 ${value.length} 条）`)
  }
  const ids: string[] = []
  for (const entry of value) {
    const id = normalizeSkillId(entry)
    if (!ids.includes(id)) ids.push(id)
  }
  return ids
}

/** 技能名折成单行，防止伪造段落标题。 */
function flatSkillName(name: string): string {
  const flat = name.replace(/[\r\n\u0000-\u001f\u007f]/gu, ' ').trim()
  return flat === '' ? '未命名技能' : flat
}

/**
 * 正文拼接：0 条空串；1 条原样；N>1 条主技能在前、附加技能按序补充。
 *
 * @param skills - 已按注入顺序排好的技能（至少一条）。
 * @returns 合成正文。
 * @throws {Error} 合计超过 40,000 字时。
 */
export function composeSkillPrompts(skills: readonly ComposeSkillSource[]): string {
  if (skills.length === 0) return ''
  const first = skills[0]!
  if (skills.length === 1) return first.prompt
  const lines: string[] = [first.prompt, '', '—— 附加技能（仅在下面与主技能不冲突时补充；冲突以主技能为准）——']
  for (const skill of skills.slice(1)) {
    lines.push('', `【${flatSkillName(skill.name)}】`, skill.prompt)
  }
  const composed = lines.join('\n')
  if (composed.length > MAX_SKILL_STACK_PROMPT_LENGTH) {
    throw new Error(`技能叠加后正文超过 40,000 字（当前 ${composed.length} 字）`)
  }
  return composed
}

/**
 * 正文摘要：正文或顺序变化都会改 digest；旧记录没有该字段时按未知处理。
 *
 * @param ids - 实际注入的技能 id，按注入顺序。
 * @param prompt - 合成后的正文。
 * @returns 64 位十六进制摘要。
 */
export function skillStackDigest(ids: readonly string[], prompt: string): string {
  return createHash('sha256').update(`${ids.join('|')}\u0000${prompt}`, 'utf8').digest('hex')
}

/**
 * 解析技能栈：归一化 id → 读库 → 跳过不可用 / 异 kind → 合成正文与 digest。
 *
 * 未知 / 禁用 / 清单缺失 / kind 不符只给 warning 并跳过，不阻断其余技能；
 * 全部跳过时按 `required` 决定报错还是按内置口径继续。
 *
 * @param library - 技能库（注入 `get`，便于测试）。
 * @param payload - RPC 载荷（`skillIds` / `skillId`）。
 * @param options - 期望 kind、是否必须有技能、内置口径说明。
 * @returns 合成正文、实际注入的技能、digest 与 warnings。
 * @throws {Error} 载荷非法、超上限或全部跳过且端点要求技能时。
 */
export async function resolveSkillStack(
  library: SkillStackLibrary,
  payload: unknown,
  options: ResolveSkillStackOptions = {},
): Promise<SkillStackResolution> {
  const ids = requestedSkillIds(payload)
  const warnings: string[] = []
  const skills: SkillRecord[] = []
  const kinds = options.kind === undefined ? undefined
    : Array.isArray(options.kind) ? options.kind : [options.kind]
  for (const id of ids) {
    let skill: SkillRecord
    try {
      skill = await library.get(id)
    } catch (error) {
      warnings.push(`技能「${id}」不可用：${error instanceof Error ? error.message : String(error)}，已跳过；本次按其余技能继续`)
      continue
    }
    if (!skill.enabled) {
      warnings.push(`技能「${skill.name}」已禁用，已跳过；本次按其余技能继续`)
      continue
    }
    if (kinds !== undefined && !kinds.includes(skill.kind)) {
      warnings.push(`技能「${skill.name}」属于 ${skill.kind} 库，不能用于本次 ${kinds.join('/')} 任务，已跳过；本次按其余技能继续`)
      continue
    }
    skills.push(skill)
  }
  if (skills.length === 0) {
    if (ids.length > 0 && options.required === true) {
      throw new Error(options.fallbackLabel ?? '没有可用技能，无法继续')
    }
    return { skills: [], warnings }
  }
  const prompt = composeSkillPrompts(skills)
  return {
    prompt,
    skills,
    digest: skillStackDigest(skills.map(skill => skill.id), prompt),
    warnings,
  }
}
