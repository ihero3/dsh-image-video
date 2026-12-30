/**
 * 场景外观锚点：让同一地点在任意集、任意镜头里复用同一套环境描述。
 *
 * 与角色外貌锁定同理——角色靠 roleAppearanceByProject 基线 + enforceRoleAppearance
 * 把锁定词确定性写进 imagePrompt；场景则把项目资源库里 scene 资源的 note 提炼成
 * 纯外观锚点，在分镜落库前确定性注入该场景镜头的 imagePrompt，并事前把锚点表
 * 喂给生成提示词让模型第一次就照写。
 *
 * 口径（用户确认，内容无关）：
 * - 只认 note 的结构标记「提到；」与「可拍」剥离元信息，不认任何具体地名或题材；
 * - 归属判定只认地点名 / 括号别名的精确相等，多命中或无命中一律不注入（宁缺毋滥），
 *   避免把粗粒度「水岛外景」套到岛上的石牢、聚义厅里帮倒忙；
 * - 先注入生成提示词（软约束、零病句），事后注入只补模型漏写的，查重避免叠句。
 *
 * @module dsh-image-video/workbench/scene-anchor
 */

/** 一个场景资源的外观锚点索引项。 */
export interface SceneAnchor {
  readonly name: string
  /** 纯外观环境描述（不含「原文…提到」「可拍…」等元信息）。 */
  readonly anchor: string
  /** 归属判定用的条目：资源名主体 + 括号别名。 */
  readonly aliases: readonly string[]
}

/**
 * 元信息前缀：开头一段里带引号引用、以分号收尾（如「原文"…"出现；」「原文"…"提到；」）。
 * 认「引号引用 + 分号」这个结构，不认「提到 / 出现」等具体动词——模型换动词照样剥得掉。
 */
const SCENE_NOTE_PREFIX = /^[^；;]*[“"「『][^”"」』]*[”"」』][^；;]*[；;]\s*/u

/** 拍摄建议引导词（封闭集合，均为「怎么拍」的元指令，不是场景外观）。 */
const SHOT_SUGGESTION_START = /(?:[，,；;]\s*)?(?:可拍|可用|可呈现|可采用|可安排|可用以|可用作|适合拍|适合呈现|适合用|宜用)/u

/** 从场景资源 note 提炼纯外观锚点；认结构不认具体地名或动词。提炼不到返回空串。 */
export function extractSceneAnchor(note: string | undefined): string {
  if (note === undefined || note.trim() === '') return ''
  let text = note.trim()
  // 剥掉开头的「原文"…"引用；」元信息段
  const prefix = SCENE_NOTE_PREFIX.exec(text)
  if (prefix !== null) text = text.slice(prefix[0].length)
  // 剥掉「，可拍 / 可用…」拍摄建议及其后内容
  const shot = SHOT_SUGGESTION_START.exec(text)
  if (shot !== null) text = text.slice(0, shot.index)
  text = text.replace(/^[，,、；;：:\s]+|[，,、；;：:\s。]+$/gu, '').trim()
  // 仍含元指令词或过短则放弃，宁缺毋滥、绝不把拍摄建议带进画面
  if (text.length < 4) return ''
  if (/原文|提到|出现|可拍|可用|别名\s*[=：:]|机位|架机|镜头|画面/u.test(text)) return ''
  return text
}

/** 把地点名 / 资源名拆成「主体 + 括号别名」条目，供精确归属判定。 */
function nameTerms(name: string): readonly string[] {
  const out: string[] = []
  const main = name.replace(/[（(【\[][^）)】\]]*[）)】\]]/gu, '').trim()
  if (main !== '') out.push(main)
  for (const bracket of name.matchAll(/[（(【\[]([^）)】\]]+)[）)】\]]/gu)) {
    for (const part of bracket[1]!.split(/[\/、,，|]/u)) {
      const term = part.trim()
      if (term !== '') out.push(term)
    }
  }
  return out
}

/** 从项目资源列表构造场景锚点索引；只收 kind === 'scene' 且能提炼出纯外观锚点的。 */
export function buildSceneAnchors(
  resources: readonly { readonly kind: string, readonly name: string, readonly note?: string }[],
): readonly SceneAnchor[] {
  const out: SceneAnchor[] = []
  for (const resource of resources) {
    if (resource.kind !== 'scene') continue
    const anchor = extractSceneAnchor(resource.note)
    if (anchor === '') continue
    const aliases = nameTerms(resource.name)
    if (aliases.length === 0) continue
    out.push({ name: resource.name, anchor, aliases })
  }
  return out
}

