/**
 * `B-6` 模型能力卡面板：把 `models/catalog` 下发的卡片渲染成"选型参考"。
 *
 * 只展示、不强制——卡片字段不参与生成逻辑（生成仍由宿主/表单决定）。
 * `consistencyIssues` 非空说明卡片与运行时能力漂移，照实提示，不粉饰。
 *
 * `R6-3b`：加载 / 空 / 错误 / 刷新中四种非内容态统一交给 `PanelState`；
 * 出错时**保留已有卡片**（只在顶部挂告警），不再把内容整块顶掉。
 */
import { useEffect, useState } from 'react'
import { Icon } from '../icons.tsx'
import type { ModelCardView, ModelLiveStatusView, ModelProviderEntryView, ModelRegistryProbeView, WorkbenchApi } from '../api.ts'
import type { WorkbenchLocaleKey } from '../locales.ts'
import { PanelState } from './PanelState.tsx'
import { notifyModelCatalogRefreshed } from './ModelPicker.tsx'

interface ModelCardsPanelProps {
  readonly api: WorkbenchApi
  readonly t: (key: WorkbenchLocaleKey) => string
}

/** 服务商目录里的模型类型 → 展示文案键。 */
const PROVIDER_KIND_KEY: Record<ModelProviderEntryView['kind'], WorkbenchLocaleKey> = {
  image: 'modelCardKindsImage',
  video: 'modelCardKindsVideo',
  text: 'modelCardKindsText',
  audio: 'modelCardKindsAudio',
  other: 'modelCardKindsOther',
}

/**
 * 能力矩阵里的一行（图标 + 标签 + 支持/不支持）。
 * 绿/灰完全由 `on` 决定；`note` 仅在有说明时作为 title 展示。
 */
function FeatureRow({ on, label, t, note }: {
  readonly on: boolean
  readonly label: string
  readonly t: (key: WorkbenchLocaleKey) => string
  readonly note?: string
}) {
  const title = note !== undefined && note !== '' ? note : on ? t('modelFeatureOn') : t('modelFeatureOff')
  return (
    <span className={`iv-feature${on ? ' on' : ''}`} title={title}>
      <Icon name={on ? 'check' : 'x'} size={11} />
      {label}
    </span>
  )
}

