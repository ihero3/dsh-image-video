/**
 * 发布工作台域层（`P2-5`）：计划、四档检查、快照指纹、就绪卡与记录状态。
 *
 * 这条模块**必须同构跑在浏览器与 Node**：指纹用纯 JS 双路 FNV-1a（不引
 * `node:crypto`），规范化序列化自带键排序与去 undefined（`skill-pack.ts` 顶层
 * import 了 `node:crypto`，浏览器侧不能复用）。所有函数都是纯函数，不读时钟、
 * 不碰文件系统，便于两侧测试拿同一份断言。
 *
 * 三条边界：
 * - **只编排不代发**：不碰平台授权、不模拟登录、不保存凭据；出口仅本地成片、
 *   就绪包、云端成片库、审片链接四类。
 * - **不静默改文案**：字数/话题超限只给建议，不替用户截断（沿用 `publish-spec.ts`）。
 * - **失败不连坐**：每步状态独立，`applyStepResult` 只改目标步骤并重算整单状态。
 *
 * @module dsh-image-video/workbench/publish-desk
 */
import {
  buildPublishMeta, charCount, normalizeTags, PUBLISH_PLATFORMS, PUBLISH_PLATFORM_REV,
  type PlatformPreset, type PublishMeta, type PublishWarning,
} from './publish-spec.ts'
import type { TimelineRecord } from './timeline.ts'

/** 发布出口（D3 四类）。 */
export type PublishExitKind = 'local' | 'ready-package' | 'cloud-library' | 'review-link'
export const PUBLISH_EXIT_KINDS: readonly PublishExitKind[] = ['local', 'ready-package', 'cloud-library', 'review-link']

/** 浏览器协同发布方式（D10，默认保守）。 */
export type PublishAssistMode = 'prefill-only' | 'auto-publish'

/** 草稿平铺即母版：旧草稿（无新字段）天然是它的子集，不需版本迁移。 */
export interface PublishDraftV3 {
  readonly platform: string
  readonly title?: string
  readonly description?: string
  /** 空格/逗号/中文逗号分隔，写快照时才切成数组。 */
  readonly tags?: string
  readonly slices?: readonly string[]
  readonly coverAtMs?: number
  readonly exits?: readonly PublishExitKind[]
  readonly plannedAt?: string
  readonly assistMode?: PublishAssistMode
  /** 用户判为误报而忽略的合规词（`P2-5.3`，存草稿不阻断）。 */
  readonly ignoredCompliance?: readonly string[]
  /**
   * 多平台批次目标（`P2-5.2`）：缺省 `[platform]`；空/非法 id 在域层过滤，
   * 不加版本字段，旧草稿天然兼容。
   */
  readonly targets?: readonly string[]
  /** 逐平台覆盖（`P2-5.2`）：`useMaster=true` 或缺省即回退母版。 */
  readonly overrides?: Readonly<Record<string, PublishTargetOverride>>
}

/** 单平台覆盖字段（只覆盖文案与封面点；规格/出口/切片始终按平台预设与母版）。 */
export interface PublishTargetOverride {
  readonly useMaster: boolean
  readonly title?: string
  readonly description?: string
  readonly tags?: string
  readonly coverAtMs?: number
}

/** 快照文案。 */
export interface PublishCopy {
  readonly title: string
  readonly description: string
  readonly tags: readonly string[]
}

/** 发布步骤键。 */
export type PublishStepKey = 'render' | 'package' | 'review' | 'cloud' | 'slices'
export type PublishStepStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped'
export type PublishStatus = 'draft' | 'queued' | 'running' | 'partial' | 'succeeded' | 'failed'

/** 失败归因（§6.4）：决定能否单步重跑、要不要提示先去登录。 */
export type PublishFailureReason = 'render' | 'file' | 'network' | 'auth' | 'cloud-conflict' | 'review' | 'unknown'

/** 一步的结果（独立落库，允许单步重跑）。 */
export interface PublishStep {
  readonly key: PublishStepKey
  readonly status: PublishStepStatus
  readonly error?: string
  readonly failureReason?: PublishFailureReason
  readonly elapsedMs?: number
  readonly at?: string
}

/** 发布记录（独立账本 `publishes.json`，不进 timeline.json / 项目包）。 */
export interface PublishRecord {
  readonly id: string
  readonly projectId: string
  readonly timelineId: string
  readonly timelineName: string
  readonly platform: string
  readonly platformRev: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly status: PublishStatus
  readonly timelineFingerprint: string
  readonly dedupeKey: string
  readonly specFingerprint: string
  readonly spec: PublishSpec
  readonly copy: PublishCopy
  readonly exits: readonly PublishExitKind[]
  readonly coverAtMs: number
  readonly slices: readonly string[]
  readonly plannedAt?: string
  readonly durationMs: number
  readonly estimatedBytes: number
  readonly steps: readonly PublishStep[]
  readonly artifacts: {
    readonly outputPath?: string
    readonly coverPath?: string
    readonly manifestPath?: string
    readonly packageDir?: string
    readonly cloudUrl?: string
    readonly cloudMediaId?: string
    readonly reviewUrl?: string
    readonly reviewId?: string
    readonly sliceJobIds?: readonly string[]
    readonly postUrl?: string
  }
  /** 平台作品链接、账号别名与手动数据台账（`P2-5.3`，不爬取、不存凭据）。 */
  readonly platformPosts?: Partial<Record<string, PublishPostEntry>>
  /** 本地发布前确认单（`P2-5.3`，如实记录、不阻断）。 */
  readonly approval?: PublishApproval
  /** 浏览器协同方式与授权状态（`P2-5.4`，只记授权时间，不存凭据/cookie）。 */
  readonly browserAssist?: {
    readonly mode: PublishAssistMode
    readonly authorizedAt?: string
    readonly status?: 'not-started' | 'requested' | 'filling' | 'awaiting-confirm' | 'awaiting-user' | 'publishing' | 'published' | 'failed' | 'blocked'
    readonly postUrl?: string
  }
}

