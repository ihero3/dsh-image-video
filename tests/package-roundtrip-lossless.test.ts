/**
 * 项目包**往返无损**（P2-3 L1 / L2 的地基）。
 *
 * 为什么单独一条：清单里每个字段都要「导出写得进、导入接得住」。历史上有两次就是漏接 ——
 * `A26` 的 `exportFormat`/`normalizeLoudness`、`A42` 的 `burnLanguage`，导入后被静默重置成默认值，
 * 直到用户发现「导进来的片子变成 720p30 了」。这类漏法**不会报错**，只会悄悄丢数据。
 *
 * 做法：造一个每个可选字段都填满的项目 → 导出 → 导入到全新工作台 → 再导出，
 * 把「本机 id / 路径 / 时间戳」这些合法差异抹掉后，两份清单**必须完全相等**。
 * 以后谁往 manifest 加字段却忘了在 `importProjectPackage` 里接收，这条用例立刻红。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { PromptLibrary } from '../src/workbench/prompts.ts'
import { exportProjectPackage, importProjectPackage } from '../src/workbench/package.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import type { ProjectPackageManifest } from '../src/workbench/package.ts'

const dirs: string[] = []
afterAll(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))) })

async function temp(prefix: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), prefix))
  dirs.push(directory)
  return directory
}

/** 把素材路径换成 `#n` 令牌：两次导出的绝对路径必然不同，但指向关系必须一致。 */
function maskPaths<T>(value: T, tokens: ReadonlyMap<string, string>): T {
  if (typeof value === 'string') return (tokens.get(value) ?? value) as unknown as T
  if (Array.isArray(value)) return value.map(item => maskPaths(item, tokens)) as unknown as T
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, maskPaths(item, tokens)]),
    ) as unknown as T
  }
  return value
}

/** 抹掉合法差异（id / 路径 / 时间戳），只留会丢的语义。 */
function canonical(manifest: ProjectPackageManifest): unknown {
  // 令牌只给「真的进包」的素材编，用 **sha256 前缀**而不是序号：
  // `listAssets` 返回顺序按路径排序，导入后路径前缀换成了新 id，序号会错位，校验和则跟着字节走。
  const tokens = new Map<string, string>()
  manifest.assets
    .filter(asset => asset.file !== undefined)
    .forEach(asset => { tokens.set(asset.originPath, `#${(asset.sha256 ?? '').slice(0, 12)}`) })
  const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name)
  return {
    // 导入会给项目名加「（导入）」后缀；除此以外名字必须一致
    project: { name: manifest.project.name.replace(/(（导入）)( \d+)?$/, '') },
    assets: manifest.assets
      .map(asset => ({ kind: asset.kind, bytes: asset.bytes, prompt: asset.prompt ?? null, inPackage: asset.file !== undefined }))
      .sort((a, b) => `${a.kind}|${a.bytes}|${a.prompt}`.localeCompare(`${b.kind}|${b.bytes}|${b.prompt}`)),
    missingCount: manifest.missing.length,
    summary: {
      assets: manifest.summary.assets,
      timelines: manifest.summary.timelines,
      workflows: manifest.summary.workflows,
      totalDurationMs: manifest.summary.totalDurationMs,
      missing: manifest.summary.missing,
    },
    resources: manifest.resources
      .map(resource => ({
        kind: resource.kind,
        name: resource.name,
        note: resource.note ?? null,
        folder: resource.folder ?? null,
        assetPath: resource.assetPath === undefined ? null : maskPaths(resource.assetPath, tokens),
        assetPaths: resource.assetPaths === undefined ? null : maskPaths(resource.assetPaths, tokens),
        keyframes: resource.keyframes ?? null,
        scope: resource.scope,
      }))
      .sort(byName),
    timelines: manifest.timelines
      .map(timeline => ({
        name: timeline.name,
        frameRate: timeline.frameRate,
        burnSubtitles: timeline.burnSubtitles,
        burnLanguage: timeline.burnLanguage ?? null,
        normalizeLoudness: timeline.normalizeLoudness ?? null,
        exportFormat: timeline.exportFormat ?? null,
        tracks: maskPaths(timeline.tracks, tokens),
      }))
      .sort(byName),
    workflows: manifest.workflows
      .map(workflow => ({
        name: workflow.name,
        nodes: maskPaths(workflow.nodes, tokens),
        edges: workflow.edges,
      }))
      .sort(byName),
    exportPresets: manifest.exportPresets
      .map(preset => ({ name: preset.name, width: preset.width, height: preset.height, frameRate: preset.frameRate, bitrateKbps: preset.bitrateKbps ?? null }))
      .sort(byName),
    prompts: manifest.prompts
      .map(prompt => ({ name: prompt.name, text: prompt.text, category: prompt.category ?? null }))
      .sort(byName),
    tasks: manifest.tasks
      .map(task => ({ kind: task.kind, model: task.model ?? null, prompt: task.prompt ?? null, provider: task.provider ?? null }))
      .sort((a, b) => `${a.kind}|${a.prompt}`.localeCompare(`${b.kind}|${b.prompt}`)),
  }
}

