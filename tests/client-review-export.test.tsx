// @vitest-environment jsdom
/**
 * 审片包按钮（`P2-3` L1 客户端侧）。
 *
 * 关键断言（都是"接错了用户会踩到"的）：
 * - 点「审片包」必须走 `review/export`，**不是** `timelines/render`——
 *   走错就等于导出一支 1080p 成片，还得用户手动找代理版；
 * - 该请求不带任何导出规格/发布参数（代理档位由宿主按时间轴算，客户端别插手）；
 * - 审片包完成后**不出现**「登记为素材」——proxy 是长边 640 的代理画质，
 *   混进素材库会污染后续生成与剪辑的候选；
 * - 没有字幕片段时如实说「包里不含 srt」，不假装有。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { createWorkbenchApi } from '../src/client/api.ts'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'
import type { ReviewNote } from '../src/workbench/review-package.ts'
import { withBackgroundJobs } from './background-rpc.ts'

afterEach(cleanup)

/** 一条时间轴：2 个画面片段（各自算一个锚点）+ 可选字幕片段。 */
function timelineRow(options: { readonly subtitle?: boolean } = {}): TimelineRecord {
  const stamp = '2026-10-16T00:00:00.000Z'
  return {
    schemaVersion: 1, id: 'tml-a', projectId: 'prj-1', name: '第1集', frameRate: 30,
    tracks: [
      {
        id: 'tml-a-video', kind: 'video',
        clips: [
          { id: 'tml-a-c1', startMs: 0, durationMs: 2000, assetPath: '/tmp/outputs/a.mp4' },
          { id: 'tml-a-c2', startMs: 2000, durationMs: 2000, assetPath: '/tmp/outputs/b.mp4' },
        ],
      },
      { id: 'tml-a-audio', kind: 'audio', clips: [] },
      {
        id: 'tml-a-subtitle', kind: 'subtitle',
        clips: options.subtitle === false
          ? []
          : [{ id: 'tml-a-s1', startMs: 0, durationMs: 1000, text: '第一句' }],
      },
    ],
    burnSubtitles: true, createdAt: stamp, updatedAt: stamp,
  }
}

