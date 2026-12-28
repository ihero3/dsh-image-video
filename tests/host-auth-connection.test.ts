/**
 * 宿主侧连接配置：接口地址落盘、无过期、恢复默认，以及 `auth/*` 回包里的
 * 服务商状态 / 注册邀请链接 / 本地模型地址。
 *
 * 这里用真实文件系统（临时目录）验证「重启后仍然有效」，凭证服务用内存假件，
 * 避免把 `auth.ts` 的装配逻辑和 `@deepseek-ai/dsh-credentials` 一起搬进测试。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAuthDispatcher, IMAGE_VIDEO_AUTH_SESSION_KEY, readFreshThreevideoToken, type AuthHealthValue, type AuthProfileValue, type AuthTestKeyValue } from '../src/host/auth.ts'
import { createAuthSettingsStore } from '../src/host/auth-settings.ts'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

/** 临时目录里的 `auth-settings.json` 路径。 */
async function settingsFile(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-image-video-auth-'))
  roots.push(root)
  return join(root, 'auth-settings.json')
}

/** 内存凭证服务：只需要 dispatcher 用到的几个方法；写入时模仿真实服务广播 record-updated。 */
function fakeCredentials(onChanged?: (key: string) => void) {
  const secrets = new Map<string, string>()
  const records = new Map<string, { kind: string, payload: unknown }>()
  return {
    secrets,
    records,
    async set(ref: string, value: string) { secrets.set(ref, value) },
    async unset(ref: string) { secrets.delete(ref) },
    async resolve(ref: string) {
      const value = secrets.get(ref)
      return value === undefined ? undefined : { value, source: 'file' }
    },
    async readRecord(key: string) { return records.get(key) },
    async modifyRecord(key: string, update: (current: unknown) => Promise<{ kind: string, payload: unknown }>) {
      const next = await update(records.get(key))
      records.set(key, next)
      onChanged?.(key)
      return next
    },
    async deleteRecord(key: string) { records.delete(key); onChanged?.(key) },
  }
}

/** 组装一个带凭证服务的宿主上下文。 */
function host() {
  const ctx = new Context()
  // 真实凭证服务写入时会在共享事件总线广播；测试用 ctx.emit 复刻，验证跨插件跟随。
  const credentials = fakeCredentials(key => { void ctx.emit('credentials/record-updated' as never, key as never) })
  ctx.provide('credentials', credentials as never)
  return { ctx, credentials }
}

/** 从 `{ ok: true, value }` 里取回包；失败直接让用例失败。 */
function valueOf<T>(result: { ok: boolean, value?: unknown, error?: { message: string } }): T {
  if (!result.ok) throw new Error(result.error?.message ?? 'RPC failed')
  return result.value as T
}

describe('auth settings store', () => {
  it('persists endpoints across store instances with no expiry', async () => {
    const file = await settingsFile()
    const store = createAuthSettingsStore(file)
    await store.setBaseUrl('local', 'http://127.0.0.1:11434/v1///')

    // 新实例模拟宿主重启：仍然读得到，说明没有进程内 TTL
    const reopened = createAuthSettingsStore(file)
    expect(await reopened.baseUrlFor('local')).toBe('http://127.0.0.1:11434/v1')
    const document = JSON.parse(await readFile(file, 'utf8')) as { baseUrls: Record<string, string> }
    expect(document.baseUrls.local).toBe('http://127.0.0.1:11434/v1')
  })

  it('clears one endpoint without touching the others', async () => {
    const file = await settingsFile()
    const store = createAuthSettingsStore(file)
    await store.setBaseUrl('local', 'http://127.0.0.1:11434/v1')
    await store.setBaseUrl('wanx', 'https://proxy.example.com/v1')
    await store.clearBaseUrl('local')
    const reopened = createAuthSettingsStore(file)
    expect(await reopened.baseUrlFor('local')).toBeUndefined()
    expect(await reopened.baseUrlFor('wanx')).toBe('https://proxy.example.com/v1')
  })

  it('treats a missing file as empty settings', async () => {
    const file = join(await settingsFile(), 'not-created', 'auth-settings.json')
    expect(await createAuthSettingsStore(file).load()).toEqual({ version: 1, baseUrls: {} })
  })
})

