// @vitest-environment jsdom
/**
 * 剧本生成页新增的「音色」与「轨迹」两个 tab。
 *
 * 音色参考 ComfyUI 零样本克隆节点：说话人卡 + 预设/复刻音色 + 语速/音调/情绪 + 参考音频，
 * 能存进资源库与本集引用；语音不可用时合成按钮禁用且显示原因，可用时按当前参数合成
 * （没有音色但有样本时先复刻再试听），绝不假装成功。
 * 轨迹参考 OmniCam / Camera H3：运镜预设一键生成关键帧、逐帧编辑、编译提示词、入库。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import type { SpeechAudioView, VoiceCloneView, VoiceStatus, VoiceSynthesizeInput } from '../src/client/api.ts'
import { en } from '../src/client/locales.ts'
import { switchPipelineEpisode } from '../src/client/workbench-store.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

const stamp = '2026-11-25T00:00:00.000Z'

/** 语音相关测试替身（可用性 / 合成 / 克隆）。 */
interface VoiceStub {
  voiceStatus?: VoiceStatus | (() => VoiceStatus | Promise<VoiceStatus>)
  voiceSynthesize?: (input: VoiceSynthesizeInput) => Promise<{ audio: SpeechAudioView }>
  voiceClone?: (input: { audioPath?: string; audioBase64?: string; filename?: string; voiceId?: string; name?: string; text?: string }) => Promise<{ clone: VoiceCloneView }>
}

async function renderScript(voice: VoiceStub = {}) {
  const host = fakeApi({
    ...voice,
    episodes: [{
      schemaVersion: 1, id: 'ep-1', projectId: 'prj-1', no: 0, title: '第0集',
      script: { text: '雨夜街头，林夏撑伞走来。镜头缓缓推进。', updatedAt: stamp },
      segments: [], storyboards: [], resourceRefs: [], assetRefs: [], createdAt: stamp, updatedAt: stamp,
    }],
  })
  host.projects.push({ schemaVersion: 1, id: 'prj-1', name: '剧', createdAt: stamp, updatedAt: stamp } as never)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
  await waitFor(() => { expect(view.container.querySelector('[data-script-tabs]')).toBeTruthy() })
  fireEvent.click(view.container.querySelector('[data-script-tab="split"]') as HTMLElement)
  fireEvent.change(view.container.querySelector('[data-script-text-model]') as HTMLSelectElement, { target: { value: 'fake::fake-text' } })
  return { host, view }
}

