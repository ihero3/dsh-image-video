// @vitest-environment jsdom
/**
 * 顶栏输出目录 chip 契约（2026-12-16）：
 * - 宿主 health 里带 outputsDir 时，chip 必须显示「已设置」而不是永远「未设置」；
 *   （起因：Workbench 组装 HealthState 时漏拷 outputsDir，chip 永远读空串。）
 * - chip 是按钮，点开给「当前路径 + 去哪设置」的说明浮层；输出目录是启动配置，
 *   运行时改不了，所以浮层里没有伪装成能即时生效的设置框。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { cleanup, clientProps, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

describe('output dir chip', () => {
  it('shows the health-reported folder instead of a permanent "not set"', async () => {
    const view = render(<Workbench {...clientProps({ api: fakeApi().api })} />)
    const chip = await waitFor(() => {
      const found = view.container.querySelector('[data-output-dir-chip="true"]') as HTMLButtonElement
      expect(found).toBeTruthy()
      expect(found.getAttribute('title')).toContain('/tmp/outputs')
      expect(found.textContent?.trim()).not.toBe('')
      return found
    })
    expect(chip.tagName).toBe('BUTTON')
    expect(chip.getAttribute('title')).toContain('/tmp/outputs')
  })

  it('opens an explanatory dialog on click and closes on Esc', async () => {
    const view = render(<Workbench {...clientProps({ api: fakeApi().api })} />)
    const chip = await waitFor(() => view.container.querySelector('[data-output-dir-chip="true"]') as HTMLButtonElement)
    expect(view.container.querySelector('[data-output-dir-dialog]')).toBeNull()
    fireEvent.click(chip)
    const dialog = view.container.querySelector('[data-output-dir-dialog="true"]') as HTMLElement
    expect(dialog).toBeTruthy()
    expect(dialog.textContent).toContain('/tmp/outputs')
    expect(dialog.textContent).toContain('outputsDir')
    expect(dialog.querySelector('[data-output-dir-dialog-close]')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' })
    await waitFor(() => {
      expect(view.container.querySelector('[data-output-dir-dialog]')).toBeNull()
    })
  })

  it('keeps the outputs folder chip and host options after saving defaults', async () => {
    // 起因：保存默认值后的 setHealth 只拷了 defaults/defaultsSources，漏了 outputsDir 与 options：
    // 输出目录 chip 翻红误报「未设置」，快速创作高级参数下拉也只剩「自动」。
    const view = render(<Workbench {...clientProps({ api: fakeApi().api })} />)
    await waitFor(() => {
      expect(view.container.querySelector('[data-output-dir-chip="true"]')).toBeTruthy()
      expect(view.container.querySelector('[data-generate-size]')).toBeTruthy()
    })
    fireEvent.click(view.container.querySelector('[data-workbench-defaults-edit]') as HTMLElement)
    const save = await waitFor(() => view.container.querySelector('[data-workbench-defaults-save]') as HTMLButtonElement)
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
    await waitFor(() => {
      expect(view.container.querySelector('[data-workbench-defaults-editor]')).toBeNull()
    })
    const chip = view.container.querySelector('[data-output-dir-chip="true"]') as HTMLButtonElement
    expect(chip.getAttribute('title')).toContain('/tmp/outputs')
    expect(chip.className).not.toContain('iv-chip--err')
    const size = view.container.querySelector('[data-generate-size]') as HTMLSelectElement
    expect(size.options.length).toBe(3)
  })
})
