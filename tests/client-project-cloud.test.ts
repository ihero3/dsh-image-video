/**
 * P2-3 L2-D：客户端 API 的端点映射门禁。
 *
 * 替身只能证明"调用没炸"，证明不了 endpoint/payload 是否正确——这里用
 * createWorkbenchApi + 假 rpc 逐条断言发出去的端点名与载荷。
 */
import { describe, expect, it } from 'vitest'
import { createWorkbenchApi, WorkbenchRpcError } from '../src/client/api.ts'
import { withBackgroundJobs } from './background-rpc.ts'

interface Call { endpoint: string; payload: Record<string, unknown> }

function machine(reply: (endpoint: string, payload: Record<string, unknown>) => unknown = () => ({ ok: true, value: {} })) {
  const calls: Call[] = []
  const api = createWorkbenchApi({
    rpc: {
      call: withBackgroundJobs(async (_channel: string, endpoint: string, payload: Record<string, unknown>) => {
        calls.push({ endpoint, payload })
        return reply(endpoint, payload)
      }),
    },
  } as never)
  return { api, calls }
}

const PROJECT = {
  id: 'pj_1', clientKey: 'prj-local-1', name: '测试项目', role: 'owner', latestRevision: 0,
}
const SNAPSHOT = {
  revision: 3, contentHash: 'sha-3', summary: { shots: 2 },
  syncJson: '{"timeline":{}}', accountName: 'alice', createdAt: '2026-12-10T00:00:00Z',
}

describe('云项目 API 端点映射（L2-D）', () => {
  it('list/create 走 projects/cloud-list 与 projects/cloud-create', async () => {
    const { api, calls } = machine((endpoint) => ({
      ok: true,
      value: endpoint === 'projects/cloud-list' ? { projects: [PROJECT] } : { project: PROJECT },
    }))
    expect(await api.listCloudProjects()).toEqual([PROJECT])
    expect(await api.createCloudProject({ name: '测试项目', clientKey: 'prj-local-1' })).toEqual(PROJECT)
    expect(calls).toEqual([
      { endpoint: 'projects/cloud-list', payload: {} },
      { endpoint: 'projects/cloud-create', payload: { name: '测试项目', clientKey: 'prj-local-1' } },
    ])
  })

  it('pull 带 revision，304 与空项目分开表达', async () => {
    const { api, calls } = machine((endpoint, payload) => ({
      ok: true,
      value: endpoint === 'projects/cloud-pull' && payload.revision === 2
        ? { modified: false }
        : { modified: true, snapshot: SNAPSHOT },
    }))
    expect(await api.pullCloudProjectSync({ projectId: 'pj_1', revision: 2 })).toEqual({ modified: false })
    expect(await api.pullCloudProjectSync({ projectId: 'pj_1' })).toEqual({ modified: true, snapshot: SNAPSHOT })
    expect(calls[0]).toEqual({ endpoint: 'projects/cloud-pull', payload: { projectId: 'pj_1', revision: 2 } })
    expect(calls[1]).toEqual({ endpoint: 'projects/cloud-pull', payload: { projectId: 'pj_1' } })
    await api.pullCloudProjectSync({ projectId: 'pj_1', revision: 3, exactRevision: true })
    expect(calls[2]).toEqual({ endpoint: 'projects/cloud-pull', payload: { projectId: 'pj_1', revision: 3, exactRevision: true } })
  })

  it('push 原样转发 baseRevision / summary / syncJson，并回显新 revision', async () => {
    const { api, calls } = machine(() => ({ ok: true, value: { revision: 4 } }))
    const summary = { shots: 2, tracks: 1 }
    expect(await api.pushCloudProjectSync({
      projectId: 'pj_1', baseRevision: 3, contentHash: 'sha-3', summary, syncJson: '{"v":4}',
    })).toEqual({ revision: 4 })
    expect(calls[0]).toEqual({
      endpoint: 'projects/cloud-push',
      payload: {
        projectId: 'pj_1', baseRevision: 3, contentHash: 'sha-3', summary, syncJson: '{"v":4}',
      },
    })
  })

  it('409 的 code 与冲突素材能从 RPC 错误到达界面', async () => {
    const conflict = {
      current: SNAPSHOT,
      yours: { summary: { shots: 9 } },
    }
    const { api } = machine(() => ({
      ok: false,
      error: { code: 'SYNC_CONFLICT', message: '远端已有更新版本', details: { conflict } },
    }))
    await expect(api.pushCloudProjectSync({
      projectId: 'pj_1', baseRevision: 2, contentHash: 'sha-y', summary: {}, syncJson: '{}',
    })).rejects.toMatchObject({ name: 'WorkbenchRpcError', code: 'SYNC_CONFLICT', details: { conflict } })
    try {
      await api.pushCloudProjectSync({
        projectId: 'pj_1', baseRevision: 2, contentHash: 'sha-y', summary: {}, syncJson: '{}',
      })
    } catch (error) {
      expect(error).toBeInstanceOf(WorkbenchRpcError)
      expect((error as WorkbenchRpcError).code).toBe('SYNC_CONFLICT')
    }
  })

  it('revisions / members 的端点与载荷不漂移', async () => {
    const member = { projectId: 'pj_1', userId: 7, email: 'e@example.com', role: 'editor' }
    const { api, calls } = machine((endpoint) => ({
      ok: true,
      value: endpoint === 'projects/cloud-revisions'
        ? { revisions: [{ revision: 1, summary: {}, accountName: 'alice', createdAt: '2026-12-10T00:00:00Z' }] }
        : { member },
    }))
    expect(await api.listCloudProjectRevisions('pj_1')).toHaveLength(1)
    expect(await api.addCloudProjectMember({ projectId: 'pj_1', email: 'e@example.com', role: 'editor' })).toEqual(member)
    expect(calls).toEqual([
      { endpoint: 'projects/cloud-revisions', payload: { projectId: 'pj_1' } },
      { endpoint: 'projects/cloud-members', payload: { projectId: 'pj_1', email: 'e@example.com', role: 'editor' } },
    ])
  })
})
