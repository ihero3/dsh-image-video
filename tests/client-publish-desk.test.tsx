// @vitest-environment jsdom
/**
 * `P2-5.1a` 发布工作台面板：精剪 ↔ 发布共享状态、旧草稿兼容、封面候选、四档检查、本地闭环。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

afterEach(cleanup)

async function renderTimeline(options: Parameters<typeof fakeApi>[0] = {}) {
  const host = fakeApi({
    assets: [{
      schemaVersion: 1, id: 'ast-v', projectId: 'prj-1', kind: 'video',
      path: '/tmp/outputs/clip.mp4', bytes: 1024, createdAt: '2026-10-16T00:00:00.000Z',
    }],
    ...options,
  })
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '霓虹雨夜',
    createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
  })
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
  await waitFor(() => { expect(view.container.querySelector('[data-timeline-lane="video"]')).toBeTruthy() })
  const picker = view.container.querySelector('[data-timeline-track="video"] select') as HTMLSelectElement
  fireEvent.change(picker, { target: { value: '/tmp/outputs/clip.mp4' } })
  fireEvent.click(view.container.querySelector('[data-timeline-track="video"] button[aria-label^="Add to track"]') as HTMLElement)
  await waitFor(() => { expect(view.container.querySelectorAll('[data-timeline-clip]')).toHaveLength(1) })
  return { host, view }
}

describe('panePublish (P2-5.1a)', () => {
  it('shares platform and export preset state with the timeline export bar (D1/D2)', async () => {
    const { view } = await renderTimeline()
    const desk = view.container.querySelector('[data-workbench-pane="panePublish"]')
    expect(desk?.getAttribute('data-dock-order')).toBe('1')
    const deskPlatform = view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement
    const timelinePlatform = view.container.querySelector('[data-timeline-publish-platform]') as HTMLSelectElement
    expect(deskPlatform).toBeTruthy()
    expect(timelinePlatform).toBeTruthy()

    fireEvent.change(deskPlatform, { target: { value: 'douyin' } })
    await waitFor(() => { expect(timelinePlatform.value).toBe('douyin') })
    expect((view.container.querySelector('[data-timeline-export-resolution]') as HTMLSelectElement).value).toBe('1080')
    expect(view.container.querySelector('[data-publish-export-spec]')?.textContent).toContain('1080×1920')

    // 精剪侧应用内置预设 → 发布面板规格同步
    const presetSelect = view.container.querySelector('[data-timeline-export-preset-select]') as HTMLSelectElement
    const bilibili = [...presetSelect.options].find(option => option.textContent?.includes('1920×1080'))
    expect(bilibili).toBeTruthy()
    fireEvent.change(presetSelect, { target: { value: bilibili!.value } })
    await waitFor(() => { expect(view.container.querySelector('[data-publish-export-spec]')?.textContent).toContain('1920×1080') })
    // 两侧锚点不撞：同名前缀只出现一次
    expect(view.container.querySelectorAll('[data-timeline-publish-platform]')).toHaveLength(1)
    expect(view.container.querySelectorAll('[data-publish-publish-platform]')).toHaveLength(1)
  })

  it('reads a legacy flat draft without losing copy, and picks a cover candidate', async () => {
    window.localStorage.setItem('image-video:timeline-publish:tl-1', JSON.stringify({
      platform: 'douyin', title: '旧草稿标题', description: '旧描述', tags: '雨夜 赛博', slices: [],
    }))
    const legacyTimeline: TimelineRecord = {
      schemaVersion: 1, id: 'tl-1', projectId: 'prj-1', name: '霓虹雨夜 成片', frameRate: 30,
      tracks: [
        { id: 'track-video', kind: 'video', clips: [] },
        { id: 'track-audio', kind: 'audio', clips: [] },
        { id: 'track-subtitle', kind: 'subtitle', clips: [] },
      ],
      burnSubtitles: false,
      createdAt: '2026-10-16T00:00:00.000Z', updatedAt: '2026-10-16T00:00:00.000Z',
    }
    const { view } = await renderTimeline({
      timelines: [legacyTimeline],
      coverCandidates: {
        frames: [
          { atMs: 500, url: '/outputs/cover-1.jpg', path: '/tmp/outputs/cover-1.jpg' },
          { atMs: 2000, url: '/outputs/cover-2.jpg', path: '/tmp/outputs/cover-2.jpg' },
        ],
        approximate: true,
      },
    })
    expect((view.container.querySelector('[data-publish-title]') as HTMLInputElement).value).toBe('旧草稿标题')
    expect((view.container.querySelector('[data-publish-tags]') as HTMLInputElement).value).toBe('雨夜 赛博')
    expect(view.container.querySelector('[data-publish-cover-frame="2000"]')).toBeTruthy()
    fireEvent.click(view.container.querySelector('[data-publish-cover-frame="2000"]') as HTMLElement)
    expect((view.container.querySelector('[data-publish-cover-at]') as HTMLInputElement).value).toBe('2000')
    expect(view.container.querySelector('[data-publish-readiness]')).toBeTruthy()
  })

  it('blocks on missing platform / over-limit copy, and offers a non-destructive suggestion', async () => {
    const { view } = await renderTimeline()
    const run = view.container.querySelector('[data-publish-run]') as HTMLButtonElement
    expect(run.disabled).toBe(true)
    expect(view.container.querySelector('[data-publish-check-tier="blocked"]')?.textContent).toContain('平台')

    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'xiaohongshu' } })
    fireEvent.change(view.container.querySelector('[data-publish-title]') as HTMLInputElement, { target: { value: '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯' } })
    await waitFor(() => { expect(view.container.querySelector('[data-publish-check-code="copy-title"]')).toBeTruthy() })
    // 超限不静默截断：输入框仍是原文，只给「采纳建议」（小红书标题上限 20 字）
    expect((view.container.querySelector('[data-publish-title]') as HTMLInputElement).value).toHaveLength(24)
    fireEvent.click(view.container.querySelector('[data-publish-adopt="copy-title"]') as HTMLElement)
    expect((view.container.querySelector('[data-publish-title]') as HTMLInputElement).value).toHaveLength(20)
  })

  it('runs the local loop: render + ready package + ledger, then opens studio and copies text', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const { host, view } = await renderTimeline({ publishRenderImmediate: true })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    fireEvent.change(view.container.querySelector('[data-publish-title]') as HTMLInputElement, { target: { value: '雨夜测试' } })
    fireEvent.change(view.container.querySelector('[data-publish-tags]') as HTMLInputElement, { target: { value: '科幻' } })
    const exits = [...view.container.querySelectorAll('[data-publish-exit]')] as HTMLInputElement[]
    expect(exits.map(input => input.disabled)).toEqual([false, false, true, true])

    fireEvent.click(view.container.querySelector('[data-publish-exit="ready-package"]') as HTMLInputElement)
    await waitFor(() => { expect((view.container.querySelector('[data-publish-run]') as HTMLButtonElement).disabled).toBe(false) })
    fireEvent.click(view.container.querySelector('[data-publish-run]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelector('[data-publish-records] li')).toBeTruthy() })
    expect(host.calls).toContain('timelines/render')
    expect(host.calls).toContain('publish/package')
    expect(host.calls).toContain('publish/record-save')
    expect(host.exportOptions()?.publish).toMatchObject({ platform: 'douyin', tags: ['科幻'], coverAtMs: 0 })

    fireEvent.click(view.container.querySelector('[data-publish-record-studio]') as HTMLElement)
    await waitFor(() => { expect(host.calls).toContain('publish/open-studio') })
    expect(writeText).toHaveBeenCalledWith('雨夜测试\n#科幻')

    fireEvent.click(view.container.querySelector('[data-publish-record-remove]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-publish-records]')).toBeNull() })
    expect(host.calls).toContain('publish/record-remove')
  })
})
