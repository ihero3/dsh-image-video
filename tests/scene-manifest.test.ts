/**
 * 场景清单单一真源：地点归一、多场景锚点注入与引用挂载（内容无关夹具）。
 *
 * 验证的是「任意剧本」的结构性质，不认任何具体地名或题材：
 * - 一段列举多个场景时，清单里有的逐个单独识别，不臆断拆镜头、不硬造未登记场景；
 * - 带方位后缀的地点归一到清单标准名，引用挂接与锚点注入仍走精确相等、必然命中；
 * - 清单为空或地点未命中时如实留空，不静默套用粗粒度描述。
 */
import { describe, expect, it } from 'vitest'
import {
  buildSceneAnchors, canonicalizeLocation, enforceSceneAnchors, matchSceneAnchors, resolveSceneNames, sceneManifestRule,
} from '../src/workbench/scene-anchor.ts'
import { autoLinkResourceRefs } from '../src/workbench/auto-link.ts'
import type { ResourceRecord } from '../src/workbench/records.ts'

const names = ['甲厅', '乙阁', '丙巷', '丁台（高台）']

function resource(id: string, name: string, kind: ResourceRecord['kind'], note?: string): ResourceRecord {
  return {
    schemaVersion: 1, id, projectId: 'p', kind, name,
    ...note === undefined ? {} : { note },
    createdAt: '2026-12-30T00:00:00.000Z', updatedAt: '2026-12-30T00:00:00.000Z',
  }
}

describe('canonicalizeLocation：地点归一到清单标准名', () => {
  it('精确相等直接命中', () => {
    expect(canonicalizeLocation('甲厅', names)).toEqual(['甲厅'])
  })

  it('带方位后缀归一到标准名，不新增清单外的名字', () => {
    expect(canonicalizeLocation('甲厅外墙', names)).toEqual(['甲厅'])
    expect(canonicalizeLocation('丙巷尽头', names)).toEqual(['丙巷'])
    expect(canonicalizeLocation('无名荒野', names)).toEqual([])
  })

  it('一段列举多个场景时，清单里有的按出现顺序逐个识别', () => {
    expect(canonicalizeLocation('甲厅街、乙阁大门、未登记的朝堂', names)).toEqual(['甲厅', '乙阁'])
  })

  it('括号别名参与归一，命中别名返回标准名', () => {
    expect(canonicalizeLocation('高台之上', names)).toEqual(['丁台（高台）'])
  })

  it('单字地名不误命中，清单为空返回空', () => {
    expect(canonicalizeLocation('甲', names)).toEqual([])
    expect(canonicalizeLocation('甲厅', [])).toEqual([])
    expect(canonicalizeLocation(undefined, names)).toEqual([])
  })
})

describe('sceneManifestRule：场景清单进规划提示词', () => {
  it('列出标准名并要求在 scenesPresent 里封闭选择、location 按剧情自由写', () => {
    const rule = sceneManifestRule(names)
    expect(rule).toContain('甲厅')
    expect(rule).toContain('丁台（高台）')
    expect(rule).toContain('scenesPresent')
    expect(rule).toContain('一字不差')
    expect(rule).toContain('sceneHeading.location')
  })

  it('清单为空时不注入规则', () => {
    expect(sceneManifestRule([])).toBe('')
  })
})

describe('resolveSceneNames：scenesPresent 精确优先、缺失回落 location 归一', () => {
  it('scenesPresent 命中清单时直接取标准名，不受 location 方位后缀干扰', () => {
    expect(resolveSceneNames('陷空岛聚义厅', ['江南陷空岛'], ['江南陷空岛', '开封府'])).toEqual(['江南陷空岛'])
  })

  it('一段多个场景全取，保序去重，清单里没有的不硬造', () => {
    expect(resolveSceneNames('任意地点', ['开封府', '江南陷空岛', '开封府', '未登记'], ['江南陷空岛', '开封府']))
      .toEqual(['开封府', '江南陷空岛'])
  })

  it('scenesPresent 缺失或全不命中时回落 location 归一', () => {
    expect(resolveSceneNames('甲厅外墙', undefined, names)).toEqual(['甲厅'])
    expect(resolveSceneNames('甲厅外墙', ['未登记'], names)).toEqual(['甲厅'])
    expect(resolveSceneNames('无名荒野', undefined, names)).toEqual([])
  })
})

