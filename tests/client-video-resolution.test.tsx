// @vitest-environment jsdom
/**
 * `L1` 生视频分辨率下拉：档位来自宿主白名单，显隐按当前生效视频模型。
 *
 * 断言：
 * 1. 自动模式下，宿主默认模型在名单里时显示下拉，首项是「自动」；
 * 2. 选中的档位随请求下发到 `resolution`；
 * 3. 选了名单外模型时下拉隐藏，且不发送 `resolution`（避免上游 400）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, openCreateTab, render } from './client-fake-api.ts'

afterEach(cleanup)

function renderVideo(overrides: Parameters<typeof fakeApi>[0] = {}) {
  const host = fakeApi(overrides)
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '分辨率项目',
    createdAt: '2026-12-09T00:00:00.000Z', updatedAt: '2026-12-09T00:00:00.000Z',
  })
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  return { host, view }
}

describe('生视频分辨率下拉（L1）', () => {
  it('自动模式下默认模型命中名单时显示，首项是自动', async () => {
    const { view } = renderVideo()
    await openCreateTab(view, 'video')
    await waitFor(() => {
      expect(view.container.querySelector('[data-generate-resolution]')).toBeTruthy()
    })
    const select = view.container.querySelector('[data-generate-resolution]') as HTMLSelectElement
    expect(select.tagName).toBe('SELECT')
    expect(select.options[0]!.textContent).toContain(en.generateParamAuto)
    // 档位来自宿主白名单：480P / 768P / 2K
    expect([...select.options].map(option => option.value)).toEqual(['', '480P', '768P', '2K'])
  })

  it('选中的档位随请求下发到 resolution', async () => {
    const { host, view } = renderVideo()
    const generateSpy = vi.fn(async () => ({ mediaMode: 'video' as const, pending: true, taskId: 'tsk-res-1' }))
    ;(host.api as unknown as { generateMedia: typeof generateSpy }).generateMedia = generateSpy

    await openCreateTab(view, 'video')
    await waitFor(() => {
      expect(view.container.querySelector('[data-generate-resolution]')).toBeTruthy()
    })
    const select = view.container.querySelector('[data-generate-resolution]') as HTMLSelectElement
    fireEvent.change(select, { target: { value: '2K' } })
    const box = await screen.findByPlaceholderText(en.generatePromptPlaceholder)
    fireEvent.change(box, { target: { value: '日出海面' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateVideo }))

    await waitFor(() => { expect(generateSpy).toHaveBeenCalledTimes(1) })
    expect(generateSpy.mock.calls[0]![0]).toMatchObject({
      mediaMode: 'video', resolution: '2K', projectId: 'prj-1', wait: false,
    })
  })

  it('名单外模型不显示下拉，也不发送 resolution', async () => {
    const { host, view } = renderVideo({ modelDefaultVideo: 'some-other-video-model' })
    const generateSpy = vi.fn(async () => ({ mediaMode: 'video' as const, pending: true, taskId: 'tsk-res-2' }))
    ;(host.api as unknown as { generateMedia: typeof generateSpy }).generateMedia = generateSpy

    await openCreateTab(view, 'video')
    // 等一条视频页专属字段 + catalog 默认模型回填（resolution 显隐依赖它），
    // 再断言「没有下拉」，避免异步加载未完成时假阴性。
    await waitFor(() => {
      expect(view.container.querySelector('[data-generate-duration]')).toBeTruthy()
    })
    // 视频模型下拉从 catalog 拿候选；选项多于 1 说明 catalog 已回填，
    // 此时 defaultVideoModel 状态也已就位，再断言「没有分辨率下拉」才稳定。
    await waitFor(() => {
      const model = view.container.querySelector('[data-generate-model="video"]') as HTMLSelectElement | null
      expect(model !== null && model.options.length > 1).toBe(true)
    })
    expect(view.container.querySelector('[data-generate-resolution]')).toBeNull()

    const box = await screen.findByPlaceholderText(en.generatePromptPlaceholder)
    fireEvent.change(box, { target: { value: '夜晚街道' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateVideo }))
    await waitFor(() => { expect(generateSpy).toHaveBeenCalledTimes(1) })
    expect((generateSpy.mock.calls[0]![0] as { resolution?: string }).resolution).toBeUndefined()
  })

  it('自动模式不把默认模型硬塞进请求，交给宿主按运行时默认与能力路由', async () => {
    const { host, view } = renderVideo({ modelDefaultVideo: 'seedance-2.0-mini' })
    const generateSpy = vi.fn(async () => ({ mediaMode: 'video' as const, pending: true, taskId: 'tsk-res-auto' }))
    ;(host.api as unknown as { generateMedia: typeof generateSpy }).generateMedia = generateSpy

    await openCreateTab(view, 'video')
    await waitFor(() => {
      const model = view.container.querySelector('[data-generate-model="video"]') as HTMLSelectElement | null
      expect(model !== null && model.options.length > 1).toBe(true)
    })
    const box = await screen.findByPlaceholderText(en.generatePromptPlaceholder)
    fireEvent.change(box, { target: { value: '雨夜霓虹' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateVideo }))
    await waitFor(() => { expect(generateSpy).toHaveBeenCalledTimes(1) })
    const payload = generateSpy.mock.calls[0]![0] as { model?: string; resolution?: string }
    expect(payload.model).toBeUndefined()
    expect(payload.resolution).toBeUndefined()
  })

  it('HappyWan 默认 720P，提供 480P/720P/1080P 三档', async () => {
    const { view } = renderVideo({ modelDefaultVideo: 'happywan' })
    await openCreateTab(view, 'video')
    await waitFor(() => {
      expect(view.container.querySelector('[data-generate-resolution]')).toBeTruthy()
    })
    const select = view.container.querySelector('[data-generate-resolution]') as HTMLSelectElement
    expect([...select.options].map(option => option.value)).toEqual(['', '480P', '720P', '1080P'])
    expect(select.options[0]!.textContent).toContain('720P')
  })

  it('保存默认后，health 的新默认模型立即驱动自动分辨率下拉', async () => {
    const defaults = {
      mediaMode: null, imageProvider: 'threevideo', imageModel: 'qwen-image-3.0', imageSize: '1024*1024', imageStyle: 'photo',
      videoProvider: 'threevideo', videoModel: 'minimax-h3', videoResolution: null, videoAspectRatio: '16:9', videoDuration: 5,
      watermarkEnabled: false, watermarkText: 'Threevideo',
    }
    const { view } = renderVideo({ defaults, modelDefaultVideo: 'minimax-h3' })
    await openCreateTab(view, 'video')
    await waitFor(() => {
      expect(view.container.querySelector('[data-generate-resolution]')).toBeTruthy()
    })
    const before = [...(view.container.querySelector('[data-generate-resolution]') as HTMLSelectElement).options]
      .map(option => option.value)
    expect(before).toContain('2K')

    fireEvent.click(view.container.querySelector('[data-workbench-defaults-edit]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-workbench-defaults-editor]')).toBeTruthy()
    })
    const size = view.container.querySelector(
      `[data-workbench-defaults-editor] select[aria-label="${en.defaultImageSize}"]`,
    ) as HTMLSelectElement
    fireEvent.change(size, { target: { value: '1152*864' } })
    defaults.videoModel = 'happywan'
    fireEvent.click(view.container.querySelector('[data-workbench-defaults-save]') as HTMLElement)

    await waitFor(() => {
      const select = view.container.querySelector('[data-generate-resolution]') as HTMLSelectElement | null
      expect(select).not.toBeNull()
      expect([...select!.options].map(option => option.value)).toEqual(['', '480P', '720P', '1080P'])
    })
    expect(view.container.querySelector('[data-workbench-default="defaultVideoModel"]')?.textContent).toContain('happywan')
  })

  it('切换视频模型时清掉新模型不支持的分辨率', async () => {
    const { view } = renderVideo()
    await openCreateTab(view, 'video')
    await waitFor(() => {
      expect(view.container.querySelector('[data-generate-resolution]')).toBeTruthy()
    })
    fireEvent.change(view.container.querySelector('[data-generate-resolution]') as HTMLSelectElement, { target: { value: '2K' } })
    const model = view.container.querySelector('[data-generate-model="video"]') as HTMLSelectElement
    await waitFor(() => { expect(model.options.length).toBeGreaterThan(1) })
    fireEvent.change(model, { target: { value: 'm1' } })
    await waitFor(() => {
      expect(view.container.querySelector('[data-generate-resolution]')).toBeNull()
    })
    fireEvent.change(model, { target: { value: '' } })
    await waitFor(() => {
      const select = view.container.querySelector('[data-generate-resolution]') as HTMLSelectElement | null
      expect(select).not.toBeNull()
      expect(select!.value).toBe('')
    })
  })
})
