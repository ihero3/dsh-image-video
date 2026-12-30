/**
 * 剧集（project）下的第二层实体：集（episode）→ 分段（segment）→ 分镜（storyboard / shot）。
 *
 * 边界（与重构任务书一致）：素材库是全局的，集里只存引用 id；剧集资源库按集引用，
 * 同样只存引用，不复制本体。本文件只有纯数据与校验，不碰文件系统。
 */
import { newWorkbenchId, WORKBENCH_SCHEMA_VERSION, type ResourceKind } from './records.ts'
import { inferSound, inferSpeaker, inferTrajectory } from './shot-infer.ts'

/** 集内引用的分类：剧集资源库的固定分类 + 未分组。 */
export type EpisodeRefCategory = ResourceKind | 'ungrouped'

/** 集级引用可选的固定分类（顺序即界面分组顺序）。 */
export const EPISODE_REF_CATEGORIES: readonly EpisodeRefCategory[] = [
  'role', 'costume', 'voice', 'motion-track', 'scene', 'prop', 'style', 'ungrouped',
]

/** 引用没写分类时落到「未分组」。 */
export const DEFAULT_EPISODE_REF_CATEGORY: EpisodeRefCategory = 'ungrouped'

/** 分段时长常用档位（界面快捷按钮），数据层允许 1–180。 */
export const SEGMENT_DURATION_PRESETS: readonly number[] = [30, 60, 180]

/** 分段时长下限（秒）。 */
export const MIN_SEGMENT_DURATION_SEC = 1

/** 分段时长上限（秒）。 */
export const MAX_SEGMENT_DURATION_SEC = 180

/** 集标题上限。 */
export const MAX_EPISODE_TITLE_LENGTH = 80

/** 集备注上限。 */
export const MAX_EPISODE_REMARK_LENGTH = 500

/** 分集表单字段上限：`trim()` 后计，超长拒收不做静默截断。 */
export const MAX_EPISODE_CARD_FIELD = 200

/** 分集表的文本字段（顺序即界面展示顺序）；`paywall` 是布尔，单独处理。 */
export const EPISODE_CARD_FIELDS = ['logline', 'goal', 'conflict', 'payoff', 'hook'] as const

/** 分集表文本字段名。 */
export type EpisodeCardField = typeof EPISODE_CARD_FIELDS[number]

/** 分集表字段的中文名（校验报错用）。 */
const EPISODE_CARD_FIELD_LABELS: Record<EpisodeCardField, string> = {
  logline: '一句话梗概',
  goal: '本集目标',
  conflict: '核心矛盾',
  payoff: '爽点兑现',
  hook: '集尾钩子',
}

/** 剧本正文上限（字符）。 */
export const MAX_SCRIPT_LENGTH = 200_000

/** 分段（场次）提示词上限。 */
export const MAX_SEGMENT_PROMPT_LENGTH = 20_000

/** 场次标头：内外景取值。 */
export type SceneIntExt = 'int' | 'ext' | 'int-ext'

/** 场次标头：时间取值。 */
export type SceneTimeOfDay = 'day' | 'night' | 'dawn' | 'dusk'

/** 场景地点名上限。 */
export const MAX_SCENE_LOCATION_LENGTH = 40

/** 一场戏的出场角色上限。 */
export const MAX_SCENE_CHARACTERS = 12

/** 单个角色名上限。 */
export const MAX_SCENE_CHARACTER_LENGTH = 20

/**
 * 场次标头：内外景 / 地点 / 日夜。
 *
 * 日夜与内外景是**场次属性**，不是镜头属性：写在分段上，镜头自然继承，
 * 不用每个镜头重复同一地点日夜。旧数据没有该字段，按「未标场次」处理。
 */
export interface SceneHeading {
  /** 内景 / 外景 / 内外景（门内外同框）。 */
  readonly intExt?: SceneIntExt
  /** 具体地点：天台、家宴厅、地下车库。 */
  readonly location?: string
  /** 时间：日 / 夜 / 黎明 / 黄昏。 */
  readonly timeOfDay?: SceneTimeOfDay
}

/** 分镜结构化元数据（景别 / 光照 / 对白 / 音效 / 运镜）单项上限。 */
export const MAX_SHOT_META_LENGTH = 500

/** 集内顺序号从 1 起。 */
export const FIRST_ORDER = 1

/** 集号从 0 起：第 0 集是新建剧集的第一集，用户不填就按 0、1、2… 递增。 */
export const FIRST_EPISODE_NO = 0

/** 集号上限（只防手滑，不参与排序语义）。 */
export const MAX_EPISODE_NO = 9999

/** 本集独立的剧本。 */
export interface EpisodeScript {
  readonly text: string
  readonly updatedAt: string
}

/** 集对剧集资源库的引用（只存 id，不复制素材本体）。 */
export interface EpisodeResourceRef {
  readonly resourceId: string
  readonly category: EpisodeRefCategory
  readonly order: number
}

/** 集对全局素材库的引用（只存 id）。 */
export interface EpisodeAssetRef {
  readonly assetId: string
  readonly category: EpisodeRefCategory
  readonly order: number
}

/** 分段 / 分镜里的引用项；`order` 与正文里的 `[@n]` 一一对应。 */
export interface SegmentRef {
  readonly kind: 'resource' | 'asset'
  readonly id: string
  readonly order: number
}

/**
 * 分集表卡片：先定表、人可改、再展开正文（`链路见分集表与节奏体检详细设计`）。
 *
 * 这些字段以前只作为一段自由文本塞在 `remark` 里，模型给得出、界面改不了、也导不出；
 * 卡片化之后每个字段独立、可校验、可导出，缺省字段不写盘（旧数据零迁移）。
 * 字段命名沿用编剧骨架的 `hook / conflict / payoff`，不另设同义别名。
 */
export interface EpisodePlanCard {
  /** 一句话梗概（本集讲什么）；有卡片就必须非空。 */
  readonly logline: string
  /** 本集目标：主角这一集想得到什么。 */
  readonly goal?: string
  /** 核心矛盾 / 阻碍：谁 / 什么挡在前面。 */
  readonly conflict?: string
  /** 爽点兑现 / 反转：本集情绪转向或打脸节点。 */
  readonly payoff?: string
  /** 集尾钩子：本集最后一拍留下的悬念。 */
  readonly hook?: string
  /** 是否付费卡点集。 */
  readonly paywall?: boolean
}

/**
 * 一次分镜重拍留下的产物（`P0-4`）。
 *
 * `taskId` 同时是幂等键：异步视频在轮询里可能多次被看到成功，登记 take 时按它去重，
 * 不会每 2 秒往镜头里塞一条。
 */
