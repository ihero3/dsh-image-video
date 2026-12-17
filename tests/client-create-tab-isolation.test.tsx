// @vitest-environment jsdom
/**
 * 快速创作页生图 / 生视频页签完全隔离（2026-12-16 用户反馈）：
 * 两个页签的提示词、参考图/首帧、在飞任务、本次结果各自一份，切页不串、不互相阻塞。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, openCreateTab, render } from './client-fake-api.ts'

afterEach(cleanup)

const STAMP = '2026-10-21T00:00:00.000Z'

function renderQuick(assets: Array<{ id: string; path: string }> = []) {
  const host = fakeApi({})
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '隔离项目',
    createdAt: STAMP, updatedAt: STAMP,
  })
  for (const asset of assets) {
    host.assets.push({
      schemaVersion: 4, id: asset.id, projectId: 'prj-1', kind: 'image',
      path: asset.path, bytes: 2048, createdAt: STAMP,
    } as never)
  }
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  return { host, view }
}

function resultPath(view: { container: HTMLElement }): string | null {
  return view.container.querySelector('[data-generate-result]')?.getAttribute('data-generate-result') ?? null
}

function stubGenerate(host: ReturnType<typeof fakeApi>, spy: ReturnType<typeof vi.fn>): void {
  ;(host.api as unknown as { generateMedia: typeof spy }).generateMedia = spy
}

describe('快速创作页 生图/生视频 页签隔离', () => {
  it('「本次结果」各存各的：生图页只看自己的图，生视频页只看自己的视频', async () => {
    const { host, view } = renderQuick()
    host.tasks.push({
      schemaVersion: 4, id: 'tsk-v1', kind: 'video', status: 'succeeded',
      provider: 'threevideo', prompt: '海面日落', projectId: 'prj-1',
      outputPath: '/tmp/outputs/sunset.mp4', startedAt: STAMP,
    } as never)
    const spy = vi.fn(async (input: { mediaMode: 'image' | 'video' }) => (
      input.mediaMode === 'image'
        ? { mediaMode: 'image' as const, path: '/tmp/outputs/cat.png', bytes: 1 }
        : { mediaMode: 'video' as const, pending: true, taskId: 'tsk-v1' }
    ))
    stubGenerate(host, spy)

    // 生图页生成一张图
    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '窗台上的橘猫' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateImage }))
    await waitFor(() => { expect(resultPath(view)).toBe('/tmp/outputs/cat.png') })

    // 切到生视频页：还没生成，不显示生图的结果
    await openCreateTab(view, 'video')
    await waitFor(() => { expect(resultPath(view)).toBeNull() })

    // 生视频页生成自己的视频
    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '海面日落' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateVideo }))
    await waitFor(() => { expect(resultPath(view)).toBe('/tmp/outputs/sunset.mp4') })
    expect(view.container.querySelector('[data-generate-result-media="video"]')).toBeTruthy()

    // 切回生图页：还是生图自己的图片结果，不被视频覆盖
    fireEvent.click(view.container.querySelector('[data-create-tab="image"]') as HTMLElement)
    await waitFor(() => { expect(resultPath(view)).toBe('/tmp/outputs/cat.png') })
    expect(view.container.querySelector('[data-generate-result-media="image"]')).toBeTruthy()

    // 再切回生视频页：视频结果也还在
    await openCreateTab(view, 'video')
    await waitFor(() => { expect(resultPath(view)).toBe('/tmp/outputs/sunset.mp4') })
  })

  it('生成成功只清空当前页签的提示词，另一个页签的提示词原样保留', async () => {
    const { host, view } = renderQuick()
    const spy = vi.fn(async () => ({ mediaMode: 'image' as const, path: '/tmp/outputs/cat.png', bytes: 1 }))
    stubGenerate(host, spy)

    // 生图页写自己的提示词
    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '窗台上的橘猫' } })
    // 生视频页写自己的提示词
    await openCreateTab(view, 'video')
    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '海面日落，镜头缓推' } })

    // 切回生图页生成成功 → 只清生图提示词
    await openCreateTab(view, 'image')
    fireEvent.click(screen.getByRole('button', { name: en.generateImage }))
    await waitFor(() => { expect(resultPath(view)).toBe('/tmp/outputs/cat.png') })
    expect((screen.getByPlaceholderText(en.generatePromptPlaceholder) as HTMLTextAreaElement).value).toBe('')

    // 生视频提示词不受影响
    await openCreateTab(view, 'video')
    expect((screen.getByPlaceholderText(en.generatePromptPlaceholder) as HTMLTextAreaElement).value).toBe('海面日落，镜头缓推')
    expect(resultPath(view)).toBeNull()
  })

  it('视频首帧与生图参考图完全隔离：互不显示、互不进入对方请求', async () => {
    const { host, view } = renderQuick([
      { id: 'ast-0', path: '/tmp/outputs/ref-0.png' },
      { id: 'ast-1', path: '/tmp/outputs/ref-1.png' },
    ])
    const spy = vi.fn(async (input: { mediaMode: 'image' | 'video' }) => (
      input.mediaMode === 'image'
        ? { mediaMode: 'image' as const, path: '/tmp/outputs/out.png', bytes: 1 }
        : { mediaMode: 'video' as const, pending: true, taskId: 'tsk-v2' }
    ))
    stubGenerate(host, spy)

    // 生图页加第一张参考图
    fireEvent.click(await screen.findByRole('button', { name: `${en.referenceAsset} ref-0.png` }))
    await waitFor(() => {
      expect(view.container.querySelector('[data-generate-ref="/tmp/outputs/ref-0.png"]')).toBeTruthy()
    })

    // 切到生视频页：首帧槽为空，不借用生图参考图
    await openCreateTab(view, 'video')
    await waitFor(() => { expect(view.container.querySelector('[data-video-first-frame-preview]')).toBeNull() })

    // 视频页选自己的首帧（第二张）
    fireEvent.click(await screen.findByRole('button', { name: en.videoFirstFramePick }))
    const picker = await waitFor(() => {
      const node = view.container.querySelector('[data-ref-picker="firstFrame"]')
      if (node === null) throw new Error('missing first frame picker')
      return node as HTMLElement
    })
    fireEvent.click(picker.querySelector('[data-ref-option="asset:ast-1"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-video-first-frame-preview="/tmp/outputs/ref-1.png"]')).toBeTruthy()
    })

    // 切回生图页：参考图仍是第一张，没有被视频首帧改掉
    fireEvent.click(view.container.querySelector('[data-create-tab="image"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-generate-ref="/tmp/outputs/ref-0.png"]')).toBeTruthy()
    })
    expect(view.container.querySelector('[data-generate-ref="/tmp/outputs/ref-1.png"]')).toBeNull()

    // 生图请求只带生图参考图
    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '同一角色特写' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateImage }))
    await waitFor(() => { expect(spy).toHaveBeenCalledTimes(1) })
    expect(spy.mock.calls[0]![0]).toMatchObject({ mediaMode: 'image', image: '/tmp/outputs/ref-0.png' })
    expect(spy.mock.calls[0]![0]).not.toHaveProperty('media')

    // 生视频请求只带视频首帧，不带生图参考图
    await openCreateTab(view, 'video')
    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '海面日落' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateVideo }))
    await waitFor(() => { expect(spy).toHaveBeenCalledTimes(2) })
    expect(spy.mock.calls[1]![0]).toMatchObject({
      mediaMode: 'video',
      media: [{ image: '/tmp/outputs/ref-1.png', type: 'first_frame' }],
    })
    expect(spy.mock.calls[1]![0]).not.toHaveProperty('image')
    expect(spy.mock.calls[1]![0]).not.toHaveProperty('images')
  })

  it('两个页签的生成互不阻塞：进度只看自己、取消只取消自己', async () => {
    const { host, view } = renderQuick()
    const spy = vi.fn(async (input: { mediaMode: 'image' | 'video' }) => (
      input.mediaMode === 'image'
        ? { mediaMode: 'image' as const, pending: true, taskId: 'tsk-image' }
        : { mediaMode: 'video' as const, pending: true, taskId: 'tsk-video' }
    ))
    stubGenerate(host, spy)
    const cancelSpy = vi.fn(async () => true)
    ;(host.api as unknown as { cancelTask: typeof cancelSpy }).cancelTask = cancelSpy

    // 生视频页开始生成
    await openCreateTab(view, 'video')
    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '海面日落' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateVideo }))
    await waitFor(() => { expect(spy).toHaveBeenCalledTimes(1) })
    expect(view.container.querySelector('[data-generate-progress]')).toBeTruthy()

    // 切到生图页：不显示视频的进度，也不被视频挡住
    await openCreateTab(view, 'image')
    await waitFor(() => { expect(view.container.querySelector('[data-generate-progress]')).toBeNull() })
    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '窗台上的橘猫' } })
    const imageButton = await screen.findByRole('button', { name: en.generateImage }) as HTMLButtonElement
    expect(imageButton.disabled).toBe(false)
    fireEvent.click(imageButton)
    await waitFor(() => { expect(spy).toHaveBeenCalledTimes(2) })
    expect(spy.mock.calls[1]![0]).toMatchObject({ mediaMode: 'image' })
    await waitFor(() => { expect(view.container.querySelector('[data-generate-progress]')).toBeTruthy() })

    // 在生图页取消只取消生图任务
    fireEvent.click(screen.getByRole('button', { name: en.generateCancel }))
    await waitFor(() => { expect(cancelSpy).toHaveBeenCalledWith('tsk-image') })

    // 切回生视频页：视频任务仍在跑，进度还在
    await openCreateTab(view, 'video')
    await waitFor(() => { expect(view.container.querySelector('[data-generate-progress]')).toBeTruthy() })
    expect(view.container.querySelector('[data-generate-result]')).toBeNull()
  })
})
