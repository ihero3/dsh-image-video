/**
 * Workbench domain records (phase 2, first slice): projects and their media assets.
 *
 * Deliberately plain data: everything here round-trips through JSON so a project
 * directory stays readable and hand-editable (`D5`: JSON manifest + asset
 * directory). Nothing in this file touches the filesystem or the framework.
 */

/** Schema version stamped into every stored record, so later migrations have a hook. */
export const WORKBENCH_SCHEMA_VERSION = 1

/** One project: the container every asset, task and workflow belongs to. */
export interface ProjectRecord {
  readonly schemaVersion: number
  readonly id: string
  readonly name: string
  readonly createdAt: string
  readonly updatedAt: string
}

/** One media asset registered into a project (a file under the output directory). */
export interface AssetRecord {
  readonly schemaVersion: number
  readonly id: string
  readonly projectId: string
  readonly kind: MediaKind
  /** Absolute path of the file. The host never copies it during this slice. */
  readonly path: string
  readonly bytes: number
  /** 登记进素材库的时间；新记录为 now，老记录不迁移。 */
  readonly createdAt: string
  /** 实际文件修改/生成时间；刷新补登记时由文件 mtime 回填，老记录可能缺失。 */
  readonly modifiedAt?: string
  /** Provider/model that produced it, when known. */
  readonly provider?: string
  readonly model?: string
  /** Prompt that produced it, when known. */
  readonly prompt?: string
}

/**
 * 素材「最新优先」的排序时间：优先用实际文件时间 modifiedAt，老记录没有时回落登记时间。
 * 不直接用 createdAt 是因为刷新会把一批旧产物补登记成当前时间，注册顺序不等于生成顺序。
 */
export function assetSortTimestamp(asset: Pick<AssetRecord, 'modifiedAt' | 'createdAt'>): string {
  return asset.modifiedAt ?? asset.createdAt
}

/**
 * Lifecycle of one generation as the workbench records it.
 *
 * `queued`/`running` exist so the ledger can be written *before* the provider
 * answers (a long video job outlives the tab), and `cancelled` is distinct from
 * `failed` because the user asked for it.
 */
export type TaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'imported-idle'

/**
 * 资源使用记录（`R-QCK-3`）：某条产物在生成时用到了哪个创作资源。
 *
 * 口径：产物由某张工作流跑出来时，**该图里的 `resource-reference` 节点**就算用到了这些资源
 * （图是工作单位；逐条追到"某节点直连的上游资源"在 V1 太细，收益也不大）。
 */
export interface ResourceUsageRecord {
  readonly resourceId: string
  readonly projectId: string
  readonly assetPath: string
  readonly runId: string
  readonly nodeId: string
  readonly at: string
}

/**
 * 用户自定义导出预设（`A48`，全局库，不属于某个项目）。
 *
 * 与内置预设（`src/workbench/presets.ts` 的只读常量）分开：内置的随代码发版，
 * 用户的随工作台数据走 `schemaVersion` 迁移。
 */
export interface ExportPresetRecord {
  readonly id: string
  readonly name: string
  readonly width: number
  readonly height: number
  readonly frameRate: number
  readonly bitrateKbps?: number
  readonly createdAt: string
}

/** One generation attempt, recorded by the host when a tool call finishes. */
export interface TaskRecord {
  readonly schemaVersion: number
  readonly id: string
  readonly kind: MediaKind
  readonly status: TaskStatus
  /** Provider and model actually used, when the tool reported them. */
  readonly provider?: string
  readonly model?: string
  /** The prompt as submitted. */
  readonly prompt?: string
  /** Absolute path of the produced file, when the call succeeded. */
  readonly outputPath?: string
  /** Size of that file in bytes. */
  readonly bytes?: number
  /** Project this task was filed into, once the user registers its output. */
  readonly projectId?: string
  /** 归属的集 / 分段 / 镜头（可选；旧记录没有）。 */
  readonly episodeId?: string
  readonly segmentId?: string
  readonly shotId?: string
  /**
   * 发起面（如 `quick-image`、`episode-shot`、`task-regenerate`）。
   * 页面卸载后靠它把宿主任务重新挂回原来的界面状态。
   */
  readonly origin?: string
  /** 批量提交批次标识：同一批的收尾统计 / 取消按它归组。 */
  readonly batchId?: string
  /** 宿主自述的降级 / 自动切换说明（如模型额度不足切换到备选模型）。 */
  readonly notes?: readonly string[]
  /** Failure message for `failed` (and the reason for `cancelled`). */
  readonly error?: string
  /** When the call started / last changed. */
  readonly createdAt: string
  readonly updatedAt: string
}