export interface ShotTake {
  readonly id: string
  readonly kind: 'image' | 'video'
  /** 宿主 outputs 里的文件路径（与时间轴 `clip.assetPath` 同口径）。 */
  readonly assetPath: string
  readonly createdAt: string
  readonly prompt?: string
  readonly model?: string
  readonly taskId?: string
}

/** 一个镜头最多保留多少个 take；超出后丢最旧的，避免剧本无限膨胀。 */
export const MAX_SHOT_TAKES = 20

/** 一秒关键帧：只存提示词，图片由用户/下游按需生成，不在这里假装有图。 */
export interface ShotFrame {
  readonly second: number
  readonly framePrompt: string
  readonly imageUrl?: string
  readonly manualEdited?: boolean
}

/**
 * 站位布局：场景相对方位（不是画面左右——机位一换左右就翻）。
 * 全部可选，剧本没写就留空，程序不编造。
 */
export interface StageLayout {
  /** 站在哪件剧本里出现的物件旁（如「长桌」「门口」）。 */
  readonly anchor?: string
  /** 那件东西的哪一侧（如「靠门一侧」「北侧」）。 */
  readonly side?: string
  /** 姿态：坐 / 站 / 靠 / 跪。 */
  readonly posture?: string
  /** 面朝谁或哪（如「面朝林夏」「朝向门口」）。 */
  readonly facing?: string
  /** 镜内走位（如「从桌边起身走向门口」）。 */
  readonly move?: string
}

/** 分镜的节奏角色：结构化的短剧节奏标记，与提示词文本解耦。 */
export type BeatTag = 'hook' | 'suspense' | 'twist' | 'close'

/** 一镜认领的节拍：动作或台词，以及它占用的秒数（逐秒帧的单一真源）。 */
export interface ShotBeat {
  readonly kind: 'action' | 'dialogue'
  readonly text: string
  readonly sec: number
}

/** 一个分镜镜头。 */
export interface ShotRecord {
  readonly id: string
  readonly order: number
  readonly durationSec: number
  readonly imagePrompt: string
  readonly videoPrompt: string
  readonly imageModel?: string
  readonly videoModel?: string
  /** 本镜视频分辨率；未设时跟随分段/默认模型。 */
  readonly videoResolution?: string
  readonly refs: readonly SegmentRef[]
  /** 以下五个字段来自 LiblibTV 分镜表：按镜头拆开记，缺省为空，老数据原样可用。 */
  readonly shotSize?: string
  /** 机位角度：平视 / 俯拍 / 仰拍 / 过肩等；旧数据没有该字段，空则不进提示词。 */
  readonly angle?: string
  readonly lighting?: string
  /** 说话人（对白结构化）：与 `dialogue` 配套，配音行优先用它；旧数据没有该字段。 */
  readonly speaker?: string
  readonly dialogue?: string
  readonly sound?: string
  readonly camera?: string
  /** 节奏标记：本镜在短剧节奏里的角色（钩子/悬念/反转/收束）；旧镜头没有该字段。 */
  readonly beatTag?: BeatTag
  /** 角色站位：本镜内角色的画面位置与朝向（静态布局）。 */
  readonly blocking?: string
  /** 角色轨迹：本镜内角色的移动路径（随时间的走位）。 */
  readonly trajectory?: string
  /** 结构化站位源数据：由它程序拼出 blocking / trajectory，用户手改文本优先；老数据没有该字段。 */
  readonly stage?: StageLayout
  /** 站位（P2）：角色位置 / 朝向 / 多角色关系，短文本，进最终提示词；旧数据没有该字段。 */
  /** 合成后的最终提示词：由结构化字段 + 逐秒帧 + 两段提示词拼出，界面不再露出，供下游视频节点用。 */
  readonly finalPrompt?: string
  /** 逐秒关键帧（1..durationSec）：自动生成但手改永久保留。 */
  readonly frames?: readonly ShotFrame[]
  readonly framesSource?: 'llm' | 'rule' | 'manual'
  /** 分镜规划阶段按秒认领的节拍（含对白）；逐秒帧由它确定性展开，避免二次派生。 */
  readonly beats?: readonly ShotBeat[]
  /** 结构化拼接后的可微调补充，取代随意的长文本输入。 */
  readonly promptMicroEdit?: string
  /** 重拍产物（旧镜头没有，按「无」处理）；最新一条在末尾。 */
  readonly takes?: readonly ShotTake[]
  /** 当前选用的 take id；指向不存在的 take 时按最新一条处理。 */
  readonly activeTakeId?: string
}

/** 一个分段对应的一组分镜。 */
export interface StoryboardRecord {
  readonly schemaVersion: number
  readonly id: string
  readonly episodeId: string
  readonly segmentId: string
  readonly skillId?: string
  /** 多技能叠加：本次拆镜实际注入的技能 id（第一条为主），缺省看 `skillId`。 */
  readonly skillIds?: readonly string[]
  /** 合成正文的 sha256 摘要，便于复现；旧记录没有该字段。 */
  readonly skillDigest?: string
  readonly shots: readonly ShotRecord[]
  readonly updatedAt: string
}

/** 一条带时长的提示词。 */
export interface SegmentRecord {
  readonly id: string
  readonly episodeId: string
  readonly order: number
  readonly durationSec: number
  readonly promptText: string
  /** 场次标头（内外景 / 地点 / 日夜）；旧数据没有该字段。镜头继承，不逐镜重复。 */
  readonly sceneHeading?: SceneHeading
  /** 本场出场角色名；旧数据没有该字段。 */
  readonly charactersPresent?: readonly string[]
  /** 本场引用到的已登记场景标准名（规划阶段从场景清单封闭选择）；旧数据没有该字段。 */
  readonly scenesPresent?: readonly string[]
  readonly imageModel?: string
  readonly videoModel?: string
  /** 段级视频分辨率；镜头未单独设置时用它。 */
  readonly videoResolution?: string
  /** 段级文本模型（`provider::model`）：拆本段分镜时调用它；空/缺省走规则。 */
  readonly textModel?: string
  readonly skillId?: string
  /** 多技能叠加：本次拆段实际注入的技能 id（第一条为主），缺省看 `skillId`。 */
  readonly skillIds?: readonly string[]
  /** 合成正文的 sha256 摘要，便于复现；旧记录没有该字段。 */
  readonly skillDigest?: string
  readonly refs: readonly SegmentRef[]
  readonly storyboardId?: string
}

/** 一集：剧本、分段、分镜与两类引用的容器。 */
export interface EpisodeRecord {
  readonly schemaVersion: number
  readonly id: string
  readonly projectId: string
  readonly no: number
  readonly title: string
  readonly remark?: string
  /** 分集表卡片：先定表、人可改、再展开正文；旧数据没有该字段。 */
  readonly card?: EpisodePlanCard
  readonly script: EpisodeScript
  readonly segments: readonly SegmentRecord[]
  readonly storyboards: readonly StoryboardRecord[]
  readonly resourceRefs: readonly EpisodeResourceRef[]
  readonly assetRefs: readonly EpisodeAssetRef[]
  readonly createdAt: string
  readonly updatedAt: string
}

