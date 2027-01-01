// @vitest-environment jsdom
/**
 * 发布规格面板（`P2-4`）：选平台 → 一键套档位 → 填文案 → 导出请求带 `publish`。
 *
 * 关键断言（都是"用户真会遇到的错"）：
 * - 选平台必须同时改分辨率/画幅，否则选「抖音」仍导出 720p 横屏；
 * - 导出请求体里要真的带 `publish`（不带就等于点了个寂寞）；
 * - 超限只提示不截断（悄悄改用户文案比不提示更糟）；
 * - 选择按时间轴存 localStorage，切走再回来还在。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { sanitizeFileNamePart } from '../src/workbench/publish-spec.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

afterEach(cleanup)

/** 英文界面的默认时间轴名由 `en.timelineDefaultName` 生成，交付文件名据此派生。 */
const timelineName = en.timelineDefaultName.replace('{name}', '霓虹雨夜')
const bundleBase = sanitizeFileNamePart(timelineName)

async function renderTimeline() {
  const host = fakeApi({
    assets: [{
      schemaVersion: 1, id: 'ast-v', projectId: 'prj-1', kind: 'video',
      path: '/tmp/outputs/clip.mp4', bytes: 1024, createdAt: '2026-10-16T00:00:00.000Z',
    }],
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

const platformSelect = (view: ReturnType<typeof render>): HTMLSelectElement =>
  view.container.querySelector('[data-timeline-publish-platform]') as HTMLSelectElement

describe('publish spec panel (P2-4)', () => {
  it('applies the platform export preset when a platform is picked', async () => {
    const { view } = await renderTimeline()
    // 没选平台时不该有文案区（别拿空表单占地方）
    expect(view.container.querySelector('[data-timeline-publish]')).toBeNull()

    fireEvent.change(platformSelect(view), { target: { value: 'douyin' } })
    // 抖音 = 短边 1080 + 9:16 → 1080×1920，规格预览要当场变
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-publish]')).toBeTruthy() })
    expect((view.container.querySelector('[data-timeline-export-resolution]') as HTMLSelectElement).value).toBe('1080')
    expect((view.container.querySelector('[data-timeline-export-aspect]') as HTMLSelectElement).value).toBe('vertical')
    expect(view.container.querySelector('[data-timeline-export-spec]')?.textContent).toContain('1080×1920')
  })

  it('sends the platform and copy in the export request, and previews the deliverable names', async () => {
    const { host, view } = await renderTimeline()
    fireEvent.change(platformSelect(view), { target: { value: 'douyin' } })
    fireEvent.change(view.container.querySelector('[data-timeline-publish-title]') as HTMLInputElement, { target: { value: '{project} · {episode}' } })
    fireEvent.change(view.container.querySelector('[data-timeline-publish-tags]') as HTMLInputElement, { target: { value: '科幻 悬疑' } })

    // 交付清单在点导出前就摆出来（成片/封面/清单三件；无字幕轨所以没有 srt）
    const files = view.container.querySelector('[data-timeline-publish-files]')
    // 英文界面默认名是 `{name} Final Cut`：文件名会把重复的项目前缀去掉、空格折成横线
    expect(files?.textContent).toContain(`${bundleBase}-douyin.mp4`)
    expect(files?.textContent).toContain(`${bundleBase}-douyin.jpg`)
    expect(files?.textContent).toContain(`${bundleBase}-douyin.json`)
    // 占位符要当场替换成真值（标题计数按替换后的字符数算，不是拿模板原文计数）
    const resolvedTitle = `霓虹雨夜 · ${timelineName}`
    expect(view.container.querySelector('[data-timeline-publish-title-count]')?.textContent)
      .toBe(`${[...resolvedTitle].length}/55`)

    fireEvent.click(view.container.querySelector('[data-timeline-export]') as HTMLButtonElement)
    await waitFor(() => { expect(host.calls).toContain('timelines/render') })
    const options = host.exportOptions()
    expect(options?.resolution).toBe('1080')
    expect(options?.aspect).toBe('vertical')
    expect(options?.publish).toMatchObject({ platform: 'douyin', tags: ['科幻', '悬疑'] })
    // 标题里的 `{project}` / `{episode}` 原样透传（宿主用同一份域函数替换），不在客户端改写
    expect(options?.publish?.title).toBe('{project} · {episode}')
  })

  it('warns about over-limit copy without rewriting it', async () => {
    const { host, view } = await renderTimeline()
    fireEvent.change(platformSelect(view), { target: { value: 'channels' } })
    const tooLong = '标'.repeat(30) // 视频号上限 22
    fireEvent.change(view.container.querySelector('[data-timeline-publish-title]') as HTMLInputElement, { target: { value: tooLong } })
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-publish-warnings]')).toBeTruthy() })
    expect(view.container.querySelector('[data-timeline-publish-warnings]')?.textContent).toContain('22')
    // 输入框里仍是用户写的原文（只提示、不改写）
    expect((view.container.querySelector('[data-timeline-publish-title]') as HTMLInputElement).value).toBe(tooLong)
    fireEvent.click(view.container.querySelector('[data-timeline-export]') as HTMLButtonElement)
    await waitFor(() => { expect(host.calls).toContain('timelines/render') })
    expect(host.exportOptions()?.publish?.title).toBe(tooLong)
  })

  it('queues extra aspect ratios as separate slice renders and lists them as deliverables', async () => {
    const { host, view } = await renderTimeline()
    fireEvent.change(platformSelect(view), { target: { value: 'douyin' } })
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-publish]')).toBeTruthy() })
    // 平台自己的画幅（抖音 9:16）不该出现在切片里——重复渲一遍同一个尺寸没有意义
    expect(view.container.querySelector('[data-timeline-publish-slice="9:16"]')).toBeNull()

    fireEvent.click(view.container.querySelector('[data-timeline-publish-slice="1:1"]') as HTMLElement)
    fireEvent.click(view.container.querySelector('[data-timeline-publish-slice="4:3"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-publish-slice="1:1"]')?.getAttribute('aria-pressed')).toBe('true')
    })
    // 交付清单当场多出两个切片文件（文件名带画幅后缀），不用等导出
    const files = view.container.querySelector('[data-timeline-publish-files]')?.textContent ?? ''
    expect(files).toContain(`${bundleBase}-douyin-1x1.mp4`)
    expect(files).toContain(`${bundleBase}-douyin-4x3.mp4`)

    fireEvent.click(view.container.querySelector('[data-timeline-export]') as HTMLButtonElement)
    await waitFor(() => { expect(host.calls).toContain('timelines/render-ratios') })
    // 切片是独立渲染任务，入参只带画幅；主成片仍走 publish 那条
    expect(host.ratioPayloads.at(-1)?.ratios).toEqual(['1:1', '4:3'])
    expect(host.exportOptions()?.publish).toMatchObject({ platform: 'douyin' })
    await waitFor(() => {
      expect(view.container.textContent).toContain(en.publishSlicesSubmitted.replace('{n}', '2'))
    })
  })

  it('keeps slice picks per timeline in the draft, and only derivable ratios come back', async () => {
    const { view } = await renderTimeline()
    fireEvent.change(platformSelect(view), { target: { value: 'douyin' } })
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-publish]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-timeline-publish-slice="1:1"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-publish-slice="1:1"]')?.getAttribute('aria-pressed')).toBe('true')
    })
    // 切到剧本页再回来：切片选择跟着时间轴草稿一起回来
    fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
    fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-publish-slice="1:1"]')?.getAttribute('aria-pressed')).toBe('true')
    })
  })

  it('keeps the platform choice per timeline after switching modes', async () => {
    const { view } = await renderTimeline()
    fireEvent.change(platformSelect(view), { target: { value: 'bilibili' } })
    await waitFor(() => { expect(platformSelect(view).value).toBe('bilibili') })
    // 切到剧本页再回时间轴：选择应当还在（按时间轴存草稿）
    fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
    fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
    await waitFor(() => { expect(platformSelect(view).value).toBe('bilibili') })
  })

  it('keeps the unsaved timeline id and its publish draft across an immediate mode round-trip', async () => {
    // 落库去抖 800ms：不等它完成就切走再回来，最容易让 emptyTimeline 换 id、草稿丢失
    const { host, view } = await renderTimeline()
    fireEvent.change(platformSelect(view), { target: { value: 'bilibili' } })
    await waitFor(() => { expect(platformSelect(view).value).toBe('bilibili') })
    const draftKeys = Object.keys(window.localStorage).filter(key => key.startsWith('image-video:timeline-publish:'))
    expect(draftKeys).toHaveLength(1)

    fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
    fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-clip]')).toBeTruthy()
      expect(platformSelect(view).value).toBe('bilibili')
    })
    expect(Object.keys(window.localStorage).filter(key => key.startsWith('image-video:timeline-publish:')))
      .toEqual(draftKeys)
    // 切回来后未保存的轨道也还在，且最终会落库（不会因切模式悄悄丢剪辑）
    await waitFor(() => { expect(host.calls).toContain('timelines/save') }, { timeout: 3000 })
  })
})