describe('auth dispatcher connection state', () => {
  it('announces provider states, the local endpoint and the register link', async () => {
    const file = await settingsFile()
    const { ctx } = host()
    const dispatch = createAuthDispatcher(ctx, { settings: createAuthSettingsStore(file) })

    const health = valueOf<AuthHealthValue>(await dispatch('auth/health', {}))
    expect(health.providerLabel).toBe('Threevideo')
    expect(health.registerUrl).toBe('https://www.threevideo.com')
    expect(health.inviteUrl).toBe('https://www.threevideo.com/register')
    expect(health.local?.defaultBaseUrl).toBe('http://127.0.0.1:11434/v1')
    expect(health.providerStates?.map(state => state.id)).toEqual(['threevideo', 'wanx', 'minimax', 'seedance', 'local'])
    expect(health.providers.find(entry => entry.id === 'local')?.endpointEditable).toBe(true)
  })

  it('saves a local endpoint without a key and restores it after a restart', async () => {
    const file = await settingsFile()
    const { ctx } = host()
    const first = createAuthDispatcher(ctx, { settings: createAuthSettingsStore(file) })

    const saved = valueOf<{ baseUrl: string }>(await first('auth/set-key', {
      provider: 'local',
      apiKey: '',
      baseUrl: 'http://192.168.1.5:8000/v1/',
    }))
    expect(saved.baseUrl).toBe('http://192.168.1.5:8000/v1')

    // 第二个 dispatcher 模拟重启：端点与最近服务商都来自磁盘
    const second = createAuthDispatcher(ctx, { settings: createAuthSettingsStore(file) })
    const health = valueOf<AuthHealthValue>(await second('auth/health', {}))
    expect(health.local?.baseUrl).toBe('http://192.168.1.5:8000/v1')
    expect(health.lastProvider).toBe('local')
    const state = health.providerStates?.find(entry => entry.id === 'local')
    expect(state?.baseUrl).toBe('http://192.168.1.5:8000/v1')
  })

  it('tests the given endpoint and reports the provider name', async () => {
    const file = await settingsFile()
    const { ctx } = host()
    const calls: string[] = []
    const dispatch = createAuthDispatcher(ctx, {
      settings: createAuthSettingsStore(file),
      fetch: vi.fn(async (url: string) => {
        calls.push(url)
        return new Response('{}', { status: 200 })
      }),
    })

    const tested = valueOf<AuthTestKeyValue>(await dispatch('auth/test-key', {
      provider: 'local',
      apiKey: 'local-key',
      baseUrl: 'http://127.0.0.1:9999/v1',
    }))
    expect(tested.valid).toBe(true)
    expect(tested.providerLabel).toBe('本地模型（OpenAI 兼容）')
    expect(calls).toEqual(['http://127.0.0.1:9999/v1/models'])

    // 连通成功写入长期状态：重开弹层（新 dispatcher）仍显示「连接正常」
    const reopened = createAuthDispatcher(ctx, { settings: createAuthSettingsStore(file) })
    const health = valueOf<AuthHealthValue>(await reopened('auth/health', {}))
    expect(health.providerStates?.find(entry => entry.id === 'local')?.verified).toBe(true)
  })

  it('restores defaults by clearing the endpoint and the stored key', async () => {
    const file = await settingsFile()
    const { ctx, credentials } = host()
    const dispatch = createAuthDispatcher(ctx, { settings: createAuthSettingsStore(file) })

    await dispatch('auth/set-key', { provider: 'local', apiKey: 'sk-local', baseUrl: 'http://10.0.0.2:8000/v1' })
    expect(credentials.secrets.get('LOCAL_MODEL_API_KEY')).toBe('sk-local')

    const reset = valueOf<{ success: true }>(await dispatch('auth/reset', { provider: 'local' }))
    expect(reset.success).toBe(true)
    expect(credentials.secrets.get('LOCAL_MODEL_API_KEY')).toBeUndefined()
    const health = valueOf<AuthHealthValue>(await dispatch('auth/health', {}))
    expect(health.local?.baseUrl).toBe('http://127.0.0.1:11434/v1')
    expect(health.providerStates?.find(entry => entry.id === 'local')?.verified).toBe(false)
  })

  it('rejects a non-http endpoint', async () => {
    const file = await settingsFile()
    const { ctx } = host()
    const dispatch = createAuthDispatcher(ctx, { settings: createAuthSettingsStore(file) })
    const failed = await dispatch('auth/set-endpoint', { provider: 'local', baseUrl: 'ftp://127.0.0.1/v1' })
    expect(failed.ok).toBe(false)
    if (!failed.ok) expect(failed.error.code).toBe('auth/invalid-endpoint')
  })
})

