/**
 * `WorkflowRunner`（`T4-4`）：按拓扑顺序执行一张图，逐节点写运行记录。
 *
 * 三条设计取舍：
 * - **复用对话里的同一条生成链**：生成节点调用的是 `createGenerateImageTool` /
 *   `createGenerateVideoTool` 造出来的工具（参数语义与对话一致，`R-FLW-4`），
 *   因此账本、取消、幂等这些既有能力自动继承。
 * - **不伪造成功**：`planned` 节点与本期没有执行器的数据节点一律记 `skipped` 并写明原因
 *   （`T3-3` 的防伪造口径）；图不通过校验时整次运行直接失败并带上问题清单（`R-FLW-3`）。
 * - **逐节点落库**：每执行完一个节点就更新运行记录，界面靠轮询就能看到进度（没有推送通道）。
 */
import { extractOutcome } from './ledger.ts'
import { nodeCacheKey } from './node-cache.ts'
import { composeStoryboardPrompt } from './storyboard-prompt.ts'
import { rm, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import {
  NODE_EXECUTORS,
  validateWorkflow,
  type WorkflowNodeKind,
  type WorkflowEdge, type WorkflowNode, type WorkflowRecord,
  type WorkflowRunNodeRecord, type WorkflowRunRecord,
} from './workflow.ts'
import type { WorkbenchStore } from './store.ts'

/** 产文本的节点：它们的文字会并入下游生成节点的提示词。 */
const TEXT_KINDS = new Set(['creative-input', 'script', 'subtitle'])

/** 默认单节点超时（毫秒）：图像 3 分钟、视频 15 分钟（生成类本来就慢）。 */
export const DEFAULT_NODE_TIMEOUT_MS: Readonly<Record<string, number>> = {
  'image-generate': 180_000,
  'video-generate': 900_000,
  // 语音工具自带 600s 超时（长文本走异步），节点护栏同口径放宽一点。
  'voice-synthesize': 660_000,
}
/** 其它种类的兜底超时。 */
export const FALLBACK_NODE_TIMEOUT_MS = 120_000

/** 默认的节点尝试次数（1 次首发 + 2 次重试）；瞬时失败才用得上。 */
export const DEFAULT_NODE_ATTEMPTS = 3

/**
 * 判断一个失败是否值得重试。
 *
 * 上游流被中断、网关 5xx、超时、限流、连接被重置都属于"服务商那边的抖动"——
 * owner 明确要求这类错误至少重试 3 次、不要直接判任务失败。参数错误、内容被拒、
 * 取消这类**确定性**失败不重试。
 * @param message - 错误原文。
 * @returns 是否重试。
 */
export function isTransientFailure(message: string): boolean {
  if (/abort|cancel|取消/i.test(message)) return false
  return /interrupted|stream|timeout|timed out|超时|ETIMEDOUT|ECONNRESET|ECONNREFUSED|socket hang up|network|rate ?limit|too many requests|429|50[0-9]|upstream|gateway/i
    .test(message)
}

/** 结构化日志钩子之外，把任意抛出物折成一句人能读的话。 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 执行一个生成节点所需的最小工具面（`ToolDefinition` 的子集）。 */
export interface GenerationTool {
  execute(args: unknown, exec: unknown): Promise<unknown>
}

/** 一次 `buildArgs` 的结果：真参数、缓存指纹参数，以及执行时要交代的附加信息。 */
interface BuiltArgs {
  /** 直接交给生成工具的参数。 */
  readonly args: Record<string, unknown>
  /**
   * 算缓存指纹用的参数：与 `args` 同构，但**临时**路径换成稳定标记。
   * 尾帧抽出来的是随机临时文件，用它算指纹会导致每次都 miss，缓存等于没有。
   */
  readonly cacheArgs: Record<string, unknown>
  /** 写进节点记录的说明（目前是首帧来源：承接尾帧 / 已回落）。 */
  readonly note?: string
  /** 临时尾帧的清理动作（节点执行完调用，包括命中缓存与失败路径）。 */
  readonly cleanup?: () => Promise<void>
}

/** 运行器依赖。 */
export interface WorkflowRunnerDeps {
  /** 运行记录落库。 */
  readonly store: WorkbenchStore
  readonly generateImage: GenerationTool
  readonly generateVideo: GenerationTool
  /**
   * 语音节点用的 generate_speech 工具（P0-3）。可选：老宿主没装配时节点如实失败，
   * 不伪造成功；装配后与对话里的语音工具共用同一落盘/账本/取消语义。
   */
  readonly generateSpeech?: GenerationTool
  /**
   * 抽取视频**尾帧**（分镜视频首尾帧链接用）。可选：宿主没装配时，下一镜按回落到
   * 本镜首帧图处理，节点记录会写明"已回落"，不假装连续。
   */
  readonly extractTailFrame?: (path: string, signal?: AbortSignal) => Promise<string>
  /** 运行 id 生成（测试注入）。 */
  readonly newRunId?: () => string
  /** 时钟（测试注入）。 */
  readonly now?: () => Date
  /** 后台执行里的意外异常上报。 */
  readonly onError?: (message: string) => void
  /** 结构化日志钩子（`T7-3`）。 */
  readonly log?: (entry: Record<string, unknown>) => void
  /** 是否启用跨运行成功结果缓存（默认启用，`R-FLW-5`）。 */
  readonly cache?: boolean
  /** 单个节点的最大尝试次数（默认 3：首发 + 两次重试，仅对瞬时失败生效）。 */
  readonly nodeAttempts?: number
  /** 重试之间的等待毫秒（默认 800，按次数线性退避）。 */
  readonly retryDelayMs?: number
  /** 单节点超时毫秒（按节点种类给；缺省见 DEFAULT_NODE_TIMEOUT_MS）。 */
  readonly nodeTimeoutMs?: (kind: WorkflowNodeKind) => number
  /** 第 N 次重试前的等待毫秒（缺省 = retryDelayMs × 次数）。 */
  readonly retryBackoffMs?: (attempt: number) => number
}

/** 起跑选项：`only` 用于"部分运行"。 */
export interface RunOptions {
  readonly only?: readonly string[]
  /**
   * `only` 的选取范围：
   * - `false`（默认）= 这些节点 + 全部下游，供「重试」用：失败节点修好后下游要跟着重算；
   * - `true` = **恰好这些节点，不碰下游**，供画布「只跑这个节点」用。
   *
   * 两者必须分开：用户点「只跑这个节点」是在省模型 token，把下游一起跑掉既费钱又违背预期。
   */
  readonly exactOnly?: boolean
  /** 跳过成功结果缓存，强制真的重新生成（用户在界面上点"重新生成"时用）。 */
  readonly bypassCache?: boolean
}

/** 拓扑排序（Kahn）。存在环时按输入顺序返回——环已由校验拦下。 */
export function topologicalOrder(
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
): WorkflowNode[] {
  const indegree = new Map(nodes.map(node => [node.id, 0]))
  const outgoing = new Map<string, string[]>()
  for (const edge of edges) {
    if (!indegree.has(edge.source) || !indegree.has(edge.target)) continue
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1)
    if (!outgoing.has(edge.source)) outgoing.set(edge.source, [])
    outgoing.get(edge.source)?.push(edge.target)
  }
  const byId = new Map(nodes.map(node => [node.id, node]))
  const queue = nodes.filter(node => (indegree.get(node.id) ?? 0) === 0).map(node => node.id)
  const order: WorkflowNode[] = []
  while (queue.length > 0) {
    const id = queue.shift() as string
    const node = byId.get(id)
    if (node !== undefined) order.push(node)
    for (const next of outgoing.get(id) ?? []) {
      indegree.set(next, (indegree.get(next) ?? 0) - 1)
      if ((indegree.get(next) ?? 0) === 0) queue.push(next)
    }
  }
  return order.length === nodes.length ? order : [...nodes]
}