async function renderWith(row: TimelineRecord, hostOptions: Parameters<typeof fakeApi>[0] = {}) {
  const host = fakeApi({
    timelines: [row],
    assets: [{
      schemaVersion: 1, id: 'ast-v', projectId: 'prj-1', kind: 'video',
      path: '/tmp/outputs/a.mp4', bytes: 1024, createdAt: '2026-10-16T00:00:00.000Z',
    }],
    ...hostOptions,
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

const reviewButton = (view: ReturnType<typeof render>): HTMLButtonElement =>
  view.container.querySelector('[data-timeline-review-export]') as HTMLButtonElement

describe('review copy export (P2-3 L1)', () => {
  it('calls review/export (not the normal export) and queues a proxy render', async () => {
    const { host, view } = await renderWith(timelineRow())
    fireEvent.click(reviewButton(view))
    await waitFor(() => { expect(host.calls).toContain('review/export') })

    // 走的是审片端点：普通导出一次都不该被碰
    expect(host.calls).not.toContain('timelines/render')
    expect(host.reviewRequests).toEqual(['tml-a'])
    // 客户端不传规格/发布参数：代理档位由宿主导出（长边 640 / 800k / 帧率沿用）
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-review-package="running"]')).toBeTruthy()
    })
    // 还在渲染：不该出现「登记为素材」
    expect(view.container.querySelector('[data-timeline-register]')).toBeNull()
  })

  it('reports what the package contains once it is done, and never offers register-as-asset', async () => {
    const { view } = await renderWith(timelineRow(), { reviewImmediate: true })
    fireEvent.click(reviewButton(view))

    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-review-package="succeeded"]')).toBeTruthy()
    })
    const chip = view.container.querySelector('[data-timeline-review-package="succeeded"]')
    // 2 个画面片段 = 2 个锚点；还没有评论
    expect(chip?.textContent).toBe(en.reviewPackageReady.replace('{targets}', '2').replace('{notes}', '0'))
    // 代理版不进素材库：没有「登记为素材」按钮
    expect(view.container.querySelector('[data-timeline-register]')).toBeNull()
  })

  it('says out loud that no .srt is included when the timeline has no subtitle clips', async () => {
    const { view } = await renderWith(timelineRow({ subtitle: false }), { reviewImmediate: true })
    fireEvent.click(reviewButton(view))
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-review-package="succeeded"]')?.textContent)
        .toContain(en.reviewPackageNoSubtitle)
    })
  })

  it('stays quiet about subtitles when the timeline has them', async () => {
    const { view } = await renderWith(timelineRow(), { reviewImmediate: true })
    fireEvent.click(reviewButton(view))
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-review-package="succeeded"]')).toBeTruthy()
    })
    // 对照：别把「不含 srt」写成永远显示的横幅
    expect(view.container.querySelector('[data-timeline-review-package="succeeded"]')?.textContent)
      .not.toContain(en.reviewPackageNoSubtitle)
  })

  it('binds reviewExport to review/export at the transport level (the stub cannot prove this)', async () => {
    // 界面用例只能证明「调了 api.reviewExport」；这里再钉一次它**真的打到 review/export**，
    // 而不是偷懒复用 `timelines/render`（复用会导出一支 1080p 成片，替身测试抓不到）。
    const endpoints: Array<{ endpoint: string; payload: unknown }> = []
    const api = createWorkbenchApi({
      rpc: {
        call: withBackgroundJobs(async (_channel: string, endpoint: string, payload: unknown) => {
          endpoints.push({ endpoint, payload })
          return { ok: true, value: { render: { id: 'r-1' }, review: { formatVersion: 1 } } }
        }),
      },
    } as never)
    await api.reviewExport('tml-1')
    expect(endpoints).toEqual([{ endpoint: 'review/export', payload: { timelineId: 'tml-1' } }])
  })

  it('marks each picture clip with how many review comments it carries', async () => {
    const note = (id: string, targetId: string, body: string, resolved?: boolean): ReviewNote => ({
      id, targetKind: 'clip', targetId, atMs: 300, author: '导演', body,
      ...resolved === true ? { resolved: true } : {},
    })
    const { view } = await renderWith(timelineRow(), {
      reviewNotes: {
        'tml-a': [
          note('n1', 'tml-a-c1', '这里太快'),
          note('n2', 'tml-a-c1', '再来一条', true),
          note('n3', 'tml-a-c2', '这镜留着'),
        ],
      },
    })

    // 角标挂在片段上，条数按锚点归集（第一个片段 2 条，第二个 1 条）
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-clip="tml-a-c1"] [data-timeline-clip-notes]')?.getAttribute('data-timeline-clip-notes')).toBe('2')
    })
    const badge = view.container.querySelector('[data-timeline-clip="tml-a-c1"] [data-timeline-clip-notes]') as HTMLElement
    // 完整内容在 title 里：已处理的带 ✓，别让人点开才发现是旧意见
    expect(badge.getAttribute('title')).toBe('导演：这里太快\n✓ 导演：再来一条')
    expect(view.container.querySelector('[data-timeline-clip="tml-a-c2"] [data-timeline-clip-notes]')?.getAttribute('data-timeline-clip-notes')).toBe('1')
    // 字幕/音频轨不挂角标（评审人看的是画面）
    expect(view.container.querySelector('[data-timeline-clip="tml-a-s1"] [data-timeline-clip-notes]')).toBeNull()
  })

  it('imports pasted JSON as base64 and reports what was taken and what was refused', async () => {
    const { host, view } = await renderWith(timelineRow())
    fireEvent.click(view.container.querySelector('[data-timeline-review-import]') as HTMLElement)

    const input = view.container.querySelector('[data-timeline-review-import-input]') as HTMLTextAreaElement
    const payload = JSON.stringify([
      { targetKind: 'clip', targetId: 'tml-a-c1', atMs: 300, author: '导演', body: '这里太快' },
      // 不认识的锚点：必须点数说清，不许静默少一条
      { targetKind: 'clip', targetId: 'tml-a-c9', author: '导演', body: '哪个镜头？' },
    ])
    fireEvent.change(input, { target: { value: payload } })
    fireEvent.click(view.container.querySelector('[data-timeline-review-import-apply]') as HTMLElement)

    await waitFor(() => { expect(host.calls).toContain('review/notes-import') })
    // 贴 JSON 走 base64（网页壳读不到本地文件）；解的正是刚贴的那份
    const sent = host.reviewImportRequests[0]
    expect(sent?.timelineId).toBe('tml-a')
    expect(sent?.path).toBeUndefined()
    expect(JSON.parse(Buffer.from(sent?.base64 ?? '', 'base64').toString('utf8'))).toEqual(JSON.parse(payload))

    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-clip="tml-a-c1"] [data-timeline-clip-notes]')).toBeTruthy()
    })
    const summary = view.container.querySelector('[data-timeline-review-import-summary]')?.textContent ?? ''
    expect(summary).toContain(en.reviewNotesImported.replace('{added}', '1').replace('{duplicates}', '0'))
    expect(summary).toContain(en.reviewNotesRejected.replace('{n}', '1').replace('{detail}', ''))
    expect(summary).toContain('tml-a-c9')
  })

  it('sends a file path instead when the draft is not JSON (desktop shell reads it host-side)', async () => {
    const { host, view } = await renderWith(timelineRow())
    fireEvent.click(view.container.querySelector('[data-timeline-review-import]') as HTMLElement)
    fireEvent.change(view.container.querySelector('[data-timeline-review-import-input]') as HTMLTextAreaElement, {
      target: { value: 'C:////out////霓虹雨夜-第1集-审片.review.json' },
    })
    fireEvent.click(view.container.querySelector('[data-timeline-review-import-apply]') as HTMLElement)

    await waitFor(() => { expect(host.calls).toContain('review/notes-import') })
    expect(host.reviewImportRequests[0]).toEqual({ timelineId: 'tml-a', path: 'C:////out////霓虹雨夜-第1集-审片.review.json' })
  })

  it('binds the review-note endpoints at the transport level too', async () => {
    // 与上面同一条教训：替身拦在 `api.listReviewNotes` 这一层，端点名根本没经过它。
    // 端点写错（少个 s、写成 `review/notes/list`）界面用例仍会全绿。
    const endpoints: Array<{ endpoint: string, payload: unknown }> = []
    const api = createWorkbenchApi({
      rpc: {
        call: withBackgroundJobs(async (_channel: string, endpoint: string, payload: unknown) => {
          endpoints.push({ endpoint, payload })
          return { ok: true, value: { notes: [], added: 0, duplicates: 0, rejected: [] } }
        }),
      },
    } as never)
    expect(await api.listReviewNotes('tml-1')).toEqual([])
    await api.importReviewNotes({ timelineId: 'tml-1', base64: 'W10=' })
    expect(endpoints).toEqual([
      { endpoint: 'review/notes', payload: { timelineId: 'tml-1' } },
      { endpoint: 'review/notes-import', payload: { timelineId: 'tml-1', base64: 'W10=' } },
    ])
  })

  it('stays disabled while the timeline has no picture to review', async () => {
    const empty: TimelineRecord = {
      ...timelineRow(), tracks: timelineRow().tracks.map(track => ({ ...track, clips: [] })),
    }
    const { view } = await renderWith(empty)
    // 没有画面就没有可审的东西：宿主也会拒（不渲 0 秒黑屏），界面先不给点
    expect(reviewButton(view).disabled).toBe(true)
  })
})

