/**
 * 角色卡片列表（角色提取分区的下半部分）。
 *
 * 每张卡是一个角色的定妆配置：默认值、可编辑提示词、生图模型、Skill、尺寸、风格。
 * 两个出口分工明确：
 * - 「生成角色图」直接出图：图片随 `projectId` 自动登记到全局素材库，同时写入
 *   本剧资源库与本集资源引用；
 * - 「生成角色提示词」让文本模型按角色名 + 剧本线索写一段定妆提示词，回填到卡上
 *   **并自动存进本集提示词库**（2026-12-04 反馈），失败时如实提示但保留已生成的内容。
 *
 * 点缩略图送右侧预览面板。
 *
 * @module dsh-image-video/client/panels/RoleCardsPanel
 */
import { useEffect, useRef, useState } from 'react'
import type { PromptRecord, WorkbenchApi } from '../api.ts'
import type { WorkbenchLocaleKey } from '../locales.ts'
import type { WorkbenchOptions } from '../../workbench-contract.ts'
import type { MediaKind, ResourceRecord, RoleCard as ResourceRoleCard, RoleCardField } from '../../workbench/records.ts'
import { ROLE_CARD_FIELDS } from '../../workbench/records.ts'
import { withPrimaryViewFirst } from '../../workbench/shot-refs.ts'
import type { SkillRecord } from '../../workbench/skills.ts'
import type { RoleCard } from '../workbench-store.ts'
import { readAssetDragData } from '../asset-drag.ts'
import { waitForMediaTask } from '../media-task-wait.ts'
import { LENS_PRESETS, normalizeComposeCrop, POSE_PRESETS } from '../../workbench/compose.ts'
import { Icon } from '../icons.tsx'
import { SkillTokenSelect, activeSkillIds, stripSkillTokens } from '../skill-tokens.tsx'
import { ModelPicker } from './ModelPicker.tsx'

export interface RoleCardsPanelProps {
  readonly api: WorkbenchApi
  readonly t: (key: WorkbenchLocaleKey) => string
  readonly projectId?: string
  readonly episodeId?: string
  readonly options: WorkbenchOptions | undefined
  readonly skills: readonly SkillRecord[]
  /** 同类资源：同名角色已有资源时只更新它的图片，不重复建条目。 */
  readonly existing: readonly ResourceRecord[]
  readonly cards: readonly RoleCard[]
  readonly onChange: (cards: readonly RoleCard[]) => void
  /** 生成角色提示词用的文本模型；缺省时按钮给出明确提示，不静默失败。 */
  readonly promptModel?: { readonly provider: string, readonly model: string }
  /** 角色提取提示词（已去掉 Skill token），作为生成提示词时的额外要求。 */
  readonly promptInstructions?: string
  /** 角色提取选中的 Skill id。 */
  readonly promptSkillId?: string
  readonly onPreviewAsset: (path: string, kind: MediaKind) => void
  /** 出图后刷新素材、资源与集记录。 */
  readonly onCreated: () => void | Promise<void>
  readonly onNotice: (text: string, tone: 'info' | 'error') => void
}

/** 场景裁剪的默认框：归一化 0..1。 */
const DEFAULT_CROP = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 }

/** 人设卡五字段的中英文案键。 */
const ROLE_FIELD_LABEL: Readonly<Record<RoleCardField, WorkbenchLocaleKey>> = {
  identity: 'roleFieldIdentity',
  goal: 'roleFieldGoal',
  secret: 'roleFieldSecret',
  relation: 'roleFieldRelation',
  twistIdentity: 'roleFieldTwist',
}

/** 产物路径 → 浏览器可访问的缩略图地址（宿主把 outputs 挂在 /outputs）。 */
function thumbSrc(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? path
  return `/outputs/${encodeURIComponent(name)}`
}

/**
 * 一列角色卡：标题行整行可折叠，展开后是定妆参数与出图入口。
 * @param props - 见 {@link RoleCardsPanelProps}。
 */
