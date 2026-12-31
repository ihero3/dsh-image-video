// @vitest-environment jsdom
/**
 * 设计系统契约（Round 6 / R6-0）。
 *
 * 目的不是"再测一遍业务"，而是把**设计语言的形状**钉住，防止后续打磨时无意识破坏：
 * - 图标：24 视窗 / 1.8 描边 / 圆角线帽 / fill=none / aria-hidden，且每个名字都真有图形；
 * - 令牌：基础面色与文字色必须在样式表里定义（否则 `var()` 会静默退化成透明）；
 * - 结构：`.iv-pane` 不得嵌套（嵌套会得到双边框、双内边距）。
 *
 * 只断言**当前已成立**的事实。目标是"改完才成立"的契约放在文件末尾用 `it.todo` 占位，
 * 由对应批次启用（写早了会当场把 gate 弄红，反而逼人删测试）。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { BrandMark, ICON_NAMES, Icon } from '../src/client/icons.tsx'
import { WORKBENCH_STYLE } from '../src/client/workbench-style.ts'
import { AUTH_STYLE } from '../src/client/auth-style.ts'
import { MODERN_THEME_STYLE } from '../src/client/modern-theme.ts'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { cleanup, clientProps, fakeApi, openCreateTab, render } from './client-fake-api.ts'

afterEach(cleanup)

/**
 * 面板骨架契约：标题必须在内容之前，子区块不得抢在标题前，且不再有 `.iv-pane-body` 这层空壳。
 *
 * 只对"有 `.iv-pane-head` 的 pane"生效——quick 页是 hero 布局，本来就没有 head。
 */
function assertPaneSkeleton(container: HTMLElement): number {
  const panes = [...container.querySelectorAll('.iv-pane')]
  expect(panes.length).toBeGreaterThan(0)
  let checked = 0

  for (const pane of panes) {
    const children = [...pane.children]
    const headIndex = children.findIndex(el => el.classList.contains('iv-pane-head'))
    if (headIndex === -1) continue
    checked += 1
    const name = pane.getAttribute('data-workbench-pane') ?? '(未命名 pane)'

    // 1) head 必须是第一个可渲染子元素
    expect(headIndex, `${name}: 首个可渲染子元素不是 .iv-pane-head`).toBe(0)

    // 2) 子区块只能出现在 head 之后
    const subIndexes = children
      .map((el, index) => (el.classList.contains('iv-sub') ? index : -1))
      .filter(index => index !== -1)
    for (const index of subIndexes) {
      expect(index, `${name}: .iv-sub 出现在 pane-head 之前`).toBeGreaterThan(headIndex)
    }
  }

  // 3) `.iv-pane-body` 已删除（它与 .iv-pane 声明相同，是纯冗余层）
  expect(container.querySelector('.iv-pane-body')).toBeNull()
  return checked
}

describe('图标风格契约', () => {
  it('每个 IconName 都渲染出符合规范的 svg', () => {
    const view = render(
      <div>
        {ICON_NAMES.map(name => <Icon key={name} name={name} />)}
      </div>,
    )
    const svgs = [...view.container.querySelectorAll('svg')]
    expect(svgs).toHaveLength(ICON_NAMES.length)

    for (const [index, svg] of svgs.entries()) {
      const name = ICON_NAMES[index]!
      // 视窗与描边：全套共用一个网格，混入异风格图标会在这里被拦住
      expect(svg.getAttribute('viewBox'), `${name}: viewBox`).toBe('0 0 24 24')
      expect(svg.getAttribute('stroke-width'), `${name}: stroke-width`).toBe('1.8')
      expect(svg.getAttribute('stroke-linecap'), `${name}: linecap`).toBe('round')
      expect(svg.getAttribute('stroke-linejoin'), `${name}: linejoin`).toBe('round')
      expect(svg.getAttribute('stroke'), `${name}: stroke`).toBe('currentColor')
      // 描边图标不填充：填充会把 1.8 描边的细节糊掉
      expect(svg.getAttribute('fill'), `${name}: fill`).toBe('none')
      // 装饰图标对辅助技术隐藏，语义由宿主按钮的 aria-label 承担
      expect(svg.getAttribute('aria-hidden'), `${name}: aria-hidden`).toBe('true')
      expect(svg.getAttribute('focusable'), `${name}: focusable`).toBe('false')
      // 名字进了表就必须真有图形（path 或 SHAPES 的多个元素）
      expect(svg.children.length, `${name}: 空图形`).toBeGreaterThan(0)
    }
  })

  it('品牌标是石墨灰底 + 三根白条 + 产品蓝三角的 24 网格标', () => {
    const view = render(<BrandMark />)
    const svg = view.container.querySelector('svg')!
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(svg.getAttribute('width')).toBe('22')
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    // 品牌标自带配色，不参与描边体系
    expect(svg.getAttribute('stroke')).toBeNull()
    // 底 + 三根白条
    expect(svg.querySelectorAll('rect')).toHaveLength(4)
    expect(svg.querySelector('rect')!.getAttribute('fill')).toBe('#31363D')
    expect(svg.querySelector('path')!.getAttribute('fill')).toBe('#2F6FED')
  })

  it('默认尺寸 14px，与 11–12px 正文搭配', () => {
    const view = render(<Icon name="film" />)
    const svg = view.container.querySelector('svg')!
    expect(svg.getAttribute('width')).toBe('14')
    expect(svg.getAttribute('height')).toBe('14')
  })
})

