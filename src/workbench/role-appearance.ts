/**
 * 跨集角色外貌锁定：让同一角色的「脸型五官 + 年龄 + 毛色/发色」在所有集一致，
 * 妆容与服饰随剧情、身份、年代自由变化。
 *
 * 生成剧本时资产库尚未富化，且各集分镜由模型各自生成，容易出现「同一角色脸型
 * 全变」「年龄忽大忽小」「毛色一会金一会灰」这类漂移。本模块从分镜里抽一份角色
 * 锁定基线，再注入提示词，作为全剧共享的识别锚点。
 *
 * 业务口径（用户确认）：
 * - 锁定：脸型五官骨架、年龄感、毛色 / 发色（识别同一角色的锚点，逐集一致）；
 * - 放开：服饰、配色、瞳色、额纹、神态、体型、妆容、发型（随身份剧情更换，不锁）。
 *
 * @module dsh-image-video/workbench/role-appearance
 */

/** 一个角色的外貌锁定项。 */
export interface RoleAppearance {
  readonly name: string
  /** 锁定词（脸型五官 + 年龄 + 毛色/发色），在所有集 / 镜里逐字一致。 */
  readonly appearance: string
}

/** 让模型抽取全剧角色外貌表的提示词。 */
export function buildRoleAppearancePrompt(script: string): string {
  return [
    '你是短剧的选角与造型统筹。读下面的剧本，列出所有出场角色，给每个角色定一句「外貌锁定词」。',
    '外貌锁定词只写三项用于跨集识别同一人的特征：①脸型五官骨架（脸型、眉眼鼻唇耳、面部轮廓）；②年龄感；③毛色 / 发色。',
    '严禁把服饰、配色、瞳色、额纹、神态、体型、发型、妆容、武器写进外貌锁定词——这些随剧情与身份更换，不锁定。',
    '只输出 JSON，不要 Markdown 代码块与任何前后缀文字。格式：',
    '{"roles":[{"name":"展昭","appearance":"二十五岁上下，眉目清正，黑发"}]}',
    '按出场顺序给，最多 20 个角色；没有明确外貌线索的角色也给出合理且稳定的描述，不要留空。',
    '',
    '剧本：',
    script.trim(),
  ].join('\n')
}

/** 从模型输出里解析角色外貌表；解析失败返回空数组，由调用方决定降级。 */
export function parseRoleAppearance(raw: string): readonly RoleAppearance[] {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start === -1 || end <= start) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return []
  }
  const root = parsed as { roles?: unknown }
  if (!Array.isArray(root.roles)) return []
  const seen = new Set<string>()
  const roles: RoleAppearance[] = []
  for (const entry of root.roles) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as { name?: unknown, appearance?: unknown }
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    const appearance = typeof record.appearance === 'string' ? stripWardrobe(record.appearance).trim() : ''
    if (name === '' || appearance === '' || seen.has(name)) continue
    seen.add(name)
    roles.push({ name, appearance })
  }
  return roles.slice(0, 20)
}

/** 兜底剔除误写进外貌词里的服饰 / 配色片段，避免把服装锁死。 */
function stripWardrobe(text: string): string {
  // 「冠 / 帽」不列入：模型常用「黑发束冠」「发冠」描述发型，属外貌而非服饰
  const wardrobe = /(?:劲装|长衫|公服|官服|袍|衫|衣|甲|装|服|斗篷|披风|软巾|冕冠|头冠|幞头)/u
  return text
    .split(/[，,、；;]/u)
    .map(part => part.trim())
    .filter(part => part !== '' && !wardrobe.test(part))
    .join('，')
}

/**
 * 把角色外貌表拼成交给分集 / 分镜模型的文字块，明确「脸型五官 + 年龄 + 毛色/发色逐字一致，其余可换」。
 * 没有角色表时返回空串，提示词逐字节不变。
 */
export function roleAppearanceRule(roles: readonly RoleAppearance[]): string {
  if (roles.length === 0) return ''
  const lines = roles.map(role => `- ${role.name}：${role.appearance}`).join('\n')
  return [
    '全剧角色锁定表（下面每个角色的脸型五官、年龄感、毛色 / 发色在所有集、所有镜头里必须逐字一致，一字不改）：',
    lines,
    '服饰、配色、瞳色、额纹、神态、体型、妆容、发型可随剧情、身份、年代自由变化，不锁定；但上表三项是识别同一角色的锚点，不许跨集改写。',
  ].join('\n')
}

