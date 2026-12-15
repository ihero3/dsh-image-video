/**
 * 回归「目录已经打开却报操作失败」：Windows explorer 唤起成功时退出码通常是 1，
 * execFile 会折成 `Command failed`。这里 mock 掉 child_process，专测默认执行器
 * 对退出码 1 的归一化——注入 runner 的用例证明不了默认执行器的行为。
 *
 * @module dsh-image-video/tests/host-reveal-exit-code
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('node:child_process', () => ({
  execFile: (_command: string, _args: readonly string[], _options: unknown, callback: (error: Error | null) => void) => {
    callback(Object.assign(new Error('Command failed: explorer'), { code: 1 }))
  },
  spawn: () => { throw new Error('unexpected spawn') },
}))

import { revealDirectory } from '../src/host/reveal.ts'

describe('默认执行器的 explorer 退出码 1', () => {
  it('窗口已经打开时不报失败', async () => {
    const directory = process.platform === 'win32' ? 'C:\\out' : '/tmp/out'
    const result = await revealDirectory(directory)
    if (process.platform === 'win32') {
      // 用户实际遇到的场景：explorer 返回 1，但目录已打开
      expect(result).toEqual({ ok: true, path: directory })
    } else {
      // 其他平台命令不是 explorer，退出码 1 仍是失败，不能一刀切放行
      expect(result.ok).toBe(false)
    }
  })
})
