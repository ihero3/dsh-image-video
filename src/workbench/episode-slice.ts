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
 * 匹配独立成行的分集标记：第1集 / 第 1 集 / 1 集（漏写"第"也要认）/ EP 1 / # EP 1。
 * 用户实际写稿时首集常漏"第"字（"** 1 集对应：…**"），所以"第"设为可选。
 * 只有行首的标记才算，正文里的"这与第 1 集不同"不会命中（前面有别的字）。
 */
const EPISODE_HEADING = /^\s*(?:#+\s*)?(?:\*\*)?\s*(?:第\s*)?(\d+)\s*集\s*[：: 　\-—]?[^\n]*$/u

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
 * 1. 连续递增的标记序列才算有效分集；一旦出现重复 / 倒退，从断点分成多段；
 * 2. 只保留**最长的一段**（并列取最早）；真分集标题必然是一段长递增序列，
 *    而说明块里的伪标记是零星几行、集号跳跃，会被当成短段丢掉。
 * 这样既兼容"混入说明行"，又不误伤规整的多集剧本。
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
      .replace(/^\s*(?:#+\s*)?(?:\*\*)?\s*(?:第\s*)?\d+\s*集\s*(?:对应)?\s*[：: 　\-—]?\s*/u, '')
      .replace(/\*\*$/u, '').replace(/\*\*/gu, '').trim()
    found.push({ no, title, line: index })
  })
  // 按严格递增切成若干段，选"最像真分集"的一段：
  // 真分集标题必然从 1 起、集号连续（步长 1）；说明块里的伪标记是零星几行、集号跳跃。
  // 打分 = 连续段长度（步长1的子链）为主，段总长为辅；同分取最早。
  let best: EpisodeHead[] = []
  let bestScore = -1
  let current: EpisodeHead[] = []
  const scoreOf = (segment: readonly EpisodeHead[]): number => {
    if (segment.length === 0) return -1
    // 最长连续子链长度（步长恰好 1）
    let run = 1
    let longestRun = 1
    for (let i = 1; i < segment.length; i += 1) {
      if (segment[i]!.no === segment[i - 1]!.no + 1) run += 1
      else run = 1
      longestRun = Math.max(longestRun, run)
    }
    // 从 1 起是强信号；连续子链长度优先，段长兜底
    const startsAtOne = segment[0]!.no === 1 ? 1 : 0
    return longestRun * 10 + startsAtOne * 5 + Math.min(segment.length, 3)
  }
  const consider = (segment: EpisodeHead[]): void => {
    if (segment.length === 0) return
    const score = scoreOf(segment)
    if (score > bestScore) { bestScore = score; best = segment }
  }
  for (const head of found) {
    // 只在"集号恰好 +1"时接进当前段；跳号（3→5）或重号（5→5）都断开。
    // 真分集标题连续，跳号的多半是说明块伪标记，这样能把它单独切成短段丢掉。
    if (current.length === 0 || head.no === current[current.length - 1]!.no + 1) {
      current.push(head)
    } else {
      consider(current)
      current = [head]
    }
  }
  consider(current)
  return { kept: best, dropped: found.length - best.length }
}

/** 判定结果：能否按标记切片，以及给人看的说明（重号/跳号/标记不足）。 */
export interface EpisodeMarkerInspection {
  readonly valid: boolean
  readonly count: number
  /** 非致命问题，供 UI/调用方提示；不阻断走 AI 分集。 */
  readonly warning?: string
  /** 有效标记的起始行下标（0 起），用于剔除前置说明块。 */
  readonly firstMarkLine: number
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
  const firstMarkLine = kept[0]?.line ?? -1
  const droppedNote = dropped > 0 ? `，忽略 ${dropped} 处不规整标记` : ''
  if (kept.length < 2) {
    return {
      valid: false,
      count: kept.length,
      ...kept.length === 0 ? {} : { warning: `只识别到 ${kept.length} 个连续分集标记${droppedNote}，已按 AI 分集处理` },
      firstMarkLine,
    }
  }
  return {
    valid: true,
    count: kept.length,
    ...dropped === 0 ? {} : { warning: `按 ${kept.length} 个连续分集标记切片${droppedNote}` },
    firstMarkLine,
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
export function sliceScriptByEpisodes(script: string): readonly EpisodeSlice[] | undefined {
  const inspection = inspectEpisodeMarkers(script)
  if (!inspection.valid) return undefined
  const lines = script.split(/\r?\n/u)
  const { kept: heads } = collectEpisodeHeads(lines)
  return heads.map((head, index) => {
    const nextStart = index + 1 < heads.length ? heads[index + 1]!.line : -1
    const end = nextStart < 0 ? lines.length : nextStart
    const text = lines.slice(head.line + 1, end).join('\n').trim()
    return { no: head.no, title: head.title, script: text, highlights: extractHighlights(text) }
  }).filter(slice => slice.script !== '')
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
