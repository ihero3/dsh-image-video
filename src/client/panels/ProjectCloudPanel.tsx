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
import type { ProjectCloudMediaView, WorkbenchApi } from '../api.ts'
import type { WorkbenchLocaleKey } from '../locales.ts'
import type { CloudProject, CloudProjectMedia, CloudProjectRevision, CloudSyncSnapshot } from '../../workbench/project-cloud.ts'
import type { LocalSyncSnapshot, SyncBaseRecord } from '../../workbench/project-sync-local.ts'
import type { OutputFile } from '../../workbench/outputs.ts'
import { diffProjectSync, displayDiffValue, type ProjectSyncDiffResult } from '../../workbench/project-sync-diff.ts'
import type { PackageInspection } from '../../workbench/package.ts'
import { mediaErrorKey } from '../project-media-error.ts'
import { syncErrorKey } from '../project-sync-error.ts'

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

/**
 * 成片上传失败的文案。
 *
 * 宿主把服务端的 `code` 与 `message` 一起穿过信封，但 message 只有中文——EN 界面
 * 直接显示就会漏出「这个账号的云端成片已用 20.0 GB…」。认得的 code 换成
 * `project-media-error.ts` 里的本地文案，认不得才回落到服务端 message（至少比
 * 一句「upload failed」有信息量）。同步 / 冲突那条路径不走这里：那些 code 的
 * 处理本来就在面板里分支了。
 */
function mediaFailureText(t: (key: WorkbenchLocaleKey) => string, error: unknown): string {
  const key = mediaErrorKey(rpcErrorShape(error).code)
  return key === undefined ? errorText(error) : t(key)
}

/**
 * 「标题：详情」这一行也要本地化——中文用全角冒号、英文用半角加空格。
 * 直接拼 `${t('projectMediaTitle')}：${detail}` 会让 EN 界面出现全角冒号，
 * 与「服务端中文漏出来」是同一类破绽（用例里按 CJK 字符集拦）。
 */
function mediaErrorLine(t: (key: WorkbenchLocaleKey) => string, detail: string): string {
  return t('projectMediaErrorLine')
    .replace('{title}', t('projectMediaTitle'))
    .replace('{detail}', detail)
}

/**
 * 同步类错误同理：服务端中文 message 只作兜底，标题用 `projectSyncError`，
 * 连接符走 `projectSyncErrorLine`（EN 半角冒号）。409 冲突与未登录在调用方分支，
 * 不会走到这里；本地 diff 解析失败没有 code，会自然回落到异常文本。
 *
 * `2026-12-18`：没有 code 的纯英文异常（典型 `fetch failed`，网络层直接抛的）
 * 不能原样塞进中文界面——用户看到「同步失败:fetch failed」不知所云。这类统一换
 * 本地化兜底文案；含 CJK 的（服务端 message / 本地中文异常）保留原文，有信息量。
 */
function syncFailureText(t: (key: WorkbenchLocaleKey) => string, error: unknown): string {
  const shape = rpcErrorShape(error)
  const key = syncErrorKey(shape.code)
  let detail: string
  if (key !== undefined) {
    detail = t(key)
  } else {
    const raw = errorText(error)
    const hasCjk = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/u.test(raw)
    detail = shape.code === undefined && !hasCjk ? t('projectSyncErrNetwork') : raw
  }
  return t('projectSyncErrorLine')
    .replace('{title}', t('projectSyncError'))
    .replace('{detail}', detail)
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

/**
 * 成片库只认视频产物：`outputs/` 里还有图片与音频，混进上传列表只会让人点错。
 * 白名单与服务端 `domain.mediaExtsForKind('video')` 同源。
 */
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.m4v'])

/** 能导出但网页端放不了的格式：列出来只给一句说明，不给上传按钮（mkv = matroska）。 */
const UNPLAYABLE_VIDEO_EXTENSIONS = new Set(['.mkv'])

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot >= 0 ? name.slice(dot).toLowerCase() : ''
}

function isVideoOutput(file: OutputFile): boolean {
  const extension = extensionOf(file.name)
  return VIDEO_EXTENSIONS.has(extension) || UNPLAYABLE_VIDEO_EXTENSIONS.has(extension)
}

