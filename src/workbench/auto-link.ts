/**
 * P1-4 AutoLink 智能引用（建议态）。
 *
 * 从分镜提示词 / 剧本文本里按「资源名 / 别名 / 分类标签」找出可引用的资源，
 * 返回带匹配依据的建议，由 UI 展示并让用户一键插入引用槽。
 *
 * 口径（文档 P1-4）：第一版**只做建议，不自动静默绑定**。别名与同名冲突要显式标注，
 * 让用户能判断「是不是同一个角色」，避免错误参考图污染后续生成。
 */
import type { SegmentRef } from './episodes.ts'
import type { ResourceKind, ResourceRecord } from './records.ts'

/** 一条引用建议；`kind` 固定 resource（资产建议走现有 RefPicker，不在本模块）。 */
export interface LinkSuggestion {
  readonly kind: 'resource'
  readonly id: string
  readonly name: string
  readonly resourceKind: ResourceKind
  /** 文本里实际命中的词。 */
  readonly term: string
  /** 命中方式：名称 / 别名 / 分类标签。 */
  readonly via: 'name' | 'alias' | 'folder'
  /** 是否已有参考图（没有参考图的建议仍可插入，但 UI 要如实提示）。 */
  readonly hasReference: boolean
  /** 同名/同词命中多个资源：用户必须自己确认，不做自动选择。 */
  readonly ambiguous: boolean
}

/** 别名最短长度：单字名（如「夏」「猴」）误匹配率太高，一律不匹配。 */
const MIN_TERM_LENGTH = 2

/**
 * 名称归一：全角转半角、去首尾空白与常见标点。用于把资源名/别名和文本对齐。
 * 只做保守归一，不做同义词猜测。
 */
function normalizeTerm(value: string): string {
  return value.trim().normalize('NFKC')
    .replace(/^[\s·•・\-—_（）()【】\[\]「」『』：:,，。.；;、/|「」"'"']+/gu, '')
    .replace(/[\s·•・\-—_（）()【】\[\]「」『』：:,，。.；;、/|"'"']+$/gu, '')
    .trim()
}

/** 别名引导词：括号里「又名悟空」「alias 悟空」这类前缀，提取时去掉。 */
const ALIAS_PREFIX = /^(?:又名|又称|别名|又唤|亦称|aka|alias)\s*[=：:]?\s*/ui

/**
 * 把一段文本切成别名候选：先去引导词，再按常见分隔符切分。
 */
function splitAliasText(text: string): string[] {
  return text
    .split(/[、,，/|｜;；]/u)
    .map(part => normalizeTerm(part.replace(ALIAS_PREFIX, '')))
    .filter(part => part.length >= MIN_TERM_LENGTH)
}

/** 一个可匹配词条：值 + 来源（优先级 name > alias > folder）。 */
interface AliasTerm {
  readonly term: string
  readonly via: LinkSuggestion['via']
}

/**
 * 通用别名提取：不硬编码「又名」这一种格式，覆盖多种命名习惯。
 * 来源：资源名主体（去括号）+ 名字里所有括号内容 + note 的「别名=」+ note 引号词 + folder。
 * 每条归一后过滤单字，供最长优先匹配使用。
 */
function aliasTermsOf(resource: ResourceRecord): AliasTerm[] {
  const out: AliasTerm[] = []
  const add = (term: string, via: AliasTerm['via']): void => {
    const normalized = normalizeTerm(term)
    if (normalized.length >= MIN_TERM_LENGTH && !out.some(entry => entry.term === normalized)) {
      out.push({ term: normalized, via })
    }
  }
  const name = resource.name.trim()
  // 名字主体：去掉所有括号后的部分（「孙悟空（又名悟空）」→「孙悟空」）
  add(name.replace(/[（(【\[][^）)】\]]*[）)】\]]/gu, ''), 'name')
  // 名字里所有括号内容（不限「又名」，()（）【】[] 都收），按分隔符切分
  for (const bracket of name.matchAll(/[（(【\[]([^）)】\]]+)[）)】\]]/gu)) {
    for (const part of splitAliasText(bracket[1]!)) add(part, 'alias')
  }
  const note = resource.note ?? ''
  // note 的「别名=xxx」字段
  for (const match of note.matchAll(/别名\s*[=：:]\s*([^\r\n]+)/gu)) {
    for (const part of splitAliasText(match[1]!)) add(part, 'alias')
  }
  // note 里引号「」『』""''包住的词（如「本体『悟空』为猴王」）
  for (const match of note.matchAll(/[「『"'“]([^」』"'”]+)[」』"'”]/gu)) {
    add(match[1]!, 'alias')
  }
  // folder 名
  if (resource.folder !== undefined) add(resource.folder, 'folder')
  return out
}

/** 资源是否挂了参考图（assetPaths 优先，兼容旧的 assetPath）。 */
function hasReference(resource: ResourceRecord): boolean {
  if (resource.assetPaths !== undefined && resource.assetPaths.some(path => path.trim() !== '')) return true
  return resource.assetPath !== undefined && resource.assetPath.trim() !== ''
}

/**
 * 从文本里找资源建议。
 *
 * @param text - 分镜提示词或剧本文本。
 * @param resources - 项目资源列表（只扫资源，不扫素材）。
 * @param used - 该分镜已有的引用；已引用的资源不再建议。
 * @returns 去重后的建议，按资源原顺序；同名同词命中多个时各自标 `ambiguous`。
 */
