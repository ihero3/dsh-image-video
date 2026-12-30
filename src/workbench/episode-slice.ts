/**
 * 多集剧本的确定性切片与重点提取。
 *
 * 分集这件事交给代码做，不交给模型：ZenStory 的 multi-episode-intake 做法是本模块
 * 的依据——识别独立的「第 N 集」标题行，按字节位置切片，原稿一个字不改。模型只负责
 * 每一集内部的创作，拿到的也只是这一集的片段，因此不会因为一次输出过大而把后面几集
 * 吞掉。
 *
 * 没有标记的剧本返回 undefined，由调用方交给文本模型按剧情划分（导演技能给约束）。
 *
 * @module dsh-image-video/workbench/episode-slice
 */

/** 一集的原文切片：集号取自标记，正文不含标记行。 */
export interface EpisodeSlice {
  readonly no: number
  /** 原文标记行里的标题（如「猫鼠初交手，三宝被盗」），供失败兜底沿用，避免编号错位。 */
  readonly title: string
  readonly script: string
  /** 该集原文里的引号内容：诗句、对白等，属于必须被认领的重点。 */
  readonly highlights: readonly string[]
}

/**
 * 匹配独立成行的分集标记：第1集 / 第 1 集 / 1 集（漏写"第"也要认）/ 1. **第 1 集：…** / # EP 1。
 * 用户实际写稿时首集常漏"第"字，或用「1. **第 1 集：标题**」这类带列表编号 + 加粗的格式，
 * 故行首允许可选列表编号（「1. 」「1、」「1) 」）与加粗符，且"第"设为可选。
 * 只有行首的标记才算，正文里的"这与第 1 集不同"不会命中（前面有别的字）。
 */
const EPISODE_HEADING = /^\s*(?:#+\s*)?(?:\*\*)?\s*(?:\d+\s*[.、)]\s*)?(?:\*\*)?\s*(?:第\s*)?(\d+)\s*集\s*[：: 　\-—]?[^\n]*$/u

/** 提取一段原文里的引号内容（中文引号、直角引号、英文引号），长度上限防噪声。 */
function extractHighlights(script: string): readonly string[] {
  const found: string[] = []
  const patterns = [/“([^”]{2,60})”/gu, /「([^」]{2,60})」/gu, /"([^"]{2,60})"/gu]
  for (const pattern of patterns) {
    for (const match of script.matchAll(pattern)) {
      const text = (match[1] ?? '').trim()
      if (text !== '' && !found.includes(text)) found.push(text)
    }
  }
  return found
}

/** 一个分集标记行（含行号，0 起）。 */
interface EpisodeHead {
  readonly no: number
  readonly title: string
  /** 标记所在行下标（0 起）；正文从下一行开始。 */
  readonly line: number
}

/**
 * 扫描原文里的分集标记，并剔除混入的说明性伪标记。
 *
 * 借鉴 ZenStory 的 novel_index 与 FlashScript 的"识别不到就兜底"：真实写稿里，
 * 目录 / 卷首语 / 色表这类说明块常含「5 集：灰、绿。」这种行，它不是分集标题，
 * 但会被正则命中、造成集号重复或跳号，把整篇判成切不动。
 *
 * 剔除策略（保守，宁可少切也不错切）：
 * 1. 集号严格递增的序列算一段；一旦重复 / 倒退，从断点分成多段；
 * 2. 只保留**最像真分集的一段**（打分：从 1 起 + 连续相邻 + 段长），
 *    说明块里的伪标记是零星几行、集号跳跃，得分低被丢掉。
 *
 * 注意：分段用"递增"而非"恰好 +1"——作者可能只写关键集（第1集 / 第3集 / 第5集），
 * 那也是合法分集，不能当伪标记丢。跳号与伪标记的区分靠打分，不靠断段。
 */