describe('scenesPresent 贯通场景锚点注入与引用挂接', () => {
  const resources = [
    resource('r1', '江南陷空岛', 'scene', '原文“陷空岛”出现；四面环水，路径曲折，可俯拍。'),
    resource('r2', '开封府', 'scene', '原文“开封府”出现；府衙高墙，青砖森严，可近拍。'),
    resource('r3', '白玉堂', 'role'),
  ]

  it('地点带房间后缀归不到，但 scenesPresent 精确命中照样注入锚点、挂上引用', () => {
    const anchors = buildSceneAnchors(resources)
    const plan = [{
      segments: [{
        sceneHeading: { location: '陷空岛聚义厅' },
        scenesPresent: ['江南陷空岛'],
        shots: [{ imagePrompt: '几名兄弟围坐桌旁' }],
      }],
    }]
    const result = enforceSceneAnchors(plan, anchors)
    expect(result.unmatched).toEqual([])
    expect(result.plan[0]!.segments[0]!.shots[0]!.imagePrompt).toContain('四面环水')
    const locations = resolveSceneNames('陷空岛聚义厅', ['江南陷空岛'], ['江南陷空岛', '开封府'])
    const refs = autoLinkResourceRefs('几名兄弟围坐桌旁', resources, [], { characters: ['白玉堂'], locations })
    expect(refs.map(ref => ref.id).sort()).toEqual(['r1', 'r3'])
  })

  it('scenesPresent 缺失时回落旧的 location 归一，老数据不回退', () => {
    const anchors = buildSceneAnchors(resources)
    const plan = [{
      segments: [{
        sceneHeading: { location: '开封府内室' },
        shots: [{ imagePrompt: '人物入内' }],
      }],
    }]
    const result = enforceSceneAnchors(plan, anchors)
    expect(result.unmatched).toEqual([])
    expect(result.plan[0]!.segments[0]!.shots[0]!.imagePrompt).toContain('府衙高墙')
  })
})

describe('多场景锚点注入与引用挂载', () => {
  const resources = [
    resource('r1', '甲厅', 'scene', '原文“入甲厅”出现；明亮高台，日光通透，可俯拍。'),
    resource('r2', '乙阁', 'scene', '原文“上乙阁”出现；夜色木阁，灯火微明，可近拍。'),
    resource('r3', '主角', 'role'),
  ]

  it('多场景段注入全部命中锚点，查重不叠句', () => {
    const anchors = buildSceneAnchors(resources)
    expect(matchSceneAnchors('甲厅、乙阁', anchors).map(anchor => anchor.name)).toEqual(['甲厅', '乙阁'])
    const plan = [{
      segments: [{
        sceneHeading: { location: '甲厅、乙阁' },
        shots: [{ imagePrompt: '人物走入' }],
      }],
    }]
    const result = enforceSceneAnchors(plan, anchors)
    expect(result.unmatched).toEqual([])
    const prompt = result.plan[0]!.segments[0]!.shots[0]!.imagePrompt
    expect(prompt).toContain('明亮高台')
    expect(prompt).toContain('夜色木阁')
    // 幂等：重复注入不叠句
    expect(prompt.match(/明亮高台/gu)?.length).toBe(1)
  })

  it('带方位后缀的多场景段，引用挂接也把两个场景都挂上（精确匹配）', () => {
    const locations = canonicalizeLocation('甲厅外墙、乙阁大门', ['甲厅', '乙阁'])
    const refs = autoLinkResourceRefs('人物走入', resources, [], { locations })
    expect(refs.map(ref => ref.id).sort()).toEqual(['r1', 'r2'])
  })

  it('未登记场景不硬造引用，已登记角色照常挂', () => {
    const locations = canonicalizeLocation('未登记的荒野', ['甲厅', '乙阁'])
    const refs = autoLinkResourceRefs('主角走入', resources, [], { characters: ['主角'], locations })
    expect(refs.map(ref => ref.id)).toEqual(['r3'])
  })

  it('未唯一归属的地点进 unmatched，如实上报', () => {
    const anchors = buildSceneAnchors(resources)
    const plan = [{
      segments: [{
        sceneHeading: { location: '未登记地点' },
        shots: [{ imagePrompt: '人物走入' }],
      }],
    }]
    const result = enforceSceneAnchors(plan, anchors)
    expect(result.unmatched).toEqual(['未登记地点'])
    expect(result.plan[0]!.segments[0]!.shots[0]!.imagePrompt).toBe('人物走入')
  })
})
