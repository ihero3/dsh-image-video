/**
 * 编剧协作包导出（体检报告 9.4 P2）：分集表 / 人物小传 / 场景表 / 连续性清单。
 * 纯函数覆盖：字段取自分集卡、角色卡、场次标头与镜头引用；缺数据只写占位。
 */
import { describe, expect, it } from 'vitest'
import {
  buildCharacterSheetMarkdown, buildContinuityChecklistMarkdown, buildEpisodeTableMarkdown,
  buildSceneTableMarkdown, buildScreenplayPackMarkdown,
} from '../src/workbench/screenplay-export.ts'
import type { EpisodeRecord, SegmentRecord, StoryboardRecord } from '../src/workbench/episodes.ts'
import type { ResourceRecord } from '../src/workbench/records.ts'

const STAMP = '2026-12-15T00:00:00.000Z'

function segment(overrides: Partial<SegmentRecord> = {}): SegmentRecord {
  return {
    id: 'seg-1', episodeId: 'ep-1', order: 1, durationSec: 32, promptText: '雨夜街头',
    sceneHeading: { intExt: 'ext', location: '街口', timeOfDay: 'night' },
    charactersPresent: ['林夏', '陆沉'],
    refs: [],
    ...overrides,
  }
}

function storyboard(overrides: Partial<StoryboardRecord> = {}): StoryboardRecord {
  return {
    id: 'sb-1', episodeId: 'ep-1', segmentId: 'seg-1',
    shots: [{
      id: 'shot-1', order: 1, durationSec: 4, imagePrompt: '雨夜', videoPrompt: '推近',
      refs: [{ kind: 'resource', id: 'res-prop', order: 1 }], frames: [], framesSource: 'rule',
    }],
    createdAt: STAMP, updatedAt: STAMP,
    ...overrides,
  }
}

function episode(overrides: Partial<EpisodeRecord> = {}): EpisodeRecord {
  return {
    schemaVersion: 1, id: 'ep-1', projectId: 'prj-1', no: 0, title: '雨夜的猫',
    card: {
      logline: '主角捡到一只会说话的猫', goal: '把猫带回家', conflict: '猫不肯走',
      payoff: '猫开口说人话', hook: '猫要主角替它报仇', paywall: true,
    },
    script: { text: '雨夜。', updatedAt: STAMP },
    segments: [segment()],
    storyboards: [storyboard()],
    resourceRefs: [], assetRefs: [],
    createdAt: STAMP, updatedAt: STAMP,
    ...overrides,
  }
}

function resource(overrides: Partial<ResourceRecord> = {}): ResourceRecord {
  return {
    schemaVersion: 1, id: 'res-role', projectId: 'prj-1', kind: 'role', name: '林夏',
    note: '湿发，米色风衣', roleCard: {
      identity: '便利店员', goal: '找回妹妹', secret: '她能听见猫说话',
      relation: '与陆沉是旧识', twistIdentity: '其实是失踪案的目击者',
    },
    scope: 'project', createdAt: STAMP, updatedAt: STAMP,
    ...overrides,
  }
}

describe('screenplay-export', () => {
  it('分集表把卡片六字段铺成一行，付费卡点写成是 / 否', () => {
    const markdown = buildEpisodeTableMarkdown([episode()])
    expect(markdown).toContain('| 第 1 集 | 雨夜的猫 | 主角捡到一只会说话的猫 | 把猫带回家 | 猫不肯走 | 猫开口说人话 | 猫要主角替它报仇 | 是 |')
    // 没有卡片时给占位，不编造
    expect(buildEpisodeTableMarkdown([episode({ card: undefined, title: '空集' })]))
      .toContain('| 第 1 集 | 空集 | — | — | — | — | — | 否 |')
  })

  it('人物小传写人设卡五项、外观与出场集', () => {
    const markdown = buildCharacterSheetMarkdown([resource()], [episode()])
    expect(markdown).toContain('### 林夏')
    expect(markdown).toContain('- 身份：便利店员')
    expect(markdown).toContain('- 秘密：她能听见猫说话')
    expect(markdown).toContain('- 外观（定妆口径）：湿发，米色风衣')
    expect(markdown).toContain('- 出场集：第 1 集')
    // 只有定妆、没填人设卡时也不崩，字段给占位
    expect(buildCharacterSheetMarkdown([resource({ roleCard: undefined, note: undefined })], []))
      .toContain('- 身份：—')
  })

  it('场景表按场次铺行，场次标头与镜数都来自已有数据', () => {
    const markdown = buildSceneTableMarkdown([episode()])
    expect(markdown).toContain('| 第 1 集 | 1 | 外景 · 街口 · night | 林夏、陆沉 | 1 | 32 |')
    // 未标场次的旧数据写「未标」，不猜
    expect(buildSceneTableMarkdown([episode({ segments: [segment({ sceneHeading: undefined, charactersPresent: undefined })], storyboards: [] })]))
      .toContain('| 第 1 集 | 1 | 未标 | — | 0 | 32 |')
  })

  it('连续性清单按场次生成四类核对项与已有线索', () => {
    const props = [resource({ id: 'res-prop', kind: 'prop', name: '玉佩', roleCard: undefined, note: undefined })]
    const markdown = buildContinuityChecklistMarkdown([episode()], props)
    expect(markdown).toContain('**谁知道什么**')
    expect(markdown).toContain('第 1 场（外景 · 街口 · night（林夏、陆沉））')
    expect(markdown).toContain('**道具在谁手**')
    expect(markdown).toContain('出现 玉佩')
    expect(markdown).toContain('**服装 / 伤痕**')
    expect(markdown).toContain('本集出场：林夏、陆沉')
    expect(markdown).toContain('**时间线**')
    expect(markdown).toContain('场次顺序：night')
    // 没有分段时只留一条可执行提示
    expect(buildContinuityChecklistMarkdown([episode({ segments: [], storyboards: [] })], []))
      .toContain('本集还没有分段')
  })

  it('整包按分集表 → 人物小传 → 场景表 → 连续性清单排序，并带估算口径说明', () => {
    const markdown = buildScreenplayPackMarkdown({
      projectName: '雨夜短剧', episodes: [episode()], resources: [resource()],
    })
    expect(markdown.startsWith('# 雨夜短剧 · 编剧协作包')).toBe(true)
    const order = ['## 一、分集表', '## 二、人物小传', '## 三、场景表', '## 四、连续性清单']
      .map(heading => markdown.indexOf(heading))
    expect(order.every(index => index >= 0)).toBe(true)
    expect([...order].sort((left, right) => left - right)).toEqual(order)
    expect(markdown).toContain('未拍摄 / 未实测')
  })
})
