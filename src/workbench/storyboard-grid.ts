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

/**
 * N-07：`shotId → 镜序号`（1-based）。给画布校验问题显示「镜 3」用。
 *
 * 序号取**排序后的位置**而不是 `shot.order` 原值——order 可能从 0 起、可能不连续，
 * 用户理解的「第几镜」是屏幕上的次序，不是内部排序键。空镜头列表返回空 Map，
 * 查不到的 shotId 由调用方退回原文案，不编造镜号。
 */
export function shotNumberById(shots: readonly GridShot[]): ReadonlyMap<string, number> {
  const map = new Map<string, number>()
  sortGridShots(shots).forEach((entry, index) => { map.set(entry.shot.id, index + 1) })
  return map
}