describe('音色 tab', () => {
  it('从剧本提取说话人生成音色卡；语音不可用时合成禁用并说明原因', async () => {
    const { view } = await renderScript()
    fireEvent.click(view.container.querySelector('[data-script-tab="voice"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-voice-panel]')).toBeTruthy() })

    // 共享剧本输入在这里同样可见；音色状态来自 voice/status（夹具为未接入）
    expect(view.container.querySelector('[data-voice-panel] [data-pipeline-script]')).toBeTruthy()
    expect(view.container.querySelector('[data-voice-status="unavailable"]')).toBeTruthy()
    expect((view.container.querySelector('[data-voice-reason]')?.textContent ?? '')).toContain('语音')

    fireEvent.click(view.container.querySelector('[data-voice-extract-run]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-voice-card-item]').length).toBeGreaterThan(0) })
    const cardId = view.container.querySelector('[data-voice-card-item]')!.getAttribute('data-voice-card-item')!

    // ComfyUI 风格参数：预设音色 / 语速 / 音调 / 情绪 / 参考音频
    expect(view.container.querySelector(`[data-voice-card-voice="${cardId}"]`)).toBeTruthy()
    expect(view.container.querySelector(`[data-voice-card-speed="${cardId}"]`)).toBeTruthy()
    expect(view.container.querySelector(`[data-voice-card-pitch="${cardId}"]`)).toBeTruthy()
    expect(view.container.querySelector(`[data-voice-card-emotion="${cardId}"]`)).toBeTruthy()
    expect(view.container.querySelector(`[data-voice-card-ref-audio="${cardId}"]`)).toBeTruthy()

    const synth = view.container.querySelector(`[data-voice-card-synthesize="${cardId}"]`) as HTMLButtonElement
    expect(synth.disabled).toBe(true)
    expect(synth.title).toContain('语音')
  })

  it('音色卡可编辑参数、存入资源库并加入本集引用；重复保存走更新', async () => {
    const { host, view } = await renderScript()
    fireEvent.click(view.container.querySelector('[data-script-tab="voice"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-voice-panel]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-voice-extract-run]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-voice-card-item]').length).toBeGreaterThan(0) })
    const cardId = view.container.querySelector('[data-voice-card-item]')!.getAttribute('data-voice-card-item')!

    fireEvent.change(view.container.querySelector(`[data-voice-card-name="${cardId}"]`) as HTMLInputElement, { target: { value: '林夏' } })
    fireEvent.change(view.container.querySelector(`[data-voice-card-voice="${cardId}"]`) as HTMLSelectElement, { target: { value: 'v-female' } })
    fireEvent.change(view.container.querySelector(`[data-voice-card-speed="${cardId}"]`) as HTMLInputElement, { target: { value: '1.2' } })
    fireEvent.click(view.container.querySelector(`[data-voice-card-emotions="${cardId}"] button`) as HTMLElement)
    fireEvent.click(view.container.querySelector(`[data-voice-card-save="${cardId}"]`) as HTMLButtonElement)
    await waitFor(() => { expect(host.resources.some(resource => resource.kind === 'voice' && resource.name === '林夏')).toBe(true) })
    const saved = host.resources.find(resource => resource.kind === 'voice' && resource.name === '林夏')!
    expect(saved.note).toContain('v-female')
    expect(saved.note).toContain('1.20')
    // 情绪标签随语言切换（`F14`）：英文界面下点第一个预设应填入 'calm'，不是硬编码的「平静」
    expect(saved.note).toContain(en.voiceEmotionCalm)
    expect(host.episodes[0]?.resourceRefs.some(ref => ref.resourceId === saved.id)).toBe(true)

    const creates = host.calls.filter(call => call === 'resources/create').length
    fireEvent.click(view.container.querySelector(`[data-voice-card-save="${cardId}"]`) as HTMLButtonElement)
    await waitFor(() => { expect(host.calls.filter(call => call === 'resources/update').length).toBeGreaterThan(0) })
    expect(host.calls.filter(call => call === 'resources/create').length).toBe(creates)
  })

  it('音色卡按剧集保存，切集后互不串台', async () => {
    const { host, view } = await renderScript()
    fireEvent.click(view.container.querySelector('[data-script-tab="voice"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-voice-panel]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-voice-extract-run]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-voice-card-item]').length).toBeGreaterThan(0) })
    act(() => { switchPipelineEpisode(host.api, 'ep-2') })
    await waitFor(() => { expect(view.container.querySelectorAll('[data-voice-card-item]').length).toBe(0) })
    act(() => { switchPipelineEpisode(host.api, 'ep-1') })
    await waitFor(() => { expect(view.container.querySelectorAll('[data-voice-card-item]').length).toBeGreaterThan(0) })
  })
  it('语音可用时「合成试听」把语速/音调/情绪指令一起传给宿主', async () => {
    const calls: VoiceSynthesizeInput[] = []
    const { view } = await renderScript({
      voiceStatus: {
        available: true, provider: 'threevideo', defaultVoice: 'v-female',
        voices: [{ id: 'v-male', name: '低沉男声' }, { id: 'v-female', name: '清亮女声' }],
      },
      voiceSynthesize: async input => {
        calls.push(input)
        return {
          audio: {
            audioPath: '/tmp/outputs/dub.wav', bytes: 2048, durationMs: 1300, durationEstimated: false,
            contentType: 'audio/wav', format: 'wav', model: 'qwen-audio-3.1-tts-flash', voiceId: 'v-female',
          },
        }
      },
    })
    fireEvent.click(view.container.querySelector('[data-script-tab="voice"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-voice-panel]')).toBeTruthy() })
    await waitFor(() => { expect(view.container.querySelector('[data-voice-status="ready"]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-voice-extract-run]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-voice-card-item]').length).toBeGreaterThan(0) })
    const cardId = view.container.querySelector('[data-voice-card-item]')!.getAttribute('data-voice-card-item')!

    fireEvent.change(view.container.querySelector(`[data-voice-card-speed="${cardId}"]`) as HTMLInputElement, { target: { value: '1.2' } })
    fireEvent.change(view.container.querySelector(`[data-voice-card-pitch="${cardId}"]`) as HTMLInputElement, { target: { value: '1.1' } })
    fireEvent.click(view.container.querySelector(`[data-voice-card-emotions="${cardId}"] button`) as HTMLElement)
    fireEvent.click(view.container.querySelector(`[data-voice-card-synthesize="${cardId}"]`) as HTMLButtonElement)

    await waitFor(() => { expect(calls).toHaveLength(1) })
    expect(calls[0]).toMatchObject({ voiceId: 'v-female', speed: 1.2, pitch: 1.1, instruction: en.voiceEmotionCalm })
  })

  it('没有音色但有参考音频时：先复刻、把音色 id 写回卡片，再用它试听', async () => {
    const cloned: Array<{ audioPath?: string; voiceId?: string }> = []
    const synthesized: VoiceSynthesizeInput[] = []
    const { view } = await renderScript({
      voiceStatus: {
        available: true, provider: 'threevideo', defaultVoice: '',
        voices: [{ id: 'v-male', name: '低沉男声' }],
      },
      voiceClone: async input => {
        cloned.push(input)
        return {
          clone: {
            voiceId: 'mmxvc_xyz', name: '林夏', model: 'speech-2.8-hd', fileId: 7,
            voice: { id: 'mmxvc_xyz', name: '林夏', kind: 'clone' },
          },
        }
      },
      voiceSynthesize: async input => {
        synthesized.push(input)
        return {
          audio: {
            audioPath: '/tmp/outputs/clone.wav', bytes: 1024, durationMs: 900, durationEstimated: false,
            contentType: 'audio/wav', format: 'wav', model: 'speech-2.8-hd', voiceId: input.voiceId ?? '',
          },
        }
      },
    })
    fireEvent.click(view.container.querySelector('[data-script-tab="voice"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-voice-panel]')).toBeTruthy() })
    await waitFor(() => { expect(view.container.querySelector('[data-voice-status="ready"]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-voice-extract-run]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-voice-card-item]').length).toBeGreaterThan(0) })
    const cardId = view.container.querySelector('[data-voice-card-item]')!.getAttribute('data-voice-card-item')!
    fireEvent.change(view.container.querySelector(`[data-voice-card-ref-audio="${cardId}"]`) as HTMLInputElement, { target: { value: 'outputs/sample.wav' } })

    const synth = view.container.querySelector(`[data-voice-card-synthesize="${cardId}"]`) as HTMLButtonElement
    fireEvent.click(synth)
    await waitFor(() => { expect(synthesized).toHaveLength(1) })
    expect(cloned[0]).toMatchObject({ audioPath: 'outputs/sample.wav' })
    expect(synthesized[0]!.voiceId).toBe('mmxvc_xyz')

    // 音色写回卡片：第二次试听不再重复复刻
    fireEvent.click(synth)
    await waitFor(() => { expect(synthesized).toHaveLength(2) })
    expect(cloned).toHaveLength(1)
    expect(synthesized[1]!.voiceId).toBe('mmxvc_xyz')
  })
  it('参考音频可从本机选文件复刻，合成完当场试听（F12）', async () => {
    const cloned: Array<{ audioPath?: string; audioBase64?: string; filename?: string }> = []
    const { view } = await renderScript({
      voiceStatus: {
        available: true, provider: 'threevideo', defaultVoice: '',
        voices: [{ id: 'v-male', name: '低沉男声' }],
      },
      voiceClone: async input => {
        cloned.push(input)
        return {
          clone: {
            voiceId: 'mmxvc_pick', name: '林夏', model: 'speech-2.8-hd', fileId: 8,
            voice: { id: 'mmxvc_pick', name: '林夏', kind: 'clone' },
          },
        }
      },
      voiceSynthesize: async input => ({
        audio: {
          audioPath: '/tmp/outputs/clone-pick.wav', bytes: 2048, durationMs: 1200, durationEstimated: false,
          contentType: 'audio/wav', format: 'wav', model: 'speech-2.8-hd', voiceId: input.voiceId ?? '',
        },
      }),
    })
    fireEvent.click(view.container.querySelector('[data-script-tab="voice"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-voice-panel]')).toBeTruthy() })
    await waitFor(() => { expect(view.container.querySelector('[data-voice-status="ready"]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-voice-extract-run]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-voice-card-item]').length).toBeGreaterThan(0) })
    const cardId = view.container.querySelector('[data-voice-card-item]')!.getAttribute('data-voice-card-item')!

    // 卡片自带参考音频选择器：选完显示已选文件名，路径框仍是空的
    const fileInput = view.container.querySelector(`[data-voice-card-ref-file="${cardId}"]`) as HTMLInputElement
    expect(fileInput).toBeTruthy()
    const sample = new File(['RIFF-fake-wav'], 'linsha.wav', { type: 'audio/wav' })
    fireEvent.change(fileInput, { target: { files: [sample] } })
    await waitFor(() => { expect(view.container.querySelector(`[data-voice-card-ref-picked="${cardId}"]`)).toBeTruthy() })
    expect((view.container.querySelector(`[data-voice-card-ref-audio="${cardId}"]`) as HTMLInputElement).value).toBe('')

    fireEvent.click(view.container.querySelector(`[data-voice-card-synthesize="${cardId}"]`) as HTMLButtonElement)
    // 复刻用的是刚选的文件（base64 上传），不需要先有 outputs 路径
    await waitFor(() => { expect(cloned).toHaveLength(1) })
    expect(cloned[0]!.audioPath).toBeUndefined()
    expect(cloned[0]!.filename).toBe('linsha.wav')
    expect(cloned[0]!.audioBase64).toBeTruthy()

    // 合成完卡片里直接出播放器（以前只有一条带路径的提示）
    await waitFor(() => { expect(view.container.querySelector(`[data-voice-card-audio="${cardId}"]`)).toBeTruthy() })
    const audio = view.container.querySelector(`[data-voice-card-audio="${cardId}"]`) as HTMLAudioElement
    expect(audio.getAttribute('src')).toBe('/outputs/clone-pick.wav')
  })

  it('合成产物可一键存进素材库，登记为 audio 类型（F12）', async () => {
    const { host, view } = await renderScript({
      voiceStatus: {
        available: true, provider: 'threevideo', defaultVoice: '',
        voices: [{ id: 'v-female', name: '女声' }],
      },
      voiceSynthesize: async input => ({
        audio: {
          audioPath: '/tmp/outputs/dub-f12.wav', bytes: 4096, durationMs: 1500, durationEstimated: false,
          contentType: 'audio/wav', format: 'wav', model: 'speech-2.8-hd', voiceId: input.voiceId ?? '',
        },
      }),
    })
    fireEvent.click(view.container.querySelector('[data-script-tab="voice"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-voice-panel]')).toBeTruthy() })
    await waitFor(() => { expect(view.container.querySelector('[data-voice-status="ready"]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-voice-extract-run]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-voice-card-item]').length).toBeGreaterThan(0) })
    const cardId = view.container.querySelector('[data-voice-card-item]')!.getAttribute('data-voice-card-item')!

    fireEvent.click(view.container.querySelector(`[data-voice-card-synthesize="${cardId}"]`) as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelector(`[data-voice-card-register="${cardId}"]`)).toBeTruthy() })

    fireEvent.click(view.container.querySelector(`[data-voice-card-register="${cardId}"]`) as HTMLButtonElement)
    // 素材库现在认第三种类型：音频登记进去不能再被当成视频
    await waitFor(() => { expect(host.assets).toHaveLength(1) })
    expect(host.assets[0]).toMatchObject({ projectId: 'prj-1', kind: 'audio', path: '/tmp/outputs/dub-f12.wav' })
    // 存过之后按钮转「已存入」并禁用，不会重复点
    await waitFor(() => {
      const button = view.container.querySelector(`[data-voice-card-register="${cardId}"]`) as HTMLButtonElement
      expect(button.disabled).toBe(true)
      expect(button.textContent).toContain(en.voiceCardRegistered)
    })
  })
})

