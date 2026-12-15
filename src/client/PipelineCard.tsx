/**
 * 剧本生成卡片（2026-11-24 产品精简）：这一块**只生成剧本**——把本剧剧本拆成集。
 *
 * 分镜、画布、图片、视频、逐镜编辑等出口已从本卡片移除，它们仍在各自的工作区里，
 * 不受这里的影响。这里保留的是所有短剧功能**共享**的输入面：
 * - 剧本文本与导入文件（`pipelineScript` / `pipelineImportedFiles` 存在共享 store，
 *   角色 / 场景 / 道具分区直接拿它们当提取来源）；
 * - 文本模型目录与导演技能（技能统一用文本里的 `【@技能名】` token，可多次选择）。
 *
 * 导入文件后只展示**全文多少字**：不再按章节切段，也不展示「第几段」下拉与提示，
 * 整篇正文都作为生成剧本的输入。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { GenerationJobView, TextModelOption, WorkbenchApi } from './api.ts'
import type { EpisodeRecord } from '../workbench/episodes.ts'
import {
  MAX_EPISODE_TARGET_SEC, MAX_PLAN_EPISODES, MAX_PLAN_SEGMENTS, MAX_PLAN_SHOTS, autoCountsForScript,
} from '../workbench/episode-plan.ts'
import type { SkillRecord } from '../workbench/skills.ts'
import { Icon } from './icons.tsx'
import { switchPipelineProject, useWorkbenchField } from './workbench-store.ts'
import { SharedScriptInput } from './panels/SharedScriptInput.tsx'
import { stripSkillTokens } from './skill-tokens.tsx'
import type { WorkbenchLocaleKey } from './locales.ts'

/** 卡片 props：注入 api / 词典 / 当前项目 / 生成后的回调。 */
export interface PipelineCardProps {
  readonly api: WorkbenchApi
  readonly t: (key: WorkbenchLocaleKey) => string
  /** 当前项目；未选项目时按钮禁用并给提示。 */
  readonly projectId?: string
  /** 外部注入的剧本（来自其它模块时覆盖卡片内剧本，用户随后可继续编辑）。 */
  readonly injectScript?: string
  /** 生成时把第一集写进这一集；缺省时整批新建。 */
  readonly episodeId?: string
  /**
   * 视觉权重。剧本页三个动作（写剧本 / 分段 / 分镜）里同时只有一个该是主按钮：
   * 外层按「下一步」传 `primary`，其余传 `soft`。缺省 `primary`（单独渲染时保持原样）。
   */
  readonly emphasis?: 'primary' | 'soft'
  /** 生成后把受影响的集交回外层：刷新集列表并选中最先新建的一集。 */
  readonly onEpisodesGenerated?: (episodes: readonly EpisodeRecord[]) => void | Promise<void>
  /** 没有可用文本模型时请求弹出登录框；返回 true 表示模型可用可继续。 */
  readonly onNeedAuth?: () => boolean
}

/** 三级数量输入值：'auto' = 生成时让文本模型按剧本决定，数字 = 用户手填。 */
type PlanCount = number | 'auto'

