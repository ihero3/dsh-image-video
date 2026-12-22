/**
 * 工作流的类型与节点目录（画布半边与宿主半边共用）。
 *
 * 边界按 `R-FLW-1`：画布只负责**交互**（位置、连线、选择、缩放平移、适配窗口），
 * 不承担执行、参数校验、调度与持久化——那些在宿主侧（`T4-3`/`T4-4`/`T4-6`）。
 * 这里只放"节点长什么样"的静态事实，让两个半边对同一套目录有单一事实源。
 *
 * 节点集按 `R-FLW-2`：V1 十个节点 + `subtitle`/`render` 本方案实现；
 * `voice-synthesize` 已落地（复用 `generate_speech` 工具，`P0-3`），
 * `lip-sync`/`face-swap` 仍标记 `planned`（列表里可见、不可运行，并给出原因），
 * 对应阶段 3 的"预留能力边界"要求。
 */

/**
 * 节点可运行性。
 * - `runnable`：可运行；
 * - `planned`：规划中的能力，画布可见但不可运行；
 * - `external`：从 ComfyUI / LiblibAI 导入的未知节点，保留原始配置供查看与再导出，
 *   不出现在节点库、不可运行（语义与 planned 一样被运行前校验拒绝）。
 */
export type NodeAvailability = 'runnable' | 'planned' | 'external'

/** 端口数据种类（用于后续宿主的类型匹配校验，画布只用来判断能否连线）。 */
/**
 * `image`：图片专用端口。生图节点产出 `image`、输入也只吃 `image`（外加文本/素材），
 * 这样「上游视频接回生图」在拖线当刻就被拒——以图生图要的是图，不是视频帧。
 */
export type PortKind = 'any' | 'text' | 'image' | 'media' | 'resource' | 'asset'

/**
 * 节点在「节点库」里的分组（画布侧栏的顺序与图标分区）。
 *
 * 这是**展示**维度，不参与执行与校验：宿主只认 {@link WorkflowNodeKind}，
 * 分组改名不影响已存盘的工作流。
 */
export type NodeGroup = 'input' | 'story' | 'generate' | 'finish' | 'planned'

/** 节点参数取值。 */
export type NodeParamValue = string | number | boolean

/** 一个节点参数的编辑形态。 */
export interface NodeParamField {
  readonly id: string
  readonly labelKey: string
  readonly type: 'text' | 'textarea' | 'number' | 'select' | 'boolean'
  readonly default: NodeParamValue
  readonly options?: readonly { readonly value: string; readonly labelKey: string }[]
  /** 运行前必须有值（空串/`false` 也算缺）——`T4-3` 的必填校验。 */
  readonly required?: boolean
}

/** 目录里的一个节点种类。 */
export interface NodeKindSpec {
  readonly kind: WorkflowNodeKind
  readonly labelKey: string
  /** 节点库分组（展示维度；planner 与宿主不读它）。 */
  readonly group: NodeGroup
  /**
   * 不在节点库（含快速添加）里列出，只作为历史工作流兼容入口保留。
   * 目录项、执行器、端口与校验规则不动，已有工作流和模板仍可加载、运行。
   */
  readonly libraryHidden?: boolean
  readonly availability: NodeAvailability
  /** `planned` 的不可运行原因（locale key）。 */
  readonly reasonKey?: string
  readonly input: PortKind
  readonly output: PortKind
  readonly params: readonly NodeParamField[]
}

/** `R-FLW-2` 的节点集（含本方案实现与 planned）。 */
export type WorkflowNodeKind =
  | 'creative-input' | 'script' | 'storyboard' | 'asset-reference' | 'resource-reference'
  | 'motion-track' | 'image-generate' | 'video-generate' | 'preview' | 'publish-asset'
  | 'subtitle' | 'render'
  | 'lip-sync' | 'face-swap' | 'voice-synthesize'
  /** 外部工作流里无法映射到内置节点的种类；原始 JSON 存进 `config` 参数。 */
  | 'external'

/** 画布上的一个节点。 */
export interface WorkflowNode {
  readonly id: string
  readonly kind: WorkflowNodeKind
  readonly position: { readonly x: number; readonly y: number }
  readonly params: Readonly<Record<string, NodeParamValue>>
  /**
   * 用户自定义的显示名（可选）。留空时用节点种类的中文/英文标签。
   * 只影响画布卡片与检视器引用列表的展示，不改节点行为、不进提示词。
   */
  readonly label?: string
}

/** 画布上的一条连线。 */
/** 节点输出端口的稳定 id（画布节点只有一个输出 handle）。 */
export const WORKFLOW_SOURCE_HANDLE = 'out'
/** 节点输入端口的稳定 id。 */
export const WORKFLOW_TARGET_HANDLE = 'in'

export interface WorkflowEdge {
  readonly id: string
  readonly source: string
  readonly target: string
  /**
   * 源节点输出端口 id（`B` 侧真机回归修复）：**必须持久化**。
   * React Flow v12 对 `undefined` 与 `null` 的 handle 匹配是严格的——边若不带 handle id，
   * 存盘再加载后解析不到端点，会被**静默丢弃**（画布上"有节点没连线"就是这个 bug）。
   * 旧数据缺字段时读取端补默认值（见 `normalizeWorkflowGraph`），不要求迁移。
   */
  readonly sourceHandle?: string
  /** 目标节点输入端口 id，同上。 */
  readonly targetHandle?: string
}

