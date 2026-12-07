/**
 * P1-6 字幕文本后处理：纯函数口径。
 *
 * 三条硬纪律：不改原意、不编时间码（断句是显式开关且如实标注）、原文可回溯。
 */
import { describe, expect, it } from 'vitest'
import {
  cleanCueText,
  cleanSubtitleText,
  DEFAULT_SUBTITLE_TEXT_OPTIONS,
  normalizeSentenceEnding,
  simplifyCommonChinese,
  spaceMixedScripts,
  splitCueSentences,
} from '../src/workbench/subtitle-text.ts'
import type { SrtCue } from '../src/workbench/srt.ts'

describe('字幕文本规范化', () => {
  it('默认只做安全的文本规范化，断句默认关', () => {
    expect(DEFAULT_SUBTITLE_TEXT_OPTIONS.sentenceSplit).toBe(false)
    const cue: SrtCue = { index: 1, startMs: 0, endMs: 1000, text: '他说hello世界' }
    const result = cleanSubtitleText([cue], '他说hello世界')
    expect(result.cues).toHaveLength(1)
    expect(result.cues[0]?.text).toBe('他说 hello 世界。')
    expect(result.timingEstimated).toBe(false)
    expect(result.notes).toEqual([])
  })

  it('中英混排：中文与英文/数字之间补空格，已有空格与中文标点不重复加', () => {
    expect(spaceMixedScripts('使用GPT-4生成视频')).toBe('使用 GPT-4 生成视频')
    expect(spaceMixedScripts('2026年12月')).toBe('2026 年 12 月')
    expect(spaceMixedScripts('他说 hello 世界')).toBe('他说 hello 世界')
  })

  it('繁简转换只覆盖常见字，表外字原样', () => {
    expect(simplifyCommonChinese('這是一個測試')).toBe('这是一个测试')
    // 「饕餮」不在高频表内，原样留下；「藝術」在表内照转
    expect(simplifyCommonChinese('饕餮藝術')).toBe('饕餮艺术')
  })

  it('句末标点：逗号改句号、疑问语气补问号、已有标点不动', () => {
    expect(normalizeSentenceEnding('今天下雨，')).toBe('今天下雨。')
    expect(normalizeSentenceEnding('你真的好吗')).toBe('你真的好吗？')
    expect(normalizeSentenceEnding('完成！')).toBe('完成！')
    expect(normalizeSentenceEnding('Done.')).toBe('Done.')
  })

  it('cleanCueText 不动时间码，也不改调用方对象', () => {
    const cue: SrtCue = { index: 3, startMs: 1234, endMs: 5678, text: '这是一个test，' }
    const next = cleanCueText(cue.text)
    expect(next).toBe('这是一个 test。')
    expect(cue.text).toBe('这是一个test，')
  })
})

describe('长句断句（显式开关）', () => {
  it('只在够长且含多个完整句时拆，时间按字数在原时间窗内分配', () => {
    const cue: SrtCue = {
      index: 1, startMs: 1000, endMs: 5000,
      text: '第一句话内容比较长啊。第二句话内容也不短呢。',
    }
    const split = splitCueSentences(cue)
    expect(split).toHaveLength(2)
    expect(split[0]?.startMs).toBe(1000)
    expect(split[1]?.endMs).toBe(5000)
    expect(split[0]!.endMs).toBe(split[1]!.startMs)
    expect(split.map(item => item.text)).toEqual(['第一句话内容比较长啊。', '第二句话内容也不短呢。'])
  })

  it('短句或单句原样返回，不制造时间码', () => {
    const short: SrtCue = { index: 1, startMs: 0, endMs: 1000, text: '你好。世界。' }
    expect(splitCueSentences(short)).toEqual([short])
    const single: SrtCue = { index: 1, startMs: 0, endMs: 3000, text: '这是一句很长但没有断句标记的话'.repeat(3) }
    expect(splitCueSentences(single)).toEqual([single])
  })

  it('断句结果必须带估算说明，且原文由调用方保留', () => {
    const cues: readonly SrtCue[] = [{
      index: 1, startMs: 0, endMs: 4000,
      text: '第一句话内容比较长啊。第二句话内容也不短呢。',
    }]
    const rawText = '第一句话内容比较长啊。第二句话内容也不短呢。'
    const result = cleanSubtitleText(cues, rawText, { sentenceSplit: true })
    expect(result.timingEstimated).toBe(true)
    expect(result.notes.some(note => note.includes('估算'))).toBe(true)
    expect(result.cues.length).toBeGreaterThan(1)
    expect(result.text).toBe(rawText)
    // 入参没被改
    expect(cues[0]!.text).toBe(rawText)
  })

  it('繁简开关打开时说明「只覆盖常见字」，不假装全量转换', () => {
    const result = cleanSubtitleText(
      [{ index: 1, startMs: 0, endMs: 1000, text: '這是測試' }],
      '這是測試',
      { toSimplified: true },
    )
    expect(result.cues[0]?.text).toBe('这是测试。')
    expect(result.notes.some(note => note.includes('常见字'))).toBe(true)
  })

  it('重排序号从 1 连续，避免断句后序号重复', () => {
    const result = cleanSubtitleText(
      [
        { index: 7, startMs: 0, endMs: 4000, text: '第一句话内容比较长啊。第二句话内容也不短呢。' },
        { index: 9, startMs: 4000, endMs: 5000, text: '第三句' },
      ],
      '',
      { sentenceSplit: true },
    )
    expect(result.cues.map(cue => cue.index)).toEqual([1, 2, 3])
  })
})
