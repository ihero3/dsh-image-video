/**
 * 对话式编排入口的**确定性**意图解析（`P0-2`）。
 *
 * 只从用户明确写出的词里取参数：比例、模式、总时长、镜数、每镜时长。模型、尺寸、参考片
 * 一律不猜——猜错就是真金白银的调用。解析结果交给用户确认后才送 `compose`/`run`。
 *
 * 口径：
 * - 「30 秒成片」是**总时长**，会按镜数均摊成每镜时长（镜数来自用户指定或剧本句数）；
 *   均摊后收敛到 1–30 秒（上游视频模型硬上限），并在 notes 里说清楚，不静默改数。
 * - 剧本句数只是估算镜数的默认口径，用户可以在确认卡里改。
 */
import { MAX_SHOT_DURATION, MIN_SHOT_DURATION, type PipelineMode, type PipelineOptions } from './pipeline.ts'

/** 解析结果：可直接铺到确认卡上的参数 + 人话说明。 */
export interface PipelineIntent {
  readonly options: PipelineOptions
  /** 从原话里识别到的点，逐条展示让用户核对。 */
  readonly recognized: readonly string[]
  /** 没有自动推断的事项（模型 / 参考片 / 收敛说明），确保用户知道边界。 */
  readonly notes: readonly string[]
}

/** 比例识别表：先长后短，避免 `9:16` 被 `1:1` 抢走。 */
const RATIO_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/(9\s*[:：]\s*16|竖屏|竖版)/i, '9:16'],
  [/(16\s*[:：]\s*9|横屏|横版)/i, '16:9'],
  [/(3\s*[:：]\s*4)/i, '3:4'],
  [/(4\s*[:：]\s*3)/i, '4:3'],
  [/(1\s*[:：]\s*1|方形|正方)/i, '1:1'],
]

/** 模式识别表：显式说法优先，`复刻` 归到视频生视频。 */
const MODE_PATTERNS: readonly (readonly [RegExp, PipelineMode, string])[] = [
  [/(图生视频|图片?生成视频|首帧图)/i, 'image-to-video', '图生视频'],
  [/(文生视频|文字生成视频|直接生成视频)/i, 'text-to-video', '文生视频'],
  [/(视频生视频|复刻|参考视频)/i, 'video-to-video', '视频生视频（复刻）'],
]

/** 数剧本句子：空行与常见句末标点都算分隔，用于「30 秒成片」的镜数估算。 */
export function estimateShotCount(script: string): number {
  return script.split(/[。！？!?；;]+|\n+/).map(part => part.trim()).filter(part => part !== '').length
}

function clampDuration(seconds: number): number {
  return Math.min(MAX_SHOT_DURATION, Math.max(MIN_SHOT_DURATION, Math.round(seconds)))
}

/**
 * 把一句话解析成编排选项。
 * @param request - 用户原话（如「把这段剧本做成 30 秒竖屏成片」）。
 * @param script - 可选剧本正文，仅在需要按总时长均摊时用来估算镜数。
 */
export function parsePipelineIntent(request: string, script = ''): PipelineIntent {
  const text = request.trim()
  const options: Record<string, unknown> = {}
  const recognized: string[] = []
  const notes: string[] = []

  for (const [pattern, ratio] of RATIO_PATTERNS) {
    if (!pattern.test(text)) continue
    options.ratio = ratio
    recognized.push(`比例 ${ratio}`)
    break
  }
  for (const [pattern, mode, label] of MODE_PATTERNS) {
    if (!pattern.test(text)) continue
    options.mode = mode
    recognized.push(`模式 ${label}`)
    break
  }

  // 「每镜/单镜 N 秒」优先于「N 秒成片」：前者已经是每镜时长，不再均摊
  const perShot = text.match(/(?:每镜|每个镜头|单镜|每镜头)\s*(\d{1,2})\s*(?:秒|s\b)/i)
    ?? text.match(/(\d{1,2})\s*(?:秒|s\b)\s*(?:每镜|每个镜头|单镜)/i)
  const whole = text.match(/(\d{1,3})\s*(?:秒|s\b)\s*(?:的)?\s*(?:成片|视频|片长|短片|片子|时长)?/i)
  const shotCount = text.match(/(\d{1,2})\s*(?:个镜|个镜头|镜|分镜|shots?\b)/i)
  let shots: number | undefined
  if (shotCount !== null) {
    shots = Math.max(1, Math.min(60, Number(shotCount[1])))
    options.shots = shots
    recognized.push(`${shots} 个镜头`)
  }

  if (perShot !== null) {
    const requested = Number(perShot[1])
    const duration = clampDuration(requested)
    options.duration = duration
    recognized.push(`每镜 ${duration} 秒`)
    if (duration !== requested) notes.push(`每镜 ${requested} 秒超出 1–30 秒，已收敛为 ${duration} 秒`)
  } else if (whole !== null && /成片|视频|片长|短片|片子|时长/.test(text)) {
    const total = Number(whole[1])
    const count = shots ?? (script === '' ? undefined : estimateShotCount(script))
    if (count !== undefined && count > 0) {
      const averaged = clampDuration(total / count)
      options.duration = averaged
      recognized.push(`总时长 ${total} 秒 ÷ ${count} 镜 = 每镜 ${averaged} 秒`)
      if (averaged * count !== total) {
        notes.push(`均摊后总时长约 ${averaged * count} 秒（单镜受 1–30 秒限制）；可在确认卡里改镜数或时长`)
      }
      if (shots === undefined) notes.push(`镜数按剧本 ${count} 句估算，确认卡里可改`)
    } else {
      notes.push(`识别到总时长 ${total} 秒，但没有镜数也没有剧本，未自动折算每镜时长`)
    }
  }

  if (Object.keys(options).length === 0) {
    notes.push('没有识别到明确参数，将按宿主默认值编排')
  }
  notes.push('模型与参考视频不从自然语言推断，请在编排卡里显式选择')
  return { options: options as PipelineOptions, recognized, notes }
}

/**
 * 预估付费调用次数：只按确定的编排规则算，不估价格（价格随服务商变化）。
 * `image-to-video` 每镜一次生图 + 一次生视频；其余模式每镜一次生视频。
 */
export function estimatePipelineBudget(
  mode: PipelineMode | undefined, shotCount: number,
): { readonly imageCalls: number; readonly videoCalls: number; readonly totalCalls: number } {
  const images = (mode ?? 'image-to-video') === 'image-to-video' ? Math.max(0, shotCount) : 0
  const videos = Math.max(0, shotCount)
  return { imageCalls: images, videoCalls: videos, totalCalls: images + videos }
}
