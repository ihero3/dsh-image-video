import { describe, expect, it } from 'vitest'
import {
  composeFinalPrompt, GENERATED_FINAL_PROMPT_LABELS,
  type ShotRecord,
} from '../src/workbench/episodes.ts'
import { beatTagSummary } from '../src/workbench/rhythm-check.ts'
import { ANGLE_PRESETS, appendPhrase } from '../src/workbench/shot-phrases.ts'

const BASE = {
  id: 's1', order: 1, durationSec: 5, imagePrompt: '雨夜街头', videoPrompt: '缓慢推镜', refs: [],
} as ShotRecord

describe('导演1 - 机位角度字段进最终提示词', () => {
  it('angle 有值时按「机位角度：...」注入，位置在景别之后', () => {
    const text = composeFinalPrompt({ ...BASE, shotSize: '中景', angle: '俯拍，压出弱势' }, GENERATED_FINAL_PROMPT_LABELS)
    const lines = text.split('\n')
    expect(lines[0]).toBe('景别：中景')
    expect(lines[1]).toBe('机位角度：俯拍，压出弱势')
  })

  it('老镜头没有 angle 时不产生空行、也不出现「机位角度」字样', () => {
    const text = composeFinalPrompt(BASE, GENERATED_FINAL_PROMPT_LABELS)
    expect(text).not.toContain('机位角度')
    expect(text.split('\n').every(line => line.trim() !== '')).toBe(true)
  })

  it('角度短语预设稳定且追加去重', () => {
    expect(ANGLE_PRESETS.map(p => p.id)).toContain('over-shoulder')
    const once = appendPhrase('', ANGLE_PRESETS[0]!.text)
    expect(appendPhrase(once, ANGLE_PRESETS[0]!.text)).toBe(once)
  })
})

describe('导演3 - 节奏标记统计', () => {
  it('统计各标记出现次数并判断钩子/收束', () => {
    const summary = beatTagSummary([
      { beatTag: 'hook' },
      { beatTag: 'suspense' },
      { beatTag: 'hook' },
      { beatTag: 'close' },
      {},
    ])
    expect(summary).toEqual({
      marked: 4, total: 5,
      counts: { hook: 2, suspense: 1, twist: 0, close: 1 },
      hasHook: true, hasClose: true,
    })
  })

  it('没有钩子或收束时如实标记缺失', () => {
    const summary = beatTagSummary([{ beatTag: 'twist' }, {}])
    expect(summary.hasHook).toBe(false)
    expect(summary.hasClose).toBe(false)
    expect(summary.marked).toBe(1)
  })

  it('空镜头列表返回全 0', () => {
    expect(beatTagSummary([])).toEqual({
      marked: 0, total: 0,
      counts: { hook: 0, suspense: 0, twist: 0, close: 0 },
      hasHook: false, hasClose: false,
    })
  })
})
