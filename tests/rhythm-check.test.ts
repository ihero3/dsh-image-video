/**
 * 节奏体检纯函数：结构存在性规则、边界与防误报口径（`P0-2`）。
 */
import { describe, expect, it } from 'vitest'
import { checkRhythm, RHYTHM_LIMITS } from '../src/workbench/rhythm-check.ts'
import type { EpisodePlanCard, EpisodeRecord, ShotRecord } from '../src/workbench/episodes.ts'

const STAMP = '2026-12-15T00:00:00.000Z'

function shot(order: number, durationSec: number, extra: Partial<ShotRecord> = {}): ShotRecord {
  return { id: `shot-${order}`, order, durationSec, imagePrompt: '画面', videoPrompt: '运动', refs: [], ...extra }
}

/** 按「每段几镜、每镜几秒」拼一集；layout 为空表示空集。 */
function makeEpisode(
  no: number,
  layout: readonly (readonly { sec: number, extra?: Partial<ShotRecord> }[])[],
  card?: EpisodePlanCard,
): EpisodeRecord {
  const segments = layout.map((_, index) => ({
    id: `seg-${no}-${index + 1}`, episodeId: `ep-${no}`, order: index + 1,
    durationSec: Math.max(1, layout[index]!.reduce((sum, entry) => sum + entry.sec, 0)),
    promptText: '分段', refs: [],
  }))
  const storyboards = segments.map((segment, index) => ({
    schemaVersion: 1, id: `sb-${no}-${index + 1}`, episodeId: `ep-${no}`, segmentId: segment.id,
    shots: layout[index]!.map((entry, order) => shot(order + 1, entry.sec, entry.extra)),
    updatedAt: STAMP,
  }))
  return {
    schemaVersion: 1, id: `ep-${no}`, projectId: 'prj-1', no, title: `第${no + 1}集`,
    ...card === undefined ? {} : { card },
    script: { text: '正文', updatedAt: STAMP }, segments, storyboards, resourceRefs: [], assetRefs: [],
    createdAt: STAMP, updatedAt: STAMP,
  }
}

/** 铺满规则区间的「正常集」：15 镜、3/4/5 秒交替、合计 60 秒，首尾都有台词。 */
function healthyEpisode(no: number, card?: EpisodePlanCard): EpisodeRecord {
  const shots = Array.from({ length: 15 }, (_, index) => ({
    sec: [3, 4, 5][index % 3]!,
    extra: index === 0 || index === 14 ? { dialogue: '你来了' } : {},
  }))
  return makeEpisode(no, [shots], card ?? { logline: '梗概', hook: '他会不会回头', payoff: '亮明身份' })
}

const rules = (episodes: readonly EpisodeRecord[], options?: { singleEpisode?: boolean }): string[] =>
  checkRhythm(episodes, options).findings.map(finding => finding.ruleId)

describe('checkRhythm 区间类规则', () => {
  it('提示里的集号按界面口径从 1 起，与 EpisodeRecord.no 的 0 起区分', () => {
    const report = checkRhythm([makeEpisode(0, [[{ sec: 5, extra: { dialogue: '台词' } }]])])
    expect(report.findings.length).toBeGreaterThan(0)
    expect(report.findings.every(finding => finding.message.startsWith('第 1 集'))).toBe(true)
    expect(report.findings.some(finding => finding.message.includes('第 0 集'))).toBe(false)
    const skipped = checkRhythm([makeEpisode(0, [[{ sec: 5 }]])]).skipped
    expect(skipped.every(message => message.startsWith('第 1 集'))).toBe(true)
  })

  it('时长 / 镜数 / 平均镜长偏离区间各给一条 hint', () => {
    const episode = makeEpisode(1, [Array.from({ length: 10 }, () => ({ sec: 5 }))], {
      logline: '梗概', hook: '钩子', payoff: '爽点',
    })
    expect(rules([makeEpisode(1, [Array.from({ length: 10 }, () => ({ sec: 5 }))], {
      logline: '梗概', hook: '钩子', payoff: '爽点',
    })])).toEqual(expect.arrayContaining(['rhythm-episode-duration', 'rhythm-shot-count']))
    expect(rules([episode])).not.toContain('rhythm-avg-shot-length')
  })

  it('健康集不产生任何提示', () => {
    expect(rules([healthyEpisode(1)])).toEqual([])
  })

  it('2 镜等长不报均匀病，3 镜等长才报；平均镜长超 5 秒单独提示', () => {
    const two = makeEpisode(1, [[{ sec: 5 }, { sec: 5 }]])
    expect(rules([two])).not.toContain('rhythm-uniform-duration')
    const three = makeEpisode(1, [[{ sec: 5 }, { sec: 5 }, { sec: 5 }]])
    expect(rules([three])).toContain('rhythm-uniform-duration')
    const slow = makeEpisode(1, [[{ sec: 6 }, { sec: 7 }, { sec: 8 }]])
    expect(rules([slow])).toContain('rhythm-avg-shot-length')
  })
})

