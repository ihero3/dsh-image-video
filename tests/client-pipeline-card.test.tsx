// @vitest-environment jsdom
/**
 * 剧本生成卡片（2026-11-24 精简）：这一块**只生成剧本**。
 *
 * 钉住产品口径：
 * - 导入文件后只展示「全文 N 字」，不再切段 / 展示第几段下拉 / 「本次只拆选中的一段」；
 * - 每镜秒数、生成分镜、生成画布、生成图片、生成视频及逐镜编辑全部移除；
 * - 集数 / 每集段数 / 每段分镜数默认「自动」，剧本模型默认只用规则，技能可多次选择；
 * - 剧本文本与导入文件仍写在共享 store，角色 / 场景 / 道具分区继续拿它们当输入。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { WorkbenchApi } from '../src/client/api.ts'
import type { SkillRecord } from '../src/workbench/skills.ts'
import { PipelineCard } from '../src/client/PipelineCard.tsx'
import { switchPipelineEpisode } from '../src/client/workbench-store.ts'
import { en, zh, type WorkbenchLocaleKey } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  // 剧本草稿现在按项目存（本剧一份），用例之间必须清掉，否则上一个用例的正文会漏进下一个
  localStorage.clear()
})

const t = (key: WorkbenchLocaleKey): string => en[key]
/** 批量完成提示的稳定前缀（占位符之前的字面量）：断言不含未替换的 {done}。 */
const batchDonePrefix = en.pipelineBatchDoneSummary.split('{done}')[0]

/** 假宿主：只实现本卡片会走到的端点。 */
function makeApi(overrides: Partial<WorkbenchApi> = {}): WorkbenchApi {
  return {
    listTextModels: vi.fn(async () => ({ models: [] })),
    listSkills: vi.fn(async () => []),
    generateEpisodes: vi.fn(async () => ({ episodes: [{ id: 'ep-9' }] })),
    importScript: vi.fn(async (input: { fileName: string }) => ({
      fileName: input.fileName, text: '导入的正文。', bytes: 12,
    })),
    ...overrides,
  } as unknown as WorkbenchApi
}

const scriptInput = (container: HTMLElement): HTMLTextAreaElement =>
  container.querySelector('[data-pipeline-script]') as HTMLTextAreaElement
const generateButton = (container: HTMLElement): HTMLButtonElement =>
  container.querySelector('[data-pipeline-script-generate]') as HTMLButtonElement

/**
 * 单按钮统一走队列：生成相关用例需要一套完整的队列端点假实现。
 * 默认造一个 2 集、逐集从 pending→succeeded 的任务，跑完回执两集。
 */
function queueApi(overrides: Partial<WorkbenchApi> = {}): WorkbenchApi {
  const slices = [
    { no: 1, title: '第一集' },
    { no: 2, title: '第二集' },
  ]
  const episodes = [{ id: 'ep-9', no: 0 }, { id: 'ep-10', no: 1 }]
  let statuses: ('pending' | 'succeeded')[] = ['pending', 'pending']
  const snapshot = () => ({
    id: 'job-1', projectId: 'prj-1', scriptHash: 'h', status: 'running' as const, provider: 'threerouter', model: 'deepseek-v4-pro',
    slices,
    items: slices.map((slice, i) => ({
      no: slice.no, status: statuses[i]!, attempts: 0,
      ...statuses[i] === 'succeeded' ? { episodeId: episodes[i]!.id } : {},
    })),
  })
  const base: Partial<WorkbenchApi> = {
    listSkills: vi.fn(async () => []),
    outlineEpisodes: vi.fn(async () => ({
      episodes: slices.map(slice => ({ title: slice.title })), warnings: [], source: 'rules' as const,
    })),
    startGenerationJob: vi.fn(async () => snapshot()),
    getGenerationJob: vi.fn(async () => snapshot()),
    // 断点续跑：挂载会查一次进行中的 job；默认没有可续任务
    listGenerationJobs: vi.fn(async () => []),
    // 取消按钮会通知宿主停后台 worker；假宿主也必须提供这个端点，否则点击取消会抛 TypeError
    stopGenerationJob: vi.fn(async jobId => ({ ...snapshot(), id: jobId, status: 'cancelled' as const })),
    runGenerationJobStep: vi.fn(async () => {
      const idx = statuses.findIndex(status => status === 'pending')
      if (idx >= 0) statuses[idx] = 'succeeded'
      return { no: idx + 1, status: 'succeeded' as const, attempts: 1 }
    }),
    // 主流程现在走宿主后台 worker：mock 它一次性把各集标成 succeeded（模拟后台跑完），
    // 前端轮询 getGenerationJob 就能拿到完成状态。
    runGenerationWorkerJob: vi.fn(async input => {
      statuses = statuses.map(() => 'succeeded')
      return { started: true, jobId: input.jobId }
    }),
    reviewGenerationJob: vi.fn(async () => []),
    // 队列完成后前端会单独调富化端点建资源；默认返回空警告，不干扰生成断言
    enrichEpisodeAssets: vi.fn(async () => ({ resources: [], prompts: 0, linkedShots: 0, warnings: [] })),
    listEpisodes: vi.fn(async () => episodes as never),
    importScript: vi.fn(async (input: { fileName: string }) => ({
      fileName: input.fileName, text: '导入的正文。', bytes: 12,
    })),
    ...overrides,
  }
  return makeApi(base)
}

