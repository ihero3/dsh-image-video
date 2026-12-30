import { describe, expect, it } from 'vitest'
import {
  hasValidEpisodeMarkers, highlightsRule, inspectEpisodeMarkers,
  isHighlightClaimed, sliceScriptByEpisodes, titleWithEpisodeNumber,
} from '../src/workbench/episode-slice.ts'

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

  it('空正文集被跳过时，回调能收集到被跳过的集', () => {
    const script = [
      '**第 1 集：起**', '第一段正文。',
      '**第 2 集：承**', '',
      '**第 3 集：转**', '第三段正文。',
    ].join('\n')
    const skipped: Array<{ no: number, title: string }> = []
    const slices = sliceScriptByEpisodes(script, rows => { skipped.push(...rows) })
    // 切片仍跳过空集
    expect(slices?.map(slice => slice.no)).toEqual([1, 3])
    // 但被跳过的集通过回调告知调用方，供界面提示
    expect(skipped).toEqual([{ no: 2, title: '承' }])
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

describe('标记强判定与说明块剔除（分流不报错）', () => {
  it('真分集标题 → 判定有效，可直接按标记切', () => {
    const script = ['第 1 集：开端', '内容一', '第 2 集：发展', '内容二', '第 3 集：结尾', '内容三'].join('\n')
    expect(hasValidEpisodeMarkers(script)).toBe(true)
    expect(sliceScriptByEpisodes(script)!.map(s => s.no)).toEqual([1, 2, 3])
  })

  it('只有零散的「5 集：说明」伪标记 → 判定无效，交 AI 分集而非报错', () => {
    // 用户真实剧本：色表说明里的「5 集：灰、绿。」被正则命中，但没有真分集标题
    const script = [
      '6. 颜色。',
      '1-4 集：金色、红、亮。',
      '5 集：灰、绿。',
      '9-10 集：纯白，白到失真。',
      '金箍棒只在第 3、4、8、9 集出现。',
    ].join('\n')
    expect(hasValidEpisodeMarkers(script)).toBe(false)
    expect(sliceScriptByEpisodes(script)).toBeUndefined()
    const inspection = inspectEpisodeMarkers(script)
    expect(inspection.valid).toBe(false)
    expect(inspection.count).toBeLessThan(2)
  })

  it('真分集标题混入说明性伪标记 → 保留真标题那段，剔除伪标记', () => {
    const script = [
      '第 1 集：开端', '内容一',
      '第 2 集：发展', '内容二',
      '第 3 集：结尾', '内容三',
      '6. 颜色。',
      '5 集：灰、绿。',
      '9-10 集：纯白。',
    ].join('\n')
    // 真标题 1,2,3 是最长递增段；末尾的「5 集」被当伪标记剔除
    expect(hasValidEpisodeMarkers(script)).toBe(true)
    expect(sliceScriptByEpisodes(script)!.map(s => s.no)).toEqual([1, 2, 3])
    const inspection = inspectEpisodeMarkers(script)
    expect(inspection.warning).toContain('忽略 1 处不规整标记')
  })

  it('前置说明块里的伪标记不干扰真标题判定', () => {
    const script = [
      '5 集：灰、绿。', // 说明块里的伪标记，在最前
      '第 1 集：开端', '内容一',
      '第 2 集：发展', '内容二',
    ].join('\n')
    expect(hasValidEpisodeMarkers(script)).toBe(true)
    expect(sliceScriptByEpisodes(script)!.map(s => s.no)).toEqual([1, 2])
  })

  it('无标记剧本判定无效，warning 不误报', () => {
    const script = '一段没有分集标记的剧本文字。'
    expect(hasValidEpisodeMarkers(script)).toBe(false)
    expect(inspectEpisodeMarkers(script).warning).toBeUndefined()
  })

  it('作者只写关键集（跳号 1/3/5）仍按标记切，不当伪标记丢', () => {
    const script = ['第 1 集：开端', '甲', '第 3 集：转折', '乙', '第 5 集：结尾', '丙'].join('\n')
    expect(hasValidEpisodeMarkers(script)).toBe(true)
    expect(sliceScriptByEpisodes(script)!.map(s => s.no)).toEqual([1, 3, 5])
    expect(inspectEpisodeMarkers(script).warning).toBeUndefined()
  })

  it('集号全部跳号但含重号时，只保留最长递增段', () => {
    const script = ['第 2 集', '甲', '第 4 集', '乙', '第 6 集', '丙', '第 5 集', '丁'].join('\n')
    expect(sliceScriptByEpisodes(script)!.map(s => s.no)).toEqual([2, 4, 6])
  })

  it('识别「1. **第 1 集：标题**」带列表编号与加粗的集标记，不误判为 AI 分集', () => {
    const script = [
      '1. **第 1 集：天崩开局**',
      '七皇子被贬辽东。',
      '2. **第 2 集：首战立威**',
      '山林设伏全歼匪众。',
      '3. **第 3 集：破城求生**',
      '抵达荒城开荒。',
    ].join('\n')
    expect(hasValidEpisodeMarkers(script)).toBe(true)
    const slices = sliceScriptByEpisodes(script)!
    expect(slices.map(s => s.no)).toEqual([1, 2, 3])
    expect(slices.map(s => s.title)).toEqual(['天崩开局', '首战立威', '破城求生'])
    expect(slices[0]!.script).toContain('七皇子被贬辽东')
  })

  it('正文行里的「这与第 1 集不同」不误当成集标记', () => {
    const script = '这与第 1 集不同。\n他想起第 3 集的事。'
    expect(hasValidEpisodeMarkers(script)).toBe(false)
  })
})
