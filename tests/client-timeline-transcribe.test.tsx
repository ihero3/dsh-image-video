// @vitest-environment jsdom
/**
 * `P1-6` 转写（客户端）：把时间轴上一段音视频交给转写服务，按时间码追加到字幕轨。
 *
 * 域层解析与降级规则由 `tests/asr-service.test.ts` 钉住；这里只验三件事：
 * 入口接对了、时间码按 `inMs / speed` 折算到时间轴（剪过头/变速的片段不能错位）、
 * 拿不到分段时如实报错而不是硬凑一条字幕。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi } from './client-fake-api.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

afterEach(cleanup)

const STAMP = '2026-12-05T00:00:00.000Z'

function project(): Record<string, unknown> {
  return { schemaVersion: 1, id: 'prj-1', name: '测试剧', createdAt: STAMP, updatedAt: STAMP }
}

/**
 * 音频片段故意「剪过头 + 变速」：`inMs=500`、`speed=1.5`、时间轴起点 4000。
 * 转写返回的 0~1000ms 是**源文件内**的位置，落到时间轴应是 4000+(0-500)/1.5 ≈ 3667。
 */
function timeline(): TimelineRecord {
  return {
    schemaVersion: 1, id: 'tml-1', projectId: 'prj-1', name: '成片', frameRate: 30,
    tracks: [
      {
        id: 'track-video', kind: 'video',
        clips: [{ id: 'v1', assetPath: '/tmp/outputs/clip.mp4', startMs: 0, durationMs: 6000 }],
      },
      {
        id: 'track-audio', kind: 'audio',
        clips: [{ id: 'a1', assetPath: '/tmp/outputs/voice.wav', startMs: 4000, durationMs: 3000, inMs: 500, speed: 1.5 }],
      },
      { id: 'track-subtitle', kind: 'subtitle', clips: [] },
    ],
    burnSubtitles: true, createdAt: STAMP, updatedAt: STAMP,
  }
}

async function openTimeline(host: ReturnType<typeof fakeApi>) {
  host.projects.push(project() as never)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
  await waitFor(() => { expect(view.container.querySelector('[data-timeline-transcribe="true"]')).toBeTruthy() })
  return view
}

