/**
 * 线上契约测试（默认跳过）：把**真实的成片上传模块**打到**已部署的 www**。
 *
 * 为什么需要它：`host-project-media.test.ts` 用的是本地假服务端，只能证明
 * 「三步顺序、`content-length`、`PUT` 不带 Authorization、失败回滚」这些逻辑对。
 * 真机上还可能栽在只有打真服务器才暴露的地方：
 *   - 直传地址是**对象存储现签**的（不是本站），头/签名/时钟偏差一错就是 403；
 *   - nginx 对 `PUT` 的 `100-continue`、`Expect` 头处理与本地 http server 不同；
 *   - 确认端点是**服务端 HEAD 回填**，真对象的时长/分辨率要能被 ffprobe 读出来
 *     （码率/封装不标准时这里会回填 0，网页进度条就是废的）；
 *   - 下载地址同样是跨域现签，`Range` 必须回 206，否则 Safari 拖动就黑屏。
 * 这些一条都不在替身的射程内。
 *
 * 运行（只传一支 2 秒测试片，不扣费）：
 *   DSH_CLOUD_LIVE_URL=https://www.threevideo.com \
 *   DSH_CLOUD_LIVE_TOKEN=<www access token> \
 *   DSH_CLOUD_LIVE_PROJECT=pj_xxx \
 *     npx vitest run tests/live-project-media.test.ts
 *
 * 环境变量：
 *   DSH_CLOUD_LIVE_URL      站点根地址（不带 /api——成片端点挂在根 `/v1/projects`）
 *   DSH_CLOUD_LIVE_TOKEN    www 登录态 access token（缺失就是 401）
 *   DSH_CLOUD_LIVE_PROJECT  目标云端项目 id（必须是该 token 所属账号的成员）
 *   DSH_CLOUD_LIVE_KEEP     设 1 则不删成片（方便去网页上点开看）
 *
 * 跑完默认把成片删掉（`deleteCloudMedia` 会连对象一起删），不留垃圾。
 */
import { spawn } from 'node:child_process'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FFMPEG, hasFfmpeg } from './ffmpeg-path.ts'
import { probeMediaSpec } from '../src/media/render.ts'
import {
  deleteCloudMedia,
  listCloudMedia,
  type CloudProjectRequest,
} from '../src/workbench/project-cloud.ts'
import { uploadCloudMedia } from '../src/workbench/project-media-upload.ts'

const BASE = process.env.DSH_CLOUD_LIVE_URL ?? ''
const TOKEN = process.env.DSH_CLOUD_LIVE_TOKEN ?? ''
const PROJECT = process.env.DSH_CLOUD_LIVE_PROJECT ?? ''
const KEEP = process.env.DSH_CLOUD_LIVE_KEEP === '1'
const LIVE = BASE !== '' && TOKEN !== '' && PROJECT !== ''

const REQ: CloudProjectRequest = { baseUrl: BASE, bearer: TOKEN }

/** 2 秒 640×360 测试片：短到不占带宽，长到 ffprobe 能读出正经时长。 */
async function runFfmpeg(args: string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(FFMPEG, args, { stdio: 'ignore' })
    child.on('error', reject)
    child.on('exit', code => (code === 0 ? resolve() : reject(new Error(`ffmpeg exit ${String(code)}`))))
  })
}

describe.skipIf(!LIVE)('线上：真实成片上传模块 → 已部署的 www', () => {
  let dir = ''
  let videoPath = ''
  let mediaId = ''

  beforeAll(async () => {
    if (!hasFfmpeg) throw new Error('没有 ffmpeg，线上用例先装 ffmpeg 再跑')
    dir = await mkdtemp(join(tmpdir(), 'dsh-media-live-'))
    // 文件名带中文与空格：真机导出常常就叫「第01集 成片.mp4」，
    // key 拼接、Content-Disposition、签名编码都在这上面翻过车。
    videoPath = join(dir, '第01集 成片.mp4')
    await runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=2',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '64k',
      '-b:v', '600k', '-movflags', '+faststart', videoPath,
    ])
  })

  afterAll(async () => {
    if (mediaId !== '' && !KEEP) {
      await deleteCloudMedia({ ...REQ, projectId: PROJECT, mediaId }).catch(() => undefined)
    }
    if (dir !== '') await rm(dir, { recursive: true, force: true })
  })

  it('三步走完，时长与分辨率按本地 ffmpeg 实测送上去并原样回读', async () => {
    const info = await stat(videoPath)
    const media = await uploadCloudMedia({
      cloud: REQ,
      projectId: PROJECT,
      filePath: videoPath,
      // 与宿主 `projects/cloud-media-upload` 的注入完全一致：宿主探、送申请体。
      // **服务端 Confirm 只做 HEAD，不探测媒体**，所以这一项缺了库里就是 0。
      probe: async path => {
        const spec = await probeMediaSpec(FFMPEG, path)
        return spec === undefined
          ? undefined
          : { durationMs: spec.durationMs, width: spec.width, height: spec.height }
      },
    })
    mediaId = media.id

    expect(media.id).toMatch(/^pm_/)
    expect(media.kind).toBe('video')
    // 文件名里的中文与空格必须原样回来（服务端若做了错误的 basename 清洗，这里会露）
    expect(media.fileName).toBe('第01集 成片.mp4')
    expect(media.bytes).toBe(info.size)
    expect(media.durationMs).toBeGreaterThan(1900)
    expect(media.durationMs).toBeLessThan(2100)
    expect(media.width).toBe(640)
    expect(media.height).toBe(360)
    expect(media.url ?? '').toContain('aliyuncs.com')
  })

  it('现签下载地址能整段取回，且 Range 回 206（Safari 拖动的前提）', async () => {
    const media = (await listCloudMedia({ ...REQ, projectId: PROJECT })).find(m => m.id === mediaId)
    expect(media).toBeDefined()
    const url = media?.url ?? ''
    expect(url).not.toBe('')

    const whole = await fetch(url)
    expect(whole.status).toBe(200)
    const wholeBytes = (await whole.arrayBuffer()).byteLength
    expect(wholeBytes).toBe(media?.bytes)

    const ranged = await fetch(url, { headers: { Range: 'bytes=100-199' } })
    expect(ranged.status).toBe(206)
    expect((await ranged.arrayBuffer()).byteLength).toBe(100)
  })

  it('列表能看到刚传的那条，删除后列表里不再有', async () => {
    const before = await listCloudMedia({ ...REQ, projectId: PROJECT })
    expect(before.some(m => m.id === mediaId)).toBe(true)

    if (KEEP) return
    await deleteCloudMedia({ ...REQ, projectId: PROJECT, mediaId })
    const after = await listCloudMedia({ ...REQ, projectId: PROJECT })
    expect(after.some(m => m.id === mediaId)).toBe(false)

    // 重复删除必须响亮失败（404），不能静默成功——否则界面会以为还有
    await expect(deleteCloudMedia({ ...REQ, projectId: PROJECT, mediaId })).rejects.toThrow()
    mediaId = ''
  })
})