/**
 * Media kinds the workbench distinguishes today.
 *
 * `audio` 进素材库是为了让语音合成产物有地方落（`F12`）：以前素材只有图片与视频，
 * 合成出来的 wav 只能留在 outputs 里靠手抄路径复用。音频素材除了「登记 + 试听 +
 * 引用记录」，也能进时间轴音频轨：导出端对音轨输入取 `[N:a]`，视频与纯音频文件
 * 都有音频流，走同一条混音链（`media/render.ts`），不必为来源另设字段。
 */
export type MediaKind = 'image' | 'video' | 'audio'

/** 三种媒体类型，供「全部/图片/视频/音频」这类列表与校验共用。 */
export const MEDIA_KINDS: readonly MediaKind[] = ['image', 'video', 'audio']

/**
 * Kinds of reusable creative resource the workbench keeps per project.
 *
 * `voice` deliberately carries metadata only in this version (`D6`): the field is
 * a name plus notes, no sample playback until a TTS provider is wired.
 */
/** 资源作用域（`R-COL-1`）：V1 只用 `project`，字段先留好。 */
export type ResourceScope = 'project' | 'team' | 'public'

export type ResourceKind = 'role' | 'costume' | 'scene' | 'prop' | 'brand' | 'style' | 'voice' | 'motion-track'

/** One reusable creative resource inside a project. */
/**
 * 轨迹关键帧（`T2-6`，`R-MED-4`）：归一化坐标 + 时间点，只存数字，序列化即 JSON。
 * `x`/`y` 取画面比例（0 = 左边/上边，1 = 右边/下边），`scale` 是相对缩放。
 */
export interface MotionKeyframe {
  readonly tMs: number
  readonly x: number
  readonly y: number
  readonly scale?: number
}

/** 一条轨迹最多多少个关键帧。 */
export const MAX_MOTION_KEYFRAMES = 120
/** 轨迹最长覆盖 10 分钟。 */
export const MAX_MOTION_DURATION_MS = 600_000

/** 角色卡单项上限。 */
export const MAX_ROLE_CARD_FIELD = 200

/**
 * 角色卡（P1）：短剧反转靠信息差，外观描述撑不起人物。
 *
 * 五个字段都可选，全部为自由文本：身份、目标、秘密、与主角关系、反转身份。
 * `note` 仍然只放外观（进画图提示词），角色卡只进文字创作提示词，两者不混。
 */
export interface RoleCard {
  /** 身份：表面身份（假女婿 / 集团太子爷）。 */
  readonly identity?: string
  /** 目标：这一阶段想要什么。 */
  readonly goal?: string
  /** 秘密：观众知道或不知道的信息差。 */
  readonly secret?: string
  /** 与主角关系：利用 / 敌对 / 旧识 / 血亲。 */
  readonly relation?: string
  /** 反转身份：真相揭晓后的真实身份。 */
  readonly twistIdentity?: string
}

/** 角色卡的五个键（顺序即界面顺序）。 */
export const ROLE_CARD_FIELDS = ['identity', 'goal', 'secret', 'relation', 'twistIdentity'] as const

/** 角色卡字段。 */
export type RoleCardField = typeof ROLE_CARD_FIELDS[number]

/**
 * 校验角色卡：五个字段都可选，空串即不写；整卡全空返回 `undefined`。
 * @param value - 原始输入。
 * @returns 去空白后的角色卡；未填返回 undefined。
 * @throws {Error} 非对象、字段非字符串或超长时。
 */
export function normalizeRoleCard(value: unknown): RoleCard | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('角色卡必须是对象')
  const record = value as Record<string, unknown>
  const card: { -readonly [K in RoleCardField]?: string } = {}
  for (const key of ROLE_CARD_FIELDS) {
    const raw = record[key]
    if (raw === undefined || raw === null) continue
    if (typeof raw !== 'string') throw new Error(`角色卡 ${key} 必须是字符串`)
    const text = raw.trim()
    if (text === '') continue
    if (text.length > MAX_ROLE_CARD_FIELD) {
      throw new Error(`角色卡 ${key} 最多 ${MAX_ROLE_CARD_FIELD} 个字符（收到 ${text.length}）`)
    }
    card[key] = text
  }
  return Object.keys(card).length === 0 ? undefined : card
}

