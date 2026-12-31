/**
 * 剧本 → 集 → 分段 → 分镜：整棵结构的生成草案（`B-22`）。
 *
 * 两个来源，产出同一份 {@link EpisodePlanEpisode}：
 * - 选文本模型时由模型一次给出完整结构（每集剧本、每集分段、每段分镜）；
 * - 没有模型或模型失败时用规则切分剧本，保证"粘了剧本就能拆"。
 *
 * 本模块只有纯数据与解析，不碰网络与存储：模型调用在 `host/rpc.ts`，落库走
 * `WorkbenchStore`。解析容错（代码块围栏、缺字段、超量）在这里收口，宿主只处理
 * "能不能用"。
 *
 * 三个层级都按默认数生成：集号缺省交给宿主（从 0 递增），段/镜顺序恒为 1..n。
 *
 * @module dsh-image-video/workbench/episode-plan
 */
import {
  MAX_EPISODE_CARD_FIELD, MAX_EPISODE_TITLE_LENGTH, MAX_SCRIPT_LENGTH, MAX_SEGMENT_PROMPT_LENGTH, withGeneratedFinalPrompt,
  normalizeCharactersPresent, normalizeSceneHeading, normalizeScenesPresent,
  type EpisodePlanCard, type SceneHeading, type StageLayout,
} from './episodes.ts'
import { planStoryboard, type PlanResource } from './storyboard.ts'
import { sliceScriptByEpisodes } from './episode-slice.ts'

/** 一次生成的集数上限。 */
export const MAX_PLAN_EPISODES = 12

/**
 * 自动推算：每集剧本文字目标。
 *
 * 取一个"短剧一集"的量级：字数越多集数越多，直到撞上 {@link MAX_PLAN_EPISODES}。
 * 这只是**结构规模**的估算，不是时长口径；需要按时长控节奏时传
 * {@link EpisodePlanRequest.episodeTargetSec}，由「时长 ÷ 每镜秒数」反推镜数。
 * 真正决定集数下限的是 {@link SAFE_EPISODE_CHARS}（落库安全线）。
 */
export const AUTO_CHARS_PER_EPISODE = 8_000

/** 自动推算：每段文字目标（换算每集段数）。 */
const AUTO_CHARS_PER_SEGMENT = 1_200

/** 自动推算：每镜文字目标（换算每段分镜数）。 */
const AUTO_CHARS_PER_SHOT = 250

/**
 * 单集正文安全线：低于落库上限 {@link MAX_SCRIPT_LENGTH}，给句子拼接的标点留余量。
 * 任何分集方案都必须保证每集正文不超过它，否则会像之前 29 万字塞一集那样落库失败。
 */
export const SAFE_EPISODE_CHARS = Math.floor(MAX_SCRIPT_LENGTH * 0.9)

/** 单段提示词安全线：低于落库上限，给分段正文拼接留余量。 */
const SAFE_SEGMENT_CHARS = Math.floor(MAX_SEGMENT_PROMPT_LENGTH * 0.9)

/** 每集分段数上限。 */
export const MAX_PLAN_SEGMENTS = 20

/** 每段分镜数上限。 */
export const MAX_PLAN_SHOTS = 20

/** 集数缺省：新剧本先落一集，用户再按需加集。 */
export const DEFAULT_PLAN_EPISODES = 1

/** 每集分段数缺省。 */
export const DEFAULT_PLAN_SEGMENTS = 3

/** 每段分镜数缺省。 */
export const DEFAULT_PLAN_SHOTS = 4

/**
 * 一段分镜对应的镜头时长缺省（秒）。
 *
 * 短剧单镜常见 2–5 秒（一集 1–3 分钟、约 15–30 镜），所以预设取 4 秒，
 * 不再用长片式的 6 秒；用户仍可手动改成 2–15 秒之间的任何值。
 */
export const DEFAULT_PLAN_SHOT_SEC = 4

/**
 * AI 规划单镜时长的允许区间（秒）。上限 15 是可控的短剧节奏，
 * 且远低于逐秒帧上限 30 条（episodes.ts 的 MAX_SHOT_FRAMES），不会落库失败。
 */
export const MIN_AI_SHOT_SEC = 2
export const MAX_AI_SHOT_SEC = 15

/** 单集目标时长区间（秒）：短剧一集通常 1–3 分钟，留到 30–300 秒容错。 */
export const MIN_EPISODE_TARGET_SEC = 30
export const MAX_EPISODE_TARGET_SEC = 300

/** 单集目标时长预设（秒）：1 分钟 / 1 分半 / 2 分钟。 */
export const EPISODE_TARGET_SEC_PRESETS: readonly number[] = [60, 90, 120]

/** 一镜认领的节拍：动作或台词，以及它占用的秒数。 */
export interface EpisodePlanBeat {
  readonly kind: 'action' | 'dialogue'
  readonly text: string
  readonly sec: number
}

/**
 * 把结构化站位拼成两段文本：站位（blocking）与走位（trajectory）。
 * 固定模板、缺项即空，同一份数据每次拼出的句子逐字节一致。
 * @param stage - 模型给的结构化站位；undefined 时返回空串，老数据逐字节不变。
 * @returns `{blocking, trajectory}`，两者都可能为空字符串。
 */
export function composeStageText(stage: StageLayout | undefined): { readonly blocking: string; readonly trajectory: string } {
  if (stage === undefined) return { blocking: '', trajectory: '' }
  const part = (value: string | undefined): string => value?.trim() ?? ''
  const where = [part(stage.anchor), part(stage.side)].filter(text => text !== '').join('的')
  const posture = part(stage.posture)
  const facing = part(stage.facing)
  const blocking = [
    where === '' ? '' : posture === '' ? `位于${where}` : `${posture}在${where}`,
    facing === '' ? '' : facing,
  ].filter(text => text !== '').join('，')
  return { blocking, trajectory: part(stage.move) }
}

/** 一镜草案。 */
export interface EpisodePlanShot {
  readonly shot: string
  readonly imagePrompt: string
  readonly videoPrompt: string
  readonly durationSec: number
  /** 模型给的节拍；合法才采纳，否则忽略并保留 durationSec。 */
  readonly beats?: readonly EpisodePlanBeat[]
  /** 分镜表结构化字段：模型/规则给了才写，最终提示词交给工作流节点。 */
  readonly shotSize?: string
  readonly lighting?: string
  /** 说话人（对白结构化）：与 dialogue 配套；旧数据没有该字段。 */
  readonly speaker?: string
  readonly dialogue?: string
  readonly sound?: string
  readonly camera?: string
  /** 站位：角色位置 / 朝向 / 关系；模型给了 stage 时由程序拼出。 */
  readonly blocking?: string
  /** 走位：镜内移动路径；由 stage.move 拼出，用户手改优先。 */
  readonly trajectory?: string
  /** 结构化站位源数据：落库后保留，供用户再编辑时参考；老数据没有该字段。 */
  readonly stage?: StageLayout
  readonly finalPrompt?: string
  /** 转场：切/淡入淡出/叠化等。 */
  readonly transition?: string
  /** 场景性质：内景 / 外景 / 内外景。 */
  readonly setting?: string
  /** 时间：日 / 夜 / 黄昏 / 黎明。 */
  readonly time?: string
}

/** 一段草案。 */
export interface EpisodePlanSegment {
  readonly promptText: string
  readonly durationSec: number
  /** 场次标头：内外景 / 地点 / 日夜；镜头继承，不逐镜重复。 */
  readonly sceneHeading?: SceneHeading
  /** 本场出场角色名。 */
  readonly charactersPresent?: readonly string[]
  /** 本场引用到的已登记场景标准名（从富化场景清单封闭选择）。 */
  readonly scenesPresent?: readonly string[]
  readonly shots: readonly EpisodePlanShot[]
}

/** 一集草案；集号由宿主按下一个默认号分配，模型不决定编号。 */
export interface EpisodePlanEpisode {
  readonly title: string
  readonly script: string
  readonly segments: readonly EpisodePlanSegment[]
  /** 本集钩子：让观众追下一集的问题；编剧骨架字段。 */
  readonly hook?: string
  /** 本集核心冲突：推着人物做抉择的矛盾；编剧骨架字段。 */
  readonly conflict?: string
  /** 本集爽点回收：setup 的兑现；编剧骨架字段。 */
  readonly payoff?: string
  /** 分集表卡片：模型直接给了才写；与顶层三项互相同步（顶层优先）。 */
  readonly card?: EpisodePlanCard
}

/** 分集表里的梗概上限：一步只写一句话，超了按上限截断（模型常啰嗦）。 */
export const MAX_OUTLINE_LOGLINE = 80

/** 规则切分时的集标题上限。 */
const MAX_OUTLINE_TITLE = 24

/** 步一产物：分集表的一行（标题 + 卡片），不落库，界面改完再逐集展开。 */
export interface EpisodeOutlineItem {
  readonly title: string
  readonly card: EpisodePlanCard
}

