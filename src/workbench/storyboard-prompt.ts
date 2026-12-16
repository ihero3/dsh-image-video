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
 *
 * 三类上游都要收全（owner 口径 2026-12-16「所有属性和所有引用节点都要送入 AI」）：
 * - 文本 / 分镜 / 视频节点：分镜与视频节点的**全部结构化属性**按「标签：值」逐行拼上，
 *   不再只取 `prompt` 一个字段（早先直连视频节点时景别/光照/运镜全丢）；
 * - 引用节点（素材 / 资源）：带上可读的文字描述（素材名、资源名与设定），
 *   生成节点据此知道「参考图1 是谁」，图片本身仍由 runner 当首帧/参考帧送模型。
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
    // 视频节点当上游时（首尾帧串链）：它的结构化属性同样是「一镜的设定」，一并带上。
    if (upstream.kind === 'video-generate') {
      const composed = composeStoryboardPrompt(upstream.params)
      if (composed !== '') parts.push(composed)
      continue
    }
    if (upstream.kind === 'asset-reference' || upstream.kind === 'resource-reference') {
      const described = referenceDescription(upstream.params)
      if (described !== '') parts.push(described)
      continue
    }
    if (!PROMPT_TEXT_KINDS.has(upstream.kind)) continue
    const text = upstream.params.text ?? upstream.params.brief
    if (typeof text === 'string' && text !== '') parts.push(text)
  }
  return parts.join('\n')
}

/** 引用节点带给模型的文字：只写已知的名称/描述，不编造文件路径这类内部信息。 */
function referenceDescription(params: PromptParams): string {
  const lines: string[] = []
  const append = (label: string, value: PromptParams[string]): void => {
    const text = typeof value === 'string' ? value.trim() : ''
    if (text !== '') lines.push(`${label}：${text}`)
  }
  append('素材引用', params.assetName)
  append('资源引用', params.resourceName)
  append('资源设定', params.resourceDescription)
  return lines.length === 0 ? '' : lines.join('\n')
}

/**
 * 生成节点真正送模型的完整提示词：上游文本在前，本节点属性在后；
 * 上游有 storyboard 时逐行去掉与上游重合的副本（整段比较会因字段顺序漏判）。
 *
 * 本节点的**全部结构化属性**也要进来（owner 口径 2026-12-16）：视频/生图节点上的
 * 景别、光照、对白、音效、运镜、站位、轨迹是「这一镜的设定」，只送 `prompt` 一个框
 * 等于把它们全丢了——用户在节点里填的东西必须真的到模型面前。
 *
 * runner 执行与画布检视器预览都调用它——预览即执行，杜绝「看着对、送另一套」。
 */
export function composeGenerationPrompt(nodeId: string, ownParams: PromptParams, graph: PromptGraph): string {
  const upstreamText = composeUpstreamPrompt(nodeId, graph)
  const legacyFinal = typeof ownParams.finalPrompt === 'string' ? ownParams.finalPrompt.trim() : ''
  const own = legacyFinal !== '' ? legacyFinal : (typeof ownParams.prompt === 'string' ? ownParams.prompt : '')
  const byId = new Map(graph.nodes.map(node => [node.id, node]))
  const hasStoryboard = graph.edges.some(edge => edge.target === nodeId && byId.get(edge.source)?.kind === 'storyboard')
  // 本节点的结构化属性（不含 prompt 本身，它下面单独处理）：拼成「标签：值」逐行。
  // 上游已有分镜节点时不再拼：那些字段是同步副本，分镜节点的合成结果已经表达了同一镜的设定，
  // 再拼一遍就是「景别：特写」出现两次（旧用例 `workflow-storyboard-node` 钉的就是这条）。
  const fieldText = hasStoryboard ? '' : composeStoryboardPrompt({ ...ownParams, prompt: '', assetRefs: '' })
  const ownText = hasStoryboard
    ? own.split('\n').filter(line => line.trim() !== '' && !upstreamText.includes(line.trim())).join('\n')
    : own.trim()
  return [upstreamText, fieldText, ownText].filter(part => part !== '').join('\n')
}
