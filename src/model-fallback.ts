/**
 * 模型额度兜底候选：默认 / 所选模型上游额度耗尽或模型不可用时，
 * 按「同服务商、同生成类型、能力兼容」的顺序列出可自动切换的备选模型。
 *
 * 约定：
 * - 视频仍固定由 threevideo 提交（项目约定不改），这里只换同一服务商下的视频模型；
 * - 图片先换同服务商下的图片模型，换完再交给工具层的候选服务商序列；
 * - 必须带参考视频 / 多关键帧 / 首帧能力的请求，只列出支持这些能力的模型，
 *   避免为了兜底而提交一个注定 400 或语义不符的模型；
 * - 用户在调用参数里显式指定的模型也算「已尝试」，不会再次进入本列表。
 *
 * @module dsh-image-video/model-fallback
 */

import type { Provider } from './config.ts'
import { MODEL_CARDS, providerModelKind, type ModelCapabilityCard } from './media/model-catalog.ts'
import {
  MULTI_FRAME_CAPABLE_MODELS, REFERENCE_VIDEO_CAPABLE_MODELS, VIDEO_MODEL_RESOLUTIONS,
} from './runtime-defaults.ts'
import { isDefinitelyNoTaskError, isModelNotAcceptedError, isQuotaExhaustedError } from './http-client.ts'

/** 生成类型。 */
export type FallbackKind = 'image' | 'video'

/** 一次兜底查询的请求上下文。 */
export interface FallbackModelRequest {
  /** 生成类型。 */
  readonly kind: FallbackKind
  /** 当前提交的服务商。 */
  readonly provider: Provider
  /** 已经尝试过的模型；undefined 表示适配器将使用服务商内置默认（由调用方先解析成具体模型）。 */
  readonly tried?: string
  /** 图片：是否带参考图（图生图）。 */
  readonly hasReferenceImage?: boolean
  /** 视频：是否带首帧图片（image 字段）。 */
  readonly hasImage?: boolean
  /** 视频：是否带 media 素材序列（多关键帧 / 参考图 / 首尾帧）。 */
  readonly hasMedia?: boolean
  /** 视频：是否带参考视频（编辑 / 续写）。 */
  readonly hasReferenceVideo?: boolean
  /** 视频：本次请求的宽高比（media 存在时代码不传比例，传 undefined）。 */
  readonly aspectRatio?: string
  /** 视频：本次请求的分辨率档位。 */
  readonly resolution?: string
  /** 视频：本次请求的时长（秒；-1 表示沿用参考视频时长）。 */
  readonly duration?: number
}

/** 各服务商已知的图片模型顺序（文生图 / 带参考图的图生图）。 */
const IMAGE_MODELS_BY_PROVIDER: Readonly<Record<Provider, {
  readonly text: readonly string[]
  readonly reference: readonly string[]
}>> = {
  threevideo: {
    text: ['qwen-image-3.0', 'minimax-image-01'],
    reference: ['qwen-image-3.0-pro', 'qwen-image-3.0', 'minimax-image-01'],
  },
  wanx: {
    text: ['wanx2.1-t2i-turbo'],
    reference: ['wanx2.1-imageedit'],
  },
  minimax: {
    text: ['image-01'],
    reference: ['image-01'],
  },
  seedance: {
    text: ['doubao-seedream-3-0-t2i-250415'],
    reference: ['doubao-seedream-4-0-250828'],
  },
}

/** 各服务商已知的视频模型顺序（三个聚合器模型按通用程度排序）。 */
const VIDEO_MODELS_BY_PROVIDER: Readonly<Record<Provider, readonly string[]>> = {
  threevideo: [
    'happywan',
    'wan3.0-video',
    'minimax-h3',
    'MiniMax-H3-Highspeed',
    'MiniMax-H3',
  ],
  wanx: ['wan2.2-i2v-plus'],
  minimax: ['MiniMax-Hailuo-02'],
  seedance: ['doubao-seedance-1-0-pro-250428'],
}

/** 归一化模型 id：大小写与分隔符差异不视为不同模型（能力查询口径）。 */
function compactModelId(id: string): string {
  return id.trim().toLowerCase().replace(/[^a-z0-9]+/gu, '')
}

/** 按模型 id 找能力卡；`MiniMax-H3` 与 `minimax-h3` 视为同一能力卡。 */
function cardForModel(model: string): ModelCapabilityCard | undefined {
  const key = compactModelId(model)
  return MODEL_CARDS.find(card => compactModelId(card.id) === key)
}