describe('项目包往返无损（P2-3 地基）', () => {
  it('导出 → 导入 → 再导出：除 id / 路径 / 时间戳外，清单语义完全一致', async () => {
    const sourceStore = new WorkbenchStore({ directory: await temp('dsh-rt-store-') })
    const sources = await temp('dsh-rt-src-')
    const promptLibrary = new PromptLibrary({ directory: await temp('dsh-rt-prompts-') })
    const project = await sourceStore.createProject('往返项目')

    // 素材：一张图（带提示词）、两段视频（第三个用来验证多条目顺序与提示词空值）
    const still = join(sources, 'hero.png')
    const clip = join(sources, 'clip.mp4')
    const extra = join(sources, 'extra.mp4')
    await writeFile(still, 'image-bytes')
    await writeFile(clip, 'video-bytes')
    await writeFile(extra, 'extra-bytes')
    await sourceStore.attachAsset({ projectId: project.id, path: still, kind: 'image', prompt: '正面定妆' })
    await sourceStore.attachAsset({ projectId: project.id, path: clip, kind: 'video', prompt: '齿轮特写' })
    await sourceStore.attachAsset({ projectId: project.id, path: extra, kind: 'video' })

    // 资源：带分类 + 单/多张参考图的角色、带轨迹关键帧的运动资源、带备注的风格
    await sourceStore.createResource({
      projectId: project.id, kind: 'role', name: '阿岩', note: '主角', folder: '角色',
      assetPath: still, assetPaths: [still],
    })
    await sourceStore.createResource({
      projectId: project.id, kind: 'motion-track', name: '推镜',
      keyframes: [{ tMs: 0, x: 0, y: 0, scale: 1 }, { tMs: 500, x: 0.2, y: 0.8, scale: 1.4 }],
    })
    await sourceStore.createResource({ projectId: project.id, kind: 'style', name: '赛博风', note: '冷色霓虹' })

    // 时间轴：每个可选字段都填上（这几项历史上都被漏接过）
    await sourceStore.saveTimeline({
      projectId: project.id, name: '成片', frameRate: 24, burnSubtitles: false,
      exportFormat: { width: 1920, height: 1080, frameRate: 24, bitrateKbps: 8000 },
      burnLanguage: 'zh', normalizeLoudness: true,
      tracks: [
        {
          id: 'v1', kind: 'video', clips: [{
            id: 'c1', assetPath: clip, shotId: 's1', startMs: 0, durationMs: 2000, inMs: 500,
            speed: 1.5, fade: 200, transition: 'fade', transitionDurationMs: 400,
            crop: { x: 10, y: 20, width: 800, height: 600 },
            keyframes: [{ atMs: 0, opacity: 0, scale: 1, x: 0, y: 0 }, { atMs: 1000, opacity: 1, scale: 1.2, x: 5, y: 0 }],
            color: { preset: 'warm', brightness: 0.1 },
          }],
        },
        { id: 's1', kind: 'subtitle', clips: [{ id: 'c2', text: '第一句', startMs: 0, durationMs: 1200 }] },
      ],
    })

    // 画布：节点参数里也带素材路径（导入必须一起改写，否则节点指向旧机器路径）
    await sourceStore.saveWorkflow({
      projectId: project.id, name: '主流程',
      nodes: [
        { id: 'n1', kind: 'asset-reference', position: { x: 0, y: 0 }, params: { assetId: 'ast-1', path: still } },
        { id: 'n2', kind: 'preview', position: { x: 240, y: 0 }, params: {} },
      ],
      edges: [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' }],
    })

    await sourceStore.saveExportPreset({ name: '我的 4K', width: 3840, height: 2160, frameRate: 30, bitrateKbps: 20000 })
    await promptLibrary.save({ name: '自定提示词', text: '低机位，逆光', category: '镜头' , projectId: project.id })
    await sourceStore.recordTask({
      projectId: project.id, kind: 'image', status: 'succeeded', model: 'seedream-4', prompt: '正面定妆', provider: 'threevideo',
    })
    const usageResource = (await sourceStore.listResources(project.id)).find(resource => resource.name === '阿岩')!
    await sourceStore.recordResourceUsage([{
      resourceId: usageResource.id, projectId: project.id, assetPath: still,
      runId: 'run-1', nodeId: 'n1', at: '2026-12-05T00:00:00.000Z',
    }])

    const firstPack = await temp('dsh-rt-pack1-')
    const { manifest: first } = await exportProjectPackage({
      store: sourceStore, projectId: project.id, targetDir: firstPack,
      promptLibrary, now: () => new Date('2026-12-05T08:00:00.000Z'),
    })

    // 全新工作台 + 全新 outputs：模拟「另一台机器」
    const targetStore = new WorkbenchStore({ directory: await temp('dsh-rt-store2-') })
    const imported = await importProjectPackage({
      store: targetStore, packageDir: firstPack, outputsDir: await temp('dsh-rt-out-'), promptLibrary,
    })
    const secondPack = await temp('dsh-rt-pack2-')
    const { manifest: second } = await exportProjectPackage({
      store: targetStore, projectId: imported.projectId, targetDir: secondPack,
      promptLibrary, now: () => new Date('2026-12-05T09:00:00.000Z'),
    })

    // 导入给项目加「（导入）」后缀，这是唯一的预期差异
    expect(second.project.name).toBe('往返项目（导入）')
    // `summary` 是离线自描述摘要：时钟要跟着注入的 now（曾经写死 `new Date()`，测试无法钉住）
    expect(first.summary.exportedAt).toBe('2026-12-05T08:00:00.000Z')
    expect(first.summary.missing).toBe(0)

    // 资源使用记录：resourceId 必须指向**新**资源，不能留旧 id（否则「用过几次」查不到）
    const importedUsage = await targetStore.listResourceUsage({ projectId: imported.projectId })
    expect(importedUsage).toHaveLength(1)
    const newResources = await targetStore.listResources(imported.projectId)
    expect(newResources.map(resource => resource.id)).toContain(importedUsage[0]?.resourceId)
    expect(importedUsage[0]?.assetPath.startsWith(join(secondPack, '..')) || importedUsage[0]?.assetPath.includes('-hero.png')).toBe(true)

    expect(canonical(second)).toEqual(canonical(first))
  })

  /**
   * 源文件在导出时就没了：清单照样列出该素材（带 originPath、不带 file），
   * 但**导入侧 merge 模式不会重建它**——素材库里没有这条，引用它的片段留着旧机器路径。
   *
   * 这是当前行为，先钉住，免得以后改「缺件占位」时以为在修 bug 却改出回归。
   * 真正要改的口径在 `docs/P2-3-云端协作立项.md` §5.2.3：结构导入允许缺文件，
   * 且必须过 `normalizeTimelineTracks` 白名单（不能是空 assetPath）。
   */
  it('源文件缺失：清单如实记 missing，导入后不重建该素材（当前口径，P2-3 L2 再改）', async () => {
    const sourceStore = new WorkbenchStore({ directory: await temp('dsh-rt2-store-') })
    const sources = await temp('dsh-rt2-src-')
    const pack = await temp('dsh-rt2-pack-')
    const project = await sourceStore.createProject('缺件项目')
    const gone = join(sources, 'gone.mp4')
    await sourceStore.attachAsset({ projectId: project.id, path: gone, kind: 'video' })
    const { manifest } = await exportProjectPackage({
      store: sourceStore, projectId: project.id, targetDir: pack, now: () => new Date('2026-12-05T08:00:00.000Z'),
    })
    expect(manifest.missing).toEqual([gone])
    // 摘要里的 missing 必须是真实计数，不能写死 0（否则离线读清单看不出缺件）
    expect(manifest.summary.missing).toBe(1)

    const targetStore = new WorkbenchStore({ directory: await temp('dsh-rt2-target-') })
    const result = await importProjectPackage({
      store: targetStore, packageDir: pack, outputsDir: await temp('dsh-rt2-out-'),
    })
    expect(result.missing).toEqual([gone])
    expect(await targetStore.listAssets(result.projectId)).toHaveLength(0)
  })
})
