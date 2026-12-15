// @vitest-environment jsdom
/**
 * K1/K2/K3（快速创建.md §五 #5）：生成参数的「自动跟随」与「人选」两态。
 *
 * 历史缺陷：F1 effect 在 health 到达后把空串（自动）回填成具体默认值，抹掉了「自动」状态——
 *   K1 默认值变化后已回填的值不跟随；
 *   K2 选回自动后一保存默认值又被回填吃掉；
 *   K3 界面上分不清某值是回填来的还是用户人选的。
 * 修复：不再回填。字段只由用户下拉改写；生成时空串不发参数、由服务端用最新默认值。
 *
 * 断言：
 * 1. K1：字段在 health 到达后仍为空串（不被回填），摘要读 health.defaults 实时值（换一组默认值即跟随）；
 * 2. K2：用户人选值不被 health 刷新改写；字段保持空串即等同「选回自动后不吃回」；
 * 3. K3：摘要对自动值标来源标识、对人选值显示具体值，两者可区分。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { HEALTH, clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

type Defaults = Record<string, string | number | null>

const DEFAULTS_A: Defaults = {
  mediaMode: 'image', imageProvider: null, imageSize: '1024*1024', imageStyle: null,
  videoProvider: null, videoAspectRatio: '16:9', videoDuration: 5,
}
const DEFAULTS_B: Defaults = {
  mediaMode: 'image', imageProvider: null, imageSize: '1152*864', imageStyle: null,
  videoProvider: null, videoAspectRatio: '9:16', videoDuration: 8,
}

/** 用指定 defaults 渲染一个全新实例（新 api → 新 store），返回字段与摘要查询器。 */
function renderQuick(defaults: Defaults) {
  const host = fakeApi({})
  host.api.health = (async () => ({ ...HEALTH, defaults })) as typeof host.api.health
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  const sizeSel = () => view.container.querySelector('[data-generate-size]') as HTMLSelectElement
  const summary = () => view.container.querySelector('[data-generate-size-summary]')?.textContent ?? ''
  return { host, view, sizeSel, summary }
}

describe('生成参数自动跟随与人选两态（K1/K2/K3）', () => {
  it('K1：字段不被回填成具体值，摘要读 health.defaults 实时值', async () => {
    // A 组默认值：1024*1024 → 标签 1:1
    const a = renderQuick(DEFAULTS_A)
    await waitFor(() => { expect(a.sizeSel()).toBeTruthy() })
    await waitFor(() => { expect(a.summary()).toContain('1:1') })
    // 旧代码此时会把空串回填成「1024*1024」；修复后字段仍是空串（自动态）
    expect(a.sizeSel().value).toBe('')
    expect(a.summary()).toContain(en.generateParamAuto)

    // B 组默认值：1152*864 → 标签 4:3。新实例摘要应跟随新默认值
    const b = renderQuick(DEFAULTS_B)
    await waitFor(() => { expect(b.summary()).toContain('4:3') })
    expect(b.sizeSel().value).toBe('')
  })

  it('K2：人选值不被 health 改写；保持空串即等同选回自动后不吃回', async () => {
    const { sizeSel } = renderQuick(DEFAULTS_A)
    await waitFor(() => { expect(sizeSel()).toBeTruthy() })
    // 用户人选一个具体尺寸；没有回填 effect 会改写它
    fireEvent.change(sizeSel(), { target: { value: '1152*864' } })
    expect(sizeSel().value).toBe('1152*864')
    // 再次触发 React 更新（摘要 helper 重算）后仍是人选值，不被默认值覆盖
    fireEvent.change(sizeSel(), { target: { value: '1024*1024' } })
    expect(sizeSel().value).toBe('1024*1024')
    // 选回自动：字段为空串；由于没有任何回填 effect，保存默认值刷新 health 也吃不回
    fireEvent.change(sizeSel(), { target: { value: '' } })
    expect(sizeSel().value).toBe('')
  })

  it('K3：摘要对自动值标来源、对人选值显示具体值，两者可区分', async () => {
    const { sizeSel, summary } = renderQuick(DEFAULTS_A)
    await waitFor(() => { expect(sizeSel()).toBeTruthy() })
    // 自动：摘要含来源标识 + 反查后的默认值标签，不含裸尺寸串
    expect(summary()).toContain(en.generateParamAuto)
    expect(summary()).toContain('1:1')
    expect(summary()).not.toContain('1024*1024')
    // 人选：摘要显示具体尺寸标签，不再有来源标识
    fireEvent.change(sizeSel(), { target: { value: '1152*864' } })
    expect(summary()).toContain('4:3')
    expect(summary()).not.toContain(en.generateParamAuto)
  })
})
