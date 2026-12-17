/**
 * 技能包（`P2-2`）的宿主侧闭环：**一台机器上导出，另一台机器上导入就能用**。
 *
 * 用两套独立的 store / outputs 目录模拟"换机器"：导出侧的库与导入侧的库完全不相干，
 * 导入后仍能用才是验收标准。同时钉住三件事：预检不落地、同 id 生成副本、坏文件报得清楚。
 */
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createWorkbenchHandler } from '../src/host/rpc.ts'
import { WorkbenchStore } from '../src/workbench/store.ts'
import { GenerationRegistry } from '../src/workbench/cancel.ts'
import { WorkflowRunner } from '../src/workbench/runner.ts'
import { RenderRegistry } from '../src/media/render-registry.ts'
import { RenderService } from '../src/media/render.ts'
import { SKILL_PACK_FORMAT_VERSION, skillPackChecksum } from '../src/workbench/skill-pack.ts'
import type { SkillRecord } from '../src/workbench/skills.ts'
import type { ProjectRecord } from '../src/workbench/records.ts'
import type { WorkflowRecord } from '../src/workbench/workflow.ts'

/** 一台"机器"：自己的数据目录、输出目录与 handler。 */
async function machine() {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-image-video-pack-data-'))
  const outputsDir = await mkdtemp(join(tmpdir(), 'dsh-image-video-pack-out-'))
  const store = new WorkbenchStore({ directory: dataDir, now: () => new Date('2026-12-04T00:00:00.000Z') })
  const handler = createWorkbenchHandler({
    provider: 'threevideo', outputsDir, store,
    registry: new GenerationRegistry(),
    runner: new WorkflowRunner({
      store,
      generateImage: { async execute() { return { localPath: join(outputsDir, 'x.png'), bytes: 1 } } },
      generateVideo: { async execute() { return { videoPath: join(outputsDir, 'x.mp4'), bytes: 1 } } },
    }),
    renders: new RenderRegistry({
      render: new RenderService({ outputsDir }),
      registerAsset: async () => undefined,
    }),
    defaults: () => ({
      mediaMode: 'image', imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: null,
      videoProvider: 'threevideo', videoAspectRatio: '16:9', videoDuration: 5,
    }),
  })
  /** 调一个端点；被拒时把错误抛出来（测试要看到原因）。 */
  async function ok<T>(endpoint: string, payload?: unknown): Promise<T> {
    const result = await handler(endpoint, payload, new AbortController().signal, {} as never)
    if (!result.ok) throw new Error(`${endpoint} refused: ${result.error.code} ${result.error.message}`)
    return result.value as T
  }
  return { store, outputsDir, ok }
}

/** 在一台机器上准备：一个项目 + 一条技能 + 一条提示词 + 一个工作流模板。 */
async function seed(target: Awaited<ReturnType<typeof machine>>) {
  const { project } = await target.ok<{ project: ProjectRecord }>('projects/create', { name: '霓虹雨夜' })
  await target.ok<{ skill: SkillRecord }>('skills/save', {
    kind: 'director', name: '狐狸导演', description: '狐狸视角', prompt: '你是狐狸导演……',
  })
  await target.ok('prompts/save', { name: '雨夜开场', text: '霓虹雨夜，街道反光', category: '场景', projectId: project.id })
  const { workflow } = await target.ok<{ workflow: WorkflowRecord }>('workflows/save', {
    projectId: project.id, name: '一镜到底',
    nodes: [{ id: 'n1', kind: 'image-generate', position: { x: 0, y: 0 }, params: { prompt: '雨夜' } }],
    edges: [],
  })
  return { project, workflow }
}

