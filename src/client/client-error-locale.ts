/**
 * 客户端自产错误（后台任务等待 / 媒体任务等待）的「错误码 → 文案」映射。
 *
 * 为什么需要这一层：`api.ts` 的 `waitBackgroundJob` 与 `media-task-wait.ts` 是
 * 非 React 模块，拿不到 `t()`——旧实现直接 throw 写死的中文（R5 体检项：
 * EN 界面在出错时刻显示中文）。参照 `project-sync-error.ts` 的成熟做法：
 * 错误带上稳定 code，message 仍写中文兜底（zh 用户零变化），UI 层（`hostErrorMessage`）
 * 先按 code 查本表翻译，认不得再回落原 message。
 *
 * 宿主静态中文报错另由 `host-error-locale.ts` 码化，`clientErrorKey` 一并查两张表，
 * 让 `hostErrorMessage` 一个入口完成全部本地化。
 *
 * 约束：只 import `locales.ts` 的**类型**，不做任何重依赖值导入——本模块会被
 * 独立 chunk 引用。
 */
import { hostErrorKey } from './host-error-locale.ts'
import type { WorkbenchLocaleKey } from './locales.ts'

export { hostErrorKey } from './host-error-locale.ts'

/** 客户端错误码 → 本地文案 key。 */
export const CLIENT_ERROR_LOCALE_KEYS = {
  /** `waitBackgroundJob`：用户显式取消（abort）后等待循环抛出。 */
  BACKGROUND_JOB_CANCELLED: 'errBackgroundJobCancelled',
  /** `waitBackgroundJob`：宿主账本里查不到这条任务（可能已被清理）。 */
  BACKGROUND_JOB_MISSING: 'errBackgroundJobMissing',
  /** `waitBackgroundJob`：宿主任务 failed 且没带 error message 时的兜底。 */
  BACKGROUND_JOB_FAILED: 'errBackgroundJobFailed',
  /** `media-task-wait.ts`：宿主账本写 cancelled。 */
  MEDIA_TASK_CANCELLED: 'errMediaTaskCancelled',
  /** `media-task-wait.ts`：账本里查不到这条媒体任务。 */
  MEDIA_TASK_MISSING: 'errMediaTaskMissing',
  /** `media-task-wait.ts`：宿主任务 failed 且没带 error message 时的兜底。 */
  MEDIA_TASK_FAILED: 'errMediaTaskFailed',
  /** `workbench-store.ts`：草稿恢复时仍处于 importing 的导入文件被标失败。 */
  DRAFT_IMPORT_INTERRUPTED: 'draftImportInterrupted',
} as const satisfies Record<string, WorkbenchLocaleKey>

/** 认得的 code 给文案 key；不认得（含 undefined）返回 undefined，调用方回落原 message。 */
export function clientErrorKey(error: unknown): WorkbenchLocaleKey | undefined {
  // 抛错统一带 `code`；草稿落库对象已有 `error` 文本，故用 `errorCode` 免得字段撞名。
  const holder = error as { code?: unknown; errorCode?: unknown } | null | undefined
  const code = holder?.code ?? holder?.errorCode
  if (typeof code !== 'string') return undefined
  const table: Record<string, WorkbenchLocaleKey> = CLIENT_ERROR_LOCALE_KEYS
  return table[code] ?? hostErrorKey(code)
}
