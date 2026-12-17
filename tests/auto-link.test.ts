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

describe('段落显式实体名挂引用（场景/服装不漏）', () => {
  const projectResources = () => [
    resource('r-role', '白玉堂'),
    resource('r-scene', '陷空岛石屋', { kind: 'scene' }),
    resource('r-costume', '白玉堂·锦毛鼠夜行装', { kind: 'costume', note: '穿着者=白玉堂；夜行装' }),
    resource('r-prop', '巨阙剑', { kind: 'prop' }),
  ]

  it('出场角色与地点按名称精确挂上，即使提示词里只写了描述词', () => {
    const refs = autoLinkResourceRefs(
      '内景，日，中近景，怒目圆瞪，抬手指前方', projectResources(), [],
      { characters: ['白玉堂'], location: '陷空岛石屋' },
    )
    expect(refs.map(ref => ref.id)).toEqual(['r-role', 'r-scene', 'r-costume'])
    expect(refs.map(ref => ref.order)).toEqual([1, 2, 3])
  })

  it('服装按穿着者带出：命中角色就挂他的衣服，不串到别人', () => {
    const resources = [
      ...projectResources(),
      resource('r-costume2', '展昭·御前官袍', { kind: 'costume', note: '穿着者=展昭；官袍' }),
    ]
    const refs = autoLinkResourceRefs('白玉堂出场', resources, [], { characters: ['白玉堂'] })
    const ids = refs.map(ref => ref.id)
    expect(ids).toContain('r-costume')
    expect(ids).not.toContain('r-costume2')
  })

  it('同名冲突的名字不自动挑，避免挂错角色', () => {
    const resources = [
      resource('r1', '白玉堂'),
      resource('r2', '白玉堂', { note: '第一版定妆' }),
    ]
    const refs = autoLinkResourceRefs('出场', resources, [], { characters: ['白玉堂'] })
    expect(refs).toEqual([])
  })

  it('没给 hints 时行为与旧版完全一致，老镜头不受影响', () => {
    expect(autoLinkResourceRefs('林夏走进雨夜街道', [
      resource('r1', '林夏'),
      resource('r2', '雨夜街道', { kind: 'scene' }),
    ])).toEqual([
      { kind: 'resource', id: 'r1', order: 1 },
      { kind: 'resource', id: 'r2', order: 2 },
    ])
  })
})
