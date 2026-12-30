/**
 * 逐秒关键帧提示词：模板、解析、确定性回落与手改合并。
 *
 * 这一层是提示词层，不碰 UI、不碰 RPC：宿主负责调模型，界面只消费结果。
 * 只生成提示词，不生成图片——每秒一次生图是真实计费，必须由用户另行决定。
 */
import { MAX_FRAME_PROMPT_LENGTH } from './episodes.ts'
import type { ShotBeat, ShotFrame } from './episodes.ts'
import { isAppearanceOnlyFragment } from './role-appearance.ts'

/** 截断原因文案：逐秒帧超限时必须如实告诉用户，而不是悄悄改短。 */
const FRAME_CLIPPED_WARNING = `逐秒帧画面描述超过 ${MAX_FRAME_PROMPT_LENGTH} 字，已按上限截断；完整描述仍在分镜提示词 / 视频提示词里。`

/**
 * 把一帧提示词收敛到落库上限。
 *
 * 规则拆分会把整段画面描述按句分到各秒，长句本身就可能超 800；模型输出同样不受控。
 * 超限时保留前 `MAX-1` 字并补省略号，由调用方决定是否把截断写进 warnings。
 * @param text - 原始帧提示词。
 * @returns 截断后的文本与是否发生截断。
 */
function clipFramePrompt(text: string): { text: string; clipped: boolean } {
  if (text.length <= MAX_FRAME_PROMPT_LENGTH) return { text, clipped: false }
  return { text: `${text.slice(0, MAX_FRAME_PROMPT_LENGTH - 1)}…`, clipped: true }
}

export interface FramePromptAssets {
  readonly roles: readonly string[]
  readonly scenes: readonly string[]
  readonly props: readonly string[]
  readonly trajectories: readonly string[]
}

export interface FramePromptInput {
  readonly durationSec: number
  readonly shotSize?: string
  readonly lighting?: string
  readonly camera?: string
  readonly dialogue?: string
  readonly sound?: string
  readonly imagePrompt: string
  readonly videoPrompt?: string
  readonly assets: FramePromptAssets
  /** 分镜规划阶段按秒认领的节拍（含对白/动作与各占秒数），供 AI 逐秒补帧贴合剧情。 */
  readonly beats?: readonly ShotBeat[]
}

export interface FramePromptResult {
  readonly frames: readonly ShotFrame[]
  readonly finalPrompt: string
  readonly source: 'llm' | 'rule'
  readonly warnings: readonly string[]
}

export const FRAME_PROMPT_SYSTEM = [
  '你是分镜关键帧提示词编写器。只输出 JSON，不输出解释或 Markdown。',
  '输入是一个镜头的结构化字段与已引用的全局资产名。要求：',
  '- 严格按 seconds 逐秒输出，每秒一条，second 从 1 连续到 N，不跳号不合并；',
  '- frame_prompt 只写该秒的画面、动作或过渡，不重复整镜元信息；',
  '- 把 dialogue 的对白按说话节奏分配到对应秒，写清该秒谁在说话、说什么或谁在反应；若给了 beats，按每条节拍的 sec 顺序把动作与对白落到对应秒，不违背节拍顺序；',
  '- 把 sound 音效与 camera 运镜落到对应的秒，保持 lighting / camera 方向一致，体现 1s → Ns 的连贯性；',
  '- 每秒都要有真实可见的画面内容，禁止「延续上一秒画面」这类占位或无信息量的重复；',
  '- 只引用 assets 中给出的名字，不得新增角色、场景、道具；',
  '- final_prompt 综合元信息、资产、逐秒动作与连贯性，作为下游视频节点的核心 Prompt；',
  '- negative_prompt 留空字符串：项目尚无统一负面词池，不自行发明。',
].join('\n')

export const FRAME_PROMPT_MAX_TOKENS = 1600

/** 把结构化输入变成模型可读的 user message（JSON，字段固定，便于解析）。 */
export function buildFramePromptUserMessage(input: FramePromptInput): string {
  return JSON.stringify({
    seconds: input.durationSec,
    shot: {
      size: input.shotSize ?? '',
      lighting: input.lighting ?? '',
      camera: input.camera ?? '',
      dialogue: input.dialogue ?? '',
      sound: input.sound ?? '',
      baseImagePrompt: input.imagePrompt,
      baseVideoPrompt: input.videoPrompt ?? '',
      beats: input.beats ?? [],
    },
    assets: input.assets,
    output_schema: {
      frames: [{ second: 1, frame_prompt: 'string' }],
      final_prompt: 'string',
      negative_prompt: '',
    },
  })
}

/** 校验一个镜头的逐秒帧数组与 final_prompt；任何结构不合法都返回 null，由调用方走确定性回落。 */
function parseFrameFields(rawFrames: unknown, rawFinalPrompt: unknown, durationSec: number): FramePromptResult | null {
  if (!Array.isArray(rawFrames) || typeof rawFinalPrompt !== 'string') return null
  if (rawFrames.length !== durationSec) return null
  const frames: ShotFrame[] = []
  let clipped = false
  for (let index = 0; index < rawFrames.length; index += 1) {
    const item = rawFrames[index] as { second?: unknown; frame_prompt?: unknown }
    if (typeof item !== 'object' || item === null) return null
    if (item.second !== index + 1 || typeof item.frame_prompt !== 'string') return null
    const trimmed = item.frame_prompt.trim()
    if (trimmed === '') return null
    const frame = clipFramePrompt(trimmed)
    clipped = clipped || frame.clipped
    frames.push({ second: index + 1, framePrompt: frame.text })
  }
  // 模型偶尔会偷懒把同一句复制到每一秒：此时判输出不可用，交给确定性回落兜底，
  // 避免用户看到「六秒全一样」却来源标成 llm。单秒镜头天然只有一个文本，跳过校验。
  if (durationSec > 1 && new Set(frames.map(frame => frame.framePrompt)).size === 1) return null
  return {
    frames,
    finalPrompt: rawFinalPrompt.trim(),
    source: 'llm',
    warnings: clipped ? [FRAME_CLIPPED_WARNING] : [],
  }
}

