/**
 * BGM 情绪切点（`P1` 体检报告轻量版）：文档字段归一、打点去重，以及手柄吸附。
 *
 * 分两层测：
 * ① 域层：`cutPoints` 是加法字段（旧文档零迁移），越界/畸形一律拒，排序去重后回写；
 * ② 纯函数：打点去重/上限，手柄吸附保对侧边、最小/最大时长兜底、阈值外不吸附。
 *
 * 吸附阈值必须小于键盘步长（100ms），这里专门钉一条「按一下不会被困在切点上」——
 * 否则用键盘完全挪不动片段。
 */
import { describe, expect, it } from 'vitest'
import {
  addCutPoint, MAX_CLIP_DURATION_MS, MAX_TRACK_CUT_POINTS, normalizeTimelineTracks,
} from '../src/workbench/timeline.ts'
import {
  CUT_SNAP_THRESHOLD_MS, MIN_CLIP_MS, resizeClipLeft, resizeClipRight, snapClipEdgeToCutPoints,
} from '../src/client/timeline-math.ts'

function audioTrack(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'a1', kind: 'audio',
    clips: [{ id: 'a', assetPath: '/tmp/outputs/bgm.mp3', startMs: 0, durationMs: 5000 }],
    ...extra,
  }
}

describe('cutPoints 文档字段（归一化）', () => {
  it('升序去重后回写；空数组与缺省都不写字段（旧文档零差异）', () => {
    const tracks = normalizeTimelineTracks([audioTrack({ cutPoints: [3000, 1000, 3000] })])
    expect(tracks[0]!.cutPoints).toEqual([1000, 3000])

    const empty = normalizeTimelineTracks([audioTrack({ cutPoints: [] })])
    expect('cutPoints' in empty[0]!).toBe(false)

    const legacy = normalizeTimelineTracks([audioTrack()])
    expect('cutPoints' in legacy[0]!).toBe(false)
  })

  it('类型不对、负数、超上限一律拒，不静默截断', () => {
    expect(() => normalizeTimelineTracks([audioTrack({ cutPoints: 'x' })])).toThrow(/cutPoints must be an array/)
    expect(() => normalizeTimelineTracks([audioTrack({ cutPoints: [-1] })])).toThrow(/cutPoints\[0\]/)
    expect(() => normalizeTimelineTracks([audioTrack({ cutPoints: [MAX_CLIP_DURATION_MS + 1] })])).toThrow(/cutPoints\[0\]/)

    const tooMany = Array.from({ length: MAX_TRACK_CUT_POINTS + 1 }, (_, index) => index * 10)
    expect(() => normalizeTimelineTracks([audioTrack({ cutPoints: tooMany })])).toThrow(/at most/)
  })

  it('打点：取整、升序、同一毫秒只留一个，非法值原样返回', () => {
    expect(addCutPoint(undefined, 1000)).toEqual([1000])
    expect(addCutPoint([2000], 1000)).toEqual([1000, 2000])
    // 1000.4 取整后与已有的 1000 是同一个点
    expect(addCutPoint([1000], 1000.4)).toEqual([1000])
    expect(addCutPoint([1000], -5)).toEqual([1000])
    expect(addCutPoint([1000], Number.NaN)).toEqual([1000])
  })

  it('打点：满了就不再追加', () => {
    const full = Array.from({ length: MAX_TRACK_CUT_POINTS }, (_, index) => index)
    expect(addCutPoint(full, 99_999)).toHaveLength(MAX_TRACK_CUT_POINTS)
  })
})

describe('手柄吸附到情绪切点', () => {
  it('左手柄吸附到切点，右缘保持不动', () => {
    // 拖到 1440，切点在 1450（差 10ms ≤ 阈值）→ 起点吸到 1450，时长相应缩短
    const resized = resizeClipLeft({ startMs: 1000, durationMs: 3000 }, 440)
    expect(snapClipEdgeToCutPoints(resized, 'left', [1450]))
      .toEqual({ startMs: 1450, durationMs: 2550 })
  })

  it('右手柄吸附到切点，起点保持不动', () => {
    // 右缘拖到 4460，切点 4450 → 时长收到 3450
    const resized = resizeClipRight({ startMs: 1000, durationMs: 3000 }, 460)
    expect(snapClipEdgeToCutPoints(resized, 'right', [4450]))
      .toEqual({ startMs: 1000, durationMs: 3450 })
  })

  it('阈值外不吸附，也没有切点时返回 undefined', () => {
    const resized = resizeClipLeft({ startMs: 1000, durationMs: 3000 }, 500)
    expect(snapClipEdgeToCutPoints(resized, 'left', [1400])).toBeUndefined()
    expect(snapClipEdgeToCutPoints(resized, 'left', undefined)).toBeUndefined()
    expect(snapClipEdgeToCutPoints(resized, 'left', [])).toBeUndefined()
  })

  it('阈值小于键盘步长：按一下方向键能离开切点，不会被吸回去', () => {
    expect(CUT_SNAP_THRESHOLD_MS).toBeLessThan(100)
    const atCut = { startMs: 1450, durationMs: 2550 }
    const next = resizeClipLeft(atCut, 100)
    expect(snapClipEdgeToCutPoints(next, 'left', [1450])).toBeUndefined()
  })

  it('吸附不会把片段压到最短时长以下', () => {
    // 右缘与切点只差 50ms，但切点离起点不足最短时长 → 收到 MIN_CLIP_MS 为止
    const snapped = snapClipEdgeToCutPoints({ startMs: 900, durationMs: 100 }, 'right', [1050])
    expect(snapped).toEqual({ startMs: 900, durationMs: MIN_CLIP_MS })

    // 左手柄吸过去会吃掉右缘时应停在「右缘 - 最短时长」
    const left = snapClipEdgeToCutPoints({ startMs: 900, durationMs: 150 }, 'left', [1000], 120)
    expect(left).toEqual({ startMs: 850, durationMs: MIN_CLIP_MS })
  })
})
