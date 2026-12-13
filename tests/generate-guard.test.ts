/**
 * 生成按钮禁用原因（F9）：判定必须与按钮 `disabled` 等价，且生成中不解释。
 */
import { describe, expect, it } from 'vitest'
import { generateBlockReason, type GenerateGuardInput } from '../src/workbench/generate-guard.ts'

const base: GenerateGuardInput = {
  kind: 'image',
  hasEpisode: true,
  prompt: '一个雨夜街道',
  generating: undefined,
  rewriting: false,
}

const reason = (patch: Partial<GenerateGuardInput>): string | undefined =>
  generateBlockReason({ ...base, ...patch })

describe('generateBlockReason', () => {
  it('一切就绪时按钮可用，不给原因', () => {
    expect(reason({})).toBeUndefined()
  })

  it('提示词为空或全空白都算没写', () => {
    expect(reason({ prompt: '' })).toBe('no-prompt')
    expect(reason({ prompt: '   \n\t ' })).toBe('no-prompt')
  })

  it('没选剧集时先说要选剧集，而不是先说没提示词', () => {
    expect(reason({ hasEpisode: false, prompt: '' })).toBe('no-episode')
    expect(reason({ hasEpisode: false })).toBe('no-episode')
  })

  it('改写提示词中压过其它原因——它是暂时的，等它自己结束', () => {
    expect(reason({ rewriting: true, prompt: '', hasEpisode: false })).toBe('rewriting')
  })

  it('另一种生成在跑时说明互斥，而不是让人以为按钮坏了', () => {
    expect(reason({ generating: 'video' })).toBe('busy-other')
    expect(reason({ kind: 'video', generating: 'image' })).toBe('busy-other')
  })

  it('自己正在生成时不给原因（按钮此时是「取消生成」，不是禁用）', () => {
    expect(reason({ generating: 'image', prompt: '' })).toBeUndefined()
    expect(reason({ kind: 'video', generating: 'video', prompt: '' })).toBeUndefined()
  })

  it('两个按钮对同一份状态各自作答', () => {
    expect(reason({ kind: 'image', generating: 'video' })).toBe('busy-other')
    expect(reason({ kind: 'video', generating: 'video' })).toBeUndefined()
  })
})
