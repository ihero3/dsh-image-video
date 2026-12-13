/**
 * N-07：校验问题带镜号。镜号映射的纯函数口径——按 shot.order 排序后的 1-based 序号，
 * 不用 shot.id 或数组下标，避免「order 从 0 起 / 有空洞 / 跨分段」时镜号漂移。
 */
import { describe, expect, it } from 'vitest'
import { shotNumberById } from '../src/workbench/storyboard-grid.ts'
import type { GridShot } from '../src/workbench/storyboard-grid.ts'
import type { ShotRecord } from '../src/workbench/episodes.ts'

function shot(id: string, order: number): ShotRecord {
  return {
    id, order, durationSec: 5, imagePrompt: '', videoPrompt: '', refs: [],
  }
}

function grid(...shots: readonly ShotRecord[]): GridShot[] {
  return shots.map(shotRecord => ({ shot: shotRecord, segmentId: 'seg-1' }))
}

describe('shotNumberById', () => {
  it('按 order 给 1-based 镜号，与输入顺序无关', () => {
    // 故意乱序 + order 不从 0 起：镜号必须跟 order 走，不是数组下标
    const result = shotNumberById(grid(
      shot('c', 7), shot('a', 2), shot('b', 4),
    ))
    expect(result.get('a')).toBe(1)
    expect(result.get('b')).toBe(2)
    expect(result.get('c')).toBe(3)
  })

  it('同 order 时用 id 兜底，顺序稳定且不重复分配镜号', () => {
    const result = shotNumberById(grid(
      shot('z', 1), shot('a', 1), shot('b', 3),
    ))
    expect(result.get('a')).toBe(1)
    expect(result.get('z')).toBe(2)
    expect(result.get('b')).toBe(3)
    expect(result.size).toBe(3)
  })

  it('跨分段混排仍按 order 连续编号', () => {
    const shots = grid(shot('s1', 0), shot('s2', 1))
    shots.push({ shot: shot('s3', 2), segmentId: 'seg-2' })
    const result = shotNumberById(shots)
    expect([...result.values()]).toEqual([1, 2, 3])
  })

  it('空列表返回空映射', () => {
    expect(shotNumberById([]).size).toBe(0)
  })
})