/**
 * 工作流文档：画布维度的唯一事实源（`T4-1`）。
 *
 * 注意**没有**选择状态字段——UI 的瞬时选择按 `R-FLW-1` 不入库。
 */
export interface WorkflowRecord {
  readonly schemaVersion: 1
  readonly id: string
  readonly projectId: string
  readonly name: string
  readonly nodes: readonly WorkflowNode[]
  readonly edges: readonly WorkflowEdge[]
  readonly createdAt: string
  readonly updatedAt: string
}

// 模型名**不写进代码**：默认模型由宿主配置决定（`T2-11`），画布只留空并提示。
const RATIO_OPTIONS = [
  { value: '1:1', labelKey: 'ratioSquare' },
  { value: '3:4', labelKey: 'ratioPortrait' },
  { value: '16:9', labelKey: 'ratioLandscape' },
  { value: '9:16', labelKey: 'ratioVertical' },
] as const

const VIDEO_RATIO_OPTIONS = [
  { value: '16:9', labelKey: 'ratioLandscape' },
  { value: '9:16', labelKey: 'ratioVertical' },
  { value: '1:1', labelKey: 'ratioSquare' },
] as const

// 分辨率：这里保留 480P / 768P / 2K 作为旧宿主与未登记模型的静态兜底；
// 画布会按当前模型查宿主下发的 videoResolutionOptions（wan3/HappyWan 三档
// 480P/720P/1080P，MiniMax H3 768P/2K，Highspeed 480P/768P）。第一项留空表示
// "用模型默认"——现场曾因给 minimax-h3 发 720P 被上游 HTTP 400 拒绝。
// 档位与 `runtime-defaults.ts` 的 VIDEO_MODEL_RESOLUTIONS 同源；本文件刻意零依赖。
const VIDEO_RESOLUTION_OPTIONS = [
  { value: '', labelKey: 'resolutionDefault' },
  { value: '480P', labelKey: 'resolution480' },
  { value: '768P', labelKey: 'resolution768' },
  { value: '2K', labelKey: 'resolution2k' },
] as const

/**
 * 分镜结构化属性：图片/视频生成节点共用，把剧本里的一镜带到画布上。
 *
 * `shotId` 是「画布 → 剧本」反向回写的定位键（分镜同步时写入，用户不改）；
 * 其余五项对应 LiblibTV 分镜表的五个字段（景别/光照/对白/音效/运镜），
 * 连同秒数（`duration`）构成一镜的可回写属性——最终提示词不在这里，它是合成结果。
 *
 * 「一镜一分镜节点」改造后，`storyboard` 节点也带同一组字段（外加提示词/比例/尺寸/引用），
 * 并成为反向回写的首选来源；生成节点上的副本保留给手工加的旧节点与既有工作流。
 */
const SHOT_FIELD_PARAMS: readonly NodeParamField[] = [
  { id: 'shotId', labelKey: 'paramShotId', type: 'text', default: '' },
  { id: 'shotSize', labelKey: 'shotFieldShotSize', type: 'text', default: '' },
  { id: 'lighting', labelKey: 'shotFieldLighting', type: 'text', default: '' },
  { id: 'dialogue', labelKey: 'shotFieldDialogue', type: 'textarea', default: '' },
  { id: 'sound', labelKey: 'shotFieldSound', type: 'text', default: '' },
  { id: 'camera', labelKey: 'shotFieldCamera', type: 'text', default: '' },
  { id: 'blocking', labelKey: 'shotFieldBlocking', type: 'text', default: '' },
]

/**
 * 分镜节点（一镜一节点）的输入属性。
 *
 * 这是「镜头」这一层的完整语义：提示词 + 比例 + 尺寸 + 五项结构化字段 + 秒数。
 * 最终提示词不在这里——它是这些输入经 `composeStoryboardPrompt()` 算出的**结果**，
 * 展示在节点卡片上，并作为下游图片/视频节点的提示词引用。
 *
 * 曾经的 `refs`（剧本引用的 `{kind,id,order}[]` JSON）已移除：画布上的引用就是连线，
 * 检视器「引用」区已经列出上游节点，再摆一个只读 JSON 文本框既不能改也不参与执行。
 */
const STORYBOARD_FIELD_PARAMS: readonly NodeParamField[] = [
  { id: 'shotId', labelKey: 'paramShotId', type: 'text', default: '' },
  { id: 'prompt', labelKey: 'paramPrompt', type: 'textarea', default: '' },
  { id: 'ratio', labelKey: 'paramRatio', type: 'select', default: '16:9', options: RATIO_OPTIONS },
  { id: 'size', labelKey: 'paramSize', type: 'text', default: '' },
  { id: 'duration', labelKey: 'paramDuration', type: 'number', default: 5 },
  { id: 'shotSize', labelKey: 'shotFieldShotSize', type: 'text', default: '' },
  { id: 'lighting', labelKey: 'shotFieldLighting', type: 'text', default: '' },
  { id: 'dialogue', labelKey: 'shotFieldDialogue', type: 'textarea', default: '' },
  { id: 'sound', labelKey: 'shotFieldSound', type: 'text', default: '' },
  { id: 'camera', labelKey: 'shotFieldCamera', type: 'text', default: '' },
  { id: 'blocking', labelKey: 'shotFieldBlocking', type: 'text', default: '' },
]

