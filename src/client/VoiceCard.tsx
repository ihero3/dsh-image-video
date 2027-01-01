/**
 * 配音卡片（`P0-1` 应用层 + `P0-3` 逐行串联）：把**分镜台词**变成逐行配音，并铺进时间轴音频轨。
 *
 * 四层信息，逐层加深，任何一层都不会假装成功：
 * 1. 计划（句数 / 字数 / 估算时长 / 逐句提醒）——零花费、只读，直接从镜头算出；
 * 2. 合成（每行一个独立状态机：待合成 → 合成中 → 成功 / 失败）——**某行失败只标该行**，
 *    已成功的行保留，可单行重试；长句自动改走异步端点（同一 `task_id` 只查不重提）；
 * 3. 入轨（成功后一键铺进音频轨，音频起点对齐该镜画面片段）；
 * 4. 失败（凭证缺失、网关拒绝、超时）——显示可操作原因，绝不写「已完成」。
 *
 * 为什么按**分镜台词**而不是字幕轨：分镜表的「对白」是创作源头，字幕轨常常是后来才补的；
 * 逐行配音的验收点就是「3 句台词失败 1 句时只标该行」，只有逐行状态机才能表达这一点。
 * 旧的「字幕轨 → 配音计划」入口（`voice/plan`）仍保留为兼容路径，见 {@link VoiceCardProps.timelineId}。
 *
 * @module dsh-image-video/client/VoiceCard
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { SpeechAudioView, VoiceStatus, WorkbenchApi } from './api.ts'
import { Icon } from './icons.tsx'
import type { WorkbenchLocaleKey } from './locales.ts'
import type { VoiceCard as VoiceCardModel } from './workbench-store.ts'
import type { ShotRecord } from '../workbench/episodes.ts'
import type { TimelineRecord } from '../workbench/timeline.ts'
import { planDubLines, type DubLine, type DubLinePlan } from '../workbench/dub-lines.ts'
import { overdubOverflowMs, planDubAudioTrack, videoStartsByShot } from '../workbench/audio-track.ts'

/** 一行的合成状态。 */
export type DubLineState = 'pending' | 'running' | 'done' | 'failed'

/** 卡片 props。 */
export interface VoiceCardProps {
  readonly api: WorkbenchApi
  readonly t: (key: WorkbenchLocaleKey) => string
  /** 当前集的分镜镜头（逐行配音的来源）。 */
  readonly shots?: readonly ShotRecord[]
  /** 音色卡：按说话人名匹配到音色后，该行直接用这张卡的音色/语速/音调/情感。 */
  readonly voiceCards?: readonly VoiceCardModel[]
  /** 当前时间轴（铺音频轨用）；没有时间轴时入轨按钮禁用并说明原因。 */
  readonly timeline?: TimelineRecord
  /**
   * 入轨成功后把新轨道交回工作台落库，返回值用于提示。
   * 第二个参数是域层算好的计数（新增/因重复跳过），落库方原样回传即可，不必重算。
   */
  readonly onTimelineTracks?: (
    tracks: TimelineRecord['tracks'],
    counts: { readonly added: number, readonly skipped: number },
  ) => Promise<{ readonly added: number, readonly skipped: number } | undefined>
  /** 兼容旧入口：只给时间轴 id 时仍可用 `voice/plan`（字幕轨口径）。 */
  readonly timelineId?: string
  /** 提示出口；不传时卡片内就地显示错误。 */
  readonly onNotice?: (text: string, tone: 'info' | 'error') => void
}

/** 异步任务轮询间隔（与宿主默认一致）。 */
const ASYNC_POLL_MS = 2_000
/** 异步任务轮询整体超时。 */
const ASYNC_TIMEOUT_MS = 5 * 60 * 1000

/**
 * outputs 下的绝对路径 → 同源只读地址（`/outputs/<文件名>`，见 media-route.ts）。
 * 路径一律 `split(/[\\/]/)` 取 basename：宿主在 Windows 给反斜杠。
 * @param path - 宿主返回的本地绝对路径。
 * @returns 浏览器可直接播放的地址。
 */
function audioSrc(path: string): string {
  const name = path.split(/[\\/]/u).pop() ?? path
  return `/outputs/${encodeURIComponent(name)}`
}

