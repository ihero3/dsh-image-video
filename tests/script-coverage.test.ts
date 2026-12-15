/**
 * 正文覆盖契约：原文逐段必须保留，漏段要能被检出。
 * 治"模型改写正文时把颜查散相助这类无引号段落整段丢掉"的老问题。
 */
import { describe, expect, it } from 'vitest'
import {
  missingParagraphs, paragraphCoverageRule, splitParagraphs,
} from '../src/workbench/episode-slice.ts'

const ORIGINAL = [
  '且说展昭自耀武楼献艺之后，天子大悦，即封为御前四品带刀护卫，赐号御猫。',
  '一日行至杭州，见一书生颜查散遭人讹诈，白玉堂暗中出手相助，遂与结为异姓兄弟。',
  '安顿好颜查散，白玉堂径自北上，夜入开封府，在墙上留诗一首。',
].join('\n\n')

describe('正文段落覆盖', () => {
  it('按空行切段，空段忽略', () => {
    expect(splitParagraphs(ORIGINAL)).toHaveLength(3)
    expect(splitParagraphs('\n\n  \n')).toEqual([])
  })

  it('模型正文漏掉整段时能检出', () => {
    const produced = '展昭献艺之后被封为御前带刀护卫。\n留诗一首而后去。'
    const missing = missingParagraphs(ORIGINAL, produced)
    expect(missing.length).toBeGreaterThan(0)
    expect(missing.some(paragraph => paragraph.includes('颜查散'))).toBe(true)
  })

  it('正文逐字保留原文时判为全覆盖', () => {
    expect(missingParagraphs(ORIGINAL, ORIGINAL)).toEqual([])
  })

  it('覆盖清单列出每段首句并要求正文逐字保留', () => {
    const rule = paragraphCoverageRule(ORIGINAL)
    expect(rule).toContain('共 3 段')
    expect(rule).toContain('颜查散')
    expect(rule).toContain('逐字保留原文全文')
  })
})
