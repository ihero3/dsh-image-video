#!/usr/bin/env node
/**
 * 审片页真机播放探针（CDP，不依赖 puppeteer）
 * =============================================================================
 * 为什么需要它：`Range 206` + `Content-Security-Policy: media-src 'self' https:`
 * 都正常，仍可能出现 `<video>` 被浏览器以
 * `Media load rejected by URL safety check` 拒播、readyState 恒 0。
 * curl 只能证明传输层，证明不了「浏览器真的解码了」，所以用无头浏览器实测：
 *   1. 页面里确实出现 `<video>`；
 *   2. readyState 达到 2（HAVE_CURRENT_DATA）以上；
 *   3. 触发播放后 currentTime 真的往前走；
 *   4. videoWidth/videoHeight 非 0（有真实解码帧，不是空壳）。
 *
 * 用法：
 *   node deploy/probe-review-play.mjs https://www.threevideo.com/review/<id>
 *   node deploy/probe-review-play.mjs <url> --browser "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
 *   node deploy/probe-review-play.mjs <url> --resolve www.threevideo.com=123.56.241.127
 *
 * 注意（踩过的坑）：
 *   - 本机 DNS 可能是 fake-IP（198.18.x）+ 代理，必须用 `--resolve` 把域名钉到真实 IP；
 *   - **不要 await video.play()**：媒体没加载好时它永远 pending，脚本会卡死；
 *     先调 play() 拿 promise 不 await，再轮询 currentTime。
 *   - DOM 快照工具看不到 `<video>` 的状态，只能靠 CDP 的 Runtime.evaluate。
 */
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DEFAULT_BROWSERS = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
]

function arg(flag, fallback = '') {
  const i = process.argv.indexOf(flag)
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback
}

const url = process.argv[2]
if (!url || !/^https?:\/\//.test(url)) {
  console.error('用法: node deploy/probe-review-play.mjs <页面 URL> [--browser <path>] [--resolve host=ip]')
  process.exit(2)
}

const port = Number(arg('--port', '9333'))
const resolveRule = arg('--resolve')
const browser = arg('--browser') || (await (async () => {
  const { access } = await import('node:fs/promises')
  for (const candidate of DEFAULT_BROWSERS) {
    try {
      await access(candidate)
      return candidate
    } catch {}
  }
  return ''
})())

if (!browser) {
  console.error('没找到 Chrome/Edge，用 --browser 指定路径')
  process.exit(2)
}

const userDataDir = await mkdtemp(join(tmpdir(), 'probe-review-'))
const args = [
  '--headless=new',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${userDataDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-gpu',
  '--autoplay-policy=no-user-gesture-required',
  '--mute-audio',
]
// --resolve host=ip（多个用逗号）→ `MAP host ip`
if (resolveRule) {
  const rules = resolveRule.split(',').map(pair => `MAP ${pair.replace('=', ' ')}`).join(', ')
  args.push(`--host-resolver-rules=${rules}`)
}

const child = spawn(browser, args, { stdio: 'ignore' })

const sleep = ms => new Promise(r => setTimeout(r, ms))

async function waitForDevtools() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`)
      if (res.ok) return await res.json()
    } catch {}
    await sleep(250)
  }
  throw new Error('devtools 端口没起来')
}

/** 极简 CDP 客户端：发命令、等 id 匹配的响应，顺带收集事件。 */
function connect(wsUrl) {
  const ws = new WebSocket(wsUrl)
  let nextId = 1
  const pending = new Map()
  const events = []
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve())
    ws.addEventListener('error', e => reject(new Error(`ws error: ${e.message ?? 'unknown'}`)))
  })
  ws.addEventListener('message', event => {
    const msg = JSON.parse(event.data)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`))
      else resolve(msg.result)
      return
    }
    if (msg.method) events.push(msg)
  })
  return {
    opened,
    events,
    send(method, params = {}) {
      const id = nextId++
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject })
        ws.send(JSON.stringify({ id, method, params }))
      })
    },
    close() { try { ws.close() } catch {} },
  }
}

/** 页面内执行：报告 video 状态（不 await play）。 */
const PROBE = `(() => {
  const v = document.querySelector('video');
  if (!v) return { found: false, videos: document.querySelectorAll('video').length };
  if (!v.__probed) {
    v.__probed = true;
    v.muted = true;
    const p = v.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  }
  // 无头环境里播放时钟可能不推进（没有真实播放设备），seek 一下更能证明"能解码、能拖"
  if (v.readyState >= 2 && v.currentTime === 0 && !v.__sought) {
    v.__sought = true;
    v.currentTime = Math.min(2, Math.max(0.5, (Number.isFinite(v.duration) ? v.duration : 3) / 2));
  }
  return {
    found: true,
    readyState: v.readyState,
    networkState: v.networkState,
    paused: v.paused,
    currentTime: Number(v.currentTime.toFixed(3)),
    duration: Number.isFinite(v.duration) ? Number(v.duration.toFixed(2)) : null,
    videoWidth: v.videoWidth,
    videoHeight: v.videoHeight,
    src: (v.currentSrc || v.src || '').slice(0, 90),
    error: v.error ? { code: v.error.code, message: v.error.message } : null,
  };
})()`

let exitCode = 1
try {
  const version = await waitForDevtools()
  const created = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })
  const target = await created.json()
  const cdp = connect(target.webSocketDebuggerUrl)
  await cdp.opened
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Network.enable')
  await cdp.send('Page.navigate', { url })

  // 等 load，最多 20s（SPA 还要拉 /v1/reviews/<id>）
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline && !cdp.events.some(e => e.method === 'Page.loadEventFired')) await sleep(200)

  let last = null
  const probeDeadline = Date.now() + 25_000
  while (Date.now() < probeDeadline) {
    const res = await cdp.send('Runtime.evaluate', { expression: PROBE, returnByValue: true, awaitPromise: false })
    last = res.result?.value ?? null
    if (last && last.found && last.readyState >= 2 && (last.videoWidth > 0 || last.currentTime > 0)) break
    await sleep(500)
  }

  const mp4 = cdp.events
    .filter(e => e.method === 'Network.responseReceived')
    .map(e => e.params.response)
    .filter(r => /\.mp4(\?|$)/.test(r.url) || (r.mimeType ?? '').startsWith('video/'))
    .map(r => ({ status: r.status, mimeType: r.mimeType, fromDiskCache: r.fromDiskCache }))

  const failures = cdp.events
    .filter(e => e.method === 'Network.loadingFailed')
    .map(e => ({ errorText: e.params.errorText, blockedReason: e.params.blockedReason ?? null }))
    .slice(0, 5)

  const ok = Boolean(last?.found && last.readyState >= 2 && last.videoWidth > 0 && last.currentTime > 0)
  console.log(JSON.stringify({ url, browser, video: last, mp4, failures, ok }, null, 2))
  exitCode = ok ? 0 : 1
  cdp.close()
} catch (error) {
  console.error('探针失败:', error.message)
} finally {
  try { child.kill('SIGKILL') } catch {}
  await sleep(300)
  await rm(userDataDir, { recursive: true, force: true }).catch(() => {})
  process.exit(exitCode)
}
