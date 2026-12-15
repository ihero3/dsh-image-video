/**
 * 步一分集表：只出表、不写正文。覆盖提示词、解析容错与规则兜底口径。
 */
import { describe, expect, it } from 'vitest'
import {
  buildOutlinePrompt, outlineEpisodesByRules, parseEpisodeOutline, MAX_OUTLINE_LOGLINE,
  type EpisodePlanRequest,
} from '../src/workbench/episode-plan.ts'

const request: EpisodePlanRequest = {
  script: '第1集 雨夜\n林夏在天台撑伞。追兵堵住楼梯。\n第2集 天台\n林夏亮出身份。',
  brief: '',
  episodes: 2,
  segments: 1,
  shots: 1,
  shotDurationSec: 6,
  manualOverride: true,
}

describe('buildOutlinePrompt', () => {
  it('只要求分集表与卡片六字段，并带上技能正文', () => {
    const prompt = buildOutlinePrompt(request, 'SKILL_RULE_甲')
    expect(prompt).toContain('只出分集表')
    expect(prompt).toContain('不写每集正文')
    expect(prompt).toContain('logline')
    expect(prompt).toContain('paywall')
    expect(prompt).toContain('SKILL_RULE_甲')
    expect(prompt).toContain('第1集 雨夜')
    // 手动指定集数时给硬性要求
    expect(prompt).toContain('严格按要求：共 2 集')
  })

  it('自动模式给区间而不是硬性集数', () => {
    const automatic: EpisodePlanRequest = { ...request, manualOverride: false, minEpisodes: 3 }
    const prompt = buildOutlinePrompt(automatic)
    expect(prompt).toContain('3-12')
    expect(prompt).not.toContain('严格按要求')
  })
})

describe('parseEpisodeOutline', () => {
  const body = (items: unknown[]): string => JSON.stringify({ episodes: items })

  it('解析围栏 JSON，保留标题与卡片字段', () => {
    const raw = `\`\`\`json\n${body([{
      title: '家宴拆穿',
      card: { logline: '假女婿第一顿饭被拆穿', goal: '混过家宴', conflict: '真千金翻出工牌', payoff: '工牌背面是印章', hook: '太子爷拎着外卖站在门口', paywall: true },
    }])}\n\`\`\``
    const items = parseEpisodeOutline(raw, 12)
    expect(items).toHaveLength(1)
    expect(items[0]!.title).toBe('家宴拆穿')
    expect(items[0]!.card).toEqual({
      logline: '假女婿第一顿饭被拆穿', goal: '混过家宴', conflict: '真千金翻出工牌',
      payoff: '工牌背面是印章', hook: '太子爷拎着外卖站在门口', paywall: true,
    })
  })

  it('超量按上限截断；缺标题且缺梗概的集丢弃；只有标题时标题兜底成梗概', () => {
    const items = parseEpisodeOutline(body([
      { title: '一', card: { logline: '梗概一' } },
      { title: '二', card: { logline: '梗概二' } },
      { title: '三' },
      { card: { goal: '只有目标没有梗概' } },
      { title: '', card: { logline: '' } },
    ]), 2)
    expect(items).toHaveLength(2)
    expect(items.map(item => item.card.logline)).toEqual(['梗概一', '梗概二'])

    const withoutCard = parseEpisodeOutline(body([{ title: '只有标题的一集' }]), 12)
    expect(withoutCard[0]!.card.logline).toBe('只有标题的一集')
  })

  it('paywall 非布尔只丢该字段，不影响整行', () => {
    const items = parseEpisodeOutline(body([{
      title: '卡点集', card: { logline: '梗概', paywall: 'yes' },
    }]), 12)
    expect(items[0]!.card).toEqual({ logline: '梗概' })
  })

  it('一行可用的集都没有时如实报错', () => {
    expect(() => parseEpisodeOutline(body([{ title: '', card: { goal: '无梗概' } }]), 12))
      .toThrow(/分集表里没有可用的集/)
    expect(() => parseEpisodeOutline('不是 JSON', 12)).toThrow(/没有返回可解析的 JSON/)
  })
})

describe('outlineEpisodesByRules', () => {
  it('有「第 N 集」标记按标记切，只填标题与梗概，不编造其余字段', () => {
    const items = outlineEpisodesByRules(request.script, 0)
    expect(items).toHaveLength(2)
    expect(items[0]!.title).toBe('雨夜')
    expect(items[0]!.card).toEqual({ logline: '林夏在天台撑伞' })
    expect(items[1]!.title).toBe('天台')
    expect(items[1]!.card).toEqual({ logline: '林夏亮出身份' })
  })

  it('没有标记时按句群等分到目标集数', () => {
    const items = outlineEpisodesByRules('第一句。第二句。第三句。第四句。', 2)
    expect(items).toHaveLength(2)
    expect(items.every(item => item.card.logline !== '')).toBe(true)
    expect(items.every(item => item.title !== '')).toBe(true)
  })

  it('梗概不超过 80 字，空剧本如实报错', () => {
    const items = outlineEpisodesByRules(`${'很长的句子'.repeat(40)}。`, 1)
    expect(items[0]!.card.logline.length).toBeLessThanOrEqual(MAX_OUTLINE_LOGLINE)
    expect(() => outlineEpisodesByRules('   ', 0)).toThrow(/剧本不能为空/)
  })
})