function collectEpisodeHeads(lines: readonly string[]): { kept: EpisodeHead[]; dropped: number } {
  const found: EpisodeHead[] = []
  lines.forEach((line, index) => {
    // 标记行必须在行首（允许 # 标题符），且整行不超过 60 字——正文里的
    // 「这与第 1 集不同」不会命中，因为前面有别的字。
    if (line.length > 60) return
    const match = EPISODE_HEADING.exec(line)
    if (match === null) return
    const no = Number.parseInt(match[1] ?? '', 10)
    if (!Number.isFinite(no) || no < 1) return
    const title = line
      .replace(/^\s*(?:#+\s*)?(?:\*\*)?\s*(?:\d+\s*[.、)]\s*)?(?:\*\*)?\s*第\s*\d+\s*集\s*(?:对应)?\s*[：: 　\-—]?\s*/u, '')
      .replace(/\*\*$/u, '').replace(/\*\*/gu, '').trim()
    found.push({ no, title, line: index })
  })
  // 按严格递增切成若干段，选"最像真分集"的一段。
  // 打分：从 1 起 + 有连续相邻（步长1）+ 段长。真分集标题多为从 1 起的长递增序列；
  // 说明块里的伪标记零星、集号跳跃，得分低被丢。跳号（1/3/5）仍是合法的一段。
  let best: EpisodeHead[] = []
  let bestScore = -1
  let current: EpisodeHead[] = []
  const scoreOf = (segment: readonly EpisodeHead[]): number => {
    if (segment.length === 0) return -1
    // 相邻步长 1 的对数：连续分集越多，越像真标题
    let adjacent = 0
    for (let i = 1; i < segment.length; i += 1) {
      if (segment[i]!.no === segment[i - 1]!.no + 1) adjacent += 1
    }
    const startsAtOne = segment[0]!.no === 1 ? 1 : 0
    return adjacent * 10 + startsAtOne * 5 + Math.min(segment.length, 3)
  }
  const consider = (segment: EpisodeHead[]): void => {
    if (segment.length === 0) return
    const score = scoreOf(segment)
    // 同分时取更早的一段（不替换），避免后面的说明块挤掉正文里的真分集
    if (score > bestScore) { bestScore = score; best = segment }
  }
  for (const head of found) {
    // 严格递增才接进当前段；重号 / 倒退就断开（跳号 1→3 仍递增，留在同一段）。
    if (current.length === 0 || head.no > current[current.length - 1]!.no) {
      current.push(head)
    } else {
      consider(current)
      current = [head]
    }
  }
  consider(current)
  // 尾巴修剪：若段内有连续相邻（真分集主体），末尾那截"跳号孤点"多半是说明块伪标记
  // （如 1,2,3,5 里的 5），丢掉；若整段都是跳号（1,3,5，作者只写关键集）则全保留。
  let trimAt = best.length
  if (best.length >= 2) {
    let lastAdjacentIndex = -1
    for (let i = 1; i < best.length; i += 1) {
      if (best[i]!.no === best[i - 1]!.no + 1) lastAdjacentIndex = i
    }
    if (lastAdjacentIndex >= 0) trimAt = lastAdjacentIndex + 1
  }
  const kept = best.slice(0, trimAt)
  return { kept, dropped: found.length - kept.length }
}

/** 判定结果：能否按标记切片，以及给人看的说明（重号/跳号/标记不足）。 */
export interface EpisodeMarkerInspection {
  readonly valid: boolean
  readonly count: number
  /** 非致命问题，供 UI/调用方提示；不阻断走 AI 分集。 */
  readonly warning?: string
}

/**
 * 只判定"标记够不够切"，不产出切片。客户端与宿主共用，口径与 sliceScriptByEpisodes 一致。
 *
 * 判定规则（与 ZenStory 的软门禁一致）：清洗掉说明性伪标记后，剩下的连续递增标记
 * 少于 2 个才判无效；且都不算错误——调用方应降级到 AI 分集，而不是把用户挡在报错页。
 * 被剔除的伪标记数通过 warning 如实报出，不静默丢。
 */
export function inspectEpisodeMarkers(script: string): EpisodeMarkerInspection {
  const lines = script.split(/\r?\n/u)
  const { kept, dropped } = collectEpisodeHeads(lines)
  const droppedNote = dropped > 0 ? `，忽略 ${dropped} 处不规整标记` : ''
  if (kept.length < 2) {
    return {
      valid: false,
      count: kept.length,
      ...kept.length === 0 ? {} : { warning: `只识别到 ${kept.length} 个连续分集标记${droppedNote}，已按 AI 分集处理` },
    }
  }
  return {
    valid: true,
    count: kept.length,
    ...dropped === 0 ? {} : { warning: `按 ${kept.length} 个连续分集标记切片${droppedNote}` },
  }
}

/** 客户端分流用的轻量判定：true 表示可以直接按标记切片，false 表示应走 AI 分集。 */
export function hasValidEpisodeMarkers(script: string): boolean {
  return inspectEpisodeMarkers(script).valid
}

/**
 * 按「第 N 集」标记把剧本切成若干集。
 *
 * @returns 至少两集且集号严格递增时返回切片数组；否则返回 undefined（交由模型划分）。
 *   判定复用 {@link inspectEpisodeMarkers}，与客户端分流同一口径，避免"客户端以为有标记、
 *   宿主却切不动"的错位。
 */
/**
 * 剔除剧本末尾的制作注记段（如「附：拍摄与表演提要」「【拍摄提要】」及其后的编号条目）。
 * 这类内容是给制作方看的元说明，不是剧情，误切进分镜会撑长切片并导致模型解析失败。
 * 仅识别独立成行的附注标题，不误伤正文里的「附」字。
 */
export function stripProductionNotes(text: string): string {
  const lines = text.split(/\r?\n/u)
  const noteAt = lines.findIndex(line => /^\s*(?:附[：:]|【?附?录?[：:]?拍摄|拍摄与表演提要|拍摄提要|制作说明[：:]?)/u.test(line)
    && /拍摄|表演|制作|提要|说明/u.test(line))
  return (noteAt === -1 ? lines : lines.slice(0, noteAt)).join('\n').trim()
}

export function sliceScriptByEpisodes(
  script: string,
  /** 可选：收集因正文为空而被跳过的集，供调用方给用户提示（不传则行为不变）。 */
  onSkipped?: (skipped: readonly { readonly no: number, readonly title: string }[]) => void,
): readonly EpisodeSlice[] | undefined {
  const inspection = inspectEpisodeMarkers(script)
  if (!inspection.valid) return undefined
  const lines = script.split(/\r?\n/u)
  const { kept: heads } = collectEpisodeHeads(lines)
  const sliced = heads.map((head, index) => {
    const nextStart = index + 1 < heads.length ? heads[index + 1]!.line : -1
    const end = nextStart < 0 ? lines.length : nextStart
    const text = stripProductionNotes(lines.slice(head.line + 1, end).join('\n'))
    return { no: head.no, title: head.title, script: text, highlights: extractHighlights(text) }
  })
  const skipped = sliced.filter(slice => slice.script === '')
  if (skipped.length > 0) {
    onSkipped?.(skipped.map(slice => ({ no: slice.no, title: slice.title })))
  }
  return sliced.filter(slice => slice.script !== '')
}

const CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'] as const

/** 把正整数转成中文数字（用于「第一集」前缀）；超过常用范围回退阿拉伯数字。 */
function toChineseNumber(value: number): string {
  if (value <= 0 || value > 99 || !Number.isInteger(value)) return String(value)
  if (value < 10) return CN_DIGITS[value] ?? String(value)
  const tens = Math.floor(value / 10)
  const ones = value % 10
  return `${tens === 1 ? '' : CN_DIGITS[tens] ?? ''}十${ones === 0 ? '' : CN_DIGITS[ones] ?? ''}`
}

/**
 * 给集标题加「第一集：」前缀，序号由调用方传入的 0 起集号 +1 得出，保证与实际位置一致。
 * 会先剥掉标题里已有的「第 N 集 / 第N集：」前缀，避免「第二集：第1集」这种重复错位。
 *
 * @param title - 原始标题（模型给的或原文标记行的）。
 * @param episodeNo - 0 起的集号（EpisodeRecord.no）。
 * @returns 带序号前缀的标题。
 */
export function titleWithEpisodeNumber(title: string, episodeNo: number): string {
  const cleaned = title.trim()
    .replace(/^第\s*[零一二三四五六七八九十百\d]+\s*集\s*[：:]?\s*/u, '')
    .trim()
  const prefix = `第${toChineseNumber(episodeNo + 1)}集`
  return cleaned === '' ? prefix : `${prefix}：${cleaned}`
}

/**
 * 判断一条原文重点是否已被认领。允许模型改写措辞，所以不要求逐字相同：
 * 把重点按标点切开，取长度 ≥2 的片段，超过半数出现在产出里就算认领。
 * 这样"五鼠飞腾久，御猫何太骄"改写成口语后仍算保住了重点。
 */
export function isHighlightClaimed(highlight: string, output: string): boolean {
  const parts = highlight.split(/[，。！？、；：\s,!?;:]+/u).filter(part => part.length >= 2)
  if (parts.length === 0) return output.includes(highlight)
  const hit = parts.filter(part => output.includes(part)).length
  return hit >= Math.ceil(parts.length / 2)
}

/**
 * 把重点清单写成提示词片段：要求模型让这些原文要点在镜头里有所交代。
 * 没有重点时返回空串，不打扰原有提示词。
 */
export function highlightsRule(highlights: readonly string[]): string {
  if (highlights.length === 0) return ''
  const listed = highlights.map((text, index) => `${index + 1}. ${text}`).join('\n')
  return [
    '本集原文重点（引号里的诗句 / 对白 / 关键情节）如下，改写时可以让措辞更口语，但每一条都必须在镜头里有所交代，不许整条丢掉：',
    listed,
  ].join('\n')
}

/**
 * 把剧本正文按空行切成段落（去掉空行与首尾空白）。
 * 用于"段落覆盖清单"：原文的每一段都必须在产出里被交代。
 */
export function splitParagraphs(script: string): readonly string[] {
  return script.split(/\n\s*\n/u).map(part => part.trim()).filter(part => part !== '')
}

/**
 * 段落覆盖清单：给模型列出原文每一段的首句，要求逐段落到镜头里。
 * 与 highlightsRule 互补——后者只管引号内容，这里管无引号的叙事段落
 * （如「白玉堂救颜查散」），防止模型改写正文时整段省略。
 */
export function paragraphCoverageRule(script: string): string {
  const paragraphs = splitParagraphs(script)
  if (paragraphs.length === 0) return ''
  const firstSentenceOf = (paragraph: string): string => paragraph.split(/[。！？\n]/u)[0]?.trim() ?? ''
  const listed = paragraphs.map((para, index) => `${index + 1}. ${firstSentenceOf(para)}…`).join('\n')
  return [
    '本集原文共 ' + paragraphs.length + ' 段，每一段都要有镜头覆盖，不许整段省略：',
    listed,
    '分段数量与镜头必须覆盖到剧本结尾，严禁只拆前半就收笔；结尾的诗句、留字、劝降、结局等事件同样要落到镜头里。',
    '正文（script 字段）必须逐字保留原文全文，不得改写、压缩或补写；集 / 段 / 镜只是给它分层。',
  ].join('\n')
}

/**
 * 检查产出正文是否覆盖了原文的每一段：某段的代表句整体缺席就算漏段。
 * @returns 漏掉的段落原文（按出现顺序），全部覆盖时返回空数组。
 */
export function missingParagraphs(originalScript: string, producedScript: string): readonly string[] {
  const produced = producedScript.replace(/\s+/gu, '')
  return splitParagraphs(originalScript).filter(paragraph => {
    const key = paragraph.split(/[。！？]/u)[0]?.replace(/\s+/gu, '') ?? ''
    return key !== '' && !produced.includes(key)
  })
}

/**
 * 抽取剧本引号里的关键句（对白 / 诗句 / 关键情节），去重后返回。
 * 口径与 `host/rpc.ts` 里 `slice.highlights` 一致，供覆盖校验与重试提示词共用。
 */
export function extractScriptHighlights(script: string): readonly string[] {
  return [...new Set(
    [...script.matchAll(/[“「"]([^”」"]{2,60})[”」"]/gu)]
      .map(match => (match[1] ?? '').trim())
      .filter(text => text !== ''),
  )]
}

/**
 * 检查「分段 + 分镜」是否覆盖了原文引号里的关键句（对白 / 诗句 / 关键情节）。
 *
 * 正文由代码用原文覆盖，所以 `missingParagraphs` 对正文永远返回空；
 * 真正决定画面的是 segments[].promptText 与 shots[].imagePrompt / videoPrompt / dialogue。
 * 实测最常见的故障是模型只把剧本前半拆成 3 段就收笔，结尾金句（留诗、字条、劝降等）
 * 整块没有镜头。本函数复用与 `claimHighlights` 一致的「引号金句镜头认领」判据：
 * 某条金句在所有镜头文本里一个片段都没命中，即判为漏镜并返回该金句，供上层重试补镜。
 * 用金句而非模糊语义匹配，实测对 cs 项目前 4 集各精确检出 1 条、第 5 集 0 条，无误报。
 * @returns 镜头未认领的金句（按出现顺序）；全部认领时返回空数组。
 */
export function missingShotCoverage(
  originalScript: string,
  episode: { readonly segments: readonly { readonly promptText?: string, readonly shots?: readonly { readonly imagePrompt?: unknown, readonly videoPrompt?: unknown, readonly dialogue?: unknown }[] }[] },
): readonly string[] {
  const highlights = extractScriptHighlights(originalScript)
  if (highlights.length === 0) return []
  const shotText = episode.segments
    .flatMap(segment => [
      segment.promptText ?? '',
      ...(segment.shots ?? []).flatMap(shot => [
        typeof shot.imagePrompt === 'string' ? shot.imagePrompt : '',
        typeof shot.videoPrompt === 'string' ? shot.videoPrompt : '',
        typeof shot.dialogue === 'string' ? shot.dialogue : '',
      ]),
    ])
    .join('\n')
  return highlights.filter(highlight => {
    const parts = highlight.split(/[，。！？、；：\s,!?;:]+/u).filter(part => part.length >= 2)
    return parts.length > 0 && !parts.some(part => shotText.includes(part))
  })
}

/**
 * 跨题材通用的叙事虚词 / 时间词 / 泛称：这些词在几乎任何剧本里都反复出现，
 * 不能作为「某句是否被覆盖」的判据。不含任何具体人名、地名、身份或道具专名。
 */
/** 判重场景传入的空去噪词集合（keepNames=true 时不过滤任何词）。 */
const EMPTY_STOP_WORDS: ReadonlySet<string> = new Set<string>()

const GENERIC_STOP_WORDS: readonly string[] = [
  '次日', '当夜', '此时', '说罢', '又见', '只见', '却说', '且说', '闻报', '得知',
  '亲自', '随后', '众人', '只身', '此时', '这时', '忽然', '随即', '当下', '于是',
  '一人', '二人', '三人', '几人', '各自', '一面', '一边', '之后', '之前', '后来',
]

/** 高频专名出现次数下限：在剧本里出现 ≥ 该次数的 2-4 字片段视为反复实体（多为角色 / 地点名）。 */
const DYNAMIC_STOP_MIN_COUNT = 3

/**
 * 从当前剧本自动统计高频专名，作为去噪词，替代写死的人名 / 地名表。
 *
 * 剧本千变万化，任何角色名、地名、组织名都不该硬编码。反复出现的专名会让
 * 「人名一命中就算这句被覆盖」而虚高命中率，因此需要剔除；本函数在每次校验时
 * 现场从 `script` 统计出现 ≥ {@link DYNAMIC_STOP_MIN_COUNT} 次的 2-4 字连续汉字片段，
 * 只保留真正的高频项。只对长片段（3-4 字）与 2 字片段分别统计，且只剔除完整片段，
 * 不影响其它剧情实词。
 * @param script - 本集正文。
 * @returns 本次剧本的高频去噪词集合。
 */
function dynamicStopWords(script: string): ReadonlySet<string> {
  const clean = script.replace(/[“”「」‘’"':：,，.。!！?？、；;()（）\s]/gu, '')
  const counts = new Map<string, number>()
  for (let size = 2; size <= 4; size += 1) {
    for (let i = 0; i + size <= clean.length; i += 1) {
      const piece = clean.slice(i, i + size)
      if (!/^[\u4e00-\u9fa5]+$/u.test(piece)) continue
      counts.set(piece, (counts.get(piece) ?? 0) + 1)
    }
  }
  const stops = new Set<string>(GENERIC_STOP_WORDS)
  for (const [piece, count] of counts) {
    if (count >= DYNAMIC_STOP_MIN_COUNT) stops.add(piece)
  }
  return stops
}

/** 按句号切分正文为叙事句，作为「这段剧情是否有镜头」的最小粒度。 */
function splitStoryUnits(script: string): readonly string[] {
  return script
    .split(/(?<=[。！？；])\s*/u)
    .map(part => part.trim())
    .filter(part => part !== '')
}

/**
 * 从一句里抽实词片段，用于命中率统计。
 * @param stopWords - 本次剧本的去噪词（通用虚词 + 现场统计的高频专名）。
 * @param keepNames - 去重判重时保留专名：短句如「林夏撑伞」去掉专名后无实词，
 *   会导致两个分段都命中不到任何句子、去重失效；判重场景需要保留专名。
 */
function storyKeysOf(sentence: string, stopWords: ReadonlySet<string>, keepNames = false): readonly string[] {
  let filtered = sentence.replace(/[“”「」‘’"':：,，.。!！?？、；;()（）\s]/gu, '')
  if (!keepNames) {
    for (const word of stopWords) filtered = filtered.split(word).join('')
  }
  const keys: string[] = []
  for (let size = 2; size <= 4; size += 1) {
    for (let i = 0; i + size <= filtered.length; i += 1) {
      const piece = filtered.slice(i, i + size)
      if (!/[\u4e00-\u9fa5]{2}/u.test(piece)) continue
      keys.push(piece)
    }
  }
  return [...new Set(keys)]
}

/** 镜头文本集合（分段描述 + 每镜画面 / 运动 / 台词）。 */
function shotTextOf(
  episode: { readonly segments: readonly { readonly promptText?: string, readonly shots?: readonly { readonly imagePrompt?: unknown, readonly videoPrompt?: unknown, readonly dialogue?: unknown }[] }[] },
): string {
  return episode.segments
    .flatMap(segment => [
      segment.promptText ?? '',
      ...(segment.shots ?? []).flatMap(shot => [
        typeof shot.imagePrompt === 'string' ? shot.imagePrompt : '',
        typeof shot.videoPrompt === 'string' ? shot.videoPrompt : '',
        typeof shot.dialogue === 'string' ? shot.dialogue : '',
      ]),
    ])
    .join('\n')
}

/** 连续这么多句叙事单元都无镜头，才判为「整段剧情被省略」（单句措辞差异不误报）。 */
const MISSING_STORY_RUN_MIN = 2
/** 一句的实词命中率低于此值，视为「这一句没有对应镜头」。 */
const STORY_UNIT_HIT_THRESHOLD = 0.12
/** 极简短句体（电影分镜式）：放宽命中率、提高连续缺失句数，避免零碎短句误报成漏镜。 */
const TERSE_HIT_THRESHOLD = 0.06
const TERSE_RUN_MIN = 3

/**
 * 判定是否为极简短句体剧本（如「他试着站。」「笑得挺高兴。」这类大量留白短句）。
 * 这类剧本每句实词少、换说法复述多，逐句命中率天然偏低，固定阈值会误报成漏镜。
 * 判据取「平均句长 ≤ 14 字且 ≤8 字短句占比 ≥ 35%」，对常规叙事剧本不生效。
 */
export function isTerseScript(script: string): boolean {
  const units = splitStoryUnits(script).filter(unit => !/^[（(【]/.test(unit))
  if (units.length < 4) return false
  const avg = units.reduce((sum, unit) => sum + unit.length, 0) / units.length
  const shortRatio = units.filter(unit => unit.length <= 8).length / units.length
  return avg <= 14 && shortRatio >= 0.35
}

/**
 * 剧情级覆盖校验：同时抓「引号金句没镜头」与「无引号叙事整段没镜头」。
 *
 * 只查金句会漏掉无引号的连续叙事段（如某段救人、结义、受封整段被省略）；
 * 逐句苛求又会把换说法复述误报成漏段。本函数用「连续 ≥ 2 句实词命中率过低」
 * 才判整段缺失，并合并未认领的金句，返回按正文出现顺序排列的漏镜剧情原文，
 * 供上层定向补镜。去噪词从本次剧本现场统计，不写死任何角色 / 地名。
 * @returns 漏镜剧情原文（金句 + 叙事整段），全部覆盖时返回空数组。
 */
export function missingStoryCoverage(
  originalScript: string,
  episode: { readonly segments: readonly { readonly promptText?: string, readonly shots?: readonly { readonly imagePrompt?: unknown, readonly videoPrompt?: unknown, readonly dialogue?: unknown }[] }[] },
): readonly string[] {
  const shotText = shotTextOf(episode)
  const missing: string[] = []
  // 1) 引号金句：任一片段都没命中即判漏
  for (const highlight of extractScriptHighlights(originalScript)) {
    const parts = highlight.split(/[，。！？、；：\s,!?;:]+/u).filter(part => part.length >= 2)
    if (parts.length > 0 && !parts.some(part => shotText.includes(part))) missing.push(highlight)
  }
  // 2) 无引号叙事：按剧本类型自适应选档，连续 ≥ 阈值句命中率过低判为整段省略
  const terse = isTerseScript(originalScript)
  const hitThreshold = terse ? TERSE_HIT_THRESHOLD : STORY_UNIT_HIT_THRESHOLD
  const runMin = terse ? TERSE_RUN_MIN : MISSING_STORY_RUN_MIN
  const units = splitStoryUnits(originalScript)
  const stops = dynamicStopWords(originalScript)
  const uncovered = (sentence: string): boolean => {
    const keys = storyKeysOf(sentence, stops)
    if (keys.length === 0) return false
    const hit = keys.filter(key => shotText.includes(key)).length
    return hit / keys.length < hitThreshold
  }
  let run: string[] = []
  const flushRun = (): void => {
    if (run.length >= runMin) missing.push(...run)
    run = []
  }
  for (const unit of units) {
    if (uncovered(unit)) run.push(unit)
    else flushRun()
  }
  flushRun()
  // 按正文出现顺序去重
  return [...new Set(missing)].sort((a, b) => originalScript.indexOf(a) - originalScript.indexOf(b))
}

/** 单个分段的可检索文本（分段描述 + 每镜画面 / 运动 / 台词）。 */
function segmentTextOf(
  segment: { readonly promptText?: string, readonly shots?: readonly { readonly imagePrompt?: unknown, readonly videoPrompt?: unknown, readonly dialogue?: unknown }[] },
): string {
  return [
    segment.promptText ?? '',
    ...(segment.shots ?? []).flatMap(shot => [
      typeof shot.imagePrompt === 'string' ? shot.imagePrompt : '',
      typeof shot.videoPrompt === 'string' ? shot.videoPrompt : '',
      typeof shot.dialogue === 'string' ? shot.dialogue : '',
    ]),
  ].join('\n')
}

/** 一个分段命中了正文的哪些叙事句（索引集合，判重场景保留专名）。 */
function coveredUnitIndices(
  units: readonly string[],
  segmentText: string,
): ReadonlySet<number> {
  const hits = new Set<number>()
  for (const [index, unit] of units.entries()) {
    const keys = storyKeysOf(unit, EMPTY_STOP_WORDS, true)
    if (keys.length === 0) continue
    const hit = keys.filter(key => segmentText.includes(key)).length
    if (hit / keys.length >= STORY_UNIT_HIT_THRESHOLD) hits.add(index)
  }
  return hits
}

/**
 * 按「分段覆盖了正文的哪些句子」消除重复分段。
 *
 * 补镜被追加到末尾、或模型自身反复拆同一段剧情时，会出现「同一剧情两套镜头」
 * （如第 2 集段 1-3 与段 4-6 都是巡查→见白影→巷口对峙），并连带顺序错乱、
 * 人物服装自相矛盾。本函数判断每个分段命中的正文句集合，若某段命中的句子
 * 有一半以上已被前面保留的分段覆盖，即判为重复段丢弃；命中不到正文句的纯氛围
 * 镜头一律保留，不误删。返回去重后的分段，顺序不变（靠前的原始分镜优先）。
 */
export function dedupeSegmentsByCoverage<T extends {
  readonly promptText?: string
  readonly shots?: readonly { readonly imagePrompt?: unknown, readonly videoPrompt?: unknown, readonly dialogue?: unknown }[]
}>(segments: readonly T[], script: string, threshold = 0.5): readonly T[] {
  const units = splitStoryUnits(script)
  if (units.length === 0) return segments
  const covered = new Set<number>()
  const kept: T[] = []
  for (const segment of segments) {
    const hits = coveredUnitIndices(units, segmentTextOf(segment))
    if (hits.size > 0) {
      const overlap = [...hits].filter(index => covered.has(index)).length
      // 只有「几乎所有命中句都已被覆盖」才判完全冗余段；含独有剧情的段（哪怕半数是重复）
      // 必须保留，否则会误删结尾关键剧情（如第 2 集的三宝被盗 / 字条）。
      if (overlap / hits.size >= threshold) continue
      for (const index of hits) covered.add(index)
    }
    kept.push(segment)
  }
  return kept
}

/**
 * 从补镜分段里挑出「已有分镜尚未覆盖」的真新增段，避免补镜把已覆盖剧情再添一遍。
 * @param existing - 已有分镜分段。
 * @param patch - 补镜返回的分段。
 * @param script - 本集正文。
 * @param threshold - 命中句子与已覆盖集合的重合达到该比例即视为重复段。
 *   默认 0.85：补镜段常把整集剧情复述一遍以衔接上下文，阈值过低会误杀含大量新剧情的补镜段；
 *   只有「几乎全部命中句都已被覆盖」才判为完全重复段丢弃。
 */
export function freshPatchSegments<T extends {
  readonly promptText?: string
  readonly shots?: readonly { readonly imagePrompt?: unknown, readonly videoPrompt?: unknown, readonly dialogue?: unknown }[]
}>(existing: readonly T[], patch: readonly T[], script: string, threshold = 0.85): readonly T[] {
  const units = splitStoryUnits(script)
  if (units.length === 0) return patch
  const covered = new Set<number>()
  for (const segment of existing) {
    for (const index of coveredUnitIndices(units, segmentTextOf(segment))) covered.add(index)
  }
  return patch.filter(segment => {
    const hits = coveredUnitIndices(units, segmentTextOf(segment))
    if (hits.size === 0) return true
    const overlap = [...hits].filter(index => covered.has(index)).length
    if (overlap / hits.size >= threshold) return false
    for (const index of hits) covered.add(index)
    return true
  })
}
