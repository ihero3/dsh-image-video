/**
 * 宿主侧登录闭环：账号登录、自动 provisioning API Key、自带 Key 写入凭证缝、
 * 余额 / Key 末四位脱敏回显。
 *
 * 这段能力原来只住在兄弟插件里；本模块把它搬进 dsh-image-video，使插件独立安装
 * 也能完成「登录 → 拿 Key → 写凭证缝」与「自带 Key → 写凭证缝」两条主链路。
 *
 * 设计口径：
 * - **Key 只进凭证缝**：登录拿到的 Key 写进 `THREEVIDEO_API_KEY` 引用（生成工具按
 *   `apiKeyEnv` 引用解析），本模块的所有回包都**不含 Key 明文**，只给末四位。
 * - **账号态与左下胶囊共用一份凭证**：threevideo 账号的唯一真源是
 *   `credentialKey('threevideo-integration', 'session')`（左下登录胶囊 dsh-plugin-threevideo
 *   写的那份）。本插件只读/更新这一份，让右上登录态与左下胶囊双向跟随——过去两边各写
 *   `image-video/auth` 与 `threevideo-integration/session`，出现「一处登录另一处未登录」。
 *   API Key 仍按引用名 `THREEVIDEO_API_KEY` 存（两插件共享同一引用，不重复配置）。
 * - **只导出 dispatcher**：`auth/*` 端点的 RPC 通道注册由插件入口负责（见
 *   `src/host/rpc.ts`）；本模块不碰通道，便于单测与入口接线。
 *
 * 端点一览（全部以 `auth/` 前缀，入口按前缀路由即可）：
 * - `auth/health`    宿主状态（凭证服务是否可用、是否已登录、余额、Key 末四位、服务商清单）
 * - `auth/login`     `{ email, password, turnstileToken? }` → 登录并自动创建/复用 Key、写凭证缝
 * - `auth/logout`    清会话记录并撤销本插件写入的 Key
 * - `auth/profile`   刷新并返回已登录账号资料（余额 / Key 末四位）
 * - `auth/set-key`   `{ apiKey, provider?, test?, baseUrl? }` → 自带 Key 写凭证缝（本地模型可只存地址）
 * - `auth/test-key`  `{ apiKey?, provider?, baseUrl? }` → 只做连通性测试，不写盘
 * - `auth/key-state` `{ provider? }` → 脱敏的 Key 状态（有没有、末四位、来源层）
 * - `auth/set-endpoint` `{ provider, baseUrl }` → 长期保存自定义接口根地址（如本地模型）
 * - `auth/reset`     `{ provider? }` → 恢复默认配置：清接口地址与已存 Key（不影响登录态）
 * - `auth/invite-link` `{}` → 注册 / 邀请链接（登录后带上邀请码）
 *
 * 所有配置都写入磁盘且**不设过期**：只有退出登录、`auth/reset` 或手动删除才会清除。
 *
 * @module dsh-image-video/host/auth
 */
import type { Context } from '@deepseek-ai/cordis'
import { credentialKey, credentialRef } from '@deepseek-ai/dsh-credentials'
import type { CredentialKey } from '@deepseek-ai/dsh-credentials'
import type { AuthSettingsStore } from './auth-settings.ts'

/** Threevideo 站点根地址。 */
export const THREEVIDEO_BASE_URL = 'https://www.threevideo.com'

/** Threevideo 的 OpenAI 兼容根地址（连通性测试与模型目录在这条线后面）。 */
export const THREEVIDEO_OPENAI_BASE = `${THREEVIDEO_BASE_URL}/v1`

/** 生成工具按引用名解析的 Key 引用（默认服务商 threevideo）。 */
export const THREEVIDEO_API_KEY_ENV = 'THREEVIDEO_API_KEY'

/** 本地 OpenAI 兼容服务的默认接口根（Ollama 默认端口）。 */
export const LOCAL_DEFAULT_BASE_URL = 'http://127.0.0.1:11434/v1'

/** 本地服务的凭证引用名（本地服务通常不校验 Key，留空也可用）。 */
export const LOCAL_API_KEY_ENV = 'LOCAL_MODEL_API_KEY'

/**
 * threevideo 账号的唯一凭证记录，与左下角的登录胶囊（dsh-plugin-threevideo）共用。
 * 这是「一处登录、两处跟随」的单一真源：谁写这份记录，另一边通过
 * `credentials/record-updated` 事件重读并同步内存态。
 *
 * 保留旧导出名以兼容测试与调用方；值已改为共享 key（原 `'image-video','auth'`
 * 是导致两边登录态打架的旧独立命名空间，不再使用）。
 */
export const IMAGE_VIDEO_AUTH_SESSION_KEY = credentialKey('threevideo-integration', 'session')

/** 本插件支持的服务商标识（与 `Config.provider` 同一套枚举，外加本地模型服务）。 */
export type AuthProvider = 'threevideo' | 'wanx' | 'minimax' | 'seedance' | 'local'

/**
 * 服务商默认凭证引用。部署若把 `Config.*.apiKeyEnv` 指向别的名字，入口可用
 * {@link AuthDispatcherOptions.providerRefs} 覆盖，保证「写进去的引用」就是「生成时解析的引用」。
 */
export const DEFAULT_PROVIDER_API_KEY_REFS: Readonly<Record<AuthProvider, string>> = {
  threevideo: 'THREEVIDEO_API_KEY',
  wanx: 'DASHSCOPE_API_KEY',
  minimax: 'MINIMAX_API_KEY',
  seedance: 'ARK_API_KEY',
  local: LOCAL_API_KEY_ENV,
}

/** 服务商在「自带 Key」页签里的展示信息。 */
export interface AuthProviderInfo {
  /** 服务商标识，随 `auth/set-key` / `auth/test-key` 回传。 */
  id: AuthProvider
  /** 展示名（宿主下发，浏览器包因此不内置任何服务商名）。 */
  label: string
  /** 是否能写入凭证缝（该服务商配置了凭证引用）。 */
  settable: boolean
  /** 是否支持连通性测试（有已知的探测端点）。 */
  testable: boolean
  /** 是否允许在界面里改写接口根地址（本地模型为 true）。 */
  endpointEditable?: boolean
}

/** 单个服务商的就绪状态（`auth/health` 下发，界面按行展示）。 */
export interface AuthProviderState {
  /** 服务商标识。 */
  id: AuthProvider
  /** 展示名。 */
  label: string
  /** 是否已保存 Key（本地服务可以没有 Key）。 */
  keyConfigured: boolean
  /** Key 末四位（脱敏）。 */
  last4?: string
  /** 是否有已知探测端点。 */
  testable: boolean
  /** 当前生效的接口根地址。 */
  baseUrl: string
  /** 是否曾经测试连通成功（长期保存，重新打开弹层仍然显示「连接正常」）。 */
  verified?: boolean
}

/** 一次 RPC 的失败形状（入口会补 `details: {}`）。 */
export interface AuthError {
  /** 机器可读错误码，统一 `auth/` 前缀。 */
  code: string
  /** 面向用户的错误说明（不含任何密钥）。 */
  message: string
}

/** dispatcher 的统一返回包络。 */
export type AuthResult =
  | { ok: true, value: unknown }
  | { ok: false, error: AuthError }

/** `auth/*` 的 dispatcher 签名（入口按前缀把请求转进来）。 */
export type AuthDispatcher = (endpoint: string, payload: unknown) => Promise<AuthResult>

/** 可注入的 fetch（测试注入假实现；宿主默认用全局 fetch）。 */
export type AuthFetch = (url: string, init?: RequestInit) => Promise<Response>

