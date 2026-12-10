// @vitest-environment jsdom
/**
 * 技能包（`P2-2`）的界面流程：打包 → 预检 → 确认导入。
 *
 * 这三步的顺序不能省：预检是只读的（用户要能先看清"会导入几条、哪些会变成副本、
 * 哪些被拒"），点"导入"才写。替身里真的走一遍域层（`buildSkillPack` /
 * `inspectSkillPack` / `planSkillPackImport`），所以这里断言的是真实行为，
 * 不是跟着 UI 编的数字。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import type { SkillRecord } from '../src/workbench/skills.ts'

afterEach(cleanup)

const STAMP = '2026-11-09T00:00:00.000Z'

function skill(id: string, extra: Partial<SkillRecord> = {}): SkillRecord {
  return {
    schemaVersion: 1, id, kind: 'director', name: id, description: '', prompt: `${id} 的提示词`,
    builtin: false, enabled: true, createdAt: STAMP, updatedAt: STAMP, ...extra,
  }
}

async function renderWorkbench(host: ReturnType<typeof fakeApi>) {
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  await waitFor(() => { expect(view.container.querySelector('[data-skill-pack="true"]')).toBeTruthy() })
  // 技能包默认折叠：先展开（details 的 open 属性由点击 summary 触发）
  const pack = view.container.querySelector('[data-skill-pack="true"]') as HTMLDetailsElement
  pack.open = true
  return view
}

describe('技能包（P2-2）', () => {
  it('exports a pack and shows where it landed', async () => {
    const host = fakeApi({
      skills: [skill('fox', { name: '狐狸导演' }), skill('builtin-x', { name: '内置', builtin: true })],
    })
    const view = await renderWorkbench(host)

    fireEvent.change(view.container.querySelector('[data-skill-pack-name="true"]') as HTMLInputElement, { target: { value: '狐狸包' } })
    fireEvent.change(view.container.querySelector('[data-skill-pack-version="true"]') as HTMLInputElement, { target: { value: '2.1.0' } })
    fireEvent.click(view.container.querySelector('[data-skill-pack-export="true"]') as HTMLElement)

    await waitFor(() => { expect(view.container.querySelector('[data-skill-pack-export-result="true"]')).toBeTruthy() })
    const result = view.container.querySelector('[data-skill-pack-export-result="true"]')!
    expect(result.textContent).toContain('狐狸包-v2.1.0.json')
    // 内置技能默认不打进包（插件自带），所以只有 1 条
    expect(result.textContent).toContain(
      en.skillPackSummary.replace('{skills}', '1').replace('{prompts}', '0').replace('{workflows}', '0'),
    )
  })

  it('previews a pack read-only and only writes after confirm', async () => {
    const host = fakeApi({ skills: [skill('fox', { name: '狐狸导演' })] })
    const view = await renderWorkbench(host)

    // 先导出（替身把包存在内存里），再用同一个路径预检
    fireEvent.click(view.container.querySelector('[data-skill-pack-export="true"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-skill-pack-export-result="true"]')).toBeTruthy() })
    const path = view.container.querySelector('[data-skill-pack-export-result="true"] span')?.getAttribute('title') ?? ''
    expect(path).not.toBe('')

    fireEvent.change(view.container.querySelector('[data-skill-pack-source="true"]') as HTMLInputElement, { target: { value: path } })
    fireEvent.click(view.container.querySelector('[data-skill-pack-inspect="true"]') as HTMLElement)

    await waitFor(() => { expect(view.container.querySelector('[data-skill-pack-preview="true"]')).toBeTruthy() })
    const preview = view.container.querySelector('[data-skill-pack-preview="true"]')!
    // 同 id 已经在库里：预检要提前说"会生成副本"，而不是等导入完才提
    expect(preview.querySelector('[data-skill-pack-conflicts="true"]')?.textContent)
      .toContain(en.skillPackConflicts.replace('{count}', '1'))
    // 预检是只读的：库里还是那一条
    expect(host.skills).toHaveLength(1)

    fireEvent.click(view.container.querySelector('[data-skill-pack-import="true"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-skill-pack-imported="true"]')).toBeTruthy() })
    // 导入后多了一条副本，原来那条没被覆盖
    expect(host.skills).toHaveLength(2)
    expect(host.skills.map(item => item.id)).toEqual(['fox', 'fox-copy'])
    expect(host.skills[0]?.prompt).toBe('fox 的提示词')
    expect(view.container.querySelector('[data-skill-pack-imported="true"]')?.textContent)
      .toContain(en.skillPackCopied.replace('{count}', '1'))
  })

  it('keeps import disabled until the pack has been previewed', async () => {
    const host = fakeApi({ skills: [skill('fox')] })
    const view = await renderWorkbench(host)
    const button = () => view.container.querySelector('[data-skill-pack-import="true"]') as HTMLButtonElement
    expect(button().disabled).toBe(true)

    fireEvent.click(view.container.querySelector('[data-skill-pack-export="true"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-skill-pack-export-result="true"]')).toBeTruthy() })
    const path = view.container.querySelector('[data-skill-pack-export-result="true"] span')?.getAttribute('title') ?? ''
    fireEvent.change(view.container.querySelector('[data-skill-pack-source="true"]') as HTMLInputElement, { target: { value: path } })
    // 只填路径不预检：不能直接导入（用户还没看到会变成什么）
    expect(button().disabled).toBe(true)
    fireEvent.click(view.container.querySelector('[data-skill-pack-inspect="true"]') as HTMLElement)
    await waitFor(() => { expect(button().disabled).toBe(false) })
  })

  it('surfaces a refused pack instead of silently doing nothing', async () => {
    const host = fakeApi({ skills: [] })
    const view = await renderWorkbench(host)
    fireEvent.change(view.container.querySelector('[data-skill-pack-source="true"]') as HTMLInputElement, { target: { value: '/tmp/not-a-pack.json' } })
    fireEvent.click(view.container.querySelector('[data-skill-pack-inspect="true"]') as HTMLElement)
    // 替身里没有这个包 → 宿主报错 → 顶栏提示（不产生预览块、也不会写库）
    await waitFor(() => { expect(document.body.textContent).toContain(en.skillPackFailed) })
    expect(view.container.querySelector('[data-skill-pack-preview="true"]')).toBeNull()
    expect(host.skills).toHaveLength(0)
  })
})

describe('技能包署名', () => {
  it('填了署名就随包导出，预检时能看到这个包是谁整理的', async () => {
    const host = fakeApi({ skills: [skill('fox', { name: '狐狸导演' })] })
    const view = await renderWorkbench(host)

    fireEvent.change(view.container.querySelector('[data-skill-pack-name="true"]') as HTMLInputElement, { target: { value: '狐狸包' } })
    fireEvent.change(view.container.querySelector('[data-skill-pack-author="true"]') as HTMLInputElement, { target: { value: '张三' } })
    fireEvent.click(view.container.querySelector('[data-skill-pack-export="true"]') as HTMLElement)

    await waitFor(() => { expect(view.container.querySelector('[data-skill-pack-export-result="true"]')).toBeTruthy() })
    const result = view.container.querySelector('[data-skill-pack-export-result="true"]')!
    expect(result.querySelector('[data-skill-pack-export-author="true"]')?.textContent)
      .toBe(en.skillPackAuthorLine.replace('{author}', '张三'))

    const path = result.querySelector('span')?.getAttribute('title') ?? ''
    fireEvent.change(view.container.querySelector('[data-skill-pack-source="true"]') as HTMLInputElement, { target: { value: path } })
    fireEvent.click(view.container.querySelector('[data-skill-pack-inspect="true"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-skill-pack-preview="true"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-skill-pack-preview="true"]')?.textContent)
      .toContain(en.skillPackAuthorLine.replace('{author}', '张三'))
  })

  it('不填署名时结果行不显示作者', async () => {
    const host = fakeApi({ skills: [skill('fox', { name: '狐狸导演' })] })
    const view = await renderWorkbench(host)

    fireEvent.click(view.container.querySelector('[data-skill-pack-export="true"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-skill-pack-export-result="true"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-skill-pack-export-author="true"]')).toBeNull()
  })
})
