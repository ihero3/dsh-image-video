/**
 * Workbench surface: the right-pane tab body.
 *
 * Phase 1 shipped the skeleton and the host health check; this is the first
 * *usable* slice — create and pick a project, register a file from the output
 * directory as its asset, preview it, and remove records again. Everything it
 * does goes through the injected `api` (the `/image-video` channel), so no part
 * of this component reaches into the host directly.
 *
 * Presentation: one design-system sheet (`workbench-style.ts`, class prefix
 * `iv-`) injected once at mount, plus the stroke icon set (`icons.tsx`). All
 * colours resolve through the Harness design tokens with currentColor-mix
 * fallbacks (`R-NFR-3`); no deployment fact is baked into the bundle.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type CSSProperties } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: the main-panel slot declarations this body registers under.
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type { AssetRecord, MediaKind, ProjectRecord, ResourceKind, ResourceRecord, TaskRecord, TaskStatus } from '../workbench/records.ts'
import type { BackgroundJobSummary } from '../workbench/background-jobs.ts'
import { assetSortTimestamp, newWorkbenchId } from '../workbench/records.ts'
import type { PluginUpdateStatus, WorkbenchOptions } from '../workbench-contract.ts'
import { mediaKindForPreview as kindForPath } from './media-kind.ts'
import { AUTH_CHANGED_EVENT } from './auth/auth-events.ts'
import { defaultParams, WORKFLOW_TEMPLATES, type NodeParamValue, type WorkflowRunRecord, type WorkflowRecord } from '../workbench/workflow.ts'
import { episodeWorkflowId, shotFieldsSignature } from '../workbench/storyboard-workflow.ts'
import {
  activeClipAt, addCutPoint, CLIP_SPEED_RANGE, effectiveDurationMs, MAX_CLIP_DURATION_MS, MAX_CLIP_FADE_MS,
  MAX_CLIP_TRANSITION_MS, MAX_TRACK_CUT_POINTS, MAX_TRACK_FADE_MS,
  timelineDurationMs, type ClipTransition, type SubtitleStyle, type TimelineClip, type TimelineRecord, type TimelineTrack, type TrackKind,
} from '../workbench/timeline.ts'
import { duplicateClip as duplicateClipInTracks, splitClipAt } from '../workbench/edits.ts'
// `P1` BGM 节拍网格：拍点随时算（只存 bpm/相位），网格与手打切点一起参与吸附
import { beatTimes, mergeSnapTargets } from '../workbench/beat-grid.ts'
import { cutTimelineRange } from '../workbench/timeline-cut.ts'
// `B2`：导出规格预览与宿主共用同一套档位换算，避免"显示 2K、实际 720p"
import { resolveExportFormat } from '../workbench/export-selection.ts'
import { DRAMA_TEMPLATES } from '../workbench/drama.ts'
import { planSubtitleClips, applySpeakerColors, planSpeakerColors } from '../workbench/subtitles.ts'
// `P2-4` 发布规格：平台表/文件名/元数据/交付清单都在域层，界面只做选择与预览
import {
  PUBLISH_PLATFORMS, buildPublishMeta, charCount, planPublishBundle, type PlatformPreset,
} from '../workbench/publish-spec.ts'
// `P2-5.1a` 发布工作台域层：同构纯函数（指纹/四档检查/就绪卡/交接文案/记录）
import {
  buildPublishBatch, buildPublishPlan, createPublishRecord, applyStepResult, applyPublishApproval, applyPublishPost,
  classifyPublishFailure, COMPLIANCE_LEXICON_VERSION, DEFAULT_COMPLIANCE_LEXICON, computePublishRunProgress,
  exportPublishRecords, findDuplicatePublishRecord, isStepRerunnable, normalizeBatchTargets,
  platformReadinessCard, publishRetryDelayMs, shouldRetryPublishFailure,
  stepRequiresOverwriteNotice, publishCharCount, publishCopyText, validatePublishBatch,
  validatePublishPlan,
  type PublishAssistMode, type PublishCheck, type PublishDraftV3, type PublishExitKind, type PublishRecord,
  type PublishRetryOptions, type PublishStepKey, type PublishTargetOverride,
} from '../workbench/publish-desk.ts'
import type { CloudProject } from '../workbench/project-cloud.ts'
// 附带切片画幅：与多比例渲染共用同一份可派生表，别手写一份
import { DERIVABLE_RATIOS } from '../workbench/derive-ratios.ts'
import type { FfmpegProbe } from '../media/ffmpeg.ts'
import type { RenderJob } from '../media/render-registry.ts'
// 审片清单（`P2-3` L1）：只借类型算「几镜 / 几条评论 / 有没有字幕」，不在这儿重新推导
import {
  buildReviewRows, notesForClip, planReviewTargets, reviewNoteStats, setNoteResolved,
  type ReviewManifest, type ReviewNote, type ReviewShare,
} from '../workbench/review-package.ts'
import { WorkflowCanvas } from './WorkflowCanvas.tsx'
import { VirtualList } from './VirtualList.tsx'
import { PaneBoundary } from './PaneBoundary.tsx'
import { useDialogFocus } from './use-dialog-focus.ts'
import { placeOverlay, type Placement } from './overlay-position.ts'
import { PipelineCard } from './PipelineCard.tsx'
import { VoiceCard } from './VoiceCard.tsx'
import {
  formatTimecode, LANE_PADDING_PX, laneTimeFromClientX, MIN_CLIP_MS, MIN_TIMELINE_MS, nextVideoClipStart,
  nudgeDeltaForKey, resizeClipLeft, resizeClipRight, snapClipEdgeToCutPoints,
} from './timeline-math.ts'
import type { OutputFile } from '../workbench/outputs.ts'
import { DEFAULT_CLIP_DURATION_MS, resolveClipDurationMs } from '../workbench/clip-duration.ts'
import { EPISODE_REF_CATEGORIES } from '../workbench/episodes.ts'
import type { EpisodeRecord, EpisodeRefCategory, ShotRecord, StoryboardRecord } from '../workbench/episodes.ts'
// P2 资产安全：删除影响统计 + 同名剧集分组（见 workbench/removal-impact.ts）。
import { duplicateSeriesGroups, episodeRemovalImpact, projectRemovalImpact } from '../workbench/removal-impact.ts'
// 导演2：生视频连续性检查（建议态，用现成领域函数，不新造判定）。
import { checkRoleConsistency } from '../workbench/role-consistency.ts'
// `P0-4`：异步视频完成后按 taskId 幂等登记 take，并按 shotId 回链替换时间轴片段。
import { addShotTake, createShotTake, replaceShotTimelineAsset } from '../workbench/shot-takes.ts'
import { generateRefArgs, resolveRefImages } from '../workbench/shot-refs.ts'
import { referenceImageNumber } from '../workbench/reference-images.ts'
import type { IntegrityReport } from '../workbench/integrity.ts'
import { composeShotPrompt } from '../workbench/shot-prompt.ts'
import { blockingLine } from '../workbench/shot-phrases.ts'
// `P1-5`：画布 ↔ 时间轴只靠 shotId 建桥；规划/更新规则放在领域层，UI 只负责落库与提示。
import {
  applyClipUpdates, findCanvasNodeForShot, findUpdatableClips, latestOutputsByShot,
  planEpisodeTimeline, videoPathForShot,
} from '../workbench/canvas-timeline.ts'
import type { SkillRecord } from '../workbench/skills.ts'
// 分镜排序供画布节点重拍与时间轴检视器共用。
import {
  shotNumberById,
  sortGridShots,
  type GridShot,
} from '../workbench/storyboard-grid.ts'
import type { BrowserAssistStatusView, CoverCandidateView, ExportPresetView, ExportRecord, MediaReference, OneClickProgressView, OneClickPublishView, PromptSkillOption, PublishCdpStatusView, RunningGeneration, TextModelOption, TimelinePreflightView, WorkbenchApi, WorkbenchDiagnostics } from './api.ts'
import { en, zh, promptSkillLabel, subtitlePositionLabel, type WorkbenchLocaleKey } from './locales.ts'
import { clientErrorKey } from './client-error-locale.ts'
import { NS } from './locale-ns.ts'
import { BrandMark, Icon, type IconName } from './icons.tsx'
import { useWorkbenchStyle } from './workbench-style.ts'
import { useModernTheme } from './modern-theme.ts'
import { setWorkbenchField, switchPipelineEpisode, switchPipelineProject, useWorkbenchField } from './workbench-store.ts'
import type { GenerateJobState, WorkbenchScriptTab } from './workbench-store.ts'
import { readAssetDragData } from './asset-drag.ts'
import {
  DEMO_QUICK_PROMPT, DEMO_SCRIPT,
  buildDemoMotionCards, buildDemoRoleCards, buildDemoVoiceCards,
  clearDemoSeeded, hasDemoBeenSeeded, markDemoSeeded, seedDemo as seedDemoDataset,
  type DemoRecordIds,
} from './demo-data.ts'
import { isInteractiveTarget, toggleWindowFullscreen } from './window-fullscreen.ts'
import { useUnifiedPolling } from './use-unified-poll.ts'
import { useElapsedSeconds } from './use-elapsed.ts'
import { AssetHealthPanel } from './panels/AssetHealthPanel.tsx'
import { ModelCardsPanel } from './panels/ModelCardsPanel.tsx'
import { MODEL_CATALOG_REFRESHED_EVENT, ModelPicker, notifyModelCatalogRefreshed } from './panels/ModelPicker.tsx'
import { RatioSlicesPanel } from './panels/RatioSlicesPanel.tsx'
import { TimelineSegmentPreview } from './panels/TimelineSegmentPreview.tsx'
import { ClipKeyframesEditor, ClipColorEditor, SubtitleStylePresets } from './panels/ClipEffectsEditor.tsx'
import { applySubtitlePresetToClips, fitKeyframesToClip, subtitlePresetOf, type ClipColorGrade, type SubtitlePresetId } from '../workbench/clip-effects.ts'
// `F-65` 整集调色套用：纯函数在域层，界面只管确认与提示
import { applyColorGradeToVideoClips } from '../workbench/color-apply.ts'
import { generateBlockReason, type GenerateBlockReason, type GenerateKind } from '../workbench/generate-guard.ts'
import { ClipWaveform } from './panels/ClipWaveform.tsx'
import { TaskCard } from './panels/TaskCard.tsx'
import { EpisodeWorkspace } from './panels/EpisodeWorkspace.tsx'
import { ScriptExtractPanel } from './panels/ScriptExtractPanel.tsx'
import { VoicePanel } from './panels/VoicePanel.tsx'
import { MotionPanel } from './panels/MotionPanel.tsx'
import { PromptStudioPanel } from './panels/PromptStudioPanel.tsx'
import { PromptLibraryPanel } from './panels/PromptLibraryPanel.tsx'
import { SkillLibraryPanel } from './panels/SkillLibraryPanel.tsx'
import { ProjectCloudPanel } from './panels/ProjectCloudPanel.tsx'
import { ExportHistoryPanel } from './panels/ExportHistoryPanel.tsx'
import { GuideOverlay } from './screens/GuideOverlay.tsx'
import { en as guideEn, GUIDE_NS, zh as guideZh } from './screens/guide-locales.ts'
import { ConnectDialog } from './auth/ConnectDialog.tsx'
import { AUTH_NS, authEn, authZh } from './auth/locales.ts'

/** Injected share the client plugin binds once. */
export interface WorkbenchInjected {
  /** Registered tab kind, echoed in the header so the seat wiring is visible at a glance. */
  kind: string
  /** Host API over the workbench channel. */
  api: WorkbenchApi
  /**
   * 把界面 chunk 里的完整字典交回入口注册（N5：入口只带 2 条壳文案，其余随 chunk 加载）。
   * 旧宿主/测试替身不提供时跳过：`t` 仍能从入口壳字典取那 2 条，其余键名会原样显示。
   */
  registerDictionaries?: (dicts: { zh: Record<string, string>, en: Record<string, string> }) => void
  /** 注册界面里的小字典（引导页等）：ns → 词典，随 fiber 卸载。 */
  registerExtraLocale?: (ns: string, dicts: { zh: Record<string, string>, en: Record<string, string> }) => void
  /** 按命名空间取一个 `t`（用于引导页这种独立 ns 的组件）。 */
  bindLocale?: (ns: string) => (key: string) => string
  /**
   * 宿主是否希望挂载后自动查一次新版本（同一天只查一次）。
   * 只有真宿主会打开它：测试替身不设这个字段，用例里就不会平白多出外网调用。
   */
  autoCheckUpdate?: boolean
  /**
   * 打开 DSH「插件」页并定位到本插件，由那边的官方更新流程执行升级。
   * 宿主没有插件页导航服务时缺省——界面退回「请到插件页手动更新」的文案。
   */
  openPluginPage?: () => void
}

/** The four modes the workbench offers. */
export type WorkbenchMode = 'quick' | 'script' | 'workflow' | 'timeline' | 'publish'

/** Props the main-panel seat binds for this body. */
export type WorkbenchProps =
  PropsRuntime<'main'>
  & InjectFace<WorkbenchInjected>
  & PropsLocale<typeof NS>
  & {
    /**
     * 是否渲染停靠区里的两个**运维面板**（素材库体检 / 诊断）。默认 false：它们对创作没有价值，
     * 只在排障或对应回归测试里显式打开。宿主不会传这个字段。
     */
    readonly maintenancePanes?: boolean
  /**
   * 没有剧集时自动建一部默认剧集（`A1`，默认开）。
   * 测试里通常传 `false`：用例自己摆项目状态，自动建会让"项目数"断言多出一条。
   */
  readonly autoCreateSeries?: boolean
  /**
   * 首次启动时自动加载一套完整演示数据（默认开）。
   * 只在「无任何剧集 + 未加载过演示」时触发，加载一次后写 localStorage 标记。
   * 测试里通常显式传 `false`，避免用例的项目数 / 集数断言多出演示记录。
   */
  readonly seedDemo?: boolean
  }

/** What the header can say about the host. */
type HealthState =
  | { status: 'checking' }
  | {
    status: 'ok'
    version: string
    provider: string
    /** 宿主启动配置里的输出目录绝对路径；缺失时按未设置处理。 */
    outputsDir?: string
    defaults?: Record<string, string | number | boolean | null>
    /** 每个默认值字段的来源：只有「已覆盖」会挂徽章（宿主未下发时不标注）。 */
    defaultsSources?: Record<string, 'override' | 'settings' | 'none'>
    options?: WorkbenchOptions
  }
  | { status: 'failed'; message: string }

/**
 * 宿主 `health` 事实 → 顶栏健康状态。
 *
 * 每个拿到新 `health` 的地方都必须整份走这里：漏拷 `outputsDir` 会让输出目录 chip
 * 误报「未设置」，漏拷 `options` 会把快速创作高级参数的下拉清到只剩「自动」。
 * @param facts - `api.health()` 的返回值。
 * @returns 完整的 ok 状态。
 */
function healthStateFromFacts(facts: Awaited<ReturnType<WorkbenchApi['health']>>): Extract<HealthState, { status: 'ok' }> {
  return {
    status: 'ok', version: facts.version, provider: facts.provider,
    ...facts.outputsDir === undefined ? {} : { outputsDir: facts.outputsDir },
    ...facts.defaults === undefined ? {} : { defaults: facts.defaults },
    ...facts.defaultsSources === undefined ? {} : { defaultsSources: facts.defaultsSources },
    ...facts.options === undefined ? {} : { options: facts.options },
  }
}

/** Mode → dictionary key, in switch order. */
const MODE_KEYS: Record<WorkbenchMode, WorkbenchLocaleKey> = {
  quick: 'modeQuick',
  script: 'modeScript',
  workflow: 'modeWorkflow',
  timeline: 'modeTimeline',
  publish: 'panePublish',
}
const MODES: readonly WorkbenchMode[] = ['quick', 'script', 'workflow', 'timeline', 'publish']

/**
 * 演示提示条被用户收起的标记（`localStorage`）。
 *
 * 提示条是"第一次来"的东西：看过一遍就成了噪音，所以允许关掉并记住；
 * 关掉不等于删数据——演示项目还在，想再看见提示走「帮助」浮层。
 */
const DEMO_BANNER_HIDDEN_KEY = 'image-video:demo-banner-hidden'

/** Mode → icon (segmented switcher). */
const MODE_ICONS: Record<WorkbenchMode, IconName> = {
  quick: 'bolt', script: 'script', workflow: 'flow', timeline: 'film', publish: 'upload',
}

/** 剧本生成页的四个分区标签页（顺序即界面顺序：分镜 / 素材提取 / 音色 / 轨迹）。 */
const SCRIPT_TABS: ReadonlyArray<{ readonly key: WorkbenchScriptTab, readonly label: WorkbenchLocaleKey }> = [
  { key: 'split', label: 'scriptTabSplit' },
  { key: 'extract', label: 'scriptTabExtract' },
  { key: 'voice', label: 'scriptTabVoice' },
  { key: 'motion', label: 'scriptTabMotion' },
]
/** 分区图标：复用既有图标，不引入 emoji。 */
const SCRIPT_TAB_ICONS: Record<WorkbenchScriptTab, IconName> = {
  split: 'storyboard', extract: 'box', voice: 'music', motion: 'motion',
}

/** 剧本页第几步：1 写剧本 → 2 分段 → 3 分镜；0 表示三步都已完成。 */
type ScriptStepNo = 0 | 1 | 2 | 3
/** 步进条的三步定义：序号即步骤号，锚点用于点按后滚动到对应区块。 */
const SCRIPT_STEPS: ReadonlyArray<{
  readonly no: 1 | 2 | 3
  readonly label: WorkbenchLocaleKey
  readonly hint: WorkbenchLocaleKey
  readonly anchor: string
}> = [
  { no: 1, label: 'scriptStepScript', hint: 'scriptStepHintScript', anchor: 'script-step-pipeline' },
  { no: 2, label: 'scriptStepSplit', hint: 'scriptStepHintSplit', anchor: 'script-step-segments' },
  { no: 3, label: 'scriptStepStoryboard', hint: 'scriptStepHintStoryboard', anchor: 'script-step-storyboard' },
]

/** Resource kind → icon (resource library rows). */
const RESOURCE_ICONS: Record<ResourceKind, IconName> = {
  'role': 'user', 'costume': 'shirt', 'scene': 'image', 'prop': 'box', 'brand': 'tag',
  'style': 'sparkles', 'voice': 'music', 'motion-track': 'motion',
}

/** Timeline track kind → icon (track label column). */
const TRACK_ICONS: Record<TrackKind, IconName> = {
  video: 'video', audio: 'music', subtitle: 'subtitle',
}

/** Timeline track kind → NLE 轨号（V1/A1/S1，行业通用记法）。 */
function trackIdKey(kind: TrackKind): WorkbenchLocaleKey {
  switch (kind) {
    case 'video': return 'trackVideoId'
    case 'audio': return 'trackAudioId'
    case 'subtitle': return 'trackSubtitleId'
  }
}

/**
 * 生效默认值的分组（弹层里按「媒体类型 / 图像 / 视频」分块）。
 * 9 个字段一次性平铺会变成一堵表单墙；分组后每组 4–5 项，扫读成本降一个量级。
 * `fields` 用接口字段名（下发 patch 的口径），与 `defaultRows[].field` 对齐。
 */
const DEFAULT_GROUPS: ReadonlyArray<{ key: WorkbenchLocaleKey; fields: readonly string[] }> = [
  { key: 'defaultsGroupImage', fields: ['imageProvider', 'imageModel', 'imageSize', 'imageStyle'] },
  { key: 'defaultsGroupVideo', fields: ['videoProvider', 'videoModel', 'videoResolution', 'videoAspectRatio', 'videoDuration'] },
]

/**
 * 快速创作顶部「当前生效参数」条展示哪些项（内容口径固定为 1.1.10）：
 * 图像=图片模型/尺寸/风格/分辨率（分辨率由 imageSize 派生），视频=视频模型/分辨率/时长/比例，
 * 文本=文本模型只读。服务商、水印、已覆盖徽章只在「设置」弹层里，不放到条上。
 * 样式保持「当前生效参数 · 生成时自动套用」的分组胶囊；改内容前先对照 1.1.10。
 */
const BAR_GROUPS: ReadonlyArray<{ key: WorkbenchLocaleKey; fields: readonly string[] }> = [
  { key: 'defaultsGroupImage', fields: ['imageModel', 'imageSize', 'imageStyle', 'imageResolution'] },
  { key: 'defaultsGroupVideo', fields: ['videoModel', 'videoResolution', 'videoDuration', 'videoAspectRatio'] },
]

/**
 * 给跳转目标一次性脉冲高亮（描边 + 底色渐隐）。
 *
 * 停靠区面板在宽屏下本来就一直可见，`scrollIntoView` 对已在视口内的元素
 * 是"无事发生"——用户点跳转会觉得没反应，所以除滚动外再给视觉确认。
 * 重启动画：先摘掉类，强制一次重排，再挂回去。
 *
 * @param target - 要闪烁的目标元素。
 */
function flashJumpTarget(target: HTMLElement): void {
  target.classList.remove('iv-pane--flash')
  void target.offsetWidth
  target.classList.add('iv-pane--flash')
  target.addEventListener('animationend', () => { target.classList.remove('iv-pane--flash') }, { once: true })
}

/**
 * 滚动到某个面板（左栏快捷入口用）。
 *
 * @param pane - 目标面板的 `data-workbench-pane` 值。
 */
function scrollToPane(pane: string): void {
  const target = document.querySelector<HTMLElement>(`[data-workbench-pane="${pane}"]`)
  if (target === null) return
  // jsdom / 旧 WebView 没有 scrollIntoView：定位失败不该把流程打断（`T9` 同款防御）
  if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  flashJumpTarget(target)
}

/**
 * 跳到剧本页的某一步（步进条点按、以及生成剧本后自动指向下一步）。
 *
 * 与 `scrollToPane` 同一套防御：目标不存在直接返回，没有 `scrollIntoView`
 * （jsdom / 旧 WebView）就只给高亮——跳转失败不该打断流程。
 *
 * @param anchor - 步骤区块的 DOM id（`script-step-pipeline` / `-segments` / `-storyboard`）。
 */
function jumpToScriptStep(anchor: string): void {
  const target = document.getElementById(anchor)
  if (target === null) return
  if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ behavior: 'smooth', block: 'start' })
  flashJumpTarget(target)
}

/** Save four-state → chip tone. */
function saveChipClass(state: 'saved' | 'dirty' | 'saving' | 'failed'): string {
  switch (state) {
    case 'saved': return 'iv-chip iv-chip--ok'
    case 'saving': return 'iv-chip iv-chip--run'
    case 'dirty': return 'iv-chip iv-chip--warn'
    case 'failed': return 'iv-chip iv-chip--err'
  }
}

/** Task status → status-dot tone. */
function taskDotClass(status: TaskStatus): string {
  switch (status) {
    case 'running': return 'iv-dot iv-dot--run'
    case 'succeeded': return 'iv-dot iv-dot--ok'
    case 'failed': return 'iv-dot iv-dot--err'
    default: return 'iv-dot'
  }
}

/** `m:ss.d` of a millisecond offset, for the timeline timecode. */
function timecode(ms: number): string {
  const total = Math.max(0, ms) / 1000
  const minutes = Math.floor(total / 60)
  const seconds = Math.floor(total % 60)
  const tenths = Math.floor((total * 10) % 10)
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`
}

/** 只有音视频文件需要探测时长；图片探测不到时长，没必要起 ffmpeg。 */
const PROBEABLE_MEDIA = /\.(mp4|mov|webm|mkv|wav|mp3|m4a|aac|ogg|flac)$/i

/**
 * 素材真实时长 → 片段时长（2026-11-29）。
 *
 * 探测失败不是错误：ffmpeg 没装、文件被删、素材还没落盘都走兜底值，入轨照常完成。
 * 调用方负责在探测返回后把兜底值替换掉（且只在用户没手动改过时才替换）。
 */
async function probeClipDurationMs(api: WorkbenchApi, path: string | undefined): Promise<number> {
  if (path === undefined || !PROBEABLE_MEDIA.test(path)) return DEFAULT_CLIP_DURATION_MS
  try {
    const probe = await api.probeAsset(path)
    return resolveClipDurationMs(probe.spec)
  } catch {
    return DEFAULT_CLIP_DURATION_MS
  }
}

/** Human-readable size for one asset row. */
function formatBytes(bytes: number): string {
  if (bytes <= 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/**
 * `B-6`：模板描述（客户端侧映射）。`WorkflowTemplate` 只有 `labelKey` 没有
 * `describe`（数据层归 Track A），所以"这张卡是干什么的"由界面补一份；
 * 键即模板 id。
 */
const TEMPLATE_HINTS: Readonly<Partial<Record<string, WorkbenchLocaleKey>>> = {
  'quick-image': 'templateQuickImageHint',
  'quick-video': 'templateQuickVideoHint',
  'storyboard': 'templateStoryboardHint',
  'cover': 'templateCoverHint',
}

/** `B-6`：「快速上手」组的模板 id（A-1 的四个 2 秒模板），其余归「完整链路」。 */
const QUICK_TEMPLATE_IDS: readonly string[] = ['quick-image', 'quick-video', 'storyboard', 'cover']

/**
 * `F9`：禁用原因 → 文案键。
 *
 * 用显式映射而不是模板串拼 key：`t()` 的入参是字面量联合，拼出来的串既过不了类型，
 * 也没法在新增原因时立刻报错。多一个枚举值就多一个必填项，漏了这里会编译失败。
 */
const GENERATE_BLOCK_KEYS: Readonly<Record<GenerateBlockReason, WorkbenchLocaleKey>> = {
  rewriting: 'generateBlockRewriting',
  'no-episode': 'generateBlockNoEpisode',
  'no-prompt': 'generateBlockNoPrompt',
}

/**
 * `B-8`：资源的参考图列表（合并新旧字段）。
 * `A-3` 起新数据写 `assetPaths`；旧数据只有 `assetPath`。合并规则与数据层
 * 注释一致：**有 `assetPaths` 就以它为准**（整组替换语义），旧 `assetPath`
 * 只在没有 `assetPaths` 时兜底——否则删掉一张旧图后，它会被合并视图又放回来。
 * @param resource - 资源记录。
 * @returns 参考图路径（首图视为底图）。
 */
function resourceRefs(resource: ResourceRecord): readonly string[] {
  if (resource.assetPaths !== undefined) return resource.assetPaths
  return resource.assetPath === undefined ? [] : [resource.assetPath]
}

/**
 * 多参考图上限（`F2`）：首图=底图，其余=风格/脸部参考。
 * 6 是与工具侧 `images[]` 的实用上限对齐的客户端护栏（再多对构图帮助有限、
 * 请求体先变大），不是宿主限制。
 */
const MAX_REFERENCE_IMAGES = 8

/** 参考图 / 首帧选择弹层的期望宽度（px）；实际宽度按视口夹紧，贴边时不溢出。 */
const REF_PICKER_WIDTH = 340
/** 弹层期望高度（px）：只用于判断向上还是向下展开，真实高度由内容 + `max-height` 决定。 */
const REF_PICKER_HEIGHT = 360

/** 片段 id 生成器（分割/复制用；随机后缀保证同帧内多次操作也不撞 id）。 */
function nextClipId(): string {
  return `clip-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/**
 * 检查器数字输入的统一夹紧（`F6`）。
 *
 * 宿主校验对片段字段是**硬拒**：start / duration 必须在 `0..MAX_CLIP_DURATION_MS`、
 * duration ≥ `MIN_CLIP_MS`、crop 宽高必须偶数。以前输入框把 `Number(value)` 原样写库，
 * 一个手滑（清空输入 → 0、多打一位 → 越界）就让整个时间轴保存态变 `failed`。
 * 现在的口径：空值/非数字**不落库**（保留上一次合法值），越界夹到边界。
 */
function clampMs(raw: string, min: number, max: number): number | undefined {
  if (raw.trim() === '') return undefined
  const value = Number(raw)
  if (!Number.isFinite(value)) return undefined
  return Math.min(max, Math.max(min, Math.round(value)))
}

/** 裁剪宽高夹紧：先夹到区间，再向下取偶（ffmpeg yuv420p 只吃偶数尺寸）。 */
function clampEven(raw: string, min: number, max: number): number | undefined {
  const value = clampMs(raw, min, max)
  if (value === undefined) return undefined
  const even = value - (value % 2)
  return even < min ? min : even
}

/** Localized label for one timeline track kind. */
function trackKindKey(kind: TrackKind): WorkbenchLocaleKey {
  switch (kind) {
    case 'video': return 'trackVideo'
    case 'audio': return 'trackAudio'
    case 'subtitle': return 'trackSubtitle'
  }
}

/** Localized label for one resource kind. */
function kindKey(kind: ResourceKind): WorkbenchLocaleKey {
  switch (kind) {
    case 'role': return 'kindRole'
    case 'costume': return 'kindCostume'
    case 'scene': return 'kindScene'
    case 'prop': return 'kindProp'
    case 'brand': return 'kindBrand'
    case 'style': return 'kindStyle'
    case 'motion-track': return 'resourceMotionTrack'
    case 'voice': return 'kindVoice'
  }
}

/** 集内引用分类的文案键：`ungrouped` 单独一条，其余复用资源分类标签。 */
function episodeCategoryKey(category: EpisodeRefCategory): WorkbenchLocaleKey {
  return category === 'ungrouped' ? 'episodeCategoryUngrouped' : kindKey(category)
}

/**
 * 剧集资源的分类口径（2026-12-02）：高级文件夹面板删掉后，`folder` 只承载
 * 本集/本剧共用的那张分类下拉值。未知旧值一律按「未分组」展示，不猜语义。
 */
function resourceCategory(resource: ResourceRecord): EpisodeRefCategory {
  return EPISODE_REF_CATEGORIES.find(category => category === resource.folder) ?? 'ungrouped'
}

function categoryFolder(category: EpisodeRefCategory): string | null {
  return category === 'ungrouped' ? null : category
}

/** 素材转正为剧集资源时的默认本体类型：图片/视频当场景，音频当音色。 */
function assetResourceKind(kind: MediaKind): ResourceKind {
  return kind === 'audio' ? 'voice' : 'scene'
}

/** 「剧集资源」列表的一行：新数据是资源本体，老数据是仍挂在集上的素材引用。 */
interface SeriesResourceRow {
  readonly key: string
  readonly id: string
  readonly source: 'resource' | 'asset'
  readonly name: string
  readonly path?: string
  readonly mediaKind: MediaKind
  readonly iconKind: ResourceKind
  readonly category: EpisodeRefCategory
}

/** Localized label for one task status. */
function statusKey(status: TaskStatus): WorkbenchLocaleKey {
  switch (status) {
    case 'queued': return 'statusQueued'
    case 'running': return 'statusRunning'
    case 'succeeded': return 'statusSucceeded'
    case 'failed': return 'statusFailed'
    case 'cancelled': return 'statusCancelled'
    case 'imported-idle': return 'statusImportedIdle'
  }
}

/** `HH:MM` of an ISO stamp, for the task list. */
function clockTime(iso: string): string {
  const parsed = new Date(iso)
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

/** File name of an absolute path (POSIX or Windows — 宿主在 Windows 上给的是反斜杠路径). */
/**
 * 文本转 base64：网页壳读不到本地文件，只能把 JSON 内容塞进 RPC 载荷。
 * （桌面壳直接给宿主路径，宿主自己读——两条路都走 `review/notes-import`。）
 * @param value - 原始文本。
 * @returns base64。
 */
function toBase64(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return window.btoa(binary)
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

/** 资源类型在参考图选择列表里的短标签（没有翻译的少见类型直接显示原值）。 */
const RESOURCE_KIND_LABELS: Partial<Record<ResourceKind, WorkbenchLocaleKey>> = {
  role: 'kindRole',
  costume: 'kindCostume',
  scene: 'kindScene',
  prop: 'kindProp',
  brand: 'kindBrand',
  style: 'kindStyle',
  voice: 'kindVoice',
}

/** 选择列表里的首图：图片取原图，视频取第 0.1 秒一帧。 */
function PickThumb(props: { readonly path: string, readonly kind: 'image' | 'video' }): ReactNode {
  const src = `/outputs/${encodeURIComponent(baseName(props.path))}`
  return props.kind === 'video'
    ? <video className="iv-ref-picker-thumb" src={`${src}#t=0.1`} muted preload="metadata" playsInline aria-hidden="true" />
    : <img className="iv-ref-picker-thumb" src={src} alt="" loading="lazy" />
}

/**
 * 生成表单里的图片 / 视频选择入口：列出剧集资源（取其首张参考图）与素材库，
 * 每行是「首图 + 名称」。剧集资源在前（数量少、常用），素材库在后。
 * 参考图列表保持打开以便连续添加，单槽（首帧/尾帧/参考视频）选完即收起。
 *
 * 弹层用 `position:fixed` + `placeOverlay` 实测定位：触发器贴在栏位左侧，
 * 若继续按右对齐绝对定位，弹层会向左越出栏宽被裁掉（素材库只剩半列）。
 */
function RefPickField(props: {
  readonly id: string
  readonly label: string
  readonly t: (key: WorkbenchLocaleKey) => string
  readonly assets: readonly AssetRecord[]
  readonly resources: readonly ResourceRecord[]
  readonly kind: 'image' | 'video'
  readonly picked: (path: string) => boolean
  readonly onPick: (path: string) => void
  readonly keepOpen?: boolean
  readonly triggerData?: Readonly<Record<string, string>>
}): ReactNode {
  const { t, kind } = props
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [placement, setPlacement] = useState<Placement | undefined>(undefined)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const close = useCallback(() => { setOpen(false); setQuery('') }, [])
  useDialogFocus(open, panelRef, close)

  useEffect(() => {
    if (!open) return
    const onMouseDown = (event: MouseEvent): void => {
      if (event.target instanceof Node && wrapRef.current?.contains(event.target) === true) return
      close()
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => { document.removeEventListener('mousedown', onMouseDown) }
  }, [open, close])

  // 打开时按触发器实测位置定位；滚动/改窗时重算，弹层始终留在视口内
  useLayoutEffect(() => {
    if (!open) { setPlacement(undefined); return }
    const measure = (): void => {
      const anchor = triggerRef.current?.getBoundingClientRect()
      if (anchor === undefined) return
      setPlacement(placeOverlay(
        anchor,
        { width: Math.min(REF_PICKER_WIDTH, window.innerWidth - 16), height: REF_PICKER_HEIGHT },
        { width: window.innerWidth, height: window.innerHeight },
        'below',
        'start',
      ))
    }
    measure()
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [open])

  const keyword = query.trim().toLowerCase()
  const assetOptions = props.assets
    .filter(asset => asset.kind === kind)
    .filter(asset => keyword === '' || baseName(asset.path).toLowerCase().includes(keyword))
  const resourceOptions = kind === 'video'
    ? []
    : props.resources
        .map(resource => ({ resource, path: resourceRefs(resource)[0] }))
        .filter((entry): entry is { resource: ResourceRecord, path: string } => entry.path !== undefined)
        .filter(entry => keyword === '' || entry.resource.name.toLowerCase().includes(keyword))
  const empty = assetOptions.length === 0 && resourceOptions.length === 0

  /** 选中一张后：多选入口保持打开，单槽入口直接收起。 */
  const pick = (path: string): void => {
    props.onPick(path)
    if (props.keepOpen !== true) close()
  }

  return (
    <div className="iv-pick" ref={wrapRef}>
      <button
        type="button"
        ref={triggerRef}
        className="iv-btn iv-btn--ghost iv-btn--sm"
        aria-haspopup="dialog"
        aria-expanded={open}
        {...props.triggerData}
        onClick={() => { if (open) close(); else setOpen(true) }}
      >
        <Icon name="plus" size={11} />{props.label}
      </button>
      {open ? (
        <div
          className="iv-pop-panel"
          ref={panelRef}
          tabIndex={-1}
          role="dialog"
          aria-label={props.label}
          data-ref-picker={props.id}
          data-ref-picker-side={placement?.side}
          style={placement === undefined
            ? undefined
            : {
              position: 'fixed',
              left: `${placement.left}px`,
              top: `${placement.top}px`,
              right: 'auto',
              bottom: 'auto',
              width: `${placement.width}px`,
              maxHeight: `${Math.max(160, placement.maxHeight)}px`,
            }}
        >
          <input
            className="iv-input iv-ref-picker-search"
            type="search"
            value={query}
            placeholder={t('refPickerSearch')}
            aria-label={t('refPickerSearch')}
            data-ref-picker-search={props.id}
            onChange={event => { setQuery(event.target.value) }}
          />
          {empty
            ? <span className="iv-ref-picker-empty" data-ref-picker-empty={props.id}>{t('refPickerEmpty')}</span>
            : null}
          {/* 剧集资源在前：数量少、是主要来源；素材库放后面 */}
          {resourceOptions.length === 0
            ? null
            : (
              <div className="iv-pop-group">
                <span className="iv-micro iv-pop-group-title">{t('refPickerResources')}</span>
                {resourceOptions.map(({ resource, path }) => {
                  const kindLabel = RESOURCE_KIND_LABELS[resource.kind]
                  return (
                    <button
                      key={resource.id}
                      type="button"
                      className="iv-ref-picker-item"
                      data-ref-option={`resource:${resource.id}`}
                      data-pick-path={path}
                      onClick={() => { pick(path) }}
                    >
                      <PickThumb path={path} kind="image" />
                      <span className="iv-ellipsis iv-ref-picker-name" title={resource.name}>{resource.name}</span>
                      <span className="iv-ref-picker-meta">
                        {props.picked(path) ? t('refPickerAdded') : kindLabel === undefined ? resource.kind : t(kindLabel)}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          {assetOptions.length === 0
            ? null
            : (
              <div className="iv-pop-group">
                <span className="iv-micro iv-pop-group-title">{t('refPickerAssets')}</span>
                {assetOptions.map(asset => (
                  <button
                    key={asset.id}
                    type="button"
                    className="iv-ref-picker-item"
                    data-ref-option={`asset:${asset.id}`}
                    data-pick-path={asset.path}
                    onClick={() => { pick(asset.path) }}
                  >
                    <PickThumb path={asset.path} kind={kind} />
                    <span className="iv-ellipsis iv-ref-picker-name" title={baseName(asset.path)}>{baseName(asset.path)}</span>
                    <span className="iv-ref-picker-meta">{props.picked(asset.path) ? t('refPickerAdded') : ''}</span>
                  </button>
                ))}
              </div>
            )}
        </div>
      ) : null}
    </div>
  )
}

/**
 * 新建项目的空白成片文档（视频/音频/字幕三轨）。
 * @param project - 文档归属的项目。
 * @returns 尚未落库的时间轴记录。
 */
function emptyTimeline(project: ProjectRecord, t: (key: WorkbenchLocaleKey) => string): TimelineRecord {
  const stamp = new Date().toISOString()
  return {
    schemaVersion: 1, id: newWorkbenchId('tml'), projectId: project.id, name: t('timelineDefaultName').replace('{name}', project.name),
    frameRate: 30,
    tracks: [
      { id: 'track-video', kind: 'video', clips: [] },
      { id: 'track-audio', kind: 'audio', clips: [] },
      { id: 'track-subtitle', kind: 'subtitle', clips: [] },
    ],
    burnSubtitles: true,
    createdAt: stamp, updatedAt: stamp,
  }
}

/**
 * Render the workbench.
 * @param props - seat runtime hooks, the injected API, and localized copy.
 * @returns the workbench surface.
 */
/** 界面字典（完整 zh/en）：由入口在 chunk 加载后注册，见 {@link WorkbenchInjected.registerDictionaries}。 */
export const workbenchDictionaries = { zh, en }

/**
 * 顶栏与参数条的双击：落在空白处切换窗口全屏，落在控件上保持控件自身的双击行为。
 * @param event - 条带上的双击事件。
 */
function onWindowStripDoubleClick(event: ReactMouseEvent<HTMLElement>): void {
  if (!isInteractiveTarget(event.target)) toggleWindowFullscreen()
}

/** 发布草稿（按时间轴存 localStorage）：平铺即母版；新字段全是加法，旧草稿天然兼容。 */
interface PublishDraft extends PublishDraftV3 {
  readonly platform: string
  readonly title: string
  readonly description: string
  readonly tags: string
  readonly slices: readonly string[]
  readonly targets?: readonly string[]
  readonly overrides?: Readonly<Record<string, PublishTargetOverride>>
}

const EMPTY_PUBLISH_DRAFT: PublishDraft = { platform: '', title: '', description: '', tags: '', slices: [] }

/** 发布专用浏览器与对话内预填的操作指引（双语，一键复制）。 */
const ASSIST_GUIDE_TEXT = {
  zh: [
    '1. 用发布专用浏览器启动并登录平台：msedge --remote-debugging-port=9223 --user-data-dir=<专用目录>；面板「一键发布」直连该端口上传、回填与代点，插件不读写 cookie/密码。',
    '2. 请先在该专用浏览器窗口登录所有要发布的平台；面板「打开创作页」唤起的是系统默认浏览器，登录态不互通。',
    '3. 未检测到专用浏览器时点「重新检测」，或按一键发布按钮的提示检查 9223 端口。',
    '4. 只有需要在对话里让助手代填时，才需在应用设置里启用浏览器辅助插件（Chrome DevTools MCP 或 Playwright MCP，二选一），并新开对话会话让工具生效。',
    '5. 同一时间只能有一个对话会话占用该专用浏览器；已有会话占用时新会话需先关闭旧会话。',
  ].join('\n'),
  en: [
    '1. Launch a dedicated publishing browser and sign in: msedge --remote-debugging-port=9223 --user-data-dir=<profile dir>. One-click Publish connects to that port for upload, prefill and clicking publish; the plugin never reads or writes cookies/passwords.',
    '2. Sign in to every target platform in that dedicated browser window. "Open studio" launches your system default browser, whose login state is separate.',
    '3. If the dedicated browser is not detected, click "Recheck", or follow the one-click publish hint to check port 9223.',
    '4. Only if you want the assistant to prefill in chat, enable a browser assistant plugin in app settings (Chrome DevTools MCP or Playwright MCP, pick one) and start a new chat session for it to take effect.',
    '5. Only one chat session can use the dedicated browser at a time; close the existing session before starting another.',
  ].join('\n'),
} as const

/**
 * 读一条时间轴的发布草稿。
 *
 * 抽成函数是为了让「切时间轴」与「批量导出」用同一口径：批量导出要给每条时间轴
 * 各自取草稿规格，读到坏数据也必须安全退回空草稿（不该因为一条草稿炸掉整轮导出）。
 * @param timelineId - 时间轴 id。
 * @returns 草稿；读不出来时是全空。
 */
function readPublishDraft(timelineId: string): PublishDraft {
  try {
    const raw = window.localStorage.getItem(`image-video:timeline-publish:${timelineId}`)
    const parsed = raw === null ? undefined : JSON.parse(raw) as Record<string, unknown>
    return {
      platform: typeof parsed?.platform === 'string' ? parsed.platform : '',
      title: typeof parsed?.title === 'string' ? parsed.title : '',
      description: typeof parsed?.description === 'string' ? parsed.description : '',
      tags: typeof parsed?.tags === 'string' ? parsed.tags : '',
      // 只留能派生的画幅：草稿里可能留着旧版本/手改的串，带着它去渲染只会失败
      slices: Array.isArray(parsed?.slices)
        ? parsed.slices.filter((entry): entry is string => DERIVABLE_RATIOS.includes(entry as typeof DERIVABLE_RATIOS[number]))
        : [],
      ...typeof parsed?.coverAtMs === 'number' && Number.isFinite(parsed.coverAtMs) && parsed.coverAtMs >= 0
        ? { coverAtMs: Math.round(parsed.coverAtMs) }
        : {},
      ...Array.isArray(parsed?.exits)
        ? { exits: parsed.exits.filter((entry): entry is PublishExitKind =>
          ['local', 'ready-package', 'cloud-library', 'review-link'].includes(String(entry))) }
        : {},
      ...typeof parsed?.plannedAt === 'string' ? { plannedAt: parsed.plannedAt } : {},
      ...Array.isArray(parsed?.ignoredCompliance)
        ? { ignoredCompliance: parsed.ignoredCompliance.filter((entry): entry is string => typeof entry === 'string') }
        : {},
      ...parsed?.assistMode === 'prefill-only' || parsed?.assistMode === 'auto-publish'
        ? { assistMode: parsed.assistMode as PublishAssistMode }
        : {},
      ...Array.isArray(parsed?.targets)
        ? { targets: normalizeBatchTargets(parsed.targets.filter((entry): entry is string => typeof entry === 'string'), '') }
        : {},
      ...typeof parsed?.overrides === 'object' && parsed?.overrides !== null
        ? { overrides: readPublishOverrides(parsed.overrides as Record<string, unknown>) }
        : {},
    }
  } catch {
    return EMPTY_PUBLISH_DRAFT
  }
}

/** 读逐平台覆盖，坏字段安全丢弃（旧草稿无覆盖返回空对象）。 */
function readPublishOverrides(raw: Record<string, unknown>): Readonly<Record<string, PublishTargetOverride>> {
  const result: Record<string, PublishTargetOverride> = {}
  for (const [platform, value] of Object.entries(raw)) {
    if (!PUBLISH_PLATFORMS.some(item => item.id === platform) || typeof value !== 'object' || value === null) continue
    const entry = value as Record<string, unknown>
    result[platform] = {
      useMaster: entry.useMaster !== false,
      ...typeof entry.title === 'string' ? { title: entry.title } : {},
      ...typeof entry.description === 'string' ? { description: entry.description } : {},
      ...typeof entry.tags === 'string' ? { tags: entry.tags } : {},
      ...typeof entry.coverAtMs === 'number' && Number.isFinite(entry.coverAtMs) && entry.coverAtMs >= 0
        ? { coverAtMs: Math.round(entry.coverAtMs) } : {},
    }
  }
  return result
}

/**
 * 精剪导出条与右侧发布面板共用的「发布平台 + 导出预设」控件（D1 共享状态）。
 *
 * `anchor` 决定 data 锚点前缀：`timeline` 保持既有测试契约 `data-timeline-*`，
 * `publish` 用 `data-publish-*`，两处同时渲染不会撞选择器。
 */
interface PublishSpecControlsProps {
  readonly anchor: 'timeline' | 'publish'
  readonly t: (key: WorkbenchLocaleKey) => string
  readonly disabled: boolean
  readonly platform: string
  readonly exportPresets: readonly ExportPresetView[]
  readonly activeExportPresetId: string
  readonly newExportPresetName: string
  readonly spec?: { readonly width: number, readonly height: number, readonly frameRate: number }
  readonly onPlatformChange: (id: string) => void
  readonly onSelectPreset: (id: string) => void
  readonly onRemovePreset: () => void
  readonly onNameChange: (value: string) => void
  readonly onSavePreset: () => void
}

function PublishSpecControls(props: PublishSpecControlsProps): ReactNode {
  const { anchor, t, disabled, platform, exportPresets, activeExportPresetId, newExportPresetName, spec,
    onPlatformChange, onSelectPreset, onRemovePreset, onNameChange, onSavePreset } = props
  const active = exportPresets.find(item => item.id === activeExportPresetId)
  const anchorAttr = (suffix: string): Record<string, string> => ({ [`data-${anchor}-${suffix}`]: 'true' })
  return (
    <>
      <label className="iv-field">
        <span className="iv-field-label">{t('publishPlatform')}</span>
        <select className="iv-select iv-select--sm" {...anchorAttr('publish-platform')} aria-label={t('publishPlatform')}
          disabled={disabled} value={platform} onChange={event => onPlatformChange(event.target.value)}>
          <option value="">{t('publishNone')}</option>
          {PUBLISH_PLATFORMS.map(candidate => (
            <option key={candidate.id} value={candidate.id}>{candidate.name} · {candidate.ratio}</option>
          ))}
        </select>
      </label>
      <details className="iv-disclosure iv-export-preset" {...anchorAttr('export-preset')}>
        <summary className="iv-disclosure-head">
          <Icon name="sliders" size={11} />{t('exportPreset')}
          <Icon name="chevron" size={10} className="iv-caret" />
        </summary>
        <div className="iv-disclosure-body iv-tl-params iv-export-preset-body">
          <select className="iv-select iv-select--sm" {...anchorAttr('export-preset-select')}
            aria-label={t('exportPreset')} disabled={disabled} value={activeExportPresetId}
            onChange={event => onSelectPreset(event.target.value)}>
            <option value="">{t('exportPresetCustom')}</option>
            {exportPresets.map(preset => (
              <option key={preset.id} value={preset.id}>
                {preset.name} · {preset.width}×{preset.height}@{preset.frameRate}
              </option>
            ))}
          </select>
          {active?.custom === true
            ? (
              <button type="button" className="iv-btn iv-btn--sm" {...anchorAttr('export-preset-remove')}
                disabled={disabled} onClick={onRemovePreset}>
                <Icon name="trash" size={11} />{t('exportPresetRemove')}
              </button>
            )
            : null}
          <input type="text" className="iv-input" {...anchorAttr('export-preset-name')}
            aria-label={t('exportPresetNamePlaceholder')} placeholder={t('exportPresetNamePlaceholder')}
            maxLength={40} disabled={disabled} value={newExportPresetName}
            onChange={event => onNameChange(event.target.value)} />
          <button type="button" className="iv-btn iv-btn--sm" {...anchorAttr('export-preset-save')}
            disabled={disabled || spec === undefined} onClick={onSavePreset}>
            <Icon name="plus" size={11} />{t('exportPresetSave')}
          </button>
        </div>
      </details>
      {spec === undefined
        ? null
        : <div className="iv-hint" {...anchorAttr('export-spec')}>{spec.width}×{spec.height}@{spec.frameRate}fps</div>}
    </>
  )
}

/** 自动检查新版本的间隔：一天一次就够，天天开面板也不至于反复打 registry。 */
const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000

/** 上次检查成功的时间戳（localStorage）；隐私模式下读写失败只意味着会多查一次。 */
const UPDATE_CHECK_STAMP_KEY = 'image-video:update-checked-at'

export function Workbench(props: WorkbenchProps): ReactNode {
  const { api, kind, t, maintenancePanes, registerDictionaries, registerExtraLocale, bindLocale, autoCreateSeries, seedDemo } = props
  /** 当前界面语言（供需要向宿主请求对应语言提示的端点使用）。 */
  const workbenchLocale: 'zh' | 'en' = t('workbenchLocaleCode') === 'en' ? 'en' : 'zh'
  // N5：chunk 已经载入 → 把完整字典交回入口注册。用 layout effect 保证在首次绘制前完成，
  // 不会出现"闪一下键名"。重复挂载幂等（入口侧只注册一次）。
  useLayoutEffect(() => { registerDictionaries?.(workbenchDictionaries) }, [registerDictionaries])
  // 引导页用自己的命名空间：随 chunk 一起注册，入口不必背这份体积
  const guideRegistered = useRef(false)
  useLayoutEffect(() => {
    if (guideRegistered.current) return
    guideRegistered.current = true
    registerExtraLocale?.(GUIDE_NS, { zh: guideZh, en: guideEn })
    // 连接弹层的字典同样随 chunk 注册；注册口按 ns 幂等，面板重挂载不会重复注册
    registerExtraLocale?.(AUTH_NS, { zh: authZh, en: authEn })
  }, [registerExtraLocale])
  // 运维面板（素材库体检 / 诊断）默认不渲染：用户看不懂也用不上，只留给排障与回归测试
  const showMaintenancePanes = maintenancePanes === true
  // 主面板不再由右栏 seat 提供 tab 信息；测试替身仍可注入 useTabInfo，读到就用它。
  const tabInfo = (props as { useTabInfo?: () => { sidebar?: { fullscreen?: boolean }; tab?: { visible?: boolean } } }).useTabInfo?.()
  const sidebarFullscreen = tabInfo?.sidebar?.fullscreen === true
  const tabVisible = tabInfo?.tab?.visible !== false

  // 设计系统样式表：挂载时注入一次（幂等，与 xyflow 官方样式同一机制）。
  useWorkbenchStyle()
  // 统一视觉主题层：纯增量覆盖，把所有面板的字体 / tab / 按钮 / 输入框对齐到连接弹层风格。
  useModernTheme()

  // 注入面通过 ref 固定：座位可能每次渲染给出新实例，写进依赖数组会自我循环。
  const apiRef = useRef(api)
  apiRef.current = api

  const [mode, setMode] = useWorkbenchField(api, 'mode')
  // 演示模式：记住自动加载的演示项目 id，顶栏据此显示提示条与清除入口。
  const [demoIds, setDemoIds] = useState<DemoRecordIds | undefined>(undefined)
  const [demoBusy, setDemoBusy] = useState(false)
  // 提示条可以被用户收起来（"不需要时能关掉"）：关掉后记住，刷新也不再顶出来。
  // 想找回来去「帮助」浮层，那里有载入 / 恢复提示的入口。
  const [demoBannerHidden, setDemoBannerHidden] = useState(() => {
    try {
      return localStorage.getItem(DEMO_BANNER_HIDDEN_KEY) === '1'
    } catch {
      return false
    }
  })
  // 工作流文档：画布维度的单一事实源（`T4-1`）。持久化随后端端点接入。
  const [workflow, setWorkflow] = useState<WorkflowRecord | undefined>(undefined)
  const [workflowState, setWorkflowState] = useState<'saved' | 'dirty' | 'saving' | 'failed'>('saved')
  // 取图 effect 要在切集前读"当前图的未落库状态"，又不能把 workflow 放进依赖（会循环触发）。
  // 用 ref 承载最新值：effect 每次跑都读到渲染时的真实快照。
  const workflowRef = useRef(workflow)
  workflowRef.current = workflow
  const workflowStateRef = useRef(workflowState)
  workflowStateRef.current = workflowState
  /** 上次落库时画布的分镜字段签名；自动保存时对比，只有字段真变了才回写剧本。 */
  const savedShotFieldsRef = useRef<string>('')
  const [runs, setRuns] = useState<readonly WorkflowRunRecord[]>([])
  const [selectedRunId, setSelectedRunId] = useState<string | undefined>(undefined)
  const [runBusy, setRunBusy] = useState(false)
  // 时间轴（阶段 5）：三轨 + clip，改动去抖落库
  const [timeline, setTimeline] = useState<TimelineRecord | undefined>(undefined)
  // 轮询回调（loadTasks）在 timeline state 之后定义，但要读当前时间轴；用 ref 固定，不进依赖。
  const timelineRef = useRef(timeline)
  timelineRef.current = timeline
  /**
   * 切出时间轴模式时 `setTimeline(undefined)`，而落库有 800ms 去抖：没等落库就切回来
   * 时宿主还没有这条记录，`emptyTimeline` 会换一个随机 id，按时间轴存的发布草稿和未保存
   * 轨道改动会一起丢。只记「非 undefined」的最近一份，切项目时按 projectId 判定不复用。
   */
  const lastTimelineRef = useRef<TimelineRecord | undefined>(undefined)
  const lastTimelineDirtyRef = useRef(false)
  const [timelineState, setTimelineState] = useState<'saved' | 'dirty' | 'saving' | 'failed'>('saved')
  /** 项目全部时间轴文档（R1 / A86）：进入时间轴/发布模式时随加载刷新，供切换器与复制用。 */
  const [projectTimelines, setProjectTimelines] = useState<TimelineRecord[]>([])
  /**
   * 显式选择的时间轴 id：undefined = 跟随 rows[0]（既有行为不变）；复制/切换后指向目标。
   * 跨项目残留的旧 id 在新项目里 find 不到，自然回落 rows[0]，无需额外清理。
   */
  const [requestedTimelineId, setRequestedTimelineId] = useState<string | undefined>(undefined)
  if (timeline !== undefined) {
    lastTimelineRef.current = timeline
    if (mode === 'timeline' || mode === 'publish') {
      lastTimelineDirtyRef.current = timelineState !== 'saved'
    }
  }
  /** `P1` 节拍检测中的轨道 id：只锁这一条轨的按钮，不冻结整个时间轴。 */
  const [beatBusyTrackId, setBeatBusyTrackId] = useState<string | undefined>(undefined)
  /** 空音频轨把四组高级控件收进「音频设置」，免得轨头把泳道撑出一大块空白；有内容或改过设置就自动展开。 */
  const [audioToolsOpen, setAudioToolsOpen] = useState<Record<string, boolean>>({})
  const audioToolsExpanded = (track: TimelineTrack): boolean => audioToolsOpen[track.id] ?? (
    track.clips.length > 0
    || (track.cutPoints?.length ?? 0) > 0
    || track.beatGrid !== undefined
    || (track.fadeMs ?? 0) > 0
    || (track.voiceEnhance ?? 'off') !== 'off'
  )
  /** `P1-5`：画布节点最新产物按 shotId 归拢；只有成功运行里的视频/图片节点算数。 */
  const canvasOutputsByShot = useMemo(
    () => latestOutputsByShot(workflow?.nodes ?? [], runs),
    [workflow?.nodes, runs],
  )
  /** 节点重跑后「片段还指着旧文件」的那几条；只提示，不自动改用户的剪辑。 */
  const updatableClips = useMemo(
    () => timeline === undefined ? [] : findUpdatableClips(timeline.tracks, canvasOutputsByShot),
    [timeline, canvasOutputsByShot],
  )
  const [clipAssetPath, setClipAssetPath] = useState('')
  const [subtitleDraft, setSubtitleDraft] = useState('')
  const [subtitleBatchDraft, setSubtitleBatchDraft] = useState('')
  /** 转写（`P1-6`）：选中的音视频片段 id 与进行中标记。 */
  const [transcribeSourceId, setTranscribeSourceId] = useState('')
  const [transcribing, setTranscribing] = useState(false)
  /** 转写文本后处理（`P1-6`）：断长句默认关（会按字数估算时间码）。 */
  const [transcribeClean, setTranscribeClean] = useState(true)
  const [transcribeSplit, setTranscribeSplit] = useState(false)
  const [templateOpen, setTemplateOpen] = useState(false)
  /** 一键导入本集工作流进行中（避免重复点、同步失败后能重试）。 */
  const [workflowImportBusy, setWorkflowImportBusy] = useState(false)
  /**
   * 模板浮层：非模态抽屉，但焦点行为要和模态一致（`F17`）——打开移入、Tab 在抽屉内循环、
   * Esc 关闭、关闭后焦点还给开关按钮。以前只有 Esc/外部点击，键盘用户 Tab 进来后
   * 焦点还在浮层背后的画布上，等于"看不见的抽屉"。
   */
  const templateRef = useRef<HTMLDivElement | null>(null)
  useDialogFocus(templateOpen, templateRef, () => { setTemplateOpen(false) }, '[data-workflow-template-toggle="true"]')
  useEffect(() => {
    if (!templateOpen) return
    const onPointerDown = (event: MouseEvent): void => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (templateRef.current?.contains(target) === true) return
      if (target instanceof Element && target.closest('[data-workflow-template-toggle]') !== null) return
      setTemplateOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
    }
  }, [templateOpen])
  /** 模板市场卡片点击：图非空时先确认再替换（同一张确认口径表）。 */
  const [pendingTemplate, setPendingTemplate] = useState<{ label: string; run: () => void } | undefined>(undefined)
  const pendingTemplateRef = useRef<HTMLDivElement>(null)
  useDialogFocus(pendingTemplate !== undefined, pendingTemplateRef, () => { setPendingTemplate(undefined) })
  /**
   * 模板整图替换信号（`F3`）：自增一次，画布就把 `workflow` 的最新图作为**一次可撤销的替换**
   * 应用（而不是重播种清空撤销栈）。确认弹窗承诺的 Ctrl/Cmd+Z 靠它成立。
   */
  const [templateRevision, setTemplateRevision] = useState(0)
  const [diagnostics, setDiagnostics] = useState<WorkbenchDiagnostics | undefined>(undefined)
  // 数据完整性巡检（`A104`）：全文档扫描，只在用户点「运行巡检」时拉，不随挂载自动跑。
  const [integrity, setIntegrity] = useState<IntegrityReport | undefined>(undefined)
  const [integrityBusy, setIntegrityBusy] = useState(false)
  const [previewMs, setPreviewMs] = useState(0)
  const [refreshTick, setRefreshTick] = useState(0)
  const [ffmpeg, setFfmpeg] = useState<FfmpegProbe | undefined>(undefined)
  // 默认值编辑草稿（`R-CFG-2`）：undefined = 不在编辑态
  const [defaultsDraft, setDefaultsDraft] = useState<Record<string, string> | undefined>(undefined)
  // 水印草稿：开关是布尔、文字可空，独立于下拉草稿；进入编辑态时一起初始化。
  const [watermarkDraft, setWatermarkDraft] = useState<{ enabled: boolean; text: string } | undefined>(undefined)
  /**
   * 模型详情（2026-11-29）：入口在「当前生效参数」条最右侧，内容走**弹窗 + 内部滚动**。
   * 早先是参数条下方整块展开（`flex:none`），12 张卡片加文本/语音模型远超一屏，
   * 父壳又是 `overflow:hidden`，结果既没有滚动条、也看不全，还把下面的工作区挤没了。
   */
  const [modelDetailsOpen, setModelDetailsOpen] = useState(false)
  const [renderJob, setRenderJob] = useState<RenderJob | undefined>(undefined)
  /**
   * `P2-3` L1 审片包：记住「这次渲染是审片包」的清单，用来显示锚点数与已有评论数。
   *
   * 不另起一份任务状态——审片包就是一条普通渲染任务（进度走同一个轮询），
   * 用 `renderId` 把它和 `renderJob` 对上，别让两套进度各说各话。
   */
  const [reviewPackage, setReviewPackage] = useState<{ readonly renderId: string; readonly review: ReviewManifest } | undefined>(undefined)
  /**
   * `P2-3` L1 服务端那一半：这条时间轴发出去过的审片链接（宿主存 `workbench.json`）。
   *
   * 留着它是因为「重新打开界面还能把上次那条链接再发一次」——链接即凭据，
   * 但没有记录就只能重传一遍 300 MB 代理视频才能拿到同一个地址。
   */
  const [reviewShares, setReviewShares] = useState<readonly ReviewShare[]>([])
  /** 上传中：上传没有百分比进度（走的是流式 PUT），只能给个「正在传」的确定态。 */
  const [reviewUploading, setReviewUploading] = useState(false)
  /** 宿主如实报的偏差（清单按当前时间轴重算之类），要留在界面上而不是一闪而过的提示。 */
  const [reviewUploadWarnings, setReviewUploadWarnings] = useState<readonly string[]>([])
  /**
   * `P2-3` L1 审片评论：评审人带回来的意见，宿主存在 `workbench.json` 里。
   * 按时间轴读一次（`review/notes`），给画面片段挂角标；不参与渲染输入。
   */
  const [reviewNotes, setReviewNotes] = useState<readonly ReviewNote[]>([])
  const [reviewImportOpen, setReviewImportOpen] = useState(false)
  const [reviewImportDraft, setReviewImportDraft] = useState('')
  /** 导入结果（成功条数 + 被拒条目），空串表示这次还没导过。 */
  const [reviewImportSummary, setReviewImportSummary] = useState<string | undefined>(undefined)
  /**
   * 审片意见面板：默认收起。
   * 角标只能一格一格看，评审人提了十几条时要有个地方逐条过（按时间轴位置排、能跳、能标已处理）。
   */
  const [reviewBoardOpen, setReviewBoardOpen] = useState(false)
  /** 只看待处理：审片过程常用（改完一条划掉一条，别让已处理的占着屏）。 */
  const [reviewPendingOnly, setReviewPendingOnly] = useState(false)
  const [health, setHealth] = useState<HealthState>({ status: 'checking' })
  // B6 导出面板：分辨率 / 帧率 / 宽高比选择（默认 = 跟随模型 / 30fps / 16:9）。
  const [exportResolution, setExportResolution] = useState('default')
  const [exportFps, setExportFps] = useState(30)
  const [exportAspect, setExportAspect] = useState('landscape')
  /**
   * `A31/A48` 导出预设：内置 + 用户自定义都从宿主 `presets/list` 取，
   * 界面不再自己维护一份尺寸表（否则内置预设改了、界面还是旧值）。
   */
  const [exportPresets, setExportPresets] = useState<readonly ExportPresetView[]>([])
  const [activeExportPresetId, setActiveExportPresetId] = useState('')
  const [newExportPresetName, setNewExportPresetName] = useState('')
  /**
   * `P2-4` 发布规格：平台 + 文案。按时间轴存 localStorage（不同片子发不同平台，
   * 共用一份会让第二支片子上次选的平台莫名其妙被套上）。空平台 = 不启用。
   */
  const [publishSpec, setPublishSpec] = useState<PublishDraft>({
    platform: '', title: '', description: '', tags: '', slices: [],
  })
  /**
   * `F-64` 导出前检查：一次拿到结构问题 + 素材质检（黑屏 / 长静音 / 削波）。
   * 结果留在导出条上，**不随每次拖动自动重跑**——那等于每挪一下都解码一遍素材。
   */
  const [preflight, setPreflight] = useState<TimelinePreflightView | undefined>(undefined)
  const [preflightBusy, setPreflightBusy] = useState(false)
  useEffect(() => {
    const id = timeline?.id
    if (id === undefined) return
    // 读不出来就当没存过：不该因为一条草稿读不出来就炸掉时间轴
    setPublishSpec(readPublishDraft(id))
  }, [timeline?.id])
  useEffect(() => {
    const id = timeline?.id
    // 换片子要清空：上一支片的评论挂到这一支的片段上就是错指
    setReviewImportOpen(false)
    setReviewImportDraft('')
    setReviewImportSummary(undefined)
    setReviewUploadWarnings([])
    // 换片子要清掉上一支片的检查结果：旧问题指到这一支的时间轴上就是错指
    setPreflight(undefined)
    if (id === undefined) { setReviewNotes([]); setReviewShares([]); return }
    let cancelled = false
    void apiRef.current.listReviewNotes(id)
      .then(notes => { if (!cancelled) setReviewNotes(notes) })
      // 读不出来按「还没有评论」处理：评论丢了不该连带时间轴打不开
      .catch(() => { if (!cancelled) setReviewNotes([]) })
    // 链接同理：读不出来就当没发过，界面还能重发（而不是弹个错挡住整条时间轴）
    void apiRef.current.listReviewShares(id)
      .then(shares => { if (!cancelled) setReviewShares(shares) })
      .catch(() => { if (!cancelled) setReviewShares([]) })
    return () => { cancelled = true }
  }, [timeline?.id])
  /**
   * 审片意见列表的派生数据。依赖 `timeline` 对象本身（不只 id）：片段被删/挪动后
   * 锚点与时间码要跟着重算，否则面板还按旧位置排、点「定位」跳到错的时刻。
   * 评论量级是几十条，重算代价可以忽略。
   */
  const reviewRows = useMemo(
    () => timeline === undefined ? [] : buildReviewRows(reviewNotes, planReviewTargets(timeline)),
    [reviewNotes, timeline],
  )
  const reviewStats = useMemo(() => reviewNoteStats(reviewRows), [reviewRows])
  /** 最近一条发出去的审片链接（宿主按「新的在前」存，取第一条就是最新）。 */
  const latestReviewShare = reviewShares[0]
  // 「只看待处理」保留孤儿：目标失效的评论同样没被处理，藏起来就是掩盖问题
  const reviewVisibleRows = reviewPendingOnly
    ? reviewRows.filter(row => row.orphan || row.note.resolved !== true)
    : reviewRows
  /** 改一条评论的「已处理」状态：先落本地状态（界面立即有反馈），再整份写回宿主。 */
  const toggleReviewResolved = (note: ReviewNote): void => {
    const id = timeline?.id
    if (id === undefined) return
    const next = setNoteResolved(reviewNotes, note.id, note.resolved !== true)
    setReviewNotes(next)
    void run(async () => {
      try {
        // 用宿主返回的列表覆盖：它才是唯一真源（并发写/校验口径都以它为准）
        const saved = await apiRef.current.saveReviewNotes(id, next)
        setReviewNotes(saved)
      } catch (error) {
        // 写失败要把界面退回原样：显示出「已处理」而盘上没有，下次打开会莫名其妙变回待处理
        setReviewNotes(reviewNotes)
        setNotice({
          text: t('reviewBoardSaveFailed').replace('{detail}', error instanceof Error ? error.message : String(error)),
          tone: 'error',
        })
      }
    })
  }
  /**
   * 复制审片链接。
   *
   * 剪贴板不是必然可用（窗口未聚焦、权限被拒、非安全上下文），而 `navigator.clipboard` 在
   * 某些环境里干脆是 `undefined`——必须先判存在再调，否则 `undefined.writeText` 直接抛在渲染里。
   * 失败就说失败，别让用户以为复制成功了、发出去一个空白。
   */
  const copyReviewLink = (url: string): void => {
    const write = navigator.clipboard?.writeText(url)
    if (write === undefined) {
      setNotice({ text: t('reviewCopyFailed'), tone: 'error' })
      return
    }
    void write
      .then(() => { setNotice({ text: t('reviewCopied'), tone: 'info' }) })
      .catch(() => { setNotice({ text: t('reviewCopyFailed'), tone: 'error' }) })
  }
  const updatePublishSpec = (
    patch: Partial<{
      platform: string; title: string; description: string; tags: string; slices: readonly string[]
      coverAtMs: number; exits: readonly PublishExitKind[]; plannedAt: string
      ignoredCompliance: readonly string[]
      assistMode: PublishAssistMode
      targets: readonly string[]
      overrides: Readonly<Record<string, PublishTargetOverride>>
    }>,
  ): void => {
    setPublishSpec(current => {
      const next = { ...current, ...patch }
      const id = timeline?.id
      if (id !== undefined) {
        try {
          window.localStorage.setItem(`image-video:timeline-publish:${id}`, JSON.stringify(next))
        } catch {
          // 写不进去不影响本次导出（只是下次打开要重填）
        }
      }
      return next
    })
  }
  /**
   * 导出条的实时规格预览（`B2`）。
   *
   * 与宿主 `timelines/render` 调**同一个** `resolveExportFormat`，所以下拉上显示的尺寸
   * 就是 ffmpeg 真正会输出的尺寸——不是前端另算一份"大概是这样"。
   * 档位非法时返回 undefined（下拉值都是白名单，理论上不会走到）。
   */
  const exportPreviewFormat = (() => {
    try {
      return resolveExportFormat(timeline?.exportFormat, {
        resolution: exportResolution, fps: exportFps, aspect: exportAspect,
      })
    } catch {
      return undefined
    }
  })()
  // B6 导出成功后「登记到素材库」的反馈。
  const [assetRegistered, setAssetRegistered] = useState(false)
  const [projects, setProjects] = useState<readonly ProjectRecord[]>([])
  /**
   * `F9`：两个主按钮各自"点不动"的原因。纯函数、无副作用，直接算不缓存——
   * 判的是同一份 `disabled` 条件，界面与按钮不可能各说一套。
   */
  const createBlockReason = (kind: GenerateKind): GenerateBlockReason | undefined =>
    generateBlockReason({
      hasEpisode: activeId !== undefined,
      prompt: kind === 'image' ? generateImagePrompt : generateVideoPrompt,
      generating: generateJobs[kind] !== undefined,
      rewriting: rewritingPrompt,
    })
  /**
   * `F9`：按钮下方那句「为什么点不动」。没有原因就不渲染节点（不是渲染空串占位）。
   * `role="status"` 让原因变化时读屏能播报，而不是只在视觉上多一行灰字。
   */
  const renderGenerateBlock = (kind: GenerateKind): JSX.Element | null => {
    const reason = createBlockReason(kind)
    if (reason === undefined) return null
    return (
      <p className="iv-gen-block" data-generate-block={reason} role="status">
        <Icon name="alert" size={11} />{t(GENERATE_BLOCK_KEYS[reason])}
      </p>
    )
  }
  /** 选中的平台（含一键套用导出档位）；空/未知 = 不启用发布规格。 */
  const publishPlatform: PlatformPreset | undefined = PUBLISH_PLATFORMS.find(platform => platform.id === publishSpec.platform)
  /** 平台 + 文案的校验结果与交付清单：与宿主同一份域函数，导出前就能看见会拿到哪些文件。 */
  const publishPreview = (() => {
    if (publishPlatform === undefined || timeline === undefined) return undefined
    const context = {
      ...projects.find(project => project.id === timeline.projectId)?.name === undefined
        ? {}
        : { project: projects.find(project => project.id === timeline.projectId)!.name },
      episode: timeline.name,
      date: new Date().toISOString().slice(0, 10),
    }
    const meta = buildPublishMeta({
      platform: publishPlatform,
      ...publishSpec.title === '' ? {} : { title: publishSpec.title },
      ...publishSpec.description === '' ? {} : { description: publishSpec.description },
      ...publishSpec.tags === '' ? {} : { tags: publishSpec.tags.split(/[,，\s]+/u) },
    }, context)
    const bundle = planPublishBundle({
      platform: publishPlatform, ...context,
      hasSubtitles: timeline.tracks.some(track => track.kind === 'subtitle' && track.clips.length > 0),
      // 切片是独立渲染任务，但清单里要如实列出——用户点导出前就该知道会多出几个文件
      slices: publishSpec.slices,
    })
    return { meta, bundle }
  })()
  /** 顶栏登录状态：未查到/未登录都显示「登录三视」，登录后显示「欢迎您！用户名（或邮箱）」。 */
  const [authLabel, setAuthLabel] = useState<{ signedIn: boolean, label?: string } | undefined>(undefined)

  /** 拉一次登录状态；登录弹层关闭后再拉一次，让顶栏立刻换文案。 */
  const loadAuthLabel = useCallback(async (): Promise<void> => {
    try {
      const health = await apiRef.current.authHealth()
      // 上游可能给空串（本机这个账号 username 就是空），空串不是 nullish，
      // `??` 不会顺延到 email——按 trim 后的非空优先取一个，避免登录了还显示「登录三视」。
      const candidates = [health.username, health.email]
      const label = candidates.map(value => value?.trim()).find(value => value !== undefined && value !== '')
      setAuthLabel({ signedIn: health.signedIn, ...label === undefined ? {} : { label } })
    } catch {
      // 宿主没提供登录服务：保持「未登录」外观，点开弹层能看到具体原因
      setAuthLabel({ signedIn: false })
    }
  }, [])

  useEffect(() => { void loadAuthLabel() }, [loadAuthLabel])

  /**
   * 登录态是宿主侧异步恢复的：工作台可能比凭证缝先挂上，第一枪 `auth/health`
   * 会如实回「未登录」，而顶栏只查这一次就永远停在「登录三视」。未登录时按
   * 0.5s / 1s / 2s / 4s 补查几次（查到就停），窗口重新获得焦点时再补一枪。
   */
  const authProbeRef = useRef(0)
  useEffect(() => {
    if (authLabel === undefined || authLabel.signedIn || authProbeRef.current >= 4) return undefined
    const timer = window.setTimeout(() => {
      authProbeRef.current += 1
      void loadAuthLabel()
    }, 500 * 2 ** authProbeRef.current)
    return () => { window.clearTimeout(timer) }
  }, [authLabel, loadAuthLabel])

  useEffect(() => {
    const onFocus = (): void => {
      authProbeRef.current = 0
      void loadAuthLabel()
    }
    window.addEventListener('focus', onFocus)
    return () => { window.removeEventListener('focus', onFocus) }
  }, [loadAuthLabel])

  // ---- `P2-5.1a/1b` 发布工作台状态（与精剪导出条共享 publishSpec / 预设 / 规格） ----
  const [publishRecords, setPublishRecords] = useState<readonly PublishRecord[]>([])
  const [publishCoverFrames, setPublishCoverFrames] = useState<readonly CoverCandidateView[]>([])
  const [publishCoverNote, setPublishCoverNote] = useState<string | undefined>(undefined)
  /** `P2-5.1b`：当前项目对应的云端项目（clientKey === 本地项目 id）；没有就不能开云端出口。 */
  const [publishCloudProject, setPublishCloudProject] = useState<CloudProject | undefined>(undefined)
  const [publishCloudNote, setPublishCloudNote] = useState<string | undefined>(undefined)
  /** `P2-5.1b`：当前发布的执行记录（步骤状态实时可见）；命中幂等键的上次记录单独提示、不阻断。 */
  const [publishActiveRecord, setPublishActiveRecord] = useState<PublishRecord | undefined>(undefined)
  const [publishDedupeHit, setPublishDedupeHit] = useState<PublishRecord | undefined>(undefined)
  const [publishStepClock, setPublishStepClock] = useState(0)
  /** `P2-5.4`：宿主浏览器工具只读状态与授权代点确认条。 */
  const [browserAssistStatus, setBrowserAssistStatus] = useState<BrowserAssistStatusView | undefined>(undefined)
  const [publishAssistConfirmed, setPublishAssistConfirmed] = useState(false)
  /** `P2-5.7` 方案 C：直连 CDP 一键发布状态与最近一次执行结果。 */
  const [publishCdpStatus, setPublishCdpStatus] = useState<PublishCdpStatusView | undefined>(undefined)
  const [oneClickRunning, setOneClickRunning] = useState(false)
  const [oneClickProgress, setOneClickProgress] = useState<OneClickProgressView | undefined>(undefined)
  const [oneClickResult, setOneClickResult] = useState<OneClickPublishView | undefined>(undefined)
  /** 发布 hero 的「N 项待确认」点击后展开明细，避免只报数量不报内容。 */
  const [publishAttentionOpen, setPublishAttentionOpen] = useState(false)
  const oneClickJobRef = useRef<string | undefined>(undefined)
  /** 渲染步重跑要先提示会覆盖既有成片，确认后才执行。 */
  const [publishRerunTarget, setPublishRerunTarget] = useState<{ readonly recordId: string, readonly step: PublishStepKey } | undefined>(undefined)
  /** `P2-5.3`：发布前确认单输入与台账作品/数据表单（按记录 id 分表）。 */
  const [publishApprovalReviewer, setPublishApprovalReviewer] = useState('')
  const [publishApprovalNote, setPublishApprovalNote] = useState('')
  const [publishPostForms, setPublishPostForms] = useState<Record<string, {
    readonly postUrl: string, readonly accountAlias: string, readonly views: string,
    readonly likes: string, readonly comments: string, readonly note: string,
  }>>({})
  /** 正在等渲染完成并接着整理就绪包的发布记录（渲染轮询驱动，不自己起定时器）。 */
  const [publishPending, setPublishPending] = useState<{ record: PublishRecord, renderId: string } | undefined>(undefined)
  /** 「生成就绪包」进度条：点击即显示，跑完保留可关闭；starting 覆盖首个 RPC 的空窗。 */
  const [publishRunProgressOpen, setPublishRunProgressOpen] = useState(false)
  const [publishRunStarting, setPublishRunStarting] = useState(false)
  const publishPendingRenderRef = useRef<string | undefined>(undefined)
  publishPendingRenderRef.current = publishPending?.renderId
  /** `P2-5.2` 多平台批次进度：逐平台独立记录、串行队列、可取消剩余（失败不连坐）。 */
  const [publishBatch, setPublishBatch] = useState<{
    readonly running: boolean
    readonly cancelRequested: boolean
    readonly rows: readonly {
      readonly platform: string
      readonly recordId?: string
      readonly status: 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped'
      readonly reason?: string
    }[]
  } | undefined>(undefined)
  const publishBatchCancelRef = useRef(false)
  /** 批次当前渲染任务 id：取消时中断它，且不走单条的 publishPending 轮询效应。 */
  const publishBatchRenderRef = useRef<string | undefined>(undefined)
  /** 当前正在编辑覆盖字段的目标平台（不选则不展开覆盖编辑器）。 */
  const [publishEditTarget, setPublishEditTarget] = useState<string | undefined>(undefined)
  /** `P2-5.2`：网络类失败有界自动重试开关（可关，仅 cloud/package）。 */
  const [publishAutoRetry, setPublishAutoRetry] = useState(true)
  /** `P2-5.2` 多作品批量就绪包：项目内逐条时间轴串行队列，可取消剩余。 */
  const [publishWorksBatch, setPublishWorksBatch] = useState<{
    readonly running: boolean
    readonly cancelRequested: boolean
    readonly rows: readonly {
      readonly timelineId: string
      readonly timelineName: string
      readonly recordId?: string
      readonly status: 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped'
      readonly reason?: string
    }[]
  } | undefined>(undefined)
  const publishWorksCancelRef = useRef(false)
  const publishWorksRenderRef = useRef<string | undefined>(undefined)
  /**
   * 发布检查「时间轴没有画面片段」的直达入口：切到「时间轴精剪」，
   * 滚动并高亮视频轨的「选择素材 / 添加片段」行，不替用户自动塞素材。
   */
  const jumpToVideoTrack = (): void => {
    setMode('timeline')
    // 切模式后 paneTimeline 才挂载，等一帧再定位，避免落到还没渲染的节点
    window.setTimeout(() => {
      scrollToPane('paneTimeline')
      const lane = document.querySelector<HTMLElement>('[data-timeline-track="video"]')
      if (lane === null) return
      if (typeof lane.scrollIntoView === 'function') lane.scrollIntoView({ behavior: 'smooth', block: 'center' })
      flashJumpTarget(lane)
    }, 0)
  }
  /** 发布前检查提示「未选平台」时，直达「平台与规格」分组。 */
  const jumpToPublishConfig = (): void => {
    const target = document.querySelector<HTMLElement>('[data-publish-group="platform"]')
    if (target === null) return
    if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ behavior: 'smooth', block: 'center' })
    flashJumpTarget(target)
  }
  /** 发布计划快照（纯函数，按草稿/规格实时重算；真正生成记录时再换新 id）。 */
  const publishPlan = timeline === undefined
    ? undefined
    : buildPublishPlan({
      recordId: 'preview',
      timeline,
      draft: publishSpec,
      spec: exportPreviewFormat,
      durationMs: timelineDurationMs(timeline.tracks),
      estimatedBytes: preflight?.estimate.estimatedBytes,
    })
  /** 四档检查的公共上下文：单平台与多平台批次同一口径，不写两套。 */
  const publishCheckContext = {
    hasVideoClips: timeline?.tracks.some(track => track.kind === 'video' && track.clips.length > 0),
    ffmpegAvailable: ffmpeg === undefined || ffmpeg.available,
    // `P2-5.1b`：远程出口按真实登录态/云端项目/审片链接数判定，未就绪只阻断该出口不连坐
    cloudReady: publishPlan?.exits.includes('cloud-library') === true
      ? authLabel?.signedIn === true && publishCloudProject !== undefined
      : undefined,
    cloudReason: publishCloudNote
      ?? (authLabel?.signedIn === true ? t('cloudExportNeedSync') : t('cloudExportNotSignedIn')),
    reviewReady: publishPlan?.exits.includes('review-link') === true
      ? authLabel?.signedIn === true && reviewShares.length < 10
      : undefined,
    reviewReason: authLabel?.signedIn !== true ? t('reviewLinkNeedSignIn') : undefined,
    reviewShareCount: reviewShares.length,
    pendingReviewNotes: reviewNotes.length === 0 || timeline === undefined
      ? undefined
      : reviewNoteStats(buildReviewRows(reviewNotes, planReviewTargets(timeline))).pending,
    preflightMessages: preflight?.issues.map(issue => issue.message),
    complianceLexicon: DEFAULT_COMPLIANCE_LEXICON,
    complianceIgnore: publishSpec.ignoredCompliance,
  }
  const publishValidation = publishPlan === undefined
    ? undefined
    : validatePublishPlan(publishPlan, publishCheckContext)
  const publishReadiness = publishPlatform === undefined || publishPreview === undefined
    ? undefined
    : platformReadinessCard(publishPlatform, publishPreview.meta)
  const [activeId, setActiveId] = useWorkbenchField(api, 'activeId')
  /** 云就绪探测：登录态与当前项目都确定后，按 clientKey 找到对应云端项目；读不到只禁用云端出口。 */
  useEffect(() => {
    if (authLabel?.signedIn !== true || activeId === undefined) {
      setPublishCloudProject(undefined)
      setPublishCloudNote(authLabel?.signedIn === true
        ? t('cloudExportNeedSync')
        : t('cloudExportNotSignedIn'))
      return undefined
    }
    let cancelled = false
    void apiRef.current.listCloudProjects()
      .then(list => {
        if (cancelled) return
        const found = list.find(item => item.clientKey === activeId)
        setPublishCloudProject(found)
        setPublishCloudNote(found === undefined ? t('cloudExportNeedSync') : undefined)
      })
      .catch(() => {
        if (!cancelled) {
          setPublishCloudProject(undefined)
          setPublishCloudNote(t('cloudExportListFailed'))
        }
      })
    return () => { cancelled = true }
  }, [authLabel?.signedIn, activeId])

  /** 执行中有 running 步骤时走秒表，给云上传这类无进度回调的步骤显示「已用 Ns」。 */
  useEffect(() => {
    if (publishActiveRecord === undefined || !publishActiveRecord.steps.some(step => step.status === 'running')) return undefined
    const timer = window.setInterval(() => { setPublishStepClock(clock => clock + 1) }, 1000)
    return () => { window.clearInterval(timer) }
  }, [publishActiveRecord])

  const [assets, setAssets] = useState<readonly AssetRecord[]>([])
  const [outputs, setOutputs] = useState<readonly OutputFile[]>([])
  const [tasks, setTasksRaw] = useWorkbenchField(api, 'tasks')
  const setTasks = (value: readonly TaskRecord[]): void => {
    setTasksRaw(value)
  }
  // 通用后台任务（文本 / 媒体 / 文件云同步）：状态在宿主账本，切页/刷新后重读。
  const [backgroundJobs, setBackgroundJobs] = useState<readonly BackgroundJobSummary[]>([])
  const [resources, setResources] = useState<readonly ResourceRecord[]>([])
  const [assetFilter, setAssetFilter] = useState<'all' | MediaKind>('all')
  /** 本地产物体积（媒体素材面板顶部的"占了多少磁盘"；只展示，清理交给人自己做）。 */
  const [storageSize, setStorageSize] = useState<{ count: number; totalBytes: number } | undefined>(undefined)
  /** 打开目录失败时的提示（含路径，用户可手动打开）。 */
  const [revealNote, setRevealNote] = useState<string | undefined>(undefined)
  // `T6` 素材区搜索与排序：素材一多（实测 40+）就找不到东西
  const [assetQuery, setAssetQuery] = useState('')
  const [assetSort, setAssetSort] = useState<'newest' | 'oldest' | 'largest' | 'name'>('newest')
  // `B-7`：素材多选（批量删除 `assets/remove-many` / 批量引用到提示词）
  const [selectedAssetIds, setSelectedAssetIds] = useWorkbenchField(api, 'selectedAssetIds')
  // 批量删除被宿主拒（素材被引用）后，亮出"仍要删除"让用户明确承担后果
  const [bulkForceIds, setBulkForceIds] = useState<readonly string[] | undefined>(undefined)
  // 剧集资源只保留一张同款列表：搜索、分类下拉、加入本集。
  const [resourceFilter, setResourceFilter] = useState('')
  /** 其它入口存入提示词后自增，提示词库面板据此重读。 */
  const [promptLibraryRevision, setPromptLibraryRevision] = useState(0)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'dirty' | 'failed'>('saved')
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined)
  /**
   * 「刚刚点开的媒体」：仅用于让素材行保持高亮与「设为参考视频」可用，
   * 与生成表单的 `selectedId` 分开——看片是看片，选素材是选素材，两件事不该互相污染。
   */
  const [openedAssetId, setOpenedAssetId] = useState<string | undefined>(undefined)
  const [previewPath, setPreviewPath] = useWorkbenchField(api, 'previewPath')
  const [name, setName] = useState('')
  const [confirming, setConfirming] = useState<string | undefined>(undefined)
  // 被引用的素材/资源：首次删除被拒后，亮出"仍要删除"（force）让用户明确承担后果
  const [forceTarget, setForceTarget] = useState<string | undefined>(undefined)
  // P2 资产安全：删除剧集/集的内联二次确认（写明连带删除的数量 + 不可恢复）。
  // 与 `confirming` 分开：后者也服务于素材行，语义是「再点一次」；这里是一段可读的确认条。
  const [removeConfirm, setRemoveConfirm] = useState<
    | { readonly kind: 'project'; readonly id: string }
    | { readonly kind: 'episode'; readonly id: string }
    | undefined
  >(undefined)
  // 删除确认条里如实显示会连带删掉几张工作流：打开确认时拉一次，删除口径与 store 对齐。
  const [confirmWorkflows, setConfirmWorkflows] = useState<readonly { readonly id: string; readonly projectId?: string }[]>([])
  // P2 资产安全：同名剧集的合并去重弹层开关（只成一个状态，重复组从 projects 现算）。
  const [dupeOpen, setDupeOpen] = useState(false)
  /** 去重弹层里每组选中的「保留项目 id」；缺省 = 每组第一个。 */
  const [dupeKeep, setDupeKeep] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ text: string; tone: 'info' | 'error' } | undefined>(undefined)
  /** 新一轮「生成就绪包 / 一键发布」开始时清掉上一轮结果卡、进度与顶部提示，避免旧历史混入新进度。 */
  const clearPreviousPublishRun = (): void => {
    setNotice(undefined)
    setOneClickResult(undefined)
    setOneClickProgress(undefined)
    setPublishDedupeHit(undefined)
    setPublishAttentionOpen(false)
    setPublishRunProgressOpen(false)
  }

  // 导演2：生视频连续性检查读本集角色卡（建议态，绝不阻断生成）。
  const [continuityRoleCards] = useWorkbenchField(api, 'roleCards')
  // `A149`：快速创作里直接生成（图片同步；视频 wait:false + 轮询任务；可取消）
  // 生图页与生视频页的提示词、参考图、首帧、在飞状态与结果全部各自一份，互不串。
  const [generateImagePrompt, setGenerateImagePrompt] = useWorkbenchField(api, 'generateImagePrompt')
  const [generateVideoPrompt, setGenerateVideoPrompt] = useWorkbenchField(api, 'generateVideoPrompt')
  // 导演技能按生成方式各记一份：生图与生视频可以分别调教，互不覆盖。
  const [generateImageSkillId, setGenerateImageSkillId] = useState('')
  const [generateVideoSkillId, setGenerateVideoSkillId] = useState('')
  /** 提交前的文本改写阶段：这期间按钮禁用，避免同一份创意重复提交。 */
  const [rewritingPrompt, setRewritingPrompt] = useState(false)
  // 生成中状态按生图/生视频各记一份：一个页签在跑不会挡住另一个页签，也不会显示对方的进度。
  // 放在模块级 store 里：切到别的面板再回来，宿主还在跑的任务能重新接回进度与取消。
  const [generateJobs, setGenerateJobs] = useWorkbenchField(api, 'generateJobs')
  // `F2`：多参考图（**按序**）：首图=底图，其余=风格/脸部参考。
  // 图片走 `images[]`（≥2 张）或 `image`（1 张，兼容 A151）。
  const [generateImages, setGenerateImages] = useWorkbenchField(api, 'generateImages')
  // 视频首帧：与图片参考图完全独立（不再借用 `generateImages[0]`）。
  const [generateVideoFirstFrame, setGenerateVideoFirstFrame] = useWorkbenchField(api, 'generateVideoFirstFrame')
  // 视频额外参考图：与图片参考图、首帧/尾帧/参考视频各自独立；统一从 1 开始编号。
  const [generateVideoReferenceImages, setGenerateVideoReferenceImages] = useWorkbenchField(api, 'generateVideoReferenceImages')
  // 参考图 chip 的拖拽排序：拖着的位置 → 落点（鼠标用户；键盘用前移/后移按钮）
  const [refDragFrom, setRefDragFrom] = useState<number | undefined>(undefined)
  const [refDropAt, setRefDropAt] = useState<number | undefined>(undefined)
  /** 参考图区正在接收外部拖入（素材库 / 资源库），用来点亮落点。 */
  const [refDragOver, setRefDragOver] = useState(false)
  /** 视频额外参考图的拖拽排序状态（与图片参考图同构，但各自独立）。 */
  const [videoRefDragFrom, setVideoRefDragFrom] = useState<number | undefined>(undefined)
  const [videoRefDropAt, setVideoRefDropAt] = useState<number | undefined>(undefined)
  const [videoRefDragOver, setVideoRefDragOver] = useState(false)
  /** 视频槽（首帧 / 尾帧 / 参考视频）正在接收拖入的那一个。 */
  const [slotDrag, setSlotDrag] = useState<'first' | 'last' | 'video' | undefined>(undefined)
  // `G4`：视频生成的尾帧图 / 参考视频 / 真人勾选——随请求透传 `media[]` 与 `realPerson`。
  const [generateLastFrame, setGenerateLastFrame] = useWorkbenchField(api, 'generateLastFrame')
  const [generateRefVideo, setGenerateRefVideo] = useWorkbenchField(api, 'generateRefVideo')
  const [generateRealPerson, setGenerateRealPerson] = useState(false)
  // `B-4`：视频续写显式模式——开启后必须有参考视频，缺则拒绝（不静默降级）。
  const [generateContinuation, setGenerateContinuation] = useState(false)
  const [runningGenerations, setRunningGenerations] = useState<readonly RunningGeneration[]>([])
  // `F1`：面板内就地可改的生成参数（初始值取生效默认值；改了就用改后的）
  const [generateSize, setGenerateSize] = useWorkbenchField(api, 'generateSize')
  const [generateAspect, setGenerateAspect] = useWorkbenchField(api, 'generateAspect')
  const [generateDuration, setGenerateDuration] = useWorkbenchField(api, 'generateDuration')
  // `L1`：生视频分辨率档位（空 = 跟随模型默认）；只有当前模型在宿主下发的名单里才显示。
  const [generateVideoResolution, setGenerateVideoResolution] = useWorkbenchField(api, 'generateVideoResolution')
  // `T2`：单次生成可指定模型（空 = 宿主默认）；图片/视频各记一份，互不覆盖。
  const [generateImageModel, setGenerateImageModel] = useWorkbenchField(api, 'generateImageModel')
  const [generateVideoModel, setGenerateVideoModel] = useWorkbenchField(api, 'generateVideoModel')
  // `T3`：本次生成结果——生成完就地展示，不用滚到底部停靠区找（结构与 previewPath 同构）。
  // 生图与生视频各记一份：各自页签只显示自己的结果，切页不会看到对方的产物。
  const [lastResultImage, setLastResultImage] = useWorkbenchField(api, 'lastResultImage')
  const [lastResultVideo, setLastResultVideo] = useWorkbenchField(api, 'lastResultVideo')
  // `T4`：失败的「下一步」——错误条旁边直接给可点的补救动作，而不是只留一行报错。
  // `T5`：快速路径的风控预检（与融合生图同源）——block 直接禁生成，warn 只提醒不拦。
  // 为什么不是"左物料/中创作/右产物"三栏：DSH 右栏默认只有视口 45%（1280 窗口实测内宽 575px），
  // 260+内容+320 物理放不下；同宽度下正确的做法是**纵向分段 + 高级功能折叠**，
  // 让「提示词 → 参数 → 生成 → 结果」在主视线内闭环，低频块不抢位置。
  // 2026-11-26：快速创作与剧本页的装饰性 module 折叠已移除，两层容器只作结构契约保留。
  // 展示列开合（宽档两栏 / 窄档浮层，见样式表容器查询）
  const [dockOpen, setDockOpen] = useWorkbenchField(api, 'dockOpen')
  // 展示列各块的收起态：高频块（预览）默认展开，低频块（资源/导出/任务）默认收起。
  const [dockFolded, setDockFolded] = useState<{ publish: boolean, sync: boolean, resources: boolean, preview: boolean, assets: boolean, skills: boolean, prompts: boolean, exports: boolean, tasks: boolean }>({
    // 云端同步与发布默认展开：发布是「作品出口」的唯一入口，收起就没人找得到；
    // 其余低频块照旧默认收起。发布面板在所有模式都随右侧栏展示，不因切 tab 变空。
    publish: false, sync: false, resources: true, preview: false, assets: false, skills: false, prompts: false, exports: true, tasks: true,
  })
  const toggleDockFold = (key: keyof typeof dockFolded): void => {
    setDockFolded(current => ({ ...current, [key]: !current[key] }))
  }
  /**
   * 整条标题行都能展开/闭合：点文字、图标或空白处都生效。
   * 标题按钮与折叠箭头自身已绑 toggle；动作区（筛选框、预览放大等）按各自语义响应，
   * 因此在 head 的点击处理里排除这两处，避免一次点击翻两次或误折叠。
   */
  const onDockHeadClick = (key: keyof typeof dockFolded) => (event: ReactMouseEvent<HTMLDivElement>): void => {
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('.iv-pane-actions') !== null || target.closest('.iv-pane-toggle') !== null) return
    toggleDockFold(key)
  }
  /** 预览放大态：双击预览舞台或标题行按钮切换，Esc / 点遮罩还原。 */
  const [previewExpanded, setPreviewExpanded] = useState(false)
  /** 视频先显示首帧缩略图，点播放后才挂带控制的播放器。 */
  const [previewPlaying, setPreviewPlaying] = useState(false)
  /**
   * 「点缩略图上的播放按钮」意图。记下目标路径，交给 `previewTarget.path` 变化的
   * effect 决定播放，避免被 effect 里的复位抢先清掉（2026-12-02 mp4 反复失灵的根因之一）。
   */
  const previewAutoplayPath = useRef<string | undefined>(undefined)
  /**
   * 引用列表统一入口：清掉素材行选中（它会覆盖路径预览），再把目标送到右侧预览。
   *
   * 预览块被折叠时先展开——否则点了缩略图/播放按钮，目标其实已经到了，
   * 但用户看到的是收起的空壳，直觉上就是「点了没反应」。展开点在 `scrollToPane` 之前，
   * 等 React 提交布局变化后再滚动，滚动位置才落在展开后的标题行上。
   */
  const previewAsset = (path: string, kind: MediaKind, autoplay = false): void => {
    const normalized = kindForPath(path, kind)
    previewAutoplayPath.current = autoplay && normalized !== 'image' ? path : undefined
    setSelectedId(undefined)
    setPreviewPath({ path, kind: normalized })
    setPreviewPlaying(previewAutoplayPath.current === path)
    setPreviewExpanded(false)
    setDockFolded(current => (current.preview ? { ...current, preview: false } : current))
    window.setTimeout(() => { scrollToPane('panePreview') }, 0)
  }
  /**
   * 「点媒体 = 看它显示 / 看它播」的通用入口。
   *
   * 素材行、本集资源、剧集资源、画布节点都走这一个语义：点缩略图、点文件名、点播放按钮
   * 结果完全一样——图片显示、视频和音频直接进播放。
   *
   * 关键点是**不在这里抢 `selectedId`**：`previewTarget` 里 `selectedAsset` 优先于
   * `previewPath`，而 `selectedId` 同时还是「设为参考图/参考视频」这类按钮的取值来源。
   * 点一下视频行就把 `selectedId` 挪过去，会连带改掉生成表单的参考素材——用户只是想看看片子。
   * 因此这里只置 `previewPath`，行高亮仍由显式的选中动作负责。
   */
  const openMediaPreview = (path: string, kind: MediaKind): void => {
    const normalized = kindForPath(path, kind)
    previewAsset(path, normalized, normalized === 'video' || normalized === 'audio')
  }
  /**
   * 素材行的打开语义：**点哪里都一样**，并且顺带把这条素材记为「当前素材」。
   *
   * 「当前素材」= 行高亮 + 「设为参考视频」这类动作的取值来源。以前点视频行只切到首帧缩略态、
   * 点播放徽标才播；现在点行 / 点缩略图 / 点文件名 / 点播放徽标全部直接进播放。
   * 记的是 `openedAssetId` 而不是生成表单的 `selectedId`，避免「只想看一眼片子」把
   * 生图/生视频的参考素材悄悄换掉。
   */
  const openAssetPreview = (asset: AssetRecord): void => {
    setOpenedAssetId(asset.id)
    openMediaPreview(asset.path, asset.kind)
  }
  // 首次使用引导：只在「宿主连上了、但一对模型都没接」时自动弹；用户说过「稍后再说」就不再打扰
  const [guideOpen, setGuideOpen] = useState(false)
  /** 顶栏输出目录 chip 点开的配置说明浮层（输出目录只能在宿主配置里改并重启）。 */
  const [outputDirOpen, setOutputDirOpen] = useState(false)
  const [guideDismissed, setGuideDismissed] = useState(false)
  const [connectOpen, setConnectOpen] = useState(false)

  // 左下账号胶囊（兄弟插件）登录/登出后会在同一个 window 广播变更事件：
  // 立刻重拉顶栏登录态，不用等窗口重新获得焦点（顶栏与云同步同源凭证）。
  useEffect(() => {
    const onAuthChanged = (): void => {
      authProbeRef.current = 0
      void loadAuthLabel()
    }
    window.addEventListener(AUTH_CHANGED_EVENT, onAuthChanged)
    return () => { window.removeEventListener(AUTH_CHANGED_EVENT, onAuthChanged) }
  }, [loadAuthLabel])

  // `L1`：分辨率下拉要按「当前生效视频模型」决定显隐。模型名不在浏览器包里硬编码，
  // 名单由宿主下发；自动模式（generateVideoModel 为空）时用宿主解析出的默认模型名。
  const [defaultVideoModel, setDefaultVideoModel] = useState<string>('')
  const [defaultVideoResolution, setDefaultVideoResolution] = useState<string>('')
  useEffect(() => {
    let alive = true
    api.modelsCatalog()
      .then(view => {
        if (alive) {
          setDefaultVideoModel(view.defaults?.video ?? '')
          setDefaultVideoResolution(view.defaults?.resolution ?? '')
        }
      })
      .catch(() => {
        if (alive) { setDefaultVideoModel(''); setDefaultVideoResolution('') }
      })
    return () => { alive = false }
  }, [api])
  // 默认值保存后 health 会刷新；把下拉依赖的默认模型/分辨率同步到最新值，
  // 避免界面已显示新默认、提交却仍按旧默认（尤其参考视频/工作流会读这里）。
  useEffect(() => {
    if (health.status !== 'ok' || health.defaults === undefined) return
    const defaults = health.defaults
    if ('videoModel' in defaults) {
      setDefaultVideoModel(typeof defaults.videoModel === 'string' ? defaults.videoModel : '')
    }
    if ('videoResolution' in defaults) {
      setDefaultVideoResolution(typeof defaults.videoResolution === 'string' ? defaults.videoResolution : '')
    }
  }, [health])
  /** 剧本分区 tab 的 roving 键盘模型：←/→/Home/End 切换并把焦点跟过去。 */
  const onScriptTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number): void => {
    const last = SCRIPT_TABS.length - 1
    const next = event.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
        : event.key === 'Home' ? 0
          : event.key === 'End' ? last : -1
    if (next < 0) return
    event.preventDefault()
    const key = SCRIPT_TABS[next]!.key
    setScriptTab(key)
    requestAnimationFrame(() => {
      document.querySelector<HTMLButtonElement>(`[data-script-tab="${key}"]`)?.focus()
    })
  }
  /** 结果卡 / 失败条的锚点：生成结束后自动滚到它，省掉用户找。 */
  const generateOutcomeRef = useRef<HTMLDivElement | null>(null)

  // `B-16` 导出历史（`A-11`）：发起导出时记一笔，终态回写；面板据此刷新。
  const [exportRecordId, setExportRecordId] = useState<string | undefined>(undefined)
  const [exportsTick, setExportsTick] = useState(0)
  // `B-17` 帮助浮层（快捷键 + 模式说明）。
  const [helpOpen, setHelpOpen] = useState(false)
  // `L1` 版本提示：查 npm 上有没有比本机新的版本（方案见 docs/UPDATE-NOTICE-PLAN.md）。
  const [updateStatus, setUpdateStatus] = useState<PluginUpdateStatus | null>(null)
  const [updateBusy, setUpdateBusy] = useState(false)
  const [updateFailed, setUpdateFailed] = useState(false)
  /** 宿主没有插件页导航时，「去更新」改为在弹层里给手动路径。 */
  const [updateManualHint, setUpdateManualHint] = useState(false)

  // 集：剧集下的第二层实体。`activeEpisodeId` 指向当前正在编辑的集；
  // 资源面板的「本集已选 / 剧集全部」由 `episodeResourceView` 切换。
  const [episodes, setEpisodes] = useState<readonly EpisodeRecord[]>([])
  const [activeEpisodeId, setActiveEpisodeId] = useWorkbenchField(api, 'activeEpisodeId')
  // 取图 effect 要读"此刻选中的集"，但依赖里只放 activeEpisodeId 本身；ref 承载渲染快照。
  const activeEpisodeIdRef = useRef(activeEpisodeId)
  activeEpisodeIdRef.current = activeEpisodeId
  /**
   * 当前的集列表快照。取图 effect 要判断「这个集是不是本剧的」，
   * 但把 `episodes` 放进依赖会让集列表每次刷新都重新取图，所以用 ref 承载快照。
   */
  const episodesRef = useRef(episodes)
  episodesRef.current = episodes
  // 角色卡与各分区提取设置按剧集保存/恢复；剧本文本属于本剧（项目）一份，切集不变
  useEffect(() => { switchPipelineEpisode(apiRef.current, activeEpisodeId ?? '') }, [activeEpisodeId])
  const [episodeResourceView, setEpisodeResourceView] = useState<'selected' | 'all'>('selected')
  const [episodeRenaming, setEpisodeRenaming] = useState(false)
  const [episodeRenameValue, setEpisodeRenameValue] = useState('')
  /** 集号草稿：可留空，留空沿用当前集号（默认从 0 起）。 */
  const [episodeNoValue, setEpisodeNoValue] = useState('')
  /** 主区标签页：内容生产（生成） / 提取提示词（引用提取与本集提示词库）。 */
  const [quickTab, setQuickTab] = useWorkbenchField(api, 'quickTab')
  /** 内容生产页的生成方式：生图（参考图可选）/ 融合生图 / 生视频。 */
  const [storedCreateTab, setCreateTab] = useWorkbenchField(api, 'createTab')
  // 融合生图已下线：老会话里持久化的 'fusion' 统一落回生图页。
  const createTab = storedCreateTab === 'video' ? 'video' : 'image'
  /** 剧本生成页的分区：分镜 / 素材提取 / 音色 / 轨迹（默认分镜）。 */
  const [scriptTab, setScriptTab] = useWorkbenchField(api, 'scriptTab')
  /** `P0-3`：音色卡（逐行配音按说话人名匹配音色），与「音色」分区同一份状态。 */
  const [voiceCards] = useWorkbenchField(api, 'voiceCards')
  /** 素材提取页当前要提取的类型，切到别的 tab 再回来仍保持。 */
  const [extractCategory, setExtractCategory] = useState<'role' | 'scene' | 'costume' | 'prop'>('role')
  // 启用中的制作技能：生成剧本页与分段页共用这一份，两处下拉始终同步。
  // 以后新增 production 技能会自动出现在两个地方；其他类型不在这两处下拉里显示。
  const [directorSkills, setDirectorSkills] = useState<readonly SkillRecord[]>([])
  /** 提示词辅助 skill（三个内置：prompt-expand / prompt-optimize / prompt-visualize）。 */
  const [promptSkills, setPromptSkills] = useState<readonly PromptSkillOption[]>([])

  useEffect(() => {
    if (typeof apiRef.current.listPromptSkills !== 'function') return
    let alive = true
    void apiRef.current.listPromptSkills()
      .then(skills => { if (alive) setPromptSkills(skills) })
      .catch(() => { if (alive) setPromptSkills([]) })
    return () => { alive = false }
  }, [])

  /** 拉取启用中的制作 Skill；失败时退回空列表，不阻断主链路。 */
  const reloadDirectorSkills = useCallback(async (): Promise<void> => {
    try {
      setDirectorSkills(await apiRef.current.listSkills('production', true))
    } catch {
      setDirectorSkills([])
    }
  }, [])

  useEffect(() => {
    void reloadDirectorSkills()
  }, [reloadDirectorSkills])

  // 剧本模块：文本模型目录、分段方式与导演 Skill（都服务于本集工作区的「开始分段」）。
  // 目录按需拉一次；宿主没装配文本模型时接口会报错，这里只提示不阻断规则分段。
  const [scriptModels, setScriptModels] = useState<readonly TextModelOption[]>([])
  const [scriptTextModel, setScriptTextModel] = useState('')
  const [scriptSkillId, setScriptSkillId] = useState('')
  // 技能选择完全由用户决定：不默认选中任何制作技能（空 = 不套技能）。

  useEffect(() => {
    let alive = true
    const load = () => {
      void apiRef.current.listTextModels()
        .then(catalog => { if (alive) setScriptModels(catalog.models) })
        .catch((error: unknown) => {
          // 目录拉取失败（宿主未装配文本模型）不重试：手动加段照常可用，重试留给下次刷新
          if (!alive) return
          setNotice({
            text: `${t('scriptModelsFailed')}：${error instanceof Error ? error.message : String(error)}`,
            tone: 'error',
          })
        })
    }
    load()
    // 模型详情里点 ↻ 刷新成功（如充值后恢复）会广播刷新事件，文本模型下拉要跟着重拉，
    // 否则欠费期间挂载后拿到的旧目录会一直卡住，充值了也不出现网关文本模型。
    window.addEventListener(MODEL_CATALOG_REFRESHED_EVENT, load)
    return () => { alive = false; window.removeEventListener(MODEL_CATALOG_REFRESHED_EVENT, load) }
  }, [t])

  // 文本模型目录只含文本模型；已移除「默认规则」，空值/失效值一律落到第一个真实模型。
  // 关键：select 在无匹配项时 DOM 会显示第一个 option，但 state 仍是空——必须同步 state，
  // 否则界面看着选了模型、请求却不带 provider/model。
  useEffect(() => {
    if (scriptModels.length === 0) return
    if (scriptModels.some(model => `${model.provider}::${model.id}` === scriptTextModel)) return
    setScriptTextModel(`${scriptModels[0]!.provider}::${scriptModels[0]!.id}`)
  }, [scriptModels, scriptTextModel])

  /**
   * 没有可用文本模型时弹出登录框，引导用户配置。
   * 各需要模型的功能面板在用户点动作前调用它；模型可用时返回 true 继续执行。
   */
  const needTextModel = useCallback((): boolean => {
    if (scriptModels.length > 0) return true
    setConnectOpen(true)
    return false
  }, [scriptModels.length])

  /** 文本模型下拉值 `provider::id` → 拆段入参；`rules` / 空值走内置默认规则。 */
  const scriptTextModelChoice = ((): { provider: string; model: string } | undefined => {
    if (scriptTextModel === '' || scriptTextModel === 'rules') return undefined
    const separator = scriptTextModel.indexOf('::')
    if (separator <= 0) return undefined
    const provider = scriptTextModel.slice(0, separator)
    const model = scriptTextModel.slice(separator + 2)
    return model === '' ? undefined : { provider, model }
  })()

  /**
   * 两个阻断式浮层的焦点管理（R6-3）：打开移入、Tab 循环、Esc 关闭、关闭后归还。
   *
   * 它们的开合方式不一样（帮助是 boolean、默认值编辑器是"draft 是否存在"），
   * 但焦点行为必须一致，否则用户在两个浮层里会得到两种 Tab 手感。
   */
  const helpPanelRef = useRef<HTMLDivElement>(null)
  const defaultsPanelRef = useRef<HTMLDivElement>(null)
  const modelDetailsRef = useRef<HTMLDivElement>(null)
  const outputDirPanelRef = useRef<HTMLDivElement>(null)
  const closeHelp = useCallback(() => { setHelpOpen(false) }, [])
  const closeDefaults = useCallback(() => { setDefaultsDraft(undefined); setWatermarkDraft(undefined) }, [])
  const closeModelDetails = useCallback(() => { setModelDetailsOpen(false) }, [])
  const closeOutputDir = useCallback(() => { setOutputDirOpen(false) }, [])
  useDialogFocus(helpOpen, helpPanelRef, closeHelp)
  useDialogFocus(defaultsDraft !== undefined, defaultsPanelRef, closeDefaults)
  // 关闭后焦点回到参数条上那个入口，不然 Esc 一次就把人丢回文档开头
  useDialogFocus(modelDetailsOpen, modelDetailsRef, closeModelDetails, '[data-model-details-toggle="true"]')
  useDialogFocus(outputDirOpen, outputDirPanelRef, closeOutputDir, '[data-output-dir-chip="true"]')

  /**
   * 查一次新版本。
   * @param force - 跳过宿主 30 分钟缓存（用户手动点「检查更新」时才需要）。
   */
  const checkUpdate = useCallback(async (force: boolean): Promise<void> => {
    setUpdateBusy(true)
    setUpdateFailed(false)
    try {
      const status = await apiRef.current.checkUpdate(force)
      setUpdateStatus(status)
      // 失败答案也记一次：不然断网时会每次开面板都重试一遍；时间戳只影响"静默检查"的频率。
      try { localStorage.setItem(UPDATE_CHECK_STAMP_KEY, String(Date.now())) } catch { /* 不记也不影响本次结果 */ }
    } catch {
      setUpdateFailed(true)
    } finally {
      setUpdateBusy(false)
    }
  }, [])

  /**
   * 「去更新」：交给 DSH 插件页的官方更新流程（有进度、失败会回滚原版本）。
   *
   * 不在插件里自己调更新：更新会先卸载本插件，弹层连同它的进度和失败信息一起消失，
   * 用户只会看到界面卡住。详见 docs/UPDATE-NOTICE-PLAN.md。
   */
  const openPluginUpdate = useCallback((): void => {
    if (updateStatus?.latest === undefined) return
    if (props.openPluginPage !== undefined) {
      props.openPluginPage()
      setHelpOpen(false)
      return
    }
    // 老版宿主没有插件页导航：留在弹层里给出手动路径（提示条会被后台刷新清掉，不能只靠它）。
    setUpdateManualHint(true)
  }, [props.openPluginPage, updateStatus?.latest])

  // 每天一次静默检查：用户不点帮助，也能在顶栏看到「有新版本」。
  useEffect(() => {
    if (props.autoCheckUpdate !== true || health.status !== 'ok') return
    let stamp = 0
    try { stamp = Number(localStorage.getItem(UPDATE_CHECK_STAMP_KEY) ?? '0') } catch { stamp = 0 }
    if (Number.isFinite(stamp) && stamp > 0 && Date.now() - stamp < UPDATE_CHECK_INTERVAL_MS) return
    void checkUpdate(false)
  }, [props.autoCheckUpdate, health.status, checkUpdate])

  // 打开帮助时补查一次：还没查过才查，宿主缓存兜住 30 分钟内的重复开合。
  useEffect(() => {
    if (!helpOpen || health.status !== 'ok' || updateStatus !== null || updateBusy) return
    void checkUpdate(false)
  }, [helpOpen, health.status, updateStatus, updateBusy, checkUpdate])

  // 手动路径提示只服务于"这次打开"：关掉弹层就清掉，下次不会留着上一次的提醒。
  useEffect(() => { if (!helpOpen) setUpdateManualHint(false) }, [helpOpen])


  /** 生成后刷新当前项目的素材列表。 */
  const refreshAssetsAfterGenerate = async (): Promise<void> => {
    if (activeId === undefined) return
    try {
      setAssets(await apiRef.current.listAssets(activeId))
    } catch {
      // 刷新失败不影响"已生成"的结论，下一次轮询会纠正
    }
  }

  /** 追加一张视频参考图（与图片参考图同口径：按序、去重、统一上限）。 */
  const addVideoReferenceImage = (path: string | undefined): void => {
    if (path === undefined) return
    if (generateVideoReferenceImages.includes(path)) return
    if (generateVideoReferenceImages.length >= MAX_REFERENCE_IMAGES) {
      setNotice({ text: t('generateRefsFull'), tone: 'error' })
      return
    }
    setGenerateVideoReferenceImages([...generateVideoReferenceImages, path])
    setNotice({ text: `${t('referenceAsset')}：${baseName(path)}`, tone: 'info' })
  }

  /** 追加一张参考图（`F2`）：按序追加、去重、封顶 8 张；视频模式下进视频参考图槽。 */
  const addReferenceImage = (path: string | undefined): void => {
    if (createTab === 'video') {
      addVideoReferenceImage(path)
      return
    }
    if (path === undefined) return
    if (generateImages.includes(path)) return
    if (generateImages.length >= MAX_REFERENCE_IMAGES) {
      setNotice({ text: t('generateRefsFull'), tone: 'error' })
      return
    }
    setGenerateImages([...generateImages, path])
    setNotice({ text: `${t('referenceAsset')}：${baseName(path)}`, tone: 'info' })
  }

  /** 视频首帧独立保存：不读写生图参考图，两个页签各管各的。 */
  const setFirstFrame = (path: string): void => {
    setGenerateVideoFirstFrame(path)
  }

  /** 参考图排序（`F2`）：把 from 位置移到 to 位置（拖拽落点或箭头按钮共用）。 */
  const moveReferenceImage = (from: number, to: number): void => {
    if (from === to || to < 0 || to >= generateImages.length) return
    const next = [...generateImages]
    const [moved] = next.splice(from, 1)
    if (moved === undefined) return
    next.splice(to, 0, moved)
    setGenerateImages(next)
  }

  /** 视频参考图排序：与图片参考图同构。 */
  const moveVideoReferenceImage = (from: number, to: number): void => {
    if (from === to || to < 0 || to >= generateVideoReferenceImages.length) return
    const next = [...generateVideoReferenceImages]
    const [moved] = next.splice(from, 1)
    if (moved === undefined) return
    next.splice(to, 0, moved)
    setGenerateVideoReferenceImages(next)
  }

  /**
   * 视频参考素材序列（`G4`）：首帧（若有）+ 参考图（多张）+ 尾帧 + 参考视频。
   * 与工具 `media[]` 同构；`media` 存在时工具的 `image` 字段被忽略，
   * 所以首帧也必须进这个数组，不能只发 `image`。
   */
  const buildVideoMedia = (): MediaReference[] => {
    const entries: MediaReference[] = []
    if (generateVideoFirstFrame !== undefined) entries.push({ image: generateVideoFirstFrame, type: 'first_frame' })
    for (const path of generateVideoReferenceImages) entries.push({ image: path, type: 'reference_image' })
    if (generateLastFrame !== undefined) entries.push({ image: generateLastFrame, type: 'last_frame' })
    if (generateRefVideo !== undefined) entries.push({ video: generateRefVideo, type: 'reference_video' })
    return entries
  }

  /**
   * 生成成功后的统一收尾（`T3`）：把产物挂到「本次结果」里就地展示，再刷新素材、清空提示词。
   * 图片（同步返回）与视频（轮询回调）走同一条路径，避免两处逻辑漂移。
   * @param kind - 产物类型（决定缩略图用 img 还是 video）。
   * @param path - 产物路径。
   * @param provider - 实际提交的服务商（`#6` 来源展示）；宿主没回报就留空，界面显示「未知」。
   * @param model - 实际提交的模型 id（同上），不拿激活服务商/选中模型顶替。
   */
  const finishGenerate = (kind: GenerateKind, path: string, provider?: string, model?: string, notes?: readonly string[]): void => {
    const resultNotes = notes !== undefined && notes.length > 0 ? notes : undefined
    if (kind === 'video') {
      setLastResultVideo({ path, kind, provider, model, ...(resultNotes === undefined ? {} : { notes: resultNotes }) })
      setGenerateVideoPrompt('')
    } else {
      setLastResultImage({ path, kind, provider, model, ...(resultNotes === undefined ? {} : { notes: resultNotes }) })
      setGenerateImagePrompt('')
    }
    void refreshAssetsAfterGenerate()
    setNotice({
      text: resultNotes === undefined ? t('generateDone') : `${t('generateDone')}：${resultNotes.join(' ')}`,
      tone: 'info',
    })
  }

  /** 结束某个页签的在飞状态（成功/失败/取消都走这里，只动这一种）。 */
  const clearGenerateJob = (kind: GenerateKind): void => {
    setGenerateJobs(current => {
      if (current[kind] === undefined) return current
      const next = { ...current }
      delete next[kind]
      return next
    })
  }

  /** 更新某个页签的在飞状态（只动这一种，另一个页签不受影响）。 */
  const patchGenerateJob = (kind: GenerateKind, patch: Partial<GenerateJobState>): void => {
    setGenerateJobs(current => {
      const existing = current[kind]
      if (existing === undefined) return current
      return { ...current, [kind]: { ...existing, ...patch } }
    })
  }

  /** 清空某个页签的提示词（成功后只清自己这一份）。 */
  const clearGeneratePrompt = (kind: GenerateKind): void => {
    if (kind === 'video') setGenerateVideoPrompt('')
    else setGenerateImagePrompt('')
  }

  /** 发一次生成（图片同步等待；视频立刻拿 taskId 交给轮询）。 */
  const runGenerate = async (mediaMode: GenerateKind): Promise<void> => {
    let prompt = (mediaMode === 'video' ? generateVideoPrompt : generateImagePrompt).trim()
    if (prompt === '') return
    if (activeId === undefined) {
      setNotice({ text: t('generateNeedsProject'), tone: 'error' })
      return
    }
    // 生图/生视频的提示词辅助 skill 都统一在宿主工具里应用；这里只把显式选择透传为
    // promptSkill，空串表示不加载任何技能（用户没选就不做提示词技能优化）。
    setRewritingPrompt(false)
    // `F3`：进度条起点（本地点击时间）；拿到服务器 startedAt 后再校正
    setGenerateJobs(current => ({ ...current, [mediaMode]: { startedAt: Date.now(), cancelling: false } }))
    // `B-4`：续写显式模式——必须有参考视频；缺则响亮拒绝，绝不静默降级成普通生视频。
    if (mediaMode === 'video' && generateContinuation && generateRefVideo === undefined) {
      clearGenerateJob('video')
      setNotice({ text: t('videoContinuationNeedsRefVideo'), tone: 'error' })
      return
    }
    let pendingTaskId: string | undefined
    try {
      // 两个页签的参考素材完全隔离：生图只带生图参考图，生视频只带视频槽（首帧/参考图/尾帧/参考视频）。
      const references = mediaMode === 'image' ? generateImages : []
      const first = references[0]
      const videoMedia = mediaMode === 'video' ? buildVideoMedia() : []
      const result = await apiRef.current.generateMedia({
        mediaMode,
        prompt,
        projectId: activeId,
        // 提示词辅助 skill：只透传显式选择；留空 = 不加载技能
        ...(mediaMode === 'image' ? generateImageSkillId : generateVideoSkillId) === ''
          ? {}
          : { promptSkill: mediaMode === 'image' ? generateImageSkillId : generateVideoSkillId },
        // 产物按「剧集名-E集数-序号」命名，因此要把当前选中的集带过去
        ...activeEpisodeId === undefined ? {} : { episodeId: activeEpisodeId },
        // `F2`：1 张走单图字段（工具侧 image 优先于 images，别两个一起发）；
        // ≥2 张才发按序 `images`（首图=底图，其余=风格/脸部参考）。
        ...mediaMode === 'image' && references.length > 0
          ? references.length === 1 ? { image: first as string } : { images: references }
          : {},
        // `G4`：视频槽（首帧/参考图/尾帧/参考视频/真人勾选）随请求透传
        ...videoMedia.length > 0 ? { media: videoMedia } : {},
        ...mediaMode === 'video' && generateRealPerson ? { realPerson: true } : {},
        // `B-4`：续写显式模式——宿主要按"紧接参考视频往后拍"处理（缺参考视频已在上面拦截）。
        ...mediaMode === 'video' && generateContinuation && generateRefVideo !== undefined ? { continuation: true } : {},
        // 显式选择的模型才下发；「自动（跟随当前生效值）」由宿主按运行时默认解析。
        // 不把默认模型当显式值硬塞进请求：否则参考视频/多关键帧的能力默认会被
        // 全局默认（例如 seedance）盖掉，且默认保存后客户端旧状态会覆盖新默认。
        ...(() => {
          const explicit = (mediaMode === 'video' ? generateVideoModel : generateImageModel).trim()
          return explicit === '' ? {} : { model: explicit }
        })(),
        ...mediaMode === 'image'
          ? generateSize.trim() === '' ? {} : { size: generateSize.trim() }
          : {
              ...generateAspect.trim() === '' ? {} : { aspectRatio: generateAspect.trim() },
              ...Number(generateDuration) > 0 ? { duration: Number(generateDuration) } : {},
              // `L1`：只有显式选中的分辨率才下发；「自动」交由宿主解析运行时默认
              // （含模型默认档位与参考视频能力约束），不在客户端写死默认档位。
              ...generateVideoResolution.trim() === '' ? {} : { resolution: generateVideoResolution.trim() },
            },
        // 图片与视频**都**走非阻塞：只有立刻拿到 `taskId`，「生成中」的取消按钮才有 id 可发。
        // 图片以前是同步等待（wait 缺省 true），取消按钮点了只能空转（2026-11-26 真机反馈）。
        // 刷新页面后凭 `origin` 把仍在跑的任务接回对应页签。
        origin: mediaMode === 'video' ? 'quick-video' : 'quick-image',
        wait: false,
      })
      if (result.pending === true && result.taskId !== undefined) {
        pendingTaskId = result.taskId
        patchGenerateJob(mediaMode, { taskId: result.taskId })
        return
      }
      if (result.path === undefined) {
        setNotice({ text: t('generateFailed'), tone: 'error' })
      } else {
        finishGenerate(mediaMode, result.path, result.provider, result.model, result.notes)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setNotice({ text: `${t('generateFailed')}：${message}`, tone: 'error' })
      // `T4`：失败不止报错——同时给出可点的补救动作
    } finally {
      // 已交给轮询的任务不能在这里清掉「生成中」，否则取消按钮会提前消失
      if (pendingTaskId === undefined) clearGenerateJob(mediaMode)
    }
  }

  /**
   * 取消某个页签的在飞生成：`tasks/cancel` 中断宿主侧任务，终态（`cancelled`）由轮询回写。
   * 拿不到 `taskId` 说明这条请求不可中断，如实告知，不假装已经停了。
   */
  const cancelGenerate = (kind: GenerateKind): void => {
    const id = generateJobs[kind]?.taskId
    if (id === undefined) {
      setNotice({ text: t('generateCannotCancel'), tone: 'error' })
      return
    }
    patchGenerateJob(kind, { cancelling: true })
    void (async () => {
      try {
        const cancelled = await apiRef.current.cancelTask(id)
        if (cancelled) {
          setNotice({ text: t('generateCancelling'), tone: 'info' })
          return
        }
        // 宿主已经找不到这个任务（多半刚跑完）：拉一次账本让界面立刻收敛
        patchGenerateJob(kind, { cancelling: false })
        await loadTasks()
      } catch (error) {
        patchGenerateJob(kind, { cancelling: false })
        const message = error instanceof Error ? error.message : String(error)
        setNotice({ text: `${t('generateFailed')}：${message}`, tone: 'error' })
      }
    })()
  }

  /** 当前页签在飞状态与结果：切页只显示这一页自己的，不串另一页。 */
  const imageJob = generateJobs.image
  const videoJob = generateJobs.video
  const activeLastResult = createTab === 'video' ? lastResultVideo : lastResultImage
  const activeGenerateJob = createTab === 'video' ? videoJob : imageJob
  const dismissActiveLastResult = (): void => {
    if (createTab === 'video') setLastResultVideo(undefined)
    else setLastResultImage(undefined)
  }

  // `T4` 自动定位：当前页签的结果卡一出现就滚进视口（smooth；已在视口内则等同无操作）。
  useEffect(() => {
    if (activeLastResult === undefined) return
    const node = generateOutcomeRef.current
    if (node === null || typeof node.scrollIntoView !== 'function') return
    node.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [activeLastResult])

  /**
   * 断点接管：刷新页面 / 新会话后，宿主账本里仍在排队或运行的快速创作任务
   * 按 `origin` 接回对应页签。任务在宿主跑，界面的在飞状态不能因为客户端重开就没了。
   */
  useEffect(() => {
    for (const kind of ['image', 'video'] as const) {
      if (generateJobs[kind] !== undefined) continue
      const origin = kind === 'image' ? 'quick-image' : 'quick-video'
      const row = tasks.find(task => task.origin === origin
        && (task.status === 'queued' || task.status === 'running')
        && (activeId === undefined || task.projectId === activeId))
      if (row === undefined) continue
      const started = Date.parse(row.createdAt)
      setGenerateJobs(current => current[kind] === undefined
        ? {
            ...current,
            [kind]: {
              startedAt: Number.isFinite(started) ? started : Date.now(),
              taskId: row.id,
              cancelling: false,
            },
          }
        : current)
    }
  }, [tasks, generateJobs, activeId, setGenerateJobs])

  /** 追踪非阻塞生成：任务结束（成功/失败/取消）时收尾，只清对应页签。 */
  useEffect(() => {
    for (const kind of ['image', 'video'] as const) {
      const taskId = generateJobs[kind]?.taskId
      if (taskId === undefined) continue
      const row = tasks.find(task => task.id === taskId)
      // 排队与运行都算在飞：宿主队列会让任务先落 queued，不能当它已经结束。
      if (row === undefined || row.status === 'running' || row.status === 'queued') continue
      clearGenerateJob(kind)
      if (row.status === 'succeeded') {
        // `T3`：非阻塞返回的产物路径从任务账本拿，同样就地展示到对应页签
        if (row.outputPath !== undefined) {
          finishGenerate(kind, row.outputPath, row.provider, row.model, row.notes)
        } else {
          void refreshAssetsAfterGenerate()
          clearGeneratePrompt(kind)
          setNotice({ text: t('generateDone'), tone: 'info' })
        }
        continue
      }
      if (row.status === 'cancelled') {
        setNotice({ text: t('generateCancelled'), tone: 'info' })
        continue
      }
      const error = row.error ?? ''
      // 任务已在服务商后台创建，只是本次等待没拿到结果：用「获取结果失败」而不是
      // 「生成失败」，并完整展示带任务号的错误，避免用户误以为可以立刻重提。
      const retrievalFailed = /获取生成结果超时|轮询超时|任务状态连续失败/.test(error)
      setNotice({
        text: `${t(retrievalFailed ? 'generateRetrievalFailed' : 'generateFailed')}：${error}`,
        tone: 'error',
      })
    }
  }, [generateJobs, tasks, activeId])

  // `F3`：在飞生成的 `startedAt`（`tasks/running`）——已用时与进度条的数据源。
  // 宿主注册表在生成**开始前**就落账，拿到 taskId 时这条一定在；统一轮询每跳
  // （refreshTick）顺带刷新，所有在飞任务结束后自然停。
  const hasGeneratingJob = imageJob !== undefined || videoJob !== undefined
  const imageTaskId = imageJob?.taskId
  const videoTaskId = videoJob?.taskId
  useEffect(() => {
    if (!hasGeneratingJob) { setRunningGenerations([]); return }
    let stale = false
    void (async () => {
      try {
        const rows = await apiRef.current.listRunningTasks()
        if (!stale) setRunningGenerations(rows)
      } catch {
        // 拿不到就用本地点击时间兜底，不打扰用户
      }
    })()
    return () => { stale = true }
  }, [hasGeneratingJob, imageTaskId, videoTaskId, refreshTick])

  // `F3`：已用时起点——优先 `tasks/running` 的 startedAt（宿主口径），
  // 退化到本地点击时间（图片同步生成没有 taskId 可对）。
  const elapsedStartedAt = (job: GenerateJobState | undefined): number | undefined => {
    if (job === undefined) return undefined
    const stamp = runningGenerations.find(entry => entry.id === job.taskId)?.startedAt
    const parsed = stamp === undefined ? Number.NaN : Date.parse(stamp)
    return Number.isNaN(parsed) ? job.startedAt : parsed
  }
  const imageElapsedSeconds = useElapsedSeconds(elapsedStartedAt(imageJob))
  const videoElapsedSeconds = useElapsedSeconds(elapsedStartedAt(videoJob))
  const activeElapsedSeconds = createTab === 'video' ? videoElapsedSeconds : imageElapsedSeconds

  const activeProject = projects.find(project => project.id === activeId)
  /**
   * 画布一集一图（2026-12-02）：进入工作流模式 / 切项目 / 切集时，读回**当集**的流程文档。
   *
   * 集工作流的 id 由 `episodeWorkflowId` 固定为 `wfl-ep-<集id>`，和 `workflows/sync-episode`
   * 写图时的 id 完全一致——所以不会拿别的集的图冒充当集，也不会因为反复同步越堆越多。
   * 当集还没导入过时给一张空图，同样用这个固定 id：一键导入 / 手工编辑都落在同一张图上。
   *
   * 切集前若当前图有未落库改动（`dirty`），先 await 落库再换图。画布另有 800ms 去抖自动
   * 保存，但切集是显式动作，等它写完才换图，绝不把用户刚拖的节点吞掉。
   */
  useEffect(() => {
    if (mode !== 'workflow' || activeProject === undefined) return
    const project = activeProject
    let stale = false
    void (async () => {
      try {
        const current = workflowRef.current
        // 离开这张图之前必须把它的改动落库，否则切走就等于丢。
        // 两个口径都要照顾到：状态是 dirty 的要写；即使已经 saved，也可能是
        // 800ms 去抖窗口里刚改过又赶上状态尚未翻转——`saveWorkflow` 是幂等覆盖，
        // 多写一次比丢一次划算，所以只要图存在就写。（空图也写：它是当集的占位，
        // 写进去不会污染别集。）
        if (current !== undefined) {
          // 快照取调用瞬间的 workflRef：await 期间用户可能还在改，取旧值会丢最后一笔。
          const snapshot = workflowRef.current
          const save = async (): Promise<void> => {
            if (snapshot === undefined) return
            // 本集已被删除：宿主级联清掉了它的固定工作流，绝不能把旧图写回去再造成孤儿。
            // 直接查 ref 快照，不依赖删集动作里 setWorkflow 的批处理时序。
            if (snapshot.id.startsWith('wfl-ep-')) {
              const episodeId = snapshot.id.slice('wfl-ep-'.length)
              if (!episodesRef.current.some(ep => ep.id === episodeId && ep.projectId === snapshot.projectId)) return
            }
            await apiRef.current.saveWorkflow({
              id: snapshot.id, projectId: snapshot.projectId, name: snapshot.name,
              nodes: snapshot.nodes, edges: snapshot.edges,
            })
          }
          try {
            await save()
          } catch (first) {
            // 真实宿主里保存偶发 transport 抖动：重试一次再决定要不要拦住切图
            try {
              await save()
            } catch {
              // 还是失败就**不换图**：留在当前集上，让用户看到错误并自行重试，
              // 而不是默默把他的分镜属性换掉（这正是"切回来属性没了"的成因之一）。
              if (stale) return
              setNotice({ text: first instanceof Error ? first.message : String(first), tone: 'error' })
              return
            }
          }
        }
        if (stale) return
        const rows = await apiRef.current.listWorkflows(project.id)
        if (stale) return
        // 只认**属于本剧**的集：切项目后 `activeEpisodeId` 可能仍是上一部剧的集 id，
        // 拿它去算 `wfl-ep-<别集的集id>` 会查不到 → 新建空图 → 下次切回原剧时
        // 这张空图就把原集的图覆盖掉了（用户看到"分镜属性没了"的真正成因之一）。
        const rawEpisodeId = activeEpisodeIdRef.current
        const episodeId = rawEpisodeId !== undefined
          && episodesRef.current.some(episode => episode.id === rawEpisodeId && episode.projectId === project.id)
          ? rawEpisodeId
          : undefined
        const targetId = episodeId === undefined ? undefined : episodeWorkflowId(episodeId)
        // 没选集时回落到项目级工作流（原来的 rows[0] 行为）：未建集的项目画布照样能用。
        // 选了集就只认该集的固定 id，绝不拿别集的图或项目级图冒充当集。
        const existing = targetId === undefined ? rows[0] : rows.find(row => row.id === targetId)
        if (existing !== undefined) {
          savedShotFieldsRef.current = shotFieldsSignature(existing.nodes)
          // 画布只按 record.id 重新播种，同一 id 但内容变了（切回来时刚写过盘、
          // 或别处同步过）不会重播——这里显式打一次「外部改动」标记，让画布重播。
          // 但**正在编辑的同一张图不能被盘上的内容盖回去**：去抖还没落库时读到的是旧值，
          // 覆盖就等于吞掉用户刚敲的字（现场「输入一闪就没了」的另一条路径）。
          setWorkflow(current => {
            if (current !== undefined && current.id === existing.id) {
              const editing = workflowStateRef.current === 'dirty' || workflowStateRef.current === 'saving'
              const same = JSON.stringify(current.nodes) === JSON.stringify(existing.nodes)
                && JSON.stringify(current.edges) === JSON.stringify(existing.edges)
              // 内容一样 → 留原对象（少一次无谓渲染）；内容不同但正在编辑 → 也留原对象。
              if (same || editing) return current
            }
            return existing
          })
          if (workflowRef.current?.id === existing.id
            && (workflowStateRef.current === 'dirty' || workflowStateRef.current === 'saving')) {
            // 编辑中：保存态保持不变，交给去抖落库那条线自己收尾。
            return
          }
          setWorkflowState('saved')
          return
        }
        savedShotFieldsRef.current = ''
        setWorkflow(() => {
          const stamp = new Date().toISOString()
          return {
            schemaVersion: 1, id: targetId ?? newWorkbenchId('wfl'), projectId: project.id,
            name: targetId === undefined
              ? t('workflowDefaultName').replace('{name}', project.name)
              : t('workflowEpisodeDefaultName').replace('{name}', project.name),
            nodes: [], edges: [], createdAt: stamp, updatedAt: stamp,
          }
        })
        setWorkflowState('saved')
      } catch (error) {
        if (!stale) setNotice({ text: error instanceof Error ? error.message : String(error), tone: 'error' })
      }
    })()
    return () => { stale = true }
    // 依赖只放 `activeProject?.id`，**不能放对象本身**：`activeProject` 是从 `projects` 里
    // `find` 出来的，而统一轮询每 5s 就 `setProjects(newList)`（宿主每次都返回新数组新对象），
    // 对象引用一变这个 effect 就重跑 → 重读刚写的图 → 覆盖画布正在编辑的内容。
    // 真机现场就是「输入一闪就没了、连检视器都被清空」：轮询赶在用户打字期间把图重播了一遍。
  }, [mode, activeProject?.id, activeEpisodeId])

  // 进入画布 / 时间轴模式（或切项目）读回该项目最近的运行记录。
  // `P1-5`：时间轴也要用 run 产物判断「片段可更新」，所以离开画布模式不再清空 runs；
  // 只在没有可读项目/工作流、或切到剧本/快速创作时才收起，避免打开时间轴就丢掉提示。
  useEffect(() => {
    if (mode !== 'workflow' && mode !== 'timeline') return
    if (activeProject === undefined || workflow === undefined) {
      setRuns([])
      setSelectedRunId(undefined)
      return
    }
    const project = activeProject
    const workflowId = workflow.id
    let stale = false
    void (async () => {
      try {
        const rows = await apiRef.current.listRuns(project.id, workflowId)
        if (stale) return
        setRuns(rows)
        setSelectedRunId(current => current ?? rows[0]?.id)
      } catch (error) {
        if (!stale) setNotice({ text: error instanceof Error ? error.message : String(error), tone: 'error' })
      }
    })()
    return () => { stale = true }
    // 同取图 effect：只认项目 id，别认对象（轮询每 5s 换一次引用会导致无谓重拉）。
  }, [mode, activeProject?.id, workflow?.id])

  // 是否有运行中的流程（供统一轮判别节奏，`B1`）
  const runningRun = runs.some(run => run.status === 'running')

  // 进入时间轴/发布模式（或切项目）读回该项目的成片时间轴；没有就准备一份空的三轨文档
  useEffect(() => {
    if ((mode !== 'timeline' && mode !== 'publish') || activeProject === undefined) {
      setTimeline(undefined)
      return
    }
    const project = activeProject
    let stale = false
    void (async () => {
      try {
        const rows = await apiRef.current.listTimelines(project.id)
        if (stale) return
        setProjectTimelines(rows)
        // R1 / A86：显式选择优先（复制/切换后指向目标），否则保持旧行为取第一条
        const requested = requestedTimelineId !== undefined
          ? rows.find(row => row.id === requestedTimelineId)
          : undefined
        const existing = requested ?? rows[0]
        if (existing !== undefined) { setTimeline(existing); setTimelineState('saved'); return }
        // 落库去抖还没到就切回来：复用离开前那一份（同一 id + 同一未保存轨道），
        // 否则换 id 会让按时间轴存的发布草稿凭空消失、未保存剪辑也会丢。
        const cached = lastTimelineRef.current
        const reused = cached !== undefined && cached.projectId === project.id
        setTimeline(current => current !== undefined && current.projectId === project.id
          ? current
          : reused ? cached : emptyTimeline(project, t))
        setTimelineState(reused && lastTimelineDirtyRef.current ? 'dirty' : 'saved')
      } catch (error) {
        if (!stale) setNotice({ text: error instanceof Error ? error.message : String(error), tone: 'error' })
      }
    })()
    return () => { stale = true }
  }, [mode, activeProject, requestedTimelineId])

  // 时间轴模式下探测一次 ffmpeg（导出能力的前置条件，`T5-4`）
  const recheckFfmpeg = useCallback(async (): Promise<void> => {
    try {
      setFfmpeg(await apiRef.current.probeFfmpeg())
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : String(error), tone: 'error' })
    }
  }, [])

  /** 拉一次诊断快照（`B15` 诊断面板；不拦全局 busy，失败静默丢给面板显示）。 */
  const loadDiagnostics = useCallback(async (): Promise<void> => {
    try {
      setDiagnostics(await apiRef.current.getDiagnostics())
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : String(error), tone: 'error' })
    }
  }, [])

  /** 数据完整性巡检（`A104`）：只读报告，按需跑一次；失败走 notice，不静默。 */
  const runIntegrity = useCallback(async (): Promise<void> => {
    if (integrityBusy) return
    setIntegrityBusy(true)
    try {
      setIntegrity(await apiRef.current.checkIntegrity())
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : String(error), tone: 'error' })
    } finally {
      setIntegrityBusy(false)
    }
  }, [integrityBusy])

  useEffect(() => {
    void loadDiagnostics()
    // 宿主诊断随渲染/任务变化，但避免高频轮询；只挂载时拉一次，刷新走按钮
  }, [loadDiagnostics])

  useEffect(() => {
    if (mode !== 'timeline' && mode !== 'publish') return
    let stale = false
    void (async () => {
      try {
        const probe = await apiRef.current.probeFfmpeg()
        if (!stale) setFfmpeg(probe)
      } catch {
        // 探测失败不阻塞时间轴编辑（导出前会再拦一次）
      }
    })()
    return () => { stale = true }
  }, [mode])

  // 导出任务：进入时间轴时读回最近一次（运行中的进度刷新归统一轮询，`B1`）
  const renderRunning = renderJob?.status === 'running'
  /** 批量导出进行中（提交阶段，不是渲染阶段）：按钮用它防连点。 */
  const [bulkExporting, setBulkExporting] = useState(false)
  /**
   * 批量导出（`P2-4` 收尾）：把本项目**所有有视频片段的时间轴**一次排进渲染队列。
   *
   * 三条口径：
   * 1. 仍是 **N 个独立任务**（各自进度、各自失败），不是一条编码里塞多集——否则
   *    任何一条失败都会让整批一起红，也没法单独重试。
   * 2. 每条时间轴用它**自己的发布草稿**：有平台的按平台推荐档位渲染（否则当前条
   *    选的是 720p 横屏，批量出来的「抖音版」就还是横屏）；没有平台的沿用当前档位。
   * 3. 提交失败**逐条点名**，不吞：一条时间轴素材缺失不该让其余几条也判失败。
   */
  const exportAllTimelines = async (): Promise<void> => {
    // 批量导出只在时间轴模式下有入口，但这里的 `timeline` 还没经过非空收窄
    const current = timeline
    if (current === undefined) return
    const projectId = current.projectId
    setBulkExporting(true)
    try {
      const rows = await apiRef.current.listTimelines(projectId)
      const targets = rows.filter(row => row.tracks.some(track => track.kind === 'video' && track.clips.length > 0))
      if (targets.length === 0) {
        setNotice({ text: t('exportAllNone'), tone: 'error' })
        return
      }
      let queued = 0
      const failed: string[] = []
      for (const row of targets) {
        try {
          const draft = readPublishDraft(row.id)
          const platform = draft.platform === '' ? undefined : PUBLISH_PLATFORMS.find(preset => preset.id === draft.platform)
          const job = await apiRef.current.renderTimeline(row.id, projectId, {
            // 有平台草稿就按平台的档位导（与「选平台顺手套档位」同一份 exportSelection）
            resolution: platform?.exportSelection?.resolution ?? exportResolution,
            fps: exportFps,
            aspect: platform?.exportSelection?.aspect ?? exportAspect,
            ...platform === undefined
              ? {}
              : {
                  publish: {
                    platform: platform.id,
                    ...draft.title === '' ? {} : { title: draft.title },
                    ...draft.description === '' ? {} : { description: draft.description },
                    ...draft.tags === '' ? {} : { tags: draft.tags.split(/[,，\s]+/u) },
                  },
                },
          })
          // 当前条的任务挂到进度条上；其余条在渲染队列面板里各自可见
          if (row.id === current.id) setRenderJob(job)
          queued += 1
        } catch (error) {
          failed.push(`${row.name}：${error instanceof Error ? error.message : String(error)}`)
        }
      }
      if (failed.length === 0) {
        setNotice({ text: t('exportAllQueued').replace('{n}', String(queued)), tone: 'info' })
      } else {
        setNotice({
          text: `${t('exportAllQueued').replace('{n}', String(queued))} · ${t('exportAllFailed').replace('{n}', String(failed.length))}：${failed.join('；')}`,
          tone: 'error',
        })
      }
    } catch (error) {
      setNotice({
        text: `${t('exportAllFailed').replace('{n}', '0')}：${error instanceof Error ? error.message : String(error)}`,
        tone: 'error',
      })
    } finally {
      setBulkExporting(false)
    }
  }
  /**
   * `F-64` 导出前检查：结构问题（能不能导）+ 素材质检（黑屏 / 长静音 / 削波）。
   *
   * 质检要解码素材，所以**只在用户点按钮时跑**，不做成每次改动自动触发；
   * 结果留在条上，问题带时间轴的就能点了跳过去。
   */
  const runPreflight = async (): Promise<void> => {
    const current = timeline
    if (current === undefined || preflightBusy) return
    setPreflightBusy(true)
    try {
      setPreflight(await apiRef.current.preflightTimeline(current.id, { qc: true, locale: workbenchLocale }))
    } catch (error) {
      setNotice({
        text: `${t('preflightFailed')}：${error instanceof Error ? error.message : String(error)}`,
        tone: 'error',
      })
    } finally {
      setPreflightBusy(false)
    }
  }
  useEffect(() => {
    if ((mode !== 'timeline' && mode !== 'publish') || activeProject === undefined) return
    const project = activeProject
    let stale = false
    void (async () => {
      try {
        const jobs = await apiRef.current.listRenders(project.id)
        if (!stale) setRenderJob(jobs[0])
      } catch {
        // 读失败不打扰用户；统一轮询会再试
      }
    })()
    return () => { stale = true }
  }, [mode, activeProject])

  // 时间轴改动 → 去抖落库
  const timelineDirty = timelineState === 'dirty'
  useEffect(() => {
    if ((mode !== 'timeline' && mode !== 'publish') || !timelineDirty || timeline === undefined) return
    const pending = timeline
    const timer = setTimeout(() => {
      void (async () => {
        setTimelineState('saving')
        try {
          const stored = await apiRef.current.saveTimeline({
            id: pending.id, projectId: pending.projectId, name: pending.name,
            tracks: pending.tracks, frameRate: pending.frameRate, burnSubtitles: pending.burnSubtitles,
            exportFormat: pending.exportFormat, normalizeLoudness: pending.normalizeLoudness,
          })
          setTimeline(stored)
          setTimelineState('saved')
        } catch (error) {
          setTimelineState('failed')
          setNotice({ text: error instanceof Error ? error.message : String(error), tone: 'error' })
        }
      })()
    }, 800)
    return () => { clearTimeout(timer) }
  }, [timelineDirty, timeline, mode])

  // 画布改动 → 去抖落库（`T4-1` 单一事实源 + 保存四态）
  //
  // 两条纪律（2026-12-03 现场「输入一闪就没了」之后定的）：
  // 1. **落库结果不回灌画布**。提交的是 800ms 前的快照 `pending`，等待期间用户可能还在敲字，
  //    此时用宿主返回的 `stored` 覆盖 `workflow` 就等于把刚敲的字换回旧值。只在「画布内容
  //    自提交后没再变过」时才接受回流（那种情况下两者本来就等价）。
  // 2. **保存期间的新改动不能丢**。置 `saving` 后 `workflowDirty` 变 false，effect 会被跳过，
  //    用户这几笔改动就再没人写了。所以收尾时手动比对「当前内容是否就是刚存的那份」，
  //    不是就把它重新标成 `dirty`，让下一轮去抖把它写进去。
  const workflowDirty = workflowState === 'dirty'
  useEffect(() => {
    if (mode !== 'workflow' || !workflowDirty || workflow === undefined) return
    const pending = workflow
    // 只有分镜字段真的被改过才回写剧本；拖位置/连线不触发（双向同步的回程）。
    const pendingSignature = shotFieldsSignature(pending.nodes)
    const shotFieldsChanged = pendingSignature !== savedShotFieldsRef.current
    // 后台静默落库：不占全局 busy（用户还能继续拖节点），失败只反映在画布保存态上
    const timer = setTimeout(() => {
      void (async () => {
        setWorkflowState('saving')
        try {
          const stored = await apiRef.current.saveWorkflow({
            id: pending.id, projectId: pending.projectId, name: pending.name,
            nodes: pending.nodes, edges: pending.edges,
          })
          // 切集竞速：等待落库期间用户可能已切到别集、画布已换成那集的图。
          // 此时旧图的自动保存结果不能再把它写回画布，也不能覆盖新图的保存态。
          if (workflowRef.current?.id !== pending.id) return
          savedShotFieldsRef.current = pendingSignature
          // 画布→剧本反向同步：仅在集工作流上、分镜字段变化时回写，且回写失败不影响画布保存态。
          if (shotFieldsChanged && pending.id.startsWith('wfl-ep-')) {
            void apiRef.current.syncShotFields(pending.id).catch(() => undefined)
          }
          // 见上方纪律 1：只有内容没再变过才接受宿主回流（拖动后 handle 归一化要靠它）。
          let stillPending = false
          setWorkflow(current => {
            if (current === undefined || current.id !== pending.id) return current
            const untouched = JSON.stringify(current.nodes) === JSON.stringify(pending.nodes)
              && JSON.stringify(current.edges) === JSON.stringify(pending.edges)
            if (untouched) return stored
            stillPending = true
            return current
          })
          // 见上方纪律 2：保存期间又改了 → 再挂一轮，别让这几笔改动悬空。
          setWorkflowState(current => (stillPending || current === 'dirty' ? 'dirty' : 'saved'))
        } catch (error) {
          if (workflowRef.current?.id !== pending.id) return
          setWorkflowState('failed')
          setNotice({ text: error instanceof Error ? error.message : String(error), tone: 'error' })
        }
      })()
    }, 800)
    return () => { clearTimeout(timer) }
  }, [workflowDirty, workflow, mode])

  /** 时间轴总时长与当前播放头处的活动片段（顺序预览用）。 */
  // 时间轴总时长：空轨也要有一个可导航的尺度（默认 3s），否则落点换算会全部塌到 0。
  const timelineTotal = timeline === undefined
    ? MIN_TIMELINE_MS
    : Math.max(MIN_TIMELINE_MS, timelineDurationMs(timeline.tracks))
  const playheadMs = Math.max(0, Math.min(previewMs, timelineTotal))
  // 与导出共用同一边界判断（`R-TML-3`）
  const activeVideo = timeline === undefined ? undefined : activeClipAt(timeline.tracks, 'video', playheadMs)
  const activeSubtitle = timeline === undefined ? undefined : activeClipAt(timeline.tracks, 'subtitle', playheadMs)
  /**
   * 播放头处的活动音频片段（独立音轨支持，2026-11-29）：音频轨现在也接 wav/mp3 等
   * 独立音频文件（`laneRejects` 已放行）。导出端 `buildRenderArgs` 的成片声音**只来自
   * 音频轨**（视频轨只出画面），所以监视器也要播音频轨、而不是视频片段自带的声音——
   * 让"预览听到什么"与"成片听到什么"同口径。多轨同时有片段时只播按轨序的第一条
   * （浏览器 <audio> 无法还原 ffmpeg 的 amix/crossfade/侧链，导出仍是完整混音）。
   */
  const activeAudio = timeline === undefined ? undefined : activeClipAt(timeline.tracks, 'audio', playheadMs)
  const activeAudioTrack = activeAudio === undefined
    ? undefined
    : timeline?.tracks.find(track => track.kind === 'audio' && track.clips.some(clip => clip.id === activeAudio.id))
  /**
   * 监视器要显示的**源内时间**（`F5`）：入点 + （播放头 − 片段起点）× 速度。
   * 变速片段的 `durationMs` 是源时长，时间轴上占用的是 `effectiveDurationMs`，
   * 所以按播放头线性换算是 `× speed`；结果夹在 [入点, 入点 + 源时长] 内。
   */
  const monitorMediaMs = activeVideo === undefined
    ? 0
    : (() => {
      const inMs = activeVideo.inMs ?? 0
      const elapsed = (playheadMs - activeVideo.startMs) * (activeVideo.speed ?? 1)
      return Math.max(inMs, Math.min(inMs + activeVideo.durationMs, inMs + elapsed))
    })()
  /** 音频片段的源内时间（`F5` 公式复用：入点 + 经过时间 × 速度，夹在源时长内）。 */
  const audioMonitorMs = activeAudio === undefined
    ? 0
    : (() => {
      const inMs = activeAudio.inMs ?? 0
      const elapsed = (playheadMs - activeAudio.startMs) * (activeAudio.speed ?? 1)
      return Math.max(inMs, Math.min(inMs + activeAudio.durationMs, inMs + elapsed))
    })()
  /** 节目监视器跟着视频轨的音量/静音走（导出按同一字段应用，预览不该是另一套）。 */
  const programVideoTrack = timeline?.tracks.find(track => track.kind === 'video')

  /** 时间轴通用改法：换掉某条轨道。 */
  const patchTrack = (trackId: string, update: (track: TimelineTrack) => TimelineTrack): void => {
    setTimeline(current => current === undefined
      ? current
      : { ...current, tracks: current.tracks.map(track => (track.id === trackId ? update(track) : track)) })
    setTimelineState('dirty')
  }

  /**
   * 时间轴通用改法：换掉某个片段（`B14` clip 控件共用）。
   *
   * 统一在这里把关键帧收进新时长（`P1-3`）：改时长/改变速都会让片段内坐标变短，
   * 而宿主校验对越界关键帧是「直接拒」——不在这里收，用户拖一下右手柄就会存不进去。
   */
  const patchClip = (trackId: string, clipId: string, update: (clip: TimelineClip) => TimelineClip): void => {
    patchTrack(trackId, track => ({
      ...track,
      clips: track.clips.map(clip => {
        if (clip.id !== clipId) return clip
        const next = update(clip)
        if (next.keyframes === undefined || next.keyframes.length === 0) return next
        return { ...next, keyframes: fitKeyframesToClip(next.keyframes, effectiveDurationMs(next)) }
      }),
    }))
  }

  /** 字幕片段总数（跨所有字幕轨）：「套用到全部」按钮的条数与是否出现都由它定。 */
  const subtitleClipTotal = timeline === undefined
    ? 0
    : timeline.tracks.reduce((sum, track) => (track.kind === 'subtitle' ? sum + track.clips.length : sum), 0)

  /**
   * 把一套字幕预设一次套到全部字幕片段上（P1-7「起稿→成片」里「套用」这一跳）。
   *
   * 只覆盖样式字段，字号 / 位置 / 字体沿用每条自己的值（口径同单条套用）；已经是该样式的
   * 片段不重写、不算改动。结果如实回报：真改了几条、多少条本来就对——既不让用户看到
   * 「点了没反应」，也不谎报「全部已更新」。
   */
  const applySubtitlePresetToAll = (presetId: SubtitlePresetId): void => {
    if (timeline === undefined) return
    let changed = 0
    const tracks = timeline.tracks.map(track => {
      if (track.kind !== 'subtitle') return track
      const result = applySubtitlePresetToClips(track.clips, presetId)
      changed += result.changed
      return result.changed === 0 ? track : { ...track, clips: result.clips }
    })
    const presetName = t(`subtitlePreset_${presetId}` as WorkbenchLocaleKey)
    if (changed === 0) {
      setNotice({
        text: t('subtitlePresetApplyAllNoop').replace('{count}', String(subtitleClipTotal)).replace('{preset}', presetName),
        tone: 'info',
      })
      return
    }
    setTimeline(current => current === undefined ? current : { ...current, tracks })
    setTimelineState('dirty')
    const same = subtitleClipTotal - changed
    setNotice({
      text: (same > 0 ? t('subtitlePresetApplyAllDoneSame') : t('subtitlePresetApplyAllDone'))
        .replace('{count}', String(changed))
        .replace('{same}', String(same))
        .replace('{preset}', presetName),
      tone: 'info',
    })
  }

  /**
   * 按说话人给全部字幕分色（剪辑层缺口的另一半：花字之外，让「谁在说」一眼可读）。
   *
   * 说话人取自片段 `speaker` 字段或字幕文本里的「名字：」前缀（与逐行配音同一口径）；
   * 整条时间轴先算一次计划、再逐轨套，保证同一个人在不同字幕轨上也是同一个颜色。
   * 只改字色，描边 / 底色 / 字号 / 位置原样保留；旁白不分色（保持白色）。
   */
  const applySpeakerColorsToAll = (): void => {
    if (timeline === undefined) return
    const subtitleTracks = timeline.tracks.filter(track => track.kind === 'subtitle')
    const plan = planSpeakerColors(subtitleTracks.flatMap(track => track.clips))
    if (plan.assignments.length === 0) {
      setNotice({ text: t('subtitleSpeakerColorsNone'), tone: 'info' })
      return
    }
    let changed = 0
    const tracks = timeline.tracks.map(track => {
      if (track.kind !== 'subtitle') return track
      const result = applySpeakerColors(track.clips, plan)
      changed += result.changed
      return result.changed === 0 ? track : { ...track, clips: result.clips }
    })
    if (changed === 0) {
      setNotice({
        text: t('subtitleSpeakerColorsNoop').replace('{speakers}', String(plan.assignments.length)),
        tone: 'info',
      })
      return
    }
    setTimeline(current => current === undefined ? current : { ...current, tracks })
    setTimelineState('dirty')
    setNotice({
      text: t('subtitleSpeakerColorsDone')
        .replace('{speakers}', String(plan.assignments.length))
        .replace('{count}', String(changed)),
      tone: 'info',
    })
  }

  /**
   * 在播放头处给音频轨打一个情绪切点（`P1` BGM 卡点）。
   *
   * 差 1ms 的切点吸附时等价、只会让文档变胖，所以同一毫秒不重复记；
   * 重复或已满都如实说明原因，不做「点了没反应」。
   */
  const addCutPointAtPlayhead = (track: TimelineTrack): void => {
    const before = track.cutPoints ?? []
    const next = addCutPoint(before, playheadMs)
    if (next.length === before.length) {
      const rounded = Math.round(playheadMs)
      setNotice({
        text: rounded < 0 || rounded > MAX_CLIP_DURATION_MS
          ? t('cutPointOutOfRange')
          : before.includes(rounded)
            ? t('cutPointExists').replace('{time}', timecode(playheadMs))
            : t('cutPointFull').replace('{max}', String(MAX_TRACK_CUT_POINTS)),
        tone: 'info',
      })
      return
    }
    patchTrack(track.id, current => ({ ...current, cutPoints: addCutPoint(current.cutPoints, playheadMs) }))
  }

  /** 清空某条音频轨的情绪切点：只删标注，片段/音量/淡入淡出一概不动。 */
  const clearCutPoints = (track: TimelineTrack): void => {
    const count = track.cutPoints?.length ?? 0
    if (count === 0) return
    patchTrack(track.id, current => ({ ...current, cutPoints: undefined }))
    setNotice({ text: t('cutPointCleared').replace('{count}', String(count)), tone: 'info' })
  }

  /**
   * 检测某条音频轨的节拍（`P1` BGM 卡点）：取轨上第一段有素材的片段交给宿主解码。
   *
   * 只写 `beatGrid`（bpm + 相位），不写几百个切点——网格是算出来的，
   * 与手打情绪切点是两套东西，删网格不会连带删掉用户手打的点。
   * 失败如实说明原因（没素材 / ffmpeg 不可用 / 听不出稳定节拍），不假装成功。
   */
  const detectBeatGrid = (track: TimelineTrack): void => {
    if (beatBusyTrackId !== undefined) return
    const assetPath = track.clips.find(clip => typeof clip.assetPath === 'string' && clip.assetPath !== '')?.assetPath
    if (assetPath === undefined) {
      setNotice({ text: t('beatDetectNoClip'), tone: 'info' })
      return
    }
    setBeatBusyTrackId(track.id)
    void (async () => {
      try {
        const detected = await apiRef.current.detectBeats({ assetPath })
        patchTrack(track.id, current => ({ ...current, beatGrid: { bpm: detected.bpm, offsetMs: detected.offsetMs } }))
        setNotice({ text: t('beatDetectDone').replace('{bpm}', detected.bpm.toFixed(1)), tone: 'info' })
      } catch (error) {
        setNotice({
          text: `${t('beatDetectFailed')}：${error instanceof Error ? error.message : String(error)}`,
          tone: 'error',
        })
      } finally {
        setBeatBusyTrackId(undefined)
      }
    })()
  }

  /** 清除节拍网格：只删网格，手打切点与片段一概不动。 */
  const clearBeatGrid = (track: TimelineTrack): void => {
    if (track.beatGrid === undefined) return
    patchTrack(track.id, current => ({ ...current, beatGrid: undefined }))
    setNotice({ text: t('beatGridCleared'), tone: 'info' })
  }

  /** 末尾追加一个 clip（起点接在该轨当前末尾）。 */
  const appendClip = (trackId: string, clip: { assetPath?: string; text?: string }): void => {
    const newId = `clip-${Date.now().toString(36)}-${(timeline?.tracks.find(track => track.id === trackId)?.clips.length ?? 0)}`
    patchTrack(trackId, track => {
      const end = track.clips.reduce((longest, existing) => Math.max(longest, existing.startMs + existing.durationMs), 0)
      return {
        ...track,
        clips: [...track.clips, {
          id: newId, startMs: end, durationMs: DEFAULT_CLIP_DURATION_MS,
          ...clip.assetPath === undefined ? {} : { assetPath: clip.assetPath },
          ...clip.text === undefined ? {} : { text: clip.text },
        }],
      }
    })
    // 新加的片段直接进入选中态：检查器立刻指向它，而不是停在 fallback 的首段
    setSelectedClipId(newId)
    // 先入轨再回填：探测失败不影响片段存在，用户手改过时长也不覆盖
    if (clip.assetPath !== undefined) {
      void (async () => {
        const durationMs = await probeClipDurationMs(apiRef.current, clip.assetPath)
        patchClip(trackId, newId, current => current.durationMs === DEFAULT_CLIP_DURATION_MS
          ? { ...current, durationMs }
          : current)
      })()
    }
  }

  /**
   * `B-12`：把一条生成产物追加到当前项目时间轴的视频轨。
   *
   * 快速生成模式下时间轴没有载入（`timeline === undefined`），所以先读回该项目已有文档，
   * 没有就新建一份，追加后立即落库 —— 不依赖时间轴模式的去抖保存。
   * @param path - 产物在 outputs 里的路径。
   * @param shotId - `P0-4` 回链：来自分镜/任务时写入片段，重拍后按它定位替换。
   */
  const appendToTimeline = (path: string, shotId?: string): void => {
    const project = activeProject
    if (project === undefined) return
    void run(async () => {
      let doc = timeline !== undefined && timeline.projectId === project.id ? timeline : undefined
      if (doc === undefined) {
        const rows = await apiRef.current.listTimelines(project.id)
        doc = rows[0] ?? emptyTimeline(project, t)
      }
      const videoTrack = doc.tracks.find(track => track.kind === 'video')
      const end = videoTrack?.clips.reduce(
        (longest, clip) => Math.max(longest, clip.startMs + clip.durationMs), 0,
      ) ?? 0
      const clip: TimelineClip = {
        id: nextClipId(), startMs: end,
        durationMs: await probeClipDurationMs(apiRef.current, path), assetPath: path,
        ...shotId === undefined || shotId === '' ? {} : { shotId },
      }
      const tracks = videoTrack === undefined
        ? [...doc.tracks, { id: 'track-video', kind: 'video' as const, clips: [clip] }]
        : doc.tracks.map(track => track.id === videoTrack.id ? { ...track, clips: [...track.clips, clip] } : track)
      const stored = await apiRef.current.saveTimeline({
        id: doc.id, projectId: doc.projectId, name: doc.name, tracks,
        frameRate: doc.frameRate, burnSubtitles: doc.burnSubtitles,
        exportFormat: doc.exportFormat, normalizeLoudness: doc.normalizeLoudness,
      })
      setTimeline(stored)
      setTimelineState('saved')
      setNotice({ text: t('addToTimelineDone'), tone: 'info' })
    })
  }

  /**
   * `P1-5`：整集入轨。按分镜顺序补齐视频轨（有配音产物时同时铺音频轨），
   * 已有片段的起点/时长/转场一概不动；重复点击只会补进后来才有产物的镜头。
   */
  const addEpisodeShotsToTimeline = (): void => {
    const project = activeProject
    if (project === undefined || activeEpisode === undefined) return
    void run(async () => {
      const shots = activeEpisode.storyboards.flatMap(storyboard => [...storyboard.shots])
        .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
      if (shots.length === 0) { setNotice({ text: t('storyboardNeedsShotsForPipeline'), tone: 'error' }); return }
      const videoByShot: Record<string, { path: string; durationMs?: number } | undefined> = {}
      const audioByShot: Record<string, { path: string; durationMs?: number } | undefined> = {}
      await Promise.all(shots.map(async shot => {
        const video = videoPathForShot(shot, canvasOutputsByShot)
        if (video !== undefined) videoByShot[shot.id] = { path: video, durationMs: await probeClipDurationMs(apiRef.current, video) }
        const voice = tasks.find(task => task.shotId === shot.id && task.kind === 'audio' && task.outputPath !== undefined)
        if (voice?.outputPath !== undefined) {
          audioByShot[shot.id] = { path: voice.outputPath, durationMs: await probeClipDurationMs(apiRef.current, voice.outputPath) }
        }
      }))
      let doc = timeline !== undefined && timeline.projectId === project.id ? timeline : undefined
      if (doc === undefined) {
        const rows = await apiRef.current.listTimelines(project.id)
        doc = rows[0] ?? emptyTimeline(project, t)
      }
      const plan = planEpisodeTimeline({ shots, tracks: doc.tracks, videoByShot, audioByShot })
      if (plan.addedVideo === 0 && plan.addedAudio === 0) {
        setNotice({ text: t('addToTimelineDone'), tone: 'info' })
        return
      }
      const stored = await apiRef.current.saveTimeline({
        id: doc.id, projectId: doc.projectId, name: doc.name, tracks: plan.tracks,
        frameRate: doc.frameRate, burnSubtitles: doc.burnSubtitles,
        exportFormat: doc.exportFormat, normalizeLoudness: doc.normalizeLoudness,
      })
      setTimeline(stored)
      setTimelineState('saved')
      setNotice({
        text: t('episodeAddTimelineDone')
          .replace('{n}', String(plan.addedVideo))
          .replace('{a}', String(plan.addedAudio))
          .replace('{m}', String(plan.missing.length)),
        tone: 'info',
      })
    })
  }

  /** 当前集；`episodes/list` 已返回完整记录，无需再拉详情。 */
  const activeEpisode = episodes.find(episode => episode.id === activeEpisodeId)

  /**
   * `P1-2`：宫格用的镜头列表——当前集全部镜头，按镜号排序（同号按 id 兜底）。
   * 依赖 `activeEpisode` 对象本身：分镜增删/改字都会换新对象，重排一次很便宜。
   */
  const gridShots = useMemo<GridShot[]>(() => {
    if (activeEpisode === undefined) return []
    return sortGridShots(activeEpisode.storyboards.flatMap(storyboard =>
      storyboard.shots.map(shot => ({ shot, segmentId: storyboard.segmentId }))))
  }, [activeEpisode])

  /**
   * N-07：画布校验问题按 shotId 反查镜号，区分同集里十几个同名「视频生成」节点。
   * 映射口径与宫格排序共用（shot.order），取不到 shotId 时画布自动退回节点标签。
   */
  const shotNumberMap = useMemo(() => shotNumberById(gridShots), [gridShots])

  /**
   * 单镜重生成：供画布节点重拍与时间轴检视器重拍共用。
   *
   * 统一提交为宿主后台任务（`wait:false`）：图片 / 视频都由宿主排队执行，
   * 回执由任务轮询按 `taskId` 幂等登记成 take（与分镜卡同一个口径）。
   * 只提交这一镜，其他格不动；页面切走不影响宿主继续跑。
   */
  const regenerateGridShot = (shot: ShotRecord, mode: 'image' | 'video'): void => {
    const project = activeProject
    const episode = activeEpisode
    if (project === undefined || episode === undefined) return
    const segmentId = gridShots.find(item => item.shot.id === shot.id)?.segmentId
    if (segmentId === undefined) return
    const segment = episode.segments.find(item => item.id === segmentId)
    const prompt = (mode === 'image' ? shot.imagePrompt : shot.videoPrompt).trim()
    if (prompt === '') { setNotice({ text: t('storyboardEmptyPrompt'), tone: 'error' }); return }
    // 与分镜卡同口径：镜头自己的模型/分辨率优先，缺省继承分段；不继承全局默认——
    // 全局默认由宿主工具解析，这里只负责把已选定的层级参数带下去。
    const model = mode === 'image'
      ? shot.imageModel ?? segment?.imageModel
      : shot.videoModel ?? segment?.videoModel
    const resolution = mode === 'video' ? shot.videoResolution ?? segment?.videoResolution : undefined
    const blocking = blockingLine(shot.blocking)
    const basePrompt = blocking === '' ? prompt : `${prompt}；${blocking}`
    // 宫格重拍与分镜卡的按钮必须同口径：引用要变成参考图，否则「重拍」出来的画面
    // 会丢掉角色一致性（`P1-4` 补全）
    const refImages = resolveRefImages({ refs: shot.refs, resources, assets })
    // 宫格重拍与分镜卡同口径：图片模式把引用资源的描述拼进提示词
    const composed = mode === 'image'
      ? composeShotPrompt({ prompt: basePrompt, refs: shot.refs, resources })
      : undefined
    void run(async () => {
      try {
        const result = await apiRef.current.generateMedia({
          mediaMode: mode,
          prompt: composed?.prompt ?? basePrompt,
          projectId: project.id,
          episodeId: episode.id,
          segmentId,
          shotId: shot.id,
          origin: 'grid-regenerate',
          ...generateRefArgs(mode, refImages.images),
          ...model === undefined || model.trim() === '' ? {} : { model },
          ...mode === 'video'
            ? {
                duration: shot.durationSec,
                ...resolution === undefined || resolution === '' ? {} : { resolution },
              }
            : {},
          wait: false,
        })
        if (result.pending === true && result.taskId !== undefined) {
          // 宿主后台执行；结果由统一任务轮询按 taskId 登记成 take。
          await loadTasks()
          await loadOutputs()
          setNotice({
            text: t(mode === 'image' ? 'shotImageQueued' : 'shotVideoQueued').replace('{n}', String(shot.order)),
            tone: 'info',
          })
          return
        }
        // 兼容老宿主 / 测试替身的同步返回：产物已经在手，直接登记 take。
        if (mode === 'image' && result.path !== undefined) {
          const storyboards = await apiRef.current.listStoryboards(episode.id)
          const owner = storyboards.find(storyboard => storyboard.shots.some(candidate => candidate.id === shot.id))
          if (owner !== undefined) {
            const assetPath = result.path
            await persistShotChange(owner, shot.id, current => addShotTake(current, createShotTake({
              kind: 'image', assetPath, createdAt: new Date().toISOString(), prompt,
            })))
          }
        }
        await loadTasks()
        await loadOutputs()
        setNotice({
          text: mode === 'image'
            ? t('shotImageDone').replace('{n}', String(shot.order))
            : t('shotVideoQueued').replace('{n}', String(shot.order)),
          tone: 'info',
        })
      } catch (error) {
        setNotice({ text: `${t('shotGenerateFailed')}：${error instanceof Error ? error.message : String(error)}`, tone: 'error' })
      }
    })
  }

  /** `P1-5`：把节点重跑后的新产物换进被点名的片段，其他剪辑参数一律不动。 */
  const applyUpdatableClips = (): void => {
    if (timeline === undefined || updatableClips.length === 0) return
    void run(async () => {
      const stored = await apiRef.current.saveTimeline({
        id: timeline.id, projectId: timeline.projectId, name: timeline.name,
        tracks: applyClipUpdates(timeline.tracks, updatableClips),
        frameRate: timeline.frameRate, burnSubtitles: timeline.burnSubtitles,
        exportFormat: timeline.exportFormat, normalizeLoudness: timeline.normalizeLoudness,
      })
      setTimeline(stored)
      setTimelineState('saved')
      setClipUpdatesOpen(false)
      setNotice({ text: t('timelineClipUpdatesDone').replace('{n}', String(updatableClips.length)), tone: 'info' })
    })
  }

  /**
   * `P0-3`：逐行配音入轨——配音卡算好轨道后交回这里落库。
   * 只写一次 `timelines/save`，失败如实抛出（配音卡会就地显示原因）。
   * 计数由域层 `planDubAudioTrack` 给（它才知道哪些因重复而跳过），这里不重算。
   */
  const saveDubTracks = async (
    tracks: TimelineRecord['tracks'],
    counts: { readonly added: number, readonly skipped: number },
  ): Promise<{ added: number; skipped: number } | undefined> => {
    if (timeline === undefined) return undefined
    const stored = await apiRef.current.saveTimeline({
      id: timeline.id, projectId: timeline.projectId, name: timeline.name, tracks,
      frameRate: timeline.frameRate, burnSubtitles: timeline.burnSubtitles,
      exportFormat: timeline.exportFormat, normalizeLoudness: timeline.normalizeLoudness,
    })
    setTimeline(stored)
    setTimelineState('saved')
    return { added: counts.added, skipped: counts.skipped }
  }

  /**
   * 批量字幕（`B15`）：一段台词按句切分、按字数分配时间，一键铺到字幕轨末尾。
   * 复用域层 `planSubtitleClips`（与 Agent 的 `timeline add-subtitles` 同一套规则）。
   */
  const applyBatchSubtitles = (trackId: string, script: string): void => {
    if (timeline === undefined) return
    const subtitleTrack = timeline.tracks.find(track => track.kind === 'subtitle')
    const trackEnd = subtitleTrack === undefined || subtitleTrack.clips.length === 0
      ? 0
      : Math.max(...subtitleTrack.clips.map(clip => clip.startMs + clip.durationMs))
    const totalMs = Math.max(trackEnd + 1000, timelineDurationMs(timeline.tracks))
    const clips = planSubtitleClips(script.trim(), { startMs: trackEnd, endMs: Math.max(trackEnd + 1000, totalMs) })
    if (clips.length === 0) {
      setNotice({ text: t('subtitlesApply'), tone: 'error' })
      return
    }
    patchTrack(trackId, track => ({ ...track, clips: [...track.clips, ...clips] }))
    // 批量落地的第一批直接进检查器（选第一个），否则检查器会停在上一段的 fallback
    const first = clips[0]
    if (first !== undefined) setSelectedClipId(first.id)
  }

  /** 时间轴上能转写的来源：音频轨与视频轨里已经带文件的片段。 */
  const transcribeSources = (timeline?.tracks ?? []).flatMap(track => (track.kind === 'audio' || track.kind === 'video')
    ? track.clips
      .filter(clip => clip.assetPath !== undefined && clip.assetPath !== '')
      .map(clip => ({ clip, trackKind: track.kind }))
    : [])

  /**
   * 把一段音视频转写成字幕，追加到字幕轨（`P1-6` 的转写入口）。
   *
   * 时间码换算走**两套时长坐标**：服务端给的是源文件内的秒数，落到时间轴要
   * `startMs + (源内 - inMs) / speed`——直接拿源内毫秒当时间轴位置，剪过头的
   * 片段会把字幕整体前移，变速片段会错位。
   */
  const transcribeIntoSubtitles = async (subtitleTrackId: string): Promise<void> => {
    const source = transcribeSources.find(item => item.clip.id === transcribeSourceId)
    const assetPath = source?.clip.assetPath
    if (source === undefined || assetPath === undefined || assetPath === '') return
    setTranscribing(true)
    try {
      const result = await apiRef.current.transcribeMedia({
        path: assetPath,
        ...transcribeClean || transcribeSplit
          ? {
            textClean: {
              punctuation: transcribeClean,
              mixedSpacing: transcribeClean,
              sentenceSplit: transcribeSplit,
            },
          }
          : {},
      })
      // 断句的时间码是估算的，不能静默塞进字幕轨——把服务端与清理模块的说明带出来
      if (result.notes !== undefined && result.notes.length > 0) {
        setNotice({ text: result.notes.join(' '), tone: 'info' })
      }
      if (result.cues.length === 0) {
        // 只有全文、没有分段时间码：如实说，不拿全文硬凑一条盖住整段（那样「删这句」会删掉全部）
        setNotice({
          text: [t('transcribeNoTiming'), ...result.notes ?? []].join(' '),
          tone: 'error',
        })
        return
      }
      const clip = source.clip
      const inMs = clip.inMs ?? 0
      const speed = clip.speed === undefined || clip.speed <= 0 ? 1 : clip.speed
      const prefix = `clip-tr-${Date.now().toString(36)}`
      const clips = result.cues.map((cue, index) => {
        const startMs = Math.max(0, Math.round(clip.startMs + (cue.startMs - inMs) / speed))
        const durationMs = Math.max(1, Math.round((cue.endMs - cue.startMs) / speed))
        return { id: `${prefix}-${index}`, startMs, durationMs, text: cue.text }
      })
      patchTrack(subtitleTrackId, track => ({ ...track, clips: [...track.clips, ...clips] }))
      setSelectedClipId(clips[0]?.id)
      setNotice({ text: t('transcribeDone').replace('{n}', String(clips.length)), tone: 'info' })
    } catch (error) {
      setNotice({
        text: `${t('transcribeFailed')}：${error instanceof Error ? error.message : String(error)}`,
        tone: 'error',
      })
    } finally {
      setTranscribing(false)
    }
  }

  /**
   * 把内置模板实例化成工作流记录（`B15` 模板市场）。
   * 两类模板（`WORKFLOW_TEMPLATES` 的 `WorkflowTemplate` 与 `DRAMA_TEMPLATES` 的 `DramaTemplate`）
   * 结构一致：节点 `kind + params?`（缺省参数用 `defaultParams` 补）＋ 下标连线。
   *
   * `reuse` 传入当前记录时**复用同一条工作流**（id / 项目 / 名称 / 创建时间不变）：
   * 模板市场是"替换本项目的图"，不是新建一条工作流——否则每个项目会攒下一串孤儿记录，
   * 而且 `record.id` 一变画布会重置撤销栈，确认弹窗承诺的 Ctrl/Cmd+Z 就失效了（`F3`）。
   */
  const instantiateAnyTemplate = (
    template: { id: string; labelKey: string; describe?: string; nodes: readonly { kind: WorkflowRecord['nodes'][number]['kind']; params?: Record<string, NodeParamValue> }[]; edges: readonly (readonly [number, number])[] },
    reuse?: WorkflowRecord,
  ): WorkflowRecord => {
    const stamp = new Date().toISOString()
    const title = template.describe?.split('：')[0] ?? template.id
    const id = reuse?.id ?? newWorkbenchId('wfl')
    // 同一条工作流可反复套模板：给节点 id 加一次性后缀，避免上一张图的节点 id 撞上
    // （撤销栈里两张图各自完整，撞 id 会让 xyflow 复用旧节点实例）。
    const seq = Date.now().toString(36)
    return {
      schemaVersion: 1,
      id,
      projectId: reuse?.projectId ?? activeProject?.id ?? '',
      name: reuse?.name ?? title,
      nodes: template.nodes.map((node, index) => ({
        id: `${id}-${index}-${seq}`,
        kind: node.kind,
        position: { x: (index % 4) * 220, y: Math.floor(index / 4) * 160 },
        params: node.params ?? defaultParams(node.kind),
      })),
      edges: template.edges.map(([from, to]) => ({
        id: `${id}-${from}-${to}-${seq}`,
        source: `${id}-${from}-${seq}`,
        target: `${id}-${to}-${seq}`,
      })),
      createdAt: reuse?.createdAt ?? stamp,
      updatedAt: stamp,
    }
  }

  // ============ B5 时间轴交互：拖拽入轨 / 片段移动 / 手柄 / 播放 ============
  /** 拖拽载荷的约定 MIME（素材入轨 / 片段移动各一种，与轨道 drop 对齐）。 */
  const ASSET_DRAG_TYPE = 'application/x-iv-asset'
  const CLIP_DRAG_TYPE = 'application/x-iv-clip'
  /** 当前拖放悬停的轨道（落点高亮）。 */
  const [dropTrackId, setDropTrackId] = useState<string | undefined>(undefined)
  /** 选中的片段（键盘 Delete 与复制按钮用；UI 瞬时状态，不入库）。 */
  const [selectedClipId, setSelectedClipId] = useState<string | undefined>(undefined)
  /**
   * `F-65` 整集调色：待确认的套用/清除。
   * 只有"会覆盖已有调色"时才进待确认——没覆盖就当场生效，少一次点击。
   * 换选中片段 / 换时间轴就作废：确认框必须对着用户刚看的那一档。
   */
  const [pendingColorApply, setPendingColorApply] = useState<
    { grade: ClipColorGrade | undefined; overwritten: number } | undefined
  >(undefined)
  /** `F-65` 整集套用的一次性撤销快照：一次改几十条，误确认要能一键回去（口径同 `rangeUndo`）。 */
  const [colorUndo, setColorUndo] = useState<readonly TimelineTrack[] | undefined>(undefined)
  useEffect(() => { setPendingColorApply(undefined) }, [selectedClipId, timeline?.id])
  // 撤销快照指向上一支片的轨道，换时间轴就作废
  useEffect(() => { setColorUndo(undefined) }, [timeline?.id])

  /**
   * `F-65` 套用/清除整集调色：先算改动与覆盖数。
   * 没有覆盖就当场落库；会覆盖已有调色则先进待确认，避免一键抹掉别人的手调。
   */
  const requestColorApply = (grade: ClipColorGrade | undefined): void => {
    if (timeline === undefined) return
    const outcome = applyColorGradeToVideoClips(timeline.tracks, grade)
    if (outcome.changed === 0) {
      setNotice({ text: grade === undefined ? t('colorClearNone') : t('colorApplyNone'), tone: 'info' })
      return
    }
    if (outcome.overwritten > 0) {
      setPendingColorApply({ grade, overwritten: outcome.overwritten })
      return
    }
    commitColorApply(grade)
  }

  /** 真正写进时间轴（确认后走同一段）：数字按**当下**的文档重算，不沿用确认前的快照。 */
  const commitColorApply = (grade: ClipColorGrade | undefined): void => {
    if (timeline === undefined) return
    const outcome = applyColorGradeToVideoClips(timeline.tracks, grade)
    setPendingColorApply(undefined)
    if (outcome.changed === 0) return
    // 先留一份撤销快照：整集改动面大，只在界面上给一次回退机会
    setColorUndo(timeline.tracks)
    setTimeline(current => current === undefined ? current : { ...current, tracks: [...outcome.tracks] })
    setTimelineState('dirty')
    // 字幕/音频片段不参与调色，改了几条、跳过几条都要如实说（`skipped` 不藏着）
    const base = (grade === undefined ? t('colorClearDone') : t('colorApplyDone')).replace('{n}', String(outcome.changed))
    setNotice({
      text: outcome.skipped === 0 ? base : `${base} · ${t('colorSkipped').replace('{n}', String(outcome.skipped))}`,
      tone: 'info',
    })
  }
  /** `P1-5`：时间轴片段「回开画布」的定位请求（revision 自增触发一次）。 */
  const [focusNodeRequest, setFocusNodeRequest] = useState<{ readonly nodeId: string; readonly revision: number } | undefined>(undefined)
  /** `P1-5`：节点重跑后的「可更新」提示条是否展开。 */
  const [clipUpdatesOpen, setClipUpdatesOpen] = useState(false)
  /** 单条删除后给一次撤销入口（确认/撤销表：单条删除不弹模态）。 */
  const [clipUndo, setClipUndo] = useState<{ trackId: string; clip: TimelineClip; index: number } | undefined>(undefined)
  /**
   * 区间删除（`P1-6` 删一句并合拢）的撤销快照：这一刀会动三条轨上的多条片段，
   * 单片段的 `clipUndo` 盖不住，只能整轨回滚。
   */
  const [rangeUndo, setRangeUndo] = useState<readonly TimelineTrack[] | undefined>(undefined)
  /**
   * 片段检查器要展示的片段：真正选中的优先；没选中时**展示**首个片段但不写入选中态
   * （`fallback`）。这样「进页面就能改参数」与「没有片段被高亮」两件事同时成立，
   * 也不会因为进页面就有选中态让 Delete 有误删风险。
   */
  const inspectedEntry = timeline === undefined
    ? undefined
    : (() => {
      const flat = timeline.tracks.flatMap(track => track.clips.map(clip => ({ track, clip })))
      const selected = selectedClipId === undefined ? undefined : flat.find(entry => entry.clip.id === selectedClipId)
      return selected ?? flat[0]
    })()
  const isInspectorFallback = selectedClipId === undefined
  /** 正在拖的手柄（窗口级 mousemove/mouseup 期间活着）。 */
  const [resizing, setResizing] = useState<{ trackId: string; clipId: string; side: 'left' | 'right'; startX: number } | undefined>(undefined)
  /** 轨道 lane 的 DOM 引用（量 rect 用：像素 ↔ 毫秒的换算基准）。 */
  const laneRefs = useRef(new Map<string, HTMLElement>())
  /** 顺序播放开关（节目监视器）。 */
  const [playing, setPlaying] = useState(false)
  /**
   * 节目监视器里的 `<video>`（`F5`）。以前只是"换 src 的静态画面"，
   * 播放靠定时器推播放头，片段内不 seek、不出声；现在 play/pause/currentTime
   * 与播放头双向对齐，声音也放出来（被拦自动播放时退回静音）。
   */
  const monitorVideoRef = useRef<HTMLVideoElement | null>(null)
  /**
   * 节目监视器的独立音轨 `<audio>`：成片声音只来自音频轨，预览也跟着它出声。
   * 与 `<video>` 共用 playing / seek / 音量口径，但两条轨的媒体元素彼此独立。
   */
  const monitorAudioRef = useRef<HTMLAudioElement | null>(null)
  /** 逐段预览播放开关：与监视器互斥，同一时刻只有一个在播。 */
  const [segPlaying, setSegPlaying] = useState(false)
  /** 辅助工具折叠区：外部触发逐段预览时先展开，避免"点了没反应"。 */
  const [auxOpen, setAuxOpen] = useState(false)
  /** 轨道缩放倍率（0.5×–3×），滑块 rAF 节流后写状态。 */
  const [timelineZoom, setTimelineZoom] = useState(1)
  const zoomFrame = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (segPlaying) setAuxOpen(true)
  }, [segPlaying])
  useEffect(() => () => { if (zoomFrame.current !== undefined) cancelAnimationFrame(zoomFrame.current) }, [])
  /** 刻度密度随缩放变化：6–12 格，末格不裁。 */
  const tickCount = timelineZoom <= 1 ? 6 : timelineZoom <= 2 ? 8 : 12
  /** 滑块用 rAF 节流，避免连续输入把 React 渲染压成 long task。 */
  const onZoomInput = (value: number): void => {
    if (zoomFrame.current !== undefined) cancelAnimationFrame(zoomFrame.current)
    zoomFrame.current = requestAnimationFrame(() => {
      setTimelineZoom(Math.round((0.5 + (value / 100) * 2.5) * 20) / 20)
      zoomFrame.current = undefined
    })
  }

  /** 素材行开始拖拽：路径 + 媒体类型放进 dataTransfer。 */
  const onAssetDragStart = (event: ReactDragEvent, asset: Pick<AssetRecord, 'path' | 'kind'>): void => {
    const payload = JSON.stringify({ path: asset.path, kind: asset.kind })
    event.dataTransfer.setData(ASSET_DRAG_TYPE, payload)
    event.dataTransfer.setData('text/plain', payload)
    event.dataTransfer.effectAllowed = 'copy'
    // 拖拽期间 `getData` 读不到（安全限制），种类记在这里给 dragOver 判断落点高亮
    draggedAssetKind.current = asset.kind
  }

  /**
   * 生成表单的图片 / 视频槽接受素材库拖入：与素材行共用同一份拖拽载荷，
   * 类型不匹配就原样忽略（例如把视频拖到参考图区）。
   */
  const onReferenceDrop = (event: ReactDragEvent, kind: 'image' | 'video', onPick: (path: string) => void): void => {
    event.preventDefault()
    setRefDragOver(false)
    const entry = readAssetDragData(event.dataTransfer)
    if (entry === undefined || entry.kind !== kind) return
    onPick(entry.path)
  }

  /** 片段开始拖拽：带上所在轨道与片段 id（换轨/移动都认这个载荷）。 */
  const onClipDragStart = (event: ReactDragEvent, trackId: string, clipId: string): void => {
    event.dataTransfer.setData(CLIP_DRAG_TYPE, JSON.stringify({ trackId, clipId }))
    event.dataTransfer.effectAllowed = 'move'
    setSelectedClipId(clipId)
  }

  /** 当前拖拽中的素材种类（dragStart 写入、dragEnd 清空）：dragOver 用它判落点能否接受。 */
  const draggedAssetKind = useRef<string | undefined>(undefined)
  /**
   * 某条轨道吃不下的素材为什么吃不下（`F7`）。
   * 返回 `undefined` = 可以入轨；否则是可读原因。
   *
   * 以前 drop 里直接 `if (asset.kind !== 'video') return`——dragOver 照样亮高亮，
   * 松手却什么都不发生，用户只会以为界面卡了。图片素材现在是**有意拒收**：
   * 监视器能显示静帧，但导出（`media/render.ts`）与逐段预览都只吃视频/音频，
   * 放进来能看不能用，等于把问题推到导出那一刻才爆。
   *
   * 音频轨现在同时接受**视频**（沿用的"取视频音"）与**独立音频文件**
   * （wav/mp3/m4a…）：导出端 `buildRenderArgs` 对每个音轨输入取 `[N:a]`，
   * 视频与纯音频文件都有音频流，两种来源走同一条混音链，无需模型加来源字段。
   */
  const laneRejects = (trackKind: TimelineTrack['kind'], assetKind: string | undefined): WorkbenchLocaleKey | undefined => {
    if (trackKind === 'subtitle') return 'dropRejectSubtitle'
    // 音频轨吃视频（取音）与独立音频文件；图片/其他没有音轨可抽
    if (trackKind === 'audio') {
      if (assetKind === 'video' || assetKind === 'audio') return undefined
      return 'dropRejectAudio'
    }
    if (assetKind === 'video') return undefined
    return assetKind === 'image' ? 'dropRejectImage' : 'dropRejectUnsupported'
  }

  /** 轨道接受放置：素材 → 入轨；片段 → 移动起点（同种类轨道间接驳）。 */
  const onLaneDrop = (event: ReactDragEvent, track: TimelineTrack): void => {
    event.preventDefault()
    setDropTrackId(undefined)
    const lane = laneRefs.current.get(track.id)
    const rect = lane?.getBoundingClientRect()
    const dropMs = laneTimeFromClientX(
      event.clientX,
      { left: rect?.left ?? 0, width: rect?.width ?? 0 },
      timelineTotal,
    )

    // 1) 片段移动：从原轨道摘出，落到本轨新起点
    const clipPayload = event.dataTransfer.getData(CLIP_DRAG_TYPE)
    if (clipPayload !== '') {
      let source: { trackId?: string; clipId?: string } = {}
      try { source = JSON.parse(clipPayload) as { trackId?: string; clipId?: string } } catch { return }
      if (source.clipId === undefined) return
      const clipId = source.clipId
      setTimeline(current => {
        if (current === undefined) return current
        let moved: TimelineClip | undefined
        let fromTrack: TimelineTrack | undefined
        for (const candidate of current.tracks) {
          const found = candidate.clips.find(item => item.id === clipId)
          if (found !== undefined) { moved = found; fromTrack = candidate; break }
        }
        // 字幕与视频互不串轨；找不到源片段就不动
        if (moved === undefined || fromTrack === undefined || fromTrack.kind !== track.kind) return current
        const updated = { ...moved, startMs: dropMs }
        return {
          ...current,
          tracks: current.tracks.map(candidate => {
            if (candidate.id === fromTrack?.id && candidate.id !== track.id) {
              return { ...candidate, clips: candidate.clips.filter(item => item.id !== clipId) }
            }
            if (candidate.id === track.id) {
              return { ...candidate, clips: candidate.clips.filter(item => item.id !== clipId).concat(updated) }
            }
            return candidate
          }),
        }
      })
      setTimelineState('dirty')
      return
    }

    // 2) 素材入轨：字幕轨不吃素材；音频轨接视频（取音）与独立音频文件
    const assetPayload = event.dataTransfer.getData(ASSET_DRAG_TYPE) !== ''
      ? event.dataTransfer.getData(ASSET_DRAG_TYPE)
      : event.dataTransfer.getData('text/plain')
    if (assetPayload === '') return
    let asset: { path?: string; kind?: string } = {}
    try { asset = JSON.parse(assetPayload) as { path?: string; kind?: string } } catch { return }
    if (asset.path === undefined) return
    // 2b) 吃不下的素材：出高亮、说明原因（`F7`）——不再"亮着高亮却静默丢弃"
    const rejected = laneRejects(track.kind, asset.kind)
    if (rejected !== undefined) {
      setNotice({ text: t(rejected), tone: 'error' })
      return
    }
    const clipId = nextClipId()
    patchTrack(track.id, current => ({
      ...current,
      clips: current.clips.concat({
        id: clipId,
        assetPath: asset.path as string,
        startMs: dropMs,
        durationMs: DEFAULT_CLIP_DURATION_MS,
      }),
    }))
    // 与素材选择器同一口径：拖拽先落位，探测到真实时长后再回填（失败就留兜底值）
    void (async () => {
      const durationMs = await probeClipDurationMs(apiRef.current, asset.path)
      patchClip(track.id, clipId, current => current.durationMs === DEFAULT_CLIP_DURATION_MS
        ? { ...current, durationMs }
        : current)
    })()
  }

  /** 手柄按下：记住起点，随后窗口级 mousemove 实时改片段。 */
  const onHandleMouseDown = (event: ReactMouseEvent, trackId: string, clipId: string, side: 'left' | 'right'): void => {
    event.preventDefault()
    event.stopPropagation()
    setResizing({ trackId, clipId, side, startX: event.clientX })
  }

  /**
   * 手柄键盘微调（`WCAG 2.1 SC 2.1.1`：指针操作必须有键盘等价）。
   *
   * 方向键 100ms、Shift + 方向键 1s、Home/End 到两端；边界规则直接复用拖拽那对
   * `resizeClip*` 纯函数，所以"键盘能拖到哪"与"鼠标能拖到哪"完全一致。
   */
  const onHandleKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
    trackId: string,
    clipId: string,
    side: 'left' | 'right',
  ): void => {
    const clip = timeline?.tracks.find(track => track.id === trackId)?.clips.find(item => item.id === clipId)
    if (clip === undefined) return
    const deltaMs = nudgeDeltaForKey(event.key, event.shiftKey, clip, timelineTotal, side)
    if (deltaMs === undefined) return
    event.preventDefault()
    event.stopPropagation()
    if (deltaMs === 0) return
    patchTrack(trackId, current => ({
      ...current,
      clips: current.clips.map(item => {
        if (item.id !== clipId) return item
        const resized = side === 'left'
          ? resizeClipLeft(item, deltaMs)
          : resizeClipRight(item, deltaMs)
        // 音频轨有情绪切点/节拍网格时，被拖的那条边吸到最近的标记上（键盘与鼠标共用同一套吸附）
        const snapped = current.kind === 'audio'
          ? snapClipEdgeToCutPoints(resized, side, mergeSnapTargets(current.cutPoints, current.beatGrid, timelineTotal))
          : undefined
        return { ...item, ...(snapped ?? resized) }
      }),
    }))
  }

  // 手柄拖动：像素差 → 毫秒差（按 lane 宽度比例），实时落库（去抖保存兜底）
  useEffect(() => {
    if (resizing === undefined) return
    const lane = laneRefs.current.get(resizing.trackId)
    const onMove = (event: globalThis.MouseEvent): void => {
      const rect = lane?.getBoundingClientRect()
      const usable = (rect?.width ?? 0) - LANE_PADDING_PX * 2
      if (usable <= 0) return
      const deltaMs = ((event.clientX - resizing.startX) / usable) * timelineTotal
      patchTrack(resizing.trackId, current => ({
        ...current,
        clips: current.clips.map(item => {
          if (item.id !== resizing.clipId) return item
          const resized = resizing.side === 'left'
            ? resizeClipLeft(item, deltaMs)
            : resizeClipRight(item, deltaMs)
          const snapped = current.kind === 'audio'
            ? snapClipEdgeToCutPoints(resized, resizing.side, mergeSnapTargets(current.cutPoints, current.beatGrid, timelineTotal))
            : undefined
          return { ...item, ...(snapped ?? resized) }
        }),
      }))
    }
    const onUp = (): void => { setResizing(undefined) }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [resizing, timelineTotal])

  /**
   * 复制片段（`B17`）：接域层 `duplicateClip`——与 Agent 的 `copy-clip`
   * 同一套规则（新 id、紧随原片段之后、不重叠）。界面不再自己算一份。
   */
  const duplicateClip = (clipId: string): void => {
    if (timeline === undefined) return
    try {
      const result = duplicateClipInTracks(timeline.tracks, clipId, nextClipId)
      setTimeline({ ...timeline, tracks: result.tracks })
      setTimelineState('dirty')
      // 副本进入选中态：检查器直接跟到副本上，用户能立刻调它的参数
      setSelectedClipId(result.newClipId)
      return
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : String(error), tone: 'error' })
    }
    setSelectedClipId(undefined)
  }

  /**
   * 分割片段（`B17`）：接域层 `splitClipAt`——与 Agent 的 `split-clip` 同一套规则
   * （拆分点必须严格落在片段内部；两半时长之和守恒；右半补源内偏移 `inMs`，
   * 变速时按 `speed` 折算）。拆分点取当前播放头。
   */
  const splitClip = (clipId: string): void => {
    if (timeline === undefined) return
    try {
      const result = splitClipAt(timeline.tracks, clipId, playheadMs, nextClipId)
      setTimeline({ ...timeline, tracks: result.tracks })
      setTimelineState('dirty')
      // 选中右半：紧接着就能再分割/复制，符合"一刀切下去"的直觉
      setSelectedClipId(result.rightId)
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : String(error), tone: 'error' })
    }
  }

  /**
   * 删掉这句字幕并合拢（`P1-6` 粗剪）：把该字幕覆盖的区间交给域层，三条轨一起删 + 左移。
   *
   * 撤销存整轨快照——这一刀通常会切到视频/音频片段，涉及的片段不止一条。
   */
  const cutSubtitleAndRipple = (clipId: string): void => {
    if (timeline === undefined) return
    const owner = timeline.tracks.find(item => item.clips.some(entry => entry.id === clipId))
    const target = owner?.clips.find(entry => entry.id === clipId)
    if (owner === undefined || target === undefined || owner.kind !== 'subtitle') return
    const result = cutTimelineRange(
      timeline.tracks,
      { startMs: target.startMs, endMs: target.startMs + effectiveDurationMs(target) },
      nextClipId,
    )
    if (result.removedMs === 0) {
      setNotice({ text: t('timelineCutNothing'), tone: 'info' })
      return
    }
    setRangeUndo(timeline.tracks)
    setTimeline({ ...timeline, tracks: result.tracks })
    setTimelineState('dirty')
    setSelectedClipId(undefined)
    setNotice({ text: t('timelineCutDone').replace('{ms}', String(result.removedMs)), tone: 'info' })
  }

  /**
   * 删除选中片段：键盘 Delete/Backspace 与检视器垃圾桶共用一条路径（`F4`）。
   * 两条路径都必须写 `clipUndo`——否则键盘删了就再也找不回来，
   * 与「删除后可撤销」的界面承诺不一致。
   */
  const removeSelectedClip = (): void => {
    if (selectedClipId === undefined || timeline === undefined) return
    const track = timeline.tracks.find(item => item.clips.some(clip => clip.id === selectedClipId))
    const clip = track?.clips.find(item => item.id === selectedClipId)
    if (track === undefined || clip === undefined) return
    setClipUndo({ trackId: track.id, clip, index: track.clips.findIndex(item => item.id === clip.id) })
    setTimeline(current => current === undefined ? current : {
      ...current,
      tracks: current.tracks.map(item => ({ ...item, clips: item.clips.filter(entry => entry.id !== selectedClipId) })),
    })
    setTimelineState('dirty')
    setSelectedClipId(undefined)
  }

  /** 播放/暂停：不在任何片段里（或已到尽头）就从头开始；顺序播放跳过空隙。 */
  const togglePlay = (): void => {
    if (playing) { setPlaying(false); return }
    // 两个播放器互斥：启动监视器前先停下逐段预览
    if (segPlaying) setSegPlaying(false)
    // 上次可能因浏览器拦自动播放退回了静音；这次是用户手势，先恢复出声再试
    const video = monitorVideoRef.current
    if (video !== null) video.muted = false
    if (playheadMs >= timelineTotal || activeVideo === undefined) setPreviewMs(0)
    setPlaying(true)
  }

  /**
   * 把监视器 `<video>` 与独立音轨 `<audio>` 定位到当前播放头（`F5`）。
   * @param force - `true` = 精确 seek（暂停、元数据到达）；`false` = 播放中只纠正 >250ms 的漂移，
   *   避免每个 tick 都打断解码。
   */
  const seekMonitor = useCallback((force: boolean): void => {
    const video = monitorVideoRef.current
    if (video !== null) {
      const target = monitorMediaMs / 1000
      if (Number.isFinite(target) && (force || Math.abs(video.currentTime - target) > 0.25)) video.currentTime = target
    }
    const audio = monitorAudioRef.current
    if (audio !== null) {
      const target = audioMonitorMs / 1000
      if (Number.isFinite(target) && (force || Math.abs(audio.currentTime - target) > 0.25)) audio.currentTime = target
    }
  }, [monitorMediaMs, audioMonitorMs])

  /**
   * 播放状态 / 片段 → 监视器：play/pause + 速度对齐；位置由 `seekMonitor` 负责。
   * 有活动音频片段时视频静音、声音只由 `<audio>` 出，与成片"声音只来自音频轨"同口径。
   */
  useEffect(() => {
    const video = monitorVideoRef.current
    if (video !== null) {
      video.playbackRate = Math.min(CLIP_SPEED_RANGE.max, Math.max(CLIP_SPEED_RANGE.min, activeVideo?.speed ?? 1))
      video.muted = programVideoTrack?.muted === true || activeAudio !== undefined
      video.volume = Math.min(1, Math.max(0, programVideoTrack?.volume ?? 1))
      if (!playing) {
        if (!video.paused) video.pause()
      } else {
        const started = video.play()
        if (started !== undefined) {
          // 没有用户手势时浏览器会拦带声音的自动播放：退回静音，至少画面不冻住
          void started.catch(() => {
            video.muted = true
            const retry = video.play()
            if (retry !== undefined) void retry.catch(() => {})
          })
        }
      }
    }
    const audio = monitorAudioRef.current
    if (audio !== null) {
      audio.playbackRate = Math.min(CLIP_SPEED_RANGE.max, Math.max(CLIP_SPEED_RANGE.min, activeAudio?.speed ?? 1))
      audio.muted = activeAudioTrack?.muted === true
      audio.volume = Math.min(1, Math.max(0, activeAudioTrack?.volume ?? 1))
      if (!playing) {
        if (!audio.paused) audio.pause()
      } else {
        const started = audio.play()
        if (started !== undefined) {
          void started.catch(() => {
            audio.muted = true
            const retry = audio.play()
            if (retry !== undefined) void retry.catch(() => {})
          })
        }
      }
    }
  }, [playing, activeVideo?.id, activeVideo?.speed, programVideoTrack?.muted, programVideoTrack?.volume,
    activeAudio?.id, activeAudio?.speed, activeAudioTrack?.muted, activeAudioTrack?.volume])

  /** 播放头 → 监视器：暂停时精确对齐，播放中按阈值纠偏。 */
  useEffect(() => {
    seekMonitor(!playing)
  }, [seekMonitor, playing])

  // 顺序播放：每 100ms 按真实流逝推进播放头；过了当前视频片段的结尾就跳到
  // 下一个视频片段（跳过空隙）；没有下一个就停在尽头并暂停。
  const previewMsRef = useRef(previewMs)
  previewMsRef.current = playheadMs
  useEffect(() => {
    if (!playing || timeline === undefined) return
    let last = Date.now()
    const timer = setInterval(() => {
      const now = Date.now()
      const delta = now - last
      last = now
      const current = previewMsRef.current
      const active = activeClipAt(timeline.tracks, 'video', current)
      let next = current + delta
      // 片段在时间轴上占用 `effectiveDurationMs`（变速折算后），不是源时长 `durationMs`
      if (active !== undefined && next >= active.startMs + effectiveDurationMs(active)) {
        const following = nextVideoClipStart(timeline.tracks, active.startMs + effectiveDurationMs(active))
        if (following === undefined) {
          setPlaying(false)
          previewMsRef.current = timelineTotal
          setPreviewMs(timelineTotal)
          return
        }
        next = following
      }
      if (next >= timelineTotal) {
        setPlaying(false)
        previewMsRef.current = timelineTotal
        setPreviewMs(timelineTotal)
        return
      }
      previewMsRef.current = next
      setPreviewMs(next)
    }, 100)
    return () => { clearInterval(timer) }
  }, [playing, timeline, timelineTotal])

  // 离开时间轴模式就停播（播放头归零由下次进入决定）
  useEffect(() => {
    if (mode !== 'timeline') setPlaying(false)
  }, [mode])

  // B5/B13 时间轴快捷键：空格播放/暂停、Delete 删除选中片段；检查器字段专属 Esc 退出焦点。
  // Esc 按 §2.4 契约分层：预览放大有自己的监听（先关最内层浮层），这里只在它没有拦下时
  // 处理「焦点在片段检查器里 → 退出焦点」；无归属的 Esc 不 preventDefault、不吞键。
  // 输入控件里不劫持空格/Delete（让用户正常改数字）。
  useEffect(() => {
    if (mode !== 'timeline') return
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      if (event.key === 'Escape') {
        if (previewExpanded) return // 最内层浮层优先，交给预览放大的监听
        if (target !== null && typeof target.closest === 'function'
          && target.closest('[data-timeline-clip-inspector]') !== null) {
          // 捕获阶段截住：画布检视器的 useDialogFocus 在 document 捕获阶段抢 Esc，
          // 焦点明明在时间轴检查器里却会关掉画布浮层。按焦点所在 pane 分层才对。
          event.preventDefault()
          event.stopPropagation()
          target.blur()
        }
        return
      }
      if (target !== null && (
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'
        || target.isContentEditable === true
      )) return
      if (event.key === ' ') {
        event.preventDefault()
        togglePlay()
        return
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (selectedClipId === undefined) return
        event.preventDefault()
        removeSelectedClip()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => { window.removeEventListener('keydown', onKeyDown, true) }
  })

  const selectedAsset = assets.find(asset => asset.id === selectedId)
  /**
   * 「当前素材」= 行高亮 + 「设为参考图/参考视频」这类动作的取值来源。
   * 取值优先级：显式勾选的 `selectedId` → 参考图第一张（首帧）→ 刚点开预览的那条。
   *
   * 与预览目标分开是有意的：把「点过就算」直接绑到 `selectedId` 上，
   * 会让「只想看一眼片子」顺手改掉生成表单的参考素材。
   * 加"参考图第一张"这一档，是因为「用选中素材」在参考图区可以直接点第一张设为首帧；
   * 只认 `selectedId` 会让这条路走不通（参考图区没有复选框）。
   * 兜底只取**当前页签自己**的素材：生图页看生图参考图，生视频页看首帧/视频参考图。
   */
  const currentTabReference = createTab === 'video'
    ? (generateVideoFirstFrame ?? generateVideoReferenceImages[0])
    : generateImages[0]
  const currentAsset = selectedAsset ??
    (currentTabReference === undefined ? undefined : assets.find(asset => asset.path === currentTabReference)) ??
    assets.find(asset => asset.id === openedAssetId)
  // 预览目标：已登记的素材优先，其次是"从任务行直接看产出"的临时目标

  // 本地产物体积：切项目/新增产物后重取（只读统计，失败静默——不影响素材列表）
  useEffect(() => {
    let stale = false
    void (async () => {
      try {
        const report = await apiRef.current.assetSizeReport(1)
        if (!stale) setStorageSize({ count: report.count, totalBytes: report.totalBytes })
      } catch {
        if (!stale) setStorageSize(undefined)
      }
    })()
    return () => { stale = true }
    // assets 变化（登记/导入/生成完成）时刷新体积
  }, [activeProject?.id, assets])

  // `F1`/K1-K3：字段保持两态——空串 = 自动跟随宿主当前生效默认值，非空 = 人选的具体值。
  // 早期版本在 health 变化时把空串回填成具体值，抹掉了「自动」这个状态，导致：
  // K1 默认值变化后已回填的值不跟随；K2 选回自动后一保存默认值又被回填吃掉；
  // K3 回填值与人选值在界面上无法区分。现在不再回填：生成时空串不发该参数、由服务端
  // 用最新默认值，天然跟随；字段只由用户的下拉操作改写，默认值刷新不会碰它。

  const previewTarget = selectedAsset === undefined
    ? previewPath
    : { path: selectedAsset.path, kind: selectedAsset.kind }
  const previewSrc = previewTarget === undefined
    ? undefined
    : `/outputs/${encodeURIComponent(baseName(previewTarget.path))}`
  // 所有预览入口（素材行、资源引用、任务产物、画布节点）最终都在这里归一化：
  // 扩展名优先，记录里的 kind 只兜底。少一个入口就会让 mp4 再次掉回 <img>。
  const previewKind: MediaKind | undefined = previewTarget === undefined
    ? undefined
    : kindForPath(previewTarget.path, previewTarget.kind)
  // 结果卡同样按扩展名判断：任务账本里的 kind 也可能是错的。
  const lastResultKind: MediaKind | undefined = activeLastResult === undefined
    ? undefined
    : kindForPath(activeLastResult.path, activeLastResult.kind)
  // 换目标默认回到缩略图；点播放按钮进来的目标例外——直接挂播放器。
  useEffect(() => {
    setPreviewPlaying(previewAutoplayPath.current === previewTarget?.path)
  }, [previewTarget?.path])
  useEffect(() => {
    if (!previewExpanded) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') { event.preventDefault(); setPreviewExpanded(false) }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [previewExpanded])
  /**
   * 素材面板最终展示的列表（`T6`）：kind 过滤 → 关键词搜索 → 排序。
   * 搜索匹配**文件名、生成提示词、模型名**三处——用户找素材时脑子里想的可能是任意一种。
   * 排序默认「最新」，与刷新后的直觉一致；切换只重排本地数组，零请求。
   */
  const visibleAssets = (() => {
    const byKind = assetFilter === 'all' ? assets : assets.filter(asset => asset.kind === assetFilter)
    const query = assetQuery.trim().toLowerCase()
    const searched = query === ''
      ? byKind
      : byKind.filter(asset =>
        baseName(asset.path).toLowerCase().includes(query)
        || (asset.prompt ?? '').toLowerCase().includes(query)
        || (asset.model ?? '').toLowerCase().includes(query))
    const sorted = [...searched]
    switch (assetSort) {
      case 'oldest': sorted.sort((left, right) => assetSortTimestamp(left).localeCompare(assetSortTimestamp(right))); break
      case 'largest': sorted.sort((left, right) => right.bytes - left.bytes); break
      case 'name': sorted.sort((left, right) => baseName(left.path).localeCompare(baseName(right.path), 'zh')); break
      default: sorted.sort((left, right) => assetSortTimestamp(right).localeCompare(assetSortTimestamp(left))); break
    }
    return sorted
  })()

  const resourceNeedle = resourceFilter.trim()
  // 面板标题跟着**当前剧集**走：剧集叫「测试」→ 面板就叫「测试资源」（没选剧集时退回通用标题）
  const resourcePaneTitle = activeProject === undefined
    ? t('paneResources')
    : t('paneResourcesNamed').replace('{series}', activeProject.name)

  // ---- 集：当前集、集内引用与增删移 ------------------------------------------
  /** 本集引用的资源；资源已从资源库删除时解析为 undefined，界面灰显。 */
  const episodeResourceRows = (activeEpisode?.resourceRefs ?? []).map(ref => ({
    ref,
    resource: resources.find(resource => resource.id === ref.resourceId),
  }))
  /** 本集引用的素材；素材记录被删时同样灰显。 */
  const episodeAssetRows = (activeEpisode?.assetRefs ?? []).map(ref => ({
    ref,
    asset: assets.find(asset => asset.id === ref.assetId),
  }))
  /** 素材已在本次：老 `assetRef` 或转正后的 `resourceRef` 都算，别让用户重复点。 */
  const isAssetInEpisode = (asset: AssetRecord): boolean =>
    episodeAssetRows.some(row => row.ref.assetId === asset.id)
    || resources.some(resource =>
      resourceRefs(resource).includes(asset.path)
      && episodeResourceRows.some(row => row.ref.resourceId === resource.id))
  /**
   * 剧本页三步进度（写剧本 → 分段 → 分镜）。
   *
   * 判定只用当前集的**真实数据**，不看按钮点过没有：剧本非空 = 第一步完成；
   * 有分段 = 第二步完成；任一段有镜头 = 第三步完成。
   * 有分段就认为第一步也过了（用户可能只手动加了段、没落剧本正文），
   * 否则会出现「明明有分段，却提示去写剧本」的倒退。
   *
   * 「下一步」取第一个未完成的步骤，用来**收敛主按钮**：三个按钮不再同时实心主色，
   * 只有对应下一步的那个是主色（`--action--primary`），其余降为柔色（`--action--soft`）。
   * 未选集 / 未选剧本时停在第一步，此时「生成剧本」仍是唯一主按钮。
   */
  const scriptStep = (() => {
    const hasScript = (activeEpisode?.script?.text ?? '').trim() !== ''
    const hasSegments = (activeEpisode?.segments?.length ?? 0) > 0
    const hasStoryboard = (activeEpisode?.storyboards ?? [])
      .some(storyboard => (storyboard.shots?.length ?? 0) > 0)
    const step1Done = hasScript || hasSegments
    const next: ScriptStepNo = !step1Done ? 1 : !hasSegments ? 2 : !hasStoryboard ? 3 : 0
    return { next, hasScript, hasSegments, hasStoryboard }
  })()
  // 搜索框跟着当前 tab 走：本集已选只在本集已选里匹配，剧集资源另算一张列表。
  const filteredEpisodeResourceRows = episodeResourceRows.filter(({ resource }) =>
    resourceNeedle === ''
    || resource?.name.includes(resourceNeedle) === true
    || (resource?.note ?? '').includes(resourceNeedle))
  /**
   * 「剧集资源」列表：本剧所有资源本体（含没有任何集引用的备用资源）。
   * 老数据里还有只挂在集上的素材引用，按路径并进来展示；一旦用户重新加入本集，
   * 就会转正成资源本体并从这条兼容分支消失。
   */
  const seriesResourceRows: readonly SeriesResourceRow[] = (() => {
    const rows: SeriesResourceRow[] = []
    const matches = (name: string, note?: string): boolean =>
      resourceNeedle === '' || name.includes(resourceNeedle) || (note ?? '').includes(resourceNeedle)
    for (const resource of resources) {
      if (!matches(resource.name, resource.note)) continue
      const firstPath = resourceRefs(resource)[0]
      rows.push({
        key: `res-${resource.id}`,
        id: resource.id,
        source: 'resource',
        name: resource.name,
        ...firstPath === undefined ? {} : { path: firstPath },
        mediaKind: 'image',
        iconKind: resource.kind,
        category: resourceCategory(resource),
      })
    }
    const coveredPaths = new Set<string>()
    for (const resource of resources) for (const path of resourceRefs(resource)) coveredPaths.add(path)
    for (const row of rows) if (row.path !== undefined) coveredPaths.add(row.path)
    for (const episode of episodes) {
      for (const ref of episode.assetRefs) {
        const asset = assets.find(candidate => candidate.id === ref.assetId)
        if (asset === undefined || coveredPaths.has(asset.path)) continue
        if (!matches(baseName(asset.path))) continue
        coveredPaths.add(asset.path)
        rows.push({
          key: `ast-${asset.id}`,
          id: asset.id,
          source: 'asset',
          name: baseName(asset.path),
          path: asset.path,
          mediaKind: asset.kind,
          iconKind: assetResourceKind(asset.kind),
          category: ref.category,
        })
      }
    }
    return rows
  })()
  const filteredEpisodeAssetRows = episodeAssetRows.filter(({ asset }) =>
    resourceNeedle === '' || baseName(asset?.path ?? '').includes(resourceNeedle))

  /** 参考图 / 首末帧选择列表的数据源（素材库按媒体类型拆开，资源库在组件内取首图）。 */
  const imageAssets = assets.filter(asset => asset.kind === 'image')
  const videoAssets = assets.filter(asset => asset.kind === 'video')

  /** 把提示词一键带入生图表单（提取提示词页与分镜镜头共用；入口会切到生图页签）。 */
  const applyPrompt = (text: string): void => {
    setGenerateImagePrompt(text)
    setNotice({ text: t('promptApplyDone'), tone: 'info' })
  }


  // ============ B-16 导出历史（`A-11` `exports/*`）============
  /**
   * 渲染任务终态时把导出尝试回写历史：状态/产物/字节/失败原因/耗时。
   * 记账是遥测性质——失败静默（历史里这条会停在旧状态，不影响导出结论）；
   * `exportRecordId` 出手即清，同一次任务不会重复回写。
   */
  useEffect(() => {
    if (exportRecordId === undefined || renderJob === undefined) return
    if (renderJob.status !== 'succeeded' && renderJob.status !== 'failed' && renderJob.status !== 'cancelled') return
    const recordId = exportRecordId
    const job = renderJob
    setExportRecordId(undefined)
    void (async () => {
      try {
        await apiRef.current.updateExport({
          id: recordId,
          status: job.status === 'succeeded' ? 'succeeded' : 'failed',
          ...job.outputPath === undefined ? {} : { outputPath: job.outputPath },
          ...job.bytes === undefined ? {} : { bytes: job.bytes },
          ...job.status === 'succeeded'
            ? {}
            : { error: job.error ?? (job.status === 'cancelled' ? t('exportsCancelledNote') : t('exportsFailedNote')) },
          ...job.durationMs === undefined ? {} : { elapsedSeconds: Math.max(1, Math.round(job.durationMs / 1000)) },
        })
        setExportsTick(current => current + 1)
      } catch {
        // 记账失败不打扰用户；下一次导出会记新账
      }
    })()
  }, [exportRecordId, renderJob, t])

  /** `B-16`：从历史面板重试一次导出——先记一笔新账，再按原时间轴/项目重渲。 */
  const retryExport = async (record: ExportRecord, label: string): Promise<void> => {
    try {
      const attempt = await apiRef.current.recordExport({ projectId: record.projectId, timelineId: record.timelineId })
      setExportRecordId(attempt.id)
      setRenderJob(await apiRef.current.renderTimeline(record.timelineId, record.projectId))
      setNotice({ text: t('exportsRetryDone').replace('{name}', label), tone: 'info' })
    } catch (error) {
      setNotice({ text: `${t('exportsRetryFailed')}：${error instanceof Error ? error.message : String(error)}`, tone: 'error' })
    }
  }

  /**
   * 405 = 宿主没有注册 /image-video 通道。安装插件后没完全重启 DSH 是最常见原因，
   * 直接给可操作的提示，别把 transport failure 原文甩给用户。
   */
  const hostErrorMessage = useCallback((error: unknown): string => {
    // R5：客户端自产错误（后台任务/媒体任务等待）按 code 翻译，认不得回落原 message
    const clientKey = clientErrorKey(error)
    if (clientKey !== undefined) return t(clientKey)
    const raw = error instanceof Error ? error.message : String(error)
    return /HTTP 405/.test(raw) ? t('hostRpcNotReady') : raw
  }, [t])

  /** Run one host action, surfacing failure as a notice instead of a crash. */
  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true)
    setNotice(undefined)
    try {
      await action()
    } catch (error) {
      setNotice({ text: hostErrorMessage(error), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }, [hostErrorMessage])

  /** 把当前未落库的剪辑改动立即刷给宿主（切时间轴/复制副本前调用，避免副本缺最新内容）。 */
  const flushTimelineSave = useCallback(async (): Promise<void> => {
    const current = timelineRef.current
    if (current === undefined) return
    await apiRef.current.saveTimeline({
      id: current.id, projectId: current.projectId, name: current.name,
      tracks: current.tracks, frameRate: current.frameRate, burnSubtitles: current.burnSubtitles,
      exportFormat: current.exportFormat, normalizeLoudness: current.normalizeLoudness,
    })
    setTimelineState('saved')
  }, [])

  /** R1 / A86：切到项目里另一条时间轴（复制出来的副本、多比例切片产物都从这里回看）。 */
  const switchTimeline = useCallback((timelineId: string): void => {
    const current = timelineRef.current
    if (current !== undefined && current.id !== timelineId) {
      // 800ms 去抖在途：切走前先刷一次盘，不 await（失败不打断切换，自动保存仍会兜底）
      void flushTimelineSave().catch(() => undefined)
    }
    setRequestedTimelineId(timelineId)
  }, [flushTimelineSave])

  /** R1 / A86：整条复制为副本并把视图切到副本——原时间轴保留未动，随便改副本试错。 */
  const duplicateActiveTimeline = useCallback((): Promise<void> => run(async () => {
    const current = timelineRef.current
    if (current === undefined) return
    await flushTimelineSave()
    const copy = await apiRef.current.duplicateTimeline({ timelineId: current.id })
    setRequestedTimelineId(copy.id)
    setNotice({ text: t('timelineDuplicateDone').replace('{name}', copy.name), tone: 'info' })
  }), [run, flushTimelineSave, t])

  /** `P2-5.4`：只读探测宿主 browser-use 服务；不碰 busy/notice，避免挂载期扰动草稿状态。 */
  const loadBrowserAssistStatus = (): void => {
    void apiRef.current.browserAssistStatus()
      .then(setBrowserAssistStatus)
      .catch(() => setBrowserAssistStatus({ servicePresent: false, recommendation: 'no-service' }))
  }
  useEffect(() => { loadBrowserAssistStatus() }, [])

  /** `P2-5.7` 方案 C：只读探测发布专用浏览器的 CDP 端点。 */
  const loadPublishCdpStatus = (): void => {
    void apiRef.current.publishCdpStatus()
      .then(setPublishCdpStatus)
      .catch(() => setPublishCdpStatus({ reachable: false, endpoint: '', targets: [] }))
  }
  useEffect(() => { loadPublishCdpStatus() }, [])

  /** `P2-5.7` 进度条：一键发布是阻塞 RPC，期间按 jobId 轮询宿主实时阶段与百分比。 */
  useEffect(() => {
    if (!oneClickRunning) return
    let cancelled = false
    const jobId = oneClickJobRef.current
    const poll = (): void => {
      void apiRef.current.oneClickStatus(jobId)
        .then(progress => { if (!cancelled && progress !== undefined) setOneClickProgress(progress) })
        .catch(() => {})
    }
    poll()
    const timer = window.setInterval(poll, 400)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [oneClickRunning])

  /** `P2-5.7` 停止一键发布：宿主在下一个安全点中止，停止后绝不点终态按钮。 */
  const cancelOneClickPublish = (): void => {
    void apiRef.current.oneClickCancel(oneClickJobRef.current)
      .then(() => setNotice({ text: t('deskOneClickStopping'), tone: 'info' }))
      .catch(error => setNotice({
        text: `${t('deskOneClickFail')}：${error instanceof Error ? error.message : String(error)}`,
        tone: 'error',
      }))
  }

  const oneClickStageLabel = (phase: string): string => {
    const key = `deskOneClickPhase${phase.split('-').map(part => part[0]?.toUpperCase() + part.slice(1)).join('')}`
    const localized = t(key as WorkbenchLocaleKey)
    return localized === key ? phase : localized
  }
  const oneClickStepStatusLabel = (status: string): string => {
    const key = status === 'ok' ? 'deskStepSucceeded'
      : status === 'blocked' ? 'deskStepBlocked'
        : status === 'running' ? 'deskStepRunning'
          : status === 'failed' ? 'deskStepFailed' : undefined
    return key === undefined ? status : t(key)
  }

  /** `P2-5.7` 一键发布：直连专用 Edge CDP，走已验证配方完成上传、回填与授权代点。 */
  const runOneClickPublish = async (): Promise<void> => {
    const platform = publishSpec.platform
    const ready = publishActiveRecord?.platform === platform && publishActiveRecord.artifacts.outputPath !== undefined
      ? publishActiveRecord
      : [...publishRecords].reverse().find(entry =>
        entry.platform === platform && entry.status === 'succeeded' && entry.artifacts.outputPath !== undefined)
    const videoPath = ready?.artifacts.outputPath
    if (videoPath === undefined) {
      setNotice({ text: t('deskOneClickNeedPackage'), tone: 'error' })
      return
    }
    const prefillOnly = publishPlatform?.assistPolicy === 'prefill-only'
    const allowPublish = !prefillOnly && publishSpec.assistMode === 'auto-publish' && publishAssistConfirmed
    if (!prefillOnly && !allowPublish) {
      setNotice({ text: t('deskOneClickNeedAuth'), tone: 'error' })
      return
    }
    const copy = ready?.copy ?? publishPreview?.meta
      ?? {
        title: publishSpec.title, description: publishSpec.description,
        tags: publishSpec.tags === '' ? [] : publishSpec.tags.split(/[,，\s]+/u),
      }
    clearPreviousPublishRun()
    const jobId = `cdp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    oneClickJobRef.current = jobId
    setOneClickProgress({
      jobId, platform, phase: 'prepare', status: 'running', percent: 0,
      steps: [], aborted: false, finished: false,
    })
    setOneClickRunning(true)
    try {
      const result = await apiRef.current.oneClickPublish({
        jobId,
        ...ready === undefined ? {} : { recordId: ready.id },
        platform, videoPath, copy, allowPublish, locale: workbenchLocale,
        ...allowPublish ? { authorizedAt: ready?.browserAssist?.authorizedAt ?? new Date().toISOString() } : {},
        ...publishSpec.coverAtMs === undefined ? {} : { coverAtMs: publishSpec.coverAtMs },
        ...publishSpec.plannedAt === undefined || publishSpec.plannedAt === '' ? {} : { plannedAt: publishSpec.plannedAt },
      })
      setOneClickResult(result)
      setNotice({
        text: result.status === 'published' ? t('deskOneClickDone')
          : result.stopReason?.includes('用户已停止') ? t('deskOneClickStopped')
            : result.status === 'awaiting-user' ? t('deskOneClickAwait') : t('deskOneClickFail'),
        tone: result.status === 'failed' ? 'error' : 'info',
      })
      void apiRef.current.listPublishRecords(activeProject?.id === undefined ? {} : { projectId: activeProject.id })
        .then(setPublishRecords).catch(() => {})
      loadPublishCdpStatus()
    } catch (error) {
      setOneClickProgress(prev => prev === undefined || prev.jobId !== jobId ? prev : { ...prev, status: 'blocked', finished: true })
      setNotice({ text: `${t('deskOneClickFail')}：${error instanceof Error ? error.message : String(error)}`, tone: 'error' })
    } finally {
      setOneClickRunning(false)
      void apiRef.current.oneClickStatus(jobId)
        .then(progress => { if (progress !== undefined) setOneClickProgress(progress) })
        .catch(() => {})
    }
  }

  /**
   * `A31/A48` 导出预设：宿主是唯一数据源。拉失败只留空列表，不挡导出——
   * 预设是便捷入口，没有它档位下拉仍然能用。
   */
  useEffect(() => {
    let cancelled = false
    void apiRef.current.listExportPresets()
      .then(presets => { if (!cancelled) setExportPresets(presets) })
      .catch(() => { /* 预设拉不到不影响档位手填 */ })
    return () => { cancelled = true }
  }, [])

  /**
   * 应用预设 = 写精确规格 + 把档位切到「沿用」。
   *
   * 只写 `timeline.exportFormat` 不够：档位下拉的 `aspect=landscape` 会按 16:9
   * 重新算宽高，把竖屏预设压回横屏。切到 `resolution=default` + `aspect=''`
   * 后，`resolveExportFormat` 原样保留预设（含码率），走既有去抖落库。
   */
  const applyExportPreset = (preset: ExportPresetView): void => {
    if (timeline === undefined) return
    const format = {
      width: preset.width, height: preset.height, frameRate: preset.frameRate,
      ...preset.bitrateKbps === undefined ? {} : { bitrateKbps: preset.bitrateKbps },
    }
    setTimeline(current => current === undefined ? current : { ...current, exportFormat: format })
    setTimelineState('dirty')
    setExportResolution('default')
    setExportAspect('')
    setExportFps(preset.frameRate)
    setActiveExportPresetId(preset.id)
    setAssetRegistered(false)
  }

  /** 把当前预览规格存成自定义预设（所见即所得，不另算一份）。 */
  const saveCurrentAsPreset = (): void => {
    const spec = exportPreviewFormat
    if (spec === undefined) return
    const customCount = exportPresets.filter(preset => preset.custom).length
    const name = newExportPresetName.trim() || `${t('exportPresetCustom')} ${customCount + 1}`
    void run(async () => {
      const saved = await apiRef.current.saveExportPreset({ name, ...spec })
      setExportPresets(await apiRef.current.listExportPresets())
      setActiveExportPresetId(saved.id)
      setNewExportPresetName('')
    })
  }

  /** 只删自定义预设；内置预设没有删除入口。 */
  const removeSelectedPreset = (): void => {
    const preset = exportPresets.find(item => item.id === activeExportPresetId && item.custom)
    if (preset === undefined) return
    void run(async () => {
      await apiRef.current.removeExportPreset(preset.id)
      setExportPresets(await apiRef.current.listExportPresets())
      setActiveExportPresetId('')
    })
  }

  /** 共享发布平台选择：同时更新草稿与导出档位，精剪与发布面板调同一函数（D1）。 */
  const selectPublishPlatform = (id: string): void => {
    updatePublishSpec({ platform: id })
    const platform = PUBLISH_PLATFORMS.find(item => item.id === id)
    if (platform?.exportSelection !== undefined) {
      setExportResolution(platform.exportSelection.resolution)
      setExportAspect(platform.exportSelection.aspect)
      setAssetRegistered(false)
    }
  }

  /** 共享导出预设选择：两侧共用同一套预设列表与规格落库。 */
  const selectExportPreset = (id: string): void => {
    setActiveExportPresetId(id)
    const preset = exportPresets.find(item => item.id === id)
    if (preset !== undefined) applyExportPreset(preset)
  }

  /** 发布记录写回独立账本并即时刷新列表（逐条保存，不并发覆盖整份）。 */
  const commitPublishRecord = async (record: PublishRecord): Promise<PublishRecord> => {
    const saved = await apiRef.current.savePublishRecord(record)
    setPublishRecords(current => [saved, ...current.filter(entry => entry.id !== saved.id)])
    return saved
  }

  /** 等一条后台渲染任务到终态（审片包用；有界轮询，不自己起全局定时器）。 */
  const waitForRenderEnd = async (renderId: string): Promise<RenderJob> => {
    for (let attempt = 0; attempt < 600; attempt += 1) {
      const jobs = await apiRef.current.listRenders()
      const found = jobs.find(job => job.id === renderId)
      if (found !== undefined && found.status !== 'running') return found
      await new Promise<void>(resolve => { window.setTimeout(resolve, 1000) })
    }
    throw new Error(t('reviewRenderTimeout'))
  }

  /** 渲染终态落账后，按出口顺序逐条执行后续步骤（每步独立落库，失败不连坐）。 */
  const continuePublishSteps = async (
    record: PublishRecord,
    options: { readonly quiet?: boolean } = {},
  ): Promise<PublishRecord> => {
    let current = record
    for (const step of ['package', 'review', 'cloud', 'slices'] as const) {
      if (current.steps.find(entry => entry.key === step)?.status === 'skipped') continue
      const outcome = await performPublishStep({ record: current, step })
      current = outcome.record
      if (outcome.waitingRenderId !== undefined) {
        if (options.quiet !== true) setPublishPending({ record: current, renderId: outcome.waitingRenderId })
        return current
      }
    }
    await commitPublishRecord(current).catch(() => undefined)
    setPublishActiveRecord(current)
    if (options.quiet === true) return current
    const failed = current.steps.some(step => step.status === 'failed')
    const remote = current.exits.some(kind => kind === 'cloud-library' || kind === 'review-link')
    setNotice({ text: failed ? t('deskRunPartial') : remote ? t('deskRunDoneRemote') : t('deskRunDone'), tone: failed ? 'error' : 'info' })
    return current
  }

  /** 重试前产物探测：读宿主 outputs 列表，不凭空假设文件还在。 */
  const probePublishArtifact = async (path: string): Promise<boolean> => {
    const outputs = await apiRef.current.listOutputs().catch(() => [])
    return outputs.some(entry => entry.path === path || entry.path.startsWith(`${path}/`))
  }

  /** 单步执行器：主流程与「单步重跑」共用；已有产物默认复用，rerun 才重做。 */
  const performPublishStep = async (
    input: {
      readonly record: PublishRecord
      readonly step: PublishStepKey
      readonly rerun?: boolean
      /** `P2-5.2` 多平台批次：按平台精确规格渲染，不沿用母版单一档位。 */
      readonly format?: PublishRecord['spec']
      /** `P2-5.2` 网络类有界自动重试开关（覆盖面板默认）。 */
      readonly retry?: PublishRetryOptions
    },
  ): Promise<{ readonly record: PublishRecord, readonly waitingRenderId?: string }> => {
    let current = applyStepResult(input.record, input.step, { status: 'running' })
    setPublishActiveRecord(current)
    await commitPublishRecord(current).catch(() => undefined)
    const startedAt = Date.now()
    const finish = async (
      status: 'succeeded' | 'failed',
      error?: string,
      artifacts?: Partial<PublishRecord['artifacts']>,
    ): Promise<PublishRecord> => {
      const reason = error === undefined ? undefined : classifyPublishFailure(input.step, error)
      let next = applyStepResult(current, input.step, {
        status, elapsedMs: Date.now() - startedAt,
        ...error === undefined ? {} : { error, failureReason: reason },
      })
      if (artifacts !== undefined) next = { ...next, artifacts: { ...next.artifacts, ...artifacts } }
      try {
        next = await commitPublishRecord(next)
      } catch {
        // 账本写失败不覆盖步骤结果，界面仍能看见本步状态
      }
      setPublishActiveRecord(next)
      return next
    }
    const executeOnce = async (): Promise<{ readonly record: PublishRecord, readonly waitingRenderId?: string }> => {
      if (input.step === 'render') {
        try {
          const attempt = await apiRef.current.recordExport({ projectId: current.projectId, timelineId: current.timelineId })
          setExportRecordId(attempt.id)
        } catch {
          // 导出历史只是遥测，不挡发布
        }
        const job = await apiRef.current.renderTimeline(current.timelineId, current.projectId, {
          ...input.format === undefined
            ? { resolution: exportResolution, fps: exportFps, aspect: exportAspect }
            : { format: input.format },
          publish: {
            platform: current.platform,
            ...current.copy.title === '' ? {} : { title: current.copy.title },
            ...current.copy.description === '' ? {} : { description: current.copy.description },
            ...current.copy.tags.length === 0 ? {} : { tags: current.copy.tags },
            coverAtMs: current.coverAtMs,
          },
        })
        setRenderJob(job)
        const artifacts: Partial<PublishRecord['artifacts']> = {
          ...job.outputPath === undefined ? {} : { outputPath: job.outputPath },
          ...job.coverPath === undefined ? {} : { coverPath: job.coverPath },
          ...job.manifestPath === undefined ? {} : { manifestPath: job.manifestPath },
        }
        if (job.status === 'running') {
          current = { ...current, artifacts: { ...current.artifacts, ...artifacts } }
          current = applyStepResult(current, 'render', { status: 'running' })
          setPublishActiveRecord(current)
          await commitPublishRecord(current).catch(() => undefined)
          return { record: current, waitingRenderId: job.id }
        }
        current = await finish(
          job.status === 'succeeded' ? 'succeeded' : 'failed',
          job.status === 'succeeded' ? undefined : job.error ?? job.code ?? t('deskRenderFailed'),
          artifacts,
        )
        if (job.status !== 'succeeded') return { record: current }
        return { record: await continuePublishSteps(current) }
      }
      if (input.step === 'package') {
        if (current.artifacts.packageDir !== undefined && input.rerun !== true) {
          setNotice({ text: t('deskReuseExisting'), tone: 'info' })
          return { record: await finish('succeeded') }
        }
        const files = [
          ...current.artifacts.outputPath === undefined ? [] : [{ kind: 'video', path: current.artifacts.outputPath }],
          ...current.artifacts.coverPath === undefined ? [] : [{ kind: 'cover', path: current.artifacts.coverPath }],
          ...current.artifacts.manifestPath === undefined ? [] : [{ kind: 'manifest', path: current.artifacts.manifestPath }],
        ]
        // `P2-5.4`：就绪包 manifest 写入交接块，宿主 Agent 只读这一份即可判定授权与上传字段
        const checks = publishValidation?.checks ?? []
        const pkg = await apiRef.current.buildPublishPackage({
          recordId: current.id, timelineId: current.timelineId,
          platform: current.platform, copy: current.copy, files, exits: current.exits,
          publishDesk: {
            coverAtMs: current.coverAtMs,
            slices: current.slices,
            ...current.plannedAt === undefined ? {} : { plannedAt: current.plannedAt },
            readiness: {
              required: checks.filter(check => check.tier === 'blocked' || check.tier === 'limit')
                .map(check => check.message),
              recommended: checks.filter(check => check.tier === 'suggestion' || check.tier === 'review-gate')
                .map(check => check.message),
            },
            ...current.browserAssist === undefined ? {} : {
              assist: {
                mode: current.browserAssist.mode,
                ...current.browserAssist.authorizedAt === undefined ? {} : { authorizedAt: current.browserAssist.authorizedAt },
                ...current.browserAssist.status === undefined ? {} : { status: current.browserAssist.status },
              },
            },
          },
        })
        current = await finish('succeeded', undefined, { packageDir: pkg.packageDir })
        if (pkg.missing.length > 0) setNotice({ text: t('deskPackageMissing').replace('{n}', String(pkg.missing.length)), tone: 'error' })
        return { record: current }
      }
      if (input.step === 'review') {
        if (current.artifacts.reviewUrl !== undefined && input.rerun !== true) {
          setNotice({ text: t('deskReuseReview'), tone: 'info' })
          return { record: await finish('succeeded') }
        }
        const exported = await apiRef.current.reviewExport(current.timelineId)
        const done = exported.render.status === 'running' || exported.render.queued === true
          ? await waitForRenderEnd(exported.render.id)
          : exported.render
        if (done.status !== 'succeeded') {
          return { record: await finish('failed', done.error ?? done.code ?? t('deskRenderFailed')) }
        }
        const uploaded = await apiRef.current.reviewUpload({ timelineId: current.timelineId, renderId: done.id })
        setReviewShares(uploaded.shares)
        return {
          record: await finish('succeeded', undefined, {
            reviewUrl: uploaded.reviewUrl, reviewId: uploaded.share.reviewId,
          }),
        }
      }
      if (input.step === 'cloud') {
        if (current.artifacts.cloudUrl !== undefined && input.rerun !== true) {
          setNotice({ text: t('deskReuseCloud'), tone: 'info' })
          return { record: await finish('succeeded') }
        }
        const cloud = publishCloudProject
          ?? (await apiRef.current.listCloudProjects().catch(() => [])).find(item => item.clientKey === current.projectId)
        if (cloud === undefined) throw new Error(t('cloudExportNeedSync'))
        if (current.artifacts.outputPath === undefined) throw new Error(t('cloudExportNoVideo'))
        const media = await apiRef.current.uploadCloudProjectMedia({
          projectId: cloud.id, path: current.artifacts.outputPath, revision: cloud.latestRevision,
        })
        const view = await apiRef.current.listCloudProjectMedia(cloud.id).catch(() => undefined)
        return {
          record: await finish('succeeded', undefined, {
            cloudUrl: view?.webUrl ?? '', cloudMediaId: media.id,
          }),
        }
      }
      // slices：派生多比例切片是独立渲染任务，提交成功即本步完成；warnings 如实提示
      const result = await apiRef.current.renderRatioSlices({
        timelineId: current.timelineId, ratios: [...current.slices],
      })
      if (result.warnings.length > 0) setNotice({ text: result.warnings.join('；'), tone: 'error' })
      return {
        record: await finish('succeeded', undefined, { sliceJobIds: result.jobs.map(job => job.id) }),
      }
    }
    // `P2-5.2` 有界自动重试：仅网络类、最多 2 次、2s/6s 退避、重试前探测产物
    const retryOptions: PublishRetryOptions = input.retry ?? { enabled: publishAutoRetry }
    let attempt = 0
    while (true) {
      try {
        return await executeOnce()
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const probePath = input.step === 'package'
          ? current.artifacts.packageDir ?? current.artifacts.outputPath
          : current.artifacts.outputPath
        const probeOk = probePath === undefined
          ? true
          : await probePublishArtifact(probePath)
        if (!probeOk || !shouldRetryPublishFailure({ step: input.step, error: message, attempt, options: retryOptions })) {
          return { record: await finish('failed', message) }
        }
        setNotice({ text: t('deskAutoRetryNotice').replace('{n}', String(attempt + 1)), tone: 'info' })
        await new Promise<void>(resolve => { window.setTimeout(resolve, publishRetryDelayMs(attempt)) })
        attempt += 1
      }
    }
  }

  /** 渲染终态落账（单条与批次共用）：只回写记录，不弹全局提示。 */
  const settlePublishRender = async (
    pending: { record: PublishRecord, renderId: string }, job: RenderJob,
  ): Promise<PublishRecord> => {
    const error = job.status === 'succeeded' ? undefined : job.error ?? job.code ?? t('deskRenderFailed')
    const artifacts: Partial<PublishRecord['artifacts']> = {
      ...job.outputPath === undefined ? {} : { outputPath: job.outputPath },
      ...job.coverPath === undefined ? {} : { coverPath: job.coverPath },
      ...job.manifestPath === undefined ? {} : { manifestPath: job.manifestPath },
    }
    let next: PublishRecord = {
      ...pending.record,
      artifacts: { ...pending.record.artifacts, ...artifacts },
    }
    next = applyStepResult(next, 'render', {
      status: error === undefined ? 'succeeded' : 'failed',
      ...error === undefined ? {} : { error, failureReason: 'render' },
    })
    try {
      next = await commitPublishRecord(next)
    } catch {
      // 账本写失败不覆盖步骤结果
    }
    setPublishActiveRecord(next)
    return next
  }

  /** 渲染终态到达后：落渲染步与产物路径，再继续跑后面各出口步骤（不重渲、不自己起定时器）。 */
  const finishPublishRender = async (pending: { record: PublishRecord, renderId: string }, job: RenderJob): Promise<void> => {
    const next = await settlePublishRender(pending, job)
    const error = next.steps.find(entry => entry.key === 'render')?.error
    if (error !== undefined) {
      setNotice({ text: `${t('deskRunFailed')}：${error}`, tone: 'error' })
      return
    }
    await continuePublishSteps(next)
  }

  /** 发布主流程：先落计划快照与幂等提示，再起渲染，终态后逐条跑完出口。 */
  const runPublishDesk = (): void => {
    const current = timeline
    const plan = publishPlan
    if (current === undefined || plan === undefined || publishValidation === undefined || !publishValidation.canRun) return
    clearPreviousPublishRun()
    setPublishRunProgressOpen(true)
    setPublishRunStarting(true)
    void run(async () => {
      const realPlan = buildPublishPlan({
        recordId: newWorkbenchId('pub'), timeline: current, draft: publishSpec,
        spec: exportPreviewFormat, durationMs: timelineDurationMs(current.tracks),
        estimatedBytes: preflight?.estimate.estimatedBytes,
      })
      const duplicate = findDuplicatePublishRecord(publishRecords, realPlan)
      setPublishDedupeHit(duplicate)
      if (duplicate !== undefined) setNotice({ text: t('deskDedupeHit').replace('{time}', clockTime(duplicate.createdAt)), tone: 'info' })
      let record = createPublishRecord(realPlan)
      const autoAllowed = publishPlatform?.assistPolicy === 'confirm-to-publish'
      record = autoAllowed && publishSpec.assistMode === 'auto-publish' && publishAssistConfirmed
        ? {
          ...record,
          browserAssist: { mode: 'auto-publish', authorizedAt: new Date().toISOString(), status: 'not-started' },
        }
        : { ...record, browserAssist: { mode: 'prefill-only', status: 'not-started' } }
      try {
        record = await commitPublishRecord(record)
      } catch {
        // 账本写失败不挡渲染，但界面要如实提示
        setNotice({ text: t('deskRecordSaveFailed'), tone: 'error' })
      }
      setPublishActiveRecord(record)
      const outcome = await performPublishStep({ record, step: 'render' })
      if (outcome.waitingRenderId !== undefined) setPublishPending({ record: outcome.record, renderId: outcome.waitingRenderId })
    }).finally(() => setPublishRunStarting(false))
  }

  /** 单步重跑：只重做这一步，成功后不自动连带其它步骤（产物复用口径见 `performPublishStep`）。 */
  const rerunPublishStep = (record: PublishRecord, step: PublishStepKey): void => {
    if (!isStepRerunnable(record, step)) return
    void run(async () => {
      const outcome = await performPublishStep({ record, step, rerun: true })
      if (outcome.waitingRenderId !== undefined) setPublishPending({ record: outcome.record, renderId: outcome.waitingRenderId })
    })
  }

  /** 取消执行中步骤：渲染可取消；已提交的云/审片上传不可中断，如实说明。 */
  const cancelPublishRun = (): void => {
    if (publishPending === undefined) {
      setNotice({ text: t('deskCancelUploadNote'), tone: 'info' })
      return
    }
    void run(async () => {
      await apiRef.current.cancelRender(publishPending.renderId)
      setPublishPending(undefined)
      setPublishRunStarting(false)
      setNotice({ text: t('deskCancelDone'), tone: 'info' })
    })
  }

  /**
   * `P2-5.2` 多平台批次：逐平台独立计划、按平台精确规格串行渲染与整理。
   *
   * 一条平台被检查阻断或渲染失败只标该行，不连坐其它平台；取消只中断当前渲染
   * 并跳过剩余平台（已提交的云/审片上传如实说明不可中断）。
   */
  const runPublishBatch = (): void => {
    const current = timeline
    if (current === undefined || publishBatch?.running === true) return
    const plans = buildPublishBatch({
      recordId: 'preview', timeline: current, draft: publishSpec,
      durationMs: timelineDurationMs(current.tracks),
      estimatedBytes: preflight?.estimate.estimatedBytes,
    }, () => newWorkbenchId('pub'))
    if (plans.length === 0) {
      setNotice({ text: t('deskBatchNoTargets'), tone: 'error' })
      return
    }
    const validation = validatePublishBatch(plans, {
      ...publishCheckContext,
      cloudReady: publishCheckContext.cloudReady,
      reviewReady: publishCheckContext.reviewReady,
    })
    const rows = plans.map((plan, index) => {
      const check = validation.rows[index]
      return check?.validation.canRun === true
        ? { platform: plan.platform, recordId: plan.recordId, status: 'pending' as const }
        : {
          platform: plan.platform,
          status: 'skipped' as const,
          reason: check?.validation.blocked.map(item => item.message).join('；') ?? t('deskBatchBlocked'),
        }
    })
    const updateRow = (platform: string, patch: { readonly status?: 'running' | 'succeeded' | 'failed', readonly reason?: string }): void => {
      setPublishBatch(previous => previous === undefined ? undefined : {
        ...previous,
        rows: previous.rows.map(row => row.platform === platform ? { ...row, ...patch } : row),
      })
    }
    setPublishBatch({ running: true, cancelRequested: false, rows })
    if (rows.every(row => row.status === 'skipped')) {
      setNotice({ text: t('deskBatchAllSkipped'), tone: 'error' })
      return
    }
    void run(async () => {
      publishBatchCancelRef.current = false
      for (const [index, plan] of plans.entries()) {
        if (publishBatchCancelRef.current) break
        if (rows[index]?.status === 'skipped') continue
        updateRow(plan.platform, { status: 'running' })
        let record = createPublishRecord(plan)
        const preset = PUBLISH_PLATFORMS.find(item => item.id === plan.platform)
        const autoAllowed = preset?.assistPolicy === 'confirm-to-publish'
        record = autoAllowed && publishSpec.assistMode === 'auto-publish' && publishAssistConfirmed
          ? {
            ...record,
            browserAssist: { mode: 'auto-publish', authorizedAt: new Date().toISOString(), status: 'not-started' },
          }
          : { ...record, browserAssist: { mode: 'prefill-only', status: 'not-started' } }
        try {
          record = await commitPublishRecord(record)
        } catch {
          setNotice({ text: t('deskRecordSaveFailed'), tone: 'error' })
        }
        setPublishActiveRecord(record)
        const outcome = await performPublishStep({ record, step: 'render', format: plan.spec })
        let finalRecord = outcome.record
        if (outcome.waitingRenderId !== undefined) {
          const renderId = outcome.waitingRenderId
          publishBatchRenderRef.current = renderId
          // 串行队列：等本平台渲染终态再开下一平台，取消后不再提交剩余任务
          const job = await waitForRenderEnd(renderId)
          publishBatchRenderRef.current = undefined
          if (publishBatchCancelRef.current) {
            updateRow(plan.platform, { status: 'failed', reason: t('deskBatchCancelled') })
            break
          }
          finalRecord = await settlePublishRender({ record: finalRecord, renderId }, job)
          if (job.status === 'succeeded') finalRecord = await continuePublishSteps(finalRecord, { quiet: true })
        }
        await commitPublishRecord(finalRecord).catch(() => undefined)
        setPublishActiveRecord(finalRecord)
        const failed = finalRecord.steps.some(step => step.status === 'failed')
        const error = finalRecord.steps.find(step => step.status === 'failed')?.error
        updateRow(plan.platform, { status: failed ? 'failed' : 'succeeded', ...error === undefined ? {} : { reason: error } })
      }
      setPublishBatch(previous => previous === undefined ? undefined : { ...previous, running: false })
      setNotice({
        text: publishBatchCancelRef.current ? t('deskBatchCancelled') : t('deskBatchDone'),
        tone: 'info',
      })
    })
  }

  /** 取消批次：中断当前渲染，后续平台不再开新任务（已提交的上传会跑完）。 */
  const cancelPublishBatch = (): void => {
    publishBatchCancelRef.current = true
    setPublishBatch(previous => previous === undefined ? undefined : { ...previous, cancelRequested: true })
    const renderId = publishBatchRenderRef.current ?? publishPending?.renderId
    if (renderId !== undefined) {
      void run(async () => {
        await apiRef.current.cancelRender(renderId)
        publishBatchRenderRef.current = undefined
        setPublishPending(undefined)
        setNotice({ text: t('deskCancelDone'), tone: 'info' })
      })
    }
  }

  /**
   * `P2-5.2` 多作品批量就绪包：项目内每条时间轴各自生成一条本地+就绪包记录。
   *
   * 串行队列、可取消剩余；空时间轴与未选平台逐条点名跳过，失败不连坐其它条。
   * 只做本地渲染 + 就绪包整理，不碰云端/审片出口（避免批量产生远端副作用）。
   */
  const runPublishWorksBatch = (): void => {
    const current = timeline
    if (current === undefined || publishWorksBatch?.running === true) return
    setPublishWorksBatch({ running: true, cancelRequested: false, rows: [] })
    void run(async () => {
      publishWorksCancelRef.current = false
      try {
        // 落库有 800ms 去抖：批量前先把当前编辑中的时间轴刷给宿主，别拿旧快照判断"空时间轴"
        if (timelineState === 'dirty') {
          await apiRef.current.saveTimeline({
            id: current.id, projectId: current.projectId, name: current.name,
            tracks: current.tracks, frameRate: current.frameRate, burnSubtitles: current.burnSubtitles,
            exportFormat: current.exportFormat, normalizeLoudness: current.normalizeLoudness,
          }).catch(() => undefined)
        }
        const all = await apiRef.current.listTimelines(current.projectId)
        const rows = all.map(row => {
          const hasVideo = row.tracks.some(track => track.kind === 'video' && track.clips.length > 0)
          const draft = readPublishDraft(row.id)
          const reason = !hasVideo
            ? t('deskWorksEmpty')
            : draft.platform === '' || !PUBLISH_PLATFORMS.some(item => item.id === draft.platform)
              ? t('deskWorksNoPlatform')
              : undefined
          return {
            timelineId: row.id, timelineName: row.name,
            status: reason === undefined ? 'pending' as const : 'skipped' as const,
            ...reason === undefined ? {} : { reason },
          }
        })
        setPublishWorksBatch({ running: true, cancelRequested: false, rows })
        if (rows.length === 0 || rows.every(row => row.status === 'skipped')) {
          setNotice({ text: t('deskWorksNone'), tone: 'error' })
          return
        }
        const updateRow = (timelineId: string, patch: {
          readonly recordId?: string
          readonly status?: 'running' | 'succeeded' | 'failed'
          readonly reason?: string
        }): void => {
          setPublishWorksBatch(previous => previous === undefined ? undefined : {
            ...previous,
            rows: previous.rows.map(row => row.timelineId === timelineId ? { ...row, ...patch } : row),
          })
        }
        for (const row of rows) {
          if (publishWorksCancelRef.current) break
          if (row.status === 'skipped') continue
          const source = all.find(entry => entry.id === row.timelineId)
          if (source === undefined) continue
          updateRow(row.timelineId, { status: 'running' })
          const draft = readPublishDraft(source.id)
          const plan = buildPublishPlan({
            recordId: newWorkbenchId('pub'), timeline: source, draft,
            durationMs: timelineDurationMs(source.tracks),
            estimatedBytes: preflight?.estimate.estimatedBytes,
          })
          const baseRecord = createPublishRecord(plan)
          let record: PublishRecord = {
            ...baseRecord,
            exits: ['local', 'ready-package'],
            steps: baseRecord.steps.map(step =>
              step.key === 'package' ? { ...step, status: 'pending' } : step),
            browserAssist: { mode: 'prefill-only', status: 'not-started' },
          }
          try {
            record = await commitPublishRecord(record)
          } catch {
            setNotice({ text: t('deskRecordSaveFailed'), tone: 'error' })
          }
          updateRow(row.timelineId, { recordId: record.id })
          const outcome = await performPublishStep({ record, step: 'render', format: plan.spec })
          let finalRecord = outcome.record
          if (outcome.waitingRenderId !== undefined) {
            const renderId = outcome.waitingRenderId
            publishWorksRenderRef.current = renderId
            const job = await waitForRenderEnd(renderId)
            publishWorksRenderRef.current = undefined
            if (publishWorksCancelRef.current) {
              updateRow(row.timelineId, { status: 'failed', reason: t('deskBatchCancelled') })
              break
            }
            finalRecord = await settlePublishRender({ record: finalRecord, renderId }, job)
            if (job.status === 'succeeded') finalRecord = await continuePublishSteps(finalRecord, { quiet: true })
          }
          await commitPublishRecord(finalRecord).catch(() => undefined)
          const error = finalRecord.steps.find(step => step.status === 'failed')?.error
          updateRow(row.timelineId, {
            status: error === undefined ? 'succeeded' : 'failed',
            ...error === undefined ? {} : { reason: error },
          })
        }
        setNotice({
          text: publishWorksCancelRef.current ? t('deskBatchCancelled') : t('deskWorksDone'),
          tone: 'info',
        })
      } catch (error) {
        setNotice({ text: `${t('deskWorksFailed')}：${error instanceof Error ? error.message : String(error)}`, tone: 'error' })
      } finally {
        setPublishWorksBatch(previous => previous === undefined ? undefined : { ...previous, running: false })
      }
    })
  }

  /** 取消多作品批次：中断当前渲染并跳过剩余时间轴。 */
  const cancelPublishWorksBatch = (): void => {
    publishWorksCancelRef.current = true
    setPublishWorksBatch(previous => previous === undefined ? undefined : { ...previous, cancelRequested: true })
    const renderId = publishWorksRenderRef.current
    if (renderId !== undefined) {
      void run(async () => {
        await apiRef.current.cancelRender(renderId)
        publishWorksRenderRef.current = undefined
        setNotice({ text: t('deskCancelDone'), tone: 'info' })
      })
    }
  }

  /** 更新一条目标平台的覆盖字段：`useMaster=true` 即回退母版。 */
  const updatePublishTarget = (platform: string, patch: Partial<PublishTargetOverride> | undefined): void => {
    const targets = normalizeBatchTargets(publishSpec.targets, publishSpec.platform)
    const nextTargets = patch === undefined ? targets.filter(id => id !== platform) : targets.includes(platform) ? targets : [...targets, platform]
    const overrides = { ...publishSpec.overrides }
    if (patch === undefined) delete overrides[platform]
    else overrides[platform] = { useMaster: false, ...publishSpec.overrides?.[platform], ...patch }
    updatePublishSpec({ targets: nextTargets.length === 0 ? [publishSpec.platform] : nextTargets, overrides })
  }

  /** 统一步骤列表：执行中与发布记录共用，展示归因/耗时并支持单步重跑。 */
  const renderPublishStepList = (record: PublishRecord, interactive: boolean): ReactNode => (
    <ul className="iv-desk-steps" data-publish-steps="true" data-publish-record-steps={record.id}>
      {record.steps.map(step => {
        const rerunnable = interactive && isStepRerunnable(record, step.key)
        const needsConfirm = rerunnable && stepRequiresOverwriteNotice(record, step.key)
        const confirming = publishRerunTarget?.recordId === record.id && publishRerunTarget.step === step.key
        const reasonKey = step.failureReason === undefined
          ? 'deskFailureUnknown'
          : `deskFailure${step.failureReason[0]!.toUpperCase()}${step.failureReason.slice(1)}` as WorkbenchLocaleKey
        return (
          <li key={step.key} data-publish-step={step.key} data-publish-step-status={step.status}
            data-publish-failure={step.failureReason}>
            <b>{t(`deskStep${step.status[0]!.toUpperCase()}${step.status.slice(1)}` as WorkbenchLocaleKey)}</b>
            <span>{t(`deskStepName${step.key[0]!.toUpperCase()}${step.key.slice(1)}` as WorkbenchLocaleKey)}</span>
            {step.status === 'running'
              ? <i className="iv-hint">{t('deskStepRunningElapsed').replace('{n}', String(publishStepClock))}</i>
              : step.elapsedMs === undefined ? null
                : <i className="iv-hint">{t('deskStepElapsed').replace('{n}', String(Math.round(step.elapsedMs / 1000)))}</i>}
            {step.error === undefined ? null
              : <i className="iv-hint" data-publish-step-error="true">{t(reasonKey)}：{step.error}</i>}
            {!rerunnable ? null : confirming ? (
              <button type="button" className="iv-btn iv-btn--sm" data-publish-rerun-confirm={step.key}
                onClick={() => { setPublishRerunTarget(undefined); rerunPublishStep(record, step.key) }}>
                {t('deskRerunOverwrite')}
              </button>
            ) : (
              <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-rerun={step.key}
                onClick={() => {
                  if (needsConfirm) setPublishRerunTarget({ recordId: record.id, step: step.key })
                  else rerunPublishStep(record, step.key)
                }}>
                {t('deskRerun')}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )

  /** `P2-5.3`：写一条本地发布前确认单（含审片未解决评论快照，不阻断）。 */
  const savePublishApproval = (): void => {
    const record = publishActiveRecord
    if (record === undefined) return
    const pending = reviewNotes.length === 0 || timeline === undefined
      ? undefined
      : reviewNoteStats(buildReviewRows(reviewNotes, planReviewTargets(timeline))).pending
    const updated = applyPublishApproval(record, {
      ...publishApprovalReviewer.trim() === '' ? {} : { reviewer: publishApprovalReviewer.trim() },
      confirmedAt: new Date().toISOString(),
      ...pending === undefined ? {} : { pendingReviewNotes: pending },
      ...publishApprovalNote.trim() === '' ? {} : { note: publishApprovalNote.trim() },
    })
    void run(async () => {
      await commitPublishRecord(updated)
      setNotice({ text: t('deskApprovalSaved'), tone: 'info' })
    })
  }

  /** `P2-5.3`：保存平台作品链接、账号别名与手动数据（不爬取、不存凭据）。 */
  const savePublishPost = (record: PublishRecord): void => {
    const form = publishPostForms[record.id]
    if (form === undefined) return
    const existing = record.platformPosts?.[record.platform]
    const numberOrUndefined = (value: string): number | undefined => {
      const trimmed = value.trim()
      if (trimmed === '') return undefined
      const parsed = Number(trimmed)
      return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : undefined
    }
    const views = numberOrUndefined(form.views)
    const likes = numberOrUndefined(form.likes)
    const comments = numberOrUndefined(form.comments)
    const postUrl = form.postUrl.trim()
    const updated = applyPublishPost(record, record.platform, {
      ...postUrl === '' ? {} : { postUrl },
      ...form.accountAlias.trim() === '' ? {} : { accountAlias: form.accountAlias.trim() },
      ...form.note.trim() === '' ? {} : { note: form.note.trim() },
      ...existing?.postedAt === undefined && postUrl !== '' ? { postedAt: new Date().toISOString() } : {},
      ...views === undefined && likes === undefined && comments === undefined ? {}
        : {
          metrics: {
            ...views === undefined ? {} : { views },
            ...likes === undefined ? {} : { likes },
            ...comments === undefined ? {} : { comments },
            recordedAt: new Date().toISOString(), source: 'manual' as const,
          },
        },
    })
    void run(async () => {
      await commitPublishRecord(updated)
      setNotice({ text: t('deskPostSaved'), tone: 'info' })
    })
  }

  /** `P2-5.3`：导出当前筛选下的台账（CSV 带 BOM 便于 Excel 打开 / JSON），不落盘。 */
  const downloadPublishRecords = (format: 'csv' | 'json'): void => {
    const content = format === 'json'
      ? exportPublishRecords(publishRecords, 'json')
      : `\ufeff${exportPublishRecords(publishRecords, 'csv')}`
    const url = typeof URL.createObjectURL === 'function'
      ? URL.createObjectURL(new Blob([content], { type: format === 'json' ? 'application/json;charset=utf-8' : 'text/csv;charset=utf-8' }))
      : undefined
    if (url === undefined) { copyDeskText(content); return }
    const link = document.createElement('a')
    link.href = url
    link.download = `publish-records-${new Date().toISOString().slice(0, 10)}.${format}`
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  /** 前端写剪贴板（Node 侧只负责唤起创作页，不碰剪贴板）；失败时把 URL 原样贴出，不假装成功。 */
  const copyDeskText = (text: string, fallbackUrl?: string): void => {
    const fail = (): void => {
      setNotice({
        text: fallbackUrl === undefined ? t('deskCopyFailed') : `${t('deskCopyFailed')}：${fallbackUrl}`,
        tone: 'error',
      })
    }
    const write = navigator.clipboard?.writeText(text)
    if (write === undefined) { fail(); return }
    void write
      .then(() => { setNotice({ text: t('deskCopyDone'), tone: 'info' }) })
      .catch(fail)
  }

  /** 打开平台创作页并复制文案；平台无入口或唤起失败时如实提示并仍复制文案。 */
  const openPublishStudioFor = (platform: string, copy: { readonly title: string, readonly description: string, readonly tags: readonly string[] }): void => {
    copyDeskText(publishCopyText(copy))
    void run(async () => {
      const result = await apiRef.current.openPublishStudio(platform)
      if (!result.ok) {
        setNotice({ text: t('deskOpenStudioFailed').replace('{reason}', result.reason ?? ''), tone: 'error' })
      }
    })
  }

  /** 统一轮询回写终态后接上后续出口步骤；不自己起第二个定时器。 */
  useEffect(() => {
    const pending = publishPending
    if (pending === undefined || renderJob === undefined || renderJob.id !== pending.renderId || renderJob.status === 'running') return
    setPublishPending(undefined)
    void finishPublishRender(pending, renderJob)
  }, [renderJob, publishPending, t])

  /** 其它入口把提示词存进全局提示词库，存完让提示词库面板立刻多一行。 */
  const addPromptToLibrary = (text: string): void => {
    const trimmed = text.trim()
    if (trimmed === '' || activeId === undefined) {
      setNotice({ text: t('promptLibrarySaveFailed'), tone: 'error' })
      return
    }
    void run(async () => {
      await apiRef.current.savePrompt({
        name: trimmed.split('\n')[0]?.trim().slice(0, 24) || t('promptLibraryUntitled'),
        text: trimmed,
        category: 'general',
        projectId: activeId,
        source: 'manual',
      })
      setPromptLibraryRevision(current => current + 1)
      setNotice({ text: t('promptLibraryAdded'), tone: 'info' })
    })
  }

  /**
   * 演示数据附带的 UI 草稿：剧本页四个分区与快速创作页的表单。
   *
   * 必须先切到演示项目 + 演示集再写：剧本是本剧（项目）一份，
   * 不先 `switchPipelineProject` 的话草稿会落到「未选项目」档，重启后演示剧本就没了；
   * 角色卡等按集字段也要先 `switchPipelineEpisode`，否则落在空集档上。
   */
  const fillDemoDrafts = useCallback((ids: DemoRecordIds): void => {
    setActiveId(ids.projectId)
    setActiveEpisodeId(ids.episodeId)
    switchPipelineProject(apiRef.current, ids.projectId)
    switchPipelineEpisode(apiRef.current, ids.episodeId)
    setWorkbenchField(apiRef.current, 'pipelineScript', DEMO_SCRIPT)
    setWorkbenchField(apiRef.current, 'roleCards', buildDemoRoleCards())
    setWorkbenchField(apiRef.current, 'voiceCards', buildDemoVoiceCards())
    setWorkbenchField(apiRef.current, 'motionCards', buildDemoMotionCards())
    setWorkbenchField(apiRef.current, 'generateImagePrompt', DEMO_QUICK_PROMPT)
  }, [setActiveEpisodeId])

  /** 已经自动建过默认剧集了吗（一次会话只试一次，失败也不反复建）。 */
  const autoSeriesTried = useRef(false)
  const loadProjects = useCallback(async () => {
    const list = await apiRef.current.listProjects()
    // 用户要求（A1）：没有剧集时给一部默认剧集，名字固定「三视剧集」——空表单对新人不友好
    if (list.length === 0 && autoCreateSeries !== false && !autoSeriesTried.current) {
      autoSeriesTried.current = true
      try {
        const created = await apiRef.current.createProject(t('defaultSeriesName'))
        const next = await apiRef.current.listProjects()
        setProjects(next.length === 0 ? [created] : next)
        setActiveId(created.id)
        return
      } catch {
        // 建不出来就照旧走空列表（示例剧集按钮还在），不打断启动
      }
    }
    setProjects(list)
    setActiveId(previous => (previous !== undefined && list.some(item => item.id === previous) ? previous : list[0]?.id))
  }, [t, autoCreateSeries])

  const loadOutputs = useCallback(async () => {
    setOutputs(await apiRef.current.listOutputs())
  }, [])

  /** 刷新当前项目的发布记录账本（失败不打断编辑，界面只显示已有记录）。 */
  const loadPublishRecords = useCallback(async (projectId: string | undefined): Promise<void> => {
    try {
      setPublishRecords(await apiRef.current.listPublishRecords(projectId === undefined ? {} : { projectId }))
    } catch {
      // 账本读不出来不阻塞时间轴
    }
  }, [])
  useEffect(() => {
    if (mode === 'timeline' || mode === 'publish') void loadPublishRecords(activeProject?.id)
  }, [mode, activeProject?.id, loadPublishRecords])

  /** 切时间轴时拉取候选封面帧（4 张；探不到就灰显，只留时间码输入）。 */
  useEffect(() => {
    const id = timeline?.id
    if ((mode !== 'timeline' && mode !== 'publish') || id === undefined) return
    let cancelled = false
    setPublishCoverFrames([])
    setPublishCoverNote(undefined)
    void apiRef.current.coverCandidates(id)
      .then(result => {
        if (cancelled) return
        setPublishCoverFrames(result.frames)
        setPublishCoverNote(result.reason ?? (result.approximate === true ? t('deskCoverApproximate') : undefined))
      })
      .catch(() => { if (!cancelled) setPublishCoverNote(t('deskCoverUnavailable')) })
    return () => { cancelled = true }
  }, [mode, timeline?.id, t])

  /**
   * 改一镜并落库，同时刷新本地集快照。
   *
   * 重拍登记（`P0-4`）与宫格换 take / 重生成（`P1-2`）走同一条路：只替换目标镜头，
   * 同组分镜的其他镜头原样带回去——宿主 `saveStoryboard` 是整组覆盖，漏带就等于删镜头。
   * `update` 返回原对象表示无需改动，不发 RPC。
   */
  async function persistShotChange(
    owner: StoryboardRecord,
    shotId: string,
    update: (shot: ShotRecord) => ShotRecord,
  ): Promise<void> {
    const shot = owner.shots.find(candidate => candidate.id === shotId)
    if (shot === undefined) return
    const next = update(shot)
    if (next === shot) return
    await apiRef.current.saveStoryboard({
      id: owner.id, episodeId: owner.episodeId, segmentId: owner.segmentId,
      ...owner.skillId === undefined ? {} : { skillId: owner.skillId },
      shots: owner.shots.map(candidate => (candidate.id === shotId ? next : candidate)),
    })
    const updated = await apiRef.current.getEpisode(owner.episodeId)
    setEpisodes(current => current.map(episode => (episode.id === updated.id ? updated : episode)))
  }

  const seenShotTakesRef = useRef<Set<string>>(new Set())
  /**
   * `P0-4`：异步视频成功后，把带 `shotId` 的任务登记为该镜的新 take，并按 shotId 回链
   * 替换时间轴片段。幂等两层：taskId 派生的 take id（领域层去重）+ 本地 seen 集合（少发 RPC）。
   * 失败只留到下一轮重试，不弹错打断创作；配音（audio）不占画面轨，跳过。
   */
  const syncShotTakes = useCallback(async (resolved: readonly TaskRecord[]): Promise<void> => {
    for (const task of resolved) {
      if (task.status !== 'succeeded' || task.kind === 'audio'
        || task.shotId === undefined || task.shotId === ''
        || task.outputPath === undefined || task.episodeId === undefined
        || seenShotTakesRef.current.has(task.id)) continue
      try {
        const storyboards = await apiRef.current.listStoryboards(task.episodeId)
        const owner = storyboards.find(storyboard => storyboard.shots.some(shot => shot.id === task.shotId))
        // 闭包里拿不到上面那轮 `kind !== 'audio'` 的收窄，先落成字面量类型
        const kind: 'image' | 'video' = task.kind === 'image' ? 'image' : 'video'
        const outputPath = task.outputPath
        if (owner !== undefined) {
          await persistShotChange(owner, task.shotId, shot => addShotTake(shot, createShotTake({
            kind, assetPath: outputPath, createdAt: task.updatedAt,
            prompt: task.prompt, model: task.model, taskId: task.id,
          })))
        }
        const current = timelineRef.current
        if (current !== undefined) {
          const tracks = replaceShotTimelineAsset(current.tracks, task.shotId, task.outputPath)
          if (tracks !== current.tracks) {
            const stored = await apiRef.current.saveTimeline({
              id: current.id, projectId: current.projectId, name: current.name, tracks,
              frameRate: current.frameRate, burnSubtitles: current.burnSubtitles,
              exportFormat: current.exportFormat, normalizeLoudness: current.normalizeLoudness,
            })
            setTimeline(stored)
            setTimelineState('saved')
          }
        }
        seenShotTakesRef.current.add(task.id)
      } catch {
        // 宿主暂时不可用时等下一跳；不写 seen，下一轮继续尝试
      }
    }
  }, [])

  const loadTasks = useCallback(async () => {
    const resolved = await apiRef.current.listTasks()
    setTasks(resolved)
    void syncShotTakes(resolved)
  }, [syncShotTakes])

  /**
   * 读后台任务账本（宿主持久化）。列表接口缺省（老宿主 / 测试替身）时静默跳过，
   * 不影响任务面板原有的媒体任务显示。
   */
  const loadBackgroundJobs = useCallback(async () => {
    const list = apiRef.current.listBackgroundJobs
    if (typeof list !== 'function') return
    try {
      setBackgroundJobs(await list({ limit: 200 }))
    } catch {
      // 轮询下一跳会重试；不把一次读取失败弹成用户错误
    }
  }, [])

  const loadResources = useCallback(async (projectId: string) => {
    setResources(await apiRef.current.listResources(projectId))
  }, [])

  /**
   * 拉取一个剧集的集列表，并把当前集落到「上次打开的那一集」。
   * 记住上次打开的集只是便利功能：无痕模式下 localStorage 抛错时退回第一集。
   */
  const loadEpisodes = useCallback(async (projectId: string) => {
    const list = await apiRef.current.listEpisodes(projectId)
    setEpisodes(list)
    setActiveEpisodeId(previous => {
      if (previous !== undefined && list.some(episode => episode.id === previous)) return previous
      if (list.length === 0) return undefined
      let remembered: string | undefined
      try {
        remembered = localStorage.getItem(`image-video:episode:${projectId}`) ?? undefined
      } catch {
        // 无痕模式 / 存储被禁用时忽略：记住上次打开只是便利功能
        remembered = undefined
      }
      return list.find(episode => episode.id === remembered)?.id ?? list[0]!.id
    })
  }, [])

  /** 记住当前剧集最近打开的一集，切回来时直接续上。 */
  useEffect(() => {
    if (activeId === undefined || activeEpisodeId === undefined) return
    try {
      localStorage.setItem(`image-video:episode:${activeId}`, activeEpisodeId)
    } catch {
      // 存储不可用时忽略：只影响"记住上次打开"
    }
  }, [activeId, activeEpisodeId])

  /** 用宿主最新记录替换列表里的那一集（引用增删移后刷新）。 */
  const refreshEpisode = async (episodeId: string): Promise<void> => {
    const updated = await apiRef.current.getEpisode(episodeId)
    setEpisodes(current => current.map(episode => (episode.id === episodeId ? updated : episode)))
  }

  /** 跑一次集级写操作，成功后刷新该集。 */
  const runEpisodeAction = (episodeId: string, action: () => Promise<unknown>): void => {
    void run(async () => {
      await action()
      await refreshEpisode(episodeId)
    })
  }

  /**
   * 分类只有一份口径（2026-12-02）：资源本体的 `folder` 就是分类值，所有集引用
   * （资源引用 / 老素材引用）跟着走。同一个文件路径命中的资源与引用一并同步，
   * 所以「本集改了、本剧跟着变」和「本剧改了、所有集跟着变」是同一条路径。
   */
  const applyCategoryEverywhere = async (
    category: EpisodeRefCategory,
    source: { readonly source: 'resource' | 'asset'; readonly id: string },
  ): Promise<void> => {
    if (activeId === undefined) return
    const sourcePaths = new Set<string>()
    const resourceIds = new Set<string>()
    if (source.source === 'resource') {
      const resource = resources.find(candidate => candidate.id === source.id)
      if (resource !== undefined) {
        resourceIds.add(resource.id)
        for (const path of resourceRefs(resource)) sourcePaths.add(path)
      }
    } else {
      const asset = assets.find(candidate => candidate.id === source.id)
      if (asset !== undefined) sourcePaths.add(asset.path)
    }
    for (const resource of resources) {
      if (resourceIds.has(resource.id) || resourceRefs(resource).some(path => sourcePaths.has(path))) {
        resourceIds.add(resource.id)
      }
    }
    const allPaths = new Set(sourcePaths)
    for (const id of resourceIds) {
      const resource = resources.find(candidate => candidate.id === id)
      if (resource === undefined) continue
      for (const path of resourceRefs(resource)) allPaths.add(path)
    }
    for (const id of resourceIds) {
      await apiRef.current.updateResource({ id, folder: categoryFolder(category) })
    }
    for (const episode of episodes) {
      for (const ref of episode.resourceRefs) {
        if (!resourceIds.has(ref.resourceId)) continue
        await apiRef.current.episodeResources(episode.id, 'move', { resourceId: ref.resourceId, category })
      }
      for (const ref of episode.assetRefs) {
        const asset = assets.find(candidate => candidate.id === ref.assetId)
        const matched = (source.source === 'asset' && ref.assetId === source.id)
          || (asset !== undefined && allPaths.has(asset.path))
        if (!matched) continue
        await apiRef.current.episodeAssets(episode.id, 'move', { assetId: ref.assetId, category })
      }
    }
    await loadResources(activeId)
    await loadEpisodes(activeId)
  }

  const addEpisodeResource = (resourceId: string): void => {
    if (activeEpisode === undefined) return
    const resource = resources.find(candidate => candidate.id === resourceId)
    const category = resource === undefined ? 'ungrouped' as const : resourceCategory(resource)
    runEpisodeAction(activeEpisode.id, () =>
      apiRef.current.episodeResources(activeEpisode.id, 'add', { resourceId, category }))
  }

  /**
   * 从素材加入本集：同时在本剧登记资源本体，再把本集引用改成资源引用。
   * 只写 `assetRefs` 会让「剧集资源」里空一片，这正是用户遇到的现象。
   */
  const addEpisodeAsset = (assetId: string): void => {
    const episode = activeEpisode
    if (episode === undefined || activeId === undefined) return
    const asset = assets.find(candidate => candidate.id === assetId)
    if (asset === undefined) return
    void run(async () => {
      const existing = resources.find(candidate => resourceRefs(candidate).includes(asset.path))
      let resolvedResourceId: string
      let category: EpisodeRefCategory
      if (existing === undefined) {
        const created = await apiRef.current.createResource({
          projectId: activeId,
          kind: assetResourceKind(asset.kind),
          name: baseName(asset.path),
          assetPath: asset.path,
        })
        resolvedResourceId = created.id
        category = 'ungrouped'
      } else {
        resolvedResourceId = existing.id
        category = resourceCategory(existing)
      }
      if (!episode.resourceRefs.some(ref => ref.resourceId === resolvedResourceId)) {
        await apiRef.current.episodeResources(episode.id, 'add', { resourceId: resolvedResourceId, category })
      }
      // 老数据里可能同时有素材引用，转正后删掉，避免同一文件出现两行
      if (episode.assetRefs.some(ref => ref.assetId === assetId)) {
        await apiRef.current.episodeAssets(episode.id, 'remove', { assetId })
      }
      await loadResources(activeId)
      await refreshEpisode(episode.id)
    })
  }

  /**
   * 一键导入本集工作流（2026-12-02）：调 `workflows/sync-episode` 把分镜映射成当集图，
   * 返回的图 id 固定为 `wfl-ep-<集id>`，正好是取图 effect 找的那张，因此导入后画布立刻
   * 显示新图、切走再切回还是这张。整图覆盖，所以复用模板那套「替换前确认」口径；
   * 同步失败如实报错，不假装导入成功。
   */
  const importEpisodeWorkflow = (): void => {
    if (activeEpisode === undefined) return
    const episodeId = activeEpisode.id
    const apply = (): void => {
      setWorkflowImportBusy(true)
      void run(async () => {
        try {
          const next = await apiRef.current.syncEpisodeWorkflow(episodeId)
          setWorkflow(next)
          setWorkflowState('saved')
          setNotice({ text: t('workflowImportEpisodeDone').replace('{name}', next.name), tone: 'info' })
        } catch (error) {
          setNotice({ text: `${t('workflowImportEpisodeFailed')}：${error instanceof Error ? error.message : String(error)}`, tone: 'error' })
        } finally {
          setWorkflowImportBusy(false)
        }
      })
    }
    if ((workflow?.nodes.length ?? 0) > 0) {
      setPendingTemplate({ label: t('workflowImportReplace'), run: apply })
    } else {
      apply()
    }
  }

  const removeEpisodeResource = (resourceId: string): void => {
    if (activeEpisode === undefined) return
    runEpisodeAction(activeEpisode.id, () => apiRef.current.episodeResources(activeEpisode.id, 'remove', { resourceId }))
  }

  const removeEpisodeAsset = (assetId: string): void => {
    if (activeEpisode === undefined) return
    runEpisodeAction(activeEpisode.id, () => apiRef.current.episodeAssets(activeEpisode.id, 'remove', { assetId }))
  }

  /** 改变一条集内引用的分类（资源分类或素材分类），同步写回本剧与所有引用它的集。 */
  const setEpisodeRefCategory = (
    source: 'resource' | 'asset', id: string, category: EpisodeRefCategory,
  ): void => {
    void run(async () => {
      await applyCategoryEverywhere(category, { source, id })
      setNotice({ text: t('episodeCategorySynced'), tone: 'info' })
    })
  }

  /** 在「剧集资源」列表里改分类，反向同步每一集的同款下拉。 */
  const setSeriesResourceCategory = (
    source: 'resource' | 'asset', id: string, category: EpisodeRefCategory,
  ): void => {
    void run(async () => {
      await applyCategoryEverywhere(category, { source, id })
      setNotice({ text: t('episodeCategorySynced'), tone: 'info' })
    })
  }

  const createEpisode = (): void => {
    if (activeId === undefined) return
    void run(async () => {
      const created = await apiRef.current.createEpisode(activeId)
      await loadEpisodes(activeId)
      setActiveEpisodeId(created.id)
    })
  }

  const saveEpisodeRename = (): void => {
    if (activeEpisode === undefined) return
    const title = episodeRenameValue.trim()
    if (title === '') return
    const no = episodeNoValue.trim() === '' ? undefined : Number(episodeNoValue)
    if (no !== undefined && (!Number.isInteger(no) || no < 0)) return
    void run(async () => {
      await apiRef.current.updateEpisode(activeEpisode.id, { title, ...no === undefined ? {} : { no } })
      setEpisodeRenaming(false)
      if (activeId !== undefined) await loadEpisodes(activeId)
    })
  }

  /** 删除当前集：第一次点只是确认；宿主要求 `force` 时再点强制删除。 */
  const removeActiveEpisode = (force: boolean): void => {
    if (activeEpisode === undefined || activeId === undefined) return
    void run(async () => {
      try {
        const removedWorkflowId = episodeWorkflowId(activeEpisode.id)
        await apiRef.current.removeEpisode(activeEpisode.id, force)
        // 宿主已级联删掉本集的固定工作流；画布若还停在这张图上，切集 effect 会把它
        // 当「未保存改动」写回去，刚清的孤儿立刻复活。先把本地引用摘掉。
        if (workflowRef.current?.id === removedWorkflowId) setWorkflow(undefined)
        setConfirming(undefined)
        setForceTarget(undefined)
        setRemoveConfirm(undefined)
      } catch (error) {
        if (!force) setForceTarget(activeEpisode.id)
        throw error
      }
      await loadEpisodes(activeId)
    })
  }

  /**
   * P2：合并去重——每组保留用户选中的那一个，删除同名其余项。
   * 口径如实：后端没有「把 A 的集搬到 B」的原子合并，所以这里做「保留一个、删除其余」，
   * 弹层已明确告知后果并让用户先看各剧集再选保留项；不偷偷搬数据、不假装已合并内容。
   */
  const mergeDuplicateSeries = (): void => {
    if (dupeGroups.length === 0) return
    const keepIds = new Set(dupeGroups.map(group => dupeKeep[group.name] ?? group.projects[0]!.id))
    const losers = dupeGroups.flatMap(group => group.projects.filter(project => !keepIds.has(project.id)))
    void run(async () => {
      try {
        for (const project of losers) await apiRef.current.removeProject(project.id)
        setDupeOpen(false)
        setDupeKeep({})
        await loadProjects()
        setNotice({ text: t('dupeSeriesMergeDone').replace('{n}', String(losers.length)).replace('{name}', dupeGroups[0]!.name), tone: 'info' })
      } catch (error) {
        setNotice({ text: error instanceof Error ? error.message : String(error), tone: 'error' })
      }
    })
  }

  // ============ B-7 素材批量操作 ============
  /** 多选当前仍存在的素材（已删掉的自动退出选择，计数不会虚高）。 */
  const selectedAssets = assets.filter(asset => selectedAssetIds.includes(asset.id))

  /** 切换某个素材的选中态。 */
  const toggleAssetSelection = (id: string): void => {
    setSelectedAssetIds(current => (current.includes(id) ? current.filter(item => item !== id) : [...current, id]))
    setBulkForceIds(undefined)
  }

  /** 批量删除：一次 `assets/remove-many`；被引用的进 skipped 并给"仍要删除"。 */
  const bulkRemoveAssets = (force: boolean): void => {
    const ids = force ? bulkForceIds ?? [] : selectedAssetIds
    if (ids.length === 0) return
    void run(async () => {
      const result = await apiRef.current.removeAssets({ ids, ...(force ? { force: true } : {}) })
      const skippedIds = new Set(result.skipped.map(entry => entry.id))
      // 没删掉的留在选区里，用户能一眼看到还剩谁
      setSelectedAssetIds(current => current.filter(id => skippedIds.has(id)))
      if (activeProject !== undefined) setAssets(await apiRef.current.listAssets(activeProject.id))
      if (result.skipped.length === 0) {
        setBulkForceIds(undefined)
        setNotice({ text: t('bulkRemoveDone').replace('{n}', String(result.removed)), tone: 'info' })
        return
      }
      if (!force) setBulkForceIds([...skippedIds])
      setNotice({
        text: `${t('bulkRemoveDone').replace('{n}', String(result.removed))} · ${t('bulkRemoveSkipped').replace('{n}', String(result.skipped.length))}`,
        tone: 'error',
      })
    })
  }

  /** 批量引用：把选中的图片按列表顺序加进当前生成模式的参考图（封顶 8 张）。 */
  const bulkReferenceAssets = (): void => {
    const target = createTab === 'video' ? generateVideoReferenceImages : generateImages
    const commit = createTab === 'video' ? setGenerateVideoReferenceImages : setGenerateImages
    const paths = selectedAssets
      .filter(asset => asset.kind === 'image')
      .map(asset => asset.path)
      .filter(path => !target.includes(path))
    if (paths.length === 0) {
      setNotice({ text: t('bulkReferenceNone'), tone: 'error' })
      return
    }
    const room = Math.max(0, MAX_REFERENCE_IMAGES - target.length)
    const accepted = paths.slice(0, room)
    if (accepted.length === 0) {
      setNotice({ text: t('generateRefsFull'), tone: 'error' })
      return
    }
    commit([...target, ...accepted])
    setNotice({
      text: `${t('bulkReferenceDone').replace('{n}', String(accepted.length))}${accepted.length < paths.length ? ` · ${t('generateRefsFull')}` : ''}`,
      tone: 'info',
    })
  }

  useEffect(() => {
    void (async () => {
      let hostOk = false
      try {
        const facts = await apiRef.current.health()
        hostOk = true
        setHealth(healthStateFromFacts(facts))

      } catch (error) {
        setHealth({ status: 'failed', message: hostErrorMessage(error) })
      }
      await run(async () => {
        // 演示数据只在「宿主可用 + 一台剧集都没有 + 从未试过」时落库。
        // 失败不阻断正常启动；无论成败都写标记，避免半截项目被反复重试堆出来。
        if (hostOk && seedDemo !== false && !hasDemoBeenSeeded()) {
          try {
            const existing = await apiRef.current.listProjects()
            if (existing.length === 0) {
              const ids = await seedDemoDataset(apiRef.current)
              setDemoIds(ids)
              // 剧本页四个分区与快速创作页也填上示例：按集隔离的 UI 草稿，
              // 用户一改就是自己的内容，不会覆盖演示项目以外的任何数据。
              fillDemoDrafts(ids)
              setNotice({ text: t('demoLoaded'), tone: 'info' })
            }
          } catch (error) {
            setNotice({ text: `${t('demoFailed')}：${error instanceof Error ? error.message : String(error)}`, tone: 'error' })
          } finally {
            markDemoSeeded()
          }
        }
        await loadProjects()
        await loadOutputs()
        await loadTasks()
        await loadBackgroundJobs()
      })
    })()
  }, [fillDemoDrafts, hostErrorMessage, loadBackgroundJobs, loadOutputs, loadProjects, loadTasks, run, seedDemo, t])

  // B1 统一轮询：原「导出 2s / 运行 2.5s / 项目 5s」三个定时器收敛成**一个**定时器链
  // （有 running 任务 2s、否则 5s、±20% 抖动、`document.hidden` 停表、恢复可见立即补跳）。
  // 双向一致性（`T6-4`）口径不变：宿主→客户端没有通用推送通道，靠这条线把 Agent
  // （工具）那边的改动带进来；本地正在编辑的文档（画布/时间轴 dirty/saving）不在这条
  // 线上，不会被轮询数据覆盖。
  const pollingActive = runningRun || renderRunning || hasGeneratingJob
    || publishPending !== undefined || publishRunStarting
    || tasks.some(task => task.status === 'running' || task.status === 'queued')
    || backgroundJobs.some(job => job.status === 'queued' || job.status === 'running')
  const modeRef = useRef(mode)
  modeRef.current = mode
  const activeProjectRef = useRef(activeProject)
  activeProjectRef.current = activeProject
  const workflowIdRef = useRef(workflow?.id)
  workflowIdRef.current = workflow?.id
  // `B-16`：挂着未收尾的导出尝试时，即使不在时间轴模式也跟着轮询渲染状态，
  // 否则从历史面板发起的重试没人回写终态。
  const exportRecordIdRef = useRef(exportRecordId)
  exportRecordIdRef.current = exportRecordId
  useUnifiedPolling({
    active: pollingActive,
    enabled: tabVisible,
    onTick: () => {
      void (async () => {
        try {
          await loadProjects()
          await loadTasks()
          await loadBackgroundJobs()
          const project = activeProjectRef.current
          if (project !== undefined) setAssets(await apiRef.current.listAssets(project.id))
          if ((modeRef.current === 'timeline' || exportRecordIdRef.current !== undefined
            || publishPendingRenderRef.current !== undefined) && project !== undefined) {
            const jobs = await apiRef.current.listRenders(project.id)
            const pendingId = publishPendingRenderRef.current
            setRenderJob(pendingId === undefined ? jobs[0] : jobs.find(job => job.id === pendingId) ?? jobs[0])
          }
          if (modeRef.current === 'workflow' && project !== undefined) {
            setRuns(await apiRef.current.listRuns(project.id, workflowIdRef.current))
          }
          setRefreshTick(current => current + 1)
        } catch {
          // 轮询失败静默重试，不弹错
        }
      })()
    },
  })

  // 自动保存：改名输入停下约 0.9 秒后落盘（手动"保存"仍在，四态照旧）。
  // 依赖里只放"是否处于未保存"，避免每次按键都重建定时器。
  const dirtyRename = renaming && saveState === 'dirty'
  useEffect(() => {
    if (!dirtyRename || activeProject === undefined) return
    const timer = setTimeout(() => {
      void run(async () => {
        setSaveState('saving')
        try {
          await apiRef.current.renameProject(activeProject.id, renameValue.trim())
          await loadProjects()
          setSaveState('saved')
        } catch (error) {
          setSaveState('failed')
          throw error
        }
      })
    }, 900)
    return () => { clearTimeout(timer) }
    // 只认项目 id：轮询每 5s 换一次 `activeProject` 引用，认对象会让重命名去抖计时器反复重置。
  }, [dirtyRename, activeProject?.id, renameValue, loadProjects, run])

  useEffect(() => {
    void (async () => {
      setSelectedId(undefined)
      if (activeId === undefined) {
        setAssets([])
        setResources([])
        setEpisodes([])
        setActiveEpisodeId(undefined)
        return
      }
      try {
        // 素材库全局可见：不按来源剧集过滤
        setAssets(await apiRef.current.listAssets())
        await loadResources(activeId)
        await loadEpisodes(activeId)
      } catch (error) {
        setNotice({ text: error instanceof Error ? error.message : String(error), tone: 'error' })
      }
    })()
  }, [activeId, loadResources, loadEpisodes])

  const styleLabelKeys: Record<string, WorkbenchLocaleKey> = {
    photo: 'optStylePhoto', illustration: 'optStyleIllustration',
    '3d': 'optStyle3d', anime: 'optStyleAnime', ink: 'optStyleInk',
  }

  // 生效默认值（9 字段）只读展示：界面上看得出这一轮按什么参数生成（`T2-11`）
  // `field` 是接口字段名（imageSize…），`key` 是界面文案键：下发 patch 必须用前者
  // `label` 是这一项该不该标来源徽章：只标「来源改变了值」的字段（`T2-11` 修订）
  const defaultRows: Array<{
    key: WorkbenchLocaleKey
    field: string
    value: string
    display: string
    source?: 'override' | 'settings' | 'none'
    label: boolean
  }> = health.status === 'ok' && health.defaults !== undefined
    ? ([
      ['defaultImageProvider', health.defaults.imageProvider],
      ['defaultImageModel', health.defaults.imageModel],
      ['defaultImageSize', health.defaults.imageSize],
      ['defaultImageStyle', health.defaults.imageStyle],
      ['defaultVideoProvider', health.defaults.videoProvider],
      ['defaultVideoModel', health.defaults.videoModel],
      ['defaultVideoResolution', health.defaults.videoResolution],
      ['defaultVideoAspectRatio', health.defaults.videoAspectRatio],
      ['defaultVideoDuration', health.defaults.videoDuration],
    ] as Array<[WorkbenchLocaleKey, string | number | null | undefined]>)
      .map(([key, value]) => {
        const field = key.replace(/^default/, '').replace(/^./, character => character.toLowerCase())
        const empty = value === null || value === undefined || value === ''
        // 来源徽章：none = 都没配 → 用的是**内置默认**（不是"未设置"，六项永远有值）
        const source = health.status === 'ok' ? health.defaultsSources?.[field] : undefined
        const raw = empty ? '' : String(value)
        // `value` 是下发口径（1024*1024 / photo），`display` 才是给人看的（1:1 / 摄影）
        // 徽章只标「这一轮真的偏离了默认」：`override` 是用户在工作台/composer 临时改的，
        // 重启就回退，必须让人看见。`settings` 与 `none` 都不标——设置项是长期状态、兜底值
        // 是插件自带，两者都改不动这一轮的判断，标出来只是给每行加噪声（`T2-11` 修订二）。
        const label = source === 'override'
        return { key, field, value: raw, display: raw === '' ? t('none') : displayDefaultValue(field, raw), source, label }
      })
    : []

  /** 生效默认值的显示口径：尺寸存协议串（1024*1024）要反查成 1:1；风格存 id 要显示中文标签。 */
  function displayDefaultValue(field: string, raw: string): string {
    if (health.status !== 'ok') return raw
    const opts = health.options
    if (field === 'imageSize') {
      const match = opts?.imageSizes?.find(option => option.size === raw)
      return match === undefined ? raw : match.label
    }
    if (field === 'imageStyle') {
      // 白名单是 id 数组（不是对象），中文标签靠 styleLabelKeys 映射
      const labelKey = styleLabelKeys[raw]
      return labelKey === undefined ? raw : t(labelKey)
    }
    if (field === 'watermarkEnabled') return t(raw === 'true' ? 'watermarkOn' : 'watermarkOff')
    return raw
  }

  /** 顶部参数条按 1.1.10 内容清单投影；图片分辨率复用图片尺寸的原始值（1024*1024）。 */
  const barRows = BAR_GROUPS.map(group => ({
    ...group,
    rows: group.fields.flatMap(field => {
      if (field === 'imageResolution') {
        const size = defaultRows.find(row => row.field === 'imageSize')
        return size === undefined
          ? []
          : [{ ...size, key: 'defaultImageResolution' as WorkbenchLocaleKey, field, display: size.value === '' ? t('none') : size.value }]
      }
      const row = defaultRows.find(row => row.field === field)
      return row === undefined ? [] : [row]
    }),
  }))

  /**
   * `F1`/K3：参数摘要行的展示口径——一眼分清「自动跟随」与「人选」。
   * 空串（自动）显示为「自动（跟随当前生效值）」并带出当前默认值；非空（人选）显示具体值。
   * 字段本身不再被回填，所以这里读的是 health.defaults 的实时值，默认值一变摘要立即跟随（K1）。
   */
  function generateParamDisplay(field: string, value: string): string {
    const picked = value.trim()
    if (picked !== '') return displayDefaultValue(field, picked)
    const current = health.status === 'ok' ? health.defaults?.[field] : undefined
    const raw = current === undefined || current === null ? '' : String(current)
    return raw === '' ? t('generateParamAuto') : `${t('generateParamAuto')} · ${displayDefaultValue(field, raw)}`
  }

  // 默认值下拉选项（`R-CFG-2`）：白名单随宿主 `health` 下发，与协议层校验同源，
  // 浏览器包不内置服务商名（`T2-11`）。'' = 未设置（清除覆盖，跟随设置）；
  // 宿主未下发 `options` 时只给「未设置」。
  const options = health.status === 'ok' ? health.options : undefined
  const defaultsOptions = (field: string): ReadonlyArray<{ value: string; label: string }> => {
    const unset = { value: '', label: t('defaultsFollow') }
    switch (field) {
      case 'mediaMode':
        return [unset, { value: 'text', label: t('optModeText') }, { value: 'image', label: t('optModeImage') }, { value: 'video', label: t('optModeVideo') }]
      case 'imageProvider':
        return [unset, ...(options?.imageProviders ?? []).map(provider => ({ value: provider, label: provider }))]
      case 'videoProvider':
        return [unset, ...(options?.videoProviders ?? []).map(provider => ({ value: provider, label: provider }))]
      case 'imageSize':
        return [unset, ...(options?.imageSizes ?? []).map(option => ({ value: option.size, label: `${option.label} · ${option.size}` }))]
      case 'imageStyle':
        return [unset, ...(options?.imageStyles ?? []).map(id => ({ value: id, label: t(styleLabelKeys[id] ?? 'optStylePhoto') }))]
      case 'videoResolution': {
        // 分辨率档位跟随当前草稿里选中的视频模型；未选模型时用宿主的默认视频模型
        const model = (defaultsDraft?.videoModel ?? '').trim() === ''
          ? defaultVideoModel
          : (defaultsDraft?.videoModel ?? '').trim()
        const allowed = videoResolutionOptionsFor(model)
        return [unset, ...(allowed ?? []).map(value => ({ value, label: value }))]
      }
      case 'videoAspectRatio':
        return [unset, ...(options?.videoAspectRatios ?? []).map(ratio => ({ value: ratio, label: ratio }))]
      case 'videoDuration': {
        // 时长范围跟随当前草稿里选中的视频模型（未选时用默认视频模型）；旧宿主回退全局范围
        const model = (defaultsDraft?.videoModel ?? '').trim() === ''
          ? defaultVideoModel
          : (defaultsDraft?.videoModel ?? '').trim()
        const duration = videoDurationOptionsFor(model)
        if (duration === undefined) return [unset]
        return [unset, ...Array.from({ length: duration.max - duration.min + 1 }, (_, index) => {
          const value = String(duration.min + index)
          return { value, label: value }
        })]
      }
      default:
        return [unset]
    }
  }

  /**
   * 快速生成的参数候选（`T1`）：复用默认值那套宿主白名单，只把首项语义从「未设置」改成
   * 「自动（跟随当前生效值）」——生成面板里空值是有含义的，不是"没配"。
   */
  const generateParameterOptions = (field: 'imageSize' | 'videoAspectRatio' | 'videoDuration') =>
    defaultsOptions(field).map(option => option.value === ''
      ? { value: '', label: t('generateParamAuto') }
      : option)

  // 分辨率按「当前生效视频模型」取宿主下发的模型专属 3 档；旧宿主回退到全局名单。
  // 自动模式用宿主解析出的默认模型名；没有该模型的分辨率信息时一律不显示，不猜。
  const videoResolutionOptionsFor = (model: string): readonly string[] | undefined => {
    if (model === '') return undefined
    return options?.videoResolutionOptions?.[model]
      ?? (options?.videoResolutionModels?.includes(model) ? options?.videoResolutions : undefined)
  }
  // 时长按「当前生效视频模型」取宿主下发的模型专属范围；模型不在表里回退全局范围。
  const videoDurationOptionsFor = (model: string): { readonly min: number; readonly max: number } | undefined => {
    if (model !== '') {
      const perModel = options?.videoDurationOptions?.[model]
      if (perModel !== undefined) return perModel
    }
    return options?.videoDuration
  }
  // 快速生成时长候选：按当前生效视频模型的 min–max 生成，首项仍是「自动」。
  const generateVideoDurationOptions = (model: string) => {
    const duration = videoDurationOptionsFor(model)
    const auto = { value: '', label: t('generateParamAuto') }
    if (duration === undefined) return [auto]
    return [auto, ...Array.from({ length: duration.max - duration.min + 1 }, (_, index) => {
      const value = String(duration.min + index)
      return { value, label: value }
    })]
  }
  const effectiveVideoModel = generateVideoModel.trim() === '' ? defaultVideoModel : generateVideoModel.trim()
  // 切换/加载模型后，已选时长不在新模型范围内就清回「自动」，避免下发模型不支持的秒数
  useEffect(() => {
    if (generateDuration === '') return
    const duration = videoDurationOptionsFor(effectiveVideoModel)
    if (duration === undefined) return
    const seconds = Number(generateDuration)
    if (!Number.isFinite(seconds) || seconds < duration.min || seconds > duration.max) {
      setGenerateDuration('')
    }
  }, [effectiveVideoModel, generateDuration, options])
  const resolutionOptions = videoResolutionOptionsFor(effectiveVideoModel)
  // 工作台「当前生效参数」里设的默认分辨率优先；否则回退模型内置默认档位
  const defaultResolution = defaultVideoResolution !== ''
    ? defaultVideoResolution
    : options?.videoResolutionDefaults?.[effectiveVideoModel]
  const showVideoResolution = effectiveVideoModel !== '' && (resolutionOptions?.length ?? 0) > 0

  // 非本机宿主：`/outputs` 只在回环注册，预览会打不开——先告诉用户怎么办（`T2-9`）
  const hostIsLoopback = (() => {
    if (typeof window === 'undefined') return true
    // `A149`：桌面应用走 `dsh-app://` 自定义协议，请求由主进程转发到本机宿主，
    // `/outputs/*` 同源可用（真机实测 200/206）——不能按 hostname 判定成"非本机"。
    if (window.location?.protocol === 'dsh-app:') return true
    const host = window.location?.hostname ?? ''
    return host === '' || host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
  })()

  // 版本号只在帮助浮层展示（头部只保留异常状态提示）
  const healthText = health.status === 'ok'
    ? ''
    : health.status === 'checking' ? t('healthChecking') : t('healthFailed')

  // ---- 首次使用：宿主连上了、且用户没说过「稍后再说」→ 弹一次引导 ----
  useEffect(() => {
    if (health.status !== 'ok' || guideDismissed) return
    let seen = false
    try { seen = localStorage.getItem('image-video:guide-done') === '1' } catch { seen = true }
    if (!seen) setGuideOpen(true)
  }, [health.status, guideDismissed])
  const closeGuide = (): void => {
    setGuideOpen(false)
    setGuideDismissed(true)
    try { localStorage.setItem('image-video:guide-done', '1') } catch { /* 无痕模式忽略 */ }
  }

  // ---- 演示模式：提示条与清除 / 重新载入 ----
  /** 项目被用户删掉后提示条自动切成「载入演示」，不会指着一个不存在的 id。 */
  const demoPresent = demoIds !== undefined && projects.some(project => project.id === demoIds.projectId)
  /** 收起 / 恢复提示条：记住选择，无痕模式下写不了也不拦路（下次启动会再问一遍）。 */
  const setDemoBannerVisible = (visible: boolean): void => {
    setDemoBannerHidden(!visible)
    try {
      if (visible) localStorage.removeItem(DEMO_BANNER_HIDDEN_KEY)
      else localStorage.setItem(DEMO_BANNER_HIDDEN_KEY, '1')
    } catch {
      // 无痕模式忽略
    }
  }
  const clearDemo = (): void => {
    if (demoIds === undefined || demoBusy) return
    setDemoBusy(true)
    void run(async () => {
      try {
        await apiRef.current.removeProject(demoIds.projectId)
        // 保留标记：否则刷新会被当成首次启动，又自动装一份回来
        markDemoSeeded()
        setDemoIds(undefined)
        await loadProjects()
        setNotice({ text: t('demoCleared'), tone: 'info' })
      } finally {
        setDemoBusy(false)
      }
    })
  }
  const reloadDemo = (): void => {
    if (demoBusy) return
    setDemoBusy(true)
    void run(async () => {
      try {
        clearDemoSeeded()
        const ids = await seedDemoDataset(apiRef.current)
        markDemoSeeded()
        setDemoIds(ids)
        fillDemoDrafts(ids)
        // 主动载入演示 = 想看见它，顺手把收起的提示条放回来
        setDemoBannerVisible(true)
        await loadProjects()
        setNotice({ text: t('demoLoaded'), tone: 'info' })
      } catch (error) {
        markDemoSeeded()
        setNotice({ text: `${t('demoFailed')}：${error instanceof Error ? error.message : String(error)}`, tone: 'error' })
      } finally {
        setDemoBusy(false)
      }
    })
  }

  // ---- 引导页派生值 ----
  const guideT = (key: string): string => (bindLocale?.('image-video-guide') ?? ((k: string) => k))(key)
  // 连接弹层的文案独立命名空间（由上面的 layout effect 随 chunk 注册）
  const authT = (key: string): string => (bindLocale?.(AUTH_NS) ?? ((k: string) => k))(key)
  const guideFfmpeg = ffmpeg === undefined ? undefined : { ok: ffmpeg.available, path: ffmpeg.path, message: ffmpeg.message }
  const guideOutputsDir = health.status === 'ok' ? health.outputsDir ?? '' : ''
  const guideModels: readonly { id: string; label: string }[] = (health.status === 'ok' ? health.options?.imageProviders ?? [] : [])
    .map(id => ({ id, label: id }))

  // ---- P2 派生：删除确认条的数量 + 同名剧集分组 ----
  // 打开删除确认时拉一次工作流列表，让确认条如实显示连带删除的张数。
  // 只依赖确认目标：轮询每 5s 刷 projects 不该反复重拉，删除完成/取消时清空。
  useEffect(() => {
    if (removeConfirm === undefined || activeId === undefined) {
      setConfirmWorkflows([])
      return
    }
    let stale = false
    void (async () => {
      try {
        const rows = await apiRef.current.listWorkflows(activeId)
        if (!stale) setConfirmWorkflows(rows)
      } catch {
        if (!stale) setConfirmWorkflows([])
      }
    })()
    return () => { stale = true }
  }, [removeConfirm, activeId])

  const removeImpact = removeConfirm === undefined
    ? undefined
    : removeConfirm.kind === 'project'
      ? (() => {
        const target = projects.find(project => project.id === removeConfirm.id)
        if (target === undefined) return undefined
        const impact = projectRemovalImpact(target.id, episodes, assets, confirmWorkflows)
        return {
          title: t('removeProjectConfirmTitle').replace('{name}', target.name),
          body: t('removeProjectConfirmBody')
            .replace('{episodes}', String(impact.episodes))
            .replace('{shots}', String(impact.shots))
            .replace('{workflows}', String(impact.workflows))
            .replace('{assets}', String(impact.assets)),
        }
      })()
      : (() => {
        const target = episodes.find(episode => episode.id === removeConfirm.id)
        if (target === undefined) return undefined
        const impact = episodeRemovalImpact(target, confirmWorkflows)
        return {
          title: t('removeEpisodeConfirmTitle').replace('{name}', target.title),
          body: t('removeEpisodeConfirmBody')
            .replace('{segments}', String(impact.segments))
            .replace('{shots}', String(impact.shots))
            .replace('{refs}', String(impact.refs))
            .replace('{workflows}', String(impact.workflows)),
        }
      })()
  const dupeGroups = duplicateSeriesGroups(projects)
  /** 顶栏的「后台运行中」计数：媒体任务账本 + 通用后台任务（文本/文件/云端）。 */
  const activeBackgroundCount = tasks.filter(task => task.status === 'running' || task.status === 'queued').length
    + backgroundJobs.filter(job => job.status === 'running' || job.status === 'queued').length
  /** 任务面板里优先展示排队/运行中的任务，其次按时间倒序；最多 8 条。 */
  const visibleBackgroundJobs = [...backgroundJobs]
    .sort((left, right) => {
      const leftActive = left.status === 'queued' || left.status === 'running'
      const rightActive = right.status === 'queued' || right.status === 'running'
      if (leftActive !== rightActive) return leftActive ? -1 : 1
      return right.createdAt.localeCompare(left.createdAt)
    })
    .slice(0, 8)

  // ---- 导演2 派生：本集角色卡的连续性检查提示（无参考图 / 角色过多只提示不阻断）----
  const continuityIssues = continuityRoleCards.flatMap(card => checkRoleConsistency(card))
  const continuityNoRef = continuityIssues
    .filter(issue => issue.code === 'no-reference')
    .map(issue => t('continuityNoRef').replace('{name}', issue.detail))

  /**
   * 发布工作台内容：顶部「发布」tab 与时间轴精剪右侧栏渲染完整工作台；
   * 非精剪模式的右侧栏 `panePublish` 只渲染发布记录台账（`onlyRecords`），避免与主区重复挂整张长表单。
   */
  const renderPublishDeskBody = (onlyRecords = false): ReactNode => {
    const checkTierLabel = (check: { readonly tier: string }): string =>
      t(check.tier === 'blocked' ? 'deskCheckBlocked' : check.tier === 'limit' ? 'deskCheckLimit'
        : check.tier === 'review-gate' ? 'deskCheckReviewGate' : 'deskCheckSuggestion')
    const allChecks = publishValidation?.checks ?? []
    const blockedChecks = allChecks.filter(check => check.tier === 'blocked')
    const blockedCount = blockedChecks.length
    /** 阻断与建议的直达操作：hero 明细与「发布前检查」分组共用，避免一处有引导一处没有。 */
    const renderCheckActions = (check: PublishCheck): ReactNode => (
      <>
        {check.code === 'no-video-clips' ? (
          <button type="button" className="iv-btn iv-btn--sm" data-publish-goto-video-track="true"
            onClick={jumpToVideoTrack}>
            {t('deskGotoVideoTrack')}
          </button>
        ) : null}
        {check.code === 'unknown-platform' ? (
          <button type="button" className="iv-btn iv-btn--sm" data-publish-goto-publish-config="true"
            onClick={jumpToPublishConfig}>
            {t('deskGotoPublishConfig')}
          </button>
        ) : null}
        {check.suggestion === undefined ? null : check.code.startsWith('copy-')
          ? (
            <button type="button" className="iv-btn iv-btn--sm" data-publish-adopt={check.code}
              onClick={() => {
                const field = check.code.replace('copy-', '') as 'title' | 'description' | 'tags'
                updatePublishSpec({ [field]: check.suggestion ?? '' })
              }}>
              {t('deskCopySuggestion')}
            </button>
          )
          : <i className="iv-hint">{check.suggestion}</i>}
        {!check.code.startsWith('compliance:') ? null : (
          <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost"
            data-publish-ignore-compliance={check.code.slice('compliance:'.length)}
            onClick={() => {
              const term = check.code.slice('compliance:'.length)
              updatePublishSpec({ ignoredCompliance: [...(publishSpec.ignoredCompliance ?? []), term] })
            }}>
            {t('deskComplianceIgnore')}
          </button>
        )}
      </>
    )
    const attentionChecks = allChecks.filter(check =>
      check.tier === 'limit' || check.tier === 'review-gate' || check.tier === 'suggestion')
    const attentionCount = attentionChecks.length
    const attentionDetail = attentionChecks.map(check => `${checkTierLabel(check)}：${check.message}`)
    const blockedDetail = blockedChecks.map(check => `${checkTierLabel(check)}：${check.message}`)
    const heroStatus = publishValidation === undefined ? 'idle' : blockedCount > 0 ? 'blocked' : 'ready'
    const heroStatusText = heroStatus === 'idle' ? t('exportsNeedTimeline')
      : heroStatus === 'blocked' ? t('deskHeroBlocked').replace('{n}', String(blockedCount))
        : t('deskHeroReady')
    const heroRunLabel = (publishSpec.exits ?? ['local']).some(kind => kind === 'cloud-library' || kind === 'review-link')
      ? t('deskRunRemote') : t('deskRun')
    const publishRunProgress = computePublishRunProgress({
      record: publishActiveRecord,
      ...publishPending === undefined ? {} : { renderId: publishPending.renderId },
      ...renderJob === undefined ? {} : { renderJob },
    })
    const showPublishRunProgress = publishRunProgressOpen
      && (publishRunStarting || publishPending !== undefined || publishRunProgress !== undefined)
    const publishRunStepLabel = (key: string): string => key === 'prepare'
      ? t('deskRunStarting')
      : t(`deskStepName${key[0]!.toUpperCase()}${key.slice(1)}` as WorkbenchLocaleKey)
    // 结果/进度/待确认明细展开时取消 sticky，否则高卡片会顶住下方内容，无法滚动到上面
    const heroExpanded = oneClickRunning || oneClickProgress?.finished === false
      || oneClickResult !== undefined || publishAttentionOpen || showPublishRunProgress
    return (
    <div className="iv-desk" data-publish-desk="true" data-publish-records-only={onlyRecords ? 'true' : undefined}>
      {onlyRecords ? null : (<>
      {/* ① 置顶主操作卡：把发布状态、主按钮与常用捷径放在首屏，不必滚完整张表单 */}
      <div className="iv-desk-hero" data-publish-section="hero"
        data-publish-hero-expanded={heroExpanded ? 'true' : undefined}>
        <div className="iv-desk-hero-head">
          <button type="button" className="iv-desk-status iv-desk-status--action"
            data-publish-hero-status={heroStatus} data-publish-hero-status-toggle="true"
            aria-expanded={publishAttentionOpen}
            title={blockedDetail.length > 0 ? blockedDetail.join('\n') : attentionDetail.join('\n')}
            onClick={() => setPublishAttentionOpen(open => !open)}>
            <i className="iv-dot" aria-hidden="true" />{heroStatusText}
          </button>
        </div>
        <div className="iv-desk-hero-foot">
          <div className="iv-desk-hero-meta">
            {publishPlatform === undefined ? null : <span className="iv-chip">{publishPlatform.name} · {publishPlatform.ratio}</span>}
            {exportPreviewFormat === undefined ? null
              : <span className="iv-chip">{exportPreviewFormat.width}×{exportPreviewFormat.height}@{exportPreviewFormat.frameRate}fps</span>}
            {attentionCount === 0 ? null : (
              <button type="button" className="iv-chip iv-chip--warn iv-chip--action"
                data-publish-hero-attention="true" aria-expanded={publishAttentionOpen}
                title={attentionDetail.join('\n')}
                onClick={() => setPublishAttentionOpen(open => !open)}>
                {t('deskHeroAttention').replace('{n}', String(attentionCount))}
              </button>
            )}
          </div>
          <div className="iv-desk-hero-actions">
            {publishPreview === undefined ? null : (
              <>
                <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-copy="true"
                  onClick={() => copyDeskText(publishCopyText(publishPreview.meta))}>
                  <Icon name="copy" size={11} />{t('deskCopy')}
                </button>
                {publishReadiness?.studioUrl === undefined ? null : (
                  <button type="button" className="iv-btn iv-btn--sm" data-publish-open-studio="true"
                    onClick={() => openPublishStudioFor(publishReadiness.platform, publishPreview.meta)}>
                    {t('deskOpenStudio')}
                  </button>
                )}
              </>
            )}
            <button type="button" className="iv-btn iv-btn--acc iv-btn--cta" data-publish-run="true"
              disabled={renderRunning || publishValidation === undefined || !publishValidation.canRun || timeline === undefined}
              onClick={runPublishDesk}>
              <Icon name="download" size={12} />{publishRunStarting ? t('deskRunStarting') : heroRunLabel}
            </button>
            {(() => {
              const hasVideo = publishActiveRecord?.platform === publishSpec.platform
                && publishActiveRecord.artifacts.outputPath !== undefined
                || publishRecords.some(entry => entry.platform === publishSpec.platform
                  && entry.status === 'succeeded' && entry.artifacts.outputPath !== undefined)
              return (
                <button type="button" className="iv-btn iv-btn--acc iv-btn--cta" data-publish-one-click="true"
                  disabled={oneClickRunning || renderRunning || publishPending !== undefined || !hasVideo}
                  title={!hasVideo ? t('deskOneClickNeedPackage')
                    : publishCdpStatus?.reachable === false
                      ? `${t('deskOneClickCdpOff')} · ${t('deskOneClickLoginTip')}`
                      : t('deskOneClickLoginTip')}
                  onClick={() => void runOneClickPublish()}>
                  <Icon name="check" size={12} />{oneClickRunning ? t('deskOneClickRunning') : t('deskOneClick')}
                </button>
              )
            })()}
            {oneClickRunning ? (
              <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-one-click-stop="true"
                onClick={cancelOneClickPublish}>
                <Icon name="x" size={11} />{t('deskOneClickStop')}
              </button>
            ) : null}
            {publishPending === undefined ? null : (
              <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-cancel="true"
                onClick={cancelPublishRun}>{t('deskCancel')}</button>
            )}
          </div>
        </div>
        {!publishAttentionOpen || allChecks.length === 0 ? null : (
          <ul className="iv-desk-hero-attention-list" data-publish-hero-attention-list="true">
            {allChecks.map(check => (
              <li key={`${check.tier}:${check.code}:${check.message}`} data-publish-attention-code={check.code}>
                <b>{checkTierLabel(check)}</b>
                <span>{check.message}</span>
                {renderCheckActions(check)}
              </li>
            ))}
          </ul>
        )}
        <p className="iv-hint iv-desk-hero-login-tip" data-publish-login-tip="true">
          {t('deskOneClickLoginTip')}
        </p>
        {publishDedupeHit === undefined ? null : (
          <p className="iv-hint iv-desk-hero-dedupe" data-publish-dedupe="true">
            {t('deskDedupeHit').replace('{time}', clockTime(publishDedupeHit.createdAt))}
            <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-dedupe-dismiss="true"
              onClick={() => setPublishDedupeHit(undefined)}>{t('deskDismiss')}</button>
          </p>
        )}
        {publishCdpStatus?.reachable === false ? (
          <p className="iv-hint" data-publish-cdp-offline="true">
            {t('deskOneClickCdpOff')}
            <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-cdp-recheck="true"
              onClick={loadPublishCdpStatus}>{t('deskAssistRecheck')}</button>
          </p>
        ) : null}
        {showPublishRunProgress ? (
          <div className="iv-desk-fields" data-publish-run-progress="true">
            <div className="iv-genprog">
              <span className="iv-chip iv-chip--run">
                <i className="iv-dot" aria-hidden="true" />
                {t('deskOneClickStage').replace('{stage}', publishRunStepLabel(publishRunProgress?.phase ?? 'prepare'))}
              </span>
              <span className="iv-progress iv-progress--live" role="progressbar"
                aria-label={t('deskRunProgressLabel')}
                aria-valuenow={publishRunProgress?.percent ?? 0} aria-valuemin={0} aria-valuemax={100}>
                <i style={{ width: `${Math.max(2, publishRunProgress?.percent ?? 0)}%` }} />
              </span>
              <span className="iv-hint" data-publish-run-percent="true">{publishRunProgress?.percent ?? 0}%</span>
              {publishRunProgress === undefined || publishRunProgress.status === 'running' ? null : (
                <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-run-dismiss="true"
                  onClick={() => setPublishRunProgressOpen(false)}>
                  <Icon name="x" size={11} />{t('deskClose')}
                </button>
              )}
            </div>
            {publishRunProgress === undefined || publishRunProgress.steps.length === 0 ? null : (
              <ul className="iv-desk-fields iv-desk-one-click-steps" data-publish-run-steps="true">
                {publishRunProgress.steps.map(step => (
                  <li key={step.key} data-publish-run-step={step.key} data-publish-run-step-status={step.status}>
                    {publishRunStepLabel(step.key)} · {t(`deskStep${step.status[0]!.toUpperCase()}${step.status.slice(1)}` as WorkbenchLocaleKey)}
                    {step.error === undefined ? '' : ` · ${step.error}`}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
        {oneClickRunning || oneClickProgress?.finished === false ? (
          <div className="iv-desk-fields" data-publish-one-click-progress="true">
            <div className="iv-genprog">
              <span className="iv-chip iv-chip--run">
                <i className="iv-dot" aria-hidden="true" />
                {t('deskOneClickStage').replace('{stage}', oneClickStageLabel(oneClickProgress?.phase ?? 'prepare'))}
              </span>
              <span className="iv-progress iv-progress--live" role="progressbar"
                aria-label={t('deskOneClickProgressLabel')}
                aria-valuenow={oneClickProgress?.percent ?? 0} aria-valuemin={0} aria-valuemax={100}>
                <i style={{ width: `${oneClickProgress?.percent ?? 0}%` }} />
              </span>
              <span className="iv-hint" data-publish-one-click-percent="true">{oneClickProgress?.percent ?? 0}%</span>
            </div>
            {oneClickProgress?.detail === undefined || oneClickProgress.status === 'ok' ? null : (
              <p className="iv-hint" data-publish-one-click-detail="true">{oneClickProgress.detail}</p>
            )}
            {oneClickProgress === undefined || oneClickProgress.steps.length === 0 ? null : (
              <ul className="iv-desk-fields" data-publish-one-click-steps="true">
                {oneClickProgress.steps.map((step, index) => (
                  <li key={`${step.key}-${index}`} data-publish-one-click-step={step.key}>
                    {oneClickStageLabel(step.key)} · {oneClickStepStatusLabel(step.status)}{step.detail === undefined ? '' : ` · ${step.detail}`}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
        {oneClickResult === undefined ? null : (
          <div className="iv-desk-fields" data-publish-one-click-result={oneClickResult.status}>
            <div className="iv-desk-one-click-head">
              <p className="iv-hint" data-publish-one-click-reason="true">
                {oneClickResult.stopReason ?? (oneClickResult.status === 'published' ? t('deskOneClickDone') : '')}
              </p>
              <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-one-click-dismiss="true"
                onClick={() => { setOneClickResult(undefined); setOneClickProgress(undefined) }}>
                <Icon name="x" size={11} />{t('deskClose')}
              </button>
            </div>
            {oneClickResult.postUrl === undefined ? null : (
              <p className="iv-hint" data-publish-one-click-url="true">
                {t('deskOneClickPostUrl')}：{oneClickResult.postUrl}
              </p>
            )}
            {oneClickResult.fallbackText === undefined || oneClickResult.status === 'published'
              || (oneClickResult.stopReason ?? '').replace(/[。.\s]/g, '')
                === oneClickResult.fallbackText.replace(/[。.\s]/g, '')
              ? null : (
              <p className="iv-hint">{oneClickResult.fallbackText}</p>
            )}
            <ul className="iv-desk-fields iv-desk-one-click-steps">
              {oneClickResult.steps.map(step => (
                <li key={step.key} data-publish-one-click-step={step.key}>
                  {oneClickStageLabel(step.key)} · {oneClickStepStatusLabel(step.status)}
                  {step.detail === undefined
                    || (oneClickResult.stopReason ?? '').replace(/[。.\s]/g, '') === step.detail.replace(/[。.\s]/g, '')
                    ? '' : ` · ${step.detail}`}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {/* ② 主体双栏：左列配置，右列检查与执行；窄栏停靠时自动退化为单列 */}
      <div className="iv-desk-grid">
        <div className="iv-desk-main" data-publish-section="config">
          <h4 className="iv-desk-title">{t('deskConfig')}</h4>
          <div className="iv-desk-group" data-publish-group="platform">
            <h5 className="iv-desk-group-title">{t('deskGroupPlatform')}</h5>
            <PublishSpecControls anchor="publish" t={t} disabled={renderRunning || timeline === undefined}
              platform={publishSpec.platform} exportPresets={exportPresets}
              activeExportPresetId={activeExportPresetId} newExportPresetName={newExportPresetName}
              spec={exportPreviewFormat}
              onPlatformChange={selectPublishPlatform} onSelectPreset={selectExportPreset}
              onRemovePreset={removeSelectedPreset}
              onNameChange={setNewExportPresetName} onSavePreset={saveCurrentAsPreset} />
          </div>
        {publishPlatform === undefined || publishPreview === undefined
          ? <p className="iv-hint">{t('publishNone')}</p>
          : (
            <>
              <div className="iv-desk-group" data-publish-group="copy">
                <h5 className="iv-desk-group-title">{t('deskGroupCopy')}</h5>
              <label className="iv-field iv-publish-field">
                <span className="iv-field-label">
                  {t('publishTitle')}
                  <i className={`iv-field-note${publishCharCount(publishPreview.meta.title) > publishPlatform.titleMax ? ' iv-field-note--warn' : ''}`} data-publish-title-count="true">
                    {publishCharCount(publishPreview.meta.title)}/{publishPlatform.titleMax}
                  </i>
                </span>
                <input className="iv-input" data-publish-title="true" value={publishSpec.title}
                  placeholder={t('publishTitlePlaceholder')} disabled={renderRunning}
                  onChange={event => updatePublishSpec({ title: event.target.value })} />
              </label>
              <label className="iv-field iv-publish-field">
                <span className="iv-field-label">
                  {t('publishDescription')}
                  <i className={`iv-field-note${publishCharCount(publishPreview.meta.description) > publishPlatform.descriptionMax ? ' iv-field-note--warn' : ''}`}>
                    {publishCharCount(publishPreview.meta.description)}/{publishPlatform.descriptionMax}
                  </i>
                </span>
                <input className="iv-input" data-publish-description="true" value={publishSpec.description}
                  placeholder={t('publishDescriptionPlaceholder')} disabled={renderRunning}
                  onChange={event => updatePublishSpec({ description: event.target.value })} />
              </label>
              <label className="iv-field iv-publish-field">
                <span className="iv-field-label">
                  {t('publishTags')}
                  <i className="iv-field-note">{publishPreview.meta.tags.length}/{publishPlatform.tagCountMax}</i>
                </span>
                <input className="iv-input" data-publish-tags="true" value={publishSpec.tags}
                  placeholder={t('publishTagsPlaceholder')} disabled={renderRunning}
                  onChange={event => updatePublishSpec({ tags: event.target.value })} />
              </label>
              <div className="iv-publish-slices" data-publish-slices="true">
                <span className="iv-field-label" title={t('publishSlicesHint')}>{t('publishSlices')}</span>
                <div className="iv-publish-slice-row">
                  {DERIVABLE_RATIOS.filter(ratio => ratio !== publishPlatform.ratio).map(ratio => {
                    const active = publishSpec.slices.includes(ratio)
                    return (
                      <button key={ratio} type="button"
                        className={`iv-chip ${active ? 'iv-chip--ok' : ''}`}
                        data-publish-slice={ratio} aria-pressed={active} disabled={renderRunning}
                        onClick={() => updatePublishSpec({
                          slices: active
                            ? publishSpec.slices.filter(entry => entry !== ratio)
                            : [...publishSpec.slices, ratio],
                        })}>
                        {ratio}
                      </button>
                    )
                  })}
                </div>
              </div>
              </div>
              {/* 封面取帧：候选缩略图来自宿主抽帧；裁切示意按平台 coverWidth:coverHeight */}
              <div className="iv-desk-group" data-publish-group="cover">
                <h5 className="iv-desk-group-title">{t('deskGroupCover')}</h5>
                <div className="iv-desk-cover" data-publish-cover="true">
                <span className="iv-field-label">{t('deskCoverAt')}</span>
                <div className="iv-desk-row">
                  <input type="number" min={0} className="iv-input iv-input--sm" data-publish-cover-at="true"
                    aria-label={t('deskCoverAt')} disabled={renderRunning}
                    value={publishSpec.coverAtMs ?? 0}
                    onChange={event => updatePublishSpec({ coverAtMs: Math.max(0, Number(event.target.value) || 0) })} />
                  <button type="button" className="iv-btn iv-btn--sm" data-publish-cover-playhead="true"
                    disabled={renderRunning || timeline === undefined}
                    onClick={() => updatePublishSpec({ coverAtMs: Math.round(playheadMs) })}>
                    {t('deskUsePlayhead')}
                  </button>
                </div>
                {publishCoverFrames.length === 0
                  ? <p className="iv-hint">{publishCoverNote ?? t('deskCoverUnavailable')}</p>
                  : (
                    <>
                      <div className="iv-desk-cover-row" data-publish-cover-candidates="true">
                        {publishCoverFrames.map(frame => (
                          <button key={frame.atMs} type="button"
                            className={`iv-desk-cover-item${publishSpec.coverAtMs === frame.atMs ? ' iv-desk-cover-item--active' : ''}`}
                            data-publish-cover-frame={frame.atMs} disabled={renderRunning}
                            title={`${(frame.atMs / 1000).toFixed(1)}s`}
                            onClick={() => updatePublishSpec({ coverAtMs: frame.atMs })}>
                            <img src={frame.url} alt="" />
                            <i>{(frame.atMs / 1000).toFixed(1)}s</i>
                          </button>
                        ))}
                      </div>
                      {publishCoverNote === undefined ? null : <p className="iv-hint">{publishCoverNote}</p>}
                    </>
                  )}
                <div className="iv-desk-crop" title={t('deskCoverCrop').replace('{ratio}', `${publishPlatform.coverWidth}:${publishPlatform.coverHeight}`)}>
                  <div className="iv-desk-crop-frame" />
                  <p className="iv-hint">
                    {t('deskCoverCrop').replace('{ratio}', `${publishPlatform.coverWidth}:${publishPlatform.coverHeight}`)}
                  </p>
                </div>
                </div>
              </div>
              <div className="iv-desk-group" data-publish-group="outputs">
                <h5 className="iv-desk-group-title">{t('deskGroupOutputs')}</h5>
              {/* 出口勾选（D3 四类）：远程出口按真实登录态/云端项目/审片上限决定可用性 */}
              <div className="iv-desk-row iv-desk-exits" data-publish-exits="true">
                <span className="iv-field-label">{t('deskExits')}</span>
                {(['local', 'ready-package', 'cloud-library', 'review-link'] as const).map(kind => {
                  const checked = (publishSpec.exits ?? ['local']).includes(kind)
                  const key = kind === 'local' ? 'deskExitLocal'
                    : kind === 'ready-package' ? 'deskExitPackage'
                      : kind === 'cloud-library' ? 'deskExitCloud' : 'deskExitReview'
                  const exitReady = kind === 'cloud-library'
                    ? authLabel?.signedIn === true && publishCloudProject !== undefined
                    : kind === 'review-link'
                      ? authLabel?.signedIn === true && reviewShares.length < 10
                      : true
                  const exitReason = kind === 'cloud-library'
                    ? publishCloudNote
                    : kind === 'review-link'
                      ? authLabel?.signedIn !== true ? t('reviewLinkNeedSignIn')
                        : reviewShares.length >= 10 ? t('reviewShareLimitReached') : undefined
                      : undefined
                  return (
                    <label key={kind} className={`iv-check${exitReady ? '' : ' iv-check--off'}`}
                      title={exitReason}>
                      <input type="checkbox" data-publish-exit={kind} checked={checked}
                        disabled={!exitReady || renderRunning}
                        onChange={event => {
                          const base = publishSpec.exits ?? ['local']
                          const next = event.target.checked
                            ? [...base, kind]
                            : base.filter(entry => entry !== kind)
                          updatePublishSpec({ exits: next.length === 0 ? ['local'] : next })
                        }} />
                      {t(key)}
                    </label>
                  )
                })}
              </div>
              {publishCloudNote === undefined && authLabel?.signedIn === true ? null
                : <p className="iv-hint" data-publish-exit-note="true">{publishCloudNote ?? t('publishExitsNeedSignIn')}</p>}
              <label className="iv-field iv-publish-field">
                <span className="iv-field-label">{t('deskPlannedAt')}</span>
                <input type="datetime-local" className="iv-input" data-publish-planned-at="true"
                  value={(publishSpec.plannedAt ?? '').slice(0, 16)} disabled={renderRunning}
                  onChange={event => updatePublishSpec({ plannedAt: event.target.value })} />
              </label>
              {publishPlatform.timingWindowHint === undefined
                ? null
                : <p className="iv-hint">{t('deskTimingHint').replace('{hint}', publishPlatform.timingWindowHint)}</p>}
              </div>
              <div className="iv-desk-group iv-desk-group--quiet" data-publish-group="deliverables">
                <h5 className="iv-desk-group-title">{t('deskGroupDeliverables')}</h5>
              <div className="iv-publish-files" data-publish-files="true">
                <span className="iv-field-label">{t('publishFiles')}</span>
                <ul>
                  {publishPreview.bundle.map(file => (
                    <li key={`${file.kind}:${file.fileName}`} title={file.note}>
                      <b>{file.fileName}</b><i>{file.note}</i>
                    </li>
                  ))}
                </ul>
              </div>
              {publishReadiness === undefined
                ? null
                : (
                  <details className="iv-disclosure" data-publish-readiness="true">
                    <summary className="iv-disclosure-head">
                      <Icon name="sliders" size={11} />{t('deskReadiness')}
                      <Icon name="chevron" size={10} className="iv-caret" />
                    </summary>
                    <div className="iv-disclosure-body">
                      <ul className="iv-desk-fields">
                        {publishReadiness.fields.map(field => (
                          <li key={field.key} data-publish-readiness-field={field.key}>
                            {field.label} · {field.required ? '*' : ''}
                            <i>{t(field.source === 'tool' ? 'deskFieldToRender'
                              : field.filled ? 'deskFieldFilled' : 'deskFieldMissing')}</i>
                          </li>
                        ))}
                      </ul>
                      <p className="iv-hint">{publishReadiness.limits.join(' · ')}</p>
                      <p className="iv-hint">{t('deskReadinessNote')}</p>
                    </div>
                  </details>
                )}
              </div>
              {/* `P2-5.2` 多平台目标：母版 + 逐平台覆盖 + 回退母版，各按平台规格独立渲染 */}
              <div className="iv-desk-group" data-publish-group="targets">
                <h5 className="iv-desk-group-title">{t('deskGroupTargets')}</h5>
              <div className="iv-desk-targets" data-publish-targets="true">
                <span className="iv-field-label">{t('deskBatchTargets')}</span>
                <div className="iv-desk-row">
                  {normalizeBatchTargets(publishSpec.targets, publishSpec.platform).map(id => {
                    const preset = PUBLISH_PLATFORMS.find(item => item.id === id)
                    const override = publishSpec.overrides?.[id]
                    const custom = override !== undefined && override.useMaster === false
                    return (
                      <span key={id} className="iv-desk-target-chip">
                        <button type="button"
                          className={`iv-chip ${publishEditTarget === id ? 'iv-chip--ok' : ''}`}
                          data-publish-target-select={id} aria-pressed={publishEditTarget === id}
                          title={t('deskBatchEditTarget')}>
                          {preset?.name ?? id}{custom ? ' ✎' : ''}
                        </button>
                        <button type="button" className="iv-btn iv-btn--icon iv-btn--sm iv-btn--ghost"
                          data-publish-target-remove={id}
                          aria-label={t('deskBatchRemoveTarget').replace('{name}', preset?.name ?? id)}
                          disabled={renderRunning || normalizeBatchTargets(publishSpec.targets, publishSpec.platform).length <= 1}
                          onClick={() => {
                            updatePublishTarget(id, undefined)
                            if (publishEditTarget === id) setPublishEditTarget(undefined)
                          }}>×</button>
                      </span>
                    )
                  })}
                  <select className="iv-select iv-select--sm" data-publish-target-add="true"
                    aria-label={t('deskBatchAddTarget')} disabled={renderRunning} value=""
                    onChange={event => {
                      const id = event.target.value
                      if (id === '') return
                      updatePublishTarget(id, { useMaster: true })
                      setPublishEditTarget(id)
                    }}>
                    <option value="">{t('deskBatchAddTarget')}</option>
                    {PUBLISH_PLATFORMS
                      .filter(item => !normalizeBatchTargets(publishSpec.targets, publishSpec.platform).includes(item.id))
                      .map(item => <option key={item.id} value={item.id}>{item.name} · {item.ratio}</option>)}
                  </select>
                </div>
                {publishEditTarget === undefined
                  || !normalizeBatchTargets(publishSpec.targets, publishSpec.platform).includes(publishEditTarget)
                  ? null
                  : (
                    <div className="iv-desk-target-edit" data-publish-target-editor={publishEditTarget}>
                      <label className="iv-check">
                        <input type="checkbox" data-publish-target-use-master="true"
                          checked={publishSpec.overrides?.[publishEditTarget]?.useMaster !== false}
                          onChange={event => updatePublishTarget(publishEditTarget, { useMaster: event.target.checked })} />
                        {t('deskBatchUseMaster')}
                      </label>
                      {publishSpec.overrides?.[publishEditTarget]?.useMaster !== false ? null : (
                        <>
                          <input className="iv-input iv-input--sm" data-publish-target-title="true"
                            placeholder={t('deskBatchOverrideTitle')} aria-label={t('deskBatchOverrideTitle')}
                            value={publishSpec.overrides?.[publishEditTarget]?.title ?? ''}
                            onChange={event => updatePublishTarget(publishEditTarget, { title: event.target.value })} />
                          <input className="iv-input iv-input--sm" data-publish-target-description="true"
                            placeholder={t('deskBatchOverrideDescription')} aria-label={t('deskBatchOverrideDescription')}
                            value={publishSpec.overrides?.[publishEditTarget]?.description ?? ''}
                            onChange={event => updatePublishTarget(publishEditTarget, { description: event.target.value })} />
                          <input className="iv-input iv-input--sm" data-publish-target-tags="true"
                            placeholder={t('deskBatchOverrideTags')} aria-label={t('deskBatchOverrideTags')}
                            value={publishSpec.overrides?.[publishEditTarget]?.tags ?? ''}
                            onChange={event => updatePublishTarget(publishEditTarget, { tags: event.target.value })} />
                          <input type="number" min={0} className="iv-input iv-input--sm" data-publish-target-cover-at="true"
                            aria-label={t('deskCoverAt')}
                            value={publishSpec.overrides?.[publishEditTarget]?.coverAtMs ?? publishSpec.coverAtMs ?? 0}
                            onChange={event => updatePublishTarget(publishEditTarget, { coverAtMs: Math.max(0, Number(event.target.value) || 0) })} />
                        </>
                      )}
                      <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost"
                        data-publish-target-reset="true"
                        disabled={publishSpec.overrides?.[publishEditTarget]?.useMaster !== false}
                        onClick={() => updatePublishTarget(publishEditTarget, { useMaster: true })}>
                        {t('deskBatchResetMaster')}
                      </button>
                    </div>
                  )}
              </div>
              </div>
            </>
          )}
        </div>
        <div className="iv-desk-side">
      {/* ② 发布前检查四档 */}
      <div className="iv-desk-section" data-publish-section="checks">
        <h4 className="iv-desk-title">{t('deskChecks')}</h4>
        {publishValidation === undefined || publishValidation.checks.length === 0
          ? <p className="iv-hint">{publishPlan === undefined ? t('exportsNeedTimeline') : t('deskChecksOk')}</p>
          : (
            <ul className="iv-desk-checks">
              {publishValidation.checks.map(check => (
                <li key={`${check.tier}:${check.code}:${check.message}`}
                  data-publish-check-tier={check.tier} data-publish-check-code={check.code}>
                  <b>{t(check.tier === 'blocked' ? 'deskCheckBlocked'
                    : check.tier === 'limit' ? 'deskCheckLimit'
                      : check.tier === 'review-gate' ? 'deskCheckReviewGate' : 'deskCheckSuggestion')}</b>
                  <span>{check.message}</span>
                  {renderCheckActions(check)}
                </li>
              ))}
            </ul>
          )}
        <div className="iv-desk-compliance">
          <p className="iv-hint" data-publish-compliance-version="true">
            {t('deskComplianceNote').replace('{version}', COMPLIANCE_LEXICON_VERSION)}
          </p>
          <details className="iv-disclosure" data-publish-compliance-lexicon="true">
            <summary className="iv-disclosure-head">
              <Icon name="sliders" size={11} />{t('deskComplianceLexicon')}
              <Icon name="chevron" size={10} className="iv-caret" />
            </summary>
            <div className="iv-disclosure-body iv-desk-fields">
              <p className="iv-hint" data-publish-compliance-terms="true">{DEFAULT_COMPLIANCE_LEXICON.join('、')}</p>
              <p className="iv-hint">{t('deskComplianceLexiconEdit')}</p>
            </div>
          </details>
        </div>
      </div>
      {/* ③ 发布执行 */}
      <div className="iv-desk-section" data-publish-section="execute">
        <h4 className="iv-desk-title">{t('deskExecute')}</h4>
        {/* `P2-5.4` 浏览器工具状态：只读探测，ready 只代表 provider 已注册，不代表当前会话已 attach */}
        <div className="iv-desk-row" data-publish-assist-status="true"
          data-publish-assist-recommendation={browserAssistStatus?.recommendation ?? 'no-service'}>
          <span className="iv-hint">
            {browserAssistStatus?.recommendation === 'ready'
              ? t('deskAssistReady').replace('{provider}', browserAssistStatus.providerName ?? '')
              : browserAssistStatus?.recommendation === 'no-provider'
                ? t('deskAssistNoProvider') : t('deskAssistNoService')}
          </span>
          <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-assist-recheck="true"
            onClick={loadBrowserAssistStatus}>{t('deskAssistRecheck')}</button>
        </div>
        {browserAssistStatus?.recommendation !== 'no-provider' ? null : (
          <details className="iv-disclosure" data-publish-assist-guide="true">
            <summary className="iv-disclosure-head">
              <Icon name="sliders" size={11} />{t('deskAssistGuide')}
              <Icon name="chevron" size={10} className="iv-caret" />
            </summary>
            <div className="iv-disclosure-body iv-tl-params">
              <pre className="iv-hint iv-desk-guide">{ASSIST_GUIDE_TEXT[workbenchLocale]}</pre>
              <div className="iv-desk-row">
                <button type="button" className="iv-btn iv-btn--sm" data-publish-assist-copy-guide="true"
                  onClick={() => copyDeskText(ASSIST_GUIDE_TEXT[workbenchLocale])}>{t('deskAssistCopyGuide')}</button>
                <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-assist-guide-recheck="true"
                  onClick={loadBrowserAssistStatus}>{t('deskAssistRecheck')}</button>
              </div>
            </div>
          </details>
        )}
        {/* 发布方式：默认仅预填到发布前；代点需显式勾选确认 */}
        <div className="iv-desk-row" data-publish-assist-mode-row="true">
          <label className="iv-check">
            <input type="radio" name="publish-assist-mode" data-publish-assist-mode="prefill-only"
              checked={(publishSpec.assistMode ?? 'prefill-only') === 'prefill-only'}
              onChange={() => updatePublishSpec({ assistMode: 'prefill-only' })} />
            {t('deskAssistModePrefill')}
          </label>
          <label className="iv-check" title={publishPlatform?.assistPolicy === 'confirm-to-publish' ? undefined : t('deskAssistAutoBlocked')}>
            <input type="radio" name="publish-assist-mode" data-publish-assist-mode="auto-publish"
              disabled={publishPlatform?.assistPolicy !== 'confirm-to-publish'}
              checked={publishSpec.assistMode === 'auto-publish'}
              onChange={() => updatePublishSpec({ assistMode: 'auto-publish' })} />
            {t('deskAssistModeAuto')}
          </label>
        </div>
        {publishPlatform !== undefined && publishPlatform.assistPolicy !== 'confirm-to-publish' ? (
          <p className="iv-hint" data-publish-assist-blocked-note="true">{t('deskAssistAutoBlocked')}</p>
        ) : null}
        {publishSpec.assistMode !== 'auto-publish' ? null : (
          <label className="iv-check" data-publish-assist-confirm-row="true">
            <input type="checkbox" data-publish-assist-confirm="true" checked={publishAssistConfirmed}
              onChange={event => setPublishAssistConfirmed(event.target.checked)} />
            {t('deskAssistConfirmLabel')}
          </label>
        )}
        <p className="iv-hint" data-publish-assist-usage="true">{t('deskAssistUsage')}</p>
        {/* `P2-5.2` 网络类失败有界自动重试开关 */}
        <label className="iv-check" data-publish-auto-retry-row="true">
          <input type="checkbox" data-publish-auto-retry="true" checked={publishAutoRetry}
            onChange={event => setPublishAutoRetry(event.target.checked)} />
          {t('deskAutoRetryLabel')}
        </label>
        {/* `P2-5.2` 多平台批次入口与逐平台进度 */}
        <div className="iv-desk-row" data-publish-batch-actions="true">
          <button type="button" className="iv-btn iv-btn--sm" data-publish-batch-run="true"
            disabled={renderRunning || publishBatch?.running === true || timeline === undefined
              || normalizeBatchTargets(publishSpec.targets, publishSpec.platform).length < 2}
            onClick={runPublishBatch}>
            {t('deskBatchRun').replace('{n}', String(normalizeBatchTargets(publishSpec.targets, publishSpec.platform).length))}
          </button>
          {publishBatch?.running === true ? (
            <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-batch-cancel="true"
              onClick={cancelPublishBatch}>{t('deskBatchCancel')}</button>
          ) : null}
        </div>
        {publishBatch === undefined ? null : (
          <ul className="iv-desk-batch" data-publish-batch="true">
            {publishBatch.rows.map(row => {
              const record = row.recordId === undefined
                ? undefined
                : publishRecords.find(entry => entry.id === row.recordId)
              return (
                <li key={row.platform} data-publish-batch-row={row.platform}
                  data-publish-batch-status={row.status}>
                  <b>{PUBLISH_PLATFORMS.find(item => item.id === row.platform)?.name ?? row.platform}</b>
                  <i className="iv-hint">{t(`deskBatchStatus${row.status[0]!.toUpperCase()}${row.status.slice(1)}` as WorkbenchLocaleKey)}</i>
                  {row.reason === undefined ? null : <i className="iv-hint">{row.reason}</i>}
                  {record === undefined ? null : renderPublishStepList(record, false)}
                </li>
              )
            })}
          </ul>
        )}
        {/* `P2-5.2` 多作品批量就绪包：项目内逐条时间轴串行队列 */}
        <div className="iv-desk-row" data-publish-works-actions="true">
          <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-works-run="true"
            disabled={renderRunning || publishWorksBatch?.running === true || timeline === undefined}
            onClick={runPublishWorksBatch}>
            {t('deskWorksRun')}
          </button>
          {publishWorksBatch?.running === true ? (
            <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-works-cancel="true"
              onClick={cancelPublishWorksBatch}>{t('deskBatchCancel')}</button>
          ) : null}
        </div>
        {publishWorksBatch === undefined ? null : (
          <ul className="iv-desk-batch" data-publish-works-batch="true">
            {publishWorksBatch.rows.map(row => {
              const record = row.recordId === undefined
                ? undefined
                : publishRecords.find(entry => entry.id === row.recordId)
              return (
                <li key={row.timelineId} data-publish-works-row={row.timelineId}
                  data-publish-works-status={row.status}>
                  <b>{row.timelineName}</b>
                  <i className="iv-hint">{t(`deskBatchStatus${row.status[0]!.toUpperCase()}${row.status.slice(1)}` as WorkbenchLocaleKey)}</i>
                  {row.reason === undefined ? null : <i className="iv-hint">{row.reason}</i>}
                  {record === undefined ? null : renderPublishStepList(record, false)}
                </li>
              )
            })}
          </ul>
        )}
        {publishActiveRecord === undefined ? null : renderPublishStepList(publishActiveRecord, true)}
        <details className="iv-disclosure" data-publish-approval-card="true">
          <summary className="iv-disclosure-head">
            <Icon name="check" size={11} />{t('deskApproval')}
            <Icon name="chevron" size={10} className="iv-caret" />
          </summary>
          <div className="iv-disclosure-body iv-tl-params">
            <p className="iv-hint">{t('deskApprovalNote')}</p>
            {publishActiveRecord?.approval === undefined ? null : (
              <p className="iv-hint" data-publish-approval-saved="true">
                {t('deskApprovalSummary')
                  .replace('{reviewer}', publishActiveRecord.approval.reviewer ?? t('deskApprovalAnonymous'))
                  .replace('{time}', clockTime(publishActiveRecord.approval.confirmedAt))
                  .replace('{pending}', String(publishActiveRecord.approval.pendingReviewNotes ?? 0))}
              </p>
            )}
            <input type="text" className="iv-input" data-publish-approval-reviewer="true"
              aria-label={t('deskApprovalReviewerPlaceholder')} placeholder={t('deskApprovalReviewerPlaceholder')}
              maxLength={40} value={publishApprovalReviewer}
              onChange={event => setPublishApprovalReviewer(event.target.value)} />
            <input type="text" className="iv-input" data-publish-approval-note="true"
              aria-label={t('deskApprovalNotePlaceholder')} placeholder={t('deskApprovalNotePlaceholder')}
              maxLength={200} value={publishApprovalNote}
              onChange={event => setPublishApprovalNote(event.target.value)} />
            <button type="button" className="iv-btn iv-btn--sm" data-publish-approval-save="true"
              disabled={publishActiveRecord === undefined} onClick={savePublishApproval}>
              {t('deskApprovalSave')}
            </button>
            {publishActiveRecord === undefined ? <p className="iv-hint">{t('deskApprovalNeedRecord')}</p> : null}
          </div>
        </details>
      </div>
        </div>
      </div>
      </>)}
      {/* ④ 发布记录台账（按项目筛选，独立账本不进项目包） */}
      <div className="iv-desk-section" data-publish-section="records">
        <h4 className="iv-desk-title">
          {onlyRecords ? null : <span>{t('deskRecords')}</span>}
          <div className="iv-desk-title-actions">
            <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-export="csv"
              onClick={() => downloadPublishRecords('csv')}>{t('deskExportCsv')}</button>
            <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-export="json"
              onClick={() => downloadPublishRecords('json')}>{t('deskExportJson')}</button>
            <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-refresh="true"
              onClick={() => { void loadPublishRecords(activeProject?.id) }}>
              {t('deskRefresh')}
            </button>
          </div>
        </h4>
        {publishRecords.length === 0
          ? <p className="iv-hint">{t('deskEmptyRecords')}</p>
          : (
            <ul className="iv-desk-records" data-publish-records="true">
              {/* `P2-5.3` 待发队列置顶：计划时间已到的排前面，其余保持新的在前 */}
              {[...publishRecords].sort((a, b) => {
                const due = (row: PublishRecord): number =>
                  row.plannedAt !== undefined && Date.parse(row.plannedAt) <= Date.now() ? 1 : 0
                return due(b) - due(a)
              }).map(record => {
                const stale = publishPlan !== undefined && publishPlan.timelineFingerprint !== record.timelineFingerprint
                const platform = PUBLISH_PLATFORMS.find(item => item.id === record.platform)
                const plannedDue = record.plannedAt !== undefined && Date.parse(record.plannedAt) <= Date.now()
                const cloudUrl = record.artifacts.cloudUrl
                const reviewUrl = record.artifacts.reviewUrl
                const post = record.platformPosts?.[record.platform]
                const form = publishPostForms[record.id] ?? {
                  postUrl: post?.postUrl ?? '', accountAlias: post?.accountAlias ?? '',
                  views: post?.metrics?.views === undefined ? '' : String(post.metrics.views),
                  likes: post?.metrics?.likes === undefined ? '' : String(post.metrics.likes),
                  comments: post?.metrics?.comments === undefined ? '' : String(post.metrics.comments),
                  note: post?.note ?? '',
                }
                const setForm = (patch: Partial<typeof form>): void => {
                  setPublishPostForms(current => ({ ...current, [record.id]: { ...form, ...patch } }))
                }
                return (
                  <li key={record.id} data-publish-record={record.id} data-publish-record-status={record.status}>
                    <div className="iv-desk-record-meta">
                      <b>{record.timelineName}</b>
                      <i>{platform?.name ?? record.platform} · {record.timelineFingerprint.slice(0, 8)}</i>
                      <i>{clockTime(record.createdAt)}</i>
                      <i data-publish-record-exits="true">{record.exits.join(' / ')}</i>
                    </div>
                    {stale ? <p className="iv-hint" data-publish-stale="true">{t('deskStale')}</p> : null}
                    {!plannedDue ? null : <p className="iv-hint" data-publish-planned-due="true">{t('deskPlannedDue')}</p>}
                    <div className="iv-desk-record-actions">
                      <button type="button" className="iv-btn iv-btn--sm" data-publish-record-steps="true"
                        onClick={() => setPublishActiveRecord(record)}>
                        {t('deskRecordSteps')}
                      </button>
                      <button type="button" className="iv-btn iv-btn--sm" data-publish-record-open-folder="true"
                        onClick={() => {
                          const path = record.artifacts.packageDir ?? record.artifacts.outputPath
                          if (path === undefined) { void api.revealOutputs(); return }
                          void api.revealExport(record.id).catch(() => { void api.revealOutputs() })
                        }}>
                        {t('deskOpenFolder')}
                      </button>
                      <button type="button" className="iv-btn iv-btn--sm" data-publish-record-studio="true"
                        onClick={() => openPublishStudioFor(record.platform, record.copy)}>
                        {t('deskOpenStudio')}
                      </button>
                      {cloudUrl === undefined || cloudUrl === '' ? null : (
                        <>
                          <button type="button" className="iv-btn iv-btn--sm" data-publish-record-cloud="true"
                            onClick={() => { window.open(cloudUrl, '_blank', 'noopener,noreferrer') }}>
                            {t('deskOpenCloud')}
                          </button>
                          <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-record-copy-cloud="true"
                            onClick={() => copyDeskText(cloudUrl, cloudUrl)}>
                            {t('deskCopyCloud')}
                          </button>
                        </>
                      )}
                      {reviewUrl === undefined || reviewUrl === '' ? null : (
                        <>
                          <button type="button" className="iv-btn iv-btn--sm" data-publish-record-review="true"
                            onClick={() => { window.open(reviewUrl, '_blank', 'noopener,noreferrer') }}>
                            {t('deskOpenReview')}
                          </button>
                          <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-record-copy-review="true"
                            onClick={() => copyDeskText(reviewUrl, reviewUrl)}>
                            {t('deskCopyReview')}
                          </button>
                        </>
                      )}
                      <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-record-remove="true"
                        onClick={() => {
                          void run(async () => {
                            await api.removePublishRecord(record.id)
                            setPublishRecords(current => current.filter(entry => entry.id !== record.id))
                            if (publishActiveRecord?.id === record.id) setPublishActiveRecord(undefined)
                          })
                        }}>
                        {t('deskRemoveRecord')}
                      </button>
                    </div>
                    {record.approval === undefined ? null : (
                      <p className="iv-hint" data-publish-record-approval="true">
                        {t('deskApprovalSummary')
                          .replace('{reviewer}', record.approval.reviewer ?? t('deskApprovalAnonymous'))
                          .replace('{time}', clockTime(record.approval.confirmedAt))
                          .replace('{pending}', String(record.approval.pendingReviewNotes ?? 0))}
                      </p>
                    )}
                    {post?.postUrl === undefined || post.postUrl === '' ? null : (
                      <button type="button" className="iv-btn iv-btn--sm iv-btn--ghost" data-publish-record-open-post="true"
                        onClick={() => { window.open(post.postUrl!, '_blank', 'noopener,noreferrer') }}>
                        {t('deskOpenPost')}
                      </button>
                    )}
                    <details className="iv-disclosure" data-publish-post-card="true">
                      <summary className="iv-disclosure-head">
                        <Icon name="sliders" size={11} />{t('deskPostCard')}
                        <Icon name="chevron" size={10} className="iv-caret" />
                      </summary>
                      <div className="iv-disclosure-body iv-tl-params" data-publish-post-form={record.id}>
                        <input type="url" className="iv-input" data-publish-post-url="true"
                          aria-label={t('deskPostUrlPlaceholder')} placeholder={t('deskPostUrlPlaceholder')}
                          value={form.postUrl} onChange={event => setForm({ postUrl: event.target.value })} />
                        <input type="text" className="iv-input" data-publish-post-alias="true"
                          aria-label={t('deskPostAliasPlaceholder')} placeholder={t('deskPostAliasPlaceholder')}
                          maxLength={40} value={form.accountAlias}
                          onChange={event => setForm({ accountAlias: event.target.value })} />
                        <div className="iv-desk-row">
                          <input type="number" min={0} className="iv-input iv-input--sm" data-publish-metric-views="true"
                            aria-label={t('deskMetricViews')} placeholder={t('deskMetricViews')}
                            value={form.views} onChange={event => setForm({ views: event.target.value })} />
                          <input type="number" min={0} className="iv-input iv-input--sm" data-publish-metric-likes="true"
                            aria-label={t('deskMetricLikes')} placeholder={t('deskMetricLikes')}
                            value={form.likes} onChange={event => setForm({ likes: event.target.value })} />
                          <input type="number" min={0} className="iv-input iv-input--sm" data-publish-metric-comments="true"
                            aria-label={t('deskMetricComments')} placeholder={t('deskMetricComments')}
                            value={form.comments} onChange={event => setForm({ comments: event.target.value })} />
                        </div>
                        <input type="text" className="iv-input" data-publish-post-note="true"
                          aria-label={t('deskPostNotePlaceholder')} placeholder={t('deskPostNotePlaceholder')}
                          maxLength={200} value={form.note} onChange={event => setForm({ note: event.target.value })} />
                        <button type="button" className="iv-btn iv-btn--sm" data-publish-post-save="true"
                          onClick={() => savePublishPost(record)}>
                          {t('deskPostSave')}
                        </button>
                      </div>
                    </details>
                    {record.artifacts.packageDir === undefined
                      ? null
                      : <p className="iv-hint" title={record.artifacts.packageDir}>{record.artifacts.packageDir}</p>}
                  </li>
                )
              })}
            </ul>
          )}
      </div>
    </div>
    )
  }

  return (

    <div
      className="iv"
      data-workbench-kind={kind}
      data-workbench-visible={tabVisible ? 'true' : 'false'}
      data-workbench-refreshed={String(refreshTick)}
      data-workbench-fullscreen={sidebarFullscreen ? 'true' : 'false'}
      data-workbench-health={health.status}
      data-workbench-save={saveState}
      data-workbench-projects={String(projects.length)}
      data-workbench-assets={String(assets.length)}
      data-workbench-tasks={String(tasks.length)}
      data-workbench-resources={String(resources.length)}
      data-workbench-episodes={String(episodes.length)}
      data-workbench-episode={activeEpisodeId ?? ''}
    >
      {/* ============ 顶栏：品牌 / 剧集 / 状态 / 操作 ============ */}
      <header
        className="iv-top"
        data-workbench-header="true"
        onDoubleClick={onWindowStripDoubleClick}
      >
        <div className="iv-brand" title={t('brandTagline')}>
          <BrandMark size={20} />
          <span className="iv-brand-text">
            <span className="iv-brand-name">{t('brandName')}</span>
            <span className="iv-brand-sub">{t('brandTagline')}</span>
          </span>
        </div>
        <span className="iv-top-sep" aria-hidden="true" />
        <div className="iv-proj">
          <span className="iv-micro">{t('sectionProject')}</span>
          {projects.length === 0
            ? <span className="iv-meta">{t('projectNone')}</span>
            : (
              <select
                className="iv-select"
                data-project-select="true"
                aria-label={t('sectionProject')}
                value={activeId ?? ''}
                onChange={event => { setActiveId(event.target.value) }}
                style={{ maxWidth: '180px' }}
              >
                {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
              </select>
            )}
          {/* P2：同名剧集合并去重入口——只在确有重名时出现，避免平时占地方 */}
          {dupeGroups.length === 0 ? null : (
            <button
              type="button"
              className="iv-btn iv-btn--sm iv-dupe-merge-btn"
              data-dupe-merge-open="true"
              title={t('dupeSeriesHint')}
              onClick={() => setDupeOpen(true)}
            >
              {t('dupeSeriesMerge')}
              <span className="iv-dupe-badge">{t('dupeSeriesBadge')
                .replace('{groups}', String(dupeGroups.length))
                .replace('{n}', String(dupeGroups.reduce((sum, group) => sum + group.projects.length, 0)))}</span>
            </button>
          )}
          {activeProject === undefined || renaming ? null : (
            <button
              type="button"
              className="iv-btn iv-btn--icon iv-btn--ghost iv-btn--sm"
              aria-label={t('rename')}
              title={t('rename')}
              onClick={() => { setRenaming(true); setRenameValue(activeProject.name); setSaveState('saved') }}
            >
              <Icon name="pencil" size={12} />
            </button>
          )}
          {activeProject === undefined ? null : (
            <>
              <button
                type="button"
                className={`iv-btn iv-btn--icon iv-btn--sm${confirming === activeProject.id ? ' iv-btn--danger' : ' iv-btn--danger-quiet'}`}
                aria-label={confirming === activeProject.id ? t('confirmRemove') : t('remove')}
                title={confirming === activeProject.id ? t('confirmRemove') : t('remove')}
                disabled={busy}
                onClick={() => {
                  if (confirming !== activeProject.id) {
                    setConfirming(activeProject.id)
                    setRemoveConfirm({ kind: 'project', id: activeProject.id }) // P2：同时亮出带数量的确认条
                    return
                  }
                  void run(async () => {
                    await apiRef.current.removeProject(activeProject.id)
                    setRemoveConfirm(undefined)
                    await loadProjects()
                  })
                }}
              >
                <Icon name={confirming === activeProject.id ? 'alert' : 'trash'} size={12} />
              </button>
              {confirming === activeProject.id
                ? (
                  <button
                    type="button"
                    className="iv-btn iv-btn--icon iv-btn--ghost iv-btn--sm"
                    aria-label={t('cancel')}
                    title={t('cancel')}
                    onClick={() => { setConfirming(undefined); setForceTarget(undefined) }}
                  >
                    <Icon name="x" size={12} />
                  </button>
                )
                : null}
            </>
          )}
          <span className="iv-newform">
            <input
              className="iv-input"
              aria-label={t('newProject')}
              placeholder={t('projectNamePlaceholder')}
              value={name}
              onChange={event => { setName(event.target.value) }}
            />
            <button
              type="button"
              className={`iv-btn iv-btn--sm${name.trim().length > 0 ? ' iv-btn--acc' : ''}`}
              title={name.trim().length === 0 ? t('createNeedsName') : undefined}
              disabled={busy || name.trim().length === 0}
              onClick={() => {
                void run(async () => {
                  const project = await apiRef.current.createProject(name.trim())
                  setName('')
                  await loadProjects()
                  setActiveId(project.id)
                })
              }}
            >
              {t('create')}
            </button>
          </span>
          {projects.length === 0
            ? (
              <button
                type="button"
                className="iv-btn iv-btn--sm"
                data-workbench-example-project="true"
                disabled={busy}
                onClick={() => {
                  void run(async () => {
                    const project = await apiRef.current.createProject(t('exampleProject'))
                    await loadProjects()
                    setActiveId(project.id)
                    // 示例内容：套用「快速图片」模板，让画布上立刻有东西可看
                    const template = WORKFLOW_TEMPLATES.find(candidate => candidate.id === 'quick-image')
                    if (template !== undefined) {
                      const id = newWorkbenchId('wfl')
                      const workflow = await apiRef.current.saveWorkflow({
                        id, projectId: project.id, name: template.id,
                        nodes: template.nodes.map((node, index) => ({
                          id: `${id}-${index}`, kind: node.kind,
                          position: { x: (index % 4) * 220, y: Math.floor(index / 4) * 160 },
                          params: node.params ?? defaultParams(node.kind),
                        })),
                        edges: template.edges.map(([from, to]) => ({ id: `${id}-${from}-${to}`, source: `${id}-${from}`, target: `${id}-${to}` })),
                      })
                      setWorkflow(workflow)
                      setWorkflowState('saved')
                    }
                    setNotice({ text: t('exampleProjectDone'), tone: 'info' })
                  })
                }}
              >
                <Icon name="box" size={11} />{t('exampleProject')}
              </button>
            )
            : null}
        </div>
        {activeId === undefined ? null : (
          <>
            <span className="iv-top-sep" aria-hidden="true" />
            <div className="iv-episode" data-workbench-episode-picker="true">
              <span className="iv-micro">{t('sectionEpisode')}</span>
              {episodes.length === 0
                ? <span className="iv-meta">{t('episodeNone')}</span>
                : (
                  <select
                    className="iv-select"
                    aria-label={t('sectionEpisode')}
                    data-episode-select="true"
                    value={activeEpisodeId ?? ''}
                    onChange={event => { setActiveEpisodeId(event.target.value); setEpisodeRenaming(false) }}
                    style={{ maxWidth: '150px' }}
                  >
                    {[...episodes].sort((a, b) => a.no - b.no).map(episode => (
                      <option key={episode.id} value={episode.id}>{episode.title}</option>
                    ))}
                  </select>
                )}
              {activeEpisode === undefined || episodeRenaming ? null : (
                <button
                  type="button"
                  className="iv-btn iv-btn--icon iv-btn--ghost iv-btn--sm"
                  data-episode-rename="true"
                  aria-label={t('episodeRename')}
                  title={t('episodeRename')}
                  onClick={() => { setEpisodeRenaming(true); setEpisodeRenameValue(activeEpisode.title); setEpisodeNoValue(String(activeEpisode.no)) }}
                >
                  <Icon name="pencil" size={12} />
                </button>
              )}
              {activeEpisode === undefined ? null : (
                <>
                  <button
                    type="button"
                    className={`iv-btn iv-btn--icon iv-btn--sm${confirming === activeEpisode.id ? ' iv-btn--danger' : ' iv-btn--danger-quiet'}`}
                    data-episode-remove="true"
                    aria-label={confirming === activeEpisode.id ? t('confirmRemove') : t('episodeRemove')}
                    title={confirming === activeEpisode.id ? t('confirmRemove') : t('episodeRemove')}
                    disabled={busy}
                    onClick={() => {
                      if (confirming !== activeEpisode.id) {
                        setConfirming(activeEpisode.id)
                        setForceTarget(undefined)
                        setRemoveConfirm({ kind: 'episode', id: activeEpisode.id }) // P2：带数量的确认条
                        return
                      }
                      removeActiveEpisode(forceTarget === activeEpisode.id)
                    }}
                  >
                    <Icon name={confirming === activeEpisode.id ? 'alert' : 'trash'} size={12} />
                  </button>
                  {confirming === activeEpisode.id
                    ? (
                      <button
                        type="button"
                        className="iv-btn iv-btn--icon iv-btn--ghost iv-btn--sm"
                        aria-label={t('cancel')}
                        title={t('cancel')}
                        onClick={() => { setConfirming(undefined); setForceTarget(undefined) }}
                      >
                        <Icon name="x" size={12} />
                      </button>
                    )
                    : null}
                </>
              )}
              <button
                type="button"
                className="iv-btn iv-btn--sm"
                data-episode-create="true"
                disabled={busy}
                title={t('episodeNew')}
                onClick={createEpisode}
              >
                <Icon name="plus" size={11} /><span className="iv-btn-txt">{t('episodeNew')}</span>
              </button>
              {forceTarget === activeEpisodeId && activeEpisode !== undefined
                ? (
                  <button
                    type="button"
                    className="iv-btn iv-btn--danger iv-btn--sm"
                    data-episode-force-remove="true"
                    disabled={busy}
                    onClick={() => { removeActiveEpisode(true) }}
                  >
                    {t('forceRemove')}
                  </button>
                )
                : null}
            </div>
          </>
        )}
        {/* 保存状态与右侧工具合成一个整体：窄档换行时一起下去靠右，
            不会出现「工具被甩到下一行最左边」的错位。 */}
        <div className="iv-top-end">
          <div className="iv-top-meta">
            {/* 后台任务常驻入口：不展开任务面板也知道还有事在跑；点一下展开并打开任务区。 */}
            {activeBackgroundCount > 0 ? (
              <button
                type="button"
                className="iv-chip iv-chip--run"
                data-workbench-background-chip="true"
                title={t('backgroundActiveHint')}
                onClick={() => {
                  setDockOpen(true)
                  setDockFolded(current => ({ ...current, tasks: false }))
                }}
              >
                <i className="iv-dot" aria-hidden="true" />
                {t('backgroundActive').replace('{n}', String(activeBackgroundCount))}
              </button>
            ) : null}
            <span className={saveChipClass(saveState)} title={saveState === 'failed' ? t('saveFailed') : undefined}>
              <i className="iv-dot" aria-hidden="true" />
              {t(saveState === 'dirty' ? 'saveDirty' : saveState === 'saving' ? 'saveSaving' : saveState === 'failed' ? 'saveFailed' : 'saveSaved')}
            </span>
            {/* P3：输出目录常驻状态——点开看当前路径与「去哪设置」说明（运行时改不了，须改宿主配置并重启） */}
            <button
              type="button"
              className={`iv-chip${guideOutputsDir.trim() === '' ? ' iv-chip--err' : ''}`}
              data-output-dir-chip="true"
              title={guideOutputsDir.trim() === '' ? t('outputDirUnsetWarn') : `${t('outputDirChipSet')}：${guideOutputsDir}`}
              onClick={() => { setOutputDirOpen(true) }}
            >
              <i className="iv-dot" aria-hidden="true" />
              {guideOutputsDir.trim() === '' ? t('outputDirChipUnset') : t('outputDirChipSet')}
            </button>
            {/* 健康状态只在异常 / 检测中时提示：正常的版本号收进帮助浮层（2026-11-20） */}
            {health.status === 'ok' ? null : (
              <span
                className={`iv-chip${health.status === 'checking' ? '' : ' iv-chip--err'}`}
                title={health.status === 'failed' ? health.message : undefined}
              >
                <i className="iv-dot" aria-hidden="true" />
                {healthText}
              </span>
            )}
            {/* 有新版本时顶栏也留一个入口：不打开帮助的人照样能看见（点击开帮助看详情）。 */}
            {updateStatus?.newer === true ? (
              <button
                type="button"
                className="iv-chip iv-chip--update"
                data-workbench-update-chip="true"
                title={t('helpUpdateHint')}
                onClick={() => { setHelpOpen(true) }}
              >
                <i className="iv-dot" aria-hidden="true" />
                {t('updateChip')} v{updateStatus.latest}
              </button>
            ) : null}
            <button
              type="button"
              className="iv-btn iv-btn--icon iv-btn--ghost iv-btn--sm"
              aria-label={t('refresh')}
              title={t('refresh')}
              disabled={busy}
              onClick={() => { void run(async () => { await loadProjects(); await loadOutputs(); await loadTasks() }) }}
            >
              <Icon name="refresh" />
            </button>
          </div>

          {/* 登录 / 帮助 / 工作台：吸附在最右侧，替换掉原「输出产物 / 素材 / 任务」三个统计块的位置。 */}
          <div className="iv-top-tools">
            <button
              type="button"
              className={`iv-btn iv-btn--sm iv-btn--ghost${connectOpen ? ' iv-btn--on' : ''}`}
              aria-label={authT('dialogTitle')}
              aria-expanded={connectOpen}
              data-workbench-connect-toggle="true"
              data-connect-signed-in={authLabel?.signedIn === true ? 'true' : 'false'}
              title={authT('dialogTitle')}
              onClick={() => { setConnectOpen(open => !open) }}
            >
              <Icon name="link" size={12} />
              <span className="iv-tools-txt">
                {authLabel?.signedIn === true && authLabel.label !== undefined
                  ? t('welcomeUser').replace('{name}', authLabel.label)
                  : t('loginThreeView')}
              </span>
            </button>
            <button
              type="button"
              className={`iv-btn iv-btn--icon iv-btn--ghost iv-btn--sm${helpOpen ? ' iv-btn--on' : ''}`}
              aria-label={t('railHelp')}
              aria-expanded={helpOpen}
              data-workbench-help-toggle="true"
              title={t('railHelp')}
              onClick={() => { setHelpOpen(open => !open) }}
            >
              <Icon name="help" />
            </button>
            <button
              type="button"
              className={`iv-btn iv-btn--icon iv-btn--ghost iv-btn--sm${dockOpen ? ' iv-btn--on' : ''}`}
              aria-label={t('tabTitle')}
              aria-pressed={dockOpen}
              title={t('tabTitle')}
              data-workbench-dock-toggle="true"
              onClick={() => { setDockOpen(open => !open) }}
            >
              <Icon name="layers" />
            </button>
          </div>
        </div>

        {/* 视图导航独占一行：四个模式是全产品的主动脉，压进上下文行会被剧集/集控件淹没。
            分隔线在换行后没有意义，视觉上隐藏，但保留节点（顶栏契约要求它存在）。 */}
        <span className="iv-top-sep iv-top-sep--stacked" aria-hidden="true" />
        <nav className="iv-modes" aria-label={t('tabTitle')}>
          {MODES.map(candidate => (
            <button
              key={candidate}
              type="button"
              className={`iv-modes-btn${candidate === mode ? ' on' : ''}`}
              data-mode={candidate}
              aria-label={t(MODE_KEYS[candidate])}
              aria-pressed={candidate === mode}
              title={t(MODE_KEYS[candidate])}
              onClick={() => { setMode(candidate) }}
            >
              <Icon name={MODE_ICONS[candidate]} size={14} />
              <span className="iv-modes-txt">{t(MODE_KEYS[candidate])}</span>
            </button>
          ))}
        </nav>
      </header>

      {/* ============ 演示模式提示条：说清数据来历，并且随时能清掉 / 再装回来 ============ */}
      {seedDemo === false || demoBannerHidden ? null : (
        <div
          className={`iv-demo-banner${demoPresent ? '' : ' iv-demo-banner--idle'}`}
          data-workbench-demo-banner="true"
          data-demo-present={String(demoPresent)}
        >
          <Icon name="sparkles" size={13} />
          <span className="iv-demo-banner-text">{demoPresent ? t('demoBanner') : t('demoBannerMissing')}</span>
          <span className="iv-demo-banner-actions">
            {demoPresent
              ? (
                <>
                  {/* 三个模式直达：演示的价值在于「走一遍」，不该让用户自己猜去哪看 */}
                  {(['script', 'workflow', 'timeline'] as const).map(candidate => (
                    <button
                      key={candidate}
                      type="button"
                      className="iv-btn iv-btn--sm iv-btn--ghost"
                      data-workbench-demo-goto={candidate}
                      onClick={() => setMode(candidate)}
                    >
                      {t(MODE_KEYS[candidate])}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="iv-btn iv-btn--sm iv-btn--ghost"
                    data-workbench-demo-clear="true"
                    disabled={demoBusy || busy}
                    onClick={clearDemo}
                  >
                    {t('demoClear')}
                  </button>
                </>
              )
              : null}
            <button
              type="button"
              className="iv-btn iv-btn--sm iv-btn--ghost"
              data-workbench-demo-reload="true"
              disabled={demoBusy || busy}
              onClick={reloadDemo}
            >
              {t('demoReload')}
            </button>
          </span>
          {/* 提示条是"第一次来"的东西：看过就成了噪音，给一个能关掉的出口（选择会记住） */}
          <button
            type="button"
            className="iv-demo-banner-close"
            data-workbench-demo-banner-close="true"
            aria-label={t('demoBannerDismiss')}
            title={t('demoBannerDismiss')}
            onClick={() => setDemoBannerVisible(false)}
          >
            <Icon name="x" size={12} />
          </button>
        </div>
      )}

      {/* ============ 改名行 ============ */}
      {renaming && activeProject !== undefined
        ? (
          <div className="iv-rename">
            <Icon name="pencil" />
            <input
              className="iv-input"
              aria-label={t('rename')}
              value={renameValue}
              onChange={event => {
                setRenameValue(event.target.value)
                const next = event.target.value.trim()
                setSaveState(next === activeProject.name || next === '' ? 'saved' : 'dirty')
              }}
            />
            <button
              type="button"
              className="iv-btn iv-btn--acc iv-btn--sm"
              disabled={busy || renameValue.trim() === ''}
              onClick={() => {
                void run(async () => {
                  setSaveState('saving')
                  try {
                    await apiRef.current.renameProject(activeProject.id, renameValue.trim())
                    await loadProjects()
                    setRenaming(false)
                    setSaveState('saved')
                  } catch (error) {
                    setSaveState('failed')
                    throw error
                  }
                })
              }}
            >
              {t('save')}
            </button>
            <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm" onClick={() => { setRenaming(false); setSaveState('saved') }}>
              {t('cancel')}
            </button>
          </div>
        )
        : null}

      {/* ============ 集改名行 ============ */}
      {episodeRenaming && activeEpisode !== undefined
        ? (
          <div className="iv-rename" data-episode-rename-row="true">
            <Icon name="pencil" />
            <label className="iv-plan-field" title={t('episodeNoHint')}>
              {t('episodeNo')}
              <input
                className="iv-input"
                data-episode-no="true"
                type="number"
                min={0}
                step={1}
                value={episodeNoValue}
                onChange={event => { setEpisodeNoValue(event.target.value) }}
                onKeyDown={event => {
                  if (event.key === 'Enter') saveEpisodeRename()
                  if (event.key === 'Escape') setEpisodeRenaming(false)
                }}
              />
            </label>
            <input
              className="iv-input"
              aria-label={t('episodeRename')}
              value={episodeRenameValue}
              onChange={event => { setEpisodeRenameValue(event.target.value) }}
              onKeyDown={event => {
                if (event.key === 'Enter') saveEpisodeRename()
                if (event.key === 'Escape') setEpisodeRenaming(false)
              }}
            />
            <button
              type="button"
              className="iv-btn iv-btn--acc iv-btn--sm"
              data-episode-rename-save="true"
              disabled={busy || episodeRenameValue.trim() === ''}
              onClick={saveEpisodeRename}
            >
              {t('save')}
            </button>
            <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm" onClick={() => setEpisodeRenaming(false)}>
              {t('cancel')}
            </button>
          </div>
        )
        : null}

      {/* ============ P2 删除二次确认条：写明连带数量 + 不可恢复 ============ */}
      {removeConfirm !== undefined && removeImpact !== undefined
        ? (
          <div className="iv-remove-confirm" data-remove-confirm={removeConfirm.kind} role="alertdialog">
            <div className="iv-remove-confirm-text">
              <strong>{removeImpact.title}</strong>
              <span>{removeImpact.body}</span>
              <span className="iv-remove-confirm-irrev">{t('removeIrreversible')}</span>
            </div>
            <div className="iv-remove-confirm-actions">
              <button
                type="button"
                className="iv-btn iv-btn--danger iv-btn--sm"
                data-remove-confirm-yes="true"
                disabled={busy}
                onClick={() => {
                  if (removeConfirm.kind === 'project') {
                    const target = projects.find(project => project.id === removeConfirm.id)
                    if (target === undefined) return
                    void run(async () => {
                      await apiRef.current.removeProject(target.id)
                      setConfirming(undefined)
                      setRemoveConfirm(undefined)
                      await loadProjects()
                    })
                  } else {
                    removeActiveEpisode(forceTarget === removeConfirm.id)
                  }
                }}
              >
                {t('removeConfirmYes')}
              </button>
              <button
                type="button"
                className="iv-btn iv-btn--ghost iv-btn--sm"
                data-remove-confirm-no="true"
                onClick={() => { setConfirming(undefined); setForceTarget(undefined); setRemoveConfirm(undefined) }}
              >
                {t('removeConfirmNo')}
              </button>
            </div>
          </div>
        )
        : null}

      {/* ============ 默认值摘要条 + 弹层 ============ */}
      {defaultRows.length === 0 && scriptModels.length === 0
        ? null
        : (
          <div className="iv-defaults" data-workbench-defaults="true" onDoubleClick={onWindowStripDoubleClick}>
            {/* 当前生效参数：标题 +「生成时自动套用」；参数按图像 / 视频 / 文本分组。
                展示内容固定为 1.1.10：图片模型/尺寸/风格/分辨率 + 视频模型/分辨率/时长/比例 + 文本模型只读；
                服务商 / 水印 / 已覆盖徽章只在「设置」弹层里，不放到条上。 */}
            <div className="iv-defaults-head">
              <Icon name="sliders" size={12} />
              <span className="iv-defaults-title">{t('defaultsTitle')}</span>
              <span className="iv-defaults-hint">{t('defaultsStripHint')}</span>
            </div>
            <div className="iv-defaults-body">
              {barRows.map(group => {
                if (group.rows.length === 0) return null
                return (
                  <div key={group.key} className="iv-def-group" data-defaults-group={group.key}>
                    <span className="iv-def-group-label">{t(group.key)}</span>
                    <div className="iv-def-group-items">
                      {group.rows.map(row => (
                        <span key={row.key} className="iv-def" data-workbench-default={row.key} data-default-source={row.source ?? 'none'}>
                          <i>{t(row.key)}</i><b>{row.display}</b>
                        </span>
                      ))}
                    </div>
                  </div>
                )
              })}
              {scriptModels.length === 0
                ? null
                : (
                  <div className="iv-def-group" data-defaults-group="text">
                    <span className="iv-def-group-label">{t('defaultsGroupText')}</span>
                    <div className="iv-def-group-items">
                      <span className="iv-def" data-workbench-text-model-row="true" data-default-source="none">
                        <i>{t('defaultTextModel')}</i>
                        <b>{(() => {
                          const picked = scriptModels.find(model => `${model.provider}::${model.id}` === scriptTextModel)
                          return picked === undefined ? scriptTextModel : `${picked.providerName} · ${picked.name}`
                        })()}</b>
                      </span>
                    </div>
                  </div>
                )}
            </div>
            <div className="iv-defaults-actions">
            <span className="iv-pop">
              <button
                type="button"
                className="iv-btn iv-btn--ghost iv-btn--sm"
                data-workbench-defaults-edit="true"
                onClick={() => {
                  setDefaultsDraft(Object.fromEntries(defaultRows.map(row => [row.field, row.value])))
                  setWatermarkDraft({
                    enabled: health.status === 'ok' && health.defaults?.watermarkEnabled === true,
                    text: health.status === 'ok' && typeof health.defaults?.watermarkText === 'string'
                      ? health.defaults.watermarkText : '',
                  })
                  // 白名单只靠 health 那次快照时可能为空（旧宿主/慢启动）：打开编辑器时补取一次，
                  // 拿不到就由编辑器里的提示条说明，而不是让每个下拉只剩「未设置」。
                  if (health.status === 'ok' && health.options === undefined) {
                    void run(async () => {
                      const options = await apiRef.current.defaultsOptions()
                      setHealth(current => current.status === 'ok' ? { ...current, options } : current)
                    })
                  }
                }}
              >
                <Icon name="sliders" />{t('defaultsEdit')}
              </button>
              {defaultsDraft === undefined ? null : (
                <div
                  className="iv-pop-panel"
                  ref={defaultsPanelRef}
                  tabIndex={-1}
                  data-workbench-defaults-editor="true"
                  role="dialog"
                  aria-modal="true"
                  aria-label={t('defaultsTitle')}
                >
                  <div className="iv-pop-head">
                    <Icon name="sliders" size={14} />
                    <span className="iv-pop-head-txt">
                      <b className="iv-pop-head-title">{t('defaultsTitle')}</b>
                      <span className="iv-pop-head-sub">{t('defaultsEditHint')}</span>
                    </span>
                  </div>
                  {options === undefined
                    ? <span className="iv-meta iv-meta--warn" data-defaults-options-missing="true">{t('defaultsOptionsMissing')}</span>
                    : null}
                  {DEFAULT_GROUPS.map(group => {
                    const rows = defaultRows.filter(row => group.fields.includes(row.field))
                    if (rows.length === 0) return null
                    return (
                      <div key={group.key} className="iv-pop-group">
                        <span className="iv-micro iv-pop-group-title">{t(group.key)}</span>
                        <div className="iv-pop-grid">
                          {rows.map(row => {
                            const current = defaultsDraft[row.field] ?? ''
                            // 模型下拉复用生成面板的 ModelPicker：目录动态、与高级参数同一口径。
                            if (row.field === 'imageModel' || row.field === 'videoModel') {
                              return (
                                <label key={row.key}>
                                  <span>{t(row.key)}</span>
                                  <ModelPicker
                                    api={apiRef.current} t={t}
                                    mediaMode={row.field === 'imageModel' ? 'image' : 'video'}
                                    value={current}
                                    onChange={model => {
                                      const next = { ...defaultsDraft, [row.field]: model }
                                      // 视频模型变了：已选分辨率不在新模型档位里就清空，避免保存一个非法档位
                                      if (row.field === 'videoModel') {
                                        const target = model === '' ? defaultVideoModel : model
                                        const allowed = videoResolutionOptionsFor(target)
                                        if ((next.videoResolution ?? '') !== '' && (allowed === undefined || !allowed.includes(next.videoResolution))) {
                                          next.videoResolution = ''
                                        }
                                      }
                                      setDefaultsDraft(next)
                                    }}
                                    selectAttrs={{ 'data-workbench-defaults-model': row.field }}
                                  />
                                </label>
                              )
                            }
                            const options = defaultsOptions(row.field)
                            // 防御：当前值不在白名单时补一个原值选项，避免 select 静默漂移到第一项
                            const known = options.some(option => option.value === current)
                            return (
                              <label key={row.key}>
                                <span>{t(row.key)}</span>
                                <select
                                  className="iv-select"
                                  aria-label={t(row.key)}
                                  value={current}
                                  onChange={event => { setDefaultsDraft({ ...defaultsDraft, [row.field]: event.target.value }) }}
                                >
                                  {known ? null : <option value={current}>{current}</option>}
                                  {options.map(option => (
                                    <option key={option.value} value={option.value}>{option.label}</option>
                                  ))}
                                </select>
                              </label>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                  {watermarkDraft === undefined
                    ? null
                    : (
                      <div className="iv-pop-group" data-workbench-defaults-watermark="true">
                        <span className="iv-micro iv-pop-group-title">{t('defaultsGroupWatermark')}</span>
                        <div className="iv-pop-grid">
                          <label>
                            <span>{t('watermarkEnabled')}</span>
                            <input
                              type="checkbox"
                              aria-label={t('watermarkEnabled')}
                              data-workbench-watermark-enabled="true"
                              checked={watermarkDraft.enabled}
                              onChange={event => { setWatermarkDraft({ ...watermarkDraft, enabled: event.target.checked }) }}
                            />
                          </label>
                          <label>
                            <span>{t('watermarkText')}</span>
                            <input
                              type="text"
                              className="iv-input"
                              aria-label={t('watermarkText')}
                              data-workbench-watermark-text="true"
                              maxLength={40}
                              value={watermarkDraft.text}
                              placeholder={t('watermarkTextPlaceholder')}
                              onChange={event => { setWatermarkDraft({ ...watermarkDraft, text: event.target.value }) }}
                            />
                          </label>
                        </div>
                        <span className="iv-meta">{t('watermarkTextHint')}</span>
                      </div>
                    )}
                  {scriptModels.length === 0
                    ? null
                    : (
                      <div className="iv-pop-group">
                        <span className="iv-micro iv-pop-group-title">{t('defaultsGroupText')}</span>
                        <div className="iv-pop-grid">
                          <label>
                            <span>{t('defaultTextModel')}</span>
                            <select
                              className="iv-select"
                              aria-label={t('defaultTextModel')}
                              data-workbench-defaults-text-model="true"
                              value={scriptTextModel}
                              onChange={event => { setScriptTextModel(event.target.value) }}
                            >
                              {scriptModels.map(model => (
                                <option key={`${model.provider}::${model.id}`} value={`${model.provider}::${model.id}`}>
                                  {model.providerName} · {model.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                        <span className="iv-meta">{t('defaultsTextModelHint')}</span>
                      </div>
                    )}
                  <div className="iv-pop-foot">
                    <span className="iv-meta">{t('defaultsEditHint')}</span>
                    <button
                      type="button"
                      className="iv-btn iv-btn--acc iv-btn--sm"
                      data-workbench-defaults-save="true"
                      disabled={busy}
                      onClick={() => {
                        void run(async () => {
                          // 启用加水印必须有名称：否则「已启用但无可显示的名字」会让用户以为水印生效。
                          if (watermarkDraft !== undefined && watermarkDraft.enabled && watermarkDraft.text.trim() === '') {
                            setNotice({ text: t('watermarkNameRequired'), tone: 'error' })
                            return
                          }
                          const patch: Record<string, string | number | boolean | null> = {}
                          for (const row of defaultRows) {
                            // 水印两项走 watermarkDraft（布尔开关 + 可空文字），不按字符串下拉处理。
                            if (row.field === 'watermarkEnabled' || row.field === 'watermarkText') continue
                            const next = (defaultsDraft[row.field] ?? '').trim()
                            const current = row.value
                            if (next === current) continue
                            patch[row.field] = next === '' ? null : /duration/i.test(row.field) ? Number(next) : next
                          }
                          // 水印只在真的改动时下发：开关跟 health 现值比，文字 trim 后比。
                          if (watermarkDraft !== undefined) {
                            const enabledNow = health.status === 'ok' && health.defaults?.watermarkEnabled === true
                            const textNow = health.status === 'ok' && typeof health.defaults?.watermarkText === 'string'
                              ? health.defaults.watermarkText : ''
                            if (watermarkDraft.enabled !== enabledNow) patch.watermarkEnabled = watermarkDraft.enabled
                            const textNext = watermarkDraft.text.trim()
                            if (textNext !== textNow) patch.watermarkText = textNext === '' ? null : textNext
                          }
                          if (Object.keys(patch).length > 0) await apiRef.current.saveDefaults(patch)
                          setDefaultsDraft(undefined)
                          setWatermarkDraft(undefined)
                          const facts = await apiRef.current.health()
                          setHealth(healthStateFromFacts(facts))
                          // 默认模型变了：让所有 ModelPicker 重新读取目录/默认标签，避免
                          // 参数条已是新默认、下拉还停在旧默认。
                          notifyModelCatalogRefreshed()
                          setNotice({ text: t('defaultsSaved'), tone: 'info' })
                        })
                      }}
                    >
                      {t('defaultsSave')}
                    </button>
                    <button
                      type="button"
                      className="iv-btn iv-btn--ghost iv-btn--sm"
                      data-workbench-defaults-cancel="true"
                      onClick={() => { setDefaultsDraft(undefined); setWatermarkDraft(undefined) }}
                    >
                      {t('defaultsCancel')}
                    </button>
                  </div>
                </div>
              )}
            </span>
            {/* 模型详情：入口在参数条最右侧，内容在弹窗里（内部滚动） */}
            <button
              type="button"
              className="iv-btn iv-btn--ghost iv-btn--sm"
              data-model-details-toggle="true"
              aria-expanded={modelDetailsOpen}
              aria-haspopup="dialog"
              aria-controls="iv-model-details"
              style={{ marginLeft: 'auto' }}
              onClick={() => { setModelDetailsOpen(value => !value) }}
            >
              <Icon name="sliders" size={14} />{t('modelDetails')}
              <span aria-hidden="true" style={{ fontSize: 10 }}>{modelDetailsOpen ? '▴' : '▾'}</span>
            </button>            </div>
          </div>
        )}

      {/* ============ 模型能力（公共信息：跟着生效参数展示，不归某个模块）============ */}
      {/* 模型详情是「查阅」面：内容多到一屏放不下，所以走弹窗 + 内部滚动，
          不再在参数条下方整块撑开（那会把工作区挤掉且没有滚动条）。 */}

      {/* ============ 提示条 ============ */}
      {notice === undefined ? null : (
        <p
          className={`iv-notice${notice.tone === 'error' ? ' iv-notice--error' : ''}`}
          role={notice.tone === 'error' ? 'alert' : 'status'}
          aria-live={notice.tone === 'error' ? 'assertive' : 'polite'}
        >
          <Icon name={notice.tone === 'error' ? 'alert' : 'check'} />
          <span>{notice.tone === 'error' ? `${t('failed')}: ` : ''}{notice.text}</span>
        </p>
      )}

      {/* ============ 身体：左图标栏 + 主区 ============ */}
      <div className="iv-body">

        <main className="iv-main">
          {/* ============ 模式页 ============ */}
          <section className="iv-page" aria-label={t(MODE_KEYS[mode])}>
            {mode === 'quick'
              ? (
                <>
                <section className="iv-pane iv-pane--compact" data-workbench-pane="paneCreate">
                  <PaneBoundary label={t('modeQuick')} t={t}>
                  {/* v1.2：内容生产是主体，提取提示词降级为 pane 头部右侧的次级入口（data-quick-tab 不能丢） */}
                  <div className="iv-quick-tabs iv-quick-tabs--minor" role="tablist" data-quick-tabs="true">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={quickTab === 'produce'}
                      className={`iv-btn iv-btn--ghost iv-btn--sm${quickTab === 'produce' ? ' is-active' : ''}`}
                      data-quick-tab="produce"
                      onClick={() => { setQuickTab('produce') }}
                    >
                      <Icon name="sparkles" size={12} /> {t('quickTabProduce')}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={quickTab === 'prompt'}
                      className={`iv-btn iv-btn--ghost iv-btn--sm${quickTab === 'prompt' ? ' is-active' : ''}`}
                      data-quick-tab="prompt"
                      onClick={() => { setQuickTab('prompt') }}
                    >
                      <Icon name="script" size={12} /> {t('quickTabPrompt')}
                    </button>
                  </div>
                  {quickTab === 'produce'
                    ? (<>
                  {/* v1.2：module 容器只作测试元数据；编号徽标、说明与折叠按钮已删除。
                      openModules/toggleModule 与样式仍保留给 pipeline / episode 使用。 */}
                  <div className="iv-modules iv-modules--quick" data-quick-modules="true">
                  <section className="iv-module iv-module--quick" data-module="quick">
                    <span className="iv-module-title" data-module-title="quick" hidden>{t('moduleQuick')}</span>
                    <div className="iv-module-body" data-module-body="quick">
                  <div className="iv-quick-create">
                    {/* 模块头已经有一句白话说明（moduleQuickDesc），这里只留"三步流程"这种能扫的，
                        不再堆两段解释性长文（截图反馈：进页面先看到三行灰字，提示词框被挤到下面）。 */}
                    {busy ? <span className="iv-meta">{t('busy')}</span> : null}
                    {/* 生成方式：上提为表单第一行 */}
                    <div className="iv-create-tabs" role="tablist" aria-label={t('generateHeading')} data-create-tabs="true">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={createTab === 'video'}
                        className={`iv-btn${createTab === 'video' ? ' iv-btn--acc' : ''}`}
                        data-create-tab="video"
                        onClick={() => { setCreateTab('video') }}
                      >
                        <Icon name="film" size={14} /> {t('createTabVideo')}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={createTab === 'image'}
                        className={`iv-btn${createTab === 'image' ? ' iv-btn--acc' : ''}`}
                        data-create-tab="image"
                        onClick={() => { setCreateTab('image') }}
                      >
                        <Icon name="image" size={14} /> {t('createTabImage')}
                      </button>
                    </div>
                    {createTab !== 'image'
                      ? null
                      : (
                    <div className="iv-create-panel" role="tabpanel" data-create-panel="image">
                      <div className="iv-qc-field">
                        <div className="iv-qc-field-head">
                          <label className="iv-qc-field-label" htmlFor="iv-quick-prompt">{t('generatePromptLabel')}</label>
                          <div className="iv-qc-field-actions">
                            <span className="iv-qc-field-hint">{t('quickGenShortcut')}</span>
                            {/* disabled 按钮不触发原生 hover，原因挂外层包装才弹得出；可按原因给不同文案 */}
                            <span
                              className="iv-tip-wrap"
                              data-generate-prompt-save-wrap="true"
                              title={imageJob !== undefined
                                ? t('generating')
                                : activeId === undefined
                                  ? t('generateBlockNoEpisode')
                                  : generateImagePrompt.trim() === ''
                                    ? t('generateBlockNoPrompt')
                                    : t('generatePromptAddLibrary')}
                            >
                              <button
                                type="button"
                                className="iv-btn iv-btn--ghost iv-btn--sm"
                                data-generate-prompt-save-library="true"
                                disabled={imageJob !== undefined || generateImagePrompt.trim() === '' || activeId === undefined}
                                onClick={() => { addPromptToLibrary(generateImagePrompt) }}
                              >
                                {t('generatePromptAddLibrary')}
                              </button>
                            </span>
                          </div>
                        </div>
                        <textarea
                          id="iv-quick-prompt"
                          className="iv-input iv-textarea"
                          rows={4}
                          value={generateImagePrompt}
                          placeholder={t('generatePromptPlaceholder')}
                          data-generate-prompt="true"
                          disabled={imageJob !== undefined}
                          onChange={event => setGenerateImagePrompt(event.target.value)}
                          onKeyDown={event => {
                            if (!(event.metaKey || event.ctrlKey) || event.key !== 'Enter') return
                            event.preventDefault()
                            if (imageJob === undefined && activeId !== undefined) void runGenerate('image')
                          }}
                        />
                      </div>
                      {/* 提示词技能：提交前先让文本模型按技能正文改写提示词 */}
                      <div className="iv-qc-field iv-qc-field--skill">
                        <div className="iv-qc-field-head">
                          <label className="iv-qc-field-label" htmlFor="iv-quick-skill-image">{t('quickSkillLabel')}</label>
                        </div>
                        <select
                          id="iv-quick-skill-image"
                          className="iv-select"
                          data-generate-skill="image"
                          value={generateImageSkillId}
                          disabled={imageJob !== undefined || rewritingPrompt}
                          onChange={event => setGenerateImageSkillId(event.target.value)}
                        >
                          <option value="">{t('quickSkillNone')}</option>
                          {promptSkills.filter(skill => skill.mediaMode === 'image').map(skill => (
                            <option key={`prompt-${skill.name}`} value={skill.name} title={skill.description}>
                              {promptSkillLabel(skill.name, t)}
                            </option>
                          ))}
                          {directorSkills.map(skill => (
                            <option key={skill.id} value={skill.id} title={skill.description}>{skill.name}</option>
                          ))}
                        </select>
                      </div>
                      {/* `F2` 多参考图：缩略图网格；首图即底图，上移/下移按钮已移除，排序走拖拽 */}
                      <div className="iv-qc-field">
                        <div className="iv-qc-field-head">
                          <label className="iv-qc-field-label">{t('quickRefsLabel')} ({generateImages.length}/{MAX_REFERENCE_IMAGES})</label>
                          <div className="iv-qc-field-actions">
                            {generateImages.length === 0
                              ? null
                              : (
                                <button
                                  type="button"
                                  className="iv-btn iv-btn--ghost iv-btn--sm"
                                  onClick={() => { setGenerateImages([]); setRefDragFrom(undefined); setRefDropAt(undefined) }}
                                >
                                  {t('generateClearReference')}
                                </button>
                              )}
                            {generateImages.length >= MAX_REFERENCE_IMAGES
                              ? <span className="iv-meta">{t('generateRefsFull')}</span>
                              : null}
                          </div>
                        </div>
                        <div
                          className="iv-refs iv-ref-zone"
                          data-generate-refs="true"
                          data-ref-dropzone={refDragOver ? 'true' : undefined}
                          onDragOver={event => {
                            if (!event.dataTransfer.types.includes(ASSET_DRAG_TYPE)) return
                            event.preventDefault()
                            event.dataTransfer.dropEffect = 'copy'
                            setRefDragOver(true)
                          }}
                          onDragLeave={() => { setRefDragOver(false) }}
                          onDrop={event => { onReferenceDrop(event, 'image', addReferenceImage) }}
                        >
                          {/* 网格与添加入口都恒定渲染：0→1 张切换时 picker 不卸载，keepOpen 状态不丢 */}
                          <div className="iv-ref-grid">
                            {generateImages.map((path, index) => (
                              <div
                                key={path}
                                className={`iv-ref-cell${index === 0 ? ' iv-ref-cell--base' : ''}`}
                                data-generate-ref={path}
                                data-generate-ref-index={String(index)}
                                data-ref-drop={refDropAt === index && refDragFrom !== index ? 'true' : undefined}
                                draggable
                                onDragStart={event => {
                                  event.dataTransfer.setData('text/plain', path)
                                  event.dataTransfer.effectAllowed = 'move'
                                  setRefDragFrom(index)
                                }}
                                onDragOver={event => {
                                  if (refDragFrom === undefined) return
                                  event.preventDefault()
                                  setRefDropAt(index)
                                }}
                                onDrop={event => {
                                  event.preventDefault()
                                  const from = refDragFrom
                                  setRefDragFrom(undefined)
                                  setRefDropAt(undefined)
                                  if (from !== undefined) moveReferenceImage(from, index)
                                }}
                                onDragEnd={() => { setRefDragFrom(undefined); setRefDropAt(undefined) }}
                              >
                                <button
                                  type="button"
                                  className="iv-ref-thumb-wrap"
                                  data-generate-ref-preview={path}
                                  title={t('generateRefsPreviewHint')}
                                  aria-label={`${t('generateRefsPreviewHint')} ${baseName(path)}`}
                                  onClick={() => { previewAsset(path, 'image') }}
                                >
                                  <img className="iv-ref-thumb" src={`/outputs/${encodeURIComponent(baseName(path))}`} alt="" />
                                </button>
                                <span className="iv-ref-base-badge">{t('referenceImageTag').replace('{n}', String(referenceImageNumber(index)))}</span>
                                <button
                                  type="button"
                                  className="iv-ref-remove"
                                  data-generate-ref-remove={path}
                                  aria-label={`${t('remove')} ${baseName(path)}`}
                                  title={t('remove')}
                                  onClick={() => { setGenerateImages(generateImages.filter(candidate => candidate !== path)) }}
                                >
                                  <Icon name="x" size={10} />
                                </button>
                              </div>
                            ))}
                            {generateImages.length < MAX_REFERENCE_IMAGES
                              ? (
                                <div className="iv-ref-add-cell">
                                  <RefPickField
                                    id="refs"
                                    label={t('quickRefsAdd')}
                                    t={t}
                                    assets={imageAssets}
                                    resources={resources}
                                    kind="image"
                                    keepOpen
                                    picked={path => generateImages.includes(path)}
                                    onPick={addReferenceImage}
                                    triggerData={{ 'data-generate-refs-pick': 'true' }}
                                  />
                                </div>
                              )
                              : null}
                          </div>
                          {generateImages.length === 0
                            ? <span className="iv-ref-empty-hint">{t('quickRefsEmptyHint')}</span>
                            : null}
                        </div>
                      </div>
                      {/* 高级参数：默认折叠；当前值在标题栏回显。T1 候选下拉来自宿主 health.options，空值 = 跟随默认 */}
                      <details className="iv-advanced" data-image-advanced="true">
                        <summary className="iv-advanced-head">
                          <Icon name="sliders" size={14} />
                          <span className="iv-advanced-title">{t('quickAdvanced')}</span>
                          <span className="iv-advanced-defaults" data-generate-size-summary="true">
                            {t('quickAdvancedDefaults')
                              .replace('{model}', generateImageModel || '—')
                              .replace('{size}', generateParamDisplay('imageSize', generateSize))}
                          </span>
                          <Icon className="iv-advanced-caret" name="chevron" size={10} />
                        </summary>
                        <div className="iv-advanced-body">
                          <div className="iv-advanced-grid">
                            <div className="iv-qc-field">
                              <label className="iv-qc-field-label">{t('defaultImageSize')}</label>
                              <select
                                className="iv-select"
                                aria-label={t('defaultImageSize')}
                                data-generate-size="true"
                                value={generateSize}
                                disabled={imageJob !== undefined}
                                onChange={event => setGenerateSize(event.target.value)}
                              >
                                {generateParameterOptions('imageSize').map(option => (
                                  <option key={option.value} value={option.value}>{option.label}</option>
                                ))}
                              </select>
                            </div>
                            <div className="iv-qc-field">
                              <label className="iv-qc-field-label">{t('generateImageModel')}</label>
                              <ModelPicker
                                api={apiRef.current} t={t} mediaMode="image"
                                value={generateImageModel} onChange={setGenerateImageModel}
                                disabled={imageJob !== undefined}
                              />
                            </div>
                          </div>
                        </div>
                      </details>
                      {/* 唯一主按钮：文案跟着生成方式走；生成中就地变成"取消生成" */}
                      <div className="iv-gen-actions" data-generate-actions="true">
                        <div className="iv-gen-separator" aria-hidden="true" />
                        <button
                          type="button"
                          className={`iv-btn iv-btn--lg iv-gen-btn${imageJob !== undefined ? ' iv-btn--danger' : ' iv-btn--acc'}`}
                          aria-busy={imageJob !== undefined ? true : undefined}
                          data-generate-image="true"
                          disabled={rewritingPrompt || activeId === undefined || (imageJob !== undefined && imageJob.cancelling) || (imageJob === undefined && generateImagePrompt.trim() === '')}
                          onClick={() => {
                            if (imageJob !== undefined) { cancelGenerate('image'); return }
                            void runGenerate('image')
                          }}
                        >
                          {imageJob !== undefined ? (imageJob.cancelling ? t('generateCancelling') : t('generateCancel')) : rewritingPrompt ? t('generateRewriting') : t('generateImage')}
                        </button>
                        <span className="iv-gen-shortcut" aria-hidden="true">{t('quickGenShortcut')}</span>
                      </div>
                      {renderGenerateBlock('image')}
                    </div>
                      )}
                    {createTab !== 'video'
                      ? null
                      : (
                    <div className="iv-create-panel" role="tabpanel" data-create-panel="video">
                      <div className="iv-qc-field">
                        <div className="iv-qc-field-head">
                          <label className="iv-qc-field-label" htmlFor="iv-quick-prompt-video">{t('generatePromptLabel')}</label>
                          <span className="iv-qc-field-hint">{t('quickGenShortcut')}</span>
                        </div>
                        <textarea
                          id="iv-quick-prompt-video"
                          className="iv-input iv-textarea"
                          rows={4}
                          value={generateVideoPrompt}
                          placeholder={t('generatePromptPlaceholder')}
                          data-generate-prompt-video="true"
                          disabled={videoJob !== undefined}
                          onChange={event => setGenerateVideoPrompt(event.target.value)}
                          onKeyDown={event => {
                            if (!(event.metaKey || event.ctrlKey) || event.key !== 'Enter') return
                            event.preventDefault()
                            if (videoJob === undefined && activeId !== undefined) void runGenerate('video')
                          }}
                        />
                      </div>
                      {/* 提示词技能：与生图各自独立，提交前先改写提示词 */}
                      <div className="iv-qc-field iv-qc-field--skill">
                        <div className="iv-qc-field-head">
                          <label className="iv-qc-field-label" htmlFor="iv-quick-skill-video">{t('quickSkillLabel')}</label>
                        </div>
                        <select
                          id="iv-quick-skill-video"
                          className="iv-select"
                          data-generate-skill="video"
                          value={generateVideoSkillId}
                          disabled={videoJob !== undefined || rewritingPrompt}
                          onChange={event => setGenerateVideoSkillId(event.target.value)}
                        >
                          <option value="">{t('quickSkillNone')}</option>
                          {promptSkills.filter(skill => skill.mediaMode === 'video').map(skill => (
                            <option key={`prompt-${skill.name}`} value={skill.name} title={skill.description}>
                              {promptSkillLabel(skill.name, t)}
                            </option>
                          ))}
                          {directorSkills.map(skill => (
                            <option key={skill.id} value={skill.id} title={skill.description}>{skill.name}</option>
                          ))}
                        </select>
                      </div>
                      {/* `G4` 视频槽：首帧 / 尾帧 / 参考视频 + 真人、续写；都支持素材库拖入 */}
                      <div className="iv-refs" data-video-slots="true">
                        <div
                          className="iv-slot-row"
                          data-slot-drop={slotDrag === 'first' ? 'true' : undefined}
                          onDragOver={event => {
                            if (!event.dataTransfer.types.includes(ASSET_DRAG_TYPE)) return
                            event.preventDefault()
                            event.dataTransfer.dropEffect = 'copy'
                            setSlotDrag('first')
                          }}
                          onDragLeave={() => { setSlotDrag(undefined) }}
                          onDrop={event => { setSlotDrag(undefined); onReferenceDrop(event, 'image', setFirstFrame) }}
                        >
                          <span className="iv-meta">{t('videoFirstFrame')}：</span>
                          {generateVideoFirstFrame === undefined
                            ? <span className="iv-meta">{t('generateReferenceNone')}</span>
                            : (
                              <>
                                <button
                                  type="button"
                                  className="iv-ref-open iv-chip"
                                  data-video-first-frame-preview={generateVideoFirstFrame}
                                  title={`${t('generateRefsPreviewHint')} · ${baseName(generateVideoFirstFrame)}`}
                                  onClick={() => { previewAsset(generateVideoFirstFrame, 'image') }}
                                >
                                  <img className="iv-ref-thumb" src={`/outputs/${encodeURIComponent(baseName(generateVideoFirstFrame))}`} alt="" />
                                  <span className="iv-ellipsis">{baseName(generateVideoFirstFrame)}</span>
                                </button>
                                <button
                                  type="button"
                                  className="iv-btn iv-btn--ghost iv-btn--sm"
                                  onClick={() => { setGenerateVideoFirstFrame(undefined) }}
                                >
                                  {t('resourceClear')}
                                </button>
                              </>
                            )}
                          <RefPickField
                            id="firstFrame"
                            label={t('videoFirstFramePick')}
                            t={t}
                            assets={imageAssets}
                            resources={resources}
                            kind="image"
                            picked={path => generateVideoFirstFrame === path}
                            onPick={setFirstFrame}
                          />
                        </div>
                        {/* 视频参考图（多张，统一标号）；与首帧/尾帧/参考视频独立，用于替换人物、锁定身份或风格 */}
                        <div className="iv-qc-field" data-video-reference-images="true">
                          <div className="iv-qc-field-head">
                            <label className="iv-qc-field-label">
                              {t('quickRefsLabel')} ({generateVideoReferenceImages.length}/{MAX_REFERENCE_IMAGES})
                            </label>
                            <div className="iv-qc-field-actions">
                              {generateVideoReferenceImages.length === 0
                                ? null
                                : (
                                  <button
                                    type="button"
                                    className="iv-btn iv-btn--ghost iv-btn--sm"
                                    onClick={() => {
                                      setGenerateVideoReferenceImages([])
                                      setVideoRefDragFrom(undefined)
                                      setVideoRefDropAt(undefined)
                                    }}
                                  >
                                    {t('generateClearReference')}
                                  </button>
                                )}
                              {generateVideoReferenceImages.length >= MAX_REFERENCE_IMAGES
                                ? <span className="iv-meta">{t('generateRefsFull')}</span>
                                : null}
                            </div>
                          </div>
                          <div
                            className="iv-refs iv-ref-zone"
                            data-video-refs="true"
                            data-ref-dropzone={videoRefDragOver ? 'true' : undefined}
                            onDragOver={event => {
                              if (!event.dataTransfer.types.includes(ASSET_DRAG_TYPE)) return
                              event.preventDefault()
                              event.dataTransfer.dropEffect = 'copy'
                              setVideoRefDragOver(true)
                            }}
                            onDragLeave={() => { setVideoRefDragOver(false) }}
                            onDrop={event => { setVideoRefDragOver(false); onReferenceDrop(event, 'image', addVideoReferenceImage) }}
                          >
                            <div className="iv-ref-grid">
                              {generateVideoReferenceImages.map((path, index) => (
                                <div
                                  key={path}
                                  className="iv-ref-cell"
                                  data-video-ref={path}
                                  data-video-ref-index={String(index)}
                                  data-ref-drop={videoRefDropAt === index && videoRefDragFrom !== index ? 'true' : undefined}
                                  draggable
                                  onDragStart={event => {
                                    event.dataTransfer.setData('text/plain', path)
                                    event.dataTransfer.effectAllowed = 'move'
                                    setVideoRefDragFrom(index)
                                  }}
                                  onDragOver={event => {
                                    if (videoRefDragFrom === undefined) return
                                    event.preventDefault()
                                    setVideoRefDropAt(index)
                                  }}
                                  onDrop={event => {
                                    event.preventDefault()
                                    const from = videoRefDragFrom
                                    setVideoRefDragFrom(undefined)
                                    setVideoRefDropAt(undefined)
                                    if (from !== undefined) moveVideoReferenceImage(from, index)
                                  }}
                                  onDragEnd={() => { setVideoRefDragFrom(undefined); setVideoRefDropAt(undefined) }}
                                >
                                  <button
                                    type="button"
                                    className="iv-ref-thumb-wrap"
                                    data-video-ref-preview={path}
                                    title={t('generateRefsPreviewHint')}
                                    aria-label={`${t('generateRefsPreviewHint')} ${baseName(path)}`}
                                    onClick={() => { previewAsset(path, 'image') }}
                                  >
                                    <img className="iv-ref-thumb" src={`/outputs/${encodeURIComponent(baseName(path))}`} alt="" />
                                  </button>
                                  <span className="iv-ref-base-badge">
                                    {t('referenceImageTag').replace('{n}', String(referenceImageNumber(index)))}
                                  </span>
                                  <button
                                    type="button"
                                    className="iv-ref-remove"
                                    data-video-ref-remove={path}
                                    aria-label={`${t('remove')} ${baseName(path)}`}
                                    title={t('remove')}
                                    onClick={() => {
                                      setGenerateVideoReferenceImages(generateVideoReferenceImages.filter(candidate => candidate !== path))
                                    }}
                                  >
                                    <Icon name="x" size={10} />
                                  </button>
                                </div>
                              ))}
                              {generateVideoReferenceImages.length < MAX_REFERENCE_IMAGES
                                ? (
                                  <div className="iv-ref-add-cell">
                                    <RefPickField
                                      id="videoRefs"
                                      label={t('quickRefsAdd')}
                                      t={t}
                                      assets={imageAssets}
                                      resources={resources}
                                      kind="image"
                                      keepOpen
                                      picked={path => generateVideoReferenceImages.includes(path)}
                                      onPick={addVideoReferenceImage}
                                      triggerData={{ 'data-video-refs-pick': 'true' }}
                                    />
                                  </div>
                                )
                                : null}
                            </div>
                            {generateVideoReferenceImages.length === 0
                              ? <span className="iv-ref-empty-hint">{t('quickRefsEmptyHint')}</span>
                              : null}
                          </div>
                        </div>
                        <div
                          className="iv-slot-row"
                          data-slot-drop={slotDrag === 'last' ? 'true' : undefined}
                          onDragOver={event => {
                            if (!event.dataTransfer.types.includes(ASSET_DRAG_TYPE)) return
                            event.preventDefault()
                            event.dataTransfer.dropEffect = 'copy'
                            setSlotDrag('last')
                          }}
                          onDragLeave={() => { setSlotDrag(undefined) }}
                          onDrop={event => { setSlotDrag(undefined); onReferenceDrop(event, 'image', setGenerateLastFrame) }}
                        >
                          <span className="iv-meta">{t('videoLastFrame')}：</span>
                          {generateLastFrame === undefined
                            ? <span className="iv-meta">{t('generateReferenceNone')}</span>
                            : (
                              <>
                                <button
                                  type="button"
                                  className="iv-ref-open iv-chip"
                                  data-video-last-frame-preview={generateLastFrame}
                                  title={`${t('generateRefsPreviewHint')} · ${baseName(generateLastFrame)}`}
                                  onClick={() => { previewAsset(generateLastFrame, 'image') }}
                                >
                                  <img className="iv-ref-thumb" src={`/outputs/${encodeURIComponent(baseName(generateLastFrame))}`} alt="" />
                                  <span className="iv-ellipsis">{baseName(generateLastFrame)}</span>
                                </button>
                                <button
                                  type="button"
                                  className="iv-btn iv-btn--ghost iv-btn--sm"
                                  onClick={() => { setGenerateLastFrame(undefined) }}
                                >
                                  {t('resourceClear')}
                                </button>
                              </>
                            )}
                          <button
                            type="button"
                            className="iv-btn iv-btn--ghost iv-btn--sm"
                            data-video-last-frame-use="true"
                            disabled={currentAsset?.kind !== 'image'}
                            title={currentAsset?.kind === 'image' ? t('generateUseSelected') : t('generateUseSelectedImageHint')}
                            onClick={() => { setGenerateLastFrame(currentAsset?.path) }}
                          >
                            {t('generateUseSelected')}
                          </button>
                          <RefPickField
                            id="lastFrame"
                            label={t('videoLastFrame')}
                            t={t}
                            assets={imageAssets}
                            resources={resources}
                            kind="image"
                            picked={path => generateLastFrame === path}
                            onPick={path => { setGenerateLastFrame(path) }}
                          />
                        </div>
                        <div
                          className="iv-slot-row"
                          data-slot-drop={slotDrag === 'video' ? 'true' : undefined}
                          onDragOver={event => {
                            if (!event.dataTransfer.types.includes(ASSET_DRAG_TYPE)) return
                            event.preventDefault()
                            event.dataTransfer.dropEffect = 'copy'
                            setSlotDrag('video')
                          }}
                          onDragLeave={() => { setSlotDrag(undefined) }}
                          onDrop={event => { setSlotDrag(undefined); onReferenceDrop(event, 'video', path => { setGenerateRefVideo(path) }) }}
                        >
                          <span className="iv-meta">{t('videoReferenceVideo')}：</span>
                          {generateRefVideo === undefined
                            ? <span className="iv-meta">{t('generateReferenceNone')}</span>
                            : (
                              <>
                                <button
                                  type="button"
                                  className="iv-ref-open iv-chip"
                                  data-video-reference-preview={generateRefVideo}
                                  title={`${t('generateRefsPreviewHint')} · ${baseName(generateRefVideo)}`}
                                  onClick={() => { previewAsset(generateRefVideo, 'video') }}
                                >
                                  <video className="iv-ref-thumb" src={`/outputs/${encodeURIComponent(baseName(generateRefVideo))}`} muted preload="metadata" />
                                  <span className="iv-ellipsis">{baseName(generateRefVideo)}</span>
                                </button>
                                <button
                                  type="button"
                                  className="iv-btn iv-btn--ghost iv-btn--sm"
                                  onClick={() => { setGenerateRefVideo(undefined); setGenerateRealPerson(false); setGenerateContinuation(false) }}
                                >
                                  {t('resourceClear')}
                                </button>
                              </>
                            )}
                          <button
                            type="button"
                            className="iv-btn iv-btn--ghost iv-btn--sm"
                            data-video-reference-use="true"
                            disabled={currentAsset?.kind !== 'video'}
                            title={currentAsset?.kind === 'video' ? t('generateUseSelected') : t('generateUseSelectedVideoHint')}
                            onClick={() => { setGenerateRefVideo(currentAsset?.path) }}
                          >
                            {t('generateUseSelected')}
                          </button>
                          <RefPickField
                            id="refVideo"
                            label={t('videoReferenceVideo')}
                            t={t}
                            assets={videoAssets}
                            resources={[]}
                            kind="video"
                            picked={path => generateRefVideo === path}
                            onPick={path => { setGenerateRefVideo(path) }}
                          />
                          <label className="iv-check">
                            <input
                              type="checkbox"
                              checked={generateRealPerson}
                              data-video-real-person="true"
                              onChange={event => { setGenerateRealPerson(event.target.checked) }}
                            />
                            <span>{t('videoRealPerson')}</span>
                          </label>
                          <label className="iv-check" title={t('videoContinuationHint')}>
                            <input
                              type="checkbox"
                              checked={generateContinuation}
                              data-video-continuation="true"
                              onChange={event => { setGenerateContinuation(event.target.checked) }}
                            />
                            <span>{t('videoContinuation')}</span>
                          </label>
                        </div>
                        {generateLastFrame === undefined && generateRefVideo === undefined
                          ? null
                          : <span className="iv-meta" data-video-edit-pending="true">{t('videoEditPending')}</span>}
                      </div>
                      {/* 视频参数比生图多，默认展开；结构与生图一致，2 列 grid */}
                      <details className="iv-advanced" data-video-advanced="true" open>
                        <summary className="iv-advanced-head">
                          <Icon name="sliders" size={14} />
                          <span className="iv-advanced-title">{t('quickAdvanced')}</span>
                          <span className="iv-advanced-defaults" data-generate-aspect-summary="true">
                            {t('quickAdvancedDefaults')
                              .replace('{model}', generateVideoModel || '—')
                              .replace('{size}', generateParamDisplay('videoAspectRatio', generateAspect))}
                          </span>
                          <Icon className="iv-advanced-caret" name="chevron" size={10} />
                        </summary>
                        <div className="iv-advanced-body">
                          <div className="iv-advanced-grid">
                            <div className="iv-qc-field">
                              <label className="iv-qc-field-label">{t('defaultVideoAspectRatio')}</label>
                              <select
                                className="iv-select"
                                aria-label={t('defaultVideoAspectRatio')}
                                data-generate-aspect="true"
                                value={generateAspect}
                                disabled={videoJob !== undefined}
                                onChange={event => setGenerateAspect(event.target.value)}
                              >
                                {generateParameterOptions('videoAspectRatio').map(option => (
                                  <option key={option.value} value={option.value}>{option.label}</option>
                                ))}
                              </select>
                            </div>
                            <div className="iv-qc-field">
                              <label className="iv-qc-field-label">{t('defaultVideoDuration')}</label>
                              <select
                                className="iv-select"
                                aria-label={t('defaultVideoDuration')}
                                data-generate-duration="true"
                                value={generateDuration}
                                disabled={videoJob !== undefined}
                                onChange={event => setGenerateDuration(event.target.value)}
                              >
                                {generateVideoDurationOptions(effectiveVideoModel).map(option => (
                                  <option key={option.value} value={option.value}>{option.label}</option>
                                ))}
                              </select>
                            </div>
                            {/* `L1`：仅当前生效模型在宿主名单里时显示；档位与工作流同源 */}
                            {showVideoResolution
                              ? <div className="iv-qc-field">
                                  <label className="iv-qc-field-label">{t('generateVideoResolution')}</label>
                                  <select
                                    className="iv-select"
                                    aria-label={t('generateVideoResolution')}
                                    data-generate-resolution="true"
                                    value={generateVideoResolution}
                                    disabled={videoJob !== undefined}
                                    onChange={event => setGenerateVideoResolution(event.target.value)}
                                  >
                                    <option value="">{t('generateParamAuto')}{defaultResolution === undefined ? '' : ` · ${defaultResolution}`}</option>
                                    {(resolutionOptions ?? []).map(value => (
                                      <option key={value} value={value}>{value}</option>
                                    ))}
                                  </select>
                                </div>
                              : null}
                            <div className="iv-qc-field iv-qc-field--wide">
                              <label className="iv-qc-field-label">{t('generateVideoModel')}</label>
                              <ModelPicker
                                api={apiRef.current} t={t} mediaMode="video"
                                value={generateVideoModel}
                                onChange={model => {
                                  setGenerateVideoModel(model)
                                  const target = model === '' ? defaultVideoModel : model
                                  const allowed = videoResolutionOptionsFor(target)
                                  if (generateVideoResolution !== '' && (allowed === undefined || !allowed.includes(generateVideoResolution))) {
                                    setGenerateVideoResolution('')
                                  }
                                  const durationRange = videoDurationOptionsFor(target)
                                  const seconds = Number(generateDuration)
                                  if (generateDuration !== '' && durationRange !== undefined
                                    && (!Number.isFinite(seconds) || seconds < durationRange.min || seconds > durationRange.max)) {
                                    setGenerateDuration('')
                                  }
                                }}
                                disabled={videoJob !== undefined}
                              />
                            </div>
                          </div>
                        </div>
                      </details>
                      {/* 导演2：连续性检查提示（建议态，非阻断）——把跨镜一致性核对成本前移到生成前 */}
                      {continuityNoRef.length === 0
                        ? null
                        : (
                          <div className="iv-continuity-hint" data-continuity-hint="true" role="status">
                            <span className="iv-continuity-head">{t('continuityHint')}</span>
                            {continuityNoRef.map((message, index) => (
                              <span className="iv-continuity-issue" key={`${index}-${message}`}>{message}</span>
                            ))}
                            <span className="iv-continuity-remind">{t('continuityRemind')}</span>
                          </div>
                        )}
                      <div className="iv-gen-actions" data-generate-actions="true">
                        <div className="iv-gen-separator" aria-hidden="true" />
                        <button
                          type="button"
                          className={`iv-btn iv-btn--lg iv-gen-btn${videoJob !== undefined ? ' iv-btn--danger' : ' iv-btn--acc'}`}
                          aria-busy={videoJob !== undefined ? true : undefined}
                          data-generate-video="true"
                          disabled={rewritingPrompt || activeId === undefined || (videoJob !== undefined && videoJob.cancelling) || (videoJob === undefined && generateVideoPrompt.trim() === '')}
                          onClick={() => {
                            if (videoJob !== undefined) { cancelGenerate('video'); return }
                            void runGenerate('video')
                          }}
                        >
                          {videoJob !== undefined ? (videoJob.cancelling ? t('generateCancelling') : t('generateCancel')) : rewritingPrompt ? t('generateRewriting') : t('generateVideo')}
                        </button>
                        <span className="iv-gen-shortcut" aria-hidden="true">{t('quickGenShortcut')}</span>
                      </div>
                      {renderGenerateBlock('video')}
                    </div>
                      )}
                      {/* `T3` 本次结果就地展示 + `T4` 自动定位锚点 */}
                      <div ref={generateOutcomeRef} data-generate-outcome="true">
                      {activeLastResult === undefined
                        ? null
                        : (
                          <div className="iv-last-result" data-generate-result={activeLastResult.path}>
                            <span className="iv-meta iv-last-result-label">{t('generateResultTitle')}</span>
                            {/* `#6` 来源展示：实际提交的服务商/模型取宿主回执，缺省显示「未知」，
                                绝不拿激活服务商或选中的模型顶替（路由回退时两者不是同一个）。
                                复用 iv-chip 视觉族，与能力卡徽章同口径。 */}
                            <span
                              className="iv-chip"
                              data-result-source={
                                [activeLastResult.provider, activeLastResult.model].filter(part => typeof part === 'string' && part.trim() !== '').join(' · ') || 'unknown'
                              }
                            >
                              {(() => {
                                const parts = [activeLastResult.provider, activeLastResult.model].filter((part): part is string => typeof part === 'string' && part.trim() !== '')
                                return parts.length === 0
                                  ? t('generateResultSourceUnknown')
                                  : t('generateResultSource').replace('{value}', parts.join(' · '))
                              })()}
                            </span>
                            {activeLastResult.notes === undefined || activeLastResult.notes.length === 0
                              ? null
                              : (
                                <span className="iv-meta" data-generate-result-notes="true" title={activeLastResult.notes.join(' ')}>
                                  {activeLastResult.notes.join(' ')}
                                </span>
                              )}
                            <button
                              type="button"
                              className="iv-last-result-thumb"
                              data-generate-result-play="true"
                              aria-label={`${t('previewPlay')} · ${baseName(activeLastResult.path)}`}
                              title={`${t('previewPlay')} · ${baseName(activeLastResult.path)}`}
                              onClick={() => { previewAsset(activeLastResult.path, activeLastResult.kind, true) }}
                            >
                              {lastResultKind === 'image'
                                ? <img className="iv-last-result-media" src={`/outputs/${encodeURIComponent(baseName(activeLastResult.path))}`} alt="" data-generate-result-media="image" />
                                : lastResultKind === 'video'
                                  ? <video className="iv-last-result-media" src={`/outputs/${encodeURIComponent(baseName(activeLastResult.path))}#t=0.1`} muted preload="metadata" playsInline aria-hidden data-generate-result-media="video" />
                                  : <span className="iv-last-result-media iv-last-result-audio"><Icon name="music" size={20} /></span>}
                              {lastResultKind === 'image'
                                ? null
                                : <span className="iv-asset-thumb-badge"><Icon name="play" size={12} /></span>}
                            </button>
                            <div className="iv-last-result-actions">
                              <button
                                type="button"
                                className="iv-btn iv-btn--ghost iv-btn--sm"
                                data-generate-result-view="true"
                                onClick={() => { previewAsset(activeLastResult.path, activeLastResult.kind, true) }}
                              >
                                {t('generateResultView')}
                              </button>
                              {lastResultKind !== 'image'
                                ? null
                                : (
                                  <button
                                    type="button"
                                    className="iv-btn iv-btn--ghost iv-btn--sm"
                                    data-generate-result-as-ref="true"
                                    onClick={() => { addReferenceImage(activeLastResult.path) }}
                                  >
                                    {t('generateResultAsReference')}
                                  </button>
                                )}
                              <button
                                type="button"
                                className="iv-btn iv-btn--icon iv-btn--sm"
                                aria-label={t('generateResultDismiss')}
                                title={t('generateResultDismiss')}
                                onClick={dismissActiveLastResult}
                              >
                                <Icon name="x" size={11} />
                              </button>
                            </div>
                          </div>
                        )}
                      {/* `T4` 失败下一步：把"怎么办"做成可点动作，而不是只留一行红字 */}
                      </div>
                      {/* `F3` 生成进度：服务商不给百分比，就显示已用时 + 不定进度条；只显示当前页签自己的任务 */}
                      {activeGenerateJob === undefined
                        ? null
                        : (
                          <div className="iv-genprog" data-generate-progress="true">
                            <span className="iv-chip iv-chip--run">
                              <i className="iv-dot" aria-hidden="true" />
                              {activeElapsedSeconds === undefined
                                ? t('generating')
                                : t('generateElapsed').replace('{sec}', String(activeElapsedSeconds))}
                            </span>
                            <span
                              className="iv-progress iv-progress--run"
                              role="progressbar"
                              aria-label={t('generateProgress')}
                            >
                              <i />
                            </span>
                          </div>
                        )}

                  </div>
                    </div>
                  </section>

                  </div>
                    </>)
                    : null}
                  {/* 提取提示词页常驻挂载：切换页签只隐藏，已选的引用不会因卸载而丢失 */}
                  <div className="iv-studio-slot" hidden={quickTab !== 'prompt'}>
                    <PromptStudioPanel
                      api={apiRef.current}
                      t={t}
                      episode={activeEpisode}
                      assets={assets}
                      outputs={outputs}
                      onPreviewAsset={previewAsset}
                      onNotice={(text, tone) => { setNotice({ text, tone }) }}
                      onNeedAuth={needTextModel}
                      onOutputsChanged={() => { void loadOutputs() }}
                    />
                  </div>
                  </PaneBoundary>
                </section>
                </>
              )
              : null}

            {mode === 'script'
              ? (
                <section className="iv-pane" data-workbench-pane="paneScript">
                  <PaneBoundary label={t('modeScript')} t={t}>
                  {/* 分区头只剩四个胶囊 tab（2026-11-29）：顶栏模式页签已经写着「剧本生成」，
                      图标块和标题都只是同一句话的重复；删掉之后 tab 自己靠左就成了这一区的标题，
                      tablist 仍带 aria-label=剧本生成，读屏不会丢上下文。 */}
                  <div className="iv-pane-head">
                    <div className="iv-pane-actions iv-pane-actions--lead iv-quick-tabs" role="tablist"
                      aria-label={t('modeScript')} data-script-tabs="true">
                      {/* tab 按内容宽度排，不再 `flex: 1` 均分：均分会在窄栏里把「剧本分镜」压成
                          两行（2026-11-27）。空间不够时让整组换行，标签内部不折行。 */}
                      {SCRIPT_TABS.map((tab, index) => (
                        <button
                          key={tab.key}
                          type="button"
                          role="tab"
                          id={`script-tab-${tab.key}`}
                          aria-controls="script-panel"
                          aria-selected={scriptTab === tab.key}
                          tabIndex={scriptTab === tab.key ? 0 : -1}
                          className="iv-tab"
                          data-script-tab={tab.key}
                          onKeyDown={event => { onScriptTabKeyDown(event, index) }}
                          onClick={() => { setScriptTab(tab.key) }}
                        >
                          <Icon name={SCRIPT_TAB_ICONS[tab.key]} size={12} />
                          {t(tab.label)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div role="tabpanel" id="script-panel" aria-labelledby={`script-tab-${scriptTab}`}>
                  {scriptTab === 'split'
                    ? (
                  <>
                  {/* 步进条：进度来自当前集真实数据（剧本/分段/分镜），点按可跳到对应区块。
                      它的第二个作用是**收敛主按钮**——只有「下一步」的那个按钮是实心主色。 */}
                  <div className="iv-steps" role="group" aria-label={t('scriptStepPlan')} data-script-steps="true">
                    {SCRIPT_STEPS.map((step, index) => {
                      const done = scriptStep.next === 0 || step.no < scriptStep.next
                      const now = scriptStep.next === step.no
                      const state = now ? 'now' : done ? 'done' : 'todo'
                      return (
                        <span className="iv-steps-item" key={step.no}>
                          {index === 0 ? null : <span className="iv-step-sep" aria-hidden="true">›</span>}
                          <button
                            type="button"
                            className={`iv-step iv-step--${state}`}
                            data-script-step={step.no}
                            data-script-step-state={state}
                            aria-current={now ? 'step' : undefined}
                            aria-label={state === 'todo'
                              ? t(step.label)
                              : `${t(step.label)}, ${t(state === 'now' ? 'scriptStepNow' : 'scriptStepDone')}`}
                            title={t('scriptStepJump')}
                            onClick={() => {
                              // 分镜锚点在分段为空时不存在，退回分段区块，避免点了没反应
                              jumpToScriptStep(document.getElementById(step.anchor) === null
                                ? 'script-step-segments'
                                : step.anchor)
                            }}
                          >
                            <span className="iv-step-idx" aria-hidden="true">{done ? '✓' : step.no}</span>
                            <span className="iv-step-txt">{t(step.label)}</span>
                            {now ? <span className="iv-step-tag">{t('scriptStepNow')}</span> : null}
                          </button>
                        </span>
                      )
                    })}
                    <span className="iv-steps-hint" data-script-step-hint={scriptStep.next}>
                      {scriptStep.next === 0
                        ? t('scriptStepAllDone')
                        : t(SCRIPT_STEPS[scriptStep.next - 1].hint)}
                    </span>
                  </div>
                  <div className="iv-modules">
                  {/* 剧本生成：剧本 → 集 → 分段 → 分镜（原「剧本 · 分段」已并入，2026-11-20 独立成页） */}
                  <section className="iv-module" data-module="pipeline" id="script-step-pipeline">
                    <span className="iv-module-title" data-module-title="pipeline" hidden>{t('modulePipeline')}</span>
                    <div className="iv-module-body" data-module-body="pipeline">
                  <PipelineCard
                    api={apiRef.current}
                    t={t}
                    projectId={activeProject?.id}
                    // 只有「下一步 = 写剧本」时它才是主按钮；已有剧本时降为柔色，让位给分段
                    emphasis={scriptStep.next === 1 ? 'primary' : 'soft'}
                    // `B-20`：分镜卡片自带剧本导入/编辑/落库，不再需要外部注入剧本
                    episodeId={activeEpisodeId}
                    onNeedAuth={needTextModel}
                    // `B-22`：生成剧本会新建 / 更新集记录，刷新后选中第一集，用户接着逐级增删
                    onEpisodesGenerated={async (created, options) => {
                      if (activeId !== undefined) {
                        await loadEpisodes(activeId)
                        // 生成剧本时宿主会先自动富化建角色/场景/服装/道具资源；
                        // 这里同步刷新，素材提取页与右侧资源面板立刻能看到，不必再手动提取一次。
                        await loadResources(activeId)
                        // 角色卡由 ScriptExtractPanel 的 effect 从已有角色资源建卡；
                        // 这里只刷新资源列表，不重复建卡（api 实例不稳定时会写进无效状态桶）。
                      }
                      // 逐集中途刷新只更新列表：不切集、不跳视口，保住用户正在审的那一集。
                      if (options?.selectFirst === false) return
                      const first = created[0]
                      if (first !== undefined) setActiveEpisodeId(first.id)
                      // 生成完视口还停在按钮上，看不到下面新集的「开始分段」：
                      // 等这一帧渲染完直接把视口带到下一步（异步，避免和 setState 同帧冲突）
                      if (options?.jump !== false && typeof requestAnimationFrame === 'function') {
                        requestAnimationFrame(() => { jumpToScriptStep('script-step-segments') })
                      }
                    }}
                  />
                    </div>
                  </section>

                  {/* 模块2：本集工作区——选一集，编辑剧本 / 分段 / 分镜 / 生图生视频 / 工作流 */}
                  <div className="iv-sc-section-label" data-module-heading="episode">{t('moduleEpisode')}</div>
                  <section className="iv-module" data-module="episode">
                    <span className="iv-module-title" data-module-title="episode" hidden>{t('moduleEpisode')}</span>
                    <div className="iv-module-body" data-module-body="episode">
                      {activeProject === undefined || activeEpisode === undefined
                        ? <div className="iv-empty" data-script-empty="true">{t('storyboardNeedsProject')}</div>
                        : (
                          <EpisodeWorkspace
                            api={apiRef.current}
                            t={t}
                            projectId={activeProject.id}
                            episode={activeEpisode}
                            // 分段 = 第 2 步、分镜 = 第 3 步；两者都按它决定谁是主按钮
                            activeStep={scriptStep.next}
                            resources={resources}
                            assets={assets}
                            tasks={tasks}
                            options={options}
                            defaultVideoModel={defaultVideoModel}
                            skills={directorSkills}
                            episodePicker={(
                              <div className="iv-plan-row" data-module-episode-picker="true">
                                <span className="iv-meta">{t('sectionEpisode')}</span>
                                <select
                                  className="iv-select iv-select--sm"
                                  aria-label={t('sectionEpisode')}
                                  data-module-episode-select="true"
                                  value={activeEpisodeId ?? ''}
                                  onChange={event => { setActiveEpisodeId(event.target.value) }}
                                >
                                  {episodes.length === 0
                                    ? <option value="">{t('episodeNone')}</option>
                                    : [...episodes].sort((a, b) => a.no - b.no).map(item => (
                                      <option key={item.id} value={item.id}>{item.title}</option>
                                    ))}
                                </select>
                              </div>
                            )}
                            textModels={scriptModels}
                            textModelKey={scriptTextModel}
                            textModel={scriptTextModelChoice}
                            onNeedAuth={needTextModel}
                            defaults={{ skillId: scriptSkillId }}
                            onTextModelChange={setScriptTextModel}
                            onSkillChange={setScriptSkillId}
                            onEpisodeChanged={async () => { await refreshEpisode(activeEpisode.id) }}
                            onEpisodeImported={async imported => {
                              await loadEpisodes(activeProject.id)
                              setActiveEpisodeId(imported.id)
                            }}
                            onMediaGenerated={async () => {
                              setAssets(await apiRef.current.listAssets())
                              await loadTasks()
                            }}
                            onWorkflowSynced={synced => {
                              // 剧本页同步后当场刷新画布：只接受当集图，避免别集的图被推错。
                              if (synced.id !== episodeWorkflowId(activeEpisode.id)) return
                              setWorkflow(synced)
                              setWorkflowState('saved')
                              savedShotFieldsRef.current = shotFieldsSignature(synced.nodes)
                            }}
                            onAddEpisodeToTimeline={addEpisodeShotsToTimeline}
                            onPreviewAsset={previewAsset}
                            onNotice={(text, tone) => { setNotice({ text, tone }) }}
                          />
                        )}
                    </div>
                  </section>

                  </div>
                  </>
                    )
                    : scriptTab === 'extract'
                      ? (
                        <ScriptExtractPanel
                          api={apiRef.current}
                          t={t}
                          category={extractCategory}
                          onCategoryChange={setExtractCategory}
                          projectId={activeProject?.id}
                          episodeId={activeEpisode?.id}
                          script={activeEpisode?.script.text ?? ''}
                          model={scriptTextModelChoice}
                          textModels={scriptModels}
                          onNeedAuth={needTextModel}
                          skills={directorSkills}
                          options={options}
                          existing={resources.filter(item => item.kind === extractCategory
                            || (extractCategory === 'role' && item.kind === 'costume'))}
                          onCreated={async () => {
                            if (activeProject !== undefined) await loadResources(activeProject.id)
                          }}
                          onMediaGenerated={async () => {
                            setAssets(await apiRef.current.listAssets())
                            await loadTasks()
                          }}
                          onPreviewAsset={previewAsset}
                          onNotice={(text, tone) => { setNotice({ text, tone }) }}
                        />
                      )
                      : scriptTab === 'voice'
                        ? (
                          <VoicePanel
                            api={apiRef.current}
                            t={t}
                            projectId={activeProject?.id}
                            episodeId={activeEpisode?.id}
                            script={activeEpisode?.script.text ?? ''}
                            model={scriptTextModelChoice}
                            textModels={scriptModels}
                            onNeedAuth={needTextModel}
                            skills={directorSkills}
                            existing={resources.filter(item => item.kind === 'voice')}
                            onCreated={async () => {
                              if (activeProject !== undefined) await loadResources(activeProject.id)
                            }}
                            onNotice={(text, tone) => { setNotice({ text, tone }) }}
                          />
                        )
                        : (
                          <MotionPanel
                            api={apiRef.current}
                            t={t}
                            projectId={activeProject?.id}
                            episodeId={activeEpisode?.id}
                            script={activeEpisode?.script.text ?? ''}
                            model={scriptTextModelChoice}
                            textModels={scriptModels}
                            onNeedAuth={needTextModel}
                            skills={directorSkills}
                            existing={resources.filter(item => item.kind === 'motion-track')}
                            onCreated={async () => {
                              if (activeProject !== undefined) await loadResources(activeProject.id)
                            }}
                            onNotice={(text, tone) => { setNotice({ text, tone }) }}
                          />
                        )}
                  </div>{/* /tabpanel */}
                  </PaneBoundary>
                </section>
              )
              : null}

            {mode === 'workflow' && workflow !== undefined
              ? (
                <section className="iv-pane iv-pane--canvas" data-workbench-pane="paneCanvas" data-workbench-planned="false" data-workflow-id={workflow.id}>
                  <PaneBoundary label={t('paneCanvas')} t={t}>
                  <div className="iv-pane-head">
                    <span className="iv-pane-tile"><Icon name="flow" size={13} /></span>
                    <h3 className="iv-pane-title">{t('paneCanvas')}</h3>
                    <div className="iv-pane-actions">
                      <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm"
                        aria-label={t('workflowImportEpisode')} title={t('workflowImportEpisodeHint')}
                        data-workflow-import-episode="true"
                        disabled={activeEpisode === undefined || workflowImportBusy}
                        onClick={importEpisodeWorkflow}>
                        <Icon name="flow" size={11} />{t('workflowImportEpisode')}
                      </button>
                      <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm"
                        aria-label={t('templateMarket')} aria-expanded={templateOpen}
                        data-workflow-template-toggle="true"
                        onClick={() => { setTemplateOpen(open => !open) }}>
                        <Icon name="sparkles" size={11} />{t('templateMarket')}
                      </button>
                      <span className={saveChipClass(workflowState)} data-workflow-save={workflowState} role="status">
                        <i className="iv-dot" aria-hidden="true" />
                        {t(workflowState === 'dirty' ? 'saveDirty' : workflowState === 'saving' ? 'saveSaving' : workflowState === 'failed' ? 'saveFailed' : 'saveSaved')}
                      </span>
                    </div>
                  {/* 模板市场：浮层抽屉挂在 pane 头下方，覆盖画布右上，不再把画布高度顶走 */}
                  {templateOpen
                    ? (
                      <div className="iv-tpl iv-wf-drawer" ref={templateRef} role="dialog" aria-label={t('templateMarket')} data-workflow-template-market="true">
                        {([
                          { group: 'templateQuickGroup', templates: [...WORKFLOW_TEMPLATES, ...DRAMA_TEMPLATES].filter(template => QUICK_TEMPLATE_IDS.includes(template.id)) },
                          { group: 'templateFullGroup', templates: [...WORKFLOW_TEMPLATES, ...DRAMA_TEMPLATES].filter(template => !QUICK_TEMPLATE_IDS.includes(template.id)) },
                        ] as readonly {
                          group: WorkbenchLocaleKey
                          templates: readonly {
                            id: string; labelKey: string; describe?: string
                            nodes: readonly { kind: WorkflowRecord['nodes'][number]['kind']; params?: Record<string, NodeParamValue> }[]
                            edges: readonly (readonly [number, number])[]
                          }[]
                        }[]).map(section => (
                          <div key={section.group} className="iv-tpl-group">
                            <span className="iv-micro iv-tpl-group-title">{t(section.group)}</span>
                            <div className="iv-tpl-grid">
                              {section.templates.map(template => (
                                <button
                                  key={template.id}
                                  type="button"
                                  className="iv-tpl-card"
                                  data-workflow-template={template.id}
                                  onClick={() => {
                                    if (activeProject === undefined) return
                                    const apply = () => {
                                      // 复用当前记录：模板是"替换本项目这张图"，不是新建工作流；
                                      // 同 id 才不会让画布重置撤销栈（`F3`）
                                      setWorkflow(current => instantiateAnyTemplate(template, current))
                                      setWorkflowState('dirty')
                                      setTemplateRevision(revision => revision + 1)
                                      setTemplateOpen(false)
                                    }
                                    // 图里有节点时先确认：模板会整图替换
                                    if ((workflow?.nodes.length ?? 0) > 0) {
                                      setPendingTemplate({ label: t('canvasReplaceTemplate'), run: apply })
                                    } else {
                                      apply()
                                    }
                                  }}>
                                  <Icon name="sparkles" size={12} />
                                  <span className="iv-tpl-name">
                                    {template.id === 'drama-series' ? t('templateDramaSeries') : t(template.labelKey as WorkbenchLocaleKey)}
                                  </span>
                                  <span className="iv-tpl-desc">
                                    {template.describe ?? (TEMPLATE_HINTS[template.id] === undefined ? '' : t(TEMPLATE_HINTS[template.id] as WorkbenchLocaleKey))}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                        {WORKFLOW_TEMPLATES.length + DRAMA_TEMPLATES.length === 0
                          ? <p className="iv-meta">{t('templateMarketEmpty')}</p>
                          : null}
                      </div>
                    )
                    : null}
                  </div>
                  {pendingTemplate === undefined
                    ? null
                    : (
                      <div className="iv-help-mask" data-workflow-replace-confirm="true">
                        <div className="iv-help" ref={pendingTemplateRef} tabIndex={-1} role="dialog" aria-modal="true"
                          aria-label={t('canvasReplaceTitle')}>
                          <h3 className="iv-help-title">{t('canvasReplaceTitle')}</h3>
                          <p className="iv-help-body">{pendingTemplate.label}</p>
                          <p className="iv-meta">{t('canvasReplaceBody')}</p>
                          <div className="iv-row" style={{ justifyContent: 'flex-end' }}>
                            <button type="button" className="iv-btn iv-btn--ghost"
                              data-workflow-replace-cancel="true"
                              onClick={() => { setPendingTemplate(undefined) }}>
                              {t('canvasReplaceCancel')}
                            </button>
                            <button type="button" className="iv-btn iv-btn--acc"
                              data-workflow-replace-ok="true"
                              onClick={() => {
                                const pending = pendingTemplate
                                setPendingTemplate(undefined)
                                pending?.run()
                              }}>
                              {t('canvasReplaceConfirm')}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  <WorkflowCanvas
                    record={workflow}
                    onChange={next => { setWorkflow(next); setWorkflowState('dirty') }}
                    t={t}
                    api={apiRef.current}
                    videoResolutionOptions={options?.videoResolutionOptions}
                    videoResolutionDefaults={options?.videoResolutionDefaults}
                    defaultVideoModel={defaultVideoModel}
                    referenceSources={{
                      assets: assets.map(asset => ({ id: asset.id, name: asset.prompt?.trim() || baseName(asset.path), path: asset.path, kind: asset.kind })),
                      resources: resources.map(resource => ({
                        id: resource.id, name: resource.name,
                        path: resource.assetPaths?.[0] ?? resource.assetPath, kind: resource.kind,
                      })),
                    }}
                    replaceRevision={templateRevision}
                    onNotice={(text, tone) => { setNotice({ text, tone }) }}
                    // 节点产物缩略图 / 检视器「产出预览」统一送右侧预览列；
                    // 视频产物带 autoplay，点开就能播，不用再点一次播放键
                    onPreview={(path, kind, autoplay) => { previewAsset(path, kind, autoplay === true) }}
                    // `P1-5`：节点产物一键入轨；节点没有 shotId 时仍可入轨（只是没有回链）
                    onAddToTimeline={(path, shotId) => { appendToTimeline(path, shotId) }}
                    // `P0-4`：节点上的「重拍」走分镜域的同一条生成/登记 take 链路，
                    // 不在这里另造一套 generateMedia，否则 take 与时间轴回链会各说各话。
                    onRetakeShot={(shotId, mode) => {
                      const found = gridShots.find(item => item.shot.id === shotId)
                      if (found !== undefined) regenerateGridShot(found.shot, mode)
                    }}
                    // N-07：校验问题显示「镜 n」，与宫格共用 order 排序口径
                    shotNumber={shotId => shotNumberMap.get(shotId)}
                    focusNodeRequest={focusNodeRequest}
                    run={{
                      ...(runs.find(run => run.id === selectedRunId) ?? runs[0]) === undefined
                        ? {}
                        : { latest: runs.find(run => run.id === selectedRunId) ?? runs[0] },
                      history: runs,
                      ...selectedRunId === undefined ? {} : { selectedRunId },
                      onSelectRun: setSelectedRunId,
                      busy: runBusy,
                      onStart: () => {
                        void run(async () => {
                          setRunBusy(true)
                          try {
                            // 起跑前先落库，保证宿主拿到的是当前这张图
                            const stored = await apiRef.current.saveWorkflow({
                              id: workflow.id, projectId: workflow.projectId, name: workflow.name,
                              nodes: workflow.nodes, edges: workflow.edges,
                            })
                            setWorkflow(stored)
                            setWorkflowState('saved')
                            const started = await apiRef.current.runWorkflow(stored.id)
                            setSelectedRunId(started.id)
                            setRuns(current => [started, ...current])
                          } finally {
                            setRunBusy(false)
                          }
                        })
                      },
                      onCancel: () => {
                        void run(async () => {
                          const id = selectedRunId ?? runs[0]?.id
                          if (id === undefined) return
                          await apiRef.current.cancelRun(id)
                        })
                      },
                      onRetry: () => {
                        void run(async () => {
                          const id = selectedRunId ?? runs[0]?.id
                          if (id === undefined) return
                          setRunBusy(true)
                          try {
                            const retried = await apiRef.current.retryRun(id)
                            setSelectedRunId(retried.id)
                            setRuns(current => [retried, ...current])
                          } finally {
                            setRunBusy(false)
                          }
                        })
                      },
                      // 「只跑这个节点」= 恰好这一个节点，不连带下游（省模型 token）；
                      // 「运行流程」才是整张画布。宿主 `workflows/run` 用 exactOnly 区分。
                      onRunNode: nodeId => {
                        void run(async () => {
                          setRunBusy(true)
                          try {
                            const stored = await apiRef.current.saveWorkflow({
                              id: workflow.id, projectId: workflow.projectId, name: workflow.name,
                              nodes: workflow.nodes, edges: workflow.edges,
                            })
                            setWorkflow(stored)
                            setWorkflowState('saved')
                            const started = await apiRef.current.runWorkflow(stored.id, [nodeId], true)
                            setSelectedRunId(started.id)
                            setRuns(current => [started, ...current])
                          } finally {
                            setRunBusy(false)
                          }
                        })
                      },
                    }}
                  />
                  </PaneBoundary>
                </section>
              )
              : null}

            {/* `P2-5.5` 顶部「发布」tab：与主区其余模式并列，复用同一套发布工作台内容 */}
            {mode === 'publish'
              ? (
                <section className="iv-pane" data-workbench-pane="panePublishMain" data-publish-tab="true" data-workbench-planned="false">
                  <PaneBoundary label={t('panePublish')} t={t}>
                    <div className="iv-pane-head">
                      <span className="iv-pane-tile"><Icon name="upload" size={13} /></span>
                      <h3 className="iv-pane-title">{t('panePublish')}</h3>
                      <span className="iv-chip">{t('deskTabHint')}</span>
                    </div>
                    {renderPublishDeskBody()}
                  </PaneBoundary>
                </section>
              )
              : null}

            {mode === 'timeline' && timeline !== undefined
              ? (
                <section className="iv-pane" data-workbench-pane="paneTimeline" data-workbench-planned="false">
                  <PaneBoundary label={t('timelineTitle')} t={t}>
                  <div className="iv-pane-head">
                    <span className="iv-pane-tile"><Icon name="film" size={13} /></span>
                    <h3 className="iv-pane-title">{t('timelineTitle')}</h3>
                    <span className="iv-chip">
                      <Icon name="clock" />
                      {t('timelineTotal')} {Math.round(timelineDurationMs(timeline.tracks) / 1000)}s
                    </span>
                    <div className="iv-pane-actions">
                      {/* `P1-5`：节点重跑后只提示，不擅自替用户改剪辑 */}
                      {updatableClips.length === 0 ? null : (
                        <button type="button" className="iv-chip iv-chip--warn"
                          data-timeline-updatable-count={String(updatableClips.length)}
                          title={t('timelineClipUpdates')}
                          onClick={() => { setClipUpdatesOpen(open => !open) }}>
                          <Icon name="refresh" size={11} />
                          {t('timelineClipUpdates').replace('{n}', String(updatableClips.length))}
                        </button>
                      )}
                      {/* ffmpeg 降为一枚色点：正常只显示点，异常才把完整路径 / 修复指引摊开 */}
                      <details className="iv-tl-ffmpeg" data-timeline-ffmpeg={ffmpeg === undefined ? 'unknown' : ffmpeg.available ? 'ok' : ffmpeg.code ?? 'unavailable'}>
                        <summary className={`iv-chip${ffmpeg !== undefined && ffmpeg.available ? ' iv-chip--ok' : ffmpeg === undefined ? '' : ' iv-chip--err'}`}>
                          <i className="iv-dot" aria-hidden="true" />
                          {ffmpeg === undefined
                            ? '…'
                            : ffmpeg.available
                              ? `${t('ffmpegOk')} ${ffmpeg.version ?? ''}`
                              : t('ffmpegUnavailable')}
                        </summary>
                        <div className="iv-tl-ffmpeg-body">
                          <p className="iv-meta iv-ellipsis" title={ffmpeg?.path ?? ffmpeg?.message ?? ''}>
                            {ffmpeg === undefined ? '' : ffmpeg.available ? ffmpeg.path ?? '' : ffmpeg.message ?? ''}
                          </p>
                          <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm" onClick={() => { void recheckFfmpeg() }}>
                            <Icon name="refresh" />{t('ffmpegRecheck')}
                          </button>
                        </div>
                      </details>
                      {/* R1 / A86：项目可有多条时间轴（复制副本 / 多比例切片产物）——下拉切换 + 一键复制为副本。
                          原时间轴不被改动；切走前 flush 未落库剪辑，副本才包含最新内容。 */}
                      {projectTimelines.length > 0 ? (
                        <>
                          <select
                            className="iv-select iv-select--sm"
                            data-timeline-select="true"
                            aria-label={t('timelineSelect')}
                            value={timeline.id}
                            onChange={event => switchTimeline(event.target.value)}>
                            {projectTimelines.map(row => (
                              <option key={row.id} value={row.id}>{row.name}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="iv-btn iv-btn--ghost iv-btn--sm"
                            data-timeline-duplicate="true"
                            title={t('timelineDuplicate')}
                            onClick={() => { void duplicateActiveTimeline() }}>
                            <Icon name="copy" size={11} />{t('timelineDuplicate')}
                          </button>
                        </>
                      ) : null}
                      <span className={saveChipClass(timelineState)} data-timeline-save={timelineState} role="status">
                        <i className="iv-dot" aria-hidden="true" />
                        {t(timelineState === 'dirty' ? 'saveDirty' : timelineState === 'saving' ? 'saveSaving' : timelineState === 'failed' ? 'saveFailed' : 'saveSaved')}
                      </span>
                    </div>
                  </div>

                  {/* `P1-5`：可更新片段收在提示条里；应用后只换产物路径，时长/字幕/转场不动 */}
                  {!clipUpdatesOpen || updatableClips.length === 0 ? null : (
                    <div className="iv-row iv-timeline-updates" data-timeline-updates="true">
                      <span className="iv-meta">{t('timelineClipUpdates').replace('{n}', String(updatableClips.length))}</span>
                      <button type="button" className="iv-btn iv-btn--sm" data-timeline-updates-apply="true"
                        onClick={applyUpdatableClips}>
                        <Icon name="refresh" size={11} />{t('timelineClipUpdatesApply')}
                      </button>
                      <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm"
                        data-timeline-updates-close="true" onClick={() => { setClipUpdatesOpen(false) }}>
                        {t('cancel')}
                      </button>
                    </div>
                  )}

                  {/* 节目监视器（恒深，媒体惯例） */}
                  <div className="iv-monitor" data-timeline-preview="true" data-timeline-active-clip={activeVideo?.id ?? ''}
                    data-timeline-active-subtitle={activeSubtitle?.id ?? ''}
                    data-timeline-monitor-media={Math.round(monitorMediaMs)}>
                    {activeVideo?.assetPath === undefined
                      ? <span className="iv-meta">{t('previewIdle')}</span>
                      : /\.(png|jpe?g|webp|gif)$/i.test(activeVideo.assetPath)
                        ? <img src={`/outputs/${encodeURIComponent(baseName(activeVideo.assetPath))}`} alt="" />
                        : (
                          <video
                            ref={monitorVideoRef}
                            src={`/outputs/${encodeURIComponent(baseName(activeVideo.assetPath))}`}
                            preload="auto"
                            playsInline
                            data-timeline-monitor-video="true"
                            // 换片段后元数据才到，之前设的 currentTime 会被丢掉：到齐后再对齐一次
                            onLoadedMetadata={() => { seekMonitor(true) }} />
                        )}
                    {/* 独立音轨：成片声音只来自音频轨，监视器也播这条音源 */}
                    {activeAudio?.assetPath === undefined ? null : (
                      <audio
                        ref={monitorAudioRef}
                        src={`/outputs/${encodeURIComponent(baseName(activeAudio.assetPath))}`}
                        preload="auto"
                        data-timeline-monitor-audio="true"
                        onLoadedMetadata={() => { seekMonitor(true) }} />
                    )}
                    <span className="iv-mon-tc">{timecode(playheadMs)} / {timecode(timelineTotal)}</span>
                    <span className="iv-mon-badge">{t('monitorProgram')}</span>
                    {activeSubtitle?.text === undefined ? null : (
                      <span data-timeline-subtitle-preview="true"
                        className="iv-mon-sub"
                        style={{
                          fontSize: `${Math.max(11, Math.min(26, Math.round((activeSubtitle.style?.fontSize ?? 32) / 2)))}px`,
                          color: activeSubtitle.style?.color ?? '#ffffff',
                          ...(activeSubtitle.style?.position ?? 'bottom') === 'bottom' ? { bottom: '9px' } : {},
                          ...activeSubtitle.style?.position === 'top' ? { top: '9px' } : {},
                          ...activeSubtitle.style?.position === 'middle' ? { top: '50%', transform: 'translateY(-50%)' } : {},
                        }}>
                        {activeSubtitle.text}
                      </span>
                    )}
                  </div>

                  {/* transport：播放头 + 时间码 */}
                  <div className="iv-transport">
                    <button type="button" className="iv-tp-btn iv-tp-btn--play" data-timeline-play="true"
                      aria-label={playing ? t('transportPause') : t('transportPlay')}
                      title={playing ? t('transportPause') : t('transportPlay')}
                      aria-pressed={playing}
                      onClick={togglePlay}>
                      <Icon name={playing ? 'pause' : 'play'} size={11} />
                    </button>
                    <span className="iv-tc-now">{timecode(playheadMs)}</span>
                    <input type="range" className="iv-scrub" data-timeline-playhead="true" min={0} max={Math.max(1, timelineTotal)}
                      value={playheadMs} aria-label={t('playhead')}
                      onChange={event => { setPreviewMs(Number(event.target.value)) }} />
                    <span className="iv-tc-total">/ {timecode(timelineTotal)}</span>
                    <span className="iv-zoom">
                      <Icon name="search" size={11} />
                      {t('timelineZoom')}
                      <input className="iv-scrub" type="range" data-timeline-zoom="true" min={0} max={100}
                        value={Math.round(((timelineZoom - 0.5) / 2.5) * 100)}
                        aria-label={t('timelineZoom')}
                        onChange={event => { onZoomInput(Number(event.target.value)) }} />
                    </span>
                  </div>

                  {/* 轨道区：刻度尺 + V1/A1/S1 + 播放头 */}
                  <div className="iv-tl" style={{ '--iv-tl-zoom': timelineZoom } as CSSProperties}>
                    <div className="iv-ruler" aria-hidden="true">
                      {Array.from({ length: tickCount + 1 }, (_, index) => (index / tickCount) * 100).map(pct => (
                        <i key={pct} style={{ left: `${pct}%` }} />
                      ))}
                      {Array.from({ length: tickCount + 1 }, (_, index) => (index / tickCount) * 100).map(pct => (
                        <b key={pct} style={{ left: `${pct}%` }}>{timecode((timelineTotal * pct) / 100)}</b>
                      ))}
                    </div>
                    <div className="iv-tracks">
                      <div className="iv-playhead" style={{ left: `calc(var(--iv-tl-head) + (100% - var(--iv-tl-head)) * ${playheadMs / Math.max(1, timelineTotal)})` }} />
                      {timeline.tracks.map(track => (
                        <div key={track.id} className="iv-track" data-timeline-track={track.kind}>
                          <div className="iv-t-head">
                            <span className="micro">{t(trackIdKey(track.kind))}</span>
                            <span className="iv-t-kind">{t(trackKindKey(track.kind))}</span>
                            {track.kind === 'audio'
                              ? (
                                <>
                                  {/* 空轨默认收起高级控件：轨头不再把整条泳道撑成一大块空白 */}
                                  <button type="button" className="iv-t-more"
                                    data-timeline-audio-tools-toggle={track.id}
                                    aria-expanded={audioToolsExpanded(track)}
                                    title={t('audioTools')}
                                    onClick={() => setAudioToolsOpen(current => ({
                                      ...current, [track.id]: !audioToolsExpanded(track),
                                    }))}>
                                    {t('audioTools')}
                                  </button>
                                  <div className="iv-t-fade" hidden={!audioToolsExpanded(track)}>
                                    <span className="micro">{t('trackFade')}</span>
                                    <span className="iv-t-fade-row">
                                      <button type="button" className="iv-t-fade-btn" data-timeline-track-fade-step="down"
                                        aria-label={`${t('trackFade')} -50ms`} title={`${t('trackFade')} -50ms`}
                                        onClick={() => patchTrack(track.id, current => ({
                                          ...current, fadeMs: Math.max(0, Math.min(MAX_TRACK_FADE_MS, (current.fadeMs ?? 0) - 50)),
                                        }))}>−</button>
                                      <input type="number" className="iv-input" min={0} max={MAX_TRACK_FADE_MS} step={50}
                                        value={track.fadeMs ?? 0} aria-label={t('trackFade')} title={t('trackFade')} data-timeline-track-fade={track.fadeMs ?? 0}
                                        onChange={event => {
                                          const fadeMs = Number(event.target.value)
                                          patchTrack(track.id, current => ({ ...current, fadeMs: Math.max(0, Math.min(MAX_TRACK_FADE_MS, fadeMs)) }))
                                        }} />
                                      <button type="button" className="iv-t-fade-btn" data-timeline-track-fade-step="up"
                                        aria-label={`${t('trackFade')} +50ms`} title={`${t('trackFade')} +50ms`}
                                        onClick={() => patchTrack(track.id, current => ({
                                          ...current, fadeMs: Math.max(0, Math.min(MAX_TRACK_FADE_MS, (current.fadeMs ?? 0) + 50)),
                                        }))}>+</button>
                                    </span>
                                    <span className="micro">ms</span>
                                  </div>
                                  {/* `P1` BGM 情绪切点：播放头处打一个点，拖手柄时自动吸附，卡点不靠手抖 */}
                                  <div className="iv-t-cuts" hidden={!audioToolsExpanded(track)}>
                                    <span className="micro" data-timeline-cut-point-count={track.cutPoints?.length ?? 0}>
                                      {t('trackCutPoints')} {track.cutPoints?.length ?? 0}
                                    </span>
                                    <span className="iv-t-fade-row">
                                      <button type="button" className="iv-cut-btn" data-timeline-cut-point-add="true"
                                        aria-label={t('cutPointAdd')} title={t('cutPointAdd')}
                                        onClick={() => { addCutPointAtPlayhead(track) }}>{t('cutPointAdd')}</button>
                                      <button type="button" className="iv-cut-btn" data-timeline-cut-point-clear="true"
                                        aria-label={t('cutPointClear')} title={t('cutPointClear')}
                                        disabled={(track.cutPoints?.length ?? 0) === 0}
                                        onClick={() => { clearCutPoints(track) }}>{t('cutPointClear')}</button>
                                    </span>
                                  </div>
                                  {/* `P1` 节拍网格：一键从 BGM 解出 BPM/相位，拍点画在泳道上并参与吸附 */}
                                  <div className="iv-t-cuts" hidden={!audioToolsExpanded(track)}>
                                    <span className="micro" data-timeline-beat-bpm={track.beatGrid?.bpm ?? 0}>
                                      {t('trackBeatGrid')} {track.beatGrid === undefined ? t('beatGridNone') : `${track.beatGrid.bpm.toFixed(1)} BPM`}
                                    </span>
                                    <span className="iv-t-fade-row">
                                      <button type="button" className="iv-cut-btn" data-timeline-beat-detect="true"
                                        aria-label={t('beatDetect')} title={t('beatGridHint')}
                                        disabled={beatBusyTrackId === track.id || track.clips.length === 0}
                                        onClick={() => { detectBeatGrid(track) }}>
                                        {beatBusyTrackId === track.id ? t('beatDetecting') : t('beatDetect')}
                                      </button>
                                      <button type="button" className="iv-cut-btn" data-timeline-beat-clear="true"
                                        aria-label={t('beatGridClear')} title={t('beatGridClear')}
                                        disabled={track.beatGrid === undefined}
                                        onClick={() => { clearBeatGrid(track) }}>{t('beatGridClear')}</button>
                                    </span>
                                  </div>
                                  {/* `P2` 人声增强：旁白/对白轨三档（关/轻/强），导出时插入固定滤镜链 */}
                                  <div className="iv-t-voice" hidden={!audioToolsExpanded(track)}>
                                    <span className="micro">{t('voiceEnhance')}</span>
                                    <select className="iv-select" data-timeline-track-voice-enhance={track.voiceEnhance ?? 'off'}
                                      aria-label={t('voiceEnhance')} title={t('voiceEnhanceHint')}
                                      value={track.voiceEnhance ?? 'off'}
                                      onChange={event => {
                                        const value = event.target.value
                                        patchTrack(track.id, current => ({
                                          ...current,
                                          voiceEnhance: value === 'clean' || value === 'strong' ? value : undefined,
                                        }))
                                      }}>
                                      <option value="off">{t('voiceEnhanceOff')}</option>
                                      <option value="clean">{t('voiceEnhanceClean')}</option>
                                      <option value="strong">{t('voiceEnhanceStrong')}</option>
                                    </select>
                                  </div>
                                </>
                              )
                              : null}
                          </div>
                          <div
                            className={`iv-t-lane${dropTrackId === track.id ? ' iv-t-lane--drop' : ''}`}
                            data-timeline-lane={track.kind}
                            ref={element => {
                              if (element === null) laneRefs.current.delete(track.id)
                              else laneRefs.current.set(track.id, element)
                            }}
                            onDragOver={event => {
                              // 只有本轨吃得下的载荷才给落点高亮（`F7`）：以前只要不是字幕轨就亮，
                              // 图片素材拖到视频轨上同样亮，松手却什么都不发生。
                              const clipDrag = event.dataTransfer.types.includes(CLIP_DRAG_TYPE)
                              // 素材种类来自 `draggedAssetKind`（拖拽中读不到 getData）；未知时按能吃处理，
                              // 具体在 drop 里再拦并给原因
                              const assetDrag = event.dataTransfer.types.includes(ASSET_DRAG_TYPE)
                                || event.dataTransfer.types.includes('text/plain')
                              if (clipDrag || (assetDrag && laneRejects(track.kind, draggedAssetKind.current) === undefined)) {
                                event.preventDefault()
                                setDropTrackId(track.id)
                              }
                            }}
                            onDragLeave={() => { setDropTrackId(current => (current === track.id ? undefined : current)) }}
                            onDrop={event => { onLaneDrop(event, track) }}
                          >
                            {track.clips.length === 0
                              ? (
                                <div className="iv-t-empty" data-timeline-empty={track.kind}>
                                  <Icon name={TRACK_ICONS[track.kind]} size={13} />
                                  <span className="iv-meta">{t('timelineEmpty')}</span>
                                  {/* `F15`：空轨只有一行灰字，而右侧素材面板可能被收起——
                                      给一个真入口：打开展示列 + 展开素材块，并滚到它 */}
                                  {track.kind === 'video'
                                    ? (
                                      <button
                                        type="button"
                                        className="iv-btn iv-btn--ghost iv-btn--sm"
                                        data-timeline-empty-action="assets"
                                        onClick={() => {
                                          setDockOpen(true)
                                          setDockFolded(current => ({ ...current, assets: false }))
                                          // 面板刚展开时高度还没结算，等下一帧再滚
                                          requestAnimationFrame(() => {
                                            document.querySelector('[data-workbench-pane="paneAssets"]')?.scrollIntoView({ block: 'nearest' })
                                          })
                                        }}
                                      >
                                        <Icon name="plus" size={11} />{t('timelineEmptyAction')}
                                      </button>
                                    )
                                    : null}
                                </div>
                              )
                              : (
                                <div className="iv-clips">
                                  {track.clips.map(clip => {
                                    const ratio = Math.max(1, timelineTotal)
                                    const left = (clip.startMs / ratio) * 100
                                    const width = Math.max(1.5, (clip.durationMs / ratio) * 100)
                                    // `B17`：分割点=播放头，必须严格落在片段内部
                                    //（与域层 splitClipAt 同口径；两端点上是无效拆分）
                                    const splitInside = playheadMs > clip.startMs
                                      && playheadMs < clip.startMs + effectiveDurationMs(clip)
                                    // `P2-3` L1：这个片段上的审片评论（只有画面轨有意义——
                                    // 评审人看的是画面，字幕/音频轨挂角标只是噪音）
                                    const clipNotes = track.kind === 'video'
                                      ? notesForClip(reviewNotes, clip)
                                      : []
                                    return (
                                      <div
                                        key={clip.id}
                                        className={`iv-clip iv-clip--${track.kind}${selectedClipId === clip.id ? ' iv-clip--sel' : ''}${clip.missingAsset === true ? ' iv-clip--missing' : ''}`}
                                        data-timeline-clip={clip.id}
                                        data-timeline-clip-kind={track.kind}
                                        data-timeline-clip-selected={selectedClipId === clip.id ? 'true' : 'false'}
                                        data-timeline-clip-missing={clip.missingAsset === true ? 'true' : undefined}
                                        role="group"
                                        tabIndex={0}
                                        aria-current={selectedClipId === clip.id ? 'true' : undefined}
                                        aria-label={`${track.kind} ${(clip.durationMs / 1000).toFixed(1)}s`}
                                        draggable
                                        onDragStart={event => { onClipDragStart(event, track.id, clip.id) }}
                                        onClick={() => { setSelectedClipId(clip.id) }}
                                        onKeyDown={event => {
                                          if (event.key !== 'Enter' && event.key !== ' ') return
                                          event.preventDefault()
                                          setSelectedClipId(clip.id)
                                          const inspector = document.querySelector<HTMLElement>('[data-timeline-clip-inspector]')
                                          inspector?.focus?.()
                                        }}
                                        style={{ left: `${left}%`, width: `${width}%` }}
                                      >
                                        <div
                                          className="iv-clip-h iv-clip-h--l"
                                          data-timeline-clip-handle="left"
                                          role="separator"
                                          aria-orientation="vertical"
                                          aria-label={`${t('clipResizeStart')} ${clip.id}`}
                                          tabIndex={0}
                                          aria-valuemin={0}
                                          aria-valuemax={Math.round(clip.startMs + clip.durationMs - MIN_CLIP_MS)}
                                          aria-valuenow={Math.round(clip.startMs)}
                                          aria-valuetext={formatTimecode(clip.startMs)}
                                          onMouseDown={event => { onHandleMouseDown(event, track.id, clip.id, 'left') }}
                                          onKeyDown={event => { onHandleKeyDown(event, track.id, clip.id, 'left') }}
                                        />
                                        <div
                                          className="iv-clip-h iv-clip-h--r"
                                          data-timeline-clip-handle="right"
                                          role="separator"
                                          aria-orientation="vertical"
                                          aria-label={`${t('clipResizeEnd')} ${clip.id}`}
                                          tabIndex={0}
                                          aria-valuemin={Math.round(clip.startMs + MIN_CLIP_MS)}
                                          aria-valuemax={Math.round(clip.startMs + Math.min(MAX_CLIP_DURATION_MS, Math.max(MIN_CLIP_MS, timelineTotal - clip.startMs)))}
                                          aria-valuenow={Math.round(clip.startMs + clip.durationMs)}
                                          aria-valuetext={formatTimecode(clip.startMs + clip.durationMs)}
                                          onMouseDown={event => { onHandleMouseDown(event, track.id, clip.id, 'right') }}
                                          onKeyDown={event => { onHandleKeyDown(event, track.id, clip.id, 'right') }}
                                        />
                                        <div className="iv-clip-top">
                                          <Icon name={TRACK_ICONS[track.kind]} size={11} />
                                          <span className="iv-ellipsis" title={clip.assetPath ?? clip.text ?? ''}>
                                            {track.kind === 'subtitle' ? (clip.text ?? '') : baseName(clip.assetPath ?? '')}
                                          </span>
                                          {clip.missingAsset === true
                                            ? <span className="iv-clip-missing" title={t('timelineClipMissingAsset')}>{t('timelineClipMissingAsset')}</span>
                                            : null}
                                          {clipNotes.length === 0
                                            ? null
                                            : (
                                              <span
                                                className="iv-clip-notes"
                                                data-timeline-clip-notes={String(clipNotes.length)}
                                                title={clipNotes
                                                  .map(note => `${note.resolved === true ? '✓ ' : ''}${note.author}：${note.body}`)
                                                  .join('\n')}
                                              >
                                                <Icon name="eye" size={9} />{clipNotes.length}
                                              </span>
                                            )}
                                          <span className="iv-clip-dur">{(clip.durationMs / 1000).toFixed(1)}s</span>
                                        </div>
                                        {track.kind === 'subtitle'
                                          ? null
                                          /* 图片片段给缩略底；音频/视频片段给波形（P1-3：视频取内嵌音轨，解码失败就静默不画） */
                                          : clip.assetPath !== undefined && clip.missingAsset !== true && /\.(png|jpe?g|webp|gif)$/i.test(clip.assetPath)
                                            ? <span className="iv-clip-thumb-wrap"><img className="iv-clip-thumb" alt="" src={`/outputs/${encodeURIComponent(baseName(clip.assetPath))}`} /></span>
                                            : (track.kind === 'audio' || track.kind === 'video') && clip.assetPath !== undefined && clip.missingAsset !== true
                                              ? <ClipWaveform assetPath={clip.assetPath} inMs={clip.inMs} durationMs={clip.durationMs} />
                                              : null}
                                        <button type="button" className="iv-clip-split"
                                          data-timeline-clip-split={clip.id}
                                          aria-label={`${t('clipSplit')} ${clip.id}`}
                                          title={splitInside ? t('clipSplit') : t('clipSplitOutsideHint')}
                                          disabled={!splitInside}
                                          onClick={event => { event.stopPropagation(); splitClip(clip.id) }}>
                                          <Icon name="storyboard" size={11} />
                                        </button>
                                      </div>
                                    )
                                  })}
                                </div>
                              )}
                            {track.kind === 'subtitle'
                              ? (
                                <>
                                  <div className="iv-add-row">
                                    <input className="iv-input" style={{ flex: 1, minWidth: '110px' }}
                                      placeholder={t('subtitlePlaceholder')} aria-label={t('subtitlePlaceholder')}
                                      value={subtitleDraft}
                                      onChange={event => { setSubtitleDraft(event.target.value) }} />
                                    <button type="button" className="iv-btn iv-btn--sm" disabled={subtitleDraft.trim() === ''}
                                      aria-label={t('addSubtitle')} title={subtitleDraft.trim() === '' ? t('timelineAddSubtitleHint') : t('addSubtitle')}
                                      onClick={() => { appendClip(track.id, { text: subtitleDraft.trim() }); setSubtitleDraft('') }}>
                                      <Icon name="plus" />{t('addSubtitle')}
                                    </button>
                                  </div>
                                  <div className="iv-add-row" data-timeline-subtitles-batch="true">
                                    <textarea className="iv-input" rows={2} style={{ flex: 1, minWidth: '140px', resize: 'vertical' }}
                                      placeholder={t('subtitlesBatchPlaceholder')} aria-label={t('subtitlesBatchPlaceholder')}
                                      data-timeline-subtitles-batch-input="true"
                                      value={subtitleBatchDraft}
                                      onChange={event => { setSubtitleBatchDraft(event.target.value) }} />
                                    <button type="button" className="iv-btn iv-btn--sm" disabled={subtitleBatchDraft.trim() === ''}
                                      aria-label={t('subtitlesBatch')} title={subtitleBatchDraft.trim() === '' ? t('timelineBatchSubtitlesHint') : t('subtitlesBatch')}
                                      data-timeline-subtitles-batch-apply="true"
                                      onClick={() => { applyBatchSubtitles(track.id, subtitleBatchDraft); setSubtitleBatchDraft('') }}>
                                      <Icon name="subtitle" />{t('subtitlesBatch')}
                                    </button>
                                  </div>
                                  {/* `P1-6`：从时间轴上的音视频转写字幕（服务商 ASR，宿主抽音轨再上传） */}
                                  <div className="iv-add-row" data-timeline-transcribe="true">
                                    <select className="iv-select" style={{ flex: 1, minWidth: '140px' }}
                                      aria-label={t('transcribePick')} title={t('transcribeHint')}
                                      data-timeline-transcribe-pick="true"
                                      value={transcribeSourceId}
                                      onChange={event => { setTranscribeSourceId(event.target.value) }}>
                                      <option value=''>{t('transcribePick')}</option>
                                      {transcribeSources.map(item => (
                                        <option key={item.clip.id} value={item.clip.id}>
                                          {`${item.trackKind === 'audio' ? t('trackAudioId') : t('trackVideoId')} · ${baseName(item.clip.assetPath ?? '')} · ${Math.round(item.clip.startMs / 1000)}s`}
                                        </option>
                                      ))}
                                    </select>
                                    <button type="button" className="iv-btn iv-btn--sm"
                                      aria-label={t('transcribeRun')} title={t('transcribeHint')}
                                      data-timeline-transcribe-run="true"
                                      disabled={transcribing || transcribeSourceId === ''}
                                      onClick={() => { void transcribeIntoSubtitles(track.id) }}>
                                      <Icon name="subtitle" />{transcribing ? t('transcribing') : t('transcribeRun')}
                                    </button>
                                  </div>
                                  <div className="iv-add-row" data-timeline-transcribe-clean="true">
                                    <label className="iv-inline-check" title={t('transcribeCleanHint')}>
                                      <input type="checkbox" data-timeline-transcribe-clean-toggle="true"
                                        checked={transcribeClean}
                                        onChange={event => { setTranscribeClean(event.target.checked) }} />
                                      {t('transcribeClean')}
                                    </label>
                                    <label className="iv-inline-check" title={t('transcribeSplitHint')}>
                                      <input type="checkbox" data-timeline-transcribe-split-toggle="true"
                                        checked={transcribeSplit}
                                        onChange={event => { setTranscribeSplit(event.target.checked) }} />
                                      {t('transcribeSplit')}
                                    </label>
                                  </div>
                                </>
                              )
                              : (
                                <div className="iv-add-row">
                                  <select className="iv-select" aria-label={`${t('pickAsset')} ${track.kind}`} value={clipAssetPath}
                                    onChange={event => { setClipAssetPath(event.target.value) }}>
                                    <option value=''>{t('pickAsset')}</option>
                                    {assets
                                      .filter(candidate => track.kind === 'audio'
                                        ? candidate.kind === 'video' || candidate.kind === 'audio'
                                        : candidate.kind === track.kind)
                                      .map(candidate => (
                                        <option key={candidate.id} value={candidate.path}>{baseName(candidate.path)}</option>
                                      ))}
                                  </select>
                                  <button type="button" className="iv-btn iv-btn--sm" disabled={clipAssetPath === ''}
                                    aria-label={`${t('addClip')} ${track.kind}`}
                                    title={clipAssetPath === '' ? t('timelineAddClipHint') : `${t('addClip')} ${track.kind}`}
                                    onClick={() => { appendClip(track.id, { assetPath: clipAssetPath }); setClipAssetPath('') }}>
                                    <Icon name="plus" />{t('addClip')}
                                  </button>
                                </div>
                              )}
                            {/* `P1` 情绪切点 / 节拍网格刻度：按时间比例压在泳道上；不接鼠标事件，吸附只在手柄上发生 */}
                            {track.kind !== 'audio'
                              ? null
                              : (
                                <>
                                  {(track.cutPoints ?? []).map(point => (
                                    <span
                                      key={point}
                                      className="iv-cut-point"
                                      data-timeline-cut-point={Math.round(point)}
                                      title={`${t('trackCutPoints')} ${formatTimecode(point)}`}
                                      style={{ left: `calc(${LANE_PADDING_PX}px + (100% - ${LANE_PADDING_PX * 2}px) * ${point / Math.max(1, timelineTotal)})` }}
                                    />
                                  ))}
                                  {(track.beatGrid === undefined ? [] : beatTimes(track.beatGrid, timelineTotal)).map((at, index) => (
                                    <span
                                      key={`beat-${at}`}
                                      className={`iv-beat-line${index % 4 === 0 ? ' iv-beat-line--strong' : ''}`}
                                      data-timeline-beat-line={at}
                                      title={`${t('trackBeatGrid')} ${formatTimecode(at)}`}
                                      style={{ left: `calc(${LANE_PADDING_PX}px + (100% - ${LANE_PADDING_PX * 2}px) * ${at / Math.max(1, timelineTotal)})` }}
                                    />
                                  ))}
                                </>
                              )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* 片段检查器（D3）：片段条只留「在哪 / 多长 / 是什么」，参数都在这里改。
                      未选中时展示首个片段（fallback），保证键盘用户与测试都能直接摸到参数。 */}
                  {(() => {
                    if (inspectedEntry === undefined) {
                      return <p className="iv-meta iv-clip-ins-empty" data-timeline-clip-inspector="true">{t('clipInspectorEmpty')}</p>
                    }
                    const { track: inspTrack, clip: inspClip } = inspectedEntry
                    const inspSplitInside = playheadMs > inspClip.startMs
                      && playheadMs < inspClip.startMs + effectiveDurationMs(inspClip)
                    /* 首次改参数即把该片段写入选中态：避免「改了参数但不知道改的是哪一段」 */
                    const claim = (): void => { if (isInspectorFallback) setSelectedClipId(inspClip.id) }
                    // `P1-5`：只认 shotId 映射；找不到产出节点就把按钮灰掉并说明原因
                    const canvasNode = inspClip.shotId === undefined || inspClip.shotId === ''
                      ? undefined
                      : findCanvasNodeForShot(workflow?.nodes ?? [], inspClip.shotId)
                    // `P0-4`：片段上的独立「重拍」只认本集真实存在的镜头；没有就灰掉，不空跑一次生成。
                    const retakeShot = inspClip.shotId === undefined || inspClip.shotId === ''
                      ? undefined
                      : gridShots.find(item => item.shot.id === inspClip.shotId)?.shot
                    return (
                      <div className={`iv-clip-ins${isInspectorFallback ? ' iv-clip-ins--fallback' : ''}`}
                        tabIndex={-1}
                        data-timeline-clip-inspector={inspClip.id}
                        data-timeline-clip-inspector-fallback={isInspectorFallback ? 'true' : 'false'}>
                        <div className="iv-clip-ins-head">
                          <Icon name={TRACK_ICONS[inspTrack.kind]} size={12} />
                          <span className="iv-clip-ins-title iv-ellipsis">
                            {inspTrack.kind === 'subtitle' ? (inspClip.text ?? '') : baseName(inspClip.assetPath ?? '')}
                          </span>
                          {isInspectorFallback ? <span className="iv-clip-ins-hint">{t('clipInspectorFallback')}</span> : null}
                          <div className="iv-clip-ins-actions">
                            <button type="button" className="iv-btn iv-btn--sm"
                              data-timeline-insp-open-canvas={inspClip.id}
                              aria-label={`${t('timelineOpenCanvas')} ${inspClip.id}`}
                              title={canvasNode === undefined ? t('timelineOpenCanvasMissing') : t('timelineOpenCanvasHint')}
                              disabled={canvasNode === undefined}
                              onClick={() => {
                                if (canvasNode === undefined) return
                                claim()
                                setMode('workflow')
                                setFocusNodeRequest(current => ({ nodeId: canvasNode.id, revision: (current?.revision ?? 0) + 1 }))
                                // 画布要等模式切换后才挂载；延后一帧再滚，避免滚到还没渲染的节点
                                window.setTimeout(() => { scrollToPane('paneCanvas') }, 0)
                              }}
                            >
                              <Icon name="flow" size={11} />
                            </button>
                            {inspTrack.kind === 'subtitle' || inspClip.shotId === undefined || inspClip.shotId === '' ? null : (
                              <button type="button" className="iv-btn iv-btn--sm"
                                data-timeline-insp-retake={inspClip.id}
                                aria-label={`${t('retakeShot')} ${inspClip.id}`}
                                title={retakeShot === undefined ? t('retakeShotMissing') : t('retakeShot')}
                                disabled={isInspectorFallback || retakeShot === undefined}
                                onClick={() => {
                                  claim()
                                  if (retakeShot !== undefined) regenerateGridShot(retakeShot, 'video')
                                }}
                              >
                                <Icon name="refresh" size={11} />
                              </button>
                            )}
                            <button type="button" className="iv-btn iv-btn--sm" data-timeline-insp-split={inspClip.id}
                              aria-label={`${t('clipSplit')} ${inspClip.id}`}
                              title={inspSplitInside ? t('clipSplit') : t('clipSplitOutsideHint')}
                              disabled={!inspSplitInside}
                              onClick={() => { claim(); splitClip(inspClip.id) }}>
                              <Icon name="storyboard" size={11} />
                            </button>
                            {/* `P1-6` 粗剪：删掉这句字幕覆盖的区间，并把后面的内容左移合拢 */}
                            {inspTrack.kind === 'subtitle'
                              ? (
                                <button type="button" className="iv-btn iv-btn--sm"
                                  data-timeline-insp-cut-subtitle={inspClip.id}
                                  aria-label={`${t('timelineCutSubtitle')} ${inspClip.id}`}
                                  title={t('timelineCutHint')}
                                  disabled={isInspectorFallback}
                                  onClick={() => { claim(); cutSubtitleAndRipple(inspClip.id) }}>
                                  <Icon name="subtitle" size={11} />
                                </button>
                              )
                              : null}
                            <button type="button" className="iv-btn iv-btn--sm" data-timeline-insp-duplicate={inspClip.id}
                              aria-label={`${t('clipDuplicate')} ${inspClip.id}`} title={t('clipDuplicate')}
                              disabled={isInspectorFallback}
                              onClick={() => { claim(); duplicateClip(inspClip.id) }}>
                              <Icon name="copy" size={11} />
                            </button>
                            <button type="button" className="iv-btn iv-btn--sm" data-timeline-insp-remove={inspClip.id}
                              aria-label={`${t('remove')} ${inspClip.id}`} title={t('remove')}
                              disabled={isInspectorFallback}
                              onClick={() => {
                                setClipUndo({
                                  trackId: inspTrack.id,
                                  clip: inspClip,
                                  index: inspTrack.clips.findIndex(item => item.id === inspClip.id),
                                })
                                patchTrack(inspTrack.id, current => ({ ...current, clips: current.clips.filter(item => item.id !== inspClip.id) }))
                                if (!isInspectorFallback) setSelectedClipId(undefined)
                              }}>
                              <Icon name="trash" size={11} />
                            </button>
                          </div>
                        </div>

                        <div className="iv-clip-ins-grid">
                          <label className="iv-clip-ins-field">
                            <span>{t('clipStart')}</span>
                            <input type="number" className="iv-input" data-timeline-insp-field="start"
                              min={0} max={MAX_CLIP_DURATION_MS}
                              value={inspClip.startMs} aria-label={`${t('clipStart')} ${inspClip.id}`}
                              onChange={event => {
                                claim()
                                const startMs = clampMs(event.target.value, 0, MAX_CLIP_DURATION_MS)
                                if (startMs === undefined) return
                                patchTrack(inspTrack.id, current => ({
                                  ...current,
                                  clips: current.clips.map(item => (item.id === inspClip.id ? { ...item, startMs } : item)),
                                }))
                              }} />
                          </label>
                          <label className="iv-clip-ins-field">
                            <span>{t('clipDuration')}</span>
                            <input type="number" className="iv-input" data-timeline-insp-field="duration"
                              min={MIN_CLIP_MS} max={MAX_CLIP_DURATION_MS}
                              value={inspClip.durationMs} aria-label={`${t('clipDuration')} ${inspClip.id}`}
                              onChange={event => {
                                claim()
                                const durationMs = clampMs(event.target.value, MIN_CLIP_MS, MAX_CLIP_DURATION_MS)
                                if (durationMs === undefined) return
                                patchClip(inspTrack.id, inspClip.id, item => ({ ...item, durationMs }))
                              }} />
                          </label>
                          {inspTrack.kind === 'subtitle'
                            ? null
                            : (
                              <>
                                <label className="iv-clip-ins-field">
                                  <span>{t('clipSpeed')}</span>
                                  <input type="number" className="iv-input" data-timeline-insp-field="speed"
                                    min={CLIP_SPEED_RANGE.min} max={CLIP_SPEED_RANGE.max} step={0.25}
                                    value={inspClip.speed ?? 1} aria-label={`${t('clipSpeed')} ${inspClip.id}`}
                                    onChange={event => {
                                      const parsed = Number(event.target.value)
                                      if (event.target.value.trim() === '' || !Number.isFinite(parsed)) return
                                      claim()
                                      const speed = Math.min(CLIP_SPEED_RANGE.max, Math.max(CLIP_SPEED_RANGE.min, parsed))
                                      patchClip(inspTrack.id, inspClip.id, item => ({ ...item, speed }))
                                    }} />
                                </label>
                                {/* `P2` 速度曲线：只给视频片段——音频的 atempo 不支持动态倍率 */}
                                {inspTrack.kind === 'video'
                                  ? (
                                    <label className="iv-clip-ins-field">
                                      <span>{t('clipSpeedCurve')}</span>
                                      <select className="iv-select iv-select--sm" data-timeline-insp-field="speedCurve"
                                        value={inspClip.speedCurve ?? ''}
                                        aria-label={`${t('clipSpeedCurve')} ${inspClip.id}`} title={t('speedCurveHint')}
                                        onChange={event => {
                                          const value = event.target.value
                                          claim()
                                          patchClip(inspTrack.id, inspClip.id, item => {
                                            if (value !== 'in' && value !== 'out' && value !== 'in-out') {
                                              const { speedCurve: _omitted, ...rest } = item
                                              return rest
                                            }
                                            return { ...item, speedCurve: value }
                                          })
                                        }}>
                                        <option value=''>{t('speedCurveLinear')}</option>
                                        <option value="in">{t('speedCurveIn')}</option>
                                        <option value="out">{t('speedCurveOut')}</option>
                                        <option value="in-out">{t('speedCurveInOut')}</option>
                                      </select>
                                    </label>
                                  )
                                  : null}
                                <label className="iv-clip-ins-field">
                                  <span>{t('clipFade')}</span>
                                  <input type="number" className="iv-input" min={0} max={MAX_CLIP_FADE_MS} step={50}
                                    value={inspClip.fade ?? 0} aria-label={`${t('clipFade')} ${inspClip.id}`}
                                    onChange={event => {
                                      const fade = clampMs(event.target.value, 0, MAX_CLIP_FADE_MS)
                                      if (fade === undefined) return
                                      claim()
                                      patchClip(inspTrack.id, inspClip.id, item => ({ ...item, fade }))
                                    }} />
                                </label>
                                <details className="iv-disclosure iv-clip-ins-more" data-timeline-insp-advanced="true">
                                  <summary className="iv-disclosure-head">
                                    <Icon name="sliders" size={11} />{t('clipInspectorAdvanced')}
                                    <Icon name="chevron" size={10} className="iv-caret" />
                                  </summary>
                                  <div className="iv-disclosure-body iv-clip-ins-grid">
                                {inspTrack.kind === 'video'
                                  ? (
                                    <>
                                      <label className="iv-clip-ins-field">
                                        <span>{t('clipTransition')}</span>
                                        <select className="iv-select" value={inspClip.transition ?? ''}
                                          aria-label={`${t('clipTransition')} ${inspClip.id}`}
                                          onChange={event => {
                                            claim()
                                            const transition = event.target.value === '' ? undefined : event.target.value as ClipTransition
                                            patchClip(inspTrack.id, inspClip.id, item => ({ ...item, ...transition === undefined ? { transition: undefined } : { transition } }))
                                          }}>
                                          <option value="">{t('none')}</option>
                                          <option value="fade">{t('transitionFade')}</option>
                                          <option value="wipeleft">{t('transitionWipeleft')}</option>
                                          <option value="circleopen">{t('transitionCircleopen')}</option>
                                        </select>
                                      </label>
                                      {inspClip.transition === undefined
                                        ? null
                                        : (
                                          <label className="iv-clip-ins-field">
                                            <span>{t('clipTransitionDuration')}</span>
                                            <input type="number" className="iv-input" min={0} max={MAX_CLIP_TRANSITION_MS} step={50}
                                              value={inspClip.transitionDurationMs ?? 400}
                                              aria-label={`${t('clipTransitionDuration')} ${inspClip.id}`}
                                              onChange={event => {
                                                claim()
                                                const transitionDurationMs = Number(event.target.value)
                                                patchClip(inspTrack.id, inspClip.id, item => ({ ...item, transitionDurationMs: Math.max(0, Math.min(MAX_CLIP_TRANSITION_MS, transitionDurationMs)) }))
                                              }} />
                                          </label>
                                        )}
                                      {inspClip.crop === undefined
                                        ? (
                                          <button type="button" className="iv-btn iv-btn--sm" data-timeline-insp-crop={inspClip.id}
                                            aria-label={`${t('clipCrop')} ${inspClip.id}`} title={t('clipCrop')}
                                            onClick={() => {
                                              claim()
                                              patchClip(inspTrack.id, inspClip.id, item => ({ ...item, crop: { x: 0, y: 0, width: 1920, height: 1080 } }))
                                            }}>
                                            <Icon name="sliders" size={11} />{t('clipCrop')}
                                          </button>
                                        )
                                        : (
                                          <>
                                            <label className="iv-clip-ins-field iv-clip-ins-field--tight">
                                              <span>{t('clipCropX')}</span>
                                              <input type="number" className="iv-input" min={0} max={MAX_CLIP_DURATION_MS} value={inspClip.crop.x}
                                                aria-label={`${t('clipCropX')} ${inspClip.id}`}
                                                onChange={event => {
                                                  const x = clampMs(event.target.value, 0, MAX_CLIP_DURATION_MS)
                                                  if (x === undefined) return
                                                  claim()
                                                  patchClip(inspTrack.id, inspClip.id, item => item.crop === undefined ? item : ({ ...item, crop: { ...item.crop, x } }))
                                                }} />
                                            </label>
                                            <label className="iv-clip-ins-field iv-clip-ins-field--tight">
                                              <span>{t('clipCropY')}</span>
                                              <input type="number" className="iv-input" min={0} max={MAX_CLIP_DURATION_MS} value={inspClip.crop.y}
                                                aria-label={`${t('clipCropY')} ${inspClip.id}`}
                                                onChange={event => {
                                                  const y = clampMs(event.target.value, 0, MAX_CLIP_DURATION_MS)
                                                  if (y === undefined) return
                                                  claim()
                                                  patchClip(inspTrack.id, inspClip.id, item => item.crop === undefined ? item : ({ ...item, crop: { ...item.crop, y } }))
                                                }} />
                                            </label>
                                            <label className="iv-clip-ins-field iv-clip-ins-field--tight">
                                              <span>{t('clipCropW')}</span>
                                              <input type="number" className="iv-input" min={2} max={MAX_CLIP_DURATION_MS} step={2} value={inspClip.crop.width}
                                                aria-label={`${t('clipCropW')} ${inspClip.id}`}
                                                onChange={event => {
                                                  const width = clampEven(event.target.value, 2, MAX_CLIP_DURATION_MS)
                                                  if (width === undefined) return
                                                  claim()
                                                  patchClip(inspTrack.id, inspClip.id, item => item.crop === undefined ? item : ({ ...item, crop: { ...item.crop, width } }))
                                                }} />
                                            </label>
                                            <label className="iv-clip-ins-field iv-clip-ins-field--tight">
                                              <span>{t('clipCropH')}</span>
                                              <input type="number" className="iv-input" min={2} max={MAX_CLIP_DURATION_MS} step={2} value={inspClip.crop.height}
                                                aria-label={`${t('clipCropH')} ${inspClip.id}`}
                                                onChange={event => {
                                                  const height = clampEven(event.target.value, 2, MAX_CLIP_DURATION_MS)
                                                  if (height === undefined) return
                                                  claim()
                                                  patchClip(inspTrack.id, inspClip.id, item => item.crop === undefined ? item : ({ ...item, crop: { ...item.crop, height } }))
                                                }} />
                                            </label>
                                            <button type="button" className="iv-btn iv-btn--sm" data-timeline-insp-crop-remove={inspClip.id}
                                              aria-label={`${t('clipCropRemove')} ${inspClip.id}`} title={t('clipCropRemove')}
                                              onClick={() => { claim(); patchClip(inspTrack.id, inspClip.id, item => ({ ...item, crop: undefined })) }}>
                                              <Icon name="x" size={11} />
                                            </button>
                                          </>
                                        )}
                                    </>
                                  )
                                  : null}
                                  </div>
                                </details>
                                {/* P1-3：片段属性关键帧与调色。与画布的「运动关键帧」不同，这里动的是片段本身 */}
                                <details className="iv-disclosure iv-clip-ins-more" data-timeline-insp-effects="true">
                                  <summary className="iv-disclosure-head">
                                    <Icon name="sliders" size={11} />{t('kfTitle')}
                                    <Icon name="chevron" size={10} className="iv-caret" />
                                  </summary>
                                  <div className="iv-disclosure-body iv-clip-ins-grid">
                                    <ClipKeyframesEditor
                                      kind={inspTrack.kind}
                                      durationMs={effectiveDurationMs(inspClip)}
                                      playheadMs={playheadMs - inspClip.startMs}
                                      keyframes={inspClip.keyframes}
                                      t={t}
                                      onChange={next => {
                                        claim()
                                        patchClip(inspTrack.id, inspClip.id, item => ({
                                          ...item,
                                          ...next.length === 0 ? { keyframes: undefined } : { keyframes: next },
                                        }))
                                      }}
                                    />
                                    {inspTrack.kind === 'video'
                                      ? (
                                        <>
                                          <ClipColorEditor
                                            color={inspClip.color}
                                            t={t}
                                            onChange={next => {
                                              claim()
                                              patchClip(inspTrack.id, inspClip.id, item => ({
                                                ...item,
                                                ...next === undefined ? { color: undefined } : { color: next },
                                              }))
                                            }}
                                          />
                                          {/* `F-65` 整集套用：把这一档写到本集所有视频片段，或整集清除。
                                              会覆盖别人的手调时先确认，不静默抹掉。 */}
                                          <div className="iv-add-row" data-timeline-color-episode="true">
                                            <button type="button" className="iv-btn iv-btn--sm"
                                              data-timeline-color-apply-episode="true"
                                              disabled={inspClip.color === undefined}
                                              title={t('colorApplyEpisodeHint')}
                                              onClick={() => { requestColorApply(inspClip.color) }}>
                                              <Icon name="layers" size={11} />{t('colorApplyEpisode')}
                                            </button>
                                            <button type="button" className="iv-btn iv-btn--sm"
                                              data-timeline-color-clear-episode="true"
                                              title={t('colorClearEpisodeHint')}
                                              onClick={() => { requestColorApply(undefined) }}>
                                              <Icon name="trash" size={11} />{t('colorClearEpisode')}
                                            </button>
                                          </div>
                                          {pendingColorApply === undefined
                                            ? null
                                            : (
                                              <div className="iv-add-row" data-timeline-color-confirm="true">
                                                <span className="iv-hint" data-timeline-color-confirm-text="true">
                                                  {(pendingColorApply.grade === undefined ? t('colorClearConfirm') : t('colorApplyConfirm'))
                                                    .replace('{n}', String(pendingColorApply.overwritten))}
                                                </span>
                                                <button type="button" className="iv-btn iv-btn--sm"
                                                  data-timeline-color-confirm-apply="true"
                                                  onClick={() => { commitColorApply(pendingColorApply.grade) }}>
                                                  {t('colorApplyConfirmGo')}
                                                </button>
                                                <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm"
                                                  data-timeline-color-confirm-cancel="true"
                                                  onClick={() => { setPendingColorApply(undefined) }}>
                                                  {t('cancel')}
                                                </button>
                                              </div>
                                            )}
                                        </>
                                      )
                                      : null}
                                  </div>
                                </details>
                              </>
                            )}
                          {inspTrack.kind === 'subtitle'
                            ? (
                              <details className="iv-disclosure iv-clip-ins-more" data-timeline-insp-advanced="true">
                                <summary className="iv-disclosure-head">
                                  <Icon name="sliders" size={11} />{t('clipInspectorAdvanced')}
                                  <Icon name="chevron" size={10} className="iv-caret" />
                                </summary>
                                <div className="iv-disclosure-body iv-clip-ins-grid">
                                <label className="iv-clip-ins-field iv-clip-ins-field--tight">
                                  <span>{t('styleFontSize')}</span>
                                  <input type="number" className="iv-input" min={8} max={200} value={inspClip.style?.fontSize ?? 32}
                                    aria-label={`${t('styleFontSize')} ${inspClip.id}`}
                                    onChange={event => {
                                      claim()
                                      const fontSize = Number(event.target.value)
                                      patchTrack(inspTrack.id, current => ({
                                        ...current,
                                        clips: current.clips.map(item => (item.id === inspClip.id ? { ...item, style: { ...item.style, fontSize } } : item)),
                                      }))
                                    }} />
                                </label>
                                <label className="iv-clip-ins-field iv-clip-ins-field--tight">
                                  <span>{t('styleColor')}</span>
                                  <input type="color" className="iv-color" value={inspClip.style?.color ?? '#ffffff'}
                                    aria-label={`${t('styleColor')} ${inspClip.id}`}
                                    onChange={event => {
                                      claim()
                                      const color = event.target.value
                                      patchTrack(inspTrack.id, current => ({
                                        ...current,
                                        clips: current.clips.map(item => (item.id === inspClip.id ? { ...item, style: { ...item.style, color } } : item)),
                                      }))
                                    }} />
                                </label>
                                <label className="iv-clip-ins-field iv-clip-ins-field--tight">
                                  <span>{t('stylePosition')}</span>
                                  <select className="iv-select" value={inspClip.style?.position ?? 'bottom'}
                                    aria-label={`${t('stylePosition')} ${inspClip.id}`}
                                    onChange={event => {
                                      claim()
                                      const position = event.target.value as NonNullable<SubtitleStyle['position']>
                                      patchTrack(inspTrack.id, current => ({
                                        ...current,
                                        clips: current.clips.map(item => (item.id === inspClip.id ? { ...item, style: { ...item.style, position } } : item)),
                                      }))
                                    }}>
                                    {(['top', 'middle', 'bottom', 'bottom-safe'] as const).map(position => (
                                      <option key={position} value={position}>{subtitlePositionLabel(position, t)}</option>
                                    ))}
                                  </select>
                                </label>
                                <SubtitleStylePresets
                                  style={inspClip.style}
                                  t={t}
                                  onChange={next => {
                                    claim()
                                    patchClip(inspTrack.id, inspClip.id, item => ({ ...item, style: next }))
                                  }}
                                />
                                {/* 一集几十条字幕时逐条点预设是真实手工成本：一键把当前这条的预设
                                    套到全部字幕。只覆盖样式字段，每条的字号/位置/字体保留。 */}
                                {subtitleClipTotal > 1
                                  ? (
                                    <div className="iv-preset-row" data-timeline-subtitle-preset-all-row="true">
                                      <button type="button" className="iv-btn iv-btn--sm"
                                        data-timeline-subtitle-preset-all="true"
                                        title={t('subtitlePresetApplyAllHint')}
                                        onClick={() => {
                                          claim()
                                          applySubtitlePresetToAll(subtitlePresetOf(inspClip.style))
                                        }}>
                                        <Icon name="layers" size={11} />
                                        {t('subtitlePresetApplyAll')
                                          .replace('{preset}', t(`subtitlePreset_${subtitlePresetOf(inspClip.style)}` as WorkbenchLocaleKey))
                                          .replace('{count}', String(subtitleClipTotal))}
                                      </button>
                                    </div>
                                  )
                                  : null}
                                {/* 说话人分色：说话人取自片段字段或「名字：」前缀，同一人同色，
                                    旁白保持白色；只改字色，不动字号/位置/描边。 */}
                                {subtitleClipTotal > 0
                                  ? (
                                    <div className="iv-preset-row" data-timeline-subtitle-speaker-colors-row="true">
                                      <button type="button" className="iv-btn iv-btn--sm"
                                        data-timeline-subtitle-speaker-colors="true"
                                        title={t('subtitleSpeakerColorsHint')}
                                        onClick={() => {
                                          claim()
                                          applySpeakerColorsToAll()
                                        }}>
                                        <Icon name="user" size={11} />
                                        {t('subtitleSpeakerColors')}
                                      </button>
                                    </div>
                                  )
                                  : null}
                                </div>
                              </details>
                            )
                            : null}
                        </div>
                      </div>
                    )
                  })()}

                  {/* 导出条：常驻轨道下方（D1）——先看内容、再导出；导出中参数语义禁用而非仅视觉置灰 */}
                  <div className="iv-toolbar iv-toolbar--export iv-tl-export" data-timeline-export-busy={renderRunning ? 'true' : 'false'}>
                    <div className="iv-tl-params">
                    {/* B6 分辨率 / 帧率 / 宽高比选择 */}
                    <label className="iv-field">
                      <span className="iv-field-label">{t('paramResolution')}</span>
                      <select className="iv-select iv-select--sm" data-timeline-export-resolution="true" aria-label={t('paramResolution')}
                        disabled={renderRunning}
                        value={exportResolution} onChange={event => { setExportResolution(event.target.value); setAssetRegistered(false) }}>
                        <option value="default">{t('resolutionDefault')}</option>
                        <option value="480">{t('resolution480')}</option>
                        <option value="768">{t('resolution768')}</option>
                        {/* `P2-4`：1080 档是平台预设的落点（抖音 1080×1920 / B 站 1920×1080） */}
                        <option value="1080">{t('resolution1080')}</option>
                        <option value="2k">{t('resolution2k')}</option>
                      </select>
                    </label>
                    <label className="iv-field">
                      <span className="iv-field-label">{t('fps')}</span>
                      <select className="iv-select iv-select--sm" data-timeline-export-fps="true" aria-label={t('fps')}
                        disabled={renderRunning}
                        value={exportFps} onChange={event => { setExportFps(Number(event.target.value)); setAssetRegistered(false) }}>
                        <option value={24}>24</option>
                        <option value={25}>25</option>
                        <option value={30}>30</option>
                        <option value={60}>60</option>
                      </select>
                    </label>
                    <label className="iv-field">
                      <span className="iv-field-label">{t('paramRatio')}</span>
                      <select className="iv-select iv-select--sm" data-timeline-export-aspect="true" aria-label={t('paramRatio')}
                        disabled={renderRunning}
                        value={exportAspect} onChange={event => { setExportAspect(event.target.value); setAssetRegistered(false) }}>
                        <option value="landscape">{t('ratioLandscape')}</option>
                        <option value="portrait">{t('ratioPortrait')}</option>
                        <option value="square">{t('ratioSquare')}</option>
                        <option value="vertical">{t('ratioVertical')}</option>
                        {/* 应用导出预设后切到这里：不按档位重算宽高，原样保留预设规格 */}
                        <option value="">{t('exportPresetKeepRatio')}</option>
                      </select>
                    </label>
                    {/* `P2-5.1a` D1：与右侧发布面板共用同一组控件与状态（平台/预设/规格） */}
                    <PublishSpecControls anchor="timeline" t={t} disabled={renderRunning}
                      platform={publishSpec.platform} exportPresets={exportPresets}
                      activeExportPresetId={activeExportPresetId} newExportPresetName={newExportPresetName}
                      spec={exportPreviewFormat}
                      onPlatformChange={selectPublishPlatform} onSelectPreset={selectExportPreset}
                      onRemovePreset={removeSelectedPreset}
                      onNameChange={setNewExportPresetName} onSavePreset={saveCurrentAsPreset} />
                    {publishPlatform === undefined || publishPreview === undefined
                      ? null
                      : (
                        <details className="iv-disclosure iv-publish" data-timeline-publish="true">
                          <summary className="iv-disclosure-head">
                            <Icon name="sliders" size={11} />{t('publishMeta')}
                            <Icon name="chevron" size={10} className="iv-caret" />
                          </summary>
                          <div className="iv-disclosure-body iv-publish-body">
                            <label className="iv-field iv-publish-field">
                              <span className="iv-field-label">
                                {t('publishTitle')}
                                <i className="iv-field-note" data-timeline-publish-title-count="true">
                                  {charCount(publishPreview.meta.title)}/{publishPlatform.titleMax}
                                </i>
                              </span>
                              <input className="iv-input" data-timeline-publish-title="true"
                                value={publishSpec.title}
                                placeholder={t('publishTitlePlaceholder')}
                                disabled={renderRunning}
                                onChange={event => updatePublishSpec({ title: event.target.value })} />
                            </label>
                            <label className="iv-field iv-publish-field">
                              <span className="iv-field-label">
                                {t('publishDescription')}
                                <i className="iv-field-note">{charCount(publishPreview.meta.description)}/{publishPlatform.descriptionMax}</i>
                              </span>
                              <input className="iv-input" data-timeline-publish-description="true"
                                value={publishSpec.description}
                                placeholder={t('publishDescriptionPlaceholder')}
                                disabled={renderRunning}
                                onChange={event => updatePublishSpec({ description: event.target.value })} />
                            </label>
                            <label className="iv-field iv-publish-field">
                              <span className="iv-field-label">
                                {t('publishTags')}
                                <i className="iv-field-note">{publishPreview.meta.tags.length}/{publishPlatform.tagCountMax}</i>
                              </span>
                              <input className="iv-input" data-timeline-publish-tags="true"
                                value={publishSpec.tags}
                                placeholder={t('publishTagsPlaceholder')}
                                disabled={renderRunning}
                                onChange={event => updatePublishSpec({ tags: event.target.value })} />
                            </label>
                            {/* 附带切片画幅：每个画幅是一条独立渲染任务（各自进度、各自文件），
                                不并进主成片——混在一个任务里进度语义会糊。清单里先列出来。 */}
                            <div className="iv-publish-slices" data-timeline-publish-slices="true">
                              <span className="iv-field-label" title={t('publishSlicesHint')}>{t('publishSlices')}</span>
                              <div className="iv-publish-slice-row">
                                {DERIVABLE_RATIOS.filter(ratio => ratio !== publishPlatform.ratio).map(ratio => {
                                  const active = publishSpec.slices.includes(ratio)
                                  return (
                                    <button
                                      key={ratio}
                                      type="button"
                                      className={`iv-chip ${active ? 'iv-chip--ok' : ''}`}
                                      data-timeline-publish-slice={ratio}
                                      aria-pressed={active}
                                      disabled={renderRunning}
                                      onClick={() => updatePublishSpec({
                                        slices: active
                                          ? publishSpec.slices.filter(entry => entry !== ratio)
                                          : [...publishSpec.slices, ratio],
                                      })}
                                    >
                                      {ratio}
                                    </button>
                                  )
                                })}
                              </div>
                            </div>
                            {/* 交付清单先摆出来：点导出之前就知道会拿到哪几个文件 */}
                            <div className="iv-publish-files" data-timeline-publish-files="true">
                              <span className="iv-field-label">{t('publishFiles')}</span>
                              <ul>
                                {publishPreview.bundle.map(file => (
                                  <li key={`${file.kind}:${file.fileName}`} data-publish-file-kind={file.kind} title={file.note}>
                                    <b>{file.fileName}</b><i>{file.note}</i>
                                  </li>
                                ))}
                              </ul>
                            </div>
                            {publishPreview.meta.warnings.length === 0
                              ? <p className="iv-hint">{t('publishOk')}</p>
                              : (
                                <ul className="iv-publish-warn" data-timeline-publish-warnings="true">
                                  {publishPreview.meta.warnings.map(warning => (
                                    <li key={`${warning.field}:${warning.message}`}>{warning.message}</li>
                                  ))}
                                </ul>
                              )}
                            <p className="iv-hint">{publishPlatform.note}</p>
                          </div>
                        </details>
                      )}
                    {/* 两个开关属于时间轴数据而非导出临时参数，放导出条语义更准 */}
                    <label className="iv-check">
                      <input type="checkbox" data-timeline-burn="true" checked={timeline.burnSubtitles}
                        disabled={renderRunning}
                        aria-label={t('burnSubtitles')}
                        onChange={event => {
                          const burnSubtitles = event.target.checked
                          setTimeline(current => current === undefined ? current : { ...current, burnSubtitles })
                          setTimelineState('dirty')
                        }} />
                      {t('burnSubtitles')}
                    </label>
                    <label className="iv-check">
                      <input type="checkbox" data-timeline-loudness="true" checked={timeline.normalizeLoudness === true}
                        disabled={renderRunning}
                        aria-label={t('normalizeLoudness')}
                        onChange={event => {
                          const normalizeLoudness = event.target.checked
                          setTimeline(current => current === undefined ? current : { ...current, normalizeLoudness })
                          setTimelineState('dirty')
                        }} />
                      {t('normalizeLoudness')}
                    </label>
                    </div>
                    {/* `B2`：把档位换算结果直接摆出来。选完参数就能看见会导出多大，
                        不用等成片、也不用信下拉文案——这是"规格控件到底生效没有"的当场凭证。 */}
                    {exportPreviewFormat === undefined
                      ? null
                      : (
                        <span className="iv-tl-spec" data-timeline-export-spec="true" title={t('exportSpecHint')}>
                          <b>{exportPreviewFormat.width}×{exportPreviewFormat.height}</b>
                          <i>{exportPreviewFormat.frameRate}fps</i>
                        </span>
                      )}

                    {/* `F-64` 导出前检查：结构问题 + 素材质检（黑屏/静音/削波）。
                        质检要解码素材，所以是显式动作，不是每次改动自动跑。 */}
                    <button type="button" className="iv-btn iv-btn--sm" data-timeline-preflight="true"
                      disabled={renderRunning || preflightBusy || timeline.tracks.find(track => track.kind === 'video')?.clips.length === 0}
                      title={t('preflightHint')}
                      onClick={() => { void runPreflight() }}>
                      <Icon name="check" size={11} />{preflightBusy ? t('preflightRunning') : t('preflightRun')}
                    </button>
                    <button type="button" className={`iv-btn iv-btn--acc iv-btn--lg iv-btn--cta${renderRunning ? ' iv-btn--busy' : ''}`} data-timeline-export="true"
                      aria-busy={renderRunning ? 'true' : undefined}
                      disabled={renderRunning || timeline.tracks.find(track => track.kind === 'video')?.clips.length === 0}
                      onClick={() => {
                        setAssetRegistered(false)
                        void run(async () => {
                          // `B-16`：先记一笔导出账（遥测性质，记账失败不挡导出本身）
                          try {
                            const attempt = await apiRef.current.recordExport({
                              projectId: timeline.projectId, timelineId: timeline.id,
                            })
                            setExportRecordId(attempt.id)
                          } catch {
                            // 历史记账失败静默：导出照常，历史里少一条
                          }
                          const mainJob = await apiRef.current.renderTimeline(
                            timeline.id, timeline.projectId,
                            {
                              resolution: exportResolution, fps: exportFps, aspect: exportAspect,
                              // `P2-4`：选了平台才带 publish（不带就还是老行为：时间戳文件名、无封面清单）
                              ...publishPlatform === undefined
                                ? {}
                                : {
                                    publish: {
                                      platform: publishPlatform.id,
                                      ...publishSpec.title === '' ? {} : { title: publishSpec.title },
                                      ...publishSpec.description === '' ? {} : { description: publishSpec.description },
                                      ...publishSpec.tags === '' ? {} : { tags: publishSpec.tags.split(/[,，\s]+/u) },
                                    },
                                  },
                            },
                          )
                          setRenderJob(mainJob)
                          // 附带切片：**另起渲染任务**（不是并进主成片）。提交失败只报切片，
                          // 主成片已经排上队，不该因为它也报错。
                          if (publishPlatform !== undefined && publishSpec.slices.length > 0) {
                            try {
                              const sliced = await apiRef.current.renderRatioSlices({
                                timelineId: timeline.id, ratios: publishSpec.slices,
                              })
                              if (sliced.jobs.length > 0) {
                                setNotice({ text: t('publishSlicesSubmitted').replace('{n}', String(sliced.jobs.length)), tone: 'info' })
                              } else {
                                setNotice({ text: t('publishSlicesNone'), tone: 'info' })
                              }
                              // 某个画幅派生不出来时如实点名，不静默跳过
                              if (sliced.warnings.length > 0) setNotice({ text: sliced.warnings.join(' · '), tone: 'error' })
                            } catch (error) {
                              setNotice({
                                text: `${t('publishSlicesFailed')}：${error instanceof Error ? error.message : String(error)}`,
                                tone: 'error',
                              })
                            }
                          }
                        })
                      }}>
                      <Icon name="download" />{t('exportStart')}
                    </button>
                    {/* `P2-3` L1 审片包：本地生成代理版（长边 640）+ 同名字幕 + 审片清单，
                        用来发给别人看片。不上传、不需要账号——怎么传由用户自己决定。 */}
                    <button type="button" className="iv-btn iv-btn--sm" data-timeline-review-export="true"
                      disabled={renderRunning || bulkExporting || timeline.tracks.find(track => track.kind === 'video')?.clips.length === 0}
                      title={t('reviewExportHint')}
                      onClick={() => {
                        setReviewPackage(undefined)
                        void run(async () => {
                          const exported = await apiRef.current.reviewExport(timeline.id)
                          setRenderJob(exported.render)
                          setReviewPackage({ renderId: exported.render.id, review: exported.review })
                          setNotice({
                            text: t('reviewExportQueued').replace('{name}', exported.review.proxy.fileName),
                            tone: 'info',
                          })
                        })
                      }}>
                      <Icon name="eye" size={11} />{t('reviewExport')}
                    </button>
                    {/* `P2-3` L1 评论回收：评审人把 review.json / notes.json 发回来后，
                        贴路径（桌面壳）或贴 JSON（网页壳）就能挂到片段上。 */}
                    <button type="button" className="iv-btn iv-btn--sm" data-timeline-review-import="true"
                      aria-expanded={reviewImportOpen ? 'true' : undefined}
                      title={t('reviewNotesHint')}
                      onClick={() => {
                        setReviewImportOpen(current => !current)
                        setReviewImportSummary(undefined)
                      }}>
                      <Icon name="clipboard" size={11} />{t('reviewNotes')}{reviewNotes.length === 0 ? '' : ` · ${reviewNotes.length}`}
                    </button>
                    {reviewImportOpen
                      ? (
                        <span className="iv-add-row" style={{ flex: '1 1 260px' }} data-timeline-review-import-row="true">
                          {/* 用 textarea 不用 input：贴进来的 JSON 通常带换行，
                              单行 input 会把换行抹掉，解析出来就是坏 JSON */}
                          <textarea className="iv-input" rows={2} style={{ flex: 1, minWidth: '160px', resize: 'vertical' }}
                            placeholder={t('reviewNotesPlaceholder')} aria-label={t('reviewNotesPlaceholder')}
                            data-timeline-review-import-input="true"
                            value={reviewImportDraft}
                            onChange={event => { setReviewImportDraft(event.target.value) }} />
                          <button type="button" className="iv-btn iv-btn--sm" data-timeline-review-import-apply="true"
                            disabled={reviewImportDraft.trim() === ''}
                            onClick={() => {
                              const draft = reviewImportDraft.trim()
                              if (draft === '') return
                              void run(async () => {
                                // 以 `{`/`[` 开头当「贴进来的 JSON」，否则当文件路径：
                                // 网页壳读不到本地文件，只有这条路能让它也能导入
                                const imported = await apiRef.current.importReviewNotes(
                                  draft.startsWith('{') || draft.startsWith('[')
                                    ? { timelineId: timeline.id, base64: toBase64(draft) }
                                    : { timelineId: timeline.id, path: draft },
                                )
                                setReviewNotes(imported.notes)
                                setReviewImportDraft('')
                                const summary = [
                                  t('reviewNotesImported')
                                    .replace('{added}', String(imported.added))
                                    .replace('{duplicates}', String(imported.duplicates)),
                                  ...imported.rejected.length === 0
                                    ? []
                                    : [t('reviewNotesRejected')
                                      .replace('{n}', String(imported.rejected.length))
                                      // 前两条点名 + 剩余条数：界面不静默少几条，也不刷屏
                                      .replace('{detail}', imported.rejected.slice(0, 2).map(entry => entry.message).join('；')
                                        + (imported.rejected.length > 2
                                          ? t('reviewNotesRejectedMore').replace('{n}', String(imported.rejected.length))
                                          : ''))],
                                ].join(' · ')
                                setReviewImportSummary(summary)
                              })
                            }}>
                            <Icon name="check" size={11} />{t('reviewNotesApply')}
                          </button>
                          <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm" data-timeline-review-import-close="true"
                            onClick={() => { setReviewImportOpen(false) }}>
                            {t('reviewNotesClose')}
                          </button>
                        </span>
                      )
                      : null}
                    {/* 导入结果留在条上（关掉输入框也能看到），被拒条目同样在这里点名 */}
                    {reviewImportSummary === undefined
                      ? null
                      : (
                        <span className="iv-chip" data-timeline-review-import-summary="true">
                          {reviewImportSummary}
                        </span>
                      )}
                    <button type="button" className="iv-btn iv-btn--sm" disabled={!renderRunning} data-timeline-export-cancel="true"
                      title={!renderRunning ? t('timelineExportCancelHint') : t('exportCancel')}
                      onClick={() => {
                        void run(async () => {
                          const id = renderJob?.id
                          if (id === undefined) return
                          await apiRef.current.cancelRender(id)
                        })
                      }}>
                      {t('exportCancel')}
                    </button>
                    {/* `P2-4` 批量导出：本项目每条有时间轴内容的集各排一个任务（含当前条）。
                        与「导出」并存而不是替换——单条导出仍是最常用的一条路径。 */}
                    <button type="button" className="iv-btn iv-btn--sm" data-timeline-export-all="true"
                      disabled={renderRunning || bulkExporting}
                      title={t('exportAllHint')}
                      onClick={() => { void exportAllTimelines() }}>
                      <Icon name="layers" size={11} />{bulkExporting ? t('exportAllRunning') : t('exportAll')}
                    </button>
                    {/* `F-64` 检查结果留在条上：结构问题（要改）+ 质检问题（建议）。
                        带时间轴的质检问题可点，直接把播放头送过去。 */}
                    {preflight === undefined
                      ? null
                      : (
                        <div className="iv-preflight" data-timeline-preflight-result={preflight.ok ? 'ok' : 'issues'}>
                          <p className="iv-hint" data-timeline-preflight-summary="true">{preflight.summaryLine}</p>
                          {preflight.issues.length === 0
                            ? null
                            : (
                              <ul className="iv-preflight-list" data-timeline-preflight-issues="true">
                                {preflight.issues.map(issue => (
                                  <li key={`${issue.code}:${issue.clipId ?? ''}:${issue.message}`}>{issue.message}</li>
                                ))}
                              </ul>
                            )}
                          {preflight.qc === undefined
                            ? null
                            : preflight.qc.length === 0
                              ? <p className="iv-hint" data-timeline-preflight-qc="none">{t('preflightQcNone')}</p>
                              : (
                                <ul className="iv-preflight-list" data-timeline-preflight-qc="issues">
                                  {preflight.qc.map((issue, index) => (
                                    <li key={`${issue.kind}:${issue.assetPath}:${issue.startMs ?? index}`}>
                                      {issue.startMs === undefined
                                        ? issue.message
                                        : (
                                          <button type="button" className="iv-preflight-jump"
                                            data-timeline-preflight-jump={issue.startMs}
                                            title={t('preflightJump')}
                                            onClick={() => { setPreviewMs(issue.startMs ?? 0) }}>
                                            {issue.message}
                                          </button>
                                        )}
                                    </li>
                                  ))}
                                </ul>
                              )}
                          {(preflight.qcNotes ?? []).map(note => (
                            <p className="iv-hint" key={note} data-timeline-preflight-note="true">{note}</p>
                          ))}
                        </div>
                      )}
                    {/* 发出去的链接：本机留一份记录，重开界面还能再发一次。
                        旧链接照样列在最前一条——评审人可能还在看它。 */}
                    {latestReviewShare === undefined
                      ? null
                      : (
                        <span className="iv-chip iv-chip--ok" data-timeline-review-share="true"
                          title={[
                            latestReviewShare.fileName,
                            t('reviewShareMeta')
                              .replace('{shots}', String(latestReviewShare.targetCount))
                              .replace('{notes}', String(latestReviewShare.noteCount)),
                            latestReviewShare.createdAt,
                          ].join('\n')}>
                          <i className="iv-dot" aria-hidden="true" />
                          <a className="iv-review-link" data-timeline-review-link="true"
                            href={latestReviewShare.reviewUrl} target="_blank" rel="noreferrer">
                            {latestReviewShare.reviewUrl}
                          </a>
                          <button type="button" className="iv-review-copy"
                            data-timeline-review-copy="true"
                            onClick={() => { copyReviewLink(latestReviewShare.reviewUrl) }}>
                            {t('reviewCopyLink')}
                          </button>
                        </span>
                      )}
                    {renderJob === undefined
                      ? null
                      : (
                        <>
                          <span
                            className={`iv-chip${renderJob.status === 'succeeded' ? ' iv-chip--ok' : renderJob.status === 'running' ? ' iv-chip--run' : renderJob.status === 'failed' ? ' iv-chip--err' : ''}`}
                            data-timeline-render={renderJob.status}
                            data-timeline-render-percent={String(renderJob.percent)}
                            title={(renderJob.warnings ?? []).join('\n') || undefined}
                          >
                            <i className="iv-dot" aria-hidden="true" />
                            {t(renderJob.status === 'running' ? 'exportRunning' : renderJob.status === 'succeeded' ? 'exportDone' : 'exportFailed')}
                            {renderJob.status === 'running' ? ` ${renderJob.percent}%` : ''}
                            {renderJob.outputPath === undefined ? '' : ` · ${t('exportResult')} ${baseName(renderJob.outputPath)}`}
                            {renderJob.error === undefined ? '' : ` · ${renderJob.error.slice(0, 90)}`}
                            {/* 成片能出但素材偏短：同一行给一句，完整清单在 title 里 */}
                            {renderJob.status === 'succeeded' && (renderJob.warnings?.length ?? 0) > 0
                              ? ` · ${renderJob.warnings![0]!.slice(0, 80)}`
                              : ''}
                          </span>
                          {renderJob.status === 'running'
                            ? <span className="iv-progress"><i style={{ width: `${Math.max(2, renderJob.percent)}%` }} /></span>
                            : null}
                          {/* 审片包那条不提供「登记为素材」：proxy 是代理画质（长边 640），
                              混进素材库会污染后续生成与剪辑的候选。 */}
                          {renderJob.status === 'succeeded' && renderJob.outputPath !== undefined && reviewPackage?.renderId !== renderJob.id
                            ? (
                              <button type="button" className="iv-btn iv-btn--sm" data-timeline-register="true"
                                disabled={assetRegistered}
                                onClick={() => {
                                  void run(async () => {
                                    await apiRef.current.attachAsset({
                                      projectId: timeline.projectId, path: renderJob.outputPath!, kind: 'video',
                                    })
                                    setAssetRegistered(true)
                                  })
                                }}>
                                <Icon name="layers" />
                                {assetRegistered ? t('alreadyRegistered') : t('registerAsAsset')}
                              </button>
                            )
                            : null}
                          {/* 审片包就绪时补一句「几镜 / 几条评论 / 有没有字幕」——
                              清单里有什么要能当场看到，别让人去翻 review.json。 */}
                          {reviewPackage === undefined || renderJob.id !== reviewPackage.renderId
                            ? null
                            : (
                              <span
                                className={`iv-chip${renderJob.status === 'succeeded' ? ' iv-chip--ok' : renderJob.status === 'failed' ? ' iv-chip--err' : ' iv-chip--run'}`}
                                data-timeline-review-package={renderJob.status}
                                title={[
                                  reviewPackage.review.proxy.fileName,
                                  reviewPackage.review.subtitle === null ? '' : reviewPackage.review.subtitle.fileName,
                                  renderJob.sidecarPath === undefined ? '' : baseName(renderJob.sidecarPath),
                                ].filter(entry => entry !== '').join('\n')}
                              >
                                <i className="iv-dot" aria-hidden="true" />
                                {renderJob.status === 'succeeded'
                                  ? t('reviewPackageReady')
                                      .replace('{targets}', String(reviewPackage.review.targets.length))
                                      .replace('{notes}', String(reviewPackage.review.notes.length))
                                  : t(renderJob.status === 'running' ? 'exportRunning' : 'exportFailed')}
                                {renderJob.status === 'running' ? ` ${renderJob.percent}%` : ''}
                                {renderJob.status === 'succeeded' && reviewPackage.review.subtitle === null
                                  ? ` · ${t('reviewPackageNoSubtitle')}`
                                  : ''}
                              </span>
                            )}
                          {/* `P2-3` L1 上传：把这次导出的代理版换成一条链接发出去。
                              只在导出成功后可点——代理文件还没落盘就上传，只能得到「文件不存在」。 */}
                          {reviewPackage === undefined || renderJob.id !== reviewPackage.renderId
                            || renderJob.status !== 'succeeded'
                            ? null
                            : (
                              <button type="button" className="iv-btn iv-btn--sm" data-timeline-review-upload="true"
                                disabled={reviewUploading}
                                title={t('reviewUploadHint')}
                                onClick={() => {
                                  void run(async () => {
                                    setReviewUploading(true)
                                    try {
                                      const uploaded = await apiRef.current.reviewUpload({
                                        timelineId: timeline.id, renderId: renderJob.id,
                                      })
                                      setReviewShares(uploaded.shares)
                                      setReviewUploadWarnings(uploaded.warnings)
                                      // 后端点名拒收的评论要如实说：静默少几条等于替评审人删意见
                                      const summary = [
                                        t('reviewUploaded').replace('{url}', uploaded.reviewUrl),
                                        ...uploaded.subtitleUploaded ? [] : [t('reviewUploadNoSubtitle')],
                                        ...uploaded.notesSkipped.length === 0
                                          ? []
                                          : [`${t('reviewUploadNotesSkipped')}${uploaded.notesSkipped.length}`],
                                      ].join(' · ')
                                      setNotice({ text: summary, tone: uploaded.notesSkipped.length === 0 ? 'info' : 'error' })
                                    } finally {
                                      setReviewUploading(false)
                                    }
                                  })
                                }}>
                                <Icon name="link" size={11} />{reviewUploading ? t('reviewUploading') : t('reviewUpload')}
                              </button>
                            )}
                          {/* 宿主报的偏差留在界面上（如「锚点按当前时间轴重算」），
                              一闪而过的提示等于没说。 */}
                          {reviewUploadWarnings.length === 0
                            ? null
                            : (
                              <p className="iv-notice" role="status" data-timeline-review-warnings="true">
                                {reviewUploadWarnings.join(' · ')}
                              </p>
                            )}
                        </>
                      )}
                  </div>
                  {clipUndo === undefined
                    ? null
                    : (
                      <p className="iv-notice" role="status" data-timeline-clip-undo="true">
                        {t('timelineClipDeleted')}
                        <button type="button" className="iv-btn iv-btn--sm" data-timeline-clip-undo-button="true"
                          onClick={() => {
                            const { trackId, clip, index } = clipUndo
                            patchTrack(trackId, current => {
                              const clips = [...current.clips]
                              clips.splice(Math.max(0, index), 0, clip)
                              return { ...current, clips }
                            })
                            setSelectedClipId(clip.id)
                            setClipUndo(undefined)
                          }}>
                          {t('timelineUndo')}
                        </button>
                      </p>
                    )}
                  {colorUndo === undefined
                    ? null
                    : (
                      <p className="iv-notice" role="status" data-timeline-color-undo="true">
                        {t('colorUndoHint')}
                        <button type="button" className="iv-btn iv-btn--sm" data-timeline-color-undo-button="true"
                          onClick={() => {
                            const snapshot = colorUndo
                            setTimeline(current => current === undefined ? current : { ...current, tracks: snapshot })
                            setTimelineState('dirty')
                            setColorUndo(undefined)
                          }}>
                          {t('timelineUndo')}
                        </button>
                      </p>
                    )}
                  {rangeUndo === undefined
                    ? null
                    : (
                      <p className="iv-notice" role="status" data-timeline-range-undo="true">
                        {t('timelineRangeCut')}
                        <button type="button" className="iv-btn iv-btn--sm" data-timeline-range-undo-button="true"
                          onClick={() => {
                            const snapshot = rangeUndo
                            setTimeline(current => current === undefined ? current : { ...current, tracks: snapshot })
                            setTimelineState('dirty')
                            setRangeUndo(undefined)
                          }}>
                          {t('timelineUndo')}
                        </button>
                      </p>
                    )}
                  {/* 辅助工具：逐段预览 / 配音 / 多比例，默认收起；与主时间轴互斥的两个播放器都在明确职责 */}
                  <details className="iv-tl-aux" data-timeline-aux="true" open={auxOpen}
                    onToggle={event => { setAuxOpen(event.currentTarget.open) }}>
                    <summary className="iv-disclosure-head">
                      <Icon name="sliders" size={12} />{t('tlAuxTools')}
                      <Icon name="chevron" size={11} className="iv-caret" />
                    </summary>
                    <div className="iv-tl-aux-body">
                      <span className="iv-tl-aux-role">{t('segPreviewRole')}</span>
                      <TimelineSegmentPreview timeline={timeline} t={(key) => t(key as WorkbenchLocaleKey)}
                        programPlaying={playing} onPlayChange={setSegPlaying} />
                      <VoiceCard api={apiRef.current} t={t}
                        shots={activeEpisode === undefined ? [] : activeEpisode.storyboards.flatMap(storyboard => [...storyboard.shots])}
                        voiceCards={voiceCards}
                        timeline={timeline}
                        onTimelineTracks={saveDubTracks}
                        timelineId={timeline?.id}
                        onNotice={(text, tone) => { setNotice({ text, tone }) }} />
                      <RatioSlicesPanel api={apiRef.current} t={t} timelineId={timeline?.id} projectId={activeId} />
                    </div>
                  </details>
                  {/* `P2-3` L1 审片意见列表：片段角标只能一格一格点开看，评审人一次
                      提十几条时得有个地方逐条过——按时间轴位置排、能跳过去、能划掉。
                      数据与角标同源（同一个 `reviewNotes`），不另存一份。 */}
                  <details className="iv-review-board" data-timeline-review-board={String(reviewStats.pending)}
                    open={reviewBoardOpen}
                    onToggle={event => { setReviewBoardOpen(event.currentTarget.open) }}>
                    <summary className="iv-disclosure-head">
                      <Icon name="clipboard" size={12} />{t('reviewBoardTitle')}
                      <span
                        className={`iv-chip${reviewStats.pending === 0 ? ' iv-chip--ok' : ' iv-chip--run'}`}
                        data-timeline-review-board-pending={String(reviewStats.pending)}
                      >
                        {t('reviewBoardPending').replace('{n}', String(reviewStats.pending))}
                        {` · ${t('reviewBoardResolvedCount').replace('{n}', String(reviewStats.resolved))}`}
                      </span>
                      <Icon name="chevron" size={11} className="iv-caret" />
                    </summary>
                    <div className="iv-review-board-body" data-timeline-review-board-body="true">
                      {reviewNotes.length === 0
                        ? <p className="iv-meta" data-timeline-review-board-empty="true">{t('reviewBoardEmpty')}</p>
                        : (
                          <>
                            <div className="iv-review-board-head">
                              {reviewStats.orphan === 0
                                ? null
                                : (
                                  <span className="iv-chip iv-chip--warn" data-timeline-review-orphans={String(reviewStats.orphan)}>
                                    {t('reviewBoardOrphanCount').replace('{n}', String(reviewStats.orphan))}
                                  </span>
                                )}
                              <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm"
                                data-timeline-review-filter={reviewPendingOnly ? 'all' : 'pending'}
                                aria-pressed={reviewPendingOnly ? 'true' : 'false'}
                                onClick={() => { setReviewPendingOnly(current => !current) }}>
                                {reviewPendingOnly ? t('reviewBoardShowAll') : t('reviewBoardPendingOnly')}
                              </button>
                            </div>
                            {reviewVisibleRows.length === 0
                              ? <p className="iv-meta" data-timeline-review-board-clear="true">{t('reviewBoardAllResolved')}</p>
                              : null}
                            <ul className="iv-review-list">
                              {reviewVisibleRows.map(row => {
                                const target = row.target
                                // 锚点 → 片段：`shot` 按 `shotId` 找，`clip` 直接就是片段 id。
                                // 找不到片段就只 seek，不硬选中一个别的片段。
                                const clipId = target === undefined
                                  ? undefined
                                  : target.targetKind === 'shot'
                                    ? timeline.tracks.find(candidate => candidate.kind === 'video')
                                      ?.clips.find(clip => clip.shotId === target.targetId)?.id
                                    : target.targetId
                                const done = row.note.resolved === true
                                return (
                                  <li
                                    key={row.note.id}
                                    className={`iv-review-row${done ? ' iv-review-row--done' : ''}${row.orphan ? ' iv-review-row--orphan' : ''}`}
                                    data-timeline-review-row={row.note.id}
                                    data-timeline-review-row-state={row.orphan ? 'orphan' : done ? 'resolved' : 'pending'}
                                  >
                                    <div className="iv-review-meta">
                                      <span className="iv-review-tc">{timecode(row.atMs)}</span>
                                      <span className="iv-review-anchor">
                                        {row.orphan
                                          ? t('reviewBoardOrphan')
                                          : target === undefined
                                            ? t('reviewBoardWhole')
                                            : t('reviewBoardShot').replace('{n}', String(target.index))}
                                      </span>
                                      <span className="iv-review-author">{row.note.author}</span>
                                    </div>
                                    <p className="iv-review-text">{row.note.body}</p>
                                    <div className="iv-review-actions">
                                      <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm"
                                        data-timeline-review-goto={row.note.id}
                                        disabled={row.orphan}
                                        title={row.orphan ? t('reviewBoardOrphan') : t('reviewBoardGoTo')}
                                        onClick={() => {
                                          setPreviewMs(row.atMs)
                                          if (clipId !== undefined) setSelectedClipId(clipId)
                                        }}>
                                        {t('reviewBoardGoTo')}
                                      </button>
                                      <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm"
                                        data-timeline-review-resolve={row.note.id}
                                        aria-pressed={done ? 'true' : 'false'}
                                        onClick={() => { toggleReviewResolved(row.note) }}>
                                        <Icon name={done ? 'chevron' : 'check'} size={11} />
                                        {done ? t('reviewBoardReopen') : t('reviewBoardResolve')}
                                      </button>
                                    </div>
                                  </li>
                                )
                              })}
                            </ul>
                          </>
                        )}
                    </div>
                  </details>
                  <p className="iv-meta">{t('previewNote')}</p>
                  </PaneBoundary>
                </section>
              )
              : null}
          </section>
        </main>

        {/* ============ 展示列：预览 / 素材 / 资源 / 导出 / 任务 ============ */}
        {dockOpen
          ? null
          : (
            <aside className="iv-dock-rail" data-workbench-dock-rail="true">
              <button
                type="button"
                className="iv-dock-rail-btn"
                data-workbench-dock-expand="true"
                aria-label={`${t('moduleExpand')} ${t('dockTitle')}`}
                title={t('moduleExpand')}
                onClick={() => { setDockOpen(true) }}
              >
                <span className="iv-dock-rail-title">{t('dockTitle')}</span>
                <Icon name="chevron" size={12} />
              </button>
            </aside>
          )}
        <aside className={`iv-dock-col${dockOpen ? '' : ' iv-dock-col--off'}`}>
          <button
            type="button"
            className="iv-dock-head"
            data-workbench-dock-collapse="true"
            aria-label={`${t('moduleCollapse')} ${t('dockTitle')}`}
            title={t('moduleCollapse')}
            onClick={() => { setDockOpen(false) }}
          >
            <span className="iv-dock-title">{t('dockTitle')}</span>
            <Icon name="chevron" size={12} />
          </button>
          {/* 用户面板：顺序见 data-dock-order / 样式表 */}
          <div className="iv-dock">
            {/* `P2-5.1a` 右侧发布模块：精剪模式为完整发布工作台，其它模式只展示「发布记录」台账（D2）；
                `P2-5.8` 按用户动线移到右侧最后，先看内容、再导出、最后交付发布 */}
            <section
              className={`iv-pane iv-pane--quiet${dockFolded.publish ? ' iv-pane--folded' : ''}`}
              data-workbench-pane="panePublish"
              data-dock-order="11"
              data-workbench-planned="false"
            >
              <PaneBoundary label={t('panePublish')} t={t}>
                <div className="iv-pane-head" data-pane-fold-head="true" onClick={onDockHeadClick('publish')}>
                  <h3 className="iv-pane-title">
                    <button
                      type="button"
                      className="iv-pane-toggle"
                      data-pane-toggle="publish"
                      aria-label={`${mode === 'timeline' ? t('panePublish') : t('deskRecords')} · ${t('dockTitle')}`}
                      aria-expanded={!dockFolded.publish}
                      onClick={() => { toggleDockFold('publish') }}
                    >
                      <span className="iv-pane-tile"><Icon name="upload" size={13} /></span>
                      {mode === 'timeline' ? t('panePublish') : t('deskRecords')}
                    </button>
                  </h3>
                  <div className="iv-pane-actions">
                    <button
                      type="button"
                      className="iv-btn iv-btn--icon iv-btn--sm iv-btn--ghost iv-pane-fold"
                      data-dock-fold="publish"
                      aria-expanded={!dockFolded.publish}
                      aria-label={dockFolded.publish ? t('moduleExpand') : t('moduleCollapse')}
                      title={dockFolded.publish ? t('moduleExpand') : t('moduleCollapse')}
                      onClick={() => { toggleDockFold('publish') }}
                    >
                      <Icon name="chevron" size={12} />
                    </button>
                  </div>
                </div>
              {renderPublishDeskBody(mode !== 'timeline')}
              </PaneBoundary>
            </section>
            {/* B-11 素材库体检 pane：运维用途（体积排行/去重/项目统计），对创作没有价值 → 默认不展示 */}
            {showMaintenancePanes
              ? (
              <section className="iv-pane iv-pane--quiet" data-workbench-pane="paneHealth" data-dock-order="9" data-workbench-planned="false">
              <PaneBoundary label={t('paneHealth')} t={t}>
                <div className="iv-pane-head">
                  <span className="iv-pane-tile"><Icon name="sliders" size={13} /></span>
                  <h3 className="iv-pane-title">{t('paneHealth')}</h3>
                </div>
                <AssetHealthPanel
                  api={apiRef.current}
                  formatBytes={formatBytes}
                  t={(key) => t(key as WorkbenchLocaleKey)}
                />
              </PaneBoundary>
              </section>
              )
              : null}

            {/* B-16 导出历史 pane（A-11 exports/*） */}
            <section
              className={`iv-pane iv-pane--quiet${dockFolded.exports ? ' iv-pane--folded' : ''}`}
              data-workbench-pane="paneExports"
              data-dock-order="7"
              data-workbench-planned="false"
            >
              <PaneBoundary label={t('paneExports')} t={t}>
                <div className="iv-pane-head" data-pane-fold-head="true" onClick={onDockHeadClick('exports')}>
                  <h3 className="iv-pane-title">
                    <button
                      type="button"
                      className="iv-pane-toggle"
                      data-pane-toggle="exports"
                      aria-expanded={!dockFolded.exports}
                      onClick={() => { toggleDockFold('exports') }}
                    >
                      <span className="iv-pane-tile"><Icon name="download" size={13} /></span>
                      {t('paneExports')}
                    </button>
                  </h3>
                  <div className="iv-pane-actions">
                    <button
                      type="button"
                      className="iv-btn iv-btn--icon iv-btn--sm iv-btn--ghost iv-pane-fold"
                      data-dock-fold="exports"
                      aria-expanded={!dockFolded.exports}
                      aria-label={dockFolded.exports ? t('moduleExpand') : t('moduleCollapse')}
                      title={dockFolded.exports ? t('moduleExpand') : t('moduleCollapse')}
                      onClick={() => { toggleDockFold('exports') }}
                    >
                      <Icon name="chevron" size={12} />
                    </button>
                  </div>
                </div>
                <ExportHistoryPanel
                  api={apiRef.current}
                  projects={projects}
                  formatBytes={formatBytes}
                  refreshTick={exportsTick}
                  onRetry={(record, label) => { void retryExport(record, label) }}
                  // 导出动作在时间轴模式：这里只负责把用户送过去，并如实说明为什么不能导
                  onExport={() => {
                    setMode('timeline')
                    // 切模式后新面板才挂载，等一帧再滚，避免滚到还没渲染的节点
                    window.setTimeout(() => { scrollToPane('paneTimeline') }, 0)
                  }}
                  exportHint={t('exportsNeedTimeline')}
                  // 就地看片：送进右侧预览面板（已折叠会先展开），并直接开始播
                  onPreview={(path) => { previewAsset(path, 'video', true) }}
                  t={(key) => t(key as WorkbenchLocaleKey)}
                />
              </PaneBoundary>
            </section>

            <section className={`iv-pane iv-pane--quiet${dockFolded.assets ? ' iv-pane--folded' : ''}`} data-workbench-pane="paneAssets" data-dock-order="4" data-workbench-planned="false">
              <PaneBoundary label={t('paneAssets')} t={t}>
                <div className="iv-pane-head" data-pane-fold-head="true" onClick={onDockHeadClick('assets')}>
                <h3 className="iv-pane-title">
                  <button
                    type="button"
                    className="iv-pane-toggle"
                    data-pane-toggle="assets"
                    aria-expanded={!dockFolded.assets}
                    onClick={() => { toggleDockFold('assets') }}
                  >
                    <span className="iv-pane-tile"><Icon name="layers" size={13} /></span>
                    {t('paneAssets')}
                  </button>
                </h3>
                <div className="iv-pane-actions">
                  <button
                    type="button"
                    className="iv-btn iv-btn--icon iv-btn--sm iv-btn--ghost iv-pane-fold"
                    data-dock-fold="assets"
                    aria-expanded={!dockFolded.assets}
                    aria-label={dockFolded.assets ? t('moduleExpand') : t('moduleCollapse')}
                    title={dockFolded.assets ? t('moduleExpand') : t('moduleCollapse')}
                    onClick={() => { toggleDockFold('assets') }}
                  >
                    <Icon name="chevron" size={12} />
                  </button>
                </div>
              </div>
              {/* 筛选/搜索/排序放在表头下方：标题行只留图标、名称和折叠箭头，和相邻面板对齐 */}
              <div className="iv-toolbar iv-asset-controls">
                <select
                  className="iv-select"
                  aria-label={t('filterAll')}
                  value={assetFilter}
                  onChange={event => { setAssetFilter(event.target.value as 'all' | MediaKind) }}
                >
                  <option value="all">{t('filterAll')}</option>
                  <option value="image">{t('filterImage')}</option>
                  <option value="video">{t('filterVideo')}</option>
                  {/* `F12`：合成出来的音频也能在素材库里单独筛出来 */}
                  <option value="audio">{t('filterAudio')}</option>
                </select>
                {/* `T6` 搜索：匹配文件名/提示词/模型名 */}
                <input
                  className="iv-input iv-asset-search"
                  type="search"
                  placeholder={t('assetSearchPlaceholder')}
                  aria-label={t('assetSearchPlaceholder')}
                  data-asset-search="true"
                  value={assetQuery}
                  onChange={event => { setAssetQuery(event.target.value) }}
                />
                <select
                  className="iv-select"
                  aria-label={t('assetSortLabel')}
                  data-asset-sort="true"
                  value={assetSort}
                  onChange={event => { setAssetSort(event.target.value as typeof assetSort) }}
                >
                  <option value="newest">{t('assetSortNewest')}</option>
                  <option value="oldest">{t('assetSortOldest')}</option>
                  <option value="largest">{t('assetSortLargest')}</option>
                  <option value="name">{t('assetSortName')}</option>
                </select>
              </div>
              <div className="iv-storage" data-asset-storage="true">
                <span className="iv-meta">
                  {t('storageUsageLabel')}：{storageSize === undefined
                    ? t('storageUsageLoading')
                    : `${storageSize.count} ${t('storageUsageFiles')} · ${formatBytes(storageSize.totalBytes)}`}
                </span>
                <button
                  type="button"
                  className="iv-btn iv-btn--ghost iv-btn--sm"
                  data-asset-reveal="true"
                  title={t('storageRevealFolder')}
                  onClick={() => {
                    void run(async () => {
                      const result = await apiRef.current.revealOutputs()
                      setRevealNote(result.ok ? undefined : t('storageRevealFailed').replace('{path}', result.path))
                    })
                  }}
                >
                  <Icon name="download" size={11} />{t('storageRevealFolder')}
                </button>
                {revealNote === undefined
                  ? null
                  : <span className="iv-meta iv-meta--warn" data-asset-reveal-note="true">{revealNote}</span>}
              </div>
              <div className="iv-toolbar">
                <button
                  type="button"
                  className="iv-btn iv-btn--sm"
                  data-asset-refresh="true"
                  disabled={busy || activeProject === undefined}
                  onClick={() => {
                    void run(async () => {
                      const project = activeProject
                      if (project === undefined) return
                      // 刷新 = 重扫 outputs 目录 + 登记全部未登记产物 + 合并重复记录：
                      // 一次让目录里现有的文件全部出现在素材列表，不再分三个按钮各做一半
                      const scanned = await apiRef.current.listOutputs()
                      setOutputs(scanned)
                      const known = new Set(assets.map(asset => asset.path))
                      const pending = scanned.filter(output => !known.has(output.path))
                      const created = pending.length === 0
                        ? 0
                        : (await apiRef.current.attachAssets({
                          projectId: project.id,
                          items: pending.map(output => ({ path: output.path, kind: output.kind, bytes: output.bytes })),
                        })).created
                      const removed = await apiRef.current.compactAssets()
                      setAssets(await apiRef.current.listAssets(project.id))
                      setNotice({
                        text: t('refreshAssetsDone')
                          .replace('{created}', String(created))
                          .replace('{removed}', String(removed)),
                        tone: 'info',
                      })
                    })
                  }}
                >
                  <Icon name="refresh" />{t('refresh')}
                </button>
                <label className="iv-btn iv-btn--sm" style={{ cursor: 'pointer' }} title={t('importFiles')}>
                  <Icon name="plus" />{t('importFiles')}
                  <input
                    type="file"
                    multiple
                    accept="image/*,video/*,audio/*"
                    style={{ display: 'none' }}
                    onChange={event => {
                      const files = [...(event.target.files ?? [])] as Array<File & { path?: string }>
                      // Electron 32+ 的 File 上没有 path，桌面壳把真实路径放在 __DSH_HOST_PATHS__ 里
                      const bridge = (globalThis as { __DSH_HOST_PATHS__?: { pathFor(file: File): string } }).__DSH_HOST_PATHS__
                      // 逐文件取路径，保留取不到的文件名，便于在 Windows 上定位桥是否生效
                      const resolved = files.map(file => ({
                        name: file.name,
                        path: bridge?.pathFor(file) ?? file.path ?? '',
                      }))
                      const paths = resolved.map(entry => entry.path).filter(entry => entry !== '')
                      event.target.value = ''
                      if (paths.length === 0) {
                        const names = resolved.map(entry => entry.name).filter(name => name !== '').join('、')
                        setNotice({
                          text: `${t('importUnsupported')}${names === '' ? '' : `（${names}）`}`,
                          tone: 'error',
                        })
                        return
                      }
                      void run(async () => {
                        const project = activeProject
                        if (project === undefined) {
                          setNotice({ text: t('importNoProject'), tone: 'error' })
                          return
                        }
                        // 宿主把文件复制进 outputs 目录并登记成素材，返回后本地列表立刻刷新
                        const result = await apiRef.current.importMedia({ projectId: project.id, paths })
                        setAssets(await apiRef.current.listAssets(project.id))
                        setOutputs(await apiRef.current.listOutputs())
                        // 把宿主给出的每条跳过原因显示出来，避免「跳过了但不知道为什么」
                        const detail = result.skipped
                          .map(entry => `${baseName(entry.path)}：${entry.reason}`)
                          .join('；')
                        setNotice({
                          text: detail === ''
                            ? `${t('importDone')}：${result.imported}`
                            : t('importSkippedDetail')
                              .replace('{count}', String(result.skipped.length))
                              .replace('{detail}', detail),
                          tone: detail === '' ? 'info' : 'error',
                        })
                      })
                    }}
                  />
                </label>
              </div>
              {/* `B-7` 批量操作条：有选中才出现；删除走 assets/remove-many，引用走 F2 参考图列表 */}
              {selectedAssets.length === 0
                ? null
                : (
                  <div className="iv-bulk" data-asset-bulk="true">
                    <span className="iv-chip iv-chip--run">
                      <i className="iv-dot" aria-hidden="true" />
                      {t('assetSelectedCount').replace('{n}', String(selectedAssets.length))}
                    </span>
                    <button
                      type="button"
                      className="iv-btn iv-btn--danger iv-btn--sm"
                      data-bulk-remove="true"
                      disabled={busy}
                      onClick={() => { bulkRemoveAssets(false) }}
                    >
                      <Icon name="trash" size={11} />{t('bulkRemove')}
                    </button>
                    <button
                      type="button"
                      className="iv-btn iv-btn--sm"
                      data-bulk-reference="true"
                      disabled={busy}
                      onClick={() => { bulkReferenceAssets() }}
                    >
                      <Icon name="plus" size={11} />{t('bulkReference')}
                    </button>
                    {bulkForceIds === undefined || bulkForceIds.length === 0
                      ? null
                      : (
                        <button
                          type="button"
                          className="iv-btn iv-btn--danger iv-btn--sm"
                          data-bulk-force-remove="true"
                          disabled={busy}
                          onClick={() => { bulkRemoveAssets(true) }}
                        >
                          {t('bulkForceRemove')} ({bulkForceIds.length})
                        </button>
                      )}
                    <button
                      type="button"
                      className="iv-btn iv-btn--ghost iv-btn--sm"
                      onClick={() => { setSelectedAssetIds([]); setBulkForceIds(undefined) }}
                    >
                      {t('bulkClear')}
                    </button>
                  </div>
                )}
              {visibleAssets.length === 0
                ? (
                  <div className="iv-empty" data-asset-empty={assets.length === 0 ? 'none' : 'filtered'}>
                    <span className="iv-empty-tile"><Icon name="layers" size={17} /></span>
                    {/* `T6`：区分「一个素材都没有」和「搜索/过滤没命中」——后者要提示清空搜索 */}
                    {assets.length === 0
                      ? <strong>{t('noAssets')}</strong>
                      : <strong>{t('assetSearchEmpty')}</strong>}
                    {/* `2026-12-18`：noOutputs 只读目录扫描，storageSize 读所有项目已登记素材，
                        两者口径不同；同屏出现「本地产物 27 个文件」+「outputs 目录里还没有产物」会让人以为素材丢了。
                        只有素材库登记数为 0 时才下这个结论，且用 storageSize 的口径。 */}
                    {assets.length === 0 && storageSize?.count === 0 ? <span>{t('noOutputs')}</span> : null}
                  </div>
                )
                : (
                  <VirtualList className="iv-list" items={visibleAssets} renderRow={(asset, _index) => (
                    <li key={asset.id} className="iv-row" data-active={(asset.id === selectedId || asset.id === openedAssetId) ? 'true' : 'false'}
                      draggable
                      data-asset-draggable="true"
                      data-asset-kind={asset.kind}
                      onDragStart={event => { onAssetDragStart(event, asset) }}
                      onDragEnd={() => { draggedAssetKind.current = undefined }}
                      onClick={() => { openAssetPreview(asset) }}>
                      {/* `B-7`：多选复选框（点行=选中预览，点框=加入批量集，两件事不互斥） */}
                      <label className="iv-check iv-row-check" onClick={event => { event.stopPropagation() }}>
                        <input
                          type="checkbox"
                          checked={selectedAssetIds.includes(asset.id) || asset.id === selectedId}
                          data-asset-select={asset.id}
                          aria-label={`${t('assetSelect')} ${baseName(asset.path)}`}
                          onChange={() => {
                            toggleAssetSelection(asset.id)
                            // 单条素材的「当前素材」：勾选即选中，取消勾选即清空
                            setSelectedId(asset.id === selectedId ? undefined : asset.id)
                          }}
                        />
                      </label>
                      {/* 图片与视频统一用 72×48 缩略图：视频取首帧（#t=0.1 先画一帧），
                          音频没有画面，用音符底纹占位（`F12`：合成产物登记后也在这张列表里） */}
                      <span className={`iv-asset-thumb${kindForPath(asset.path, asset.kind) === 'audio' ? ' iv-asset-thumb--audio' : ''}`}>
                        {kindForPath(asset.path, asset.kind) === 'image'
                          ? <img src={`/outputs/${encodeURIComponent(baseName(asset.path))}`} alt="" loading="lazy" />
                          : kindForPath(asset.path, asset.kind) === 'video'
                            ? (
                              <video
                                src={`/outputs/${encodeURIComponent(baseName(asset.path))}#t=0.1`}
                                preload="metadata"
                                muted
                                playsInline
                                aria-hidden="true"
                              />
                            )
                            : <Icon name="music" size={18} />}
                        {kindForPath(asset.path, asset.kind) === 'video'
                          ? (
                            <button
                              type="button"
                              className="iv-asset-thumb-badge"
                              data-asset-play={asset.id}
                              aria-label={`${t('previewPlay')} · ${baseName(asset.path)}`}
                              title={`${t('previewPlay')} · ${baseName(asset.path)}`}
                              onClick={event => {
                                event.stopPropagation()
                                openAssetPreview(asset)
                              }}
                            >
                              <Icon name="play" size={12} />
                            </button>
                          )
                          : null}
                      </span>
                      <button
                        type="button"
                        className="iv-row-btn"
                        aria-pressed={asset.id === selectedId || asset.id === openedAssetId}
                        aria-label={`${t('panePreview')} ${baseName(asset.path)}`}
                        onClick={() => { openAssetPreview(asset) }}
                      >
                        <span className="iv-ellipsis">{baseName(asset.path)}</span>
                        <span className="iv-meta">{formatBytes(asset.bytes)}</span>
                      </button>
                      <div className="iv-row-actions">
                        {/* 集：把这条全局素材加进当前集（只存引用 id） */}
                        {activeEpisode === undefined || isAssetInEpisode(asset)
                          ? null
                          : (
                            <button
                              type="button"
                              className="iv-btn iv-btn--icon iv-btn--sm iv-btn--ghost"
                              data-episode-add-asset={asset.id}
                              aria-label={`${t('episodeAddAsset')} ${baseName(asset.path)}`}
                              title={t('episodeAddAsset')}
                              disabled={busy}
                              onClick={event => {
                                event.stopPropagation()
                                addEpisodeAsset(asset.id)
                              }}
                            >
                              <Icon name="layers" size={12} />
                            </button>
                          )}
                        {/* `F12`：音频既不能当参考图也不能当参考视频，这一行不给入口 */}
                        {asset.kind === 'audio'
                          ? null
                          : (
                            <button
                              type="button"
                              className="iv-btn iv-btn--icon iv-btn--sm iv-btn--ghost"
                              aria-label={`${t('referenceAsset')} ${baseName(asset.path)}`}
                              title={t('referenceAsset')}
                              disabled={busy}
                              onClick={event => {
                                event.stopPropagation()
                                // `F2`：追加进按序参考图列表（图片才是参考图；视频走视频槽）
                                if (asset.kind === 'image') addReferenceImage(asset.path)
                                else setGenerateRefVideo(asset.path)
                              }}
                            >
                              <Icon name="plus" size={12} />
                            </button>
                          )}
                        <button
                          type="button"
                          // 可访问名带上文件名：同一区域里可能有多个"删除"按钮
                          className={`iv-btn iv-btn--icon iv-btn--sm${confirming === asset.id ? ' iv-btn--danger' : ' iv-btn--ghost'}`}
                          aria-label={`${confirming === asset.id ? t('confirmRemove') : t('remove')} ${baseName(asset.path)}`}
                          title={confirming === asset.id ? t('confirmRemove') : t('remove')}
                          disabled={busy}
                          onClick={() => {
                            if (confirming !== asset.id) { setConfirming(asset.id); setForceTarget(undefined); return }
                            setConfirming(undefined)
                            const force = forceTarget === asset.id
                            void run(async () => {
                              try {
                                await apiRef.current.removeAsset(asset.id, force)
                                setForceTarget(undefined)
                                setAssets(await apiRef.current.listAssets(asset.projectId))
                              } catch (error) {
                                // 宿主会说明"谁在引用"；这里再给一次明确的二次确认
                                if (!force) setForceTarget(asset.id)
                                throw error
                              }
                            })
                          }}
                        >
                          {confirming === asset.id ? t('confirmRemove') : <Icon name="trash" />}
                        </button>
                        {forceTarget === asset.id
                          ? (
                            <button
                              type="button"
                              className="iv-btn iv-btn--danger iv-btn--sm"
                              data-workbench-force-remove={asset.id}
                              aria-label={`${t('forceRemove')} ${baseName(asset.path)}`}
                              disabled={busy}
                              onClick={() => {
                                void run(async () => {
                                  await apiRef.current.removeAsset(asset.id, true)
                                  setForceTarget(undefined)
                                  setAssets(await apiRef.current.listAssets(asset.projectId))
                                })
                              }}
                            >
                              {t('forceRemove')}
                            </button>
                          )
                          : null}
                      </div>
                    </li>
                  )} />
                )}
              </PaneBoundary>
            </section>

            {/* P2-3 L2-E 云端同步：本地是唯一真源，这里只管"镜像到云端 / 从云端取回副本"。
                视觉上排最前（order 0）——它是「这个项目发到云端了没」的唯一入口。 */}
            <section
              className={`iv-pane iv-pane--quiet${dockFolded.sync ? ' iv-pane--folded' : ''}`}
              data-workbench-pane="paneSync"
              data-dock-order="0"
              data-workbench-planned="false"
            >
              <PaneBoundary label={t('projectSyncPaneTitle')} t={t}>
                <div className="iv-pane-head" data-pane-fold-head="true" onClick={onDockHeadClick('sync')}>
                  <h3 className="iv-pane-title">
                    <button
                      type="button"
                      className="iv-pane-toggle"
                      data-pane-toggle="sync"
                      aria-expanded={!dockFolded.sync}
                      onClick={() => { toggleDockFold('sync') }}
                    >
                      <span className="iv-pane-tile"><Icon name="link" size={13} /></span>
                      {t('projectSyncPaneTitle')}
                    </button>
                  </h3>
                  <div className="iv-pane-actions">
                    <button
                      type="button"
                      className="iv-btn iv-btn--icon iv-btn--sm iv-btn--ghost iv-pane-fold"
                      data-dock-fold="sync"
                      aria-expanded={!dockFolded.sync}
                      aria-label={dockFolded.sync ? t('moduleExpand') : t('moduleCollapse')}
                      title={dockFolded.sync ? t('moduleExpand') : t('moduleCollapse')}
                      onClick={() => { toggleDockFold('sync') }}
                    >
                      <Icon name="chevron" size={12} />
                    </button>
                  </div>
                </div>
                <ProjectCloudPanel
                  api={apiRef.current}
                  t={t}
                  onNotice={(text, tone) => { setNotice({ text, tone }) }}
                  authSignedIn={authLabel?.signedIn === true}
                  {...activeId === undefined ? {} : { projectId: activeId }}
                  {...activeProject === undefined ? {} : { projectName: activeProject.name }}
                  onProjectsChanged={loadProjects}
                  onOpenProject={setActiveId}
                />
              </PaneBoundary>
            </section>

            {/* 技能库：与素材库同级的整体模块，紧跟在媒体素材下面（导演库 / 逆向库，内置只读可禁用） */}
            <section
              className={`iv-pane iv-pane--quiet${dockFolded.skills ? ' iv-pane--folded' : ''}`}
              data-workbench-pane="paneSkills"
              data-dock-order="5"
              data-workbench-planned="false"
            >
              <PaneBoundary label={t('skillsPaneTitle')} t={t}>
                <div className="iv-pane-head" data-pane-fold-head="true" onClick={onDockHeadClick('skills')}>
                  <h3 className="iv-pane-title">
                    <button
                      type="button"
                      className="iv-pane-toggle"
                      data-pane-toggle="skills"
                      aria-expanded={!dockFolded.skills}
                      onClick={() => { toggleDockFold('skills') }}
                    >
                      <span className="iv-pane-tile"><Icon name="sparkles" size={13} /></span>
                      {t('skillsPaneTitle')}
                    </button>
                  </h3>
                  <div className="iv-pane-actions">
                    <button
                      type="button"
                      className="iv-btn iv-btn--icon iv-btn--sm iv-btn--ghost iv-pane-fold"
                      data-dock-fold="skills"
                      aria-expanded={!dockFolded.skills}
                      aria-label={dockFolded.skills ? t('moduleExpand') : t('moduleCollapse')}
                      title={dockFolded.skills ? t('moduleExpand') : t('moduleCollapse')}
                      onClick={() => { toggleDockFold('skills') }}
                    >
                      <Icon name="chevron" size={12} />
                    </button>
                  </div>
                </div>
                <SkillLibraryPanel
                  api={apiRef.current}
                  t={t}
                  onNotice={(text, tone) => { setNotice({ text, tone }) }}
                  onSkillsChanged={reloadDirectorSkills}
                  {...activeProject === undefined ? {} : { projectId: activeProject.id }}
                />
              </PaneBoundary>
            </section>

            {/* 提示词库：紧跟技能库；列表/搜索/分类/确认删除/放大编辑，选一条直接带入生图 */}
            <section
              className={`iv-pane iv-pane--quiet${dockFolded.prompts ? ' iv-pane--folded' : ''}`}
              data-workbench-pane="panePromptLibrary"
              data-dock-order="6"
              data-workbench-planned="false"
            >
              <PaneBoundary label={t('promptLibraryPaneTitle')} t={t}>
                <div className="iv-pane-head" data-pane-fold-head="true" onClick={onDockHeadClick('prompts')}>
                  <h3 className="iv-pane-title">
                    <button
                      type="button"
                      className="iv-pane-toggle"
                      data-pane-toggle="prompts"
                      aria-expanded={!dockFolded.prompts}
                      onClick={() => { toggleDockFold('prompts') }}
                    >
                      <span className="iv-pane-tile"><Icon name="script" size={13} /></span>
                      {t('promptLibraryPaneTitle')}
                    </button>
                  </h3>
                  <div className="iv-pane-actions">
                    <button
                      type="button"
                      className="iv-btn iv-btn--icon iv-btn--sm iv-btn--ghost iv-pane-fold"
                      data-dock-fold="prompts"
                      aria-expanded={!dockFolded.prompts}
                      aria-label={dockFolded.prompts ? t('moduleExpand') : t('moduleCollapse')}
                      title={dockFolded.prompts ? t('moduleExpand') : t('moduleCollapse')}
                      onClick={() => { toggleDockFold('prompts') }}
                    >
                      <Icon name="chevron" size={12} />
                    </button>
                  </div>
                </div>
                <PromptLibraryPanel
                  api={apiRef.current}
                  t={t}
                  projectId={activeId}
                  episodeId={activeEpisodeId}
                  revision={promptLibraryRevision}
                  onApplyPrompt={(text) => {
                    applyPrompt(text)
                    setQuickTab('produce')
                    setCreateTab('image')
                  }}
                  onNotice={(text, tone) => { setNotice({ text, tone }) }}
                />
              </PaneBoundary>
            </section>

            <section
              className={`iv-pane iv-pane--quiet${dockFolded.preview ? ' iv-pane--folded' : ''}`}
              data-workbench-pane="panePreview"
              data-dock-order="3"
              data-workbench-planned="false"
            >
              <PaneBoundary label={t('panePreview')} t={t}>
              <div className="iv-pane-head" data-pane-fold-head="true" onClick={onDockHeadClick('preview')}>
                <h3 className="iv-pane-title">
                  <button
                    type="button"
                    className="iv-pane-toggle"
                    data-pane-toggle="preview"
                    aria-expanded={!dockFolded.preview}
                    onClick={() => { toggleDockFold('preview') }}
                  >
                    <span className="iv-pane-tile"><Icon name="eye" size={13} /></span>
                    {t('panePreview')}
                  </button>
                </h3>
                <div className="iv-pane-actions">
                  {previewTarget === undefined
                    ? null
                    : (
                      <button
                        type="button"
                        className="iv-btn iv-btn--icon iv-btn--sm iv-btn--ghost"
                        data-preview-expand="true"
                        aria-pressed={previewExpanded}
                        aria-label={previewExpanded ? t('previewShrink') : t('previewExpand')}
                        title={previewExpanded ? t('previewShrink') : t('previewExpand')}
                        onClick={() => { setPreviewExpanded(current => !current) }}
                      >
                        <Icon name={previewExpanded ? 'shrink' : 'expand'} size={12} />
                      </button>
                    )}
                  <button
                    type="button"
                    className="iv-btn iv-btn--icon iv-btn--sm iv-btn--ghost iv-pane-fold"
                    data-dock-fold="preview"
                    aria-expanded={!dockFolded.preview}
                    aria-label={dockFolded.preview ? t('moduleExpand') : t('moduleCollapse')}
                    title={dockFolded.preview ? t('moduleExpand') : t('moduleCollapse')}
                    onClick={() => { toggleDockFold('preview') }}
                  >
                    <Icon name="chevron" size={12} />
                  </button>
                </div>
              </div>
              <>
                {hostIsLoopback
                  ? null
                  : (
                    <p className="iv-banner" data-workbench-host-hint="remote" style={{
                      color: 'var(--iv-warn)', background: 'var(--iv-warn-soft)',
                      border: '1px solid color-mix(in srgb, var(--iv-warn) 32%, transparent)',
                      borderRadius: '5px', padding: '6px 9px', fontSize: '10.5px',
                      display: 'flex', alignItems: 'flex-start', gap: 'var(--iv-sp-3)',
                    }}>
                      <Icon name="alert" size={12} />
                      <span>{t('hostHintRemote')}</span>
                    </p>
                  )}
                {previewExpanded
                  ? <div className="iv-preview-backdrop" data-preview-backdrop="true" onClick={() => { setPreviewExpanded(false) }} />
                  : null}
                <div
                  className={`iv-dock-preview${previewExpanded ? ' iv-dock-preview--expanded' : ''}`}
                  data-dock-preview="true"
                  data-preview-expanded={previewExpanded ? 'true' : 'false'}
                  onDoubleClick={event => {
                    if (previewTarget === undefined) return
                    const element = event.target as HTMLElement
                    if (element.closest('button') !== null) return
                    // 播放中的视频交给浏览器原生双击全屏，别和预览放大打架
                    if (element.tagName === 'VIDEO' && previewPlaying) return
                    setPreviewExpanded(current => !current)
                  }}
                >
                  {previewTarget === undefined
                    ? (
                      <div className="iv-empty">
                        <span className="iv-empty-tile"><Icon name="eye" size={17} /></span>
                        <strong>{t('previewEmpty')}</strong>
                      </div>
                    )
                    : (previewKind ?? 'image') === 'video' && !previewPlaying
                      ? (
                        // 首帧 + 大播放键整块可点：点到画面、播放键、文件名任一处都进播放。
                        // 有些浏览器懒加载 <video> 的首帧不画，退化成缩略图底下的文件名条也能点。
                        <button
                          type="button"
                          className="iv-preview-video-thumb"
                          data-preview-video-thumb="true"
                          aria-label={`${t('previewPlay')} · ${baseName(previewTarget.path)}`}
                          title={`${t('previewPlay')} · ${baseName(previewTarget.path)}`}
                          onClick={() => { setPreviewPlaying(true) }}
                        >
                          <video src={`${previewSrc}#t=0.1`} muted preload="metadata" playsInline aria-hidden />
                          <span className="iv-preview-play" data-preview-play="true" aria-hidden="true">
                            <Icon name="play" size={20} />
                          </span>
                          <span className="iv-preview-video-name">{baseName(previewTarget.path)}</span>
                        </button>
                      )
                      : (previewKind ?? 'image') === 'video'
                        ? <video key={previewTarget.path} src={previewSrc} controls autoPlay playsInline preload="auto" />
                        : (previewKind ?? 'image') === 'audio'
                          ? (
                            <div className="iv-preview-audio" data-preview-audio="true">
                              <span className="iv-preview-audio-tile"><Icon name="music" size={22} /></span>
                              <span className="iv-ellipsis">{baseName(previewTarget.path)}</span>
                              <audio key={previewTarget.path} src={previewSrc} controls autoPlay />
                            </div>
                          )
                          : <img alt={baseName(previewTarget.path)} src={previewSrc} />}
                </div>
                {/* `T7` 从预览直接送往生成位：省掉「回素材区选中 → 回上方面板」的往返 */}
                {previewTarget === undefined
                  ? null
                  : (
                    <div className="iv-preview-actions" data-preview-actions={previewKind ?? 'image'}>
                      {(previewKind ?? 'image') === 'image'
                        ? (
                          <>
                            <button
                              type="button"
                              className="iv-btn iv-btn--ghost iv-btn--sm"
                              data-preview-send="reference"
                              onClick={() => {
                                addReferenceImage(previewTarget.path)
                                setNotice({ text: t('previewSentReference'), tone: 'info' })
                              }}
                            >
                              {t('previewAsReference')}
                            </button>
                            <button
                              type="button"
                              className="iv-btn iv-btn--ghost iv-btn--sm"
                              data-preview-send="last-frame"
                              onClick={() => {
                                setGenerateLastFrame(previewTarget.path)
                                setNotice({ text: t('previewSentLastFrame'), tone: 'info' })
                              }}
                            >
                              {t('previewAsLastFrame')}
                            </button>
                          </>
                        )
                        : (previewKind ?? 'image') === 'video'
                          ? (
                            <button
                              type="button"
                              className="iv-btn iv-btn--ghost iv-btn--sm"
                              data-preview-send="reference-video"
                              onClick={() => {
                                setGenerateRefVideo(previewTarget.path)
                                setNotice({ text: t('previewSentReferenceVideo'), tone: 'info' })
                              }}
                            >
                              {t('previewAsReferenceVideo')}
                            </button>
                          )
                          // 音频没有生成位可送（`F12`）：只做试听，不硬塞一个用不上的入口
                          : null}
                    </div>
                  )}
              </>
              </PaneBoundary>
            </section>

            <section
              className={`iv-pane iv-pane--quiet${dockFolded.resources ? ' iv-pane--folded' : ''}`}
              data-workbench-pane="paneResources"
              data-dock-order="2"
              data-workbench-planned="false"
            >
              <PaneBoundary label={resourcePaneTitle} t={t}>
              <div className="iv-pane-head" data-pane-fold-head="true" onClick={onDockHeadClick('resources')}>
                <h3 className="iv-pane-title" data-resource-pane-title="true">
                  <button
                    type="button"
                    className="iv-pane-toggle"
                    data-pane-toggle="resources"
                    aria-expanded={!dockFolded.resources}
                    title={resourcePaneTitle}
                    onClick={() => { toggleDockFold('resources') }}
                  >
                    <span className="iv-pane-tile"><Icon name="tag" size={13} /></span>
                    <span className="iv-ellipsis">{resourcePaneTitle}</span>
                  </button>
                </h3>
                <div className="iv-pane-actions">
                  <input
                    className="iv-input"
                    style={{ width: '96px' }}
                    aria-label={t('resourceFilterPlaceholder')}
                    placeholder={t('resourceFilterPlaceholder')}
                    data-resource-filter="true"
                    value={resourceFilter}
                    onChange={event => { setResourceFilter(event.target.value) }}
                  />
                  <button
                    type="button"
                    className="iv-btn iv-btn--icon iv-btn--sm iv-btn--ghost iv-pane-fold"
                    data-dock-fold="resources"
                    aria-expanded={!dockFolded.resources}
                    aria-label={dockFolded.resources ? t('moduleExpand') : t('moduleCollapse')}
                    title={dockFolded.resources ? t('moduleExpand') : t('moduleCollapse')}
                    onClick={() => { toggleDockFold('resources') }}
                  >
                    <Icon name="chevron" size={12} />
                  </button>
                </div>
              </div>
              {activeEpisode === undefined ? null : (
                <div className="iv-tabs" role="tablist" aria-label={t('episodeResourcesSelected')}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={episodeResourceView === 'selected'}
                    className={`iv-tab${episodeResourceView === 'selected' ? ' on' : ''}`}
                    data-episode-resource-view="selected"
                    onClick={() => { setEpisodeResourceView('selected') }}
                  >
                    <Icon name="check" size={11} />
                    {t('episodeResourcesSelected')}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={episodeResourceView === 'all'}
                    className={`iv-tab${episodeResourceView === 'all' ? ' on' : ''}`}
                    data-episode-resource-view="all"
                    onClick={() => { setEpisodeResourceView('all') }}
                  >
                    <Icon name="layers" size={11} />
                    {t('episodeResourcesAll')}
                  </button>
                </div>
              )}
              <>
                {activeEpisode === undefined || episodeResourceView === 'all'
                  ? (
                    <div className="iv-episode-refs" data-series-resources="true">
                      <div className="iv-hint">
                        <span className="iv-micro">{t('episodeResourcesAll')}</span>
                        <span className="iv-meta">{t('episodeResourcesAllHint')}</span>
                      </div>
                      {seriesResourceRows.length === 0
                        ? (
                          <div className="iv-empty" data-series-resources-empty="true">
                            <span className="iv-empty-tile"><Icon name="layers" size={17} /></span>
                            <strong>{resourceNeedle === '' ? t('noResources') : t('resourceFilterEmpty')}</strong>
                            {resourceNeedle === ''
                              ? null
                              : (
                                <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm"
                                  data-resource-filter-clear="true" onClick={() => setResourceFilter('')}>
                                  {t('resourceClear')}
                                </button>
                              )}
                          </div>
                        )
                        : (
                          <ul className="iv-list">
                            {seriesResourceRows.map(row => {
                              const path = row.path
                              const kind = path === undefined ? row.mediaKind : kindForPath(path, row.mediaKind)
                              const inEpisode = row.source === 'resource'
                                ? episodeResourceRows.some(episodeRow => episodeRow.ref.resourceId === row.id)
                                : episodeAssetRows.some(episodeRow => episodeRow.ref.assetId === row.id)
                              return (
                                <li
                                  key={row.key}
                                  className="iv-row"
                                  data-series-resource-row={row.id}
                                  draggable={path !== undefined}
                                  onDragStart={event => {
                                    if (path !== undefined) onAssetDragStart(event, { path, kind })
                                  }}
                                >
                                  {path === undefined
                                    ? <span className="iv-tile"><Icon name={RESOURCE_ICONS[row.iconKind]} size={13} /></span>
                                    : (
                                      <button
                                        type="button"
                                        className="iv-ref-thumb-button"
                                        data-series-preview-resource={row.id}
                                        aria-label={`${t('refPreview')} · ${row.name}`}
                                        title={row.name}
                                        onClick={() => { openMediaPreview(path, kind) }}
                                      >
                                        {kind === 'video'
                                          ? <video className="iv-ref-picker-thumb" src={`/outputs/${encodeURIComponent(baseName(path))}#t=0.1`} muted preload="metadata" playsInline aria-hidden />
                                          : <img className="iv-ref-picker-thumb" src={`/outputs/${encodeURIComponent(baseName(path))}`} alt="" />}
                                      </button>
                                    )}
                                  <button
                                    type="button"
                                    className="iv-row-main iv-ellipsis iv-ref-name"
                                    data-series-preview-resource={row.id}
                                    disabled={path === undefined}
                                    title={row.name}
                                    onClick={() => { if (path !== undefined) openMediaPreview(path, kind) }}
                                  >{row.name}</button>
                                  <span className="iv-chip">{t(kindKey(row.iconKind))}</span>
                                  <select
                                    className="iv-select"
                                    aria-label={t('episodeRefCategory')}
                                    data-series-resource-category={row.id}
                                    value={row.category}
                                    disabled={busy}
                                    onChange={event => {
                                      setSeriesResourceCategory(row.source, row.id, event.target.value as EpisodeRefCategory)
                                    }}
                                  >
                                    {EPISODE_REF_CATEGORIES.map(category => (
                                      <option key={category} value={category}>{t(episodeCategoryKey(category))}</option>
                                    ))}
                                  </select>
                                  <span className="iv-row-actions">
                                    {inEpisode || activeEpisode === undefined
                                      ? null
                                      : (
                                        <button
                                          type="button"
                                          className="iv-btn iv-btn--icon iv-btn--ghost iv-btn--sm"
                                          data-episode-add-resource={row.source === 'resource' ? row.id : undefined}
                                          data-episode-add-asset={row.source === 'asset' ? row.id : undefined}
                                          aria-label={`${t('episodeAddResource')} · ${row.name}`}
                                          title={t('episodeAddResource')}
                                          disabled={busy}
                                          onClick={() => {
                                            if (row.source === 'resource') addEpisodeResource(row.id)
                                            else addEpisodeAsset(row.id)
                                          }}
                                        >
                                          <Icon name="plus" size={11} />
                                        </button>
                                      )}
                                  </span>
                                </li>
                              )
                            })}
                          </ul>
                        )}
                    </div>
                    )
                  : (
                    <div className="iv-episode-refs" data-episode-refs="true">
                      <div className="iv-hint">
                        <span className="iv-micro">{t('episodeResourcesSelected')}</span>
                        <span className="iv-meta">{t('episodeRefsHint')}</span>
                      </div>
                      {filteredEpisodeResourceRows.length === 0 && filteredEpisodeAssetRows.length === 0
                        ? (
                          <div className="iv-empty" data-episode-refs-empty="true">
                            <span className="iv-empty-tile"><Icon name="layers" size={17} /></span>
                            <strong>{resourceNeedle === '' ? t('episodeRefsEmpty') : t('resourceFilterEmpty')}</strong>
                            {resourceNeedle === ''
                              ? (
                                <button
                                  type="button"
                                  className="iv-btn iv-btn--ghost iv-btn--sm"
                                  onClick={() => { setEpisodeResourceView('all') }}
                                >
                                  {t('episodeRefsBrowse')}
                                </button>
                              )
                              : null}
                          </div>
                        )
                        : (
                          <ul className="iv-list">
                            {filteredEpisodeResourceRows.map(({ ref, resource }) => {
                              const path = resource?.assetPath ?? resource?.assetPaths?.[0]
                              const kind = path === undefined ? 'image'
                                : kindForPath(path, 'image')
                              const label = resource === undefined
                                ? `${t('episodeRefMissing')} · ${ref.resourceId}`
                                : resource.name
                              return (
                                <li
                                  key={`res-${ref.resourceId}`}
                                  className="iv-row"
                                  data-episode-resource-ref={ref.resourceId}
                                  data-missing={resource === undefined ? 'true' : undefined}
                                >
                                  {path === undefined
                                    ? (
                                      <span className="iv-tile">
                                        <Icon name={resource === undefined ? 'alert' : RESOURCE_ICONS[resource.kind]} size={13} />
                                      </span>
                                    )
                                    : (
                                      <button
                                        type="button"
                                        className="iv-ref-thumb-button"
                                        data-episode-preview-resource={ref.resourceId}
                                        aria-label={`${t('refPreview')} · ${label}`}
                                        title={label}
                                        onClick={() => { openMediaPreview(path, kind) }}
                                      >
                                        {kind === 'video'
                                          ? <video className="iv-ref-picker-thumb" src={`/outputs/${encodeURIComponent(baseName(path))}#t=0.1`} muted preload="metadata" playsInline aria-hidden />
                                          : <img className="iv-ref-picker-thumb" src={`/outputs/${encodeURIComponent(baseName(path))}`} alt="" />}
                                      </button>
                                    )}
                                  <button
                                    type="button"
                                    className="iv-row-main iv-ellipsis iv-ref-name"
                                    data-episode-preview-resource={ref.resourceId}
                                    disabled={path === undefined}
                                    title={path === undefined ? `${label} · ${t('episodeResourceNoPreview')}` : label}
                                    onClick={() => { if (path !== undefined) openMediaPreview(path, kind) }}
                                  >{label}</button>
                                  <select
                                    className="iv-select"
                                    aria-label={t('episodeRefCategory')}
                                    value={ref.category}
                                    disabled={resource === undefined}
                                    onChange={event => {
                                      setEpisodeRefCategory('resource', ref.resourceId, event.target.value as EpisodeRefCategory)
                                    }}
                                  >
                                    {EPISODE_REF_CATEGORIES.map(category => (
                                      <option key={category} value={category}>{t(episodeCategoryKey(category))}</option>
                                    ))}
                                  </select>
                                  <span className="iv-row-actions">
                                    <button
                                      type="button"
                                      className="iv-btn iv-btn--icon iv-btn--ghost iv-btn--sm"
                                      data-episode-remove-resource={ref.resourceId}
                                      aria-label={t('remove')}
                                      disabled={busy}
                                      onClick={() => { removeEpisodeResource(ref.resourceId) }}
                                    >
                                      <Icon name="x" size={11} />
                                    </button>
                                  </span>
                                </li>
                              )
                            })}
                            {filteredEpisodeAssetRows.map(({ ref, asset }) => {
                              const label = asset === undefined
                                ? `${t('episodeRefMissing')} · ${ref.assetId}`
                                : baseName(asset.path)
                              return (
                                <li
                                  key={`ast-${ref.assetId}`}
                                  className="iv-row"
                                  data-episode-asset-ref={ref.assetId}
                                  data-missing={asset === undefined ? 'true' : undefined}
                                >
                                  {asset === undefined
                                    ? <span className="iv-tile"><Icon name="alert" size={13} /></span>
                                    : (
                                      <button
                                        type="button"
                                        className="iv-ref-thumb-button"
                                        data-episode-preview-asset={ref.assetId}
                                        aria-label={`${t('refPreview')} · ${label}`}
                                        title={label}
                                        onClick={() => { openMediaPreview(asset.path, asset.kind) }}
                                      >
                                        {kindForPath(asset.path, asset.kind) === 'video'
                                          ? <video className="iv-ref-picker-thumb" src={`/outputs/${encodeURIComponent(baseName(asset.path))}#t=0.1`} muted preload="metadata" playsInline aria-hidden />
                                          : <img className="iv-ref-picker-thumb" src={`/outputs/${encodeURIComponent(baseName(asset.path))}`} alt="" />}
                                      </button>
                                    )}
                                  <button
                                    type="button"
                                    className="iv-row-main iv-ellipsis iv-ref-name"
                                    data-episode-preview-asset={ref.assetId}
                                    disabled={asset === undefined}
                                    title={label}
                                    onClick={() => { if (asset !== undefined) openMediaPreview(asset.path, asset.kind) }}
                                  >{label}</button>
                                  <select
                                    className="iv-select"
                                    aria-label={t('episodeRefCategory')}
                                    value={ref.category}
                                    disabled={asset === undefined}
                                    onChange={event => {
                                      setEpisodeRefCategory('asset', ref.assetId, event.target.value as EpisodeRefCategory)
                                    }}
                                  >
                                    {EPISODE_REF_CATEGORIES.map(category => (
                                      <option key={category} value={category}>{t(episodeCategoryKey(category))}</option>
                                    ))}
                                  </select>
                                  <span className="iv-row-actions">
                                    <button
                                      type="button"
                                      className="iv-btn iv-btn--icon iv-btn--ghost iv-btn--sm"
                                      data-episode-remove-asset={ref.assetId}
                                      aria-label={t('remove')}
                                      disabled={busy}
                                      onClick={() => { removeEpisodeAsset(ref.assetId) }}
                                    >
                                      <Icon name="x" size={11} />
                                    </button>
                                  </span>
                                </li>
                              )
                            })}
                          </ul>
                        )}
                    </div>
                  )}
              </>
              </PaneBoundary>
            </section>

            <section
              className={`iv-pane iv-pane--quiet${dockFolded.tasks ? ' iv-pane--folded' : ''}`}
              data-workbench-pane="paneTasks"
              data-dock-order="8"
              data-workbench-planned="false"
            >
              <PaneBoundary label={t('paneTasks')} t={t}>
              <div className="iv-pane-head" data-pane-fold-head="true" onClick={onDockHeadClick('tasks')}>
                <h3 className="iv-pane-title">
                  <button
                    type="button"
                    className="iv-pane-toggle"
                    data-pane-toggle="tasks"
                    aria-label={`${t('backgroundJobsSection')} · ${t('dockTitle')}`}
                    aria-expanded={!dockFolded.tasks}
                    onClick={() => { toggleDockFold('tasks') }}
                  >
                    <span className="iv-pane-tile"><Icon name="clock" size={13} /></span>
                    {t('backgroundJobsSection')}
                  </button>
                </h3>
                <div className="iv-pane-actions">
                  <button
                    type="button"
                    className="iv-btn iv-btn--icon iv-btn--sm iv-btn--ghost iv-pane-fold"
                    data-dock-fold="tasks"
                    aria-expanded={!dockFolded.tasks}
                    aria-label={dockFolded.tasks ? t('moduleExpand') : t('moduleCollapse')}
                    title={dockFolded.tasks ? t('moduleExpand') : t('moduleCollapse')}
                    onClick={() => { toggleDockFold('tasks') }}
                  >
                    <Icon name="chevron" size={12} />
                  </button>
                </div>
              </div>
              <>
                {/* 通用后台任务：文本 / 媒体 / 文件云同步。任务中心只读宿主账本，
                    切页回来与刷新后状态都还在。 */}
                {backgroundJobs.length > 0
                  ? (
                    <div className="iv-bg-jobs" data-background-jobs="true">
                      <ul className="iv-list" data-background-job-list="true">
                        {visibleBackgroundJobs.map(job => (
                          <li
                            key={job.id}
                            className="iv-row"
                            data-background-job={job.id}
                            data-background-job-status={job.status}
                          >
                            <span className={taskDotClass(job.status as TaskStatus)} aria-hidden="true" />
                            <span className="iv-ellipsis" title={job.error ?? job.summary ?? job.endpoint}>
                              {t(statusKey(job.status as TaskStatus))}{' · '}{job.summary ?? job.endpoint}
                            </span>
                            <span className="iv-meta">{clockTime(job.createdAt)}</span>
                            {job.status === 'queued' || job.status === 'running'
                              ? (
                                <button
                                  type="button"
                                  className="iv-btn iv-btn--sm"
                                  data-background-job-cancel={job.id}
                                  onClick={() => {
                                    void run(async () => {
                                      await apiRef.current.cancelBackgroundJob(job.id)
                                      await loadBackgroundJobs()
                                    })
                                  }}
                                >
                                  {t('cancelTask')}
                                </button>
                              )
                              : job.status === 'failed' || job.status === 'cancelled'
                                ? (
                                  /* R2：失败/被取消的后台任务可一键重试（宿主 background/retry，
                                      用原载荷重开一条新任务；载荷没保留时宿主回 undefined，如实提示）。 */
                                  <button
                                    type="button"
                                    className="iv-btn iv-btn--sm"
                                    data-background-job-retry={job.id}
                                    onClick={() => {
                                      void run(async () => {
                                        const next = await apiRef.current.retryBackgroundJob(job.id)
                                        await loadBackgroundJobs()
                                        if (next === undefined) {
                                          setNotice({ text: t('retryTaskUnavailable'), tone: 'error' })
                                        }
                                      })
                                    }}
                                  >
                                    {t('retryTask')}
                                  </button>
                                )
                                : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )
                  : null}
                {tasks.length === 0 && backgroundJobs.length === 0
                  ? (
                    <div className="iv-empty">
                      <span className="iv-empty-tile"><Icon name="clock" size={17} /></span>
                      <strong>{t('noTasks')}</strong>
                    </div>
                  )
                  : (
                  <VirtualList className="iv-list" items={tasks} renderRow={(task, _index) => (
                    <TaskCard
                      key={task.id}
                      api={apiRef.current}
                      task={task}
                      projectId={activeProject?.id}
                      statusLabel={t(statusKey(task.status))}
                      dotClass={taskDotClass(task.status)}
                      metaText={`${task.model ?? '—'} · ${formatBytes(task.bytes ?? 0)} · ${clockTime(task.createdAt)}`}
                      onPreview={(path, kind) => {
                        // 一律按路径预览：该产物可能登记在**别的项目**里，
                        // 那样 assets（按当前项目过滤）里根本没有它。
                        setPreviewPath({ path, kind: kindForPath(path, kind) })
                        setSelectedId(assets.find(asset => asset.path === path)?.id)
                      }}
                      onUseAsReference={(path, kind) => {
                        // `F2`：图片进按序参考图列表；视频进参考视频槽。
                        if (kind === 'image') addReferenceImage(path)
                        else setGenerateRefVideo(path)
                      }}
                      onAddToTimeline={activeProject === undefined ? undefined : appendToTimeline}
                      onTasksChanged={loadTasks}
                      onAssetsChanged={refreshAssetsAfterGenerate}
                      onNotice={(text, tone) => { setNotice({ text, tone }) }}
                      run={action => { void run(action) }}
                      t={t}
                    />
                  )} />
                )}
              </>
              </PaneBoundary>
            </section>

            {/* 诊断 pane：运维用途（输出占用/渲染队列/近期错误），对创作没有价值 → 默认不展示 */}
            {showMaintenancePanes
              ? (
              <section className="iv-pane iv-pane--quiet" data-workbench-pane="paneDiagnostics" data-dock-order="10" data-workbench-planned="false">
              <PaneBoundary label={t('paneDiagnostics')} t={t}>
              <div className="iv-pane-head">
                <span className="iv-pane-tile"><Icon name="sliders" size={13} /></span>
                <h3 className="iv-pane-title">{t('paneDiagnostics')}</h3>
                <div className="iv-pane-actions">
                  <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm"
                    aria-label={t('diagRefresh')} onClick={() => { void loadDiagnostics() }}>
                    <Icon name="refresh" size={11} />{t('diagRefresh')}
                  </button>
                </div>
              </div>
              <div className="iv-diag" data-diagnostics-panel="true">
                {diagnostics === undefined
                  ? <p className="iv-meta">…</p>
                  : (
                    <>
                      <div className="iv-diag-row">
                        <span className="iv-diag-k">{t('diagOutputs')}</span>
                        <span className="iv-diag-v">
                          {t('diagOutputFiles').replace('{n}', String(diagnostics.outputs.files))} · {formatBytes(diagnostics.outputs.bytes)}
                          · {t('diagOutputReferenced').replace('{n}', String(diagnostics.outputs.referenced))}
                          {diagnostics.outputs.oldestAt === undefined ? '' : ` · ${clockTime(diagnostics.outputs.oldestAt)} ~ ${clockTime(diagnostics.outputs.newestAt ?? '')}`}
                        </span>
                      </div>
                      <div className="iv-diag-row">
                        <span className="iv-diag-k">{t('diagRenders')}</span>
                        <span className="iv-diag-v">
                          {t('diagRendersState')
                            .replace('{running}', String(diagnostics.renders.running))
                            .replace('{queued}', String(diagnostics.renders.queued))}
                          {diagnostics.renders.stats === undefined
                            ? ''
                            : ` · ${t('diagRenderFinished')} ${diagnostics.renders.stats.finished} · ${t('diagRenderFailed')} ${diagnostics.renders.stats.failed}${diagnostics.renders.stats.durationMs === undefined ? '' : ` · ${t('diagRenderP50')} ${diagnostics.renders.stats.durationMs.p50}ms / ${t('diagRenderP90')} ${diagnostics.renders.stats.durationMs.p90}ms`}`}
                        </span>
                      </div>
                      <div className="iv-diag-row">
                        <span className="iv-diag-k">{t('diagErrors')}</span>
                        <span className="iv-diag-v">
                          {diagnostics.errors.errorCount === 0
                            ? t('diagErrorsNone')
                            : `${diagnostics.errors.errorCount}${diagnostics.errors.errors.length === 0 ? '' : ` · ${diagnostics.errors.errors[0]?.message ?? ''}`}`}
                        </span>
                      </div>
                    </>
                  )}
                  <div className="iv-diag-integrity" data-integrity-panel="true">
                    <div className="iv-diag-row">
                      <span className="iv-diag-k">{t('integrityCheck')}</span>
                      <span className="iv-diag-v">
                        <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm"
                          data-integrity-run="true" disabled={integrityBusy}
                          title={t('integrityHint')}
                          onClick={() => { void runIntegrity() }}>
                          <Icon name="check" size={11} />
                          {integrityBusy ? t('integrityRunning') : t('integrityRun')}
                        </button>
                      </span>
                    </div>
                    {integrity === undefined
                      ? null
                      : integrity.healthy
                        ? <p className="iv-hint" data-integrity-healthy="true">{t('integrityHealthy')}</p>
                        : (
                          <>
                            <p className="iv-hint" data-integrity-summary="true">
                              {t('integritySummary')
                                .replace('{total}', String(integrity.counts.total))
                                .replace('{dangling}', String(integrity.counts.dangling))
                                .replace('{orphans}', String(integrity.counts.orphans))}
                            </p>
                            <ul className="iv-preflight-list" data-integrity-issues="true">
                              {integrity.issues.map((issue, index) => (
                                <li key={`${issue.kind}-${issue.id}-${index}`} data-integrity-issue={issue.kind}>
                                  {issue.detail}
                                </li>
                              ))}
                            </ul>
                          </>
                        )}
                  </div>
              </div>
              </PaneBoundary>
              </section>
              )
              : null}
          </div>
        </aside>
      </div>


      {/*
        常驻播报区：可见的提示条只负责"看得到"，读屏由这里统一播报（同一句话只播一次）。
        必须**常驻**——`role="status"` 只有作用在已存在于 DOM 的元素上才可靠；
        提示条是条件渲染的，节点随内容插入时很多读屏组合根本不播报。

        为什么内联而不抽成组件：抽成独立函数组件后，在 jsdom 里渲染工作台会让测试进程
        直接被内存杀掉（内联等价实现正常，原因未定位）。只此一处使用，内联即可；
        真要在别处复用再抽，届时先跑通测试。
      */}
      <div
        data-live-region="true"
        role="status"
        aria-live={notice?.tone === 'error' ? 'assertive' : 'polite'}
        aria-atomic="true"
        style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden' }}
      >
        {notice?.text ?? ''}
      </div>

      {/* ============ P2 同名剧集合并去重弹层 ============ */}
      {dupeOpen
        ? (
          <div
            className="iv-details-mask"
            data-dupe-merge-mask="true"
            onClick={event => { if (event.target === event.currentTarget) setDupeOpen(false) }}
          >
            <div className="iv-details" role="dialog" aria-modal="true" aria-label={t('dupeSeriesMerge')} data-dupe-merge="true">
              <div className="iv-details-head">
                <span className="iv-details-title"><Icon name="layers" size={14} />{t('dupeSeriesMerge')}</span>
                <button
                  type="button"
                  className="iv-btn iv-btn--sm"
                  data-dupe-merge-close="true"
                  onClick={() => setDupeOpen(false)}
                >
                  {t('helpClose')}
                </button>
              </div>
              <div className="iv-details-body">
                {dupeGroups.map(group => {
                  const keepId = dupeKeep[group.name] ?? group.projects[0]!.id
                  return (
                    <div className="iv-dupe-group" key={group.name} data-dupe-group={group.name}>
                      <div className="iv-dupe-group-name">{t('dupeSeriesMergeTitle').replace('{name}', group.name)}</div>
                      <p className="iv-meta">{t('dupeSeriesMergeBody').replace('{n}', String(group.projects.length - 1))}</p>
                      {group.projects.map(project => {
                        const impact = projectRemovalImpact(project.id, episodes, assets)
                        const isKeep = keepId === project.id
                        return (
                          <div className="iv-dupe-group-row" key={project.id} data-dupe-series={project.id}>
                            <span className="iv-mono" title={project.id}>
                              {project.name} · {project.id}
                            </span>
                            <span className="iv-meta">
                              {t('removeImpactUnits')
                                .replace('{episodes}', String(impact.episodes))
                                .replace('{shots}', String(impact.shots))}
                            </span>
                            <button
                              type="button"
                              className={`iv-btn iv-btn--sm${isKeep ? ' iv-btn--acc' : ' iv-btn--ghost'}`}
                              data-dupe-keep={project.id}
                              aria-pressed={isKeep}
                              onClick={() => setDupeKeep(current => ({ ...current, [group.name]: project.id }))}
                            >
                              {isKeep ? `✓ ${t('dupeSeriesKeep')}` : t('dupeSeriesKeep')}
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
              <div className="iv-details-foot">
                <button
                  type="button"
                  className="iv-btn iv-btn--danger iv-btn--sm"
                  data-dupe-merge-confirm="true"
                  disabled={busy}
                  onClick={mergeDuplicateSeries}
                >
                  {t('dupeSeriesMerge')}
                </button>
              </div>
            </div>
          </div>
        )
        : null}

      {/* ============ 首次使用引导（独立安装后的三步检查表）============ */}
      {guideOpen && !guideDismissed
        ? (
          <GuideOverlay
            t={guideT}
            ffmpeg={guideFfmpeg}
            outputsDir={guideOutputsDir}
            models={guideModels}
            onOpenConnect={() => { setGuideOpen(false); setConnectOpen(true) }}
            onDone={(choice) => {
              // 引导页只承诺「进入工作台」；顺手把用户选的默认值写进运行时覆盖，
              // 写失败不拦路（下一次打开默认值编辑器还能改）。没选的项不提交，
              // 免得空串被宿主当成非法值整包拒掉。
              const patch: Record<string, string> = {}
              if (choice.imageModel !== '') patch.imageProvider = choice.imageModel
              if (choice.videoModel !== '') patch.videoProvider = choice.videoModel
              if (choice.imageSize !== '') patch.imageSize = choice.imageSize
              const saved = Object.keys(patch).length === 0
                ? Promise.resolve()
                : api.saveDefaults(patch).catch(() => undefined)
              // 引导页也会改默认值：保存后刷新 health/catalog，参数条与下拉立刻跟着变。
              void saved.finally(async () => {
                notifyModelCatalogRefreshed()
                try {
                  const facts = await api.health()
                  setHealth(healthStateFromFacts(facts))
                } catch {
                  // 引导页不拦路：刷新失败时用户仍可进入工作台，稍后重载即可
                }
                closeGuide()
              })
            }}
            onDismiss={closeGuide}
          />
        )
        : null}

      {/* ============ 模型详情弹窗（B-6 能力卡：选型参考，不参与生成逻辑）============ */}
      {/* 内容高度不可控（卡片数量跟着服务商目录走），所以是「弹窗 + 内部滚动」：
          标题栏固定，正文自己滚，不再依赖外层壳的滚动（外层本来是 overflow:hidden）。 */}
      {modelDetailsOpen
        ? (
          <div
            className="iv-details-mask"
            data-model-details-mask="true"
            onClick={event => { if (event.target === event.currentTarget) setModelDetailsOpen(false) }}
          >
            <div
              className="iv-details"
              id="iv-model-details"
              ref={modelDetailsRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-label={t('modelDetails')}
              data-model-details="true"
            >
              <div className="iv-details-head">
                <span className="iv-details-title"><Icon name="sliders" size={14} />{t('modelDetails')}</span>
                <button
                  type="button"
                  className="iv-btn iv-btn--sm"
                  data-model-details-close="true"
                  onClick={() => { setModelDetailsOpen(false) }}
                >
                  {t('helpClose')}
                </button>
              </div>
              <div className="iv-details-body" data-model-details-body="true">
                <ModelCardsPanel api={apiRef.current} t={t} />
              </div>
            </div>
          </div>
        )
        : null}

      {/* ============ 输出目录说明（点顶栏 chip 打开）============
          输出目录是宿主启动配置（插件 outputsDir，默认 ./outputs），运行时没有改它的接口；
          这里显示当前值并说明去哪改，绝不伪装成一个能即时生效的设置框。 */}
      {outputDirOpen
        ? (
          <div className="iv-help-mask" data-output-dir-dialog="true" onClick={event => { if (event.target === event.currentTarget) closeOutputDir() }}>
            <div className="iv-help" ref={outputDirPanelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t('outputDirDialogTitle')}>
              <h4>{t('outputDirDialogTitle')}</h4>
              <p className="iv-help-body">
                {guideOutputsDir.trim() === ''
                  ? t('outputDirUnsetWarn')
                  : `${t('outputDirChipSet')}：${guideOutputsDir}`}
              </p>
              <p className="iv-help-body">{t('outputDirDialogHint')}</p>
              <div className="iv-help-actions" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="iv-btn iv-btn--sm" data-output-dir-dialog-close="true" onClick={closeOutputDir}>
                  {t('helpClose')}
                </button>
              </div>
            </div>
          </div>
        )
        : null}

      {/* ============ 连接弹层（账号登录 / 自带 Key，auth/* 端点）============ */}
      {connectOpen ? <ConnectDialog api={api} t={authT} onClose={() => { setConnectOpen(false); void loadAuthLabel() }} /> : null}

      {/* ============ B-17 帮助浮层（模式说明 + 联系方式 + 版本）============ */}
      {helpOpen
        ? (
          <div className="iv-help-mask" data-workbench-help="true" onClick={event => { if (event.target === event.currentTarget) setHelpOpen(false) }}>
            <div className="iv-help" ref={helpPanelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t('helpTitle')}>
              <h4>{t('helpTitle')}</h4>
              <h4>{t('helpModes')}</h4>
              <ul className="iv-help-list">
                <li><span>{t('helpModeQuick')}</span></li>
                <li><span>{t('helpModeScript')}</span></li>
                <li><span>{t('helpModeWorkflow')}</span></li>
                <li><span>{t('helpModeTimeline')}</span></li>
              </ul>
              <h4>{t('helpDemoTitle')}</h4>
              <div className="iv-help-actions" data-workbench-help-demo="true">
                <button
                  type="button"
                  className="iv-btn iv-btn--sm"
                  data-workbench-help-demo-reload="true"
                  disabled={demoBusy}
                  onClick={reloadDemo}
                >
                  {t('demoReload')}
                </button>
                {demoPresent
                  ? (
                    <button
                      type="button"
                      className="iv-btn iv-btn--sm"
                      data-workbench-help-demo-clear="true"
                      disabled={demoBusy || busy}
                      onClick={clearDemo}
                    >
                      {t('demoClear')}
                    </button>
                  )
                  : null}
                {demoBannerHidden
                  ? (
                    <button
                      type="button"
                      className="iv-btn iv-btn--sm iv-btn--ghost"
                      data-workbench-help-demo-restore="true"
                      onClick={() => setDemoBannerVisible(true)}
                    >
                      {t('demoBannerRestore')}
                    </button>
                  )
                  : null}
              </div>
              <h4>{t('helpContactTitle')}</h4>
              <ul className="iv-help-list" data-workbench-help-contact="true">
                <li><span>{t('helpContactOrg')}</span></li>
                <li><span>{t('helpContactWechat')}</span></li>
              </ul>
              <h4>{t('helpVersionTitle')}</h4>
              <div className="iv-help-version">
                <p className="iv-meta" data-workbench-help-version="true">
                  {health.status === 'ok' ? `v${health.version}` : t('helpVersionUnknown')}
                </p>
                <button
                  type="button"
                  className="iv-btn iv-btn--sm"
                  data-workbench-help-check-update="true"
                  disabled={updateBusy || health.status !== 'ok'}
                  onClick={() => { void checkUpdate(true) }}
                >
                  {updateBusy ? t('helpUpdateChecking') : t('helpUpdateCheck')}
                </button>
              </div>
              {/* 检查结果：有新版本时给出「去更新」；更新本身交给 DSH 插件页（有进度与失败回滚）。 */}
              {updateStatus?.newer === true
                ? (
                  <div className="iv-help-update" data-workbench-help-update="available">
                    <p>
                      {t('helpUpdateAvailable')}
                      {' '}
                      <b data-workbench-help-update-version="true">v{updateStatus.latest}</b>
                    </p>
                    <button
                      type="button"
                      className="iv-btn iv-btn--sm iv-btn--acc"
                      data-workbench-help-update-action="true"
                      onClick={openPluginUpdate}
                    >
                      {t('helpUpdateNow')}
                    </button>
                    <p className="iv-meta">{t('helpUpdateHint')}</p>
                    {updateManualHint
                      ? <p className="iv-meta iv-meta--warn" data-workbench-help-update-manual="true">{t('helpUpdateManual')}</p>
                      : null}
                  </div>
                )
                : updateFailed || updateStatus?.problem !== undefined
                  ? (
                    <p className="iv-meta iv-meta--warn" data-workbench-help-update="failed" title={updateStatus?.detail}>
                      {t('helpUpdateFailed')}
                    </p>
                  )
                  : updateStatus === null
                    ? null
                    : <p className="iv-meta" data-workbench-help-update="latest">{t('helpUpdateLatest')}</p>
              }
              <div className="iv-help-actions">
                <button
                  type="button"
                  className="iv-btn iv-btn--sm"
                  data-workbench-help-close="true"
                  onClick={() => { setHelpOpen(false) }}
                >
                  {t('helpClose')}
                </button>
              </div>
            </div>
          </div>
        )
        : null}
    </div>
  )
}