/** dispatcher 的可选装配项。 */
export interface AuthDispatcherOptions {
  /** 网络实现；缺省用全局 fetch（测试可注入）。 */
  fetch?: AuthFetch
  /** Threevideo API 根（缺省 {@link THREEVIDEO_BASE_URL}）。 */
  baseUrl?: string
  /** Threevideo OpenAI 兼容根（缺省 {@link THREEVIDEO_OPENAI_BASE}）。 */
  openaiBaseUrl?: string
  /** 会话记录地址；缺省 {@link IMAGE_VIDEO_AUTH_SESSION_KEY}（测试可隔离）。 */
  sessionKey?: CredentialKey
  /** 服务商列（缺省内置五项，含本地模型）；入口可据此投递部署侧已知的服务商。 */
  providers?: readonly Omit<AuthProviderInfo, 'settable' | 'testable'>[]
  /** 服务商 → 凭证引用名覆盖（应与 `Config.*.apiKeyEnv` 保持一致）。 */
  providerRefs?: Partial<Record<AuthProvider, string>>
  /** 服务商 → 探测 URL 覆盖；缺省按「接口根 + /models」推导，无 OpenAI 兼容线的服务商不可测。 */
  probeUrls?: Partial<Record<AuthProvider, string>>
  /** 「自带 Key」页签的默认服务商（缺省 `threevideo`）。 */
  defaultProvider?: AuthProvider
  /** 单次上游请求超时（毫秒，缺省 20 秒）。 */
  timeoutMs?: number
  /** 长期配置存储（接口根地址 / 最近服务商）；缺省时这些配置只在本进程内有效。 */
  settings?: AuthSettingsStore
  /** 本地模型服务的默认接口根（缺省 {@link LOCAL_DEFAULT_BASE_URL}）。 */
  localBaseUrl?: string
  /** 注册页地址（缺省 `${THREEVIDEO_BASE_URL}/register`）。 */
  registerUrl?: string
}

// ---------------------------------------------------------------------------
// 上游响应形状
// ---------------------------------------------------------------------------

/** Threevideo Go 后端统一响应包络。 */
interface ThreevideoEnvelope<T> {
  code: number
  message?: string
  data: T
}

/** 登录接口返回（snake_case）。由下面的解析函数按需取字段。 */
export interface RawLoginData {
  access_token: string
  refresh_token?: string
  user?: unknown
}

/**
 * 凭证缝里的 threevideo 会话。与左下登录胶囊共用 `threevideo-integration/session`，
 * 那份记录比本插件需要的多几个字段（apiKey / expiresAt / apiKeys）。
 *
 * `extra` 原样保存这些字段，写回时合并进去——否则 image-video 一刷新就把胶囊要求的
 * `apiKey` 抹掉，胶囊会把凭证判为无效、把用户踢成未登录。
 */
interface StoredAuthSession {
  accessToken: string
  refreshToken: string
  profile: UserProfile
  affCode: string
  /** 胶囊凭证里的额外字段，写回时原样保留。 */
  extra?: Record<string, unknown>
}

/** 已登录账号资料（camelCase，回包用）。 */
interface UserProfile {
  id: number
  email: string
  username: string
  role: string
  balance: number
  allowedGroups: number[]
}

/** `auth/key-state` 的返回。 */
export interface AuthKeyState {
  provider: AuthProvider
  configured: boolean
  /** Key 末四位；未配置时缺省。 */
  last4?: string
  /** 凭证来源层（file / env / …）；缺省表示未配置。 */
  source?: string
}

/** `auth/health` 的返回。 */
export interface AuthHealthValue {
  ready: true
  /** 宿主是否提供凭证服务（false 时登录/写 Key 会明确拒绝）。 */
  credentials: boolean
  signedIn: boolean
  email?: string
  username?: string
  balance?: number
  hasKey: boolean
  /** Key 末四位（脱敏，明文永不出宿主）。 */
  keyLast4?: string
  /** 默认服务商。 */
  provider: AuthProvider
  /** 默认服务商的展示名。 */
  providerLabel?: string
  /** 「自带 Key」下拉的选项（宿主下发，浏览器包不内置服务商名）。 */
  providers: AuthProviderInfo[]
  /** 每个服务商的就绪状态，界面按行展示「{名称} 连接正常 / 未配置」。 */
  providerStates?: AuthProviderState[]
  /** 用户上次选择的服务商（长期配置，无过期）。 */
  lastProvider?: AuthProvider
  /** 本地模型服务的地址信息（存在性由宿主下发，浏览器不硬编码端口）。 */
  local?: { baseUrl: string; defaultBaseUrl: string }
  /** 注册页地址。 */
  registerUrl?: string
  /** 邀请链接（登录后带邀请码；未登录时就是注册页）。 */
  inviteUrl?: string
}

/** `auth/login` 的返回。 */
export interface AuthLoginValue {
  success: true
  email: string
  username: string
  balance: number
  hasKey: boolean
  keyLast4?: string
  /** Key 是否成功写入凭证缝（凭证服务缺失时会话仍可建立，但这里为 false）。 */
  credentialsWritten: boolean
  affCode?: string
}

/** `auth/profile` 的返回。 */
export interface AuthProfileValue {
  signedIn: true
  email: string
  username: string
  balance: number
  hasKey: boolean
  keyLast4?: string
  affCode?: string
}

/** `auth/set-key` 的返回。 */
export interface AuthSetKeyValue {
  success: true
  provider: AuthProvider
  /** Key 末四位；本地模型只存地址、没有 Key 时为空串。 */
  keyLast4: string
  configured: true
  /** 当前生效的接口根地址。 */
  baseUrl?: string
}

/** `auth/test-key` 的返回。 */
export interface AuthTestKeyValue {
  valid: boolean
  /** false 表示该服务商没有已知探测端点（界面把它当「无法测试」而不是「Key 错」）。 */
  testable: boolean
  reason?: string
  /** 被测试的服务商（界面用它拼「{名称} 连接正常」）。 */
  provider?: AuthProvider
  /** 被测试的服务商展示名。 */
  providerLabel?: string
}

/** `auth/set-endpoint` 的返回。 */
export interface AuthEndpointValue {
  provider: AuthProvider
  baseUrl: string
}

/** `auth/reset` 的返回。 */
export interface AuthResetValue {
  success: true
  provider: AuthProvider
  /** 恢复后仍存在的 Key（本地无 Key 时为 false）。 */
  configured: boolean
}

/** `auth/invite-link` 的返回。 */
export interface AuthInviteValue {
  url: string
}

// ---------------------------------------------------------------------------
// 小型形状守卫 / 工具
// ---------------------------------------------------------------------------

/** 是不是普通对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** 把未知错误收敛成一句可读文本。 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 展开 fetch 失败的真实原因：Node / Electron 只把顶层错误报成 `fetch failed`，
 * 真正的 `ECONNREFUSED 127.0.0.1:10808`（常见于代理端口没人监听）、`ENOTFOUND`
 * （DNS 解析失败）全在 `error.cause` 里。不展开的话用户只看到「无法连接服务端」，
 * 完全无法判断该改代理、改 DNS 还是改接口地址。
 *
 * 兼容 `AggregateError`（双栈地址各失败一次）与嵌套 cause；同类原因去重，最多三条。
 */
function networkCauseDetail(error: unknown): string {
  const seen = new Set<unknown>()
  const details: string[] = []
  // 顶层只看机器可读信息（code / address）：顶层 message 就是调用方已经拿到的那句话，
  // 重复拼一遍只会变成「boom（boom）」。原因链上的 message 才允许兜底。
  const walk = (value: unknown, allowMessage: boolean): void => {
    if (value === null || typeof value !== 'object' || seen.has(value)) return
    seen.add(value)
    // 双栈地址各失败一次时 fetch 抛的是 AggregateError：逐个展开，自身也照常读 code。
    if (value instanceof AggregateError) {
      for (const inner of value.errors) walk(inner, true)
    }
    const record = value as Record<string, unknown>
    const code = typeof record.code === 'string' ? record.code.trim() : ''
    const address = typeof record.address === 'string' ? record.address.trim() : ''
    const hostname = typeof record.hostname === 'string' ? record.hostname.trim() : ''
    const port = typeof record.port === 'number' ? `:${record.port}` : ''
    const target = address !== '' ? `${address}${port}` : hostname
    const fallback = allowMessage && typeof record.message === 'string' ? record.message.trim() : ''
    const detail = [code, target].filter(part => part !== '').join(' ').trim() || fallback
    if (detail !== '' && !details.includes(detail)) details.push(detail)
    walk(record.cause, true)
  }
  walk(error, false)
  return details.slice(0, 3).join('；')
}

