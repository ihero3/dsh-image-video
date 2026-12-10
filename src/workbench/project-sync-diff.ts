/**
 * P2-3 L2 冲突时的**只读**字段级差异（决策 P.3）。
 *
 * 红线：这里只算给人看的差异，绝不输出"合并后的结果"，也不标哪边对。
 * 三选一（覆盖云端 / 拉取后重做 / 另存为新项目）仍然是整份覆盖或整份另存，
 * 不提供字段级勾选——那一步就跨进 L3 了。
 *
 * 输入是三份 syncJson 字符串：base 是上次拉取/提交时留在项目目录里的基线，
 * yours 是本地 `toSyncSlice` 的结果，theirs 是 409 带回的 `current.syncJson`。
 * 找不到 base 时 `baseMissing=true`，调用方要提示"无法逐字段比对"，但不能拦住三选一。
 *
 * @module dsh-image-video/workbench/project-sync-diff
 */

export type ProjectSyncDiffState = 'added' | 'removed' | 'changed'

export interface ProjectSyncDiffEntry {
  /** 点路径 + 数组身份，如 `timeline.tracks[0].clips[shot-3].durationMs`。 */
  readonly path: string
  readonly state: ProjectSyncDiffState
  /** 字段缺失时不带这个键；不要把它和 `undefined` 的值混为一谈。 */
  readonly base?: unknown
  readonly yours?: unknown
  readonly theirs?: unknown
}

export interface ProjectSyncDiffResult {
  readonly entries: readonly ProjectSyncDiffEntry[]
  /** 达到 maxEntries 后停止展开：面板必须提示"还有更多差异"。 */
  readonly truncated: boolean
  /** 本机没有基线文件，差异只能当参考，不能声称是完整三方比对。 */
  readonly baseMissing: boolean
}

const MISSING = Symbol('missing')
const ID_KEYS = ['id', 'shotId', 'clipId', 'assetId', 'assetPath', 'uuid'] as const
const DEFAULT_MAX_ENTRIES = 200

function present(value: unknown): boolean {
  return value !== MISSING
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function equal(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b)
}

/** 稳定短哈希：数组里没有 id 的段落用它兜底对齐（重排后仍能认出同一段）。 */
export function stableHash(value: unknown): string {
  const serialized = canonical(value)
  let hash = 0x811c9dc5
  for (let index = 0; index < serialized.length; index += 1) {
    hash ^= serialized.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** 面板展示用的截断文本：2 MB 的正文 never 全量铺开。 */
export function displayDiffValue(value: unknown, maxChars = 160): string {
  if (!present(value)) return '—'
  const rendered = typeof value === 'string' ? value : canonical(value)
  return rendered.length > maxChars ? `${rendered.slice(0, maxChars)}…（共 ${rendered.length} 字）` : rendered
}

function identityOf(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined
  for (const key of ID_KEYS) {
    const candidate = value[key]
    if (typeof candidate === 'string' && candidate !== '') return `${key}=${candidate}`
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return `${key}=${candidate}`
  }
  return undefined
}

interface DiffContext {
  readonly entries: ProjectSyncDiffEntry[]
  readonly limit: number
  truncated: boolean
  readonly baseMissing: boolean
}

function emit(path: string, base: unknown, yours: unknown, theirs: unknown, ctx: DiffContext): void {
  if (ctx.entries.length >= ctx.limit) {
    ctx.truncated = true
    return
  }
  // 值相同就不算差异；但 base 为空时按约定把全部字段列为 added（首次提交）。
  if (!ctx.baseMissing && present(yours) && present(theirs) && equal(yours, theirs)) return
  // 状态以基线为准：基线没有=新增；基线有而远端没了=删除；其余=改动。
  // 不能按"哪一边缺字段"判断——那样远端独有的字段会被错标成删除。
  let state: ProjectSyncDiffState
  if (ctx.baseMissing || !present(base)) state = 'added'
  else if (!present(theirs)) state = 'removed'
  else state = 'changed'
  const entry: { path: string; state: ProjectSyncDiffState } & Record<string, unknown> = { path, state }
  if (present(base)) entry.base = base
  if (present(yours)) entry.yours = yours
  if (present(theirs)) entry.theirs = theirs
  ctx.entries.push(entry as ProjectSyncDiffEntry)
}

function get(container: unknown, key: string): unknown {
  return isRecord(container) ? container[key] ?? MISSING : MISSING
}

function keysOf(containers: readonly unknown[]): readonly string[] {
  const keys = new Set<string>()
  for (const container of containers) {
    if (!isRecord(container)) continue
    for (const key of Object.keys(container)) keys.add(key)
  }
  return [...keys].sort()
}

function identityOfArrayItem(value: unknown): string {
  // 优先稳定 id（shotId/clipId/asset id）；没有 id 时用内容哈希兜底。
  return identityOf(value) ?? `sha:${stableHash(value)}`
}

function arrayKeys(base: unknown, yours: unknown, theirs: unknown): readonly string[] {
  const keys = new Set<string>()
  for (const source of [base, yours, theirs]) {
    if (!Array.isArray(source)) continue
    for (const item of source) keys.add(identityOfArrayItem(item))
  }
  return [...keys]
}

function at(container: unknown, key: string): unknown {
  if (!Array.isArray(container)) return MISSING
  // 每份数组独立按身份取，不能跨数组累计序号：那样同一段在 base/yours/theirs
  // 会被当成三个不同项，重排就全量误报。
  for (const item of container) {
    if (identityOfArrayItem(item) === key) return item
  }
  return MISSING
}

function visit(path: string, base: unknown, yours: unknown, theirs: unknown, ctx: DiffContext): void {
  if (ctx.entries.length >= ctx.limit) {
    ctx.truncated = true
    return
  }
  const values = [base, yours, theirs].filter(present)
  if (values.length > 0 && values.every(isRecord)) {
    for (const key of keysOf(values)) {
      visit(`${path}.${key}`, get(base, key), get(yours, key), get(theirs, key), ctx)
    }
    return
  }
  if (values.length > 0 && values.every(Array.isArray)) {
    for (const key of arrayKeys(base, yours, theirs)) {
      visit(`${path}[${key}]`, at(base, key), at(yours, key), at(theirs, key), ctx)
    }
    return
  }
  emit(path, base, yours, theirs, ctx)
}

function parse(raw: string, label: string): unknown {
  try {
    return JSON.parse(raw) as unknown
  } catch (error) {
    throw new Error(`${label} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * 计算三份 syncJson 的字段级差异。纯函数：不读写文件、不发请求、不改入参。
 */
export function diffProjectSync(input: {
  readonly base?: string | null
  readonly yours: string
  readonly theirs: string
  readonly maxEntries?: number
}): ProjectSyncDiffResult {
  const baseMissing = input.base === undefined || input.base === null || input.base.trim() === ''
  const base = baseMissing ? MISSING : parse(input.base as string, '基线 syncJson')
  const yours = parse(input.yours, '本地 syncJson')
  const theirs = parse(input.theirs, '远端 syncJson')
  if (!isRecord(yours) || !isRecord(theirs)) throw new Error('syncJson 顶层必须是对象')
  if (present(base) && !isRecord(base)) throw new Error('基线 syncJson 顶层必须是对象')
  const ctx: DiffContext = {
    entries: [],
    limit: Number.isInteger(input.maxEntries) && (input.maxEntries as number) > 0
      ? input.maxEntries as number
      : DEFAULT_MAX_ENTRIES,
    truncated: false,
    baseMissing,
  }
  visit('$', base, yours, theirs, ctx)
  return { entries: ctx.entries, truncated: ctx.truncated, baseMissing }
}
