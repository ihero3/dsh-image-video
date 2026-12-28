// @vitest-environment jsdom
/**
 * P2-3 L2-E 项目云同步面板：三条不变量在界面上的证据。
 *
 * - 远端有新版只提示、**不自动拉取**（`I-1`）；拉取一定是用户点的，且进**新项目**。
 * - 冲突必须显式三选一，差异面板只读。
 * - 未登录只禁用同步按钮，本地项目与编辑照常（`I-3`）。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { WorkbenchRpcError, type WorkbenchApi } from '../src/client/api.ts'
import { clientProps, cleanup, fakeApi, OUTPUT_VIDEO, render } from './client-fake-api.ts'
import type { CloudProject, CloudSyncSnapshot } from '../src/workbench/project-cloud.ts'
import type { SyncBaseRecord } from '../src/workbench/project-sync-local.ts'

afterEach(cleanup)

const LOCAL_KEY = 'prj-1'
const CLOUD: CloudProject = {
  id: 'pj_cloud_1', clientKey: LOCAL_KEY, name: '测试项目', role: 'owner', latestRevision: 5,
  updatedAt: '2026-12-11T00:00:00.000Z',
}
const BASE: SyncBaseRecord = {
  revision: 2, syncJson: '{"project":{"name":"测试项目"}}', contentHash: 'h2', savedAt: '2026-12-10T00:00:00.000Z',
}
const REMOTE: CloudSyncSnapshot = {
  revision: 5, contentHash: 'h5', summary: { assets: 3, timelines: 1, workflows: 2 },
  syncJson: '{"project":{"name":"测试项目"},"assets":[],"timelines":[],"workflows":[]}',
  accountName: 'alice', createdAt: '2026-12-11T00:00:00.000Z',
}

/** 打开工作台并等同步面板出现（它默认展开，排 dock 最前）。 */
async function openPanel(api: WorkbenchApi) {
  const view = render(<Workbench {...clientProps({ api })} />)
  await waitFor(() => { expect(view.container.querySelector('[data-project-sync-pane="true"]')).toBeTruthy() }, { timeout: 4000 })
  return view
}

async function linkedApi(overrides: Partial<WorkbenchApi> = {}) {
  const host = fakeApi()
  // 先建一个本地项目：面板只对「已经选中的剧集」工作（没有项目时它只提示先选）。
  const project = await host.api.createProject('测试项目')
  const cloud: CloudProject = { ...CLOUD, clientKey: project.id }
  const api: WorkbenchApi = {
    ...host.api,
    listCloudProjects: async () => [cloud],
    readCloudProjectBase: async () => BASE,
    pullCloudProjectSync: async () => ({ modified: true, snapshot: REMOTE }),
    ...overrides,
  }
  return { host, api, project }
}

