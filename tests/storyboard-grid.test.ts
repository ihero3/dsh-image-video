/**
 * `P1-2` 宫格故事板：把「4 镜排 9 格 / 空格留白 / 单格产物取当前 take / 整表入轨有节点上限」
 * 钉成纯函数用例。
 */
import { describe, expect, it } from 'vitest'
import {
  buildStoryboardGrid, gridReviewSummary, gridSyncGuard, MAX_GRID_CELLS, NODES_PER_SHOT,
  resolveGridMedia, sortGridShots, type GridShot,
} from '../src/workbench/storyboard-grid.ts'
import { MAX_WORKFLOW_NODES } from '../src/workbench/workflow.ts'
import type { ShotRecord, ShotTake } from '../src/workbench/episodes.ts'

function shot(id: string, order: number, extra: Partial<ShotRecord> = {}): ShotRecord {
  return { id, order, durationSec: 4, imagePrompt: `图 ${order}`, videoPrompt: `视频 ${order}`, refs: [], ...extra }
}

function entry(id: string, order: number, extra: Partial<ShotRecord> = {}): GridShot {
  return { shot: shot(id, order, extra), segmentId: 'seg-1' }
}

function take(id: string, kind: 'image' | 'video', assetPath: string): ShotTake {
  return { id, kind, assetPath, createdAt: '2026-12-04T09:00:00.000Z' }
}

describe('storyboard grid', () => {
  it('4 镜按 3 列排成 3 行 9 格，空格留白', () => {
    const shots = [entry('s1', 1), entry('s2', 2), entry('s3', 3), entry('s4', 4)]
    const grid = buildStoryboardGrid(shots, 3)
    expect(grid.rows).toBe(3)
    expect(grid.cells).toHaveLength(9)
    expect(grid.cells[0]?.shot?.shot.id).toBe('s1')
    expect(grid.cells[3]?.shot?.shot.id).toBe('s4')
    // 后 5 格是留白：有 index，没有 shot
    expect(grid.cells[4]).toEqual({ index: 4 })
    expect(grid.hiddenShots).toBe(0)
  })

  it('5×5 至少排满 25 格；镜头变多时往下长而不是裁镜头', () => {
    const four = buildStoryboardGrid([entry('s1', 1), entry('s2', 2), entry('s3', 3), entry('s4', 4)], 5)
    expect(four.rows).toBe(5)
    expect(four.cells).toHaveLength(25)

    const many = Array.from({ length: 13 }, (_, index) => entry(`s${index + 1}`, index + 1))
    const grid = buildStoryboardGrid(many, 5)
    expect(grid.rows).toBe(5)
    expect(grid.cells).toHaveLength(25)
    expect(grid.cells.filter(cell => cell.shot !== undefined)).toHaveLength(13)
  })

  it('超过格数上限只画前面这些，并如实报出被隐藏的镜头数', () => {
    const shots = Array.from({ length: MAX_GRID_CELLS + 10 }, (_, index) => entry(`s${index + 1}`, index + 1))
    const grid = buildStoryboardGrid(shots, 3)
    expect(grid.cells).toHaveLength(MAX_GRID_CELLS)
    expect(grid.hiddenShots).toBe(shots.length - MAX_GRID_CELLS)
  })

  it('visibleRows 先画一头方阵，剩余镜头如实计入 hiddenShots', () => {
    const shots = Array.from({ length: 13 }, (_, index) => entry(`s${index + 1}`, index + 1))
    const first = buildStoryboardGrid(shots, 3, 3)
    expect(first.cells).toHaveLength(9)
    expect(first.cells.filter(cell => cell.shot !== undefined)).toHaveLength(9)
    expect(first.hiddenShots).toBe(4)
    const all = buildStoryboardGrid(shots, 3, 5)
    expect(all.cells).toHaveLength(15)
    expect(all.hiddenShots).toBe(0)
    // 不传行数时仍是老行为（整表全画）
    expect(buildStoryboardGrid(shots, 3).cells).toHaveLength(15)
  })

  it('镜号排序稳定：同号按 id 兜底，不改原数组', () => {
    const input = [entry('b', 2), entry('a', 1), entry('c', 2)]
    const sorted = sortGridShots(input)
    expect(sorted.map(item => item.shot.id)).toEqual(['a', 'b', 'c'])
    expect(input.map(item => item.shot.id)).toEqual(['b', 'a', 'c'])
  })

  it('单格产物优先当前 take，没有 take 才回落到任务/画布产物', () => {
    const fallback = { s1: { path: '/outputs/task.mp4', kind: 'video' as const } }
    const plain = shot('s1', 1)
    expect(resolveGridMedia(plain, fallback)?.path).toBe('/outputs/task.mp4')

    const retaken = shot('s1', 1, {
      takes: [take('take-1', 'video', '/outputs/take-1.mp4'), take('take-2', 'image', '/outputs/take-2.png')],
      activeTakeId: 'take-1',
    })
    expect(resolveGridMedia(retaken, fallback)).toEqual({ path: '/outputs/take-1.mp4', kind: 'video' })

    // 空路径不算产物：宿主会拒空 assetPath，界面不该给破图
    const blank = shot('s1', 1, { takes: [take('take-1', 'video', '  ')] })
    expect(resolveGridMedia(blank, fallback)?.path).toBe('/outputs/task.mp4')
    expect(resolveGridMedia(shot('s9', 9), fallback)).toBeUndefined()
  })

  it('整表入轨按每镜 3 节点估算，超上限先拒绝', () => {
    expect(NODES_PER_SHOT).toBe(3)
    const ok = gridSyncGuard(4)
    expect(ok).toEqual({ ok: true, shots: 4, nodes: 12, limit: MAX_WORKFLOW_NODES })

    const limit = Math.floor(MAX_WORKFLOW_NODES / NODES_PER_SHOT)
    expect(gridSyncGuard(limit).ok).toBe(true)
    expect(gridSyncGuard(limit + 1)).toMatchObject({ ok: false, nodes: (limit + 1) * NODES_PER_SHOT })
    // 没镜头不是「超限」，但也不该放行
    expect(gridSyncGuard(0).ok).toBe(false)
  })

  it('审核统计只算当前集仍存在的镜头', () => {
    const shots = [entry('s1', 1), entry('s2', 2), entry('s3', 3)]
    const summary = gridReviewSummary(shots, { s1: 'approved', s2: 'rejected', gone: 'approved' })
    expect(summary).toEqual({ approved: 1, rejected: 1 })
    expect(gridReviewSummary([], { s1: 'approved' })).toEqual({ approved: 0, rejected: 0 })
  })
})
