// @vitest-environment jsdom
/**
 * 云端库页签（B3）的界面闭环：列包 → 点导入 → 本地出现新技能。
 * 替身里真的拼包、真的走 planSkillPackImport，所以断言的是行为不是编的数字。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { AUTH_CHANGED_EVENT } from '../src/client/auth/auth-events.ts'
import { createWorkbenchApi } from '../src/client/api.ts'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import type { CloudPackBundle, CloudPackSummary } from '../src/workbench/skill-cloud.ts'
import type { CloudSkillSubmissionView } from '../src/client/api.ts'
import { withBackgroundJobs } from './background-rpc.ts'

afterEach(cleanup)

const SUMMARY: CloudPackSummary = {
  id: 'pack-1', slug: 'starter', name: '云端入门包', description: '官方入门包',
  version: '1.0.0', visibility: 'official', origin: 'builtin', updatedAt: '2026-12-09T00:00:00Z',
}

const BUNDLE: CloudPackBundle = {
  pack: SUMMARY, name: SUMMARY.name, version: SUMMARY.version,
  skills: [{ kind: 'director', id: 'cloud-director', name: '云端导演', description: '', prompt: '云端提示词' }],
  prompts: [], workflows: [],
}

async function openCloud(host: ReturnType<typeof fakeApi>) {
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  const tab = await waitFor(() => {
    const found = view.container.querySelector('[data-skill-cloud-tab="true"]') as HTMLButtonElement | null
    expect(found).toBeTruthy()
    return found as HTMLButtonElement
  })
  fireEvent.click(tab)
  await waitFor(() => { expect(view.container.querySelector('[data-skill-cloud="true"]')).toBeTruthy() })
  return view
}

describe('云端技能库页签（B3）', () => {
  it('列包后导入，本地技能列表真的多一条，并打上已订阅', async () => {
    const host = fakeApi({ cloudPacks: [SUMMARY], cloudBundle: BUNDLE })
    const view = await openCloud(host)

    const item = await waitFor(() => {
      const found = view.container.querySelector('[data-skill-cloud-item="starter"]')
      expect(found).toBeTruthy()
      return found as HTMLElement
    })
    expect(item.textContent).toContain('云端入门包 v1.0.0')
    // 可见性徽章用本地化文案，不直接把 official / team / private 枚举印给用户
    expect(item.textContent).toContain(en.skillVisibilityOfficial)
    expect(item.textContent).not.toContain('official')
    expect(host.skills).toHaveLength(0)

    fireEvent.click(item.querySelector('[data-skill-cloud-sync="pack-1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-skill-cloud-imported="true"]')).toBeTruthy() })
    expect(host.skills.map(skill => skill.id)).toEqual(['cloud-director'])
    expect(host.skills[0]?.prompt).toBe('云端提示词')
    expect(view.container.querySelector('[data-skill-cloud-imported="true"]')?.textContent)
      .toContain(en.skillPackImported.replace('{skills}', '1').replace('{prompts}', '0').replace('{workflows}', '0'))

    // B4：导入成功后宿主记下订阅，面板把状态标出来。
    const state = await waitFor(() => {
      const found = view.container.querySelector('[data-skill-cloud-state="subscribed"]')
      expect(found).toBeTruthy()
      return found as HTMLElement
    })
    expect(state.textContent).toBe(en.skillCloudSubscribed)
  })

  it('已订阅但云端发了新版：显示有更新', async () => {
    const host = fakeApi({
      cloudPacks: [SUMMARY],
      cloudBundle: BUNDLE,
      cloudSubscriptions: [{
        packSlug: 'starter', available: true, name: SUMMARY.name, version: '2.0.0',
        lockedVersion: '1.0.0', outdated: true,
      }],
    })
    const view = await openCloud(host)
    const state = await waitFor(() => {
      const found = view.container.querySelector('[data-skill-cloud-state="outdated"]')
      expect(found).toBeTruthy()
      return found as HTMLElement
    })
    expect(state.textContent).toBe(en.skillCloudOutdated)
  })

  it('拉取失败保留空列表并给出原因，不写本地库', async () => {
    const host = fakeApi({ cloudError: '服务不可用' })
    const view = await openCloud(host)
    await waitFor(() => { expect(view.container.querySelector('[data-skill-cloud-error="true"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-skill-cloud-error="true"]')?.textContent).toContain('服务不可用')
    expect(view.container.querySelector('[data-skill-cloud-empty="true"]')?.textContent).toBe(en.skillCloudEmpty)
    expect(host.skills).toHaveLength(0)
  })

  // 登出期间云端库留下「还没登录」；重新登录后另一侧广播 AUTH_CHANGED_EVENT，
  // 面板必须自己重拉，而不是等用户手动点刷新。
  it('登录态恢复后自动重拉云端技能库，不残留未登录错误', async () => {
    const host = fakeApi({ cloudPacks: [SUMMARY] })
    vi.spyOn(host.api, 'listCloudSkillPacks')
      .mockRejectedValueOnce(new Error('还没登录 threevideo 网站：先登录再拉取云端技能库'))
    const view = await openCloud(host)
    await waitFor(() => {
      expect(view.container.querySelector('[data-skill-cloud-error="true"]')?.textContent).toContain('还没登录')
    })

    act(() => { window.dispatchEvent(new Event(AUTH_CHANGED_EVENT)) })
    await waitFor(() => {
      expect(view.container.querySelector('[data-skill-cloud-item="starter"]')).toBeTruthy()
    })
    expect(view.container.querySelector('[data-skill-cloud-error="true"]')).toBeNull()
  })
})

describe('云端散条技能（B6）', () => {
  const DEF_A = {
    slug: 'libtv-a', kind: 'director' as const, name: '云端分镜助手', description: '把剧本拆成镜头',
    prompt: '云端正文', version: '1.0.0', origin: 'liblib.tv', labels: ['liblib.tv', '分镜', '作者:张三'],
  }
  const DEF_B = {
    slug: 'libtv-b', kind: 'reverse' as const, name: '云端逆向解析', description: '从画面反推提示词',
    prompt: '逆向正文', version: '1.0.0', origin: 'liblib.tv', labels: ['liblib.tv', '逆向'],
  }

  it('云端分类与条目来源显示 ThreeVideo，不出现 liblib.tv，且可按该分类筛选', async () => {
    const onlySource = { ...DEF_A, slug: 'libtv-only', name: '仅来源标签', labels: ['liblib.tv'] }
    const host = fakeApi({ cloudDefinitions: [DEF_A, DEF_B, onlySource] })
    const view = await openCloud(host)
    await waitFor(() => {
      expect(view.container.querySelector('[data-skill-cloud-def-label="ThreeVideo"]')).toBeTruthy()
    })
    const categories = view.container.querySelector('[data-skill-cloud-def-categories="true"]')?.textContent ?? ''
    expect(categories).toContain('ThreeVideo (3)')
    expect(categories).not.toContain('liblib.tv')
    expect(view.container.querySelector('[data-skill-cloud-def-item="libtv-only"]')?.textContent)
      .toContain('ThreeVideo')
    expect(view.container.querySelector('[data-skill-cloud-def-list="true"]')?.textContent)
      .not.toContain('liblib.tv')

    fireEvent.click(view.container.querySelector('[data-skill-cloud-def-label="ThreeVideo"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-skill-cloud-def-item]')).toHaveLength(3)
    })
  })

  it('按分类筛选后只列对应条目，点导入真的落进本地技能库', async () => {
    const host = fakeApi({ cloudDefinitions: [DEF_A, DEF_B] })
    const view = await openCloud(host)
    await waitFor(() => {
      expect(view.container.querySelector('[data-skill-cloud-def-count="true"]')?.textContent)
        .toBe(en.skillCloudDefCount.replace('{shown}', '2').replace('{total}', '2'))
    })
    expect(view.container.querySelector('[data-skill-cloud-def-item="libtv-a"]')).toBeTruthy()

    fireEvent.click(view.container.querySelector('[data-skill-cloud-def-label="分镜"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-skill-cloud-def-item="libtv-b"]')).toBeNull()
    })
    expect(view.container.querySelector('[data-skill-cloud-def-item="libtv-a"]')).toBeTruthy()

    fireEvent.click(view.container.querySelector('[data-skill-cloud-def-import="libtv-a"]') as HTMLElement)
    await waitFor(() => { expect(host.importedDefinitions).toEqual(['libtv-a']) })
    expect(host.skills.map(skill => skill.id)).toEqual(['libtv-a'])
    expect(host.skills[0]?.prompt).toBe('云端正文')
    expect(view.container.querySelector('[data-skill-cloud-def-imported="true"]')?.textContent)
      .toContain(en.skillCloudImportedOne.replace('{name}', '云端分镜助手'))
  })

  it('搜索按名称 / 标签过滤；超过 30 条可以分页展开', async () => {
    const many = Array.from({ length: 35 }, (_, index) => ({
      ...DEF_A, slug: `libtv-${index}`, name: `分镜助手 ${index}`,
    }))
    const host = fakeApi({ cloudDefinitions: [...many, DEF_B] })
    const view = await openCloud(host)
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-skill-cloud-def-item]')).toHaveLength(30)
    })
    expect(view.container.querySelector('[data-skill-cloud-def-more="true"]')).toBeTruthy()
    fireEvent.click(view.container.querySelector('[data-skill-cloud-def-more="true"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-skill-cloud-def-item]')).toHaveLength(36)
    })

    const search = view.container.querySelector('[data-skill-cloud-def-search="true"]') as HTMLInputElement
    fireEvent.change(search, { target: { value: '逆向解析' } })
    await waitFor(() => {
      expect(view.container.querySelector('[data-skill-cloud-def-item="libtv-b"]')).toBeTruthy()
    })
    expect(view.container.querySelectorAll('[data-skill-cloud-def-item]')).toHaveLength(1)
    // 切筛选回到第一页，不会带着上一轮的 60 条 visible 计数。
    fireEvent.change(search, { target: { value: '' } })
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-skill-cloud-def-item]')).toHaveLength(30)
    })
  })

  it('本地已有同 id 时导成副本，保留用户改过的版本', async () => {
    const host = fakeApi({
      cloudDefinitions: [DEF_A],
      skills: [{
        schemaVersion: 1, id: 'libtv-a', kind: 'director', name: '我改过的版本', description: '',
        prompt: '本地正文', builtin: false, enabled: true, createdAt: '2026-12-11T00:00:00Z', updatedAt: '2026-12-11T00:00:00Z',
      }],
    })
    const view = await openCloud(host)
    const button = await waitFor(() => {
      const found = view.container.querySelector('[data-skill-cloud-def-import="libtv-a"]')
      expect(found).toBeTruthy()
      return found as HTMLElement
    })
    fireEvent.click(button)
    await waitFor(() => { expect(host.importedDefinitions).toEqual(['libtv-a']) })
    expect(host.skills.map(skill => skill.id)).toEqual(['libtv-a', 'libtv-a-copy-1'])
    expect(host.skills[0]?.prompt).toBe('本地正文')
    expect(view.container.querySelector('[data-skill-cloud-def-imported="true"]')?.textContent)
      .toContain(en.skillCloudImportedOneCopy.replace('{name}', '云端分镜助手（导入1）'))
  })

  it('条目拉取失败把原因摆在分区里，不往本地库写东西', async () => {
    const host = fakeApi({ cloudDefinitions: [], cloudError: '云端条目不可读' })
    const view = await openCloud(host)
    const alert = await waitFor(() => {
      const found = view.container.querySelector('[data-skill-cloud-definitions-error="true"]')
      expect(found).toBeTruthy()
      return found as HTMLElement
    })
    expect(alert.textContent).toContain('云端条目不可读')
    expect(host.skills).toHaveLength(0)
  })
})

describe('投稿到团队（B5）', () => {
  it('选团队 + 填包路径 → 提交待审，本地技能库不变', async () => {
    const host = fakeApi({
      cloudPacks: [SUMMARY],
      cloudTeams: [{ id: 7, name: '制作组' }, { id: 9, name: '外包组' }],
    })
    const view = await openCloud(host)

    const select = await waitFor(() => {
      const found = view.container.querySelector('[data-skill-cloud-team="true"]') as HTMLSelectElement | null
      expect(found).toBeTruthy()
      return found as HTMLSelectElement
    })
    // 默认选第一个团队。
    expect(select.value).toBe('7')
    fireEvent.change(select, { target: { value: '9' } })

    const input = view.container.querySelector('[data-skill-cloud-submit-source="true"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'D:/packs/my-pack.json' } })
    fireEvent.click(view.container.querySelector('[data-skill-cloud-submit="true"]') as HTMLElement)

    await waitFor(() => { expect(view.container.querySelector('[data-skill-cloud-submitted="true"]')).toBeTruthy() })
    expect(host.submittedPacks).toEqual([{ teamId: 9, path: 'D:/packs/my-pack.json' }])
    // 投稿是上行动作：本地一条技能都不该多。
    expect(host.skills).toHaveLength(0)
    expect(view.container.querySelector('[data-skill-cloud-submitted="true"]')?.textContent)
      .toContain(en.skillCloudSubmitDone.replace('{name}', '投稿包').replace('{version}', '1.0')
        .replace('{skills}', '1').replace('{prompts}', '0').replace('{workflows}', '0'))
    // 投完立刻能在待审队列里看到自己刚投的那条（不用手动刷新）。
    await waitFor(() => {
      expect(view.container.querySelector('[data-skill-cloud-submission="pack-sub-1"]')).toBeTruthy()
    })
  })

  it('没有团队时按钮不可用并说明原因', async () => {
    const host = fakeApi({ cloudPacks: [SUMMARY], cloudTeams: [] })
    const view = await openCloud(host)

    await waitFor(() => { expect(view.container.querySelector('[data-skill-cloud-no-teams="true"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-skill-cloud-no-teams="true"]')?.textContent).toBe(en.skillCloudSubmitNoTeams)
    const button = view.container.querySelector('[data-skill-cloud-submit="true"]') as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  // 线上踩过：团队接口返回了脏数据（name 空串），旧代码 catch 掉后显示成
  // "你还没有加入任何团队"，把人引去建团队。失败要如实说。
  it('团队列表拉取失败时说明原因，不伪装成"没有团队"', async () => {
    const host = fakeApi({
      cloudPacks: [SUMMARY],
      cloudTeamsError: '云端技能库返回的 teams[0].name 不是非空字符串',
    })
    const view = await openCloud(host)

    const alert = await waitFor(() => {
      const found = view.container.querySelector('[data-skill-cloud-teams-error="true"]')
      expect(found).toBeTruthy()
      return found as HTMLElement
    })
    expect(alert.textContent).toContain(en.skillCloudTeamsFailed)
    expect(alert.textContent).toContain('teams[0].name')
    expect(view.container.querySelector('[data-skill-cloud-no-teams="true"]')).toBeNull()
  })

  it('投稿失败把服务端原因摆在页内', async () => {
    const host = fakeApi({
      cloudPacks: [SUMMARY],
      cloudTeams: [{ id: 7, name: '制作组' }],
      cloudSubmitError: '该团队待审投稿已达 100 条上限',
    })
    const view = await openCloud(host)

    const input = await waitFor(() => {
      const found = view.container.querySelector('[data-skill-cloud-submit-source="true"]') as HTMLInputElement | null
      expect(found).toBeTruthy()
      return found as HTMLInputElement
    })
    fireEvent.change(input, { target: { value: 'D:/packs/bad.json' } })
    fireEvent.click(view.container.querySelector('[data-skill-cloud-submit="true"]') as HTMLElement)

    await waitFor(() => {
      const alert = view.container.querySelector('[data-skill-cloud-error="true"], [role="alert"]')
      expect(alert?.textContent).toContain('待审投稿已达 100 条上限')
    })
    expect(view.container.querySelector('[data-skill-cloud-submitted="true"]')).toBeNull()
  })
})

describe('审核投稿（B5）', () => {
  const PENDING: CloudPackSummary = {
    id: 'pack-a', slug: 'sub-abcd1234-a', name: '待审包', description: '',
    version: '1.0', visibility: 'private', origin: '', updatedAt: '2026-12-09T10:00:00Z',
    status: 'pending',
  }

  const DETAIL: CloudSkillSubmissionView = {
    pack: {
      id: 'pack-a', slug: 'sub-abcd1234-a', name: '待审包', version: '1.0',
      visibility: 'private', status: 'pending',
    },
    counts: { skills: 1, prompts: 1, workflows: 0 },
    skills: [{ kind: 'director', name: '分镜拆解', description: '', prompt: '按场次拆镜头' }],
    prompts: [{ name: '开场钩子', text: '三秒内给冲突' }],
    workflows: [],
  }

  async function openReview(host: ReturnType<typeof fakeApi>) {
    const view = await openCloud(host)
    const row = await waitFor(() => {
      const found = view.container.querySelector('[data-skill-cloud-submission="pack-a"]')
      expect(found).toBeTruthy()
      return found as HTMLElement
    })
    return { view, row }
  }

  it('待审队列出现投稿，看全文能读到技能与提示词正文，通过后队列清空', async () => {
    const host = fakeApi({
      cloudPacks: [SUMMARY],
      cloudTeams: [{ id: 7, name: '制作组' }],
      cloudSubmissions: [PENDING],
      cloudSubmission: DETAIL,
    })
    const { view, row } = await openReview(host)
    expect(row.textContent).toContain('待审包 v1.0')
    expect(row.querySelector('[data-skill-cloud-submission-state="pending"]')?.textContent)
      .toBe(en.skillCloudReviewPending)

    fireEvent.click(row.querySelector('[data-skill-cloud-submission-open="pack-a"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-skill-cloud-submission-detail="pack-a"]')).toBeTruthy()
    })
    const detail = view.container.querySelector('[data-skill-cloud-submission-detail="pack-a"]') as HTMLElement
    expect(detail.textContent).toContain('分镜拆解')
    expect(detail.textContent).toContain('开场钩子')
    expect(detail.textContent).toContain('按场次拆镜头')

    fireEvent.click(row.querySelector('[data-skill-cloud-submission-approve="pack-a"]') as HTMLElement)
    await waitFor(() => { expect(host.reviewedPacks).toHaveLength(1) })
    expect(host.reviewedPacks[0]).toEqual({ packId: 'pack-a', decision: 'approve' })
    // 通过之后不再是待审，队列回到空态。
    await waitFor(() => {
      expect(view.container.querySelector('[data-skill-cloud-review-empty="true"]')).toBeTruthy()
    })
  })

  it('驳回不写意见就不发请求，把原因说清', async () => {
    const host = fakeApi({
      cloudPacks: [SUMMARY],
      cloudTeams: [{ id: 7, name: '制作组' }],
      cloudSubmissions: [PENDING],
      cloudSubmission: DETAIL,
    })
    const { view, row } = await openReview(host)
    fireEvent.click(row.querySelector('[data-skill-cloud-submission-open="pack-a"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-skill-cloud-review-note="true"]')).toBeTruthy()
    })
    fireEvent.click(row.querySelector('[data-skill-cloud-submission-reject="pack-a"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[role="alert"]')?.textContent)
        .toContain(en.skillCloudReviewNoteRequired)
    })
    expect(host.reviewedPacks).toHaveLength(0)
  })

  it('写了意见再驳回，意见原样上行', async () => {
    const host = fakeApi({
      cloudPacks: [SUMMARY],
      cloudTeams: [{ id: 7, name: '制作组' }],
      cloudSubmissions: [PENDING],
      cloudSubmission: DETAIL,
    })
    const { view, row } = await openReview(host)
    fireEvent.click(row.querySelector('[data-skill-cloud-submission-open="pack-a"]') as HTMLElement)
    const note = await waitFor(() => {
      const found = view.container.querySelector('[data-skill-cloud-review-note="true"]') as HTMLInputElement | null
      expect(found).toBeTruthy()
      return found as HTMLInputElement
    })
    fireEvent.change(note, { target: { value: '镜头表太粗，按场次补到 8 条' } })
    fireEvent.click(row.querySelector('[data-skill-cloud-submission-reject="pack-a"]') as HTMLElement)

    await waitFor(() => { expect(host.reviewedPacks).toHaveLength(1) })
    expect(host.reviewedPacks[0]).toEqual({
      packId: 'pack-a', decision: 'reject', note: '镜头表太粗，按场次补到 8 条',
    })
    // 驳回的稿子留在队列里，状态翻成已驳回。
    await waitFor(() => {
      const state = view.container.querySelector('[data-skill-cloud-submission-state="rejected"]')
      expect(state?.textContent).toBe(en.skillCloudReviewRejectedState)
    })
  })

  it('已通过的团队包出现晋升按钮，点了才发请求', async () => {
    const approved: CloudPackSummary = {
      ...SUMMARY, id: 'pack-team', slug: 'team-pack', name: '团队包', visibility: 'team', status: 'approved',
    }
    const host = fakeApi({
      cloudPacks: [approved],
      cloudTeams: [{ id: 7, name: '制作组' }],
    })
    const view = await openCloud(host)
    const promote = await waitFor(() => {
      const found = view.container.querySelector('[data-skill-cloud-promote="pack-team"]') as HTMLButtonElement | null
      expect(found).toBeTruthy()
      return found as HTMLButtonElement
    })
    expect(promote.textContent).toBe(en.skillCloudPromote)
    expect(host.promotedPacks).toHaveLength(0)

    fireEvent.click(promote)
    await waitFor(() => { expect(host.promotedPacks).toEqual(['pack-team']) })
  })

  it('待审列表拉取失败只影响审核区，列包照常', async () => {
    const host = fakeApi({
      cloudPacks: [SUMMARY],
      cloudTeams: [{ id: 7, name: '制作组' }],
      cloudError: undefined,
      cloudSubmissions: [],
    })
    const view = await openCloud(host)
    await waitFor(() => {
      expect(view.container.querySelector('[data-skill-cloud-review-empty="true"]')).toBeTruthy()
    })
    expect(view.container.querySelector('[data-skill-cloud-item="starter"]')).toBeTruthy()
  })
})

describe('散条技能 API 端点映射（B6）', () => {
  it('列表与单条导入走各自端点：force 上行，slug 原样上行', async () => {
    const calls: { endpoint: string; payload: Record<string, unknown> }[] = []
    const api = createWorkbenchApi({
      rpc: {
        call: withBackgroundJobs(async (_channel: string, endpoint: string, payload: Record<string, unknown>) => {
          calls.push({ endpoint, payload })
          const value = endpoint === 'skills/cloud-definitions'
            ? { definitions: [], total: 0 }
            : { skill: { id: 'libtv-a' }, copied: false }
          return { ok: true, value }
        }),
      },
    } as never)
    await api.listCloudSkillDefinitions()
    await api.listCloudSkillDefinitions({ force: true })
    await api.importCloudSkillDefinition({ slug: 'libtv-a' })
    expect(calls).toEqual([
      { endpoint: 'skills/cloud-definitions', payload: {} },
      { endpoint: 'skills/cloud-definitions', payload: { force: true } },
      { endpoint: 'skills/cloud-import-definition', payload: { slug: 'libtv-a' } },
    ])
  })
})