/**
 * 节点目录。顺序即画布左侧节点库的展示顺序（先能用的，后 planned）。
 *
 * `video-generate` 按 `D7` 显式承载参考视频与 `compare`（不另立 `video-edit` 节点），
 * 参数语义与对话里的 `generate_video` 对齐（`R-FLW-4`）。
 */
export const NODE_CATALOG: readonly NodeKindSpec[] = [
  {
    kind: 'creative-input', labelKey: 'nodeCreativeInput', availability: 'runnable', group: 'input', input: 'any', output: 'text',
    params: [{ id: 'brief', labelKey: 'paramBrief', type: 'textarea', default: '', required: true }],
  },
  {
    kind: 'script', labelKey: 'nodeScript', availability: 'runnable', group: 'input', libraryHidden: true, input: 'text', output: 'text',
    params: [{ id: 'text', labelKey: 'paramScript', type: 'textarea', default: '', required: true }],
  },
  {
    // 一镜一节点：输入提示词/比例/尺寸/引用/景别/光照/对白/音效/运镜/秒数，
    // 执行器把它们合成最终提示词作为自身结果，下游图片/视频节点把它当提示词引用。
    kind: 'storyboard', labelKey: 'nodeStoryboard', availability: 'runnable', group: 'story', input: 'text', output: 'any',
    params: STORYBOARD_FIELD_PARAMS,
  },
  {
    // 引用节点 = 「选中即完成」的媒体入口：选中素材/资源里的图或视频后，节点自身产出该文件，
    // 供下游生成节点当 image/media 用。assetId 是素材库 id，执行器据此解析出真实路径。
    // `assetName` 是给提示词用的可读名字：图片送模型时模型看不到文件名，
    // 没有它模型写不出「以参考图1中的人物为主体」这种能对应上的描述。
    kind: 'asset-reference', labelKey: 'nodeAssetReference', availability: 'runnable', group: 'story', input: 'media', output: 'asset',
    params: [
      { id: 'assetId', labelKey: 'paramAsset', type: 'text', default: '', required: true },
      { id: 'path', labelKey: 'paramPath', type: 'text', default: '' },
      { id: 'assetName', labelKey: 'paramAssetName', type: 'text', default: '' },
    ],
  },
  {
    // 同上，但引用资源库（角色/场景/道具等）；resourceId 解析成资源的 assetPath 供下游使用。
    // `resourceName` / `resourceDescription` 同样只为提示词服务：把角色设定、场景描述带给模型。
    kind: 'resource-reference', labelKey: 'nodeResourceReference', availability: 'runnable', group: 'story', libraryHidden: true, input: 'any', output: 'asset',
    params: [
      { id: 'resourceId', labelKey: 'paramResource', type: 'text', default: '', required: true },
      { id: 'path', labelKey: 'paramPath', type: 'text', default: '' },
      { id: 'resourceName', labelKey: 'paramResourceName', type: 'text', default: '' },
      { id: 'resourceDescription', labelKey: 'paramResourceDescription', type: 'textarea', default: '' },
    ],
  },
  {
    kind: 'motion-track', labelKey: 'nodeMotionTrack', availability: 'runnable', group: 'story', libraryHidden: true, input: 'media', output: 'media',
    params: [
      { id: 'trackId', labelKey: 'paramTrack', type: 'text', default: '' },
      { id: 'note', labelKey: 'paramNote', type: 'text', default: '' },
    ],
  },
  {
    // 图片专用端口：既接脚本/提示词文本，也接上游图片（以图生图）；视频产物接不进来。
    kind: 'image-generate', labelKey: 'nodeImageGenerate', availability: 'runnable', group: 'generate', input: 'image', output: 'image',
    params: [
      { id: 'model', labelKey: 'paramModel', type: 'text', default: '' },
      // 只有 `prompt` 一个提示词框：最终提示词由上游分镜节点合成后拼在前面，这里是用户额外补的词。
      { id: 'prompt', labelKey: 'paramPrompt', type: 'textarea', default: '', required: true },
      // 提示词辅助 skill：留空默认加载 prompt-expand；也可显式选内置/云端/技能库中的 skill
      { id: 'promptSkill', labelKey: 'paramPromptSkill', type: 'text', default: '' },
      { id: 'ratio', labelKey: 'paramRatio', type: 'select', default: '3:4', options: RATIO_OPTIONS },
      ...SHOT_FIELD_PARAMS,
    ],
  },
  {
    kind: 'video-generate', labelKey: 'nodeVideoGenerate', availability: 'runnable', group: 'generate', input: 'media', output: 'media',
    params: [
      { id: 'model', labelKey: 'paramModel', type: 'text', default: '' },
      { id: 'prompt', labelKey: 'paramPrompt', type: 'textarea', default: '', required: true },
      // 视频提示词辅助 skill：留空默认加载 video-prompt-assist；也可显式选内置/云端/技能库中的 skill
      { id: 'promptSkill', labelKey: 'paramPromptSkill', type: 'text', default: '' },
      { id: 'ratio', labelKey: 'paramRatio', type: 'select', default: '16:9', options: VIDEO_RATIO_OPTIONS },
      { id: 'duration', labelKey: 'paramDuration', type: 'number', default: 5 },
      { id: 'resolution', labelKey: 'paramResolution', type: 'select', default: '', options: VIDEO_RESOLUTION_OPTIONS },
      { id: 'referenceVideo', labelKey: 'paramReferenceVideo', type: 'text', default: '' },
      { id: 'compare', labelKey: 'paramCompare', type: 'boolean', default: false },
      ...SHOT_FIELD_PARAMS,
    ],
  },
  {
    kind: 'preview', labelKey: 'nodePreview', availability: 'runnable', group: 'finish', input: 'media', output: 'media',
    params: [],
  },
  {
    kind: 'publish-asset', labelKey: 'nodePublishAsset', availability: 'runnable', group: 'finish', input: 'media', output: 'asset',
    params: [{ id: 'name', labelKey: 'paramAssetName', type: 'text', default: '' }],
  },
  {
    kind: 'subtitle', labelKey: 'nodeSubtitle', availability: 'runnable', group: 'finish', input: 'media', output: 'media',
    params: [{ id: 'text', labelKey: 'paramScript', type: 'textarea', default: '', required: true }],
  },
  {
    kind: 'render', labelKey: 'nodeRender', availability: 'runnable', group: 'finish', input: 'media', output: 'media',
    params: [{ id: 'note', labelKey: 'paramNote', type: 'text', default: '' }],
  },
  {
    kind: 'lip-sync', labelKey: 'nodeLipSync', availability: 'planned', group: 'planned', reasonKey: 'plannedLipSync',
    input: 'media', output: 'media', params: [],
  },
  {
    kind: 'face-swap', labelKey: 'nodeFaceSwap', availability: 'planned', group: 'planned', reasonKey: 'plannedFaceSwap',
    input: 'media', output: 'media', params: [],
  },
  {
    // P0-3：台词 → 语音工具 → 音频产物。复用对话里的 generate_speech（同一落盘/账本/取消语义），
    // 逐行失败标注由 voice/plan 的时间轴配音流承接；节点本身一次合成一段文本，不伪造多音轨。
    kind: 'voice-synthesize', labelKey: 'nodeVoiceSynthesize', availability: 'runnable', group: 'generate',
    input: 'text', output: 'media',
    params: [
      { id: 'text', labelKey: 'paramScript', type: 'textarea', default: '', required: true },
      { id: 'voice', labelKey: 'paramVoice', type: 'text', default: '' },
      { id: 'model', labelKey: 'paramModel', type: 'text', default: '' },
      { id: 'instruction', labelKey: 'paramSpeechInstruction', type: 'text', default: '' },
      { id: 'speed', labelKey: 'paramSpeechSpeed', type: 'number', default: 1 },
    ],
  },
  {
    kind: 'external', labelKey: 'nodeExternal', availability: 'external', group: 'planned', reasonKey: 'externalNotRunnable',
    // 外部节点不知道自己的端口语义：一律 any，导回外部格式时按原始连线还原。
    input: 'any', output: 'any',
    params: [
      { id: 'classType', labelKey: 'paramExternalClass', type: 'text', default: '' },
      { id: 'config', labelKey: 'paramExternalConfig', type: 'textarea', default: '' },
    ],
  },
]