/** 服饰 / 动作起始词：角色名之后遇到这些词，说明外貌描述已结束、进入服饰或动作。 */
const WARDROBE_OR_ACTION_START = /(?:穿|着|身(?:着|穿)|披|外罩|外披|腰(?:系|束|悬)|头戴|手持|手捧|负手|站在|立于|坐于|斜倚|抬手|提步|拱手|抱拳|负手而立|一袭|一身|俯身|转身|回身|侧身|推开|快步|迈步|走近|走近|抬头|低头|伸手|挥手|点头|摇头|张望|查看|驻足|停住|奔向|走向|退后|坐下|站起|拿起|放下)/u

/**
 * 把一条 imagePrompt 里某个角色名后、模型自写的外貌短语替换为锁定词。
 *
 * 模型写法不统一（「展昭三十岁青年男子，剑眉如刀…穿青色武官袍」／
 * 「古装侠客展昭，二十七八岁青年男子，面容俊朗方正…」），因此以「角色名后到
 * 首个服饰或动作词之间的外貌片段」为替换区；替换不到时退化为在角色名后直接插入锁定词。
 * 只动外貌，服饰 / 场景 / 动作一律保留，确保「外貌一致、服饰可换」。
 */
const QUOTE_PAIRS: Readonly<Record<string, string>> = {
  '「': '」', '『': '』', '“': '”', '‘': '’', '"': '"', "'": "'",
}

/** 把文本按引号切成「引号内 / 引号外」片段，引号内可能是台词或字条署名，不能被外貌词污染。 */
function splitQuoted(text: string): readonly { readonly text: string, readonly quoted: boolean }[] {
  const parts: { text: string, quoted: boolean }[] = []
  let plain = ''
  let i = 0
  while (i < text.length) {
    const close = QUOTE_PAIRS[text[i]!]
    if (close !== undefined) {
      if (plain !== '') { parts.push({ text: plain, quoted: false }); plain = '' }
      const closingAt = text.indexOf(close, i + 1)
      const stop = closingAt === -1 ? text.length : closingAt + 1
      parts.push({ text: text.slice(i, stop), quoted: true })
      i = stop
    } else {
      plain += text[i]
      i += 1
    }
  }
  if (plain !== '') parts.push({ text: plain, quoted: false })
  return parts
}

/** 角色名作宾语时的前置介词 / 动词：这类位置不是画面主体，不插外貌词。 */
const OBJECT_PREPOSITION = /(?:放到|给了|递给|看向|望着|盯着|扶住|拉住|按住|碰到|摸到|对着|朝|向|把|将|给|和|与|跟|同|替|为|被)$/u

/** 单个短语是不是纯外貌（脸型五官 / 年龄 / 毛色），用于界定自写外貌的结束边界。 */
function isAppearancePhrase(part: string): boolean {
  return part !== '' && LOCKED_APPEARANCE_HINT.test(part) && !NON_APPEARANCE_NOISE.test(part)
}

/**
 * 从角色名后逐短语扫描，返回「连续纯外貌短语」的结束位置（不含其后的分隔标点）。
 * 遇到第一个非外貌短语（画面 / 动作 / 神态 / 服饰 / 光线）就停，因此即使找不到
 * WARDROBE_OR_ACTION_START，也绝不会把角色名之后的整段画面当成外貌吞掉。
 */
function appearanceEndOf(tail: string): number {
  const lead = /^[，,、\s]*/u.exec(tail)?.[0] ?? ''
  let cursor = lead.length
  let end = lead.length
  while (cursor < tail.length) {
    const sep = /[，,、；;。]/u.exec(tail.slice(cursor))
    const phraseEnd = sep === null ? tail.length : cursor + sep.index
    if (!isAppearancePhrase(tail.slice(cursor, phraseEnd))) break
    end = phraseEnd
    if (sep === null || /[；;。]/u.test(sep[0])) break
    cursor = phraseEnd + sep[0].length
  }
  return end
}

