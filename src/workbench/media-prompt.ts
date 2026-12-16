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
import { referenceImagePromptLabelList } from './reference-images.ts'

/** 改写目标：静态画面或连续运动。 */
export type RewriteMediaMode = 'image' | 'video'

/**
 * 本次生成请求已经选定的参数。只作为提示词改写时的约束交给文本模型，
 * 让模型按参考图、画幅、模型与风格协调画面，而不是只看到一段原始提示词。
 */
export interface MediaPromptParameters {
  /** 本次实际使用的服务商（只作能力参照，不写进提示词）。 */
  readonly provider?: string
  /** 本次实际使用的图像/视频模型（只作能力参照，不写进提示词）。 */
  readonly model?: string
  /** 本次选定的尺寸/比例，例如 `1280*720` 或 `16:9`。 */
  readonly size?: string
  /** 本次选定的风格标签，例如「摄影」「插画」。 */
  readonly style?: string
  /** 本次参考图张数（图片：有序参考图，首张底图；视频：额外参考图素材）。 */
  readonly referenceImages?: number
  /** 视频：是否存在用户上传的首帧图片。 */
  readonly firstFrame?: boolean
  /** 视频：是否存在用户上传的尾帧图片。 */
  readonly lastFrame?: boolean
  /** 视频：参考视频模式——续写或复刻（仅存在参考视频时出现）。 */
  readonly referenceVideoMode?: 'continuation' | 'replicate'
  /** 视频：续写时是否把参考视频尾帧作为新视频首帧锚点。 */
  readonly referenceVideoTailAsFirstFrame?: boolean
  /** 视频：本次生成的宽高比。 */
  readonly aspectRatio?: string
  /** 视频：本次生成的时长（秒；`-1` / `auto` 表示跟随参考视频）。 */
  readonly duration?: number | string
  /** 视频：本次生成的分辨率档位。 */
  readonly resolution?: string
}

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

/** 图片提示词的输出约束：无论技能正文怎么写，最终只能是一段纯文本提示词。 */
const IMAGE_OUTPUT_RULES = [
  '只输出改写后的提示词正文，不要解释、不要标题、不要 Markdown、不要列表。',
  '技能正文里若写了 JSON 结构、字段要求或分镜格式，那只是创作口径，绝不要照着输出。',
  '不要把技能正文整段抄进结果，也不要复述你做了什么改写。',
  '保留用户原创意里的主体、场景与明确要求，不要凭空改成别的故事。',
  '使用与用户原始提示词相同的语言。',
].join('\n')

/** 视频提示词的输出约束：正文 + 宿主追加的 Generation Settings；素材一律自然语言。 */
const VIDEO_OUTPUT_RULES = [
  '除宿主追加的 Generation Settings 段外，只输出改写后的提示词正文，不要解释、不要标题、不要 Markdown、不要列表。',
  '提示词必须使用自然语言描述素材角色（如“以首帧图片中的人物为主体”“参考视频中的运镜与动作编排”），禁止使用 @图片1、@视频1 这类 @ 编号语法。',
  '技能正文里若写了 JSON 结构、字段要求或分镜格式，那只是创作口径，绝不要照着输出。',
  '不要把技能正文整段抄进结果，也不要复述你做了什么改写。',
  '保留用户原创意里的主体、场景与明确要求，不要凭空改成别的故事。',
  '使用与用户原始提示词相同的语言（没有明确要求时默认中文）。',
  'Generation Settings 段由宿主追加；你输出的正文里不要重复该段，也不要输出模型名、服务商名或 API 信息。',
].join('\n')

/** 把时长格式化为 Generation Settings 里的可读值。 */
function formatDuration(duration: number | string | undefined): string {
  if (duration === undefined || duration === '') return 'auto'
  if (typeof duration === 'string') return duration
  if (duration === -1) return 'auto'
  return `${duration}s`
}

/**
 * 生成最终视频提示词末尾的 Generation Settings 段（由宿主统一追加，避免模型编造参数）。
 * @param parameters - 本次视频生成参数。
 * @returns 固定格式的 Generation Settings 段。
 */
export function formatGenerationSettings(parameters: MediaPromptParameters = {}): string {
  const aspectRatio = parameters.aspectRatio === undefined || parameters.aspectRatio === '' ? 'auto' : parameters.aspectRatio
  const resolution = parameters.resolution === undefined || parameters.resolution === '' ? 'auto' : parameters.resolution
  const model = parameters.model === undefined || parameters.model === '' ? 'auto' : parameters.model
  return [
    'Generation Settings',
    `- Aspect Ratio: ${aspectRatio}`,
    `- Duration: ${formatDuration(parameters.duration)}`,
    `- Resolution: ${resolution}`,
    `- Model: ${model}`,
  ].join('\n')
}

/** 图片提示词参数段：把已选的参考图/尺寸/风格/模型/服务商交给文本模型。 */
function imageParameterSection(input: {
  readonly skillName?: string
  readonly parameters?: MediaPromptParameters
}): string[] {
  const lines: string[] = []
  if (input.skillName !== undefined && input.skillName !== '') lines.push(`- 提示词辅助 skill：${input.skillName}`)
  if (input.parameters?.referenceImages !== undefined && input.parameters.referenceImages > 0) {
    const labels = referenceImagePromptLabelList(input.parameters.referenceImages)
    lines.push(`- 参考图：${input.parameters.referenceImages} 张（${labels}；第 1 张作为底图，其余按顺序作为风格/脸部等参考）`)
  }
  if (input.parameters?.size !== undefined && input.parameters.size !== '') lines.push(`- 画面尺寸：${input.parameters.size}`)
  if (input.parameters?.style !== undefined && input.parameters.style !== '') lines.push(`- 图像风格：${input.parameters.style}`)
  if (input.parameters?.model !== undefined && input.parameters.model !== '') lines.push(`- 图像模型：${input.parameters.model}（只作能力参照，不要写进提示词）`)
  if (input.parameters?.provider !== undefined && input.parameters.provider !== '') lines.push(`- 服务商：${input.parameters.provider}（只作能力参照，不要写进提示词）`)
  return lines.length === 0
    ? []
    : [
        '以下是本次生成请求已经选定的参数，请让提示词与之协调（参考图与画幅要体现在画面描述里；不要照抄参数清单、模型名或服务商名）：',
        ...lines,
      ]
}

