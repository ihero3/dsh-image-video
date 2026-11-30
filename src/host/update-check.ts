/**
 * 有没有新版本：宿主去 npm registry 问本包的 `latest`，与运行中的版本比较。
 *
 * 为什么放在宿主而不是浏览器半边：
 *   - 桌面端的页面不一定能直连 registry（代理、离线、企业网），宿主的网络策略才是真相；
 *   - registry 地址属于部署事实，和「服务商名由宿主下发」同一条口径，界面不内置；
 *   - 结果在进程内缓存（{@link UPDATE_CACHE_TTL_MS}），多个面板/多次开合只打一次外网。
 *
 * 这里**只回答「有没有」**：真正的更新动作交给 DSH 的插件管理（见 docs/UPDATE-NOTICE-PLAN.md）。
 */
import type { PluginUpdateStatus } from '../workbench-contract.ts'

/** 被检查的包名（= 本插件自己的 npm 包名）。 */
export const UPDATE_PACKAGE = 'dsh-image-video'

/**
 * 依次询问的 registry：官方源优先，国内镜像兜底。
 *
 * 两个源回答同一个 `latest`；先问官方是因为它对「刚发布的版本」最及时，
 * 镜像有分钟级同步延迟，国内网络下官方源超时后再回落。
 */
export const UPDATE_REGISTRIES = ['https://registry.npmjs.org', 'https://registry.npmmirror.com'] as const

/** 更新说明的落点：npm 包页的版本列表在最稳（Releases 页可能没建）。 */
export const UPDATE_NOTES_URL = 'https://www.npmjs.com/package/dsh-image-video?activeTab=versions'

/** 宿主进程内的结果缓存时长：打开帮助浮层、切面板回来都不会重复打网络。 */
export const UPDATE_CACHE_TTL_MS = 30 * 60 * 1000

/** 单次 registry 请求的超时：检查版本是"顺手"的事，不能拖住界面。 */
const REGISTRY_TIMEOUT_MS = 6_000

/** 查询所需的最小 fetch 形状（测试可注入，不引真网络）。 */
export interface UpdateFetch {
  (input: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }): Promise<{
    ok: boolean
    status: number
    json: () => Promise<unknown>
  }>
}

/** {@link checkForUpdate} 的入参。 */
export interface UpdateCheckOptions {
  /** 当前运行的版本（`src/version.ts`）。 */
  installed: string
  /** 跳过进程内缓存（用户手动点「检查更新」时用）。 */
  force?: boolean
  /** 查询实现；缺省用宿主全局 `fetch`。 */
  fetch?: UpdateFetch
  /** 依次尝试的 registry；缺省 {@link UPDATE_REGISTRIES}。 */
  registries?: readonly string[]
  /** 单次请求超时（毫秒）；缺省 6 秒。 */
  timeoutMs?: number
  /** 当前时间（毫秒）；测试可注入，缓存以它为基准。 */
  now?: () => number
}

/** 解析出的版本号：主版本三段 + 预发布标识。 */
interface ParsedVersion {
  readonly numbers: readonly [number, number, number]
  readonly pre: string
}

/** 解析 `1.2.3` / `v1.2.3` / `1.2.3-beta.1`；非法返回 undefined。 */
function parseVersion(value: string): ParsedVersion | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(value.trim())
  if (match === null) return undefined
  return {
    numbers: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ?? '',
  }
}

/** 逐段比较预发布标识：数字段按数值、其余按字典序；数字段低于同位置的字母段（semver 的朴素近似）。 */
function comparePrerelease(left: string, right: string): number {
  if (left === right) return 0
  // 没有预发布标识的正式版高于任何预发布版。
  if (left === '') return 1
  if (right === '') return -1
  const leftParts = left.split('.')
  const rightParts = right.split('.')
  const length = Math.max(leftParts.length, rightParts.length)
  for (let index = 0; index < length; index += 1) {
    const a = leftParts[index]
    const b = rightParts[index]
    if (a === undefined) return -1
    if (b === undefined) return 1
    if (a === b) continue
    const aNum = /^\d+$/.test(a)
    const bNum = /^\d+$/.test(b)
    if (aNum && bNum) return Number(a) < Number(b) ? -1 : 1
    if (aNum !== bNum) return aNum ? -1 : 1
    return a < b ? -1 : 1
  }
  return 0
}

/**
 * 比较两个版本号。
 * @param left - 左值。
 * @param right - 右值。
 * @returns 负数表示 left < right，0 相等，正数表示 left > right。
 * @throws 任一版本号无法解析。
 */
export function compareVersions(left: string, right: string): number {
  const a = parseVersion(left)
  const b = parseVersion(right)
  if (a === undefined || b === undefined) throw new Error(`无法解析的版本号：${a === undefined ? left : right}`)
  for (let index = 0; index < 3; index += 1) {
    if (a.numbers[index] !== b.numbers[index]) return a.numbers[index]! < b.numbers[index]! ? -1 : 1
  }
  return comparePrerelease(a.pre, b.pre)
}

