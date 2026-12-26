/**
 * 测试用：把一条「直接跑端点」的假 RPC 包成支持 `background/*` 的假宿主。
 *
 * 客户端现在会把白名单里的长端点自动提交成后台任务（`background/submit` +
 * 轮询 `background/get`）。端点映射测试只关心「哪个端点收到了什么载荷」——
 * 这个包装器在**测试替身内部**同步跑完目标端点并立即让任务成功，既不改变
 * 目标端点的调用记录，也让客户端的后台等待链走完整。
 */
interface Envelope {
  readonly ok: boolean
  readonly value?: unknown
  readonly error?: { readonly code?: string; readonly message?: string; readonly details?: Record<string, unknown> }
}

interface FakeBackgroundJob {
  readonly id: string
  readonly kind: string
  readonly lane: string
  readonly endpoint: string
  readonly payload: unknown
  readonly status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'
  readonly createdAt: string
  readonly updatedAt: string
  readonly error?: string
  readonly errorCode?: string
  readonly errorDetails?: Record<string, unknown>
  readonly result?: unknown
  readonly projectId?: string
}

type RawCall = (channel: string, endpoint: string, payload: any) => Promise<unknown> | unknown

export function withBackgroundJobs(raw: RawCall): (channel: string, endpoint: string, payload: any) => Promise<Envelope> {
  const jobs = new Map<string, FakeBackgroundJob>()
  let sequence = 0
  const stamp = '2026-12-26T00:00:00.000Z'
  const list = (): FakeBackgroundJob[] => [...jobs.values()]

  return async (channel, endpoint, payload) => {
    if (!endpoint.startsWith('background/')) return await raw(channel, endpoint, payload) as Envelope
    if (endpoint === 'background/submit') {
      const target = typeof payload['endpoint'] === 'string' ? payload['endpoint'] : ''
      const id = `bg-${++sequence}`
      const base: FakeBackgroundJob = {
        id, kind: 'io', lane: 'io', endpoint: target, payload: payload['payload'],
        status: 'running', createdAt: stamp, updatedAt: stamp,
        ...typeof payload['projectId'] === 'string' ? { projectId: payload['projectId'] } : {},
      }
      jobs.set(id, base)
      const settled = await raw(channel, target, payload['payload'] as Record<string, unknown>) as Envelope
      jobs.set(id, settled.ok
        ? { ...base, status: 'succeeded', result: settled.value }
        : {
            ...base, status: 'failed', error: settled.error?.message ?? '后台任务失败',
            ...settled.error?.code === undefined ? {} : { errorCode: settled.error.code },
            ...settled.error?.details === undefined ? {} : { errorDetails: settled.error.details },
          })
      return { ok: true, value: { job: jobs.get(id) } }
    }
    if (endpoint === 'background/get') {
      return { ok: true, value: { job: jobs.get(String(payload['id'])) } }
    }
    if (endpoint === 'background/list') {
      const projectId = typeof payload['projectId'] === 'string' ? payload['projectId'] : undefined
      return {
        ok: true,
        value: {
          jobs: list()
            .filter(job => projectId === undefined || job.projectId === projectId)
            .reverse(),
        },
      }
    }
    if (endpoint === 'background/cancel' || endpoint === 'background/retry') {
      return { ok: true, value: { cancelled: false, job: undefined } }
    }
    return { ok: false, error: { message: `unknown workbench endpoint: ${endpoint}` } }
  }
}
