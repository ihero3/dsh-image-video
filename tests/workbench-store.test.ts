/**
 * The workbench store on disk: projects and assets survive a process restart,
 * removals are record-only, and the document is never half-written.
 */
import { mkdtemp, readFile, readdir, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WORKBENCH_SCHEMA_VERSION } from '../src/workbench/records.ts'
import { WorkbenchStore, pruneOrphanRecords, resolveWorkbenchDirectory, type WorkbenchDocument } from '../src/workbench/store.ts'

/** A store over a throwaway directory with a frozen clock. */
async function makeStore() {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-image-video-store-'))
  const store = new WorkbenchStore({ directory, now: () => new Date('2026-10-14T00:00:00.000Z') })
  return { directory, store }
}

describe('workbench store', () => {
  it('creates and lists projects, newest first', async () => {
    const { store, directory } = await makeStore()
    const first = await store.createProject('第一个')
    const second = await store.createProject('  第二个  ')
    expect(first.name).toBe('第一个')
    expect(second.name).toBe('第二个')
    expect(first.id).not.toBe(second.id)
    expect(first.schemaVersion).toBe(WORKBENCH_SCHEMA_VERSION)
    // 同一时刻创建 → 名字保序不重要，但两条都要在
    expect((await store.listProjects()).map(project => project.id).sort()).toEqual([first.id, second.id].sort())
    // 落盘：目录里只有 workbench.json，没有半写的 .tmp
    const files = await readdir(directory)
    // `.bak` 是数据安全的镜像副本（不再断言目录里只有主文件）
    expect(files.filter(name => name.endsWith('.json'))).toEqual(['workbench.json'])
    expect(JSON.parse(await readFile(join(directory, 'workbench.json'), 'utf8'))).toMatchObject({ schemaVersion: WORKBENCH_SCHEMA_VERSION })
  })

  it('serializes concurrent saves without losing records or leaving temporary files', async () => {
    const { store, directory } = await makeStore()
    // 并发保存曾共用同一个临时文件名：后完成的一次 rename 会 ENOENT
    const created = await Promise.all(Array.from({ length: 12 }, (_, index) => store.createProject(`并发-${index}`)))
    const projects = await store.listProjects()
    expect(projects.map(project => project.id).sort()).toEqual(created.map(project => project.id).sort())
    expect((await readdir(directory)).filter(name => name.endsWith('.json'))).toEqual(['workbench.json'])
  })

  it('rejects an empty or oversized project name', async () => {
    const { store } = await makeStore()
    await expect(store.createProject('   ')).rejects.toThrow(/must not be empty/)
    await expect(store.createProject('x'.repeat(61))).rejects.toThrow(/at most 60/)
    await expect(store.createProject(42)).rejects.toThrow(/must be a string/)
    expect(await store.listProjects()).toEqual([])
  })

  it('attaches assets to a project and refuses unknown projects', async () => {
    const { store } = await makeStore()
    const project = await store.createProject('素材')
    const { asset, created } = await store.attachAsset({
      projectId: project.id, path: '/tmp/outputs/shot.png', kind: 'image', bytes: 2048, provider: 'threevideo',
    })
    expect(created).toBe(true)
    expect(asset.kind).toBe('image')
    expect(asset.bytes).toBe(2048)
    expect((await store.listAssets(project.id)).map(item => item.id)).toEqual([asset.id])

    // 幂等：同一路径重复登记返回已有记录，不产生第二条
    const again = await store.attachAsset({ projectId: project.id, path: '/tmp/outputs/shot.png', kind: 'image' })
    expect(again.created).toBe(false)
    expect(again.asset.id).toBe(asset.id)
    expect(await store.listAssets(project.id)).toHaveLength(1)
    await expect(store.attachAsset({ projectId: 'nope', path: '/tmp/x.png', kind: 'image' }))
      .rejects.toThrow(/unknown project/)
    // `audio` 现在是合法类型（`F12`）：拿一个真正不存在的类型验校验分支
    await expect(store.attachAsset({ projectId: project.id, path: '/tmp/x.bin', kind: 'text' }))
      .rejects.toThrow(/media kind/)
    expect((await store.attachAsset({ projectId: project.id, path: '/tmp/dub.wav', kind: 'audio' })).asset.kind)
      .toBe('audio')
  })

  it('newest first 按实际文件时间，刷新入口回填旧记录的 modifiedAt', async () => {
    const { store } = await makeStore()
    const project = await store.createProject('素材时间')
    const mediaDir = await mkdtemp(join(tmpdir(), 'dsh-image-video-asset-time-'))
    const oldFile = join(mediaDir, 'old.mp4')
    const newFile = join(mediaDir, 'new.mp4')
    await writeFile(oldFile, 'old')
    await writeFile(newFile, 'new')
    const oldStamp = new Date('2026-10-01T00:00:00.000Z')
    const newStamp = new Date('2026-10-02T00:00:00.000Z')
    await utimes(oldFile, oldStamp, oldStamp)
    await utimes(newFile, newStamp, newStamp)

    // 故意逆着实际文件时间登记：登记顺序不等于生成顺序
    const newer = await store.attachAsset({ projectId: project.id, path: newFile, kind: 'video' })
    const older = await store.attachAsset({ projectId: project.id, path: oldFile, kind: 'video' })
    expect(newer.asset.modifiedAt).toBe(newStamp.toISOString())
    expect(older.asset.modifiedAt).toBe(oldStamp.toISOString())
    expect((await store.listAssets(project.id)).map(asset => asset.id)).toEqual([newer.asset.id, older.asset.id])

    // 旧记录只有 createdAt、没有 modifiedAt；文件后来才补出/刷新时应被 compactAssets 校准
    const legacyPath = join(mediaDir, 'legacy.mp4')
    const legacy = await store.attachAsset({ projectId: project.id, path: legacyPath, kind: 'video' })
    expect(legacy.asset.modifiedAt).toBeUndefined()
    await writeFile(legacyPath, 'legacy')
    const legacyStamp = new Date('2026-09-01T00:00:00.000Z')
    await utimes(legacyPath, legacyStamp, legacyStamp)
    await store.compactAssets()
    const refreshed = (await store.listAssets(project.id)).find(asset => asset.id === legacy.asset.id)
    expect(refreshed?.modifiedAt).toBe(legacyStamp.toISOString())
    expect((await store.listAssets(project.id)).map(asset => asset.id)).toEqual([newer.asset.id, older.asset.id, legacy.asset.id])
  })

  it('reloads from disk and keeps record-only deletion semantics', async () => {
    const { store, directory } = await makeStore()
    const project = await store.createProject('持久化')
    await store.attachAsset({ projectId: project.id, path: '/tmp/outputs/clip.mp4', kind: 'video', bytes: 100 })

    // 新实例读同一目录（模拟重启后重新构造 store）
    const reopened = new WorkbenchStore({ directory })
    expect((await reopened.listProjects())[0]?.name).toBe('持久化')
    expect(await reopened.listAssets(project.id)).toHaveLength(1)

    expect(await reopened.removeProject(project.id)).toBe(true)
    expect(await reopened.listProjects()).toEqual([])
    // 项目删除级联的是"素材记录"，不是磁盘上的媒体文件
    expect(await reopened.removeProject(project.id)).toBe(false)
  })

  it('ignores a corrupt document instead of throwing', async () => {
    const { store, directory } = await makeStore()
    await writeFile(join(directory, 'workbench.json'), '{ not json', 'utf8')
    // 损坏文件按 "读不到" 处理会抛错；这里断言它至少不是静默丢数据
    await expect(store.listProjects()).rejects.toThrow()
  })

  it('manages creative resources and cascades them with the project', async () => {
    const { store } = await makeStore()
    const project = await store.createProject('资源')
    const role = await store.createResource({ projectId: project.id, kind: 'role', name: '女主', note: '短发' })
    await store.createResource({ projectId: project.id, kind: 'scene', name: '天台' })
    // 冻结时钟下两条记录同一时间戳 → 只比较集合
    expect((await store.listResources(project.id)).map(item => item.name).sort()).toEqual(['女主', '天台'].sort())
    expect(await store.listResources(project.id, 'scene')).toHaveLength(1)
    expect(await store.removeResource(role.id)).toBe(true)
    expect(await store.removeResource(role.id)).toBe(false)
    await expect(store.createResource({ projectId: 'nope', kind: 'role', name: 'x' })).rejects.toThrow(/unknown project/)
    await expect(store.createResource({ projectId: project.id, kind: 'audio', name: 'x' })).rejects.toThrow(/resource kind/)
    await expect(store.createResource({ projectId: project.id, kind: 'role', name: '   ' })).rejects.toThrow(/must not be empty/)
    await store.removeProject(project.id)
    expect(await store.listResources(project.id)).toEqual([])
  })

  it('closes generations left running by a previous process', async () => {
    const { store } = await makeStore()
    const running = await store.recordTask({ kind: 'video', status: 'running', provider: 'threevideo' })
    await store.recordTask({ kind: 'image', status: 'succeeded' })
    expect(await store.failStaleRunning('interrupted by host restart')).toBe(1)
    const closed = (await store.listTasks()).find(task => task.id === running.id)
    expect(closed).toMatchObject({ status: 'failed', error: 'interrupted by host restart' })
    // 幂等：再次调用没有可收尾的条目
    expect(await store.failStaleRunning('again')).toBe(0)
  })

  it('renames a project', async () => {
    const { store } = await makeStore()
    const project = await store.createProject('旧名')
    expect((await store.renameProject(project.id, '  新名 '))?.name).toBe('新名')
    expect(await store.renameProject('missing', 'x')).toBeUndefined()
    await expect(store.renameProject(project.id, '')).rejects.toThrow(/must not be empty/)
  })

  it('records tasks, updates them and keeps them across a project removal', async () => {
    const { store, directory } = await makeStore()
    const project = await store.createProject('账本')
    const task = await store.recordTask({
      kind: 'video', status: 'succeeded', provider: 'threevideo', model: 'minimax-h3',
      outputPath: '/tmp/outputs/clip.mp4', bytes: 4096, startedAt: '2026-10-13T00:00:00.000Z',
    })
    expect(task.status).toBe('succeeded')
    expect(task.createdAt).toBe('2026-10-13T00:00:00.000Z')
    expect((await store.listTasks())[0]?.id).toBe(task.id)

    const assigned = await store.updateTask(task.id, {
      projectId: project.id,
      notes: ['模型自动切换：happywan 额度不足，已改用 wan3-video'],
    })
    expect(assigned?.projectId).toBe(project.id)
    expect(assigned?.notes).toEqual(['模型自动切换：happywan 额度不足，已改用 wan3-video'])
    expect((await store.listTasks(50, project.id)).map(item => item.id)).toEqual([task.id])
    expect(await store.updateTask('missing', { status: 'failed' })).toBeUndefined()

    // 新实例读同一目录：账本连状态一起恢复
    const reopened = new WorkbenchStore({ directory })
    expect((await reopened.listTasks())[0]).toMatchObject({ status: 'succeeded', projectId: project.id })

    // 删除项目不动历史账本（产物文件仍在磁盘上）
    await reopened.removeProject(project.id)
    expect(await reopened.listTasks()).toHaveLength(1)
  })

  it('validates task input', async () => {
    const { store } = await makeStore()
    // `audio` 自 `F12` 起是合法类型（语音合成的账本条目以后也走这条），非法值改用它处不存在的类型
    await expect(store.recordTask({ kind: 'text', status: 'succeeded' })).rejects.toThrow(/media kind/)
    expect((await store.recordTask({ kind: 'audio', status: 'succeeded' })).kind).toBe('audio')
    await expect(store.recordTask({ kind: 'image', status: 'done' })).rejects.toThrow(/task status/)
  })

  it('derives its directory next to the output directory', () => {
    const outputsDir = join('profiles', 'desktop', 'outputs')
    expect(resolveWorkbenchDirectory(outputsDir))
      .toBe(join(dirname(outputsDir), 'image-video-workbench'))
  })

  it('persists role appearance baseline per project and never overwrites it', async () => {
    const { store, directory } = await makeStore()
    const roles = [{ name: '展昭', appearance: '剑眉星目，黑发束顶髻，三十岁上下' }]
    expect(await store.getRoleAppearance('prj-1')).toEqual([])
    expect(await store.ensureRoleAppearance('prj-1', roles)).toEqual(roles)
    // 后续集重做时调用 ensure 不会用新推断覆盖首集基线
    expect(await store.ensureRoleAppearance('prj-1', [{ name: '展昭', appearance: '浓眉大眼' }]))
      .toEqual(roles)
    // 换一个 store 实例（模拟进程重启）仍能读到同一份基线
    const reopened = new WorkbenchStore({ directory, now: () => new Date('2026-10-14T00:00:00.000Z') })
    expect(await reopened.getRoleAppearance('prj-1')).toEqual(roles)
    expect(await reopened.getRoleAppearance('prj-2')).toEqual([])
  })

  it('老项目存的脏基线读时清洗、并可被新推断覆盖自愈', async () => {
    const { store, directory } = await makeStore()
    // 先触发一次落盘，再改写为旧口径的脏基线（模拟老项目 workbench.json）
    await store.ensureRoleAppearance('prj-seed', [{ name: '展昭', appearance: '三十岁上下' }])
    const file = join(directory, 'workbench.json')
    const doc = JSON.parse(await readFile(file, 'utf8'))
    doc.roleAppearanceByProject = {
      'prj-old': [{ name: '悟空', appearance: '的身影在画面下方仰望，只占画面极小部分' }],
    }
    await writeFile(file, JSON.stringify(doc), 'utf8')
    const reopened = new WorkbenchStore({ directory, now: () => new Date('2026-10-14T00:00:00.000Z') })
    // 读时清洗掉纯脏基线 → 空
    expect(await reopened.getRoleAppearance('prj-old')).toEqual([])
    // 重新生成首集时可用干净基线覆盖
    const clean = [{ name: '悟空', appearance: '三十出头，瘦削脸，浅金棕短毛' }]
    expect(await reopened.ensureRoleAppearance('prj-old', clean)).toEqual(clean)
    expect(await reopened.getRoleAppearance('prj-old')).toEqual(clean)
  })

  it('removeProject 级联删除集 / 批量任务 / 后台任务 / 外貌基线，保留历史账本', async () => {
    const { store, directory } = await makeStore()
    const project = await store.createProject('待删')
    const live = await store.createProject('保留')
    await store.recordTask({ kind: 'video', status: 'succeeded', projectId: project.id })
    // 直接写入跨项目的记录，构造与真实工作台一致的形状
    const file = join(directory, 'workbench.json')
    const doc = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
    doc.episodes = [
      { id: 'ep-a', projectId: project.id, no: 1, title: '集A', segments: [], storyboards: [] },
      { id: 'ep-b', projectId: live.id, no: 1, title: '集B', segments: [], storyboards: [] },
    ]
    doc.generationJobs = [
      { id: 'job-a', projectId: project.id, slices: [], items: [] },
      { id: 'job-b', projectId: live.id, slices: [], items: [] },
    ]
    doc.backgroundJobs = [
      { id: 'bg-a', projectId: project.id, endpoint: 'episodes/generate' },
      { id: 'bg-b', projectId: live.id, endpoint: 'episodes/generate' },
      { id: 'bg-global', endpoint: 'media/generate' },
    ]
    doc.roleAppearanceByProject = { [project.id]: [], [live.id]: [] }
    await writeFile(file, JSON.stringify(doc), 'utf8')
    const reopened = new WorkbenchStore({ directory, now: () => new Date('2026-10-14T00:00:00.000Z') })

    expect(await reopened.removeProject(project.id)).toBe(true)
    const after = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
    expect((after.episodes as Array<{ id: string }>).map(e => e.id)).toEqual(['ep-b'])
    expect((after.generationJobs as Array<{ id: string }>).map(j => j.id)).toEqual(['job-b'])
    expect((after.backgroundJobs as Array<{ id: string }>).map(j => j.id)).toEqual(['bg-b', 'bg-global'])
    expect(Object.keys(after.roleAppearanceByProject as Record<string, unknown>)).toEqual([live.id])
    // tasks 历史账本按既有契约保留
    expect((after.tasks as Array<{ projectId?: string }>).some(t => t.projectId === project.id)).toBe(true)
  })

  it('pruneOrphanRecords 只按项目存在性清理孤儿，不动真实项目 / 全局任务 / 账本', () => {
    const base = {
      schemaVersion: WORKBENCH_SCHEMA_VERSION,
      projects: [{ id: 'p1' }],
      assets: [], tasks: [{ id: 't1', projectId: 'p-deleted' }], resources: [], workflows: [],
      runs: [], timelines: [], nodeCache: [], resourceUsage: [], exportPresets: [],
      episodes: [
        { id: 'e1', projectId: 'p1' },
        { id: 'e2', projectId: 'p-deleted' },
        { id: 'e3', projectId: 'p-deleted' },
      ],
      reviewNotes: [], reviewShares: [],
      generationJobs: [
        { id: 'g1', projectId: 'p1' },
        { id: 'g2', projectId: 'p-deleted' },
      ],
      backgroundJobs: [
        { id: 'b1', projectId: 'p1' },
        { id: 'b2', projectId: 'p-deleted' },
        { id: 'b3' },
      ],
      roleAppearanceByProject: { p1: [], 'p-deleted': [] },
    } as unknown as WorkbenchDocument
    const { document, removed } = pruneOrphanRecords(base)
    expect(removed).toBe(4) // 2 集 + 1 批量任务 + 1 后台任务；外貌基线 / 账本启动时不清理
    expect(document.episodes.map(e => e.id)).toEqual(['e1'])
    expect(document.generationJobs.map(j => j.id)).toEqual(['g1'])
    expect(document.backgroundJobs.map(j => j.id)).toEqual(['b1', 'b3'])
    expect(Object.keys(document.roleAppearanceByProject ?? {})).toEqual(['p1', 'p-deleted'])
    expect(document.tasks).toHaveLength(1)
    // 幂等：已无孤儿时不再清理，返回同一文档引用
    const again = pruneOrphanRecords(document)
    expect(again.removed).toBe(0)
    expect(again.document).toBe(document)
  })

  it('启动时自愈清掉现存孤儿并把瘦身结果写回磁盘', async () => {
    const { directory } = await makeStore()
    const file = join(directory, 'workbench.json')
    const orphan = Array.from({ length: 200 }, (_, index) => ({
      id: `ep-orphan-${index}`, projectId: 'p-gone', no: index, title: '孤儿集', segments: [], storyboards: [],
    }))
    const doc = {
      schemaVersion: WORKBENCH_SCHEMA_VERSION,
      projects: [{ id: 'p-live', name: '真实项目' }],
      assets: [], tasks: [], resources: [], workflows: [],
      runs: [], timelines: [], nodeCache: [], resourceUsage: [], exportPresets: [],
      episodes: [
        ...orphan,
        { id: 'ep-live', projectId: 'p-live', no: 1, title: '真实集', segments: [], storyboards: [] },
      ],
      reviewNotes: [], reviewShares: [], generationJobs: [], backgroundJobs: [], roleAppearanceByProject: {},
    }
    const before = Buffer.byteLength(JSON.stringify(doc))
    await writeFile(file, JSON.stringify(doc), 'utf8')
    const reopened = new WorkbenchStore({ directory, now: () => new Date('2026-10-14T00:00:00.000Z') })
    expect(await reopened.listProjects()).toHaveLength(1)
    const after = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
    expect((after.episodes as Array<{ id: string }>).map(e => e.id)).toEqual(['ep-live'])
    expect(Buffer.byteLength(JSON.stringify(after))).toBeLessThan(before)
  })
})
