/**
 * 画布 → 剧本的反向字段回写（双向同步的回程）。
 *
 * 口径：只改「已存在镜头」的结构化字段，绝不新增/删除镜头、不换顺序、不碰分段与剧集结构。
 * 定位键是分镜同步时写进节点的 `shotId`；一镜一分镜节点后，storyboard 节点是字段的语义来源，
 * image/video 两个生成节点各带一份回写副本。先收 storyboard 的字段，再用生成节点的副本覆盖，
 * 合并时以**非空值 / 后写优先**，谁在画布上被改过就落到剧本。
 *
 * 这是纯函数：宿主拿到画布图与现行分镜，算出回写后的分镜数组；落库仍由 store 做。
 * @module dsh-image-video/workbench/shot-fields-sync
 */

import type { ShotRecord, StoryboardRecord } from './episodes.ts'
import { composeStoryboardPrompt } from './storyboard-prompt.ts'
import type { WorkflowNode, WorkflowRecord } from './workflow.ts'

/** 允许从画布回写的分镜字段（秒数只在 video 节点上有；其余两个节点都带）。 */
export const REVERSIBLE_SHOT_FIELDS = [
  'finalPrompt', 'shotSize', 'lighting', 'dialogue', 'sound', 'camera',
] as const
export type ReversibleShotField = typeof REVERSIBLE_SHOT_FIELDS[number]

/** 一个镜头的回写补丁：值来自画布，空串表示"画布上是空的"（仍按非空优先合并）。 */
export interface ShotFieldPatch {
  finalPrompt?: string
  shotSize?: string
  lighting?: string
  dialogue?: string
  sound?: string
  camera?: string
  durationSec?: number
}

/**
 * 从一张工作流图里抽出按 shotId 归集的字段补丁。
 *
 * 只认分镜同步出来的 image/video 节点（有非空 `shotId`）；手工节点没有 shotId 就被忽略，
 * 免得把不相干的生成节点误写成某个镜头。同 shot 的两个节点字段冲突时，非空值优先。
 * @param workflow - 要回写的画布图。
 * @returns shotId → 字段补丁。
 */
export function collectShotFieldPatches(workflow: WorkflowRecord): Map<string, ShotFieldPatch> {
  const patches = new Map<string, ShotFieldPatch>()
  // storyboard 是一镜的完整语义，先收它的字段作为基础；最终提示词取合成结果而不是某个输入。
  // 手工加进来、没有配对生成节点的 storyboard 也据此可回写。
  for (const node of workflow.nodes) {
    if (node.kind !== 'storyboard') continue
    const shotId = typeof node.params.shotId === 'string' ? node.params.shotId.trim() : ''
    if (shotId === '') continue
    const next: ShotFieldPatch = { ...(patches.get(shotId) ?? {}) }
    for (const field of REVERSIBLE_SHOT_FIELDS) {
      if (field === 'finalPrompt') continue
      const value = node.params[field]
      if (typeof value === 'string') next[field] = value
    }
    const composed = composeStoryboardPrompt(node.params)
    if (composed !== '') next.finalPrompt = composed
    const duration = node.params.duration
    if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) next.durationSec = duration
    patches.set(shotId, next)
  }
  for (const node of workflow.nodes) {
    if (node.kind !== 'image-generate' && node.kind !== 'video-generate') continue
    const shotId = typeof node.params.shotId === 'string' ? node.params.shotId.trim() : ''
    if (shotId === '') continue
    const prev = patches.get(shotId) ?? {}
    const next: ShotFieldPatch = { ...prev }
    for (const field of REVERSIBLE_SHOT_FIELDS) {
      const value = node.params[field]
      if (typeof value !== 'string') continue
      const existing = next[field]
      // 后写覆盖：一镜的 image/video 两节点各带一份副本，客户端编辑时同步两边；
      // 若两边因旧数据不一致，以靠后的 video 节点为准（秒数与运镜都落在它上面）。
      if (existing === undefined || value.trim() !== '') next[field] = value
    }
    const duration = node.params.duration
    if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0 && next.durationSec === undefined) {
      next.durationSec = duration
    }
    patches.set(shotId, next)
  }
  return patches
}

/**
 * 把补丁合并进分镜数组：只改命中的镜头字段，缺字段保持原值，顺序与 id 不变。
 * @param storyboards - 现行分镜组（按集）。
 * @param patches - shotId → 字段补丁。
 * @returns 回写后的分镜组（只返回有实际变化的分镜组，未命中不产生新对象）。
 */
export function applyShotFieldPatches(
  storyboards: readonly StoryboardRecord[],
  patches: ReadonlyMap<string, ShotFieldPatch>,
): StoryboardRecord[] {
  if (patches.size === 0) return [...storyboards]
  return storyboards.map(storyboard => {
    let changed = false
    const shots = storyboard.shots.map(shot => {
      const patch = patches.get(shot.id)
      if (patch === undefined) return shot
      const merged = mergeShot(shot, patch)
      if (merged === shot) return shot
      changed = true
      return merged
    })
    return changed ? { ...storyboard, shots } : storyboard
  })
}

/** 合并单个镜头的补丁；字段值相同就返回原对象，避免无谓写盘。 */
function mergeShot(shot: ShotRecord, patch: ShotFieldPatch): ShotRecord {
  const mutable: Record<string, unknown> = { ...shot }
  let changed = false
  for (const field of REVERSIBLE_SHOT_FIELDS) {
    const value = patch[field]
    if (value === undefined) continue
    if (mutable[field] === value) continue
    mutable[field] = value
    changed = true
  }
  if (patch.durationSec !== undefined && patch.durationSec !== mutable.durationSec) {
    mutable.durationSec = patch.durationSec
    changed = true
  }
  return changed ? mutable as unknown as ShotRecord : shot
}

/** 供测试/诊断：一个节点是否携带可回写的分镜字段。 */
export function hasShotFields(node: WorkflowNode): boolean {
  return typeof node.params.shotId === 'string' && node.params.shotId.trim() !== ''
}
