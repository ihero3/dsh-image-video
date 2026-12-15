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
  it('云端可收录的内置技能（director / reverse）与代码常量逐字相同', async () => {
    const seed = await loadSeed()
    if (seed === undefined) return
    const builtins = await builtinSkills()
    // 云端种子协议只认 director / reverse（相邻仓 domain.IsValidSkillKind）；
    // production 是本仓内置默认技能，云端加类之前不进官方种子，这里只比对可收录的那部分。
    const cloudKinds = new Set(['director', 'reverse'])
    const exportable = builtins.filter(record => cloudKinds.has(record.kind))
    expect(seed.definitions).toHaveLength(exportable.length)
    expect(exportable).toHaveLength(4)

    for (const record of exportable) {
      const entry = seed.definitions.find(candidate => candidate.slug === record.id)
      expect(entry, `种子缺内置技能 ${record.id}`).toBeDefined()
      expect(entry!.kind).toBe(record.kind)
      expect(entry!.name).toBe(record.name)
      expect(entry!.description).toBe(record.description)
      expect(entry!.prompt).toBe(record.prompt)
    }
    // 云端协议还没收录的 kind 不许混进种子，否则云端整包校验会把整份种子拒收。
    expect(seed.definitions.every(entry => cloudKinds.has(entry.kind))).toBe(true)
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

/**
 * B2 尾巴：871 条"案例视频型"条目的降级整理门禁。
 *
 * 这批条目没有方法论正文（`snapshotData` 里没有 `markdownContent`），不能进技能库，
 * 于是降级成一份案例清单（`seed.liblib.cases.json`）。用例钉三件事：
 * 1. 条数与抓取报告的拒收数一致——不能悄悄少整理几条；
 * 2. 每条都能在报告里找到对应的拒收原因——不是凭空造的条目；
 * 3. 清单里**不许出现 prompt 字段**——它只是展示清单，一旦有人把它当技能种子喂进库，
 *    这里先炸。
 */
describe('liblib.tv 案例清单（B2 尾巴）', () => {
  const casesPath = resolve(seedDir, 'seed.liblib.cases.json')
  const reportPath = resolve(seedDir, 'seed.liblib.report.json')

  it('条数与报告拒收数一致，且每条都有名字与可追溯链接', async () => {
    const raw = await readFile(casesPath, 'utf8').catch(() => undefined)
    if (raw === undefined) return
    const parsed = JSON.parse(raw) as {
      readonly total: number
      readonly cases: readonly {
        readonly templateUuid: string
        readonly name: string
        readonly description: string
        readonly sourceUrl: string
        readonly rejectedAs: string
      }[]
    }
    expect(parsed.total).toBe(parsed.cases.length)
    for (const item of parsed.cases) {
      expect(item.templateUuid).toMatch(/^[0-9a-f]{32}$/u)
      expect(item.name.trim()).not.toBe('')
      expect(item.sourceUrl.startsWith('https://www.liblib.tv/skill/share?uuid=')).toBe(true)
      // 只有元数据，没有正文：清单不是技能种子。
      expect(Object.keys(item)).not.toContain('prompt')
    }
    const uuids = parsed.cases.map(item => item.templateUuid)
    expect(new Set(uuids).size).toBe(uuids.length)
  })

  it('每条拒收原因都能在抓取报告里找到对应记录', async () => {
    const casesRaw = await readFile(casesPath, 'utf8').catch(() => undefined)
    const reportRaw = await readFile(reportPath, 'utf8').catch(() => undefined)
    if (casesRaw === undefined || reportRaw === undefined) return
    const cases = JSON.parse(casesRaw) as { readonly cases: readonly { readonly templateUuid: string; readonly rejectedAs: string }[] }
    const report = JSON.parse(reportRaw) as {
      readonly rejected: number
      readonly rejections: readonly { readonly templateUuid: string; readonly reason: string }[]
    }
    expect(cases.cases).toHaveLength(report.rejected)
    const reasonByUuid = new Map(report.rejections.map(item => [item.templateUuid, item.reason]))
    for (const item of cases.cases) {
      expect(reasonByUuid.get(item.templateUuid), `报告里没有 ${item.templateUuid}`).toBe(item.rejectedAs)
    }
  })
})
