/**
 * 新端点级覆盖（Track A / A136）。
 *
 * `src/host/rpc.ts` 此前大量新端点的 inline handler 没有端点级测试（纯函数测了、路由没测）。
 * 这里补上：assets/usage、assets/size-report、assets/project-stats、maintenance/integrity、
 * maintenance/archive、renders/overview、diagnostics、subtitles/export|import、timelines/estimate|preflight。
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { createWorkbenchApi } from '../src/client/api.ts'
import { createWorkbenchHandler } from '../src/host/rpc.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import { GenerationRegistry } from '../src/workbench/cancel.ts'
import { WorkflowRunner } from '../src/workbench/runner.ts'
import { RenderRegistry } from '../src/media/render-registry.ts'
import { RenderService } from '../src/media/render.ts'
import { FFMPEG, hasFfmpeg } from './ffmpeg-path.ts'

const execFilePromise = promisify(execFile)

async function harness(options: { llm?: unknown; outputsDir?: string } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-cov-rpc-'))
  const outputsDir = options.outputsDir ?? await mkdtemp(join(tmpdir(), 'dsh-cov-out-'))
  // 指定不存在的 outputsDir 时不要提前写文件——那正是要测的「导入时自动建目录」场景
  if (options.outputsDir === undefined) await writeFile(join(outputsDir, 'clip.mp4'), 'mp4')
  const store = new WorkbenchStore({ directory: dataDir, now: () => new Date('2026-10-20T00:00:00.000Z') })
  const registry = new GenerationRegistry()
  let runSequence = 0
  const runner = new WorkflowRunner({
    store,
    newRunId: () => `run-${++runSequence}`,
    generateImage: { async execute() { return { localPath: join(outputsDir, 'shot.png'), bytes: 10 } } },
    generateVideo: { async execute() { return { videoPath: join(outputsDir, 'clip.mp4'), bytes: 20 } } },
  })
  const renders = new RenderRegistry({
    render: new RenderService({ outputsDir }),
    registerAsset: async job => {
      if (job.outputPath === undefined) return
      await store.attachAsset({ projectId: job.projectId, path: job.outputPath, kind: 'video', bytes: job.bytes })
    },
  })
  const handler = createWorkbenchHandler({
    provider: 'threevideo', outputsDir, store, registry, runner, renders,
    ...options.llm === undefined ? {} : { llm: options.llm as never },
    defaults: () => ({
      mediaMode: 'image', imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: null,
      videoProvider: 'threevideo', videoAspectRatio: '16:9', videoDuration: 5,
    }),
  })
  async function ok<T>(endpoint: string, payload?: unknown): Promise<T> {
    const result = await handler(endpoint, payload, new AbortController().signal, {} as never)
    if (!result.ok) throw new Error(`refused: ${result.error.code} ${result.error.message}`)
    return result.value as T
  }
  const project = await store.createProject('覆盖测试')
  return { handler, ok, store, outputsDir, project }
}

/**
 * 让「选了模型但模型不可用」的用例走 B 类回落（模型调用失败 → 规则拆解）。
 * 移除「无模型走规则」后，仍想验证落库/资源/默认值等规则产物的测试需要先过模型检查；
 * 提供一个必然失败的 llm + provider/model 即可，回落路径保留，测试语义不变。
 */
const failingLlm = {
  prepareCall: async () => { throw new Error('测试用模型不可用') },
}
const withFallbackModel = {
  provider: 'deepseek',
  model: 'deepseek-chat',
}

