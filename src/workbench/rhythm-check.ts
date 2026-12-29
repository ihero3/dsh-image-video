/**
 * 节奏体检：纯规则、零模型、零 IO（`P0-2`）。
 *
 * 只查**结构存在性**（时长区间、镜数、平均镜长、开场节拍、钩子 / 爽点字段、集尾收束、
 * 付费卡点），输出可照做的「提示」，不是分数、不是判定，也永远不阻断生成 / 导出。
 * 阈值是代码常量（不随技能变）；将来要可调走工作台设置项，与技能无关。
 *
 * @module dsh-image-video/workbench/rhythm-check
 */
import type { BeatTag, EpisodeRecord, ShotRecord } from './episodes.ts'

/** 一段分镜的节奏标记分布（导演3：结构化标记的可视化数据源）。 */
export interface BeatTagSummary {
  readonly marked: number
  readonly total: number
  readonly counts: Readonly<Record<BeatTag, number>>
  readonly hasHook: boolean
  readonly hasClose: boolean
}

/**
 * 统计一段分镜里各节奏标记的出现次数。
 * 纯计数，不判定好坏；是否提示由界面按 `hasHook` / `hasClose` 决定。
 */
export function beatTagSummary(shots: readonly { readonly beatTag?: BeatTag }[]): BeatTagSummary {
  const counts: Record<BeatTag, number> = { hook: 0, suspense: 0, twist: 0, close: 0 }
  let marked = 0
  for (const shot of shots) {
    if (shot.beatTag === undefined) continue
    counts[shot.beatTag] += 1
    marked += 1
  }
  return {
    marked,
    total: shots.length,
    counts,
    hasHook: counts.hook > 0,
    hasClose: counts.close > 0,
  }
}

/** 阈值单一真源：短剧单集约 1–3 分钟、15–30 镜、单镜 2–5 秒、黄金前 3 秒。 */
export const RHYTHM_LIMITS = {
  episodeSecMin: 60,
  episodeSecMax: 180,
  shotsMin: 15,
  shotsMax: 30,
  shotSecMin: 2,
  shotSecMax: 5,
  openingHookSec: 3,
  maxFindingsPerEpisode: 12,
} as const

/** 提示级别：`warn` = 结构明确缺项；`hint` = 偏离常见区间，供参考。 */
export type RhythmSeverity = 'warn' | 'hint'

/** 一条体检提示。 */
export interface RhythmFinding {
  /** 稳定规则 id（`rhythm-*`），界面与测试以此为准。 */
  readonly ruleId: string
  readonly severity: RhythmSeverity
  readonly message: string
  /** 定位：集 0 起下标 + 可选段 / 镜下标。 */
  readonly episodeIndex: number
  readonly segmentIndex?: number
  readonly shotIndex?: number
}

/** 体检报告；没有分数、没有通过率。 */
export interface RhythmReport {
  readonly findings: readonly RhythmFinding[]
  /** 实际检查的集数（无分段 / 无镜的集不计）。 */
  readonly checkedEpisodes: number
  /** 因字段缺失而跳过的规则说明（如「第 3 集无分集表卡片，跳过钩子 / 爽点项」）。 */
  readonly skipped: readonly string[]
  readonly limits: typeof RHYTHM_LIMITS
}

/** 体检选项：单集模式下不评估「全剧付费卡点」；`locale` 控制提示文案语言（默认中文）。 */
export interface RhythmCheckOptions {
  readonly singleEpisode?: boolean
  readonly locale?: 'zh' | 'en'
}

