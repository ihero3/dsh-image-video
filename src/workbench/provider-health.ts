/**
 * 服务商健康度（`P2-1` 的后半段）——纯计数，不碰 React、不发请求。
 *
 * 这条模块只回答一个问题：**同一家服务商是不是连续在失败**。它刻意不做自动
 * 降级：从 wanx 换到 seedance 不是"重试一次"，而是换一套模型重画，画面一致性
 * 会变，该由用户点。界面拿这里的结论去提示「这家最近连挂 2 次，要不要换一个」，
 * 换不换由人决定。
 *
 * 三条口径：
 *
 * 1. **只认宿主回报的 provider**。宿主没回执（`provider` 缺失）时这条记录直接
 *    丢弃——把失败算到"激活服务商"头上是猜测，猜错会把好的那家标成坏的。
 * 2. **连续失败才算数**：成功一次立刻清零。限流通常是短时的，中间插进一次成功
 *    就说明不是这家坏了。
 * 3. **阈值低、措辞软**：连续 2 次叫「可疑」，3 次叫「在挂」。只提示，不禁用按钮
 *    ——真断网时所有 provider 都会挂，禁用等于把界面锁死。
 */

/** 服务商的累计计数。 */
export interface ProviderHealthEntry {
  /** 有回执的尝试次数。 */
  readonly attempts: number
  /** 其中失败的次数。 */
  readonly failures: number
  /** 结尾连续失败的次数（成功即清零）。 */
  readonly consecutiveFailures: number
  /** 最近一次失败原因（成功不清空，便于事后看它挂过什么）。 */
  readonly lastError?: string
}

/** 全部服务商的健康度快照。 */
export interface ProviderHealth {
  readonly entries: Readonly<Record<string, ProviderHealthEntry>>
}

export type ProviderHealthStatus = 'healthy' | 'suspect' | 'failing'

/** 连续失败到这个次数开始提示（限流通常一两次，别一失败就吓人）。 */
export const SUSPECT_AFTER_FAILURES = 2
/** 连续失败到这个次数算「在挂」。 */
export const FAILING_AFTER_FAILURES = 3

export function createProviderHealth(): ProviderHealth {
  return { entries: {} }
}

/**
 * 记一次结果。
 *
 * @param health - 当前快照。
 * @param provider - 宿主回报的**实际**服务商；缺失/空串时原样返回（无从归因）。
 * @param result - `{ ok: true }` 或带 `error` 的失败。
 * @returns 新快照（不可变，便于直接放 React state）。
 */
export function recordProviderResult(
  health: ProviderHealth,
  provider: string | undefined,
  result: { readonly ok: true } | { readonly ok: false, readonly error: string },
): ProviderHealth {
  const id = provider?.trim() ?? ''
  if (id === '') return health
  const current = health.entries[id] ?? { attempts: 0, failures: 0, consecutiveFailures: 0 }
  const next: ProviderHealthEntry = result.ok
    ? { ...current, attempts: current.attempts + 1, consecutiveFailures: 0 }
    : {
      ...current,
      attempts: current.attempts + 1,
      failures: current.failures + 1,
      consecutiveFailures: current.consecutiveFailures + 1,
      lastError: result.error,
    }
  return { entries: { ...health.entries, [id]: next } }
}

/** 服务商当前状态。没有记录时视为健康（未知不等于坏）。 */
export function providerHealthStatus(entry: ProviderHealthEntry | undefined): ProviderHealthStatus {
  if (entry === undefined) return 'healthy'
  if (entry.consecutiveFailures >= FAILING_AFTER_FAILURES) return 'failing'
  if (entry.consecutiveFailures >= SUSPECT_AFTER_FAILURES) return 'suspect'
  return 'healthy'
}

export function providerHealthFor(health: ProviderHealth, provider: string): ProviderHealthEntry | undefined {
  return health.entries[provider.trim()]
}

/** 需要提示的服务商（`suspect` 与 `failing`），连续失败多的排前面。 */
export function troubledProviders(
  health: ProviderHealth,
): readonly { readonly provider: string; readonly entry: ProviderHealthEntry; readonly status: Exclude<ProviderHealthStatus, 'healthy'> }[] {
  return Object.entries(health.entries)
    .map(([provider, entry]) => ({ provider, entry, status: providerHealthStatus(entry) }))
    .filter((item): item is { provider: string; entry: ProviderHealthEntry; status: Exclude<ProviderHealthStatus, 'healthy'> } =>
      item.status !== 'healthy')
    .sort((left, right) => right.entry.consecutiveFailures - left.entry.consecutiveFailures)
}

/** 清空（换项目/换一轮时用）。 */
export function resetProviderHealth(): ProviderHealth {
  return createProviderHealth()
}