/** 视频提示词参数段：素材角色 + 高级参数（Generation Settings 值）。 */
function videoParameterSection(input: {
  readonly skillName?: string
  readonly parameters?: MediaPromptParameters
}): string[] {
  const parameters = input.parameters
  if (parameters === undefined) return []
  const materialLines: string[] = []
  if (input.skillName !== undefined && input.skillName !== '') materialLines.push(`- 提示词辅助 skill：${input.skillName}`)
  if (parameters.referenceImages !== undefined && parameters.referenceImages > 0) {
    const labels = referenceImagePromptLabelList(parameters.referenceImages)
    materialLines.push(`- 参考图素材：${parameters.referenceImages} 张（${labels}；用于锁定人物身份、外观或风格，替换人物时可按“参考图1”等自然语言编号说明用途；禁止 @ 编号语法）`)
  }
  if (parameters.firstFrame === true) materialLines.push('- 首帧素材：用户提供，作为视频起始画面锚点。')
  if (parameters.lastFrame === true) materialLines.push('- 尾帧素材：用户提供，作为视频结束画面锚点。')
  if (parameters.firstFrame === true && parameters.lastFrame === true) {
    materialLines.push('- 首尾帧同时存在：提示词必须描述从首帧到尾帧的动作、镜头与画面过渡过程。')
  }
  if (parameters.referenceVideoMode === 'continuation') {
    materialLines.push('- 参考视频（续写模式）：作为续写模板，保持人物/场景/镜头与画风连续。')
    if (parameters.referenceVideoTailAsFirstFrame === true) {
      materialLines.push('- 参考视频尾帧：已作为新视频首帧的延续锚点（动作与构图延续）。')
    }
    if (parameters.firstFrame === true) {
      materialLines.push('- 参考视频尾帧与用户首帧同时存在：参考视频尾帧作为动作/构图的延续锚点，用户首帧作为身份/场景的覆盖锚点；提示词必须明确两者关系（例如“以参考视频尾帧的构图和动作为基础，将主体替换为首帧图片中的人物”）。')
    }
  }
  if (parameters.referenceVideoMode === 'replicate') {
    materialLines.push('- 参考视频（复刻模式）：作为复刻模板；提示词必须明确参考维度（运镜复刻 / 动作编排复刻 / 人物替换），并把用户提示词中的“换成/替换”等要求整合进复刻指令。')
  }
  const settingLines = [
    `- Aspect Ratio: ${parameters.aspectRatio === undefined || parameters.aspectRatio === '' ? 'auto' : parameters.aspectRatio}`,
    `- Duration: ${formatDuration(parameters.duration)}`,
    `- Resolution: ${parameters.resolution === undefined || parameters.resolution === '' ? 'auto' : parameters.resolution}`,
    `- Model: ${parameters.model === undefined || parameters.model === '' ? 'auto' : parameters.model}`,
    ...parameters.provider === undefined || parameters.provider === '' ? [] : [`- 服务商：${parameters.provider}（只作能力参照，不要写进提示词）`],
  ]
  const sections: string[] = []
  if (materialLines.length > 0) {
    sections.push('以下是本次视频生成已经选定的素材角色，请在提示词中用自然语言描述素材关系（禁止使用 @ 编号语法）：', ...materialLines)
  }
  sections.push('以下是本次视频生成的 Generation Settings 参数；最终提示词末尾的 Generation Settings 段由宿主追加，你只需让画面与这些参数协调，正文里不要重复该段：', ...settingLines)
  return sections
}

/**
 * 组装一次改写调用。
 * @param input - 用户原始提示词、导演技能正文与目标媒体类型。
 * @returns 交给文本模型的 system 与 input。
 */
export function buildMediaRewritePrompt(input: {
  readonly prompt: string
  readonly skillPrompt: string
  readonly mediaMode: RewriteMediaMode
  /** 本次提示词辅助 skill 的名称（可选，用于让模型知道加载的是哪一个 skill）。 */
  readonly skillName?: string
  /** 本次生图/生视频已选定的参数（参考图、尺寸、模型、风格等）。 */
  readonly parameters?: MediaPromptParameters
}): { readonly system: string; readonly input: string } {
  const isVideo = input.mediaMode === 'video'
  const parameterSection = isVideo
    ? videoParameterSection(input)
    : imageParameterSection(input)
  const system = [
    isVideo
      ? '你是视频提示词改写助手：根据原始创意、素材角色与生成参数，把用户输入改写成可直接使用的视频提示词。'
      : '你是提示词改写助手：按给定的导演技能，把一段粗略创意改写成可直接使用的创作提示词。',
    MEDIA_RULES[input.mediaMode],
    isVideo ? VIDEO_OUTPUT_RULES : IMAGE_OUTPUT_RULES,
    ...parameterSection,
    isVideo
      ? '以下是本次要遵循的视频提示词辅助 skill（只作为创作口径，不作为输出格式）：'
      : '以下是本次要遵循的导演技能（只作为创作口径，不作为输出格式）：',
    input.skillPrompt,
  ].join('\n')
  return {
    system,
    input: `原始创意：\n${input.prompt}`,
  }
}