/**
 * 本期真正有执行器的节点种类 → 用哪类生成工具。
 *
 * 这是**执行能力与画布展示的共同事实源**（`B5`）：`runner` 用它跑节点，
 * 画布「后期与交付」组用它标「不执行」，避免以后加了执行器却忘了摘掉徽章（或反过来假装能跑）。
 * `runnable` 但不在表里的节点（preview / publish-asset / subtitle / render）
 * 可放置、可保存、能过校验，但运行时如实记 `skipped / no executor`。
 */
export const NODE_EXECUTORS = {
  'image-generate': 'image',
  'video-generate': 'video',
  // P0-3：台词 → 语音工具 → 音频文件；与生图/生视频共用 runner 的超时/重试/账本语义。
  'voice-synthesize': 'speech',
  // 分镜节点不调模型：把输入属性合成最终提示词，作为自身结果供下游引用。
  storyboard: 'compose',
  // 引用节点不调模型：执行器把它们解析成选中文件的路径，作为自身结果供下游用。
  'asset-reference': 'reference',
  'resource-reference': 'reference',
} as const

/** 节点在本期有没有执行器；与 `availability` 正交，不改动 `T3-2` 的 planned 决策。 */
export function hasNodeExecutor(kind: WorkflowNodeKind): boolean {
  return Object.prototype.hasOwnProperty.call(NODE_EXECUTORS, kind)
}

const BY_KIND = new Map(NODE_CATALOG.map(spec => [spec.kind, spec]))

/** 画布规模上限：挡住畸形载荷，也给前端一个明确的边界。 */
export const MAX_WORKFLOW_NODES = 200
/** 连线数量上限。 */
export const MAX_WORKFLOW_EDGES = 400

/**
 * 校验一个节点种类。
 * @param value - 原始值。
 * @returns 目录里的种类。
 * @throws {Error} 当它不是已知种类。
 */
export function normalizeNodeKind(value: unknown): WorkflowNodeKind {
  if (typeof value !== 'string' || !BY_KIND.has(value as WorkflowNodeKind)) {
    throw new Error(`unknown workflow node kind: ${String(value)}`)
  }
  return value as WorkflowNodeKind
}

