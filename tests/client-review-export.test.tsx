// @vitest-environment jsdom
/**
 * 审片包按钮（`P2-3` L1 客户端侧）。
 *
 * 关键断言（都是"接错了用户会踩到"的）：
 * - 点「审片包」必须走 `review/export`，**不是** `timelines/render`——
 *   走错就等于导出一支 1080p 成片，还得用户手动找代理版；
 * - 该请求不带任何导出规格/发布参数（代理档位由宿主按时间轴算，客户端别插手）；
 * - 审片包完成后**不出现**「登记为素材」——proxy 是长边 640 的代理画质，
 *   混进素材库会污染后续生成与剪辑的候选；
 * - 没有字幕片段时如实说「包里不含 srt」，不假装有。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { createWorkbenchApi } from '../src/client/api.ts'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

afterEach(cleanup)

/** 一条时间轴：2 个画面片段（各自算一个锚点）+ 可选字幕片段。 */
function timelineRow(options: { readonly subtitle?: boolean } = {}): TimelineRecord {
  const stamp = '2026-10-16T00:00:00.000Z'
  return {
    schemaVersion: 1, id: 'tml-a', projectId: 'prj-1', name: '第1集', frameRate: 30,
    tracks: [
      {
        id: 'tml-a-video', kind: 'video',
        clips: [
          { id: 'tml-a-c1', startMs: 0, durationMs: 2000, assetPath: '/tmp/outputs/a.mp4' },
          { id: 'tml-a-c2', startMs: 2000, durationMs: 2000, assetPath: '/tmp/outputs/b.mp4' },
        ],
      },
      { id: 'tml-a-audio', kind: 'audio', clips: [] },
      {
        id: 'tml-a-subtitle', kind: 'subtitle',
        clips: options.subtitle === false
          ? []
          : [{ id: 'tml-a-s1', startMs: 0, durationMs: 1000, text: '第一句' }],
      },
    ],
    burnSubtitles: true, createdAt: stamp, updatedAt: stamp,
  }
}

async function renderWith(row: TimelineRecord, hostOptions: Parameters<typeof fakeApi>[0] = {}) {
  const host = fakeApi({
    timelines: [row],
    assets: [{
      schemaVersion: 1, id: 'ast-v', projectId: 'prj-1', kind: 'video',
      path: '/tmp/outputs/a.mp4', bytes: 1024, createdAt: '2026-10-16T00:00:00.000Z',
    }],
    ...hostOptions,
  })
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '霓虹雨夜',
    createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
  })
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
  await waitFor(() => { expect(view.container.querySelector('[data-timeline-lane="video"]')).toBeTruthy() })
  return { host, view }
}

const reviewButton = (view: ReturnType<typeof render>): HTMLButtonElement =>
  view.container.querySelector('[data-timeline-review-export]') as HTMLButtonElement

describe('review copy export (P2-3 L1)', () => {
  it('calls review/export (not the normal export) and queues a proxy render', async () => {
    const { host, view } = await renderWith(timelineRow())
    fireEvent.click(reviewButton(view))
    await waitFor(() => { expect(host.calls).toContain('review/export') })

    // 走的是审片端点：普通导出一次都不该被碰
    expect(host.calls).not.toContain('timelines/render')
    expect(host.reviewRequests).toEqual(['tml-a'])
    // 客户端不传规格/发布参数：代理档位由宿主导出（长边 640 / 800k / 帧率沿用）
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-review-package="running"]')).toBeTruthy()
    })
    // 还在渲染：不该出现「登记为素材」
    expect(view.container.querySelector('[data-timeline-register]')).toBeNull()
  })

  it('reports what the package contains once it is done, and never offers register-as-asset', async () => {
    const { view } = await renderWith(timelineRow(), { reviewImmediate: true })
    fireEvent.click(reviewButton(view))

    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-review-package="succeeded"]')).toBeTruthy()
    })
    const chip = view.container.querySelector('[data-timeline-review-package="succeeded"]')
    // 2 个画面片段 = 2 个锚点；还没有评论
    expect(chip?.textContent).toBe(en.reviewPackageReady.replace('{targets}', '2').replace('{notes}', '0'))
    // 代理版不进素材库：没有「登记为素材」按钮
    expect(view.container.querySelector('[data-timeline-register]')).toBeNull()
  })

  it('says out loud that no .srt is included when the timeline has no subtitle clips', async () => {
    const { view } = await renderWith(timelineRow({ subtitle: false }), { reviewImmediate: true })
    fireEvent.click(reviewButton(view))
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-review-package="succeeded"]')?.textContent)
        .toContain(en.reviewPackageNoSubtitle)
    })
  })

  it('stays quiet about subtitles when the timeline has them', async () => {
    const { view } = await renderWith(timelineRow(), { reviewImmediate: true })
    fireEvent.click(reviewButton(view))
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-review-package="succeeded"]')).toBeTruthy()
    })
    // 对照：别把「不含 srt」写成永远显示的横幅
    expect(view.container.querySelector('[data-timeline-review-package="succeeded"]')?.textContent)
      .not.toContain(en.reviewPackageNoSubtitle)
  })

  it('binds reviewExport to review/export at the transport level (the stub cannot prove this)', async () => {
    // 界面用例只能证明「调了 api.reviewExport」；这里再钉一次它**真的打到 review/export**，
    // 而不是偷懒复用 `timelines/render`（复用会导出一支 1080p 成片，替身测试抓不到）。
    const endpoints: Array<{ endpoint: string; payload: unknown }> = []
    const api = createWorkbenchApi({
      rpc: {
        call: async (_channel: string, endpoint: string, payload: unknown) => {
          endpoints.push({ endpoint, payload })
          return { ok: true, value: { render: { id: 'r-1' }, review: { formatVersion: 1 } } }
        },
      },
    } as never)
    await api.reviewExport('tml-1')
    expect(endpoints).toEqual([{ endpoint: 'review/export', payload: { timelineId: 'tml-1' } }])
  })

  it('stays disabled while the timeline has no picture to review', async () => {
    const empty: TimelineRecord = {
      ...timelineRow(), tracks: timelineRow().tracks.map(track => ({ ...track, clips: [] })),
    }
    const { view } = await renderWith(empty)
    // 没有画面就没有可审的东西：宿主也会拒（不渲 0 秒黑屏），界面先不给点
    expect(reviewButton(view).disabled).toBe(true)
  })
})
