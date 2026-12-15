/**
 * 环节技能（stage）契约：
 * - 四个内置环节技能存在且各管一个环节；
 * - 用户选了技能就优先用用户的，没选就回退到该环节默认技能。
 */
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { SKILL_KINDS, SkillLibrary } from '../src/workbench/skills.ts'
import { stageSkillId } from '../src/host/rpc.ts'

describe('环节技能', () => {
  it('stage 是合法技能类型，四个内置环节技能存在', async () => {
    expect(SKILL_KINDS).toContain('stage')
    const library = new SkillLibrary({ directory: await mkdtemp(tmpdir() + '/stage-skills-') })
    const stages = await library.list({ kind: 'stage' })
    expect(stages.map(skill => skill.id)).toEqual(expect.arrayContaining([
      'builtin-stage-plan', 'builtin-stage-storyboard', 'builtin-stage-assets', 'builtin-stage-review',
    ]))
    // 每个技能正文只讲本环节，不夹带全流程指令
    const plan = stages.find(skill => skill.id === 'builtin-stage-plan')!
    expect(plan.prompt).toContain('分集')
    expect(plan.prompt).not.toContain('转场')
    const storyboard = stages.find(skill => skill.id === 'builtin-stage-storyboard')!
    expect(storyboard.prompt).toContain('转场')
    expect(storyboard.prompt).not.toContain('钩子')
  })

  it('用户显式选技能时用用户的，没选时回退到环节默认', () => {
    expect(stageSkillId({ skillId: 'user-custom' }, 'builtin-stage-plan')).toBe('user-custom')
    expect(stageSkillId({}, 'builtin-stage-plan')).toBe('builtin-stage-plan')
    expect(stageSkillId({ skillId: '' }, 'builtin-stage-storyboard')).toBe('builtin-stage-storyboard')
  })
})
