/**
 * 分镜排序规则。
 *
 * 原先这份文件还含宫格故事板的排版、审核、入轨闸门等纯函数；宫格功能移除后，
 * 只剩画布节点重拍与时间轴检视器重拍共用的镜头排序口径：同镜号时用 id 兜底，
 * 保证每次渲染顺序稳定。
 */
import type { ShotRecord } from './episodes.ts'

/** 一个镜头：镜头记录 + 它所属分段（重生成时要带回分段 id）。 */
export interface GridShot {
  readonly shot: ShotRecord
  readonly segmentId: string
}

/** 按镜号排序：同号时用 id 兜底，保证每次渲染顺序稳定。 */
export function sortGridShots(shots: readonly GridShot[]): GridShot[] {
  return [...shots].sort((left, right) =>
    left.shot.order - right.shot.order || left.shot.id.localeCompare(right.shot.id))
}
