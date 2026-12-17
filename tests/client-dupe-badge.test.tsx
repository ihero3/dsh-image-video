// @vitest-environment jsdom
/**
 * 同名剧集合并去重 badge 口径（2026-12-16）：
 * - badge 必须同时给出「重名组数」和「涉及的剧集个数」，不能只报组数——
 *   下拉里明明列着 8 个同名剧集，badge 却写「1 个重名」，用户会以为只有 2 个。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { cleanup, clientProps, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

const STAMP = '2026-12-16T00:00:00.000Z'
function namedProject(id: string, name: string) {
  return { schemaVersion: 1, id, name, createdAt: STAMP, updatedAt: STAMP }
}

describe('duplicate series badge', () => {
  it('shows both the number of groups and the number of series involved', async () => {
    const host = fakeApi()
    // 8 个同名算 1 组；再加 2 个同名算第 2 组；外加 1 个唯一名不进 badge。
    for (let i = 1; i <= 8; i += 1) host.projects.push(namedProject(`p-${i}`, '霓虹雨夜') as never)
    host.projects.push(namedProject('q-1', '测试剧') as never)
    host.projects.push(namedProject('q-2', '测试剧') as never)
    host.projects.push(namedProject('u-1', '唯一剧') as never)

    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    const badge = await waitFor(() => {
      const found = view.container.querySelector('[data-dupe-merge-open="true"] .iv-dupe-badge') as HTMLElement
      expect(found).toBeTruthy()
      return found
    })
    // 英文默认：2 组重名 · 共 10 个剧集（8 + 2）
    expect(badge.textContent).toContain('2')
    expect(badge.textContent).toContain('10')
    expect(badge.textContent).toContain('groups')
  })
})