/**
 * 校验画布的节点与连线。
 *
 * 只做"结构可信"这一层（种类存在、坐标是有限数、连线两端都在图里、不含自环、
 * 不超规模）——语义校验（必填参数、端口类型、环检测）属于 `T4-3`，跑在图执行前。
 * @param nodes - 待校验节点。
 * @param edges - 待校验连线。
 * @returns 归一化后的节点与连线。
 * @throws {Error} 结构不合法时。
 */
/**
 * 图片/视频生成节点曾经有两个提示词框（`finalPrompt` 在前、`prompt` 在后）。
 *
 * 运行期 `finalPrompt` 优先、之后还会拼上上游分镜合成出来的同一段文字，
 * 两者语义本来就重合，却让检视器里多出一个常年空着、填了又会把 `prompt` 变成死字段的输入框。
 * 现在只保留 `prompt`：这里把老图里的 `finalPrompt` 折进 `prompt`，避免手改过的内容被静默丢掉。
 *
 * 取舍按「保持运行结果不变」：`finalPrompt` 此前是真正送模型的那份，所以它非空且与 `prompt`
 * 不同时以它为准；两者本来就是同一段（同步副本）时保留 `prompt`，不产生无谓的差异。
 * @param kind - 节点种类（只有两个生成节点有这段历史）。
 * @param raw - 归一化前的原始参数。
 * @param clean - 归一化后的参数（就地修改）。
 */
function foldLegacyFinalPrompt(
  kind: WorkflowNodeKind,
  raw: Readonly<Record<string, unknown>>,
  clean: Record<string, NodeParamValue>,
): void {
  if (kind !== 'image-generate' && kind !== 'video-generate') return
  const legacy = typeof raw.finalPrompt === 'string' ? raw.finalPrompt.trim() : ''
  if (legacy === '') return
  const current = typeof clean.prompt === 'string' ? clean.prompt.trim() : ''
  // 同一段文字（同步时两处都写了全量提示词）：`prompt` 已经是它，不动
  if (current !== '' && (current === legacy || current.includes(legacy) || legacy.includes(current))) return
  clean.prompt = legacy
}

export function normalizeGraph(
  nodes: unknown,
  edges: unknown,
): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
  if (!Array.isArray(nodes) || !Array.isArray(edges)) throw new Error('workflow nodes/edges must be arrays')
  if (nodes.length > MAX_WORKFLOW_NODES) throw new Error(`workflow has more than ${MAX_WORKFLOW_NODES} nodes`)
  if (edges.length > MAX_WORKFLOW_EDGES) throw new Error(`workflow has more than ${MAX_WORKFLOW_EDGES} edges`)

  const seen = new Set<string>()
  const cleanNodes = nodes.map(raw => {
    if (typeof raw !== 'object' || raw === null) throw new Error('workflow node must be an object')
    const node = raw as Record<string, unknown>
    const id = typeof node.id === 'string' && node.id !== '' ? node.id : undefined
    if (id === undefined) throw new Error('workflow node needs a non-empty id')
    if (seen.has(id)) throw new Error(`duplicate workflow node id: ${id}`)
    seen.add(id)
    const kind = normalizeNodeKind(node.kind)
    const position = (typeof node.position === 'object' && node.position !== null ? node.position : {}) as Record<string, unknown>
    const x = Number(position.x)
    const y = Number(position.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`workflow node ${id} needs finite coordinates`)
    const params = (typeof node.params === 'object' && node.params !== null ? node.params : {}) as Record<string, unknown>
    const cleanParams: Record<string, NodeParamValue> = {}
    for (const field of nodeSpec(kind).params) {
      const value = params[field.id]
      if (value === undefined || value === null) { cleanParams[field.id] = field.default; continue }
      if (typeof value === 'string' || typeof value === 'boolean') { cleanParams[field.id] = value; continue }
      if (typeof value === 'number' && Number.isFinite(value)) { cleanParams[field.id] = value; continue }
      throw new Error(`workflow node ${id} parameter ${field.id} has an unsupported value`)
    }
    // 自定义名是可选展示字段：空串按未设置处理，最长 60 字，杜绝脏类型混进图数据
    const label = typeof node.label === 'string' && node.label.trim() !== ''
      ? node.label.trim().slice(0, 60)
      : undefined
    foldLegacyFinalPrompt(kind, params, cleanParams)
    return { id, kind, position: { x: Math.round(x), y: Math.round(y) }, params: cleanParams, ...label === undefined ? {} : { label } }
  })

  const cleanEdges = edges.map(raw => {
    if (typeof raw !== 'object' || raw === null) throw new Error('workflow edge must be an object')
    const edge = raw as Record<string, unknown>
    const source = typeof edge.source === 'string' ? edge.source : ''
    const target = typeof edge.target === 'string' ? edge.target : ''
    if (!seen.has(source) || !seen.has(target)) throw new Error('workflow edge must connect two nodes in the graph')
    if (source === target) throw new Error(`workflow edge ${source} loops onto itself`)
    const id = typeof edge.id === 'string' && edge.id !== '' ? edge.id : `${source}->${target}`
    // 端口 id 缺省补默认值（旧数据兼容）；非法值一律丢弃回默认，避免把脏值送进画布
    const sourceHandle = typeof edge.sourceHandle === 'string' && edge.sourceHandle !== '' ? edge.sourceHandle : WORKFLOW_SOURCE_HANDLE
    const targetHandle = typeof edge.targetHandle === 'string' && edge.targetHandle !== '' ? edge.targetHandle : WORKFLOW_TARGET_HANDLE
    return { id, source, target, sourceHandle, targetHandle }
  })
  return { nodes: cleanNodes, edges: cleanEdges }
}