describe('skill pack host round trip (P2-2)', () => {
  it('exports on one machine and imports on another where it is usable', async () => {
    const source = await machine()
    const { project } = await seed(source)
    const exported = await source.ok<{ pack: { path: string; bytes: number; checksum: string; skills: number; prompts: number; workflows: number } }>(
      'skills/export-pack', { projectId: project.id, name: '霓虹包', version: '1.0.0' },
    )
    expect(exported.pack.skills).toBe(1)
    expect(exported.pack.prompts).toBe(1)
    expect(exported.pack.workflows).toBe(1)
    expect(exported.pack.path).toContain('霓虹包-v1.0.0.json')
    expect(exported.pack.path).toContain(join('packages', 'skill-packs'))

    // 落盘内容自洽：格式版本、插件标记、校验和自己的内容算得出来
    const raw = JSON.parse(await readFile(exported.pack.path, 'utf8')) as Record<string, unknown>
    expect(raw.pack).toBe('skill-pack')
    expect(raw.formatVersion).toBe(SKILL_PACK_FORMAT_VERSION)
    expect(skillPackChecksum(raw)).toBe(exported.pack.checksum)

    // ---- 另一台机器：库是空的 ----
    const target = await machine()
    const { project: freshProject } = await target.ok<{ project: ProjectRecord }>('projects/create', { name: '另一台' })
    const inspection = await target.ok<{ inspection: { compatible: boolean; counts: Record<string, number>; conflicts: unknown[] } }>(
      'skills/inspect-pack', { path: exported.pack.path, projectId: freshProject.id },
    )
    expect(inspection.inspection.compatible).toBe(true)
    expect(inspection.inspection.counts).toEqual({ skills: 1, director: 1, reverse: 0, production: 0, prompts: 1, workflows: 1 })
    // 预检只读：目标机只有内置技能，没有任何用户技能
    const before = (await target.ok<{ skills: SkillRecord[] }>('skills/list')).skills
    expect(before.filter(skill => !skill.builtin)).toEqual([])

    const imported = await target.ok<{ imported: { skills: number; prompts: number; workflows: number; copied: string[]; rejected: unknown[] } }>(
      'skills/import-pack', { path: exported.pack.path, projectId: freshProject.id },
    )
    expect(imported.imported).toMatchObject({ skills: 1, prompts: 1, workflows: 1, copied: [], rejected: [] })

    // 真能用：技能能查到、提示词能查到、模板能查到
    const skills = (await target.ok<{ skills: SkillRecord[] }>('skills/list', { kind: 'director' })).skills
    expect(skills.filter(skill => !skill.builtin).map(skill => skill.name)).toEqual(['狐狸导演'])
    const prompts = (await target.ok<{ prompts: Array<{ name: string; text: string }> }>('prompts/list')).prompts
    expect(prompts.map(prompt => prompt.name)).toContain('雨夜开场')
    const workflows = (await target.ok<{ workflows: WorkflowRecord[] }>('workflows/list', { projectId: freshProject.id })).workflows
    expect(workflows.map(workflow => workflow.name)).toContain('一镜到底')
    expect(workflows[0]?.nodes).toHaveLength(1)
  })

  it('imports the same pack twice as copies instead of overwriting', async () => {
    const source = await machine()
    const { project } = await seed(source)
    const exported = await source.ok<{ pack: { path: string } }>('skills/export-pack', { projectId: project.id })

    const target = await machine()
    const { project: freshProject } = await target.ok<{ project: ProjectRecord }>('projects/create', { name: '重复导入' })
    await target.ok('skills/import-pack', { path: exported.pack.path, projectId: freshProject.id })
    const second = await target.ok<{ imported: { skills: number; copied: string[] } }>(
      'skills/import-pack', { path: exported.pack.path, projectId: freshProject.id },
    )
    // 第二次：技能 id 撞了 → 副本；工作流模板同名 → 副本
    expect(second.imported.copied.length).toBeGreaterThan(0)
    const skills = (await target.ok<{ skills: SkillRecord[] }>('skills/list')).skills.filter(skill => !skill.builtin)
    expect(skills).toHaveLength(2)
    expect(skills.map(skill => skill.name).sort()).toEqual(['狐狸导演', '狐狸导演（导入）'])
    const workflows = (await target.ok<{ workflows: WorkflowRecord[] }>('workflows/list', { projectId: freshProject.id })).workflows
    expect(workflows.map(workflow => workflow.name).sort()).toEqual(['一镜到底', '一镜到底（导入）'])
  })

  it('refuses a workflow template when the pack is imported without a project', async () => {
    const source = await machine()
    const { project } = await seed(source)
    const exported = await source.ok<{ pack: { path: string } }>('skills/export-pack', { projectId: project.id })

    const target = await machine()
    const imported = await target.ok<{ imported: { skills: number; workflows: number; rejected: Array<{ path: string; reason: string }> } }>(
      'skills/import-pack', { path: exported.pack.path },
    )
    expect(imported.imported.skills).toBe(1)
    expect(imported.imported.workflows).toBe(0)
    // 不静默丢：说清楚为什么，并指路"先打开一个项目"
    expect(imported.imported.rejected[0]?.path).toBe('workflows[0]')
    expect(imported.imported.rejected[0]?.reason).toContain('项目')
  })

  it('reports a non-pack file instead of pretending to import it', async () => {
    const target = await machine()
    const plain = join(target.outputsDir, 'not-a-pack.json')
    await writeFile(plain, JSON.stringify({ hello: 'world' }), 'utf8')
    // 预检不抛错而是给出"不兼容 + 原因"：界面能把这句话直接摆在按钮旁边；
    // 真去 import 才会被拒（见下面那条）。
    const refused = await target.ok<{ inspection: { compatible: boolean; reason?: string } }>('skills/inspect-pack', { path: plain })
    expect(refused.inspection.compatible).toBe(false)
    expect(refused.inspection.reason).toContain('技能包')
    await expect(target.ok('skills/import-pack', { path: plain })).rejects.toThrow(/技能包/u)

    const broken = join(target.outputsDir, 'broken.json')
    await writeFile(broken, '<html>404</html>', 'utf8')
    await expect(target.ok('skills/inspect-pack', { path: broken })).rejects.toThrow(/不是合法 JSON/u)
  })

  it('never writes the pack outside packages/skill-packs even with a hostile name', async () => {
    const source = await machine()
    const exported = await source.ok<{ pack: { path: string } }>(
      'skills/export-pack', { name: '../../etc/passwd', version: '1' },
    )
    expect(exported.pack.path).toContain(join('packages', 'skill-packs'))
    expect(exported.pack.path).not.toContain('..')
  })
})

