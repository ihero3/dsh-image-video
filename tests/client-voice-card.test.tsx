// @vitest-environment jsdom
/**
 * 配音卡片（`P0-1` + `P0-3` 逐行串联）渲染契约。
 *
 * 钉五件事：
 * 1. 语音不可用时显示**原因**，且「全部合成」是**禁用**的（绝不假装可用）；
 * 2. 计划零花费：直接从分镜台词算出句数/字数/估算时长与逐句提醒，不调合成；
 * 3. **3 句台词失败 1 句时只标该行**，其余两句照样渲染可试听音频，且失败行可单行重试；
 * 4. 说话人能匹配到音色卡时用卡上的音色；匹配不到退回全局音色；
 * 5. 入轨把成功行按镜头铺进音频轨（起点对齐画面），重复入轨不堆副本。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { WorkbenchApi } from '../src/client/api.ts'
import { VoiceCard } from '../src/client/VoiceCard.tsx'
import { en, type WorkbenchLocaleKey } from '../src/client/locales.ts'
import type { ShotRecord } from '../src/workbench/episodes.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'
import type { VoiceCard as VoiceCardModel } from '../src/client/workbench-store.ts'

afterEach(() => { cleanup() })

const t = (key: WorkbenchLocaleKey): string => en[key]

const UNAVAILABLE = {
  available: false, provider: 'threevideo',
  reason: 'TTS 接口尚未接入：等待 Threevideo TTS API 联调通过',
  voices: [],
} as const

const READY = {
  available: true, provider: 'threevideo', voices: [{ id: 'v-female', name: '清亮女声' }],
} as const

function shot(id: string, order: number, dialogue: string, durationSec = 3): ShotRecord {
  return {
    id, order, durationSec, imagePrompt: `img-${id}`, videoPrompt: `vid-${id}`, refs: [], dialogue,
  }
}

const SHOTS: readonly ShotRecord[] = [
  shot('s1', 1, '林夏：快走', 4),
  shot('s2', 2, '旁白：这一夜很漫长', 4),
  shot('s3', 3, '别回头', 4),
  shot('s4', 4, '', 4),
]

/** 合成替身调用的记录（类型化，避免用例里写 any）。 */
interface SynthCall { readonly text: string; readonly voiceId?: string }

function makeApi(overrides: Partial<WorkbenchApi> = {}): WorkbenchApi {
  return {
    voiceStatus: vi.fn(async () => READY),
    voiceSynthesize: vi.fn(async (input: SynthCall) => ({
      audio: {
        audioPath: `/tmp/outputs/${input.text}.mp3`, bytes: 1024, durationMs: 1200,
        durationEstimated: false, contentType: 'audio/mpeg', format: 'mp3', model: 'tts-1',
        voiceId: input.voiceId ?? '(默认)',
      },
    })),
    ...overrides,
  } as unknown as WorkbenchApi
}

function synthCalls(api: WorkbenchApi): readonly SynthCall[] {
  return (api.voiceSynthesize as unknown as { mock: { calls: [SynthCall][] } }).mock.calls.map(call => call[0])
}

const card = (id: string, name: string, voiceId: string): VoiceCardModel => ({
  id, name, prompt: '', voiceId, speed: 1, pitch: 1, emotion: '',
})

