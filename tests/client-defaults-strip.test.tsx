// @vitest-environment jsdom
/**
 * 「当前生效参数」条的排版契约：
 * 标题独立成块、参数按图像/视频/文本分组；展示内容固定为 1.1.10 的 8 项 + 文本模型只读，
 * 服务商 / 水印 / 已覆盖徽章只留在「设置」弹层，不放到条上。只断言结构（jsdom 没有布局）。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

describe('生效参数条 · 排版结构', () => {
  it('标题与参数分开，参数按 1.1.10 内容分组，两个入口同组', async () => {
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
    expect(head?.textContent).toContain(en.defaultsStripHint)
    expect(body).toBeTruthy()
    expect(actions).toBeTruthy()

    // 参数按「图像 / 视频 / 文本」分组；水印组不再上条
    const groups = [...body.querySelectorAll('[data-defaults-group]')]
      .map(element => element.getAttribute('data-defaults-group'))
    expect(groups.slice(0, 2)).toEqual(['defaultsGroupImage', 'defaultsGroupVideo'])
    expect(groups).not.toContain('defaultsGroupWatermark')
    expect(body.querySelectorAll('.iv-def-group-label').length).toBeGreaterThan(0)

    // 1.1.10 内容：图片模型/尺寸/风格/分辨率 + 视频模型/分辨率/时长/比例
    expect([...body.querySelectorAll('[data-workbench-default]')].map(element => element.getAttribute('data-workbench-default')))
      .toEqual([
        'defaultImageModel', 'defaultImageSize', 'defaultImageStyle', 'defaultImageResolution',
        'defaultVideoModel', 'defaultVideoResolution', 'defaultVideoDuration', 'defaultVideoAspectRatio',
      ])
    expect(body.querySelector('[data-workbench-default="defaultImageProvider"]')).toBeNull()
    expect(body.querySelector('[data-workbench-default="defaultVideoProvider"]')).toBeNull()
    expect(body.querySelector('[data-workbench-default="defaultWatermarkEnabled"]')).toBeNull()
    expect(strip.querySelectorAll('[data-default-source-label]')).toHaveLength(0)

    // 来源仍只在 data 属性里供排障（1.1.10 口径）
    const aspect = body.querySelector('[data-workbench-default="defaultVideoAspectRatio"]') as HTMLElement
    expect(aspect.getAttribute('data-default-source')).toBe('override')

    // 两个入口互相相邻、都不在参数区里；模型详情仍保留 marginLeft:auto 的既有契约
    expect(actions.contains(strip.querySelector('[data-workbench-defaults-edit]'))).toBe(true)
    const toggle = strip.querySelector('[data-model-details-toggle]') as HTMLButtonElement
    expect(actions.contains(toggle)).toBe(true)
    expect(toggle.style.marginLeft).toBe('auto')
    expect(body.contains(toggle)).toBe(false)
  })
})
