// @vitest-environment jsdom
/**
 * 云端项目同步失败：EN 界面不能漏服务端中文。
 *
 * 服务端 `/v1/projects` 的 message 是写死的中文（「当前角色不能提交」等），宿主把
 * `ProjectCloudError.code` 一并穿过信封后，按 code 换本地文案
 * （`src/client/project-sync-error.ts`），message 只在 code 认不得时兜底。
 *
 * 这里钉三件事：
 * - 映射表本身：八个 code 全覆盖、zh/en 都有、**EN 文案不含中日韩字符**；
 * - 标题与详情之间的冒号也本地化（EN 半角），不能照搬中文全角；
 * - 真的挂到面板上：注入带中文 message 的 code，EN 界面整块错误零 CJK。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en, zh, type WorkbenchLocaleKey } from '../src/client/locales.ts'
import { WorkbenchRpcError, type WorkbenchApi } from '../src/client/api.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import { SYNC_ERROR_LOCALE_KEYS, syncErrorKey } from '../src/client/project-sync-error.ts'

afterEach(cleanup)

const CJK = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/

const CLOUD = {
  id: 'pj_cloud_1', clientKey: '', name: '测试项目', role: 'owner' as const, latestRevision: 5,
  updatedAt: '2026-12-11T00:00:00.000Z',
}

/** 建一个本地项目再挂云端，同步面板才会渲染（没项目只显示「先选一个剧集」）。 */
async function linkedApi(overrides: Partial<WorkbenchApi> = {}) {
  const host = fakeApi()
  const project = await host.api.createProject('测试项目')
  const api: WorkbenchApi = {
    ...host.api,
    listCloudProjects: async () => [{ ...CLOUD, clientKey: project.id }],
    ...overrides,
  }
  return { api }
}

async function openPanel(api: WorkbenchApi) {
  const view = render(<Workbench {...clientProps({ api })} />)
  await waitFor(() => { expect(view.container.querySelector('[data-project-sync-pane="true"]')).toBeTruthy() }, { timeout: 4000 })
  return view
}

async function errorAlert(view: ReturnType<typeof render>) {
  const found = await waitFor(() => {
    const node = view.container.querySelector('[data-project-sync-error="true"]')
    expect(node).toBeTruthy()
    return node
  }, { timeout: 4000 })
  return found!
}

describe('同步错误码 → 本地文案', () => {
  it('八个 code 全覆盖，且 zh/en 都有非空文案', () => {
    for (const [code, key] of Object.entries(SYNC_ERROR_LOCALE_KEYS)) {
      expect(syncErrorKey(code), code).toBe(key)
      expect(zh[key as WorkbenchLocaleKey]?.trim(), `zh ${code}`).toBeTruthy()
      expect(en[key as WorkbenchLocaleKey]?.trim(), `en ${code}`).toBeTruthy()
    }
  })

  it('EN 文案里不许有中日韩字符（这条就是当初漏中文的破绽）', () => {
    for (const key of Object.values(SYNC_ERROR_LOCALE_KEYS)) {
      expect(CJK.test(en[key as WorkbenchLocaleKey]), `${key}: ${en[key as WorkbenchLocaleKey]}`).toBe(false)
    }
  })

  it('中英不是同一句（漏翻会两边一样）', () => {
    for (const key of Object.values(SYNC_ERROR_LOCALE_KEYS)) {
      expect(en[key as WorkbenchLocaleKey]).not.toBe(zh[key as WorkbenchLocaleKey])
    }
  })

  it('服务端同步错误码一个都不许少', () => {
    for (const code of ['SYNC_CONFLICT', 'SYNC_TOO_LARGE', 'FORBIDDEN_ROLE', 'USER_NOT_FOUND',
      'PROJECT_NOT_FOUND', 'MISSING_FIELD', 'INVALID_FIELD', 'INTERNAL']) {
      expect(syncErrorKey(code), code).toBeDefined()
    }
  })

  it('认不得的 code / 没有 code 都回落到服务端 message', () => {
    expect(syncErrorKey(undefined)).toBeUndefined()
    expect(syncErrorKey('SOMETHING_ELSE')).toBeUndefined()
  })

  it('标题那行的模板 zh 用全角、en 用半角冒号', () => {
    expect(en.projectSyncErrorLine).toBe('{title}: {detail}')
    expect(zh.projectSyncErrorLine).toBe('{title}：{detail}')
  })
})

describe('同步失败在面板上的显示', () => {
  it('探测云端失败（PROJECT_NOT_FOUND）：EN 界面显示英文，整块错误零 CJK', async () => {
    const { api } = await linkedApi({
      listCloudProjects: async () => {
        throw new WorkbenchRpcError('项目不存在或无权限访问', 'PROJECT_NOT_FOUND')
      },
    })
    const view = await openPanel(api)
    const text = (await errorAlert(view)).textContent ?? ''
    expect(text).toContain(en.projectSyncErrProjectNotFound)
    expect(text).toContain(en.projectSyncError)
    expect(CJK.test(text), `错误块里混进了中文：${text}`).toBe(false)
  })

  it('提交失败（FORBIDDEN_ROLE）：服务端中文 message 不出现在 EN 界面', async () => {
    const { api } = await linkedApi({
      pushCloudProjectSync: async () => {
        throw new WorkbenchRpcError('云端项目 HTTP 403：当前角色不能提交', 'FORBIDDEN_ROLE')
      },
    })
    const view = await openPanel(api)
    const button = await waitFor(() => {
      const found = view.container.querySelector('[data-project-sync-push="true"]') as HTMLButtonElement | null
      expect(found).toBeTruthy()
      expect(found?.disabled).toBe(false)
      return found!
    }, { timeout: 4000 })
    fireEvent.click(button)

    const text = (await errorAlert(view)).textContent ?? ''
    expect(text).toContain(en.projectSyncErrForbidden)
    expect(text).not.toContain('当前角色不能提交')
    expect(CJK.test(text), `错误块里混进了中文：${text}`).toBe(false)
  })

  it('认不得的 code 仍显示服务端 message（有信息量好过一句 sync failed）', async () => {
    const { api } = await linkedApi({
      listCloudProjects: async () => {
        throw new WorkbenchRpcError('存储侧返回了个新错误', 'SYNC_BRAND_NEW_CODE')
      },
    })
    const view = await openPanel(api)
    expect((await errorAlert(view)).textContent ?? '').toContain('存储侧返回了个新错误')
  })

  // 2026-12-18 用户体检：中文界面曾直接露出英文 `fetch failed`——网络层异常没有 code，
  // 原文被当 detail 塞进中文句子。无 code 的英文异常必须换成本地化兜底文案。
  it('无 code 的英文网络异常在中文界面给本地化兜底，不露英文原文', async () => {
    const { api } = await linkedApi({
      listCloudProjects: async () => { throw new Error('fetch failed') },
    })
    const view = render(<Workbench {...clientProps({ api })} t={key => zh[key]} />)
    await waitFor(() => { expect(view.container.querySelector('[data-project-sync-pane="true"]')).toBeTruthy() }, { timeout: 4000 })
    const text = (await errorAlert(view)).textContent ?? ''
    expect(text).not.toContain('fetch failed')
    expect(text).toContain(zh.projectSyncErrNetwork)
  })
})
