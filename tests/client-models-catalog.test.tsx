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

  it('lists upstream text models by provider alongside generation capability cards', async () => {
    const host = fakeApi()
    host.api.listTextModels = async () => ({
      models: [
        { provider: 'threevideo', providerName: 'Threevideo', id: 'deepseek-flash', name: 'DeepSeek Flash' },
        { provider: 'threevideo', providerName: 'Threevideo', id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' },
        { provider: 'deepseek-account', providerName: 'DeepSeek Account', id: 'deepseek-chat', name: 'DeepSeek Chat' },
      ],
      failures: [],
    })
    const view = render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-model-text-models]')).toBeTruthy() })
    expect(screen.getByText(en.modelCardsTextModels)).toBeTruthy()
    expect(screen.getByText('DeepSeek Flash')).toBeTruthy()
    expect(screen.getByText('DeepSeek V4 Pro')).toBeTruthy()
    expect(screen.getByText('DeepSeek Chat')).toBeTruthy()
    expect(view.container.querySelector('[data-model-text-group="Threevideo"]')).toBeTruthy()
    expect(view.container.querySelector('[data-model-text-failures]')).toBeNull()
  })

  it('shows text-model directory failures without hiding the capability cards', async () => {
    const host = fakeApi()
    host.api.listTextModels = async () => ({
      models: [],
      failures: [{ provider: 'down-provider', message: 'connection refused' }],
    })
    const view = render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-model-text-failures]')).toBeTruthy() })
    expect(screen.getByText(/connection refused/)).toBeTruthy()
    expect(screen.getByText('Model One')).toBeTruthy()
  })

  it('lists synthesis and clone voice models next to the text models', async () => {
    const host = fakeApi({
      voiceStatus: {
        available: true,
        provider: 'threevideo',
        voices: [
          { id: 'v1', name: 'Voice One' },
          { id: 'v2', name: 'Voice Two' },
        ],
        model: 'fake-tts-model',
        cloneModel: 'fake-clone-model',
      },
    })
    const view = render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-model-voice-models]')).toBeTruthy() })
    expect(screen.getByText(en.modelCardsVoiceModels)).toBeTruthy()
    expect(view.container.querySelector('[data-model-voice-synth="fake-tts-model"]')).toBeTruthy()
    expect(view.container.querySelector('[data-model-voice-clone="fake-clone-model"]')).toBeTruthy()
    expect(view.container.querySelector('[data-model-voice-availability="ready"]')).toBeTruthy()
    expect(screen.getByText(/2 voices/)).toBeTruthy()
    expect(view.container.querySelector('[data-model-voice-reason]')).toBeNull()
  })

  it('keeps the voice models visible with an actionable reason when voice is not ready', async () => {
    const host = fakeApi({
      voiceStatus: {
        available: false,
        provider: 'threevideo',
        reason: 'voice API key missing',
        voices: [],
        model: 'fake-tts-model',
        cloneModel: 'fake-clone-model',
      },
    })
    const view = render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-model-voice-availability="unavailable"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-model-voice-synth="fake-tts-model"]')).toBeTruthy()
    expect(screen.getByText(/voice API key missing/)).toBeTruthy()
    expect(screen.getByText(/0 voices/)).toBeTruthy()
  })

  it('surfaces a voice status failure without hiding the text models', async () => {
    const host = fakeApi()
    host.api.voiceStatus = async () => { throw new Error('voice endpoint exploded') }
    const view = render(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-model-voice-failure]')).toBeTruthy() })
    expect(screen.getByText(/voice endpoint exploded/)).toBeTruthy()
    expect(screen.getByText('Fake text')).toBeTruthy()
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