/** 取一个节点种类的事实。 */
export function nodeSpec(kind: WorkflowNodeKind): NodeKindSpec {
  const spec = BY_KIND.get(kind)
  if (spec === undefined) throw new Error(`unknown workflow node kind: ${kind}`)
  return spec
}

/** 该种类当前能否加入画布。 */
export function isRunnable(kind: WorkflowNodeKind): boolean {
  return nodeSpec(kind).availability === 'runnable'
}

/** 新节点的默认参数（取自目录）。 */
export function defaultParams(kind: WorkflowNodeKind): Record<string, NodeParamValue> {
  const spec = nodeSpec(kind)
  return Object.fromEntries(spec.params.map(field => [field.id, field.default]))
}

/** 一次运行里单个节点的记录。 */
export interface WorkflowRunNodeRecord {
  readonly nodeId: string
  readonly kind: WorkflowNodeKind
  readonly status: 'running' | 'succeeded' | 'failed' | 'skipped' | 'cancelled'
  readonly startedAt: string
  readonly finishedAt?: string
  readonly outputPath?: string
  readonly bytes?: number
  readonly error?: string
  /** 实际尝试次数（瞬时失败会自动重试，`T4-4`/上游中断类错误的兜底）。 */
  readonly attempts?: number
  /** 这条结果来自跨运行缓存（没有真的调外部生成，`R-FLW-5`）。 */
  readonly cached?: boolean
  /**
   * 执行时的额外说明（不参与成败判定）。目前只有视频节点用：
   * 首帧是承接上一镜的尾帧，还是尾帧抽不到已回落本镜首帧图——连续性要能核对，就不暗中发生。
   */
  readonly note?: string
}

/** 一次运行的记录（含图快照，`R-FLW-6`）。 */
export interface WorkflowRunRecord {
  readonly schemaVersion: 1
  readonly id: string
  readonly workflowId: string
  readonly projectId: string
  readonly status: 'running' | 'succeeded' | 'failed' | 'cancelled'
  /** 图快照：后续改图不影响已发生的运行记录 */
  readonly graph: { readonly nodes: readonly WorkflowNode[]; readonly edges: readonly WorkflowEdge[] }
  readonly nodeRuns: readonly WorkflowRunNodeRecord[]
  readonly startedAt: string
  readonly finishedAt?: string
  readonly error?: string
}

/** 一个内置模板（`R-FLW-7`）：实例化后应当**可直接跑**，所以必填项都带示例值。 */
export interface WorkflowTemplate {
  readonly id: string
  readonly labelKey: string
  readonly nodes: readonly { readonly kind: WorkflowNodeKind; readonly params?: Record<string, NodeParamValue> }[]
  /** 连线用节点下标表示，实例化时再换成真实 id。 */
  readonly edges: readonly (readonly [number, number])[]
}

/**
 * 内置模板：文案→分镜→图→视频 / 图片→视频→字幕→渲染 / 参考视频复刻（`compare`）。
 *
 * 示例值只求"能跑通并看清链路"，用户改提示词即可；端口类型与必填项都满足校验。
 */
