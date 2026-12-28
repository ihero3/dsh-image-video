/**
 * 提示词库（2026-12-02）：技能库下方的常驻面板。
 *
 * 一条提示词只存「内容 + 分类」，列表行点内容打开放大编辑窗，删除走确认，
 * 「使用」把提示词送进内容生产页；其它页面也能把提示词存进这里。
 *
 * 2026-12-04 起多一层**归属范围**：本集提示词（带 `episodeId`）与整剧通用提示词分开看，
 * 新建时可以直接指定「存进本集」——此前从别处存进来的一律只带 `projectId`，
 * 用户在本集里根本找不到自己刚存的提示词。
 *
 * 2026-12-25 简化归集：整剧通用条目行内直接给「归到本集」按钮，一键把已有提示词
 * 绑定到当前集（按原 id 更新，不新建副本），不必再逐条点开编辑弹窗找勾选框。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../icons.tsx'
import { useDialogFocus } from '../use-dialog-focus.ts'
import type { PromptRecord, WorkbenchApi } from '../api.ts'
import type { WorkbenchLocaleKey } from '../locales.ts'

/** 分类口径与宿主 `PROMPT_CATEGORIES` 一一对应；客户端不引数据层模块，避免把 node:fs 带进 bundle。 */
const CATEGORIES = [
  'general', 'character', 'scene', 'shot', 'camera', 'dialogue', 'sound', 'style', 'other',
] as const
type Category = typeof CATEGORIES[number]

const CATEGORY_KEYS: Record<Category, WorkbenchLocaleKey> = {
  general: 'promptCategoryGeneral',
  character: 'promptCategoryCharacter',
  scene: 'promptCategoryScene',
  shot: 'promptCategoryShot',
  camera: 'promptCategoryCamera',
  dialogue: 'promptCategoryDialogue',
  sound: 'promptCategorySound',
  style: 'promptCategoryStyle',
  other: 'promptCategoryOther',
}

function categoryKey(value: string | undefined): WorkbenchLocaleKey {
  return CATEGORIES.find(category => category === value) === undefined
    ? 'promptCategoryOther'
    : CATEGORY_KEYS[value as Category]
}

/** 提示词名取内容第一行，别让用户为了存一条提示词先想名字。 */
function nameFromText(text: string, fallback: string): string {
  return text.split('\n')[0]?.trim().slice(0, 24) || fallback
}

/**
 * 一条提示词是否属于「当前集」：既要 episodeId 等于当前集，也要 projectId 属于当前剧。
 * 别剧可能有同号集（都是 ep-1），只看 episodeId 会把别剧的也算进来；
 * 计数与列表徽章共用这一个口径，杜绝「本集（0）」却挂着本集徽章。
 */
function belongsToCurrentEpisode(prompt: PromptRecord, episodeId: string | undefined, projectId: string | undefined): boolean {
  if (episodeId === undefined || episodeId === '' || prompt.episodeId !== episodeId) return false
  if (projectId === undefined || projectId === '') return true
  return prompt.projectId === undefined || prompt.projectId === projectId
}

export interface PromptLibraryPanelProps {
  readonly api: WorkbenchApi
  readonly t: (key: WorkbenchLocaleKey) => string
  readonly projectId?: string
  /** 当前集：范围筛选的「本集提示词」与新建时的归属。 */
  readonly episodeId?: string
  /** 其它入口存入提示词后自增，面板据此刷新列表。 */
  readonly revision?: number
  readonly onApplyPrompt: (text: string) => void
  readonly onNotice: (text: string, tone: 'info' | 'error') => void
}

/** 范围：全部 / 本集 / 整剧通用。 */
type PromptScope = 'all' | 'episode' | 'project'

