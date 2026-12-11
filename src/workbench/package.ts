/**
 * 项目包导出（`T8-1`）。
 *
 * 包格式（**目录形态**，避免为一期引入 zip 依赖）：
 * ```
 * <targetDir>/
 *   manifest.json      # 格式版本 + 项目/资源/时间轴/工作流/任务 + 每个文件的 sha256
 *   files/<资产文件>   # 按 asset id 前缀命名，避免同名互相盖掉
 * ```
 * 三条纪律：① 清单里带**包格式版本**，将来升级能判断兼容；② 每个复制的文件都记
 * **sha256 与字节数**，导入侧能校验；③ 源文件已经丢了就**如实记进 `missing`**，
 * 不假装导出成功。
 */
import { PLUGIN_VERSION } from '../version.ts'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { WorkbenchStore } from './store.ts'
import type { ExportPresetRecord, ResourceUsageRecord, AssetRecord, ResourceRecord, TaskRecord } from './records.ts'
import type { TimelineRecord } from './timeline.ts'
import type { WorkflowRecord } from './workflow.ts'
import { DEFAULT_PROMPT_CATEGORY, DEFAULT_PROMPTS, PromptLibrary, type PromptRecord } from './prompts.ts'
import { safeName } from './file-names.ts'

/** 当前包格式版本。 */
export const PACKAGE_FORMAT_VERSION = 3

/**
 * 摘掉对象上的若干键，不改原对象。
 * `toSyncSlice` 用它保证「切片字段 = manifest 字段减去本地字段」——
 * 以后 manifest 加字段会自动流进切片，不需要再改一份字段清单。
 */
function withoutKeys<T extends object, K extends keyof T>(source: T, keys: readonly K[]): Omit<T, K> {
  const copy: Record<string, unknown> = { ...(source as Record<string, unknown>) }
  for (const key of keys) delete copy[key as string]
  return copy as Omit<T, K>
}

/** 清单里的一条资产（文件已复制进 `files/` 时带校验和）。 */
export interface PackageAssetEntry {
  readonly id: string
  readonly kind: AssetRecord['kind']
  /** 包内相对路径（`files/…`）；源文件缺失时为 `undefined`。 */
  readonly file?: string
  readonly bytes: number
  readonly sha256?: string
  /** 导出时的原始绝对路径，仅作线索（导入不依赖它）。 */
  readonly originPath: string
  readonly prompt?: string
}

/** `manifest.json` 的结构。 */
export interface ProjectPackageManifest {
  readonly formatVersion: number
  readonly plugin: 'dsh-image-video'
  readonly exportedAt: string
  readonly project: { readonly id: string; readonly name: string; readonly createdAt: string; readonly updatedAt: string }
  readonly assets: readonly PackageAssetEntry[]
  readonly resources: readonly ResourceRecord[]
  readonly timelines: readonly TimelineRecord[]
  readonly workflows: readonly WorkflowRecord[]
  /** 任务账本一并带上，但导入侧一律转 `imported-idle`、不自动续跑（`T8-2`）。 */
  readonly tasks: readonly TaskRecord[]
  /**
   * 资源使用记录（`A26` / v2 新增）：哪些产物用过哪些创作资源。
   * v1 包没有这个字段（导入时按空数组处理）。
   */
  readonly resourceUsage?: readonly ResourceUsageRecord[]
  /** 用户自定义导出预设（`A53` / v3 新增）：导入时按名称去重后并入全局预设库。 */
  readonly exportPresets?: readonly ExportPresetRecord[]
  /** 提示词库（`2026-12-02` 新增）：本项目提示词 + 全局提示词，不足 10 条用默认值补齐。 */
  readonly prompts?: readonly PromptRecord[]
  /** 自描述摘要（`A106`）：不导入包也能看出内容；与实测扫描结果对照可发现缺件。 */
  readonly summary?: {
    readonly projectName: string
    readonly assets: number
    readonly timelines: number
    readonly workflows: number
    readonly totalDurationMs: number
    readonly missing: number
    readonly exportedAt: string
    readonly pluginVersion: string
  }
  /** 导出时找不到的源文件（导入时会进"缺失清单"）。 */
  readonly missing: readonly string[]
}