/**
 * 把项目的角色卡拼成交给模型的文字块（只挑有卡的角色）。
 *
 * 空文本返回 `''`，调用方据此决定是否加这一段；旧工程没有角色卡，提示词逐字节不变。
 * @param resources - 项目资源。
 * @returns 多行文本；没有任何角色卡时为空串。
 */
export function describeRoleCards(resources: readonly ResourceRecord[]): string {
  const lines = resources
    .filter(resource => resource.kind === 'role' && resource.roleCard !== undefined)
    .map(resource => {
      const card = resource.roleCard!
      const parts = [
        ...card.identity === undefined ? [] : [`身份：${card.identity}`],
        ...card.goal === undefined ? [] : [`目标：${card.goal}`],
        ...card.secret === undefined ? [] : [`秘密：${card.secret}`],
        ...card.relation === undefined ? [] : [`与主角关系：${card.relation}`],
        ...card.twistIdentity === undefined ? [] : [`反转身份：${card.twistIdentity}`],
      ]
      return `- ${resource.name}｜${parts.join('｜')}`
    })
  return lines.length === 0 ? '' : `角色卡（人物动机与信息差以此为准）：\n${lines.join('\n')}`
}

export interface ResourceRecord {
  readonly schemaVersion: number
  readonly id: string
  readonly projectId: string
  readonly kind: ResourceKind
  readonly name: string
  /** Free-form description (appearance, mood, usage notes). */
  readonly note?: string
  /**
   * 角色卡（P1）：身份 / 目标 / 秘密 / 与主角关系 / 反转身份。
   * 只有 `role` 资源用；旧数据没有该字段，按「只有定妆」处理，不迁移。
   */
  readonly roleCard?: RoleCard
  /**
   * 参考图（`A153`）：该资源对应的定妆照/参考素材路径（outputs 内的相对或绝对路径）。
   * 角色/场景资源挂上它，多镜生成时才有可对齐的视觉锚点。
   */
  readonly assetPath?: string
  /**
   * 多张参考图（`A-3`）：角色的多角度定妆照 / 场景的多张基准。首图视为底图。
   * 保留 `assetPath` 兼容旧数据（读的时候合并：`assetPaths ?? [assetPath]`）。
   */
  readonly assetPaths?: readonly string[]
  /**
   * 分类（`B-7`，schema v5 新增，可选）：资源库里的文件夹名，空 = 未分类。
   * 只做**扁平分类**（不建树）：`角色/场景/物品` 三类已经够用，树形层级会把简单问题复杂化。
   */
  readonly folder?: string
  /**
   * 资源作用域（`R-COL-1`，后置能力）：保留 `project`/`team`/`public` 字段，
   * **V1 一律写 `project`**，UI 不提供团队/公共入口。
   */
  readonly scope: ResourceScope
  /** 轨迹资源的关键帧（只有 `motion-track` 用）。 */
  readonly keyframes?: readonly MotionKeyframe[]
  readonly createdAt: string
  readonly updatedAt: string
}

/** Longest project name the store accepts (kept short enough for the tab header). */
export const MAX_PROJECT_NAME_LENGTH = 60

/** Longest resource name the workbench accepts. */
export const MAX_RESOURCE_NAME_LENGTH = 80

/** 资源文件夹名上限（扁平分类，过长说明用法不对）。 */
export const MAX_RESOURCE_FOLDER_LENGTH = 40

/**
 * Validate a resource name.
 * @param value - raw name.
 * @returns the trimmed name.
 * @throws {Error} when it is empty or too long.
 */
/**
 * 校验资源作用域（`R-COL-1`）。
 * @param value - 原始取值；缺省即 `project`（V1 只写这一个）。
 * @returns 作用域。
 * @throws {Error} 取值不在白名单时。
 */
export function normalizeResourceScope(value: unknown): ResourceScope {
  if (value === undefined || value === null || value === '') return 'project'
  if (value === 'project' || value === 'team' || value === 'public') return value
  throw new Error('resource scope must be one of project/team/public')
}

export function normalizeResourceName(value: unknown): string {
  if (typeof value !== 'string') throw new Error('resource name must be a string')
  const name = value.trim()
  if (name.length === 0) throw new Error('resource name must not be empty')
  if (name.length > MAX_RESOURCE_NAME_LENGTH) {
    throw new Error(`resource name must be at most ${MAX_RESOURCE_NAME_LENGTH} characters`)
  }
  return name
}

