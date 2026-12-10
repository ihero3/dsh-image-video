/**
 * P2-3 L2-D：字段级差异纯函数的语义门禁。
 * 只读展示，不输出合并结果；数组按稳定 id（或内容哈希）对齐，不能因重排误报。
 */
import { describe, expect, it } from 'vitest'
import { displayDiffValue, diffProjectSync, stableHash } from '../src/workbench/project-sync-diff.ts'

const json = (value: unknown): string => JSON.stringify(value)

describe('project-sync-diff', () => {
  it('标量改动带三方值，未改字段不出现', () => {
    const base = json({ meta: { name: 'old', keep: 'same' } })
    const yours = json({ meta: { name: 'yours', keep: 'same' } })
    const theirs = json({ meta: { name: 'remote', keep: 'same' } })
    const result = diffProjectSync({ base, yours, theirs })
    expect(result.baseMissing).toBe(false)
    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]).toMatchObject({
      path: '$.meta.name', state: 'changed', base: 'old', yours: 'yours', theirs: 'remote',
    })
  })

  it('新增与删除字段分别标 added / removed', () => {
    const base = json({ gone: 1 })
    const yours = json({ gone: 1, localOnly: 2 })
    const theirs = json({ remoteOnly: 3 })
    const result = diffProjectSync({ base, yours, theirs })
    expect(result.entries.find(entry => entry.path === '$.localOnly')?.state).toBe('added')
    expect(result.entries.find(entry => entry.path === '$.remoteOnly')?.state).toBe('added')
    expect(result.entries.find(entry => entry.path === '$.gone')?.state).toBe('removed')
  })

  it('数组按 clipId 对齐：重排不算差异，内容改了才算', () => {
    const clips = (durations: readonly number[]): string => json({
      timeline: { tracks: [{ id: 't1', clips: [
        { clipId: 'c1', durationMs: durations[0] },
        { clipId: 'c2', durationMs: durations[1] },
      ] }] },
    })
    const base = clips([1000, 2000])
    const yours = clips([1500, 2000])
    // 远端把两条 clip 顺序换了，同时改了 c2 的时长
    const theirs = json({
      timeline: { tracks: [{ id: 't1', clips: [
        { clipId: 'c2', durationMs: 2500 },
        { clipId: 'c1', durationMs: 2000 },
      ] }] },
    })
    const result = diffProjectSync({ base, yours, theirs })
    expect(result.entries).toHaveLength(2)
    expect(result.entries.map(entry => entry.path).sort()).toEqual([
      '$.timeline.tracks[id=t1].clips[clipId=c1].durationMs',
      '$.timeline.tracks[id=t1].clips[clipId=c2].durationMs',
    ].sort())
  })

  it('无 id 的段落用内容哈希对齐，内容变了不会误配成 changed', () => {
    const base = json({ lines: ['第一句', '第二句'] })
    const yours = json({ lines: ['第一句', '第二句'] })
    const theirs = json({ lines: ['第二句', '第一句'] })
    expect(diffProjectSync({ base, yours, theirs }).entries).toHaveLength(0)
    expect(stableHash(['第一句'])).toBe(stableHash(['第一句']))

    const rewritten = diffProjectSync({ base, yours, theirs: json({ lines: ['第三句', '第二句'] }) })
    expect(rewritten.entries.map(entry => entry.state).sort()).toEqual(['added', 'removed'])
  })

  it('没有基线时标 baseMissing 并把字段列为 added，不阻断三选一', () => {
    const result = diffProjectSync({
      base: '', yours: json({ a: 1 }), theirs: json({ a: 1, b: 2 }),
    })
    expect(result.baseMissing).toBe(true)
    expect(result.entries.every(entry => entry.state === 'added')).toBe(true)
    expect(result.entries.some(entry => entry.path === '$.a')).toBe(true)
    expect(result.entries.some(entry => entry.path === '$.b')).toBe(true)
  })

  it('超过上限时截断并标记 truncated', () => {
    const result = diffProjectSync({
      base: json({ a: 0, b: 0, c: 0 }),
      yours: json({ a: 0, b: 0, c: 0 }),
      theirs: json({ a: 1, b: 2, c: 3 }),
      maxEntries: 1,
    })
    expect(result.entries).toHaveLength(1)
    expect(result.truncated).toBe(true)
  })

  it('超长值用展示截断，不把 2 MB 正文整段铺到面板', () => {
    const long = 'x'.repeat(300)
    expect(displayDiffValue(long, 40)).toContain('共 300 字')
    expect(displayDiffValue(long, 40).length).toBeLessThan(60)
  })

  it('输入不是合法 JSON 时明确报错，不吞掉脏数据', () => {
    expect(() => diffProjectSync({ base: '{}', yours: '{', theirs: '{}' })).toThrow(/本地 syncJson/)
    expect(() => diffProjectSync({ base: '{}', yours: '[]', theirs: '{}' })).toThrow(/顶层必须是对象/)
  })
})
