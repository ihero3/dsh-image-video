/**
 * 有限并发的异步映射：把大量独立的模型调用从串行改成有上限的并行。
 *
 * 设计口径：
 * - 输出顺序与输入一致，调用方按结果数组下标即可对回原始条目；
 * - 同时最多跑 `limit` 个任务，避免打爆模型服务商的限流；
 * - 单个任务抛错不会中断其余任务，错误以 `{ ok:false, error }` 返回给调用方自行处理。
 *
 * 这里只做并发调度，不含任何模型/平台逻辑，便于在核心层复用与单测。
 */

/** 单个任务的结果：成功带 value，失败带 error。 */
export type SettledResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: unknown }

/**
 * 按给定并发上限依次执行任务，结果与输入同序。
 * @param items - 待处理条目。
 * @param limit - 同时执行的最大任务数；小于 1 时按 1 处理。
 * @param task - 单条任务，可抛错。
 * @returns 与 items 等长、同序的结果数组。
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<readonly SettledResult<R>[]> {
  if (items.length === 0) return []
  const width = Math.max(1, Math.floor(limit))
  const results: SettledResult<R>[] = new Array(items.length)
  let cursor = 0

  const worker = async (): Promise<void> => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      try {
        results[index] = { ok: true, value: await task(items[index]!, index) }
      } catch (error) {
        results[index] = { ok: false, error }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(width, items.length) }, () => worker()))
  return results
}
