/**
 * `P2-3` L2-E 项目库同步面板：提交 / 拉取 / 远端版本提示 / 冲突三选一 / 缺素材补齐。
 *
 * 四条不变量在界面上怎么体现（改这个文件前先读一遍）：
 * - **单一真源**：本地项目目录是唯一真源，云端只是元数据镜像。面板文案不写"备份"。
 * - **单向默认**：远端有新版只**提示**，绝不自动拉取覆盖本地（`I-1`）。
 * - **离线不破**：未登录 / 断网 / 出错只禁用同步按钮，本地编辑、渲染、导出照常（`I-3`）。
 * - **冲突显式**：409 一定弹窗让人选，且「另存为新项目」常驻；差异面板只读，
 *   不提供"逐字段选哪边"（那是 L3）。
 */
import { useCallback, useEffect, useState } from 'react'
import { Icon } from '../icons.tsx'
import type { WorkbenchApi } from '../api.ts'
import type { WorkbenchLocaleKey } from '../locales.ts'
import type { CloudProject, CloudProjectRevision, CloudSyncSnapshot } from '../../workbench/project-cloud.ts'
import type { LocalSyncSnapshot, SyncBaseRecord } from '../../workbench/project-sync-local.ts'
import { diffProjectSync, displayDiffValue, type ProjectSyncDiffResult } from '../../workbench/project-sync-diff.ts'
import type { PackageInspection } from '../../workbench/package.ts'

export interface ProjectCloudPanelProps {
  readonly api: WorkbenchApi
  readonly t: (key: WorkbenchLocaleKey) => string
  readonly onNotice: (text: string, tone: 'info' | 'error') => void
  /** 当前本地项目（同时是云端 `clientKey`）；没有项目时面板只提示先选剧集。 */
  readonly projectId?: string
  readonly projectName?: string
  /** 顶栏那份登录态（`auth/health`）：登录 / 退出后要重探一次云端，否则会停在「未登录」。 */
  readonly authSignedIn?: boolean
  /** 另存 / 导入产生新项目后刷新顶栏项目列表。 */
  readonly onProjectsChanged: () => Promise<void>
  /** 新建项目后切过去（顶栏选择器跟着走）。 */
  readonly onOpenProject: (id: string) => void
}

/** 409 冲突的本地视图：远端快照 + 我的摘要与正文。 */
interface ConflictState {
  readonly snapshot: CloudSyncSnapshot
  readonly yours: unknown
  readonly mySyncJson: string
}

/**
 * 按结构判断宿主错误（**不 import `WorkbenchRpcError`**）。
 *
 * 客户端每个面板都是独立 chunk，入口 `client/plugin.js` 不允许同步 require `client.api.js`
 * （tsdown 的 `dsh-image-video-client-async-chunk` 门禁会直接拒构建）。面板对 API 只取类型，
 * 运行期靠 `code` / `details` 这两个字段认错误；形状由宿主与 `createWorkbenchApi` 双侧钉死。
 */
function rpcErrorShape(error: unknown): { code?: string; details?: Record<string, unknown> } {
  if (typeof error !== 'object' || error === null) return {}
  const candidate = error as { code?: unknown; details?: unknown }
  return {
    ...typeof candidate.code === 'string' ? { code: candidate.code } : {},
    ...typeof candidate.details === 'object' && candidate.details !== null
      ? { details: candidate.details as Record<string, unknown> }
      : {},
  }
}

