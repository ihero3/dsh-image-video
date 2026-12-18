/**
 * 工作台数据完整性巡检（Track A / A104）。
 */
import { describe, expect, it } from 'vitest'
import { inspectIntegrity } from '../src/workbench/integrity.ts'

const document = (overrides: Record<string, unknown> = {}) => ({
  projects: [{ id: 'prj-1' }],
  assets: [{ id: 'a1', projectId: 'prj-1', path: 'outputs/a.mp4' }],
  timelines: [{ id: 't1', projectId: 'prj-1', tracks: [{ id: 'v1', clips: [{ id: 'c1', assetPath: 'outputs/a.mp4' }] }] }],
  workflows: [{ id: 'w1', projectId: 'prj-1' }],
  resources: [{ id: 'r1', projectId: 'prj-1' }],
  resourceUsage: [{ resourceId: 'r1', projectId: 'prj-1' }],
  ...overrides,
} as never)

describe('inspectIntegrity (A104)', () => {
  it('reports a clean document as healthy', () => {
    const report = inspectIntegrity(document())
    expect(report.healthy).toBe(true)
    expect(report.counts).toEqual({ total: 0, dangling: 0, orphans: 0 })
  })

  it('finds dangling asset references, orphans and dangling usage', () => {
    const report = inspectIntegrity(document({
      timelines: [
        { id: 't1', projectId: 'prj-1', tracks: [{ id: 'v1', clips: [{ id: 'c1', assetPath: 'outputs/ghost.mp4' }] }] },
        { id: 't-orphan', projectId: 'prj-dead', tracks: [] },
      ],
      assets: [
        { id: 'a1', projectId: 'prj-1', path: 'outputs/a.mp4' },
        { id: 'a-orphan', projectId: 'prj-dead', path: 'outputs/zombie.mp4' },
      ],
      resourceUsage: [{ resourceId: 'r-missing', projectId: 'prj-1' }],
    }))
    expect(report.healthy).toBe(false)
    const kinds = report.issues.map(issue => issue.kind)
    expect(kinds).toContain('dangling-asset')
    expect(kinds).toContain('orphan-timeline')
    expect(kinds).toContain('orphan-asset')
    expect(kinds).toContain('dangling-resource-usage')
    expect(report.counts.dangling).toBe(2) // 悬空素材引用 + 悬空资源使用
    expect(report.counts.orphans).toBe(2) // 孤儿时间轴 + 孤儿素材
    // 详情要能指到具体记录
    expect(report.issues.find(issue => issue.kind === 'dangling-asset')?.id).toBe('c1')
  })
})

describe('inspectIntegrity 剧集层（D1/D6）', () => {
  /** 一集 / 一段 / 一组分镜的健康骨架。 */
  const episodeWith = (shots: ReadonlyArray<Record<string, unknown>>) => ({
    id: 'ep-1',
    projectId: 'prj-1',
    segments: [{ id: 'seg-1' }],
    storyboards: [{ id: 'sb-1', segmentId: 'seg-1', shots }],
  })

  it('healthy episode layer produces no issues', () => {
    const report = inspectIntegrity(document({
      episodes: [episodeWith([{ id: 'shot-1', refs: [{ kind: 'resource', id: 'r1', order: 1 }] }])],
      timelines: [{ id: 't1', projectId: 'prj-1', tracks: [{ id: 'v1', clips: [{ id: 'c1', assetPath: 'outputs/a.mp4', shotId: 'shot-1' }] }] }],
      workflows: [{ id: 'w1', projectId: 'prj-1', nodes: [{ id: 'n1', params: { shotId: 'shot-1' } }] }],
    }))
    expect(report.healthy).toBe(true)
    expect(report.counts).toEqual({ total: 0, dangling: 0, orphans: 0 })
  })

  it('reports dangling shot refs (resource and asset)', () => {
    const report = inspectIntegrity(document({
      episodes: [episodeWith([
        { id: 'shot-a', refs: [{ kind: 'resource', id: 'r-missing', order: 1 }] },
        { id: 'shot-b', refs: [{ kind: 'asset', id: 'a-missing', order: 1 }] },
      ])],
    }))
    const refs = report.issues.filter(issue => issue.kind === 'dangling-shot-ref')
    expect(refs).toHaveLength(2)
    expect(refs.map(issue => issue.id)).toEqual(['shot-a', 'shot-b'])
    expect(report.counts.dangling).toBe(2)
  })

  it('reports dangling clip.shotId and node.params.shotId', () => {
    const report = inspectIntegrity(document({
      episodes: [episodeWith([{ id: 'shot-ok', refs: [] }])],
      timelines: [{ id: 't1', projectId: 'prj-1', tracks: [{ id: 'v1', clips: [
        { id: 'c1', assetPath: 'outputs/a.mp4', shotId: 'shot-gone' },
        { id: 'c2', assetPath: 'outputs/a.mp4' },
      ] }] }],
      workflows: [{ id: 'w1', projectId: 'prj-1', nodes: [
        { id: 'n1', params: { shotId: 'shot-gone' } },
        { id: 'n2', params: { shotId: '   ' } },
        { id: 'n3', params: {} },
      ] }],
    }))
    const kinds = report.issues.map(issue => issue.kind)
    expect(kinds).toContain('dangling-clip-shot')
    expect(kinds).toContain('dangling-node-shot')
    expect(report.issues.filter(issue => issue.kind === 'dangling-clip-shot').map(issue => issue.id)).toEqual(['c1'])
    expect(report.issues.filter(issue => issue.kind === 'dangling-node-shot').map(issue => issue.id)).toEqual(['n1'])
  })

  it('reports a storyboard whose segment was deleted', () => {
    const report = inspectIntegrity(document({
      episodes: [{
        id: 'ep-1', projectId: 'prj-1',
        segments: [{ id: 'seg-1' }],
        storyboards: [{ id: 'sb-orphan', segmentId: 'seg-deleted', shots: [] }],
      }],
    }))
    expect(report.issues.map(issue => issue.kind)).toContain('orphan-storyboard')
    expect(report.counts.orphans).toBe(1)
  })

  it('skips episode-layer checks entirely when episodes is absent', () => {
    // 旧文档/片段没有剧集层：即便片段带 shotId 也不能凭空判成悬空。
    const report = inspectIntegrity(document({
      timelines: [{ id: 't1', projectId: 'prj-1', tracks: [{ id: 'v1', clips: [
        { id: 'c1', assetPath: 'outputs/a.mp4', shotId: 'shot-old' },
      ] }] }],
      workflows: [{ id: 'w1', projectId: 'prj-1', nodes: [{ id: 'n1', params: { shotId: 'shot-old' } }] }],
    }))
    expect(report.healthy).toBe(true)
    expect(report.counts).toEqual({ total: 0, dangling: 0, orphans: 0 })
  })
})
