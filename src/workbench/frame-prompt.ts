/**
 * 逐秒关键帧提示词：模板、解析、确定性回落与手改合并。
 *
 * 这一层是提示词层，不碰 UI、不碰 RPC：宿主负责调模型，界面只消费结果。
 * 只生成提示词，不生成图片——每秒一次生图是真实计费，必须由用户另行决定。
 */
import type { ShotFrame } from './episodes.ts'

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
    for (let index = 0; index < raw.frames.length; index += 1) {
      const item = raw.frames[index] as { second?: unknown; frame_prompt?: unknown }
      if (typeof item !== 'object' || item === null) return null
      if (item.second !== index + 1 || typeof item.frame_prompt !== 'string') return null
      const framePrompt = item.frame_prompt.trim()
      if (framePrompt === '') return null
      frames.push({ second: index + 1, framePrompt })
    }
    return { frames, finalPrompt: raw.final_prompt.trim(), source: 'llm', warnings: [] }
  } catch {
    return null
  }
}

/**
 * 无模型或模型失败时的确定性回落：按标点拆基础提示词，不足的秒数沿用基础描述。
 * 不编造资产或动作；warnings 如实写清来源。
 */
export function fallbackFramePrompts(input: FramePromptInput, warning: string): FramePromptResult {
  const base = input.imagePrompt.trim() || input.videoPrompt?.trim() || ''
  if (base === '') return { frames: [], finalPrompt: '', source: 'rule', warnings: [warning, '缺少画面提示词，无法生成逐秒帧'] }
  const parts = base.split(/[。！？；\n]+/).map(part => part.trim()).filter(part => part !== '')
  const frames: ShotFrame[] = Array.from({ length: input.durationSec }, (_, index) => ({
    second: index + 1,
    framePrompt: parts[index] ?? `${base}（第 ${index + 1} 秒沿用基础描述）`,
  }))
  return {
    frames,
    finalPrompt: [input.shotSize, input.lighting, input.camera, base,
      ...frames.map(frame => `${frame.second}s ${frame.framePrompt}`)]
      .filter(part => typeof part === 'string' && part.trim() !== '').join('\n'),
    source: 'rule',
    warnings: [warning],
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