describe('项目云同步面板（L2-E）', () => {
  it('云端有新版只提示、不自动拉取，也不动本地项目数', async () => {
    const pushed: unknown[] = []
    const { host, api } = await linkedApi({
      pushCloudProjectSync: async input => { pushed.push(input); return { revision: 6 } },
    })
    const before = host.projects.length
    const view = await openPanel(api)

    const ahead = await waitFor(() => {
      const found = view.container.querySelector('[data-project-sync-remote-ahead="true"]')
      expect(found).toBeTruthy()
      return found as HTMLElement
    }, { timeout: 4000 })
    expect(ahead.textContent).toContain(en.projectSyncRemoteAhead.replace('{revision}', '5'))
    // 只探测不落地：没有导入调用，项目数不变。
    expect(host.calls).not.toContain('projects/cloud-import')
    expect(host.projects.length).toBe(before)
    expect(pushed).toHaveLength(0)
  })

  it('点提交把本地快照推上去，并记下新基线', async () => {
    const pushed: { baseRevision: number; syncJson: string; contentHash: string }[] = []
    const saved: number[] = []
    const { api } = await linkedApi({
      pushCloudProjectSync: async input => {
        pushed.push({ baseRevision: input.baseRevision, syncJson: input.syncJson, contentHash: input.contentHash })
        return { revision: 3 }
      },
      saveCloudProjectBase: async input => { saved.push(input.revision); return true },
    })
    const view = await openPanel(api)
    const button = await waitFor(() => {
      const found = view.container.querySelector('[data-project-sync-push="true"]') as HTMLButtonElement | null
      expect(found).toBeTruthy()
      return found as HTMLButtonElement
    }, { timeout: 4000 })
    await waitFor(() => { expect(button.disabled).toBe(false) })
    fireEvent.click(button)

    await waitFor(() => { expect(pushed).toHaveLength(1) })
    // 提交必须带基线版本（不猜 0，否则等于无条件覆盖云端）。
    expect(pushed[0]?.baseRevision).toBe(2)
    expect(pushed[0]?.syncJson.length).toBeGreaterThan(0)
    expect(saved).toEqual([3])
    // 提交后立刻显示云端 v3，不必等手点刷新（2026-12-28 用户反馈）。
    await waitFor(() => {
      expect(view.container.querySelector('[data-project-sync-remote-revision="3"]')).toBeTruthy()
    }, { timeout: 4000 })
    expect(view.container.querySelector('[data-project-sync-remote-ahead="true"]')).toBeNull()
  })

  it('本地内容与云端最新版一致时不重复提交', async () => {
    const pushed: unknown[] = []
    const { api } = await linkedApi({
      pullCloudProjectSync: async () => ({ modified: false }),
      readCloudProjectBase: async () => ({
        revision: 5,
        syncJson: '{"assets":[],"resources":[],"timelines":[],"workflows":[],"tasks":[]}',
        contentHash: 'hash-fake', savedAt: '2026-12-28T00:00:00.000Z',
      }),
      pushCloudProjectSync: async input => { pushed.push(input); return { revision: 6 } },
    })
    const view = await openPanel(api)
    const button = await waitFor(() => {
      const found = view.container.querySelector('[data-project-sync-push="true"]') as HTMLButtonElement | null
      expect(found).toBeTruthy()
      return found as HTMLButtonElement
    }, { timeout: 4000 })
    await waitFor(() => { expect(button.disabled).toBe(false) })
    fireEvent.click(button)

    await waitFor(() => {
      expect(view.container.textContent).toContain(en.projectSyncUpToDate.replace('{revision}', '5'))
    }, { timeout: 4000 })
    expect(pushed).toHaveLength(0)
  })

  it('最近版本可选历史版本，拉取为副本按所选版本导入正文', async () => {
    const pulls: unknown[] = []
    const imported: string[] = []
    const { api } = await linkedApi({
      listCloudProjectRevisions: async () => [
        { revision: 5, summary: {}, accountName: 'alice', createdAt: '2026-12-28T08:55:00.000Z' },
        { revision: 4, summary: {}, accountName: 'alice', createdAt: '2026-12-28T08:54:00.000Z' },
      ],
      pullCloudProjectSync: async input => {
        pulls.push(input)
        if (input.exactRevision === true && input.revision === 4) {
          return { modified: true, snapshot: { ...REMOTE, revision: 4, syncJson: '{"v":4}' } }
        }
        return { modified: false }
      },
      importCloudProjectSync: async input => {
        imported.push(input.syncJson)
        return { projectId: 'prj-copy-1', projectName: '测试项目（云端）' }
      },
    })
    const view = await openPanel(api)
    const toggle = await waitFor(() => {
      const found = view.container.querySelector('[data-project-sync-revisions-toggle="true"]') as HTMLButtonElement | null
      expect(found).toBeTruthy()
      return found as HTMLButtonElement
    }, { timeout: 4000 })
    fireEvent.click(toggle)
    const pick = await waitFor(() => {
      const found = view.container.querySelector('[data-project-sync-revision-pick="4"]') as HTMLButtonElement | null
      expect(found).toBeTruthy()
      return found as HTMLButtonElement
    }, { timeout: 4000 })
    fireEvent.click(pick)
    expect(pick.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(view.container.querySelector('[data-project-sync-pull="true"]') as HTMLElement)

    await waitFor(() => { expect(imported).toEqual(['{"v":4}']) }, { timeout: 4000 })
    expect(pulls).toContainEqual({ projectId: 'pj_cloud_1', revision: 4, exactRevision: true })
  })

  it('409 弹出冲突面板：差异只读，覆盖云端用远端 revision 重放', async () => {
    const revisions: number[] = []
    let attempt = 0
    const { api } = await linkedApi({
      pushCloudProjectSync: async input => {
        revisions.push(input.baseRevision)
        attempt += 1
        if (attempt === 1) {
          throw new WorkbenchRpcError('版本冲突', 'SYNC_CONFLICT', {
            conflict: { current: REMOTE, yours: { summary: { assets: 1, timelines: 1, workflows: 0 } } },
          })
        }
        return { revision: 6 }
      },
    })
    const view = await openPanel(api)
    const push = await waitFor(() => {
      const found = view.container.querySelector('[data-project-sync-push="true"]') as HTMLButtonElement | null
      expect(found).toBeTruthy()
      return found as HTMLButtonElement
    }, { timeout: 4000 })
    await waitFor(() => { expect(push.disabled).toBe(false) })
    fireEvent.click(push)

    const conflict = await waitFor(() => {
      const found = view.container.querySelector('[data-project-sync-conflict="true"]')
      expect(found).toBeTruthy()
      return found as HTMLElement
    }, { timeout: 4000 })
    // 双方摘要都要摆出来，别只报"冲突了"。
    expect(conflict.querySelector('[data-project-sync-yours="true"]')?.textContent).toContain('1')
    expect(conflict.querySelector('[data-project-sync-theirs="5"]')).toBeTruthy()
    // 三选一常驻：另存必须有。
    expect(conflict.querySelector('[data-project-sync-save-as="true"]')).toBeTruthy()

    fireEvent.click(conflict.querySelector('[data-project-sync-diff-toggle="true"]') as HTMLElement)
    const rows = await waitFor(() => {
      const found = view.container.querySelectorAll('[data-project-sync-diff-row]')
      expect(found.length).toBeGreaterThan(0)
      return found
    }, { timeout: 4000 })
    // 差异面板只有展示用的表格，没有任何可勾选/可合并的控件。
    expect(view.container.querySelector('[data-project-sync-diff="true"] input')).toBeNull()
    expect(rows[0]?.getAttribute('data-project-sync-diff-state')).toBeTruthy()

    fireEvent.click(conflict.querySelector('[data-project-sync-override="true"]') as HTMLElement)
    await waitFor(() => { expect(revisions).toEqual([2, 5]) })
  })

  it('未登录只禁用同步，本地项目照常可用', async () => {
    const { api } = await linkedApi({
      listCloudProjects: async () => { throw new Error('还没登录 threevideo 网站：先登录再拉取云端技能库') },
    })
    const view = await openPanel(api)

    await waitFor(() => {
      expect(view.container.querySelector('[data-project-sync-signed-out="true"]')).toBeTruthy()
    }, { timeout: 4000 })
    const state = view.container.querySelector('[data-project-sync-pane="true"]')
    expect(state?.getAttribute('data-project-sync-state')).toBe('signed-out')
    const push = view.container.querySelector('[data-project-sync-push="true"]') as HTMLButtonElement
    expect(push.disabled).toBe(true)
    // 2026-12-18 用户体检：禁用按钮必须给原因，不能只灰掉不解释。
    // 相邻的「拉取」按钮早有 title，提交按钮不该例外。
    expect(push.getAttribute('title')).toBeTruthy()
    expect(push.getAttribute('title')).not.toBe('')
    // 本地功能不受影响：顶栏项目选择器还在。
    expect(view.container.querySelector('[data-project-select="true"]')).toBeTruthy()
  })

  // 2026-12-11 用户反馈：登录之后同步面板仍显示未登录，得手点「刷新」才恢复。
  // 登录态一变（顶栏拉到 signedIn=true）面板就得自己重探云端。
  it('登录后自动重探云端，不需要手点刷新', async () => {
    let signedIn = false
    const { api, project } = await linkedApi({
      authHealth: async () => ({
        ready: true, credentials: true, signedIn, hasKey: true, provider: 'threevideo',
        providers: [{ id: 'threevideo', label: 'Threevideo', settable: true, testable: true }],
        ...signedIn ? { email: 'tester@example.com' } : {},
      }),
      listCloudProjects: async () => {
        if (!signedIn) throw new Error('还没登录 threevideo 网站：先登录再拉取云端技能库')
        return [{ ...CLOUD, clientKey: project.id }]
      },
    })
    const view = await openPanel(api)

    await waitFor(() => {
      expect(view.container.querySelector('[data-project-sync-signed-out="true"]')).toBeTruthy()
    }, { timeout: 4000 })

    signedIn = true
    window.dispatchEvent(new Event('focus'))
    await waitFor(() => {
      expect(view.container.querySelector('[data-project-sync-signed-out="true"]')).toBeNull()
    }, { timeout: 4000 })
    expect(view.container.querySelector('[data-project-sync-pane="true"]')?.getAttribute('data-project-sync-state')).toBe('remote-ahead')
    // 恢复后按钮可用，不用再点一次「刷新」。
    expect((view.container.querySelector('[data-project-sync-push="true"]') as HTMLButtonElement).disabled).toBe(false)
  })
})

/**
 * P2-4 L3-A：云端成片区。
 *
 * 只钉三件事，其余交给宿主用例：上传带的是**云端**项目 id 与 outputs 里的路径、
 * 网页地址如实透出、未绑定时不给上传按钮（先提交一次再说）。
 */
describe('项目云同步面板 · 云端成片（L3-A）', () => {
  const MEDIA = {
    id: 'md_1', kind: 'video', fileName: 'clip.mp4', bytes: 4_096_000,
    durationMs: 0, width: 0, height: 0, revision: 5,
    accountName: 'alice', createdAt: '2026-12-11T00:00:00.000Z', contentHash: 'abcdef1234567890',
    url: 'https://cdn.example.test/md_1',
  }

  it('点上传把云端 id、outputs 路径与当前版本交给宿主，并在网页链接上回显', async () => {
    const uploaded: { projectId: string; path: string; revision?: number }[] = []
    const { api } = await linkedApi({
      listCloudProjectMedia: async () => ({
        media: [MEDIA], webUrl: 'https://www.example.test/projects/pj_cloud_1',
      }),
      uploadCloudProjectMedia: async input => { uploaded.push({ ...input }); return { ...MEDIA, id: 'md_2' } },
    })
    const view = await openPanel(api)

    const link = await waitFor(() => {
      const found = view.container.querySelector('[data-project-media-web="true"]') as HTMLAnchorElement | null
      expect(found).toBeTruthy()
      return found!
    }, { timeout: 4000 })
    expect(link.getAttribute('href')).toBe('https://www.example.test/projects/pj_cloud_1')
    // 云端已有一条：显示在列表里，而不是只报计数
    expect(view.container.querySelector('[data-project-media-item="md_1"]')).toBeTruthy()
    // 版本号 + 内容指纹短码，让同一版本里不同导出的成片也能一眼分清
    expect(view.container.querySelector('[data-project-media-hash="abcdef12"]')?.textContent).toBe('abcdef12')

    const button = view.container.querySelector('[data-project-media-upload="/tmp/outputs/clip.mp4"]') as HTMLButtonElement
    expect(button).toBeTruthy()
    fireEvent.click(button)
    await waitFor(() => { expect(uploaded).toHaveLength(1) }, { timeout: 4000 })
    expect(uploaded[0]).toEqual({ projectId: 'pj_cloud_1', path: '/tmp/outputs/clip.mp4', revision: 5 })
    expect(view.container.textContent).toContain(en.projectMediaUploaded.replace('{name}', 'clip.mp4'))
  })

  it('服务端命中同内容成片时提示跳过上传，不再报「已上传」', async () => {
    const { api } = await linkedApi({
      listCloudProjectMedia: async () => ({ media: [MEDIA], webUrl: 'https://www.example.test/projects/pj_cloud_1' }),
      uploadCloudProjectMedia: async () => MEDIA,
    })
    const view = await openPanel(api)
    const button = await waitFor(() => {
      const found = view.container.querySelector('[data-project-media-upload="/tmp/outputs/clip.mp4"]') as HTMLButtonElement | null
      expect(found).toBeTruthy()
      return found as HTMLButtonElement
    }, { timeout: 4000 })
    fireEvent.click(button)

    await waitFor(() => {
      expect(view.container.textContent).toContain(en.projectMediaDuplicate)
    }, { timeout: 4000 })
    expect(view.container.textContent).not.toContain(en.projectMediaUploaded.replace('{name}', 'clip.mp4'))
  })

  it('还没绑定云端项目时只提示先提交，不列上传按钮', async () => {
    const { api } = await linkedApi({ listCloudProjects: async () => [] })
    const view = await openPanel(api)
    await waitFor(() => {
      expect(view.container.querySelector('[data-project-media-need-link="true"]')).toBeTruthy()
    }, { timeout: 4000 })
    expect(view.container.querySelector('[data-project-media-upload]')).toBeNull()
  })

  it('mkv 只给一句说明、不给上传按钮（网页播放器放不了 matroska）', async () => {
    const mkv = {
      name: '成片.mkv', path: '/tmp/outputs/成片.mkv', kind: 'video' as const,
      bytes: 8_000_000, modifiedAt: '2026-12-11T10:00:00.000Z',
    }
    const { api } = await linkedApi({
      listCloudProjectMedia: async () => ({ media: [], webUrl: 'https://www.example.test/projects/pj_cloud_1' }),
      listOutputs: async () => [OUTPUT_VIDEO, mkv],
    })
    const view = await openPanel(api)

    await waitFor(() => {
      expect(view.container.querySelector('[data-project-media-upload="/tmp/outputs/clip.mp4"]')).toBeTruthy()
    }, { timeout: 4000 })
    // mkv 不消失（否则用户以为没导出），但不给按钮：点了只会被服务端 422
    expect(view.container.querySelector('[data-project-media-upload="/tmp/outputs/成片.mkv"]')).toBeNull()
    const note = view.container.querySelector('[data-project-media-unplayable]')
    expect(note?.getAttribute('data-project-media-unplayable')).toBe('1')
  })
})
