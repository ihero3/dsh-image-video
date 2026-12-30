/**
 * 内容无关的生成底线回归夹具。
 *
 * 这里所有剧本、角色、句子都是合成的，刻意与任何真实测试样本无关，
 * 用来守住「任意剧本进来都不该踩的确定性底线」（A 类）：
 * 集数忠实、制作注记剔除、剧情覆盖自检、外貌基线宁缺毋滥、去重不误删。
 * 模型生成质量（剧情逐句忠实、台词完整、道具时间线）属 B 类，不在这里断言。
 */
import { describe, expect, it } from 'vitest'
import {
  dedupeSegmentsByCoverage, freshPatchSegments, inspectEpisodeMarkers, isTerseScript,
  missingStoryCoverage, sliceScriptByEpisodes, stripProductionNotes,
} from '../src/workbench/episode-slice.ts'
import {
  enforceRoleAppearance, inferRoleAppearanceFromPlan, sanitizeRoleAppearances,
} from '../src/workbench/role-appearance.ts'
import {
  buildSceneAnchors, enforceSceneAnchors, extractSceneAnchor, injectSceneAnchor,
  matchSceneAnchor, sceneAnchorRule,
} from '../src/workbench/scene-anchor.ts'
import { fallbackFramePrompts } from '../src/workbench/frame-prompt.ts'

/** 合成剧本 A：现代都市，带列表编号与加粗的集标记。 */
const numberedScript = [
  '1. **第 1 集：夜班急诊**',
  '林夏值夜班，接诊一名摔伤的外卖员，连夜做完缝合。',
  '2. **第 2 集：一封感谢信**',
  '伤者康复后送来感谢信，林夏把它贴在护士站。',
  '3. **第 3 集：旧病人**',
  '一名老病号复查时认出林夏，说起三年前的抢救。',
].join('\n')

/** 合成剧本 B：极简短句体，大量留白动作句。 */
const terseScript = [
  '第一集：清晨',
  '他醒了。',
  '穿上外套。',
  '推开门。',
  '雪很大。',
  '第二集：车站',
  '车晚点了。',
  '他站着等。',
  '天黑下来。',
].join('\n')

describe('A 类底线：集数忠实于标记', () => {
  it('带列表编号与加粗的集标记精确切出对应集数、标题干净', () => {
    expect(inspectEpisodeMarkers(numberedScript).valid).toBe(true)
    const slices = sliceScriptByEpisodes(numberedScript)
    expect(slices?.map(s => s.no)).toEqual([1, 2, 3])
    expect(slices?.map(s => s.title)).toEqual(['夜班急诊', '一封感谢信', '旧病人'])
    expect(slices?.[0]!.script).toContain('林夏值夜班')
  })

  it('正文里提到别的集号不会被误当成集标记', () => {
    const body = '他想起第 2 集说过的话。\n这与第 3 集完全不同。'
    expect(inspectEpisodeMarkers(body).valid).toBe(false)
    expect(inspectEpisodeMarkers(body).count).toBe(0)
  })

  it('识别不到分集标记时如实报无效，不静默当作有标记', () => {
    const inspection = inspectEpisodeMarkers('一整段没有分集标题的连续剧本。')
    expect(inspection.valid).toBe(false)
    expect(inspection.count).toBe(0)
  })
})

describe('A 类底线：制作注记不掺进剧情', () => {
  it('剔除独立成行的拍摄提要，正文里的「附」字不误伤', () => {
    const text = '林夏走进病房。\n附：拍摄与表演提要\n1. 情绪克制\n2. 冷色调'
    expect(stripProductionNotes(text)).toBe('林夏走进病房。')
    expect(stripProductionNotes('林夏附上诊断说明后离开。')).toContain('附上诊断说明')
  })
})

