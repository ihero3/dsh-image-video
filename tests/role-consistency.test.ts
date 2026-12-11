import { describe, expect, it } from 'vitest'
import {
  checkMultiRole,
  checkRoleConsistency,
  type RoleConsistencyInput,
} from '../src/workbench/role-consistency.ts'

function card(extra: Partial<RoleConsistencyInput> = {}): RoleConsistencyInput {
  return {
    id: 'role-1', name: '林夏',
    primaryView: '/outputs/front.png',
    ...extra,
  }
}

describe('角色一致性检查', () => {
  it('有主参考图时无提示', () => {
    expect(checkRoleConsistency(card())).toEqual([])
  })

  it('旧数据的 views 字段被忽略，只看主参考/资产图', () => {
    // 历史上 RoleCard 带过 views 字段，新口径不再要求三视图
    const legacy = { ...card(), views: { front: '/a', side: '', back: '' } } as RoleConsistencyInput
    expect(checkRoleConsistency(legacy)).toEqual([])
    expect(checkRoleConsistency(card({ primaryView: '   ', assetPath: '/outputs/a.png' }))).toEqual([])
  })

  it('没有主参考/资产时提示 no-reference', () => {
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
