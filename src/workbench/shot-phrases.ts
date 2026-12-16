/**
 * 分镜短语预设（P2，见体检报告 13.1 / 13.2）。
 *
 * 两个结论决定了本模块的形态：
 * - **不做** 3×3 拖拽九宫格——生成模型不消费坐标，格子给的是「精确控制」的错觉；
 *   保留一个短文本 `blocking` 字段，把位置 / 朝向 / 角色关系写成自然语言进提示词；
 * - **不做** 焦距 / 光圈 / 胶片后缀的显式字段——模型吃自然语言，字段只是假精确；
 *   改成「镜头语言短语」，点一下把 35mm 浅景深、f/1.8、胶片颗粒这类词插进对应字段。
 *
 * 本模块只做纯函数与常量：预设是**稳定 id + 中文短语**，点击只往文本里追加，
 * 不绑定坐标、不弹画布。
 *
 * @module dsh-image-video/workbench/shot-phrases
 */

/** 一条短语：`text` 直接插进分镜的对应字段。 */
export interface PhrasePreset {
  /** 稳定 id：界面只认它，文案改了不影响已存数据。 */
  readonly id: string
  /** 插进字段的中文短语（送模型的是创作文本，不跟随界面语言）。 */
  readonly text: string
}

/** 站位短语：双人对峙、正反打、前后景、合围、高低差、背对背。 */
export const BLOCKING_PRESETS: readonly PhrasePreset[] = [
  { id: 'confrontation', text: '双人对峙，正侧面，相距一步' },
  { id: 'shot-reverse', text: '正反打：过肩拍对方，视线相接' },
  { id: 'foreground', text: '前后景：主角近景在前，对手虚化在后' },
  { id: 'surround', text: '合围：三人呈三角围住主角，主角居中' },
  { id: 'height-gap', text: '高低差：一人坐一人站，俯仰对视' },
  { id: 'back-to-back', text: '背对背，同一水平线，各自朝外' },
] as const

/** 机位角度短语：平视 / 俯拍 / 仰拍 / 过肩等，插进 `angle`（机位角度）字段。 */
export const ANGLE_PRESETS: readonly PhrasePreset[] = [
  { id: 'eye-level', text: '平视，视线与角色等高' },
  { id: 'high-angle', text: '俯拍，机位略高于角色，压出弱势' },
  { id: 'low-angle', text: '仰拍，机位低于角色，强化气场' },
  { id: 'over-shoulder', text: '过肩机位，前景是角色肩背' },
  { id: 'bird-eye', text: '鸟瞰俯视，交代空间关系' },
  { id: 'dutch-angle', text: '轻微倾斜构图，制造不安' },
] as const

/** 镜头语言短语：焦段 / 光圈 / 质感，插进 `camera`（运镜）字段。 */
export const LENS_LANGUAGE_PRESETS: readonly PhrasePreset[] = [
  { id: '35mm-shallow', text: '35mm 焦段，浅景深，背景柔和虚化' },
  { id: '50mm-portrait', text: '50mm 人像焦段，自然透视，主体略偏右' },
  { id: 'aperture-wide', text: 'f/1.8 大光圈，焦点落在眼睛' },
  { id: '85mm-tele', text: '85mm 长焦，压缩背景，人物与背景分离' },
  { id: 'film-grain', text: '胶片颗粒，低对比，轻微高光溢光' },
  { id: 'handheld', text: '手持轻微晃动，纪实感，跟随主体' },
] as const

/** 字段与提示词里的统一标签（与 `GENERATED_FINAL_PROMPT_LABELS.blocking` 同字）。 */
export const BLOCKING_LABEL = '站位'

/**
 * 把一条短语追加到现有文本后面。
 *
 * 已经有同一句时不重复插（连点两下不该出现两遍）；空串直接返回短语本身。
 * @param current - 当前字段文本。
 * @param text - 要插入的短语。
 * @returns 追加后的文本。
 */
export function appendPhrase(current: string, text: string): string {
  const base = current.trim()
  const addition = text.trim()
  if (addition === '') return base
  if (base === '' || base.includes(addition)) return base === '' ? addition : base
  return `${base}；${addition}`
}

/**
 * 从字段文本里移除一条短语（chip 再点一次取消选中）。
 *
 * 先在「；」分隔的片段里精确移除；若短语被用户手动编辑过、嵌在长句里，
 * 退化为子串删除并收掉残留的分号。找不到时原样返回。
 * @param current - 当前字段文本。
 * @param text - 要移除的短语。
 * @returns 移除后的文本。
 */
export function removePhrase(current: string, text: string): string {
  const base = current.trim()
  const target = text.trim()
  if (base === '' || target === '') return base
  const parts = base.split('；').map(part => part.trim()).filter(part => part !== '')
  const kept = parts.filter(part => part !== target)
  if (kept.length !== parts.length) return kept.join('；')
  if (!base.includes(target)) return base
  return base
    .replace(target, '')
    .replace(/；{2,}/g, '；')
    .replace(/^；+|；+$/g, '')
    .trim()
}

/**
 * 点选短语的开关：已含该短语则移除，否则追加（支持多选，彼此不互斥）。
 * @param current - 当前字段文本。
 * @param text - 被点击的短语。
 * @returns 切换后的文本。
 */
export function togglePhrase(current: string, text: string): string {
  const base = current.trim()
  const target = text.trim()
  if (target !== '' && base.includes(target)) return removePhrase(base, target)
  return appendPhrase(base, target)
}

/**
 * 把站位拼成送模型的一行；没有站位时返回空串（老镜头提示词逐字节不变）。
 * @param blocking - 镜头站位文本。
 * @returns `站位：...` 或空串。
 */
export function blockingLine(blocking: string | undefined): string {
  const text = blocking?.trim() ?? ''
  return text === '' ? '' : `${BLOCKING_LABEL}：${text}`
}
