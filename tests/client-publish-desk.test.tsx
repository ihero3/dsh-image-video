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

describe('panePublish remote exits (P2-5.1b)', () => {
  const cloudProject = {
    id: 'pj_fake', clientKey: 'prj-1', name: '霓虹雨夜', role: 'owner', latestRevision: 3,
  }

  it('runs cloud library, review link and ratio slices with per-step state and shareable links', async () => {
    const { host, view } = await renderTimeline({
      signedIn: true, cloudProjects: [cloudProject],
      cloudMediaWebUrl: 'https://www.threevideo.com/projects/pj_fake',
      publishRenderImmediate: true, reviewImmediate: true,
    })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    const cloudExit = view.container.querySelector('[data-publish-exit="cloud-library"]') as HTMLInputElement
    const reviewExit = view.container.querySelector('[data-publish-exit="review-link"]') as HTMLInputElement
    await waitFor(() => { expect(cloudExit.disabled).toBe(false) })
    expect(reviewExit.disabled).toBe(false)
    expect((view.container.querySelector('[data-publish-run]') as HTMLButtonElement).textContent).toBe('Generate ready package')

    fireEvent.click(cloudExit)
    fireEvent.click(reviewExit)
    fireEvent.click(view.container.querySelector('[data-publish-slice="1:1"]') as HTMLElement)
    await waitFor(() => { expect((view.container.querySelector('[data-publish-run]') as HTMLButtonElement).textContent).toBe('Start publishing') })
    fireEvent.click(view.container.querySelector('[data-publish-run]') as HTMLButtonElement)

    await waitFor(() => {
      expect(view.container.querySelector('[data-publish-step="slices"][data-publish-step-status="succeeded"]')).toBeTruthy()
    })
    expect(host.calls).toContain('projects/cloud-media-upload')
    expect(host.calls).toContain('review/export')
    expect(host.calls).toContain('review/upload')
    expect(host.calls).toContain('timelines/render-ratios')
    expect(host.ratioPayloads.some(payload => payload.ratios.join(',') === '1:1')).toBe(true)
    expect(view.container.querySelector('[data-publish-record-copy-cloud]')).toBeTruthy()
    expect(view.container.querySelector('[data-publish-record-copy-review]')).toBeTruthy()
    expect(view.container.querySelector('[data-publish-record-status]')?.getAttribute('data-publish-record-status')).toBe('succeeded')

    // 幂等提示：同一版本再次点发布只提示、不阻断
    fireEvent.click(view.container.querySelector('[data-publish-run]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelector('[data-publish-dedupe]')).toBeTruthy() }, { timeout: 3000 })
    expect((view.container.querySelector('[data-publish-run]') as HTMLButtonElement).disabled).toBe(false)
  })

  it('isolates a network failure and reruns only that step without re-rendering', async () => {
    let failCloud = true
    const { host, view } = await renderTimeline({
      signedIn: true, cloudProjects: [cloudProject],
      publishRenderImmediate: true, reviewImmediate: true,
      uploadCloudMedia: async input => {
        if (failCloud) throw new Error('fetch failed ECONNREFUSED')
        return {
          id: 'md_ok', kind: 'video', fileName: 'ok.mp4', bytes: 1024,
          durationMs: 1000, width: 1080, height: 1920, revision: input.revision ?? 0,
          accountName: 'fake', createdAt: '2026-12-28T10:00:00.000Z',
        }
      },
    })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    const cloudExit = view.container.querySelector('[data-publish-exit="cloud-library"]') as HTMLInputElement
    await waitFor(() => { expect(cloudExit.disabled).toBe(false) })
    fireEvent.click(cloudExit)
    fireEvent.click(view.container.querySelector('[data-publish-slice="1:1"]') as HTMLElement)
    fireEvent.click(view.container.querySelector('[data-publish-run]') as HTMLButtonElement)

    await waitFor(() => {
      expect(view.container.querySelector('[data-publish-step="cloud"][data-publish-step-status="failed"]')).toBeTruthy()
    })
    expect(view.container.querySelector('[data-publish-step="cloud"]')?.getAttribute('data-publish-failure')).toBe('network')
    expect(view.container.querySelector('[data-publish-step="slices"][data-publish-step-status="succeeded"]')).toBeTruthy()
    // 整单归因 failed，但其它步骤照跑并各自成功（失败不连坐）
    expect(view.container.querySelector('[data-publish-record-status]')?.getAttribute('data-publish-record-status')).toBe('failed')
    const rendersBefore = host.calls.filter(call => call === 'timelines/render').length
    const uploadsBefore = host.calls.filter(call => call === 'projects/cloud-media-upload').length

    failCloud = false
    fireEvent.click(view.container.querySelector('[data-publish-record-steps]') as HTMLElement)
    fireEvent.click(view.container.querySelector('[data-publish-rerun="cloud"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-publish-step="cloud"][data-publish-step-status="succeeded"]')).toBeTruthy()
    })
    expect(host.calls.filter(call => call === 'projects/cloud-media-upload')).toHaveLength(uploadsBefore + 1)
    expect(host.calls.filter(call => call === 'timelines/render')).toHaveLength(rendersBefore)
  })

  it('falls back to the raw URL when clipboard copy fails', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(async () => { throw new Error('denied') }) }, configurable: true,
    })
    const url = 'https://www.threevideo.com/projects/pj_fake'
    const { view } = await renderTimeline({
      signedIn: true, cloudProjects: [cloudProject], cloudMediaWebUrl: url,
      publishRenderImmediate: true,
    })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    const cloudExit = view.container.querySelector('[data-publish-exit="cloud-library"]') as HTMLInputElement
    await waitFor(() => { expect(cloudExit.disabled).toBe(false) })
    fireEvent.click(cloudExit)
    fireEvent.click(view.container.querySelector('[data-publish-run]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelector('[data-publish-record-copy-cloud]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-publish-record-copy-cloud]') as HTMLElement)
    await waitFor(() => { expect(view.container.textContent).toContain(url) })
  })
})

