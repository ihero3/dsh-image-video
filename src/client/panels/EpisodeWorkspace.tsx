/**
 * 本集工作区：剧本 → 分段 → 分镜（集重构 M2）。
 *
 * 数据全部经注入的 `api` 落库；本组件只做「编辑 → 保存」的编排，不复制宿主的校验：
 * 时长越界、空提示词等非法输入由宿主拒绝并原样展示，界面不静默修正。
 * 引用只存 `{kind,id}`，顺序号即正文 `[@n]`。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { ReactNode } from 'react'
import { Icon } from '../icons.tsx'
import { useDialogFocus } from '../use-dialog-focus.ts'
import { SkillTokenSelect, skillStackPayload, stripSkillTokens } from '../skill-tokens.tsx'
import { ShotRefSuggestions } from './ShotRefSuggestions.tsx'
import { suggestResourceLinks } from '../../workbench/auto-link.ts'
import { bytesToBase64 } from '../script-import-shared.ts'
import type { WorkbenchApi } from '../api.ts'
import type { TextModelOption } from '../api.ts'
import type { WorkflowRecord } from '../../workbench/workflow.ts'
import { shotTakeKindLabel, type WorkbenchLocaleKey } from '../locales.ts'
import type { AssetRecord, MediaKind, ResourceKind, ResourceRecord, TaskRecord } from '../../workbench/records.ts'
import { newWorkbenchId } from '../../workbench/records.ts'
import {
  composeFinalPrompt, distributeDurationToShots, episodeDurationSec,
  shotsDurationSec, withGeneratedFinalPrompt, GENERATED_FINAL_PROMPT_LABELS,
  MAX_SEGMENT_DURATION_SEC, MIN_SEGMENT_DURATION_SEC, SEGMENT_DURATION_PRESETS,
} from '../../workbench/episodes.ts'
import { mergeFramePrompts } from '../../workbench/frame-prompt.ts'
import { activeShotTake, selectShotTake } from '../../workbench/shot-takes.ts'
import { generateRefArgs, resolveRefImages } from '../../workbench/shot-refs.ts'
import { composeShotPrompt } from '../../workbench/shot-prompt.ts'
import { ANGLE_PRESETS, BLOCKING_PRESETS, blockingLine, LENS_LANGUAGE_PRESETS, togglePhrase } from '../../workbench/shot-phrases.ts'
import { checkMultiRole } from '../../workbench/role-consistency.ts'
import { taskById } from '../../workbench/generation-queue.ts'
import type { GenerationTask } from '../../workbench/generation-queue.ts'
import { useGenerationQueue, type GenerationQueueItem } from '../use-generation-queue.ts'
import { waitForMediaTask } from '../media-task-wait.ts'
import { ModelPicker } from './ModelPicker.tsx'
import { planStoryboard } from '../../workbench/storyboard.ts'
import { fillShotDefaults, fillStoryboardFrames, resizeShotFrames } from '../../workbench/shot-defaults.ts'
import { DEFAULT_PLAN_SHOT_SEC, splitScriptIntoSegments } from '../../workbench/episode-plan.ts'
import { MAX_SPLIT_SEGMENTS } from '../../workbench/script-split.ts'
import type {
  EpisodeCardField, EpisodePlanCard, EpisodeRecord, SceneIntExt, SceneTimeOfDay,
  SegmentPatch, SegmentRecord, SegmentRef, ShotRecord, StoryboardRecord,
} from '../../workbench/episodes.ts'
import { beatTagSummary, type RhythmReport } from '../../workbench/rhythm-check.ts'
import type { SkillRecord } from '../../workbench/skills.ts'
import type { WorkbenchOptions } from '../../workbench-contract.ts'

export interface EpisodeWorkspaceProps {
  readonly api: WorkbenchApi
  readonly t: (key: WorkbenchLocaleKey) => string
  readonly projectId: string
  readonly episode: EpisodeRecord
  /** 剧集资源库（引用选择器的来源）。 */
  readonly resources: readonly ResourceRecord[]
  /** 全局素材库（引用选择器的来源）。 */
  readonly assets: readonly AssetRecord[]
  /** 宿主任务账本（刷新页面后据此把仍在跑的生成任务重新挂回镜头队列）。 */
  readonly tasks?: readonly TaskRecord[]
  /** 顶部集选择器：节点由父级渲染，切换逻辑仍留在父级。 */
  readonly episodePicker?: ReactNode
  readonly options: WorkbenchOptions | undefined
  /** 宿主解析的默认视频模型（段级模型为空时，用它取分辨率选项）。 */
  readonly defaultVideoModel?: string
  /** 导演库里启用中的技能（分段的 Skill 选择器）。 */
  readonly skills: readonly SkillRecord[]
  /** 文本模型目录：只有真实文本模型（`provider::model` 作为值）。 */
  readonly textModels: readonly TextModelOption[]
  /** 分段模型选择：`provider::model`；空值表示没选。 */
  readonly textModelKey: string
  /** 没有可用文本模型时请求弹出登录框；返回 true 表示模型可用可继续。 */
  readonly onNeedAuth?: () => boolean
  /** 当前选中的文本模型（规则模式为 undefined）。 */
  readonly textModel: { readonly provider: string; readonly model: string } | undefined
  /**
   * 剧本页「下一步」的步骤号（1 写剧本 / 2 分段 / 3 分镜 / 0 全部完成）。
   * 只影响主按钮权重：轮到的步骤是主按钮，其余降为柔色。缺省保持原有主按钮。
   */
  readonly activeStep?: 0 | 1 | 2 | 3
  /** 新分段继承的默认值（仅保留导演 Skill；图像 / 视频模型由段级自己选）。 */
  readonly defaults: {
    readonly skillId?: string
  }
  readonly onTextModelChange: (key: string) => void
  readonly onSkillChange: (id: string) => void
  /** 集记录在宿主侧变化后刷新（剧本、分段、分镜都走这里）。 */
  readonly onEpisodeChanged: () => Promise<void>
  /** 导入本集成功后切到新导入的集（父级负责刷新列表并选中）。 */
  readonly onEpisodeImported?: (episode: EpisodeRecord) => Promise<void> | void
  /** 生成了新素材 / 新任务后刷新素材库与任务列表。 */
  readonly onMediaGenerated: () => Promise<void>
  /**
   * 同步工作流成功后把新图推给画布（父级持有画布状态）：
   * 让「同步到工作流」当场生效，不必切到画布模式再等取图 effect 重读。
   */
  readonly onWorkflowSynced?: (workflow: WorkflowRecord) => void
  /**
   * `P1-5`：整集入轨。父级负责把当前集的镜头产物铺到时间轴；
   * 这里只提供入口，镜头是否已有产物由父级如实提示。
   */
  readonly onAddEpisodeToTimeline?: () => void
  /** 引用列表点选 → 右侧预览面板展示对应素材。 */
  readonly onPreviewAsset: (path: string, kind: MediaKind) => void
  readonly onNotice: (text: string, tone: 'info' | 'error') => void
}

/** 保存状态 → chip 样式。 */
function saveChipClass(state: 'saved' | 'dirty' | 'saving' | 'failed'): string {
  switch (state) {
    case 'saved': return 'iv-chip iv-chip--ok'
    case 'saving': return 'iv-chip iv-chip--run'
    case 'dirty': return 'iv-chip iv-chip--warn'
    case 'failed': return 'iv-chip iv-chip--err'
  }
}

/** 分段之间用空行分隔：总输入框一段一行，下面每段提示词就是一块。 */
const SEGMENT_TEXT_SEPARATOR = '\n\n'

/** 文件路径 → 文件名（素材引用没有名字，用文件名标识）。 */
function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

/** `/outputs/<文件名>`：宿主把 outputs 目录按文件名暴露给界面（与预览面板同一口径）。 */
function outputUrl(path: string): string {
  return `/outputs/${encodeURIComponent(fileName(path))}`
}

/** 素材类型展示名：记录里的 kind 是 image/video/audio 枚举，界面不直接露英文。 */
function assetKindLabel(kind: string, t: (key: WorkbenchLocaleKey) => string): string {
  if (kind === 'image') return t('assetKindImage')
  if (kind === 'video') return t('assetKindVideo')
  if (kind === 'audio') return t('assetKindAudio')
  return kind
}

/**
 * 引用选择器里的资源分组（`F13`）：只列会出现在画面提示词里的三类，
 * 配音/运镜/风格资源有自己的面板，混进来只会稀释列表。
 */
const RESOURCE_REF_GROUPS: readonly { readonly kind: ResourceKind; readonly titleKey: WorkbenchLocaleKey }[] = [
  { kind: 'role', titleKey: 'segmentRefRoles' },
  { kind: 'scene', titleKey: 'segmentRefScenes' },
  { kind: 'prop', titleKey: 'segmentRefProps' },
  { kind: 'costume', titleKey: 'segmentRefCostumes' },
]

/** 分镜表结构化字段；卡片与表格视图共用同一组键（站位/轨迹/说话人）。 */
const SHOT_META_FIELDS: readonly {
  readonly key: 'shotSize' | 'angle' | 'lighting' | 'speaker' | 'dialogue' | 'sound' | 'camera' | 'blocking' | 'trajectory'
  readonly labelKey: WorkbenchLocaleKey
}[] = [
  { key: 'shotSize', labelKey: 'shotFieldShotSize' },
  { key: 'angle', labelKey: 'shotFieldAngle' },
  { key: 'lighting', labelKey: 'shotFieldLighting' },
  { key: 'speaker', labelKey: 'shotFieldSpeaker' },
  { key: 'dialogue', labelKey: 'shotFieldDialogue' },
  { key: 'sound', labelKey: 'shotFieldSound' },
  { key: 'camera', labelKey: 'shotFieldCamera' },
  { key: 'blocking', labelKey: 'shotFieldBlocking' },
  { key: 'trajectory', labelKey: 'shotFieldTrajectory' },
]

/** 分集表的文本字段（顺序与宿主 `EPISODE_CARD_FIELDS` 一致）。 */
const EPISODE_CARD_UI_FIELDS: readonly {
  readonly key: EpisodeCardField
  readonly labelKey: WorkbenchLocaleKey
}[] = [
  { key: 'logline', labelKey: 'episodeCardLogline' },
  { key: 'goal', labelKey: 'episodeCardGoal' },
  { key: 'conflict', labelKey: 'episodeCardConflict' },
  { key: 'payoff', labelKey: 'episodeCardPayoff' },
  { key: 'hook', labelKey: 'episodeCardHook' },
]

/**
 * 导演3：节奏分布条。把本段每个镜头的节奏标记铺成一条可读的带：
 * 一眼看出钩子落在第几镜、结尾有没有收束、哪些镜还没标。纯展示、不阻断、不写数据。
 */
function RhythmStrip({
  shots, t,
}: {
  readonly shots: readonly ShotRecord[]
  readonly t: (key: WorkbenchLocaleKey) => string
}) {
  if (shots.length === 0) return null
  const summary = beatTagSummary(shots)
  const marked = summary.marked
  const hasHook = summary.hasHook
  const hasClose = summary.hasClose
  const tagTone: Record<NonNullable<ShotRecord['beatTag']>, string> = {
    hook: 'hook', suspense: 'suspense', twist: 'twist', close: 'close',
  }
  const tagLabel: Record<NonNullable<ShotRecord['beatTag']>, string> = {
    hook: t('beatTagHook'), suspense: t('beatTagSuspense'),
    twist: t('beatTagTwist'), close: t('beatTagClose'),
  }
  return (
    <div className="iv-rhythm-strip" data-rhythm-strip="true">
      <div className="iv-rhythm-strip-head">
        <span className="iv-micro">{t('rhythmDistribution')}</span>
        <span className="iv-meta">{t('rhythmMarkedCount').replace('{n}', String(marked)).replace('{total}', String(shots.length))}</span>
      </div>
      <div className="iv-rhythm-cells" role="img" aria-label={t('rhythmDistribution')}>
        {shots.map(shot => (
          <span
            key={shot.id}
            className={`iv-rhythm-cell${shot.beatTag === undefined ? '' : ` iv-rhythm-cell--${tagTone[shot.beatTag]}`}`}
            data-rhythm-cell={shot.id}
            title={shot.beatTag === undefined ? t('beatTagNone') : tagLabel[shot.beatTag]}
          >
            {shot.order}
          </span>
        ))}
      </div>
      {hasHook ? null : <span className="iv-rhythm-warn">{t('rhythmNoHook')}</span>}
      {hasClose ? null : <span className="iv-rhythm-warn">{t('rhythmNoClose')}</span>}
    </div>
  )
}

/**
 * 资源没有本地文件，只有挂过定妆照/基准图的才有图；`assetPaths` 为准，
 * 兼容旧数据的单个 `assetPath`。
 */
function resourceThumb(resource: ResourceRecord): string | undefined {
  return resource.assetPaths?.[0] ?? resource.assetPath
}

/** 把所有分段提示词拼成总输入框内容。 */
function segmentScriptText(segments: readonly SegmentRecord[]): string {
  return segments.map(segment => segment.promptText).join(SEGMENT_TEXT_SEPARATOR)
}

/** 有分段时总输入框展示所有分段；没有分段时展示原始剧本供「开始分段」使用。 */
export function scriptSourceText(script: string, segments: readonly SegmentRecord[]): string {
  return segments.length === 0 ? script : segmentScriptText(segments)
}

/** 总输入框 → 分段提示词；末尾多余空行不算新段。 */
function splitSegmentText(text: string): string[] {
  const parts = text.split(/\n\s*\n/)
  while (parts.length > 1 && (parts[parts.length - 1] ?? '').trim() === '') parts.pop()
  return parts
}

/**
 * 按资源类型分组的引用顺序：角色 → 场景 → 服装 → 道具 → 其他素材。
 * 与选择器的 RESOURCE_REF_GROUPS 同口径，只是把服装排在道具前（对应画面层级）。
 */
const REF_DISPLAY_GROUPS: readonly { readonly kind: ResourceKind; readonly titleKey: WorkbenchLocaleKey }[] = [
  { kind: 'role', titleKey: 'segmentRefRoles' },
  { kind: 'scene', titleKey: 'segmentRefScenes' },
  { kind: 'costume', titleKey: 'segmentRefCostumes' },
  { kind: 'prop', titleKey: 'segmentRefProps' },
]

/** 一排引用 chips：按资源类型分节（空节不显示），序号与 `[@n]` 用 ref.order 保持与提示词一致。 */
function refChips(
  props: {
    readonly refs: readonly SegmentRef[]
    readonly resources: readonly ResourceRecord[]
    readonly owner: string
    readonly t: (key: WorkbenchLocaleKey) => string
    readonly label: (ref: SegmentRef) => string
    readonly onChange: (next: SegmentRef[]) => void
    readonly onInsert: ((order: number) => void) | undefined
    /** `[@n]` 与名称之间的可缩放缩略图。 */
    readonly thumb?: (ref: SegmentRef) => ReactNode
    /** 点击缩略图 / 名称 → 右侧预览面板；资源引用没有文件路径，不传。 */
    readonly onPreview?: (ref: SegmentRef) => void
  },
) {
  const { refs, resources, owner, t, label, onChange, onInsert, thumb, onPreview } = props
  if (refs.length === 0) return <span className="iv-meta">{t('segmentRefsEmpty')}</span>

  // 每条引用解析到展示分组；素材引用与未知/失效资源归到「其他素材」
  const kindOf = (ref: SegmentRef): ResourceKind | 'other' => {
    if (ref.kind !== 'resource') return 'other'
    return resources.find(resource => resource.id === ref.id)?.kind ?? 'other'
  }
  const sections: Array<{ title: string; entries: readonly SegmentRef[] }> = []
  for (const group of REF_DISPLAY_GROUPS) {
    const entries = refs.filter(ref => kindOf(ref) === group.kind)
    if (entries.length > 0) sections.push({ title: t(group.titleKey), entries })
  }
  const others = refs.filter(ref => kindOf(ref) === 'other')
  if (others.length > 0) sections.push({ title: t('segmentRefOthers'), entries: others })

  return (
    <ul className="iv-ref-list">
      {sections.map(section => (
        <li className="iv-ref-group" key={section.title} data-ref-group={section.title}>
          <span className="iv-ref-group-title">{section.title}</span>
          <ul className="iv-ref-group-items">
            {section.entries.map(ref => {
              // order 是规范槽位（从 1 起），失效数据兜底为当前数组位置
              const index = refs.indexOf(ref)
              const order = ref.order > 0 ? ref.order : index + 1
              return (
                <li className="iv-ref-chip" key={`${ref.kind}:${ref.id}`} data-ref-chip={ref.id} data-ref-owner={owner} data-ref-order={order}>
                  <span className="iv-ref-order">{order}</span>
                  {onInsert === undefined ? null : (
                    <button
                      type="button"
                      className="iv-ref-open"
                      data-ref-token={order}
                      title={t('refInsertToken').replace('{n}', String(order))}
                      onClick={() => { onInsert(order) }}
                    >
                      [@{order}]
                    </button>
                  )}
                  {thumb?.(ref)}
                  {onPreview === undefined || ref.kind !== 'asset'
                    ? <span className="iv-ellipsis" title={label(ref)}>{label(ref)}</span>
                    : (
                      <button
                        type="button"
                        className="iv-ref-name"
                        data-ref-preview={`${ref.kind}:${ref.id}`}
                        title={`${t('refPreview')} · ${label(ref)}`}
                        onClick={() => { onPreview(ref) }}
                      >
                        <span className="iv-ellipsis" title={label(ref)}>{label(ref)}</span>
                      </button>
                    )}
                  <button
                    type="button"
                    className="iv-btn iv-btn--icon iv-btn--sm"
                    aria-label={`${t('segmentRemove')} ${label(ref)}`}
                    data-ref-remove={index}
                    onClick={() => { onChange(refs.filter((_, position) => position !== index)) }}
                  >
                    <Icon name="trash" size={11} />
                  </button>
                </li>
              )
            })}
          </ul>
        </li>
      ))}
    </ul>
  )
}

/** 素材缩略图：产物文件由宿主挂在 `/outputs/<文件名>` 上，视频取第 0.1 秒的一帧。 */
function RefThumb(props: { readonly asset: AssetRecord }) {
  const src = `/outputs/${encodeURIComponent(fileName(props.asset.path))}`
  return props.asset.kind === 'video'
    ? <video className="iv-ref-picker-thumb" src={`${src}#t=0.1`} muted preload="metadata" playsInline aria-hidden />
    : <img className="iv-ref-picker-thumb" src={src} alt="" />
}

