/**
 * 提取提示词页：把引用的图片或视频经逆向 Skill / 文本模型提取为提示词。
 *
 * 页面只保留「引用 → 逆向 Skill / 文本模型 → 提取要点 → 提取」这一条主链；
 * 提取结果自动复制到剪贴板，不再常驻草稿区、提示词库和分镜列表。
 *
 * 候选来源是「素材库 + 输出目录」：刚生成完的图片/视频还在输出目录里没登记，只认素材库
 * 会让「添加引用」在空库项目里一进来就是灰的（2026-11-29 反馈）。提取只看文件路径，
 * 产物不必先登记也能直接引用。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../icons.tsx'
import { SkillTokenSelect, activeSkillIds, skillStackPayload, skillToken, stripSkillTokens } from '../skill-tokens.tsx'
import { useDialogFocus } from '../use-dialog-focus.ts'
import type { WorkbenchApi, ExtractedPrompt, TextModelOption } from '../api.ts'
import type { WorkbenchLocaleKey } from '../locales.ts'
import type { AssetRecord, MediaKind } from '../../workbench/records.ts'
import type { OutputFile } from '../../workbench/outputs.ts'
import type { EpisodeRecord } from '../../workbench/episodes.ts'
import { DEFAULT_REVERSE_SKILL_ID } from '../../workbench/skills.ts'
import type { SkillRecord } from '../../workbench/skills.ts'

/** 引用素材上限（图片 + 视频）。 */
export const MAX_STUDIO_SOURCES = 8

/** 一条可引用的候选：素材库记录（有 id）或输出目录里的产物（只有路径）。 */
interface StudioCandidate {
  readonly key: string
  readonly path: string
  readonly kind: MediaKind
  /** 还没登记成素材，来自输出目录。 */
  readonly raw: boolean
}

export interface PromptStudioPanelProps {
  readonly api: WorkbenchApi
  readonly t: (key: WorkbenchLocaleKey) => string
  readonly episode: EpisodeRecord | undefined
  /** 全局素材库（本集素材也在这里，集里只存引用）。 */
  readonly assets: readonly AssetRecord[]
  /** 输出目录里最近的产物：没登记成素材的也能直接引用（提取只认路径）。 */
  readonly outputs: readonly OutputFile[]
  /** 引用列表点选 → 右侧预览面板展示对应素材。 */
  readonly onPreviewAsset: (path: string, kind: MediaKind) => void
  readonly onNotice: (text: string, tone: 'info' | 'error') => void
  /** 没有可用文本模型时请求弹出登录框；返回 true 表示模型可用可继续。 */
  readonly onNeedAuth?: () => boolean
  /** URL 源下载后会多出 outputs 产物；上层据此刷新产物/候选列表。 */
  readonly onOutputsChanged?: () => void
}

/** 文件路径 → 文件名。 */
function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

/** 校验视频 URL：只接受 http(s)，去掉首尾空白；不合法返回 undefined。 */
function normalizeVideoUrl(raw: string): string | undefined {
  const value = raw.trim()
  if (value === '') return undefined
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? value : undefined
  } catch {
    return undefined
  }
}

/** 提取结果 → 一段提示词文本（宿主拼好的 `text` 优先）。 */
function promptText(result: ExtractedPrompt): string {
  if (result.text !== undefined && result.text.trim() !== '') return result.text
  return [result.style, result.subject, result.material, result.details].filter(Boolean).join('，')
}

/** 素材缩略图：图片直接加载，视频取第 0.1 秒的一帧。 */
function SourceThumb(props: { readonly kind: AssetRecord['kind'] | undefined, readonly path: string }) {
  const src = `/outputs/${encodeURIComponent(fileName(props.path))}`
  return props.kind === 'video'
    ? <video className="iv-ref-picker-thumb" src={`${src}#t=0.1`} muted preload="metadata" playsInline aria-hidden />
    : <img className="iv-ref-picker-thumb" src={src} alt="" />
}