export const WORKFLOW_TEMPLATES: readonly WorkflowTemplate[] = [

  {
    id: 'copy-to-video', labelKey: 'templateCopyToVideo',
    nodes: [
      { kind: 'creative-input', params: { brief: '一支 15 秒的咖啡广告：清晨窗边，热气升腾' } },
      { kind: 'script', params: { text: '镜头一：晨光落在杯口；镜头二：热气缓慢升腾；镜头三：字幕收尾。' } },
      { kind: 'storyboard', params: { prompt: '晨光落在咖啡杯口，热气升腾', shotSize: '特写', lighting: '暖色调', duration: 5, ratio: '16:9', size: '1080P' } },
      { kind: 'image-generate', params: { prompt: '清晨窗边的咖啡杯特写，暖色调，柔和顶光，浅景深' } },
      { kind: 'video-generate', params: { prompt: '镜头缓慢推近，热气升腾，光影流动', duration: 5, compare: false } },
      { kind: 'preview', params: {} },
    ],
    edges: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5]],
  },
  {
    id: 'image-to-video', labelKey: 'templateImageToVideo',
    nodes: [
      { kind: 'image-generate', params: { prompt: '金属质感的播放按钮悬浮在薄荷绿背景上，居中留白' } },
      { kind: 'video-generate', params: { prompt: '按钮轻微旋转并伴随光晕闪烁，背景缓慢流动', duration: 5 } },
      { kind: 'subtitle', params: { text: '订阅即可继续观看' } },
      { kind: 'render', params: { note: '导出 1080P' } },
    ],
    edges: [[0, 1], [1, 2], [2, 3]],
  },
  {
    id: 'reference-remake', labelKey: 'templateReferenceRemake',
    nodes: [
      { kind: 'video-generate', params: { prompt: '保留原片构图与动作，把背景替换成雪夜街道，并生成对比片', duration: 5, compare: true, referenceVideo: '' } },
      { kind: 'preview', params: {} },
    ],
    edges: [[0, 1]],
  },
  // `A-1`（2026-10-21）：四个"2 秒上手"模板 —— 单图 / 单视频 / 图文分镜 / 封面图。
  // 文案 key 由 Track B 补（`templateQuickImage` 等）；数据层先落地，画布即可运行。
  {
    id: 'quick-image', labelKey: 'templateQuickImage',
    nodes: [
      { kind: 'script', params: { text: '一句话说清你要的画面（示例：雨夜霓虹街头，电影感）' } },
      { kind: 'image-generate', params: { prompt: '雨夜霓虹街头，电影感，浅景深' } },
    ],
    edges: [[0, 1]],
  },
  {
    id: 'quick-video', labelKey: 'templateQuickVideo',
    nodes: [
      { kind: 'script', params: { text: '一句话说清这段镜头（示例：镜头缓慢推近，光照流动）' } },
      { kind: 'image-generate', params: { prompt: '首帧：雨夜霓虹街头，主体居中，电影感' } },
      { kind: 'video-generate', params: { prompt: '镜头缓慢推近，光照流动', duration: 5, compare: false } },
    ],
    edges: [[0, 1], [1, 2]],
  },
  {
    id: 'storyboard', labelKey: 'templateStoryboard',
    nodes: [
      { kind: 'creative-input', params: { brief: '30 秒产品短片：从环境空镜到产品特写' } },
      { kind: 'script', params: { text: '镜头一：环境空镜；镜头二：人物入画；镜头三：产品特写＋字幕' } },
      { kind: 'storyboard', params: { prompt: '产品置于木桌，侧逆光，浅景深', shotSize: '特写', duration: 5, ratio: '16:9' } },
      { kind: 'image-generate', params: { prompt: '分镜首帧：产品置于木桌，侧逆光，浅景深' } },
    ],
    edges: [[0, 1], [1, 2], [2, 3]],
  },
  // `A-8` 生产线：剧本 → 分镜 → 首帧 → 视频（可直接运行；LLM 拆镜由 `storyboard/plan` 提供）
  {
    id: 'production-line', labelKey: 'templateProductionLine',
    nodes: [
      { kind: 'script', params: { text: '镜头一：雨夜街头，小雨撑伞回眸；镜头二：霓虹倒影里她的侧脸；镜头三：黑伞收拢，雨停。' } },
      { kind: 'storyboard', params: { prompt: '雨夜街头，小雨撑黑伞回眸，霓虹倒影', shotSize: '特写', lighting: '冷色调霓虹', camera: '推镜', duration: 5, ratio: '16:9' } },
      { kind: 'image-generate', params: { prompt: '分镜首帧：雨夜街头，小雨撑黑伞回眸，霓虹倒影，电影感' } },
      { kind: 'video-generate', params: { prompt: '镜头缓慢推近，雨丝落下，霓虹光流动', duration: 5, compare: false } },
    ],
    edges: [[0, 1], [1, 2], [2, 3]],
  },
  {
    id: 'cover', labelKey: 'templateCover',
    nodes: [
      { kind: 'script', params: { text: '封面图：视频主视觉 + 大标题留白' } },
      { kind: 'image-generate', params: { prompt: '竖版封面：主体居中偏右，左侧留出标题空间，高对比' } },
    ],
    edges: [[0, 1]],
  },

]

/** 端口兼容表：目标输入能接受哪些来源输出。`any` 全收；`asset` 可当 `media`/`image` 用。 */
const PORT_ACCEPTS: Record<PortKind, readonly PortKind[]> = {
  any: ['any', 'text', 'image', 'media', 'resource', 'asset'],
  // 文本入口：script / voice-synthesize 收文本；storyboard 另外收图片与素材（见下方注释），
  // 但**不收 media**——视频产物接不进文本节点，B1 的跨镜回连护栏就守在这里。
  text: ['any', 'text', 'image', 'asset'],
  // 生图：文本 + 上游图片 + 素材引用；**不收 media**（视频产物），守住 B1 跨镜回连护栏
  image: ['any', 'text', 'image', 'asset'],
  // 视频：文本（创作输入 / 剧本当提示词上游）+ 图片（首帧）+ 视频（首尾帧串链）+ 素材。
  // 早先不收 text，画布上「创作输入 / 剧本 → 视频生成」根本拖不上线，而 runner 的
  // `composeUpstreamPrompt` 其实早就会把这两类节点的文字拼进提示词——端口表落后于执行口径。
  media: ['any', 'text', 'image', 'media', 'asset'],
  resource: ['any', 'resource'],
  asset: ['any', 'asset', 'image', 'media', 'text'],
}

/**
 * 两个节点之间能不能接线。画布在**拖线当刻**用它判断（ComfyUI 的口径：
 * 不兼容的端口连不上，而不是等点运行才在日志里报错），校验器复用同一张表。
 * @param sourceKind - 上游节点种类。
 * @param targetKind - 下游节点种类。
 * @returns 端口兼容为 `true`。
 */
export function portsCompatible(sourceKind: WorkflowNodeKind, targetKind: WorkflowNodeKind): boolean {
  return PORT_ACCEPTS[nodeSpec(targetKind).input].includes(nodeSpec(sourceKind).output)
}