function isSignedOutError(error: unknown): boolean {
  if (rpcErrorShape(error).code === 'UNAUTHORIZED') return true
  const message = error instanceof Error ? error.message : String(error)
  return /还没登录|not signed in|UNAUTHORIZED/i.test(message)
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 摘要里的条目计数（服务端与客户端同形；缺字段按 0 处理）。 */
function summaryCounts(summary: unknown): { assets: number; timelines: number; workflows: number } {
  const read = (key: string): number => {
    if (typeof summary !== 'object' || summary === null) return 0
    const value = (summary as Record<string, unknown>)[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : 0
  }
  return { assets: read('assets'), timelines: read('timelines'), workflows: read('workflows') }
}

/** 冲突详情（宿主已在 `details.conflict` 里钉死形状）。 */
function conflictFrom(error: unknown): ConflictState | undefined {
  const shape = rpcErrorShape(error)
  if (shape.code !== 'SYNC_CONFLICT') return undefined
  const conflict = shape.details?.conflict as { current?: CloudSyncSnapshot; yours?: { summary?: unknown } } | undefined
  const snapshot = conflict?.current
  if (snapshot === undefined || typeof snapshot.syncJson !== 'string') return undefined
  return { snapshot, yours: conflict?.yours?.summary, mySyncJson: '' }
}

export function ProjectCloudPanel(props: ProjectCloudPanelProps) {
  const { api, t, onNotice, projectId, projectName, authSignedIn, onProjectsChanged, onOpenProject } = props
  const [signedOut, setSignedOut] = useState(false)
  const [cloud, setCloud] = useState<CloudProject | undefined>(undefined)
  const [base, setBase] = useState<SyncBaseRecord | null>(null)
  const [local, setLocal] = useState<LocalSyncSnapshot | undefined>(undefined)
  /** 远端有新版时缓存远端快照：只用于展示与"拉取为副本"，绝不自动落地。 */
  const [remote, setRemote] = useState<CloudSyncSnapshot | undefined>(undefined)
  const [conflict, setConflict] = useState<ConflictState | undefined>(undefined)
  const [diff, setDiff] = useState<ProjectSyncDiffResult | undefined>(undefined)
  const [diffOpen, setDiffOpen] = useState(false)
  const [revisions, setRevisions] = useState<readonly CloudProjectRevision[] | undefined>(undefined)
  const [busy, setBusy] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [packageDir, setPackageDir] = useState('')
  const [inspection, setInspection] = useState<PackageInspection | undefined>(undefined)

  /** 读本地快照 + 基线 + 云端项目；远端只探测、不落地。 */
  const refresh = useCallback(async (): Promise<void> => {
    if (projectId === undefined) return
    setError(undefined)
    const snapshot = await api.buildCloudProjectSnapshot(projectId).catch(() => undefined)
    setLocal(snapshot)
    const known = await api.readCloudProjectBase(projectId).catch(() => null)
    setBase(known)
    let listed: readonly CloudProject[]
    try {
      listed = await api.listCloudProjects()
      setSignedOut(false)
    } catch (thrown) {
      if (isSignedOutError(thrown)) { setSignedOut(true); setCloud(undefined); return }
      // 网络失败：不算未登录，但要如实说"探测不到云端"，同步按钮照样禁用。
      setError(`${t('projectSyncError')}：${errorText(thrown)}`)
      return
    }
    const matched = listed.find(candidate => candidate.clientKey === projectId)
    setCloud(matched)
    setRemote(undefined)
    if (matched === undefined || known === null) return
    // 探测一次：`revision` 与远端相同 → 304（modified=false），说明本地基线就是最新。
    try {
      const pulled = await api.pullCloudProjectSync({
        projectId: matched.id,
        revision: known.revision,
      })
      setRemote(pulled.modified ? pulled.snapshot : undefined)
    } catch (thrown) {
      setError(`${t('projectSyncError')}：${errorText(thrown)}`)
    }
    // `authSignedIn` 进依赖：登录 / 退出那一刻要重探云端，别让人手点「刷新」。
  }, [api, projectId, t, authSignedIn])

  useEffect(() => {
    setConflict(undefined)
    setDiff(undefined)
    setDiffOpen(false)
    setRevisions(undefined)
    setPackageDir('')
    setInspection(undefined)
    void refresh()
  }, [refresh])

  /**
   * 回到窗口时补探一次——**只在已经出问题时**（未登录 / 报错）。
   *
   * 登录往往发生在别处（网页或弹层），凭证缝里的 token 变了但面板不知道；
   * 以前只能手点「刷新」。只在异常态补探，正常态不白白打两次云端请求。
   */
  const stuck = signedOut || error !== undefined
  useEffect(() => {
    if (!stuck) return undefined
    const onFocus = (): void => { void refresh() }
    window.addEventListener('focus', onFocus)
    return () => { window.removeEventListener('focus', onFocus) }
  }, [stuck, refresh])

  /** 提交（首次提交会顺带建云端项目）。 */
  const push = async (options: { readonly baseRevision?: number; readonly syncJson?: string } = {}): Promise<void> => {
    if (projectId === undefined || local === undefined) return
    setBusy('push')
    setError(undefined)
    try {
      let target = cloud
      if (target === undefined) {
        target = await api.createCloudProject({ name: projectName ?? local.summary.projectName, clientKey: projectId })
        setCloud(target)
      }
      const syncJson = options.syncJson ?? local.syncJson
      const pushed = await api.pushCloudProjectSync({
        projectId: target.id,
        baseRevision: options.baseRevision ?? base?.revision ?? 0,
        contentHash: local.contentHash,
        summary: local.summary,
        syncJson,
      })
      const revision = pushed.revision
      await api.saveCloudProjectBase({ projectId, revision, syncJson, contentHash: local.contentHash })
      setBase({ revision, syncJson, contentHash: local.contentHash, savedAt: new Date().toISOString() })
      setConflict(undefined)
      setDiff(undefined)
      setRemote(undefined)
      onNotice(t('projectSyncPushed').replace('{revision}', String(revision)), 'info')
    } catch (thrown) {
      const hit = conflictFrom(thrown)
      if (hit !== undefined) {
        // 冲突：把双方正文备好，差异面板按需算（2 MB JSON 不在渲染期解析两次）。
        setConflict({ ...hit, mySyncJson: local.syncJson })
        setDiff(undefined)
        setDiffOpen(false)
      } else {
        setError(`${t('projectSyncError')}：${errorText(thrown)}`)
      }
    } finally {
      setBusy(undefined)
    }
  }

  /** 拉取为副本：把远端 syncJson 结构导入成新项目，原项目一个字节都不动。 */
  const pullAsCopy = async (snapshot: CloudSyncSnapshot | undefined): Promise<void> => {
    if (snapshot === undefined) return
    setBusy('pull')
    setError(undefined)
    try {
      const imported = await api.importCloudProjectSync({ syncJson: snapshot.syncJson })
      await onProjectsChanged()
      onOpenProject(imported.projectId)
      onNotice(t('projectSyncPulled').replace('{name}', imported.projectName), 'info')
      setConflict(undefined)
      setRemote(undefined)
    } catch (thrown) {
      setError(`${t('projectSyncError')}：${errorText(thrown)}`)
    } finally {
      setBusy(undefined)
    }
  }

  /** 另存为新项目：复制本地一份，再把它提交成**新的**云端项目（新 clientKey）。 */
  const saveAsNew = async (): Promise<void> => {
    if (projectId === undefined) return
    setBusy('save-as')
    setError(undefined)
    try {
      const copy = await api.duplicateProject({ projectId })
      await onProjectsChanged()
      onNotice(`${t('projectSyncSaveAs')}：${copy.name}`, 'info')
      setConflict(undefined)
      setRemote(undefined)
      // 副本自己的首次提交：本地没有基线、云端也没有这个 clientKey，baseRevision 从 0 起。
      const snapshot = await api.buildCloudProjectSnapshot(copy.id)
      const created = await api.createCloudProject({ name: copy.name, clientKey: copy.id })
      const revision = (await api.pushCloudProjectSync({
        projectId: created.id,
        baseRevision: 0,
        contentHash: snapshot.contentHash,
        summary: snapshot.summary,
        syncJson: snapshot.syncJson,
      })).revision
      await api.saveCloudProjectBase({
        projectId: copy.id, revision, syncJson: snapshot.syncJson, contentHash: snapshot.contentHash,
      })
      onOpenProject(copy.id)
    } catch (thrown) {
      // 复制已经成功时不能把话说成"整体失败"：副本留在项目列表里，只是没提交上云端。
      setError(`${t('projectSyncError')}：${errorText(thrown)}`)
    } finally {
      setBusy(undefined)
    }
  }

  const loadRevisions = async (): Promise<void> => {
    if (cloud === undefined) return
    setBusy('revisions')
    try {
      setRevisions(await api.listCloudProjectRevisions(cloud.id))
    } catch (thrown) {
      setError(`${t('projectSyncError')}：${errorText(thrown)}`)
    } finally {
      setBusy(undefined)
    }
  }

  const inspectPackage = async (): Promise<void> => {
    setBusy('inspect')
    setError(undefined)
    try {
      setInspection(await api.inspectProjectPackage(packageDir.trim(), true))
    } catch (thrown) {
      setInspection(undefined)
      setError(`${t('projectSyncError')}：${errorText(thrown)}`)
    } finally {
      setBusy(undefined)
    }
  }

  const importPackage = async (): Promise<void> => {
    setBusy('package')
    setError(undefined)
    try {
      const imported = await api.importProjectPackage({ packageDir: packageDir.trim() })
      await onProjectsChanged()
      onOpenProject(imported.projectId)
      onNotice(
        t('projectSyncPackageDone')
          .replace('{name}', imported.projectName)
          .replace('{missing}', String(imported.missing.length)),
        'info',
      )
    } catch (thrown) {
      setError(`${t('projectSyncError')}：${errorText(thrown)}`)
    } finally {
      setBusy(undefined)
    }
  }

  const toggleDiff = (): void => {
    if (diffOpen) { setDiffOpen(false); return }
    if (conflict !== undefined && diff === undefined) {
      try {
        setDiff(diffProjectSync({ base: base?.syncJson, yours: conflict.mySyncJson, theirs: conflict.snapshot.syncJson }))
      } catch (thrown) {
        setError(`${t('projectSyncError')}：${errorText(thrown)}`)
        return
      }
    }
    setDiffOpen(true)
  }

  if (projectId === undefined) {
    return <span className="iv-meta" data-project-sync-no-project="true">{t('projectSyncNoProject')}</span>
  }

  const missing = local?.missing.length ?? 0
  const remoteAhead = remote !== undefined
  const state = signedOut ? 'signed-out'
    : conflict !== undefined ? 'conflict'
    : remoteAhead ? 'remote-ahead'
    : cloud === undefined ? 'unlinked'
    : 'linked'
  const disabled = busy !== undefined || signedOut

  return (
    <div className="iv-sync" data-project-sync-pane="true" data-project-sync-state={state}>
      <span className="iv-meta">{t('projectSyncDesc')}</span>
      {error === undefined ? null : (
        <div className="iv-alert" data-project-sync-error="true" role="alert">
          <Icon name="alert" size={12} />
          <span>{error}</span>
        </div>
      )}
      {signedOut ? (
        <div className="iv-alert" data-project-sync-signed-out="true">
          <Icon name="user" size={12} />
          <span>{t('projectSyncSignedOut')}</span>
        </div>
      ) : null}

      <div className="iv-sync-bar">
        {cloud === undefined
          ? <span className="iv-meta" data-project-sync-unlinked="true">{t('projectSyncUnlinked')}</span>
          : (
              <span className="iv-chip" data-project-sync-remote-revision={String(cloud.latestRevision)}>
                {t('projectSyncRemoteAhead').replace('{revision}', String(remote?.revision ?? cloud.latestRevision))}
              </span>
            )}
        <span className="iv-meta" data-project-sync-base-revision={base === null ? '' : String(base.revision)}>
          {base === null ? t('projectSyncNoBase') : t('projectSyncBase').replace('{revision}', String(base.revision))}
        </span>
        <button
          type="button"
          className="iv-btn iv-btn--ghost iv-btn--sm"
          data-project-sync-refresh="true"
          disabled={busy !== undefined}
          onClick={() => { void refresh() }}
        >
          <Icon name="refresh" size={11} />{t('projectSyncRefresh')}
        </button>
      </div>

      {remoteAhead ? (
        <div className="iv-alert" data-project-sync-remote-ahead="true">
          <Icon name="download" size={12} />
          <span>{t('projectSyncRemoteAhead').replace('{revision}', String(remote.revision))}</span>
        </div>
      ) : null}

      <div className="iv-sync-bar">
        <button
          type="button"
          className="iv-btn iv-btn--acc iv-btn--sm"
          data-project-sync-push="true"
          disabled={disabled || local === undefined}
          onClick={() => { void push() }}
        >
          <Icon name="upload" size={11} />{busy === 'push' ? t('projectSyncBusy') : t('projectSyncPush')}
        </button>
        <button
          type="button"
          className="iv-btn iv-btn--sm"
          data-project-sync-pull="true"
          disabled={disabled || (!remoteAhead && cloud === undefined)}
          onClick={() => { void pullAsCopy(remote) }}
        >
          <Icon name="download" size={11} />{t('projectSyncPull')}
        </button>
        {cloud === undefined ? null : (
          <button
            type="button"
            className="iv-btn iv-btn--ghost iv-btn--sm"
            data-project-sync-revisions-toggle="true"
            disabled={busy !== undefined}
            onClick={() => { void loadRevisions() }}
          >
            <Icon name="clock" size={11} />{t('projectSyncRevisions')}
          </button>
        )}
      </div>

      {revisions === undefined ? null : (
        <div className="iv-sync-list" data-project-sync-revisions="true">
          {revisions.length === 0
            ? <span className="iv-meta">{t('projectSyncRevisionsEmpty')}</span>
            : revisions.map(item => (
                <div className="iv-sync-row" key={item.revision} data-project-sync-revision={item.revision}>
                  <span className="iv-mono">v{item.revision}</span>
                  <span className="iv-ellipsis" title={item.accountName}>{item.accountName}</span>
                  <span className="iv-meta">{item.createdAt.replace('T', ' ').slice(0, 16)}</span>
                </div>
              ))}
        </div>
      )}

      {local === undefined ? null : (
        <span className="iv-meta" data-project-sync-counts="true">
          {t('projectSyncCounts')
            .replace('{assets}', String(local.summary.assets))
            .replace('{timelines}', String(local.summary.timelines))
            .replace('{workflows}', String(local.summary.workflows))}
        </span>
      )}

      {missing === 0 ? null : (
        <div className="iv-alert" data-project-sync-missing={missing}>
          <Icon name="alert" size={12} />
          <span className="iv-alert-body">
            <span>{t('projectSyncMissing').replace('{count}', String(missing))}</span>
            <span className="iv-alert-detail">{t('projectSyncMissingHint')}</span>
          </span>
        </div>
      )}

      {/* 缺素材补齐入口（L0 人工补）：预检只读，导入一律进**新项目**，不动当前项目。 */}
      <div className="iv-sync-bar">
        <input
          className="iv-input"
          data-project-sync-package-dir="true"
          aria-label={t('projectSyncPackageDir')}
          placeholder={t('projectSyncPackageDir')}
          value={packageDir}
          onChange={event => { setPackageDir(event.target.value) }}
        />
        <button
          type="button"
          className="iv-btn iv-btn--ghost iv-btn--sm"
          data-project-sync-inspect="true"
          disabled={busy !== undefined || packageDir.trim() === ''}
          onClick={() => { void inspectPackage() }}
        >
          {t('projectSyncInspect')}
        </button>
        <button
          type="button"
          className="iv-btn iv-btn--sm"
          data-project-sync-import-package="true"
          disabled={busy !== undefined || packageDir.trim() === ''}
          onClick={() => { void importPackage() }}
        >
          {t('projectSyncImportPackage')}
        </button>
      </div>

      {inspection === undefined ? null : (
        <div className="iv-sync-list" data-project-sync-inspection="true">
          <div className="iv-sync-row">
            <span className="iv-ellipsis">{inspection.project.name}</span>
            <span className="iv-chip">
              {t('projectSyncCounts')
                .replace('{assets}', String(inspection.project.assets))
                .replace('{timelines}', String(inspection.project.timelines))
                .replace('{workflows}', '0')}
            </span>
          </div>
          {inspection.assets.missing.length === 0 ? null : (
            <span className="iv-meta">{inspection.assets.missing.join('、')}</span>
          )}
        </div>
      )}

      {conflict === undefined ? null : (
        <div className="iv-sync-conflict" data-project-sync-conflict="true" role="dialog" aria-label={t('projectSyncConflictTitle')}>
          <div className="iv-sync-conflict-head">
            <Icon name="alert" size={12} />
            <strong>{t('projectSyncConflictTitle')}</strong>
            <button
              type="button"
              className="iv-btn iv-btn--icon iv-btn--ghost iv-btn--sm"
              data-project-sync-conflict-close="true"
              aria-label={t('projectSyncClose')}
              title={t('projectSyncClose')}
              onClick={() => { setConflict(undefined); setDiff(undefined); setDiffOpen(false) }}
            >
              <Icon name="x" size={12} />
            </button>
          </div>
          <div className="iv-sync-conflict-cols">
            <div className="iv-sync-conflict-col" data-project-sync-yours="true">
              <span className="iv-micro">{t('projectSyncYours')}</span>
              <span className="iv-meta">
                {t('projectSyncCounts')
                  .replace('{assets}', String(summaryCounts(conflict.yours).assets))
                  .replace('{timelines}', String(summaryCounts(conflict.yours).timelines))
                  .replace('{workflows}', String(summaryCounts(conflict.yours).workflows))}
              </span>
            </div>
            <div className="iv-sync-conflict-col" data-project-sync-theirs={conflict.snapshot.revision}>
              <span className="iv-micro">{t('projectSyncTheirs').replace('{revision}', String(conflict.snapshot.revision))}</span>
              <span className="iv-meta">
                {t('projectSyncCounts')
                  .replace('{assets}', String(summaryCounts(conflict.snapshot.summary).assets))
                  .replace('{timelines}', String(summaryCounts(conflict.snapshot.summary).timelines))
                  .replace('{workflows}', String(summaryCounts(conflict.snapshot.summary).workflows))}
              </span>
              <span className="iv-meta">{conflict.snapshot.accountName}</span>
            </div>
          </div>
          <button
            type="button"
            className="iv-btn iv-btn--ghost iv-btn--sm"
            data-project-sync-diff-toggle="true"
            aria-expanded={diffOpen}
            onClick={toggleDiff}
          >
            <Icon name="layers" size={11} />{t('projectSyncDiffToggle')}
          </button>
          {diffOpen ? (
            <div className="iv-sync-diff" data-project-sync-diff="true">
              {diff === undefined ? null : (
                <>
                  {diff.baseMissing ? <span className="iv-meta" data-project-sync-diff-missing="true">{t('projectSyncDiffMissing')}</span> : null}
                  {diff.truncated
                    ? <span className="iv-meta" data-project-sync-diff-truncated="true">{t('projectSyncDiffTruncated').replace('{count}', String(diff.entries.length))}</span>
                    : null}
                  {diff.entries.length === 0
                    ? <span className="iv-meta" data-project-sync-diff-empty="true">{t('projectSyncDiffEmpty')}</span>
                    : (
                        <table className="iv-sync-diff-table">
                          <thead>
                            <tr>
                              <th>{t('projectSyncColField')}</th>
                              <th>{t('projectSyncColYours')}</th>
                              <th>{t('projectSyncColTheirs')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {diff.entries.map(entry => (
                              <tr key={entry.path} data-project-sync-diff-row={entry.path} data-project-sync-diff-state={entry.state}>
                                <td title={entry.path}>{entry.path}</td>
                                <td>{entry.yours === undefined ? '—' : displayDiffValue(entry.yours)}</td>
                                <td>{entry.theirs === undefined ? '—' : displayDiffValue(entry.theirs)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                </>
              )}
            </div>
          ) : null}
          <div className="iv-sync-conflict-actions">
            <button
              type="button"
              className="iv-btn iv-btn--sm"
              data-project-sync-override="true"
              disabled={busy !== undefined}
              onClick={() => { void push({ baseRevision: conflict.snapshot.revision }) }}
            >
              {t('projectSyncOverride')}
            </button>
            <button
              type="button"
              className="iv-btn iv-btn--ghost iv-btn--sm"
              data-project-sync-redo="true"
              disabled={busy !== undefined}
              onClick={() => { void pullAsCopy(conflict.snapshot) }}
            >
              {t('projectSyncPullRedo')}
            </button>
            <button
              type="button"
              className="iv-btn iv-btn--ghost iv-btn--sm"
              data-project-sync-save-as="true"
              disabled={busy !== undefined}
              onClick={() => { void saveAsNew() }}
            >
              {t('projectSyncSaveAs')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