/** 解析模型输出；任何结构不合法都返回 null，由调用方走确定性回落。 */
export function parseFramePromptOutput(text: string, durationSec: number): FramePromptResult | null {
  try {
    const raw = JSON.parse(text) as { frames?: unknown; final_prompt?: unknown }
    return parseFrameFields(raw.frames, raw.final_prompt, durationSec)
  } catch {
    return null
  }
}

/** 元标签串：模型误写进画面的「角色名锁定：…」复述，不是画面，逐秒帧必须剔除。 */
const META_TAG_FRAGMENT = /锁定\s*[：:]/u

/**
 * 纯标点 / 引号碎片：按句末标点切开后，引号收尾等会让「」」这类只剩标点的片段独占一秒。
 * 去掉所有非文字 / 数字字符后为空即判为碎片，不是画面。内容无关，不认任何具体字。
 */
function isPunctuationOnlyFragment(part: string): boolean {
  return part.replace(/[^\p{L}\p{N}]/gu, '') === ''
}

/**
 * 从画面提示词里抽出可用于逐秒帧的真实画面句子，供规则拆帧与宿主判断「句数不足」共用同一口径。
 * 只按完整句子切分：逗号/顿号保留在句内，避免把一句拆成语义破碎的碎片；
 * 再剔除「锁定：」元标签串和纯外貌 / 年龄 / 毛色 / 纯标点片段，它们不是逐秒画面。
 */
export function framePromptParts(input: Pick<FramePromptInput, 'imagePrompt' | 'videoPrompt'>): string[] {
  const base = input.imagePrompt.trim() || input.videoPrompt?.trim() || ''
  if (base === '') return []
  return base.split(/[。！？!?；;\n]+/)
    .map(part => part.trim())
    .filter(part => part !== '' && !META_TAG_FRAGMENT.test(part)
      && !isAppearanceOnlyFragment(part) && !isPunctuationOnlyFragment(part))
}

/**
 * 把真实画面片段按秒数分配到最多 N 秒（秒数是镜头时长上限，不是必须填满的条数）：
 * - 片段数 ≥ 秒数：等距分桶合并相邻片段，保证全部片段都被分配且不丢内容、不超镜头秒数；
 * - 片段数 < 秒数：只出真实画面那几条，不造「延续上一秒画面」这类占位帧。
 *   镜头秒数由剧情决定、不随句数缩短，缺失的秒由整镜画面提示词与视频提示词兜底，
 *   句数不足的镜头在生成落库阶段会走 AI 按秒补齐（含对白），失败则如实告警保留真实帧。
 */
function distributeSegments(parts: readonly string[], seconds: number): string[] {
  if (parts.length === 0 || seconds <= 0) return []
  if (parts.length >= seconds) {
    return Array.from({ length: seconds }, (_, index) => {
      const start = Math.floor(index * parts.length / seconds)
      const end = Math.max(start + 1, Math.floor((index + 1) * parts.length / seconds))
      return parts.slice(start, end).join(' ')
    })
  }
  return [...parts]
}

/**
 * 无模型或模型失败时的确定性回落：先剔除元标签与纯外貌 / 年龄碎片，
 * 只输出真实画面句子对应的帧（不填占位、不假装每秒都有新画面），长文本不截断；warnings 如实写清来源。
 */
export function fallbackFramePrompts(input: FramePromptInput, warning: string): FramePromptResult {
  const base = input.imagePrompt.trim() || input.videoPrompt?.trim() || ''
  if (base === '') return { frames: [], finalPrompt: '', source: 'rule', warnings: [warning, '缺少画面提示词，无法生成逐秒帧'] }
  const parts = framePromptParts(input)
  const distributed = distributeSegments(parts, input.durationSec)
  let clipped = false
  const frames: ShotFrame[] = distributed.map((framePrompt, index) => {
    const frame = clipFramePrompt(framePrompt)
    clipped = clipped || frame.clipped
    return { second: index + 1, framePrompt: frame.text }
  })
  // 画面句子少于秒数时不造占位：如实说明只出了几句真实画面，引导走 AI 按秒补齐（含对白）。
  const sparse = parts.length < input.durationSec
    ? `本镜只有 ${parts.length} 句画面描述、共 ${input.durationSec} 秒，逐秒帧先出这 ${parts.length} 条真实画面，不填占位；可点「生成逐秒提示词」走 AI 按秒补齐（含对白）。`
    : undefined
  return {
    frames,
    finalPrompt: [input.shotSize, input.lighting, input.camera, base,
      ...frames.map(frame => `${frame.second}s ${frame.framePrompt}`)]
      .filter(part => typeof part === 'string' && part.trim() !== '').join('\n'),
    source: 'rule',
    warnings: [
      warning,
      ...sparse === undefined ? [] : [sparse],
      ...clipped ? [FRAME_CLIPPED_WARNING] : [],
    ],
  }
}

/**
 * 合并结果：用户手改过的帧永远优先，自动生成只填空。
 * 时长缩短时丢弃越界秒数；时长变长时保留旧帧并让调用方补新秒。
 */
export function mergeFramePrompts(
  existing: readonly ShotFrame[] | undefined,
  generated: readonly ShotFrame[],
): ShotFrame[] {
  const manual = new Map((existing ?? []).filter(frame => frame.manualEdited === true).map(frame => [frame.second, frame]))
  return generated.map(frame => manual.get(frame.second) ?? frame)
}
