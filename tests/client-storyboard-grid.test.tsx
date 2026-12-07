// @vitest-environment jsdom
/**
 * `P1-2` 宫格故事板的客户端行为：排版、单格产物、审核标记、单格重生成与整表入轨闸门。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi } from './client-fake-api.ts'
import type { EpisodeRecord, SegmentRecord, ShotRecord, StoryboardRecord } from '../src/workbench/episodes.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

afterEach(cleanup)

const STAMP = '2026-12-04T00:00:00.000Z'

function project(): Record<string, unknown> {
  return { schemaVersion: 1, id: 'prj-1', name: '测试剧', createdAt: STAMP, updatedAt: STAMP }
}

function shot(id: string, order: number, extra: Partial<ShotRecord> = {}): ShotRecord {
  return {
    id, order, durationSec: 4, imagePrompt: `图 ${order}`, videoPrompt: `视频 ${order}`,
    refs: [], shotSize: '中景', ...extra,
  }
}

function episode(shots: readonly ShotRecord[]): EpisodeRecord {
  const segment: SegmentRecord = {
    schemaVersion: 1, id: 'seg-1', episodeId: 'ep-1', order: 1, durationSec: 16,
    promptText: '开场', refs: [],
  }
  const storyboard: StoryboardRecord = {
    schemaVersion: 1, id: 'sb-1', episodeId: 'ep-1', segmentId: segment.id, shots: [...shots], updatedAt: STAMP,
  }
  return {
    schemaVersion: 1, id: 'ep-1', projectId: 'prj-1', no: 1, title: '第1集',
    script: { text: '', updatedAt: STAMP }, segments: [segment], storyboards: [storyboard],
    resourceRefs: [], assetRefs: [], createdAt: STAMP, updatedAt: STAMP,
  }
}

function timeline(): TimelineRecord {
  return {
    schemaVersion: 1, id: 'tml-1', projectId: 'prj-1', name: '成片', frameRate: 30,
    tracks: [
      { id: 'track-video', kind: 'video', clips: [] },
      { id: 'track-audio', kind: 'audio', clips: [] },
      { id: 'track-subtitle', kind: 'subtitle', clips: [] },
    ],
    burnSubtitles: true, createdAt: STAMP, updatedAt: STAMP,
  }
}

/** 打开工作台并切到「剧本 → 宫格预演」。 */
async function openGrid(host: ReturnType<typeof fakeApi>) {
  host.projects.push(project() as never)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
  const tab = await waitFor(() => {
    const element = view.container.querySelector('[data-script-tab="grid"]')
    if (element === null) throw new Error('宫格页签没出现')
    return element as HTMLElement
  })
  fireEvent.click(tab)
  await waitFor(() => { expect(view.container.querySelector('[data-storyboard-grid]')).toBeTruthy() })
  return { host, view }
}