describe('技能包署名（作者字段随包导出）', () => {
  it('署名落进文件、回执带署名，换机器预检能读出来', async () => {
    const source = await machine()
    const { project } = await seed(source)
    const exported = await source.ok<{ pack: { path: string; author?: string } }>('skills/export-pack', {
      projectId: project.id, name: '署名包', version: '1.0.0', author: '  张三  ',
    })
    // 前后空白在宿主侧就削掉：署名是"一行字"，不是自由文本
    expect(exported.pack.author).toBe('张三')
    const raw = JSON.parse(await readFile(exported.pack.path, 'utf8')) as Record<string, unknown>
    expect(raw.author).toBe('张三')
    // 署名进校验和：文件里的哈希对得上自己
    expect(skillPackChecksum(raw)).toBe(exported.pack.checksum)

    const target = await machine()
    const inspection = await target.ok<{ inspection: { compatible: boolean; author?: string } }>(
      'skills/inspect-pack', { path: exported.pack.path },
    )
    expect(inspection.inspection.compatible).toBe(true)
    expect(inspection.inspection.author).toBe('张三')
  })

  it('不填署名时文件里没有这个键（老包形状不变）', async () => {
    const source = await machine()
    const { project } = await seed(source)
    const exported = await source.ok<{ pack: { path: string; author?: string } }>('skills/export-pack', {
      projectId: project.id, name: '匿名包', version: '1.0.0', author: '   ',
    })
    expect(exported.pack.author).toBeUndefined()
    const raw = JSON.parse(await readFile(exported.pack.path, 'utf8')) as Record<string, unknown>
    expect(Object.keys(raw)).not.toContain('author')
  })

  it('署名超长在宿主就拒，不产出坏包', async () => {
    const source = await machine()
    const { project } = await seed(source)
    await expect(source.ok('skills/export-pack', {
      projectId: project.id, name: '超长包', version: '1.0.0', author: 'x'.repeat(61),
    })).rejects.toThrow(/最多 60/u)
  })
})