export function RoleCardsPanel(props: RoleCardsPanelProps) {
  const { api, t, projectId, episodeId, options, skills, existing, cards, onChange,
    promptModel, promptInstructions, promptSkillId, onPreviewAsset, onCreated, onNotice } = props
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [generating, setGenerating] = useState('')
  const [writingPrompt, setWritingPrompt] = useState('')
  /** 本集提示词库：卡上「从本集提示词库取用」挑一条填进默认值。 */
  const [library, setLibrary] = useState<readonly PromptRecord[]>([])
  const canGenerate = projectId !== undefined && projectId !== '' && episodeId !== undefined && episodeId !== ''
  const canWritePrompt = canGenerate && promptModel !== undefined
  /**
   * 本面板刚写过的角色资源（角色名 → 资源 id 与人设卡）。
   * 父级刷新 `existing` 要等一次往返；连续在多个字段里失焦时先认这份，
   * 免得同一角色被建出两条资源，或者丢掉刚填的项。
   */
  const writtenRoles = useRef(new Map<string, { id: string, roleCard?: ResourceRoleCard }>())

  // 库内容随提取/生成变化：每次本集变了就重拉，不用给父级加刷新协议
  useEffect(() => {
    if (!canGenerate) { setLibrary([]); return }
    let cancelled = false
    void api.listPrompts({ episodeId })
      .then(rows => { if (!cancelled) setLibrary(rows) })
      .catch(() => { if (!cancelled) setLibrary([]) })
    return () => { cancelled = true }
  }, [api, episodeId, canGenerate, cards.length])

  const toggle = (id: string): void => {
    setCollapsed(current => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const patch = (id: string, change: Partial<RoleCard>): void => {
    onChange(cards.map(card => card.id === id ? { ...card, ...change } : card))
  }

  /**
   * 主参考图要真正影响出图：把用户指定的图挪到同名角色资源的 `assetPaths` 首位。
   *
   * `primaryView` 只存在客户端草稿里，生成取图读的是 `ResourceRecord.assetPaths`
   * （`resourceImagePaths` 首图=底图），不写回资源的话这个输入框就是个空控件。
   * onChange 只改草稿、失焦/拖入时才提交，避免每敲一个字符打一次 RPC。
   */
  const commitPrimaryView = (card: RoleCard, raw: string): void => {
    patch(card.id, { primaryView: raw })
    const path = raw.trim()
    if (path === '' || projectId === undefined) return
    const found = existing.find(resource => resource.kind === 'role' && resource.name === card.name)
    const remembered = writtenRoles.current.get(card.name)
    const id = found?.id ?? remembered?.id
    if (id === undefined) return
    const prior = found !== undefined
      ? (found.assetPaths ?? (found.assetPath === undefined ? [] : [found.assetPath]))
      : (card.assetPath === undefined ? [] : [card.assetPath])
    void (async () => {
      try {
        const updated = await api.updateResource({
          id,
          assetPaths: withPrimaryViewFirst(prior, path),
        })
        writtenRoles.current.set(card.name, { id: updated.id, roleCard: updated.roleCard })
        await onCreated()
      } catch (cause) {
        onNotice(cause instanceof Error ? cause.message : String(cause), 'error')
      }
    })()
  }

  /**
   * 人设卡写到同名角色资源：已有就改，没有就建一条（与出图共用同一条资源，不重复建）。
   * 单项清空即删该项；整卡清空传 `null`，宿主据此删字段。
   */
  const saveRoleCard = async (card: RoleCard, field: RoleCardField, raw: string): Promise<void> => {
    if (projectId === undefined) { onNotice(t('roleCardNeedsProject'), 'error'); return }
    const found = existing.find(resource => resource.kind === 'role' && resource.name === card.name)
    // 父级刷新 existing 需要一次往返：刚写过的先认这份，免得同一角色被建出两条资源、或丢了刚填的项
    const remembered = found === undefined ? writtenRoles.current.get(card.name) : undefined
    let knownId = found?.id ?? remembered?.id
    const next: Record<string, string> = { ...(found?.roleCard ?? remembered?.roleCard ?? {}) }
    const value = raw.trim()
    if (value === '') delete next[field]
    else next[field] = value
    const roleCard = Object.keys(next).length === 0 ? null : next as ResourceRoleCard
    try {
      if (knownId === undefined) {
        const resource = await api.createResource({
          projectId,
          kind: 'role',
          name: card.name,
          ...card.defaultPrompt.trim() === '' ? {} : { note: card.defaultPrompt.trim() },
          ...roleCard === null ? {} : { roleCard },
        })
        knownId = resource.id
      } else {
        await api.updateResource({ id: knownId, roleCard })
      }
      writtenRoles.current.set(card.name, {
        id: knownId,
        ...roleCard === null ? {} : { roleCard },
      })
      await onCreated()
      onNotice(t('roleCardSetupSaved').replace('{name}', card.name), 'info')
    } catch (cause) {
      onNotice(cause instanceof Error ? cause.message : String(cause), 'error')
    }
  }

  /**
   * 把一段提示词存进本集提示词库：同名且同内容的不重复建条目（反复点「生成」不该堆副本）。
   * @returns 是否真的写了一次。
   */
  const saveToEpisode = async (card: RoleCard, text: string): Promise<boolean> => {
    if (!canGenerate) return false
    const trimmed = text.trim()
    if (trimmed === '') return false
    const existingRow = library.find(row => row.name === card.name)
    if (existingRow !== undefined && existingRow.text.trim() === trimmed) return false
    const saved = await api.savePrompt({
      ...existingRow === undefined ? {} : { id: existingRow.id },
      name: card.name,
      text: trimmed,
      category: 'character',
      projectId,
      episodeId,
      source: 'extract',
    })
    setLibrary(current => [saved, ...current.filter(row => row.id !== saved.id)])
    return true
  }

  /**
   * 生成角色提示词：主体取角色名，线索取卡上的默认值（提取说明），额外要求沿用角色提取提示词。
   * 生成后**自动**回填到卡上并存进本集提示词库；保存失败不吞掉生成结果，单独报错。
   */
  const writePrompt = async (card: RoleCard): Promise<void> => {
    if (!canWritePrompt) { onNotice(t('extractNeedsModel'), 'error'); return }
    setWritingPrompt(card.id)
    try {
      const result = await api.generatePrompt({
        subject: card.name,
        kind: 'role',
        ...card.defaultPrompt.trim() === '' ? {} : { note: card.defaultPrompt.trim() },
        ...promptInstructions === undefined || promptInstructions.trim() === ''
          ? {} : { instructions: promptInstructions.trim() },
        ...card.skillIds.length > 0
          ? { skillId: card.skillIds[0]!, skillIds: card.skillIds }
          : promptSkillId === undefined || promptSkillId === '' ? {} : { skillId: promptSkillId },
        provider: promptModel.provider,
        model: promptModel.model,
      })
      const text = result.text.trim()
      if (text === '') throw new Error(t('roleCardPromptSaveFailed'))
      // 生成结果写进提示词（出图用）与默认值（留档，可再改）：用户点一下就能出图
      patch(card.id, { prompt: text, defaultPrompt: text })
      try {
        const wrote = await saveToEpisode({ ...card, defaultPrompt: text }, text)
        onNotice(
          wrote ? t('roleCardPromptSaved').replace('{name}', card.name) : t('roleCardPromptAutoSaved').replace('{name}', card.name),
          'info',
        )
      } catch (cause) {
        onNotice(`${t('roleCardPromptSaveFailed')}：${cause instanceof Error ? cause.message : String(cause)}`, 'error')
      }
    } catch (cause) {
      onNotice(cause instanceof Error ? cause.message : String(cause), 'error')
    } finally {
      setWritingPrompt('')
    }
  }

  /** 手动把卡上的提示词存进本集（生成后改过、想覆盖库里的旧版本时用）。 */
  const addPromptToEpisode = async (card: RoleCard): Promise<void> => {
    try {
      const wrote = await saveToEpisode(card, card.prompt)
      onNotice(
        wrote ? t('roleCardPromptAddLibrarySaved').replace('{name}', card.name) : t('roleCardPromptAutoSaved').replace('{name}', card.name),
        'info',
      )
    } catch (cause) {
      onNotice(`${t('roleCardPromptSaveFailed')}：${cause instanceof Error ? cause.message : String(cause)}`, 'error')
    }
  }

  const generate = async (card: RoleCard): Promise<void> => {
    if (!canGenerate) { onNotice(t('roleCardNeedsProject'), 'error'); return }
    setGenerating(card.id)
    try {
      const clean = stripSkillTokens(card.prompt, skills)
      const prompt = card.style.trim() === '' ? clean : `${clean}，风格：${card.style.trim()}`
      // 旧数据里可能把服务商 id 当成模型存着（threevideo 等）：那不是 images endpoint 认的模型，宁可不传
      const imageModel = card.imageModel !== '' && !(options?.imageProviders ?? []).includes(card.imageModel)
        ? card.imageModel
        : ''
      const modelPart = imageModel === '' ? {} : { model: imageModel }
      const sizePart = card.size === '' ? {} : { size: card.size }
      // 姿态 / 镜头 / 风格备注 / 场景裁剪是融合生图参数：只用其中任一项就走 compose 端点
      const useCompose = card.pose !== '' || card.lens !== ''
        || card.styleNote.trim() !== '' || card.cropEnabled
      let cropScene
      if (card.cropEnabled) {
        try {
          cropScene = normalizeComposeCrop(card.crop ?? { x: 0.1, y: 0.1, width: 0.8, height: 0.8 })
        } catch (cause) {
          onNotice(`${t('fusionCropInvalid')}：${cause instanceof Error ? cause.message : String(cause)}`, 'error')
          return
        }
      }
      let known = existing.find(resource => resource.kind === 'role' && resource.name === card.name)
      // compose 按资源 id 解析参考图；角色还没入库就先建一条（定妆照随后补上）
      if (useCompose && known === undefined) {
        known = await api.createResource({
          projectId,
          kind: 'role',
          name: card.name,
          ...card.defaultPrompt.trim() === '' ? {} : { note: card.defaultPrompt.trim() },
        })
        await api.episodeResources(episodeId, 'add', { resourceId: known.id })
      }
      const result = useCompose
        ? await api.composeMedia({
          projectId,
          prompt,
          resourceIds: known === undefined ? [] : [known.id],
          ...card.pose === '' ? {} : { pose: card.pose },
          ...card.lens === '' ? {} : { lens: card.lens },
          ...card.styleNote.trim() === '' ? {} : { styleNote: card.styleNote.trim() },
          ...cropScene === undefined ? {} : { cropScene },
          ...modelPart,
          ...sizePart,
        })
        : await api.generateMedia({
          mediaMode: 'image',
          prompt,
          projectId,
          episodeId,
          origin: 'role-card',
          ...modelPart,
          ...sizePart,
          wait: false,
        })
      let path = result.asset?.path ?? result.path
      // 非阻塞提交后观察宿主任务到终态，再落资源；页面切走时宿主继续跑，
      // 本组件卸载前发出的 promise 仍会在完成后把结果写回资源。
      const pendingTaskId = 'pending' in result && result.pending === true ? result.taskId : undefined
      if (pendingTaskId !== undefined) {
        const final = await waitForMediaTask(api, pendingTaskId)
        path = final.outputPath
      }
      if (path === undefined) throw new Error(t('roleCardNoImagePath'))
      // 用户先设了主参考、再出图时也要生效：把主参考排在生成图前面，
      // 否则 resource 只有 assetPath=新图，"主参考"这块设置等于没填。
      const primary = card.primaryView?.trim() ?? ''
      const primaryPaths = primary === '' || primary === path.trim()
        ? undefined
        : withPrimaryViewFirst([...(known?.assetPaths ?? []), path], primary)
      if (known === undefined) {
        const resource = await api.createResource({
          projectId,
          kind: 'role',
          name: card.name,
          ...card.defaultPrompt.trim() === '' ? {} : { note: card.defaultPrompt.trim() },
          assetPath: path,
          ...primaryPaths === undefined ? {} : { assetPaths: primaryPaths },
        })
        await api.episodeResources(episodeId, 'add', { resourceId: resource.id })
      } else {
        await api.updateResource({
          id: known.id, assetPath: path,
          ...primaryPaths === undefined ? {} : { assetPaths: primaryPaths },
        })
      }
      // 出图自动生成主参考图锚点（已有手动指定则不覆盖）
      patch(card.id, {
        assetPath: path,
        ...card.primaryView === undefined || card.primaryView.trim() === '' ? { primaryView: path } : {},
      })
      await onCreated()
      onNotice(t('roleCardGenerated').replace('{name}', card.name), 'info')
    } catch (cause) {
      onNotice(cause instanceof Error ? cause.message : String(cause), 'error')
    } finally {
      setGenerating('')
    }
  }


  return (
    <div className="iv-sub" data-role-cards="true">
      <div className="iv-plan-row">
        <span className="iv-sub-title">{t('roleCardsTitle')}</span>
        <span className="iv-meta">{cards.length}</span>
      </div>
      {cards.length === 0
        ? <div className="iv-empty" data-role-cards-empty="true">{t('roleCardsEmpty')}</div>
        : (
          <div className="iv-sb-list" data-role-card-list="true">
            {cards.map((card, index) => {
              const isCollapsed = collapsed.has(card.id)
              // 人设卡挂在同名角色资源上（与出图共用一条），这里只读回填，保存走失焦
              const roleResource = existing.find(resource => resource.kind === 'role' && resource.name === card.name)
              return (
                <div className="iv-sb-seg" data-role-card={card.id} key={card.id}>
                  <div
                    className="iv-sb-row iv-sb-seg-head iv-sb-seg-head--clickable"
                    data-role-card-head={card.id}
                    aria-expanded={!isCollapsed}
                    onClick={() => { toggle(card.id) }}
                  >
                    <span className="iv-sb-shot-index">{index + 1}</span>
                    <strong>{card.name}</strong>
                    {card.assetPath === undefined ? null : (
                      <button
                        type="button"
                        className="iv-ref-thumb-button"
                        data-role-card-preview={card.id}
                        aria-label={t('roleCardPreview')}
                        title={t('roleCardPreview')}
                        onClick={event => {
                          event.stopPropagation()
                          onPreviewAsset(card.assetPath!, 'image')
                        }}
                      >
                        <img className="iv-ref-picker-thumb" src={thumbSrc(card.assetPath)} alt="" />
                      </button>
                    )}
                    <span className="iv-meta">{isCollapsed ? t('moduleExpand') : t('moduleCollapse')}</span>
                  </div>
                  {isCollapsed ? null : (
                    <div className="iv-sb-body" style={{ display: 'grid', gap: 'var(--iv-sp-3)' }}>
                      <label className="iv-sb-field">
                        <span className="iv-meta">{t('roleCardDefault')}</span>
                        <textarea
                          className="iv-input"
                          rows={2}
                          data-role-card-default={card.id}
                          value={card.defaultPrompt}
                          onChange={event => { patch(card.id, { defaultPrompt: event.target.value }) }}
                        />
                      </label>
                      {/* 人设卡：动机与信息差，只进文字提示词（外观仍留在上一栏的默认值里） */}
                      <div className="iv-role-card-setup" data-role-card-setup={card.id}>
                        <span className="iv-meta">{t('roleCardSetupTitle')}</span>
                        <div className="iv-role-card-fields">
                          {ROLE_CARD_FIELDS.map(field => (
                            <label key={field} className="iv-sb-field">
                              <span className="iv-meta">{t(ROLE_FIELD_LABEL[field])}</span>
                              <textarea
                                className="iv-input"
                                rows={2}
                                defaultValue={roleResource?.roleCard?.[field] ?? ''}
                                data-role-card-field={`${card.id}-${field}`}
                                onBlur={event => { void saveRoleCard(card, field, event.target.value) }}
                              />
                            </label>
                          ))}
                        </div>
                      </div>
                      {/* 反向取用：本集提示词库 → 角色卡默认值（生成提示词之外的另一种来源） */}
                      {library.length === 0 ? null : (
                        <label className="iv-sb-field">
                          <span className="iv-meta">{t('roleCardImportLibrary')}</span>
                          <select
                            className="iv-select iv-select--sm"
                            data-role-card-import-library={card.id}
                            aria-label={t('roleCardImportLibrary')}
                            title={t('roleCardImportLibraryHint')}
                            value=""
                            onChange={event => {
                              const picked = library.find(row => row.id === event.target.value)
                              if (picked === undefined) return
                              patch(card.id, { defaultPrompt: picked.text, prompt: picked.text })
                            }}
                          >
                            <option value="">{t('roleCardImportLibraryHint')}</option>
                            {library.map(row => (
                              <option key={row.id} value={row.id}>{row.name}</option>
                            ))}
                          </select>
                        </label>
                      )}
                      <div className="iv-plan-row">
                        <button
                          type="button"
                          className="iv-btn iv-btn--ghost iv-btn--sm"
                          data-role-card-apply-default={card.id}
                          onClick={() => { patch(card.id, { prompt: card.defaultPrompt }) }}
                        >
                          {t('roleCardApplyDefault')}
                        </button>
                      </div>
                      <label className="iv-sb-field">
                        <span className="iv-meta">{t('generatePromptLabel')}</span>
                        <textarea
                          className="iv-input"
                          rows={3}
                          data-role-card-prompt={card.id}
                          value={card.prompt}
                          onChange={event => {
                            const prompt = event.target.value
                            patch(card.id, { prompt, skillId: activeSkillIds(prompt, skills)[0] ?? '', skillIds: activeSkillIds(prompt, skills) })
                          }}
                        />
                      </label>
                      <div className="iv-plan-row">
                        <label className="iv-sb-field">
                          <span className="iv-meta">{t('generateImageModel')}</span>
                          <ModelPicker
                            api={api}
                            t={t}
                            mediaMode="image"
                            value={card.imageModel}
                            onChange={next => { patch(card.id, { imageModel: next }) }}
                            selectAttrs={{ 'data-role-card-image-model': card.id }}
                          />
                        </label>
                        <label className="iv-sb-field">
                          <span className="iv-meta">{t('skillInsert')}</span>
                          <SkillTokenSelect
                            skills={skills}
                            text={card.prompt}
                            t={t}
                            label={t('skillInsert')}
                            onTextChange={prompt => {
                              patch(card.id, { prompt, skillId: activeSkillIds(prompt, skills)[0] ?? '', skillIds: activeSkillIds(prompt, skills) })
                            }}
                            selectAttrs={{ 'data-role-card-skill': card.id }}
                          />
                        </label>
                      </div>
                      {/* 与融合生图同一套参数：姿态 × 镜头 × 风格备注 × 场景裁剪，跟着每张角色卡走 */}
                      <div className="iv-compose-params" data-role-card-compose={card.id}>
                        <div className="iv-param-row" data-param="pose">
                          <span className="iv-meta">{t('fusionPoseLabel')}：</span>
                          <button
                            type="button"
                            className={`iv-chip iv-chip--toggle${card.pose === '' ? ' on' : ''}`}
                            data-role-card-pose={card.id}
                            data-pose="none"
                            onClick={() => { patch(card.id, { pose: '' }) }}
                          >{t('fusionPoseNone')}</button>
                          {POSE_PRESETS.map(preset => (
                            <button
                              key={preset.id}
                              type="button"
                              className={`iv-chip iv-chip--toggle${card.pose === preset.id ? ' on' : ''}`}
                              data-role-card-pose={card.id}
                              data-pose={preset.id}
                              onClick={() => { patch(card.id, { pose: card.pose === preset.id ? '' : preset.id }) }}
                            >{t(preset.labelKey as WorkbenchLocaleKey)}</button>
                          ))}
                        </div>
                        <div className="iv-param-row" data-param="lens">
                          <span className="iv-meta">{t('fusionLensLabel')}：</span>
                          <button
                            type="button"
                            className={`iv-chip iv-chip--toggle${card.lens === '' ? ' on' : ''}`}
                            data-role-card-lens={card.id}
                            data-lens="none"
                            onClick={() => { patch(card.id, { lens: '' }) }}
                          >{t('fusionLensNone')}</button>
                          {LENS_PRESETS.map(preset => (
                            <button
                              key={preset.id}
                              type="button"
                              className={`iv-chip iv-chip--toggle${card.lens === preset.id ? ' on' : ''}`}
                              data-role-card-lens={card.id}
                              data-lens={preset.id}
                              onClick={() => { patch(card.id, { lens: card.lens === preset.id ? '' : preset.id }) }}
                            >{t(preset.labelKey as WorkbenchLocaleKey)}</button>
                          ))}
                        </div>
                        <textarea
                          className="iv-input"
                          rows={2}
                          value={card.styleNote}
                          placeholder={t('fusionStyleNotePlaceholder')}
                          data-role-card-style-note={card.id}
                          onChange={event => { patch(card.id, { styleNote: event.target.value }) }}
                          style={{ resize: 'vertical', font: 'inherit', padding: '6px 8px' }}
                        />
                        <div className="iv-crop" data-crop="true">
                          <label className="iv-check">
                            <input
                              type="checkbox"
                              checked={card.cropEnabled}
                              data-role-card-crop-enable={card.id}
                              onChange={event => { patch(card.id, { cropEnabled: event.target.checked }) }}
                            />
                            <span>{t('fusionCropLabel')}</span>
                          </label>
                          {card.cropEnabled
                            ? (
                              <div className="iv-crop-fields" data-crop-fields="true">
                                {(['x', 'y', 'width', 'height'] as const).map(field => (
                                  <label key={field} className="iv-crop-field">
                                    <span>{t(`fusionCrop${field.charAt(0).toUpperCase()}${field.slice(1)}` as WorkbenchLocaleKey)}</span>
                                    <input
                                      type="number"
                                      min={0}
                                      max={1}
                                      step={0.01}
                                      className="iv-input"
                                      style={{ width: '64px' }}
                                      value={(card.crop ?? DEFAULT_CROP)[field]}
                                      data-role-card-crop-field={field}
                                      onChange={event => {
                                        const next = Number(event.target.value)
                                        patch(card.id, {
                                          crop: {
                                            ...(card.crop ?? DEFAULT_CROP),
                                            [field]: Number.isFinite(next) ? next : 0,
                                          },
                                        })
                                      }}
                                    />
                                  </label>
                                ))}
                                <span className="iv-meta">{t('fusionCropHint')}</span>
                              </div>
                            )
                            : <span className="iv-meta">{t('fusionCropHint')}</span>}
                        </div>
                      </div>
                      {/* 角色参考图：一整张设定板即可；支持从右侧素材拖入 */}
                      <div className="iv-role-views" data-role-card-views={card.id}>
                        <label className="iv-sb-field">
                          <span className="iv-meta">{t('rolePrimaryView')}</span>
                          <input
                            className="iv-input"
                            data-role-card-primary-view={card.id}
                            value={card.primaryView ?? ''}
                            placeholder={t('roleCardRefPathPlaceholder')}
                            onChange={event => { patch(card.id, { primaryView: event.target.value }) }}
                            onBlur={event => { commitPrimaryView(card, event.target.value) }}
                            onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' }}
                            onDrop={event => {
                              // 素材行拖的是 {path,kind} JSON；普通输入框会把 text/plain 原样粘成 JSON 串，
                              // 这里显式解析成路径，只接受图片素材。
                              event.preventDefault()
                              const entry = readAssetDragData(event.dataTransfer)
                              if (entry === undefined || entry.kind !== 'image') return
                              commitPrimaryView(card, entry.path)
                            }}
                          />
                        </label>
                      </div>
                      <div className="iv-plan-row">
                        <label className="iv-sb-field">
                          <span className="iv-meta">{t('defaultImageSize')}</span>
                          <select
                            className="iv-input"
                            data-role-card-size={card.id}
                            value={card.size}
                            onChange={event => { patch(card.id, { size: event.target.value }) }}
                          >
                            <option value="">{t('generateParamAuto')}</option>
                            {(options?.imageSizes ?? []).map(item => (
                              <option key={item.id} value={item.size}>{item.label}</option>
                            ))}
                          </select>
                        </label>
                        <label className="iv-sb-field">
                          <span className="iv-meta">{t('defaultImageStyle')}</span>
                          <select
                            className="iv-input"
                            data-role-card-style={card.id}
                            value={card.style}
                            onChange={event => { patch(card.id, { style: event.target.value }) }}
                          >
                            <option value="">{t('generateParamAuto')}</option>
                            {(options?.imageStyles ?? []).map(style => (
                              <option key={style} value={style}>{style}</option>
                            ))}
                          </select>
                        </label>
                      </div>
                      {/* 两个出口：先生成提示词（文本模型，自动入本集提示词库），再生成角色图 */}
                      <div className="iv-plan-row" data-role-card-actions={card.id}>
                        <button
                          type="button"
                          className="iv-btn iv-btn--sm"
                          data-role-card-write-prompt={card.id}
                          disabled={writingPrompt === card.id || !canWritePrompt}
                          title={canWritePrompt ? undefined : t('extractNeedsModel')}
                          onClick={() => { void writePrompt(card) }}
                        >
                          <Icon name="sparkles" size={11} />
                          {writingPrompt === card.id ? t('roleCardPromptGenerating') : t('roleCardGeneratePrompt')}
                        </button>
                        <button
                          type="button"
                          className="iv-btn iv-btn--ghost iv-btn--sm"
                          data-role-card-prompt-library={card.id}
                          disabled={!canGenerate || card.prompt.trim() === ''}
                          onClick={() => { void addPromptToEpisode(card) }}
                        >
                          {t('roleCardPromptAddLibrary')}
                        </button>
                        <button
                          type="button"
                          className="iv-btn iv-btn--acc iv-btn--sm iv-btn--action iv-btn--action--primary"
                          data-role-card-generate={card.id}
                          disabled={generating === card.id || !canGenerate}
                          onClick={() => { void generate(card) }}
                        >
                          {generating === card.id ? t('roleCardGenerating') : t('roleCardGenerateImage')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
    </div>
  )
}
