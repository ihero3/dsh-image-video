// @vitest-environment jsdom
/**
 * 云端成片上传失败：EN 界面不能漏中文。
 *
 * 起因是真机验完配额那条之后留下的一个破绽——服务端把「这个账号的云端成片已用
 * 20.0 GB，上限 20.0 GB…」写死成中文，宿主原样穿过信封，EN 界面上就变成
 * `Cloud deliverables：这个账号的…`。修法是按 code 换本地文案
 * （`src/client/project-media-error.ts`），message 只在 code 认不得时兜底。
 *
 * 这里钉两件事：
 * - 映射表本身：五个 code 全覆盖、zh/en 都有、**EN 文案里不许出现中日韩字符**；
 * - 真的挂到面板上：注入一个带中文 message 的 MEDIA_QUOTA_EXCEEDED，EN 界面
 *   必须显示英文那句、且整块错误文案里没有任何中文。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en, zh, type WorkbenchLocaleKey } from '../src/client/locales.ts'
import { WorkbenchRpcError, type WorkbenchApi } from '../src/client/api.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import { MEDIA_ERROR_LOCALE_KEYS, mediaErrorKey } from '../src/client/project-media-error.ts'
import type { CloudProject, CloudSyncSnapshot } from '../src/workbench/project-cloud.ts'
import type { SyncBaseRecord } from '../src/workbench/project-sync-local.ts'

afterEach(cleanup)

const CJK = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/

const MEDIA = {
  id: 'md_1', kind: 'video' as const, fileName: 'clip.mp4', bytes: 4_096_000,
  durationMs: 0, width: 0, height: 0, revision: 5,
  accountName: 'alice', createdAt: '2026-12-11T00:00:00.000Z', url: 'https://cdn.example.test/md_1',
}

const CLOUD: CloudProject = {
  id: 'pj_cloud_1', clientKey: 'prj-1', name: '测试项目', role: 'owner', latestRevision: 5,
  updatedAt: '2026-12-11T00:00:00.000Z',
}
const BASE: SyncBaseRecord = {
  revision: 2, syncJson: '{"project":{"name":"测试项目"}}', contentHash: 'h2', savedAt: '2026-12-10T00:00:00.000Z',
}
const REMOTE: CloudSyncSnapshot = {
  revision: 5, contentHash: 'h5', summary: { assets: 0, timelines: 0, workflows: 0 },
  syncJson: '{"project":{"name":"测试项目"},"assets":[],"timelines":[],"workflows":[]}',
  accountName: 'alice', createdAt: '2026-12-11T00:00:00.000Z',
}

/** 打开工作台并等成片面板就绪（面板默认展开，排 dock 最前）。 */
async function openPanel(api: WorkbenchApi) {
  const view = render(<Workbench {...clientProps({ api })} />)
  await waitFor(() => { expect(view.container.querySelector('[data-project-sync-pane="true"]')).toBeTruthy() }, { timeout: 4000 })
  return view
}

/** 绑好云端项目的最小环境（上传按钮只对已提交过的项目出现）。 */
async function linkedApi(overrides: Partial<WorkbenchApi> = {}) {
  const host = fakeApi()
  const project = await host.api.createProject('测试项目')
  const api: WorkbenchApi = {
    ...host.api,
    listCloudProjects: async () => [{ ...CLOUD, clientKey: project.id }],
    readCloudProjectBase: async () => BASE,
    pullCloudProjectSync: async () => ({ modified: true, snapshot: REMOTE }),
    listCloudProjectMedia: async () => ({ media: [], webUrl: 'https://www.example.test/projects/pj_cloud_1' }),
    ...overrides,
  }
  return { host, api }
}

describe('成片错误码 → 本地文案', () => {
  it('五个 code 全覆盖，且 zh/en 都有非空文案', () => {
    for (const [code, key] of Object.entries(MEDIA_ERROR_LOCALE_KEYS)) {
      expect(mediaErrorKey(code), code).toBe(key)
      expect(zh[key as WorkbenchLocaleKey]?.trim(), `zh ${code}`).toBeTruthy()
      expect(en[key as WorkbenchLocaleKey]?.trim(), `en ${code}`).toBeTruthy()
    }
  })

  it('EN 文案里不许有中日韩字符（这条就是当初漏中文的破绽）', () => {
    for (const key of Object.values(MEDIA_ERROR_LOCALE_KEYS)) {
      expect(CJK.test(en[key as WorkbenchLocaleKey]), `${key}: ${en[key as WorkbenchLocaleKey]}`).toBe(false)
    }
  })

  it('中英不是同一句（漏翻会两边一样）', () => {
    for (const key of Object.values(MEDIA_ERROR_LOCALE_KEYS)) {
      expect(en[key as WorkbenchLocaleKey]).not.toBe(zh[key as WorkbenchLocaleKey])
    }
  })

  it('五个上传 code + 删除路径的 404/403 都在表里（少一个就是半句话）', () => {
    for (const code of ['MEDIA_QUOTA_EXCEEDED', 'MEDIA_TOO_LARGE', 'MEDIA_BAD_NAME',
      'MEDIA_NOT_UPLOADED', 'MEDIA_STORAGE_UNAVAILABLE', 'NOT_FOUND', 'FORBIDDEN_ROLE']) {
      expect(mediaErrorKey(code), code).toBeDefined()
    }
  })

  it('认不得的 code / 没有 code 都回落到服务端 message', () => {
    expect(mediaErrorKey(undefined)).toBeUndefined()
    expect(mediaErrorKey('SOMETHING_ELSE')).toBeUndefined()
  })
})

