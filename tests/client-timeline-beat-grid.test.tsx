// @vitest-environment jsdom
/**
 * BGM 节拍网格（`P1`）的客户端通道：一键检测、网格可见、清除，以及手柄吸到拍点。
 *
 * 检测算法与拍点数学由 `tests/beat-grid.test.ts` 钉住；这里只验用户看得见的：
 * ① 点「检测节拍」后 `beatGrid` 写入文档、泳道出现拍点线、按钮显示 BPM；
 * ② 「清除节拍」只删网格（切点与片段原样）；
 * ③ 检测失败如实提示，不静默；
 * ④ 有了网格后，音频手柄微调会被吸到拍点上，再按一下能离开。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { cleanup, clientProps, fakeApi } from './client-fake-api.ts'
import type { BeatGrid } from '../src/workbench/beat-grid.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

afterEach(cleanup)

const STAMP = '2026-12-15T00:00:00.000Z'

function project(): Record<string, unknown> {
  return { schemaVersion: 1, id: 'prj-1', name: 'BPM 卡点', createdAt: STAMP, updatedAt: STAMP }
}

function timeline(beatGrid?: BeatGrid, cutPoints?: number[]): TimelineRecord {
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
        ...beatGrid === undefined ? {} : { beatGrid },
      },
    ],
    burnSubtitles: false, createdAt: STAMP, updatedAt: STAMP,
  }
}

async function openTimeline(record: TimelineRecord, beats?: { bpm: number; offsetMs: number; confidence: number } | Error) {
  const host = fakeApi({ timelines: [record], ...beats === undefined ? {} : { beats } })
  host.projects.push(project() as never)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
  await waitFor(() => { expect(view.container.querySelector('[data-timeline-lane="audio"]')).toBeTruthy() })
  return { host, view }
}

function savedAudioTrack(host: ReturnType<typeof fakeApi>) {
  return host.timelines[0]!.tracks.find(track => track.kind === 'audio')!
}

describe('BGM 节拍网格（客户端）', () => {
  it('检测节拍：写入 beatGrid、泳道出现拍点线、显示 BPM', async () => {
    const { host, view } = await openTimeline(timeline())
    expect(view.container.querySelector('[data-timeline-beat-line]')).toBeNull()

    fireEvent.click(view.container.querySelector('[data-timeline-beat-detect="true"]') as HTMLElement)
    await waitFor(() => { expect(savedAudioTrack(host).beatGrid).toEqual({ bpm: 120, offsetMs: 0 }) })

    // 6000ms 时间轴 @120BPM = 0/500/…/6000 共 13 条
    expect(view.container.querySelectorAll('[data-timeline-beat-line]')).toHaveLength(13)
    expect(view.container.querySelector('[data-timeline-beat-line="500"]')).toBeTruthy()
    expect(view.container.querySelector('[data-timeline-beat-bpm="120"]')).toBeTruthy()
    await waitFor(() => {
      expect(view.container.querySelector('.iv-notice')?.textContent).toContain('Found 120.0 BPM')
    })
  })

  it('清除节拍只删网格，手打切点与片段原样', async () => {
    const { host, view } = await openTimeline(timeline({ bpm: 120, offsetMs: 0 }, [2000]))
    expect(view.container.querySelectorAll('[data-timeline-beat-line]').length).toBeGreaterThan(0)
    expect(view.container.querySelectorAll('[data-timeline-cut-point]')).toHaveLength(1)

    fireEvent.click(view.container.querySelector('[data-timeline-beat-clear="true"]') as HTMLElement)
    await waitFor(() => { expect(savedAudioTrack(host).beatGrid).toBeUndefined() })
    expect(view.container.querySelectorAll('[data-timeline-beat-line]')).toHaveLength(0)
    expect(savedAudioTrack(host).cutPoints).toEqual([2000])
    expect(savedAudioTrack(host).clips).toHaveLength(1)
  })

  it('检测失败如实提示，不写入网格', async () => {
    const { host, view } = await openTimeline(timeline(), new Error('没听出稳定的节拍'))
    fireEvent.click(view.container.querySelector('[data-timeline-beat-detect="true"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('.iv-notice')?.textContent).toContain('Beat detection failed')
    })
    expect(savedAudioTrack(host).beatGrid).toBeUndefined()
    expect(view.container.querySelector('[data-timeline-beat-line]')).toBeNull()
  })

  it('音频手柄被吸到拍点，再按一下能离开', async () => {
    // 130BPM ≈ 461.5ms 一拍：拍点 0 / 462 / 923 / 1385 / 1846…
    const { view } = await openTimeline(timeline({ bpm: 130, offsetMs: 0 }))
    const leftHandle = view.container.querySelector(
      '[data-timeline-lane="audio"] [data-timeline-clip-handle="left"]',
    ) as HTMLElement
    expect(leftHandle).toBeTruthy()
    const startNow = (): number => Number(leftHandle.getAttribute('aria-valuenow'))

    // 1000 → 1100/1200/1300/1400；1400 距拍点 1385 只有 15ms，按一下即吸到 1385
    for (let index = 0; index < 4; index += 1) fireEvent.keyDown(leftHandle, { key: 'ArrowRight' })
    await waitFor(() => { expect(startNow()).toBe(1385) })

    // 吸附阈值小于键盘步长：再按一下应该自由走到 1485，而不是被吸回 1385
    fireEvent.keyDown(leftHandle, { key: 'ArrowRight' })
    await waitFor(() => { expect(startNow()).toBe(1485) })
  })
})
