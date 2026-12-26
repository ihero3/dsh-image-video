// @vitest-environment jsdom
/**
 * 工作台水印开关与自定义水印名称（`R-CFG-2` 收口）：
 * 水印属于「默认参数」体系，复用 POST /image-video/defaults 运行时覆盖。
 * 这里用真界面 + 假 API 钉住三件事：
 *   1. 摘要条不显示水印，编辑器里显示水印开关与当前水印名称；
 *   2. 编辑器里能点开关、能改水印名称；启用时必须填写名称；
 *   3. 保存时下发的 patch 只含真改动字段，且开关是布尔、名称是字符串。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

function defaultsFixture(enabled: boolean, text: string) {
  return {
    mediaMode: null as const,
    imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: 'photo',
    videoProvider: 'threevideo', videoAspectRatio: '16:9', videoDuration: 5,
    watermarkEnabled: enabled, watermarkText: text,
  }
}

describe('工作台水印默认参数', () => {
  it('摘要条不显示水印，编辑器里显示水印开关状态与名称', async () => {
    const host = fakeApi({ defaults: defaultsFixture(true, '我的水印'), defaultsSources: {} })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    const editButton = await waitFor(() => {
      const button = view.container.querySelector('[data-workbench-defaults-edit="true"]') as HTMLButtonElement | null
      if (button === null) throw new Error('defaults edit button not rendered')
      return button
    })
    expect(view.container.querySelector('[data-workbench-default="defaultWatermarkEnabled"]')).toBeNull()
    fireEvent.click(editButton)
    const checkbox = await waitFor(() => {
      const input = view.container.querySelector('[data-workbench-watermark-enabled="true"]') as HTMLInputElement | null
      if (input === null) throw new Error('watermark checkbox not rendered')
      return input
    })
    const textInput = view.container.querySelector('[data-workbench-watermark-text="true"]') as HTMLInputElement
    expect(checkbox.checked).toBe(true)
    expect(textInput.value).toBe('我的水印')
  })

  it('点开关 + 改水印名称后保存，patch 只含真改动且类型正确', async () => {
    const host = fakeApi({ defaults: defaultsFixture(false, 'Threevideo'), defaultsSources: {} })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    const editButton = await waitFor(() => {
      const button = view.container.querySelector('[data-workbench-defaults-edit="true"]') as HTMLButtonElement | null
      if (button === null) throw new Error('defaults edit button not rendered')
      return button
    })
    fireEvent.click(editButton)

    const checkbox = await waitFor(() => {
      const input = view.container.querySelector('[data-workbench-watermark-enabled="true"]') as HTMLInputElement | null
      if (input === null) throw new Error('watermark checkbox not rendered')
      return input
    })
    const textInput = view.container.querySelector('[data-workbench-watermark-text="true"]') as HTMLInputElement
    expect(checkbox.checked).toBe(false)
    expect(textInput.value).toBe('Threevideo')

    fireEvent.click(checkbox)
    fireEvent.change(textInput, { target: { value: '版权所有' } })
    const save = view.container.querySelector('[data-workbench-defaults-save="true"]') as HTMLButtonElement
    fireEvent.click(save)

    await waitFor(() => { expect(host.calls).toContain('defaults/save') })
    const patch = host.savedDefaults.at(-1) ?? {}
    expect(patch.watermarkEnabled).toBe(true)
    expect(patch.watermarkText).toBe('版权所有')
    // 其余未改字段不下发，避免无谓覆盖
    expect(Object.keys(patch)).toEqual(['watermarkEnabled', 'watermarkText'])
  })

  it('启用加水印但名称为空时拒绝保存并提示', async () => {
    const host = fakeApi({ defaults: defaultsFixture(true, '旧文字'), defaultsSources: {} })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    const editButton = await waitFor(() => {
      const button = view.container.querySelector('[data-workbench-defaults-edit="true"]') as HTMLButtonElement | null
      if (button === null) throw new Error('defaults edit button not rendered')
      return button
    })
    fireEvent.click(editButton)
    const textInput = await waitFor(() => view.container.querySelector('[data-workbench-watermark-text="true"]') as HTMLInputElement)
    fireEvent.change(textInput, { target: { value: '   ' } })
    fireEvent.click(view.container.querySelector('[data-workbench-defaults-save="true"]') as HTMLButtonElement)
    await waitFor(() => {
      expect(view.container.querySelector('.iv-notice--error')?.textContent).toContain(en.watermarkNameRequired)
    })
    expect(host.calls).not.toContain('defaults/save')
  })
})
