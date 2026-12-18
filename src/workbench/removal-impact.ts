/**
 * 删除影响统计 + 同名剧集分组（P2 资产安全的领域逻辑）。
 *
 * 纯函数、零 IO：客户端在删除二次确认条里显示「将连带删除多少分镜 / 素材」，
 * 并在剧集下拉旁提示同名剧集。数字一律来自传入的记录，不猜、不取整、不夸大。
 *
 * @module dsh-image-video/workbench/removal-impact
 */
import type { ProjectRecord, AssetRecord } from './records.ts'
import type { EpisodeRecord } from './episodes.ts'
import { episodeWorkflowId } from './storyboard-workflow.ts'

/** 参与删除影响统计的工作流记录（只需 id 与归属项目）。 */
type WorkflowLike = { readonly id: string; readonly projectId?: string }

/** 一集的删除影响（用户可见的口径）。 */
export interface EpisodeRemovalImpact {
  readonly segments: number
  readonly shots: number
  readonly refs: number
  /** 一并删除的、id 为 `wfl-ep-<集id>` 的固定工作流张数。 */
  readonly workflows: number
}

/** 一个剧集的删除影响（跨该项目的所有集 + 已登记素材）。 */
export interface ProjectRemovalImpact extends EpisodeRemovalImpact {
  readonly episodes: number
  readonly assets: number
}

/** 一集的分段 / 分镜 / 引用数量。 */
export function episodeRemovalImpact(
  episode: EpisodeRecord,
  workflows: readonly WorkflowLike[] = [],
): EpisodeRemovalImpact {
  const shots = episode.storyboards.reduce((total, storyboard) => total + storyboard.shots.length, 0)
  const fixedId = episodeWorkflowId(episode.id)
  return {
    segments: episode.segments.length,
    shots,
    refs: episode.resourceRefs.length + episode.assetRefs.length,
    workflows: new Set(workflows.filter(workflow => workflow.id === fixedId).map(workflow => workflow.id)).size,
  }
}

/**
 * 一个项目的删除影响。
 * @param projectId - 目标项目 id。
 * @param episodes - 全部集（跨项目；函数自己按 projectId 过滤）。
 * @param assets - 全部素材（跨项目；函数自己按 projectId 过滤）。
 * @param workflows - 全部工作流（跨项目；项目删除会清掉该项目所有工作流，按 projectId 过滤）。
 */
export function projectRemovalImpact(
  projectId: string,
  episodes: readonly EpisodeRecord[],
  assets: readonly AssetRecord[],
  workflows: readonly WorkflowLike[] = [],
): ProjectRemovalImpact {
  const scoped = episodes.filter(episode => episode.projectId === projectId)
  let segments = 0
  let shots = 0
  let refs = 0
  for (const episode of scoped) {
    const impact = episodeRemovalImpact(episode)
    segments += impact.segments
    shots += impact.shots
    refs += impact.refs
  }
  return {
    episodes: scoped.length,
    segments,
    shots,
    refs,
    // 与 store.removeProject 对齐：清掉项目下所有工作流，不止逐集固定 id。
    workflows: new Set(workflows.filter(workflow => workflow.projectId === projectId).map(workflow => workflow.id)).size,
    assets: assets.filter(asset => asset.projectId === projectId).length,
  }
}

/** 一组同名剧集（按 trim 后的 name 严格相等分组，保留首次出现顺序）。 */
export interface DuplicateSeriesGroup {
  readonly name: string
  readonly projects: readonly ProjectRecord[]
}

/**
 * 找出重名的剧集组（同名 >= 2）。空名不参与（新建时未命名的草稿不算重复）。
 */
export function duplicateSeriesGroups(projects: readonly ProjectRecord[]): readonly DuplicateSeriesGroup[] {
  const byName = new Map<string, ProjectRecord[]>()
  const order: string[] = []
  for (const project of projects) {
    const name = project.name.trim()
    if (name === '') continue
    let list = byName.get(name)
    if (list === undefined) {
      list = []
      byName.set(name, list)
      order.push(name)
    }
    list.push(project)
  }
  return order
    .map(name => ({ name, projects: byName.get(name)! }))
    .filter(group => group.projects.length >= 2)
}

/** 重名剧集涉及的「多余」项目 id（每组保留第一个，其余都是待合并删除的）。 */
export function duplicateSeriesLoserIds(groups: readonly DuplicateSeriesGroup[]): ReadonlySet<string> {
  const losers = new Set<string>()
  for (const group of groups) {
    for (const project of group.projects.slice(1)) losers.add(project.id)
  }
  return losers
}
