/**
 * 客户端读回 / 生成结果的分镜字段兜底。
 *
 * 钉住用户现场问题：旧宿主落库的镜头六字段是 null，界面属性框全空。
 * 客户端在读集、拆段、剧生成、拆镜四条入口把字段补齐，并回填到宿主。
 */
import { describe, expect, it } from 'vitest'
import { createWorkbenchApi } from '../src/client/api.ts'
import { withShotFieldFallback as clientFallback } from '../src/client/shot-fields.ts'
import { withShotFieldFallback as workbenchFallback } from '../src/workbench/episodes.ts'
import type { EpisodeRecord, StoryboardRecord } from '../src/workbench/episodes.ts'
import { withBackgroundJobs } from './background-rpc.ts'

interface Call { endpoint: string, payload: Record<string, unknown> }

function makeStoryboard(id = 'sb-1'): StoryboardRecord {
  return {
    schemaVersion: 2,
    id,
    episodeId: 'ep-1',
    segmentId: 'seg-1',
    shots: [{
      id: 'shot-1', order: 1, durationSec: 5,
      imagePrompt: '雨夜街头', videoPrompt: '缓慢推镜', refs: [],
      shotSize: null, lighting: null, dialogue: null, sound: null, camera: null, finalPrompt: null,
    }] as unknown as StoryboardRecord['shots'],
    updatedAt: '2026-12-02T00:00:00.000Z',
  }
}

function makeEpisode(): EpisodeRecord {
  return {
    schemaVersion: 2,
    id: 'ep-1', projectId: 'prj-1', no: 0, title: '第0集',
    script: { text: '剧本', updatedAt: '2026-12-02T00:00:00.000Z' },
    segments: [], storyboards: [makeStoryboard()], resourceRefs: [], assetRefs: [],
    createdAt: '2026-12-02T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z',
  }
}

function fakeApi(overrides: (endpoint: string, payload: Record<string, unknown>) => unknown = () => undefined) {
  const calls: Call[] = []
  const api = createWorkbenchApi({
    rpc: {
      call: withBackgroundJobs(async (_channel: string, endpoint: string, payload: Record<string, unknown>) => {
        calls.push({ endpoint, payload })
        const custom = overrides(endpoint, payload)
        if (custom !== undefined) return custom
        if (endpoint === 'episodes/get') return { ok: true, value: { episode: makeEpisode() } }
        if (endpoint === 'episodes/list') return { ok: true, value: { episodes: [makeEpisode()] } }
        if (endpoint === 'episodes/split') {
          return { ok: true, value: { episode: makeEpisode(), created: [] } }
        }
        if (endpoint === 'episodes/generate') return { ok: true, value: { episodes: [makeEpisode()] } }
        if (endpoint === 'storyboard/plan') {
          return { ok: true, value: { shots: makeStoryboard().shots, referencedResourceIds: [] } }
        }
        if (endpoint === 'storyboards/save') return { ok: true, value: { storyboard: makeStoryboard() } }
        return { ok: true, value: {} }
      }),
    },
  } as never)
  return { api, calls }
}

describe('客户端分镜字段兜底', () => {
  it('读回来的 null 字段被补成可用值', async () => {
    const { api } = fakeApi()
    const episode = await api.getEpisode('ep-1')
    const shot = episode.storyboards[0]!.shots[0]!
    expect(shot.shotSize).toBe('中景')
    expect(shot.lighting).toBe('光影统一')
    expect(shot.camera).toBe('镜头运动克制，画面连贯')
    expect(shot.finalPrompt).toContain('景别：中景')
  })

  it('拆段后把补齐的字段写回宿主，工作流才拿得到提示词', async () => {
    const { api, calls } = fakeApi()
    await api.splitEpisode({ episodeId: 'ep-1', script: '剧本' })
    const save = calls.find(call => call.endpoint === 'storyboards/save')
    expect(save).toBeDefined()
    const shots = (save!.payload as { shots: Array<{ shotSize: string, finalPrompt: string }> }).shots
    expect(shots[0]!.shotSize).toBe('中景')
    expect(shots[0]!.finalPrompt).toContain('视频提示词：缓慢推镜')
  })

  it('剧生成后同样回填，且字段齐全时不重复写回', async () => {
    const { api, calls } = fakeApi((endpoint) => {
      if (endpoint === 'episodes/generate') {
        const episode = makeEpisode()
        const shot = episode.storyboards[0]!.shots[0]! as Record<string, unknown>
        shot.shotSize = '全景'
        shot.lighting = '暖光'
        shot.camera = '固定机位'
        shot.finalPrompt = '已生成'
        // 新兜底会从提示词推断 sound/trajectory；显式给值才算真正齐全，不该写回
        shot.sound = '环境音'
        shot.trajectory = '无'
        return { ok: true, value: { episodes: [episode] } }
      }
      return undefined
    })
    await api.generateEpisodes({ projectId: 'prj-1', script: '剧本' })
    expect(calls.some(call => call.endpoint === 'storyboards/save')).toBe(false)
  })

  it('客户端与数据层的兜底口径一致（对拍，防两边漂移）', () => {
    const shot = {
      shotSize: '', lighting: null, dialogue: '走吧', sound: undefined,
      camera: '   ', imagePrompt: '雨夜', videoPrompt: '推镜', finalPrompt: null,
    } as unknown as Parameters<typeof clientFallback>[0]
    expect(clientFallback(shot)).toEqual(workbenchFallback(shot))
  })

  it('storyboard/plan 返回缺字段镜头时也补齐', async () => {
    const { api } = fakeApi()
    const plan = await api.planStoryboard({ projectId: 'prj-1', script: '雨夜街头' })
    expect(plan.shots[0]!.shotSize).toBe('中景')
    expect(plan.shots[0]!.finalPrompt).toContain('分镜提示词：雨夜街头')
  })
})
