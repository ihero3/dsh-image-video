/**
 * `review/upload` 端点（`P2-3` L1 上传）在宿主侧的行为。
 *
 * 最要紧的一条断言：**清单以渲染时那份边车文件为准**。导出之后又改了剪辑，
 * 上传时若按「当前时间轴」重算锚点，配上旧代理视频，评审人的评论就会落在错的镜头上——
 * 界面上一切正常、事后极难发现。下面第一个用例就是拿「导出后删了一个片段」来钉它。
 */
import { createServer, type Server } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createWorkbenchHandler, type WorkbenchRpcDeps, type WorkbenchRpcHandler } from '../src/host/rpc.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import { buildReviewFileName, buildReviewManifest, type ReviewShare } from '../src/workbench/review-package.ts'
import type { RenderJob } from '../src/media/render-registry.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

const dirs: string[] = []
const servers: Server[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => { server.close(() => { resolve() }) })))
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function temp(prefix = 'dsh-review-share-'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

const STAMP = '2026-12-05T00:00:00.000Z'

/** 两个画面片段、总长 4s 的时间轴（`clips` 可换成别的，用来模拟「导出后又改了剪辑」）。 */
function timelineRow(id: string, projectId: string, clipCount = 2): TimelineRecord {
  const all = [
    { id: 'c1', startMs: 0, durationMs: 2000 },
    { id: 'c2', startMs: 2000, durationMs: 2000 },
  ]
  return {
    schemaVersion: 1, id, projectId, name: '第1集', frameRate: 30,
    tracks: [
      { id: 'v1', kind: 'video', clips: all.slice(0, clipCount).map(clip => ({ ...clip, assetPath: 'C:\\out\\a.mp4' })) },
      { id: 'a1', kind: 'audio', clips: [] },
      { id: 's1', kind: 'subtitle', clips: [] },
    ],
    burnSubtitles: true, createdAt: STAMP, updatedAt: STAMP,
  }
}

/** 假审片服务：只收请求、全部成功，并记下收到的 JSON 体。 */
async function fakeServer(): Promise<{
  base: string
  created: Array<Record<string, unknown>>
  authHeaders: Array<string | undefined>
}> {
  const created: Array<Record<string, unknown>> = []
  const authHeaders: Array<string | undefined> = []
  let base = ''
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const path = new URL(request.url ?? '/', 'http://localhost').pathname
      const json = (status: number, payload: unknown): void => {
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(JSON.stringify(payload))
      }
      if (request.method === 'POST' && path === '/v1/reviews') {
        created.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>)
        authHeaders.push(request.headers.authorization)
        json(201, {
          reviewId: 'rv_abcdefghijklmnopqrstuvwxyz',
          reviewUrl: `${base}/r/rv_abcdefghijklmnopqrstuvwxyz`,
          uploadUrl: `${base}/v1/upload/rv_abcdefghijklmnopqrstuvwxyz?token=mt_test`,
          manageToken: 'mt_test',
        })
        return
      }
      if (request.method === 'PUT' && path.startsWith('/v1/upload/')) { response.writeHead(204); response.end(); return }
      if (request.method === 'POST' && path.endsWith('/finalize')) {
        json(200, { reviewUrl: `${base}/r/rv_abcdefghijklmnopqrstuvwxyz` })
        return
      }
      json(404, { error: { code: 'NOT_FOUND', message: path } })
    })
  })
  servers.push(server)
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', () => { resolve() }) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('假服务没拿到端口')
  base = `http://127.0.0.1:${address.port}`
  return { base, created, authHeaders }
}

/** 一套宿主：一个真 store + 一份可控的渲染任务表（`jobs` 由用例改）。 */
async function makeHost(input: {
  withSidecar?: boolean
  /** 写了边车再删掉：模拟「换机 / 清了 outputs 目录」，任务里仍记着 sidecarPath。 */
  deleteSidecar?: boolean
  jobStatus?: RenderJob['status']
  /** 模拟「没登录 threevideo 网站」：不给读 token 的能力。 */
  withoutAuth?: boolean
} = {}) {
  const directory = await temp()
  const outputsDir = await temp('dsh-review-share-out-')
  const store = new WorkbenchStore({ directory })
  const project = await store.createProject('霓虹雨夜')
  const saved = await store.saveTimeline(timelineRow('', project.id))
  const fileName = buildReviewFileName({ projectName: project.name, timelineName: saved.name })
  const outputPath = join(outputsDir, fileName)
  await writeFile(outputPath, Buffer.alloc(4096, 9))
  let sidecarPath: string | undefined
  if (input.withSidecar !== false) {
    // 边车清单按**导出那一刻**的时间轴写（2 个锚点）；用例随后会把时间轴改成 1 个片段
    const manifest = buildReviewManifest({
      timeline: timelineRow(saved.id, project.id), project: { id: project.id, name: project.name }, fileName,
    })
    sidecarPath = join(outputsDir, `${fileName.replace(/\.[^.]+$/, '')}.review.json`)
    await writeFile(sidecarPath, JSON.stringify(manifest))
    if (input.deleteSidecar === true) await rm(sidecarPath, { force: true })
  }
  const job: RenderJob = {
    id: 'render-1', timelineId: saved.id, projectId: project.id,
    status: input.jobStatus ?? 'succeeded', percent: 100, startedAt: STAMP, finishedAt: STAMP,
    outputPath, sidecarPath,
  }
  const deps = {
    provider: 'threevideo',
    outputsDir,
    store,
    renders: {
      start: () => job,
      list: () => [job],
    },
    // 建包现在是 jwtAuth：宿主把「登录 threevideo 网站」的 token 借给这条链路
    ...input.withoutAuth === true ? {} : { reviewAuth: async () => 'jwt_test' },
  } as unknown as WorkbenchRpcDeps
  return {
    store, handler: createWorkbenchHandler(deps), timelineId: saved.id, projectId: project.id,
    outputPath, fileName,
  }
}

