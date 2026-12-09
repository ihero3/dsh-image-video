/**
 * B2 liblib.tv 技能抓取（离线工具，不进宿主运行时）。
 *
 * 站点页面是 JS 渲染的，但它的公开接口可直接取到结构化数据：
 *   POST https://api.liblib.tv/api/community/skill/template/feed/stream  {page,pageSize}
 *   GET  https://api.liblib.tv/api/community/skill/template/detail?templateUuid=&version=
 * 详情里的 `snapshotData` 是 JSON 字符串，其中 `markdownContent` 就是方法论正文。
 *
 * 运行：
 *   node scripts/fetch-liblib-skill-seed.mjs --limit 60 \
 *     --out ../threerouter-sub2api/backend/cmd/skill-library-seed/seed.liblib.json \
 *     --report ../threerouter-sub2api/backend/cmd/skill-library-seed/seed.liblib.report.json
 *
 * 版权由商务单独谈判；这里逐条保留 origin=liblib.tv、sourceUrl 与 collectedAt，
 * 便于后续逐条授权或批量下架。质量不合格的条目直接拒收并写进报告。
 */
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

const API = 'https://api.liblib.tv'
const VERSION = '1.0.0'
const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u
const VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$/u
const MIN_PROMPT = 200
const MAX_PROMPT = 40_000

const { values } = parseArgs({
  options: {
    limit: { type: 'string', default: '60' },
    pageSize: { type: 'string', default: '20' },
    concurrency: { type: 'string', default: '5' },
    delay: { type: 'string', default: '120' },
    out: { type: 'string', default: '../threerouter-sub2api/backend/cmd/skill-library-seed/seed.liblib.json' },
    report: { type: 'string', default: '../threerouter-sub2api/backend/cmd/skill-library-seed/seed.liblib.report.json' },
  },
  strict: true,
})

const limit = Number(values.limit)
const pageSize = Number(values.pageSize)
const concurrency = Number(values.concurrency)
const delay = Number(values.delay)
if (!Number.isInteger(limit) || limit < 1 || limit > 2000) throw new Error('--limit 需在 1..2000')
if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) throw new Error('--pageSize 需在 1..50')
if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 10) throw new Error('--concurrency 需在 1..10')
if (!Number.isInteger(delay) || delay < 0 || delay > 5000) throw new Error('--delay 需在 0..5000（毫秒）')

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** 公开接口偶发 5xx / 超时，重试 2 次；仍失败才当作拒收，不让单条拖垮整批。 */
async function withRetry(task, path) {
  let lastError
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await task()
    } catch (error) {
      lastError = error
      await sleep(delay * (attempt + 1))
    }
  }
  throw new Error(`${path}: ${String(lastError?.message ?? lastError)}`)
}

async function postJSON(path, body) {
  return withRetry(async () => {
    const response = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://www.liblib.tv' },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const parsed = await response.json()
    if (parsed.code !== 0) throw new Error(`code=${parsed.code} msg=${parsed.msg ?? ''}`)
    return parsed.data
  }, path)
}

async function getJSON(path) {
  return withRetry(async () => {
    const response = await fetch(`${API}${path}`, { headers: { Origin: 'https://www.liblib.tv' } })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const parsed = await response.json()
    if (parsed.code !== 0) throw new Error(`code=${parsed.code} msg=${parsed.msg ?? ''}`)
    return parsed.data
  }, path)
}

/** 拉 feed 直到拿够 limit 条（或没有更多）。 */
async function collectMeta() {
  const out = []
  for (let page = 1; out.length < limit; page++) {
    const data = await postJSON('/api/community/skill/template/feed/stream', { page, pageSize })
    const list = data?.list ?? []
    if (list.length === 0) break
    out.push(...list.slice(0, limit - out.length))
    if (page % 10 === 0) process.stderr.write(`目录 ${page} 页，已收 ${out.length} 条元数据\n`)
    if (data.hasMore !== true) break
    await sleep(delay)
  }
  return out
}

/** 详情页里的 snapshotData 是 JSON 字符串，正文在 markdownContent。 */
async function fetchPrompt(meta) {
  const query = new URLSearchParams({ templateUuid: meta.templateUuid })
  if (meta.version) query.set('version', meta.version)
  const data = await getJSON(`/api/community/skill/template/detail?${query.toString()}`)
  const snapshot = JSON.parse(data?.skill?.snapshotData ?? '{}')
  return typeof snapshot.markdownContent === 'string' ? snapshot.markdownContent.trim() : ''
}