/**
 * 按地点名归属唯一场景锚点。
 * 只认条目精确相等；命中多个或都命中不到都返回 undefined（歧义交给用户，不硬挑）。
 */
export function matchSceneAnchor(
  location: string | undefined,
  anchors: readonly SceneAnchor[],
): SceneAnchor | undefined {
  const loc = location?.trim() ?? ''
  if (loc === '') return undefined
  const terms = nameTerms(loc)
  if (terms.length === 0) return undefined
  const matched = anchors.filter(anchor => anchor.aliases.some(alias => terms.includes(alias)))
  return matched.length === 1 ? matched[0] : undefined
}

/**
 * 把一处地点描述归一到场景清单里的标准名，返回按原文出现顺序命中的全部标准名。
 *
 * 这是「地点 → 单一真源」的确定性归一，只认清单里真实存在的名字，不认任何具体地名：
 * - 标准名主体与括号别名都作为候选词条（词长≥2，避免单字误命中）；
 * - 精确相等优先，其次按出现位置，长名优先于被它包含的短名；
 * - 一段列举多个场景（如「东京街道、开封府大门、朝堂」）时，清单里有的全部返回、各自单独识别；
 * - 清单里没有的地点不硬造、不猜测，返回空表示未归属，交调用方如实告警。
 */
export function canonicalizeLocation(
  location: string | undefined,
  sceneNames: readonly string[],
): string[] {
  const loc = (location ?? '').trim()
  if (loc === '') return []
  const normalized = loc.normalize('NFKC')
  const candidates = new Map<string, string>() // 词条 -> 标准名
  for (const raw of sceneNames) {
    const canonical = raw.trim()
    if (canonical === '') continue
    for (const term of nameTerms(canonical)) {
      if (term.length < 2) continue
      const prev = candidates.get(term)
      if (prev === undefined || canonical.length > prev.length) candidates.set(term, canonical)
    }
  }
  const hits: Array<{ canonical: string; index: number; exact: boolean; length: number }> = []
  for (const [term, canonical] of candidates) {
    const index = normalized.indexOf(term.normalize('NFKC'))
    if (index < 0) continue
    hits.push({ canonical, index, exact: normalized === term.normalize('NFKC'), length: term.length })
  }
  hits.sort((a, b) => Number(b.exact) - Number(a.exact) || a.index - b.index || b.length - a.length)
  const out: string[] = []
  for (const hit of hits) {
    if (!out.includes(hit.canonical)) out.push(hit.canonical)
  }
  return out
}

/** 按地点描述归属所有命中的场景锚点（多场景段返回多个，顺序同 canonicalizeLocation）。 */
export function matchSceneAnchors(
  location: string | undefined,
  anchors: readonly SceneAnchor[],
): readonly SceneAnchor[] {
  const names = canonicalizeLocation(location, anchors.map(anchor => anchor.name))
  const byName = new Map(anchors.map(anchor => [anchor.name, anchor]))
  return names.map(name => byName.get(name)).filter((anchor): anchor is SceneAnchor => anchor !== undefined)
}

/** 场景清单约束：把已登记的标准场景名喂给规划模型，要求在 scenesPresent 里封闭选择。 */
export function sceneManifestRule(sceneNames: readonly string[]): string {
  const names = [...new Set(sceneNames.map(name => name.trim()).filter(name => name !== ''))]
  if (names.length === 0) return ''
  return [
    `已登记场景清单（scenesPresent 的唯一可选来源）：${names.join('、')}。`,
    '- 每个分段给出 scenesPresent（本场用到的场景标准名数组），名字必须从上面清单里选、一字不差照抄；一段跨多个场景就把命中的都列上，按剧情顺序排列；',
    '- sceneHeading.location 按剧情写具体地点即可（可带房间 / 方位后缀），不用迁就清单名；引用挂接与场景外观锚点以 scenesPresent 为准；',
    '- 清单里没有的地点不要编造 scene 名，scenesPresent 留空交给系统处理。',
  ].join('\n')
}

