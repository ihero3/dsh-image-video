/**
 * P2-3 L2-E 的本地侧：**本地项目 → 云同步快照**，以及「上次同步基线」的落盘。
 *
 * 两条纪律：
 * 1. 快照必须由 `toSyncSlice(manifest)` 产出（`buildProjectManifest` 与导出项目包同源），
 *    这里只负责序列化与算哈希，不另写一份字段清单。
 * 2. 基线（上次拉取/提交时的完整 syncJson）可能几百 KB，**不能进 localStorage**：
 *    落到 workbench 数据目录的 `.sync/<projectId>.base.json`，与 `workbench.json` 同级。
 *    读写失败一律当"没有基线"——差异面板降级为只显示计数，但**不能拦住三选一**。
 *
 * @module dsh-image-video/workbench/project-sync-local
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { buildProjectManifest, toSyncSlice, type SyncSummary } from './package.ts'
import type { PromptLibrary } from './prompts.ts'
import { stableStringify } from './skill-pack.ts'
import type { WorkbenchStore } from './store.ts'

/** 同步快照：可直接提交给 `PUT /v1/projects/:id/sync`。 */
export interface LocalSyncSnapshot {
  readonly syncJson: string
  /** 键排序后的稳定哈希，服务端只存不校验（避免两套 canonical 漂移）。 */
  readonly contentHash: string
  readonly summary: SyncSummary
  readonly assets: number
  /** 本机找不到的素材源文件（要如实告诉用户"少的是什么"）。 */
  readonly missing: readonly string[]
}

/** 基线文件内容：一次成功提交/拉取后的完整远端快照。 */
export interface SyncBaseRecord {
  readonly revision: number
  readonly syncJson: string
  readonly contentHash: string
  readonly savedAt: string
}

/** 项目 id 会进文件名：只允许安全字符，避免 `../` 之类的路径穿越。 */
const SAFE_ID = /^[A-Za-z0-9._-]+$/

function baseFile(store: WorkbenchStore, projectId: string): string {
  if (!SAFE_ID.test(projectId)) throw new Error(`项目 id 含非法字符，不能存同步基线：${projectId}`)
  return join(store.directory, '.sync', `${projectId}.base.json`)
}

/**
 * 生成本地项目的同步快照（纯读，不写盘）。
 *
 * @param input.store - 工作台存储。
 * @param input.projectId - 本地项目 id（也是云端 `clientKey`）。
 * @param input.promptLibrary - 测试可注入；缺省用 store 同目录的提示词库。
 * @param input.now - 时钟（测试注入；不影响哈希，exportedAt 已被切片剔掉）。
 * @returns 快照（syncJson + 哈希 + 摘要 + 缺件清单）。
 */
export async function buildLocalSyncSnapshot(input: {
  store: WorkbenchStore
  projectId: string
  promptLibrary?: PromptLibrary
  now?: () => Date
}): Promise<LocalSyncSnapshot> {
  const manifest = await buildProjectManifest(input)
  const slice = toSyncSlice(manifest)
  const summary: SyncSummary = slice.summary ?? {
    projectName: manifest.project.name,
    assets: manifest.assets.length,
    timelines: manifest.timelines.length,
    workflows: manifest.workflows.length,
    totalDurationMs: 0,
    missing: manifest.missing.length,
    pluginVersion: '',
  }
  return {
    // 存盘/传输用带缩进的 JSON（人能读、差异好定位）；哈希走键排序序列化，与缩进无关。
    syncJson: `${JSON.stringify(slice, null, 2)}\n`,
    contentHash: createHash('sha256').update(stableStringify(slice)).digest('hex'),
    summary,
    assets: slice.assets.length,
    missing: manifest.missing,
  }
}

/**
 * 读上次同步基线。
 *
 * 文件不存在、JSON 坏了、字段不认识 → 一律 `undefined`：调用方要按"本机没有基线"
 * 降级（只显示 summary 计数），不能把它当成"远端的版本是 0"。
 */
export async function readSyncBase(store: WorkbenchStore, projectId: string): Promise<SyncBaseRecord | undefined> {
  const raw = await readFile(baseFile(store, projectId), 'utf8').catch(() => undefined)
  if (raw === undefined) return undefined
  try {
    const parsed = JSON.parse(raw) as Partial<SyncBaseRecord>
    if (typeof parsed.revision !== 'number' || !Number.isInteger(parsed.revision) || parsed.revision < 0) return undefined
    if (typeof parsed.syncJson !== 'string') return undefined
    return {
      revision: parsed.revision,
      syncJson: parsed.syncJson,
      contentHash: typeof parsed.contentHash === 'string' ? parsed.contentHash : '',
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
    }
  } catch {
    return undefined
  }
}

/**
 * 落一次同步基线（提交或拉取成功后调用）。
 *
 * 先写 `.tmp` 再 rename：基线被写到一半就崩溃时，宁可下次读到旧基线，
 * 也不要让半截 JSON 变成"本机有基线但解析不了"。
 */
export async function writeSyncBase(
  store: WorkbenchStore,
  projectId: string,
  record: SyncBaseRecord,
): Promise<void> {
  const file = baseFile(store, projectId)
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`, 'utf8')
  await rename(temporary, file)
}