describe('审片意见列表（P2-3 L1 本地侧）', () => {
  const note = (id: string, targetId: string, body: string, patch: Partial<ReviewNote> = {}): ReviewNote => ({
    id, targetKind: 'clip', targetId, author: '导演', body, ...patch,
  })
  const rows = (view: ReturnType<typeof render>): Element[] =>
    [...view.container.querySelectorAll('[data-timeline-review-row]')]

  it('按时间轴位置排（不看导入顺序），点「定位」把播放头挪到该时刻并选中片段', async () => {
    const { view } = await renderWith(timelineRow(), {
      reviewNotes: {
        'tml-a': [
          // 后一镜的意见排在前面：面板顺序必须按画面位置，否则逐条过片会被带着来回跳
          note('n2', 'tml-a-c2', '这镜留着', { atMs: 2500 }),
          note('n1', 'tml-a-c1', '这里太快'),
        ],
      },
    })
    await waitFor(() => { expect(rows(view)).toHaveLength(2) })
    expect(rows(view).map(row => row.getAttribute('data-timeline-review-row'))).toEqual(['n1', 'n2'])
    // 没有 atMs 的评论用锚点起点（第一个片段 0ms），面板上一定有可点的时间码
    expect(rows(view)[0]?.textContent).toContain('0:00.0')

    fireEvent.click(view.container.querySelector('[data-timeline-review-goto="n2"]') as HTMLElement)
    const playhead = view.container.querySelector('[data-timeline-playhead]') as HTMLInputElement
    expect(playhead.value).toBe('2500')
    // 选中那一镜，右侧检查器跟着换——否则「定位」只挪播放头，用户还得自己找片段
    expect(view.container.querySelector('[data-timeline-clip="tml-a-c2"]')?.getAttribute('data-timeline-clip-selected'))
      .toBe('true')
  })

  it('标记已处理走整份写回（review/notes-save），行状态与待处理数一起变', async () => {
    const { host, view } = await renderWith(timelineRow(), {
      reviewNotes: { 'tml-a': [note('n1', 'tml-a-c1', '这里太快'), note('n2', 'tml-a-c2', '这镜留着')] },
    })
    await waitFor(() => { expect(rows(view)).toHaveLength(2) })
    expect(view.container.querySelector('[data-timeline-review-board-pending]')?.getAttribute('data-timeline-review-board-pending')).toBe('2')

    fireEvent.click(view.container.querySelector('[data-timeline-review-resolve="n1"]') as HTMLElement)
    await waitFor(() => { expect(host.calls).toContain('review/notes-save') })

    // 传的是**整份**列表（宿主整份覆盖），不是只传被改的那条
    const sent = host.reviewSaveRequests[0]
    expect(sent?.timelineId).toBe('tml-a')
    expect(sent?.notes.map(item => item.id)).toEqual(['n1', 'n2'])
    expect(sent?.notes[0]?.resolved).toBe(true)
    expect(sent?.notes[1]?.resolved).toBeUndefined()
    // 替身写完就成真源：再点一次「撤销」应该从已处理的列表出发
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-review-row="n1"]')?.getAttribute('data-timeline-review-row-state'))
        .toBe('resolved')
    })
    expect(view.container.querySelector('[data-timeline-review-board-pending]')?.getAttribute('data-timeline-review-board-pending')).toBe('1')
  })

  it('「只看待处理」把已处理的收起来，孤儿照样留着（那也是没处理的）', async () => {
    const { view } = await renderWith(timelineRow(), {
      reviewNotes: {
        'tml-a': [
          note('done', 'tml-a-c1', '改好了', { resolved: true }),
          note('todo', 'tml-a-c2', '这镜留着'),
          note('gone', 'c-deleted', '镜头没了', { atMs: 900 }),
        ],
      },
    })
    await waitFor(() => { expect(rows(view)).toHaveLength(3) })
    fireEvent.click(view.container.querySelector('[data-timeline-review-filter]') as HTMLElement)
    await waitFor(() => {
      expect(rows(view).map(row => row.getAttribute('data-timeline-review-row'))).toEqual(['todo', 'gone'])
    })
    // 孤儿不能定位（目标片段已不在时间轴上），但可以标已处理
    const goto = view.container.querySelector('[data-timeline-review-goto="gone"]') as HTMLButtonElement
    expect(goto.disabled).toBe(true)
    expect(goto.getAttribute('title')).toBe(en.reviewBoardOrphan)
    expect(view.container.querySelector('[data-timeline-review-row="gone"]')?.getAttribute('data-timeline-review-row-state'))
      .toBe('orphan')
    // 面板头上如实报「几条目标已失效」，不把它们当普通待处理混过去
    expect(view.container.querySelector('[data-timeline-review-orphans]')?.getAttribute('data-timeline-review-orphans')).toBe('1')

    fireEvent.click(view.container.querySelector('[data-timeline-review-filter]') as HTMLElement)
    await waitFor(() => { expect(rows(view)).toHaveLength(3) })
  })

  it('写回失败时把界面退回原样（不能显示已处理而盘上没有）', async () => {
    const { host, view } = await renderWith(timelineRow(), {
      reviewNotes: { 'tml-a': [note('n1', 'tml-a-c1', '这里太快')] },
    })
    await waitFor(() => { expect(rows(view)).toHaveLength(1) })
    // 让保存失败：真实场景是时间轴被删 / 形状校验不过
    host.api.saveReviewNotes = async () => { throw new Error('磁盘满了') }

    fireEvent.click(view.container.querySelector('[data-timeline-review-resolve="n1"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-review-row="n1"]')?.getAttribute('data-timeline-review-row-state'))
        .toBe('pending')
    })
    expect(view.container.querySelector('[data-timeline-review-board-pending]')?.getAttribute('data-timeline-review-board-pending')).toBe('1')
  })

  it('binds saveReviewNotes to review/notes-save at the transport level', async () => {
    const endpoints: Array<{ endpoint: string, payload: unknown }> = []
    const api = createWorkbenchApi({
      rpc: {
        call: withBackgroundJobs(async (_channel: string, endpoint: string, payload: unknown) => {
          endpoints.push({ endpoint, payload })
          return { ok: true, value: { notes: [] } }
        }),
      },
    } as never)
    const notes: ReviewNote[] = [{ id: 'n1', targetKind: 'timeline', targetId: 'timeline', author: '导演', body: '整体偏慢' }]
    expect(await api.saveReviewNotes('tml-1', notes)).toEqual([])
    expect(endpoints).toEqual([{ endpoint: 'review/notes-save', payload: { timelineId: 'tml-1', notes } }])
  })
})

