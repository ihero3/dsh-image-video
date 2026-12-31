/**
 * 长剧本分块降块重切与局部兜底（内容无关夹具）。
 *
 * 症状：单块模型输出解析失败曾让整集 throw → 规则兜底 → 标死信，
 * 导致「一块抖动拖垮整集」；重试又是原样重放。
 *
 * 契约：
 * - 单块失败先降块重切（约减半）再试，能救回则整集成功、不告警降级；
 * - 降块仍失败时只对失败块按规则拆真实画面句补齐，如实告警、不整集作废；
 * - 局部降级告警挂到任务项上，用户看得见，且与整集 `[规则兜底]` 区分。
 */
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createWorkbenchHandler, localDegradationWarning } from '../src/host/rpc.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import { GenerationRegistry } from '../src/workbench/cancel.ts'
import { WorkflowRunner } from '../src/workbench/runner.ts'
import { RenderRegistry } from '../src/media/render-registry.ts'
import { RenderService } from '../src/media/render.ts'

/** 用内容无关的合成句凑出指定字数的两集剧本（至少 2 个「第 N 集」标记才走逐集分块路径）。 */
function syntheticScript(sentences: number): string {
  const line = '甲在乙处取丙物，随后转向丁处，与戊交谈并记下己事。'
  const body = Array.from({ length: sentences }, () => line).join('')
  return `第 1 集：合成剧集\n${body}\n第 2 集：合成剧集二\n${body}`
}

/** 合法分镜 JSON（内容无关，画面句带可解析镜头）。 */
function validPlan(): string {
  return JSON.stringify({
    episodes: [{
      title: '合成标题',
      segments: [{
        promptText: '合成分段',
        shots: [{
          shot: '镜头', imagePrompt: '甲取丙物的可见画面', videoPrompt: '镜头缓推', durationSec: 5,
        }],
      }],
    }],
  })
}

/**
 * 文本模型替身：按规划请求里「已有剧本」原文长度决定成败。
 * - `failOverChars` 为正文长度阈值：超过则模拟输出超长/格式跑偏返回坏 JSON，
 *   不超过则返回合法分镜；这样「大块失败 → 降块减半成功」可被稳定触发。
 * - `alwaysFailPlan` 为真时所有规划调用都失败，用于验证局部兜底。
 */
function fakeLlm(options: { failOverChars?: number; alwaysFailPlan?: boolean } = {}) {
  const extractCategories: ReadonlyArray<{ marker: string; items: Array<{ name: string; note: string }> }> = [
    { marker: '会说话或行动的角色', items: [{ name: '甲', note: '短发' }] },
    { marker: '场景与地点', items: [{ name: '乙处', note: '室内' }] },
    { marker: '服装与服饰装扮', items: [{ name: '外套', note: '深色' }] },
    { marker: '道具与器物', items: [{ name: '丙物', note: '小巧' }] },
  ]
  let planCalls = 0
  return {
    planCalls: () => planCalls,
    llm: {
      prepareCall: async () => ({
        config: {},
        stream: async function* (input: unknown) {
          const messages = (input as { messages?: Array<{ content?: Array<{ text?: string }> }> }).messages ?? []
          const prompt = messages[0]?.content?.[0]?.text ?? ''
          let reply: string
          if (prompt.includes('编剧兼分镜师')) {
            planCalls += 1
            const source = /已有剧本（原文逐字保留，只做分层，禁止改写 \/ 压缩 \/ 补写）：\n([\s\S]*)/u.exec(prompt)?.[1] ?? ''
            const tooBig = options.alwaysFailPlan === true
              || (options.failOverChars !== undefined && source.length > options.failOverChars)
            reply = tooBig ? '{坏掉的 JSON 没有闭合' : validPlan()
          }
          else if (prompt.startsWith('{"seconds":')) {
            const requested = JSON.parse(prompt) as { seconds: number }
            reply = JSON.stringify({
              frames: Array.from({ length: requested.seconds }, (_, i) => ({
                second: i + 1, frame_prompt: `第 ${i + 1} 秒画面`,
              })),
              final_prompt: '核心 prompt',
            })
          }
          else if (/主体：(.+)/.test(prompt)) reply = '定妆提示词'
          else reply = JSON.stringify(extractCategories.find(entry => prompt.includes(entry.marker))?.items ?? [])
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: reply }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
          yield { type: 'finish', reason: 'stop' }
        },
      }),
    },
  }
}

