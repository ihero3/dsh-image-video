// @vitest-environment jsdom
/**
 * 生成剧本的接口契约（队列化之后）：文本模型 / 技能 / 文件导入都只为「生成剧本」服务。
 *
 * - 没有「第 N 集」标记时先调 `episodes/outline` 分集，再交 `jobs/start` 队列；
 * - 剧本模型默认不下发 provider/model；选了模型才交给分集与建任务两个端点；
 * - 技能直接在下拉里选，切换后下发最新选中的 id，正文不插标记；
 * - 导入文件写进共享 store，角色 / 场景 / 道具分区共用同一份原文；
 * - 整篇正文一次交给分集与队列：不再按章节切段、不展示「第几段」。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { WorkbenchApi } from '../src/client/api.ts'
import { PipelineCard } from '../src/client/PipelineCard.tsx'
import { en, type WorkbenchLocaleKey } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  // 剧本草稿按项目（本剧）存，用例之间必须清掉，否则上一个用例导入的正文会累积到下一个
  localStorage.clear()
})

const t = (key: WorkbenchLocaleKey): string => en[key]

function makeApi(overrides: Partial<WorkbenchApi> = {}): WorkbenchApi {
  return {
    listTextModels: vi.fn(async () => ({
      models: [{ provider: 'deepseek', providerName: 'DeepSeek', id: 'chat', name: 'Chat' }],
    })),
    listSkills: vi.fn(async () => []),
    suggestEpisodeCounts: vi.fn(async () => ({ episodes: 2, segments: 4, shots: 5 })),
    importScript: vi.fn(async (input: { fileName: string }) => ({ fileName: input.fileName, text: '导入的正文。', bytes: 12 })),
    ...overrides,
  } as unknown as WorkbenchApi
}

/** 单按钮统一走队列：生成相关用例需要一套完整的队列端点假实现。 */
function queueApi(overrides: Partial<WorkbenchApi> = {}): WorkbenchApi {
  const snapshot = () => ({
    id: 'job-1', projectId: 'prj-1', scriptHash: 'h', status: 'completed' as const,
    provider: 'threerouter', model: 'deepseek-v4-pro',
    slices: [{ no: 1, title: '第一集' }, { no: 2, title: '第二集' }],
    items: [
      { no: 1, status: 'succeeded' as const, attempts: 1, episodeId: 'ep-9' },
      { no: 2, status: 'succeeded' as const, attempts: 1, episodeId: 'ep-10' },
    ],
  })
  return makeApi({
    outlineEpisodes: vi.fn(async () => ({
      episodes: [{ title: '第一集' }, { title: '第二集' }], warnings: [], source: 'rules' as const,
    })),
    startGenerationJob: vi.fn(async () => snapshot()),
    getGenerationJob: vi.fn(async () => snapshot()),
    runGenerationJobStep: vi.fn(async () => ({ no: 1, status: 'succeeded' as const, attempts: 1 })),
    reviewGenerationJob: vi.fn(async () => []),
    enrichEpisodeAssets: vi.fn(async () => ({ resources: [], prompts: 0, linkedShots: 0, warnings: [] })),
    listEpisodes: vi.fn(async () => [{ id: 'ep-9' }, { id: 'ep-10' }] as never),
    ...overrides,
  })
}

const scriptInput = (container: HTMLElement): HTMLTextAreaElement =>
  container.querySelector('[data-pipeline-script]') as HTMLTextAreaElement
const generateButton = (container: HTMLElement): HTMLButtonElement =>
  container.querySelector('[data-pipeline-script-generate]') as HTMLButtonElement
const payloadOf = (spy: ReturnType<typeof vi.fn>): Record<string, unknown> =>
  ((spy.mock.calls[0] as unknown as Array<Record<string, unknown>>)?.[0] ?? {}) as Record<string, unknown>

