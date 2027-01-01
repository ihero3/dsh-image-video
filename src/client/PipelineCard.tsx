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
  MAX_EPISODE_TARGET_SEC, MAX_PLAN_EPISODES, MAX_PLAN_SEGMENTS, MAX_PLAN_SHOTS ,
} from '../workbench/episode-plan.ts'
import { hasValidEpisodeMarkers } from '../workbench/episode-slice.ts'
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
  /**
   * 生成后把集交回外层刷新列表。
   * - 逐集落库的中途刷新传 `selectFirst:false`：只更新列表，不把用户正在审核的集切走。
   * - 全部完成时传新生成的集（不带选项）：外层选中第一集并跳到下一步。
   */
  readonly onEpisodesGenerated?: (
    episodes: readonly EpisodeRecord[],
    options?: { readonly selectFirst?: boolean; readonly jump?: boolean },
  ) => void | Promise<void>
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
  /** 发起生成时的项目：切项目后轮询仍继续（不 abort 任务），但不再把旧进度写回界面。 */
  const batchOwnerProject = useRef<string | undefined>(undefined)
  /** 批量生成：任务进度（一集完成即更新），失败集可单独重放。 */
  const [batchJob, setBatchJob] = useState<GenerationJobView | undefined>(undefined)
  const [batchRunning, setBatchRunning] = useState(false)
  const [batchReview, setBatchReview] = useState<readonly { no: number; passed: boolean; issues: readonly string[] }[]>([])
  /** 制作技能：1 主 + ≤2 增强；旧 `pipelineSkillId` 保留为单技能回落。 */
  const [skillId, setSkillId] = useWorkbenchField(api, 'pipelineSkillId')
  const [rawSkillIds, setSkillIds] = useWorkbenchField(api, 'pipelineSkillIds')
  const skillIds = rawSkillIds ?? []
  const [skills, setSkills] = useState<readonly SkillRecord[]>([])
  // 切换剧集：表单按项目保存/恢复；导入文件与剧本一起走，文件名和原文都不丢
  useEffect(() => {
    switchPipelineProject(api, projectId ?? '')
    // 切项目只清界面上的上一次生成回执/进度，不 abort 任务：
    // 后台 worker 照常跑完；回到原项目时列表刷新仍能看到已落库的集。
    batchOwnerProject.current = undefined
    setBatchJob(undefined)
    setBatchReview([])
    setNotice(undefined)
    setError(undefined)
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
        // 默认不选制作技能；不选就完全不用技能，宿主也不再自动注入任何 stage 技能。
      } catch {
        // 技能库拿不到时剧本照常生成；没有选择就不使用技能
      }
    })()
    return () => { stale = true }
  }, [api])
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
   * 把剧本写成集 → 分段 → 分镜并落库。
   * 剧本框是唯一入口：写整段剧本，或只写一句话创意（选了文本模型时由模型补全）。
   */
  const generateScript = async (): Promise<void> => {
    // 无模型弹登录；无项目/无正文直接报错。
    if (textModels.length === 0 && onNeedAuth !== undefined && !onNeedAuth()) return
    if (projectId === undefined || projectId === '') { setError(t('pipelineNeedsProject')); return }
    if (script.trim() === '') { setError(t('pipelineGenerateNeedsSource')); return }
    setError(undefined); setNotice(undefined)
    // 单一按钮统一走队列：有**规整的**「第 N 集」标记直接按标记建任务；否则先让 AI 分集。
    // 判定必须与宿主切片同一口径：零散的「5 集：灰、绿。」这类说明行也算"有标记"，
    // 但不足以切片（集号重复 / 只有一行），交给宿主会直接报错。这里用同一套强判定，
    // 切不动就落到 AI 分集，用户不用改稿。
    const hasMarkers = hasValidEpisodeMarkers(cleanScript)
    let outlines: readonly { readonly title: string }[] | undefined
    if (!hasMarkers) {
      setGeneratingScript(true)
      try {
        const result = await api.outlineEpisodes({
          projectId,
          script: cleanScript,
          ...selectedModel === undefined ? {} : { provider: selectedModel.provider, model: selectedModel.model },
          ...skillId === '' ? {} : { skillId },
        })
        if (result.episodes.length < 2) throw new Error(t('pipelineGenerateNeedsSource'))
        outlines = result.episodes.map(item => ({ title: item.title }))
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
        setGeneratingScript(false)
        return
      }
      // outline 完成，交棒给队列；队列自己管 batchRunning，这里先释放 generatingScript，
      // 否则按钮的禁用条件里 generatingScript 永远为真，队列跑完也点不了下一次。
      setGeneratingScript(false)
    }
    // 未识别到分集标记时由 AI 分集，如实告知用户分了几集，不静默拆集。
    await runBatchScript(undefined, undefined, outlines, outlines === undefined ? undefined : outlines.length)
  }

  /**
   * 后台任务进度轮询：只查状态、不跑生成。宿主侧 worker 逐集生成并落库，这里每 2 秒
   * 拉一次快照更新界面，直到没有 pending/running 或用户显式取消。
   * 轮询本身不 abort 任何东西——切 tab / 关页面时任务照跑，回来再查还是同一份状态。
   */
  const waitForWorker = async (
    jobId: string,
    onProgress: (job: GenerationJobView) => void,
    isCancelled: () => boolean,
  ): Promise<GenerationJobView | undefined> => {
    // 每 2 秒查一次；无超时上限——几十分钟的长任务也要能跑完（用户要效果）。
    // 单次轮询失败（RPC 连接瞬断）必须容忍：跳过这次继续查，绝不能因此中断整个轮询。
    // 后端 worker 不受前端连接影响，会继续跑完；中断轮询只会让界面误报 Failed to fetch
    // 并停在半路（数据里 job 其实 completed）。
    let consecutiveFailures = 0
    let lastKnown: GenerationJobView | undefined
    for (;;) {
      if (isCancelled()) return undefined
      let fresh: GenerationJobView | undefined
      try {
        fresh = await api.getGenerationJob(jobId)
        consecutiveFailures = 0
      } catch {
        consecutiveFailures += 1
        // 连续失败太多次才放弃（真断了），返回最后一个已知快照兜底，不让界面空着
        if (consecutiveFailures >= 10) return lastKnown
        await new Promise<void>(resolve => { setTimeout(resolve, 2000) })
        continue
      }
      if (fresh === undefined) return lastKnown
      lastKnown = fresh
      onProgress(fresh)
      const busy = fresh.status === 'running'
        && fresh.items.some(item => item.status === 'pending' || item.status === 'running')
      if (!busy) return fresh
      await new Promise<void>(resolve => { setTimeout(resolve, 2000) })
    }
  }

  /**
   * 两阶段批量生成：先建任务（切片），再让宿主后台 worker 逐集生成；
   * 前端只轮询状态显示进度，不再 await 长 RPC（避免连接超时 Failed to fetch）。
   * 全部完成后调 stage-review 做机械校验。
   */
  const runBatchScript = async (
    resumeJobId?: string,
    retryNo?: number,
    outlines?: readonly { readonly title: string }[],
    autoSplitCount?: number,
  ): Promise<void> => {
    if (projectId === undefined || projectId === '') { setError(t('pipelineNeedsProject')); return }
    if (script.trim() === '' && resumeJobId === undefined) { setError(t('pipelineGenerateNeedsSource')); return }
    const controller = new AbortController()
    generateAbort.current = controller
    batchOwnerProject.current = projectId
    setBatchRunning(true); setError(undefined); setNotice(undefined); setBatchReview([])
    const stillOwner = batchOwnerProject.current === projectId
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
          ...outlines === undefined ? {} : { outlines },
          // 当前选中的集：宿主只在它确实是空壳时才把第一集填进去，避免留下无用的「第0集」。
          ...props.episodeId === undefined || props.episodeId === '' ? {} : { episodeId: props.episodeId },
        })
        : (await api.getGenerationJob(resumeJobId)) ?? (() => { throw new Error(t('pipelineJobMissing')) })()
      setBatchJob(job)
      // 分集结果前置告知：AI 分集一完成就正向告诉用户分了几集，进度交给进度条，
      // 不再等到整批结束才和「尚有 N 集进行中」拼成一条像报错的提示。
      if (stillOwner && autoSplitCount !== undefined) {
        setNotice(t('pipelineAutoSplit').replace('{count}', String(autoSplitCount)))
      }
      // 模型配置：宿主 worker 会从 job 里取，这里显式带上兼容旧任务（没存模型的）。
      const modelSeparator = textModelKey.indexOf('::')
      const modelHint = modelSeparator > 0
        ? { provider: textModelKey.slice(0, modelSeparator), model: textModelKey.slice(modelSeparator + 2) }
        : {}
      let settled: GenerationJobView | undefined
      if (retryNo === undefined) {
        // 正常批量：交给宿主后台 worker 逐集跑。前端只轮询状态，不 await 长 RPC。
        // 这样切 tab / 关页面都不中断，也不会撞连接超时 Failed to fetch。
        await api.runGenerationWorkerJob({ jobId: job.id, ...modelHint })
        settled = await waitForWorker(
          job.id,
          fresh => {
            // 切项目后不再把旧任务的进度写回界面（任务照跑，不 abort）
            if (batchOwnerProject.current !== projectId) return
            setBatchJob(fresh)
            // 边产边刷集列表：宿主每集落库后这里能看到，用户可以先审已完成的集。
            if (fresh.items.some(item => item.status === 'succeeded')) {
              void api.listEpisodes(projectId).then(episodes =>
                props.onEpisodesGenerated?.(episodes, { selectFirst: false, jump: false }),
              ).catch(() => undefined)
            }
          },
          () => controller.signal.aborted,
        )
      } else {
        // 单集重放：只跑一集，短请求，保留原 step 路径（worker 的死信语义由用户显式触发）。
        // 重试结果单独提示，绝不复用整批的「批量完成」汇总——否则重试一集会让界面
        // 误报成「批量完成：成功 5 集，失败 0 集」这类与真实进度不符的旧文案。
        const fresh = await api.getGenerationJob(job.id)
        if (fresh === undefined) return
        const todo = fresh.items.find(item => item.no === retryNo && item.status === 'failed')
        if (todo === undefined) return
        const retried = await api.runGenerationJobStep({ jobId: fresh.id, retryNo, ...modelHint }, controller.signal)
        const after = await api.getGenerationJob(job.id)
        if (after !== undefined && stillOwner) setBatchJob(after)
        if (stillOwner) {
          setNotice(retried.status === 'succeeded'
            ? t('pipelineRetrySucceeded').replace('{no}', String(retried.no))
            : t('pipelineRetryFailed').replace('{no}', String(retried.no)).replace('{error}', retried.error ?? ''))
        }
        if (retried.status === 'succeeded' && stillOwner) {
          void api.listEpisodes(projectId).then(episodes =>
            props.onEpisodesGenerated?.(episodes, { selectFirst: false, jump: false }),
          ).catch(() => undefined)
        }
        return
      }
      // 用户中途取消：别再汇总成「批量完成」，否则取消提示被覆盖。
      if (controller.signal.aborted) {
        setNotice(t('pipelineGenerateCancelled'))
        return
      }
      if (settled === undefined) return
      // 切项目后仍要把富化/落库跑完（数据完整），但界面更新只给发起时的项目。
      if (stillOwner) setBatchJob(settled)
      const failed = settled.items.filter(item => item.status === 'failed').length
      const done = settled.items.filter(item => item.status === 'succeeded').length
      if (done > 0) {
        const review = await api.reviewGenerationJob(job.id)
        if (stillOwner) setBatchReview(review)
        // 完成时交给外层选中「本次新生成的第一集」。只传本次生成的集——
        // 若传整份列表，父组件取 created[0] 会拿到旧的空「第 0 集」（用户截图的问题）。
        try {
          const all = await api.listEpisodes(projectId)
          const generatedIds = new Set(settled.items
            .filter(item => item.status === 'succeeded' && item.episodeId !== undefined)
            .map(item => item.episodeId!))
          const generated = all.filter(episode => generatedIds.has(episode.id))
          await props.onEpisodesGenerated?.(generated.length > 0 ? generated : all)
        } catch {
          // 刷新失败不影响「成功 N 集」的反馈，用户手动切项目也能看到已落库的数据
        }
      }
      // 资产富化放在队列完成后单独调：它要打多次模型，放在建任务里会拖垮 RPC。
      // 此时集已落库，enrich-assets 能建角色/场景/服装资源并给分镜补引用；失败只记提示。
      const enrichWarnings: string[] = [...(settled.warnings ?? [])]
      let linkedShots = 0
      let enrichFailed = false
      if (done > 0 && job.provider !== undefined && job.model !== undefined) {
        const ids = settled.items
          .filter(item => item.status === 'succeeded' && item.episodeId !== undefined)
          .map(item => item.episodeId!)
        if (ids.length > 0) {
          try {
            const enriched = await api.enrichEpisodeAssets({
              projectId, episodeIds: ids, provider: job.provider, model: job.model,
              ...skillId === '' ? {} : { skillId },
            }, controller.signal)
            enrichWarnings.push(...enriched.warnings)
            linkedShots = enriched.linkedShots
          } catch (cause) {
            if (controller.signal.aborted) throw cause
            enrichFailed = true
            enrichWarnings.push(t('pipelineEnrichFailed').replace('{cause}', cause instanceof Error ? cause.message : String(cause)))
          }
          // 关键：最终列表刷新要在「完成」前进行，让镜头卡片带上引用。
          // 但刷新失败不能当成生成失败——数据已落库，只是界面没刷到；
          // 否则这里抛出的 Failed to fetch 会冒泡到外层 catch，把已成功的生成误报成失败。
          try {
            const refreshed = await api.listEpisodes(projectId)
            await props.onEpisodesGenerated?.(refreshed, { selectFirst: false, jump: false })
          } catch {
            enrichWarnings.push(t('pipelineRefreshFailedNotice'))
          }
        }
      }
      // 只有整批全部终态（无 pending / running）才称「批量完成」，避免半途旧汇总误导用户
      const unfinished = settled.items.filter(item => item.status === 'pending' || item.status === 'running').length
      const summary = unfinished > 0
        ? t('pipelineBatchDonePartial').replace('{done}', String(done)).replace('{failed}', String(failed)).replace('{unfinished}', String(unfinished))
        : t('pipelineBatchDoneSummary').replace('{done}', String(done)).replace('{failed}', String(failed))
      // 如实报数：引用补了几镜一眼可见；富化失败不假装完成。
      const refsNote = enrichFailed
        ? t('pipelineRefsNotLinked')
        : linkedShots > 0 ? t('pipelineRefsLinked').replace('{n}', String(linkedShots)) : t('pipelineRefsNoNeed')
      // 个别集有块按规则补齐时，把「第 N 集…」如实并进收尾提示（不静默降级）。
      const degradedNotes = settled.items
        .filter(item => item.warning !== undefined && item.warning !== '')
        .map(item => item.warning!.replace(/^\[局部降级\]\s*/u, ''))
      // 分集说明已在开跑时前置告知，收尾只报生成结果与引用，不再和进度拼成一条像报错的提示。
      if (stillOwner) setNotice([summary, refsNote, ...degradedNotes, ...enrichWarnings].join('；'))
    } catch (cause) {
      if (controller.signal.aborted && batchOwnerProject.current === projectId) setNotice(t('pipelineGenerateCancelled'))
      else setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      generateAbort.current = undefined
      setBatchRunning(false)
    }
  }

  /**
   * 断点续跑：刷新 / 重开页面后把宿主仍在后台跑的批量任务接回进度。
   *
   * 宿主 worker 是秒回 ack 的异步循环（切 tab / 关页面也不中断），但刷新后前端不知道
   * 有这条 job——看不到进度、没有停止 / 重试入口。这里挂载时用 `jobs/list` 找回进行中的
   * job，复用 `runBatchScript` 的 resume 分支（幂等重启 worker + 轮询 + 收尾），不重复生成。
   *
   * 只在首次挂载恢复一次：切项目来回维持现状（旧轮询继续后台跑，不 abort 宿主任务），
   * 避免 abort 旧轮询闪「已取消」提示。已收敛成 completed 的 job 不接回——worker 已停，
   * 旧回执不该再弹出来。
   */
  const runBatchScriptRef = useRef(runBatchScript)
  runBatchScriptRef.current = runBatchScript
  const restoredOnMount = useRef(false)
  useEffect(() => {
    if (restoredOnMount.current || projectId === undefined || projectId === '') return
    let stale = false
    void (async () => {
      try {
        const jobs = await api.listGenerationJobs(projectId)
        if (stale) return
        const active = jobs.find(job =>
          job.status === 'running'
          && job.items.some(item => item.status === 'pending' || item.status === 'running'))
        if (active === undefined || stale) return
        // 用户已经在这场里点了生成（自己那次会接管），别抢。
        if (generateAbort.current !== undefined) return
        restoredOnMount.current = true
        await runBatchScriptRef.current(active.id)
      } catch {
        // 恢复失败只当没有可续任务：列表刷新仍能看到已落库的集，不打扰用户。
      }
    })()
    return () => { stale = true }
  }, [api, projectId])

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
                  <option value="">{t('quickSkillNone')}</option>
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
            disabled={!canGenerate || batchRunning || generatingScript}
            onClick={() => { void generateScript() }}
          >
            <Icon name="sparkles" size={13} />
            {batchRunning || generatingScript ? t('pipelineGeneratingScript') : t('pipelineGenerate')}
          </button>
          {/* 按钮禁用时说明原因：没选项目就没法落库，静态提示优于让用户点了没反应。 */}
          {projectId === undefined || projectId === ''
            ? <span className="iv-meta" data-pipeline-no-project="true">{t('pipelineNeedsProject')}</span>
            : null}
          {batchJob === undefined ? null : (
            <>
              <span className="iv-meta" data-pipeline-batch-progress="true" role="progressbar">
                {t('pipelineBatchProgress')
                  .replace('{done}', String(batchJob.items.filter(item => item.status === 'succeeded').length))
                  .replace('{total}', String(batchJob.slices.length))
                  .replace('{failed}', String(batchJob.items.filter(item => item.status === 'failed').length))}
              </span>
              {batchRunning ? (
                <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm" data-pipeline-batch-cancel="true"
                  onClick={() => {
                    // 显式取消才停任务：abort 前端轮询 + 通知宿主 worker 停（它每步前查 job.status）。
                    generateAbort.current?.abort()
                    if (batchJob !== undefined) void api.stopGenerationJob(batchJob.id).catch(() => undefined)
                  }}>
                  {t('pipelineGenerateCancel')}
                </button>
              ) : null}
              {batchJob.items.some(item => item.status === 'failed') ? (
                <>
                  <span className="iv-meta" data-pipeline-batch-failure="true"
                    title={batchJob.items.find(item => item.status === 'failed')?.error}>
                    {t('pipelineBatchFailure')
                      .replace('{no}', String(batchJob.items.find(item => item.status === 'failed')?.no ?? ''))
                      .replace('{error}', batchJob.items.find(item => item.status === 'failed')?.error ?? '')}
                  </span>
                  <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm" data-pipeline-batch-resume="true"
                    onClick={() => {
                      const failed = batchJob.items.find(item => item.status === 'failed')
                      if (failed !== undefined) void runBatchScript(batchJob.id, failed.no)
                    }}>
                    {t('pipelinePlanRetry')}
                  </button>
                </>
              ) : null}
              {batchReview.length > 0 ? (
                <span className="iv-meta" data-pipeline-batch-review="true">
                  {t('pipelineBatchReview').replace('{failed}', String(batchReview.filter(review => !review.passed).length))}
                </span>
              ) : null}
            </>
          )}
        </div>
        {error === undefined ? null : <p className="iv-err" data-pipeline-error="true">{error}</p>}
        {notice === undefined ? null : <p className="iv-meta" data-pipeline-notice="true">{notice}</p>}
      </div>
    </div>
  )
}
