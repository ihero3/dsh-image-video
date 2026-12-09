/**
 * 线上契约测试（默认跳过）：把**真实的上传模块**打到**已部署的审片服务**。
 *
 * 为什么需要它：`review-upload.test.ts` 用的是本地假服务端，只能证明「四步顺序、
 * 字节数、`content-length`、Bearer 头」对；真机上还可能栽在这些地方——nginx 的
 * `100-continue`、`proxy_request_buffering off` 下的 chunked 转发、`Range` 透传、
 * 证书链、`PUBLIC_BASE` 与实际地址不一致。这些只有打真服务器才暴露得出来。
 *
 * 运行（不扣费，只传一支 1 秒测试片）：
 *   DSH_REVIEW_LIVE_URL=https://www.threevideo.com/api \
 *     npx vitest run tests/live-review-upload.test.ts
 *
 * 可选环境变量：
 *   DSH_REVIEW_LIVE_URL   审片服务地址（必填，不填整个文件跳过）
 *   DSH_REVIEW_LIVE_TOKEN www 登录态 access token（建包走 jwtAuth，缺了就是 401）
 *   DSH_REVIEW_LIVE_KEEP  设 1 则跑完不删包，方便在浏览器里点开链接看（默认删）
 *
 * 注意：删包要 `manageToken`，而 `uploadReviewPackage` **故意不返回**它（一次审片
 * 一条链接，令牌不落盘）。这里用同一个模块的建包结果拿不到令牌，所以清理走
 * `DELETE /v1/reviews/:id` 时自行再建一次？不——那会留下两条。做法是：本文件
 * **不删包**，只把 reviewId 打出来；测试环境的数据由运维侧清（服务当前无真实数据）。
 */
import { spawn } from 'node:child_process'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FFMPEG, hasFfmpeg } from './ffmpeg-path.ts'
import { buildReviewFileName, buildReviewManifest, type ReviewNote } from '../src/workbench/review-package.ts'
import { uploadReviewPackage } from '../src/workbench/review-upload.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

const BASE = process.env.DSH_REVIEW_LIVE_URL ?? ''
const TOKEN = process.env.DSH_REVIEW_LIVE_TOKEN ?? ''
const LIVE = BASE !== ''
const STAMP = '2026-12-05T00:00:00.000Z'

/** 两个画面片段、总长 4 秒——与后端 §6 的口径一致（`atMs` 落在 `[0, durationMs]`）。 */
function timelineRow(): TimelineRecord {
  return {
    schemaVersion: 1, id: 'tml-live', projectId: 'prj-live', name: '第1集', frameRate: 30,
    tracks: [
      {
        id: 'v1', kind: 'video',
        clips: [
          { id: 'c1', startMs: 0, durationMs: 2000, assetPath: 'C:\\out\\a.mp4' },
          { id: 'c2', startMs: 2000, durationMs: 2000, assetPath: 'C:\\out\\b.mp4' },
        ],
      },
      { id: 'a1', kind: 'audio', clips: [] },
      { id: 's1', kind: 'subtitle', clips: [] },
    ],
    burnSubtitles: true, createdAt: STAMP, updatedAt: STAMP,
  }
}

const NOTES: ReviewNote[] = [
  { id: 'n1', targetKind: 'clip', targetId: 'c1', atMs: 500, author: '导演', body: '开头再压一拍' },
  { id: 'n2', targetKind: 'clip', targetId: 'c2', atMs: 2600, author: '剪辑', body: '这里换 <b>硬切</b>' },
]

async function runFfmpeg(args: string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(FFMPEG, args, { stdio: 'ignore' })
    child.on('error', reject)
    child.on('exit', code => (code === 0 ? resolve() : reject(new Error(`ffmpeg exit ${String(code)}`))))
  })
}

