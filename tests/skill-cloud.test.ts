/**
 * 云端技能库 B3 的协议层：只验「取回什么、怎么拼包」，不碰网络之外的决定。
 * fetch 是注入的假函数，URL / Authorization 在这里钉死；失败信息要能直接给用户看。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  buildCloudPack, getCloudPackBundle, getCloudSubmission, listCloudDefinitions, listCloudPacks, listCloudSubmissions,
  listCloudSubscriptions, listCloudTeams, promoteCloudPack, reviewCloudSubmission, submitCloudPack,
  subscribeCloudPack,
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

  it('散条技能打 definitions 端点，limit 封顶 1000，标签去重但正文保留', async () => {
    const fetchImpl = vi.fn(async () => response({
      skills: [{
        kind: 'director', id: 'libtv-abc', slug: 'libtv-abc', name: '分镜助手', description: '拆镜头',
        prompt: '你是导演', version: '1.0.0', origin: 'liblib.tv',
        sourceUrl: 'https://www.liblib.tv/skill/share?uuid=abc',
        labels: ['liblib.tv', '分镜', '分镜', '', 42, '作者:张三'],
      }],
      total: 1,
    }))
    const entries = await listCloudDefinitions({
      baseUrl: 'https://example.test/', bearer: 'tok-1', limit: 5000,
      fetch: fetchImpl as unknown as typeof fetch,
    })
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://example.test/api/v1/skills/definitions?limit=1000')
    expect(entries).toEqual([{
      slug: 'libtv-abc', kind: 'director', name: '分镜助手', description: '拆镜头', prompt: '你是导演',
      version: '1.0.0', origin: 'liblib.tv', labels: ['liblib.tv', '分镜', '作者:张三'],
      sourceUrl: 'https://www.liblib.tv/skill/share?uuid=abc',
    }])
  })

  it('散条技能的 kind 非 director/reverse 直接拒，不喂给本地技能库', async () => {
    const fetchImpl = vi.fn(async () => response({
      skills: [{ kind: 'other', id: 'x', slug: 'x', name: '坏条目', prompt: '正文' }],
    }))
    await expect(listCloudDefinitions({
      baseUrl: 'https://example.test', bearer: 'tok-1', fetch: fetchImpl as unknown as typeof fetch,
    })).rejects.toThrow('skills[0].kind')
  })

  it('散条技能接受 production，用于云端制作技能导入', async () => {
    const fetchImpl = vi.fn(async () => response({
      skills: [{ kind: 'production', id: 'prod-1', slug: 'prod-1', name: '分集导演', prompt: '正文', version: '1.0.0' }],
    }))
    const entries = await listCloudDefinitions({
      baseUrl: 'https://example.test', bearer: 'tok-1', fetch: fetchImpl as unknown as typeof fetch,
    })
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ slug: 'prod-1', kind: 'production', name: '分集导演', prompt: '正文' })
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

describe('投稿与团队（B5）', () => {
  it('团队列表读 www 的 data.items 分页壳，只留 id 与名字', async () => {
    const fetchImpl = vi.fn(async () => response({
      code: 0,
      data: {
        items: [{ id: 7, name: '制作组', slug: 'studio', status: 'active' }, { id: 9, name: '外包组' }],
        total: 2, page: 1, page_size: 2, pages: 1,
      },
    }))
    const teams = await listCloudTeams({
      baseUrl: 'https://example.test', bearer: 'tok-1', fetch: fetchImpl as unknown as typeof fetch,
    })
    expect(teams).toEqual([{ id: 7, name: '制作组' }, { id: 9, name: '外包组' }])
    const [url] = fetchImpl.mock.calls[0] as unknown as [string]
    expect(url).toBe('https://example.test/api/v1/teams')
  })

  it('团队列表里出现非正整数 id 就拒，不把脏数据带进投稿', async () => {
    const fetchImpl = vi.fn(async () => response({
      code: 0, data: { items: [{ id: '7', name: '制作组' }], total: 1, page: 1, page_size: 1, pages: 1 },
    }))
    await expect(listCloudTeams({
      baseUrl: 'https://example.test', bearer: 'tok-1', fetch: fetchImpl as unknown as typeof fetch,
    })).rejects.toThrow('teams[0].id')
  })

  // 线上真实存在 name 为空串的历史团队：一条脏数据不该把投稿与审核整块挡死。
  it('团队名为空时退到 slug，再退到 #id，不因为展示字段脏就拒绝整个列表', async () => {
    const fetchImpl = vi.fn(async () => response({
      code: 0,
      data: {
        items: [
          { id: 7, name: '', slug: 'studio' },
          { id: 9, name: '   ' },
          { id: 11, name: '外包组' },
        ],
        total: 3, page: 1, page_size: 3, pages: 1,
      },
    }))
    const teams = await listCloudTeams({
      baseUrl: 'https://example.test', bearer: 'tok-1', fetch: fetchImpl as unknown as typeof fetch,
    })
    expect(teams).toEqual([
      { id: 7, name: 'studio' },
      { id: 9, name: '#9' },
      { id: 11, name: '外包组' },
    ])
  })

  it('投稿打 POST /skills/submit，三段条目原样上行，空可选字段不占位', async () => {
    const fetchImpl = vi.fn(async () => response({
      pack: {
        id: 'pack-1', slug: 'sub-abcd1234-my-pack', name: '我的投稿', version: '1.0',
        status: 'pending', visibility: 'private',
      },
      counts: { skills: 1, prompts: 1, workflows: 0 },
    }))
    const submission = await submitCloudPack({
      baseUrl: 'https://example.test', bearer: 'tok-1', teamId: 7,
      name: '我的投稿', version: '1.0',
      skills: [{ kind: 'director', id: 'shot-list', name: '分镜', description: '', prompt: '拆镜头' }],
      prompts: [{ id: 'hook', name: '钩子', text: '三秒冲突' }],
      workflows: [],
      fetch: fetchImpl as unknown as typeof fetch,
    })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://example.test/api/v1/skills/submit')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok-1')
    expect(JSON.parse(String(init.body))).toEqual({
      teamId: 7,
      name: '我的投稿',
      version: '1.0',
      skills: [{ kind: 'director', id: 'shot-list', name: '分镜', description: '', prompt: '拆镜头' }],
      prompts: [{ id: 'hook', name: '钩子', text: '三秒冲突' }],
      workflows: [],
    })
    expect(submission).toMatchObject({ status: 'pending', slug: 'sub-abcd1234-my-pack' })
    expect(submission.counts).toEqual({ skills: 1, prompts: 1, workflows: 0 })
  })

  it('没有团队时投稿直接拒，不发请求', async () => {
    const fetchImpl = vi.fn()
    await expect(submitCloudPack({
      baseUrl: 'https://example.test', bearer: 'tok-1', teamId: 0,
      name: 'x', version: '1.0', skills: [], prompts: [], workflows: [],
      fetch: fetchImpl as unknown as typeof fetch,
    })).rejects.toThrow('选一个团队')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('服务端驳回投稿时把原因原样带出来', async () => {
    const fetchImpl = vi.fn(async () => response({ error: { message: '该团队待审投稿已达 100 条上限' } }, 422))
    await expect(submitCloudPack({
      baseUrl: 'https://example.test', bearer: 'tok-1', teamId: 7,
      name: 'x', version: '1.0', skills: [], prompts: [], workflows: [],
      fetch: fetchImpl as unknown as typeof fetch,
    })).rejects.toThrow('待审投稿已达 100 条上限')
  })
})

describe('投稿审核（B5）', () => {
  it('待审列表把 teamId 放查询串，审核字段只在服务端下发时出现', async () => {
    const fetchImpl = vi.fn(async () => response({
      submissions: [
        {
          id: 'pack-a', slug: 'sub-abcd1234-a', name: '待审包', version: '1.0',
          visibility: 'private', status: 'pending', authorUserId: 12,
          updatedAt: '2026-12-09T10:00:00Z',
        },
        {
          id: 'pack-b', slug: 'sub-abcd1234-b', name: '被驳回的包', version: '1.1',
          visibility: 'private', status: 'rejected', reviewNote: '镜头表太粗',
          reviewedBy: 12, selfReviewed: true, updatedAt: '2026-12-09T11:00:00Z',
        },
      ],
      total: 2,
    }))
    const list = await listCloudSubmissions({
      baseUrl: 'https://example.test', bearer: 'tok-1', teamId: 7,
      fetch: fetchImpl as unknown as typeof fetch,
    })
    const [url] = fetchImpl.mock.calls[0] as unknown as [string]
    expect(url).toBe('https://example.test/api/v1/skills/submissions?teamId=7')
    expect(list[0]).toMatchObject({ id: 'pack-a', status: 'pending' })
    expect(list[0].reviewNote).toBeUndefined()
    expect(list[0].selfReviewed).toBeUndefined()
    expect(list[1]).toMatchObject({ status: 'rejected', reviewNote: '镜头表太粗', selfReviewed: true })
  })

  it('显式 status 追加成重复查询参数；没团队时不发请求', async () => {
    const fetchImpl = vi.fn(async () => response({ submissions: [], total: 0 }))
    await listCloudSubmissions({
      baseUrl: 'https://example.test', bearer: 'tok-1', teamId: 7, statuses: ['pending', 'rejected'],
      fetch: fetchImpl as unknown as typeof fetch,
    })
    const [url] = fetchImpl.mock.calls[0] as unknown as [string]
    expect(url).toBe('https://example.test/api/v1/skills/submissions?teamId=7&status=pending&status=rejected')

    const idle = vi.fn()
    await expect(listCloudSubmissions({
      baseUrl: 'https://example.test', bearer: 'tok-1', teamId: 0,
      fetch: idle as unknown as typeof fetch,
    })).rejects.toThrow('选一个团队')
    expect(idle).not.toHaveBeenCalled()
  })

  it('投稿全文走 submissions/:id，形状与 packs/:id 一致', async () => {
    const fetchImpl = vi.fn(async () => response({
      pack: { ...PACK, status: 'pending', visibility: 'private' },
      name: '入门包', version: '1.0.0',
      skills: [{ kind: 'director', id: 'cloud-director', name: '云端导演', description: '', prompt: '你是云端导演' }],
      prompts: [{ id: 'cloud-prompt', name: '云端提示词', text: '开场' }],
      workflows: [{ name: '云端模板', nodes: [], edges: [] }],
      counts: { skills: 1, prompts: 1, workflows: 1 },
    }))
    const bundle = await getCloudSubmission({
      baseUrl: 'https://example.test', bearer: 'tok-1', id: 'pack-uuid-1',
      fetch: fetchImpl as unknown as typeof fetch,
    })
    const [url] = fetchImpl.mock.calls[0] as unknown as [string]
    expect(url).toBe('https://example.test/api/v1/skills/submissions/pack-uuid-1')
    expect(bundle.pack.status).toBe('pending')
    expect(bundle.skills[0].prompt).toBe('你是云端导演')
  })

  it('通过时不带 note，驳回必须写意见（空意见不发请求）', async () => {
    const fetchImpl = vi.fn(async () => response({
      pack: { ...PACK, status: 'approved', visibility: 'team' },
    }))
    const approved = await reviewCloudSubmission({
      baseUrl: 'https://example.test', bearer: 'tok-1', packId: 'pack-uuid-1', decision: 'approve',
      fetch: fetchImpl as unknown as typeof fetch,
    })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://example.test/api/v1/skills/review')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ packId: 'pack-uuid-1', decision: 'approve' })
    expect(approved).toMatchObject({ status: 'approved', visibility: 'team' })

    const idle = vi.fn()
    await expect(reviewCloudSubmission({
      baseUrl: 'https://example.test', bearer: 'tok-1', packId: 'pack-uuid-1', decision: 'reject',
      note: '   ',
      fetch: idle as unknown as typeof fetch,
    })).rejects.toThrow('驳回需要写审核意见')
    expect(idle).not.toHaveBeenCalled()
  })

  it('驳回把意见原样上行', async () => {
    const fetchImpl = vi.fn(async () => response({
      pack: { ...PACK, status: 'rejected', visibility: 'private', reviewNote: '镜头表太粗' },
    }))
    const rejected = await reviewCloudSubmission({
      baseUrl: 'https://example.test', bearer: 'tok-1', packId: 'pack-uuid-1', decision: 'reject',
      note: '  镜头表太粗  ',
      fetch: fetchImpl as unknown as typeof fetch,
    })
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({
      packId: 'pack-uuid-1', decision: 'reject', note: '镜头表太粗',
    })
    expect(rejected.reviewNote).toBe('镜头表太粗')
  })

  it('晋升打 POST /skills/promote，403 的原文带出来', async () => {
    const ok = vi.fn(async () => response({
      pack: { ...PACK, status: 'approved', visibility: 'official' },
    }))
    const promoted = await promoteCloudPack({
      baseUrl: 'https://example.test', bearer: 'tok-1', packId: 'pack-uuid-1',
      fetch: ok as unknown as typeof fetch,
    })
    const [url, init] = ok.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://example.test/api/v1/skills/promote')
    expect(JSON.parse(String(init.body))).toEqual({ packId: 'pack-uuid-1' })
    expect(promoted.visibility).toBe('official')

    const denied = vi.fn(async () => response({ error: { message: '只有平台管理员能晋升技能包' } }, 403))
    await expect(promoteCloudPack({
      baseUrl: 'https://example.test', bearer: 'tok-1', packId: 'pack-uuid-1',
      fetch: denied as unknown as typeof fetch,
    })).rejects.toThrow('只有平台管理员能晋升技能包')
  })
})
