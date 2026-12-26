// @vitest-environment jsdom
/**
 * 「当前生效参数」条的排版契约：
 * 标题独立成块、参数按图像/视频/水印/文本分组、编辑与模型详情作为同一组入口靠右。
 * 只断言结构（jsdom 没有布局）。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

describe('生效参数条 · 排版结构', () => {
  it('标题与参数分开，参数按模态分组，两个入口同组', async () => {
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

    // 参数回归按「图像 / 视频 / 水印」分组（文本组在有文本模型时出现）
    const groups = [...body.querySelectorAll('[data-defaults-group]')]
      .map(element => element.getAttribute('data-defaults-group'))
    expect(groups.slice(0, 2)).toEqual(['defaultsGroupImage', 'defaultsGroupVideo'])
    expect(groups).toContain('defaultsGroupWatermark')
    expect(body.querySelectorAll('.iv-def-group-label').length).toBeGreaterThan(0)

    // 图像组 4 项 + 视频组 5 项 + 水印组 2 项
    expect([...body.querySelectorAll('[data-workbench-default]')].map(element => element.getAttribute('data-workbench-default')))
      .toEqual([
        'defaultImageProvider', 'defaultImageModel', 'defaultImageSize', 'defaultImageStyle',
        'defaultVideoProvider', 'defaultVideoModel', 'defaultVideoResolution', 'defaultVideoAspectRatio', 'defaultVideoDuration',
        'defaultWatermarkEnabled', 'defaultWatermarkText',
      ])

    // 来源徽章只剩「已覆盖」一档：来自设置（尺寸/时长）与兜底值都不标，不让每行都挂标签
    const badges = [...strip.querySelectorAll('[data-default-source-label]')]
    expect(badges).toHaveLength(1)
    expect(badges[0].getAttribute('data-default-source-label')).toBe('override')

    // 两个入口互相相邻、都不在参数区里；模型详情仍保留 marginLeft:auto 的既有契约
    expect(actions.contains(strip.querySelector('[data-workbench-defaults-edit]'))).toBe(true)
    const toggle = strip.querySelector('[data-model-details-toggle]') as HTMLButtonElement
    expect(actions.contains(toggle)).toBe(true)
    expect(toggle.style.marginLeft).toBe('auto')
    expect(body.contains(toggle)).toBe(false)
  })
})
