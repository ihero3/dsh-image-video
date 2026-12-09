/**
 * 分镜视频首尾帧链接（owner 口径：尾帧优先 / 整集全链 / 抽不到回落本镜首帧图）。
 *
 * 三条承诺都要被钉住：
 * - 同步出的图里，视频节点按整集镜头顺序串成一条链（跨段连续）；
 * - 执行时下一镜的首帧取上一镜成片的**尾帧**，覆盖本镜自己的首帧图；
 * - 尾帧抽不到（或宿主没装配）时回落到本镜首帧图，并在节点记录里写明已回落，不假装接上了。
 */
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { WorkflowRunner, type GenerationTool } from '../src/workbench/runner.ts'
import type { WorkbenchStore } from '../src/workbench/store.ts'
import type { WorkflowEdge, WorkflowNode, WorkflowRunRecord } from '../src/workbench/workflow.ts'
import { validateWorkflow, type WorkflowRecord } from '../src/workbench/workflow.ts'
import { buildEpisodeWorkflow } from '../src/workbench/storyboard-workflow.ts'
import type { EpisodeRecord } from '../src/workbench/episodes.ts'

const dirs: string[] = []
afterAll(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))) })

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-chain-'))
  dirs.push(dir)
  return dir
}

function shot(id: string, order: number): EpisodeRecord['storyboards'][number]['shots'][number] {
  return {
    id, order, durationSec: 5, imagePrompt: `${id} 画面`, videoPrompt: `${id} 动作`,
    refs: [],
  }
}

/** 两段三镜：串链必须跨段连续（seg-1 的两镜 → seg-2 的那一镜）。 */
function threeShotEpisode(): EpisodeRecord {
  return {
    schemaVersion: 5, id: 'ep-1', projectId: 'prj-1', no: 1, title: '第1集',
    script: { text: '', updatedAt: '' }, segments: [], resourceRefs: [], assetRefs: [],
    createdAt: '', updatedAt: '',
    storyboards: [
      { schemaVersion: 5, id: 'sb-1', episodeId: 'ep-1', segmentId: 'seg-1', updatedAt: '', shots: [shot('shot-1', 1), shot('shot-2', 2)] },
      { schemaVersion: 5, id: 'sb-2', episodeId: 'ep-1', segmentId: 'seg-2', updatedAt: '', shots: [shot('shot-3', 1)] },
    ],
  }
}

function node(id: string, kind: WorkflowNode['kind'], params: Record<string, string | number | boolean> = {}): WorkflowNode {
  return { id, kind, position: { x: 0, y: 0 }, params }
}

function edge(source: string, target: string): WorkflowEdge {
  return { id: `${source}->${target}`, source, target }
}

