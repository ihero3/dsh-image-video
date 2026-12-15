// @vitest-environment jsdom
/**
 * 人声增强（`P2`）的客户端通道：音频轨头的三档下拉真的写进时间轴文档。
 *
 * 域层与滤镜链已由 `tests/timeline-voice-enhance.test.ts` 钉住（含真机 ffmpeg），
 * 这里只验用户看得见的：只有音频轨有这一项、选择后落库、改回「关」时字段被删干净。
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
  return { schemaVersion: 1, id: 'prj-1', name: '人声增强', createdAt: STAMP, updatedAt: STAMP }
}

function timeline(): TimelineRecord {
  return {
    schemaVersion: 1, id: 'tml-1', projectId: 'prj-1', name: '成片', frameRate: 30,
    tracks: [
      {
        id: 'track-video', kind: 'video',
        clips: [{ id: 'v1', assetPath: '/tmp/outputs/clip.mp4', startMs: 0, durationMs: 4000 }],
      },
      {
        id: 'track-audio', kind: 'audio',
        clips: [{ id: 'a1', assetPath: '/tmp/outputs/voice.wav', startMs: 0, durationMs: 4000 }],
      },
    ],
    burnSubtitles: false, createdAt: STAMP, updatedAt: STAMP,
  }
}

function savedAudioTrack(host: ReturnType<typeof fakeApi>) {
  return host.timelines[0]!.tracks.find(track => track.kind === 'audio')!
}

describe('人声增强（客户端）', () => {
  it('音频轨有下拉，选「强」后落库，改回「关」把字段删干净', async () => {
    const host = fakeApi({ timelines: [timeline()] })
    host.projects.push(project() as never)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-lane="audio"]')).toBeTruthy() })

    // 视频轨没有这一项（人声增强只对音频轨有意义）
    expect(view.container.querySelector('[data-timeline-track="video"] [data-timeline-track-voice-enhance]')).toBeNull()
    const select = view.container.querySelector(
      '[data-timeline-track="audio"] [data-timeline-track-voice-enhance]',
    ) as HTMLSelectElement
    expect(select).toBeTruthy()
    expect(select.value).toBe('off')

    fireEvent.change(select, { target: { value: 'strong' } })
    await waitFor(() => { expect(savedAudioTrack(host).voiceEnhance).toBe('strong') })
    expect(view.container.querySelector('[data-timeline-track-voice-enhance="strong"]')).toBeTruthy()

    fireEvent.change(select, { target: { value: 'off' } })
    await waitFor(() => { expect(savedAudioTrack(host).voiceEnhance).toBeUndefined() })
    // 片段本身不该被顺手改动
    expect(savedAudioTrack(host).clips[0]).toMatchObject({ id: 'a1', startMs: 0, durationMs: 4000 })
  })
})
