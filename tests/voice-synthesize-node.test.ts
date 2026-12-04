/**
 * P0-3：`voice-synthesize` 节点（台词 → 语音工具 → 音频产物）。
 *
 * 三条硬口径：① 节点在目录里是 runnable、图校验通过；② 执行器复用 `generate_speech`
 * 的产出（localPath/bytes）并登记为 audio 资产；③ 宿主没装配语音工具时**如实失败**，
 * 不静默跳过、不伪造成功。逐行失败标注由已有 voice/plan + 时间轴配音流承接，
 * 本文件只钉住节点这一层的契约。
 */
import { describe, expect, it, vi } from 'vitest'
import { WorkflowRunner, type GenerationTool } from '../src/workbench/runner.ts'
import type { WorkbenchStore } from '../src/workbench/store.ts'
import { NODE_EXECUTORS, validateWorkflow, type WorkflowNode, type WorkflowRecord, type WorkflowRunRecord } from '../src/workbench/workflow.ts'

type Call = { args: Record<string, unknown> }

function node(id: string, kind: WorkflowNode['kind'], params: Record<string, string | number | boolean> = {}): WorkflowNode {
  return { id, kind, position: { x: 0, y: 0 }, params }
}

function workflow(nodes: WorkflowNode[]): WorkflowRecord {
  return {
    schemaVersion: 1, id: 'wfl-voice', projectId: 'prj-1', name: '配音', nodes, edges: [],
    createdAt: '2026-12-04T00:00:00.000Z', updatedAt: '2026-12-04T00:00:00.000Z',
  }
}

function fakeStore() {
  const runs: WorkflowRunRecord[] = []
  const attached: Array<{ projectId: string; path: string; kind: string }> = []
  const store = {
    async recordRun(run: WorkflowRunRecord) { runs.push(run); return run },
    async lookupNodeCache() { return undefined },
    async rememberNodeCache() { /* 替身不落缓存 */ },
    async updateRun(id: string, patch: Partial<WorkflowRunRecord>) {
      const index = runs.findIndex(run => run.id === id)
      if (index < 0) return undefined
      runs[index] = { ...runs[index]!, ...patch }
      return runs[index]
    },
    async attachAsset(input: { projectId: string; path: string; kind: string }) { attached.push(input) },
  } as unknown as WorkbenchStore
  return { store, latest: () => runs[runs.length - 1], attached }
}

function speechTool(result: unknown, calls: Call[]): GenerationTool {
  return {
    async execute(args, _exec) {
      calls.push({ args: args as Record<string, unknown> })
      return result
    },
  }
}

function runnerFor(store: WorkbenchStore, speech?: GenerationTool): WorkflowRunner {
  const noop: GenerationTool = { async execute() { throw new Error('image/video 不该被调用') } }
  return new WorkflowRunner({
    store,
    generateImage: noop, generateVideo: noop,
    ...speech === undefined ? {} : { generateSpeech: speech },
    newRunId: () => 'run-voice',
    cache: false,
  })
}

describe('voice-synthesize node (P0-3)', () => {
  it('is runnable and passes graph validation', () => {
    expect(NODE_EXECUTORS['voice-synthesize']).toBe('speech')
    const result = validateWorkflow([node('v', 'voice-synthesize', { text: '第一句台词' })], [])
    expect(result.ok).toBe(true)
  })

  it('runs generate_speech, records the audio artifact and files it as an audio asset', async () => {
    const calls: Call[] = []
    const { store, latest, attached } = fakeStore()
    const runner = runnerFor(store, speechTool({
      provider: 'threevideo', model: 'tts-1', localPath: '/tmp/out/line.mp3', bytes: 2048,
    }, calls))

    await runner.begin(workflow([node('v', 'voice-synthesize', {
      text: '林夏：外面下雨了。', voice: 'stella', model: 'tts-1', instruction: '温柔一点', speed: 1.2,
    })]))
    await vi.waitFor(() => { expect(latest()?.status).toBe('succeeded') })

    expect(calls).toHaveLength(1)
    expect(calls[0]?.args).toMatchObject({
      text: '林夏：外面下雨了。', voice: 'stella', model: 'tts-1', instruction: '温柔一点', speed: 1.2,
    })
    expect(latest()?.nodeRuns[0]).toMatchObject({
      kind: 'voice-synthesize', status: 'succeeded', outputPath: '/tmp/out/line.mp3', bytes: 2048,
    })
    expect(attached).toEqual([{ projectId: 'prj-1', path: '/tmp/out/line.mp3', kind: 'audio' }])
  })

  it('fails honestly when the host has no speech tool (no fake success)', async () => {
    const { store, latest, attached } = fakeStore()
    const runner = runnerFor(store)

    await runner.begin(workflow([node('v', 'voice-synthesize', { text: '台词' })]))
    await vi.waitFor(() => { expect(latest()?.status).toBe('failed') })

    expect(latest()?.nodeRuns[0]?.status).toBe('failed')
    expect(latest()?.nodeRuns[0]?.error).toMatch(/generate_speech is unavailable/)
    expect(attached).toEqual([])
  })

  it('does not retry a deterministic TTS failure (no repeated billing)', async () => {
    const calls: Call[] = []
    const { store, latest } = fakeStore()
    // 让工具抛确定性错误：tts/not-ready 不该被当成上游抖动重试。
    const failing: GenerationTool = {
      async execute(args) { calls.push({ args: args as Record<string, unknown> }); throw new Error('tts/not-ready：语音服务未配置') },
    }
    const failingRunner = new WorkflowRunner({
      store, generateImage: failing, generateVideo: failing, generateSpeech: failing,
      newRunId: () => 'run-voice-fail', cache: false,
    })

    await failingRunner.begin(workflow([node('v', 'voice-synthesize', { text: '台词' })]))
    await vi.waitFor(() => { expect(latest()?.status).toBe('failed') })
    expect(calls).toHaveLength(1)
    expect(latest()?.nodeRuns[0]?.error).toMatch(/tts\/not-ready/)
  })
})