describe('A 类底线：剧情覆盖自检不误报也不漏抓', () => {
  const episode = (shots: readonly string[]) => ({
    segments: [{ promptText: '', shots: shots.map(imagePrompt => ({ imagePrompt, videoPrompt: '', dialogue: '' })) }],
  })

  it('极简短句体被识别，逐句复述不误报成漏镜', () => {
    expect(isTerseScript(terseScript)).toBe(true)
    const covered = episode(['他清晨醒来穿上外套推开门，雪下得很大，他前往车站，车晚点，他站着等，天色渐黑'])
    expect(missingStoryCoverage(terseScript, covered)).toEqual([])
  })

  it('常规叙事整段没镜头时能抓出缺失', () => {
    const script = '林夏值夜班接诊一名摔伤的外卖员，连夜为他做完清创缝合。次日伤者康复送来感谢信，院长在晨会上当众表扬了林夏。后来医院给她升了职，还发了奖金。'
    // 只覆盖了第一句，后两句（感谢信 + 表扬 + 升职 + 奖金）连着无镜头
    const onlyStart = episode(['急诊室里林夏值夜班，接诊外卖员并做清创缝合'])
    const miss = missingStoryCoverage(script, onlyStart)
    expect(miss.length).toBeGreaterThan(0)
    expect(miss.join('')).toContain('感谢信')
  })

  it('去重只删完全冗余段，含独有剧情的段保住', () => {
    const script = '林夏值夜班接诊摔伤的外卖员，连夜做完缝合。伤者康复送来感谢信，院长在晨会上表扬了她。'
    const segA = { promptText: '林夏值夜班接诊摔伤的外卖员，连夜做完缝合', shots: [{ imagePrompt: '林夏值夜班接诊外卖员做缝合', videoPrompt: '', dialogue: '' }] }
    const segB = { promptText: '林夏值夜班接诊摔伤的外卖员，连夜做完缝合', shots: [{ imagePrompt: '林夏值夜班接诊外卖员做缝合', videoPrompt: '', dialogue: '' }] }
    const segC = { promptText: '伤者康复送来感谢信，院长在晨会上表扬了她', shots: [{ imagePrompt: '伤者送感谢信，院长晨会表扬林夏', videoPrompt: '', dialogue: '' }] }
    expect(dedupeSegmentsByCoverage([segA, segB, segC], script, 0.8)).toHaveLength(2)
  })

  it('补镜过滤只丢几乎完全重复的段，带新剧情的补镜段保留', () => {
    const script = '林夏值夜班接诊摔伤的外卖员，连夜做完缝合。伤者康复送来感谢信，院长在晨会上表扬了她。'
    const existing = [{ promptText: '林夏值夜班接诊摔伤的外卖员，连夜做完缝合', shots: [{ imagePrompt: '林夏值夜班接诊外卖员做缝合', videoPrompt: '', dialogue: '' }] }]
    const repeat = { ...existing[0]!, shots: [{ ...existing[0]!.shots[0]! }] }
    const fresh = [{ promptText: '伤者康复送来感谢信，院长在晨会上表扬了她', shots: [{ imagePrompt: '伤者送感谢信，院长晨会表扬林夏', videoPrompt: '', dialogue: '' }] }]
    const result = freshPatchSegments(existing, [repeat, ...fresh], script, 0.85)
    expect(result).toEqual(fresh)
  })
})