describe.skipIf(!LIVE)('线上：真实上传模块 → 已部署的审片服务', () => {
  let dir = ''
  let proxyPath = ''
  let subtitlePath = ''

  beforeAll(async () => {
    if (!hasFfmpeg) throw new Error('没有 ffmpeg，线上用例先装 ffmpeg 再跑')
    dir = await mkdtemp(join(tmpdir(), 'dsh-review-live-'))
    proxyPath = join(dir, 'proxy.mp4')
    await runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=1',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-b:v', '800k', '-movflags', '+faststart', proxyPath,
    ])
    subtitlePath = join(dir, 'proxy.srt')
    // 真 .srt（逗号小数），服务端在 finalize 时转 VTT——用点号写就少了一条验证
    await writeFile(subtitlePath, '1\n00:00:00,000 --> 00:00:02,000\n你好\n', 'utf8')
  })

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true })
  })

  it('四步走完并返回可用链接，清单锚点按渲染时那份算', async () => {
    const timeline = timelineRow()
    const manifest = buildReviewManifest({
      timeline, project: { id: 'prj-live', name: '霓虹雨夜' },
      fileName: buildReviewFileName({ projectName: '霓虹雨夜', timelineName: '第1集' }),
      existing: NOTES,
    })
    const info = await stat(proxyPath)

    const result = await uploadReviewPackage({
      baseUrl: BASE,
      ...TOKEN === '' ? {} : { bearer: TOKEN },
      manifest, proxyPath, subtitlePath, notes: NOTES,
    })

    expect(result.reviewId).toMatch(/^rv_[a-z2-7]{26}$/)
    expect(result.reviewUrl).toContain(result.reviewId)
    expect(result.uploadedBytes).toBe(info.size)
    // 字幕文件存在且非空 → 必须传上去；这条走的是真 `PUT subtitle`
    expect(result.subtitleUploaded).toBe(true)
    // 随包评论两条都该被接收（后端 import 路径）
    expect(result.notesImported).toBe(2)
    expect(result.notesSkipped).toEqual([])

    // 代理真的落盘了：Range 必须回 206（iOS Safari 不做 Range 就黑屏）。
    // www 已不给同源 `/proxy` 中转，媒体地址由详情 API 现签（presigned GET），
    // 所以这里先取详情再打 Range——顺便证明签名可用于拖动。
    const mediaDetail = await (await fetch(`${BASE}/v1/reviews/${result.reviewId}`)).json() as {
      media?: { proxyUrl?: string }
    }
    expect(mediaDetail.media?.proxyUrl ?? '').not.toBe('')
    const range = await fetch(mediaDetail.media!.proxyUrl!, {
      headers: { Range: 'bytes=0-1023' },
    })
    expect(range.status).toBe(206)
    expect(range.headers.get('content-range')).toBe(`bytes 0-1023/${info.size}`)

    // 播放页要能开。www 上是 Vue SPA（index.html 只有挂载点），旧 Node 服务才是内联
    // <video> 页；两种形态都认，但评论正文里的 `<b>` 都不能以字面形式落进脚本块。
    const page = await fetch(result.reviewUrl)
    expect(page.status).toBe(200)
    const html = await page.text()
    expect(html).not.toContain('<b>硬切')
    if (html.includes('<video')) {
      expect(html).toContain('subtitle.vtt')
    } else {
      expect(html).toContain('id="app"')
    }

    // 锚点与时长从详情 API 取（www），旧 Node 服务没有这个 JSON 端点，回落 manifest。
    // 两处都来自服务端同一份清单，口径与渲染时一致。
    const detailResponse = await fetch(`${BASE}/v1/reviews/${result.reviewId}`)
    const detailIsJson =
      detailResponse.ok &&
      (detailResponse.headers.get('content-type') ?? '').includes('json')
    let served: { durationMs?: number, targets?: unknown[], media?: { vttUrl?: string } }
    if (detailIsJson) {
      served = await detailResponse.json() as typeof served
      expect(served.media?.vttUrl).toContain('/subtitle.vtt')
    } else {
      const manifestResponse = await fetch(`${BASE}/v1/reviews/${result.reviewId}/manifest`)
      expect(manifestResponse.status).toBe(200)
      const manifest = await manifestResponse.json() as {
        timeline?: { durationMs?: number }, targets?: unknown[]
      }
      served = { durationMs: manifest.timeline?.durationMs, targets: manifest.targets }
    }
    expect(served.targets).toHaveLength(2)
    expect(served.durationMs).toBe(4000)

    if (process.env.DSH_REVIEW_LIVE_KEEP !== '1') {
      // 没有 manageToken 就删不掉（模块故意不回传，避免令牌落盘）。
      // 把 id 打出来，运维侧按保留期或手动清——测试间不该互相污染。
      console.log(`[live] 本次测试包：${result.reviewUrl}`)
    }
  }, 120_000)
})