describe('设计令牌契约', () => {
  const REQUIRED = [
    '--iv-panel', '--iv-panel-2', '--iv-panel-3', '--iv-surface',
    '--iv-line', '--iv-line-2',
    '--iv-tx', '--iv-tx2', '--iv-tx3',
    '--iv-acc', '--iv-acc-soft', '--iv-on-acc',
    '--iv-ok', '--iv-warn', '--iv-danger',
    '--iv-ok-soft', '--iv-warn-soft', '--iv-danger-soft',
    '--iv-monitor', '--iv-r', '--iv-mono',
  ]

  it('基础面色 / 文字色 / 语义色都在 .iv 作用域内定义', () => {
    for (const token of REQUIRED) {
      // 必须是"定义"（`--iv-x:`）而不是"使用"（`var(--iv-x)`）
      expect(WORKBENCH_STYLE.includes(`${token}:`), `缺少令牌定义 ${token}`).toBe(true)
    }
  })

  it('视频监视器恒深，不跟随主题', () => {
    // 监视器用固定深色字面量；一旦有人把它改成 host 令牌，调色判断会被界面底色干扰
    expect(WORKBENCH_STYLE).toMatch(/--iv-monitor:\s*#0a0b0d/)
  })
})

describe('结构契约', () => {
  it('.iv-pane 不嵌套（嵌套会得到双边框 / 双内边距）', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    // 等到工作台真正挂载完（避免在空容器上做"没有嵌套"的空断言）
    expect(view.container.querySelector('.iv')).toBeTruthy()

    const panes = [...view.container.querySelectorAll('.iv-pane')]
    expect(panes.length).toBeGreaterThan(0)
    expect(view.container.querySelectorAll('.iv-pane .iv-pane')).toHaveLength(0)
  })

  /**
   * 顶栏 `.iv-top` 是窗口拖拽区（`-webkit-app-region:drag`）。Electron 的 drag region
   * 按**几何区域**判定、不看 z-index，所以铺到顶栏的浮层若不声明 no-drag，浮层里的
   * 按钮点了会被系统当成"拖窗口"——模型详情弹窗的关闭按钮就这么失效过。
   * 新增铺满视口的浮层时，记得加进这份清单并给它 no-drag。
   */
  it('铺到顶栏的浮层整层 no-drag（否则按钮点不动）', () => {
    const fullScreenOverlays = [
      '.iv-details-mask',
      '.iv-help-mask',
      '.iv-preview-backdrop',
      '.iv-dock-preview--expanded',
      '.iv-workflow--max',
    ]
    // 按规则块切分：选择器里出现该类名、且同一块内声明了 no-drag 才算数
    const declaresNoDrag = (css: string, selector: string): boolean =>
      css.split('}').some(block => block.includes(selector) && block.includes('-webkit-app-region:no-drag'))

    for (const selector of fullScreenOverlays) {
      expect(declaresNoDrag(WORKBENCH_STYLE, selector), `${selector} 缺少 -webkit-app-region:no-drag`)
        .toBe(true)
    }
    expect(declaresNoDrag(AUTH_STYLE, '.iva-backdrop'), '连接弹层遮罩缺少 no-drag').toBe(true)
  })
})