/** 是否满足视频请求的能力约束。 */
function supportsVideoRequest(model: string, request: FallbackModelRequest): boolean {
  const card = cardForModel(model)
  if (request.hasReferenceVideo === true) {
    if (card !== undefined) {
      if (!card.features.referenceVideo.supported) return false
    } else if (!REFERENCE_VIDEO_CAPABLE_MODELS.some(item => compactModelId(item) === compactModelId(model))) {
      return false
    }
  } else if (request.hasMedia === true) {
    if (!MULTI_FRAME_CAPABLE_MODELS.some(item => compactModelId(item) === compactModelId(model))) return false
  } else if (request.hasImage === true) {
    if (card === undefined || !card.features.imageToVideo) return false
  }

  const resolution = request.resolution?.trim()
  if (resolution !== undefined && resolution !== '') {
    const resolutions = card?.resolutions ?? VIDEO_MODEL_RESOLUTIONS[model]
    if (resolutions === undefined || !resolutions.includes(resolution)) return false
  }

  // media 存在时工具不传宽高比（由素材决定构图），因此不做比例过滤。
  const aspectRatio = request.aspectRatio?.trim()
  if (aspectRatio !== undefined && aspectRatio !== '' && request.hasMedia !== true) {
    if (card !== undefined && !card.aspectRatios.includes(aspectRatio)) return false
  }

  if (request.duration !== undefined && request.duration > 0 && card?.duration !== undefined) {
    if (card.duration.customizable) {
      if (request.duration < card.duration.minSec || request.duration > card.duration.maxSec) return false
    }
  }
  return true
}

/** 不支持自定义时长的模型（适配器会丢弃 duration）排在支持的后边。 */
function dropsDuration(model: string): number {
  return cardForModel(model)?.duration?.customizable === false ? 1 : 0
}

/**
 * 判定一次提交失败是否可以安全地换下一个模型。
 *
 * - 模型不被接受：沿用既有判定（含 503 无可用渠道、403 未开通等，均未创建任务）；
 * - 额度不足：只在服务端明确返回 4xx（402/429 或带余额不足文案的 400/403）时视为
 *   「未创建任务」，才允许换模型；状态未知（超时/断连/5xx）一律不换，避免重复扣费。
 * @param err - 提交抛出的错误。
 * @returns 是否允许换下一个候选模型。
 */
export function canTryNextModel(err: unknown): boolean {
  if (isModelNotAcceptedError(err)) return true
  return isQuotaExhaustedError(err) && isDefinitelyNoTaskError(err)
}

/**
 * 给出失败原因的简短中文标签，用于回退说明。
 * @param err - 提交抛出的错误。
 * @returns 原因标签。
 */
export function fallbackReasonLabel(err: unknown): string {
  if (isQuotaExhaustedError(err)) return '上游额度不足'
  if (isModelNotAcceptedError(err)) return '模型不被当前服务商接受'
  return '提交失败'
}

/**
 * 截断错误原文，避免把整段上游报文塞进 notes。
 * @param err - 错误。
 * @param limit - 最长字符数。
 * @returns 一行摘要。
 */
export function fallbackErrorSummary(err: unknown, limit = 160): string {
  const text = err instanceof Error ? err.message : String(err)
  const oneLine = text.replace(/\s+/gu, ' ').trim()
  return oneLine.length <= limit ? oneLine : `${oneLine.slice(0, limit)}…`
}

/**
 * 列出可以自动切换的备选模型（按优先顺序，已排除本次已尝试的模型）。
 *
 * 返回的是「同服务商同类型」的模型；工具层在同一个服务商里按此顺序提交，
 * 全部失败后才视情况切到下一个候选服务商（图片链路）。
 * @param request - 当前请求上下文。
 * @returns 备选模型 id 列表；没有兼容备选时为空数组。
 */
export function fallbackModelCandidates(request: FallbackModelRequest): readonly string[] {
  const triedKey = request.tried === undefined ? undefined : compactModelId(request.tried)
  const configured = request.kind === 'image'
    ? (request.hasReferenceImage === true
        ? IMAGE_MODELS_BY_PROVIDER[request.provider].reference
        : IMAGE_MODELS_BY_PROVIDER[request.provider].text)
    : VIDEO_MODELS_BY_PROVIDER[request.provider]

  const seen = new Set<string>()
  const candidates: string[] = []
  for (const model of configured) {
    const key = compactModelId(model)
    if (key === '' || seen.has(key) || key === triedKey) continue
    if (request.kind === 'image' && providerModelKind(model) !== 'image') continue
    if (request.kind === 'video' && !supportsVideoRequest(model, request)) continue
    seen.add(key)
    candidates.push(model)
  }
  if (request.kind === 'video') {
    // 稳定排序：支持自定义时长的模型优先，丢弃时长的模型放最后。
    return candidates
      .map((model, index) => ({ model, index, penalty: dropsDuration(model) }))
      .sort((left, right) => left.penalty - right.penalty || left.index - right.index)
      .map(entry => entry.model)
  }
  return candidates
}