/** 在一段纯画面描述（无引号）里替换某个角色名后的自写外貌短语。 */
function lockInPlain(plain: string, role: RoleAppearance): string {
  const nameAt = plain.indexOf(role.name)
  if (nameAt === -1) return plain
  const before = plain.slice(Math.max(0, nameAt - 6), nameAt)
  // 角色名紧接在「放到 / 看向 / 把」等介词后，或落在「…的＋角色名」这类定语 / 宾语结构里，
  // 都不是画面主体（如「割断被绑在木柱上的展昭」），跳过，避免把外貌插进句子中间。
  if (OBJECT_PREPOSITION.test(before) || /的\s*$/u.test(before)) return plain
  const afterName = nameAt + role.name.length
  const tail = plain.slice(afterName)
  const appearanceEnd = appearanceEndOf(tail)
  const selfWritten = tail.slice(0, appearanceEnd).replace(/^[，,、\s]*/u, '')
  // 只有角色名后确实跟着自写外貌（含五官 / 年龄 / 毛色词）时才替换，
  // 否则「悟空站在台阶上」「悟空，抬手」这类直接接动作的，不强插外貌词、避免破坏句法。
  if (!LOCKED_APPEARANCE_HINT.test(selfWritten)) return plain
  const leadMatch = /^[，,、\s]*/u.exec(tail)?.[0] ?? ''
  const rest = tail.slice(appearanceEnd)
  // 替换区后若已有标点就直接复用，不额外补逗号，避免「眉目英挺，，仰头围观」双逗号
  const needsComma = rest !== '' && !/^[，,、；;。\s]/u.test(rest) ? '，' : ''
  const locked = `${leadMatch}${role.appearance}${needsComma}`
  return plain.slice(0, afterName) + locked + rest
}

function lockAppearanceInPrompt(prompt: string, role: RoleAppearance): string {
  return splitQuoted(prompt)
    .map(part => part.quoted ? part.text : lockInPlain(part.text, role))
    .join('')
}

/**
 * 清洗一份角色外貌基线，只保留「脸型五官 + 年龄 + 毛色/发色」锁定短语。
 *
 * 用于两处兜底：① 老项目 `workbench.json` 里可能存着旧口径写下的脏基线
 * （如「抬眼看向镜头方向，神情冷淡疏离」「的身影在画面下方仰望，只占画面极小部分」），
 * 读取或注入前经此清洗即可自动自愈，无需用户手动清数据；② 防止任何来源的构图 / 服饰词
 * 混进锁定词。清洗后某项为空的角色整条剔除，不注入。
 */
export function sanitizeRoleAppearances(roles: readonly RoleAppearance[]): readonly RoleAppearance[] {
  return roles
    .map(role => ({
      name: role.name,
      appearance: cleanAppearancePhrases(role.appearance, [role.name]),
    }))
    .filter(role => role.appearance !== '')
}

/**
 * 确定性外貌锁定：把外貌锁定词强制写进每条含该角色的 imagePrompt，不依赖模型自觉。
 *
 * 提示词层的「外貌逐字一致」是软约束，实测模型仍会跨集改写五官与年龄。
 * 本函数在落库前对整份草案逐镜执行替换：只替换角色名后的锁定短语，服饰与动作原样保留，
 * 从而同时满足「脸型五官 + 年龄 + 毛色一致」与「妆容服饰可换」。返回新的 plan，不改动入参。
 * 入参 roles 先经 {@link sanitizeRoleAppearances} 清洗，老项目脏基线不会污染新镜头。
 */
export function enforceRoleAppearance<T extends {
  readonly segments: readonly { readonly shots: readonly { readonly imagePrompt: string }[] }[]
}>(plan: readonly T[], roles: readonly RoleAppearance[]): readonly T[] {
  const safeRoles = sanitizeRoleAppearances(roles)
  return plan.map(episode => ({
    ...episode,
    segments: episode.segments.map(segment => ({
      ...segment,
      shots: segment.shots.map(shot => {
        // 先剥离模型误写进画面的「角色名锁定：…」元标签串（连带其后分号罗列的外貌清单），
        // 避免句尾重复外貌与首次出场处由本函数注入的基线词打架，也不让元标签流进逐秒帧。
        let imagePrompt = stripMetaAppearanceTags(shot.imagePrompt)
        // 长外貌词优先替换，避免「白玉堂」先于「白玉堂某别名」之类短名误命中
        for (const role of [...safeRoles].sort((a, b) => b.name.length - a.name.length)) {
          if (imagePrompt.includes(role.name)) imagePrompt = lockAppearanceInPrompt(imagePrompt, role)
        }
        return { ...shot, imagePrompt }
      }),
    })),
  }))
}

