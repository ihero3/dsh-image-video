// @vitest-environment jsdom
/**
 * `F9`：主按钮点不动时必须说清为什么。
 *
 * 过去只把按钮调成 42% 灰，用户看到的是"坏了"而不是"少了个前提"。
 * 这里钉三件事：有原因就出现那一行、原因消失就撤掉、生成中的按钮不被误解释。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, openCreateTab, render } from './client-fake-api.ts'

afterEach(cleanup)

/** 渲染带一个项目的快速创作面板。 */
function renderQuick() {
  const host = fakeApi({})
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '生成项目',
    createdAt: '2026-10-21T00:00:00.000Z', updatedAt: '2026-10-21T00:00:00.000Z',
  })
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  return { host, view }
}

/** 读当前显示着的禁用原因（没有就是 undefined）。 */
function blockReason(view: { container: HTMLElement }): string | null {
  return view.container.querySelector('[data-generate-block]')?.getAttribute('data-generate-block') ?? null
}

describe('generate button block reason (F9)', () => {
  it('提示词为空时按钮旁说明「先写提示词」', async () => {
    const { view } = renderQuick()
    await waitFor(() => { expect(blockReason(view)).toBe('no-prompt') })
    expect(view.container.querySelector('[data-generate-block]')?.textContent).toContain(en.generateBlockNoPrompt)
  })

  it('写了提示词后那行原因立即撤掉（不是渲染时的静态快照）', async () => {
    const { view } = renderQuick()
    await waitFor(() => { expect(blockReason(view)).toBe('no-prompt') })
    const box = await screen.findByPlaceholderText(en.generatePromptPlaceholder)
    fireEvent.change(box, { target: { value: '雨夜霓虹，特写' } })
    await waitFor(() => { expect(blockReason(view)).toBeNull() })
  })

  it('视频在跑时切到生图页不被串：按钮按生图页自己的提示词作答，且不显示视频进度', async () => {
    const { host, view } = renderQuick()
    const generateSpy = vi.fn(async () => ({ mediaMode: 'video' as const, pending: true, taskId: 'tsk-gen-1' }))
    ;(host.api as unknown as { generateMedia: typeof generateSpy }).generateMedia = generateSpy

    await openCreateTab(view, 'video')
    const box = await screen.findByPlaceholderText(en.generatePromptPlaceholder)
    fireEvent.change(box, { target: { value: '海面日落' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateVideo }))
    await waitFor(() => { expect(generateSpy).toHaveBeenCalledTimes(1) })

    // 生成中的按钮已经是「取消生成」，不该再挂一句"为什么不能点"
    await waitFor(() => { expect(blockReason(view)).toBeNull() })

    // 切到生图页：生图页提示词仍为空，只按自己的前提解释；两个页签互不阻塞
    await openCreateTab(view, 'image')
    await waitFor(() => { expect(blockReason(view)).toBe('no-prompt') })
    expect(view.container.querySelector('[data-generate-block]')?.textContent).toContain(en.generateBlockNoPrompt)
    expect(view.container.querySelector('[data-generate-progress]')).toBeNull()
    expect((screen.getByRole('button', { name: en.generateImage }) as HTMLButtonElement).disabled).toBe(true)
    // 生图页写自己的提示词后即可独立开跑
    const imageBox = await screen.findByPlaceholderText(en.generatePromptPlaceholder)
    fireEvent.change(imageBox, { target: { value: '雨夜霓虹' } })
    await waitFor(() => { expect(blockReason(view)).toBeNull() })
    expect((screen.getByRole('button', { name: en.generateImage }) as HTMLButtonElement).disabled).toBe(false)
  })
})