/** 分类与 kind 只做保守推断：拿不准就归 director/通用，不把错误分类写进库。 */
function classify(meta) {
  const text = `${meta.name ?? ''} ${meta.description ?? ''} ${meta.useScenario ?? ''}`
  const reverse = /反推|逆向|解析|提取|还原|参考图|图片提示词/.test(text)
  let category = '通用'
  if (/分镜|导演|剧本|镜头/.test(text)) category = '分镜'
  else if (/字幕|文案/.test(text)) category = '文案'
  else if (/封面|海报/.test(text)) category = '封面'
  else if (reverse) category = '逆向'
  else if (/视频|运镜|光影/.test(text)) category = '视频'
  return { kind: reverse ? 'reverse' : 'director', category }
}

/** 逐条质量抽检：沿用 skill-pack 的"逐条拒收"纪律，坏条目进报告不进库。 */
function normalize(meta, prompt) {
  if (!prompt) return { reason: 'empty_prompt' }
  if (prompt.length < MIN_PROMPT) return { reason: `prompt_too_short(${prompt.length})` }
  if (prompt.length > MAX_PROMPT) return { reason: `prompt_too_long(${prompt.length})` }
  const name = String(meta.name ?? '').trim()
  if (!name || name.length > 100) return { reason: 'invalid_name' }
  const slug = `libtv-${String(meta.templateUuid ?? '').replace(/[^A-Za-z0-9_-]/g, '')}`
  if (!SLUG_RE.test(slug)) return { reason: 'invalid_slug' }
  const version = VERSION_RE.test(String(meta.version ?? '')) ? meta.version : VERSION
  const description = String(meta.description ?? meta.useScenario ?? '').trim().slice(0, 500) || '来自 liblib.tv 的技能方法论'
  const { kind, category } = classify(meta)
  // 导航文字的典型特征：短行且全是入口词。正文够长时这类噪声占比极低，不必逐行砍。
  const navHits = (prompt.match(/^(登录|注册|首页|下载APP|关注我们)$/gmu) ?? []).length
  if (navHits > 10) return { reason: `nav_noise(${navHits})` }
  return {
    entry: {
      slug,
      kind,
      name,
      description,
      prompt,
      version,
      visibility: 'official',
      origin: 'liblib.tv',
      sourceUrl: `https://www.liblib.tv/skill/share?uuid=${meta.skillUuid}`,
      labels: ['liblib.tv', category, meta.nickname ? `作者:${String(meta.nickname).slice(0, 30)}` : '社区'].filter(Boolean),
    },
  }
}

const collectedAt = new Date().toISOString()
const meta = await collectMeta()
const definitions = []
const rejected = []
const errors = []

// 小并发 + 批间节流：公开接口，别把站点打疼。
let fetchedCount = 0
for (let index = 0; index < meta.length; index += concurrency) {
  const batch = meta.slice(index, index + concurrency)
  const results = await Promise.allSettled(batch.map(async item => {
    try {
      return normalize(item, await fetchPrompt(item))
    } catch (error) {
      return { reason: `fetch_error:${String(error.message).slice(0, 80)}` }
    }
  }))
  results.forEach((result, offset) => {
    const item = batch[offset]
    fetchedCount++
    if (result.status === 'fulfilled' && result.value.entry !== undefined) {
      definitions.push(result.value.entry)
    } else {
      const reason = result.status === 'fulfilled' ? result.value.reason : `exception:${result.reason?.message ?? ''}`
      rejected.push({ templateUuid: item.templateUuid, name: item.name ?? '', reason })
    }
  })
  if (fetchedCount % 100 < concurrency || fetchedCount === meta.length) {
    process.stderr.write(`详情 ${fetchedCount}/${meta.length}，已收 ${definitions.length}\n`)
  }
  await sleep(delay)
}

const seed = { schemaVersion: 1, source: 'liblib.tv', version: VERSION, definitions }
const report = {
  collectedAt,
  api: API,
  requested: limit,
  concurrency,
  delayMs: delay,
  fetched: meta.length,
  accepted: definitions.length,
  rejected: rejected.length,
  rejections: rejected,
  errors,
}

await writeFile(resolve(process.cwd(), values.out), `${JSON.stringify(seed, null, 2)}\n`, 'utf8')
await writeFile(resolve(process.cwd(), values.report), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
console.log(JSON.stringify({ out: values.out, report: values.report, ...report, errors: undefined }, null, 2))