export function PipelineCard(props: PipelineCardProps) {
  const { api, t, projectId, injectScript, emphasis = 'primary', onNeedAuth } = props
  /**
   * 剧本是**本剧（项目）一份**：按项目存草稿，切换剧集不换内容。
   * 不做「切集兜底」——那会把某一集的正文塞进本剧剧本框，也会让用户清空剧本时清不掉。
   */
  const [script, setScript] = useWorkbenchField(api, 'pipelineScript')
  // 外部注入的剧本变化时覆盖（空串不覆盖，避免把用户正在写的内容清掉）
  useEffect(() => {
    if (injectScript === undefined || injectScript.trim() === '') return
    setScript(injectScript)
  }, [injectScript])
  /** 三级规模（集 / 每集段 / 每段镜）：默认「自动」，也可手填数字。 */
  const [planEpisodes, setPlanEpisodes] = useState<PlanCount>('auto')
  const [planSegments, setPlanSegments] = useState<PlanCount>('auto')
  const [planShots, setPlanShots] = useState<PlanCount>('auto')
  /** 单集目标时长（秒）：'auto' = 不按时长约束，交给模型按剧情定镜长。 */
  const [planTargetSec, setPlanTargetSec] = useState<PlanCount>('auto')
  /** 「生成剧本」进行态。 */
  const [generatingScript, setGeneratingScript] = useState(false)
  /** 取消生成：宿主 RPC 已透传 AbortSignal，这里只负责把信号递下去。 */
  const generateAbort = useRef<AbortController | undefined>(undefined)
  const [generateElapsedSec, setGenerateElapsedSec] = useState(0)
  /** 批量生成：任务进度（一集完成即更新），失败集可单独重放。 */
  const [batchJob, setBatchJob] = useState<GenerationJobView | undefined>(undefined)
  const [batchRunning, setBatchRunning] = useState(false)
  const [batchReview, setBatchReview] = useState<readonly { no: number; passed: boolean; issues: readonly string[] }[]>([])
  useEffect(() => {
    if (!generatingScript) return
    const started = Date.now()
    setGenerateElapsedSec(0)
    const timer = setInterval(() => { setGenerateElapsedSec(Math.floor((Date.now() - started) / 1000)) }, 1000)
    return () => { clearInterval(timer) }
  }, [generatingScript])
  /** 制作技能：1 主 + ≤2 增强；旧 `pipelineSkillId` 保留为单技能回落。 */
  const [skillId, setSkillId] = useWorkbenchField(api, 'pipelineSkillId')
  const [rawSkillIds, setSkillIds] = useWorkbenchField(api, 'pipelineSkillIds')
  const skillIds = rawSkillIds ?? []
  const [skills, setSkills] = useState<readonly SkillRecord[]>([])
  // 切换剧集：表单按项目保存/恢复；导入文件与剧本一起走，文件名和原文都不丢
  useEffect(() => {
    switchPipelineProject(api, projectId ?? '')
  }, [api, projectId])
  /** 生成用的文本模型（`provider::model`）；空串 = 只用规则拆解。 */
  const [textModelKey, setTextModelKey] = useWorkbenchField(api, 'pipelineTextModel')
  const [textModels, setTextModels] = useState<readonly TextModelOption[]>([])
  useEffect(() => {
    let stale = false
    void (async () => {
      try {
        const catalog = await api.listTextModels()
        if (!stale) setTextModels(catalog.models)
      } catch {
        // 拿不到模型目录就只剩规则拆解：界面上的"只用规则"始终可用
      }
    })()
    return () => { stale = true }
  }, [api])
  // 已移除「只用规则」：空值/失效值落到第一个真实模型，保证下拉显示与 selectedModel 一致
  useEffect(() => {
    if (textModels.length === 0) return
    if (textModels.some(model => `${model.provider}::${model.id}` === textModelKey)) return
    setTextModelKey(`${textModels[0]!.provider}::${textModels[0]!.id}`)
  }, [textModelKey, textModels, setTextModelKey])
  useEffect(() => {
    let stale = false
    void (async () => {
      try {
        const rows = await api.listSkills('production', true)
        if (stale) return
        setSkills(rows)
        // 默认选中内置制作技能；用户可在下拉里改成别的技能。
        if (skillIds.length === 0 && skillId === '') {
          const builtin = rows.find(row => row.id === 'builtin-production-short-drama')
          if (builtin !== undefined) {
            setSkillIds([builtin.id])
            setSkillId(builtin.id)
          }
        }
      } catch {
        // 技能库拿不到时剧本照常生成，只是没有技能增强
      }
    })()
    return () => { stale = true }
  }, [api, skillId, skillIds.length, setSkillId, setSkillIds])
  /** 一次性操作反馈（生成）。 */
  const [notice, setNotice] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)

  /**
   * 全文就是生成剧本的输入：不再切段、不再只送「选中的一段」。
   * Skill token 只属于界面；发给模型的正文必须先清掉。
   */
  const cleanScript = useMemo(() => stripSkillTokens(script, skills), [script, skills])

  /** 选中的文本模型：`provider::model` 拆开；没选或模型已不在目录里就是"只用规则"。 */
  const selectedModel = useMemo((): { provider: string; model: string } | undefined => {
    const separator = textModelKey.indexOf('::')
    if (separator <= 0) return undefined
    const provider = textModelKey.slice(0, separator)
    const model = textModelKey.slice(separator + 2)
    return provider === '' || model === '' ? undefined : { provider, model }
  }, [textModelKey])

  const canGenerate = projectId !== undefined && projectId !== '' && script.trim() !== '' && !generatingScript

  /** 数量输入框：空串或「自动」回到 auto，数字夹取到上限。 */
  const parseCount = (raw: string, max: number): PlanCount => {
    const text = raw.trim()
    if (text === '' || text === t('pipelineAuto')) return 'auto'
    const value = Number(text)
    return Number.isFinite(value) && value >= 1 ? Math.min(max, Math.round(value)) : 'auto'
  }

  /**
   * 三级数量解析：手填字段照用；「自动」字段按剧本文字长度推算，选了文本模型则让模型推荐。
   *
   * 关键：没有文本模型（默认「只用规则」）时不再固定回落 1 集——按字数算出足够的集数，
   * 这样 29 万字的整本剧本也能拆成多集生成，而不是因「一集正文超限」整批失败。
   * 模型推荐失败同样回落到按字数推算；模型给的值也会和字数安全线取较大值，防止小集数装不下。
   */
  const resolveCounts = async (): Promise<{ episodes: number, segments: number, shots: number }> => {
    // 字数推算结果：所有「自动」项的可靠基线（无模型 / 模型失败时的回落）。
    const byLength = autoCountsForScript(cleanScript)
    const manual = {
      episodes: planEpisodes === 'auto' ? byLength.episodes : planEpisodes,
      segments: planSegments === 'auto' ? byLength.segments : planSegments,
      shots: planShots === 'auto' ? byLength.shots : planShots,
    }
    if (planEpisodes !== 'auto' && planSegments !== 'auto' && planShots !== 'auto') return manual
    if (selectedModel === undefined) return manual
    try {
      const suggested = await api.suggestEpisodeCounts({
        script: cleanScript,
        brief: cleanScript,
        provider: selectedModel.provider,
        model: selectedModel.model,
      })
      return {
        // 模型可以给更多集，但不能少于字数安全线，否则长剧本依旧装不下
        episodes: planEpisodes === 'auto'
          ? Math.max(byLength.episodes, Math.min(MAX_PLAN_EPISODES, suggested.episodes)) : manual.episodes,
        segments: planSegments === 'auto'
          ? Math.max(1, Math.min(MAX_PLAN_SEGMENTS, suggested.segments)) : manual.segments,
        shots: planShots === 'auto'
          ? Math.max(1, Math.min(MAX_PLAN_SHOTS, suggested.shots)) : manual.shots,
      }
    } catch {
      // 推荐失败不阻塞生成：自动项按字数推算，手填项照旧
      return manual
    }
  }

  /**
   * 把剧本写成集 → 分段 → 分镜并落库。
   * 剧本框是唯一入口：写整段剧本，或只写一句话创意（选了文本模型时由模型补全）。
   */
  const generateScript = async (): Promise<void> => {
    // 已移除「无模型走规则」：没有可用文本模型就弹出登录框。
    if (textModels.length === 0 && onNeedAuth !== undefined && !onNeedAuth()) return
    if (projectId === undefined || projectId === '') { setError(t('pipelineNeedsProject')); return }
    if (script.trim() === '') { setError(t('pipelineGenerateNeedsSource')); return }
    const controller = new AbortController()
    generateAbort.current = controller
    setGeneratingScript(true); setError(undefined); setNotice(undefined)
    try {
      const counts = await resolveCounts()
      // 自动模式：只把字数安全线作为集数下限交给模型，段数/镜数/每镜时长由生成剧本的模型按剧情决定。
      // 手动模式：照用户填的数字传，模型不得覆盖。
      // 单集目标时长单独传：它约束的是「这一集多长」，不锁集 / 段数量，镜数由宿主按时长反推。
      const allAuto = planEpisodes === 'auto' && planSegments === 'auto' && planShots === 'auto'
      const targetSec = planTargetSec === 'auto' ? undefined : planTargetSec
      const planPayload = allAuto
        ? {
          minEpisodes: counts.episodes,
          ...targetSec === undefined ? {} : { episodeTargetSec: targetSec },
        }
        : {
          ...planEpisodes === 'auto' ? {} : { episodes: planEpisodes },
          ...planSegments === 'auto' ? {} : { segments: planSegments },
          ...planShots === 'auto' ? {} : { shots: planShots },
          ...targetSec === undefined ? {} : { episodeTargetSec: targetSec },
        }
      const result = await api.generateEpisodes({
        projectId,
        ...props.episodeId === undefined || props.episodeId === '' ? {} : { episodeId: props.episodeId },
        script: cleanScript,
        ...selectedModel === undefined ? {} : { provider: selectedModel.provider, model: selectedModel.model },
        ...planPayload,
        ...skillIds.length > 0 ? { skillId: skillIds[0]!, skillIds } : skillId === '' ? {} : { skillId },
      }, controller.signal)
      await props.onEpisodesGenerated?.(result.episodes)
      // 先报成功集数，让"生成了几集"一眼可见（此前用户看到 Failed to fetch 以为整批失败，
      // 其实 5 集已落库，只是收尾补全报错）。再附上 warnings，都是提示不阻断。
      const summary = `已生成 ${result.episodes.length} 集`
      const extra = result.warnings ?? []
      setNotice([summary, ...extra].join('；'))
    } catch (cause) {
      if (controller.signal.aborted) setNotice(t('pipelineGenerateCancelled'))
      else setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      generateAbort.current = undefined
      setGeneratingScript(false)
    }
  }

  /**
   * 两阶段批量生成：先建任务（切片），再逐集调用 step——每集完成宿主立即落库，
   * 界面轮询任务状态即时显示进度。全部完成后调 stage-review 做机械校验。
   */
  const runBatchScript = async (resumeJobId?: string, retryNo?: number): Promise<void> => {
    if (projectId === undefined || projectId === '') { setError(t('pipelineNeedsProject')); return }
    if (script.trim() === '' && resumeJobId === undefined) { setError(t('pipelineGenerateNeedsSource')); return }
    const controller = new AbortController()
    generateAbort.current = controller
    setBatchRunning(true); setError(undefined); setNotice(undefined); setBatchReview([])
    try {
      const job = resumeJobId === undefined
        ? await api.startGenerationJob({
          projectId,
          script: cleanScript,
          ...textModelKey === '' ? {} : (() => {
            const separator = textModelKey.indexOf('::')
            return separator > 0
              ? { provider: textModelKey.slice(0, separator), model: textModelKey.slice(separator + 2) }
              : {}
          })(),
          ...skillId === '' ? {} : { skillId },
        })
        : (await api.getGenerationJob(resumeJobId)) ?? (() => { throw new Error('任务不存在') })()
      setBatchJob(job)
      // 逐集处理：每次只跑一集，完成即刷新任务快照；失败集保留在 items 里供重放。
      for (let guard = 0; guard < job.slices.length + 10; guard += 1) {
        if (controller.signal.aborted) break
        const fresh = await api.getGenerationJob(job.id)
        if (fresh === undefined) break
        setBatchJob(fresh)
        const todo = retryNo === undefined
          ? fresh.items.find(item => item.status === 'pending')
          : fresh.items.find(item => item.no === retryNo && item.status === 'failed')
        if (todo === undefined) break
        await api.runGenerationJobStep(
          { jobId: fresh.id, ...retryNo === undefined ? {} : { retryNo } },
          controller.signal,
        )
        // 指定集重放只跑这一集，不做全队列
        if (retryNo !== undefined) break
      }
      const settled = await api.getGenerationJob(job.id)
      if (settled === undefined) return
      setBatchJob(settled)
      const failed = settled.items.filter(item => item.status === 'failed').length
      const done = settled.items.filter(item => item.status === 'succeeded').length
      if (done > 0) {
        const review = await api.reviewGenerationJob(job.id)
        setBatchReview(review)
      }
      setNotice(`批量完成：成功 ${done} 集，失败 ${failed} 集`)
    } catch (cause) {
      if (controller.signal.aborted) setNotice(t('pipelineGenerateCancelled'))
      else setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      generateAbort.current = undefined
      setBatchRunning(false)
    }
  }

  /**
   * 生成设置常驻展开；摘要里数量带括号：自动时写「（自动）」，手填时写「（6）」。
   * 自动模式不回显推算出来的数字——那只是执行时的估算，不是用户选的档位。
   */
  const summaryCount = (value: number | string): string =>
    t('pipelineSummaryCount').replace('{value}', String(value))
  const settingsSummary = [
    `${summaryCount(planEpisodes === 'auto' ? t('pipelineAuto') : planEpisodes)}${t('planEpisodeUnit')}`,
    `${summaryCount(planSegments === 'auto' ? t('pipelineAuto') : planSegments)}${t('planSegmentUnit')}`,
    `${summaryCount(planShots === 'auto' ? t('pipelineAuto') : planShots)}${t('segmentShotUnit')}`,
    ...planTargetSec === 'auto' ? [] : [`${t('pipelineTargetSec')} ${planTargetSec}`],
    selectedModel?.model ?? t('scriptTextModelEmpty'),
  ].join(' · ')

  return (
    <div className="iv-card" data-pipeline-card="true">
      <div className="iv-card-body" style={{ display: 'grid', gap: 'var(--iv-sp-4)' }}>
        <SharedScriptInput api={api} t={t} disabled={generatingScript} />
        {/* M6：主路径参数常驻展开，摘要给出生效值 */}
        <div className="iv-sc-settings">
        <div className="iv-sc-settings-head">
          <Icon name="sliders" size={12} />{t('scriptSettings')}
          <span className="iv-advanced-defaults" data-pipeline-settings-summary="true">{settingsSummary}</span>
        </div>
        {/* 输入属性：三级数量 / 文本模型 / 技能并列摆放；技能走统一 token，可多次选择 */}
        <div className="iv-plan-row">
          <label className="iv-plan-field" title={t('pipelineAutoCountsHint')}>
            {t('pipelinePlanEpisodes')}
            <input
              className="iv-input iv-sc-num"
              data-pipeline-plan-episodes="true"
              type="text"
              inputMode="numeric"
              value={planEpisodes === 'auto' ? '' : String(planEpisodes)}
              placeholder={t('pipelineAuto')}
              disabled={generatingScript}
              onChange={event => setPlanEpisodes(parseCount(event.target.value, MAX_PLAN_EPISODES))}            />
          </label>
          <label className="iv-plan-field" title={t('pipelineAutoCountsHint')}>
            {t('pipelinePlanSegments')}
            <input
              className="iv-input iv-sc-num"
              data-pipeline-plan-segments="true"
              type="text"
              inputMode="numeric"
              value={planSegments === 'auto' ? '' : String(planSegments)}
              placeholder={t('pipelineAuto')}
              disabled={generatingScript}
              onChange={event => setPlanSegments(parseCount(event.target.value, MAX_PLAN_SEGMENTS))}            />
          </label>
          <label className="iv-plan-field" title={t('pipelineAutoCountsHint')}>
            {t('pipelinePlanShots')}
            <input
              className="iv-input iv-sc-num"
              data-pipeline-plan-shots="true"
              type="text"
              inputMode="numeric"
              value={planShots === 'auto' ? '' : String(planShots)}
              placeholder={t('pipelineAuto')}
              disabled={generatingScript}
              onChange={event => setPlanShots(parseCount(event.target.value, MAX_PLAN_SHOTS))}            />
          </label>
          <label className="iv-plan-field" title={t('pipelineTargetSecHint')}>
            {t('pipelineTargetSec')}
            <input
              className="iv-input iv-sc-num"
              data-pipeline-target-sec="true"
              type="text"
              inputMode="numeric"
              value={planTargetSec === 'auto' ? '' : String(planTargetSec)}
              placeholder={t('pipelineAuto')}
              disabled={generatingScript}
              onChange={event => setPlanTargetSec(parseCount(event.target.value, MAX_EPISODE_TARGET_SEC))}            />
          </label>
          <label className="iv-plan-field" title={textModels.length === 0 ? t('pipelineTextModelMissing') : t('pipelineTextModelHint')}>
            {t('pipelineTextModel')}
            <select
              className="iv-input"
              data-pipeline-text-model="true"
              value={textModelKey}
              disabled={generatingScript}
              onChange={event => setTextModelKey(event.target.value)}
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
            const update = (slot: number, value: string) => {
              const next = [...skillIds]
              if (value === '') next.splice(slot, 1)
              else next[slot] = value
              const unique = [...new Set(next.filter(id => id !== ''))].slice(0, 3)
              setSkillIds(unique)
              setSkillId(unique[0] ?? '')
            }
            return [0, 1, 2].map(slot => (
              <label key={slot} className="iv-plan-field" title={skills.length === 0 ? t('pipelineSkillMissing') : t('pipelineSkillHint')}>
                {t('pipelineSkill')}{slot === 0 ? '' : ` ${slot + 1}`}
                <select
                  className="iv-input"
                  data-pipeline-skill={slot === 0 ? 'true' : undefined}
                  data-pipeline-skill-slot={String(slot)}
                  aria-label={`${t('pipelineSkill')} ${slot + 1}`}
                  title={t('pipelineSkillHint')}
                  disabled={generatingScript}
                  value={skillIds[slot] ?? ''}
                  onChange={event => { update(slot, event.target.value) }}
                >
                  <option value="">{t('skillInsert')}</option>
                  {skills.map(skill => (
                    <option
                      key={skill.id}
                      value={skill.id}
                      title={skill.description}
                      disabled={skillIds.includes(skill.id) && skillIds[slot] !== skill.id}
                    >{skill.name}</option>
                  ))}
                </select>
              </label>
            ))
          })()}
        </div>
        </div>
        {/* 唯一动作：主按钮独占一行，和整块输入的视觉层级分开 */}
        <div className="iv-plan-row" data-pipeline-generate="true">
          <button
            type="button"
            className={`iv-btn iv-btn--action iv-btn--action--${emphasis} iv-sc-generate iv-btn--cta`}
            data-pipeline-script-generate="true"
            disabled={!canGenerate}
            onClick={() => { void generateScript() }}
          >
            <Icon name="sparkles" size={13} />
            {generatingScript ? t('pipelineGeneratingScript') : t('pipelineGenerate')}
          </button>
          {generatingScript
            ? <>
              <span
                className="iv-meta"
                data-pipeline-generate-progress="true"
                role="progressbar"
                aria-valuetext={t('pipelineGenerateElapsed').replace('{sec}', String(generateElapsedSec))}
              >
                {t('pipelineGenerateElapsed').replace('{sec}', String(generateElapsedSec))}
              </span>
              <button
                type="button"
                className="iv-btn iv-btn--ghost iv-btn--sm"
                data-pipeline-script-cancel="true"
                onClick={() => { generateAbort.current?.abort() }}
              >
                {t('pipelineGenerateCancel')}
              </button>
            </>
            : null}
        </div>
        {/* 两阶段批量生成：先全局实体，再逐集队列；每集完成即落库并显示进度 */}
        <div className="iv-plan-row" data-pipeline-batch="true">
          <button
            type="button"
            className="iv-btn iv-btn--ghost iv-btn--sm"
            data-pipeline-batch-generate="true"
            disabled={!canGenerate || batchRunning || generatingScript}
            onClick={() => { void runBatchScript() }}
          >
            <Icon name="sparkles" size={13} />
            {t('pipelineBatchGenerate')}
          </button>
          {batchJob === undefined ? null : (
            <>
              <span className="iv-meta" data-pipeline-batch-progress="true" role="progressbar">
                {t('pipelineBatchProgress')
                  .replace('{done}', String(batchJob.items.filter(item => item.status === 'succeeded').length))
                  .replace('{total}', String(batchJob.slices.length))
                  .replace('{failed}', String(batchJob.items.filter(item => item.status === 'failed').length))}
              </span>
              {batchRunning ? (
                <button
                  type="button"
                  className="iv-btn iv-btn--ghost iv-btn--sm"
                  data-pipeline-batch-cancel="true"
                  onClick={() => { generateAbort.current?.abort() }}
                >
                  {t('pipelineGenerateCancel')}
                </button>
              ) : null}
              {batchJob.items.some(item => item.status === 'failed') ? (
                <button
                  type="button"
                  className="iv-btn iv-btn--ghost iv-btn--sm"
                  data-pipeline-batch-resume="true"
                  onClick={() => {
                    const failed = batchJob.items.find(item => item.status === 'failed')
                    if (failed !== undefined) void runBatchScript(batchJob.id, failed.no)
                  }}
                >
                  {t('pipelinePlanRetry')}
                </button>
              ) : null}
              {batchReview.length > 0 ? (
                <span className="iv-meta" data-pipeline-batch-review="true">
                  {t('pipelineBatchReview').replace('{failed}', String(batchReview.filter(review => !review.passed).length))}
                </span>
              ) : null}
            </>
          )}
          {projectId === undefined || projectId === ''
            ? <span className="iv-meta">{t('pipelineNeedsProject')}</span>
            : null}
        </div>
        {error === undefined ? null : <p className="iv-err" data-pipeline-error="true">{error}</p>}
        {notice === undefined ? null : <p className="iv-meta" data-pipeline-notice="true">{notice}</p>}
      </div>
    </div>
  )
}
