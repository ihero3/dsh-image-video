/**
 * 审片包（`P2-3` L1 的本地侧）。
 *
 * 交付形态是**一个目录里的三件套**：`proxy.mp4` + 同名 `.srt` + `<同名>.review.json`。
 * 这里只做纯计算（清单内容 / 代理档位 / 评论校验），不碰文件系统，也没有任何网络与账号概念：
 * 能不能把 proxy 传出去、评论怎么回来，是 L1 的后端那一半（见 `docs/P2-3-云端协作立项.md`）。
 *
 * 三条纪律（与 ASR 那套同源）：
 * - **不编时间码**：评论的 `atMs` 越界就拒，不夹到边界——夹出来的位置是假的，评审人会对错地方。
 * - **不认识的目标就拒**：`targetId` 不在本包的 `targets` 里就报出来，不塞进「整条时间轴」凑数。
 * - **不静默丢**：每一条被拒的评论都要有 `index` + `reason`，界面能点名说清楚哪条没进来。
 */
import { safeName } from './file-names.ts'
import { timelineDurationMs, type TimelineClip, type TimelineRecord, type TimelineTrack } from './timeline.ts'

/** 审片清单的格式版本（与项目包的 `formatVersion` 各自演进，别混用）。 */
export const REVIEW_FORMAT_VERSION = 1

/** 代理视频的档位：审片只求「看得清、传得动」，不追画质。 */
export const REVIEW_PROXY_BITRATE_KBPS = 800
/** 代理视频长边上限（短边按原画幅等比算，不拉伸）。 */
export const REVIEW_PROXY_MAX_SIDE = 640

/** 单条评论正文上限。 */
export const MAX_REVIEW_BODY = 2000
/** 作者名上限。 */
export const MAX_REVIEW_AUTHOR = 60
/** 一包最多收多少条评论（挡住畸形载荷）。 */
export const MAX_REVIEW_NOTES = 500

/**
 * 评论锚点：`shot` = 分镜（`clip.shotId`），`clip` = 没有 `shotId` 的原始片段，
 * `timeline` = 整条时间轴（不定位到某一段，`atMs` 可选）。
 */
export type ReviewTargetKind = 'shot' | 'clip' | 'timeline'

/** 审片清单里列出的锚点（网页端据此生成「这一镜」的留言入口）。 */
export interface ReviewTarget {
  readonly targetKind: Exclude<ReviewTargetKind, 'timeline'>
  readonly targetId: string
  /** 第几个（从 1 开始，按时间轴起点排序；网页端显示「镜头 3」）。 */
  readonly index: number
  readonly startMs: number
  readonly endMs: number
}

/** 一条评审意见。 */
export interface ReviewNote {
  readonly id: string
  readonly targetKind: ReviewTargetKind
  readonly targetId: string
  /** 时间轴内的毫秒位置；不给就是「针对整段」。 */
  readonly atMs?: number
  readonly author: string
  readonly body: string
  /** 只在拿到**合法**时间时才写，解析不出来就不写（不拿导入时间顶替）。 */
  readonly createdAt?: string
  readonly resolved?: boolean
}

/**
 * 本地保存的评论（一条时间轴一份，整份覆盖）。
 *
 * 评论**不进** `timeline.json`：它是评审人对画面的意见，不是渲染输入；混进去会让
 * 每次渲染的输入指纹跟着评论变（导出结果没变却像「素材改了」）。
 */
export interface ReviewNotesRecord {
  readonly timelineId: string
  readonly notes: readonly ReviewNote[]
  readonly updatedAt: string
}

/**
 * 已经发出去的审片链接。
 *
 * **一条时间轴可以有多条链接**：一次审片一条（改了剪辑就重新发一条），旧链接上收到的意见
 * 时间码才对得上当时那版画面。这也是不存 `manageToken` 的原因——本机不需要再去改已发出去的内容。
 *
 * 存 `workbench.json` 而不是 `timeline.json`：链接不是渲染输入，混进去会让导出指纹跟着变。
 */
export interface ReviewShare {
  readonly timelineId: string
  readonly reviewId: string
  /** 发给评审人的地址（链接即凭据，不含任何账号）。 */
  readonly reviewUrl: string
  /** 当时代理视频的文件名：多条链接并存时靠它分辨是哪一版。 */
  readonly fileName: string
  readonly targetCount: number
  readonly noteCount: number
  readonly createdAt: string
}