export function suggestResourceLinks(
  text: string,
  resources: readonly ResourceRecord[],
  used: readonly SegmentRef[] = [],
): LinkSuggestion[] {
  if (text.trim() === '') return []
  const usedIds = new Set(used.filter(ref => ref.kind === 'resource').map(ref => ref.id))
  const found: LinkSuggestion[] = []

  // 文本归一后匹配（全角/标点对齐），每个资源的词条按长度降序——最长匹配优先，
  // 避免短别名在完整名里误命中（「悟空」让位给「孙悟空」，「猴」这类单字已不入表）。
  const normalizedText = text.normalize('NFKC')
  const viaRank: Record<AliasTerm['via'], number> = { name: 0, alias: 1, folder: 2 }
  for (const resource of resources) {
    if (usedIds.has(resource.id)) continue
    // 先按来源优先级（正式名 > 别名 > folder），同级再按长度降序——
    // 正式名优先于更长的别名（「林夏」胜过别名「林夏的朋友」），同级内最长匹配防误命中。
    const terms = aliasTermsOf(resource).sort((left, right) =>
      viaRank[left.via] - viaRank[right.via] || right.term.length - left.term.length)
    let hit: AliasTerm | undefined
    for (const candidate of terms) {
      if (normalizedText.includes(candidate.term)) { hit = candidate; break }
    }
    if (hit === undefined) continue
    found.push({
      kind: 'resource',
      id: resource.id,
      name: resource.name,
      resourceKind: resource.kind,
      term: hit.term,
      via: hit.via,
      hasReference: hasReference(resource),
      ambiguous: false,
    })
  }

  // 同一个命中词指向多个资源：各自标 ambiguous，交用户判断，绝不自动挑一个。
  // 用「命中词」而不是资源名做键——括号别名（如两个资源都叫「悟空」）也必须标歧义。
  const termCounts = new Map<string, number>()
  for (const suggestion of found) {
    termCounts.set(suggestion.term, (termCounts.get(suggestion.term) ?? 0) + 1)
  }
  return found.map(suggestion => ({
    ...suggestion,
    ambiguous: (termCounts.get(suggestion.term) ?? 0) > 1,
  }))
}

/**
 * 段落级显式实体名：生成分镜时模型已经结构化给出的出场角色与地点。
 *
 * 这些名字和富化建出来的资源同名同源（都来自剧本原文），按名称精确匹配比在
 * 提示词文本里找字符串可靠得多。场景/道具/服装往往是描述词（「内景」「刀柄」），
 * 名字不会原样进 imagePrompt，只能靠这条显式通道挂上引用。
 */
export interface SegmentEntityHints {
  /** 本段出场角色名（SegmentRecord.charactersPresent）。 */
  readonly characters?: readonly string[]
  /** 本段地点名（SegmentRecord.sceneHeading.location，单个）。 */
  readonly location?: string
  /** 本段归一到场景清单后的标准地点名列表；一段列举多个场景时逐个挂引用。 */
  readonly locations?: readonly string[]
}

/**
 * 按显式实体名匹配资源 id：角色名/地点名与资源名完全一致，或命中资源备注里的别名。
 * 同名冲突一律跳过（与文本匹配口径一致，不替用户挑）。返回去重后的资源 id。
 */
function matchEntityIds(
  resources: readonly ResourceRecord[],
  names: readonly string[],
  kinds: readonly ResourceKind[],
): string[] {
  const wanted = [...new Set(names.map(name => name.trim()).filter(name => name !== ''))]
  if (wanted.length === 0) return []
  const hits: string[] = []
  for (const name of wanted) {
    if (name.length < MIN_TERM_LENGTH) continue // 单字实体名误匹配率太高，不自动挂
    const matched = resources.filter(resource =>
      kinds.includes(resource.kind) && aliasTermsOf(resource).some(entry => entry.term === name))
    // 一个名字命中多个资源：交给用户手选，这里不自动挑
    if (matched.length === 1) hits.push(matched[0]!.id)
  }
  return [...new Set(hits)]
}

/**
 * 生成剧本 / 分镜时预填引用槽：只取无歧义建议，同名冲突一律跳过留给用户手选。
 *
 * 与 `suggestResourceLinks` 的建议态不同，这里直接产出 `SegmentRef`，用于新建分镜落库。
 * 只预填资源引用（不碰素材），order 从 1 连续编号；`used` 里的引用不重复写入。
 *
 * `hints` 给定时，先用段落显式实体名（出场角色、地点）按名称精确匹配，
 * 再用原来的文本匹配兜底补漏。服装不再按穿着者自动带出——镜头穿哪套由用户在引用选择器里自己挑，
 * 命中角色就挂满该角色全部服装会造成「裸身镜头挂满战甲」的串戏。
 */
export function autoLinkResourceRefs(
  text: string,
  resources: readonly ResourceRecord[],
  used: readonly SegmentRef[] = [],
  hints?: SegmentEntityHints,
): SegmentRef[] {
  const usedIds = new Set(used.filter(ref => ref.kind === 'resource').map(ref => ref.id))
  const ids: string[] = []

  if (hints !== undefined) {
    // 显式角色（整段所有镜头都挂）+ 显式地点
    ids.push(...matchEntityIds(resources, hints.characters ?? [], ['role']))
    const locations = [...(hints.locations ?? []), ...(hints.location === undefined ? [] : [hints.location])]
      .map(name => name.trim()).filter(name => name !== '')
    if (locations.length > 0) {
      ids.push(...matchEntityIds(resources, locations, ['scene']))
    }
  }

  // 文本匹配兜底：钩子/道具/风格等没进显式清单的资源照旧按名字命中
  ids.push(...suggestResourceLinks(text, resources, used)
    .filter(suggestion => !suggestion.ambiguous && !ids.includes(suggestion.id))
    .map(suggestion => suggestion.id))

  const unique = [...new Set(ids)].filter(id => !usedIds.has(id))
  return unique.map((id, index) => ({ kind: 'resource' as const, id, order: used.length + index + 1 }))
}
