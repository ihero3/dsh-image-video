import { describe, expect, it } from 'vitest'
import {
  FRAME_PROMPT_SYSTEM, buildFramePromptUserMessage, fallbackFramePrompts, mergeFramePrompts, parseFramePromptOutput,
  type FramePromptInput,
} from '../src/workbench/frame-prompt.ts'

const input: FramePromptInput = {
  durationSec: 3,
  imagePrompt: '仰拍崖边。冷光压下。浪花悬停。',
  videoPrompt: '镜头缓推',
  shotSize: '中景',
  lighting: '冷蓝晨光',
  camera: '缓慢推近',
  assets: { roles: ['林夏'], scenes: ['崖边'], props: ['护目镜'], trajectories: ['平移推近'] },
}

describe('逐秒关键帧提示词模板', () => {
  it('user message 带秒数、结构化字段和资产名，system 明确只输出 JSON', () => {
    const message = buildFramePromptUserMessage(input)
    expect(message).toContain('"seconds":3')
    expect(message).toContain('冷蓝晨光')
    expect(message).toContain('林夏')
    expect(message).toContain('平移推近')
    expect(FRAME_PROMPT_SYSTEM).toContain('只输出 JSON')
    expect(FRAME_PROMPT_SYSTEM).toContain('negative_prompt')
  })

  it('解析合法 JSON，拒绝错秒数、跳号与非字符串', () => {
    const text = JSON.stringify({
      frames: [1, 2, 3].map(second => ({ second, frame_prompt: `第 ${second} 秒画面` })),
      final_prompt: '视频节点核心 prompt',
      negative_prompt: '',
    })
    expect(parseFramePromptOutput(text, 3)?.frames).toEqual([
      { second: 1, framePrompt: '第 1 秒画面' },
      { second: 2, framePrompt: '第 2 秒画面' },
      { second: 3, framePrompt: '第 3 秒画面' },
    ])
    expect(parseFramePromptOutput(text, 4)).toBeNull()
    expect(parseFramePromptOutput('{oops', 3)).toBeNull()
    expect(parseFramePromptOutput(JSON.stringify({
      frames: [{ second: 1, frame_prompt: 'a' }, { second: 3, frame_prompt: 'c' }, { second: 3, frame_prompt: 'd' }],
      final_prompt: 'x',
    }), 3)).toBeNull()
  })

  it('无模型时按标点确定性拆分，并如实标记 rule 来源与 warning', () => {
    const result = fallbackFramePrompts(input, '没有可用文本模型')
    expect(result.source).toBe('rule')
    expect(result.warnings).toEqual(['没有可用文本模型'])
    expect(result.frames.map(frame => frame.framePrompt)).toEqual(['仰拍崖边', '冷光压下', '浪花悬停'])
    expect(result.finalPrompt).not.toContain('逐秒关键帧：')
    expect(result.finalPrompt).toContain('1s 仰拍崖边')
  })

  it('手动合并只保留手改秒数，不生成图片 URL', () => {
    const generated = [1, 2, 3].map(second => ({ second, framePrompt: `自动 ${second}` }))
    const merged = mergeFramePrompts([
      { second: 1, framePrompt: '我改的', manualEdited: true },
      { second: 2, framePrompt: '旧自动' },
    ], generated)
    expect(merged.map(frame => frame.framePrompt)).toEqual(['我改的', '自动 2', '自动 3'])
    expect(merged.every(frame => frame.imageUrl === undefined)).toBe(true)
  })
})
