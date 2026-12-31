// @vitest-environment jsdom
/**
 * 统一视觉主题层的契约：把连接弹层的白卡片 / 胶囊 tab / 描边输入框 / 黑底主按钮
 * 推广到工作台、画布与引导层，且不能破坏既有设计系统样式表。
 *
 * Gate 关注三件事：
 * 1. 样式表按 id 幂等注入、热替换后能按版本自愈（与 workbench-style 同一机制）；
 * 2. 关键控件都有覆盖规则，且 CSS 字符串里没有会提前终止模板字符串的反引号；
 * 3. 三个界面入口都真的挂载了它，且主题层排在宿主样式表之后（能覆盖原规则）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, renderHook } from '@testing-library/react'
import {
  MODERN_THEME_STYLE, MODERN_THEME_STYLE_ID, MODERN_THEME_VERSION, useModernTheme,
} from '../src/client/modern-theme.ts'
import { WORKBENCH_STYLE, WORKBENCH_STYLE_ID } from '../src/client/workbench-style.ts'
import { Workbench } from '../src/client/Workbench.tsx'
import { GuideOverlay } from '../src/client/screens/GuideOverlay.tsx'
import { zh, type GuideLocaleKey } from '../src/client/screens/guide-locales.ts'
import { clientProps, fakeApi, render } from './client-fake-api.ts'

const sheet = (): HTMLStyleElement => document.getElementById(MODERN_THEME_STYLE_ID) as HTMLStyleElement

/** 主题层必须排在宿主表之后，否则同特异性规则会被原表压回去。 */
function expectAfterHost(): void {
  const styles = [...document.head.querySelectorAll('style')]
  const hostIndex = styles.findIndex(node => node.id === WORKBENCH_STYLE_ID)
  const themeIndex = styles.findIndex(node => node.id === MODERN_THEME_STYLE_ID)
  expect(hostIndex).toBeGreaterThan(-1)
  expect(themeIndex).toBeGreaterThan(hostIndex)
}

afterEach(() => {
  cleanup()
  document.head.querySelectorAll(`#${MODERN_THEME_STYLE_ID}`).forEach(node => { node.remove() })
})

describe('modern theme stylesheet injection', () => {
  it('injects the current sheet and stamps its version', () => {
    renderHook(() => useModernTheme())
    expect(document.head.querySelectorAll(`#${MODERN_THEME_STYLE_ID}`)).toHaveLength(1)
    expect(sheet().textContent).toBe(MODERN_THEME_STYLE)
    expect(sheet().dataset.version).toBe(MODERN_THEME_VERSION)
  })

  it('reuses one node across repeated mounts', () => {
    const first = renderHook(() => useModernTheme())
    const node = sheet()
    renderHook(() => useModernTheme())
    expect(document.head.querySelectorAll(`#${MODERN_THEME_STYLE_ID}`)).toHaveLength(1)
    expect(sheet()).toBe(node)
    first.unmount()
  })

  it('rewrites a sheet left behind by a previous module version', () => {
    const stale = document.createElement('style')
    stale.id = MODERN_THEME_STYLE_ID
    stale.textContent = '.iv{--iv-fs-root:9px}'
    stale.dataset.version = 'previous'
    document.head.append(stale)

    renderHook(() => useModernTheme())

    expect(document.head.querySelectorAll(`#${MODERN_THEME_STYLE_ID}`)).toHaveLength(1)
    expect(sheet()).toBe(stale)
    expect(sheet().textContent).toBe(MODERN_THEME_STYLE)
    expect(sheet().dataset.version).toBe(MODERN_THEME_VERSION)
  })
})

