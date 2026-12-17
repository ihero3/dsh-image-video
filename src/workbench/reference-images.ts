/**
 * 参考图的统一标号口径。
 *
 * 插件里所有「按序参考图」都从 1 开始编号：第 1 张是「参考图1」，第 2 张是
 * 「参考图2」……界面徽标、提示词上下文和后续技能都复用这一份方法，避免某个
 * 入口写「底图」、另一个入口写「ref」而各说各话。
 *
 * @module dsh-image-video/workbench/reference-images
 */

/** 参考图标号前缀（提示词、界面可见文案共用同一词根）。 */
export const REFERENCE_IMAGE_LABEL_PREFIX = '参考图'

/**
 * 把 0 基下标转成用户可见的 1 基编号。
 * @param index - 参考图在有序列表里的 0 基下标。
 * @returns 1 基编号；非法下标退回 1。
 */
export function referenceImageNumber(index: number): number {
  return Number.isFinite(index) ? Math.max(0, Math.floor(index)) + 1 : 1
}

/**
 * 单张参考图的统一标号。
 * @param index - 参考图在有序列表里的 0 基下标。
 * @returns 形如 `参考图1` 的标号。
 */
export function referenceImageLabel(index: number): string {
  return `${REFERENCE_IMAGE_LABEL_PREFIX}${referenceImageNumber(index)}`
}

/**
 * 一组参考图的标号列表。
 * @param count - 参考图张数。
 * @returns 按顺序排列的标号，例如 `['参考图1', '参考图2']`。
 */
export function referenceImagePromptLabels(count: number): string[] {
  const safe = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0
  return Array.from({ length: safe }, (_, index) => referenceImageLabel(index))
}

/**
 * 一组参考图标号的展示文本。
 * @param count - 参考图张数。
 * @returns 用顿号连接的结果，例如 `参考图1、参考图2`；0 张时为空串。
 */
export function referenceImagePromptLabelList(count: number): string {
  return referenceImagePromptLabels(count).join('、')
}
