// @vitest-environment jsdom
/**
 * 剧本生成页的四个分区标签页：剧本分镜 / 素材提取 / 音色 / 轨迹。
 *
 * 素材提取把角色 / 场景 / 服装 / 道具合到一个 tab，用四个并排按钮切换；
 * 音色与轨迹各占一个 tab，页面内容分别为音色卡与轨迹卡。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

const stamp = '2026-11-20T00:00:00.000Z'

/** 挂载到剧本生成页：一集有剧本的集 + 一条已有角色资源。 */
async function renderScript(options: { script?: string } = {}) {
  const host = fakeApi({
    episodes: [{
      schemaVersion: 1, id: 'ep-1', projectId: 'prj-1', no: 0, title: '第0集',
      script: { text: options.script ?? '雨夜街头，林夏撑伞走来。老周在屋檐下等她。', updatedAt: stamp },
      segments: [], storyboards: [], resourceRefs: [], assetRefs: [], createdAt: stamp, updatedAt: stamp,
    }],
  })
  host.projects.push({ schemaVersion: 1, id: 'prj-1', name: '剧', createdAt: stamp, updatedAt: stamp } as never)
  host.resources.push({
    schemaVersion: 1, id: 'res-existing', projectId: 'prj-1', kind: 'role', name: '老周',
    note: '伞铺老板', scope: 'project', createdAt: stamp, updatedAt: stamp,
  })
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
  await waitFor(() => { expect(view.container.querySelector('[data-script-tabs]')).toBeTruthy() })
  return { host, view }
}

/** 在剧本分镜页设置文本模型（提取分区复用它作为回退模型）。 */
async function pickTextModel(view: ReturnType<typeof render>): Promise<void> {
  fireEvent.click(view.container.querySelector('[data-script-tab="split"]') as HTMLElement)
  await waitFor(() => { expect(view.container.querySelector('[data-script-text-model]')).toBeTruthy() })
  fireEvent.change(view.container.querySelector('[data-script-text-model]') as HTMLSelectElement, { target: { value: 'fake::fake-text' } })
}