describe('A 类底线：外貌基线宁缺毋滥', () => {
  it('遮挡 / 视线 / 构图 / 光线 / 神态短语一律不进基线', () => {
    const first = {
      segments: [{
        charactersPresent: ['蒙面人', '值班医生', '访客'],
        shots: [
          { imagePrompt: '外景，夜，蒙面人只露出双眼，穿黑色斗篷，站在墙角' },
          { imagePrompt: '值班医生抬眼看向镜头方向，神情冷淡疏离，身穿白大褂' },
          { imagePrompt: '访客的身影在画面下方仰望，只占画面极小部分，手里拿着信' },
        ],
      }],
    }
    expect(inferRoleAppearanceFromPlan(first)).toEqual([])
  })

  it('含神态 / 动作 / 光线尾巴的混杂短语整条不采信，不截半词充数', () => {
    const dirty = [
      { name: '访客', appearance: '眼睛弯成两条弧线，面部轮廓瘦削清奇，眼神发亮，黑发在暖光里抖动' },
    ]
    const clean = sanitizeRoleAppearances(dirty)
    // 宁缺毋滥：这一句本质是神态光线描写，不该抽成角色锁定词
    expect(clean).toEqual([])
  })

  it('夹带构图 / 伤痕 / 道具的短语，即便混了五官词也整条不采信', () => {
    // 正向词表外的写法无穷，靠「外貌成分占比」兜住开放集，不靠追着加黑名单词
    const dirty = [
      { name: '伤者', appearance: '勾勒出面部的轮廓，下颌线条清晰，额头鲜血淋漓，面部特写' },
      { name: '官员', appearance: '的龙椅威严' },
    ]
    expect(sanitizeRoleAppearances(dirty)).toEqual([])
  })

  it('只有干净的三项锚点才进基线，服饰 / 体态 / 神态不锁', () => {
    const first = {
      segments: [{
        charactersPresent: ['林夏'],
        shots: [{
          imagePrompt: '林夏，三十岁上下，瘦削脸，眉骨突出，黑发束起，穿白大褂，神情疲惫，身形清瘦',
        }],
      }],
    }
    const roles = inferRoleAppearanceFromPlan(first)
    expect(roles).toHaveLength(1)
    expect(roles[0]!.appearance).toContain('三十岁上下')
    expect(roles[0]!.appearance).toContain('瘦削脸')
    expect(roles[0]!.appearance).not.toContain('白大褂')
    expect(roles[0]!.appearance).not.toContain('疲惫')
    expect(roles[0]!.appearance).not.toContain('清瘦')
  })

  it('脏基线读到后清洗自愈，注入也不破坏句法或串到别的角色', () => {
    const dirty = [{ name: '蒙面人', appearance: '只露出双眼' }]
    expect(sanitizeRoleAppearances(dirty)).toEqual([])
    const plan = [{ segments: [{ shots: [
      { imagePrompt: '林夏把信放到蒙面人脚边，蒙面人低头不语' },
      { imagePrompt: '蒙面人，瘦削脸，黑发，三十岁上下，穿黑色斗篷' },
    ] }] }]
    const out = enforceRoleAppearance(plan, dirty)
    expect(out[0]!.segments[0]!.shots[0]!.imagePrompt).toBe(plan[0]!.segments[0]!.shots[0]!.imagePrompt)
    expect(out[0]!.segments[0]!.shots[1]!.imagePrompt).toBe(plan[0]!.segments[0]!.shots[1]!.imagePrompt)
  })

  it('剥离句尾「角色名锁定：…」元标签串，保留首次出场校准的基线词', () => {
    const roles = [{ name: '林夏', appearance: '三十岁上下，瘦削脸，黑发' }]
    const plan = [{ segments: [{ shots: [{
      imagePrompt: '内景，日，急诊室内，林夏三十岁上下，瘦削脸，黑发，俯身查房；林夏锁定：国字脸，浓眉凤目，鼻梁挺直；三十岁上下；黑发。',
    }] }] }]
    const out = enforceRoleAppearance(plan, roles)[0]!.segments[0]!.shots[0]!.imagePrompt
    expect(out).not.toContain('锁定：')
    expect(out).not.toContain('国字脸')
    expect(out).toContain('内景，日，急诊室内')
    expect(out).toContain('俯身查房')
    // 首次出场那一份基线词仍在，外貌锁定照常生效
    expect(out).toContain('三十岁上下')
    expect(out.match(/三十岁上下/g)).toHaveLength(1)
  })
})