/** 一条平台作品台账条目。 */
export interface PublishPostEntry {
  readonly postUrl?: string
  readonly accountAlias?: string
  readonly note?: string
  readonly postedAt?: string
  readonly metrics?: {
    readonly views?: number
    readonly likes?: number
    readonly comments?: number
    readonly recordedAt: string
    readonly source: 'manual' | 'youtube-api'
  }
}

/** 本地发布前确认单。 */
export interface PublishApproval {
  readonly reviewer?: string
  readonly confirmedAt: string
  readonly pendingReviewNotes?: number
  readonly note?: string
}

/** 本次导出的规格快照。 */
export interface PublishSpec {
  readonly width: number
  readonly height: number
  readonly frameRate: number
  readonly bitrateKbps?: number
}

/** 检查四档：阻断 / 平台硬约束 / 建议 / 审片软闸门。 */
export type PublishCheckTier = 'blocked' | 'limit' | 'suggestion' | 'review-gate'

/** 一条检查结论。 */
export interface PublishCheck {
  readonly tier: PublishCheckTier
  readonly code: string
  readonly message: string
  /** 一键采纳的建议值（不替用户改）。 */
  readonly suggestion?: string
}

/** 检查上下文（由界面/宿主按需提供，缺项不误报）。 */
export interface PublishPlanContext {
  readonly ffmpegAvailable?: boolean
  readonly hasVideoClips?: boolean
  readonly estimatedBytes?: number
  readonly actualBytes?: number
  readonly actualDurationMs?: number
  readonly actualFrameRate?: number
  readonly actualWidth?: number
  readonly actualHeight?: number
  readonly cloudReady?: boolean
  readonly cloudReason?: string
  readonly reviewReady?: boolean
  readonly reviewReason?: string
  readonly reviewShareCount?: number
  readonly pendingReviewNotes?: number
  readonly reviewNotesSyncedAt?: string
  readonly preflightMessages?: readonly string[]
  readonly nowIso?: string
  /** 跳过本轮不检查的出口（如仅刷新检查时）。 */
  readonly plannedAtMinLeadMs?: number
  /** 合规自检小词表（缺省不扫，避免既有调用方行为漂移）；仅提示不阻断。 */
  readonly complianceLexicon?: readonly string[]
  readonly complianceIgnore?: readonly string[]
}

/** 就绪卡字段状态。 */
export interface PublishReadinessField {
  readonly key: string
  readonly label: string
  readonly required: boolean
  readonly filled: boolean
  /**
   * 字段由本工具渲染产出而非用户填写（`video` / `cover`）。
   * 发布前尚未生成文件，界面据此显示「待渲染」，避免把 `filled: true` 误读成已有产物。
   */
  readonly source?: 'tool'
}

/** 平台就绪卡。 */
export interface PublishReadinessCard {
  readonly platform: string
  readonly platformName: string
  readonly fields: readonly PublishReadinessField[]
  readonly limits: readonly string[]
  readonly timingWindowHint?: string
  readonly studioUrl?: string
  readonly note: string
}

/** 生成计划所需的输入（界面状态 + 时间轴快照）。 */
export interface PublishPlanInput {
  readonly recordId: string
  readonly timeline: Pick<TimelineRecord, 'id' | 'projectId' | 'name' | 'frameRate' | 'tracks' | 'exportFormat' | 'burnSubtitles' | 'burnLanguage' | 'normalizeLoudness'>
  readonly draft: PublishDraftV3
  readonly spec?: PublishSpec
  readonly durationMs: number
  readonly estimatedBytes?: number
  readonly nowIso?: string
}

/** 一次发布的完整计划（快照，之后改精剪不影响已发记录）。 */
export interface PublishPlan {
  readonly recordId: string
  readonly timelineId: string
  readonly timelineName: string
  readonly projectId: string
  readonly platform: string
  readonly platformRev: string
  readonly preset?: PlatformPreset
  readonly spec: PublishSpec
  readonly copy: PublishCopy
  readonly copyWarnings: readonly PublishWarning[]
  readonly coverAtMs: number
  readonly exits: readonly PublishExitKind[]
  readonly slices: readonly string[]
  readonly plannedAt?: string
  readonly timelineFingerprint: string
  readonly specFingerprint: string
  readonly dedupeKey: string
  readonly durationMs: number
  readonly estimatedBytes: number
  readonly createdAt: string
}

/* ------------------------------------------------------------ 规范化序列化与指纹 */

/**
 * 规范化 JSON：键按字典序排序、`undefined` 删键、数组保序。
 *
 * 与 `skill-pack.ts` 的 `stableStringify` 同语义，但不 import 那个模块（它顶层
 * import `node:crypto`，浏览器 bundle 带不进去）。
 * @param value - 任意 JSON 兼容值。
 * @returns 稳定字符串。
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(entry => canonicalJson(entry === undefined ? null : entry)).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).filter(key => record[key] !== undefined).sort()
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
}

/**
 * 纯 JS 双路 FNV-1a 64 位哈希（16 位小写 hex）。
 *
 * 两条 32 位通路各自用不同素数与混合常数，避免单路 32 位碰撞；对 UTF-16 码元
 * 逐位消化，Node 与浏览器结果完全一致。只用于「这份快照变没变」，不用于安全。
 * @param text - 输入文本。
 * @returns 16 位 hex。
 */
export function fnv1a64Hex(text: string): string {
  let low = 0x811c9dc5
  let high = 0x01000193
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    low = Math.imul(low ^ code, 0x01000193) >>> 0
    high = Math.imul(high ^ (code + 0x9e3779b9), 0x85ebca6b) >>> 0
  }
  return `${low.toString(16).padStart(8, '0')}${high.toString(16).padStart(8, '0')}`
}

