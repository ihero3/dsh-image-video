// @vitest-environment jsdom
/**
 * `#6` 本次结果来源展示：结果卡徽章只显示宿主**实际回执**的服务商/模型。
 *
 * 断言：
 * 1. 图片回执带 provider/model → 徽章显示两者；
 * 2. 视频任务账本带 provider/model → 徽章同样显示；
 * 3. 宿主没回报（缺省）→ 显示「未知」，**绝不**拿激活服务商/选中模型顶替。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, openCreateTab, render } from './client-fake-api.ts'

afterEach(cleanup)

function seedProject(host: ReturnType<typeof fakeApi>) {
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '结果项目',
    createdAt: '2026-10-21T00:00:00.000Z', updatedAt: '2026-10-21T00:00:00.000Z',
  })
}

async function generateImage(host: ReturnType<typeof fakeApi>, view: { container: HTMLElement }, result: Record<string, unknown>) {
  const spy = vi.fn(async () => ({ mediaMode: 'image' as const, path: '/tmp/outputs/last.png', ...result }))
  ;(host.api as unknown as { generateMedia: typeof spy }).generateMedia = spy
  const box = await screen.findByPlaceholderText(en.generatePromptPlaceholder)
  fireEvent.change(box, { target: { value: '窗台上的橘猫' } })
  fireEvent.click(screen.getByRole('button', { name: en.generateImage }))
  await waitFor(() => { expect(view.container.querySelector('[data-generate-result]')).toBeTruthy() })
}

function sourceChip(view: { container: HTMLElement }): { attr: string | null, text: string } {
  const chip = view.container.querySelector('[data-result-source]') as HTMLElement | null
  return { attr: chip?.getAttribute('data-result-source') ?? null, text: chip?.textContent ?? '' }
}

describe('本次结果来源展示（#6）', () => {
  it('图片回执带 provider/model 时显示实际提交来源', async () => {
    const host = fakeApi({})
    seedProject(host)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await generateImage(host, view, { provider: 'threevideo', model: 'minimax-image-01' })
    const chip = sourceChip(view)
    expect(chip.attr).toBe('threevideo · minimax-image-01')
    expect(chip.text).toContain('threevideo')
    expect(chip.text).toContain('minimax-image-01')
    expect(chip.text).toContain('Source:')
  })

  it('视频任务账本带 provider/model 时显示同样口径的来源', async () => {
    const host = fakeApi({})
    seedProject(host)
    host.tasks.push({
      schemaVersion: 4, id: 'tsk-v1', kind: 'video', status: 'succeeded',
      provider: 'threevideo', model: 'minimax-video-01', prompt: '海面日落', projectId: 'prj-1',
      outputPath: '/tmp/outputs/last.mp4',
      startedAt: '2026-10-30T00:00:00.000Z',
    } as never)
    const spy = vi.fn(async () => ({ mediaMode: 'video' as const, pending: true, taskId: 'tsk-v1' }))
    ;(host.api as unknown as { generateMedia: typeof spy }).generateMedia = spy
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await openCreateTab(view, 'video')
    const box = await screen.findByPlaceholderText(en.generatePromptPlaceholder)
    fireEvent.change(box, { target: { value: '海面日落' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateVideo }))
    await waitFor(() => {
      expect(view.container.querySelector('[data-generate-result]')?.getAttribute('data-generate-result')).toBe('/tmp/outputs/last.mp4')
    })
    const chip = sourceChip(view)
    expect(chip.attr).toBe('threevideo · minimax-video-01')
    expect(chip.text).toContain('Source:')
  })

  it('宿主没回报时显示未知，不拿激活服务商或选中模型顶替', async () => {
    const host = fakeApi({})
    seedProject(host)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await generateImage(host, view, {}) // 回执既无 provider 也无 model
    const chip = sourceChip(view)
    expect(chip.attr).toBe('unknown')
    expect(chip.text).toContain(en.generateResultSourceUnknown)
    expect(chip.text).not.toContain('threevideo')
    expect(chip.text).not.toContain('minimax')
  })

  it('只有 provider 没有 model 时如实显示已有的那部分', async () => {
    const host = fakeApi({})
    seedProject(host)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await generateImage(host, view, { provider: 'threevideo' })
    const chip = sourceChip(view)
    expect(chip.attr).toBe('threevideo')
    expect(chip.text).toContain('threevideo')
    expect(chip.text).not.toContain('undefined')
  })
})