describe('上传换链接（P2-3 L1 服务端那一半）', () => {
  const uploadButton = (view: ReturnType<typeof render>): HTMLButtonElement | null =>
    view.container.querySelector('[data-timeline-review-upload]')
  const share = {
    timelineId: 'tml-a', reviewId: 'rv_old', reviewUrl: 'https://review.example.test/r/rv_old',
    fileName: '霓虹雨夜-第1集-审片.mp4', targetCount: 2, noteCount: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
  }

  it('offers the upload only after the copy is rendered, then shows the link', async () => {
    const { host, view } = await renderWith(timelineRow(), { reviewImmediate: true })
    // 还没导出：没有代理文件可传，按钮不该出现（点了也只能得到「文件不存在」）
    expect(uploadButton(view)).toBeNull()

    fireEvent.click(reviewButton(view))
    await waitFor(() => { expect(uploadButton(view)).toBeTruthy() })
    fireEvent.click(uploadButton(view)!)

    await waitFor(() => { expect(host.calls).toContain('review/upload') })
    // 点名这次导出的任务：界面上可能还留着上一次的审片包，传错版本就是发错片
    expect(host.reviewUploadRequests).toEqual([{ timelineId: 'tml-a', renderId: 'review-1' }])
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-review-link]')?.textContent)
        .toBe('https://review.example.test/r/rv_abcdefghijklmnopqrstuvwxyz')
    })
    // 链接要能点开验证（评审人拿到的就是它），别只给一段纯文本
    expect(view.container.querySelector('[data-timeline-review-link]')?.getAttribute('href'))
      .toBe('https://review.example.test/r/rv_abcdefghijklmnopqrstuvwxyz')
  })

  it('shows the link that was already sent when the app is reopened', async () => {
    // 重开界面时没有渲染任务，但链接记录还在——否则每次都要重传 300 MB 才能再发一次
    const { view } = await renderWith(timelineRow(), { reviewShares: { 'tml-a': [share] } })
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-review-link]')?.textContent).toBe(share.reviewUrl)
    })
    expect(view.container.querySelector('[data-timeline-review-share]')?.getAttribute('title'))
      .toContain('霓虹雨夜-第1集-审片.mp4')
  })

  it('names the failure and keeps the old link instead of pretending it worked', async () => {
    const { view } = await renderWith(timelineRow(), {
      reviewImmediate: true, reviewShares: { 'tml-a': [share] },
      reviewUploadError: '建包失败：连不上审片服务',
    })
    fireEvent.click(reviewButton(view))
    await waitFor(() => { expect(uploadButton(view)).toBeTruthy() })
    fireEvent.click(uploadButton(view)!)

    await waitFor(() => {
      expect(view.container.querySelector('.iv-notice')?.textContent).toContain('连不上审片服务')
    })
    // 失败不该把旧链接抹掉：评审人手里那条还在用
    expect(view.container.querySelector('[data-timeline-review-link]')?.textContent).toBe(share.reviewUrl)
  })

  it('binds reviewUpload / listReviewShares at the transport level', async () => {
    const endpoints: Array<{ endpoint: string, payload: unknown }> = []
    const api = createWorkbenchApi({
      rpc: {
        call: withBackgroundJobs(async (_channel: string, endpoint: string, payload: unknown) => {
          endpoints.push({ endpoint, payload })
          return {
            ok: true,
            value: {
              share, shares: [share], reviewUrl: share.reviewUrl, uploadedBytes: 4096,
              subtitleUploaded: true, notesImported: 0, notesSkipped: [], warnings: [],
            },
          }
        }),
      },
    } as never)
    await api.reviewUpload({ timelineId: 'tml-1', renderId: 'render-1' })
    expect(await api.listReviewShares('tml-1')).toEqual([share])
    expect(endpoints).toEqual([
      { endpoint: 'review/upload', payload: { timelineId: 'tml-1', renderId: 'render-1' } },
      { endpoint: 'review/shares', payload: { timelineId: 'tml-1' } },
    ])
  })
})
