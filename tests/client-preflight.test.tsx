// @vitest-environment jsdom
/**
 * 导出前检查（`F-64`）的客户端通道：显式触发、结果留档、问题可跳。
 *
 * 质检算法与阈值由 `tests/export-qc.test.ts` 钉住；这里只验用户看得见的：
 * ① 点「导出前检查」带上 `qc: true`（质检是显式动作，不随拖动自动跑）；
 * ② 结构问题与质检问题分开列，摘要行来自宿主；
 * ③ 带时间轴的质检问题可点，播放头跳到那个位置；
 * ④ 没有质检问题 / 检查失败时都如实说，不静默。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { cleanup, clientProps, fakeApi } from './client-fake-api.ts'
import type { TimelinePreflightView } from '../src/client/api.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

afterEach(cleanup)

const STAMP = '2026-12-15T00:00:00.000Z'

function project(): Record<string, unknown> {
  return { schemaVersion: 1, id: 'prj-1', name: '导出前检查', createdAt: STAMP, updatedAt: STAMP }
}

function timeline(): TimelineRecord {
  return {
    schemaVersion: 1, id: 'tml-1', projectId: 'prj-1', name: '成片', frameRate: 30,
    tracks: [
      {
        id: 'track-video', kind: 'video',
        clips: [{ id: 'v1', assetPath: 'clip.mp4', startMs: 0, durationMs: 6000 }],
      },
      {
        id: 'track-audio', kind: 'audio',
        clips: [{ id: 'a1', assetPath: 'bgm.mp3', startMs: 0, durationMs: 6000 }],
      },
    ],
    burnSubtitles: false, createdAt: STAMP, updatedAt: STAMP,
  }
}

/** 宿主预检的替身返回：1 个结构问题 + 2 条质检问题（一条可定位）+ 1 条如实说明。 */
const PREFLIGHT: TimelinePreflightView = {
  ok: false,
  issues: [{ code: 'overlap', message: '视频轨片段 v1 与前一片段重叠' }],
  estimate: {
    durationMs: 6000, width: 1920, height: 1080, frameRate: 30,
    estimatedBytes: 1_234_567, humanBytes: '1.2 MB', aspect: '16:9',
  },
  usage: { total: 2, unused: 1, unusedBytes: 2048 },
  summaryLine: '暂不建议导出（1 个问题要先处理）；约 1.2 MB',
  qc: [
    {
      kind: 'black', message: 'clip.mp4：素材里 0:01.2–0:04.6（3.4 秒）是黑屏',
      assetPath: 'clip.mp4', trackId: 'track-video', clipId: 'v1', startMs: 2500,
    },
    { kind: 'loud', message: 'bgm.mp3：音频峰值 0.0 dB 已经削波', assetPath: 'bgm.mp3' },
  ],
  qcNotes: ['素材太多：只质检了前 8 个（共 12 个）'],
}

async function openTimeline(preflight?: TimelinePreflightView | Error) {
  const host = fakeApi({ timelines: [timeline()], ...preflight === undefined ? {} : { preflight } })
  host.projects.push(project() as never)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
  await waitFor(() => { expect(view.container.querySelector('[data-timeline-preflight="true"]')).toBeTruthy() })
  return { host, view }
}

describe('导出前检查（客户端）', () => {
  it('点检查带 qc:true，结构问题与质检问题分开列，摘要来自宿主', async () => {
    const { host, view } = await openTimeline(PREFLIGHT)
    fireEvent.click(view.container.querySelector('[data-timeline-preflight="true"]') as HTMLElement)

    await waitFor(() => { expect(host.preflightRequests).toEqual([{ timelineId: 'tml-1', qc: true }]) })
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-preflight-result]')).toBeTruthy() })
    expect(view.container.querySelector('[data-timeline-preflight-summary="true"]')?.textContent)
      .toContain('1 个问题要先处理')
    // 结构问题一条、质检问题两条：两类不在同一张清单里
    expect(view.container.querySelectorAll('[data-timeline-preflight-issues] li')).toHaveLength(1)
    expect(view.container.querySelectorAll('[data-timeline-preflight-qc="issues"] li')).toHaveLength(2)
    expect(view.container.querySelector('[data-timeline-preflight-note="true"]')?.textContent)
      .toContain('只质检了前 8 个')
  })

  it('带时间轴的质检问题可点，播放头跳到那个位置', async () => {
    const { view } = await openTimeline(PREFLIGHT)
    fireEvent.click(view.container.querySelector('[data-timeline-preflight="true"]') as HTMLElement)
    const jump = await waitFor(() => {
      const element = view.container.querySelector('[data-timeline-preflight-jump]')
      if (element === null) throw new Error('missing jump button')
      return element as HTMLElement
    })
    expect(jump.getAttribute('data-timeline-preflight-jump')).toBe('2500')
    fireEvent.click(jump)
    await waitFor(() => {
      expect((view.container.querySelector('[data-timeline-playhead="true"]') as HTMLInputElement).value).toBe('2500')
    })
  })

  it('没发现质检问题时明说，不留空白', async () => {
    const { view } = await openTimeline({ ...PREFLIGHT, ok: true, issues: [], qc: [] })
    fireEvent.click(view.container.querySelector('[data-timeline-preflight="true"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-preflight-qc="none"]')?.textContent)
        .toBe(en.preflightQcNone)
    })
  })

  it('检查失败如实提示，不假装没问题', async () => {
    const { view } = await openTimeline(new Error('ffmpeg 读不出来'))
    fireEvent.click(view.container.querySelector('[data-timeline-preflight="true"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('.iv-notice')?.textContent)
        .toContain('ffmpeg 读不出来')
    })
    expect(view.container.querySelector('[data-timeline-preflight-result]')).toBeNull()
  })
})