/* ------------------------------------------------------------ 批量导出（P2-4） */

/** 一条带（或不带）视频片段的时间轴，用于批量导出用例。 */
function timelineRow(id: string, name: string, assetPath: string | undefined): TimelineRecord {
  const stamp = '2026-10-16T00:00:00.000Z'
  return {
    schemaVersion: 1, id, projectId: 'prj-1', name, frameRate: 30,
    tracks: [
      {
        id: `${id}-video`, kind: 'video',
        clips: assetPath === undefined
          ? []
          : [{ id: `${id}-clip`, startMs: 0, durationMs: 3000, assetPath }],
      },
      { id: `${id}-audio`, kind: 'audio', clips: [] },
      { id: `${id}-subtitle`, kind: 'subtitle', clips: [] },
    ],
    burnSubtitles: true, createdAt: stamp, updatedAt: stamp,
  }
}

async function renderWithTimelines(rows: readonly TimelineRecord[]) {
  const host = fakeApi({
    timelines: [...rows],
    assets: [{
      schemaVersion: 1, id: 'ast-v', projectId: 'prj-1', kind: 'video',
      path: '/tmp/outputs/clip.mp4', bytes: 1024, createdAt: '2026-10-16T00:00:00.000Z',
    }],
  })
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '霓虹雨夜',
    createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
  })
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
  await waitFor(() => { expect(view.container.querySelector('[data-timeline-lane="video"]')).toBeTruthy() })
  return { host, view }
}

