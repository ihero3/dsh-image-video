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
  })

  it('没有团队时按钮不可用并说明原因', async () => {
    const host = fakeApi({ cloudPacks: [SUMMARY], cloudTeams: [] })
    const view = await openCloud(host)

    await waitFor(() => { expect(view.container.querySelector('[data-skill-cloud-no-teams="true"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-skill-cloud-no-teams="true"]')?.textContent).toBe(en.skillCloudSubmitNoTeams)
    const button = view.container.querySelector('[data-skill-cloud-submit="true"]') as HTMLButtonElement
    expect(button.disabled).toBe(true)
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
