/**
 * 正文覆盖契约：原文逐段必须保留，漏段要能被检出。
 * 治"模型改写正文时把颜查散相助这类无引号段落整段丢掉"的老问题。
 */
import { describe, expect, it } from 'vitest'
import {
  dedupeSegmentsByCoverage, extractScriptHighlights, freshPatchSegments, isTerseScript,
  missingParagraphs, missingStoryCoverage, paragraphCoverageRule, splitParagraphs, stripProductionNotes,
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
    expect(rule).toContain('严禁只拆前半就收笔')
  })
})

describe('剧情级覆盖校验', () => {
  const script = '展昭封御猫。白玉堂夜入开封府，在墙上留诗一首：“五鼠飞腾久，御猫何太骄。”次日众人失色。'

  it('抽取引号金句并去重', () => {
    expect(extractScriptHighlights(script)).toEqual(['五鼠飞腾久，御猫何太骄。'])
  })

  it('镜头认领了金句与叙事时判为全覆盖', () => {
    const episode = {
      segments: [{
        promptText: '展昭受封；白玉堂夜入开封府在墙上题诗，次日众人失色',
        shots: [{ imagePrompt: '白玉堂在墙上题诗', videoPrompt: '提笔', dialogue: '五鼠飞腾久，御猫何太骄。' }],
      }],
    }
    expect(missingStoryCoverage(script, episode)).toEqual([])
  })

  it('只拆前半、结尾金句与叙事无镜头时精确检出', () => {
    const episode = {
      segments: [{ promptText: '展昭耀武楼献艺受封御猫', shots: [{ imagePrompt: '展昭受封', videoPrompt: '天子赐号', dialogue: '' }] }],
    }
    const miss = missingStoryCoverage(script, episode)
    expect(miss.some(text => text.includes('五鼠飞腾久'))).toBe(true)
    expect(miss.some(text => text.includes('次日众人失色'))).toBe(true)
  })

  it('无引号叙事整段被省略时也能检出（如杭州结义）', () => {
    const full = '展昭封御猫。一日行至杭州，见书生颜查散遭人讹诈，白玉堂暗中出手相助，三试其品行后结为异姓兄弟，安顿妥当。次日众人失色。'
    const episode = {
      segments: [{ promptText: '展昭耀武楼献艺受封御猫', shots: [{ imagePrompt: '展昭受封', videoPrompt: '天子赐号', dialogue: '' }] }],
    }
    const miss = missingStoryCoverage(full, episode)
    expect(miss.some(text => text.includes('颜查散'))).toBe(true)
  })

  it('没有引号金句且剧情全覆盖时不误报', () => {
    const script = '展昭入京。白玉堂出走。'
    const episode = {
      segments: [{ promptText: '展昭入京，白玉堂出走', shots: [{ imagePrompt: '展昭入京，白玉堂出走', videoPrompt: '', dialogue: '' }] }],
    }
    expect(missingStoryCoverage(script, episode)).toEqual([])
  })
})

