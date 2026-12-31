/**
 * 网关文本调用的重试契约（内容无关）：
 * - 瞬时网络抖动 / 超时 / 429 等可自愈错误，短退避有限次重试；
 * - 鉴权失败 / 额度不足等不可自愈错误立即抛出，不放大调用量；
 * - 重试耗尽仍如实抛出，不静默降级。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { callGatewayText } from '../src/host/gateway-text.ts'

const originalFetch = globalThis.fetch
const credentials = { baseURL: 'https://www.threevideo.com/v1', apiKey: 'test' }
const input = { credentials, model: 'demo-model', prompt: '演示提示词', maxTokens: 4096 }

const okResponse = (content: string): Response => new Response(
  JSON.stringify({ choices: [{ message: { content } }] }),
  { status: 200, headers: { 'content-type': 'application/json' } },
)

afterEach(() => {
  vi.useRealTimers()
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
})

describe('callGatewayText 可重试错误短退避', () => {
  it('fetch failed 抖动一次后成功，自愈且只多一次调用', async () => {
    vi.useFakeTimers()
    let calls = 0
    globalThis.fetch = vi.fn(async () => {
      calls += 1
      if (calls === 1) throw new TypeError('fetch failed')
      return okResponse('{"ok":true}')
    }) as typeof fetch
    const done = callGatewayText(input)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await done).toBe('{"ok":true}')
    expect(calls).toBe(2)
  })

  it('单次超时后恢复，重试一次产出结果', async () => {
    vi.useFakeTimers()
    let calls = 0
    globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      calls += 1
      if (calls === 1) {
        // 首次永不主动返回，靠 requestFull 的超时 abort 触发 GenerationError('timeout')
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new TypeError('aborted')))
        })
      }
      return okResponse('超时重试成功')
    }) as typeof fetch
    const done = callGatewayText(input)
    // 120s 超时 + 1.5s 退避
    await vi.advanceTimersByTimeAsync(122_000)
    expect(await done).toBe('超时重试成功')
    expect(calls).toBe(2)
  })

  it('429 限流一次后成功（回归既有行为）', async () => {
    vi.useFakeTimers()
    let calls = 0
    globalThis.fetch = vi.fn(async () => {
      calls += 1
      if (calls === 1) {
        return new Response(JSON.stringify({ error: 'rate limited' }), {
          status: 429, headers: { 'content-type': 'application/json' },
        })
      }
      return okResponse('限流重试成功')
    }) as typeof fetch
    const done = callGatewayText(input)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await done).toBe('限流重试成功')
    expect(calls).toBe(2)
  })
})

describe('callGatewayText 不可重试与重试耗尽', () => {
  it('401 鉴权失败立即抛出，不重试、不放大调用量', async () => {
    vi.useFakeTimers()
    let calls = 0
    globalThis.fetch = vi.fn(async () => {
      calls += 1
      return new Response(JSON.stringify({ error: 'bad key' }), {
        status: 401, headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch
    await expect(callGatewayText(input)).rejects.toThrow(/鉴权失败/)
    expect(calls).toBe(1)
  })

  it('持续 fetch failed 达到重试上限后如实抛出，不静默降级', async () => {
    vi.useFakeTimers()
    let calls = 0
    globalThis.fetch = vi.fn(async () => {
      calls += 1
      throw new TypeError('fetch failed')
    }) as typeof fetch
    const done = callGatewayText(input)
    const assertion = expect(done).rejects.toThrow(/网络请求失败/)
    // 退避 1500ms + 3000ms
    await vi.advanceTimersByTimeAsync(10_000)
    await assertion
    expect(calls).toBe(3)
  })
})
