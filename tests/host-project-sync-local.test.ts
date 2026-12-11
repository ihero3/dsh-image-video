/**
 * P2-3 L2-E 本地侧端点：快照 / 基线 / 复制 / 拉取落地。
 *
 * 这些用例盯的是「云端同步不会悄悄改本地」的底座：
 * - 快照哈希只看项目内容（导出时刻不进哈希），否则没改过的项目次次都算新版本；
 * - 基线读不到必须是 `null`（本机没有基线），不能退化成"远端版本 0"；
 * - 复制 / 拉取都产生**新项目**，原项目一个字都不动。
 */
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createWorkbenchHandler } from '../src/host/rpc.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import { GenerationRegistry } from '../src/workbench/cancel.ts'
import { WorkflowRunner } from '../src/workbench/runner.ts'
import { RenderRegistry } from '../src/media/render-registry.ts'
import { RenderService } from '../src/media/render.ts'
import type { LocalSyncSnapshot } from '../src/workbench/project-sync-local.ts'
import type { SyncBaseRecord } from '../src/workbench/project-sync-local.ts'
import type { ImportResult } from '../src/workbench/package.ts'
import type { ProjectRecord } from '../src/workbench/records.ts'

async function machine() {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-sync-local-data-'))
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-sync-local-out-'))
  const store = new WorkbenchStore({ directory: dataDir })
  const handler = createWorkbenchHandler({
    provider: 'threevideo', outputsDir, store,
    registry: new GenerationRegistry(),
    runner: new WorkflowRunner({
      store,
      generateImage: { async execute() { return { localPath: join(outputsDir, 'x.png'), bytes: 1 } } },
      generateVideo: { async execute() { return { videoPath: join(outputsDir, 'x.mp4'), bytes: 1 } } },
    }),
    renders: new RenderRegistry({ render: new RenderService({ outputsDir }), registerAsset: async () => undefined }),
    defaults: () => ({
      mediaMode: 'image', imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: null,
      videoProvider: 'threevideo', videoAspectRatio: '16:9', videoDuration: 5,
    }),
  })
  async function call<T>(endpoint: string, payload?: unknown): Promise<T> {
    const result = await handler(endpoint, payload, new AbortController().signal, {} as never)
    if (!result.ok) throw Object.assign(new Error(result.error.message), { code: result.error.code, details: result.error.details })
    return result.value as T
  }
  return { store, call }
}

