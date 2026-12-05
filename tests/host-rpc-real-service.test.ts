/**
 * The workbench channel registered through the **real** `HostConnectionService`.
 *
 * Stub-based tests hid a field failure: `connection.rpc.handle()` registers its web
 * route on the context that *read* the service (`HostConnectionService.callerCtx`),
 * so reading `connection` from a context that cannot see `webServer` makes
 * `owner.webServer.register` throw and the route silently never exists — the
 * browser half then only ever sees `HTTP 405`. Both the working wiring and that
 * failure mode are pinned here.
 */
import { Context } from '@deepseek-ai/cordis'
import { HostConnectionService } from '@deepseek-ai/dsh-client-connection'
import { describe, expect, it, vi } from 'vitest'
import { registerWorkbenchRpc, workbenchRpcStatus } from '../src/host/rpc.ts'
import { WORKBENCH_RPC_CHANNEL } from '../src/workbench-contract.ts'

const DEPS = { provider: 'threevideo', outputsDir: '/tmp/outputs' }

/** Minimal browser-auth seam: this test never admits a request. */
const AUTH = {
  isAuthenticated: () => true,
  authorizeIndex: () => true,
  authenticatedUrl: (url: string) => url,
}

/** Real channel service over a stub web server, recording registered routes. */
function hostWith(services: { webServer: boolean }) {
  const routes: Array<{ kind: string; path: string }> = []
  const ctx = new Context()
  if (services.webServer) {
    ctx.provide('webServer', {
      host: '127.0.0.1',
      register: (route: { kind: string; path: string }) => { routes.push(route); return () => {} },
    } as never)
  }
  new HostConnectionService(ctx, ['127.0.0.1'], AUTH as never)
  return { ctx, routes }
}

describe('workbench channel over the real HostConnectionService', () => {
  it('registers a prefix route on webServer when the reading context can see it', async () => {
    const { ctx, routes } = hostWith({ webServer: true })
    registerWorkbenchRpc(ctx, DEPS)
    await vi.waitFor(() => { expect(routes.length).toBe(1) }, { timeout: 2_000 })
    expect(routes[0]).toMatchObject({ kind: 'prefix', path: WORKBENCH_RPC_CHANNEL })
    // 原始 service 优先：它把路由挂到**调用方 ctx**，不受 traceable 代理解析 owner 的影响。
    expect(workbenchRpcStatus()).toMatchObject({
      channel: WORKBENCH_RPC_CHANNEL, registered: true, awaiting: false, via: 'raw',
    })
    await ctx.fiber.dispose()
    expect(workbenchRpcStatus().registered).toBe(false)
  })

  it('records — instead of silently serving 405 — when webServer is not visible', async () => {
    const { ctx, routes } = hostWith({ webServer: false })
    registerWorkbenchRpc(ctx, DEPS)
    await vi.waitFor(() => { expect(workbenchRpcStatus().awaiting).toBe(false) }, { timeout: 2_000 })
    expect(routes).toHaveLength(0)
    const status = workbenchRpcStatus()
    expect(status.registered).toBe(false)
    // 现场现象就是这条：路由不存在 → 浏览器只看到 HTTP 405；现在它可被读取
    expect(status.error).toBeDefined()
    expect(String(status.error)).toMatch(/register|webServer|undefined/i)
    await ctx.fiber.dispose()
  })

  it('falls back to the raw service when rpc.handle resolves the provider ctx (field 405)', async () => {
    // 现场故障：traceable 代理把 owner 解析成 connection 插件自己的 ctx（没有
    // webServer），公开 handle 必抛错。垫片应改走未代理的原始 service，用调用方
    // ctx 注册，通道才能真的落到宿主 webServer 上。
    const routes: Array<{ kind: string; path: string }> = []
    const ctx = new Context()
    ctx.provide('webServer', {
      host: '127.0.0.1',
      register: (route: { kind: string; path: string }) => { routes.push(route); return () => {} },
    } as never)
    const raw = {
      register: (_owner: Context, channel: string) => {
        routes.push({ kind: 'prefix', path: channel })
        return async () => {}
      },
    }
    ctx.provide('connection', {
      rpc: {
        handle: () => {
          throw new Error('cannot get property "webServer" without inject')
        },
      },
      [Symbol.for('cordis.original')]: raw,
    } as never)

    registerWorkbenchRpc(ctx, DEPS)
    await vi.waitFor(() => { expect(routes.length).toBe(1) }, { timeout: 2_000 })
    expect(routes[0]).toMatchObject({ kind: 'prefix', path: WORKBENCH_RPC_CHANNEL })
    expect(workbenchRpcStatus()).toMatchObject({
      channel: WORKBENCH_RPC_CHANNEL, registered: true, awaiting: false, via: 'raw',
    })
    await ctx.fiber.dispose()
  })

  it('uses the public rpc.handle when the raw service exposes no register', async () => {
    // 未来 DSH 若移除内部 register，就退回公开入口；此时 via 应记为 public。
    let removed = false
    const ctx = new Context()
    ctx.provide('connection', {
      rpc: {
        handle: () => async () => { removed = true },
      },
    } as never)
    registerWorkbenchRpc(ctx, DEPS)
    await vi.waitFor(() => {
      expect(workbenchRpcStatus()).toMatchObject({ registered: true, via: 'public' })
    }, { timeout: 2_000 })
    await ctx.fiber.dispose()
    expect(removed).toBe(true)
  })
})