// 2026-12-28 用户反馈：登录只显示「无法连接服务端：fetch failed」，排障时看不出是
// 代理端口没人监听（ECONNREFUSED 127.0.0.1:10808）还是 DNS 解析失败。
// 真实原因在 fetch 的 `cause` 上，必须展开给用户看。
describe('network failures surface the underlying cause', () => {
  /** 复刻 Node / Electron fetch 的包装：顶层只有 `fetch failed`，原因挂在 cause。 */
  function fetchFailure(cause: unknown): TypeError {
    return Object.assign(new TypeError('fetch failed'), { cause })
  }

  /** 复刻 undici 的 SocketError（错误码、地址、端口都在自身属性上）。 */
  function socketError(code: string, address?: string, port?: number): Error {
    return Object.assign(new Error(`connect ${code} ${address ?? ''}`), {
      code,
      ...address === undefined ? {} : { address },
      ...port === undefined ? {} : { port },
      syscall: 'connect',
    })
  }

  it('登录连不上服务端时带出代理端口的错误码与地址', async () => {
    const { ctx } = host()
    const dispatch = createAuthDispatcher(ctx, {
      fetch: vi.fn(async () => {
        throw fetchFailure(socketError('ECONNREFUSED', '127.0.0.1', 10808))
      }),
    })

    const failed = await dispatch('auth/login', { email: 'tester@example.com', password: 'secret' })
    expect(failed.ok).toBe(false)
    if (failed.ok) return
    expect(failed.error.code).toBe('auth/upstream')
    expect(failed.error.message).toContain('无法连接服务端：fetch failed')
    expect(failed.error.message).toContain('ECONNREFUSED 127.0.0.1:10808')
  })

  it('双栈地址各自失败（AggregateError）时逐个列出，连通性测试同样带出原因', async () => {
    const { ctx } = host()
    const aggregate = Object.assign(
      new AggregateError([
        socketError('ECONNREFUSED', '127.0.0.1', 443),
        socketError('ECONNREFUSED', '::1', 443),
      ], 'connect ECONNREFUSED'),
      { code: 'ECONNREFUSED' },
    )
    const dispatch = createAuthDispatcher(ctx, {
      fetch: vi.fn(async () => {
        throw fetchFailure(aggregate)
      }),
    })

    const tested = valueOf<AuthTestKeyValue>(await dispatch('auth/test-key', {
      provider: 'threevideo',
      apiKey: 'tv-key',
    }))
    expect(tested.valid).toBe(false)
    expect(tested.reason).toContain('ECONNREFUSED 127.0.0.1:443')
    expect(tested.reason).toContain('ECONNREFUSED ::1:443')
  })

  it('没有 cause 时不重复拼消息、也不留空括号', async () => {
    const { ctx } = host()
    const dispatch = createAuthDispatcher(ctx, {
      fetch: vi.fn(async () => {
        throw new Error('boom')
      }),
    })

    const failed = await dispatch('auth/login', { email: 'tester@example.com', password: 'secret' })
    expect(failed.ok).toBe(false)
    if (failed.ok) return
    expect(failed.error.message).toBe('无法连接服务端：boom')
  })
})

describe('auth session restore', () => {
  /** 一份写入凭证缝的会话记录（profile 的 username 故意留空，模拟本机账号）。 */
  const storedSession = {
    kind: 'grant',
    payload: {
      accessToken: 'at-1',
      refreshToken: 'rt-1',
      affCode: '',
      profile: {
        id: 7,
        email: 'tester@example.com',
        username: '',
        role: 'user',
        balance: 12.5,
        allowedGroups: [],
      },
    },
  }

  // 2026-12-11 用户反馈：已经登录，顶栏还是「登录三视」。
  // 宿主启动早期读凭证缝失败过一次，不能把这次失败当成最终结论。
  it('retries the stored session after a transient read failure', async () => {
    const { ctx, credentials } = host()
    credentials.records.set(IMAGE_VIDEO_AUTH_SESSION_KEY, storedSession)
    const readRecord = credentials.readRecord
    let failOnce = true
    credentials.readRecord = async (key: string) => {
      if (failOnce) {
        failOnce = false
        throw new Error('storage hiccup')
      }
      return readRecord.call(credentials, key)
    }
    const dispatch = createAuthDispatcher(ctx)

    const first = valueOf<AuthHealthValue>(await dispatch('auth/health', {}))
    expect(first.signedIn).toBe(false)
    const second = valueOf<AuthHealthValue>(await dispatch('auth/health', {}))
    expect(second.signedIn).toBe(true)
    // 空串 username 不下发：界面按非空优先回落到邮箱，不会回落到「登录三视」
    expect(second.username).toBeUndefined()
    expect(second.email).toBe('tester@example.com')
  })
})

