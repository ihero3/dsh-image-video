/**
 * `rea-video` 本地 CLI 适配层（仅宿主使用）。
 *
 * 「提取提示词」的深度逆向模式：先让 rea-video 做确定性取证（切镜、帧率/噪点/
 * 元数据、包装时间轴、音轨分离、真实素材等），再由文本模型结合这些证据写报告和
 * 逐镜提示词。CLI 是可选的：没装时调用方回退到纯模型同口径分析，绝不阻断提取。
 *
 * 安装（任选其一）：
 *   uv tool install --python 3.12 "rea-video[ocr,asr] @ git+https://github.com/JuneYaooo/rea-video"
 *   pipx install "rea-video[ocr,asr] @ git+https://github.com/JuneYaooo/rea-video"
 *
 * 查找顺序：`REA_VIDEO_BIN` → 插件配置 `reaVideo.command` → PATH → 常见安装目录 →
 * 仓库内 `.tools/rea-video-venv/bin/rea-video`（开发机）。配置里的显式路径找不到时
 * 不自动换另一个安装，避免悄悄用到不是用户指定的版本。
 *
 * @module dsh-image-video/workbench/rea-video
 */
import { spawn } from 'node:child_process'
import { constants as fsConstants, existsSync } from 'node:fs'
import { access, mkdir, readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** 默认命令；插件配置里 `reaVideo.command` 留空即禁用 CLI。 */
const DEFAULT_COMMAND = 'rea-video'
/** 单次 decompose 的硬超时：长视频 + 首次下载模型可能很慢，但不能无限挂着。 */
const DECOMPOSE_TIMEOUT_MS = 20 * 60_000
/** 摘要/读取等辅助命令的超时。 */
const SUMMARY_TIMEOUT_MS = 60_000
/** 捕获 stdout/stderr 的上限（只用于错误与摘要，不用于展现完整日志）。 */
const MAX_CAPTURE_CHARS = 64 * 1024
/** 最多把多少张逐镜联系表交给文本模型；超过时按镜头等距抽样。 */
const MAX_SHOT_SHEETS = 12

/** 搜索工作区工具最多向上几级（源码 `src/workbench` 与构建后的 `lib` 深度不同）。 */
const WORKSPACE_SEARCH_LEVELS = 5

/** 深度逆向模式输出结构：独立于普通 Skill，强制 Markdown 报告。 */
export const REA_VIDEO_DEEP_SYSTEM = [
  '你是视频制作方式逆向工程师，按 rea-video 的方法拆解用户给出的视频。',
  '目标：逐镜判断底层画面怎么做的，拆出后期叠加层、剪辑节奏、声音和真实素材，再给可执行的复刻路线与逐镜提示词。',
  '',
  '制作方式 11 类：实拍 / 影视片段 / AI 视频 / 数字人 / 3D 渲染 / 2D 动画 / 定格动画 / 代码模板渲染 / 录屏截图 / 静态图推拉 / 静帧。实拍还要标是否有 AI 加工（换脸、对口型、风格化、换装、换背景）。',
  '证据优先：帧率规律、噪点分布、AIGC 元数据/文件标签、整图推拉、切点与关键帧、包装时间轴、音轨分离/ASR/BPM/音效落点。实拍/AI/3D 判断不要只看画风。',
  '当前输入可能只有按时间轴抽取的若干帧和一段 rea-video 工具取证。没有声音/字幕/贴纸证据时写「当前输入无法确认」，不要编造；工具给了低置信或待确认的结论，照实保留并写进不确定点。',
  '本模式不使用用户的逆向 Skill，按下面的 Markdown 报告结构输出。',
  '',
  '输出中文 Markdown，不要用代码块包裹，固定结构：',
  '## 一句话结论',
  '一句话说明制作方式构成（如：实拍 40% + AI 视频 60%）和这条视频最重要的看点。',
  '## 制作方式判定',
  '逐镜列出：序号、时间、时长、制作方式、置信度、证据。可合并极短的同类型镜头，但不要漏掉明显切点。',
  '## 分镜与提示词',
  '每个可辨认镜头写一小节，格式：',
  '### #1 00:00.0–00:01.4（1.4s） · 代码模板渲染（77%）',
  '- 证据：…',
  '- 画面与运镜：…',
  '- 叠加层：字幕/花字/贴纸/画中画；没有证据写无法确认。',
  '- 复刻路线：AI 生成 / 实拍 / 代码渲染 / 录屏，并写清为什么。',
  '- imagePrompt：可直接生图的提示词；',
  '- videoPrompt：动作 + 运镜 + 节奏。',
  '## 剪辑与包装',
  '切点、节奏、是否卡点；字幕/花字/贴纸/画中画的时间与样式。没有证据写无法确认。',
  '## 声音',
  '人声（真人/AI）、配乐（来源、BPM）、音效（落点、对应画面）。没有音轨分析就明确写「未提供音轨分析，无法确认」。',
  '## 真实素材清单',
  '列出必须用户提供的原文件（录屏、截图、产品图、照片等）；区分 AI/3D 画面里出现的商品/人物是「参考素材」而不是嵌入素材。',
  '## 复刻路线',
  '按生成单元或拍摄场次给步骤：哪些镜头合并成一次 AI 生成、哪些实拍、哪些用代码/模板、哪些录屏；每步写清要喂给模型的素材。',
  '## 不确定点',
  '还缺哪些证据、哪些判断需要看图/听声/元数据复核。',
  '',
  '规则：只写能从当前帧和工具取证确认的事实；道具、台词、品牌、声音来源不要猜；提示词要具体到主体、环境、光线、构图、镜头运动；不要输出 JSON。',
].join('\n')

/** 一次深度逆向的结果；`summary`/`videoMd`/`timelineMd` 都可能为空（CLI 版本差异）。 */
export interface ReaVideoArtifact {
  readonly dir: string
  readonly summary: string
  readonly videoMd: string
  readonly timelineMd: string
  readonly reportHtmlPath: string
  readonly reportMdPath: string
  /** `shots/shot_XXX.jpg` 逐镜联系表（最多 MAX_SHOT_SHEETS 张；超过时等距抽样）。 */
  readonly shotImages: readonly {
    readonly name: string
    readonly data: Uint8Array
    readonly index: number
  }[]
}

/** CLI 没安装/未找到。 */
export class ReaVideoUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReaVideoUnavailableError'
  }
}