/** 建集时的可选输入。 */
export interface EpisodeInput {
  readonly title?: unknown
  readonly no?: unknown
  /** 分集表卡片；缺省表示没有卡。 */
  readonly card?: unknown
}

/** 建分段时的可选输入。 */
export interface SegmentInput {
  readonly promptText?: unknown
  /** 场次标头：`{intExt,location,timeOfDay}`；缺省表示未标场次。 */
  readonly sceneHeading?: unknown
  /** 本场出场角色名数组；缺省表示未标。 */
  readonly charactersPresent?: unknown
  /** 本场引用到的场景标准名数组；缺省表示未标。 */
  readonly scenesPresent?: unknown
  readonly durationSec?: unknown
  readonly order?: unknown
  readonly imageModel?: unknown
  readonly videoModel?: unknown
  readonly videoResolution?: unknown
  readonly textModel?: unknown
  readonly skillId?: unknown
  readonly skillIds?: unknown
  readonly skillDigest?: unknown
  readonly refs?: unknown
}

/** 改分段的可选字段。 */
export interface SegmentPatch extends SegmentInput {
  readonly episodeId?: string
}

/** 改集的可选字段；`script` 可以是正文，也可以是首轮解析出的对象。 */
export interface EpisodePatch {
  /** 集号：可改，改完按剧集内唯一校验。 */
  readonly no?: unknown
  readonly title?: unknown
  readonly remark?: unknown
  /** 分集表卡片：传 `null` 表示清空，不传表示不动。 */
  readonly card?: unknown
  readonly script?: unknown
}

/** 集级引用的四类动作。 */
export type EpisodeRefAction = 'list' | 'add' | 'remove' | 'move'

/** 集级引用动作的入参（资源库与素材库共用）。 */
export interface EpisodeRefInput {
  readonly resourceId?: unknown
  readonly assetId?: unknown
  readonly category?: unknown
  readonly order?: unknown
}

/** 写分镜的入参；`id` 缺省表示新建。 */
export interface StoryboardInput {
  readonly id?: string
  readonly episodeId?: string
  readonly segmentId: string
  readonly skillId?: unknown
  readonly skillIds?: unknown
  readonly skillDigest?: unknown
  readonly shots: unknown
}

/**
 * 校验集标题。
 * @param value - 原始输入；缺省时按集号生成默认标题。
 * @param no - 集号（0 起），默认标题按界面口径显示 no+1。
 * @returns 去空白后的标题。
 * @throws {Error} 非字符串、为空或超长时。
 */
export function normalizeEpisodeTitle(value: unknown, no: number): string {
  if (value === undefined || value === null || value === '') return `第${no + 1}集`
  if (typeof value !== 'string') throw new Error('集标题必须是字符串')
  const title = value.trim()
  if (title === '') return `第${no + 1}集`
  if (title.length > MAX_EPISODE_TITLE_LENGTH) {
    throw new Error(`集标题最多 ${MAX_EPISODE_TITLE_LENGTH} 个字符（收到 ${title.length}）`)
  }
  return title
}

/**
 * 校验集号。
 * @param value - 原始输入；缺省时用调用方算出的下一个集号。
 * @param fallback - 缺省值。
 * @returns 0–{@link MAX_EPISODE_NO} 的整数集号。
 * @throws {Error} 非整数或越界时。
 */
export function normalizeEpisodeNo(value: unknown, fallback: number): number {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < FIRST_EPISODE_NO) {
    throw new Error(`集号必须是 0–${MAX_EPISODE_NO} 的整数`)
  }
  if (value > MAX_EPISODE_NO) throw new Error(`集号最大 ${MAX_EPISODE_NO}（收到 ${value}）`)
  return value
}

/**
 * 校验分段时长。
 * @param value - 原始输入；缺省时用默认 30 秒。
 * @returns 1–180 的整数秒。
 * @throws {Error} 非数字或越界时（越界一律拒，不做静默截断）。
 */
export function normalizeSegmentDuration(value: unknown): number {
  if (value === undefined || value === null) return SEGMENT_DURATION_PRESETS[0]!
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('分段时长必须是数字')
  const seconds = Math.round(value)
  if (seconds < MIN_SEGMENT_DURATION_SEC || seconds > MAX_SEGMENT_DURATION_SEC) {
    throw new Error(`分段时长必须在 ${MIN_SEGMENT_DURATION_SEC}–${MAX_SEGMENT_DURATION_SEC} 秒之间`)
  }
  return seconds
}

/**
 * 校验剧本正文。
 * @param value - 原始输入。
 * @returns 正文。
 * @throws {Error} 非字符串或超长时。
 */
export function normalizeScriptText(value: unknown): string {
  if (typeof value !== 'string') throw new Error('剧本正文必须是字符串')
  if (value.length > MAX_SCRIPT_LENGTH) {
    throw new Error(`剧本正文最多 ${MAX_SCRIPT_LENGTH} 个字符（收到 ${value.length}）`)
  }
  return value
}

/**
 * 校验备注。
 * @param value - 原始输入；空串表示清空备注。
 * @returns 去空白后的备注，空串返回 undefined。
 * @throws {Error} 非字符串或超长时。
 */
export function normalizeRemark(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error('集备注必须是字符串')
  const remark = value.trim()
  if (remark === '') return undefined
  if (remark.length > MAX_EPISODE_REMARK_LENGTH) {
    throw new Error(`集备注最多 ${MAX_EPISODE_REMARK_LENGTH} 个字符（收到 ${remark.length}）`)
  }
  return remark
}

/**
 * 校验分集表卡片。
 *
 * 规则（与详细设计 3.1 一致）：
 * - `undefined / null` → 返回 `undefined`（调用方按「没有卡 / 清空卡」处理）；
 * - 有卡就必须有非空 `logline`，其余文本字段空白即省略，不写空串占位；
 * - 单字段 `trim()` 后超 {@link MAX_EPISODE_CARD_FIELD} 拒收，不静默截断；
 * - `paywall` 只收布尔（缺省视为不标记），未知键一律忽略。
 * @param value - 原始输入。
 * @returns 归一化后的卡片；入参为空表示没有卡。
 * @throws {Error} 不是对象、`logline` 为空、文本字段非字符串 / 超长、`paywall` 非布尔时。
 */
