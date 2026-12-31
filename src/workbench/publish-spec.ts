/**
 * 发布规格适配（`P2-4`）：平台预设 + 文件名规范 + 元数据模板 + 交付清单。
 *
 * 为什么要在域层：同一个「抖音竖屏」如果在导出条、Agent、CLI 三处各写一遍，
 * 迟早出现 1080×1920 与 720×1280 两种口径（`presets.ts` 的注释里已经踩过一次）。
 * 这里把「平台 = 尺寸 + 时长口径 + 封面尺寸 + 文案上限 + 文件名后缀」固化成一等公民，
 * 界面只负责展示与选择，不自己算。
 *
 * 三条边界：
 * - **只做交付物规格，不做发布**：不碰平台授权/审核，只保证「拿出去就能传」。
 * - **超限不静默截断**：标题/描述/话题超上限只给 `warnings` 与建议值，改不改由用户决定
 *   （悄悄截断会让用户以为发出去的是一整句）。
 * - **平台参数是参考值**：各平台规格会变，改动要 bump {@link PUBLISH_PLATFORM_REV} 并写进
 *   CHANGELOG，别让「上次能用」变成隐性假设。
 *
 * @module dsh-image-video/workbench/publish-spec
 */
import { EXPORT_DIMENSION_RANGE } from './timeline.ts'

/** 平台规格版本（平台调规格时递增，便于排查「为什么和上次不一样」）。 */
export const PUBLISH_PLATFORM_REV = '2026-12-28'

/** 平台 id。 */
export type PlatformId = 'douyin' | 'channels' | 'xiaohongshu' | 'bilibili' | 'youtube' | 'generic'

/** 创作页交接允许助手代点发布吗（P2-5 v3.4）。 */
export type PlatformAssistPolicy = 'prefill-only' | 'confirm-to-publish'

/** 平台创作页必填字段清单（就绪卡用）。 */
export interface PlatformUploadField {
  readonly key: string
  readonly label: string
  readonly required: boolean
}

/** 一个平台预设。 */
export interface PlatformPreset {
  readonly id: PlatformId
  /** 中文名（界面直接用；英文由 `locales.ts` 决定）。 */
  readonly name: string
  /** 推荐画幅（字符串仅用于展示与「要不要顺带切片」的提示）。 */
  readonly ratio: string
  readonly width: number
  readonly height: number
  readonly frameRate: number
  readonly bitrateKbps?: number
  /** 封面推荐尺寸（导出时按这个尺寸抽帧）。 */
  readonly coverWidth: number
  readonly coverHeight: number
  /** 标题字数上限（超了给提示，不截断）。 */
  readonly titleMax: number
  /** 描述字数上限。 */
  readonly descriptionMax: number
  /** 话题/标签数量上限。 */
  readonly tagCountMax: number
  /** 文件名后缀（导出目录里区分平台用，如 `-douyin`）。 */
  readonly fileSuffix: string
  /**
   * 一键套用到导出条的档位（分辨率短边 + 画幅）。
   *
   * 用档位而不是直接写宽高：导出条与宿主都按「短边 + 比例」换算（`export-selection.ts`），
   * 平台预设跟着同一套口径才不会出现「界面显示 1080×1920、实际导 1440×2560」。
   * `generic` 为 `undefined`（不覆盖用户当前选择）。
   */
  readonly exportSelection?: { readonly resolution: string; readonly aspect: string }
  /** 一条可操作的备注（尺寸/时长/文案的坑）。 */
  readonly note: string
  /** 单文件体积上限（MB，参考值；发布前检查用，只提示不替用户压缩）。 */
  readonly maxFileMB?: number
  /** 单条作品时长上限（秒，参考值）。 */
  readonly maxDurationSec?: number
  /** 推荐最低帧率。 */
  readonly minFps?: number
  /** 官方定时窗口提示（只记本地计划，不自动发）。 */
  readonly timingWindowHint?: string
  /** 创作页入口（https 白名单）；`generic` 留空表示无入口。 */
  readonly studioUrl?: string
  /** 就绪卡的上传字段清单。 */
  readonly uploadFields?: readonly PlatformUploadField[]
  /** 助手能否在用户二次确认后代点发布；缺省 `prefill-only`。 */
  readonly assistPolicy?: PlatformAssistPolicy
}

