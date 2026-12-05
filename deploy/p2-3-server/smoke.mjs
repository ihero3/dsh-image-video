#!/usr/bin/env node
/**
 * P2-3 审片服务冒烟验收（本地跑，不需要服务器）
 * =============================================================================
 * 用真 ffmpeg 造一支 1 秒的代理片，把 `docs/P2-3-后端需求.md` §10 L1 清单里
 * **能在单机验证的**那些条走一遍：建包 → 直传 → 字幕 → 随包导入 → 就绪 →
 * 清单/评论/播放页 → Range → 网页留言（含越界拒绝）→ 删包。
 *
 * 它证明的是「协议与校验对不对」，不是「nginx/Caddy 与证书配好没有」——后者只能在目标机验。
 *
 * 用法：`node smoke.mjs`（需要本机有 ffmpeg，或设 FFMPEG=/path/to/ffmpeg）
 */
import { spawn } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const FFMPEG_CANDIDATES = [
  process.env.FFMPEG,
  join(process.env.USERPROFILE ?? '', '.dsh/tools/ffmpeg/bin/ffmpeg.exe'),
  'C:/ffmpeg/bin/ffmpeg.exe',
  'ffmpeg',
].filter(Boolean)

async function freePort() {
  const probe = createServer()
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve))
  const port = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  return port
}