describe('new endpoint coverage (A136)', () => {
  it('serves diagnostics, archive, overview and project stats', async () => {
    const { ok, store } = await harness()
    const diagnostics = await ok<{ logFiles: unknown[] }>('diagnostics', {})
    expect(Array.isArray(diagnostics.logFiles)).toBe(true)

    const archive = await ok<{ dryRun: boolean; archivedTasks: number }>('maintenance/archive', {})
    expect(archive.dryRun).toBe(true)

    const overview = await ok<{ overview: { running: { count: number }; recentItems: unknown[] } }>('renders/overview', {})
    expect(overview.overview.running.count).toBe(0)
    expect(overview.overview.recentItems).toEqual([])

    const integrity = await ok<{ integrity: { healthy: boolean } }>('maintenance/integrity', {})
    expect(integrity.integrity.healthy).toBe(true)
    void store
  })

  it('serves asset usage, size report and project stats', async () => {
    const { ok, store, project } = await harness()
    await store.attachAsset({ projectId: project.id, path: 'outputs/clip.mp4', kind: 'video', bytes: 100 })
    const usage = await ok<{ summary: { total: number; unused: number } }>('assets/usage', {})
    expect(usage.summary.total).toBe(1)
    expect(usage.summary.unused).toBe(1)

    const size = await ok<{ size: { count: number; top: unknown[] } }>('assets/size-report', { topN: 5 })
    expect(size.size.count).toBe(1)

    const stats = await ok<{ stats: { projects: Array<{ projectId: string; bytes: number }> } }>('assets/project-stats', {})
    expect(stats.stats.projects.some(row => row.projectId === project.id && row.bytes === 100)).toBe(true)
  })

  it('serves subtitle export/import and timeline estimate/preflight', async () => {
    const { ok, store, project } = await harness()
    const saved = await store.saveTimeline({
      projectId: project.id,
      tracks: [
        { id: 'v1', kind: 'video', clips: [{ id: 'c1', assetPath: 'outputs/clip.mp4', startMs: 0, durationMs: 2000 }] },
        { id: 's1', kind: 'subtitle', clips: [{ id: 's1c', text: '你好', startMs: 0, durationMs: 800 }] },
      ],
    })
    const exported = await ok<{ text: string; cues: number }>('subtitles/export', { timelineId: saved.id })
    expect(exported.cues).toBe(1)
    expect(exported.text).toContain('00:00:00,000 --> 00:00:00,800')

    const imported = await ok<{ imported: number }>('subtitles/import', {
      timelineId: saved.id,
      srt: '1\n00:00:01,000 --> 00:00:02,000\n导入一句\n',
    })
    expect(imported.imported).toBe(1)

    const estimate = await ok<{ estimate: { durationMs: number; estimatedBytes: number } }>('timelines/estimate', { timelineId: saved.id })
    expect(estimate.estimate.durationMs).toBeGreaterThan(0)
    expect(estimate.estimate.estimatedBytes).toBeGreaterThan(0)

    const preflight = await ok<{ summaryLine: string; ok: boolean }>('timelines/preflight', { timelineId: saved.id })
    expect(preflight.summaryLine.length).toBeGreaterThan(0)
  })

  it.skipIf(!hasFfmpeg)('timelines/preflight 质检（F-64）：qc:true 才扫素材，黑屏能落回时间轴', async () => {
    const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-qc-out-'))
    try {
      await execFilePromise(FFMPEG, [
        '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=160x120:r=10', '-t', '2',
        '-pix_fmt', 'yuv420p', join(outputsDir, 'black.mp4'),
      ])
      const { ok, store, project } = await harness({ outputsDir })
      const saved = await store.saveTimeline({
        projectId: project.id,
        tracks: [{
          id: 'v1', kind: 'video',
          clips: [{ id: 'c1', assetPath: 'black.mp4', startMs: 1000, durationMs: 2000 }],
        }],
      })
      // 老调用方（不带 qc）字段一个不多：加法字段零迁移
      const plain = await ok<{ qc?: unknown; qcNotes?: unknown }>('timelines/preflight', { timelineId: saved.id })
      expect(plain.qc).toBeUndefined()
      expect(plain.qcNotes).toBeUndefined()

      const checked = await ok<{
        qc?: Array<{ kind: string; assetPath: string; clipId?: string; startMs?: number }>
      }>('timelines/preflight', { timelineId: saved.id, qc: true })
      const black = checked.qc?.find(issue => issue.kind === 'black')
      expect(black).toBeTruthy()
      expect(black!.assetPath).toBe('black.mp4')
      // 素材内 0ms 对应片段起点 1000ms
      expect(black!.clipId).toBe('c1')
      expect(black!.startMs).toBe(1000)
    } finally {
      await rm(outputsDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  }, 60_000)

  it('locale=en 时时间轴校验与导出前检查返回英文提示，默认仍为中文', async () => {
    const { ok, store, project } = await harness()
    const saved = await store.saveTimeline({ projectId: project.id, tracks: [] })
    const zh = await ok<{ summaryLine: string; issues: Array<{ code: string; message: string }> }>(
      'timelines/preflight', { timelineId: saved.id },
    )
    const en = await ok<{ summaryLine: string; issues: Array<{ code: string; message: string }> }>(
      'timelines/preflight', { timelineId: saved.id, locale: 'en' },
    )
    expect(zh.issues.map(issue => issue.code)).toEqual(en.issues.map(issue => issue.code))
    expect(zh.issues[0]?.message).toContain('视频轨是空的')
    expect(en.issues[0]?.message).toContain('The video track is empty')
    expect(en.summaryLine).toContain('Not recommended yet (1 issue(s) to fix)')
    expect(/[\u4e00-\u9fff]/.test(en.summaryLine + en.issues.map(i => i.message).join(''))).toBe(false)
    const validated = await ok<{ issues: Array<{ message: string }> }>(
      'timelines/validate', { timelineId: saved.id, locale: 'en' },
    )
    expect(validated.issues[0]?.message).toContain('The video track is empty')
  })

  it('generates episodes → segments → shots in one call (rules fallback)', async () => {
    const { ok, store, project } = await harness({ llm: failingLlm })
    const result = await ok<{
      episodes: Array<{ id: string; no: number; script: { text: string }; segments: Array<{ id: string; order: number; storyboardId?: string }>; storyboards: Array<{ shots: Array<{ order: number }> }> }>
    }>('episodes/generate', {
      projectId: project.id,
      ...withFallbackModel,
      script: '第一场 雨夜。第二场 天台。第三场 地铁。第四场 片场。',
      episodes: 2,
      segments: 2,
      shots: 2,
      shotDurationSec: 4,
    })
    // 集号默认从 0 起，段 / 镜顺序恒为 1..n
    expect(result.episodes.map(episode => episode.no)).toEqual([0, 1])
    expect(result.episodes.every(episode => episode.script.text !== '')).toBe(true)
    expect(result.episodes.every(episode => episode.segments.length === 2)).toBe(true)
    expect(result.episodes.every(episode => episode.segments.map(segment => segment.order).join(',') === '1,2')).toBe(true)
    expect(result.episodes.every(episode => episode.storyboards.length === 2)).toBe(true)
    // 规则分镜不注水：句子不够时以句子数为准，但顺序号恒为 1..n
    expect(result.episodes.every(episode => episode.storyboards.every(storyboard => (
      storyboard.shots.length > 0
      && storyboard.shots.every((shot, index) => shot.order === index + 1)
    )))).toBe(true)
    expect((await store.listEpisodes(project.id)).map(episode => episode.no)).toEqual([0, 1])
  })

  it('pre-fills unambiguous refs and rule-based per-second frames on generation', async () => {
    const { ok, store, project } = await harness({ llm: failingLlm })
    await store.createResource({ projectId: project.id, kind: 'role', name: '林夏' })
    await store.createResource({ projectId: project.id, kind: 'scene', name: '雨夜街道' })
    const result = await ok<{
      episodes: Array<{ storyboards: Array<{ shots: Array<{
        refs: Array<{ kind: string; id: string }>
        frames?: Array<{ second: number; framePrompt: string }>
        framesSource?: string
      }> }> }>
    }>('episodes/generate', {
      projectId: project.id,
      ...withFallbackModel,
      script: '林夏走进雨夜街道。她停下脚步。远处传来脚步声。',
      episodes: 1,
      segments: 1,
      shots: 1,
      shotDurationSec: 3,
    })
    const shots = result.episodes[0]!.storyboards.flatMap(storyboard => storyboard.shots)
    expect(shots.length).toBeGreaterThan(0)
    // 无歧义的资源按名称命中，且引用 id 与资源库一致
    const resourceIds = (await store.listResources(project.id)).map(resource => resource.id)
    const linked = shots.flatMap(shot => shot.refs.map(ref => ref.id))
    expect(linked.length).toBeGreaterThan(0)
    expect(linked.every(id => resourceIds.includes(id))).toBe(true)
    // 每镜逐秒帧从 1 连续到时长，来源标记为规则拆分
    for (const shot of shots) {
      expect(shot.framesSource).toBe('rule')
      expect(shot.frames?.map(frame => frame.second)).toEqual([1, 2, 3])
      expect(shot.frames?.every(frame => frame.framePrompt !== '')).toBe(true)
    }
  })

  it('fills the target episode first, then creates siblings', async () => {
    const { ok, store, project } = await harness({ llm: failingLlm })
    const target = await store.createEpisode(project.id, {})
    const result = await ok<{ episodes: Array<{ id: string; no: number; segments: unknown[] }> }>('episodes/generate', {
      projectId: project.id,
      ...withFallbackModel,
      episodeId: target.id,
      script: '第一场。第二场。',
      episodes: 2,
      segments: 1,
      shots: 1,
    })
    expect(result.episodes.map(episode => episode.no)).toEqual([0, 1])
    expect(result.episodes[0]!.id).toBe(target.id)
    expect(result.episodes[0]!.segments).toHaveLength(1)
  })

  it('refuses generation without a script or an idea', async () => {
    const { handler, project } = await harness()
    const result = await handler('episodes/generate', { projectId: project.id }, new AbortController().signal, {} as never)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toContain('请先写剧本')
  })

  it('refuses a brief-only request when no text model is available', async () => {
    const { handler, project } = await harness()
    const result = await handler('episodes/generate', { projectId: project.id, brief: '雨夜追逐' }, new AbortController().signal, {} as never)
    expect(result.ok).toBe(false)
    // 已移除「无模型走规则」：一句话创意没有模型就无法生成剧本
    if (!result.ok) expect(result.error.message).toContain('请先配置文本模型')
  })

  it('lets the text model write the script and the whole hierarchy', async () => {
    const raw = JSON.stringify({
      episodes: [{
        title: '雨夜',
        script: '第一集正文',
        segments: [
          { promptText: '街口', shots: [{ shot: '撑伞', imagePrompt: '雨夜街口', videoPrompt: '撑伞走来' }] },
          { promptText: '天台', shots: [{ shot: '抬头', imagePrompt: '天台风', videoPrompt: '抬头' }] },
        ],
      }],
    })
    let calls = 0
    const llm = {
      prepareCall: async () => ({
        config: {},
        stream: async function* () {
          calls += 1
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: raw }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: raw } }
          yield { type: 'finish', reason: 'stop' }
        },
      }),
    }
    const { ok, project } = await harness({ llm })
    const result = await ok<{
      episodes: Array<{ title: string; script: { text: string }; segments: unknown[]; storyboards: Array<{ shots: Array<{ order: number }> }> }>
    }>('episodes/generate', {
      projectId: project.id,
      brief: '雨夜追逐',
      provider: 'deepseek',
      model: 'deepseek-chat',
      episodes: 1,
      segments: 2,
      shots: 1,
    })
    // 结构解码只用第一次模型调用；其余调用来自内嵌的资产富化（角色/场景/服装/道具提取）
    expect(calls).toBeGreaterThanOrEqual(1)
    expect(result.episodes).toHaveLength(1)
    expect(result.episodes[0]!.title).toBe('第一集：雨夜')
    expect(result.episodes[0]!.script.text).toBe('第一集正文')
    expect(result.episodes[0]!.segments).toHaveLength(2)
    expect(result.episodes[0]!.storyboards).toHaveLength(2)
  })

  it('falls back to rules when the text model fails but a script exists', async () => {
    const llm = {
      prepareCall: async () => ({
        config: {},
        stream: async function* () {
          throw new Error('模型不可用')
        },
      }),
    }
    const { ok, project } = await harness({ llm })
    const result = await ok<{ episodes: Array<{ segments: unknown[] }> }>('episodes/generate', {
      projectId: project.id,
      script: '第一场。第二场。',
      provider: 'deepseek',
      model: 'deepseek-chat',
      episodes: 1,
      segments: 1,
      shots: 1,
    })
    expect(result.episodes).toHaveLength(1)
    expect(result.episodes[0]!.segments).toHaveLength(1)
  })

  it('inherits image / video / skill defaults and matches project resources', async () => {
    const { ok, store, project } = await harness({ llm: failingLlm })
    // 资源带备注：规则拆分把角色 / 场景提示带进分镜；无备注的资源同样可用
    await store.createResource({ projectId: project.id, kind: 'role', name: '林夏', note: '红围巾' })
    await store.createResource({ projectId: project.id, kind: 'scene', name: '天台' })
    const result = await ok<{ episodes: Array<{ segments: Array<{ promptText: string; imageModel?: string; videoModel?: string; skillId?: string }> }> }>(
      'episodes/generate',
      {
        projectId: project.id,
        ...withFallbackModel,
        script: '林夏走在雨里。她抬头看霓虹。',
        episodes: 1,
        segments: 1,
        shots: 1,
        imageModel: 'img-model',
        videoModel: 'video-model',
        skillId: 'skill-1',
      },
    )
    const segment = result.episodes[0]!.segments[0]!
    expect(segment.imageModel).toBe('img-model')
    expect(segment.videoModel).toBe('video-model')
    expect(segment.skillId).toBe('skill-1')
    expect(segment.promptText).toContain('林夏')
    // 空串表示"不指定"，不落成空字段
    const bare = await ok<{ episodes: Array<{ segments: Array<{ imageModel?: string }> }> }>('episodes/generate', {
      projectId: project.id, ...withFallbackModel, script: '一句。', episodes: 1, segments: 1, shots: 1, imageModel: '',
    })
    expect(bare.episodes[0]!.segments[0]!.imageModel).toBeUndefined()
  })

  it('reports a missing project id after drafting', async () => {
    const { handler } = await harness({ llm: failingLlm })
    // 不传取消信号同样可用（signal 可选）；模型检查通过后走规则回落，再到落库阶段报缺 projectId
    const result = await handler('episodes/generate', { ...withFallbackModel, script: '一句。' }, undefined as never, {} as never)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toMatch(/projectId|项目|缺少/)
  })

  it('writes the model draft into the target episode and keeps zero-shot segments', async () => {
    const raw = JSON.stringify({
      episodes: [{
        title: '天台',
        script: '目标集正文',
        segments: [
          { promptText: '空段', shots: [] },
          { promptText: '有镜', shots: [{ imagePrompt: '天台', videoPrompt: '抬头' }] },
        ],
      }],
    })
    const llm = {
      prepareCall: async () => ({
        config: {},
        stream: async function* () {
          yield { type: 'text-delta', index: 0, text: raw }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: raw } }
        },
      }),
    }
    const { ok, store, project } = await harness({ llm })
    const target = await store.createEpisode(project.id, {})
    const result = await ok<{
      episodes: Array<{ id: string; title: string; script: { text: string }; segments: unknown[]; storyboards: Array<{ shots: unknown[] }> }>
    }>('episodes/generate', {
      projectId: project.id,
      episodeId: target.id,
      script: '旧正文',
      provider: 'deepseek',
      model: 'deepseek-chat',
      episodes: 1,
      segments: 2,
      shots: 1,
    })
    expect(result.episodes[0]!.id).toBe(target.id)
    expect(result.episodes[0]!.title).toBe('第一集：天台')
    expect(result.episodes[0]!.script.text).toBe('目标集正文')
    expect(result.episodes[0]!.segments).toHaveLength(2)
    // 零镜分段不建分镜记录
    expect(result.episodes[0]!.storyboards).toHaveLength(1)
  })

  it('rethrows model failures when there is no script to fall back to', async () => {
    const llm = {
      prepareCall: async () => ({
        config: {},
        stream: async function* () {
          throw new Error('模型挂了')
        },
      }),
    }
    const { handler, project } = await harness({ llm })
    const result = await handler(
      'episodes/generate',
      { projectId: project.id, brief: '雨夜追逐', provider: 'deepseek', model: 'deepseek-chat' },
      new AbortController().signal,
      {} as never,
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toContain('模型挂了')
  })

  it('bulk-registers outputs and imports external files (A152)', async () => {
    const { ok, outputsDir, project } = await harness()

    // 批量登记（一次调用多条的路径）
    const bulk = await ok<{ created: number; assets: Array<{ path: string }> }>('assets/attach-many', {
      projectId: project.id,
      items: [{ path: join(outputsDir, 'clip.mp4'), kind: 'video', bytes: 3 }],
    })
    expect(bulk.created).toBe(1)
    expect(bulk.assets[0]?.path).toBe(join(outputsDir, 'clip.mp4'))

    // 外部文件导入：复制进 outputs 才能走 /outputs 预览
    const sourceDir = await mkdtemp(join(tmpdir(), 'dsh-import-'))
    const source = join(sourceDir, 'outside.png')
    await writeFile(source, 'png-bytes')
    await writeFile(join(sourceDir, 'notes.txt'), 'text') // 存在但扩展名不支持 → 应被跳过并说明原因
    const imported = await ok<{ imported: number; assets: Array<{ path: string }>; skipped: Array<{ path: string; reason: string }> }>(
      'media/import',
      { projectId: project.id, paths: [source, join(sourceDir, 'missing.png'), join(sourceDir, 'notes.txt')] },
    )
    expect(imported.imported).toBe(1)
    expect(imported.assets[0]?.path.startsWith(outputsDir)).toBe(true)
    expect(imported.skipped.length).toBe(2)
    expect(imported.skipped.some(entry => entry.reason.includes('不支持的扩展名'))).toBe(true)

    // `F12`：音频也在可导入之列，且登记的是 audio 而不是被当成视频
    const voice = join(sourceDir, 'voice.wav')
    await writeFile(voice, 'RIFF')
    const audio = await ok<{ imported: number; assets: Array<{ kind: string; path: string }> }>(
      'media/import', { projectId: project.id, paths: [voice] },
    )
    expect(audio.imported).toBe(1)
    expect(audio.assets[0]?.kind).toBe('audio')
  })

  it('creates the outputs directory on import when it does not exist yet', async () => {
    // 复现 Windows 上的真实故障：outputsDir 父级存在、outputs 子目录缺失，
    // 旧实现 copyFile 直接 ENOENT。导入前应先 mkdir。
    const base = await mkdtemp(join(tmpdir(), 'dsh-cov-nodir-'))
    const outputsDir = join(base, 'nested', 'outputs') // 故意不存在
    const { ok } = await harness({ outputsDir })
    const source = join(base, 'outside.png')
    await writeFile(source, 'png-bytes')
    const imported = await ok<{ imported: number; assets: Array<{ path: string }> }>(
      'media/import', { projectId: (await ok<{ project: { id: string } }>('projects/create', { name: '建目录项目' })).project.id, paths: [source] },
    )
    expect(imported.imported).toBe(1)
    expect(imported.assets[0]?.path.startsWith(outputsDir)).toBe(true)
  })

  it('keeps a reference image on resources (A153)', async () => {
    const { ok, project } = await harness()
    const created = await ok<{ resource: { id: string; assetPath?: string } }>('resources/create', {
      projectId: project.id, kind: 'role', name: '小雨', assetPath: '/tmp/outputs/ref.png',
    })
    expect(created.resource.assetPath).toBe('/tmp/outputs/ref.png')

    // 只改名字/备注时，参考图要保留
    const renamed = await ok<{ resource: { name: string; assetPath?: string } }>('resources/update', {
      id: created.resource.id, name: '小雨（红衣）', note: '女主角',
    })
    expect(renamed.resource.name).toBe('小雨（红衣）')
    expect(renamed.resource.assetPath).toBe('/tmp/outputs/ref.png')

    // 显式 null 才清除
    const cleared = await ok<{ resource: { assetPath?: string } }>('resources/update', {
      id: created.resource.id, assetPath: null,
    })
    expect(cleared.resource.assetPath).toBeUndefined()
  })

  it('removes assets in bulk (A-2)', async () => {
    const { ok, project, outputsDir } = await harness()
    const attached = await ok<{ asset: { id: string } }>('assets/attach', { projectId: project.id, path: join(outputsDir, 'clip.mp4'), kind: 'video' })
    const bulk = await ok<{ removed: number; skipped: Array<{ id: string }> }>('assets/remove-many', { ids: [attached.asset.id, 'ast-missing'], force: true })
    expect(bulk.removed).toBe(1)
    expect(bulk.skipped.length).toBe(1)
  })

  it('stores multiple reference images on a resource (A-3)', async () => {
    const { ok, project } = await harness()
    const created = await ok<{ resource: { id: string; assetPaths?: string[] } }>('resources/create', {
      projectId: project.id, kind: 'role', name: '小雨', assetPaths: ['/o/a.png', '/o/b.png'],
    })
    expect(created.resource.assetPaths).toEqual(['/o/a.png', '/o/b.png'])
    const cleared = await ok<{ resource: { assetPaths?: string[] } }>('resources/update', { id: created.resource.id, assetPaths: null })
    expect(cleared.resource.assetPaths).toBeUndefined()
  })

  it('splits and copies clips over RPC (A-9)', async () => {
    const { ok, store, project, outputsDir } = await harness()
    const saved = await store.saveTimeline({
      projectId: project.id,
      tracks: [{ id: 'v1', kind: 'video', clips: [{ id: 'c1', assetPath: join(outputsDir, 'clip.mp4'), startMs: 0, durationMs: 2000 }] }],
    })
    const split = await ok<{ timeline: { tracks: Array<{ clips: Array<{ id: string; durationMs: number }> }> }; leftId: string; rightId: string }>(
      'timelines/split-clip', { timelineId: saved.id, clipId: 'c1', atMs: 800 },
    )
    expect(split.timeline.tracks[0]!.clips.length).toBe(2)
    expect(split.leftId).toBe('c1')
    expect(split.rightId).not.toBe('c1')

    const copied = await ok<{ timeline: { tracks: Array<{ clips: unknown[] }> } }>(
      'timelines/copy-clip', { timelineId: saved.id, clipId: split.rightId },
    )
    expect(copied.timeline.tracks[0]!.clips.length).toBe(3)
  })

  it('refuses to compose without a generation adapter instead of faking success (A-4)', async () => {
    const { handler, project } = await harness()
    const result = await handler('media/compose', { projectId: project.id, prompt: '小雨在雨夜街头', resourceIds: [] }, new AbortController().signal)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.message).toContain('生成能力未装配')
    }
  })

  it('saves/lists/removes prompts and refuses extraction without any model (A-5)', async () => {
    const { ok, handler } = await harness()
    const saved = await ok<{ prompt: { id: string; name: string } }>('prompts/save', { name: '雨夜', text: '雨夜霓虹街头，电影感' })
    expect(saved.prompt.name).toBe('雨夜')
    expect((await ok<{ prompts: unknown[] }>('prompts/list')).prompts.length).toBe(1)
    expect((await ok<{ removed: boolean }>('prompts/remove', { id: saved.prompt.id })).removed).toBe(true)

    const refused = await handler('prompts/extract', { path: '/tmp/whatever.png' }, new AbortController().signal, {} as never)
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error.message).toContain('请选择文本模型')

    // 选了模型但宿主没装文本模型服务：同样如实报错，不伪造结果
    const noService = await handler('prompts/extract', {
      path: '/tmp/whatever.png', provider: 'fake', model: 'fake-text',
    }, new AbortController().signal, {} as never)
    expect(noService.ok).toBe(false)
    if (!noService.ok) expect(noService.error.message).toContain('文本模型服务')
  })
})

