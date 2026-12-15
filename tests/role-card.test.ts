/**
 * 角色卡（P1）：归一化、提示词块拼装与存储往返。
 */
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { describeRoleCards, normalizeRoleCard, type ResourceRecord } from '../src/workbench/records.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'

function resource(name: string, roleCard?: ResourceRecord['roleCard'], kind: ResourceRecord['kind'] = 'role'): ResourceRecord {
  return {
    schemaVersion: 1, id: `res-${name}`, projectId: 'prj-1', kind, name,
    ...roleCard === undefined ? {} : { roleCard },
    scope: 'project', createdAt: '2026-12-15T00:00:00.000Z', updatedAt: '2026-12-15T00:00:00.000Z',
  }
}

describe('normalizeRoleCard', () => {
  it('去空白、丢空字段；全空视为未填', () => {
    expect(normalizeRoleCard({ identity: ' 假女婿 ', goal: '', secret: '  印章 ' }))
      .toEqual({ identity: '假女婿', secret: '印章' })
    expect(normalizeRoleCard({ identity: '   ', goal: '' })).toBeUndefined()
    expect(normalizeRoleCard(undefined)).toBeUndefined()
    expect(normalizeRoleCard({})).toBeUndefined()
  })

  it('非对象 / 字段非字符串 / 超长一律拒收', () => {
    expect(() => normalizeRoleCard('身份')).toThrow(/角色卡必须是对象/)
    expect(() => normalizeRoleCard({ secret: 1 })).toThrow(/角色卡 secret 必须是字符串/)
    expect(() => normalizeRoleCard({ secret: 'x'.repeat(201) })).toThrow(/角色卡 secret 最多 200/)
  })
})

describe('describeRoleCards', () => {
  it('只挑有卡的角色，按字段拼成一段；没有卡时返回空串', () => {
    expect(describeRoleCards([
      resource('假女婿', { identity: '假女婿', goal: '混过家宴', secret: '工牌背面是印章', relation: '真千金的假未婚夫', twistIdentity: '集团太子爷' }),
      resource('真千金', { identity: '真千金' }),
      resource('旧角色'),
      resource('公司', undefined, 'brand'),
    ])).toBe([
      '角色卡（人物动机与信息差以此为准）：',
      '- 假女婿｜身份：假女婿｜目标：混过家宴｜秘密：工牌背面是印章｜与主角关系：真千金的假未婚夫｜反转身份：集团太子爷',
      '- 真千金｜身份：真千金',
    ].join('\n'))
    expect(describeRoleCards([resource('旧角色')])).toBe('')
    expect(describeRoleCards([])).toBe('')
  })
})

describe('角色卡存储往返', () => {
  it('建 / 改 / 清空，旧资源保持无卡', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-role-card-'))
    const store = new WorkbenchStore({ directory, now: () => new Date('2026-12-15T00:00:00.000Z') })
    const project = await store.createProject('人设卡')
    const plain = await store.createResource({ projectId: project.id, kind: 'role', name: '旧角色' })
    expect(plain.roleCard).toBeUndefined()

    const created = await store.createResource({
      projectId: project.id, kind: 'role', name: '假女婿',
      roleCard: { identity: ' 假女婿 ', secret: '工牌背面是印章' },
    })
    expect(created.roleCard).toEqual({ identity: '假女婿', secret: '工牌背面是印章' })

    const updated = await store.updateResource(created.id, { roleCard: { goal: '混过家宴' } })
    expect(updated?.roleCard).toEqual({ goal: '混过家宴' })

    const kept = await store.updateResource(created.id, { note: '外观不变' })
    expect(kept?.roleCard).toEqual({ goal: '混过家宴' })

    const cleared = await store.updateResource(created.id, { roleCard: null })
    expect(cleared?.roleCard).toBeUndefined()
    const reloaded = await store.findResource(created.id)
    expect(reloaded?.roleCard).toBeUndefined()
    expect(reloaded?.note).toBe('外观不变')
  })
})
