// @vitest-environment jsdom
/**
 * 快速创建的导演技能选择：生图 / 生视频各一个下拉，
 * 提交前先按技能改写提示词；改写失败时不生成，也不拿原文悄悄顶上。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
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

describe('quick create skill selection', () => {
  it('只列启用中的制作技能，并把改写结果送去生成', async () => {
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

    // 技能目录是异步拉取的，等选项真正出现再操作
    await waitFor(() => {
      const pending = view.container.querySelector('[data-generate-skill="image"]') as HTMLSelectElement
      expect([...pending.options].map(option => option.value)).toEqual(['', 'dir-a'])
    })
    const select = view.container.querySelector('[data-generate-skill="image"]') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'dir-a' } })
    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '雨夜霓虹' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateImage }))

    await waitFor(() => { expect(rewrite).toHaveBeenCalledTimes(1) })
    expect(rewrite.mock.calls[0]![0]).toMatchObject({ skillId: 'dir-a', mediaMode: 'image', prompt: '雨夜霓虹' })
    await waitFor(() => { expect(generate).toHaveBeenCalledTimes(1) })
    expect(generate.mock.calls[0]![0]).toMatchObject({ prompt: '雨夜霓虹｜镜头语言已加强' })
  })

  it('生图与生视频各记一份选择，切页不互相覆盖', async () => {
    const { host, view } = renderQuick([skill('dir-a', '电影感技能'), skill('dir-b', '动画技能')])
    const rewrite = vi.fn(async (input: { skillId: string; mediaMode: string }) => ({ text: `改写-${input.skillId}` }))
    const generate = vi.fn(async () => ({ mediaMode: 'video' as const, pending: true, taskId: 'tsk-skill-1' }))
    ;(host.api as unknown as { rewriteMediaPrompt: typeof rewrite }).rewriteMediaPrompt = rewrite
    ;(host.api as unknown as { generateMedia: typeof generate }).generateMedia = generate

    await waitFor(() => {
      const pending = view.container.querySelector('[data-generate-skill="image"]') as HTMLSelectElement
      expect([...pending.options].map(option => option.value)).toEqual(['', 'dir-a', 'dir-b'])
    })
    const imageSelect = view.container.querySelector('[data-generate-skill="image"]') as HTMLSelectElement
    fireEvent.change(imageSelect, { target: { value: 'dir-a' } })
    await openCreateTab(view, 'video')
    const videoSelect = await view.container.querySelector('[data-generate-skill="video"]') as HTMLSelectElement
    expect(videoSelect.value).toBe('')
    fireEvent.change(videoSelect, { target: { value: 'dir-b' } })

    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '海面日落' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateVideo }))

    await waitFor(() => { expect(rewrite).toHaveBeenCalledTimes(1) })
    expect(rewrite.mock.calls[0]![0]).toMatchObject({ skillId: 'dir-b', mediaMode: 'video' })
    await waitFor(() => { expect(generate).toHaveBeenCalledTimes(1) })
    expect(generate.mock.calls[0]![0]).toMatchObject({ prompt: '改写-dir-b', mediaMode: 'video' })
    await openCreateTab(view, 'image')
    expect((view.container.querySelector('[data-generate-skill="image"]') as HTMLSelectElement).value).toBe('dir-a')
  })

  it('改写失败时停住生成，并给出可看懂的原因', async () => {
    const { host, view } = renderQuick([skill('dir-a', '电影感技能')])
    const rewrite = vi.fn(async () => { throw new Error('没有可用的文本模型') })
    const generate = vi.fn(async () => ({ mediaMode: 'image' as const, path: '/tmp/x.png', bytes: 1 }))
    ;(host.api as unknown as { rewriteMediaPrompt: typeof rewrite }).rewriteMediaPrompt = rewrite
    ;(host.api as unknown as { generateMedia: typeof generate }).generateMedia = generate

    await waitFor(() => {
      const pending = view.container.querySelector('[data-generate-skill="image"]') as HTMLSelectElement
      expect([...pending.options].map(option => option.value)).toContain('dir-a')
    })
    const select = view.container.querySelector('[data-generate-skill="image"]') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'dir-a' } })
    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '雨夜' } })
    fireEvent.click(screen.getByRole('button', { name: en.generateImage }))

    await waitFor(() => { expect(generate).not.toHaveBeenCalled() })
    await waitFor(() => {
      expect(document.querySelector('.iv-notice')?.textContent ?? '').toContain(en.generateRewriteFailed)
    })
  })
})
