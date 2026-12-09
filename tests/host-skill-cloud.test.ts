/**
 * 云端技能库 B3 的宿主闭环：用注入的 fetch 钉住真实 HTTP 形状，
 * 再确认拉回来的包走的仍然是 `skills/import-pack` 的本地纪律（同 id 副本、不覆盖）。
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
import type { SkillRecord } from '../src/workbench/skills.ts'

const PACK = {
  id: 'pack-uuid-1', slug: 'starter', name: '云端入门包', description: '',
  version: '1.0.0', visibility: 'official', origin: 'builtin',
  updatedAt: '2026-12-09T00:00:00Z',
}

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
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-image-video-cloud-data-'))
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-image-video-cloud-out-'))
  const store = new WorkbenchStore({ directory: dataDir, now: () => new Date('2026-12-09T00:00:00.000Z') })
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
    cloudBaseUrl: 'https://skill.example.test',
    cloudFetch: options.cloudFetch,
    reviewAuth: async () => options.bearer,
  })
  async function ok<T>(endpoint: string, payload?: unknown): Promise<T> {
    const result = await handler(endpoint, payload, new AbortController().signal, {} as never)
    if (!result.ok) throw new Error(`${endpoint}: ${result.error.code} ${result.error.message}`)
    return result.value as T
  }
  return { ok, handler }
}

describe('云端技能库宿主端点（B3）', () => {
  it('cloud-list 带 token 请求 packs 端点并把元数据交回界面', async () => {
    const fetchImpl = vi.fn(async () => response({ packs: [PACK], total: 1 }))
    const { ok } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    const result = await ok<{ packs: typeof PACK[] }>('skills/cloud-list')
    expect(result.packs[0]?.slug).toBe('starter')
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://skill.example.test/api/v1/skills/packs')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok-1')
  })

  it('cloud-sync 取原料拼包后落到本地库，同 id 仍是副本', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const target = String(url)
      if (target.endsWith('/packs/pack-uuid-1?version=1.0.0')) {
        return response({
          pack: PACK, name: PACK.name, version: PACK.version,
          skills: [{ kind: 'director', id: 'cloud-director', name: '云端导演', description: '', prompt: '云端提示词' }],
          prompts: [], workflows: [], counts: { skills: 1, prompts: 0, workflows: 0 },
        })
      }
      throw new Error(`未预期的请求：${target}`)
    })
    const { ok } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    await ok('skills/save', { kind: 'director', id: 'cloud-director', name: '我改过的版本', prompt: '本地版本' })

    const synced = await ok<{
      imported: { skills: number; copied: string[]; rejected: unknown[] }
      pack: { name: string; version: string; checksum: string; skills: number }
    }>('skills/cloud-sync', { id: 'pack-uuid-1', version: '1.0.0' })
    expect(synced.pack).toMatchObject({ name: PACK.name, version: '1.0.0', skills: 1 })
    expect(synced.pack.checksum).toMatch(/^[a-f0-9]{64}$/)
    expect(synced.imported.skills).toBe(1)
    expect(synced.imported.copied).toEqual(['cloud-director → cloud-director-copy'])
    expect(synced.imported.rejected).toEqual([])

    const listed = await ok<{ skills: SkillRecord[] }>('skills/list')
    const skills = listed.skills
    const userIds = skills.filter(skill => !skill.builtin).map(skill => skill.id)
    expect(userIds).toHaveLength(2)
    expect(userIds).toEqual(expect.arrayContaining(['cloud-director', 'cloud-director-copy']))
    expect(skills.find(skill => skill.id === 'cloud-director')?.prompt).toBe('本地版本')
  })

  it('没登录就不发请求，错误直接说清去登录', async () => {
    const fetchImpl = vi.fn(async () => response({ packs: [] }))
    const { handler } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: undefined })
    const result = await handler('skills/cloud-list', {}, new AbortController().signal, {} as never)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toContain('先登录')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
