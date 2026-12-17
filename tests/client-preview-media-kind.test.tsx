// @vitest-environment jsdom
/**
 * mp4 预览防回归（2026-12-02，当天第二次）：
 * 素材记录里的 kind 可能写错，但文件名不会说谎。所有预览入口必须在预览边界
 * 按扩展名归一化，否则 mp4 又会被塞进 <img>，看起来就是「不能播放」。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { mediaKindForPreview } from '../src/client/media-kind.ts'
import { setWorkbenchField } from '../src/client/workbench-store.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

const STAMP = '2026-12-02T00:00:00.000Z'

describe('预览媒体类型归一化', () => {
  it('扩展名优先于记录里的 kind', () => {
    expect(mediaKindForPreview('/tmp/outputs/mislabeled.mp4', 'image')).toBe('video')
    expect(mediaKindForPreview('D:\\out\\CLIP.MP4', 'image')).toBe('video')
    expect(mediaKindForPreview('/tmp/outputs/voice.MP3', 'image')).toBe('audio')
    expect(mediaKindForPreview('/tmp/outputs/no-extension', 'video')).toBe('video')
  })

  it('素材行点了预览，错标成 image 的 mp4 仍然渲染成可播放 video', async () => {
    const host = fakeApi({
      assets: [{
        schemaVersion: 4, id: 'ast-mislabeled', projectId: 'prj-1', kind: 'image',
        path: '/tmp/outputs/mislabeled.mp4', bytes: 2048, createdAt: STAMP,
      }] as never,
    })
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '预览测试', createdAt: STAMP, updatedAt: STAMP,
    } as never)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)

    const open = await waitFor(() => {
      const button = view.container.querySelector('[data-asset-kind="image"] .iv-row-btn') as HTMLElement
      expect(button).toBeTruthy()
      return button
    })
    // 点素材行 = 点媒体本身：视频直接进播放，不再先停在首帧等第二次点击
    fireEvent.click(open)

    await waitFor(() => {
      const video = view.container.querySelector('[data-dock-preview] video') as HTMLVideoElement
      expect(video).toBeTruthy()
      expect(video.getAttribute('src')).toContain('mislabeled.mp4')
      expect(video.hasAttribute('controls')).toBe(true)
      expect(video.hasAttribute('playsinline')).toBe(true)
      expect(video.hasAttribute('preload')).toBe(true)
    })
    expect(view.container.querySelector('[data-preview-actions]')?.getAttribute('data-preview-actions')).toBe('video')
    expect(view.container.querySelector('[data-dock-preview] img')).toBeNull()
  })

  it('素材行的播放徽标点一下就直接播放，不再只是装饰', async () => {
    const host = fakeApi({
      assets: [{
        schemaVersion: 4, id: 'ast-play', projectId: 'prj-1', kind: 'video',
        path: '/tmp/outputs/clip.mp4', bytes: 2048, createdAt: STAMP,
      }] as never,
    })
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '预览测试', createdAt: STAMP, updatedAt: STAMP,
    } as never)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)

    const playBadge = await waitFor(() => {
      const button = view.container.querySelector('[data-asset-play="ast-play"]') as HTMLElement
      expect(button).toBeTruthy()
      return button
    })
    fireEvent.click(playBadge)

    await waitFor(() => {
      const video = view.container.querySelector('[data-dock-preview] video') as HTMLVideoElement
      expect(video).toBeTruthy()
      expect(video.getAttribute('src')).toContain('clip.mp4')
      expect(video.hasAttribute('autoplay')).toBe(true)
      expect(video.hasAttribute('controls')).toBe(true)
    })
    expect(view.container.querySelector('[data-preview-video-thumb]')).toBeNull()
  })

  it('素材行点缩略图 / 点文件名 / 点空白区，都和点播放徽标一样直接播', async () => {
    const host = fakeApi({
      assets: [{
        schemaVersion: 4, id: 'ast-anywhere', projectId: 'prj-1', kind: 'video',
        path: '/tmp/outputs/anywhere.mp4', bytes: 2048, createdAt: STAMP,
      }] as never,
    })
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '预览测试', createdAt: STAMP, updatedAt: STAMP,
    } as never)

    // 三个落点各开一次独立渲染，避免上一条的播放态影响下一条
    const spots: readonly (() => HTMLElement | null)[] = [
      () => document.querySelector('[data-asset-kind="video"] .iv-asset-thumb video'),
      () => document.querySelector('[data-asset-kind="video"] .iv-row-btn'),
      () => document.querySelector('[data-asset-kind="video"]'),
    ]
    for (const pick of spots) {
      const view = render(<Workbench {...clientProps({ api: host.api })} />)
      const target = await waitFor(() => {
        const node = pick()
        expect(node).toBeTruthy()
        return node as HTMLElement
      })
      fireEvent.click(target)
      await waitFor(() => {
        const video = view.container.querySelector('[data-dock-preview] video') as HTMLVideoElement
        expect(video).toBeTruthy()
        expect(video.getAttribute('src')).toContain('anywhere.mp4')
        expect(video.hasAttribute('controls')).toBe(true)
      })
      // 点行不该把生成表单的参考素材换掉：那要用户显式点「设为参考视频」
      expect(view.container.querySelector('[data-preview-video-thumb]')).toBeNull()
      view.unmount()
    }
  })

  it('预览块被折叠时，点素材里的视频会先展开再播', async () => {
    const host = fakeApi({
      assets: [{
        schemaVersion: 4, id: 'ast-folded', projectId: 'prj-1',
        kind: 'video', path: '/tmp/outputs/folded.mp4', bytes: 2048, createdAt: STAMP,
      }] as never,
    })
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '预览测试', createdAt: STAMP, updatedAt: STAMP,
    } as never)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)

    // 先手动折叠预览块
    const fold = await waitFor(() => {
      const button = view.container.querySelector('[data-dock-fold="preview"]') as HTMLElement
      expect(button).toBeTruthy()
      return button
    })
    fireEvent.click(fold)
    const pane = view.container.querySelector('[data-workbench-pane="panePreview"]') as HTMLElement
    expect(pane.className).toContain('iv-pane--folded')

    fireEvent.click(view.container.querySelector('[data-asset-play="ast-folded"]') as HTMLElement)
    await waitFor(() => {
      expect((view.container.querySelector('[data-workbench-pane="panePreview"]') as HTMLElement).className)
        .not.toContain('iv-pane--folded')
    })
    await waitFor(() => {
      const video = view.container.querySelector('[data-dock-preview] video') as HTMLVideoElement
      expect(video).toBeTruthy()
      expect(video.hasAttribute('controls')).toBe(true)
    })
  })

  it('结果卡错标成 image 的 mp4 有可见播放按钮，点一下右侧开始播放', async () => {
    const host = fakeApi()
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '预览测试', createdAt: STAMP, updatedAt: STAMP,
    } as never)
    setWorkbenchField(host.api, 'lastResultImage', { path: '/tmp/outputs/mislabeled.mp4', kind: 'image' })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)

    const thumb = await waitFor(() => {
      const button = view.container.querySelector('[data-generate-result-play]') as HTMLElement
      expect(button).toBeTruthy()
      return button
    })
    // 结果卡缩略图本身按扩展名渲染成 video，而不是被错标的 kind 塞进 <img>
    expect(thumb.querySelector('[data-generate-result-media="video"]')).toBeTruthy()
    expect(thumb.querySelector('img')).toBeNull()
    expect(thumb.querySelector('.iv-asset-thumb-badge')).toBeTruthy()

    fireEvent.click(thumb)
    await waitFor(() => {
      const video = view.container.querySelector('[data-dock-preview] video') as HTMLVideoElement
      expect(video).toBeTruthy()
      expect(video.getAttribute('src')).toContain('mislabeled.mp4')
      expect(video.hasAttribute('autoplay')).toBe(true)
    })
    expect(view.container.querySelector('[data-preview-actions]')?.getAttribute('data-preview-actions')).toBe('video')
  })

  it('结果卡「查看」也走统一预览入口：错标 mp4 不再静默留在缩略图态', async () => {
    const host = fakeApi()
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '预览测试', createdAt: STAMP, updatedAt: STAMP,
    } as never)
    setWorkbenchField(host.api, 'lastResultImage', { path: '/tmp/outputs/mislabeled.mp4', kind: 'image' })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)

    const open = await waitFor(() => {
      const button = view.container.querySelector('[data-generate-result-view]') as HTMLElement
      expect(button).toBeTruthy()
      return button
    })
    fireEvent.click(open)

    await waitFor(() => {
      const video = view.container.querySelector('[data-dock-preview] video') as HTMLVideoElement
      expect(video).toBeTruthy()
      expect(video.hasAttribute('autoplay')).toBe(true)
    })
  })
})
