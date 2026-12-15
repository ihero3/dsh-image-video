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

/**
 * 按「第 N 集」标记把剧本切成若干集。
 *
 * @returns 至少两集时返回切片数组；没有标记或只有一集标记时返回 undefined（交由模型划分）。
 *   一集标记也返回 undefined 是因为那种文本更接近"单集剧本 + 说明行"，走模型路径更稳。
 */
export function sliceScriptByEpisodes(script: string): readonly EpisodeSlice[] | undefined {
  const lines = script.split(/\r?\n/u)
  const heads: Array<{ no: number, title: string, start: number }> = []
  lines.forEach((line, index) => {
    // 标记行必须在行首（允许 # 标题符），且整行不超过 60 字——正文里的
    // 「这与第 1 集不同」不会命中，因为前面有别的字。
    if (line.length > 60) return
    const match = EPISODE_HEADING.exec(line)
    if (match === null) return
    const no = Number.parseInt(match[1] ?? '', 10)
    if (!Number.isFinite(no) || no < 1) return
    // 去掉「第 N 集对应：」前缀与 Markdown 加粗符号，留下标题文字
    const title = line
      .replace(/^\s*(?:#+\s*)?(?:\*\*)?\s*(?:第\s*)?\d+\s*集\s*(?:对应)?\s*[：: 　\-—]?\s*/u, '')
      .replace(/\*\*$/u, '').replace(/\*\*/gu, '').trim()
    heads.push({ no, title, start: index + 1 })
  })
  if (heads.length < 2) return undefined
  // 集号必须严格递增且不重复，否则视为非标准写法，交模型处理
  for (let i = 1; i < heads.length; i += 1) {
    if (heads[i]!.no <= heads[i - 1]!.no) return undefined
  }
  return heads.map((head, index) => {
    const end = index + 1 < heads.length ? heads[index + 1]!.start - 1 : lines.length
    const text = lines.slice(head.start, end).join('\n').trim()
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