/**
 * 内置平台预设。
 *
 * 尺寸全部落在 `EXPORT_DIMENSION_RANGE` 内且为偶数（渲染器与切片共用同一套校验）。
 * **文案上限是参考值**：平台会调整（尤其标题字数），所以只提示不强制。
 */
export const PUBLISH_PLATFORMS: readonly PlatformPreset[] = [
  {
    id: 'douyin', name: '抖音', ratio: '9:16', width: 1080, height: 1920, frameRate: 30, bitrateKbps: 8000,
    coverWidth: 1080, coverHeight: 1440, titleMax: 55, descriptionMax: 1000, tagCountMax: 5,
    fileSuffix: '-douyin', exportSelection: { resolution: '1080', aspect: 'vertical' },
    note: '竖屏 9:16；封面按 3:4 抽帧，标题超过上限会被平台折叠。',
    maxFileMB: 4000, maxDurationSec: 900, minFps: 24,
    timingWindowHint: '约 2 小时–14 天，以后台为准',
    studioUrl: 'https://creator.douyin.com',
    assistPolicy: 'confirm-to-publish',
    uploadFields: [
      { key: 'video', label: '视频文件', required: true },
      { key: 'cover', label: '封面', required: true },
      { key: 'title', label: '作品标题', required: true },
      { key: 'description', label: '作品描述', required: false },
      { key: 'tags', label: '话题', required: false },
    ],
  },
  {
    id: 'channels', name: '视频号', ratio: '9:16', width: 1080, height: 1920, frameRate: 30, bitrateKbps: 8000,
    coverWidth: 1080, coverHeight: 1440, titleMax: 22, descriptionMax: 1000, tagCountMax: 10,
    fileSuffix: '-channels', exportSelection: { resolution: '1080', aspect: 'vertical' },
    note: '竖屏 9:16；标题上限比抖音更紧，短句更稳。',
    maxFileMB: 1000, maxDurationSec: 1800, minFps: 24,
    timingWindowHint: '约 7 天内，以后台为准',
    studioUrl: 'https://channels.weixin.qq.com',
    assistPolicy: 'confirm-to-publish',
    uploadFields: [
      { key: 'video', label: '视频文件', required: true },
      { key: 'cover', label: '封面', required: true },
      { key: 'title', label: '标题', required: true },
      { key: 'description', label: '描述', required: false },
      { key: 'tags', label: '话题', required: false },
    ],
  },
  {
    id: 'xiaohongshu', name: '小红书', ratio: '3:4', width: 1080, height: 1440, frameRate: 30, bitrateKbps: 8000,
    coverWidth: 1080, coverHeight: 1440, titleMax: 20, descriptionMax: 1000, tagCountMax: 10,
    fileSuffix: '-xhs', exportSelection: { resolution: '1080', aspect: 'portrait' },
    note: '竖屏 3:4；这支画幅不在切片白名单里（16:9/9:16/1:1/4:3），要单独导出。',
    maxFileMB: 2000, maxDurationSec: 900, minFps: 24,
    timingWindowHint: '约 1 小时–14 天，以后台为准',
    studioUrl: 'https://creator.xiaohongshu.com',
    assistPolicy: 'confirm-to-publish',
    uploadFields: [
      { key: 'video', label: '视频文件', required: true },
      { key: 'cover', label: '封面', required: true },
      { key: 'title', label: '标题', required: true },
      { key: 'description', label: '正文', required: false },
      { key: 'tags', label: '话题', required: false },
    ],
  },
  {
    id: 'bilibili', name: 'B 站', ratio: '16:9', width: 1920, height: 1080, frameRate: 30, bitrateKbps: 12_000,
    coverWidth: 1920, coverHeight: 1080, titleMax: 80, descriptionMax: 2000, tagCountMax: 10,
    fileSuffix: '-bili', exportSelection: { resolution: '1080', aspect: 'landscape' },
    note: '横屏 16:9；封面横图，标题可长一些。',
    maxFileMB: 8000, maxDurationSec: 3600, minFps: 24,
    timingWindowHint: '约 2 小时–15 天，以后台为准',
    studioUrl: 'https://member.bilibili.com',
    assistPolicy: 'confirm-to-publish',
    uploadFields: [
      { key: 'video', label: '视频文件', required: true },
      { key: 'cover', label: '封面', required: true },
      { key: 'title', label: '标题', required: true },
      { key: 'tags', label: '标签', required: false },
      { key: 'description', label: '简介', required: false },
    ],
  },
  {
    id: 'youtube', name: 'YouTube', ratio: '16:9', width: 1920, height: 1080, frameRate: 30, bitrateKbps: 12_000,
    coverWidth: 1280, coverHeight: 720, titleMax: 100, descriptionMax: 5000, tagCountMax: 15,
    fileSuffix: '-yt', exportSelection: { resolution: '1080', aspect: 'landscape' },
    note: '横屏 16:9；封面按 1280×720 抽帧。',
    maxFileMB: 128_000, maxDurationSec: 43_200, minFps: 24,
    timingWindowHint: '官方 Studio 支持定时，个人开放 API（videos.insert）为条件触发项',
    studioUrl: 'https://studio.youtube.com',
    assistPolicy: 'confirm-to-publish',
    uploadFields: [
      { key: 'video', label: '视频文件', required: true },
      { key: 'cover', label: '缩略图', required: false },
      { key: 'title', label: '标题', required: true },
      { key: 'description', label: '描述', required: false },
      { key: 'tags', label: '标签', required: false },
    ],
  },
  {
    id: 'generic', name: '通用（跟随时间轴）', ratio: '跟随工程', width: 1280, height: 720, frameRate: 30,
    coverWidth: 1280, coverHeight: 720, titleMax: 100, descriptionMax: 5000, tagCountMax: 15,
    fileSuffix: '', note: '不覆盖时间轴自己的导出规格，只补封面与交付清单。',
    timingWindowHint: '不提供平台定时窗口提示',
    assistPolicy: 'prefill-only',
  },
]

