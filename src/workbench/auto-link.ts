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

/** 别名最短长度：单字名（如「夏」）误匹配率太高，一律不匹配。 */
const MIN_TERM_LENGTH = 2

/**
 * 从资源备注里解析别名：`别名=林夏/小林` 或 `别名：林夏、阿夏`。
 * 只认这两个引导词，避免把普通备注里的词当别名。
 */
function aliasesOf(note: string | undefined): string[] {
  if (note === undefined || note === '') return []
  const match = /别名\s*[=：:]\s*([^\r\n]+)/.exec(note)
  if (match === null) return []
  return match[1]!
    .split(/[\/、,，|]/)
    .map(part => part.trim())
    .filter(part => part.length >= MIN_TERM_LENGTH)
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

  for (const resource of resources) {
    if (usedIds.has(resource.id)) continue
    const terms: ReadonlyArray<{ readonly term: string; readonly via: LinkSuggestion['via'] }> = [
      ...resource.name.trim().length >= MIN_TERM_LENGTH
        ? [{ term: resource.name.trim(), via: 'name' as const }]
        : [],
      ...aliasesOf(resource.note).map(term => ({ term, via: 'alias' as const })),
      ...resource.folder !== undefined && resource.folder.trim().length >= MIN_TERM_LENGTH
        ? [{ term: resource.folder.trim(), via: 'folder' as const }]
        : [],
    ]
    // 同一资源只保留一条，按 name → alias → folder 的优先级取第一个命中的
    const hit = terms.find(candidate => text.includes(candidate.term))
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

  // 同名不同资源：各自标 ambiguous，交用户判断，绝不自动挑一个。
  const nameCounts = new Map<string, number>()
  for (const suggestion of found) {
    if (suggestion.via !== 'name') continue
    nameCounts.set(suggestion.name, (nameCounts.get(suggestion.name) ?? 0) + 1)
  }
  return found.map(suggestion => ({
    ...suggestion,
    ambiguous: suggestion.via === 'name' && (nameCounts.get(suggestion.name) ?? 0) > 1,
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
  /** 本段地点名（SegmentRecord.sceneHeading.location）。 */
  readonly location?: string
}

/**
 * 从服装资源备注里读穿着者：`穿着者=白玉堂` 或 `穿着者：白玉堂`。
 * 只认这两个引导词，避免把普通描述里的名字当作穿着者。
 */
function wearerOf(note: string | undefined): string | undefined {
  if (note === undefined || note === '') return undefined
  const match = /穿着者\s*[=：:]\s*([^\r\n,，、；;]+)/.exec(note)
  const name = match?.[1]?.trim() ?? ''
  return name === '' ? undefined : name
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
    const matched = resources.filter(resource =>
      kinds.includes(resource.kind) && (resource.name.trim() === name || aliasesOf(resource.note).includes(name)))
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
 * 再由服装备注的「穿着者」补挂对应服装，最后用原来的文本匹配兜底补漏。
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
    if (hints.location !== undefined && hints.location.trim() !== '') {
      ids.push(...matchEntityIds(resources, [hints.location], ['scene']))
    }
    // 服装按穿着者带出：命中角色的服装自动进引用，不受名字是否出现在提示词里影响
    const characterNames = (hints.characters ?? []).map(name => name.trim()).filter(name => name !== '')
    ids.push(...resources
      .filter(resource => resource.kind === 'costume' && characterNames.includes(wearerOf(resource.note) ?? ''))
      .map(resource => resource.id))
  }

  // 文本匹配兜底：钩子/道具/风格等没进显式清单的资源照旧按名字命中
  ids.push(...suggestResourceLinks(text, resources, used)
    .filter(suggestion => !suggestion.ambiguous && !ids.includes(suggestion.id))
    .map(suggestion => suggestion.id))

  const unique = [...new Set(ids)].filter(id => !usedIds.has(id))
  return unique.map((id, index) => ({ kind: 'resource' as const, id, order: used.length + index + 1 }))
}