describe('P1-2 宫格故事板', () => {
  it('4 镜排成 9 格（空格留白），单格显示镜号/景别/时长与产物', async () => {
    const host = fakeApi({
      episodes: [episode([
        shot('s1', 1, { takes: [{ id: 'take-1', kind: 'video', assetPath: '/outputs/s1.mp4', createdAt: STAMP }] }),
        shot('s2', 2),
        shot('s3', 3),
        shot('s4', 4),
      ])],
      timelines: [timeline()],
      assetProbe: () => ({ durationMs: 4000 }),
    })
    const { view } = await openGrid(host)
    expect(view.container.querySelectorAll('[data-grid-cell]')).toHaveLength(4)
    expect(view.container.querySelectorAll('[data-grid-cell-empty]')).toHaveLength(5)
    expect(view.container.querySelectorAll('[data-grid-cells="9"]')).toHaveLength(1)

    const first = view.container.querySelector('[data-grid-cell="s1"]') as HTMLElement
    expect(first.textContent).toContain('中景')
    expect(first.textContent).toContain('4s')
    // 有 take 的格子展示 take 产物，没产物的格子如实写「未生成」
    expect(view.container.querySelector('[data-grid-cell="s1"] video')?.getAttribute('src')).toContain('s1.mp4')
    expect(view.container.querySelector('[data-grid-cell="s2"]')?.getAttribute('data-grid-media')).toBe('none')

    // 5×5 只换列数，不丢镜头
    fireEvent.click(view.container.querySelector('[data-grid-column="5"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-grid-cell]')).toHaveLength(4)
      expect(view.container.querySelectorAll('[data-grid-cell-empty]')).toHaveLength(21)
    })
  })

  it('通过 / 打回可切换，摘要数字跟着变（再点一次取消）', async () => {
    const host = fakeApi({ episodes: [episode([shot('s1', 1), shot('s2', 2)])], timelines: [timeline()] })
    const { view } = await openGrid(host)
    const summary = (): string => view.container.querySelector('[data-grid-summary]')?.textContent ?? ''
    expect(summary()).toBe(en.gridSummary.replace('{n}', '2').replace('{a}', '0').replace('{r}', '0'))

    fireEvent.click(view.container.querySelector('[data-grid-approve="s1"]') as HTMLElement)
    await waitFor(() => { expect(summary()).toContain(en.gridSummary.replace('{n}', '2').replace('{a}', '1').replace('{r}', '0')) })
    expect(view.container.querySelector('[data-grid-cell="s1"]')?.getAttribute('data-grid-review')).toBe('approved')

    fireEvent.click(view.container.querySelector('[data-grid-reject="s2"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-grid-cell="s2"]')?.getAttribute('data-grid-review')).toBe('rejected') })

    // 同一按钮再点一次 = 取消，不会卡在「只能二选一」
    fireEvent.click(view.container.querySelector('[data-grid-approve="s1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-grid-cell="s1"]')?.getAttribute('data-grid-review')).toBeNull() })
  })

  it('分段渲染：先画一个方阵，点「显示更多」再展开余下的镜', async () => {
    const shots = Array.from({ length: 13 }, (_, index) => shot(`s${index + 1}`, index + 1))
    const host = fakeApi({ episodes: [episode(shots)], timelines: [timeline()] })
    const { view } = await openGrid(host)
    expect(view.container.querySelectorAll('[data-grid-cell]')).toHaveLength(9)
    expect(view.container.querySelector('[data-grid-show-more]')).toBeTruthy()
    expect(view.container.querySelector('[data-grid-truncated]')?.getAttribute('data-grid-truncated')).toBe('4')

    fireEvent.click(view.container.querySelector('[data-grid-show-more]') as HTMLElement)
    // 5 行 × 3 列 = 15 格，其中 13 格有镜、2 格留白
    await waitFor(() => { expect(view.container.querySelectorAll('[data-grid-cell]')).toHaveLength(13) })
    expect(view.container.querySelectorAll('[data-grid-cell-empty]')).toHaveLength(2)
    expect(view.container.querySelector('[data-grid-show-more]')).toBeNull()
  })

  it('单格重生成只提交这一镜，其他格不动', async () => {
    const host = fakeApi({
      episodes: [episode([shot('s1', 1), shot('s2', 2), shot('s3', 3)])],
      timelines: [timeline()],
    })
    const { view } = await openGrid(host)
    fireEvent.click(view.container.querySelector('[data-grid-regenerate="s2"][data-grid-regenerate-mode="image"]') as HTMLElement)

    await waitFor(() => { expect(host.generatePayloads).toHaveLength(1) })
    expect(host.generatePayloads[0]).toMatchObject({
      mediaMode: 'image', prompt: '图 2', shotId: 's2', episodeId: 'ep-1', segmentId: 'seg-1',
    })
    // 图片同步返回后登记成 take：这一格立刻有图，其余两镜仍是「未生成」
    await waitFor(() => {
      expect(view.container.querySelector('[data-grid-cell="s2"]')?.getAttribute('data-grid-media')).toBe('image')
    })
    expect(view.container.querySelector('[data-grid-cell="s1"]')?.getAttribute('data-grid-media')).toBe('none')
    expect(view.container.querySelector('[data-grid-cell="s3"]')?.getAttribute('data-grid-media')).toBe('none')
    const saved = host.episodes[0]?.storyboards[0]?.shots.find(item => item.id === 's2')
    expect(saved?.takes).toHaveLength(1)
    expect(saved?.activeTakeId).toBe(saved?.takes?.[0]?.id)
  })

  it('单格重拍也带引用参考图（与分镜卡按钮同口径）', async () => {
    const host = fakeApi({
      episodes: [episode([shot('s1', 1, { refs: [{ kind: 'resource', id: 'res-role', order: 1 }] })])],
      timelines: [timeline()],
    })
    host.resources.push({
      schemaVersion: 5, id: 'res-role', projectId: 'prj-1', kind: 'role', name: '林夏', scope: 'project',
      assetPaths: ['/outputs/lin.png'], createdAt: STAMP, updatedAt: STAMP,
    } as never)
    const { view } = await openGrid(host)
    fireEvent.click(view.container.querySelector('[data-grid-regenerate="s1"][data-grid-regenerate-mode="image"]') as HTMLElement)
    await waitFor(() => { expect(host.generatePayloads).toHaveLength(1) })
    expect(host.generatePayloads[0]?.images).toEqual(['/outputs/lin.png'])
  })

  it('单格重拍也拼入资源描述（与分镜卡按钮同口径）', async () => {
    const host = fakeApi({
      episodes: [episode([shot('s1', 1, {
        imagePrompt: '林夏登场',
        refs: [{ kind: 'resource', id: 'res-role', order: 1 }],
      })])],
      timelines: [timeline()],
    })
    host.resources.push({
      schemaVersion: 5, id: 'res-role', projectId: 'prj-1', kind: 'role', name: '林夏', scope: 'project',
      note: '红衣长发', createdAt: STAMP, updatedAt: STAMP,
    } as never)
    const { view } = await openGrid(host)
    fireEvent.click(view.container.querySelector('[data-grid-regenerate="s1"][data-grid-regenerate-mode="image"]') as HTMLElement)
    await waitFor(() => { expect(host.generatePayloads).toHaveLength(1) })
    expect(host.generatePayloads[0]?.prompt).toBe('林夏登场\nrole「林夏」：红衣长发')
  })

  it('整表入轨按镜号补齐视频轨，重复点击不堆副本', async () => {
    const host = fakeApi({
      episodes: [episode([
        shot('s2', 2, { takes: [{ id: 'take-2', kind: 'video', assetPath: '/outputs/s2.mp4', createdAt: STAMP }] }),
        shot('s1', 1, { takes: [{ id: 'take-1', kind: 'video', assetPath: '/outputs/s1.mp4', createdAt: STAMP }] }),
      ])],
      timelines: [timeline()],
      assetProbe: () => ({ durationMs: 4000 }),
    })
    const { view } = await openGrid(host)
    fireEvent.click(view.container.querySelector('[data-grid-sync]') as HTMLElement)
    await waitFor(() => { expect(host.timelines[0]?.tracks[0]?.clips).toHaveLength(2) })
    // 顺序按镜号而不是数组顺序
    expect(host.timelines[0]!.tracks[0]!.clips.map(clip => clip.shotId)).toEqual(['s1', 's2'])

    fireEvent.click(view.container.querySelector('[data-grid-sync]') as HTMLElement)
    await waitFor(() => { expect(host.calls.filter(name => name === 'timelines/save').length).toBe(1) })
    expect(host.timelines[0]!.tracks[0]!.clips).toHaveLength(2)
  })

  it('镜头数超过画布节点上限时拒绝入轨并说明原因', async () => {
    const many = Array.from({ length: 70 }, (_, index) => shot(`s${index + 1}`, index + 1))
    const host = fakeApi({ episodes: [episode(many)], timelines: [timeline()] })
    const { view } = await openGrid(host)
    fireEvent.click(view.container.querySelector('[data-grid-sync]') as HTMLElement)
    const alert = await waitFor(() => {
      const element = view.container.querySelector('.iv-notice--error')
      if (element === null) throw new Error('超限提示没出现')
      return element as HTMLElement
    })
    expect(alert.textContent).toContain('70')
    expect(alert.textContent).toContain('210')
    // 拒绝就是不落库：不能先写一半再报错
    expect(host.calls.filter(name => name === 'timelines/save')).toHaveLength(0)
    expect(host.timelines[0]!.tracks[0]!.clips).toHaveLength(0)
  })
})