/** 生成请求：剧本与一句话创意二选一（都为空时模型无从下笔）。 */
export interface EpisodePlanRequest {
  /** 已写好的剧本；给了就直接用它拆分。 */
  readonly script: string
  /** 一句话创意：剧本为空时由模型先写剧本。 */
  readonly brief: string
  readonly episodes: number
  readonly segments: number
  readonly shots: number
  /** 每镜时长（秒）：手动指定时作为上限参考，未指定时由 AI 按剧情决定。 */
  readonly shotDurationSec: number
  /**
   * 单集目标时长（秒）：给了就按「时长 ÷ 每镜秒数」反推镜数，
   * 并要求本集合计镜头时长贴近它（±10%）。缺省表示不按时长约束。
   */
  readonly episodeTargetSec?: number
  /** 用户是否显式指定了三级数量与每镜时长；为 true 时 AI 规划不得覆盖。 */
  readonly manualOverride?: boolean
  /** 自动模式下的集数下限（字数安全线）：AI 可以更多，不能更少。 */
  readonly minEpisodes?: number
}

/** 整数夹取。 */
function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}

/**
 * 单集目标时长收敛到合法区间；没给 / 非正数 / 非数字一律视为「不按时长约束」。
 * @param value - 原始秒数。
 * @returns 合法的目标秒数；无效时 undefined。
 */
export function normalizeEpisodeTargetSec(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return undefined
  return clampInt(value, MIN_EPISODE_TARGET_SEC, MAX_EPISODE_TARGET_SEC)
}

/**
 * 单集目标时长 → 每段镜数（「时长 ÷ 每镜秒数」反推全集镜数，再按段数均摊）。
 *
 * 这是短剧的量级口径：一集 90 秒、每镜 4 秒 ≈ 22 镜，分 3 段即每段 7–8 镜；
 * 不再用「字数 ÷ 12」那种拍脑袋的换算，避免 120 字段落被判成 60 秒。
 *
 * @param targetSec - 单集目标时长（秒，未归一化）。
 * @param shotSec - 每镜时长（秒）。
 * @param segments - 每集段数。
 * @returns 每段镜数（1..MAX_PLAN_SHOTS）。
 */
export function shotsForEpisodeTarget(targetSec: number, shotSec: number, segments: number): number {
  const target = normalizeEpisodeTargetSec(targetSec) ?? MIN_EPISODE_TARGET_SEC
  const perShot = clampInt(shotSec, MIN_AI_SHOT_SEC, MAX_AI_SHOT_SEC)
  const segs = clampInt(segments, 1, MAX_PLAN_SEGMENTS)
  const totalShots = Math.max(1, Math.round(target / perShot))
  return clampInt(Math.round(totalShots / segs), 1, MAX_PLAN_SHOTS)
}

/** 请求里的三级数量收敛到合法区间。 */
function countsOf(request: EpisodePlanRequest): { episodes: number, segments: number, shots: number } {
  const episodes = clampInt(request.episodes, 1, MAX_PLAN_EPISODES)
  const segments = clampInt(request.segments, 1, MAX_PLAN_SEGMENTS)
  // 给了单集目标时长且没有手填镜数时，镜数由「时长 ÷ 每镜秒数」反推：
  // 用户表达的是「这一集多长」，不该再被字数额外放大。
  const target = normalizeEpisodeTargetSec(request.episodeTargetSec)
  const shots = target !== undefined && request.manualOverride !== true
    ? shotsForEpisodeTarget(target, request.shotDurationSec, segments)
    : clampInt(request.shots, 1, MAX_PLAN_SHOTS)
  return { episodes, segments, shots }
}

/**
 * 按剧本文字长度推算三级数量（"自动"的确定性实现，不依赖文本模型）。
 *
 * 核心保证：先把正文按安全线切成足够的集——`ceil(字数 / 安全线)`，
 * 这样每集正文都不会超过落库上限，长剧本不再是"0 集失败"；集数目标量级再按
 * {@link AUTO_CHARS_PER_EPISODE} 细化，最后都夹到产品上限内。
 * 每集字数再推算段数，每段字数推算分镜数，让读者拿到的是有内容的层级结构。
 *
 * @param script - 剧本文字（空串时给出最小结构 1 集 / 3 段 / 4 镜）。
 * @returns 集 / 每集段 / 每段镜三级数量。
 */
export function autoCountsForScript(script: string): { episodes: number, segments: number, shots: number } {
  const chars = script.trim().length
  if (chars === 0) {
    return { episodes: DEFAULT_PLAN_EPISODES, segments: DEFAULT_PLAN_SEGMENTS, shots: DEFAULT_PLAN_SHOTS }
  }
  // 安全集数优先：即便用户没选模型，长剧本也一定拆得开、落得进去。
  const safeEpisodes = Math.ceil(chars / SAFE_EPISODE_CHARS)
  const episodes = clampInt(
    Math.max(safeEpisodes, Math.ceil(chars / AUTO_CHARS_PER_EPISODE)),
    1,
    MAX_PLAN_EPISODES,
  )
  const charsPerEpisode = Math.ceil(chars / episodes)
  // 段 / 镜取"字数推算"与缺省值的较大者：短剧本文字少时保持 3 段 4 镜的缺省结构，
  // 长剧本才随字数增长（仍受各自上限约束）。
  const segments = clampInt(
    Math.max(DEFAULT_PLAN_SEGMENTS, Math.ceil(charsPerEpisode / AUTO_CHARS_PER_SEGMENT)),
    1, MAX_PLAN_SEGMENTS,
  )
  const charsPerSegment = Math.ceil(charsPerEpisode / segments)
  const shots = clampInt(
    Math.max(DEFAULT_PLAN_SHOTS, Math.ceil(charsPerSegment / AUTO_CHARS_PER_SHOT)),
    1, MAX_PLAN_SHOTS,
  )
  return { episodes, segments, shots }
}

/**
 * 单镜时长规则：三档口径（没给目标时长时的自动 / 手动，以及给了单集目标时长）。
 *
 * 给了 `episodeTargetSec` 时，约束从「每镜几秒」改成「全集合计多长」：
 * 这是短剧的实际交付口径，也顺手治掉「段时长 60 秒被均摊成 15 秒/镜」的假象。
 * @param request - 生成请求。
 * @param counts - 已收敛的三级数量（用于估算平均镜长）。
 * @returns 提示词里的一行规则。
 */
function durationRuleOf(
  request: EpisodePlanRequest,
  counts: { readonly segments: number, readonly shots: number },
): string {
  const manualSec = clampInt(request.shotDurationSec, MIN_AI_SHOT_SEC, MAX_AI_SHOT_SEC)
  const target = normalizeEpisodeTargetSec(request.episodeTargetSec)
  if (target === undefined) {
    return request.manualOverride === true
      ? `每个分镜的 durationSec 一律为 ${manualSec}。`
      : `每个分镜给一个 durationSec（整数秒，${MIN_AI_SHOT_SEC}-${MAX_AI_SHOT_SEC}）：按动作多少与对白长短决定，简单特写可短、复杂动作可长，不要所有镜头都一样；长镜头请拆成几个连续短镜，不要给超过 ${MAX_AI_SHOT_SEC} 秒的单个镜头。`
  }
  const estimated = Math.max(1, counts.shots * counts.segments)
  const avg = clampInt(target / estimated, MIN_AI_SHOT_SEC, MAX_AI_SHOT_SEC)
  return `本集目标时长 ${target} 秒（估算，未拍摄 / 未实测）：全部分镜的 durationSec 之和要接近 ${target} 秒（偏差不超过 10%）；合计约 ${estimated} 个分镜（每段约 ${counts.shots} 个）、平均每镜约 ${avg} 秒，每个分镜仍须在 ${MIN_AI_SHOT_SEC}-${MAX_AI_SHOT_SEC} 秒之间，按动作与对白长短错落，不要全一样。`
}

/**
 * 生成模型提示词。
 *
 * 数量与每镜时长默认交给模型按剧情判断（给区间防失控）；用户显式指定时改为硬性要求。
 * @param request - 剧本 / 创意与三级数量。
 * @returns 系统提示词。
 */
/**
 * 角色外貌口径（提示词层）：只锁「脸型五官 + 年龄感 + 毛色/发色」三项，其余放开。
 * 生成模型没有跨镜记忆，同一角色在每个出现的镜头里必须逐字重复这三项；
 * 服饰、配色、瞳色、额纹、神态、体型、妆容、发型随剧情与身份自由变化，不锁。
 */
const ROLE_LOCK_RULE = '角色描述要求（关键）：imagePrompt 只写可见画面与动作，严禁自行描写任何外貌——不许写五官、脸型、年龄、毛色 / 发色、体型、神态，也不许用「一名三十岁男子」「英武青年」这类不带角色名的代称。凡出场角色一律直接写出剧本里的角色名（如「展昭」「白玉堂」），方便系统统一注入外貌；角色外貌与跨集一致性由系统在落库时统一注入，不需要、也不允许你在画面里复述。严禁出现「角色名锁定：……」「角色名：方脸剑眉……」这类元标签，或把外貌 / 年龄 / 毛色逐条罗列成独立清单、独立分句；服饰、配色、装扮可按剧情自由描写，但不要写进外貌清单。'

