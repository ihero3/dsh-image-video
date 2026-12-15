/**
 * 字幕批量生成（Track A / A14）：把一段台词/文案切成句子，再按字数把时间窗分配成多条字幕片段。
 *
 * 为什么放在域层：切句与时间分配是**业务规则**（中英标点、长度上限、最短显示时长、
 * 不重叠、不越界），客户端与 Agent 必须用同一套，否则两边生成的字幕节奏会不一样。
 */
import { splitDialogue } from './dub-lines.ts'
import type { SubtitleStyle, TimelineClip } from './timeline.ts'

/** 切句选项。 */
export interface SplitOptions {
  /** 单条字幕最多多少字（默认 28；中文一行约 14–18 字，28 允许两行）。 */
  readonly maxChars?: number
}

/** 分配选项。 */
export interface PlanOptions extends SplitOptions {
  /** 时间窗起点（毫秒）。 */
  readonly startMs: number
  /** 时间窗终点（毫秒，不含）。 */
  readonly endMs: number
  /** 单条字幕最少显示多久（默认 600ms）。 */
  readonly minDurationMs?: number
  /** 统一套用的字幕样式。 */
  readonly style?: SubtitleStyle
  /** 统一标注的说话人（加法字段；缺省不写，旧调用字节不变）。 */
  readonly speaker?: string
  /** id 生成器（测试可注入）。 */
  readonly newId?: () => string
}

const DEFAULT_MAX_CHARS = 28
const DEFAULT_MIN_DURATION = 600
/** 句子切分：先按句末标点/换行切，再把过长的句子按逗号类标点续切。 */
const SENTENCE_END = /[。！？!?；;\n]+/
const CLAUSE_END = /[，,、：:]+/

/**
 * 把文本切成适合做字幕的短句（保留原文顺序，丢弃空段）。
 * @param text - 原始文本（台词、旁白、文案均可）。
 * @param options - 切句选项。
 * @returns 非空短句数组。
 */
export function splitSubtitleSentences(text: string, options: SplitOptions = {}): string[] {
  const maxChars = Math.max(4, Math.round(options.maxChars ?? DEFAULT_MAX_CHARS))
  const sentences: string[] = []
  for (const rawSentence of text.split(SENTENCE_END)) {
    const sentence = rawSentence.trim()
    if (sentence === '') continue
    if (sentence.length <= maxChars) {
      sentences.push(sentence)
      continue
    }
    // 长句再按逗号切；单段仍过长就硬切（保证每条不超过上限）
    let buffer = ''
    for (const clause of sentence.split(CLAUSE_END)) {
      const piece = clause.trim()
      if (piece === '') continue
      if ((buffer + piece).length <= maxChars) {
        buffer = buffer === '' ? piece : `${buffer}，${piece}`
        continue
      }
      if (buffer !== '') sentences.push(buffer)
      if (piece.length <= maxChars) {
        buffer = piece
      } else {
        for (let index = 0; index < piece.length; index += maxChars) sentences.push(piece.slice(index, index + maxChars))
        buffer = ''
      }
    }
    if (buffer !== '') sentences.push(buffer)
  }
  return sentences
}

/**
 * 把文本排成一组**连续、不重叠、不越界**的字幕片段。
 *
 * 时间分配按字数比例（长句显示更久），并保证每条不短于 `minDurationMs`；
 * 条数太多放不下时**截断文本**（而不是把每条压到看不见）。
 *
 * @param text - 文本。
 * @param options - 时间窗与样式。
 * @returns 字幕片段（`kind` 层面属于字幕轨，调用方负责放进轨道）。
 * @throws {Error} 时间窗非法时。
 */
