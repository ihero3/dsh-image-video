// @vitest-environment jsdom
/**
 * 「全局默认参数」条的排版契约：
 * 标题独立成块、8 项参数平铺 + 文本模型下拉、编辑与模型详情作为同一组入口靠右。
 * 只断言结构（jsdom 没有布局），视觉层级由 scripts/defaults-strip-preview.mjs 截图核对。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

describe('生效参数条 · 排版结构', () => {
  it('标题与参数分开，8 项参数平铺，两个入口同组', async () => {
    const host = fakeApi({
      defaults: {
        mediaMode: null, imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: 'photo',
        imageModel: 'qwen-image-3.0',
        videoProvider: 'threevideo', videoModel: 'minimax-h3', videoResolution: '768P',
        videoAspectRatio: '16:9', videoDuration: 5,
        watermarkEnabled: false, watermarkText: 'Threevideo',
      },
      defaultsSources: {
        imageProvider: 'none', imageSize: 'settings', imageStyle: 'none',
        videoProvider: 'none', videoAspectRatio: 'override', videoDuration: 'settings',
      },
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    const strip = await waitFor(() => {
      const element = view.container.querySelector('[data-workbench-defaults]')
      if (element === null) throw new Error('defaults strip not rendered')
      return element as HTMLElement
    })

    const head = strip.querySelector('.iv-defaults-head') as HTMLElement
    const body = strip.querySelector('.iv-defaults-body') as HTMLElement
    const actions = strip.querySelector('.iv-defaults-actions') as HTMLElement
    expect(head?.textContent).toContain(en.defaultsTitle)
    expect(body).toBeTruthy()
    expect(actions).toBeTruthy()

    // 只平铺用户指定的 8 项：图片模型/尺寸/风格/分辨率 + 视频模型/分辨率/时长/比例
    expect([...body.querySelectorAll('[data-workbench-default]')].map(element => element.getAttribute('data-workbench-default')))
      .toEqual([
        'defaultImageModel', 'defaultImageSize', 'defaultImageStyle', 'defaultImageResolution',
        'defaultVideoModel', 'defaultVideoResolution', 'defaultVideoDuration', 'defaultVideoAspectRatio',
      ])
    // 服务商、水印、分组标签、提示语、来源徽章都不在摘要条里
    expect(body.querySelector('[data-defaults-group]')).toBeNull()
    expect(body.querySelector('[data-defaults-group-label]')).toBeNull()
    expect(body.querySelector('[data-workbench-default="defaultWatermarkEnabled"]')).toBeNull()
    expect(body.querySelector('[data-workbench-default="defaultImageProvider"]')).toBeNull()
    expect(strip.querySelector('.iv-defaults-hint')).toBeNull()
    expect(strip.querySelectorAll('[data-default-source-label]')).toHaveLength(0)

    // 两个入口互相相邻、都不在参数区里；模型详情仍保留 marginLeft:auto 的既有契约
    expect(actions.contains(strip.querySelector('[data-workbench-defaults-edit]'))).toBe(true)
    const toggle = strip.querySelector('[data-model-details-toggle]') as HTMLButtonElement
    expect(actions.contains(toggle)).toBe(true)
    expect(toggle.style.marginLeft).toBe('auto')
    expect(body.contains(toggle)).toBe(false)
  })
})
