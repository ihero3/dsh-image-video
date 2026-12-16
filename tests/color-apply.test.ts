/**
 * 整集调色套用（`F-65`）：只碰视频片段、恒等档等于清除、覆盖数如实统计。
 *
 * 纯函数单测：界面那层只负责"确认与提示"，读数的口径必须在这里钉住，
 * 否则「覆盖了 3 条」说错一次，用户就不知道哪条被改掉了。
 */
import { describe, expect, it } from 'vitest'
import {
  applyColorGradeToVideoClips, normalizeColorGrade, sameColorGrade,
} from '../src/workbench/color-apply.ts'
import type { TimelineTrack } from '../src/workbench/timeline.ts'

function tracks(): TimelineTrack[] {
  return [
    {
      id: 'v1', kind: 'video',
      clips: [
        { id: 'c1', assetPath: 'a.mp4', startMs: 0, durationMs: 2000 },
        { id: 'c2', assetPath: 'b.mp4', startMs: 2000, durationMs: 2000, color: { preset: 'warm' } },
        { id: 'c3', assetPath: 'c.mp4', startMs: 4000, durationMs: 2000, color: { preset: 'cool', saturation: 1.4 } },
      ],
    },
    { id: 'a1', kind: 'audio', clips: [{ id: 'a', assetPath: 'bgm.mp3', startMs: 0, durationMs: 6000 }] },
    { id: 's1', kind: 'subtitle', clips: [{ id: 's', text: '你好', startMs: 0, durationMs: 800 }] },
  ] as TimelineTrack[]
}

describe('normalizeColorGrade / sameColorGrade', () => {
  it('none、恒等值、空 LUT 都归成"没有调色"', () => {
    expect(normalizeColorGrade(undefined)).toBeUndefined()
    expect(normalizeColorGrade({ preset: 'none' })).toBeUndefined()
    expect(normalizeColorGrade({ brightness: 0, contrast: 1, saturation: 1, hue: 0 })).toBeUndefined()
    expect(normalizeColorGrade({ preset: 'warm', lutFile: '  ' })).toEqual({ preset: 'warm' })
    expect(normalizeColorGrade({ lutFile: ' film.cube ' })).toEqual({ lutFile: 'film.cube' })
  })

  it('越界值夹到合法区间（写入文档前最后一道，别等宿主保存才炸）', () => {
    expect(normalizeColorGrade({ brightness: 5, contrast: -1, hue: 999 }))
      .toEqual({ brightness: 1, contrast: 0, hue: 180 })
  })

  it('等价判定：缺省与 none 等价；LUT 忽略首尾空格；不同档不等价', () => {
    expect(sameColorGrade(undefined, { preset: 'none' })).toBe(true)
    expect(sameColorGrade({ preset: 'warm', lutFile: 'a.cube' }, { preset: 'warm', lutFile: ' a.cube ' })).toBe(true)
    expect(sameColorGrade({ preset: 'warm' }, { preset: 'cool' })).toBe(false)
    expect(sameColorGrade({ preset: 'warm', saturation: 1.2 }, { preset: 'warm' })).toBe(false)
  })
})

describe('applyColorGradeToVideoClips（整集套用）', () => {
  it('只改视频片段：已同档的不重写，覆盖另一套的单独计数', () => {
    const before = tracks()
    const result = applyColorGradeToVideoClips(before, { preset: 'warm' })
    // c1 从无到有、c3 从 cool 被覆盖；c2 本来就是这个档，不算改动
    expect(result.changed).toBe(2)
    expect(result.overwritten).toBe(1)
    // 音频 + 字幕两条片段看得到但改不了
    expect(result.skipped).toBe(2)

    const video = result.tracks.find(track => track.id === 'v1')!
    expect(video.clips.map(clip => clip.color?.preset)).toEqual(['warm', 'warm', 'warm'])
    // 原数组不被就地改写（React 依赖引用变化才重渲）
    expect(before[0]!.clips[0]!.color).toBeUndefined()
    // 未改动的轨道原样返回同一个对象
    expect(result.tracks.find(track => track.id === 'a1')).toBe(before[1])
  })

  it('整集已经是这一档时不产生改动，轨道原样返回', () => {
    const before = tracks()
    const result = applyColorGradeToVideoClips(before, undefined)
    expect(result.changed).toBe(2)
    expect(result.overwritten).toBe(2)

    const alreadyClean = applyColorGradeToVideoClips(result.tracks, undefined)
    expect(alreadyClean.changed).toBe(0)
    expect(alreadyClean.tracks).toBe(result.tracks)
  })

  it('清除会真的删掉字段，而不是留一个 color: undefined', () => {
    const result = applyColorGradeToVideoClips(tracks(), undefined)
    const video = result.tracks.find(track => track.id === 'v1')!
    expect(video.clips.every(clip => !('color' in clip))).toBe(true)
  })

  it('恒等档套用等价于清除（不写空字段）', () => {
    const result = applyColorGradeToVideoClips(tracks(), { brightness: 0, contrast: 1, saturation: 1, hue: 0 })
    const video = result.tracks.find(track => track.id === 'v1')!
    expect(video.clips.every(clip => !('color' in clip))).toBe(true)
    expect(result.overwritten).toBe(2)
  })
})
