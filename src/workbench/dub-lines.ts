/**
 * 逐行配音（`P0-3`）：**分镜台词 → 配音行**，纯函数、零网络、零花费。
 *
 * 与 `voice.ts`（字幕轨 → 配音计划）的分工：
 * - `voice.ts` 面向**字幕轨**，一行 = 一条字幕片段，用于「已有字幕的成片补旁白」；
 * - 本模块面向**分镜台词**（`ShotRecord.dialogue`），一行 = 一个镜头的台词，
 *   合成产物按 `shotId` 回链到时间轴音频轨，与画面同起点（{@link planDubAudioTrack}）。
 *
 * 台词是自由文本，因此这里做两件确定性的清洗（都不猜内容）：
 * 1. 剥掉包裹的引号/书名号，以及「旁白：」「林夏：」这类**显式**说话人前缀；
 * 2. 说话人优先用结构化字段 `ShotRecord.speaker`（对白结构化，P1）；没有字段时才从前缀拆，
 *    拆不出就不给 `speaker`（不按「第一个词」瞎猜，避免把台词当人名）。
 *
 * @module dsh-image-video/workbench/dub-lines
 */
import type { ShotRecord } from './episodes.ts'
import { estimateSpeechMs } from './voice.ts'

/** 一行待配音的台词（对应一个镜头）。 */
export interface DubLine {
  /** 稳定行 id：合成状态、失败标注、重试都按它定位。 */
  readonly id: string
  /** 来源镜头 id（合成产物入轨时写进 `clip.shotId`）。 */
  readonly shotId: string
  /** 镜号（展示用；同号按镜头 id 排序兜底）。 */
  readonly order: number
  /** 说话人（优先用镜头的 `speaker` 字段，其次从「名字：」前缀解析；旁白统一为「旁白」）。 */
  readonly speaker?: string
  /** 真正要念的文本（已剥引号与说话人前缀）。 */
  readonly text: string
  /** 有效字数。 */
  readonly chars: number
  /** 镜头时长（毫秒）：音频片段优先按它排，保证不把画面顶歪。 */
  readonly slotMs: number
  /** 估算朗读时长（毫秒）。 */
  readonly estimatedMs: number
  /** 估算与镜头时长明显不匹配时的提醒（不做成错误，只提示）。 */
  readonly warning?: string
}

/** 一份逐行配音计划。 */
export interface DubLinePlan {
  readonly lines: readonly DubLine[]
  /** 没有台词、被跳过的镜头 id（界面如实列出「这几镜没有台词」）。 */
  readonly silentShots: readonly string[]
  readonly totalChars: number
  readonly estimatedMs: number
}

/** 说话人前缀与旁白的识别口径：长度与字符集都收紧，避免把台词首词当人名。 */
const MAX_SPEAKER_CHARS = 12
/** 「林夏：」「旁白:」「A:」——只认冒号，不认空格与破折号（那更可能是台词本身）。 */
const SPEAKER_PREFIX = /^([^\s:：，。,.]{1,12})\s*[:：]\s*/u
/** 包裹的引号（中英文成对）。 */
const WRAPPED_QUOTES: readonly (readonly [string, string])[] = [
  ['“', '”'], ['"', '"'], ['「', '」'], ['『', '』'], ['《', '》'], ["'", "'"],
]

/**
 * 剥掉整体包裹的引号；只有**首尾都成对**才剥，避免把台词中间的单引号吃掉。
 * @param text - 原始文本。
 * @returns 去掉外层引号的文本。
 */
function stripWrappedQuotes(text: string): string {
  let value = text.trim()
  let changed = true
  while (changed && value.length >= 2) {
    changed = false
    for (const [open, close] of WRAPPED_QUOTES) {
      if (value.startsWith(open) && value.endsWith(close)) {
        value = value.slice(open.length, value.length - close.length).trim()
        changed = true
      }
    }
  }
  return value
}

/** 有效字数（与 `voice.ts` 的 `countEffectiveChars` 同口径，但那边未导出）。 */
function effectiveChars(text: string): number {
  const stripped = text.replace(/[\s，。！？、；：""''（）《》…—,.!?;:'"()<>[\]-]/gu, '')
  return [...stripped].length
}

/**
 * 从一句台词里拆出说话人与要念的文本。
 *
 * 先剥引号再认前缀，是因为「林夏：“快走”」这种写法引号在内、前缀在外；
 * 反过来「“林夏：快走”」整句被引号包着时，剥引号后同样能认得前缀。
 * @param raw - 镜头里的 `dialogue` 原文。
 * @returns 说话人（可选）与净台词；净台词为空表示这一镜没有可念内容。
 */
export function splitDialogue(raw: string): { readonly speaker?: string, readonly text: string } {
  const unquoted = stripWrappedQuotes(raw)
  const match = SPEAKER_PREFIX.exec(unquoted)
  if (match === null) return { text: unquoted }
  const speaker = match[1]!.trim()
  // 冒号后面的内容本身也可能被引号包着
  const text = stripWrappedQuotes(unquoted.slice(match[0].length))
  if (text === '' || [...speaker].length > MAX_SPEAKER_CHARS) return { text: unquoted }
  return { speaker, text }
}

/** 估算与镜头时长不匹配的阈值：超出 ±25% 才提醒（否则每句都在报警）。 */
const LONG_RATIO = 1.25
const SHORT_RATIO = 0.6

/**
 * 把一集的镜头台词变成逐行配音计划。
 *
 * 只读镜头字段，不改任何镜头；同一镜头多句台词（用换行分隔）仍算**一行**——
 * 分镜表的「对白」是一格里的一句话，拆成多行会让音频轨出现无法归因的碎片。
 * @param shots - 一集的全部镜头（顺序按 `order`，同号按 id 兜底）。
 * @returns 逐行计划 + 无台词镜头清单。
 */
export function planDubLines(shots: readonly ShotRecord[]): DubLinePlan {
  const ordered = [...shots].sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
  const lines: DubLine[] = []
  const silentShots: string[] = []
  for (const shot of ordered) {
    const raw = (shot.dialogue ?? '').replace(/\r\n/gu, '\n').trim()
    const parsed = splitDialogue(raw)
    // 台词仍按同一口径剥引号与前缀；说话人字段给了就优先用它（结构化字段优先于文本猜测）。
    const declared = (shot.speaker ?? '').trim()
    const speaker = declared !== '' ? declared : parsed.speaker
    const chars = effectiveChars(parsed.text)
    if (chars === 0) {
      silentShots.push(shot.id)
      continue
    }
    const slotMs = Math.max(0, Math.round(shot.durationSec * 1000))
    const estimatedMs = estimateSpeechMs(parsed.text)
    const warning = slotMs <= 0 ? undefined
      : estimatedMs > slotMs * LONG_RATIO
        ? 'long'
        : estimatedMs < slotMs * SHORT_RATIO ? 'short' : undefined
    lines.push({
      id: `dub-${shot.id}`,
      shotId: shot.id,
      order: shot.order,
      ...speaker === undefined ? {} : { speaker },
      text: parsed.text,
      chars,
      slotMs,
      estimatedMs,
      ...warning === undefined ? {} : { warning },
    })
  }
  return {
    lines,
    silentShots,
    totalChars: lines.reduce((sum, line) => sum + line.chars, 0),
    estimatedMs: lines.reduce((sum, line) => sum + line.estimatedMs, 0),
  }
}