/**
 * 时间轴内容指纹：只覆盖影响成片画面的字段，不含 `updatedAt`/`name` 等元数据。
 * @param timeline - 时间轴（或它的子集）。
 * @returns 16 位 hex。
 */
export function fingerprintTimeline(timeline: {
  readonly tracks: unknown
  readonly exportFormat?: unknown
  readonly burnSubtitles?: unknown
  readonly burnLanguage?: unknown
  readonly normalizeLoudness?: unknown
}): string {
  return fnv1a64Hex(canonicalJson({
    tracks: timeline.tracks,
    exportFormat: timeline.exportFormat,
    burnSubtitles: timeline.burnSubtitles,
    burnLanguage: timeline.burnLanguage,
    normalizeLoudness: timeline.normalizeLoudness,
  }))
}

/** 把草稿里的 `tags` 字符串拆成归一化话题数组（空格/中英文逗号分隔）。 */
export function splitDraftTags(tags: string | undefined): string[] {
  return normalizeTags((tags ?? '').split(/[,，\s]+/u))
}

/** 生成幂等键：`(timelineId, timelineFingerprint, platform, specFingerprint)`。 */
export function publishDedupeKey(input: {
  readonly timelineId: string
  readonly timelineFingerprint: string
  readonly platform: string
  readonly specFingerprint: string
}): string {
  return `${input.timelineId}:${input.timelineFingerprint}:${input.platform}:${input.specFingerprint}`
}

/** 默认四张候选封面帧时间点（0.5s / 25% / 50% / 75%）。 */
export function defaultCoverTimes(durationMs: number): number[] {
  const safe = Math.max(0, durationMs)
  const raw = [500, safe * 0.25, safe * 0.5, safe * 0.75]
  const result: number[] = []
  for (const value of raw) {
    const atMs = Math.round(Math.min(safe, Math.max(0, value)))
    if (result.every(existing => Math.abs(existing - atMs) >= 100)) result.push(atMs)
  }
  return result.length === 0 ? [0] : result
}

/** 统一出口缺省：只勾本地成片。 */
export function normalizeExits(exits: readonly PublishExitKind[] | undefined): PublishExitKind[] {
  if (exits === undefined) return ['local']
  const valid = exits.filter(kind => (PUBLISH_EXIT_KINDS as readonly string[]).includes(kind))
  return valid.length === 0 ? ['local'] : [...new Set(valid)]
}

/* ------------------------------------------------------------ 计划 */

/**
 * 把界面草稿 + 时间轴快照成一个不可变发布计划。
 *
 * 未知平台不在这里抛错：返回 `preset: undefined`，由 `validatePublishPlan` 报
 * `unknown-platform` 阻断，避免界面因为一次脏草稿直接崩。
 * @param input - 计划输入。
 * @returns 快照计划。
 */
export function buildPublishPlan(input: PublishPlanInput): PublishPlan {
  const platform = input.draft.platform.trim()
  const preset = platform === '' ? undefined : PLATFORM_PRESET_BY_ID.get(platform)
  const spec: PublishSpec = input.spec ?? {
    width: preset?.width ?? 1280,
    height: preset?.height ?? 720,
    frameRate: preset?.frameRate ?? 30,
    ...preset?.bitrateKbps === undefined ? {} : { bitrateKbps: preset.bitrateKbps },
  }
  const meta: PublishMeta = preset === undefined
    ? {
      title: input.draft.title ?? '',
      description: input.draft.description ?? '',
      tags: splitDraftTags(input.draft.tags),
      warnings: [],
    }
    : buildPublishMeta({
      platform: preset,
      title: input.draft.title,
      description: input.draft.description,
      tags: splitDraftTags(input.draft.tags),
    }, { episode: input.timeline.name })
  const createdAt = input.nowIso ?? new Date().toISOString()
  const timelineFingerprint = fingerprintTimeline(input.timeline)
  const specFingerprint = fnv1a64Hex(canonicalJson({
    platform, spec, coverAtMs: Math.round(Math.max(0, input.draft.coverAtMs ?? 0)),
    exits: normalizeExits(input.draft.exits), slices: [...(input.draft.slices ?? [])],
  }))
  return {
    recordId: input.recordId,
    timelineId: input.timeline.id,
    timelineName: input.timeline.name,
    projectId: input.timeline.projectId,
    platform,
    platformRev: PUBLISH_PLATFORM_REV,
    ...preset === undefined ? {} : { preset },
    spec,
    copy: { title: meta.title, description: meta.description, tags: meta.tags },
    copyWarnings: meta.warnings,
    coverAtMs: Math.round(Math.max(0, input.draft.coverAtMs ?? 0)),
    exits: normalizeExits(input.draft.exits),
    slices: [...(input.draft.slices ?? [])],
    ...input.draft.plannedAt === undefined || input.draft.plannedAt === '' ? {} : { plannedAt: input.draft.plannedAt },
    timelineFingerprint,
    specFingerprint,
    dedupeKey: publishDedupeKey({ timelineId: input.timeline.id, timelineFingerprint, platform, specFingerprint }),
    durationMs: Math.max(0, input.durationMs),
    estimatedBytes: Math.max(0, input.estimatedBytes ?? 0),
    createdAt,
  }
}

/** 只查内置平台表，不抛未知 id（与 `resolvePlatform` 的抛错口径分开）。 */
const PLATFORM_PRESET_BY_ID = new Map<string, PlatformPreset>(
  PUBLISH_PLATFORMS.map(preset => [preset.id, preset]),
)

/* ------------------------------------------------------------ `P2-5.2` 多平台批次 */

