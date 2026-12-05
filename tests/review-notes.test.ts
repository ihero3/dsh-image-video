/**
 * 审片评论的本地回路（`P2-3` L1）：存、读、导入、随包带走。
 *
 * 为什么这些断言值得写：
 * - 评论**不进** `timeline.json`（它不是渲染输入），所以必须真有一份存得住的地方——
 *   导入完刷新界面就没了，等于没做；
 * - 导入的校验必须用**当前这条时间轴**的锚点，不能信文件里自报的 `targets`
 *   （评审人那份可能是旧版片子的）；
 * - 再导一次审片包要把已有评论带上，否则「重新导出」等于把评审人的意见抹掉。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createWorkbenchHandler, type WorkbenchRpcDeps, type WorkbenchRpcHandler } from '../src/host/rpc.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import type { ReviewManifest, ReviewNote, ReviewNotesRecord } from '../src/workbench/review-package.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function temp(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

const STAMP = '2026-12-05T00:00:00.000Z'

/** 一条真实时间轴：两个画面片段（各算一个锚点），总长 4s。 */
function timelineRow(id: string, projectId: string): TimelineRecord {
  return {
    schemaVersion: 1, id, projectId, name: '第1集', frameRate: 30,
    tracks: [
      {
        id: 'v1', kind: 'video',
        clips: [
          { id: 'c1', startMs: 0, durationMs: 2000, assetPath: 'C:\\out\\a.mp4' },
          { id: 'c2', startMs: 2000, durationMs: 2000, assetPath: 'C:\\out\\b.mp4' },
        ],
      },
      { id: 'a1', kind: 'audio', clips: [] },
      { id: 's1', kind: 'subtitle', clips: [] },
    ],
    burnSubtitles: true, createdAt: STAMP, updatedAt: STAMP,
  }
}

/** 一套最小宿主：真 store + 一个只记参的渲染注册表（不真的编码）。 */
async function makeHost(): Promise<{
  store: WorkbenchStore
  handler: WorkbenchRpcHandler
  outputsDir: string
  started: Array<{ timeline: TimelineRecord; options: Record<string, unknown> }>
  timelineId: string
}> {
  const directory = await temp('dsh-review-store-')
  const outputsDir = await temp('dsh-review-out-')
  const store = new WorkbenchStore({ directory })
  const project = await store.createProject('霓虹雨夜')
  const saved = await store.saveTimeline(timelineRow('', project.id))
  const started: Array<{ timeline: TimelineRecord; options: Record<string, unknown> }> = []
  const deps = {
    provider: 'threevideo',
    outputsDir,
    store,
    renders: {
      start: (timeline: TimelineRecord, options: Record<string, unknown> = {}) => {
        started.push({ timeline, options })
        return { id: 'render-1', status: 'running', percent: 0 }
      },
    },
  } as unknown as WorkbenchRpcDeps
  return { store, handler: createWorkbenchHandler(deps), outputsDir, started, timelineId: saved.id }
}

/** 调一个端点并取出成功值（失败时把错误抛出来，别让断言看到 `undefined`）。 */
async function call<T>(handler: WorkbenchRpcHandler, endpoint: string, payload: unknown): Promise<T> {
  const result = await handler(endpoint, payload, new AbortController().signal, {} as never)
  if (!result.ok) throw new Error(`${endpoint} 失败：${result.error.message}`)
  return result.value as T
}

describe('审片评论落在 store 里（不是 timeline.json）', () => {
  it('saves one record per timeline, and clearing the list removes the record', async () => {
    const { store, timelineId } = await makeHost()
    const note: ReviewNote = {
      id: 'n1', targetKind: 'clip', targetId: 'c1', atMs: 500,
      author: '导演', body: '这里太快', createdAt: STAMP,
    }
    await store.saveReviewNotes(timelineId, [note])

    // 换一个 store 实例读：证明真的落到磁盘，不是内存里的假象
    const reopened = new WorkbenchStore({ directory: store.directory })
    expect(await reopened.listReviewNotes(timelineId)).toEqual([note])
    // 评论不进时间轴记录
    const timeline = await reopened.findTimeline(timelineId)
    expect(JSON.stringify(timeline)).not.toContain('这里太快')

    await reopened.saveReviewNotes(timelineId, [])
    expect(await reopened.listReviewNotes(timelineId)).toEqual([])
  })

  it('drops the notes of a removed timeline instead of leaving an orphan record', async () => {
    const { store, timelineId } = await makeHost()
    await store.saveReviewNotes(timelineId, [{
      id: 'n1', targetKind: 'timeline', targetId: 'timeline', author: '导演', body: '整体偏慢',
    }])
    await store.removeTimeline(timelineId)

    // 时间轴没了，评论也不该留着——否则换一条新片复用 id 时会串到别人身上
    expect(await store.listReviewNotes(timelineId)).toEqual([])
    const onDisk = JSON.parse(await readStoreFile(store.directory)) as { reviewNotes?: ReviewNotesRecord[] }
    expect(onDisk.reviewNotes ?? []).toEqual([])
  })
})