describe('A 类底线：逐秒关键帧规则拆帧不造碎片、不凑数', () => {
  const baseInput = {
    durationSec: 6,
    shotSize: '中景', lighting: '冷光', camera: '缓慢推近',
    assets: { roles: ['林夏'], scenes: [], props: [], trajectories: [] },
  }

  it('剔除「锁定：」「角色名：外貌」元标签与纯外貌 / 年龄碎片，只出真实画面帧', () => {
    const result = fallbackFramePrompts({
      ...baseInput,
      imagePrompt: '内景，日，急诊室，林夏俯身查房。林夏锁定：国字脸，浓眉凤目，鼻梁挺直；三十岁上下；黑发。',
      videoPrompt: '',
    }, '规则拆分')
    expect(result.frames).toHaveLength(1)
    expect(result.frames[0]!.framePrompt).toContain('林夏俯身查房')
    const joined = result.frames.map(f => f.framePrompt).join(' ')
    expect(joined).not.toContain('锁定：')
    expect(joined).not.toContain('三十岁上下')
    expect(joined).not.toContain('黑发')
    expect(result.frames.every(f => f.framePrompt !== '延续上一秒画面')).toBe(true)
  })

  it('画面不足秒数时只出真实画面帧、不填占位、不贴标签前缀，如实告警引导 AI 补齐', () => {
    const result = fallbackFramePrompts({
      ...baseInput,
      imagePrompt: '林夏推开急诊室门，脚步顿住。',
      videoPrompt: '',
    }, '规则拆分')
    expect(result.frames).toHaveLength(1)
    expect(result.frames[0]!.framePrompt).not.toContain('景别：')
    expect(result.frames[0]!.framePrompt).not.toContain('起始｜')
    expect(result.frames.every(f => f.framePrompt !== '延续上一秒画面')).toBe(true)
    expect(result.warnings.some(w => w.includes('不填占位'))).toBe(true)
    expect(result.warnings.some(w => w.includes('生成逐秒提示词'))).toBe(true)
  })

  it('画面片段多于秒数时等距合并，不丢内容', () => {
    const result = fallbackFramePrompts({
      ...baseInput, durationSec: 2,
      imagePrompt: '晨光落在走廊。林夏快步走过。护士推车经过。门缓缓合上。',
      videoPrompt: '',
    }, '规则拆分')
    expect(result.frames).toHaveLength(2)
    const joined = result.frames.map(f => f.framePrompt).join(' ')
    for (const part of ['晨光落在走廊', '林夏快步走过', '护士推车经过', '门缓缓合上']) {
      expect(joined).toContain(part)
    }
  })
})

