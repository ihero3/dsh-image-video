/**
 * 音频素材（`F12`）：素材层的 `MediaKind` 从两种扩到三种。
 *
 * 断言四件事：
 * 1. 校验放行 `audio`，仍拒绝其它字符串（别把「支持音频」做成「什么都收」）；
 * 2. 扩展名 → 类型的推断认识常见音频格式（导入、attach、刷新共用同一张表）；
 * 3. outputs 扫描会把音频文件列出来（否则「刷新」永远登记不到合成产物）；
 * 4. 登记进 store 后能读回、幂等、可删——与图片/视频同一条路。
 */
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { normalizeMediaKind } from '../src/workbench/records.ts'
import { listOutputs, mediaKindOf } from '../src/workbench/outputs.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'

/** A store over a throwaway directory with a frozen clock. */
async function makeStore() {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-image-video-audio-'))
  const store = new WorkbenchStore({ directory, now: () => new Date('2026-11-27T00:00:00.000Z') })
  return { directory, store }
}

describe('音频媒体类型（F12）', () => {
  it('校验放行 image / video / audio，其余仍拒绝并说明三种取值', () => {
    expect(normalizeMediaKind('audio')).toBe('audio')
    expect(normalizeMediaKind('image')).toBe('image')
    expect(normalizeMediaKind('video')).toBe('video')
    expect(() => normalizeMediaKind('mp3')).toThrow(/image.*video.*audio/)
    expect(() => normalizeMediaKind(undefined)).toThrow()
    expect(() => normalizeMediaKind('')).toThrow()
  })

  it('按扩展名识别音频（大小写不敏感），不认识的返回 undefined', () => {
    expect(mediaKindOf('/tmp/outputs/dub.wav')).toBe('audio')
    expect(mediaKindOf('voice.MP3')).toBe('audio')
    expect(mediaKindOf('take.m4a')).toBe('audio')
    expect(mediaKindOf('take.flac')).toBe('audio')
    expect(mediaKindOf('shot.png')).toBe('image')
    expect(mediaKindOf('clip.mp4')).toBe('video')
    expect(mediaKindOf('notes.txt')).toBeUndefined()
    expect(mediaKindOf('no-extension')).toBeUndefined()
  })

  it('outputs 扫描会列出音频文件，未知扩展名仍然跳过', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-image-video-audio-out-'))
    await writeFile(join(directory, 'dub.wav'), 'RIFF')
    await writeFile(join(directory, 'bgm.mp3'), 'ID3')
    await writeFile(join(directory, 'notes.txt'), 'skip me')

    const files = await listOutputs(directory)
    expect(files.map(file => [file.name, file.kind]).sort()).toEqual([
      ['bgm.mp3', 'audio'],
      ['dub.wav', 'audio'],
    ])
  })

  it('音频素材登记后能读回、重复登记返回同一条、可删除', async () => {
    const { store } = await makeStore()
    const project = await store.createProject('音频项目')

    const first = await store.attachAsset({ projectId: project.id, path: '/tmp/outputs/dub.wav', kind: 'audio', bytes: 2048 })
    expect(first.created).toBe(true)
    expect(first.asset.kind).toBe('audio')

    const again = await store.attachAsset({ projectId: project.id, path: '/tmp/outputs/dub.wav', kind: 'audio' })
    expect(again.created).toBe(false)
    expect(again.asset.id).toBe(first.asset.id)

    const listed = await store.listAssets(project.id)
    expect(listed.map(asset => asset.kind)).toEqual(['audio'])

    expect(await store.removeAsset(first.asset.id)).toBe(true)
    expect(await store.listAssets(project.id)).toEqual([])
  })

  it('落盘后重启仍认这条音频素材', async () => {
    const { directory, store } = await makeStore()
    const project = await store.createProject('音频项目')
    await store.attachAsset({ projectId: project.id, path: '/tmp/outputs/dub.wav', kind: 'audio' })

    const reopened = new WorkbenchStore({ directory })
    const listed = await reopened.listAssets(project.id)
    expect(listed).toHaveLength(1)
    expect(listed[0]!.kind).toBe('audio')
  })
})
