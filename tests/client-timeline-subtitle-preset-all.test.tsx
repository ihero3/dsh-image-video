// @vitest-environment jsdom
/**
 * P1-7「套用」这一跳（客户端）：一集几十条字幕，逐条点预设是真实手工成本。
 *
 * 域层的批量口径已由 `tests/clip-effects.test.ts` 钉住（保留字号/位置、等价跳过、
 * 只数真改动的条数），这里只验三件用户看得见的事：
 * ① 点得动，且落库的是「全部字幕都换了、每条位置字号没被抹平、视频轨没被碰」；
 * ② 本来就是该样式时如实说「没有改动」，不谎报改了；
 * ③ 只有一条字幕时不出现这个按钮（批量没有意义）。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi } from './client-fake-api.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'
import { SPEAKER_SUBTITLE_COLORS } from '../src/workbench/subtitles.ts'

afterEach(cleanup)

const STAMP = '2026-12-13T00:00:00.000Z'

function project(): Record<string, unknown> {
  return { schemaVersion: 1, id: 'prj-1', name: '预设项目', createdAt: STAMP, updatedAt: STAMP }
}

/** 6 秒画面 + 两条字幕（各自排好了位置与字号，批量套用不该把它们刷平）。 */
function timeline(subtitles = 2, plainAlready = false): TimelineRecord {
  const style = (fontSize: number, position: 'top' | 'bottom'): Record<string, unknown> =>
    (plainAlready ? { color: '#ffffff', fontSize, position } : { fontSize, position })
  const clips = [
    { id: 's1', text: '第一句', startMs: 1000, durationMs: 900, style: style(44, 'top') },
    { id: 's2', text: '第二句', startMs: 1900, durationMs: 1100, style: style(30, 'bottom') },
  ].slice(0, subtitles)
  return {
    schemaVersion: 1, id: 'tml-1', projectId: 'prj-1', name: '成片', frameRate: 30,
    tracks: [
      {
        id: 'track-video', kind: 'video',
        clips: [{ id: 'v1', assetPath: '/tmp/outputs/clip.mp4', startMs: 0, durationMs: 6000 }],
      },
      { id: 'track-subtitle', kind: 'subtitle', clips },
    ],
    burnSubtitles: true, createdAt: STAMP, updatedAt: STAMP,
  }
}

async function openSubtitleClip(host: ReturnType<typeof fakeApi>, clipId = 's1') {
  host.projects.push(project() as never)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
  await waitFor(() => { expect(view.container.querySelector(`[data-timeline-clip="${clipId}"]`)).toBeTruthy() })
  fireEvent.click(view.container.querySelector(`[data-timeline-clip="${clipId}"]`) as HTMLElement)
  await waitFor(() => { expect(view.container.querySelector(`[data-timeline-clip-inspector="${clipId}"]`)).toBeTruthy() })
  return view
}

/** 字幕高级区默认折叠；打开它才看得到预设按钮（jsdom 里内容始终在 DOM，展开只为贴近真机使用路径）。 */
function expandAdvanced(view: ReturnType<typeof render>): void {
  const details = view.container.querySelector('[data-timeline-insp-advanced="true"]') as HTMLDetailsElement
  details.open = true
}

