/**
 * P2-4 L3-A 成片上传在宿主侧的三个端点：真本地 HTTP 服务端 + 真文件流。
 *
 * 为什么不用替身：这条链要验的正是线路上发生的事——「申请地址 → 直传字节 → 确认」
 * 的**顺序**、`content-length` 是不是文件真实大小、失败时待确认行有没有被删掉。
 * 换成对象替身就只剩「调了这个函数」，而会坏的地方（漏一步确认、1 GB 空文件蒙混、
 * 传失败的幽灵条目）全测不到。
 */
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FFMPEG, hasFfmpeg } from './ffmpeg-path.ts'
import { createWorkbenchHandler } from '../src/host/rpc.ts'
import { uploadCloudMedia } from '../src/workbench/project-media-upload.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import { GenerationRegistry } from '../src/workbench/cancel.ts'
import { WorkflowRunner } from '../src/workbench/runner.ts'
import { RenderRegistry } from '../src/media/render-registry.ts'
import { RenderService } from '../src/media/render.ts'

const servers: Server[] = []
const dirs: string[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => { server.close(() => { resolve() }) })))
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

interface Captured {
  readonly method: string
  readonly path: string
  readonly headers: Record<string, string | string[] | undefined>
  readonly bytes: number
  readonly body: string
}

/** 假成片服务：按契约回四个响应，并记录每个请求（含 PUT 的真实字节数）。 */
async function fakeServer(options: {
  readonly confirmStatus?: number
  readonly media?: readonly unknown[]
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
      if (request.method === 'POST' && path === '/v1/projects/pj_1/media/upload-url') {
        json(200, { mediaId: 'md_1', uploadUrl: `${base}/upload/md_1`, expiresAt: '2026-12-11T12:00:00.000Z' })
        return
      }
      if (request.method === 'PUT' && path === '/upload/md_1') {
        response.writeHead(204)
        response.end()
        return
      }
      if (request.method === 'POST' && path === '/v1/projects/pj_1/media') {
        if (options.confirmStatus !== undefined) {
          json(options.confirmStatus, { error: { code: 'MEDIA_NOT_UPLOADED', message: '对象不存在或大小为 0' } })
          return
        }
        json(200, {
          media: {
            id: 'md_1', kind: 'video', fileName: '成片.mp4', bytes: 2048, durationMs: 0,
            width: 0, height: 0, revision: 3, accountName: 'alice', createdAt: '2026-12-11T00:00:00.000Z',
            url: `${base}/download/md_1`,
          },
        })
        return
      }
      if (request.method === 'DELETE' && path === '/v1/projects/pj_1/media/md_1') {
        json(200, { success: true })
        return
      }
      if (request.method === 'GET' && path === '/v1/projects/pj_1/media') {
        json(200, {
          media: options.media ?? [{
            id: 'md_1', kind: 'video', fileName: '成片.mp4', bytes: 2048, durationMs: 0,
            width: 0, height: 0, revision: 3, accountName: 'alice', createdAt: '2026-12-11T00:00:00.000Z',
            url: `${base}/download/md_1`,
          }],
        })
        return
      }
      json(404, { error: { code: 'NOT_FOUND', message: `没有这个路径 ${path}` } })
    })
  })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', () => { resolve() }) })
  servers.push(server)
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('本地服务没起来')
  base = `http://127.0.0.1:${address.port}`
  return { base, requests }
}

