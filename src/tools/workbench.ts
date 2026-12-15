/**
 * Agent 工具面（`T6-3`，需求 `R-AGT-2`）。
 *
 * 让对话里的模型能驱动工作台：列出/创建项目、查素材、把素材放进时间轴、创建与运行
 * 工作流、查任务与运行记录、起一次导出。
 *
 * 两条纪律：
 * - **参数不许幻觉**：每个动作都校验必填项，遇到不认识的 `action` 直接把合法取值列回去；
 *   引用的 id / 路径必须真实存在，绝不"猜一个差不多的"。
 * - **批量有上限**：一次调用最多返回 {@link MAX_TOOL_ROWS} 行、最多接收
 *   {@link MAX_TOOL_CLIPS} 个片段，避免模型一次把整个库塞进上下文。
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ContentBlock } from '@deepseek-ai/dsh-llm/types'
import type { GenerationRegistry } from '../workbench/cancel.ts'
import { retryError } from '../media/render-registry.ts'
import type { RenderRegistry } from '../media/render-registry.ts'
import type { WorkflowRunner } from '../workbench/runner.ts'
import { newWorkbenchId } from '../workbench/records.ts'
import { DRAMA_TEMPLATES, instantiateTemplate } from '../workbench/drama.ts'
import { planSubtitleClips } from '../workbench/subtitles.ts'
import { duplicateClip, splitClipAt } from '../workbench/edits.ts'
import { timelineDurationMs } from '../workbench/timeline.ts'
import { DEFAULT_CLIP_DURATION_MS, positiveDurationMs } from '../workbench/clip-duration.ts'
import { presetToFormat } from '../workbench/presets.ts'
import { validateTimeline } from '../workbench/validate.ts'
import { mediaKindOf } from '../workbench/outputs.ts'
import type { WorkbenchStore } from '../workbench/store.ts'

/** 一次返回给模型的最大行数。 */
export const MAX_TOOL_ROWS = 50
/** 一次调用最多处理的片段数。 */
export const MAX_TOOL_CLIPS = 20

/** 工具依赖。 */
export interface WorkbenchToolsDeps {
  readonly store: WorkbenchStore
  readonly renders: RenderRegistry
  readonly runner: WorkflowRunner
  readonly registry: GenerationRegistry
  /** 输出目录（`A63`：素材探测的路径边界与相对路径基准）。 */
  readonly outputsDir?: string
  /** 素材探测（`A63`；未注入时 probe 动作返回明确提示而不是崩溃）。 */
  readonly probeAsset?: (relativePath: string) => Promise<
    { width?: number; height?: number; fps?: number; durationMs?: number; hasAudio: boolean } | undefined
  >
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
}