/** CLI 找到但执行失败。 */
export class ReaVideoRunError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReaVideoRunError'
  }
}

/** 插件配置里的 rea-video 段。 */
export interface ReaVideoOptions {
  /** 可执行文件/路径；空串 = 禁用 CLI（仍可用模型同口径分析）。 */
  readonly command?: string
  /** 是否给 decompose 传 `--vlm`；需要 rea-video 自己配置的 VLM。 */
  readonly vlm?: boolean
}

/** 从候选目录找可执行文件；找不到返回 undefined。 */
async function findExecutable(candidates: readonly string[]): Promise<string | undefined> {
  const seen = new Set<string>()
  for (const candidate of candidates) {
    if (candidate.trim() === '') continue
    const absolute = resolve(candidate)
    if (seen.has(absolute)) continue
    seen.add(absolute)
    try {
      await access(absolute, fsConstants.X_OK)
      return absolute
    } catch {
      // 继续找下一个候选
    }
  }
  return undefined
}

/** Windows 下同时尝试无扩展名与 .exe/.cmd；其他平台原样。 */
function commandNames(command: string): string[] {
  if (process.platform !== 'win32' || /\.(?:exe|cmd|bat|com)$/i.test(command)) return [command]
  return [command, `${command}.exe`, `${command}.cmd`, `${command}.bat`]
}

