/**
 * 逐秒关键帧提示词：模板、解析、确定性回落与手改合并。
 *
 * 这一层是提示词层，不碰 UI、不碰 RPC：宿主负责调模型，界面只消费结果。
 * 只生成提示词，不生成图片——每秒一次生图是真实计费，必须由用户另行决定。
 */
import { MAX_FRAME_PROMPT_LENGTH } from './episodes.ts'
import type { ShotFrame } from './episodes.ts'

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
  '- 只引用 assets 中给出的名字，不得新增角色、场景、道具；',
  '- 保持 lighting / camera 的方向一致，体现 1s → Ns 的连贯性；',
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
    },
    assets: input.assets,
    output_schema: {
      frames: [{ second: 1, frame_prompt: 'string' }],
      final_prompt: 'string',
      negative_prompt: '',
    },
  })
}

/** 解析模型输出；任何结构不合法都返回 null，由调用方走确定性回落。 */
export function parseFramePromptOutput(text: string, durationSec: number): FramePromptResult | null {
  try {
    const raw = JSON.parse(text) as {
      frames?: unknown
      final_prompt?: unknown
    }
    if (!Array.isArray(raw.frames) || typeof raw.final_prompt !== 'string') return null
    if (raw.frames.length !== durationSec) return null
    const frames: ShotFrame[] = []
    let clipped = false
    for (let index = 0; index < raw.frames.length; index += 1) {
      const item = raw.frames[index] as { second?: unknown; frame_prompt?: unknown }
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
      finalPrompt: raw.final_prompt.trim(),
      source: 'llm',
      warnings: clipped ? [FRAME_CLIPPED_WARNING] : [],
    }
  } catch {
    return null
  }
}

/**
 * 逐秒推进词：片段与结构化字段都不足时，用时间进程兜底，让每秒文本有别且不编造新动作。
 * 只描述时间推进，不新增角色/场景/道具，符合「不编造」口径。
 */
const SECOND_PHASES: readonly string[] = ['起始', '展开', '推进', '发展', '高潮', '收束']

/** 结构化字段 → 逐秒指令前缀。这些是镜头已有的真实信息，不是编造。 */
function structureCues(input: FramePromptInput): string[] {
  const labels: ReadonlyArray<readonly [string, string | undefined]> = [
    ['景别', input.shotSize], ['光线', input.lighting], ['运镜', input.camera],
    ['对白', input.dialogue], ['音效', input.sound],
  ]
  return labels
    .filter((entry): entry is readonly [string, string] => entry[1] !== undefined && entry[1].trim() !== '')
    .map(([label, value]) => `${label}：${value.trim()}`)
}

/**
 * 把片段按秒数均匀重采样：片段多于秒数时合并相邻片段（不丢内容）；
 * 片段少于秒数时用镜头已有的结构化字段做每秒视角，让主体内容真正不同。
 *
 * - 片段数 > 秒数：等距分桶把全部片段分配到 N 秒，每段至少出现一次；
 * - 片段数 ≤ 秒数：第 1 秒放基础画面；其余秒轮流以一条结构化字段开头，
 *   再接精简后的基础画面；字段用尽才用时间推进词兜底；
 * - 空输入返回空帧并如实告警。
 */
function distributeSegments(parts: readonly string[], seconds: number, cues: readonly string[]): string[] {
  if (parts.length === 0 || seconds <= 0) return []
  if (parts.length >= seconds) {
    // 等距分桶：每个桶覆盖连续若干片段，保证全部片段都被分配且不丢
    return Array.from({ length: seconds }, (_, index) => {
      const start = Math.floor(index * parts.length / seconds)
      const end = Math.max(start + 1, Math.floor((index + 1) * parts.length / seconds))
      return parts.slice(start, end).join(' ')
    })
  }
  // 片段不足：先给第 1 秒基础画面，之后每秒换一条结构化字段视角；
  // 字段用尽才退回时间推进词。这样六秒的主体不再只是同一句加后缀。
  const base = parts.join(' ')
  return Array.from({ length: seconds }, (_, index) => {
    if (index === 0) return `${SECOND_PHASES[0]}｜${base}`
    const cue = cues[(index - 1) % Math.max(1, cues.length)]
    if (cue !== undefined) return `${cue}｜${base}`
    return `${SECOND_PHASES[index] ?? `第 ${index + 1} 秒`}｜${base}`
  })
}

/**
 * 无模型或模型失败时的确定性回落：按句子拆分基础提示词，再按秒数均匀重采样。
 * 短文本不整段复制、长文本不截断；warnings 如实写清来源。
 */
export function fallbackFramePrompts(input: FramePromptInput, warning: string): FramePromptResult {
  const base = input.imagePrompt.trim() || input.videoPrompt?.trim() || ''
  if (base === '') return { frames: [], finalPrompt: '', source: 'rule', warnings: [warning, '缺少画面提示词，无法生成逐秒帧'] }
  // 只按完整句子切分：逗号/顿号保留在句内，避免把一句拆成语义破碎的碎片；
  // 没有句末标点的一整句也能作为单一片段参与重采样。
  const parts = base.split(/[。！？!?；;\n]+/).map(part => part.trim()).filter(part => part !== '')
  const distributed = distributeSegments(parts, input.durationSec, structureCues(input))
  let clipped = false
  const frames: ShotFrame[] = distributed.map((framePrompt, index) => {
    const frame = clipFramePrompt(framePrompt)
    clipped = clipped || frame.clipped
    return { second: index + 1, framePrompt: frame.text }
  })
  // 画面句子明显少于秒数时，规则只能靠结构化视角区分，主体仍是同一段描述；
  // 如实告警，别让用户以为这就是逐秒画面。
  const sparse = parts.length < input.durationSec
    ? '画面描述不足，逐秒帧仅按镜头视角区分、主体相同；想要真正不同的逐秒画面请点「生成逐秒提示词」走 AI。'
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