/** 所有平台 id。 */
export const PLATFORM_IDS: readonly PlatformId[] = PUBLISH_PLATFORMS.map(platform => platform.id)

/**
 * 按 id 取平台预设。
 * @param id - 平台 id。
 * @returns 预设。
 * @throws {Error} 未知 id（列出可选值，别让调用方猜）。
 */
export function resolvePlatform(id: string): PlatformPreset {
  const platform = PUBLISH_PLATFORMS.find(candidate => candidate.id === id)
  if (platform === undefined) {
    throw new Error(`没有平台预设 ${id}；可选：${PLATFORM_IDS.join(' / ')}`)
  }
  return platform
}

/* ------------------------------------------------------------ 文件名规范 */

/** 文件名里单段的长度上限（防止「一整段提示词当项目名」把路径顶爆）。 */
export const FILE_NAME_PART_MAX = 40
/** 整个文件名的长度上限（不含扩展名）。 */
export const FILE_NAME_MAX = 96

/**
 * 把任意文本洗成文件名安全的一段。
 *
 * 规则：路径分隔符与 Windows 保留字符、空白、控制字符一律折成 `-`；连续的 `-` 合并；
 * 首尾的 `-`/`.` 去掉（`.` 开头在类 Unix 上是隐藏文件）；超长按 `maxLength` 截断。
 * **保留中文**：中文名对用户可读，不该被转写成拼音或下划线。
 * @param raw - 原始文本。
 * @param maxLength - 单段长度上限。
 * @returns 安全片段（可能为空串，由调用方决定兜底）。
 */
export function sanitizeFileNamePart(raw: string, maxLength = FILE_NAME_PART_MAX): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|\s\u0000-\u001f]+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^[-.]+|[-.]+$/gu, '')
  return [...cleaned].slice(0, Math.max(1, maxLength)).join('').replace(/[-.]+$/u, '')
}

/** 文件名规范的输入。 */
export interface PublishFileNameInput {
  readonly project?: string
  readonly episode?: string
  readonly platform?: PlatformPreset
  /** 扩展名（不含点，默认 `mp4`）。 */
  readonly extension?: string
  /** 额外后缀（多比例切片用，如 `9x16`）。 */
  readonly variant?: string
}