/**
 * 句尾「角色名：外貌串」元块：认「句读 + 短词 + 冒号 + 外貌内容」，不认具体角色或外貌词。
 * 用 LOCKED_APPEARANCE_HINT 确认冒号后确为外貌复述才剥，避免误伤台词（如「展昭：你来了」）。
 */
const META_APPEARANCE_BLOCK = /(^|[。；;]\s*|(?<=。))([^\s，,、；;。！？\n]{1,8})\s*[：:]\s*([^。！？\n]*)[。！？]?/gu

/**
 * 兜底剥离模型误写进画面的外貌元标签串（源头已不让模型复述外貌，这里防偶发不听话）：
 * ①「角色名锁定：…」；②「角色名：方脸剑眉…；三十岁上下…」这类冒号元块。
 * 两类都只认语法结构 + 冒号后是否含外貌锚点，不认任何具体角色或外貌词，内容无关。
 */
function stripMetaAppearanceTags(prompt: string): string {
  let cleaned = prompt.replace(/[^\s，,、；;。！？\n]{1,8}\s*锁定\s*[：:][^。！？\n]*[。！？]?/gu, '')
  cleaned = cleaned.replace(META_APPEARANCE_BLOCK, (match, lead: string, _name: string, body: string) =>
    LOCKED_APPEARANCE_HINT.test(body) ? lead : match)
  return cleaned === prompt ? prompt : cleaned.trim()
}

/** 判定一个短片段是不是纯外貌 / 年龄 / 毛色罗列，供逐秒拆帧剔除碎片用。 */
export function isAppearanceOnlyFragment(part: string): boolean {
  return isLockedAppearance(part.trim())
}

/**
 * 锁定项正向锚点：脸型五官骨架 + 年龄感 + 毛色 / 发色。
 * 用「成词 / 带形态修饰」的表达，不用「眼」「眉」「面」这类单字——
 * 单字会让「只露出双眼」「眼神发狠」这类呈现 / 神态句误命中，正是过往脏基线的来源。
 */
const LOCKED_APPEARANCE_HINT = /(?:\d+\s*岁|[二三四五六七八九十]+\s*岁|岁上下|岁左右|岁出头|二十多岁|三十出头|三十多岁|四十多岁|五十多岁|年上下|少年|老年|中年|金棕|浅金棕|金发|灰毛|灰白|黑发|白发|黄毛|棕毛|金毛|毛发|毛色|发色|短毛|长毛|脸型|面部|面容|脸颊|面庞|白皙|白净|如玉|(?:(?:瘦削|清瘦|圆|方|瓜子|鹅蛋|狭长|长|宽|尖|饱满)脸)|眉(?:骨|目|毛|形|清)|(?:剑|浓|细|弯|柳叶|八字)眉|眉清目秀|眉目(?:清|俊)|眼(?:睛|型|窝|角)|(?:细长|上挑|狭长|丹凤|杏|大|小)眼|(?:星|深|细)目|鼻(?:梁|头|翼)|耳(?:廓|垂)|额(?:头|骨)|颧骨|下颌|五官|猴相|面如冠玉|脸膛|(?:黑|红|白|紫红|瘦削)脸|(?:长|红|黑|白|花白)须|髯|唇|俊朗|清秀|英挺|冠玉|方正|威严|沉稳)/u

/**
 * 非锁定项：按封闭语义类划分（呈现 / 遮挡 / 视线 / 动作 / 光线 / 神态 / 体态 / 服饰道具），
 * 而不是照着某个具体脏词逐个追加。任何短语命中其中一类，整条不采信——
 * 宁缺毋滥，不截半词充数，也不随新剧本的新写法无限扩张词表。
 */
