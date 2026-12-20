/**
 * 视频 URL 源：优先调用 kangarooking video-downloader 的 `download_video.py`
 * 解析平台链接并下载视频；非平台直链走直接 HTTP 下载。只下载视频，不启用
 * ASR/VLM，也不把内容发给云端。下载后的视频发布到 outputs 顶层，供现有
 * 提取链路（逆向 Skill / rea-video / 宿主视觉模型）复用。
 *
 * 脚本查找顺序：`VIDEO_DOWNLOADER_SCRIPT` / `VIDEO_DOWNLOADER_DIR` → 配置
 * `videoDownloader.script` → 仓库 `.tools/kangarooking-skills` → 常见 skills 目录。
 * 配置显式给了但找不到或不兼容时直接报错，不悄悄换别的脚本。
 *
 * @module dsh-image-video/workbench/video-downloader
 */
import { spawn } from 'node:child_process'
import { constants as fsConstants, createWriteStream } from 'node:fs'
import { access, copyFile, link, mkdir, readFile, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, extname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { fileURLToPath } from 'node:url'

/** 只下载视频时传给 skill 的参数；ASR/VLM 都不开，避免隐式云端上传。 */
const SKILL_ARGS = ['--asr', 'none', '--vision', 'none', '--no-wechat-auto-login'] as const
const SKILL_SCRIPT = join('scripts', 'download_video.py')
const SKILL_DIR = 'video-downloader'
const OUTPUT_SUBDIR = 'url-downloads'
const DOWNLOAD_TIMEOUT_MS = 15 * 60 * 1000
const MAX_STDOUT_CHARS = 2 * 1024 * 1024
const MAX_STDERR_CHARS = 64 * 1024
const WORKSPACE_SEARCH_LEVELS = 5
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.m4v', '.webm'])
const PLATFORM_DOMAINS = [
  'youtube.com', 'youtu.be', 'bilibili.com', 'b23.tv', 'douyin.com', 'iesdouyin.com',
  'xiaohongshu.com', 'xhslink.com', 'weixin.qq.com',
] as const
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export interface VideoDownloaderOptions {
  readonly script?: string
  readonly python?: string
  readonly quality?: string
}

export interface VideoDownloaderInput {
  readonly url: string
  readonly outputsDir: string
  readonly options?: VideoDownloaderOptions
  readonly signal?: AbortSignal
}

export interface DownloadedVideo {
  /** 发布到 outputs 顶层的视频路径（现有提取链路直接使用它）。 */
  readonly path: string
}

/** 没找到可用的 video-downloader 脚本。 */
export class VideoDownloaderUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'VideoDownloaderUnavailableError'
  }
}

/** skill 或直链下载失败。 */
export class VideoDownloaderRunError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'VideoDownloaderRunError'
  }
}

interface ProcessResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

function homePath(...parts: readonly string[]): string {
  return join(homedir(), ...parts)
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

/** 自动查找候选 skill 目录；用户配置/环境变量优先在 resolve 里单独处理。 */
function skillCandidates(): string[] {
  const candidates = new Set<string>()
  const envDir = process.env.VIDEO_DOWNLOADER_DIR?.trim()
  if (envDir !== undefined && envDir !== '') candidates.add(envDir)
  for (const root of workspaceRoots()) {
    candidates.add(join(root, '.tools', 'kangarooking-skills', SKILL_DIR))
    candidates.add(join(root, '.dsh', 'skills', SKILL_DIR))
    candidates.add(join(root, '.agents', 'skills', SKILL_DIR))
    candidates.add(join(root, 'skills', SKILL_DIR))
  }
  candidates.add(homePath('.local', 'share', 'kangarooking-skills', SKILL_DIR))
  candidates.add(homePath('.config', 'kangarooking-skills', SKILL_DIR))
  candidates.add(homePath('.codex', 'skills', SKILL_DIR))
  candidates.add(homePath('.claude', 'skills', SKILL_DIR))
  candidates.add(homePath('.agents', 'skills', SKILL_DIR))
  candidates.add(homePath('.dsh', 'skills', SKILL_DIR))
  candidates.add(homePath('skills', SKILL_DIR))
  return [...candidates]
}

/** 配置给的是脚本或 skill 目录都接受。 */
async function normalizeScriptPath(value: string): Promise<string> {
  const absolute = resolve(value)
  const info = await stat(absolute).catch(() => undefined)
  return info?.isDirectory() === true ? join(absolute, SKILL_SCRIPT) : absolute
}

/** 只认 kangarooking video-downloader 2.x 的 CLI；同名 YouTube 小脚本不算。 */
async function isKangarookingScript(path: string): Promise<boolean> {
  try {
    const content = await readFile(path, 'utf8')
    return content.includes('--vision') && content.includes('--download-quality') && content.includes('--output-dir')
  } catch {
    return false
  }
}

async function resolveScript(options: VideoDownloaderOptions | undefined): Promise<string> {
  const explicit = [
    process.env.VIDEO_DOWNLOADER_SCRIPT?.trim(),
    options?.script?.trim(),
  ].filter((value): value is string => value !== undefined && value !== '')
  for (const value of explicit) {
    const candidate = await normalizeScriptPath(value)
    if (await isKangarookingScript(candidate)) return candidate
    const exists = await access(candidate, fsConstants.R_OK).then(() => true, () => false)
    throw new VideoDownloaderUnavailableError(
      exists
        ? `配置的 video-downloader 不是 kangarooking video-downloader 2.x（缺少 --vision/--download-quality）：${candidate}`
        : `配置的 video-downloader 脚本不存在：${candidate}`,
    )
  }
  for (const candidate of skillCandidates()) {
    const script = await normalizeScriptPath(candidate)
    if (await isKangarookingScript(script)) return script
  }
  throw new VideoDownloaderUnavailableError(
    '未找到 video-downloader Skill。安装：https://github.com/kangarooking/kangarooking-skills/tree/main/video-downloader '
    + '（可运行仓库 scripts/install-video-downloader.sh），或在插件配置设置 videoDownloader.script。',
  )
}

function isPlatformUrl(value: string): boolean {
  try {
    const host = new URL(value).hostname.toLowerCase()
    return PLATFORM_DOMAINS.some(domain => host === domain || host.endsWith(`.${domain}`))
  } catch {
    return false
  }
}

function pickExtension(pathname: string, contentType: string): string {
  const fromPath = extname(pathname).toLowerCase()
  if (VIDEO_EXTENSIONS.has(fromPath)) return fromPath
  switch (contentType) {
    case 'video/webm': return '.webm'
    case 'video/quicktime': return '.mov'
    case 'video/x-m4v': return '.m4v'
    default: return '.mp4'
  }
}

/** 文件/目录名折成安全的输出文件名，保留扩展名。 */
function safeFileStem(value: string): string {
  const ext = extname(value).toLowerCase()
  const raw = ext === '' ? value : value.slice(0, -ext.length)
  const safe = raw.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[-.]+|[-.]+$/gu, '').slice(0, 80)
  return `${safe === '' ? 'url-video' : safe}${ext === '' ? '' : ext}`
}

