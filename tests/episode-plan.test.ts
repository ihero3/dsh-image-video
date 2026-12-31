/**
 * 剧本层级生成（`B-22`）：提示词、模型输出解析与规则回落。
 *
 * 覆盖三个契约：
 * - 提示词把三级数量写明（模型少给时由解析层补齐上限）；
 * - 解析层容忍代码块围栏与非数组字段，逐级封顶，丢弃空项；
 * - 没有模型时按句子数均匀切集、切段，并沿用确定性分镜规则。
 */
import { describe, expect, it } from 'vitest'
import {
  MAX_PLAN_EPISODES, autoCountsForScript, buildEpisodeExpandPrompt, buildEpisodePlanPrompt, buildGapPatchPrompt,
  composeStageText, normalizeEpisodeTargetSec, parseEpisodePlan, planEpisodesByRules, shotsForEpisodeTarget,
  splitScriptForPlanning, splitScriptIntoSegments, type EpisodePlanRequest,
} from '../src/workbench/episode-plan.ts'
import { MAX_SCRIPT_LENGTH, normalizeScriptText } from '../src/workbench/episodes.ts'
import { highlightsRule } from '../src/workbench/episode-slice.ts'

const request: EpisodePlanRequest = {
  script: '第一场 雨夜街头。林夏撑伞走来。第二场 天台。她抬头看霓虹。第三场 地铁。车门关上。',
  brief: '',
  episodes: 1,
  segments: 2,
  shots: 2,
  shotDurationSec: 5,
  manualOverride: true,
}