/** 剧情覆盖与道具口径（提示词层）：逐段落到可见画面，不造念白镜头，道具按剧情阶段出现。 */
const STORY_COVERAGE_RULE = '剧情覆盖要求（关键）：原文每一段都要拆成具体可见的镜头——写清场景、人物动作、出场角色与光线，严禁把剧本原文或金句直接贴进 imagePrompt（不许出现「画面呈现剧本关键情节：……」「镜头交代：……」这类念白式假镜头）；结尾诗句、留字、劝降、结局同样要落到真实画面。关键道具与装扮按剧情阶段首次出现，不许提前套用（例如剧本后文才戴上的箍 / 冠 / 兵器，前文镜头不得出现）。'

export function buildEpisodePlanPrompt(
  request: EpisodePlanRequest,
  skillPrompt?: string,
  highlightsRule?: string,
  roleCardsText?: string,
): string {
  const counts = countsOf(request)
  const { episodes, segments, shots } = counts
  const source = request.script.trim() === ''
    ? `一句话创意：${request.brief.trim()}`
    : `已有剧本（原文逐字保留，只做分层，禁止改写 / 压缩 / 补写）：\n${request.script.trim()}`
  // 手动模式：照填；自动模式：让模型按剧情定，但给出防失控的区间。
  const episodeFloor = clampInt(request.minEpisodes ?? 1, 1, MAX_PLAN_EPISODES)
  const countRule = request.manualOverride === true
    ? `严格按要求：共 ${episodes} 集；每集 ${segments} 段；每段 ${shots} 个分镜。`
    : `按剧情节奏自行决定集数（${episodeFloor}-${MAX_PLAN_EPISODES}，不要少于 ${episodeFloor}，这是长剧本的落库安全线）、每集段数（1-${MAX_PLAN_SEGMENTS}）、每段分镜数（1-${MAX_PLAN_SHOTS}，通常 2–6 个较自然）；不要一律等分。`
  const durationRule = durationRuleOf(request, counts)
  return [
    '你是短剧的编剧兼分镜师。把素材整理成可以直接开拍的层级结构：集 → 分段 → 分镜。',
    ...skillPrompt === undefined || skillPrompt.trim() === '' ? [] : [`制作技能规则（优先遵守）：\n${skillPrompt.trim()}`],
    ...roleCardsText === undefined || roleCardsText.trim() === '' ? [] : [roleCardsText.trim()],
    ...highlightsRule === undefined || highlightsRule.trim() === '' ? [] : [highlightsRule],
    countRule,
    '不要输出 script 字段：本集正文由系统直接用输入原文填入，你只管分段与分镜。按剧情顺序把原文拆成分段；每个分段用 1–3 句可直接生图的画面描述。',
    '每集还要给出编剧骨架：hook（让人想看下一集的问题）、conflict（本集核心矛盾）、payoff（本集兑现的爽点）。三者都要具体到事，不写空话。',
    '可选：每集再给一张分集表 card（logline 一句话梗概、goal 本集目标、conflict 核心矛盾、payoff 爽点兑现、hook 集尾钩子、paywall 是否付费卡点集）。给了 card 就必须有非空 logline（不超过 40 字），paywall 是布尔值；没有就不给 card，不要编造。',
    '每个分镜写一行镜头描述，以及画面提示词与视频提示词；画面提示词只写可见画面，视频提示词只写运动与连续性。',
    ROLE_LOCK_RULE,
    STORY_COVERAGE_RULE,
    durationRule,
    '每个分镜必须逐镜给出以下字段，缺一不可（这是硬要求，不是可选建议）：beats（该镜认领的连续节拍：每条写 kind 为 action 或 dialogue、text 为内容、sec 为秒数）、shotSize（景别）、lighting（光照氛围）、speaker（说话人：角色名或「旁白」）、dialogue（只说这一句台词，不带「名字：」前缀）、sound（音效）、camera（运镜）、stage（站位布局，对象：anchor 站在哪件剧本里出现的物件旁、side 该物件的哪一侧、posture 坐/站/靠、facing 面朝谁或哪、move 镜内怎么走；一律按场景方位写，不写画面左/右——机位一换左右就翻；剧本没写就整个 stage 不给，不要编造物件）、transition（转场：切/淡入/淡出/叠化）、setting（内景/外景/内外景）、time（日/夜/黄昏/黎明）、finalPrompt（可直接送生图/生视频的最终提示词）；字段确实无内容时给空数组或空字符串，但键必须出现——不要省略整个字段，否则该镜会被丢弃。',
    '站位只写场景相对方位：用剧本里真出现的物件当锚点（如「长桌」「门口」）、写朝向谁；不要写「画面左侧」「前景」这类机位相关的词。',
    '对白驱动拆镜：台词一句话一个镜头；两人对话用正反打——过肩镜头与反应镜头交替（谁说话给谁近景，听的人给反应），不要一镜塞多句台词。',
    '事实链（不可越界）：分段与分镜只是给输入剧本分层，不改写、不压缩、不补写剧情；角色与场景只能沿用输入中出现的名字，不凭记忆新增。正文无需你复述，由系统用原文填入。',
    'beats 的 sec 之和必须等于该镜 durationSec；台词节拍的秒数不得长于镜头；同一段内各镜时长不要全部相同。',
    '集标题取剧情要点（不要写“第几集”前缀）；集号不给。',
    '只输出 JSON，不要 Markdown 代码块与任何前后缀文字。字符串里的台词只用中文引号「」或‘’，不要用英文双引号，避免破坏 JSON。格式：',
    '{"episodes":[{"title":"标题","hook":"下一集的悬念问题","conflict":"核心矛盾","payoff":"爽点兑现","card":{"logline":"一句话梗概","goal":"本集目标","conflict":"核心矛盾","payoff":"爽点兑现","hook":"集尾钩子","paywall":false},"segments":[{"promptText":"分段画面描述","sceneHeading":{"intExt":"int","location":"家宴厅","timeOfDay":"night"},"charactersPresent":["假女婿","真千金"],"scenesPresent":["家宴厅"],"shots":[{"shot":"镜头描述","imagePrompt":"画面提示词","videoPrompt":"视频提示词","durationSec":5,"beats":[{"kind":"action","text":"推门而入","sec":2},{"kind":"dialogue","text":"你来了","sec":3}],"shotSize":"中景","lighting":"冷蓝月光","speaker":"林夏","dialogue":"你来了","sound":"雨声","camera":"缓慢推近","stage":{"anchor":"长桌","side":"靠门一侧","posture":"站","facing":"面朝假女婿","move":"从门口走向长桌"},"transition":"切","setting":"内景","time":"夜","finalPrompt":""}]}]}]}',
    source,
  ].join('\n')
}

/**
 * 补镜提示词：只针对「已生成分镜漏掉的剧情原文」补出真正的分镜，而不是把原文当画面。
 *
 * 上一版分镜只覆盖了剧本前半，或漏掉了结尾的关键事件（留诗、字条、劝降、结局等）。
 * 本提示词把漏掉的剧情原文单独交给模型，要求按同一套字段规格输出这些剧情的镜头，
 * 上层再把返回的 segments 合并进原分镜。输出仍走 `{"episodes":[{"segments":[...]}]}`，
 * 复用 `parseEpisodePlan` 的字段解析与最终提示词拼装，避免两套口径分叉。
 * @param gaps - 漏掉而未落镜的剧情原文（按正文顺序）。
 * @param fullScript - 本集完整剧本原文，供模型理解上下文与出场人物。
 * @param skillPrompt - 制作技能合成正文（可选）。
 * @param roleCardsText - 角色卡与外貌锁定表（可选）。
 * @returns 系统提示词。
 */
export function buildGapPatchPrompt(
  gaps: readonly string[],
  fullScript: string,
  skillPrompt?: string,
  roleCardsText?: string,
): string {
  const listed = gaps.map((gap, index) => `${index + 1}. ${gap}`).join('\n')
  return [
    '你是短剧的分镜师。此前生成的分镜漏掉了下面列出的剧情，请你**只针对这些漏掉的剧情**补出对应镜头。',
    ...skillPrompt === undefined || skillPrompt.trim() === '' ? [] : [`制作技能规则（优先遵守）：\n${skillPrompt.trim()}`],
    ...roleCardsText === undefined || roleCardsText.trim() === '' ? [] : [roleCardsText.trim()],
    '要求：',
    '- 每条漏掉的剧情都要落到具体可见的画面里：写清场景、人物动作、出场角色、光线与镜头；凡出场角色一律直接写角色名，严禁自行描写任何外貌 / 年龄 / 毛色，角色外貌由系统统一注入。',
    '- 严禁把剧情原文直接当成画面提示词或台词念白；要把它拆成可以真正生图 / 生视频的镜头描述。',
    '- 对白驱动拆镜：台词一句话一个镜头，只写这一句台词，不带「名字：」前缀。',
    '- 每个分镜必须逐镜给出 imagePrompt、videoPrompt、durationSec、shotSize、lighting、speaker、dialogue、sound、camera、transition、setting、time、finalPrompt；字段无内容给空数组或空字符串，但键必须出现。',
    '- 只输出 JSON，不要 Markdown 代码块与任何前后缀文字；字符串里的台词只用中文引号「」或‘’，不要用英文双引号。',
    '每个漏掉剧情对应一个分段，格式：',
    '{"episodes":[{"segments":[{"promptText":"分段画面描述","sceneHeading":{"intExt":"int","location":"具体地点","timeOfDay":"day|night"},"charactersPresent":["角色名"],"scenesPresent":["已登记场景名"],"shots":[{"shot":"镜头描述","imagePrompt":"画面提示词","videoPrompt":"视频提示词","durationSec":5,"dialogue":"","shotSize":"中景","lighting":"","speaker":"","sound":"","camera":"","transition":"切","setting":"内景","time":"夜","finalPrompt":""}]}]}]}',
    '本集完整剧本（供理解上下文与出场人物，不要重复已覆盖的部分）：',
    fullScript.trim(),
    '漏掉而未落镜的剧情（本次只为这些剧情补镜头）：',
    listed,
  ].join('\n')
}

