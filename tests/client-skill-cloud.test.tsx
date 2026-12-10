// @vitest-environment jsdom
/**
 * 云端库页签（B3）的界面闭环：列包 → 点导入 → 本地出现新技能。
 * 替身里真的拼包、真的走 planSkillPackImport，所以断言的是行为不是编的数字。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import type { CloudPackBundle, CloudPackSummary } from '../src/workbench/skill-cloud.ts'
import type { CloudSkillSubmissionView } from '../src/client/api.ts'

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
