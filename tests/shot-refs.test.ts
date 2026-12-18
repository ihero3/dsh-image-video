/**
 * `P1-4` 补全：分镜引用 → 生成请求的参考图。
 *
 * 这套用例守的是「引用到底有没有真的变成输入」——在此之前 `shot.refs` 只记账，
 * `media/generate` 一张图都收不到。断言的顺序、去重、跳过原因都是界面文案与
 * 用户排的优先级契约，改动前先想清楚是不是真的要改行为。
 */
import { describe, expect, it } from 'vitest'
import { MAX_REFERENCE_IMAGES, generateRefArgs, resolveRefImages, resourceImagePaths, withPrimaryViewFirst } from '../src/workbench/shot-refs.ts'
import type { SegmentRef } from '../src/workbench/episodes.ts'
import type { AssetRecord, ResourceRecord } from '../src/workbench/records.ts'

const STAMP = '2026-12-04T00:00:00.000Z'

function resource(id: string, name: string, extra: Partial<ResourceRecord> = {}): ResourceRecord {
  return {
    schemaVersion: 5, id, projectId: 'prj-1', kind: 'role', name, scope: 'project',
    createdAt: STAMP, updatedAt: STAMP, ...extra,
  }
}

function asset(id: string, path: string, kind: AssetRecord['kind'] = 'image'): AssetRecord {
  return { schemaVersion: 4, id, projectId: 'prj-1', kind, path, bytes: 1024, createdAt: STAMP }
}

function ref(kind: SegmentRef['kind'], id: string, order: number): SegmentRef {
  return { kind, id, order }
}

