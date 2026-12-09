/**
 * B2 尾巴：把 liblib.tv 抓取时被拒的「案例视频型」条目整理成**案例清单**（离线工具）。
 *
 * 背景：全量 1774 条里 903 条有方法论正文（`snapshotData.markdownContent`），已进技能库；
 * 另外 871 条没有正文——抽样确认它们不是"抓失败了"，而是**画布案例 / 成片案例**：
 * `snapshotData` 里只有 `canvasCaseUrl`、`productionCaseUrls`、`coverUrl`，本来就没有 SOP。
 *
 * 这批内容不能进技能库（插件会按 `empty_prompt` 逐条拒收），但直接丢掉等于把一次全量
 * 抓取的成果扔了。这里把它们降级整理成一份**案例清单**：只留可展示、可追溯的元数据
 * （名字 / 描述 / 封面 / 画布链接 / 成片链接 / 作者 / 标签 / 播放量），供将来做
 * "案例参考" 这类独立展示面，或交给商务逐条谈授权。
 *
 * 运行：
 *   node scripts/collect-liblib-cases.mjs \
 *     --report ../threerouter-sub2api/backend/cmd/skill-library-seed/seed.liblib.report.json \
 *     --out ../threerouter-sub2api/backend/cmd/skill-library-seed/seed.liblib.cases.json
 *
 * 版权口径同 B2：逐条保留 sourceUrl 与作者，可批量下架；不承诺与 LibTV 成片一致。
 */
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

const API = 'https://api.liblib.tv'

const { values } = parseArgs({
  options: {
    report: { type: 'string', default: '../threerouter-sub2api/backend/cmd/skill-library-seed/seed.liblib.report.json' },
    out: { type: 'string', default: '../threerouter-sub2api/backend/cmd/skill-library-seed/seed.liblib.cases.json' },
    concurrency: { type: 'string', default: '5' },
    delay: { type: 'string', default: '120' },
    limit: { type: 'string', default: '0' },
  },
  strict: true,
})

const concurrency = Number(values.concurrency)
const delay = Number(values.delay)
const limit = Number(values.limit)
if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 10) throw new Error('--concurrency 需在 1..10')
if (!Number.isInteger(delay) || delay < 0 || delay > 5000) throw new Error('--delay 需在 0..5000（毫秒）')
if (!Number.isInteger(limit) || limit < 0) throw new Error('--limit 需为 >= 0 的整数（0 表示全量）')

const sleep = ms => new Promise(done => setTimeout(done, ms))

/** 公开接口偶发 5xx / 超时，重试 2 次；仍失败只记一条 error，不让整批断掉。 */
async function getJSON(path) {
  let lastError
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(`${API}${path}`, { headers: { Origin: 'https://www.liblib.tv' } })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const parsed = await response.json()
      if (parsed.code !== 0) throw new Error(`code=${parsed.code} msg=${parsed.msg ?? ''}`)
      return parsed.data
    } catch (error) {
      lastError = error
      await sleep(delay * (attempt + 1))
    }
  }
  throw new Error(`${path}: ${String(lastError?.message ?? lastError)}`)
}

function text(value, max) {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, max)
}

/** 成片链接可能是数组、对象或单串；统一成字符串数组并去重。 */
function urls(value) {
  const out = []
  const push = item => {
    if (typeof item === 'string' && item.trim() !== '' && !out.includes(item.trim())) out.push(item.trim())
  }
  if (Array.isArray(value)) value.forEach(push)
  else if (value && typeof value === 'object') Object.values(value).forEach(push)
  else push(value)
  return out
}

