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
  scene: '只提取剧本里出现的场景与地点（房屋、街道、岛屿、房间等空间场所）。同一地点的不同时间算同一条；说明写时间、光线、氛围、陈设与可用的镜头角度。严禁把人物、道具、服装放进本类。',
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
 * 分类纠偏：只过滤名称里带明确「非本类」标记的条目，宁可漏删也不误删。
 * 模型偶尔把兵器/地点塞进角色、把服饰塞进道具，这里做最后一道机械关口。
 */
function belongsToCategory(item: ExtractItem, category: ExtractCategory | undefined): boolean {
  if (category === undefined) return true
  const name = item.name
  // 角色类：带这些器物/场所后缀的，一定是模型串类
  if (category === 'role' && /剑鞘|金鞭|鞭$|字条|灯笼|石屋|岛屿|府$|厅$|街$|大道$|与行装|服饰$/u.test(name)) return false
  // 纯方位词（「左上」「上」「墙边」）不是角色
  if (category === 'role' && /^(?:左|右|中|上|下|前|后|旁|边|内|外|墙边|地上|空中)+$/u.test(name)) return false
  // 道具类：带服饰后缀的归服装，带场所后缀的归场景
  if (category === 'prop' && /(?:官袍|夜行装|行装|服饰|袍$|衣$|冠$|靴$)/u.test(name)) return false
  if (category === 'prop' && /(?:石屋|岛屿|府$|厅$|街$|大道$)/u.test(name)) return false
  // 场景类用白名单：名称必须带明确地点特征才收，避免人名/道具混进来
  if (category === 'scene' && !/(?:屋|岛|府|厅|街|殿|院|楼|亭|桥|路|巷|山|门|营|店|寺|庙|城|村|镇|场|阁|台|园|苑|居|室|房|关)/u.test(name)) return false
  // 服装类：模型偶尔把「主要人物表」「时间与地点节奏」这类分组标题当服装返回，
  // 这些不是具体一套衣服，过滤掉（配合提取重试有机会拿到真正的服装清单）。
  if (category === 'costume' && /(?:表$|清单$|节奏$|说明$|规划$|设定$|一览$|列表$)/u.test(name)) return false
  return true
}

/**
 * 解析提取结果：去空名、按名称去重、过滤明显串类、截断到上限。
 * @param raw - 模型输出原文。
 * @param category - 当前提取分区；给了就过滤明显不属于该类的条目。
 * @returns 可入库的条目（至少一条）。
 * @throws {Error} 输出里没有 JSON 数组，或解析后没有可用条目时。
 */
export function parseExtractItems(raw: string, category?: ExtractCategory): ExtractItem[] {
  const parsed = readJsonArray(raw)
  if (!Array.isArray(parsed)) throw new Error('模型返回的结构里没有条目')
  const seen = new Set<string>()
  const items: ExtractItem[] = []
  for (const entry of parsed) {
    const item = readItem(entry)
    if (item === undefined || seen.has(item.name) || !belongsToCategory(item, category)) continue
    seen.add(item.name)
    items.push(item)
    if (items.length >= MAX_EXTRACT_ITEMS) break
  }
  if (items.length === 0) throw new Error('模型没有返回可用的条目')
  return items
}
