/**
 * 提示词辅助 skill 的统一接入层。
 *
 * 内置三个独立的提示词辅助 skill（`prompt-expand` / `prompt-optimize` /
 * `prompt-visualize`），在插件 `apply(ctx)` 里分别注册到 DSH 的 `ctx.skills`，
 * 让用户可以通过 `/skill-name` 调用、模型可以通过 `skill` 工具加载。
 * 同时提供 {@link PromptSkillService}：所有生图路径（对话工具、快速创作、工作流
 * 生图节点等）都通过它解析“这一次该用哪一个 skill”——显式选中的 skill 优先且
 * 只加载该 skill，不叠加默认；没选时默认兜底 `prompt-expand`。
 *
 * 降级原则：
 * - `ctx.get('skills')` 为空或注册失败：静默跳过，不影响原有生图能力；
 * - 默认 `prompt-expand` 的文本改写失败（没有文本模型 / 模型报错）：静默退回原文；
 * - 用户显式选择的 skill 无法加载或改写失败：响亮报错，避免悄悄当成已生效。
 *
 * @module dsh-image-video/prompt-skills
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { LlmRuntime } from '@deepseek-ai/dsh-llm'
import { formatGenerationSettings, type MediaPromptParameters, type RewriteMediaMode } from './workbench/media-prompt.ts'
import { rewritePromptWithSkill } from './workbench/prompt-rewrite.ts'

/** 注册到 `ctx.skills` 时使用的 provider 名。 */
export const PROMPT_SKILL_PROVIDER = 'dsh-image-video'

/** 图片没有显式选择 skill 时默认加载的兜底 skill。 */
export const DEFAULT_PROMPT_SKILL = 'prompt-expand'

/** 视频没有显式选择 skill 时默认加载的兜底 skill。 */
export const DEFAULT_VIDEO_PROMPT_SKILL = 'video-prompt-assist'

/** 四个内置提示词辅助 skill（各自独立，不合并、不叠加）。 */
export const BUNDLED_PROMPT_SKILLS = ['prompt-expand', 'prompt-optimize', 'prompt-visualize', 'video-prompt-assist'] as const

/** 内置 skill 名称联合类型。 */
export type BundledPromptSkillName = (typeof BUNDLED_PROMPT_SKILLS)[number]

const BUNDLED_DESCRIPTIONS: Readonly<Record<BundledPromptSkillName, string>> = {
  'prompt-expand': '中文优先的提示词扩写：把粗糙想法或草稿扩写成可直接用于生图的提示词，并按需控制复杂度（默认提示词辅助 skill）。',
  'prompt-optimize': '提示词优化：按主体、环境、光线、构图四个维度补全已有生图提示词。',
  'prompt-visualize': '抽象情绪转视觉描述：把情绪或抽象概念翻译成具体可拍的画面与生图提示词。',
  'video-prompt-assist': '视频提示词辅助：结合首帧/尾帧、参考视频与高级生成参数生成可直接使用的视频提示词（默认视频提示词 skill）。',
}

/** 每个内置 skill 服务的媒体类型。 */
const BUNDLED_MEDIA_MODES: Readonly<Record<BundledPromptSkillName, RewriteMediaMode>> = {
  'prompt-expand': 'image',
  'prompt-optimize': 'image',
  'prompt-visualize': 'image',
  'video-prompt-assist': 'video',
}

/**
 * 视频 skill 不可用（skills 服务缺失/注册失败）时的内置基础规则。
 * 此时仍把原始提示词和生成参数交给 AI，由 AI 直接生成视频提示词；
 * 不会因为 skill 缺失而跳过整个提示词生成步骤。
 */
