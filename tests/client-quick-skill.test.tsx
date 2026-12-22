// @vitest-environment jsdom
/**
 * 快速创建的技能选择：
 * - 生图/生视频的提示词辅助 skill 都统一走宿主生成工具，客户端只透传 promptSkill；
 * - 未选择时透传空串（生图默认 prompt-expand，生视频默认 video-prompt-assist）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en, promptSkillLabel, zh } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, openCreateTab, render } from './client-fake-api.ts'
import type { SkillRecord } from '../src/workbench/skills.ts'

afterEach(cleanup)

const STAMP = '2026-12-09T00:00:00.000Z'

function skill(id: string, name: string, extra: Partial<SkillRecord> = {}): SkillRecord {
  return {
    schemaVersion: 1, id, kind: 'production', name, description: '', prompt: `${id} prompt`,
    builtin: false, enabled: true, createdAt: STAMP, updatedAt: STAMP, ...extra,
  }
}

function renderQuick(skills: readonly SkillRecord[]) {
  const host = fakeApi({ skills: [...skills] })
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '技能项目',
    createdAt: STAMP, updatedAt: STAMP,
  })
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  return { host, view }
}

const IMAGE_OPTIONS = ['', 'prompt-expand', 'prompt-optimize', 'prompt-visualize', 'dir-a']

describe('quick create skill selection', () => {
  it('内置提示词技能展示本地化功能名，slug 保留为 value；技能库技能沿用原名', () => {
    const enT = (key: keyof typeof en) => en[key]
    const zhT = (key: keyof typeof zh) => zh[key]
    // 中文界面读功能名，不再暴露英文 slug
    expect(promptSkillLabel('prompt-expand', zhT)).toBe(zh.promptSkillExpand)
    expect(promptSkillLabel('prompt-optimize', zhT)).toBe(zh.promptSkillOptimize)
    expect(promptSkillLabel('prompt-visualize', zhT)).toBe(zh.promptSkillVisualize)
    expect(promptSkillLabel('video-prompt-assist', zhT)).toBe(zh.promptSkillVideoAssist)
    // 英文界面同样读功能名
    expect(promptSkillLabel('prompt-expand', enT)).toBe(en.promptSkillExpand)
    // 技能库技能的用户命名原样保留（含中文名或未登记 slug 的自定义技能）
    expect(promptSkillLabel('电影感技能', zhT)).toBe('电影感技能')
    expect(promptSkillLabel('custom-skill', zhT)).toBe('custom-skill')
  })

  it('中文界面下生图/生视频的下拉显示功能名而非英文 slug', async () => {
    const host = fakeApi({ skills: [] })
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '技能项目',
      createdAt: STAMP, updatedAt: STAMP,
    })
    const props = clientProps({ api: host.api })
    const zhT = (key: keyof typeof zh) => zh[key]
    const view = render(<Workbench {...props} t={zhT} />)

    const imageSelect = await waitFor(() => {
      const select = view.container.querySelector('[data-generate-skill="image"]') as HTMLSelectElement
      expect([...select.options].map(option => option.value)).toEqual(IMAGE_OPTIONS.slice(0, 4))
      return select
    })
    expect([...imageSelect.options].map(option => option.textContent)).toEqual([
      zh.quickSkillDefault, zh.promptSkillExpand, zh.promptSkillOptimize, zh.promptSkillVisualize,
    ])
    // value 仍是 slug，透传宿主的契约不变
    fireEvent.change(imageSelect, { target: { value: 'prompt-optimize' } })
    expect(imageSelect.value).toBe('prompt-optimize')

    await openCreateTab(view, 'video')
    const videoSelect = await waitFor(() => {
      const select = view.container.querySelector('[data-generate-skill="video"]') as HTMLSelectElement
      expect([...select.options].map(option => option.value)).toEqual(['', 'video-prompt-assist'])
      return select
    })
    expect([...videoSelect.options].map(option => option.textContent)).toEqual([
      zh.quickVideoSkillDefault, zh.promptSkillVideoAssist,
    ])
  })

  it('生图列出提示词辅助 skill 与启用中的制作技能，并把显式选择透传给宿主', async () => {
    const { host, view } = renderQuick([
      skill('dir-a', '电影感技能'),
      skill('dir-off', '停用技能', { enabled: false }),
      skill('rev-a', '逆向技能', { kind: 'reverse' }),
    ])
    const rewrite = vi.fn(async (input: { prompt: string; skillId: string; mediaMode: string }) => ({
      text: `${input.prompt}｜镜头语言已加强`,
    }))
    const generate = vi.fn(async () => ({
      mediaMode: 'image' as const, path: '/tmp/outputs/gen.png', bytes: 2048,
      asset: { schemaVersion: 4, id: 'ast-gen', projectId: 'prj-1', kind: 'image', path: '/tmp/outputs/gen.png', bytes: 2048 },
    }))
    ;(host.api as unknown as { rewriteMediaPrompt: typeof rewrite }).rewriteMediaPrompt = rewrite
    ;(host.api as unknown as { generateMedia: typeof generate }).generateMedia = generate

    await waitFor(() => {
      const pending = view.container.querySelector('[data-generate-skill="image"]') as HTMLSelectElement
      expect([...pending.options].map(option => option.value)).toEqual(IMAGE_OPTIONS)
    })
    const select = view.container.querySelector('[data-generate-skill="image"]') as HTMLSelectElement
    // 技能区不再显示改写提示；默认项显示「默认技能（Prompt-expand）」
    expect(select.closest('.iv-qc-field--skill')?.querySelector('.iv-qc-field-hint')).toBeNull()
    expect(select.options[0]?.textContent).toBe(en.quickSkillDefault)
    // 参考图空态提示使用新的「参考图，可以多张；…」文案，不再有下方的重复说明
    expect(screen.getByText(en.quickRefsEmptyHint)).toBeTruthy()
    fireEvent.change(select, { target: { value: 'prompt-optimize' } })
    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '雨夜霓虹' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateImage }))

    await waitFor(() => { expect(generate).toHaveBeenCalledTimes(1) })
    // 生图提示词技能由宿主统一应用，客户端不再先调 rewriteMediaPrompt，避免叠加改写
    expect(rewrite).not.toHaveBeenCalled()
    expect(generate.mock.calls[0]![0]).toMatchObject({ prompt: '雨夜霓虹', promptSkill: 'prompt-optimize' })

    // 不选择 skill 时不传 promptSkill，由宿主默认加载 prompt-expand
    fireEvent.change(select, { target: { value: '' } })
    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '海边灯塔' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateImage }))
    await waitFor(() => { expect(generate).toHaveBeenCalledTimes(2) })
    expect(generate.mock.calls[1]![0]).toMatchObject({ prompt: '海边灯塔' })
    expect((generate.mock.calls[1]![0] as { promptSkill?: string }).promptSkill).toBeUndefined()
  })

  it('生图与生视频各记一份选择，切页不互相覆盖', async () => {
    const { host, view } = renderQuick([skill('dir-a', '电影感技能'), skill('dir-b', '动画技能')])
    const generate = vi.fn(async () => ({ mediaMode: 'video' as const, pending: true, taskId: 'tsk-skill-1' }))
    const rewrite = vi.fn(async () => ({ text: '不该由客户端改写' }))
    ;(host.api as unknown as { rewriteMediaPrompt: typeof rewrite }).rewriteMediaPrompt = rewrite
    ;(host.api as unknown as { generateMedia: typeof generate }).generateMedia = generate

    await waitFor(() => {
      const pending = view.container.querySelector('[data-generate-skill="image"]') as HTMLSelectElement
      expect([...pending.options].map(option => option.value)).toEqual([
        '', 'prompt-expand', 'prompt-optimize', 'prompt-visualize', 'dir-a', 'dir-b',
      ])
    })
    const imageSelect = view.container.querySelector('[data-generate-skill="image"]') as HTMLSelectElement
    fireEvent.change(imageSelect, { target: { value: 'dir-a' } })
    await openCreateTab(view, 'video')
    const videoSelect = await view.container.querySelector('[data-generate-skill="video"]') as HTMLSelectElement
    expect(videoSelect.value).toBe('')
    // 视频下拉列出默认视频 skill + 启用中的制作技能
    expect([...videoSelect.options].map(option => option.value)).toEqual([
      '', 'video-prompt-assist', 'dir-a', 'dir-b',
    ])
    fireEvent.change(videoSelect, { target: { value: 'dir-b' } })

    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '海面日落' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateVideo }))

    await waitFor(() => { expect(generate).toHaveBeenCalledTimes(1) })
    // 视频技能同样由宿主 generate_video 统一应用，客户端只透传 promptSkill
    expect(rewrite).not.toHaveBeenCalled()
    expect(generate.mock.calls[0]![0]).toMatchObject({ prompt: '海面日落', mediaMode: 'video', promptSkill: 'dir-b' })
    await openCreateTab(view, 'image')
    expect((view.container.querySelector('[data-generate-skill="image"]') as HTMLSelectElement).value).toBe('dir-a')
  })

  it('视频默认技能显示 video-prompt-assist，选择后透传给宿主', async () => {
    const { host, view } = renderQuick([skill('dir-a', '电影感技能')])
    const generate = vi.fn(async () => ({ mediaMode: 'video' as const, path: '/tmp/x.mp4', bytes: 1 }))
    ;(host.api as unknown as { generateMedia: typeof generate }).generateMedia = generate

    await openCreateTab(view, 'video')
    await waitFor(() => {
      const pending = view.container.querySelector('[data-generate-skill="video"]') as HTMLSelectElement
      expect([...pending.options].map(option => option.value)).toEqual(['', 'video-prompt-assist', 'dir-a'])
    })
    const select = view.container.querySelector('[data-generate-skill="video"]') as HTMLSelectElement
    expect(select.options[0]?.textContent).toBe(en.quickVideoSkillDefault)
    fireEvent.change(select, { target: { value: 'dir-a' } })
    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '雨夜' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateVideo }))

    await waitFor(() => { expect(generate).toHaveBeenCalledTimes(1) })
    expect(generate.mock.calls[0]![0]).toMatchObject({ prompt: '雨夜', mediaMode: 'video', promptSkill: 'dir-a' })
  })
})
