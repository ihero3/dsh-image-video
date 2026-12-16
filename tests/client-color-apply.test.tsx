// @vitest-environment jsdom
/**
 * 整集调色套用（`F-65`）的客户端通道：套用、确认覆盖、整集清除、空操作提示。
 *
 * 纯函数口径由 `tests/color-apply.test.ts` 钉住；这里只验用户看得见的：
 * ① 没覆盖就当场套用并报条数；② 会覆盖时先确认（可取消）；③ 清除会真的删字段；
 * ④ 没得套 / 没得清时如实说，按钮不静默。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { cleanup, clientProps, fakeApi, render } from './client-fake-api.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

afterEach(cleanup)

const STAMP = '2026-12-16T00:00:00.000Z'

function timeline(secondColor?: { preset: 'warm' | 'cool' }): TimelineRecord {
  return {
    schemaVersion: 1, id: 'tml-1', projectId: 'prj-1', name: '整集调色', frameRate: 30,
    tracks: [{
      id: 'v1', kind: 'video',
      clips: [
        { id: 'c1', assetPath: 'a.mp4', startMs: 0, durationMs: 2000, color: { preset: 'warm' } },
        {
          id: 'c2', assetPath: 'b.mp4', startMs: 2000, durationMs: 2000,
          ...secondColor === undefined ? {} : { color: secondColor },
        },
      ],
    }],
    burnSubtitles: false, createdAt: STAMP, updatedAt: STAMP,
  }
}

async function openTimeline(record: TimelineRecord) {
  const host = fakeApi({ timelines: [record] })
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '整集调色',
    createdAt: STAMP, updatedAt: STAMP,
  } as never)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
  await waitFor(() => { expect(view.container.querySelector('[data-timeline-color-apply-episode="true"]')).toBeTruthy() })
  const clips = () => host.timelines[0]!.tracks.find(track => track.kind === 'video')!.clips
  const click = (selector: string): void => {
    const element = view.container.querySelector(selector) as HTMLElement | null
    if (element === null) throw new Error(`missing ${selector}`)
    fireEvent.click(element)
  }
  const notice = () => view.container.querySelector('.iv-notice')?.textContent ?? ''
  return { host, view, clips, click, notice }
}

describe('整集调色套用（客户端）', () => {
  it('没覆盖时当场套用，并报出真改了几条', async () => {
    const { clips, click, notice } = await openTimeline(timeline())
    click('[data-timeline-color-apply-episode="true"]')
    await waitFor(() => {
      expect(clips().map(clip => clip.color?.preset)).toEqual(['warm', 'warm'])
    })
    // 第一条本来就是这个档，只有第二条算改动
    expect(notice()).toContain('Applied the grade to 1 clip(s)')
    // 没覆盖就不该出现确认框
    expect(document.querySelector('[data-timeline-color-confirm="true"]')).toBeNull()
  })

  it('会覆盖已有调色时先确认：取消不动，确认后两条都统一', async () => {
    const { clips, click, notice, view } = await openTimeline(timeline({ preset: 'cool' }))
    click('[data-timeline-color-apply-episode="true"]')
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-color-confirm="true"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-timeline-color-confirm-text="true"]')?.textContent)
      .toContain('overwrites the grade on 1 clips')
    // 取消：文档不动
    click('[data-timeline-color-confirm-cancel="true"]')
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-color-confirm="true"]')).toBeNull() })
    expect(clips().map(clip => clip.color?.preset)).toEqual(['warm', 'cool'])

    // 再来一次并确认
    click('[data-timeline-color-apply-episode="true"]')
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-color-confirm="true"]')).toBeTruthy() })
    click('[data-timeline-color-confirm-apply="true"]')
    await waitFor(() => { expect(clips().map(clip => clip.color?.preset)).toEqual(['warm', 'warm']) })
    expect(notice()).toContain('Applied the grade to 1 clip(s)')
  })

  it('切换选中片段会让待确认作废（确认框不对着另一条片段）', async () => {
    const { clips, click, view } = await openTimeline(timeline({ preset: 'cool' }))
    click('[data-timeline-color-apply-episode="true"]')
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-color-confirm="true"]')).toBeTruthy() })
    // 选中第二条片段：确认框必须消失，且什么都没写
    click('[data-timeline-clip="c2"]')
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-color-confirm="true"]')).toBeNull() })
    expect(clips().map(clip => clip.color?.preset)).toEqual(['warm', 'cool'])
  })

  it('整集套用留一次撤销：点撤销后回到改前，撤销入口消失', async () => {
    const { clips, click, view } = await openTimeline(timeline({ preset: 'cool' }))
    click('[data-timeline-color-apply-episode="true"]')
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-color-confirm-apply="true"]')).toBeTruthy() })
    click('[data-timeline-color-confirm-apply="true"]')
    await waitFor(() => { expect(clips().map(clip => clip.color?.preset)).toEqual(['warm', 'warm']) })

    const undo = view.container.querySelector('[data-timeline-color-undo-button="true"]') as HTMLButtonElement | null
    expect(undo).toBeTruthy()
    fireEvent.click(undo!)
    await waitFor(() => { expect(clips().map(clip => clip.color?.preset)).toEqual(['warm', 'cool']) })
    expect(view.container.querySelector('[data-timeline-color-undo="true"]')).toBeNull()
  })

  it('清除整集调色：确认后字段真的被删掉，不是留空对象', async () => {
    const { clips, click, notice } = await openTimeline(timeline({ preset: 'cool' }))
    click('[data-timeline-color-clear-episode="true"]')
    await waitFor(() => { expect(document.querySelector('[data-timeline-color-confirm-apply="true"]')).toBeTruthy() })
    click('[data-timeline-color-confirm-apply="true"]')
    await waitFor(() => { expect(clips().every(clip => !('color' in clip))).toBe(true) })
    expect(notice()).toContain('Cleared the grade on 2 clip(s)')
  })

  it('没调色时「套用」按钮不可点；整集没有调色时清除如实提示', async () => {
    const bare: TimelineRecord = {
      ...timeline(),
      tracks: [{
        id: 'v1', kind: 'video',
        clips: [{ id: 'c1', assetPath: 'a.mp4', startMs: 0, durationMs: 2000 }],
      }],
    }
    const { view, click, notice } = await openTimeline(bare)
    const apply = view.container.querySelector('[data-timeline-color-apply-episode="true"]') as HTMLButtonElement
    expect(apply.disabled).toBe(true)
    click('[data-timeline-color-clear-episode="true"]')
    await waitFor(() => { expect(notice()).toContain('No clip in this episode has a grade') })
  })
})