export function PromptStudioPanel(props: PromptStudioPanelProps) {
  const { api, t, episode, assets, outputs, onPreviewAsset, onNotice, onNeedAuth, onOutputsChanged } = props
  const [skills, setSkills] = useState<readonly SkillRecord[]>([])
  const [models, setModels] = useState<readonly TextModelOption[]>([])
  const [modelChoice, setModelChoice] = useState('')
  const [rules, setRules] = useState('')
  const [selected, setSelected] = useState<readonly string[]>([])
  /** 视频 URL 源：提取时由宿主下载，再走同一套逆向流程。 */
  const [urlSelected, setUrlSelected] = useState<readonly string[]>([])
  const [urlInput, setUrlInput] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  /** 深度逆向：用 rea-video 口径出 Markdown 报告；本机有 CLI 时先取确定性证据。 */
  const [reaVideo, setReaVideo] = useState(false)
  /** 提取进度：串行跑多个素材时显示「2/5」，也让用户知道还能取消。 */
  const [progress, setProgress] = useState<{ readonly done: number, readonly total: number } | null>(null)
  const cancelRef = useRef(false)
  /** 取消时不仅停止后续素材，还要中止当前在飞请求（深拆 CLI/模型都能停）。 */
  const activeCallRef = useRef<AbortController | null>(null)
  const sourceListRef = useRef<HTMLUListElement | null>(null)
  const addSourceRef = useRef<HTMLButtonElement | null>(null)
  const urlInputRef = useRef<HTMLInputElement | null>(null)
  const pickerRef = useRef<HTMLDivElement | null>(null)
  const pickerAnchor = useRef<HTMLDivElement | null>(null)
  /** 默认推荐技能只补一次：用户删掉标记后不再强行塞回去。 */
  const defaultSkillApplied = useRef(false)

  /** 图片与视频都能作为提取输入：素材库在前，返回输出目录里没登记的产物。 */
  const sources: readonly StudioCandidate[] = [
    ...assets
      .filter(asset => asset.kind === 'image' || asset.kind === 'video')
      .map(asset => ({ key: asset.id, path: asset.path, kind: asset.kind, raw: false })),
    ...((): StudioCandidate[] => {
      const registered = new Set(assets.map(asset => asset.path))
      return outputs
        .filter(file => (file.kind === 'image' || file.kind === 'video') && !registered.has(file.path))
        .map(file => ({ key: file.path, path: file.path, kind: file.kind, raw: true }))
    })(),
  ]
  const skillIds = activeSkillIds(rules, skills)

  const closePicker = useCallback(() => {
    setPickerOpen(false)
    setQuery('')
  }, [])
  useDialogFocus(pickerOpen, pickerRef, closePicker)

  /** 读取启用的逆向 Skill 与文本模型目录。 */
  useEffect(() => {
    let cancelled = false
    void api.listSkills('reverse', true)
      .then(loadedSkills => { if (!cancelled) setSkills(loadedSkills) })
      .catch((thrown: unknown) => {
        if (!cancelled) onNotice(`${t('studioLoadFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
      })
    return () => { cancelled = true }
  }, [api])

  /**
   * 默认选中推荐的视频逆向技能，让「拿到视频直接提取」有可用的初始口径。
   * 只尝试一次；用户把文本区的技能标记删掉后，不会因为重新加载技能被塞回去。
   */
  useEffect(() => {
    if (defaultSkillApplied.current || skills.length === 0) return
    defaultSkillApplied.current = true
    const preferred = skills.find(skill => skill.id === DEFAULT_REVERSE_SKILL_ID) ?? skills[0]
    if (preferred === undefined) return
    setRules(current => current.trim() === '' ? skillToken(preferred.name) : current)
  }, [skills])

  /** 文本模型目录（不含图片 / 视频生成模型）；失败时保留"默认"选项。 */
  useEffect(() => {
    let cancelled = false
    void api.listTextModels()
      .then(catalog => { if (!cancelled) setModels(catalog.models) })
      .catch((thrown: unknown) => {
        if (!cancelled) {
          onNotice(`${t('scriptModelsFailed')}：${thrown instanceof Error ? thrown.message : String(thrown)}`, 'error')
        }
      })
    return () => { cancelled = true }
  }, [api])

  /** 点在选择器外面时收起。 */
  useEffect(() => {
    if (!pickerOpen) return
    const onMouseDown = (event: MouseEvent): void => {
      if (event.target instanceof Node && pickerAnchor.current?.contains(event.target) === true) return
      closePicker()
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => { document.removeEventListener('mousedown', onMouseDown) }
  }, [pickerOpen, closePicker])

  const sourceCount = selected.length + urlSelected.length

  /** 追加一条引用；超过上限时如实提示。 */
  const addSource = (path: string): void => {
    if (selected.includes(path)) return
    if (sourceCount >= MAX_STUDIO_SOURCES) {
      onNotice(t('studioSourceLimit').replace('{n}', String(MAX_STUDIO_SOURCES)), 'error')
      return
    }
    setSelected([...selected, path])
    closePicker()
  }

  /** 追加一个视频 URL 源；只接受 http(s)，重复/超限如实提示。 */
  const addUrl = (): void => {
    const value = normalizeVideoUrl(urlInput)
    if (value === undefined) {
      if (urlInput.trim() !== '') onNotice(t('studioUrlInvalid'), 'error')
      return
    }
    if (urlSelected.includes(value)) {
      onNotice(t('studioUrlDuplicate'), 'error')
      return
    }
    if (sourceCount >= MAX_STUDIO_SOURCES) {
      onNotice(t('studioSourceLimit').replace('{n}', String(MAX_STUDIO_SOURCES)), 'error')
      return
    }
    setUrlSelected([...urlSelected, value])
    setUrlInput('')
  }

  /** 逐条调用提取适配器；单个素材失败不影响其余，结束后如实汇报成功与失败。 */
  const extract = async (): Promise<void> => {
    if (busy) return
    // 没有可用模型（含视觉模型）就弹出登录框，引导用户配置。
    if (models.length === 0 && onNeedAuth !== undefined && !onNeedAuth()) return
    // URL 输入框里还停着没点「添加 URL」的链接：提取时直接收下，避免用户以为无法逆向。
    const pendingUrl = urlInput.trim()
    let effectiveUrls = urlSelected
    if (pendingUrl !== '') {
      const normalized = normalizeVideoUrl(pendingUrl)
      if (normalized === undefined) {
        onNotice(t('studioUrlInvalid'), 'error')
        return
      }
      if (!effectiveUrls.includes(normalized)) {
        if (selected.length + effectiveUrls.length >= MAX_STUDIO_SOURCES) {
          onNotice(t('studioSourceLimit').replace('{n}', String(MAX_STUDIO_SOURCES)), 'error')
          return
        }
        effectiveUrls = [...effectiveUrls, normalized]
        setUrlSelected(effectiveUrls)
      }
      setUrlInput('')
    }
    if (selected.length + effectiveUrls.length === 0) return
    const batch = [
      ...selected.map(path => ({ kind: 'path' as const, path, label: fileName(path) })),
      ...effectiveUrls.map(url => ({ kind: 'url' as const, url, label: url })),
    ]
    cancelRef.current = false
    setBusy(true)
    setProgress({ done: 0, total: batch.length })
    const separator = modelChoice.indexOf('::')
    const choice = separator <= 0
      ? undefined
      : { provider: modelChoice.slice(0, separator), model: modelChoice.slice(separator + 2) }
    const instructions = stripSkillTokens(rules, skills)
    const collected: { label: string, text: string }[] = []
    const failures: string[] = []
    let processed = 0
    for (const source of batch) {
      if (cancelRef.current) break
      const controller = new AbortController()
      activeCallRef.current = controller
      try {
        const result = await api.extractPrompt({
          ...(source.kind === 'path' ? { path: source.path } : { url: source.url }),
          ...skillIds.length === 0 ? {} : skillStackPayload(skillIds),
          ...instructions === '' ? {} : { instructions },
          ...choice === undefined ? {} : choice,
          ...reaVideo ? { reaVideo: true } : {},
        }, controller.signal)
        const piece = promptText(result).trim()
        if (piece !== '') collected.push({ label: source.label, text: piece })
      } catch (thrown) {
        if (cancelRef.current || controller.signal.aborted) break
        failures.push(`${source.label}：${thrown instanceof Error ? thrown.message : String(thrown)}`)
      } finally {
        if (activeCallRef.current === controller) activeCallRef.current = null
      }
      processed += 1
      setProgress({ done: processed, total: batch.length })
    }
    setProgress(null)
    setBusy(false)
    // URL 源会在 outputs 顶层生成视频，刷新产物/候选列表（失败时也可能已下载成功）。
    if (effectiveUrls.length > 0) onOutputsChanged?.()
    if (cancelRef.current) {
      onNotice(t('studioExtractCancelled'), 'info')
      return
    }
    if (collected.length === 0) {
      // 空结果不能报成功：素材没内容或模型没返回时，用户需要知道下一步该改什么
      onNotice(
        failures.length === 0
          ? t('studioExtractEmpty')
          : `${t('studioExtractFailed')}：${failures.join('；')}`,
        'error',
      )
      return
    }
    const text = collected.map(piece => piece.text).join('\n\n')
    // 结果区已移除：提取结果自动写剪贴板；复制失败时如实提示，不假装成功。
    let copied = false
    try {
      if (navigator.clipboard === undefined) throw new Error('clipboard unavailable')
      await navigator.clipboard.writeText(text)
      copied = true
    } catch {
      // 由下面的 notice 统一说明
    }
    const summary = failures.length === 0
      ? t('studioExtracted').replace('{n}', String(collected.length))
      : t('studioExtractPartial').replace('{ok}', String(collected.length)).replace('{failed}', String(failures.length))
    onNotice(
      `${summary} · ${copied ? t('studioCopied') : t('studioCopyFailed')}`,
      copied && failures.length === 0 ? 'info' : 'error',
    )
  }

  /** 取消提取：停止后续素材并中止当前请求（已拿到的结果不复制，避免半成品进剪贴板）。 */
  const cancelExtract = (): void => {
    cancelRef.current = true
    activeCallRef.current?.abort()
  }

  /** 移除一条 URL；焦点落到下一条 URL 的删除钮，没了回到 URL 输入框。 */
  const removeUrl = (url: string): void => {
    const index = urlSelected.indexOf(url)
    setUrlSelected(urlSelected.filter(item => item !== url))
    requestAnimationFrame(() => {
      const rows = sourceListRef.current?.querySelectorAll<HTMLButtonElement>('[data-studio-url-remove]')
      const target = rows === undefined || rows.length === 0
        ? urlInputRef.current
        : rows[Math.min(index, rows.length - 1)]
      target?.focus()
    })
  }

  /** 移除一条引用；焦点落到同位置的下一行，列表空了回到「添加引用」。 */
  const removeSource = (path: string): void => {
    const index = selected.indexOf(path)
    setSelected(selected.filter(candidate => candidate !== path))
    requestAnimationFrame(() => {
      const rows = sourceListRef.current?.querySelectorAll<HTMLButtonElement>('[data-studio-ref-preview]')
      const target = rows === undefined || rows.length === 0
        ? addSourceRef.current
        : rows[Math.min(index, rows.length - 1)]
      target?.focus()
    })
  }

  if (episode === undefined) {
    return <span className="iv-meta" data-studio-no-episode="true">{t('studioNoEpisode')}</span>
  }

  const keyword = query.trim().toLowerCase()
  const candidates = sources.filter(candidate => !selected.includes(candidate.path)
    && (keyword === '' || fileName(candidate.path).toLowerCase().includes(keyword)))
  const groups = [
    { kind: 'image', title: t('segmentRefImages'), items: candidates.filter(candidate => candidate.kind === 'image') },
    { kind: 'video', title: t('segmentRefVideos'), items: candidates.filter(candidate => candidate.kind === 'video') },
  ].filter(group => group.items.length > 0)

  return (
    <div className="iv-prompt-studio" data-prompt-studio="true">
      <section className="iv-studio-sources">
        <div className="iv-studio-sources-head">
          <span className="iv-chip"><Icon name="image" size={11} />{t('studioSources')}</span>
          <span className="iv-meta" data-studio-source-count="true">（{sourceCount}/{MAX_STUDIO_SOURCES}）</span>
          <span className="iv-ref-hint iv-meta">{t('studioSourcesHint')}</span>
          <div className="iv-ref-pop" ref={pickerAnchor}>
            <button
              type="button"
              ref={addSourceRef}
              className="iv-btn iv-btn--sm"
              data-studio-add-source="true"
              disabled={busy || candidates.length === 0}
              title={candidates.length === 0 ? t('studioSourcesMissing') : undefined}
              aria-haspopup="dialog"
              aria-expanded={pickerOpen}
              onClick={() => { if (pickerOpen) closePicker(); else setPickerOpen(true) }}
            >
              <Icon name="plus" size={11} />{t('studioAddSource')}
            </button>
            {pickerOpen
              ? (
                <div
                  className="iv-pop-panel"
                  id="studio-source-picker"
                  ref={pickerRef}
                  tabIndex={-1}
                  role="dialog"
                  aria-label={t('studioAddSource')}
                >
                  <input
                    className="iv-input iv-ref-picker-search"
                    type="search"
                    value={query}
                    placeholder={t('segmentRefSearch')}
                    aria-label={t('segmentRefSearch')}
                    data-studio-source-search="true"
                    onChange={event => { setQuery(event.target.value) }}
                  />
                  {groups.length === 0
                    ? (
                        <span className="iv-ref-picker-empty" data-studio-sources-none="true">
                          {sources.length === 0 ? t('studioSourcesMissing') : t('segmentRefPickerEmpty')}
                        </span>
                      )
                    : groups.map(group => (
                        <div className="iv-pop-group" key={group.kind}>
                          <span className="iv-micro iv-pop-group-title">{group.title}</span>
                          {group.items.map(candidate => (
                            <div className="iv-ref-picker-row" key={candidate.key}>
                              <button
                                type="button"
                                className="iv-ref-picker-item"
                                data-studio-option={candidate.key}
                                data-studio-option-raw={candidate.raw ? 'true' : 'false'}
                                title={candidate.raw
                                  ? `${fileName(candidate.path)} · ${t('studioSourceOutput')}`
                                  : fileName(candidate.path)}
                                onClick={() => { addSource(candidate.path) }}
                              >
                                <SourceThumb kind={candidate.kind} path={candidate.path} />
                                <span className="iv-ellipsis">{fileName(candidate.path)}</span>
                                <span className="iv-ref-picker-meta">
                                  {candidate.raw ? t('studioSourceOutput') : t('studioSourceAsset')}
                                </span>
                              </button>
                              <button
                                type="button"
                                className="iv-btn iv-btn--icon iv-btn--sm iv-ref-picker-preview"
                                data-studio-preview={candidate.key}
                                aria-label={`${t('refPreview')} ${fileName(candidate.path)}`}
                                title={`${t('refPreview')} ${fileName(candidate.path)}`}
                                onClick={() => { closePicker(); onPreviewAsset(candidate.path, candidate.kind) }}
                              >
                                <Icon name="eye" size={11} />
                              </button>
                            </div>
                          ))}
                        </div>
                      ))}
                </div>
              )
              : null}
          </div>
        </div>
        <div className="iv-sb-row" data-studio-url-row="true">
          <label className="iv-sb-field">
            <span className="iv-meta">{t('studioUrlLabel')}</span>
            <input
              className="iv-input"
              type="url"
              value={urlInput}
              ref={urlInputRef}
              placeholder={t('studioUrlPlaceholder')}
              aria-label={t('studioUrlPlaceholder')}
              data-studio-url-input="true"
              disabled={busy}
              onChange={event => { setUrlInput(event.target.value) }}
              onKeyDown={event => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                addUrl()
              }}
            />
          </label>
          <button
            type="button"
            className="iv-btn iv-btn--sm"
            data-studio-url-add="true"
            disabled={busy || urlInput.trim() === '' || sourceCount >= MAX_STUDIO_SOURCES}
            title={sourceCount >= MAX_STUDIO_SOURCES ? t('studioSourceLimit').replace('{n}', String(MAX_STUDIO_SOURCES)) : undefined}
            onClick={addUrl}
          >
            <Icon name="link" size={11} />{t('studioAddUrl')}
          </button>
        </div>
        <span className="iv-meta" data-studio-url-hint="true">{t('studioUrlHint')}</span>
        <ul className="iv-ref-list" data-studio-sources="true" ref={sourceListRef}>
          {sourceCount === 0
            ? (
                <>
                  <li className="iv-meta" data-studio-sources-empty="true">{t('studioSourcesEmpty')}</li>
                  {sources.length === 0
                    ? <li className="iv-meta iv-studio-sources-missing" data-studio-sources-missing="true">{t('studioSourcesMissing')}</li>
                    : null}
                </>
              )
            : selected.map(path => {
                const asset = sources.find(candidate => candidate.path === path)
                return (
                  <li className="iv-studio-ref-row" key={path} data-studio-ref={path}>
                    <button
                      type="button"
                      className="iv-studio-ref-preview"
                      data-studio-ref-preview={path}
                      aria-label={`${t('refPreview')} ${fileName(path)}`}
                      title={`${t('refPreview')} ${fileName(path)}`}
                      onClick={() => { onPreviewAsset(path, asset?.kind === 'video' ? 'video' : 'image') }}
                    >
                      <SourceThumb kind={asset?.kind} path={path} />
                      <span className="iv-ellipsis" title={fileName(path)}>{fileName(path)}</span>
                    </button>
                    <button
                      type="button"
                      className="iv-btn iv-btn--icon iv-btn--sm"
                      data-studio-ref-remove={path}
                      aria-label={`${t('remove')} ${fileName(path)}`}
                      title={t('remove')}
                      onClick={() => { removeSource(path) }}
                    >
                      <Icon name="x" size={11} />
                    </button>
                  </li>
                )
              })}
          {urlSelected.map(url => (
            <li className="iv-studio-ref-row" key={url} data-studio-ref-url={url}>
              <a
                className="iv-studio-ref-preview iv-studio-url-link"
                href={url}
                target="_blank"
                rel="noreferrer"
                title={url}
                data-studio-url-open={url}
              >
                <Icon name="link" size={12} />
                <span className="iv-ellipsis">{url}</span>
              </a>
              <button
                type="button"
                className="iv-btn iv-btn--icon iv-btn--sm"
                data-studio-url-remove={url}
                aria-label={`${t('remove')} ${url}`}
                title={t('remove')}
                onClick={() => { removeUrl(url) }}
              >
                <Icon name="x" size={11} />
              </button>
            </li>
          ))}
        </ul>
      </section>

      <div className="iv-sb-row">
        <label className="iv-sb-field">
          <span className="iv-meta">{t('studioSkillLabel')}</span>
          <SkillTokenSelect
            skills={skills}
            text={rules}
            t={t}
            label={t('studioSkillLabel')}
            className="iv-select"
            selectAttrs={{ 'data-studio-skill': 'true' }}
            onTextChange={setRules}
          />
        </label>
        <label className="iv-sb-field">
          <span className="iv-meta">{t('studioModelLabel')}</span>
          <select
            className="iv-select"
            data-studio-model="true"
            value={modelChoice}
            onChange={event => { setModelChoice(event.target.value) }}
          >
            <option value="">{t('studioModelEmpty')}</option>
            {models.map(model => (
              <option key={`${model.provider}::${model.id}`} value={`${model.provider}::${model.id}`}>
                {model.providerName} · {model.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="iv-sb-field">
        <span className="iv-meta">{t('studioRulesLabel')}</span>
        <textarea
          className="iv-input"
          rows={3}
          value={rules}
          data-studio-rules="true"
          placeholder={t('studioRulesPlaceholder')}
          onChange={event => { setRules(event.target.value) }}
        />
      </label>

      <label className="iv-check">
        <input
          type="checkbox"
          data-studio-rea-video="true"
          checked={reaVideo}
          disabled={busy}
          onChange={event => { setReaVideo(event.target.checked) }}
        />
        {t('studioReaVideo')}
      </label>
      <span className="iv-meta" data-studio-rea-video-hint="true">{t('studioReaVideoHint')}</span>

      <div className="iv-studio-actions">
        <button
          type="button"
          className={`iv-btn iv-btn--acc iv-btn--cta${busy ? ' iv-btn--busy' : ''}`}
          data-studio-extract="true"
          aria-busy={busy}
          disabled={busy || (sourceCount === 0 && normalizeVideoUrl(urlInput) === undefined)}
          onClick={() => { void extract() }}
        >
          <Icon name="sparkles" size={12} />{busy ? t('studioExtracting') : t('studioExtractAction')}
        </button>
        {busy
          ? <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm" data-studio-cancel="true" onClick={cancelExtract}>
              {t('studioExtractCancel')}
            </button>
          : null}
        {busy && progress !== null
          ? (
              <span className="iv-meta" data-studio-progress="true" aria-live="polite">
                {t('studioExtractingProgress')
                  .replace('{done}', String(progress.done))
                  .replace('{total}', String(progress.total))}
              </span>
            )
          : null}
      </div>
    </div>
  )
}
