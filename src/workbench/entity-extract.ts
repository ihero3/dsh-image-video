/**
 * 剧本实体提取（角色 / 场景 / 道具·服装，`B-23`）。
 *
 * 剧本生成页的三个提取分区共用一套流程：把当前集剧本交给文本模型，要它返回
 * `[{"name","note"}]` 的 JSON。本模块只有提示词与解析，模型调用在 `host/rpc.ts`，
 * 入库由客户端逐条调 `resources/create`（用户能看到并挑选每一条）。
 *
 * @module dsh-image-video/workbench/entity-extract
 */

/** 提取分区：素材提取页四种类型 + 音色 / 轨迹两个特殊分区。 */
export type ExtractCategory = 'role' | 'scene' | 'costume' | 'prop' | 'voice' | 'motion'

/** 一次最多保留多少条：超出截断，避免模型复读把列表撑爆。 */
export const MAX_EXTRACT_ITEMS = 20

/** 一条提取结果。 */
export interface ExtractItem {
  /** 实体名称（角色名 / 地点名 / 道具名）。 */
  readonly name: string
  /** 可直接当资源备注与出图提示词用的说明；模型没给时为空串。 */
  readonly note: string
}

/** 分区 → 写进提示词的提取要求。 */
const CATEGORY_BRIEF: Record<ExtractCategory, string> = {
  role: '只提取剧本里有名字、会说话或行动的角色（人物）。同一角色的别名合并成一条；说明写外形、年龄、气质、服装等能直接用于定妆照的要点。严禁把道具、兵器、服饰、地点、组织名（如「五鼠」「开封府」）当成角色——那些属于别的分区。',
  scene: '提取剧本里出现的每一处场景与地点——不限名称里有没有「屋/山/府」等字，神话或虚构地点（如「天庭御马监」「天边云上」「东海龙宫」「荒野小径」）同样是场景，必须收。同一地点的不同时间算同一条；说明写时间、光线、氛围、陈设与可用的镜头角度，并在说明开头写明它在原文哪一句出现（原文佐证）。严禁把人物、道具、服装放进本类；宁可多列一处真实场景，也不要漏。',
  costume: '规划剧本里各角色的服装与服饰装扮。这是推断类目：即使原文没写具体穿着，也要按角色的身份、朝代背景、场合（官府/江湖/日常/宴席）推断合理的穿着并给出名字（如「展昭·御前带刀护卫官袍」「白玉堂·锦毛鼠夜行装」）。说明写款式、颜色、材质、配件，且必须以「穿着者=<剧本里的角色名>」开头标明这套衣服归谁（如「穿着者=白玉堂；锦毛鼠夜行装，……」），角色名只能用剧本里出现的名字，能直接用于服装设定图并让系统按角色自动引用。同一角色的常服与礼服算两条。',
  prop: '只提取剧本里出现的具体道具与器物：能被角色拿起、佩戴或使用的实物（如剑鞘、金鞭、字条、灯笼）。不含服装（归 costume），不含地点场所（归 scene），不含人物（归 role）。说明写外观、材质、颜色、尺寸与谁在用。',
  voice: '提取剧本里有台词的角色与旁白，规划配音音色。每条是一个「说话人」；说明写性别、年龄、声线气质、语速与情绪基调，能直接用于选音色与配音参数。',
  motion: '提取剧本里需要镜头运动的段落，规划运镜轨迹。每条是一条运镜；说明写运镜方式（推拉/摇移/环绕/升降）、起止位置、主体在画面中的位置变化与时长。',
}

/**
 * 拼一次提取请求的提示词。
 * @param script - 剧本原文（调用方保证非空）。
 * @param category - 提取分区。
 * @param instructions - 用户补充的提取要求（角色提取输入框）；空 = 只用默认口径。
 * @returns 交给文本模型的完整提示词。
 */