/**
 * L2 同步切片里的素材条目（P2-3 §5.2.1）：只有元数据，字节不随切片走。
 *
 * `originPath` 保留是有意的：它本来就是 manifest 的字段（"仅作线索，导入不依赖它"），
 * 而 `importProjectPackage` 的 `structure-only` 模式正是靠它给片段挂占位素材。
 * 把它去掉，切片导进新机器就没有可打开的占位，只能得到空轨道。
 */
export interface SyncAssetEntry {
  readonly id: string
  readonly kind: AssetRecord['kind']
  readonly bytes: number
  readonly originPath: string
  readonly prompt?: string
  /** 明确告诉使用者：文件不在这份切片里，别拿它当"文件丢了"。 */
  readonly localOnly: true
}

/**
 * `sync.json` 里的摘要：与 `manifest.summary` 同形，但去掉 `exportedAt`。
 * 摘要的用途是「条目计数」，导出时刻不是项目内容。
 */
export interface SyncSummary {
  readonly projectName: string
  readonly assets: number
  readonly timelines: number
  readonly workflows: number
  readonly totalDurationMs: number
  readonly missing: number
  readonly pluginVersion: string
}

/**
 * `sync.json` 的形状：manifest 去掉 `missing`（本机绝对路径清单）与 `exportedAt`
 * （导出时刻不属于项目内容），`assets[]` 去掉包内 `file`/`sha256` 并加 `localOnly`。
 * 不另造 schema。
 */
export type ProjectSyncSlice = Omit<ProjectPackageManifest, 'assets' | 'missing' | 'exportedAt' | 'summary'> & {
  readonly assets: readonly SyncAssetEntry[]
  readonly summary?: SyncSummary
}

/**
 * 由项目包清单产出 L2 同步切片——**唯一**的产出口，服务端与界面都用它。
 *
 * 用 `withoutKeys` 而不是手写字段清单：manifest 以后加字段会自动进切片，
 * 反向断言（切片字段必须都是 manifest 的子集）保证不会有人另写一份序列化。
 *
 * `exportedAt`（顶层与 summary 里各一处）必须去掉：它是"这次导出发生在什么时候"，
 * 留在切片里会让一个字都没改的项目每次提交都算出新哈希，冲突面板也多一行噪音。
 */
export function toSyncSlice(manifest: ProjectPackageManifest): ProjectSyncSlice {
  const { exportedAt: _exportedAt, summary, assets, ...content } = manifest
  return {
    ...withoutKeys(content, ['missing']),
    ...summary === undefined ? {} : { summary: withoutKeys(summary, ['exportedAt']) },
    assets: assets.map(asset => ({
      ...withoutKeys(asset, ['file', 'sha256']),
      localOnly: true as const,
    })),
  }
}

/** 计算一个文件的 sha256。 */
export async function sha256File(path: string): Promise<string> {
  return createHash('sha256').update(await readFile(path)).digest('hex')
}

/** 把项目名压成安全的目录名片段。 */
export { safeName }

/**
 * 项目包里的提示词：本项目的 + 全局的，不足 10 条用固定默认提示词补齐。
 * 不写回运行中的提示词库——默认值只在导出包里出现，导入后才真正落库。
 */
async function promptsForPackage(library: PromptLibrary, projectId: string): Promise<readonly PromptRecord[]> {
  const all = await library.list()
  const own = all.filter(prompt => prompt.projectId === undefined || prompt.projectId === projectId)
  const seen = new Set(own.map(prompt => prompt.id))
  const result = [...own]
  for (const fallback of DEFAULT_PROMPTS) {
    if (result.length >= 10) break
    if (seen.has(fallback.id)) continue
    result.push(fallback)
    seen.add(fallback.id)
  }
  return result
}

