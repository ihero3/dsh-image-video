// @vitest-environment jsdom
/**
 * 快速生成时长下拉：范围跟随当前生效视频模型（宿主 `videoDurationOptions` 下发）。
 *
 * 断言：
 * 1. 自动模式下默认模型 happywan 只给 2..45 秒（首项仍是「自动」）；
 * 2. 切换到别的模型时选项跟着换，已选时长超出新模型范围就清回「自动」。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import type { ModelCardView } from '../src/client/api.ts'
import { clientProps, cleanup, fakeApi, openCreateTab, render } from './client-fake-api.ts'

afterEach(cleanup)

function videoCard(id: string): ModelCardView {
  return {
    id, name: id, family: 'test', kinds: ['video'], strength: '', costTier: 'medium',
    aspectRatios: ['16:9'],
    features: {
      imageToVideo: false, firstLastFrame: { supported: false }, multiFrame: { supported: false },
      referenceVideo: { supported: false }, audio: { supported: false },
    },
    promptTips: [], verified: true,
  }
}

async function renderVideoWithModels() {
  const host = fakeApi({})
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '时长项目',
    createdAt: '2026-12-31T00:00:00.000Z', updatedAt: '2026-12-31T00:00:00.000Z',
  })
  host.api.modelsCatalog = async () => ({
    cards: [videoCard('happywan'), videoCard('seedance-2.0-mini')],
    consistencyIssues: [],
    defaults: { video: 'happywan' },
  })
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  await openCreateTab(view, 'video')
  await waitFor(() => {
    expect(view.container.querySelector('[data-generate-duration]')).toBeTruthy()
  })
  return { host, view }
}

describe('快速生成时长下拉跟随所选模型', () => {
  it('默认模型 happywan 的选项是 2..45 秒，首项是自动', async () => {
    const { view } = await renderVideoWithModels()
    await waitFor(() => {
      const select = view.container.querySelector('[data-generate-duration]') as HTMLSelectElement
      expect([...select.options].map(option => option.value)[1]).toBe('2')
    })
    const select = view.container.querySelector('[data-generate-duration]') as HTMLSelectElement
    const values = [...select.options].map(option => option.value)
    expect(values[0]).toBe('')
    expect(select.options[0]!.textContent).toContain(en.generateParamAuto)
    expect(values).toEqual(['', ...Array.from({ length: 44 }, (_, index) => String(2 + index))])
  })

  it('切换模型后选项换成新模型范围，越界的已选时长清回自动', async () => {
    const { view } = await renderVideoWithModels()
    const duration = view.container.querySelector('[data-generate-duration]') as HTMLSelectElement
    await waitFor(() => { expect(duration.options.length).toBe(45) })
    fireEvent.change(duration, { target: { value: '30' } })
    expect(duration.value).toBe('30')

    const model = view.container.querySelector('[data-generate-model="video"]') as HTMLSelectElement
    await waitFor(() => { expect(model.options.length).toBeGreaterThan(1) })
    fireEvent.change(model, { target: { value: 'seedance-2.0-mini' } })

    await waitFor(() => {
      expect([...duration.options].map(option => option.value))
        .toEqual(['', ...Array.from({ length: 12 }, (_, index) => String(4 + index))])
    })
    expect(duration.value).toBe('')
  })
})
