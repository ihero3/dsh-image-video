import { describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildPublishPackage, extractCoverCandidates, isInsideOutputs, openStudioUrl } from '../src/host/publish-desk.ts'
import { readPublishRecords, removePublishRecord, savePublishRecord } from '../src/workbench/publish-ledger.ts'
import { createPublishRecord, buildPublishPlan } from '../src/workbench/publish-desk.ts'
import { createWorkbenchHandler } from '../src/host/rpc.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

const SIGNAL = new AbortController().signal
const PEER = {} as never

const timeline = {
  schemaVersion: 1, id: 'tl-1', projectId: 'pj-1', name: '霓虹雨夜-成片', frameRate: 30,
  tracks: [{ kind: 'video', clips: [{ id: 'c1', assetPath: 'outputs/source.mp4', startMs: 0, durationMs: 8000 }] }],
  burnSubtitles: false, createdAt: '2026-12-28T00:00:00Z', updatedAt: '2026-12-28T00:00:00Z',
} as unknown as TimelineRecord

async function tempDir(): Promise<string> {
  return await mkdtemp(join(tmpdir(), 'iv-publish-desk-'))
}

describe('host publish-desk（P2-5.1a）', () => {
  it('openStudioUrl 只接受平台预设的 https 白名单，失败给原因', async () => {
    const run = vi.fn(async () => {})
    expect(await openStudioUrl('douyin', run)).toEqual({ ok: true, url: 'https://creator.douyin.com' })
    expect(run.mock.calls[0]![1]).toEqual(['https://creator.douyin.com'])
    const generic = await openStudioUrl('generic', run)
    expect(generic.ok).toBe(false)
    expect(generic.reason).toContain('没有可打开')
    expect((await openStudioUrl('unknown', run)).reason).toContain('未知发布平台')
    expect(run).toHaveBeenCalledOnce()
  })

  it('buildPublishPackage 只写三份小文件、不复制 mp4，并点名缺失产物', async () => {
    const root = await tempDir()
    try {
      const video = join(root, '成片.mp4')
      await writeFile(video, 'FAKE MP4', 'utf8')
      const result = await buildPublishPackage({
        outputsDir: root, recordId: 'pub-1', platform: 'douyin',
        copy: { title: '雨夜', description: '描述', tags: ['雨夜'] },
        files: [{ kind: 'video', path: video }, { kind: 'cover', path: join(root, 'missing.jpg') }],
        nowIso: '2026-12-28T10:00:00.000Z',
      })
      expect(result.packageDir).toBe(join(root, 'publish', 'pub-1'))
      expect(result.missing).toEqual([join(root, 'missing.jpg')])
      expect(result.files.map(file => file.kind)).toEqual(['video', 'copy', 'guide', 'package-manifest'])
      expect(await readFile(join(result.packageDir, '文案.txt'), 'utf8')).toContain('#雨夜')
      const guide = await readFile(join(result.packageDir, '上传说明.md'), 'utf8')
      expect(guide).toContain('停在「发布 / 投稿」按钮前')
      expect(guide).toContain('缺失文件')
      const manifest = JSON.parse(await readFile(join(result.packageDir, 'package-manifest.json'), 'utf8')) as {
        platform: string, referencedFiles: { path: string }[], missing: string[]
      }
      expect(manifest.platform).toBe('douyin')
      expect(manifest.referencedFiles[0]?.path).toBe(video)
      expect(manifest.missing).toHaveLength(1)
      const sanitized = await buildPublishPackage({ outputsDir: root, recordId: '../escape' })
      expect(sanitized.packageDir).toBe(join(root, 'publish', 'escape'))
      await expect(buildPublishPackage({ outputsDir: root, recordId: 'pub-2', destDir: join(root, '..', 'outside') }))
        .rejects.toThrow(/outputs 目录内/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('extractCoverCandidates 从素材抽帧并标 approximate，失败给原因', async () => {
    const root = await tempDir()
    try {
      const source = join(root, 'source.mp4')
      await writeFile(source, 'FAKE', 'utf8')
      const run = vi.fn(async (command: string, args: readonly string[]) => {
        expect(command).toBe('fake-ffmpeg')
        await writeFile(args[args.length - 1]!, 'JPEG', 'utf8')
      })
      const result = await extractCoverCandidates({
        outputsDir: root, timeline, ffmpegPath: 'fake-ffmpeg', sourcePath: source,
        atMs: [500, 4000], run,
      })
      expect(result.approximate).toBe(true)
      expect(result.frames.map(frame => frame.atMs)).toEqual([500, 4000])
      expect(result.frames[0]?.url).toMatch(/^\/outputs\/publish-cover-tl-1-1\.jpg$/u)
      expect(run.mock.calls[0]![1]).toContain('0.500')
      expect(run.mock.calls[1]![1]).toContain('4.000')
      const empty = await extractCoverCandidates({ outputsDir: root, timeline, ffmpegPath: 'fake-ffmpeg' })
      expect(empty.frames).toEqual([])
      expect(empty.reason).toContain('找不到可抽帧')
      expect(isInsideOutputs(join(root, 'a.png'), root)).toBe(true)
      expect(isInsideOutputs(join(root, '..', 'a.png'), root)).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('publishes.json 账本原子读写、按项目过滤与删除', async () => {
    const root = await tempDir()
    try {
      const plan = buildPublishPlan({
        recordId: 'pub-1', timeline, durationMs: 8000, nowIso: '2026-12-28T10:00:00.000Z',
        draft: { platform: 'douyin', title: '雨夜' },
      })
      const record = createPublishRecord(plan)
      await savePublishRecord(root, record)
      await savePublishRecord(root, { ...record, id: 'pub-2', projectId: 'pj-2' })
      expect((await readPublishRecords(root, 'pj-1')).map(entry => entry.id)).toEqual(['pub-1'])
      expect((await readPublishRecords(root)).map(entry => entry.id)).toEqual(['pub-2', 'pub-1'])
      expect(await removePublishRecord(root, 'pub-1')).toBe(true)
      expect(await removePublishRecord(root, 'pub-1')).toBe(false)
      expect((await readPublishRecords(root)).map(entry => entry.id)).toEqual(['pub-2'])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rpc 端点派发publish/* 与 timelines/cover-candidates（真实模块 + 假 store）', async () => {
    const root = await tempDir()
    try {
      const handler = createWorkbenchHandler({
        provider: 'threevideo', outputsDir: root,
        openStudio: async (platform: string) => ({ ok: false, url: 'https://creator.douyin.com', reason: `stub:${platform}` }),
        store: { directory: root, findTimeline: async (id: string) => id === 'tl-1' ? timeline : undefined },
      } as never)
      const call = async (endpoint: string, payload: unknown) => {
        const result = await handler(endpoint, payload, SIGNAL, PEER)
        expect(result.ok, `${endpoint} ${result.ok ? '' : result.error.message}`).toBe(true)
        return result.ok ? result.value : undefined
      }
      const plan = buildPublishPlan({
        recordId: 'pub-1', timeline, durationMs: 8000, nowIso: '2026-12-28T10:00:00.000Z',
        draft: { platform: 'douyin', title: '雨夜' },
      })
      const record = createPublishRecord(plan)
      expect(await call('publish/record-save', { record })).toEqual({ record })
      expect((await call('publish/records', { projectId: 'pj-1' }) as { records: unknown[] }).records).toHaveLength(1)
      expect(await call('publish/open-studio', { platform: 'douyin' })).toEqual({ ok: false, url: 'https://creator.douyin.com', reason: 'stub:douyin' })
      const pkg = await call('publish/package', { recordId: 'pub-1', platform: 'douyin', copy: plan.copy })
      expect((pkg as { files: unknown[] }).files).toHaveLength(3)
      expect((await call('timelines/cover-candidates', { timelineId: 'tl-1' }) as { frames: unknown[] }).frames).toEqual([])
      expect((await call('publish/record-remove', { recordId: 'pub-1' }))).toEqual({ removed: true })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('publish/browser-assist-status 只读三态，不要求顶层注入 browserUse', async () => {
    const root = await tempDir()
    try {
      const make = (browserUse?: () => { readonly providerName?: string } | undefined) => createWorkbenchHandler({
        provider: 'threevideo', outputsDir: root,
        ...browserUse === undefined ? {} : { browserUse },
      } as never)
      const status = async (browserUse?: () => { readonly providerName?: string } | undefined) => {
        const result = await make(browserUse)('publish/browser-assist-status', {}, SIGNAL, PEER)
        expect(result.ok).toBe(true)
        return result.ok ? result.value : undefined
      }
      expect(await status()).toEqual({ servicePresent: false, recommendation: 'no-service' })
      expect(await status(() => ({ providerName: '  ' }))).toEqual({ servicePresent: true, recommendation: 'no-provider' })
      expect(await status(() => ({ providerName: 'chrome-devtools-mcp' }))).toEqual({
        servicePresent: true, providerName: 'chrome-devtools-mcp', recommendation: 'ready',
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('宿主 Agent 交接清单（P2-5.4）', () => {
  it('publish/package 把 publishDesk 授权与上传字段写进 package-manifest.json', async () => {
    const root = await tempDir()
    try {
      const video = join(root, '成片-douyin.mp4')
      const cover = join(root, 'cover.jpg')
      await writeFile(video, 'video')
      await writeFile(cover, 'cover')
      const handler = createWorkbenchHandler({
        provider: 'threevideo', outputsDir: root,
        store: { directory: root, findTimeline: async () => undefined },
      } as never)
      const result = await handler('publish/package', {
        recordId: 'pub-handoff', platform: 'douyin',
        copy: { title: '雨夜', description: '描述', tags: ['科幻'] },
        files: [{ kind: 'video', path: video }, { kind: 'cover', path: cover }],
        publishDesk: {
          coverAtMs: 1234, slices: ['9:16'], plannedAt: '2026-12-29T20:00',
          readiness: { required: ['先登录'], recommended: ['检查封面'] },
          assist: { mode: 'auto-publish', authorizedAt: '2026-12-28T16:40:00.000Z', status: 'not-started' },
        },
      }, SIGNAL, PEER)
      expect(result.ok).toBe(true)
      if (!result.ok) return
      const manifestPath = join(root, 'publish', 'pub-handoff', 'package-manifest.json')
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
        readonly publishDesk?: {
          readonly platform: string
          readonly platformRev: string
          readonly files: Record<string, string>
          readonly copy: { readonly title: string }
          readonly coverAtMs: number
          readonly slices: readonly string[]
          readonly plannedAt: string
          readonly readiness: { readonly required: readonly string[], readonly recommended: readonly string[] }
          readonly assist: { readonly mode: string, readonly authorizedAt: string, readonly assistPolicy: string }
        }
      }
      expect(manifest.publishDesk).toMatchObject({
        platform: 'douyin',
        platformRev: '2026-12-28',
        files: { video, cover },
        copy: { title: '雨夜' },
        coverAtMs: 1234,
        slices: ['9:16'],
        plannedAt: '2026-12-29T20:00',
        readiness: { required: ['先登录'], recommended: ['检查封面'] },
        assist: {
          mode: 'auto-publish', authorizedAt: '2026-12-28T16:40:00.000Z',
          assistPolicy: 'confirm-to-publish',
        },
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('小红书清单的 assistPolicy 随平台预设为 confirm-to-publish，且缺省交接块保持旧清单结构', async () => {
    const root = await tempDir()
    try {
      const plain = await buildPublishPackage({ outputsDir: root, recordId: 'pub-plain' })
      const plainManifest = JSON.parse(await readFile(join(plain.packageDir, 'package-manifest.json'), 'utf8')) as Record<string, unknown>
      expect('publishDesk' in plainManifest).toBe(false)

      const handler = createWorkbenchHandler({
        provider: 'threevideo', outputsDir: root,
        store: { directory: root, findTimeline: async () => undefined },
      } as never)
      const result = await handler('publish/package', {
        recordId: 'pub-xhs', platform: 'xiaohongshu',
        publishDesk: { assist: { mode: 'auto-publish', authorizedAt: '2026-12-28T16:40:00.000Z' } },
      }, SIGNAL, PEER)
      expect(result.ok).toBe(true)
      if (!result.ok) return
      const manifest = JSON.parse(await readFile(join(root, 'publish', 'pub-xhs', 'package-manifest.json'), 'utf8')) as {
        readonly publishDesk: { readonly assist: { readonly assistPolicy: string } }
      }
      expect(manifest.publishDesk.assist.assistPolicy).toBe('confirm-to-publish')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
