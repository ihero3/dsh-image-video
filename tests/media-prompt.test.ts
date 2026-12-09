/**
 * 快速创建改写口径：技能正文只当创作参考，输出格式必须压回纯文本。
 */
import { describe, expect, it } from 'vitest'
import { buildMediaRewritePrompt } from '../src/workbench/media-prompt.ts'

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

  it('两种口径都禁止 Markdown、列表与解释', () => {
    for (const mediaMode of ['image', 'video'] as const) {
      const built = buildMediaRewritePrompt({ prompt: '测试', skillPrompt: SKILL, mediaMode })
      expect(built.system).toContain('不要 Markdown')
      expect(built.system).toContain('不要列表')
      expect(built.system).toContain('不要解释')
    }
  })
})
