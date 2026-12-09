/**
 * 审片包上传（`P2-3` L1 服务端那一半的客户端侧）。
 *
 * 为什么用一个**真的本地 HTTP 服务端**而不是替身：这条链要验的正是线路上发生的事——
 * 请求顺序（建包 → 传片 → 传字幕 → 收尾）、流式上传的字节数与 `content-length`、
 * `manageToken` 有没有进 `Authorization`。把这些换成对象替身，就只剩「调了这个函数」，
 * 而真正会坏的地方（漏传字幕、状态码被当成成功、评论状态被写上去）全测不到。
 */
import { createServer, type Server } from 'node:http'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildReviewManifest, type ReviewManifest } from '../src/workbench/review-package.ts'
import {
  ReviewUploadError, normalizeReviewBaseUrl, buildReviewCreatePayload, uploadReviewPackage,
} from '../src/workbench/review-upload.ts'

const dirs: string[] = []
const servers: Server[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => { server.close(() => { resolve() }) })))
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function temp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-review-upload-'))
  dirs.push(dir)
  return dir
}

interface Captured {
  readonly method: string
  readonly path: string
  readonly headers: Record<string, string | string[] | undefined>
  readonly bytes: number
  readonly body: string
}

/** 假审片服务：按契约回三个响应，并把收到的每个请求记下来。 */
async function fakeServer(options: {
  readonly createStatus?: number
  readonly uploadStatus?: number
  readonly finalizeStatus?: number
} = {}): Promise<{ base: string; requests: Captured[] }> {
  const requests: Captured[] = []
  let base = ''
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const body = Buffer.concat(chunks)
      const path = new URL(request.url ?? '/', 'http://localhost').pathname
      requests.push({
        method: request.method ?? '', path, headers: request.headers,
        bytes: body.byteLength, body: body.toString('utf8'),
      })
      const json = (status: number, payload: unknown): void => {
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(JSON.stringify(payload))
      }
      if (request.method === 'POST' && path === '/v1/reviews') {
        const status = options.createStatus ?? 201
        if (status !== 201) {
          json(status, { error: { code: 'EMPTY_TIMELINE', message: 'targets 为空：这条时间轴还没有画面片段' } })
          return
        }
        json(201, {
          reviewId: 'rv_abcdefghijklmnopqrstuvwxyz',
          reviewUrl: `${base}/r/rv_abcdefghijklmnopqrstuvwxyz`,
          uploadUrl: `${base}/v1/upload/rv_abcdefghijklmnopqrstuvwxyz?token=mt_test`,
          manageToken: 'mt_test',
          import: { imported: 2, skipped: [{ index: 1, reason: 'unknown-target' }] },
        })
        return
      }
      if (request.method === 'PUT' && path.startsWith('/v1/upload/')) {
        response.writeHead(options.uploadStatus ?? 204)
        response.end()
        return
      }
      if (request.method === 'PUT' && path.endsWith('/subtitle')) {
        response.writeHead(204)
        response.end()
        return
      }
      if (request.method === 'POST' && path.endsWith('/finalize')) {
        const status = options.finalizeStatus ?? 200
        if (status !== 200) {
          json(status, { error: { code: 'BAD_MANAGE_TOKEN', message: '需要 manageToken（Authorization: Bearer）' } })
          return
        }
        json(200, { reviewUrl: `${base}/r/rv_abcdefghijklmnopqrstuvwxyz` })
        return
      }
      json(404, { error: { code: 'NOT_FOUND', message: `没有这个接口：${request.method} ${path}` } })
    })
  })
  servers.push(server)
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', () => { resolve() }) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('假服务没拿到端口')
  base = `http://127.0.0.1:${address.port}`
  return { base, requests }
}

/** 一份最小清单：一个锚点、一段 4 秒、无字幕。 */
function manifest(): ReviewManifest {
  return buildReviewManifest({
    timeline: {
      schemaVersion: 1, id: 'tml-1', projectId: 'prj-1', name: '第1集', frameRate: 30,
      tracks: [{ id: 'v1', kind: 'video', clips: [{ id: 'c1', startMs: 0, durationMs: 4000, assetPath: 'C:\\out\\a.mp4' }] }],
      burnSubtitles: true, createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z',
    },
    project: { id: 'prj-1', name: '霓虹雨夜' },
    fileName: '霓虹雨夜-第1集-审片.mp4',
    now: () => new Date('2026-12-05T00:00:00.000Z'),
  })
}