/**
 * 归一化批次目标：只留内置平台、去重、保持用户顺序；空列表回落主平台。
 * @param targets - 草稿里的目标数组。
 * @param masterPlatform - 母版平台（用作兜底）。
 * @returns 目标平台 id 列表。
 */
export function normalizeBatchTargets(
  targets: readonly string[] | undefined,
  masterPlatform: string,
): string[] {
  const valid = (targets ?? []).filter(id => PLATFORM_PRESET_BY_ID.has(id))
  const unique = [...new Set(valid)]
  if (unique.length > 0) return unique
  return PLATFORM_PRESET_BY_ID.has(masterPlatform) ? [masterPlatform] : []
}

/**
 * 母版 + 逐平台覆盖 → 该平台的实际发布草稿。
 *
 * `useMaster=true` 或没有覆盖记录时逐字沿用母版（「回退母版」就是把 `useMaster` 设回 true）；
 * 覆盖里的空串按「该字段留空」处理，不悄悄填回母版文案。规格不在这里改：
 * 由 `buildPublishBatch` 按平台预设给每平台独立 `spec`。
 * @param master - 母版草稿。
 * @param platform - 目标平台。
 * @returns 该平台的快照草稿。
 */
export function resolvePlatformDraft(master: PublishDraftV3, platform: string): PublishDraftV3 {
  const override = master.overrides?.[platform]
  const base: PublishDraftV3 = { ...master, platform }
  if (override === undefined || override.useMaster) return base
  return {
    ...base,
    ...override.title === undefined ? {} : { title: override.title },
    ...override.description === undefined ? {} : { description: override.description },
    ...override.tags === undefined ? {} : { tags: override.tags },
    ...override.coverAtMs === undefined ? {} : { coverAtMs: override.coverAtMs },
  }
}

/**
 * 一次把多平台目标展开成互相独立的发布计划。
 *
 * 每个平台用**自己的预设规格**（不共享母版档位）、自己的封面/文案与平台后缀文件名；
 * `recordIdFor` 由界面给每个平台分配唯一 id，保证账本与幂等键不撞。
 * @param input - 母版计划输入（含 `draft.targets` / `draft.overrides`）。
 * @param recordIdFor - 按序号与平台生成记录 id。
 * @returns 每平台一份计划；未知目标平台被过滤（界面另给提示，不静默发错平台）。
 */
export function buildPublishBatch(
  input: PublishPlanInput,
  recordIdFor: (platform: string, index: number) => string,
): PublishPlan[] {
  const targets = normalizeBatchTargets(input.draft.targets, input.draft.platform)
  const plans: PublishPlan[] = []
  for (const [index, platform] of targets.entries()) {
    const draft = resolvePlatformDraft(input.draft, platform)
    plans.push(buildPublishPlan({
      ...input,
      recordId: recordIdFor(platform, index),
      draft,
      // 多平台批次按目标平台预设独立定档位，忽略母版下拉的单一分辨率/画幅
      spec: undefined,
    }))
  }
  return plans
}

/** 多平台批次的一行检查结果（某平台阻断不连坐其它平台）。 */
export interface PublishBatchCheck {
  readonly platform: string
  readonly recordId: string
  readonly validation: ReturnType<typeof validatePublishPlan>
}

/**
 * 逐平台跑四档检查并给出可运行子集；一条平台失败不废掉整批。
 * @param plans - 批量计划。
 * @param context - 检查上下文。
 * @returns 检查明细、阻断平台与可运行计划。
 */
export function validatePublishBatch(plans: readonly PublishPlan[], context: PublishPlanContext = {}): {
  readonly rows: readonly PublishBatchCheck[]
  readonly blockedPlatforms: readonly string[]
  readonly runnable: readonly PublishPlan[]
} {
  const rows = plans.map(plan => ({
    platform: plan.platform, recordId: plan.recordId,
    validation: validatePublishPlan(plan, context),
  }))
  return {
    rows,
    blockedPlatforms: rows.filter(row => !row.validation.canRun).map(row => row.platform),
    runnable: plans.filter(plan => plan.preset !== undefined && rows.find(row => row.recordId === plan.recordId)?.validation.canRun === true),
  }
}

/* ------------------------------------------------------------ 四档检查 */

/**
 * 平台硬约束检查（时长/体积/帧率/话题数；分辨率偏低只给建议）。
 * @param plan - 发布计划。
 * @param context - 实际产物探测值（缺省用计划估算值）。
 * @returns 命中列表。
 */