describe('令牌化契约（R6-1）', () => {
  it('间距令牌 --iv-sp-1..6 存在', () => {
    for (let i = 1; i <= 6; i += 1) {
      expect(WORKBENCH_STYLE.includes(`--iv-sp-${i}:`), `缺少 --iv-sp-${i}`).toBe(true)
    }
  })

  it('字号 / 字重 / 圆角 / 层级 / 动效 / 阴影令牌存在', () => {
    const tokens = [
      '--iv-fs-root', '--iv-fs-metric', '--iv-fs-title', '--iv-fs-lead', '--iv-fs-strong',
      '--iv-fs-body', '--iv-fs-meta', '--iv-fs-micro', '--iv-fs-tick',
      '--iv-fw-regular', '--iv-fw-medium', '--iv-fw-bold',
      '--iv-r-xs', '--iv-r-sm', '--iv-r-lg', '--iv-r-xl', '--iv-r-pill',
      '--iv-z-sticky', '--iv-z-playhead', '--iv-z-tip', '--iv-z-overlay',
      '--iv-dur-1', '--iv-dur-2', '--iv-dur-3', '--iv-ease',
      '--iv-shadow-acc', '--iv-shadow-acc-hover', '--iv-shadow-2', '--iv-shadow-3',
    ]
    for (const token of tokens) {
      expect(WORKBENCH_STYLE.includes(`${token}:`), `缺少令牌定义 ${token}`).toBe(true)
    }
  })

  it('不再出现裸 gap——防止"再来一个 7px"', () => {
    // 例外只有 gap:0（轨道头内部不需要行间距），故只禁像素值
    expect(WORKBENCH_STYLE.match(/gap:[^;}]*\d+px/g) ?? []).toEqual([])
  })

  it('font-size / font-weight 只通过令牌取值', () => {
    expect(WORKBENCH_STYLE.match(/font-size:(?!var\()/g) ?? []).toEqual([])
    expect(WORKBENCH_STYLE.match(/font-weight:\d/g) ?? []).toEqual([])
  })

  it('border-radius 不再出现裸像素值（50% 圆形除外）', () => {
    expect(WORKBENCH_STYLE.match(/border-radius:\s*\d+px/g) ?? []).toEqual([])
  })

  it('z-index 不再出现裸数字', () => {
    expect(WORKBENCH_STYLE.match(/z-index:\d/g) ?? []).toEqual([])
  })

  it('音频轨淡入淡出收在轨头内，数值配显式 ± 按钮（2026-11-29）', () => {
    expect(WORKBENCH_STYLE).toContain('.iv-t-fade{display:flex;flex-direction:column;align-items:flex-start')
    expect(WORKBENCH_STYLE).toContain('.iv-t-fade .iv-input{width:36px;height:18px')
    expect(WORKBENCH_STYLE).toContain('.iv-t-fade-row{display:flex;align-items:center;flex-wrap:wrap')
    expect(WORKBENCH_STYLE).toContain('.iv-t-fade-btn{width:16px;height:18px')
    expect(WORKBENCH_STYLE).toContain('.iv-tl{--iv-tl-head:80px')
  })

  it('视频首帧与播放按钮叠在同一格，不再排成上下两行（2026-11-29）', () => {
    expect(WORKBENCH_STYLE).toContain('.iv-preview-video-thumb{position:relative;width:100%;height:100%;display:grid;place-items:center;grid-template:minmax(0,1fr)/minmax(0,1fr)')
    expect(WORKBENCH_STYLE).toContain('.iv-preview-video-thumb video,.iv-preview-video-thumb .iv-preview-play{grid-area:1/1}')
  })

  it('主滚动区预留滚动条槽位，避免"有无滚动条"时内容横向抖动', () => {
    for (const selector of ['.iv-main{', '.iv-list{', '.iv-pop-panel{', '.iv-exports-list{']) {
      const at = WORKBENCH_STYLE.indexOf(selector)
      expect(at, `找不到 ${selector}`).toBeGreaterThan(-1)
      const rule = WORKBENCH_STYLE.slice(at, WORKBENCH_STYLE.indexOf('}', at))
      expect(rule.includes('scrollbar-gutter:stable'), `${selector} 缺少 scrollbar-gutter`).toBe(true)
    }
  })
})

describe('待启用契约（由对应批次改为 it）', () => {
  it('R6-2 quick 模式的 pane 骨架：标题在内容之前，无 pane-body', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    expect(view.container.querySelector('.iv')).toBeTruthy()
    expect(assertPaneSkeleton(view.container)).toBeGreaterThan(0)
  })

  it('R6-2 时间轴模式的 pane 骨架（子区块已移到主内容之后）', async () => {
    const host = fakeApi({
      assets: [{
        schemaVersion: 1, id: 'ast-v', projectId: 'prj-1', kind: 'video',
        path: '/tmp/outputs/clip.mp4', bytes: 1024, createdAt: '2026-10-16T00:00:00.000Z',
      }],
    })
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '结构契约',
      createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
    // 时间轴模式会建一条默认轨道；等到轨道出现再检查结构
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-lane="video"]')).toBeTruthy() })

    expect(assertPaneSkeleton(view.container)).toBeGreaterThan(0)
    // 配音卡与多比例导出必须落在 pane 内、且位于 pane-head 之后
    const pane = view.container.querySelector('[data-workbench-pane="paneTimeline"]') as HTMLElement
    expect(pane).toBeTruthy()
    const head = pane.querySelector('.iv-pane-head') as HTMLElement
    const aux = pane.querySelector('[data-timeline-aux="true"]') as HTMLElement
    expect(aux, '配音卡 / 多比例应收进辅助折叠区').toBeTruthy()
    // 2026-11-26：两块辅助工具移到 details 里（不再都是 pane 直接子节点），
    // 但仍必须在 pane-head 之后，且默认收起。
    const blocks = [...aux.querySelectorAll('.iv-sub, .iv-card')]
    expect(blocks.length, '辅助区应有配音卡 / 多比例两个子区块').toBeGreaterThanOrEqual(2)
    for (const block of blocks) {
      expect(head.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    expect(aux.hasAttribute('open')).toBe(false)
  })
})

