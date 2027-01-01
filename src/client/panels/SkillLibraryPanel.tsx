/**
 * 双技能库管理页：导演库与逆向库各自独立，内置技能只读但可以禁用。
 *
 * 导入源由宿主判定（本地路径 / https URL），这里只负责把输入原样提交并把
 * 宿主返回的错误如实展示；删除只删技能记录，宿主会先备份到 `_backup/`。
 *
 * 技能包（`P2-2`）：打包/预检/导入三段都在这里，但"打成什么、冲突怎么办"全在
 * 域层与宿主决定——界面只把预检结果摆出来（条数、会生成副本的条目、被拒条目），
 * 用户点"确认导入"才真的写。打包是写盘动作，导出后把落盘路径如实显示出来。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../icons.tsx'
import { AUTH_CHANGED_EVENT } from '../auth/auth-events.ts'
import type { WorkbenchApi } from '../api.ts'
import type { WorkbenchLocaleKey } from '../locales.ts'
import { SKILL_KINDS, type SkillKind, type SkillRecord } from '../../workbench/skills.ts'
import type {
  CloudSkillDefinitionImportView, CloudSkillDefinitionView, CloudSkillPackSyncView, CloudSkillReviewView,
  CloudSkillSubmissionView, CloudSkillSubmitView, SkillPackExportView, SkillPackImportView,
} from '../api.ts'
import type { SkillPackInspection } from '../../workbench/skill-pack.ts'
import type { CloudPackSummary, CloudSubscription, CloudTeam } from '../../workbench/skill-cloud.ts'

export interface SkillLibraryPanelProps {
  readonly api: WorkbenchApi
  readonly t: (key: WorkbenchLocaleKey) => string
  readonly onNotice: (text: string, tone: 'info' | 'error') => void
  /** 技能启用状态变化后刷新依赖它的界面（分段的 Skill 选择器）。 */
  readonly onSkillsChanged: () => Promise<void>
  /** 当前项目：给了它，包里才会带上该项目的提示词与工作流模板。 */
  readonly projectId?: string
}

/** 四个库的展示顺序与文案键。 */
const KIND_META: Record<SkillKind, { readonly label: WorkbenchLocaleKey; readonly desc: WorkbenchLocaleKey }> = {
  director: { label: 'skillKindDirector', desc: 'skillKindDirectorDesc' },
  reverse: { label: 'skillKindReverse', desc: 'skillKindReverseDesc' },
  production: { label: 'skillKindProduction', desc: 'skillKindProductionDesc' },
  stage: { label: 'skillKindStage', desc: 'skillKindStageDesc' },
}

/**
 * 云端来源标签的展示名：生产库里抓取条目的 `origin`/`labels` 仍是 `liblib.tv`
 * （版权与溯源标记，不能改库），界面统一显示为品牌名 `ThreeVideo`。
 */
const CLOUD_SOURCE_LABEL = 'liblib.tv'
const CLOUD_SOURCE_DISPLAY = 'ThreeVideo'
function displayCloudCategory(label: string): string {
  return label === CLOUD_SOURCE_LABEL ? CLOUD_SOURCE_DISPLAY : label
}

/** 技能包可见性：服务端给的是 official / team / private 枚举，界面不直接露英文。 */
const VISIBILITY_LABEL: Readonly<Record<string, WorkbenchLocaleKey>> = {
  official: 'skillVisibilityOfficial',
  team: 'skillVisibilityTeam',
  private: 'skillVisibilityPrivate',
}
function displayVisibility(value: string, t: (key: WorkbenchLocaleKey) => string): string {
  const key = VISIBILITY_LABEL[value]
  return key === undefined ? value : t(key)
}