describe('bulk export (P2-4)', () => {
  it('每条有视频的时间轴各排一个任务，并按各自的发布草稿定档位', async () => {
    const { host, view } = await renderWithTimelines([
      timelineRow('tml-a', '第1集', '/tmp/outputs/a.mp4'),
      timelineRow('tml-b', '第2集', '/tmp/outputs/b.mp4'),
      // 空时间轴不该被提交：没有画面渲出来就是一条失败
      timelineRow('tml-c', '第3集', undefined),
    ])
    // B 的发布草稿选了视频号：批量导出要用它自己的平台档位，而不是当前条选的那套
    window.localStorage.setItem(
      'image-video:timeline-publish:tml-b',
      JSON.stringify({ platform: 'channels', title: '第二集标题', tags: '剧情 短片' }),
    )

    fireEvent.click(view.container.querySelector('[data-timeline-export-all]') as HTMLButtonElement)
    await waitFor(() => { expect(host.renderRequests).toHaveLength(2) })
    expect(host.renderRequests.map(request => request.timelineId).sort()).toEqual(['tml-a', 'tml-b'])
    const second = host.renderRequests.find(request => request.timelineId === 'tml-b')
    // 视频号 = 短边 1080 + 9:16，草稿里的文案跟着走
    expect(second?.options).toMatchObject({ resolution: '1080', aspect: 'vertical' })
    expect(second?.options?.publish).toMatchObject({ platform: 'channels', title: '第二集标题', tags: ['剧情', '短片'] })
    // 没有草稿的那条沿用当前档位、不带 publish
    const first = host.renderRequests.find(request => request.timelineId === 'tml-a')
    expect(first?.options?.publish).toBeUndefined()
    await waitFor(() => {
      expect(view.container.textContent).toContain(en.exportAllQueued.replace('{n}', '2'))
    })
  })

  it('某一条提交失败时逐条点名，其余照排', async () => {
    const { host, view } = await renderWithTimelines([
      timelineRow('tml-a', '第1集', '/tmp/outputs/a.mp4'),
      timelineRow('tml-b', '第2集', '/tmp/outputs/b.mp4'),
    ])
    const original = host.api.renderTimeline
    host.api.renderTimeline = async (timelineId, projectId, options) => {
      if (timelineId === 'tml-b') throw new Error('素材缺失')
      return original(timelineId, projectId, options)
    }
    fireEvent.click(view.container.querySelector('[data-timeline-export-all]') as HTMLButtonElement)
    await waitFor(() => {
      const text = view.container.textContent ?? ''
      // 成功的一条照排，失败的一条点名——不吞掉、也不连坐
      expect(text).toContain(en.exportAllQueued.replace('{n}', '1'))
      expect(text).toContain(en.exportAllFailed.replace('{n}', '1'))
      expect(text).toContain('第2集：素材缺失')
    })
  })
})
