/**
 * 跨集角色外貌锁定：外貌逐字一致、服饰可换。
 * 治"展昭上集红衣下集黑衣、壮年被写成白发老者"这类跨集外貌漂移。
 */
import { describe, expect, it } from 'vitest'
import {
  buildRoleAppearancePrompt, enforceRoleAppearance, inferRoleAppearanceFromPlan, parseRoleAppearance, roleAppearanceRule,
} from '../src/workbench/role-appearance.ts'

describe('角色外貌锁定表', () => {
  it('抽取提示词明确只锁生理外貌、不含服饰', () => {
    const prompt = buildRoleAppearancePrompt('展昭封御猫。白玉堂留诗。')
    expect(prompt).toContain('严禁把服饰')
    expect(prompt).toContain('外貌锁定词')
    expect(prompt).toContain('展昭封御猫')
  })

  it('解析角色外貌并剔除误写进来的服饰', () => {
    const raw = '{"roles":['
      + '{"name":"展昭","appearance":"二十五岁，眉目清正，黑发束起，身着红色公服，身形挺拔"},'
      + '{"name":"白玉堂","appearance":"面容清俊冷峭，黑发高束，雪白劲装"}'
      + ']}'
    expect(parseRoleAppearance(raw)).toEqual([
      { name: '展昭', appearance: '二十五岁，眉目清正，黑发束起，身形挺拔' },
      { name: '白玉堂', appearance: '面容清俊冷峭，黑发高束' },
    ])
  })

  it('缺字段或非法 JSON 时返回空表，不抛错', () => {
    expect(parseRoleAppearance('not json')).toEqual([])
    expect(parseRoleAppearance('{"roles":[{"name":""}]}')).toEqual([])
  })

  it('锁定提示词要求外貌逐字一致、服饰可换', () => {
    const rule = roleAppearanceRule([{ name: '展昭', appearance: '眉目清正，黑发束起' }])
    expect(rule).toContain('逐字一致')
    expect(rule).toContain('展昭：眉目清正，黑发束起')
    expect(rule).toContain('服饰')
    expect(rule).toContain('可以按剧情更换')
    expect(rule).toContain('不许跨集变化')
  })

  it('空表返回空串，不打扰原有提示词', () => {
    expect(roleAppearanceRule([])).toBe('')
  })

  it('确定性注入外貌：跨集改写五官时统一为锁定词，服饰照旧保留', () => {
    const roles = [{ name: '展昭', appearance: '二十七八岁，脸型方正，浓眉深目，黑发束髻' }]
    const plan = [
      { segments: [{ shots: [{ imagePrompt: '展昭三十岁青年男子，剑眉如刀双眸锐利，穿青色武官袍立于台前' }] }] },
      { segments: [{ shots: [{ imagePrompt: '古装侠客展昭，二十七八岁，面容俊朗方正，一袭夜行黑衣' }] }] },
    ]
    const out = enforceRoleAppearance(plan, roles)
    for (const episode of out) {
      const prompt = episode.segments[0]!.shots[0]!.imagePrompt
      expect(prompt).toContain('二十七八岁，脸型方正，浓眉深目，黑发束髻')
      expect(prompt).not.toContain('剑眉如刀')
      expect(prompt).not.toContain('面容俊朗方正')
    }
    expect(out[0]!.segments[0]!.shots[0]!.imagePrompt).toContain('青色武官袍')
    expect(out[1]!.segments[0]!.shots[0]!.imagePrompt).toContain('夜行黑衣')
  })

  it('不含该角色的镜头不被改动', () => {
    const plan = [{ segments: [{ shots: [{ imagePrompt: '白玉堂白衣立于院中' }] }] }]
    expect(enforceRoleAppearance(plan, [{ name: '展昭', appearance: '浓眉深目' }]))
      .toEqual(plan)
  })

  it('从首集分镜自动推断角色外貌基线（零额外模型调用）', () => {
    const first = {
      segments: [{
        charactersPresent: ['展昭', '白玉堂'],
        shots: [{
          imagePrompt: '展昭二十五岁上下，眉目清正，黑发束起，身形挺拔，身着青色武官袍；白玉堂二十出头，眉目俊朗，黑发高束，穿白色劲装',
        }],
      }],
    }
    const roles = inferRoleAppearanceFromPlan(first)
    expect(roles.map(role => role.name)).toEqual(['展昭', '白玉堂'])
    expect(roles[0]!.appearance).toContain('二十五岁上下')
    expect(roles[0]!.appearance).not.toContain('武官袍')
    expect(roles[1]!.appearance).toContain('眉目俊朗')
    expect(roles[1]!.appearance).not.toContain('劲装')
  })
})
