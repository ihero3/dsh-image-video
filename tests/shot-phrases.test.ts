// @vitest-environment node
/**
 * 分镜短语预设（P2，体检报告 13.1 / 13.2）：站位与镜头语言都只插入文本。
 *
 * 钉住口径：预设数量与 id 稳定；同一句不重复插；没有站位时送模型的文本不变。
 */
import { describe, expect, it } from 'vitest'
import {
  appendPhrase, BLOCKING_LABEL, BLOCKING_PRESETS, blockingLine, LENS_LANGUAGE_PRESETS,
} from '../src/workbench/shot-phrases.ts'

describe('分镜短语预设', () => {
  it('站位预设是 4–6 条稳定 id + 中文短语', () => {
    expect(BLOCKING_PRESETS.length).toBeGreaterThanOrEqual(4)
    expect(BLOCKING_PRESETS.length).toBeLessThanOrEqual(6)
    expect(new Set(BLOCKING_PRESETS.map(preset => preset.id)).size).toBe(BLOCKING_PRESETS.length)
    for (const preset of BLOCKING_PRESETS) expect(preset.text.trim()).not.toBe('')
    expect(BLOCKING_PRESETS.map(preset => preset.id)).toContain('confrontation')
    expect(BLOCKING_PRESETS.map(preset => preset.id)).toContain('shot-reverse')
  })

  it('镜头语言预设覆盖焦段 / 光圈 / 质感，id 不重复', () => {
    expect(LENS_LANGUAGE_PRESETS.length).toBeGreaterThanOrEqual(4)
    expect(new Set(LENS_LANGUAGE_PRESETS.map(preset => preset.id)).size).toBe(LENS_LANGUAGE_PRESETS.length)
    const texts = LENS_LANGUAGE_PRESETS.map(preset => preset.text).join(' ')
    expect(texts).toContain('mm')
    expect(texts).toContain('f/1.8')
    expect(texts).toContain('胶片')
  })

  it('空字段直接写入短语；已有内容用分号追加；同一句不重复', () => {
    const [first] = BLOCKING_PRESETS
    expect(appendPhrase('', first!.text)).toBe(first!.text)
    expect(appendPhrase('  站位甲  ', '站位乙')).toBe('站位甲；站位乙')
    expect(appendPhrase('站位甲；站位乙', '站位乙')).toBe('站位甲；站位乙')
    expect(appendPhrase('站位甲', '   ')).toBe('站位甲')
  })

  it('没有站位时 blockingLine 返回空串，送模型的提示词逐字节不变', () => {
    expect(blockingLine(undefined)).toBe('')
    expect(blockingLine('   ')).toBe('')
    expect(blockingLine(' 双人对峙 ')).toBe(`${BLOCKING_LABEL}：双人对峙`)
  })
})