/**
 * 步一提示词：只出分集表，不写正文、不分段、不分镜。
 *
 * 分集表输出短，模型才有力气把「卖什么 / 要什么 / 谁在挡 / 怎么反转 / 卡在哪」想清楚；
 * 逐集展开留给步二，避免一次输出整部剧时写成流水账。
 * @param request - 剧本 / 创意与集数目标。
 * @param skillPrompt - 制作技能合成正文（可选）。
 * @returns 系统提示词。
 */
export function buildOutlinePrompt(request: EpisodePlanRequest, skillPrompt?: string, roleCardsText?: string): string {
  const { episodes } = countsOf(request)
  const episodeFloor = clampInt(request.minEpisodes ?? 1, 1, MAX_PLAN_EPISODES)
  const countRule = request.manualOverride === true
    ? `严格按要求：共 ${episodes} 集。`
    : `按剧情转折切分集数（${episodeFloor}-${MAX_PLAN_EPISODES}，不要少于 ${episodeFloor}），不要一律等分。`
  const source = request.script.trim() === ''
    ? `一句话创意：${request.brief.trim()}`
    : `已有剧本（按原文划集，不要改写剧情）：\n${request.script.trim()}`
  return [
    '你是短剧的编剧兼策划。现在只出分集表：不写每集正文、不分段、不分镜。',
    ...skillPrompt === undefined || skillPrompt.trim() === '' ? [] : [`制作技能规则（优先遵守）：\n${skillPrompt.trim()}`],
    ...roleCardsText === undefined || roleCardsText.trim() === '' ? [] : [roleCardsText.trim()],
    countRule,
    '每集一个对象：title（剧情要点，不要写「第几集」前缀）与 card。',
    'card 六字段：logline（一句话梗概，不超过 40 字，必填）、goal（主角本集想得到什么）、conflict（谁 / 什么挡在前面）、payoff（本集兑现的爽点或反转）、hook（集尾钩子，写成卡在哪个动作或哪句话上）、paywall（是否付费卡点集，布尔值）。goal / conflict / payoff / hook 都具体到事，不写空话；确实想不出就留空字符串。',
    '只输出 JSON，不要 Markdown 代码块与任何前后缀文字。字符串里的台词只用中文引号「」或‘’，不要用英文双引号，避免破坏 JSON。格式：',
    '{"episodes":[{"title":"标题","card":{"logline":"一句话梗概","goal":"本集目标","conflict":"核心矛盾","payoff":"爽点兑现","hook":"集尾钩子","paywall":false}}]}',
    source,
  ].join('\n')
}

/**
 * 步二提示词：按已确认的分集表展开**这一集**（正文 + 分段 + 分镜）。
 *
 * 卡片值必须原样出现在提示词里：正文要完成目标、撞上矛盾、兑现爽点、落在钩子上，
 * 模型就不容易写成与分集表无关的流水账。顶层骨架与 `card` 要求给同一份值。
 * @param outline - 已确认的分集表一行。
 * @param request - 本集的段 / 镜数量与每镜时长。
 * @param skillPrompt - 制作技能合成正文（可选）。
 * @returns 系统提示词。
 */
export function buildEpisodeExpandPrompt(
  outline: EpisodeOutlineItem,
  request: EpisodePlanRequest,
  skillPrompt?: string,
  roleCardsText?: string,
): string {
  const counts = countsOf(request)
  const { segments, shots } = counts
  const countRule = request.manualOverride === true
    ? `严格按要求：只写这一集；每集 ${segments} 段；每段 ${shots} 个分镜。`
    : `按剧情需要把这一集拆成若干段（1-${MAX_PLAN_SEGMENTS}）与分镜（每段 1-${MAX_PLAN_SHOTS}，通常 2–6 个较自然），不要一律等分。`
  const durationRule = durationRuleOf(request, counts)
  const card = outline.card
  const cardLine = [
    `一句话梗概：${card.logline}`,
    ...card.goal === undefined ? [] : [`本集目标：${card.goal}`],
    ...card.conflict === undefined ? [] : [`核心矛盾：${card.conflict}`],
    ...card.payoff === undefined ? [] : [`爽点兑现：${card.payoff}`],
    ...card.hook === undefined ? [] : [`集尾钩子：${card.hook}`],
    `付费卡点集：${card.paywall === true ? '是' : '否'}`,
  ].join('；')
  const source = request.script.trim() === ''
    ? '没有给本集原稿：按分集表从零展开，出场人物与场景沿用分集表，不另起世界观。'
    : `本集原稿（按它整理，不要另起炉灶）：\n${request.script.trim()}`
  return [
    '你是短剧的编剧兼分镜师。按已经确认的分集表展开这一集，只写这一集，不要写别的集。',
    ...skillPrompt === undefined || skillPrompt.trim() === '' ? [] : [`制作技能规则（优先遵守）：\n${skillPrompt.trim()}`],
    ...roleCardsText === undefined || roleCardsText.trim() === '' ? [] : [roleCardsText.trim()],
    `本集分集表：${cardLine}。`,
    '正文必须完成「本集目标」、撞上「核心矛盾」、在结尾兑现「爽点兑现」，并以「集尾钩子」收尾（钩子写成卡在哪个动作或哪句话上）。',
    countRule,
    '不要输出 script 字段：正文由系统直接用输入原文填入。只需按剧情顺序把原文拆成分段；每个分段用 1–3 句可直接生图的画面描述。',
    '每个分段先给场次标头 sceneHeading：{"intExt":"int|ext|int-ext","location":"具体地点","timeOfDay":"day|night|dawn|dusk"}，以及 charactersPresent（本场出场角色名数组）和 scenesPresent（本场用到的已登记场景标准名数组，从上方场景清单里选、一字不差，清单里没有的不要编造；location 按剧情写具体地点即可，不用迁就清单名）；日夜与内外景属于场次，同一场的镜头不要逐镜重复写（镜头级 setting / time 可留空）。',
    '每个分镜写一行镜头描述，以及画面提示词与视频提示词；画面提示词只写可见画面，视频提示词只写运动与连续性。',
    ROLE_LOCK_RULE,
    STORY_COVERAGE_RULE,
    durationRule,
    '每个分镜必须逐镜给出以下字段，缺一不可（这是硬要求，不是可选建议）：beats（该镜认领的连续节拍：每条写 kind 为 action 或 dialogue、text 为内容、sec 为秒数）、shotSize（景别）、lighting（光照氛围）、speaker（说话人：角色名或「旁白」）、dialogue（只说这一句台词，不带「名字：」前缀）、sound（音效）、camera（运镜）、stage（站位布局，对象：anchor 站在哪件剧本里出现的物件旁、side 该物件的哪一侧、posture 坐/站/靠、facing 面朝谁或哪、move 镜内怎么走；一律按场景方位写，不写画面左/右——机位一换左右就翻；剧本没写就整个 stage 不给，不要编造物件）、transition（转场：切/淡入/淡出/叠化）、setting（内景/外景/内外景）、time（日/夜/黄昏/黎明）、finalPrompt（可直接送生图/生视频的最终提示词）；字段确实无内容时给空数组或空字符串，但键必须出现——不要省略整个字段，否则该镜会被丢弃。',
    '站位只写场景相对方位：用剧本里真出现的物件当锚点（如「长桌」「门口」）、写朝向谁；不要写「画面左侧」「前景」这类机位相关的词。',
    '对白驱动拆镜：台词一句话一个镜头；两人对话用正反打——过肩镜头与反应镜头交替（谁说话给谁近景，听的人给反应），不要一镜塞多句台词。',
    '事实链（不可越界）：分段与分镜只是给输入剧本分层，不改写、不压缩、不补写剧情；角色与场景只能沿用输入中出现的名字，不凭记忆新增。正文无需你复述，由系统用原文填入。',
    'beats 的 sec 之和必须等于该镜 durationSec；台词节拍的秒数不得长于镜头；同一段内各镜时长不要全部相同。',
    '输出一个 episodes 数组，里面只有一个对象；该对象同时给顶层 hook / conflict / payoff 与 card，两者值保持一致，card.logline 沿用分集表的一句话梗概。集标题取剧情要点（不要写「第几集」前缀），集号不给。',
    '只输出 JSON，不要 Markdown 代码块与任何前后缀文字。字符串里的台词只用中文引号「」或‘’，不要用英文双引号，避免破坏 JSON。格式：',
    '{"episodes":[{"title":"标题","hook":"集尾钩子","conflict":"核心矛盾","payoff":"爽点兑现","card":{"logline":"一句话梗概","goal":"本集目标","conflict":"核心矛盾","payoff":"爽点兑现","hook":"集尾钩子","paywall":false},"segments":[{"promptText":"分段画面描述","sceneHeading":{"intExt":"int","location":"家宴厅","timeOfDay":"night"},"charactersPresent":["假女婿","真千金"],"scenesPresent":["家宴厅"],"shots":[{"shot":"镜头描述","imagePrompt":"画面提示词","videoPrompt":"视频提示词","durationSec":5,"shotSize":"中景","lighting":"冷蓝月光","speaker":"林夏","dialogue":"你来了","sound":"雨声","camera":"缓慢推近","stage":{"anchor":"长桌","side":"靠门一侧","posture":"站","facing":"面朝假女婿","move":"从门口走向长桌"},"transition":"切","setting":"内景","time":"夜","finalPrompt":""}]}]}]}',
    source,
  ].join('\n')
}

