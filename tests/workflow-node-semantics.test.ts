/**
 * 节点语义回归（2026-12-03）：
 * - 引用节点选中文件后作为自身结果产出，下游生成节点拿它当 image 输入；
 * - 分镜七字段同步进画布节点，画布改动按 shotId 精准回写剧本（不增删镜头）。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { WorkbenchStore } from '../src/workbench/store.ts'
import { WorkflowRunner, type GenerationTool } from '../src/workbench/runner.ts'
import { buildEpisodeWorkflow, shotFieldsSignature } from '../src/workbench/storyboard-workflow.ts'
import { applyShotFieldPatches, collectShotFieldPatches } from '../src/workbench/shot-fields-sync.ts'
import { normalizeGraph, portsCompatible } from '../src/workbench/workflow.ts'
import type { EpisodeRecord } from '../src/workbench/episodes.ts'

const dirs: string[] = []
afterAll(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))) })
async function store(): Promise<WorkbenchStore> {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-nodesem-'))
  dirs.push(directory)
  return new WorkbenchStore({ directory })
}

function makeEpisode(): EpisodeRecord {
  return {
    schemaVersion: 5, id: 'ep-1', projectId: 'prj-1', no: 1, title: '第1集',
    script: { text: '', updatedAt: '' }, segments: [], resourceRefs: [], assetRefs: [],
    createdAt: '', updatedAt: '',
    storyboards: [{
      schemaVersion: 5, id: 'sb-1', episodeId: 'ep-1', segmentId: 'seg-1', updatedAt: '',
      shots: [{
        id: 'shot-1', order: 1, durationSec: 6, imagePrompt: '夜景', videoPrompt: '推进',
        shotSize: '特写', lighting: '霓虹', dialogue: '你好', sound: '雨声', camera: '推镜', finalPrompt: '雨夜特写，霓虹', refs: [],
      }],
    }],
  }
}

/** 轮询等待条件成立：宿主的运行是异步推进的，固定 sleep 在机器忙时会误报。 */
async function pollUntil<T>(probe: () => Promise<T>, done: (value: T) => boolean, timeoutMs = 4000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (done(value) || Date.now() > deadline) return value
    await new Promise(resolve => setTimeout(resolve, 15))
  }
}

describe('reference nodes produce their own result', () => {
  it('asset-reference passes the selected file to a downstream image node', async () => {
    const workbench = await store()
    await workbench.createProject('引用项目')
    const dir = dirs[dirs.length - 1]!
    const imagePath = join(dir, 'ref.png')
    await writeFile(imagePath, 'png-bytes')

    const calls: unknown[] = []
    const tool: GenerationTool = {
      async execute(args) { calls.push(args); return { localPath: join(dir, 'out.png'), bytes: 9 } },
    }
    const runner = new WorkflowRunner({
      store: workbench, newRunId: () => 'run-ref', generateImage: tool, generateVideo: tool, retryDelayMs: 1,
    })
    const flow = normalizeGraph([
      { id: 'ref', kind: 'asset-reference', position: { x: 0, y: 0 }, params: { assetId: 'a-unused', path: imagePath } },
      { id: 'img', kind: 'image-generate', position: { x: 200, y: 0 }, params: { prompt: '以图生图', finalPrompt: '' } },
    ], [{ id: 'e', source: 'ref', target: 'img' }])
    await runner.begin({
      schemaVersion: 1, id: 'wfl-ref', projectId: 'prj-1', name: '引用链',
      ...flow, createdAt: '', updatedAt: '',
    })
    // 轮询等待运行结束：固定 sleep 在机器忙时不够，会读到「跑到一半」的状态
    const run = await pollUntil(
      async () => (await workbench.listRuns('prj-1'))[0],
      latest => latest?.status !== 'running',
    )
    expect(run?.nodeRuns.find(n => n.nodeId === 'ref')?.status).toBe('succeeded')
    expect(run?.nodeRuns.find(n => n.nodeId === 'ref')?.outputPath).toBe(imagePath)
    expect(calls[0]).toMatchObject({ image: imagePath })
  })

  it('reference node with no file is skipped and does not fail the whole run', async () => {
    const workbench = await store()
    await workbench.createProject('空引用')
    const tool: GenerationTool = { async execute() { return { localPath: '/tmp/out.png', bytes: 1 } } }
    const runner = new WorkflowRunner({
      store: workbench, newRunId: () => 'run-empty', generateImage: tool, generateVideo: tool, retryDelayMs: 1,
    })
    const flow = normalizeGraph([
      { id: 'ref', kind: 'resource-reference', position: { x: 0, y: 0 }, params: { resourceId: 'res-missing' } },
      { id: 'img', kind: 'image-generate', position: { x: 200, y: 0 }, params: { prompt: '纯文生图' } },
    ], [])
    await runner.begin({ schemaVersion: 1, id: 'wfl-empty', projectId: 'prj-1', name: '空', ...flow, createdAt: '', updatedAt: '' })
    // 轮询等待运行结束，别用固定 sleep：机器忙时 80ms 不够，会误报成「跑到一半」
    const run = await pollUntil(
      async () => (await workbench.listRuns('prj-1'))[0],
      latest => latest?.status !== 'running',
    )
    expect(run?.status).toBe('succeeded')
    expect(run?.nodeRuns.find(n => n.nodeId === 'ref')?.status).toBe('skipped')
  })

  it('resource-reference output can connect into generation nodes', () => {
    expect(portsCompatible('resource-reference', 'image-generate')).toBe(true)
    expect(portsCompatible('resource-reference', 'video-generate')).toBe(true)
    // B1 护栏仍在：视频产物接不回生图
    expect(portsCompatible('video-generate', 'image-generate')).toBe(false)
  })
})

