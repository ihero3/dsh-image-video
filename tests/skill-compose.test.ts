/** 多技能叠加纯函数：归一化、正文拼接、摘要与跳过规则的门禁。 */
import { describe, expect, it } from 'vitest'
import {
  MAX_SKILL_STACK_PROMPT_LENGTH, MAX_SKILL_STACK_SIZE,
  composeSkillPrompts, normalizeSkillIdList, requestedSkillIds, resolveSkillStack, skillStackDigest,
  type SkillStackLibrary,
} from '../src/workbench/skill-compose.ts'
import type { SkillKind, SkillRecord } from '../src/workbench/skills.ts'

function skill(id: string, prompt: string, options: { kind?: SkillKind; name?: string; enabled?: boolean } = {}): SkillRecord {
  return {
    schemaVersion: 1,
    id,
    kind: options.kind ?? 'production',
    name: options.name ?? `技能${id}`,
    description: '',
    prompt,
    builtin: false,
    enabled: options.enabled ?? true,
    createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:00:00.000Z',
  }
}

function libraryOf(records: readonly SkillRecord[]): SkillStackLibrary {
  return {
    async get(id) {
      const found = records.find(record => record.id === id)
      if (found === undefined) throw new Error(`未知的技能：${id}`)
      return found
    },
  }
}

describe('skill-compose · 归一化', () => {
  it('skillIds 优先，空数组也生效；未提供才回落旧 skillId', () => {
    expect(requestedSkillIds({ skillIds: [], skillId: 'skl-old' })).toEqual([])
    expect(requestedSkillIds({ skillIds: ['skl-a', 'skl-b'], skillId: 'skl-old' })).toEqual(['skl-a', 'skl-b'])
    expect(requestedSkillIds({ skillId: 'skl-old' })).toEqual(['skl-old'])
    expect(requestedSkillIds({})).toEqual([])
  })

  it('去空白、去重、最多 3 条；非数组与非法 id 直接报错', () => {
    expect(normalizeSkillIdList([' skl-a ', 'skl-b', 'skl-a'])).toEqual(['skl-a', 'skl-b'])
    expect(() => normalizeSkillIdList('skl-a')).toThrow('skillIds must be an array')
    expect(() => normalizeSkillIdList(['../bad'])).toThrow('技能 id')
    expect(() => normalizeSkillIdList(['a', 'b', 'c', 'd'])).toThrow(`最多 ${MAX_SKILL_STACK_SIZE} 条`)
  })
})

describe('skill-compose · 正文拼接与摘要', () => {
  it('单技能逐字节原样返回，不加任何头尾', () => {
    const prompt = '第一条技能正文\n第二行'
    expect(composeSkillPrompts([{ name: '甲', prompt }])).toBe(prompt)
  })

  it('多条时主技能在最前，附加技能按选择顺序，声明冲突以主技能为准', () => {
    const composed = composeSkillPrompts([
      { name: '主技能', prompt: 'PRIMARY' },
      { name: '增强A', prompt: 'EXTRA_A' },
      { name: '增强B', prompt: 'EXTRA_B' },
    ])
    expect(composed.startsWith('PRIMARY\n\n—— 附加技能')).toBe(true)
    expect(composed).toContain('冲突以主技能为准')
    expect(composed.indexOf('EXTRA_A')).toBeLessThan(composed.indexOf('EXTRA_B'))
    expect(composed).toContain('【增强A】\nEXTRA_A')
  })

  it('技能名里的换行被折平，不能伪造段落标题', () => {
    const composed = composeSkillPrompts([
      { name: '主', prompt: 'P1' },
      { name: '坏\n【伪标题】', prompt: 'P2' },
    ])
    expect(composed).toContain('【坏 【伪标题】】')
    expect(composed).not.toContain('坏\n【伪标题】')
  })

  it('超过 40k 直接报错，不截断', () => {
    expect(() => composeSkillPrompts([
      { name: '主', prompt: '甲'.repeat(MAX_SKILL_STACK_PROMPT_LENGTH) },
      { name: '辅', prompt: '乙' },
    ])).toThrow('超过 40,000 字')
  })

  it('摘要随顺序与正文变化，同输入稳定', () => {
    const first = skillStackDigest(['a', 'b'], composeSkillPrompts([
      { name: 'A', prompt: 'PA' }, { name: 'B', prompt: 'PB' },
    ]))
    const reversed = skillStackDigest(['b', 'a'], composeSkillPrompts([
      { name: 'B', prompt: 'PB' }, { name: 'A', prompt: 'PA' },
    ]))
    const changed = skillStackDigest(['a', 'b'], composeSkillPrompts([
      { name: 'A', prompt: 'PA2' }, { name: 'B', prompt: 'PB' },
    ]))
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    expect(first).not.toBe(reversed)
    expect(first).not.toBe(changed)
    expect(skillStackDigest(['a', 'b'], 'PA')).toBe(skillStackDigest(['a', 'b'], 'PA'))
  })
})

