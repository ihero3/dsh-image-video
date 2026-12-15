// @vitest-environment jsdom
/**
 * R7 全键盘走完一次创作：不摸鼠标走完
 *   写提示词 → 选参/模型 → Cmd/Ctrl+Enter → 结果「设为参考」→ 再生成，
 * 全程控件键盘可达、焦点不丢。jsdom 不实现 Tab 的默认焦点移动，故用 `.focus()`
 * 模拟「Tab 到达某控件」，再断言 activeElement 落在该原生控件上、快捷键/激活生效。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

function seed(host: ReturnType<typeof fakeApi>) {
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '键盘项目',
    createdAt: '2026-10-21T00:00:00.000Z', updatedAt: '2026-10-21T00:00:00.000Z',
  })
}

function q(view: { container: HTMLElement }, selector: string): HTMLElement {
  const el = view.container.querySelector(selector)
  if (el === null) throw new Error(`missing control: ${selector}`)
  return el as HTMLElement
}

async function promptBox(view: { container: HTMLElement }): Promise<HTMLTextAreaElement> {
  await waitFor(() => { expect(view.container.querySelector('[data-generate-prompt="true"]')).toBeTruthy() })
  return q(view, '[data-generate-prompt="true"]') as HTMLTextAreaElement
}

describe('R7 全键盘走完一次创作', () => {
  it('写提示词→选参/模型→Cmd+Enter→结果设为参考→再生成，全程键盘可达且焦点不丢', async () => {
    const host = fakeApi({})
    seed(host)
    let call = 0
    const generate = vi.fn(async () => ({
      mediaMode: 'image' as const,
      path: call++ === 0 ? '/tmp/outputs/kb-1.png' : '/tmp/outputs/kb-2.png',
      bytes: 1024, provider: 'threevideo', model: 'minimax-image-01',
    }))
    ;(host.api as unknown as { generateMedia: typeof generate }).generateMedia = generate
    const view = render(<Workbench {...clientProps({ api: host.api })} />)

    // ① 提示词框：原生 textarea，可聚焦、可键入
    const prompt = await promptBox(view)
    prompt.focus()
    expect(document.activeElement).toBe(prompt)
    fireEvent.change(prompt, { target: { value: '窗台上的橘猫' } })

    // ② 选参/模型：高级块 summary 原生可聚焦；尺寸与模型都是原生 select + aria-label
    const summary = q(view, '[data-image-advanced="true"] summary')
    expect(summary.tagName).toBe('SUMMARY')
    summary.focus()
    expect(document.activeElement).toBe(summary)
    summary.click() // 浏览器里 Enter/Space 展开，jsdom 用 click 等价
    const sizeSelect = q(view, '[data-generate-size="true"]') as HTMLSelectElement
    const modelSelect = q(view, '[data-generate-model="image"]') as HTMLSelectElement
    expect(sizeSelect.tagName).toBe('SELECT')
    expect(modelSelect.tagName).toBe('SELECT')
    expect(sizeSelect.getAttribute('aria-label')).toBeTruthy()
    expect(modelSelect.getAttribute('aria-label')).toBeTruthy()
    sizeSelect.focus()
    expect(document.activeElement).toBe(sizeSelect)
    const lastSize = sizeSelect.options[sizeSelect.options.length - 1]?.value
    if (lastSize !== undefined) fireEvent.change(sizeSelect, { target: { value: lastSize } })

    // ③ Cmd+Enter 生成：焦点在提示词框，组合键直接触发（不点按钮）
    prompt.focus()
    fireEvent.keyDown(prompt, { key: 'Enter', metaKey: true })
    await waitFor(() => { expect(generate).toHaveBeenCalledTimes(1) })
    await waitFor(() => { expect(q(view, '[data-generate-result]')).toBeTruthy() })

    // ④ 结果卡「设为参考」：原生 button，可聚焦、可 Enter 激活，激活后焦点仍在按钮
    const asRef = q(view, '[data-generate-result-as-ref="true"]') as HTMLButtonElement
    expect(asRef.tagName).toBe('BUTTON')
    expect(asRef.disabled).toBe(false)
    asRef.focus()
    expect(document.activeElement).toBe(asRef)
    asRef.click()
    await waitFor(() => { expect(q(view, '[data-generate-ref="/tmp/outputs/kb-1.png"]')).toBeTruthy() })
    expect(document.activeElement).toBe(asRef)

    // ⑤ 再生成：焦点提示词框、Ctrl+Enter（Win 路径），确实发出第二次请求
    prompt.focus()
    fireEvent.change(prompt, { target: { value: '再画一只' } })
    fireEvent.keyDown(prompt, { key: 'Enter', ctrlKey: true })
    await waitFor(() => { expect(generate).toHaveBeenCalledTimes(2) })
  })

  it('生成中提示词框禁用但焦点可恢复，结束后能重新聚焦再生成', async () => {
    const host = fakeApi({})
    seed(host)
    let resolveGenerate: (value: unknown) => void = () => {}
    const generate = vi.fn(() => new Promise(resolve => { resolveGenerate = resolve }))
    ;(host.api as unknown as { generateMedia: typeof generate }).generateMedia = generate
    const view = render(<Workbench {...clientProps({ api: host.api })} />)

    const prompt = await promptBox(view)
    prompt.focus()
    fireEvent.change(prompt, { target: { value: '第一镜' } })
    fireEvent.keyDown(prompt, { key: 'Enter', metaKey: true })
    await waitFor(() => { expect(generate).toHaveBeenCalledTimes(1) })
    await waitFor(() => { expect(prompt.disabled).toBe(true) })

    // 结束生成（回执带来源），提示词框恢复可用且可重新聚焦
    resolveGenerate({ mediaMode: 'image', path: '/tmp/outputs/kb-3.png', bytes: 1024 })
    await waitFor(() => { expect(prompt.disabled).toBe(false) })
    prompt.focus()
    expect(document.activeElement).toBe(prompt)
  })
})