// ---------------------------------------------------------------------------
// www access token 自动刷新：顶栏（auth/health）与云同步（readFreshThreevideoToken）
// 必须共用同一份有效 token，不能出现「已登录 / TOKEN_EXPIRED」两处打架。
// ---------------------------------------------------------------------------

/** 造一个带 exp 的假 JWT（三段式，payload 里放过期秒数）。 */
function fakeJwt(expSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({ sub: 7, exp: expSeconds })).toString('base64url')
  return `${header}.${payload}.sig`
}

/** 凭证缝里的一份会话，token 的过期时间可指定。 */
function sessionRecord(accessToken: string, refreshToken = 'rt-1') {
  return {
    kind: 'grant',
    payload: {
      accessToken,
      refreshToken,
      affCode: '',
      profile: {
        id: 7,
        email: 'tester@example.com',
        username: 'tester',
        role: 'user',
        balance: 12.5,
        allowedGroups: [],
      },
    },
  }
}

describe('www access token auto-refresh', () => {
  const future = () => Math.floor(Date.now() / 1000) + 3600

  it('未过期的 token 直接用，零网络请求', async () => {
    const { ctx, credentials } = host()
    credentials.records.set(IMAGE_VIDEO_AUTH_SESSION_KEY, sessionRecord(fakeJwt(future())))
    const fetch = vi.fn(async () => { throw new Error('should not fetch') })
    const token = await readFreshThreevideoToken(ctx, { fetch })
    expect(token).toContain('.')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('过期的 token 刷新后写回凭证缝（含轮换的 refresh token），并供下次直接读取', async () => {
    const { ctx, credentials } = host()
    credentials.records.set(IMAGE_VIDEO_AUTH_SESSION_KEY, sessionRecord(fakeJwt(1), 'rt-old'))
    const fresh = fakeJwt(future())
    let refreshCalls = 0
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toContain('/api/v1/auth/refresh')
      expect(JSON.parse(String(init?.body))).toEqual({ refresh_token: 'rt-old' })
      refreshCalls += 1
      return new Response(JSON.stringify({ code: 0, data: { access_token: fresh, refresh_token: 'rt-new', expires_in: 3600 } }))
    })
    const token = await readFreshThreevideoToken(ctx, { fetch, baseUrl: 'https://www.threevideo.com' })
    expect(token).toBe(fresh)
    expect(refreshCalls).toBe(1)
    const stored = credentials.records.get(IMAGE_VIDEO_AUTH_SESSION_KEY)?.payload as { accessToken: string, refreshToken: string }
    expect(stored.accessToken).toBe(fresh)
    // refresh token 被轮换：下次刷新必须用新的，不能用已作废的旧的
    expect(stored.refreshToken).toBe('rt-new')
    const again = await readFreshThreevideoToken(ctx, { fetch })
    expect(again).toBe(fresh)
    expect(refreshCalls).toBe(1) // 新 token 未过期，不再刷
  })

  it('并发读取只刷一次（单飞），所有人拿同一份新 token', async () => {
    const { ctx, credentials } = host()
    credentials.records.set(IMAGE_VIDEO_AUTH_SESSION_KEY, sessionRecord(fakeJwt(1)))
    const fresh = fakeJwt(future())
    let refreshCalls = 0
    const fetch = vi.fn(async () => {
      refreshCalls += 1
      await new Promise(r => setTimeout(r, 10)) // 拉开窗口，制造并发
      return new Response(JSON.stringify({ code: 0, data: { access_token: fresh, refresh_token: 'rt-2' } }))
    })
    const results = await Promise.all(Array.from({ length: 5 }, () => readFreshThreevideoToken(ctx, { fetch })))
    expect(refreshCalls).toBe(1)
    expect(results.every(t => t === fresh)).toBe(true)
  })

  it('refresh token 也失效（401）时删掉本地会话，返回未登录', async () => {
    const { ctx, credentials } = host()
    credentials.records.set(IMAGE_VIDEO_AUTH_SESSION_KEY, sessionRecord(fakeJwt(1)))
    const fetch = vi.fn(async () => new Response(JSON.stringify({ code: 401, message: 'refresh token expired' }), { status: 401 }))
    expect(await readFreshThreevideoToken(ctx, { fetch })).toBeUndefined()
    expect(credentials.records.get(IMAGE_VIDEO_AUTH_SESSION_KEY)).toBeUndefined()
  })

  it('auth/health 跟随刷新结果：token 过期且刷新失败时顶栏显示未登录（与云同步一致）', async () => {
    const { ctx, credentials } = host()
    credentials.records.set(IMAGE_VIDEO_AUTH_SESSION_KEY, sessionRecord(fakeJwt(1)))
    // dispatcher 用的是注入的 fetch；401 让其判未登录
    const dispatch = createAuthDispatcher(ctx, {
      fetch: vi.fn(async () => new Response(JSON.stringify({ code: 401, message: 'expired' }), { status: 401 })),
      baseUrl: 'https://www.threevideo.com',
    })
    const health = valueOf<AuthHealthValue>(await dispatch('auth/health', {}))
    expect(health.signedIn).toBe(false)
    // 凭证缝也被清掉：云同步那条路同样看到未登录
    expect(credentials.records.get(IMAGE_VIDEO_AUTH_SESSION_KEY)).toBeUndefined()
  })

  it('auth/health 跟随刷新成功：token 过期但 refresh 有效时顶栏保持已登录，凭证缝写回新 token', async () => {
    const { ctx, credentials } = host()
    credentials.records.set(IMAGE_VIDEO_AUTH_SESSION_KEY, sessionRecord(fakeJwt(1), 'rt-live'))
    const fresh = fakeJwt(future())
    let refreshCalls = 0
    const dispatch = createAuthDispatcher(ctx, {
      fetch: vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).includes('/auth/refresh')) {
          refreshCalls += 1
          expect(JSON.parse(String(init?.body))).toEqual({ refresh_token: 'rt-live' })
          return new Response(JSON.stringify({ code: 0, data: { access_token: fresh, refresh_token: 'rt-rotated', expires_in: 3600 } }))
        }
        throw new Error('unexpected fetch in auth/health: ' + url)
      }),
      baseUrl: 'https://www.threevideo.com',
    })
    const health = valueOf<AuthHealthValue>(await dispatch('auth/health', {}))
    expect(refreshCalls).toBe(1)
    expect(health.signedIn).toBe(true)
    expect(health.username).toBe('tester')
    // 凭证缝已写回新 access token 与轮换后的 refresh token，下次云同步直接可用
    const stored = credentials.records.get(IMAGE_VIDEO_AUTH_SESSION_KEY)?.payload as { accessToken: string, refreshToken: string }
    expect(stored.accessToken).toBe(fresh)
    expect(stored.refreshToken).toBe('rt-rotated')
    // 再查一次 auth/health：新 token 未过期，不再刷新，仍显示已登录
    const health2 = valueOf<AuthHealthValue>(await dispatch('auth/health', {}))
    expect(refreshCalls).toBe(1)
    expect(health2.signedIn).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 共享凭证双向跟随：左下胶囊（dsh-plugin-threevideo）与本插件共用