export function ModelCardsPanel({ api, t }: ModelCardsPanelProps) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const [cards, setCards] = useState<readonly ModelCardView[] | undefined>(undefined)
  const [drift, setDrift] = useState<readonly string[]>([])
  const [live, setLive] = useState<{
    probe: ModelRegistryProbeView
    targets: Readonly<Record<string, ModelLiveStatusView>>
    models?: readonly ModelProviderEntryView[]
  } | undefined>(undefined)
  // `refresh` = 用户点了刷新：要求宿主**现场重探**服务商模型目录，而不是再读一遍静态清单
  const load = async (refresh = false) => {
    setLoading(true); setError(undefined)
    await api.modelsCatalog(refresh ? { refresh: true } : undefined)
      .then(result => {
        setCards(result.cards)
        setDrift(result.consistencyIssues)
        setLive(result.live)
        // 每次成功加载都通知挂着的模型下拉重拉：面板与下拉必须用同一份目录
        // （即使只是打开模型详情，也要把之前缓存的旧/失败目录换掉）
        notifyModelCatalogRefreshed()
      })
      .catch(thrown => { setError(thrown instanceof Error ? thrown.message : String(thrown)) })
    setLoading(false)
  }

  useEffect(() => { void load() }, [])

  /** 图片价格按场景分组，保持数据原有顺序（文生图 → 编辑1张 → 编辑3张）。 */
  const groupImagePricing = (pricing: NonNullable<ModelCardView['imagePricing']>) => {
    type PriceRow = NonNullable<ModelCardView['imagePricing']>[number]
    const groups: Array<{ scene: string; rows: PriceRow[] }> = []
    for (const row of pricing) {
      const last = groups[groups.length - 1]
      if (last !== undefined && last.scene === row.scene) last.rows.push(row)
      else groups.push({ scene: row.scene, rows: [row] })
    }
    return groups
  }

  /**
   * 视频卡 6 个标签的「展示」取值：优先用 capabilities.video（按用户定义，仅影响绿灰），
   * 没有该字段时回退到路由用的底层字段。底层字段被 model-fallback 使用，不能为展示而改。
   */
  const videoFeature = (card: ModelCardView, key: keyof NonNullable<ModelCardView['features']['video']>) => {
    const v = card.features.video
    if (v !== undefined) return v[key]
    switch (key) {
      case 'textToVideo': return card.features.textToVideo ?? { supported: false }
      case 'imageToVideo': return { supported: card.features.imageToVideo }
      case 'multiReference': return card.features.multiFrame
      case 'referenceVideo': return card.features.referenceVideo
      case 'audio': return card.features.audio
      case 'firstLastFrame': return card.features.firstLastFrame
    }
  }

  // 渲染单张能力卡：抽成函数以便按分类框复用（新增卡按 kinds 自动归框）
  const renderCard = (card: ModelCardView) => (
                <div key={card.id} className="iv-model-card" data-model-card={card.id}>
                  <div className="iv-model-card-head">
                    <span className="iv-model-card-name">{card.name}</span>
                    {(() => {
                      const status = live?.targets[card.id]
                      // 有实时结论就以实时为准（服务商会随时关模型）；没探测能力才退回静态自述
                      if (status === undefined) {
                        return (
                          <span className={`iv-chip iv-chip--${card.verified ? 'ok' : 'warn'}`}>
                            {card.verified ? t('modelCardVerified') : t('modelCardUnverified')}
                          </span>
                        )
                      }
                      const kind = status.status === 'available' ? 'ok' : 'warn'
                      const label = status.status === 'available'
                        ? t('modelLiveAvailable')
                        : status.status === 'missing' ? t('modelLiveMissing') : t('modelLiveUnknown')
                      return (
                        <span
                          className={`iv-chip iv-chip--${kind}`}
                          data-model-live={status.status}
                          title={status.detail}
                        >
                          {label}
                        </span>
                      )
                    })()}
                  </div>
                  <div className="iv-model-card-kinds">
                    {card.unregistered === true
                      ? <span className="iv-chip">{t('modelCardUnregistered')}</span>
                      : null}
                  </div>
                  {card.kinds.includes('audio')
                    ? (
                      // 语音卡：三列价格表（计费项 / 价格 / 单位），不显示时长/画幅/分辨率/玩法标签
                      <div className="iv-model-card-pricing" data-model-audio-pricing={card.id}>
                        <div className="iv-model-card-pricing-head">
                          <span>{t('modelCardPricingItem')}</span>
                          <span className="iv-model-card-pricing-col-price">{t('modelCardPricingPrice')}</span>
                          <span>{t('modelCardPricingUnit')}</span>
                        </div>
                        {(card.audioPricing ?? []).map((row, index) => (
                          <div className="iv-model-card-pricing-row" key={`${row.item}::${index}`}>
                            <span>{row.item}</span>
                            <span className="iv-model-card-pricing-col-price">{row.price}</span>
                            <span>{row.unit}</span>
                          </div>
                        ))}
                      </div>
                    )
                    : card.unregistered === true
                      ? (
                        <div className="iv-model-card-tips">
                          <span className="iv-meta" data-model-card-unregistered="true">{t('modelCardUnregisteredHint')}</span>
                        </div>
                      )
                      : (
                      <>
                        {/* 图片卡没有时长概念：这一行改显示分辨率档位；视频卡仍显示时长 */}
                        {card.kinds.includes('image') && !card.kinds.includes('video')
                          ? (
                            <div className="iv-model-card-row">
                              <span className="iv-meta">{t('paramResolution')}：</span>
                              <span>{card.resolutions === undefined || card.resolutions.length === 0 ? '—' : card.resolutions.join('、')}</span>
                            </div>
                          )
                          : (
                            <div className="iv-model-card-row" title={card.duration?.note}>
                              <span className="iv-meta">{t('modelCardDuration')}：</span>
                              <span>
                                {card.duration === undefined
                                  ? '—'
                                  : `${card.duration.minSec}–${card.duration.maxSec}s${card.duration.customizable ? `（${t('modelCardDurationCustom')}）` : `（${t('modelCardDurationFixed')}）`}`}
                              </span>
                            </div>
                          )}
                        <div className="iv-model-card-row">
                          <span className="iv-meta">{t('modelCardRatios')}：</span>
                          <span>{card.aspectRatios.join('、') || '—'}</span>
                        </div>
                        {/* 分辨率以价格表为准——价格表里的档位来自服务商定价，比静态 resolutions 准 */}
                        {/* 图片卡的分辨率已在上面「时长」行位置显示，这里只给视频卡显示，避免重复 */}
                        {card.kinds.includes('image') && !card.kinds.includes('video')
                          ? null
                          : card.resolutionPricing === undefined || card.resolutionPricing.length === 0
                            ? card.resolutions === undefined || card.resolutions.length === 0
                              ? null
                              : (
                                <div className="iv-model-card-row">
                                  <span className="iv-meta">{t('paramResolution')}：</span>
                                  <span>{card.resolutions.join('、')}</span>
                                </div>
                              )
                            : (
                              <div className="iv-model-card-row">
                                <span className="iv-meta">{t('paramResolution')}：</span>
                                <span>{card.resolutionPricing.map(row => row.resolution).join('、')}</span>
                              </div>
                            )}
                        {/* 视频卡：分辨率与价格之间的计费系数（宿主目录下发；未登记显示占位，值由用户按模型提供） */}
                        {card.kinds.includes('video')
                          ? (
                            <div className="iv-model-card-row" data-model-coefficient={card.id}>
                              <span className="iv-meta">{t('modelCardCoefficient')}：</span>
                              <span>{card.coefficient ?? '—'}</span>
                            </div>
                          )
                          : null}
                        {/* 图片卡价格表：按场景分组，每组小标题 + 两列（分辨率 / 元每张），组间横线 */}
                        {card.imagePricing === undefined || card.imagePricing.length === 0
                          ? null
                          : (
                            <>
                              <div className="iv-model-card-row">
                                <span className="iv-meta">{t('modelCardPrice')}：</span>
                              </div>
                              <div className="iv-model-card-pricing iv-model-card-image-pricing" data-model-image-pricing={card.id}>
                                {groupImagePricing(card.imagePricing).map((group, groupIndex) => (
                                  <div
                                    className={`iv-model-card-image-group${groupIndex > 0 ? ' iv-model-card-image-group--sep' : ''}`}
                                    key={group.scene}
                                  >
                                    <div className="iv-model-card-image-group-title">{group.scene}</div>
                                    {group.rows.map((row, index) => (
                                      <div className="iv-model-card-pricing-row iv-model-card-pricing-row--2" key={`${row.resolution}::${index}`}>
                                        <span>{row.resolution}</span>
                                        <span>¥{row.price.toFixed(4)}</span>
                                      </div>
                                    ))}
                                  </div>
                                ))}
                              </div>
                            </>
                          )}
                        {card.resolutionPricing === undefined || card.resolutionPricing.length === 0
                          ? null
                          : (
                            <>
                              {/* 标签放到表格外面，跟「时长：」「分辨率：」同一行样式 */}
                              <div className="iv-model-card-row">
                                <span className="iv-meta">{t('modelCardPrice')}：</span>
                              </div>
                              <div className="iv-model-card-pricing" data-model-pricing={card.id}>
                                <div className="iv-model-card-pricing-head">
                                  <span />
                                  <span>{t('modelCardPriceOutput')}</span>
                                  <span>{t('modelCardPriceInput')}</span>
                                </div>
                                {card.resolutionPricing.map(row => (
                                  <div className="iv-model-card-pricing-row" key={row.resolution}>
                                    <span>{row.resolution}</span>
                                    <span>¥{row.outputPerSec.toFixed(2)}</span>
                                    <span>¥{row.inputPerSec.toFixed(2)}</span>
                                  </div>
                                ))}
                              </div>
                            </>
                          )}
                        {/* 按「个」计价的视频价格表：不含视频输入 / 含视频输入两组，组内按分辨率列 */}
                        {card.clipPricing === undefined
                          ? null
                          : (
                            <>
                              <div className="iv-model-card-row">
                                <span className="iv-meta">{t('modelCardPrice')}：</span>
                              </div>
                              <div className="iv-model-card-pricing iv-model-card-image-pricing" data-model-clip-pricing={card.id}>
                                <div className="iv-model-card-image-group">
                                  <div className="iv-model-card-image-group-title">
                                    {t('modelCardPriceNoVideo')}
                                    {card.clipPricing.noVideoNote === undefined ? null : (
                                      <small className="iv-model-card-image-group-note">（{card.clipPricing.noVideoNote}）</small>
                                    )}
                                  </div>
                                  {card.clipPricing.noVideo.map(row => (
                                    <div className="iv-model-card-pricing-row iv-model-card-pricing-row--2" key={`nv-${row.resolution}`}>
                                      <span>{row.resolution}</span>
                                      <span className="iv-model-card-pricing-col-price">
                                        ¥{row.perClip.toFixed(2)}
                                        <small className="iv-model-card-price-sub">
                                          {t('modelCardPerSec').replace('{price}', row.perSec.toFixed(2))}
                                        </small>
                                      </span>
                                    </div>
                                  ))}
                                </div>
                                <div className="iv-model-card-image-group iv-model-card-image-group--sep">
                                  <div className="iv-model-card-image-group-title">
                                    {t('modelCardPriceWithVideo')}
                                    {card.clipPricing.withVideoNote === undefined ? null : (
                                      <small className="iv-model-card-image-group-note">（{card.clipPricing.withVideoNote}）</small>
                                    )}
                                  </div>
                                  {card.clipPricing.withVideo.map(row => (
                                    <div className="iv-model-card-pricing-row iv-model-card-pricing-row--2" key={`wv-${row.resolution}`}>
                                      <span>{row.resolution}</span>
                                      <span className="iv-model-card-pricing-col-price">¥{row.min.toFixed(2)}～{row.max.toFixed(2)}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </>
                          )}
                        {/* 视频卡价格表下方的官方定价链接：点击新窗直达服务商定价页 */}
                        {card.kinds.includes('video')
                          && (card.resolutionPricing !== undefined && card.resolutionPricing.length > 0
                            || card.clipPricing !== undefined)
                          ? (
                            <div className="iv-model-card-row" data-model-official-pricing={card.id}>
                              <span className="iv-meta">{t('modelCardOfficialPricing')}</span>
                              {card.officialPricingUrl === undefined
                                ? null
                                : (
                                  <a
                                    className="iv-model-card-pricing-link"
                                    data-model-official-pricing-link={card.id}
                                    href={card.officialPricingUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    title={card.officialPricingUrl}
                                  >
                                    <Icon name="link" size={11} />{t('modelCardOfficialPricingLink')}
                                  </a>
                                )}
                            </div>
                          )
                          : null}
                        <div className="iv-model-card-features">
                          {card.kinds.includes('image') && !card.kinds.includes('video')
                            ? card.features.image === undefined
                              ? null  // 图片卡未登记图片能力：不显示任何特性，避免空壳标签
                              : (
                                // 图片卡：文生图 / 图生图 / 多图参考，绿灰各按卡片数据字段
                                <>
                                  <FeatureRow on={card.features.image.textToImage.supported} label={t('modelCardTextToImage')} t={t} note={card.features.image.textToImage.note} />
                                  <FeatureRow on={card.features.image.imageToImage.supported} label={t('modelCardImageToImage')} t={t} note={card.features.image.imageToImage.note} />
                                  <FeatureRow on={card.features.image.multiReference.supported} label={t('modelCardMultiReference')} t={t} note={card.features.image.multiReference.note} />
                                </>
                              )
                            : (
                              // 视频卡：图生视频 / 首尾帧 / 多帧 / 参考视频 / 音频
                              <>
                                <FeatureRow on={videoFeature(card, 'textToVideo').supported} label={t('modelCardTextToVideo')} t={t} note={videoFeature(card, 'textToVideo').note} />
                                <FeatureRow on={videoFeature(card, 'imageToVideo').supported} label={t('modelCardImageToVideo')} t={t} note={videoFeature(card, 'imageToVideo').note} />
                                {/* 多图参考 = 原 multiFrame（多张参考图/关键帧序列），仅展示文案换了，底层字段不变 */}
                                <FeatureRow on={videoFeature(card, 'multiReference').supported} label={t('modelCardMultiReferenceVideo')} t={t} note={videoFeature(card, 'multiReference').note} />
                                <FeatureRow on={videoFeature(card, 'referenceVideo').supported} label={t('modelCardReferenceVideo')} t={t} note={videoFeature(card, 'referenceVideo').note} />
                                <FeatureRow on={videoFeature(card, 'audio').supported} label={t('modelCardAudio')} t={t} note={videoFeature(card, 'audio').note} />
                                <FeatureRow on={videoFeature(card, 'firstLastFrame').supported} label={t('modelCardFirstLastFrame')} t={t} note={videoFeature(card, 'firstLastFrame').note} />
                              </>
                            )}
                        </div>
                      </>
                    )}
                </div>
  )

  const retry = () => { void load(true) }
  const errorView = (
    <PanelState
      view={{
        kind: 'error',
        message: t('modelCardsLoadFailed'),
        detail: error,
        retryLabel: t('paneErrorRetry'),
        onRetry: retry,
      }}
    />
  )

  // 服务商目录按模型类型分组展示，顺序：文本 → 视频 → 图 → 语音 → 其它。
  // 类型与模型名全部来自宿主目录，客户端不内置部署事实。
  const KIND_ORDER: ReadonlyArray<ModelProviderEntryView['kind']> = ['text', 'video', 'image', 'audio', 'other']
  const kindGroups = new Map<ModelProviderEntryView['kind'], ModelProviderEntryView[]>()
  for (const model of live?.models ?? []) {
    const group = kindGroups.get(model.kind) ?? []
    group.push(model)
    kindGroups.set(model.kind, group)
  }

  return (
    <div className="iv-sub" data-model-cards="true">
      <div className="iv-sub-head">
        <span className="iv-sub-title"><Icon name="sparkles" size={11} />{t('modelCardsTitle')}</span>
        <div className="iv-sub-actions">
          <button
            type="button"
            className="iv-btn iv-btn--ghost iv-btn--sm"
            data-model-cards-reload="true"
            disabled={loading}
            onClick={retry}
          >
            {/* 加载中显示省略号：此前这里误用了「加载失败」文案，看起来像刚失败过 */}
            {loading ? '…' : '↻'}
          </button>
        </div>
      </div>
      <span className="iv-meta">{t('modelCardsHint')}</span>
      {live === undefined
        ? null
        : (
          <span
            className={`iv-meta${!live.probe.ok && /余额不足|充值/u.test(live.probe.reason ?? '') ? ' iv-meta--danger' : ''}`}
            data-model-live-probe={live.probe.ok ? 'ok' : 'failed'}
          >
            {live.probe.ok ? `${t('modelLiveProbeOk')} · ${new Date(live.probe.attemptedAt).toLocaleTimeString()}` : `${t('modelLiveProbeFailed')}：${live.probe.reason ?? ''}`}
          </span>
        )}

      {/* 服务商目录：标题单独一行，下面按类型各一个框；每框上方目录 chips、下方同类能力卡 */}
      <div className="iv-micro" data-model-catalog-label="true" data-model-provider-models="true">{t('modelCardsProviderModels')}</div>
      {KIND_ORDER.map(kind => {
        const models = kindGroups.get(kind) ?? []
        // 能力卡按「主 kind」归框：一张卡只进一个框，避免双 kind 卡重复出现。
        // 优先序：audio > video > image。
        const cardKind = (card: ModelCardView): ModelProviderEntryView['kind'] =>
          card.kinds.includes('audio') ? 'audio'
            : card.kinds.includes('video') ? 'video'
              : card.kinds.includes('image') ? 'image' : 'other'
        const cardsForKind = (cards ?? []).filter(card => cardKind(card) === kind)
        if (models.length === 0 && cardsForKind.length === 0) return null
        return (
          <div className="iv-text-models" key={kind} data-model-kind-box={kind} data-model-provider-group={kind}>
            <span className="iv-micro">{t(PROVIDER_KIND_KEY[kind])}</span>
            {models.length === 0
              ? null
              : (
                <div className="iv-text-model-chips">
                  {models.map(model => (
                    <span
                      className="iv-chip iv-text-model-chip"
                      key={model.id}
                      title={model.id}
                      data-model-provider-model={model.id}
                      data-model-provider-kind={model.kind}
                    >
                      {model.name}
                    </span>
                  ))}
                </div>
              )}
            {cardsForKind.length === 0
              ? null
              : (
                <div className="iv-card-grid" data-model-cards-grid={kind}>
                  {cardsForKind.map(renderCard)}
                </div>
              )}
          </div>
        )
      })}

      {/* 全部为空：给可见空态，避免渲染一片空白 */}
      {cards !== undefined && cards.length === 0 && (live?.models ?? []).length === 0
        ? (loading
            ? <PanelState view={{ kind: 'loading' }} />
            : error !== undefined
              ? errorView
              : <PanelState view={{ kind: 'empty', icon: 'sparkles', title: t('modelCardsEmpty'), hint: t('modelCardsHint') }} />)
        : null}

      {/* 刷新中：保留旧卡片，只在顶部给一条细进度 */}
      {loading && cards !== undefined ? <PanelState view={{ kind: 'refreshing' }} /> : null}

      {/* 出错但有旧数据：告警挂在顶部，卡片不消失 */}
      {error !== undefined && cards !== undefined ? errorView : null}

      {drift.length > 0
        ? <span className="iv-meta iv-meta--warn" data-model-cards-drift="true">{t('modelCardsDrift')}：{drift.join('；')}</span>
        : null}
    </div>
  )
}
