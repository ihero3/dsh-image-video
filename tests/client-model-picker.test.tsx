// @vitest-environment jsdom
/**
 * `T2` 模型选择器：快速路径可以指定模型，并与能力卡联动。
 *
 * 断言：
 * 1. 图片/视频各有一个下拉，候选按 `kinds` 过滤（图片下拉里不出现纯视频模型）；
 * 2. 首项是「自动」（= 宿主默认）；选中的模型只回填下拉，不再额外渲染能力摘要；
 * 3. 选中的模型随请求下发；不选则**不下发 model**（保持宿主默认链）。
 * 4. 能力卡目录取不到时降级为自动 + 明确提示，不假装有候选。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { render as testingLibraryRender } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { ModelPicker, notifyModelCatalogRefreshed } from '../src/client/panels/ModelPicker.tsx'
import { ModelCardsPanel } from '../src/client/panels/ModelCardsPanel.tsx'
import { en } from '../src/client/locales.ts'
import type { WorkbenchLocaleKey } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, openCreateTab, render } from './client-fake-api.ts'
import type { ModelCardView } from '../src/client/api.ts'

afterEach(cleanup)

const CARDS: ModelCardView[] = [
  {
    id: 'img-a', name: 'Image A', family: 'fam', kinds: ['image'], strength: '通用文生图',
    costTier: 'low', aspectRatios: ['1:1'],
    features: {
      imageToVideo: false,
      firstLastFrame: { supported: false }, multiFrame: { supported: false },
      referenceVideo: { supported: false }, audio: { supported: false },
    },
    promptTips: ['四段式'], verified: true,
  },
  {
    id: 'vid-b', name: 'Video B', family: 'fam', kinds: ['video'], strength: '图生视频默认',
    costTier: 'medium', duration: { minSec: 1, maxSec: 30, customizable: true }, aspectRatios: ['16:9'],
    features: {
      imageToVideo: true,
      firstLastFrame: { supported: true }, multiFrame: { supported: true },
      referenceVideo: { supported: true }, audio: { supported: true },
    },
    promptTips: ['写运镜'], verified: true,
  },
]

function renderQuick(cards: readonly ModelCardView[] = CARDS) {
  const host = fakeApi({})
  const catalog = vi.fn(async () => ({ cards, consistencyIssues: [] }))
  ;(host.api as unknown as { modelsCatalog: typeof catalog }).modelsCatalog = catalog
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '模型项目',
    createdAt: '2026-10-21T00:00:00.000Z', updatedAt: '2026-10-21T00:00:00.000Z',
  })
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  return { host, view, catalog }
}

describe('模型选择器（T2）', () => {
  it('图片/视频下拉存在，且按 kinds 过滤', async () => {
    const { view } = renderQuick()
    await waitFor(() => {
      const image = view.container.querySelector('[data-generate-model="image"]') as HTMLSelectElement
      expect(image?.options.length).toBe(2) // 自动 + Image A
    })
    const image = view.container.querySelector('[data-generate-model="image"]') as HTMLSelectElement
    expect(image.options[0]!.textContent).toContain(en.generateParamAuto)
    expect(Array.from(image.options).map(o => o.value)).toEqual(['', 'img-a'])
    // 视频模型只在生视频页：切过去再看它
    await openCreateTab(view, 'video')
    const video = await waitFor(() => {
      const element = view.container.querySelector('[data-generate-model="video"]') as HTMLSelectElement | null
      if (element === null) throw new Error('missing video model picker')
      return element
    })
    expect(Array.from(video.options).map(o => o.value)).toEqual(['', 'vid-b'])
  })

  it('模型详情刷新目录后，挂着的下拉会跟着重拉候选', async () => {
    const { view, catalog } = renderQuick()
    await waitFor(() => {
      const image = view.container.querySelector('[data-generate-model="image"]') as HTMLSelectElement
      expect(image?.options.length).toBe(2)
    })
    catalog.mockResolvedValue({
      cards: [...CARDS, { ...CARDS[0]!, id: 'img-new', name: 'Image New' }],
      consistencyIssues: [],
    })
    notifyModelCatalogRefreshed()
    await waitFor(() => {
      const image = view.container.querySelector('[data-generate-model="image"]') as HTMLSelectElement
      expect(Array.from(image.options).map(option => option.value)).toEqual(['', 'img-a', 'img-new'])
    })
  })

  it('显示宿主解析的默认模型：下拉标「默认」+ 下方写出模型名', async () => {
    const host = fakeApi({})
    const catalog = vi.fn(async () => ({
      cards: CARDS, consistencyIssues: [], defaults: { image: 'img-a', video: 'vid-b' },
    }))
    ;(host.api as unknown as { modelsCatalog: typeof catalog }).modelsCatalog = catalog
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '默认模型项目',
      createdAt: '2026-10-21T00:00:00.000Z', updatedAt: '2026-10-21T00:00:00.000Z',
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)

    const note = await waitFor(() => {
      const element = view.container.querySelector('[data-model-picker-default]')
      if (element === null) throw new Error('默认模型说明没出现')
      return element as HTMLElement
    })
    expect(note.textContent).toContain(en.modelDefaultHint)
    expect(note.getAttribute('data-model-picker-default')).toBe('img-a')

    const image = view.container.querySelector('[data-generate-model="image"]') as HTMLSelectElement
    const chosen = Array.from(image.options).find(option => option.value === 'img-a')
    expect(chosen?.textContent).toContain(en.modelDefaultTag)
    // 视频侧同样有默认（vid-b）
    await openCreateTab(view, 'video')
    const video = await waitFor(() => {
      const element = view.container.querySelector('[data-generate-model="video"]') as HTMLSelectElement | null
      if (element === null) throw new Error('missing video picker')
      return element
    })
    expect(video.getAttribute('data-generate-model')).toBe('video')
  })

  it('选中后只回填下拉，不渲染能力摘要', async () => {
    const { view } = renderQuick()
    await waitFor(() => { expect(view.container.querySelector('[data-generate-model="image"]')).toBeTruthy() })
    const image = view.container.querySelector('[data-generate-model="image"]') as HTMLSelectElement
    fireEvent.change(image, { target: { value: 'img-a' } })
    await waitFor(() => {
      expect((view.container.querySelector('[data-generate-model="image"]') as HTMLSelectElement).value).toBe('img-a')
    })
    expect(view.container.querySelector('[data-model-picker-note]')).toBeNull()
  })

  it('选中的模型随请求下发；不选则不下发 model', async () => {
    const { host, view } = renderQuick()
    const spy = vi.fn(async () => ({ mediaMode: 'image' as const, path: '/tmp/o.png', bytes: 1 }))
    ;(host.api as unknown as { generateMedia: typeof spy }).generateMedia = spy

    const box = await screen.findByPlaceholderText(en.generatePromptPlaceholder)
    fireEvent.change(box, { target: { value: '海边灯塔' } })
    // 先不选模型
    fireEvent.click(screen.getByRole('button', { name: en.generateImage }))
    await waitFor(() => { expect(spy).toHaveBeenCalledTimes(1) })
    expect((spy.mock.calls[0]![0] as Record<string, unknown>).model).toBeUndefined()

    // 选模型后再发一次（成功后提示词被清空，要重新填）
    const image = view.container.querySelector('[data-generate-model="image"]') as HTMLSelectElement
    fireEvent.change(image, { target: { value: 'img-a' } })
    const box2 = await screen.findByPlaceholderText(en.generatePromptPlaceholder)
    fireEvent.change(box2, { target: { value: '海边灯塔，第二次' } })
    await waitFor(() => { expect(screen.queryByRole('button', { name: en.generateImage })).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: en.generateImage }))
    await waitFor(() => { expect(spy).toHaveBeenCalledTimes(2) })
    expect((spy.mock.calls[1]![0] as Record<string, unknown>).model).toBe('img-a')
  })

  it('目录不可用时降级为自动并提示', async () => {
    const { view } = renderQuick()
    const host = fakeApi({})
    void host
    // 换一个会抛错的 api
    const broken = fakeApi({})
    ;(broken.api as unknown as { modelsCatalog: () => Promise<never> }).modelsCatalog = async () => { throw new Error('no catalog') }
    broken.projects.push({
      schemaVersion: 1, id: 'prj-2', name: '坏目录',
      createdAt: '2026-10-21T00:00:00.000Z', updatedAt: '2026-10-21T00:00:00.000Z',
    })
    cleanup()
    const view2 = render(<Workbench {...clientProps({ api: broken.api })} />)
    await waitFor(() => {
      expect(view2.container.querySelector('[data-model-picker-error="true"]')).toBeTruthy()
    })
    const image = view2.container.querySelector('[data-generate-model="image"]') as HTMLSelectElement
    expect(image.options.length).toBe(1) // 只有「自动」
    void view
  })

  it('候选来自服务商 /models 实时目录，不再用静态能力卡名单', async () => {
    const host = fakeApi({})
    const catalog = vi.fn(async () => ({
      cards: CARDS,
      consistencyIssues: [],
      live: {
        probe: { attemptedAt: '2026-12-24T00:00:00.000Z', ok: true, ids: ['img-new', 'api-video-new', 'deepseek-flash'] },
        targets: {},
        models: [
          { id: 'img-new', name: 'img-new', kind: 'image' as const },
          { id: 'api-video-new', name: 'api-video-new', kind: 'video' as const },
          { id: 'deepseek-flash', name: 'deepseek-flash', kind: 'text' as const },
        ],
      },
    }))
    ;(host.api as unknown as { modelsCatalog: typeof catalog }).modelsCatalog = catalog
    host.projects.push({
      schemaVersion: 1, id: 'prj-3', name: '实时目录',
      createdAt: '2026-10-21T00:00:00.000Z', updatedAt: '2026-10-21T00:00:00.000Z',
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => {
      const image = view.container.querySelector('[data-generate-model="image"]') as HTMLSelectElement
      expect(Array.from(image.options).map(option => option.value)).toEqual(['', 'img-new'])
    })
    await openCreateTab(view, 'video')
    const video = await waitFor(() => {
      const element = view.container.querySelector('[data-generate-model="video"]') as HTMLSelectElement | null
      if (element === null) throw new Error('missing video picker')
      return element
    })
    expect(Array.from(video.options).map(option => option.value)).toEqual(['', 'api-video-new'])
    expect(video.getAttribute('data-model-picker-source')).toBe('provider')
  })

  it('服务商目录探测失败时不展示静态名单，只留「自动」并说明原因', async () => {
    const host = fakeApi({})
    ;(host.api as unknown as { modelsCatalog: () => Promise<unknown> }).modelsCatalog = async () => ({
      cards: CARDS,
      consistencyIssues: [],
      live: {
        probe: { attemptedAt: '2026-12-24T00:00:00.000Z', ok: false, ids: [], reason: 'HTTP 401' },
        targets: {},
        models: [],
      },
    })
    host.projects.push({
      schemaVersion: 1, id: 'prj-4', name: '探测失败',
      createdAt: '2026-10-21T00:00:00.000Z', updatedAt: '2026-10-21T00:00:00.000Z',
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => {
      expect(view.container.querySelector('[data-model-picker-error="true"]')).toBeTruthy()
    })
    const image = view.container.querySelector('[data-generate-model="image"]') as HTMLSelectElement
    expect(Array.from(image.options).map(option => option.value)).toEqual([''])
    expect(image.getAttribute('data-model-picker-source')).toBe('unavailable')
    expect(view.container.querySelector('[data-model-picker-error="true"]')?.getAttribute('title')).toBe('HTTP 401')
  })

  it('当前值不在实时目录里时保留显示且禁用，不静默漂移成「自动」', async () => {
    const host = fakeApi({})
    ;(host.api as unknown as { modelsCatalog: () => Promise<unknown> }).modelsCatalog = async () => ({
      cards: [],
      consistencyIssues: [],
      live: {
        probe: { attemptedAt: '2026-12-24T00:00:00.000Z', ok: true, ids: ['seedance-2.0-mini'] },
        targets: {},
        models: [{ id: 'seedance-2.0-mini', name: 'seedance-2.0-mini', kind: 'video' }],
      },
    })
    const t = (key: WorkbenchLocaleKey) => en[key]
    const view = testingLibraryRender(
      <ModelPicker api={host.api} t={t} mediaMode="video" value="happywan" onChange={() => {}} />,
    )
    const unlisted = await waitFor(() => {
      const element = view.container.querySelector('[data-model-unlisted="true"]')
      if (element === null) throw new Error('未列出的当前值没有保留')
      return element as HTMLOptionElement
    })
    expect(unlisted.disabled).toBe(true)
    expect(unlisted.textContent).toContain(en.modelNotInProviderCatalog)
    const select = view.container.querySelector('[data-generate-model="video"]') as HTMLSelectElement
    expect(Array.from(select.options).map(option => option.value)).toEqual(['', 'happywan', 'seedance-2.0-mini'])
  })

  it('打开模型详情（不点刷新）也会同步挂着的下拉', async () => {
    const { host, view, catalog } = renderQuick()
    await waitFor(() => {
      const image = view.container.querySelector('[data-generate-model="image"]') as HTMLSelectElement
      expect(image?.options.length).toBe(2)
    })
    catalog.mockResolvedValue({
      cards: CARDS,
      consistencyIssues: [],
      live: {
        probe: { attemptedAt: '2026-12-24T00:00:00.000Z', ok: true, ids: ['img-new'] },
        targets: {},
        models: [{ id: 'img-new', name: 'img-new', kind: 'image' }],
      },
    })
    const t = (key: WorkbenchLocaleKey) => en[key]
    testingLibraryRender(<ModelCardsPanel api={host.api} t={t} />)
    await waitFor(() => {
      const image = view.container.querySelector('[data-generate-model="image"]') as HTMLSelectElement
      expect(Array.from(image.options).map(option => option.value)).toEqual(['', 'img-new'])
    })
  })
})