export function normalizeEpisodeCard(value: unknown): EpisodePlanCard | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('分集表必须是对象')
  const record = value as Record<string, unknown>
  const logline = readCardText(record['logline'], 'logline')
  if (logline === undefined) throw new Error('分集表的一句话梗概不能为空')
  const card: { logline: string, goal?: string, conflict?: string, payoff?: string, hook?: string, paywall?: boolean } = { logline }
  for (const field of EPISODE_CARD_FIELDS) {
    if (field === 'logline') continue
    const text = readCardText(record[field], field)
    if (text !== undefined) card[field] = text
  }
  const paywall = record['paywall']
  if (paywall !== undefined && paywall !== null) {
    if (typeof paywall !== 'boolean') throw new Error('分集表的 paywall 必须是布尔值')
    if (paywall) card.paywall = true
  }
  return card
}

/**
 * 读一个分集表文本字段：缺省 / 空白 → undefined，超长拒收。
 * @param value - 原始值。
 * @param field - 字段名（报错文案用）。
 * @returns 去空白后的文本。
 * @throws {Error} 非字符串或超长时。
 */
function readCardText(value: unknown, field: EpisodeCardField): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error(`分集表${EPISODE_CARD_FIELD_LABELS[field]}必须是字符串`)
  const text = value.trim()
  if (text === '') return undefined
  if (text.length > MAX_EPISODE_CARD_FIELD) {
    throw new Error(`分集表字段「${EPISODE_CARD_FIELD_LABELS[field]}」最多 ${MAX_EPISODE_CARD_FIELD} 个字符（收到 ${text.length}）`)
  }
  return text
}

/**
 * 校验一条可选的模型 / 技能 id。
 * @param value - 原始输入；空串表示「跟随默认」。
 * @returns 去空白后的 id，空串返回 undefined。
 * @throws {Error} 非字符串时。
 */
export function normalizeOptionalId(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error(`${label}必须是字符串`)
  const id = value.trim()
  return id === '' ? undefined : id
}

/**
 * 校验提示词正文。
 * @param value - 原始输入。
 * @returns 正文（允许为空）。
 * @throws {Error} 非字符串或超长时。
 */
export function normalizePromptText(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new Error('提示词正文必须是字符串')
  if (value.length > MAX_SEGMENT_PROMPT_LENGTH) {
    throw new Error(`提示词最多 ${MAX_SEGMENT_PROMPT_LENGTH} 个字符（收到 ${value.length}）`)
  }
  return value
}

/** 内外景别名：兼容模型写中文或大小写，收到就归一。 */
const SCENE_INT_EXT_ALIASES: Readonly<Record<string, SceneIntExt>> = {
  int: 'int', interior: 'int', '内景': 'int', '内': 'int',
  ext: 'ext', exterior: 'ext', '外景': 'ext', '外': 'ext',
  'int-ext': 'int-ext', 'int/ext': 'int-ext', '内外景': 'int-ext', '内外': 'int-ext',
}

/** 日夜别名。 */
const SCENE_TIME_ALIASES: Readonly<Record<string, SceneTimeOfDay>> = {
  day: 'day', '日': 'day', '白天': 'day',
  night: 'night', '夜': 'night', '夜晚': 'night',
  dawn: 'dawn', '黎明': 'dawn', '清晨': 'dawn',
  dusk: 'dusk', '黄昏': 'dusk', '傍晚': 'dusk',
}

/**
 * 校验场次标头。
 *
 * 三个字段都可选：空串 / 缺省即不写；整条都空返回 `undefined`（未标场次）。
 * 内外景与日夜接受常见别名（`内景 / 外景 / 内外景`、`日 / 夜 / 黎明 / 黄昏`）并归一成英文枚举。
 * @param value - 原始输入。
 * @returns 归一化后的标头；未标场次返回 undefined。
 * @throws {Error} 非对象、枚举不认识、地点超长时。
 */
export function normalizeSceneHeading(value: unknown): SceneHeading | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('场次标头必须是对象')
  const record = value as Record<string, unknown>
  const heading: { intExt?: SceneIntExt, location?: string, timeOfDay?: SceneTimeOfDay } = {}
  const intExtRaw = record['intExt']
  if (intExtRaw !== undefined && intExtRaw !== null && intExtRaw !== '') {
    if (typeof intExtRaw !== 'string') throw new Error('场次内外景必须是字符串')
    const intExt = SCENE_INT_EXT_ALIASES[intExtRaw.trim().toLowerCase()]
    if (intExt === undefined) throw new Error('场次内外景只能是 int / ext / int-ext（或内景 / 外景 / 内外景）')
    heading.intExt = intExt
  }
  const locationRaw = record['location']
  if (locationRaw !== undefined && locationRaw !== null) {
    if (typeof locationRaw !== 'string') throw new Error('场次地点必须是字符串')
    const location = locationRaw.trim()
    if (location !== '') {
      if (location.length > MAX_SCENE_LOCATION_LENGTH) {
        throw new Error(`场次地点最多 ${MAX_SCENE_LOCATION_LENGTH} 个字符（收到 ${location.length}）`)
      }
      heading.location = location
    }
  }
  const timeRaw = record['timeOfDay']
  if (timeRaw !== undefined && timeRaw !== null && timeRaw !== '') {
    if (typeof timeRaw !== 'string') throw new Error('场次日夜必须是字符串')
    const timeOfDay = SCENE_TIME_ALIASES[timeRaw.trim().toLowerCase()]
    if (timeOfDay === undefined) throw new Error('场次日夜只能是 day / night / dawn / dusk（或日 / 夜 / 黎明 / 黄昏）')
    heading.timeOfDay = timeOfDay
  }
  return Object.keys(heading).length === 0 ? undefined : heading
}

/**
 * 校验出场角色名。
 * @param value - 原始输入（字符串数组）。
 * @returns 去空白、去重后的名字；空数组返回 undefined（未标）。
 * @throws {Error} 非数组、单项非字符串 / 超长、超过 {@link MAX_SCENE_CHARACTERS} 个时。
 */
export function normalizeCharactersPresent(value: unknown): readonly string[] | undefined {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) throw new Error('出场角色必须是数组')
  const names: string[] = []
  for (const item of value) {
    if (item === undefined || item === null || item === '') continue
    if (typeof item !== 'string') throw new Error('出场角色名必须是字符串')
    const name = item.trim()
    if (name === '' || names.includes(name)) continue
    if (name.length > MAX_SCENE_CHARACTER_LENGTH) {
      throw new Error(`出场角色名最多 ${MAX_SCENE_CHARACTER_LENGTH} 个字符（收到 ${name.length}）`)
    }
    names.push(name)
  }
  if (names.length === 0) return undefined
  if (names.length > MAX_SCENE_CHARACTERS) {
    throw new Error(`一场戏最多 ${MAX_SCENE_CHARACTERS} 个出场角色（收到 ${names.length}）`)
  }
  return names
}

