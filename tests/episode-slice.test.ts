import { describe, expect, it } from 'vitest'
import { highlightsRule, isHighlightClaimed, sliceScriptByEpisodes, titleWithEpisodeNumber } from '../src/workbench/episode-slice.ts'

describe('episode slice', () => {
  it('识别「第 N 集」标题并逐集切片，原稿不改', () => {
    const script = [
      '第 1 集：猫鼠初见',
      '展昭封御猫，白玉堂在墙上留诗：“五鼠飞腾久，御猫何太骄。”',
      '',
      '第 2 集 三宝被盗',
      '展昭追白影，桌上留条：“锦毛鼠白玉堂”。',
      '',
      '第3集：通天窟',
      '展昭坠入石屋，白玉堂笑道：“且在此处安歇。”',
    ].join('\n')
    const slices = sliceScriptByEpisodes(script)
    expect(slices).toBeDefined()
    expect(slices!.map(slice => slice.no)).toEqual([1, 2, 3])
    expect(slices![0]!.script).toContain('御猫')
    expect(slices![0]!.script).not.toContain('三宝被盗')
    expect(slices![2]!.script).toContain('石屋')
    expect(slices![2]!.script).not.toContain('通天窟')
  })

  it('提取引号重点并生成认领提示', () => {
    const slices = sliceScriptByEpisodes([
      '第 1 集', '白玉堂留诗：“五鼠飞腾久，御猫何太骄。” 又道：“后会有期”。',
      '第 2 集', '展昭追去，不见踪影。',
    ].join('\n'))!
    expect(slices[0]!.highlights).toContain('五鼠飞腾久，御猫何太骄。')
    const rule = highlightsRule(slices[0]!.highlights)
    expect(rule).toContain('五鼠飞腾久')
    expect(rule).toContain('不许整条丢掉')
    expect(highlightsRule([])).toBe('')
  })

  it('标题加中文集号前缀，序号与实际集号一致且不重复叠加', () => {
    expect(titleWithEpisodeNumber('锦毛鼠怒下江南', 0)).toBe('第一集：锦毛鼠怒下江南')
    expect(titleWithEpisodeNumber('猫鼠初交手', 1)).toBe('第二集：猫鼠初交手')
    expect(titleWithEpisodeNumber('第11集 收官', 10)).toBe('第十一集：收官')
    // 已有前缀会被剥掉，避免「第二集：第1集」这种错位
    expect(titleWithEpisodeNumber('第1集', 1)).toBe('第二集')
    expect(titleWithEpisodeNumber('第二集：猫鼠初交手', 1)).toBe('第二集：猫鼠初交手')
  })

  it('重点认领允许改写措辞，但整条丢失会判为未认领', () => {
    expect(isHighlightClaimed('五鼠飞腾久，御猫何太骄', '五鼠飞腾久，御猫何太骄')).toBe(true)
    expect(isHighlightClaimed('五鼠飞腾久，御猫何太骄', '白玉堂在墙上写诗，嘲讽御猫。')).toBe(false)
    // 改写后保留一半以上关键词，仍算认领
    expect(isHighlightClaimed('五鼠飞腾久，御猫何太骄', '镜头里五鼠飞腾久的诗句浮现。')).toBe(true)
  })

  it('识别 Markdown 加粗的「**第 N 集对应：标题**」格式', () => {
    const script = [
      '**第 1 集对应：展昭赐号 “御猫”，白玉堂怒闯东京**',
      '白玉堂在墙上留诗：“五鼠飞腾久，御猫何太骄。”',
      '**第 2 集对应：猫鼠初交手，三宝被盗**',
      '展昭提气追去，不见踪影。',
    ].join('\n')
    const slices = sliceScriptByEpisodes(script)
    expect(slices).toBeDefined()
    expect(slices!.map(slice => slice.no)).toEqual([1, 2])
    expect(slices![0]!.highlights).toContain('五鼠飞腾久，御猫何太骄。')
  })

  it('首集漏写「第」字的真实格式也能切全', () => {
    const script = [
      '** 1 集对应：展昭赐号 “御猫”，白玉堂怒闯东京**',
      '且说展昭自耀武楼献艺之后，在墙上留诗：“五鼠飞腾久，御猫何太骄。”',
      '**第 2 集对应：猫鼠初交手，三宝被盗**',
      '展昭闻白玉堂入京，亲自巡查。',
      '**第 3 集对应：展昭独闯陷空岛，误困通天窟**',
      '展昭携同丁氏双侠同赴陷空岛。',
      '**第 4 集对应：群雄破机关，救出展昭**',
      '蒋平暗中联络丁氏双侠。',
      '**第 5 集对应：白玉堂归降，五鼠同保开封府**',
      '恰在此时，开封府招安圣旨送达。',
    ].join('\n')
    const slices = sliceScriptByEpisodes(script)
    expect(slices?.map(slice => slice.no)).toEqual([1, 2, 3, 4, 5])
    expect(slices?.[0]!.highlights).toContain('五鼠飞腾久，御猫何太骄。')
  })

  it('无标记或只有一集标记时返回 undefined，交模型划分', () => {
    expect(sliceScriptByEpisodes('一段没有分集标记的剧本文字。')).toBeUndefined()
    expect(sliceScriptByEpisodes('第 1 集\n只有一集的剧本。')).toBeUndefined()
  })

  it('集号重复或倒序时不切片，避免错切', () => {
    expect(sliceScriptByEpisodes([
      '第 2 集', '乙', '第 1 集', '甲',
    ].join('\n'))).toBeUndefined()
    expect(sliceScriptByEpisodes([
      '第 1 集', '甲', '第 1 集', '乙',
    ].join('\n'))).toBeUndefined()
  })
})
