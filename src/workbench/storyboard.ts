/**
 * Script → storyboard planning (A-7).
 *
 * Deterministic on purpose: with no LLM adapter injected the plan must still be
 * honest and useful (split the script into shots, attach known characters and
 * derive image/video prompts). When a LLM adapter exists it can replace
 * {@link planStoryboard} later without changing the contract.
 *
 * @module dsh-image-video/workbench/storyboard
 */

import { withGeneratedFinalPrompt } from './episodes.ts'

/** One planned shot. */
export interface StoryboardShot {
  /** 1-based shot number. */
  readonly index: number
  /** Human-readable shot label (first sentence of the chunk, trimmed). */
  readonly shot: string
  /** Character names detected from the project's creative resources. */
  readonly characters: readonly string[]
  /** Scene name detected from the project's creative resources, when any. */
  readonly scene?: string
  /** Image prompt for this shot. */
  readonly imagePrompt: string
  /** Video prompt for this shot. */
  readonly videoPrompt: string
  /** 以下五字段对应 LiblibTV 分镜表；生成时有据可依才写，缺信息就留空。 */
  readonly shotSize?: string
  readonly lighting?: string
  /** 说话人（对白结构化）：模型给了才写；配音行优先用它。 */
  readonly speaker?: string
  readonly dialogue?: string
  readonly sound?: string
  readonly camera?: string
  /** 直接送工作流节点的提示词；生成路径一定会补上。 */
  readonly finalPrompt?: string
}

/** Resource projection needed for planning. */
export interface PlanResource {
  readonly id: string
  readonly kind: string
  readonly name: string
  readonly note?: string
}

/** Split a script into sentence-ish chunks. */
function chunkScript(script: string): string[] {
  return script
    .split(/[\n。！？!?；;]+/u)
    .map(chunk => chunk.trim())
    .filter(chunk => chunk !== '')
}

/**
 * Plan a storyboard from a script.
 * @param input - script text, optional target shot count, and project resources.
 * @returns shots (1-based) plus the resources that were actually referenced.
 */
export function planStoryboard(input: {
  script: string
  shots?: number
  resources?: readonly PlanResource[]
}): { shots: StoryboardShot[]; referencedResourceIds: string[] } {
  const chunks = chunkScript(input.script)
  if (chunks.length === 0) throw new Error('剧本不能为空：至少需要一句话')
  const target = Math.min(60, Math.max(1, Math.round(input.shots ?? chunks.length)))
  // 均匀分组：把 chunks 平均切成 target 段（target 多于句子时按句子数封顶）
  const count = Math.min(target, chunks.length)
  const buckets: string[][] = Array.from({ length: count }, () => [])
  chunks.forEach((chunk, index) => { buckets[Math.floor(index * count / chunks.length)]!.push(chunk) })

  const resources = input.resources ?? []
  const referenced = new Set<string>()
  const shots: StoryboardShot[] = buckets.map((bucket, index) => {
    const text = bucket.join('，')
    const characters: string[] = []
    let scene: string | undefined
    for (const resource of resources) {
      if (!text.includes(resource.name)) continue
      referenced.add(resource.id)
      if (resource.kind === 'role') characters.push(resource.name)
      if (resource.kind === 'scene' && scene === undefined) scene = resource.name
    }
    const subject = characters.length === 0 ? '' : `${characters.join('、')}的`
    const where = scene === undefined ? '' : `，场景：${scene}`
    return withGeneratedFinalPrompt({
      index: index + 1,
      shot: text.slice(0, 40),
      characters,
      ...scene === undefined ? {} : { scene },
      // 规则拆解没有剧情层面的对白/音效信息，那两项不编造；能从固定构图口径推出的写明。
      shotSize: '中景',
      lighting: '光影统一',
      camera: '镜头运动克制，画面连贯',
      imagePrompt: `${subject}${text}${where}；电影感构图，主体清晰，光影统一`,
      // 不写死秒数：每镜时长由 pipeline 侧（默认 6 秒 / 逐镜覆盖）决定，写死会与实际生成时长对不上
      videoPrompt: `${text}${where}；镜头运动克制，画面连贯`,
    })
  })
  return { shots, referencedResourceIds: [...referenced] }
}