export function planSubtitleClips(text: string, options: PlanOptions): TimelineClip[] {
  const { startMs, endMs } = options
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new Error(`字幕时间窗非法：startMs=${startMs} endMs=${endMs}（要求 endMs > startMs）`)
  }
  const totalMs = Math.round(endMs - startMs)
  const minDuration = Math.max(100, Math.round(options.minDurationMs ?? DEFAULT_MIN_DURATION))
  const sentences = splitSubtitleSentences(text, options)
  if (sentences.length === 0) return []

  // 放得下几条：总时长 / 最短显示时长
  const fit = Math.max(1, Math.floor(totalMs / minDuration))
  const kept = sentences.slice(0, fit)
  const weights = kept.map(sentence => Math.max(1, sentence.length))
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
  const speaker = (options.speaker ?? '').trim()

  let newIdCounter = 0
    // `R7` 修真 bug：只靠时间戳+计数器时，两个同毫秒的独立批处理会生成**相同 id**
  // （实测报 `duplicate timeline clip id: sub-xxx-0`）→ 加随机段保证唯一。
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
  const newId = options.newId ?? (() => `sub-${stamp}-${newIdCounter++}`)
  const clips: TimelineClip[] = []
  let cursor = Math.round(startMs)
  let remainingMs = totalMs
  let remainingWeight = totalWeight
  kept.forEach((sentence, index) => {
    const isLast = index === kept.length - 1
    // 按剩余权重分配剩余时间，最后一条吃掉全部余量（避免累计误差越界）
    const share = isLast
      ? remainingMs
      : Math.max(minDuration, Math.round(remainingMs * (weights[index]! / remainingWeight)))
    const durationMs = Math.max(1, Math.min(share, remainingMs))
    clips.push({
      id: newId(),
      text: sentence,
      startMs: cursor,
      durationMs,
      ...speaker === '' ? {} : { speaker },
      ...options.style === undefined ? {} : { style: options.style },
    })
    cursor += durationMs
    remainingMs -= durationMs
    remainingWeight -= weights[index]!
  })
  return clips
}

/**
 * 生成确定性的字幕 id 生成器（测试/可复现脚本用）。
 * @param prefix - id 前缀。
 * @returns 每次调用返回 `<prefix>-0`、`<prefix>-1`…
 */
export function makeSubtitleIds(prefix: string): () => string {
  let counter = 0
  return () => `${prefix}-${counter++}`
}

/**
 * 把字幕文本按**显示宽度**折成多行（`A25`）。
 *
 * 规则：尊重原文里的换行；每行不超过 `maxChars`；优先在标点处断行
 * （中文逗号顿号、英文空格），实在没有标点就硬断。
 *
 * @param text - 原始文本（可含换行）。
 * @param maxChars - 每行最多字符数（按等宽 CJK 估算，见 {@link estimateMaxCharsForWidth}）。
 * @returns 折好行的文本（行间用 `\n` 连接）。
 */
export function wrapSubtitleLines(text: string, maxChars: number): string {
  const limit = Math.max(4, Math.round(maxChars))
  const result: string[] = []
  for (const paragraph of text.split(/\r?\n/)) {
    const line = paragraph.trim()
    if (line === '') continue
    if (line.length <= limit) { result.push(line); continue }
    let rest = line
    while (rest.length > limit) {
      // 在 limit 附近找最后一个标点/空格断行
      const window = rest.slice(0, limit + 1)
      const breakAt = Math.max(
        window.lastIndexOf('，'), window.lastIndexOf('。'), window.lastIndexOf('、'),
        window.lastIndexOf('；'), window.lastIndexOf('：'), window.lastIndexOf(' '),
        window.lastIndexOf(','), window.lastIndexOf(' '),
      )
      // 断点后含标点本身，但不能超过本行上限
      const cut = breakAt > Math.floor(limit * 0.4) ? Math.min(breakAt + 1, limit) : limit
      result.push(rest.slice(0, cut).trim())
      rest = rest.slice(cut).trim()
    }
    if (rest !== '') result.push(rest)
  }
  return result.join('\n')
}

/**
 * 按画面宽度与字号估算每行能放多少个 CJK 字符（`A25`）。
 * @param width - 画面宽（像素）。
 * @param fontSize - 字号（像素）。
 * @returns 每行建议字符数（至少 6）。
 */
export function estimateMaxCharsForWidth(width: number, fontSize: number): number {
  // 中文近似等宽；两侧各留 6% 边距，避免贴边
  const usable = Math.max(1, width * 0.88)
  return Math.max(6, Math.floor(usable / (fontSize * 1.05)))
}

/* ------------------------------------------------------ 说话人分色 */

/**
 * 说话人分色调色板（8 色，深色画面上都能读；顺序固定）。
 *
 * 顺序即分配顺序：超出 8 位说话人时按取模复用颜色（不新增配置项、不读模型）。
 */
export const SPEAKER_SUBTITLE_COLORS: readonly string[] = [
  '#8ad7ff', '#ffd166', '#9ef0a8', '#ff9db1',
  '#c8b4ff', '#ffb173', '#7ee8d8', '#f4c9ff',
]

