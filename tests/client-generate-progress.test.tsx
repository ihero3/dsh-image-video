// @vitest-environment jsdom
/**
 * `F3` 生成进度（Track B / B-2）：调 `tasks/running` 拿 `startedAt` → 已用时 + 进度条。
 *
 * 服务商不给百分比，所以口径是"后台生成中，获取结果中 · 12s" + 不定进度条；
 * 图片（同步）与视频（非阻塞轮询）两条路都显示。测试里推进时间（真实时钟 + 假
 * api 的 startedAt），断言文案跟着变；超时错误带任务号并显示「获取结果失败」。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, openCreateTab, render } from './client-fake-api.ts'

afterEach(cleanup)

/** 带一个项目的快速创作面板。 */
function renderQuick() {
  const host = fakeApi({})
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '进度项目',
    createdAt: '2026-10-21T00:00:00.000Z', updatedAt: '2026-10-21T00:00:00.000Z',
  })
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  return { host, view }
}

/** 输入提示词。 */
async function typePrompt(): Promise<void> {
  fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '海面日落' } })
}


/**
 * 只在**可见提示条**里查文案。
 *
 * Round 6 加了常驻 live region（`data-live-region`）用于读屏播报，它渲染的文本与可见
 * 提示条相同——`getByText` 会同时命中两处而抛 "Found multiple elements"。
 * 这里用 CSS 限定到可见提示条，测的仍是用户能看到的那条。
 */
const noticeText = (): string => {
  const node = document.querySelector('.iv-notice')
  return node?.textContent ?? ''
}

describe('F3 generation progress (B-2)', () => {
  /** 视频非阻塞生成的替身：与真宿主一致——先落一条 running 任务账本，再返回 taskId。 */
  function pendingVideoSpy(host: ReturnType<typeof fakeApi>, taskId: string) {
    return vi.fn(async () => {
      host.tasks.push({
        schemaVersion: 4, id: taskId, kind: 'video', status: 'running',
        prompt: '海面日落', projectId: 'prj-1',
        createdAt: '2026-10-21T00:00:00.000Z', updatedAt: '2026-10-21T00:00:00.000Z',
      } as never)
      return { mediaMode: 'video' as const, pending: true, taskId }
    })
  }

  it('shows elapsed seconds for a running video generation (tasks/running)', async () => {
    // 宿主注册表里这条生成 5 秒前开始（wait:false 一返回就一定在册）
    const { host, view } = renderQuick()
    await openCreateTab(view, 'video')
    host.runningGenerations.push({
      id: 'tsk-run-1', kind: 'video', startedAt: new Date(Date.now() - 5000).toISOString(),
    })
    const spy = pendingVideoSpy(host, 'tsk-run-1')
    ;(host.api as unknown as { generateMedia: typeof spy }).generateMedia = spy

    await typePrompt()
    fireEvent.click(screen.getByRole('button', { name: en.generateVideo }))

    // 进度条 + "后台生成中，获取结果中 · 5s"（取 tasks/running 的 startedAt，不是本地点击时间）
    const progress = await screen.findByRole('progressbar', { name: en.generateProgress })
    expect(progress).toBeTruthy()
    await waitFor(() => {
      expect(screen.getByText(en.generateElapsed.replace('{sec}', '5'))).toBeTruthy()
    })

    // 时间前进：假 api 的 startedAt 大幅前挪（60s）→ 只有消费宿主数据才可能显示这么大
    host.runningGenerations[0] = {
      id: 'tsk-run-1', kind: 'video', startedAt: new Date(Date.now() - 60_000).toISOString(),
    }
    await waitFor(() => {
      const text = document.querySelector('[data-generate-progress] .iv-chip--run')?.textContent ?? ''
      const seconds = new RegExp(en.generateElapsed.replace('{sec}', '(\\d+)')).exec(text)?.[1]
      expect(Number(seconds)).toBeGreaterThanOrEqual(58)
    }, { timeout: 12_000 })
  })

  it('falls back to the local click clock when the host answers an image at once', async () => {
    const { host } = renderQuick()
    let release = (): void => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    const spy = vi.fn(async () => {
      await gate
      return { mediaMode: 'image' as const, path: '/tmp/outputs/gen.png', bytes: 1 }
    })
    ;(host.api as unknown as { generateMedia: typeof spy }).generateMedia = spy

    await typePrompt()
    fireEvent.click(screen.getByRole('button', { name: en.generateImage }))

    // 宿主直接返回产物（没有 pending/taskId）：用本地点击时间起步，秒表每秒推一次
    await waitFor(() => {
      expect(screen.getByText(en.generateElapsed.replace('{sec}', '0'))).toBeTruthy()
    })
    await waitFor(() => {
      expect(screen.getByText(en.generateElapsed.replace('{sec}', '1'))).toBeTruthy()
    }, { timeout: 3000 })

    release()
    // 生成结束：进度条与秒表一起撤下
    await waitFor(() => { expect(screen.queryByRole('progressbar', { name: en.generateProgress })).toBeNull() })
    expect(noticeText()).toContain(en.generateDone)
  })

  it('shows 获取结果失败 with the provider task id when the host stops waiting', async () => {
    const { host, view } = renderQuick()
    await openCreateTab(view, 'video')
    host.runningGenerations.push({
      id: 'tsk-run-failed', kind: 'video', startedAt: new Date().toISOString(),
    })
    const spy = pendingVideoSpy(host, 'tsk-run-failed')
    ;(host.api as unknown as { generateMedia: typeof spy }).generateMedia = spy
    await typePrompt()
    fireEvent.click(screen.getByRole('button', { name: en.generateVideo }))
    await screen.findByRole('progressbar', { name: en.generateProgress })

    host.tasks[0] = {
      ...host.tasks[0]!,
      status: 'failed',
      error: '获取生成结果超时（30 分钟）：任务号 vid_a08ec7f70f0fed4030030f4b94008cec 仍在服务商后台，'
        + '本次只停止等待，不重新提交；请稍后到服务商后台按该任务号查看',
    }
    await waitFor(() => {
      expect(noticeText()).toContain(en.generateRetrievalFailed)
    }, { timeout: 8000 })
    expect(noticeText()).toContain('vid_a08ec7f70f0fed4030030f4b94008cec')
    expect(view.container.querySelector('[data-generate-progress]')).toBeNull()
  })

  it('asks the host for the running snapshot while generating', async () => {
    const { host, view } = renderQuick()
    await openCreateTab(view, 'video')
    host.runningGenerations.push({
      id: 'tsk-run-2', kind: 'video', startedAt: new Date().toISOString(),
    })
    const spy = pendingVideoSpy(host, 'tsk-run-2')
    ;(host.api as unknown as { generateMedia: typeof spy }).generateMedia = spy

    await typePrompt()
    fireEvent.click(screen.getByRole('button', { name: en.generateVideo }))
    await waitFor(() => { expect(host.calls).toContain('tasks/running') })
  })
})
