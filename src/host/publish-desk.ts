/**
 * 发布工作台宿主能力（`P2-5.1a`）：就绪包整理、创作页唤起、封面候选抽帧。
 *
 * 全部能力只在本机执行、只写 `outputs/` 内、只访问平台预设里的 https 白名单 URL；
 * 不保存平台凭据、不操作用户浏览器、不复制 GB 级 mp4（就绪包只写小文本文件，
 * 成片/封面/字幕/manifest 用绝对路径引用）。
 *
 * @module dsh-image-video/host/publish-desk
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join, resolve, sep } from 'node:path'
import { spawn } from 'node:child_process'
import {
  PUBLISH_PLATFORM_REV, buildPublishMeta, resolvePlatform, sanitizeFileNamePart,
  type PlatformPreset,
} from '../workbench/publish-spec.ts'
import {
  defaultCoverTimes, publishCopyText, type PublishCopy, type PublishExitKind,
} from '../workbench/publish-desk.ts'
import { effectiveDurationMs, timelineDurationMs, type TimelineRecord } from '../workbench/timeline.ts'
import type { PublishAssistMode } from '../workbench/publish-desk.ts'
import { probeFfmpeg } from '../media/ffmpeg.ts'

/** 宿主执行外部命令的最小执行器（测试可替换，不真的弹浏览器/跑 ffmpeg）。 */
export type DeskRunner = (command: string, args: readonly string[]) => Promise<void>

const defaultRun: DeskRunner = (command, args) => new Promise((resolvePromise, rejectPromise) => {
  const child = spawn(command, [...args], { stdio: 'ignore' })
  child.on('error', rejectPromise)
  child.on('close', code => {
    if (code === 0 || (process.platform === 'win32' && command === 'explorer' && code === 1)) {
      resolvePromise()
    } else {
      rejectPromise(new Error(`${command} exit code ${code}`))
    }
  })
})

/** 判断一个路径是否落在 `outputsDir` 内（含目录本身）。 */
export function isInsideOutputs(path: string, outputsDir: string): boolean {
  const root = resolve(outputsDir)
  const target = resolve(path)
  return target === root || target.startsWith(root + sep)
}

/** 打开平台创作页的结果。 */
export interface OpenStudioResult {
  readonly ok: boolean
  readonly url: string
  readonly reason?: string
}

/**
 * 唤起系统默认浏览器打开平台创作页。
 *
 * **只认 `PUBLISH_PLATFORMS[platform].studioUrl` 的 https 白名单**：不接受客户端传
 * 任意 URL，也不拼 shell 命令，杜绝命令注入与钓鱼跳转。剪贴板由前端写。
 * @param platform - 平台 id。
 * @param run - 命令执行器；缺省真唤起系统浏览器。
 * @returns 结果（失败带人话原因，不假装成功）。
 */
export async function openStudioUrl(platform: string, run: DeskRunner = defaultRun): Promise<OpenStudioResult> {
  let preset: PlatformPreset
  try {
    preset = resolvePlatform(platform)
  } catch {
    return { ok: false, url: '', reason: `未知发布平台：${platform}` }
  }
  const url = preset.studioUrl
  if (url === undefined || !/^https:\/\/[^\s"'<>]+$/u.test(url)) {
    return { ok: false, url: '', reason: `${preset.name} 没有可打开的平台创作页入口，请手动前往其官网` }
  }
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
  try {
    await run(command, [url])
    return { ok: true, url }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, url, reason: `无法唤起系统浏览器（${command}）：${message.slice(0, 120)}；请手动打开 ${url}` }
  }
}

/** 就绪包里引用的一项产物。 */
export interface PublishPackageFile {
  readonly kind: string
  readonly path: string
}

/** 交给宿主 Agent 的浏览器协同授权信息（只写清单，不执行浏览器动作）。 */
export interface PublishPackageAssistMeta {
  readonly mode?: PublishAssistMode
  readonly authorizedAt?: string
  readonly status?: string
  readonly assistPolicy?: 'prefill-only' | 'confirm-to-publish'
}

/** 就绪包里给宿主 Agent 的交接块（§13.2 `manifest.publishDesk`）。 */
export interface PublishPackageDeskMeta {
  readonly coverAtMs?: number
  readonly slices?: readonly string[]
  readonly plannedAt?: string
  readonly readiness?: { readonly required: readonly string[], readonly recommended: readonly string[] }
  readonly assist?: PublishPackageAssistMeta
}

