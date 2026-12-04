import { describe, expect, it } from 'vitest'
import {
  checkMultiRole,
  checkRoleConsistency,
  roleViewCount,
  type RoleConsistencyInput,
} from '../src/workbench/role-consistency.ts'

function card(extra: Partial<RoleConsistencyInput> = {}): RoleConsistencyInput {
  return {
    id: 'role-1', name: '林夏',
    views: { front: '/outputs/front.png', side: '/outputs/side.png', back: '/outputs/back.png' },
    primaryView: '/outputs/front.png',
    ...extra,
  }
}

describe('P1-1 角色一致性检查', () => {
  it('三视图齐 + 主参考图时无提示', () => {
    expect(checkRoleConsistency(card())).toEqual([])
    expect(roleViewCount(card())).toBe(3)
  })

  it('缺视图时列出缺哪几张；脏路径不算有图', () => {
    const issues = checkRoleConsistency(card({
      views: { front: '/outputs/front.png', side: '   ' },
    }))
    expect(issues).toEqual([{ code: 'missing-view', roleId: 'role-1', detail: 'side,back' }])
    expect(roleViewCount(card({ views: { front: '/a', side: '  ', back: '' } }))).toBe(1)
  })

  it('三视图齐但没有主参考/资产时提示 no-reference', () => {
    const issues = checkRoleConsistency(card({ primaryView: undefined, assetPath: undefined, assetPaths: [] }))
    expect(issues).toEqual([{ code: 'no-reference', roleId: 'role-1', detail: '林夏' }])
    // assetPaths 里有一张就算有参考
    expect(checkRoleConsistency(card({
      primaryView: undefined, assetPath: undefined, assetPaths: ['/outputs/a.png'],
    }))).toEqual([])
  })

  it('同镜多角色才提示，单角色与资产引用不提示', () => {
    const resources = [
      { id: 'r1', kind: 'role', name: '林夏' },
      { id: 'r2', kind: 'role', name: '老周' },
      { id: 's1', kind: 'scene', name: '雨夜街道' },
    ]
    expect(checkMultiRole([{ kind: 'resource', id: 'r1' }, { kind: 'resource', id: 'r2' }], resources))
      .toEqual([{ code: 'multi-role', detail: '林夏、老周' }])
    expect(checkMultiRole([{ kind: 'resource', id: 'r1' }], resources)).toEqual([])
    expect(checkMultiRole([{ kind: 'asset', id: 'r1' }, { kind: 'resource', id: 'r2' }], resources)).toEqual([])
  })
})
