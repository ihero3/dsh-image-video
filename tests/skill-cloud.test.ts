/**
 * 云端技能库 B3 的协议层：只验「取回什么、怎么拼包」，不碰网络之外的决定。
 * fetch 是注入的假函数，URL / Authorization 在这里钉死；失败信息要能直接给用户看。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  buildCloudPack, getCloudPackBundle, listCloudPacks, listCloudSubscriptions, subscribeCloudPack,
  type CloudPackBundle,
} from '../src/workbench/skill-cloud.ts'
import { skillPackChecksum } from '../src/workbench/skill-pack.ts'

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response
}

const PACK = {
  id: 'pack-uuid-1', slug: 'starter', name: '入门包', description: '官方包',
  version: '1.0.0', visibility: 'official', origin: 'builtin',
  updatedAt: '2026-12-09T00:00:00Z',
}

const BUNDLE: CloudPackBundle = {
  pack: PACK, name: '入门包', version: '1.0.0',
  skills: [{ kind: 'director', id: 'cloud-director', name: '云端导演', description: '来自云端', prompt: '你是云端导演' }],
  prompts: [{ id: 'cloud-prompt', name: '云端提示词', text: '开场' }],
  workflows: [{ name: '云端模板', nodes: [{ id: 'n1' }], edges: [] }],
}

describe('云端技能库协议层（B3）', () => {
  it('列包打的是 packs 端点并带 www token', async () => {
    const fetchImpl = vi.fn(async () => response({ packs: [PACK], total: 1 }))
    const packs = await listCloudPacks({
      baseUrl: 'https://example.test/', bearer: 'tok-1', fetch: fetchImpl as unknown as typeof fetch,
    })
    expect(packs).toHaveLength(1)
    expect(packs[0]).toMatchObject({ id: 'pack-uuid-1', slug: 'starter', version: '1.0.0', visibility: 'official' })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://example.test/api/v1/skills/packs')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok-1')
  })

  it('取包时 version 走查询串，空 category / fields 不下发，nodes / edges 落成数组', async () => {
    const fetchImpl = vi.fn(async () => response({
      pack: PACK, name: '入门包', version: '1.0.0',
      skills: [{ kind: 'director', id: 'cloud-director', name: '云端导演', description: '', prompt: '你是云端导演' }],
      prompts: [{ id: 'p1', name: '空字段', text: '正文', category: '', fields: null }],
      // 服务端补过空数组，这里再确认一层：缺了就拒，不能静默变成 undefined
      workflows: [{ name: '空模板', nodes: [], edges: [] }],
      counts: { skills: 1, prompts: 1, workflows: 1 },
    }))
    const bundle = await getCloudPackBundle({
      baseUrl: 'https://example.test', bearer: 'tok-1', id: 'pack-uuid-1',
      version: '1.0.0', fetch: fetchImpl as unknown as typeof fetch,
    })
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://example.test/api/v1/skills/packs/pack-uuid-1?version=1.0.0')
    expect(bundle.prompts[0]).toEqual({ id: 'p1', name: '空字段', text: '正文' })
    expect(bundle.workflows[0]?.nodes).toEqual([])
    const pack = buildCloudPack(bundle)
    expect(pack.skills).toHaveLength(1)
    expect(skillPackChecksum(pack)).toBe(pack.checksum)
  })

  it('未登录与 401 都给出明确提示，不把 401 当空列表', async () => {
    const fetchImpl = vi.fn(async () => response({ error: { message: 'unauthorized' } }, 401))
    await expect(listCloudPacks({
      baseUrl: 'https://example.test', bearer: '', fetch: fetchImpl as unknown as typeof fetch,
    })).rejects.toThrow('先登录')
    await expect(listCloudPacks({
      baseUrl: 'https://example.test', bearer: 'bad', fetch: fetchImpl as unknown as typeof fetch,
    })).rejects.toThrow('先登录')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('坏响应逐条拒，不把对象当数组喂给拼包', async () => {
    const fetchImpl = vi.fn(async () => response({ packs: [{ id: 'x' }] }))
    await expect(listCloudPacks({
      baseUrl: 'https://example.test', bearer: 'tok-1', fetch: fetchImpl as unknown as typeof fetch,
    })).rejects.toThrow('packs[0].slug')
  })

  it('同一批云端原料两次拼包 checksum 相同', () => {
    expect(buildCloudPack(BUNDLE).checksum).toBe(buildCloudPack(BUNDLE).checksum)
  })
})

describe('云端订阅（B4）', () => {
  it('订阅清单只读版本与指纹；不可用的包只留 slug', async () => {
    const fetchImpl = vi.fn(async () => response({
      subscriptions: [
        {
          packSlug: 'starter', available: true, name: '入门包', version: '2.0', lockedVersion: '1.0',
          visibility: 'official', fingerprint: 'fp-1', outdated: true,
          counts: { skills: 4, prompts: 2, workflows: 1 },
        },
        { packSlug: 'gone', available: false },
      ],
      unavailable: 1, total: 2,
    }))
    const subscriptions = await listCloudSubscriptions({
      baseUrl: 'https://example.test', bearer: 'tok-1', fetch: fetchImpl as unknown as typeof fetch,
    })
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://example.test/api/v1/skills/sync')
    expect(subscriptions).toHaveLength(2)
    expect(subscriptions[0]).toMatchObject({
      packSlug: 'starter', available: true, version: '2.0', lockedVersion: '1.0',
      outdated: true, fingerprint: 'fp-1',
    })
    expect(subscriptions[0]?.counts).toEqual({ skills: 4, prompts: 2, workflows: 1 })
    // 不可见时不下发名字：服务端不给，这里也不能凭空补。
    expect(subscriptions[1]).toEqual({ packSlug: 'gone', available: false, outdated: false })
  })

  it('老服务端没有 /sync 时返回空清单，而不是让面板整块挂掉', async () => {
    const fetchImpl = vi.fn(async () => response({ error: { message: 'not found' } }, 404))
    const subscriptions = await listCloudSubscriptions({
      baseUrl: 'https://example.test', bearer: 'tok-1', fetch: fetchImpl as unknown as typeof fetch,
    })
    expect(subscriptions).toEqual([])
  })

  it('订阅打 POST /skills/subscribe，带上锁定版本', async () => {
    const fetchImpl = vi.fn(async () => response({
      subscription: {
        packSlug: 'starter', available: true, name: '入门包', version: '1.0.0',
        lockedVersion: '1.0.0', outdated: false,
      },
    }))
    const subscription = await subscribeCloudPack({
      baseUrl: 'https://example.test', bearer: 'tok-1', packSlug: 'starter', version: '1.0.0',
      fetch: fetchImpl as unknown as typeof fetch,
    })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://example.test/api/v1/skills/subscribe')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok-1')
    expect(JSON.parse(String(init.body))).toEqual({ packSlug: 'starter', version: '1.0.0' })
    expect(subscription).toMatchObject({ packSlug: 'starter', available: true, lockedVersion: '1.0.0' })
  })

  it('取消订阅显式带 subscribed=false；服务端拒收时把原因带出来', async () => {
    const fetchImpl = vi.fn(async () => response({
      subscription: { packSlug: 'starter', available: false },
    }))
    await subscribeCloudPack({
      baseUrl: 'https://example.test', bearer: 'tok-1', packSlug: 'starter', subscribed: false,
      fetch: fetchImpl as unknown as typeof fetch,
    })
    expect(JSON.parse(String((fetchImpl.mock.calls[0]?.[1] as RequestInit).body))).toEqual({
      packSlug: 'starter', subscribed: false,
    })

    const failing = vi.fn(async () => response({ error: { message: '技能包不存在' } }, 404))
    await expect(subscribeCloudPack({
      baseUrl: 'https://example.test', bearer: 'tok-1', packSlug: 'nope',
      fetch: failing as unknown as typeof fetch,
    })).rejects.toThrow('技能包不存在')
  })
})
