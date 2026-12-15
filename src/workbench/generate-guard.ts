/**
 * 生成按钮"点不动"的原因（`F9`）。
 *
 * 生图 / 生视频这两个主按钮在四种情况下是禁用的，但界面过去只把按钮调成 42% 灰，
 * 一个字都不说——用户看到的是"坏了"，不是"有个前提没满足"。本模块把原因判成
 * 一个显式枚举，界面据此在按钮下方给一句话。
 *
 * 边界：
 * - **只解释"禁用"，不解释"生成中"**：生成中的按钮已经变成「取消生成」，那是另一个
 *   动作，再挂一句"为什么不能点"只会让人以为不能取消。
 * - **判定必须与按钮的 `disabled` 表达式等价**：这里和 `Workbench.tsx` 两处写的是
 *   同一套条件，改任一侧都要同步另一侧，否则会出现"按钮灰着、却不给理由"或
 *   "按钮能点、却说不能点"。
 *
 * @module dsh-image-video/workbench/generate-guard
 */

/** 生成方式：图与视频各自一条按钮，互斥。 */
export type GenerateKind = 'image' | 'video'

/**
 * 禁用原因。顺序即优先级：越靠前越"根本"，用户该先解决它。
 *
 * - `rewriting`：正在按导演技能改写提示词，改写完按钮自己会解禁。
 * - `no-episode`：没选剧集。提示词写了也没地方落，且生成结果无处归档。
 * - `busy-other`：另一种生成还在跑。界面是互斥的，得先取消或等它完成。
 * - `no-prompt`：提示词是空的（或只有空白）。
 */
export type GenerateBlockReason = 'rewriting' | 'no-episode' | 'busy-other' | 'no-prompt'

/** 判定入参；字段名与按钮处读的状态一一对应。 */
export interface GenerateGuardInput {
  /** 这条按钮对应的生成方式。 */
  readonly kind: GenerateKind
  /** 当前是否选中了剧集（`activeId !== undefined`）。 */
  readonly hasEpisode: boolean
  /** 提示词的原始值（未 trim）；空串与全空白都算没写。 */
  readonly prompt: string
  /** 当前正在跑的生成方式；都没跑时为 `undefined`。 */
  readonly generating: GenerateKind | undefined
  /** 是否正在按技能改写提示词。 */
  readonly rewriting: boolean
}

/**
 * 判出"为什么点不动"。
 *
 * @param input - 当前状态快照。
 * @returns 禁用原因；按钮可用时为 `undefined`。
 */
export function generateBlockReason(input: GenerateGuardInput): GenerateBlockReason | undefined {
  if (input.rewriting) return 'rewriting'
  if (!input.hasEpisode) return 'no-episode'
  // 生成中：按钮已变成「取消生成」，不是"被禁用"，所以不给原因。
  if (input.generating !== undefined) {
    return input.generating === input.kind ? undefined : 'busy-other'
  }
  if (input.prompt.trim() === '') return 'no-prompt'
  return undefined
}
