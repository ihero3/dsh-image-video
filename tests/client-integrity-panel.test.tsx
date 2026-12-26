// @vitest-environment jsdom
/**
 * A104 数据完整性巡检入口：宿主端点对界面可达的门禁。
 *
 * 两层断言缺一不可：
 * 1. `createWorkbenchApi` + 假 rpc 钉住 endpoint/payload，替身证明不了映射对不对；
 * 2. 真界面钉住"点得到、看得见报告"——宿主有端点但 UI 没入口正是断链本身。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { createWorkbenchApi } from '../src/client/api.ts'
import type { IntegrityReport } from '../src/workbench/integrity.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import { withBackgroundJobs } from './background-rpc.ts'

afterEach(cleanup)

function machine(reply: (endpoint: string, payload: Record<string, unknown>) => unknown) {
  const calls: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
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

function renderWorkbench(maintenancePanes: boolean, integrity?: IntegrityReport) {
  const host = fakeApi(integrity === undefined ? {} : { integrity })
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '项目',
    createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
  })
  const view = render(<Workbench {...clientProps({ api: host.api, maintenancePanes })} />)
  return { host, view }
}

describe('maintenance/integrity 端点映射（假 rpc）', () => {
  it('打到正确端点，无载荷，原样返回宿主报告', async () => {
    const report: IntegrityReport = {
      healthy: false,
      counts: { total: 2, dangling: 1, orphans: 1 },
      issues: [
        { kind: 'dangling-clip-shot', id: 'clip-1', projectId: 'prj-1', detail: '片段引用了不存在的镜头' },
        { kind: 'orphan-workflow', id: 'wfl-old', projectId: 'prj-1', detail: '工作流属于已删项目' },
      ],
    }
    const { api, calls } = machine(() => ({ ok: true, value: { integrity: report } }))
    expect(await api.checkIntegrity()).toEqual(report)
    expect(calls).toEqual([{ endpoint: 'maintenance/integrity', payload: {} }])
  })
})

describe('诊断面板的巡检入口', () => {
  it('按需运行：挂载不自动扫描，点按钮后才出健康报告', async () => {
    const { host, view } = renderWorkbench(true)
    const panel = await waitFor(() => view.container.querySelector('[data-integrity-panel="true"]'), { timeout: 3000 })
    expect(panel).toBeTruthy()
    expect(host.calls).not.toContain('maintenance/integrity')

    const button = view.container.querySelector('[data-integrity-run="true"]') as HTMLElement
    expect(button).toBeTruthy()
    fireEvent.click(button)
    await waitFor(() => {
      expect(view.container.querySelector('[data-integrity-healthy="true"]')).toBeTruthy()
    })
    expect(host.calls).toContain('maintenance/integrity')
  })

  it('有问题时列出每项断链并给出悬空/孤儿计数摘要', async () => {
    const report: IntegrityReport = {
      healthy: false,
      counts: { total: 2, dangling: 1, orphans: 1 },
      issues: [
        { kind: 'dangling-clip-shot', id: 'clip-1', projectId: 'prj-1', detail: '时间轴片段引用了不存在的镜头 shot-9' },
        { kind: 'orphan-workflow', id: 'wfl-old', projectId: 'prj-1', detail: '工作流 wfl-old 属于已删项目' },
      ],
    }
    const { view } = renderWorkbench(true, report)
    const button = await waitFor(() => view.container.querySelector('[data-integrity-run="true"]') as HTMLElement)
    fireEvent.click(button)
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-integrity-issue]').length).toBe(2)
    })
    const summary = view.container.querySelector('[data-integrity-summary="true"]')
    expect(summary?.textContent).toContain('2')
    expect(summary?.textContent).toContain('1')
    expect(view.container.querySelector('[data-integrity-issue="dangling-clip-shot"]')?.textContent).toContain('shot-9')
    expect(view.container.querySelector('[data-integrity-issue="orphan-workflow"]')?.textContent).toContain('wfl-old')
  })

  it('运维面板默认关闭时没有巡检入口，创作界面不受影响', async () => {
    const { host, view } = renderWorkbench(false)
    // 等挂载完成（诊断快照仍会拉，但巡检不会）
    await waitFor(() => { expect(host.calls).toContain('diagnostics') })
    expect(view.container.querySelector('[data-integrity-run]')).toBeNull()
    expect(view.container.querySelector('[data-integrity-panel]')).toBeNull()
    expect(host.calls).not.toContain('maintenance/integrity')
  })
})