/**
 * 构建项目清单（**唯一**的清单构造路径）。
 *
 * `filesDir` 给了才复制素材并填 `file`/`sha256`（导出项目包）；不给就只列
 * `originPath` 线索（L2 云同步快照——媒体字节本来就不进切片，复制文件纯属浪费）。
 * 两条路走同一段代码，字段才不会哪天悄悄漂开。
 *
 * @param input.store - 工作台存储。
 * @param input.projectId - 要导出的项目。
 * @param input.now - 时钟（测试注入）。
 * @param input.filesDir - 素材落地目录；给了才复制文件。
 * @returns 清单内容。
 * @throws {Error} 项目不存在时。
 */
export async function buildProjectManifest(input: {
  store: WorkbenchStore
  projectId: string
  now?: () => Date
  /** 测试可注入；正常路径用 store 同目录下的 prompts.json。 */
  promptLibrary?: PromptLibrary
  filesDir?: string
}): Promise<ProjectPackageManifest> {
  const { store, projectId, filesDir } = input
  const projects = await store.listProjects()
  const project = projects.find(candidate => candidate.id === projectId)
  if (project === undefined) throw new Error(`unknown project: ${projectId}`)

  const sourceAssets = await store.listAssets(projectId)
  const timelines = await store.listTimelines(projectId)
  const workflows = await store.listWorkflows(projectId)
  if (filesDir !== undefined) await mkdir(join(filesDir, 'files'), { recursive: true })
  const assets: PackageAssetEntry[] = []
  const missing: string[] = []

  for (const asset of sourceAssets) {
    const info = await stat(asset.path).catch(() => undefined)
    const present = info !== undefined && info.isFile()
    if (!present) missing.push(asset.path)
    const entry: PackageAssetEntry = {
      id: asset.id, kind: asset.kind, bytes: present ? info.size : asset.bytes, originPath: asset.path,
      ...asset.prompt === undefined ? {} : { prompt: asset.prompt },
    }
    if (!present || filesDir === undefined) { assets.push(entry); continue }
    // 用 asset id 前缀命名，避免不同目录里的同名文件互相覆盖
    const file = `files/${asset.id}-${basename(asset.path)}`
    await copyFile(asset.path, join(filesDir, file))
    assets.push({ ...entry, file, sha256: await sha256File(asset.path) })
  }

  const stamp = (input.now?.() ?? new Date()).toISOString()
  return {
    formatVersion: PACKAGE_FORMAT_VERSION,
    plugin: 'dsh-image-video',
    exportedAt: stamp,
    project: { id: project.id, name: project.name, createdAt: project.createdAt, updatedAt: project.updatedAt },
    assets,
    resources: await store.listResources(projectId) as readonly ResourceRecord[],
    timelines,
    resourceUsage: (await store.listResourceUsage({ projectId })).map(entry => ({ ...entry })),
    // `A106`：自描述摘要（离线可读；与实测扫描结果对照能发现缺件）
    summary: {
      projectName: project.name,
      assets: sourceAssets.length,
      timelines: timelines.length,
      workflows: workflows.length,
      totalDurationMs: timelines.reduce((longest, timeline) => Math.max(longest, timeline.tracks.reduce((end, track) => Math.max(end, track.clips.reduce((inner, clip) => Math.max(inner, clip.startMs + clip.durationMs), 0)), 0)), 0),
      missing: missing.length,
      exportedAt: stamp,
      pluginVersion: PLUGIN_VERSION,
    },
    // `A53`：自定义导出预设随包走（全局库，导入侧按名称去重合并）
    exportPresets: await store.listExportPresets(),
    // 提示词：本项目 + 全局 + 默认补齐 10 条，导入后可直接选一条使用
    prompts: await promptsForPackage(input.promptLibrary ?? new PromptLibrary({ directory: store.directory }), projectId),
    workflows,
    tasks: await store.listTasks(100, projectId),
    missing,
  }
}

/**
 * 把一个项目导出成包。
 * @param input.store - 工作台存储。
 * @param input.projectId - 要导出的项目。
 * @param input.targetDir - 包目录（不存在会创建；已存在则覆盖同名文件）。
 * @param input.now - 时钟（测试注入）。
 * @returns 清单路径与清单内容。
 * @throws {Error} 项目不存在时。
 */