const NON_APPEARANCE_NOISE = /(?:镜头|画面|仰望|俯视|看向|望向|抬眼|低头|抬头|回头|扭头|转身|回眸|侧目|露出|遮挡|遮住|半遮|只露|只占|剪影|背影|侧影|身影|兜帽|站|坐|立|躺|行走|拿|手持|捧|递|撞|磕|缠|带血|血痕|伤|划|压|抵|靠|贴|弯成|抖动|摆动|发亮|闪烁|亮得|暖光|冷光|侧光|逆光|光里|光中|光下|光照|神情|神态|气质|目光|眼神|发狠|清奇|冷淡|疏离|身形|体态|身材|精瘦|结实|魁梧|修长|挺拔|甲|袍|衫|衣|裙|冠|帽|箍|棍|杖|念珠|虎皮|袈裟|短打|布衣|凤翅|金纹|额纹)/u

/**
 * 封闭的合法外貌成分表。外貌描述用字稳定、有限，可以正向穷举；
 * 而构图 / 动作 / 伤痕 / 道具的写法是开放的，追着加黑名单词永远漏。
 * 因此改判据为「短语几乎全由合法外貌成分构成」：把能识别的成分逐段剥离，
 * 剩余残词占比过高说明夹带了非外貌内容，整条否决（宁缺毋滥）。
 */
const APPEARANCE_VOCAB: readonly string[] = [
  '浅金棕', '灰白色', '金棕', '灰白', '花白', '面如冠玉', '眉清目秀', '眉目清正', '剑眉星目',
  '二十七八', '二十三四', '二十五', '三十出头', '二十多岁', '三十多岁', '四十多岁', '五十多岁',
  '岁上下', '岁左右', '岁出头', '出头', '上下', '左右', '多岁', '少年', '中年', '老年',
  '瘦削脸', '圆脸', '方脸', '瓜子脸', '鹅蛋脸', '浓眉', '细眉', '剑眉', '弯眉', '柳叶眉', '八字眉',
  '大眼', '小眼', '细长眼', '上挑眼', '狭长眼', '丹凤眼', '杏眼', '星目', '深目', '细目',
  '鼻梁', '鼻头', '鼻翼', '耳廓', '耳垂', '额头', '额骨', '颧骨', '下颌', '脸型', '面部', '面容',
  '脸颊', '面庞', '脸膛', '眉骨', '眉目', '眉毛', '眉形', '眼型', '眼窝', '眼角', '眼睛', '五官', '猴相',
  '毛发', '毛色', '发色', '短毛', '长毛', '金发', '黑发', '白发', '灰毛', '黄毛', '棕毛', '金毛',
  '嘴角', '下巴', '鬓角', '鬓', '络腮', '眉宇', '卧蚕', '酒窝', '腮', '肤', '肤色', '皮肤', '细腻',
  '单眼皮', '双眼皮', '平直', '上扬', '下垂', '国字', '倒三角', '瘦长', '修长', '古铜', '白嫩',
  '马尾', '顶髻', '束髻', '束起', '高束', '半束', '束发', '束', '朗目', '朗',
  '白皙', '白净', '如玉', '俊朗', '清秀', '英挺', '冠玉', '方正', '威严', '沉稳', '瘦削', '清瘦',
  '轮廓', '饱满', '红润', '苍白', '突出', '外翻', '挺拔', '苍老', '黝黑', '魁梧',
  '脸', '面', '眉', '眼', '目', '鼻', '唇', '耳', '额', '颧', '髯', '须', '发', '毛', '岁',
  '的', '而', '略', '微', '带', '且', '又', '高', '低', '长', '短', '宽', '窄', '挺', '翘', '浓', '淡',
  '深', '浅', '粗', '细', '大', '小', '圆', '方', '瘦', '削', '清', '俊', '秀', '红', '黑', '白', '灰', '金', '黄', '棕', '紫', '色', '两', '双',
].sort((a, b) => b.length - a.length)

/** 短语里合法外貌成分的字符占比；低于阈值说明夹带了构图 / 动作 / 伤痕 / 道具等非外貌内容。 */
function appearanceRatio(part: string): number {
  let rest = part.replace(/[，,、；;：:。\s]/gu, '')
  const total = rest.length
  if (total === 0) return 0
  // 年龄数字（阿拉伯 / 汉字）是年龄锚点的通用构成，先剥离
  rest = rest.replace(/[0-9一二三四五六七八九十两]+/gu, '')
  for (const token of APPEARANCE_VOCAB) rest = rest.split(token).join('')
  return (total - rest.length) / total
}

