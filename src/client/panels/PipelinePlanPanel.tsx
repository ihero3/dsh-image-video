/**
 * 对话式一键成片计划卡（`P0-2`）。
 *
 * 边界很硬：**生成计划不花钱、执行必须点确认**。计划复用已有的 `pipelines/compose`
 * （零花费），执行复用 `runWorkflow(workflowId)`——不重新 compose，避免同一份剧本被
 * 编排两次、用户以为只确认了一次。账本/续跑复用 `listRuns` + `retryRun`，不新增端点。
 *
 * 自然语言只解析明确写出的参数（见 `workbench/pipeline-intent.ts`）；模型与参考视频不猜。
 */
import { useEffect, useState } from 'react'
import type { WorkbenchApi, PipelineResult } from '../api.ts'
import type { WorkflowRunRecord } from '../../workbench/workflow.ts'
import type { PipelineMode, PipelineShot } from '../../workbench/pipeline.ts'
import { planPipelineDelivery } from '../../workbench/pipeline-delivery.ts'
import type { WorkbenchLocaleKey } from '../locales.ts'
import { estimatePipelineBudget, parsePipelineIntent } from '../../workbench/pipeline-intent.ts'

export interface PipelinePlanPanelProps {
  readonly api: WorkbenchApi
  readonly t: (key: WorkbenchLocaleKey) => string
  readonly projectId: string | undefined
  /** 剧本卡里的正文（ Skill token 已剥离后的干净文本）。 */
  readonly script: string
  readonly onNotice: (text: string, tone: 'info' | 'error') => void
}

/** 可编辑的四项：全部来自解析结果或宿主默认，界面不擅自填模型。 */
interface PlanParams {
  readonly mode: PipelineMode
  readonly ratio: string
  readonly shots: number | undefined
  readonly duration: number | undefined
}

const MODES: readonly PipelineMode[] = ['image-to-video', 'text-to-video', 'video-to-video']
const RATIOS: readonly string[] = ['9:16', '16:9', '1:1', '3:4', '4:3']

/** 一次运行里真正失败的节点；按 id 去重，送给 `workflows/run` 的 `only`。 */
function failedNodeIds(run: WorkflowRunRecord): readonly string[] {
  return [...new Set(run.nodeRuns.filter(node => node.status === 'failed').map(node => node.nodeId))]
}

/** 旧宿主没回传 `shotDetails` 时按镜数补一份，供铺轨阶段拿时长；不猜提示词。 */
function fallbackShots(
  plan: PipelineResult,
  t: (key: WorkbenchLocaleKey) => string,
): readonly PipelineShot[] {
  return plan.shotDetails ?? Array.from({ length: plan.shots }, (_, index) => ({
    index: index + 1,
    shot: t('pipelineFallbackShot').replace('{n}', String(index + 1)),
    duration: 6,
    imagePrompt: '',
    videoPrompt: '',
  }))
}

