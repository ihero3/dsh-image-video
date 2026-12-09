// @vitest-environment jsdom
/**
 * 剧本分区增强：分镜结构化字段、表格视图、最终提示词合成；单镜重拆入口已按需求移除（端点保留）。
 *
 * 新增能力全部是叠加视图：默认卡片视图与既有 data-* 契约不变。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import type { EpisodeRecord, SegmentRecord, ShotRecord, StoryboardRecord } from '../src/workbench/episodes.ts'
import type { AssetRecord, ResourceRecord } from '../src/workbench/records.ts'

afterEach(cleanup)

const STAMP = '2026-12-01T00:00:00.000Z'

function segment(): SegmentRecord {
  return {
    schemaVersion: 1, id: 'seg-1', episodeId: 'ep-1', order: 1, durationSec: 8,
    promptText: '雨夜街头，两人重逢', refs: [],
  }
}

function shot(id: string, order: number, extra: Partial<ShotRecord> = {}): ShotRecord {
  return {
    id, order, durationSec: 4,
    imagePrompt: `画面 ${order}`, videoPrompt: `运镜 ${order}`, refs: [], ...extra,
  }
}

function episode(storyboards: StoryboardRecord[]): EpisodeRecord {
  return {
    schemaVersion: 1, id: 'ep-1', projectId: 'prj-1', no: 1, title: '第1集',
    script: { text: '', updatedAt: STAMP },
    segments: [segment()], storyboards,
    resourceRefs: [], assetRefs: [],
    createdAt: STAMP, updatedAt: STAMP,
  }
}

async function renderWorkspace() {
  const storyboards: StoryboardRecord[] = [{
    schemaVersion: 1, id: 'sb-1', episodeId: 'ep-1', segmentId: 'seg-1', updatedAt: STAMP,
    shots: [
      shot('shot-1', 1, { shotSize: '中景', lighting: '冷蓝月光' }),
      shot('shot-2', 2),
    ],
  }]
  const host = fakeApi({ episodes: [episode(storyboards)], assets: [] as AssetRecord[] })
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '测试剧', createdAt: STAMP, updatedAt: STAMP,
  } as never)
  host.resources.push({
    schemaVersion: 1, id: 'res-1', projectId: 'prj-1', kind: 'role', name: '主角',
    scope: 'project', createdAt: STAMP, updatedAt: STAMP,
  } as ResourceRecord)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
  await waitFor(() => { expect(view.container.querySelector('[data-episode-workspace="ep-1"]')).toBeTruthy() })
  return { host, view }
}

describe('剧本分区 · 分镜表增强', () => {
  it('默认仍是卡片视图，分镜卡不再出现最终提示词与视频生成入口', async () => {
    const { view } = await renderWorkspace()
    expect(view.container.querySelector('[data-shot="shot-1"]')).toBeTruthy()
    expect(view.container.querySelector('[data-shot-table]')).toBeNull()
    expect(view.container.querySelector('[data-shot-compose-prompt="shot-1"]')).toBeNull()
    expect(view.container.querySelector('[data-shot-final-prompt="shot-1"]')).toBeNull()
    expect(view.container.querySelector('[data-shot-generate-video="shot-1"]')).toBeNull()
    // 上游数据端的核心入口改为逐秒提示词
    expect(view.container.querySelector('[data-shot-generate-frames="shot-1"]')).toBeTruthy()
    expect(view.container.querySelector('[data-shot-frames="shot-1"]')?.textContent).toContain(en.shotFramesLabel)
  })

  it('切到表格视图后可直接编辑景别；重拆本镜入口已移除', async () => {
    const { host, view } = await renderWorkspace()
    fireEvent.click(view.container.querySelector('[data-shot-view-toggle="table:seg-1"]') as HTMLButtonElement)
    const table = await waitFor(() => {
      const found = view.container.querySelector('[data-shot-table="seg-1"]')
      if (found === null) throw new Error('table view not rendered')
      return found as HTMLElement
    })
    expect(table.querySelector('[data-shot="shot-1"]')).toBeNull()
    expect(table.textContent).toContain(en.shotFieldShotSize)

    const size = table.querySelector('[data-shot-table-input="shotSize:shot-2"]') as HTMLInputElement
    fireEvent.change(size, { target: { value: '远景' } })
    fireEvent.blur(size)
    await waitFor(() => { expect(host.episodes[0]?.storyboards[0]?.shots[1]?.shotSize).toBe('远景') })

    expect(table.querySelector('[data-shot-table-compose="shot-2"]')).toBeNull()
    expect(table.querySelector('[data-shot-table-input="finalPrompt:shot-2"]')).toBeNull()
    // 用户要求移除「重拆本镜」按钮：端点与 LLM 模块保留，界面两处入口都不再出现。
    expect(table.querySelector('[data-shot-table-replan="shot-2"]')).toBeNull()
    expect(view.container.querySelector('[data-shot-replan="shot-2"]')).toBeNull()
    expect(host.calls).not.toContain('storyboard/replan')
    expect(host.episodes[0]?.storyboards[0]?.shots[1]?.imagePrompt).toBe('画面 2')
  })

  it('表格视图添加镜头沿用同一套时长联动', async () => {
    const { host, view } = await renderWorkspace()
    fireEvent.click(view.container.querySelector('[data-shot-view-toggle="table:seg-1"]') as HTMLButtonElement)
    const table = await waitFor(() => view.container.querySelector('[data-shot-table="seg-1"]') as HTMLElement)
    fireEvent.click(table.querySelector('[data-shot-table-add="seg-1"]') as HTMLButtonElement)
    await waitFor(() => { expect(host.episodes[0]?.storyboards[0]?.shots.length).toBe(3) })
    // 段时长保持 8 秒：新镜头从原段里重均分，不改变总时长
    expect(host.episodes[0]?.segments[0]?.durationSec).toBe(8)
    expect(host.episodes[0]?.storyboards[0]?.shots.reduce((sum, item) => sum + item.durationSec, 0)).toBe(8)
  })
})
