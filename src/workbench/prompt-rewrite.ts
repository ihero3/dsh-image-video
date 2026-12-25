/**
 * 提示词改写的公共文本模型步骤：挑一个可用文本模型、按技能正文构造系统提示、
 * 流式汇总为一段纯文本。
 *
 * 快速创建、提示词辅助 skill 管道（`src/prompt-skills.ts`）与 `media/rewrite-prompt`
 * 端点共用这一份实现，避免“同一个技能在两条链路里改写口径不一致”。
 *
 * @module dsh-image-video/workbench/prompt-rewrite
 */
import { BlockAssembler, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmRuntime } from '@deepseek-ai/dsh-llm'
import { isTextModelEntry } from '../media/model-catalog.ts'
import { buildMediaRewritePrompt, type MediaPromptParameters, type RewriteMediaMode } from './media-prompt.ts'

/** 一次提示词改写的输出上限（远低于该预算，但给模型留出完整句子空间）。 */
export const MEDIA_REWRITE_MAX_TOKENS = 2048

/** 文本模型的 `provider` + `model` 组合。 */
export interface TextModelChoice {
  readonly provider: string
  readonly model: string
}

/**
 * 从宿主文本模型目录里挑第一个可用模型。
 *
 * 单个服务商目录失败不影响其余服务商，全部失败时返回 undefined 由调用方报错。
 * @param llm - 宿主注入的文本模型服务。
 * @returns 成对的 provider / model，或 undefined。
 */
export async function pickDefaultTextModel(llm: LlmRuntime): Promise<TextModelChoice | undefined> {
  for (const provider of llm.listProviders()) {
    try {
      for (const entry of await llm.listModels(provider.id)) {
        if (!isTextModelEntry({ ...entry, provider: provider.id })) continue
        return { provider: provider.id, model: entry.id }
      }
    } catch {
      // 目录不可用的服务商直接跳过，不把原因抛给正在生成的用户
    }
  }
  return undefined
}

/** 改写调用入参。 */
export interface RewritePromptWithSkillInput {
  /** 宿主文本模型服务。 */
  readonly llm: LlmRuntime
  /** 原始提示词。 */
  readonly prompt: string
  /** 技能正文（作为创作口径注入系统提示）。 */
  readonly skillPrompt: string
  /** 改写目标：静态图片或连续运动。 */
  readonly mediaMode: RewriteMediaMode
  /** 本次提示词辅助 skill 名称。 */
  readonly skillName?: string
  /** 本次生成请求已选定的参数（参考图/尺寸/模型/风格等）。 */
  readonly parameters?: MediaPromptParameters
  /** 显式文本模型；缺省自动挑第一个可用文本模型。 */
  readonly choice?: TextModelChoice
  /** 可选的文本调用器；由宿主注入以分流网关 provider（缺省走 llm.prepareCall）。 */
  readonly textCall?: (choice: TextModelChoice, prompt: string, system: string, signal?: AbortSignal) => Promise<string>
  /** 取消信号。 */
  readonly signal?: AbortSignal
}

/**
 * 按技能正文把提示词改写为一段纯文本。
 * @param input - 文本模型、提示词与技能正文。
 * @returns 改写后的纯文本提示词；空结果或没有可用文本模型时抛出可读错误。
 */
export async function rewritePromptWithSkill(input: RewritePromptWithSkillInput): Promise<string> {
  const choice = input.choice ?? await pickDefaultTextModel(input.llm)
  if (choice === undefined) throw new Error('当前没有可用的文本模型，无法按技能改写提示词')
  const built = buildMediaRewritePrompt({
    prompt: input.prompt,
    skillPrompt: input.skillPrompt,
    mediaMode: input.mediaMode,
    ...(input.skillName === undefined ? {} : { skillName: input.skillName }),
    ...(input.parameters === undefined ? {} : { parameters: input.parameters }),
  })
  const raw = input.textCall !== undefined
    ? await input.textCall(choice, built.input, built.system, input.signal)
    : await (async () => {
      const prepared = await input.llm.prepareCall(
        { provider: choice.provider, model: choice.model, maxTokens: MEDIA_REWRITE_MAX_TOKENS },
        input.signal,
      )
      const options: GenerateOptions = {
        ...prepared.config,
        messages: [createUserMessage({ content: [{ type: 'text', text: built.input }], source: { kind: 'user' } })],
        system: built.system,
        ...input.signal === undefined ? {} : { signal: input.signal },
      }
      const assembler = new BlockAssembler()
      for await (const chunk of prepared.stream(options)) assembler.push(chunk)
      return assembler.blocks()
        .filter((block): block is Extract<typeof block, { type: 'text' }> => block.type === 'text')
        .map(block => block.text)
        .join('')
    })()
  const text = raw
    .replace(/^```[a-zA-Z]*\s*\n?/u, '')
    .replace(/\n?```\s*$/u, '')
    .trim()
  if (text === '') throw new Error('模型没有返回改写后的提示词')
  return text
}