async function publishVideo(sourcePath: string, outputsDir: string): Promise<string> {
  const target = join(outputsDir, safeFileStem(`url-${basename(dirname(sourcePath))}-${basename(sourcePath)}`))
  await mkdir(outputsDir, { recursive: true })
  if (await stat(target).then(info => info.isFile(), () => false)) return target
  try {
    await link(sourcePath, target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return target
    await copyFile(sourcePath, target)
  }
  return target
}

/** 从 stdout 里取 skill 的最终 JSON（它只把结果 JSON 打到最后）。 */
function parseSkillJson(stdout: string): { readonly video_path?: unknown; readonly status?: unknown } {
  const text = stdout.trim()
  try {
    return JSON.parse(text) as { readonly video_path?: unknown; readonly status?: unknown }
  } catch {
    const start = text.lastIndexOf('{')
    if (start >= 0) {
      try {
        return JSON.parse(text.slice(start)) as { readonly video_path?: unknown; readonly status?: unknown }
      } catch {
        // 落到下面的统一错误
      }
    }
    throw new VideoDownloaderRunError('video-downloader 没有返回可解析的结果 JSON')
  }
}

async function runSkill(input: VideoDownloaderInput, options: VideoDownloaderOptions | undefined): Promise<DownloadedVideo> {
  const script = await resolveScript(options)
  const python = process.env.VIDEO_DOWNLOADER_PYTHON?.trim()
    || options?.python?.trim()
    || 'python3'
  const quality = options?.quality?.trim() || '1080p'
  const root = join(input.outputsDir, OUTPUT_SUBDIR)
  await mkdir(root, { recursive: true })
  const result = await runProcess(python, [script, input.url, '--output-dir', root, '--download-quality', quality, ...SKILL_ARGS], {
    cwd: root,
    timeoutMs: DOWNLOAD_TIMEOUT_MS,
    ...input.signal === undefined ? {} : { signal: input.signal },
  })
  if (result.code !== 0) {
    const detail = tail(result.stderr) || tail(result.stdout)
    throw new VideoDownloaderRunError(`video-downloader 退出码 ${String(result.code)}${detail === '' ? '' : `：${detail}`}`)
  }
  const payload = parseSkillJson(result.stdout)
  if (typeof payload.video_path !== 'string' || payload.video_path.trim() === '') {
    throw new VideoDownloaderRunError('video-downloader 没有返回视频路径（可能是该链接需要登录/cookie 或平台未支持）')
  }
  const videoPath = resolve(root, payload.video_path)
  await access(videoPath, fsConstants.R_OK).catch(() => {
    throw new VideoDownloaderRunError(`video-downloader 返回的视频文件不存在：${videoPath}`)
  })
  return { path: await publishVideo(videoPath, input.outputsDir) }
}

async function downloadDirect(input: VideoDownloaderInput): Promise<DownloadedVideo> {
  const response = await fetch(input.url, {
    redirect: 'follow',
    ...input.signal === undefined ? {} : { signal: input.signal },
    headers: { 'User-Agent': BROWSER_UA, Accept: 'video/*,*/*;q=0.8' },
  })
  if (!response.ok) {
    throw new VideoDownloaderRunError(`直链视频下载失败（HTTP ${response.status}）`)
  }
  const contentType = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
  if (contentType.startsWith('text/html')) {
    throw new VideoDownloaderRunError('这个链接返回的是网页而不是视频；平台页面链接需要 video-downloader Skill，或粘贴视频直链')
  }
  if (contentType !== '' && !contentType.startsWith('video/') && contentType !== 'application/octet-stream' && contentType !== 'binary/octet-stream') {
    throw new VideoDownloaderRunError(`这个链接不是视频（Content-Type: ${contentType}）`)
  }
  if (response.body === null) throw new VideoDownloaderRunError('直链视频响应没有内容')
  const finalUrl = new URL(response.url || input.url)
  const ext = pickExtension(finalUrl.pathname, contentType)
  const base = basename(finalUrl.pathname, extname(finalUrl.pathname)) || 'url-video'
  const target = join(input.outputsDir, safeFileStem(`${base}-url-${Date.now().toString(36)}${ext}`))
  await mkdir(input.outputsDir, { recursive: true })
  try {
    await pipeline(
      Readable.fromWeb(response.body as unknown as NodeReadableStream),
      createWriteStream(target, { flags: 'wx' }),
    )
  } catch (error) {
    await rm(target, { force: true })
    if (input.signal?.aborted === true) throw error
    throw new VideoDownloaderRunError(`直链视频保存失败：${error instanceof Error ? error.message : String(error)}`)
  }
  return { path: target }
}

/**
 * 下载一个视频 URL。平台链接走 video-downloader Skill；其他链接按视频直链下载。
 * @param input - URL、输出目录、可选的脚本/解释器配置与取消信号。
 * @returns 发布到 outputs 顶层的视频路径。
 * @throws video-downloader 缺失或不支持、网络/平台下载失败时。
 */
export async function downloadVideoFromUrl(input: VideoDownloaderInput): Promise<DownloadedVideo> {
  const url = input.url.trim()
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new VideoDownloaderRunError('视频 URL 格式不正确')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new VideoDownloaderRunError('只支持 http(s) 视频链接')
  }
  if (input.signal?.aborted === true) {
    throw new DOMException('aborted', 'AbortError')
  }
  return isPlatformUrl(url)
    ? await runSkill(input, input.options)
    : await downloadDirect(input)
}

