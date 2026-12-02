/**
 * 剧本自动拆段：提示词构造与模型输出解析。
 *
 * 解析要容忍模型常见的"代码块 + 前后缀说明"，同时把不合法的分段丢掉，
 * 不能把整段不可用的输出写进集记录。
 */
import { describe, expect, it } from 'vitest'
import {
  buildSplitInput, MAX_SPLIT_SCRIPT_CHARS, MAX_SPLIT_SEGMENTS, parseSplitProposals,
  SCRIPT_SPLIT_SYSTEM, SCRIPT_SPLIT_SYSTEM_EXACT,
} from '../src/workbench/script-split.ts'

describe('script split', () => {
  it('builds the user message and refuses empty or oversized scripts', () => {
    expect(buildSplitInput('  第一场  ')).toContain('第一场')
    expect(() => buildSplitInput('   ')).toThrow(/剧本为空/)
    expect(() => buildSplitInput('字'.repeat(MAX_SPLIT_SCRIPT_CHARS + 1))).toThrow(/超过/)
  })

  it('honors an explicit segment count in the model input', () => {
    expect(buildSplitInput('第一场', 5)).toContain('严格拆成 5 个分段')
    expect(() => buildSplitInput('第一场', 0)).toThrow(/段数必须/)
    expect(() => buildSplitInput('第一场', MAX_SPLIT_SEGMENTS + 1)).toThrow(/段数必须/)
    expect(() => buildSplitInput('第一场', 2.5)).toThrow(/段数必须/)
    // 指定段数时不能让系统提示的「至少 2 段 / 通常 2–12 段」跟用户输入打架
    expect(SCRIPT_SPLIT_SYSTEM).toContain('至少 2 段')
    expect(SCRIPT_SPLIT_SYSTEM_EXACT).toContain('严格按用户输入中指定的段数拆')
    expect(SCRIPT_SPLIT_SYSTEM_EXACT).not.toContain('至少 2 段')
  })

  it('parses a JSON array wrapped in a markdown fence and prose', () => {
    const raw = '好的，拆分如下：\n```json\n[{"promptText":"雨夜街头，主角回头","durationSec":8},{"promptText":"清晨客厅"}]\n```\n以上。'
    expect(parseSplitProposals(raw)).toEqual([
      { promptText: '雨夜街头，主角回头', durationSec: 8 },
      { promptText: '清晨客厅' },
    ])
  })

  it('drops entries without a prompt and clamps out-of-range durations', () => {
    const raw = '[{"promptText":"  "},{"promptText":"短","durationSec":0},{"promptText":"长","durationSec":9999},{"nope":1}]'
    expect(parseSplitProposals(raw)).toEqual([
      { promptText: '短' },
      { promptText: '长', durationSec: 180 },
    ])
  })

  it('carries the structured shot fields from the segment proposal', () => {
    const raw = JSON.stringify([{
      promptText: '雨夜街头，小雨撑伞走来',
      durationSec: 8,
      shotSize: '中景', lighting: '冷蓝月光', dialogue: '', sound: '雨声', camera: '缓慢推近',
    }])
    const proposal = parseSplitProposals(raw)[0]!
    expect(proposal.shotSize).toBe('中景')
    expect(proposal.sound).toBe('雨声')
    expect(proposal.dialogue).toBeUndefined()
  })

  it('reports unusable model output instead of inventing segments', () => {
    expect(() => parseSplitProposals('没有 JSON')).toThrow(/JSON 数组/)
    expect(() => parseSplitProposals('[{"promptText":}]')).toThrow(/不是合法 JSON/)
    expect(() => parseSplitProposals('[1,2]')).toThrow(/没有给出可用的分段/)
    expect(() => parseSplitProposals('[]')).toThrow(/没有给出可用的分段/)
  })
})