describe('生成剧本 · 文本模型与技能', () => {
  it('默认只用规则：不下发 provider/model，也不调自动推荐', async () => {
    const suggestEpisodeCounts = vi.fn(async () => ({ episodes: 2, segments: 3, shots: 4 }))
    const api = queueApi({ suggestEpisodeCounts })
    const outlineEpisodes = api.outlineEpisodes as ReturnType<typeof vi.fn>
    const startGenerationJob = api.startGenerationJob as ReturnType<typeof vi.fn>
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(scriptInput(container), { target: { value: '雨夜街头。林夏抬头。' } })
    fireEvent.click(generateButton(container))
    await waitFor(() => { expect(startGenerationJob).toHaveBeenCalledTimes(1) })
    expect(payloadOf(outlineEpisodes)).toMatchObject({ script: '雨夜街头。林夏抬头。' })
    expect(payloadOf(outlineEpisodes)).not.toHaveProperty('provider')
    expect(payloadOf(outlineEpisodes)).not.toHaveProperty('model')
    expect(payloadOf(startGenerationJob)).not.toHaveProperty('provider')
    expect(payloadOf(startGenerationJob)).not.toHaveProperty('model')
    expect(suggestEpisodeCounts).not.toHaveBeenCalled()
  })

  it('长剧本整本交给分集与建任务端点，不在客户端切段或截断', async () => {
    const api = queueApi()
    const outlineEpisodes = api.outlineEpisodes as ReturnType<typeof vi.fn>
    const startGenerationJob = api.startGenerationJob as ReturnType<typeof vi.fn>
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    // 模拟导入整本长剧本（远超 20 万字单集上限）
    const longScript = '这是一句用于模拟整本小说的正文内容。'.repeat(12_000)
    fireEvent.change(scriptInput(container), { target: { value: longScript } })
    fireEvent.click(generateButton(container))
    await waitFor(() => { expect(startGenerationJob).toHaveBeenCalledTimes(1) })
    expect(payloadOf(outlineEpisodes).script).toBe(longScript)
    expect(payloadOf(startGenerationJob).script).toBe(longScript)
    // 分集表整表交给建任务，宿主按句边界切原文；不再带旧的 minEpisodes
    expect(payloadOf(startGenerationJob).outlines).toEqual([{ title: '第一集' }, { title: '第二集' }])
    expect(payloadOf(startGenerationJob)).not.toHaveProperty('minEpisodes')
  })

  it('选了文本模型：provider/model 交给分集与建任务两个端点', async () => {
    const suggestEpisodeCounts = vi.fn(async () => ({ episodes: 2, segments: 4, shots: 5 }))
    const api = queueApi({ suggestEpisodeCounts })
    const outlineEpisodes = api.outlineEpisodes as ReturnType<typeof vi.fn>
    const startGenerationJob = api.startGenerationJob as ReturnType<typeof vi.fn>
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    await waitFor(() => { expect(container.querySelectorAll('[data-pipeline-text-model] option').length).toBe(1) })
    fireEvent.change(container.querySelector('[data-pipeline-text-model]') as HTMLSelectElement, { target: { value: 'deepseek::chat' } })
    fireEvent.change(scriptInput(container), { target: { value: '一句话创意。' } })
    fireEvent.click(generateButton(container))
    await waitFor(() => { expect(startGenerationJob).toHaveBeenCalledTimes(1) })
    expect(payloadOf(outlineEpisodes)).toMatchObject({ script: '一句话创意。', provider: 'deepseek', model: 'chat' })
    expect(payloadOf(startGenerationJob)).toMatchObject({ provider: 'deepseek', model: 'chat' })
    expect(suggestEpisodeCounts).not.toHaveBeenCalled()
  })

  it('分集结果不足 2 集：如实报错，不建队列任务', async () => {
    const outlineEpisodes = vi.fn(async () => ({
      episodes: [{ title: '唯一一集' }], warnings: [], source: 'rules' as const,
    }))
    const startGenerationJob = vi.fn(async () => {
      throw new Error('分集不足时不该建任务')
    })
    const api = queueApi({ outlineEpisodes, startGenerationJob })
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(scriptInput(container), { target: { value: '一句话创意。' } })
    fireEvent.click(generateButton(container))
    await waitFor(() => {
      expect(container.querySelector('[data-pipeline-error]')?.textContent).toContain(en.pipelineGenerateNeedsSource)
    })
    expect(startGenerationJob).not.toHaveBeenCalled()
  })

  it('技能在下拉里直接选择，切换后按新技能生成，正文不插标记', async () => {
    const skills = [
      { id: 'skill-a', kind: 'production' as const, name: '短剧导演', description: '', prompt: '镜头要稳', builtin: true, enabled: true },
      { id: 'skill-b', kind: 'production' as const, name: '电影感', description: '', prompt: '胶片质感', builtin: true, enabled: true },
    ]
    const api = queueApi({ listSkills: vi.fn(async () => skills) as unknown as WorkbenchApi['listSkills'] })
    const startGenerationJob = api.startGenerationJob as ReturnType<typeof vi.fn>
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    const select = container.querySelector('[data-pipeline-skill]') as HTMLSelectElement
    await waitFor(() => { expect(select.options.length).toBe(3) })
    // 两条技能一直在下拉里，选中状态由 value 表示，不往正文插标记
    expect([...select.options].map(option => option.value)).toContain('skill-a')
    expect([...select.options].map(option => option.value)).toContain('skill-b')

    fireEvent.change(select, { target: { value: 'skill-a' } })
    fireEvent.change(scriptInput(container), { target: { value: '雨夜街头。' } })
    fireEvent.click(generateButton(container))
    await waitFor(() => { expect(startGenerationJob).toHaveBeenCalledTimes(1) })
    expect(payloadOf(startGenerationJob).script).toBe('雨夜街头。')
    expect(payloadOf(startGenerationJob)).toMatchObject({ skillId: 'skill-a' })
  })

  it('切换技能后下发最新选中的 id，正文里的旧 token 仍被清掉', async () => {
    const skills = [
      { id: 'skill-a', kind: 'production' as const, name: '短剧导演', description: '', prompt: '', builtin: true, enabled: true },
      { id: 'skill-b', kind: 'production' as const, name: '电影感', description: '', prompt: '', builtin: true, enabled: true },
    ]
    const api = queueApi({ listSkills: vi.fn(async () => skills) as unknown as WorkbenchApi['listSkills'] })
    const startGenerationJob = api.startGenerationJob as ReturnType<typeof vi.fn>
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    const select = container.querySelector('[data-pipeline-skill]') as HTMLSelectElement
    await waitFor(() => { expect(select.options.length).toBe(3) })
    fireEvent.change(select, { target: { value: 'skill-a' } })
    fireEvent.change(select, { target: { value: 'skill-b' } })
    // 正文里即使残留旧 token，也会被清掉；skillId 以下拉当前值为准
    fireEvent.change(scriptInput(container), { target: { value: '雨夜街头。【@短剧导演】' } })
    fireEvent.click(generateButton(container))
    await waitFor(() => { expect(startGenerationJob).toHaveBeenCalledTimes(1) })
    expect(payloadOf(startGenerationJob)).toMatchObject({ script: '雨夜街头。', skillId: 'skill-b' })
  })
})

