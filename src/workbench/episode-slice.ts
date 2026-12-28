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
      .replace(/^\s*(?:#+\s*)?(?:\*\*)?\s*(?:第\s*)?\d+\s*集\s*(?:对应)?\s*[：: 　\-—]?\s*/u, '')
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
    const text = lines.slice(head.line + 1, end).join('\n').trim()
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
 * 漏镜硬补：把模型重试后仍未覆盖的关键句，规则构造成一个兜底分段 + 镜头。
 *
 * 只靠提示词要求模型补镜不可靠（实测第 1、2 集重试后仍漏「留诗」「三宝字条」）。
 * 本函数不依赖模型：直接把漏掉的关键句写进新镜头的 dialogue 与画面描述，作为最后一道
 * 确定性保障，保证剧本结尾关键事件一定落到分镜里，而不是留在正文里没有画面。
 * @returns 追加在末尾的兜底分段（含 1 个镜头）；无漏句时返回 undefined。
 */
export function buildMissingShotPatch(
  missing: readonly string[],
): { readonly promptText: string, readonly shots: readonly { readonly shot: string, readonly imagePrompt: string, readonly videoPrompt: string, readonly dialogue: string, readonly durationSec: number }[] } | undefined {
  if (missing.length === 0) return undefined
  const text = missing.join('；')
  return {
    promptText: text,
    shots: [{
      shot: text,
      imagePrompt: `画面呈现剧本关键情节：${text}`,
      videoPrompt: `镜头交代：${text}`,
      dialogue: text,
      durationSec: 5,
    }],
  }
}