/** 从详情响应里抽出一条案例记录（只留能展示与追溯的字段）。 */
function toCase(meta, detail) {
  const skill = detail?.skill ?? {}
  let snapshot = {}
  try {
    snapshot = typeof skill.snapshotData === 'string' ? JSON.parse(skill.snapshotData) : (skill.snapshotData ?? {})
  } catch {
    snapshot = {}
  }
  const cover = text(snapshot.coverUrl ?? skill.coverUrl, 500)
  const canvasCase = text(snapshot.canvasCaseUrl, 500)
  const videos = urls(snapshot.productionCaseUrls)
  const name = text(skill.name ?? meta.name, 100)
  const description = text(skill.description ?? snapshot.description, 300)
  const owner = text(skill.ownerName ?? skill.nickname, 60)
  const tags = Array.isArray(skill.tags)
    ? skill.tags.map(tag => text(typeof tag === 'string' ? tag : tag?.name, 30)).filter(Boolean).slice(0, 10)
    : []
  return {
    templateUuid: text(meta.templateUuid, 64),
    skillUuid: text(skill.skillUuid, 64),
    name,
    description,
    owner,
    coverUrl: cover,
    canvasCaseUrl: canvasCase,
    productionCaseUrls: videos,
    tags,
    usePv: Number.isFinite(skill.usePv) ? skill.usePv : 0,
    useUv: Number.isFinite(skill.useUv) ? skill.useUv : 0,
    // 为什么被拒：empty_prompt 是"本来就没有 SOP"，too_short / too_long 是"有正文但不合用"。
    rejectedAs: text(meta.reason, 40),
    sourceUrl: `https://www.liblib.tv/skill/share?uuid=${encodeURIComponent(text(skill.skillUuid ?? meta.templateUuid, 64))}`,
  }
}

const report = JSON.parse(await readFile(resolve(values.report), 'utf8'))
const all = Array.isArray(report.rejections) ? report.rejections : []
const picked = limit > 0 ? all.slice(0, limit) : all
process.stderr.write(`待整理 ${picked.length} 条（报告里共 ${all.length} 条拒收）\n`)

const collectedAt = new Date().toISOString()
const cases = []
const errors = []
let done = 0

for (let index = 0; index < picked.length; index += concurrency) {
  const batch = picked.slice(index, index + concurrency)
  const results = await Promise.allSettled(batch.map(async meta => {
    const query = new URLSearchParams({ templateUuid: meta.templateUuid })
    return toCase(meta, await getJSON(`/api/community/skill/template/detail?${query.toString()}`))
  }))
  results.forEach((result, offset) => {
    done++
    if (result.status === 'fulfilled') cases.push(result.value)
    else errors.push({ templateUuid: batch[offset]?.templateUuid, message: String(result.reason?.message ?? result.reason).slice(0, 200) })
  })
  if (done % 100 < concurrency || done === picked.length) {
    process.stderr.write(`详情 ${done}/${picked.length}，已成 ${cases.length}\n`)
  }
  await sleep(delay)
}

// 排序只为让文件 diff 稳定：先按播放量降序，再按 uuid。
cases.sort((left, right) => right.usePv - left.usePv || left.templateUuid.localeCompare(right.templateUuid))

const withCanvas = cases.filter(item => item.canvasCaseUrl !== '').length
const withVideo = cases.filter(item => item.productionCaseUrls.length > 0).length
const withCover = cases.filter(item => item.coverUrl !== '').length

const output = {
  schemaVersion: 1,
  source: 'liblib.tv',
  collectedAt,
  api: API,
  note: '案例视频型条目：没有方法论正文（snapshotData 无 markdownContent），不进技能库，只作展示与授权追溯。',
  total: cases.length,
  stats: { withCanvas, withVideo, withCover, errors: errors.length },
  cases,
  ...errors.length === 0 ? {} : { errors },
}
await writeFile(resolve(values.out), `${JSON.stringify(output, undefined, 2)}\n`, 'utf8')
process.stderr.write(`写出 ${resolve(values.out)}：${cases.length} 条（画布 ${withCanvas} / 成片 ${withVideo} / 封面 ${withCover}，失败 ${errors.length}）\n`)
