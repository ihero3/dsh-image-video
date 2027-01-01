/**
 * 等宿主里的一条媒体生成任务走到终态。
 *
 * 工作台现在把生成提交成 `media/generate` + `wait:false`：宿主负责排队、执行与
 * 写账本，客户端只负责观察。这个观察循环放在模块级（由队列/页面调用），
 * 页面卸载不会取消它要等的那条宿主任务——它只是停止/继续读账本。
 *
 * 不抛「服务商失败」以外的任何伪造状态：宿主账本写 failed 就抛它的 error，
 * 写 cancelled 就抛「生成已取消」，任务查不到则如实说已不存在。
 *
 * @module dsh-image-video/client/media-task-wait
 */
import type { WorkbenchApi } from './api.ts'
import type { TaskRecord } from '../workbench/records.ts'

/** 轮询间隔（毫秒）：宿主任务本身不推送，读账本足够轻。 */
export const MEDIA_TASK_POLL_MS = 600

/** 宿主账本里这条任务被显式取消；队列据此落 cancelled 而不是 failed。 */
export class MediaTaskCancelledError extends Error {
  /** 稳定错误码：UI 层按语言翻译（client-error-locale.ts），message 是中文兜底。 */
  readonly code = 'MEDIA_TASK_CANCELLED'

  constructor(message = '生成已取消') {
    super(message)
    this.name = 'MediaTaskCancelledError'
  }
}

/** 媒体任务的非取消失败（任务不存在 / 生成失败兜底）：带稳定 code 供 UI 层翻译。 */
export class MediaTaskError extends Error {
  constructor(readonly code: 'MEDIA_TASK_MISSING' | 'MEDIA_TASK_FAILED', message: string) {
    super(message)
    this.name = 'MediaTaskError'
  }
}

/** 等任务终态。 */
export async function waitForMediaTask(
  api: WorkbenchApi,
  taskId: string,
  options: { readonly intervalMs?: number } = {},
): Promise<TaskRecord> {
  const interval = options.intervalMs ?? MEDIA_TASK_POLL_MS
  for (;;) {
    const task = await api.getTask(taskId)
    if (task === undefined) throw new MediaTaskError('MEDIA_TASK_MISSING', `生成任务已不存在（${taskId}）`)
    if (task.status === 'succeeded') return task
    if (task.status === 'failed') throw task.error !== undefined
      ? new Error(task.error)
      : new MediaTaskError('MEDIA_TASK_FAILED', '生成失败')
    if (task.status === 'cancelled') throw new MediaTaskCancelledError(task.error ?? '生成已取消')
    await new Promise<void>(resolve => { setTimeout(resolve, interval) })
  }
}