/** 就绪包输入。 */
export interface PublishPackageInput {
  readonly outputsDir: string
  readonly recordId: string
  readonly platform?: string
  readonly copy?: PublishCopy
  readonly files?: readonly PublishPackageFile[]
  readonly exits?: readonly PublishExitKind[]
  /** 可选：覆盖目标目录（必须在 outputsDir 内）。 */
  readonly destDir?: string
  /** 可选：宿主 Agent 交接元数据；给出时写入 `package-manifest.json.publishDesk`。 */
  readonly publishDesk?: PublishPackageDeskMeta
  readonly nowIso?: string
}

/** 就绪包结果。 */
export interface PublishPackageResult {
  readonly packageDir: string
  readonly files: readonly PublishPackageFile[]
  readonly missing: readonly string[]
}

/**
 * 整理就绪包：只写 `文案.txt` / `上传说明.md` / `package-manifest.json` 三个小文件。
 *
 * mp4/封面/字幕/manifest 用绝对路径引用，**不复制 mp4**（GB 级重复磁盘）。
 * 缺失的产物在 `missing` 里逐条点名，绝不写「全部就绪」的假成功清单。
 * @param input - 就绪包输入。
 * @returns 包目录、文件清单与缺失清单。
 */
export async function buildPublishPackage(input: PublishPackageInput): Promise<PublishPackageResult> {
  const safeId = sanitizeFileNamePart(input.recordId, 40)
  if (safeId === '') throw new Error('recordId 不合法，无法确定就绪包目录')
  const root = resolve(input.outputsDir)
  const destDir = input.destDir === undefined
    ? join(root, 'publish', safeId)
    : resolve(input.destDir)
  if (!isInsideOutputs(destDir, root)) {
    throw new Error('就绪包目录必须在 outputs 目录内')
  }
  const preset = input.platform === undefined || input.platform === ''
    ? undefined
    : resolvePlatform(input.platform)
  const copy: PublishCopy = input.copy ?? { title: '', description: '', tags: [] }
  const meta = preset === undefined
    ? { title: copy.title, description: copy.description, tags: [...copy.tags], warnings: [] }
    : buildPublishMeta({ platform: preset, title: copy.title, description: copy.description, tags: copy.tags })
  const missing: string[] = []
  const existing: PublishPackageFile[] = []
  for (const file of input.files ?? []) {
    const target = resolve(file.path)
    if (!isInsideOutputs(target, root)) {
      missing.push(`${file.path}（不在 outputs 目录内）`)
      continue
    }
    try {
      const info = await stat(target)
      if (!info.isFile()) {
        missing.push(file.path)
        continue
      }
      existing.push({ kind: file.kind, path: target })
    } catch {
      missing.push(file.path)
    }
  }
  await mkdir(destDir, { recursive: true })
  const copyPath = join(destDir, '文案.txt')
  const guidePath = join(destDir, '上传说明.md')
  const manifestPath = join(destDir, 'package-manifest.json')
  const copyText = publishCopyText({ title: meta.title, description: meta.description, tags: meta.tags })
  const guide = [
    `# ${preset === undefined ? '通用' : preset.name} 上传说明`,
    '',
    '本目录只存放文案与说明；成片、封面、字幕与渲染清单按下方绝对路径引用，未复制大文件。',
    '',
    '## 操作步骤',
    '1. 在发布专用浏览器打开平台创作页（工作台的「打开创作页并复制文案」可唤起）。',
    '2. 上传主成片（video）与封面（cover），按需附带字幕（srt）。',
    '3. 粘贴 `文案.txt` 里的标题、描述与话题；若提示超限，请手动精简，工具不会替你截断。',
    '4. **默认停在「发布 / 投稿」按钮前，由你本人确认后点击**；一键发布代点需面板显式授权并勾选确认。',
    '',
    '## 引用文件',
    ...(existing.length === 0 ? ['（无已就绪的产物文件）'] : existing.map(file => `- ${file.kind}: ${file.path}`)),
    ...(missing.length === 0 ? [] : ['', '## 缺失文件（需重新导出）', ...missing.map(path => `- ${path}`)]),
    ...(preset === undefined ? [] : ['', `推荐规格：${preset.width}×${preset.height} @${preset.frameRate}fps，封面 ${preset.coverWidth}×${preset.coverHeight}`, `定时窗口：${preset.timingWindowHint ?? '以后台为准'}`]),
    '',
    '平台没有个人发布 API；本工具不保存账号凭据、不模拟登录、不绕过验证码。',
  ].join('\n')
  const deskMeta = input.publishDesk
  const referencedByKind: Record<string, string> = {}
  for (const file of existing) {
    if (referencedByKind[file.kind] === undefined) referencedByKind[file.kind] = file.path
  }
  const publishDesk = deskMeta === undefined ? undefined : {
    platform: preset?.id ?? '',
    platformRev: PUBLISH_PLATFORM_REV,
    packageDir: destDir,
    files: {
      ...referencedByKind.video === undefined ? {} : { video: referencedByKind.video },
      ...referencedByKind.cover === undefined ? {} : { cover: referencedByKind.cover },
      ...referencedByKind.subtitle === undefined ? {} : { subtitle: referencedByKind.subtitle },
    },
    copy: { title: meta.title, description: meta.description, tags: meta.tags },
    ...deskMeta.coverAtMs === undefined ? {} : { coverAtMs: deskMeta.coverAtMs },
    ...deskMeta.slices === undefined ? {} : { slices: [...deskMeta.slices] },
    ...deskMeta.plannedAt === undefined ? {} : { plannedAt: deskMeta.plannedAt },
    ...deskMeta.readiness === undefined ? {} : {
      readiness: {
        required: [...deskMeta.readiness.required],
        recommended: [...deskMeta.readiness.recommended],
      },
    },
    ...deskMeta.assist === undefined ? {} : {
      assist: {
        ...deskMeta.assist.mode === undefined ? {} : { mode: deskMeta.assist.mode },
        ...deskMeta.assist.authorizedAt === undefined ? {} : { authorizedAt: deskMeta.assist.authorizedAt },
        ...deskMeta.assist.status === undefined ? {} : { status: deskMeta.assist.status },
        assistPolicy: deskMeta.assist.assistPolicy ?? preset?.assistPolicy ?? 'prefill-only',
      },
    },
  }
  const manifest = {
    version: 1,
    recordId: safeId,
    platform: preset?.id ?? '',
    platformRev: PUBLISH_PLATFORM_REV,
    generatedAt: input.nowIso ?? new Date().toISOString(),
    exits: [...(input.exits ?? ['local'])],
    copy: { title: meta.title, description: meta.description, tags: meta.tags },
    ...copyWarningsBlock(meta.warnings.map(warning => warning.message)),
    referencedFiles: existing,
    missing,
    ...publishDesk === undefined ? {} : { publishDesk },
  }
  await Promise.all([
    writeFile(copyPath, `${copyText}\n`, 'utf8'),
    writeFile(guidePath, `${guide}\n`, 'utf8'),
    writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8'),
  ])
  return {
    packageDir: destDir,
    files: [
      ...existing,
      { kind: 'copy', path: copyPath },
      { kind: 'guide', path: guidePath },
      { kind: 'package-manifest', path: manifestPath },
    ],
    missing,
  }
}