describe('shot-refs：引用展开成参考图', () => {
  it('资源按 order 展开，多图资源保持 assetPaths 原顺序（首图=底图）', () => {
    const resolved = resolveRefImages({
      refs: [ref('resource', 'r2', 2), ref('resource', 'r1', 1)],
      resources: [
        resource('r1', '林夏', { assetPaths: ['/o/lin-front.png', '/o/lin-side.png'] }),
        resource('r2', '雨夜街道', { kind: 'scene', assetPath: '/o/street.png' }),
      ],
      assets: [],
    })
    // order 决定优先级，与数组顺序无关；旧字段 assetPath 仍然认
    expect(resolved.images).toEqual(['/o/lin-front.png', '/o/lin-side.png', '/o/street.png'])
    expect(resolved.skipped).toEqual([])
  })

  it('素材引用只收图片，视频/音频记 not-image 而不是静默丢弃', () => {
    const resolved = resolveRefImages({
      refs: [ref('asset', 'a-img', 1), ref('asset', 'a-vid', 2), ref('asset', 'a-aud', 3)],
      resources: [],
      assets: [asset('a-img', '/o/ref.png'), asset('a-vid', '/o/clip.mp4', 'video'), asset('a-aud', '/o/v.wav', 'audio')],
    })
    expect(resolved.images).toEqual(['/o/ref.png'])
    expect(resolved.skipped).toEqual([
      { kind: 'asset', id: 'a-vid', name: 'clip.mp4', reason: 'not-image' },
      { kind: 'asset', id: 'a-aud', name: 'v.wav', reason: 'not-image' },
    ])
  })

  it('资源没挂参考图 / 引用已失效都记 missing，名字尽力给人能认的', () => {
    const resolved = resolveRefImages({
      refs: [ref('resource', 'r1', 1), ref('resource', 'gone', 2), ref('asset', 'gone-asset', 3)],
      resources: [resource('r1', '林夏')],
      assets: [],
    })
    expect(resolved.images).toEqual([])
    expect(resolved.skipped).toEqual([
      { kind: 'resource', id: 'r1', name: '林夏', reason: 'missing' },
      { kind: 'resource', id: 'gone', name: 'gone', reason: 'missing' },
      { kind: 'asset', id: 'gone-asset', name: 'gone-asset', reason: 'missing' },
    ])
  })

  it('超过上限只带前 N 张，被挡住的引用记 limit', () => {
    const many = Array.from({ length: MAX_REFERENCE_IMAGES + 2 }, (_, index) => asset(`a${index}`, `/o/${index}.png`))
    const resolved = resolveRefImages({
      refs: many.map((item, index) => ref('asset', item.id, index + 1)),
      resources: [],
      assets: many,
    })
    expect(resolved.images).toHaveLength(MAX_REFERENCE_IMAGES)
    expect(resolved.images[0]).toBe('/o/0.png')
    expect(resolved.skipped.map(skip => skip.reason)).toEqual(['limit', 'limit'])
    // 上限可覆盖：显式传 2 就只带两张
    const two = resolveRefImages({
      refs: many.map((item, index) => ref('asset', item.id, index + 1)),
      resources: [],
      assets: many,
      limit: 2,
    })
    expect(two.images).toEqual(['/o/0.png', '/o/1.png'])
  })

  it('同一张图两种路径写法（反斜杠 / 正斜杠）只带一次', () => {
    const resolved = resolveRefImages({
      refs: [ref('asset', 'a1', 1), ref('resource', 'r1', 2)],
      resources: [resource('r1', '林夏', { assetPaths: ['D:\\out\\same.png', 'D:\\out\\same.png'] })],
      assets: [asset('a1', 'D:/out/same.png')],
    })
    expect(resolved.images).toEqual(['D:/out/same.png'])
    expect(resolved.skipped).toEqual([])
  })

  it('素材文件名按反斜杠取 basename（Windows 宿主路径）', () => {
    const resolved = resolveRefImages({
      refs: [ref('asset', 'a1', 1), ref('asset', 'a2', 2)],
      resources: [],
      assets: [asset('a1', 'D:\\out\\ref.png'), asset('a2', 'D:\\out\\clip.mp4', 'video')],
    })
    expect(resolved.skipped).toEqual([{ kind: 'asset', id: 'a2', name: 'clip.mp4', reason: 'not-image' }])
  })

  it('同 order 的引用保持原数组顺序（稳定排序）', () => {
    const resolved = resolveRefImages({
      refs: [ref('asset', 'a2', 1), ref('asset', 'a1', 1)],
      resources: [],
      assets: [asset('a1', '/o/1.png'), asset('a2', '/o/2.png')],
    })
    expect(resolved.images).toEqual(['/o/2.png', '/o/1.png'])
  })

  it('resourceImagePaths 兼容单张 assetPath 并过滤空串', () => {
    expect(resourceImagePaths(resource('r1', 'A', { assetPath: ' /o/a.png ' }))).toEqual(['/o/a.png'])
    expect(resourceImagePaths(resource('r2', 'B', { assetPaths: ['', '/o/b.png'] }))).toEqual(['/o/b.png'])
    expect(resourceImagePaths(resource('r3', 'C'))).toEqual([])
  })

  it('主参考图挪到首位，其余保序去重（Windows 反斜杠认同一张）', () => {
    expect(withPrimaryViewFirst(['/o/a.png', '/o/b.png'], '/o/b.png'))
      .toEqual(['/o/b.png', '/o/a.png'])
    // 反斜杠写法的同一张图不重复带（首图底图语义不能被冲掉）
    expect(withPrimaryViewFirst(['/o/front.png', '/o/side.png'], '\\o\\front.png'))
      .toEqual(['\\o\\front.png', '/o/side.png'])
    // 主参考原本不在列表里：插到最前面，不丢原有图
    expect(withPrimaryViewFirst(['/o/a.png'], '/o/new.png'))
      .toEqual(['/o/new.png', '/o/a.png'])
    // 空主参考不改变顺序（清控件时不误删资源已有图）
    expect(withPrimaryViewFirst(['/o/a.png', '/o/b.png'], '  '))
      .toEqual(['/o/a.png', '/o/b.png'])
    // 写回资源后，resolveRefImages 的首图就是主参考
    const r = resource('r4', 'D', { assetPaths: withPrimaryViewFirst(['/o/a.png', '/o/b.png'], '/o/b.png') })
    expect(resourceImagePaths(r)[0]).toBe('/o/b.png')
  })
})

describe('shot-refs：生成入参组装', () => {
  it('图片模式带 images，视频模式与空图返回空对象', () => {
    expect(generateRefArgs('image', ['/o/a.png', '/o/b.png'])).toEqual({ images: ['/o/a.png', '/o/b.png'] })
    // 视频宿主只认单张 image（图生视频首帧），这里绝不隐式注入
    expect(generateRefArgs('video', ['/o/a.png'])).toEqual({})
    expect(generateRefArgs('image', [])).toEqual({})
  })
})
