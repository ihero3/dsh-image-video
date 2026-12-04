/**
 * `P0-4` 单镜重拍：take 登记/切换 + 按 shotId 回链替换时间轴片段。
 *
 * 重点钉住三件最容易出事故的事：
 * - 异步任务被轮询多次看到成功时只登记一条；
 * - 替换片段不动时长/字幕/转场，成片不漂移；
 * - normalizeShots 过白名单后 take 不丢、脏 id 不落库。
 */
import { describe, expect, it } from 'vitest'
import { MAX_SHOT_TAKES, normalizeShots, type ShotRecord, type ShotTake } from '../src/workbench/episodes.ts'
import {
  activeShotTake, addShotTake, createShotTake, hasShotTimelineClip,
  replaceShotTimelineAsset, selectShotTake, shotTimelineClips,
} from '../src/workbench/shot-takes.ts'
import type { TimelineTrack } from '../src/workbench/timeline.ts'

function shot(overrides: Partial<ShotRecord> = {}): ShotRecord {
  return {
    id: 'shot-3', order: 1, durationSec: 4, imagePrompt: '一只猫', videoPrompt: '猫抬头',
    refs: [], ...overrides,
  }
}

function take(id: string): ShotTake {
  return { id, kind: 'video', assetPath: `/outputs/${id}.mp4`, createdAt: '2026-12-04T00:00:00.000Z' }
}

function tracks(): TimelineTrack[] {
  return [
    {
      id: 'track-video', kind: 'video', clips: [
        {
          id: 'clip-1', shotId: 'shot-1', assetPath: '/outputs/1.mp4', startMs: 0, durationMs: 3000,
        },
        {
          id: 'clip-3', shotId: 'shot-3', assetPath: '/outputs/old.mp4', startMs: 3000, durationMs: 4000,
          inMs: 120, speed: 2, fade: 300, transition: 'fade', transitionDurationMs: 400,
        },
        {
          id: 'clip-3b', shotId: 'shot-3', assetPath: '/outputs/old-b.mp4', startMs: 7000, durationMs: 2000,
        },
      ],
    },
    { id: 'track-audio', kind: 'audio', clips: [] },
    {
      id: 'track-subtitle', kind: 'subtitle', clips: [
        { id: 'sub-3', shotId: 'shot-3', text: '台词', startMs: 3000, durationMs: 4000 },
      ],
    },
  ]
}

describe('shot takes', () => {
  it('借 taskId 做幂等键，同一异步任务反复登记只增加一条', () => {
    const first = createShotTake({ kind: 'video', assetPath: '/outputs/a.mp4', createdAt: 't1', taskId: 'task-9' })
    const again = createShotTake({ kind: 'video', assetPath: '/outputs/a.mp4', createdAt: 't2', taskId: 'task-9' })
    expect(first.id).toBe('take-task-9')
    expect(again.id).toBe(first.id)

    const once = addShotTake(shot(), first)
    const twice = addShotTake(once, again)
    expect(twice).toBe(once)
    expect(twice.takes).toHaveLength(1)
  })

  it('新 take 成为当前选择，旧 take 保留可切换；上限内丢最旧', () => {
    let current = shot()
    for (let index = 0; index < MAX_SHOT_TAKES + 3; index += 1) {
      current = addShotTake(current, take(`t${index}`))
    }
    expect(current.takes).toHaveLength(MAX_SHOT_TAKES)
    expect(current.takes?.[0]?.id).toBe('t3')
    expect(activeShotTake(current)?.id).toBe(`t${MAX_SHOT_TAKES + 2}`)

    current = selectShotTake(current, 't3')
    expect(activeShotTake(current)?.id).toBe('t3')
    expect(selectShotTake(current, 'missing')).toBe(current)
    const withoutTakes = shot()
    expect(selectShotTake(withoutTakes, 't3')).toBe(withoutTakes)
  })

  it('activeTakeId 失效时回落到最新 take；没有 take 的老镜头返回 undefined', () => {
    const withStale = shot({ takes: [take('a'), take('b')], activeTakeId: 'gone' })
    expect(activeShotTake(withStale)?.id).toBe('b')
    expect(activeShotTake(shot())).toBeUndefined()
  })
})

describe('replaceShotTimelineAsset', () => {
  it('按 shotId 换产物，其他片段与字幕轨不变，片段属性原样保留', () => {
    const before = tracks()
    const after = replaceShotTimelineAsset(before, 'shot-3', '/outputs/new.mp4')
    expect(after).not.toBe(before)
    const video = after[0]!
    const first = video.clips[0]!
    expect(first).toBe(before[0]!.clips[0])
    expect(video.clips[1]).toMatchObject({
      assetPath: '/outputs/new.mp4', startMs: 3000, durationMs: 4000,
      inMs: 0, speed: 2, fade: 300, transition: 'fade', transitionDurationMs: 400,
    })
    expect(video.clips[2]!.assetPath).toBe('/outputs/new.mp4')
    expect(after[2]).toBe(before[2])
    expect(shotTimelineClips(after, 'shot-3')).toHaveLength(2)
    expect(hasShotTimelineClip(after, 'shot-3')).toBe(true)
  })

  it('没有匹配片段或已经是该产物时返回原数组，调用方可以跳过落库', () => {
    const before = tracks()
    expect(replaceShotTimelineAsset(before, 'shot-unknown', '/outputs/x.mp4')).toBe(before)
    const replaced = replaceShotTimelineAsset(before, 'shot-1', '/outputs/1.mp4')
    expect(replaced).toBe(before)
  })
})

describe('normalizeShots 的 take 白名单', () => {
  it('保留合法 take 与 activeTakeId，过滤指向不存在 take 的脏 id', () => {
    const [normalized] = normalizeShots([{
      ...shot(),
      takes: [take('a')],
      activeTakeId: 'a',
    }])
    expect(normalized?.takes).toEqual([take('a')])
    expect(normalized?.activeTakeId).toBe('a')

    const [stale] = normalizeShots([{ ...shot(), activeTakeId: 'gone' }])
    expect(stale?.activeTakeId).toBeUndefined()
    const [old] = normalizeShots([shot()])
    expect(old?.takes).toBeUndefined()
  })

  it('拒绝坏 take：空路径、非法 kind、非数组、超限', () => {
    expect(() => normalizeShots([{ ...shot(), takes: [{ ...take('a'), assetPath: '' }] }])).toThrow(/assetPath/)
    expect(() => normalizeShots([{ ...shot(), takes: [{ ...take('a'), kind: 'audio' }] }])).toThrow(/kind/)
    expect(() => normalizeShots([{ ...shot(), takes: 'nope' }])).toThrow(/数组/)
    expect(() => normalizeShots([{
      ...shot(), takes: Array.from({ length: MAX_SHOT_TAKES + 1 }, (_, index) => take(`t${index}`)),
    }])).toThrow(/最多/)
  })
})
