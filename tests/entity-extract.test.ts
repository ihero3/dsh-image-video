/**
 * 剧本实体提取（`B-23`）：提示词与解析的边界。
 *
 * 提示词的分区差异、围栏/废话容错、去重、上限与"没有可用条目"都在这层收口，
 * 宿主只负责调模型。
 */
import { describe, expect, it } from 'vitest'
import { buildExtractPrompt, MAX_EXTRACT_ITEMS, parseExtractItems } from '../src/workbench/entity-extract.ts'

describe('buildExtractPrompt', () => {
  it('按分区给出不同的提取要求，并带上剧本原文', () => {
    const role = buildExtractPrompt('林夏撑伞走来', 'role')
    expect(role).toContain('角色（人物）')
    expect(role).toContain('严禁把道具')
    expect(role).toContain('林夏撑伞走来')
    expect(role).toContain('JSON')
    expect(buildExtractPrompt('x', 'scene')).toContain('场景与地点')
    expect(buildExtractPrompt('x', 'prop')).toContain('道具与器物')
    // 服装从道具里独立出来，音色/轨迹走各自的剧本提取口径
    expect(buildExtractPrompt('x', 'costume')).toContain('服装与服饰')
    expect(buildExtractPrompt('x', 'voice')).toContain('配音音色')
    expect(buildExtractPrompt('x', 'motion')).toContain('镜头运动')
  })

  it('服装是推断类目：允许按剧情给穿着建议，其余类目仍不许编造', () => {
    const costume = buildExtractPrompt('展昭封为御前带刀护卫', 'costume')
    expect(costume).toContain('推断')
    expect(costume).toContain('身份')
    expect(costume).toContain('朝代')
    expect(costume).toContain('允许按剧情推断穿着')
    // 穿着者必须标进备注，auto-link 才能按角色把服装自动挂进镜头引用
    expect(costume).toContain('穿着者=')
    // 角色/场景/道具仍保持「剧本里没有的不要编」
    expect(buildExtractPrompt('x', 'role')).toContain('剧本里没有的不要编')
    expect(buildExtractPrompt('x', 'scene')).toContain('剧本里没有的不要编')
    expect(buildExtractPrompt('x', 'prop')).toContain('剧本里没有的不要编')
  })

  it('带上用户补充的角色提取提示词；空提示词不改变默认口径', () => {
    const base = buildExtractPrompt('剧本', 'role')
    expect(buildExtractPrompt('剧本', 'role', '   ')).toBe(base)
    const custom = buildExtractPrompt('剧本', 'role', '只提取有台词的人物')
    expect(custom).toContain('只提取有台词的人物')
    expect(custom).toContain('用户补充的提取要求')
    expect(custom).toContain('JSON')
  })
})