/** 旁白类说话人：不参与分色（保持字幕默认白色），避免和角色抢同一个色号。 */
const NARRATOR_SPEAKERS: readonly string[] = ['旁白', '画外音', '画外', 'narrator', 'narr', 'vo', 'v.o.', 'v/o']

/**
 * 是否是旁白类说话人（大小写不敏感）。
 * @param speaker - 说话人。
 */
export function isNarratorSpeaker(speaker: string): boolean {
  return NARRATOR_SPEAKERS.includes(speaker.trim().toLowerCase())
}

/** 一条「说话人 → 颜色」的分配。 */
export interface SpeakerColorAssignment {
  readonly speaker: string
  readonly color: string
}

/** 一份说话人分色计划（纯数据，宿主/客户端可各自复算）。 */
export interface SpeakerColorPlan {
  readonly assignments: readonly SpeakerColorAssignment[]
  /** 识别为旁白、**没有**分色的说话人。 */
  readonly narrators: readonly string[]
}

/**
 * 取一条字幕的说话人：结构化 `speaker` 字段优先，其次认文本里的「名字：」前缀。
 *
 * 前缀口径复用 {@link splitDialogue}（与逐行配音完全一致），不按首词瞎猜；
 * 取不到就是 `undefined`，这条字幕不参与分色、也不会被改样式。
 * @param clip - 字幕片段（只读）。
 */
export function subtitleSpeakerOf(clip: { readonly speaker?: string; readonly text?: string }): string | undefined {
  const declared = (clip.speaker ?? '').trim()
  if (declared !== '') return declared
  if (typeof clip.text !== 'string') return undefined
  return splitDialogue(clip.text).speaker
}

/**
 * 按**首次出现顺序**给说话人分配颜色（同一个人同色、旁白不分色）。
 *
 * 确定性：同一批字幕、同一顺序 → 同一份计划；不依赖随机数、时间或模型。
 * @param clips - 字幕片段（通常整条字幕轨或整个时间轴的字幕）。
 * @returns 分配表 + 被跳过的旁白。
 */
export function planSpeakerColors(clips: readonly { readonly speaker?: string; readonly text?: string }[]): SpeakerColorPlan {
  const assignments: SpeakerColorAssignment[] = []
  const narrators: string[] = []
  const seen = new Set<string>()
  for (const clip of clips) {
    const speaker = subtitleSpeakerOf(clip)
    if (speaker === undefined || seen.has(speaker)) continue
    seen.add(speaker)
    if (isNarratorSpeaker(speaker)) {
      narrators.push(speaker)
      continue
    }
    assignments.push({
      speaker,
      color: SPEAKER_SUBTITLE_COLORS[assignments.length % SPEAKER_SUBTITLE_COLORS.length]!,
    })
  }
  return { assignments, narrators }
}

/** 分色结果：新片段数组（无改动时原样返回入参）+ 真改动的条数 + 未分色条数。 */
export interface SpeakerColorApplyResult<C> {
  readonly clips: readonly C[]
  readonly changed: number
  /** 说话人缺失或属于旁白、颜色未动的条数。 */
  readonly unlabeled: number
}

/**
 * 把分色计划套到字幕片段上：只改 `style.color`，描边 / 底色 / 字号 / 位置原样保留。
 *
 * 同一个计划可以跨多条字幕轨复用（先在整条时间轴上算一次，再逐轨套），保证同一个人
 * 在不同轨上也是同一个颜色。已经是对应颜色（或没有该颜色的说话人）的片段原样返回。
 * @param clips - 字幕片段（只读，不改入参）。
 * @param plan - {@link planSpeakerColors} 的结果。
 */
export function applySpeakerColors<C extends {
  readonly speaker?: string
  readonly text?: string
  readonly style?: SubtitleStyle
}>(clips: readonly C[], plan: SpeakerColorPlan): SpeakerColorApplyResult<C> {
  const colors = new Map(plan.assignments.map(item => [item.speaker, item.color] as const))
  let changed = 0
  let unlabeled = 0
  const next = clips.map(clip => {
    const speaker = subtitleSpeakerOf(clip)
    const color = speaker === undefined ? undefined : colors.get(speaker)
    if (color === undefined) {
      unlabeled += 1
      return clip
    }
    if (clip.style?.color === color) return clip
    changed += 1
    return { ...clip, style: { ...clip.style, color } }
  })
  return { clips: changed === 0 ? clips : next, changed, unlabeled }
}