async function harness(llm: unknown) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-chunk-rec-'))
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-chunk-rec-out-'))
  await writeFile(join(outputsDir, 'clip.mp4'), 'mp4')
  const store = new WorkbenchStore({ directory: dataDir, now: () => new Date('2026-12-31T00:00:00.000Z') })
  const runner = new WorkflowRunner({
    store, newRunId: () => 'run-1',
    generateImage: { async execute() { return { localPath: join(outputsDir, 'shot.png'), bytes: 10 } } },
    generateVideo: { async execute() { return { videoPath: join(outputsDir, 'clip.mp4'), bytes: 20 } } },
  })
  const renders = new RenderRegistry({ render: new RenderService({ outputsDir }), registerAsset: async () => {} })
  const handler = createWorkbenchHandler({
    provider: 'threevideo', outputsDir, store, registry: new GenerationRegistry(), runner, renders,
    llm: llm as never,
    defaults: () => ({
      mediaMode: 'image', imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: null,
      videoProvider: 'threevideo', videoAspectRatio: '16:9', videoDuration: 5,
    }),
  })
  const project = await store.createProject('降块重切测试')
  const result = await handler('episodes/generate', {
    projectId: project.id,
    script: syntheticScript(120), // 约 2900 字，切成 2 块（约 2400 + 500）
    provider: 'deepseek', model: 'deepseek-chat',
    episodes: 1, segments: 4, shots: 4,
  }, new AbortController().signal, {} as never)
  if (!result.ok) throw new Error(`refused: ${result.error.code} ${result.error.message}`)
  return { value: result.value as {
    readonly episodes: ReadonlyArray<{ readonly id: string; readonly storyboards: ReadonlyArray<{ readonly shots: unknown[] }> }>
    readonly warnings: readonly string[]
  }, store, project }
}

describe('分块降块重切与局部兜底', () => {
  it('大块失败时降块重切救回，整集成功且无局部降级告警', async () => {
    const fake = fakeLlm({ failOverChars: 1500 })
    const { value, store, project } = await harness(fake.llm)
    // 大块（约 2400 字）两次失败 → 降块成约 1200 字的半块，各一次成功
    expect(fake.planCalls()).toBeGreaterThan(2)
    expect(value.episodes).toHaveLength(2)
    for (const ep of value.episodes) {
      const saved = await store.getEpisode(ep.id)
      expect(saved.segments.length).toBeGreaterThan(0)
      expect(saved.storyboards[0]!.shots.length).toBeGreaterThan(0)
    }
    expect(value.warnings.some(w => w.startsWith('[局部降级]'))).toBe(false)
    expect(value.warnings.some(w => w.startsWith('[规则兜底]'))).toBe(false)
    expect(project.id).not.toBe('')
  })

  it('降块仍失败时仅对失败块规则补齐，如实告警、不整集作废', async () => {
    const fake = fakeLlm({ alwaysFailPlan: true })
    const { value, store } = await harness(fake.llm)
    expect(value.episodes).toHaveLength(2)
    // 集仍落库成功（不是整集规则兜底标死信）
    expect(value.warnings.some(w => w.startsWith('[规则兜底]'))).toBe(false)
    expect(value.warnings.some(w => w.startsWith('[局部兜底]'))).toBe(true)
    expect(value.warnings.some(w => w.startsWith('[局部降级]'))).toBe(true)
    for (const ep of value.episodes) {
      const saved = await store.getEpisode(ep.id)
      expect(saved.segments.length).toBeGreaterThan(0)
      expect(saved.storyboards[0]!.shots.length).toBeGreaterThan(0)
    }
  })

  it('localDegradationWarning 优先返回每集汇总句，无告警返回 undefined', () => {
    expect(localDegradationWarning([
      '[局部兜底] 第 7 集第 1 块已按规则补齐',
      '[局部降级] 第 7 集有 1/5 块未出精细分镜，已按规则补齐，可在该集手动重算',
    ])).toContain('1/5 块')
    expect(localDegradationWarning([
      '[局部兜底] 第 7 集第 1 块无可用画面',
    ])).toContain('无可用画面')
    expect(localDegradationWarning(['普通提示', '[规则兜底] 整集失败'])).toBeUndefined()
  })
})