export function SkillLibraryPanel(props: SkillLibraryPanelProps) {
  const { api, t, onNotice, onSkillsChanged, projectId } = props
  const [kind, setKind] = useState<SkillKind>('director')
  const [skills, setSkills] = useState<readonly SkillRecord[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const [source, setSource] = useState('')
  const [busyId, setBusyId] = useState<string | undefined>(undefined)
  const [creating, setCreating] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [draftDescription, setDraftDescription] = useState('')
  const [draftPrompt, setDraftPrompt] = useState('')
  /** 技能包：导出参数、导出结果、导入源、预检结果与导入结果。 */
  const [packName, setPackName] = useState(t('skillPackDefaultName'))
  const [packVersion, setPackVersion] = useState('1.0.0')
  const [packAuthor, setPackAuthor] = useState('')
  const [packBuiltins, setPackBuiltins] = useState(false)
  const [packSource, setPackSource] = useState('')
  const [packExport, setPackExport] = useState<SkillPackExportView | undefined>(undefined)
  const [packInspection, setPackInspection] = useState<SkillPackInspection | undefined>(undefined)
  const [packImported, setPackImported] = useState<SkillPackImportView | undefined>(undefined)
  const [packBusy, setPackBusy] = useState<'export' | 'inspect' | 'import' | undefined>(undefined)
  /** 云端库（B3）：第三个页签只列包；真正导入复用宿主 `skills/import-pack` 的纪律。 */
  const [cloud, setCloud] = useState(false)
  const [cloudPacks, setCloudPacks] = useState<readonly CloudPackSummary[]>([])
  const [cloudSubs, setCloudSubs] = useState<readonly CloudSubscription[]>([])
  const [cloudLoading, setCloudLoading] = useState(false)
  const [cloudError, setCloudError] = useState<string | undefined>(undefined)
  const [cloudBusy, setCloudBusy] = useState<string | undefined>(undefined)
  const [cloudImported, setCloudImported] = useState<CloudSkillPackSyncView | undefined>(undefined)
  /** 散条技能（B6）：宿主缓存整批、界面只收元数据；分类/搜索/分页都在本地做。 */
  const [definitions, setDefinitions] = useState<readonly CloudSkillDefinitionView[]>([])
  const [definitionsLoading, setDefinitionsLoading] = useState(false)
  const [definitionsError, setDefinitionsError] = useState<string | undefined>(undefined)
  const [defKind, setDefKind] = useState<'all' | SkillKind>('all')
  const [defLabel, setDefLabel] = useState('all')
  const [defQuery, setDefQuery] = useState('')
  const [defVisible, setDefVisible] = useState(30)
  const [defBusy, setDefBusy] = useState<string | undefined>(undefined)
  const [defImported, setDefImported] = useState<CloudSkillDefinitionImportView | undefined>(undefined)
  /** 投稿（B5）：选团队 + 本地包路径；投出去的是待审包，本地库一个字节都不改。 */
  const [teams, setTeams] = useState<readonly CloudTeam[]>([])
  const [teamId, setTeamId] = useState<number | undefined>(undefined)
  /** 团队列表拉取失败的原因：与"真的没有团队"分开说，否则会把人引去建团队而不是查网络。 */
  const [teamError, setTeamError] = useState<string | undefined>(undefined)
  const [submitSource, setSubmitSource] = useState('')
  const [submitBusy, setSubmitBusy] = useState(false)
  const [submitted, setSubmitted] = useState<CloudSkillSubmitView | undefined>(undefined)
  /** 审核（B5）：待审列表 + 展开的全文 + 审核意见。 */
  const [submissions, setSubmissions] = useState<readonly CloudPackSummary[]>([])
  const [reviewLoading, setReviewLoading] = useState(false)
  const [reviewError, setReviewError] = useState<string | undefined>(undefined)
  const [reviewBusyId, setReviewBusyId] = useState<string | undefined>(undefined)
  const [detailId, setDetailId] = useState<string | undefined>(undefined)
  const [detail, setDetail] = useState<CloudSkillSubmissionView | undefined>(undefined)
  const [reviewNote, setReviewNote] = useState('')

  /** 读取当前库；失败保留旧列表并在顶部报原因。 */
  const load = async (target: SkillKind): Promise<void> => {
    setLoading(true)
    setError(undefined)
    try {
      setSkills(await api.listSkills(target))
    } catch (thrown) {
      setError(`${t('skillLoadFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!cloud) void load(kind)
  }, [kind, cloud])

  /** 订阅清单：只是"哪些包我已经导入过"，失败时当作没订阅（不影响列包与导入）。 */
  const loadSubscriptions = async (): Promise<void> => {
    try {
      setCloudSubs(await api.listCloudSkillSubscriptions())
    } catch {
      setCloudSubs([])
    }
  }

  /** 云端散条技能：失败清空列表并说明原因，不拿上一账号的缓存冒充当前可见条目。 */
  const loadDefinitions = async (force = false): Promise<void> => {
    setDefinitionsLoading(true)
    setDefinitionsError(undefined)
    try {
      setDefinitions(await api.listCloudSkillDefinitions({ force }))
    } catch (thrown) {
      setDefinitions([])
      setDefinitionsError(`${t('skillCloudFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`)
    } finally {
      setDefinitionsLoading(false)
    }
  }

  /** 云端库：只读列包；失败保留旧列表并把原因摆在页内。 */
  const loadCloud = async (): Promise<void> => {
    setCloudLoading(true)
    setCloudError(undefined)
    try {
      const [packs] = await Promise.all([api.listCloudSkillPacks(), loadSubscriptions()])
      setCloudPacks(packs)
    } catch (thrown) {
      setCloudError(`${t('skillCloudFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`)
    } finally {
      setCloudLoading(false)
    }
  }

  /**
   * 待审投稿列表：按团队拉。
   *
   * 单独 catch：待审区挂了不该影响列包与导入——用户还能正常用云端库，
   * 只是暂时看不到审核队列。
   */
  const loadSubmissions = async (target?: number): Promise<void> => {
    const wanted = target ?? teamId
    if (wanted === undefined) {
      setSubmissions([])
      return
    }
    setReviewLoading(true)
    setReviewError(undefined)
    try {
      setSubmissions(await api.listCloudSkillSubmissions({ teamId: wanted }))
    } catch (thrown) {
      setReviewError(`${t('skillCloudReviewFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`)
    } finally {
      setReviewLoading(false)
    }
  }

  /**
   * 团队列表：投稿与审核都要选目标团队。
   *
   * 拿到团队后顺手拉一次待审列表——两个动作共用同一个 teamId，分成两次点击没必要。
   */
  const loadTeams = async (): Promise<void> => {
    try {
      const list = await api.listCloudSkillTeams()
      setTeams(list)
      setTeamError(undefined)
      const chosen = teamId ?? list[0]?.id
      setTeamId(current => current ?? list[0]?.id)
      await loadSubmissions(chosen)
    } catch (thrown) {
      // 团队接口失败要如实说：空列表和"拉取失败"是两件事。混成一句
      // "你还没有加入任何团队"会把人引去建团队，而真正的问题是网络或服务端。
      setTeams([])
      setSubmissions([])
      setTeamError(`${t('skillCloudTeamsFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`)
    }
  }

  /**
   * 登录态变更（本仓或左下胶囊任一侧登录/登出）后自动重拉云端数据。
   *
   * 云端库把「还没登录」当成面板错误留在 state 里；重新登录只刷新顶栏的话，
   * 这里会一直挂着旧的未登录提示，看起来像技能库没有同步。用 ref 持有最新
   * 的加载函数，避免事件监听拿到第一帧的闭包。
   */
  const cloudReloadRef = useRef<() => void>(() => {})
  cloudReloadRef.current = () => {
    // 换账号或登出后旧账号的包、团队与待审列表不能继续当当前结果展示。
    setCloudPacks([])
    setCloudSubs([])
    setTeams([])
    setSubmissions([])
    setTeamError(undefined)
    void loadCloud()
    void loadTeams()
    void loadDefinitions(true)
  }
  useEffect(() => {
    if (!cloud) return undefined
    const onAuthChanged = (): void => { cloudReloadRef.current() }
    window.addEventListener(AUTH_CHANGED_EVENT, onAuthChanged)
    return () => { window.removeEventListener(AUTH_CHANGED_EVENT, onAuthChanged) }
  }, [cloud])

  /** 展开 / 收起一份投稿的全文；收起时清掉审核意见，避免串到下一条。 */
  const toggleDetail = async (item: CloudPackSummary): Promise<void> => {
    if (detailId === item.id) {
      setDetailId(undefined)
      setDetail(undefined)
      setReviewNote('')
      return
    }
    setDetailId(item.id)
    setDetail(undefined)
    setReviewNote('')
    try {
      setDetail(await api.getCloudSkillSubmission(item.id))
    } catch (thrown) {
      setDetailId(undefined)
      onNotice(`${t('skillCloudReviewFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    }
  }

  /**
   * 通过 / 驳回。
   *
   * 驳回必须写意见——服务端也挡这道，这里提前挡是为了不让用户白点一次再看到报错。
   */
  const decide = async (item: CloudPackSummary, decision: 'approve' | 'reject'): Promise<void> => {
    const note = reviewNote.trim()
    if (decision === 'reject' && note === '') {
      onNotice(t('skillCloudReviewNoteRequired'), 'error')
      return
    }
    setReviewBusyId(item.id)
    try {
      const result: CloudSkillReviewView = await api.reviewCloudSkillSubmission({
        packId: item.id,
        decision,
        ...note === '' ? {} : { note },
      })
      onNotice(
        t(decision === 'approve' ? 'skillCloudReviewApproved' : 'skillCloudReviewRejectedDone')
          .replace('{name}', result.pack.name)
          .replace('{version}', result.pack.version),
        'info',
      )
      setDetailId(undefined)
      setDetail(undefined)
      setReviewNote('')
      await loadSubmissions()
      // 通过之后包进了团队库，云端列表要跟着变（驳回不进列表，不用刷）。
      if (decision === 'approve') await loadCloud()
    } catch (thrown) {
      onNotice(`${t('skillCloudReviewFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    } finally {
      setReviewBusyId(undefined)
    }
  }

  /** 晋升官方库：只有平台管理员能成，其他人由服务端 403，界面如实显示。 */
  const promotePack = async (item: CloudPackSummary): Promise<void> => {
    setCloudBusy(item.id)
    try {
      const result = await api.promoteCloudSkillPack({ packId: item.id })
      onNotice(
        t('skillCloudPromoted')
          .replace('{name}', result.pack.name)
          .replace('{version}', result.pack.version),
        'info',
      )
      await loadCloud()
    } catch (thrown) {
      onNotice(`${t('skillCloudPromoteFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    } finally {
      setCloudBusy(undefined)
    }
  }

  /** 投稿：把本地技能包上传到团队待审区；不导入、不改本地库。 */
  const submitPack = async (): Promise<void> => {
    if (teamId === undefined) {
      onNotice(t('skillCloudSubmitNoTeams'), 'error')
      return
    }
    setSubmitBusy(true)
    setSubmitted(undefined)
    try {
      const result = await api.submitCloudSkillPack({ teamId, path: submitSource.trim() })
      setSubmitted(result)
      onNotice(
        t('skillCloudSubmitDone')
          .replace('{name}', result.submission.name)
          .replace('{version}', result.submission.version)
          .replace('{skills}', String(result.submission.counts.skills))
          .replace('{prompts}', String(result.submission.counts.prompts))
          .replace('{workflows}', String(result.submission.counts.workflows)),
        'info',
      )
      // 投完立刻刷一次待审队列：否则刚投的那条不在列表里，用户会以为没投上。
      await loadSubmissions()
    } catch (thrown) {
      onNotice(`${t('skillCloudFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    } finally {
      setSubmitBusy(false)
    }
  }

  /** 拉取云端包并导入：同 id 生成副本，不覆盖用户改过的版本。 */
  const syncCloud = async (item: CloudPackSummary): Promise<void> => {
    setCloudBusy(item.id)
    setCloudError(undefined)
    try {
      const result = await api.syncCloudSkillPack({
        id: item.id,
        ...item.version === undefined || item.version === '' ? {} : { version: item.version },
        ...projectId === undefined ? {} : { projectId },
      })
      setCloudImported(result)
      onNotice(
        t('skillCloudSynced')
          .replace('{name}', result.pack.name)
          .replace('{version}', result.pack.version)
          .replace('{skills}', String(result.imported.skills))
          .replace('{prompts}', String(result.imported.prompts))
          .replace('{workflows}', String(result.imported.workflows)),
        result.imported.rejected.length === 0 ? 'info' : 'error',
      )
      // 订阅没记上不推翻"导入成功"：技能已经在本地了，只是面板不会打"已订阅"标记。
      if (!result.subscribed) {
        onNotice(
          `${t('skillCloudSubscribeFailed')}：${result.subscribeError ?? ''}`.trim(),
          'error',
        )
      }
      await load(kind)
      await loadSubscriptions()
      await onSkillsChanged()
    } catch (thrown) {
      onNotice(`${t('skillCloudFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    } finally {
      setCloudBusy(undefined)
    }
  }

  /** 单条导入：同 id 已被本地占用时宿主生成副本，绝不覆盖用户改过的版本。 */
  const importDefinition = async (entry: CloudSkillDefinitionView): Promise<void> => {
    setDefBusy(entry.slug)
    setDefImported(undefined)
    try {
      const result = await api.importCloudSkillDefinition({ slug: entry.slug })
      setDefImported(result)
      onNotice(
        t(result.copied ? 'skillCloudImportedOneCopy' : 'skillCloudImportedOne').replace('{name}', result.skill.name),
        'info',
      )
      // 导入落在当前 kind 库；切回对应页签就能看到它。
      await load(result.skill.kind)
      await onSkillsChanged()
    } catch (thrown) {
      onNotice(`${t('skillCloudFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    } finally {
      setDefBusy(undefined)
    }
  }

  /** 导入后刷新列表，并让依赖启用状态的界面一起更新。 */
  const importSkill = async (): Promise<void> => {
    const trimmed = source.trim()
    if (trimmed === '') return
    setBusyId('import')
    try {
      const imported = await api.importSkill({ kind, source: trimmed })
      onNotice(t('skillImportDone').replace('{name}', imported.name), 'info')
      setSource('')
      await load(kind)
      await onSkillsChanged()
    } catch (thrown) {
      onNotice(`${t('skillImportFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    } finally {
      setBusyId(undefined)
    }
  }

  /** 启用 / 禁用：内置技能也允许。 */
  const toggle = async (skill: SkillRecord): Promise<void> => {
    setBusyId(skill.id)
    try {
      const updated = await api.toggleSkill(skill.id, !skill.enabled)
      setSkills(current => current.map(candidate => (candidate.id === updated.id ? updated : candidate)))
      await onSkillsChanged()
    } catch (thrown) {
      onNotice(`${t('skillLoadFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    } finally {
      setBusyId(undefined)
    }
  }

  /** 删除用户技能；宿主会先备份，内置技能由宿主拒绝。 */
  const remove = async (skill: SkillRecord): Promise<void> => {
    if (!window.confirm(t('skillRemoveConfirm').replace('{name}', skill.name))) return
    setBusyId(skill.id)
    try {
      await api.removeSkill(skill.id)
      onNotice(t('skillRemoved').replace('{name}', skill.name), 'info')
      await load(kind)
      await onSkillsChanged()
    } catch (thrown) {
      onNotice(`${t('skillLoadFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    } finally {
      setBusyId(undefined)
    }
  }

  /** 在文件管理器里打开技能目录。 */
  const reveal = async (skill: SkillRecord): Promise<void> => {
    try {
      const result = await api.revealSkill(skill.id)
      if (!result.ok) onNotice(result.reason ?? result.path, 'error')
    } catch (thrown) {
      onNotice(`${t('skillLoadFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    }
  }

  /** 打包导出：技能 + （有项目时的）提示词与工作流模板。 */
  const exportPack = async (): Promise<void> => {
    setPackBusy('export')
    setPackImported(undefined)
    try {
      const pack = await api.exportSkillPack({
        includeBuiltins: packBuiltins,
        name: packName.trim() === '' ? undefined : packName.trim(),
        version: packVersion.trim() === '' ? undefined : packVersion.trim(),
        ...packAuthor.trim() === '' ? {} : { author: packAuthor.trim() },
        ...projectId === undefined ? {} : { projectId },
      })
      setPackExport(pack)
      onNotice(t('skillPackExported').replace('{path}', pack.path), 'info')
    } catch (thrown) {
      onNotice(`${t('skillPackFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    } finally {
      setPackBusy(undefined)
    }
  }

  /** 预检：只读，不落地。把"会导入几条 / 哪些会生成副本 / 哪些被拒"先摆出来。 */
  const inspectPack = async (): Promise<void> => {
    const trimmed = packSource.trim()
    if (trimmed === '') return
    setPackBusy('inspect')
    setPackImported(undefined)
    try {
      setPackInspection(await api.inspectSkillPack({
        path: trimmed,
        ...projectId === undefined ? {} : { projectId },
      }))
    } catch (thrown) {
      setPackInspection(undefined)
      onNotice(`${t('skillPackFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    } finally {
      setPackBusy(undefined)
    }
  }

  /** 确认导入：同 id 生成副本（宿主保证不覆盖已有技能）。 */
  const importPack = async (): Promise<void> => {
    const trimmed = packSource.trim()
    if (trimmed === '') return
    setPackBusy('import')
    try {
      const result = await api.importSkillPack({
        path: trimmed,
        ...projectId === undefined ? {} : { projectId },
      })
      setPackImported(result)
      onNotice(
        t('skillPackImported')
          .replace('{skills}', String(result.skills))
          .replace('{prompts}', String(result.prompts))
          .replace('{workflows}', String(result.workflows)),
        result.rejected.length === 0 ? 'info' : 'error',
      )
      setPackInspection(undefined)
      await load(kind)
      await onSkillsChanged()
    } catch (thrown) {
      onNotice(`${t('skillPackFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    } finally {
      setPackBusy(undefined)
    }
  }

  /** 手动新建一条技能。 */
  const saveDraft = async (): Promise<void> => {
    if (draftName.trim() === '' || draftPrompt.trim() === '') return
    setBusyId('create')
    try {
      const saved = await api.saveSkill({
        kind,
        name: draftName.trim(),
        prompt: draftPrompt.trim(),
        ...draftDescription.trim() === '' ? {} : { description: draftDescription.trim() },
      })
      onNotice(t('skillSaved').replace('{name}', saved.name), 'info')
      setDraftName('')
      setDraftDescription('')
      setDraftPrompt('')
      setCreating(false)
      await load(kind)
      await onSkillsChanged()
    } catch (thrown) {
      onNotice(`${t('skillImportFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    } finally {
      setBusyId(undefined)
    }
  }

  /**
   * 分类只取内容类标签：作者名和 director/reverse 已经分别有搜索与页签，
   * 摆成一堆 chip 只会把真正有用的「分镜 / 通用 / 视频」挤下去。
   *
   * 生产数据里抓取条目的来源标签/origin 是 `liblib.tv`（版权与溯源标记，不能改库），
   * 界面统一显示为品牌名 `ThreeVideo`：分类按钮、条目 chip 与筛选键三处都走同一映射。
   */
  const definitionCategories = useMemo(() => {
    const counts = new Map<string, number>()
    for (const entry of definitions) {
      for (const label of entry.labels) {
        if (label.startsWith('作者:') || label === '导演库' || label === '逆向库' || label === '制作库' || label === '内置') continue
        const shown = displayCloudCategory(label)
        counts.set(shown, (counts.get(shown) ?? 0) + 1)
      }
    }
    return [...counts.entries()]
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .slice(0, 10)
      .map(([label, count]) => ({ label, count }))
  }, [definitions])

  const filteredDefinitions = useMemo(() => {
    const needle = defQuery.trim().toLocaleLowerCase()
    return definitions.filter(entry => {
      if (defKind !== 'all' && entry.kind !== defKind) return false
      if (defLabel !== 'all' && !entry.labels.some(label => displayCloudCategory(label) === defLabel)) return false
      if (needle === '') return true
      return `${entry.name} ${entry.description} ${entry.slug} ${entry.labels.map(displayCloudCategory).join(' ')}`
        .toLocaleLowerCase().includes(needle)
    })
  }, [definitions, defKind, defLabel, defQuery])

  // 换筛选就回到第一页，否则从 60 条切到只剩 3 条时按钮还以为自己有下一页。
  useEffect(() => { setDefVisible(30) }, [defKind, defLabel, defQuery])

  return (
    <div className="iv-skill-library" data-skill-library="true">
      <span className="iv-meta">{t('skillsPaneDesc')}</span>

      <div className="iv-skill-bar">
        <div className="iv-skill-tabs" role="tablist" aria-label={t('skillsPaneTitle')}>
          {SKILL_KINDS.map(candidate => (
            <button
              key={candidate}
              type="button"
              role="tab"
              aria-selected={!cloud && kind === candidate}
              className={`iv-btn iv-btn--sm${!cloud && kind === candidate ? ' iv-btn--acc' : ''}`}
              data-skill-kind-tab={candidate}
              title={t(KIND_META[candidate].desc)}
              onClick={() => { setCloud(false); setKind(candidate) }}
            >
              {t(KIND_META[candidate].label)}
            </button>
          ))}
          <button
            type="button"
            role="tab"
            aria-selected={cloud}
            className={`iv-btn iv-btn--sm${cloud ? ' iv-btn--acc' : ''}`}
            data-skill-cloud-tab="true"
            title={t('skillCloudDesc')}
            onClick={() => { setCloud(true); void loadCloud(); void loadTeams(); void loadDefinitions() }}
          >
            {t('skillCloudTab')}
          </button>
        </div>
        <button
          type="button"
          className="iv-btn iv-btn--ghost iv-btn--sm"
          data-skills-refresh="true"
          disabled={cloud ? cloudLoading || definitionsLoading : loading}
          onClick={() => {
            if (!cloud) { void load(kind); return }
            void loadCloud()
            void loadTeams()
            void loadDefinitions(true)
          }}
        >
          {t('skillsRefresh')}
        </button>
      </div>
      {cloud ? null : <span className="iv-meta" data-skill-kind-desc="true">{t(KIND_META[kind].desc)}</span>}

      {cloud ? (
        <div className="iv-skill-cloud" data-skill-cloud="true">
          <span className="iv-meta">{t('skillCloudDesc')}</span>
          {cloudError === undefined ? null : (
            <div className="iv-alert" data-skill-cloud-error="true" role="alert">
              <Icon name="alert" size={12} />
              <span>{cloudError}</span>
            </div>
          )}
          {cloudLoading ? <span className="iv-meta" data-skill-cloud-loading="true">{t('skillsRefresh')}…</span> : null}
          <div className="iv-meta" data-skill-cloud-packs-title="true">
            {t('skillCloudPacksTitle')}：{t('skillCloudPacksDesc')}
          </div>
          <div className="iv-prompt-lib" data-skill-cloud-list="true">
            {cloudPacks.length === 0
              ? <span className="iv-meta" data-skill-cloud-empty="true">{t('skillCloudEmpty')}</span>
              : cloudPacks.map(item => {
                  const subscription = cloudSubs.find(candidate => candidate.packSlug === item.slug)
                  return (
                    <div className="iv-prompt-row" key={item.id} data-skill-cloud-item={item.slug}>
                      <span className="iv-ellipsis" title={item.description === '' ? item.name : `${item.name}：${item.description}`}>
                        {item.name} v{item.version}
                      </span>
                      <span className="iv-chip">{displayVisibility(item.visibility, t)}</span>
                      {subscription === undefined || !subscription.available
                        ? null
                        : (
                            <span
                              className="iv-chip"
                              data-skill-cloud-state={subscription.outdated ? 'outdated' : 'subscribed'}
                            >
                              {t(subscription.outdated ? 'skillCloudOutdated' : 'skillCloudSubscribed')}
                            </span>
                          )}
                      <button
                        type="button"
                        className="iv-btn iv-btn--sm"
                        data-skill-cloud-sync={item.id}
                        disabled={cloudBusy !== undefined}
                        onClick={() => { void syncCloud(item) }}
                      >
                        {t('skillCloudSync')}
                      </button>
                      {/* 已通过的团队包才能晋升；是不是管理员由服务端说了算 */}
                      {item.status === 'approved' && item.visibility === 'team'
                        ? (
                            <button
                              type="button"
                              className="iv-btn iv-btn--ghost iv-btn--sm"
                              data-skill-cloud-promote={item.id}
                              disabled={cloudBusy !== undefined}
                              onClick={() => { void promotePack(item) }}
                            >
                              {t('skillCloudPromote')}
                            </button>
                          )
                        : null}
                    </div>
                  )
                })}
          </div>

          {/* 散条技能（B6）：903 条 liblib.tv 技能没被打进任何包，这里才是它们的入口。 */}
          <section className="iv-skill-cloud-defs" data-skill-cloud-definitions="true">
            <div className="iv-meta">
              {t('skillCloudDefinitionsTitle').replace('{count}', String(definitions.length))}
            </div>
            <div className="iv-meta">{t('skillCloudDefinitionsDesc')}</div>
            {definitionsError === undefined ? null : (
              <div className="iv-alert" data-skill-cloud-definitions-error="true" role="alert">
                <Icon name="alert" size={12} />
                <span>{definitionsError}</span>
              </div>
            )}
            <div className="iv-meta" data-skill-cloud-def-kind-label="true">{t('skillCloudDefKindLabel')}</div>
            <div className="iv-skill-tabs" data-skill-cloud-def-kind-filter="true" role="tablist">
              <button
                type="button" role="tab" aria-selected={defKind === 'all'}
                className={`iv-btn iv-btn--sm${defKind === 'all' ? ' iv-btn--acc' : ''}`}
                data-skill-cloud-def-kind="all"
                onClick={() => { setDefKind('all') }}
              >
                {t('skillCloudCategoryAll')}
              </button>
              {SKILL_KINDS.map(candidate => (
                <button
                  key={candidate}
                  type="button" role="tab" aria-selected={defKind === candidate}
                  className={`iv-btn iv-btn--sm${defKind === candidate ? ' iv-btn--acc' : ''}`}
                  data-skill-cloud-def-kind={candidate}
                  onClick={() => { setDefKind(candidate) }}
                >
                  {t(KIND_META[candidate].label)}
                </button>
              ))}
            </div>
            <input
              className="iv-input"
              data-skill-cloud-def-search="true"
              value={defQuery}
              placeholder={t('skillCloudDefSearchPlaceholder')}
              aria-label={t('skillCloudDefSearchPlaceholder')}
              onChange={event => { setDefQuery(event.target.value) }}
            />
            <div className="iv-meta" data-skill-cloud-def-category-label="true">{t('skillCloudDefCategoryLabel')}</div>
            <div className="iv-skill-tabs" data-skill-cloud-def-categories="true">
              <button
                type="button"
                className={`iv-btn iv-btn--sm${defLabel === 'all' ? ' iv-btn--acc' : ''}`}
                data-skill-cloud-def-label="all"
                onClick={() => { setDefLabel('all') }}
              >
                {t('skillCloudCategoryAll')}
              </button>
              {definitionCategories.map(category => (
                <button
                  key={category.label}
                  type="button"
                  className={`iv-btn iv-btn--sm${defLabel === category.label ? ' iv-btn--acc' : ''}`}
                  data-skill-cloud-def-label={category.label}
                  onClick={() => { setDefLabel(category.label) }}
                >
                  {`${category.label} (${category.count})`}
                </button>
              ))}
            </div>
            <div className="iv-prompt-lib" data-skill-cloud-def-list="true">
              {definitionsLoading
                ? <span className="iv-meta" data-skill-cloud-def-loading="true">{t('skillsRefresh')}…</span>
                : filteredDefinitions.length === 0
                  ? <span className="iv-meta" data-skill-cloud-def-empty="true">{t('skillCloudDefEmpty')}</span>
                  : filteredDefinitions.slice(0, defVisible).map(entry => {
                      const category = entry.labels.find(label =>
                        !label.startsWith('作者:') && label !== CLOUD_SOURCE_LABEL && label !== '内置'
                        && label !== '导演库' && label !== '逆向库' && label !== '制作库')
                      return (
                        <div className="iv-prompt-row" key={entry.slug} data-skill-cloud-def-item={entry.slug}>
                          <span
                            className="iv-ellipsis"
                            title={entry.description === '' ? entry.name : `${entry.name}：${entry.description}`}
                          >
                            {entry.name}
                          </span>
                          <span className="iv-chip">
                            {t(KIND_META[entry.kind].label)}
                          </span>
                          <span className="iv-chip">{displayCloudCategory(category ?? entry.origin)}</span>
                          <button
                            type="button"
                            className="iv-btn iv-btn--sm"
                            data-skill-cloud-def-import={entry.slug}
                            disabled={defBusy !== undefined}
                            onClick={() => { void importDefinition(entry) }}
                          >
                            {t('skillCloudImportOne')}
                          </button>
                        </div>
                      )
                    })}
            </div>
            <div className="iv-meta" data-skill-cloud-def-count="true">
              {t('skillCloudDefCount')
                .replace('{shown}', String(Math.min(defVisible, filteredDefinitions.length)))
                .replace('{total}', String(filteredDefinitions.length))}
            </div>
            {filteredDefinitions.length <= defVisible
              ? null
              : (
                  <button
                    type="button"
                    className="iv-btn iv-btn--ghost iv-btn--sm"
                    data-skill-cloud-def-more="true"
                    onClick={() => { setDefVisible(count => count + 30) }}
                  >
                    {t('skillCloudDefMore')}
                  </button>
                )}
            {defImported === undefined ? null : (
              <div className="iv-skill-pack-preview" data-skill-cloud-def-imported="true">
                <span className="iv-meta">
                  {t(defImported.copied ? 'skillCloudImportedOneCopy' : 'skillCloudImportedOne')
                    .replace('{name}', defImported.skill.name)}
                </span>
              </div>
            )}
          </section>

          {cloudImported === undefined
            ? null
            : (
                <div className="iv-skill-pack-preview" data-skill-cloud-imported="true">
                  <span className="iv-meta">
                    {t('skillPackImported')
                      .replace('{skills}', String(cloudImported.imported.skills))
                      .replace('{prompts}', String(cloudImported.imported.prompts))
                      .replace('{workflows}', String(cloudImported.imported.workflows))}
                  </span>
                  {cloudImported.imported.rejected.length === 0
                    ? null
                    : cloudImported.imported.rejected.map(issue => (
                        <span className="iv-meta" key={`${issue.path}:${issue.reason}`}>{issue.path}：{issue.reason}</span>
                      ))}
                </div>
              )}
          <div className="iv-skill-import" data-skill-cloud-submit-row="true">
            <span className="iv-meta">{t('skillCloudSubmitLabel')}</span>
            {teamError === undefined ? null : (
              <div className="iv-alert" data-skill-cloud-teams-error="true" role="alert">
                <Icon name="alert" size={12} />
                <span>{teamError}</span>
              </div>
            )}
            {teamError !== undefined
              ? null
              : teams.length === 0
                ? <span className="iv-meta" data-skill-cloud-no-teams="true">{t('skillCloudSubmitNoTeams')}</span>
                : (
                    <select
                      className="iv-input"
                      data-skill-cloud-team="true"
                      aria-label={t('skillCloudSubmitLabel')}
                      value={teamId === undefined ? '' : String(teamId)}
                      onChange={event => {
                        const next = Number(event.target.value)
                        setTeamId(next)
                        // 换团队就把展开的稿子与意见清掉：那是上一个团队的上下文。
                        setDetailId(undefined)
                        setDetail(undefined)
                        setReviewNote('')
                        void loadSubmissions(next)
                      }}
                    >
                      {teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
                    </select>
                  )}
            <input
              className="iv-input"
              value={submitSource}
              data-skill-cloud-submit-source="true"
              placeholder={t('skillCloudSubmitPlaceholder')}
              aria-label={t('skillCloudSubmitPlaceholder')}
              onChange={event => { setSubmitSource(event.target.value) }}
              onKeyDown={event => {
                if (event.key === 'Enter' && teamId !== undefined && submitSource.trim() !== '') void submitPack()
              }}
            />
            <button
              type="button"
              className="iv-btn iv-btn--sm"
              data-skill-cloud-submit="true"
              disabled={submitBusy || teamId === undefined || submitSource.trim() === ''}
              onClick={() => { void submitPack() }}
            >
              {t('skillCloudSubmitAction')}
            </button>
          </div>
          {submitted === undefined
            ? null
            : (
                <div className="iv-skill-pack-preview" data-skill-cloud-submitted="true">
                  <span className="iv-meta">
                    {t('skillCloudSubmitDone')
                      .replace('{name}', submitted.submission.name)
                      .replace('{version}', submitted.submission.version)
                      .replace('{skills}', String(submitted.submission.counts.skills))
                      .replace('{prompts}', String(submitted.submission.counts.prompts))
                      .replace('{workflows}', String(submitted.submission.counts.workflows))}
                  </span>
                  {submitted.rejected.length === 0
                    ? null
                    : (
                        <>
                          <span className="iv-meta">{t('skillCloudSubmitRejected')}</span>
                          {submitted.rejected.map(issue => (
                            <span className="iv-meta" key={`${issue.path}:${issue.reason}`}>{issue.path}：{issue.reason}</span>
                          ))}
                        </>
                      )}
                </div>
              )}
          {/* 待审投稿（B5）：团队成员在这里读全文、通过或驳回；决定都写回云端 */}
          <div className="iv-skill-review" data-skill-cloud-review="true">
            <div className="iv-skill-review-head">
              <span className="iv-meta">{t('skillCloudReviewTitle')}</span>
              <button
                type="button"
                className="iv-btn iv-btn--ghost iv-btn--sm"
                data-skill-cloud-review-refresh="true"
                disabled={reviewLoading || teamId === undefined}
                onClick={() => { void loadSubmissions() }}
              >
                {t('skillCloudReviewRefresh')}
              </button>
            </div>
            {reviewError === undefined
              ? null
              : (
                  <div className="iv-alert" data-skill-cloud-review-error="true" role="alert">
                    <Icon name="alert" size={12} />
                    <span>{reviewError}</span>
                  </div>
                )}
            {teamId === undefined
              ? null
              : reviewLoading
                ? <span className="iv-meta" data-skill-cloud-review-loading="true">{t('skillCloudReviewRefresh')}…</span>
                : submissions.length === 0
                  ? <span className="iv-meta" data-skill-cloud-review-empty="true">{t('skillCloudReviewEmpty')}</span>
                  : (
                      <div className="iv-prompt-lib" data-skill-cloud-review-list="true">
                        {submissions.map(item => {
                          const expanded = detailId === item.id
                          return (
                            <div key={item.id} data-skill-cloud-submission={item.id}>
                              <div className="iv-prompt-row">
                                <span className="iv-ellipsis" title={item.name}>{item.name} v{item.version}</span>
                                <span className="iv-chip" data-skill-cloud-submission-state={item.status ?? 'pending'}>
                                  {t(item.status === 'rejected' ? 'skillCloudReviewRejectedState' : 'skillCloudReviewPending')}
                                </span>
                                {item.selfReviewed === true
                                  ? <span className="iv-chip iv-chip--warn">{t('skillCloudReviewSelf')}</span>
                                  : null}
                                <button
                                  type="button"
                                  className="iv-btn iv-btn--ghost iv-btn--sm"
                                  data-skill-cloud-submission-open={item.id}
                                  onClick={() => { void toggleDetail(item) }}
                                >
                                  {t(expanded ? 'skillCloudReviewClose' : 'skillCloudReviewOpen')}
                                </button>
                                <button
                                  type="button"
                                  className="iv-btn iv-btn--acc iv-btn--sm"
                                  data-skill-cloud-submission-approve={item.id}
                                  disabled={reviewBusyId !== undefined}
                                  onClick={() => { void decide(item, 'approve') }}
                                >
                                  {t('skillCloudReviewApprove')}
                                </button>
                                <button
                                  type="button"
                                  className="iv-btn iv-btn--ghost iv-btn--sm"
                                  data-skill-cloud-submission-reject={item.id}
                                  disabled={reviewBusyId !== undefined}
                                  onClick={() => { void decide(item, 'reject') }}
                                >
                                  {t('skillCloudReviewReject')}
                                </button>
                              </div>
                              {!expanded ? null : (
                                <div className="iv-skill-pack-preview" data-skill-cloud-submission-detail={item.id}>
                                  {detail === undefined
                                    ? <span className="iv-meta">{t('skillsRefresh')}…</span>
                                    : (
                                        <>
                                          <span className="iv-meta">
                                            {t('skillPackSummary')
                                              .replace('{skills}', String(detail.counts.skills))
                                              .replace('{prompts}', String(detail.counts.prompts))
                                              .replace('{workflows}', String(detail.counts.workflows))}
                                          </span>
                                          {item.reviewNote === undefined
                                            ? null
                                            : (
                                                <span className="iv-meta" data-skill-cloud-submission-note="true">
                                                  {t('skillCloudReviewAuthorNote')}：{item.reviewNote}
                                                </span>
                                              )}
                                          {detail.skills.map((entry, index) => (
                                            <details className="iv-disclosure" key={`skill:${index}:${entry.name}`}>
                                              <summary className="iv-disclosure-head">
                                                <span className="iv-ellipsis">{entry.name}</span>
                                                <Icon name="chevron" size={10} className="iv-caret" />
                                              </summary>
                                              <div className="iv-disclosure-body">
                                                <pre className="iv-skill-review-text">{entry.prompt}</pre>
                                              </div>
                                            </details>
                                          ))}
                                          {detail.prompts.map((entry, index) => (
                                            <details className="iv-disclosure" key={`prompt:${index}:${entry.name}`}>
                                              <summary className="iv-disclosure-head">
                                                <span className="iv-ellipsis">{entry.name}</span>
                                                <Icon name="chevron" size={10} className="iv-caret" />
                                              </summary>
                                              <div className="iv-disclosure-body">
                                                <pre className="iv-skill-review-text">{entry.text}</pre>
                                              </div>
                                            </details>
                                          ))}
                                          {detail.workflows.map((entry, index) => (
                                            <span className="iv-meta" key={`workflow:${index}:${entry.name}`}>
                                              {t('skillCloudWorkflowSummary')
                                                .replace('{name}', entry.name)
                                                .replace('{nodes}', String(entry.nodes))
                                                .replace('{edges}', String(entry.edges))}
                                            </span>
                                          ))}
                                        </>
                                      )}
                                  <input
                                    className="iv-input iv-skill-review-note"
                                    value={reviewNote}
                                    data-skill-cloud-review-note="true"
                                    placeholder={t('skillCloudReviewNote')}
                                    aria-label={t('skillCloudReviewNote')}
                                    onChange={event => { setReviewNote(event.target.value) }}
                                  />
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
          </div>
        </div>
      ) : (
        <>
      {error === undefined ? null : <div className="iv-alert" data-skill-error="true" role="alert">
        <Icon name="alert" size={12} />
        <span>{error}</span>
      </div>}
      {loading ? <span className="iv-meta" data-skill-loading="true">{t('skillsRefresh')}…</span> : null}

      <div className="iv-skill-import" data-skill-import-hint="true" title={t('skillImportEntryHint')}>
        <span className="iv-meta">{t('skillImportLabel')}</span>
        <input
          className="iv-input"
          value={source}
          data-skill-import-source="true"
          placeholder={t('skillImportPlaceholder')}
          aria-label={t('skillImportLabel')}
          onChange={event => { setSource(event.target.value) }}
          onKeyDown={event => {
            if (event.key === 'Enter') void importSkill()
          }}
        />
        <button
          type="button"
          className="iv-btn iv-btn--sm"
          data-skill-import="true"
          disabled={busyId === 'import' || source.trim() === ''}
          title={source.trim() === '' ? t('skillImportNeedsSource') : t('skillImportAction')}
          onClick={() => { void importSkill() }}
        >
          {t('skillImportAction')}
        </button>
      </div>

      <div className="iv-prompt-lib" data-skill-list="true">
        {skills.length === 0
          ? <span className="iv-meta" data-skill-empty="true">{t('skillEmpty')}</span>
          : skills.map(skill => (
              <div className="iv-prompt-row" key={skill.id} data-skill-item={skill.id} data-skill-builtin={skill.builtin ? 'true' : 'false'}>
                <span className="iv-ellipsis" title={skill.description === '' ? skill.name : `${skill.name}：${skill.description}`}>
                  {skill.name}
                </span>
                {skill.builtin ? <span className="iv-chip">{t('skillBuiltin')}</span> : null}
                {skill.enabled ? null : <span className="iv-chip iv-chip--warn">{t('skillDisabled')}</span>}
                <button
                  type="button"
                  className="iv-btn iv-btn--ghost iv-btn--sm"
                  data-skill-toggle={skill.id}
                  disabled={busyId === skill.id}
                  onClick={() => { void toggle(skill) }}
                >
                  {skill.enabled ? t('skillToggleOff') : t('skillToggleOn')}
                </button>
                <button
                  type="button"
                  className="iv-btn iv-btn--ghost iv-btn--sm"
                  data-skill-reveal={skill.id}
                  onClick={() => { void reveal(skill) }}
                >
                  {t('skillReveal')}
                </button>
                {skill.builtin
                  ? <span className="iv-meta" title={t('skillBuiltinReadonly')}>{t('skillBuiltinReadonly')}</span>
                  : (
                      <button
                        type="button"
                        className="iv-btn iv-btn--icon iv-btn--sm"
                        data-skill-remove={skill.id}
                        aria-label={`${t('skillRemove')} ${skill.name}`}
                        disabled={busyId === skill.id}
                        onClick={() => { void remove(skill) }}
                      >
                        <Icon name="trash" size={11} />
                      </button>
                    )}
              </div>
            ))}
      </div>

      {/* 技能包（`P2-2`）：打包 / 预检 / 导入。默认折着——这是"换机器"时才用的动作 */}
      <details className="iv-disclosure iv-skill-pack" data-skill-pack="true">
        <summary className="iv-disclosure-head" data-skill-pack-hint="true" title={t('skillPackEntryHint')}>
          <Icon name="box" size={11} />{t('skillPackTitle')}
          <Icon name="chevron" size={10} className="iv-caret" />
        </summary>
        <div className="iv-disclosure-body iv-skill-pack-body">
          <span className="iv-meta">{t('skillPackDesc')}</span>
          <div className="iv-skill-pack-grid">
            <label className="iv-sb-field">
              <span className="iv-meta">{t('skillPackName')}</span>
              <input
                className="iv-input"
                value={packName}
                data-skill-pack-name="true"
                placeholder={t('skillPackName')}
                onChange={event => { setPackName(event.target.value) }}
              />
            </label>
            <label className="iv-sb-field">
              <span className="iv-meta">{t('skillPackVersion')}</span>
              <input
                className="iv-input"
                value={packVersion}
                data-skill-pack-version="true"
                placeholder="1.0.0"
                onChange={event => { setPackVersion(event.target.value) }}
              />
            </label>
            <label className="iv-sb-field">
              <span className="iv-meta">{t('skillPackAuthor')}</span>
              <input
                className="iv-input"
                value={packAuthor}
                data-skill-pack-author="true"
                placeholder={t('skillPackAuthor')}
                onChange={event => { setPackAuthor(event.target.value) }}
              />
            </label>
          </div>
          <label className="iv-inline-check">
            <input
              type="checkbox"
              checked={packBuiltins}
              data-skill-pack-builtins="true"
              onChange={event => { setPackBuiltins(event.target.checked) }}
            />
            <span className="iv-meta">{t('skillPackIncludeBuiltins')}</span>
          </label>
          <button
            type="button"
            className="iv-btn iv-btn--sm"
            data-skill-pack-export="true"
            disabled={packBusy !== undefined}
            onClick={() => { void exportPack() }}
          >
            <Icon name="download" size={11} />{t('skillPackExport')}
          </button>
          {packExport === undefined
            ? null
            : (
                <div className="iv-skill-pack-result" data-skill-pack-export-result="true">
                  <span className="iv-ellipsis" title={packExport.path}>{packExport.path}</span>
                  <span className="iv-meta">
                    {t('skillPackSummary')
                      .replace('{skills}', String(packExport.skills))
                      .replace('{prompts}', String(packExport.prompts))
                      .replace('{workflows}', String(packExport.workflows))}
                  </span>
                  {packExport.author === undefined
                    ? null
                    : (
                        <span className="iv-chip" data-skill-pack-export-author="true">
                          {t('skillPackAuthorLine').replace('{author}', packExport.author)}
                        </span>
                      )}
                </div>
              )}

          <div className="iv-skill-pack-grid">
            <input
              className="iv-input"
              value={packSource}
              data-skill-pack-source="true"
              placeholder={t('skillPackImportPlaceholder')}
              aria-label={t('skillPackImportPlaceholder')}
              onChange={event => { setPackSource(event.target.value) }}
            />
          </div>
          <div className="iv-skill-pack-actions">
            <button
              type="button"
              className="iv-btn iv-btn--ghost iv-btn--sm"
              data-skill-pack-inspect="true"
              title={packSource.trim() === '' ? t('skillPackInspectHint') : t('skillPackInspect')}
              disabled={packBusy !== undefined || packSource.trim() === ''}
              onClick={() => { void inspectPack() }}
            >
              {t('skillPackInspect')}
            </button>
            <button
              type="button"
              className="iv-btn iv-btn--acc iv-btn--sm"
              data-skill-pack-import="true"
              title={packInspection?.compatible === true ? t('skillPackDoImport') : t('skillPackImportHint')}
              disabled={packBusy !== undefined || packInspection === undefined || packInspection.compatible !== true}
              onClick={() => { void importPack() }}
            >
              <Icon name="upload" size={11} />{t('skillPackDoImport')}
            </button>
          </div>

          {packInspection === undefined
            ? null
            : (
                <div className="iv-skill-pack-preview" data-skill-pack-preview="true">
                  <span className="iv-meta" data-skill-pack-counts="true">
                    {t('skillPackSummary')
                      .replace('{skills}', String(packInspection.counts.skills))
                      .replace('{prompts}', String(packInspection.counts.prompts))
                      .replace('{workflows}', String(packInspection.counts.workflows))}
                    {` · ${packInspection.name} v${packInspection.version}`}
                    {packInspection.author === undefined
                      ? ''
                      : ` · ${t('skillPackAuthorLine').replace('{author}', packInspection.author)}`}
                  </span>
                  {packInspection.compatible ? null : (
                    <div className="iv-alert" data-skill-pack-incompatible="true" role="alert">
                      <Icon name="alert" size={12} />
                      <span>{packInspection.reason}</span>
                    </div>
                  )}
                  {packInspection.checksum.matches || packInspection.checksum.declared === undefined
                    ? null
                    : <span className="iv-chip iv-chip--warn" data-skill-pack-checksum="true">{t('skillPackChecksumBad')}</span>}
                  {packInspection.conflicts.length === 0
                    ? null
                    : (
                        <span className="iv-meta" data-skill-pack-conflicts="true">
                          {t('skillPackConflicts').replace('{count}', String(packInspection.conflicts.length))}
                          {`：${packInspection.conflicts.slice(0, 4).map(item => item.name).join('、')}`}
                          {packInspection.conflicts.length > 4 ? '…' : ''}
                        </span>
                      )}
                  {packInspection.rejected.length === 0
                    ? null
                    : (
                        <ul className="iv-skill-pack-rejected" data-skill-pack-rejected="true">
                          {packInspection.rejected.map(issue => (
                            <li key={`${issue.path}:${issue.reason}`}>{issue.path}：{issue.reason}</li>
                          ))}
                        </ul>
                      )}
                  {packInspection.warnings.map(warning => (
                    <span className="iv-meta" key={warning}>{warning}</span>
                  ))}
                </div>
              )}

          {packImported === undefined
            ? null
            : (
                <div className="iv-skill-pack-preview" data-skill-pack-imported="true">
                  <span className="iv-meta">
                    {t('skillPackImported')
                      .replace('{skills}', String(packImported.skills))
                      .replace('{prompts}', String(packImported.prompts))
                      .replace('{workflows}', String(packImported.workflows))}
                  </span>
                  {packImported.copied.length === 0
                    ? null
                    : <span className="iv-meta">{t('skillPackCopied').replace('{count}', String(packImported.copied.length))}：{packImported.copied.join('；')}</span>}
                  {packImported.rejected.map(issue => (
                    <span className="iv-meta" key={`${issue.path}:${issue.reason}`}>{issue.path}：{issue.reason}</span>
                  ))}
                </div>
              )}
        </div>
      </details>

      <div className="iv-skill-create">
        <button
          type="button"
          className="iv-btn iv-btn--ghost iv-btn--sm"
          data-skill-create-toggle="true"
          data-skill-create-hint="true"
          title={t('skillCreateEntryHint')}
          aria-expanded={creating}
          onClick={() => { setCreating(value => !value) }}
        >
          {t('skillCreateToggle')}
        </button>
        {creating
          ? (
              <div className="iv-skill-create-form" data-skill-create-form="true">
                <label className="iv-sb-field">
                  <span className="iv-meta">{t('skillNameLabel')}</span>
                  <input
                    className="iv-input"
                    value={draftName}
                    data-skill-draft-name="true"
                    placeholder={t('skillNamePlaceholder')}
                    onChange={event => { setDraftName(event.target.value) }}
                  />
                </label>
                <label className="iv-sb-field">
                  <span className="iv-meta">{t('skillPromptLabel')}</span>
                  <textarea
                    className="iv-input"
                    rows={4}
                    value={draftPrompt}
                    data-skill-draft-prompt="true"
                    placeholder={t('skillPromptPlaceholder')}
                    onChange={event => { setDraftPrompt(event.target.value) }}
                  />
                </label>
                <label className="iv-sb-field">
                  <span className="iv-meta">{t('skillDescriptionLabel')}</span>
                  <input
                    className="iv-input"
                    value={draftDescription}
                    data-skill-draft-description="true"
                    placeholder={t('skillDescriptionPlaceholder')}
                    onChange={event => { setDraftDescription(event.target.value) }}
                  />
                </label>
                <button
                  type="button"
                  className="iv-btn iv-btn--acc iv-btn--sm"
                  data-skill-save="true"
                  disabled={busyId === 'create' || draftName.trim() === '' || draftPrompt.trim() === ''}
                  onClick={() => { void saveDraft() }}
                >
                  {t('skillSaveAction')}
                </button>
              </div>
            )
          : null}
      </div>

      <span className="iv-meta">{t('skillsHint')}</span>
        </>
      )}
    </div>
  )
}