export async function exportProjectPackage(input: {
  store: WorkbenchStore
  projectId: string
  targetDir: string
  now?: () => Date
  /** 测试可注入；正常路径用 store 同目录下的 prompts.json。 */
  promptLibrary?: PromptLibrary
}): Promise<{ manifestPath: string; manifest: ProjectPackageManifest }> {
  const manifest = await buildProjectManifest({ ...input, filesDir: input.targetDir })
  const manifestPath = join(input.targetDir, 'manifest.json')
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return { manifestPath, manifest }
}


/** 导入结果（`T8-2`）。 */
export interface ImportResult {
  readonly projectId: string
  readonly projectName: string
  readonly assets: number
  /** 缺失或校验和不符的文件（要如实告诉用户，少了什么）。 */
  readonly missing: readonly string[]
  /** 同名冲突而被跳过的资源名（`T8-3` 的三选一里默认走"跳过"）。 */
  readonly skippedResources: readonly string[]
  readonly tasksImported: number
  /** 随包落库的提示词条数（老包没有 prompts 字段时为 0）。 */
  readonly prompts: number
  readonly structureOnly: boolean
}

/** 把节点参数/轨道里指向旧路径的字符串改写成新路径。 */
function rewritePaths<T>(value: T, mapping: ReadonlyMap<string, string>): T {
  if (typeof value === 'string') return (mapping.get(value) ?? value) as unknown as T
  if (Array.isArray(value)) return value.map(item => rewritePaths(item, mapping)) as unknown as T
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, rewritePaths(item, mapping)]),
    ) as unknown as T
  }
  return value
}

/**
 * 导入一个项目包。
 * @param input.store - 存储。
 * @param input.packageDir - 包目录（含 `manifest.json`）。
 * @param input.outputsDir - 素材落地目录（`merge` 模式复制文件到这里）。
 * @param input.mode - `merge`（默认，复制素材）或 `structure-only`（只导结构）。
 * @param input.nameSuffix - 新项目名后缀（默认「（导入）」）。
 * @returns 导入结果。
 * @throws {Error} 包格式版本不认识、或清单缺字段时。
 */