/**
 * 规范化资源分类（`B-7`）：扁平文件夹名。
 * @param value - 原始输入（`undefined`/`null` 表示未分类）。
 * @returns 去空白后的分类名；空串返回 `undefined`（未分类）。
 * @throws {Error} 非字符串或超长时。
 */
export function normalizeResourceFolder(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error('资源分类必须是字符串')
  const folder = value.trim()
  if (folder === '') return undefined
  if (folder.length > MAX_RESOURCE_FOLDER_LENGTH) {
    throw new Error(`资源分类最多 ${MAX_RESOURCE_FOLDER_LENGTH} 个字符（收到 ${folder.length}）`)
  }
  return folder
}

/**
 * Mint a record id. Time-ordered prefix plus randomness keeps ids sortable and
 * collision-free without pulling in a uuid dependency.
 * @param prefix - short kind marker (`prj` | `ast`).
 * @returns the new id.
 */
export function newWorkbenchId(prefix: string): string {
  const time = Date.now().toString(36)
  const random = Math.random().toString(36).slice(2, 8)
  return `${prefix}-${time}-${random}`
}

/**
 * Validate a user-supplied project name.
 * @param value - raw name from the client.
 * @returns the trimmed name.
 * @throws {Error} when the name is empty or too long.
 */
export function normalizeProjectName(value: unknown): string {
  if (typeof value !== 'string') throw new Error('project name must be a string')
  const name = value.trim()
  if (name.length === 0) throw new Error('project name must not be empty')
  if (name.length > MAX_PROJECT_NAME_LENGTH) {
    throw new Error(`project name must be at most ${MAX_PROJECT_NAME_LENGTH} characters`)
  }
  return name
}

/**
 * Validate a resource kind.
 * @param value - raw kind.
 * @returns the kind.
 * @throws {Error} when it is none of the eight known kinds.
 */
export function normalizeResourceKind(value: unknown): ResourceKind {
  if (value === 'role' || value === 'costume' || value === 'scene' || value === 'prop'
    || value === 'brand' || value === 'style' || value === 'voice' || value === 'motion-track') return value
  throw new Error('resource kind must be one of role/costume/scene/prop/brand/style/voice/motion-track')
}

/**
 * 校验并归一化轨迹关键帧。
 * @param value - 待校验的关键帧数组。
 * @returns 归一化后的关键帧。
 * @throws {Error} 数量、时间点、坐标或缩放越界时（越界一律拒，不做静默截断）。
 */
export function normalizeKeyframes(value: unknown): MotionKeyframe[] {
  if (!Array.isArray(value)) throw new Error('motion keyframes must be an array')
  if (value.length === 0) throw new Error('motion track needs at least one keyframe')
  if (value.length > MAX_MOTION_KEYFRAMES) {
    throw new Error(`motion track supports at most ${MAX_MOTION_KEYFRAMES} keyframes, got ${value.length}`)
  }
  let previous = -1
  return value.map((raw, index) => {
    if (typeof raw !== 'object' || raw === null) throw new Error(`keyframe ${index} must be an object`)
    const frame = raw as Record<string, unknown>
    const number = (key: string, min: number, max: number): number => {
      const candidate = frame[key]
      if (typeof candidate !== 'number' || !Number.isFinite(candidate)) {
        throw new Error(`keyframe ${index} ${key} must be a finite number`)
      }
      if (candidate < min || candidate > max) {
        throw new Error(`keyframe ${index} ${key} must be between ${min} and ${max}`)
      }
      return candidate
    }
    const tMs = Math.round(number('tMs', 0, MAX_MOTION_DURATION_MS))
    if (index > 0 && tMs < previous) throw new Error(`keyframe ${index} tMs must not go backwards`)
    previous = tMs
    const x = number('x', 0, 1)
    const y = number('y', 0, 1)
    const scale = frame.scale === undefined ? undefined : number('scale', 0.1, 10)
    return { tMs, x, y, ...scale === undefined ? {} : { scale } }
  })
}

/** 把坐标说成"人话"（供约束文本用）。 */
function describePosition(x: number, y: number): string {
  const horizontal = x < 0.34 ? '左' : x > 0.66 ? '右' : '中'
  const vertical = y < 0.34 ? '上' : y > 0.66 ? '下' : '中'
  return `${vertical}${horizontal}`
}

