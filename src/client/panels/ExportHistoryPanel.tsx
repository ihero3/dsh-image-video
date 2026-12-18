/**
 * B-16 导出历史面板（`A-11` `exports/list|record|update`）。
 *
 * 只读呈现 + 失败重试入口：四种状态（queued/running/succeeded/failed）各一个徽标，
 * 产物有两种看法——**就地播放**（右侧预览面板，带进度条可拖动，不用离开工作台）
 * 与**在系统文件管理器里定位**（`exports/reveal`，Windows/macOS 会直接选中该文件）；
 * 只有循环地址下已注册 `/outputs` 路由时宿主才给得出文件，所以不再往新标签页丢裸链接。
 * 失败原因与耗时原样展示；重试由工作台统一记账（先 `exports/record` 再重渲），
 * 面板不自己发明状态。端点缺失时如实展示宿主错误，不伪造空历史。
 */
import { useEffect, useState } from 'react'
import { Icon } from '../icons.tsx'
import type { ExportRecord, ExportStatus, WorkbenchApi } from '../api.ts'
import type { ProjectRecord } from '../../workbench/records.ts'
import type { WorkbenchLocaleKey } from '../locales.ts'

interface ExportHistoryPanelProps {
  readonly api: WorkbenchApi
  readonly projects: readonly ProjectRecord[]
  readonly formatBytes: (bytes: number) => string
  /** 父级在导出收尾时自增，触发面板刷新（运行中的记录要能看到终态）。 */
  readonly refreshTick: number
  /** 重试入口：交给工作台记账 + 重渲，面板不直接碰渲染端点。 */
  readonly onRetry: (record: ExportRecord, label: string) => void
  /**
   * 发起导出的入口：真正的导出控件在「时间轴」模式里，面板通过回调把用户送过去，
   * 自己不碰渲染端点，也不假装能就地导出。
   */
  readonly onExport?: () => void
  /** 已知没有任何时间轴时的提示（按钮仍可点：点过去由时间轴自己说"还没片段"）。 */
  readonly exportHint?: string
  /**
   * 就地看片：把产物送进右侧预览面板播（顶部「原片」位置），不离开工作台。
   * 缺省时只给「在文件夹中显示」——不假装有播放器。
   */
  readonly onPreview?: (path: string) => void
  readonly t: (key: WorkbenchLocaleKey) => string
}

/** 路径只显示文件名；完整路径放进 `title`，面板宽度不足以展示绝对路径。 */
function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

/**
 * `2026-12-18`：项目库里可能有多个完全同名项目（演示项目堆了 8 个「DEMO · 霓虹雨夜」），
 * 筛选下拉只显示 name 时无从选起。仅对重名项目附 id 短码区分，value 仍用完整 id。
 */
function projectOptionLabels(projects: readonly { readonly id: string; readonly name: string }[]): Map<string, string> {
  const counts = new Map<string, number>()
  for (const project of projects) counts.set(project.name, (counts.get(project.name) ?? 0) + 1)
  return new Map(projects.map(project => {
    const shortId = project.id.slice(-8)
    const label = (counts.get(project.name) ?? 0) > 1 ? `${project.name} · ${shortId}` : project.name
    return [project.id, label]
  }))
}