describe('分段去重与补镜过滤', () => {
  const script = '展昭封御猫。白玉堂夜入开封府在墙上留诗。次日众人见诗失色。'
  const segA = { promptText: '展昭耀武楼献艺受封御猫', shots: [{ imagePrompt: '展昭受封', videoPrompt: '', dialogue: '' }] }
  const segB = { promptText: '展昭献艺被天子封为御猫', shots: [{ imagePrompt: '展昭跪地接旨', videoPrompt: '', dialogue: '' }] }
  const segC = { promptText: '白玉堂夜入开封府在墙上留诗', shots: [{ imagePrompt: '白玉堂题诗', videoPrompt: '', dialogue: '' }] }

  it('重复拆同一段剧情的分段被去掉', () => {
    expect(dedupeSegmentsByCoverage([segA, segB, segC], script)).toEqual([segA, segC])
  })

  it('补镜只保留已有分镜未覆盖的真新增段', () => {
    expect(freshPatchSegments([segA], [segB, segC], script)).toEqual([segC])
  })

  it('换任意题材剧本时去噪自适应，不依赖写死的角色 / 地名', () => {
    const modern = '林夏是一名急诊科医生。深夜，外卖员陈默骑车摔倒被送进抢救室，林夏立刻组织抢救。陈默的朋友周远赶到，掏出手机付了押金。次日，院长表扬了林夏，还给她升了职。'
    const partial = {
      segments: [{ promptText: '林夏穿白大褂站在急诊科', shots: [{ imagePrompt: '急诊科，林夏', videoPrompt: '', dialogue: '' }] }],
    }
    const miss = missingStoryCoverage(modern, partial)
    expect(miss.some(text => text.includes('陈默骑车摔倒'))).toBe(true)
    expect(miss.some(text => text.includes('周远赶到'))).toBe(true)
    const full = {
      segments: [{
        promptText: '深夜外卖员陈默骑车摔倒被送进抢救室，林夏组织抢救；朋友周远赶到掏手机付押金；次日院长表扬林夏并升职',
        shots: [{
          imagePrompt: '深夜，外卖员陈默骑车摔倒被送进抢救室，林夏立刻组织抢救，周远赶到掏出手机付押金，次日院长表扬林夏并给她升职',
          videoPrompt: '', dialogue: '',
        }],
      }],
    }
    expect(missingStoryCoverage(modern, full)).toEqual([])
  })
})

describe('极简短句体自适应', () => {
  const terse = '他试着站。第一次，摔了。第二次，站住了。他抬头。天。云在走。他没起来，就趴着，还在往上看。'
  const narrative = '展昭自耀武楼献艺之后，天子大悦，即封为御前四品带刀护卫，在开封府供职，赐号御猫，消息传至江南陷空岛。'

  it('识别极简短句体与常规叙事，不混淆', () => {
    expect(isTerseScript(terse)).toBe(true)
    expect(isTerseScript(narrative)).toBe(false)
  })

  it('极简短句体的换说法复述不误报成漏镜', () => {
    const episode = {
      segments: [{ promptText: '猴子试着站起，摔了一次又站住，抬头望天看流云，趴在石上仰望', shots: [{ imagePrompt: '猴子站起摔倒又站住，抬头看天看云，趴在石上', videoPrompt: '', dialogue: '' }] }],
    }
    expect(missingStoryCoverage(terse, episode)).toEqual([])
  })
})

describe('制作注记剔除与补镜保留', () => {
  it('剔除剧本末尾「附：拍摄与表演提要」等元说明，不误伤剧情', () => {
    const script = '悟空：走吧。\n他转身往西走。\n\n附：拍摄与表演提要\n1. 悟空不许有英雄感。\n2. 唐僧的手是第二主角。'
    expect(stripProductionNotes(script)).toBe('悟空：走吧。\n他转身往西走。')
    const pure = '悟空：走吧。\n他转身往西走。'
    expect(stripProductionNotes(pure)).toBe(pure)
  })

  it('补镜段含大量新剧情时不被 0.35 误杀，仍保留', () => {
    const script = '悟空醒来戴帽。帽子收紧变成箍。唐僧念咒。悟空滚地抓砖。悟空：这箍能取吗。唐僧：到西天自然就没了。悟空：那就走。'
    const existing = [{ promptText: '悟空醒来戴帽', shots: [{ imagePrompt: '悟空醒来拿起帽子', dialogue: '' }] }]
    const patch = [{ promptText: '帽子收紧变成箍，唐僧念咒，悟空滚地抓砖，问箍能否取，最后说那就走', shots: [
      { imagePrompt: '帽子收紧成箍，唐僧念咒，悟空滚地抓出五道沟', dialogue: '这箍能取吗' },
    ] }]
    expect(freshPatchSegments(existing, patch, script, 0.85)).toHaveLength(1)
  })
})
