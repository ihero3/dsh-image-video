/**
 * 服务商网关的 OpenAI 兼容文本调用（`/chat/completions`）。
 *
 * 宿主 `dsh-llm` 只注册了 deepseek-official / deepseek-account 等适配器，
 * 网关 `/v1/models` 里的 deepseek-* 文本模型（含 -1017 / -1214 等宿主目录没有的
 * 版本）在网关自身的 `/v1/chat/completions` 上可直接调用。工作台的文本模型步骤
 * 选中网关 provider 时走本模块，绕开宿主 llm 的适配器注册表。
 *
 * 与图片/视频生成共用同一份网关凭证与端点（`resolveActiveProvider`），
 * 密钥不落盘、不进日志。
 *
 * @module dsh-image-video/host/gateway-text
 */
import { GenerationError, requestFull } from '../http-client.ts'

/** 网关文本调用所需的端点与凭证（由宿主按配置解析后注入）。 */
export interface GatewayTextCredentials {
  readonly baseURL: string
  readonly apiKey: string
}

/** 网关文本调用入参。 */
export interface GatewayTextRequest {
  readonly credentials: GatewayTextCredentials
  readonly model: string
  readonly prompt: string
  readonly maxTokens: number
  readonly system?: string
  readonly signal?: AbortSignal
}

/** 多模态消息的一段（文本或图片 data URI）。 */
export type GatewayContentPart =
  | { readonly type: 'text', readonly text: string }
  | { readonly type: 'image_url', readonly image_url: { readonly url: string } }

/** 取 OpenAI 兼容 chat/completions 端点（baseURL 形如 `.../v1`）。 */
export function gatewayChatCompletionsURL(baseURL: string): string {
  return `${baseURL.replace(/\/+$/, '')}/chat/completions`
}

/** 把字节数组编码为图片 data URI（供 OpenAI 兼容 image_url 使用）。 */
export function imageDataURI(data: Uint8Array, contentType: string): string {
  let binary = ''
  const step = 0x8000
  for (let i = 0; i < data.length; i += step) {
    binary += String.fromCharCode(...data.subarray(i, i + step))
  }
  return `data:${contentType};base64,${btoa(binary)}`
}

/** 网关文本调用短退避基数（毫秒）。服务端 Retry-After 可达 35 秒，
 * 直接照等会把单个富化 RPC 拖到浏览器连接超时（failed to fetch），故这里限幅短退避。 */
const GATEWAY_RETRY_BACKOFF_MS = 1_500
/** 网关文本调用最多短退避重试次数（覆盖 429 / 5xx / 超时 / 网络抖动）。 */
const GATEWAY_TEXT_RETRIES = 2

/**
 * 发一次 OpenAI 兼容 chat/completions 请求并取 assistant 文本。
 *
 * 对可重试错误（GenerationError.retryable：429 限流、5xx、超时、fetch failed 网络抖动）
 * 统一短退避、有限次重试，让一次瞬时抖动自愈而不是整集直接规则兜底；
 * 鉴权失败 / 额度不足 / 409 等不可自愈错误立即抛出，不放大调用量。
 * 429 不按服务端的 Retry-After（实测 35 秒）长等，仍走同一套短退避。
 */
async function postGatewayChat(
  credentials: GatewayTextCredentials,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<string> {
  const opts = {
    method: 'POST' as const,
    url: gatewayChatCompletionsURL(credentials.baseURL),
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${credentials.apiKey}`,
    },
    // 网关 deepseek-* 是推理模型：默认 reasoning_content 会吃掉 max_tokens，
    // 长剧本下 content 直接为空（界面报「网关文本模型返回空内容」）。
    // 关掉推理并给足输出预算，保证 JSON 结果稳定产出。
    body: { ...body, reasoning_effort: 'none' },
    timeoutMs: 120_000,
    retryTimes: 0,
    signal,
  }
  for (let attempt = 0; ; attempt += 1) {
    if (signal?.aborted === true) throw new DOMException('Aborted', 'AbortError')
    let result
    try {
      result = await requestFull(opts)
    } catch (err) {
      // 仅对可重试错误短退避重试；不可自愈错误（鉴权 / 额度不足 / 409）按原样抛出。
      // retryTimes: 0 让 requestFull 不重试，重试只在这一层做，单一真源、不会叠加放大调用量。
      const retryable = err instanceof GenerationError && err.retryable
      if (!retryable || attempt >= GATEWAY_TEXT_RETRIES) throw err
      await new Promise(resolve => setTimeout(resolve, GATEWAY_RETRY_BACKOFF_MS * (attempt + 1)))
      continue
    }
    const data = result.data as { choices?: readonly { message?: { content?: unknown } }[] }
    const content = data?.choices?.[0]?.message?.content
    if (typeof content !== 'string' || content.trim() === '') {
      throw new Error('网关文本模型返回空内容')
    }
    return content.trim()
  }
}

/**
 * 调网关文本模型，返回首条 assistant 文本；空内容或格式异常直接抛错，
 * 让上层 `callTextWithRetry` 按既有重试/报错语义处理。
 */
export async function callGatewayText(input: GatewayTextRequest): Promise<string> {
  const { credentials, model, prompt, maxTokens, system, signal } = input
  const messages: Array<{ role: string, content: string }> = []
  if (system !== undefined && system.trim() !== '') messages.push({ role: 'system', content: system })
  messages.push({ role: 'user', content: prompt })
  return postGatewayChat(credentials, { model, max_tokens: Math.max(maxTokens, 4096), messages }, signal)
}

/** 多模态文本调用入参（提示词逆向：文本段落 + 图片帧）。 */
export interface GatewayVisionRequest {
  readonly credentials: GatewayTextCredentials
  readonly model: string
  readonly parts: readonly GatewayContentPart[]
  readonly maxTokens: number
  readonly system?: string
  readonly signal?: AbortSignal
}

/** 调网关多模态模型，返回 assistant 文本。 */
export async function callGatewayVision(input: GatewayVisionRequest): Promise<string> {
  const { credentials, model, parts, maxTokens, system, signal } = input
  const messages: Array<{ role: string, content: string | readonly GatewayContentPart[] }> = []
  if (system !== undefined && system.trim() !== '') messages.push({ role: 'system', content: system })
  messages.push({ role: 'user', content: parts })
  return postGatewayChat(credentials, { model, max_tokens: Math.max(maxTokens, 4096), messages }, signal)
}