async function call<T>(handler: WorkbenchRpcHandler, endpoint: string, payload: unknown): Promise<T> {
  const result = await handler(endpoint, payload, new AbortController().signal, {} as never)
  if (!result.ok) throw new Error(`${endpoint} 失败：${result.error.message}`)
  return result.value as T
}

describe('review/upload：把审片包换成一条链接', () => {
  it('keeps the anchors of the rendered copy even after the timeline was re-edited', async () => {
    const { store, handler, timelineId, projectId } = await makeHost()
    const server = await fakeServer()
    // 导出之后又删了一个片段：当前时间轴只剩 1 个锚点、2 秒
    await store.saveTimeline({
      id: timelineId, projectId, name: '第1集', tracks: timelineRow('x', projectId, 1).tracks,
    })

    const uploaded = await call<{ share: ReviewShare; warnings: string[] }>(handler, 'review/upload', {
      timelineId, baseUrl: server.base,
    })

    // 关键：发给服务端的是**渲染那版**的清单（2 个锚点 / 4 秒），不是当前时间轴的 1 个 / 2 秒
    // 建包是 jwtAuth：token 缺了服务端就 401，所以这一步必须真的带上
    expect(server.authHeaders[0]).toBe('Bearer jwt_test')
    const created = server.created[0]!
    expect((created.targets as unknown[]).length).toBe(2)
    expect(created.durationMs).toBe(4000)
    expect(uploaded.warnings).toEqual([])
    expect(uploaded.share.reviewUrl).toBe(`${server.base}/r/rv_abcdefghijklmnopqrstuvwxyz`)
    expect(uploaded.share.targetCount).toBe(2)
    // 链接记进 store：重开界面还能再发一次，不必重传 300 MB
    expect(await store.listReviewShares(timelineId)).toEqual([uploaded.share])
  })

  it('falls back to the current timeline but says so out loud when the sidecar is gone', async () => {
    const { store, handler, timelineId, projectId } = await makeHost({ deleteSidecar: true })
    const server = await fakeServer()
    await store.saveTimeline({
      id: timelineId, projectId, name: '第1集', tracks: timelineRow('x', projectId, 1).tracks,
    })

    const uploaded = await call<{ warnings: string[] }>(handler, 'review/upload', {
      timelineId, baseUrl: server.base,
    })
    expect((server.created[0]!.targets as unknown[]).length).toBe(1)
    // 不能静默兜底：这条提示得留在界面上
    expect(uploaded.warnings.join('')).toContain('按当前时间轴重算')
  })

  it('carries the local comments up with the package', async () => {
    const { store, handler, timelineId } = await makeHost()
    const server = await fakeServer()
    await store.saveReviewNotes(timelineId, [{
      id: 'n1', targetKind: 'clip', targetId: 'c1', atMs: 500, author: '导演', body: '这里太快', resolved: true,
    }])

    await call(handler, 'review/upload', { timelineId, baseUrl: server.base })
    const notes = server.created[0]!.notes as Array<Record<string, unknown>>
    expect(notes).toHaveLength(1)
    // 「已处理」不上行：后端收的是评审人视角的意见，作者本地状态留在本地
    expect('resolved' in notes[0]!).toBe(false)
  })

  it('refuses a render that never finished, or one that is not a review copy', async () => {
    const running = await makeHost({ jobStatus: 'running' })
    // 还在渲染：代理文件可能只有半截，传上去就是一条播不动的链接
    await expect(call(running.handler, 'review/upload', { timelineId: running.timelineId }))
      .rejects.toThrow(/还在渲染（100%）/)

    // 普通成片：任务记的是 `.mp4`，没有审片清单，硬发出去评审人没有留言入口
    const plain = await makeHost({ withSidecar: false })
    await expect(call(plain.handler, 'review/upload', { timelineId: plain.timelineId }))
      .rejects.toThrow(/还没有导出完成的审片包/)
    // 点名那一条时说得更具体：它不是审片包
    await expect(call(plain.handler, 'review/upload', { timelineId: plain.timelineId, renderId: 'render-1' }))
      .rejects.toThrow(/不是审片包/)
  })

  it('says to sign in instead of uploading without a token', async () => {
    // 建包走主站 jwtAuth：没有登录态就别发请求，否则用户只会看到一个 401
    const anonymous = await makeHost({ withoutAuth: true })
    await expect(call(anonymous.handler, 'review/upload', { timelineId: anonymous.timelineId }))
      .rejects.toThrow(/还没登录 threevideo 网站账号/)
  })
})

describe('review/shares：发出去过的链接', () => {
  it('returns what was sent, newest first, and drops them with the timeline', async () => {
    const { store, handler, timelineId } = await makeHost()
    const server = await fakeServer()
    await call(handler, 'review/upload', { timelineId, baseUrl: server.base })

    const listed = await call<{ shares: ReviewShare[] }>(handler, 'review/shares', { timelineId })
    expect(listed.shares.map(share => share.reviewId)).toEqual(['rv_abcdefghijklmnopqrstuvwxyz'])
    // 落盘的形状对得上：不是只在内存里活着
    const onDisk = JSON.parse(await readFile(join(store.directory, 'workbench.json'), 'utf8')) as {
      reviewShares?: Array<{ timelineId: string; shares: ReviewShare[] }>
    }
    expect(onDisk.reviewShares?.[0]?.timelineId).toBe(timelineId)

    await store.removeTimeline(timelineId)
    expect(await store.listReviewShares(timelineId)).toEqual([])
  })
})
