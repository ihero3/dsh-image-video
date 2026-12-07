/**
 * 宫格故事板（`P1-2`）的领域规则。
 *
 * 宫格本身是「把已有分镜排成联络表」，不产生新数据，因此这里全是纯函数：
 * 排版（几行几列、空格留白）、单格展示哪条产物、整表入轨前的节点数闸门、
 * 以及「通过 / 打回」的统计。UI 只负责把结果画出来。
 *
 * 口径：
 * - 默认 3×3；镜头多于一行时按列数往下长，**不裁镜头**（除格数上限外）；
 * - 单格产物优先取用户选中的 take（重拍后能切回），没有 take 才回落到任务/画布产物；
 * - 整表入轨前按画布节点上限（{@link MAX_WORKFLOW_NODES}）判断：每镜 3 节点，
 *   超限**先拒绝并说明**，与文档 8.6 同口径——不能让用户点了按钮才发现画布建不出来。
 */
import { MAX_WORKFLOW_NODES } from './workflow.ts'
import { activeShotTake } from './shot-takes.ts'
import type { ShotRecord } from './episodes.ts'

/** 宫格列数：只提供 3×3 与 5×5 两种联络表（剪映/LibTV 同款两档）。 */
export type GridColumns = 3 | 5

/** 可选的列数，顺序即界面顺序。 */
export const GRID_COLUMN_OPTIONS: readonly GridColumns[] = [3, 5]

/** 默认列数（3×3 是行业里最常见的故事板联络表）。 */
export const DEFAULT_GRID_COLUMNS: GridColumns = 3

/** 每镜在画布上的节点数：分镜 → 生图 → 生视频（`preview` 整集共用一个）。 */
export const NODES_PER_SHOT = 3

/**
 * 一次最多画多少格。
 *
 * 为什么不用 `VirtualList`：它是按行虚拟化的 `<ul>`，而宫格是二维布局，行高随列数变化。
 * 与其硬套，不如给一个上限——5 分钟片按 6s/镜约 50 镜，3 列也就 51 格，远低于上限；
 * 真超了就只画前面这些并在界面上如实说明，不假装全画了。
 */
export const MAX_GRID_CELLS = 120

/** 单格的审核态：通过 / 打回；没有记录即未审。 */
export type ShotReview = 'approved' | 'rejected'

/** 宫格里的一个镜头：镜头记录 + 它所属分段（重生成时要带回分段 id）。 */
export interface GridShot {
  readonly shot: ShotRecord
  readonly segmentId: string
}

/** 宫格的一格：`shot` 缺省就是留白格。 */
export interface GridCell {
  readonly index: number
  readonly shot?: GridShot
}

/** 一张排好的宫格。 */
export interface StoryboardGrid {
  readonly columns: GridColumns
  readonly rows: number
  readonly cells: readonly GridCell[]
  /** 因格数上限被隐藏的镜头数（0 = 全部展示）。 */
  readonly hiddenShots: number
}

/** 单格展示的媒体（路径 + 类型，与预览/时间轴同口径）。 */
export interface GridMedia {
  readonly path: string
  readonly kind: 'image' | 'video'
}

/** 按镜号排序：同号时用 id 兜底，保证每次渲染顺序稳定。 */
export function sortGridShots(shots: readonly GridShot[]): GridShot[] {
  return [...shots].sort((left, right) =>
    left.shot.order - right.shot.order || left.shot.id.localeCompare(right.shot.id))
}

/**
 * 把镜头排成宫格。
 *
 * 行数取 `max(列数, ceil(镜头数 / 列数))`：4 镜排 3 列得到 3 行 9 格（空格留白），
 * 这是文档验收里点名的形状；镜头变多时往下长，不会为了凑方阵把镜头塞掉。
 * @param shots - 已按镜号排序的镜头。
 * @param columns - 列数（3 或 5）。
 * @returns 排好的宫格（含被上限隐藏的镜头数）。
 */
export function buildStoryboardGrid(
  shots: readonly GridShot[],
  columns: GridColumns,
  /** 只显示前 N 行（P1-2 分段渲染）；缺省显示全部。行数按镜头算，空格留白仍占格。 */
  visibleRows?: number,
): StoryboardGrid {
  const rows = Math.max(columns, Math.ceil(shots.length / columns))
  const total = rows * columns
  const rowLimit = visibleRows === undefined ? MAX_GRID_CELLS : Math.max(1, Math.floor(visibleRows)) * columns
  const visible = Math.min(total, MAX_GRID_CELLS, rowLimit)
  const cells: GridCell[] = []
  for (let index = 0; index < visible; index += 1) {
    const entry = shots[index]
    cells.push(entry === undefined ? { index } : { index, shot: entry })
  }
  return {
    columns,
    rows: Math.ceil(visible / columns),
    cells,
    hiddenShots: Math.max(0, shots.length - visible),
  }
}

/** 整表入轨的闸门结果。 */
export interface GridSyncGuard {
  readonly ok: boolean
  readonly shots: number
  /** 预计要建的画布节点数（`shots × NODES_PER_SHOT`）。 */
  readonly nodes: number
  readonly limit: number
}

/**
 * 整表入轨前的节点数闸门。
 *
 * 入轨依赖「每镜一个视频节点」，所以先按 3 节点/镜估算；超过画布上限就不放行。
 * 空镜头列表也不算通过——那不是超限，是没东西可入（调用方给另一条文案）。
 * @param shotCount - 当前集的镜头数。
 * @returns 是否放行与预计节点数。
 */
export function gridSyncGuard(shotCount: number): GridSyncGuard {
  const nodes = Math.max(0, Math.trunc(shotCount)) * NODES_PER_SHOT
  return { ok: shotCount > 0 && nodes <= MAX_WORKFLOW_NODES, shots: shotCount, nodes, limit: MAX_WORKFLOW_NODES }
}

/**
 * 单格展示哪条产物。
 *
 * 优先当前 take（用户重拍后手动选过的那条），否则用调用方给的兜底（任务账本 / 画布产物里最新一条）。
 * 空路径按「没有产物」处理——宿主会拒空 `assetPath`，界面也不该给个破图。
 * @param shot - 镜头记录。
 * @param fallback - 按镜头 id 索引的兜底产物。
 * @returns 要展示的媒体，或 `undefined`（未生成）。
 */
export function resolveGridMedia(
  shot: ShotRecord,
  fallback: Readonly<Record<string, GridMedia | undefined>>,
): GridMedia | undefined {
  const take = activeShotTake(shot)
  if (take !== undefined && take.assetPath.trim() !== '') return { path: take.assetPath, kind: take.kind }
  return fallback[shot.id]
}

/** 审核统计。 */
export interface GridReviewSummary {
  readonly approved: number
  readonly rejected: number
}

/**
 * 统计通过 / 打回数。
 *
 * 只统计当前集里仍存在的镜头：删掉的镜头不该继续出现在计数里（快照是内存态，
 * 镜头一删就没人清理它的审核记录）。
 * @param shots - 当前集的镜头。
 * @param reviews - 按镜头 id 索引的审核态。
 * @returns 通过数与打回数。
 */
export function gridReviewSummary(
  shots: readonly GridShot[],
  reviews: Readonly<Record<string, ShotReview>>,
): GridReviewSummary {
  let approved = 0
  let rejected = 0
  for (const entry of shots) {
    const review = reviews[entry.shot.id]
    if (review === 'approved') approved += 1
    else if (review === 'rejected') rejected += 1
  }
  return { approved, rejected }
}