export function buildExtractPrompt(
  script: string,
  category: ExtractCategory,
  instructions?: string,
): string {
  const custom = instructions?.trim() ?? ''
  return [
    CATEGORY_BRIEF[category],
    ...custom === '' ? [] : [`用户补充的提取要求（与上面的默认口径冲突时以这里为准）：\n${custom}`],
    '只输出 JSON 数组，不要解释、不要 Markdown 代码块；每条形如 {"name":"名称","note":"一句话说明"}。',
    category === 'costume'
      ? `最多 ${MAX_EXTRACT_ITEMS} 条；允许按剧情推断穿着（原文没明写也要给合理建议），但不要凭空发明与背景矛盾的角色或场景。数组里每一项必须是具体一套服装（如「展昭·御前官袍」），严禁输出「主要人物表」「时间与地点节奏」这类分组标题或格式说明——那些不是服装，会导致提取失败。`
      : category === 'scene'
        ? `逐场列出剧本里出现的每一处地点，宁多勿漏；名称照原文写，不要因为名字里没有「山/屋/府」就跳过（「天庭·御马监」「天边·云上」「东海龙宫」都是合法场景）。反例：人物名（悟空、唐僧）、道具名（金箍棒）不是场景，不要列。说明里写清原文依据（哪一句提到它）。剧本里没有的不要编。`
        : `最多 ${MAX_EXTRACT_ITEMS} 条；剧本里没有的不要编。`,
    '',
    '剧本：',
    script.trim(),
  ].join('\n')
}

/** 从模型输出里取出 JSON 数组（容忍代码块围栏与前后废话）。 */
function readJsonArray(raw: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)
  const text = (fenced?.[1] ?? raw).trim()
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start === -1 || end <= start) {
    // 带上模型返回片段：限流空返回 / 格式跑偏 / 纯拒绝文本能一眼区分。
    const sample = text.slice(0, 120).replace(/\s+/gu, ' ')
    throw new Error(`模型返回的结构里没有条目${sample === '' ? '（返回为空）' : `：${sample}`}`)
  }
  const parsed: unknown = JSON.parse(text.slice(start, end + 1))
  return parsed
}

/** 一条候选是否可读：名字非空，说明允许缺失。 */
function readItem(entry: unknown): ExtractItem | undefined {
  if (typeof entry !== 'object' || entry === null) return undefined
  const record = entry as Record<string, unknown>
  const name = typeof record['name'] === 'string' ? record['name'].trim() : ''
  if (name === '') return undefined
  const note = typeof record['note'] === 'string'
    ? record['note'].trim()
    : typeof record['description'] === 'string' ? record['description'].trim() : ''
  return { name, note }
}

/**
 * 从提取说明里取出模型标注的原文证据：`原文「……」`。
 * 只要模型按提示词给了证据，就返回引号内的片段；否则 undefined。
 */
function evidenceOf(note: string): string | undefined {
  const match = /原文\s*[「『"“]([^」』"”]+)[」』"”]/u.exec(note)
  return match?.[1]?.trim() === '' ? undefined : match?.[1]?.trim()
}

/**
 * 分类纠偏：只过滤名称里带明确「非本类」标记的条目，宁可漏删也不误删。
 * 模型偶尔把兵器/地点塞进角色、把服饰塞进道具，这里做最后一道机械关口。
 *
 * 场景类的判定**不靠名字里有什么字**（封闭字表对新词/虚构地名天然低召回），
 * 而靠模型给出的原文证据：evidence 真实出现在剧本里就收，拿不出证据才丢。
 * 两人/道具若被模型误标成场景，通常给不出"在剧本里出现"的地点证据。
 *
 * @param script - 剧本原文；给了就做证据校验，不给时用保守线索兜底（兼容旧调用）。
 */