function isUnplayableVideo(file: OutputFile): boolean {
  return UNPLAYABLE_VIDEO_EXTENSIONS.has(extensionOf(file.name))
}

/** 文件大小：成片以 MB 计，不足 1 MB 给 KB（界面只用来辨尺寸，不求精确）。 */
function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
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
  /** 最近版本列表里选中的历史版本；undefined = 用最新远端快照。 */
  const [selectedRevision, setSelectedRevision] = useState<number | undefined>(undefined)
  const [busy, setBusy] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [packageDir, setPackageDir] = useState('')
  const [inspection, setInspection] = useState<PackageInspection | undefined>(undefined)
  /** 云端成片（含网页端只读地址）；`undefined` = 还没探到。 */
  const [media, setMedia] = useState<ProjectCloudMediaView | undefined>(undefined)
  /** 本机 outputs 里的视频产物：上传列表的来源，不另外扫盘。 */
  const [outputs, setOutputs] = useState<readonly OutputFile[]>([])
  /** 正在上传的那个文件（按绝对路径认），同时只允许传一个。 */
  const [uploading, setUploading] = useState<string | undefined>(undefined)

  /** 读云端成片列表。失败只报错，不清空上一份（避免界面闪成"空军"）。 */
  const loadMedia = useCallback(async (cloudId: string): Promise<void> => {
    try {
      setMedia(await api.listCloudProjectMedia(cloudId))
    } catch (thrown) {
      if (isSignedOutError(thrown)) { setSignedOut(true); return }
      setError(`${t('projectMediaTitle')}：${errorText(thrown)}`)
    }
  }, [api, t])

  /** 读本地快照 + 基线 + 云端项目；远端只探测、不落地。 */
  const refresh = useCallback(async (): Promise<void> => {
    if (projectId === undefined) return
    setError(undefined)
    // 只有视频能传成片：列表在这里就先裁掉图片/音频，界面层不必再想一次。
    setOutputs((await api.listOutputs(40).catch(() => [])).filter(isVideoOutput))
    const snapshot = await api.buildCloudProjectSnapshot(projectId).catch(() => undefined)
    setLocal(snapshot)
    const known = await api.readCloudProjectBase(projectId).catch(() => null)
    setBase(known)
    let listed: readonly CloudProject[]
    try {
      listed = await api.listCloudProjects()
      setSignedOut(false)
    } catch (thrown) {
      if (isSignedOutError(thrown)) { setSignedOut(true); setCloud(undefined); setMedia(undefined); return }
      // 网络失败：不算未登录，但要如实说"探测不到云端"，同步按钮照样禁用。
      setError(syncFailureText(t, thrown))
      return
    }
    const matched = listed.find(candidate => candidate.clientKey === projectId)
    setCloud(matched)
    setRemote(undefined)
    if (matched === undefined) {
      setMedia(undefined)
      return
    }
    // 成片与元数据各自探测：成片列表失败不该拖住版本比对，所以不 await 到阻塞 refresh 之后。
    void loadMedia(matched.id)
    if (known === null) return
    // 探测一次：`revision` 与远端相同 → 304（modified=false），说明本地基线就是最新。
    try {
      const pulled = await api.pullCloudProjectSync({
        projectId: matched.id,
        revision: known.revision,
      })
      setRemote(pulled.modified ? pulled.snapshot : undefined)
    } catch (thrown) {
      setError(syncFailureText(t, thrown))
    }
    // `authSignedIn` 进依赖：登录 / 退出那一刻要重探云端，别让人手点「刷新」。
  }, [api, projectId, t, authSignedIn, loadMedia])

  useEffect(() => {
    setConflict(undefined)
    setDiff(undefined)
    setDiffOpen(false)
    setRevisions(undefined)
    setSelectedRevision(undefined)
    setPackageDir('')
    setInspection(undefined)
    setMedia(undefined)
    setUploading(undefined)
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
    // 内容没变且本地基线就是云端最新版：直接跳过，不造无意义的新版本。
    // 服务端 Commit 也有同内容幂等兜底，这里连请求都不发，省一次往返。
    if (base !== null && cloud !== undefined && remote === undefined
      && cloud.latestRevision === base.revision
      && base.contentHash === local.contentHash && base.syncJson === local.syncJson) {
      onNotice(t('projectSyncUpToDate').replace('{revision}', String(base.revision)), 'info')
      return
    }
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
      // 立刻把云端版本号与界面提示同步过来——否则提示"已提交 v7"却仍显示"云端有 v6"，
      // 得手点刷新才变；上传成片带的 revision 也会跟着错一版。
      setCloud(current => current === undefined ? undefined : { ...current, latestRevision: revision })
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
        setError(syncFailureText(t, thrown))
      }
    } finally {
      setBusy(undefined)
    }
  }

  /**
   * 拉取为副本：把远端 syncJson 结构导入成新项目，原项目一个字节都不动。
   *
   * 传 `exactRevision` 时精确取该历史版本正文（服务端 `GET /revisions/:revision/sync`），
   * 不传则用当前探测到的最新远端快照或冲突面板里的那份。
   */
  const pullAsCopy = async (snapshot: CloudSyncSnapshot | undefined, exactRevision?: number): Promise<void> => {
    if (snapshot === undefined && exactRevision === undefined) return
    setBusy('pull')
    setError(undefined)
    try {
      let syncJson: string
      if (exactRevision !== undefined && cloud !== undefined) {
        const historical = await api.pullCloudProjectSync({
          projectId: cloud.id, revision: exactRevision, exactRevision: true,
        })
        if (!historical.modified || historical.snapshot === undefined) throw new Error(t('cloudRevisionLoadFailed'))
        syncJson = historical.snapshot.syncJson
      } else {
        if (snapshot === undefined) return
        syncJson = snapshot.syncJson
      }
      const imported = await api.importCloudProjectSync({ syncJson })
      await onProjectsChanged()
      onOpenProject(imported.projectId)
      onNotice(t('projectSyncPulled').replace('{name}', imported.projectName), 'info')
      setConflict(undefined)
      setRemote(undefined)
      setSelectedRevision(undefined)
    } catch (thrown) {
      setError(syncFailureText(t, thrown))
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
      setError(syncFailureText(t, thrown))
    } finally {
      setBusy(undefined)
    }
  }

  const loadRevisions = async (): Promise<void> => {
    if (cloud === undefined) return
    setBusy('revisions')
    try {
      const listed = await api.listCloudProjectRevisions(cloud.id)
      setRevisions(listed)
      setSelectedRevision(current => current !== undefined && listed.some(item => item.revision === current)
        ? current
        : undefined)
    } catch (thrown) {
      setError(syncFailureText(t, thrown))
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
      setError(syncFailureText(t, thrown))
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
      setError(syncFailureText(t, thrown))
    } finally {
      setBusy(undefined)
    }
  }

  /**
   * 传一个成片上去。
   *
   * 宿主负责「申请地址 → 流式直传 → 确认」，这里只认结果；失败时宿主已经把
   * 待确认行回滚掉了，界面只报错，不留半截状态。`revision` 记的是**当前云端版本**，
   * 网页端才能说清"这版成片对应哪版结构"。
   */
  const uploadVideo = async (file: OutputFile): Promise<void> => {
    if (cloud === undefined) return
    setUploading(file.path)
    setError(undefined)
    try {
      const uploaded = await api.uploadCloudProjectMedia({
        projectId: cloud.id,
        path: file.path,
        revision: cloud.latestRevision,
      })
      // 服务端内容去重命中时回的是既有条目（id 已在列表里），别再说"已上传"骗人。
      const duplicate = media?.media.some(item => item.id === uploaded.id) ?? false
      onNotice(duplicate
        ? t('projectMediaDuplicate')
        : t('projectMediaUploaded').replace('{name}', uploaded.fileName === '' ? file.name : uploaded.fileName), 'info')
      await loadMedia(cloud.id)
    } catch (thrown) {
      if (isSignedOutError(thrown)) { setSignedOut(true); return }
      // 用成片自己的标题报错：混进「同步失败」会让人以为元数据也没提交上
      setError(mediaErrorLine(t, mediaFailureText(t, thrown)))
    } finally {
      setUploading(undefined)
    }
  }

  const deleteVideo = async (item: CloudProjectMedia): Promise<void> => {
    if (cloud === undefined) return
    setBusy(`media:${item.id}`)
    setError(undefined)
    try {
      await api.deleteCloudProjectMedia({ projectId: cloud.id, mediaId: item.id })
      onNotice(t('projectMediaDeleted').replace('{name}', item.fileName), 'info')
      await loadMedia(cloud.id)
    } catch (thrown) {
      if (isSignedOutError(thrown)) { setSignedOut(true); return }
      setError(mediaErrorLine(t, mediaFailureText(t, thrown)))
    } finally {
      setBusy(undefined)
    }
  }

  /** 复制网页地址。剪贴板不可用（无权限 / 非安全上下文）就把地址原样贴出来，别假装复制成功。 */
  const copyMediaLink = async (): Promise<void> => {
    const url = media?.webUrl ?? ''
    if (url === '') return
    try {
      await navigator.clipboard.writeText(url)
      onNotice(t('projectMediaCopied'), 'info')
    } catch {
      onNotice(url, 'info')
    }
  }

  const toggleDiff = (): void => {    if (diffOpen) { setDiffOpen(false); return }
    if (conflict !== undefined && diff === undefined) {
      try {
        setDiff(diffProjectSync({ base: base?.syncJson, yours: conflict.mySyncJson, theirs: conflict.snapshot.syncJson }))
      } catch (thrown) {
        setError(syncFailureText(t, thrown))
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
  // mkv 只做说明不做上传：拆成两拨，避免"点了才被拒"和"凭空消失"两种困惑各占一半
  const uploadable = outputs.filter(file => !isUnplayableVideo(file))
  const unplayable = outputs.length - uploadable.length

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
          title={disabled || local === undefined ? t('projectSyncPushHint') : t('projectSyncPush')}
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
          title={disabled || (!remoteAhead && cloud === undefined)
            ? t('projectSyncPullHint')
            : selectedRevision === undefined ? t('projectSyncPull')
              : t('projectSyncRevisionSelected').replace('{revision}', String(selectedRevision))}
          onClick={() => { void pullAsCopy(remote, selectedRevision) }}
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
                <button
                  type="button"
                  className="iv-sync-row iv-sync-row--pick"
                  key={item.revision}
                  data-project-sync-revision={item.revision}
                  data-project-sync-revision-pick={item.revision}
                  aria-pressed={selectedRevision === item.revision}
                  disabled={disabled}
                  title={t('projectSyncRevisionSelected').replace('{revision}', String(item.revision))}
                  onClick={() => setSelectedRevision(current => current === item.revision ? undefined : item.revision)}
                >
                  <span className="iv-mono">v{item.revision}</span>
                  <span className="iv-ellipsis" title={item.accountName}>{item.accountName}</span>
                  <span className="iv-meta">{item.createdAt.replace('T', ' ').slice(0, 16)}</span>
                </button>
              ))}
        </div>
      )}
      {selectedRevision === undefined ? null : (
        <span className="iv-meta" data-project-sync-revision-selected={selectedRevision}>
          {t('projectSyncRevisionSelected').replace('{revision}', String(selectedRevision))}
        </span>
      )}

      {local === undefined ? null : (
        <span className="iv-meta" data-project-sync-counts="true">
          {t('projectSyncCounts')
            .replace('{assets}', String(local.summary.assets))
            .replace('{timelines}', String(local.summary.timelines))
            .replace('{workflows}', String(local.summary.workflows))}
        </span>
      )}

      {/* P2-4 L3-A 云端成片：只传成片（素材仍在本机），网页端只读。 */}
      <div className="iv-sync-media" data-project-media="true">
        <span className="iv-micro">{t('projectMediaTitle')}</span>
        <span className="iv-meta">{t('projectMediaDesc')}</span>
        {cloud === undefined ? (
          <span className="iv-meta" data-project-media-need-link="true">{t('projectMediaNeedLink')}</span>
        ) : (
          <>
            <div className="iv-sync-bar">
              <span className="iv-chip" data-project-media-count={media?.media.length ?? 0}>
                {t('projectMediaCloud').replace('{count}', String(media?.media.length ?? 0))}
              </span>
              {media === undefined || media.webUrl === '' ? null : (
                <>
                  <a
                    className="iv-btn iv-btn--ghost iv-btn--sm"
                    data-project-media-web="true"
                    href={media.webUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Icon name="link" size={11} />{t('projectMediaOpen')}
                  </a>
                  <button
                    type="button"
                    className="iv-btn iv-btn--ghost iv-btn--sm"
                    data-project-media-copy="true"
                    onClick={() => { void copyMediaLink() }}
                  >
                    <Icon name="copy" size={11} />{t('projectMediaCopy')}
                  </button>
                </>
              )}
            </div>

            {media === undefined || media.media.length === 0 ? null : (
              <div className="iv-sync-list" data-project-media-list="true">
                {media.media.map(item => (
                  <div className="iv-sync-row" key={item.id} data-project-media-item={item.id}>
                    <Icon name="film" size={12} />
                    <span className="iv-ellipsis" title={item.fileName}>{item.fileName}</span>
                    <span className="iv-meta">{fileSize(item.bytes)}</span>
                    <span className="iv-mono">v{item.revision}</span>
                    {/* 同一版本里不同重新导出的成片靠内容指纹短码区分，完整 SHA-256 放 title。 */}
                    {item.contentHash === undefined || item.contentHash === '' ? null : (
                      <span
                        className="iv-meta"
                        data-project-media-hash={item.contentHash.slice(0, 8)}
                        title={item.contentHash}
                      >
                        {item.contentHash.slice(0, 8)}
                      </span>
                    )}
                    <button
                      type="button"
                      className="iv-btn iv-btn--icon iv-btn--ghost iv-btn--sm"
                      data-project-media-delete={item.id}
                      disabled={busy !== undefined || uploading !== undefined}
                      aria-label={t('projectMediaDelete')}
                      title={t('projectMediaDelete')}
                      onClick={() => { void deleteVideo(item) }}
                    >
                      <Icon name="trash" size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {media !== undefined && media.media.length === 0
              ? <span className="iv-meta" data-project-media-empty="true">{t('projectMediaNone')}</span>
              : null}

            {uploadable.length === 0
              ? <span className="iv-meta" data-project-media-no-outputs="true">{t('projectMediaEmpty')}</span>
              : (
                  <div className="iv-sync-list" data-project-media-outputs="true">
                    {uploadable.map(file => (
                      <div className="iv-sync-row" key={file.path} data-project-media-output={file.path}>
                        <Icon name="video" size={12} />
                        <span className="iv-ellipsis" title={file.path}>{file.name}</span>
                        <span className="iv-meta">{fileSize(file.bytes)}</span>
                        <button
                          type="button"
                          className="iv-btn iv-btn--sm"
                          data-project-media-upload={file.path}
                          disabled={busy !== undefined || uploading !== undefined || signedOut}
                          onClick={() => { void uploadVideo(file) }}
                        >
                          <Icon name="upload" size={11} />
                          {uploading === file.path ? t('projectMediaUploading') : t('projectMediaUpload')}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
            {unplayable === 0 ? null : (
              <span className="iv-meta" data-project-media-unplayable={String(unplayable)}>
                {t('projectMediaUnplayable').replace('{count}', String(unplayable))}
              </span>
            )}
          </>
        )}
      </div>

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
          title={packageDir.trim() === '' ? t('projectSyncInspectHint') : t('projectSyncInspect')}
          onClick={() => { void inspectPackage() }}
        >
          {t('projectSyncInspect')}
        </button>
        <button
          type="button"
          className="iv-btn iv-btn--sm"
          data-project-sync-import-package="true"
          disabled={busy !== undefined || packageDir.trim() === ''}
          title={packageDir.trim() === '' ? t('projectSyncImportPackageHint') : t('projectSyncImportPackage')}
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
