/**
 * 说话人分色（P2 剪辑层）：字幕片段的 `speaker` 字段 + 确定性调色板。
 *
 * 纪律与配音行一致：结构化字段优先，其次才认「名字：」前缀，不按首词猜；
 * 分色只改字色，描边 / 底色 / 字号 / 位置原样保留，旁白不分色。
 */
import { describe, expect, it } from 'vitest'
import {
  SPEAKER_SUBTITLE_COLORS, applySpeakerColors, isNarratorSpeaker, planSpeakerColors,
  planSubtitleClips, subtitleSpeakerOf,
} from '../src/workbench/subtitles.ts'
import { normalizeTimelineTracks } from '../src/workbench/timeline.ts'

describe('subtitle speaker field', () => {
  it('carries an optional speaker onto every planned clip and omits it by default', () => {
    const withSpeaker = planSubtitleClips('第一句。第二句。', {
      startMs: 0, endMs: 2000, speaker: ' 林夏 ', newId: (() => {
        let index = 0
        return () => `s-${index++}`
      })(),
    })
    expect(withSpeaker).toHaveLength(2)
    expect(withSpeaker.every(clip => clip.speaker === '林夏')).toBe(true)
    const [plain] = planSubtitleClips('字幕', { startMs: 0, endMs: 1000, newId: () => 'p' })
    expect(plain!.speaker).toBeUndefined()
  })

  it('normalizes speaker on save and rejects non-string / too long values', () => {
    const tracks = normalizeTimelineTracks([{
      id: 'sub', kind: 'subtitle', clips: [
        { id: 'c1', text: '林夏：快走', startMs: 0, durationMs: 1000, speaker: ' 林夏 ' },
        { id: 'c2', text: '没有说话人', startMs: 0, durationMs: 1000, speaker: '   ' },
      ],
    }])
    expect(tracks[0]!.clips[0]!.speaker).toBe('林夏')
    // 空串视同没写：旧文档字节不变
    expect(tracks[0]!.clips[1]!.speaker).toBeUndefined()
    const bad = (speaker: unknown): unknown => normalizeTimelineTracks([{
      id: 'sub', kind: 'subtitle', clips: [{ id: 'c1', text: '字幕', startMs: 0, durationMs: 1000, speaker }],
    }])
    expect(() => bad(12)).toThrow(/speaker must be a string/)
    expect(() => bad('一二三四五六七八九十一二三')).toThrow(/at most 12 characters/)
  })
})

describe('subtitle speaker colors', () => {
  it('reads the speaker field first, then a "Name:" prefix', () => {
    expect(subtitleSpeakerOf({ speaker: '林夏', text: '旁白：三年后' })).toBe('林夏')
    expect(subtitleSpeakerOf({ text: '林夏：快走' })).toBe('林夏')
    expect(subtitleSpeakerOf({ text: '没有前缀的一句台词' })).toBeUndefined()
    expect(subtitleSpeakerOf({ speaker: '  ', text: '   ' })).toBeUndefined()
  })

  it('assigns palette colors in first-appearance order and skips narration', () => {
    const plan = planSpeakerColors([
      { text: '林夏：快走' },
      { text: '旁白：三年后' },
      { text: '陈默：等等', speaker: '陈默' },
      { text: '林夏：别回头' },
      { text: '画外音：滴答' },
    ])
    expect(plan.assignments).toEqual([
      { speaker: '林夏', color: SPEAKER_SUBTITLE_COLORS[0] },
      { speaker: '陈默', color: SPEAKER_SUBTITLE_COLORS[1] },
    ])
    expect(plan.narrators).toEqual(['旁白', '画外音'])
    expect(isNarratorSpeaker('Narrator')).toBe(true)
    expect(isNarratorSpeaker('林夏')).toBe(false)
  })

  it('only changes the text color and reports changed / unlabeled honestly', () => {
    const clips: { id: string, text: string, style?: { fontSize?: number, outlineWidth?: number, color?: string } }[] = [
      { id: 'a', text: '林夏：快走', style: { fontSize: 40, outlineWidth: 2 } },
      { id: 'b', text: '旁白：三年后' },
      { id: 'c', text: '没有说话人', style: { color: '#ffffff' } },
    ]
    const plan = planSpeakerColors(clips)
    const first = applySpeakerColors(clips, plan)
    expect(first.changed).toBe(1)
    expect(first.unlabeled).toBe(2)
    expect(first.clips[0]!.style).toEqual({ fontSize: 40, outlineWidth: 2, color: SPEAKER_SUBTITLE_COLORS[0] })
    // 没说话人 / 旁白的片段原样返回同一个对象，不会被顺手改样式
    expect(first.clips[1]).toBe(clips[1])
    expect(first.clips[2]).toBe(clips[2])
    // 再套一次：已经是该颜色 → 0 改动、数组原样返回
    const second = applySpeakerColors(first.clips, plan)
    expect(second.changed).toBe(0)
    expect(second.clips).toBe(first.clips)
  })
})