/** 一行的运行时（合成结果或失败原因）。 */
interface LineRuntime {
  readonly state: DubLineState
  readonly audio?: SpeechAudioView
  readonly error?: string
}

/** 说话人 → 音色卡：先按名字精确匹配，再按去掉空白的包含关系兜底。 */
function voiceCardFor(speaker: string | undefined, cards: readonly VoiceCardModel[]): VoiceCardModel | undefined {
  if (speaker === undefined || speaker.trim() === '') return undefined
  const name = speaker.trim()
  const exact = cards.find(card => card.name.trim() === name)
  if (exact !== undefined) return exact
  return cards.find(card => card.name.trim() !== '' && (name.includes(card.name.trim()) || card.name.trim().includes(name)))
}

/**
 * 配音卡片。
 * @param props - 见 {@link VoiceCardProps}。
 * @returns 状态行 + 逐行配音列表 + 入轨入口。
 */
export function VoiceCard(props: VoiceCardProps) {
  const { api, t, shots = [], voiceCards = [], timeline, onTimelineTracks, timelineId, onNotice } = props
  const [status, setStatus] = useState<VoiceStatus | undefined>(undefined)
  /** 全局音色（说话人匹配不到音色卡时用）。 */
  const [voiceId, setVoiceId] = useState('')
  const [runtime, setRuntime] = useState<Readonly<Record<string, LineRuntime>>>({})
  const [runningAll, setRunningAll] = useState(false)
  const [sending, setSending] = useState(false)
  const [timelineNote, setTimelineNote] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  /** 事件/异步回调里读最新状态，避免闭包读到旧的 runtime。 */
  const runtimeRef = useRef<Readonly<Record<string, LineRuntime>>>({})
  const runningRef = useRef(false)

  const update = (next: Readonly<Record<string, LineRuntime>>): void => {
    runtimeRef.current = next
    setRuntime(next)
  }
  const patchLine = (id: string, value: LineRuntime): void => {
    update({ ...runtimeRef.current, [id]: value })
  }

  useEffect(() => {
    // 旧宿主/测试替身可能没有这个端点：拿不到状态就不显示，绝不让整个时间轴面板崩
    if (typeof api.voiceStatus !== 'function') return
    let cancelled = false
    void api.voiceStatus()
      .then(value => { if (!cancelled) setStatus(value) })
      .catch(() => { /* 状态拉不到不影响计划 */ })
    return () => { cancelled = true }
  }, [api])

  const plan = useMemo<DubLinePlan>(() => planDubLines(shots), [shots])

  /** 换集后旧行的运行时全部失效（行 id 里带 shotId，但同一 shotId 的文本可能已改）。 */
  useEffect(() => {
    update({})
    setTimelineNote(undefined)
    setError(undefined)
  }, [shots])

  const entries = plan.lines
  const doneCount = entries.filter(line => runtime[line.id]?.state === 'done').length
  const failedEntries = entries.filter(line => runtime[line.id]?.state === 'failed' && runtime[line.id]?.error !== undefined)
  const available = status?.available === true

  /**
   * 合成一句：超过异步阈值时走宿主长文本入口。
   *
   * 新宿主把「提交 + 轮询到落盘」整段放在后台任务里（`voice/synthesize-wait`），
   * 页面切走/刷新都不影响它继续跑；老宿主没有该端点的，仍回落到「提交 task_id
   * + 客户端轮询」的旧路径，行为不变。
   */
  async function synthesizeLine(line: DubLine, card: VoiceCardModel | undefined): Promise<SpeechAudioView> {
    const chosenVoice = card?.voiceId.trim() ?? ''
    const input = {
      text: line.text,
      ...chosenVoice !== '' ? { voiceId: chosenVoice } : voiceId.trim() === '' ? {} : { voiceId: voiceId.trim() },
      ...card === undefined ? {} : { speed: card.speed, pitch: card.pitch },
      ...card === undefined || card.emotion.trim() === '' ? {} : { instruction: card.emotion.trim() },
    }
    const threshold = status?.asyncThresholdChars ?? 0
    const wantsAsync = threshold > 0 && [...line.text].length > threshold && typeof api.voiceSubmitAsync === 'function'
    if (!wantsAsync) {
      return (await api.voiceSynthesize(input)).audio
    }
    if (typeof api.voiceSynthesizeWait === 'function') {
      return (await api.voiceSynthesizeWait(input)).audio
    }
    let task = (await api.voiceSubmitAsync(input)).task
    const deadline = Date.now() + ASYNC_TIMEOUT_MS
    while (task.status === 'submitted' || task.status === 'running') {
      if (Date.now() > deadline) {
        throw new Error(t('voiceLongTaskTimeout').replace('{taskId}', task.taskId))
      }
      await new Promise<void>(resolve => { setTimeout(resolve, ASYNC_POLL_MS) })
      task = (await api.voiceAsyncStatus({ taskId: task.taskId, text: line.text })).task
    }
    if (task.status !== 'succeeded' || task.audio === undefined) {
      throw new Error(task.error ?? t('voiceTaskStatus').replace('{status}', task.status))
    }
    return task.audio
  }

  /** 单行合成：失败只写这一行（含原因），不抛出、不影响其他行。 */
  async function runLine(line: DubLine): Promise<boolean> {
    patchLine(line.id, { state: 'running' })
    try {
      const audio = await synthesizeLine(line, voiceCardFor(line.speaker, voiceCards))
      patchLine(line.id, { state: 'done', audio })
      return true
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      patchLine(line.id, { state: 'failed', error: message })
      return false
    }
  }

  /** 批量合成：已成功的行跳过（重跑不会重复扣费），失败的行重新尝试。 */
  async function runAll(targets: readonly DubLine[]): Promise<void> {
    if (targets.length === 0 || runningRef.current) return
    // 已成功的不再请求：批量按钮可以反复点，不该每次都重新扣一遍费
    const todo = targets.filter(line => runtimeRef.current[line.id]?.state !== 'done')
    if (todo.length === 0) return
    runningRef.current = true
    setRunningAll(true)
    setError(undefined)
    try {
      let lastDone = 0
      for (const line of todo) {
        // 逐行顺序执行：网关并发上限低，且顺序结果一眼能对上分镜顺序
        if (await runLine(line)) lastDone += 1
      }
      const failed = todo.length - lastDone
      if (lastDone > 0 && failed === 0) {
        onNotice?.(t('dubAllDone').replace('{done}', String(lastDone)).replace('{total}', String(todo.length)), 'info')
      } else if (lastDone > 0) {
        // 部分失败：已经成功的句子保留，失败的行在列表里就地标注
        onNotice?.(t('dubPartialFailed').replace('{done}', String(lastDone)).replace('{total}', String(todo.length)), 'error')
      }
    } finally {
      runningRef.current = false
      setRunningAll(false)
    }
  }

  /** 把已成功的行铺进音频轨：起点对齐画面片段，重复点击不堆副本。 */
  async function sendToTimeline(): Promise<void> {
    if (timeline === undefined || onTimelineTracks === undefined) return
    const audios = entries.flatMap(line => {
      const audio = runtimeRef.current[line.id]?.audio
      if (audio === undefined) return []
      return [{ shotId: line.shotId, path: audio.audioPath, durationMs: audio.durationMs }]
    })
    if (audios.length === 0) return
    setSending(true)
    setError(undefined)
    try {
      const slotMs: Record<string, number | undefined> = {}
      for (const line of entries) slotMs[line.shotId] = line.slotMs
      const planned = planDubAudioTrack({
        tracks: timeline.tracks,
        audios,
        videoStartByShot: videoStartsByShot(timeline.tracks),
        shotSlotMs: slotMs,
      })
      if (planned.added === 0) {
        setTimelineNote(t('dubToTimelineSkipped').replace('{n}', String(planned.skipped)))
        return
      }
      const saved = await onTimelineTracks(planned.tracks, { added: planned.added, skipped: planned.skipped })
      if (saved === undefined) return
      const overflow = overdubOverflowMs(planned.tracks)
      setTimelineNote([
        t('dubToTimelineDone').replace('{n}', String(saved.added)),
        ...saved.skipped > 0 ? [t('dubToTimelineSkipped').replace('{n}', String(saved.skipped))] : [],
        ...overflow > 0 ? [t('dubOverflow').replace('{s}', (overflow / 1000).toFixed(1))] : [],
      ].join(' · '))
      onNotice?.(t('dubToTimelineDone').replace('{n}', String(saved.added)), 'info')
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      setError(message)
      onNotice?.(message, 'error')
    } finally {
      setSending(false)
    }
  }

  const voices = status?.voices ?? []
  const canUseShots = typeof api.voiceSynthesize === 'function'

  return (
    <div className="iv-card" data-voice-card="true">
      <div className="iv-card-head">
        <Icon name="music" size={13} />
        <strong>{t('voiceTitle')}</strong>
        <span className={`iv-chip${available ? ' iv-chip--ok' : ' iv-chip--err'}`} data-voice-status={available ? 'ready' : 'unavailable'}>
          {available ? (status?.provider ?? 'tts') : t('voiceNotReady')}
        </span>
      </div>
      <div className="iv-card-body iv-dub-body">
        <span className="iv-meta">{t('dubLinesHint')}</span>
        {available ? null : <span className="iv-meta" data-voice-reason={status?.reason ?? ''}>{status?.reason ?? ''}</span>}

        <div className="iv-dub-toolbar">
          <label className="iv-sb-field iv-dub-global-voice">
            <span className="iv-meta">{t('voiceVoice')}</span>
            <select
              className="iv-select iv-select--sm"
              data-voice-select="true"
              value={voiceId}
              onChange={event => { setVoiceId(event.target.value) }}
            >
              <option value="">{t('voiceDefaultVoice')}</option>
              {voices.map(voice => (
                <option key={voice.id} value={voice.id}>
                  {voice.name}{voice.kind === 'clone' ? ` · ${t('voiceCloneTag')}` : ''}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="iv-btn iv-btn--acc iv-btn--sm"
            data-voice-generate="true"
            disabled={!available || !canUseShots || runningAll || entries.length === 0}
            title={available ? (entries.length === 0 ? t('dubLinesEmpty') : undefined) : (status?.reason ?? t('voiceNotReady'))}
            onClick={() => { void runAll(entries) }}
          >
            <Icon name="sparkles" size={12} />
            {runningAll
              ? t('dubAllRunning').replace('{done}', String(doneCount)).replace('{total}', String(entries.length))
              : entries.length === 0 ? t('dubAllSource') : `${t('dubAllSource')} · ${entries.length}`}
          </button>
          {failedEntries.length === 0
            ? null
            : (
              <button
                type="button"
                className="iv-btn iv-btn--ghost iv-btn--sm"
                data-dub-retry-failed="true"
                disabled={!available || runningAll}
                onClick={() => { void runAll(failedEntries) }}
              >
                <Icon name="refresh" size={12} />{t('dubRetryFailed')}
              </button>
            )}
        </div>

        {entries.length === 0
          ? <div className="iv-empty" data-dub-empty="true">{shots.length === 0 ? t('dubNeedsShots') : t('dubLinesEmpty')}</div>
          : null}

        {plan.silentShots.length === 0
          ? null
          : <span className="iv-meta" data-dub-silent={String(plan.silentShots.length)}>{t('dubSilentShots').replace('{n}', String(plan.silentShots.length))}</span>}

        {error === undefined ? null : <p className="iv-err" data-voice-error="true">{error}</p>}
        {failedEntries.length === 0
          ? null
          : <p className="iv-err" data-dub-failed={String(failedEntries.length)}>{t('dubFailedCount').replace('{n}', String(failedEntries.length))}</p>}

        {entries.length === 0
          ? null
          : (
            <ul className="iv-dub-lines" data-dub-lines="true">
              {entries.map(line => {
                const state = runtime[line.id] ?? { state: 'pending' as const }
                const card = voiceCardFor(line.speaker, voiceCards)
                return (
                  <li key={line.id} className={`iv-dub-line iv-dub-line--${state.state}`} data-dub-line={line.id} data-dub-state={state.state}>
                    <div className="iv-dub-line-head">
                      <span className="iv-dub-index">{line.order}</span>
                      <span className="iv-dub-text">{line.text}</span>
                      <span className={`iv-chip iv-dub-chip iv-dub-chip--${state.state}`} data-dub-chip={state.state}>
                        {state.state === 'running' ? t('dubLineRunning')
                          : state.state === 'done' ? t('dubLineDone')
                            : state.state === 'failed' ? t('dubLineFailed')
                              : t('dubLinePending')}
                      </span>
                    </div>
                    <div className="iv-dub-line-meta">
                      <span className="iv-meta">
                        {line.chars} {t('voiceChars')} · {t('voiceEstimate')} {(line.estimatedMs / 1000).toFixed(1)}s
                        {' / '}{t('voiceDurationHint')} {(line.slotMs / 1000).toFixed(1)}s
                      </span>
                      {line.speaker === undefined ? null : (
                        <span className="iv-meta" data-dub-speaker={line.speaker}>
                          {t('dubSpeakerVoice').replace('{name}', line.speaker)}
                          {card === undefined ? '' : ` · ${card.voiceId.trim() === '' ? t('voiceDefaultVoice') : card.voiceId.trim()}`}
                        </span>
                      )}
                      {line.warning === undefined ? null : (
                        <span className="iv-meta iv-dub-warn" data-dub-warning={line.warning}>
                          {line.warning === 'long' ? t('dubLineWarningLong') : t('dubLineWarningShort')}
                        </span>
                      )}
                    </div>
                    {state.state === 'failed'
                      ? (
                        <div className="iv-dub-line-error" data-dub-line-error={line.id}>
                          <span>{state.error}</span>
                          <button
                            type="button"
                            className="iv-btn iv-btn--ghost iv-btn--sm"
                            data-dub-line-retry={line.id}
                            disabled={!available || runningAll}
                            onClick={() => { void runLine(line) }}
                          >
                            <Icon name="refresh" size={11} />{t('dubLineRetry')}
                          </button>
                        </div>
                      )
                      : null}
                    {state.audio === undefined
                      ? null
                      : (
                        <div className="iv-dub-line-audio" data-dub-line-audio={line.id}>
                          <audio
                            controls
                            preload="metadata"
                            data-dub-audio={line.id}
                            title={t('dubAutoplayHint')}
                            src={audioSrc(state.audio.audioPath)}
                          />
                          <span className="iv-meta">
                            {(state.audio.durationMs / 1000).toFixed(2)}s
                            {state.audio.durationEstimated ? `（${t('voiceEstimate')}）` : ''}
                            {' · '}{state.audio.audioPath.split(/[\\/]/u).pop()}
                          </span>
                        </div>
                      )}
                  </li>
                )
              })}
            </ul>
          )}

        {entries.length === 0
          ? null
          : (
            <div className="iv-dub-actions">
              <button
                type="button"
                className="iv-btn iv-btn--sm"
                data-dub-to-timeline="true"
                disabled={sending || doneCount === 0 || timeline === undefined || onTimelineTracks === undefined}
                title={timeline === undefined ? t('dubNeedsTimeline') : doneCount === 0 ? t('dubLinePending') : undefined}
                onClick={() => { void sendToTimeline() }}
              >
                <Icon name="film" size={12} />{t('dubToTimeline')}
              </button>
              {doneCount === 0 ? null : <span className="iv-chip" data-dub-done-count={String(doneCount)}>{doneCount}</span>}
              {timelineNote === undefined ? null : <span className="iv-meta" data-dub-timeline-note="true">{timelineNote}</span>}
            </div>
          )}

        {/* 兼容路径：没有分镜台词、但有字幕轨时，仍可用 `voice/plan` 算一遍（零花费） */}
        {entries.length > 0 || timelineId === undefined || timelineId === '' ? null : <LegacyPlanHint api={api} t={t} timelineId={timelineId} onStatus={setStatus} />}
      </div>
    </div>
  )
}

/** 无分镜台词时的兜底：只显示字幕轨的配音计划，不做合成（避免两条路径抢同一批音频片段）。 */
function LegacyPlanHint(props: {
  readonly api: WorkbenchApi
  readonly t: (key: WorkbenchLocaleKey) => string
  readonly timelineId: string
  readonly onStatus: (status: VoiceStatus) => void
}) {
  const { api, t, timelineId, onStatus } = props
  const [note, setNote] = useState<string | undefined>(undefined)
  useEffect(() => {
    if (typeof api.voicePlan !== 'function') return
    let cancelled = false
    void api.voicePlan(timelineId)
      .then(value => {
        if (cancelled) return
        onStatus(value.voice)
        setNote(`${value.plan.lines.length} ${t('voiceLines')} · ${value.plan.totalChars} ${t('voiceChars')}`)
      })
      .catch(() => { /* 计划算不出来就保持静默，主路径不依赖它 */ })
    return () => { cancelled = true }
  }, [api, timelineId, t, onStatus])
  return note === undefined ? null : <span className="iv-meta" data-dub-legacy-plan="true">{note}</span>
}