/** 提示文案双语表：领域层不 import 界面字典，宿主按界面语言透传 `locale`。 */
const RHYTHM_TEXT = {
  zh: {
    episode: (no: number) => `第 ${no} 集`,
    duration: (label: string, sec: number, side: string) =>
      `${label}预估时长 ${sec} 秒，${side}（常见 ${RHYTHM_LIMITS.episodeSecMin}–${RHYTHM_LIMITS.episodeSecMax} 秒）`,
    durationShort: '偏短', durationLong: '偏长',
    shots: (label: string, count: number, side: string, bound: number) =>
      `${label}共 ${count} 镜，${side} ${bound} 镜（短剧一集常见 ${RHYTHM_LIMITS.shotsMin}–${RHYTHM_LIMITS.shotsMax} 镜）`,
    shotsFewer: '少于', shotsMore: '多于',
    average: (label: string, avg: number) =>
      `${label}平均每镜 ${avg} 秒（常见 ${RHYTHM_LIMITS.shotSecMin}–${RHYTHM_LIMITS.shotSecMax} 秒）`,
    uniform: (label: string, sec: number) => `${label}所有镜头等长（${sec} 秒），节奏可能发平`,
    openingHook: (label: string) => `${label}开场前 ${RHYTHM_LIMITS.openingHookSec} 秒没有台词或动作节拍`,
    closing: (label: string) => `${label}最后一镜没有台词或动作节拍，集尾可能落在空画面上`,
    skippedCard: (label: string) => `${label}没有分集表卡片，跳过钩子 / 爽点检查`,
    hookMissing: (label: string) => `${label}分集表未填集尾钩子`,
    payoffMissing: (label: string) => `${label}分集表未填爽点 / 反转`,
    paywallMissing: '全剧未标记付费卡点集',
  },
  en: {
    episode: (no: number) => `Episode ${no}`,
    duration: (label: string, sec: number, side: string) =>
      `${label} estimated length is ${sec}s, ${side} (typical ${RHYTHM_LIMITS.episodeSecMin}–${RHYTHM_LIMITS.episodeSecMax}s)`,
    durationShort: 'too short', durationLong: 'too long',
    shots: (label: string, count: number, side: string, bound: number) =>
      `${label} has ${count} shots, ${side} ${bound} (typical ${RHYTHM_LIMITS.shotsMin}–${RHYTHM_LIMITS.shotsMax} shots per episode)`,
    shotsFewer: 'fewer than', shotsMore: 'more than',
    average: (label: string, avg: number) =>
      `${label} averages ${avg}s per shot (typical ${RHYTHM_LIMITS.shotSecMin}–${RHYTHM_LIMITS.shotSecMax}s)`,
    uniform: (label: string, sec: number) => `${label} uses equal-length shots (${sec}s each); pacing may feel flat`,
    openingHook: (label: string) => `${label} has no dialogue or action beat in the first ${RHYTHM_LIMITS.openingHookSec}s`,
    closing: (label: string) => `${label} has no dialogue or action beat in the last shot; the ending may be an empty frame`,
    skippedCard: (label: string) => `${label} has no episode table card; hook / payoff checks skipped`,
    hookMissing: (label: string) => `${label} has no episode-end hook in the episode table`,
    payoffMissing: (label: string) => `${label} has no payoff / twist in the episode table`,
    paywallMissing: 'No paywall episode marked for this series',
  },
} as const

/** 集内按段顺序展开后的镜（带段 / 镜下标，供界面定位）。 */
interface OrderedShot {
  readonly shot: ShotRecord
  readonly segmentIndex: number
  readonly shotIndex: number
}

/**
 * 按分段顺序收集这一集的镜。
 * 只认有对应分段的 storyboard：没有分段的孤儿分镜交给 `pipeline` diagnostics，不在这里假装是剧情。
 * @param episode - 一集记录。
 * @returns 按段序、镜序排好的镜。
 */
function orderedShots(episode: EpisodeRecord): readonly OrderedShot[] {
  const segments = [...episode.segments].sort((left, right) => left.order - right.order)
  const result: OrderedShot[] = []
  segments.forEach((segment, segmentIndex) => {
    const storyboard = episode.storyboards.find(entry => entry.segmentId === segment.id)
    const shots = [...storyboard?.shots ?? []].sort((left, right) => left.order - right.order)
    shots.forEach((shot, shotIndex) => { result.push({ shot, segmentIndex, shotIndex }) })
  })
  return result
}

/** 镜头是否带节拍：`dialogue` 非空，或（未来兼容）`beats` 的秒数合计达到阈值。 */
function hasBeatWithin(shot: ShotRecord, seconds: number): boolean {
  if ((shot.dialogue ?? '').trim() !== '') return true
  // 落库的 `ShotRecord` 目前没有 `beats`；草案字段可能随展开落进扩展字段，这里按存在即读取。
  const beats = (shot as unknown as { beats?: readonly { sec?: number }[] }).beats
  if (!Array.isArray(beats)) return false
  const total = beats.reduce((sum, beat) => sum + (typeof beat.sec === 'number' ? beat.sec : 0), 0)
  return total >= seconds
}

/** 镜头是否完全没有台词与节拍。 */
function hasNoBeat(shot: ShotRecord): boolean {
  return (shot.dialogue ?? '').trim() === '' && !hasBeatWithin(shot, 1)
}

/** 数值四舍五入到一位小数。 */
function round1(value: number): number {
  return Math.round(value * 10) / 10
}