/**
 * 校验本场引用的已登记场景标准名数组；口径与 `normalizeCharactersPresent` 一致（去空白、去重、非法抛错）。
 * @param value - 原始输入（字符串数组）。
 * @returns 去空白、去重后的场景名；空数组返回 undefined（未标）。
 * @throws {Error} 非数组、单项非字符串 / 超长、超过 {@link MAX_SCENE_CHARACTERS} 个时。
 */
export function normalizeScenesPresent(value: unknown): readonly string[] | undefined {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) throw new Error('场景引用必须是数组')
  const names: string[] = []
  for (const item of value) {
    if (item === undefined || item === null || item === '') continue
    if (typeof item !== 'string') throw new Error('场景名必须是字符串')
    const name = item.trim()
    if (name === '' || names.includes(name)) continue
    if (name.length > MAX_SCENE_CHARACTER_LENGTH) {
      throw new Error(`场景名最多 ${MAX_SCENE_CHARACTER_LENGTH} 个字符（收到 ${name.length}）`)
    }
    names.push(name)
  }
  if (names.length === 0) return undefined
  if (names.length > MAX_SCENE_CHARACTERS) {
    throw new Error(`一场戏最多 ${MAX_SCENE_CHARACTERS} 个场景引用（收到 ${names.length}）`)
  }
  return names
}

/**
 * 校验分镜结构化元数据（景别 / 光照 / 对白 / 音效 / 运镜）。
 *
 * 缺省返回空串，超长或非字符串一律拒绝——和分镜其它字段一样不做静默截断。
 * @param value - 原始输入。
 * @param label - 出错信息里的字段名。
 * @returns 去空白后的文本。
 * @throws {Error} 非字符串或超长时。
 */
export function normalizeShotMeta(value: unknown, label: string): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new Error(`${label}必须是字符串`)
  const text = value.trim()
  if (text.length > MAX_SHOT_META_LENGTH) {
    throw new Error(`${label}最多 ${MAX_SHOT_META_LENGTH} 个字符（收到 ${text.length}）`)
  }
  return text
}

/**
 * 校验引用分类。
 * @param value - 原始输入；缺省落到「未分组」。
 * @returns 固定分类之一。
 * @throws {Error} 不在白名单时。
 */
export function normalizeEpisodeRefCategory(value: unknown): EpisodeRefCategory {
  if (value === undefined || value === null || value === '') return DEFAULT_EPISODE_REF_CATEGORY
  if (typeof value !== 'string') throw new Error('引用分类必须是字符串')
  const category = EPISODE_REF_CATEGORIES.find(candidate => candidate === value)
  if (category === undefined) {
    throw new Error(`引用分类必须是 ${EPISODE_REF_CATEGORIES.join('/')} 之一`)
  }
  return category
}

/**
 * 校验引用项数组；按 `order` 排序后重排为 1..n，保证正文 `[@n]` 连续。
 * @param value - 原始输入；缺省表示无引用。
 * @returns 规范化后的引用项。
 * @throws {Error} 结构不合法时。
 */
export function normalizeSegmentRefs(value: unknown): SegmentRef[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error('refs 必须是数组')
  const refs = value.map((raw, index) => {
    if (typeof raw !== 'object' || raw === null) throw new Error(`refs[${index}] 必须是对象`)
    const entry = raw as Record<string, unknown>
    if (entry.kind !== 'resource' && entry.kind !== 'asset') throw new Error(`refs[${index}].kind 必须是 resource 或 asset`)
    const kind: SegmentRef['kind'] = entry.kind === 'resource' ? 'resource' : 'asset'
    if (typeof entry.id !== 'string' || entry.id.trim() === '') throw new Error(`refs[${index}].id 必须是非空字符串`)
    const order = typeof entry.order === 'number' && Number.isInteger(entry.order) && entry.order >= FIRST_ORDER
      ? entry.order
      : FIRST_ORDER
    return { kind, id: entry.id.trim(), order }
  })
  return refs
    .sort((left, right) => left.order - right.order)
    .map((ref, index) => ({ ...ref, order: index + FIRST_ORDER }))
}

/**
 * 校验分镜镜头数组；同样按 order 重排为 1..n。
 * @param value - 原始输入。
 * @returns 规范化后的镜头。
 * @throws {Error} 结构不合法时。
 */
/**
 * 校验一个镜头的 take 列表（`P0-4`）。
 *
 * 严格但加法：老镜头没有 `takes` 就返回空数组；格式错了直接拒绝，不静默丢字段——
 * 重拍记录一旦被悄悄丢掉，用户会看到「明明生成过却不能切回旧 take」。
 */
function normalizeShotTakes(value: unknown): ShotTake[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error('镜头 takes 必须是数组')
  if (value.length > MAX_SHOT_TAKES) throw new Error(`镜头 takes 最多 ${MAX_SHOT_TAKES} 条`)
  return value.map((raw, index) => {
    if (typeof raw !== 'object' || raw === null) throw new Error(`takes[${index}] 必须是对象`)
    const entry = raw as Record<string, unknown>
    const id = typeof entry.id === 'string' && entry.id.trim() !== '' ? entry.id.trim() : newWorkbenchId('take')
    const assetPath = typeof entry.assetPath === 'string' ? entry.assetPath.trim() : ''
    if (assetPath === '') throw new Error(`takes[${index}].assetPath 不能为空`)
    if (entry.kind !== 'image' && entry.kind !== 'video') throw new Error(`takes[${index}].kind 必须是 image 或 video`)
    const createdAt = typeof entry.createdAt === 'string' && entry.createdAt.trim() !== ''
      ? entry.createdAt.trim()
      : new Date().toISOString()
    const prompt = normalizeOptionalId(entry.prompt, `takes[${index}].prompt`)
    const model = normalizeOptionalId(entry.model, `takes[${index}].model`)
    const taskId = normalizeOptionalId(entry.taskId, `takes[${index}].taskId`)
    return {
      id, kind: entry.kind, assetPath, createdAt,
      ...prompt === undefined ? {} : { prompt },
      ...model === undefined ? {} : { model },
      ...taskId === undefined ? {} : { taskId },
    }
  })
}

/** 逐秒帧上限：镜头时长上限 30s，留一点余量挡住畸形载荷。 */
export const MAX_SHOT_FRAMES = 30
/** 单帧提示词上限；规则 / 模型生成时必须主动收敛到这个长度，否则整镜保存直接失败。 */
export const MAX_FRAME_PROMPT_LENGTH = 800