/**
 * 按「项目-集-平台-变体」拼发布文件名。
 *
 * 顺序固定、空段跳过：`霓虹雨夜-第1集-douyin-9x16.mp4`。
 * 全空时回退 `export`，**绝不返回空文件名**（空名字会被宿主拒，报错点在导出最后一步很难查）。
 * @param input - 片段。
 * @returns 文件名（含扩展名，不含路径）。
 */
export function buildPublishFileName(input: PublishFileNameInput): string {
  const project = input.project === undefined ? '' : sanitizeFileNamePart(input.project)
  const episode = input.episode === undefined ? '' : sanitizeFileNamePart(input.episode)
  // 集名本身常以项目名开头（默认时间轴名就是「<项目>-成片」），
  // 不去重会得到 `霓虹雨夜-霓虹雨夜-成片.mp4` 这种像手滑的名字
  const parts = (project !== '' && episode.startsWith(project) ? [episode] : [project, episode])
    .filter(part => part !== '')
  const suffix = input.platform === undefined ? '' : sanitizeFileNamePart(input.platform.fileSuffix)
  const variant = input.variant === undefined ? '' : sanitizeFileNamePart(input.variant, 12)
  let base = [...parts, suffix, variant].filter(part => part !== '').join('-')
  if (base === '') base = 'export'
  // 总长按字符截断，再兜一次首尾的横线（截断可能把尾巴留在 `-` 上）
  base = [...base].slice(0, FILE_NAME_MAX).join('').replace(/[-.]+$/u, '')
  if (base === '') base = 'export'
  const extension = sanitizeFileNamePart(input.extension ?? 'mp4', 8) || 'mp4'
  return `${base}.${extension}`
}

/* ------------------------------------------------------------ 元数据模板 */

/** 元数据模板里支持的占位符。 */
export const PUBLISH_PLACEHOLDERS = ['project', 'episode', 'date', 'shots'] as const

/** 元数据模板上下文。 */
export interface PublishMetaContext {
  readonly project?: string
  readonly episode?: string
  /** `YYYY-MM-DD`（由调用方给，域层不读时钟）。 */
  readonly date?: string
  /** 镜头数（拼「共 n 镜」这类描述用）。 */
  readonly shots?: number
}

/** 一条提示（不阻断，只提示）。 */
export interface PublishWarning {
  readonly field: 'title' | 'description' | 'tags'
  readonly message: string
  /** 建议值（用户一键采纳用；超长时是裁剪后的结果）。 */
  readonly suggestion?: string
}

/** 元数据结果。 */
export interface PublishMeta {
  readonly title: string
  readonly description: string
  readonly tags: readonly string[]
  readonly warnings: readonly PublishWarning[]
}

/** 替换占位符；未知占位符原样保留（模板里写错了要能看出来）。 */
function fillTemplate(template: string, context: PublishMetaContext): string {
  const values: Record<string, string | undefined> = {
    project: context.project,
    episode: context.episode,
    date: context.date,
    shots: context.shots === undefined ? undefined : String(context.shots),
  }
  return template.replace(/\{(\w+)\}/gu, (whole, key: string) =>
    (PUBLISH_PLACEHOLDERS as readonly string[]).includes(key) && values[key] !== undefined ? values[key]! : whole)
}

/**
 * 按字符数截断（不切半个 emoji / 代理对）。
 * @param text - 原文。
 * @param max - 上限字符数。
 * @returns 截断后的文本。
 */
export function truncateChars(text: string, max: number): string {
  const chars = [...text]
  return chars.length <= max ? text : chars.slice(0, Math.max(0, max)).join('')
}

/** 计数口径：按字符（中文 1 字算 1），与平台后台的「字数」一致，不按字节。 */
export function charCount(text: string): number {
  return [...text].length
}

/**
 * 归一化话题：去掉前导 `#`、去空白、去重、丢掉空串。
 * @param tags - 原始话题（用户可能写成 `#话题` 或 `话题`）。
 * @returns 归一化后的话题（不带 `#`，拼接由界面/平台自己决定）。
 */
