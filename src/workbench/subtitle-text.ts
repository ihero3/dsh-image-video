/**
 * 字幕文本后处理（`P1-6`）：标点、繁简、中英混排与可选断句。
 *
 * 三条硬纪律：
 * 1. **不编造时间码**：默认只改文本；断句是显式开关，且只在一条 cue 的真实时间窗内
 *    按字数比例细分，结果必须带一条 notes 说明「时间码是估算的」。
 * 2. **不篡改原意**：只做字符级规范化（标点/空格/繁简），不增删词、不改写措辞。
 *    繁简映射只覆盖常见字，表外的字原样留下，并在 notes 里如实说明。
 * 3. **原文可回溯**：调用方保留 `rawText` / `rawCues`，界面可对照，改坏了能回到原样。
 */
import type { SrtCue } from './srt.ts'

/** 文本规范化开关。 */
export interface SubtitleTextOptions {
  /** 句末补标点、把句末逗号改成句号。 */
  readonly punctuation?: boolean
  /** 按句末标点把长 cue 拆成多条（时间按字数比例细分，带 notes）。 */
  readonly sentenceSplit?: boolean
  /** 中英文/中数字之间补一个空格（已有空格不动）。 */
  readonly mixedSpacing?: boolean
  /** 繁体转简体（只覆盖常见字表）。 */
  readonly toSimplified?: boolean
}

/** 默认只做安全的文本规范化，断句默认关（动时间码需要用户显式确认）。 */
export const DEFAULT_SUBTITLE_TEXT_OPTIONS: Required<SubtitleTextOptions> = {
  punctuation: true,
  sentenceSplit: false,
  mixedSpacing: true,
  toSimplified: false,
}

/**
 * 常见繁体 → 简体映射（单字）。刻意只收高频字，表外的字保持原样。
 * 用字符串 pairs 分片，避免对象字面量重复键（繁简一字对多字不做，这里只做单字）。
 */
const TRADITIONAL_PAIRS = `
們:们 這:这 個:个 為:为 與:与 從:从 說:说 話:话 時:时 間:间 長:长 門:门 問:问
東:东 車:车 馬:马 鳥:鸟 魚:鱼 書:书 發:发 現:现 會:会 來:来 還:还 進:进 過:过
邊:边 讓:让 對:对 國:国 學:学 產:产 點:点 電:电 視:视 頻:频 圖:图 頭:头 開:开
關:关 後:后 裡:里 萬:万 億:亿 數:数 語:语 詞:词 標:标 題:题 樣:样 種:种 別:别
聽:听 讀:读 寫:写 無:无 線:线 處:处 總:总 體:体 場:场 導:导 員:员 級:级 織:织
續:续 變:变 動:动 態:态 實:实 際:际 認:认 選:选 擇:择 價:价 質:质 達:达 運:运
鏡:镜 燈:灯 聲:声 畫:画 調:调 節:节 規:规 則:则 準:准 備:备 設:设 計:计 劃:划
製:制 業:业 務:务 腦:脑 網:网 絡:络 訊:讯 傳:传 輸:输 績:绩 結:结 複:复 單:单
雙:双 幾:几 歲:岁 親:亲 愛:爱 謝:谢 給:给 帶:带 離:离 係:系 據:据 圓:圆 層:层
漸:渐 顯:显 隱:隐 獨:独 環:环 測:测 試:试 術:术 藝:艺 應:应 當:当 發:发 覺:觉 處:处
`.trim().split(/\s+/u)

const TRADITIONAL_TO_SIMPLIFIED: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(TRADITIONAL_PAIRS.map(pair => {
    const [traditional, simplified] = pair.split(':')
    return [traditional ?? '', simplified ?? '']
  })),
)

/** 中英混排：在中文与 ASCII 字母/数字交界处补一个空格。 */
export function spaceMixedScripts(text: string): string {
  const cjk = '\\u4e00-\\u9fff\\u3400-\\u4dbf'
  // 前后必须是「文字」，中文标点与空白不参与（避免把「中文，English」改成「中文 ， English」）
  return text
    .replace(new RegExp(`([${cjk}])([A-Za-z0-9])`, 'gu'), '$1 $2')
    .replace(new RegExp(`([A-Za-z0-9])([${cjk}])`, 'gu'), '$1 $2')
    .replace(/[ \t]{2,}/gu, ' ')
}

/** 繁转简（常见字表，表外原样）。 */
export function simplifyCommonChinese(text: string): string {
  return [...text].map(char => TRADITIONAL_TO_SIMPLIFIED[char] ?? char).join('')
}

