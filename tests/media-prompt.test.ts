/**
 * 快速创建改写口径：技能正文只当创作参考，输出格式必须压回纯文本。
 */
import { describe, expect, it } from 'vitest'
import { buildMediaRewritePrompt, formatGenerationSettings } from '../src/workbench/media-prompt.ts'

const SKILL = '输出严格 JSON：{"shots":[...]}；每个镜头写景别与运镜。'

describe('media rewrite prompt', () => {
  it('生图口径只谈静态画面，并压住技能里的 JSON 格式要求', () => {
    const built = buildMediaRewritePrompt({ prompt: '雨夜街头', skillPrompt: SKILL, mediaMode: 'image' })
    expect(built.system).toContain('生图模型')
    expect(built.system).toContain('不要写镜头如何移动')
    expect(built.system).toContain('绝不要照着输出')
    expect(built.system).toContain(SKILL)
    expect(built.input).toContain('雨夜街头')
  })

  it('视频口径谈动作与运镜，不堆静态构图清单', () => {
    const built = buildMediaRewritePrompt({ prompt: '海面日落', skillPrompt: SKILL, mediaMode: 'video' })
    expect(built.system).toContain('视频模型')
    expect(built.system).toContain('镜头如何移动')
    expect(built.system).toContain('不要堆静态构图清单')
  })

  it('把本次选定的参考图、尺寸、模型、风格与技能名一并交给文本模型', () => {
    const built = buildMediaRewritePrompt({
      prompt: '雨夜街头', skillPrompt: SKILL, mediaMode: 'image',
      skillName: 'prompt-optimize',
      parameters: { provider: 'threevideo', model: 'minimax-image-01', size: '1280*720', style: '摄影', referenceImages: 2 },
    })
    expect(built.system).toContain('prompt-optimize')
    expect(built.system).toContain('参考图：2 张')
    expect(built.system).toContain('1280*720')
    expect(built.system).toContain('摄影')
    expect(built.system).toContain('minimax-image-01')
    expect(built.system).toContain('threevideo')
    // 参数只作为约束，不能把模型/服务商名写进最终提示词
    expect(built.system).toContain('不要写进提示词')
    expect(built.input).toBe('原始创意：\n雨夜街头')
  })

  it('视频把素材角色、自然语言约束与高级参数交给模型，并生成 Generation Settings 段', () => {
    const built = buildMediaRewritePrompt({
      prompt: '把里面的人换成首帧里的人', skillPrompt: SKILL, mediaMode: 'video',
      skillName: 'video-prompt-assist',
      parameters: {
        firstFrame: true, lastFrame: true, referenceImages: 2,
        referenceVideoMode: 'continuation', referenceVideoTailAsFirstFrame: true,
        aspectRatio: '16:9', duration: 5, resolution: '720P', model: 'minimax-h3', provider: 'threevideo',
      },
    })
    expect(built.system).toContain('video-prompt-assist')
    expect(built.system).toContain('首帧素材')
    expect(built.system).toContain('尾帧素材')
    expect(built.system).toContain('参考图素材')
    expect(built.system).toContain('参考图1、参考图2')
    expect(built.system).toContain('从首帧到尾帧')
    expect(built.system).toContain('参考视频（续写模式）')
    expect(built.system).toContain('以参考视频尾帧的构图和动作为基础')
    expect(built.system).toContain('禁止使用 @图片1')
    expect(built.system).toContain('Generation Settings')
    expect(built.system).toContain('Aspect Ratio: 16:9')
    expect(built.system).toContain('Duration: 5s')
    expect(built.system).toContain('Resolution: 720P')
    expect(built.system).toContain('Model: minimax-h3')
    expect(formatGenerationSettings({ aspectRatio: '16:9', duration: 5, resolution: '720P', model: 'minimax-h3' })).toBe(
      'Generation Settings\n- Aspect Ratio: 16:9\n- Duration: 5s\n- Resolution: 720P\n- Model: minimax-h3',
    )
  })

  it('两种口径都禁止 Markdown、列表与解释', () => {
    for (const mediaMode of ['image', 'video'] as const) {
      const built = buildMediaRewritePrompt({ prompt: '测试', skillPrompt: SKILL, mediaMode })
      expect(built.system).toContain('不要 Markdown')
      expect(built.system).toContain('不要列表')
      expect(built.system).toContain('不要解释')
    }
  })
})