describe('视觉层级契约（R7）', () => {
  /** 取第一条匹配选择器的规则体（到第一个 } 为止），用于断言"某选择器用了某令牌/尺寸"。 */
  const ruleOf = (selector: string): string => {
    const at = WORKBENCH_STYLE.indexOf(selector)
    expect(at, `找不到 ${selector}`).toBeGreaterThan(-1)
    return WORKBENCH_STYLE.slice(at, WORKBENCH_STYLE.indexOf('}', at))
  }

  it('引导档 --iv-fs-lead = 14px（填补 13→16 断档）', () => {
    expect(WORKBENCH_STYLE).toMatch(/--iv-fs-lead:\s*14px/)
  })

  it('面板标题比正文大一档：pane-title 用 title，create-title 用 lead', () => {
    expect(ruleOf('.iv-pane-title{')).toContain('font-size:var(--iv-fs-title)')
    expect(ruleOf('.iv-create-title{')).toContain('font-size:var(--iv-fs-lead)')
  })

  it('空态主句用 lead，不再与正文同字号', () => {
    expect(ruleOf('.iv-empty strong{')).toContain('font-size:var(--iv-fs-lead)')
  })

  it('主创提示词不再被压成单行：min-height ≥ 80px', () => {
    expect(ruleOf('.iv-create textarea.iv-input{')).toContain('min-height:80px')
  })

  it('主按钮有独立大号档：lg 30px > 默认 23px > sm 20px', () => {
    expect(WORKBENCH_STYLE).toContain('.iv-btn--lg{height:30px')
    expect(WORKBENCH_STYLE).toContain('.iv-btn--sm{height:20px')
    expect(WORKBENCH_STYLE).toContain(
      '.iv-btn{display:inline-flex;align-items:center;justify-content:center;gap:var(--iv-sp-2);height:23px',
    )
  })

  it('阻塞型告警有独立红色档 iv-chip--err', () => {
    expect(ruleOf('.iv-chip--err{')).toContain('var(--iv-danger-text)')
  })

  it('小号前景色走 AA 文字令牌，原色仍留给边框/底色（2026-12-18 对比度修复）', () => {
    // 起因（真机 CDP 扫描）：Harness 的 tertiary 实测 #81858c 在白底只有 3.70:1，
    // 12px 的琥珀/绿色徽章 2.15/2.28:1，强调链接 4.23:1，均低于 WCAG AA 正文 4.5:1。
    // 改法：原色令牌不动，前景文字按当前主题文字色混一档，浅色/深色主题都自动达标。
    const root = ruleOf('.iv{')
    expect(root).toContain('--iv-tx3:color-mix(in srgb,var(--iv-tx) 68%,var(--iv-panel))')
    for (const token of ['acc', 'warn', 'ok', 'danger']) {
      expect(root).toContain(`--iv-${token}-text:color-mix(in srgb,var(--iv-${token}) `)
    }
    expect(ruleOf('.iv-dupe-badge{')).toContain('var(--iv-warn-text')
    expect(ruleOf('.iv-chip--ok{')).toContain('var(--iv-ok-text)')
    expect(ruleOf('.iv-exp-file{')).toContain('var(--iv-acc-text)')
    // 背景/边框不能跟着文字变深：琥珀字幕块与蓝色选中态仍用原色
    expect(ruleOf('.iv-clip--subtitle::before{')).toContain('var(--iv-warn)')
  })

  it('进行中 busy 态有旋转环，且不套用 disabled 的 42% 透明度', () => {
    expect(ruleOf('.iv-btn--busy{')).toContain('pointer-events:none')
    expect(ruleOf('.iv-btn--busy::before{')).toContain('iv-spin')
    expect(WORKBENCH_STYLE).toContain('@keyframes iv-spin')
    expect(ruleOf('.iv-btn--acc.iv-btn--lg.iv-btn--busy{')).toContain('opacity:1')
  })

  it('阻塞级告警比 error 更响：左红条', () => {
    expect(ruleOf('.iv-notice--block{')).toContain('border-left:3px solid var(--iv-danger)')
  })

  it('次要面板降权类存在，且保留边界（不做无框）', () => {
    const rule = ruleOf('.iv-pane--quiet{')
    expect(rule).toContain('var(--iv-surface)')
    expect(rule).toContain('border-color')
  })

  it('右侧栏所有模块统一浅灰底，不出现灰白交替（2026-12-30 截图缺陷）', () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    const dockPanes = [...view.container.querySelectorAll('.iv-dock > .iv-pane')]
    expect(dockPanes.length).toBeGreaterThan(0)
    for (const pane of dockPanes) {
      expect(pane.classList.contains('iv-pane--quiet'),
        `${pane.getAttribute('data-workbench-pane') ?? '(未命名)'} 应统一为浅灰底`).toBe(true)
    }
  })

  it('小号按钮的 busy 环缩到 10px，避免撑破 20px 高度', () => {
    expect(ruleOf('.iv-btn--sm.iv-btn--busy::before{')).toContain('width:10px')
  })

  it('所有多行文本域的高度归 rows 管（不被 .iv-input 的 23px 压扁）', () => {
    expect(ruleOf('textarea.iv-input{')).toContain('height:auto')
  })

  it('主创 W1 簇：提示词用 textarea 撑开，每页主按钮同尺寸（2026-11-22 页签化）', async () => {
    const host = fakeApi()
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '层级契约',
      createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)

    // 提示词：必须带 iv-textarea，否则会被 .iv-input{height:23px} 压成单行
    // v1.2：改用 data-* 契约取元素，不再依赖 .iv-create 这个已重命名的类名
    const prompt = view.container.querySelector('[data-generate-prompt="true"]') as HTMLTextAreaElement
    expect(prompt, '主创提示词应是 textarea').toBeTruthy()
    expect(prompt.classList.contains('iv-textarea')).toBe(true)

    // 2026-11-22：生成方式拆成页签，每页只有一个主按钮（避免手滑点错）；
    // 生图与生视频的主按钮保持同一套尺寸/层级类。
    const image = await screen.findByRole('button', { name: en.generateImage }) as HTMLButtonElement
    expect(image.classList.contains('iv-btn--acc')).toBe(true)
    expect(image.classList.contains('iv-btn--lg')).toBe(true)
    expect(image.classList.contains('iv-gen-btn')).toBe(true)

    await openCreateTab(view, 'video')
    const video = await screen.findByRole('button', { name: en.generateVideo }) as HTMLButtonElement
    expect(video.classList.contains('iv-btn--acc')).toBe(true)
    expect(video.classList.contains('iv-btn--lg')).toBe(true)
    expect(video.classList.contains('iv-gen-btn')).toBe(true)
  })

  it('时间轴终局动作（导出）升 lg，且渲染中挂 busy 环', async () => {
    const host = fakeApi({
      assets: [{
        schemaVersion: 1, id: 'ast-v', projectId: 'prj-1', kind: 'video',
        path: '/tmp/outputs/clip.mp4', bytes: 1024, createdAt: '2026-10-16T00:00:00.000Z',
      }],
    })
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '导出层级',
      createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-export]')).toBeTruthy() })

    const exportBtn = view.container.querySelector('[data-timeline-export]') as HTMLButtonElement
    expect(exportBtn.classList.contains('iv-btn--acc')).toBe(true)
    expect(exportBtn.classList.contains('iv-btn--lg')).toBe(true)
    expect(exportBtn.classList.contains('iv-btn--cta')).toBe(true)
  })

  it('本集工作区标题只有文字，没有横线（2026-12-02）', () => {
    // 用户反馈：线留在第二行更乱，直接去掉；标题改成普通块级文字，不参与 flex 折行。
    const at = MODERN_THEME_STYLE.indexOf('.iv .iv-sc-section-label{')
    expect(at).toBeGreaterThan(-1)
    const rule = MODERN_THEME_STYLE.slice(at, MODERN_THEME_STYLE.indexOf('}', at))
    expect(rule).toContain('display:block')
    expect(MODERN_THEME_STYLE).not.toContain('.iv .iv-sc-divider')
  })

  it('三页主按钮统一 34px；画布运行组分隔线与空态 CTA 档（2026-11-29 打磨）', () => {
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-btn--cta{height:34px')
    expect(WORKBENCH_STYLE).toContain('.iv-wf-head-run:not(:empty){padding-left:var(--iv-sp-3);border-left:1px solid var(--iv-line-2)}')
    expect(ruleOf('.iv-wf-onboard-tpl{')).toContain('min-height:34px')
    expect(ruleOf('.iv-wf-onboard-hint{')).toContain('var(--iv-tx2)')
  })

  it('剧本生成 / 快速创作的页签靠左，剧本页头部不再重复标题与图标（2026-11-29）', async () => {
    // 起因：宽栏下四个胶囊被 margin-left:auto 推到右边缘，离它们控制的内容隔了半屏空白；
    // 而左侧还摆着「图标块 + 剧本生成」，跟顶栏模式页签是同一句话说了三遍。
    expect(WORKBENCH_STYLE).toContain('.iv-pane-actions--lead{margin-left:0}')
    // 主题层这条优先级更高（0-3-1），不改它的话 --lead 压不住
    expect(MODERN_THEME_STYLE).toContain(
      '.iv .iv-pane[data-workbench-pane="paneScript"] .iv-pane-head .iv-quick-tabs{margin-left:0}')

    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
    const head = await waitFor(() => {
      const found = view.container.querySelector('[data-workbench-pane=paneScript] .iv-pane-head')
      expect(found).toBeTruthy()
      return found!
    })
    expect(head.querySelector('.iv-pane-title')).toBeNull()
    expect(head.querySelector('.iv-pane-tile')).toBeNull()
    const tabs = head.querySelector('[data-script-tabs]') as HTMLElement
    expect(tabs.classList.contains('iv-pane-actions--lead')).toBe(true)
    // tablist 自己带 aria-label，删掉可见标题后读屏仍有上下文
    expect(tabs.getAttribute('aria-label')).toBe(en.modeScript)
  })

  it('分区头两组页签同规格：快速创作与剧本页的字号 / 高度 / 内距一致（2026-11-29）', () => {
    // 起因：用户把两页的页签截图并排比，发现「内容生产 / 提取提示词」明显小一号
    // （12px × 24px，内距 8px）而剧本页是 12.5px × 32px、内距 12px。
    // 两处都是「分区头的模式页签」，层级相同就不该差一号；圆角与底色是各自的识别特征，
    // 不在本用例约束范围内。
    const declOf = (selector: string) => {
      const start = MODERN_THEME_STYLE.indexOf(selector)
      expect(start, selector).toBeGreaterThan(-1)
      return MODERN_THEME_STYLE.slice(start, MODERN_THEME_STYLE.indexOf('}', start))
    }
    // 主题层有历史裸值，令牌与裸值要能互相比较
    const value = (rule: string, prop: string) => (rule.match(new RegExp(`${prop}:([^;}]+)`))?.[1] ?? '')
      .replace('var(--iv-fs-body)', '12.5px')
    const minor = declOf('.iv .iv-quick-tabs--minor .iv-btn{')
    const scriptTab = declOf('.iv .iv-tab{')
    for (const prop of ['height', 'padding', 'font-size']) {
      expect(value(minor, prop), `${prop} 应与 .iv-tab 一致`).toBe(value(scriptTab, prop))
    }
  })

  it('[hidden] 例外：设了 display 的容器必须显式写回 display:none（2026-11-05 真实缺陷）', () => {
    // 起因：.iv-module-body{display:flex} 没配 [hidden] 例外，作者样式盖掉了 UA 的
    // [hidden]{display:none} —— 模块点"收起"只是状态变了、内容照旧铺着，看着像没反应。
    expect(WORKBENCH_STYLE).toContain('.iv-module-body[hidden]{display:none}')
  })

  it('分段与分镜列表都是一块一行（不要把两项并排成两列）', () => {
    expect(WORKBENCH_STYLE).toContain('.iv-sb-list{display:flex;flex-direction:column;gap:var(--iv-sp-3);min-height:0}')
    expect(WORKBENCH_STYLE).toContain('.iv-sb-list>.iv-sb-shot{width:100%}')
    expect(WORKBENCH_STYLE).not.toContain('.iv-sb-list{display:flex;flex-direction:row;flex-wrap:wrap')
  })

  it('集 / 段 / 镜三级边界可辨：各自有独立描边锚点，不再共用一条淡线', () => {
    // 起因（2026-12-16）：段与镜共用 .iv-sb-shot 的 13% 描边，三层叠一起看不出层级。
    expect(WORKBENCH_STYLE).toContain('.iv-sb[data-episode-workspace]{border:1px solid var(--iv-line-2)')
    expect(WORKBENCH_STYLE).toContain('.iv-sb-head[data-episode-status]{padding-bottom:var(--iv-sp-3)')
    expect(WORKBENCH_STYLE).toContain('border-bottom:1px solid var(--iv-line-2)}')
    expect(WORKBENCH_STYLE).toContain('.iv-sb-shot[data-segment]{border:1px solid var(--iv-line-2);border-left:3px solid var(--iv-acc)')
    expect(WORKBENCH_STYLE).toContain('.iv-sb-shot[data-shot]{border:1px solid var(--iv-line-2)')
  })

  it('分段标题按钮能收缩到卡片内，长提示词省略而不是顶出边界', () => {
    // 起因（2026-11-27）：标题按钮没有 min-width:0，长 nowrap 提示词把按钮和右侧
    // 操作簇一起撑出分段卡片，截图里表现为文字被视口右侧截断。
    expect(WORKBENCH_STYLE).toContain('.iv-sb-seg-head-main{display:flex;align-items:center;gap:var(--iv-sp-3);flex:1 1 0;min-width:0;max-width:100%')
    expect(WORKBENCH_STYLE).toContain('overflow:hidden;text-align:left;padding:0 var(--iv-sp-2)')
    expect(WORKBENCH_STYLE).toContain('.iv-sb-seg-head-main>.iv-sc-sum-text{flex:1 1 auto;min-width:0}')
    expect(WORKBENCH_STYLE).toContain('.iv-sb-seg-actions{flex:none;margin-left:auto;display:flex')
  })

  it('深色监视器上的空态文字用亮色，不跟随主题文字色（2026-12-18 真机扫描）', () => {
    // 浅色主题下 --iv-tx 近黑，而预览舞台 --iv-monitor 恒为近黑：
    // 两者相叠对比度只有 1.04:1，「选中素材后可在此预览」几乎不可见。
    expect(ruleOf('.iv{')).toContain('--iv-on-monitor:')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-dock .iv-dock-preview .iv-empty,.iv .iv-dock .iv-dock-preview .iv-empty strong{color:var(--iv-on-monitor)}')
  })

  it('提示词库长文本不压住徽章与操作按钮（2026-12-18 截图缺陷）', () => {
    // 起因：.iv-prompt-library-text 只是 flex 项目、自身不是 flex 容器，行内 .iv-ellipsis
    // 不吃 text-overflow，长提示词溢出后盖住后面的分类/本集徽章与操作按钮。
    const textButton = WORKBENCH_STYLE.match(/\.iv-prompt-library-text\{[^}]*\}/)?.[0] ?? ''
    expect(textButton).toContain('display:flex')
    expect(textButton).toContain('flex:1 1 120px')
    expect(textButton).toContain('min-width:0')
    expect(WORKBENCH_STYLE).toContain('.iv-prompt-library-text .iv-ellipsis{flex:1;min-width:0}')
    expect(WORKBENCH_STYLE).toContain('.iv-prompt-library-row > .iv-chip,.iv-prompt-library-row > .iv-row-actions{flex:none}')
  })

  it('本集创意输入框铺满内容区，分段卡不再有独占一行的序号圆点', () => {
    // 起因（2026-12-09）：textarea 没被 .iv-sb-field 包裹且缺 width，按默认 cols=20 缩成左侧窄条。
    // 分段卡顶部那个独占一行、居中显示的序号圆点随后按用户要求整块删除。
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-episode-script-editor{display:block;width:100%;min-height:180px')
    expect(WORKBENCH_STYLE).not.toContain('.iv-sb-shot-index--toggle')
  })

  it('本集已选每行不折行，删除按钮 × 始终和缩略图/名称/分类框同一行', () => {
    // 起因（2026-11-25）：基础 .iv-row{flex-wrap:wrap} 在窄面板里把 × 挤到第二行。
    // 主题层后注入且选择器更具体，必须显式把本集已选行改回 nowrap、固定分类框与操作区宽度。
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-episode-refs .iv-row{flex-wrap:nowrap;padding-block:11px}')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-episode-refs .iv-row .iv-row-main{flex:1 1 auto;min-width:0}')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-episode-refs .iv-row .iv-select{flex:none;width:76px;min-width:76px}')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-episode-refs .iv-row .iv-row-actions{flex:none}')
  })

  it('资源面板标题与筛选框保持同一行，长剧集名由标题自己截断（2026-12-18 截图缺陷）', () => {
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-pane[data-workbench-pane="paneResources"] > .iv-pane-head{flex-wrap:nowrap}')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-pane[data-workbench-pane="paneResources"] .iv-pane-title{flex:1 1 auto;min-width:0;overflow:hidden}')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-pane[data-workbench-pane="paneResources"] .iv-pane-toggle .iv-ellipsis{flex:1 1 auto}')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-pane[data-workbench-pane="paneResources"] .iv-pane-actions{flex:none;flex-wrap:nowrap}')
  })

  it('任务卡缩略图保持 64×44，动作按钮在窄面板折行而不是被裁掉（2026-11-29 截图缺陷）', () => {
    // 起因：`.iv-pane img,video{width:100%}`（给整幅预览用的）优先级高于单类 `.iv-thumb`，
    // 把任务卡缩略图拉成整行宽 + object-fit:cover，竖屏产物只剩一条 44px 高的上半截。
    expect(WORKBENCH_STYLE).toContain('.iv-pane img.iv-thumb,.iv-pane video.iv-thumb{width:64px;height:44px')
    // 动作区原来 flex:none，四个按钮 365px 宽撑在 310px 面板里，最右的「加入时间轴」被裁掉
    expect(WORKBENCH_STYLE).toContain('.iv-row[data-task-card] .iv-row-actions{flex:1 1 100%;flex-wrap:wrap;justify-content:flex-end}')
  })

  it('缩略图一律 contain（整帧可见），只有时间轴胶片条用 cover（2026-11-29 共性问题）', () => {
    // 起因：素材列表 72×48、参考图 22×16、任务行 64×44、最近结果 96×96 全是 object-fit:cover，
    // 竖屏产物一律被裁成一条横带。缩略图的职责是「认得出是哪一张」，不是填满格子。
    expect(WORKBENCH_STYLE).toContain('.iv-pane .iv-asset-thumb img,.iv-pane .iv-asset-thumb video{width:100%;height:100%;object-fit:contain')
    expect(WORKBENCH_STYLE).toContain('.iv-ref-thumb{width:22px;height:16px;object-fit:contain')
    expect(WORKBENCH_STYLE).toContain('.iv-ref-picker-thumb{width:64px;height:44px;object-fit:contain')
    expect(WORKBENCH_STYLE).toContain('.iv-last-result-media{width:96px;height:96px;object-fit:contain')
    expect(WORKBENCH_STYLE).toContain('.iv-thumb{width:64px;height:44px;border-radius:var(--iv-r-xs);object-fit:contain')
    expect(WORKBENCH_STYLE).toContain('.iv-pane img.iv-thumb,.iv-pane video.iv-thumb{width:64px;height:44px;object-fit:contain')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-ref-cell .iv-ref-thumb{width:100%;height:100%;border-radius:0;object-fit:contain')
    // 胶片条铺满整段剪辑宽度，裁切是它的正常表现，不该跟着改成 contain
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-clip-thumb{position:absolute;inset:0;width:100%;height:100%;object-fit:cover')
  })

  it('播放头与字幕轨不同色，避免扫视时播放头淹没在字幕块里（2026-12-17）', () => {
    // 起因：两者曾共用 --iv-warn，播放头扫过琥珀色字幕块时几乎消失。
    // 播放头按 NLE 惯例用红并带面板色描边；字幕轨保留琥珀；情绪切点用蓝色，三色分离。
    const playhead = WORKBENCH_STYLE.match(/\.iv-playhead\{[^}]*\}/)?.[0] ?? ''
    expect(playhead).toContain('background:var(--iv-danger)')
    expect(playhead).toContain('box-shadow:0 0 0 1px var(--iv-panel)')
    const tip = WORKBENCH_STYLE.match(/\.iv-playhead::before\{[^}]*\}/)?.[0] ?? ''
    expect(tip).toContain('border-top:6px solid var(--iv-danger)')
    const subtitle = WORKBENCH_STYLE.match(/\.iv-clip--subtitle::before\{[^}]*\}/)?.[0] ?? ''
    expect(subtitle).toContain('var(--iv-warn)')
  })

  it('胶囊 tab 的文字不折行，剧本页四个 tab 按内容宽度排（2026-11-27 截图缺陷）', () => {
    // 起因：`.iv-tab` 没写 white-space，脚本页四个 tab 又用 inline `flex:1` 均分宽度，
    // 窄栏里「剧本分镜 / 素材提取」被压成两行，固定 32px 高度装不下、图标与文字错位。
    // 口径：标签内部永不折行；宽度不够时让整组换行。
    expect(WORKBENCH_STYLE).toContain('white-space:nowrap')
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-tab{flex:none;height:32px')
  })

  it('运行历史选中态命中真实存在的属性（2026-11-27 修复 F9）', () => {
    // 起因：JSX 写 data-workflow-run-item-selected，CSS 命的却是 [data-active]，
    // 选中项有属性没样式；属性名统一到 JSX 一侧（测试也按它断言）。
    expect(WORKBENCH_STYLE).toContain('.iv-run-item[data-workflow-run-item-selected=true]')
    expect(WORKBENCH_STYLE).not.toContain('.iv-run-item[data-active=true]')
  })

  it('画布状态条不再声称工作流只存在本机（2026-11-27 修复 F11）', () => {
    // 起因：文案写着"暂存在本机"，实际画布改动已去抖 saveWorkflow 落宿主，
    // 提示与事实相反。改成自动保存口径。
    expect(en.canvasAutoSave.toLowerCase()).toContain('automatic')
    expect(en.canvasAutoSave.toLowerCase()).not.toContain('this machine')
  })

  it('发布工作台勾选项允许长说明换行，不再撑破双栏卡片（2026-12-29 截图缺陷）', () => {
    // 起因：全局 .iv-check 带 white-space:nowrap，发布执行卡的授权说明与自动重试说明过长，
    // 单行撑出卡片右边界；发布工作台内改为可换行并允许收缩。
    const deskCheck = WORKBENCH_STYLE.match(/\.iv-desk \.iv-check\{[^}]*\}/)?.[0] ?? ''
    expect(deskCheck).toContain('white-space:normal')
    expect(deskCheck).toContain('min-width:0')
    expect(deskCheck).toContain('max-width:100%')
  })

  it('发布工作台的字段在纵向卡片里恢复自然高度（2026-12-29 截图缺陷）', () => {
    // 起因：现代主题 .iv .iv-publish-field{flex:1 1 200px} 原本给横向换行导出条用，
    // 放到纵向 .iv-desk-group 后 flex-basis 变成 200px 高度，字段间出现大片空白。
    expect(MODERN_THEME_STYLE).toContain('.iv .iv-publish-field{flex:1 1 200px;min-width:0}')
    expect(WORKBENCH_STYLE).toContain('.iv .iv-desk .iv-publish-field,.iv .iv-desk .iv-publish-files,.iv .iv-desk .iv-publish-slices{flex:none;min-width:0}')
  })
})