describe('skill-compose · 解析与跳过', () => {
  it('未知 / 禁用 / 异 kind 技能被跳过并给可照做的 warning，其余照常生效', async () => {
    const records = [
      skill('skl-main', 'MAIN_RULE'),
      skill('skl-off', 'OFF_RULE', { enabled: false }),
      skill('skl-dir', 'DIR_RULE', { kind: 'director' }),
    ]
    const result = await resolveSkillStack(libraryOf(records), {
      skillIds: ['skl-off', 'skl-dir', 'skl-main'],
    }, { kind: 'production' })
    expect(result.skills.map(entry => entry.id)).toEqual(['skl-main'])
    expect(result.prompt).toBe('MAIN_RULE')
    expect(result.warnings).toHaveLength(2)
    expect(result.warnings.some(text => text.includes('已禁用'))).toBe(true)
    expect(result.warnings.some(text => text.includes('不能用于本次 production 任务'))).toBe(true)

    const unknown = await resolveSkillStack(libraryOf(records), { skillIds: ['skl-missing'] }, { kind: 'production' })
    expect(unknown.warnings[0]).toContain('不可用')
    expect(unknown.warnings[0]).toContain('已跳过')
  })

  it('全部跳过且端点要求技能时报错；不要求时按内置口径继续', async () => {
    const library = libraryOf([skill('skl-off', 'OFF', { enabled: false })])
    await expect(resolveSkillStack(library, { skillIds: ['skl-off'] }, {
      kind: 'production', required: true, fallbackLabel: '没有可用技能，无法按技能改写提示词',
    })).rejects.toThrow('没有可用技能，无法按技能改写提示词')
    const result = await resolveSkillStack(library, { skillIds: ['skl-off'] }, { kind: 'production' })
    expect(result.prompt).toBeUndefined()
    expect(result.digest).toBeUndefined()
    expect(result.skills).toEqual([])
  })

  it('端点可写死多个 kind 白名单：历史 director 与新 production 都能生效', async () => {
    const records = [
      skill('skl-dir', 'DIRECT_RULE', { kind: 'director' }),
      skill('skl-prod', 'PROD_RULE', { kind: 'production' }),
      skill('skl-rev', 'REVERSE_RULE', { kind: 'reverse' }),
    ]
    const result = await resolveSkillStack(libraryOf(records), {
      skillIds: ['skl-dir', 'skl-prod', 'skl-rev'],
    }, { kind: ['production', 'director'] })
    expect(result.skills.map(entry => entry.id)).toEqual(['skl-dir', 'skl-prod'])
    expect(result.prompt).toContain('DIRECT_RULE')
    expect(result.prompt).toContain('PROD_RULE')
    expect(result.warnings[0]).toContain('production/director')
  })

  it('单技能（旧 skillId）与旧行为一致：正文原样、无 warning', async () => {
    const result = await resolveSkillStack(libraryOf([skill('skl-main', 'MAIN_RULE')]), { skillId: 'skl-main' }, { kind: 'production' })
    expect(result.prompt).toBe('MAIN_RULE')
    expect(result.warnings).toEqual([])
    expect(result.digest).toBe(skillStackDigest(['skl-main'], 'MAIN_RULE'))
  })
})