// `threevideo-integration/session`，任一端登录/登出写凭证缝都要让另一端跟随。
// ---------------------------------------------------------------------------

/** 左下胶囊写入的凭证形状（它的 asStoredState 要求的超集格式）。 */
function capsuleSessionRecord(accessToken: string) {
  return {
    kind: 'grant',
    payload: {
      accessToken,
      refreshToken: 'rt-capsule',
      affCode: 'AFF1',
      apiKey: 'sk-capsule-key',
      expiresAt: Date.now() + 3_600_000,
      profile: {
        id: 7,
        email: 'capsule@example.com',
        username: 'capsule',
        role: 'user',
        balance: 12.5,
        allowedGroups: [1, 2],
        apiKeys: [{ key: 'sk-capsule-key', status: 'active' }],
      },
    },
  }
}

const settle = () => new Promise<void>(r => setTimeout(r, 30))

describe('shared credential seam (two-way follow)', () => {
  it('共享凭证为空时 auth/health 显示未登录', async () => {
    const { ctx } = host()
    const dispatch = createAuthDispatcher(ctx, { fetch: vi.fn(async () => new Response('{}')) })
    expect(valueOf<AuthHealthValue>(await dispatch('auth/health', {})).signedIn).toBe(false)
  })

  it('胶囊写入共享凭证后，本插件收到事件跟随为已登录（含 camelCase profile）', async () => {
    const { ctx, credentials } = host()
    const dispatch = createAuthDispatcher(ctx, { fetch: vi.fn(async () => new Response('{}')) })
    // 胶囊登录：写共享凭证 → 真实服务广播 record-updated（fakeCredentials 已复刻）
    await credentials.modifyRecord(IMAGE_VIDEO_AUTH_SESSION_KEY, async () => capsuleSessionRecord(fakeJwt(Math.floor(Date.now() / 1000) + 3600)))
    await settle()
    const health = valueOf<AuthHealthValue>(await dispatch('auth/health', {}))
    expect(health.signedIn).toBe(true)
    expect(health.email).toBe('capsule@example.com')
    expect(health.username).toBe('capsule')
  })

  it('胶囊删除共享凭证（登出）后，本插件收到事件跟随为未登录', async () => {
    const { ctx, credentials } = host()
    const dispatch = createAuthDispatcher(ctx, { fetch: vi.fn(async () => new Response('{}')) })
    await credentials.modifyRecord(IMAGE_VIDEO_AUTH_SESSION_KEY, async () => capsuleSessionRecord(fakeJwt(Math.floor(Date.now() / 1000) + 3600)))
    await settle()
    expect(valueOf<AuthHealthValue>(await dispatch('auth/health', {})).signedIn).toBe(true)
    await credentials.deleteRecord(IMAGE_VIDEO_AUTH_SESSION_KEY)
    await settle()
    expect(valueOf<AuthHealthValue>(await dispatch('auth/health', {})).signedIn).toBe(false)
  })

  it('本插件刷新写回共享凭证时保留胶囊字段（apiKey / apiKeys / expiresAt）', async () => {
    const { ctx, credentials } = host()
    await credentials.modifyRecord(IMAGE_VIDEO_AUTH_SESSION_KEY, async () => capsuleSessionRecord(fakeJwt(1)))
    const fresh = fakeJwt(Math.floor(Date.now() / 1000) + 3600)
    const fetch = vi.fn(async () => new Response(JSON.stringify({ code: 0, data: { access_token: fresh, refresh_token: 'rt-new', expires_in: 3600 } })))
    const token = await readFreshThreevideoToken(ctx, { fetch })
    expect(token).toBe(fresh)
    const stored = credentials.records.get(IMAGE_VIDEO_AUTH_SESSION_KEY)?.payload as Record<string, unknown>
    // 胶囊要求的字段一个都不能丢，否则胶囊会把用户判成未登录，双向跟随反向失效
    expect(stored.apiKey).toBe('sk-capsule-key')
    expect(stored.expiresAt).toBeTypeOf('number')
    expect((stored.profile as Record<string, unknown>).apiKeys).toHaveLength(1)
  })
})