/** 短语至少要有这么高比例的字符属于合法外貌成分，才作为锁定词采信。 */
const APPEARANCE_RATIO_MIN = 0.9

/** 判定一个短语是否是可信的锁定项（脸型五官 / 年龄 / 毛色），且整体几乎全由外貌成分构成。 */
function isLockedAppearance(part: string): boolean {
  return part !== ''
    && LOCKED_APPEARANCE_HINT.test(part)
    && !NON_APPEARANCE_NOISE.test(part)
    && appearanceRatio(part) >= APPEARANCE_RATIO_MIN
}

/** 从一段字符里只留锁定短语，剔除服饰、构图、角色名前缀与动作词。 */
function cleanAppearancePhrases(chunk: string, names: readonly string[]): string {
  let body = chunk
  // 剔除「展昭：」「展昭展昭：」这类角色名 + 冒号前缀，防止脏基线滚雪球
  for (const name of names) {
    while (true) {
      const replaced = body.replace(new RegExp(`^(?:${escapeRegExp(name)}\\s*[：:]?\\s*)+`, 'u'), '')
      if (replaced === body) break
      body = replaced
    }
  }
  // 角色名后遇到服饰 / 动作词说明外貌结束
  const stop = WARDROBE_OR_ACTION_START.exec(body)
  if (stop !== null) body = body.slice(0, stop.index)
  return stripWardrobe(body)
    .split(/[，,、；;：:。]/u)
    .map(part => part.trim())
    .filter(part => isLockedAppearance(part) && !names.some(name => part.includes(name)))
    .join('，')
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/**
 * 从一条 imagePrompt 里提取某个角色的外貌短语。
 *
 * 模型常用「角色名：外貌，服饰；角色名：外貌，服饰」结构，也可能写成
 * 「展昭三十岁青年男子，剑眉如刀…穿青色武官袍」。两种都支持：
 * 1. 优先按「角色名 + 冒号」定位该角色的描述段（到分号 / 句号 / 下一个角色名为止），
 *    这样同句里多角色也不会错配（如「天子」不会拿到「展昭」的外貌）；
 * 2. 没有冒号时退回「角色名后到首个服饰 / 动作词」的连续片段。
 * 结果统一经 {@link cleanAppearancePhrases} 剔除角色名前缀、服饰与动作。
 */
function extractAppearanceForRole(prompt: string, name: string, names: readonly string[]): string {
  const escaped = escapeRegExp(name)
  // 允许角色名前有重复名（脏数据「展昭展昭：」），取「名字：」后的描述到分号/句号/下一角色
  const colonAt = new RegExp(`(?:${escaped}\\s*)+[：:]`, 'u').exec(prompt)
  if (colonAt !== null && colonAt.index !== undefined) {
    const tail = prompt.slice(colonAt.index + colonAt[0].length)
    const separators = ['；', ';', '。', ...names.filter(other => other !== name).map(other => `${other}：`)]
    let end = tail.length
    for (const sep of separators) {
      const at = tail.indexOf(sep)
      if (at !== -1 && at < end) end = at
    }
    const cleaned = cleanAppearancePhrases(tail.slice(0, end), names)
    if (cleaned !== '') return cleaned
  }
  // 无冒号格式：角色名前后都可能是外貌。角色名是专有名词，直接定位即可，
  // 即便紧贴身份词（「精壮男子展昭」）也能命中。
  const nameAt = prompt.indexOf(name)
  if (nameAt !== -1) {
    const tail = prompt.slice(nameAt + name.length)
    // 遇到其它角色名也要停，避免跨角色错配
    const otherAt = names.filter(other => other !== name)
      .map(other => tail.indexOf(other)).filter(at => at >= 0)
    const nextRole = otherAt.length > 0 ? Math.min(...otherAt) : tail.length
    const after = cleanAppearancePhrases(tail.slice(0, nextRole), names)
    if (after !== '') return after
    // 外貌在角色名前：「黑发短须、剑眉朗目、三十岁上下、身形挺拔的精壮男子展昭」
    const before = prompt.slice(0, nameAt)
    const priorRole = Math.max(0, ...names.filter(other => other !== name)
      .map(other => before.lastIndexOf(other)).filter(at => at >= 0))
    const segment = before.slice(priorRole)
    // 以最后一个「的」为界，取它前面整段外貌（「黑发短须、剑眉朗目、三十岁上下、身形挺拔的精壮男子」）：
    // 外观短语之间用逗号相邻，只有遇到「切 / 景 / 幕」等场景词才开始，所以从场景词之后整体截取。
    const deAt = segment.lastIndexOf('的')
    if (deAt !== -1) {
      const head = segment.slice(0, deAt)
      const sceneAt = Math.max(head.lastIndexOf('切'), head.lastIndexOf('景'))
      const appearanceBlock = sceneAt === -1 ? head : head.slice(sceneAt + 1)
      // 前置外貌块逐短语过滤（不用整段截断，避免开头夹杂服饰词时把整段外貌一起截掉）
      const cleaned = stripWardrobe(appearanceBlock)
        .split(/[，,、；;：:。]/u)
        .map(part => part.trim())
        .filter(part => isLockedAppearance(part) && !names.some(n => part.includes(n)))
        .join('，')
      if (cleaned !== '') return cleaned
    }
  }
  return ''
}

/**
 * 从已生成的第一集分镜里自动推断每个角色的外貌基线，不依赖额外的模型调用。
 *
 * 外貌表若靠单独一次模型抽取，遇到网关 403 / 429 就会静默失效（实测）。
 * 首集分镜里已经含有每个角色的外貌描述，用它当全剧基线：按「角色名：外貌」结构
 * 精确归位、剔除角色名前缀与服饰后统一套用到所有集，零额外请求、不会因限流失效。
 * @param firstEpisode - 第一集草案（含 charactersPresent 与 shots）。
 * @returns 角色外貌基线表；提取不到时返回空数组。
 */
const AGE_HINT = /(?:\d+\s*岁|[二三四五六七八九十]+\s*岁|岁上下|岁左右|岁出头|二十多岁|三十出头|三十多岁|四十多岁|五十多岁|年上下|少年|老年|中年)/u
const FUR_HINT = /(?:金棕|浅金棕|金发|灰毛|灰白|黑发|白发|黄毛|棕毛|金毛|毛发|毛色|发色|短毛|长毛)/u

/**
 * 从收集到的锁定短语里按「年龄 / 五官 / 毛色」三类各挑最完整的一条合并。
 * 同一类里多个同义说法（「三十岁上下」「三十出头」）只留信息量最大的，不堆砌。
 */
function pickLockedAppearance(parts: readonly string[]): string {
  const unique = [...new Set(parts.map(part => part.trim()).filter(Boolean))]
  const pickBest = (list: readonly string[], limit: number): string[] =>
    [...list].sort((a, b) => b.length - a.length).slice(0, limit)
  const age = pickBest(unique.filter(part => AGE_HINT.test(part)), 1)
  const fur = pickBest(unique.filter(part => FUR_HINT.test(part)), 1)
  const face = pickBest(unique.filter(part => !AGE_HINT.test(part) && !FUR_HINT.test(part)), 4)
  return [...age, ...face, ...fur].join('，')
}

export function inferRoleAppearanceFromPlan<T extends {
  readonly segments: readonly {
    readonly charactersPresent?: readonly string[]
    readonly shots: readonly { readonly imagePrompt: string }[]
  }[]
}>(firstEpisode: T): readonly RoleAppearance[] {
  const names: string[] = []
  for (const segment of firstEpisode.segments) {
    for (const name of segment.charactersPresent ?? []) {
      if (name.trim() !== '' && !names.includes(name)) names.push(name)
    }
  }
  const found = new Map<string, Set<string>>()
  for (const segment of firstEpisode.segments) {
    for (const shot of segment.shots) {
      const prompt = shot.imagePrompt
      for (const name of names) {
        const appearance = extractAppearanceForRole(prompt, name, names)
        if (appearance === '') continue
        const parts = found.get(name) ?? new Set<string>()
        for (const part of appearance.split('，')) if (part.trim() !== '') parts.add(part.trim())
        found.set(name, parts)
      }
    }
  }
  return [...found.entries()]
    .map(([name, parts]) => ({ name, appearance: pickLockedAppearance([...parts]) }))
    .filter(role => role.appearance !== '')
}