async function machine(base: string) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-media-data-'))
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-media-out-'))
  dirs.push(dataDir, outputsDir)
  const store = new WorkbenchStore({ directory: dataDir, now: () => new Date('2026-12-11T00:00:00.000Z') })
  const handler = createWorkbenchHandler({
    provider: 'threevideo', outputsDir, store,
    registry: new GenerationRegistry(),
    runner: new WorkflowRunner({
      store,
      generateImage: { async execute() { return { localPath: join(outputsDir, 'x.png'), bytes: 1 } } },
      generateVideo: { async execute() { return { videoPath: join(outputsDir, 'x.mp4'), bytes: 1 } } },
    }),
    renders: new RenderRegistry({ render: new RenderService({ outputsDir }), registerAsset: async () => undefined }),
    defaults: () => ({
      mediaMode: 'image', imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: null,
      videoProvider: 'threevideo', videoAspectRatio: '16:9', videoDuration: 5,
    }),
    cloudBaseUrl: `${base}/`,
    reviewAuth: async () => 'tk_test',
  })
  async function call<T>(endpoint: string, payload?: unknown): Promise<T> {
    const result = await handler(endpoint, payload, new AbortController().signal, {} as never)
    if (!result.ok) throw Object.assign(new Error(result.error.message), { code: result.error.code, details: result.error.details })
    return result.value as T
  }
  return { call, outputsDir }
}

