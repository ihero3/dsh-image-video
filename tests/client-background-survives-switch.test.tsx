// @vitest-environment jsdom
/**
 * 切页 / 卸载不能弄丢在飞任务状态。
 *
 * 主面板是 keyed slot：切到别的面板时 Workbench 会整体卸载。下面两条用「卸载 →
 * 宿主任务继续 → 用同一个 api 重新挂载」复现真实切页：
 * - 快速创作的 generateJobs 在模块级 store 里活下来；宿主任务完成后重新挂载能
 *   读到产物。
 * - 本集工作区的生成队列在模块级 holder 里活下来；卸载后异步收尾继续推进，
 *   重新挂载仍看到本批计数与服务商。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, openCreateTab, render } from './client-fake-api.ts'
import type { EpisodeRecord, SegmentRecord, ShotRecord, StoryboardRecord } from '../src/workbench/episodes.ts'

afterEach(cleanup)

const STAMP = '2026-12-26T00:00:00.000Z'

function project() {
  return { schemaVersion: 1, id: 'prj-1', name: '切页测试', createdAt: STAMP, updatedAt: STAMP }
}

function renderQuick() {
  const host = fakeApi({})
  host.projects.push(project() as never)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  return { host, view }
}

describe('切页后任务仍在（宿主账本 + 模块级状态）', () => {
  it('快速创作：卸载期间宿主任务完成，切回后看到结果', async () => {
    const { host, view } = renderQuick()
    const spy = vi.fn(async () => {
      const task = {
        schemaVersion: 1, id: 'tsk-quick-1', kind: 'image', status: 'running',
        prompt: '海面日落', projectId: 'prj-1', origin: 'quick-image',
        createdAt: STAMP, updatedAt: STAMP,
      }
      host.tasks.push(task as never)
      return { mediaMode: 'image' as const, pending: true, taskId: task.id }
    })
    ;(host.api as unknown as { generateMedia: typeof spy }).generateMedia = spy

    await openCreateTab(view, 'image')
    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), {
      target: { value: '海面日落' },
    })
    fireEvent.click(screen.getByRole('button', { name: en.generateImage }))
    await screen.findByRole('progressbar', { name: en.generateProgress })

    // 切走：工作台整体卸载，宿主任务仍在跑
    view.unmount()
    host.tasks[0] = {
      ...host.tasks[0]!,
      status: 'succeeded',
      outputPath: '/tmp/outputs/sunset.png',
      provider: 'threevideo',
      model: 'wan2.5-t2i',
    } as never

    // 切回来：generateJobs 还记着 taskId，任务账本给出终态与产物
    const back = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => {
      expect(back.container.querySelector('[data-generate-result]')?.getAttribute('data-generate-result'))
        .toBe('/tmp/outputs/sunset.png')
    }, { timeout: 5000 })
  })

  it('任务中心按宿主账本显示后台任务：顶栏计数 + 任务面板条目', async () => {
    const host = fakeApi({})
    host.projects.push(project() as never)
    host.api.listBackgroundJobs = async () => [{
      schemaVersion: 1, id: 'bg-1', kind: 'text', lane: 'text',
      endpoint: 'episodes/outline', summary: '分集表', status: 'running',
      createdAt: STAMP, updatedAt: STAMP,
    } as never]
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => {
      expect(screen.getByText(en.backgroundActive.replace('{n}', '1'))).toBeTruthy()
    })
    expect(view.container.querySelector('[data-background-job="bg-1"]')?.getAttribute('data-background-job-status'))
      .toBe('running')
    // 折叠头已是「后台任务」唯一标题，内容区不再重复
    expect(view.container.querySelector('[data-pane-toggle="tasks"]')?.textContent).toContain(en.backgroundJobsSection)
    expect(screen.getAllByText(en.backgroundJobsSection)).toHaveLength(1)
  })

  it('R2：失败/被取消的后台任务行可一键重试；载荷未保留时如实提示', async () => {
    const host = fakeApi({})
    host.projects.push(project() as never)
    const failedJob = {
      schemaVersion: 1, id: 'bg-f', kind: 'text', lane: 'text', origin: 'panel',
      endpoint: 'episodes/outline', summary: '分集表', status: 'failed', error: '超时',
      createdAt: STAMP, updatedAt: STAMP,
    }
    const cancelledJob = { ...failedJob, id: 'bg-c', status: 'cancelled', payloadOmitted: true }
    let jobs = [failedJob, cancelledJob]
    host.api.listBackgroundJobs = async () => [...jobs]
    const retrySpy = vi.fn(async (id: string) => {
      if (id === 'bg-c') return undefined
      const next = { ...failedJob, id: 'bg-f2', status: 'queued' }
      jobs = [next, cancelledJob]
      return next
    })
    ;(host.api as unknown as { retryBackgroundJob: typeof retrySpy }).retryBackgroundJob = retrySpy

    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => {
      expect(view.container.querySelector('[data-background-job="bg-f"]')).toBeTruthy()
    })

    // failed / cancelled 两行都有重试按钮；succeeded 行没有
    expect(view.container.querySelector('[data-background-job-retry="bg-f"]')).toBeTruthy()
    expect(view.container.querySelector('[data-background-job-retry="bg-c"]')).toBeTruthy()

    // 重试失败任务：打到 retryBackgroundJob('bg-f')，列表刷出新任务行
    fireEvent.click(view.container.querySelector('[data-background-job-retry="bg-f"]') as HTMLElement)
    await waitFor(() => { expect(retrySpy).toHaveBeenCalledWith('bg-f') })
    await waitFor(() => {
      expect(view.container.querySelector('[data-background-job="bg-f2"]')).toBeTruthy()
    })

    // 载荷未保留（payloadOmitted）时宿主回 undefined：不静默，如实弹提示
    fireEvent.click(view.container.querySelector('[data-background-job-retry="bg-c"]') as HTMLElement)
    await waitFor(() => {
      expect(document.querySelector('.iv-notice')?.textContent ?? '').toContain(en.retryTaskUnavailable)
    })
  })

  it('本集工作区：卸载后队列仍观察宿主任务，切回看到本批计数与服务商', async () => {
    const segment: SegmentRecord = {
      schemaVersion: 1, id: 'seg-1', episodeId: 'ep-1', order: 1, durationSec: 5,
      promptText: '开场', refs: [],
    }
    const shots: ShotRecord[] = [
      { id: 'shot-1', order: 1, durationSec: 3, imagePrompt: '图片 1', videoPrompt: '视频 1', refs: [] },
      { id: 'shot-2', order: 2, durationSec: 3, imagePrompt: '图片 2', videoPrompt: '视频 2', refs: [] },
    ]
    const storyboard: StoryboardRecord = {
      schemaVersion: 1, id: 'sb-1', episodeId: 'ep-1', segmentId: 'seg-1', shots, updatedAt: STAMP,
    }
    const episode: EpisodeRecord = {
      schemaVersion: 1, id: 'ep-1', projectId: 'prj-1', no: 1, title: '第1集',
      script: { text: '', updatedAt: STAMP }, segments: [segment], storyboards: [storyboard],
      resourceRefs: [], assetRefs: [], createdAt: STAMP, updatedAt: STAMP,
    }
    const host = fakeApi({ episodes: [episode] })
    host.projects.push(project() as never)
    const gates: Array<() => void> = []
    host.api.generateMedia = async input => {
      await new Promise<void>(resolve => { gates.push(resolve) })
      return {
        mediaMode: input.mediaMode, path: '/tmp/outputs/generated.png', bytes: 1,
        provider: 'threevideo', model: 'wan2.5-t2i',
      }
    }
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
    await waitFor(() => {
      expect(view.container.querySelector('[data-episode-workspace="ep-1"]')).toBeTruthy()
    })

    fireEvent.click(view.container.querySelector('[data-segment-generate-all-images="seg-1"]') as HTMLElement)
    await waitFor(() => { expect(gates).toHaveLength(2) })

    // 卸载：组件与 React state 都没了，队列 holder 与宿主任务继续
    view.unmount()
    for (const release of gates.splice(0)) release()
    // 给异步收尾一拍（真实场景里用户切页的时间远大于这拍）
    await new Promise(resolve => { setTimeout(resolve, 50) })

    const back = render(<Workbench {...clientProps({ api: host.api })} />)
    fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
    await waitFor(() => {
      const runs = back.container.querySelector('[data-segment-queue-providers="seg-1"]')
      expect(runs?.textContent ?? '').toContain(en.segmentQueueProviders.replace('{list}', 'threevideo ×2'))
    }, { timeout: 5000 })
    const queue = back.container.querySelector('[data-segment-queue="seg-1"]')?.textContent ?? ''
    expect(queue).toContain(en.segmentQueueStatus
      .replace('{running}', '0').replace('{queued}', '0').replace('{done}', '2').replace('{total}', '2'))
  })
})
