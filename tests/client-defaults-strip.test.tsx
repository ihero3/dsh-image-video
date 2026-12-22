// @vitest-environment jsdom
/**
 * 「当前生效参数」条的排版契约：
 * 标题独立成块、参数按图像/视频分组、编辑与模型详情作为同一组入口靠右。
 * 只断言结构（jsdom 没有布局），视觉层级由 scripts/defaults-strip-preview.mjs 截图核对。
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
    expect(body).toBeTruthy()
    expect(actions).toBeTruthy()

    const groups = [...body.querySelectorAll('[data-defaults-group]')]
      .map(element => element.getAttribute('data-defaults-group'))
    expect(groups.slice(0, 2)).toEqual(['defaultsGroupImage', 'defaultsGroupVideo'])
    // 6 个生成参数 + 3 个模型/分辨率默认 + 2 个水印参数（水印是 R-CFG-2 默认参数的一员）
    expect(body.querySelectorAll('[data-workbench-default]')).toHaveLength(11)
    expect(body.querySelector('[data-defaults-group="defaultsGroupImage"] [data-workbench-default]')).toBeTruthy()
    expect(body.querySelector('[data-defaults-group="defaultsGroupVideo"] [data-workbench-default]')).toBeTruthy()
    expect(body.querySelector('[data-workbench-default="defaultWatermarkEnabled"]')?.textContent).toContain(en.watermarkOff)

    // 两个入口互相相邻、都不在参数区里；模型详情仍保留 marginLeft:auto 的既有契约
    expect(actions.contains(strip.querySelector('[data-workbench-defaults-edit]'))).toBe(true)
    const toggle = strip.querySelector('[data-model-details-toggle]') as HTMLButtonElement
    expect(actions.contains(toggle)).toBe(true)
    expect(toggle.style.marginLeft).toBe('auto')
    expect(body.contains(toggle)).toBe(false)

    // 来源徽章只剩「已覆盖」一档：来自设置（尺寸/时长）与兜底值都不标，不让每行都挂标签
    const badges = [...strip.querySelectorAll('[data-default-source-label]')]
    expect(badges).toHaveLength(1)
    expect(badges[0].getAttribute('data-default-source-label')).toBe('override')
  })
})
