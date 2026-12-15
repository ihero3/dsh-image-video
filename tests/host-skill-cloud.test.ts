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
import { buildSkillPack } from '../src/workbench/skill-pack.ts'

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

  it('cloud-sync 取原料拼包后落到本地库，同 id 仍是副本，并记下订阅', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url)
      if (target.endsWith('/packs/pack-uuid-1?version=1.0.0')) {
        return response({
          pack: PACK, name: PACK.name, version: PACK.version,
          skills: [{ kind: 'director', id: 'cloud-director', name: '云端导演', description: '', prompt: '云端提示词' }],
          prompts: [], workflows: [], counts: { skills: 1, prompts: 0, workflows: 0 },
        })
      }
      // B4：导入成功后宿主再把"我手上有哪一版"记到云端。
      if (target.endsWith('/skills/subscribe') && init?.method === 'POST') {
        return response({ subscription: { packSlug: 'starter', available: true, version: '1.0.0', lockedVersion: '1.0.0' } })
      }
      throw new Error(`未预期的请求：${target}`)
    })
    const { ok } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    await ok('skills/save', { kind: 'director', id: 'cloud-director', name: '我改过的版本', prompt: '本地版本' })

    const synced = await ok<{
      imported: { skills: number; copied: string[]; rejected: unknown[] }
      pack: { name: string; version: string; checksum: string; skills: number }
      subscribed: boolean
      subscribeError?: string
    }>('skills/cloud-sync', { id: 'pack-uuid-1', version: '1.0.0' })
    expect(synced.pack).toMatchObject({ name: PACK.name, version: '1.0.0', skills: 1 })
    expect(synced.pack.checksum).toMatch(/^[a-f0-9]{64}$/)
    expect(synced.imported.skills).toBe(1)
    expect(synced.imported.copied).toEqual(['cloud-director → cloud-director-copy'])
    expect(synced.imported.rejected).toEqual([])
    expect(synced.subscribed).toBe(true)
    expect(synced.subscribeError).toBeUndefined()

    // 订阅打的是 slug + 刚导入的版本（锁定版本，云端发新版才能报"有更新"）。
    const subscribeCall = fetchImpl.mock.calls.find(([url]) => String(url).endsWith('/skills/subscribe'))
    expect(subscribeCall).toBeDefined()
    expect(JSON.parse(String((subscribeCall?.[1] as RequestInit).body))).toEqual({
      packSlug: 'starter', version: '1.0.0',
    })

    const listed = await ok<{ skills: SkillRecord[] }>('skills/list')
    const skills = listed.skills
    const userIds = skills.filter(skill => !skill.builtin).map(skill => skill.id)
    expect(userIds).toHaveLength(2)
    expect(userIds).toEqual(expect.arrayContaining(['cloud-director', 'cloud-director-copy']))
    expect(skills.find(skill => skill.id === 'cloud-director')?.prompt).toBe('本地版本')
  })

  it('订阅失败不推翻导入结果：技能已落地，只把原因带回去', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const target = String(url)
      if (target.endsWith('/packs/pack-uuid-1?version=1.0.0')) {
        return response({
          pack: PACK, name: PACK.name, version: PACK.version,
          skills: [{ kind: 'director', id: 'cloud-director', name: '云端导演', description: '', prompt: '云端提示词' }],
          prompts: [], workflows: [], counts: { skills: 1, prompts: 0, workflows: 0 },
        })
      }
      return response({ error: { message: '订阅关系写不进去' } }, 422)
    })
    const { ok } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    const synced = await ok<{ imported: { skills: number }; subscribed: boolean; subscribeError?: string }>(
      'skills/cloud-sync', { id: 'pack-uuid-1', version: '1.0.0' },
    )
    expect(synced.imported.skills).toBe(1)
    expect(synced.subscribed).toBe(false)
    expect(synced.subscribeError).toContain('订阅关系写不进去')
  })

  it('cloud-subscriptions 只回版本与指纹，老服务端 404 时降级为空清单', async () => {
    const fetchImpl = vi.fn(async () => response({
      subscriptions: [
        {
          packSlug: 'starter', available: true, name: '云端入门包', version: '2.0', lockedVersion: '1.0.0',
          visibility: 'official', fingerprint: 'fp-1', outdated: true,
          counts: { skills: 1, prompts: 0, workflows: 0 },
        },
      ],
      unavailable: 0, total: 1,
    }))
    const { ok } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    const result = await ok<{ subscriptions: { packSlug: string; outdated: boolean; fingerprint?: string }[] }>(
      'skills/cloud-subscriptions',
    )
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe('https://skill.example.test/api/v1/skills/sync')
    expect(result.subscriptions[0]).toMatchObject({ packSlug: 'starter', outdated: true, fingerprint: 'fp-1' })

    const missing = vi.fn(async () => response({ error: { message: 'not found' } }, 404))
    const fallback = await machine({ cloudFetch: missing as unknown as typeof fetch, bearer: 'tok-1' })
    const empty = await fallback.ok<{ subscriptions: unknown[] }>('skills/cloud-subscriptions')
    expect(empty.subscriptions).toEqual([])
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

describe('云端散条技能（B6）', () => {
  const DEFINITIONS = [
    {
      kind: 'director', id: 'libtv-a', slug: 'libtv-a', name: '云端分镜', description: '拆镜头',
      prompt: '云端正文', version: '1.0.0', origin: 'liblib.tv',
      sourceUrl: 'https://www.liblib.tv/skill/share?uuid=a', labels: ['liblib.tv', '分镜'],
    },
    {
      kind: 'reverse', id: 'libtv-b', slug: 'libtv-b', name: '云端逆向', description: '',
      prompt: '逆向正文', version: '1.0.0', origin: 'liblib.tv', labels: ['liblib.tv', '逆向'],
    },
  ]

  function definitionsFetch() {
    return vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('/skills/definitions')) return response({ skills: DEFINITIONS, total: 2 })
      throw new Error(`未预期的请求：${String(url)}`)
    })
  }

  it('cloud-definitions 只拉一次整批，正文不进界面，force 才重拉', async () => {
    const fetchImpl = definitionsFetch()
    const { ok } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    const result = await ok<{
      definitions: { slug: string; name: string; labels: readonly string[]; prompt?: string }[]
      total: number
    }>('skills/cloud-definitions')
    expect(result.total).toBe(2)
    expect(result.definitions[0]).toMatchObject({ slug: 'libtv-a', labels: ['liblib.tv', '分镜'] })
    expect(result.definitions[0]?.prompt).toBeUndefined()
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://skill.example.test/api/v1/skills/definitions?limit=1000')
    expect((fetchImpl.mock.calls[0]?.[1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok-1' })

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    await ok('skills/cloud-definitions')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    await ok('skills/cloud-definitions', { force: true })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('单条导入用宿主缓存取正文，同 id 再导生成副本且不覆盖本地改动', async () => {
    const { ok } = await machine({
      cloudFetch: definitionsFetch() as unknown as typeof fetch, bearer: 'tok-1',
    })
    const first = await ok<{ skill: SkillRecord; copied: boolean }>('skills/cloud-import-definition', { slug: 'libtv-a' })
    expect(first.copied).toBe(false)
    expect(first.skill).toMatchObject({
      id: 'libtv-a', kind: 'director', prompt: '云端正文',
      source: 'https://www.liblib.tv/skill/share?uuid=a',
    })

    await ok('skills/save', { kind: 'director', id: 'libtv-a', name: '我改过的版本', prompt: '本地正文' })
    const second = await ok<{ skill: SkillRecord; copied: boolean }>('skills/cloud-import-definition', { slug: 'libtv-a' })
    expect(second.copied).toBe(true)
    expect(second.skill).toMatchObject({ id: 'libtv-a-copy-1', name: '云端分镜（导入1）', prompt: '云端正文' })

    const listed = await ok<{ skills: SkillRecord[] }>('skills/list')
    expect(listed.skills.find(skill => skill.id === 'libtv-a')?.prompt).toBe('本地正文')
  })

  it('云端没有这条 slug 就报清楚，不凭空造一条本地技能', async () => {
    const { ok } = await machine({
      cloudFetch: definitionsFetch() as unknown as typeof fetch, bearer: 'tok-1',
    })
    await expect(ok('skills/cloud-import-definition', { slug: 'not-there' })).rejects.toThrow('云端没有这条技能')
    const listed = await ok<{ skills: SkillRecord[] }>('skills/list')
    expect(listed.skills.filter(skill => !skill.builtin)).toEqual([])
  })

  it('没登录不发请求，错误直接说去登录', async () => {
    const fetchImpl = definitionsFetch()
    const { handler } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: undefined })
    const result = await handler('skills/cloud-definitions', {}, new AbortController().signal, {} as never)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toContain('先登录')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('投稿与团队（B5）', () => {
  it('cloud-submit 把本地包投到 /skills/submit，本地库一个字节都不改', async () => {
    const pack = buildSkillPack({
      skills: [{ kind: 'director', id: 'shot-list', name: '分镜拆解', description: '', prompt: '按场次拆镜头' }],
      prompts: [{ id: 'hook', name: '开场钩子', text: '三秒内给冲突' }],
      workflows: [],
      name: '投稿包',
      version: '1.0',
    })
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url)
      if (target.endsWith('/skills/submit') && init?.method === 'POST') {
        return response({
          pack: {
            id: 'pack-sub-1', slug: 'sub-abcd1234-p', name: '投稿包', version: '1.0',
            status: 'pending', visibility: 'private',
          },
          counts: { skills: 1, prompts: 1, workflows: 0 },
        }, 201)
      }
      throw new Error(`未预期的请求：${target}`)
    })
    const { ok } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })

    const result = await ok<{
      submission: { id: string; status: string; counts: { skills: number; prompts: number } }
      rejected: unknown[]
    }>('skills/cloud-submit', {
      teamId: 7,
      base64: Buffer.from(JSON.stringify(pack), 'utf8').toString('base64'),
    })
    expect(result.submission.status).toBe('pending')
    expect(result.submission.counts).toEqual({ skills: 1, prompts: 1, workflows: 0 })
    expect(result.rejected).toEqual([])

    const body = JSON.parse(String((fetchImpl.mock.calls[0]?.[1] as RequestInit).body))
    expect(body.teamId).toBe(7)
    expect(body.name).toBe('投稿包')
    expect(body.version).toBe('1.0')
    expect(body.skills).toEqual([
      { kind: 'director', id: 'shot-list', name: '分镜拆解', description: '', prompt: '按场次拆镜头' },
    ])

    // 投稿是上行动作：本地技能库不该多出任何条目。
    const listed = await ok<{ skills: SkillRecord[] }>('skills/list')
    expect(listed.skills.filter(skill => !skill.builtin)).toHaveLength(0)
  })

  it('投稿要求团队：没给 teamId 直接拒，不发请求', async () => {
    const fetchImpl = vi.fn()
    const { ok } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    await expect(ok('skills/cloud-submit', { base64: 'e30=' })).rejects.toThrow('选一个团队')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('cloud-teams 读 www 的团队分页壳', async () => {
    const fetchImpl = vi.fn(async () => response({
      code: 0, data: { items: [{ id: 7, name: '制作组' }], total: 1, page: 1, page_size: 1, pages: 1 },
    }))
    const { ok } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    const result = await ok<{ teams: { id: number; name: string }[] }>('skills/cloud-teams')
    expect(result.teams).toEqual([{ id: 7, name: '制作组' }])
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://skill.example.test/api/v1/teams')
  })
})

describe('投稿审核与晋升（B5）', () => {
  it('cloud-submissions 按 teamId 拉待审队列；没团队不发请求', async () => {
    const fetchImpl = vi.fn(async () => response({
      submissions: [
        {
          id: 'pack-a', slug: 'sub-abcd1234-a', name: '待审包', version: '1.0',
          visibility: 'private', status: 'pending', authorUserId: 12,
          updatedAt: '2026-12-09T10:00:00Z',
        },
      ],
      total: 1,
    }))
    const { ok } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    const result = await ok<{ submissions: { id: string; status?: string }[] }>('skills/cloud-submissions', { teamId: 7 })
    expect(result.submissions).toEqual([expect.objectContaining({ id: 'pack-a', status: 'pending' })])
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://skill.example.test/api/v1/skills/submissions?teamId=7')

    const idle = vi.fn()
    const bare = await machine({ cloudFetch: idle as unknown as typeof fetch, bearer: 'tok-1' })
    await expect(bare.ok('skills/cloud-submissions', {})).rejects.toThrow('选一个团队')
    expect(idle).not.toHaveBeenCalled()
  })

  it('cloud-submission 取全文：技能与提示词带正文，工作流只给规模', async () => {
    const fetchImpl = vi.fn(async () => response({
      pack: { ...PACK, status: 'pending', visibility: 'private' },
      name: '待审包', version: '1.0.0',
      skills: [{ kind: 'director', id: 'sub-1-a', name: '分镜拆解', description: '按场次', prompt: '按场次拆镜头' }],
      prompts: [{ id: 'sub-1-b', name: '开场钩子', text: '三秒内给冲突' }],
      workflows: [{ name: '模板', nodes: [{ id: 'n1' }, { id: 'n2' }], edges: [{ id: 'e1' }] }],
      counts: { skills: 1, prompts: 1, workflows: 1 },
    }))
    const { ok } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    const result = await ok<{
      submission: {
        pack: { id: string; status?: string }
        counts: { skills: number; prompts: number; workflows: number }
        skills: { name: string; prompt: string }[]
        prompts: { name: string; text: string }[]
        workflows: { name: string; nodes: number; edges: number }[]
      }
    }>('skills/cloud-submission', { id: 'pack-uuid-1' })
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://skill.example.test/api/v1/skills/submissions/pack-uuid-1')
    expect(result.submission.pack).toMatchObject({ id: 'pack-uuid-1', status: 'pending' })
    expect(result.submission.counts).toEqual({ skills: 1, prompts: 1, workflows: 1 })
    expect(result.submission.skills[0]).toMatchObject({ name: '分镜拆解', prompt: '按场次拆镜头' })
    expect(result.submission.prompts[0]).toMatchObject({ text: '三秒内给冲突' })
    // 画布 JSON 不下发到界面，只留节点/连线数
    expect(result.submission.workflows).toEqual([{ name: '模板', nodes: 2, edges: 1 }])
  })

  it('cloud-review 通过时不占 note 键，驳回把意见上行', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { decision: string }
      return response({
        pack: {
          ...PACK,
          status: body.decision === 'approve' ? 'approved' : 'rejected',
          visibility: body.decision === 'approve' ? 'team' : 'private',
        },
      })
    })
    const { ok } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    const approved = await ok<{ pack: { status?: string; visibility: string } }>('skills/cloud-review', {
      packId: 'pack-uuid-1', decision: 'approve',
    })
    expect(approved.pack).toMatchObject({ status: 'approved', visibility: 'team' })
    expect(JSON.parse(String((fetchImpl.mock.calls[0]?.[1] as RequestInit).body))).toEqual({
      packId: 'pack-uuid-1', decision: 'approve',
    })

    await ok('skills/cloud-review', { packId: 'pack-uuid-1', decision: 'reject', note: '镜头表太粗' })
    expect(JSON.parse(String((fetchImpl.mock.calls[1]?.[1] as RequestInit).body))).toEqual({
      packId: 'pack-uuid-1', decision: 'reject', note: '镜头表太粗',
    })
  })

  it('非法审核决定在宿主层就拒，不发请求', async () => {
    const fetchImpl = vi.fn()
    const { ok } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    await expect(ok('skills/cloud-review', { packId: 'pack-uuid-1', decision: 'maybe' }))
      .rejects.toThrow('approve 或 reject')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('cloud-promote 打 /skills/promote，把可见性变化带回来', async () => {
    const fetchImpl = vi.fn(async () => response({
      pack: { ...PACK, status: 'approved', visibility: 'official' },
    }))
    const { ok } = await machine({ cloudFetch: fetchImpl as unknown as typeof fetch, bearer: 'tok-1' })
    const result = await ok<{ pack: { visibility: string } }>('skills/cloud-promote', { packId: 'pack-uuid-1' })
    expect(result.pack.visibility).toBe('official')
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://skill.example.test/api/v1/skills/promote')
    expect(JSON.parse(String((fetchImpl.mock.calls[0]?.[1] as RequestInit).body))).toEqual({ packId: 'pack-uuid-1' })
  })
})