const VIDEO_PROMPT_FALLBACK_RULES = [
  '直接根据用户原始提示词、素材角色和本次生成参数写出可直接用于视频模型的提示词。',
  '素材一律使用自然语言角色描述，禁止使用 @图片1、@视频1 这类 @ 编号语法。',
  '首帧素材作为视频起始画面锚点，尾帧素材作为结束画面锚点；首尾帧同时存在时写清从首帧到尾帧的过渡过程。',
  '参考视频续写时，以参考视频尾帧的动作与构图作为延续锚点；如同时存在用户首帧，把它作为身份/场景覆盖锚点，并在提示词中说明两者关系。',
  '参考视频复刻时，明确运镜复刻、动作编排复刻或人物替换，并把用户提示词中的“换成/替换”等要求整合进复刻指令。',
  '生成参数用于协调画面比例、时长、分辨率和模型表现；Generation Settings 段由宿主在末尾追加。',
].join('\n')

/** DSH skill 服务的最小结构（不依赖 `@deepseek-ai/dsh-skill` 包类型，缺失时静默降级）。 */
interface DshSkillLookupOptions {
  readonly cwd?: string
  readonly signal?: AbortSignal
  readonly scope?: unknown
}

interface DshSkillDefinition {
  readonly name?: string
  readonly description?: string
  readonly content: string
  readonly provider?: string
  readonly source?: string
}

interface DshSkillsService {
  register?(skill: {
    readonly name: string
    readonly description: string
    readonly content: string
    readonly source: string
    readonly provider: string
    readonly invocation: { readonly modelInvocable: boolean; readonly userInvocable: boolean }
  }): (() => void) | void
  get?(name: string, options?: DshSkillLookupOptions): Promise<DshSkillDefinition | undefined>
}

/** 工作台技能库（含云端同步导入的 production/director 技能）的最小结构。 */
export interface PromptSkillLibraryLike {
  get(id: string): Promise<{
    readonly id?: string
    readonly name?: string
    readonly description?: string
    readonly prompt: string
    readonly source?: string
    readonly enabled?: boolean
  }>
}

/** 一个可用于生图/生视频的提示词辅助 skill 摘要。 */
export interface PromptSkillSummary {
  readonly name: string
  readonly description: string
  /** 该 skill 服务的媒体类型（图片或视频）。 */
  readonly mediaMode: RewriteMediaMode
  /** 是否是所属媒体类型在无显式选择时的默认兜底 skill。 */
  readonly default: boolean
}

/** 解析/加载后的单个提示词辅助 skill。 */
export interface ResolvedPromptSkill {
  readonly name: string
  readonly description: string
  readonly content: string
  readonly provider?: string
  readonly source?: string
}

/** 一次提示词技能应用的结果。 */
export interface PromptSkillApplyResult {
  /** 最终交给生图工具的提示词（未应用时等于原文）。 */
  readonly prompt: string
  /** 是否真的按 skill 改写了提示词。 */
  readonly applied: boolean
  /** 实际加载的 skill。 */
  readonly skill?: ResolvedPromptSkill
}

/** 统一的生图提示词技能管道接口。 */
export interface PromptSkillPipeline {
  /** 列出内置提示词辅助 skill（供界面选择器读取）。 */
  list(): readonly PromptSkillSummary[]
  /** 解析本次要用的单个 skill：显式优先，否则按媒体类型默认；不叠加多个。 */
  resolve(input?: { readonly skill?: string; readonly mediaMode?: RewriteMediaMode; readonly signal?: AbortSignal; readonly cwd?: string }): Promise<ResolvedPromptSkill | undefined>
  /** 按解析出的 skill 改写提示词。 */
  apply(input: {
    readonly prompt: string
    readonly skill?: string
    readonly mediaMode?: RewriteMediaMode
    /** 本次生成已选定的参数（参考图/尺寸/模型/风格等），一并交给文本模型。 */
    readonly parameters?: MediaPromptParameters
    readonly provider?: string
    readonly model?: string
    readonly signal?: AbortSignal
    readonly cwd?: string
    readonly llm?: LlmRuntime
  }): Promise<PromptSkillApplyResult>
}

