// @vitest-environment jsdom
/**
 * BGM 情绪切点（`P1`）的客户端通道：在播放头打点、刻度可见、清空，以及键盘拖手柄被吸附。
 *
 * 域层与纯函数的边界已由 `tests/timeline-cut-points.test.ts` 钉住，这里只验用户看得见的：
 * ① 点「打点」后切点真的写入时间轴文档，泳道上出现对应刻度，且重复点不叠加；
 * ② 「清空」把标注删干净（片段不动）；
 * ③ 音频片段有切点时，键盘微调手柄会被吸到切点上，且再按一下能离开（不会卡死）。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { cleanup, clientProps, fakeApi } from './client-fake-api.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

afterEach(cleanup)

const STAMP = '2026-12-15T00:00:00.000Z'

function project(): Record<string, unknown> {
  return { schemaVersion: 1, id: 'prj-1', name: 'BGM 打点', createdAt: STAMP, updatedAt: STAMP }
}

function timeline(cutPoints?: number[]): TimelineRecord {
  return {
    schemaVersion: 1, id: 'tml-1', projectId: 'prj-1', name: '成片', frameRate: 30,
    tracks: [
      {
        id: 'track-video', kind: 'video',
        clips: [{ id: 'v1', assetPath: '/tmp/outputs/clip.mp4', startMs: 0, durationMs: 6000 }],
      },
      {
        id: 'track-audio', kind: 'audio',
        clips: [{ id: 'a1', assetPath: '/tmp/outputs/bgm.mp3', startMs: 1000, durationMs: 3000 }],
        ...cutPoints === undefined ? {} : { cutPoints },
      },
    ],
    burnSubtitles: false, createdAt: STAMP, updatedAt: STAMP,
  }
}

async function openTimeline(record: TimelineRecord) {
  const host = fakeApi({ timelines: [record] })
  host.projects.push(project() as never)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
  await waitFor(() => { expect(view.container.querySelector('[data-timeline-lane="audio"]')).toBeTruthy() })
  return { host, view }
}

function savedAudioTrack(host: ReturnType<typeof fakeApi>) {
  return host.timelines[0]!.tracks.find(track => track.kind === 'audio')!
}

describe('BGM 情绪切点（客户端）', () => {
  it('在播放头打点：写入文档并出现刻度，重复点不叠加', async () => {
    const { host, view } = await openTimeline(timeline())

    const playhead = view.container.querySelector('[data-timeline-playhead="true"]') as HTMLInputElement
    fireEvent.change(playhead, { target: { value: '2000' } })
    expect(view.container.querySelector('[data-timeline-cut-point="2000"]')).toBeNull()

    fireEvent.click(view.container.querySelector('[data-timeline-cut-point-add="true"]') as HTMLElement)
    await waitFor(() => { expect(savedAudioTrack(host).cutPoints).toEqual([2000]) })
    expect(view.container.querySelector('[data-timeline-cut-point="2000"]')).toBeTruthy()
    expect(view.container.querySelector('[data-timeline-cut-point-count="1"]')).toBeTruthy()

    // 同一播放头再点一次：不叠加，如实说明已存在
    fireEvent.click(view.container.querySelector('[data-timeline-cut-point-add="true"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('.iv-notice')?.textContent).toContain('already sits at')
    })
    expect(savedAudioTrack(host).cutPoints).toEqual([2000])
    expect(view.container.querySelectorAll('[data-timeline-cut-point]')).toHaveLength(1)
  })

  it('清空只删标注，片段原样保留', async () => {
    const { host, view } = await openTimeline(timeline([2000, 3500]))
    expect(view.container.querySelectorAll('[data-timeline-cut-point]')).toHaveLength(2)

    fireEvent.click(view.container.querySelector('[data-timeline-cut-point-clear="true"]') as HTMLElement)
    await waitFor(() => { expect(savedAudioTrack(host).cutPoints).toBeUndefined() })
    expect(view.container.querySelectorAll('[data-timeline-cut-point]')).toHaveLength(0)
    expect(savedAudioTrack(host).clips).toHaveLength(1)
    expect(savedAudioTrack(host).clips[0]).toMatchObject({ id: 'a1', startMs: 1000, durationMs: 3000 })
    await waitFor(() => {
      expect(view.container.querySelector('.iv-notice')?.textContent).toContain('Cleared 2 cut points')
    })
  })

  it('音频片段手柄被吸到切点，再按一下能离开', async () => {
    const { view } = await openTimeline(timeline([1450]))
    const leftHandle = view.container.querySelector(
      '[data-timeline-lane="audio"] [data-timeline-clip-handle="left"]',
    ) as HTMLElement
    expect(leftHandle).toBeTruthy()
    const startNow = (): number => Number(leftHandle.getAttribute('aria-valuenow'))

    // 起点 1000 → 1100/1200/1300/1400；1400 距切点 1450 只有 50ms，按一下即吸到 1450
    for (let index = 0; index < 4; index += 1) fireEvent.keyDown(leftHandle, { key: 'ArrowRight' })
    await waitFor(() => { expect(startNow()).toBe(1450) })

    // 吸附阈值小于键盘步长：再按一下应该自由走到 1550，而不是被吸回 1450
    fireEvent.keyDown(leftHandle, { key: 'ArrowRight' })
    await waitFor(() => { expect(startNow()).toBe(1550) })
  })
})
