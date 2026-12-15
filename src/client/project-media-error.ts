/**
 * 云端成片上传 / 删除失败的「错误码 → 文案」映射。
 *
 * 为什么需要这一层：宿主 `projects/cloud-media-upload` / `cloud-media-delete` 失败时把服务端的
 * `code` + `message` 一并穿过信封（`WorkbenchEndpointError`），但 message 是
 * **服务端写死的中文**——EN 界面直接显示就是「Cloud deliverables：这个账号的云端
 * 成片已用 20.0 GB…」。所以按 code 换成本地文案，message 只在 code 未知时兜底。
 *
 * 两条约束（改这个文件前先看一眼）：
 * - **不许 import `../api.ts` 或任何值导入**：面板是独立 chunk，
 *   入口不允许同步 require `client.api.js`（`dsh-image-video-client-async-chunk`
 *   门禁会拒构建）。这里只吃一个字符串 code，面板自己从错误形状里取。
 * - **文案不写具体数字**：20 GiB / 1 GB 都是服务端常量（`domain.MaxProjectMediaAccountBytes`
 *   / `MaxProjectMediaBytes`），写进 locale 会静默漂移；这里只说「满了 / 超上限」和怎么办。
 *   要数字就得让服务端把 used/limit 放进 details，那是另一件事（见 §8.1「未做」）。
 *
 * `MEDIA_TOO_LARGE` 有两个来源：插件侧本地预检（`project-media-upload.ts` 拿
 * `stat` 大小比自己那半）与服务端确认回执，code 相同，文案也共享。
 */
import type { WorkbenchLocaleKey } from './locales.ts'

/** 服务端 / 插件侧的成片错误码 → 本地文案 key。 */
export const MEDIA_ERROR_LOCALE_KEYS = {
  /** 413：账号级配额（20 GiB）已满，两处判定（申请预检 / 确认复判）都回这个。 */
  MEDIA_QUOTA_EXCEEDED: 'projectMediaErrQuota',
  /** 413：单文件超过 1 GB。 */
  MEDIA_TOO_LARGE: 'projectMediaErrTooLarge',
  /** 422：扩展名不在该 kind 白名单（网页播放器放不了）。 */
  MEDIA_BAD_NAME: 'projectMediaErrBadName',
  /** 409：签了直传地址但对象不在桶里（PUT 没完成 / 网络断了）。 */
  MEDIA_NOT_UPLOADED: 'projectMediaErrNotUploaded',
  /** 503：对象存储未配置或不可用。 */
  MEDIA_STORAGE_UNAVAILABLE: 'projectMediaErrStorageUnavailable',
  /**
   * 404：成片行 / 项目不在了。删除路径上最常见（网页端先删掉了同一个文件），
   * 也出现在「项目已被移除」——所以文案只说「找不到」并给出两个可能，不猜是哪个。
   */
  NOT_FOUND: 'projectMediaErrNotFound',
  /** 403：viewer 不能删（上传本来就只放 owner/editor，所以这条基本只走删除路径）。 */
  FORBIDDEN_ROLE: 'projectMediaErrForbidden',
} as const satisfies Record<string, WorkbenchLocaleKey>

/** 认得的 code 给文案 key；不认得（含 undefined）返回 undefined，调用方回落到服务端 message。 */
export function mediaErrorKey(code: string | undefined): WorkbenchLocaleKey | undefined {
  if (code === undefined) return undefined
  const table: Record<string, WorkbenchLocaleKey> = MEDIA_ERROR_LOCALE_KEYS
  return table[code]
}
