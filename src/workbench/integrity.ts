/**
 * 工作台数据完整性巡检（Track A / A104）。
 *
 * 场景：工作台文档里有多种交叉引用（时间轴片段→素材路径、资源使用→资源、素材/时间轴/工作流→项目，
 * 以及剧集层：分镜引用→资源/素材、时间轴片段与画布节点→镜头、分镜组→段）。
 * 长期使用 + 归档/导入之后可能出现**悬空引用**与**孤儿记录**——界面会显示空占位或"找不到"。
 * 这里只**报告**，不修复（修复属于用户决策）。
 *
 * 剧集层检查（D1/D6）是可选节：文档没有 `episodes` 时整节跳过，旧文档/片段不会被误报。
 */

/** 一条完整性问题。 */
export interface IntegrityIssue {
  readonly kind:
    | 'dangling-asset'
    | 'orphan-asset'
    | 'orphan-timeline'
    | 'orphan-workflow'
    | 'orphan-resource'
    | 'dangling-resource-usage'
    /** 剧集层（D1）：分镜引用了不存在的资源/素材。 */
    | 'dangling-shot-ref'
    /** 剧集层（D6）：时间轴片段的 shotId 指向已删镜头。 */
    | 'dangling-clip-shot'
    /** 剧集层（D6）：画布节点的 params.shotId 指向已删镜头。 */
    | 'dangling-node-shot'
    /** 剧集层：分镜组的 segmentId 在本集找不到对应段。 */
    | 'orphan-storyboard'
  /** 出问题的记录 id（片段 / 素材 / 时间轴 / 工作流 / 资源 / 使用记录 / 镜头 / 分镜组）。 */
  readonly id: string
  readonly projectId?: string
  readonly detail: string
}

export interface IntegrityReport {
  readonly healthy: boolean
  readonly counts: { readonly total: number; readonly dangling: number; readonly orphans: number }
  readonly issues: readonly IntegrityIssue[]
}

interface DocumentLike {
  readonly projects: ReadonlyArray<{ id: string }>
  readonly assets: ReadonlyArray<{ id: string; projectId: string; path: string }>
  readonly timelines: ReadonlyArray<{
    readonly id: string
    readonly projectId: string
    readonly tracks: ReadonlyArray<{
      readonly id: string
      readonly clips: ReadonlyArray<{ readonly id: string; readonly assetPath?: string; readonly shotId?: string }>
    }>
  }>
  readonly workflows?: ReadonlyArray<{
    readonly id: string
    readonly projectId?: string
    readonly nodes?: ReadonlyArray<{ readonly id: string; readonly params?: Readonly<Record<string, unknown>> }>
  }>
  readonly resources?: ReadonlyArray<{ id: string; projectId?: string }>
  readonly resourceUsage?: ReadonlyArray<{ resourceId?: string; projectId?: string }>
  /** 剧集层：缺省时整节跳过，避免把没有剧集数据的旧文档误报成悬空。 */
  readonly episodes?: ReadonlyArray<{
    readonly id: string
    readonly projectId: string
    readonly segments?: ReadonlyArray<{ readonly id: string; readonly storyboardId?: string }>
    readonly storyboards?: ReadonlyArray<{
      readonly id: string
      readonly segmentId?: string
      readonly shots?: ReadonlyArray<{
        readonly id: string
        readonly refs?: ReadonlyArray<{ readonly kind: 'resource' | 'asset'; readonly id: string }>
      }>
    }>
  }>
}

/**
 * 巡检文档完整性。
 * @param document - 工作台文档（或其片段）。
 * @returns 报告（healthy = 没有问题）。
 */