/**
 * 轨迹 → 约束文本（`T2-6` 的可断言产物）：把关键帧翻译成供给模型的运动约束。
 * @param keyframes - 归一化关键帧。
 * @returns 一行行"时间段 + 运动"的自然语言约束。
 */
export function describeMotionTrack(keyframes: readonly MotionKeyframe[]): string {
  if (keyframes.length === 0) return '无轨迹约束'
  return keyframes
    .map((frame, index) => {
      const from = (frame.tMs / 1000).toFixed(1)
      const where = describePosition(frame.x, frame.y)
      const scale = frame.scale === undefined ? '' : `，缩放 ${frame.scale.toFixed(2)}x`
      if (index === 0) return `${from}s 起：主体位于画面${where}${scale}`
      const previous = keyframes[index - 1]!
      const to = (previous.tMs / 1000).toFixed(1)
      return `${to}s→${from}s：移动到画面${where}${scale}`
    })
    .join('；')
}

/**
 * Validate a task status.
 * @param value - raw status.
 * @returns the status.
 * @throws {Error} when it is not one of the five known states.
 */
export function normalizeTaskStatus(value: unknown): TaskStatus {
  if (value === 'queued' || value === 'running' || value === 'succeeded'
    || value === 'failed' || value === 'cancelled') return value
  throw new Error('task status must be one of queued/running/succeeded/failed/cancelled')
}

/**
 * Validate a media kind from the client.
 * @param value - raw kind.
 * @returns the kind.
 * @throws {Error} when it is not `image`, `video` or `audio`.
 */
export function normalizeMediaKind(value: unknown): MediaKind {
  if (value === 'image' || value === 'video' || value === 'audio') return value
  throw new Error('media kind must be "image", "video" or "audio"')
}

/**
 * 批量生成任务（两阶段流水线）：一次点击建一条，跨 RPC 保存在工作台里，支持断点续跑。
 * 阶段 A 先做全局实体提取；阶段 B 逐集处理，一集完成立刻落库。
 */
export interface GenerationJob {
  readonly schemaVersion: number
  readonly id: string
  readonly projectId: string
  readonly createdAt: string
  readonly updatedAt: string
  /** 剧本文本哈希，用于幂等判定：同一份剧本不应建两套任务。 */
  readonly scriptHash: string
  /** 状态：提取实体中 / 逐集生成中 / 校验中 / 完成 / 取消。 */
  readonly status: 'preparing' | 'running' | 'reviewing' | 'completed' | 'cancelled'
  /** 该任务用到的 skillId（只来自用户显式选择；不选为空）。 */
  readonly skillId?: string
  /** 该任务锁定的文本模型：逐集 step 与断点续跑都用它，不能依赖前端当前选择。 */
  readonly provider?: string
  readonly model?: string
  /** 建任务时选中的空集 id：第一集落库复用它（就地填成第一集），避免留下空「第0集」。 */
  readonly targetEpisodeId?: string
  /** 原文切片快照：阶段 A 定死分集边界，续跑时不再重切。 */
  readonly slices: readonly GenerationJobSlice[]
  /** 每集一条处理结果；失败集保留错误信息供重放。 */
  readonly items: readonly GenerationJobItem[]
  /** 全部完成后 stage-review 的校验结果（按集号）。 */
  readonly review?: readonly GenerationJobReview[]
  /** 建任务时全局富化的非致命警告（角色/场景/服装/道具提取失败等），前端如实显示但不阻断。 */
  readonly warnings?: readonly string[]
}

/** 任务里的一集切片：只存必要字段，不重复存整本剧本。 */
export interface GenerationJobSlice {
  readonly no: number
  readonly title: string
  readonly script: string
  readonly highlights: readonly string[]
}

/** 任务里的一集处理状态。 */
export interface GenerationJobItem {
  readonly no: number
  readonly status: 'pending' | 'running' | 'succeeded' | 'failed'
  readonly episodeId?: string
  readonly error?: string
  /** 非致命的局部降级告警（个别块未出精细分镜、已按规则补齐），成功也如实显示。 */
  readonly warning?: string
  /** 已重试次数；超过上限进入失败清单。 */
  readonly attempts: number
}

/** stage-review 对一集的校验结果。 */
export interface GenerationJobReview {
  readonly no: number
  readonly passed: boolean
  readonly issues: readonly string[]
}