/** 本地保存的审片链接（一条时间轴一份，整份覆盖）。 */
export interface ReviewSharesRecord {
  readonly timelineId: string
  readonly shares: readonly ReviewShare[]
  readonly updatedAt: string
}

/** 一条时间轴最多留几条历史链接（反复点「上传」不该把 workbench.json 撑大）。 */
export const MAX_REVIEW_SHARES = 10

/**
 * 上传成功后拿到的结果（客户端只用得到其中一部分，形状放在这里让浏览器侧不必引
 * `review-upload.ts`——那个模块要 `node:fs`，进 chunk 就是错）。
 */
export interface ReviewUploadResult {
  readonly reviewId: string
  readonly reviewUrl: string
  readonly uploadedBytes: number
  readonly subtitleUploaded: boolean
  readonly notesImported: number
  /** 后端拒收的已有评论（`reason` 照抄后端六个字符串），界面要点名。 */
  readonly notesSkipped: readonly { readonly index: number; readonly reason: string }[]
}

/**
 * 追加一条链接（新的排最前，超出上限丢最旧的）。
 * @param existing - 已有链接。
 * @param share - 新链接。
 * @returns 新数组（不改原数组）。
 */
export function appendReviewShare(existing: readonly ReviewShare[], share: ReviewShare): ReviewShare[] {
  return [share, ...existing.filter(entry => entry.reviewId !== share.reviewId)].slice(0, MAX_REVIEW_SHARES)
}

/**
 * 一个片段在评论里的归属：与 {@link planReviewTargets} 同一口径
 * （有 `shot.id` 就是 `shot`，否则是 `clip`）。
 * @param clip - 视频轨上的片段。
 * @returns 评论锚点（`kind` + `id`）。
 */
export function clipReviewTarget(clip: TimelineClip): {
  readonly targetKind: 'shot' | 'clip'
  readonly targetId: string
} {
  return clip.shotId === undefined
    ? { targetKind: 'clip', targetId: clip.id }
    : { targetKind: 'shot', targetId: clip.shotId }
}

/**
 * 落在某个片段上的评论（时间轴角标用）。
 * @param notes - 全部评论。
 * @param clip - 目标片段。
 * @returns 属于这个片段的评论（顺序保持原样）。
 */
export function notesForClip(notes: readonly ReviewNote[], clip: TimelineClip): ReviewNote[] {
  const target = clipReviewTarget(clip)
  return notes.filter(note => note.targetKind === target.targetKind && note.targetId === target.targetId)
}

/** 审片清单（`review.json` 的内容）。 */
export interface ReviewManifest {
  readonly formatVersion: number
  readonly plugin: 'dsh-image-video'
  readonly kind: 'review-package'
  readonly exportedAt: string
  readonly project: { readonly id: string; readonly name: string }
  readonly timeline: {
    readonly id: string
    readonly name: string
    readonly durationMs: number
    readonly frameRate: number
  }
  readonly proxy: {
    readonly fileName: string
    readonly width: number
    readonly height: number
    readonly bitrateKbps: number
  }
  /** 随片字幕：时间轴没有字幕片段时为 `null`（不写一个不存在的文件名）。 */
  readonly subtitle: { readonly fileName: string } | null
  readonly targets: readonly ReviewTarget[]
  readonly notes: readonly ReviewNote[]
}

/** 代理规格（渲染器认的 `TimelineExportFormat` 子集）。 */
export interface ReviewProxyFormat {
  readonly width: number
  readonly height: number
  readonly frameRate: number
  readonly bitrateKbps: number
}

/** 取偶数（yuv420p 要求宽高为偶数，奇数会被 ffmpeg 直接拒）。 */
function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2)
}

/**
 * 按时间轴画幅算代理档位：长边压到 {@link REVIEW_PROXY_MAX_SIDE}，短边等比，全部取偶。
 * @param timeline - 要审的时间轴。
 * @returns 代理规格（帧率沿用时间轴，不另设——代理与成片帧对齐才能逐帧对照）。
 */
export function buildReviewProxyFormat(timeline: TimelineRecord): ReviewProxyFormat {
  const format = timeline.exportFormat
  const width = format === undefined || format.width <= 0 ? 1280 : format.width
  const height = format === undefined || format.height <= 0 ? 720 : format.height
  const frameRate = timeline.frameRate > 0 ? Math.round(timeline.frameRate) : 30
  if (width >= height) {
    return {
      width: even(REVIEW_PROXY_MAX_SIDE),
      height: even(REVIEW_PROXY_MAX_SIDE * (height / width)),
      frameRate, bitrateKbps: REVIEW_PROXY_BITRATE_KBPS,
    }
  }
  return {
    width: even(REVIEW_PROXY_MAX_SIDE * (width / height)),
    height: even(REVIEW_PROXY_MAX_SIDE),
    frameRate, bitrateKbps: REVIEW_PROXY_BITRATE_KBPS,
  }
}