describe('轨迹 tab', () => {
  it('运镜预设生成关键帧，逐帧可改，并编译成可读提示词', async () => {
    const { view } = await renderScript()
    fireEvent.click(view.container.querySelector('[data-script-tab="motion"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-motion-panel]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-motion-card-add]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-motion-card-item]').length).toBe(1) })
    const cardId = view.container.querySelector('[data-motion-card-item]')!.getAttribute('data-motion-card-item')!

    // 预设：推进 → 关键帧缩放从 1 到 1.35
    fireEvent.click(view.container.querySelector(`[data-motion-presets="${cardId}"] [data-motion-preset="push"]`) as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector(`[data-motion-card-preset="${cardId}"]`)?.textContent).toBe(en.motionPresetPush) })
    expect(view.container.querySelectorAll(`[data-motion-frames="${cardId}"] [data-motion-frame]`).length).toBe(2)
    const compiled = (): string => (view.container.querySelector(`[data-motion-compiled="${cardId}"]`) as HTMLTextAreaElement).value
    expect(compiled()).toContain('缩放')

    // 逐帧编辑坐标 → 标记自定义；加一帧 / 删一帧
    fireEvent.change(view.container.querySelector(`[data-motion-frames="${cardId}"] [data-motion-frame-x="0"]`) as HTMLInputElement, { target: { value: '0.3' } })
    await waitFor(() => { expect(view.container.querySelector(`[data-motion-card-preset="${cardId}"]`)?.textContent).toBe(en.motionPresetCustom) })
    expect(compiled()).toContain('画面中左')
    fireEvent.click(view.container.querySelector(`[data-motion-frame-add="${cardId}"]`) as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelectorAll(`[data-motion-frames="${cardId}"] [data-motion-frame]`).length).toBe(3) })
    fireEvent.click(view.container.querySelector(`[data-motion-frames="${cardId}"] [data-motion-frame-remove="2"]`) as HTMLElement)
    await waitFor(() => { expect(view.container.querySelectorAll(`[data-motion-frames="${cardId}"] [data-motion-frame]`).length).toBe(2) })
  })

  it('轨迹卡存为 motion-track 资源（带关键帧）并加入本集引用', async () => {
    const { host, view } = await renderScript()
    fireEvent.click(view.container.querySelector('[data-script-tab="motion"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-motion-panel]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-motion-card-add]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-motion-card-item]').length).toBe(1) })
    const cardId = view.container.querySelector('[data-motion-card-item]')!.getAttribute('data-motion-card-item')!
    fireEvent.change(view.container.querySelector(`[data-motion-card-name="${cardId}"]`) as HTMLInputElement, { target: { value: '推进镜头' } })
    fireEvent.click(view.container.querySelector(`[data-motion-presets="${cardId}"] [data-motion-preset="push"]`) as HTMLElement)
    fireEvent.click(view.container.querySelector(`[data-motion-card-save="${cardId}"]`) as HTMLButtonElement)
    await waitFor(() => { expect(host.resources.some(resource => resource.kind === 'motion-track' && resource.name === '推进镜头')).toBe(true) })
    const saved = host.resources.find(resource => resource.kind === 'motion-track' && resource.name === '推进镜头')!
    expect(saved.keyframes).toHaveLength(2)
    expect(saved.keyframes?.[1]?.scale).toBe(1.35)
    expect(host.episodes[0]?.resourceRefs.some(ref => ref.resourceId === saved.id)).toBe(true)
  })

  it('从剧本提取运镜候选也能生成轨迹卡', async () => {
    const { view } = await renderScript()
    fireEvent.click(view.container.querySelector('[data-script-tab="motion"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-motion-panel]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-motion-extract-run]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-motion-card-item]').length).toBeGreaterThan(0) })
    expect(view.container.querySelector('[data-motion-card-item]')?.textContent).toContain('推进镜头')
  })
})
