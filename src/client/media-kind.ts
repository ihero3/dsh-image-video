/**
 * 预览媒体类型的唯一归一化入口（2026-12-02）。
 *
 * 之前「预览里的 mp4 不能播放」反复出现，是因为每个入口各自判断类型，
 * 有的入口又优先相信素材记录里的 kind。记录写错一次，mp4 就会被塞进 <img>。
 * 现在统一按**文件扩展名优先**：扩展名是文件本身的事实，记录只是兜底。
 */
import type { MediaKind } from '../workbench/records.ts'

const VIDEO_EXTENSION = /\.(mp4|webm|mov|m4v|mkv)$/i
const AUDIO_EXTENSION = /\.(wav|mp3|m4a|aac|flac|ogg|oga)$/i

/**
 * 按路径推断预览类型；扩展名认不出来时回落调用方给的 kind。
 * @param path - 素材/资源/产物路径，允许带目录和 Windows 分隔符。
 * @param fallback - 记录里的 kind（可能写错，所以只作兜底）。
 */
export function mediaKindForPreview(path: string | undefined, fallback: MediaKind): MediaKind {
  if (path === undefined) return fallback
  if (VIDEO_EXTENSION.test(path)) return 'video'
  if (AUDIO_EXTENSION.test(path)) return 'audio'
  return fallback
}