export async function importProjectPackage(input: {
  store: WorkbenchStore
  packageDir: string
  outputsDir: string
  mode?: 'merge' | 'structure-only'
  nameSuffix?: string
  /** 测试可注入；正常路径用 store 同目录下的 prompts.json。 */
  promptLibrary?: PromptLibrary
}): Promise<ImportResult> {
  const { store, packageDir, outputsDir } = input
  const structureOnly = input.mode === 'structure-only'
  const raw = JSON.parse(await readFile(join(packageDir, 'manifest.json'), 'utf8')) as Partial<ProjectPackageManifest>
  if (raw.plugin !== 'dsh-image-video') throw new Error('这不是本插件导出的项目包（manifest.plugin 不匹配）')
  const version = typeof raw.formatVersion === 'number' ? raw.formatVersion : 0
  if (version < 1 || version > PACKAGE_FORMAT_VERSION) {
    throw new Error(`包格式版本 ${version} 不认识（本版本支持 1..${PACKAGE_FORMAT_VERSION}）：请用对应的插件版本导入。`)
  }
  if (raw.project === undefined) throw new Error('包清单缺少 project 段')

  // 同一包重复导入不应产生**同名**项目（用户会分不清）：重名时依次加序号
  const baseName = `${raw.project.name}${input.nameSuffix ?? '（导入）'}`
  const taken = new Set((await store.listProjects()).map(candidate => candidate.name))
  let uniqueName = baseName
  for (let index = 2; taken.has(uniqueName); index += 1) uniqueName = `${baseName} ${index}`
  const project = await store.createProject(uniqueName)
  await mkdir(outputsDir, { recursive: true })

  const missing: string[] = []
  const mapping = new Map<string, string>()
  /** `sync.json` 里的 localOnly 素材：即使没指定 structure-only 也按占位导入 */
  const localOnlyPaths = new Set<string>()
  let assetCount = 0
  for (const entry of raw.assets ?? []) {
    // `localOnly` 是 L2 切片新增的键（普通项目包没有），用局部类型接，不污染包格式
    const localOnly = (entry as PackageAssetEntry & { localOnly?: boolean }).localOnly === true
    if (structureOnly || localOnly || entry.file === undefined) {
      missing.push(entry.originPath)
      // 占位素材：记录指向原路径（本机大概率没有），让用户自己补
      if (structureOnly || localOnly) {
        await store.attachAsset({ projectId: project.id, path: entry.originPath, kind: entry.kind, bytes: entry.bytes })
        mapping.set(entry.originPath, entry.originPath)
        if (localOnly) localOnlyPaths.add(entry.originPath)
        assetCount += 1
      }
      continue
    }
    const inside = join(packageDir, entry.file)
    const info = await stat(inside).catch(() => undefined)
    if (info === undefined) { missing.push(entry.originPath); continue }
    if (entry.sha256 !== undefined && (await sha256File(inside)) !== entry.sha256) {
      missing.push(`${entry.originPath}（包内副本校验和不符）`)
      continue
    }
    const targetPath = join(outputsDir, `${entry.id}-${basename(entry.originPath)}`)
    await copyFile(inside, targetPath)
    await store.attachAsset({
      projectId: project.id, path: targetPath, kind: entry.kind, bytes: info.size,
      ...entry.prompt === undefined ? {} : { prompt: entry.prompt },
    })
    mapping.set(entry.originPath, targetPath)
    assetCount += 1
  }

  const skippedResources: string[] = []
  const seenResourceNames = new Set<string>()
  /** 旧资源 id → 新资源 id：`resourceUsage` 必须跟着换 id，否则「用过几次」查不到。 */
  const resourceIdMap = new Map<string, string>()
  for (const resource of raw.resources ?? []) {
    const key = `${resource.kind}:${resource.name}`
    if (seenResourceNames.has(key)) { skippedResources.push(resource.name); continue }
    seenResourceNames.add(key)
    // 参考图路径也要走 mapping：包里的 originPath 在导入机上已经换成 outputs 里的新副本，
    // 只传 `assetPath` 不改写的话，资源会指向**导出那台机器**的绝对路径（换机就断），
    // 等于把「多角度定妆照」丢掉（`A153` / `A-3`）。映射不到的保留原值（structure-only 口径）。
    const remap = (path: string): string => mapping.get(path) ?? path
    const created = await store.createResource({
      projectId: project.id, kind: resource.kind, name: resource.name,
      ...resource.note === undefined ? {} : { note: resource.note },
      // `B-7` 分类：漏接会让导入后的资源全掉回「未分类」（往返无损用例钉住这一条）
      ...resource.folder === undefined ? {} : { folder: resource.folder },
      ...resource.keyframes === undefined ? {} : { keyframes: resource.keyframes },
      ...resource.assetPath === undefined ? {} : { assetPath: remap(resource.assetPath) },
      ...resource.assetPaths === undefined ? {} : { assetPaths: resource.assetPaths.map(remap) },
    })
    resourceIdMap.set(resource.id, created.id)
  }

  // `A53`：把包里的自定义预设并入全局库（同名/非法跳过，不覆盖用户已有预设）
  for (const preset of raw.exportPresets ?? []) {
    try {
      await store.saveExportPreset({
        name: preset.name, width: preset.width, height: preset.height, frameRate: preset.frameRate,
        ...preset.bitrateKbps === undefined ? {} : { bitrateKbps: preset.bitrateKbps },
      })
    } catch {
      // 同名或规格非法：跳过这一条，不影响整包导入
    }
  }

  // 提示词：同 id 已存在时另存为新条目，不覆盖用户改过的那一版
  const promptLibrary = input.promptLibrary ?? new PromptLibrary({ directory: store.directory })
  const knownPromptIds = new Set((await promptLibrary.list()).map(prompt => prompt.id))
  let promptsImported = 0
  for (const prompt of raw.prompts ?? []) {
    try {
      const saved = await promptLibrary.save({
        ...knownPromptIds.has(prompt.id) ? {} : { id: prompt.id },
        name: prompt.name,
        text: prompt.text,
        category: prompt.category ?? DEFAULT_PROMPT_CATEGORY,
        ...prompt.fields === undefined ? {} : { fields: prompt.fields },
        ...prompt.source === undefined ? {} : { source: prompt.source },
        projectId: project.id,
      })
      knownPromptIds.add(saved.id)
      promptsImported += 1
    } catch {
      // 单条名字/内容非法就跳过，不影响整包导入
    }
  }

  // 使用记录：`resourceId` 换成新 id、`assetPath` 换成新副本；映射不到（资源被同名跳过）的条目丢弃，
  // 留着旧 id 会变成悬空引用，统计里查不到也不报错。
  const usageEntries = (raw.resourceUsage ?? []).flatMap(entry => {
    const resourceId = resourceIdMap.get(entry.resourceId)
    if (resourceId === undefined) return []
    return [{ ...entry, projectId: project.id, resourceId, assetPath: mapping.get(entry.assetPath) ?? entry.assetPath }]
  })
  if (usageEntries.length > 0) await store.recordResourceUsage(usageEntries)

  for (const timeline of raw.timelines ?? []) {
    await store.saveTimeline({
      projectId: project.id, name: timeline.name, frameRate: timeline.frameRate,
      burnSubtitles: timeline.burnSubtitles,
      // `A26`：导出规格与响度开关必须随包一起恢复（早先漏传 → 导入后被重置成 720p30/关）
      ...timeline.exportFormat === undefined ? {} : { exportFormat: timeline.exportFormat },
      ...timeline.normalizeLoudness === undefined ? {} : { normalizeLoudness: timeline.normalizeLoudness },
      // `A53` 修：`A42` 的 burnLanguage 之前没随包恢复（导入后语言设置会丢）
      ...timeline.burnLanguage === undefined ? {} : { burnLanguage: timeline.burnLanguage },
      // 结构导入的缺文件片段必须带占位标记，界面才不会把它画成空轨道；
      // 标记只给确实指向 localOnly 素材的片段，普通素材照旧。
      tracks: rewritePaths(timeline.tracks, mapping).map(track => ({
        ...track,
        clips: track.clips.map(clip =>
          clip.assetPath !== undefined && localOnlyPaths.has(clip.assetPath)
            ? { ...clip, missingAsset: true as const }
            : clip,
        ),
      })),
    })
  }
  for (const workflow of raw.workflows ?? []) {
    await store.saveWorkflow({
      projectId: project.id, name: workflow.name,
      nodes: rewritePaths(workflow.nodes, mapping), edges: workflow.edges,
    })
  }

  const tasksImported = await store.importTasks(project.id, raw.tasks ?? [])
  return {
    projectId: project.id, projectName: project.name, assets: assetCount,
    missing, skippedResources, tasksImported, prompts: promptsImported, structureOnly,
  }
}