/**
 * 修复 JSON 字符串值里未转义的英文双引号。
 * 模型常在台词里直接写 "他说" 这种裸引号，导致 JSON.parse 报
 * "Expected property name or '}'"。规则：字符串内部的 " 若其后不是结构字符
 * （, } ] : 空白 或结尾），就当作正文转义成 \"。
 */
function repairUnescapedQuotes(input: string): string {
  let inString = false
  let out = ''
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i] ?? ''
    if (!inString) {
      out += ch
      if (ch === '"') inString = true
      continue
    }
    if (ch === '\\') {
      const next = input[i + 1] ?? ''
      out += ch + next
      i += 1
      continue
    }
    if (ch === '"') {
      // 看引号后面（跳过空白）是不是结构字符，是则视为字符串正常结束
      let j = i + 1
      while (j < input.length && /\s/u.test(input[j] ?? '')) j += 1
      const next = input[j] ?? ''
      const isClosing = next === '' || ',}]'.includes(next) || next === ':'
      out += isClosing ? '"' : '\\"'
      if (isClosing) inString = false
      continue
    }
    out += ch
  }
  return out
}

/** 有界解析的安全上限：候选数与总扫描步数，防止畸形输出引发 O(n²) 内存/时间放大。 */
const MAX_JSON_CANDIDATES = 64
const MAX_JSON_SCAN_STEPS = 2_000_000

/**
 * 从每个 `{` 出发做一次括号平衡扫描，找到它真正匹配的 `}`，每个开括号至多产出一个候选。
 * 相比旧版「所有 `{` × 所有 `}` 两两组合」的 O(n²) 候选，这里是 O(n) 候选、
 * 且每个候选都括号平衡，天然跳过 JSON 末尾追加的解释文字；候选数与总扫描步数都有硬上限，
 * 畸形输出（大量不配对花括号）不会把宿主堆吃爆。
 */
function balancedObjectCandidates(raw: string): string[] {
  const out: string[] = []
  let steps = 0
  for (let start = raw.indexOf('{'); start >= 0; start = raw.indexOf('{', start + 1)) {
    if (out.length >= MAX_JSON_CANDIDATES || steps >= MAX_JSON_SCAN_STEPS) break
    let depth = 0
    let inString = false
    let escaped = false
    for (let i = start; i < raw.length && steps < MAX_JSON_SCAN_STEPS; i += 1) {
      steps += 1
      const ch = raw[i] ?? ''
      if (inString) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') inString = false
        continue
      }
      if (ch === '"') inString = true
      else if (ch === '{') depth += 1
      else if (ch === '}') {
        depth -= 1
        if (depth === 0) {
          out.push(raw.slice(start, i + 1))
          break
        }
      }
    }
  }
  return out
}

/**
 * 取第一个能解析的 JSON 对象。
 *
 * 模型输出常带三类噪声，逐层兜底：
 * 1. Markdown 代码块围栏；2. JSON 前后的说明文字；
 * 3. JSON 末尾被追加解释文字（"Unexpected non-whitespace character after JSON"）。
 * 做法是收集有界的 `{…}` 候选片段（代码块优先、整段其次、再按括号平衡逐个配对），
 * 逐个 JSON.parse 取第一个成功的——这样末尾多话不会毁掉整集，也不会因候选爆炸吃爆堆。
 */
function extractJson(raw: string): unknown {
  const candidates: string[] = []
  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(raw)
  if (fenced?.[1] !== undefined) candidates.push(fenced[1].trim())
  const first = raw.indexOf('{')
  const last = raw.lastIndexOf('}')
  if (first >= 0 && last > first) candidates.push(raw.slice(first, last + 1))
  candidates.push(...balancedObjectCandidates(raw))
  // 第二遍：对解析失败的候选，修复「字符串值里未转义的英文双引号」再试。
  // 模型写台词/诗句时常直接嵌 "…"，导致 Expected property name or '}' 错误。
  const repaired = candidates.map(repairUnescapedQuotes).filter(body => body !== '' && !candidates.includes(body))
  for (const body of [...candidates, ...repaired]) {
    if (body.trim() === '') continue
    try {
      return JSON.parse(body) as unknown
    } catch {
      // 试下一个候选片段
    }
  }
  throw new Error('模型没有返回可解析的 JSON 结构（没有返回 JSON 或格式损坏）')
}

/** 读一个字符串字段；非字符串按空串处理。 */
function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 读一个对象数组；非数组按空数组处理。 */
function readArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

/**
 * 读结构化站位：只接受对象的五个已知字符串字段，空串跳过。
 * 模型给了非法类型（字符串/数组）时当作没给，不废掉整镜。
 */
function readStage(value: unknown): StageLayout | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const stage: Record<string, string> = {}
  for (const key of ['anchor', 'side', 'posture', 'facing', 'move'] as const) {
    const text = readText(record[key])
    if (text !== '') stage[key] = text
  }
  return Object.keys(stage).length === 0 ? undefined : stage as StageLayout
}

/** 一组可选字符串字段：只收录模型真给了的，空串跳过。 */
function readOptionalFields(record: Record<string, unknown>, keys: readonly string[]): Record<string, string> {
  const result: Record<string, string> = {}
  for (const key of keys) {
    const value = readText(record[key])
    if (value !== '') result[key] = value
  }
  return result
}

/**
 * 读模型给的分集表卡片（宽松解析：卡片坏了只丢卡，不废掉整集）。
 *
 * 与顶层编剧骨架互相同步：`hook / conflict / payoff` 顶层优先、卡片兜底；
 * 没有非空 `logline` 就不算卡片（旧路径只给骨架时行为不变）。
 * 单字段超上限按上限截断，避免一个啰嗦字段毁掉整批结构。
 * @param value - 模型给的 `card` 原始值。
 * @param topLevel - 已解析的顶层 `hook / conflict / payoff`。
 * @returns 卡片；不合法或缺梗概时 undefined。
 */
function readPlanCard(value: unknown, topLevel: Readonly<Record<string, string>>): EpisodePlanCard | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const clip = (text: string): string => text.slice(0, MAX_EPISODE_CARD_FIELD)
  const logline = readText(record['logline'])
  if (logline === '') return undefined
  const card: { logline: string, goal?: string, conflict?: string, payoff?: string, hook?: string, paywall?: boolean } = {
    logline: clip(logline),
  }
  const goal = readText(record['goal'])
  if (goal !== '') card.goal = clip(goal)
  for (const field of ['conflict', 'payoff', 'hook'] as const) {
    const text = topLevel[field] ?? readText(record[field])
    if (text !== '') card[field] = clip(text)
  }
  if (record['paywall'] === true) card.paywall = true
  return card
}

/** 读一镜的节拍：kind/text/sec 都合法才收；任何一条坏掉就整镜忽略（回落 durationSec）。 */
function readBeats(value: unknown): readonly EpisodePlanBeat[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined
  const beats: EpisodePlanBeat[] = []
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null) return undefined
    const record = raw as { kind?: unknown, text?: unknown, sec?: unknown }
    if (record.kind !== 'action' && record.kind !== 'dialogue') return undefined
    const text = readText(record.text)
    if (text === '') return undefined
    if (typeof record.sec !== 'number' || !Number.isFinite(record.sec) || record.sec < 1 || !Number.isInteger(record.sec)) return undefined
    beats.push({ kind: record.kind, text, sec: record.sec })
  }
  return beats
}

/** 台词秒数下限：按 4.5 字/秒折算，至少 1 秒。 */
function dialogueSec(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4.5))
}

