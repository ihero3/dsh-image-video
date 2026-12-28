/**
 * 发布记录独立账本（`P2-5`）：`publishes.json`。
 *
 * 与 `exports.json`（单次导出历史）和 `workbench.json`（项目/审片评论）同级隔离：
 * 发布记录含本机绝对路径与编排快照，**不进 timeline.json、不进项目包**，
 * 避免跨机路径失效。写用 tmp+rename 原子替换；读坏时回空并保留原文件。
 *
 * @module dsh-image-video/workbench/publish-ledger
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { PublishRecord } from './publish-desk.ts'

/** 账本最多保留多少条记录。 */
export const MAX_PUBLISH_RECORDS = 200

interface LedgerFile {
  readonly version: 1
  readonly records: readonly PublishRecord[]
}

/**
 * 按项目（可选）读取发布记录，新的在前；文件损坏时返回空数组而不是炸掉面板。
 * @param directory - 账本所在目录（workbench 数据目录）。
 * @param projectId - 可选项目过滤。
 * @returns 记录列表。
 */
export async function readPublishRecords(directory: string, projectId?: string): Promise<PublishRecord[]> {
  try {
    const parsed = JSON.parse(await readFile(join(directory, 'publishes.json'), 'utf8')) as Partial<LedgerFile>
    if (!Array.isArray(parsed.records)) return []
    const records = parsed.records.filter((entry): entry is PublishRecord =>
      typeof entry === 'object' && entry !== null
      && typeof (entry as PublishRecord).id === 'string'
      && typeof (entry as PublishRecord).projectId === 'string'
      && typeof (entry as PublishRecord).timelineId === 'string')
    const filtered = projectId === undefined || projectId === ''
      ? records
      : records.filter(entry => entry.projectId === projectId)
    return [...filtered].sort((left, right) => right.createdAt.localeCompare(left.createdAt)).slice(0, MAX_PUBLISH_RECORDS)
  } catch {
    return []
  }
}

/**
 * 整份覆盖写回记录（宿主端按 recordId 串行调用，避免并发写丢步）。
 * @param directory - 账本所在目录。
 * @param record - 更新后的记录。
 * @returns 写回后的记录。
 */
export async function savePublishRecord(directory: string, record: PublishRecord): Promise<PublishRecord> {
  const file = join(directory, 'publishes.json')
  const records = await readPublishRecords(directory)
  const index = records.findIndex(entry => entry.id === record.id)
  const next = index === -1
    ? [record, ...records]
    : records.map(entry => entry.id === record.id ? record : entry)
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}-${String(Math.random()).slice(2, 8)}`
  await writeFile(temp, `${JSON.stringify({ version: 1, records: next.slice(0, MAX_PUBLISH_RECORDS) }, null, 2)}\n`, 'utf8')
  await rename(temp, file)
  return record
}

/**
 * 删除一条发布记录（只删账本行，不动产物文件）。
 * @param directory - 账本所在目录。
 * @param recordId - 记录 id。
 * @returns 是否删掉了记录。
 */
export async function removePublishRecord(directory: string, recordId: string): Promise<boolean> {
  const file = join(directory, 'publishes.json')
  const records = await readPublishRecords(directory)
  const kept = records.filter(entry => entry.id !== recordId)
  if (kept.length === records.length) return false
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}-${String(Math.random()).slice(2, 8)}`
  await writeFile(temp, `${JSON.stringify({ version: 1, records: kept }, null, 2)}\n`, 'utf8')
  await rename(temp, file)
  return true
}