function requireString(args: Record<string, unknown>, key: string, action: string): string {
  const value = args[key]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${action} 需要参数 ${key}（非空字符串）`)
  }
  return value.trim()
}

function optionalLimit(args: Record<string, unknown>): number {
  const raw = args.limit
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return MAX_TOOL_ROWS
  return Math.max(1, Math.min(MAX_TOOL_ROWS, Math.round(raw)))
}

function unknownAction(tool: string, action: string, allowed: readonly string[]): never {
  throw new Error(`${tool} 不认识 action=${action}；合法取值：${allowed.join(' / ')}`)
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2)
}

/**
 * 造出全部工作台工具。
 * @param deps - 存储、运行器、导出与取消表。
 * @returns 工具定义数组（调用方用 `ctx.tools.register` 注册，disposer 交给框架）。
 */
export function createWorkbenchTools(deps: WorkbenchToolsDeps) {
  const { store, renders, runner } = deps

  const projects = defineTool({
    name: 'workbench_projects',
    description:
      '工作台的项目：list（列出全部项目，可按名称过滤）、create（新建项目）、rename（改名）。'
      + '项目是素材/时间轴/工作流的归属单位；拿不准用哪个就先 list。',
    // 工具结果就是给模型看的 JSON 文本；声明成 string 才能让 defineTool
    // 正确推断出参类型（缺省会被推成 never）
    output: {
      schema: { type: 'string', description: 'JSON 文本结果' },
      // 结果是给模型读的 JSON 文本，直接变成一条文本内容块
      render: (_args, value): ContentBlock[] => [{ type: 'text', text: value }],
    },
    parameters: {
      action: { type: 'string', required: true, description: 'list / create / rename' },
      name: { type: 'string', description: 'create 时的项目名（1-80 字）；rename 时的新名字' },
      projectId: { type: 'string', description: 'rename 时的项目 id' },
      filter: { type: 'string', description: 'list 时按名称包含此子串过滤（可选）' },
      limit: { type: 'integer', description: `list 最多返回多少行（默认 ${MAX_TOOL_ROWS}）` },
      trims: {
        type: 'array',
        description: `trim 时改哪些片段（≤${MAX_TOOL_CLIPS}）：每项 {clipId, startMs?, durationMs?, inMs?}`,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            clipId: { type: 'string', description: '片段 id（timeline list 里拿）' },
            startMs: { type: 'integer', description: '新的起点（毫秒）' },
            durationMs: { type: 'integer', description: '新的时长（毫秒）' },
            inMs: { type: 'integer', description: '源内偏移（毫秒）' },
          },
        },
      },
      clipIds: { type: 'array', description: 'drop-clip 时要移出时间轴的片段 id', items: { type: 'string', description: '片段 id' } },
      width: { type: 'integer', description: 'set-format 时导出宽度（偶数 128–4096）' },
      height: { type: 'integer', description: 'set-format 时导出高度（偶数 128–4096）' },
      frameRate: { type: 'integer', description: 'set-format 时导出帧率（24/25/30/60）' },
      bitrateKbps: { type: 'integer', description: 'set-format 时视频码率（kbps，可选）' },
      track: { type: 'string', description: 'set-track 时的轨道：video / audio / subtitle（默认 audio）' },
      maxChars: { type: 'integer', description: 'add-subtitles 时单条字幕最多字数（默认 28）' },
      speaker: { type: 'string', description: 'add-subtitles 时的说话人（写进字幕片段 speaker，供按说话人分色）' },
      clipId: { type: 'string', description: 'split-clip / copy-clip 的片段 id' },
      presetId: { type: 'string', description: 'set-format 时用导出预设（先看 presets/list，如 douyin-vertical / youtube-1080p）' },
      priority: { type: 'integer', description: 'export 时的队列优先级（数值大的先跑；同优先级 FIFO，默认 0）' },
      atMs: { type: 'integer', description: 'split-clip 的拆分点（时间轴绝对毫秒，必须在片段内部）' },
      startMs: { type: 'integer', description: '起始时间（毫秒）；add-subtitles 缺省接在字幕轨末尾' },
      endMs: { type: 'integer', description: '结束时间（毫秒）；add-subtitles 缺省到时间轴末尾' },
      volume: { type: 'number', description: 'set-track 时的轨道音量（0–2）' },
      muted: { type: 'boolean', description: 'set-track 时是否静音' },
    },
    async execute(args) {
      const input = asRecord(args)
      const action = requireString(input, 'action', 'workbench_projects')
      if (action === 'list') {
        const filter = typeof input.filter === 'string' && input.filter !== '' ? input.filter : undefined
        const rows = (await store.listProjects())
          .filter(project => filter === undefined || project.name.includes(filter))
          .slice(0, optionalLimit(input))
        return json({ projects: rows.map(project => ({ id: project.id, name: project.name, updatedAt: project.updatedAt })), count: rows.length })
      }
      if (action === 'create') {
        const project = await store.createProject(requireString(input, 'name', 'workbench_projects create'))
        return json({ project: { id: project.id, name: project.name } })
      }
      if (action === 'rename') {
        const target = requireString(input, 'projectId', 'workbench_projects rename')
        const updated = await store.renameProject(target, requireString(input, 'name', 'workbench_projects rename'))
        if (updated === undefined) throw new Error(`找不到项目 ${target}`)
        return json({ project: { id: updated.id, name: updated.name } })
      }
      return unknownAction('workbench_projects', action, ['list', 'create', 'rename'])
    },
  })

  const assets = defineTool({
    name: 'workbench_assets',
    description:
      '工作台的素材（生成出来的图/视频文件）：list（按项目列出，可按素材种类过滤）、attach（把一个已存在的文件路径登记成素材）、probe（探测真实时长/分辨率/帧率/有无音轨，用于决定片段该给多长）。'
      + '素材不复制文件，只记录路径；重复登记同一路径会返回已有的那条（created=false）。',
    // 工具结果就是给模型看的 JSON 文本；声明成 string 才能让 defineTool
    // 正确推断出参类型（缺省会被推成 never）
    output: {
      schema: { type: 'string', description: 'JSON 文本结果' },
      // 结果是给模型读的 JSON 文本，直接变成一条文本内容块
      render: (_args, value): ContentBlock[] => [{ type: 'text', text: value }],
    },
    parameters: {
      action: { type: 'string', required: true, description: 'list / attach / probe' },
      // `A65`：去掉 required —— `probe` 不需要项目上下文；list/attach 在 execute 里各自校验
      projectId: { type: 'string', description: '项目 id（list / attach 必填；先 list workbench_projects）' },
      path: { type: 'string', description: 'attach 时的文件绝对路径' },
      kind: { type: 'string', description: 'attach 时的素材种类：image / video / audio（默认按扩展名推断）' },
      prompt: { type: 'string', description: 'attach 时记录产生它的提示词（可选）' },
      limit: { type: 'integer', description: `list 最多返回多少行（默认 ${MAX_TOOL_ROWS}）` },
    },
    async execute(args) {
      const input = asRecord(args)
      const action = requireString(input, 'action', 'workbench_assets')
      // `A65`：`probe` 不需要项目上下文 → projectId 改为按需校验（此前全局 required 会把 probe 直接拒掉）
      const projectId = typeof input.projectId === 'string' && input.projectId !== '' ? input.projectId : undefined
      if (action === 'list') {
        if (projectId === undefined) throw new Error('workbench_assets list 需要 projectId')
        const kind = typeof input.kind === 'string' && (input.kind === 'image' || input.kind === 'video' || input.kind === 'audio')
          ? input.kind
          : undefined
        const rows = (await store.listAssets(projectId))
          .filter(asset => kind === undefined || asset.kind === kind)
          .slice(0, optionalLimit(input))
        return json({
          assets: rows.map(asset => ({ id: asset.id, kind: asset.kind, path: asset.path, bytes: asset.bytes, createdAt: asset.createdAt })),
          count: rows.length,
        })
      }
      if (action === 'probe') {
        // `A63`：让 Agent 也能拿到真实时长/规格（决定片段该给多长，而不是靠猜）
        const relative = requireString(input, 'path', 'workbench_assets probe')
        if (deps.probeAsset === undefined) throw new Error('宿主没有提供素材探测能力（probeAsset 未注入）')
        const spec = await deps.probeAsset(relative)
        if (spec === undefined) throw new Error(`探测失败：${relative} 可能不是有效媒体文件或不在允许范围`)
        return json({ path: relative, spec })
      }
      if (action === 'attach') {
        if (projectId === undefined) throw new Error('workbench_assets attach 需要 projectId')
        const path = requireString(input, 'path', 'workbench_assets attach')
        const kind = input.kind === 'image' || input.kind === 'video' || input.kind === 'audio'
          ? input.kind
          : mediaKindOf(path) ?? 'video'
        const attached = await store.attachAsset({
          projectId, path, kind,
          ...typeof input.prompt === 'string' && input.prompt !== '' ? { prompt: input.prompt } : {},
        })
        return json({ asset: { id: attached.asset.id, kind: attached.asset.kind, path: attached.asset.path }, created: attached.created })
      }
      return unknownAction('workbench_assets', action, ['list', 'attach', 'probe'])
    },
  })

  const timeline = defineTool({
    name: 'workbench_timeline',
    description:
      '时间轴（成片）：list、add-clip（往某条轨加片段）、add-subtitles（把一段文案切成字幕片段）、validate（导出自查）、'
      + 'split-clip（在指定时间点切开）、copy-clip（复制片段）、trim（改起止/时长/源偏移）、drop-clip（把片段移出时间轴）、'
      + 'set-format（分辨率/帧率/码率/导出预设，可用 presets/list 的预设 id）、set-track（轨道音量/静音/淡入淡出/交叉淡化/侧链）、'
      + 'export（起一次导出，返回 renderId，用 workbench_tasks 轮询进度；可传 priority 插队）。'
      + `一次最多加 ${MAX_TOOL_CLIPS} 个片段。视频轨片段带 startMs/durationMs（毫秒）；没有 startMs 时自动接在末尾。`,
    // 工具结果就是给模型看的 JSON 文本；声明成 string 才能让 defineTool
    // 正确推断出参类型（缺省会被推成 never）
    output: {
      schema: { type: 'string', description: 'JSON 文本结果' },
      // 结果是给模型读的 JSON 文本，直接变成一条文本内容块
      render: (_args, value): ContentBlock[] => [{ type: 'text', text: value }],
    },
    parameters: {
      action: {
        type: 'string', required: true,
        description: 'list / add-clip / add-subtitles / validate / split-clip / copy-clip / trim / drop-clip / set-format / set-track / export',
      },
      projectId: { type: 'string', description: '项目 id（仅 list 必填）' },
      timelineId: { type: 'string', description: 'add-clip / export 时的时间轴 id（list 里拿）' },
      track: { type: 'string', description: "add-clip 时的轨道：video / audio / subtitle（默认 video）" },
      clips: {
        type: 'array',
        description: `add-clip 时的片段数组（≤${MAX_TOOL_CLIPS}）：每项 {assetPath|text, startMs?, durationMs?}`,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            assetPath: { type: 'string', description: '已登记的素材路径（workbench_assets list 里拿）' },
            text: { type: 'string', description: '字幕轨的文本' },
            startMs: { type: 'integer', description: '起点（毫秒），省略则接在末尾' },
            durationMs: { type: 'integer', description: '时长（毫秒）；省略则按素材真实时长，探测不到才用 3000' },
          },
        },
      },
      limit: { type: 'integer', description: `list 最多返回多少行（默认 ${MAX_TOOL_ROWS}）` },
    },
    async execute(args) {
      const input = asRecord(args)
      const action = requireString(input, 'action', 'workbench_timeline')
      // `A67`：projectId 只有 list 用得上；此前全局 required 会逼 Agent 传一个无意义的项目 id
      const projectId = typeof input.projectId === 'string' && input.projectId !== '' ? input.projectId : undefined
      if (action === 'list') {
        if (projectId === undefined) throw new Error('workbench_timeline list 需要 projectId')
        const rows = (await store.listTimelines(projectId)).slice(0, optionalLimit(input))
        return json({
          timelines: rows.map(item => ({
            id: item.id, name: item.name, frameRate: item.frameRate, burnSubtitles: item.burnSubtitles,
            totalMs: item.tracks.reduce((longest, track) => track.clips.reduce((inner, clip) => Math.max(inner, clip.startMs + clip.durationMs), longest), 0),
            tracks: item.tracks.map(track => ({ kind: track.kind, clips: track.clips.length })),
          })),
          count: rows.length,
        })
      }
      if (action === 'add-clip') {
        const timelineId = requireString(input, 'timelineId', 'workbench_timeline add-clip')
        const current = await store.findTimeline(timelineId)
        if (current === undefined) throw new Error(`找不到时间轴 ${timelineId}；先用 action=list 看清楚有哪些`)
        const rawClips = Array.isArray(input.clips) ? input.clips : []
        if (rawClips.length === 0) throw new Error('add-clip 需要 clips 数组，且至少一个片段')
        if (rawClips.length > MAX_TOOL_CLIPS) throw new Error(`一次最多加 ${MAX_TOOL_CLIPS} 个片段，收到 ${rawClips.length} 个`)
        const trackKind = input.track === 'audio' || input.track === 'subtitle' ? input.track : 'video'
        // `A67`：项目上下文从时间轴自己取（timeline 知道 projectId），不必逼 Agent 再传一次
        const assetKinds = new Map((await store.listAssets(current.projectId)).map(asset => [asset.path, asset.kind]))
        const tracks = current.tracks.map(track => ({ ...track, clips: [...track.clips] }))
        const target = tracks.find(track => track.kind === trackKind)
        if (target === undefined) throw new Error(`时间轴 ${timelineId} 没有 ${trackKind} 轨`)
        // 同一素材批量入轨只探测一次；探测失败不阻断，回落 3s 兜底
        const probedDurations = new Map<string, number | undefined>()
        const probeDuration = async (path: string): Promise<number | undefined> => {
          if (!probedDurations.has(path)) {
            probedDurations.set(path, positiveDurationMs(await deps.probeAsset?.(path)))
          }
          return probedDurations.get(path)
        }
        for (const [index, raw] of rawClips.entries()) {
          const clip = asRecord(raw)
          const end = target.clips.reduce((longest, item) => Math.max(longest, item.startMs + item.durationMs), 0)
          const startMs = typeof clip.startMs === 'number' && Number.isFinite(clip.startMs) ? Math.round(clip.startMs) : end
          const rawDuration = clip.durationMs
          const declaredMs = typeof rawDuration === 'number' && Number.isFinite(rawDuration)
            ? Math.max(1, Math.round(rawDuration))
            : undefined
          // 片段 id 必须真唯一：早先 `clip-${毫秒}-${下标}` 在同一毫秒内会撞 id（不同轨道下标都是 0）
          const id = newWorkbenchId('clip')
          if (trackKind === 'subtitle') {
            const text = typeof clip.text === 'string' ? clip.text : ''
            if (text.trim() === '') throw new Error(`第 ${index + 1} 个字幕片段缺 text`)
            target.clips.push({ id, text, startMs, durationMs: declaredMs ?? DEFAULT_CLIP_DURATION_MS })
            continue
          }
          const assetPath = typeof clip.assetPath === 'string' ? clip.assetPath : ''
          if (assetPath.trim() === '') throw new Error(`第 ${index + 1} 个片段缺 assetPath`)
          if (!assetKinds.has(assetPath)) {
            throw new Error(`素材 ${assetPath} 不在项目 ${projectId} 的素材里；先用 workbench_assets attach 登记它，别猜路径`)
          }
          const probedMs = declaredMs === undefined && assetKinds.get(assetPath) !== 'image'
            ? await probeDuration(assetPath)
            : undefined
          target.clips.push({ id, assetPath, startMs, durationMs: declaredMs ?? probedMs ?? DEFAULT_CLIP_DURATION_MS })
        }
        const saved = await store.saveTimeline({
          id: current.id, projectId: current.projectId, name: current.name,
          tracks, frameRate: current.frameRate, burnSubtitles: current.burnSubtitles,
        })
        return json({ timeline: { id: saved.id, tracks: saved.tracks.map(track => ({ kind: track.kind, clips: track.clips.length })) } })
      }
      if (action === 'add-subtitles') {
        // `A14`：一段台词 → 多条字幕（按句切分 + 按字数分配时间），自动接到字幕轨末尾
        const timelineId = requireString(input, 'timelineId', 'workbench_timeline add-subtitles')
        const script = requireString(input, 'text', 'workbench_timeline add-subtitles')
        const current = await store.findTimeline(timelineId)
        if (current === undefined) throw new Error(`找不到时间轴 ${timelineId}；先用 action=list`)
        const subtitleTrack = current.tracks.find(track => track.kind === 'subtitle')
        const trackStart = subtitleTrack === undefined || subtitleTrack.clips.length === 0
          ? 0
          : Math.max(...subtitleTrack.clips.map(clip => clip.startMs + clip.durationMs))
        const totalMs = Math.max(trackStart + 1000, timelineDurationMs(current.tracks))
        const windowStart = typeof input.startMs === 'number' ? Math.max(0, Math.round(input.startMs)) : trackStart
        const windowEnd = typeof input.endMs === 'number' ? Math.round(input.endMs) : Math.max(windowStart + 1000, totalMs)
        const clips = planSubtitleClips(script, {
          startMs: windowStart, endMs: windowEnd,
          ...typeof input.maxChars === 'number' ? { maxChars: input.maxChars } : {},
          ...typeof input.speaker === 'string' && input.speaker.trim() !== '' ? { speaker: input.speaker.trim() } : {},
        })
        if (clips.length === 0) throw new Error('这段文本切不出字幕：检查是否有内容')
        if (clips.length > MAX_TOOL_CLIPS) throw new Error(`一次最多生成 ${MAX_TOOL_CLIPS} 条字幕，收到 ${clips.length} 条：缩短文本或调大 maxChars`)
        const tracks = current.tracks.map(track => track.kind === 'subtitle'
          ? { ...track, clips: [...track.clips, ...clips] }
          : track)
        const saved = await store.saveTimeline({
          id: current.id, projectId: current.projectId, name: current.name, tracks,
          frameRate: current.frameRate, burnSubtitles: current.burnSubtitles, exportFormat: current.exportFormat,
        })
        return json({
          timeline: { id: saved.id, added: clips.length, window: { startMs: windowStart, endMs: windowEnd } },
          subtitles: clips.map(clip => ({
            id: clip.id, text: clip.text, startMs: clip.startMs, durationMs: clip.durationMs,
            ...clip.speaker === undefined ? {} : { speaker: clip.speaker },
          })),
        })
      }
      if (action === 'validate') {
        // `A34`：保存/导出前先拿问题清单（与渲染器同一套域规则）
        const timelineId = requireString(input, 'timelineId', 'workbench_timeline validate')
        const document = await store.findTimeline(timelineId)
        if (document === undefined) throw new Error(`找不到时间轴 ${timelineId}；先用 action=list`)
        const issues = validateTimeline(document, { knownAssetPaths: new Set(await store.referencedAssetPaths()) })
        return json({ ok: issues.length === 0, count: issues.length, issues })
      }
      if (action === 'split-clip' || action === 'copy-clip') {
        // `A24`：片段拆分 / 复制（域层算好源内偏移与变速折算，工具只负责落库）
        const timelineId = requireString(input, 'timelineId', `workbench_timeline ${action}`)
        const clipId = requireString(input, 'clipId', `workbench_timeline ${action}`)
        const current = await store.findTimeline(timelineId)
        if (current === undefined) throw new Error(`找不到时间轴 ${timelineId}；先用 action=list`)
        const newId = (): string => newWorkbenchId('clip')
        const outcome = action === 'split-clip'
          ? (() => {
            const result = splitClipAt(current.tracks, clipId, Math.round(Number(input.atMs ?? 0)), newId)
            return { tracks: result.tracks, extra: { split: { leftId: result.leftId, rightId: result.rightId } } }
          })()
          : (() => {
            const result = duplicateClip(current.tracks, clipId, newId, {
              ...typeof input.startMs === 'number' ? { startMs: input.startMs } : {},
              ...input.track === 'video' || input.track === 'audio' || input.track === 'subtitle' ? { trackKind: input.track } : {},
            })
            return { tracks: result.tracks, extra: { copy: { newClipId: result.newClipId } } }
          })()
        const saved = await store.saveTimeline({
          id: current.id, projectId: current.projectId, name: current.name, tracks: outcome.tracks,
          frameRate: current.frameRate, burnSubtitles: current.burnSubtitles, exportFormat: current.exportFormat,
          normalizeLoudness: current.normalizeLoudness,
        })
        return json({ timeline: { id: saved.id }, ...outcome.extra })
      }
      if (action === 'trim') {
        const timelineId = requireString(input, 'timelineId', 'workbench_timeline trim')
        const current = await store.findTimeline(timelineId)
        if (current === undefined) throw new Error(`找不到时间轴 ${timelineId}；先用 action=list`)
        const trims = Array.isArray(input.trims) ? input.trims : []
        if (trims.length === 0) throw new Error('trim 需要 trims 数组，且至少一项')
        if (trims.length > MAX_TOOL_CLIPS) throw new Error(`一次最多改 ${MAX_TOOL_CLIPS} 个片段`)
        const byId = new Map(trims.map(raw => {
          const trim = asRecord(raw)
          return [requireString(trim, 'clipId', 'workbench_timeline trim'), trim] as const
        }))
        let touched = 0
        const tracks = current.tracks.map(track => ({
          ...track,
          clips: track.clips.map(clip => {
            const trim = byId.get(clip.id)
            if (trim === undefined) return clip
            touched += 1
            return {
              ...clip,
              ...typeof trim.startMs === 'number' ? { startMs: Math.max(0, Math.round(trim.startMs)) } : {},
              ...typeof trim.durationMs === 'number' ? { durationMs: Math.max(1, Math.round(trim.durationMs)) } : {},
              ...typeof trim.inMs === 'number' ? { inMs: Math.max(0, Math.round(trim.inMs)) } : {},
            }
          }),
        }))
        if (touched !== byId.size) throw new Error(`有 ${byId.size - touched} 个 clipId 不存在；先 action=list 确认`)
        const saved = await store.saveTimeline({
          id: current.id, projectId: current.projectId, name: current.name,
          tracks, frameRate: current.frameRate, burnSubtitles: current.burnSubtitles,
          exportFormat: current.exportFormat,
        })
        return json({ timeline: { id: saved.id, trimmed: touched, tracks: saved.tracks.map(track => ({ kind: track.kind, clips: track.clips.length })) } })
      }
      if (action === 'drop-clip') {
        const timelineId = requireString(input, 'timelineId', 'workbench_timeline drop-clip')
        const current = await store.findTimeline(timelineId)
        if (current === undefined) throw new Error(`找不到时间轴 ${timelineId}；先用 action=list`)
        const clipIds = (Array.isArray(input.clipIds) ? input.clipIds : []).filter((id): id is string => typeof id === 'string')
        if (clipIds.length === 0) throw new Error('drop-clip 需要 clipIds 数组')
        if (clipIds.length > MAX_TOOL_CLIPS) throw new Error(`一次最多移出 ${MAX_TOOL_CLIPS} 个片段`)
        const drop = new Set(clipIds)
        let removed = 0
        const tracks = current.tracks.map(track => ({
          ...track,
          clips: track.clips.filter(clip => {
            const hit = drop.has(clip.id)
            if (hit) removed += 1
            return !hit
          }),
        }))
        const saved = await store.saveTimeline({
          id: current.id, projectId: current.projectId, name: current.name, tracks,
          frameRate: current.frameRate, burnSubtitles: current.burnSubtitles, exportFormat: current.exportFormat,
        })
        return json({ timeline: { id: saved.id, dropped: removed } })
      }
      if (action === 'set-format') {
        const timelineId = requireString(input, 'timelineId', 'workbench_timeline set-format')
        const current = await store.findTimeline(timelineId)
        if (current === undefined) throw new Error(`找不到时间轴 ${timelineId}；先用 action=list`)
        const saved = await store.saveTimeline({
          id: current.id, projectId: current.projectId, name: current.name, tracks: current.tracks,
          frameRate: current.frameRate, burnSubtitles: current.burnSubtitles,
          exportFormat: {
            // `A31`：给了 presetId 就整份按预设，否则按字段微调
            ...typeof input.presetId === 'string' && input.presetId !== ''
              ? await resolvePresetFormat(store, input.presetId)
              : current.exportFormat ?? {},
            ...typeof input.width === 'number' ? { width: input.width } : {},
            ...typeof input.height === 'number' ? { height: input.height } : {},
            ...typeof input.frameRate === 'number' ? { frameRate: input.frameRate } : {},
            ...typeof input.bitrateKbps === 'number' ? { bitrateKbps: input.bitrateKbps } : {},
          },
        })
        return json({ timeline: { id: saved.id, exportFormat: saved.exportFormat } })
      }
      if (action === 'set-track') {
        const timelineId = requireString(input, 'timelineId', 'workbench_timeline set-track')
        const current = await store.findTimeline(timelineId)
        if (current === undefined) throw new Error(`找不到时间轴 ${timelineId}；先用 action=list`)
        const kind = input.track === 'video' || input.track === 'subtitle' ? input.track : 'audio'
        const tracks = current.tracks.map(track => track.kind !== kind ? track : {
          ...track,
          ...typeof input.volume === 'number' ? { volume: input.volume } : {},
          ...typeof input.muted === 'boolean' ? { muted: input.muted } : {},
        })
        const saved = await store.saveTimeline({
          id: current.id, projectId: current.projectId, name: current.name, tracks,
          frameRate: current.frameRate, burnSubtitles: current.burnSubtitles, exportFormat: current.exportFormat,
        })
        return json({ timeline: { id: saved.id, tracks: saved.tracks.map(track => ({ kind: track.kind, volume: track.volume ?? null, muted: track.muted ?? false })) } })
      }
      if (action === 'export') {
        const timelineId = requireString(input, 'timelineId', 'workbench_timeline export')
        const doc = await store.findTimeline(timelineId)
        if (doc === undefined) throw new Error(`找不到时间轴 ${timelineId}；先用 action=list`)
        const job = renders.start(doc, { ...typeof input.priority === 'number' ? { priority: input.priority } : {} })
        return json({ render: { id: job.id, status: job.status, hint: '用 workbench_tasks action=renders 轮询进度；status=succeeded 时 outputPath 是产物' } })
      }
      return unknownAction('workbench_timeline', action, ['list', 'add-clip', 'add-subtitles', 'split-clip', 'copy-clip', 'trim', 'drop-clip', 'set-format', 'set-track', 'validate', 'export'])
    },
  })

  const workflow = defineTool({
    name: 'workbench_workflow',
    description:
      '专业工作流（画布图）：list（列项目的流程）、templates（看内置模板：如 drama-series）、'
      + 'from-template（用模板新建一张图，需要 templateId）、save（创建/覆盖一张图；节点 kind 必须来自节点目录）、'
      + 'run（跑起来，返回 runId；默认**复用同参数上次的成功产物**，refresh=true 才强制重新生成）、'
      + 'runs（查运行记录与每个节点的状态/产物）。'
      + '跑之前宿主会用与画布同一份校验拒绝非法图（必填/端口/环），所以先 save 再 run。',
    // 工具结果就是给模型看的 JSON 文本；声明成 string 才能让 defineTool
    // 正确推断出参类型（缺省会被推成 never）
    output: {
      schema: { type: 'string', description: 'JSON 文本结果' },
      // 结果是给模型读的 JSON 文本，直接变成一条文本内容块
      render: (_args, value): ContentBlock[] => [{ type: 'text', text: value }],
    },
    parameters: {
      action: {
        type: 'string', required: true,
        description: 'list / templates / from-template / save / run / runs',
      },
      projectId: { type: 'string', description: '项目 id（list / save 必填）' },
      workflowId: { type: 'string', description: 'save 覆盖时 / run 时的流程 id' },
      name: { type: 'string', description: 'save 时的流程名' },
      nodes: {
        type: 'array',
        description: 'save 时的节点数组：{id, kind, params?, position?}',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string', description: '节点 id（图内唯一）' },
            kind: { type: 'string', description: '节点种类，如 image-generate / video-generate / script' },
            params: { type: 'object', description: '节点参数（按种类）', additionalProperties: true },
            position: { type: 'object', description: '画布坐标 {x,y}', additionalProperties: true },
          },
        },
      },
      edges: {
        type: 'array',
        description: 'save 时的连线数组：{id?, source, target}',
        items: { type: 'object', description: '连线', additionalProperties: true },
      },
      limit: { type: 'integer', description: `list / runs 最多返回多少行（默认 ${MAX_TOOL_ROWS}）` },
      refresh: { type: 'boolean', description: 'run 时是否跳过成功结果缓存、强制重新生成（默认复用缓存，省钱）' },
    },
    async execute(args) {
      const input = asRecord(args)
      const action = requireString(input, 'action', 'workbench_workflow')
      // `A67`：templates 是全局动作、run/runs 只看 workflowId → projectId 只对 list/save 有意义
      const projectId = typeof input.projectId === 'string' && input.projectId !== '' ? input.projectId : undefined
      if (action === 'list') {
        if (projectId === undefined) throw new Error('workbench_workflow list 需要 projectId')
        const rows = (await store.listWorkflows(projectId)).slice(0, optionalLimit(input))
        return json({ workflows: rows.map(item => ({ id: item.id, name: item.name, nodes: item.nodes.length, edges: item.edges.length, updatedAt: item.updatedAt })), count: rows.length })
      }
      if (action === 'templates') {
        return json({
          templates: DRAMA_TEMPLATES.map(template => ({
            id: template.id, labelKey: template.labelKey, describe: template.describe,
            nodes: template.nodes.map(node => node.kind), edges: template.edges.length,
          })),
          hint: '用 action=from-template 并传 templateId 即可在工作流里实例化',
        })
      }
      if (action === 'from-template') {
        const projectId = requireString(input, 'projectId', 'workbench_workflow from-template')
        const templateId = requireString(input, 'templateId', 'workbench_workflow from-template')
        const template = DRAMA_TEMPLATES.find(candidate => candidate.id === templateId)
        if (template === undefined) {
          throw new Error(`没有模板 ${templateId}；先用 action=templates 看可用模板`)
        }
        const record = instantiateTemplate(template, projectId, () => newWorkbenchId('wfl'))
        const saved = await store.saveWorkflow(record)
        return json({ workflow: { id: saved.id, name: saved.name, nodes: saved.nodes.length, edges: saved.edges.length } })
      }
      if (action === 'save') {
        const saveProjectId = requireString(input, 'projectId', 'workbench_workflow save')
        // 画布坐标是"界面细节"，模型不该为此编数字：缺 position 时按加入顺序自动排布
        const rawNodes = Array.isArray(input.nodes) ? input.nodes : []
        const nodes = rawNodes.map((raw, index) => {
          const node = asRecord(raw)
          const position = asRecord(node.position)
          const finite = typeof position.x === 'number' && Number.isFinite(position.x)
            && typeof position.y === 'number' && Number.isFinite(position.y)
          return {
            ...node,
            position: finite ? { x: position.x, y: position.y } : { x: 40 + (index % 3) * 240, y: 40 + Math.floor(index / 3) * 140 },
          }
        })
        const saved = await store.saveWorkflow({
          ...typeof input.workflowId === 'string' && input.workflowId !== '' ? { id: input.workflowId } : {},
          projectId: saveProjectId,
          name: typeof input.name === 'string' && input.name !== '' ? input.name : '对话创建的流程',
          nodes,
          edges: Array.isArray(input.edges) ? input.edges : [],
        })
        return json({ workflow: { id: saved.id, name: saved.name, nodes: saved.nodes.length, edges: saved.edges.length } })
      }
      if (action === 'run') {
        const workflowId = requireString(input, 'workflowId', 'workbench_workflow run')
        const doc = await store.findWorkflow(workflowId)
        if (doc === undefined) throw new Error(`找不到流程 ${workflowId}；先用 action=list`)
        const run = await runner.begin(doc, input.refresh === true ? { bypassCache: true } : {})
        return json({ run: { id: run.id, status: run.status, ...run.error === undefined ? {} : { error: run.error } } })
      }
      if (action === 'runs') {
        const runsProjectId = requireString(input, 'projectId', 'workbench_workflow runs')
        const rows = (await store.listRuns(runsProjectId, typeof input.workflowId === 'string' && input.workflowId !== '' ? input.workflowId : undefined))
          .slice(0, optionalLimit(input))
        return json({
          runs: rows.map(run => ({
            id: run.id, workflowId: run.workflowId, status: run.status, startedAt: run.startedAt,
            nodes: run.nodeRuns.map(node => ({ id: node.nodeId, status: node.status, ...node.outputPath === undefined ? {} : { outputPath: node.outputPath }, ...node.attempts === undefined ? {} : { attempts: node.attempts } })),
          })),
          count: rows.length,
        })
      }
      return unknownAction('workbench_workflow', action, ['list', 'templates', 'from-template', 'save', 'run', 'runs'])
    },
  })

  // 这个 schema（只 action 必填）会让 defineTool 的泛型把结果类型收敛成 never，
  // 运行时行为不受影响；出参形状由上面 4 个工具共用，注册处只看共同形状。
  const tasks = defineTool({
    name: 'workbench_tasks',
    description:
      '任务与运行记录：list（生成任务账本：模型/提示词/状态/产物/耗时）、renders（导出任务与进度）、'
      + 'render-retry（用原时间轴与原优先级重跑失败的导出）、render-cancel（取消导出）、cancel（按 id 取消生成任务）。'
      + '取消是不可逆动作，只有在用户明确要求时才调用。',
    // 工具结果就是给模型看的 JSON 文本；声明成 string 才能让 defineTool
    // 正确推断出参类型（缺省会被推成 never）
    output: {
      schema: { type: 'string', description: 'JSON 文本结果' },
      // 结果是给模型读的 JSON 文本，直接变成一条文本内容块
      render: (_args, value): ContentBlock[] => [{ type: 'text', text: value }],
    },
    parameters: {
      action: {
        type: 'string', required: true,
        description: 'list / renders / render-retry / render-cancel / cancel',
      },
      projectId: { type: 'string', description: 'list 时按项目过滤（可选）' },
      taskId: { type: 'string', description: 'cancel 时的生成任务 id' },
      renderId: { type: 'string', description: 'cancel 时的导出任务 id' },
      limit: { type: 'integer', description: `list / renders 最多返回多少行（默认 ${MAX_TOOL_ROWS}）` },
    },
    async execute(args) {
      const input = asRecord(args)
      const action = requireString(input, 'action', 'workbench_tasks')
      if (action === 'list') {
        const projectId = typeof input.projectId === 'string' && input.projectId !== '' ? input.projectId : undefined
        const rows = await store.listTasks(optionalLimit(input), projectId)
        return json({
          tasks: rows.map(task => ({
            id: task.id, kind: task.kind, status: task.status, model: task.model, provider: task.provider,
            ...task.outputPath === undefined ? {} : { outputPath: task.outputPath }, createdAt: task.createdAt,
          })),
          count: rows.length,
        })
      }
      if (action === 'renders') {
        const projectId = typeof input.projectId === 'string' && input.projectId !== '' ? input.projectId : undefined
        const rows = renders.list(projectId).slice(0, optionalLimit(input))
        return json({ renders: rows.map(job => ({ id: job.id, timelineId: job.timelineId, status: job.status, percent: job.percent, ...job.outputPath === undefined ? {} : { outputPath: job.outputPath } })), count: rows.length })
      }
      if (action === 'render-retry') {
        // `A59`：按渲染任务 id 重跑（复用原时间轴与原优先级）
        const renderId = requireString(input, 'renderId', 'workbench_tasks render-retry')
        const previous = renders.list().find(job => job.id === renderId)
        if (previous === undefined) throw new Error(`找不到渲染任务 ${renderId}`)
        const blocked = retryError(previous)
        if (blocked !== undefined) throw new Error(blocked)
        const timeline = await store.findTimeline(previous.timelineId)
        if (timeline === undefined) throw new Error(`原时间轴 ${previous.timelineId} 已删除`)
        return json(renders.start(timeline, { ...previous.priority === undefined ? {} : { priority: previous.priority } }))
      }
      if (action === 'render-cancel') {
        const renderId = requireString(input, 'renderId', 'workbench_tasks render-cancel')
        const cancelled = renders.cancel(renderId)
        const job = renders.list().find(candidate => candidate.id === renderId)
        return json({
          cancelled,
          status: job?.status ?? null,
          hint: cancelled ? '已请求取消（排队中的会直接摘掉，在跑的会杀掉 ffmpeg 并清理半成品）' : '没有找到在跑的导出任务（可能已结束）',
        })
      }
      if (action === 'cancel') {
        const taskId = typeof input.taskId === 'string' && input.taskId !== '' ? input.taskId : undefined
        const renderId = typeof input.renderId === 'string' && input.renderId !== '' ? input.renderId : undefined
        if (taskId === undefined && renderId === undefined) throw new Error('cancel 需要 taskId 或 renderId')
        const cancelledTask = taskId === undefined ? false : deps.registry.cancel(taskId)
        const cancelledRender = renderId === undefined ? false : renders.cancel(renderId)
        return json({ cancelledTask, cancelledRender, hint: cancelledTask || cancelledRender ? undefined : '没有找到在跑的任务（可能已经结束）' })
      }
      return unknownAction('workbench_tasks', action, ['list', 'renders', 'cancel', 'render-cancel', 'render-retry'])
    },
  })

  // 五个工具的参数 schema 各不相同，这里用一次显式断言收敛成共同形状（注册处只看共同形状）
  const tools = [projects, assets, timeline, workflow, tasks]
  return tools as unknown as Array<ReturnType<typeof defineTool>>
}

/**
 * 解析导出预设 id → 导出规格（`A31` 内置优先，其次 `A48` 用户自定义）。
 * @param store - 工作台存储（查自定义预设）。
 * @param presetId - 预设 id。
 * @returns 导出规格。
 * @throws {Error} 两边都找不到时（提示用 presets/list 看可选值）。
 */
async function resolvePresetFormat(store: WorkbenchStore, presetId: string): Promise<{ width: number; height: number; frameRate: number; bitrateKbps?: number }> {
  try {
    return presetToFormat(presetId)
  } catch {
    const custom = (await store.listExportPresets()).find(preset => preset.id === presetId)
    if (custom === undefined) throw new Error(`没有导出预设 ${presetId}：用 presets/list 看可选值`)
    return {
      width: custom.width, height: custom.height, frameRate: custom.frameRate,
      ...custom.bitrateKbps === undefined ? {} : { bitrateKbps: custom.bitrateKbps },
    }
  }
}