export function checkPlatformLimits(plan: PublishPlan, context: PublishPlanContext = {}): PublishCheck[] {
  const preset = plan.preset
  if (preset === undefined) return []
  const checks: PublishCheck[] = []
  const durationSec = (context.actualDurationMs ?? plan.durationMs) / 1000
  if (preset.maxDurationSec !== undefined && durationSec > preset.maxDurationSec) {
    checks.push({
      tier: 'limit', code: 'duration-exceeded',
      message: `成片 ${Math.round(durationSec)} 秒，超过 ${preset.name} 约 ${preset.maxDurationSec} 秒的时长上限`,
      suggestion: `切短到 ${preset.maxDurationSec} 秒内，或改选其它平台`,
    })
  }
  const bytes = context.actualBytes ?? plan.estimatedBytes
  if (preset.maxFileMB !== undefined && bytes > preset.maxFileMB * 1024 * 1024) {
    checks.push({
      tier: 'limit', code: 'file-too-large',
      message: `成片约 ${(bytes / 1024 / 1024).toFixed(0)} MB，超过 ${preset.name} 约 ${preset.maxFileMB} MB 的单文件上限`,
      suggestion: '降低分辨率/码率或切短后重导（本工具不自动压缩替换）',
    })
  }
  const fps = context.actualFrameRate ?? plan.spec.frameRate
  if (preset.minFps !== undefined && fps < preset.minFps) {
    checks.push({
      tier: 'limit', code: 'fps-too-low',
      message: `帧率 ${fps}fps 低于 ${preset.name} 推荐的 ${preset.minFps}fps`,
      suggestion: `切到 ${preset.minFps}fps 或以上`,
    })
  }
  if (plan.copy.tags.length > preset.tagCountMax) {
    checks.push({
      tier: 'limit', code: 'tags-exceeded',
      message: `话题 ${plan.copy.tags.length} 个，超过 ${preset.name} 的 ${preset.tagCountMax} 个上限`,
      suggestion: plan.copy.tags.slice(0, preset.tagCountMax).join(' '),
    })
  }
  // 先分横竖屏再比清晰度：1920×1080 与 1080×1920 像素相同，只是画幅不同，不能说「低于」
  const width = context.actualWidth ?? plan.spec.width
  const height = context.actualHeight ?? plan.spec.height
  const orientationOf = (w: number, h: number): 'landscape' | 'portrait' | 'square' =>
    w > h ? 'landscape' : h > w ? 'portrait' : 'square'
  const orientationLabel: Record<'landscape' | 'portrait' | 'square', string> = {
    landscape: '横屏', portrait: '竖屏', square: '方形',
  }
  const actualOrientation = orientationOf(width, height)
  const presetOrientation = orientationOf(preset.width, preset.height)
  if (actualOrientation !== presetOrientation && presetOrientation !== 'square') {
    checks.push({
      tier: 'suggestion', code: 'resolution-orientation-mismatch',
      message: `当前 ${width}×${height}（${orientationLabel[actualOrientation]}）与 ${preset.name} 推荐的 ${preset.width}×${preset.height}（${orientationLabel[presetOrientation]}，${preset.ratio}）画幅不同`,
      suggestion: `需要${orientationLabel[presetOrientation]}就切到 ${preset.width}×${preset.height} 档位；保持原画幅平台会裁切或加边`,
    })
  } else if (Math.min(width, height) < Math.min(preset.width, preset.height)
    || Math.max(width, height) < Math.max(preset.width, preset.height)) {
    // 同画幅下分辨率低于推荐只建议（高清上传通常仍可），不低于则不提示
    checks.push({
      tier: 'suggestion', code: 'resolution-below-recommended',
      message: `当前 ${width}×${height} 低于 ${preset.name} 推荐的 ${preset.width}×${preset.height}`,
      suggestion: `切到 ${preset.width}×${preset.height} 档位`,
    })
  }
  return checks
}

/**
 * 一次算完四档检查：阻断 / 平台硬约束 / 建议 / 审片软闸门。
 * @param plan - 发布计划。
 * @param context - 宿主与界面上下文。
 * @returns 全部检查与 `canRun`。
 */
export function validatePublishPlan(plan: PublishPlan, context: PublishPlanContext = {}): {
  readonly checks: readonly PublishCheck[]
  readonly blocked: readonly PublishCheck[]
  readonly canRun: boolean
} {
  const checks: PublishCheck[] = []
  const preset = plan.preset
  if (preset === undefined) {
    checks.push({ tier: 'blocked', code: 'unknown-platform', message: '发布平台未选或未知，先在发布配置中选一个发布平台' })
  }
  if (context.hasVideoClips === false) {
    checks.push({ tier: 'blocked', code: 'no-video-clips', message: '时间轴没有画面片段，无法生成成片' })
  }
  if (context.ffmpegAvailable === false) {
    checks.push({ tier: 'blocked', code: 'ffmpeg-unavailable', message: '宿主没有可用的 ffmpeg，无法渲染成片' })
  }
  if (plan.exits.includes('cloud-library') && context.cloudReady === false) {
    checks.push({
      tier: 'blocked', code: 'cloud-not-ready',
      message: context.cloudReason ?? '勾选了云端成片库，但尚未登录或没有云端项目',
    })
  }
  if (plan.exits.includes('review-link') && context.reviewReady === false) {
    checks.push({
      tier: 'blocked', code: 'review-not-ready',
      message: context.reviewReason ?? '勾选了审片链接，但尚未登录或审片链接已达上限',
    })
  }
  if (plan.exits.includes('review-link') && (context.reviewShareCount ?? 0) >= 10) {
    checks.push({ tier: 'blocked', code: 'review-share-limit', message: '审片链接已达 10 条上限，先删旧链接再生成' })
  }
  checks.push(...checkPlatformLimits(plan, context))
  for (const warning of plan.copyWarnings) {
    checks.push({
      tier: 'suggestion',
      code: `copy-${warning.field}`,
      message: warning.message,
      ...warning.suggestion === undefined ? {} : { suggestion: warning.suggestion },
    })
  }
  for (const message of context.preflightMessages ?? []) {
    checks.push({ tier: 'suggestion', code: 'preflight', message })
  }
  if (plan.plannedAt !== undefined) {
    const target = Date.parse(plan.plannedAt)
    const lead = context.plannedAtMinLeadMs ?? 60 * 60 * 1000
    const now = context.nowIso === undefined ? Date.now() : Date.parse(context.nowIso)
    if (!Number.isFinite(target) || target <= now + lead) {
      checks.push({
        tier: 'suggestion', code: 'planned-at-too-soon',
        message: '计划发布时间过早或格式不对：本工具只提醒，不自动发；平台定时以后台为准',
        ...preset?.timingWindowHint === undefined ? {} : { suggestion: preset.timingWindowHint },
      })
    }
  }
  if (context.complianceLexicon !== undefined) {
    const text = [plan.copy.title, plan.copy.description, ...plan.copy.tags].join('\n')
    for (const hit of complianceScan(text, context.complianceLexicon, context.complianceIgnore).hits) {
      checks.push({
        tier: 'suggestion', code: `compliance:${hit.term}`,
        message: `文案命中本地词表「${hit.term}」（第 ${hit.at + 1} 字），仅提示不阻断`,
        suggestion: `命中仅提醒，可判为误报忽略；是否违规以平台审核为准`,
      })
    }
  }
  if (plan.exits.includes('review-link')) {
    if (context.pendingReviewNotes !== undefined && context.pendingReviewNotes > 0) {
      checks.push({
        tier: 'review-gate', code: 'review-notes-pending',
        message: `上次回收时还有 ${context.pendingReviewNotes} 条未解决评论${context.reviewNotesSyncedAt === undefined ? '' : `（回收于 ${context.reviewNotesSyncedAt}）`}`,
      })
    } else if (context.reviewNotesSyncedAt === undefined) {
      checks.push({ tier: 'review-gate', code: 'review-notes-unknown', message: '未回收过评论，无法判断上次审片意见是否已处理' })
    }
  }
  const blocked = checks.filter(check => check.tier === 'blocked')
  return { checks, blocked, canRun: blocked.length === 0 }
}