/**
 * 网络类失败的统一文案：`无法连接服务端：<顶层信息>（<真实原因>）`。
 * 原因缺失时退回顶层信息，保证不出现空括号。
 */
function networkFailureMessage(error: unknown): string {
  const detail = networkCauseDetail(error)
  const base = `无法连接服务端：${messageOf(error)}`
  return detail === '' ? base : `${base}（${detail}）`
}

/** 只保留 Key 末四位——脱敏的唯一出口。 */
export function keyLast4(value: string): string | undefined {
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  return trimmed.length <= 4 ? trimmed : trimmed.slice(-4)
}

/** 结构化业务失败（dispatcher 把它翻成 `ok:false`）。 */
class AuthFailure extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'AuthFailure'
  }
}

/** 上游 fetch 不可用 / 网络异常的统一错误。 */
function upstreamFailure(detail: string): AuthFailure {
  return new AuthFailure('auth/upstream', detail)
}

/** 校验载荷是对象（缺省 `undefined` 也接受，客户端可能传 `{}`）。 */
function asEmptyRequest(payload: unknown): void {
  if (payload !== undefined && payload !== null && !isRecord(payload)) {
    throw new AuthFailure('auth/invalid-payload', '请求载荷必须是对象')
  }
}

/** 读取服务商 id。 */
function asProvider(value: unknown): AuthProvider {
  if (value === 'threevideo' || value === 'wanx' || value === 'minimax' || value === 'seedance' || value === 'local') return value
  throw new AuthFailure('auth/invalid-provider', `未知服务商：${String(value)}`)
}

