#!/usr/bin/env node
/**
 * P2-3 L1 审片服务（A 方案：单机磁盘 + SQLite，接口按 B 方案写）
 * =============================================================================
 * 契约来源：`docs/P2-3-后端需求.md`（D2 = B 形态，A 只是 BlobStore 的一个实现）。
 * 三条纪律照抄文档，改动前先读那里：
 *   1. 应用服务不中转媒体字节的**目标**不变：A 方案下 proxy 上传必然过本进程，
 *      因此用**原始流式写盘**（不把 300MB 读进内存），并把 `/media/*` 交给反代直出，
 *      应用服务只在没配反代时兜底。
 *   2. `BlobStore` 是接口思路：所有媒体读写只走 `blobPut/blobStat/blobPath/blobDelete`，
 *      将来换 S3/MinIO 只改这四个函数，路由与校验不动。
 *   3. SQLite 单文件 + WAL。写少读多，1 万审片 × 50 行无压力。
 *
 * 鉴权两档（别省，否则「知道链接」＝「能改包」）：
 *   - 公开（链接即凭据）：`GET /r/:id`、`GET /:id/manifest`、`GET /:id/notes.json`、
 *     `GET /:id/proxy`、`POST /:id/notes`
 *   - 作者侧（`Authorization: Bearer <manageToken>`）：`PUT /:id/subtitle`、
 *     `POST /:id/notes:import`、`POST /:id/finalize`、`DELETE /:id`、`PUT /v1/upload/:id`
 *
 * 不做什么（文档里明确的决定）：
 *   - 不接受 `resolved` 回写（网页端不给「标记已处理」，作者本地改，回传时按判重键跳过）
 *   - 不做内容去重（客户端 `parseReviewNotes` 负责）
 *   - 不做「同链接换 proxy」（一次审片 = 一条链接）
 *
 * 依赖：Node ≥ 22.5（`node:sqlite`）。启动加 `--experimental-sqlite`。
 * 环境变量见同目录 README.md。
 */
import { createServer } from 'node:http'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pipeline } from 'node:stream/promises'

// ---------------------------------------------------------------- 配置

const PORT = Number(process.env.PORT ?? 8080)
const HOST = process.env.HOST ?? '127.0.0.1'
const DATA_DIR = resolve(process.env.DATA_DIR ?? join(process.cwd(), 'data'))
const PUBLIC_BASE = (process.env.PUBLIC_BASE ?? `http://127.0.0.1:${PORT}`).replace(/\/+$/, '')
/** 保留期（天）。到期清 proxy + srt + vtt，评论随包一起删——本地已有副本。 */
const TTL_DAYS = Number(process.env.TTL_DAYS ?? 90)
const MAX_PROXY_BYTES = Number(process.env.MAX_PROXY_BYTES ?? 300 * 1024 * 1024)
const MAX_SRT_BYTES = 2 * 1024 * 1024
const MAX_JSON_BYTES = 2 * 1024 * 1024

// 与 `src/workbench/review-package.ts` **同一组数字**。两端不一致就是「本地能进、云端拒」，
// 改这里之前先看客户端常量（客户端是用户面前那道门，以它为准）。
const MAX_REVIEW_NOTES = 500
const MAX_REVIEW_BODY = 2000
const MAX_REVIEW_AUTHOR = 60
const UPLOAD_TTL_MS = 30 * 60 * 1000

const MEDIA_DIR = join(DATA_DIR, 'media')
const DB_PATH = join(DATA_DIR, 'p2-3.sqlite')

// ---------------------------------------------------------------- 小工具

const nowIso = () => new Date().toISOString()

/** 链接 id：不可枚举（128 bit 随机 → base32 26 字符），链接即凭据不能被猜。 */
function newReviewId() {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
  const bytes = randomBytes(16)
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out += alphabet[(value >> bits) & 31]
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31]
  return `rv_${out}`
}

function newManageToken() {
  return `mt_${randomBytes(32).toString('base64url')}`
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function tokenMatches(token, hash) {
  if (typeof token !== 'string' || token === '') return false
  const actual = Buffer.from(sha256(token), 'hex')
  const expected = Buffer.from(hash, 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/** 文件名里只留安全字符（与客户端 `safeName` 口径接近，但不需要逐字一致）。 */
function slug(value, fallback) {
  const cleaned = String(value ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60)
  return cleaned === '' ? fallback : cleaned
}

function sendJson(res, status, payload, headers = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  })
  res.end(body)
}

/** 统一错误形状：`{error:{code,message,details?}}`。code 用大写下划线，网页直接显示 message。 */
function fail(res, status, code, message, details) {
  return sendJson(res, status, {
    error: { code, message, ...details === undefined ? {} : { details } },
  })
}

async function readBody(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) {
      const error = new Error(`请求体超过 ${limit} 字节`)
      error.code = 'PAYLOAD_TOO_LARGE'
      throw error
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function readJson(req) {
  const raw = await readBody(req, MAX_JSON_BYTES)
  if (raw.length === 0) return {}
  try {
    return JSON.parse(raw.toString('utf8'))
  } catch {
    const error = new Error('请求体不是合法 JSON')
    error.code = 'INVALID_JSON'
    throw error
  }
}

function intOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null
}

/** 只认 `true`（与客户端 `resolved` 口径一致）。 */
function truthyResolved(value) {
  return value === true ? 1 : 0
}

// ---------------------------------------------------------------- IPv4 简易限速

const hits = new Map()

/** 每分钟上限（进程内滑窗）。单机部署够用，多节点要换 Redis——先不为假设的规模付代价。 */
function rateLimited(key, perMinute) {
  const stamp = Date.now()
  const list = (hits.get(key) ?? []).filter(at => stamp - at < 60_000)
  if (list.length >= perMinute) return true
  list.push(stamp)
  hits.set(key, list)
  if (hits.size > 5000) {
    for (const [entry, times] of hits) if (times.every(at => stamp - at >= 60_000)) hits.delete(entry)
  }
  return false
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded !== '') return forwarded.split(',')[0].trim()
  return req.socket.remoteAddress ?? 'unknown'
}

// ---------------------------------------------------------------- 数据库

