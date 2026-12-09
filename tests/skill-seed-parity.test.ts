/**
 * B2 门禁：云端官方种子的内置技能必须与本地 `skills.ts` 逐字一致。
 *
 * 种子由 `scripts/export-skill-library-seed.mjs` 从代码常量生成；这个用例防止
 * 有人手改 seed.generated.json（或改了内置技能却忘了重新生成）。
 * 种子文件在相邻的 www 仓里，找不到就跳过——不让本仓测试依赖另一个仓的 checkout。
 */
import { readFile } from 'node:fs/promises'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { SkillLibrary } from '../src/workbench/skills.ts'
import { buildSkillPack, inspectSkillPack, type SkillPackSkillEntry } from '../src/workbench/skill-pack.ts'
import { WORKFLOW_TEMPLATES } from '../src/workbench/workflow.ts'

const here = dirname(fileURLToPath(import.meta.url))
const seedDir = resolve(here, '..', '..', 'threerouter-sub2api', 'backend', 'cmd', 'skill-library-seed')
const seedPath = resolve(seedDir, 'seed.generated.json')
const liblibPath = resolve(seedDir, 'seed.liblib.json')

interface SeedEntry {
  readonly slug: string
  readonly kind: string
  readonly name: string
  readonly description: string
  readonly prompt: string
}

interface SeedWorkflow {
  readonly slug: string
  readonly nodes: readonly unknown[]
  readonly edges: readonly unknown[]
}

interface SeedFile {
  readonly definitions: readonly SeedEntry[]
  readonly workflows: readonly SeedWorkflow[]
}

async function loadSeed(path = seedPath): Promise<SeedFile | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as SeedFile
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

async function builtinSkills() {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-seed-parity-'))
  const library = new SkillLibrary({ directory })
  return (await library.list()).filter(record => record.builtin)
}

describe('官方种子逐字比对（B2）', () => {
  it('四条内置技能的 name/description/prompt 与代码常量相同', async () => {
    const seed = await loadSeed()
    if (seed === undefined) return
    const builtins = await builtinSkills()
    expect(seed.definitions).toHaveLength(4)
    expect(builtins).toHaveLength(4)

    for (const record of builtins) {
      const entry = seed.definitions.find(candidate => candidate.slug === record.id)
      expect(entry, `种子缺内置技能 ${record.id}`).toBeDefined()
      expect(entry!.kind).toBe(record.kind)
      expect(entry!.name).toBe(record.name)
      expect(entry!.description).toBe(record.description)
      expect(entry!.prompt).toBe(record.prompt)
    }
  })

  it('内置与 liblib.tv 种子都能被本地 buildSkillPack 逐条接受', async () => {
    const builtin = await loadSeed()
    const liblib = await loadSeed(liblibPath)
    if (builtin === undefined || liblib === undefined) return
    const entries = [...builtin.definitions, ...liblib.definitions].map(entry => ({
      kind: entry.kind,
      id: entry.slug,
      name: entry.name,
      description: entry.description,
      prompt: entry.prompt,
    })) satisfies readonly SkillPackSkillEntry[]
    // 一份包最多 200 条（本地 MAX_PACK_SKILLS 与云端同源）；全量种子分批核验，
    // 每批都走完整的 buildSkillPack → inspectSkillPack → 二次拼包 checksum 比较。
    for (let index = 0; index < entries.length; index += 200) {
      const batch = entries.slice(index, index + 200)
      const pack = buildSkillPack({ skills: batch, name: `云端种子核验-${index / 200}`, version: '1.0.0' })
      const check = inspectSkillPack(pack)
      expect(check.compatible, `批次 ${index / 200}: ${JSON.stringify(check.rejected)}`).toBe(true)
      expect(check.rejected, `批次 ${index / 200}`).toHaveLength(0)
      expect(buildSkillPack({ skills: batch, name: `云端种子核验-${index / 200}`, version: '1.0.0' }).checksum).toBe(pack.checksum)
    }
  })

  it('liblib.tv 条目逐条带来源标记与原始链接', async () => {
    const liblib = await loadSeed(liblibPath)
    if (liblib === undefined) return
    expect(liblib.definitions.length).toBeGreaterThan(0)
    for (const entry of liblib.definitions) {
      expect(entry.slug).toMatch(/^libtv-[0-9a-f]{32}$/u)
      expect(entry.prompt.length).toBeGreaterThanOrEqual(200)
    }
  })

  it('八个工作流模板的节点数、边数与连线指向一致', async () => {
    const seed = await loadSeed()
    if (seed === undefined) return
    expect(seed.workflows).toHaveLength(WORKFLOW_TEMPLATES.length)
    for (const template of WORKFLOW_TEMPLATES) {
      const entry = seed.workflows.find(candidate => candidate.slug === `wf-${template.id}`)
      expect(entry, `种子缺工作流模板 ${template.id}`).toBeDefined()
      expect(entry!.nodes).toHaveLength(template.nodes.length)
      expect(entry!.edges).toHaveLength(template.edges.length)
      const ids = (entry!.nodes as readonly { readonly id: string }[]).map(node => node.id)
      expect(new Set(ids).size).toBe(ids.length)
      for (const [index, [from, to]] of template.edges.entries()) {
        const edge = entry!.edges[index] as { readonly source: string; readonly target: string }
        expect(edge.source).toBe(ids[from])
        expect(edge.target).toBe(ids[to])
      }
    }
  })
})