describe('auth profile refresh', () => {
  it('余额以 /auth/me 为准；/user/aff 失败不阻塞余额更新', async () => {
    const { ctx, credentials } = host()
    credentials.records.set(
      IMAGE_VIDEO_AUTH_SESSION_KEY,
      sessionRecord(fakeJwt(Math.floor(Date.now() / 1000) + 3600)),
    )
    const fetch = vi.fn(async (url: string) => {
      if (String(url).endsWith('/api/v1/auth/me')) {
        return new Response(JSON.stringify({
          code: 0,
          data: {
            id: 7, email: 'tester@example.com', username: 'tester', role: 'user',
            balance: 88.8, allowed_groups: [],
          },
        }))
      }
      if (String(url).endsWith('/api/v1/user/aff')) {
        return new Response(JSON.stringify({ code: 500, message: 'aff unavailable' }), { status: 500 })
      }
      throw new Error(`unexpected fetch: ${url}`)
    })
    const dispatch = createAuthDispatcher(ctx, { fetch })

    const profile = valueOf<AuthProfileValue>(await dispatch('auth/profile', {}))
    expect(profile.balance).toBe(88.8)
    const stored = credentials.records.get(IMAGE_VIDEO_AUTH_SESSION_KEY)?.payload as {
      profile?: { balance?: number }
    }
    expect(stored.profile?.balance).toBe(88.8)
    // 紧随其后的 auth/health 也必须读到新余额，而不是会话里的旧缓存。
    expect(valueOf<AuthHealthValue>(await dispatch('auth/health', {})).balance).toBe(88.8)
  })
})
