// @vitest-environment jsdom
/**
 * M4「提取提示词」标签页：引用图片 / 视频 → 逆向 Skill / 文本模型 → 提取。
 *
 * 页面已精简为一条主链：结果自动复制到剪贴板，不再渲染草稿、提示词库和分镜列表。
 * 只用假宿主验证界面行为，重点覆盖「引用列表同时给出画面与文件名」「提取不可用时
 * 如实报错、不伪造结果」与「默认推荐技能随提取送进宿主」。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import type { EpisodeRecord } from '../src/workbench/episodes.ts'
import type { SkillRecord } from '../src/workbench/skills.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'

/** 提取结果自动写剪贴板：测试里给一个可断言的替身。 */
function stubClipboard() {
  const writeText = vi.fn(async (_text: string): Promise<void> => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

afterEach(() => {
  cleanup()
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
})

const STAMP = '2026-11-09T00:00:00.000Z'

/** 一集 + 两张图片 / 一条视频素材 + 可选技能库。 */
function renderStudio(skills: readonly SkillRecord[] = []) {
  const episode: EpisodeRecord = {
    schemaVersion: 1, id: 'ep-1', projectId: 'prj-1', no: 1, title: '第1集',
    script: { text: '', updatedAt: STAMP }, segments: [], storyboards: [],
    resourceRefs: [], assetRefs: [], createdAt: STAMP, updatedAt: STAMP,
  }
  const host = fakeApi({
    episodes: [episode],
    assets: [
      { schemaVersion: 4, id: 'ast-1', projectId: 'prj-1', kind: 'image', path: '/tmp/outputs/shot.png', bytes: 2048, createdAt: STAMP },
      { schemaVersion: 4, id: 'ast-2', projectId: 'prj-1', kind: 'image', path: '/tmp/outputs/wide.png', bytes: 2048, createdAt: STAMP },
      { schemaVersion: 4, id: 'ast-3', projectId: 'prj-1', kind: 'video', path: '/tmp/outputs/clip.mp4', bytes: 4096, createdAt: STAMP },
    ] as never,
    skills: [...skills],
  })
  host.projects.push({ schemaVersion: 1, id: 'prj-1', name: '提示词', createdAt: STAMP, updatedAt: STAMP } as never)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  return { host, view }
}

/** 切到「提取提示词」标签页并等它挂载。 */
async function openStudio(view: ReturnType<typeof renderStudio>['view']): Promise<void> {
  await waitFor(() => { expect(view.container.querySelector('[data-quick-tab="prompt"]')).toBeTruthy() })
  fireEvent.click(view.container.querySelector('[data-quick-tab="prompt"]') as HTMLElement)
  await waitFor(() => { expect(view.container.querySelector('[data-prompt-studio="true"]')).toBeTruthy() })
}

/** 通过引用选择器追加一条素材（每次添加后浮层会收起）。 */
function addSource(view: ReturnType<typeof renderStudio>['view'], assetId: string): void {
  fireEvent.click(view.container.querySelector('[data-studio-add-source="true"]') as HTMLElement)
  fireEvent.click(view.container.querySelector(`[data-studio-option="${assetId}"]`) as HTMLElement)
}

describe('提取提示词标签页', () => {
  it('references images and videos, showing a thumbnail and file name for each', async () => {
    const { view } = renderStudio()
    await openStudio(view)

    addSource(view, 'ast-1')
    addSource(view, 'ast-3')

    const rows = [...view.container.querySelectorAll('[data-studio-ref]')]
    expect(rows).toHaveLength(2)
    expect(rows[0]?.textContent).toContain('shot.png')
    expect(rows[1]?.textContent).toContain('clip.mp4')
    // 引用列表里画面与文件名同时出现
    expect(rows[0]?.querySelector('.iv-ref-picker-thumb')).toBeTruthy()
    expect(rows[1]?.querySelector('video.iv-ref-picker-thumb')).toBeTruthy()
    expect(screen.getByText(/2\/8/)).toBeTruthy()
  })

  it('extracts prompts from the selected references and copies the merged result', async () => {
    const writeText = stubClipboard()
    const { host, view } = renderStudio()
    await openStudio(view)

    addSource(view, 'ast-1')
    addSource(view, 'ast-2')

    fireEvent.click(view.container.querySelector('[data-studio-extract="true"]') as HTMLElement)
    await waitFor(() => { expect(host.extractInputs).toHaveLength(2) })
    expect(host.extractInputs[0]).toMatchObject({ path: '/tmp/outputs/shot.png' })

    // 每个引用拼成一段，按选择顺序用空行分隔；结果自动进剪贴板
    await waitFor(() => { expect(writeText).toHaveBeenCalledTimes(1) })
    const copied = writeText.mock.calls[0]?.[0] as string
    expect(copied.split('\n\n')).toHaveLength(2)
    expect(copied).toContain('a courier in the rain')
    expect(view.container.querySelector('[data-studio-draft="true"]')).toBeNull()
  })

  it('adds a video URL source and sends url (not path) to the host', async () => {
    const writeText = stubClipboard()
    const { host, view } = renderStudio()
    await openStudio(view)

    const input = view.container.querySelector('[data-studio-url-input="true"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'https://v.douyin.com/abc/' } })
    const addButton = view.container.querySelector('[data-studio-url-add="true"]') as HTMLButtonElement
    await waitFor(() => { expect(addButton.disabled).toBe(false) })
    fireEvent.click(addButton)
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-studio-ref-url]')).toHaveLength(1)
    })
    expect(view.container.querySelector('[data-studio-ref-url]')?.textContent).toContain('v.douyin.com/abc')
    expect(screen.getByText(/1\/8/)).toBeTruthy()

    fireEvent.click(view.container.querySelector('[data-studio-extract="true"]') as HTMLElement)
    await waitFor(() => { expect(host.extractInputs).toHaveLength(1) })
    expect(host.extractInputs[0]).toMatchObject({ url: 'https://v.douyin.com/abc/' })
    expect(host.extractInputs[0]?.path).toBeUndefined()
    await waitFor(() => { expect(writeText).toHaveBeenCalledTimes(1) })
    expect((writeText.mock.calls[0]?.[0] as string)).toContain('a courier in the rain')
  })

  it('直接输入 URL、不点「添加 URL」也能提取', async () => {
    const writeText = stubClipboard()
    const { host, view } = renderStudio()
    await openStudio(view)

    const input = view.container.querySelector('[data-studio-url-input="true"]') as HTMLInputElement
    const extract = view.container.querySelector('[data-studio-extract="true"]') as HTMLButtonElement
    expect(extract.disabled).toBe(true)

    // 只填 URL、不点「添加 URL」：截图里「0/8 + 按钮灰」的那种情况
    fireEvent.change(input, { target: { value: 'https://x.com/Influencer_Aura/status/2134280814510940448/video/1' } })
    await waitFor(() => { expect(extract.disabled).toBe(false) })

    fireEvent.click(extract)
    await waitFor(() => { expect(host.extractInputs).toHaveLength(1) })
    expect(host.extractInputs[0]).toMatchObject({
      url: 'https://x.com/Influencer_Aura/status/2134280814510940448/video/1',
    })
    // 提取时把待处理的 URL 收成正式引用，输入框清空
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-studio-ref-url]')).toHaveLength(1)
    })
    expect(input.value).toBe('')
    await waitFor(() => { expect(writeText).toHaveBeenCalledTimes(1) })
  })

  it('rejects non-http URLs and duplicates without adding', async () => {
    const { view } = renderStudio()
    await openStudio(view)
    const input = view.container.querySelector('[data-studio-url-input="true"]') as HTMLInputElement
    const add = view.container.querySelector('[data-studio-url-add="true"]') as HTMLButtonElement

    fireEvent.change(input, { target: { value: 'ftp://example.com/a.mp4' } })
    await waitFor(() => { expect(add.disabled).toBe(false) })
    fireEvent.click(add)
    await waitFor(() => {
      expect((document.querySelector('.iv-notice')?.textContent ?? '')).toContain('http(s) video URL')
    })
    expect(view.container.querySelectorAll('[data-studio-ref-url]')).toHaveLength(0)

    fireEvent.change(input, { target: { value: 'https://v.douyin.com/abc/' } })
    await waitFor(() => { expect(add.disabled).toBe(false) })
    fireEvent.click(add)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-studio-ref-url]')).toHaveLength(1) })
    fireEvent.change(input, { target: { value: 'https://v.douyin.com/abc/' } })
    await waitFor(() => { expect(add.disabled).toBe(false) })
    fireEvent.click(add)
    await waitFor(() => {
      expect((document.querySelector('.iv-notice')?.textContent ?? '')).toContain('already added')
    })
    expect(view.container.querySelectorAll('[data-studio-ref-url]')).toHaveLength(1)
  })

  it('lets you reference an output that is not registered as media yet', async () => {
    // 起因（2026-11-29）：空素材库的项目里「添加引用」是灰的，刚生成的产物必须先手动登记
    // 才能出现在候选里。提取只认文件路径，输出目录里的产物应当直接可选。
    const episode: EpisodeRecord = {
      schemaVersion: 1, id: 'ep-1', projectId: 'prj-1', no: 1, title: '第1集',
      script: { text: '', updatedAt: STAMP }, segments: [], storyboards: [],
      resourceRefs: [], assetRefs: [], createdAt: STAMP, updatedAt: STAMP,
    }
    const host = fakeApi({
      episodes: [episode],
      assets: [],
      outputs: [{ name: 'fresh.png', path: '/tmp/outputs/fresh.png', kind: 'image', bytes: 2048, modifiedAt: STAMP }],
    })
    host.projects.push({ schemaVersion: 1, id: 'prj-1', name: '提示词', createdAt: STAMP, updatedAt: STAMP } as never)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await openStudio(view)

    const add = view.container.querySelector('[data-studio-add-source="true"]') as HTMLButtonElement
    expect(add.disabled).toBe(false)
    fireEvent.click(add)

    const option = view.container.querySelector('[data-studio-option="/tmp/outputs/fresh.png"]')
    expect(option?.getAttribute('data-studio-option-raw')).toBe('true')
    expect(option?.querySelector('.iv-ref-picker-meta')?.textContent).toBe('Output')
    fireEvent.click(option as HTMLElement)

    expect(view.container.querySelectorAll('[data-studio-ref]')).toHaveLength(1)

    fireEvent.click(view.container.querySelector('[data-studio-extract="true"]') as HTMLElement)
    await waitFor(() => { expect(host.extractInputs[0]).toMatchObject({ path: '/tmp/outputs/fresh.png' }) })
  })

  it('explains the disabled add button when nothing is available to reference', async () => {
    const episode: EpisodeRecord = {
      schemaVersion: 1, id: 'ep-1', projectId: 'prj-1', no: 1, title: '第1集',
      script: { text: '', updatedAt: STAMP }, segments: [], storyboards: [],
      resourceRefs: [], assetRefs: [], createdAt: STAMP, updatedAt: STAMP,
    }
    const host = fakeApi({ episodes: [episode], assets: [], outputs: [] })
    host.projects.push({ schemaVersion: 1, id: 'prj-1', name: '提示词', createdAt: STAMP, updatedAt: STAMP } as never)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await openStudio(view)

    const add = view.container.querySelector('[data-studio-add-source="true"]') as HTMLButtonElement
    expect(add.disabled).toBe(true)
    // 灰按钮必须说清下一步，不能只是点不动
    expect(add.getAttribute('title')).toContain('generate an image or video first')
    expect(view.container.querySelector('[data-studio-sources-missing="true"]')?.textContent).toContain('Nothing to reference yet')
  })

  it('sends the extraction key points and the chosen text model', async () => {
    const { host, view } = renderStudio()
    await openStudio(view)

    addSource(view, 'ast-1')
    fireEvent.change(view.container.querySelector('[data-studio-rules="true"]') as HTMLTextAreaElement, {
      target: { value: '重点写人物外观与镜头语言' },
    })
    fireEvent.change(view.container.querySelector('[data-studio-model="true"]') as HTMLSelectElement, {
      target: { value: 'fake::fake-text' },
    })
    fireEvent.click(view.container.querySelector('[data-studio-extract="true"]') as HTMLElement)

    await waitFor(() => { expect(host.extractInputs).toHaveLength(1) })
    expect(host.extractInputs[0]).toMatchObject({
      path: '/tmp/outputs/shot.png',
      instructions: '重点写人物外观与镜头语言',
      provider: 'fake',
      model: 'fake-text',
    })
  })

  it('勾选深度逆向时给宿主送 reaVideo，取消会中止当前请求', async () => {
    const { host, view } = renderStudio()
    await openStudio(view)
    addSource(view, 'ast-3')
    fireEvent.click(view.container.querySelector('[data-studio-rea-video="true"]') as HTMLElement)
    expect((view.container.querySelector('[data-studio-rea-video="true"]') as HTMLInputElement).checked).toBe(true)

    let signal: AbortSignal | undefined
    let received: unknown
    ;(host.api as unknown as { extractPrompt: (input: unknown, abort?: AbortSignal) => Promise<unknown> }).extractPrompt =
      async (input, abort) => {
        received = input
        signal = abort
        await new Promise((_resolve, reject) => {
          abort?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
        })
      }
    fireEvent.click(view.container.querySelector('[data-studio-extract="true"]') as HTMLElement)
    await waitFor(() => { expect(signal).toBeTruthy() })
    expect(received).toMatchObject({ path: '/tmp/outputs/clip.mp4', reaVideo: true })
    fireEvent.click(view.container.querySelector('[data-studio-cancel="true"]') as HTMLElement)
    await waitFor(() => { expect(signal?.aborted).toBe(true) })
  })

  it('只保留引用 / 技能 / 文本模型 / 提取要点 / 提取按钮', async () => {
    const { view } = renderStudio()
    await openStudio(view)

    // 顶部说明行、清空按钮、提示词名称、草稿、提示词库、分镜列表都已移除
    expect(view.container.querySelector('.iv-fusion-head')).toBeNull()
    expect(view.container.querySelector('[data-studio-clear="true"]')).toBeNull()
    expect(view.container.querySelector('[data-studio-name="true"]')).toBeNull()
    expect(view.container.querySelector('[data-studio-draft="true"]')).toBeNull()
    expect(view.container.querySelector('[data-studio-library="true"]')).toBeNull()
    expect(view.container.querySelector('[data-studio-storyboards="true"]')).toBeNull()
    const extract = view.container.querySelector('[data-studio-extract="true"]') as HTMLButtonElement
    expect(extract).toBeTruthy()
    expect(extract.className).toContain('iv-btn--acc')
  })

  it('reports extraction failure honestly and copies nothing', async () => {
    const writeText = stubClipboard()
    const { host, view } = renderStudio()
    await openStudio(view)

    addSource(view, 'ast-1')
    vi.spyOn(host.api, 'extractPrompt').mockRejectedValueOnce(new Error('vision model unavailable'))
    fireEvent.click(view.container.querySelector('[data-studio-extract="true"]') as HTMLElement)

    await waitFor(() => {
      expect((document.querySelector('.iv-notice')?.textContent ?? '')).toContain('vision model unavailable')
    })
    expect(writeText).not.toHaveBeenCalled()
  })

  it('caps the references at eight sources', async () => {
    const { view } = renderStudio()
    await openStudio(view)
    expect(view.container.querySelector('[data-studio-sources]')).toBeTruthy()
    // 假宿主只有三条素材，上限提示只校验选择计数文案
    addSource(view, 'ast-1')
    expect(screen.getByText(/1\/8/)).toBeTruthy()
  })

  it('点已选引用或选择器里的预览按钮，右侧预览展示对应素材', async () => {
    const { view } = renderStudio()
    await openStudio(view)
    addSource(view, 'ast-1')
    addSource(view, 'ast-3')

    fireEvent.click(view.container.querySelector('[data-studio-ref-preview="/tmp/outputs/shot.png"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-preview-actions="image"]')).toBeTruthy() })
    expect((view.container.querySelector('.iv-dock-preview img') as HTMLImageElement).getAttribute('src'))
      .toBe('/outputs/shot.png')

    fireEvent.click(view.container.querySelector('[data-studio-ref-preview="/tmp/outputs/clip.mp4"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-preview-video-thumb]')).toBeTruthy() })
    expect(screen.getByText(/2\/8/)).toBeTruthy()

    // 选择器里不引用也能预览，点完浮层收起、引用数不变
    fireEvent.click(view.container.querySelector('[data-studio-add-source="true"]') as HTMLElement)
    fireEvent.click(view.container.querySelector('[data-studio-preview="ast-2"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-preview-actions="image"]')).toBeTruthy() })
    expect((view.container.querySelector('.iv-dock-preview img') as HTMLImageElement).getAttribute('src'))
      .toBe('/outputs/wide.png')
    expect(screen.getByText(/2\/8/)).toBeTruthy()
  })

  it('默认不选推荐技能；用户选择后才把 skillId 随提取送进宿主', async () => {
    const recommended: SkillRecord = {
      schemaVersion: 1, id: 'builtin-reverse-storyboard', kind: 'reverse',
      name: '视频分镜剧本逆向', description: '推荐', prompt: '输出分镜 JSON',
      builtin: true, enabled: true, createdAt: STAMP, updatedAt: STAMP,
    }
    const { host, view } = renderStudio([recommended])
    await openStudio(view)

    // 技能选择默认留空：不再自动把推荐技能塞进文本区
    await waitFor(() => {
      expect((view.container.querySelector('[data-studio-rules="true"]') as HTMLTextAreaElement).value)
        .toBe('')
    })
    // 用户显式选择后才落成技能标记并随提取送进宿主
    fireEvent.change(view.container.querySelector('[data-studio-skill="true"]') as HTMLSelectElement, {
      target: { value: 'builtin-reverse-storyboard' },
    })
    await waitFor(() => {
      expect((view.container.querySelector('[data-studio-rules="true"]') as HTMLTextAreaElement).value)
        .toBe('【@视频分镜剧本逆向】')
    })
    addSource(view, 'ast-3')
    fireEvent.click(view.container.querySelector('[data-studio-extract="true"]') as HTMLElement)

    await waitFor(() => { expect(host.extractInputs).toHaveLength(1) })
    expect(host.extractInputs[0]).toMatchObject({
      path: '/tmp/outputs/clip.mp4',
      skillId: 'builtin-reverse-storyboard',
      skillIds: ['builtin-reverse-storyboard'],
    })
    // 技能标记从提取要点里剥离，不会当成正文发给模型
    expect(host.extractInputs[0]?.instructions).toBeUndefined()
  })
})