function copyWarningsBlock(warnings: readonly string[]): { readonly copyWarnings: readonly string[] } | Record<string, never> {
  return warnings.length === 0 ? {} : { copyWarnings: warnings }
}

/** 一张候选封面帧。 */
export interface CoverCandidateFrame {
  readonly atMs: number
  readonly url: string
  readonly path: string
}

/** 封面候选抽帧结果。 */
export interface CoverCandidatesResult {
  readonly frames: readonly CoverCandidateFrame[]
  /** 用源素材按时段推算的预览帧（非整条时间轴合成结果），界面需说明。 */
  readonly approximate?: boolean
  readonly reason?: string
}

/** 封面候选输入。 */
export interface CoverCandidatesInput {
  readonly outputsDir: string
  readonly timeline: TimelineRecord
  readonly atMs?: readonly number[]
  readonly ffmpegPath?: string
  readonly sourcePath?: string
  /** 导出历史账本路径（由宿主按真实位置传入，不猜 outputs 父目录）。 */
  readonly exportsFile?: string
  readonly run?: DeskRunner
}

/**
 * 抽 4 张候选封面帧（0.5s / 25% / 50% / 75%），落到 outputs 根目录走 `/outputs/<文件名>`。
 *
 * 优先用该时间轴最近一次成功的导出成片抽帧（精确位置）；还没有成片时退回第一
 * 段视频素材按片段 inMs/speed 换算位置抽帧，并标 `approximate: true`，让界面
 * 诚实提示「预览帧来自素材，最终封面以导出成片为准」。抽不到返回空数组+原因。
 * @param input - 抽帧输入。
 * @returns 候选帧列表与原因。
 */
