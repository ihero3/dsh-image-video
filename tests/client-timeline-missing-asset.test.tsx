// @vitest-environment jsdom
/**
 * P2-3 L2：结构导入的缺素材片段在界面上必须是**占位卡**，不能画成空轨道。
 * 数据层放行见 tests/project-sync-slice.test.ts；这里钉住可见表现。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

describe('缺素材片段的占位表现', () => {
  it('显示标记且不发缩略图/波形请求', async () => {
    const timeline: TimelineRecord = {
      schemaVersion: 1, id: 'tml-1', projectId: 'prj-1', name: '成片', frameRate: 24, burnSubtitles: true,
      tracks: [{
        id: 'v', kind: 'video',
        clips: [{ id: 'c1', startMs: 0, durationMs: 1000, missingAsset: true, shotId: 's-1' }],
      }],
      createdAt: '2026-12-10T00:00:00.000Z', updatedAt: '2026-12-10T00:00:00.000Z',
    }
    const host = fakeApi({ timelines: [timeline] })
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '远端项目',
      createdAt: '2026-12-10T00:00:00.000Z', updatedAt: '2026-12-10T00:00:00.000Z',
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-clip="c1"]')).toBeTruthy() })

    const clip = view.container.querySelector('[data-timeline-clip="c1"]') as HTMLElement
    expect(clip.getAttribute('data-timeline-clip-missing')).toBe('true')
    expect(clip.className).toContain('iv-clip--missing')
    expect(clip.textContent).toContain(en.timelineClipMissingAsset)
    expect(clip.querySelector('.iv-clip-thumb, .iv-clip-waveform')).toBeNull()
  })
})