describe('生成剧本 · 共享导入', () => {
  it('导入本地文件：原文并入剧本、文件名留在共享列表、展示全文字数', async () => {
    const api = makeApi()
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(container.querySelector('[data-pipeline-import-file]') as HTMLInputElement, {
      target: { files: [new File(['正文'], 'episode.docx')] },
    })
    await waitFor(() => { expect(api.importScript).toHaveBeenCalledWith(expect.objectContaining({ fileName: 'episode.docx' })) })
    await waitFor(() => {
      expect(container.querySelector('[data-pipeline-imported-item="episode.docx"]')?.getAttribute('data-pipeline-imported-status')).toBe('done')
    })
    expect(scriptInput(container).value).toBe('导入的正文。')
    expect(container.querySelector('[data-pipeline-script-chars]')?.textContent)
      .toBe(en.pipelineScriptChars.replace('{chars}', '6'))
  })

  it('支持多选：每份文件都列在共享列表里，并逐份并入剧本', async () => {
    const importScript = vi.fn(async (input: { fileName?: string }) => ({
      fileName: input.fileName ?? '', text: `正文-${input.fileName}`, bytes: 8,
    }))
    const api = makeApi({ importScript: importScript as unknown as WorkbenchApi['importScript'] })
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(container.querySelector('[data-pipeline-import-file]') as HTMLInputElement, {
      target: { files: [new File(['a'], 'a.pdf'), new File(['b'], 'b.txt')] },
    })
    await waitFor(() => {
      expect(container.querySelector('[data-pipeline-imported-item="a.pdf"]')?.getAttribute('data-pipeline-imported-status')).toBe('done')
      expect(container.querySelector('[data-pipeline-imported-item="b.txt"]')?.getAttribute('data-pipeline-imported-status')).toBe('done')
    })
    expect(container.querySelectorAll('[data-pipeline-imported-item]').length).toBe(2)
    expect(scriptInput(container).value).toBe('正文-a.pdf\n\n正文-b.txt')
  })

  it('某份文件解析失败仍留在列表标出原因，其他文件照常并入', async () => {
    const importScript = vi.fn(async (input: { fileName?: string }) => {
      if (input.fileName === '扫描件.pdf') throw new Error('提取不到可读文字')
      return { fileName: input.fileName ?? '', text: '可用正文', bytes: 8 }
    })
    const api = makeApi({ importScript: importScript as unknown as WorkbenchApi['importScript'] })
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(container.querySelector('[data-pipeline-import-file]') as HTMLInputElement, {
      target: { files: [new File(['x'], '扫描件.pdf'), new File(['y'], '可用.txt')] },
    })
    await waitFor(() => {
      expect(container.querySelector('[data-pipeline-imported-item="扫描件.pdf"]')?.getAttribute('data-pipeline-imported-status')).toBe('failed')
    })
    expect(container.querySelector('[data-pipeline-imported-item="可用.txt"]')?.getAttribute('data-pipeline-imported-status')).toBe('done')
    expect(container.querySelector('[data-pipeline-error]')?.textContent).toContain('扫描件.pdf')
    expect(scriptInput(container).value).toBe('可用正文')
  })

  it('三级数量输入只影响摘要；生成下发的是分集表，不再带旧的三级数量或 minEpisodes', async () => {
    const api = queueApi()
    const outlineEpisodes = api.outlineEpisodes as ReturnType<typeof vi.fn>
    const startGenerationJob = api.startGenerationJob as ReturnType<typeof vi.fn>
    const { container } = render(<PipelineCard api={api} t={t} projectId="prj-1" />)
    fireEvent.change(scriptInput(container), { target: { value: '一句。两句。' } })
    fireEvent.change(container.querySelector('[data-pipeline-plan-episodes]') as HTMLInputElement, { target: { value: '2' } })
    fireEvent.change(container.querySelector('[data-pipeline-plan-segments]') as HTMLInputElement, { target: { value: '6' } })
    fireEvent.change(container.querySelector('[data-pipeline-plan-shots]') as HTMLInputElement, { target: { value: '5' } })
    fireEvent.click(generateButton(container))
    await waitFor(() => { expect(startGenerationJob).toHaveBeenCalledTimes(1) })
    expect(payloadOf(outlineEpisodes)).not.toHaveProperty('episodes')
    const payload = payloadOf(startGenerationJob)
    expect(payload).not.toHaveProperty('episodes')
    expect(payload).not.toHaveProperty('segments')
    expect(payload).not.toHaveProperty('shots')
    expect(payload).not.toHaveProperty('minEpisodes')
    expect(payload.outlines).toEqual([{ title: '第一集' }, { title: '第二集' }])
  })
})