describe('episode plan', () => {
  it('writes the requested scale into the prompt', () => {
    const prompt = buildEpisodePlanPrompt(request)
    expect(prompt).toContain('共 1 集')
    expect(prompt).toContain('每集 2 段')
    expect(prompt).toContain('每段 2 个分镜')
    expect(prompt).toContain('第一场 雨夜街头')
  })

  it('asks for the structured shot fields and carries them into generated shots', () => {
    const prompt = buildEpisodePlanPrompt(request)
    for (const field of ['shotSize', 'lighting', 'dialogue', 'sound', 'camera', 'stage', 'finalPrompt']) {
      expect(prompt).toContain(field)
    }
    // 事实链：分镜只分层、不改写剧情；正文由系统填原文，模型不再逐字复述 script
    expect(prompt).toContain('不改写、不压缩、不补写剧情')
    expect(prompt).toContain('不要输出 script 字段')
    const raw = JSON.stringify({
      episodes: [{
        title: '雨夜', script: '正文', segments: [{
          promptText: '雨夜街头',
          shots: [{
            shot: '撑伞', imagePrompt: '雨夜街口', videoPrompt: '撑伞走来',
            shotSize: '中景', lighting: '冷蓝月光', dialogue: '', sound: '雨声', camera: '缓慢推近',
            blocking: '小雨画面左侧前景，面向右',
          }],
        }],
      }],
    })
    const shot = parseEpisodePlan(raw, request)[0]!.segments[0]!.shots[0]!
    expect(shot.shotSize).toBe('中景')
    expect(shot.sound).toBe('雨声')
    expect(shot.blocking).toBe('小雨画面左侧前景，面向右')
    expect(shot.finalPrompt).toContain('光照氛围：冷蓝月光')
    expect(shot.finalPrompt).toContain('运镜：缓慢推近')
    expect(shot.finalPrompt).toContain('角色站位：小雨画面左侧前景，面向右')

    const byRules = planEpisodesByRules({ ...request, script: '雨夜街头。小雨撑伞走来。' })[0]!
      .segments[0]!.shots[0]!
    expect(byRules.shotSize).toBe('中景')
    expect(byRules.finalPrompt).toContain('分镜提示词：')
  })

  it('结构化站位由程序按固定模板拼句，场景相对方位不写画面左右', () => {
    expect(composeStageText({
      anchor: '长桌', side: '靠门一侧', posture: '站', facing: '面朝假女婿', move: '从门口走向长桌',
    })).toEqual({ blocking: '站在长桌的靠门一侧，面朝假女婿', trajectory: '从门口走向长桌' })
    // 缺姿态时退化为「位于」，缺朝向不留空档；只给 move 时只生成轨迹
    expect(composeStageText({ anchor: '门边', facing: '朝向门口', move: '转身' }))
      .toEqual({ blocking: '位于门边，朝向门口', trajectory: '转身' })
    expect(composeStageText({ move: '退到墙边' })).toEqual({ blocking: '', trajectory: '退到墙边' })
    // 老数据没有 stage：两段都空，逐字节不变
    expect(composeStageText(undefined)).toEqual({ blocking: '', trajectory: '' })
  })

  it('模型给 stage 时解析成结构化字段并拼出站位/轨迹，直接给的 blocking 优先', () => {
    const prompt = buildEpisodePlanPrompt(request)
    expect(prompt).toContain('"stage"')
    expect(prompt).toContain('不写画面左/右')
    const raw = JSON.stringify({
      episodes: [{
        title: '雨夜', script: '正文', segments: [{
          promptText: '雨夜街头',
          shots: [{
            shot: '撑伞', imagePrompt: '雨夜街口', videoPrompt: '撑伞走来',
            stage: { anchor: '长桌', side: '靠门一侧', posture: '坐', facing: '面朝假女婿', move: '起身走向门口' },
          }],
        }],
      }],
    })
    const shot = parseEpisodePlan(raw, request)[0]!.segments[0]!.shots[0]!
    expect(shot.stage?.anchor).toBe('长桌')
    expect(shot.blocking).toBe('坐在长桌的靠门一侧，面朝假女婿')
    expect(shot.trajectory).toBe('起身走向门口')
    expect(shot.finalPrompt).toContain('角色站位：坐在长桌的靠门一侧')

    // 模型同时直给 blocking 时以直给为准（兼容旧口径）
    const withDirect = JSON.stringify({
      episodes: [{
        title: '雨夜', script: '正文', segments: [{
          promptText: '雨夜街头',
          shots: [{
            shot: '撑伞', imagePrompt: '雨夜街口', videoPrompt: '撑伞走来',
            blocking: '模型直接给的站位',
            stage: { anchor: '长桌', move: '走开' },
          }],
        }],
      }],
    })
    expect(parseEpisodePlan(withDirect, request)[0]!.segments[0]!.shots[0]!.blocking).toBe('模型直接给的站位')
  })

  it('uses the one-line idea when the script is empty', () => {
    const prompt = buildEpisodePlanPrompt({ ...request, script: '', brief: '外卖员卷入一场雨夜追逐' })
    expect(prompt).toContain('一句话创意：外卖员卷入一场雨夜追逐')
  })

  it('对白结构化：speaker 进提示词与解析，正反打规则写进拆镜要求', () => {
    const prompt = buildEpisodePlanPrompt(request)
    expect(prompt).toContain('speaker')
    expect(prompt).toContain('正反打')
    const raw = JSON.stringify({
      episodes: [{
        title: '雨夜', script: '正文', segments: [{
          promptText: '雨夜街头',
          shots: [{
            shot: '过肩近景', imagePrompt: '雨夜街口', videoPrompt: '缓慢推近',
            speaker: '林夏', dialogue: '你终于来了',
          }],
        }],
      }],
    })
    const shot = parseEpisodePlan(raw, request)[0]!.segments[0]!.shots[0]!
    expect(shot.speaker).toBe('林夏')
    expect(shot.dialogue).toBe('你终于来了')
    // 最终提示词把说话人与台词合成一行，配音与下游都能直接读到
    expect(shot.finalPrompt).toContain('对白/旁白：林夏：你终于来了')
  })

  it('解析台词里含未转义英文引号的 JSON', () => {
    // 模型在 dialogue 里直接写了 "御猫"，未转义导致 JSON 破损
    const raw = '{"episodes":[{"title":"雨夜","script":"正文","segments":[{"promptText":"雨中","shots":[{"shot":"抬头","imagePrompt":"雨","videoPrompt":"抬","durationSec":5,"dialogue":"他说"御猫"来了"}]}]}]}'
    const plan = parseEpisodePlan(raw, { ...request, episodes: 1, segments: 2, shots: 3 })
    expect(plan).toHaveLength(1)
    expect(plan[0]!.segments[0]!.shots[0]!.dialogue).toContain('御猫')
  })

  it('解析 JSON 后附带解释文字时仍能取到结构', () => {
    const obj = {
      episodes: [{
        title: '雨夜', script: '正文',
        segments: [{ promptText: '雨中', shots: [{ shot: '抬头', imagePrompt: '雨', videoPrompt: '抬', durationSec: 5 }] }],
      }],
    }
    const raw = `${JSON.stringify(obj)}\n\n以上仅供参考，请按需调整。`
    const plan = parseEpisodePlan(raw, { ...request, episodes: 1, segments: 2, shots: 3 })
    expect(plan).toHaveLength(1)
    expect(plan[0]!.title).toBe('雨夜')
  })

  it('解析编剧骨架字段、分集表卡片与转场/内外景/日夜，并写进画面提示词', () => {
    const obj = {
      episodes: [{
        title: '雨夜', script: '正文',
        hook: '他会不会回头', conflict: '追与逃', payoff: '亮明身份',
        card: { logline: '一把伞换一条命', goal: '活着离开码头', paywall: true },
        segments: [{
          promptText: '雨中',
          sceneHeading: { intExt: '内景', location: ' 天台 ', timeOfDay: '夜' },
          charactersPresent: ['林夏', ' 林夏 ', '追兵'],
          shots: [{
            shot: '抬头', imagePrompt: '雨中街道', videoPrompt: '抬头', durationSec: 5,
            transition: '淡入', setting: '外景', time: '夜',
          }],
        }],
      }],
    }
    const plan = parseEpisodePlan(JSON.stringify(obj), { ...request, episodes: 1, segments: 2, shots: 3 })
    expect(plan[0]!.hook).toBe('他会不会回头')
    expect(plan[0]!.conflict).toBe('追与逃')
    expect(plan[0]!.payoff).toBe('亮明身份')
    // 卡片承接顶层骨架（顶层优先），并补 logline / goal / paywall
    expect(plan[0]!.card).toEqual({
      logline: '一把伞换一条命', goal: '活着离开码头',
      conflict: '追与逃', payoff: '亮明身份', hook: '他会不会回头', paywall: true,
    })
    const shot = plan[0]!.segments[0]!.shots[0]!
    // 场次属性落在分段上（镜头继承）：中文枚举归一到英文、角色去重
    const segment = plan[0]!.segments[0]!
    expect(segment.sceneHeading).toEqual({ intExt: 'int', location: '天台', timeOfDay: 'night' })
    expect(segment.charactersPresent).toEqual(['林夏', '追兵'])
    expect(shot.transition).toBe('淡入')
    expect(shot.setting).toBe('外景')
    expect(shot.time).toBe('夜')
    expect(shot.imagePrompt).toContain('外景，夜，淡入')
    expect(shot.finalPrompt).toContain('外景，夜，淡入')
  })

  it('场次标头 / 出场角色非法时只丢该字段，不废掉整段', () => {
    const obj = {
      episodes: [{
        title: '雨夜', script: '正文',
        segments: [{
          promptText: '雨中', sceneHeading: { intExt: '中景' }, charactersPresent: '林夏',
          shots: [{ shot: '抬头', imagePrompt: '雨', videoPrompt: '抬', durationSec: 5 }],
        }],
      }],
    }
    const plan = parseEpisodePlan(JSON.stringify(obj), { ...request, episodes: 1, segments: 1, shots: 1 })
    expect(plan[0]!.segments).toHaveLength(1)
    expect(plan[0]!.segments[0]!.sceneHeading).toBeUndefined()
    expect(plan[0]!.segments[0]!.charactersPresent).toBeUndefined()
  })

  it('只有顶层骨架时不生成卡片；卡片里的骨架会回填顶层', () => {
    const base = {
      title: '雨夜', script: '正文',
      segments: [{ promptText: '雨中', shots: [{ shot: '抬头', imagePrompt: '雨', videoPrompt: '抬', durationSec: 5 }] }],
    }
    const legacy = parseEpisodePlan(JSON.stringify({
      episodes: [{ ...base, hook: '钩子', conflict: '冲突', payoff: '爽点' }],
    }), { ...request, episodes: 1, segments: 2, shots: 3 })
    expect(legacy[0]!.card).toBeUndefined()
    expect(legacy[0]!.hook).toBe('钩子')

    const cardOnly = parseEpisodePlan(JSON.stringify({
      episodes: [{ ...base, card: { logline: '梗概', conflict: '卡里的矛盾', paywall: false } }],
    }), { ...request, episodes: 1, segments: 2, shots: 3 })
    expect(cardOnly[0]!.card).toEqual({ logline: '梗概', conflict: '卡里的矛盾' })
    expect(cardOnly[0]!.conflict).toBe('卡里的矛盾')
  })

  it('parses fenced JSON, caps every level and drops empty entries', () => {
    const raw = [
      '```json',
      JSON.stringify({
        episodes: [
          {
            title: '雨夜',
            script: '第一集正文',
            segments: [
              { promptText: '雨夜街头', shots: [{ shot: '撑伞', imagePrompt: '雨夜', videoPrompt: '走来' }, { shot: '空镜' }, { shot: '只有视频', videoPrompt: '抬头' }] },
              { promptText: '', shots: [{ imagePrompt: '丢弃' }] },
            ],
          },
          { title: '第二集', script: '第二集正文', segments: [{ promptText: '天台', shots: [] }] },
        ],
      }),
      '```',
    ].join('\n')
    const plan = parseEpisodePlan(raw, { ...request, episodes: 1, segments: 2, shots: 3 })
    expect(plan).toHaveLength(1)
    expect(plan[0]!.title).toBe('雨夜')
    expect(plan[0]!.script).toBe('第一集正文')
    expect(plan[0]!.segments).toHaveLength(1)
    // 第二个分镜只给了镜头描述：两条提示词都空，丢弃
    expect(plan[0]!.segments[0]!.shots).toHaveLength(2)
    expect(plan[0]!.segments[0]!.shots[0]!.imagePrompt).toBe('雨夜')
    expect(plan[0]!.segments[0]!.shots[0]!.videoPrompt).toBe('走来')
    // 只给视频提示词时，画面提示词回落到它
    expect(plan[0]!.segments[0]!.shots[1]!.imagePrompt).toBe('抬头')
    expect(plan[0]!.segments[0]!.shots[1]!.videoPrompt).toBe('抬头')
    expect(plan[0]!.segments[0]!.durationSec).toBe(10)
  })

  it('beats 合法时按节拍秒数定时长；台词过长时补足秒数', () => {
    const autoRequest: EpisodePlanRequest = { ...request, manualOverride: false, minEpisodes: 1 }
    const raw = JSON.stringify({
      episodes: [{
        title: '雨夜', script: '剧情',
        segments: [{ promptText: '街头', shots: [
          { shot: 'A', imagePrompt: '街', videoPrompt: '走', durationSec: 6,
            beats: [{ kind: 'action', text: '推门', sec: 2 }, { kind: 'dialogue', text: '你来了', sec: 4 }] },
        ] }],
      }],
    })
    const plan = parseEpisodePlan(raw, autoRequest)
    expect(plan[0]!.segments[0]!.shots[0]!.durationSec).toBe(6)
    expect(plan[0]!.segments[0]!.shots[0]!.beats).toHaveLength(2)
    // 台词 25 字按 4.5 字/秒需 6 秒，原给 1 秒会被补足，加动作 2 秒共 8 秒
    const longRaw = raw.replace('"sec":4', '"sec":1').replace('"你来了"', '"你来了啊你终于来了我等了好久也没见你人影到底跑哪去了"')
    const longPlan = parseEpisodePlan(longRaw, autoRequest)
    expect(longPlan[0]!.segments[0]!.shots[0]!.durationSec).toBe(8)
  })

  it('同段时长全相同时被打散；非法 beats 回落为模型给的秒数', () => {
    const autoRequest: EpisodePlanRequest = { ...request, manualOverride: false, minEpisodes: 1, shots: 4 }
    const raw = JSON.stringify({
      episodes: [{
        title: '雨夜', script: '剧情',
        segments: [{ promptText: '街头', shots: [1, 2, 3, 4].map(n => ({
          shot: `镜${n}`, imagePrompt: '画面', videoPrompt: '动', durationSec: 6,
        })) }],
      }],
    })
    const durations = parseEpisodePlan(raw, autoRequest)[0]!.segments[0]!.shots.map(shot => shot.durationSec)
    expect(new Set(durations).size).toBeGreaterThan(1)
    expect(durations.reduce((a, b) => a + b, 0)).toBe(24)
    const badRaw = JSON.stringify({
      episodes: [{
        title: '雨夜', script: '剧情',
        segments: [{ promptText: '街头', shots: [
          { shot: 'A', imagePrompt: '画面', videoPrompt: '动', durationSec: 6,
            beats: [{ kind: 'nonsense', text: '坏', sec: 2 }] },
        ] }],
      }],
    })
    const bad = parseEpisodePlan(badRaw, autoRequest)[0]!.segments[0]!.shots[0]!
    expect(bad.durationSec).toBe(6)
    expect(bad.beats).toBeUndefined()
  })

  it('手动模式明确要求的等长不被打散', () => {
    const raw = JSON.stringify({
      episodes: [{
        title: '雨夜', script: '剧情',
        segments: [{ promptText: '街头', shots: [1, 2, 3].map(n => ({
          shot: `镜${n}`, imagePrompt: '画面', videoPrompt: '动', durationSec: 5,
        })) }],
      }],
    })
    const durations = parseEpisodePlan(raw, { ...request, shots: 3 })[0]!.segments[0]!.shots.map(shot => shot.durationSec)
    expect(durations).toEqual([5, 5, 5])
  })

  it('skill 正文与重点认领清单进入提示词', () => {
    const prompt = buildEpisodePlanPrompt(request, '必须用特写开场，长短相间', highlightsRule(['五鼠飞腾久，御猫何太骄。']))
    expect(prompt).toContain('必须用特写开场，长短相间')
    expect(prompt).toContain('制作技能规则')
    expect(prompt).toContain('五鼠飞腾久，御猫何太骄。')
    expect(prompt).toContain('不许整条丢掉')
  })

  it('rejects output without a usable episode', () => {
    expect(() => parseEpisodePlan('没有 JSON', request)).toThrow(/没有返回 JSON/)
    expect(() => parseEpisodePlan('{"episodes":[]}', request)).toThrow(/没有可用的集/)
  })

  it('splits a script into the requested episode / segment / shot counts by rules', () => {
    const plan = planEpisodesByRules({ ...request, episodes: 2, segments: 2, shots: 2 })
    expect(plan).toHaveLength(2)
    expect(plan.every(episode => episode.segments.length === 2)).toBe(true)
    expect(plan.every(episode => episode.segments.every(segment => segment.shots.length > 0))).toBe(true)
    expect(plan[0]!.script).not.toBe('')
  })

  it('clamps counts to the declared maxima', () => {
    const plan = planEpisodesByRules({ ...request, episodes: MAX_PLAN_EPISODES + 5, segments: 1, shots: 1 })
    expect(plan).toHaveLength(MAX_PLAN_EPISODES)
  })

  it('refuses an empty script when falling back to rules', () => {
    expect(() => planEpisodesByRules({ ...request, script: '  ' })).toThrow(/剧本不能为空/)
  })

  it('splits an episode script into an explicit number of segments', () => {
    const script = '第一场：雨夜街头\n\n第二场：清晨客厅\n\n第三场：天台\n\n第四场：地铁'
    // 不填段数：沿用按空行/句末标点的原文切法
    expect(splitScriptIntoSegments(script).map(draft => draft.promptText)).toHaveLength(4)
    // 填了就严格按数量出段，句块均分复用；句块不足也不会少给
    const two = splitScriptIntoSegments(script, 6, 2)
    expect(two).toHaveLength(2)
    expect(two.map(draft => draft.promptText)).toEqual([
      '第一场：雨夜街头第二场：清晨客厅',
      '第三场：天台第四场：地铁',
    ])
    expect(splitScriptIntoSegments('只有一句。', 6, 4)).toHaveLength(4)
    expect(splitScriptIntoSegments('', 6, 4)).toEqual([])
    expect(() => splitScriptIntoSegments(script, 6, 0)).toThrow(/段数必须是正整数/)
  })

  it('tolerates missing or non-array model fields', () => {
    // episodes 不是数组 → 没有可用集
    expect(() => parseEpisodePlan('{"episodes":"x"}', request)).toThrow(/没有可用的集/)
    // segments 不是数组 → 该集被丢弃
    const noSegments = JSON.stringify({ episodes: [{ script: '正文', segments: 'x' }] })
    expect(() => parseEpisodePlan(noSegments, request)).toThrow(/没有可用的集/)
    // shots 不是数组 → 分段保留但零镜，时长回落到下限
    const plan = parseEpisodePlan(
      JSON.stringify({ episodes: [{ script: '', segments: [{ promptText: '街口', shots: 'x' }] }] }),
      request,
    )
    expect(plan[0]!.segments[0]!.shots).toEqual([])
    expect(plan[0]!.segments[0]!.durationSec).toBe(1)
    // 缺标题按空串
    expect(plan[0]!.title).toBe('')
  })

  it('caps segment duration at 60 seconds and clamps non-finite counts', () => {
    const shots = Array.from({ length: 20 }, (_, index) => ({ imagePrompt: `镜${index}` }))
    const plan = parseEpisodePlan(
      JSON.stringify({ episodes: [{ segments: [{ promptText: '长段', shots }] }] }),
      { ...request, shots: 20, shotDurationSec: 10 },
    )
    expect(plan[0]!.segments[0]!.shots).toHaveLength(20)
    expect(plan[0]!.segments[0]!.durationSec).toBe(60)

    const clamped = planEpisodesByRules({
      ...request, episodes: Number.NaN, segments: Number.POSITIVE_INFINITY, shots: Number.NaN,
    })
    expect(clamped).toHaveLength(1)
    expect(clamped[0]!.segments.length).toBeGreaterThan(0)
  })

  it('recycles sentences when there are more episodes than sentences', () => {
    const plan = planEpisodesByRules({ ...request, script: '只有一句。', episodes: 3, segments: 2, shots: 1 })
    expect(plan).toHaveLength(3)
    expect(plan.every(episode => episode.script === '只有一句')).toBe(true)
    expect(plan.every(episode => episode.segments.length === 2)).toBe(true)
  })

  it('autoCountsForScript scales with script length and stays within maxima', () => {
    // 短文本给最小结构
    expect(autoCountsForScript('')).toEqual({ episodes: 1, segments: 3, shots: 4 })
    expect(autoCountsForScript('雨夜街头。林夏抬头。').episodes).toBe(1)
    // 长文本随字数增长，但集数封顶在产品上限内
    const long = autoCountsForScript('句。'.repeat(100_000))
    expect(long.episodes).toBeGreaterThan(1)
    expect(long.episodes).toBeLessThanOrEqual(MAX_PLAN_EPISODES)
    expect(long.segments).toBeGreaterThanOrEqual(1)
    expect(long.shots).toBeGreaterThanOrEqual(1)
  })

  it('autoCountsForScript never yields an episode too long to persist', () => {
    // 29 万字整本剧本：推算出的集数要让每集正文都低于落库上限
    const script = '这是一个足够长的句子用来模拟正文。'.repeat(20_000)
    const counts = autoCountsForScript(script)
    const plan = planEpisodesByRules({ ...request, script, ...counts })
    expect(plan.length).toBeGreaterThan(1)
    for (const episode of plan) {
      expect(() => normalizeScriptText(episode.script)).not.toThrow()
      expect(episode.script.length).toBeLessThanOrEqual(MAX_SCRIPT_LENGTH)
    }
  })

  it('AI 自动模式：采纳每镜不同时长、段时长按各镜求和', () => {
    const autoRequest: EpisodePlanRequest = { ...request, manualOverride: false, minEpisodes: 1 }
    const raw = JSON.stringify({
      episodes: [{
        title: '雨夜', script: '林夏撑伞。',
        segments: [{
          promptText: '雨夜街头',
          shots: [
            { shot: '特写', imagePrompt: '雨滴', videoPrompt: '落下', durationSec: 3 },
            { shot: '全景', imagePrompt: '街道', videoPrompt: '推进', durationSec: 9 },
          ],
        }],
      }],
    })
    const plan = parseEpisodePlan(raw, autoRequest)
    expect(plan[0]!.segments[0]!.shots.map(shot => shot.durationSec)).toEqual([3, 9])
    // 段时长 = 3 + 9，而不是"镜数 × 写死的 6"
    expect(plan[0]!.segments[0]!.durationSec).toBe(12)
  })

  it('AI 自动模式：非法/越界时长回落到缺省值，集数低于安全下限判失败', () => {
    const autoRequest: EpisodePlanRequest = { ...request, manualOverride: false, minEpisodes: 2 }
    const make = (durationSec: unknown) => JSON.stringify({
      episodes: [1, 2].map(n => ({
        title: `第${n}集`, script: '剧情',
        segments: [{
          promptText: '画面',
          shots: [{ shot: '镜', imagePrompt: '画面', videoPrompt: '动', durationSec }],
        }],
      })),
    })
    // 漏写 / 超上限 15 / 小数都回落到缺省镜长 4 秒（短剧预设 3–5 秒）
    for (const bad of [undefined, 30, 2.5]) {
      const plan = parseEpisodePlan(make(bad), autoRequest)
      expect(plan[0]!.segments[0]!.shots[0]!.durationSec).toBe(4)
    }
    // 合法边界 2 与 15 被采纳
    expect(parseEpisodePlan(make(2), autoRequest)[0]!.segments[0]!.shots[0]!.durationSec).toBe(2)
    expect(parseEpisodePlan(make(15), autoRequest)[0]!.segments[0]!.shots[0]!.durationSec).toBe(15)
  })

  it('rule splitting lifts a single episode to a safe count for very long scripts', () => {
    // 即使上游固定传 1 集，规则拆分也要自动补足集数，避免"0 集后失败"
    const script = '长句子 describes 一个场景。'.repeat(30_000)
    const plan = planEpisodesByRules({ ...request, script, episodes: 1, segments: 1, shots: 1 })
    expect(plan.length).toBeGreaterThan(1)
    for (const episode of plan) expect(episode.script.length).toBeLessThanOrEqual(MAX_SCRIPT_LENGTH)
  })

  it('单集目标时长反推镜数，并把「全集合计多长」写进提示词', () => {
    // 90 秒 ÷ 每镜 4 秒 ≈ 23 镜，分 3 段 → 每段 8 镜
    expect(shotsForEpisodeTarget(90, 4, 3)).toBe(8)
    // 每段至少 1 镜，永远不返回 0
    expect(shotsForEpisodeTarget(30, 15, 20)).toBe(1)
    expect(shotsForEpisodeTarget(Number.NaN, 4, 3)).toBeGreaterThan(0)
    // 目标秒数收敛到 30–300，非法值视为没给
    expect(normalizeEpisodeTargetSec(10)).toBe(30)
    expect(normalizeEpisodeTargetSec(999)).toBe(300)
    expect(normalizeEpisodeTargetSec(Number.NaN)).toBeUndefined()

    const targeted: EpisodePlanRequest = { ...request, manualOverride: false, episodeTargetSec: 90 }
    const prompt = buildEpisodePlanPrompt(targeted)
    expect(prompt).toContain('本集目标时长 90 秒')
    // fixture 每镜 5 秒、2 段：90 ÷ 5 = 18 镜，合计估算写进提示词
    expect(prompt).toContain('约 18 个分镜')
    const expand = buildEpisodeExpandPrompt({ title: '雨夜', card: { logline: '雨夜捡到会说话的猫' } }, targeted)
    expect(expand).toContain('本集目标时长 90 秒')
  })

  it('单集目标时长：每段镜数封顶到反推值，漏写时长按均镜兜底', () => {
    const targeted: EpisodePlanRequest = { ...request, manualOverride: false, episodeTargetSec: 90 }
    const shots = Array.from({ length: 12 }, (_, index) => ({ imagePrompt: `镜${index}` }))
    const plan = parseEpisodePlan(
      JSON.stringify({ episodes: [{ segments: [{ promptText: '长段', shots }] }] }),
      targeted,
    )
    // 90 ÷ 5 秒 = 18 镜总盘，2 段即每段 9 镜；模型多给的 12 镜被截到上限
    expect(plan[0]!.segments[0]!.shots).toHaveLength(9)
    // 漏写 durationSec 时按 90 ÷ (9 × 2) = 5 秒兜底
    expect(plan[0]!.segments[0]!.shots[0]!.durationSec).toBe(5)
  })

  it('规则拆分同样按单集目标时长决定每段镜数', () => {
    const script = Array.from({ length: 40 }, (_, index) => `第${index + 1}句，雨夜街头林夏撑伞走来。`).join('')
    const targeted: EpisodePlanRequest = {
      ...request, script, episodes: 1, segments: 2, shots: 1, shotDurationSec: 4,
      manualOverride: false, episodeTargetSec: 90,
    }
    const plan = planEpisodesByRules(targeted)
    // 90 ÷ 4 秒 ≈ 23 镜，分 2 段四舍五入 → 每段 12 镜（不再沿用请求里的 1 镜）
    expect(plan[0]!.segments[0]!.shots).toHaveLength(12)
    // 12 镜 × 4 秒 = 48 秒/段，合计 96 秒，落在 90 秒 ±10% 内
    expect(plan[0]!.segments[0]!.durationSec).toBe(48)
  })

  it('规则分段时长按每镜字数对齐，不再把 120 字段落算成 60 秒', () => {
    const text = '林夏撑伞走进雨夜，街灯一盏盏亮起，她把伞压低走过积水，远处的霓虹在雨里晕开，'.repeat(3)
    expect(text.length).toBeGreaterThan(100)
    const [draft] = splitScriptIntoSegments(text, 4)
    // 每镜 250 字的估算口径下这是 4 镜 × 4 秒 = 16 秒，而不是 60 秒（随后被摊成 15 秒/镜）
    expect(draft!.durationSec).toBe(16)
  })

  it('补镜提示词只针对漏掉剧情、禁止把原文当画面，并给出可解析的 JSON 格式', () => {
    const prompt = buildGapPatchPrompt(
      ['白玉堂夜入开封府，在墙上留诗一首'],
      '展昭封御猫。白玉堂夜入开封府留诗。',
    )
    expect(prompt).toContain('白玉堂夜入开封府，在墙上留诗一首')
    expect(prompt).toContain('严禁把剧情原文直接当成画面提示词')
    expect(prompt).toContain('"segments"')
  })

  it('主生成提示词要求模型只写角色名与画面、外貌由系统注入，并固化剧情覆盖 / 道具阶段要求', () => {
    const prompt = buildEpisodePlanPrompt(request)
    // 禁止模型自行写外貌，出场角色必须写角色名，外貌由系统统一注入
    expect(prompt).toContain('严禁自行描写任何外貌')
    expect(prompt).toContain('一律直接写出剧本里的角色名')
    expect(prompt).toContain('由系统在落库时统一注入')
    expect(prompt).toContain('角色名：方脸剑眉')
    // 剧情可见画面、不造念白、道具按阶段出现
    expect(prompt).toContain('严禁把剧本原文或金句直接贴进 imagePrompt')
    expect(prompt).toContain('关键道具与装扮按剧情阶段首次出现')
  })
})

