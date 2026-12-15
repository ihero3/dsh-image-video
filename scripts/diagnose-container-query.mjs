/**
 * L4/台账 #8：容器查询诊断——证明紧凑排版随「面板宽度」切换，而非「视口宽度」。
 *
 * 做法：最小 DOM 注入 workbench-style + modern-theme 两张样式表，CDP 把视口固定在
 * 1400px（足够宽，整窗 @media(max-width:768px) 绝不会触发），只改 .iv 容器宽度到
 * 300/520/720/1000，读两个 computed 探针：
 *   - .iv-create paddingTop：宽面板=0 / 窄面板=10px（容器命中）
 *   - .iv-advanced-grid 列数：宽面板=2 / 窄面板=1（容器命中）
 * 不用 .iv-top padding：modern-theme 的 .iv .iv-top(0,2,0) 把它锁死，会掩盖结果。
 * 视口恒 1400、面板 300 时两探针都切换 => 只可能是 @container 命中。
 *
 * 用法：先起 Edge CDP（见脚本底部说明），再 node scripts/diagnose-container-query.mjs
 */
import { WORKBENCH_STYLE } from '../src/client/workbench-style.ts'
import { MODERN_THEME_STYLE } from '../src/client/modern-theme.ts'
import { writeFileSync, mkdirSync } from 'node:fs'

const PORT = Number(process.env.CDP_PORT ?? 9333)
const OUT_DIR = 'artifacts/container-query'

// 取一个 page target（about:blank）
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const page = targets.find(t => t.type === 'page' && t.url === 'about:blank') ?? targets.find(t => t.type === 'page')
if (!page) throw new Error('no CDP page target')

const ws = new WebSocket(page.webSocketDebuggerUrl)
let seq = 0
const pending = new Map()
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.id !== undefined && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
  }
}
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
function call(method, params = {}) {
  const id = ++seq
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
}
async function evaluate(expression) {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' :: ' + JSON.stringify(r.exceptionDetails.exception?.description))
  return r.result.value
}

// 视口固定 1400×900
await call('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false })

// 最小 DOM：.iv 容器 + 关键后代。注入两张真实样式表。
const html = `<!doctype html><html><head><meta charset="utf-8">
<style id="wb">${WORKBENCH_STYLE}</style>
<style id="mt">${MODERN_THEME_STYLE}</style>
<style>
  html,body{margin:0;background:#1a1a1a;color:#ddd;font:14px sans-serif}
  /* 外层固定宽度 = 模拟宿主把面板拖到不同宽度；.iv 基础规则 width:100% 会填满它 */
  #host{height:100vh;display:flex;background:#222}
  .iv{height:100vh;overflow:auto;background:#2a2a2a}
  /* 不覆盖 .iv-body 的 grid-template-columns：让它跟随真实容器查询（默认两列/窄档单列） */
  .iv-body{min-height:200px}
  .iv-create{background:#333}
  .iv-pane{background:#353535;padding:12px}
  .iv-advanced-grid{padding:12px}
  .iv-qc-field{min-height:36px;padding:8px;border:1px solid #5a7;border-radius:6px;background:#3a4a3a;font:14px monospace}
  .iv-steps{padding:8px;font:12px monospace;color:#8cf}
</style>
</head><body><div id="host"><div class="iv" id="iv">
  <div class="iv-top" id="top"><span class="iv-brand-text">BRAND</span><span>PROBE</span></div>
  <div class="iv-body" id="body">
    <div class="iv-create" id="create"><div class="iv-steps" id="steps">STEPS</div></div>
    <div class="iv-pane" id="pane"><div class="iv-advanced-grid" id="grid">
      <div class="iv-qc-field"><span>A</span></div><div class="iv-qc-field"><span>B</span></div>
    </div></div>
  </div>
</div></div></body></html>`

await call('Page.enable')
await call('Runtime.enable')
await evaluate(`document.open();document.write(${JSON.stringify(html)});document.close()`)
await evaluate(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`)

mkdirSync(OUT_DIR, { recursive: true })

const widths = [300, 520, 720, 1000]
const rows = []
for (const w of widths) {
  // 只改外层 host 宽度（=面板宽度），视口保持 1400
  const measured = await evaluate(`(() => {
    document.getElementById('host').style.width = '${w}px';
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
      const top = getComputedStyle(document.getElementById('top'));
      const panel = document.getElementById('iv');
      resolve({
        viewport: innerWidth,
        panelWidth: Math.round(panel.getBoundingClientRect().width),
        createPadTop: getComputedStyle(document.getElementById('create')).paddingTop,
        gridCols: getComputedStyle(document.getElementById('grid')).gridTemplateColumns,
      });
    })));
  })()`)
  rows.push({ panel: w, ...measured })

  // 截图（整页，含 host + 面板）；窗口固定 1400 宽，面板在左侧
  const shot = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  writeFileSync(`${OUT_DIR}/panel-${w}.png`, Buffer.from(shot.data, 'base64'))
}

console.log('=== 容器查询诊断（视口固定 1400px，只改面板宽度）===')
console.table(rows)

// 断言：≤768 面板 .iv-create padding=10px 且 grid 单列；>768 面板 padding=0 且 grid 两列
const narrow = rows.filter(r => r.panel <= 768)
const wide = rows.filter(r => r.panel > 768)
const failures = []
for (const r of narrow) {
  if (r.createPadTop !== '10px') failures.push(`面板 ${r.panel}px：期望 .iv-create padding 10px，实得 ${r.createPadTop}`)
  const cols = r.gridCols.split(' ').filter(Boolean).length
  if (cols !== 1) failures.push(`面板 ${r.panel}px：期望 grid 单列，实得 ${r.gridCols}`)
}
for (const r of wide) {
  if (r.createPadTop !== '0px') failures.push(`面板 ${r.panel}px：期望 .iv-create padding 0（未命中），实得 ${r.createPadTop}`)
  const cols = r.gridCols.split(' ').filter(Boolean).length
  if (cols !== 2) failures.push(`面板 ${r.panel}px：期望 grid 两列，实得 ${r.gridCols}`)
}
if (rows.some(r => r.viewport !== 1400)) failures.push('视口宽度被改动，诊断失效')

if (failures.length) {
  console.error('❌ 诊断失败：\n' + failures.join('\n'))
  process.exitCode = 1
} else {
  console.log('✅ 诊断通过：视口恒 1400px，紧凑规则随面板宽度（300/520 命中、720/1000 不命中）切换 → @container 生效，非整窗 @media')
  console.log(`   截图：${OUT_DIR}/panel-{300,520,720,1000}.png`)
}

ws.close()