/**
 * 用节拍校验并修正一镜的时长与台词。
 * 合法节拍的秒数之和作为时长；台词（beats 或 dialogue 字段）装不下时加秒；
 * 任何一项越界或结构非法就整镜回落，不使用模型给的节拍。
 * @returns 时长与可用的节拍（非法时节拍为 undefined）
 */
function reconcileShotTiming(
  modelSec: number,
  beats: readonly EpisodePlanBeat[] | undefined,
  dialogue: string,
): { sec: number, beats?: readonly EpisodePlanBeat[] } {
  const bounded = Math.max(MIN_AI_SHOT_SEC, Math.min(MAX_AI_SHOT_SEC, modelSec))
  if (beats === undefined) {
    // 没有合法节拍：仅用 dialogue 字段做保守加秒，不改变时长来源。
    const needed = dialogue.trim() === '' ? 0 : dialogueSec(dialogue.trim())
    return { sec: Math.min(MAX_AI_SHOT_SEC, Math.max(bounded, needed)) }
  }
  // 台词节拍装不下时补足它的秒数；补足后若超出单镜上限，才整镜回落。
  const adjusted = beats.map(beat => beat.kind === 'dialogue'
    ? { ...beat, sec: Math.max(beat.sec, dialogueSec(beat.text)) }
    : beat)
  const sum = adjusted.reduce((total, beat) => total + beat.sec, 0)
  if (sum < MIN_AI_SHOT_SEC || sum > MAX_AI_SHOT_SEC) return { sec: bounded }
  // dialogue 字段若比所有台词节拍加起来还长，也视为装不下 → 回落
  if (dialogue.trim() !== '') {
    const dialogueTotal = dialogueSec(dialogue.trim())
    const beatTotal = adjusted.filter(beat => beat.kind === 'dialogue').reduce((total, beat) => total + beat.sec, 0)
    if (dialogueTotal > Math.max(beatTotal, sum)) return { sec: bounded }
  }
  return { sec: sum, beats: adjusted }
}

/** 一段内所有镜头秒数是否完全相同（两个及以下不算病）。 */
function allSameDuration(shots: readonly EpisodePlanShot[]): boolean {
  return shots.length > 2 && shots.every(shot => shot.durationSec === shots[0]!.durationSec)
}

/**
 * 治"均匀病"：在总秒数不变的前提下让各镜时长错落（6,5,7,6…）。
 * 只在时长全相同时调用；回落不改变任何内容之外的字段。
 */
function varyDurations(shots: readonly EpisodePlanShot[], fallback: number): readonly EpisodePlanShot[] {
  const total = shots.reduce((sum, shot) => sum + shot.durationSec, 0)
  const pattern = [fallback, fallback - 1, fallback + 1]
  let assigned = 0
  return shots.map((shot, index) => {
    if (index === shots.length - 1) return { ...shot, durationSec: total - assigned }
    const next = Math.max(MIN_AI_SHOT_SEC, Math.min(MAX_AI_SHOT_SEC, pattern[index % pattern.length]!))
    assigned += next
    return { ...shot, durationSec: next }
  })
}

/**
 * 读模型给的每镜时长：合法整数夹到 2-15 秒，漏写/非数字/超界一律回落到兜底值。
 * 手动模式下模型被要求逐镜照填兜底值，这里的结果自然等于手动值。
 */
function readShotDuration(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) return fallback
  if (value < MIN_AI_SHOT_SEC || value > MAX_AI_SHOT_SEC) return fallback
  return value
}

/**
 * 解析模型输出。
 *
 * 数量以模型给的结构为准，但逐级封顶：模型多给不会撑爆画布，少给就少拆。
 * 一集连剧本都没有时仍保留该集；一段没有提示词时丢弃；一镜两条提示词都空时丢弃。
 * @param raw - 模型原始输出。
 * @param request - 原始请求（用于补每镜时长与数量上限）。
 * @returns 至少一集、每集至少一段的结构。
 * @throws {Error} 没有 JSON、或解析不出任何可用集时。
 */
export function parseEpisodePlan(raw: string, request: EpisodePlanRequest): EpisodePlanEpisode[] {
  const parsed = extractJson(raw)
  const counts = countsOf(request)
  const { episodes: maxEpisodes, segments: maxSegments, shots: maxShots } = counts
  // 兜底时长：手动模式用手动值；给了单集目标时长就按「目标 ÷ 估算镜数」的均镜，
  // 保证模型漏写 durationSec 时整集合计仍贴着目标；其余用缺省值。
  const target = normalizeEpisodeTargetSec(request.episodeTargetSec)
  const fallbackSec = request.manualOverride === true
    ? clampInt(request.shotDurationSec, MIN_AI_SHOT_SEC, MAX_AI_SHOT_SEC)
    : target === undefined
      ? DEFAULT_PLAN_SHOT_SEC
      : clampInt(target / Math.max(1, counts.shots * counts.segments), MIN_AI_SHOT_SEC, MAX_AI_SHOT_SEC)
  const root = parsed as { episodes?: unknown }
  // 自动模式下模型可能少给集数；下限由字数安全线决定，不能让长剧本溢出落库上限。
  const episodeFloor = request.manualOverride === true ? 1 : clampInt(request.minEpisodes ?? 1, 1, maxEpisodes)
  const episodes = readArray(root.episodes)
    .slice(0, maxEpisodes)
    .map((episode): EpisodePlanEpisode | undefined => {
      const record = episode as { title?: unknown, script?: unknown, segments?: unknown }
      const script = readText(record.script)
      const segments = readArray(record.segments)
        .slice(0, maxSegments)
        .map((segment): EpisodePlanSegment | undefined => {
          const entry = segment as {
            promptText?: unknown, shots?: unknown, sceneHeading?: unknown, charactersPresent?: unknown, scenesPresent?: unknown,
          }
          const promptText = readText(entry.promptText)
          if (promptText === '') return undefined
          const sceneHeading = readPlanSceneHeading(entry.sceneHeading)
          const charactersPresent = readPlanCharacters(entry.charactersPresent)
          const scenesPresent = readPlanScenes(entry.scenesPresent)
          const shots = readArray(entry.shots)
            .slice(0, maxShots)
            .map((shot): EpisodePlanShot | undefined => {
              const draft = shot as { shot?: unknown, imagePrompt?: unknown, videoPrompt?: unknown, durationSec?: unknown, beats?: unknown }
              const imagePrompt = readText(draft.imagePrompt)
              const videoPrompt = readText(draft.videoPrompt)
              if (imagePrompt === '' && videoPrompt === '') return undefined
              const optional = readOptionalFields(draft as Record<string, unknown>, [
                'shotSize', 'lighting', 'speaker', 'dialogue', 'sound', 'camera', 'blocking', 'finalPrompt',
                'transition', 'setting', 'time',
              ])
              // 结构化站位：模型直接给的 blocking 优先（兼容旧口径），否则由 stage 程序拼句。
              const stage = readStage((draft as Record<string, unknown>).stage)
              const composed = composeStageText(stage)
              const blocking = optional.blocking ?? composed.blocking
              if (blocking !== '') optional.blocking = blocking
              if (composed.trajectory !== '') optional.trajectory = composed.trajectory
              const timing = reconcileShotTiming(
                readShotDuration(draft.durationSec, fallbackSec),
                readBeats(draft.beats),
                optional.dialogue ?? '',
              )
              // 场景性质（内/外景）、时间（日/夜）、转场是纯视觉信息，
              // 拼进画面提示词前缀，确保真正影响生图/生视频，而不只是留在字段里。
              const environment = [optional.setting, optional.time, optional.transition]
                .filter(value => value !== undefined && value !== '').join('，')
              const baseImage = imagePrompt === '' ? videoPrompt : imagePrompt
              const enrichedImage = environment === '' ? baseImage : `${environment}，${baseImage}`
              const finalDraft = withGeneratedFinalPrompt({
                shot: readText(draft.shot),
                imagePrompt: enrichedImage,
                videoPrompt: videoPrompt === '' ? imagePrompt : videoPrompt,
                durationSec: timing.sec,
                ...timing.beats === undefined ? {} : { beats: timing.beats },
                ...stage === undefined ? {} : { stage },
                ...optional,
                finalPrompt: optional.finalPrompt ?? '',
              })
              // 模型自带 finalPrompt 时上面不会重算，这里补一次环境前缀（幂等：已有就不重复加）
              const existing = finalDraft.finalPrompt ?? ''
              if (environment !== '' && !existing.startsWith(environment)) {
                return { ...finalDraft, finalPrompt: `${environment}，${existing === '' ? enrichedImage : existing}` }
              }
              return finalDraft
            })
            .filter((entry): entry is EpisodePlanShot => entry !== undefined)
          // 校验：自动模式下同一段内时长若全相同（模型偷懒的"均匀病"），改为确定性错落分配；
          // 手动模式是用户明确要求的等长，不打散。总秒数不变，段时长仍为各镜之和。
          const finalShots = request.manualOverride !== true && allSameDuration(shots)
            ? varyDurations(shots, fallbackSec) : shots
          // 段时长 = 各镜真实秒数之和；单镜 2-15 秒、每段最多 20 镜，理论上限 300 秒，
          // 但落库段时长上限为 60，这里夹到 60 并如实留痕（warnings 由调用层处理）。
          return {
            promptText,
            durationSec: Math.min(60, Math.max(1, finalShots.reduce((sum, shot) => sum + shot.durationSec, 0))),
            ...sceneHeading === undefined ? {} : { sceneHeading },
            ...charactersPresent === undefined ? {} : { charactersPresent },
            ...scenesPresent === undefined ? {} : { scenesPresent },
            shots: finalShots,
          }
        })
        .filter((entry): entry is EpisodePlanSegment => entry !== undefined)
      if (segments.length === 0) return undefined
      const skeleton = readOptionalFields(record as Record<string, unknown>, [
        'hook', 'conflict', 'payoff',
      ])
      const card = readPlanCard((record as Record<string, unknown>)['card'], skeleton)
      // 卡片与顶层骨架互相同步：卡片有、顶层缺 → 回填顶层（两条读路径结果一致）。
      if (card !== undefined) {
        for (const field of ['hook', 'conflict', 'payoff'] as const) {
          if (skeleton[field] === undefined && card[field] !== undefined) skeleton[field] = card[field]
        }
      }
      return {
        title: readText(record.title), script, segments,
        ...skeleton,
        ...card === undefined ? {} : { card },
      }
    })
    .filter((entry): entry is EpisodePlanEpisode => entry !== undefined)
  if (episodes.length === 0) throw new Error('模型返回的结构里没有可用的集 / 分段')
  // 自动模式下模型若少于字数安全线要求的集数，长剧本会落库失败；
  // 这里判为不可用，交给调用方回落规则拆分（规则拆分会先切足集数）。
  if (episodes.length < episodeFloor) {
    throw new Error(`模型只给了 ${episodes.length} 集，少于剧本长度所需的最少 ${episodeFloor} 集`)
  }
  return episodes
}

