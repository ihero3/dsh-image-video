/** Storyboard planning (A-7): deterministic, honest split of a script into shots. */
import { describe, expect, it } from 'vitest'
import { planStoryboard } from '../src/workbench/storyboard.ts'
import {
  assembleStoryboardShots, buildStoryboardStepPrompt, parseStoryboardDrafts,
} from '../src/workbench/storyboard-plan.ts'

const resources = [
  { id: 'r1', kind: 'role', name: '小雨' },
  { id: 'r2', kind: 'scene', name: '雨夜街头' },
  { id: 'r3', kind: 'prop', name: '黑伞' },
]

describe('planStoryboard', () => {
  it('splits a script into shots with prompts', () => {
    const { shots } = planStoryboard({ script: '小雨站在雨夜街头。她撑开黑伞。远处霓虹闪烁。', resources })
    expect(shots).toHaveLength(3)
    expect(shots[0]!.index).toBe(1)
    expect(shots[0]!.characters).toContain('小雨')
    expect(shots[0]!.scene).toBe('雨夜街头')
    expect(shots.every(shot => shot.imagePrompt.trim() !== '' && shot.videoPrompt.trim() !== '')).toBe(true)
  })

  it('honours a requested shot count and caps it at the sentence count', () => {
    const { shots } = planStoryboard({ script: '第一句。第二句。', shots: 5 })
    expect(shots).toHaveLength(2)
  })

  it('reports which resources were referenced', () => {
    const { referencedResourceIds } = planStoryboard({ script: '小雨在雨夜街头撑开黑伞。', resources })
    expect(referencedResourceIds).toContain('r1')
    expect(referencedResourceIds).toContain('r2')
    expect(referencedResourceIds).toContain('r3')
  })

  it('rejects an empty script instead of inventing shots', () => {
    expect(() => planStoryboard({ script: '   ' })).toThrow('剧本不能为空')
  })

  it('规则拆解也给出分镜表字段与最终提示词，不编造对白/音效', () => {
    const { shots } = planStoryboard({ script: '小雨站在雨夜街头，撑开黑伞。' })
    const shot = shots[0]!
    expect(shot.shotSize).toBe('中景')
    expect(shot.lighting).toBe('光影统一')
    expect(shot.camera).toContain('镜头运动克制')
    expect(shot.dialogue).toBeUndefined()
    expect(shot.sound).toBeUndefined()
    expect(shot.finalPrompt).toContain('景别：中景')
    expect(shot.finalPrompt).toContain('分镜提示词：')
  })
})

describe('storyboard model plan', () => {
  it('asks for and parses the structured shot fields, then composes the final prompt', () => {
    const prompt = buildStoryboardStepPrompt('shots', { script: '雨夜街头，小雨撑伞走来。' })
    for (const field of ['shotSize', 'lighting', 'speaker', 'dialogue', 'sound', 'camera']) {
      expect(prompt.system).toContain(field)
    }
    // 对白驱动拆镜：一句话一个镜头，双人对话用正反打（体检报告 9.4 P1）
    expect(prompt.system).toContain('正反打')
    const raw = JSON.stringify([{
      shot: '小雨撑伞走来',
      roles: [], props: [], scene: '',
      action: '撑伞走来', camera: '缓慢推近',
      shotSize: '中景', lighting: '冷蓝月光', speaker: '小雨', dialogue: '你来了', sound: '雨声',
    }])
    const draft = parseStoryboardDrafts(raw)[0]!
    expect(draft.shotSize).toBe('中景')
    expect(draft.speaker).toBe('小雨')
    expect(draft.sound).toBe('雨声')
    const shot = assembleStoryboardShots({ roles: [], props: [], scenes: [] }, [draft])[0]!
    expect(shot.lighting).toBe('冷蓝月光')
    expect(shot.finalPrompt).toContain('光照氛围：冷蓝月光')
    expect(shot.finalPrompt).toContain('运镜：缓慢推近')
    expect(shot.finalPrompt).toContain('音效：雨声')
    expect(shot.finalPrompt).toContain('对白/旁白：小雨：你来了')
  })
})
