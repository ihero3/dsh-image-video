/**
 * 打开本地产物目录（人工清理用）：只唤起文件管理器，不删除任何东西；
 * 任何失败都返回原因，绝不抛错、也不假装成功。
 *
 * @module dsh-image-video/tests/host-reveal
 */
import { describe, expect, it } from 'vitest'
import { explorerExitOneIsSuccess, revealCommand, revealDirectory, revealFile, revealFileCommand } from '../src/host/reveal.ts'

describe('打开本地产物目录（revealDirectory）', () => {
  it('按平台选命令并真的调用执行器', async () => {
    const calls: Array<{ command: string; args: readonly string[] }> = []
    const result = await revealDirectory('/tmp/outputs', async (command, args) => { calls.push({ command, args }) })
    expect(result.ok).toBe(true)
    expect(result.path).toBe('/tmp/outputs')
    const expected = revealCommand('/tmp/outputs')
    expect(calls).toEqual([{ command: expected.command, args: ['/tmp/outputs'] }])
    // 三个平台各自的命令；不认识的平台也不崩（走 xdg-open 兜底）
    expect(['open', 'explorer', 'xdg-open']).toContain(expected.command)
  })

  it('执行失败如实返回原因（界面据此让用户手动打开）', async () => {
    const result = await revealDirectory('/tmp/outputs', async () => { throw new Error('spawn ENOENT') })
    expect(result.ok).toBe(false)
    expect(result.path).toBe('/tmp/outputs')
    expect(result.reason).toContain('无法唤起文件管理器')
    expect(result.reason).toContain('ENOENT')
  })

  it('相对路径直接拒绝（不猜用户想打开哪儿）', async () => {
    const result = await revealDirectory('outputs/relative')
    expect(result.ok).toBe(false)
    expect(result.reason).toContain('绝对路径')
  })

  it('Windows explorer 的退出码 1 算成功，注入执行器也同一口径', async () => {
    const directory = process.platform === 'win32' ? 'C:\\out' : '/tmp/out'
    const { command } = revealCommand(directory)
    const error = Object.assign(new Error('Command failed: explorer'), { code: 1 })
    const result = await revealDirectory(directory, async () => { throw error })
    if (explorerExitOneIsSuccess(command, 1)) {
      expect(result).toEqual({ ok: true, path: directory })
    } else {
      expect(result.ok).toBe(false)
    }
    expect(explorerExitOneIsSuccess(command, 0)).toBe(false)
    expect(explorerExitOneIsSuccess(command, '1')).toBe(false)
    expect(explorerExitOneIsSuccess('cmd', 1)).toBe(false)
  })
})

/**
 * 定位单个文件（导出历史里点产物就是它）：Windows / macOS 要**选中**文件，
 * 不是只把父目录打开；失败照样如实返回原因。
 */
describe('定位单个产物文件（revealFile）', () => {
  it('按平台选命令：win32 走 explorer /select 且原样拼命令行，darwin 走 open -R', () => {
    const file = process.platform === 'win32' ? 'C:\\out\\my movie.mp4' : '/tmp/out/movie.mp4'
    const { command, args, options } = revealFileCommand(file)
    if (process.platform === 'win32') {
      // `/select,` 与**自带引号**的路径在同一条命令行里；verbatim 才能保住这层引号
      expect(command).toBe('explorer')
      expect(args).toEqual([`/select,"${file}"`])
      expect(options?.verbatim).toBe(true)
    } else if (process.platform === 'darwin') {
      expect(command).toBe('open')
      expect(args).toEqual(['-R', file])
      expect(options).toBeUndefined()
    } else {
      expect(command).toBe('xdg-open')
      expect(args).toEqual(['/tmp/out'])
    }
  })

  it('真的调用执行器，成功时回原路径', async () => {
    const calls: Array<{ command: string; args: readonly string[] }> = []
    const file = process.platform === 'win32' ? 'C:\\out\\movie.mp4' : '/tmp/out/movie.mp4'
    const result = await revealFile(file, async (command, args) => { calls.push({ command, args }) })
    expect(result).toEqual({ ok: true, path: file })
    expect(calls).toHaveLength(1)
  })

  it('执行失败如实返回原因（界面据此把路径留给用户手动打开）', async () => {
    const file = process.platform === 'win32' ? 'C:\\out\\movie.mp4' : '/tmp/out/movie.mp4'
    const result = await revealFile(file, async () => { throw new Error('spawn ENOENT') })
    expect(result.ok).toBe(false)
    expect(result.path).toBe(file)
    expect(result.reason).toContain('无法在文件管理器中定位')
    expect(result.reason).toContain('ENOENT')
  })

  it('相对路径直接拒绝', async () => {
    const result = await revealFile('outputs/movie.mp4')
    expect(result.ok).toBe(false)
    expect(result.reason).toContain('绝对路径')
  })
})