/** 资源包清单（`T8-3`）：只有元数据，没有字节，可 diff、可手改。 */
export interface ResourcePackageManifest {
  readonly formatVersion: number
  readonly plugin: 'dsh-image-video'
  readonly exportedAt: string
  readonly source: { readonly projectId: string; readonly projectName: string }
  readonly resources: readonly ResourceRecord[]
}

/** 同名冲突的处理策略。 */
export type ResourceConflictStrategy = 'skip' | 'rename' | 'replace'

/** 资源包导入报告。 */
export interface ResourceImportResult {
  readonly imported: number
  readonly skipped: readonly string[]
  readonly renamed: readonly string[]
  readonly replaced: readonly string[]
}

/**
 * 把一个项目的创作资源导出成资源包。
 * @param input.store - 存储。
 * @param input.projectId - 源项目。
 * @param input.targetDir - 输出目录。
 * @param input.now - 时钟。
 * @returns 清单路径与内容。
 */
export async function exportResourcePackage(input: {
  store: WorkbenchStore
  projectId: string
  targetDir: string
  now?: () => Date
}): Promise<{ manifestPath: string; manifest: ResourcePackageManifest }> {
  const projects = await input.store.listProjects()
  const project = projects.find(candidate => candidate.id === input.projectId)
  if (project === undefined) throw new Error(`unknown project: ${input.projectId}`)
  const manifest: ResourcePackageManifest = {
    formatVersion: PACKAGE_FORMAT_VERSION,
    plugin: 'dsh-image-video',
    exportedAt: (input.now?.() ?? new Date()).toISOString(),
    source: { projectId: project.id, projectName: project.name },
    resources: await input.store.listResources(project.id) as readonly ResourceRecord[],
  }
  await mkdir(input.targetDir, { recursive: true })
  const manifestPath = join(input.targetDir, 'resources.json')
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return { manifestPath, manifest }
}

