// @vitest-environment jsdom
/**
 * `B-6` 模型能力卡面板：加载 `models/catalog` 并渲染卡片；`consistencyIssues` 非空时照实提示。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { ModelCardsPanel } from '../src/client/panels/ModelCardsPanel.tsx'
import { en } from '../src/client/locales.ts'
import type { WorkbenchLocaleKey } from '../src/client/locales.ts'
import type { ModelCardView } from '../src/client/api.ts'
import { cleanup, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

const t = (k: WorkbenchLocaleKey) => en[k]

describe('ModelCardsPanel (B-6)', () => {
  it('loads and renders model cards from the catalog', async () => {
    const host = fakeApi()
    render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => expect(screen.getByText('Model One')).toBeTruthy())
    expect(screen.getByText('Model Two')).toBeTruthy()
    // 能力矩阵里的特性标签也要出现（图生视频 / 参考视频），两张卡各出现一次
    expect(screen.getAllByText(en.modelCardImageToVideo)).toHaveLength(2)
    expect(screen.getAllByText(en.modelCardReferenceVideo)).toHaveLength(2)
  })

  it('surfaces a drift warning when consistencyIssues is non-empty', async () => {
    const host = fakeApi()
    host.api.modelsCatalog = async () => ({
      cards: [],
      consistencyIssues: ['card X drifted from runtime'],
    })
    render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => expect(screen.getByText(/drifted from runtime/i)).toBeTruthy())
  })

  it('视频卡在分辨率与价格之间显示系数行、价格表下方显示官方定价行；图片卡不显示', async () => {
    const host = fakeApi()
    const videoCard: ModelCardView = {
      id: 'v-card', name: 'Video Card', family: 'test', kinds: ['video'], strength: '', costTier: 'medium',
      aspectRatios: ['16:9'],
      resolutionPricing: [{ resolution: '720P', outputPerSec: 0.5, inputPerSec: 0.5 }],
      features: {
        imageToVideo: true,
        firstLastFrame: { supported: false },
        multiFrame: { supported: false },
        referenceVideo: { supported: false },
        audio: { supported: false },
      },
      promptTips: [], verified: true,
    }
    const imageCard: ModelCardView = {
      id: 'i-card', name: 'Image Card', family: 'test', kinds: ['image'], strength: '', costTier: 'medium',
      aspectRatios: ['1:1'],
      imagePricing: [{ scene: '文生图', resolution: '1024', price: 0.2 }],
      features: {
        imageToVideo: false,
        firstLastFrame: { supported: false },
        multiFrame: { supported: false },
        referenceVideo: { supported: false },
        audio: { supported: false },
        image: {
          textToImage: { supported: true },
          imageToImage: { supported: true },
          multiReference: { supported: false },
        },
      },
      promptTips: [], verified: true,
    }
    host.api.modelsCatalog = async () => ({ cards: [videoCard, imageCard], consistencyIssues: [] })
    const view = render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-model-card="v-card"]')).toBeTruthy() })
    const card = view.container.querySelector('[data-model-card="v-card"]') as HTMLElement
    // 系数行存在且未登记时显示占位
    const coefficient = card.querySelector('[data-model-coefficient]') as HTMLElement
    expect(coefficient).toBeTruthy()
    expect(coefficient.textContent).toContain(en.modelCardCoefficient)
    expect(coefficient.textContent).toContain('—')
    // 官方定价行在价格表之后
    const official = card.querySelector('[data-model-official-pricing]') as HTMLElement
    expect(official).toBeTruthy()
    expect(official.textContent).toContain(en.modelCardOfficialPricing)
    const pricing = card.querySelector('[data-model-pricing]') as HTMLElement
    expect(pricing).toBeTruthy()
    // 顺序：分辨率 → 系数 → 价格表 → 官方定价
    const order = [...card.children].map(el => el.getAttribute('data-model-coefficient') !== null
      ? 'coefficient'
      : el.getAttribute('data-model-official-pricing') !== null ? 'official' : el === pricing ? 'pricing' : 'other')
    expect(order.indexOf('coefficient')).toBeLessThan(order.indexOf('pricing'))
    expect(order.indexOf('pricing')).toBeLessThan(order.indexOf('official'))
    // 未登记链接时只显示文案，不渲染可点击链接
    expect(official.querySelector('[data-model-official-pricing-link]')).toBeNull()
    // 图片卡两行都不出现
    const imageEl = view.container.querySelector('[data-model-card="i-card"]') as HTMLElement
    expect(imageEl.querySelector('[data-model-coefficient]')).toBeNull()
    expect(imageEl.querySelector('[data-model-official-pricing]')).toBeNull()
  })

  it('官方定价行渲染成可点击链接：href 取卡片地址、新窗打开，未登记链接时不渲染', async () => {
    const host = fakeApi()
    const url = 'https://platform.minimax.cn/docs/pricing/overview#models/video'
    const linked: ModelCardView = {
      id: 'minimax-h3', name: 'minimax-h3', family: 'minimax', kinds: ['video'], strength: '', costTier: 'medium',
      aspectRatios: ['16:9'], officialPricingUrl: url,
      resolutionPricing: [{ resolution: '768P', outputPerSec: 0.5, inputPerSec: 0.5 }],
      features: {
        imageToVideo: true, firstLastFrame: { supported: false }, multiFrame: { supported: false },
        referenceVideo: { supported: false }, audio: { supported: false },
      },
      promptTips: [], verified: true,
    }
    const plain: ModelCardView = { ...linked, id: 'plain-video', name: 'Plain Video', officialPricingUrl: undefined }
    host.api.modelsCatalog = async () => ({ cards: [linked, plain], consistencyIssues: [] })
    const view = render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-model-card="minimax-h3"]')).toBeTruthy() })
    const link = view.container.querySelector('[data-model-official-pricing-link="minimax-h3"]') as HTMLAnchorElement
    expect(link).toBeTruthy()
    expect(link.getAttribute('href')).toBe(url)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noreferrer')
    expect(link.textContent).toContain(en.modelCardOfficialPricingLink)
    const row = view.container.querySelector('[data-model-official-pricing="minimax-h3"]') as HTMLElement
    expect(row.textContent).toContain(en.modelCardOfficialPricing)
    expect(view.container.querySelector('[data-model-official-pricing-link="plain-video"]')).toBeNull()
  })

  it('shows the provider catalog as returned and marks unregistered capability cards', async () => {
    const host = fakeApi()
    const live = {
      probe: { attemptedAt: '2026-12-20T00:00:00.000Z', ok: true, ids: ['happywan', 'deepseek-flash'] },
      targets: { happywan: { status: 'available' as const } },
      models: [
        { id: 'happywan', name: 'happywan', kind: 'video' as const },
        { id: 'deepseek-flash', name: 'deepseek-flash', kind: 'text' as const },
      ],
    }
    const unregistered: ModelCardView = {
      id: 'happywan', name: 'happywan', family: 'provider', kinds: ['video'], strength: '',
      costTier: 'medium', aspectRatios: [],
      features: {
        imageToVideo: false,
        firstLastFrame: { supported: false },
        multiFrame: { supported: false },
        referenceVideo: { supported: false },
        audio: { supported: false },
      },
      promptTips: [], verified: false, unregistered: true,
    }
    host.api.modelsCatalog = async () => ({ cards: [unregistered], consistencyIssues: [], live })
    const view = render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-model-provider-models]')).toBeTruthy() })
    // 目录原样列出，包括不生成卡片的文本模型
    expect(view.container.querySelector('[data-model-provider-model="happywan"]')?.getAttribute('data-model-provider-kind')).toBe('video')
    expect(view.container.querySelector('[data-model-provider-model="deepseek-flash"]')?.getAttribute('data-model-provider-kind')).toBe('text')
    // 未登记能力的卡只给名称/类型/提示，不伪造能力矩阵
    expect(view.container.querySelector('[data-model-card="happywan"]')).toBeTruthy()
    expect(view.container.querySelector('[data-model-card-unregistered="true"]')).toBeTruthy()
    expect(screen.queryByText(en.modelCardImageToVideo)).toBeNull()
  })

  it('groups the provider catalog by model kind in text/video/image/audio/other order', async () => {
    const host = fakeApi()
    const live = {
      probe: { attemptedAt: '2026-12-23T00:00:00.000Z', ok: true, ids: [] },
      targets: {},
      models: [
        { id: 'v1', name: 'Video One', kind: 'video' as const },
        { id: 'a1', name: 'Audio One', kind: 'audio' as const },
        { id: 'i1', name: 'Image One', kind: 'image' as const },
        { id: 't1', name: 'Text One', kind: 'text' as const },
      ],
    }
    host.api.modelsCatalog = async () => ({ cards: [], consistencyIssues: [], live })
    const view = render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-model-provider-models]')).toBeTruthy() })
    const groups = [...view.container.querySelectorAll('[data-model-provider-group]')]
      .map(element => element.getAttribute('data-model-provider-group'))
    expect(groups).toEqual(['text', 'video', 'image', 'audio'])
    expect(view.container.querySelector('[data-model-provider-group="text"] [data-model-provider-model="t1"]')).toBeTruthy()
    expect(view.container.querySelector('[data-model-provider-group="image"] [data-model-provider-model="i1"]')).toBeTruthy()
    expect(view.container.querySelector('[data-model-provider-group="video"] [data-model-provider-model="v1"]')).toBeTruthy()
    expect(view.container.querySelector('[data-model-provider-group="audio"] [data-model-provider-model="a1"]')).toBeTruthy()
    // 被删掉的两块不再渲染
    expect(view.container.querySelector('[data-model-text-models]')).toBeNull()
    expect(view.container.querySelector('[data-model-voice-models]')).toBeNull()
  })

  it('places capability cards into the box matching their kind (new cards auto-match)', async () => {
    const host = fakeApi()
    const live = {
      probe: { attemptedAt: '2026-12-23T00:00:00.000Z', ok: true, ids: [] },
      targets: {},
      models: [
        { id: 'v-new', name: 'Brand New Video', kind: 'video' as const },
        { id: 'i-new', name: 'Brand New Image', kind: 'image' as const },
      ],
    }
    const makeCard = (id: string, name: string, kinds: readonly ('image' | 'video')[]): ModelCardView => ({
      id, name, family: 'test', kinds, strength: '', costTier: 'medium', aspectRatios: [],
      features: {
        imageToVideo: false,
        firstLastFrame: { supported: false },
        multiFrame: { supported: false },
        referenceVideo: { supported: false },
        audio: { supported: false },
      },
      promptTips: [], verified: true,
    })
    // 两张新卡：一张视频、一张图片；按 kinds 自动归框，不写死模型名
    host.api.modelsCatalog = async () => ({
      cards: [
        makeCard('vct', 'New Video Card', ['video']),
        makeCard('ict', 'New Image Card', ['image']),
      ],
      consistencyIssues: [], live,
    })
    const view = render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-model-kind-box="video"]')).toBeTruthy() })
    // 视频框里有视频卡，不含图片卡；图片框反之
    expect(view.container.querySelector('[data-model-kind-box="video"] [data-model-card="vct"]')).toBeTruthy()
    expect(view.container.querySelector('[data-model-kind-box="video"] [data-model-card="ict"]')).toBeNull()
    expect(view.container.querySelector('[data-model-kind-box="image"] [data-model-card="ict"]')).toBeTruthy()
    expect(view.container.querySelector('[data-model-kind-box="image"] [data-model-card="vct"]')).toBeNull()
    // 目录 chips 也在各自框里
    expect(view.container.querySelector('[data-model-kind-box="video"] [data-model-provider-model="v-new"]')).toBeTruthy()
    expect(view.container.querySelector('[data-model-kind-box="image"] [data-model-provider-model="i-new"]')).toBeTruthy()
    // 文本框/语音框没有能力卡
    expect(view.container.querySelector('[data-model-kind-box="text"] [data-model-card]')).toBeNull()
  })

  it('hides prompt tips and cost chips; video features follow data (no forced green)', async () => {
    const host = fakeApi()
    const card: ModelCardView = {
      id: 'clean-card', name: 'Clean Card', family: 'test', kinds: ['video'],
      strength: '', costTier: 'high', aspectRatios: ['16:9'],
      features: {
        textToVideo: { supported: true },
        imageToVideo: true,
        firstLastFrame: { supported: false },
        multiFrame: { supported: false },
        referenceVideo: { supported: false, note: '实际以服务商能力为准' },
        audio: { supported: false },
      },
      promptTips: ['这条提示词技巧不应显示'], verified: true,
    }
    host.api.modelsCatalog = async () => ({ cards: [card], consistencyIssues: [] })
    const view = render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-model-card="clean-card"]')).toBeTruthy() })
    const el = view.container.querySelector('[data-model-card="clean-card"]') as HTMLElement
    // 提示词技巧块不渲染
    expect(el.textContent).not.toContain('这条提示词技巧不应显示')
    // 成本标签不渲染
    expect(el.textContent).not.toContain(en.modelCardCostHigh)
    // 视频卡 6 个标签，顺序：文生视频/图生视频/多图参考/参考视频/音频/首尾帧
    const features = [...el.querySelectorAll('.iv-feature')]
    expect(features.map(node => node.textContent)).toEqual([
      en.modelCardTextToVideo, en.modelCardImageToVideo, en.modelCardMultiReferenceVideo,
      en.modelCardReferenceVideo, en.modelCardAudio, en.modelCardFirstLastFrame,
    ])
    // 绿灰严格按数据：true 绿、false 灰（不再强制全绿）
    const refFeat = features.find(node => node.textContent?.includes(en.modelCardReferenceVideo))
    const imgFeat = features.find(node => node.textContent?.includes(en.modelCardImageToVideo))
    expect(refFeat?.classList.contains('on')).toBe(false)
    expect(imgFeat?.classList.contains('on')).toBe(true)
    // note 仍保留在 title（照实说明）
    expect(refFeat?.getAttribute('title')).toBe('实际以服务商能力为准')
  })

  it('video display matrix overrides routing flags so all six tags can be green', async () => {
    const host = fakeApi()
    const card: ModelCardView = {
      id: 'display-card', name: 'Display Card', family: 'test', kinds: ['video'],
      strength: '', costTier: 'high', aspectRatios: ['16:9'],
      // 路由字段保留 false（不改生成行为）
      features: {
        textToVideo: { supported: true }, imageToVideo: true,
        firstLastFrame: { supported: false }, multiFrame: { supported: false },
        referenceVideo: { supported: false }, audio: { supported: false },
        // 展示字段：六项全支持
        video: {
          textToVideo: { supported: true }, imageToVideo: { supported: true },
          multiReference: { supported: true }, referenceVideo: { supported: true },
          audio: { supported: true }, firstLastFrame: { supported: true },
        },
      },
      promptTips: [], verified: true,
    }
    host.api.modelsCatalog = async () => ({ cards: [card], consistencyIssues: [] })
    const view = render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-model-card="display-card"]')).toBeTruthy() })
    const el = view.container.querySelector('[data-model-card="display-card"]') as HTMLElement
    const features = [...el.querySelectorAll('.iv-feature')]
    expect(features).toHaveLength(6)
    expect(features.every(node => node.classList.contains('on'))).toBe(true)
  })

  it('image cards show image-specific features (text/image/multi-reference) with per-card green-gray', async () => {
    const host = fakeApi()
    const card: ModelCardView = {
      id: 'img-card', name: 'Image Card', family: 'test', kinds: ['image'],
      strength: '', costTier: 'low', aspectRatios: ['1:1'], resolutions: ['1024*1024', '1152*864'],
      features: {
        imageToVideo: false,
        firstLastFrame: { supported: false },
        multiFrame: { supported: false },
        referenceVideo: { supported: false },
        audio: { supported: false },
        image: {
          textToImage: { supported: true },
          imageToImage: { supported: true },
          multiReference: { supported: false, note: '该模型不支持多图参考' },
        },
      },
      promptTips: [], verified: true,
    }
    host.api.modelsCatalog = async () => ({ cards: [card], consistencyIssues: [] })
    const view = render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-model-card="img-card"]')).toBeTruthy() })
    const el = view.container.querySelector('[data-model-card="img-card"]') as HTMLElement
    const features = [...el.querySelectorAll('.iv-feature')]
    // 图片卡显示 3 个图片标签，不显示视频标签
    expect(features.map(node => node.textContent)).toEqual([
      en.modelCardTextToImage, en.modelCardImageToImage, en.modelCardMultiReference,
    ])
    // 绿灰按数据：文生图/图生图绿，多图参考灰
    expect(features[0].classList.contains('on')).toBe(true)
    expect(features[1].classList.contains('on')).toBe(true)
    expect(features[2].classList.contains('on')).toBe(false)
    expect(features[2].getAttribute('title')).toBe('该模型不支持多图参考')
    // 图片卡：时长行换成分辨率，显示像素尺寸且不重复；不显示「时长」
    expect(el.textContent).toContain('1024*1024')
    expect(el.textContent).toContain('1152*864')
    expect(el.textContent).not.toContain(en.modelCardDuration)
    expect(el.querySelectorAll('.iv-model-card-row').length).toBe(2) // 分辨率 + 支持画幅，各一行
  })

  it('renders image pricing table (scene × resolution × CNY/image) and puts audio card in the audio box', async () => {
    const host = fakeApi()
    const live = {
      probe: { attemptedAt: '2026-12-23T00:00:00.000Z', ok: true, ids: [] },
      targets: {},
      models: [
        { id: 'MiniMax-H3-Image', name: 'MiniMax-H3-Image', kind: 'image' as const },
        { id: 'speech-2.8-hd', name: 'speech-2.8-hd', kind: 'audio' as const },
      ],
    }
    const imgCard: ModelCardView = {
      id: 'MiniMax-H3-Image', name: 'MiniMax-H3-Image', family: 'minimax', kinds: ['image'],
      strength: '', costTier: 'medium', aspectRatios: ['1:1'],
      resolutions: ['1K（1024×1024）', '2K（2048×2048）', '4K（4096×4096）'],
      imagePricing: [
        { scene: '文生图', resolution: '1K', price: 0.1430 },
        { scene: '图片编辑（3张参考图）', resolution: '4K', price: 0.5211 },
      ],
      features: {
        imageToVideo: false, firstLastFrame: { supported: false }, multiFrame: { supported: false },
        referenceVideo: { supported: false }, audio: { supported: false },
        image: {
          textToImage: { supported: true }, imageToImage: { supported: true }, multiReference: { supported: true },
        },
      },
      promptTips: [], verified: true,
    }
    const audioCard: ModelCardView = {
      id: 'speech-2.8-hd', name: 'speech-2.8-hd', family: 'speech', kinds: ['audio'],
      strength: '', costTier: 'low', aspectRatios: [],
      audioPricing: [
        { item: '输入', price: 1.5, unit: '元/百万 Token' },
        { item: '输出', price: 12, unit: '元/百万 Token' },
      ],
      features: {
        imageToVideo: false, firstLastFrame: { supported: false }, multiFrame: { supported: false },
        referenceVideo: { supported: false }, audio: { supported: false },
      },
      promptTips: [], verified: true,
    }
    host.api.modelsCatalog = async () => ({ cards: [imgCard, audioCard], consistencyIssues: [], live })
    const view = render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-model-kind-box="audio"]')).toBeTruthy() })
    // 图片卡在图片框，价格表按场景分组：场景小标题 + 两列明细 + 组间横线
    expect(view.container.querySelector('[data-model-kind-box="image"] [data-model-card="MiniMax-H3-Image"]')).toBeTruthy()
    const imgPricing = view.container.querySelector('[data-model-image-pricing="MiniMax-H3-Image"]') as HTMLElement
    expect(imgPricing).toBeTruthy()
    const groups = [...imgPricing.querySelectorAll('.iv-model-card-image-group')]
    expect(groups).toHaveLength(2)
    expect(groups[0].querySelector('.iv-model-card-image-group-title')?.textContent).toBe('文生图')
    expect(groups[1].querySelector('.iv-model-card-image-group-title')?.textContent).toBe('图片编辑（3张参考图）')
    expect(imgPricing.textContent).toContain('0.1430')
    expect(imgPricing.textContent).toContain('0.5211')
    expect(imgPricing.querySelectorAll('.iv-model-card-image-group--sep')).toHaveLength(1)
    // 语音卡在语音框，显示三列语音价格表（计费项/价格/单位），且不含时长/画幅/玩法标签
    expect(view.container.querySelector('[data-model-kind-box="audio"] [data-model-card="speech-2.8-hd"]')).toBeTruthy()
    const audioPricing = view.container.querySelector('[data-model-audio-pricing="speech-2.8-hd"]') as HTMLElement
    expect(audioPricing).toBeTruthy()
    expect(audioPricing.textContent).toContain('1.5')
    expect(audioPricing.textContent).toContain('12')
    expect(audioPricing.textContent).toContain('元/百万 Token')
    expect(audioPricing.textContent).toContain(en.modelCardPricingUnit)
    const audioEl = view.container.querySelector('[data-model-card="speech-2.8-hd"]') as HTMLElement
    expect(audioEl.textContent).not.toContain(en.modelCardDuration)
    expect(audioEl.querySelectorAll('.iv-feature')).toHaveLength(0)
  })

  it('shows the empty hint when no cards are returned', async () => {
    const host = fakeApi()
    host.api.modelsCatalog = async () => ({ cards: [], consistencyIssues: [] })
    render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => expect(screen.getByText(en.modelCardsEmpty)).toBeTruthy())
  })

  it('renders per-resolution pricing as a three-column table', async () => {
    const host = fakeApi()
    const priced: ModelCardView = {
      id: 'MiniMax-H3-Highspeed', name: 'MiniMax-H3-Highspeed', family: 'minimax', kinds: ['video'],
      strength: '', costTier: 'medium', aspectRatios: [], resolutions: ['480P', '768P'],
      resolutionPricing: [
        { resolution: '480P', outputPerSec: 0.26, inputPerSec: 0.26 },
        { resolution: '768P', outputPerSec: 0.40, inputPerSec: 0.40 },
      ],
      features: {
        imageToVideo: false, firstLastFrame: { supported: false }, multiFrame: { supported: false },
        referenceVideo: { supported: false }, audio: { supported: false },
      },
      promptTips: [], verified: true,
    }
    host.api.modelsCatalog = async () => ({ cards: [priced], consistencyIssues: [] })
    const view = render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-model-pricing="MiniMax-H3-Highspeed"]')).toBeTruthy() })
    const table = view.container.querySelector('[data-model-pricing="MiniMax-H3-Highspeed"]')!
    // 「价格：」标签在表格外面（跟时长/分辨率同款行样式），表格内只留输出/输入两列表头
    expect(view.container.textContent).toContain(`${en.modelCardPrice}：`)
    expect(table.textContent).not.toContain(en.modelCardPrice)
    expect(table.textContent).toContain(en.modelCardPriceOutput)
    expect(table.textContent).toContain(en.modelCardPriceInput)
    expect(table.textContent).toContain('¥0.26')
    expect(table.textContent).toContain('¥0.40')
    // 价格表只列有价格的档（2 行）
    expect(table.querySelectorAll('.iv-model-card-pricing-row')).toHaveLength(2)
    // 上面的「分辨率」行跟随价格表：只显示 480P/768P，不显示没价格的 2K
    expect(view.container.textContent).toContain(`Resolution：480P、768P`)
    expect(view.container.textContent).not.toContain('Resolution：480P、768P、2K')
  })

  it('renders clip-priced video table (no-video per-clip/per-sec + with-video range)', async () => {
    const host = fakeApi()
    const priced: ModelCardView = {
      id: 'seedance-2.5', name: 'seedance-2.5', family: 'seedance', kinds: ['video'],
      strength: '', costTier: 'medium', aspectRatios: [], resolutions: ['480p', '720p'],
      clipPricing: {
        noVideoNote: '以下价格均按 16:9、输出视频时长 5 秒估算。',
        withVideoNote: '以下价格均按 16:9、输入视频时长 2～30 秒、输出视频时长 5 秒估算。价格下限对应输入 2～4 秒，价格上限对应输入 30 秒。',
        noVideo: [
          { resolution: '480p', perClip: 3.36, perSec: 0.67 },
          { resolution: '720p', perClip: 7.56, perSec: 1.51 },
        ],
        withVideo: [
          { resolution: '480p', min: 3.63, max: 14.12 },
          { resolution: '720p', min: 8.16, max: 31.75 },
        ],
      },
      features: {
        imageToVideo: false, firstLastFrame: { supported: false }, multiFrame: { supported: false },
        referenceVideo: { supported: false }, audio: { supported: false },
      },
      promptTips: [], verified: true,
    }
    host.api.modelsCatalog = async () => ({ cards: [priced], consistencyIssues: [] })
    const view = render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-model-clip-pricing="seedance-2.5"]')).toBeTruthy() })
    const table = view.container.querySelector('[data-model-clip-pricing="seedance-2.5"]') as HTMLElement
    // 价格行不再显示「元/个」单位，只保留「价格：」标签
    expect(view.container.textContent).not.toContain('元/个')
    expect(view.container.textContent).not.toContain('CNY / clip')
    expect(table.textContent).toContain(en.modelCardPriceNoVideo)
    expect(table.textContent).toContain(en.modelCardPriceWithVideo)
    expect(table.textContent).toContain('¥3.36')
    expect(table.textContent).toContain(en.modelCardPerSec.replace('{price}', '0.67'))
    expect(table.textContent).toContain('¥3.63～14.12')
    expect(table.querySelectorAll('.iv-model-card-image-group-note')).toHaveLength(2)
    expect(table.textContent).toContain('以下价格均按 16:9、输出视频时长 5 秒估算。')
    expect(table.textContent).toContain('价格上限对应输入 30 秒。')
    expect(table.querySelectorAll('.iv-model-card-image-group')).toHaveLength(2)
    expect(table.querySelectorAll('.iv-model-card-pricing-row')).toHaveLength(4)
  })
})

describe('ModelCardsPanel 实时可用性（真实校验，不伪造）', () => {
  const probeBase = { attemptedAt: '2026-11-02T10:00:00.000Z', ok: true, ids: ['m1', 'm2'] }

  it('按服务商目录逐卡标注：列出 / 未列出 / 无法校验', async () => {
    const host = fakeApi({
      modelLive: {
        probe: { ...probeBase, ok: false, ids: [], reason: 'HTTP 404' },
        targets: {
          m1: { status: 'available' },
          m2: { status: 'missing', detail: '服务商模型目录里没有这个 id' },
        },
      },
    })
    render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => expect(screen.getByText(en.modelLiveAvailable)).toBeTruthy())
    expect(screen.getByText(en.modelLiveMissing)).toBeTruthy()
    // 探测失败时如实说明原因，而不是继续显示"已校验"
    expect(screen.getByText(new RegExp(en.modelLiveProbeFailed))).toBeTruthy()
    expect(screen.getByText(/HTTP 404/)).toBeTruthy()
  })

  it('刷新按钮要求宿主现场重探（refresh=true），不是再读静态清单', async () => {
    const host = fakeApi({
      modelLive: { probe: probeBase, targets: { m1: { status: 'available' }, m2: { status: 'available' } } },
    })
    render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => expect(screen.getAllByText(en.modelLiveAvailable)).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: '↻' }))
    await waitFor(() => expect(host.calls).toContain('models/catalog?refresh'))
  })
})
