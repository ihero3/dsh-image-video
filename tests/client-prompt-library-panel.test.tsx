// @vitest-environment jsdom
/**
 * 提示词库面板（2026-12-02）：技能库下方的常驻列表。
 *
 * 覆盖用户明确要求的六件事：内容/分类列表、搜索、分类筛选、点内容放大编辑并保存、
 * 删除前确认、选一条「使用」送进生图框；另加一条「别处存的提示词进库后立刻多一行」。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import type { PromptRecord } from '../src/client/api.ts'
import type { EpisodeRecord } from '../src/workbench/episodes.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import { en, zh } from '../src/client/locales.ts'

afterEach(cleanup)

const STAMP = '2026-12-02T00:00:00.000Z'

function renderLibrary(seed: readonly PromptRecord[] = []) {
  const episode: EpisodeRecord = {
    schemaVersion: 1, id: 'ep-1', projectId: 'prj-1', no: 1, title: '第1集',
    script: { text: '', updatedAt: STAMP }, segments: [], storyboards: [],
    resourceRefs: [], assetRefs: [], createdAt: STAMP, updatedAt: STAMP,
  }
  const host = fakeApi({ episodes: [episode], assets: [], prompts: [...seed] })
  host.projects.push({ schemaVersion: 1, id: 'prj-1', name: '提示词库', createdAt: STAMP, updatedAt: STAMP } as never)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  return { host, view }
}

function rowIds(view: ReturnType<typeof renderLibrary>['view']): string[] {
  return [...view.container.querySelectorAll('[data-prompt-library-row]')]
    .map(row => row.getAttribute('data-prompt-library-row') ?? '')
}

describe('提示词库面板', () => {
  it('lists content and category, then filters by search and category', async () => {
    const { view } = renderLibrary([
      { id: 'prm-1', name: 'Neon rain', text: 'neon rainy street', category: 'scene' },
      { id: 'prm-2', name: 'Closeup', text: 'character close-up', category: 'character' },
    ])
    await waitFor(() => { expect(rowIds(view)).toEqual(['prm-1', 'prm-2']) })
    expect(view.container.querySelector('[data-prompt-library-row="prm-1"]')?.textContent).toContain('neon rainy street')
    expect(view.container.querySelector('[data-prompt-library-category="prm-1"]')?.textContent).toBe('Scene')
    expect(view.container.querySelector('[data-prompt-library-category="prm-2"]')?.textContent).toBe('Character')

    fireEvent.change(view.container.querySelector('[data-prompt-library-search="true"]') as HTMLInputElement, {
      target: { value: 'neon' },
    })
    await waitFor(() => { expect(rowIds(view)).toEqual(['prm-1']) })

    fireEvent.change(view.container.querySelector('[data-prompt-library-search="true"]') as HTMLInputElement, {
      target: { value: '' },
    })
    fireEvent.change(view.container.querySelector('[data-prompt-library-filter="true"]') as HTMLSelectElement, {
      target: { value: 'character' },
    })
    await waitFor(() => { expect(rowIds(view)).toEqual(['prm-2']) })
  })

  it('opens the enlarged editor from the content, edits text and category, then saves', async () => {
    const { host, view } = renderLibrary([
      { id: 'prm-1', name: 'Neon rain', text: 'neon rainy street', category: 'scene' },
    ])
    await waitFor(() => { expect(rowIds(view)).toEqual(['prm-1']) })

    fireEvent.click(view.container.querySelector('[data-prompt-library-edit="prm-1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-prompt-library-editor="true"]')).toBeTruthy() })
    expect((view.container.querySelector('[data-prompt-library-draft-text="true"]') as HTMLTextAreaElement).value)
      .toBe('neon rainy street')

    fireEvent.change(view.container.querySelector('[data-prompt-library-draft-text="true"]') as HTMLTextAreaElement, {
      target: { value: 'updated neon street' },
    })
    fireEvent.change(view.container.querySelector('[data-prompt-library-draft-category="true"]') as HTMLSelectElement, {
      target: { value: 'camera' },
    })
    fireEvent.click(view.container.querySelector('[data-prompt-library-editor-save="true"]') as HTMLElement)

    await waitFor(() => {
      expect(host.prompts[0]).toMatchObject({ text: 'updated neon street', category: 'camera', source: 'manual' })
    })
    await waitFor(() => { expect(view.container.querySelector('[data-prompt-library-editor="true"]')).toBeNull() })
    expect(view.container.querySelector('[data-prompt-library-category="prm-1"]')?.textContent).toBe('Camera')
  })

  it('asks for confirmation before deleting and keeps the row when cancelled', async () => {
    const { host, view } = renderLibrary([
      { id: 'prm-1', name: 'Neon rain', text: 'neon rainy street', category: 'scene' },
    ])
    await waitFor(() => { expect(rowIds(view)).toEqual(['prm-1']) })

    fireEvent.click(view.container.querySelector('[data-prompt-library-delete="prm-1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-prompt-library-confirm="true"]')).toBeTruthy() })
    expect(host.prompts).toHaveLength(1)

    fireEvent.click(view.container.querySelector('[data-prompt-library-confirm-cancel="true"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-prompt-library-confirm="true"]')).toBeNull() })
    expect(rowIds(view)).toEqual(['prm-1'])

    fireEvent.click(view.container.querySelector('[data-prompt-library-delete="prm-1"]') as HTMLElement)
    fireEvent.click(await waitFor(() => {
      const ok = view.container.querySelector('[data-prompt-library-confirm-ok="true"]') as HTMLElement
      expect(ok).toBeTruthy()
      return ok
    }))
    await waitFor(() => { expect(host.prompts).toHaveLength(0) })
    await waitFor(() => { expect(rowIds(view)).toEqual([]) })
  })

  it('save-to-library button explains why it is disabled (disabled buttons cannot show their own title)', async () => {
    const { view } = renderLibrary()
    await waitFor(() => { expect(view.container.querySelector('[data-generate-prompt-save-library="true"]')).toBeTruthy() })

    const wrap = view.container.querySelector('[data-generate-prompt-save-wrap="true"]') as HTMLElement
    const btn = view.container.querySelector('[data-generate-prompt-save-library="true"]') as HTMLButtonElement
    // 空提示词：按钮禁用，原因挂在包装层上（按钮自身无 title，hover 弹不出）
    expect(btn.disabled).toBe(true)
    expect(btn.title).toBe('')
    expect(wrap.title).toBe(en.generateBlockNoPrompt)

    // 填入提示词后解锁，包装层 title 回到功能说明
    fireEvent.change(view.container.querySelector('[data-generate-prompt="true"]') as HTMLTextAreaElement, {
      target: { value: 'a quiet courtyard' },
    })
    await waitFor(() => { expect(btn.disabled).toBe(false) })
    expect(wrap.title).toBe(en.generatePromptAddLibrary)
  })

  it('sends a chosen prompt to the generation box', async () => {
    const { view } = renderLibrary([
      { id: 'prm-1', name: 'Neon rain', text: 'neon rainy street', category: 'scene' },
    ])
    await waitFor(() => { expect(rowIds(view)).toEqual(['prm-1']) })

    const apply = view.container.querySelector('[data-prompt-library-apply="prm-1"]') as HTMLElement
    expect(apply.getAttribute('title')).toBe(en.promptLibraryApplyTitle)
    expect(zh.promptLibraryApplyTitle).toBe('仅带入生图框，不改变归属')
    fireEvent.click(apply)
    const promptBox = view.container.querySelector('[data-generate-prompt="true"]') as HTMLTextAreaElement
    await waitFor(() => { expect(promptBox.value).toBe('neon rainy street') })
  })

  it('adds a prompt saved from another entry and allows editing its category afterwards', async () => {
    const { host, view } = renderLibrary()
    await waitFor(() => { expect(view.container.querySelector('[data-prompt-library="true"]')).toBeTruthy() })

    fireEvent.change(view.container.querySelector('[data-generate-prompt="true"]') as HTMLTextAreaElement, {
      target: { value: 'a quiet courtyard at dawn' },
    })
    fireEvent.click(view.container.querySelector('[data-generate-prompt-save-library="true"]') as HTMLElement)

    await waitFor(() => { expect(host.prompts).toHaveLength(1) })
    expect(host.prompts[0]).toMatchObject({
      text: 'a quiet courtyard at dawn', category: 'general', source: 'manual', projectId: 'prj-1',
    })
    await waitFor(() => { expect(rowIds(view)).toHaveLength(1) })
    const id = rowIds(view)[0]!

    fireEvent.click(view.container.querySelector(`[data-prompt-library-edit="${id}"]`) as HTMLElement)
    fireEvent.change(view.container.querySelector('[data-prompt-library-draft-category="true"]') as HTMLSelectElement, {
      target: { value: 'style' },
    })
    fireEvent.click(view.container.querySelector('[data-prompt-library-editor-save="true"]') as HTMLElement)

    await waitFor(() => { expect(host.prompts[0]?.category).toBe('style') })
    expect(view.container.querySelector(`[data-prompt-library-category="${id}"]`)?.textContent).toBe('Style')
  })

  // 2026-12-18 用户体检：曾出现「本集提示词（0）」但列表里一条挂着「本集提示词」徽章——
  // 徽章只看 episodeId 非空，计数却要求等于当前集；别集/别剧的提示词都被误标成本集。
  it('本集徽章只标当前集，别集与别剧提示词不冒充本集', async () => {
    const { view } = renderLibrary([
      { id: 'prm-cur', name: 'current', text: 'current episode prompt', category: 'general', projectId: 'prj-1', episodeId: 'ep-1' },
      { id: 'prm-other', name: 'other', text: 'other episode prompt', category: 'general', projectId: 'prj-1', episodeId: 'ep-2' },
      { id: 'prm-foreign', name: 'foreign', text: 'other project episode', category: 'general', projectId: 'prj-2', episodeId: 'ep-1' },
    ])
    await waitFor(() => { expect(rowIds(view)).toEqual(['prm-cur', 'prm-other', 'prm-foreign']) })
    // 计数与徽章口径一致：仅当前剧集 + 当前 ep-1 的那条才算本集
    expect(view.container.querySelector('[data-prompt-library-scope="episode"]')?.textContent).toContain('1')
    expect(view.container.querySelector('[data-prompt-library-episode="prm-cur"]')).toBeTruthy()
    expect(view.container.querySelector('[data-prompt-library-episode="prm-other"]')).toBeNull()
    expect(view.container.querySelector('[data-prompt-library-episode="prm-foreign"]')).toBeNull()
  })

  // 「本剧（未归集）」按字面只该显示本剧通用提示词：别剧的通用提示词不得混进来
  it('本剧范围只显示当前项目的未归集提示词', async () => {
    const { view } = renderLibrary([
      { id: 'prm-mine', name: 'mine', text: 'my series prompt', category: 'general', projectId: 'prj-1' },
      { id: 'prm-theirs', name: 'theirs', text: 'other series prompt', category: 'general', projectId: 'prj-2' },
      { id: 'prm-global', name: 'global', text: 'global prompt', category: 'general' },
    ])
    await waitFor(() => { expect(rowIds(view)).toEqual(['prm-mine', 'prm-theirs', 'prm-global']) })
    fireEvent.click(view.container.querySelector('[data-prompt-library-scope="project"]') as HTMLElement)
    await waitFor(() => { expect(rowIds(view)).toEqual(['prm-mine', 'prm-global']) })
  })

  it('按范围拆开本集提示词与整剧提示词，新建时可以把提示词存进本集', async () => {
    const { host, view } = renderLibrary([
      { id: 'prm-ep', name: '本集定妆', text: 'episode only prompt', category: 'character', projectId: 'prj-1', episodeId: 'ep-1' },
      { id: 'prm-series', name: '整剧通用', text: 'series wide prompt', category: 'general', projectId: 'prj-1' },
    ])
    await waitFor(() => { expect(rowIds(view)).toEqual(['prm-ep', 'prm-series']) })
    // 范围按钮上带本集条数，行上有「本集提示词」标记
    expect(view.container.querySelector('[data-prompt-library-scope="episode"]')?.textContent).toContain('1')
    expect(view.container.querySelector('[data-prompt-library-episode="prm-ep"]')).toBeTruthy()
    expect(view.container.querySelector('[data-prompt-library-episode="prm-series"]')).toBeNull()

    fireEvent.click(view.container.querySelector('[data-prompt-library-scope="episode"]') as HTMLElement)
    await waitFor(() => { expect(rowIds(view)).toEqual(['prm-ep']) })
    fireEvent.click(view.container.querySelector('[data-prompt-library-scope="project"]') as HTMLElement)
    await waitFor(() => { expect(rowIds(view)).toEqual(['prm-series']) })

    // 在「本集提示词」下新建：默认勾选存进本集
    fireEvent.click(view.container.querySelector('[data-prompt-library-scope="episode"]') as HTMLElement)
    fireEvent.click(view.container.querySelector('[data-prompt-library-new="true"]') as HTMLElement)
    fireEvent.change(view.container.querySelector('[data-prompt-library-draft-text="true"]') as HTMLTextAreaElement, {
      target: { value: '悟空：猴形，湿漉漉的毛，金色瞳孔' },
    })
    const episodeBox = view.container.querySelector('[data-prompt-library-draft-episode="true"]') as HTMLInputElement
    expect(episodeBox.checked).toBe(true)
    expect(episodeBox.disabled).toBe(false)
    fireEvent.click(view.container.querySelector('[data-prompt-library-editor-save="true"]') as HTMLElement)

    await waitFor(() => {
      expect(host.prompts.some(row => row.text === '悟空：猴形，湿漉漉的毛，金色瞳孔' && row.episodeId === 'ep-1')).toBe(true)
    })
    const saved = host.prompts.find(row => row.text === '悟空：猴形，湿漉漉的毛，金色瞳孔')!
    expect(saved.projectId).toBe('prj-1')
    await waitFor(() => { expect(rowIds(view)).toEqual([saved.id, 'prm-ep']) })
  })

  // 2026-12-25 用户反馈：逐条点开编辑弹窗找「本集提示词」勾选框太绕，
  // 且「本剧（未归集）」看不懂与左侧本集创意的关系。
  it('整剧通用提示词可一键归到本集，按原 id 更新且不堆副本', async () => {
    const { host, view } = renderLibrary([
      { id: 'prm-series', name: '霓虹雨夜', text: 'neon rainy street', category: 'scene', projectId: 'prj-1' },
      { id: 'prm-global', name: '老全局', text: 'legacy global prompt', category: 'general' },
    ])
    await waitFor(() => { expect(rowIds(view)).toEqual(['prm-series', 'prm-global']) })
    expect(zh.promptLibraryScopeProject).toBe('整剧通用')
    expect(zh.promptLibraryAssignEpisode).toBe('归到本集')
    expect(view.container.querySelector('[data-prompt-library-scope="project"]')?.textContent).toBe(en.promptLibraryScopeProject)
    expect(view.container.querySelector('[data-prompt-library-scope-hint="true"]')).toBeNull()

    fireEvent.click(view.container.querySelector('[data-prompt-library-scope="project"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-prompt-library-scope-hint="true"]')?.textContent)
        .toBe(en.promptLibraryScopeHint)
    })
    expect(view.container.querySelector('[data-prompt-library-assign="prm-series"]')?.textContent).toBe(en.promptLibraryAssignEpisode)
    expect(view.container.querySelector('[data-prompt-library-assign="prm-global"]')?.textContent).toBe(en.promptLibraryAssignEpisode)
    expect(view.container.querySelector('[data-prompt-library-scope="episode"]')?.textContent).toContain('0')

    fireEvent.click(view.container.querySelector('[data-prompt-library-assign="prm-series"]') as HTMLElement)
    await waitFor(() => {
      expect(host.prompts.find(row => row.id === 'prm-series')).toMatchObject({
        text: 'neon rainy street', category: 'scene', projectId: 'prj-1', episodeId: 'ep-1',
      })
    })
    expect(host.prompts).toHaveLength(2)
    await waitFor(() => { expect(rowIds(view)).toEqual(['prm-global']) })
    expect(view.container.querySelector('[data-prompt-library-scope="episode"]')?.textContent).toContain('1')

    fireEvent.click(view.container.querySelector('[data-prompt-library-scope="all"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-prompt-library-episode="prm-series"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-prompt-library-assign="prm-series"]')).toBeNull()
  })

  it('已绑定别集的提示词不显示「归到本集」，避免误改别集归属', async () => {
    const { host, view } = renderLibrary([
      { id: 'prm-other', name: '别集', text: 'other episode prompt', category: 'general', projectId: 'prj-1', episodeId: 'ep-2' },
    ])
    await waitFor(() => { expect(rowIds(view)).toEqual(['prm-other']) })
    expect(view.container.querySelector('[data-prompt-library-assign="prm-other"]')).toBeNull()
    expect(host.prompts[0]?.episodeId).toBe('ep-2')
  })
})