describe('splitScriptForPlanning：超长单集按句边界切块，控制单次输出规模', () => {
  it('短剧本原样返回单块，与未分块行为一致', () => {
    const text = '林夏推门而入。他抬头看霓虹。'
    expect(splitScriptForPlanning(text, 2400)).toEqual([text])
  })

  it('超长剧本按句边界切块，逐字拼回等于原文、每块不超上限', () => {
    const sentences = Array.from({ length: 40 }, (_, i) => `第${i + 1}句，林夏在长街缓步向前，雨水顺着伞沿滑落。`)
    const text = sentences.join('')
    const blocks = splitScriptForPlanning(text, 240)
    expect(blocks.length).toBeGreaterThan(3)
    expect(blocks.join('')).toBe(text)
    for (const block of blocks) expect(block.length).toBeLessThanOrEqual(240)
    // 每块都落在句末标点上，没有把句子劈开
    for (const block of blocks.slice(0, -1)) expect(block.endsWith('。')).toBe(true)
  })

  it('单句超过上限时按上限硬切，不丢字、不越界', () => {
    const text = '甲'.repeat(700)
    const blocks = splitScriptForPlanning(text, 240)
    expect(blocks.join('')).toBe(text)
    for (const block of blocks) expect(block.length).toBeLessThanOrEqual(240)
  })

  it('空串返回空数组', () => {
    expect(splitScriptForPlanning('   ', 2400)).toEqual([])
  })
})