await mkdir(MEDIA_DIR, { recursive: true })
const db = new DatabaseSync(DB_PATH)
db.exec(`
  PRAGMA journal_mode=WAL;
  PRAGMA synchronous=NORMAL;
  PRAGMA foreign_keys=ON;

  CREATE TABLE IF NOT EXISTS review (
    id                 TEXT PRIMARY KEY,
    project_name       TEXT NOT NULL,
    timeline_id        TEXT NOT NULL,
    timeline_name      TEXT NOT NULL,
    duration_ms        INTEGER NOT NULL,
    frame_rate         INTEGER NOT NULL,
    proxy_width        INTEGER NOT NULL,
    proxy_height       INTEGER NOT NULL,
    proxy_bitrate_kbps INTEGER NOT NULL,
    proxy_key          TEXT,
    subtitle_key       TEXT,
    vtt_key            TEXT,
    bytes              INTEGER NOT NULL DEFAULT 0,
    status             TEXT NOT NULL,
    created_at         TEXT NOT NULL,
    expires_at         TEXT NOT NULL,
    manage_token_hash  TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS review_target (
    review_id   TEXT NOT NULL REFERENCES review(id) ON DELETE CASCADE,
    target_kind TEXT NOT NULL,
    target_id   TEXT NOT NULL,
    idx         INTEGER NOT NULL,
    start_ms    INTEGER NOT NULL,
    end_ms      INTEGER NOT NULL,
    PRIMARY KEY (review_id, target_kind, target_id)
  );

  CREATE TABLE IF NOT EXISTS review_note (
    id          TEXT PRIMARY KEY,
    review_id   TEXT NOT NULL REFERENCES review(id) ON DELETE CASCADE,
    target_kind TEXT NOT NULL,
    target_id   TEXT NOT NULL,
    at_ms       INTEGER,
    author      TEXT NOT NULL,
    body        TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    resolved    INTEGER NOT NULL DEFAULT 0,
    source      TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS review_note_by_review ON review_note(review_id, at_ms);
  CREATE INDEX IF NOT EXISTS review_by_expiry ON review(expires_at);
`)