async function runFfmpeg(args) {
  for (const candidate of FFMPEG_CANDIDATES) {
    const ok = await new Promise(resolve => {
      const child = spawn(candidate, ['-version'], { stdio: 'ignore' })
      child.on('error', () => resolve(false))
      child.on('exit', code => resolve(code === 0))
    })
    if (!ok) continue
    return new Promise((resolve, reject) => {
      const child = spawn(candidate, ['-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] })
      let stderr = ''
      child.stderr.on('data', chunk => { stderr += chunk })
      child.on('error', reject)
      child.on('exit', code => code === 0 ? resolve() : reject(new Error(stderr.slice(-800))))
    })
  }
  throw new Error('找不到 ffmpeg：设 FFMPEG=/path/to/ffmpeg 再跑')
}

/** 等服务的 `/healthz` 通（最多 15 秒）。不用固定 sleep：慢机器上会假失败。 */
async function waitHealthy(base) {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/healthz`)
      if (response.ok) return
    } catch { /* 还没起来 */ }
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  throw new Error('服务 15 秒内没起来')
}

const checks = []
function check(name, fn) {
  checks.push({ name, fn })
}

// 两种跑法：
//   node smoke.mjs                          起一个临时实例，验协议（本机开发用）
//   SMOKE_BASE=https://... node smoke.mjs   打已部署的实例（走真反代/证书，验部署）
// 打远端时本地日志拿不到，「日志不含 token」那条自动跳过并明说。
const externalBase = process.env.SMOKE_BASE
const hasLocalServer = externalBase === undefined
const dir = await mkdtemp(join(tmpdir(), 'p2-3-smoke-'))
const dataDir = join(dir, 'data')
const proxyPath = process.env.SMOKE_PROXY ?? join(dir, 'proxy.mp4')
const port = hasLocalServer ? await freePort() : 0
const base = externalBase ?? `http://127.0.0.1:${port}`

if (process.env.SMOKE_PROXY === undefined) {
  await runFfmpeg([
    '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=1',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-b:v', '800k', '-movflags', '+faststart', proxyPath,
  ])
}
const proxyInfo = await stat(proxyPath)
assert.ok(proxyInfo.size > 1000, '测试片没生成成功')

const child = hasLocalServer
  ? spawn(process.execPath, ['--experimental-sqlite', 'server.mjs'], {
      cwd: import.meta.dirname,
      env: {
        ...process.env,
        PORT: String(port),
        PUBLIC_BASE: base,
        DATA_DIR: dataDir,
        TTL_DAYS: '90',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  : undefined
let serverLog = ''
child?.stdout.on('data', chunk => { serverLog += chunk })
child?.stderr.on('data', chunk => { serverLog += chunk })
let failed = false

try {
  await waitHealthy(base)

  const json = async (path, init) => {
    const response = await fetch(`${base}${path}`, init)
    const text = await response.text()
    let body
    try { body = text === '' ? undefined : JSON.parse(text) } catch { body = text }
    return { status: response.status, body, headers: response.headers }
  }
  const post = (path, payload, token) => json(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...token === undefined ? {} : { Authorization: `Bearer ${token}` },
    },
    body: JSON.stringify(payload),
  })

  // 建包先跑（后面所有检查都依赖它）：失败就整体失败，不必伪装成十几条红
  const created = await post('/v1/reviews', {
      projectName: '霓虹雨夜', timelineId: 'tml-1', timelineName: '第1集',
      durationMs: 4000, frameRate: 30,
      proxy: { width: 640, height: 360, bitrateKbps: 800 },
      subtitle: true,
      targets: [
        { targetKind: 'clip', targetId: 'c1', index: 1, startMs: 0, endMs: 2000 },
        { targetKind: 'clip', targetId: 'c2', index: 2, startMs: 2000, endMs: 4000 },
      ],
      // 正文带一个 HTML 标签：页面必须转义，否则评论就是投递点
      notes: [{ targetKind: 'clip', targetId: 'c2', atMs: 2500, author: '导演', body: '这镜再短一点 <b>标签</b>' }],
  })
  assert.equal(created.status, 201)
  assert.match(created.body.reviewId, /^rv_[a-z2-7]{26}$/)
  assert.ok(created.body.reviewUrl.endsWith(`/r/${created.body.reviewId}`))
  assert.ok(created.body.uploadUrl.includes('/v1/upload/'))
  assert.match(created.body.manageToken, /^mt_/)
  // 随包评论走快捷入口，等价 notes:import
  assert.equal(created.body.import.imported, 1)
  check('建包返回 reviewId / reviewUrl / uploadUrl / manageToken', () => { /* 上面已断言 */ })

  check('空 targets 被拒（EMPTY_TIMELINE）', async () => {
    const result = await post('/v1/reviews', {
      projectName: 'x', timelineId: 'tml-x', timelineName: 'y', durationMs: 1000, frameRate: 30,
      proxy: { width: 640, height: 360, bitrateKbps: 800 }, targets: [],
    })
    assert.equal(result.status, 422)
    assert.equal(result.body.error.code, 'EMPTY_TIMELINE')
  })

  check('直传：token 错 403、类型错 415、正确 204 且落盘', async () => {
    const badToken = await fetch(`${created.body.uploadUrl.replace(/token=[^&]+/, 'token=nope')}`, {
      method: 'PUT', headers: { 'Content-Type': 'video/mp4' }, body: 'x',
    })
    assert.equal(badToken.status, 403)

    const badType = await fetch(created.body.uploadUrl, {
      method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: 'x',
    })
    assert.equal(badType.status, 415)

    const uploaded = await fetch(created.body.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(proxyInfo.size) },
      body: createReadStream(proxyPath),
      duplex: 'half',
    })
    assert.equal(uploaded.status, 204)
    // 上传完还不算 ready：要 finalize（文档 §5.1）
    const manifest = await json(`/v1/reviews/${created.body.reviewId}/manifest`)
    assert.equal(manifest.body.proxy.fileName.endsWith('.mp4'), true)
  })

  check('字幕：无 token 403，有 token 204', async () => {
    const srt = '1\n00:00:00,000 --> 00:00:01,000\n第一句\n\n2\n00:00:01,000 --> 00:00:02,000\n第二句\n'
    const denied = await fetch(`${base}/v1/reviews/${created.body.reviewId}/subtitle`, {
      method: 'PUT', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: srt,
    })
    assert.equal(denied.status, 403)
    const ok = await fetch(`${base}/v1/reviews/${created.body.reviewId}/subtitle`, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/plain; charset=utf-8', Authorization: `Bearer ${created.body.manageToken}` },
      body: srt,
    })
    assert.equal(ok.status, 204)
  })

  check('随包导入：有效进、未知锚点与越界时间码按 reason 拒', async () => {
    const result = await post(`/v1/reviews/${created.body.reviewId}/notes:import`, {
      notes: [
        { targetKind: 'clip', targetId: 'c1', atMs: 500, author: '剪辑', body: '这里太快' },
        { targetKind: 'clip', targetId: 'c9', author: '剪辑', body: '哪个镜头？' },
        { targetKind: 'clip', targetId: 'c1', atMs: 99_999, author: '剪辑', body: '跑偏' },
        { targetKind: 'clip', targetId: 'c1', body: '   ' },
      ],
    }, created.body.manageToken)
    assert.equal(result.status, 200)
    assert.equal(result.body.imported, 1)
    assert.deepEqual(result.body.skipped, [
      { index: 1, reason: 'unknown-target' },
      { index: 2, reason: 'out-of-range' },
      { index: 3, reason: 'empty-body' },
    ])
  })

  check('finalize：ready + 转出 vtt（浏览器只认 WebVTT）', async () => {
    const result = await post(`/v1/reviews/${created.body.reviewId}/finalize`, {}, created.body.manageToken)
    assert.equal(result.status, 200)
    assert.ok(result.body.reviewUrl.endsWith(`/r/${created.body.reviewId}`))

    const vtt = await fetch(`${base}/v1/reviews/${created.body.reviewId}/subtitle.vtt`)
    assert.equal(vtt.status, 200)
    const text = await vtt.text()
    assert.ok(text.startsWith('WEBVTT'), 'vtt 没有 WEBVTT 头')
    assert.ok(text.includes('00:00:00.000 --> 00:00:01.000'), '时间码没把逗号换成点')
    assert.ok(!text.includes('00:00:00,000'), '还留着 SRT 的逗号')
  })

  check('manifest 字段与客户端 ReviewManifest 对齐，notes 合并 imported', async () => {
    const result = await json(`/v1/reviews/${created.body.reviewId}/manifest`)
    assert.equal(result.status, 200)
    assert.equal(result.body.kind, 'review-package')
    assert.equal(result.body.plugin, 'dsh-image-video')
    assert.equal(result.body.timeline.durationMs, 4000)
    assert.deepEqual(result.body.targets.map(t => t.targetId), ['c1', 'c2'])
    assert.equal(result.body.notes.length, 2)
    assert.equal(result.body.subtitle.fileName.endsWith('.srt'), true)
  })

  check('Range 请求返回 206 与正确 Content-Range（iOS Safari 的硬要求）', async () => {
    const response = await fetch(`${base}/v1/reviews/${created.body.reviewId}/proxy`, {
      headers: { Range: 'bytes=0-1023' },
    })
    assert.equal(response.status, 206)
    assert.equal(response.headers.get('accept-ranges'), 'bytes')
    assert.equal(response.headers.get('content-type'), 'video/mp4')
    assert.equal(response.headers.get('content-range'), `bytes 0-1023/${proxyInfo.size}`)
    assert.equal((await response.arrayBuffer()).byteLength, 1024)

    const head = await fetch(`${base}/v1/reviews/${created.body.reviewId}/proxy`, { method: 'HEAD' })
    assert.equal(head.status, 200)
    assert.equal(head.headers.get('content-length'), String(proxyInfo.size))

    const badRange = await fetch(`${base}/v1/reviews/${created.body.reviewId}/proxy`, {
      headers: { Range: `bytes=${proxyInfo.size + 10}-` },
    })
    assert.equal(badRange.status, 416)
  })

  check('播放页含 video / vtt track / 镜头刻度，且不把正文当 HTML 执行', async () => {
    const response = await fetch(`${base}/r/${created.body.reviewId}`)
    assert.equal(response.status, 200)
    const html = await response.text()
    assert.ok(html.includes('<video'))
    assert.ok(html.includes('subtitle.vtt'))
    assert.ok(html.includes('霓虹雨夜'))
    assert.ok(html.includes('这镜再短一点'))
    // 评论正文里的 `<b>` 不能以字面形式进 HTML：页面用 scriptJson 把 `<` 编成 `\u003c`
    assert.ok(!html.includes('<b>标签'), '正文里的标签以字面形式进了页面（XSS 隐患）')
    assert.ok(html.includes('\\u003cb>标签'), '正文里的 < 没被转义成 \\u003c')
  })

  let webNote
  check('网页留言：201 返回 note，且**不**写 resolved（I-2）', async () => {
    const result = await post(`/v1/reviews/${created.body.reviewId}/notes`, {
      targetKind: 'clip', targetId: 'c2', atMs: 2600, author: '客户', body: '这句字幕错字，还有 body 里的 <b>标签</b>',
    })
    assert.equal(result.status, 201)
    assert.equal(result.body.note.author, '客户')
    assert.equal(result.body.note.resolved, undefined)
    assert.equal(result.body.note.targetId, 'c2')
    webNote = result.body.note
  })

  check('网页留言越界时间码 422 OUT_OF_RANGE（不夹到边界）', async () => {
    const result = await post(`/v1/reviews/${created.body.reviewId}/notes`, {
      targetKind: 'clip', targetId: 'c2', atMs: 4001, author: '客户', body: '越界',
    })
    assert.equal(result.status, 422)
    assert.equal(result.body.error.code, 'OUT_OF_RANGE')
    assert.equal(result.body.error.details.reason, 'out-of-range')
  })

  check('未就绪的审片不接受网页留言（409 REVIEW_NOT_READY）', async () => {
    const fresh = await post('/v1/reviews', {
      projectName: 'p', timelineId: 'tml-2', timelineName: 't', durationMs: 1000, frameRate: 30,
      proxy: { width: 640, height: 360, bitrateKbps: 800 },
      targets: [{ targetKind: 'clip', targetId: 'c1', index: 1, startMs: 0, endMs: 1000 }],
    })
    const result = await post(`/v1/reviews/${fresh.body.reviewId}/notes`, {
      targetKind: 'clip', targetId: 'c1', author: 'a', body: 'b',
    })
    assert.equal(result.status, 409)
    assert.equal(result.body.error.code, 'REVIEW_NOT_READY')
  })

  check('notes.json 合并 imported + web，顺序按时间码', async () => {
    const result = await json(`/v1/reviews/${created.body.reviewId}/notes.json`)
    assert.equal(result.status, 200)
    const ats = result.body.notes.map(note => note.atMs)
    assert.deepEqual(ats, [500, 2500, 2600])
    assert.equal(result.body.notes[0].resolved, undefined)
    assert.equal(result.body.notes.length, 3)
  })

  check('删包：无 token 403、有 token 204、之后页面 404、媒体也删了', async () => {
    const denied = await fetch(`${base}/v1/reviews/${created.body.reviewId}`, { method: 'DELETE' })
    assert.equal(denied.status, 403)
    const ok = await fetch(`${base}/v1/reviews/${created.body.reviewId}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${created.body.manageToken}` },
    })
    assert.equal(ok.status, 204)
    const page = await fetch(`${base}/r/${created.body.reviewId}`)
    assert.equal(page.status, 404)
    const media = await fetch(`${base}/v1/reviews/${created.body.reviewId}/proxy`)
    assert.equal(media.status, 404)
  })

  if (hasLocalServer) check('日志里不出现 manageToken / upload token', async () => {
    assert.ok(!serverLog.includes(created.body.manageToken), '日志泄露了 manageToken')
    assert.ok(!serverLog.includes(created.body.uploadUrl.split('token=')[1]), '日志泄露了 upload token')
    assert.ok(!serverLog.includes('\n    at '), '日志里有堆栈（不该出现在正常路径）')
  })

  for (const { name, fn } of checks) {
    try {
      await fn()
      console.log(`  ✓ ${name}`)
    } catch (error) {
      failed = true
      console.error(`  ✗ ${name}\n    ${error instanceof Error ? error.message : String(error)}`)
    }
  }
} finally {
  child?.kill()
  if (child !== undefined) {
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 2000)
      child.on('exit', () => { clearTimeout(timer); resolve() })
    })
  }
  await rm(dir, { recursive: true, force: true })
}

if (failed) {
  if (hasLocalServer) console.error('\n冒烟失败。服务日志尾部：\n' + serverLog.split('\n').slice(-20).join('\n'))
  else console.error('\n冒烟失败（打的是远端 ' + base + '，日志请查目标机 journalctl -u p2-3）')
  process.exit(1)
}
console.log(`\n全部通过：${checks.length} 项`)