/* ------------------------------------------------------------ 就绪卡与交接文案 */

/**
 * 生成平台就绪卡：必填字段状态 + 规格上限 + 定时窗口提示。
 * @param preset - 平台预设。
 * @param meta - 已填文案。
 * @returns 就绪卡。
 */
export function platformReadinessCard(preset: PlatformPreset, meta: PublishMeta): PublishReadinessCard {
  const hasCopy = (value: string): boolean => value.trim() !== ''
  const filledByKey: Record<string, boolean> = {
    video: true, // 主成片由本工具渲染产出（发布前尚未生成，见 source）
    cover: true,
    title: hasCopy(meta.title),
    description: hasCopy(meta.description),
    tags: meta.tags.length > 0,
  }
  const fields = (preset.uploadFields ?? []).map(field => ({
    ...field,
    filled: filledByKey[field.key] ?? false,
    ...field.key === 'video' || field.key === 'cover' ? { source: 'tool' as const } : {},
  }))
  const limits: string[] = [
    `${preset.width}×${preset.height} · ${preset.frameRate}fps`,
    `标题 ≤ ${preset.titleMax} 字 · 描述 ≤ ${preset.descriptionMax} 字 · 话题 ≤ ${preset.tagCountMax} 个`,
  ]
  if (preset.maxFileMB !== undefined) limits.push(`单文件 ≤ ${preset.maxFileMB} MB`)
  if (preset.maxDurationSec !== undefined) limits.push(`时长 ≤ ${preset.maxDurationSec} 秒`)
  limits.push(`封面 ${preset.coverWidth}×${preset.coverHeight}`)
  return {
    platform: preset.id,
    platformName: preset.name,
    fields,
    limits,
    ...preset.timingWindowHint === undefined ? {} : { timingWindowHint: preset.timingWindowHint },
    ...preset.studioUrl === undefined ? {} : { studioUrl: preset.studioUrl },
    note: preset.note,
  }
}

/**
 * 拼「打开创作页 + 复制」用的纯文案（标题 / 描述 / #话题）。
 * @param copy - 快照文案。
 * @returns 可直接粘贴到平台输入框的文本。
 */
export function publishCopyText(copy: PublishCopy): string {
  const lines = [copy.title.trim()]
  if (copy.description.trim() !== '') lines.push(copy.description.trim())
  if (copy.tags.length > 0) lines.push(copy.tags.map(tag => `#${tag}`).join(' '))
  return lines.filter(line => line !== '').join('\n')
}

/** 字数统计（与 `publish-spec.ts` 同口径，界面复用）。 */
export const publishCharCount = charCount

/* ------------------------------------------------------------ 记录状态机 */

/** 从计划创建一条初始发布记录（步骤全部 pending）。 */
export function createPublishRecord(plan: PublishPlan): PublishRecord {
  const steps: PublishStep[] = [{ key: 'render', status: 'pending' }]
  if (plan.exits.includes('ready-package')) steps.push({ key: 'package', status: 'pending' })
  else steps.push({ key: 'package', status: 'skipped' })
  if (plan.exits.includes('review-link')) steps.push({ key: 'review', status: 'pending' })
  else steps.push({ key: 'review', status: 'skipped' })
  if (plan.exits.includes('cloud-library')) steps.push({ key: 'cloud', status: 'pending' })
  else steps.push({ key: 'cloud', status: 'skipped' })
  steps.push({ key: 'slices', status: plan.slices.length === 0 ? 'skipped' : 'pending' })
  return {
    id: plan.recordId,
    projectId: plan.projectId,
    timelineId: plan.timelineId,
    timelineName: plan.timelineName,
    platform: plan.platform,
    platformRev: plan.platformRev,
    createdAt: plan.createdAt,
    updatedAt: plan.createdAt,
    status: 'draft',
    timelineFingerprint: plan.timelineFingerprint,
    dedupeKey: plan.dedupeKey,
    specFingerprint: plan.specFingerprint,
    spec: plan.spec,
    copy: plan.copy,
    exits: plan.exits,
    coverAtMs: plan.coverAtMs,
    slices: plan.slices,
    ...plan.plannedAt === undefined ? {} : { plannedAt: plan.plannedAt },
    durationMs: plan.durationMs,
    estimatedBytes: plan.estimatedBytes,
    steps,
    artifacts: {},
  }
}

/**
 * 单步结果落账：只更新目标步骤，按「有失败→failed / 有进行中→running /
 * 全部成功或跳过→succeeded / 其余→queued」重算整单状态。幂等：同一步重复写
 * 相同结果不产生新条目。
 * @param record - 当前记录。
 * @param step - 步骤键。
 * @param result - 步骤结果。
 * @returns 新记录。
 */
