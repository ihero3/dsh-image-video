/**
 * 分镜节点的最终提示词合成（纯函数）。
 *
 * 分镜节点是「一镜一节点」：提示词、景别、光照、对白、音效、运镜这些属性是它的**输入**，
 * 合成出的最终提示词是它的**结果**——下游图片/视频节点把它当提示词上下文引用。
 * 合成不调模型、不烧 token，随时可重算；字段顺序与 `episodes.ts` 的生成口径保持一致。
 *
 * 放在独立小模块里，宿主 runner 与客户端画布都能引用而不触发包内共享 chunk。
 * @module dsh-image-video/workbench/storyboard-prompt
 */

/** 送模型的固定字段名（不随界面语言变化，与生成路径的 `GENERATED_FINAL_PROMPT_LABELS` 对齐）。 */
export const STORYBOARD_PROMPT_LABELS = {
  shotSize: '景别',
  lighting: '光照氛围',
  dialogue: '对白/旁白',
  sound: '音效',
  camera: '运镜',
  frames: '逐秒关键帧',
  assetRefs: '资产引用',
  prompt: '提示词',
} as const

/** 随机取值安全：只接基础类型，便于直接传 `WorkflowNode.params`。 */
export type PromptParams = Readonly<Record<string, string | number | boolean>>

/**
 * 剧本分镜的两段提示词 → 分镜节点的 `prompt` 输入文本。
 *
 * 标签与 `episodes.ts` 的 `GENERATED_FINAL_PROMPT_LABELS` 对齐，让分镜节点合成出的
 * 最终提示词与剧本里的 `shot.finalPrompt` 保持同一口径（含标签、顺序一致）。
 */
export function storyboardPromptText(imagePrompt: string, videoPrompt: string): string {
  const lines: string[] = []
  const append = (label: string, value: string): void => {
    const text = value.trim()
    if (text !== '') lines.push(`${label}：${text}`)
  }
  append('分镜提示词', imagePrompt)
  append('视频提示词', videoPrompt)
  return lines.join('\n')
}

/**
 * 把分镜节点的输入属性拼成最终提示词。
 * @param params - 分镜节点参数。
 * @returns 合成后的提示词（空字段整行略过，幂等）。
 */
export function composeStoryboardPrompt(params: PromptParams): string {
  const lines: string[] = []
  const append = (label: string, key: string): void => {
    const value = params[key]
    const text = typeof value === 'string' ? value.trim() : ''
    if (text !== '') lines.push(`${label}：${text}`)
  }
  append(STORYBOARD_PROMPT_LABELS.shotSize, 'shotSize')
  append(STORYBOARD_PROMPT_LABELS.lighting, 'lighting')
  append(STORYBOARD_PROMPT_LABELS.dialogue, 'dialogue')
  append(STORYBOARD_PROMPT_LABELS.sound, 'sound')
  append(STORYBOARD_PROMPT_LABELS.camera, 'camera')
  append(STORYBOARD_PROMPT_LABELS.frames, 'frames')
  append(STORYBOARD_PROMPT_LABELS.assetRefs, 'assetRefs')
  // 提示词字段本身已经是可直接送模型的文本（同步时会带上「分镜提示词/视频提示词」标签），
  // 再套一层「提示词：」只会让下游拿到重复前缀，所以这里原样追加。
  const prompt = params.prompt
  if (typeof prompt === 'string' && prompt.trim() !== '') lines.push(prompt.trim())
  return lines.join('\n')
}
