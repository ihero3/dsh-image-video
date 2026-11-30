// @vitest-environment jsdom
/**
 * `L1` 版本提示：顶栏「新版」胶囊、帮助浮层里的检查与「去更新」。
 *
 * 这三件事都不打真网络：`update/check` 由测试替身回答，检查结果只影响界面。
 * 方案背景见 `docs/UPDATE-NOTICE-PLAN.md`。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import type { PluginUpdateStatus } from '../src/workbench-contract.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'

const NEWER: PluginUpdateStatus = {
  package: 'dsh-image-video',
  installed: '0.3.1',
  latest: '0.3.2',
  newer: true,
  checkedAt: '2026-11-28T00:00:00.000Z',
  registry: 'https://registry.npmjs.org',
  notesUrl: 'https://www.npmjs.com/package/dsh-image-video?activeTab=versions',
}

beforeEach(() => { localStorage.clear() })
afterEach(cleanup)

describe('L1 update notice', () => {
  it('surfaces a new version on the header and hands the update to the Plugins page', async () => {
    const openPluginPage = vi.fn()
    const view = render(
      <Workbench {...clientProps({ api: fakeApi({ update: NEWER }).api, autoCheckUpdate: true, openPluginPage })} />,
    )
    await screen.findByRole('button', { name: en.modeQuick })

    const chip = await waitFor(() => {
      const found = view.container.querySelector('[data-workbench-update-chip]') as HTMLElement | null
      expect(found).not.toBeNull()
      return found!
    })
    expect(chip.textContent).toContain('v0.3.2')

    // 点胶囊打开帮助：版本行旁边有「去更新」，说明更新会打开插件页。
    fireEvent.click(chip)
    const help = view.container.querySelector('[data-workbench-help]') as HTMLElement
    expect(help).toBeTruthy()
    expect(help.textContent).toContain(en.helpUpdateAvailable)
    expect(help.textContent).toContain('v0.3.2')

    fireEvent.click(screen.getByRole('button', { name: en.helpUpdateNow }))
    expect(openPluginPage).toHaveBeenCalledTimes(1)
    // 交给插件页后收起弹层：真正的进度与失败回滚都在那边
    await waitFor(() => { expect(view.container.querySelector('[data-workbench-help]')).toBeNull() })
  })

  it('keeps a manual path inside the overlay when the host has no Plugins navigation', async () => {
    const view = render(<Workbench {...clientProps({ api: fakeApi({ update: NEWER }).api })} />)
    await screen.findByRole('button', { name: en.modeQuick })

    fireEvent.click(view.container.querySelector('[data-workbench-help-toggle]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-workbench-help-update="available"]')).not.toBeNull() })
    fireEvent.click(screen.getByRole('button', { name: en.helpUpdateNow }))

    // 没有导航服务：弹层不关，直接给路径（提示条会被后台刷新清掉，不能只靠它）
    expect(view.container.querySelector('[data-workbench-help]')).not.toBeNull()
    expect(view.container.querySelector('[data-workbench-help-update-manual]')?.textContent).toBe(en.helpUpdateManual)
  })

  it('checks again from the help overlay and reports being up to date', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByRole('button', { name: en.modeQuick })

    fireEvent.click(view.container.querySelector('[data-workbench-help-toggle]') as HTMLElement)
    // 打开帮助会自动补查一次（还没查过）
    const status = await waitFor(() => {
      const found = view.container.querySelector('[data-workbench-help-update="latest"]')
      expect(found).not.toBeNull()
      return found!
    })
    expect(status.textContent).toContain(en.helpUpdateLatest)

    // 手动「检查更新」走 force（跳过宿主 30 分钟缓存）
    fireEvent.click(view.container.querySelector('[data-workbench-help-check-update]') as HTMLElement)
    await waitFor(() => { expect(host.calls).toContain('update/check:force') })
  })

  it('keeps the overlay quiet when the host cannot reach the registry', async () => {
    const host = fakeApi({ update: new Error('offline') })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByRole('button', { name: en.modeQuick })

    fireEvent.click(view.container.querySelector('[data-workbench-help-toggle]') as HTMLElement)
    const failed = await waitFor(() => {
      const found = view.container.querySelector('[data-workbench-help-update="failed"]')
      expect(found).not.toBeNull()
      return found!
    })
    expect(failed.textContent).toContain(en.helpUpdateFailed)
    // 查不到就什么都不提示，不编一个"有新版本"
    expect(view.container.querySelector('[data-workbench-update-chip]')).toBeNull()
  })
})
