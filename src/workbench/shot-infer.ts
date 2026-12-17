/**
 * 分镜字段的确定性推断（说话人 / 音效 / 走位）。
 *
 * 单独成模块是因为客户端与数据层都要用：两边各自做最终提示词合成（标签本地化不同），
 * 但推断口径必须一致，否则同一镜头在两边显示不同字段。
 * 本模块只依赖纯字符串判断，不碰文件系统、不 import 大模块，客户端可安全同步引入。
 *
 * @module dsh-image-video/workbench/shot-infer
 */

/**
 * 从台词文本里认领说话人："林夏：你终于来了" / "旁白：雨夜" 这类显式前缀。
 * 只认行首、长度 ≤12 的名字，避免把台词首词误当人名；没有前缀就返回 undefined。
 */
export function inferSpeaker(dialogue: string): string | undefined {
  const match = /^\s*([^\s:：，。,.]{1,12})\s*[：:]\s*\S/u.exec(dialogue)
  return match?.[1]?.trim() || undefined
}

/** 环境音兜底：只在提示词里出现明确环境词时给，绝不凭空编造。 */
export function inferSound(text: string): string | undefined {
  if (/雨/u.test(text)) return '雨声'
  if (/雪/u.test(text)) return '风雪声'
  if (/夜|月/u.test(text)) return '夜色环境音'
  if (/火|烛|灯/u.test(text)) return '火焰噼啪声'
  if (/风/u.test(text)) return '风声'
  return undefined
}

/** 走位兜底：只在提示词里出现明确动作词时给轨迹初值，用户可再改。 */
export function inferTrajectory(text: string): string | undefined {
  const moves = ['走向', '走向前', '退到', '退后', '转身', '起身', '离开', '走近', '奔向', '追去']
  const found = moves.find(move => text.includes(move))
  return found === undefined ? undefined : `镜头内${found}`
}