describe('checkRhythm 开场与收束', () => {
  it('beats 覆盖前 3 秒通过，只有台词通过，只有时长不算节拍', () => {
    const withBeats = makeEpisode(1, [[{ sec: 5, extra: { beats: [{ sec: 3 }] } as never }]])
    expect(rules([withBeats])).not.toContain('rhythm-opening-hook')
    const withDialogue = makeEpisode(1, [[{ sec: 5, extra: { dialogue: '你来了' } }]])
    expect(rules([withDialogue])).not.toContain('rhythm-opening-hook')
    const durationOnly = makeEpisode(1, [[{ sec: 5 }]])
    expect(rules([durationOnly])).toContain('rhythm-opening-hook')
    const shortBeats = makeEpisode(1, [[{ sec: 5, extra: { beats: [{ sec: 2 }] } as never }]])
    expect(rules([shortBeats])).toContain('rhythm-opening-hook')
  })

  it('末镜没有台词与节拍时提示集尾可能落空', () => {
    const episode = makeEpisode(1, [[{ sec: 5, extra: { dialogue: '开始' } }, { sec: 5 }]])
    expect(rules([episode])).toContain('rhythm-closing')
  })
})

describe('checkRhythm 分集表字段与防误报', () => {
  it('没有卡片的集只进 skipped，不拿缺表当缺钩子', () => {
    const report = checkRhythm([makeEpisode(1, [[{ sec: 5, extra: { dialogue: '台词' } }]])])
    expect(report.findings.map(finding => finding.ruleId))
      .not.toContain('rhythm-hook-missing')
    expect(report.findings.map(finding => finding.ruleId))
      .not.toContain('rhythm-payoff-missing')
    expect(report.skipped.join('')).toContain('没有分集表卡片')
  })

  it('卡片里钩子 / 爽点为空各给一条提示（warn / hint）', () => {
    const report = checkRhythm([healthyEpisode(1, { logline: '梗概' })])
    const hook = report.findings.find(finding => finding.ruleId === 'rhythm-hook-missing')
    const payoff = report.findings.find(finding => finding.ruleId === 'rhythm-payoff-missing')
    expect(hook?.severity).toBe('warn')
    expect(payoff?.severity).toBe('hint')
  })

  it('空集不计入 checkedEpisodes，也不产出提示', () => {
    const report = checkRhythm([makeEpisode(1, [])])
    expect(report.checkedEpisodes).toBe(0)
    expect(report.findings).toEqual([])
  })
})

describe('checkRhythm 付费卡点', () => {
  const pair = (): EpisodeRecord[] => [healthyEpisode(1), healthyEpisode(2)]

  it('整项目检查：两集以上没有任何付费卡点集时提示一次', () => {
    const report = checkRhythm(pair())
    expect(report.findings.filter(finding => finding.ruleId === 'rhythm-paywall-missing')).toHaveLength(1)
  })

  it('已标记付费卡点 / 单集模式不提示', () => {
    expect(rules([healthyEpisode(1), healthyEpisode(2, { logline: '梗概', paywall: true })]))
      .not.toContain('rhythm-paywall-missing')
    expect(rules(pair(), { singleEpisode: true })).not.toContain('rhythm-paywall-missing')
  })

  it('报告透出阈值常量，界面不自己写死数字', () => {
    expect(checkRhythm([]).limits).toBe(RHYTHM_LIMITS)
    expect(checkRhythm([]).checkedEpisodes).toBe(0)
  })

  it('locale=en 输出全英文提示，默认仍为中文', () => {
    const episode = makeEpisode(0, [[{ sec: 5 }]])
    const zh = checkRhythm([episode], { singleEpisode: true })
    const en = checkRhythm([episode], { singleEpisode: true, locale: 'en' })
    expect(zh.findings.length).toBeGreaterThan(0)
    expect(en.findings.length).toBe(zh.findings.length)
    expect(en.findings.every(finding => /[\u4e00-\u9fff]/.test(finding.message) === false)).toBe(true)
    expect(en.findings.some(finding => finding.message.startsWith('Episode 1'))).toBe(true)
    expect(en.skipped.every(note => /[\u4e00-\u9fff]/.test(note) === false)).toBe(true)
    expect(checkRhythm([healthyEpisode(1), healthyEpisode(2)], { locale: 'en' }).findings)
      .toContainEqual(expect.objectContaining({ ruleId: 'rhythm-paywall-missing', message: 'No paywall episode marked for this series' }))
  })
})