describe('P1-6 转写字幕', () => {
  it('选音频片段转写：按 inMs/speed 折算时间码，字幕追加到字幕轨并落库', async () => {
    const host = fakeApi({ timelines: [timeline()] })
    const view = await openTimeline(host)

    const picker = view.container.querySelector('[data-timeline-transcribe-pick="true"]') as HTMLSelectElement
    // 候选只收带文件的音视频片段（空音频轨不出现）
    await waitFor(() => { expect([...picker.options].map(option => option.value)).toContain('a1') })
    expect([...picker.options].map(option => option.value)).toContain('v1')
    fireEvent.change(picker, { target: { value: 'a1' } })

    fireEvent.click(view.container.querySelector('[data-timeline-transcribe-run="true"]') as HTMLElement)
    await waitFor(() => { expect(host.transcribePayloads).toHaveLength(1) })
    // 交给宿主的是片段的资产路径（宿主负责抽音轨与边界校验）
    expect(host.transcribePayloads[0]?.path).toBe('/tmp/outputs/voice.wav')
    await waitFor(() => { expect(view.container.textContent).toContain(en.transcribeDone.replace('{n}', '2')) })

    await waitFor(() => {
      const subtitle = host.timelines[0]?.tracks.find(track => track.kind === 'subtitle')
      expect(subtitle?.clips).toHaveLength(2)
    })
    const clips = host.timelines[0]!.tracks.find(track => track.kind === 'subtitle')!.clips
    // 4000 + (0 - 500)/1.5 ≈ 3667；时长 1000/1.5 ≈ 667
    expect(clips[0]).toMatchObject({ text: '转写第一句', startMs: 3667, durationMs: 667 })
    expect(clips[1]).toMatchObject({ text: '转写第二句', startMs: 4333, durationMs: 1000 })
    // 新字幕直接进检查器
    expect(view.container.querySelector(`[data-timeline-clip-inspector="${clips[0]!.id}"]`)).toBeTruthy()
  })

  it('默认带文本整理开关，但不带断句（断句会估算时间码，必须显式开）', async () => {
    const host = fakeApi({ timelines: [timeline()] })
    const view = await openTimeline(host)
    fireEvent.change(view.container.querySelector('[data-timeline-transcribe-pick="true"]') as HTMLSelectElement, { target: { value: 'a1' } })
    fireEvent.click(view.container.querySelector('[data-timeline-transcribe-run="true"]') as HTMLElement)
    await waitFor(() => { expect(host.transcribePayloads).toHaveLength(1) })
    expect(host.transcribePayloads[0]?.textClean).toMatchObject({ punctuation: true, mixedSpacing: true })
    expect(host.transcribePayloads[0]?.textClean?.sentenceSplit).toBe(false)
  })

  it('勾选断句后把 sentenceSplit 传给宿主，不由界面自己估算时间码', async () => {
    const host = fakeApi({ timelines: [timeline()] })
    const view = await openTimeline(host)
    fireEvent.change(view.container.querySelector('[data-timeline-transcribe-pick="true"]') as HTMLSelectElement, { target: { value: 'a1' } })
    fireEvent.click(view.container.querySelector('[data-timeline-transcribe-split-toggle="true"]') as HTMLElement)
    fireEvent.click(view.container.querySelector('[data-timeline-transcribe-run="true"]') as HTMLElement)
    await waitFor(() => { expect(host.transcribePayloads).toHaveLength(1) })
    expect(host.transcribePayloads[0]?.textClean?.sentenceSplit).toBe(true)
  })

  it('服务端只回全文没有分段：如实报错，字幕轨一条都不加', async () => {
    const host = fakeApi({ timelines: [timeline()] })
    host.api.transcribeMedia = async input => ({
      text: '整段口播的文字',
      cues: [],
      srt: '',
      model: 'whisper-1',
      notes: ['服务端没有返回分段时间码：只能拿到全文，无法直接生成字幕轨'],
      path: input.path,
    })
    const view = await openTimeline(host)
    fireEvent.change(view.container.querySelector('[data-timeline-transcribe-pick="true"]') as HTMLSelectElement, { target: { value: 'a1' } })
    fireEvent.click(view.container.querySelector('[data-timeline-transcribe-run="true"]') as HTMLElement)

    await waitFor(() => { expect(view.container.textContent).toContain(en.transcribeNoTiming) })
    // 提示里带服务端给的原因，不是一句空话
    expect(view.container.textContent).toContain('没有返回分段时间码')
    expect(host.timelines[0]!.tracks.find(track => track.kind === 'subtitle')!.clips).toHaveLength(0)
  })

  it('端点报错时把服务端原文带出来，不静默失败', async () => {
    const host = fakeApi({ timelines: [timeline()] })
    host.api.transcribeMedia = async () => { throw new Error('服务端错误（HTTP 502）。Audio file request failed') }
    const view = await openTimeline(host)
    fireEvent.change(view.container.querySelector('[data-timeline-transcribe-pick="true"]') as HTMLSelectElement, { target: { value: 'a1' } })
    fireEvent.click(view.container.querySelector('[data-timeline-transcribe-run="true"]') as HTMLElement)

    await waitFor(() => {
      expect(view.container.textContent).toContain(`${en.transcribeFailed}：服务端错误（HTTP 502）`)
    })
    // 按钮回到可用态，用户能立刻重试（不必切页刷新）
    await waitFor(() => {
      expect((view.container.querySelector('[data-timeline-transcribe-run="true"]') as HTMLButtonElement).disabled).toBe(false)
    })
  })
})