/** 读取并解析 SKILL.md 的最小结果。 */
interface ParsedSkillMarkdown {
  readonly description?: string
  readonly content: string
}

const skillFileCache = new Map<BundledPromptSkillName, { description: string; content: string }>()

function isBundledPromptSkill(name: string): name is BundledPromptSkillName {
  return (BUNDLED_PROMPT_SKILLS as readonly string[]).includes(name)
}

/** 解析 YAML frontmatter（只取单行 description，正文为 `---` 之后的部分）。 */
function parseSkillMarkdown(raw: string): ParsedSkillMarkdown {
  const text = raw.replace(/^\uFEFF/u, '')
  const match = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/u.exec(text)
  if (match === null) return { content: text.trim() }
  const header = match[1] ?? ''
  const descriptionMatch = /^description:\s*(.+)$/mu.exec(header)
  const description = descriptionMatch?.[1]?.trim().replace(/^["']|["']$/gu, '')
  return {
    ...description === undefined || description === '' ? {} : { description },
    content: text.slice(match[0].length).trim(),
  }
}

/** 读内置 skill 的 SKILL.md（相对本模块解析到插件包的 skills/ 目录）。 */
function loadBundledPromptSkill(name: BundledPromptSkillName): { description: string; content: string } {
  const cached = skillFileCache.get(name)
  if (cached !== undefined) return cached
  const file = join(fileURLToPath(new URL('../skills', import.meta.url)), name, 'SKILL.md')
  const parsed = parseSkillMarkdown(readFileSync(file, 'utf8'))
  if (parsed.content.trim() === '') throw new Error(`提示词 skill ${name} 的正文为空`)
  const loaded = {
    description: parsed.description ?? BUNDLED_DESCRIPTIONS[name],
    content: parsed.content,
  }
  skillFileCache.set(name, loaded)
  return loaded
}

/** 探测技能服务：缺失或结构不对时返回 undefined（调用方据此静默跳过）。 */
function skillsServiceOf(ctx: Pick<Context, 'get'>): DshSkillsService | undefined {
  try {
    const candidate = (ctx as unknown as { get(name: string): unknown }).get('skills')
    if (candidate === null || typeof candidate !== 'object') return undefined
    const service = candidate as DshSkillsService
    if (typeof service.register !== 'function' && typeof service.get !== 'function') return undefined
    return service
  } catch {
    return undefined
  }
}

/**
 * 注册三个内置提示词辅助 skill。
 *
 * 每个 skill 独立调用一次 `ctx.skills.register()`，provider=`dsh-image-video`，
 * source=`bundled`，invocation 同时允许模型与用户调用。技能服务缺失或任意一次
 * 注册失败都静默跳过，不影响插件原有生图功能。
 * @param ctx - 插件根上下文。
 */
export function registerPromptSkills(ctx: Context): void {
  const skills = skillsServiceOf(ctx)
  if (skills === undefined || typeof skills.register !== 'function') return
  for (const name of BUNDLED_PROMPT_SKILLS) {
    try {
      const loaded = loadBundledPromptSkill(name)
      const dispose = skills.register({
        name,
        description: loaded.description,
        content: loaded.content,
        source: 'bundled',
        provider: PROMPT_SKILL_PROVIDER,
        invocation: { modelInvocable: true, userInvocable: true },
      })
      if (typeof dispose === 'function' && typeof (ctx as unknown as { effect?: unknown }).effect === 'function') {
        try {
          ctx.effect(() => dispose, `dsh-image-video: prompt skill ${name}`)
        } catch {
          // 宿主上下文没有可用的 effect 挂载点：注册本身已完成，跳过清理挂钩
        }
      }
    } catch {
      // 静默跳过：注册失败不影响插件原有生图功能
    }
  }
}

/**
 * 统一提示词辅助 skill 管道（所有生图入口共用的解析与改写方法）。
 */
export class PromptSkillService implements PromptSkillPipeline {
  constructor(
    private readonly ctx: Pick<Context, 'get'>,
    private readonly options: {
      readonly library?: PromptSkillLibraryLike
      readonly llm?: LlmRuntime
    } = {},
  ) {}

  /** 注册四个内置 skill（静默降级）。 */
  registerBundled(): void {
    registerPromptSkills(this.ctx as Context)
  }

  list(): readonly PromptSkillSummary[] {
    if (skillsServiceOf(this.ctx) === undefined) return []
    return BUNDLED_PROMPT_SKILLS.map(name => {
      try {
        const loaded = loadBundledPromptSkill(name)
        const mediaMode = BUNDLED_MEDIA_MODES[name]
        return { name, description: loaded.description, mediaMode, default: name === this.defaultSkillName(mediaMode) }
      } catch {
        const mediaMode = BUNDLED_MEDIA_MODES[name]
        return { name, description: BUNDLED_DESCRIPTIONS[name], mediaMode, default: name === this.defaultSkillName(mediaMode) }
      }
    })
  }

  private defaultSkillName(mediaMode: RewriteMediaMode): string {
    return mediaMode === 'video' ? DEFAULT_VIDEO_PROMPT_SKILL : DEFAULT_PROMPT_SKILL
  }

  async resolve(input: {
    readonly skill?: string
    readonly mediaMode?: RewriteMediaMode
    readonly signal?: AbortSignal
    readonly cwd?: string
  } = {}): Promise<ResolvedPromptSkill | undefined> {
    const skills = skillsServiceOf(this.ctx)
    const requested = input.skill?.trim() ?? ''
    const lookup = {
      ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    }
    const fromSkills = async (name: string): Promise<ResolvedPromptSkill | undefined> => {
      if (skills === undefined || typeof skills.get !== 'function') return undefined
      try {
        const found = await skills.get(name, lookup)
        if (found === undefined || typeof found.content !== 'string' || found.content.trim() === '') return undefined
        return {
          name: typeof found.name === 'string' && found.name !== '' ? found.name : name,
          description: typeof found.description === 'string' ? found.description : '',
          content: found.content,
          ...(typeof found.provider === 'string' ? { provider: found.provider } : {}),
          ...(typeof found.source === 'string' ? { source: found.source } : {}),
        }
      } catch {
        return undefined
      }
    }
    if (requested !== '') {
      // 显式选择：只加载这一个 skill，绝不回落到默认 skill
      const direct = await fromSkills(requested)
      if (direct !== undefined) return direct
      if (this.options.library !== undefined) {
        try {
          const record = await this.options.library.get(requested)
          if (record !== undefined && record.enabled !== false && typeof record.prompt === 'string' && record.prompt.trim() !== '') {
            return {
              name: record.id ?? record.name ?? requested,
              description: record.description ?? '',
              content: record.prompt,
              ...(record.source === undefined ? {} : { source: record.source }),
            }
          }
        } catch {
          // 技能库里没有同名技能
        }
      }
      return undefined
    }
    // 没有显式选择：默认加载对应媒体类型的兜底 skill
    return await fromSkills(this.defaultSkillName(input.mediaMode ?? 'image'))
  }

  async apply(input: {
    readonly prompt: string
    readonly skill?: string
    readonly mediaMode?: RewriteMediaMode
    /** 本次生成已选定的参数（参考图/尺寸/模型/风格等），一并交给文本模型。 */
    readonly parameters?: MediaPromptParameters
    readonly provider?: string
    readonly model?: string
    readonly signal?: AbortSignal
    readonly cwd?: string
    readonly llm?: LlmRuntime
  }): Promise<PromptSkillApplyResult> {
    const raw = input.prompt
    if (raw.trim() === '') return { prompt: raw, applied: false }
    const mediaMode = input.mediaMode ?? 'image'
    if (mediaMode === 'video') return await this.applyVideo(raw, input)
    const requested = input.skill?.trim() ?? ''
    const skills = skillsServiceOf(this.ctx)
    if (skills === undefined) {
      // `ctx.get('skills')` 为空（或注册失败）：静默跳过，不影响原有生图
      // 只有显式选了工作台技能库（含云端）里的技能时才继续尝试
      if (requested === '' || this.options.library === undefined) return { prompt: raw, applied: false }
    }
    const resolved = await this.resolve({
      mediaMode: 'image',
      ...(requested === '' ? {} : { skill: requested }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
    })
    if (resolved === undefined) {
      // 默认 skill 注册失败/缺失 → 静默跳过；显式选择的内置 skill 缺失也按降级处理；
      // 显式选择的其它 skill 不可用时报错，避免悄悄当成已生效。
      if (requested === '' || skills === undefined || isBundledPromptSkill(requested)) return { prompt: raw, applied: false }
      throw new Error(`提示词技能不可用：${requested}`)
    }
    const llm = input.llm ?? this.llm()
    if (llm === undefined) {
      if (requested === '') return { prompt: raw, applied: false }
      throw new Error('当前宿主未提供文本模型服务，无法按提示词技能改写')
    }
    try {
      const rewritten = await rewritePromptWithSkill({
        llm,
        prompt: raw,
        skillPrompt: resolved.content,
        mediaMode: 'image',
        skillName: resolved.name,
        ...(input.parameters === undefined ? {} : { parameters: input.parameters }),
        ...(input.provider !== undefined && input.provider !== '' && input.model !== undefined && input.model !== ''
          ? { choice: { provider: input.provider, model: input.model } }
          : {}),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      })
      return { prompt: rewritten, applied: true, skill: resolved }
    } catch (error) {
      if (requested !== '') throw error
      // 默认 prompt-expand 的改写失败（模型网络/空返回等）静默退回原文，不阻断生图
      return { prompt: raw, applied: false }
    }
  }

  /**
   * 视频路径：默认 `video-prompt-assist`；即使 skill 服务缺失或注册失败，
   * 也仍用内置基础规则把原始参数交给 AI 生成提示词，并在末尾追加 Generation Settings。
   */
  private async applyVideo(
    raw: string,
    input: Parameters<PromptSkillPipeline['apply']>[0],
  ): Promise<PromptSkillApplyResult> {
    const requested = input.skill?.trim() ?? ''
    const skills = skillsServiceOf(this.ctx)
    const resolved = await this.resolve({
      mediaMode: 'video',
      ...(requested === '' ? {} : { skill: requested }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
    })
    if (resolved === undefined && skills !== undefined && requested !== '' && !isBundledPromptSkill(requested)) {
      // 技能服务正常、但显式选中的其它技能不存在：响亮报错
      throw new Error(`提示词技能不可用：${requested}`)
    }
    // 默认视频 skill 缺失/注册失败，或 ctx.get('skills') 为空：跳过 skill 加载，
    // 用内置基础规则直接根据原始提示词与生成参数生成最终提示词。
    const fallbackSkillName = requested === '' ? DEFAULT_VIDEO_PROMPT_SKILL : requested
    const skillName = resolved?.name ?? fallbackSkillName
    const skillPrompt = resolved?.content ?? VIDEO_PROMPT_FALLBACK_RULES
    const llm = input.llm ?? this.llm()
    let generated: string | undefined
    if (llm !== undefined) {
      try {
        generated = await rewritePromptWithSkill({
          llm,
          prompt: raw,
          skillPrompt,
          mediaMode: 'video',
          skillName,
          ...(input.parameters === undefined ? {} : { parameters: input.parameters }),
          ...(input.provider !== undefined && input.provider !== '' && input.model !== undefined && input.model !== ''
            ? { choice: { provider: input.provider, model: input.model } }
            : {}),
          ...(input.signal === undefined ? {} : { signal: input.signal }),
        })
      } catch (error) {
        if (resolved !== undefined && requested !== '') throw error
        // 默认 skill / 降级路径：模型失败时保留原文，仍追加 Generation Settings
      }
    } else if (resolved !== undefined && requested !== '') {
      throw new Error('当前宿主未提供文本模型服务，无法按提示词技能改写')
    }
    const body = generated !== undefined && generated.trim() !== '' ? generated.trim() : raw.trim()
    const settings = formatGenerationSettings(input.parameters ?? {})
    const prompt = /(^|\n)Generation Settings\s*(\n|$)/u.test(body) ? body : `${body}\n\n${settings}`
    return {
      prompt,
      applied: generated !== undefined && generated.trim() !== '',
      ...(resolved === undefined ? {} : { skill: resolved }),
    }
  }

  private llm(): LlmRuntime | undefined {
    if (this.options.llm !== undefined) return this.options.llm
    try {
      const candidate = (this.ctx as unknown as { get(name: string): unknown }).get('llm')
      if (candidate !== null && typeof candidate === 'object' && typeof (candidate as { prepareCall?: unknown }).prepareCall === 'function') {
        return candidate as LlmRuntime
      }
    } catch {
      // 文本模型服务缺失：静默降级
    }
    return undefined
  }
}

/** 一次会话消息的最小结构（用于识别 `/` 命令或 skill 工具显式加载了哪个 skill）。 */
export interface PromptSkillSessionMessage {
  readonly role?: string
  readonly source?: { readonly kind?: string; readonly name?: string }
  readonly content?: readonly { readonly type?: string; readonly text?: string }[]
}

/** 工具执行上下文里可读到的最小会话结构。 */
export interface PromptSkillExecAgent {
  readonly agent?: {
    readonly session?: {
      deriveMessages(): readonly PromptSkillSessionMessage[]
    }
  }
}

const SKILL_CONTENT_NAME = /<skill_content\s+name="([^"]+)"/u
const SLASH_SKILL_GESTURE = /^\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\s|$)/u

/**
 * 识别本轮对话里用户或模型是否显式选择过 skill：
 * - 用户输入 `/skill-name` 时，DSH 注入的 source=`skill-invocation` 消息；
 * - 模型用 `skill` 工具加载后，工具结果里的 `<skill_content name="...">`。
 *
 * 返回最近一次显式 skill 名称；没有时返回 undefined。调用方据此决定不叠加默认 skill。
 * @param exec - 工具执行上下文（可带 agent/session）。
 * @returns 显式选择过的 skill 名称，或 undefined。
 */
export function detectExplicitSkillInSession(exec: PromptSkillExecAgent): string | undefined {
  const messages: readonly PromptSkillSessionMessage[] = exec.agent?.session?.deriveMessages?.() ?? []
  if (messages.length === 0) return undefined
  let start = 0
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'user' && message.source?.kind === 'user') {
      const text = (message.content ?? [])
        .filter(block => block?.type === 'text' && typeof block.text === 'string')
        .map(block => block.text as string)
        .join('\n')
        .trimStart()
      const gesture = SLASH_SKILL_GESTURE.exec(text)
      if (gesture?.[1] !== undefined && isBundledPromptSkill(gesture[1])) return gesture[1]
      start = index + 1
      break
    }
  }
  let found: string | undefined
  for (let index = start; index < messages.length; index += 1) {
    const message = messages[index]
    if (message === undefined) continue
    if (message.role === 'user' && message.source?.kind === 'skill-invocation') {
      const name = message.source.name
      if (typeof name === 'string' && name.trim() !== '') found = name.trim()
      continue
    }
    if (message.role === 'tool') {
      for (const block of message.content ?? []) {
        if (block?.type !== 'text' || typeof block.text !== 'string') continue
        const match = SKILL_CONTENT_NAME.exec(block.text)
        if (match?.[1] !== undefined) found = match[1]
      }
    }
  }
  return found
}