/**
 * 从时间轴的画面片段推出评论锚点：按起点排序，有 `shotId` 的算「分镜」，否则算「片段」。
 *
 * 只取视频轨：音频轨与字幕轨的时间段对评审人没有意义（他们看的是画面）。
 * @param timeline - 要审的时间轴。
 * @returns 锚点列表（可能为空：空时间轴不该生成审片包，调用方负责拦）。
 */
export function planReviewTargets(timeline: TimelineRecord): ReviewTarget[] {
  const video: TimelineTrack[] = timeline.tracks.filter(track => track.kind === 'video')
  const entries = video.flatMap(track => track.clips).map(clip => ({
    // 变速片段的**时间轴占用**是 `durationMs / speed`，锚点必须用口径一致的时长
    startMs: clip.startMs,
    endMs: clip.startMs + Math.max(1, Math.round(clip.durationMs / (clip.speed ?? 1))),
    shotId: clip.shotId,
    clipId: clip.id,
  }))
  return entries
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)
    .map((entry, position) => ({
      targetKind: entry.shotId === undefined ? 'clip' as const : 'shot' as const,
      targetId: entry.shotId ?? entry.clipId,
      index: position + 1,
      startMs: entry.startMs,
      endMs: entry.endMs,
    }))
}

/**
 * 审片包的规范文件名（只给文件名，落盘前仍要过 `safeOutputFileName`）。
 * @param input.projectName - 项目名（区分不同项目的同集）。
 * @param input.timelineName - 时间轴名。
 * @returns 形如 `霓虹雨夜-第1集-审片.mp4`。
 */
export function buildReviewFileName(input: { projectName: string; timelineName: string }): string {
  const project = safeName(input.projectName)
  const timeline = safeName(input.timelineName)
  return `${project === '' ? '项目' : project}-${timeline === '' ? '时间轴' : timeline}-审片.mp4`
}

/** 代理文件名去掉扩展名就是字幕与清单的基名。 */
function baseOf(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '')
}

/** 时间轴里是否有可写的字幕（与渲染器「有字幕片段才写 srt」同一判据）。 */
function hasSubtitles(timeline: TimelineRecord): boolean {
  return timeline.tracks
    .filter(track => track.kind === 'subtitle')
    .flatMap(track => track.clips)
    .some(clip => (clip.text ?? '').trim() !== '')
}

/**
 * 组一份审片清单。
 * @param input.timeline - 要审的时间轴。
 * @param input.project - 所属项目（id + 名字，用于换机后辨认）。
 * @param input.fileName - 代理文件名（`buildReviewFileName` 的结果，已落盘的名字）。
 * @param input.existing - 已有的评论（再次导出审片包时带上，不覆盖评审人已写的内容）。
 * @param input.now - 时钟（测试注入）。
 * @returns 清单内容。
 */
export function buildReviewManifest(input: {
  timeline: TimelineRecord
  project: { id: string; name: string }
  fileName: string
  existing?: readonly ReviewNote[]
  now?: () => Date
}): ReviewManifest {
  const { timeline, fileName } = input
  const proxy = buildReviewProxyFormat(timeline)
  const base = baseOf(fileName)
  return {
    formatVersion: REVIEW_FORMAT_VERSION,
    plugin: 'dsh-image-video',
    kind: 'review-package',
    exportedAt: (input.now?.() ?? new Date()).toISOString(),
    project: { id: input.project.id, name: input.project.name },
    timeline: {
      id: timeline.id, name: timeline.name,
      durationMs: timelineDurationMs(timeline.tracks), frameRate: timeline.frameRate,
    },
    proxy: { fileName, width: proxy.width, height: proxy.height, bitrateKbps: proxy.bitrateKbps },
    subtitle: hasSubtitles(timeline) ? { fileName: `${base}.srt` } : null,
    targets: planReviewTargets(timeline),
    notes: input.existing === undefined ? [] : [...input.existing],
  }
}