/** 读 `workbench.json`（断言「记录真的被删掉」而不是只被过滤掉）。 */
async function readStoreFile(directory: string): Promise<string> {
  const { readFile } = await import('node:fs/promises')
  return readFile(join(directory, 'workbench.json'), 'utf8')
}

describe('review/notes:list 与 review/notes-import', () => {
  it('lists nothing for a fresh timeline, and refuses an unknown one', async () => {
    const { handler, timelineId } = await makeHost()
    expect(await call<{ notes: ReviewNote[] }>(handler, 'review/notes', { timelineId }))
      .toEqual({ notes: [] })

    const missing = await handler('review/notes', { timelineId: 'tml-nope' }, new AbortController().signal, {} as never)
    expect(missing.ok).toBe(false)
    if (missing.ok) return
    expect(missing.error.message).toContain('unknown timeline')
  })

  it('imports from a file path: keeps valid notes, refuses unknown targets and out-of-range timecodes', async () => {
    const { handler, store, timelineId } = await makeHost()
    const file = join(await temp('dsh-review-file-'), 'notes.json')
    await writeFile(file, JSON.stringify([
      { targetKind: 'clip', targetId: 'c1', atMs: 500, author: '导演', body: '这里太快', resolved: true },
      // 不认识的锚点：宁可拒，不许塞进「整条时间轴」凑数
      { targetKind: 'clip', targetId: 'tml-x-c9', author: '剪辑', body: '哪个镜头？' },
      // 越界的时间码：不许夹到边界（夹出来是假位置）
      { targetKind: 'clip', targetId: 'c2', atMs: 99_999, author: '剪辑', body: '太晚' },
      // 正文为空：跳过并点名
      { targetKind: 'timeline', targetId: 'timeline', author: '剪辑', body: '   ' },
    ]), 'utf8')

    const result = await call<{
      notes: ReviewNote[]
      added: number
      duplicates: number
      rejected: Array<{ index: number, reason: string }>
    }>(handler, 'review/notes', { timelineId })
    expect(result.notes).toEqual([])

    const imported = await call<{
      notes: ReviewNote[]
      added: number
      duplicates: number
      rejected: Array<{ index: number, reason: string }>
    }>(handler, 'review/notes-import', { timelineId, path: file })

    expect(imported.added).toBe(1)
    expect(imported.notes).toHaveLength(1)
    expect(imported.notes[0]).toMatchObject({
      targetKind: 'clip', targetId: 'c1', atMs: 500, author: '导演', body: '这里太快', resolved: true,
    })
    // 三条被拒，每条带下标 + 机器可读原因（界面据此点名）
    expect(imported.rejected.map(entry => [entry.index, entry.reason])).toEqual([
      [1, 'unknown-target'], [2, 'out-of-range'], [3, 'empty-body'],
    ])
    // 真的落库了：再读一次还在
    expect((await store.listReviewNotes(timelineId)).length).toBe(1)

    // 同一份再导一次：判重生效，不会在时间轴上叠两层
    const again = await call<{ added: number, duplicates: number, notes: ReviewNote[] }>(
      handler, 'review/notes-import', { timelineId, path: file },
    )
    expect(again.added).toBe(0)
    expect(again.duplicates).toBe(1)
    expect(again.notes).toHaveLength(1)
  })

  it('accepts the same payload as base64 (the web shell cannot read local paths)', async () => {
    const { handler, timelineId } = await makeHost()
    const text = JSON.stringify([{ targetKind: 'timeline', targetId: 'timeline', author: '客户', body: '整体节奏再快一点' }])
    const imported = await call<{ added: number, notes: ReviewNote[] }>(
      handler, 'review/notes-import', { timelineId, base64: Buffer.from(text, 'utf8').toString('base64') },
    )
    expect(imported.added).toBe(1)
    expect(imported.notes[0]?.body).toBe('整体节奏再快一点')
  })

  it('says what is wrong when the file is unreadable or not JSON', async () => {
    const { handler, timelineId } = await makeHost()
    const missing = await handler(
      'review/notes-import', { timelineId, path: join(tmpdir(), 'no-such-notes-9f3c.json') },
      new AbortController().signal, {} as never,
    )
    expect(missing.ok).toBe(false)
    if (missing.ok) return
    expect(missing.error.message).toContain('读不到评论文件')

    const bad = join(await temp('dsh-review-bad-'), 'notes.json')
    await writeFile(bad, '<html>404</html>', 'utf8')
    const broken = await handler(
      'review/notes-import', { timelineId, path: bad }, new AbortController().signal, {} as never,
    )
    expect(broken.ok).toBe(false)
    if (broken.ok) return
    expect(broken.error.message).toContain('不是合法 JSON')
  })
})