describe('审片包上传：按契约走完四步', () => {
  it('creates, streams the proxy, uploads the subtitles and finalizes in that order', async () => {
    const server = await fakeServer()
    const dir = await temp()
    const proxyPath = join(dir, 'proxy.mp4')
    // 256 KB 而不是几字节：一次写不完，能看到它真是边读边发
    const proxy = Buffer.alloc(256 * 1024, 7)
    await writeFile(proxyPath, proxy)
    const subtitlePath = join(dir, 'proxy.srt')
    await writeFile(subtitlePath, '1\n00:00:00,000 --> 00:00:02,000\n第一句\n')

    const result = await uploadReviewPackage({
      baseUrl: `${server.base}/`, bearer: 'jwt_test', manifest: manifest(), proxyPath, subtitlePath,
    })

    expect(server.requests.map(request => `${request.method} ${request.path}`)).toEqual([
      'POST /v1/reviews',
      'PUT /v1/upload/rv_abcdefghijklmnopqrstuvwxyz',
      'PUT /v1/reviews/rv_abcdefghijklmnopqrstuvwxyz/subtitle',
      'POST /v1/reviews/rv_abcdefghijklmnopqrstuvwxyz/finalize',
    ])
    // 建包走主站 jwtAuth：这一步没带上 token 就会被 401 挡在门外
    expect(server.requests[0]!.headers.authorization).toBe('Bearer jwt_test')
    // 媒体那一步：字节数与文件一致、类型对、显式带长度（服务端靠它拦 413）
    const upload = server.requests[1]!
    expect(upload.bytes).toBe(proxy.byteLength)
    expect(upload.headers['content-type']).toBe('video/mp4')
    expect(upload.headers['content-length']).toBe(String(proxy.byteLength))
    // 字幕与收尾都要带 manageToken：缺了服务端会 403，而「看起来传成功了」才最坑
    expect(server.requests[2]!.headers.authorization).toBe('Bearer mt_test')
    expect(server.requests[3]!.headers.authorization).toBe('Bearer mt_test')
    // 建包载荷是清单的一份投影：锚点/时长/档位都要在
    const created = JSON.parse(server.requests[0]!.body) as Record<string, unknown>
    expect(created.timelineId).toBe('tml-1')
    expect(created.durationMs).toBe(4000)
    expect(created.proxy).toEqual({ width: 640, height: 360, bitrateKbps: 800 })
    expect((created.targets as unknown[]).length).toBe(1)

    expect(result.reviewUrl).toBe(`${server.base}/r/rv_abcdefghijklmnopqrstuvwxyz`)
    expect(result.uploadedBytes).toBe(proxy.byteLength)
    expect(result.subtitleUploaded).toBe(true)
    // 后端拒收的条目要如实回传，界面才能点名
    expect(result.notesSkipped).toEqual([{ index: 1, reason: 'unknown-target' }])
  })

  it('does not upload subtitles when the .srt is missing or blank, and says so', async () => {
    const server = await fakeServer()
    const dir = await temp()
    const proxyPath = join(dir, 'proxy.mp4')
    await writeFile(proxyPath, Buffer.alloc(1024, 1));
    const blankPath = join(dir, 'blank.srt')
    await writeFile(blankPath, '   \n')

    const result = await uploadReviewPackage({
      baseUrl: server.base, manifest: manifest(), proxyPath, subtitlePath: blankPath,
    })

    // 空白字幕也传上去，浏览器会挂一个空 track，评审人以为字幕坏了
    expect(server.requests.map(request => request.path)).toEqual([
      '/v1/reviews', '/v1/upload/rv_abcdefghijklmnopqrstuvwxyz', '/v1/reviews/rv_abcdefghijklmnopqrstuvwxyz/finalize',
    ])
    expect(result.subtitleUploaded).toBe(false)
  })

  it('refuses to upload an empty or missing proxy instead of creating a dead link', async () => {
    const server = await fakeServer()
    const dir = await temp()
    await expect(uploadReviewPackage({
      baseUrl: server.base, manifest: manifest(), proxyPath: join(dir, 'nope.mp4'),
    })).rejects.toBeInstanceOf(ReviewUploadError)
    // 连建包都不该发：先建后传失败了，服务器上就多一条永远没画面的链接
    expect(server.requests).toEqual([])
  })

  it('surfaces the backend code and the failing step instead of a generic error', async () => {
    const server = await fakeServer({ createStatus: 422 })
    const dir = await temp()
    const proxyPath = join(dir, 'proxy.mp4')
    await writeFile(proxyPath, Buffer.alloc(64, 1))
    const failure = await uploadReviewPackage({
      baseUrl: server.base, manifest: manifest(), proxyPath,
    }).catch(error => error as ReviewUploadError)
    expect(failure).toBeInstanceOf(ReviewUploadError)
    expect(failure.stage).toBe('建包')
    expect(failure.status).toBe(422)
    expect(failure.code).toBe('EMPTY_TIMELINE')
    expect(failure.message).toContain('建包失败')
    expect(failure.message).toContain('targets 为空')
  })

  it('reports a rejected upload (413) and never reaches finalize', async () => {
    const server = await fakeServer({ uploadStatus: 413 })
    const dir = await temp()
    const proxyPath = join(dir, 'proxy.mp4')
    await writeFile(proxyPath, Buffer.alloc(64, 1))
    const failure = await uploadReviewPackage({
      baseUrl: server.base, manifest: manifest(), proxyPath,
    }).catch(error => error as ReviewUploadError)
    expect(failure.stage).toBe('上传代理视频')
    expect(failure.status).toBe(413)
    // 没 finalize：那条链接不该被标成 ready（评审人打开会是 409）
    expect(server.requests.some(request => request.path.endsWith('/finalize'))).toBe(false)
  })
})

