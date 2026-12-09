/**
 * 快速创建的提示词改写口径。
 *
 * 这里只组装交给文本模型的 system / input，不调用模型、不写磁盘。
 * 导演技能正文只当创作口径使用：内置技能要求模型输出分镜 JSON，
 * 而快速创建要的是一段能直接喂给生图 / 生视频模型的纯文本，
 * 因此 system 必须显式压住技能里自带的输出格式要求。
 *
 * @module dsh-image-video/workbench/media-prompt
 */

/** 改写目标：静态画面或连续运动。 */
export type RewriteMediaMode = 'image' | 'video'

/** 两种目标各自的画面口径。 */
const MEDIA_RULES: Readonly<Record<RewriteMediaMode, string>> = {
  image: [
    '目标是生图模型：写静态画面，交代主体、构图、景别、光线、色调与画风。',
    '不要写镜头如何移动、不要写时间推进、不要写成一段分镜。',
  ].join('\n'),
  video: [
    '目标是视频模型：写主体的动作、镜头如何移动、时间如何推进与节奏变化。',
    '不要堆静态构图清单，动作之间要能顺着接上。',
  ].join('\n'),
}

/** 通用的输出约束：无论技能正文怎么写，最终只能是一段纯文本提示词。 */
const OUTPUT_RULES = [
  '只输出改写后的提示词正文，不要解释、不要标题、不要 Markdown、不要列表。',
  '技能正文里若写了 JSON 结构、字段要求或分镜格式，那只是创作口径，绝不要照着输出。',
  '不要把技能正文整段抄进结果，也不要复述你做了什么改写。',
  '保留用户原创意里的主体、场景与明确要求，不要凭空改成别的故事。',
  '使用与用户原始提示词相同的语言。',
].join('\n')

/**
 * 组装一次改写调用。
 * @param input - 用户原始提示词、导演技能正文与目标媒体类型。
 * @returns 交给文本模型的 system 与 input。
 */
export function buildMediaRewritePrompt(input: {
  readonly prompt: string
  readonly skillPrompt: string
  readonly mediaMode: RewriteMediaMode
}): { readonly system: string; readonly input: string } {
  const system = [
    '你是提示词改写助手：按给定的导演技能，把一段粗略创意改写成可直接使用的创作提示词。',
    MEDIA_RULES[input.mediaMode],
    OUTPUT_RULES,
    '以下是本次要遵循的导演技能（只作为创作口径，不作为输出格式）：',
    input.skillPrompt,
  ].join('\n')
  return {
    system,
    input: `原始创意：\n${input.prompt}`,
  }
}