/** 从当前模块位置向上找仓库根，兼容源码与 lib 构建产物。 */
function workspaceRoots(): string[] {
  const roots = new Set<string>()
  let current = dirname(fileURLToPath(import.meta.url))
  for (let level = 0; level < WORKSPACE_SEARCH_LEVELS; level += 1) {
    roots.add(current)
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  roots.add(process.cwd())
  return [...roots]
}

/** 如果命令来自仓库内 `.tools/rea-video-venv`，把模型/偏好目录也指向 `.tools`（与 CLI 默认分开）。 */
function workspaceToolEnv(command: string): Record<string, string> {
  for (const root of workspaceRoots()) {
    const tools = join(root, '.tools')
    if (!command.startsWith(join(tools, 'rea-video-venv'))) continue
    const env: Record<string, string> = {}
    const models = join(tools, 'rea-video-models')
    const home = join(tools, 'rea-video-home')
    if (existsSync(models)) env.REA_VIDEO_MODELS = models
    if (existsSync(home)) env.REA_VIDEO_HOME = home
    return env
  }
  return {}
}

/**
 * 解析 rea-video 可执行文件：环境变量 > 配置 > PATH > 常见目录 > 仓库内开发 venv。
 * @param configured - 配置里的命令/路径；空串表示禁用。
 * @returns 可执行文件绝对路径；找不到返回 undefined。
 */
export async function resolveReaVideoCommand(configured: string | undefined): Promise<string | undefined> {
  const raw = (configured ?? DEFAULT_COMMAND).trim()
  if (raw === '') return undefined
  const candidates: string[] = []
  const fromEnv = process.env.REA_VIDEO_BIN?.trim()
  if (fromEnv !== undefined && fromEnv !== '') candidates.push(fromEnv)
  candidates.push(raw)

  const explicitPath = /[\\/]/.test(raw)
  if (!explicitPath) {
    const names = commandNames(raw)
    for (const dir of (process.env.PATH ?? '').split(delimiter)) {
      if (dir === '') continue
      for (const name of names) candidates.push(join(dir, name))
    }
    const commonDirs = [
      join(homedir(), '.local', 'bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
    ]
    for (const dir of commonDirs) {
      for (const name of names) candidates.push(join(dir, name))
    }
    for (const root of workspaceRoots()) {
      for (const name of names) {
        candidates.push(join(root, '.tools', 'rea-video-venv', 'bin', name))
      }
    }
  }
  return findExecutable(candidates)
}

/** 去掉终端 ANSI 色码（CLI 在非 TTY 下通常没有，但摘要可能带）。 */
function stripAnsi(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/\u001b\[[0-9;]*m/gu, '')
}

/** 只保留最后一段输出，避免错误信息无限长。 */
function tail(value: string, limit = 240): string {
  const clean = stripAnsi(value).trim().replace(/\s+/gu, ' ')
  return clean.length <= limit ? clean : `…${clean.slice(-limit)}`
}

interface ProcessResult {
  readonly stdout: string
  readonly stderr: string
}

/** 运行 CLI 子进程；支持取消、超时和输出封顶。 */
async function runProcess(
  command: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly signal?: AbortSignal; readonly timeoutMs: number; readonly env?: Record<string, string> },
): Promise<ProcessResult> {
  return await new Promise<ProcessResult>((resolveCall, rejectCall) => {
    const pathParts = [process.env.PATH, join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
      .filter((part): part is string => part !== undefined && part !== '')
    // Windows 下 .cmd/.bat（如 Python venv 的 rea-video.cmd）必须走 cmd.exe shell，
    // 否则 Node 直接 CreateProcess 会报 EINVAL/EFTYPE；含空格的参数由调用方按 cmd 口径加引号。
    const windowsScript = process.platform === 'win32' && /\.(?:cmd|bat)$/iu.test(command)
    const spawnArgs = windowsScript
      ? args.map(arg => /\s/u.test(arg) ? `"${arg.replace(/"/gu, '""')}"` : arg)
      : [...args]
    const child = spawn(command, spawnArgs, {
      cwd: options.cwd,
      env: { ...process.env, PATH: pathParts.join(delimiter), ...options.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      ...windowsScript ? { shell: true } : {},
      windowsHide: true,
      detached: process.platform !== 'win32',
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    let timedOut = false
    let aborted = false
    const timer = setTimeout(() => {
      timedOut = true
      kill()
    }, options.timeoutMs)
    const onAbort = (): void => {
      aborted = true
      kill()
    }
    const kill = (): void => {
      try {
        if (process.platform !== 'win32' && child.pid !== undefined) process.kill(-child.pid, 'SIGKILL')
        else child.kill('SIGKILL')
      } catch {
        try { child.kill('SIGKILL') } catch { /* 进程已退出 */ }
      }
    }
    const finish = (error?: Error, result?: ProcessResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      if (error !== undefined) rejectCall(error)
      else resolveCall(result ?? { stdout, stderr })
    }
    if (options.signal?.aborted === true) {
      aborted = true
      kill()
    } else {
      options.signal?.addEventListener('abort', onAbort, { once: true })
    }
    child.stdout?.on('data', (chunk: Buffer | string) => {
      stdout += String(chunk)
      if (stdout.length > MAX_CAPTURE_CHARS) stdout = stdout.slice(-MAX_CAPTURE_CHARS)
    })
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr += String(chunk)
      if (stderr.length > MAX_CAPTURE_CHARS) stderr = stderr.slice(-MAX_CAPTURE_CHARS)
    })
    child.on('error', error => {
      if (aborted || timedOut) return
      finish(new ReaVideoRunError(`无法启动 rea-video：${error.message}`))
    })
    child.on('close', code => {
      if (aborted) {
        finish(Object.assign(new Error('rea-video 已取消'), { name: 'AbortError' }))
        return
      }
      if (timedOut) {
        finish(new ReaVideoRunError(`rea-video 超时（${Math.round(options.timeoutMs / 60_000)} 分钟）`))
        return
      }
      if (code === 0) {
        finish(undefined, { stdout: stripAnsi(stdout).trim(), stderr: stripAnsi(stderr).trim() })
        return
      }
      const detail = tail(stderr) || tail(stdout)
      finish(new ReaVideoRunError(`rea-video 退出码 ${String(code)}${detail === '' ? '' : `：${detail}`}`))
    })
  })
}

/** 读一个可选文本文件；文件不存在或读失败时退回空串。 */
async function readOptionalText(path: string): Promise<string> {
  try {
    return stripAnsi(await readFile(path, 'utf8'))
  } catch {
    return ''
  }
}

/** 输入视频文件名折成输出目录里的安全片段。 */
function safeStem(videoPath: string): string {
  const raw = basename(videoPath, extname(videoPath))
  const safe = raw.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[-.]+|[-.]+$/gu, '').slice(0, 48)
  return safe === '' ? 'video' : safe
}

/** 读 `shots/shot_XXX.jpg` 逐镜联系表（只取每镜一张，不含元素/首尾帧拆分图）。 */
async function readShotImages(dir: string): Promise<ReaVideoArtifact['shotImages']> {
  let names: string[]
  try {
    names = await readdir(join(dir, 'shots'))
  } catch {
    return []
  }
  const sheets = names
    .map(name => ({ name, match: /^shot_(\d+)\.jpe?g$/i.exec(name) }))
    .filter((entry): entry is { name: string; match: RegExpExecArray } => entry.match !== null)
    .map(entry => ({ name: entry.name, index: Number(entry.match[1]) }))
    .sort((left, right) => left.index - right.index)
  const picked = sheets.length <= MAX_SHOT_SHEETS
    ? sheets
    : Array.from({ length: MAX_SHOT_SHEETS }, (_, slot) => sheets[Math.round(slot * (sheets.length - 1) / (MAX_SHOT_SHEETS - 1))]!)
  return await Promise.all(picked.map(async entry => ({
    ...entry,
    data: await readFile(join(dir, 'shots', entry.name)),
  })))
}

/** 读 decompose 产出的片段；缺文件不抛错，交给上层决定。 */
async function collectArtifact(dir: string): Promise<ReaVideoArtifact> {
  const [summary, videoMd, timelineMd, shotImages] = await Promise.all([
    readOptionalText(join(dir, 'summary.txt')),
    readOptionalText(join(dir, 'VIDEO.md')),
    readOptionalText(join(dir, 'video', 'timeline.md')),
    readShotImages(dir),
  ])
  return {
    dir,
    summary,
    videoMd,
    timelineMd,
    reportHtmlPath: join(dir, 'report.html'),
    reportMdPath: join(dir, 'report.md'),
    shotImages,
  }
}

/**
 * 运行 `rea-video decompose`，输出到 `outputs/rea-video/<名>-<时间>/`。
 * 不创建最终目录（CLI 自己建），只创建父目录，避免 CLI 对已存在目录的行为差异。
 * @param input - 视频路径、输出根、命令配置、取消信号。
 * @returns 报告路径 + 摘要/VIDEO.md/timeline 文本。
 */
export async function runReaVideoDecompose(input: {
  readonly videoPath: string
  readonly outputsDir: string
  readonly options?: ReaVideoOptions
  readonly signal?: AbortSignal
}): Promise<ReaVideoArtifact> {
  const command = await resolveReaVideoCommand(input.options?.command)
  if (command === undefined) {
    throw new ReaVideoUnavailableError('未找到 rea-video 可执行文件。安装后重试，或在插件配置里设置 reaVideo.command。')
  }
  const toolEnv = workspaceToolEnv(command)
  const root = join(input.outputsDir, 'rea-video')
  await mkdir(root, { recursive: true })
  const dir = join(root, `${safeStem(input.videoPath)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`)
  const args = [
    'decompose', input.videoPath, '-o', dir, '--lang', 'zh',
    ...input.options?.vlm === true ? ['--vlm'] : [],
  ]
  await runProcess(command, args, {
    cwd: input.outputsDir,
    ...input.signal === undefined ? {} : { signal: input.signal },
    timeoutMs: DECOMPOSE_TIMEOUT_MS,
    env: toolEnv,
  })
  const artifact = await collectArtifact(dir)
  // `summary` 是官方推荐的紧凑摘要（含 VLM 是否生效、低置信镜头）；失败不拖垮整份报告。
  try {
    const result = await runProcess(command, ['summary', join(dir, 'breakdown.json')], {
      cwd: input.outputsDir,
      ...input.signal === undefined ? {} : { signal: input.signal },
      timeoutMs: SUMMARY_TIMEOUT_MS,
      env: toolEnv,
    })
    return { ...artifact, summary: result.stdout }
  } catch {
    return artifact
  }
}

/** 把工具取证压成给文本模型看的上下文（有上限，避免把整份 report 塞进对话）。 */
export function reaVideoEvidenceText(artifact: ReaVideoArtifact): string {
  const cap = (text: string, limit: number): string => {
    const trimmed = text.trim()
    if (trimmed === '') return ''
    return trimmed.length <= limit ? trimmed : `${trimmed.slice(0, limit)}\n…（已截断，原文共 ${trimmed.length} 字）`
  }
  const parts: string[] = []
  const summary = cap(artifact.summary, 4000)
  if (summary !== '') parts.push(`### rea-video summary\n${summary}`)
  const videoMd = cap(artifact.videoMd, 7000)
  if (videoMd !== '') parts.push(`### VIDEO.md\n${videoMd}`)
  const timeline = cap(artifact.timelineMd, 6000)
  if (timeline !== '') parts.push(`### video/timeline.md\n${timeline}`)
  return parts.join('\n\n')
}

/** 报告链接：优先 report.html，缺失时退回 report.md。 */
export function reaVideoReportLink(artifact: ReaVideoArtifact): string {
  const target = artifact.reportHtmlPath
  return pathToFileURL(target).href
}
