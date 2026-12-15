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

/** 产文本的上游节点：它们的文字会并入下游生成节点的提示词。与 runner 执行口径同源。 */
const PROMPT_TEXT_KINDS = new Set(['creative-input', 'script', 'subtitle'])

/** 合成提示词所需的最小图结构：只取 id/kind/params，避免依赖工作流完整类型而引入共享 chunk。 */
export interface PromptGraphNode {
  readonly id: string
  readonly kind: string
  readonly params: PromptParams
}

export interface PromptGraph {
  readonly nodes: readonly PromptGraphNode[]
  readonly edges: readonly { readonly source: string; readonly target: string }[]
}

/** 送模型的固定字段名（不随界面语言变化，与生成路径的 `GENERATED_FINAL_PROMPT_LABELS` 对齐）。 */
export const STORYBOARD_PROMPT_LABELS = {
  shotSize: '景别',
  lighting: '光照氛围',
  dialogue: '对白/旁白',
  sound: '音效',
  camera: '运镜',
  blocking: '角色站位',
  trajectory: '角色轨迹',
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
  append(STORYBOARD_PROMPT_LABELS.blocking, 'blocking')
  append(STORYBOARD_PROMPT_LABELS.trajectory, 'trajectory')
  append(STORYBOARD_PROMPT_LABELS.frames, 'frames')
  append(STORYBOARD_PROMPT_LABELS.assetRefs, 'assetRefs')
  // 提示词字段本身已经是可直接送模型的文本（同步时会带上「分镜提示词/视频提示词」标签），
  // 再套一层「提示词：」只会让下游拿到重复前缀，所以这里原样追加。
  const prompt = params.prompt
  if (typeof prompt === 'string' && prompt.trim() !== '') lines.push(prompt.trim())
  return lines.join('\n')
}

/**
 * 生成节点的「上游文本」：按入边顺序取直接上游的文字，storyboard 取它自身属性的合成结果，
 * 文本类节点取 text/brief。与 runner 执行时的 `upstreamTexts` 逐字同源。
 */
export function composeUpstreamPrompt(nodeId: string, graph: PromptGraph): string {
  const byId = new Map(graph.nodes.map(node => [node.id, node]))
  const parts: string[] = []
  for (const edge of graph.edges) {
    if (edge.target !== nodeId) continue
    const upstream = byId.get(edge.source)
    if (upstream === undefined) continue
    if (upstream.kind === 'storyboard') {
      const composed = composeStoryboardPrompt(upstream.params)
      if (composed !== '') parts.push(composed)
      continue
    }
    if (!PROMPT_TEXT_KINDS.has(upstream.kind)) continue
    const text = upstream.params.text ?? upstream.params.brief
    if (typeof text === 'string' && text !== '') parts.push(text)
  }
  return parts.join('\n')
}

/**
 * 生成节点真正送模型的完整提示词：上游文本在前，本节点补充词在后；
 * 上游有 storyboard 时逐行去掉与上游重合的副本（整段比较会因字段顺序漏判）。
 *
 * runner 执行与画布检视器预览都调用它——预览即执行，杜绝「看着对、送另一套」。
 */
export function composeGenerationPrompt(nodeId: string, ownParams: PromptParams, graph: PromptGraph): string {
  const upstreamText = composeUpstreamPrompt(nodeId, graph)
  const legacyFinal = typeof ownParams.finalPrompt === 'string' ? ownParams.finalPrompt.trim() : ''
  const own = legacyFinal !== '' ? legacyFinal : (typeof ownParams.prompt === 'string' ? ownParams.prompt : '')
  const byId = new Map(graph.nodes.map(node => [node.id, node]))
  const hasStoryboard = graph.edges.some(edge => edge.target === nodeId && byId.get(edge.source)?.kind === 'storyboard')
  const ownText = hasStoryboard
    ? own.split('\n').filter(line => line.trim() !== '' && !upstreamText.includes(line.trim())).join('\n')
    : own.trim()
  return [upstreamText, ownText].filter(part => part !== '').join('\n')
}
