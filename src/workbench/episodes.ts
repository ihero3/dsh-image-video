/**
 * 剧集（project）下的第二层实体：集（episode）→ 分段（segment）→ 分镜（storyboard / shot）。
 *
 * 边界（与重构任务书一致）：素材库是全局的，集里只存引用 id；剧集资源库按集引用，
 * 同样只存引用，不复制本体。本文件只有纯数据与校验，不碰文件系统。
 */
import { newWorkbenchId, WORKBENCH_SCHEMA_VERSION, type ResourceKind } from './records.ts'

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

/** 剧本正文上限（字符）。 */
export const MAX_SCRIPT_LENGTH = 200_000

/** 一条分段提示词上限。 */
export const MAX_SEGMENT_PROMPT_LENGTH = 20_000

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

/** 一个分镜镜头。 */
export interface ShotRecord {
  readonly id: string
  readonly order: number
  readonly durationSec: number
  readonly imagePrompt: string
  readonly videoPrompt: string
  readonly imageModel?: string
  readonly videoModel?: string
  readonly refs: readonly SegmentRef[]
  /** 以下五个字段来自 LiblibTV 分镜表：按镜头拆开记，缺省为空，老数据原样可用。 */
  readonly shotSize?: string
  readonly lighting?: string
  readonly dialogue?: string
  readonly sound?: string
  readonly camera?: string
  /** 角色站位：本镜内角色的画面位置与朝向（静态布局）。 */
  readonly blocking?: string
  /** 角色轨迹：本镜内角色的移动路径（随时间的走位）。 */
  readonly trajectory?: string
  /** 合成后的最终提示词：由结构化字段 + 逐秒帧 + 两段提示词拼出，界面不再露出，供下游视频节点用。 */
  readonly finalPrompt?: string
  /** 逐秒关键帧（1..durationSec）：自动生成但手改永久保留。 */
  readonly frames?: readonly ShotFrame[]
  readonly framesSource?: 'llm' | 'rule' | 'manual'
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
  readonly imageModel?: string
  readonly videoModel?: string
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
}

/** 建分段时的可选输入。 */
export interface SegmentInput {
  readonly promptText?: unknown
  readonly durationSec?: unknown
  readonly order?: unknown
  readonly imageModel?: unknown
  readonly videoModel?: unknown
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
 * @param no - 集号，用于默认标题。
 * @returns 去空白后的标题。
 * @throws {Error} 非字符串、为空或超长时。
 */
export function normalizeEpisodeTitle(value: unknown, no: number): string {
  if (value === undefined || value === null || value === '') return `第${no}集`
  if (typeof value !== 'string') throw new Error('集标题必须是字符串')
  const title = value.trim()
  if (title === '') return `第${no}集`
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
    const shotSize = normalizeShotMeta(entry.shotSize, '景别')
    const lighting = normalizeShotMeta(entry.lighting, '光照氛围')
    const dialogue = normalizeShotMeta(entry.dialogue, '对白/旁白')
    const sound = normalizeShotMeta(entry.sound, '音效')
    const camera = normalizeShotMeta(entry.camera, '运镜')
    const blocking = normalizeShotMeta(entry.blocking, '角色站位')
    const trajectory = normalizeShotMeta(entry.trajectory, '角色轨迹')
    const finalPrompt = normalizePromptText(entry.finalPrompt)
    const durationSec = normalizeSegmentDuration(entry.durationSec)
    const frames = normalizeShotFrames(entry.frames, durationSec)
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
      refs: normalizeSegmentRefs(entry.refs),
      ...shotSize === '' ? {} : { shotSize },
      ...lighting === '' ? {} : { lighting },
      ...dialogue === '' ? {} : { dialogue },
      ...sound === '' ? {} : { sound },
      ...camera === '' ? {} : { camera },
      ...blocking === '' ? {} : { blocking },
      ...trajectory === '' ? {} : { trajectory },
      ...finalPrompt === '' ? {} : { finalPrompt },
      ...frames.length === 0 ? {} : { frames },
      ...framesSource === undefined ? {} : { framesSource },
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
export function episodeDurationSec(segments: readonly SegmentRecord[]): number {
  return segments.reduce((total, segment) => total + segment.durationSec, 0)
}

/** 一组分镜的时长之和。 */
export function shotsDurationSec(shots: readonly ShotRecord[]): number {
  return shots.reduce((total, shot) => total + shot.durationSec, 0)
}

/** `composeFinalPrompt` 的字段名；由界面按当前语言传入，数据层不内置部署文案。 */
export interface FinalPromptLabels {
  readonly shotSize: string
  readonly lighting: string
  readonly dialogue: string
  readonly sound: string
  readonly camera: string
  readonly blocking: string
  readonly trajectory: string
  readonly imagePrompt: string
  readonly videoPrompt: string
  /** 可选：逐秒帧与微调补充；老数据没有时合成结果逐字节不变。 */
  readonly frames?: string
  readonly microEdit?: string
}

/** 合成只需要这七个字段，分镜表草案与落库镜头都满足。 */
export interface FinalPromptSource {
  readonly shotSize?: string
  readonly lighting?: string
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
  append(labels.lighting, shot.lighting)
  append(labels.dialogue, shot.dialogue)
  append(labels.sound, shot.sound)
  append(labels.camera, shot.camera)
  append(labels.blocking, shot.blocking)
  append(labels.trajectory, shot.trajectory)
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
 * 只补 `shotSize` / `lighting` / `camera` 三项能安全给的默认值；对白与音效无法凭空编造，
 * 保持空着由用户填。用户或模型已经给的值一律不覆盖；没有变化时返回原对象（幂等）。
 * 客户端在读集与生成结果上做这层兜底，避免旧版宿主返回的对象让属性框全空。
 */
export function withShotFieldFallback<T extends FinalPromptSource>(shot: T): T {
  const hasText = (value: unknown): value is string =>
    typeof value === 'string' && value.trim() !== ''
  const hasFinal = typeof shot.finalPrompt === 'string' && shot.finalPrompt.trim() !== ''
  if (hasText(shot.shotSize) && hasText(shot.lighting) && hasText(shot.camera) && hasFinal) {
    return shot
  }
  const filled: FinalPromptSource = {
    ...shot,
    shotSize: hasText(shot.shotSize) ? shot.shotSize : '中景',
    lighting: hasText(shot.lighting) ? shot.lighting : '光影统一',
    camera: hasText(shot.camera) ? shot.camera : '镜头运动克制，画面连贯',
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
