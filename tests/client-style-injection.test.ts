// @vitest-environment jsdom
/**
 * The injected stylesheet must never outlive its module.
 *
 * The host keeps document-level `<style>` nodes across plugin module reloads, so a
 * "skip when the id already exists" guard leaves the *previous* version's rules in
 * place while the new JSX renders — markup and CSS come from different revisions
 * and the layout garbles (labels on the same line as their controls, rows overlapping).
 * The hook therefore always reconciles the sheet with the version it ships.
 */
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { WORKBENCH_STYLE, WORKBENCH_STYLE_ID, WORKBENCH_STYLE_VERSION, useWorkbenchStyle } from '../src/client/workbench-style.ts'

const sheet = (): HTMLStyleElement => document.getElementById(WORKBENCH_STYLE_ID) as HTMLStyleElement

afterEach(() => {
  cleanup()
  document.head.querySelectorAll(`#${WORKBENCH_STYLE_ID}`).forEach(node => { node.remove() })
})

describe('workbench stylesheet injection', () => {
  it('injects the current sheet and stamps its version', () => {
    renderHook(() => useWorkbenchStyle())
    expect(document.head.querySelectorAll(`#${WORKBENCH_STYLE_ID}`)).toHaveLength(1)
    expect(sheet().textContent).toBe(WORKBENCH_STYLE)
    expect(sheet().dataset.version).toBe(WORKBENCH_STYLE_VERSION)
  })

  it('rewrites a sheet left behind by a previous module version', () => {
    const stale = document.createElement('style')
    stale.id = WORKBENCH_STYLE_ID
    stale.textContent = '.iv{--iv-panel:transparent}'
    stale.dataset.version = 'previous'
    document.head.append(stale)

    renderHook(() => useWorkbenchStyle())

    // 复用同一个节点（不叠加第二张表），内容与版本戳都被换成当前这份。
    expect(document.head.querySelectorAll(`#${WORKBENCH_STYLE_ID}`)).toHaveLength(1)
    expect(sheet()).toBe(stale)
    expect(sheet().textContent).toBe(WORKBENCH_STYLE)
    expect(sheet().dataset.version).toBe(WORKBENCH_STYLE_VERSION)
  })

  it('keeps the surface tokens opaque so overlays cannot read through', () => {
    // 层叠面板用透明叠色兜底时，浮层下的文字会透出来；这里锁住"面板取层级令牌"。
    expect(WORKBENCH_STYLE).toContain('--iv-panel:var(--dsw-alias-bg-layer-1')
    expect(WORKBENCH_STYLE).toContain('--iv-surface:color-mix(in srgb,var(--iv-panel)')
    expect(WORKBENCH_STYLE).not.toContain('--dsw-alias-bg-l1')
  })

  it('样式表里不得出现反引号（会提前终止模板字符串，直接编译失败）', () => {
    // 踩过三次：在 CSS 注释里写 Markdown 反引号（如 `T8`）会终止 WORKBENCH_STYLE 模板字符串，
    // 报 "Expected ';' but found ..."，而且报错位置指向注释本身，很难一眼看出。
    // 样式表是纯 CSS + 注释，本就不该出现反引号。
    expect(WORKBENCH_STYLE).not.toContain('`')
  })

  it('折叠面板的子项和间距都强约束到 0（内联 max-height 与主题 gap 不能留空白）', () => {
    // VirtualList 的 ul 带内联 max-height:240px，主题层 pane gap 是 14px；
    // 普通声明压不住，素材库折叠后比技能库高二百多像素。
    expect(WORKBENCH_STYLE).toContain('.iv-pane--folded{overflow:hidden;gap:0 !important}')
    const folded = WORKBENCH_STYLE.match(/\.iv-pane--folded > \.iv-pane-head ~ \*\{([^}]*)\}/)
    expect(folded).not.toBeNull()
    const body = folded?.[1] ?? ''
    expect(body).toContain('height:0 !important')
    expect(body).toContain('max-height:0 !important')
  })

  it('窄容器只收窄节点库、不隐藏功能名（默认不最小化，折叠交给手动开关）', () => {
    const block = WORKBENCH_STYLE.match(/@container iv-canvas \(max-width:880px\)\{([\s\S]*?)\n\}/)
    expect(block).not.toBeNull()
    const body = block?.[1] ?? ''
    expect(body).toContain('width:132px')
    // 旧的"隐藏名称 + 收成 40px 图标条"规则不得回归
    expect(body).not.toContain('width:40px')
    expect(body).not.toMatch(/\.iv-wf-lib-item-name\{display:none\}/)
    // 手动折叠仍由显式状态控制，不能被容器查询顶掉
    expect(WORKBENCH_STYLE).toContain('[data-workflow-library-collapsed=true] .iv-wf-lib-item-name,')
  })

  it('根容器 .iv 自己撑满宽度（否则宿主 flex 包装会把它收缩成一条竖线）', () => {
    // 回归：宿主把 tab 内容挂进 display:flex;column 的容器，中间包装是 display:contents，
    // 于是 .iv 成为 flex item。只写 height:100% 时宽度会被收缩到内容最小宽（实测 8px），
    // 表现为"插件打不开/一片空白"。必须显式 width:100% + min-width:0。
    // 另一种误伤：`.iv,.iv ::-webkit-scrollbar{width:8px}` 这种分组选择器会把根元素
    // 也设成 8px（滚动条尺寸）。滚动条规则必须只命中伪元素（.iv::-webkit-scrollbar）。
    expect(WORKBENCH_STYLE).not.toMatch(/\.iv\s*,\s*\.iv\s+::?-webkit-scrollbar/)
    expect(WORKBENCH_STYLE).toContain('.iv::-webkit-scrollbar')
    const rootRule = WORKBENCH_STYLE.match(/\.iv\{([^}]*)\}/)
    expect(rootRule).not.toBeNull()
    const body = rootRule?.[1] ?? ''
    expect(body).toContain('width:100%')
    expect(body).toContain('min-width:0')
    expect(body).toContain('height:100%')
  })
})
