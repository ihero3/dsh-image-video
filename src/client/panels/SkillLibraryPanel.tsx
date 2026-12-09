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
import { useEffect, useState } from 'react'
import { Icon } from '../icons.tsx'
import type { WorkbenchApi } from '../api.ts'
import type { WorkbenchLocaleKey } from '../locales.ts'
import type { SkillKind, SkillRecord } from '../../workbench/skills.ts'
import type {
  CloudSkillPackSyncView, CloudSkillSubmitView, SkillPackExportView, SkillPackImportView,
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

/** 两个库的展示顺序与文案键。 */
const KIND_META: Record<SkillKind, { readonly label: WorkbenchLocaleKey; readonly desc: WorkbenchLocaleKey }> = {
  director: { label: 'skillKindDirector', desc: 'skillKindDirectorDesc' },
  reverse: { label: 'skillKindReverse', desc: 'skillKindReverseDesc' },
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
  const [packName, setPackName] = useState('技能包')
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
  /** 投稿（B5）：选团队 + 本地包路径；投出去的是待审包，本地库一个字节都不改。 */
  const [teams, setTeams] = useState<readonly CloudTeam[]>([])
  const [teamId, setTeamId] = useState<number | undefined>(undefined)
  const [submitSource, setSubmitSource] = useState('')
  const [submitBusy, setSubmitBusy] = useState(false)
  const [submitted, setSubmitted] = useState<CloudSkillSubmitView | undefined>(undefined)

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
   * 团队列表：投稿要选目标团队。
   *
   * 单独一趟请求、单独 catch：团队接口挂了不该把"列包"一起拖死，
   * 用户还能正常导入，只是暂时投不了稿。
   */
  const loadTeams = async (): Promise<void> => {
    try {
      const list = await api.listCloudSkillTeams()
      setTeams(list)
      setTeamId(current => current ?? list[0]?.id)
    } catch {
      setTeams([])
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

  return (
    <div className="iv-skill-library" data-skill-library="true">
      <span className="iv-meta">{t('skillsPaneDesc')}</span>

      <div className="iv-skill-bar">
        <div className="iv-skill-tabs" role="tablist" aria-label={t('skillsPaneTitle')}>
          {(['director', 'reverse'] as const).map(candidate => (
            <button
              key={candidate}
              type="button"
              role="tab"
              aria-selected={!cloud && kind === candidate}
              className={`iv-btn iv-btn--sm${!cloud && kind === candidate ? ' iv-btn--acc' : ''}`}
              data-skill-kind-tab={candidate}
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
            onClick={() => { setCloud(true); void loadCloud(); void loadTeams() }}
          >
            {t('skillCloudTab')}
          </button>
        </div>
        <button
          type="button"
          className="iv-btn iv-btn--ghost iv-btn--sm"
          data-skills-refresh="true"
          disabled={cloud ? cloudLoading : loading}
          onClick={() => { void (cloud ? loadCloud() : load(kind)) }}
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
                      <span className="iv-chip">{item.visibility}</span>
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
                    </div>
                  )
                })}
          </div>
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
            {teams.length === 0
              ? <span className="iv-meta" data-skill-cloud-no-teams="true">{t('skillCloudSubmitNoTeams')}</span>
              : (
                  <select
                    className="iv-input"
                    data-skill-cloud-team="true"
                    aria-label={t('skillCloudSubmitLabel')}
                    value={teamId === undefined ? '' : String(teamId)}
                    onChange={event => { setTeamId(Number(event.target.value)) }}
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
        </div>
      ) : (
        <>
      {error === undefined ? null : <div className="iv-alert" data-skill-error="true" role="alert">
        <Icon name="alert" size={12} />
        <span>{error}</span>
      </div>}
      {loading ? <span className="iv-meta" data-skill-loading="true">{t('skillsRefresh')}…</span> : null}

      <div className="iv-skill-import">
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
        <summary className="iv-disclosure-head">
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
              disabled={packBusy !== undefined || packSource.trim() === ''}
              onClick={() => { void inspectPack() }}
            >
              {t('skillPackInspect')}
            </button>
            <button
              type="button"
              className="iv-btn iv-btn--acc iv-btn--sm"
              data-skill-pack-import="true"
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