/**
 * 读步一卡片：宽松解析，坏字段只丢该字段，不废掉整张表。
 * @param value - 模型给的 `card` 原始值。
 * @returns 卡片；不是对象或缺梗概时 undefined。
 */
function readOutlineCard(value: unknown): EpisodePlanCard | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const logline = readText(record['logline']).slice(0, MAX_OUTLINE_LOGLINE)
  if (logline === '') return undefined
  const card: { logline: string, goal?: string, conflict?: string, payoff?: string, hook?: string, paywall?: boolean } = { logline }
  for (const field of ['goal', 'conflict', 'payoff', 'hook'] as const) {
    const text = readText(record[field]).slice(0, MAX_EPISODE_CARD_FIELD)
    if (text !== '') card[field] = text
  }
  if (record['paywall'] === true) card.paywall = true
  return card
}

/** 读分段的场次标头：宽松解析，非法只丢字段（不废整段）。 */
function readPlanSceneHeading(value: unknown): SceneHeading | undefined {
  try {
    return normalizeSceneHeading(value)
  } catch {
    return undefined
  }
}

/** 读分段的出场角色：宽松解析，非法只丢字段。 */
function readPlanCharacters(value: unknown): readonly string[] | undefined {
  try {
    return normalizeCharactersPresent(value)
  } catch {
    return undefined
  }
}

/** 读分段的场景引用：宽松解析，非法只丢字段，由落库按清单精确匹配。 */
function readPlanScenes(value: unknown): readonly string[] | undefined {
  try {
    return normalizeScenesPresent(value)
  } catch {
    return undefined
  }
}

/**
 * 解析步一模型输出：分集表（标题 + 卡片）。
 *
 * 容错口径与 `parseEpisodePlan` 一致（围栏 / 前后缀 / 超量截断），但这里**不解析正文**：
 * 缺 `title` 且缺 `logline` 的集丢弃；卡片字段非法只丢该字段。
 * @param raw - 模型原始输出。
 * @param maxEpisodes - 集数上限（超过截断，不报错）。
 * @returns 至少一行的分集表。
 * @throws {Error} 没有 JSON 或一行可用的集都没有时。
 */
export function parseEpisodeOutline(raw: string, maxEpisodes: number): readonly EpisodeOutlineItem[] {
  const parsed = extractJson(raw)
  const root = parsed as { episodes?: unknown }
  const cap = clampInt(maxEpisodes, 1, MAX_PLAN_EPISODES)
  const items = readArray(root.episodes)
    .slice(0, cap)
    .map((entry): EpisodeOutlineItem | undefined => {
      if (typeof entry !== 'object' || entry === null) return undefined
      const record = entry as Record<string, unknown>
      const title = readText(record['title']).slice(0, MAX_EPISODE_TITLE_LENGTH)
      const card = readOutlineCard(record['card'])
      // 缺 title 且缺梗概 → 这一行没有信息，丢弃；只有标题时用标题当梗概（不另编内容）。
      const logline = card?.logline ?? title.slice(0, MAX_OUTLINE_LOGLINE)
      if (logline === '') return undefined
      return { title, card: { ...card, logline } }
    })
    .filter((entry): entry is EpisodeOutlineItem => entry !== undefined)
  if (items.length === 0) throw new Error('模型返回的分集表里没有可用的集')
  return items
}

/** 把剧本切成句子级碎片。 */
function splitScript(script: string): string[] {
  return script
    .split(/[\n。！？!?；;]+/u)
    .map(chunk => chunk.trim())
    .filter(chunk => chunk !== '')
}

/**
 * 把超长剧本按句边界切成每块不超过 maxChars 的原文块，供分块送模型规划。
 *
 * 只在句末标点（。！？!?；;）或换行之后切开，原文逐字保留、不丢标点、不改写；
 * 单句本身超过 maxChars（无句末标点的长段）时按 maxChars 硬切，避免单块撑爆输出。
 * 短剧本（≤ maxChars）原样返回单块，与未分块行为逐字节一致。
 *
 * @param script - 本集或整段剧本文本。
 * @param maxChars - 单块字数上限（正整数）。
 * @returns 按原文顺序排列的块（至少一块，空串返回空数组）。
 */
export function splitScriptForPlanning(script: string, maxChars: number): string[] {
  const text = script.trim()
  if (text === '') return []
  const limit = Math.max(1, Math.floor(maxChars))
  if (text.length <= limit) return [text]
  // 在句末标点 / 换行后保留标点切分，逐字拼回原文
  const sentences = text.match(/[^。！？!?；;\n]*[。！？!?；;\n]|[^。！？!?；;\n]+$/gu) ?? [text]
  const blocks: string[] = []
  let current = ''
  for (const sentence of sentences) {
    if (sentence.length > limit) {
      // 超长单句：先冲刷已有块，再按 limit 硬切
      if (current !== '') { blocks.push(current); current = '' }
      for (let offset = 0; offset < sentence.length; offset += limit) {
        blocks.push(sentence.slice(offset, offset + limit))
      }
      continue
    }
    if (current !== '' && current.length + sentence.length > limit) {
      blocks.push(current)
      current = sentence
    } else {
      current += sentence
    }
  }
  if (current !== '') blocks.push(current)
  return blocks
}

/**
 * 按数量把条目均匀分组；数量多于条目时循环复用，保证每组至少一条。
 * @param items - 句子碎片（非空）。
 * @param count - 目标组数。
 * @returns 长度恒为 `count` 的分组。
 */
function spread(items: readonly string[], count: number): string[][] {
  if (count > items.length) {
    return Array.from({ length: count }, (_, index) => [items[index % items.length]!])
  }
  return Array.from({ length: count }, (_, index) => {
    const from = Math.floor(index * items.length / count)
    const to = Math.max(from + 1, Math.floor((index + 1) * items.length / count))
    return items.slice(from, Math.min(items.length, to))
  })
}

/**
 * 规则分段：按空行与句末标点把剧本文本切成可直接落库的分段提示词。
 *
 * 与模型分段并列供「开始分段」使用：不调模型、不猜剧情，只按文本结构切。
 * 每段时长按缺省镜头数 × 每镜时长估算并夹取到合法区间。
 * @param script - 本集剧本文本。
 * @param shotSec - 每镜时长（秒）。
 * @param count - 目标段数（可选）；给了就把句块均匀分到这么多段，句块不够时循环复用。
 * @returns 分段草案（空剧本返回空数组）。
 * @throws {Error} count 不是正整数时。
 */
