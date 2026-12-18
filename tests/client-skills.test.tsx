// @vitest-environment jsdom
/**
 * M3：双技能库管理页与分段的导演 Skill 选择器。
 *
 * 覆盖：导演库启用项进入选择器、禁用后从选择器移除、禁用项回显、
 * 逆向库标签页切换、导入本地技能、删除用户技能。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import type { EpisodeRecord, SegmentRecord } from '../src/workbench/episodes.ts'
import type { SkillRecord } from '../src/workbench/skills.ts'

afterEach(cleanup)

const STAMP = '2026-11-09T00:00:00.000Z'

function project(): Record<string, unknown> {
  return { schemaVersion: 1, id: 'prj-1', name: '测试剧', createdAt: STAMP, updatedAt: STAMP }
}

function segment(extra: Partial<SegmentRecord> = {}): SegmentRecord {
  return { schemaVersion: 1, id: 'seg-1', episodeId: 'ep-1', order: 1, durationSec: 5, promptText: '开场', refs: [], ...extra }
}

function episode(extra: Partial<EpisodeRecord> = {}): EpisodeRecord {
  return {
    schemaVersion: 1, id: 'ep-1', projectId: 'prj-1', no: 1, title: '第1集',
    script: { text: '', updatedAt: STAMP }, segments: [segment()], storyboards: [],
    resourceRefs: [], assetRefs: [], createdAt: STAMP, updatedAt: STAMP, ...extra,
  }
}

function skill(id: string, kind: SkillRecord['kind'], extra: Partial<SkillRecord> = {}): SkillRecord {
  return {
    schemaVersion: 1, id, kind, name: id, description: '', prompt: `${id} prompt`,
    builtin: false, enabled: true, createdAt: STAMP, updatedAt: STAMP, ...extra,
  }
}

/**
 * 挂载工作台并切到「剧本生成」页：分段选择器随本集工作区一起在那一页。
 *
 * @param host - `fakeApi` 返回的测试替身。
 * @returns 渲染结果。
 */
async function renderScript(host: ReturnType<typeof fakeApi>) {
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
  return view
}

describe('双技能库', () => {
  it('lists enabled production skills in the segment selector and drops disabled ones', async () => {
    const host = fakeApi({
      episodes: [episode()],
      skills: [
        skill('dir-a', 'production', { name: '电影感技能', builtin: true }),
        skill('dir-off', 'production', { name: '停用技能', enabled: false }),
        skill('rev-a', 'reverse', { name: '逆向技能' }),
      ],
    })
    host.projects.push(project() as never)
    const view = await renderScript(host)

    await waitFor(() => { expect(view.container.querySelector('[data-segment-skill="seg-1"]')).toBeTruthy() })
    const select = view.container.querySelector('[data-segment-skill="seg-1"]') as HTMLSelectElement
    const values = [...select.options].map(option => option.value)
    expect(values).toContain('')
    expect(values).toContain('dir-a')
    expect(values).not.toContain('dir-off')
    expect(values).not.toContain('rev-a')
  })

  it('does not list a disabled skill in the token dropdown', async () => {
    const host = fakeApi({
      episodes: [episode({ segments: [segment({ skillId: 'dir-off' })] })],
      skills: [skill('dir-off', 'director', { name: '停用技能', enabled: false })],
    })
    host.projects.push(project() as never)
    const view = await renderScript(host)

    await waitFor(() => { expect(view.container.querySelector('[data-segment-skill="seg-1"]')).toBeTruthy() })
    const select = view.container.querySelector('[data-segment-skill="seg-1"]') as HTMLSelectElement
    expect(select.value).toBe('')
    expect([...select.options].map(option => option.value)).not.toContain('dir-off')
  })

  it('switches libraries, imports a local skill and removes a user skill', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const host = fakeApi({
      episodes: [episode()],
      skills: [skill('dir-a', 'director', { name: '内置导演', builtin: true }), skill('rev-a', 'reverse', { name: '逆向技能' })],
    })
    host.projects.push(project() as never)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)

    await waitFor(() => { expect(view.container.querySelector('[data-skill-kind-tab="reverse"]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-skill-kind-tab="reverse"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-skill-item="rev-a"]')).toBeTruthy()
      expect(view.container.querySelector('[data-skill-item="dir-a"]')).toBeNull()
    })

    const input = view.container.querySelector('[data-skill-import-source="true"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: '/tmp/my-skill' } })
    fireEvent.click(view.container.querySelector('[data-skill-import="true"]') as HTMLElement)
    await waitFor(() => { expect(host.skills.some(item => item.kind === 'reverse' && item.source === '/tmp/my-skill')).toBe(true) })

    const imported = host.skills.find(item => item.source === '/tmp/my-skill')!
    fireEvent.click(view.container.querySelector(`[data-skill-remove="${imported.id}"]`) as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector(`[data-skill-item="${imported.id}"]`)).toBeNull() })
    confirm.mockRestore()
  })

  it('五个技能库页签都有用途说明，顶部总述覆盖全部五个库', async () => {
    const host = fakeApi({ episodes: [episode()] })
    host.projects.push(project() as never)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)

    await waitFor(() => {
      expect(view.container.querySelector('[data-skill-kind-tab="director"]')).toBeTruthy()
    })

    // 4 个本地库页签 + 云端库页签，每个都要有非空 title，悬停即可知道用途。
    const localTabs = ['director', 'reverse', 'production', 'stage']
      .map(kind => view.container.querySelector(`[data-skill-kind-tab="${kind}"]`) as HTMLButtonElement | null)
    const cloudTab = view.container.querySelector('[data-skill-cloud-tab="true"]') as HTMLButtonElement | null
    for (const tab of [...localTabs, cloudTab]) {
      expect(tab).toBeTruthy()
      expect((tab as HTMLButtonElement).getAttribute('title')?.trim() ?? '').not.toBe('')
    }

    // 顶部总述不能再只讲导演库/逆向库两个——制作库/环节技能库/云端库都要点到。
    const summary = (view.container.querySelector('[data-skill-library="true"] > .iv-meta')?.textContent ?? '').toLowerCase()
    expect(summary).toContain('production')
    expect(summary).toContain('stage')
    expect(summary).toContain('cloud')
  })

  it('导入技能 / 技能包 / 手动新建三个入口各有不同的用途提示', async () => {
    const host = fakeApi({ episodes: [episode()] })
    host.projects.push(project() as never)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)

    await waitFor(() => {
      expect(view.container.querySelector('[data-skill-import-source="true"]')).toBeTruthy()
    })

    const importHint = view.container.querySelector('[data-skill-import-hint="true"]') as HTMLElement | null
    const packHint = view.container.querySelector('[data-skill-pack-hint="true"]') as HTMLElement | null
    const createHint = view.container.querySelector('[data-skill-create-hint="true"]') as HTMLElement | null
    for (const node of [importHint, packHint, createHint]) {
      expect(node).toBeTruthy()
      expect((node as HTMLElement).getAttribute('title')?.trim() ?? '').not.toBe('')
    }
    const titles = [importHint, packHint, createHint].map(node => (node as HTMLElement).getAttribute('title'))
    expect(new Set(titles).size).toBe(3)
  })
})
