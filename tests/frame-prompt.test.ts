import { describe, expect, it } from 'vitest'
import {
  FRAME_PROMPT_SYSTEM, buildFramePromptUserMessage,
  fallbackFramePrompts, framePromptParts, mergeFramePrompts,
  parseFramePromptOutput, type FramePromptInput,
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

  it('模型把每秒写成同一句时判失败，交回规则回落', () => {
    const lazy = JSON.stringify({
      frames: [1, 2, 3].map(second => ({ second, frame_prompt: '同一句复制三次' })),
      final_prompt: 'x',
    })
    expect(parseFramePromptOutput(lazy, 3)).toBeNull()
    // 单秒镜头只有一帧，合法
    const single = JSON.stringify({ frames: [{ second: 1, frame_prompt: '唯一一秒' }], final_prompt: 'x' })
    expect(parseFramePromptOutput(single, 1)?.frames).toHaveLength(1)
  })

  it('无模型时按标点确定性拆分，并如实标记 rule 来源与 warning', () => {
    const result = fallbackFramePrompts(input, '没有可用文本模型')
    expect(result.source).toBe('rule')
    expect(result.warnings).toEqual(['没有可用文本模型'])
    expect(result.frames.map(frame => frame.framePrompt)).toEqual(['仰拍崖边', '冷光压下', '浪花悬停'])
    expect(result.finalPrompt).not.toContain('逐秒关键帧：')
    expect(result.finalPrompt).toContain('1s 仰拍崖边')
  })

  it('短文本（1 句 / 6 秒）只出 1 条真实画面、不填占位，如实告警说明句数不足', () => {
    const result = fallbackFramePrompts({
      ...input,
      durationSec: 6,
      dialogue: '黎叔：这孩子，又来了',
      sound: '轻踏水泥地面',
      imagePrompt: '清晨薄雾笼罩村口，男孩奔跑，镜头缓缓下降，柔和晨光',
      videoPrompt: '',
    }, '规则拆分')
    expect(result.frames).toHaveLength(1)
    expect(result.frames[0]!.framePrompt).toContain('清晨薄雾')
    expect(result.frames[0]!.framePrompt).not.toContain('景别：')
    expect(result.frames[0]!.framePrompt).not.toContain('起始｜')
    expect(result.frames.every(frame => frame.framePrompt !== '延续上一秒画面')).toBe(true)
    // 不足秒数如实告警：只出真实句数、不填占位，引导走 AI 按秒补齐
    expect(result.warnings.some(warning => warning.includes('不填占位'))).toBe(true)
    expect(result.warnings.some(warning => warning.includes('生成逐秒提示词'))).toBe(true)
  })

  it('framePromptParts 剔除元标签、纯外貌与纯标点，口径与规则拆帧一致', () => {
    const parts = framePromptParts({
      imagePrompt: '林夏推门而入。林夏锁定：国字脸，浓眉；三十岁上下。「」',
      videoPrompt: '',
    })
    expect(parts).toEqual(['林夏推门而入'])
  })

  it('长文本（10 句 / 6 秒）不丢内容，全部句子都出现在逐秒帧里', () => {
    const sentences = [
      '清晨薄雾笼罩村口', '男孩在路上奔跑', '远处灰色山脊', '土路两侧黄土墙',
      '墙上挂着红辣椒', '镜头从高处下降', '光线柔和', '写实电影感',
      '男孩停下脚步', '回头张望',
    ]
    const result = fallbackFramePrompts({
      ...input, durationSec: 6, imagePrompt: sentences.map(s => `${s}。`).join(''), videoPrompt: '',
    }, '规则拆分')
    expect(result.frames).toHaveLength(6)
    const texts = result.frames.map(frame => frame.framePrompt)
    expect(new Set(texts).size).toBe(6)
    // 十句话一个都不能丢
    for (const sentence of sentences) expect(texts.join(' ')).toContain(sentence)
  })

  it('规则拆分超长画面时把每帧截到 800 字并如实告警（不拖垮整镜保存）', () => {
    const long = '画面描述'.repeat(300) // 1200 字、无句末标点，整句落到第 1 秒，只出 1 条真实帧
    const result = fallbackFramePrompts({ ...input, durationSec: 2, imagePrompt: long, videoPrompt: '' }, '规则拆分')
    expect(result.frames).toHaveLength(1)
    for (const frame of result.frames) expect(frame.framePrompt.length).toBeLessThanOrEqual(800)
    expect(result.warnings.some(warning => warning.includes('已按上限截断'))).toBe(true)
  })

  it('模型返回的超长帧同样截断到 800 字并告警', () => {
    const text = JSON.stringify({
      frames: [{ second: 1, frame_prompt: '甲'.repeat(1200) }, { second: 2, frame_prompt: '乙'.repeat(1200) }],
      final_prompt: 'x',
    })
    const parsed = parseFramePromptOutput(text, 2)
    expect(parsed).not.toBeNull()
    for (const frame of parsed!.frames) expect(frame.framePrompt.length).toBeLessThanOrEqual(800)
    expect(parsed!.warnings.some(warning => warning.includes('已按上限截断'))).toBe(true)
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

describe('规划节拍作为 AI 补帧输入', () => {
  it('user message 带上 beats 与对白/音效/运镜，system 要求按节拍落秒且禁占位', () => {
    const message = buildFramePromptUserMessage({
      ...input,
      durationSec: 5,
      dialogue: '你来了', sound: '雨声', camera: '缓慢推近',
      beats: [
        { kind: 'action', text: '推门而入', sec: 2 },
        { kind: 'dialogue', text: '你来了', sec: 3 },
      ],
    })
    const parsed = JSON.parse(message) as {
      shot: { beats: Array<{ kind: string; text: string; sec: number }>; dialogue: string }
    }
    expect(parsed.shot.beats).toEqual([
      { kind: 'action', text: '推门而入', sec: 2 },
      { kind: 'dialogue', text: '你来了', sec: 3 },
    ])
    expect(parsed.shot.dialogue).toBe('你来了')
    expect(FRAME_PROMPT_SYSTEM).toContain('beats')
    expect(FRAME_PROMPT_SYSTEM).toContain('延续上一秒画面')
  })

  it('无 beats 时 user message 给空数组，不影响现有单镜契约', () => {
    const parsed = JSON.parse(buildFramePromptUserMessage(input)) as { shot: { beats: unknown[] } }
    expect(parsed.shot.beats).toEqual([])
  })
})