/**
 * 本次运行要执行哪些节点：全图，或"给定节点（+ 可选的全部下游）"。
 *
 * @param exactOnly - `true` 时恰好 `only` 里的节点（「只跑这个节点」）；`false` 时带上全部下游（「重试」）。
 */
export function selectRunNodes(
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
  only?: readonly string[],
  exactOnly = false,
): Set<string> {
  if (only === undefined) return new Set(nodes.map(node => node.id))
  if (exactOnly) return new Set(only.filter(id => nodes.some(node => node.id === id)))
  const outgoing = new Map<string, string[]>()
  for (const edge of edges) {
    if (!outgoing.has(edge.source)) outgoing.set(edge.source, [])
    outgoing.get(edge.source)?.push(edge.target)
  }
  const selected = new Set<string>()
  const visit = (id: string): void => {
    if (selected.has(id)) return
    selected.add(id)
    for (const next of outgoing.get(id) ?? []) visit(next)
  }
  for (const id of only) visit(id)
  return selected
}

/** 逐节点跑一张图。 */
export class WorkflowRunner {
  private readonly controllers = new Map<string, AbortController>()

  constructor(private readonly deps: WorkflowRunnerDeps) {}

  /** 某个运行是否还在进行。 */
  isRunning(id: string): boolean {
    return this.controllers.has(id)
  }

