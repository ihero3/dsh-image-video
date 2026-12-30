/**
 * 跨集角色外貌锁定：外貌逐字一致、服饰可换。
 * 治"展昭上集红衣下集黑衣、壮年被写成白发老者"这类跨集外貌漂移。
 */
import { describe, expect, it } from 'vitest'
import {
  buildRoleAppearancePrompt, enforceRoleAppearance, inferRoleAppearanceFromPlan,
  parseRoleAppearance, roleAppearanceRule, sanitizeRoleAppearances,
} from '../src/workbench/role-appearance.ts'

describe('角色外貌锁定表', () => {
  it('抽取提示词明确只锁生理外貌、不含服饰', () => {
    const prompt = buildRoleAppearancePrompt('展昭封御猫。白玉堂留诗。')
    expect(prompt).toContain('严禁把服饰')
    expect(prompt).toContain('外貌锁定词')
    expect(prompt).toContain('展昭封御猫')
  })

  it('解析角色外貌并剔除误写进来的服饰', () => {
    const raw = '{"roles":['
      + '{"name":"展昭","appearance":"二十五岁，眉目清正，黑发束起，身着红色公服，身形挺拔"},'
      + '{"name":"白玉堂","appearance":"面容清俊冷峭，黑发高束，雪白劲装"}'
      + ']}'
    expect(parseRoleAppearance(raw)).toEqual([
      { name: '展昭', appearance: '二十五岁，眉目清正，黑发束起，身形挺拔' },
      { name: '白玉堂', appearance: '面容清俊冷峭，黑发高束' },
    ])
  })

  it('缺字段或非法 JSON 时返回空表，不抛错', () => {
    expect(parseRoleAppearance('not json')).toEqual([])
    expect(parseRoleAppearance('{"roles":[{"name":""}]}')).toEqual([])
  })

  it('锁定提示词要求脸型五官 + 年龄 + 毛色/发色逐字一致、其余可换', () => {
    const rule = roleAppearanceRule([{ name: '展昭', appearance: '二十五岁上下，眉目清正，黑发' }])
    expect(rule).toContain('逐字一致')
    expect(rule).toContain('展昭：二十五岁上下，眉目清正，黑发')
    expect(rule).toContain('脸型五官')
    expect(rule).toContain('服饰')
    expect(rule).toContain('自由变化')
    expect(rule).toContain('不许跨集改写')
  })

  it('空表返回空串，不打扰原有提示词', () => {
    expect(roleAppearanceRule([])).toBe('')
  })

  it('确定性注入外貌：跨集改写五官时统一为锁定词，服饰照旧保留', () => {
    const roles = [{ name: '展昭', appearance: '二十七八岁，脸型方正，浓眉深目，黑发束髻' }]
    const plan = [
      { segments: [{ shots: [{ imagePrompt: '展昭三十岁青年男子，剑眉如刀双眸锐利，穿青色武官袍立于台前' }] }] },
      { segments: [{ shots: [{ imagePrompt: '古装侠客展昭，二十七八岁，面容俊朗方正，一袭夜行黑衣' }] }] },
    ]
    const out = enforceRoleAppearance(plan, roles)
    for (const episode of out) {
      const prompt = episode.segments[0]!.shots[0]!.imagePrompt
      expect(prompt).toContain('二十七八岁，脸型方正，浓眉深目，黑发束髻')
      expect(prompt).not.toContain('剑眉如刀')
      expect(prompt).not.toContain('面容俊朗方正')
    }
    expect(out[0]!.segments[0]!.shots[0]!.imagePrompt).toContain('青色武官袍')
    expect(out[1]!.segments[0]!.shots[0]!.imagePrompt).toContain('夜行黑衣')
  })

  it('不含该角色的镜头不被改动', () => {
    const plan = [{ segments: [{ shots: [{ imagePrompt: '白玉堂白衣立于院中' }] }] }]
    expect(enforceRoleAppearance(plan, [{ name: '展昭', appearance: '浓眉深目' }]))
      .toEqual(plan)
  })

  it('从首集分镜自动推断角色外貌基线（零额外模型调用）', () => {
    const first = {
      segments: [{
        charactersPresent: ['展昭', '白玉堂'],
        shots: [{
          imagePrompt: '展昭二十五岁上下，眉目清正，黑发束起，身形挺拔，身着青色武官袍；白玉堂二十出头，眉目俊朗，黑发高束，穿白色劲装',
        }],
      }],
    }
    const roles = inferRoleAppearanceFromPlan(first)
    expect(roles.map(role => role.name)).toEqual(['展昭', '白玉堂'])
    expect(roles[0]!.appearance).toContain('二十五岁上下')
    expect(roles[0]!.appearance).not.toContain('武官袍')
    expect(roles[1]!.appearance).toContain('眉目俊朗')
    expect(roles[1]!.appearance).not.toContain('劲装')
  })

  it('清洗「角色名：外貌」结构里的重复名前缀与跨角色错配', () => {
    const first = {
      segments: [{
        charactersPresent: ['展昭', '天子'],
        shots: [{
          // 模拟被污染过的脏 prompt：展昭展昭：…天子展昭：…；天子：…
          imagePrompt: '展昭展昭：剑眉星目，黑发束顶髻，身形挺拔，三十岁上下，抱拳，天子展昭：剑眉星目，黑发束顶髻，三十岁上下，立于龙案后；展昭：剑眉星目、面如冠玉、身形挺拔；天子：面容威严、黑须、头戴冕冠、着明黄龙袍',
        }],
      }],
    }
    const roles = inferRoleAppearanceFromPlan(first)
    const zhaozhao = roles.find(role => role.name === '展昭')!
    const tianzi = roles.find(role => role.name === '天子')!
    expect(zhaozhao.appearance).toContain('剑眉星目')
    expect(zhaozhao.appearance).not.toContain('展昭')
    expect(zhaozhao.appearance).not.toContain('冕冠')
    expect(tianzi.appearance).toContain('面容威严')
    expect(tianzi.appearance).not.toContain('剑眉星目')
    expect(tianzi.appearance).not.toContain('展昭')
  })

  it('外貌注入避开引号内台词与字条署名', () => {
    const roles = [{ name: '白玉堂', appearance: '眉清目秀，面白如玉，黑发高束' }]
    const plan = [{
      segments: [{
        shots: [{
          imagePrompt: '案上一张字条，末尾署名「锦毛鼠白玉堂」，字迹清晰；白玉堂二十三四岁男子，面容俊秀，穿白衣立于窗前',
        }],
      }],
    }]
    const out = enforceRoleAppearance(plan, roles)
    const prompt = out[0]!.segments[0]!.shots[0]!.imagePrompt
    expect(prompt).toContain('署名「锦毛鼠白玉堂」')
    expect(prompt).toContain('白玉堂眉清目秀，面白如玉，黑发高束')
  })

  it('支持「外貌在角色名前」格式抽取基线（如「…的精壮男子展昭」）', () => {
    const first = {
      segments: [{
        charactersPresent: ['展昭', '白玉堂'],
        shots: [{
          imagePrompt: '内景，日，切，黑发短须、剑眉朗目、三十岁上下、身形挺拔的精壮男子展昭，身穿红色官服；黑发束冠、面容俊朗、二十多岁、身形清瘦挺拔的白玉堂，一身白色锦袍',
        }],
      }],
    }
    const roles = inferRoleAppearanceFromPlan(first)
    const zhaozhao = roles.find(role => role.name === '展昭')!
    const yutang = roles.find(role => role.name === '白玉堂')!
    expect(zhaozhao.appearance).toContain('黑发短须')
    expect(zhaozhao.appearance).toContain('剑眉朗目')
    expect(zhaozhao.appearance).not.toContain('官服')
    expect(yutang.appearance).toContain('面容俊朗')
    expect(yutang.appearance).not.toContain('锦袍')
  })

  it('锁定脸型五官 + 年龄 + 毛色，放开体态 / 神态 / 服饰', () => {
    const first = {
      segments: [{
        charactersPresent: ['悟空'],
        shots: [{
          imagePrompt: '悟空，猴相、瘦削脸、浅金棕短毛、宽额、眉骨突出、细长上挑眼、低鼻梁、外翻耳廓、略宽嘴角，三十出头，精瘦结实，穿褪色土黄粗布短褂，赤足',
        }],
      }],
    }
    const roles = inferRoleAppearanceFromPlan(first)
    const appearance = roles[0]!.appearance
    expect(appearance).toContain('三十出头')
    expect(appearance).toContain('浅金棕短毛')
    expect(appearance).toContain('瘦削脸')
    expect(appearance).toContain('眉骨突出')
    expect(appearance).not.toContain('粗布短褂')
    expect(appearance).not.toContain('精瘦结实')
  })

  it('构图 / 视线短语不进锁定基线，避免污染全剧', () => {
    const first = {
      segments: [{
        charactersPresent: ['悟空', '仙吏'],
        shots: [
          { imagePrompt: '孙悟空，的身影在画面下方仰望，只占画面极小部分，头戴金箍，穿虎皮裙' },
          { imagePrompt: '仙吏抬眼看向镜头方向，神情冷淡疏离，头戴黑色小冠，身穿土褐色官袍' },
        ],
      }],
    }
    expect(inferRoleAppearanceFromPlan(first)).toEqual([])
  })

  it('清洗老项目脏基线：剔除构图词，保留有效锁定项', () => {
    const dirty = [
      { name: '仙吏', appearance: '抬眼看向镜头方向，神情冷淡疏离' },
      { name: '悟空', appearance: '三十出头，瘦削脸，浅金棕短毛，穿虎皮裙' },
    ]
    expect(sanitizeRoleAppearances(dirty)).toEqual([
      { name: '悟空', appearance: '三十出头，瘦削脸，浅金棕短毛' },
    ])
    // 注入旧脏基线也不再污染新镜头：角色名后确实有自写外貌时，替换为提纯后的锁定词
    const withSelfWritten = [{ segments: [{ shots: [{ imagePrompt: '悟空，瘦削脸，金棕毛发，三十出头，穿素色布衣，站在台阶上' }] }] }]
    expect(enforceRoleAppearance(withSelfWritten, dirty)[0]!.segments[0]!.shots[0]!.imagePrompt)
      .toContain('三十出头，瘦削脸，浅金棕短毛')
    // 角色名后直接接动作（宾语 / 主体无外貌短语）时，不强插锁定词、不破坏句法
    const noSelfWritten = [{ segments: [{ shots: [{ imagePrompt: '唐僧把花帽放到悟空头边，悟空站在台阶上' }] }] }]
    expect(enforceRoleAppearance(noSelfWritten, dirty)[0]!.segments[0]!.shots[0]!.imagePrompt)
      .toBe('唐僧把花帽放到悟空头边，悟空站在台阶上')
  })

  it('宁缺毋滥：含神态 / 动作 / 光线的短语整条不采信，只留干净锚点', () => {
    const dirty = [{ name: '悟空', appearance: '眼睛弯成两条弧线，面部轮廓瘦削清奇，眼神亮得发狠，鼻头小而翘，金棕毛发在暖光里抖动' }]
    const clean = sanitizeRoleAppearances(dirty)[0]!.appearance
    // 不截半词充数：只有完全干净的「鼻头小而翘」留下，其余整条丢弃
    expect(clean).toBe('鼻头小而翘')
    expect(clean).not.toContain('弯成')
    expect(clean).not.toContain('清奇')
    expect(clean).not.toContain('发狠')
    expect(clean).not.toContain('暖光')
    expect(clean).not.toContain('抖动')
  })
})
