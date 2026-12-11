import { describe, expect, it } from 'vitest'
import { mapWithConcurrency } from '../src/workbench/concurrency.ts'

describe('有限并发映射', () => {
  it('结果与输入同序，不受完成先后影响', async () => {
    const result = await mapWithConcurrency([10, 5, 1], 3, async n => {
      await new Promise(resolve => setTimeout(resolve, n))
      return n
    })
    expect(result.map(entry => entry.ok && entry.value)).toEqual([10, 5, 1])
  })

  it('同时执行的任务数不超过上限', async () => {
    let running = 0
    let peak = 0
    const result = await mapWithConcurrency([1, 2, 3, 4, 5, 6], 2, async n => {
      running += 1
      peak = Math.max(peak, running)
      await new Promise(resolve => setTimeout(resolve, 5))
      running -= 1
      return n
    })
    expect(peak).toBe(2)
    expect(result).toHaveLength(6)
  })

  it('单个任务失败不影响其他任务，错误随结果返回', async () => {
    const result = await mapWithConcurrency([1, 2, 3], 2, async n => {
      if (n === 2) throw new Error('boom')
      return n * 10
    })
    expect(result[0]).toEqual({ ok: true, value: 10 })
    expect(result[1]?.ok).toBe(false)
    expect(result[2]).toEqual({ ok: true, value: 30 })
  })

  it('空输入直接返回空数组', async () => {
    expect(await mapWithConcurrency([], 3, async n => n)).toEqual([])
  })
})
