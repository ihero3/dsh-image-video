/**
 * `P1-4` 资源描述拼词：把引用到的资源描述并进生成提示词。
 *
 * 断言三件事：①顺序与去重按引用 `order`/资源 id；②失效引用与素材引用如实记
 * `skipped`，不静默丢也不按文件名编描述；③没有可描述资源时提示词逐字节不变，
 * 老镜头不受影响。措辞复用 `buildComposePrompt`，与 `media/compose` 同口径。
 */
import { describe, expect, it } from 'vitest'
import { composeShotPrompt } from '../src/workbench/shot-prompt.ts'
import type { SegmentRef } from '../src/workbench/episodes.ts'
import type { ResourceRecord } from '../src/workbench/records.ts'

const STAMP = '2026-12-07T00:00:00.000Z'

function resource(id: string, name: string, extra: Partial<ResourceRecord> = {}): ResourceRecord {
  return {
    schemaVersion: 5, id, projectId: 'prj-1', kind: 'role', name, scope: 'project',
    createdAt: STAMP, updatedAt: STAMP, ...extra,
  }
}

function ref(kind: SegmentRef['kind'], id: string, order: number): SegmentRef {
  return { kind, id, order }
}

describe('shot-prompt：资源描述拼词', () => {
  it('按引用 order 拼入资源名称与备注，措辞与 media/compose 一致', () => {
    const result = composeShotPrompt({
      prompt: '林夏走进雨夜街道',
      refs: [ref('resource', 'street', 2), ref('resource', 'role', 1)],
      resources: [
        resource('role', '林夏', { note: '红衣长发' }),
        resource('street', '雨夜街道', { kind: 'scene', note: '霓虹灯' }),
      ],
    })
    expect(result.prompt).toBe('林夏走进雨夜街道\nrole「林夏」：红衣长发\nscene「雨夜街道」：霓虹灯')
    expect(result.subjects).toEqual([
      { kind: 'role', name: '林夏', note: '红衣长发' },
      { kind: 'scene', name: '雨夜街道', note: '霓虹灯' },
    ])
    expect(result.skipped).toEqual([])
  })

  it('没有备注的资源只拼名称，不造占位描述', () => {
    const result = composeShotPrompt({
      prompt: '主角登场',
      refs: [ref('resource', 'role', 1)],
      resources: [resource('role', '林夏')],
    })
    expect(result.prompt).toBe('主角登场\nrole「林夏」')
    expect(result.subjects).toEqual([{ kind: 'role', name: '林夏' }])
  })

  it('同一资源被多次引用只描述一次，按首次出现的 order 排', () => {
    const result = composeShotPrompt({
      prompt: '主角登场',
      refs: [ref('resource', 'role', 3), ref('resource', 'role', 1)],
      resources: [resource('role', '林夏')],
    })
    expect(result.subjects).toHaveLength(1)
    expect(result.prompt).toBe('主角登场\nrole「林夏」')
  })

  it('引用失效的资源与素材引用记 skipped，不按文件名编描述', () => {
    const result = composeShotPrompt({
      prompt: '主角登场',
      refs: [ref('resource', 'gone', 1), ref('asset', 'ast-1', 2), ref('resource', 'role', 3)],
      resources: [resource('role', '林夏')],
    })
    expect(result.prompt).toBe('主角登场\nrole「林夏」')
    expect(result.skipped).toEqual([
      { kind: 'resource', id: 'gone', reason: 'missing' },
      { kind: 'asset', id: 'ast-1', reason: 'asset' },
    ])
  })

  it('没有可用主体时提示词逐字节等于入参（老镜头零变化）', () => {
    const prompt = '  主角登场  \n第二行  '
    const empty = composeShotPrompt({ prompt, refs: [], resources: [] })
    expect(empty.prompt).toBe(prompt)
    expect(empty.subjects).toEqual([])
    const assetOnly = composeShotPrompt({ prompt, refs: [ref('asset', 'ast-1', 1)], resources: [] })
    expect(assetOnly.prompt).toBe(prompt)
  })

  it('order 相同的引用保持原数组顺序，不随机换位', () => {
    const result = composeShotPrompt({
      prompt: '主角登场',
      refs: [ref('resource', 'b', 1), ref('resource', 'a', 1)],
      resources: [resource('a', '甲'), resource('b', '乙')],
    })
    expect(result.subjects.map(subject => subject.name)).toEqual(['乙', '甲'])
  })
})
