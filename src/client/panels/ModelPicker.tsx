/**
 * 模型选择器（`T2`）：把「选哪个模型」搬进快速生成面板，并与能力卡联动。
 *
 * 之前的问题：快速路径**不传 model**，永远走宿主默认；能力卡只能看不能用——
 * 结果不符合预期时用户无处可调，卡片也成了摆设。
 *
 * 设计取舍：
 * - **候选来自服务商 `/models` 实时目录**（`models/catalog` 的 `live.models`）：上游把
 *   模型下掉或加新模型时，下拉跟着变；能力卡只用来补展示名、默认标记与「未登记」提示。
 * - **探测失败不拿静态能力卡冒充候选**：只留「自动」并说明原因，避免用户选到上游
 *   已经不支持的模型。
 * - 每次挂载 / 目录刷新事件都重新取目录，不做跨会话永久缓存（宿主侧有 60 秒成功缓存）。
 * - 只留一只下拉：选中的模型不再附带能力摘要，参数行保持单行高度。
 * - 取不到目录时**降级为「自动（宿主默认）」并给出原因**，不假装有候选。
 *
 * @module dsh-image-video/panels/ModelPicker
 */
import { useEffect, useState } from 'react'
import { Icon } from '../icons.tsx'
import type { ModelCardView, ModelCatalogView, WorkbenchApi } from '../api.ts'
import type { WorkbenchLocaleKey } from '../locales.ts'

interface ModelPickerProps {
  readonly api: WorkbenchApi
  readonly t: (key: WorkbenchLocaleKey) => string
  /** 生成类型：只列支持该类型的模型。 */
  readonly mediaMode: 'image' | 'video'
  /** 当前选中的模型 id；`''` = 自动（宿主默认）。 */
  readonly value: string
  readonly onChange: (model: string) => void
  readonly disabled?: boolean
  /** 各入口保留自己的定位属性，测试与样式选择器继续可用。 */
  readonly selectAttrs?: Readonly<Record<string, string>>
}

interface CandidateOption {
  readonly id: string
  readonly name: string
  readonly card?: ModelCardView
}

/**
 * 从目录响应里取候选：
 * - 宿主带实时目录且探测成功：直接用服务商 /models 里该类型的模型（真实可用）；
 * - 探测失败：空列表（页面只留「自动」，并挂不可用提示）；
 * - 旧宿主没带 `live`：兼容退回目录卡片。
 */
export function modelPickerCandidates(
  catalog: ModelCatalogView | undefined,
  mediaMode: 'image' | 'video',
): readonly CandidateOption[] {
  if (catalog === undefined) return []
  const cardById = new Map((catalog.cards ?? []).map(card => [card.id, card]))
  const live = catalog.live
  if (live !== undefined && live.probe.ok === false) return []
  if (live !== undefined && live.probe.ok === true && live.models !== undefined) {
    return live.models
      .filter(model => model.kind === mediaMode)
      .map(model => ({ id: model.id, name: model.name, card: cardById.get(model.id) }))
  }
  return (catalog.cards ?? [])
    .filter(card => card.kinds.includes(mediaMode))
    .map(card => ({ id: card.id, name: card.name, card }))
}

/**
 * 模型目录刷新事件：模型详情里点 ↻ 并成功拿到新目录后广播，
 * 所有还挂着的模型下拉都重新拉一次，避免“弹窗里出现了、下拉里还是没有”。
 */
export const MODEL_CATALOG_REFRESHED_EVENT = 'dsh-image-video:model-catalog-refreshed'

/** 让所有已挂载的模型下拉丢掉旧目录并重拉（模型详情加载/刷新成功后调用）。 */
export function notifyModelCatalogRefreshed(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(MODEL_CATALOG_REFRESHED_EVENT))
}

export function ModelPicker({ api, t, mediaMode, value, onChange, disabled = false, selectAttrs }: ModelPickerProps) {
  const [catalog, setCatalog] = useState<ModelCatalogView | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)

  useEffect(() => {
    let alive = true
    const load = () => {
      // 不做永久缓存：上游模型目录随时会变；宿主侧对成功探测有短 TTL，重复请求很便宜。
      api.modelsCatalog()
        .then(view => {
          if (!alive) return
          setCatalog(view)
          setError(undefined)
        })
        .catch((thrown: unknown) => {
          if (alive) setError(thrown instanceof Error ? thrown.message : String(thrown))
        })
    }
    load()
    window.addEventListener(MODEL_CATALOG_REFRESHED_EVENT, load)
    return () => {
      alive = false
      window.removeEventListener(MODEL_CATALOG_REFRESHED_EVENT, load)
    }
  }, [api])

  const candidates = modelPickerCandidates(catalog, mediaMode)
  // 宿主解析出的"不选模型会用哪个"：下拉里把对应项标上「默认」，并在下方直接写出来
  const defaultModel = catalog?.defaults?.[mediaMode]
  const probeFailed = catalog?.live !== undefined && catalog.live.probe.ok === false
  const probeReason = probeFailed ? catalog.live?.probe.reason : undefined
  // 当前值不在实时目录里（上游已下线/还没刷新）：保留显示但禁用，避免 select 静默漂移
  const currentUnlisted = value !== '' && !candidates.some(candidate => candidate.id === value)
  const errorDetail = error ?? probeReason

  return (
    <div className="iv-model-pick" data-model-picker={mediaMode}>
      <select
        {...selectAttrs}
        className="iv-select iv-select--sm"
        aria-label={mediaMode === 'video' ? t('generateVideoModel') : t('generateImageModel')}
        data-generate-model={mediaMode}
        data-model-picker-source={probeFailed ? 'unavailable' : catalog?.live?.probe.ok === true ? 'provider' : 'cards'}
        value={value}
        disabled={disabled}
        onChange={event => onChange(event.target.value)}
      >
        <option value="">{t('generateParamAuto')}</option>
        {currentUnlisted
          ? (
            <option value={value} disabled data-model-unlisted="true">
              {value}（{t('modelNotInProviderCatalog')}）
            </option>
          )
          : null}
        {candidates.map(candidate => (
          <option key={candidate.id} value={candidate.id}>
            {candidate.name}{candidate.card === undefined || candidate.card.verified || candidate.card.unregistered === true ? '' : ' ?'}{candidate.id === defaultModel ? `（${t('modelDefaultTag')}）` : ''}
          </option>
        ))}
      </select>
      {defaultModel === undefined
        ? null
        : (
          <span className="iv-model-pick-note iv-model-pick-default" data-model-picker-default={defaultModel}>
            {t('modelDefaultHint')}{defaultModel}
          </span>
        )}
      {error === undefined && !probeFailed
        ? null
        : (
          <span className="iv-meta iv-model-pick-note" title={errorDetail} data-model-picker-error="true">
            <Icon name="alert" size={11} />
            {t('generateModelCatalogUnavailable')}
          </span>
        )}
    </div>
  )
}