describe('云同步本地侧（L2-E）', () => {
  it('快照哈希只看内容：同内容同哈希，改了时间轴才变', async () => {
    const { store, call } = await machine()
    const project = await store.createProject('快照项目')
    await store.saveTimeline({
      projectId: project.id, name: '成片',
      tracks: [{ id: 'v', kind: 'video', clips: [{ id: 'c1', assetPath: '/tmp/a.mp4', startMs: 0, durationMs: 1000 }] }],
    })

    const first = await call<{ snapshot: LocalSyncSnapshot }>('projects/cloud-local', { projectId: project.id })
    const second = await call<{ snapshot: LocalSyncSnapshot }>('projects/cloud-local', { projectId: project.id })
    expect(second.snapshot.contentHash).toBe(first.snapshot.contentHash)
    // 导出时刻不属于项目内容：留在切片里会让每次提交都变成"新版本"。
    expect(first.snapshot.syncJson).not.toContain('exportedAt')
    expect(first.snapshot.summary.timelines).toBe(1)

    await store.saveTimeline({
      projectId: project.id, name: '成片',
      tracks: [{ id: 'v', kind: 'video', clips: [{ id: 'c1', assetPath: '/tmp/a.mp4', startMs: 0, durationMs: 2000 }] }],
    })
    const third = await call<{ snapshot: LocalSyncSnapshot }>('projects/cloud-local', { projectId: project.id })
    expect(third.snapshot.contentHash).not.toBe(first.snapshot.contentHash)
  })

  it('基线写进去读得回；没写过的项目读成 null 而不是空版本', async () => {
    const { store, call } = await machine()
    const project = await store.createProject('基线项目')
    expect(await call('projects/cloud-base-read', { projectId: project.id })).toEqual({ base: null })

    await call('projects/cloud-base-save', {
      projectId: project.id, revision: 4, syncJson: '{"project":{"name":"基线项目"}}', contentHash: 'h4',
    })
    const read = await call<{ base: SyncBaseRecord }>('projects/cloud-base-read', { projectId: project.id })
    expect(read.base.revision).toBe(4)
    expect(read.base.contentHash).toBe('h4')
    expect(read.base.savedAt).not.toBe('')

    // 项目 id 会进文件名：非法字符必须挡住，不能拼出越界路径。
    await expect(call('projects/cloud-base-save', {
      projectId: '../evil', revision: 1, syncJson: '{}',
    })).rejects.toThrow(/非法字符/)
  })

  it('复制项目：记录换新 id、素材仍指同一路径，原项目不动', async () => {
    const { store, call } = await machine()
    const project = await store.createProject('复制源')
    const media = join(tmpdir(), 'dsh-sync-copy.png')
    await writeFile(media, 'bytes').catch(() => undefined)
    const attached = await store.attachAsset({ projectId: project.id, path: media, kind: 'image' })
    const episode = await store.createEpisode(project.id, { title: '第一集' })
    const segment = await store.createSegment(episode.id, { promptText: '镜头一' })
    await store.saveTimeline({
      projectId: project.id, name: '成片',
      tracks: [{ id: 'v', kind: 'video', clips: [{ id: 'c1', assetPath: media, startMs: 0, durationMs: 900 }] }],
    })

    const copy = await call<{ project: ProjectRecord }>('projects/duplicate', { projectId: project.id, name: '复制源（另存）' })
    expect(copy.project.id).not.toBe(project.id)
    expect(copy.project.name).toBe('复制源（另存）')

    const copiedAssets = await store.listAssets(copy.project.id)
    expect(copiedAssets).toHaveLength(1)
    // 素材文件不复制：副本仍指原路径（store 管记录不管文件）。
    expect(copiedAssets[0]?.path).toBe(media)
    expect(copiedAssets[0]?.id).not.toBe(attached.asset.id)

    const copiedEpisodes = await store.listEpisodes(copy.project.id)
    expect(copiedEpisodes).toHaveLength(1)
    const copiedSegment = copiedEpisodes[0]?.segments[0]
    expect(copiedSegment?.promptText).toBe('镜头一')
    expect(copiedSegment?.episodeId).toBe(copiedEpisodes[0]?.id)
    expect(copiedSegment?.episodeId).not.toBe(segment.episodeId)

    expect(await store.listTimelines(copy.project.id)).toHaveLength(1)
    // 原项目还在，素材与时间轴都没被搬走。
    expect(await store.listAssets(project.id)).toHaveLength(1)
    expect(await store.listTimelines(project.id)).toHaveLength(1)
  })

  it('拉取落地：syncJson 导入为新项目，缺素材片段留占位，原项目不动', async () => {
    const { store, call } = await machine()
    const project = await store.createProject('本地项目')
    const syncJson = JSON.stringify({
      formatVersion: 3,
      plugin: 'dsh-image-video',
      project: { name: '云端项目', createdAt: '2026-12-10T00:00:00.000Z', updatedAt: '2026-12-10T00:00:00.000Z' },
      assets: [{ id: 'ast-1', kind: 'video', bytes: 10, originPath: '/remote/clip.mp4', localOnly: true }],
      resources: [],
      timelines: [{
        name: '云端成片', frameRate: 30, burnSubtitles: false,
        tracks: [{ id: 'v', kind: 'video', clips: [{ id: 'c1', assetPath: '/remote/clip.mp4', startMs: 0, durationMs: 800 }] }],
      }],
      workflows: [],
      tasks: [],
    })

    const imported = await call<{ imported: ImportResult }>('projects/cloud-import', { syncJson })
    expect(imported.imported.projectName).toContain('云端项目')
    expect(imported.imported.missing).toContain('/remote/clip.mp4')

    const timelines = await store.listTimelines(imported.imported.projectId)
    const clips = timelines[0]?.tracks.flatMap(track => [...track.clips]) ?? []
    expect(clips[0]).toMatchObject({ id: 'c1', missingAsset: true })

    // 原项目一个字没动：它的时间轴还是空的。
    expect(await store.listTimelines(project.id)).toHaveLength(0)

    await expect(call('projects/cloud-import', { syncJson: 'not json' })).rejects.toThrow(/不是合法 JSON/)
  })
})