export function splitScriptIntoSegments(
  script: string,
  shotSec = DEFAULT_PLAN_SHOT_SEC,
  count?: number,
): readonly {
  readonly promptText: string
  readonly durationSec: number
}[] {
  const blocks = script
    .split(/\n{2,}/u)
    .flatMap(block => block.split(/(?<=[。！？!?；;])\s*/u))
    .map(chunk => chunk.trim())
    .filter(chunk => chunk !== '')
  if (blocks.length === 0) return []
  if (count !== undefined && (!Number.isInteger(count) || count < 1)) {
    throw new Error('段数必须是正整数')
  }
  const sec = clampInt(shotSec, 1, 60)
  // 用户手填段数时严格按数量出段；句块不足时循环复用（与集 / 段生成的 spread 同口径），
  // 不让「重新分 N 段」因空行多少而随缘少给。
  const groups = count === undefined ? blocks.map(block => [block]) : spread(blocks, count)
  return groups.map(pieces => {
    const promptText = pieces.join('')
    // 时长口径与 `AUTO_CHARS_PER_SHOT` 对齐：先按每镜 250 字估算镜数，
    // 再用「镜数 × 每镜秒数」。旧的 `ceil(字数/12) × 秒` 会把 120 字段落判成 60 秒，
    // 随后均摊给 4 镜就变成 15 秒/镜，和短剧节奏完全不符。
    const estimatedShots = clampInt(
      Math.max(DEFAULT_PLAN_SHOTS, Math.ceil(promptText.length / AUTO_CHARS_PER_SHOT)),
      1,
      MAX_PLAN_SHOTS,
    )
    return {
      promptText,
      durationSec: Math.min(60, Math.max(1, estimatedShots * sec)),
    }
  })
}

/**
 * 无「第 N 集」标记的剧本：按确认后的分集数把原文切成每集切片。
 * 用 {@link splitScriptIntoSegments} 的句块均分口径——原文逐字保留，只在句边界切分。
 * @param script - 完整剧本文本。
 * @param count - 确认后的集数。
 * @param titles - 每集标题（来自 AI 分集表，缺省时用「第 N 集」）。
 * @returns 每集切片，含序号、标题、正文；引号重点留空（无标记剧本没有现成重点行）。
 */
export function sliceScriptByOutline(
  script: string,
  count: number,
  titles: readonly string[] = [],
): readonly { readonly no: number; readonly title: string; readonly script: string; readonly highlights: readonly string[] }[] {
  const pieces = splitScriptIntoSegments(script, DEFAULT_PLAN_SHOT_SEC, count)
  return pieces.map((piece, index) => ({
    no: index + 1,
    title: titles[index]?.trim() === '' || titles[index] === undefined ? `第 ${index + 1} 集` : titles[index]!.trim(),
    script: piece.promptText,
    highlights: [],
  }))
}

/**
 * 规则分段：剧本 → 集 → 段 → 镜。
 *
 * 集与段按句子数均匀切；每段再交给确定性的 `planStoryboard` 出提示词。
 * 句子比要求的镜数还少时以句子数为准（不注水）。
 * @param request - 剧本与三级数量。
 * @param resources - 项目资源（用于命中角色 / 场景）。
 * @returns 结构与模型版一致。
 * @throws {Error} 剧本为空时。
 */
export function planEpisodesByRules(
  request: EpisodePlanRequest,
  resources: readonly PlanResource[] = [],
): EpisodePlanEpisode[] {
  const { episodes, segments, shots } = countsOf(request)
  const chunks = splitScript(request.script)
  if (chunks.length === 0) throw new Error('剧本不能为空：至少需要一句话')
  const shotSec = clampInt(request.shotDurationSec, 1, 60)
  // 安全兜底：按正文长度保证每集不超落库上限。上游传入的集数偏小（旧前端固定 1 集、
  // 模型推荐过小、手填过小）时自动补足，绝不让长剧本因"一集装不下"整批失败。
  const safeEpisodes = clampInt(Math.ceil(request.script.length / SAFE_EPISODE_CHARS), 1, MAX_PLAN_EPISODES)
  const effectiveEpisodes = Math.max(episodes, safeEpisodes)
  return spread(chunks, effectiveEpisodes).map((episodeSlice): EpisodePlanEpisode => {
    const script = episodeSlice.join('。')
    // 同样的道理给段兜底：单集很长而段数偏小时，段正文会超过提示词上限，
    // 补足段数保证每段都落得进去。
    const safeSegments = clampInt(Math.ceil(script.length / SAFE_SEGMENT_CHARS), 1, MAX_PLAN_SEGMENTS)
    const effectiveSegments = Math.max(segments, safeSegments)
    const segmentChunks = spread(episodeSlice, effectiveSegments)
    return {
      title: '',
      script,
      segments: segmentChunks.map((segmentSlice): EpisodePlanSegment => {
        const promptText = segmentSlice.join('。')
        const planned = planStoryboard({ script: promptText, shots, resources })
        const plannedShots = planned.shots.map((shot): EpisodePlanShot => withGeneratedFinalPrompt({
          shot: shot.shot,
          imagePrompt: shot.imagePrompt,
          videoPrompt: shot.videoPrompt,
          durationSec: shotSec,
          ...shot.shotSize === undefined ? {} : { shotSize: shot.shotSize },
          ...shot.lighting === undefined ? {} : { lighting: shot.lighting },
          ...shot.speaker === undefined ? {} : { speaker: shot.speaker },
          ...shot.dialogue === undefined ? {} : { dialogue: shot.dialogue },
          ...shot.sound === undefined ? {} : { sound: shot.sound },
          ...shot.camera === undefined ? {} : { camera: shot.camera },
          ...shot.finalPrompt === undefined ? {} : { finalPrompt: shot.finalPrompt },
        }))
        return {
          promptText,
          durationSec: Math.min(60, Math.max(1, plannedShots.length * shotSec)),
          shots: plannedShots,
        }
      }),
    }
  })
}

/**
 * 步一规则兜底：没有模型时按原文切分集表，只填标题与梗概，不编造其余字段。
 *
 * 有「第 N 集」标记就按标记切（复用 `sliceScriptByEpisodes` 的识别口径，原稿一字不改）；
 * 没有标记就按句群等分。`goal / conflict / payoff / hook / paywall` 一律不编造。
 * @param script - 剧本原文。
 * @param requestedEpisodes - 目标集数（仅无标记时生效；0 / 缺省按字数自动）。
 * @returns 分集表（空剧本抛错，不返回空表）。
 * @throws {Error} 剧本为空时。
 */
export function outlineEpisodesByRules(script: string, requestedEpisodes = 0): readonly EpisodeOutlineItem[] {
  const text = script.trim()
  if (text === '') throw new Error('剧本不能为空：至少需要一句话')
  const slices = sliceScriptByEpisodes(text)
  const groups = slices !== undefined
    ? slices.map(slice => ({ title: slice.title, script: slice.script }))
    : spread(splitScript(text), clampInt(
      requestedEpisodes > 0 ? requestedEpisodes : autoCountsForScript(text).episodes,
      1,
      MAX_PLAN_EPISODES,
    )).map(pieces => ({ title: '', script: pieces.join('。') }))
  return groups
    .map(group => {
      const first = splitScript(group.script)[0] ?? ''
      return {
        title: (group.title.trim() !== '' ? group.title.trim() : first).slice(0, MAX_OUTLINE_TITLE),
        card: { logline: first.slice(0, MAX_OUTLINE_LOGLINE) },
      }
    })
    .filter(item => item.card.logline !== '')
}

/**
 * 让模型只推荐三级数量（集 / 每集段 / 每段镜）。
 *
 * 与完整结构生成分开：这里只要三个整数，响应短、可单独重算；数量范围与解析层
 * 共用同一组上限，推荐结果直接回填到输入框，用户仍可手动改。
 * @param script - 剧本正文（空串时按 brief 推断）。
 * @param brief - 一句话创意（剧本为空时用）。
 * @returns 提示词。
 */
export function buildCountSuggestionPrompt(script: string, brief: string): string {
  const source = script.trim() === ''
    ? `一句话创意：${brief.trim()}`
    : `剧本：\n${script.trim()}`
  return [
    '你是短剧策划。阅读素材，判断它适合拆成几集、每集几段、每段几个分镜。',
    `硬性范围：集数 1-${MAX_PLAN_EPISODES}；每集段数 1-${MAX_PLAN_SEGMENTS}；每段分镜数 1-${MAX_PLAN_SHOTS}。`,
    '剧情越长、场景与人物越多，集数和段数可以越多；一个分段拆 2–6 个镜头比较自然。',
    '只输出 JSON，不要 Markdown 代码块与任何前后缀：{"episodes":数字,"segments":数字,"shots":数字}',
    source,
  ].join('\n')
}

/**
 * 解析数量推荐：三个字段各自夹取到合法区间，缺字段或非数字用缺省值。
 * @param raw - 模型原始输出。
 * @returns 三个数量。
 * @throws {Error} 没有可解析的 JSON 对象时。
 */
export function parseCountSuggestion(raw: string): {
  readonly episodes: number
  readonly segments: number
  readonly shots: number
} {
  const root = extractJson(raw)
  if (root === null || typeof root !== 'object' || Array.isArray(root)) {
    throw new Error('模型返回的数量不是 JSON 对象')
  }
  const parsed = root as { episodes?: unknown, segments?: unknown, shots?: unknown }
  const read = (value: unknown, max: number, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? clampInt(value, 1, max) : fallback
  return {
    episodes: read(parsed.episodes, MAX_PLAN_EPISODES, DEFAULT_PLAN_EPISODES),
    segments: read(parsed.segments, MAX_PLAN_SEGMENTS, DEFAULT_PLAN_SEGMENTS),
    shots: read(parsed.shots, MAX_PLAN_SHOTS, DEFAULT_PLAN_SHOTS),
  }
}