/** 场景外观锚点：合成的现代医院 / 街区题材，与任何真实剧本无关。 */
describe('场景外观锚点一致性（内容无关）', () => {
  const resources = [
    { kind: 'scene', name: '急诊大楼', note: '原文"他奔向急诊大楼"提到；玻璃幕墙、白色急诊灯箱，可拍大楼外景与入口台阶。' },
    { kind: 'scene', name: '抢救室（红区/复苏室）', note: '原文"推进抢救室"提到；无影灯、监护仪与白色帘幕，冷光，可拍俯拍与器械特写。' },
    { kind: 'scene', name: '天台', note: '无影灯的走廊尽头，可拍逆光剪影。' }, // 含元信息残留「可拍」，截断后仍可提炼
    { kind: 'role', name: '林夏', note: '医生' },
  ]

  it('只认结构标记剥离元信息，不留「原文 / 提到 / 可拍」', () => {
    const anchor = extractSceneAnchor('原文"他奔向急诊大楼"提到；玻璃幕墙、白色急诊灯箱，可拍大楼外景与入口台阶。')
    expect(anchor).toBe('玻璃幕墙、白色急诊灯箱')
    expect(anchor).not.toContain('原文')
    expect(anchor).not.toContain('提到')
    expect(anchor).not.toContain('可拍')
  })

  it('纯拍摄建议或无锚点的 note 宁可放弃，不把机位词带进画面', () => {
    expect(extractSceneAnchor('可拍大楼外景与入口台阶')).toBe('')
    expect(extractSceneAnchor(undefined)).toBe('')
    expect(extractSceneAnchor('原文"某处"提到；可拍俯拍')).toBe('')
  })

  it('只收 scene 资源，带括号别名的地点按精确相等归属', () => {
    const anchors = buildSceneAnchors(resources)
    expect(anchors.map(a => a.name)).toEqual(['急诊大楼', '抢救室（红区/复苏室）', '天台'])
    expect(matchSceneAnchor('急诊大楼', anchors)?.name).toBe('急诊大楼')
    expect(matchSceneAnchor('复苏室', anchors)?.name).toBe('抢救室（红区/复苏室）')
    expect(matchSceneAnchor('红区', anchors)?.name).toBe('抢救室（红区/复苏室）')
  })

  it('归属不到或命中多个场景时一律不注入，宁缺毋滥', () => {
    const anchors = [
      { name: 'A', anchor: '白色墙面', aliases: ['大厅'] },
      { name: 'B', anchor: '木质墙面', aliases: ['大厅', '前厅'] },
    ]
    // 无命中
    expect(matchSceneAnchor('地下室', anchors)).toBeUndefined()
    // 多命中（「大厅」同时属于 A、B）
    expect(matchSceneAnchor('大厅', anchors)).toBeUndefined()
  })

  it('同一地点跨集跨镜注入后外观描述逐字一致，且不重复叠句', () => {
    const anchors = buildSceneAnchors(resources)
    const plan = [
      { segments: [{ sceneHeading: { location: '急诊大楼' }, shots: [{ imagePrompt: '林夏推门走进医院' }] }] },
      { segments: [{ sceneHeading: { location: '急诊大楼' }, shots: [{ imagePrompt: '玻璃幕墙、白色急诊灯箱，救护车驶入' }] }] },
    ]
    const { plan: out, unmatched } = enforceSceneAnchors(plan, anchors)
    expect(unmatched).toEqual([])
    // 第一镜补上锚点，第二镜已含锚点短语不重复补，两镜开头都是同一串锚点
    expect(out[0]!.segments[0]!.shots[0]!.imagePrompt).toBe('玻璃幕墙、白色急诊灯箱，林夏推门走进医院')
    expect(out[1]!.segments[0]!.shots[0]!.imagePrompt).toBe('玻璃幕墙、白色急诊灯箱，救护车驶入')
    // 幂等：再注入一次不变
    expect(injectSceneAnchor(out[0]!.segments[0]!.shots[0]!.imagePrompt, '玻璃幕墙、白色急诊灯箱'))
      .toBe(out[0]!.segments[0]!.shots[0]!.imagePrompt)
  })

  it('归属不到的地点如实返回未匹配列表，不改动镜头', () => {
    const anchors = buildSceneAnchors(resources)
    const plan = [{ segments: [{ sceneHeading: { location: '城郊废弃仓库' }, shots: [{ imagePrompt: '林夏举灯进入' }] }] }]
    const { plan: out, unmatched } = enforceSceneAnchors(plan, anchors)
    expect(unmatched).toEqual(['城郊废弃仓库'])
    expect(out[0]!.segments[0]!.shots[0]!.imagePrompt).toBe('林夏举灯进入')
  })

  it('生成提示词里的场景外观表只含锚点，不含元指令', () => {
    const rule = sceneAnchorRule(buildSceneAnchors(resources))
    expect(rule).toContain('玻璃幕墙、白色急诊灯箱')
    expect(rule).not.toContain('原文')
    expect(rule).not.toContain('可拍')
  })

  it('场景 note 换动词（出现 / 提到）与拍摄建议引导词（可拍 / 可用）照样提炼', () => {
    const variants = [
      '原文"角色奔向旧楼"提到；玻璃幕墙、白色灯箱，可拍大楼外景与入口台阶。',
      '原文"角色奔向旧楼"出现；玻璃幕墙、白色灯箱，可用仰拍楼台与俯拍全景。',
      '原文"角色奔向旧楼"写道；玻璃幕墙、白色灯箱，可采用远景与特写。',
    ]
    for (const note of variants) {
      expect(extractSceneAnchor(note)).toBe('玻璃幕墙、白色灯箱')
    }
  })
})

/** 逐秒拆帧：引号紧贴句号结尾不产孤立标点秒（内容无关）。 */
describe('逐秒拆帧不产纯标点碎片', () => {
  it('诗句引号紧跟句号切开时，不生成只剩右引号的空白秒', () => {
    const result = fallbackFramePrompts({
      durationSec: 6,
      shotSize: '中景', lighting: '冷光', camera: '缓慢横移',
      assets: { roles: [], scenes: [], props: [], trajectories: [] },
      imagePrompt: '外景，夜，庭院粉墙，月光斜照；白衣青年提笔在墙上写着「秋风吹尽旧庭柯。他年若相逢，必定不相认。」；墙边老槐投下黑影。',
      videoPrompt: '镜头由笔尖横移扫过墨字，定格在末句。',
    }, '规则拆分')
    for (const frame of result.frames) {
      expect(frame.framePrompt.replace(/[^\p{L}\p{N}]/gu, '')).not.toBe('')
    }
    expect(result.frames.map(f => f.framePrompt).join(' ')).toContain('墙边老槐投下黑影')
  })
})