function workflow(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowRecord {
  return {
    schemaVersion: 1, id: 'wfl-1', projectId: 'prj-1', name: '测试', nodes, edges,
    createdAt: '2026-12-11T00:00:00.000Z', updatedAt: '2026-12-11T00:00:00.000Z',
  }
}

/** 内存 store：只实现运行器用到的方法；缓存写入被记下来供断言。 */
function fakeStore() {
  const runs: WorkflowRunRecord[] = []
  const cacheWrites: Array<{ key: string; args: Record<string, unknown> }> = []
  const store = {
    async recordRun(run: WorkflowRunRecord) { runs.push(run); return run },
    async lookupNodeCache() { return undefined },
    async rememberNodeCache(input: { key: string; args: Record<string, unknown> }) {
      cacheWrites.push({ key: input.key, args: input.args })
    },
    async updateRun(id: string, patch: Partial<WorkflowRunRecord>) {
      const index = runs.findIndex(run => run.id === id)
      if (index < 0) return undefined
      runs[index] = { ...runs[index]!, ...patch }
      return runs[index]
    },
  } as unknown as WorkbenchStore
  return { store, runs, cacheWrites, latest: () => runs[runs.length - 1] }
}

/** 依次返回结果的假工具（一次调用出队一个结果）。 */
function queueTool(results: unknown[], calls: Array<Record<string, unknown>>): GenerationTool {
  return {
    async execute(args) {
      calls.push(args as Record<string, unknown>)
      return results.shift() ?? {}
    },
  }
}

describe('episode workflow video chain', () => {
  it('chains video nodes in shot order across segments, keeping each shot its own image branch', () => {
    const graph = buildEpisodeWorkflow(threeShotEpisode())
    const edges = graph.edges.map(item => `${item.source}->${item.target}`)
    // 整集按顺序全链（跨段）：shot-3 在 seg-2，仍然接在 shot-2 之后
    expect(edges).toContain('vid-shot-1->vid-shot-2')
    expect(edges).toContain('vid-shot-2->vid-shot-3')
    // 图片分支仍逐镜独立：上一镜成片不会被塞进下一镜的生图节点
    expect(edges).toContain('img-shot-2->vid-shot-2')
    expect(edges).not.toContain('vid-shot-1->img-shot-2')
    // 串链不破坏校验（media → media 端口兼容），也不会顶掉预览连线
    expect(validateWorkflow(graph.nodes, graph.edges).ok).toBe(true)
    for (const id of ['vid-shot-1', 'vid-shot-2', 'vid-shot-3']) expect(edges).toContain(`${id}->prv-episode`)
  })
})

describe('WorkflowRunner tail-frame chaining', () => {
  it('feeds the previous shot tail frame as the next first frame, overriding its own image', async () => {
    const dir = await tempDir()
    const tail = join(dir, 'tail.jpg')
    await writeFile(tail, 'frame')
    const imageCalls: Array<Record<string, unknown>> = []
    const videoCalls: Array<Record<string, unknown>> = []
    const extracted: string[] = []
    const { store, latest, cacheWrites } = fakeStore()
    const runner = new WorkflowRunner({
      store, newRunId: () => 'run-chain',
      generateImage: queueTool([{ localPath: '/tmp/out/shot-1.png' }, { localPath: '/tmp/out/shot-2.png' }], imageCalls),
      generateVideo: queueTool([{ videoPath: '/tmp/out/clip-1.mp4' }, { videoPath: '/tmp/out/clip-2.mp4' }], videoCalls),
      async extractTailFrame(path) { extracted.push(path); return tail },
    })

    await runner.begin(workflow(
      [node('i1', 'image-generate', { prompt: '镜一' }), node('v1', 'video-generate', { prompt: '动一' }),
        node('i2', 'image-generate', { prompt: '镜二' }), node('v2', 'video-generate', { prompt: '动二' })],
      [edge('i1', 'v1'), edge('i2', 'v2'), edge('v1', 'v2')],
    ))
    await vi.waitFor(() => { expect(latest().status).toBe('succeeded') })

    // 只抽第一镜的成片，且下一镜的首帧被尾帧覆盖（不是自己的 shot-2.png）
    expect(extracted).toEqual(['/tmp/out/clip-1.mp4'])
    expect(videoCalls[1]).toMatchObject({ image: tail })
    expect(videoCalls[1]?.image).not.toBe('/tmp/out/shot-2.png')
    // 节点记录要写明这次是承接尾帧，便于核对连续性
    expect(latest().nodeRuns.find(item => item.nodeId === 'v2')?.note).toContain('尾帧')
    // 临时尾帧用完即删（不留垃圾，也不被下一次运行误用）
    await expect(stat(tail)).rejects.toThrow()
    // 缓存指纹不能用随机临时路径，否则每次都 miss
    const chained = cacheWrites.find(item => item.key !== '' && item.args.image === 'tail:/tmp/out/clip-1.mp4')
    expect(chained).toBeDefined()
  })

  it('falls back to the shot own first-frame image when tail extraction fails, and says so', async () => {
    const imageCalls: Array<Record<string, unknown>> = []
    const videoCalls: Array<Record<string, unknown>> = []
    const { store, latest } = fakeStore()
    const runner = new WorkflowRunner({
      store, newRunId: () => 'run-fallback',
      generateImage: queueTool([{ localPath: '/tmp/out/shot-1.png' }, { localPath: '/tmp/out/shot-2.png' }], imageCalls),
      generateVideo: queueTool([{ videoPath: '/tmp/out/clip-1.mp4' }, { videoPath: '/tmp/out/clip-2.mp4' }], videoCalls),
      async extractTailFrame() { throw new Error('ffmpeg 提取视频尾帧失败（退出码 1）') },
    })

    await runner.begin(workflow(
      [node('i1', 'image-generate', { prompt: '镜一' }), node('v1', 'video-generate', { prompt: '动一' }),
        node('i2', 'image-generate', { prompt: '镜二' }), node('v2', 'video-generate', { prompt: '动二' })],
      [edge('i1', 'v1'), edge('i2', 'v2'), edge('v1', 'v2')],
    ))
    await vi.waitFor(() => { expect(latest().status).toBe('succeeded') })

    // 抽不到尾帧不能让视频生成失败：回落到本镜自己的首帧图，照常出片
    expect(videoCalls[1]).toMatchObject({ image: '/tmp/out/shot-2.png' })
    expect(latest().status).toBe('succeeded')
    const record = latest().nodeRuns.find(item => item.nodeId === 'v2')
    expect(record?.status).toBe('succeeded')
    expect(record?.note).toContain('回落')
    expect(record?.note).toContain('退出码 1')
  })

  it('falls back when the host has no tail-frame capability at all', async () => {
    const imageCalls: Array<Record<string, unknown>> = []
    const videoCalls: Array<Record<string, unknown>> = []
    const { store, latest } = fakeStore()
    const runner = new WorkflowRunner({
      store, newRunId: () => 'run-nocap',
      generateImage: queueTool([{ localPath: '/tmp/out/shot-1.png' }, { localPath: '/tmp/out/shot-2.png' }], imageCalls),
      generateVideo: queueTool([{ videoPath: '/tmp/out/clip-1.mp4' }, { videoPath: '/tmp/out/clip-2.mp4' }], videoCalls),
    })

    await runner.begin(workflow(
      [node('i1', 'image-generate', { prompt: '镜一' }), node('v1', 'video-generate', { prompt: '动一' }),
        node('i2', 'image-generate', { prompt: '镜二' }), node('v2', 'video-generate', { prompt: '动二' })],
      [edge('i1', 'v1'), edge('i2', 'v2'), edge('v1', 'v2')],
    ))
    await vi.waitFor(() => { expect(latest().status).toBe('succeeded') })

    expect(videoCalls[1]).toMatchObject({ image: '/tmp/out/shot-2.png' })
    expect(latest().nodeRuns.find(item => item.nodeId === 'v2')?.note).toContain('回落')
  })
})
