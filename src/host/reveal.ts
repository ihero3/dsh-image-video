/**
 * 在系统文件管理器里打开本地产物目录（人工清理用）。
 *
 * 只做"打开目录"，**不做删除**：清理是破坏性动作，交给人自己在 Finder / 资源管理器里做
 * （产品决定，见 `docs/快速创建.md` §六）。所以这里既没有清理按钮，也没有 dryRun 之类的
 * 半自动路径。
 *
 * 实现刻意不引第三方依赖：`open` / `explorer` / `xdg-open` 三个平台命令覆盖桌面三平台；
 * 远程宿主（headless / WSL 无桌面）打不开时**如实返回原因**，界面把路径给用户手动打开，
 * 不假装成功。
 *
 * @module dsh-image-video/host/reveal
 */
import { execFile, spawn } from 'node:child_process'
import { dirname, isAbsolute } from 'node:path'

/** 打开目录的结果：失败时带上可读原因，界面据此给"手动打开 <路径>"。 */
export interface RevealResult {
  /** 是否成功唤起文件管理器。 */
  readonly ok: boolean
  /** 被打开的绝对路径（失败时也返回，供界面展示）。 */
  readonly path: string
  /** `ok:false` 时的人话原因。 */
  readonly reason?: string
}

/** 执行一条外部命令（可注入，测试里替换成替身，不真的弹窗口）。 */
export type RevealRunner = (command: string, args: readonly string[], options?: RevealOptions) => Promise<void>

/**
 * `verbatim: true` 表示参数要原样拼进命令行（不做 Node 的默认引号转义）。
 * Windows 的 `explorer /select,"路径"` 只认这种写法：默认转义会把内部引号吃掉，
 * 路径里有空格时 explorer 会在空格处截断，结果打开的是错误的目录。
 */
export interface RevealOptions {
  /** 原样拼命令行（win32 的 explorer 需要）。 */
  readonly verbatim?: boolean
}

/**
 * Windows 的 explorer 唤起成功也常返回退出码 1（历史行为），
 * execFile 会把它折成 `Command failed` 错误；只有这个组合算成功。
 */
export function explorerExitOneIsSuccess(command: string, code: unknown): boolean {
  return process.platform === 'win32' && command === 'explorer' && code === 1
}

/** 默认执行器：8 秒超时；命令不存在/权限不足都折成异常交给上层转成人话。 */
const defaultRun: RevealRunner = (command, args, options) => new Promise((resolvePromise, rejectPromise) => {
  const failure = (error: Error | null | undefined): void => {
    if (error === null || error === undefined) {
      resolvePromise()
      return
    }
    // 与下面 spawn 分支同一口径：explorer 的退出码 1 不算失败，
    // 否则「目录已经打开」还会弹出「操作失败」。
    if (explorerExitOneIsSuccess(command, (error as { code?: unknown }).code)) {
      resolvePromise()
      return
    }
    rejectPromise(error)
  }
  if (options?.verbatim === true) {
    // 原样命令行：引号与逗号都按调用方给的写，交给目标程序自己解析
    const child = spawn(command, [...args], { windowsVerbatimArguments: true, stdio: 'ignore' })
    const timer = setTimeout(() => { child.kill() }, 8_000)
    child.on('error', error => { clearTimeout(timer); rejectPromise(error) })
    child.on('close', code => {
      clearTimeout(timer)
      // 退出码 1 交给 failure 里的 explorer 口径判断，两边不各写一份
      failure(code === null || code === 0
        ? null
        : Object.assign(new Error(`exit code ${code}`), { code }))
    })
    return
  }
  execFile(command, [...args], { timeout: 8_000 }, failure)
})

/**
 * 按当前平台选择"打开目录"的命令。
 * @param path - 要打开的绝对目录。
 * @returns 命令与参数；平台未知时抛错（由调用方折成原因）。
 */
export function revealCommand(path: string): { readonly command: string, readonly args: readonly string[] } {
  switch (process.platform) {
    case 'darwin': return { command: 'open', args: [path] }
    case 'win32': return { command: 'explorer', args: [path] }
    default: return { command: 'xdg-open', args: [path] }
  }
}

/**
 * 按当前平台选择"定位到某个文件"的命令。
 *
 * 与打开目录的区别：Windows 用 `explorer /select,"<文件>"`、macOS 用 `open -R`，
 * 资源管理器 / Finder 会打开父目录并**选中**这个文件，一眼就能看见；
 * Linux 没有统一的"选中"约定，退化成打开父目录。
 *
 * @param file - 要定位的绝对文件路径。
 * @returns 命令、参数，以及是否需要原样拼命令行（win32 需要）。
 */
export function revealFileCommand(file: string): {
  readonly command: string
  readonly args: readonly string[]
  readonly options?: RevealOptions
} {
  switch (process.platform) {
    // `/select,` 与路径在**同一条命令行**里，路径自带引号：explorer 才认这个形状
    case 'win32': return { command: 'explorer', args: [`/select,"${file}"`], options: { verbatim: true } }
    case 'darwin': return { command: 'open', args: ['-R', file] }
    default: return { command: 'xdg-open', args: [dirname(file)] }
  }
}

/**
 * 在文件管理器里定位并选中一个文件。**永不抛错**：失败折成 `{ok:false, reason}`。
 *
 * Windows 的 `explorer` 唤起成功也常返回退出码 1（历史行为），
 * 因此 win32 下把 1 当作成功，避免"窗口已经打开了却报失败"。
 *
 * @param file - 绝对文件路径。
 * @param run - 执行器；缺省真的唤起文件管理器。
 * @returns 结果（成功或带原因的失败）。
 */
export async function revealFile(file: string, run: RevealRunner = defaultRun): Promise<RevealResult> {
  if (file.trim() === '' || !isAbsolute(file)) {
    return { ok: false, path: file, reason: '产物路径不是绝对路径，宿主无法定位' }
  }
  const { command, args, options } = revealFileCommand(file)
  try {
    await run(command, args, options)
    return { ok: true, path: file }
  } catch (error) {
    if (explorerExitOneIsSuccess(command, (error as { code?: unknown }).code)) {
      return { ok: true, path: file }
    }
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, path: file, reason: `无法在文件管理器中定位（${command}）：${message.slice(0, 120)}` }
  }
}

/**
 * 打开一个目录。**永不抛错**：任何失败都转成 `{ok:false, reason}`。
 * @param directory - 本地产物目录（绝对路径）。
 * @param run - 执行器；缺省真的唤起系统文件管理器。
 * @returns 结果（成功或带原因的失败）。
 */
export async function revealDirectory(directory: string, run: RevealRunner = defaultRun): Promise<RevealResult> {
  if (directory.trim() === '' || !isAbsolute(directory)) {
    return { ok: false, path: directory, reason: '产物目录不是绝对路径，宿主无法定位' }
  }
  const { command, args } = revealCommand(directory)
  try {
    await run(command, args)
    return { ok: true, path: directory }
  } catch (error) {
    // 与 revealFile 同一口径：explorer 的 1 是「已打开」，不是失败
    if (explorerExitOneIsSuccess(command, (error as { code?: unknown }).code)) {
      return { ok: true, path: directory }
    }
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, path: directory, reason: `无法唤起文件管理器（${command}）：${message.slice(0, 120)}` }
  }
}