describe('VoiceCard · 逐行配音（P0-3）', () => {
  it('未接入时显示原因，「全部合成」禁用', async () => {
    const api = makeApi({ voiceStatus: vi.fn(async () => UNAVAILABLE) as unknown as WorkbenchApi['voiceStatus'] })
    const { container } = render(<VoiceCard api={api} t={t} shots={SHOTS} />)
    await waitFor(() => { expect(container.querySelector('[data-voice-status="unavailable"]')).not.toBeNull() })
    expect((container.querySelector('[data-voice-reason]') as HTMLElement).textContent).toContain('TTS')
    expect((container.querySelector('[data-voice-generate]') as HTMLButtonElement).disabled).toBe(true)
  })

  it('按分镜台词生成计划：无台词镜头跳过、说话人前缀不进入台词、不调用合成', async () => {
    const api = makeApi()
    const { container } = render(<VoiceCard api={api} t={t} shots={SHOTS} />)
    await waitFor(() => { expect(container.querySelectorAll('[data-dub-line]').length).toBe(3) })
    const texts = [...container.querySelectorAll('.iv-dub-text')].map(node => node.textContent)
    expect(texts).toEqual(['快走', '这一夜很漫长', '别回头'])
    expect(container.querySelector('[data-dub-silent]')?.getAttribute('data-dub-silent')).toBe('1')
    expect(container.querySelector('[data-dub-speaker="林夏"]')).not.toBeNull()
    expect(api.voiceSynthesize).not.toHaveBeenCalled()
  })

  it('3 句失败 1 句：只标该行，其余照样出音频；失败行可单行重试', async () => {
    let failedOnce = false
    const api = makeApi({
      voiceSynthesize: vi.fn(async (input: SynthCall) => {
        if (input.text === '这一夜很漫长' && !failedOnce) {
          failedOnce = true
          throw new Error('gateway 502')
        }
        return {
          audio: {
            audioPath: `/tmp/outputs/${input.text}.mp3`, bytes: 1024, durationMs: 1200,
            durationEstimated: false, contentType: 'audio/mpeg', format: 'mp3', model: 'tts-1', voiceId: 'v',
          },
        }
      }) as unknown as WorkbenchApi['voiceSynthesize'],
    })
    const onNotice = vi.fn()
    const { container } = render(<VoiceCard api={api} t={t} shots={SHOTS} onNotice={onNotice} />)
    await waitFor(() => { expect(container.querySelector('[data-voice-status="ready"]')).not.toBeNull() })
    fireEvent.click(container.querySelector('[data-voice-generate]') as HTMLButtonElement)

    await waitFor(() => { expect(container.querySelector('[data-dub-line="dub-s1"]')?.getAttribute('data-dub-state')).toBe('done') })
    await waitFor(() => { expect(container.querySelector('[data-dub-line="dub-s2"]')?.getAttribute('data-dub-state')).toBe('failed') })
    // 失败不中断：第 3 句照样合成
    expect(container.querySelector('[data-dub-line="dub-s3"]')?.getAttribute('data-dub-state')).toBe('done')
    expect(container.querySelectorAll('[data-dub-line-audio]').length).toBe(2)
    expect(container.querySelector('[data-dub-line-error="dub-s2"]')?.textContent).toContain('gateway 502')
    expect(container.querySelector('[data-dub-failed="1"]')).not.toBeNull()
    // 部分失败：提示是错误语气，且明确说出已保留几句
    expect(onNotice).toHaveBeenCalledWith(expect.stringContaining('2/3'), 'error')

    // 单行重试：只重新请求这一句
    const before = synthCalls(api).length
    fireEvent.click(container.querySelector('[data-dub-line-retry="dub-s2"]') as HTMLButtonElement)
    await waitFor(() => { expect(container.querySelector('[data-dub-line="dub-s2"]')?.getAttribute('data-dub-state')).toBe('done') })
    expect(synthCalls(api).length).toBe(before + 1)
    expect(synthCalls(api).at(-1)?.text).toBe('这一夜很漫长')
    expect(container.querySelector('[data-dub-line-error="dub-s2"]')).toBeNull()
  })

  it('说话人匹配到音色卡时用卡上的音色，匹配不到用全局音色', async () => {
    const api = makeApi()
    const { container } = render(
      <VoiceCard api={api} t={t} shots={SHOTS} voiceCards={[card('c1', '林夏', 'v-linxia')]} />,
    )
    await waitFor(() => { expect(container.querySelector('[data-voice-status="ready"]')).not.toBeNull() })
    fireEvent.change(container.querySelector('[data-voice-select]') as HTMLSelectElement, { target: { value: 'v-female' } })
    fireEvent.click(container.querySelector('[data-voice-generate]') as HTMLButtonElement)
    await waitFor(() => { expect(container.querySelectorAll('[data-dub-line-audio]').length).toBe(3) })
    expect(synthCalls(api).map(call => call.voiceId)).toEqual(['v-linxia', 'v-female', 'v-female'])
  })

  it('重跑全部：已成功的行不再请求（不重复扣费）', async () => {
    const api = makeApi()
    const { container } = render(<VoiceCard api={api} t={t} shots={SHOTS.slice(0, 1)} />)
    await waitFor(() => { expect(container.querySelector('[data-voice-status="ready"]')).not.toBeNull() })
    fireEvent.click(container.querySelector('[data-voice-generate]') as HTMLButtonElement)
    await waitFor(() => { expect(container.querySelector('[data-dub-line="dub-s1"]')?.getAttribute('data-dub-state')).toBe('done') })
    expect(synthCalls(api).length).toBe(1)
    fireEvent.click(container.querySelector('[data-voice-generate]') as HTMLButtonElement)
    await waitFor(() => { expect(container.querySelector('[data-dub-done-count]')?.getAttribute('data-dub-done-count')).toBe('1') })
    expect(synthCalls(api).length).toBe(1)
  })
})