const q = {
  insertReview: db.prepare(`INSERT INTO review
    (id, project_name, timeline_id, timeline_name, duration_ms, frame_rate,
     proxy_width, proxy_height, proxy_bitrate_kbps, status, created_at, expires_at, manage_token_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`),
  insertTarget: db.prepare(`INSERT OR REPLACE INTO review_target
    (review_id, target_kind, target_id, idx, start_ms, end_ms) VALUES (?, ?, ?, ?, ?, ?)`),
  findReview: db.prepare('SELECT * FROM review WHERE id = ?'),
  targets: db.prepare('SELECT * FROM review_target WHERE review_id = ? ORDER BY start_ms, idx'),
  notes: db.prepare('SELECT * FROM review_note WHERE review_id = ? ORDER BY COALESCE(at_ms, 0), created_at'),
  insertNote: db.prepare(`INSERT INTO review_note
    (id, review_id, target_kind, target_id, at_ms, author, body, created_at, resolved, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  countNotes: db.prepare('SELECT COUNT(*) AS n FROM review_note WHERE review_id = ?'),
  // 上传完只是「有文件了」，还不是 ready：finalize 校验过大小与字幕才算（文档 §5.1）
  setUpload: db.prepare('UPDATE review SET proxy_key = ?, bytes = ? WHERE id = ?'),
  setSubtitle: db.prepare('UPDATE review SET subtitle_key = ? WHERE id = ?'),
  setVtt: db.prepare('UPDATE review SET vtt_key = ? WHERE id = ?'),
  setReady: db.prepare(`UPDATE review SET status = 'ready' WHERE id = ?`),
  deleteReview: db.prepare('DELETE FROM review WHERE id = ?'),
  expired: db.prepare('SELECT id FROM review WHERE expires_at < ?'),
}

// ---------------------------------------------------------------- BlobStore（A 实现）

/** 媒体目录：一个审片一个子目录，删包 = 删整目录，不会漏掉 srt/vtt 副本。 */
function reviewDir(id) {
  return join(MEDIA_DIR, id)
}

async function blobPut(id, fileName, stream, maxBytes) {
  const dir = reviewDir(id)
  await mkdir(dir, { recursive: true })
  const target = join(dir, fileName)
  const partial = `${target}.part`
  let written = 0
  // 先写 `.part` 再改名：进程被杀不会留下一个「看起来完整」的半截 mp4
  try {
    await pipeline(stream, async function* (source) {
      for await (const chunk of source) {
        written += chunk.length
        if (written > maxBytes) {
          const error = new Error('媒体超过大小上限')
          error.code = 'MEDIA_TOO_LARGE'
          throw error
        }
        yield chunk
      }
    }, createWriteStream(partial))
  } catch (error) {
    await unlink(partial).catch(() => {})
    throw error
  }
  await rename(partial, target)
  return { key: `${id}/${fileName}`, bytes: written }
}

async function blobStat(key) {
  if (typeof key !== 'string' || key === '') return undefined
  try {
    return await stat(join(MEDIA_DIR, key))
  } catch {
    return undefined
  }
}

function blobPath(key) {
  return join(MEDIA_DIR, key)
}

async function blobDelete(id) {
  await rm(reviewDir(id), { recursive: true, force: true })
}

// ---------------------------------------------------------------- 媒体 HTTP 语义

const CONTENT_TYPES = {
  '.mp4': 'video/mp4',
  '.srt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
}

/**
 * 服务一个媒体文件：必须支持 **Range 与 HEAD**（不做这些 iOS Safari 直接黑屏）。
 * 只处理单区间（`bytes=a-b`），多区间返回 200 全量——播放器不会发多区间。
 */
async function serveMedia(req, res, key) {
  const info = await blobStat(key)
  if (info === undefined || !info.isFile()) return fail(res, 404, 'MEDIA_NOT_FOUND', '媒体不存在或已过期')
  const filePath = blobPath(key)
  const ext = filePath.slice(filePath.lastIndexOf('.'))
  const type = CONTENT_TYPES[ext] ?? 'application/octet-stream'
  const total = info.size
  const range = typeof req.headers.range === 'string' ? req.headers.range : ''
  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
  const baseHeaders = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    // 页面与媒体同域（反代挂同一个域名），但反代若换域名也要能播
    'Access-Control-Allow-Origin': '*',
  }
  if (match === null) {
    // 全量也必须流式：300MB 读进内存会让单机直接 OOM（A 方案没有预签名，字节过本进程）
    res.writeHead(200, { ...baseHeaders, 'Content-Length': total })
    if (req.method === 'HEAD') { res.end(); return }
    const { createReadStream } = await import('node:fs')
    await pipeline(createReadStream(filePath), res).catch(() => { /* 客户端提前断开 */ })
    return
  }
  const start = match[1] === '' ? 0 : Number(match[1])
  const end = match[2] === '' ? total - 1 : Math.min(Number(match[2]), total - 1)
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
    return sendJson(res, 416, { error: { code: 'RANGE_NOT_SATISFIABLE', message: `区间 ${range} 超出 0-${total - 1}` } }, {
      'Content-Range': `bytes */${total}`,
    })
  }
  const length = end - start + 1
  res.writeHead(206, {
    ...baseHeaders,
    'Content-Range': `bytes ${start}-${end}/${total}`,
    'Content-Length': length,
  })
  if (req.method === 'HEAD') { res.end(); return }
  const { createReadStream } = await import('node:fs')
  await pipeline(createReadStream(filePath, { start, end }), res).catch(() => { /* 客户端提前断开 */ })
}

// ---------------------------------------------------------------- SRT → VTT

/**
 * 浏览器 `<track>` **只认 WebVTT**，`.srt` 挂上去是无声失败（页面不报错、字幕就是不出现）。
 * 转换在 `finalize` 时做一次并落盘，不在每次请求时转。
 */
function srtToVtt(srt) {
  const body = srt.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const cleaned = body
    .split('\n')
    .map(line => line.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return `WEBVTT\n\n${cleaned}\n`
}

// ---------------------------------------------------------------- 评论写入（两处共用）

const REASONS = new Set([
  'empty-body', 'body-too-long', 'unknown-target-kind', 'unknown-target', 'out-of-range', 'too-many',
])

/**
 * 把一批外部评论写进库。网页留言与随包导入走**同一套**校验，避免两条路口径不同。
 *
 * @param review  - 审片对象（用 `duration_ms` 与锚点表做校验）
 * @param targets - 该对象的锚点集合（`kind:id`）
 * @param notes   - 原始数组
 * @param source  - `imported`（随包）/ `web`（网页）
 * @param allowResolved - 只有随包导入才采信 `resolved: true`（网页端不能标记，I-2）
 */
function insertNotes(review, targets, notes, source, allowResolved) {
  // 锚点来自数据库（snake_case），但建包路径手里是刚构造的 camelCase——两种都认，
  // 免得「随包评论一条都进不去」这种静默为零的错再犯一次
  const known = new Set(targets.map(target =>
    `${target.target_kind ?? target.targetKind}:${target.target_id ?? target.targetId}`))
  const inserted = []
  const skipped = []
  let stored = q.countNotes.get(review.id).n

  for (const [index, entry] of notes.entries()) {
    if (stored >= MAX_REVIEW_NOTES) {
      skipped.push({ index, reason: 'too-many' })
      continue
    }
    const record = typeof entry === 'object' && entry !== null ? entry : {}
    const body = typeof record.body === 'string' ? record.body.trim() : ''
    if (body === '') { skipped.push({ index, reason: 'empty-body' }); continue }
    if (body.length > MAX_REVIEW_BODY) { skipped.push({ index, reason: 'body-too-long' }); continue }
    const kind = record.targetKind
    if (kind !== 'shot' && kind !== 'clip' && kind !== 'timeline') {
      skipped.push({ index, reason: 'unknown-target-kind' })
      continue
    }
    const targetId = kind === 'timeline' ? 'timeline' : String(record.targetId ?? '')
    if (kind !== 'timeline' && !known.has(`${kind}:${targetId}`)) {
      skipped.push({ index, reason: 'unknown-target' })
      continue
    }
    let atMs = null
    if (record.atMs !== undefined && record.atMs !== null) {
      const value = record.atMs
      // 不夹到边界：夹出来的位置是假位置，评审人会对错地方
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > review.duration_ms) {
        skipped.push({ index, reason: 'out-of-range' })
        continue
      }
      atMs = Math.round(value)
    }
    const author = typeof record.author === 'string' && record.author.trim() !== ''
      ? record.author.trim().slice(0, MAX_REVIEW_AUTHOR)
      : '匿名'
    const note = {
      id: `nt_${randomUUID()}`,
      reviewId: review.id,
      targetKind: kind,
      targetId,
      atMs,
      author,
      body,
      // 服务端时间：不采信客户端时钟（评审人机器时区乱就会排到昨天）
      createdAt: nowIso(),
      resolved: allowResolved ? truthyResolved(record.resolved) : 0,
      source,
    }
    q.insertNote.run(note.id, note.reviewId, note.targetKind, note.targetId, note.atMs,
      note.author, note.body, note.createdAt, note.resolved, note.source)
    inserted.push(note)
    stored += 1
  }
  // `notes` 只给调用方拿「刚插的那条」（`POST notes` 要回它）；对外的导入接口只透出 imported/skipped
  return { imported: inserted.length, skipped, notes: inserted }
}

/** 数据库行 → 客户端 `ReviewNote` 形状（字段名照抄，客户端直接喂 `parseReviewNotes`）。 */
function noteView(row) {
  return {
    id: row.id,
    targetKind: row.target_kind,
    targetId: row.target_id,
    ...row.at_ms === null ? {} : { atMs: row.at_ms },
    author: row.author,
    body: row.body,
    createdAt: row.created_at,
    ...row.resolved === 1 ? { resolved: true } : {},
  }
}

// ---------------------------------------------------------------- 审片对象视图

function targetView(row) {
  return { targetKind: row.target_kind, targetId: row.target_id, index: row.idx, startMs: row.start_ms, endMs: row.end_ms }
}

function proxyFileName(review) {
  return `${slug(review.project_name, '项目')}-${slug(review.timeline_name, '时间轴')}-审片.mp4`
}

/** 与客户端 `ReviewManifest` 同字段（客户端会拿它算锚点、算角标）。 */
function manifestView(review, targets, notes) {
  return {
    formatVersion: 1,
    plugin: 'dsh-image-video',
    kind: 'review-package',
    exportedAt: review.created_at,
    project: { id: review.timeline_id, name: review.project_name },
    timeline: {
      id: review.timeline_id, name: review.timeline_name,
      durationMs: review.duration_ms, frameRate: review.frame_rate,
    },
    proxy: {
      fileName: proxyFileName(review),
      width: review.proxy_width, height: review.proxy_height,
      bitrateKbps: review.proxy_bitrate_kbps,
    },
    subtitle: review.subtitle_key === null ? null : { fileName: `${proxyFileName(review).replace(/\.[^.]+$/, '')}.srt` },
    targets: targets.map(targetView),
    notes: notes.map(noteView),
  }
}

async function loadReview(id) {
  const review = q.findReview.get(id)
  if (review === undefined) return undefined
  return review
}

function requireManageToken(req, review) {
  const header = req.headers.authorization
  const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  return tokenMatches(token, review.manage_token_hash)
}

// ---------------------------------------------------------------- 播放页

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 内联进 `<script>` 的 JSON：`</script>` 必须拆开，否则评论正文能闭合脚本（XSS）。 */
function scriptJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, '')
}

function fmtTimecode(ms) {
  const total = Math.max(0, ms) / 1000
  const minutes = Math.floor(total / 60)
  const seconds = Math.floor(total % 60)
  const tenths = Math.floor((total * 10) % 10)
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`
}

function renderPage(review, targets, notes) {
  const title = `${review.project_name} / ${review.timeline_name}`
  const duration = review.duration_ms
  const hasVtt = review.vtt_key !== null
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${escapeHtml(title)} · 审片</title>
<style>
  :root{--bg:#0b0d10;--panel:#15181d;--line:#282d35;--tx:#e8eaed;--tx2:#9aa3ad;--acc:#2f6fed;--ok:#2ea043;--warn:#d29922}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--tx);font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
  header{padding:14px 18px;border-bottom:1px solid var(--line);display:flex;gap:14px;align-items:baseline;flex-wrap:wrap}
  h1{margin:0;font-size:16px;font-weight:600}
  .meta{color:var(--tx2);font-size:12px}
  .wrap{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(320px,1fr);gap:16px;padding:16px}
  @media (max-width:960px){.wrap{grid-template-columns:1fr}}
  .player{background:var(--panel);border:1px solid var(--line);border-radius:10px;overflow:hidden}
  video{width:100%;display:block;background:#000;aspect-ratio:16/9}
  .ticks{position:relative;height:22px;border-top:1px solid var(--line);background:#101318}
  .tick{position:absolute;top:0;bottom:0;width:1px;background:var(--line)}
  .tick b{position:absolute;top:3px;left:3px;font-size:10px;font-weight:400;color:var(--tx2);white-space:nowrap}
  .tick:hover{background:var(--acc)}
  .bar{display:flex;gap:10px;align-items:center;padding:8px 10px;border-top:1px solid var(--line);font-variant-numeric:tabular-nums;font-size:12px;color:var(--tx2)}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:10px}
  .card h2{margin:0;padding:10px 12px;border-bottom:1px solid var(--line);font-size:13px;font-weight:600;display:flex;gap:8px;align-items:center}
  .card h2 em{font-style:normal;color:var(--tx2);font-weight:400;font-size:12px;margin-left:auto}
  form{padding:12px;display:flex;flex-direction:column;gap:8px;border-bottom:1px solid var(--line)}
  label{font-size:12px;color:var(--tx2);display:flex;flex-direction:column;gap:4px}
  input,select,textarea{background:#0f1216;border:1px solid var(--line);border-radius:8px;color:var(--tx);font:inherit;padding:8px 10px}
  textarea{min-height:76px;resize:vertical}
  .row{display:flex;gap:8px}
  .row>*{flex:1}
  button{background:var(--acc);border:0;border-radius:8px;color:#fff;font:inherit;font-weight:600;padding:9px 14px;cursor:pointer}
  button:disabled{opacity:.55;cursor:default}
  button.ghost{background:transparent;border:1px solid var(--line);color:var(--tx2);font-weight:400}
  .list{padding:12px;display:flex;flex-direction:column;gap:10px;max-height:min(56vh,560px);overflow:auto}
  .note{border:1px solid var(--line);border-radius:8px;padding:10px}
  .note.done{opacity:.66;border-style:dashed}
  .note .n-head{display:flex;gap:8px;align-items:center;font-size:12px;color:var(--tx2);margin-bottom:6px}
  .note .n-head a{color:var(--acc);text-decoration:none;font-variant-numeric:tabular-nums}
  .note .n-body{white-space:pre-wrap;overflow-wrap:anywhere}
  .badge{font-size:11px;padding:1px 6px;border-radius:99px;background:rgba(210,153,34,.16);color:var(--warn)}
  .badge.ok{background:rgba(46,160,67,.16);color:var(--ok)}
  .empty{color:var(--tx2);font-size:12px;padding:4px 0}
  .err{display:none;margin:0 16px;padding:10px 12px;border:1px solid rgba(220,80,80,.5);border-radius:8px;background:rgba(220,80,80,.12);color:#ffb4b4;font-size:13px}
  .err.on{display:block}
  footer{padding:0 18px 18px;color:var(--tx2);font-size:12px}
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(title)}</h1>
  <span class="meta">${targets.length} 个镜头 · ${fmtTimecode(duration)} · ${review.proxy_width}×${review.proxy_height} / ${review.proxy_bitrate_kbps}k</span>
  <span class="meta">${escapeHtml(review.status === 'ready' ? '已就绪' : '准备中')}</span>
</header>
<div id="err" class="err" role="alert"></div>
<main class="wrap">
  <section class="player">
    <video id="v" controls playsinline preload="metadata" src="/v1/reviews/${review.id}/proxy">
      ${hasVtt ? `<track id="sub" kind="subtitles" srclang="zh" label="中文字幕" default src="/v1/reviews/${review.id}/subtitle.vtt">` : ''}
    </video>
    <div class="ticks" id="ticks"></div>
    <div class="bar"><span id="tc">0:00.0</span><span>·</span><span id="pos">当前镜头 1</span><span style="margin-left:auto"><a href="/v1/reviews/${review.id}/notes.json" style="color:var(--tx2)">下载评论 JSON</a></span></div>
  </section>
  <aside>
    <section class="card">
      <h2>留一条意见 <em id="count"></em></h2>
      <form id="f">
        <div class="row">
          <label>锚点<select id="anchor"></select></label>
        </div>
        <div class="row">
          <label>名字（可空）<input id="author" maxlength="${MAX_REVIEW_AUTHOR}" placeholder="匿名"></label>
        </div>
        <label>正文<textarea id="body" maxlength="${MAX_REVIEW_BODY}" placeholder="哪里不对、怎么改，写具体一点" required></textarea></label>
        <div class="row"><button id="send" type="submit">提交</button><button id="reload" type="button" class="ghost">刷新列表</button></div>
      </form>
      <div class="list" id="list"></div>
    </section>
  </aside>
</main>
<footer>链接即凭据，别人拿到链接就能看片留言；作者可在本地「审片意见」面板标记已处理。</footer>
<script>
const REVIEW_ID = ${scriptJson(review.id)};
const DURATION = ${Number(duration)};
const TARGETS = ${scriptJson(targets.map(targetView))};
const NOTES = ${scriptJson(notes.map(noteView))};
const v = document.getElementById('v');
const ticks = document.getElementById('ticks');
const list = document.getElementById('list');
const tc = document.getElementById('tc');
const pos = document.getElementById('pos');
const anchor = document.getElementById('anchor');
const err = document.getElementById('err');

function showError(text) { err.textContent = text; err.classList.add('on'); }
function clearError() { err.classList.remove('on'); }
const tcOf = ${fmtTimecode.toString()};

// 进度条打点：按锚点起点放刻度，点一下跳到该镜头
for (const t of TARGETS) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'tick';
  el.style.left = Math.min(100, (t.startMs / Math.max(1, DURATION)) * 100) + '%';
  el.title = '镜头 ' + t.index + ' · ' + tcOf(t.startMs);
  el.setAttribute('aria-label', el.title);
  el.addEventListener('click', () => { v.currentTime = t.startMs / 1000; });
  ticks.appendChild(el);
}

anchor.innerHTML = '<option value="timeline:timeline">整条时间轴</option>' +
  TARGETS.map(t => '<option value="' + t.targetKind + ':' + t.targetId + '">镜头 ' + t.index + '</option>').join('');

function currentTarget() {
  const ms = v.currentTime * 1000;
  let hit;
  for (const t of TARGETS) if (ms >= t.startMs && ms <= t.endMs) hit = t;
  return hit;
}

// 锚点默认跟随播放头；用户手动选过之后就不再抢他的选择（改一个镜头时不来回跳）
let anchorTouched = false;
anchor.addEventListener('change', () => { anchorTouched = true; });
function followPlayhead() {
  if (anchorTouched) return;
  const hit = currentTarget();
  anchor.value = hit ? hit.targetKind + ':' + hit.targetId : 'timeline:timeline';
}

function render() {
  const sorted = [...NOTES].sort((a, b) => (a.atMs ?? 0) - (b.atMs ?? 0));
  document.getElementById('count').textContent = sorted.length === 0 ? '还没有意见' : sorted.length + ' 条';
  list.innerHTML = sorted.length === 0
    ? '<p class="empty">还没有评论。点进度条上的刻度可以跳到某个镜头。</p>'
    : sorted.map(n => {
        const target = n.targetKind === 'timeline' ? undefined : TARGETS.find(t => t.targetKind === n.targetKind && t.targetId === n.targetId);
        const where = n.targetKind === 'timeline' ? '整条时间轴' : (target ? '镜头 ' + target.index : '镜头已删除');
        return '<article class="note' + (n.resolved ? ' done' : '') + '">' +
          '<div class="n-head">' +
            (n.atMs === undefined ? '<span>' + where + '</span>' : '<a href="#" data-ms="' + n.atMs + '">' + tcOf(n.atMs) + '</a><span>' + where + '</span>') +
            '<span>' + escapeHtml(n.author) + '</span>' +
            (n.resolved ? '<span class="badge ok">已处理</span>' : '') +
          '</div><div class="n-body">' + escapeHtml(n.body) + '</div></article>';
      }).join('');
  for (const link of list.querySelectorAll('[data-ms]')) {
    link.addEventListener('click', event => {
      event.preventDefault();
      v.currentTime = Number(link.dataset.ms) / 1000;
      v.pause();
    });
  }
}

function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

v.addEventListener('timeupdate', () => {
  tc.textContent = tcOf(v.currentTime * 1000);
  const hit = currentTarget();
  pos.textContent = hit ? '当前镜头 ' + hit.index : '两镜之间';
  followPlayhead();
});
v.addEventListener('error', () => showError('视频加载失败：链接可能已过期，或网络中断。'));

document.getElementById('send').addEventListener('click', async event => {
  event.preventDefault();
  clearError();
  const body = document.getElementById('body').value.trim();
  if (body === '') { showError('正文不能为空。'); return; }
  const [kind, targetId] = anchor.value.split(':');
  const hit = currentTarget();
  const payload = {
    targetKind: kind, targetId,
    ...kind === 'timeline' ? {} : hit && hit.targetKind === kind && hit.targetId === targetId ? { atMs: Math.round(v.currentTime * 1000) } : {},
    author: document.getElementById('author').value.trim(),
    body,
  };
  const button = document.getElementById('send');
  button.disabled = true;
  try {
    const response = await fetch('/v1/reviews/' + REVIEW_ID + '/notes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) { showError(data.error?.message ?? ('提交失败（' + response.status + '）')); return; }
    NOTES.push(data.note);
    document.getElementById('body').value = '';
    render();
  } catch {
    showError('提交失败：网络中断。内容还在，可以稍后重试。');
  } finally {
    button.disabled = false;
  }
});

document.getElementById('reload').addEventListener('click', async () => {
  clearError();
  try {
    const response = await fetch('/v1/reviews/' + REVIEW_ID + '/notes.json');
    const data = await response.json();
    if (!response.ok) { showError(data.error?.message ?? '读取失败'); return; }
    NOTES.length = 0; NOTES.push(...data.notes);
    render();
  } catch { showError('读取失败：网络中断。'); }
});

render();
</script>
</body>
</html>`
}

// ---------------------------------------------------------------- 路由

const server = createServer(async (req, res) => {
  const started = Date.now()
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
  const path = url.pathname
  let status = 500
  const originalWriteHead = res.writeHead.bind(res)
  res.writeHead = (code, ...rest) => { status = code; return originalWriteHead(code, ...rest) }

  try {
    await route(req, res, url, path)
  } catch (error) {
    const code = error && typeof error === 'object' ? error.code : undefined
    if (code === 'PAYLOAD_TOO_LARGE') {
      fail(res, 413, 'PAYLOAD_TOO_LARGE', error.message)
    } else if (code === 'MEDIA_TOO_LARGE') {
      fail(res, 413, 'MEDIA_TOO_LARGE', '代理视频超过大小上限')
    } else if (code === 'INVALID_JSON') {
      fail(res, 400, 'INVALID_JSON', error.message)
    } else {
      console.error(new Date().toISOString(), 'unhandled', error)
      if (!res.headersSent) fail(res, 500, 'INTERNAL', '服务内部错误')
    }
  } finally {
    // 日志只记方法/路径（`/r/<id>` 脱敏）与耗时；token 一律不进日志
    const logged = path.replace(/^\/r\/[^/]+$/, '/r/:id').replace(/^\/v1\/upload\/[^/]+$/, '/v1/upload/:id')
    console.log(JSON.stringify({ t: new Date().toISOString(), m: req.method, p: logged, s: status, ms: Date.now() - started }))
  }
})

async function route(req, res, url, path) {
  const method = req.method ?? 'GET'

  // ---- 播放页（公开）----
  if (method === 'GET' && /^\/r\/[^/]+$/.test(path)) {
    const id = path.split('/')[2]
    const review = await loadReview(id)
    if (review === undefined) return fail(res, 404, 'REVIEW_NOT_FOUND', '这条审片链接不存在或已过期')
    const targets = q.targets.all(id)
    const notes = q.notes.all(id)
    const html = renderPage(review, targets, notes)
    const body = Buffer.from(html, 'utf8')
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      // 页面只允许自己的脚本（内联），不允许外链——减少把审片页变成投递点的机会
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'",
    })
    res.end(body)
    return
  }
  if (method === 'GET' && path === '/') {
    return sendJson(res, 200, { service: 'p2-3-review', status: 'ok' })
  }
  if (method === 'GET' && path === '/healthz') {
    return sendJson(res, 200, { ok: true })
  }

  // ---- 建审片对象（客户端调用，公开但限速）----
  if (method === 'POST' && path === '/v1/reviews') {
    if (rateLimited(`create:${clientIp(req)}`, 20)) {
      return fail(res, 429, 'RATE_LIMITED', '建包太频繁，请稍后再试')
    }
    const payload = await readJson(req)
    const projectName = String(payload.projectName ?? '').trim()
    const timelineId = String(payload.timelineId ?? '').trim()
    const timelineName = String(payload.timelineName ?? '').trim()
    const durationMs = intOrNull(payload.durationMs)
    const frameRate = intOrNull(payload.frameRate)
    const proxy = typeof payload.proxy === 'object' && payload.proxy !== null ? payload.proxy : {}
    const width = intOrNull(proxy.width)
    const height = intOrNull(proxy.height)
    const bitrateKbps = intOrNull(proxy.bitrateKbps)
    if (projectName === '' || timelineId === '' || timelineName === '') {
      return fail(res, 422, 'MISSING_FIELD', 'projectName / timelineId / timelineName 必填')
    }
    if (durationMs === null || durationMs <= 0 || frameRate === null || frameRate <= 0) {
      return fail(res, 422, 'MISSING_FIELD', 'durationMs / frameRate 必须是正数')
    }
    if (width === null || height === null || bitrateKbps === null) {
      return fail(res, 422, 'MISSING_FIELD', 'proxy.width / proxy.height / proxy.bitrateKbps 必填')
    }
    const rawTargets = Array.isArray(payload.targets) ? payload.targets : []
    if (rawTargets.length === 0) {
      // 客户端已在本地拦（没有画面片段不给导出），后端兜底：不建一个没有镜头的空审片
      return fail(res, 422, 'EMPTY_TIMELINE', 'targets 为空：这条时间轴还没有画面片段')
    }
    const targets = []
    for (const [index, entry] of rawTargets.entries()) {
      const record = typeof entry === 'object' && entry !== null ? entry : {}
      const kind = record.targetKind
      const targetId = String(record.targetId ?? '')
      if ((kind !== 'shot' && kind !== 'clip') || targetId === '') {
        return fail(res, 422, 'BAD_TARGET', `targets[${index}] 的 targetKind 只认 shot/clip，且 targetId 必填`)
      }
      const startMs = intOrNull(record.startMs)
      const endMs = intOrNull(record.endMs)
      if (startMs === null || endMs === null || startMs < 0 || endMs < startMs) {
        return fail(res, 422, 'BAD_TARGET', `targets[${index}] 的 startMs/endMs 不合法`)
      }
      targets.push({ targetKind: kind, targetId, index: intOrNull(record.index) ?? index + 1, startMs, endMs })
    }

    const id = newReviewId()
    const manageToken = newManageToken()
    const createdAt = nowIso()
    const expiresAt = new Date(Date.now() + TTL_DAYS * 86_400_000).toISOString()
    db.exec('BEGIN')
    try {
      q.insertReview.run(id, projectName, timelineId, timelineName, durationMs, frameRate,
        width, height, bitrateKbps, createdAt, expiresAt, sha256(manageToken))
      for (const target of targets) {
        q.insertTarget.run(id, target.targetKind, target.targetId, target.index, target.startMs, target.endMs)
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    const review = await loadReview(id)
    const uploadUrl = `${PUBLIC_BASE}/v1/upload/${id}?token=${encodeURIComponent(manageToken)}`
    let quickImport
    if (Array.isArray(payload.notes) && payload.notes.length > 0) {
      // 文档：`notes` 是「随包评论」的快捷入口，等价于紧接着调一次 notes:import
      const applied = insertNotes(review, q.targets.all(id), payload.notes, 'imported', true)
      quickImport = { imported: applied.imported, skipped: applied.skipped }
    }
    return sendJson(res, 201, {
      reviewId: id,
      reviewUrl: `${PUBLIC_BASE}/r/${id}`,
      uploadUrl,
      uploadExpiresAt: new Date(Date.now() + UPLOAD_TTL_MS).toISOString(),
      manageToken,
      ...quickImport === undefined ? {} : { import: quickImport },
    })
  }

  // ---- 直传（作者侧）：原始流写盘，不把 300MB 读进内存 ----
  if (method === 'PUT' && /^\/v1\/upload\/[^/]+$/.test(path)) {
    const id = path.split('/')[3]
    const review = await loadReview(id)
    if (review === undefined) return fail(res, 404, 'REVIEW_NOT_FOUND', '审片对象不存在')
    if (!tokenMatches(url.searchParams.get('token') ?? '', review.manage_token_hash)) {
      return fail(res, 403, 'BAD_UPLOAD_TOKEN', 'uploadUrl 无效（token 不对）')
    }
    if (Date.now() - Date.parse(review.created_at) > UPLOAD_TTL_MS) {
      return fail(res, 410, 'UPLOAD_EXPIRED', 'uploadUrl 已过期：重新建包再传')
    }
    if (review.status === 'ready' && review.proxy_key !== null) {
      // 一次审片 = 一条链接：不允许原地换 proxy（旧评论的时间码会指向另一版画面）
      return fail(res, 409, 'ALREADY_UPLOADED', '这条审片已经上传过代理视频；要换片请重新建包')
    }
    const type = String(req.headers['content-type'] ?? '')
    if (!type.startsWith('video/mp4')) {
      return fail(res, 415, 'BAD_MEDIA_TYPE', `代理视频必须是 video/mp4（收到 ${type || '空'}）`)
    }
    const declared = Number(req.headers['content-length'] ?? '0')
    if (Number.isFinite(declared) && declared > MAX_PROXY_BYTES) {
      return fail(res, 413, 'MEDIA_TOO_LARGE', `代理视频 ${declared} 字节，超过 ${MAX_PROXY_BYTES} 上限`)
    }
    const fileName = 'proxy.mp4'
    const stored = await blobPut(id, fileName, req, MAX_PROXY_BYTES)
    if (stored.bytes === 0) {
      await unlink(blobPath(stored.key)).catch(() => {})
      return fail(res, 422, 'EMPTY_MEDIA', '代理视频是空的')
    }
    q.setUpload.run(stored.key, stored.bytes, id)
    res.writeHead(204)
    res.end()
    return
  }

  // ---- 媒体与下载（公开）----
  if (method === 'GET' || method === 'HEAD') {
    const mediaMatch = /^\/media\/(rv_[a-z2-7]+)\/([A-Za-z0-9._-]+)$/.exec(path)
    if (mediaMatch !== null) return serveMedia(req, res, `${mediaMatch[1]}/${mediaMatch[2]}`)
    const proxyMatch = /^\/v1\/reviews\/([^/]+)\/proxy$/.exec(path)
    if (proxyMatch !== null) {
      const review = await loadReview(proxyMatch[1])
      if (review === undefined) return fail(res, 404, 'REVIEW_NOT_FOUND', '这条审片链接不存在或已过期')
      if (review.proxy_key === null) return fail(res, 409, 'REVIEW_NOT_READY', '代理视频还没上传完')
      return serveMedia(req, res, review.proxy_key)
    }
    const vttMatch = /^\/v1\/reviews\/([^/]+)\/subtitle\.vtt$/.exec(path)
    if (vttMatch !== null) {
      const review = await loadReview(vttMatch[1])
      if (review === undefined || review.vtt_key === null) return fail(res, 404, 'SUBTITLE_NOT_FOUND', '这条审片没有字幕')
      return serveMedia(req, res, review.vtt_key)
    }
    const manifestMatch = /^\/v1\/reviews\/([^/]+)\/manifest$/.exec(path)
    if (manifestMatch !== null) {
      const review = await loadReview(manifestMatch[1])
      if (review === undefined) return fail(res, 404, 'REVIEW_NOT_FOUND', '这条审片链接不存在或已过期')
      return sendJson(res, 200, manifestView(review, q.targets.all(review.id), q.notes.all(review.id)))
    }
    const notesMatch = /^\/v1\/reviews\/([^/]+)\/notes\.json$/.exec(path)
    if (notesMatch !== null) {
      const review = await loadReview(notesMatch[1])
      if (review === undefined) return fail(res, 404, 'REVIEW_NOT_FOUND', '这条审片链接不存在或已过期')
      return sendJson(res, 200, { notes: q.notes.all(review.id).map(noteView) })
    }
  }

  // ---- 网页留言（公开，限速）----
  const postNoteMatch = /^\/v1\/reviews\/([^/]+)\/notes$/.exec(path)
  if (method === 'POST' && postNoteMatch !== null) {
    if (rateLimited(`note:${clientIp(req)}`, 30)) {
      return fail(res, 429, 'RATE_LIMITED', '留言太频繁，请稍后再试')
    }
    const review = await loadReview(postNoteMatch[1])
    if (review === undefined) return fail(res, 404, 'REVIEW_NOT_FOUND', '这条审片链接不存在或已过期')
    if (review.status !== 'ready') return fail(res, 409, 'REVIEW_NOT_READY', '审片还没就绪（作者正在上传），稍后再留')
    const payload = await readJson(req)
    const result = insertNotes(review, q.targets.all(review.id), [payload], 'web', false)
    if (result.imported === 0) {
      const reason = result.skipped[0]?.reason ?? 'empty-body'
      const messages = {
        'empty-body': '正文不能为空',
        'body-too-long': `正文超过 ${MAX_REVIEW_BODY} 字`,
        'unknown-target-kind': '锚点类型不认识（只认 shot / clip / timeline）',
        'unknown-target': '这个镜头不在本片里',
        'out-of-range': `时间码超出 0–${review.duration_ms}ms`,
        'too-many': `这条审片最多 ${MAX_REVIEW_NOTES} 条评论`,
      }
      const status = reason === 'too-many' ? 409 : 422
      const code = reason === 'too-many' ? 'NOTE_LIMIT_REACHED' : reason === 'out-of-range' ? 'OUT_OF_RANGE'
        : reason === 'unknown-target' ? 'UNKNOWN_TARGET' : reason === 'body-too-long' ? 'BODY_TOO_LONG'
          : reason === 'unknown-target-kind' ? 'UNKNOWN_TARGET_KIND' : 'EMPTY_BODY'
      return fail(res, status, code, messages[reason] ?? '评论未通过校验', { index: 0, reason })
    }
    // 从库里读回再出站：`insertNotes` 手里是 camelCase 的内存对象，`noteView` 吃的是数据库行
    const row = q.notes.all(review.id).find(entry => entry.id === result.notes[0].id)
    return sendJson(res, 201, { note: noteView(row) })
  }

  // ---- 字幕（作者侧）----
  const subtitleMatch = /^\/v1\/reviews\/([^/]+)\/subtitle$/.exec(path)
  if (method === 'PUT' && subtitleMatch !== null) {
    const review = await loadReview(subtitleMatch[1])
    if (review === undefined) return fail(res, 404, 'REVIEW_NOT_FOUND', '审片对象不存在')
    if (!requireManageToken(req, review)) return fail(res, 403, 'BAD_MANAGE_TOKEN', '需要 manageToken（Authorization: Bearer）')
    if (review.status !== 'pending') return fail(res, 409, 'REVIEW_NOT_PENDING', '只有还没就绪的审片能写字幕')
    const raw = await readBody(req, MAX_SRT_BYTES)
    const text = raw.toString('utf8').replace(/^\uFEFF/, '')
    if (text.trim() === '') return fail(res, 422, 'EMPTY_SUBTITLE', '字幕内容是空的')
    const key = `${review.id}/subtitle.srt`
    await mkdir(reviewDir(review.id), { recursive: true })
    await writeFile(blobPath(key), text, 'utf8')
    q.setSubtitle.run(key, review.id)
    res.writeHead(204)
    res.end()
    return
  }

  // ---- 随包评论导入（作者侧）----
  const importMatch = /^\/v1\/reviews\/([^/]+)\/notes:import$/.exec(path)
  if (method === 'POST' && importMatch !== null) {
    const review = await loadReview(importMatch[1])
    if (review === undefined) return fail(res, 404, 'REVIEW_NOT_FOUND', '审片对象不存在')
    if (!requireManageToken(req, review)) return fail(res, 403, 'BAD_MANAGE_TOKEN', '需要 manageToken（Authorization: Bearer）')
    const payload = await readJson(req)
    if (!Array.isArray(payload.notes)) return fail(res, 422, 'INVALID_NOTES', 'notes 必须是数组')
    if (payload.notes.length > MAX_REVIEW_NOTES) {
      return fail(res, 422, 'TOO_MANY_NOTES', `一次最多导入 ${MAX_REVIEW_NOTES} 条`)
    }
    const applied = insertNotes(review, q.targets.all(review.id), payload.notes, 'imported', true)
    return sendJson(res, 200, { imported: applied.imported, skipped: applied.skipped })
  }

  // ---- 就绪（作者侧）：校验 proxy 存在、把 SRT 转出 vtt ----
  const finalizeMatch = /^\/v1\/reviews\/([^/]+)\/finalize$/.exec(path)
  if (method === 'POST' && finalizeMatch !== null) {
    const review = await loadReview(finalizeMatch[1])
    if (review === undefined) return fail(res, 404, 'REVIEW_NOT_FOUND', '审片对象不存在')
    if (!requireManageToken(req, review)) return fail(res, 403, 'BAD_MANAGE_TOKEN', '需要 manageToken（Authorization: Bearer）')
    if (review.proxy_key === null) return fail(res, 409, 'NO_PROXY', '还没上传代理视频：先 PUT uploadUrl')
    const info = await blobStat(review.proxy_key)
    if (info === undefined || info.size === 0) return fail(res, 409, 'NO_PROXY', '代理视频文件不存在或为空')
    if (info.size > MAX_PROXY_BYTES) return fail(res, 413, 'MEDIA_TOO_LARGE', '代理视频超过大小上限')
    if (review.subtitle_key !== null) {
      // 浏览器 <track> 只认 WebVTT：在这里转一次落盘，页面直接挂 vtt
      const srt = await readFile(blobPath(review.subtitle_key), 'utf8')
      const vttKey = `${review.id}/subtitle.vtt`
      await writeFile(blobPath(vttKey), srtToVtt(srt), 'utf8')
      q.setVtt.run(vttKey, review.id)
    }
    q.setReady.run(review.id)
    const updated = await loadReview(review.id)
    return sendJson(res, 200, { reviewUrl: `${PUBLIC_BASE}/r/${updated.id}` })
  }

  // ---- 删包（作者侧）----
  const deleteMatch = /^\/v1\/reviews\/([^/]+)$/.exec(path)
  if (method === 'DELETE' && deleteMatch !== null) {
    const review = await loadReview(deleteMatch[1])
    if (review === undefined) return fail(res, 404, 'REVIEW_NOT_FOUND', '审片对象不存在')
    // 没有 token 用 403 而不是 404：作者要能看懂是哪一步错了
    if (!requireManageToken(req, review)) return fail(res, 403, 'BAD_MANAGE_TOKEN', '需要 manageToken（Authorization: Bearer）')
    q.deleteReview.run(review.id)
    await blobDelete(review.id)
    res.writeHead(204)
    res.end()
    return
  }

  return fail(res, 404, 'NOT_FOUND', `没有这个接口：${method} ${path}`)
}

// ---------------------------------------------------------------- 保留期清理

async function sweepExpired() {
  const ids = q.expired.all(nowIso())
  for (const row of ids) {
    q.deleteReview.run(row.id)
    await blobDelete(row.id)
    console.log(JSON.stringify({ t: nowIso(), swept: row.id }))
  }
  return ids.length
}

await sweepExpired()
const sweepTimer = setInterval(() => { void sweepExpired() }, 3_600_000)
sweepTimer.unref?.()

server.listen(PORT, HOST, () => {
  const address = server.address()
  const actual = typeof address === 'object' && address !== null ? address.port : PORT
  console.log(JSON.stringify({
    t: nowIso(), service: 'p2-3-review', listening: `http://${HOST}:${actual}`,
    publicBase: PUBLIC_BASE, dataDir: DATA_DIR, ttlDays: TTL_DAYS,
  }))
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => {
      try { db.close() } catch { /* 已关 */ }
      process.exit(0)
    })
  })
}