/**
 * 把资源包导入一个项目。
 * 口径（`T8-3`）：**默认绝不覆盖同名资源**；冲突按策略处理并逐条报出来。
 * @param input.store - 存储。
 * @param input.projectId - 目标项目。
 * @param input.packageDir - 含 `resources.json` 的目录（也可直接给该文件路径）。
 * @param input.strategy - `skip`（默认）/`rename`/`replace`。
 * @returns 导入报告。
 * @throws {Error} 包格式不认识时。
 */
export async function importResourcePackage(input: {
  store: WorkbenchStore
  projectId: string
  packageDir: string
  strategy?: ResourceConflictStrategy
}): Promise<ResourceImportResult> {
  const file = input.packageDir.endsWith('.json') ? input.packageDir : join(input.packageDir, 'resources.json')
  const raw = JSON.parse(await readFile(file, 'utf8')) as Partial<ResourcePackageManifest>
  if (raw.plugin !== 'dsh-image-video') throw new Error('这不是本插件导出的资源包（manifest.plugin 不匹配）')
  const version = typeof raw.formatVersion === 'number' ? raw.formatVersion : 0
  if (version < 1 || version > PACKAGE_FORMAT_VERSION) {
    throw new Error(`资源包格式版本 ${version} 不认识（本版本支持 1..${PACKAGE_FORMAT_VERSION}）。`)
  }
  const strategy = input.strategy ?? 'skip'
  const existing = await input.store.listResources(input.projectId)
  const skipped: string[] = []
  const renamed: string[] = []
  const replaced: string[] = []
  let imported = 0

  for (const resource of raw.resources ?? []) {
    const clash = existing.find(candidate => candidate.kind === resource.kind && candidate.name === resource.name)
    let name = resource.name
    if (clash !== undefined) {
      if (strategy === 'skip') { skipped.push(resource.name); continue }
      if (strategy === 'rename') {
        let suffix = 2
        while (existing.some(candidate => candidate.kind === resource.kind && candidate.name === `${resource.name} (${suffix})`)) suffix += 1
        name = `${resource.name} (${suffix})`
        renamed.push(`${resource.name} → ${name}`)
      }
      if (strategy === 'replace') {
        await input.store.removeResource(clash.id, { force: true })
        replaced.push(resource.name)
      }
    }
    await input.store.createResource({
      projectId: input.projectId, kind: resource.kind, name,
      ...resource.note === undefined ? {} : { note: resource.note },
      ...resource.keyframes === undefined ? {} : { keyframes: resource.keyframes },
    })
    imported += 1
  }
  return { imported, skipped, renamed, replaced }
}

/** 项目包预检结果（`A96`）：只读，不落地任何数据。 */
export interface PackageInspection {
  readonly formatVersion: number
  readonly compatible: boolean
  /** 不兼容时的原因。 */
  readonly reason?: string
  readonly project: { readonly name: string; readonly timelines: number; readonly assets: number }
  /** 包里缺失的素材（导出时就已记录 + 交付时文件不在包里）。 */
  readonly assets: { readonly total: number; readonly missing: readonly string[] }
  /** 已经存在的同名项目（导入会自动加后缀，但先告知用户）。 */
  readonly conflicts: readonly string[]
  readonly warnings: readonly string[]
  /** 包内自描述摘要（`A106`；旧包没有则为 undefined）。 */
  readonly exportedSummary?: { readonly projectName: string; readonly assets: number; readonly timelines: number; readonly totalDurationMs: number; readonly pluginVersion: string }
  /** 逐文件校验结果（`A110`；未要求校验时为 undefined）。 */
  readonly verified?: boolean
  /** 哈希对不上的文件（被改坏/篡改）。 */
  readonly tampered?: readonly { readonly path: string; readonly expected: string; readonly actual: string }[]
}