describe('panePublish distribution ledger (P2-5.3)', () => {
  it('flags local compliance terms as suggestions and allows false-positive dismissal', async () => {
    const { view } = await renderTimeline({ publishRenderImmediate: true })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    fireEvent.change(view.container.querySelector('[data-publish-title]') as HTMLInputElement, { target: { value: '全网最低价' } })
    await waitFor(() => { expect(view.container.querySelector('[data-publish-check-code="compliance:全网最低"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-publish-compliance-version]')?.textContent).toContain('not authoritative')
    // 仅提示不阻断，原文不静默改
    expect((view.container.querySelector('[data-publish-run]') as HTMLButtonElement).disabled).toBe(false)
    expect((view.container.querySelector('[data-publish-title]') as HTMLInputElement).value).toBe('全网最低价')

    fireEvent.click(view.container.querySelector('[data-publish-ignore-compliance="全网最低"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-publish-check-code="compliance:全网最低"]')).toBeNull() })
    expect(view.container.querySelector('[data-publish-check-code="compliance:最"]')).toBeTruthy()
    fireEvent.click(view.container.querySelector('[data-publish-ignore-compliance="最"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-publish-check-code^="compliance:"]')).toBeNull() })
  })

  it('records sign-off, post link and manual metrics, then exports CSV/JSON', async () => {
    const blobs: Blob[] = []
    const originalCreate = URL.createObjectURL
    Object.defineProperty(URL, 'createObjectURL', {
      value: vi.fn((blob: Blob) => { blobs.push(blob); return 'blob:test' }), configurable: true,
    })
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true })
    try {
      const { view } = await renderTimeline({ publishRenderImmediate: true })
      fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
      fireEvent.click(view.container.querySelector('[data-publish-run]') as HTMLButtonElement)
      await waitFor(() => { expect(view.container.querySelector('[data-publish-records] li')).toBeTruthy() })

      fireEvent.change(view.container.querySelector('[data-publish-approval-reviewer]') as HTMLInputElement, { target: { value: '张三' } })
      fireEvent.change(view.container.querySelector('[data-publish-approval-note]') as HTMLInputElement, { target: { value: '素材已核对' } })
      fireEvent.click(view.container.querySelector('[data-publish-approval-save]') as HTMLElement)
      await waitFor(() => { expect(view.container.querySelector('[data-publish-record-approval]')?.textContent).toContain('张三') })

      fireEvent.change(view.container.querySelector('[data-publish-post-url]') as HTMLInputElement, { target: { value: 'https://www.douyin.com/video/123' } })
      fireEvent.change(view.container.querySelector('[data-publish-post-alias]') as HTMLInputElement, { target: { value: '主号' } })
      fireEvent.change(view.container.querySelector('[data-publish-metric-views]') as HTMLInputElement, { target: { value: '1200' } })
      fireEvent.change(view.container.querySelector('[data-publish-metric-likes]') as HTMLInputElement, { target: { value: '34' } })
      fireEvent.click(view.container.querySelector('[data-publish-post-save]') as HTMLElement)
      await waitFor(() => { expect(view.container.querySelector('[data-publish-record-open-post]')).toBeTruthy() })

      fireEvent.click(view.container.querySelector('[data-publish-export="csv"]') as HTMLElement)
      await waitFor(() => { expect(blobs.length).toBe(1) })
      expect(await blobs[0]!.text()).toContain('主号')
      expect(await blobs[0]!.text()).toContain('1200')
      fireEvent.click(view.container.querySelector('[data-publish-export="json"]') as HTMLElement)
      await waitFor(() => { expect(blobs.length).toBe(2) })
      expect(await blobs[1]!.text()).toContain('"accountAlias": "主号"')
    } finally {
      Object.defineProperty(URL, 'createObjectURL', { value: originalCreate, configurable: true })
    }
  })
})

