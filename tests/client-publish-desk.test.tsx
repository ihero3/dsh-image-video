// @vitest-environment jsdom
/**
 * `P2-5.1a` 发布工作台面板：精剪 ↔ 发布共享状态、旧草稿兼容、封面候选、四档检查、本地闭环。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en, zh } from '../src/client/locales.ts'
import type { OneClickPublishView } from '../src/client/api.ts'
import { buildPublishPlan, createPublishRecord } from '../src/workbench/publish-desk.ts'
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
    expect(desk?.getAttribute('data-dock-order')).toBe('11')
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
    expect(view.container.querySelector('[data-publish-compliance-version]')?.textContent).toContain('never block publishing')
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
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'generic' } })
    const auto = view.container.querySelector('[data-publish-assist-mode="auto-publish"]') as HTMLInputElement
    expect(auto.disabled).toBe(true)

    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'xiaohongshu' } })
    expect(auto.disabled).toBe(false)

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
    // 交接块随就绪包一起给宿主 Agent：授权时间、封面点、切片、检查结论都只读这一份
  })
})

describe('多平台批次（P2-5.2a）', () => {
  it('adds target platforms, edits per-platform overrides and resets back to master', async () => {
    const { view } = await renderTimeline({ publishRenderImmediate: true })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    fireEvent.change(view.container.querySelector('[data-publish-title="true"]') as HTMLInputElement, { target: { value: '母版标题' } })
    await waitFor(() => { expect(view.container.querySelector('[data-publish-title="true"]')).toBeTruthy() })

    const add = view.container.querySelector('[data-publish-target-add="true"]') as HTMLSelectElement
    expect(add).toBeTruthy()
    fireEvent.change(add, { target: { value: 'bilibili' } })
    await waitFor(() => { expect(view.container.querySelector('[data-publish-target-select="bilibili"]')).toBeTruthy() })

    // 默认沿用母版；勾选「单独编辑」后只改 B 站标题
    fireEvent.click(view.container.querySelector('[data-publish-target-use-master="true"]') as HTMLInputElement)
    fireEvent.change(view.container.querySelector('[data-publish-target-title="true"]') as HTMLInputElement, { target: { value: 'B站专属标题' } })
    await waitFor(() => {
      expect(view.container.querySelector('[data-publish-target-select="bilibili"]')?.textContent).toContain('✎')
    })
    expect((view.container.querySelector('[data-publish-title="true"]') as HTMLInputElement).value).toBe('母版标题')

    const draft = JSON.parse(window.localStorage.getItem(
      Object.keys(window.localStorage).find(key => key.startsWith('image-video:timeline-publish:'))!,
    )!)
    expect(draft.targets).toEqual(['douyin', 'bilibili'])
    expect(draft.overrides.bilibili).toMatchObject({ useMaster: false, title: 'B站专属标题' })

    // 回退母版：覆盖标记清除，文案仍回母版
    fireEvent.click(view.container.querySelector('[data-publish-target-reset="true"]') as HTMLButtonElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-publish-target-select="bilibili"]')?.textContent).not.toContain('✎')
    })
    const resetDraft = JSON.parse(window.localStorage.getItem(
      Object.keys(window.localStorage).find(key => key.startsWith('image-video:timeline-publish:'))!,
    )!)
    expect(resetDraft.overrides.bilibili.useMaster).toBe(true)
    expect(resetDraft.overrides.bilibili.title).toBe('B站专属标题') // 保留输入以便再编辑，但不再生效
  })

  it('renders each target platform with its own exact format and copy, without cross-platform coupling', async () => {
    const { host, view } = await renderTimeline({ publishRenderImmediate: true })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    fireEvent.change(view.container.querySelector('[data-publish-title="true"]') as HTMLInputElement, { target: { value: '母版标题' } })
    fireEvent.change(view.container.querySelector('[data-publish-target-add="true"]') as HTMLSelectElement, { target: { value: 'bilibili' } })
    await waitFor(() => { expect(view.container.querySelector('[data-publish-target-select="bilibili"]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-publish-target-use-master="true"]') as HTMLInputElement)
    fireEvent.change(view.container.querySelector('[data-publish-target-title="true"]') as HTMLInputElement, { target: { value: 'B站专属标题' } })

    fireEvent.click(view.container.querySelector('[data-publish-batch-run="true"]') as HTMLButtonElement)
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-publish-batch-row]')).toHaveLength(2)
      expect([...view.container.querySelectorAll('[data-publish-batch-row]')]
        .every(row => row.getAttribute('data-publish-batch-status') === 'succeeded')).toBe(true)
    })
    expect(host.renderRequests).toHaveLength(2)
    expect(host.renderRequests[0]?.options?.format).toMatchObject({ width: 1080, height: 1920, frameRate: 30 })
    expect(host.renderRequests[0]?.options?.publish).toMatchObject({ platform: 'douyin', title: '母版标题' })
    expect(host.renderRequests[1]?.options?.format).toMatchObject({ width: 1920, height: 1080, frameRate: 30 })
    expect(host.renderRequests[1]?.options?.publish).toMatchObject({ platform: 'bilibili', title: 'B站专属标题' })
    expect(host.publishRecords).toHaveLength(2)
    expect(new Set(host.publishRecords.map(record => record.dedupeKey)).size).toBe(2)
    // 账本「新的在前」：批次按 douyin → bilibili 串行落库
    expect(host.publishRecords.map(record => record.platform)).toEqual(['bilibili', 'douyin'])
  })

  it('cancels the remaining platforms when the current render is still running', async () => {
    const { host, view } = await renderTimeline({ publishRenderHang: true })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    fireEvent.change(view.container.querySelector('[data-publish-target-add="true"]') as HTMLSelectElement, { target: { value: 'channels' } })
    await waitFor(() => { expect(view.container.querySelector('[data-publish-target-select="channels"]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-publish-batch-run="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(host.renderRequests).toHaveLength(1) })
    fireEvent.click(view.container.querySelector('[data-publish-batch-cancel="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(host.calls).toContain('timelines/render-cancel') })
    // 取消后剩余平台不会开新渲染；批次行如实标记失败与原因
    await waitFor(() => {
      expect([...view.container.querySelectorAll('[data-publish-batch-row]')]
        .some(row => row.getAttribute('data-publish-batch-status') === 'failed')).toBe(true)
    })
    expect(host.renderRequests).toHaveLength(1)
  })
})

describe('多作品批量就绪包与有界重试（P2-5.2b）', () => {
  it('queues every timeline in the project, skips empty ones and builds a ready package per item', async () => {
    const stamp = '2026-10-16T00:00:00.000Z'
    const rows: TimelineRecord[] = [
      {
        schemaVersion: 1, id: 'tl-work-1', projectId: 'prj-1', name: '作品 A', frameRate: 30,
        tracks: [
          { id: 'v1', kind: 'video', clips: [] }, // renderTimeline 夹具会给第一条加一个片段
          { id: 'a1', kind: 'audio', clips: [] }, { id: 's1', kind: 'subtitle', clips: [] },
        ], createdAt: stamp, updatedAt: stamp,
      },
      {
        schemaVersion: 1, id: 'tl-work-2', projectId: 'prj-1', name: '空作品', frameRate: 30,
        tracks: [
          { id: 'v2', kind: 'video', clips: [] },
          { id: 'a2', kind: 'audio', clips: [] }, { id: 's2', kind: 'subtitle', clips: [] },
        ], createdAt: stamp, updatedAt: stamp,
      },
      {
        schemaVersion: 1, id: 'tl-work-3', projectId: 'prj-1', name: '作品 B', frameRate: 30,
        tracks: [
          { id: 'v3', kind: 'video', clips: [{ id: 'c3', startMs: 0, durationMs: 3000, assetPath: '/tmp/outputs/clip.mp4' }] },
          { id: 'a3', kind: 'audio', clips: [] }, { id: 's3', kind: 'subtitle', clips: [] },
        ], createdAt: stamp, updatedAt: stamp,
      },
    ]
    window.localStorage.setItem('image-video:timeline-publish:tl-work-1', JSON.stringify({
      platform: 'douyin', title: 'A 标题', tags: '雨夜',
    }))
    window.localStorage.setItem('image-video:timeline-publish:tl-work-3', JSON.stringify({
      platform: 'bilibili', title: 'B 标题', tags: '赛博',
    }))
    const { host, view } = await renderTimeline({ publishRenderImmediate: true, timelines: rows })
    fireEvent.click(view.container.querySelector('[data-publish-works-run="true"]') as HTMLButtonElement)
    await waitFor(() => {
      const rows = [...view.container.querySelectorAll('[data-publish-works-row]')]
      expect(rows).toHaveLength(3)
      expect(rows.every(row => row.getAttribute('data-publish-works-status') === 'succeeded'
        || row.getAttribute('data-publish-works-status') === 'skipped')).toBe(true)
    }, { timeout: 5000 })
    expect(view.container.querySelector('[data-publish-works-row="tl-work-2"]')?.getAttribute('data-publish-works-status')).toBe('skipped')
    expect(view.container.querySelector('[data-publish-works-row="tl-work-2"]')?.textContent).toContain(en.deskWorksEmpty)
    expect(host.renderRequests).toHaveLength(2)
    expect(host.renderRequests[0]?.options?.publish).toMatchObject({ platform: 'douyin', title: 'A 标题' })
    expect(host.renderRequests[1]?.options?.publish).toMatchObject({ platform: 'bilibili', title: 'B 标题' })
    expect(host.publishRecords).toHaveLength(2)
    expect(host.publishRecords.every(record => record.exits.includes('ready-package'))).toBe(true)
    expect(host.publishRecords.every(record => record.artifacts.packageDir !== undefined)).toBe(true)
  })

  it('retries network failures on cloud upload at most twice with backoff', async () => {
    let attempts = 0
    const host = fakeApi({
      assets: [{
        schemaVersion: 1, id: 'ast-v', projectId: 'prj-1', kind: 'video',
        path: '/tmp/outputs/成片-douyin.mp4', bytes: 4096, createdAt: '2026-10-16T00:00:00.000Z',
      }],
      signedIn: true,
      cloudProjects: [{ id: 'cp-1', clientKey: 'prj-1', name: '云端', latestRevision: 1, memberCount: 1 }] as never,
      publishRenderImmediate: true,
      outputs: [
        { name: 'shot.png', path: '/tmp/outputs/shot.png', kind: 'image', bytes: 2048, modifiedAt: '2026-10-14T10:00:00.000Z' },
        { name: '成片-douyin.mp4', path: '/tmp/outputs/成片-douyin.mp4', kind: 'video', bytes: 4096, modifiedAt: '2026-10-14T10:00:00.000Z' },
      ],
      uploadCloudMedia: async () => { attempts += 1; throw new Error('fetch failed: ECONNRESET') },
    })
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '霓虹雨夜',
      createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-lane="video"]')).toBeTruthy() })
    const picker = view.container.querySelector('[data-timeline-track="video"] select') as HTMLSelectElement
    fireEvent.change(picker, { target: { value: '/tmp/outputs/成片-douyin.mp4' } })
    fireEvent.click(view.container.querySelector('[data-timeline-track="video"] button[aria-label^="Add to track"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-timeline-clip]')).toHaveLength(1) })

    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    fireEvent.click(view.container.querySelector('[data-publish-exit="cloud-library"]') as HTMLInputElement)
    fireEvent.click(view.container.querySelector('[data-publish-run="true"]') as HTMLButtonElement)
    await waitFor(() => {
      expect(host.publishRecords[0]?.steps.find(step => step.key === 'cloud')?.status).toBe('failed')
    }, { timeout: 15000 })
    expect(attempts).toBe(3) // 首次 + 2 次有界重试
    expect(host.publishRecords[0]?.steps.find(step => step.key === 'cloud')?.failureReason).toBe('network')
    // 关掉开关后不再自动重试（同一份错误只打一次）
    let offAttempts = 0
    const offHost = fakeApi({
      assets: [{
        schemaVersion: 1, id: 'ast-v', projectId: 'prj-1', kind: 'video',
        path: '/tmp/outputs/成片-douyin.mp4', bytes: 4096, createdAt: '2026-10-16T00:00:00.000Z',
      }],
      signedIn: true,
      cloudProjects: [{ id: 'cp-1', clientKey: 'prj-1', name: '云端', latestRevision: 1, memberCount: 1 }] as never,
      publishRenderImmediate: true,
      outputs: [
        { name: '成片-douyin.mp4', path: '/tmp/outputs/成片-douyin.mp4', kind: 'video', bytes: 4096, modifiedAt: '2026-10-14T10:00:00.000Z' },
      ],
      uploadCloudMedia: async () => { offAttempts += 1; throw new Error('fetch failed: ECONNRESET') },
    })
    offHost.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '霓虹雨夜',
      createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
    })
    const offView = render(<Workbench {...clientProps({ api: offHost.api })} />)
    fireEvent.click(await within(offView.container).findByRole('button', { name: en.modeTimeline }))
    await waitFor(() => { expect(offView.container.querySelector('[data-timeline-lane="video"]')).toBeTruthy() })
    fireEvent.change(offView.container.querySelector('[data-timeline-track="video"] select') as HTMLSelectElement, { target: { value: '/tmp/outputs/成片-douyin.mp4' } })
    fireEvent.click(offView.container.querySelector('[data-timeline-track="video"] button[aria-label^="Add to track"]') as HTMLElement)
    await waitFor(() => { expect(offView.container.querySelectorAll('[data-timeline-clip]')).toHaveLength(1) })
    fireEvent.change(offView.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    fireEvent.click(offView.container.querySelector('[data-publish-exit="cloud-library"]') as HTMLInputElement)
    fireEvent.click(offView.container.querySelector('[data-publish-auto-retry="true"]') as HTMLInputElement)
    fireEvent.click(offView.container.querySelector('[data-publish-run="true"]') as HTMLButtonElement)
    await waitFor(() => {
      expect(offHost.publishRecords[0]?.steps.find(step => step.key === 'cloud')?.status).toBe('failed')
    }, { timeout: 5000 })
    expect(offAttempts).toBe(1)
  })
})

describe('宿主 Agent 交接块（P2-5.4）', () => {
  it('writes assist authorization, cover point and readiness into the ready package request', async () => {
    const packageRequests: Parameters<typeof fakeApi>[0]['publishPackageRequests'] = []
    const { host, view } = await renderTimeline({
      publishRenderImmediate: true,
      publishPackageRequests: packageRequests,
      browserAssistStatus: { servicePresent: true, providerName: 'chrome-devtools-mcp', recommendation: 'ready' },
    })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    fireEvent.change(view.container.querySelector('[data-publish-title]') as HTMLInputElement, { target: { value: '雨夜交接' } })
    fireEvent.click(view.container.querySelector('[data-publish-exit="ready-package"]') as HTMLInputElement)
    fireEvent.click(view.container.querySelector('[data-publish-assist-mode="auto-publish"]') as HTMLInputElement)
    fireEvent.click(view.container.querySelector('[data-publish-assist-confirm]') as HTMLElement)
    fireEvent.click(view.container.querySelector('[data-publish-run]') as HTMLButtonElement)
    await waitFor(() => { expect(packageRequests).toHaveLength(1) })
    const handoff = packageRequests[0]?.publishDesk
    const authorized = host.publishRecords[0]?.browserAssist
    expect(handoff).toMatchObject({
      coverAtMs: 0,
      slices: [],
      readiness: { required: expect.any(Array), recommended: expect.any(Array) },
      assist: { mode: 'auto-publish', authorizedAt: authorized?.authorizedAt, status: 'not-started' },
    })
    expect(authorized?.authorizedAt).toBeTruthy()
  })
})

describe('顶部「发布」tab（P2-5.5）', () => {
  it('renders a top-level Publish tab that shares platform, preset and draft with Timeline', async () => {
    const { view } = await renderTimeline({ publishRenderImmediate: true })
    const tab = screen.getByRole('button', { name: en.panePublish })
    expect(tab.getAttribute('aria-pressed')).toBe('false')
    // 精剪模式右侧栏是完整发布工作台：折叠头「发布」+ 台账小节「发布记录」
    expect(view.container.querySelector('[data-workbench-pane="panePublish"] [data-pane-toggle="publish"]')?.textContent)
      .toContain(en.panePublish)
    expect(view.container.querySelector('[data-workbench-pane="panePublish"] [data-publish-section="records"] .iv-desk-title')?.textContent)
      .toContain(en.deskRecords)
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'bilibili' } })
    fireEvent.change(view.container.querySelector('[data-publish-title]') as HTMLInputElement, { target: { value: '母版标题' } })

    fireEvent.click(tab)
    await waitFor(() => { expect(view.container.querySelector('[data-publish-tab="true"]')).toBeTruthy() })
    expect(tab.getAttribute('aria-pressed')).toBe('true')
    // 右侧栏「发布」模块只显示发布记录台账；完整发布工作台仅在主区 tab 一份
    expect(view.container.querySelectorAll('[data-publish-desk="true"]')).toHaveLength(2)
    expect(view.container.querySelectorAll('[data-publish-run="true"]')).toHaveLength(1)
    expect((view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement).value).toBe('bilibili')
    expect((view.container.querySelector('[data-publish-title]') as HTMLInputElement).value).toBe('母版标题')
    expect(view.container.querySelector('[data-workbench-pane="panePublish"]')?.className).not.toContain('iv-pane--folded')
    expect(view.container.querySelector('[data-workbench-pane="panePublish"] [data-publish-section="records"]')).toBeTruthy()
    expect(view.container.querySelector('[data-workbench-pane="panePublish"] [data-publish-section="hero"]')).toBeNull()
    // 发布 tab 下右侧栏折叠头直接叫「发布记录」，内部不再重复标题
    expect(view.container.querySelector('[data-workbench-pane="panePublish"] [data-pane-toggle="publish"]')?.textContent)
      .toContain(en.deskRecords)
    expect(view.container.querySelector('[data-workbench-pane="panePublish"] [data-publish-section="records"] .iv-desk-title')?.textContent)
      .not.toContain(en.deskRecords)

    // 在发布 tab 改标题与平台，切回精剪后共享草稿仍一致
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    fireEvent.change(view.container.querySelector('[data-publish-title]') as HTMLInputElement, { target: { value: '发布页标题' } })
    fireEvent.click(screen.getByRole('button', { name: en.modeTimeline }))
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-lane="video"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-workbench-pane="panePublish"] [data-pane-toggle="publish"]')?.textContent)
      .toContain(en.panePublish)
    expect((view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement).value).toBe('douyin')
    expect((view.container.querySelector('[data-publish-title]') as HTMLInputElement).value).toBe('发布页标题')
  })

  it('非时间轴模式下右侧栏发布模块只显示发布记录，点击标题可折叠/展开', async () => {
    const { view } = await renderTimeline()
    fireEvent.click(screen.getByRole('button', { name: en.modeScript }))
    await waitFor(() => { expect(screen.getByRole('button', { name: en.modeScript }).getAttribute('aria-pressed')).toBe('true') })
    const dock = view.container.querySelector('[data-workbench-pane="panePublish"]')
    expect(dock?.className).not.toContain('iv-pane--folded')
    expect(dock?.querySelector('[data-publish-section="records"]')).toBeTruthy()
    // 折叠头承担唯一「发布记录」标题，台账内不再重复
    expect(dock?.querySelector('[data-pane-toggle="publish"]')?.textContent).toContain(en.deskRecords)
    expect(dock?.querySelector('[data-publish-section="records"] .iv-desk-title')?.textContent).not.toContain(en.deskRecords)
    for (const section of ['hero', 'config', 'checks', 'execute']) {
      expect(dock?.querySelector(`[data-publish-section="${section}"]`)).toBeNull()
    }
    fireEvent.click(dock?.querySelector('[data-pane-toggle="publish"]') as HTMLElement)
    expect(dock?.className).toContain('iv-pane--folded')
    fireEvent.click(dock?.querySelector('[data-pane-toggle="publish"]') as HTMLElement)
    expect(dock?.className).not.toContain('iv-pane--folded')
  })

  it('can run the publish flow from the top-level tab', async () => {
    const { host, view } = await renderTimeline({ publishRenderImmediate: true })
    fireEvent.click(screen.getByRole('button', { name: en.panePublish }))
    await waitFor(() => { expect(view.container.querySelector('[data-publish-tab="true"]')).toBeTruthy() })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    fireEvent.change(view.container.querySelector('[data-publish-title]') as HTMLInputElement, { target: { value: '从发布 tab 生成' } })
    fireEvent.click(view.container.querySelector('[data-publish-run="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(host.publishRecords).toHaveLength(1) })
    expect(host.publishRecords[0]?.copy.title).toBe('从发布 tab 生成')
    expect(host.calls).toContain('timelines/render')
  })

  it('视频轨空时给出直达跳转，落到时间轴精剪的添加片段行且不擅自补素材', async () => {
    const emptyTimeline: TimelineRecord = {
      schemaVersion: 1, id: 'tl-empty', projectId: 'prj-1', name: '霓虹雨夜 成片', frameRate: 30,
      tracks: [
        { id: 'track-video', kind: 'video', clips: [] },
        { id: 'track-subtitle', kind: 'subtitle', clips: [
          { id: 'sub-1', startMs: 0, durationMs: 3000, text: '字幕在，画面还没加' },
        ] },
      ],
      burnSubtitles: false,
      createdAt: '2026-10-16T00:00:00.000Z', updatedAt: '2026-10-16T00:00:00.000Z',
    }
    const host = fakeApi({ timelines: [emptyTimeline] })
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '霓虹雨夜',
      createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    fireEvent.click(screen.getByRole('button', { name: en.panePublish }))
    await waitFor(() => { expect(view.container.querySelector('[data-publish-tab="true"]')).toBeTruthy() })
    const blocked = view.container.querySelector('[data-publish-check-code="no-video-clips"]')
    expect(blocked?.textContent).toContain('时间轴没有画面片段')
    const goto = blocked?.querySelector('[data-publish-goto-video-track="true"]') as HTMLButtonElement
    expect(goto?.textContent).toBe(en.deskGotoVideoTrack)

    fireEvent.click(goto)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: en.modeTimeline }).getAttribute('aria-pressed')).toBe('true')
      expect(view.container.querySelector('[data-timeline-track="video"]')?.className).toContain('iv-pane--flash')
    })
    const lane = view.container.querySelector('[data-timeline-track="video"]')
    expect(lane?.querySelector('select')).toBeTruthy()
    expect(lane?.querySelector('button[aria-label^="Add to track"]')).toBeTruthy()
    expect(lane?.querySelectorAll('[data-timeline-clip]')).toHaveLength(0)
  })

  it('hero 阻断明细同样带直达按钮，就绪卡标待渲染，一键发布禁用说明先产出成片', async () => {
    const emptyTimeline: TimelineRecord = {
      schemaVersion: 1, id: 'tl-empty', projectId: 'prj-1', name: '霓虹雨夜 成片', frameRate: 30,
      tracks: [
        { id: 'track-video', kind: 'video', clips: [] },
        { id: 'track-subtitle', kind: 'subtitle', clips: [
          { id: 'sub-1', startMs: 0, durationMs: 3000, text: '字幕在，画面还没加' },
        ] },
      ],
      burnSubtitles: false,
      createdAt: '2026-10-16T00:00:00.000Z', updatedAt: '2026-10-16T00:00:00.000Z',
    }
    const host = fakeApi({ timelines: [emptyTimeline] })
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '霓虹雨夜',
      createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    fireEvent.click(screen.getByRole('button', { name: en.panePublish }))
    await waitFor(() => { expect(view.container.querySelector('[data-publish-tab="true"]')).toBeTruthy() })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    await waitFor(() => { expect(view.container.querySelector('[data-publish-check-code="no-video-clips"]')).toBeTruthy() })

    fireEvent.click(view.container.querySelector('[data-publish-hero-status-toggle="true"]') as HTMLElement)
    const heroItem = view.container.querySelector('[data-publish-hero-attention-list="true"] [data-publish-attention-code="no-video-clips"]')
    expect(heroItem?.querySelector('[data-publish-goto-video-track="true"]')?.textContent).toBe(en.deskGotoVideoTrack)

    expect(view.container.querySelector('[data-publish-readiness="true"] summary')?.textContent).toContain(en.deskReadiness)
    for (const key of ['video', 'cover']) {
      const field = view.container.querySelector(`[data-publish-readiness-field="${key}"]`)
      expect(field?.textContent).toContain(en.deskFieldToRender)
      expect(field?.textContent).not.toContain(en.deskFieldFilled)
    }

    const oneClick = view.container.querySelector('[data-publish-one-click="true"]') as HTMLButtonElement
    expect(oneClick.disabled).toBe(true)
    expect(oneClick.getAttribute('title')).toContain(en.deskOneClickNeedPackage)
  })

  it('未选平台阻断给出直达发布配置的跳转', async () => {
    const { view } = await renderTimeline()
    fireEvent.click(screen.getByRole('button', { name: en.panePublish }))
    await waitFor(() => { expect(view.container.querySelector('[data-publish-tab="true"]')).toBeTruthy() })
    const check = view.container.querySelector('[data-publish-check-code="unknown-platform"]')
    expect(check).toBeTruthy()
    const goto = check?.querySelector('[data-publish-goto-publish-config="true"]') as HTMLButtonElement
    expect(goto?.textContent).toBe(en.deskGotoPublishConfig)
    fireEvent.click(goto)
    expect(view.container.querySelector('[data-publish-group="platform"]')?.className).toContain('iv-pane--flash')
  })
})

describe('一键发布进度条与停止（P2-5.7）', () => {
  it('运行中显示阶段百分比与停止按钮，点击后调用取消端点', async () => {
    const readyRecord = {
      ...createPublishRecord(buildPublishPlan({
        recordId: 'pub-ready', timeline: { id: 'tl-1', projectId: 'prj-1', name: '霓虹雨夜-成片', frameRate: 30, tracks: [] } as never,
        draft: { platform: 'douyin', title: '雨夜', description: '描述', tags: '' },
        spec: { width: 1080, height: 1920, frameRate: 30 },
        durationMs: 5000, estimatedBytes: 1024,
      })),
      projectId: 'prj-1', status: 'succeeded',
      artifacts: { outputPath: '/tmp/outputs/clip.mp4' },
      browserAssist: { mode: 'auto-publish', authorizedAt: '2026-12-29T00:00:00.000Z' },
    }
    let finishOneClick: ((result: OneClickPublishView) => void) | undefined
    const { host, view } = await renderTimeline({
      publishRecords: [readyRecord],
      browserAssistStatus: { servicePresent: true, providerName: 'chrome-devtools-mcp', recommendation: 'ready' },
      oneClickStatus: {
        jobId: 'cdp-fake', platform: 'douyin', phase: 'upload-verify', status: 'running',
        percent: 38, steps: [{ key: 'upload', status: 'ok', detail: '已提交文件' }],
        aborted: false, finished: false,
      },
      oneClickPublish: async input => await new Promise<OneClickPublishView>(resolve => {
        finishOneClick = resolve
        void input
      }),
    })
    fireEvent.click(screen.getByRole('button', { name: en.panePublish }))
    await waitFor(() => { expect(view.container.querySelector('[data-publish-tab="true"]')).toBeTruthy() })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    fireEvent.click(view.container.querySelector('[data-publish-assist-mode="auto-publish"]') as HTMLInputElement)
    fireEvent.click(view.container.querySelector('[data-publish-assist-confirm]') as HTMLElement)
    const run = view.container.querySelector('[data-publish-one-click="true"]') as HTMLButtonElement
    expect(run.disabled).toBe(false)
    fireEvent.click(run)
    await waitFor(() => { expect(view.container.querySelector('[data-publish-one-click-progress="true"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-publish-one-click-percent="true"]')?.textContent).toBe('38%')
    expect(view.container.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('38')
    expect(view.container.querySelector('[data-publish-one-click-progress="true"]')?.textContent)
      .toContain(en.deskOneClickPhaseUploadVerify)
    const stop = view.container.querySelector('[data-publish-one-click-stop="true"]') as HTMLButtonElement
    expect(stop.disabled).toBe(false)
    expect(stop.textContent).toContain(en.deskOneClickStop)
    fireEvent.click(stop)
    await waitFor(() => { expect(host.calls).toContain('publish/one-click-cancel') })
    finishOneClick?.({
      status: 'awaiting-user', platform: 'douyin', steps: [{ key: 'cancel', status: 'blocked' }],
      stopReason: '用户已停止一键发布，已停在发布前',
    })
  })

  it('一键发布按钮提醒先登录平台，成功结果卡可关闭并恢复 sticky hero', async () => {
    const readyRecord = {
      id: 'rec-1', platform: 'channels', createdAt: '2026-12-29T00:00:00.000Z',
      timelineName: 'Timeline 1', timelineFingerprint: 'abcdef123456', exits: ['local'],
      projectId: 'prj-1', status: 'succeeded',
      artifacts: { outputPath: '/tmp/outputs/clip.mp4' },
      browserAssist: { mode: 'auto-publish', authorizedAt: '2026-12-29T00:00:00.000Z' },
    }
    const { view } = await renderTimeline({
      publishRecords: [readyRecord],
      oneClickPublish: async () => ({
        status: 'published', platform: 'channels', pageUrl: 'https://channels.weixin.qq.com/platform/post/list',
        steps: [{ key: 'publish', status: 'ok', detail: '已点击「发表」' }, { key: 'verify', status: 'ok' }],
      }),
    })
    fireEvent.click(screen.getByRole('button', { name: en.panePublish }))
    await waitFor(() => { expect(view.container.querySelector('[data-publish-tab="true"]')).toBeTruthy() })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'channels' } })
    fireEvent.click(view.container.querySelector('[data-publish-assist-mode="auto-publish"]') as HTMLInputElement)
    fireEvent.click(view.container.querySelector('[data-publish-assist-confirm]') as HTMLElement)
    const run = view.container.querySelector('[data-publish-one-click="true"]') as HTMLButtonElement
    expect(run.disabled).toBe(false)
    expect(view.container.querySelector('[data-publish-login-tip="true"]')?.textContent).toContain(en.deskOneClickLoginTip)
    expect(run.getAttribute('title')).toContain(en.deskOneClickLoginTip)
    fireEvent.click(run)
    await waitFor(() => { expect(view.container.querySelector('[data-publish-one-click-result="published"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-publish-section="hero"]')?.getAttribute('data-publish-hero-expanded')).toBe('true')
    fireEvent.click(view.container.querySelector('[data-publish-one-click-dismiss="true"]') as HTMLButtonElement)
    expect(view.container.querySelector('[data-publish-one-click-result]')).toBeNull()
    expect(view.container.querySelector('[data-publish-section="hero"]')?.getAttribute('data-publish-hero-expanded')).toBeNull()
  })

  it('小红书停在发布前时结果卡不重复显示同一句预填提示', async () => {
    const readyRecord = {
      id: 'rec-xhs', platform: 'xiaohongshu', createdAt: '2026-12-29T00:00:00.000Z',
      timelineName: 'Timeline 1', timelineFingerprint: 'abcdef123456', exits: ['local'],
      projectId: 'prj-1', status: 'succeeded',
      artifacts: { outputPath: '/tmp/outputs/clip.mp4' },
      browserAssist: { mode: 'auto-publish', authorizedAt: '2026-12-29T00:00:00.000Z' },
    }
    const { view } = await renderTimeline({
      publishRecords: [readyRecord],
      oneClickPublish: async () => ({
        status: 'awaiting-user', platform: 'xiaohongshu',
        steps: [{ key: 'publish', status: 'skipped', detail: '已预填到发布前，请在小红书后台点击发布' }],
        stopReason: '已预填到发布前，请在小红书后台点击发布',
        fallbackText: '已预填到发布前，请在小红书后台点击发布。',
      }),
    })
    fireEvent.click(screen.getByRole('button', { name: en.panePublish }))
    await waitFor(() => { expect(view.container.querySelector('[data-publish-tab="true"]')).toBeTruthy() })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'xiaohongshu' } })
    fireEvent.click(view.container.querySelector('[data-publish-assist-mode="auto-publish"]') as HTMLInputElement)
    fireEvent.click(view.container.querySelector('[data-publish-assist-confirm]') as HTMLInputElement)
    fireEvent.click(view.container.querySelector('[data-publish-one-click="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelector('[data-publish-one-click-result="awaiting-user"]')).toBeTruthy() })
    expect((view.container.textContent ?? '').split('已预填到发布前，请在小红书后台点击发布').length - 1).toBe(1)
  })

  it('hero 待确认徽章可点开明细，横屏对视频号不误报「低于推荐」，合规词表可查看', async () => {
    const { view } = await renderTimeline()
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'channels' } })
    const presetSelect = view.container.querySelector('[data-timeline-export-preset-select]') as HTMLSelectElement
    const landscape = [...presetSelect.options].find(option => option.textContent?.includes('1920×1080'))
    expect(landscape).toBeTruthy()
    fireEvent.change(presetSelect, { target: { value: landscape!.value } })
    fireEvent.click(screen.getByRole('button', { name: en.panePublish }))
    await waitFor(() => { expect(view.container.querySelector('[data-publish-tab="true"]')).toBeTruthy() })
    await waitFor(() => {
      expect(view.container.querySelector('[data-publish-check-code="resolution-orientation-mismatch"]')).toBeTruthy()
    })
    const chip = view.container.querySelector('[data-publish-hero-attention="true"]') as HTMLButtonElement
    expect(chip.tagName).toBe('BUTTON')
    expect(chip.getAttribute('title')).toContain('画幅不同')
    expect(chip.getAttribute('title')).not.toContain('低于')
    fireEvent.click(chip)
    expect(view.container.querySelector('[data-publish-hero-attention-list="true"]')?.textContent).toContain('画幅不同')
    expect(view.container.querySelector('[data-publish-section="hero"]')?.getAttribute('data-publish-hero-expanded')).toBe('true')
    fireEvent.click(chip)
    expect(view.container.querySelector('[data-publish-hero-attention-list="true"]')).toBeNull()
    expect(view.container.querySelector('[data-publish-assist-usage="true"]')?.textContent).toContain(en.deskAssistUsage)
    expect(view.container.querySelector('[data-publish-compliance-version="true"]')?.textContent).toContain('never block publishing')
    expect(view.container.querySelector('[data-publish-compliance-terms="true"]')?.textContent).toContain('全网最低')
  })

  it('其余文案与行为一致：合规建议无内部免责语、结果卡步骤本地化、状态徽章与禁用原因可见', async () => {
    const { view } = await renderTimeline({
      publishRecords: [{
        id: 'rec-1', platform: 'channels', createdAt: '2026-12-29T00:00:00.000Z',
        timelineName: 'Timeline 1', timelineFingerprint: 'abcdef123456', exits: ['local'],
        projectId: 'prj-1', status: 'succeeded',
        artifacts: { outputPath: '/tmp/outputs/clip.mp4' },
        browserAssist: { mode: 'auto-publish', authorizedAt: '2026-12-29T00:00:00.000Z' },
      }],
      oneClickPublish: async () => ({
        status: 'published', platform: 'channels', pageUrl: 'https://channels.weixin.qq.com/platform/post/list',
        steps: [{ key: 'publish', status: 'ok', detail: '已点击「发表」' }, { key: 'verify', status: 'ok' }],
      }),
    })
    fireEvent.click(screen.getByRole('button', { name: en.panePublish }))
    await waitFor(() => { expect(view.container.querySelector('[data-publish-tab="true"]')).toBeTruthy() })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'channels' } })
    fireEvent.change(view.container.querySelector('[data-publish-title]') as HTMLInputElement, { target: { value: '全网最低价' } })
    await waitFor(() => { expect(view.container.querySelector('[data-publish-check-code="compliance:全网最低"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-publish-check-code="compliance:全网最低"]')?.textContent)
      .not.toContain('not authoritative')
    fireEvent.click(view.container.querySelector('[data-publish-assist-mode="auto-publish"]') as HTMLInputElement)
    expect(view.container.querySelector('[data-publish-assist-confirm-row]')?.textContent)
      .toContain(en.deskAssistConfirmLabel)
    expect(en.deskAssistConfirmLabel).not.toContain('once more in chat')
    fireEvent.click(view.container.querySelector('[data-publish-assist-confirm]') as HTMLElement)
    fireEvent.click(view.container.querySelector('[data-publish-one-click="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelector('[data-publish-one-click-result="published"]')).toBeTruthy() })
    const resultText = view.container.querySelector('[data-publish-one-click-result="published"]')?.textContent ?? ''
    expect(resultText).toContain(en.deskOneClickPhasePublish)
    expect(resultText).toContain(en.deskStepSucceeded)
    expect(resultText).not.toContain('publish · ok')

    // 仅预填平台（generic）：禁用原因不再只藏在 title 里
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'generic' } })
    await waitFor(() => { expect(view.container.querySelector('[data-publish-assist-blocked-note="true"]')).toBeTruthy() })
    const status = view.container.querySelector('[data-publish-hero-status-toggle="true"]') as HTMLButtonElement
    expect(status.tagName).toBe('BUTTON')
    fireEvent.click(status)
    expect(view.container.querySelector('[data-publish-hero-attention-list="true"]')).toBeTruthy()
  })

  it('各模式下面板内不出现重复标题（任务/发布折叠头与内容区去重）', async () => {
    const { view } = await renderTimeline()
    for (const label of [en.modeQuick, en.modeScript, en.modeWorkflow, en.modeTimeline, en.panePublish]) {
      const btn = screen.getByRole('button', { name: label })
      fireEvent.click(btn)
      await waitFor(() => { expect(btn.getAttribute('aria-pressed')).toBe('true') })
      for (const pane of view.container.querySelectorAll('[data-workbench-pane]')) {
        const texts = [...pane.querySelectorAll('h1,h2,h3,h4,h5,p,span.iv-chip')]
          .filter(el => el.closest('[data-workbench-pane]') === pane)
          .map(el => (el.textContent ?? '').trim())
          .filter(text => text.length > 1 && text.length < 60)
        expect(new Set(texts).size,
          `${label}/${pane.getAttribute('data-workbench-pane')}: ${texts.join(' | ')}`).toBe(texts.length)
      }
    }
  })
})

describe('生成就绪包进度条（P2-5.8）', () => {
  it('点击即显示阶段、真实渲染百分比与步骤清单，并取消 sticky hero', async () => {
    const { host, view } = await renderTimeline({ publishRenderHang: true, publishRenderPercent: 42 })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    await waitFor(() => { expect((view.container.querySelector('[data-publish-run]') as HTMLButtonElement).disabled).toBe(false) })
    fireEvent.click(view.container.querySelector('[data-publish-run]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelector('[data-publish-run-percent="true"]')?.textContent).toBe('25%') })
    expect(view.container.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('25')
    expect(view.container.querySelector('[data-publish-run-progress="true"]')?.textContent)
      .toContain(en.deskOneClickStage.replace('{stage}', en.deskStepNameRender))
    expect(view.container.querySelector('[data-publish-run-step="render"]')?.getAttribute('data-publish-run-step-status')).toBe('running')
    expect(view.container.querySelector('[data-publish-section="hero"]')?.getAttribute('data-publish-hero-expanded')).toBe('true')
    fireEvent.click(view.container.querySelector('[data-publish-cancel="true"]') as HTMLElement)
    await waitFor(() => { expect(host.calls).toContain('timelines/render-cancel') })
  })

  it('完成后进度到 100%，可关闭并恢复 sticky hero', async () => {
    const { view } = await renderTimeline({ publishRenderImmediate: true })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    await waitFor(() => { expect((view.container.querySelector('[data-publish-run]') as HTMLButtonElement).disabled).toBe(false) })
    fireEvent.click(view.container.querySelector('[data-publish-run]') as HTMLButtonElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-publish-run-step="render"][data-publish-run-step-status="succeeded"]')).toBeTruthy()
    })
    expect(view.container.querySelector('[data-publish-run-percent="true"]')?.textContent).toBe('100%')
    const close = view.container.querySelector('[data-publish-run-dismiss="true"]') as HTMLButtonElement
    expect(close.textContent).toContain(en.deskClose)
    fireEvent.click(close)
    expect(view.container.querySelector('[data-publish-run-progress]')).toBeNull()
    expect(view.container.querySelector('[data-publish-section="hero"]')?.getAttribute('data-publish-hero-expanded')).toBeNull()
  })
})

describe('发布执行清空旧历史与小红书提示口径（P2-5.13）', () => {
  const readyDouyin = {
    id: 'rec-dy', platform: 'douyin', createdAt: '2026-12-31T00:00:00.000Z',
    timelineName: 'Timeline 1', timelineFingerprint: 'abcdef123456', exits: ['local'],
    projectId: 'prj-1', status: 'succeeded',
    artifacts: { outputPath: '/tmp/outputs/clip.mp4' },
    browserAssist: { mode: 'auto-publish', authorizedAt: '2026-12-31T00:00:00.000Z' },
  }

  it('点击生成就绪包时清空上一轮一键发布结果卡与顶部提示，只显示新一轮进度', async () => {
    const { view } = await renderTimeline({
      publishRenderHang: true, publishRenderPercent: 42,
      publishRecords: [readyDouyin],
      oneClickPublish: async () => ({
        status: 'published', platform: 'douyin', pageUrl: 'https://creator.douyin.com/creator-micro/content/upload',
        steps: [{ key: 'publish', status: 'ok', detail: '已点击「发布」' }, { key: 'verify', status: 'ok' }],
      }),
    })
    fireEvent.click(screen.getByRole('button', { name: en.panePublish }))
    await waitFor(() => { expect(view.container.querySelector('[data-publish-tab="true"]')).toBeTruthy() })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    fireEvent.click(view.container.querySelector('[data-publish-assist-mode="auto-publish"]') as HTMLInputElement)
    fireEvent.click(view.container.querySelector('[data-publish-assist-confirm]') as HTMLElement)
    fireEvent.click(view.container.querySelector('[data-publish-one-click="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelector('[data-publish-one-click-result="published"]')).toBeTruthy() })
    expect(view.container.querySelector('.iv-notice')?.textContent).toContain(en.deskOneClickDone)

    // 切到小红书后生成就绪包：不得再显示上一轮抖音的发布结果
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'xiaohongshu' } })
    await waitFor(() => { expect((view.container.querySelector('[data-publish-run]') as HTMLButtonElement).disabled).toBe(false) })
    fireEvent.click(view.container.querySelector('[data-publish-run]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelector('[data-publish-run-progress="true"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-publish-one-click-result]')).toBeNull()
    expect(view.container.querySelector('[data-publish-one-click-progress]')).toBeNull()
    expect(view.container.querySelector('.iv-notice')).toBeNull()
  })

  it('重新启动一键发布时清空上一轮停止提示与结果卡，并隐藏就绪包进度', async () => {
    let finishSecond: ((view: OneClickPublishView) => void) | undefined
    let calls = 0
    const { view } = await renderTimeline({
      publishRenderImmediate: true,
      publishRecords: [readyDouyin],
      oneClickPublish: async () => {
        calls += 1
        if (calls === 1) {
          return {
            status: 'awaiting-user', platform: 'douyin', steps: [{ key: 'cancel', status: 'blocked' }],
            stopReason: '用户已停止一键发布，已停在发布前',
          }
        }
        return await new Promise<OneClickPublishView>(resolve => { finishSecond = resolve })
      },
    })
    fireEvent.click(screen.getByRole('button', { name: en.panePublish }))
    await waitFor(() => { expect(view.container.querySelector('[data-publish-tab="true"]')).toBeTruthy() })
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'douyin' } })
    fireEvent.click(view.container.querySelector('[data-publish-assist-mode="auto-publish"]') as HTMLInputElement)
    fireEvent.click(view.container.querySelector('[data-publish-assist-confirm]') as HTMLElement)
    fireEvent.click(view.container.querySelector('[data-publish-one-click="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelector('[data-publish-one-click-result="awaiting-user"]')).toBeTruthy() })
    expect(view.container.querySelector('.iv-notice')?.textContent).toContain(en.deskOneClickStopped)

    fireEvent.click(view.container.querySelector('[data-publish-one-click="true"]') as HTMLButtonElement)
    expect(view.container.querySelector('.iv-notice')).toBeNull()
    expect(view.container.querySelector('[data-publish-one-click-result]')).toBeNull()
    expect(view.container.querySelector('[data-publish-run-progress]')).toBeNull()
    expect(view.container.querySelector('[data-publish-one-click-progress="true"]')).toBeTruthy()
    finishSecond?.({
      status: 'published', platform: 'douyin', steps: [{ key: 'publish', status: 'ok' }],
    })
    await waitFor(() => { expect(view.container.querySelector('[data-publish-one-click-result="published"]')).toBeTruthy() })
  })

  it('小红书授权后可代点发布，停点提示通用化且不出现「永不代点」', async () => {
    expect(zh.deskAssistAutoBlocked).not.toContain('永不代点')
    expect(zh.deskAssistAutoBlocked).not.toContain('小红书后台')
    expect(zh.deskReadinessNote).not.toContain('永不代点')
    expect(zh.deskReadinessNote).not.toContain('小红书后台')
    expect(en.deskAssistAutoBlocked).not.toContain('never')
    expect(en.deskAssistAutoBlocked).not.toContain('Xiaohongshu backend')
    expect(en.deskReadinessNote).not.toContain('never')
    expect(en.deskReadinessNote).not.toContain('Xiaohongshu backend')
    const { view } = await renderTimeline()
    fireEvent.change(view.container.querySelector('[data-publish-publish-platform]') as HTMLSelectElement, { target: { value: 'xiaohongshu' } })
    await waitFor(() => { expect(view.container.querySelector('[data-publish-assist-blocked-note="true"]')).toBeNull() })
    const auto = view.container.querySelector('[data-publish-assist-mode="auto-publish"]') as HTMLInputElement
    expect(auto.disabled).toBe(false)
    fireEvent.click(auto)
    expect(view.container.querySelector('[data-publish-assist-confirm-row]')).toBeTruthy()
  })
})
