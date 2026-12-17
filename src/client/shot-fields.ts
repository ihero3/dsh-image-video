/**
 * 客户端读回分镜时的字段兜底（入口内模块，不能引用 workbench/episodes.ts：
 * 那会生成包内共享 chunk，宿主模块表无法在入口里同步 require）。
 *
 * 与 `workbench/episodes.ts` 的 `withShotFieldFallback` 行为一致，
 * `tests/client-shot-fields.test.ts` 用对拍用例钉住两边不漂移。
 */
import type { FinalPromptSource } from '../workbench/episodes.ts'
import { inferSound, inferSpeaker, inferTrajectory } from '../workbench/shot-infer.ts'

const FALLBACKS = {
  shotSize: '中景',
  lighting: '光影统一',
  camera: '镜头运动克制，画面连贯',
} as const

const LABELS = {
  shotSize: '景别',
  lighting: '光照氛围',
  dialogue: '对白/旁白',
  sound: '音效',
  camera: '运镜',
  imagePrompt: '分镜提示词',
  videoPrompt: '视频提示词',
} as const

const hasText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== ''

/** 缺字段补默认值并合成最终提示词；已有值一律保留，完全齐全时返回原对象。 */
export function withShotFieldFallback<T extends FinalPromptSource>(shot: T): T {
  const hasFinal = hasText(shot.finalPrompt)
  const hintText = `${shot.imagePrompt ?? ''} ${shot.videoPrompt ?? ''}`
  const inferredSpeaker = inferSpeaker(shot.dialogue ?? '')
  const inferredSound = inferSound(hintText)
  const inferredTrajectory = inferTrajectory(hintText)
  if (hasText(shot.shotSize) && hasText(shot.lighting) && hasText(shot.camera) && hasFinal
    && (hasText(shot.speaker) || inferredSpeaker === undefined)
    && (hasText(shot.sound) || inferredSound === undefined)
    && (hasText(shot.trajectory) || inferredTrajectory === undefined)) {
    return shot
  }
  const filled: FinalPromptSource = {
    ...shot,
    shotSize: hasText(shot.shotSize) ? shot.shotSize : FALLBACKS.shotSize,
    lighting: hasText(shot.lighting) ? shot.lighting : FALLBACKS.lighting,
    camera: hasText(shot.camera) ? shot.camera : FALLBACKS.camera,
    ...!hasText(shot.speaker) && inferredSpeaker !== undefined ? { speaker: inferredSpeaker } : {},
    ...!hasText(shot.sound) && inferredSound !== undefined ? { sound: inferredSound } : {},
    ...!hasText(shot.trajectory) && inferredTrajectory !== undefined ? { trajectory: inferredTrajectory } : {},
  }
  const lines: string[] = []
  const append = (label: string, value: string | undefined): void => {
    const text = value?.trim() ?? ''
    if (text !== '') lines.push(`${label}：${text}`)
  }
  append(LABELS.shotSize, filled.shotSize)
  append(LABELS.lighting, filled.lighting)
  append(LABELS.dialogue, filled.dialogue)
  append(LABELS.sound, filled.sound)
  append(LABELS.camera, filled.camera)
  append(LABELS.imagePrompt, filled.imagePrompt)
  append(LABELS.videoPrompt, filled.videoPrompt)
  return { ...filled, finalPrompt: lines.join('\n') } as T
}