/** ISO 时间戳 → 本地 HH:MM（跨天/时区差异对“刚才导出”的场景够用）。 */
function clockTime(stamp: string): string {
  const parsed = Date.parse(stamp)
  if (Number.isNaN(parsed)) return stamp
  const date = new Date(parsed)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 秒数 → 人类可读耗时（不足 1 分钟给秒，以上给分秒）。 */
function formatElapsed(seconds: number | undefined): string {
  if (seconds === undefined) return '—'
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

/** 状态 → 徽标类（与任务卡同一套色板）。 */
function statusChipClass(status: ExportStatus): string {
  if (status === 'succeeded') return ' iv-chip--ok'
  if (status === 'failed') return ' iv-chip--err'
  if (status === 'running') return ' iv-chip--run'
  return ''
}

/** 状态 → 既有任务文案键（四种状态复用，不新造轮子）。 */
function statusLabelKey(status: ExportStatus): WorkbenchLocaleKey {
  if (status === 'succeeded') return 'statusSucceeded'
  if (status === 'failed') return 'statusFailed'
  if (status === 'running') return 'statusRunning'
  return 'statusQueued'
}

export function ExportHistoryPanel({ api, projects, formatBytes, refreshTick, onRetry, onExport, exportHint, onPreview, t }: ExportHistoryPanelProps) {
  const [records, setRecords] = useState<readonly ExportRecord[] | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const [projectFilter, setProjectFilter] = useState<string>('all')
  /** 手动刷新计数（与父级 refreshTick 共同触发重拉）。 */
  const [manualTick, setManualTick] = useState(0)
  /** 正在唤起文件管理器的记录（按钮禁用，避免连点弹一串窗口）。 */
  const [revealingId, setRevealingId] = useState<string | undefined>(undefined)
  /** 定位失败的行内说明：宿主打不开时给原因 + 路径，用户自己复制去打开。 */
  const [revealNote, setRevealNote] = useState<{ readonly id: string, readonly text: string } | undefined>(undefined)
  /** timelineId → 名称（记录里只有 id，面板自己补齐显示名）。 */
  const [timelineNames, setTimelineNames] = useState<Readonly<Record<string, string>>>({})
  /** 名称补齐是否跑完：跑完且一条时间轴都没有，才提示"先放片段"。 */
  const [namesReady, setNamesReady] = useState(false)

  // 时间轴显示名：挂载时按项目各拉一次（项目数是小位数，N+1 可接受）。
  // 依赖用 id 签名而不是数组本身——轮询会换数组引用，不该触发重拉。
  const projectsKey = projects.map(project => project.id).join(',')
  useEffect(() => {
    let stale = false
    void (async () => {
      const names: Record<string, string> = {}
      await Promise.all(projects.map(async project => {
        try {
          const rows = await api.listTimelines(project.id)
          for (const row of rows) names[row.id] = row.name
        } catch {
          // 单个项目读失败不影响其它项目的名称补齐
        }
      }))
      if (!stale) { setTimelineNames(names); setNamesReady(true) }
    })()
    return () => { stale = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- projectsKey 是 projects 的稳定签名
  }, [api, projectsKey])

  // 记录列表：挂载 / 切项目筛选 / 父级导出收尾 / 手动刷新时重拉
  useEffect(() => {
    let stale = false
    void (async () => {
      setLoading(true); setError(undefined)
      try {
        const rows = await api.listExports(projectFilter === 'all' ? {} : { projectId: projectFilter })
        if (!stale) setRecords(rows)
      } catch (thrown) {
        if (!stale) setError(thrown instanceof Error ? thrown.message : String(thrown))
      } finally {
        if (!stale) setLoading(false)
      }
    })()
    return () => { stale = true }
  }, [api, projectFilter, refreshTick, manualTick])

  const projectName = (projectId: string): string =>
    projects.find(project => project.id === projectId)?.name ?? projectId
  const optionLabels = projectOptionLabels(projects)

  /**
   * 在系统文件管理器里定位这条记录的产物（Windows 资源管理器 / Finder 会选中该文件）。
   * 失败不弹窗、不假装成功：把宿主给的原因和完整路径写在行内。
   */
  const reveal = async (record: ExportRecord): Promise<void> => {
    if (record.outputPath === undefined || revealingId !== undefined) return
    setRevealingId(record.id)
    setRevealNote(undefined)
    try {
      const result = await api.revealExport(record.id)
      if (!result.ok) {
        setRevealNote({
          id: record.id,
          text: t('exportsRevealFailed').replace('{reason}', result.reason ?? '—'),
        })
      }
    } catch (thrown) {
      // 旧宿主没有 `exports/reveal`：如实说端点不可用，同时把路径摆出来
      setRevealNote({ id: record.id, text: thrown instanceof Error ? thrown.message : String(thrown) })
    } finally {
      setRevealingId(undefined)
    }
  }

  return (
    <div className="iv-exports" data-exports-panel="true">
      {onExport === undefined
        ? null
        : (
          <div className="iv-toolbar" data-exports-actions="true">
            <button
              type="button"
              className="iv-btn iv-btn--acc iv-btn--sm"
              data-exports-start="true"
              onClick={onExport}
            >
              <Icon name="download" />{t('exportStart')}
            </button>
            {namesReady && Object.keys(timelineNames).length === 0 && exportHint !== undefined
              ? <span className="iv-meta" data-exports-start-hint="true">{exportHint}</span>
              : null}
          </div>
        )}
      <div className="iv-exports-filter">
        <select
          className="iv-select iv-select--sm"
          aria-label={t('exportsFilterProject')}
          data-exports-filter="true"
          value={projectFilter}
          onChange={event => setProjectFilter(event.target.value)}
        >
          <option value="all">{t('exportsFilterAll')}</option>
          {projects.map(project => (
            <option key={project.id} value={project.id}>{optionLabels.get(project.id) ?? project.name}</option>
          ))}
        </select>
        <span className="iv-meta" data-exports-count="true">
          {records === undefined ? '' : t('exportsCount').replace('{n}', String(records.length))}
        </span>
        <button
          type="button"
          className="iv-btn iv-btn--sm"
          data-exports-refresh="true"
          disabled={loading}
          onClick={() => { setManualTick(current => current + 1) }}
        >
          <Icon name="refresh" size={11} />{t('exportsRefresh')}
        </button>
      </div>
      <span className="iv-meta">{t('exportsHint')}</span>

      {error !== undefined && <div className="iv-notice iv-notice--error" role="alert">{error}</div>}

      <div className="iv-exports-list">
        {records === undefined || records.length === 0
          ? <div className="iv-empty" data-exports-empty="true">{t('exportsEmpty')}</div>
          : records.map(record => {
              const label = timelineNames[record.timelineId] ?? record.timelineId
              return (
                <div className="iv-exp-row" key={record.id} data-export-record={record.id} data-export-status={record.status}>
                  <div className="iv-exp-head">
                    <span className={`iv-chip${statusChipClass(record.status)}`}>
                      <i className="iv-dot" aria-hidden="true" />
                      {t(statusLabelKey(record.status))}
                    </span>
                    <span className="iv-ellipsis" title={label}>{label}</span>
                    <span className="iv-meta">{projectName(record.projectId)}</span>
                  </div>
                  <div className="iv-exp-facts">
                    <span>{t('exportsOutput')}: {record.outputPath === undefined
                      ? '—'
                      : (
                        <button
                          type="button"
                          className="iv-exp-file"
                          data-export-file={record.id}
                          title={`${record.outputPath}\n${t('exportsReveal')}`}
                          disabled={revealingId === record.id}
                          onClick={() => { void reveal(record) }}
                        >
                          <Icon name="folder" size={11} />{fileName(record.outputPath)}
                        </button>
                      )}</span>
                    {record.bytes === undefined ? null : <span>{formatBytes(record.bytes)}</span>}
                    <span>{t('exportsElapsed')}: {formatElapsed(record.elapsedSeconds)}</span>
                    <span>{clockTime(record.startedAt)}</span>
                  </div>
                  {revealNote === undefined || revealNote.id !== record.id ? null : (
                    <div className="iv-exp-facts iv-exp-note" data-export-reveal-error={record.id}>
                      <span>{revealNote.text}</span>
                    </div>
                  )}
                  {record.error === undefined ? null : (
                    <div className="iv-exp-facts" data-export-error={record.id}>
                      <span>{t('exportsError')}: {record.error}</span>
                    </div>
                  )}
                  {record.status === 'failed'
                    ? (
                      <div className="iv-exp-actions">
                        <button
                          type="button"
                          className="iv-btn iv-btn--sm"
                          data-export-retry={record.id}
                          onClick={() => { onRetry(record, label) }}
                        >
                          <Icon name="refresh" size={11} />{t('exportsRetry')}
                        </button>
                      </div>
                    )
                    : null}
                  {record.status !== 'succeeded' || record.outputPath === undefined
                    ? null
                    : (
                      <div className="iv-exp-actions">
                        {onPreview === undefined
                          ? null
                          : (
                            <button
                              type="button"
                              className="iv-btn iv-btn--sm iv-btn--acc"
                              data-export-play={record.id}
                              title={record.outputPath}
                              onClick={() => { onPreview(record.outputPath as string) }}
                            >
                              <Icon name="play" size={11} />{t('exportsPlay')}
                            </button>
                          )}
                        <button
                          type="button"
                          className="iv-btn iv-btn--sm"
                          data-export-reveal={record.id}
                          disabled={revealingId === record.id}
                          onClick={() => { void reveal(record) }}
                        >
                          <Icon name="folder" size={11} />{t('exportsReveal')}
                        </button>
                      </div>
                    )}
                </div>
              )
            })}
      </div>
    </div>
  )
}