describe('剧本生成页 · 四个分区', () => {
  it('orders the tabs and opens on the split page', async () => {
    const { view } = await renderScript()
    const tabs = [...view.container.querySelectorAll('[data-script-tab]')]
    expect(tabs.map(tab => tab.getAttribute('data-script-tab'))).toEqual(['split', 'extract', 'voice', 'motion'])
    expect(tabs.map(tab => tab.textContent)).toEqual([
      en.scriptTabSplit, en.scriptTabExtract, en.scriptTabVoice, en.scriptTabMotion,
    ])
    expect(view.container.querySelector('[data-script-tab="split"]')?.getAttribute('aria-selected')).toBe('true')
    // 宽度不再由 inline flex:1 均分（均分会把「剧本分镜」压成两行），标签宽度交给内容
    expect(tabs.map(tab => (tab as HTMLElement).style.flex)).toEqual(['', '', '', ''])
    expect(view.container.querySelector('[data-module="pipeline"]')).toBeTruthy()
    expect(view.container.querySelector('[data-script-extract]')).toBeNull()

    fireEvent.click(view.container.querySelector('[data-script-tab="extract"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-script-extract="role"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-module="pipeline"]')).toBeNull()
  })

  it('tabs expose a full roving keyboard model (2026-11-26)', async () => {
    const { view } = await renderScript()
    const tab = (key: string): HTMLButtonElement =>
      view.container.querySelector(`[data-script-tab="${key}"]`) as HTMLButtonElement
    expect(tab('split').tabIndex).toBe(0)
    expect(tab('extract').tabIndex).toBe(-1)
    expect(tab('split').getAttribute('aria-controls')).toBe('script-panel')
    expect(view.container.querySelector('#script-panel')?.getAttribute('role')).toBe('tabpanel')

    fireEvent.keyDown(tab('split'), { key: 'ArrowRight' })
    await waitFor(() => { expect(tab('extract').getAttribute('aria-selected')).toBe('true') })
    await waitFor(() => { expect(document.activeElement).toBe(tab('extract')) })
    fireEvent.keyDown(tab('extract'), { key: 'End' })
    await waitFor(() => { expect(tab('motion').getAttribute('aria-selected')).toBe('true') })
    fireEvent.keyDown(tab('motion'), { key: 'Home' })
    await waitFor(() => { expect(tab('split').getAttribute('aria-selected')).toBe('true') })
  })

  it('素材提取：四种类型并排按钮切换，默认角色', async () => {
    const { view } = await renderScript()
    fireEvent.click(view.container.querySelector('[data-script-tab="extract"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-extract-kind-picker]')).toBeTruthy() })
    const kinds = [...view.container.querySelectorAll('[data-extract-kind]')]
    expect(kinds.map(button => button.getAttribute('data-extract-kind'))).toEqual(['role', 'scene', 'costume', 'prop'])
    expect(kinds.map(button => button.textContent)).toEqual([
      en.scriptTabRoles, en.scriptTabScenes, en.scriptTabCostumes, en.scriptTabProps,
    ])
    expect(kinds[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(view.container.querySelector('[data-script-extract="role"]')).toBeTruthy()

    fireEvent.click(view.container.querySelector('[data-extract-kind="costume"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-script-extract="costume"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-script-extract="role"]')).toBeNull()
    fireEvent.click(view.container.querySelector('[data-extract-kind="scene"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-script-extract="scene"]')).toBeTruthy() })
  })

  it('已有角色资源直接变成角色卡：角色类不再显示候选框，也不用手动提取', async () => {
    const { view } = await renderScript()
    fireEvent.click(view.container.querySelector('[data-script-tab="extract"]') as HTMLElement)
    // 夹具里的角色资源（老周）应自动变成角色卡；角色类候选框不再渲染
    await waitFor(() => {
      const cards = [...view.container.querySelectorAll('[data-role-card]')]
      expect(cards.some(card => card.textContent?.includes('老周'))).toBe(true)
    })
    expect(view.container.querySelector('[data-role-cards-empty]')).toBeNull()
    expect(view.container.querySelector('[data-extract-items]')).toBeNull()
  })

  it('从剧本提取角色后直接变成角色卡（角色类不再走候选确认）', async () => {
    const { host, view } = await renderScript()
    const run = (): HTMLButtonElement => view.container.querySelector('[data-extract-run]') as HTMLButtonElement

    fireEvent.click(view.container.querySelector('[data-script-tab="extract"]') as HTMLElement)
    // 已移除「默认规则」：全局模型自动落到首个真实模型，提取分区直接可用。
    await waitFor(() => { expect(run().disabled).toBe(false) })
    expect(view.container.querySelector('[data-extract-needs-model]')).toBeNull()

    await pickTextModel(view)

    fireEvent.click(view.container.querySelector('[data-script-tab="extract"]') as HTMLElement)
    await waitFor(() => { expect(run().disabled).toBe(false) })
    fireEvent.click(run())
    // 提取结果直接落进角色卡，不再经过候选列表的「加入资源库」
    await waitFor(() => {
      const cards = [...view.container.querySelectorAll('[data-role-card]')]
      expect(cards.some(card => card.textContent?.includes('林夏'))).toBe(true)
    })
    expect(view.container.querySelector('[data-extract-items]')).toBeNull()
    expect(host.calls).toContain('entities/extract')
  })

  it('explains an empty script instead of calling the model', async () => {
    const { view } = await renderScript({ script: '' })
    fireEvent.click(view.container.querySelector('[data-script-tab="extract"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-extract-kind-picker]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-extract-kind="scene"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-script-extract="scene"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-extract-source]')?.textContent).toContain(en.extractNeedsScript)
    expect((view.container.querySelector('[data-extract-run]') as HTMLButtonElement).disabled).toBe(true)
  })
})
