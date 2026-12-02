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
import { MAX_SCRIPT_LENGTH, MAX_SEGMENT_PROMPT_LENGTH, withGeneratedFinalPrompt } from './episodes.ts'
import { planStoryboard, type PlanResource } from './storyboard.ts'

/** 一次生成的集数上限。 */
export const MAX_PLAN_EPISODES = 12

/**
 * 自动推算：每集剧本文字目标。
 *
 * 取一个"短剧一集"的量级：字数越多集数越多，直到撞上 {@link MAX_PLAN_EPISODES}。
 * 这只是目标尺寸，真正决定下限的是 {@link SAFE_EPISODE_CHARS}（落库安全线）。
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

/** 一段分镜对应的镜头时长缺省（秒）。 */
export const DEFAULT_PLAN_SHOT_SEC = 6

/** 一镜草案。 */
export interface EpisodePlanShot {
  readonly shot: string
  readonly imagePrompt: string
  readonly videoPrompt: string
  readonly durationSec: number
  /** 分镜表结构化字段：模型/规则给了才写，最终提示词交给工作流节点。 */
  readonly shotSize?: string
  readonly lighting?: string
  readonly dialogue?: string
  readonly sound?: string
  readonly camera?: string
  readonly finalPrompt?: string
}

/** 一段草案。 */
export interface EpisodePlanSegment {
  readonly promptText: string
  readonly durationSec: number
  readonly shots: readonly EpisodePlanShot[]
}

/** 一集草案；集号由宿主按下一个默认号分配，模型不决定编号。 */
export interface EpisodePlanEpisode {
  readonly title: string
  readonly script: string
  readonly segments: readonly EpisodePlanSegment[]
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
  /** 每镜时长（秒），用于反推分段时长。 */
  readonly shotDurationSec: number
}

/** 整数夹取。 */
function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}

/** 请求里的三级数量收敛到合法区间。 */
function countsOf(request: EpisodePlanRequest): { episodes: number, segments: number, shots: number } {
  return {
    episodes: clampInt(request.episodes, 1, MAX_PLAN_EPISODES),
    segments: clampInt(request.segments, 1, MAX_PLAN_SEGMENTS),
    shots: clampInt(request.shots, 1, MAX_PLAN_SHOTS),
  }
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
 * 生成模型提示词。
 *
 * 数量写死在提示词里：模型漏写时解析层会补齐，但提示词先讲清目标规模，
 * 免得模型只给一集一镜。
 * @param request - 剧本 / 创意与三级数量。
 * @returns 系统提示词。
 */
export function buildEpisodePlanPrompt(request: EpisodePlanRequest): string {
  const { episodes, segments, shots } = countsOf(request)
  const source = request.script.trim() === ''
    ? `一句话创意：${request.brief.trim()}`
    : `已有剧本（可在保持剧情的基础上按集切分）：\n${request.script.trim()}`
  return [
    '你是短剧的编剧兼分镜师。把素材整理成可以直接开拍的层级结构：集 → 分段 → 分镜。',
    `要求：共 ${episodes} 集；每集 ${segments} 段；每段 ${shots} 个分镜。`,
    '每集先写完整剧本正文（包含该集的分段剧情），再按剧情顺序拆成分段；每个分段用 1–3 句可直接生图的画面描述。',
    '每个分镜写一行镜头描述，以及画面提示词与视频提示词；画面提示词只写可见画面，视频提示词只写运动与连续性。',
    '每个分镜尽量同时给出 shotSize（景别）、lighting（光照氛围）、dialogue（对白/旁白）、sound（音效）、camera（运镜）、finalPrompt（可直接送生图/生视频的最终提示词）；没有的字段留空字符串，不要编造。',
    '集标题取剧情要点（不要写“第几集”前缀）；集号不给。',
    '只输出 JSON，不要 Markdown 代码块与任何前后缀文字。格式：',
    '{"episodes":[{"title":"标题","script":"本集剧本正文","segments":[{"promptText":"分段画面描述","shots":[{"shot":"镜头描述","imagePrompt":"画面提示词","videoPrompt":"视频提示词","shotSize":"中景","lighting":"冷蓝月光","dialogue":"","sound":"雨声","camera":"缓慢推近","finalPrompt":""}]}]}]}',
    source,
  ].join('\n')
}

/** 取第一个能解析的 JSON 对象：优先代码块，其次整段首尾花括号。 */
function extractJson(raw: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(raw)
  const body = fenced?.[1] ?? (() => {
    const start = raw.indexOf('{')
    const end = raw.lastIndexOf('}')
    return start >= 0 && end > start ? raw.slice(start, end + 1) : ''
  })()
  if (body.trim() === '') throw new Error('模型没有返回 JSON 结构')
  return JSON.parse(body) as unknown
}

/** 读一个字符串字段；非字符串按空串处理。 */
function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 读一个对象数组；非数组按空数组处理。 */
function readArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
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
  const { episodes: maxEpisodes, segments: maxSegments, shots: maxShots } = countsOf(request)
  const shotSec = clampInt(request.shotDurationSec, 1, 60)
  const root = parsed as { episodes?: unknown }
  const episodes = readArray(root.episodes)
    .slice(0, maxEpisodes)
    .map((episode): EpisodePlanEpisode | undefined => {
      const record = episode as { title?: unknown, script?: unknown, segments?: unknown }
      const script = readText(record.script)
      const segments = readArray(record.segments)
        .slice(0, maxSegments)
        .map((segment): EpisodePlanSegment | undefined => {
          const entry = segment as { promptText?: unknown, shots?: unknown }
          const promptText = readText(entry.promptText)
          if (promptText === '') return undefined
          const shots = readArray(entry.shots)
            .slice(0, maxShots)
            .map((shot): EpisodePlanShot | undefined => {
              const draft = shot as { shot?: unknown, imagePrompt?: unknown, videoPrompt?: unknown }
              const imagePrompt = readText(draft.imagePrompt)
              const videoPrompt = readText(draft.videoPrompt)
              if (imagePrompt === '' && videoPrompt === '') return undefined
              return withGeneratedFinalPrompt({
                shot: readText(draft.shot),
                imagePrompt: imagePrompt === '' ? videoPrompt : imagePrompt,
                videoPrompt: videoPrompt === '' ? imagePrompt : videoPrompt,
                durationSec: shotSec,
                ...readOptionalFields(draft as Record<string, unknown>, [
                  'shotSize', 'lighting', 'dialogue', 'sound', 'camera', 'finalPrompt',
                ]),
              })
            })
            .filter((entry): entry is EpisodePlanShot => entry !== undefined)
          return {
            promptText,
            durationSec: Math.min(60, Math.max(1, shots.length * shotSec)),
            shots,
          }
        })
        .filter((entry): entry is EpisodePlanSegment => entry !== undefined)
      if (segments.length === 0) return undefined
      return { title: readText(record.title), script, segments }
    })
    .filter((entry): entry is EpisodePlanEpisode => entry !== undefined)
  if (episodes.length === 0) throw new Error('模型返回的结构里没有可用的集 / 分段')
  return episodes
}

/** 把剧本切成句子级碎片。 */
function splitScript(script: string): string[] {
  return script
    .split(/[\n。！？!?；;]+/u)
    .map(chunk => chunk.trim())
    .filter(chunk => chunk !== '')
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
    return {
      promptText,
      durationSec: Math.min(60, Math.max(1, Math.ceil(promptText.length / 12) * sec)),
    }
  })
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