export async function extractCoverCandidates(input: CoverCandidatesInput): Promise<CoverCandidatesResult> {
  const root = resolve(input.outputsDir)
  const durationMs = timelineDurationMs(input.timeline.tracks)
  if (durationMs <= 0) return { frames: [], reason: '这条时间轴没有可抽帧的画面时长' }
  const ffmpegPath = input.ffmpegPath ?? (await probeFfmpeg()).path
  if (ffmpegPath === undefined) return { frames: [], reason: '宿主没有可用的 ffmpeg，无法抽取候选封面' }
  let source = input.sourcePath
  // 显式传入 sourcePath 表示传的是素材而非整片渲染结果，位置为换算预览
  let approximate = source !== undefined
  if (source === undefined || !isInsideOutputs(source, root)) {
    const history = input.exportsFile === undefined
      ? undefined
      : await readRecentExportPath(input.exportsFile, root, input.timeline.id)
    if (history !== undefined) {
      source = history
    } else {
      const clip = input.timeline.tracks
        .filter(track => track.kind === 'video')
        .flatMap(track => track.clips)
        .find(candidate => candidate.assetPath !== undefined && isInsideOutputs(candidate.assetPath, root))
      if (clip?.assetPath === undefined) {
        return { frames: [], reason: '找不到可抽帧的成片或视频素材（文件可能不在 outputs 目录内）' }
      }
      source = clip.assetPath
      approximate = true
    }
  }
  const times = input.atMs === undefined || input.atMs.length === 0
    ? defaultCoverTimes(durationMs)
    : input.atMs.map(value => Math.round(Math.min(durationMs, Math.max(0, value))))
  const run = input.run ?? defaultRun
  const safeId = sanitizeFileNamePart(input.timeline.id, 20) || 'timeline'
  const frames: CoverCandidateFrame[] = []
  const failures: string[] = []
  for (const [index, atMs] of times.entries()) {
    const sourceSec = approximate
      ? Math.max(0, sourceTimeMsFor(input.timeline, atMs) / 1000)
      : atMs / 1000
    const name = `publish-cover-${safeId}-${index + 1}.jpg`
    const outPath = join(root, name)
    try {
      await run(ffmpegPath, [
        '-hide_banner', '-loglevel', 'error', '-ss', sourceSec.toFixed(3),
        '-i', source, '-frames:v', '1', '-y', outPath,
      ])
      const info = await stat(outPath)
      if (info.size === 0) throw new Error('抽帧结果为空')
      frames.push({ atMs, url: `/outputs/${encodeURIComponent(basename(outPath))}`, path: outPath })
    } catch (error) {
      failures.push(`${(atMs / 1000).toFixed(1)}s（${error instanceof Error ? error.message.slice(0, 60) : '失败'}）`)
    }
  }
  return {
    frames,
    ...approximate === true && frames.length > 0 ? { approximate: true } : {},
    ...failures.length === 0 ? {} : { reason: `部分时间点抽帧失败：${failures.join('；')}` },
  }
}

/** 把时间轴坐标映射到该时刻所在视频片段的源内时间（含 inMs 与 speed）。 */
function sourceTimeMsFor(timeline: TimelineRecord, atMs: number): number {
  const clips = timeline.tracks.filter(track => track.kind === 'video').flatMap(track => track.clips)
  const hit = clips.find(clip => atMs >= clip.startMs && atMs < clip.startMs + effectiveDurationMs(clip))
    ?? clips.find(clip => clip.startMs + effectiveDurationMs(clip) >= atMs)
  if (hit === undefined) return 0
  return (hit.inMs ?? 0) + Math.max(0, atMs - hit.startMs) * (hit.speed ?? 1)
}

/** 从 exports.json 找该时间轴最近一次成功导出且仍在 outputs 内的 mp4。 */
async function readRecentExportPath(exportsFile: string, outputsDir: string, timelineId: string): Promise<string | undefined> {
  try {
    const parsed = JSON.parse(await readFile(exportsFile, 'utf8')) as {
      readonly exports?: readonly { readonly timelineId?: string, readonly status?: string, readonly outputPath?: string }[]
    }
    return parsed.exports?.find(entry =>
      entry.timelineId === timelineId && entry.status === 'succeeded'
      && entry.outputPath !== undefined && isInsideOutputs(entry.outputPath, outputsDir))?.outputPath
  } catch {
    return undefined
  }
}