export function applyStepResult(
  record: PublishRecord,
  step: PublishStepKey,
  result: Omit<PublishStep, 'key' | 'at'> & { readonly at?: string },
): PublishRecord {
  const at = result.at ?? new Date().toISOString()
  const nextStep: PublishStep = { key: step, ...result, at }
  const steps = record.steps.some(entry => entry.key === step)
    ? record.steps.map(entry => entry.key === step ? nextStep : entry)
    : [...record.steps, nextStep]
  const active = steps.filter(entry => entry.status !== 'skipped')
  const status: PublishStatus = active.some(entry => entry.status === 'failed')
    ? 'failed'
    : active.some(entry => entry.status === 'running')
      ? 'running'
      : active.every(entry => entry.status === 'succeeded')
        ? 'succeeded'
        : active.some(entry => entry.status === 'succeeded')
          ? 'partial'
          : 'queued'
  return { ...record, steps, status, updatedAt: at }
}

/** 「生成就绪包」进度视图：渲染步用真实渲染进度，其余步按步骤完成度推进。 */
export interface PublishRunProgressView {
  readonly percent: number
  readonly phase: PublishStepKey | 'prepare'
  readonly status: 'running' | 'succeeded' | 'failed'
  readonly steps: readonly PublishStep[]
}

/**
 * 由发布记录与当前渲染任务推导进度条视图（纯函数，不自己造计时器或假百分比）。
 * 渲染步占 60%（直接取宿主上报的 `renderJob.percent`），其余启用步骤平分 40%；
 * 跳过步不计分母，失败步按已走完计，避免进度条卡死。
 */
export function computePublishRunProgress(input: {
  readonly record?: PublishRecord
  readonly renderId?: string
  readonly renderJob?: { readonly id: string, readonly percent: number, readonly status: string }
}): PublishRunProgressView | undefined {
  const record = input.record
  if (record === undefined || record.steps.length === 0) return undefined
  const active = record.steps.filter(step => step.status !== 'skipped')
  const renderWeight = active.some(step => step.key === 'render') ? 0.6 : 0
  const otherCount = active.filter(step => step.key !== 'render').length
  const otherWeight = otherCount === 0 ? 0 : (1 - renderWeight) / otherCount
  let percent = 0
  for (const step of active) {
    const weight = step.key === 'render' ? renderWeight : otherWeight
    if (step.status === 'succeeded' || step.status === 'failed') {
      percent += weight
    } else if (step.status === 'running' && step.key === 'render' && input.renderJob !== undefined
      && input.renderJob.id === input.renderId && input.renderJob.status === 'running') {
      // 只有当前渲染任务上报的真实百分比才计入；其它步骤没有子进度，不伪造数字
      percent += weight * Math.max(0, Math.min(100, input.renderJob.percent)) / 100
    }
  }
  const running = active.find(step => step.status === 'running')
  const failed = active.find(step => step.status === 'failed')
  const status: PublishRunProgressView['status'] = running === undefined
    ? failed === undefined ? 'succeeded' : 'failed'
    : 'running'
  return {
    percent: status === 'running' ? Math.max(0, Math.min(100, Math.round(percent * 100))) : 100,
    phase: running?.key ?? failed?.key ?? active[active.length - 1]?.key ?? 'prepare',
    status,
    steps: record.steps,
  }
}

/**
 * 助手能否在用户二次确认后代点（D10 守卫）。
 * @param platform - 平台 id。
 * @param assist - 授权状态。
 * @returns 允许时 true。
 */
export function canAutoPublish(
  platform: string,
  assist: {
    readonly mode?: PublishAssistMode
    readonly authorizedAt?: string
    readonly done?: boolean
  },
  preset?: PlatformPreset,
): boolean {
  if (assist.mode !== 'auto-publish') return false
  if (assist.authorizedAt === undefined || assist.authorizedAt === '') return false
  if (assist.done === true) return false
  const policy = preset?.assistPolicy ?? PLATFORM_PRESET_BY_ID.get(platform)?.assistPolicy ?? 'prefill-only'
  return policy === 'confirm-to-publish'
}

/**
 * 失败归因（§6.4）：用于决定提示语与可重跑性；只按错误文本与步骤归类，不联网、不重试。
 * @param step - 失败步骤。
 * @param error - 错误原文（含宿主 code）。
 * @returns 归因类别。
 */
export function classifyPublishFailure(step: PublishStepKey, error: string): PublishFailureReason {
  if (/\bUNAUTHORIZED\b|\bFORBIDDEN\b|\b401\b|\b403\b|未登录|登录态失效|登录已过期/i.test(error)) return 'auth'
  if (/\bCONFLICT\b|\b409\b|\b413\b|MEDIA_TOO_LARGE|版本冲突|已存在|超限/i.test(error)) return 'cloud-conflict'
  if (/fetch failed|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|network|网络|timeout|\b50[0-4]\b/i.test(error)) return 'network'
  if (/\bENOENT\b|\bEACCES\b|不存在|缺失|不可读|找不到/i.test(error)) return 'file'
  if (step === 'render') return 'render'
  if (step === 'review') return 'review'
  return 'unknown'
}

/**
 * 按幂等键找上次同版本、同平台、同规格的记录（提示不阻断）。
 * @param records - 账本（新的在前）。
 * @param plan - 本次计划。
 * @returns 命中的最近一条记录，或 undefined。
 */
export function findDuplicatePublishRecord(
  records: readonly PublishRecord[],
  plan: Pick<PublishPlan, 'dedupeKey' | 'createdAt'>,
): PublishRecord | undefined {
  return records.find(record => record.dedupeKey === plan.dedupeKey)
}

/** 这一步是否允许单步重跑（跳过与运行中不可重跑）。 */
export function isStepRerunnable(record: PublishRecord, step: PublishStepKey): boolean {
  const found = record.steps.find(entry => entry.key === step)
  return found !== undefined && found.status !== 'skipped' && found.status !== 'running'
}