/**
 * 预检一个项目包（`A96`）：不写任何数据，只回答"能不能导 / 会有什么问题"。
 * @param input - 包目录与工作台存储（查同名冲突）。
 * @returns 预检结果。
 * @throws {Error} 包目录没有 manifest.json 或 JSON 无法解析时。
 */
export async function inspectProjectPackage(input: {
  packageDir: string
  store: { listProjects(): Promise<Array<{ name: string }>> }
  /** 逐文件重算 sha256（`A110`；默认关——包里可能有几百 MB）。 */
  verifyFiles?: boolean
}): Promise<PackageInspection> {
  const manifestPath = join(input.packageDir, 'manifest.json')
  const raw = JSON.parse(await readFile(manifestPath, 'utf8')) as {
    formatVersion?: number
    project?: { name?: string }
    assets?: Array<{ file?: string; originPath?: string; sha256?: string }>
    timelines?: unknown[]
    missing?: string[]
    summary?: { projectName: string; assets: number; timelines: number; totalDurationMs: number; pluginVersion: string }
  }
  const formatVersion = typeof raw.formatVersion === 'number' ? raw.formatVersion : 1
  const warnings: string[] = []
  const missing = [...(raw.missing ?? [])]
  let delivered = 0
  for (const entry of raw.assets ?? []) {
    if (entry.file === undefined) {
      if (entry.originPath !== undefined) missing.push(entry.originPath)
      continue
    }
    const exists = await stat(join(input.packageDir, entry.file)).then(() => true).catch(() => false)
    if (exists) delivered += 1
    else if (entry.originPath !== undefined) missing.push(entry.originPath)
  }
  // `A110`：逐文件校验（仅当调用方要求）
  let verified: boolean | undefined
  let tampered: Array<{ path: string; expected: string; actual: string }> = []
  if (input.verifyFiles === true) {
    for (const entry of raw.assets ?? []) {
      if (entry.file === undefined || entry.sha256 === undefined) continue
      const expected = entry.sha256
      const actual = await sha256File(join(input.packageDir, entry.file)).catch(() => undefined)
      if (actual !== undefined && actual !== expected) {
        tampered.push({ path: entry.originPath ?? entry.file, expected, actual })
      }
    }
    verified = tampered.length === 0
    if (tampered.length > 0) warnings.push(`有 ${tampered.length} 个素材与清单里的 sha256 不一致：包可能被改动或损坏`)
  }
  const compatible = formatVersion >= 1 && formatVersion <= PACKAGE_FORMAT_VERSION
  const projectName = raw.project?.name ?? '未命名项目'
  const conflicts = (await input.store.listProjects())
    .map(project => project.name)
    .filter(name => name === projectName || name.startsWith(`${projectName}（导入）`))
  if (missing.length > 0) warnings.push(`有 ${missing.length} 个素材缺失：导入后这些片段会显示为缺失，需要重新生成或替换`)
  // `A106`：包里声称的素材数与实测交付数不一致 → 包可能不完整/被改动过
  if (raw.summary !== undefined && raw.summary.assets !== delivered) {
    warnings.push(`包内摘要声称 ${raw.summary.assets} 个素材，实际交付 ${delivered} 个：包可能不完整`)
  }
  if (conflicts.length > 0) warnings.push(`已有 ${conflicts.length} 个同名项目：导入会自动加「（导入）」后缀`)
  return {
    formatVersion,
    compatible,
    ...compatible ? {} : { reason: `包格式 v${formatVersion} 高于当前支持的 v${PACKAGE_FORMAT_VERSION}：请升级插件后再导入` },
    project: { name: projectName, timelines: (raw.timelines ?? []).length, assets: delivered },
    assets: { total: (raw.assets ?? []).length, missing },
    conflicts,
    warnings,
    ...raw.summary === undefined ? {} : { exportedSummary: raw.summary },
    ...verified === undefined ? {} : { verified, tampered },
  }
}
