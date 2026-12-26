// @vitest-environment jsdom
/**
 * F2：`episodes/suggestCounts` 接进分集表 UI。
 *
 * 两层：
 * 1. `createWorkbenchApi` + 假 rpc 钉 endpoint/payload——内存替身证明不了映射；
 * 2. 真界面钉「建议集数按钮点得到、集数回填、段/镜建议进提示」。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { createWorkbenchApi } from '../src/client/api.ts'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import { withBackgroundJobs } from './background-rpc.ts'
import type { EpisodeRecord } from '../src/workbench/episodes.ts'

afterEach(cleanup)

const STAMP = '2026-11-09T00:00:00.000Z'

describe('episodes/suggestCounts 端点映射（假 rpc）', () => {
  it('打到 suggestCounts，载荷带剧本文本与模型，三段建议原样返回', async () => {
    const calls: Array<{ endpoint: string, payload: Record<string, unknown> }> = []
    const api = createWorkbenchApi({
      rpc: {
        call: withBackgroundJobs(async (_channel: string, endpoint: string, payload: Record<string, unknown>) => {
          calls.push({ endpoint, payload })
          return { ok: true, value: { episodes: 6, segments: 3, shots: 5 } }
        }),
      },
    } as never)
    const result = await api.suggestEpisodeCounts({ script: '第一场…', provider: 'p', model: 'm' })
    expect(calls).toEqual([{
      endpoint: 'episodes/suggestCounts',
      payload: { script: '第一场…', provider: 'p', model: 'm' },
    }])
    expect(result).toEqual({ episodes: 6, segments: 3, shots: 5 })
  })
})

function project(): Record<string, unknown> {
  return { schemaVersion: 1, id: 'prj-1', name: '测试剧', createdAt: STAMP, updatedAt: STAMP }
}

function episodeWithScript(script: string): EpisodeRecord {
  return {
    schemaVersion: 1, id: 'ep-1', projectId: 'prj-1', no: 1, title: '第1集',
    script: { text: script, updatedAt: STAMP },
    segments: [], storyboards: [], resourceRefs: [], assetRefs: [],
  }
}

describe('分集表「建议集数」按钮', () => {
  it('点按钮后按建议回填集数，段/镜建议进提示', async () => {
    const spy = vi.fn(async () => ({ episodes: 5, segments: 4, shots: 6 }))
    const host = fakeApi({ episodes: [episodeWithScript('第1集 雨夜\n林夏撑伞。')] })
    host.api.suggestEpisodeCounts = spy
    host.projects.push(project() as never)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
    await waitFor(() => { expect(view.container.querySelector('[data-episode-workspace="ep-1"]')).toBeTruthy() })

    const suggest = view.container.querySelector('[data-episode-outline-suggest="true"]') as HTMLButtonElement
    expect(suggest).toBeTruthy()
    fireEvent.click(suggest)

    await waitFor(() => { expect(spy).toHaveBeenCalled() })
    const payload = spy.mock.calls[0]![0] as Record<string, unknown>
    expect(payload.script).toContain('雨夜')
    expect(payload.provider).toBeTruthy()
    expect(payload.model).toBeTruthy()
    const count = view.container.querySelector('[data-episode-outline-count="true"]') as HTMLInputElement
    await waitFor(() => { expect(count.value).toBe('5') })
    await waitFor(() => {
      const notice = view.container.textContent ?? ''
      expect(notice).toContain(en.episodeOutlineSuggested
        .replace('{episodes}', '5').replace('{segments}', '4').replace('{shots}', '6'))
    })
  })

  it('没写剧本时按钮禁用，不触发估算', async () => {
    const spy = vi.fn(async () => ({ episodes: 5, segments: 4, shots: 6 }))
    const host = fakeApi({ episodes: [episodeWithScript('')] })
    host.api.suggestEpisodeCounts = spy
    host.projects.push(project() as never)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
    await waitFor(() => { expect(view.container.querySelector('[data-episode-workspace="ep-1"]')).toBeTruthy() })
    const suggest = view.container.querySelector('[data-episode-outline-suggest="true"]') as HTMLButtonElement
    expect(suggest.disabled).toBe(true)
    fireEvent.click(suggest)
    expect(spy).not.toHaveBeenCalled()
  })
})
