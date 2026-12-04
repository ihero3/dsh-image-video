// @vitest-environment jsdom
/**
 * `P1-6` 粗剪（客户端）：删掉一句字幕覆盖的区间，三条轨一起合拢，可一步撤销。
 *
 * 域层规则已由 `tests/timeline-cut.test.ts` 钉住，这里只验「按钮接对了、存下去的是
 * 合拢后的结果、撤销能整轨回滚」——这三件事任何一件漏了，用户看到的就是
 * 「点了没反应」或者「删完音画错位」。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi } from './client-fake-api.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

afterEach(cleanup)

const STAMP = '2026-12-04T00:00:00.000Z'

function project(): Record<string, unknown> {
  return { schemaVersion: 1, id: 'prj-1', name: '测试剧', createdAt: STAMP, updatedAt: STAMP }
}

/** 6 秒画面 + 两句字幕（第二句紧接第一句）。 */
function timeline(): TimelineRecord {
  return {
    schemaVersion: 1, id: 'tml-1', projectId: 'prj-1', name: '成片', frameRate: 30,
    tracks: [
      {
        id: 'track-video', kind: 'video',
        clips: [{ id: 'v1', assetPath: '/tmp/outputs/clip.mp4', startMs: 0, durationMs: 6000 }],
      },
      { id: 'track-audio', kind: 'audio', clips: [] },
      {
        id: 'track-subtitle', kind: 'subtitle',
        clips: [
          { id: 's1', text: '这句是废词', startMs: 1000, durationMs: 900 },
          { id: 's2', text: '下一句', startMs: 1900, durationMs: 1100 },
        ],
      },
    ],
    burnSubtitles: true, createdAt: STAMP, updatedAt: STAMP,
  }
}

async function openTimeline(host: ReturnType<typeof fakeApi>) {
  host.projects.push(project() as never)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
  await waitFor(() => { expect(view.container.querySelector('[data-timeline-clip="s1"]')).toBeTruthy() })
  return view
}

describe('P1-6 按句删除并合拢', () => {
  it('删掉一句字幕：画面切成两段、后续内容左移，落库的是合拢后的时间轴', async () => {
    const host = fakeApi({
      timelines: [timeline()],
      assets: [{
        schemaVersion: 1, id: 'ast-v', projectId: 'prj-1', kind: 'video',
        path: '/tmp/outputs/clip.mp4', bytes: 1024, createdAt: STAMP,
      }],
    })
    const view = await openTimeline(host)
    // 视频片段没有这个按钮：只有字幕轨才给「删这句」
    fireEvent.click(view.container.querySelector('[data-timeline-clip="v1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-clip-inspector="v1"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-timeline-insp-cut-subtitle="v1"]')).toBeNull()

    fireEvent.click(view.container.querySelector('[data-timeline-clip="s1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-clip-inspector="s1"]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-timeline-insp-cut-subtitle="s1"]') as HTMLElement)

    await waitFor(() => { expect(view.container.querySelector('[data-timeline-clip="s1"]')).toBeNull() })
    await waitFor(() => { expect(host.timelines[0]!.tracks[2]!.clips).toHaveLength(1) })

    const saved = host.timelines[0]!
    const video = saved.tracks[0]!.clips
    // 6s 画面被切成 1s + 4.1s（切口 1000..1900），右半源内偏移 1900ms
    expect(video).toHaveLength(2)
    expect(video[0]).toMatchObject({ id: 'v1', startMs: 0, durationMs: 1000 })
    expect(video[1]).toMatchObject({ startMs: 1000, durationMs: 4100, inMs: 1900 })
    // 剩下那句字幕左移 900ms
    expect(saved.tracks[2]!.clips[0]).toMatchObject({ id: 's2', startMs: 1000, durationMs: 1100 })
  })

  it('撤销整轨回滚到删除前，画面恢复成一段', async () => {
    const host = fakeApi({ timelines: [timeline()] })
    const view = await openTimeline(host)
    fireEvent.click(view.container.querySelector('[data-timeline-clip="s1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-insp-cut-subtitle="s1"]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-timeline-insp-cut-subtitle="s1"]') as HTMLElement)

    const undoBar = await waitFor(() => {
      const element = view.container.querySelector('[data-timeline-range-undo="true"]')
      if (element === null) throw new Error('没有出现撤销提示')
      return element as HTMLElement
    })
    expect(undoBar.textContent).toContain(en.timelineRangeCut)
    // 提示里写清楚删了多少毫秒
    expect(view.container.textContent).toContain(en.timelineCutDone.replace('{ms}', '900'))

    fireEvent.click(view.container.querySelector('[data-timeline-range-undo-button="true"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-clip="s1"]')).toBeTruthy() })
    expect(view.container.querySelectorAll('[data-timeline-clip-kind="video"]')).toHaveLength(1)
    expect(view.container.querySelector('[data-timeline-range-undo="true"]')).toBeNull()
  })
})