/** 取最后一段非空文本，用于失败摘要。 */
function tail(value: string): string {
  return value.replace(/\x1b\[[0-9;]*m/g, '').trim().slice(-1200)
}

async function runProcess(
  command: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly signal?: AbortSignal; readonly timeoutMs: number },
): Promise<ProcessResult> {
  return await new Promise<ProcessResult>((resolveCall, rejectCall) => {
    const pathParts = [process.env.PATH, join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
      .filter((part): part is string => part !== undefined && part !== '')
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      env: { ...process.env, PATH: pathParts.join(delimiter), PYTHONIOENCODING: 'utf-8' },
      stdio: ['ignore', 'pipe', 'pipe'],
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
    const kill = (): void => {
      try {
        if (process.platform !== 'win32' && child.pid !== undefined) process.kill(-child.pid, 'SIGKILL')
        else child.kill('SIGKILL')
      } catch {
        try { child.kill('SIGKILL') } catch { /* 进程已退出 */ }
      }
    }
    const onAbort = (): void => {
      aborted = true
      kill()
    }
    const finish = (error?: Error, result?: ProcessResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      if (error !== undefined) rejectCall(error)
      else resolveCall(result ?? { code: 0, stdout, stderr })
    }
    if (options.signal?.aborted === true) {
      aborted = true
      kill()
    } else {
      options.signal?.addEventListener('abort', onAbort, { once: true })
    }
    child.stdout?.on('data', (chunk: Buffer | string) => {
      stdout += String(chunk)
      if (stdout.length > MAX_STDOUT_CHARS) stdout = stdout.slice(-MAX_STDOUT_CHARS)
    })
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr += String(chunk)
      if (stderr.length > MAX_STDERR_CHARS) stderr = stderr.slice(-MAX_STDERR_CHARS)
    })
    child.on('error', error => {
      if (aborted || timedOut) return
      finish(new VideoDownloaderRunError(`无法启动 video-downloader（${command}）：${error.message}`))
    })
    child.on('close', code => {
      if (aborted) {
        finish(Object.assign(new Error('video-downloader 已取消'), { name: 'AbortError' }))
        return
      }
      if (timedOut) {
        finish(new VideoDownloaderRunError(`video-downloader 超时（${Math.round(options.timeoutMs / 60_000)} 分钟）`))
        return
      }
      finish(undefined, { code: code ?? 1, stdout: stdout.trim(), stderr: stderr.trim() })
    })
  })
}