export function PipelinePlanPanel(props: PipelinePlanPanelProps) {
  const { api, t, projectId, script, onNotice } = props
  const [request, setRequest] = useState('')
  const [params, setParams] = useState<PlanParams | undefined>(undefined)
  const [recognized, setRecognized] = useState<readonly string[]>([])
  const [notes, setNotes] = useState<readonly string[]>([])
  const [plan, setPlan] = useState<PipelineResult | undefined>(undefined)
  const [runs, setRuns] = useState<readonly WorkflowRunRecord[]>([])
  const [composing, setComposing] = useState(false)
  const [executing, setExecuting] = useState(false)
  const [delivering, setDelivering] = useState(false)
  const [delivered, setDelivered] = useState<{
    readonly timelineId: string
    readonly renderId: string
    readonly attached: number
    readonly missingShots: readonly number[]
  } | undefined>(undefined)

  /** 换剧集时旧计划和旧运行记录不再属于当前项目，全部清掉。 */
  useEffect(() => {
    setPlan(undefined)
    setRuns([])
    setParams(undefined)
    setDelivered(undefined)
  }, [projectId])

  const compose = async (): Promise<void> => {
    if (projectId === undefined || projectId === '') return
    if (script.trim() === '') { onNotice(t('pipelinePlanNoScript'), 'error'); return }
    setComposing(true)
    setPlan(undefined)
    setDelivered(undefined)
    try {
      // 第一次点「生成计划」按原话解析；之后用户改了参数就按改后的值重排计划。
      const parsed = params === undefined
        ? parsePipelineIntent(request, script)
        : undefined
      const options = parsed?.options ?? params
      const nextParams: PlanParams = {
        mode: options?.mode ?? 'image-to-video',
        ratio: typeof options?.ratio === 'string' ? options.ratio : '16:9',
        shots: typeof options?.shots === 'number' ? options.shots : undefined,
        duration: typeof options?.duration === 'number' ? options.duration : undefined,
      }
      const result = await api.composePipeline({
        projectId,
        script,
        ...nextParams.mode === 'image-to-video' ? {} : { mode: nextParams.mode },
        ...nextParams.ratio === '16:9' ? {} : { ratio: nextParams.ratio },
        ...nextParams.shots === undefined ? {} : { shots: nextParams.shots },
        ...nextParams.duration === undefined ? {} : { duration: nextParams.duration },
      })
      setParams(nextParams)
      setRecognized(parsed?.recognized ?? [])
      setNotes(parsed?.notes ?? [])
      setPlan(result)
      setRuns(await api.listRuns(projectId, result.workflowId))
    } catch (error) {
      onNotice(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setComposing(false)
    }
  }

  const execute = async (): Promise<void> => {
    if (plan === undefined || projectId === undefined) return
    setExecuting(true)
    setDelivered(undefined)
    try {
      // 跑已保存的那张图：不重新 compose，也就不会因二次编排多扣一次拆解费用。
      await api.runWorkflow(plan.workflowId)
      setRuns(await api.listRuns(projectId, plan.workflowId))
      onNotice(t('pipelinePlanDone'), 'info')
    } catch (error) {
      onNotice(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setExecuting(false)
    }
  }

  const retry = async (runId: string): Promise<void> => {
    if (plan === undefined || projectId === undefined) return
    try {
      await api.retryRun(runId)
      setRuns(await api.listRuns(projectId, plan.workflowId))
    } catch (error) {
      onNotice(error instanceof Error ? error.message : String(error), 'error')
    }
  }

  /** `run.only + exactOnly`：只重跑失败节点，不连带下游；与 `retryRun` 的两档语义分开。 */
  const resumeExact = async (run: WorkflowRunRecord): Promise<void> => {
    if (plan === undefined || projectId === undefined) return
    const only = failedNodeIds(run)
    if (only.length === 0) return
    setExecuting(true)
    try {
      await api.runWorkflow(plan.workflowId, only, true)
      setRuns(await api.listRuns(projectId, plan.workflowId))
      onNotice(t('pipelinePlanDone'), 'info')
    } catch (error) {
      onNotice(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setExecuting(false)
    }
  }

  /**
   * `P0-2` 交付段：把成功运行的视频产物按镜号铺成时间轴，再起本地渲染。
   * 两步都走既有端点（`timelines/save` + `timelines/render`），不新增编排端点；
   * 渲染是本机 ffmpeg，不产生额外模型费用，但仍需用户显式确认才执行。
   */
  const deliver = async (): Promise<void> => {
    if (plan === undefined || projectId === undefined || projectId === '') return
    const next = planPipelineDelivery({ shots: fallbackShots(plan, t), runs })
    if (next.attached === 0) { onNotice(t('pipelinePlanDeliverNoOutput'), 'error'); return }
    setDelivering(true)
    try {
      const timeline = await api.saveTimeline({
        projectId,
        name: t('pipelineDeliverName').replace('{name}', plan.name),
        tracks: next.tracks,
      })
      const render = await api.renderTimeline(timeline.id, projectId)
      setDelivered({
        timelineId: timeline.id, renderId: render.id,
        attached: next.attached, missingShots: next.missingShots,
      })
      onNotice(t('pipelinePlanDeliverDone'), 'info')
    } catch (error) {
      onNotice(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setDelivering(false)
    }
  }

  const budget = estimatePipelineBudget(params?.mode, plan?.shots ?? 0)
  const delivery = plan === undefined ? undefined : planPipelineDelivery({ shots: fallbackShots(plan, t), runs })

  return (
    <details className="iv-plan-details" data-pipeline-plan-details="true">
      <summary className="iv-plan-summary" data-pipeline-plan-toggle="true">{t('pipelinePlanOpen')}</summary>
      <p className="iv-meta">{t('pipelinePlanHint')}</p>
      <label className="iv-plan-field">
        {t('pipelinePlanRequest')}
        <textarea
          className="iv-input"
          rows={2}
          data-pipeline-intent-input="true"
          value={request}
          onChange={event => setRequest(event.target.value)}
          placeholder={t('pipelinePlanRequestPlaceholder')}
        />
      </label>
      <div className="iv-plan-row">
        <button
          type="button"
          className="iv-btn iv-btn--sm"
          data-pipeline-intent-compose="true"
          disabled={composing || projectId === undefined || projectId === ''}
          onClick={() => { void compose() }}
        >
          {composing ? t('pipelinePlanComposing') : t('pipelinePlanCompose')}
        </button>
        {projectId === undefined || projectId === '' ? <span className="iv-meta">{t('pipelineNeedsProject')}</span> : null}
      </div>

      {recognized.length === 0 && notes.length === 0 ? null : (
        <div className="iv-plan-notes" data-pipeline-intent-notes="true">
          {recognized.length === 0 ? null : (
            <p className="iv-meta" data-pipeline-intent-recognized="true">
              {t('pipelinePlanRecognized')}：{recognized.join(' · ')}
            </p>
          )}
          {notes.map(note => <p className="iv-meta" key={note}>{note}</p>)}
        </div>
      )}

      {params === undefined ? null : (
        <div className="iv-plan-fields" data-pipeline-intent-params="true">
          <label className="iv-plan-field">
            {t('pipelinePlanMode')}
            <select
              className="iv-input"
              data-pipeline-intent-mode="true"
              value={params.mode}
              onChange={event => { setParams({ ...params, mode: event.target.value as PipelineMode }); setPlan(undefined) }}
            >
              {MODES.map(mode => <option key={mode} value={mode}>{mode}</option>)}
            </select>
          </label>
          <label className="iv-plan-field">
            {t('pipelinePlanRatio')}
            <select
              className="iv-input"
              data-pipeline-intent-ratio="true"
              value={params.ratio}
              onChange={event => { setParams({ ...params, ratio: event.target.value }); setPlan(undefined) }}
            >
              {RATIOS.map(ratio => <option key={ratio} value={ratio}>{ratio}</option>)}
            </select>
          </label>
          <label className="iv-plan-field">
            {t('pipelinePlanShotsCount')}
            <input
              className="iv-input iv-sc-num"
              data-pipeline-intent-shots="true"
              type="number" min={1} max={60}
              value={params.shots ?? ''}
              onChange={event => {
                const value = event.target.value.trim()
                setParams({ ...params, shots: value === '' ? undefined : Number(value) })
                setPlan(undefined)
              }}
            />
          </label>
          <label className="iv-plan-field">
            {t('pipelinePlanDuration')}
            <input
              className="iv-input iv-sc-num"
              data-pipeline-intent-duration="true"
              type="number" min={1} max={30}
              value={params.duration ?? ''}
              onChange={event => {
                const value = event.target.value.trim()
                setParams({ ...params, duration: value === '' ? undefined : Number(value) })
                setPlan(undefined)
              }}
            />
          </label>
        </div>
      )}

      {plan === undefined ? null : (
        <div className="iv-plan-result" data-pipeline-intent-plan="true">
          <p className="iv-meta" data-pipeline-intent-summary="true">
            {plan.name} · {plan.shots} {t('segmentShotUnit')} · {plan.nodes}
          </p>
          <p className="iv-meta" data-pipeline-intent-budget="true">
            {t('pipelinePlanBudget')
              .replace('{n}', String(budget.totalCalls))
              .replace('{i}', String(budget.imageCalls))
              .replace('{v}', String(budget.videoCalls))}
          </p>
          {plan.warnings.length === 0 && plan.missingResources.length === 0 ? null : (
            <p className="iv-meta" data-pipeline-intent-warnings="true">
              {t('pipelinePlanWarnings')}：{[...plan.warnings, ...plan.missingResources].join(' · ')}
            </p>
          )}
          <button
            type="button"
            className="iv-btn iv-btn--cta iv-btn--sm"
            data-pipeline-intent-run="true"
            disabled={executing}
            onClick={() => { void execute() }}
          >
            {executing ? t('pipelinePlanRunning') : t('pipelinePlanConfirm')}
          </button>
        </div>
      )}

      {runs.length === 0 ? null : (
        <div className="iv-plan-runs" data-pipeline-intent-runs="true">
          <p className="iv-meta">{t('pipelinePlanRuns')}</p>
          {runs.map(run => {
            const only = failedNodeIds(run)
            return (
              <p className="iv-meta" key={run.id} data-pipeline-intent-run={run.id}>
                {run.status} · {run.id}
                {run.status === 'failed' && only.length > 0 ? (
                  <span className="iv-plan-run-actions" data-pipeline-intent-run-actions={run.id}>
                    <button type="button" className="iv-btn iv-btn--sm" data-pipeline-intent-retry={run.id}
                      onClick={() => { void retry(run.id) }}>{t('pipelinePlanRetry')}</button>
                    <button type="button" className="iv-btn iv-btn--sm" data-pipeline-intent-resume-exact={run.id}
                      disabled={executing}
                      onClick={() => { void resumeExact(run) }}>{t('pipelinePlanResumeExact')}</button>
                  </span>
                ) : null}
              </p>
            )
          })}
        </div>
      )}

      {plan === undefined || runs.length === 0 ? null : (
        <div className="iv-plan-run-actions" data-pipeline-intent-delivery="true">
          <button
            type="button"
            className="iv-btn iv-btn--sm"
            data-pipeline-intent-deliver="true"
            title={delivery?.attached === 0 ? t('pipelinePlanDeliverNoOutput') : t('pipelinePlanDeliver')}
            disabled={delivering || (delivery?.attached ?? 0) === 0}
            onClick={() => { void deliver() }}
          >
            {delivering ? t('pipelinePlanDelivering') : t('pipelinePlanDeliver')}
          </button>
          {delivery === undefined || delivery.missingShots.length === 0 ? null : (
            <span className="iv-meta" data-pipeline-intent-deliver-missing="true">
              {t('pipelinePlanDeliverMissing').replace('{n}', String(delivery.missingShots.length))}
              {' '}{delivery.missingShots.join('、')}
            </span>
          )}
          {delivered === undefined ? null : (
            <span className="iv-meta" data-pipeline-intent-delivered={delivered.timelineId}>
              {t('pipelinePlanDelivered')
                .replace('{id}', delivered.timelineId)
                .replace('{n}', String(delivered.attached))}
              {' · '}{delivered.renderId}
            </span>
          )}
        </div>
      )}
    </details>
  )
}
