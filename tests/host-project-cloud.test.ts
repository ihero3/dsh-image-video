/**
 * P2-3 L2-D：宿主把 projects/cloud-* 映射到根 `/v1/projects` 的证据。
 *
 * 用注入的 fetch 钉住 method / URL / token / body；冲突码与远端 syncJson
 * 必须穿过 RPC 信封，否则客户端的字段级差异面板拿不到素材。
 */
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createWorkbenchHandler } from '../src/host/rpc.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import { GenerationRegistry } from '../src/workbench/cancel.ts'
import { WorkflowRunner } from '../src/workbench/runner.ts'
import { RenderRegistry } from '../src/media/render-registry.ts'
import { RenderService } from '../src/media/render.ts'

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300, status,
    json: async () => body, text: async () => JSON.stringify(body),
  } as Response
}

async function machine(options: {
  cloudFetch: typeof fetch
  bearer?: string
}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-image-video-project-cloud-data-'))
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-image-video-project-cloud-out-'))
  const store = new WorkbenchStore({ directory: dataDir, now: () => new Date('2026-12-10T00:00:00.000Z') })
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
    cloudBaseUrl: 'https://www.example.test/',
    cloudFetch: options.cloudFetch,
    reviewAuth: async () => options.bearer,
  })
  async function call<T>(endpoint: string, payload?: unknown): Promise<T> {
    const result = await handler(endpoint, payload, new AbortController().signal, {} as never)
    if (!result.ok) throw Object.assign(new Error(result.error.message), { code: result.error.code, details: result.error.details })
    return result.value as T
  }
  return { handler, call }
}

const PROJECT = { id: 'pj_1', clientKey: 'prj-local-1', name: '测试项目', role: 'owner', latestRevision: 0 }

describe('云项目宿主端点（L2-D）', () => {
  it('顶层 {code,message} 的 401 要认成未登录，不能再抛"error 不是对象"', async () => {
    // 123 实测：GET /v1/projects 匿名返回
    // {"code":"UNAUTHORIZED","message":"Authorization header is required"}
    const fetchImpl = vi.fn(async () => response({
      code: 'UNAUTHORIZED', message: 'Authorization header is required',
    }, 401))
    const { handler } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    const result = await handler('projects/cloud-list', {}, new AbortController().signal, {} as never)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.message).toContain('还没登录')
  })

  it('cloud-list / cloud-create 打根 /v1/projects 并带 www token', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) =>
      response(init?.method === 'POST' ? { project: PROJECT } : { projects: [PROJECT] }))
    const { call } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    expect(await call<{ projects: typeof PROJECT[] }>('projects/cloud-list')).toEqual({ projects: [PROJECT] })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://www.example.test/v1/projects')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok-1')

    await call('projects/cloud-create', { name: '测试项目', clientKey: 'prj-local-1' })
    const [createUrl, createInit] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit]
    expect(createInit.method).toBe('POST')
    expect(createUrl).toBe('https://www.example.test/v1/projects')
    expect(JSON.parse(String(createInit.body))).toEqual({ name: '测试项目', clientKey: 'prj-local-1' })
  })

  it('非冲突错误也把服务端 code 穿信封（EN 界面靠它换本地文案）', async () => {
    // 服务端实际返回顶层 {code,message}；403 没有冲突素材，不能落到 workbench/failed，
    // 否则浏览器只剩中文 message 可用。
    const fetchImpl = vi.fn(async () => response({ code: 'FORBIDDEN_ROLE', message: '当前角色不能提交' }, 403))
    const { handler } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    const result = await handler('projects/cloud-list', {}, new AbortController().signal, {} as never)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('FORBIDDEN_ROLE')
    expect(result.error.message).toContain('当前角色不能提交')
  })

  it('cloud-pull 带 revision 查询，304 映射成 modified=false', async () => {
    const fetchImpl = vi.fn(async () => response(undefined, 304))
    const { call } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    expect(await call('projects/cloud-pull', { projectId: 'pj_1', revision: 2 })).toEqual({ modified: false })
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://www.example.test/v1/projects/pj_1/sync?revision=2')
  })

  it('exactRevision=true 精确打历史版本端点，取回旧正文', async () => {
    const snapshot = {
      revision: 2, contentHash: 'sha-2', summary: { shots: 1 },
      syncJson: '{"v":2}', accountName: 'alice', createdAt: '2026-12-10T00:00:00Z',
    }
    const fetchImpl = vi.fn(async () => response(snapshot))
    const { call } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    expect(await call('projects/cloud-pull', { projectId: 'pj_1', revision: 2, exactRevision: true }))
      .toEqual({ modified: true, snapshot })
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://www.example.test/v1/projects/pj_1/revisions/2/sync')
  })

  it('cloud-push 的 409 带回冲突码与远端 syncJson', async () => {
    const current = {
      revision: 3, contentHash: 'sha-remote', summary: { shots: 2 },
      syncJson: '{"timeline":{"remote":true}}', accountName: 'alice', createdAt: '2026-12-10T00:00:00Z',
    }
    // 服务端实际返回顶层 {code,message}，不是 {error:{...}} —— 用真形状钉住。
    const fetchImpl = vi.fn(async () => response({
      code: 'SYNC_CONFLICT', message: '远端已有更新版本',
      current, yours: { summary: { shots: 9 } },
    }, 409))
    const { handler } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    const result = await handler('projects/cloud-push', {
      projectId: 'pj_1', baseRevision: 2, contentHash: 'sha-y',
      summary: { shots: 9 }, syncJson: '{"timeline":{}}',
    }, new AbortController().signal, {} as never)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('SYNC_CONFLICT')
    const details = result.error.details as { conflict: { current: typeof current; yours: { summary: { shots: number } } } }
    expect(details.conflict.current.syncJson).toBe(current.syncJson)
    expect(details.conflict.yours.summary.shots).toBe(9)
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(init.method).toBe('PUT')
    expect(url).toBe('https://www.example.test/v1/projects/pj_1/sync')
    expect(JSON.parse(String(init.body))).toEqual({
      baseRevision: 2, contentHash: 'sha-y', summary: { shots: 9 }, syncJson: '{"timeline":{}}',
    })
  })

  it('cloud-revisions / cloud-members 路径与载荷正确', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url)
      if (target.endsWith('/revisions')) return response({ revisions: [] })
      return response({ member: { projectId: 'pj_1', userId: 7, email: 'e@example.com', role: 'editor' } })
    })
    const { call } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    await call('projects/cloud-revisions', { projectId: 'pj_1' })
    await call('projects/cloud-members', { projectId: 'pj_1', email: 'e@example.com', role: 'editor' })
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://www.example.test/v1/projects/pj_1/revisions')
    expect(fetchImpl.mock.calls[1]?.[0]).toBe('https://www.example.test/v1/projects/pj_1/members')
    expect((fetchImpl.mock.calls[1]?.[1] as RequestInit).method).toBe('POST')
  })

  it('未登录明确报错，且不发匿名请求', async () => {
    const fetchImpl = vi.fn(async () => response({ projects: [] }))
    const { handler } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: undefined })
    const result = await handler('projects/cloud-list', {}, new AbortController().signal, {} as never)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.message).toContain('先登录再同步云端项目')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