describe('parseEpisodePlan 的 JSON 提取有界且容错', () => {
  const oneEpisode = JSON.stringify({
    episodes: [{
      title: '第一集',
      segments: [{ promptText: '雨夜', shots: [{ shot: '镜头', imagePrompt: '林夏撑伞', durationSec: 5 }] }],
    }],
  })

  it('围栏 + 前后说明文字 + 末尾解释文字仍能解析出正确分段', () => {
    const raw = `好的，这是分镜：\n\`\`\`json\n${oneEpisode}\n\`\`\`\n以上供参考。`
    const parsed = parseEpisodePlan(raw, request)
    expect(parsed[0]?.segments[0]?.promptText).toBe('雨夜')
  })

  it('字符串值里未转义的英文双引号修复后可解析', () => {
    const raw = oneEpisode.replace('林夏撑伞', '林夏说"你来了"撑伞')
    const parsed = parseEpisodePlan(raw, request)
    expect(parsed[0]?.segments[0]?.shots[0]?.imagePrompt).toContain('你来了')
  })

  it('大量不配对花括号不引发 O(n²) 候选爆炸，仍如实报错', () => {
    const garbage = '没有 JSON：' + '{'.repeat(400) + '收尾'
    expect(() => parseEpisodePlan(garbage, request)).toThrow(/没有返回可解析的 JSON 结构/)
  })
})