describe('VoiceCard · 入轨（P0-3）', () => {
  const timeline: TimelineRecord = {
    schemaVersion: 1, id: 'tml-1', projectId: 'p-1', name: 'cut', frameRate: 30,
    burnSubtitles: false,
    tracks: [{
      id: 'track-video', kind: 'video',
      clips: [
        { id: 'clip-shot-s1', shotId: 's1', startMs: 0, durationMs: 4000, assetPath: '/outputs/s1.mp4' },
        { id: 'clip-shot-s3', shotId: 's3', startMs: 4000, durationMs: 4000, assetPath: '/outputs/s3.mp4' },
      ],
    }],
  }

  it('把成功行按镜头铺进音频轨，起点对齐画面片段', async () => {
    const api = makeApi()
    const onTimelineTracks = vi.fn(async () => ({ added: 3, skipped: 0 }))
    const { container } = render(
      <VoiceCard api={api} t={t} shots={SHOTS} timeline={timeline} onTimelineTracks={onTimelineTracks} />,
    )
    await waitFor(() => { expect(container.querySelector('[data-voice-status="ready"]')).not.toBeNull() })
    // 一句都没合成时入轨不可用
    expect((container.querySelector('[data-dub-to-timeline]') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(container.querySelector('[data-voice-generate]') as HTMLButtonElement)
    await waitFor(() => { expect(container.querySelectorAll('[data-dub-line-audio]').length).toBe(3) })
    const send = container.querySelector('[data-dub-to-timeline]') as HTMLButtonElement
    await waitFor(() => { expect(send.disabled).toBe(false) })
    fireEvent.click(send)
    await waitFor(() => { expect(onTimelineTracks).toHaveBeenCalledTimes(1) })
    const tracks = (onTimelineTracks.mock.calls[0] as unknown as [TimelineRecord['tracks']])[0]
    const audio = tracks.find(track => track.kind === 'audio')!
    // s1/s3 有画面片段→对齐起点；s2 没有画面片段→插进 s1 与 s3 之间的空档并不重叠
    expect(audio.clips.map(clip => [clip.shotId, clip.startMs])).toEqual([['s1', 0], ['s3', 4000], ['s2', 5200]])
    expect(audio.clips.every(clip => clip.assetPath !== undefined)).toBe(true)
    await waitFor(() => { expect(container.querySelector('[data-dub-timeline-note]')?.textContent).toContain('3') })
  })

  it('没有时间轴时入轨禁用并说明原因', async () => {
    const api = makeApi()
    const { container } = render(<VoiceCard api={api} t={t} shots={SHOTS} />)
    await waitFor(() => { expect(container.querySelector('[data-voice-status="ready"]')).not.toBeNull() })
    const send = container.querySelector('[data-dub-to-timeline]') as HTMLButtonElement
    expect(send.disabled).toBe(true)
    expect(send.getAttribute('title')).toBe(en.dubNeedsTimeline)
  })
})
