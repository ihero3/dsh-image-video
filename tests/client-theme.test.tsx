// @vitest-environment jsdom
/**
 * B7 主题与响应式：明暗两套主题通过宿主变量（`--dsw-alias-*`）取得，不写死颜色；
 * 窄窗（<=768px）有一套紧凑排版规则。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, clientProps, fakeApi, render } from './client-fake-api.ts'
import { WORKBENCH_STYLE_ID } from '../src/client/workbench-style.ts'
import { MODERN_THEME_STYLE_ID } from '../src/client/modern-theme.ts'
import { Workbench } from '../src/client/Workbench.tsx'

afterEach(cleanup)

describe('B7 theme and responsive', () => {
  it('delegates text/theme color to host variables rather than hardcoding', () => {
    const host = fakeApi()
    render(<Workbench {...clientProps({ api: host.api })} />)
    const style = document.getElementById(WORKBENCH_STYLE_ID)
    expect(style).toBeTruthy()
    const css = style!.textContent ?? ''
    // 关键文字色 --iv-tx 由宿主变量 --dsw-alias-label-primary 提供，取不到再退到 currentColor
    expect(css).toContain('--iv-tx:var(--dsw-alias-label-primary')
    // 主体背景/边框同理走宿主别名变量（保证深浅两套主题都能套）
    expect(css).toContain('--dsw-alias-bg-layer-1')
  })

  it('drives the 768px compact layout from the panel container, not the viewport (L4)', () => {
    const host = fakeApi()
    render(<Workbench {...clientProps({ api: host.api })} />)
    const css = document.getElementById(WORKBENCH_STYLE_ID)!.textContent ?? ''
    const themeCss = document.getElementById(MODERN_THEME_STYLE_ID)!.textContent ?? ''
    // 紧凑排版规则走 @container iv-panel：右栏被拖窄到 320px 时也要生效
    expect(css).toContain('@container iv-panel (max-width:768px)')
    expect(themeCss).toContain('@container iv-panel (max-width:768px)')
    expect(themeCss).toContain('@container iv-panel (max-width:520px)')
    // 反向证明：工作台样式表不再有整窗 768px 断点（视口宽而面板窄时不触发的旧缺陷）
    expect(css).not.toContain('@media (max-width:768px)')
    expect(themeCss).not.toContain('@media (max-width:768px)')
    // B7 那条曾命中 .iv 自身——容器查询命中不了容器本身，必须已移除
    const block = css.slice(css.indexOf('@container iv-panel (max-width:768px)'))
    expect(block.slice(0, 400)).not.toMatch(/\.iv\{/)
    // 引导层是全屏弹层（非 .iv 后代），仍按视口断点——这条是刻意保留
    expect(themeCss).toContain('@media (max-width:520px)')
  })
})
