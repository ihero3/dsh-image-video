/**
 * `P1-6` 粗剪机械层：删一段区间 + 合拢。
 *
 * 守的是「删完还对齐」：三条轨同步、变速片段源内时长折算正确、切片一分为二后
 * 两半时长和 = 原时长 − 切口、转场/关键帧/淡入淡出不会留下无效值。
 * 这些错了成片会黑帧、错位或导出报错，而且用户很难看出是哪一步坏的。
 */
import { describe, expect, it } from 'vitest'
import { cutTimelineRange } from '../src/workbench/timeline-cut.ts'
import { effectiveDurationMs, timelineDurationMs, type TimelineClip, type TimelineTrack } from '../src/workbench/timeline.ts'

function clip(id: string, startMs: number, durationMs: number, extra: Partial<TimelineClip> = {}): TimelineClip {
  return { id, startMs, durationMs, ...extra }
}

function track(id: string, kind: TimelineTrack['kind'], clips: readonly TimelineClip[]): TimelineTrack {
  return { id, kind, clips }
}

/** 递增 id 生成器：断言拆分确实拿了新 id，而不是复用原 id。 */
function ids(): () => string {
  let index = 0
  return () => `cut-${++index}`
}

describe('timeline-cut：删区间并合拢', () => {
  it('三轨同步：整句字幕删掉，画面被一分为二，后面整体左移', () => {
    const tracks = [
      track('v', 'video', [clip('v1', 0, 3000, { assetPath: '/o/a.mp4' }), clip('v2', 3000, 2000, { assetPath: '/o/b.mp4' })]),
      track('a', 'audio', [clip('a1', 1000, 900, { assetPath: '/o/a.wav' })]),
      track('s', 'subtitle', [clip('s1', 1000, 900, { text: '这句是废词' }), clip('s2', 1900, 1100, { text: '下一句' })]),
    ]
    const result = cutTimelineRange(tracks, { startMs: 1000, endMs: 1900 }, ids())

    const video = result.tracks[0]!.clips
    expect(video.map(item => item.id)).toEqual(['v1', 'cut-1', 'v2'])
    expect(video[0]).toMatchObject({ startMs: 0, durationMs: 1000 })
    // 右半：起点落到切口左边界，源内偏移往后挪 1900ms（切口右边界在源内的位置）
    expect(video[1]).toMatchObject({ startMs: 1000, durationMs: 1100, inMs: 1900 })
    // 后半段整体左移 900ms，且与右半首尾相接
    expect(video[1]!.startMs + effectiveDurationMs(video[1]!)).toBe(2100)
    expect(video[2]).toMatchObject({ id: 'v2', startMs: 2100 })
    expect(result.tracks[1]!.clips).toEqual([])
    expect(result.tracks[2]!.clips).toEqual([{ id: 's2', startMs: 1000, durationMs: 1100, text: '下一句' }])
    expect(result).toMatchObject({ removed: 2, trimmed: 2, split: 1, removedMs: 900 })
    // 总时长缩短了正好一个切口
    expect(timelineDurationMs(result.tracks)).toBe(timelineDurationMs(tracks) - 900)
  })

  it('变速片段：删 500ms 时间轴只消耗 1000ms 源内，两半源内之和 = 原长 − 消耗', () => {
    const tracks = [track('v', 'video', [clip('v1', 0, 4000, { assetPath: '/o/a.mp4', speed: 2 })])]
    const result = cutTimelineRange(tracks, { startMs: 500, endMs: 1000 }, ids())
    const [left, right] = result.tracks[0]!.clips
    expect(left).toMatchObject({ startMs: 0, durationMs: 1000 })
    expect(left!.inMs).toBeUndefined()
    expect(right).toMatchObject({ startMs: 500, durationMs: 2000, inMs: 2000 })
    expect(left!.durationMs + right!.durationMs).toBe(3000)
    expect(timelineDurationMs(result.tracks)).toBe(1500)
  })

  it('片段尾被削：转场丢掉、关键帧压到新末尾、淡入淡出收敛', () => {
    const tracks = [track('v', 'video', [
      clip('v1', 0, 3000, {
        assetPath: '/o/a.mp4', transition: 'fade', transitionDurationMs: 400, fade: 900,
        keyframes: [{ atMs: 500, opacity: 0.2 }, { atMs: 2500, scale: 1.4 }],
      }),
      clip('v2', 3000, 1000, { assetPath: '/o/b.mp4' }),
    ])]
    const result = cutTimelineRange(tracks, { startMs: 2000, endMs: 3000 }, ids())
    const head = result.tracks[0]!.clips[0]!
    expect(head).toMatchObject({ id: 'v1', startMs: 0, durationMs: 2000 })
    expect(head.transition).toBeUndefined()
    expect(head.transitionDurationMs).toBeUndefined()
    // 淡入淡出收敛到 2000/2 = 1000，原本 900 没超，保持不动
    expect(head.fade).toBe(900)
    // 越界的关键帧压到新末尾，不会丢属性
    expect(head.keyframes).toEqual([{ atMs: 500, opacity: 0.2 }, { atMs: 2000, scale: 1.4 }])
    expect(result.tracks[0]!.clips[1]).toMatchObject({ id: 'v2', startMs: 2000 })
    expect(result).toMatchObject({ removed: 0, trimmed: 1, split: 0, droppedTransitions: 1 })
  })

  it('片段头被削：源内偏移前移、转场丢、关键帧左移、起点贴齐切口', () => {
    const tracks = [track('v', 'video', [
      clip('v1', 0, 1500, { assetPath: '/o/a.mp4' }),
      clip('v2', 1500, 3000, {
        assetPath: '/o/b.mp4', transition: 'wipeleft', fade: 600,
        keyframes: [{ atMs: 500, opacity: 0.5 }, { atMs: 1800, volume: 0.3 }],
        shotId: 'shot-2',
      }),
    ])]
    // 切口 [1000, 2500)：v1 削尾、v2 削头（砍掉 1500..2500）
    const result = cutTimelineRange(tracks, { startMs: 1000, endMs: 2500 }, ids())
    expect(result.tracks[0]!.clips[0]).toMatchObject({ id: 'v1', startMs: 0, durationMs: 1000 })
    const next = result.tracks[0]!.clips[1]!
    expect(next).toMatchObject({ id: 'v2', startMs: 1000, durationMs: 2000, inMs: 1000, shotId: 'shot-2' })
    expect(next.transition).toBeUndefined()
    // 落在切口里的那帧丢掉，剩下那帧左移 1000ms
    expect(next.keyframes).toEqual([{ atMs: 800, volume: 0.3 }])
    expect(result).toMatchObject({ removed: 0, trimmed: 2, split: 0, droppedTransitions: 1 })
  })

  it('切口为空或反向时原样返回，不算删了东西', () => {
    const tracks = [track('v', 'video', [clip('v1', 0, 1000)])]
    const same = cutTimelineRange(tracks, { startMs: 500, endMs: 500 }, ids())
    expect(same.tracks).toBe(tracks)
    expect(same.removedMs).toBe(0)
    const reversed = cutTimelineRange(tracks, { startMs: 800, endMs: 200 }, ids())
    expect(reversed.tracks).toBe(tracks)
    expect(reversed.removedMs).toBe(0)
  })

  it('切口落在内容之后：不改片段，也不谎报删除时长', () => {
    const tracks = [track('v', 'video', [clip('v1', 0, 1000)])]
    const result = cutTimelineRange(tracks, { startMs: 5000, endMs: 6000 }, ids())
    expect(result.tracks[0]!.clips).toEqual([{ id: 'v1', startMs: 0, durationMs: 1000 }])
    expect(result.removedMs).toBe(0)
    expect(result).toMatchObject({ removed: 0, trimmed: 0 })
  })

  it('只影响一条轨时其他轨保持原引用（不制造无意义的深拷贝）', () => {
    const video = track('v', 'video', [clip('v1', 0, 1000)])
    const subtitle = track('s', 'subtitle', [clip('s1', 0, 1000, { text: '甲' })])
    const result = cutTimelineRange([video, subtitle], { startMs: 0, endMs: 400 }, ids())
    expect(result.tracks[0]!.clips[0]).toMatchObject({ durationMs: 600, inMs: 400 })
    expect(result.tracks[1]!.clips[0]).toMatchObject({ durationMs: 600, text: '甲' })
    expect(result.removedMs).toBe(400)
  })

  it('关键帧全部落在切口里时整段属性被清掉，不留空数组', () => {
    const tracks = [track('v', 'video', [clip('v1', 0, 2000, {
      assetPath: '/o/a.mp4',
      keyframes: [{ atMs: 200, opacity: 0.2 }],
    })])]
    const result = cutTimelineRange(tracks, { startMs: 0, endMs: 800 }, ids())
    expect(result.tracks[0]!.clips[0]!.keyframes).toBeUndefined()
  })
})
