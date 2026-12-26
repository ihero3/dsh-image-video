// @vitest-environment jsdom
/**
 * 客户端 API 边界的后台任务约定：
 * - 明确标为长任务的 API 方法先 `background/submit`，再轮询 `background/get`；
 * - 结果从宿主账本取回，不直接等目标端点的同步响应；
 * - 显式 abort 会发 `background/cancel`，而不是把宿主任务丢在原地假装取消。
 */
import { describe, expect, it } from 'vitest'
import { createWorkbenchApi } from '../src/client/api.ts'

type Envelope = { ok: boolean; value?: unknown; error?: { message?: string } }

function machine(): { api: ReturnType<typeof createWorkbenchApi>; calls: Array<{ endpoint: string; payload: Record<string, unknown> }> } {
  const calls: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
  let polls = 0
  const api = createWorkbenchApi({
    rpc: {
      call: async (_channel: string, endpoint: string, payload: Record<string, unknown>): Promise<Envelope> => {
        calls.push({ endpoint, payload })
        if (endpoint === 'background/submit') {
          return {
            ok: true,
            value: {
              job: {
                schemaVersion: 1, id: 'bg-1', kind: 'text', lane: 'text',
                endpoint: String(payload['endpoint']), payload: payload['payload'],
                status: 'queued', createdAt: '2026-12-26T00:00:00.000Z', updatedAt: '2026-12-26T00:00:00.000Z',
              },
            },
          }
        }
        if (endpoint === 'background/get') {
          polls += 1
          return {
            ok: true,
            value: {
              job: polls === 1
                ? {
                  schemaVersion: 1, id: 'bg-1', kind: 'text', lane: 'text',
                  endpoint: 'episodes/suggestCounts', payload: {}, status: 'running',
                  createdAt: '2026-12-26T00:00:00.000Z', updatedAt: '2026-12-26T00:00:00.000Z',
                }
                : {
                  schemaVersion: 1, id: 'bg-1', kind: 'text', lane: 'text',
                  endpoint: 'episodes/suggestCounts', payload: {}, status: 'succeeded',
                  result: { episodes: 5, segments: 4, shots: 6 },
                  createdAt: '2026-12-26T00:00:00.000Z', updatedAt: '2026-12-26T00:00:00.000Z',
                },
            },
          }
        }
        if (endpoint === 'background/cancel') return { ok: true, value: { cancelled: true } }
        return { ok: false, error: { message: `unexpected endpoint ${endpoint}` } }
      },
    },
  } as never)
  return { api, calls }
}

describe('client background task boundary', () => {
  it('long API submits + polls, and never calls the target synchronously', async () => {
    const { api, calls } = machine()
    const result = await api.suggestEpisodeCounts({ script: '第一场', provider: 'p', model: 'm' })
    expect(result).toEqual({ episodes: 5, segments: 4, shots: 6 })
    expect(calls[0]).toEqual({
      endpoint: 'background/submit',
      payload: {
        endpoint: 'episodes/suggestCounts',
        payload: { script: '第一场', provider: 'p', model: 'm' },
      },
    })
    expect(calls.some(call => call.endpoint === 'episodes/suggestCounts')).toBe(false)
    expect(calls.filter(call => call.endpoint === 'background/get').length).toBeGreaterThanOrEqual(2)
  })

  it('显式 abort 会取消宿主任务，而不是让调用方单方面离开', async () => {
    const { api, calls } = machine()
    const controller = new AbortController()
    const pending = api.extractPrompt({ path: '/tmp/outputs/a.png' }, controller.signal)
    // 第一次 get 返回 running 后、下一轮检查前触发 abort
    setTimeout(() => { controller.abort() }, 50)
    await expect(pending).rejects.toThrow('后台任务已取消')
    expect(calls.some(call => call.endpoint === 'background/cancel')).toBe(true)
  })
})