/**
 * 校验分镜节拍：kind / text / sec 都合法才收，任何一条坏掉就整镜忽略（回落 beats 缺省）。
 * 只做结构校验，不强行要求 sec 之和等于 durationSec——展开时按秒裁剪 / 兜底即可，
 * 这样老数据或模型偶发偏差不会让整镜落库失败。
 */
export function normalizeShotBeats(value: unknown): ShotBeat[] {
  if (!Array.isArray(value) || value.length === 0) return []
  const beats: ShotBeat[] = []
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null) return []
    const entry = raw as Record<string, unknown>
    if (entry.kind !== 'action' && entry.kind !== 'dialogue') return []
    if (typeof entry.text !== 'string' || entry.text.trim() === '') return []
    if (typeof entry.sec !== 'number' || !Number.isInteger(entry.sec) || entry.sec < 1 || entry.sec > 30) return []
    beats.push({ kind: entry.kind, text: entry.text.trim(), sec: entry.sec })
  }
  return beats
}

/**
 * 校验逐秒关键帧：秒数必须在 1..durationSec 内且不重复。
 * 老镜头没有 frames 时返回空数组，由界面按需生成；不在这里凭空补提示词。
 */
export function normalizeShotFrames(value: unknown, durationSec: number): ShotFrame[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error('镜头逐秒关键帧必须是数组')
  if (value.length > MAX_SHOT_FRAMES) throw new Error(`镜头逐秒关键帧最多 ${MAX_SHOT_FRAMES} 条`)
  const seen = new Set<number>()
  return value.map((raw, index) => {
    if (typeof raw !== 'object' || raw === null) throw new Error(`逐秒关键帧[${index}] 必须是对象`)
    const entry = raw as Record<string, unknown>
    if (typeof entry.second !== 'number' || !Number.isInteger(entry.second)
      || entry.second < 1 || entry.second > durationSec) {
      throw new Error(`逐秒关键帧[${index}].second 必须是 1..${durationSec} 的整数`)
    }
    if (seen.has(entry.second)) throw new Error(`逐秒关键帧 second ${entry.second} 重复`)
    seen.add(entry.second)
    if (typeof entry.framePrompt !== 'string') throw new Error(`逐秒关键帧[${index}].framePrompt 必须是字符串`)
    const framePrompt = entry.framePrompt.trim()
    if (framePrompt.length > MAX_FRAME_PROMPT_LENGTH) {
      throw new Error(`逐秒关键帧[${index}].framePrompt 最多 ${MAX_FRAME_PROMPT_LENGTH} 个字符`)
    }
    const imageUrl = typeof entry.imageUrl === 'string' ? entry.imageUrl.trim() : ''
    return {
      second: entry.second, framePrompt,
      ...imageUrl === '' ? {} : { imageUrl },
      ...entry.manualEdited === true ? { manualEdited: true } : {},
    }
  }).sort((left, right) => left.second - right.second)
}

export function normalizeShots(value: unknown): ShotRecord[] {
  if (!Array.isArray(value)) throw new Error('shots 必须是数组')
  const shots = value.map((raw, index) => {
    if (typeof raw !== 'object' || raw === null) throw new Error(`shots[${index}] 必须是对象`)
    const entry = raw as Record<string, unknown>
    const id = typeof entry.id === 'string' && entry.id.trim() !== '' ? entry.id.trim() : newWorkbenchId('shot')
    const order = typeof entry.order === 'number' && Number.isInteger(entry.order) && entry.order >= FIRST_ORDER
      ? entry.order
      : index + FIRST_ORDER
    const imageModel = normalizeOptionalId(entry.imageModel, '镜头图片模型')
    const videoModel = normalizeOptionalId(entry.videoModel, '镜头视频模型')
    const videoResolution = normalizeOptionalId(entry.videoResolution, '镜头视频分辨率')
    const shotSize = normalizeShotMeta(entry.shotSize, '景别')
    const angle = normalizeShotMeta(entry.angle, '机位角度')
    const lighting = normalizeShotMeta(entry.lighting, '光照氛围')
    const speaker = normalizeShotMeta(entry.speaker, '说话人')
    const dialogue = normalizeShotMeta(entry.dialogue, '对白/旁白')
    const sound = normalizeShotMeta(entry.sound, '音效')
    const camera = normalizeShotMeta(entry.camera, '运镜')
    const blocking = normalizeShotMeta(entry.blocking, '角色站位')
    const trajectory = normalizeShotMeta(entry.trajectory, '角色轨迹')
    // 结构化站位源数据：只收对象里的五个已知字符串字段，非法类型当作没有。
    const rawStage = entry.stage
    const stage: StageLayout | undefined = rawStage !== null && typeof rawStage === 'object' && !Array.isArray(rawStage)
      ? Object.fromEntries(
        ['anchor', 'side', 'posture', 'facing', 'move']
          .map(key => [key, normalizeShotMeta((rawStage as Record<string, unknown>)[key], key)])
          .filter(([, text]) => (text as string) !== ''),
      ) as StageLayout
      : undefined
    const finalPrompt = normalizePromptText(entry.finalPrompt)
    const durationSec = normalizeSegmentDuration(entry.durationSec)
    const frames = normalizeShotFrames(entry.frames, durationSec)
    const beats = normalizeShotBeats(entry.beats)
    const framesSource: ShotRecord['framesSource'] =
      entry.framesSource === 'llm' || entry.framesSource === 'rule' || entry.framesSource === 'manual'
        ? entry.framesSource : undefined
    const promptMicroEdit = normalizePromptText(entry.promptMicroEdit)
    const takes = normalizeShotTakes(entry.takes)
    const activeTakeId = normalizeOptionalId(entry.activeTakeId, '当前 take')
    return {
      id,
      order,
      durationSec,
      imagePrompt: normalizePromptText(entry.imagePrompt),
      videoPrompt: normalizePromptText(entry.videoPrompt),
      ...imageModel === undefined ? {} : { imageModel },
      ...videoModel === undefined ? {} : { videoModel },
      ...videoResolution === undefined ? {} : { videoResolution },
      refs: normalizeSegmentRefs(entry.refs),
      ...shotSize === '' ? {} : { shotSize },
      ...angle === '' ? {} : { angle },
      ...lighting === '' ? {} : { lighting },
      ...speaker === '' ? {} : { speaker },
      ...dialogue === '' ? {} : { dialogue },
      ...sound === '' ? {} : { sound },
      ...camera === '' ? {} : { camera },
      ...blocking === '' ? {} : { blocking },
      ...trajectory === '' ? {} : { trajectory },
      ...stage === undefined || Object.keys(stage).length === 0 ? {} : { stage },
      ...finalPrompt === '' ? {} : { finalPrompt },
      ...frames.length === 0 ? {} : { frames },
      ...framesSource === undefined ? {} : { framesSource },
      ...beats.length === 0 ? {} : { beats },
      ...promptMicroEdit === '' ? {} : { promptMicroEdit },
      ...takes.length === 0 ? {} : { takes },
      // 指向不存在的 take 时宁可当「无选择」（界面走最新一条），不把脏 id 落库
      ...activeTakeId === undefined || !takes.some(take => take.id === activeTakeId) ? {} : { activeTakeId },
    }
  })
  return shots
    .sort((left, right) => left.order - right.order)
    .map((shot, index) => ({ ...shot, order: index + FIRST_ORDER }))
}