describe('一键把字幕预设套到全部字幕（P1-7 套用这一跳）', () => {
  it('套用后全部字幕都换样式，各自的位置与字号保留，视频轨没被碰', async () => {
    const host = fakeApi({ timelines: [timeline()] })
    const view = await openSubtitleClip(host)
    expandAdvanced(view)

    // 先把当前这条设成「描边」——按钮套的是「这条现在的预设」，文案会跟着变
    fireEvent.click(view.container.querySelector('[data-timeline-subtitle-preset="outline"]') as HTMLElement)
    const applyAll = await waitFor(() => {
      const button = view.container.querySelector('[data-timeline-subtitle-preset-all="true"]')
      if (button === null) throw new Error('没有出现「套用到全部」按钮')
      return button as HTMLElement
    })
    expect(applyAll.textContent).toContain('Outline')
    expect(applyAll.textContent).toContain('2')

    // 改这条之前先记下：s1 已经是描边了，批量只该动 s2 一条，且要如实说「另 1 条本来就是」
    fireEvent.click(applyAll)

    await waitFor(() => {
      const saved = host.timelines[0]!
      expect(saved.tracks[1]!.clips.map(clip => clip.style?.outlineWidth)).toEqual([4, 4])
    })
    const saved = host.timelines[0]!
    // 每条自己的字号与位置保留（这是「套预设」而不是「复制整份样式」的关键差别）
    expect(saved.tracks[1]!.clips[0]!.style).toMatchObject({ fontSize: 44, position: 'top', outlineWidth: 4 })
    expect(saved.tracks[1]!.clips[1]!.style).toMatchObject({ fontSize: 30, position: 'bottom', outlineWidth: 4 })
    // 视频轨一个字节都不该动
    expect(saved.tracks[0]!.clips[0]).toMatchObject({ id: 'v1', startMs: 0, durationMs: 6000 })

    await waitFor(() => {
      const notice = view.container.querySelector('.iv-notice')?.textContent ?? ''
      expect(notice).toContain('Applied "Outline" to 1 subtitle clips')
      // s1 刚被单条改成描边，批量不该把它算成一次改动
      expect(notice).toContain('1 already used it')
    })
  })

  it('本来就全是该样式时如实说没有改动，不谎报改了', async () => {
    const host = fakeApi({ timelines: [timeline(2, true)] })
    const view = await openSubtitleClip(host)
    expandAdvanced(view)

    // 两条都是默认纯白：按钮文案即「纯白」，点下去不该有任何改动
    const applyAll = await waitFor(() => {
      const button = view.container.querySelector('[data-timeline-subtitle-preset-all="true"]')
      if (button === null) throw new Error('没有出现「套用到全部」按钮')
      return button as HTMLElement
    })
    expect(applyAll.textContent).toContain('Plain')
    fireEvent.click(applyAll)

    await waitFor(() => {
      expect(view.container.querySelector('.iv-notice')?.textContent).toContain('nothing changed')
    })
    // 样式没变：那条「纯白」也不该被写成一条新的样式记录
    expect(host.timelines[0]!.tracks[1]!.clips[0]!.style).toEqual({ color: '#ffffff', fontSize: 44, position: 'top' })
  })

  it('只有一条字幕时不显示批量按钮（没有意义）', async () => {
    const host = fakeApi({ timelines: [timeline(1)] })
    const view = await openSubtitleClip(host)
    expandAdvanced(view)
    // 单条的字幕预设按钮照常在
    expect(view.container.querySelector('[data-timeline-subtitle-preset="box"]')).toBeTruthy()
    expect(view.container.querySelector('[data-timeline-subtitle-preset="vertical"]')).toBeTruthy()
    expect(view.container.querySelector('[data-timeline-subtitle-preset-all="true"]')).toBeNull()
  })

  it('按说话人分色：同一人同色、旁白保持白色、只改字色', async () => {
    const base = timeline()
    const withSpeakers: TimelineRecord = {
      ...base,
      tracks: [
        base.tracks[0]!,
        {
          id: 'track-subtitle', kind: 'subtitle',
          clips: [
            { id: 's1', text: '林夏：快走', startMs: 1000, durationMs: 900, style: { fontSize: 44, position: 'top' } },
            { id: 's2', text: '旁白：三年后', startMs: 1900, durationMs: 1100, style: { fontSize: 30, position: 'bottom' } },
          ],
        },
      ],
    }
    const host = fakeApi({ timelines: [withSpeakers] })
    const view = await openSubtitleClip(host)
    expandAdvanced(view)

    fireEvent.click(await waitFor(() => {
      const button = view.container.querySelector('[data-timeline-subtitle-speaker-colors="true"]')
      if (button === null) throw new Error('没有出现「按说话人分色」按钮')
      return button as HTMLElement
    }))

    await waitFor(() => {
      const clips = host.timelines[0]!.tracks[1]!.clips
      expect(clips[0]!.style?.color).toBe(SPEAKER_SUBTITLE_COLORS[0])
      // 旁白不分色：字色不被写死，字号与位置也没被顺手改掉
      expect(clips[1]!.style?.color).toBeUndefined()
      expect(clips[0]!.style).toMatchObject({ fontSize: 44, position: 'top' })
    })
    await waitFor(() => {
      expect(view.container.querySelector('.iv-notice')?.textContent).toContain('Colored 1 subtitle clips across 1 speakers')
    })
  })
})
