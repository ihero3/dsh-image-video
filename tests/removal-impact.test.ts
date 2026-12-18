import { describe, expect, it } from 'vitest'
import {
  duplicateSeriesGroups,
  duplicateSeriesLoserIds,
  episodeRemovalImpact,
  projectRemovalImpact,
} from '../src/workbench/removal-impact.ts'
import type { EpisodeRecord } from '../src/workbench/episodes.ts'
import type { ProjectRecord, AssetRecord } from '../src/workbench/records.ts'

const project = (id: string, name: string): ProjectRecord => ({
  schemaVersion: 1, id, name, createdAt: '', updatedAt: '',
})

const asset = (id: string, projectId: string): AssetRecord => ({
  schemaVersion: 1, id, projectId, kind: 'image', path: `/${id}`, bytes: 1, createdAt: '',
})

const episode = (id: string, projectId: string, shots: number, refs: number): EpisodeRecord => ({
  schemaVersion: 1, id, projectId, no: 1, title: id,
  script: {},
  segments: [{ id: `${id}-seg`, episodeId: id, order: 1, durationSec: 6, promptText: '', refs: [] }],
  storyboards: [{
    schemaVersion: 1, id: `${id}-sb`, episodeId: id, segmentId: `${id}-seg`, updatedAt: '',
    shots: Array.from({ length: shots }, (_, index) => ({
      id: `${id}-shot-${index}`, order: index, durationSec: 2, imagePrompt: '', videoPrompt: '', refs: [],
    })),
  }],
  resourceRefs: Array.from({ length: refs }, (_, index) => ({ kind: 'resource', id: `${id}-r${index}`, category: '' })) as EpisodeRecord['resourceRefs'],
  assetRefs: [],
  createdAt: '', updatedAt: '',
})

describe('episodeRemovalImpact', () => {
  it('统计分段 / 分镜 / 引用，缺字段按 0', () => {
    expect(episodeRemovalImpact(episode('e1', 'p1', 4, 2))).toEqual({ segments: 1, shots: 4, refs: 2, workflows: 0 })
  })

  it('只数本集固定 id 的工作流，别集/自建的都不算', () => {
    const workflows = [
      { id: 'wfl-ep-e1' }, { id: 'wfl-ep-e1' }, // 同一 id 重复出现仍只算一张
      { id: 'wfl-ep-e2' }, { id: 'wfl-custom' },
    ]
    expect(episodeRemovalImpact(episode('e1', 'p1', 1, 0), workflows).workflows).toBe(1)
    expect(episodeRemovalImpact(episode('e1', 'p1', 1, 0), []).workflows).toBe(0)
  })
})

describe('projectRemovalImpact', () => {
  const episodes = [episode('e1', 'p1', 4, 2), episode('e2', 'p1', 3, 1), episode('e3', 'p2', 9, 9)]
  const assets = [asset('a1', 'p1'), asset('a2', 'p1'), asset('a3', 'p2')]

  it('只统计目标项目的集与素材，不串项目', () => {
    expect(projectRemovalImpact('p1', episodes, assets)).toEqual({
      episodes: 2, segments: 2, shots: 7, refs: 3, workflows: 0, assets: 2,
    })
  })

  it('项目删除数清该项目所有工作流（含自建），按 projectId 过滤', () => {
    const workflows = [
      { id: 'wfl-ep-e1', projectId: 'p1' },
      { id: 'wfl-custom', projectId: 'p1' },
      { id: 'wfl-ep-e3', projectId: 'p2' },
    ]
    expect(projectRemovalImpact('p1', episodes, assets, workflows).workflows).toBe(2)
    expect(projectRemovalImpact('missing', episodes, assets, workflows).workflows).toBe(0)
  })

  it('空项目返回全 0', () => {
    expect(projectRemovalImpact('missing', episodes, assets)).toEqual({
      episodes: 0, segments: 0, shots: 0, refs: 0, workflows: 0, assets: 0,
    })
  })
})

describe('duplicateSeriesGroups / duplicateSeriesLoserIds', () => {
  it('按 trim 后的名字分组，保留首次出现顺序', () => {
    const projects = [
      project('1', 'DEMO · 霓虹雨夜'),
      project('2', '  单独剧集  '),
      project('3', 'DEMO · 霓虹雨夜'),
      project('4', '  单独剧集  '),
      project('5', 'DEMO · 霓虹雨夜'),
    ]
    const groups = duplicateSeriesGroups(projects)
    expect(groups.map(group => group.name)).toEqual(['DEMO · 霓虹雨夜', '单独剧集'])
    expect(groups[0]!.projects.map(p => p.id)).toEqual(['1', '3', '5'])
    expect([...duplicateSeriesLoserIds(groups)].sort()).toEqual(['3', '4', '5'])
  })

  it('空名不参与分组', () => {
    expect(duplicateSeriesGroups([project('1', '  '), project('2', '')])).toEqual([])
  })

  it('没有重名返回空', () => {
    expect(duplicateSeriesGroups([project('1', 'A'), project('2', 'B')])).toEqual([])
  })
})