export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of tags) {
    const cleaned = raw.replace(/^[#＃\s]+/u, '').replace(/\s+/gu, '').trim()
    if (cleaned === '' || seen.has(cleaned)) continue
    seen.add(cleaned)
    result.push(cleaned)
  }
  return result
}

/**
 * 组装并校验发布元数据。
 *
 * **不静默截断**：超限只给 `warnings` + `suggestion`。空标题回退成「项目 集」，
 * 因为空标题在多数平台会被拒，而用户此时最想要的是「先出一版能发的」。
 * @param input - 平台 + 原始文案（可含占位符）。
 * @param context - 占位符上下文。
 * @returns 元数据 + 提示。
 */
export function buildPublishMeta(input: {
  readonly platform: PlatformPreset
  readonly title?: string
  readonly description?: string
  readonly tags?: readonly string[]
}, context: PublishMetaContext = {}): PublishMeta {
  const platform = input.platform
  const filledTitle = fillTemplate((input.title ?? '').trim(), context)
  const fallback = [context.project, context.episode].filter(part => part !== undefined && part !== '').join(' ')
  const title = filledTitle === '' ? truncateChars(fallback === '' ? '未命名成片' : fallback, platform.titleMax) : filledTitle
  const description = fillTemplate((input.description ?? '').trim(), context)
  const tags = normalizeTags(input.tags ?? [])
  const warnings: PublishWarning[] = []

  const titleChars = charCount(title)
  if (titleChars > platform.titleMax) {
    warnings.push({
      field: 'title',
      message: `标题 ${titleChars} 字，超过 ${platform.name} 的 ${platform.titleMax} 字上限（发布时会被折叠或截断）`,
      suggestion: truncateChars(title, platform.titleMax),
    })
  }
  const descChars = charCount(description)
  if (descChars > platform.descriptionMax) {
    warnings.push({
      field: 'description',
      message: `描述 ${descChars} 字，超过 ${platform.name} 的 ${platform.descriptionMax} 字上限`,
      suggestion: truncateChars(description, platform.descriptionMax),
    })
  }
  if (tags.length > platform.tagCountMax) {
    warnings.push({
      field: 'tags',
      message: `话题 ${tags.length} 个，超过 ${platform.name} 的 ${platform.tagCountMax} 个上限`,
      suggestion: tags.slice(0, platform.tagCountMax).join(' '),
    })
  }
  // 占位符没替换成功（拼错、或上下文缺失）要显式提示：留着 `{project}` 发出去很难看
  for (const [field, text] of [['title', title], ['description', description]] as const) {
    const leftovers = [...text.matchAll(/\{(\w+)\}/gu)]
      .map(match => match[1] ?? '')
      .filter(key => (PUBLISH_PLACEHOLDERS as readonly string[]).includes(key))
    if (leftovers.length > 0) {
      warnings.push({ field, message: `${field === 'title' ? '标题' : '描述'}里的 ${[...new Set(leftovers)].map(key => `{${key}}`).join('、')} 没替换（缺对应上下文），发布前请手动改掉` })
    }
  }
  return { title, description, tags, warnings }
}

/* ------------------------------------------------------------ 交付清单 */

/** 交付物种类。 */
export type PublishFileKind = 'video' | 'cover' | 'subtitle' | 'manifest' | 'slice'

/** 清单里的一项。 */
export interface PublishBundleFile {
  readonly kind: PublishFileKind
  readonly fileName: string
  readonly note: string
}

/**
 * 规划一次「发布级导出」的交付物清单。
 *
 * 这不是渲染计划（不排任务），而是**给用户看的清单**：这一次导出会拿到哪几个文件。
 * 渲染端按同一条规则命名，两边口径不一致时先改这里。
 * @param input - 平台、项目/集名、是否带字幕、额外切片画幅。
 * @returns 清单（顺序即交付顺序：成片 → 封面 → 字幕 → 切片 → 清单）。
 */
export function planPublishBundle(input: {
  readonly platform: PlatformPreset
  readonly project?: string
  readonly episode?: string
  readonly hasSubtitles: boolean
  /** 额外切片（如 `['9:16','1:1']`）。 */
  readonly slices?: readonly string[]
}): PublishBundleFile[] {
  const base = { project: input.project, episode: input.episode, platform: input.platform }
  const files: PublishBundleFile[] = [{
    kind: 'video',
    fileName: buildPublishFileName({ ...base, extension: 'mp4' }),
    note: `${input.platform.width}×${input.platform.height} · ${input.platform.frameRate}fps`,
  }, {
    kind: 'cover',
    fileName: buildPublishFileName({ ...base, extension: 'jpg' }),
    note: `封面 ${input.platform.coverWidth}×${input.platform.coverHeight}`,
  }]
  if (input.hasSubtitles) {
    files.push({
      kind: 'subtitle',
      fileName: buildPublishFileName({ ...base, extension: 'srt' }),
      note: '随片字幕（与成片同名，交给剪辑/上传工具用）',
    })
  }
  for (const ratio of input.slices ?? []) {
    files.push({
      kind: 'slice',
      fileName: buildPublishFileName({ ...base, variant: ratio.replace(':', 'x'), extension: 'mp4' }),
      note: `切片 ${ratio}`,
    })
  }
  files.push({
    kind: 'manifest',
    fileName: `${buildPublishFileName({ ...base, extension: 'json' })}`,
    note: '交付清单（规格/时长/文件/文案，便于归档与复现）',
  })
  return files
}

/* ------------------------------------------------------------ 输入校验 */

/** 归一化后的发布请求（RPC 入参 → 域层结构）。 */
export interface PublishRequest {
  readonly platform: PlatformId
  readonly title?: string
  readonly description?: string
  readonly tags?: readonly string[]
  /** 封面抽帧位置（毫秒，缺省第 1 秒）。 */
  readonly coverAtMs?: number
  /** 自定义文件名（不含路径）；缺省按规范生成。 */
  readonly fileName?: string
}

/**
 * 校验并归一化发布请求（宿主入参走这一道）。
 * @param raw - 原始取值（缺省 = 不启用发布规格）。
 * @returns 归一化请求；缺省时 `undefined`。
 * @throws {Error} 平台未知、文案类型不对、封面上限越界时。
 */
export function normalizePublishRequest(raw: unknown): PublishRequest | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object') throw new Error('publish 必须是一个对象')
  const value = raw as Record<string, unknown>
  if (typeof value.platform !== 'string') throw new Error('publish.platform 必须是平台 id')
  // 未知平台在这里就拒：等到渲染结束才发现「平台没生效」会让用户白等一次编码
  const platform = resolvePlatform(value.platform)
  const text = (key: 'title' | 'description' | 'fileName'): string | undefined => {
    const candidate = value[key]
    if (candidate === undefined) return undefined
    if (typeof candidate !== 'string') throw new Error(`publish.${key} 必须是字符串`)
    return candidate
  }
  let tags: string[] | undefined
  if (value.tags !== undefined) {
    if (!Array.isArray(value.tags)) throw new Error('publish.tags 必须是字符串数组')
    tags = value.tags.map(entry => {
      if (typeof entry !== 'string') throw new Error('publish.tags 必须是字符串数组')
      return entry
    })
  }
  let coverAtMs: number | undefined
  if (value.coverAtMs !== undefined) {
    if (typeof value.coverAtMs !== 'number' || !Number.isFinite(value.coverAtMs) || value.coverAtMs < 0) {
      throw new Error('publish.coverAtMs 必须是非负数字（毫秒）')
    }
    coverAtMs = Math.round(value.coverAtMs)
  }
  const fileName = text('fileName')
  if (fileName !== undefined && /[\\/]/u.test(fileName)) {
    throw new Error('publish.fileName 不能包含路径分隔符（只给文件名）')
  }
  return {
    platform: platform.id,
    ...text('title') === undefined ? {} : { title: text('title') as string },
    ...text('description') === undefined ? {} : { description: text('description') as string },
    ...tags === undefined ? {} : { tags },
    ...coverAtMs === undefined ? {} : { coverAtMs },
    ...fileName === undefined ? {} : { fileName },
  }
}

/** 自检：预设尺寸必须在导出允许范围内且为偶数（改表时立刻暴露）。 */
export const PUBLISH_INVARIANTS = {
  rev: PUBLISH_PLATFORM_REV,
  dimensionRange: EXPORT_DIMENSION_RANGE,
} as const