/** 外貌注入不吞句、不插进宾语位置（内容无关，合成现代题材）。 */
describe('外貌注入的句法边界', () => {
  const roles = [{ name: '林夏', appearance: '眉目清秀，二十七八岁' }]

  it('角色名后遇无动作词的画面描写时只替换外貌、不吞掉后半句', () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['外景，日，医院门口，红衣护卫林夏眉目清秀，眉头紧锁仰望门诊楼，同事在旁变色', '同事在旁变色'],
      ['特写，红衣护卫林夏眉目清秀，指尖触墙，墨迹沾在指腹，缓缓转头', '缓缓转头'],
    ]
    for (const [imagePrompt, tail] of cases) {
      const out = enforceRoleAppearance([{ segments: [{ shots: [{ imagePrompt }] }] }], roles)
        [0]!.segments[0]!.shots[0]!.imagePrompt
      expect(out).toContain('眉目清秀，二十七八岁')
      expect(out).not.toContain('，，')
      expect(out.endsWith('，')).toBe(false)
      expect(out).toContain(tail)
      expect(out.length).toBeGreaterThan(imagePrompt.length * 0.7)
    }
  })

  it('「…的＋角色名」作宾语时不插外貌词、不破坏句法', () => {
    const imagePrompt = '内景，夜，他解开绑在柱子上的林夏眉目清秀，一身囚衣，手腕勒痕清晰'
    const out = enforceRoleAppearance([{ segments: [{ shots: [{ imagePrompt }] }] }], roles)
      [0]!.segments[0]!.shots[0]!.imagePrompt
    expect(out).toBe(imagePrompt)
    expect(out).not.toContain('二十七八岁')
  })

  it('正常主体外貌替换仍生效，服饰保留', () => {
    const imagePrompt = '林夏三十岁青年女子，眉目清秀，穿白色大褂立于走廊'
    const out = enforceRoleAppearance([{ segments: [{ shots: [{ imagePrompt }] }] }], roles)
      [0]!.segments[0]!.shots[0]!.imagePrompt
    expect(out).toContain('眉目清秀，二十七八岁')
    expect(out).toContain('白色大褂')
  })

  it('兜底剥离句尾「角色名：外貌」元块，不误伤台词与正常画面', () => {
    const roles2 = [{ name: '林夏', appearance: '眉目清秀，二十七八岁' }]
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['外景，日，医院门口，林夏推门走出，旗幡飘动。林夏：方脸剑眉，丹凤眼；三十岁上下；黑发束髻。', '旗幡飘动。'],
      ['内景，夜，林夏提灯入内。周明：长方脸，浓眉大眼；三十多岁。', '林夏提灯入内。'],
      ['内景，日，林夏与周明对坐，日光明亮。林夏：瓜子脸，眉目清秀；二十七八岁；黑发束起。周明：长方脸，浓眉大眼；三十多岁；黑发短须。', '日光明亮。'],
    ]
    for (const [imagePrompt, tail] of cases) {
      const out = enforceRoleAppearance([{ segments: [{ shots: [{ imagePrompt }] }] }], roles2)
        [0]!.segments[0]!.shots[0]!.imagePrompt
      expect(out).toContain(tail)
      expect(out).not.toContain('方脸剑眉')
      expect(out).not.toContain('长方脸')
      expect(out).not.toContain('。。')
    }
    // 台词里的「角色名：」不含外貌，不动
    const dialogue = '案上一张字条，署名「林夏：你来了」，字迹清晰'
    expect(enforceRoleAppearance([{ segments: [{ shots: [{ imagePrompt: dialogue }] }] }], roles2)
      [0]!.segments[0]!.shots[0]!.imagePrompt).toBe(dialogue)
  })
})