/** 修正接口根地址：只接受 http(s)、去掉末尾斜杠；非法时抛出可读失败。 */
function normalizeBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AuthFailure('auth/invalid-endpoint', '接口地址不能为空')
  }
  let parsed: URL
  try {
    parsed = new URL(value.trim())
  } catch {
    throw new AuthFailure('auth/invalid-endpoint', `接口地址不是合法 URL：${value}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AuthFailure('auth/invalid-endpoint', '接口地址必须以 http:// 或 https:// 开头')
  }
  return value.trim().replace(/\/+$/, '')
}

/** 把上游原始用户对象映射成回包资料；形状不认识就返回 undefined。 */
function mapUser(raw: unknown): UserProfile | undefined {
  if (!isRecord(raw)) return undefined
  const { id, email, username, role, balance } = raw
  if (typeof id !== 'number' || typeof email !== 'string' || typeof username !== 'string') return undefined
  if (typeof role !== 'string' || typeof balance !== 'number') return undefined
  // 上游 API 给 snake_case（allowed_groups）；胶囊写进共享凭证的是 camelCase（allowedGroups）。
  // 两边都要认，否则读共享凭证时权限组会被清空。
  const groupsRaw = Array.isArray(raw.allowed_groups) ? raw.allowed_groups : raw.allowedGroups
  const allowedGroups = Array.isArray(groupsRaw)
    ? groupsRaw.filter((entry): entry is number => typeof entry === 'number')
    : []
  return { id, email, username, role, balance, allowedGroups }
}

/** 从上游 Key 条目里读 Key 明文（只在宿主内部流转）。 */
function rawApiKey(value: unknown): { key: string, status?: string } | undefined {
  if (!isRecord(value) || typeof value.key !== 'string' || value.key === '') return undefined
  return { key: value.key, ...typeof value.status === 'string' ? { status: value.status } : {} }
}

/** 读取跨重启会话记录；形状不认识就当作没登录。 */
function asStoredSession(value: unknown): StoredAuthSession | undefined {
  if (!isRecord(value)) return undefined
  const { accessToken, refreshToken, affCode, profile, ...rest } = value
  if (typeof accessToken !== 'string' || accessToken === '') return undefined
  if (typeof refreshToken !== 'string' || typeof affCode !== 'string') return undefined
  const restoredProfile = mapUser(profile)
  if (restoredProfile === undefined) return undefined
  // 胶囊凭证特有的字段（apiKey / expiresAt 等）原样留住；原始 profile 也留一份
  // （含 apiKeys），写回时合并，避免本插件刷新把胶囊要求的字段抹掉。
  const extra: Record<string, unknown> = { ...rest }
  if (profile !== undefined) extra.rawProfile = profile
  return { accessToken, refreshToken, profile: restoredProfile, affCode, ...Object.keys(extra).length > 0 ? { extra } : {} }
}

/**
 * 把会话写回凭证缝的载荷。胶囊的 `asStoredState` 要求顶层 `apiKey`（字符串）、
 * `profile.apiKeys`（数组）都在，且 profile 用 camelCase。extra 里已包含胶囊写入时的
 * `apiKey` / `expiresAt` / `profile.apiKeys`，spread 后再覆盖本插件更新的字段即可原样保留。
 */
function sessionPayload(session: StoredAuthSession): Record<string, unknown> {
  const capsuleProfile = session.extra?.rawProfile as Record<string, unknown> | undefined
  const { rawProfile: _rawProfile, ...extraRest } = session.extra ?? {}
  void _rawProfile
  return {
    apiKey: '',
    ...extraRest,
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    affCode: session.affCode,
    profile: {
      apiKeys: [],
      ...capsuleProfile,
      id: session.profile.id,
      email: session.profile.email,
      username: session.profile.username,
      role: session.profile.role,
      balance: session.profile.balance,
      allowedGroups: session.profile.allowedGroups,
    },
  }
}

/** 载荷守卫：登录请求。 */
function asLoginRequest(payload: unknown): { email: string, password: string, turnstileToken?: string } {
  if (!isRecord(payload)) throw new AuthFailure('auth/invalid-payload', '登录请求必须是对象')
  const email = typeof payload.email === 'string' ? payload.email.trim() : ''
  const password = typeof payload.password === 'string' ? payload.password : ''
  if (email === '' || password === '') throw new AuthFailure('auth/invalid-payload', '邮箱和密码不能为空')
  return {
    email,
    password,
    ...typeof payload.turnstileToken === 'string' && payload.turnstileToken !== ''
      ? { turnstileToken: payload.turnstileToken }
      : {},
  }
}

/** 载荷守卫：写 Key 请求。本地模型允许只存地址、不写 Key。 */
function asSetKeyRequest(payload: unknown): { apiKey: string, provider?: AuthProvider, test: boolean, baseUrl?: string } {
  if (!isRecord(payload)) throw new AuthFailure('auth/invalid-payload', '写 Key 请求必须是对象')
  const apiKey = typeof payload.apiKey === 'string' ? payload.apiKey.trim() : ''
  const provider = payload.provider === undefined || payload.provider === ''
    ? undefined
    : asProvider(payload.provider)
  if (apiKey === '' && provider !== 'local') throw new AuthFailure('auth/invalid-payload', 'API Key 不能为空')
  return {
    apiKey,
    ...provider === undefined ? {} : { provider },
    test: payload.test === true,
    ...payload.baseUrl === undefined || payload.baseUrl === ''
      ? {}
      : { baseUrl: normalizeBaseUrl(payload.baseUrl) },
  }
}

/** 载荷守卫：接口地址请求。 */
function asEndpointRequest(payload: unknown): { provider: AuthProvider, baseUrl: string } {
  if (!isRecord(payload)) throw new AuthFailure('auth/invalid-payload', '接口地址请求必须是对象')
  return {
    provider: asProvider(payload.provider),
    baseUrl: normalizeBaseUrl(payload.baseUrl),
  }
}

// ---------------------------------------------------------------------------
// dispatcher 工厂
// ---------------------------------------------------------------------------

/** 内置服务商清单（只含展示所需的静态事实，sett-able/testable 由装配时计算）。 */
const BUILTIN_PROVIDERS: readonly Omit<AuthProviderInfo, 'settable' | 'testable'>[] = [
  { id: 'threevideo', label: 'Threevideo' },
  { id: 'wanx', label: 'Wanx' },
  { id: 'minimax', label: 'MiniMax' },
  { id: 'seedance', label: 'Seedance' },
  { id: 'local', label: '本地模型（OpenAI 兼容）', endpointEditable: true },
]

/**
 * 内置 OpenAI 兼容接口根。没登记的（如 minimax）没有探测端点，
 * 界面按「无法测试」处理，而不是把网络/端点问题误报成「Key 无效」。
 */
const BUILTIN_ENDPOINTS: Partial<Record<AuthProvider, string>> = {
  wanx: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  seedance: 'https://ark.cn-beijing.volces.com/api/v3',
}

/**
 * 创建 `auth/*` 的 dispatcher。
 *
 * 每次调用先尝试从凭证缝恢复跨重启会话（只尝试一次）；随后按端点分发，
 * 上游/网络/校验失败一律翻成 `{ ok: false, error }`，不让异常穿透成 HTTP 500。
 *
 * @param ctx - 宿主上下文（只读取 `credentials` 与 `logger`）。
 * @param options - 可注入的装配项（fetch / 地址 / 引用名 / 服务商清单）。
 * @returns 端点分发函数。
 */
export function createAuthDispatcher(ctx: Context, options: AuthDispatcherOptions = {}): AuthDispatcher {
  const baseUrl = (options.baseUrl ?? THREEVIDEO_BASE_URL).replace(/\/+$/, '')
  const openaiBaseUrl = (options.openaiBaseUrl ?? THREEVIDEO_OPENAI_BASE).replace(/\/+$/, '')
  const sessionKey = options.sessionKey ?? IMAGE_VIDEO_AUTH_SESSION_KEY
  const defaultProvider = options.defaultProvider ?? 'threevideo'
  const timeoutMs = options.timeoutMs ?? 20_000
  const fetchImpl: AuthFetch | undefined = options.fetch ?? (globalThis as { fetch?: AuthFetch }).fetch
  const providerRefs: Partial<Record<AuthProvider, string>> = { ...DEFAULT_PROVIDER_API_KEY_REFS, ...options.providerRefs }
  const settings = options.settings
  const localBaseUrl = (options.localBaseUrl ?? LOCAL_DEFAULT_BASE_URL).replace(/\/+$/, '')
  // 注册按钮直接打开上游首页（用户从这里自行注册 / 登录）
  const registerUrl = options.registerUrl ?? baseUrl
  // 显式 probeUrls 优先于「接口根 + /models」的默认推导
  const probeUrls: Partial<Record<AuthProvider, string>> = { ...options.probeUrls }

  /** 用户长期保存的接口根覆盖（无过期；显式「恢复默认」才消失）。 */
  let endpointOverrides: Partial<Record<AuthProvider, string>> = {}
  /** 用户最后一次选择的服务商。 */
  let lastProvider: AuthProvider | undefined
  /** 是否已经读过长期配置。 */
  let settingsRestored = false
  /** 已验证连通的服务商（长期保存，关闭弹层不丢）。 */
  let verifiedProviders = new Set<string>()

  const providers: AuthProviderInfo[] = (options.providers ?? BUILTIN_PROVIDERS).map(info => ({
    id: info.id,
    label: info.label,
    settable: providerRefName(info.id) !== undefined,
    testable: probeUrlFor(info.id) !== undefined,
    ...info.endpointEditable === true ? { endpointEditable: true } : {},
  }))

  /** 进程内的登录态；`restoreSession` 会在任何「视为未登录」的判断之前重建它。 */
  let session: StoredAuthSession | null = null

  /** 是否已经尝试过从凭证缝恢复（一次进程只读一次记录）。 */
  let restoreAttempted = false

  /** 该服务商写哪个凭证引用；未配置返回 undefined。 */
  function providerRefName(provider: AuthProvider): string | undefined {
    const ref = providerRefs[provider]
    return ref === undefined || ref.trim() === '' ? undefined : ref.trim()
  }

  /** 该服务商的默认接口根；没有 OpenAI 兼容线的返回空串。 */
  function defaultEndpoint(provider: AuthProvider): string {
    if (provider === 'threevideo') return openaiBaseUrl
    if (provider === 'local') return localBaseUrl
    return BUILTIN_ENDPOINTS[provider] ?? ''
  }

  /** 该服务商当前生效的接口根（用户保存的覆盖优先）。 */
  function endpointFor(provider: AuthProvider): string {
    return endpointOverrides[provider] ?? defaultEndpoint(provider)
  }

  /** 该服务商的连通性探测 URL；未登记返回 undefined。 */
  function probeUrlFor(provider: AuthProvider): string | undefined {
    const explicit = probeUrls[provider]
    if (explicit !== undefined) return explicit
    const root = endpointFor(provider)
    return root === '' ? undefined : `${root}/models`
  }

  /** 读一次长期配置（接口地址 / 最近服务商），失败当作空配置。 */
  async function restoreSettings(): Promise<void> {
    if (settingsRestored) return
    settingsRestored = true
    if (settings === undefined) return
    try {
      const document = await settings.load()
      const overrides: Partial<Record<AuthProvider, string>> = {}
      for (const [key, value] of Object.entries(document.baseUrls)) {
        try {
          overrides[asProvider(key)] = value
        } catch {
          // 旧文件里可能有已下线的服务商：忽略即可，不影响其余配置
        }
      }
      endpointOverrides = overrides
      verifiedProviders = new Set(document.verified ?? [])
      if (document.lastProvider !== undefined) {
        try {
          lastProvider = asProvider(document.lastProvider)
        } catch {
          // 同上：未知服务商不阻塞恢复
        }
      }
    } catch (error) {
      ctx.logger.warn('image-video auth: could not restore saved connection settings', error)
    }
  }

  /** 保存接口根；存储缺失时只在本次进程内生效。 */
  async function saveEndpoint(provider: AuthProvider, baseUrl: string): Promise<void> {
    const normalized = normalizeBaseUrl(baseUrl)
    endpointOverrides = { ...endpointOverrides, [provider]: normalized }
    await settings?.setBaseUrl(provider, normalized)
  }

  /** 记住最近选择的服务商（长期配置）。 */
  async function rememberProvider(provider: AuthProvider): Promise<void> {
    lastProvider = provider
    await settings?.setLastProvider(provider)
  }

  /** 标记 / 取消服务商的「连接正常」状态（长期保存）。 */
  async function rememberVerified(provider: AuthProvider, verified: boolean): Promise<void> {
    if (verified) verifiedProviders.add(provider)
    else verifiedProviders.delete(provider)
    await settings?.setVerified(provider, verified)
  }

  /** 服务商展示名。 */
  function providerLabel(provider: AuthProvider): string {
    return providers.find(info => info.id === provider)?.label ?? provider
  }

  /** 注册 / 邀请链接：登录后带上邀请码；未登录时指向注册页。 */
  function invitationUrl(): string {
    if (session !== null && session.affCode !== '') {
      return `${baseUrl}/register?aff=${encodeURIComponent(session.affCode)}`
    }
    return `${baseUrl}/register`
  }

  /** 读取凭证服务；缺失时返回 undefined（调用方决定是否拒绝）。 */
  function credentialsService() {
    return ctx.get('credentials')
  }

  /** 要求凭证服务存在，否则明确拒绝（不会假装写成功）。 */
  function requireCredentials() {
    const credentials = credentialsService()
    if (credentials === undefined) {
      throw new AuthFailure('auth/no-credentials-service', '宿主未提供凭证服务，无法保存 API Key')
    }
    return credentials
  }

  /** 重建登录态；缺记录/坏记录都当作未登录。 */
  async function restoreSession(): Promise<void> {
    if (restoreAttempted) return
    const credentials = credentialsService()
    // 凭证缝还没注册（宿主启动早期）：什么都不记，下一次调用还能再试
    if (credentials === undefined) return
    try {
      const record = await credentials.readRecord(sessionKey)
      if (record?.kind !== 'grant') {
        restoreAttempted = true
        return
      }
      const restored = asStoredSession(record.payload)
      if (restored === undefined) {
        restoreAttempted = true
        return
      }
      session = restored
      restoreAttempted = true
      ctx.logger.info('image-video auth: restored the stored session')
    } catch (error) {
      // 读失败（存储抖动）不锁死这次尝试：否则一次读错就整个进程都算「未登录」
      ctx.logger.warn('image-video auth: could not restore the stored session', error)
    }
  }

  /**
   * 共享凭证被兄弟插件（左下登录胶囊）改动时，从凭证缝重读并同步内存态。
   * 只在关键字段真变了才替换：本插件自己写凭证也会触发同一个事件，读到相同内容就不动，
   * 避免登录/刷新流程中途把刚写好的 session 换掉。
   */
  async function syncFromCredentialSeam(): Promise<void> {
    const credentials = credentialsService()
    if (credentials === undefined) return
    try {
      const record = await credentials.readRecord(sessionKey)
      const restored = record?.kind === 'grant' ? asStoredSession(record.payload) : undefined
      if (restored === undefined) {
        // 凭证没了（胶囊登出）：本进程也跟着退出登录
        if (session !== null) {
          session = null
          restoreAttempted = true
          ctx.logger.info('image-video auth: session cleared by credential seam (signed out elsewhere)')
        }
        return
      }
      if (session === null
        || session.accessToken !== restored.accessToken
        || session.refreshToken !== restored.refreshToken) {
        session = restored
        restoreAttempted = true
        ctx.logger.info('image-video auth: session synced from credential seam (signed in elsewhere)')
      }
    } catch (error) {
      ctx.logger.warn('image-video auth: could not sync session from credential seam', error)
    }
  }

  // 订阅共享凭证变更：任一端（本插件 / 左下胶囊）登录、登出、刷新写这份记录都会广播，
  // 让右上登录态跟着左下走。dispatcher 生命期=宿主进程，无需手动 dispose。
  ctx.on('credentials/record-updated', (key: CredentialKey) => {
    if (String(key) === String(sessionKey)) void syncFromCredentialSeam()
  })

  /** 把登录态写进凭证缝（跨重启）；保留胶囊凭证的额外字段。 */
  async function persistSession(): Promise<void> {
    const credentials = credentialsService()
    if (credentials === undefined || session === null) return
    const written = session
    await credentials.modifyRecord(sessionKey, async () => ({ kind: 'grant', payload: sessionPayload(written) }))
  }

  /** 删除跨重启会话记录。 */
  async function forgetSession(): Promise<void> {
    const credentials = credentialsService()
    if (credentials === undefined) return
    await credentials.deleteRecord(sessionKey)
  }

  /** 超时信号（Node 22 有 AbortSignal.timeout；测试注入的 fetch 会忽略它）。 */
  function requestSignal(): AbortSignal | undefined {
    try {
      return typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
    } catch {
      return undefined
    }
  }

  /** 发一次 JSON 请求；HTTP/网络/JSON 错误都翻成结构化失败。 */
  async function requestJson<T>(url: string, init: {
    method?: 'GET' | 'POST'
    token?: string
    body?: unknown
  } = {}): Promise<T> {
    if (fetchImpl === undefined) throw upstreamFailure('当前运行时没有 fetch，无法访问服务端')
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (init.body !== undefined) headers['Content-Type'] = 'application/json'
    if (init.token !== undefined && init.token !== '') headers.Authorization = `Bearer ${init.token}`
    let response: Response
    try {
      response = await fetchImpl(url, {
        method: init.method ?? 'GET',
        headers,
        ...init.body === undefined ? {} : { body: JSON.stringify(init.body) },
        ...requestSignal() === undefined ? {} : { signal: requestSignal() },
      })
    } catch (error) {
      throw upstreamFailure(networkFailureMessage(error))
    }
    let text = ''
    try {
      text = await response.text()
    } catch {
      text = ''
    }
    let parsed: unknown
    if (text.trim() !== '') {
      try {
        parsed = JSON.parse(text)
      } catch {
        throw upstreamFailure(`服务端返回了非 JSON 响应（HTTP ${response.status}）`)
      }
    }
    if (!response.ok) {
      const detail = isRecord(parsed) && typeof parsed.message === 'string' ? parsed.message : text.slice(0, 200)
      throw upstreamFailure(`服务端返回 HTTP ${response.status}${detail === '' ? '' : `：${detail}`}`)
    }
    return parsed as T
  }

  /**
   * 发一次 Threevideo 业务请求并拆包络。`code !== 0` 用上游 message 作为错误说明
   * （账号密码错误的可读原因就在那里）。
   */
  async function threevideoRequest<T>(path: string, method: 'GET' | 'POST' = 'GET', body?: unknown): Promise<T> {
    // 发请求前把临近过期的 token 保鲜（未过期零网络），避免 /auth/me 等带旧 token 吃 401。
    // 与云同步共用同一刷新入口，内存 session 与凭证缝写回同一份新 token。
    if (session !== null && tokenNearExpiry(session.accessToken)) {
      const fresh = await readFreshThreevideoToken(ctx, {
        sessionKey,
        baseUrl,
        fetch: fetchImpl,
        timeoutMs,
      })
      if (fresh !== undefined) session.accessToken = fresh
    }
    const envelope = await requestJson<ThreevideoEnvelope<T>>(`${baseUrl}/api/v1${path}`, {
      method,
      ...session?.accessToken === undefined ? {} : { token: session.accessToken },
      ...body === undefined ? {} : { body },
    })
    if (!isRecord(envelope) || typeof envelope.code !== 'number') {
      throw upstreamFailure('服务端响应格式异常（缺少 code/data 包络）')
    }
    if (envelope.code !== 0) {
      const message = typeof envelope.message === 'string' && envelope.message !== ''
        ? envelope.message
        : `服务端错误码 ${envelope.code}`
      throw upstreamFailure(message)
    }
    return envelope.data
  }

  /** 确保账号至少有一把可用 Key（列出现有 → 没有就自动创建），返回 Key 明文。 */
  async function ensureApiKeyExists(): Promise<string | undefined> {
    const listed = await threevideoRequest<unknown>('/keys')
    const items = isRecord(listed) && Array.isArray(listed.items) ? listed.items : []
    const active = items
      .map(rawApiKey)
      .find((entry): entry is { key: string, status?: string } => entry !== undefined && (entry.status ?? 'active') === 'active')
    if (active !== undefined) {
      ctx.logger.info('image-video auth: reusing the existing active API key')
      return active.key
    }
    ctx.logger.info('image-video auth: no active API key, creating one')
    const groupId = session?.profile.allowedGroups[0]
    const created = await threevideoRequest<unknown>('/keys', 'POST', {
      name: 'DeepSeek Harness image/video desktop',
      ...groupId === undefined ? {} : { group_id: groupId },
    })
    const mapped = rawApiKey(created)
    if (mapped === undefined) throw upstreamFailure('创建 API Key 的响应里没有 key 字段')
    return mapped.key
  }

  /** 把 Key 写进指定服务商的凭证引用（唯一的写盘入口）。 */
  async function writeApiKey(provider: AuthProvider, apiKey: string): Promise<void> {
    const refName = providerRefName(provider)
    if (refName === undefined) {
      throw new AuthFailure('auth/not-configured', `服务商 ${provider} 未配置凭证引用，无法保存 Key`)
    }
    const credentials = requireCredentials()
    await credentials.set(credentialRef(refName), apiKey)
  }

  /** 读某个服务商的 Key 状态（脱敏；不含明文）。 */
  async function readKeyState(provider: AuthProvider): Promise<AuthKeyState> {
    const refName = providerRefName(provider)
    const credentials = credentialsService()
    if (refName === undefined || credentials === undefined) return { provider, configured: false }
    try {
      const resolved = await credentials.resolve(credentialRef(refName))
      if (resolved === undefined || resolved.value === '') return { provider, configured: false }
      const last4 = keyLast4(resolved.value)
      return {
        provider,
        configured: true,
        ...last4 === undefined ? {} : { last4 },
        ...resolved.source === undefined || resolved.source === '' ? {} : { source: resolved.source },
      }
    } catch (error) {
      // 读凭证失败只影响状态展示，不该让健康检查整体失败
      ctx.logger.warn('image-video auth: could not read the stored API key state', error)
      return { provider, configured: false }
    }
  }

  /** 读某个服务商的 Key 明文（仅供宿主内部做连通性测试，绝不回包）。 */
  async function readKeyValue(provider: AuthProvider): Promise<string | undefined> {
    const refName = providerRefName(provider)
    const credentials = credentialsService()
    if (refName === undefined || credentials === undefined) return undefined
    try {
      const resolved = await credentials.resolve(credentialRef(refName))
      return resolved === undefined || resolved.value === '' ? undefined : resolved.value
    } catch (error) {
      ctx.logger.warn('image-video auth: could not read the stored API key', error)
      return undefined
    }
  }

  /** 只用一次 GET `/models` 判断 Key 是否可用；网络问题与 Key 问题分开说明。 */
  async function testApiKey(provider: AuthProvider, apiKey: string, baseUrl?: string): Promise<AuthTestKeyValue> {
    const probeUrl = baseUrl === undefined
      ? probeUrlFor(provider)
      : `${normalizeBaseUrl(baseUrl)}/models`
    if (probeUrl === undefined) {
      return { valid: false, testable: false, reason: '该服务商暂不支持连通性测试' }
    }
    if (fetchImpl === undefined) {
      return { valid: false, testable: true, reason: '当前运行时没有 fetch，无法测试连接' }
    }
    try {
      const response = await fetchImpl(probeUrl, {
        method: 'GET',
        headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey}` },
        ...requestSignal() === undefined ? {} : { signal: requestSignal() },
      })
      if (response.ok) return { valid: true, testable: true }
      if (response.status === 401 || response.status === 403) {
        return { valid: false, testable: true, reason: `Key 无效或已过期（HTTP ${response.status}）` }
      }
      return { valid: false, testable: true, reason: `服务端返回 HTTP ${response.status}` }
    } catch (error) {
      return { valid: false, testable: true, reason: networkFailureMessage(error) }
    }
  }

  /** 把当前会话资料整理成 `auth/health` 需要的字段。 */
  async function sessionFields(): Promise<{
    signedIn: boolean
    email?: string
    username?: string
    balance?: number
  }> {
    if (session === null) return { signedIn: false }
    // 顶栏不能再「只要内存里有 session 就说已登录」：access token 过期、refresh 又失败时，
    // 云同步那条路会删掉凭证缝记录并报未登录，顶栏必须跟着变，否则两处状态打架。
    // 用与云同步同一个刷新入口（同 fetch/baseUrl/sessionKey），并把它写回的 token 同步进内存。
    if (tokenNearExpiry(session.accessToken)) {
      const fresh = await readFreshThreevideoToken(ctx, {
        sessionKey,
        baseUrl,
        fetch: fetchImpl,
        timeoutMs,
      })
      if (fresh === undefined) {
        session = null
        restoreAttempted = true
        return { signedIn: false }
      }
      session.accessToken = fresh
    }
    // 上游账号可能没有昵称（username 为空串）：空串一并省略，别让界面把空串当有效值。
    const email = session.profile.email.trim()
    const username = session.profile.username.trim()
    return {
      signedIn: true,
      ...email === '' ? {} : { email },
      ...username === '' ? {} : { username },
      balance: session.profile.balance,
    }
  }

  /** 按端点分发；所有异常在这里收敛成回包络。 */
  async function dispatch(endpoint: string, payload: unknown): Promise<AuthResult> {
    try {
      await restoreSession()
      await restoreSettings()
      switch (endpoint) {
        case 'auth/health': {
          asEmptyRequest(payload)
          const state = await readKeyState(defaultProvider)
          const fields = await sessionFields()
          const providerStates: AuthProviderState[] = await Promise.all(providers.map(async info => {
            const keyState = info.id === defaultProvider ? state : await readKeyState(info.id)
            return {
              id: info.id,
              label: info.label,
              keyConfigured: keyState.configured,
              ...keyState.last4 === undefined ? {} : { last4: keyState.last4 },
              testable: probeUrlFor(info.id) !== undefined,
              baseUrl: endpointFor(info.id),
              verified: verifiedProviders.has(info.id),
            }
          }))
          const value: AuthHealthValue = {
            ready: true,
            credentials: credentialsService() !== undefined,
            ...fields,
            hasKey: state.configured,
            ...state.last4 === undefined ? {} : { keyLast4: state.last4 },
            provider: defaultProvider,
            providerLabel: providerLabel(defaultProvider),
            providers,
            providerStates,
            ...lastProvider === undefined ? {} : { lastProvider },
            local: { baseUrl: endpointFor('local'), defaultBaseUrl: localBaseUrl },
            registerUrl,
            inviteUrl: invitationUrl(),
          }
          return { ok: true, value }
        }

        case 'auth/login': {
          const { email, password, turnstileToken } = asLoginRequest(payload)
          // 凭证服务缺失时必然无法完成闭环（Key 存不下来），先明确拒绝，避免白登录一趟
          requireCredentials()
          ctx.logger.info(`image-video auth: login attempt for ${email}`)
          const loginData = await threevideoRequest<unknown>('/auth/login', 'POST', {
            email,
            password,
            ...turnstileToken === undefined ? {} : { turnstile_token: turnstileToken },
          })
          if (!isRecord(loginData) || typeof loginData.access_token !== 'string' || loginData.access_token === '') {
            throw upstreamFailure('登录响应缺少 access_token')
          }
          const mappedProfile = mapUser(loginData.user)
          if (mappedProfile === undefined) throw upstreamFailure('登录响应缺少用户资料')
          session = {
            accessToken: loginData.access_token,
            refreshToken: typeof loginData.refresh_token === 'string' ? loginData.refresh_token : '',
            profile: mappedProfile,
            affCode: '',
          }

          // 资料 + 邀请码：两者失败互不吞掉，且都不影响登录本身（权限/网络抖动时仍算登录成功）。
          // /user/aff 失败时不能丢掉 /auth/me 的最新余额。
          let rawMe: Record<string, unknown> | undefined
          const [meAfterLogin, affAfterLogin] = await Promise.allSettled([
            threevideoRequest<unknown>('/auth/me'),
            threevideoRequest<unknown>('/user/aff'),
          ])
          if (meAfterLogin.status === 'fulfilled') {
            const me = meAfterLogin.value
            const refreshed = mapUser(me)
            if (refreshed !== undefined) session.profile = refreshed
            if (isRecord(me)) rawMe = me
          } else {
            ctx.logger.warn('image-video auth: /auth/me failed after login (non-fatal)', meAfterLogin.reason)
          }
          if (affAfterLogin.status === 'fulfilled') {
            const aff = affAfterLogin.value
            if (isRecord(aff) && typeof aff.aff_code === 'string') session.affCode = aff.aff_code
          } else {
            ctx.logger.warn('image-video auth: /user/aff failed after login (non-fatal)', affAfterLogin.reason)
          }

          // Key provisioning：失败不让登录失败，只是这次没拿到 Key（界面如实显示未配置）
          let provisionedKey: string | undefined
          try {
            provisionedKey = await ensureApiKeyExists()
            if (provisionedKey !== undefined) {
              await writeApiKey(defaultProvider, provisionedKey)
              ctx.logger.info('image-video auth: injected the provisioned API key into credentials')
            }
          } catch (error) {
            ctx.logger.warn('image-video auth: API key provisioning failed (non-fatal)', error)
          }

          // 共享凭证要满足左下胶囊的 asStoredState 校验（顶层 apiKey + profile.apiKeys + expiresAt）。
          // 把这些胶囊字段补进 session.extra，写回时原样保留，胶囊才不会把用户判成未登录。
          const extra: Record<string, unknown> = { ...session.extra }
          if (provisionedKey !== undefined) extra.apiKey = provisionedKey
          // /auth/me 的 api_keys（snake_case）→ 胶囊 profile.apiKeys（camelCase）
          const rawApiKeys = rawMe?.api_keys
          if (Array.isArray(rawApiKeys)) {
            const capsuleProfile: Record<string, unknown> = isRecord(extra.rawProfile) ? { ...extra.rawProfile } : {}
            capsuleProfile.apiKeys = rawApiKeys
            extra.rawProfile = capsuleProfile
          }
          if (typeof loginData.expires_in === 'number') extra.expiresAt = Date.now() + loginData.expires_in * 1000
          session.extra = extra

          try {
            await persistSession()
          } catch (error) {
            // 会话在本进程内仍可用，只是重启后要重新登录
            ctx.logger.warn('image-video auth: could not persist the session', error)
          }
          await rememberProvider(defaultProvider)
          // 登录已打通上游：把默认服务商长期标成「连接正常」，重开弹层也保留
          await rememberVerified(defaultProvider, true)

          const last4 = provisionedKey === undefined ? undefined : keyLast4(provisionedKey)
          const storedState = await readKeyState(defaultProvider)
          const value: AuthLoginValue = {
            success: true,
            email: session.profile.email,
            username: session.profile.username,
            balance: session.profile.balance,
            hasKey: last4 !== undefined || storedState.configured,
            ...last4 === undefined ? {} : { keyLast4: last4 },
            credentialsWritten: last4 !== undefined,
            ...session.affCode === '' ? {} : { affCode: session.affCode },
          }
          ctx.logger.info(`image-video auth: login successful for ${email}`)
          return { ok: true, value }
        }

        case 'auth/logout': {
          asEmptyRequest(payload)
          // 先删记录再清内存：删失败时保持「仍登录」，避免两边不一致
          await forgetSession()
          session = null
          restoreAttempted = true
          const refName = providerRefName(defaultProvider)
          const credentials = credentialsService()
          if (refName !== undefined && credentials !== undefined) {
            try {
              await credentials.unset(credentialRef(refName))
            } catch (error) {
              ctx.logger.warn('image-video auth: could not unset the stored API key on logout', error)
            }
          }
          // 退出后 Key 已撤销，默认服务商不再算「连接正常」
          await rememberVerified(defaultProvider, false)
          return { ok: true, value: { success: true } }
        }

        case 'auth/profile': {
          asEmptyRequest(payload)
          if (session === null) throw new AuthFailure('auth/not-signed-in', '尚未登录')
          // /auth/me 是余额真源，必须成功；/user/aff 只是邀请码，失败不应让余额刷新失败。
          const [meResult, affResult] = await Promise.allSettled([
            threevideoRequest<unknown>('/auth/me'),
            threevideoRequest<unknown>('/user/aff'),
          ])
          if (meResult.status === 'rejected') throw meResult.reason
          const me = meResult.value
          const profile = mapUser(me)
          if (profile === undefined) throw upstreamFailure('用户资料响应格式异常')
          session.profile = profile
          if (affResult.status === 'fulfilled') {
            const aff = affResult.value
            if (isRecord(aff) && typeof aff.aff_code === 'string') session.affCode = aff.aff_code
          } else {
            ctx.logger.warn('image-video auth: /user/aff failed while refreshing profile (non-fatal)', affResult.reason)
          }
          try {
            await persistSession()
          } catch (error) {
            ctx.logger.warn('image-video auth: could not persist the refreshed session', error)
          }
          const state = await readKeyState(defaultProvider)
          const value: AuthProfileValue = {
            signedIn: true,
            email: profile.email,
            username: profile.username,
            balance: profile.balance,
            hasKey: state.configured,
            ...state.last4 === undefined ? {} : { keyLast4: state.last4 },
            ...session.affCode === '' ? {} : { affCode: session.affCode },
          }
          return { ok: true, value }
        }

        case 'auth/set-key': {
          const request = asSetKeyRequest(payload)
          const provider = request.provider ?? defaultProvider
          requireCredentials()
          // 先落接口地址，再做连通性测试：测试与后续生成都用同一份长期配置
          if (request.baseUrl !== undefined) await saveEndpoint(provider, request.baseUrl)
          const probeBase = request.baseUrl ?? endpointFor(provider)
          if (request.test) {
            const probed = await testApiKey(provider, request.apiKey, probeBase)
            if (probed.testable && !probed.valid) {
              throw new AuthFailure('auth/invalid-key', probed.reason ?? 'API Key 校验失败')
            }
            if (probed.valid) await rememberVerified(provider, true)
          }
          const last4 = keyLast4(request.apiKey)
          if (request.apiKey !== '') {
            await writeApiKey(provider, request.apiKey)
          } else if (provider !== 'local') {
            throw new AuthFailure('auth/invalid-payload', 'API Key 不能为空')
          }
          await rememberProvider(provider)
          ctx.logger.info(`image-video auth: stored connection settings for ${provider}${last4 === undefined ? '' : ` (key ends in ${last4})`}`)
          const value: AuthSetKeyValue = {
            success: true,
            provider,
            keyLast4: last4 ?? '',
            configured: true,
            baseUrl: endpointFor(provider),
          }
          return { ok: true, value }
        }

        case 'auth/test-key': {
          if (payload !== undefined && payload !== null && !isRecord(payload)) {
            throw new AuthFailure('auth/invalid-payload', '请求载荷必须是对象')
          }
          await restoreSettings()
          const request = isRecord(payload) ? payload : {}
          const provider = request.provider === undefined || request.provider === ''
            ? defaultProvider
            : asProvider(request.provider)
          const provided = typeof request.apiKey === 'string' ? request.apiKey.trim() : ''
          const apiKey = provided !== '' ? provided : await readKeyValue(provider)
          const baseUrl = request.baseUrl === undefined || request.baseUrl === ''
            ? endpointFor(provider)
            : normalizeBaseUrl(request.baseUrl)
          const label = providerLabel(provider)
          if (apiKey === undefined || apiKey === '') {
            return {
              ok: true,
              value: {
                valid: false,
                testable: probeUrlFor(provider) !== undefined,
                reason: '还没有可测试的 API Key',
                provider,
                providerLabel: label,
              } satisfies AuthTestKeyValue,
            }
          }
          const result = await testApiKey(provider, apiKey, baseUrl)
          // 连通成功就长期记为「连接正常」；无法测试的服务商不改变既有状态
          if (result.valid) await rememberVerified(provider, true)
          return { ok: true, value: { ...result, provider, providerLabel: label } }
        }

        case 'auth/set-endpoint': {
          const request = asEndpointRequest(payload)
          await restoreSettings()
          await saveEndpoint(request.provider, request.baseUrl)
          await rememberProvider(request.provider)
          const value: AuthEndpointValue = { provider: request.provider, baseUrl: endpointFor(request.provider) }
          return { ok: true, value }
        }

        case 'auth/reset': {
          if (payload !== undefined && payload !== null && !isRecord(payload)) {
            throw new AuthFailure('auth/invalid-payload', '请求载荷必须是对象')
          }
          await restoreSettings()
          const request = isRecord(payload) ? payload : {}
          const provider = request.provider === undefined || request.provider === ''
            ? defaultProvider
            : asProvider(request.provider)
          // 恢复默认 = 删除该服务商的接口地址覆盖与已存 Key；登录态不受影响
          delete endpointOverrides[provider]
          await settings?.clearBaseUrl(provider)
          await rememberVerified(provider, false)
          const refName = providerRefName(provider)
          const credentials = credentialsService()
          if (refName !== undefined && credentials !== undefined) {
            try {
              await credentials.unset(credentialRef(refName))
            } catch (error) {
              ctx.logger.warn(`image-video auth: could not unset the stored API key for ${provider}`, error)
            }
          }
          const state = await readKeyState(provider)
          const value: AuthResetValue = { success: true, provider, configured: state.configured }
          return { ok: true, value }
        }

        case 'auth/invite-link': {
          asEmptyRequest(payload)
          const value: AuthInviteValue = { url: invitationUrl() }
          return { ok: true, value }
        }

        case 'auth/key-state': {
          if (payload !== undefined && payload !== null && !isRecord(payload)) {
            throw new AuthFailure('auth/invalid-payload', '请求载荷必须是对象')
          }
          const request = isRecord(payload) ? payload : {}
          const provider = request.provider === undefined || request.provider === ''
            ? defaultProvider
            : asProvider(request.provider)
          return { ok: true, value: await readKeyState(provider) }
        }

        default:
          throw new AuthFailure('auth/unknown-endpoint', `未知的 auth 端点：${endpoint}`)
      }
    } catch (error) {
      const failure = error instanceof AuthFailure
        ? error
        : new AuthFailure('auth/upstream', messageOf(error))
      ctx.logger.error(`image-video auth: RPC "${endpoint}" failed: ${failure.message}`)
      return { ok: false, error: { code: failure.code, message: failure.message } }
    }
  }

  return dispatch
}

/**
 * 刷新 www access token 的单飞表：key 是会话键字符串，value 是「这次刷新」的 Promise。
 *
 * 为什么要单飞：云同步一次刷新会并发打 `cloud-list` / `cloud-media-list` / `pull` 等多个端点，
 * 它们都读同一份 token。若各自发现过期各自刷新，refresh token 会轮换（服务端每刷一次作废旧的），
 * 后到的刷新会拿旧 refresh token 失败，把已经成功的登录态清掉。合并成一次，人人拿同一份新 token。
 */
const tokenRefreshInFlight = new Map<string, Promise<string | undefined>>()

/** JWT 的 `exp`（秒）解析；解不出来返回 `undefined`，调用方据此「不猜、交给服务端判」。 */
function jwtExpSeconds(token: string): number | undefined {
  const parts = token.split('.')
  if (parts.length !== 3) return undefined
  try {
    const payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as unknown
    if (!isRecord(payload) || typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return undefined
    return payload.exp
  } catch {
    return undefined
  }
}

/** access token 是否临近过期（`exp` 解不出时保守返回 false：不擅自刷新）。 */
function tokenNearExpiry(token: string, skewSeconds = 60): boolean {
  const exp = jwtExpSeconds(token)
  if (exp === undefined) return false
  return exp <= Date.now() / 1000 + skewSeconds
}

/** 刷新选项：baseUrl/fetch 可注入，测试用本地假服务隔离，不碰真 threevideo。 */
interface TokenRefreshOptions {
  readonly sessionKey?: CredentialKey
  readonly baseUrl?: string
  readonly fetch?: AuthFetch
  readonly timeoutMs?: number
}

/**
 * 读凭证缝里的 www 会话；access token 临近过期时用 refresh token 换新并写回。
 *
 * 这是所有「借 www 登录态」路径（云端项目 / 成片库 / 审片建包 / 技能库）共用的入口。
 * 过去它只读不刷：JWT 过期后 `auth/health` 仍看内存 session 显示「已登录」，而真发请求的
 * 云同步拿到 401 TOKEN_EXPIRED 报「未登录」——同一个人两处状态打架。现在读的时候顺手
 * 保鲜：未过期零网络，过期才刷一次；refresh token 也失效就删记录，让顶栏下次也如实显示未登录。
 *
 * 不抛异常：任何失败都回落成 `undefined`（未登录），调用方的「请先登录」文案更有 context。
 */
export async function readFreshThreevideoToken(
  ctx: Context,
  options: TokenRefreshOptions = {},
): Promise<string | undefined> {
  const credentials = ctx.get('credentials')
  if (credentials === undefined) return undefined
  const sessionKey = options.sessionKey ?? IMAGE_VIDEO_AUTH_SESSION_KEY
  const key = String(sessionKey)
  try {
    const record = await credentials.readRecord(sessionKey)
    if (record?.kind !== 'grant') return undefined
    const session = asStoredSession(record.payload)
    if (session === undefined) return undefined
    // 没过期（或 exp 解不出来）直接用，零网络开销。
    if (!tokenNearExpiry(session.accessToken)) return session.accessToken

    // 单飞：并发的云请求共用同一次刷新。
    const existing = tokenRefreshInFlight.get(key)
    if (existing !== undefined) return existing
    const refresh = (async (): Promise<string | undefined> => {
      try {
        const baseUrl = (options.baseUrl ?? THREEVIDEO_BASE_URL).replace(/\/+$/, '')
        const fetchImpl = options.fetch ?? (globalThis as { fetch?: AuthFetch }).fetch
        if (fetchImpl === undefined) return undefined
        const timeoutMs = options.timeoutMs ?? 20_000
        const response = await fetchImpl(`${baseUrl}/api/v1/auth/refresh`, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: session.refreshToken }),
          ...typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(timeoutMs) } : {},
        })
        if (!response.ok) {
          // refresh token 过期 / 被撤销：本地会话已经是废的，删掉让顶栏也统一显示未登录。
          await credentials.deleteRecord(sessionKey).catch(() => undefined)
          return undefined
        }
        const envelope = await response.json() as unknown
        if (!isRecord(envelope) || envelope.code !== 0 || !isRecord(envelope.data)) {
          await credentials.deleteRecord(sessionKey).catch(() => undefined)
          return undefined
        }
        const accessToken = envelope.data.access_token
        const nextRefresh = envelope.data.refresh_token
        if (typeof accessToken !== 'string' || accessToken === '') {
          await credentials.deleteRecord(sessionKey).catch(() => undefined)
          return undefined
        }
        // 服务端会轮换 refresh token：新 token 没下发就留旧的，否则下次刷新会用掉已作废的旧的。
        // expiresAt 也要更新：左下胶囊靠它判断何时续期，不更新会让胶囊一直以为没过期。
        const expiresIn = envelope.data.expires_in
        const extra = { ...session.extra }
        if (typeof expiresIn === 'number' && Number.isFinite(expiresIn)) extra.expiresAt = Date.now() + expiresIn * 1000
        const nextSession: StoredAuthSession = {
          ...session,
          ...Object.keys(extra).length > 0 ? { extra } : {},
          accessToken,
          ...typeof nextRefresh === 'string' && nextRefresh !== '' ? { refreshToken: nextRefresh } : {},
        }
        await credentials.modifyRecord(sessionKey, async () => ({ kind: 'grant', payload: sessionPayload(nextSession) }))
        ctx.logger?.info('image-video auth: access token refreshed')
        return accessToken
      } catch {
        // 网络抖动 / 存储失败不删记录（下次还能再试）；本次当未登录返回。
        return undefined
      } finally {
        tokenRefreshInFlight.delete(key)
      }
    })()
    tokenRefreshInFlight.set(key, refresh)
    return refresh
  } catch {
    return undefined
  }
}

/**
 * 读取已持久化的 www 登录态，供其他宿主模块复用（当前用于审片建包、云端项目同步）。
 *
 * 现在会在 access token 临近过期时自动刷新（见 {@link readFreshThreevideoToken}），不再因为
 * JWT 过期就让「顶栏已登录 / 云同步未登录」两处打架。仍不触发交互式登录：refresh 也失败时
 * 返回 `undefined`，调用方照旧提示用户去登录。
 * 记录缺失或解析不出来一律当未登录（`undefined`），不抛异常。
 *
 * @param ctx - 宿主上下文（只读 `credentials`）。
 * @param options.sessionKey - 隔离测试用的会话键，缺省与登录闭环同一个。
 * @returns 有效 access token；未登录或刷新失败时 `undefined`。
 */
export async function readThreevideoAccessToken(
  ctx: Context,
  options: { sessionKey?: CredentialKey } = {},
): Promise<string | undefined> {
  return readFreshThreevideoToken(ctx, options)
}

/**
 * 把 dispatcher 包成连接通道可直接挂的 handler 形状（补 `details: {}`）。
 *
 * 入口可以把这条 handler 与工作台 handler 合并，也可以按 `auth/` 前缀分流；
 * 两者共享同一份 dispatcher 状态（服务商清单、登录态）。
 *
 * @param ctx - 宿主上下文。
 * @param options - 同 {@link createAuthDispatcher}。
 * @returns 连接 RPC handler（成功/失败包络与 `rpc.ts` 一致）。
 */
export function createAuthRpcHandler(ctx: Context, options: AuthDispatcherOptions = {}) {
  const dispatch = createAuthDispatcher(ctx, options)
  return async (endpoint: string, payload: unknown): Promise<
    { ok: true, value: unknown } | { ok: false, error: { code: string, message: string, details: object } }
  > => {
    const result = await dispatch(endpoint, payload)
    return result.ok ? result : { ok: false, error: { ...result.error, details: {} } }
  }
}