describe('parseExtractItems', () => {
  it('场景靠原文证据判定，不靠名字字表：任意命名风格都能收，人物/道具/方位词仍排除', () => {
    // 剧本里出现的地点名故意用各种风格：有关卡字、没有关卡字、现代风、科幻风
    const script = '众猴登上山巅。悟空被招安，在御马监任职。五根肉柱立在天边云上。悟空来到东海龙宫。师徒走在荒野小径。星际飞船驾驶舱里警报响起。公司会议室的门关上了。'
    const raw = JSON.stringify([
      { name: '山巅', note: '原文「众猴登上山巅。」——山顶' },
      { name: '御马监', note: '原文「悟空被招安，在御马监任职。」——官署' },
      { name: '天边云上', note: '原文「五根肉柱立在天边云上。」——云海' },
      { name: '东海龙宫', note: '原文「悟空来到东海龙宫。」——水下宫殿' },
      { name: '荒野小径', note: '原文「师徒走在荒野小径。」——小路' },
      { name: '星际飞船驾驶舱', note: '原文「星际飞船驾驶舱里警报响起。」——太空舱' },
      { name: '公司会议室', note: '原文「公司会议室的门关上了。」——室内' },
      // 证据不在剧本里 / 人物动作 / 空说明：必须排除
      { name: '凭空编造的城堡', note: '原文「这里从未出现过城堡。」——瞎编' },
      { name: '悟空', note: '说道：俺老孙来也' },
      { name: '左上', note: '' },
    ])
    const scenes = parseExtractItems(raw, 'scene', script).map(item => item.name)
    expect(scenes).toEqual([
      '山巅', '御马监', '天边云上', '东海龙宫', '荒野小径', '星际飞船驾驶舱', '公司会议室',
    ])
  })

  it('场景按归一名去重，但保留嵌套地点（五行山 与 五行山下 是两处）', () => {
    const raw = JSON.stringify([
      { name: '花果山·山巅', note: '原文：登上山巅' },
      { name: '花果山山巅', note: '同一地点的另一种写法' },
      { name: '五行山', note: '原文：压在五行山下' },
      { name: '五行山下', note: '原文：石缝在五行山下' },
    ])
    expect(parseExtractItems(raw, 'scene').map(item => item.name)).toEqual([
      '花果山·山巅', '五行山', '五行山下',
    ])
  })

  it('按分区过滤明显串类的条目（道具/场景混进角色、服饰混进道具）', () => {
    const raw = JSON.stringify([
      { name: '展昭', note: '御前护卫' },
      { name: '巨阙剑鞘', note: '御赐之物' },
      { name: '陷空岛石屋', note: '关人的地方' },
      { name: '白玉堂', note: '锦毛鼠' },
      { name: '左上', note: '' },
    ])
    // 角色类只留人物
    expect(parseExtractItems(raw, 'role').map(item => item.name)).toEqual(['展昭', '白玉堂'])
    // 场景类只留地点
    expect(parseExtractItems(raw, 'scene').map(item => item.name)).toEqual(['陷空岛石屋'])
    // 不传分区时不过滤（兼容旧调用）
    expect(parseExtractItems(raw).map(item => item.name)).toHaveLength(5)

    const props = JSON.stringify([
      { name: '锦毛金鞭', note: '兵器' },
      { name: '展昭·御前带刀护卫官袍', note: '官服' },
      { name: '开封府厅', note: '议事场所' },
    ])
    expect(parseExtractItems(props, 'prop').map(item => item.name)).toEqual(['锦毛金鞭'])
  })

  it('容忍代码块围栏与前后废话，按名称去重', () => {
    const raw = '说明\n```json\n[{"name":"林夏","note":"撑红伞"},{"name":"林夏","note":"二"},{"name":"老周","description":"卖伞"}]\n```\n完'
    expect(parseExtractItems(raw)).toEqual([
      { name: '林夏', note: '撑红伞' },
      { name: '老周', note: '卖伞' },
    ])
  })

  it('丢掉空名与非对象条目，截断到上限', () => {
    const items = Array.from({ length: MAX_EXTRACT_ITEMS + 5 }, (_, index) => ({ name: `角色${index}`, note: '' }))
    const raw = JSON.stringify([null, {}, { name: '  ' }, ...items])
    const parsed = parseExtractItems(raw)
    expect(parsed).toHaveLength(MAX_EXTRACT_ITEMS)
    expect(parsed[0]).toEqual({ name: '角色0', note: '' })
  })

  it('没有数组或没有可用条目时报错，且带上模型返回片段便于诊断', () => {
    expect(() => parseExtractItems('没有 JSON')).toThrow('没有条目')
    // 限流空返回：明确标注「返回为空」
    expect(() => parseExtractItems('')).toThrow('返回为空')
    // 纯拒绝文本：错误里带上原文片段，一眼看出不是空返回而是格式跑偏
    expect(() => parseExtractItems('抱歉，我无法完成这个请求')).toThrow('抱歉，我无法完成这个请求')
    expect(() => parseExtractItems('[]')).toThrow('模型没有返回可用的条目')
    expect(() => parseExtractItems('[{"note":"只有说明"}]')).toThrow('模型没有返回可用的条目')
  })
})