describe('entities/extract (B-23)', () => {
  it('refuses an empty script or a missing text model', async () => {
    const { handler } = await harness()
    const empty = await handler('entities/extract', { category: 'role', script: '  ' }, new AbortController().signal, {} as never)
    expect(empty.ok).toBe(false)
    if (!empty.ok) expect(empty.error.message).toContain('请先把剧本写进当前集')

    const noModel = await handler('entities/extract', { category: 'role', script: '林夏撑伞走来。' }, new AbortController().signal, {} as never)
    expect(noModel.ok).toBe(false)
    if (!noModel.ok) expect(noModel.error.message).toContain('请选择文本模型')
  })

  it('refuses an unknown category instead of silently picking one', async () => {
    const { handler } = await harness()
    const result = await handler('entities/extract', { category: 'brand', script: '林夏撑伞走来。' }, new AbortController().signal, {} as never)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toContain('未知的提取分区')
  })

  it('returns parsed candidates from the text model', async () => {
    const raw = '```json\n[{"name":"林夏","note":"二十岁，红伞"},{"name":"林夏","note":"重复"},{"name":"老周","note":""}]\n```'
    const prompts: string[] = []
    const llm = {
      prepareCall: async () => ({
        config: {},
        stream: async function* (options: { messages: Array<{ content: Array<{ text?: string }> }> }) {
          prompts.push(options.messages[0]?.content[0]?.text ?? '')
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: raw }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: raw } }
          yield { type: 'finish', reason: 'stop' }
        },
      }),
    }
    const { ok } = await harness({ llm })
    const result = await ok<{ items: Array<{ name: string; note: string }> }>('entities/extract', {
      category: 'role',
      script: '雨夜街头，林夏撑伞走来。老周在屋檐下等她。',
      provider: 'deepseek',
      model: 'deepseek-chat',
      instructions: '只提取有台词的人物',
    })
    expect(result.items).toEqual([
      { name: '林夏', note: '二十岁，红伞' },
      { name: '老周', note: '' },
    ])
    // 提示词带上了分区要求、用户补充的角色提取要求与剧本原文
    expect(prompts[0]).toContain('只提取剧本里有名字')
    expect(prompts[0]).toContain('只提取有台词的人物')
    expect(prompts[0]).toContain('老周在屋檐下等她')
  })

  it('服装提取第一次返回分组标题（格式跑偏）时重试，第二次拿到真正的服装', async () => {
    // 第一次模拟上次线上事故：模型返回「主要人物表/时间与地点节奏」这种分组标题，
    // 解析会失败；验证被纳入重试后，第二次正常返回服装数组。
    const bad = JSON.stringify([
      { name: '主要人物表', note: '每个人物依次列出①本体锁定' },
      { name: '时间与地点节奏', note: '逐场按时间跟随' },
    ])
    const good = JSON.stringify([
      { name: '展昭·御前带刀护卫官袍', note: '穿着者=展昭；绯红圆领官袍' },
      { name: '白玉堂·锦毛鼠夜行装', note: '穿着者=白玉堂；玄黑紧袖夜行衣' },
    ])
    let callCount = 0
    const llm = {
      prepareCall: async () => ({
        config: {},
        stream: async function* () {
          callCount += 1
          const raw = callCount === 1 ? bad : good
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: raw }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: raw } }
        },
      }),
    }
    const { ok } = await harness({ llm })
    const result = await ok<{ items: Array<{ name: string; note: string }> }>('entities/extract', {
      category: 'costume',
      script: '展昭封御前带刀护卫，白玉堂怒闯东京。',
      provider: 'deepseek', model: 'deepseek-chat',
    })
    expect(callCount).toBe(2)
    expect(result.items.map(item => item.name)).toEqual([
      '展昭·御前带刀护卫官袍', '白玉堂·锦毛鼠夜行装',
    ])
  })

  it('prompts/generate 给单个主体写提示词，缺主体或缺模型都如实拒绝', async () => {
    const { handler } = await harness()
    const noSubject = await handler('prompts/generate', {
      provider: 'deepseek', model: 'deepseek-chat',
    }, new AbortController().signal, {} as never)
    expect(noSubject.ok).toBe(false)
    if (!noSubject.ok) expect(noSubject.error.message).toContain('主体名称')

    const noModel = await handler('prompts/generate', { subject: '林夏' }, new AbortController().signal, {} as never)
    expect(noModel.ok).toBe(false)
    if (!noModel.ok) expect(noModel.error.message).toContain('请选择文本模型')

    const written: string[] = []
    const llm = {
      prepareCall: async () => ({
        config: {},
        stream: async function* (options: { messages: Array<{ content: Array<{ text?: string }> }> }) {
          written.push(options.messages[0]?.content[0]?.text ?? '')
          const text = '林夏：二十岁，短发，红色雨衣，冷色路灯下的电影感近景'
          yield { type: 'text-delta', index: 0, text }
          yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        },
      }),
    }
    const ready = await harness({ llm })
    const result = await ready.ok<{ text: string }>('prompts/generate', {
      subject: '林夏',
      kind: 'role',
      note: '二十岁，红伞',
      instructions: '偏电影感',
      provider: 'deepseek',
      model: 'deepseek-chat',
    })
    expect(result.text).toContain('林夏')
    // 主体、剧本线索与额外要求都进了提示词；宿主不自己落库
    expect(written[0]).toContain('林夏')
    expect(written[0]).toContain('二十岁，红伞')
    expect(written[0]).toContain('偏电影感')
    expect((await ready.ok<{ prompts: unknown[] }>('prompts/list')).prompts).toHaveLength(0)
  })

  it('集生成段时顺带出分镜，并把模型给的分镜字段写进每一镜', async () => {
    const raw = JSON.stringify([{
      promptText: '雨夜街头，小雨撑伞走来',
      durationSec: 10,
      shotSize: '中景', lighting: '冷蓝月光', dialogue: '', sound: '雨声', camera: '缓慢推近',
    }])
    const llm = {
      prepareCall: async () => ({
        config: {},
        stream: async function* () {
          yield { type: 'text-delta', index: 0, text: raw }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: raw } }
        },
      }),
    }
    const { ok, store, project } = await harness({ llm })
    const episode = await store.createEpisode(project.id, {})
    await store.updateEpisode(episode.id, { script: { text: '雨夜街头，小雨撑伞走来' } })
    const result = await ok<{
      created: Array<{ id: string; durationSec: number }>
    }>('episodes/split', {
      episodeId: episode.id, provider: 'deepseek', model: 'deepseek-chat',
    })
    expect(result.created).toHaveLength(1)
    const saved = await store.getEpisode(episode.id)
    expect(saved.segments).toHaveLength(1)
    expect(saved.storyboards).toHaveLength(1)
    const shots = saved.storyboards[0]!.shots
    expect(shots.length).toBeGreaterThan(0)
    expect(shots.reduce((sum, shot) => sum + shot.durationSec, 0)).toBe(result.created[0]!.durationSec)
    expect(shots.every(shot => shot.shotSize === '中景' && shot.sound === '雨声')).toBe(true)
    expect(shots.every(shot => shot.finalPrompt?.includes('光照氛围：冷蓝月光') === true)).toBe(true)
  })

  it('exports the screenplay pack (episode table / characters / scenes / continuity) as Markdown', async () => {
    const { ok, store, project } = await harness()
    await store.createResource({
      projectId: project.id, kind: 'role', name: '林夏', note: '湿发，米色风衣',
      roleCard: { identity: '便利店员', secret: '她能听见猫说话' },
    })
    const episode = await store.createEpisode(project.id, {
      title: '雨夜的猫',
      card: { logline: '主角捡到一只会说话的猫', goal: '把猫带回家', paywall: true },
    })
    await store.createSegment(episode.id, {
      promptText: '雨夜街口，林夏推门而入。',
      sceneHeading: { intExt: 'ext', location: '街口', timeOfDay: 'night' },
      charactersPresent: ['林夏'],
    })
    const result = await ok<{ screenplay: { path: string, markdown: string, episodes: number } }>(
      'episodes/export-screenplay', { projectId: project.id },
    )
    expect(result.screenplay.episodes).toBe(1)
    const markdown = await readFile(result.screenplay.path, 'utf8')
    expect(markdown).toContain('# 覆盖测试 · 编剧协作包')
    expect(markdown).toContain('| 第 1 集 | 雨夜的猫 | 主角捡到一只会说话的猫 | 把猫带回家 | — | — | — | 是 |')
    expect(markdown).toContain('### 林夏')
    expect(markdown).toContain('| 第 1 集 | 1 | 外景 · 街口 · night | 林夏 | 0 |')
    expect(markdown).toContain('**谁知道什么**')
    expect(markdown).toContain('**时间线**')
  })

  it('exposes one-click publish progress query and safe cancel endpoints', async () => {
    const { ok } = await harness()
    const status = await ok<{ progress?: { jobId: string, percent: number, finished: boolean } }>(
      'publish/one-click-status', { jobId: 'not-exist' },
    )
    expect(status.progress).toBeUndefined()
    const cancel = await ok<{ stopped: boolean }>('publish/one-click-cancel', { jobId: 'not-exist' })
    expect(cancel.stopped).toBe(false)

    // 不可达 CDP 端点时快速结束，返回值必须带 jobId 供面板查询进度
    const result = await ok<{ jobId: string, status: string }>('publish/one-click', {
      jobId: 'cdp-progress-test', platform: 'douyin', videoPath: 'missing.mp4',
      copy: { title: 't', description: 'd', tags: [] }, allowPublish: false,
      endpoint: 'http://127.0.0.1:1',
    })
    expect(result.jobId).toBe('cdp-progress-test')
    const finished = await ok<{ progress?: { jobId: string, percent: number, finished: boolean, status: string } }>(
      'publish/one-click-status', { jobId: 'cdp-progress-test' },
    )
    expect(finished.progress?.jobId).toBe('cdp-progress-test')
    expect(finished.progress?.finished).toBe(true)
    // locale=en 透传到宿主，返回英文原因而非中英混排
    const en = await ok<{ stopReason: string, jobId: string }>('publish/one-click', {
      jobId: 'cdp-locale-test', platform: 'douyin', videoPath: 'missing.mp4',
      copy: { title: 't', description: 'd', tags: [] }, allowPublish: false,
      endpoint: 'http://127.0.0.1:1', locale: 'en',
    })
    expect(en.stopReason).toMatch(/Video file is missing/)
    expect(en.stopReason).not.toMatch(/[\u4e00-\u9fff]/)
  })
})