/** 被拒的评论（要如实报给用户，不能悄悄少几条）。 */
export interface RejectedReviewNote {
  /** 原数组里的下标（从 0 开始；网页端也是这个顺序）。 */
  readonly index: number
  readonly reason: 'empty-body' | 'body-too-long' | 'unknown-target-kind' | 'unknown-target' | 'out-of-range' | 'too-many'
  /** 人话说明（含条目自带的 id/作者，便于对账）。 */
  readonly message: string
}

/** 评论导入结果。 */
export interface ReviewNoteImport {
  readonly notes: readonly ReviewNote[]
  /** 这次真的新增了几条（与已有重复的不算）。 */
  readonly added: number
  readonly duplicates: number
  readonly rejected: readonly RejectedReviewNote[]
}

/** 同一句话的判重键：锚点 + 位置 + 人 + 正文都相同才算重复。 */
function noteKey(note: { targetKind: string; targetId: string; atMs?: number; author: string; body: string }): string {
  return [note.targetKind, note.targetId, note.atMs ?? '', note.author, note.body].join('|')
}

/**
 * 校验并合并外部带回来的评论（网页表单 / 手改的 `review.json` 都走这里）。
 *
 * 宁可**拒**也不猜：目标不认识、时间码越界、正文为空，一律进 `rejected` 并说明原因；
 * 重复的（同一锚点同一位置同一人同一句）计进 `duplicates`，不会让时间轴上叠两层。
 *
 * @param raw - 外部数据（数组，或含 `notes` 数组的对象）。
 * @param manifest - 本包的清单（用它的 `targets` 与 `durationMs` 做校验）。
 * @param existing - 已有的评论（去重基准）。
 * @returns 合并后的完整列表 + 统计。
 * @throws {Error} `raw` 既不是数组也没有 `notes` 数组时（这不是"空评论"，是格式不对）。
 */
export function parseReviewNotes(
  raw: unknown,
  manifest: ReviewManifest,
  existing: readonly ReviewNote[] = [],
): ReviewNoteImport {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'object' && raw !== null && Array.isArray((raw as { notes?: unknown }).notes)
      ? (raw as { notes: unknown[] }).notes
      : undefined
  if (list === undefined) {
    throw new Error('评论文件格式不对：需要 JSON 数组，或含 notes 数组的对象')
  }
  const known = new Set(manifest.targets.map(target => `${target.targetKind}:${target.targetId}`))
  const seen = new Set(existing.map(noteKey))
  const notes: ReviewNote[] = []
  const rejected: RejectedReviewNote[] = []
  let added = 0
  let duplicates = 0
  for (const [index, entry] of list.entries()) {
    if (notes.length >= MAX_REVIEW_NOTES) {
      rejected.push({ index, reason: 'too-many', message: `一个包最多 ${MAX_REVIEW_NOTES} 条评论，第 ${index + 1} 条起不再收` })
      continue
    }
    const record = typeof entry === 'object' && entry !== null ? entry as Record<string, unknown> : undefined
    const body = typeof record?.body === 'string' ? record.body.trim() : ''
    const author = typeof record?.author === 'string' && record.author.trim() !== ''
      ? record.author.trim().slice(0, MAX_REVIEW_AUTHOR)
      : '匿名'
    const label = `第 ${index + 1} 条（${author}）`
    if (body === '') {
      rejected.push({ index, reason: 'empty-body', message: `${label}正文是空的，已跳过` })
      continue
    }
    if (body.length > MAX_REVIEW_BODY) {
      rejected.push({ index, reason: 'body-too-long', message: `${label}正文 ${body.length} 字，超过 ${MAX_REVIEW_BODY} 字上限` })
      continue
    }
    const rawKind = record?.targetKind
    if (rawKind !== 'shot' && rawKind !== 'clip' && rawKind !== 'timeline') {
      rejected.push({ index, reason: 'unknown-target-kind', message: `${label}锚点类型 ${String(rawKind)} 不认识（只认 shot / clip / timeline）` })
      continue
    }
    const targetKind: ReviewTargetKind = rawKind
    const targetId = typeof record?.targetId === 'string' ? record.targetId : ''
    if (targetKind !== 'timeline' && !known.has(`${targetKind}:${targetId}`)) {
      rejected.push({ index, reason: 'unknown-target', message: `${label}指向的 ${targetKind} ${targetId || '（空）'} 不在这支片子里` })
      continue
    }
    let atMs: number | undefined
    if (record?.atMs !== undefined) {
      const value = record.atMs
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > manifest.timeline.durationMs) {
        // 不夹到边界：夹出来的位置是假的，评审人会对错地方
        rejected.push({ index, reason: 'out-of-range', message: `${label}时间码 ${String(value)} 超出 0–${manifest.timeline.durationMs}ms` })
        continue
      }
      atMs = Math.round(value)
    }
    const createdAt = typeof record?.createdAt === 'string' && !Number.isNaN(Date.parse(record.createdAt))
      ? record.createdAt
      : undefined
    const note: ReviewNote = {
      id: typeof record?.id === 'string' && record.id.trim() !== '' ? record.id.trim() : `note-${index + 1}`,
      targetKind,
      targetId: targetKind === 'timeline' ? 'timeline' : targetId,
      ...atMs === undefined ? {} : { atMs },
      author,
      body,
      ...createdAt === undefined ? {} : { createdAt },
      ...record?.resolved === true ? { resolved: true } : {},
    }
    const key = noteKey(note)
    if (seen.has(key)) { duplicates += 1; continue }
    seen.add(key)
    notes.push(note)
    added += 1
  }
  return { notes: [...existing, ...notes], added, duplicates, rejected }
}