/** 重跑渲染步会覆盖既有成片，界面须先提示。 */
export function stepRequiresOverwriteNotice(record: PublishRecord, step: PublishStepKey): boolean {
  return step === 'render' && record.artifacts.outputPath !== undefined
}

/* ------------------------------------------------------------ `P2-5.2` 有界自动重试 */

/** 自动重试参数：仅网络类、最多 2 次、指数退避、用户可关。 */
export interface PublishRetryOptions {
  readonly enabled: boolean
  readonly maxAttempts?: number
}

/** 第 0/1 次重试的等待毫秒（2s / 6s）。 */
export function publishRetryDelayMs(attempt: number): number {
  return attempt <= 0 ? 2000 : 6000
}

/**
 * 是否允许对这一步的网络类失败做有界自动重试。
 *
 * 只允许 `cloud` / `package`：云端上传按 `(项目, kind, revision, contentHash)` 服务端去重，
 * 重发不会产生重复条目；就绪包目录可重复整理。`render` / `review` / `slices` 可能已提交
 * 渲染/上传任务，不做盲目重来，交给用户单步重跑并先探测产物。
 * @param input - 步骤、错误原文、已重试次数与用户开关。
 * @returns 允许重试时 true。
 */
export function shouldRetryPublishFailure(input: {
  readonly step: PublishStepKey
  readonly error: string
  readonly attempt: number
  readonly options: PublishRetryOptions
}): boolean {
  if (!input.options.enabled) return false
  if (input.step !== 'cloud' && input.step !== 'package') return false
  const max = input.options.maxAttempts ?? 2
  if (!Number.isFinite(max) || input.attempt < 0 || input.attempt >= max) return false
  return classifyPublishFailure(input.step, input.error) === 'network'
}

/* ------------------------------------------------------------ `P2-5.3` 合规自检与台账 */

/** 本地合规小词表版本（仅提示，非权威，不联网、不上模型）。 */
export const COMPLIANCE_LEXICON_VERSION = '2026-12-28.1'

/** 常见绝对化/极限词与医疗、金融宣称词；命中只提示、可判误报忽略。 */
export const DEFAULT_COMPLIANCE_LEXICON: readonly string[] = [
  '最', '第一', '唯一', '顶级', '极致', '国家级', '全网最低', '销量第一',
  '史上', '永久', '绝对', '100%', '根治', '治愈', '包治', '神效', '特效',
  '稳赚', '保本', '零风险', '必涨',
]

/**
 * 本地小词表命中扫描（纯字符串匹配，零调用费、仅提示）。
 * @param text - 标题/描述/话题拼成的文本。
 * @param lexicon - 词表。
 * @param ignored - 用户判为误报而忽略的词。
 * @returns 命中词与首次出现位置（每词只报一次）。
 */
export function complianceScan(
  text: string,
  lexicon: readonly string[],
  ignored: readonly string[] = [],
): { readonly version: string, readonly hits: readonly { readonly term: string, readonly at: number }[] } {
  const skip = new Set(ignored)
  const hits: { term: string, at: number }[] = []
  for (const term of lexicon) {
    if (term === '' || skip.has(term)) continue
    const at = text.indexOf(term)
    if (at >= 0 && !hits.some(hit => hit.term === term)) hits.push({ term, at })
  }
  return { version: COMPLIANCE_LEXICON_VERSION, hits }
}

/** 合并一条平台作品台账（链接/别名/手动数据），不覆盖其它平台与既有字段。 */
export function applyPublishPost(
  record: PublishRecord,
  platform: string,
  patch: Partial<PublishPostEntry>,
): PublishRecord {
  const existing = record.platformPosts?.[platform] ?? {}
  return {
    ...record,
    platformPosts: {
      ...record.platformPosts,
      [platform]: { ...existing, ...patch },
    },
  }
}

/** 写本地发布前确认单（如实记录，不阻断执行）。 */
export function applyPublishApproval(record: PublishRecord, approval: PublishApproval): PublishRecord {
  return { ...record, approval }
}

/** 导出台账：CSV（含表头、标准转义）或 JSON；不泄露任何凭据。 */
export function exportPublishRecords(records: readonly PublishRecord[], format: 'csv' | 'json'): string {
  if (format === 'json') return JSON.stringify(records, null, 2)
  const columns = [
    'id', 'createdAt', 'timelineName', 'platform', 'status', 'exits', 'fingerprint',
    'outputPath', 'packageDir', 'cloudUrl', 'reviewUrl', 'postUrl', 'accountAlias',
    'views', 'likes', 'comments', 'metricsRecordedAt', 'reviewer', 'confirmedAt', 'note',
  ] as const
  const cell = (value: unknown): string => {
    const text = value === undefined || value === null ? '' : String(value)
    return /[",\r\n]/u.test(text) ? `"${text.replace(/"/gu, '""')}"` : text
  }
  const rows = records.map(record => {
    const post = record.platformPosts?.[record.platform]
    return [
      record.id, record.createdAt, record.timelineName, record.platform, record.status,
      record.exits.join('/'), record.timelineFingerprint,
      record.artifacts.outputPath, record.artifacts.packageDir,
      record.artifacts.cloudUrl, record.artifacts.reviewUrl,
      post?.postUrl ?? record.artifacts.postUrl, post?.accountAlias,
      post?.metrics?.views, post?.metrics?.likes, post?.metrics?.comments,
      post?.metrics?.recordedAt, record.approval?.reviewer, record.approval?.confirmedAt,
      post?.note ?? record.approval?.note,
    ]
  })
  return [columns.join(','), ...rows.map(row => row.map(cell).join(','))].join('\r\n')
}