describe('shot fields round-trip through the canvas', () => {
  it('sync writes all seven shot fields plus shotId into nodes', () => {
    const flow = buildEpisodeWorkflow(makeEpisode())
    const image = flow.nodes.find(node => node.kind === 'image-generate')!
    const video = flow.nodes.find(node => node.kind === 'video-generate')!
    for (const node of [image, video]) {
      expect(node.params.shotId).toBe('shot-1')
      expect(node.params.shotSize).toBe('特写')
      expect(node.params.lighting).toBe('霓虹')
      expect(node.params.dialogue).toBe('你好')
      expect(node.params.sound).toBe('雨声')
      expect(node.params.camera).toBe('推镜')
      // 生成节点只有一个提示词框，提示词副本是镜头已经定稿的最终提示词
      expect(node.params.prompt).toBe('雨夜特写，霓虹')
    }
    expect(video.params.duration).toBe(6)
  })

  it('canvas field edits write back to the exact shot without adding or removing shots', async () => {
    const workbench = await store()
    const project = await workbench.createProject('回写项目')
    const created = await workbench.createEpisode(project.id, { title: '第1集', no: 1 })
    const segment = await workbench.createSegment(created.id, { promptText: '首段' })
    const savedSb = await workbench.upsertStoryboard({
      segmentId: segment.id, shots: [{ ...makeEpisode().storyboards[0]!.shots[0]! }],
    })
    const shotId = savedSb.shots[0]!.id
    const episode = await workbench.getEpisode(created.id)
    const flow = buildEpisodeWorkflow(episode)
    // 画布上的真实动作：改分镜字段会同步到同镜的两个生成节点；生成节点自己也能改提示词。
    // 三个节点都带 shotId，字段副本保持一致，反向回写按后写优先合并。
    const mutated = {
      ...flow,
      nodes: flow.nodes.map(node => {
        if (node.kind !== 'storyboard' && node.kind !== 'image-generate' && node.kind !== 'video-generate') return node
        return {
          ...node,
          params: {
            ...node.params, shotSize: '全景', camera: '拉镜',
            ...node.kind === 'video-generate' ? { prompt: '用户改过的最终提示词' } : {},
          },
        }
      }),
    }
    const saved = await workbench.saveWorkflow({
      id: mutated.id, projectId: project.id, name: mutated.name, nodes: mutated.nodes, edges: mutated.edges,
    })
    // 归一化不再留 finalPrompt 参数；手改的提示词落在 prompt 上
    const savedVideo = saved.nodes.find(node => node.kind === 'video-generate')!
    expect(savedVideo.params).not.toHaveProperty('finalPrompt')
    expect(savedVideo.params.prompt).toBe('用户改过的最终提示词')
    const patches = collectShotFieldPatches(saved)
    // 最终提示词仍由分镜节点的输入合成，结构化字段照常回写
    expect(patches.get(shotId)?.finalPrompt).toContain('景别：全景')
    const before = await workbench.listStoryboards(created.id)
    expect(await workbench.syncShotFieldsFromWorkflow(saved.id)).toBeGreaterThan(0)
    const after = await workbench.listStoryboards(created.id)
    expect(after[0]?.shots).toHaveLength(before[0]?.shots.length ?? 0)
    expect(after[0]?.shots[0]).toMatchObject({ shotSize: '全景', camera: '拉镜' })
    expect(after[0]?.shots[0]?.finalPrompt).toContain('景别：全景')
  })

  it('signature changes only when shot fields change, not when positions change', () => {
    const flow = buildEpisodeWorkflow(makeEpisode())
    const before = shotFieldsSignature(flow.nodes)
    const moved = flow.nodes.map(node => ({ ...node, position: { x: node.position.x + 99, y: node.position.y } }))
    expect(shotFieldsSignature(moved)).toBe(before)
    const edited = flow.nodes.map(node => node.kind === 'video-generate'
      ? { ...node, params: { ...node.params, lighting: '冷光' } }
      : node)
    expect(shotFieldsSignature(edited)).not.toBe(before)
  })

  it('patches only touch shots whose ids exist', () => {
    const storyboards = [{
      schemaVersion: 5, id: 'sb', episodeId: 'ep', segmentId: 'seg', updatedAt: '',
      shots: [{
        id: 'shot-keep', order: 1, durationSec: 5, imagePrompt: '', videoPrompt: '',
        shotSize: '原值', refs: [],
      }],
    }]
    const patches = new Map([['shot-keep', { shotSize: '新值' }], ['shot-ghost', { shotSize: '幽灵' }]])
    const result = applyShotFieldPatches(storyboards, patches)
    expect(result[0]!.shots).toHaveLength(1)
    expect(result[0]!.shots[0]!.shotSize).toBe('新值')
  })
})