/**
 * `latest` 是否比 `installed` 新。
 * @param latest - registry 上的最新版本。
 * @param installed - 运行中的版本。
 * @returns 无法解析任一版本时返回 false（宁可少提示，不误报"有新版本"）。
 */
export function isNewerVersion(latest: string, installed: string): boolean {
  if (parseVersion(latest) === undefined || parseVersion(installed) === undefined) return false
  return compareVersions(latest, installed) > 0
}

/** 一次失败：类别 + 可读细节。 */
interface CheckFailure {
  readonly kind: 'network' | 'not-found' | 'unknown'
  readonly detail: string
}

/** 把任何异常收敛成 {@link CheckFailure}（超时也归到 network：对用户就是"网不通"）。 */
function failureOf(error: unknown): CheckFailure {
  if (error instanceof CheckFailureError) return { kind: error.kind, detail: error.message }
  if (error instanceof Error) {
    const kind = error.name === 'AbortError' || error instanceof TypeError ? 'network' : 'unknown'
    return { kind, detail: error.message }
  }
  return { kind: 'unknown', detail: String(error) }
}

/** 带类别的失败，供 {@link failureOf} 保留 404 这类语义。 */
class CheckFailureError extends Error {
  constructor(readonly kind: CheckFailure['kind'], message: string) {
    super(message)
    this.name = 'CheckFailureError'
  }
}

/**
 * 向一个 registry 问 `latest`。
 * @param fetch - 查询实现。
 * @param registry - registry 根地址（不带尾斜杠）。
 * @param timeoutMs - 超时。
 * @returns 最新版本号。
 * @throws {@link CheckFailureError} 描述这次请求为什么没给出可用版本。
 */
async function readLatest(fetchImpl: UpdateFetch, registry: string, timeoutMs: number): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, timeoutMs)
  try {
    const response = await fetchImpl(`${registry}/${UPDATE_PACKAGE}/latest`, {
      headers: { accept: 'application/json' },
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new CheckFailureError(response.status === 404 ? 'not-found' : 'unknown', `HTTP ${String(response.status)}`)
    }
    const body = await response.json() as { version?: unknown }
    if (typeof body.version !== 'string' || parseVersion(body.version) === undefined) {
      throw new CheckFailureError('unknown', 'registry 的 latest 没有可取用的 version')
    }
    return body.version
  } catch (error) {
    if (error instanceof CheckFailureError) throw error
    throw new CheckFailureError('network', error instanceof Error ? error.message : String(error))
  } finally {
    clearTimeout(timer)
  }
}

/** 进程内缓存：同一个 installed 版本 + 同一次成功结果。 */
let cached: { readonly installed: string; readonly at: number; readonly status: PluginUpdateStatus } | undefined

/** 清掉进程内缓存（测试与"换 registry 重试"用）。 */
export function resetUpdateCheckCache(): void {
  cached = undefined
}

/**
 * 检查是否有新版本。
 * @param options - 运行版本、缓存开关、查询实现与超时。
 * @returns 一份 {@link PluginUpdateStatus}；网络失败也照常返回（`problem` 说明原因），不抛出。
 */
export async function checkForUpdate(options: UpdateCheckOptions): Promise<PluginUpdateStatus> {
  const now = options.now ?? Date.now
  const at = now()
  if (options.force !== true && cached !== undefined && cached.installed === options.installed
    && at - cached.at < UPDATE_CACHE_TTL_MS) {
    return cached.status
  }
  const base = {
    package: UPDATE_PACKAGE,
    installed: options.installed,
    newer: false,
    checkedAt: new Date(at).toISOString(),
    notesUrl: UPDATE_NOTES_URL,
  }
  const fetchImpl = options.fetch ?? (globalThis as { fetch?: UpdateFetch }).fetch
  if (fetchImpl === undefined) {
    return { ...base, problem: 'unknown', detail: '当前宿主没有可用的 fetch' }
  }
  const registries = options.registries ?? UPDATE_REGISTRIES
  const timeoutMs = options.timeoutMs ?? REGISTRY_TIMEOUT_MS
  let lastFailure: CheckFailure | undefined
  for (const registry of registries) {
    try {
      const latest = await readLatest(fetchImpl, registry, timeoutMs)
      const status: PluginUpdateStatus = { ...base, latest, newer: isNewerVersion(latest, options.installed), registry }
      cached = { installed: options.installed, at, status }
      return status
    } catch (error) {
      lastFailure = failureOf(error)
    }
  }
  return {
    ...base,
    problem: lastFailure?.kind ?? 'unknown',
    detail: lastFailure?.detail ?? '没有可用的 registry',
  }
}