/** 引用 chip 里的缩略图：点一下把素材送到右侧预览面板（视频先出首帧，再点播放）。 */
function RefChipThumb(props: {
  readonly asset: AssetRecord
  readonly t: (key: WorkbenchLocaleKey) => string
  readonly onPreview: () => void
}) {
  const name = fileName(props.asset.path)
  return (
    <button
      type="button"
      className="iv-ref-thumb-button"
      data-ref-thumb={props.asset.id}
      aria-label={`${props.t('refPreview')} ${name}`}
      title={`${props.t('refPreview')} ${name}`}
      onClick={props.onPreview}
    >
      <RefThumb asset={props.asset} />
    </button>
  )
}

interface RefPickerProps {
  /** 面板 / 搜索框 / 空态的定位值（分段或镜头的 id）。 */
  readonly id: string
  readonly label: string
  readonly assets: readonly AssetRecord[]
  /** 剧集资源（`F13`）：角色/场景/道具 · 服装，按 kind 分组列在素材之后。 */
  readonly resources: readonly ResourceRecord[]
  readonly used: readonly SegmentRef[]
  readonly t: (key: WorkbenchLocaleKey) => string
  readonly disabled: boolean
  /** 触发按钮上的定位属性，分段与镜头各一套。 */
  readonly trigger: Readonly<Record<string, string>>
  readonly onPick: (kind: SegmentRef['kind'], id: string) => void
  /** 选择器里的缩略图 / 眼睛按钮也能直接预览，不必先引用。 */
  readonly onPreview: (asset: AssetRecord) => void
  /** 资源没有本地文件；有 `refs` 路径的（如角色首图）用来出缩略图。 */
  readonly onPreviewPath: (path: string, kind: MediaKind) => void
}

/**
 * 引用选择面板：素材库的图片与视频在前（自动命名的文件靠缩略图辨认），剧集资源
 * （角色/场景/道具·服装）在后，已引用的不再出现。分段与镜头共用同一份交互与搜索。
 *
 * `F13`：以前只列素材，剧本提取出来的角色/场景根本没地方引用——提取了等于白提取。
 */