describe('客户端 locale 透传（领域提示双语）', () => {
  it('rhythmCheck 与 preflightTimeline 把 locale 带进对应端点', async () => {
    const calls: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const api = createWorkbenchApi({
      rpc: {
        call: async (_channel: string, endpoint: string, payload: Record<string, unknown>) => {
          calls.push({ endpoint, payload })
          if (endpoint === 'episodes/rhythm-check') {
            return { ok: true, value: { findings: [], checkedEpisodes: 0, skipped: [], limits: {} } }
          }
          if (endpoint === 'background/submit') {
            return {
              ok: true,
              value: {
                job: {
                  schemaVersion: 1, id: 'bg-1', kind: 'text', lane: 'text',
                  endpoint: String(payload['endpoint']), payload: payload['payload'], status: 'queued',
                  createdAt: '2026-12-26T00:00:00.000Z', updatedAt: '2026-12-26T00:00:00.000Z',
                },
              },
            }
          }
          if (endpoint === 'background/get') {
            return {
              ok: true,
              value: {
                job: {
                  schemaVersion: 1, id: 'bg-1', kind: 'text', lane: 'text',
                  endpoint: 'timelines/preflight', payload: {}, status: 'succeeded',
                  result: { ok: true, issues: [], summaryLine: 'Ready to export' },
                  createdAt: '2026-12-26T00:00:00.000Z', updatedAt: '2026-12-26T00:00:00.000Z',
                },
              },
            }
          }
          return { ok: false, error: { message: `unexpected endpoint ${endpoint}` } }
        },
      },
    } as never)
    await api.rhythmCheck({ projectId: 'prj-1', locale: 'en' })
    await api.preflightTimeline('tl-1', { qc: true, locale: 'en' })
    expect(calls[0]).toEqual({
      endpoint: 'episodes/rhythm-check', payload: { projectId: 'prj-1', locale: 'en' },
    })
    expect(calls[1]).toEqual({
      endpoint: 'background/submit',
      payload: { endpoint: 'timelines/preflight', payload: { timelineId: 'tl-1', qc: true, locale: 'en' } },
    })
  })
})
