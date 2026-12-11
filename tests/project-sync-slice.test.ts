/**
 * P2-3 L2 数据层地基：`sync.json` 必须由 `toSyncSlice(manifest)` 单一函数产出，
 * 字段只能是 manifest 的子集；结构导入的缺文件片段要能过 `normalizeTimelineTracks`，
 * 但空路径没有占位标记时仍必须被拒。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { exportProjectPackage, importProjectPackage, toSyncSlice } from '../src/workbench/package.ts'
import { normalizeTimelineTracks } from '../src/workbench/timeline.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'

const dirs: string[] = []
afterAll(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))) })
async function temp(prefix: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), prefix))
  dirs.push(directory)
  return directory
}

describe('sync.json 切片（P2-3 L2 数据层）', () => {
  it('切片字段是 manifest 的子集：素材去掉包内路径与校验和，追加 localOnly', async () => {
    const store = new WorkbenchStore({ directory: await temp('dsh-sync-store-') })
    const source = await temp('dsh-sync-src-')
    const project = await store.createProject('切片项目')
    const media = join(source, 'hero.png')
    await writeFile(media, 'bytes')
    await store.attachAsset({ projectId: project.id, path: media, kind: 'image', prompt: '正面' })
    const { manifest } = await exportProjectPackage({
      store, projectId: project.id, targetDir: await temp('dsh-sync-pack-'),
    })
    const slice = toSyncSlice(manifest)

    // 反向断言：切片任何一个字段都必须能在 manifest 里找到（localOnly 是素材条目唯一的新键）
    expect(Object.keys(slice).every(key => key in manifest)).toBe(true)
    expect('missing' in slice).toBe(false)
    for (const entry of slice.assets) {
      expect(Object.keys(entry).every(key => key === 'localOnly' || key in manifest.assets[0]!)).toBe(true)
      expect(entry.localOnly).toBe(true)
      expect(entry.originPath).toBe(media)
      expect(entry.prompt).toBe('正面')
      expect('file' in entry).toBe(false)
      expect('sha256' in entry).toBe(false)
    }
    // 除素材、缺件清单与导出时刻外的段原样透传：以后 manifest 加字段会自动进切片，不会漏接
    const { assets: _manifestAssets, missing: _missing, exportedAt: _exportedAt, summary: _summary, ...manifestRest } = manifest
    const { assets: _sliceAssets, summary: sliceSummary, ...sliceRest } = slice
    expect(sliceRest).toEqual(manifestRest)
    // `exportedAt` 是"这次导出发生在什么时候"，不属于项目内容：
    // 留在切片里会让一个字都没改的项目每次提交都算出新哈希。
    expect('exportedAt' in slice).toBe(false)
    expect(sliceSummary).toBeDefined()
    expect(Object.keys(sliceSummary ?? {})).not.toContain('exportedAt')
  })

  it('normalizeTimelineTracks：缺文件占位放行，空路径仍拒', () => {
    const placeholder = [{
      id: 'v', kind: 'video', clips: [{ id: 'c1', startMs: 0, durationMs: 1200, missingAsset: true }],
    }]
    const [track] = normalizeTimelineTracks(placeholder)
    expect(track?.clips[0]).toMatchObject({ id: 'c1', missingAsset: true, startMs: 0, durationMs: 1200 })
    expect(track?.clips[0]?.assetPath).toBeUndefined()

    // 有路径时也允许带标记（远端给得出线索，但本机文件仍可能不在）
    const withPath = normalizeTimelineTracks([{
      id: 'v', kind: 'video', clips: [{ id: 'c2', assetPath: '/remote/clip.mp4', startMs: 0, durationMs: 900, missingAsset: true }],
    }])
    expect(withPath[0]?.clips[0]?.assetPath).toBe('/remote/clip.mp4')

    expect(() => normalizeTimelineTracks([{
      id: 'v', kind: 'video', clips: [{ id: 'c3', startMs: 0, durationMs: 900 }],
    }])).toThrow(/needs an assetPath/)
    expect(() => normalizeTimelineTracks([{
      id: 'v', kind: 'video', clips: [{ id: 'c4', assetPath: '', startMs: 0, durationMs: 900 }],
    }])).toThrow(/needs an assetPath/)
    expect(() => normalizeTimelineTracks([{
      id: 'v', kind: 'video', clips: [{ id: 'c5', assetPath: 'data:video/mp4;base64,AAAA', startMs: 0, durationMs: 900, missingAsset: true }],
    }])).toThrow(/not inlined bytes/)
  })

  it('切片落进全新工作台：结构导入能打开，缺素材片段留在时间轴上', async () => {
    const store = new WorkbenchStore({ directory: await temp('dsh-sync2-store-') })
    const source = await temp('dsh-sync2-src-')
    const project = await store.createProject('远端项目')
    const media = join(source, 'clip.mp4')
    await writeFile(media, 'video-bytes')
    await store.attachAsset({ projectId: project.id, path: media, kind: 'video' })
    await store.saveTimeline({
      projectId: project.id, name: '成片',
      tracks: [
        { id: 'v', kind: 'video', clips: [{ id: 'real', assetPath: media, startMs: 0, durationMs: 1000 }] },
        { id: 'placeholder', kind: 'video', clips: [{ id: 'gone', startMs: 1000, durationMs: 500, missingAsset: true, shotId: 's-1' }] },
      ],
    })

    const { manifest } = await exportProjectPackage({
      store, projectId: project.id, targetDir: await temp('dsh-sync2-pack-'),
    })
    const sliceDir = await temp('dsh-sync2-slice-')
    await writeFile(join(sliceDir, 'manifest.json'), `${JSON.stringify(toSyncSlice(manifest), null, 2)}\n`)

    const target = new WorkbenchStore({ directory: await temp('dsh-sync2-target-') })
    const result = await importProjectPackage({
      store: target, packageDir: sliceDir, outputsDir: await temp('dsh-sync2-out-'), mode: 'structure-only',
    })
    expect(result.structureOnly).toBe(true)
    expect(result.assets).toBe(1)
    expect(result.missing).toContain(media)

    const timelines = await target.listTimelines(result.projectId)
    expect(timelines).toHaveLength(1)
    const clips = timelines[0]?.tracks.flatMap(track => [...track.clips]) ?? []
    expect(clips.find(clip => clip.id === 'real')?.assetPath).toBe(media)
    expect(clips.find(clip => clip.id === 'gone')).toMatchObject({ id: 'gone', missingAsset: true, shotId: 's-1' })
    expect(clips.find(clip => clip.id === 'gone')?.assetPath).toBeUndefined()

    // 不传 mode 也认 localOnly：切片当普通 manifest.json 打开时同样要给占位，不能空轨道
    const direct = new WorkbenchStore({ directory: await temp('dsh-sync2-direct-') })
    const directResult = await importProjectPackage({
      store: direct, packageDir: sliceDir, outputsDir: await temp('dsh-sync2-direct-out-'),
    })
    expect(directResult.structureOnly).toBe(false)
    expect(directResult.assets).toBe(1)
    const directClips = (await direct.listTimelines(directResult.projectId))[0]?.tracks.flatMap(track => [...track.clips]) ?? []
    expect(directClips.find(clip => clip.id === 'real')).toMatchObject({ missingAsset: true, assetPath: media })
  })
})