/** 审片意见列表里的一行。 */
export interface ReviewNoteRow {
  readonly note: ReviewNote
  /** 命中的锚点；`undefined` = 这段画面已不在时间轴上（整片意见除外）。 */
  readonly target?: ReviewTarget
  /** 在时间轴上的位置（毫秒）：优先评论自己的 `atMs`，否则用锚点起点。 */
  readonly atMs: number
  /**
   * 目标已不在时间轴上（片段被删 / 换了片子再导回来）。
   * 这类评论**照样列出来**——评审人写的意见不能因为本地改了剪辑就静默消失。
   */
  readonly orphan: boolean
}

/** 审片意见的统计（面板头部 / 导出条按钮都读它）。 */
export interface ReviewNoteStats {
  readonly total: number
  readonly pending: number
  readonly resolved: number
  readonly orphan: number
}

/**
 * 把评论挂到锚点上并按时间轴位置排序（审片意见列表面板用）。
 *
 * 排序口径与 `planReviewTargets` 一致：先按画面在时间轴上的位置，
 * 同一位置再按评论自己的时间码。目标已删的排最后——它们没有位置，
 * 插进时间序列里会让人以为还挂在某一镜上。
 *
 * @param notes - 全部评论。
 * @param targets - 当前时间轴的锚点（`planReviewTargets(timeline)`）。
 * @returns 排好序的行。
 */
export function buildReviewRows(notes: readonly ReviewNote[], targets: readonly ReviewTarget[]): ReviewNoteRow[] {
  const byKey = new Map(targets.map(target => [`${target.targetKind}:${target.targetId}`, target]))
  const rows: ReviewNoteRow[] = notes.map(note => {
    const target = byKey.get(`${note.targetKind}:${note.targetId}`)
    // 整片意见（`targetKind: 'timeline'`）没有对应片段，但不属于「孤儿」
    const orphan = target === undefined && note.targetKind !== 'timeline'
    return {
      note,
      ...target === undefined ? {} : { target },
      atMs: note.atMs ?? target?.startMs ?? 0,
      orphan,
    }
  })
  // 有锚点的在前（按位置），孤儿在后；`Array.prototype.sort` 稳定，同位置保持导入顺序
  return rows.sort((left, right) => Number(left.orphan) - Number(right.orphan) || left.atMs - right.atMs)
}

/**
 * 统计待处理 / 已处理 / 孤儿条数（「已处理」不把孤儿算进去，两者是不同的问题）。
 * @param rows - `buildReviewRows` 的结果。
 * @returns 计数。
 */
export function reviewNoteStats(rows: readonly ReviewNoteRow[]): ReviewNoteStats {
  let pending = 0
  let resolved = 0
  let orphan = 0
  for (const row of rows) {
    if (row.orphan) { orphan += 1; continue }
    if (row.note.resolved === true) resolved += 1
    else pending += 1
  }
  return { total: rows.length, pending, resolved, orphan }
}

/**
 * 改一条评论的「已处理」状态（本地唯一的写入口，端点 `review/notes-save` 存整份）。
 *
 * 撤销时写 `resolved: false` 而不是删字段：宿主与解析只认 `true`，
 * `false` 与缺省等价，但保留字段让写入前后的对象形状一致，便于对账。
 *
 * @param notes - 全部评论。
 * @param id - 要改的评论 id（不存在时原样返回，不凭空造一条）。
 * @param resolved - 是否已处理。
 * @returns 新数组（原数组不动）。
 */
