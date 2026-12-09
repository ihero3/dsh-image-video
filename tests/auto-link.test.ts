import { describe, expect, it } from 'vitest'
import { autoLinkResourceRefs, suggestResourceLinks } from '../src/workbench/auto-link.ts'
import type { ResourceRecord } from '../src/workbench/records.ts'

function resource(
  id: string,
  name: string,
  extra: Partial<ResourceRecord> = {},
): ResourceRecord {
  return {
    schemaVersion: 5, id, projectId: 'prj-1', kind: 'role', name,
    scope: 'project', createdAt: '2026-12-04T00:00:00.000Z', updatedAt: '2026-12-04T00:00:00.000Z',
    ...extra,
  }
}

describe('P1-4 资源自动关联建议', () => {
  it('按资源名命中，并标注是否有参考图', () => {
    const suggestions = suggestResourceLinks('林夏走进雨夜街道', [
      resource('r1', '林夏', { assetPath: '/outputs/lin.png' }),
      resource('r2', '雨夜街道', { kind: 'scene' }),
    ])
    expect(suggestions).toHaveLength(2)
    expect(suggestions[0]).toMatchObject({ id: 'r1', term: '林夏', via: 'name', hasReference: true, ambiguous: false })
    expect(suggestions[1]).toMatchObject({ id: 'r2', term: '雨夜街道', via: 'name', hasReference: false })
  })

  it('按别名与分类标签命中，别名写在备注的「别名=…」里', () => {
    const suggestions = suggestResourceLinks('小林和阿夏在旧仓库碰面', [
      resource('r1', '林夏', { note: '主角；别名=小林/阿夏' }),
      resource('r2', '货栈', { folder: '旧仓库' }),
    ])
    expect(suggestions).toHaveLength(2)
    expect(suggestions[0]).toMatchObject({ id: 'r1', term: '小林', via: 'alias' })
    expect(suggestions[1]).toMatchObject({ id: 'r2', term: '旧仓库', via: 'folder' })
  })

  it('已引用的资源不再建议；单字名不误匹配', () => {
    const suggestions = suggestResourceLinks('夏在街头，林夏走来', [
      resource('r1', '林夏'),
      resource('r2', '夏'),
    ], [{ kind: 'resource', id: 'r1', order: 1 }])
    expect(suggestions).toHaveLength(0)
  })

  it('同名不同资源各自标 ambiguous，不自动挑一个', () => {
    const suggestions = suggestResourceLinks('林夏出现', [
      resource('r1', '林夏', { note: '第一版定妆' }),
      resource('r2', '林夏', { kind: 'scene' }),
    ])
    expect(suggestions).toHaveLength(2)
    expect(suggestions.every(suggestion => suggestion.ambiguous)).toBe(true)
  })

  it('空文本、空资源列表返回空；名称优先级高于别名', () => {
    expect(suggestResourceLinks('', [resource('r1', '林夏')])).toEqual([])
    expect(suggestResourceLinks('林夏', [])).toEqual([])
    const suggestions = suggestResourceLinks('林夏和林夏的朋友', [
      resource('r1', '林夏', { note: '别名=林夏的朋友' }),
    ])
    expect(suggestions[0]).toMatchObject({ via: 'name', term: '林夏' })
  })
})

describe('生成分镜时预填无歧义引用', () => {
  it('命中唯一资源 → 生成从 1 连续编号的资源引用', () => {
    expect(autoLinkResourceRefs('林夏走进雨夜街道', [
      resource('r1', '林夏'),
      resource('r2', '雨夜街道', { kind: 'scene' }),
      resource('r3', '无关的伞', { kind: 'prop' }),
    ])).toEqual([
      { kind: 'resource', id: 'r1', order: 1 },
      { kind: 'resource', id: 'r2', order: 2 },
    ])
  })

  it('同名冲突的资源一律不预填，留给用户手选', () => {
    expect(autoLinkResourceRefs('林夏出现', [
      resource('r1', '林夏', { note: '第一版定妆' }),
      resource('r2', '林夏', { kind: 'scene' }),
    ])).toEqual([])
  })

  it('已引用的资源不重复写入，新引用接在后面编号', () => {
    expect(autoLinkResourceRefs('林夏和雨夜街道', [
      resource('r1', '林夏'),
      resource('r2', '雨夜街道', { kind: 'scene' }),
    ], [{ kind: 'resource', id: 'r1', order: 1 }])).toEqual([
      { kind: 'resource', id: 'r2', order: 2 },
    ])
  })
})