export function PromptLibraryPanel(props: PromptLibraryPanelProps) {
  const { api, t, projectId, episodeId, revision, onApplyPrompt, onNotice } = props
  const [prompts, setPrompts] = useState<readonly PromptRecord[]>([])
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<'all' | string>('all')
  const [scope, setScope] = useState<PromptScope>('all')
  const [editing, setEditing] = useState<PromptRecord | 'new' | undefined>(undefined)
  const [draftText, setDraftText] = useState('')
  const [draftCategory, setDraftCategory] = useState<Category>('general')
  /** 新建时是否存进本集：默认跟随当前范围，用户能改。 */
  const [draftEpisode, setDraftEpisode] = useState(false)
  const [confirming, setConfirming] = useState<PromptRecord | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const editorRef = useRef<HTMLDivElement | null>(null)
  const confirmRef = useRef<HTMLDivElement | null>(null)

  useDialogFocus(editing !== undefined, editorRef, () => { setEditing(undefined) })
  useDialogFocus(confirming !== undefined, confirmRef, () => { setConfirming(undefined) })

  const load = async (): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      setPrompts(await api.listPrompts())
    } catch (thrown) {
      setError(`${t('promptLibraryLoadFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => { void load() }, [api, revision])

  const hasEpisode = episodeId !== undefined && episodeId !== ''
  const hasProject = projectId !== undefined && projectId !== ''
  // `2026-12-18`：本集计数与徽章口径必须一致——都要「当前集」且「当前剧」。
  const episodeCount = prompts.filter(prompt => belongsToCurrentEpisode(prompt, episodeId, projectId)).length

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return prompts.filter(prompt => {
      if (scope === 'episode' && !belongsToCurrentEpisode(prompt, episodeId, projectId)) return false
      // 「整剧通用」= 没有集归属 + 属于当前剧；无 projectId 的老全局提示词仍算本剧通用。
      if (scope === 'project' && (prompt.episodeId !== undefined && prompt.episodeId !== '')) return false
      if (scope === 'project' && hasProject && prompt.projectId !== undefined && prompt.projectId !== projectId) return false
      if (category !== 'all' && (prompt.category ?? 'general') !== category) return false
      if (needle === '') return true
      return prompt.text.toLowerCase().includes(needle)
        || prompt.name.toLowerCase().includes(needle)
        || t(categoryKey(prompt.category)).toLowerCase().includes(needle)
    })
  }, [prompts, query, category, scope, episodeId, projectId, hasProject, t])

  const openEditor = (prompt: PromptRecord | 'new'): void => {
    setDraftText(prompt === 'new' ? '' : prompt.text)
    setDraftCategory(prompt === 'new' || prompt.category === undefined
      ? 'general'
      : CATEGORIES.find(candidate => candidate === prompt.category) ?? 'general')
    // 新建时默认跟随当前范围：在「本集提示词」下点新建，多半就是想存进本集
    setDraftEpisode(prompt === 'new' ? scope === 'episode' && hasEpisode : prompt.episodeId !== undefined && prompt.episodeId !== '')
    setEditing(prompt)
  }

  const saveEditor = async (): Promise<void> => {
    const text = draftText.trim()
    if (editing === undefined || text === '') return
    const isNew = editing === 'new'
    // 存进本集但没有当前集：如实拦住，别把「本集提示词」悄悄存成整剧提示词
    if (draftEpisode && !hasEpisode) {
      onNotice(t('promptLibraryEpisodeNeedsOne'), 'error')
      return
    }
    setBusy(true)
    try {
      await api.savePrompt({
        ...isNew ? {} : { id: editing.id },
        name: isNew ? nameFromText(text, t('promptLibraryUntitled')) : editing.name,
        text,
        category: draftCategory,
        ...projectId === undefined || projectId === '' ? {} : { projectId },
        ...draftEpisode && hasEpisode ? { episodeId } : {},
        source: 'manual',
      })
      onNotice(isNew
        ? draftEpisode ? t('promptLibraryEpisodeSaved').replace('{name}', nameFromText(text, t('promptLibraryUntitled'))) : t('promptLibraryAdded')
        : t('promptLibrarySaved'), 'info')
      setEditing(undefined)
      await load()
    } catch (thrown) {
      onNotice(`${t('promptLibrarySaveFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  /** 一键把整剧通用条目归到当前集：按原 id 更新，保留内容/分类/来源，不堆副本。 */
  const assignToEpisode = async (prompt: PromptRecord): Promise<void> => {
    if (!hasEpisode) return
    setBusy(true)
    try {
      await api.savePrompt({
        id: prompt.id,
        name: prompt.name,
        text: prompt.text,
        category: prompt.category,
        ...prompt.source === undefined ? {} : { source: prompt.source },
        ...projectId === undefined || projectId === '' ? {} : { projectId },
        episodeId,
      })
      onNotice(t('promptLibraryAssigned').replace('{name}', prompt.name), 'info')
      await load()
    } catch (thrown) {
      onNotice(`${t('promptLibrarySaveFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (): Promise<void> => {
    if (confirming === undefined) return
    setBusy(true)
    try {
      await api.removePrompt(confirming.id)
      onNotice(t('promptLibraryRemoved'), 'info')
      setConfirming(undefined)
      await load()
    } catch (thrown) {
      onNotice(`${t('promptLibraryDeleteFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="iv-prompt-library" data-prompt-library="true">
      <span className="iv-meta">{t('promptLibraryDesc')}</span>

      {/* 范围切换：本集提示词是独立的视图，不是分类——同一套提示词按归属分层看 */}
      <div className="iv-plan-row iv-prompt-library-scope" role="group" aria-label={t('promptLibraryScopeLabel')} data-prompt-library-scope-picker="true">
        {(['all', 'episode', 'project'] as const).map(item => (
          <button
            type="button"
            key={item}
            className={`iv-btn iv-btn--sm${scope === item ? ' iv-btn--acc' : ''}`}
            data-prompt-library-scope={item}
            aria-pressed={scope === item}
            disabled={item === 'episode' && !hasEpisode}
            title={item === 'episode' && !hasEpisode ? t('promptLibraryEpisodeNeedsOne') : undefined}
            onClick={() => { setScope(item) }}
          >
            {t(item === 'all' ? 'promptLibraryScopeAll' : item === 'episode' ? 'promptLibraryScopeEpisode' : 'promptLibraryScopeProject')}
            {item === 'episode' && hasEpisode ? `（${episodeCount}）` : ''}
          </button>
        ))}
      </div>
      {scope === 'project'
        ? <span className="iv-meta" data-prompt-library-scope-hint="true">{t('promptLibraryScopeHint')}</span>
        : null}

      <div className="iv-prompt-library-bar">
        <input
          className="iv-input"
          type="search"
          aria-label={t('promptLibrarySearch')}
          placeholder={t('promptLibrarySearch')}
          data-prompt-library-search="true"
          value={query}
          onChange={event => { setQuery(event.target.value) }}
        />
        <select
          className="iv-select"
          aria-label={t('promptLibraryCategoryLabel')}
          data-prompt-library-filter="true"
          value={category}
          onChange={event => { setCategory(event.target.value) }}
        >
          <option value="all">{t('promptLibraryAll')}</option>
          {CATEGORIES.map(item => (
            <option key={item} value={item}>{t(CATEGORY_KEYS[item])}</option>
          ))}
        </select>
        <button
          type="button"
          className="iv-btn iv-btn--ghost iv-btn--sm"
          data-prompt-library-new="true"
          onClick={() => { openEditor('new') }}
        >
          <Icon name="plus" size={11} />{t('promptLibraryNew')}
        </button>
        <button
          type="button"
          className="iv-btn iv-btn--ghost iv-btn--sm"
          data-prompt-library-refresh="true"
          disabled={busy}
          onClick={() => { void load() }}
        >
          {t('promptLibraryRefresh')}
        </button>
      </div>

      <span className="iv-meta" data-prompt-library-count="true">
        {t('promptLibraryCount').replace('{n}', String(visible.length))}
      </span>
      {error === undefined ? null : (
        <div className="iv-alert" data-prompt-library-error="true" role="alert">
          <Icon name="alert" size={12} />
          <span>{error}</span>
        </div>
      )}

      {visible.length === 0
        ? (
          <div className="iv-empty" data-prompt-library-empty="true">
            <span className="iv-empty-tile"><Icon name="script" size={17} /></span>
            <strong>{query.trim() === '' && category === 'all'
              ? t('promptLibraryEmpty')
              : t('promptLibraryFilteredEmpty')}</strong>
          </div>
        )
        : (
          <ul className="iv-list iv-prompt-library-list">
            {visible.map(prompt => (
              <li key={prompt.id} className="iv-prompt-library-row" data-prompt-library-row={prompt.id}>
                <button
                  type="button"
                  className="iv-prompt-library-text"
                  data-prompt-library-edit={prompt.id}
                  title={prompt.text}
                  aria-label={`${t('promptLibraryEditorTitle')} · ${prompt.name}`}
                  onClick={() => { openEditor(prompt) }}
                >
                  <span className="iv-ellipsis">{prompt.text}</span>
                </button>
                <span className="iv-chip" data-prompt-library-category={prompt.id}>
                  {t(categoryKey(prompt.category))}
                </span>
                {belongsToCurrentEpisode(prompt, episodeId, projectId)
                  ? <span className="iv-chip" data-prompt-library-episode={prompt.id}>{t('promptLibraryScopeEpisode')}</span>
                  : null}
                <span className="iv-row-actions">
                  {hasEpisode && (prompt.episodeId === undefined || prompt.episodeId === '')
                    ? (
                      <button
                        type="button"
                        className="iv-btn iv-btn--ghost iv-btn--sm"
                        data-prompt-library-assign={prompt.id}
                        disabled={busy}
                        onClick={() => { void assignToEpisode(prompt) }}
                      >
                        {t('promptLibraryAssignEpisode')}
                      </button>
                    )
                    : null}
                  <button
                    type="button"
                    className="iv-btn iv-btn--ghost iv-btn--sm"
                    data-prompt-library-apply={prompt.id}
                    title={t('promptLibraryApplyTitle')}
                    onClick={() => { onApplyPrompt(prompt.text) }}
                  >
                    {t('promptLibraryApply')}
                  </button>
                  <button
                    type="button"
                    className="iv-btn iv-btn--icon iv-btn--sm iv-btn--ghost"
                    data-prompt-library-delete={prompt.id}
                    aria-label={`${t('promptLibraryDelete')} · ${prompt.name}`}
                    disabled={busy}
                    onClick={() => { setConfirming(prompt) }}
                  >
                    <Icon name="trash" size={11} />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}

      {editing === undefined
        ? null
        : (
          <div
            className="iv-prompt-library-mask"
            data-prompt-library-editor-mask="true"
            onMouseDown={event => {
              if (event.target === event.currentTarget) setEditing(undefined)
            }}
          >
            <div
              className="iv-prompt-library-dialog"
              role="dialog"
              aria-modal="true"
              aria-label={editing === 'new' ? t('promptLibraryNewTitle') : t('promptLibraryEditorTitle')}
              tabIndex={-1}
              ref={editorRef}
              data-prompt-library-editor="true"
            >
              <strong>{editing === 'new' ? t('promptLibraryNewTitle') : t('promptLibraryEditorTitle')}</strong>
              <label className="iv-qc-field-label" htmlFor="iv-prompt-library-draft">
                {t('promptLibraryContentLabel')}
              </label>
              <textarea
                id="iv-prompt-library-draft"
                className="iv-input iv-textarea"
                rows={8}
                data-prompt-library-draft-text="true"
                value={draftText}
                placeholder={t('promptLibraryContentPlaceholder')}
                onChange={event => { setDraftText(event.target.value) }}
              />
              <label className="iv-qc-field-label" htmlFor="iv-prompt-library-category">
                {t('promptLibraryCategoryLabel')}
              </label>
              <select
                id="iv-prompt-library-category"
                className="iv-select"
                data-prompt-library-draft-category="true"
                value={draftCategory}
                onChange={event => { setDraftCategory(event.target.value as Category) }}
              >
                {CATEGORIES.map(item => (
                  <option key={item} value={item}>{t(CATEGORY_KEYS[item])}</option>
                ))}
              </select>
              <label className="iv-check" data-prompt-library-draft-episode-label="true">
                <input
                  type="checkbox"
                  data-prompt-library-draft-episode="true"
                  checked={draftEpisode}
                  disabled={!hasEpisode}
                  onChange={event => { setDraftEpisode(event.target.checked) }}
                />
                <span>{hasEpisode ? t('promptLibraryScopeEpisode') : t('promptLibraryEpisodeNeedsOne')}</span>
              </label>
              <div className="iv-prompt-library-dialog-actions">
                <button
                  type="button"
                  className="iv-btn iv-btn--ghost iv-btn--sm"
                  data-prompt-library-editor-cancel="true"
                  onClick={() => { setEditing(undefined) }}
                >
                  {t('promptLibraryCancel')}
                </button>
                <button
                  type="button"
                  className="iv-btn iv-btn--acc iv-btn--sm"
                  data-prompt-library-editor-save="true"
                  disabled={busy || draftText.trim() === ''}
                  onClick={() => { void saveEditor() }}
                >
                  {t('promptLibrarySave')}
                </button>
              </div>
            </div>
          </div>
        )}

      {confirming === undefined
        ? null
        : (
          <div
            className="iv-prompt-library-mask"
            data-prompt-library-confirm-mask="true"
            onMouseDown={event => {
              if (event.target === event.currentTarget) setConfirming(undefined)
            }}
          >
            <div
              className="iv-prompt-library-dialog iv-prompt-library-dialog--confirm"
              role="dialog"
              aria-modal="true"
              aria-label={t('promptLibraryDeleteConfirm')}
              tabIndex={-1}
              ref={confirmRef}
              data-prompt-library-confirm="true"
            >
              <strong>{t('promptLibraryDeleteConfirm')}</strong>
              <span className="iv-meta">{confirming.text}</span>
              <div className="iv-prompt-library-dialog-actions">
                <button
                  type="button"
                  className="iv-btn iv-btn--ghost iv-btn--sm"
                  data-prompt-library-confirm-cancel="true"
                  onClick={() => { setConfirming(undefined) }}
                >
                  {t('promptLibraryCancel')}
                </button>
                <button
                  type="button"
                  className="iv-btn iv-btn--danger iv-btn--sm"
                  data-prompt-library-confirm-ok="true"
                  disabled={busy}
                  onClick={() => { void remove() }}
                >
                  {t('promptLibraryConfirm')}
                </button>
              </div>
            </div>
          </div>
        )}
    </div>
  )
}
