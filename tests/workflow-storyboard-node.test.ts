/**
 * 一镜一分镜节点回归（2026-12-03）：
 * - storyboard 的输入属性合成最终提示词，作为下游生成节点的提示词引用；
 * - 同步映射每镜生成 storyboard → image → video 三节点，图校验通过；
 * - 纯计算执行器不调模型，也不把文本塞进 outputPath。
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { composeStoryboardPrompt, storyboardPromptText } from '../src/workbench/storyboard-prompt.ts'
import { buildEpisodeWorkflow, shotFieldsSignature } from '../src/workbench/storyboard-workflow.ts'
import { collectShotFieldPatches } from '../src/workbench/shot-fields-sync.ts'
import { WorkflowRunner, type GenerationTool } from '../src/workbench/runner.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import { NODE_EXECUTORS, defaultParams, nodeSpec, portsCompatible, validateWorkflow } from '../src/workbench/workflow.ts'
import type { EpisodeRecord } from '../src/workbench/episodes.ts'

const dirs: string[] = []
afterAll(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))) })
async function store(): Promise<WorkbenchStore> {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-sbnode-'))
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
        shotSize: '特写', lighting: '霓虹', dialogue: '你好', sound: '雨声', camera: '推镜',
        finalPrompt: '景别：特写\n光照氛围：霓虹\n分镜提示词：夜景', refs: [],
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

describe('storyboard prompt composition', () => {
  it('composes structured fields plus the prompt text, skipping empty fields', () => {
    const composed = composeStoryboardPrompt({
      shotSize: '特写', lighting: '', dialogue: '你好', sound: '', camera: '推镜',
      prompt: '分镜提示词：夜景',
    })
    expect(composed).toBe('景别：特写\n对白/旁白：你好\n运镜：推镜\n分镜提示词：夜景')
    expect(composeStoryboardPrompt({ prompt: '   ' })).toBe('')
  })

  it('composes blocking right after camera and only when it is filled', () => {
    const composed = composeStoryboardPrompt({
      shotSize: '特写', lighting: '', dialogue: '', sound: '', camera: '推镜',
      blocking: '双人对峙，相距一步', prompt: '分镜提示词：夜景',
    })
    expect(composed).toBe('景别：特写\n运镜：推镜\n角色站位：双人对峙，相距一步\n分镜提示词：夜景')
    expect(composeStoryboardPrompt({ camera: '推镜', prompt: '夜景' }))
      .toBe(composeStoryboardPrompt({ camera: '推镜', blocking: '  ', prompt: '夜景' }))
  })

  it('sync prompt text keeps the same labels as the script final prompt', () => {
    expect(storyboardPromptText('夜景', '推进')).toBe('分镜提示词：夜景\n视频提示词：推进')
  })

  it('catalog carries one-shot inputs and a compose executor', () => {
    const spec = nodeSpec('storyboard')
    const ids = spec.params.map(field => field.id)
    for (const id of ['shotId', 'prompt', 'ratio', 'size', 'duration', 'shotSize', 'lighting', 'dialogue', 'sound', 'camera']) {
      expect(ids).toContain(id)
    }
    expect(ids).not.toContain('shots')
    expect(NODE_EXECUTORS.storyboard).toBe('compose')
    expect(portsCompatible('storyboard', 'image-generate')).toBe(true)
    expect(portsCompatible('storyboard', 'video-generate')).toBe(true)
  })

  it('no node exposes a refs JSON parameter anymore', () => {
    // 画布上的引用就是连线，检视器「引用」区已列出上游节点：
    // 生成类节点与分镜节点都不该再有只读的 refs JSON 输入框。
    for (const kind of ['storyboard', 'image-generate', 'video-generate'] as const) {
      expect(nodeSpec(kind).params.map(field => field.id)).not.toContain('refs')
    }
  })
})

describe('episode → storyboard graph', () => {
  it('builds one storyboard node per shot and links it to image and video', () => {
    const flow = buildEpisodeWorkflow(makeEpisode())
    const storyboard = flow.nodes.find(node => node.kind === 'storyboard')
    const image = flow.nodes.find(node => node.kind === 'image-generate')
    const video = flow.nodes.find(node => node.kind === 'video-generate')
    expect(storyboard?.id).toBe('sb-shot-1')
    expect(storyboard?.params.prompt).toBe('分镜提示词：夜景\n视频提示词：推进')
    expect(storyboard?.params.shotSize).toBe('特写')
    expect(storyboard?.params.duration).toBe(6)
    expect(flow.edges.map(edge => `${edge.source}->${edge.target}`)).toContain('sb-shot-1->img-shot-1')
    expect(flow.edges.map(edge => `${edge.source}->${edge.target}`)).toContain('sb-shot-1->vid-shot-1')
    expect(validateWorkflow(flow.nodes, flow.edges).ok).toBe(true)
  })

  it('maps each resource ref to a resource-reference node feeding this shot\'s image and video', () => {
    const episode = makeEpisode()
    const shot = episode.storyboards[0]!.shots[0]!
    // 一镜三条引用：两条资源 + 一条素材（asset 不该生成资源节点）
    const withRefs: EpisodeRecord = {
      ...episode,
      storyboards: [{
        ...episode.storyboards[0]!,
        shots: [{
          ...shot,
          refs: [
            { kind: 'resource', id: 'res-lin' },
            { kind: 'resource', id: 'res-tiantai' },
            { kind: 'asset', id: 'ast-1' },
          ],
        }],
      }],
    }
    const flow = buildEpisodeWorkflow(withRefs)
    const refNodes = flow.nodes.filter(node => node.kind === 'resource-reference')
    expect(refNodes.map(node => node.params.resourceId).sort()).toEqual(['res-lin', 'res-tiantai'])
    // 定位键：回写时按 shotId 找到镜头，resourceId 找到资源
    expect(refNodes.every(node => node.params.shotId === 'shot-1')).toBe(true)
    const pairs = flow.edges.map(edge => `${edge.source}->${edge.target}`)
    expect(pairs).toContain('ref-shot-1-res-lin->img-shot-1')
    expect(pairs).toContain('ref-shot-1-res-lin->vid-shot-1')
    expect(pairs).toContain('ref-shot-1-res-tiantai->img-shot-1')
    expect(pairs).toContain('ref-shot-1-res-tiantai->vid-shot-1')
    // asset 引用不生成 resource-reference 节点
    expect(flow.nodes.some(node => node.id === 'ref-shot-1-ast-1')).toBe(false)
    // 加了引用节点后整图依然通过校验：asset 端口与 image/media 都兼容
    expect(validateWorkflow(flow.nodes, flow.edges).ok).toBe(true)
  })

  it('站位跟着三节点走，并从画布回写到镜头', () => {
    const episode = makeEpisode()
    const shot = episode.storyboards[0]!.shots[0]!
    const withBlocking: EpisodeRecord = {
      ...episode,
      storyboards: [{ ...episode.storyboards[0]!, shots: [{ ...shot, blocking: '双人对峙，相距一步' }] }],
    }
    const flow = buildEpisodeWorkflow(withBlocking)
    for (const kind of ['storyboard', 'image-generate', 'video-generate'] as const) {
      expect(flow.nodes.find(node => node.kind === kind)?.params.blocking).toBe('双人对峙，相距一步')
    }
    const storyboard = flow.nodes.find(node => node.kind === 'storyboard')!
    expect(composeStoryboardPrompt(storyboard.params)).toContain('站位：双人对峙，相距一步')
    expect(collectShotFieldPatches({ ...flow, nodes: [storyboard] }).get('shot-1')?.blocking)
      .toBe('双人对峙，相距一步')
    // 画布上改站位也算「改过分镜字段」，需要触发回写
    const before = shotFieldsSignature(flow.nodes)
    const edited = flow.nodes.map(node => node.kind === 'storyboard'
      ? { ...node, params: { ...node.params, blocking: '前后景' } }
      : node)
    expect(shotFieldsSignature(edited)).not.toBe(before)
  })

  it('signature reacts to storyboard input edits', () => {
    const flow = buildEpisodeWorkflow(makeEpisode())
    const before = shotFieldsSignature(flow.nodes)
    const edited = flow.nodes.map(node => node.kind === 'storyboard'
      ? { ...node, params: { ...node.params, shotSize: '全景' } }
      : node)
    expect(shotFieldsSignature(edited)).not.toBe(before)
  })

  it('a storyboard node alone still yields write-back patches by shotId', () => {
    const flow = buildEpisodeWorkflow(makeEpisode())
    const storyboard = flow.nodes.find(node => node.kind === 'storyboard')!
    const patches = collectShotFieldPatches({ ...flow, nodes: [storyboard] })
    expect(patches.get('shot-1')?.shotSize).toBe('特写')
    expect(patches.get('shot-1')?.durationSec).toBe(6)
    expect(patches.get('shot-1')?.finalPrompt).toBe(composeStoryboardPrompt(storyboard.params))
  })
})

describe('compose executor in a run', () => {
  it('feeds the composed final prompt downstream without calling a model for the storyboard', async () => {
    const workbench = await store()
    const project = await workbench.createProject('分镜节点项目')
    const dir = dirs[dirs.length - 1]!
    const calls: unknown[] = []
    const tool: GenerationTool = {
      async execute(args) { calls.push(args); return { localPath: join(dir, 'out.png'), bytes: 9 } },
    }
    const runner = new WorkflowRunner({
      store: workbench, newRunId: () => 'run-sb', generateImage: tool, generateVideo: tool, retryDelayMs: 1,
    })
    const flow = buildEpisodeWorkflow(makeEpisode())
    await runner.begin({
      schemaVersion: 1, id: flow.id, projectId: project.id, name: flow.name,
      nodes: flow.nodes, edges: flow.edges, createdAt: '', updatedAt: '',
    })
    await pollUntil(
      async () => (await workbench.listRuns(project.id))[0],
      run => run !== undefined && run.status !== 'running',
    )
    const run = (await workbench.listRuns(project.id))[0]
    const sb = run?.nodeRuns.find(node => node.kind === 'storyboard')
    expect(sb?.status).toBe('succeeded')
    expect(sb?.outputPath).toBeUndefined()
    const imageArgs = calls[0] as { prompt: string }
    expect(imageArgs.prompt).toContain('景别：特写')
    expect(imageArgs.prompt).toContain('分镜提示词：夜景')
    // 同步副本不能重复送一遍：分镜节点已经是最终提示词来源
    expect(imageArgs.prompt.match(/景别：特写/g)).toHaveLength(1)
  })

  it('a storyboard node with no prompt is skipped, not failed', async () => {
    const workbench = await store()
    const project = await workbench.createProject('空分镜')
    const tool: GenerationTool = { async execute() { return { localPath: '/tmp/out.png', bytes: 1 } } }
    const runner = new WorkflowRunner({
      store: workbench, newRunId: () => 'run-empty-sb', generateImage: tool, generateVideo: tool, retryDelayMs: 1,
    })
    await runner.begin({
      schemaVersion: 1, id: 'wfl-empty-sb', projectId: project.id, name: '空分镜',
      nodes: [{ id: 'sb', kind: 'storyboard', position: { x: 0, y: 0 }, params: defaultParams('storyboard') }],
      edges: [], createdAt: '', updatedAt: '',
    })
    // 轮询等待运行结束，别用固定 sleep：机器忙时 60ms 不够，会误报成「跑到一半」
    const run = await pollUntil(
      async () => (await workbench.listRuns(project.id))[0],
      latest => latest?.status !== 'running',
    )
    expect(run?.status).toBe('succeeded')
    expect(run?.nodeRuns[0]?.status).toBe('skipped')
  })
})