describe('review/export 带上已有评论', () => {
  it('writes the notes already imported into the new review.json (no silent wipe)', async () => {
    const { handler, store, started, timelineId } = await makeHost()
    await store.saveReviewNotes(timelineId, [{
      id: 'n1', targetKind: 'clip', targetId: 'c2', atMs: 2500,
      author: '导演', body: '这镜再短一点',
    }])

    await call<{ review: ReviewManifest }>(handler, 'review/export', { timelineId })
    const options = started[0]?.options as { sidecar?: { content: ReviewManifest } } | undefined
    expect(options?.sidecar?.content.notes.map(note => note.body)).toEqual(['这镜再短一点'])
    // 锚点仍是按当前时间轴算的（不是从评论文件里抄来的）
    expect(options?.sidecar?.content.targets).toHaveLength(2)
  })
})

describe('review/notes-save：本地标记已处理', () => {
  it('writes the whole list back and keeps the resolved flag on disk', async () => {
    const { handler, store, timelineId } = await makeHost()
    await store.saveReviewNotes(timelineId, [{
      id: 'n1', targetKind: 'clip', targetId: 'c1', atMs: 500, author: '导演', body: '这里太快',
    }])

    const saved = await call<{ notes: ReviewNote[] }>(handler, 'review/notes-save', {
      timelineId,
      notes: [{
        id: 'n1', targetKind: 'clip', targetId: 'c1', atMs: 500, author: '导演', body: '这里太快', resolved: true,
      }],
    })
    expect(saved.notes[0]?.resolved).toBe(true)
    // 换一个 store 实例读：证明真的落到磁盘（标记只活在界面里下次打开就白干了）
    const reopened = new WorkbenchStore({ directory: store.directory })
    expect((await reopened.listReviewNotes(timelineId))[0]?.resolved).toBe(true)
  })

  it('keeps orphan notes but refuses shapes it cannot trust, without touching what is on disk', async () => {
    const { handler, timelineId } = await makeHost()
    // 目标片段已经删了：评论还在是**正常状态**，不是脏数据（面板会点名「目标已失效」）
    const orphan = await call<{ notes: ReviewNote[] }>(handler, 'review/notes-save', {
      timelineId,
      notes: [{ id: 'n2', targetKind: 'clip', targetId: 'c-gone', body: '这条镜头已经删了' }],
    })
    expect(orphan.notes).toHaveLength(1)

    const cases: Array<{ why: string; notes: unknown }> = [
      { why: '必须是评论数组', notes: 'not-an-array' },
      { why: '缺少 id', notes: [{ id: '', targetKind: 'clip', targetId: 'c1', body: '空 id' }] },
      { why: '正文是空的', notes: [{ id: 'n1', targetKind: 'clip', targetId: 'c1', body: '   ' }] },
      { why: '超出', notes: [{ id: 'n1', targetKind: 'clip', targetId: 'c1', body: '跑偏', atMs: 99_999 }] },
      { why: 'resolved', notes: [{ id: 'n1', targetKind: 'clip', targetId: 'c1', body: '一', resolved: 'yes' }] },
      {
        why: '重复',
        notes: [
          { id: 'dup', targetKind: 'clip', targetId: 'c1', body: '一' },
          { id: 'dup', targetKind: 'clip', targetId: 'c1', body: '二' },
        ],
      },
    ]
    for (const item of cases) {
      const result = await handler(
        'review/notes-save', { timelineId, notes: item.notes }, new AbortController().signal, {} as never,
      )
      expect(result.ok, item.why).toBe(false)
      if (result.ok) continue
      expect(result.error.message).toContain(item.why)
    }
    // 被拒的几次没有覆盖盘上的数据：整份覆盖时「静默少几条」就是替用户删意见
    expect((await call<{ notes: ReviewNote[] }>(handler, 'review/notes', { timelineId })).notes).toHaveLength(1)
  })
})