/** 把锚点补进 imagePrompt 开头；已含锚点整串或特征短语则不重复补，避免叠句。 */
export function injectSceneAnchor(imagePrompt: string, anchor: string): string {
  const clean = anchor.trim()
  const base = imagePrompt.trim()
  if (clean === '' || base === '') return imagePrompt
  const phrases = clean.split(/[，,、；;。]/u).map(part => part.trim()).filter(part => part.length >= 3)
  if (base.includes(clean) || phrases.some(phrase => base.includes(phrase))) return imagePrompt
  return `${clean}，${base}`
}

/**
 * 把场景外观表拼进生成提示词，让模型第一次就照着锚点写（软约束，零病句风险）。
 * 没有可用锚点时返回空串，提示词逐字节不变。
 */
export function sceneAnchorRule(anchors: readonly SceneAnchor[]): string {
  if (anchors.length === 0) return ''
  const lines = anchors.map(anchor => `- ${anchor.name}：${anchor.anchor}`).join('\n')
  return [
    '全剧场景外观表（同一地点在任意集、任意镜头出现时，环境外观描述必须沿用下表、逐字一致，不要每次重新描写；镜头动作与出场人物可随剧情变化）：',
    lines,
  ].join('\n')
}

/**
 * 确定本段用于挂引用 / 注入锚点的场景标准名：scenesPresent 精确命中清单优先，
 * 缺失或全不命中时回落按 location 归一。与 matchSceneAnchorsByScenes 同一口径。
 */
export function resolveSceneNames(
  location: string | undefined,
  scenesPresent: readonly string[] | undefined,
  sceneNames: readonly string[],
): string[] {
  const known = new Set(sceneNames.map(name => name.trim()))
  const exact: string[] = []
  for (const name of scenesPresent ?? []) {
    const trimmed = name.trim()
    if (known.has(trimmed) && !exact.includes(trimmed)) exact.push(trimmed)
  }
  return exact.length > 0 ? exact : canonicalizeLocation(location, sceneNames)
}

/**
 * 按分段的 scenesPresent 精确归属场景锚点；缺失或命中不到清单时回落按 location 归一。
 * scenesPresent 来自规划阶段从清单封闭选择，与资源名同源、精确相等必然命中，不再靠自由文本猜对齐。
 */
export function matchSceneAnchorsByScenes(
  scenesPresent: readonly string[] | undefined,
  location: string | undefined,
  anchors: readonly SceneAnchor[],
): readonly SceneAnchor[] {
  const byName = new Map(anchors.map(anchor => [anchor.name, anchor]))
  const out: SceneAnchor[] = []
  for (const name of scenesPresent ?? []) {
    const anchor = byName.get(name.trim())
    if (anchor !== undefined && !out.includes(anchor)) out.push(anchor)
  }
  if (out.length > 0) return out
  return matchSceneAnchors(location, anchors)
}

/** 对整份草案逐段按场次地点注入场景锚点，返回新草案与未唯一匹配的地点列表。 */
export function enforceSceneAnchors<T extends {
  readonly segments: readonly {
    readonly sceneHeading?: { readonly location?: string }
    readonly scenesPresent?: readonly string[]
    readonly shots: readonly { readonly imagePrompt: string }[]
  }[]
}>(plan: readonly T[], anchors: readonly SceneAnchor[]): {
  readonly plan: readonly T[]
  readonly unmatched: readonly string[]
} {
  if (anchors.length === 0) return { plan, unmatched: [] }
  const unmatched = new Set<string>()
  const out = plan.map(episode => ({
    ...episode,
    segments: episode.segments.map(segment => {
      const location = segment.sceneHeading?.location?.trim() ?? ''
      const matched = matchSceneAnchorsByScenes(segment.scenesPresent, location, anchors)
      if (matched.length === 0) {
        if (location !== '') unmatched.add(location)
        return segment
      }
      return {
        ...segment,
        shots: segment.shots.map(shot => {
          let prompt = shot.imagePrompt
          for (const anchor of matched) prompt = injectSceneAnchor(prompt, anchor.anchor)
          return { ...shot, imagePrompt: prompt }
        }),
      }
    }),
  }))
  return { plan: out, unmatched: [...unmatched] }
}