describe('panePublish browser assist (P2-5.4)', () => {
  it('shows three read-only tool states and a copyable install guide', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const { host, view } = await renderTimeline({
      browserAssistStatus: { servicePresent: true, recommendation: 'no-provider' },
    })
    expect(host.calls).toContain('publish/browser-assist-status')
    expect(view.container.querySelector('[data-publish-assist-status]')?.getAttribute('data-publish-assist-recommendation')).toBe('no-provider')
    expect(view.container.querySelector('[data-publish-assist-guide]')).toBeTruthy()
    fireEvent.click(view.container.querySelector('[data-publish-assist-copy-guide]') as HTMLElement)
    await waitFor(() => { expect(writeText).toHaveBeenCalledWith(expect.stringContaining('remote-debugging-port=9223')) })

    fireEvent.click(view.container.querySelector('[data-publish-assist-recheck]') as HTMLElement)
    await waitFor(() => { expect(host.calls.filter(call => call === 'publish/browser-assist-status')).toHaveLength(2) })
  })

  it('gates auto-publish by platform policy and explicit authorization', async () => {
    const { host, view } = await renderTimeline({
      publishRenderImmediate: true,
      browserAssistStatus: { servicePresent: true, providerName: 'chrome-devtools-mcp', recommendation: 'ready' },
    })
    expect(view.container.querySelector('[data-publish-assist-status]')?.textContent).toContain('chrome-devtools-mcp')
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'xiaohongshu' } })
    const auto = view.container.querySelector('[data-publish-assist-mode="auto-publish"]') as HTMLInputElement
    expect(auto.disabled).toBe(true)

    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    expect(auto.disabled).toBe(false)
    fireEvent.click(auto)
    expect(view.container.querySelector('[data-publish-assist-confirm]')).toBeTruthy()
    fireEvent.click(view.container.querySelector('[data-publish-run]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelector('[data-publish-records] li')).toBeTruthy() })
    // 没勾确认条 → 仅预填
    const prefill = host.publishRecords?.find(record => record.platform === 'douyin')
    expect(prefill?.browserAssist?.mode).toBe('prefill-only')

    fireEvent.click(view.container.querySelector('[data-publish-assist-confirm]') as HTMLElement)
    fireEvent.click(view.container.querySelector('[data-publish-run]') as HTMLButtonElement)
    await waitFor(() => { expect(host.publishRecords?.some(record => record.browserAssist?.mode === 'auto-publish')).toBe(true) })
    const authorized = host.publishRecords?.find(record => record.browserAssist?.mode === 'auto-publish')
    expect(authorized?.browserAssist?.authorizedAt).toBeTruthy()
  })
})