/** 单集的结构提示（按规则表顺序，调用方负责按集截断）。 */
function episodeFindings(episode: EpisodeRecord, episodeIndex: number, locale: 'zh' | 'en'): {
  readonly findings: readonly RhythmFinding[]
  readonly skipped: readonly string[]
  readonly checked: boolean
} {
  const shots = orderedShots(episode)
  if (shots.length === 0) return { findings: [], skipped: [], checked: false }
  const text = RHYTHM_TEXT[locale]
  // EpisodeRecord.no 从 0 起（FIRST_EPISODE_NO=0），界面集号与编剧包都按 no+1 显示。
  // 这里曾直接用 no，导致第一集的体检提示写成「第 0 集」，与顶部「第 1 集」对不上。
  const label = text.episode(episode.no + 1)
  const findings: RhythmFinding[] = []
  const skipped: string[] = []
  const totalSec = shots.reduce((sum, entry) => sum + entry.shot.durationSec, 0)
  const count = shots.length

  if (totalSec < RHYTHM_LIMITS.episodeSecMin || totalSec > RHYTHM_LIMITS.episodeSecMax) {
    const side = totalSec < RHYTHM_LIMITS.episodeSecMin ? text.durationShort : text.durationLong
    findings.push({
      ruleId: 'rhythm-episode-duration', severity: 'hint', episodeIndex,
      message: text.duration(label, totalSec, side),
    })
  }
  if (count < RHYTHM_LIMITS.shotsMin || count > RHYTHM_LIMITS.shotsMax) {
    const short = count < RHYTHM_LIMITS.shotsMin
    findings.push({
      ruleId: 'rhythm-shot-count', severity: 'hint', episodeIndex,
      message: text.shots(label, count, short ? text.shotsFewer : text.shotsMore,
        short ? RHYTHM_LIMITS.shotsMin : RHYTHM_LIMITS.shotsMax),
    })
  }
  const average = round1(totalSec / count)
  if (average < RHYTHM_LIMITS.shotSecMin || average > RHYTHM_LIMITS.shotSecMax) {
    findings.push({
      ruleId: 'rhythm-avg-shot-length', severity: 'hint', episodeIndex,
      message: text.average(label, average),
    })
  }
  const firstDuration = shots[0]!.shot.durationSec
  if (count >= 3 && shots.every(entry => entry.shot.durationSec === firstDuration)) {
    findings.push({
      ruleId: 'rhythm-uniform-duration', severity: 'hint', episodeIndex,
      message: text.uniform(label, firstDuration),
    })
  }
  const opening = shots[0]!
  if (!hasBeatWithin(opening.shot, RHYTHM_LIMITS.openingHookSec)) {
    findings.push({
      ruleId: 'rhythm-opening-hook', severity: 'warn', episodeIndex,
      segmentIndex: opening.segmentIndex, shotIndex: opening.shotIndex,
      message: text.openingHook(label),
    })
  }
  const closing = shots[shots.length - 1]!
  if (hasNoBeat(closing.shot)) {
    findings.push({
      ruleId: 'rhythm-closing', severity: 'hint', episodeIndex,
      segmentIndex: closing.segmentIndex, shotIndex: closing.shotIndex,
      message: text.closing(label),
    })
  }
  if (episode.card === undefined) {
    // 缺表不等于缺钩子：旧集只有 remark 文本，不能拿它当「没填」。
    skipped.push(text.skippedCard(label))
  } else {
    if ((episode.card.hook ?? '').trim() === '') {
      findings.push({
        ruleId: 'rhythm-hook-missing', severity: 'warn', episodeIndex,
        message: text.hookMissing(label),
      })
    }
    if ((episode.card.payoff ?? '').trim() === '') {
      findings.push({
        ruleId: 'rhythm-payoff-missing', severity: 'hint', episodeIndex,
        message: text.payoffMissing(label),
      })
    }
  }
  return { findings, skipped, checked: true }
}

/**
 * 体检一组集（宿主按 `no` 排序后传入；单集模式传该集一条）。
 *
 * 空集（无分段 / 无镜）不计入 `checkedEpisodes`，也不产出任何 finding。
 * 每集最多 {@link RHYTHM_LIMITS.maxFindingsPerEpisode} 条，按规则表顺序截断。
 * `rhythm-paywall-missing` 只在整项目检查时评估。
 * @param episodes - 要检查的集。
 * @param options - `singleEpisode: true` 时不评估全剧付费卡点；`locale` 选提示语言。
 * @returns 体检报告。
 */
export function checkRhythm(
  episodes: readonly EpisodeRecord[],
  options: RhythmCheckOptions = {},
): RhythmReport {
  const locale = options.locale ?? 'zh'
  const findings: RhythmFinding[] = []
  const skipped: string[] = []
  let checkedEpisodes = 0
  episodes.forEach((episode, episodeIndex) => {
    const result = episodeFindings(episode, episodeIndex, locale)
    if (result.checked) checkedEpisodes += 1
    findings.push(...result.findings.slice(0, RHYTHM_LIMITS.maxFindingsPerEpisode))
    skipped.push(...result.skipped)
  })
  if (options.singleEpisode !== true && episodes.length >= 2
    && !episodes.some(episode => episode.card?.paywall === true)) {
    findings.push({
      ruleId: 'rhythm-paywall-missing', severity: 'hint', episodeIndex: 0,
      message: RHYTHM_TEXT[locale].paywallMissing,
    })
  }
  return { findings, checkedEpisodes, skipped, limits: RHYTHM_LIMITS }
}