function RefPicker(props: RefPickerProps) {
  const { id, label, assets, resources, used, t, disabled, trigger, onPick, onPreview, onPreviewPath } = props
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const close = useCallback(() => {
    setOpen(false)
    setQuery('')
  }, [])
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

  const usedIds = new Set(used.map(ref => `${ref.kind}:${ref.id}`))
  const keyword = query.trim().toLowerCase()
  const candidates = assets.filter(asset => !usedIds.has(`asset:${asset.id}`)
    && (keyword === '' || fileName(asset.path).toLowerCase().includes(keyword)))
  // 资源按类型分组（顺序与剧本页提取区一致），已引用的排除、搜索匹配名称与备注
  const resourceCandidates = resources.filter(resource => !usedIds.has(`resource:${resource.id}`)
    && (keyword === '' || resource.name.toLowerCase().includes(keyword)
      || (resource.note ?? '').toLowerCase().includes(keyword)))
  const groups = [
    { kind: 'image', title: t('segmentRefImages'), items: candidates.filter(asset => asset.kind === 'image') },
    { kind: 'video', title: t('segmentRefVideos'), items: candidates.filter(asset => asset.kind === 'video') },
  ].filter(group => group.items.length > 0)
  const resourceGroups = RESOURCE_REF_GROUPS
    .map(group => ({ ...group, items: resourceCandidates.filter(resource => resource.kind === group.kind) }))
    .filter(group => group.items.length > 0)
  const empty = groups.length === 0 && resourceGroups.length === 0

  return (
    <div className="iv-ref-pop" ref={open ? wrapRef : undefined}>
      <button
        type="button"
        className="iv-btn iv-btn--ghost iv-btn--sm"
        {...trigger}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        title={label}
        disabled={disabled}
        onClick={() => {
          if (open) close()
          else setOpen(true)
        }}
      >
        <Icon name="plus" size={11} />{label}
      </button>
      {open ? (
        <div
          className="iv-pop-panel"
          ref={panelRef}
          tabIndex={-1}
          role="dialog"
          aria-label={label}
          data-ref-picker={id}
        >
          <input
            className="iv-input iv-ref-picker-search"
            type="search"
            value={query}
            placeholder={t('segmentRefSearch')}
            aria-label={t('segmentRefSearch')}
            data-ref-picker-search={id}
            onChange={event => { setQuery(event.target.value) }}
          />
          {empty
            ? <span className="iv-ref-picker-empty" data-ref-picker-empty={id}>{t('segmentRefPickerEmpty')}</span>
            : (
              <>
                {groups.map(group => (
                  <div className="iv-pop-group" key={group.kind}>
                    <span className="iv-micro iv-pop-group-title">{group.title}</span>
                    {group.items.map(asset => (
                      <div className="iv-ref-picker-row" key={asset.id}>
                        <button
                          type="button"
                          className="iv-ref-picker-item"
                          data-ref-option={`asset:${asset.id}`}
                          onClick={() => { onPick('asset', asset.id) }}
                        >
                          <RefThumb asset={asset} />
                          <span className="iv-ellipsis" title={fileName(asset.path)}>{fileName(asset.path)}</span>
                          <span className="iv-ref-picker-meta">{assetKindLabel(asset.kind, t)}</span>
                        </button>
                        <button
                          type="button"
                          className="iv-btn iv-btn--icon iv-btn--sm iv-ref-picker-preview"
                          data-ref-preview-option={`asset:${asset.id}`}
                          aria-label={`${t('refPreview')} ${fileName(asset.path)}`}
                          title={`${t('refPreview')} ${fileName(asset.path)}`}
                          onClick={() => { close(); onPreview(asset) }}
                        >
                          <Icon name="eye" size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                ))}
                {/* `F13`：剧本提取出的角色/场景/道具·服装在这里可被分镜引用 */}
                {resourceGroups.map(group => (
                  <div className="iv-pop-group" key={group.kind} data-ref-resource-group={group.kind}>
                    <span className="iv-micro iv-pop-group-title">{t(group.titleKey)}</span>
                    {group.items.map(resource => {
                      const thumbPath = resourceThumb(resource)
                      return (
                        <div className="iv-ref-picker-row" key={resource.id}>
                          <button
                            type="button"
                            className="iv-ref-picker-item"
                            data-ref-option={`resource:${resource.id}`}
                            onClick={() => { onPick('resource', resource.id) }}
                          >
                            {thumbPath === undefined
                              ? <span className="iv-ref-thumb iv-ref-thumb--empty"><Icon name="layers" size={12} /></span>
                              : <span className="iv-ref-thumb"><img src={outputUrl(thumbPath)} alt="" /></span>}
                            <span className="iv-ellipsis" title={resource.name}>{resource.name}</span>
                            <span className="iv-ref-picker-meta">{t('segmentRefResource')}</span>
                          </button>
                          {thumbPath === undefined
                            ? null
                            : (
                              <button
                                type="button"
                                className="iv-btn iv-btn--icon iv-btn--sm iv-ref-picker-preview"
                                data-ref-preview-option={`resource:${resource.id}`}
                                aria-label={`${t('refPreview')} ${resource.name}`}
                                title={`${t('refPreview')} ${resource.name}`}
                                onClick={() => { close(); onPreviewPath(thumbPath, 'image') }}
                              >
                                <Icon name="eye" size={11} />
                              </button>
                            )}
                        </div>
                      )
                    })}
                  </div>
                ))}
              </>
            )}
        </div>
      ) : null}
    </div>
  )
}

/** 分段 / 分镜记录上的技能栈：新字段优先，旧记录回落单值 `skillId`。 */
export function recordSkillStack(record: { readonly skillId?: string; readonly skillIds?: readonly string[] }): readonly string[] {
  if (record.skillIds !== undefined) return record.skillIds
  return record.skillId === undefined || record.skillId === '' ? [] : [record.skillId]
}

export function EpisodeWorkspace(props: EpisodeWorkspaceProps) {
  const { api, t, projectId, episode, resources, assets, tasks, episodePicker, options, defaultVideoModel, skills, textModels, textModelKey, textModel, defaults, activeStep, onTextModelChange, onEpisodeChanged, onEpisodeImported, onMediaGenerated, onWorkflowSynced, onPreviewAsset, onNotice, onNeedAuth } = props
  /** 段级模型为空时按宿主默认模型取分辨率三档；旧宿主没有 map 时返回 undefined（界面不显示）。 */
  const resolutionOptionsFor = (model: string | undefined): readonly string[] | undefined => {
    const key = (model ?? '') || defaultVideoModel || ''
    return key === '' ? undefined : options?.videoResolutionOptions?.[key]
  }

  // 目录由宿主过滤成纯文本模型；已移除「默认规则」，旧持久化值失效时清空
  const activeTextModelKey = textModels.some(model => `${model.provider}::${model.id}` === textModelKey) ? textModelKey : ''
  const activeTextModel = activeTextModelKey === '' ? undefined : textModel
  const modelMode = activeTextModelKey !== ''
  // 段没选模型时跟随全局选中项；不再回落到空值（select 会显示首项但 state 为空，导致请求不带模型）
  const validSegmentTextModel = (key: string | undefined): string =>
    key !== undefined && textModels.some(model => `${model.provider}::${model.id}` === key) ? key : activeTextModelKey

  const [scriptDraft, setScriptDraft] = useState(() => scriptSourceText(episode.script.text, episode.segments))
  const [scriptSavedText, setScriptSavedText] = useState(() => scriptSourceText(episode.script.text, episode.segments))
  const [scriptState, setScriptState] = useState<'saved' | 'dirty' | 'saving' | 'failed'>('saved')
  /** 「开始分段」目标段数：空 = 自动（规则按文本结构 / 模型自定），填整数 = 本次重建的段数。 */
  const [splitCountDraft, setSplitCountDraft] = useState('')
  const [segments, setSegments] = useState<readonly SegmentRecord[]>(episode.segments)
  const [storyboards, setStoryboards] = useState<readonly StoryboardRecord[]>(episode.storyboards)
  /**
   * 主按钮权重：外层按剧本页三步进度传 `activeStep`。
   * 分段 = 第 2 步、分镜 = 第 3 步，只有轮到的那一步是实心主色，避免三个同级主按钮。
   * 不传时（单独渲染本组件）保持原来的 `primary`，不影响既有用法。
   */
  const splitEmphasis = activeStep === undefined || activeStep === 2 ? 'primary' : 'soft'
  const planEmphasis = activeStep === undefined || activeStep === 3 ? 'primary' : 'soft'
  const [busy, setBusy] = useState(false)
  /** 自动拆段进行中：与单段保存互斥，避免模型跑着时用户又新建分段。 */
  const [splitting, setSplitting] = useState(false)
  const [planningId, setPlanningId] = useState<string | undefined>(undefined)
  /**
   * 生成队列（`P2-1`）：单镜生成与一键生成共用一条队列，并发上限 2。
   * 单镜和批量任务同池，才能保证「点十次单镜」不会绕过并发限制把服务商打满。
   */
  /** 这一批连续失败了几条（成功清零）——失败没有 provider 回执，只能按批计数。 */
  const failureStreakRef = useRef(0)
  const generationQueue = useGenerationQueue({
    // 按 (api 实例, 本集) 保活：切到别的面板再回来，队列与在飞进度还在。
    owner: api,
    storeKey: `episode:${episode.id}`,
    onSettled: (task, error) => {
      if (error === undefined) {
        failureStreakRef.current = 0
        return
      }
      // 失败没有 provider 回执，别猜是谁挂的；只数「这一批连续挂了几条」
      const streak = failureStreakRef.current + 1
      failureStreakRef.current = streak
      onNotice(`${task.label} · ${t('shotGenerateFailed')}：${error}`, 'error')
      // 每满两条提示一次，不然整批失败会刷屏
      if (streak >= 2 && streak % 2 === 0) onNotice(t('segmentQueueStalling').replace('{n}', String(streak)), 'error')
    },
  })
  /** 一键生成进行中的分段与媒体类型（两个按钮互斥）；`total` 是这批的点名总数。 */
  const [generatingAll, setGeneratingAll] = useState<{ segmentId: string; mode: 'image' | 'video'; total: number } | undefined>(undefined)

  /**
   * 刷新页面 / 新会话的断点接管：宿主账本里仍有 queued / running 的本集生成任务
   * 时，按「模式:镜 id」挂回队列（队列里已有的不重复挂）。真实执行在宿主，
   * 这里只补上观察者，让切回页面仍能看到这一镜在跑。
   */
  useEffect(() => {
    if (tasks === undefined) return
    const shots = new Map<string, ShotRecord>()
    for (const storyboard of episode.storyboards) {
      for (const shot of storyboard.shots) shots.set(shot.id, shot)
    }
    const items: GenerationQueueItem[] = []
    for (const task of tasks) {
      if (task.episodeId !== episode.id || task.shotId === undefined) continue
      if (task.origin !== 'episode-shot' && task.origin !== 'episode-batch') continue
      if (task.status !== 'queued' && task.status !== 'running') continue
      if (task.kind === 'audio') continue
      const id = `${task.kind}:${task.shotId}`
      if (taskById(generationQueue.queue, id) !== undefined || items.some(item => item.id === id)) continue
      const shot = shots.get(task.shotId)
      if (shot === undefined) continue
      items.push({
        id,
        key: id,
        label: t('shotName').replace('{n}', String(shot.order)),
        mode: task.kind,
        run: async () => {
          const final = await waitForMediaTask(api, task.id)
          return {
            ...final.provider === undefined ? {} : { provider: final.provider },
            ...final.model === undefined ? {} : { model: final.model },
            ...final.notes === undefined ? {} : { notes: final.notes },
          }
        },
      })
    }
    if (items.length > 0) generationQueue.submit(items)
  }, [tasks, episode.id, episode.storyboards, generationQueue, api, t])
  /** 分镜呈现方式：默认卡片，表格是叠加视图，老 DOM 契约一个不动。 */
  const [shotViews, setShotViews] = useState<Readonly<Record<string, 'card' | 'table'>>>({})
  /** 后端 `storyboard/replan` 已在跑的镜头（只重写这一镜）。 */
  const [generatingFramesShotId, setGeneratingFramesShotId] = useState<string | undefined>(undefined)
  /** 逐秒提示词专用文本模型：独立于全局剧本模型。 */
  const [framesTextModelKey, setFramesTextModelKey] = useState('')
  // 已移除「默认规则」：空值/失效值落到第一个真实模型，保证显示、state、请求三者一致
  useEffect(() => {
    if (textModels.length === 0) return
    if (textModels.some(model => `${model.provider}::${model.id}` === framesTextModelKey)) return
    setFramesTextModelKey(`${textModels[0]!.provider}::${textModels[0]!.id}`)
  }, [textModels, framesTextModelKey])
  /** 折叠的分段 id：收起后只留标题行 + 提示词预览。 */
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(new Set())
  /** 分集剧本默认折叠；分段为空（只有长剧本这一处编辑面）时自动展开。 */
  const [scriptOpen, setScriptOpen] = useState(() => episode.segments.length === 0)
  /** 分集表合并块：有卡片就展开，空集收起（生成/建集后能看到本集编剧卡）。 */
  const [cardDraft, setCardDraft] = useState<EpisodePlanCard>(() => episode.card ?? { logline: '' })
  /** 宿主最后确认过的分集表：失焦时只有真的改过才写盘。 */
  const cardSavedRef = useRef(JSON.stringify(episode.card ?? {}))
  const cardDraftRef = useRef<EpisodePlanCard>(episode.card ?? { logline: '' })
  /** 分集表（合并块）：生成即建集 + 本集编剧卡共用一个展开状态。 */
  const [outlineOpen, setOutlineOpen] = useState(() => episode.card !== undefined)
  const [outlineWarnings, setOutlineWarnings] = useState<readonly string[]>([])
  const [outlineBusy, setOutlineBusy] = useState(false)
  const [outlineCount, setOutlineCount] = useState('')
  /** 「建议集数」在飞：与「生成并建集」分开，互不阻塞彼此的 busy 文案。 */
  const [outlineSuggesting, setOutlineSuggesting] = useState(false)
  /** 节奏体检结果：null = 还没跑过；纯规则、零模型。 */
  const [rhythmReport, setRhythmReport] = useState<RhythmReport | null>(null)
  const [rhythmBusy, setRhythmBusy] = useState(false)
  const scriptDetailsRef = useRef<HTMLDetailsElement | null>(null)
  /** 同步会重建目标工作流：事前确认 + 事后可撤销（撤销写回同步前的整图）。 */
  const [syncConfirm, setSyncConfirm] = useState(false)
  const [syncUndo, setSyncUndo] = useState<WorkflowRecord | undefined>(undefined)
  const syncConfirmRef = useRef<HTMLDivElement | null>(null)
  useDialogFocus(syncConfirm, syncConfirmRef, () => { setSyncConfirm(false) })
  /** 切换一条分段的折叠态（整条标题行与折叠按钮共用）。 */
  const toggleCollapsed = (id: string): void => {
    setCollapsedIds(current => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }
  /** 镜头与分段共用一套折叠集合，加前缀避免 id 撞车。 */
  const shotKey = (id: string): string => `shot:${id}`
  /** 总输入框右侧的分段跳转（选中后光标落到对应段落）。 */
  const [jumpTarget, setJumpTarget] = useState('')
  /** 宿主最后确认过的分段；脚本/分段被父级刷新时用来避免覆盖正在输入的内容。 */
  const savedSegments = useRef(new Map<string, SegmentRecord>())
  /**
   * 上一次渲染时的集 id。用 undefined 起步（而不是 `episode.id`），
   * 这样**首次打开**也算一次「切集」——首次挂载时要给老镜头补逐秒帧。
   */
  const episodeIdRef = useRef<string | undefined>(undefined)
  const scriptStateRef = useRef(scriptState)
  const aggregateFocused = useRef(false)
  /** 总输入框里新增但尚未落库的分段：保存时走 createSegment 而不是 updateSegment。 */
  const pendingNewSegments = useRef(new Set<string>())
  const scriptRef = useRef<HTMLTextAreaElement | null>(null)
  const episodeImportRef = useRef<HTMLInputElement | null>(null)
  const handlersRef = useRef({ onEpisodeChanged, onNotice, t })

  useEffect(() => {
    handlersRef.current = { onEpisodeChanged, onNotice, t }
  }, [onEpisodeChanged, onNotice, t])

  useEffect(() => { scriptStateRef.current = scriptState }, [scriptState])

  /** 本地替换一条分段（保存成功后的回填）。 */
  const applySegment = (saved: SegmentRecord): void => {
    savedSegments.current.set(saved.id, saved)
    setSegments(current => current.map(segment => (segment.id === saved.id ? saved : segment)))
  }

  /** 本地改一条分段（未保存）。 */
  const patchSegment = (next: SegmentRecord): void => {
    setSegments(current => current.map(segment => (segment.id === next.id ? next : segment)))
  }

  /** 新分段继承的模块级选择：只有导演 Skill；图像 / 视频 / 文本模型由段级自己选。 */
  const inherited = (): { skillId?: string; skillIds?: readonly string[] } =>
    defaults.skillId === undefined || defaults.skillId === '' ? {} : { skillId: defaults.skillId, skillIds: [defaults.skillId] }

  /**
   * 保存总输入框：有分段时按空行拆回所有分段（多出来的行新建分段），
   * 没有分段时保持原来的整集剧本落库。Skill token 只留在界面文本里。
   */
  const persistScriptDraft = useCallback(async (text: string): Promise<void> => {
    const { onEpisodeChanged: refresh, onNotice: notify, t: translate } = handlersRef.current
    setScriptState('saving')
    try {
      if (segments.length === 0) {
        await api.updateEpisode(episode.id, { script: { text } })
      } else {
        const parts = splitSegmentText(text)
        const cleanParts = parts.map(part => stripSkillTokens(part, skills))
        for (const [index, segment] of segments.entries()) {
          // 本地已同步过 promptText，所以这里不能拿本地值做「没变」判断，否则不会落库。
          const promptText = cleanParts[index] ?? ''
          // 分段技能由段内多选写入 segment.skillIds，不再从正文 token 反推——
          // 否则保存正文时会把没写 token 的技能清空。
          const ownStack = recordSkillStack(segment)
          const skillIds = ownStack.length > 0
            ? ownStack
            : defaults.skillId === undefined || defaults.skillId === '' ? [] : [defaults.skillId]
          if (pendingNewSegments.current.has(segment.id)) {
            if (promptText.trim() !== '') {
              const created = await api.createSegment(episode.id, {
                promptText,
                durationSec: segment.durationSec,
                ...skillIds.length === 0 ? {} : skillStackPayload(skillIds),
              })
              applySegment(created)
            }
            pendingNewSegments.current.delete(segment.id)
            continue
          }
          const saved = await api.updateSegment(segment.id, { promptText, ...skillStackPayload(skillIds) })
          applySegment(saved)
        }
        await api.updateEpisode(episode.id, { script: { text } })
      }
      setScriptSavedText(text)
      setScriptState('saved')
      await refresh()
    } catch (error) {
      setScriptState('failed')
      notify(`${translate('episodeScriptFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
    }
  }, [api, defaults.skillId, episode.id, segments, skills])

  /** 宿主记录变化（保存成功后的刷新）→ 本地列表跟随；正在输入的剧本不被覆盖。 */
  useEffect(() => {
    const switched = episodeIdRef.current !== episode.id
    episodeIdRef.current = episode.id
    pendingNewSegments.current.clear()
    if (switched) {
      setCollapsedIds(new Set())
      setSplitCountDraft('')
      setOutlineOpen(episode.card !== undefined)
    }
    // 分集表随集切换 / 生成后刷新；用户正在输入时不覆盖本地草稿。
    const serverCard = episode.card ?? { logline: '' }
    if (switched || JSON.stringify(cardDraftRef.current) === cardSavedRef.current) {
      cardDraftRef.current = serverCard
      cardSavedRef.current = JSON.stringify(episode.card ?? {})
      setCardDraft(serverCard)
    }
    setScriptOpen(episode.segments.length === 0)
    setSegments(episode.segments)
    /**
     * 旧镜头没有逐秒帧时按规则补齐（只补帧、不补引用；已有帧与手改帧不动）。
     *
     * 只在**切到这一集**时补一次，而且只补界面、不写盘：宿主带回的还是补帧前那份旧分镜表，
     * 写盘会跟用户随后的加 / 删镜头抢写，把新镜头覆盖回去。用户真正落库的时机是编辑分镜本⾝。
     */
    const filled = switched
      ? fillStoryboardFrames(episode.storyboards, resources)
      : { storyboards: episode.storyboards, changed: false }
    setStoryboards(filled.storyboards)
    savedSegments.current = new Map(episode.segments.map(segment => [segment.id, segment]))
    if (switched || scriptStateRef.current === 'saved') {
      const text = scriptSourceText(episode.script.text, episode.segments)
      setScriptDraft(text)
      setScriptSavedText(text)
    }
  }, [episode])

  /** 段内提示词变动时，总输入框同步展示所有段；正在编辑总输入框时不反向覆盖。 */
  useEffect(() => {
    if (aggregateFocused.current) return
    setScriptDraft(segments.length === 0 ? scriptSavedText : segmentScriptText(segments))
  }, [segments, scriptSavedText])

  /** 总输入框自动保存；父级轮询引起的重渲染不会重启计时器。 */
  useEffect(() => {
    if (scriptDraft === scriptSavedText) return
    setScriptState('dirty')
    const timer = window.setTimeout(() => { void persistScriptDraft(scriptDraft) }, 900)
    return () => { window.clearTimeout(timer) }
  }, [scriptDraft, scriptSavedText, persistScriptDraft])

  /** 分集表文本字段编辑：本地先同步，失焦时才落库（与剧本草稿同一节奏）。 */
  const updateCardField = (field: EpisodeCardField, value: string): void => {
    const next: EpisodePlanCard = { ...cardDraftRef.current, [field]: value }
    cardDraftRef.current = next
    setCardDraft(next)
  }

  /** 付费卡点集标记：布尔单独存，取消勾选即从卡片里删掉该字段。 */
  const updateCardPaywall = (value: boolean): void => {
    const { paywall: _previous, ...rest } = cardDraftRef.current
    const next: EpisodePlanCard = value ? { ...rest, paywall: true } : rest
    cardDraftRef.current = next
    setCardDraft(next)
  }

  /**
   * 分集表落库：空字段不写盘（与宿主 `normalizeEpisodeCard` 同一口径），没改动不发请求。
   * 所有字段都空 → 传 `card: null` 清空卡片；漏填梗概时宿主会拒绝并给出可照做的报错。
   */
  const flushCard = (): void => {
    const draft = cardDraftRef.current
    const text = (value: string | undefined): string | undefined =>
      value === undefined || value.trim() === '' ? undefined : value.trim()
    const texts = {
      logline: text(draft.logline),
      goal: text(draft.goal),
      conflict: text(draft.conflict),
      payoff: text(draft.payoff),
      hook: text(draft.hook),
    }
    const filled = Object.fromEntries(Object.entries(texts).filter(([, value]) => value !== undefined))
    const payload = Object.keys(filled).length === 0 && draft.paywall !== true
      ? null
      : { ...filled, ...draft.paywall === true ? { paywall: true } : {} }
    const serialized = JSON.stringify(payload ?? {})
    if (serialized === cardSavedRef.current) return
    const previous = cardSavedRef.current
    cardSavedRef.current = serialized
    void (async () => {
      const { onEpisodeChanged: refresh, onNotice: notify, t: translate } = handlersRef.current
      try {
        await api.updateEpisode(episode.id, { card: payload })
        await refresh()
      } catch (error) {
        cardSavedRef.current = previous
        notify(`${translate('episodeCardFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
      }
    })()
  }

  /** 文本模型前置检查：没选就提示并请求父级弹登录 / 选择。 */
  const requireTextModel = (): { readonly provider: string, readonly model: string } | undefined => {
    if (textModel !== undefined) return textModel
    onNotice(t('episodeOutlineNoModel'), 'error')
    onNeedAuth?.()
    return undefined
  }

  /**
   * 建议集数（`F2`）：按当前剧本 / 创意让文本模型估集 / 段 / 镜数量，只回填界面，不落库。
   * 集数写进上方输入框（用户仍可手改），段 / 镜建议进提示；正文为空但有 brief 也能估。
   */
  const suggestCounts = (): void => {
    const model = requireTextModel()
    if (model === undefined) return
    if (scriptDraft.trim() === '') {
      onNotice(`${t('episodeOutlineFailed')}：${t('episodeOutlineNoScript')}`, 'error')
      return
    }
    setOutlineSuggesting(true)
    void (async () => {
      try {
        const suggestion = await api.suggestEpisodeCounts({
          script: scriptDraft,
          provider: model.provider,
          model: model.model,
        })
        setOutlineCount(String(suggestion.episodes))
        onNotice(t('episodeOutlineSuggested')
          .replace('{episodes}', String(suggestion.episodes))
          .replace('{segments}', String(suggestion.segments))
          .replace('{shots}', String(suggestion.shots)), 'info')
      } catch (error) {
        onNotice(`${t('episodeOutlineFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
      } finally {
        setOutlineSuggesting(false)
      }
    })()
  }

  /**
   * 生成分集表即建集：outline 草稿不再停在界面手改，直接逐行 createEpisode(title + card) 落库。
   * 只是复用已发生的那一次文本调用产出的卡片，不再调模型，零额外付费；建完刷新集列表并切到第一集。
   */
  const generateOutline = (): void => {
    const model = requireTextModel()
    if (model === undefined) return
    const requested = outlineCount.trim() === '' ? undefined : Number(outlineCount)
    if (requested !== undefined && (!Number.isFinite(requested) || requested < 1)) {
      onNotice(`${t('episodeOutlineFailed')}：${t('episodeOutlineCount')}`, 'error')
      return
    }
    setOutlineBusy(true)
    void (async () => {
      try {
        const result = await api.outlineEpisodes({
          projectId,
          script: scriptDraft,
          ...requested === undefined ? {} : { episodes: Math.round(requested) },
          provider: model.provider,
          model: model.model,
          ...defaults.skillId === undefined || defaults.skillId === '' ? {} : { skillIds: [defaults.skillId] },
        })
        const created: EpisodeRecord[] = []
        for (const row of result.episodes) {
          created.push(await api.createEpisode(projectId, { title: row.title, card: row.card }))
        }
        setOutlineWarnings(result.warnings)
        setOutlineOpen(true)
        if (created.length === 0) {
          await onEpisodeChanged()
          onNotice(`${t('episodeOutlineFailed')}：${t('episodeOutlineEmptyRows')}`, 'error')
          return
        }
        await onEpisodeImported?.(created[0]!)
        onNotice(t('episodeOutlineGenerated').replace('{n}', String(created.length)), 'info')
      } catch (error) {
        onNotice(`${t('episodeOutlineFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
      } finally {
        setOutlineBusy(false)
      }
    })()
  }

  /** 节奏体检：零模型、只读；默认检查整个项目。 */
  const runRhythmCheck = (): void => {
    setRhythmBusy(true)
    void (async () => {
      try {
        setRhythmReport(await api.rhythmCheck({ projectId, locale: t('workbenchLocaleCode') === 'en' ? 'en' : 'zh' }))
      } catch (error) {
        onNotice(`${t('rhythmFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
      } finally {
        setRhythmBusy(false)
      }
    })()
  }

  /** 总输入框失焦立即保存，避免用户改完就离开时等不到防抖。 */
  const flushScript = (): void => {
    const text = scriptDraft
    if (text === scriptSavedText || scriptState === 'saving') return
    void persistScriptDraft(text)
  }

  /** 总输入框编辑：本地同步下方各段；技能由下拉独立管理，不从正文 token 反推。 */
  const updateScriptDraft = (value: string): void => {
    setScriptDraft(value)
    if (segments.length === 0) return
    const parts = splitSegmentText(value)
    setSegments(current => {
      const next = current.map((segment, index) => ({ ...segment, promptText: parts[index] ?? '' }))
      // 总输入框里多出来的空行就是新段：先建本地占位，失焦时统一落库。
      for (let index = next.length; index < parts.length; index += 1) {
        const id = newWorkbenchId('seg')
        pendingNewSegments.current.add(id)
        next.push({
          id,
          episodeId: episode.id,
          order: next.length + 1,
          durationSec: SEGMENT_DURATION_PRESETS[0]!,
          promptText: parts[index] ?? '',
          refs: [],
        })
      }
      return next
    })
  }

  /**
   * 保存一条分段：整条回写（宿主负责校验），成功后刷新集记录。
   * @param next - 本地编辑后的分段。
   * @param extra - 需要一并提交的额外字段（如移动后的顺序号）。
   */
  const commitSegment = async (next: SegmentRecord, extra: SegmentPatch = {}): Promise<void> => {
    setBusy(true)
    try {
      const saved = await api.updateSegment(next.id, {
        promptText: next.promptText,
        durationSec: next.durationSec,
        imageModel: next.imageModel ?? '',
        videoModel: next.videoModel ?? '',
        videoResolution: next.videoResolution ?? '',
        ...skillStackPayload(recordSkillStack(next)),
        refs: next.refs.map((ref, position) => ({ ...ref, order: position + 1 })),
        ...extra,
      })
      applySegment(saved)
      await onEpisodeChanged()
    } catch (error) {
      onNotice(`${t('segmentSaveFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  /** 新建分段：追加到集末尾，并默认选中它。 */
  const addSegment = async (): Promise<void> => {
    setBusy(true)
    try {
      await api.createSegment(episode.id, inherited())
      await onEpisodeChanged()
    } catch (error) {
      onNotice(`${t('segmentAddFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  /**
   * 开始分段：规则模式按文本结构本地切段并逐段落库；模型模式交给所选文本模型。
   *
   * 重建语义（不是追加）：先把已有分段连同它们的分镜一起清掉，再按当前剧本整篇重建。
   * 否则「有分段时再点一次」会把总输入框里展示的分段文本又切一遍追加进去，
   * 造成同一段内容被复制、分段凭空多出来。失败时先刷新再报，避免界面与宿主脱节。
   */
  const autoSplit = async (): Promise<void> => {
    // 已移除「默认规则」：没有可用文本模型就弹出登录框，不再本地规则切段。
    if (textModels.length === 0 && onNeedAuth !== undefined && !onNeedAuth()) return
    const cleanScript = stripSkillTokens(scriptDraft, skills)
    if (cleanScript.trim() === '') {
      onNotice(t('scriptSplitNeedsScript'), 'error')
      return
    }
    if (modelMode && activeTextModel === undefined) {
      onNotice(t('scriptSplitNeedsModel'), 'error')
      return
    }
    // 段数先校验再动旧分段：填错时不能先把已有内容清掉。
    const rawCount = splitCountDraft.trim()
    const requested = rawCount === '' ? undefined : Number(rawCount)
    if (requested !== undefined
      && (!Number.isInteger(requested) || requested < 1 || requested > MAX_SPLIT_SEGMENTS)) {
      onNotice(t('scriptSplitCountInvalid').replace('{max}', String(MAX_SPLIT_SEGMENTS)), 'error')
      return
    }
    setSplitting(true)
    try {
      // 重建前先清掉旧分段（宿主级联删分镜），本地列表同步置空，避免中间态展示重复内容
      if (segments.length > 0) {
        for (const segment of segments) await api.removeSegment(segment.id)
        setSegments([])
        savedSegments.current = new Map()
        pendingNewSegments.current.clear()
      }
      if (!modelMode) {
        const drafts = splitScriptIntoSegments(cleanScript, DEFAULT_PLAN_SHOT_SEC, requested)
        if (drafts.length === 0) {
          onNotice(t('scriptSplitNeedsScript'), 'error')
          return
        }
        for (const draft of drafts) {
          const created = await api.createSegment(episode.id, {
            promptText: draft.promptText,
            durationSec: draft.durationSec,
            ...inherited(),
          })
          // 规则模式也和宿主 episodes/split 对齐：分段顺带出分镜，六字段与最终提示词一步到位。
          const planned = planStoryboard({ script: draft.promptText })
          const durations = distributeDurationToShots(created.durationSec, planned.shots.length)
          const shots: ShotRecord[] = planned.shots.map((shot, index) => fillShotDefaults(withGeneratedFinalPrompt({
            id: newWorkbenchId('shot'),
            order: index + 1,
            durationSec: durations[index]!,
            imagePrompt: shot.imagePrompt,
            videoPrompt: shot.videoPrompt,
            refs: [],
            ...shot.shotSize === undefined ? {} : { shotSize: shot.shotSize },
            ...shot.lighting === undefined ? {} : { lighting: shot.lighting },
            ...shot.speaker === undefined ? {} : { speaker: shot.speaker },
            ...shot.dialogue === undefined ? {} : { dialogue: shot.dialogue },
            ...shot.sound === undefined ? {} : { sound: shot.sound },
            ...shot.camera === undefined ? {} : { camera: shot.camera },
          }), resources))
          await api.saveStoryboard({
            episodeId: episode.id,
            segmentId: created.id,
            ...inherited(),
            shots,
          })
        }
        await onEpisodeChanged()
        onNotice(t('scriptSplitDone').replace('{n}', String(drafts.length)), 'info')
        return
      }
      const result = await api.splitEpisode({
        episodeId: episode.id,
        provider: (textModel as { provider: string }).provider,
        model: (textModel as { model: string }).model,
        script: cleanScript,
        ...requested === undefined ? {} : { segments: requested },
        ...inherited(),
      })
      await onEpisodeChanged()
      onNotice(t('scriptSplitDone').replace('{n}', String(result.created.length)), 'info')
    } catch (error) {
      // 拆段可能已经落了部分分段：刷新让界面与宿主一致，刷新自身失败不覆盖原始错误
      await onEpisodeChanged().catch(() => { /* 下一次轮询会补上 */ })
      onNotice(`${t('scriptSplitFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
    } finally {
      setSplitting(false)
    }
  }

  /** 删除分段（宿主会级联删掉它的分镜）。 */
  const removeSegment = async (segment: SegmentRecord): Promise<void> => {
    setBusy(true)
    try {
      await api.removeSegment(segment.id)
      await onEpisodeChanged()
    } catch (error) {
      onNotice(`${t('segmentRemoveFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  /** 剧集资源 / 全局素材的可用引用（名称用于 chip 展示）。 */
  const labelOf = (ref: SegmentRef): string => {
    if (ref.kind === 'resource') {
      return resources.find(resource => resource.id === ref.id)?.name ?? `${t('episodeRefMissing')} · ${ref.id}`
    }
    const asset = assets.find(candidate => candidate.id === ref.id)
    return asset === undefined ? `${t('episodeRefMissing')} · ${ref.id}` : fileName(asset.path)
  }

  /**
   * 引用 chip 点选 → 右侧预览面板。资源没有文件，只有挂过定妆照/基准图的才能预览；
   * 其余静默忽略（`F13`）。
   */
  const previewRef = (ref: SegmentRef): void => {
    if (ref.kind === 'resource') {
      const thumb = resources.find(resource => resource.id === ref.id)
      const path = thumb === undefined ? undefined : resourceThumb(thumb)
      if (path !== undefined) onPreviewAsset(path, 'image')
      return
    }
    const asset = assets.find(candidate => candidate.id === ref.id)
    if (asset !== undefined) onPreviewAsset(asset.path, asset.kind)
  }

  /** 引用 chip 的缩略图：素材取 `/outputs` 里的图 / 视频首帧，资源取首张定妆照。 */
  const thumbOf = (ref: SegmentRef): ReactNode => {
    if (ref.kind === 'resource') {
      const resource = resources.find(candidate => candidate.id === ref.id)
      const path = resource === undefined ? undefined : resourceThumb(resource)
      return path === undefined
        ? undefined
        : <RefChipThumb asset={{ path } as AssetRecord} t={t} onPreview={() => { previewRef(ref) }} />
    }
    const asset = assets.find(candidate => candidate.id === ref.id)
    return asset === undefined ? undefined : <RefChipThumb asset={asset} t={t} onPreview={() => { previewRef(ref) }} />
  }

  /** 把 `[@n]` 追加到分段提示词（已存在则不重复追加）。 */
  const insertToken = (segment: SegmentRecord, order: number): void => {
    const mark = `[@${order}]`
    if (segment.promptText.includes(mark)) return
    const next = { ...segment, promptText: `${segment.promptText}${segment.promptText === '' ? '' : ' '}${mark}` }
    patchSegment(next)
    void commitSegment(next)
  }

  /** 追加一条引用并保存；面板保持打开，选过的项随即从候选消失。素材与资源同一套。 */
  const addRef = (segment: SegmentRecord, kind: SegmentRef['kind'], id: string): void => {
    const next = { ...segment, refs: [...segment.refs, { kind, id, order: segment.refs.length + 1 }] }
    patchSegment(next)
    void commitSegment(next)
  }

  /** 分镜生成：本段提示词 → 拆镜 → 落库。已移除「默认规则」，没有文本模型就弹登录框。 */
  const planSegment = async (segment: SegmentRecord): Promise<void> => {
    if (textModels.length === 0 && onNeedAuth !== undefined && !onNeedAuth()) return
    const cleanPrompt = stripSkillTokens(segment.promptText, skills)
    if (cleanPrompt.trim() === '') {
      onNotice(t('storyboardNeedsScript'), 'error')
      return
    }
    setPlanningId(segment.id)
    try {
      const selectedTextModel = validSegmentTextModel(segment.textModel)
      const separator = selectedTextModel.indexOf('::')
      const provider = separator > 0 ? selectedTextModel.slice(0, separator) : ''
      const model = separator > 0 ? selectedTextModel.slice(separator + 2) : ''
      const segmentStack = recordSkillStack(segment)
      const plan = await api.planStoryboard({
        projectId,
        script: cleanPrompt,
        ...provider !== '' && model !== '' ? { provider, model } : {},
        ...segmentStack.length === 0 ? {} : skillStackPayload(segmentStack),
      })
      const existing = storyboards.find(storyboard => storyboard.segmentId === segment.id)
      // 精确平分：余数给靠前镜头，保证所有分镜之和 == 段时长
      const shotDurations = distributeDurationToShots(segment.durationSec, plan.shots.length)
      const shots: ShotRecord[] = plan.shots.map((shot, index) => fillShotDefaults({
        id: newWorkbenchId('shot'),
        order: index + 1,
        durationSec: shotDurations[index]!,
        imagePrompt: shot.imagePrompt,
        videoPrompt: shot.videoPrompt,
        ...segment.imageModel === undefined ? {} : { imageModel: segment.imageModel },
        ...segment.videoModel === undefined ? {} : { videoModel: segment.videoModel },
        ...segment.videoResolution === undefined ? {} : { videoResolution: segment.videoResolution },
        refs: segment.refs.map((ref, position) => ({ ...ref, order: position + 1 })),
        ...shot.shotSize === undefined ? {} : { shotSize: shot.shotSize },
        ...shot.lighting === undefined ? {} : { lighting: shot.lighting },
        ...shot.speaker === undefined ? {} : { speaker: shot.speaker },
        ...shot.dialogue === undefined ? {} : { dialogue: shot.dialogue },
        ...shot.sound === undefined ? {} : { sound: shot.sound },
        ...shot.camera === undefined ? {} : { camera: shot.camera },
        ...shot.finalPrompt === undefined ? {} : { finalPrompt: shot.finalPrompt },
      }, resources))
      const saved = await api.saveStoryboard({
        ...existing === undefined ? {} : { id: existing.id },
        episodeId: episode.id,
        segmentId: segment.id,
        ...segmentStack.length === 0 ? {} : skillStackPayload(segmentStack),
        shots,
      })
      setStoryboards(current => (existing === undefined
        ? [...current, saved]
        : current.map(storyboard => (storyboard.id === saved.id ? saved : storyboard))))
      await onEpisodeChanged()
      onNotice(t('storyboardPlanDone').replace('{n}', String(shots.length)), 'info')
    } catch (error) {
      onNotice(`${t('storyboardPlanFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
    } finally {
      setPlanningId(undefined)
    }
  }

  /** 写入一整组分镜（逐镜编辑的持久化）。 */
  const persistStoryboard = async (storyboard: StoryboardRecord): Promise<void> => {
    try {
      const stack = recordSkillStack(storyboard)
      const saved = await api.saveStoryboard({
        id: storyboard.id,
        episodeId: episode.id,
        segmentId: storyboard.segmentId,
        ...stack.length === 0 ? {} : skillStackPayload(stack),
        shots: storyboard.shots,
      })
      setStoryboards(current => current.map(candidate => (candidate.id === saved.id ? saved : candidate)))
      await onEpisodeChanged()
    } catch (error) {
      onNotice(`${t('segmentSaveFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
    }
  }

  /** 本地改一镜（不落库；文本字段在失焦时统一保存）。 */
  const patchShotLocal = (segmentId: string, shotId: string, patch: Partial<ShotRecord>): void => {
    setStoryboards(current => current.map(storyboard => (storyboard.segmentId === segmentId
      ? {
        ...storyboard,
        shots: storyboard.shots.map(shot => {
          if (shot.id !== shotId) return shot
          const next = { ...shot, ...patch }
          // 时长缩短时丢掉越界秒数，不静默保留永远不会播的帧；补全由用户显式生成。
          if (patch.durationSec !== undefined && next.frames !== undefined) {
            const frames = next.frames.filter(frame => frame.second <= next.durationSec)
            return {
              ...next,
              ...frames.length === next.frames.length ? {} : { frames },
              finalPrompt: composeFinalPrompt({ ...next, frames }, GENERATED_FINAL_PROMPT_LABELS),
            }
          }
          // 角色站位 / 轨迹是提示词的一部分：改动时同步重算最终提示词，供下游生成节点取用。
          if (patch.blocking !== undefined || patch.trajectory !== undefined || patch.angle !== undefined) {
            return { ...next, finalPrompt: composeFinalPrompt(next, GENERATED_FINAL_PROMPT_LABELS) }
          }
          return next
        }),
      }
      : storyboard)))
  }

  /**
   * 导演1：把一镜的「四要素」（景别 / 机位角度 / 光照 / 运镜 / 站位 / 轨迹）复用到本段所有镜头。
   * 只覆盖这六个结构化字段，不动提示词 / 时长 / 引用 / 逐秒帧；目标镜的最终提示词同步重算。
   */
  const applyShotFieldsToSegment = (segmentId: string, sourceShot: ShotRecord): void => {
    const fields = {
      shotSize: sourceShot.shotSize, angle: sourceShot.angle, lighting: sourceShot.lighting,
      camera: sourceShot.camera, blocking: sourceShot.blocking, trajectory: sourceShot.trajectory,
    }
    updateStoryboard(segmentId, current => ({
      ...current,
      shots: current.shots.map(candidate => {
        const merged = { ...candidate, ...fields }
        return { ...merged, finalPrompt: composeFinalPrompt(merged, GENERATED_FINAL_PROMPT_LABELS) }
      }),
    }))
  }

  /** 本地改一组分镜后立即落库（镜头的增删移、引用调整）。 */
  const updateStoryboard = (segmentId: string, updater: (storyboard: StoryboardRecord) => StoryboardRecord): void => {
    const current = storyboards.find(storyboard => storyboard.segmentId === segmentId)
    if (current === undefined) return
    const next = updater(current)
    setStoryboards(list => list.map(candidate => (candidate.id === current.id ? next : candidate)))
    void persistStoryboard(next)
  }

  /** 失焦时把本段分镜的本地编辑整组保存。 */
  const flushStoryboard = (segmentId: string): void => {
    const current = storyboards.find(storyboard => storyboard.segmentId === segmentId)
    if (current !== undefined) void persistStoryboard(current)
  }

  /** 按资源种类从镜头 refs 读名字；只引用已存在的资源，不猜名字。 */
  const shotAssetNames = (shot: ShotRecord, kinds: readonly ResourceKind[]): string[] =>
    shot.refs
      .filter(ref => ref.kind === 'resource')
      .map(ref => resources.find(resource => resource.id === ref.id))
      .filter((resource): resource is ResourceRecord => resource !== undefined && kinds.includes(resource.kind))
      .map(resource => resource.name)

  /** 改一秒的提示词：标为手改，后续自动生成不再覆盖；最终提示词同步重算给下游用。 */
  const updateFramePrompt = (segmentId: string, shotId: string, second: number, value: string): void => {
    const storyboard = storyboards.find(candidate => candidate.segmentId === segmentId)
    const shot = storyboard?.shots.find(candidate => candidate.id === shotId)
    if (shot === undefined) return
    const frames = (shot.frames ?? []).map(frame => frame.second === second
      ? { ...frame, framePrompt: value, manualEdited: true }
      : frame)
    updateStoryboard(segmentId, current => ({
      ...current,
      shots: current.shots.map(candidate => (candidate.id === shotId
        ? {
          ...candidate, frames, framesSource: 'manual' as const,
          finalPrompt: composeFinalPrompt({ ...candidate, frames }, GENERATED_FINAL_PROMPT_LABELS),
        }
        : candidate)),
    }))
  }

  /** 逐秒提示词生成：只产出文本，图片留空由用户/下游决定；手改过的秒数保留。 */
  const generateFrames = async (segmentId: string, shot: ShotRecord): Promise<void> => {
    // 已移除「默认规则」：没有可用文本模型就弹出登录框。
    if (textModels.length === 0 && onNeedAuth !== undefined && !onNeedAuth()) return
    const storyboard = storyboards.find(candidate => candidate.segmentId === segmentId)
    if (storyboard === undefined) return
    // 逐秒模型独立于全局剧本模型。
    const framesModel = textModels.find(model => `${model.provider}::${model.id}` === framesTextModelKey)
    setGeneratingFramesShotId(shot.id)
    try {
      const storyboardStack = recordSkillStack(storyboard)
      const result = await api.generateFramePrompts({
        durationSec: shot.durationSec,
        imagePrompt: shot.imagePrompt,
        videoPrompt: shot.videoPrompt,
        shotSize: shot.shotSize,
        lighting: shot.lighting,
        camera: shot.camera,
        dialogue: shot.dialogue,
        sound: shot.sound,
        ...shot.beats === undefined ? {} : { beats: shot.beats },
        roles: shotAssetNames(shot, ['role']),
        scenes: shotAssetNames(shot, ['scene']),
        props: shotAssetNames(shot, ['costume', 'prop', 'brand', 'style']),
        trajectories: shotAssetNames(shot, ['motion-track']),
        ...framesModel === undefined ? {} : { provider: framesModel.provider, model: framesModel.id },
        ...storyboardStack.length === 0 ? {} : skillStackPayload(storyboardStack),
      })
      if (result.frames.length === 0) throw new Error(result.warnings.join('；') || t('framesNoneGenerated'))
      updateStoryboard(segmentId, current => ({
        ...current,
        shots: current.shots.map(candidate => {
          if (candidate.id !== shot.id) return candidate
          const frames = mergeFramePrompts(candidate.frames, result.frames)
          return {
            ...candidate, frames, framesSource: result.source,
            finalPrompt: composeFinalPrompt({ ...candidate, frames }, GENERATED_FINAL_PROMPT_LABELS),
          }
        }),
      }))
      onNotice(result.warnings.length === 0 ? t('shotFramesGenerated') : result.warnings.join('；'),
        result.warnings.length === 0 ? 'info' : 'error')
    } catch (error) {
      onNotice(`${t('shotFramesFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
    } finally {
      setGeneratingFramesShotId(undefined)
    }
  }

  /** 时长夹到合法区间（分镜与段共用 1–180 秒）。 */
  const clampDuration = (value: number): number =>
    Math.min(MAX_SEGMENT_DURATION_SEC, Math.max(MIN_SEGMENT_DURATION_SEC, Math.round(Number.isFinite(value) ? value : MIN_SEGMENT_DURATION_SEC)))

  /**
   * 单个分镜可设的最大秒数：段时长 = 分镜之和且段落库上限 180，
   * 因此某镜不能超过「180 − 其余镜头之和」，否则段时长会越界被拒。
   */
  const shotDurationCap = (segmentId: string, shotId: string): number => {
    const storyboard = storyboards.find(candidate => candidate.segmentId === segmentId)
    if (storyboard === undefined) return MAX_SEGMENT_DURATION_SEC
    const others = storyboard.shots.reduce(
      (sum, candidate) => candidate.id === shotId ? sum : sum + candidate.durationSec, 0,
    )
    return Math.max(MIN_SEGMENT_DURATION_SEC, MAX_SEGMENT_DURATION_SEC - others)
  }

  /**
   * 段时长与分镜时长联动落库：保证「段时长 == 该段所有分镜时长之和」。
   * 先存分镜再存段，最后统一刷新集，避免中途刷新覆盖本地状态。
   * @param segment - 时长已同步好的分段。
   * @param shots - 有分镜时传入已同步好的整组镜头；无分镜时传 undefined。
   */
  const commitDurations = async (segment: SegmentRecord, shots: readonly ShotRecord[] | undefined): Promise<void> => {
    setBusy(true)
    try {
      if (shots !== undefined) {
        const storyboard = storyboards.find(candidate => candidate.segmentId === segment.id)
        if (storyboard !== undefined) {
          const storyboardStack = recordSkillStack(storyboard)
          const saved = await api.saveStoryboard({
            id: storyboard.id,
            episodeId: episode.id,
            segmentId: segment.id,
            ...storyboardStack.length === 0 ? {} : skillStackPayload(storyboardStack),
            shots: [...shots],
          })
          setStoryboards(list => list.map(candidate => (candidate.id === saved.id ? saved : candidate)))
        }
      }
      const segmentStack = recordSkillStack(segment)
      const savedSegment = await api.updateSegment(segment.id, {
        promptText: segment.promptText,
        durationSec: segment.durationSec,
        imageModel: segment.imageModel ?? '',
        videoModel: segment.videoModel ?? '',
        videoResolution: segment.videoResolution ?? '',
        ...skillStackPayload(segmentStack),
        refs: segment.refs.map((ref, position) => ({ ...ref, order: position + 1 })),
      })
      applySegment(savedSegment)
      await onEpisodeChanged()
    } catch (error) {
      onNotice(`${t('segmentSaveFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  /**
   * 改段时长：把新时长平分给该段所有分镜（余数给靠前镜头），使分镜之和恒等于段时长。
   * 没有分镜时只改段时长本身。
   */
  const changeSegmentDuration = (segment: SegmentRecord, seconds: number): void => {
    const storyboard = storyboards.find(candidate => candidate.segmentId === segment.id)
    if (storyboard === undefined || storyboard.shots.length === 0) {
      const next = { ...segment, durationSec: clampDuration(seconds) }
      patchSegment(next)
      void commitDurations(next, undefined)
      return
    }
    // 镜头数多于秒数时每镜至少 1 秒，段时长随之抬到「镜头数」，仍保持相等。
    const target = Math.max(storyboard.shots.length, clampDuration(seconds))
    const durations = distributeDurationToShots(target, storyboard.shots.length)
    const shots = storyboard.shots.map((shot, index) => resizeShotFrames({ ...shot, durationSec: durations[index]! }))
    const next = { ...segment, durationSec: shotsDurationSec(shots) }
    patchSegment(next)
    setStoryboards(list => list.map(candidate => (candidate.id === storyboard.id ? { ...candidate, shots } : candidate)))
    void commitDurations(next, shots)
  }

  /**
   * 改单个分镜时长后：段时长自动等于该段所有分镜之和，并落库两端。
   * 分镜时长已在 onChange 里本地更新，这里从最新本地 storyboards 求和。
   */
  const syncSegmentToShots = (segmentId: string): void => {
    const storyboard = storyboards.find(candidate => candidate.segmentId === segmentId)
    const segment = segments.find(candidate => candidate.id === segmentId)
    if (storyboard === undefined || segment === undefined) return
    if (storyboard.shots.length === 0) return
    const next = { ...segment, durationSec: shotsDurationSec(storyboard.shots) }
    patchSegment(next)
    void commitDurations(next, storyboard.shots)
  }

  /**
   * 增删分镜后：按段时长把新的镜头列表重新均分，保持分镜之和 == 段时长，并同步落库。
   * 删到空镜头时保留段时长，只落库空分镜组。
   */
  const respreadShotsAndSync = (segment: SegmentRecord, shots: readonly ShotRecord[]): void => {
    if (shots.length === 0) {
      const storyboard = storyboards.find(candidate => candidate.segmentId === segment.id)
      if (storyboard !== undefined) {
        const cleared = { ...storyboard, shots: [] }
        setStoryboards(list => list.map(candidate => (candidate.id === cleared.id ? cleared : candidate)))
        void persistStoryboard(cleared)
      }
      return
    }
    const target = Math.max(shots.length, segment.durationSec)
    const durations = distributeDurationToShots(target, shots.length)
    const spread = shots.map((shot, index) => resizeShotFrames({ ...shot, durationSec: durations[index]! }))
    const next = { ...segment, durationSec: shotsDurationSec(spread) }
    patchSegment(next)
    setStoryboards(list => list.map(candidate => (candidate.segmentId === segment.id ? { ...candidate, shots: spread } : candidate)))
    void commitDurations(next, spread)
  }

  /** 队列里的任务（按「模式:镜id」单飞）。 */
  const taskFor = (mode: 'image' | 'video', shotId: string): GenerationTask | undefined =>
    taskById(generationQueue.queue, `${mode}:${shotId}`)

  /**
   * 就地生成一镜：统一提交成宿主任务（`wait:false`），再由队列观察终态。
   *
   * 走队列（`P2-1`）：同一镜连点第二次会落到队列的单飞键上被忽略，界面表现为
   * 「排队中 · 点一下取消」；并发由队列统一限流，单镜与批量共用额度。
   * 真正执行与并发排队都在宿主（`media/generate` 的宿主队列），页面卸载不影响。
   */
  const generateShot = (segment: SegmentRecord, shot: ShotRecord, mode: 'image' | 'video'): void => {
    const taskId = `${mode}:${shot.id}`
    const existing = taskById(generationQueue.queue, taskId)
    if (existing?.status === 'queued') { generationQueue.cancel(taskId); return }
    if (existing?.status === 'running') return
    const prompt = (mode === 'image' ? shot.imagePrompt : shot.videoPrompt).trim()
    if (prompt === '') { onNotice(t('storyboardEmptyPrompt'), 'error'); return }
    // 站位是导演台四要素之一：用户填了就并进这一镜的生成提示词（老镜头没填时逐字节不变）
    const blocking = blockingLine(shot.blocking)
    // 引用 → 参考图（`P1-4` 补全）：只有图片模式带，视频模式由 `generateRefArgs` 挡掉
    const refImages = resolveRefImages({ refs: shot.refs, resources, assets })
    const refArgs = generateRefArgs(mode, refImages.images)
    // 引用 → 资源描述拼词（`P1-4` 补全）：同样只用于图片提示词，视频保持用户原文
    const composed = mode === 'image'
      ? composeShotPrompt({ prompt: blocking === '' ? prompt : `${prompt}；${blocking}`, refs: shot.refs, resources })
      : undefined
    const finalPrompt = composed?.prompt ?? (blocking === '' ? prompt : `${prompt}；${blocking}`)
    if (mode === 'image' && refImages.skipped.length > 0) {
      onNotice(t('shotRefSkipped').replace('{n}', String(refImages.skipped.length)), 'info')
    }
    const imageModel = mode === 'image' ? shot.imageModel ?? segment.imageModel : undefined
    const videoModel = mode === 'video' ? shot.videoModel ?? segment.videoModel : undefined
    const videoResolution = mode === 'video' ? shot.videoResolution ?? segment.videoResolution : undefined
    generationQueue.submit([{
      id: taskId,
      key: taskId,
      label: t('shotName').replace('{n}', String(shot.order)),
      mode,
      run: async () => {
        const result = await api.generateMedia({
          mediaMode: mode,
          prompt: finalPrompt,
          projectId,
          episodeId: episode.id,
          segmentId: segment.id,
          shotId: shot.id,
          origin: 'episode-shot',
          ...refArgs,
          ...imageModel === undefined || imageModel === '' ? {} : { model: imageModel },
          ...mode === 'video'
            ? {
                duration: shot.durationSec,
                ...videoModel === undefined || videoModel === '' ? {} : { model: videoModel },
                ...videoResolution === undefined || videoResolution === '' ? {} : { resolution: videoResolution },
              }
            : {},
          wait: false,
        })
        // 视频提交成功就提示去任务列表；图片等宿主出结果再报完成。
        if (result.pending === true && result.taskId !== undefined) {
          if (mode === 'video') onNotice(t('shotVideoQueued').replace('{n}', String(shot.order)), 'info')
          // 观察宿主任务走到终态：排队/执行都在宿主，页面切走也不影响。
          const final = await waitForMediaTask(api, result.taskId)
          await onMediaGenerated()
          if (mode === 'image') onNotice(t('shotImageDone').replace('{n}', String(shot.order)), 'info')
          // 回执交给队列（`P2-1`）：界面据此显示「这镜其实是谁跑的」，缺失按未知处理
          return {
            ...final.provider === undefined ? {} : { provider: final.provider },
            ...final.model === undefined ? {} : { model: final.model },
            ...final.notes === undefined ? {} : { notes: final.notes },
          }
        }
        await onMediaGenerated()
        onNotice(t(mode === 'video' ? 'shotVideoQueued' : 'shotImageDone').replace('{n}', String(shot.order)), 'info')
        return {
          ...result.provider === undefined ? {} : { provider: result.provider },
          ...result.model === undefined ? {} : { model: result.model },
          ...result.notes === undefined ? {} : { notes: result.notes },
        }
      },
    }])
  }

  /**
   * 一键生成本段全部分镜：图片同步返回，视频逐条入队（`wait:false`）。
   *
   * 走队列（`P2-1`）：并发 2，排队位置与取消都在队列行上；单镜失败只报该镜，
   * 末尾给一条「已完成 n/总数」的汇总（`failed > 0` 用错误色）。
   */
  const generateAllShots = (segment: SegmentRecord, mode: 'image' | 'video'): void => {
    if (mode === 'video' && segment.durationSec > 30) {
      onNotice(t('segmentVideoTooLong'), 'error')
      return
    }
    const storyboard = storyboards.find(candidate => candidate.segmentId === segment.id)
    if (storyboard === undefined || storyboard.shots.length === 0) {
      onNotice(t('segmentStoryboardNone'), 'error')
      return
    }
    // 上一轮已结束才清表：还在跑时两个按钮都是禁用的，正常走不到这里。
    // 服务商统计与任务表同口径清空，否则「本批由谁跑」会把上一批的算进来。
    if (generationQueue.isIdle) {
      generationQueue.reset()
      failureStreakRef.current = 0
    }
    const batchId = newWorkbenchId('genbatch')
    const items = storyboard.shots.flatMap(shot => {
      const prompt = (mode === 'image' ? shot.imagePrompt : shot.videoPrompt).trim()
      if (prompt === '') return []
      const model = mode === 'image'
        ? shot.imageModel ?? segment.imageModel
        : shot.videoModel ?? segment.videoModel
      const resolution = mode === 'video' ? shot.videoResolution ?? segment.videoResolution : undefined
      const taskId = `${mode}:${shot.id}`
      const blocking = blockingLine(shot.blocking)
      const basePrompt = blocking === '' ? prompt : `${prompt}；${blocking}`
      return [{
        id: taskId,
        key: taskId,
        label: t('shotName').replace('{n}', String(shot.order)),
        mode,
        run: async () => {
          const composed = mode === 'image'
            ? composeShotPrompt({ prompt: basePrompt, refs: shot.refs, resources })
            : undefined
          const result = await api.generateMedia({
            mediaMode: mode,
            prompt: composed?.prompt ?? basePrompt,
            projectId,
            episodeId: episode.id,
            segmentId: segment.id,
            shotId: shot.id,
            origin: 'episode-batch',
            batchId,
            ...generateRefArgs(mode, resolveRefImages({ refs: shot.refs, resources, assets }).images),
            ...model === undefined || model === '' ? {} : { model },
            ...mode === 'video'
              ? {
                  duration: shot.durationSec,
                  ...resolution === undefined || resolution === '' ? {} : { resolution },
                }
              : {},
            wait: false,
          })
          // 提交即返回 taskId；观察宿主任务到终态再释放队列槽位。
          if (result.pending === true && result.taskId !== undefined) {
            const final = await waitForMediaTask(api, result.taskId)
            return {
              ...final.provider === undefined ? {} : { provider: final.provider },
              ...final.model === undefined ? {} : { model: final.model },
              ...final.notes === undefined ? {} : { notes: final.notes },
            }
          }
          return {
            ...result.provider === undefined ? {} : { provider: result.provider },
            ...result.model === undefined ? {} : { model: result.model },
            ...result.notes === undefined ? {} : { notes: result.notes },
          }
        },
      }]
    })
    if (items.length === 0) {
      onNotice(t('storyboardEmptyPrompt'), 'error')
      return
    }
    setGeneratingAll({ segmentId: segment.id, mode, total: items.length })
    generationQueue.submit(items)
  }

  /**
   * 队列从「有任务」回到「全部结束」时收尾：刷新素材、给汇总提示、解锁批量按钮。
   * 用「上一轮是否在忙」的 ref 判翻转，重试用例里也能再次收尾（汇总按累计口径）。
   */
  const batchBusyRef = useRef(false)
  useEffect(() => {
    const busy = !generationQueue.isIdle
    if (batchBusyRef.current && !busy) {
      const summary = generationQueue.summary
      const active = generatingAll
      if (active !== undefined) {
        void onMediaGenerated()
        const template = active.mode === 'image' ? t('segmentGenerateAllImagesDone') : t('segmentGenerateAllVideosDone')
        onNotice(
          template.replace('{done}', String(summary.succeeded)).replace('{total}', String(active.total)),
          summary.failed > 0 || summary.cancelled > 0 ? 'error' : 'info',
        )
      }
      setGeneratingAll(undefined)
    }
    batchBusyRef.current = busy
  }, [generationQueue.isIdle, generationQueue.summary, generatingAll, onMediaGenerated, onNotice, t])

  /** 一条分段的行内编辑区（折叠时只留标题行 + 提示词预览）。 */
  const segmentBody = (segment: SegmentRecord) => {
    const storyboard = storyboards.find(candidate => candidate.segmentId === segment.id)
    const collapsed = collapsedIds.has(segment.id)
    /**
     * 本批成功回执的服务商分布，如 `threevideo ×3`；没回执时为空串（不显示）。
     *
     * 直接从持久化队列里的任务算：以前单独一份 `providerHealth` 组件 state，
     * 切页回来会丢；任务上的 provider 本来就是宿主回报的，队列活着它就在。
     */
    const providerCounts = new Map<string, number>()
    for (const task of generationQueue.queue.tasks) {
      if (task.status !== 'succeeded' || task.provider === undefined || task.provider === '') continue
      providerCounts.set(task.provider, (providerCounts.get(task.provider) ?? 0) + 1)
    }
    const providerRunSummary = [...providerCounts.entries()]
      .map(([provider, count]) => `${provider} ×${count}`)
      .join(' · ')
    /** 宿主自述的降级说明去重（如「模型自动路由回退：…」），挂在统计的 `title` 上。 */
    const providerRunDetail = [...new Set(generationQueue.queue.tasks.flatMap(task => [...task.notes ?? []]))].join(' · ')
    const segmentOwner = `segment:${segment.id}`
    const cleanPrompt = stripSkillTokens(segment.promptText, skills)
    return (
      <div className="iv-sb-shot-body">
        <div className="iv-sb-seg-head">
        <button
          type="button"
          className="iv-sb-seg-head-main iv-sb-seg-head--clickable"
          data-segment-head={segment.id}
          aria-expanded={!collapsed}
          aria-controls={`segment-body-${segment.id}`}
          title={collapsed ? t('segmentExpand') : t('segmentCollapse')}
          onClick={() => { toggleCollapsed(segment.id) }}
        >
          <span className="iv-micro" data-segment-name={segment.id}>
            {t('segmentName').replace('{n}', String(segment.order))}
          </span>
          <span className="iv-sc-sum">{segment.durationSec}s · {storyboard?.shots.length ?? 0} {t('segmentShotUnit')}</span>
          <span className="iv-ellipsis iv-sc-sum-text">{segment.promptText || t('segmentPromptPlaceholder')}</span>
        </button>
          <span className="iv-sb-seg-actions" onClick={() => { toggleCollapsed(segment.id) }}>
            <button
              type="button"
              className="iv-btn iv-btn--icon iv-btn--sm"
              data-segment-toggle={segment.id}
              aria-expanded={!collapsed}
              aria-label={collapsed ? t('segmentExpand') : t('segmentCollapse')}
              title={collapsed ? t('segmentExpand') : t('segmentCollapse')}
              onClick={event => { event.stopPropagation(); toggleCollapsed(segment.id) }}
            >
              <Icon name="chevron" size={11} className={collapsed ? undefined : 'iv-ico--down'} />
            </button>
            <button
              type="button"
              className="iv-btn iv-btn--icon iv-btn--sm"
              data-segment-remove={segment.id}
              aria-label={t('segmentRemove')}
              title={t('segmentRemove')}
              disabled={busy}
              onClick={event => { event.stopPropagation(); void removeSegment(segment) }}
            >
              <Icon name="trash" size={11} />
            </button>
          </span>
        </div>
        {collapsed
          ? <div className="iv-seg-peek" data-segment-preview={segment.id}>{segment.promptText || t('segmentPromptPlaceholder')}</div>
          : (
          <div id={`segment-body-${segment.id}`} className="iv-sb-shot-body">
        {/* 场次标头：日夜与内外景属于场次，镜头继承，不逐镜重复 */}
        <div className="iv-scene-heading" data-scene-heading={segment.id}>
          <label className="iv-sb-field">
            <span className="iv-meta">{t('sceneIntExt')}</span>
            <select
              className="iv-select iv-select--sm"
              data-scene-int-ext={segment.id}
              value={segment.sceneHeading?.intExt ?? ''}
              disabled={busy}
              onChange={event => {
                const intExt = event.target.value === '' ? undefined : event.target.value as SceneIntExt
                const sceneHeading = { ...segment.sceneHeading, intExt }
                void commitSegment({ ...segment, sceneHeading }, { sceneHeading })
              }}
            >
              <option value="">{t('sceneUnset')}</option>
              <option value="int">{t('sceneInt')}</option>
              <option value="ext">{t('sceneExt')}</option>
              <option value="int-ext">{t('sceneIntExtValue')}</option>
            </select>
          </label>
          <label className="iv-sb-field">
            <span className="iv-meta">{t('sceneLocation')}</span>
            <input
              className="iv-input"
              data-scene-location={segment.id}
              defaultValue={segment.sceneHeading?.location ?? ''}
              disabled={busy}
              onBlur={event => {
                const sceneHeading = { ...segment.sceneHeading, location: event.target.value.trim() }
                void commitSegment({ ...segment, sceneHeading }, { sceneHeading })
              }}
            />
          </label>
          <label className="iv-sb-field">
            <span className="iv-meta">{t('sceneTimeOfDay')}</span>
            <select
              className="iv-select iv-select--sm"
              data-scene-time={segment.id}
              value={segment.sceneHeading?.timeOfDay ?? ''}
              disabled={busy}
              onChange={event => {
                const timeOfDay = event.target.value === '' ? undefined : event.target.value as SceneTimeOfDay
                const sceneHeading = { ...segment.sceneHeading, timeOfDay }
                void commitSegment({ ...segment, sceneHeading }, { sceneHeading })
              }}
            >
              <option value="">{t('sceneUnset')}</option>
              <option value="day">{t('sceneTimeDay')}</option>
              <option value="night">{t('sceneTimeNight')}</option>
              <option value="dawn">{t('sceneTimeDawn')}</option>
              <option value="dusk">{t('sceneTimeDusk')}</option>
            </select>
          </label>
          <label className="iv-sb-field">
            <span className="iv-meta">{t('sceneCharacters')}</span>
            <input
              className="iv-input"
              data-scene-characters={segment.id}
              defaultValue={(segment.charactersPresent ?? []).join('、')}
              disabled={busy}
              onBlur={event => {
                const charactersPresent = event.target.value
                  .split(/[、,，]/u).map(name => name.trim()).filter(name => name !== '')
                void commitSegment({ ...segment, charactersPresent }, { charactersPresent })
              }}
            />
          </label>
        </div>
        <div className={`iv-seg-prompt-row${segment.refs.length > 0 ? ' iv-seg-prompt-row--with-refs' : ''}`}>
          <label className="iv-sb-field iv-seg-prompt-field">
            <span className="iv-meta">{t('segmentPromptLabel')}</span>
            <textarea
              className="iv-input"
              rows={4}
              value={segment.promptText}
              placeholder={t('segmentPromptPlaceholder')}
              data-segment-prompt={segment.id}
              disabled={busy}
              onChange={event => {
                const promptText = event.target.value
                patchSegment({ ...segment, promptText })
              }}
              onBlur={() => { void commitSegment(segments.find(candidate => candidate.id === segment.id) ?? segment) }}
            />
          </label>
          <div className="iv-seg-ref-side">
            <RefPicker
              id={segment.id}
              label={t('segmentAddRef')}
              assets={assets}
              resources={resources}
              used={segment.refs}
              t={t}
              disabled={busy}
              trigger={{ 'data-segment-ref-add': segment.id }}
              onPick={(kind, id) => { addRef(segment, kind, id) }}
              onPreview={asset => { onPreviewAsset(asset.path, asset.kind) }}
              onPreviewPath={(path, kind) => { onPreviewAsset(path, kind) }}
            />
            {segment.refs.length > 0
              ? (
              <div className="iv-seg-refs-block" data-segment-refs={segment.id}>
                <span className="iv-meta">{t('segmentRefsLabel')}</span>
                <div className="iv-ref-row">
                  {refChips({
                    refs: segment.refs,
                    resources,
                    owner: segmentOwner,
                    t,
                    label: labelOf,
                    thumb: thumbOf,
                    onPreview: previewRef,
                    onChange: next => {
                      const updated = { ...segment, refs: next }
                      patchSegment(updated)
                      void commitSegment(updated)
                    },
                    onInsert: order => insertToken(segment, order),
                  })}
                </div>
              </div>
              )
              : null}
          </div>
        </div>
        <details className="iv-disclosure iv-sc-adv" data-segment-advanced={segment.id}>
          <summary className="iv-disclosure-head">
            <Icon name="sliders" size={12} />{t('segmentAdvanced')}
            <span className="iv-advanced-defaults">{segment.durationSec}s · {segment.imageModel || t('generateParamAuto')} · {segment.videoModel || t('generateParamAuto')}</span>
            <Icon name="chevron" size={10} className="iv-caret" />
          </summary>
          <div className="iv-disclosure-body">
        <div className="iv-sb-row iv-sb-seg-meta">
          <label className="iv-sb-field">
            <span className="iv-meta">{t('segmentDurationLabel')}</span>
            <div className="iv-dur-row">
              {SEGMENT_DURATION_PRESETS.map(seconds => (
                <button
                  type="button"
                  className="iv-btn iv-btn--ghost iv-btn--sm"
                  key={seconds}
                  data-segment-duration={String(seconds)}
                  disabled={busy}
                  onClick={() => { changeSegmentDuration(segment, seconds) }}
                >
                  {seconds}s
                </button>
              ))}
              <input
                className="iv-input"
                type="number"
                min={MIN_SEGMENT_DURATION_SEC}
                max={MAX_SEGMENT_DURATION_SEC}
                value={segment.durationSec}
                data-segment-duration-input={segment.id}
                disabled={busy}
                onChange={event => { patchSegment({ ...segment, durationSec: Number(event.target.value) }) }}
                onBlur={() => { changeSegmentDuration(segment, segment.durationSec) }}
              />
            </div>
          </label>
          <label className="iv-sb-field">
            <span className="iv-meta">{t('generateImageModel')}</span>
            <select
              className="iv-input"
              value={segment.imageModel ?? ''}
              data-segment-image-model={segment.id}
              disabled={busy}
              onChange={event => {
                const next = { ...segment, imageModel: event.target.value === '' ? undefined : event.target.value }
                patchSegment(next)
                void commitSegment(next)
              }}
            >
              <option value="">{t('generateParamAuto')}</option>
              {(options?.imageProviders ?? []).map(id => <option key={id} value={id}>{id}</option>)}
            </select>
          </label>
          <label className="iv-sb-field">
            <span className="iv-meta">{t('generateVideoModel')}</span>
            <ModelPicker
              api={api}
              t={t}
              mediaMode="video"
              value={segment.videoModel ?? ''}
              disabled={busy}
              selectAttrs={{ 'data-segment-video-model': segment.id }}
              onChange={model => {
                const nextModel = model === '' ? undefined : model
                const allowed = resolutionOptionsFor(nextModel)
                const current = segment.videoResolution
                const next = {
                  ...segment,
                  videoModel: nextModel,
                  ...current !== undefined && current !== '' && (allowed === undefined || !allowed.includes(current))
                    ? { videoResolution: undefined } : {},
                }
                patchSegment(next)
                void commitSegment(next)
              }}
            />
          </label>
          {(() => {
            const allowed = resolutionOptionsFor(segment.videoModel)
            if (allowed === undefined || allowed.length === 0) return null
            const key = (segment.videoModel ?? '') || defaultVideoModel || ''
            const fallback = options?.videoResolutionDefaults?.[key]
            return (
              <label className="iv-sb-field">
                <span className="iv-meta">{t('generateVideoResolution')}</span>
                <select
                  className="iv-input"
                  value={segment.videoResolution ?? ''}
                  data-segment-video-resolution={segment.id}
                  disabled={busy}
                  onChange={event => {
                    const next = { ...segment, videoResolution: event.target.value === '' ? undefined : event.target.value }
                    patchSegment(next)
                    void commitSegment(next)
                  }}
                >
                  <option value="">{t('generateParamAuto')}{fallback === undefined ? '' : ` · ${fallback}`}</option>
                  {allowed.map(value => <option key={value} value={value}>{value}</option>)}
                </select>
              </label>
            )
          })()}
          <label className="iv-sb-field">
            <span className="iv-meta">{t('segmentTextModel')}</span>
            <select
              className="iv-input"
              value={validSegmentTextModel(segment.textModel)}
              data-segment-text-model={segment.id}
              disabled={planningId === segment.id}
              title={t('scriptSplitHint')}
              onChange={event => {
                const next = { ...segment, textModel: event.target.value === '' ? undefined : event.target.value }
                patchSegment(next)
                void commitSegment(next)
              }}
            >
              {textModels.map(model => (
                <option key={`${model.provider}::${model.id}`} value={`${model.provider}::${model.id}`}>
                  {model.providerName} · {model.name}
                </option>
              ))}
            </select>
          </label>
          {(() => {
            // 1 主 + ≤2 增强：顺序即注入顺序，第一条为主技能；旧单值字段同步写回。
            const own = recordSkillStack(segment)
            const stack = own.length > 0 ? own : defaults.skillId === undefined || defaults.skillId === '' ? [] : [defaults.skillId]
            const visible = stack.filter(id => skills.some(skill => skill.id === id))
            const update = (slot: number, value: string) => {
              const next = [...visible]
              if (value === '') next.splice(slot, 1)
              else {
                const existing = next.indexOf(value)
                if (existing >= 0) next.splice(existing, 1)
                next.splice(Math.min(slot, next.length), 0, value)
              }
              const unique = [...new Set(next)].slice(0, 3)
              const updated = { ...segment, skillId: unique[0] ?? '', skillIds: unique }
              patchSegment(updated)
              void commitSegment(updated)
            }
            return [0, 1, 2].map(slot => (
              <label key={slot} className="iv-sb-field">
                <span className="iv-meta">{t('segmentSkillLabel')}{slot === 0 ? '' : ` ${slot + 1}`}</span>
                <select
                  className="iv-input"
                  data-segment-skill={slot === 0 ? segment.id : undefined}
                  data-segment-skill-slot={segment.id}
                  data-segment-skill-index={String(slot)}
                  aria-label={`${t('segmentSkillLabel')} ${slot + 1}`}
                  disabled={planningId === segment.id}
                  value={visible[slot] ?? ''}
                  onChange={event => { update(slot, event.target.value) }}
                >
                  <option value="">{t('skillInsert')}</option>
                  {skills.map(skill => (
                    <option
                      key={skill.id}
                      value={skill.id}
                      title={skill.description}
                      disabled={visible.includes(skill.id) && visible[slot] !== skill.id}
                    >{skill.name}</option>
                  ))}
                </select>
              </label>
            ))
          })()}
        </div>
          </div>
        </details>
        <div className="iv-sb-actions">
          {/* disabled 按钮不触发原生 hover，禁用原因挂包装层上才弹得出；data 属性供测试定位 */}
          <span className="iv-tip-wrap" data-segment-plan-wrap={segment.id}
            title={cleanPrompt.trim() === '' ? t('segmentPlanDisabledHint') : undefined}>
            <button
              type="button"
              className={`iv-btn iv-btn--action iv-btn--action--${planEmphasis}${planningId === segment.id ? ' iv-btn--busy' : ''}`}
              data-segment-plan={segment.id}
              aria-busy={planningId === segment.id ? 'true' : undefined}
              disabled={planningId === segment.id || busy || cleanPrompt.trim() === ''}
              onClick={() => { void planSegment(segment) }}
            >
              <Icon name="sparkles" size={11} />
              {planningId === segment.id ? t('storyboardPlanning') : t('segmentStoryboardPlan')}
            </button>
          </span>
          <span className="iv-tip-wrap" data-segment-gen-images-wrap={segment.id}
            title={storyboard === undefined || storyboard.shots.length === 0 ? t('segmentGenImagesDisabledHint') : undefined}>
            <button
              type="button"
              className="iv-btn iv-btn--action iv-btn--action--soft"
              data-segment-generate-all-images={segment.id}
              disabled={busy || generatingAll !== undefined || !generationQueue.isIdle || storyboard === undefined || storyboard.shots.length === 0}
              onClick={() => { void generateAllShots(segment, 'image') }}
            >
              <Icon name="image" size={11} />
              {generatingAll?.segmentId === segment.id && generatingAll.mode === 'image'
                ? t('shotGenerating')
                : t('segmentGenerateAllImages')}
            </button>
          </span>
        </div>
        {/* 收尾后仍保留一行：成功场景下「本批由谁跑」是唯一的服务商信息，
            行一收起就再也看不到（失败时还留着重试入口）。 */}
        {!generationQueue.isIdle || generationQueue.summary.failed + generationQueue.summary.cancelled > 0 || providerRunSummary !== ''
          ? (
            <p className="iv-sb-queue" role="status" data-segment-queue={segment.id}>
              <span className="iv-meta">
                {t('segmentQueueStatus')
                  .replace('{running}', String(generationQueue.summary.running))
                  .replace('{queued}', String(generationQueue.summary.queued))
                  .replace('{done}', String(generationQueue.summary.succeeded))
                  .replace('{total}', String(generationQueue.summary.total))}
              </span>
              {/* `P2-1` provider 回执：如实写「本批是哪些服务商跑出来的」。
                  宿主不回报的服务商不计入，避免把激活服务商当成实际执行方。 */}
              {providerRunSummary === ''
                ? null
                : (
                  <span className="iv-meta iv-sb-queue-runs" data-segment-queue-providers={segment.id}
                    title={providerRunDetail === '' ? undefined : providerRunDetail}>
                    {t('segmentQueueProviders').replace('{list}', providerRunSummary)}
                  </span>
                )}
              {generationQueue.isIdle
                ? null
                : (
                  <button
                    type="button"
                    className="iv-btn iv-btn--sm iv-btn--ghost"
                    data-segment-queue-cancel={segment.id}
                    title={generationQueue.summary.running > 0
                      ? t('segmentQueueCancelQueuedHint').replace('{n}', String(generationQueue.summary.running))
                      : undefined}
                    onClick={() => {
                      generationQueue.cancelQueued()
                      // 还有在飞的任务：留着 generatingAll，让收尾 effect 在真正 idle 时正常汇总。
                      if (generationQueue.queue.tasks.every(task => task.status !== 'running')) setGeneratingAll(undefined)
                    }}
                  >
                    {generationQueue.summary.running > 0
                      ? t('segmentQueueCancelQueued').replace('{n}', String(generationQueue.summary.queued))
                      : t('segmentQueueCancel')}
                  </button>
                )}
              {generationQueue.isIdle && generationQueue.summary.failed + generationQueue.summary.cancelled > 0
                ? (
                  <button
                    type="button"
                    className="iv-btn iv-btn--sm"
                    data-segment-queue-retry={segment.id}
                    onClick={() => {
                      const failed = generationQueue.queue.tasks.filter(
                        task => task.status === 'failed' || task.status === 'cancelled',
                      )
                      setGeneratingAll({
                        segmentId: segment.id,
                        mode: failed[0]?.mode ?? 'image',
                        total: failed.length,
                      })
                      generationQueue.retryFailed()
                    }}
                  >
                    {t('segmentQueueRetry')
                      .replace('{n}', String(generationQueue.summary.failed + generationQueue.summary.cancelled))}
                  </button>
                )
                : null}
            </p>
          )
          : null}
        <div className="iv-shot-view-row">
          {(['card', 'table'] as const).map(view => (
            <button
              key={view}
              type="button"
              className={`iv-btn iv-btn--sm ${(shotViews[segment.id] ?? 'card') === view ? 'iv-btn--action--soft' : 'iv-btn--ghost'}`}
              data-shot-view-toggle={`${view}:${segment.id}`}
              aria-pressed={(shotViews[segment.id] ?? 'card') === view}
              onClick={() => { setShotViews(current => ({ ...current, [segment.id]: view })) }}
            >
              {view === 'card' ? t('shotViewCard') : t('shotViewTable')}
            </button>
          ))}
        </div>
        {storyboard === undefined
          ? <div className="iv-empty" data-segment-storyboard-empty={segment.id}>{t('segmentStoryboardNone')}</div>
          : (shotViews[segment.id] ?? 'card') === 'table'
            ? (
            <div className="iv-sb-table-wrap" data-shot-table={segment.id}>
              <table className="iv-sb-table">
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">{t('segmentDurationLabel')}</th>
                    <th scope="col">{t('storyboardImagePromptLabel')}</th>
                    {SHOT_META_FIELDS.map(field => <th scope="col" key={field.key}>{t(field.labelKey)}</th>)}
                    <th scope="col">{t('shotFramesLabel')}</th>
                    <th scope="col">{t('shotTableActions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {storyboard.shots.map(shot => (
                    <tr key={shot.id} data-shot-table-row={shot.id}>
                      <td><span className="iv-sb-shot-index">{shot.order}</span></td>
                      <td>
                        <input
                          className="iv-input iv-sb-table-num"
                          type="number"
                          min={MIN_SEGMENT_DURATION_SEC}
                          max={shotDurationCap(segment.id, shot.id)}
                          value={shot.durationSec}
                          data-shot-table-input={`duration:${shot.id}`}
                          onChange={event => {
                            const capped = Math.min(shotDurationCap(segment.id, shot.id), clampDuration(Number(event.target.value)))
                            patchShotLocal(segment.id, shot.id, { durationSec: capped })
                          }}
                          onBlur={() => { syncSegmentToShots(segment.id) }}
                        />
                      </td>
                      <td>
                        <textarea
                          className="iv-input iv-sb-table-prompt"
                          rows={2}
                          value={shot.imagePrompt}
                          data-shot-table-input={`imagePrompt:${shot.id}`}
                          onChange={event => { patchShotLocal(segment.id, shot.id, { imagePrompt: event.target.value }) }}
                          onBlur={() => { flushStoryboard(segment.id) }}
                        />
                      </td>
                      {SHOT_META_FIELDS.map(field => (
                        <td key={field.key}>
                          <input
                            className="iv-input"
                            value={shot[field.key] ?? ''}
                            data-shot-table-input={`${field.key}:${shot.id}`}
                            onChange={event => { patchShotLocal(segment.id, shot.id, { [field.key]: event.target.value }) }}
                            onBlur={() => { flushStoryboard(segment.id) }}
                          />
                        </td>
                      ))}
                      <td data-shot-table-frames={shot.id}>
                        <span className="iv-meta">{shot.frames?.length ?? 0} / {shot.durationSec}</span>
                      </td>
                      <td>
                        <div className="iv-shot-tool-row iv-shot-table-actions">
                          <button
                            type="button"
                            className="iv-btn iv-btn--icon iv-btn--sm"
                            aria-label={t('storyboardRemoveShot')}
                            data-shot-table-remove={shot.id}
                            onClick={() => {
                              const remaining = storyboard.shots
                                .filter(candidate => candidate.id !== shot.id)
                                .map((candidate, position) => ({ ...candidate, order: position + 1 }))
                              respreadShotsAndSync(segment, remaining)
                            }}
                          >
                            <Icon name="trash" size={11} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="iv-sb-actions">
                <button
                  type="button"
                  className="iv-btn iv-btn--ghost iv-btn--sm"
                  data-shot-table-add={segment.id}
                  onClick={() => {
                    respreadShotsAndSync(segment, [...storyboard.shots, fillShotDefaults({
                      id: newWorkbenchId('shot'),
                      order: storyboard.shots.length + 1,
                      durationSec: MIN_SEGMENT_DURATION_SEC,
                      imagePrompt: '',
                      videoPrompt: '',
                      refs: [],
                    }, resources)])
                  }}
                >
                  <Icon name="plus" size={11} />{t('storyboardAddShot')}
                </button>
                <button
                  type="button"
                  className="iv-btn iv-btn--ghost iv-btn--sm"
                  data-shot-table-save={segment.id}
                  onClick={() => { void persistStoryboard(storyboard) }}
                >
                  <Icon name="check" size={11} />{t('storyboardSave')}
                </button>
              </div>
            </div>
            )
            : (
            <div className="iv-sb-list" data-segment-storyboard={segment.id}>
              {/* 导演3：节奏分布可视化——本段镜头的钩子/悬念/反转/收束标记一览 */}
              <RhythmStrip shots={storyboard.shots} t={t} />
              {storyboard.shots.map(shot => {
                const shotCollapsed = collapsedIds.has(shotKey(shot.id))
                // 引用 → 参考图（`P1-4` 补全）：界面如实显示「这次会带几张、几条没带成」
                const shotRefImages = resolveRefImages({ refs: shot.refs, resources, assets })
                // 引用 → 资源描述拼词（`P1-4`）：界面如实说明这次会拼进几条资源描述
                const shotPromptSubjects = composeShotPrompt({ prompt: shot.imagePrompt, refs: shot.refs, resources })
                // 同镜多角色（`P1-1`）：多个角色的定妆图会互相竞争，只提示不阻断
                const multiRole = checkMultiRole(shot.refs, resources)
                // 队列态（`P2-1`）：排队中显示位次、点击取消；在跑时禁用
                const imageTask = taskFor('image', shot.id)
                return (
                <div className="iv-sb-shot" key={shot.id} data-shot={shot.id}>
                  <div className="iv-sb-shot-body">
                    <div
                    className="iv-sb-row iv-shot-head iv-sb-seg-head--clickable"
                    data-shot-head={shot.id}
                    title={shotCollapsed ? t('segmentExpand') : t('segmentCollapse')}
                    onClick={() => { toggleCollapsed(shotKey(shot.id)) }}
                  >
                    <span className="iv-sb-shot-index">{shot.order}</span>
                    <span className="iv-micro">{t('shotName').replace('{n}', String(shot.order))}</span>
                    {/* `P0-4`：重拍产物可切回；没有 take 的老镜头不显示这一格 */}
                    {shot.takes === undefined || shot.takes.length === 0 ? null : (
                      <label className="iv-shot-take" data-shot-takes={shot.id}>
                        <span className="iv-meta">{t('shotTakeLabel')}</span>
                        <select
                          className="iv-input"
                          data-shot-take-select={shot.id}
                          value={activeShotTake(shot)?.id ?? ''}
                          onClick={event => { event.stopPropagation() }}
                          onChange={event => {
                            event.stopPropagation()
                            const chosen = event.target.value
                            updateStoryboard(segment.id, current => ({
                              ...current,
                              shots: current.shots.map(candidate => (candidate.id === shot.id
                                ? selectShotTake(candidate, chosen)
                                : candidate)),
                            }))
                          }}
                        >
                          {shot.takes.map((item, takeIndex) => (
                            <option key={item.id} value={item.id}>{takeIndex + 1} · {shotTakeKindLabel(item.kind, t)}</option>
                          ))}
                        </select>
                      </label>
                    )}
                    <span className="iv-shot-duration">
                      <input
                        className="iv-input"
                        type="number"
                        min={MIN_SEGMENT_DURATION_SEC}
                        max={shotDurationCap(segment.id, shot.id)}
                        value={shot.durationSec}
                        data-shot-duration={shot.id}
                        onClick={event => { event.stopPropagation() }}
                        onChange={event => {
                          const capped = Math.min(shotDurationCap(segment.id, shot.id), clampDuration(Number(event.target.value)))
                          patchShotLocal(segment.id, shot.id, { durationSec: capped })
                        }}
                        onBlur={() => { syncSegmentToShots(segment.id) }}
                        style={{ font: 'inherit', padding: '4px 6px', borderRadius: '6px' }}
                      />
                      <span className="iv-meta">{t('segmentDurationLabel')}</span>
                    </span>
                    {/* 编号、镜头名、秒数与操作按钮同处标题行 */}
                    <span className="iv-sb-seg-actions iv-shot-actions" data-shot-actions={shot.id}>
                      {/* 导演3：分镜级节奏标记（钩子/悬念/反转/收束），结构化落字段不做提示词解析。
                          放在操作区容器内，保持标题行「编号/镜头名/秒数/操作区」四段契约不被破坏。 */}
                      <label
                        className="iv-shot-beat"
                        data-shot-beat={shot.id}
                        title={t('beatTagHint')}
                        onClick={event => { event.stopPropagation() }}
                      >
                        <select
                          className="iv-input"
                          data-shot-beat-select={shot.id}
                          aria-label={t('beatTagLabel')}
                          value={shot.beatTag ?? ''}
                          onChange={event => {
                            const beatTag = event.target.value === '' ? undefined : event.target.value as ShotRecord['beatTag']
                            updateStoryboard(segment.id, current => ({
                              ...current,
                              shots: current.shots.map(candidate => (candidate.id === shot.id
                                ? { ...candidate, ...(beatTag === undefined ? { beatTag: undefined } : { beatTag }) }
                                : candidate)),
                            }))
                          }}
                        >
                          <option value="">{t('beatTagNone')}</option>
                          <option value="hook">{t('beatTagHook')}</option>
                          <option value="suspense">{t('beatTagSuspense')}</option>
                          <option value="twist">{t('beatTagTwist')}</option>
                          <option value="close">{t('beatTagClose')}</option>
                        </select>
                      </label>
                      <button
                        type="button"
                        className="iv-btn iv-btn--icon iv-btn--sm"
                        data-shot-toggle={shot.id}
                        aria-expanded={!shotCollapsed}
                        aria-label={shotCollapsed ? t('segmentExpand') : t('segmentCollapse')}
                        title={shotCollapsed ? t('segmentExpand') : t('segmentCollapse')}
                        onClick={event => { event.stopPropagation(); toggleCollapsed(shotKey(shot.id)) }}
                      >
                        <Icon name="chevron" size={11} className={shotCollapsed ? undefined : 'iv-ico--down'} />
                      </button>
                      <button
                        type="button"
                        className="iv-btn iv-btn--icon iv-btn--sm"
                        aria-label={t('storyboardRemoveShot')}
                        data-shot-remove={shot.id}
                        onClick={event => {
                          event.stopPropagation()
                          const remaining = storyboard.shots
                            .filter(candidate => candidate.id !== shot.id)
                            .map((candidate, position) => ({ ...candidate, order: position + 1 }))
                          respreadShotsAndSync(segment, remaining)
                        }}
                      >
                        <Icon name="trash" size={11} />
                      </button>
                    </span>
                  </div>
                    <div className={`iv-shot-prompt-row${shot.refs.length > 0 || suggestResourceLinks(`${shot.imagePrompt} ${shot.videoPrompt} ${shot.finalPrompt ?? ''}`, resources, shot.refs).length > 0 ? ' iv-shot-prompt-row--with-refs' : ''}`}>
                      <div className="iv-shot-prompt-main">
                      {shotCollapsed
                        ? <div className="iv-seg-peek" data-shot-preview={shot.id}>{shot.imagePrompt || shot.videoPrompt || t('segmentPromptPlaceholder')}</div>
                        : <>
                        <label className="iv-sb-field">
                          <span className="iv-meta">{t('storyboardImagePromptLabel')}</span>
                          <textarea
                            className="iv-input"
                            rows={2}
                            value={shot.imagePrompt}
                            data-shot-image-prompt={shot.id}
                            onChange={event => { patchShotLocal(segment.id, shot.id, { imagePrompt: event.target.value }) }}
                            onBlur={() => { flushStoryboard(segment.id) }}
                            style={{ resize: 'vertical', font: 'inherit', padding: '4px 6px', borderRadius: '6px' }}
                          />
                        </label>
                        {/* 模型标签、下拉、生成按钮同一行，紧贴提示词输入框，不再让标签独占一行 */}
                        <div className="iv-shot-tool-row">
                          <span className="iv-meta">{t('generateImageModel')}</span>
                          <select
                            className="iv-input"
                            value={shot.imageModel ?? ''}
                            data-shot-image-model={shot.id}
                            onChange={event => {
                              const value = event.target.value
                              updateStoryboard(segment.id, current => ({
                                ...current,
                                shots: current.shots.map(candidate => (candidate.id === shot.id
                                  ? { ...candidate, imageModel: value === '' ? undefined : value }
                                  : candidate)),
                              }))
                            }}
                          >
                            <option value="">{t('generateParamAuto')}</option>
                            {(options?.imageProviders ?? []).map(id => <option key={id} value={id}>{id}</option>)}
                          </select>
                          <button
                            type="button"
                            className={`iv-btn iv-btn--action iv-btn--action--soft${imageTask?.status === 'running' ? ' iv-btn--busy' : ''}`}
                            data-shot-generate-image={shot.id}
                            data-shot-generate-state={imageTask?.status}
                            disabled={imageTask?.status === 'running'}
                            title={imageTask?.status === 'queued'
                              ? t('shotQueueCancelHint')
                              : imageTask?.provider === undefined
                                ? undefined
                                : `${t('shotRunsOn').replace('{provider}', imageTask.provider)}${imageTask.model === undefined ? '' : ` · ${imageTask.model}`}`}
                            onClick={() => { generateShot(segment, shot, 'image') }}
                          >
                            <Icon name="image" size={11} />
                            {imageTask?.status === 'queued'
                              ? t('shotQueuePosition').replace('{n}', String(generationQueue.positions.get(`image:${shot.id}`) ?? 0))
                              : imageTask?.status === 'running' ? t('shotGenerating') : t('shotGenerateImage')}
                          </button>
                        </div>
                        {/* 逐秒关键帧：只生成提示词，图片由用户/下游决定；手改过的秒数不再被覆盖 */}
                        <div className="iv-shot-frames" data-shot-frames={shot.id}>
                          <div className="iv-shot-tool-row">
                            <span className="iv-meta">{t('shotFramesLabel')} · {shot.frames?.length ?? 0}/{shot.durationSec}</span>
                            <select
                              className="iv-input"
                              aria-label={t('shotFramesTextModel')}
                              data-shot-frames-text-model={shot.id}
                              value={framesTextModelKey}
                              disabled={busy || generatingFramesShotId === shot.id}
                              onChange={event => { setFramesTextModelKey(event.target.value) }}
                            >
                              {textModels.map(model => (
                                <option key={`${model.provider}::${model.id}`} value={`${model.provider}::${model.id}`}>
                                  {model.providerName} · {model.name}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="iv-btn iv-btn--ghost iv-btn--sm"
                              data-shot-generate-frames={shot.id}
                              disabled={busy || generatingFramesShotId === shot.id}
                              onClick={() => { void generateFrames(segment.id, shot) }}
                            >
                              <Icon name="sparkles" size={11} />
                              {generatingFramesShotId === shot.id ? t('shotGenerating') : t('shotGenerateFrames')}
                            </button>
                          </div>
                          <p className="iv-meta" data-shot-frames-hint={shot.id}>{t('shotFramesHint')}</p>
                          {shot.frames === undefined || shot.frames.length === 0
                            ? <span className="iv-meta" data-shot-frames-empty={shot.id}>{t('shotFramesEmpty')}</span>
                            : shot.frames.map(frame => (
                              <label className="iv-sb-field" key={frame.second}>
                                <span className="iv-meta">{frame.second}s</span>
                                <textarea
                                  className="iv-input"
                                  rows={2}
                                  value={frame.framePrompt}
                                  data-shot-frame-prompt={`${shot.id}:${frame.second}`}
                                  onChange={event => { updateFramePrompt(segment.id, shot.id, frame.second, event.target.value) }}
                                  onBlur={() => { flushStoryboard(segment.id) }}
                                  style={{ resize: 'vertical', font: 'inherit', padding: '4px 6px', borderRadius: '6px' }}
                                />
                              </label>
                            ))}
                        </div>
                        </>}
                      </div>
                      <div className="iv-seg-ref-side iv-shot-ref-side">
                        <RefPicker
                          id={shot.id}
                          label={t('shotRefAdd')}
                          assets={assets}
                          resources={resources}
                          used={shot.refs}
                          t={t}
                          disabled={busy}
                          trigger={{ 'data-shot-ref-add': shot.id }}
                          onPick={(kind, id) => {
                            updateStoryboard(segment.id, current => ({
                              ...current,
                              shots: current.shots.map(candidate => (candidate.id === shot.id
                                ? { ...candidate, refs: [...candidate.refs, { kind, id, order: candidate.refs.length + 1 }] }
                                : candidate)),
                            }))
                          }}
                          onPreviewPath={(path, kind) => { onPreviewAsset(path, kind) }}
                          onPreview={asset => { onPreviewAsset(asset.path, asset.kind) }}
                        />
                        <ShotRefSuggestions
                          text={`${shot.imagePrompt} ${shot.videoPrompt} ${shot.finalPrompt ?? ''}`}
                          resources={resources}
                          used={shot.refs}
                          t={t}
                          disabled={busy}
                          onPick={resourceId => {
                            updateStoryboard(segment.id, current => ({
                              ...current,
                              shots: current.shots.map(candidate => (candidate.id === shot.id
                                ? { ...candidate, refs: [...candidate.refs, { kind: 'resource', id: resourceId, order: candidate.refs.length + 1 }] }
                                : candidate)),
                            }))
                          }}
                        />
                        {shot.refs.length > 0
                          ? (
                          <div className="iv-seg-refs-block" data-shot-refs={shot.id}>
                            <span className="iv-meta">{t('segmentRefsLabel')}</span>
                            <div className="iv-ref-row">
                              {refChips({
                                refs: shot.refs,
                                resources,
                                owner: `shot:${shot.id}`,
                                t,
                                label: labelOf,
                                thumb: thumbOf,
                                onPreview: previewRef,
                                onChange: next => {
                                  updateStoryboard(segment.id, current => ({
                                    ...current,
                                    shots: current.shots.map(candidate => (candidate.id === shot.id ? { ...candidate, refs: next } : candidate)),
                                  }))
                                },
                                onInsert: undefined,
                              })}
                            </div>
                            <span
                              className={`iv-meta iv-shot-ref-images${shotRefImages.skipped.length > 0 ? ' iv-shot-ref-images--warn' : ''}`}
                              data-shot-ref-images={shot.id}
                              title={t('shotRefImagesTitle')}
                            >
                              {shotRefImages.images.length === 0
                                ? t('shotRefImagesNone')
                                : t('shotRefImagesHint').replace('{n}', String(shotRefImages.images.length))}
                              {shotRefImages.skipped.length === 0
                                ? ''
                                : ` · ${t('shotRefSkipped').replace('{n}', String(shotRefImages.skipped.length))}`}
                            </span>
                            {shotPromptSubjects.subjects.length === 0 ? null : (
                              <span
                                className="iv-meta"
                                data-shot-prompt-subjects={shot.id}
                                title={t('shotPromptSubjectsTitle')}
                              >
                                {t('shotPromptSubjectsHint').replace('{n}', String(shotPromptSubjects.subjects.length))}
                              </span>
                            )}
                            {multiRole.length === 0 ? null : (
                              <span
                                className="iv-meta iv-shot-ref-images--warn"
                                data-shot-multi-role={shot.id}
                                title={t('shotMultiRoleHint')}
                              >
                                {t('shotMultiRoleRoles').replace('{names}', multiRole[0]!.detail)}
                              </span>
                            )}
                          </div>
                          )
                          : null}
                      </div>
                    </div>
                    {/* LiblibTV 分镜表字段单独成行：不污染 .iv-shot-prompt-main 的「提示词/模型行」交替结构。
                        折叠时随提示词一起收起，避免「收起后五字段还挂在外面」。 */}
                    {shotCollapsed
                      ? null
                      : <div className="iv-shot-details" data-shot-details={shot.id}>
                          <div className="iv-shot-meta-grid">
                            {SHOT_META_FIELDS.map(field => (
                              <label className="iv-sb-field" key={field.key}>
                                <span className="iv-meta">{t(field.labelKey)}</span>
                                <input
                                  className="iv-input"
                                  value={shot[field.key] ?? ''}
                                  data-shot-meta={`${field.key}:${shot.id}`}
                                  onChange={event => { patchShotLocal(segment.id, shot.id, { [field.key]: event.target.value }) }}
                                  onBlur={() => { flushStoryboard(segment.id) }}
                                />
                              </label>
                            ))}
                          </div>
                          {/* 机位角度短语：点一下把「俯拍 / 仰拍 / 过肩」插进角度字段（导演四要素之一） */}
                          <div className="iv-blocking-presets" data-shot-angle-presets={shot.id}>
                            <span className="iv-meta">{t('shotAnglePresets')}：</span>
                            {ANGLE_PRESETS.map(preset => (
                              <button
                                key={preset.id}
                                type="button"
                                className={`iv-chip iv-chip--toggle${(shot.angle ?? '').includes(preset.text) ? ' on' : ''}`}
                                data-shot-angle-preset={`${preset.id}:${shot.id}`}
                                onClick={() => {
                                  const angle = togglePhrase(shot.angle ?? '', preset.text)
                                  updateStoryboard(segment.id, current => ({
                                    ...current,
                                    shots: current.shots.map(candidate => (candidate.id === shot.id
                                      ? { ...candidate, angle, finalPrompt: composeFinalPrompt({ ...candidate, angle }, GENERATED_FINAL_PROMPT_LABELS) }
                                      : candidate)),
                                  }))
                                }}
                              >
                                {preset.text}
                              </button>
                            ))}
                          </div>
                          {/* 站位短语：点击只把文本插进「站位」字段，不做坐标绑定（体检报告 13.1） */}
                          <div className="iv-blocking-presets" data-shot-blocking-presets={shot.id}>
                            <span className="iv-meta">{t('shotBlockingPresets')}：</span>
                            {BLOCKING_PRESETS.map(preset => (
                              <button
                                key={preset.id}
                                type="button"
                                className={`iv-chip iv-chip--toggle${(shot.blocking ?? '').includes(preset.text) ? ' on' : ''}`}
                                data-shot-blocking-preset={`${preset.id}:${shot.id}`}
                                onClick={() => {
                                  const blocking = togglePhrase(shot.blocking ?? '', preset.text)
                                  updateStoryboard(segment.id, current => ({
                                    ...current,
                                    shots: current.shots.map(candidate => (candidate.id === shot.id
                                      ? { ...candidate, blocking }
                                      : candidate)),
                                  }))
                                }}
                              >
                                {preset.text}
                              </button>
                            ))}
                          </div>
                          {/* 镜头语言短语：焦段 / 光圈 / 质感插进「运镜」字段（体检报告 13.2 不做显式字段） */}
                          <div className="iv-blocking-presets" data-shot-lens-presets={shot.id}>
                            <span className="iv-meta">{t('shotLensPresets')}：</span>
                            {LENS_LANGUAGE_PRESETS.map(preset => (
                              <button
                                key={preset.id}
                                type="button"
                                className={`iv-chip iv-chip--toggle${(shot.camera ?? '').includes(preset.text) ? ' on' : ''}`}
                                data-shot-lens-preset={`${preset.id}:${shot.id}`}
                                onClick={() => {
                                  const camera = togglePhrase(shot.camera ?? '', preset.text)
                                  updateStoryboard(segment.id, current => ({
                                    ...current,
                                    shots: current.shots.map(candidate => (candidate.id === shot.id
                                      ? { ...candidate, camera }
                                      : candidate)),
                                  }))
                                }}
                              >
                                {preset.text}
                              </button>
                            ))}
                          </div>
                          {/* 导演1：跨镜头复用——把本镜四要素应用到本段所有镜头，省去逐镜重填 */}
                          <div className="iv-blocking-presets" data-shot-apply-fields={shot.id}>
                            <button
                              type="button"
                              className="iv-btn iv-btn--ghost iv-btn--sm"
                              data-shot-apply-fields-btn={shot.id}
                              title={t('shotApplyFieldsHint')}
                              onClick={() => applyShotFieldsToSegment(segment.id, shot)}
                            >
                              {t('shotApplyFields')}
                            </button>
                          </div>
                        </div>}
                  </div>
                </div>
                )
              })}
              <div className="iv-sb-actions">
                <button
                  type="button"
                  className="iv-btn iv-btn--ghost iv-btn--sm"
                  data-shot-add={segment.id}
                  onClick={() => {
                    respreadShotsAndSync(segment, [...storyboard.shots, fillShotDefaults({
                      id: newWorkbenchId('shot'),
                      order: storyboard.shots.length + 1,
                      durationSec: MIN_SEGMENT_DURATION_SEC,
                      imagePrompt: '',
                      videoPrompt: '',
                      refs: [],
                    }, resources)])
                  }}
                >
                  <Icon name="plus" size={11} />{t('storyboardAddShot')}
                </button>
                <button
                  type="button"
                  className="iv-btn iv-btn--ghost iv-btn--sm"
                  data-storyboard-save={segment.id}
                  onClick={() => { void persistStoryboard(storyboard) }}
                >
                  <Icon name="check" size={11} />{t('storyboardSave')}
                </button>
              </div>
            </div>
          )}
          </div>
          )}
      </div>
    )
  }

  const cleanScript = stripSkillTokens(scriptDraft, skills)
  const jumpParts = segments.length === 0 ? [] : segments.map(segment => segment.promptText)
  const jumpToSegment = (segmentId: string): void => {
    setJumpTarget('')
    const index = segments.findIndex(segment => segment.id === segmentId)
    if (index < 0) return
    const before = jumpParts.slice(0, index).join(SEGMENT_TEXT_SEPARATOR)
    const start = before === '' ? 0 : before.length + SEGMENT_TEXT_SEPARATOR.length
    const end = start + (jumpParts[index]?.length ?? 0)
    const textarea = scriptRef.current
    if (textarea === null) return
    // 折叠态里 focus() 会静默失败：先同步展开 <details>，再聚焦选段文本。
    flushSync(() => {
      if (scriptDetailsRef.current !== null) scriptDetailsRef.current.open = true
      setScriptOpen(true)
    })
    textarea.focus()
    textarea.setSelectionRange(start, end)
  }

  /** 确认后同步：先记下目标工作流的旧整图，成功后给一次可撤销入口。 */
  const confirmSync = (): void => {
    setSyncConfirm(false)
    void (async () => {
      setBusy(true)
      try {
        const previous = (await api.listWorkflows(projectId))
          .find(candidate => candidate.id === `wfl-ep-${episode.id}`)
        const workflow = await api.syncEpisodeWorkflow(episode.id)
        setSyncUndo(previous)
        // 画布可能停在别的集的图上：把刚同步的当集图推过去，切到画布模式立刻看到的是它。
        onWorkflowSynced?.(workflow)
        onNotice(t('episodeSyncWorkflowDone').replace('{name}', workflow.name), 'info')
      } catch (error) {
        onNotice(`${t('episodeSyncWorkflowFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
      } finally {
        setBusy(false)
      }
    })()
  }

  /** 撤销同步：写回旧整图（只改目标工作流，不碰别的文档）。 */
  const undoSync = (): void => {
    const previous = syncUndo
    setSyncUndo(undefined)
    if (previous === undefined) return
    void (async () => {
      try {
        await api.saveWorkflow({
          id: previous.id, projectId, name: previous.name,
          nodes: previous.nodes, edges: previous.edges,
        })
        onNotice(t('episodeSyncUndo'), 'info')
      } catch (error) {
        onNotice(`${t('episodeSyncUndo')}：${error instanceof Error ? error.message : String(error)}`, 'error')
      }
    })()
  }

  // 总时长只累加有镜头的段：0 镜的空段不会有画面，算进去会和成片 / 时间轴对不上。
  const segmentsWithShots = new Set(storyboards.filter(storyboard => storyboard.shots.length > 0).map(storyboard => storyboard.segmentId))
  const episodeTotalSec = episodeDurationSec(segments, segmentsWithShots)

  return (
    <section className="iv-sb" data-episode-workspace={episode.id}>
      <div className="iv-sb-head" data-episode-status="true">
        {episodePicker}
        <span className="iv-meta" data-episode-duration="true" data-episode-total-seconds={episodeTotalSec}>
          {t('episodeTotalDuration').replace('{n}', String(episodeTotalSec))}
        </span>
        {/* 同步 / 导出 / 导入：从底栏搬到头部；同步是高频动作，直接外露不藏进折叠菜单 */}
        <div className="iv-row iv-sb-head-actions" data-episode-actions="true">
          {/* 同步幂等：每次点击都用当前最新分镜覆盖同一张集级工作流，重复点不会有副作用 */}
          <button
            type="button"
            className="iv-btn iv-btn--ghost iv-btn--sm"
            data-episode-sync-workflow="true"
            title={t('episodeSyncWorkflowHint')}
            disabled={busy || storyboards.length === 0}
            onClick={() => { setSyncConfirm(true) }}
          >
            <Icon name="flow" size={11} />{t('episodeSyncWorkflow')}
          </button>
          {/* 原生 details：两个低频动作（导出/导入）恒在 DOM，只在需要时展开 */}
          <details className="iv-sc-more">
            <summary aria-label={t('episodeMore')} title={t('episodeMore')}><Icon name="sliders" size={12} /></summary>
            <div className="iv-sc-more-body">
          <button
            type="button"
            className="iv-btn iv-btn--ghost iv-btn--sm"
            data-episode-export="true"
            disabled={busy}
            onClick={() => {
              void (async () => {
                setBusy(true)
                try {
                  const result = await api.exportEpisode(episode.id)
                  onNotice(t('episodeExportDone').replace('{path}', result.manifestPath), 'info')
                } catch (error) {
                  onNotice(`${t('episodeExportFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
                } finally {
                  setBusy(false)
                }
              })()
            }}
          >
            <Icon name="download" size={11} />{t('episodeExport')}
          </button>
          <input
            ref={episodeImportRef}
            type="file"
            accept=".json,application/json"
            data-episode-import-file="true"
            style={{ display: 'none' }}
            onChange={event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file === undefined) return
              void (async () => {
                setBusy(true)
                try {
                  const base64 = bytesToBase64(new Uint8Array(await file.arrayBuffer()))
                  const result = await api.importEpisode({ projectId, base64 })
                  const notice = t('episodeImportDone')
                    .replace('{no}', String(result.episode.no))
                    .replace('{title}', result.episode.title)
                  onNotice(result.warnings.length === 0
                    ? notice
                    : `${notice} · ${result.warnings.join('；')}`, 'info')
                  await onEpisodeImported?.(result.episode)
                  await onEpisodeChanged()
                } catch (error) {
                  onNotice(`${t('episodeImportFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
                } finally {
                  setBusy(false)
                }
              })()
            }}
          />
          <button
            type="button"
            className="iv-btn iv-btn--ghost iv-btn--sm"
            data-episode-import="true"
            title={t('episodeImportHint')}
            disabled={busy}
            onClick={() => episodeImportRef.current?.click()}
          >
            <Icon name="upload" size={11} />{t('episodeImport')}
          </button>
            </div>
          </details>
        </div>
        <span className={`${saveChipClass(scriptState)} iv-sb-head-save`} data-episode-script-state={scriptState}>
          {t(scriptState === 'saved'
            ? 'episodeScriptSaved'
            : scriptState === 'saving'
              ? 'episodeScriptSaving'
              : scriptState === 'failed' ? 'episodeScriptFailed' : 'episodeScriptDirty')}
        </span>
      </div>
      {/* 分集表（生成即建集）：一次文本调用产卡片，直接逐行 createEpisode 落库并刷新下拉 */}
      <details className="iv-disclosure iv-sc-outline" data-episode-outline-block="true"
        open={outlineOpen}
        onToggle={event => { setOutlineOpen(event.currentTarget.open) }}>
        <summary className="iv-disclosure-head">
          <Icon name="script" size={12} />{t('episodeOutlineTitle')}
          <Icon name="chevron" size={10} className="iv-caret" />
        </summary>
        <div className="iv-disclosure-body">
          <p className="iv-meta">{t('episodeOutlineHint')}</p>
          <div className="iv-outline-toolbar">
            <input
              className="iv-input iv-outline-count"
              inputMode="numeric"
              aria-label={t('episodeOutlineCount')}
              placeholder={t('episodeOutlineCount')}
              data-episode-outline-count="true"
              value={outlineCount}
              disabled={outlineBusy}
              onChange={event => { setOutlineCount(event.target.value.replace(/\D/gu, '')) }}
            />
            <button
              type="button"
              className="iv-btn iv-btn--ghost iv-btn--sm"
              data-episode-outline-suggest="true"
              disabled={outlineBusy || outlineSuggesting || scriptDraft.trim() === ''}
              title={t('episodeOutlineSuggest')}
              onClick={() => { suggestCounts() }}
            >
              {outlineSuggesting ? t('episodeOutlineSuggesting') : t('episodeOutlineSuggest')}
            </button>
            <button
              type="button"
              className="iv-btn iv-btn--sm"
              data-episode-outline-generate="true"
              disabled={outlineBusy || outlineSuggesting || scriptDraft.trim() === ''}
              onClick={() => { generateOutline() }}
            >
              {outlineBusy ? t('episodeOutlineGenerating') : t('episodeOutlineGenerate')}
            </button>
            {/* 编剧协作包：分集表 / 人物小传 / 场景表 / 连续性清单，纯文本导出，不调模型 */}
            <button
              type="button"
              className="iv-btn iv-btn--ghost iv-btn--sm"
              data-episode-screenplay-export="true"
              title={t('screenplayExportHint')}
              disabled={busy || outlineBusy}
              onClick={() => {
                void (async () => {
                  setBusy(true)
                  try {
                    const result = await api.exportScreenplay(projectId)
                    onNotice(t('screenplayExportDone').replace('{path}', result.path), 'info')
                  } catch (error) {
                    onNotice(`${t('episodeExportFailed')}：${error instanceof Error ? error.message : String(error)}`, 'error')
                  } finally {
                    setBusy(false)
                  }
                })()
              }}
            >
              <Icon name="download" size={11} />{t('screenplayExport')}
            </button>
          </div>
          {outlineWarnings.length > 0 && (
            <ul className="iv-outline-warnings" data-episode-outline-warnings="true">
              {outlineWarnings.map(warning => <li key={warning} className="iv-meta">{warning}</li>)}
            </ul>
          )}
          {/* 本集编剧卡并入同一块：生成骨架与逐集填写不再拆成两个「分集表」 */}
          <div className="iv-outline-card-split" data-episode-card-block="true">
            <p className="iv-meta">{t('episodeCardTitle')}</p>
            <p className="iv-meta">{t('episodeCardHint')}</p>
            <div className="iv-episode-card">
              {EPISODE_CARD_UI_FIELDS.map(field => (
                <label key={field.key} className="iv-sb-field">
                  <span className="iv-meta">{t(field.labelKey)}</span>
                  <input
                    className="iv-input"
                    data-episode-card={field.key}
                    value={cardDraft[field.key] ?? ''}
                    disabled={busy}
                    onChange={event => { updateCardField(field.key, event.target.value) }}
                    onBlur={() => { flushCard() }}
                  />
                </label>
              ))}
              <label className="iv-sb-field iv-episode-card-paywall">
                <span className="iv-meta">{t('episodeCardPaywall')}</span>
                <input
                  type="checkbox"
                  data-episode-card="paywall"
                  checked={cardDraft.paywall === true}
                  disabled={busy}
                  onChange={event => { updateCardPaywall(event.target.checked) }}
                  onBlur={() => { flushCard() }}
                />
              </label>
            </div>
          </div>
        </div>
      </details>
      {/* 节奏体检：纯规则、零模型；只给提示，永不阻断生成 / 导出 */}
      <details className="iv-disclosure iv-sc-rhythm" data-episode-rhythm-block="true">
        <summary className="iv-disclosure-head">
          <Icon name="script" size={12} />{t('rhythmTitle')}
          <Icon name="chevron" size={10} className="iv-caret" />
        </summary>
        <div className="iv-disclosure-body">
          <div className="iv-outline-toolbar">
            <button
              type="button"
              className="iv-btn iv-btn--sm"
              data-episode-rhythm-run="true"
              disabled={rhythmBusy}
              onClick={() => { runRhythmCheck() }}
            >
              {rhythmBusy ? t('rhythmRunning') : t('rhythmRun')}
            </button>
            {rhythmReport !== null && (
              <span className="iv-meta" data-episode-rhythm-checked="true">
                {t('rhythmChecked').replace('{n}', String(rhythmReport.checkedEpisodes))}
              </span>
            )}
          </div>
          {rhythmReport !== null && (
            rhythmReport.findings.length === 0
              ? <p className="iv-meta" data-episode-rhythm-empty="true">{t('rhythmEmpty')}</p>
              : (
                <ul className="iv-rhythm-findings" data-episode-rhythm-findings="true">
                  {rhythmReport.findings.map((finding, index) => (
                    <li
                      key={`${finding.ruleId}-${index}`}
                      className="iv-rhythm-finding"
                      data-rhythm-severity={finding.severity}
                      data-rhythm-rule={finding.ruleId}
                    >
                      <span className={`iv-chip ${finding.severity === 'warn' ? 'iv-chip--warn' : ''}`}>
                        {finding.severity === 'warn' ? t('rhythmWarn') : t('rhythmHint')}
                      </span>
                      <span className="iv-meta">{finding.message}</span>
                    </li>
                  ))}
                </ul>
              )
          )}
          {rhythmReport !== null && rhythmReport.skipped.length > 0 && (
            <details className="iv-outline-more" data-episode-rhythm-skipped="true">
              <summary className="iv-meta">
                {t('rhythmSkipped').replace('{n}', String(rhythmReport.skipped.length))}
              </summary>
              <ul className="iv-outline-warnings">
                {rhythmReport.skipped.map(note => <li key={note} className="iv-meta">{note}</li>)}
              </ul>
            </details>
          )}
        </div>
      </details>
      <details className="iv-disclosure iv-sc-script" data-episode-script-block="true"
        ref={scriptDetailsRef} open={scriptOpen}
        onToggle={event => { setScriptOpen(event.currentTarget.open) }}>
        <summary className="iv-disclosure-head">
          <Icon name="script" size={12} />{t('pipelineScriptLabel')}
          <Icon name="chevron" size={10} className="iv-caret" />
        </summary>
        <div className="iv-disclosure-body">
        <div className="iv-episode-script-head">
          <span className="iv-meta">{t('episodeScriptJump')}</span>
          <select
            className="iv-select iv-select--sm"
            aria-label={t('episodeScriptJump')}
            data-episode-script-jump="true"
            value={jumpTarget}
            disabled={segments.length === 0}
            onChange={event => { jumpToSegment(event.target.value) }}
          >
            <option value="">{t('episodeScriptAll')}</option>
            {segments.map(segment => (
              <option key={segment.id} value={segment.id}>
                {t('segmentName').replace('{n}', String(segment.order))}
              </option>
            ))}
          </select>
        </div>
        <textarea
          ref={scriptRef}
          className="iv-input iv-episode-script-editor"
          rows={10}
          value={scriptDraft}
          placeholder={t('storyboardScriptPlaceholder')}
          aria-label={t('storyboardScriptPlaceholder')}
          data-episode-script="true"
          onFocus={() => { aggregateFocused.current = true }}
          onChange={event => { updateScriptDraft(event.target.value) }}
          onBlur={() => { aggregateFocused.current = false; flushScript() }}
        />
        </div>
      </details>
      {/* 分段模型与 Skill 都是分段设置：默认规则不调 AI，其余值走对应文本模型。 */}
      <div className="iv-sb-row iv-sb-selector-row" data-script-selectors="true" id="script-step-segments">
        <label className="iv-sb-field">
          <span className="iv-meta">{t('scriptTextModel')}</span>
          <select
            className="iv-select iv-select--sm"
            aria-label={t('scriptTextModel')}
            data-script-text-model="true"
            value={activeTextModelKey}
            disabled={busy || splitting}
            onChange={event => { onTextModelChange(event.target.value) }}
          >
            {textModels.map(model => (
              <option key={`${model.provider}::${model.id}`} value={`${model.provider}::${model.id}`}>
                {model.providerName} · {model.name}
              </option>
            ))}
          </select>
        </label>
        <label className="iv-sb-field">
          <span className="iv-meta">{t('scriptDirectorSkill')}</span>
          <SkillTokenSelect
            skills={skills}
            text={scriptDraft}
            t={t}
            label={t('scriptDirectorSkill')}
            disabled={busy || splitting}
            className="iv-select iv-select--sm"
            selectAttrs={{ 'data-script-skill': 'true' }}
            onTextChange={updateScriptDraft}
          />
        </label>
        {/* 与「剧分集分段」一致：空 = 自动，填整数 = 本次重新分段的目标段数 */}
        <label className="iv-sb-field" title={t('scriptSegmentCountHint').replace('{max}', String(MAX_SPLIT_SEGMENTS))}>
          <span className="iv-meta">{t('scriptSegmentCount')}</span>
          <input
            className="iv-input iv-sc-num"
            data-segment-count="true"
            type="text"
            inputMode="numeric"
            value={splitCountDraft}
            placeholder={t('pipelineAuto')}
            disabled={busy || splitting}
            onChange={event => { setSplitCountDraft(event.target.value.replace(/[^\d]/g, '')) }}
          />
        </label>
        {/* 文本模型 / 分段技能 / 段数 / 分段按钮同处一行，按钮贴最右 */}
        <span className="iv-sb-count iv-sb-selector-actions">
          <span className="iv-tip-wrap" data-segment-auto-wrap="true"
            title={modelMode && activeTextModel === undefined ? t('scriptSplitNeedsModel') : t('scriptSplitHint')}>
            <button
              type="button"
              className={`iv-btn iv-btn--action iv-btn--action--${splitEmphasis}`}
              data-segment-auto="true"
              disabled={busy || splitting || cleanScript.trim() === '' || (modelMode && activeTextModel === undefined)}
              onClick={() => { void autoSplit() }}
            >
              <Icon name="sparkles" size={12} />{splitting ? t('scriptSplitting') : t('scriptSplit')}
            </button>
          </span>
          <button
            type="button"
            className="iv-btn iv-btn--action"
            data-segment-add="true"
            disabled={busy || splitting}
            onClick={() => { void addSegment() }}
          >
            <Icon name="plus" size={12} />{t('segmentAdd')}
          </button>
        </span>
      </div>
      <div className="iv-sb-head iv-sb-segment-head">
        <span className="iv-micro">{t('segmentTitle')}</span>
      </div>
      {segments.length === 0
        ? <div className="iv-empty" data-segment-empty="true">{t('segmentEmpty')}</div>
        : (
          <div className="iv-sb-list" data-segment-list="true" id="script-step-storyboard">
            {segments.map(segment => (
              <div className="iv-sb-shot" key={segment.id} data-segment={segment.id}>
                {segmentBody(segment)}
              </div>
            ))}
          </div>
        )}
      {syncConfirm
        ? (
          <div className="iv-help-mask" data-episode-sync-confirm-mask="true">
            <div className="iv-help" ref={syncConfirmRef} tabIndex={-1} role="dialog" aria-modal="true"
              aria-label={t('episodeSyncConfirmTitle')}>
              <h3 className="iv-help-title">{t('episodeSyncConfirmTitle')}</h3>
              <p className="iv-help-body">{t('episodeSyncConfirmBody')}</p>
              <div className="iv-row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="iv-btn iv-btn--ghost"
                  data-episode-sync-cancel="true" onClick={() => { setSyncConfirm(false) }}>
                  {t('cancel')}
                </button>
                <button type="button" className="iv-btn iv-btn--acc"
                  data-episode-sync-confirm="true" onClick={confirmSync}>
                  {t('episodeSyncWorkflow')}
                </button>
              </div>
            </div>
          </div>
        )
        : null}
      {syncUndo === undefined
        ? null
        : (
          <p className="iv-notice" role="status" data-episode-sync-undo-notice="true">
            {t('episodeSyncDone')}
            <button type="button" className="iv-btn iv-btn--sm" data-episode-sync-undo="true" onClick={undoSync}>
              {t('episodeSyncUndo')}
            </button>
          </p>
        )}
    </section>
  )
}