describe('modern theme coverage', () => {
  it('has no backticks in the CSS string', () => {
    expect(MODERN_THEME_STYLE).not.toContain('`')
  })

  it('covers fonts, tabs, buttons, inputs and the guide layer', () => {
    for (const selector of [
      '--iv-fs-root:13px',
      '--iv-acc:var(--dsw-alias-button-info-fill,#4176e6)',
      '.iv .iv-modes{',
      '.iv .iv-tabs',
      '.iv .iv-quick-tabs .iv-btn--acc',
      '.iv .iv-btn{',
      '.iv .iv-btn--acc',
      '.iv .iv-input,.iv .iv-select{',
      '.iv textarea.iv-input',
      '.iv .iv-pane{',
      '.ivg-mask .ivg-btn{',
      '.ivg-mask .ivg-select',
    ]) {
      expect(MODERN_THEME_STYLE, `缺少覆盖规则 ${selector}`).toContain(selector)
    }
  })

  it('强调色两层语义：交互用品牌蓝，提交按钮保持近黑（2026-12-17）', () => {
    // --iv-acc 走 Harness info 蓝令牌，品牌色不再只存在于 22px 的 logo 里。
    expect(MODERN_THEME_STYLE).toContain('--iv-acc:var(--dsw-alias-button-info-fill,#4176e6)')
    // 生成/导出这类提交动作仍用近黑，与蓝色交互形成视觉重量分层。
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-btn--acc,.iv .iv-btn--acc:hover:not(:disabled){background:var(--iv-solid)')
    // acc-soft 铺在空态图标底/hover 背景，必须保持中性灰，染蓝会把整页染花；
    // 模块图标底改用局部淡彩，不污染该令牌。
    expect(MODERN_THEME_STYLE).toContain('--iv-acc-soft:color-mix(in srgb,var(--iv-tx) 6%,transparent)')
  })

  it('模块图标按功能族着语义色，发布为唯一暖色锚点（2026-12-30）', () => {
    const rules = MODERN_THEME_STYLE.split('\n')
    expect(rules.find(line => line.startsWith('.iv .iv-pane-tile{')))
      .toContain('color:var(--iv-acc-text);background:color-mix(in srgb,var(--iv-acc) 12%,transparent)')
    const okRule = rules.find(line => line.includes('.iv-pane-tile') && line.includes('color:var(--iv-ok-text);background:var(--iv-ok-soft)'))
    expect(okRule).toBeDefined()
    for (const pane of ['paneAssets', 'paneResources', 'paneTasks']) {
      expect(okRule).toContain(`data-workbench-pane="${pane}"`)
    }
    const warnRule = rules.find(line => line.includes('.iv-pane-tile') && line.includes('color:var(--iv-warn-text);background:var(--iv-warn-soft)'))
    expect(warnRule).toBeDefined()
    for (const pane of ['paneSkills', 'panePromptLibrary', 'paneHealth', 'paneDiagnostics']) {
      expect(warnRule).toContain(`data-workbench-pane="${pane}"`)
    }
    const publishRule = rules.find(line => line.includes('.iv-pane-tile') && line.includes('color:var(--iv-danger-text);background:var(--iv-danger-soft)'))
    expect(publishRule).toBeDefined()
    for (const pane of ['panePublish', 'panePublishMain']) {
      expect(publishRule).toContain(`data-workbench-pane="${pane}"`)
    }
  })

  it('五个顶层模式页签：独立托盘 + 功能色图标徽章 + 选中态彩底与底线（2026-12-31）', () => {
    const rules = MODERN_THEME_STYLE.split('\n')
    const tray = rules.find(line => line.startsWith('.iv .iv-modes{'))
    expect(tray).toContain('border-radius:11px')
    expect(tray).toContain('background:color-mix(in srgb,var(--iv-tx) 4%,var(--iv-panel))')
    const badge = rules.find(line => line.includes('.iv .iv-modes .iv-modes-btn .iv-ico{'))
    expect(badge).toContain('width:22px;height:22px;padding:3px;border-radius:6px')
    expect(badge).toContain('background:color-mix(in srgb,var(--iv-mode-color) 11%,transparent)')
    const modeColors: Record<string, string> = {
      quick: '--iv-acc',
      script: '--iv-ok',
      workflow: '--iv-tx2',
      timeline: '--iv-warn',
      publish: '--iv-danger',
    }
    for (const [mode, color] of Object.entries(modeColors)) {
      const rule = rules.find(line => line.includes(`.iv-modes-btn[data-mode="${mode}"]{`))
      expect(rule, `缺少 ${mode} 模式配色`).toContain(`--iv-mode-color:var(${color})`)
    }
    const active = rules.find(line => line.includes('.iv .iv-modes .iv-modes-btn.on{'))
    expect(active).toContain('background:color-mix(in srgb,var(--iv-mode-color) 10%,var(--iv-panel))')
    expect(active).toContain('border-color:color-mix(in srgb,var(--iv-mode-color) 32%,var(--iv-line))')
    const bar = rules.find(line => line.includes('.iv .iv-modes .iv-modes-btn.on::after{'))
    expect(bar).toContain('background:var(--iv-mode-color)')
    // 窄档容器查询必须提到新选择器层级，否则弯窄时左右内边距压不回去
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-modes .iv-modes-btn{padding:0 10px}')
  })

  it('分镜提示词区：模型行紧贴输入框，下一组提示词留间隔，字段不被 flex-basis 撑高', () => {
    // 纵向 flex 下 .iv-sb-field 的 flex:1 1 150px 会落在高度轴上，把提示词 label 拉高，
    // textarea 下方的空白会一路把模型行顶远；必须局部复位为内容高度。
    expect(WORKBENCH_STYLE).toContain('.iv-shot-prompt-main>.iv-sb-field{flex:0 0 auto}')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-shot-prompt-main>.iv-sb-field{flex:0 0 auto}')
    // 输入框 → 模型行用紧凑间距；模型行 → 下一组提示词另加间隔，形成视觉分组
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-shot-prompt-main{display:flex;flex-direction:column;gap:4px;min-width:0}')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-shot-prompt-main>.iv-shot-tool-row+.iv-sb-field{margin-top:8px}')
    // 通用 textarea 的 84px 最小高度会在两行提示词内部留空，分镜区要收窄
    const baseTextarea = MODERN_THEME_STYLE.indexOf('.iv .iv-textarea,.iv textarea.iv-input{')
    const shotTextarea = MODERN_THEME_STYLE.indexOf('.iv .iv-shot-prompt-main textarea.iv-input{min-height:56px}')
    expect(shotTextarea).toBeGreaterThan(baseTextarea)
  })

  it('运行中的节点整卡给信号：描边呼吸 + 头部转强调色（2026-11-29）', () => {
    // 原来只有一个 7px 圆点在脉冲，画布缩到 76% 时看不出哪个节点在跑
    expect(WORKBENCH_STYLE).toContain('.iv-node[data-workflow-node-run-status=running]{border-color:var(--iv-acc)')
    expect(WORKBENCH_STYLE).toContain('@keyframes iv-node-running')
    expect(WORKBENCH_STYLE).toContain('.iv-node[data-workflow-node-run-status=running] .iv-node-head{background:color-mix(in srgb,var(--iv-acc) 20%')
    // 主题层后注入，基础阴影会盖掉画布的描边，必须同样按运行态补一条
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-node[data-workflow-node-run-status=running]{box-shadow')
    // 减少动效偏好下仍有颜色区分（只是不呼吸）
    expect(WORKBENCH_STYLE).toContain('@media (prefers-reduced-motion:reduce){.iv-node[data-workflow-node-run-status=running]{animation:none}}')
  })

  it('进行中按钮不被主题层 disabled 透明度吃掉（级联特异性必须压过 .iv .iv-btn:disabled）', () => {
    // 真机 check:emphasis 抓到的回归：基础表 .iv-btn--acc.iv-btn--busy{opacity:1} 是 0,2,0，
    // 主题层 .iv .iv-btn:disabled{opacity:.55} 是 0,2,1，实测 busy 按钮被压成 0.55 —— 看着像"坏了"。
    // 主题层自己的 busy 覆盖必须显式带 opacity:1（0,3,0）才能赢回。字符串契约钉住这条级联。
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-btn:disabled{opacity:.55}')
    const busyRule = '.iv .iv-btn--acc.iv-btn--busy,.iv .iv-btn--acc.iv-btn--lg.iv-btn--busy{'
    const at = MODERN_THEME_STYLE.indexOf(busyRule)
    expect(at, '主题层缺少 busy 覆盖规则').toBeGreaterThan(-1)
    const body = MODERN_THEME_STYLE.slice(at, MODERN_THEME_STYLE.indexOf('}', at))
    expect(body).toContain('opacity:1')
  })

  it('生图/生视频按钮的 hover 与静止态不同（鼠标移上有明确反馈）', () => {
    // primary（生成分镜脚本）与 soft（一键生图/生视频、逐镜生成）都要有独立 hover 规则
    for (const variant of ['primary', 'soft']) {
      const base = `.iv .iv-btn--action--${variant}{`
      const hover = `.iv .iv-btn--action--${variant}:hover:not(:disabled){`
      expect(MODERN_THEME_STYLE, `缺少静止态 ${base}`).toContain(base)
      const hoverAt = MODERN_THEME_STYLE.indexOf(hover)
      expect(hoverAt, `缺少 hover 规则 ${hover}`).toBeGreaterThan(-1)
      // hover 规则体里要有真实的视觉变化，不能与静止态一样只有背景色声明
      const hoverBody = MODERN_THEME_STYLE.slice(hoverAt, MODERN_THEME_STYLE.indexOf('}', hoverAt))
      expect(hoverBody).toMatch(/box-shadow|transform|background:var\(--iv-solid-hover\)|border-color:var\(--iv-acc\)/)
    }
    // 按下要有回落反馈，且尊重减少动效偏好
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-btn--action:active:not(:disabled){')
    expect(MODERN_THEME_STYLE).toContain('prefers-reduced-motion:reduce')
  })

  it('快速创作 v1.2：新结构必须有样式，旧 module 分隔线不能漏到 quick 容器', () => {
    for (const rule of [
      '.iv .iv-pane--compact{',
      '.iv .iv-create-tabs .iv-btn.iv-btn--acc{',
      '.iv .iv-qc-field{',
      '.iv .iv-ref-grid{',
      '.iv .iv-ref-cell--base{',
      '.iv .iv-advanced-head::-webkit-details-marker{',
      '.iv .iv-gen-separator{',
      '.iv .iv-modules--quick,.iv .iv-module--quick{padding-top:0;border-top:0;gap:0}',
    ]) {
      expect(MODERN_THEME_STYLE, `缺少快速创作规则 ${rule}`).toContain(rule)
    }
    // 添加入口是 RefPickField：必须把触发按钮撑成网格单元，否则仍是 26px 小胶囊
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-ref-add-cell .iv-pick>.iv-btn{')
    // 网格列宽必须有上限，否则宽面板里每个缩略图被拉成 280px 的大黑块
    expect(MODERN_THEME_STYLE).toContain('grid-template-columns:repeat(auto-fill,minmax(88px,120px))')
    // 折叠箭头与网格过渡都要尊重减少动效偏好
    expect(MODERN_THEME_STYLE).toContain('prefers-reduced-motion:reduce){.iv .iv-ref-cell')
  })

  it('次级入口是带图标的胶囊切换，字段说明不横向铺满（2026-11-26）', () => {
    // 内容生产 / 提取提示词：整组一个胶囊底，激活项浮起，图标继承文字色（激活变强调色）
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-quick-tabs--minor{display:flex;align-items:center')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-quick-tabs--minor .iv-btn .iv-ico{flex:none;margin-right:var(--iv-sp-1)')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-quick-tabs--minor .iv-btn.is-active .iv-ico')
    // 字段说明按内容宽度收口：1000px 宽面板里不该拉成一条横幅
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-qc-field>.iv-qc-field-hint{align-self:flex-start;max-width:56ch')
  })

  it('预览舞台定高、媒体 100%/contain 收进框内，不再被裁成上半截（2026-11-29）', () => {
    // 固定 96×96 + cover 会把横图两侧、竖图上下各裁掉一截，只剩中间一块
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-last-result-media{width:auto;height:auto;max-width:min(200px,100%);max-height:160px;object-fit:contain')
    // 舞台与媒体都写 height:auto 时，竖屏产物的自身高度会超过舞台，overflow:hidden 正好裁掉下半截。
    // 舞台必须有确定高度，媒体才谈得上 100% + contain。
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-dock .iv-dock-preview{height:clamp(180px,30vh,380px);min-height:0;max-height:none}')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-dock .iv-dock-preview img,.iv .iv-dock .iv-dock-preview video{width:100%;height:100%;max-width:100%;max-height:100%;object-fit:contain}')
    // 双击放大态必须解除上面那套上限，否则放大后反而更小
    // 选择器必须和上面 clamp() 那条同权重（.iv .iv-dock .iv-dock-preview），
    // 否则 height 仍是 clamp 值，放大态只剩一条黑长条。
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-dock .iv-dock-preview--expanded{height:auto;min-height:0;max-height:none}')
  })

  it('节目监视器按容器等比缩放，不再把 16:9 素材裁成上半截（2026-11-29）', () => {
    // grid 的 auto 行让媒体 max-height:100% 落空：宽度被 max-width 卡住后高度按
    // 16:9 撑开，超过监视器 max-height 的部分被 overflow:hidden 裁掉。改 flex + 双向上限。
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-pane[data-workbench-pane="paneTimeline"] .iv-monitor{flex:1 1 auto;min-height:140px;max-height:clamp(160px,calc(100dvh - 520px),420px);display:flex')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-monitor img,.iv .iv-monitor video{max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain}')
  })

  it('片段文字按底色取色，淡入淡出数值不再被原生 spinner 吃掉（2026-11-29）', () => {
    // 浅色片段底上写死白字 = 几乎看不见；白字只在有缩略蒙层时保留
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-clip-top{position:relative;z-index:1;color:var(--iv-tx)')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-clip:has(.iv-clip-thumb-wrap) .iv-clip-top{color:#fff')
    // .iv .iv-input 的 36px 高度/12px 内边距会覆盖轨头的 compact 规则，必须在这里用更高 specificity 压回去
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-t-fade .iv-input{width:32px;height:18px;padding:0 2px')
    expect(MODERN_THEME_STYLE).toContain('appearance:textfield;-webkit-appearance:textfield')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-t-head .micro,.iv .iv-ruler b{color:var(--iv-tx)}')
  })

  it('视频槽位（首帧/尾帧/参考视频）给足缩略图尺寸，不被徽章胶囊压扁（2026-11-26）', () => {
    // .iv-chip 是 19px 高的徽章胶囊；槽位直接复用它会把缩略图压成一条横杠
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-slot-row .iv-chip{height:auto;max-width:min(440px,100%)')
    // 缩略图给到 64×40 并按 contain 完整展示，避免竖图被裁
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-slot-row .iv-ref-thumb{width:64px;height:40px;flex:none')
    expect(MODERN_THEME_STYLE).toContain('object-fit:contain;background:var(--iv-monitor)}')
    // 文件名给足宽度，否则只剩前几位时间戳
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-slot-row .iv-ellipsis{max-width:220px')
  })

  it('keeps every selector scoped to the plugin (no bare global overrides)', () => {
    // 每条规则独占一行；只取含选择器的行，跳过根块的属性行与 @media 包裹行。
    const rules = MODERN_THEME_STYLE
      .split('\n')
      .map(line => line.trim())
      .filter(line => line.includes('{') && !line.startsWith('@'))
    expect(rules.length).toBeGreaterThan(30)
    for (const rule of rules) {
      expect(/^\.iv[\s{]|^\.ivg-mask[\s{]/.test(rule), `未限定作用域: ${rule}`).toBe(true)
    }
  })
})

describe('modern theme mounting', () => {
  it('Workbench mounts the theme after the workbench stylesheet', () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    expect(view.container.querySelector('.iv')).toBeTruthy()
    expect(sheet().textContent).toBe(MODERN_THEME_STYLE)
    expectAfterHost()
  })

  it('GuideOverlay mounts the theme even without the workbench shell', () => {
    render(
      <GuideOverlay
        t={(key: GuideLocaleKey) => zh[key]}
        ffmpeg={{ ok: true }}
        outputsDir="/tmp/outputs"
        models={[]}
        onOpenConnect={vi.fn()}
        onDone={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )
    expect(document.querySelector('.ivg-mask')).toBeTruthy()
    expect(sheet().textContent).toBe(MODERN_THEME_STYLE)
  })
})