export function inspectIntegrity(document: DocumentLike): IntegrityReport {
  const projectIds = new Set(document.projects.map(project => project.id))
  const assetPathsByProject = new Map<string, Set<string>>()
  for (const asset of document.assets) {
    const set = assetPathsByProject.get(asset.projectId) ?? new Set<string>()
    set.add(asset.path)
    assetPathsByProject.set(asset.projectId, set)
  }
  const resourceIds = new Set((document.resources ?? []).map(resource => resource.id))
  const issues: IntegrityIssue[] = []

  // 1) 时间轴片段引用了本项目素材库里不存在的素材
  for (const timeline of document.timelines) {
    const known = assetPathsByProject.get(timeline.projectId) ?? new Set<string>()
    for (const track of timeline.tracks) {
      for (const clip of track.clips) {
        if (clip.assetPath === undefined || clip.assetPath === '') continue
        if (!known.has(clip.assetPath)) {
          issues.push({
            kind: 'dangling-asset', id: clip.id, projectId: timeline.projectId,
            detail: `时间轴 ${timeline.id} 的片段 ${clip.id} 引用了不在素材库的素材 ${clip.assetPath}`,
          })
        }
      }
    }
  }

  // 2) 孤儿记录：挂在已删项目上的素材/时间轴/工作流/资源
  const orphan = (kind: IntegrityIssue['kind'], record: { id: string; projectId?: string }) => {
    if (record.projectId === undefined || projectIds.has(record.projectId)) return
    issues.push({ kind, id: record.id, projectId: record.projectId, detail: `${record.id} 属于已不存在的项目 ${record.projectId}` })
  }
  for (const asset of document.assets) orphan('orphan-asset', asset)
  for (const timeline of document.timelines) orphan('orphan-timeline', timeline)
  for (const workflow of document.workflows ?? []) orphan('orphan-workflow', workflow)
  for (const resource of document.resources ?? []) orphan('orphan-resource', resource)

  // 3) 资源使用记录指向不存在的资源
  for (const usage of document.resourceUsage ?? []) {
    if (usage.resourceId === undefined || usage.resourceId === '') continue
    if (!resourceIds.has(usage.resourceId)) {
      issues.push({
        kind: 'dangling-resource-usage', id: usage.resourceId, ...usage.projectId === undefined ? {} : { projectId: usage.projectId },
        detail: `资源使用记录指向不存在的资源 ${usage.resourceId}`,
      })
    }
  }

  // 4) 剧集层（D1/D6）：分镜引用、镜头回链、孤儿分镜组。
  //    没有 episodes 就整节跳过——旧文档/片段不含剧集层，不能据此把片段误报成悬空。
  const episodes = document.episodes
  if (episodes !== undefined) {
    const assetIds = new Set(document.assets.map(asset => asset.id))
    /** 按项目归集所有镜头 id：片段/节点可以引用同项目任意一集。 */
    const shotIdsByProject = new Map<string, Set<string>>()

    for (const episode of episodes) {
      const segmentIds = new Set((episode.segments ?? []).map(segment => segment.id))
      let shotIds = shotIdsByProject.get(episode.projectId)
      if (shotIds === undefined) {
        shotIds = new Set<string>()
        shotIdsByProject.set(episode.projectId, shotIds)
      }
      for (const storyboard of episode.storyboards ?? []) {
        // 4a) 分镜组无对应段（删段后残留）
        if (storyboard.segmentId !== undefined && !segmentIds.has(storyboard.segmentId)) {
          issues.push({
            kind: 'orphan-storyboard', id: storyboard.id, projectId: episode.projectId,
            detail: `分镜组 ${storyboard.id} 的所属段 ${storyboard.segmentId} 在本集中不存在`,
          })
        }
        for (const shot of storyboard.shots ?? []) {
          shotIds.add(shot.id)
          // 4b) 分镜引用了不存在的资源/素材（与 resolveRefImages 的 missing 口径一致）
          for (const ref of shot.refs ?? []) {
            const known = ref.kind === 'resource' ? resourceIds.has(ref.id) : assetIds.has(ref.id)
            if (!known) {
              issues.push({
                kind: 'dangling-shot-ref', id: shot.id, projectId: episode.projectId,
                detail: `镜头 ${shot.id} 的引用 ${ref.kind}:${ref.id} 不存在`,
              })
            }
          }
        }
      }
    }

    // 5) D6：时间轴片段的 shotId 指向已删镜头（空值按「无」处理，同 TimelineClip 口径）
    for (const timeline of document.timelines) {
      const known = shotIdsByProject.get(timeline.projectId) ?? new Set<string>()
      for (const track of timeline.tracks) {
        for (const clip of track.clips) {
          if (clip.shotId === undefined || clip.shotId === '') continue
          if (!known.has(clip.shotId)) {
            issues.push({
              kind: 'dangling-clip-shot', id: clip.id, projectId: timeline.projectId,
              detail: `时间轴 ${timeline.id} 的片段 ${clip.id} 引用了不存在的镜头 ${clip.shotId}`,
            })
          }
        }
      }
    }

    // 6) D6：画布节点的 params.shotId 指向已删镜头（读取口径同 canvas-timeline.ts 的 pipelineShotId）
    for (const workflow of document.workflows ?? []) {
      if (workflow.projectId === undefined) continue
      const known = shotIdsByProject.get(workflow.projectId) ?? new Set<string>()
      for (const node of workflow.nodes ?? []) {
        const raw = node.params?.shotId
        const shotId = typeof raw === 'string' ? raw.trim() : ''
        if (shotId === '') continue
        if (!known.has(shotId)) {
          issues.push({
            kind: 'dangling-node-shot', id: node.id, projectId: workflow.projectId,
            detail: `工作流 ${workflow.id} 的节点 ${node.id} 引用了不存在的镜头 ${shotId}`,
          })
        }
      }
    }
  }

  // dangling = 「引用了不存在的对象」；orphans = 其余（挂在已删容器上的记录）。
  const danglingKinds: ReadonlySet<IntegrityIssue['kind']> = new Set<IntegrityIssue['kind']>([
    'dangling-asset', 'dangling-resource-usage', 'dangling-shot-ref', 'dangling-clip-shot', 'dangling-node-shot',
  ])
  const dangling = issues.filter(issue => danglingKinds.has(issue.kind)).length
  return {
    healthy: issues.length === 0,
    counts: { total: issues.length, dangling, orphans: issues.length - dangling },
    issues,
  }
}