function belongsToCategory(item: ExtractItem, category: ExtractCategory | undefined, script?: string): boolean {
  if (category === undefined) return true
  const name = item.name
  // 角色类：带这些器物/场所后缀的，一定是模型串类
  if (category === 'role' && /剑鞘|金鞭|鞭$|字条|灯笼|石屋|岛屿|府$|厅$|街$|大道$|与行装|服饰$/u.test(name)) return false
  // 纯方位词（「左上」「上」「墙边」）不是角色
  if (category === 'role' && /^(?:左|右|中|上|下|前|后|旁|边|内|外|墙边|地上|空中)+$/u.test(name)) return false
  // 道具类：带服饰后缀的归服装，带场所后缀的归场景
  if (category === 'prop' && /(?:官袍|夜行装|行装|服饰|袍$|衣$|冠$|靴$)/u.test(name)) return false
  if (category === 'prop' && /(?:石屋|岛屿|府$|厅$|街$|大道$)/u.test(name)) return false
  if (category === 'scene') {
    // 第一道：明确不是场景的（与命名风格无关，通用）——人物动作说明、纯方位词、道具/服装名。
    if (/(?:说道|问道|回答|拿起|手持|拔出|握着|递给|挥动|穿着|身披|佩戴)/u.test(item.note)) return false
    if (/^(?:左|右|中|上|下|前|后|旁|边|内|外|顶|底)(?:上|下|侧|面|方|边)?$/u.test(name)) return false
    if (/(?:剑鞘|金鞭|官袍|夜行装|行装|服饰|金箍棒|包裹|诗帖)$/u.test(name)) return false
    const evidence = evidenceOf(item.note)
    if (script !== undefined && script !== '') {
      // 第二道：剧本证据。场景名出现在剧本里就收（模型抽的地点一般出自原文）；
      // 名字没有时，看模型标注的「原文「...」」有没有一段落在剧本里（容忍它改写句子）。
      const compact = script.replace(/\s+/gu, '')
      const nameInScript = name.length >= 2 && compact.includes(name.replace(/\s+/gu, ''))
      let accepted = nameInScript
      if (!accepted && evidence !== undefined && evidence.length >= 4) {
        const ev = evidence.replace(/\s+/gu, '')
        const probe = ev.slice(0, Math.min(6, ev.length))
        accepted = probe.length >= 4 && compact.includes(probe)
      }
      if (!accepted) return false
    } else if (evidence === undefined) {
      // 无剧本（旧调用/单测）：回退到名字+说明的保守线索，不靠完整字表。
      if (/^(?:左|右|中|上|下|前|后|旁|边|内|外|顶|底)(?:上|下|侧|面|方|边)?$/u.test(name)) return false
      if (/(?:剑鞘|金鞭|官袍|夜行装|行装|服饰|金箍棒|包裹|诗帖)$/u.test(name)) return false
      if (/(?:说道|问道|回答|拿起|手持|拔出|握着|递给|挥动|穿着|身披|佩戴)/u.test(item.note)) return false
      // 说明里完全没有场景语义（内景/外景/光线/氛围/陈设/地点/位于…）且名字也无地点特征 → 不当场景
      const placeCue = /(?:屋|岛|府|厅|街|殿|院|楼|亭|桥|路|巷|山|门|营|店|寺|庙|城|村|镇|场|阁|台|园|苑|居|室|房|关|监|厩|宫|驾驶舱|会议室|房间|走廊|广场|车站|机场|码头)/u.test(name)
        || /(?:原文|场景|地点|内景|外景|空间|氛围|光线|陈设|镜头角度|位于|坐落|来到|抵达)/u.test(item.note)
      if (!placeCue) return false
    }
  }
  // 服装类：模型偶尔把「主要人物表」「时间与地点节奏」这类分组标题当服装返回，
  // 这些不是具体一套衣服，过滤掉（配合提取重试有机会拿到真正的服装清单）。
  if (category === 'costume' && /(?:表$|清单$|节奏$|说明$|规划$|设定$|一览$|列表$)/u.test(name)) return false
  return true
}

/**
 * 场景名归一：统一间隔符与空白，用于去重（「花果山·山巅」与「花果山山巅」算同一处）。
 * 只做保守归一，不改字、不合并嵌套地点（「五行山」与「五行山下」仍是两处）。
 */
export function sceneKey(name: string): string {
  return name.normalize('NFKC').replace(/[\s·・\-—_]/gu, '').trim()
}

/**
 * 解析提取结果：去空名、按名称去重、过滤明显串类、截断到上限。
 * @param raw - 模型输出原文。
 * @param category - 当前提取分区；给了就过滤明显不属于该类的条目。
 * @param script - 剧本原文；场景类据此校验模型给的原文证据是否真实存在（通用判据，不靠名字字表）。
 * @returns 可入库的条目（至少一条）。
 * @throws {Error} 输出里没有 JSON 数组，或解析后没有可用条目时。
 */
export function parseExtractItems(raw: string, category?: ExtractCategory, script?: string): ExtractItem[] {
  const parsed = readJsonArray(raw)
  if (!Array.isArray(parsed)) throw new Error('模型返回的结构里没有条目')
  const seen = new Set<string>()
  const items: ExtractItem[] = []
  for (const entry of parsed) {
    const item = readItem(entry)
    const key = category === 'scene' ? sceneKey(item?.name ?? '') : item?.name ?? ''
    if (item === undefined || seen.has(key) || !belongsToCategory(item, category, script)) continue
    seen.add(key)
    items.push(item)
    if (items.length >= MAX_EXTRACT_ITEMS) break
  }
  if (items.length === 0) throw new Error('模型没有返回可用的条目')
  return items
}