describe('成片上传失败在面板上的显示', () => {
  it('MEDIA_QUOTA_EXCEEDED：EN 界面显示本地英文，不漏服务端中文', async () => {
    const { api } = await linkedApi({
      uploadCloudProjectMedia: async () => {
        // 服务端原话（中文 + 数字），宿主原样穿过来。
        throw new WorkbenchRpcError(
          '这个账号的云端成片已用 20.0 GB，上限 20.0 GB；先删掉旧成片，或导出 720p 代理再传',
          'MEDIA_QUOTA_EXCEEDED',
        )
      },
    })
    const view = await openPanel(api)

    const button = await waitFor(() => {
      const found = view.container.querySelector('[data-project-media-upload="/tmp/outputs/clip.mp4"]') as HTMLButtonElement | null
      expect(found).toBeTruthy()
      return found!
    }, { timeout: 4000 })
    fireEvent.click(button)

    const alert = await waitFor(() => {
      const found = view.container.querySelector('[data-project-sync-error="true"]')
      expect(found).toBeTruthy()
      return found!
    }, { timeout: 4000 })
    const text = alert.textContent ?? ''
    expect(text).toContain(en.projectMediaErrQuota)
    expect(text).toContain(en.projectMediaTitle)
    expect(CJK.test(text), `错误块里混进了中文：${text}`).toBe(false)
  })

  it('认不得的 code 仍显示服务端 message（有信息量好过一句 upload failed）', async () => {
    const { api } = await linkedApi({
      uploadCloudProjectMedia: async () => {
        throw new WorkbenchRpcError('存储侧返回了个新错误', 'MEDIA_UNKNOWN_NEW_CODE')
      },
    })
    const view = await openPanel(api)
    const button = await waitFor(() => {
      const found = view.container.querySelector('[data-project-media-upload="/tmp/outputs/clip.mp4"]') as HTMLButtonElement | null
      expect(found).toBeTruthy()
      return found!
    }, { timeout: 4000 })
    fireEvent.click(button)

    const alert = await waitFor(() => {
      const found = view.container.querySelector('[data-project-sync-error="true"]')
      expect(found).toBeTruthy()
      return found!
    }, { timeout: 4000 })
    expect(alert.textContent ?? '').toContain('存储侧返回了个新错误')
  })

  it('删除失败（404 已在网页端删掉）：EN 界面照样只说英文', async () => {
    const { api } = await linkedApi({
      listCloudProjectMedia: async () => ({ media: [MEDIA], webUrl: 'https://www.example.test/projects/pj_cloud_1' }),
      deleteCloudProjectMedia: async () => {
        throw new WorkbenchRpcError('成片记录不存在', 'NOT_FOUND')
      },
    })
    const view = await openPanel(api)
    const button = await waitFor(() => {
      const found = view.container.querySelector('[data-project-media-delete="md_1"]') as HTMLButtonElement | null
      expect(found).toBeTruthy()
      return found!
    }, { timeout: 4000 })
    fireEvent.click(button)

    const alert = await waitFor(() => {
      const found = view.container.querySelector('[data-project-sync-error="true"]')
      expect(found).toBeTruthy()
      return found!
    }, { timeout: 4000 })
    const text = alert.textContent ?? ''
    expect(text).toContain(en.projectMediaErrNotFound)
    expect(CJK.test(text), `删除失败也漏了中文：${text}`).toBe(false)
  })

  it('成片列表自身的条目仍在（报错不能把已有列表冲掉）', async () => {
    const { api } = await linkedApi({
      listCloudProjectMedia: async () => ({ media: [MEDIA], webUrl: 'https://www.example.test/projects/pj_cloud_1' }),
      uploadCloudProjectMedia: async () => {
        throw new WorkbenchRpcError('x', 'MEDIA_NOT_UPLOADED')
      },
    })
    const view = await openPanel(api)
    await waitFor(() => {
      expect(view.container.querySelector('[data-project-media-item="md_1"]')).toBeTruthy()
    }, { timeout: 4000 })
    const button = view.container.querySelector('[data-project-media-upload="/tmp/outputs/clip.mp4"]') as HTMLButtonElement
    fireEvent.click(button)
    const alert = await waitFor(() => {
      const found = view.container.querySelector('[data-project-sync-error="true"]')
      expect(found).toBeTruthy()
      return found!
    }, { timeout: 4000 })
    expect(alert.textContent ?? '').toContain(en.projectMediaErrNotUploaded)
    expect(view.container.querySelector('[data-project-media-item="md_1"]')).toBeTruthy()
  })
})
