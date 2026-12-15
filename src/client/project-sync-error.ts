/**
 * 云端项目同步失败的「错误码 → 文案」映射。
 *
 * 为什么需要这一层：`projects/cloud-*` 的服务端 message 是写死的中文（例如
 * 「云端项目 HTTP 403：当前角色不能提交」），宿主把它原样穿信封，EN 界面就直接
 * 显示中文。现在宿主已经把 `ProjectCloudError.code` 一起放进信封，这里按 code
 * 换本地文案；message 只在 code 认不得时兜底（比一句 "sync failed" 有信息量）。
 *
 * 两条约束（改这个文件前先看一眼）：
 * - **不许 import `../api.ts` 或任何值导入**：面板是独立 chunk，入口不允许同步
 *   require `client.api.js`（`dsh-image-video-client-async-chunk` 门禁会拒构建）。
 *   这里只吃一个字符串 code，面板自己从错误形状里取。
 * - **文案不写具体数字**：2 MB / 版本号都是服务端常量，写进 locale 会静默漂移；
 *   这里只说「超上限 / 有更新」和怎么办。
 *
 * `FORBIDDEN_ROLE` / `MISSING_FIELD` 同时被成片库使用，但这里的措辞是同步语境
 * （提交 / 成员管理），所以两张表分开，不合并。
 */
import type { WorkbenchLocaleKey } from './locales.ts'

/** 服务端 `/v1/projects` 的同步错误码 → 本地文案 key。 */
export const SYNC_ERROR_LOCALE_KEYS = {
  /** 409：远端已有新版本；正文的冲突素材另走差异面板，这里只给一句引导。 */
  SYNC_CONFLICT: 'projectSyncErrConflict',
  /** 413：syncJson 超过 2 MB。 */
  SYNC_TOO_LARGE: 'projectSyncErrTooLarge',
  /** 403：viewer 提交 / 非 owner 管成员。 */
  FORBIDDEN_ROLE: 'projectSyncErrForbidden',
  /** 404：邀请的邮箱在 www 没有对应账号。 */
  USER_NOT_FOUND: 'projectSyncErrUserNotFound',
  /** 404：项目不存在或无权限（不区分，避免泄露存在性）。 */
  PROJECT_NOT_FOUND: 'projectSyncErrProjectNotFound',
  /** 422：必填字段缺失 / baseRevision 非法。 */
  MISSING_FIELD: 'projectSyncErrMissingField',
  /** 422：字段取值不合法（名字过长 / role 不在白名单）。 */
  INVALID_FIELD: 'projectSyncErrInvalidField',
  /** 500：云端服务内部错误。 */
  INTERNAL: 'projectSyncErrInternal',
} as const satisfies Record<string, WorkbenchLocaleKey>

/** 认得的 code 给文案 key；不认得（含 undefined）返回 undefined，调用方回落到服务端 message。 */
export function syncErrorKey(code: string | undefined): WorkbenchLocaleKey | undefined {
  if (code === undefined) return undefined
  const table: Record<string, WorkbenchLocaleKey> = SYNC_ERROR_LOCALE_KEYS
  return table[code]
}