describe('建包载荷：评论只上行，不认本地状态', () => {
  it('strips resolved so the reviewer never sees the author\'s local "done" marks', () => {
    // 「已处理」是作者本地的事（`I-2` 单向默认）。后端 import 路径是接受 resolved 的，
    // 顺手带上去就等于把作者的进度写进了评审人看到的页面。
    const payload = buildReviewCreatePayload(manifest(), [
      { id: 'n1', targetKind: 'clip', targetId: 'c1', atMs: 500, author: '导演', body: '这里太快', resolved: true },
    ])
    const notes = payload.notes as Array<Record<string, unknown>>
    expect(notes).toHaveLength(1)
    expect(notes[0]).toEqual({ targetKind: 'clip', targetId: 'c1', atMs: 500, author: '导演', body: '这里太快' })
    expect('resolved' in notes[0]!).toBe(false)
  })

  it('omits the notes field entirely when there is nothing to carry up', () => {
    // 空数组会让服务端多跑一遍导入、并在响应里多一个 `import: {imported: 0}`，
    // 界面拿它当「评论被拒了」就会误报
    expect('notes' in buildReviewCreatePayload(manifest(), [])).toBe(false)
  })
})

describe('服务地址规整', () => {
  it('trims trailing slashes and keeps the path prefix', () => {
    expect(normalizeReviewBaseUrl('https://review.threevideo.com/')).toBe('https://review.threevideo.com')
    expect(normalizeReviewBaseUrl('  http://127.0.0.1:8080/review//  ')).toBe('http://127.0.0.1:8080/review')
  })

  it('refuses anything that is not http(s) or is not a URL at all', () => {
    // 拼出来才发现错就晚了：`ftp://` 要等到 fetch 才炸，错误信息跟真实原因差得远
    expect(() => normalizeReviewBaseUrl('ftp://review.example')).toThrow(/只支持 http\/https/)
    expect(() => normalizeReviewBaseUrl('review.threevideo.com')).toThrow(/不是合法 URL/)
    expect(() => normalizeReviewBaseUrl('   ')).toThrow(/是空的/)
  })
})