describe('云端成片宿主端点（L3-A6）', () => {
  it('上传走「申请地址 → 直传字节 → 确认」三步，字节数与文件名都对得上', async () => {
    const server = await fakeServer()
    const { call, outputsDir } = await machine(server.base)
    const videoPath = join(outputsDir, '成片.mp4')
    await writeFile(videoPath, Buffer.alloc(2048, 7))

    const result = await call<{ media: { id: string; fileName: string; revision: number } }>(
      'projects/cloud-media-upload',
      { projectId: 'pj_1', path: videoPath, revision: 3 },
    )
    expect(result.media.id).toBe('md_1')
    expect(result.media.revision).toBe(3)

    // 顺序必须钉死：先申请、再 PUT、最后确认，确认之后不许再来一次 PUT
    expect(server.requests.map(item => `${item.method} ${item.path}`)).toEqual([
      'POST /v1/projects/pj_1/media/upload-url',
      'PUT /upload/md_1',
      'POST /v1/projects/pj_1/media',
    ])
    const put = server.requests[1]!
    expect(put.bytes).toBe(2048)
    expect(put.headers['content-length']).toBe('2048')
    expect(put.headers['content-type']).toBe('video/mp4')
    // 申请与确认都要带 www 登录态；PUT 是 presigned，不带 Authorization（带了反而可能 403）
    expect(server.requests[0]!.headers.authorization).toBe('Bearer tk_test')
    expect(server.requests[2]!.headers.authorization).toBe('Bearer tk_test')
    expect(put.headers.authorization).toBeUndefined()
    // 申请体里的 fileName 只有文件名，不能带盘符路径；内容哈希供服务端去重
    expect(JSON.parse(server.requests[0]!.body)).toMatchObject({
      kind: 'video', fileName: '成片.mp4', bytes: 2048, revision: 3,
      contentHash: createHash('sha256').update(Buffer.alloc(2048, 7)).digest('hex'),
    })
  })

  it('服务端命中同内容去重时只回既有条目，跳过 PUT 与确认', async () => {
    const existing = {
      id: 'md_1', kind: 'video', fileName: '成片.mp4', bytes: 2048, durationMs: 0,
      width: 0, height: 0, revision: 3, accountName: 'alice', createdAt: '2026-12-11T00:00:00.000Z',
    }
    const requests: string[] = []
    const server = createServer((request, response) => {
      requests.push(`${request.method} ${request.url}`)
      request.resume()
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ duplicate: true, media: existing }))
      })
    })
    await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', () => { resolve() }) })
    servers.push(server)
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('本地服务没起来')
    const { outputsDir } = await machine(`http://127.0.0.1:${address.port}`)
    const videoPath = join(outputsDir, '成片.mp4')
    await writeFile(videoPath, Buffer.alloc(2048, 7))

    const media = await uploadCloudMedia({
      cloud: { baseUrl: `http://127.0.0.1:${address.port}`, bearer: 'tk_test' },
      projectId: 'pj_1', filePath: videoPath, revision: 3,
    })
    expect(media).toEqual(existing)
    expect(requests).toEqual(['POST /v1/projects/pj_1/media/upload-url'])
  })

  it('探测到的时长/分辨率必须进申请体（服务端只做 HEAD，不送就恒为 0）', async () => {
    const server = await fakeServer()
    const { outputsDir } = await machine(server.base)
    const videoPath = join(outputsDir, '成片.mp4')
    await writeFile(videoPath, Buffer.alloc(2048, 7))

    await uploadCloudMedia({
      cloud: { baseUrl: server.base, bearer: 'tk_test' },
      projectId: 'pj_1',
      filePath: videoPath,
      revision: 3,
      probe: async () => ({ durationMs: 2000, width: 640, height: 360 }),
    })
    expect(JSON.parse(server.requests[0]!.body)).toMatchObject({
      durationMs: 2000, width: 640, height: 360,
    })
  })

  it('探测不到就不发这几个字段，且不影响上传（网页靠媒体自身元数据也能播）', async () => {
    for (const probe of [
      async (): Promise<undefined> => undefined,          // ffmpeg 不可用 / 解析不出来
      async (): Promise<never> => { throw new Error('ffmpeg 崩了') },
      async () => ({ durationMs: 0, width: 0, height: 0 }), // 探到了但全是 0，等于没探到
    ]) {
      const server = await fakeServer()
      const { outputsDir } = await machine(server.base)
      const videoPath = join(outputsDir, '成片.mp4')
      await writeFile(videoPath, Buffer.alloc(16, 1))

      const media = await uploadCloudMedia({
        cloud: { baseUrl: server.base, bearer: 'tk_test' },
        projectId: 'pj_1', filePath: videoPath, probe,
      })
      expect(media.id).toBe('md_1')
      const body = JSON.parse(server.requests[0]!.body) as Record<string, unknown>
      // 协议层对这三项有 `?? 0` 的默认值（服务端也用 0 表示"未探测"），所以这里
      // 断言的是"没有被真值污染"：探测失败不能把垃圾数字带上去。
      expect(body.durationMs ?? 0).toBe(0)
      expect(body.width ?? 0).toBe(0)
      expect(body.height ?? 0).toBe(0)
    }
  })

  it.skipIf(!hasFfmpeg)('真 mp4 走宿主端点时，申请体带的是 ffmpeg 实测的时长与分辨率', async () => {
    const server = await fakeServer()
    const { call, outputsDir } = await machine(server.base)
    const videoPath = join(outputsDir, '真片.mp4')
    await new Promise<void>((resolve, reject) => {
      const child = spawn(FFMPEG, [
        '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=25:duration=1',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', videoPath,
      ], { stdio: 'ignore' })
      child.on('error', reject)
      child.on('exit', code => (code === 0 ? resolve() : reject(new Error(`ffmpeg exit ${String(code)}`))))
    })

    await call('projects/cloud-media-upload', { projectId: 'pj_1', path: videoPath })
    const body = JSON.parse(server.requests[0]!.body) as Record<string, number>
    expect(body.width).toBe(160)
    expect(body.height).toBe(120)
    // ffmpeg 自己报 1.00s，允许 ±100ms 的封装取整
    expect(body.durationMs).toBeGreaterThan(900)
    expect(body.durationMs).toBeLessThan(1100)
  })

  it('确认被 409 拒掉时报 MEDIA_NOT_UPLOADED，并把待确认行删掉（不留幽灵条目）', async () => {
    const server = await fakeServer({ confirmStatus: 409 })
    const { call, outputsDir } = await machine(server.base)
    await writeFile(join(outputsDir, '成片.mp4'), Buffer.alloc(16, 1))

    const failure = await call('projects/cloud-media-upload', {
      projectId: 'pj_1', path: join(outputsDir, '成片.mp4'),
    }).then(() => undefined, (error: Error & { code?: string }) => error)
    expect(failure?.code).toBe('MEDIA_NOT_UPLOADED')
    // 回滚：409 之后必须有一次 DELETE，否则列表里留一条 bytes=0 的幽灵
    expect(server.requests.map(item => `${item.method} ${item.path}`)).toEqual([
      'POST /v1/projects/pj_1/media/upload-url',
      'PUT /upload/md_1',
      'POST /v1/projects/pj_1/media',
      'DELETE /v1/projects/pj_1/media/md_1',
    ])
  })

  it('空文件不发请求就失败；outputs 之外的文件进不来', async () => {
    const server = await fakeServer()
    const { call, outputsDir } = await machine(server.base)
    await writeFile(join(outputsDir, '空.mp4'), '')
    const empty = await call('projects/cloud-media-upload', {
      projectId: 'pj_1', path: join(outputsDir, '空.mp4'),
    }).then(() => undefined, (error: Error) => error)
    expect(empty?.message).toContain('文件不存在或为空')
    expect(server.requests).toHaveLength(0)

    const outside = await call('projects/cloud-media-upload', {
      projectId: 'pj_1', path: join(outputsDir, '..', '别处.mp4'),
    }).then(() => undefined, (error: Error) => error)
    expect(outside?.message).toContain('只能上传 outputs 目录里的成片')
    expect(server.requests).toHaveLength(0)
  })

  it('mkv 在本地就拒、零请求：网页播放器放不了 matroska', async () => {
    const server = await fakeServer()
    const { call, outputsDir } = await machine(server.base)
    await writeFile(join(outputsDir, '成片.mkv'), Buffer.alloc(64, 3))

    const failure = await call('projects/cloud-media-upload', {
      projectId: 'pj_1', path: join(outputsDir, '成片.mkv'),
    }).then(() => undefined, (error: Error & { code?: string }) => error)
    expect(failure?.code).toBe('MEDIA_BAD_NAME')
    expect(failure?.message).toContain('.mkv')
    // 本地拒的意义就在这里：不去申请地址、不落待确认行，白等一次往返
    expect(server.requests).toHaveLength(0)
  })

  it('m4v 用 video/x-m4v；无扩展名交给服务端按 kind 兜底', async () => {
    const server = await fakeServer()
    const { call, outputsDir } = await machine(server.base)
    await writeFile(join(outputsDir, '成片.m4v'), Buffer.alloc(32, 9))
    await call('projects/cloud-media-upload', { projectId: 'pj_1', path: join(outputsDir, '成片.m4v') })
    expect(server.requests.find(item => item.method === 'PUT')?.headers['content-type']).toBe('video/x-m4v')

    server.requests.length = 0
    await writeFile(join(outputsDir, '第01集成片'), Buffer.alloc(32, 9))
    await call('projects/cloud-media-upload', { projectId: 'pj_1', path: join(outputsDir, '第01集成片') })
    // 无扩展名：本地不猜 MIME，申请体里的文件名照原文发，服务端按 kind 兜底成 mp4
    expect(server.requests[0]!.path).toBe('/v1/projects/pj_1/media/upload-url')
    expect(JSON.parse(server.requests[0]!.body)).toMatchObject({ kind: 'video', fileName: '第01集成片' })
  })

  it('列表回媒体条目与网页端地址，删除走 DELETE', async () => {    const server = await fakeServer()
    const { call } = await machine(server.base)
    const listed = await call<{ media: readonly { id: string; url?: string }[]; webUrl: string }>(
      'projects/cloud-media-list', { projectId: 'pj_1' },
    )
    expect(listed.media).toHaveLength(1)
    expect(listed.media[0]!.url).toContain('/download/md_1')
    expect(listed.webUrl).toBe(`${server.base}/projects/pj_1`)

    const removed = await call<{ deleted: boolean }>('projects/cloud-media-delete', {
      projectId: 'pj_1', mediaId: 'md_1',
    })
    expect(removed.deleted).toBe(true)
    expect(server.requests.at(-1)?.method).toBe('DELETE')
  })
})