/**
 * 一条图校验问题（`T4-3`）。
 *
 * `message` 是给宿主日志与 `title` 用的内部英文（`video-generate.prompt is required`），
 * 界面上的正文要拿 `nodeKind`/`field` 换成标签名——节点 id 与参数键对用户都是内部名。
 */
export interface WorkflowIssue {
  readonly code: 'missing-required' | 'port-mismatch' | 'self-loop' | 'dangling-edge' | 'cycle' | 'not-runnable'
  readonly message: string
  readonly nodeId?: string
  readonly edgeId?: string
  /** 出问题的节点种类（界面据此显示节点标签）。 */
  readonly nodeKind?: WorkflowNodeKind
  /** 用户改过的节点显示名；优先于种类标签，同类节点靠它区分。 */
  readonly nodeLabel?: string
  /** 缺的必填参数键（界面据此显示参数标签）。 */
  readonly field?: string
  /** 端口不兼容的两端种类与显示名。 */
  readonly sourceKind?: WorkflowNodeKind
  readonly sourceLabel?: string
  readonly targetKind?: WorkflowNodeKind
  readonly targetLabel?: string
}

/** 图校验结果。 */
export interface WorkflowValidation {
  readonly ok: boolean
  readonly issues: readonly WorkflowIssue[]
}

/**
 * 校验整张图：必填参数、端口类型、自环、悬空连线、环、planned 节点不可运行。
 *
 * 纯函数、不碰 IO——画布用它做即时反馈，宿主在运行前用同一份逻辑拒绝（`R-FLW-3`）。
 * @param nodes - 图里的节点。
 * @param edges - 图里的连线。
 * @returns 是否可运行，以及全部问题。
 */
export function validateWorkflow(
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
): WorkflowValidation {
  const issues: WorkflowIssue[] = []
  const byId = new Map(nodes.map(node => [node.id, node]))

  // 用户改过显示名的节点，校验问题里也用那个名字，不然同一集里十几个「视频生成」分不出是谁。
  const displayLabel = (label: string | undefined): string | undefined =>
    label === undefined || label.trim() === '' ? undefined : label.trim()

  for (const node of nodes) {
    const spec = nodeSpec(node.kind)
    const label = displayLabel(node.label)
    if (spec.availability !== 'runnable') {
      issues.push({
        code: 'not-runnable', nodeId: node.id, nodeKind: node.kind, ...label === undefined ? {} : { nodeLabel: label },
        message: `${node.kind} is planned and cannot run (${spec.reasonKey ?? 'no reason recorded'})`,
      })
    }
    for (const field of spec.params) {
      if (field.required !== true) continue
      const value = node.params[field.id]
      if (value === undefined || value === '' || value === false) {
        issues.push({
          code: 'missing-required', nodeId: node.id, nodeKind: node.kind, field: field.id,
          ...label === undefined ? {} : { nodeLabel: label },
          message: `${node.kind}.${field.id} is required`,
        })
      }
    }
  }

  for (const edge of edges) {
    const source = byId.get(edge.source)
    const target = byId.get(edge.target)
    if (source === undefined || target === undefined) {
      issues.push({ code: 'dangling-edge', edgeId: edge.id, message: `edge ${edge.id} references a missing node` })
      continue
    }
    if (edge.source === edge.target) {
      issues.push({ code: 'self-loop', edgeId: edge.id, message: `edge ${edge.id} loops onto itself` })
      continue
    }
    const from = nodeSpec(source.kind).output
    const to = nodeSpec(target.kind).input
    if (!portsCompatible(source.kind, target.kind)) {
      const sourceLabel = displayLabel(source.label)
      const targetLabel = displayLabel(target.label)
      issues.push({
        code: 'port-mismatch', edgeId: edge.id, sourceKind: source.kind, targetKind: target.kind,
        ...sourceLabel === undefined ? {} : { sourceLabel },
        ...targetLabel === undefined ? {} : { targetLabel },
        message: `${source.kind}(${from}) cannot feed ${target.kind}(${to})`,
      })
    }
  }

  // 环检测：三色 DFS；遇到灰节点即回边，把回路写进消息
  const colour = new Map<string, 'white' | 'grey' | 'black'>()
  const outgoing = new Map<string, string[]>()
  for (const edge of edges) {
    if (!outgoing.has(edge.source)) outgoing.set(edge.source, [])
    outgoing.get(edge.source)?.push(edge.target)
  }
  const stack: string[] = []
  const walk = (id: string): void => {
    colour.set(id, 'grey')
    stack.push(id)
    for (const next of outgoing.get(id) ?? []) {
      const state = colour.get(next) ?? 'white'
      if (state === 'grey') {
        issues.push({ code: 'cycle', nodeId: next, message: `cycle: ${[...stack.slice(stack.indexOf(next)), next].join(' -> ')}` })
        continue
      }
      if (state === 'white') walk(next)
    }
    stack.pop()
    colour.set(id, 'black')
  }
  for (const node of nodes) if ((colour.get(node.id) ?? 'white') === 'white') walk(node.id)

  return { ok: issues.length === 0, issues }
}

/** 目录里可用 / 预留的数量，供 UI 显示与测试断言。 */
export function catalogSummary(): { runnable: number; planned: number } {
  return {
    runnable: NODE_CATALOG.filter(spec => spec.availability === 'runnable').length,
    planned: NODE_CATALOG.filter(spec => spec.availability === 'planned').length,
  }
}