export function setNoteResolved(
  notes: readonly ReviewNote[],
  id: string,
  resolved: boolean,
): ReviewNote[] {
  return notes.map(note => note.id === id ? { ...note, resolved } : note)
}

/**
 * 校验客户端要写回的整份评论（端点 `review/notes-save`）。
 *
 * 与 `parseReviewNotes` 的差别：**不校验目标是否还在时间轴上**——评论可能指向
 * 已被删掉的片段，那正是「孤儿」状态，要能存下来并在面板里点名。
 * 但形状必须干净：空正文、未知锚点类型、越界时间码一律抛错，
 * 不静默丢弃（整份覆盖时静默丢弃等于删数据）。
 *
 * @param raw - 客户端送来的数组。
 * @param durationMs - 当前时间轴时长（`atMs` 的上界）。
 * @returns 规整后的评论。
 * @throws {Error} 形状不对 / 超上限 / 时间码越界 / id 重复时（消息里指出第几条）。
 */
export function coerceReviewNotes(raw: unknown, durationMs: number): ReviewNote[] {
  if (!Array.isArray(raw)) throw new Error('notes 必须是评论数组（整份列表）')
  if (raw.length > MAX_REVIEW_NOTES) {
    throw new Error(`一条时间轴最多 ${MAX_REVIEW_NOTES} 条评论，收到 ${raw.length} 条`)
  }
  const seen = new Set<string>()
  const notes: ReviewNote[] = []
  for (const [index, entry] of raw.entries()) {
    const record = typeof entry === 'object' && entry !== null ? entry as Record<string, unknown> : undefined
    const label = `第 ${index + 1} 条评论`
    const id = typeof record?.id === 'string' ? record.id.trim() : ''
    const body = typeof record?.body === 'string' ? record.body.trim() : ''
    if (id === '') throw new Error(`${label}缺少 id`)
    if (seen.has(id)) throw new Error(`${label}的 id ${id} 与前面重复`)
    if (body === '') throw new Error(`${label}（${id}）正文是空的`)
    if (body.length > MAX_REVIEW_BODY) throw new Error(`${label}（${id}）正文超过 ${MAX_REVIEW_BODY} 字`)
    const rawKind = record?.targetKind
    if (rawKind !== 'shot' && rawKind !== 'clip' && rawKind !== 'timeline') {
      throw new Error(`${label}（${id}）锚点类型 ${String(rawKind)} 不认识（只认 shot / clip / timeline）`)
    }
    const targetId = rawKind === 'timeline' ? 'timeline' : (typeof record?.targetId === 'string' ? record.targetId.trim() : '')
    if (targetId === '') throw new Error(`${label}（${id}）缺少 targetId`)
    let atMs: number | undefined
    if (record?.atMs !== undefined) {
      const value = record.atMs
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > durationMs) {
        throw new Error(`${label}（${id}）时间码 ${String(value)} 超出 0–${durationMs}ms`)
      }
      atMs = Math.round(value)
    }
    if (record?.resolved !== undefined && typeof record.resolved !== 'boolean') {
      throw new Error(`${label}（${id}）的 resolved 必须是 true / false`)
    }
    const author = typeof record?.author === 'string' && record.author.trim() !== ''
      ? record.author.trim().slice(0, MAX_REVIEW_AUTHOR)
      : '匿名'
    const createdAt = typeof record?.createdAt === 'string' && !Number.isNaN(Date.parse(record.createdAt))
      ? record.createdAt
      : undefined
    seen.add(id)
    notes.push({
      id,
      targetKind: rawKind,
      targetId,
      ...atMs === undefined ? {} : { atMs },
      author,
      body,
      ...createdAt === undefined ? {} : { createdAt },
      ...record?.resolved === true ? { resolved: true } : {},
    })
  }
  return notes
}

/**
 * 从评论里挑出要显示在某个时刻的那些（时间轴面板用）。
 * @param notes - 全部评论。
 * @param mos - 当前播放位置（毫秒）。
 * @param windowMs - 命中窗口（默认 1200ms，前后各半）。
 * @returns 按出现顺序排好的评论。
 */
export function notesAt(notes: readonly ReviewNote[], mos: number, windowMs = 1200): ReviewNote[] {
  return notes.filter(note => note.atMs === undefined
    ? false
    : Math.abs(note.atMs - mos) <= windowMs / 2)
}