/** 句末标点规范化：逗号改句号、缺标点补句号/问号。 */
export function normalizeSentenceEnding(text: string): string {
  const trimmed = text.trim()
  if (trimmed === '') return trimmed
  const last = trimmed[trimmed.length - 1] ?? ''
  if (/[。！？!?.…]/u.test(last)) return trimmed
  if (/[，,、；;：:]/u.test(last)) return `${trimmed.slice(0, -1)}。`
  // 疑问句用问号：显式问号丢失或 ASR 只回文字时，按常见疑问语气词判断
  if (/(吗|么|呢|吧|呀|哈)[ \t]*$/u.test(trimmed)) return `${trimmed}？`
  const ascii = (trimmed.match(/[A-Za-z0-9]/gu) ?? []).length
  const cjk = (trimmed.match(/[\u4e00-\u9fff]/gu) ?? []).length
  return `${trimmed}${ascii > cjk && cjk === 0 ? '.' : '。'}`
}

/** 单条文本规范化（不动时间码）。不传开关时用默认值（标点+空格，断句关）。 */
export function cleanCueText(text: string, options: SubtitleTextOptions = {}): string {
  const settings = { ...DEFAULT_SUBTITLE_TEXT_OPTIONS, ...options }
  let next = text.replace(/[\t]+/gu, ' ').replace(/[ \t]+$/gu, '').trim()
  if (settings.toSimplified === true) next = simplifyCommonChinese(next)
  if (settings.mixedSpacing === true) next = spaceMixedScripts(next)
  if (settings.punctuation === true) next = normalizeSentenceEnding(next)
  return next
}

/**
 * 按句末标点把一条 cue 拆成多条，并在原时间窗内按字数比例分配时间。
 *
 * 只在文本足够长（≥ 24 字）且确实含多个完整句子时才拆；时间码属**估算**，
 * 调用方必须把 `estimatedTiming` 写进 notes 告知用户。
 */
export function splitCueSentences(cue: SrtCue): SrtCue[] {
  const parts = cue.text.split(/(?<=[。！？!?])/u).map(part => part.trim()).filter(part => part !== '')
  if (parts.length < 2 || cue.text.length < 20) return [cue]
  const totalChars = parts.reduce((sum, part) => sum + part.length, 0)
  const span = Math.max(1, cue.endMs - cue.startMs)
  let cursor = Math.max(0, cue.startMs)
  return parts.map((part, index) => {
    const startMs = cursor
    // 最后一条吃掉余量，避免四舍五入留下 1ms 空档
    const endMs = index === parts.length - 1
      ? Math.max(startMs + 1, cue.endMs)
      : Math.max(startMs + 1, cue.startMs + Math.round(span * (parts.slice(0, index + 1).reduce((sum, item) => sum + item.length, 0) / totalChars)))
    cursor = endMs
    return { index: cue.index, startMs, endMs, text: part }
  })
}

/** 一批 cue 的规范化结果。 */
export interface CleanedSubtitleText {
  readonly cues: readonly SrtCue[]
  readonly text: string
  readonly notes: readonly string[]
  /** 是否动过时间码（断句开启且真的拆了）。 */
  readonly timingEstimated: boolean
  /** 规范化后的条数与原条数。 */
  readonly before: number
  readonly after: number
}

/**
 * 对转写/导入得到的字幕做文本后处理。原文由调用方另行保留，不改 `input`。
 * @param cues - 原始字幕。
 * @param rawText - 服务端回的全文（用于兜底 `text`）。
 * @param options - 规范化开关。
 */
export function cleanSubtitleText(
  cues: readonly SrtCue[],
  rawText: string,
  options: SubtitleTextOptions = {},
): CleanedSubtitleText {
  const settings = { ...DEFAULT_SUBTITLE_TEXT_OPTIONS, ...options }
  const notes: string[] = []
  const cleaned: SrtCue[] = []
  let timingEstimated = false

  for (const cue of cues) {
    const text = cleanCueText(cue.text, settings)
    const base: SrtCue = { ...cue, text }
    if (settings.sentenceSplit === true) {
      const split = splitCueSentences(base)
      if (split.length > 1) {
        timingEstimated = true
        cleaned.push(...split)
        continue
      }
    }
    cleaned.push(base)
  }
  cleaned.forEach((cue, index) => { (cue as { index: number }).index = index + 1 })

  if (timingEstimated) notes.push('长句已按标点拆开，拆分后的时间码按字数在原时间窗内估算，不是服务端原始时间码')
  if (settings.toSimplified === true) notes.push('繁简转换只覆盖常见字，未在字表里的字保持原样')
  if (cleaned.length !== cues.length && !timingEstimated) {
    notes.push(`字幕条数由 ${cues.length} 变为 ${cleaned.length}`)
  }
  const text = settings.toSimplified === true ? simplifyCommonChinese(rawText) : rawText
  return {
    cues: cleaned,
    text,
    notes,
    timingEstimated,
    before: cues.length,
    after: cleaned.length,
  }
}