describe('PipelineCard · 只生成剧本', () => {
  it('制作技能在下拉里可选，默认不选（宿主也不再自动注入），选了才随任务带上 id', async () => {
    const builtin: SkillRecord = {
      schemaVersion: 1, id: 'builtin-production-short-drama', kind: 'production',
      name: '短剧全流程制作导演', description: '', prompt: '规则',
      builtin: true, enabled: true, createdAt: '2026-12-14T00:00:00.000Z', updatedAt: '2026-12-14T00:00:00.000Z',
    }
    const other: SkillRecord = { ...builtin, id: 'skl-other', name: '别的制作技能' }
    const startGenerationJob = vi.fn(async () => ({
      id: 'job-1', projectId: 'prj-1', scriptHash: 'h', status: 'running' as const, provider: 'threerouter', model: 'deepseek-v4-pro',
      slices: [{ no: 1, title: '第一集' }, { no: 2, title: '第二集' }],
      items: [
        { no: 1, status: 'pending' as const, attempts: 0 },
        { no: 2, status: 'pending' as const, attempts: 0 },
      ],
    }))
    const api = queueApi({
      listSkills: vi.fn(async () => [builtin, other]),
      startGenerationJob: startGenerationJob as never,
    })
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    const select = () => container.querySelector('[data-pipeline-skill]') as HTMLSelectElement
    await waitFor(() => { expect(select().value).toBe('') })
    // 两条技能都出现在下拉里；默认是「不使用」
    expect([...select().options].map(option => option.value)).toContain('builtin-production-short-drama')
    expect([...select().options].map(option => option.value)).toContain('skl-other')
    // 用户手动切换后按选中的技能建任务
    fireEvent.change(select(), { target: { value: 'skl-other' } })
    fireEvent.change(scriptInput(container), { target: { value: '雨夜街头。林夏抬头。' } })
    fireEvent.click(generateButton(container))
    await waitFor(() => { expect(startGenerationJob).toHaveBeenCalledTimes(1) })
    const payload = (startGenerationJob.mock.calls[0] as unknown as Array<Record<string, unknown>>)[0]!
    expect(payload.skillId).toBe('skl-other')
  })

  it('没有分镜 / 画布 / 图片 / 视频 / 每镜秒数 / 切段这些入口', () => {
    const { container } = render(<PipelineCard api={makeApi()} t={t} projectId="prj-1" />)
    for (const attr of [
      'data-pipeline-compose', 'data-pipeline-to-canvas', 'data-pipeline-inline-image',
      'data-pipeline-inline-run', 'data-pipeline-duration', 'data-pipeline-cancel',
      'data-pipeline-shots-panel', 'data-pipeline-inline', 'data-pipeline-result',
      'data-pipeline-export', 'data-pipeline-save-episode', 'data-pipeline-pick',
      'data-pipeline-windows', 'data-pipeline-window-select', 'data-pipeline-button-hints',
      'data-pipeline-plan-details', 'data-pipeline-plan-toggle', 'data-pipeline-intent-input',
    ]) {
      expect(container.querySelector(`[${attr}]`), attr).toBeNull()
    }
    expect(container.textContent).not.toContain('split into')
    expect(container.textContent).not.toContain('本次只拆')
    expect(container.textContent).not.toContain(en.pipelinePlanOpen)
    expect(container.querySelector('[data-pipeline-script-generate]')).not.toBeNull()
  })

  it('剧本框 6 行；三级数量默认用占位「自动」，点击直接输入数字，清空后仍是自动', () => {
    const { container } = render(<PipelineCard api={makeApi()} t={t} projectId="prj-1" />)
    expect(scriptInput(container).rows).toBe(6)
    for (const attr of ['data-pipeline-plan-episodes', 'data-pipeline-plan-segments', 'data-pipeline-plan-shots']) {
      const input = container.querySelector(`[${attr}]`) as HTMLInputElement
      expect(input.value).toBe('')
      expect(input.placeholder).toBe(en.pipelineAuto)
    }
    expect((container.querySelector('[data-pipeline-text-model]') as HTMLSelectElement).value).toBe('')
    expect(generateButton(container).disabled).toBe(true)

    const episodes = container.querySelector('[data-pipeline-plan-episodes]') as HTMLInputElement
    fireEvent.focus(episodes)
    fireEvent.change(episodes, { target: { value: '3' } })
    expect(episodes.value).toBe('3')
    fireEvent.change(episodes, { target: { value: '' } })
    expect(episodes.value).toBe('')
    expect(episodes.placeholder).toBe(en.pipelineAuto)
  })

  it('输入框标签改为「本剧剧本」，不再按集命名', () => {
    const zhT = (key: WorkbenchLocaleKey): string => zh[key]
    const { container } = render(<PipelineCard api={makeApi()} t={zhT} projectId="prj-1" />)
    // 剧本是本剧一份，切集不变；「本集工作区」里的每集正文仍叫「本集创意」
    expect(container.textContent).toContain('本剧剧本')
    expect(container.textContent).not.toContain('剧本 / 一句话创意')
    expect(zh.seriesScriptLabel).toBe('本剧剧本')
    expect(en.seriesScriptLabel).toBe('Series script')
  })

  it('生成设置摘要：自动与手填数量都带括号，自动不回显推算数字', () => {
    const zhT = (key: WorkbenchLocaleKey): string => zh[key]
    const { container } = render(<PipelineCard api={makeApi()} t={zhT} projectId="prj-1" />)
    const summary = container.querySelector('[data-pipeline-settings-summary]') as HTMLElement
    expect(summary.textContent).toContain('（自动）集 · （自动）段 · （自动）镜 · 未选择')
    expect(summary.textContent).not.toMatch(/（\d+）集/)

    for (const [attr, value] of [
      ['data-pipeline-plan-episodes', '6'],
      ['data-pipeline-plan-segments', '7'],
      ['data-pipeline-plan-shots', '8'],
    ] as const) {
      fireEvent.change(container.querySelector(`[${attr}]`) as HTMLInputElement, { target: { value } })
    }
    expect(summary.textContent).toContain('（6）集 · （7）段 · （8）镜 · 未选择')
  })

  it('生成剧本按钮是独占一行的主按钮，点击后全文交给队列宿主，逐集落库后回执刷新', async () => {
    const startGenerationJob = vi.fn(async () => ({
      id: 'job-1', projectId: 'prj-1', scriptHash: 'h', status: 'running' as const, provider: 'threerouter', model: 'deepseek-v4-pro',
      slices: [{ no: 1, title: '第一集' }, { no: 2, title: '第二集' }],
      items: [
        { no: 1, status: 'pending' as const, attempts: 0 },
        { no: 2, status: 'pending' as const, attempts: 0 },
      ],
    }))
    const onEpisodesGenerated = vi.fn()
    const api = queueApi({ startGenerationJob: startGenerationJob as never })
    const { container } = render(
      <PipelineCard api={api} t={t} projectId="prj-1" episodeId="ep-1"
        onEpisodesGenerated={onEpisodesGenerated} />,
    )
    expect(generateButton(container).className).toContain('iv-btn--action--primary')
    expect(generateButton(container).className).toContain('iv-btn--cta')

    fireEvent.change(scriptInput(container), { target: { value: '雨夜街头。林夏抬头。' } })
    fireEvent.click(generateButton(container))

    // 单按钮统一走队列：无「第 N 集」标记先 AI 分集，再按分集表建任务
    await waitFor(() => { expect(api.outlineEpisodes).toHaveBeenCalledTimes(1) })
    await waitFor(() => { expect(startGenerationJob).toHaveBeenCalledTimes(1) })
    const payload = (startGenerationJob.mock.calls[0] as unknown as Array<Record<string, unknown>>)[0]!
    expect(payload).toMatchObject({ projectId: 'prj-1', script: '雨夜街头。林夏抬头。' })
    expect(payload.outlines).toEqual([{ title: '第一集' }, { title: '第二集' }])
    // 队列完成后单独调富化端点建资源（不再塞在建任务里拖垮 RPC）
    await waitFor(() => { expect(api.enrichEpisodeAssets).toHaveBeenCalledTimes(1) })
    const enrichInput = (api.enrichEpisodeAssets as ReturnType<typeof vi.fn>).mock.calls[0]![0] as Record<string, unknown>
    expect(enrichInput.provider).toBe('threerouter')
    expect(enrichInput.model).toBe('deepseek-v4-pro')
    expect(enrichInput.episodeIds).toEqual(['ep-9', 'ep-10'])
    // 后台 worker 模式：轮询看到有集落库时刷新、队列完成刷新、富化后再刷新。
    // mock 的 worker 一次性跑完 2 集，轮询只看到一次状态变化 → 共 3 次。
    await waitFor(() => { expect(onEpisodesGenerated).toHaveBeenCalledTimes(3) })
    expect(container.querySelector('[data-pipeline-notice]')?.textContent).toContain(en.pipelineBatchDoneSummary.replace('{done}', '2').replace('{failed}', '0'))
  })

  it('队列完成只把本次新生成的集交回外层，不给旧的空「第 0 集」机会被选中', async () => {
    const oldEmpty = { id: 'ep-0', no: 0 }
    const fresh1 = { id: 'ep-new-1', no: 1 }
    const fresh2 = { id: 'ep-new-2', no: 2 }
    // 本测试只验证「完成回执只含本次集」，不需要模拟逐集推进：worker 一次跑完，
    // 轮询第一次就拿到全 succeeded（省去 2 秒轮询间隔导致 waitFor 超时）。
    const getGenerationJob = vi.fn(async () => ({
      id: 'job-1', projectId: 'prj-1', scriptHash: 'h', status: 'running' as const, provider: 'threerouter', model: 'deepseek-v4-pro',
      slices: [{ no: 1, title: '第一集' }, { no: 2, title: '第二集' }],
      items: [
        { no: 1, status: 'succeeded' as const, attempts: 1, episodeId: 'ep-new-1' },
        { no: 2, status: 'succeeded' as const, attempts: 1, episodeId: 'ep-new-2' },
      ],
    }))
    const onEpisodesGenerated = vi.fn()
    const api = queueApi({
      getGenerationJob: getGenerationJob as never,
      listEpisodes: vi.fn(async () => [oldEmpty, fresh1, fresh2] as never),
    })
    const { container } = render(
      <PipelineCard api={api} t={t} projectId="prj-1" onEpisodesGenerated={onEpisodesGenerated} />,
    )
    fireEvent.change(scriptInput(container), { target: { value: '雨夜街头。' } })
    fireEvent.click(generateButton(container))
    await waitFor(() => { expect(container.querySelector('[data-pipeline-notice]')?.textContent).toContain(batchDonePrefix) })
    // 「完成时」那次回调（不带 selectFirst:false）只含本次生成的两集，没有旧 ep-0
    const calls = onEpisodesGenerated.mock.calls as unknown as Array<[readonly { id: string }[], { selectFirst?: boolean }?]>
    const completionCall = calls.find(call => call[1] === undefined)
    expect(completionCall).toBeDefined()
    expect(completionCall![0].map(ep => ep.id)).toEqual(['ep-new-1', 'ep-new-2'])
    // 其余刷新（每集中途 + 富化后）都明确标了 selectFirst:false，不切用户正在审的集
    for (const call of calls.filter(call => call[1] !== undefined)) expect(call[1]).toMatchObject({ selectFirst: false })
  })

  it('剧本已带「第 N 集」标记时跳过 AI 分集，直接按标记建队列任务', async () => {
    const outlineEpisodes = vi.fn(async () => ({
      episodes: [{ title: '不该调用' }], warnings: [], source: 'rules' as const,
    }))
    const startGenerationJob = vi.fn(async () => ({
      id: 'job-1', projectId: 'prj-1', scriptHash: 'h', status: 'running' as const, provider: 'threerouter', model: 'deepseek-v4-pro',
      slices: [{ no: 1, title: '第一集' }, { no: 2, title: '第二集' }],
      items: [
        { no: 1, status: 'pending' as const, attempts: 0 },
        { no: 2, status: 'pending' as const, attempts: 0 },
      ],
    }))
    const api = queueApi({
      outlineEpisodes: outlineEpisodes as never,
      startGenerationJob: startGenerationJob as never,
    })
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(scriptInput(container), {
      target: { value: '第 1 集：雨夜街头。\n林夏抬头。\n第 2 集：重逢。\n包拯现身。' },
    })
    fireEvent.click(generateButton(container))
    await waitFor(() => { expect(startGenerationJob).toHaveBeenCalledTimes(1) })
    // 有标记直接按标记切片，不花一次 AI 分集调用，也不传 outlines
    expect(outlineEpisodes).not.toHaveBeenCalled()
    const payload = (startGenerationJob.mock.calls[0] as unknown as Array<Record<string, unknown>>)[0]!
    expect(payload).not.toHaveProperty('outlines')
  })

  it('只有零散「5 集：说明」伪标记时先 AI 分集，不直接按标记建任务（避免报错）', async () => {
    const outlineEpisodes = vi.fn(async () => ({
      episodes: [{ title: '第一集' }, { title: '第二集' }], warnings: [], source: 'rules' as const,
    }))
    const startGenerationJob = vi.fn(async () => ({
      id: 'job-1', projectId: 'prj-1', scriptHash: 'h', status: 'running' as const, provider: 'threerouter', model: 'deepseek-v4-pro',
      slices: [{ no: 1, title: '第一集' }, { no: 2, title: '第二集' }],
      items: [
        { no: 1, status: 'pending' as const, attempts: 0 },
        { no: 2, status: 'pending' as const, attempts: 0 },
      ],
    }))
    const api = queueApi({
      outlineEpisodes: outlineEpisodes as never,
      startGenerationJob: startGenerationJob as never,
    })
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    // 用户真实剧本：色表说明里的「5 集：灰、绿。」被正则命中，但不构成有效分集
    fireEvent.change(scriptInput(container), {
      target: { value: '6. 颜色。\n1-4 集：金色、红、亮。\n5 集：灰、绿。\n9-10 集：纯白，白到失真。' },
    })
    fireEvent.click(generateButton(container))
    await waitFor(() => { expect(outlineEpisodes).toHaveBeenCalledTimes(1) })
    await waitFor(() => { expect(startGenerationJob).toHaveBeenCalledTimes(1) })
    // 走 AI 分集后把分集表交给宿主，不再靠标记切片
    const payload = (startGenerationJob.mock.calls[0] as unknown as Array<Record<string, unknown>>)[0]!
    expect(payload).toHaveProperty('outlines')
  })

  it('选模型时把模型交给分集与建任务端点，任务带回的富化警告如实显示', async () => {
    // 用户口径：资产富化内嵌在建任务阶段——先富化再逐集落分镜，警告存进任务由前端显示。
    const outlineEpisodes = vi.fn(async () => ({
      episodes: [{ title: '第一集' }, { title: '第二集' }], warnings: [], source: 'rules' as const,
    }))
    const startGenerationJob = vi.fn(async () => ({
      id: 'job-1', projectId: 'prj-1', scriptHash: 'h', status: 'running' as const, provider: 'threerouter', model: 'deepseek-v4-pro',
      slices: [{ no: 1, title: '第一集' }, { no: 2, title: '第二集' }],
      items: [
        { no: 1, status: 'pending' as const, attempts: 0 },
        { no: 2, status: 'pending' as const, attempts: 0 },
      ],
      warnings: ['场景提取失败：超时'],
    }))
    const jobWithWarning = {
      id: 'job-1', projectId: 'prj-1', scriptHash: 'h', status: 'running' as const, provider: 'threerouter', model: 'deepseek-v4-pro',
      slices: [{ no: 1, title: '第一集' }, { no: 2, title: '第二集' }],
      items: [
        { no: 1, status: 'succeeded' as const, attempts: 1 },
        { no: 2, status: 'succeeded' as const, attempts: 1 },
      ],
      warnings: ['场景提取失败：超时'],
    }
    const api = queueApi({
      listTextModels: vi.fn(async () => ({
        models: [{ provider: 'deepseek', id: 'deepseek-chat', name: 'DeepSeek', providerName: 'DeepSeek' }],
      })),
      outlineEpisodes: outlineEpisodes as never,
      startGenerationJob: startGenerationJob as never,
      getGenerationJob: vi.fn(async () => jobWithWarning) as never,
    })
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(scriptInput(container), { target: { value: '雨夜街头。林夏抬头。' } })
    await waitFor(() => {
      expect(container.querySelectorAll('[data-pipeline-text-model] option')).toHaveLength(1)
    })
    fireEvent.change(container.querySelector('[data-pipeline-text-model]') as HTMLSelectElement, {
      target: { value: 'deepseek::deepseek-chat' },
    })
    fireEvent.click(generateButton(container))

    await waitFor(() => { expect(outlineEpisodes).toHaveBeenCalledTimes(1) })
    expect(outlineEpisodes).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'deepseek', model: 'deepseek-chat',
    }))
    await waitFor(() => { expect(startGenerationJob).toHaveBeenCalledTimes(1) })
    expect(startGenerationJob).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'deepseek', model: 'deepseek-chat',
    }))
    // 富化警告并入任务提示行，不阻断已落库的集
    await waitFor(() => {
      expect(container.querySelector('[data-pipeline-notice]')?.textContent).toContain('场景提取失败')
    })
  })

  it('富化警告不阻断剧本：警告进提示行，集照常落库并回调', async () => {
    const startGenerationJob = vi.fn(async () => ({
      id: 'job-1', projectId: 'prj-1', scriptHash: 'h', status: 'running' as const, provider: 'threerouter', model: 'deepseek-v4-pro',
      slices: [{ no: 1, title: '第一集' }, { no: 2, title: '第二集' }],
      items: [
        { no: 1, status: 'pending' as const, attempts: 0 },
        { no: 2, status: 'pending' as const, attempts: 0 },
      ],
      warnings: ['资产自动富化失败：模型额度不足'],
    }))
    const jobWithWarning = {
      id: 'job-1', projectId: 'prj-1', scriptHash: 'h', status: 'running' as const, provider: 'threerouter', model: 'deepseek-v4-pro',
      slices: [{ no: 1, title: '第一集' }, { no: 2, title: '第二集' }],
      items: [
        { no: 1, status: 'succeeded' as const, attempts: 1 },
        { no: 2, status: 'succeeded' as const, attempts: 1 },
      ],
      warnings: ['资产自动富化失败：模型额度不足'],
    }
    const api = queueApi({
      startGenerationJob: startGenerationJob as never,
      getGenerationJob: vi.fn(async () => jobWithWarning) as never,
    })
    const onEpisodesGenerated = vi.fn()
    const { container } = render(
      <PipelineCard api={api} t={t} projectId="prj-1" onEpisodesGenerated={onEpisodesGenerated} />,
    )
    fireEvent.change(scriptInput(container), { target: { value: '雨夜街头。' } })
    fireEvent.click(generateButton(container))

    await waitFor(() => {
      expect(container.querySelector('[data-pipeline-notice]')?.textContent)
        .toContain('模型额度不足')
    })
    // 后台 worker 模式：轮询看到落库刷新 + 完成回调 = 2 次；富化警告只是附加提示
    expect(onEpisodesGenerated).toHaveBeenCalledTimes(2)
    expect(container.querySelector('[data-pipeline-error]')).toBeNull()
  })

  it('没选文本模型时不把模型交给分集与建任务端点（富化在宿主内按模型开关判断）', async () => {
    const outlineEpisodes = vi.fn(async () => ({
      episodes: [{ title: '第一集' }, { title: '第二集' }], warnings: [], source: 'rules' as const,
    }))
    const startGenerationJob = vi.fn(async () => ({
      id: 'job-1', projectId: 'prj-1', scriptHash: 'h', status: 'running' as const, provider: 'threerouter', model: 'deepseek-v4-pro',
      slices: [{ no: 1, title: '第一集' }, { no: 2, title: '第二集' }],
      items: [
        { no: 1, status: 'pending' as const, attempts: 0 },
        { no: 2, status: 'pending' as const, attempts: 0 },
      ],
    }))
    const api = queueApi({
      outlineEpisodes: outlineEpisodes as never,
      startGenerationJob: startGenerationJob as never,
    })
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(scriptInput(container), { target: { value: '雨夜街头。' } })
    fireEvent.click(generateButton(container))
    await waitFor(() => { expect(startGenerationJob).toHaveBeenCalledTimes(1) })
    const startPayload = (startGenerationJob.mock.calls[0] as unknown as Array<Record<string, unknown>>)[0]!
    expect(startPayload).not.toHaveProperty('provider')
    expect(startPayload).not.toHaveProperty('model')
    const outlinePayload = (outlineEpisodes.mock.calls[0] as unknown as Array<Record<string, unknown>>)[0]!
    expect(outlinePayload).not.toHaveProperty('provider')
  })

  it('生成中按钮禁用并显示进行态；失败如实报错', async () => {
    // 无「第 N 集」标记先走 outline；用未完成的分集请求把界面卡在进行态
    let resolveOutline!: (value: { episodes: readonly { title: string }[]; warnings: readonly string[]; source: 'rules' }) => void
    const outlineEpisodes = vi.fn(() => new Promise<{ episodes: readonly { title: string }[]; warnings: readonly string[]; source: 'rules' }>(done => { resolveOutline = done }))
    const api = queueApi({ outlineEpisodes: outlineEpisodes as never })
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(scriptInput(container), { target: { value: '一句话创意。' } })
    fireEvent.click(generateButton(container))
    await waitFor(() => {
      expect(generateButton(container).disabled).toBe(true)
      expect(generateButton(container).textContent).toContain(en.pipelineGeneratingScript)
    })
    resolveOutline({ episodes: [{ title: '第一集' }, { title: '第二集' }], warnings: [], source: 'rules' })
    // outline 完成后还要逐集跑完队列，按钮才恢复可点
    await waitFor(() => {
      expect(container.querySelector('[data-pipeline-notice]')?.textContent).toContain(batchDonePrefix)
      expect(generateButton(container).disabled).toBe(false)
    })

    const failing = queueApi({ startGenerationJob: vi.fn(async () => { throw new Error('宿主拒绝了') }) as never })
    const view = render(<PipelineCard api={failing} t={t} projectId="prj-1" />)
    fireEvent.change(scriptInput(view.container), { target: { value: '另一句话。' } })
    fireEvent.click(generateButton(view.container))
    await waitFor(() => {
      expect(view.container.querySelector('[data-pipeline-error]')?.textContent).toContain('宿主拒绝了')
    })
  })

  it('导入后展示全文总字数（不切段），原文并入剧本框', async () => {
    const api = makeApi()
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    const file = new File(['正文'], 'episode.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
    fireEvent.change(container.querySelector('[data-pipeline-import-file]') as HTMLInputElement, { target: { files: [file] } })
    await waitFor(() => { expect(scriptInput(container).value).toBe('导入的正文。') })
    expect(container.querySelector('[data-pipeline-script-chars]')?.textContent)
      .toBe(en.pipelineScriptChars.replace('{chars}', '6'))
    expect(container.querySelector('[data-pipeline-window-select]')).toBeNull()
    expect(container.querySelector('[data-pipeline-imported-item="episode.docx"]')).not.toBeNull()
    expect(container.querySelector('[data-pipeline-notice]')?.textContent).toContain('episode.docx')
  })

  it('没有项目时按钮禁用并说明原因', () => {
    const { container } = render(<PipelineCard api={makeApi()} t={t} />)
    fireEvent.change(scriptInput(container), { target: { value: '剧本' } })
    expect(generateButton(container).disabled).toBe(true)
    expect(container.textContent).toContain(en.pipelineNeedsProject)
  })

  it('切换剧集：本剧剧本原样保留，切到哪一集都是同一份', () => {
    // 用户口径：「不是本集剧本，是本剧剧本；每次切换集，应该本剧整体剧本不变的」
    const api = makeApi()
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(scriptInput(container), { target: { value: '悟空 · 古装奇幻短剧 · 10 集' } })
    act(() => { switchPipelineEpisode(api, 'ep-1') })
    expect(scriptInput(container).value).toBe('悟空 · 古装奇幻短剧 · 10 集')
    act(() => { switchPipelineEpisode(api, 'ep-2') })
    expect(scriptInput(container).value).toBe('悟空 · 古装奇幻短剧 · 10 集')
    act(() => { switchPipelineEpisode(api, 'ep-1') })
    expect(scriptInput(container).value).toBe('悟空 · 古装奇幻短剧 · 10 集')
    // 用户主动清空就是清空，切集不会把旧内容塞回来
    fireEvent.change(scriptInput(container), { target: { value: '' } })
    act(() => { switchPipelineEpisode(api, 'ep-2') })
    expect(scriptInput(container).value).toBe('')
  })

  it('逐集生成中显示进度并可取消，取消后不报错', async () => {
    // 后台 worker 模式：任务一直停在 pending（轮询模拟生成中），取消让轮询退出并显示取消提示。
    const pendingJob = () => ({
      id: 'job-1', projectId: 'prj-1', scriptHash: 'h', status: 'running' as const,
      provider: 'threerouter', model: 'deepseek-v4-pro',
      slices: [{ no: 1, title: '第一集' }],
      items: [{ no: 1, status: 'pending' as const, attempts: 0 }],
    })
    const api = queueApi({
      getGenerationJob: vi.fn(async () => pendingJob()) as never,
      // worker 不推进状态（模拟还在后台跑），取消由前端 abort 轮询生效
      runGenerationWorkerJob: vi.fn(async input => ({ started: true, jobId: input.jobId })) as never,
    })
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(scriptInput(container), { target: { value: '一句话创意：雨夜重逢' } })
    fireEvent.click(generateButton(container))

    const cancel = await waitFor(() => {
      const button = container.querySelector('[data-pipeline-batch-cancel]') as HTMLButtonElement | null
      if (button === null) throw new Error('cancel button not rendered')
      return button
    })
    expect(container.querySelector('[data-pipeline-batch-progress]')?.getAttribute('role')).toBe('progressbar')
    fireEvent.click(cancel)
    await waitFor(() => {
      expect(container.querySelector('[data-pipeline-notice]')?.textContent).toBe(en.pipelineGenerateCancelled)
    })
    expect(container.querySelector('[data-pipeline-error]')).toBeNull()
  })

  it('切换到新剧集后清掉上一次的生成回执与进度（不 abort 任务）', async () => {
    const api = queueApi()
    const view = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(scriptInput(view.container), { target: { value: '雨夜街头。' } })
    fireEvent.click(generateButton(view.container))
    // 等生成完成，确认旧项目有进度和批量完成提示
    await waitFor(() => {
      expect(view.container.querySelector('[data-pipeline-notice]')?.textContent).toContain(batchDonePrefix)
    })
    expect(view.container.querySelector('[data-pipeline-batch-progress]')).not.toBeNull()
    // 切到新项目：进度条与完成回执都应清空
    view.rerender(<PipelineCard api={api} t={t} projectId="prj-2" />)
    await waitFor(() => {
      expect(view.container.querySelector('[data-pipeline-batch-progress]')).toBeNull()
      expect(view.container.querySelector('[data-pipeline-notice]')?.textContent ?? '').toBe('')
    })
  })

  it('完成提示如实报出引用已补镜数', async () => {
    const api = queueApi({
      enrichEpisodeAssets: vi.fn(async () => ({
        resources: [], prompts: 0, linkedShots: 5, warnings: [],
      })) as never,
    })
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(scriptInput(container), { target: { value: '雨夜街头。' } })
    fireEvent.click(generateButton(container))
    await waitFor(() => {
      expect(container.querySelector('[data-pipeline-notice]')?.textContent).toContain(en.pipelineRefsLinked.replace('{n}', '5'))
    })
  })

  it('富化失败时如实提示引用未自动补，不假装完成', async () => {
    const api = queueApi({
      enrichEpisodeAssets: vi.fn(async () => { throw new Error('模型额度不足') }) as never,
    })
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(scriptInput(container), { target: { value: '雨夜街头。' } })
    fireEvent.click(generateButton(container))
    await waitFor(() => {
      const notice = container.querySelector('[data-pipeline-notice]')?.textContent ?? ''
      expect(notice).toContain(en.pipelineRefsNotLinked)
      expect(notice).toContain('模型额度不足')
    })
  })

  it('进度轮询单次失败（RPC 瞬断）能容忍，不把已成功的生成误报成 Failed to fetch', async () => {
    let pollCount = 0
    const doneJob = () => ({
      id: 'job-1', projectId: 'prj-1', scriptHash: 'h', status: 'running' as const,
      provider: 'threerouter', model: 'deepseek-v4-pro',
      slices: [{ no: 1, title: '第一集' }],
      items: [{ no: 1, status: 'succeeded' as const, attempts: 1, episodeId: 'ep-1' }],
    })
    const api = queueApi({
      getGenerationJob: vi.fn(async () => {
        pollCount += 1
        if (pollCount === 1) throw new Error('Failed to fetch')
        return doneJob()
      }) as never,
    })
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(scriptInput(container), { target: { value: '雨夜街头。' } })
    fireEvent.click(generateButton(container))
    // 第一次轮询失败被吞掉，第二次成功 → 正常显示批量完成，不报 Failed to fetch
    await waitFor(() => {
      expect(container.querySelector('[data-pipeline-notice]')?.textContent).toContain(batchDonePrefix)
    }, { timeout: 5000 })
    expect(container.querySelector('[data-pipeline-error]')?.textContent ?? '').not.toContain('Failed to fetch')
  })

  it('挂载时把宿主仍在跑的批量任务接回进度（无需输入剧本），并继续轮询到完成', async () => {
    // 刷新后：本地剧本空、用户没点生成，但宿主有一个进行中的 job 在后台跑。
    const runningJob = () => ({
      id: 'job-resume', projectId: 'prj-1', scriptHash: 'h', status: 'running' as const,
      provider: 'threerouter', model: 'deepseek-v4-pro',
      slices: [{ no: 1, title: '第一集' }],
      items: [{ no: 1, status: 'pending' as const, attempts: 0 }],
    })
    const listGenerationJobs = vi.fn(async () => [runningJob()])
    let done = false
    const getGenerationJob = vi.fn(async () => done
      ? { ...runningJob(), items: [{ no: 1, status: 'succeeded' as const, attempts: 1, episodeId: 'ep-1' }] }
      : runningJob())
    const runGenerationWorkerJob = vi.fn(async () => {
      // 宿主 worker 幂等重启：模拟它把这一集跑完
      done = true
      return { started: true, jobId: 'job-resume' }
    })
    const api = queueApi({
      listGenerationJobs: listGenerationJobs as never,
      getGenerationJob: getGenerationJob as never,
      runGenerationWorkerJob: runGenerationWorkerJob as never,
    })
    // 关键：不输入任何剧本，直接渲染
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    // 挂载即查 jobs/list，进度条出现，说明接回了后台任务
    await waitFor(() => { expect(listGenerationJobs).toHaveBeenCalledWith('prj-1') })
    await waitFor(() => {
      expect(container.querySelector('[data-pipeline-batch-progress]')).not.toBeNull()
    })
    // 继续轮询到完成：宿主 worker 幂等重启后集跑完，界面显示批量完成回执
    await waitFor(() => {
      expect(container.querySelector('[data-pipeline-notice]')?.textContent).toContain(batchDonePrefix)
    }, { timeout: 5000 })
    // 未因「剧本为空」报错（resume 分支跳过剧本检查）
    expect(container.querySelector('[data-pipeline-error]')).toBeNull()
  })

  it('挂载时不接回已完成的 job（worker 已停，旧回执不弹），也不重复启动 worker', async () => {
    const completedJob = {
      id: 'job-old', projectId: 'prj-1', scriptHash: 'h', status: 'completed' as const,
      provider: 'threerouter', model: 'deepseek-v4-pro',
      slices: [{ no: 1, title: '第一集' }],
      items: [{ no: 1, status: 'succeeded' as const, attempts: 1, episodeId: 'ep-1' }],
    }
    const runGenerationWorkerJob = vi.fn(async () => ({ started: true, jobId: 'job-old' }))
    const api = queueApi({
      listGenerationJobs: vi.fn(async () => [completedJob]) as never,
      runGenerationWorkerJob: runGenerationWorkerJob as never,
    })
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    // 给恢复 effect 一点时间跑完（jobs/list resolve + 判定）
    await waitFor(() => {
      expect(container.querySelector('[data-pipeline-batch-progress]')).toBeNull()
      expect(runGenerationWorkerJob).not.toHaveBeenCalled()
    })
  })

  it('挂载时 jobs/list 报错静默降级，不打扰用户（列表刷新仍能看到已落库的集）', async () => {
    const api = queueApi({
      listGenerationJobs: vi.fn(async () => { throw new Error('Failed to fetch') }) as never,
    })
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    await waitFor(() => {
      expect(container.querySelector('[data-pipeline-error]')).toBeNull()
      expect(container.querySelector('[data-pipeline-batch-progress]')).toBeNull()
    })
  })

  it('自动分集文案中性正向，不把「无第 N 集标记」写成告警', () => {
    expect(en.pipelineAutoSplit).not.toContain('No episode markers')
    expect(zh.pipelineAutoSplit).not.toContain('未识别到')
    expect(en.pipelineAutoSplit).toContain('{count}')
    expect(zh.pipelineAutoSplit).toContain('{count}')
  })

  it('无标记剧本开跑时就告知分了几集，收尾只报结果与引用、不再拼分集说明', async () => {
    let releaseWorker: (() => void) | undefined
    const workerGate = new Promise<void>(done => { releaseWorker = done })
    let finished = false
    const snapshot = () => ({
      id: 'job-1', projectId: 'prj-1', scriptHash: 'h', status: 'running' as const,
      provider: 'threerouter', model: 'deepseek-v4-pro',
      slices: [{ no: 1, title: '第一集' }, { no: 2, title: '第二集' }],
      items: [1, 2].map(no => ({
        no, status: finished ? 'succeeded' as const : 'pending' as const, attempts: 0,
        ...finished ? { episodeId: `ep-${no}` } : {},
      })),
    })
    const api = queueApi({
      getGenerationJob: vi.fn(async () => snapshot()) as never,
      runGenerationWorkerJob: vi.fn(async () => { await workerGate; finished = true; return { started: true, jobId: 'job-1' } }) as never,
    })
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(scriptInput(container), { target: { value: '雨夜街头。林夏抬头。' } })
    fireEvent.click(generateButton(container))
    // 开跑瞬间（worker 尚未结束）就正向告知分了几集，进度交给进度条
    await waitFor(() => {
      expect(container.querySelector('[data-pipeline-notice]')?.textContent)
        .toContain(en.pipelineAutoSplit.replace('{count}', '2'))
    })
    expect(container.querySelector('[data-pipeline-notice]')?.textContent)
      .not.toContain('尚有 2 集进行中')
    // 放行 worker 跑完，收尾 notice 只报批量完成与引用，不再重复分集说明
    releaseWorker?.()
    await waitFor(() => {
      expect(container.querySelector('[data-pipeline-notice]')?.textContent).toContain(batchDonePrefix)
    }, { timeout: 8000 })
    expect(container.querySelector('[data-pipeline-notice]')?.textContent)
      .not.toContain(en.pipelineAutoSplit.replace('{count}', '2'))
  })
})