/**
 * 本集总时长：所有分段时长之和。
 * @param segments - 分段列表。
 * @returns 秒数。
 */
/**
 * 一集所有分段的设定时长之和（秒）。
 *
 * @param segments - 分段列表。
 * @param activeSegmentIds - 可选：只统计这些段（有镜头的段）。空段（0 镜）不计入，
 *   因为成片里不会有它的画面，把它算进去会让顶部「总时长」和时间轴 / 成片对不上。
 *   不传时保持旧行为（全量累加），供尚无分镜信息的调用方使用。
 */
export function episodeDurationSec(
  segments: readonly SegmentRecord[],
  activeSegmentIds?: ReadonlySet<string>,
): number {
  return segments.reduce(
    (total, segment) => total + (activeSegmentIds === undefined || activeSegmentIds.has(segment.id) ? segment.durationSec : 0),
    0,
  )
}

/** 一组分镜的时长之和。 */
export function shotsDurationSec(shots: readonly ShotRecord[]): number {
  return shots.reduce((total, shot) => total + shot.durationSec, 0)
}

/** `composeFinalPrompt` 的字段名；由界面按当前语言传入，数据层不内置部署文案。 */
export interface FinalPromptLabels {
  readonly shotSize: string
  /** 可选：机位角度；老数据没有该标签时合成结果逐字节不变。 */
  readonly angle?: string
  readonly lighting: string
  readonly dialogue: string
  readonly sound: string
  readonly camera: string
  readonly blocking: string
  readonly trajectory: string
  readonly imagePrompt: string
  readonly videoPrompt: string
  /** 可选：站位；老数据没有该字段时合成结果逐字节不变。 */
  /** 可选：逐秒帧与微调补充；老数据没有时合成结果逐字节不变。 */
  readonly frames?: string
  readonly microEdit?: string
}

/** 合成只需要这七个字段，分镜表草案与落库镜头都满足。 */
export interface FinalPromptSource {
  readonly shotSize?: string
  readonly angle?: string
  readonly lighting?: string
  /** 说话人：有值时与对白合成「说话人：台词」一行；老数据没有，合成结果不变。 */
  readonly speaker?: string
  readonly dialogue?: string
  readonly sound?: string
  readonly camera?: string
  readonly blocking?: string
  readonly trajectory?: string
  readonly imagePrompt: string
  readonly videoPrompt: string
  readonly finalPrompt?: string
  readonly frames?: readonly ShotFrame[]
  readonly promptMicroEdit?: string
}

/**
 * 生成路径写最终提示词时用的固定字段名。
 *
 * 这是**送模型的文本**而不是界面文案，所以不跟随界面语言变化：中文短剧模型读中文标签，
 * 也让用户在中英界面下同步到工作流看到同一份提示词。界面手点的「合成」仍用本地化标签。
 */
export const GENERATED_FINAL_PROMPT_LABELS: FinalPromptLabels = {
  shotSize: '景别',
  angle: '机位角度',
  lighting: '光照氛围',
  dialogue: '对白/旁白',
  sound: '音效',
  camera: '运镜',
  blocking: '角色站位',
  trajectory: '角色轨迹',
  imagePrompt: '分镜提示词',
  videoPrompt: '视频提示词',
  frames: '逐秒关键帧',
  microEdit: '补充要求',
}

/**
 * 把一镜的结构化字段与两段提示词拼成「最终提示词」。
 *
 * 纯字符串拼接，不调用模型：用户随时可以一键重算，也可以在结果上继续手改。
 * 空字段整行略过，重复调用结果一致（幂等），不改动原始镜头。
 *
 * @param shot - 当前镜头。
 * @param labels - 各字段名（由调用方按语言提供）。
 * @returns 可直接复制或送生成模型的提示词。
 */
export function composeFinalPrompt(shot: FinalPromptSource, labels: FinalPromptLabels): string {
  const lines: string[] = []
  const append = (label: string, value: string | undefined): void => {
    const text = value?.trim() ?? ''
    if (text !== '') lines.push(`${label}：${text}`)
  }
  append(labels.shotSize, shot.shotSize)
  append(labels.angle ?? '机位角度', shot.angle)
  append(labels.lighting, shot.lighting)
  // 对白结构化：有说话人时合成「林夏：你来了」，没有就与原口径逐字节一致。
  const speaker = shot.speaker?.trim() ?? ''
  const dialogue = shot.dialogue?.trim() ?? ''
  append(labels.dialogue, dialogue === '' ? undefined : speaker === '' ? dialogue : `${speaker}：${dialogue}`)
  append(labels.sound, shot.sound)
  append(labels.camera, shot.camera)
  // 站位 / 轨迹各只合成一次：旧代码这里 append 了两遍（某遍带兜底标签），
  // 传了完整 labels 时提示词里会出现两行「角色站位：…」。保留带兜底的一行。
  append(labels.blocking ?? '站位', shot.blocking)
  append(labels.trajectory ?? '角色轨迹', shot.trajectory)
  append(labels.imagePrompt, shot.imagePrompt)
  append(labels.videoPrompt, shot.videoPrompt)
  if (shot.frames !== undefined && shot.frames.length > 0) {
    const frameText = shot.frames
      .map(frame => `${frame.second}s ${frame.framePrompt}`)
      .join('；')
    append(labels.frames ?? '逐秒关键帧', frameText)
  }
  append(labels.microEdit ?? '补充要求', shot.promptMicroEdit)
  return lines.join('\n')
}

/**
 * 生成路径的统一收尾：模型/规则给了 `finalPrompt` 就照用，否则按固定字段名合成一份。
 * 保证同步到工作流的每一镜都有提示词可用，且用户已经手改过的最终提示词不会被覆盖。
 * @param shot - 生成出来的镜头（可能是尚未落库的草案）。
 * @returns 带最终提示词的镜头。
 */