  /**
   * 取消一次运行，并连带中止正在进行的生成。
   * @param id - 运行 id。
   * @returns 是否确实取消了在跑的运行。
   */
  cancel(id: string): boolean {
    const controller = this.controllers.get(id)
    if (controller === undefined) return false
    controller.abort(new Error('cancelled from the workbench'))
    return true
  }

  /**
   * 建一条运行记录并开始执行（立即返回；执行在后台推进，界面轮询记录看进度）。
   * @param workflow - 要跑的流程文档。
   * @param options - `only` 指定本次只跑哪些节点；`exactOnly` 决定要不要连带下游。
   * @returns 刚建立（状态 `running`，或校验不过时直接 `failed`）的运行记录。
   */
  async begin(workflow: WorkflowRecord, options: RunOptions = {}): Promise<WorkflowRunRecord> {
    const now = this.deps.now?.() ?? new Date()
    const stamp = now.toISOString()
    const runId = this.deps.newRunId?.() ?? `run-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const selected = selectRunNodes(workflow.nodes, workflow.edges, options.only, options.exactOnly === true)
    const validation = validateWorkflow(workflow.nodes, workflow.edges)
    const skeleton: WorkflowRunNodeRecord[] = workflow.nodes.map(node => ({
      nodeId: node.id, kind: node.kind, status: 'skipped', startedAt: stamp,
      ...selected.has(node.id) ? {} : { error: 'not part of this run' },
    }))
    const graph = { nodes: workflow.nodes, edges: workflow.edges }

    if (!validation.ok) {
      const failed: WorkflowRunRecord = {
        schemaVersion: 1, id: runId, workflowId: workflow.id, projectId: workflow.projectId,
        status: 'failed', graph, startedAt: stamp, finishedAt: stamp,
        error: validation.issues.map(issue => issue.message).join('; '),
        nodeRuns: skeleton.map(node => ({ ...node, error: 'graph failed validation' })),
      }
      await this.deps.store.recordRun(failed)
      return failed
    }

    const run: WorkflowRunRecord = {
      schemaVersion: 1, id: runId, workflowId: workflow.id, projectId: workflow.projectId,
      status: 'running', graph, nodeRuns: skeleton, startedAt: stamp,
    }
    await this.deps.store.recordRun(run)
    const controller = new AbortController()
    this.controllers.set(runId, controller)
    void this.execute(run, workflow, controller.signal, selected, options)
      .catch((error: unknown) => {
        this.deps.onError?.(`workflow run ${runId} crashed: ${error instanceof Error ? error.message : String(error)}`)
      })
      .finally(() => { this.controllers.delete(runId) })
    return run
  }

  /**
   * 重试：只重跑失败节点及其下游。
   * @param run - 上一次的运行记录。
   * @returns 新建立的运行记录。
   */
  async retry(run: WorkflowRunRecord): Promise<WorkflowRunRecord> {
    const workflow: WorkflowRecord = {
      schemaVersion: 1, id: run.workflowId, projectId: run.projectId, name: 'retry',
      nodes: run.graph.nodes, edges: run.graph.edges, createdAt: run.startedAt, updatedAt: run.startedAt,
    }
    const only = run.nodeRuns.filter(node => node.status === 'failed').map(node => node.nodeId)
    return this.begin(workflow, { only })
  }

  /** 依次执行选中的节点；失败即停，下游标为"被上游阻断"。 */
  private async execute(
    run: WorkflowRunRecord,
    workflow: WorkflowRecord,
    signal: AbortSignal,
    selected: Set<string>,
    options: RunOptions,
  ): Promise<void> {
    const nodeRuns = new Map(run.nodeRuns.map(node => [node.nodeId, node]))
    const order = topologicalOrder(workflow.nodes, workflow.edges)
    let status: WorkflowRunRecord['status'] = 'succeeded'
    let error: string | undefined

    for (const node of order) {
      if (!selected.has(node.id)) continue
      if (signal.aborted) { status = 'cancelled'; error = 'cancelled'; break }
      // 先把节点标成 running 并落库：界面靠轮询，这样"正在跑哪个节点"是真实的
      nodeRuns.set(node.id, {
        nodeId: node.id, kind: node.kind, status: 'running',
        startedAt: (this.deps.now?.() ?? new Date()).toISOString(),
      })
      await this.persist(run, nodeRuns, 'running')
      const nodeStartedAt = Date.now()
      const record = await this.runNode(node, workflow, nodeRuns, signal, run, options)
      // 产物既落 `outputs/`，也登记成项目素材：画布走的是生成工具，不经过 `tasks/generate`
      // 那条 RPC，那边的自动登记管不到这里。不登记的话素材库 / 时间轴 / 按素材预览都查不到它。
      // `attachAsset` 按 (project, path) 幂等，重跑与命中缓存重复登记都不会产生第二条。
      if (record.status === 'succeeded' && record.outputPath !== undefined) {
        const assetKind = record.kind === 'video-generate' ? 'video'
          : record.kind === 'image-generate' ? 'image'
          : record.kind === 'voice-synthesize' ? 'audio'
          : undefined
        if (assetKind !== undefined && typeof this.deps.store.attachAsset === 'function') {
          try {
            await this.deps.store.attachAsset({ projectId: workflow.projectId, path: record.outputPath, kind: assetKind })
          } catch {
            // 登记失败（项目不存在 / 落盘异常）不改判运行结论：产物路径已经写进节点记录了
          }
        }
      }
      // `R-QCK-3`：产物落地时，把"这张图用到的创作资源"记成使用记录（同产物同资源只留最新）
      if (record.status === 'succeeded' && record.outputPath !== undefined) {
        const resourceIds = workflow.nodes
          .filter(candidate => candidate.kind === 'resource-reference')
          .map(candidate => candidate.params.resourceId)
          .filter((value): value is string => typeof value === 'string' && value !== '')
        await this.deps.store.recordResourceUsage?.(resourceIds.map(resourceId => ({
          resourceId, projectId: workflow.projectId, assetPath: record.outputPath as string,
          runId: run.id, nodeId: node.id, at: (this.deps.now?.() ?? new Date()).toISOString(),
        }))).catch?.(() => undefined) ?? 0
      }
      this.deps.log?.({
        event: 'workflow-node', runId: run.id, nodeId: node.id, kind: node.kind,
        status: record.status, attempt: record.attempts ?? 1, durationMs: Date.now() - nodeStartedAt,
        ...record.outputPath === undefined ? {} : { outputPath: record.outputPath },
        ...record.error === undefined ? {} : { error: record.error },
      })
      nodeRuns.set(node.id, record)
      if (record.status === 'failed') { status = 'failed'; error = record.error; break }
      if (record.status === 'cancelled') { status = 'cancelled'; error = record.error; break }
      await this.persist(run, nodeRuns, 'running')
    }

    // 没轮到的下游如实标注（不假装成功）
    if (status === 'failed') {
      for (const node of order) {
        const record = nodeRuns.get(node.id)
        if (record !== undefined && record.status === 'skipped' && record.error === undefined) {
          nodeRuns.set(node.id, { ...record, error: 'blocked by an upstream failure' })
        }
      }
    }
    // controller 提前清理：persist 写 store 之后任何时刻 cancel 都应返回 false。
    // （begin 的 .finally 是异常/提前返回的兜底；两处都 delete 是幂等的。）
    this.controllers.delete(run.id)
    await this.persist(run, nodeRuns, status, error)
  }

  /** 执行单个节点。 */
  private async runNode(
    node: WorkflowNode,
    workflow: WorkflowRecord,
    done: Map<string, WorkflowRunNodeRecord>,
    signal: AbortSignal,
    run: WorkflowRunRecord,
    options: RunOptions,
  ): Promise<WorkflowRunNodeRecord> {
    const startedAt = (this.deps.now?.() ?? new Date()).toISOString()
    // 能力事实取自 workflow.ts 的单一事实源（B5），画布用同一张表标「不执行」
    const executor = NODE_EXECUTORS[node.kind as keyof typeof NODE_EXECUTORS]
    if (executor === undefined) {
      // 本期只有生成节点有执行器：其余如实记 skipped，不伪造成功
      return {
        nodeId: node.id, kind: node.kind, status: 'skipped', startedAt, finishedAt: startedAt,
        error: `no executor for ${node.kind} in this version`,
      }
    }
    // 分镜节点不调模型：把输入属性合成最终提示词，作为自身结果供下游引用。
    if (executor === 'compose') return this.composeShot(node, startedAt)
    // 引用节点不调模型：把选中的素材/资源解析成文件路径，作为自身结果供下游当 image/media 用。
    if (executor === 'reference') return this.resolveReference(node, startedAt, workflow)
    const tool = executor === 'image' ? this.deps.generateImage
      : executor === 'speech' ? this.deps.generateSpeech
      : this.deps.generateVideo
    if (tool === undefined) {
      // 宿主没装配语音工具时不能静默跳过：给用户可操作原因（升级宿主 / 检查语音服务）。
      return {
        nodeId: node.id, kind: node.kind, status: 'failed', startedAt,
        finishedAt: (this.deps.now?.() ?? new Date()).toISOString(), attempts: 1,
        error: `generate_speech is unavailable in this host：升级到带语音能力的宿主版本后再运行该节点`,
      }
    }
    const maxAttempts = Math.max(1, this.deps.nodeAttempts ?? DEFAULT_NODE_ATTEMPTS)
    const built = await this.buildArgs(node, workflow, done, signal)
    const args = built.args
    // 尾帧是临时文件：不管命中缓存、失败还是取消，节点收尾都要删掉它
    try {
      // 跨运行缓存（`R-FLW-5`）：同参数同上游 → 直接复用上次产物，不再调外部生成
      const cacheKey = nodeCacheKey({ kind: node.kind, args: built.cacheArgs })
      // 防御：缓存是 store 的可选能力，缺了也不该让整次运行崩掉（测试替身就没有）
      const cacheLookup = this.deps.cache === false || options.bypassCache === true
        ? undefined
        : this.deps.store.lookupNodeCache?.bind(this.deps.store)
      if (cacheLookup !== undefined) {
        const hit = await cacheLookup(cacheKey).catch(() => undefined)
        const stillThere = hit === undefined ? false : await stat(hit.outputPath).then(() => true).catch(() => false)
        if (hit !== undefined && stillThere) {
          const finishedAt = (this.deps.now?.() ?? new Date()).toISOString()
          return {
            nodeId: node.id, kind: node.kind, status: 'succeeded', startedAt, finishedAt,
            attempts: 1, cached: true, outputPath: hit.outputPath,
            ...hit.bytes === undefined ? {} : { bytes: hit.bytes },
            ...built.note === undefined ? {} : { note: built.note },
          }
        }
      }

      let lastMessage = ''
      const timeoutMs = Math.max(1, this.deps.nodeTimeoutMs?.(node.kind)
        ?? DEFAULT_NODE_TIMEOUT_MS[node.kind] ?? FALLBACK_NODE_TIMEOUT_MS)
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        // 每次尝试独立控制器 + 超时护栏：既让工具能收到取消信号，也保证"工具不听话"时节点仍能结束
        const attemptController = new AbortController()
        const combined = AbortSignal.any([signal, attemptController.signal])
        let timedOut = false
        let timer: ReturnType<typeof setTimeout> | undefined
        const timeoutPromise = new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            timedOut = true
            attemptController.abort()
            reject(new Error(`节点执行超时（${Math.round(timeoutMs / 1000)}s）：上游没有在时限内返回`))
          }, timeoutMs)
          timer.unref?.()
        })
        try {
          const value = await Promise.race([tool.execute(args, { signal: combined }), timeoutPromise])
          const extracted = extractOutcome(value)
          if (this.deps.cache !== false && typeof extracted.outputPath === 'string') {
            await this.deps.store.rememberNodeCache?.({
              key: cacheKey, kind: node.kind, args: built.cacheArgs, outputPath: extracted.outputPath,
              ...extracted.bytes === undefined ? {} : { bytes: extracted.bytes },
              runId: run.id, nodeId: node.id, at: (this.deps.now?.() ?? new Date()).toISOString(),
            }).catch(() => undefined)
          }
          return {
            nodeId: node.id, kind: node.kind, status: 'succeeded', startedAt,
            finishedAt: (this.deps.now?.() ?? new Date()).toISOString(), attempts: attempt, ...extracted,
            ...built.note === undefined ? {} : { note: built.note },
          }
        } catch (error) {
          lastMessage = error instanceof Error ? error.message : String(error)
          const cancelled = signal.aborted || /abort|cancel/i.test(lastMessage)
          if (cancelled) {
            return {
              nodeId: node.id, kind: node.kind, status: 'cancelled', startedAt,
              finishedAt: (this.deps.now?.() ?? new Date()).toISOString(), attempts: attempt, error: lastMessage,
            }
          }
          // 上游抖动这类瞬时失败自动重试（owner 要求 ≥3 次），确定性失败立即收手
          if (attempt < maxAttempts && isTransientFailure(lastMessage)) {
            this.deps.onError?.(`node ${node.id} attempt ${attempt}/${maxAttempts} failed transiently: ${lastMessage}`)
            const delay = this.deps.retryBackoffMs?.(attempt) ?? (this.deps.retryDelayMs ?? 800) * attempt
            await new Promise(resolve => { setTimeout(resolve, delay) })
            continue
          }
          return {
            nodeId: node.id, kind: node.kind, status: 'failed', startedAt,
            finishedAt: (this.deps.now?.() ?? new Date()).toISOString(), attempts: attempt, error: lastMessage,
          }
        } finally {
          if (timer !== undefined) clearTimeout(timer)
          void timedOut
        }
      }
      return {
        nodeId: node.id, kind: node.kind, status: 'failed', startedAt,
        finishedAt: (this.deps.now?.() ?? new Date()).toISOString(), attempts: maxAttempts,
        error: lastMessage === '' ? 'node failed without an error message' : lastMessage,
      }
    } finally {
      await built.cleanup?.()
    }
  }

  /**
   * 分镜节点执行：把输入属性合成最终提示词（纯计算，不调模型、不烧 token）。
   *
   * 结果不落文件、也不塞进 `outputPath`——卡片直接用 `composeStoryboardPrompt(params)`
   * 展示同一份文本，下游则通过 `upstreamTexts()` 读它。这样用户在画布上改一个字段，
   * 卡片与下游看到的都是最新值，不需要先跑一遍节点。
   */
  private composeShot(node: WorkflowNode, startedAt: string): WorkflowRunNodeRecord {
    const finishedAt = (this.deps.now?.() ?? new Date()).toISOString()
    const prompt = composeStoryboardPrompt(node.params)
    return {
      nodeId: node.id, kind: node.kind, status: prompt === '' ? 'skipped' : 'succeeded',
      startedAt, finishedAt, attempts: 1,
      ...prompt === '' ? { error: 'storyboard: 还没有可合成的分镜提示词' } : {},
    }
  }

  /**
   * 引用节点执行：把用户选中的素材/资源解析成真实文件路径。
   *
   * `params.path` 由检视器在选择文件时写入并缓存（离线可跑、不依赖 store 查表）；
   * 老数据只有 `assetId`/`resourceId` 时回落到 store 查表。两者都没有或查不到时如实失败，
   * 绝不伪造一个空产物骗下游。
   */
  private async resolveReference(
    node: WorkflowNode,
    startedAt: string,
    workflow: WorkflowRecord,
  ): Promise<WorkflowRunNodeRecord> {
    const finishedAt = (this.deps.now?.() ?? new Date()).toISOString()
    const cached = typeof node.params.path === 'string' ? node.params.path.trim() : ''
    let path = cached
    if (path === '' && node.kind === 'asset-reference') {
      const id = typeof node.params.assetId === 'string' ? node.params.assetId : ''
      const assets = await this.deps.store.listAssets(workflow.projectId)
      path = assets.find(asset => asset.id === id)?.path ?? ''
    }
    if (path === '' && node.kind === 'resource-reference') {
      const id = typeof node.params.resourceId === 'string' ? node.params.resourceId : ''
      const resource = await this.deps.store.findResource(id)
      const paths = resource?.assetPaths ?? (resource?.assetPath === undefined ? [] : [resource.assetPath])
      path = paths[0] ?? ''
    }
    if (path === '') {
      // 没选中文件 = 该节点没有产出，但不应阻断整图：下游退回文生图/文生视频。
      // 这保留了「资源引用只用于记账、不绑定文件」的既有场景。
      return {
        nodeId: node.id, kind: node.kind, status: 'skipped', startedAt, finishedAt, attempts: 1,
        error: `${node.kind}: 没有解析到选中的文件，请在节点里选择素材/资源`,
      }
    }
    const exists = await stat(path).then(() => true).catch(() => false)
    if (!exists) {
      return {
        nodeId: node.id, kind: node.kind, status: 'skipped', startedAt, finishedAt, attempts: 1,
        error: `${node.kind}: 选中的文件不存在（${path}）`,
      }
    }
    return { nodeId: node.id, kind: node.kind, status: 'succeeded', startedAt, finishedAt, attempts: 1, outputPath: path }
  }

  /** 节点参数 → 工具参数（与对话里 `generate_image` / `generate_video` 同一套语义）。 */
  private async buildArgs(
    node: WorkflowNode,
    workflow: WorkflowRecord,
    done: Map<string, WorkflowRunNodeRecord>,
    signal?: AbortSignal,
  ): Promise<BuiltArgs> {
    const upstreamText = this.upstreamTexts(node, workflow, done)
    // 生成节点只有一个提示词框（`prompt`）；尚未归一化的旧图可能还带 `finalPrompt`，读到就用。
    const legacyFinal = typeof node.params.finalPrompt === 'string' ? node.params.finalPrompt.trim() : ''
    const own = legacyFinal !== '' ? legacyFinal : (typeof node.params.prompt === 'string' ? node.params.prompt : '')
    // 上游 storyboard 已经合成了同一镜的最终提示词：同步过来的 image/video 节点各自也带了
    // 一份 prompt/finalPrompt 副本，逐行去掉与上游重合的部分（整段比较会因为字段顺序不同漏判），
    // 只把用户额外补的内容留下。既不重复烧 token，也不丢手工加的提示词。
    const hasStoryboard = this.upstreams(node, workflow).some(upstream => upstream.kind === 'storyboard')
    const ownText = hasStoryboard
      ? own.split('\n').filter(line => line.trim() !== '' && !upstreamText.includes(line.trim())).join('\n')
      : own.trim()
    const prompt = [upstreamText, ownText].filter(part => part !== '').join('\n')
    const model = typeof node.params.model === 'string' ? node.params.model : ''

    if (node.kind === 'image-generate') {
      // 以图生图：上游有成功的**图片**产物就作为 image 传给生图工具；
      // 没有（或上游只有文本/视频）时自然退回文生图，不把视频路径塞给 image。
      const firstFrame = this.upstreamImageOutput(node, workflow, done)
      const args = {
        prompt,
        size: typeof node.params.ratio === 'string' ? node.params.ratio : '3:4',
        ...model === '' ? {} : { model },
        ...firstFrame === undefined ? {} : { image: firstFrame },
      }
      return { args, cacheArgs: args }
    }

    if (node.kind === 'voice-synthesize') {
      // 台词优先取本节点 text；上游剧本节点有文本时并进来（与生成节点的提示词口径一致）。
      // 空文本交给语音工具自己拒（它有明确错误），这里不擅自塞占位文本。
      const ownText = typeof node.params.text === 'string' ? node.params.text.trim() : ''
      const voice = typeof node.params.voice === 'string' ? node.params.voice.trim() : ''
      const instruction = typeof node.params.instruction === 'string' ? node.params.instruction.trim() : ''
      const speed = typeof node.params.speed === 'number' && Number.isFinite(node.params.speed) ? node.params.speed : undefined
      const args = {
        text: [upstreamText, ownText].filter(part => part !== '').join('\n'),
        ...voice === '' ? {} : { voice },
        ...model === '' ? {} : { model },
        ...instruction === '' ? {} : { instruction },
        ...speed === undefined ? {} : { speed },
      }
      return { args, cacheArgs: args }
    }

    const reference = typeof node.params.referenceVideo === 'string' ? node.params.referenceVideo : ''
    const resolution = typeof node.params.resolution === 'string' ? node.params.resolution : ''
    // 首尾帧链接（owner 口径：尾帧优先 / 整集全链 / 抽不到回落本镜首帧图）：
    // 上游是上一镜的视频 → 抽它的尾帧当本镜首帧，**覆盖**本镜自己的首帧图，让动作真的接得上；
    // 抽不到（没装 ffmpeg / 视频没有可解码帧 / 宿主没装配能力）就退回本镜首帧图，
    // 并在节点记录里写明已回落——连续性没做到要说出来，不能装作接上了。
    const previousVideo = this.upstreamVideoOutput(node, workflow, done)
    let firstFrame = this.upstreamImageOutput(node, workflow, done)
    let note: string | undefined
    let cleanup: (() => Promise<void>) | undefined
    let chainedFrame: string | undefined
    if (previousVideo !== undefined) {
      const extract = this.deps.extractTailFrame
      if (extract === undefined) {
        note = `上一镜（${basename(previousVideo)}）的尾帧取不到：宿主未提供尾帧提取能力，已回落到本镜首帧图`
      } else {
        try {
          const frame = await extract(previousVideo, signal)
          firstFrame = frame
          chainedFrame = `tail:${previousVideo}`
          note = `首帧承接上一镜尾帧（${basename(previousVideo)}）`
          cleanup = async () => { await rm(frame, { force: true }).catch(() => {}) }
        } catch (error) {
          note = `上一镜（${basename(previousVideo)}）尾帧提取失败：${messageOf(error)}，已回落到本镜首帧图`
        }
      }
    }
    const args = {
      prompt,
      duration: typeof node.params.duration === 'number' ? node.params.duration : 5,
      aspectRatio: typeof node.params.ratio === 'string' ? node.params.ratio : '16:9',
      compare: node.params.compare === true,
      ...model === '' ? {} : { model },
      // 留空就不发：分辨率这类取值各模型不同，交给宿主/模型默认（现场踩过 400）
      ...resolution === '' ? {} : { resolution },
      ...firstFrame === undefined ? {} : { image: firstFrame },
      ...reference === '' ? {} : { media: [{ video: reference }] },
    }
    return {
      args,
      // 抽出来的尾帧落在随机临时路径上：拿它算指纹会次次 miss（缓存等于没有），
      // 换成稳定的 `tail:<上一镜成片>` —— 同一段上游产物仍然命中同一条缓存。
      cacheArgs: chainedFrame === undefined ? args : { ...args, image: chainedFrame },
      ...note === undefined ? {} : { note },
      ...cleanup === undefined ? {} : { cleanup },
    }
  }

  /** 上游文本节点的文字（按拓扑序拼接），作为生成节点提示词的上下文。 */
  private upstreamTexts(
    node: WorkflowNode,
    workflow: WorkflowRecord,
    done: Map<string, WorkflowRunNodeRecord>,
  ): string {
    const parts: string[] = []
    for (const upstream of this.upstreams(node, workflow)) {
      // 一镜一分镜节点：storyboard 的最终提示词是它自身属性的合成结果，
      // 下游图片/视频节点把它当提示词引用，而不是读自己的静态副本。
      if (upstream.kind === 'storyboard') {
        const composed = composeStoryboardPrompt(upstream.params)
        if (composed !== '') parts.push(composed)
        continue
      }
      if (!TEXT_KINDS.has(upstream.kind)) continue
      const text = upstream.params.text ?? upstream.params.brief
      if (typeof text === 'string' && text !== '') parts.push(text)
      void done
    }
    return parts.join('\n')
  }

  /**
   * 上游成功的**视频**产物路径（首尾帧链接的上游：上一镜的成片）。
   *
   * 只认 `video-generate` 节点：串链后本镜视频的直接上游里还挂着分镜节点、本镜首帧图与
   * 资源引用，它们都不是"上一镜的成片"，绝不能拿它们的产物去抽尾帧。
   */
  private upstreamVideoOutput(
    node: WorkflowNode,
    workflow: WorkflowRecord,
    done: Map<string, WorkflowRunNodeRecord>,
  ): string | undefined {
    let found: string | undefined
    for (const upstream of this.upstreams(node, workflow)) {
      if (upstream.kind !== 'video-generate') continue
      const record = done.get(upstream.id)
      if (record?.status === 'succeeded' && record.outputPath !== undefined) found = record.outputPath
    }
    return found
  }

  /** 上游成功的**图片**产物路径（以图生图入口）；视频/音频产物不认。 */
  private upstreamImageOutput(
    node: WorkflowNode,
    workflow: WorkflowRecord,
    done: Map<string, WorkflowRunNodeRecord>,
  ): string | undefined {
    let found: string | undefined
    for (const upstream of this.upstreams(node, workflow)) {
      const record = done.get(upstream.id)
      if (record?.status !== 'succeeded' || record.outputPath === undefined) continue
      if (/\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(record.outputPath)) found = record.outputPath
    }
    return found
  }

  /** 直接上游节点（入边来源）。 */
  private upstreams(node: WorkflowNode, workflow: WorkflowRecord): WorkflowNode[] {
    const byId = new Map(workflow.nodes.map(candidate => [candidate.id, candidate]))
    return workflow.edges
      .filter(edge => edge.target === node.id)
      .flatMap(edge => {
        const source = byId.get(edge.source)
        return source === undefined ? [] : [source]
      })
  }

  /** 把当前节点状态写回运行记录（界面靠轮询看进度）。 */
  private async persist(
    run: WorkflowRunRecord,
    nodeRuns: Map<string, WorkflowRunNodeRecord>,
    status: WorkflowRunRecord['status'],
    error?: string,
  ): Promise<void> {
    const finishedAt = status === 'running' ? undefined : (this.deps.now?.() ?? new Date()).toISOString()
    try {
      await this.deps.store.updateRun(run.id, {
        status, nodeRuns: [...nodeRuns.values()], ...finishedAt === undefined ? {} : { finishedAt },
        ...error === undefined ? {} : { error },
      })
    } catch (failure) {
      this.deps.onError?.(`could not persist run ${run.id}: ${failure instanceof Error ? failure.message : String(failure)}`)
    }
  }
}
