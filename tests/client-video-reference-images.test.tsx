// @vitest-environment jsdom
/**
 * 视频参考图（多张）：与生图参考图同一套添加/排序/编号口径，并以
 * `media[].type=reference_image` 随视频请求透传。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, openCreateTab, render } from './client-fake-api.ts'

afterEach(cleanup)

function renderVideoWithImages(count: number) {
  const host = fakeApi({})
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '视频参考图项目',
    createdAt: '2026-12-16T00:00:00.000Z', updatedAt: '2026-12-16T00:00:00.000Z',
  })
  for (let index = 0; index < count; index += 1) {
    host.assets.push({
      schemaVersion: 4, id: `ast-${index}`, projectId: 'prj-1', kind: 'image',
      path: `/tmp/outputs/ref-${index}.png`, bytes: 2048, createdAt: '2026-12-16T00:00:00.000Z',
    } as never)
  }
  const generate = vi.fn(async () => ({ mediaMode: 'video' as const, pending: true, taskId: 'tsk-video-ref' }))
  ;(host.api as unknown as { generateMedia: typeof generate }).generateMedia = generate
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  return { host, view, generate }
}

describe('video reference images', () => {
  it('adds multiple reference images with unified numbers and sends reference_image media', async () => {
    const { view, generate } = renderVideoWithImages(3)
    await openCreateTab(view, 'video')

    // 素材行的引用入口在视频模式下进入「视频参考图」，而不是覆盖首帧
    fireEvent.click(await screen.findByRole('button', { name: `${en.referenceAsset} ref-0.png` }))
    fireEvent.click(await screen.findByRole('button', { name: `${en.referenceAsset} ref-1.png` }))
    await waitFor(() => { expect(view.container.querySelectorAll('[data-video-ref]')).toHaveLength(2) })

    const chips = [...view.container.querySelectorAll('[data-video-ref]')]
    expect(chips.map(chip => chip.getAttribute('data-video-ref'))).toEqual([
      '/tmp/outputs/ref-0.png', '/tmp/outputs/ref-1.png',
    ])
    expect(chips.map(chip => chip.querySelector('.iv-ref-base-badge')?.textContent)).toEqual([
      en.referenceImageTag.replace('{n}', '1'), en.referenceImageTag.replace('{n}', '2'),
    ])
    // 首帧槽保持未指定，参考图不会误当首帧
    expect(view.container.querySelector('[data-video-first-frame-preview]')).toBeNull()

    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), {
      target: { value: '把参考视频里的人物换成参考图1里的人物' },
    })
    fireEvent.click(screen.getByRole('button', { name: en.generateVideo }))
    await waitFor(() => { expect(generate).toHaveBeenCalledTimes(1) })
    expect(generate.mock.calls[0]![0]).toMatchObject({
      mediaMode: 'video',
      media: [
        { image: '/tmp/outputs/ref-0.png', type: 'reference_image' },
        { image: '/tmp/outputs/ref-1.png', type: 'reference_image' },
      ],
    })
  })
})