export function withGeneratedFinalPrompt<T extends FinalPromptSource>(shot: T): T {
  // 宿主旧版本可能落 null（不是 undefined），这里一并按「没有」处理，别让 .trim() 炸掉。
  const existing = typeof shot.finalPrompt === 'string' ? shot.finalPrompt.trim() : ''
  if (existing !== '') return shot
  const composed = composeFinalPrompt(shot, GENERATED_FINAL_PROMPT_LABELS)
  // 30 秒镜头 × 每帧最多 800 字的逐秒关键帧会超过分镜提示词上限（20k）；
  // 自动合成在这里收敛，避免生成整集时因最后一镜超长而全批失败。
  return {
    ...shot,
    finalPrompt: composed.length <= MAX_SEGMENT_PROMPT_LENGTH
      ? composed
      : `${composed.slice(0, MAX_SEGMENT_PROMPT_LENGTH - 1)}…`,
  }
}

/**
 * 生成路径的字段兜底：模型/旧宿主没给的结构化字段，用确定性规则值补上，再补最终提示词。
 *
 * 补法分两类：
 * - 恒可补的默认口径：shotSize / lighting / camera（中景 / 光影统一 / 镜头运动克制）；
 * - 有明确文本信号才补：speaker（对白里的「名字：」前缀）、sound（提示词里的雨/夜/火等环境词）、
 *   trajectory（提示词里的「走向/转身」等动作词）。没有信号就保持空，交给用户填，绝不凭空编造。
 * 用户或模型已经给的值一律不覆盖；没有变化时返回原对象（幂等）。
 */
export function withShotFieldFallback<T extends FinalPromptSource>(shot: T): T {
  const hasText = (value: unknown): value is string =>
    typeof value === 'string' && value.trim() !== ''
  const hasFinal = typeof shot.finalPrompt === 'string' && shot.finalPrompt.trim() !== ''
  const dialogue = typeof shot.dialogue === 'string' ? shot.dialogue : ''
  const hintText = `${typeof shot.imagePrompt === 'string' ? shot.imagePrompt : ''} ${typeof shot.videoPrompt === 'string' ? shot.videoPrompt : ''}`
  const inferredSpeaker = inferSpeaker(dialogue)
  const inferredSound = inferSound(hintText)
  const inferredTrajectory = inferTrajectory(hintText)
  if (hasText(shot.shotSize) && hasText(shot.lighting) && hasText(shot.camera) && hasFinal
    && (hasText(shot.speaker) || inferredSpeaker === undefined)
    && (hasText(shot.sound) || inferredSound === undefined)
    && (hasText(shot.trajectory) || inferredTrajectory === undefined)) {
    return shot
  }
  const filled: FinalPromptSource = {
    ...shot,
    shotSize: hasText(shot.shotSize) ? shot.shotSize : '中景',
    lighting: hasText(shot.lighting) ? shot.lighting : '光影统一',
    camera: hasText(shot.camera) ? shot.camera : '镜头运动克制，画面连贯',
    ...!hasText(shot.speaker) && inferredSpeaker !== undefined ? { speaker: inferredSpeaker } : {},
    ...!hasText(shot.sound) && inferredSound !== undefined ? { sound: inferredSound } : {},
    ...!hasText(shot.trajectory) && inferredTrajectory !== undefined ? { trajectory: inferredTrajectory } : {},
  }
  return withGeneratedFinalPrompt(filled) as T
}

/**
 * 把一段的总秒数分配到N个分镜，保证「每个分镜时长之和 == 段时长」。
 *
 * 用整除 + 余数分摊（余数给靠前的镜头）：例如 5 秒 / 2 镜 → [3, 2]，总和仍是 5。
 * 每镜至少 1 秒，因此当镜头数多于目标秒数时，按每镜 1 秒返回（总和会大于目标）——
 * 这种情况由调用方以「镜头数 × 1 秒」作为可读的最小时长提示。
 *
 * @param totalSec - 段时长（应已在合法区间内）。
 * @param count - 分镜数量。
 * @returns 长度等于 count 的每个分镜时长数组。
 */
export function distributeDurationToShots(totalSec: number, count: number): number[] {
  if (count <= 0) return []
  const requested = Math.max(1, Math.round(Number.isFinite(totalSec) ? totalSec : MIN_SEGMENT_DURATION_SEC))
  // 每镜至少 1 秒：镜头数多于目标秒数时把总量抬到镜头数，避免 0 秒分镜落库失败。
  const total = Math.max(requested, count)
  const base = Math.floor(total / count)
  const remainder = total - base * count
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0))
}

/**
 * 下一个可用顺序号（列表末尾 +1）。
 * @param items - 已有条目。
 * @returns `items.length + 1`。
 */
export function nextOrder(items: readonly { readonly order: number }[]): number {
  return items.length === 0 ? FIRST_ORDER : Math.max(...items.map(item => item.order)) + FIRST_ORDER
}

/**
 * 按给定 id 顺序重排，并重编号 1..n；缺项 / 多项 / 未知 id 一律拒。
 * @param items - 现有条目。
 * @param order - 目标顺序（id 数组）。
 * @param label - 错误信息里的实体名。
 * @returns 重排后的条目。
 * @throws {Error} 顺序数组不完整或含未知 id 时。
 */
export function applyReorder<T extends { readonly id: string }>(items: readonly T[], order: readonly string[], label: string): T[] {
  if (items.length !== order.length) throw new Error(`${label}排序必须包含全部 ${items.length} 项（收到 ${order.length}）`)
  const known = new Set(items.map(item => item.id))
  for (const id of order) if (!known.has(id)) throw new Error(`${label}排序里含有未知 id：${id}`)
  return order.map(id => items.find(item => item.id === id) as T)
}

/**
 * 空集的默认剧本。
 * @param stamp - 创建时间。
 * @returns 剧本记录。
 */
export function emptyScript(stamp: string): EpisodeScript {
  return { text: '', updatedAt: stamp }
}

/**
 * 新建一条分段的默认值。
 * @param episodeId - 所属集。
 * @returns 分段骨架（顺序与时长由调用方覆盖）。
 */
export function emptySegment(episodeId: string): SegmentRecord {
  return {
    id: newWorkbenchId('seg'),
    episodeId,
    order: FIRST_ORDER,
    durationSec: SEGMENT_DURATION_PRESETS[0]!,
    promptText: '',
    refs: [],
  }
}

/**
 * 新建集的骨架（不含时间戳，由 store 填充）。
 * @param projectId - 所属剧集。
 * @param no - 集号。
 * @param title - 已校验的标题。
 * @param stamp - 创建 / 更新时间。
 * @returns 集记录。
 */
export function newEpisode(projectId: string, no: number, title: string, stamp: string): EpisodeRecord {
  return {
    schemaVersion: WORKBENCH_SCHEMA_VERSION,
    id: newWorkbenchId('ep'),
    projectId,
    no,
    title,
    script: emptyScript(stamp),
    segments: [],
    storyboards: [],
    resourceRefs: [],
    assetRefs: [],
    createdAt: stamp,
    updatedAt: stamp,
  }
}
