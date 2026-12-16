// @vitest-environment jsdom
/**
 * P1-3 客户端半边：片段检查器里的**关键帧**、**调色**、**字幕预设**要真写进时间轴并落库。
 * 域层校验已单测覆盖，这里只验证「点得动、写得对、存得下」。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

async function renderTimelineWithVideoClip() {
  const host = fakeApi({
    assets: [{
      schemaVersion: 1, id: 'ast-v', projectId: 'prj-1', kind: 'video',
      path: '/tmp/outputs/clip.mp4', bytes: 1024, createdAt: '2026-10-16T00:00:00.000Z',
    }, {
      schemaVersion: 1, id: 'ast-a', projectId: 'prj-1', kind: 'audio',
      path: '/tmp/outputs/voice.mp3', bytes: 1024, createdAt: '2026-10-16T00:00:00.000Z',
    }],
  })
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '表现力项目',
    createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
  })
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
  await waitFor(() => { expect(view.container.querySelector('[data-timeline-lane="video"]')).toBeTruthy() })
  const picker = view.container.querySelector('[data-timeline-track="video"] select') as HTMLSelectElement
  fireEvent.change(picker, { target: { value: '/tmp/outputs/clip.mp4' } })
  fireEvent.click(view.container.querySelector('[data-timeline-track="video"] button[aria-label^="Add to track"]') as HTMLElement)
  await waitFor(() => { expect(view.container.querySelectorAll('[data-timeline-clip]')).toHaveLength(1) })
  return { host, view }
}

describe('clip keyframes in the inspector (P1-3)', () => {
  it('adds keyframes at the playhead and keeps each property sparse', async () => {
    const { host, view } = await renderTimelineWithVideoClip()
    const add = view.container.querySelector('[data-timeline-kf-add="true"]') as HTMLButtonElement
    expect(add).toBeTruthy()
    fireEvent.click(add)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-timeline-kf-row]')).toHaveLength(1) })

    // 第一帧：不透明度 0.2（缩放留空 → 这一帧不定义缩放）
    const opacity = view.container.querySelector('[data-timeline-kf-field="opacity"]') as HTMLInputElement
    fireEvent.change(opacity, { target: { value: '0.2' } })
    // 把这一帧挪到 500ms，播放头加第二帧
    const time = view.container.querySelector('[data-timeline-kf-field="atMs"]') as HTMLInputElement
    fireEvent.change(time, { target: { value: '500' } })
    fireEvent.click(view.container.querySelector('[data-timeline-kf-add="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-timeline-kf-row]')).toHaveLength(2) })

    const keyframes = () => host.timelines[0]?.tracks.find(track => track.kind === 'video')?.clips[0]?.keyframes ?? []
    await waitFor(() => { expect(keyframes()).toHaveLength(2) })
    expect(keyframes().map(frame => frame.atMs)).toEqual([0, 500])
    expect(keyframes()[1]?.opacity).toBe(0.2)
    // 稀疏：加帧只带不透明度，缩放/位移不该被顺手钉死
    expect(keyframes()[1]?.scale).toBeUndefined()
    expect(keyframes()[1]?.x).toBeUndefined()
  })

  it('removes a property when its cell is cleared', async () => {
    const { host, view } = await renderTimelineWithVideoClip()
    fireEvent.click(view.container.querySelector('[data-timeline-kf-add="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-timeline-kf-row]')).toHaveLength(1) })
    const scale = view.container.querySelector('[data-timeline-kf-field="scale"]') as HTMLInputElement
    fireEvent.change(scale, { target: { value: '1.4' } })
    fireEvent.change(scale, { target: { value: '' } })
    await waitFor(() => {
      const keyframe = host.timelines[0]?.tracks.find(track => track.kind === 'video')?.clips[0]?.keyframes?.[0]
      expect(keyframe?.opacity).toBe(1)
      expect(keyframe?.scale).toBeUndefined()
    })
  })

  it('keeps saved keyframes inside the clip when the duration is trimmed', async () => {
    const { host, view } = await renderTimelineWithVideoClip()
    fireEvent.click(view.container.querySelector('[data-timeline-kf-add="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-timeline-kf-row]')).toHaveLength(1) })
    // 把唯一一帧挪到 900ms，再把片段缩短到 200ms
    fireEvent.change(view.container.querySelector('[data-timeline-kf-field="atMs"]') as HTMLInputElement, { target: { value: '900' } })
    fireEvent.change(view.container.querySelector('[data-timeline-insp-field="duration"]') as HTMLInputElement, { target: { value: '200' } })
    await waitFor(() => {
      const keyframes = host.timelines[0]?.tracks.find(track => track.kind === 'video')?.clips[0]?.keyframes ?? []
      // 宿主对越界关键帧是「直接拒」，所以界面必须把它压进新时长里
      expect(keyframes.every(frame => frame.atMs <= 200)).toBe(true)
    })
  })

  it('writes a speed curve for video clips and clears it back to constant', async () => {
    const { host, view } = await renderTimelineWithVideoClip()
    const select = view.container.querySelector('[data-timeline-insp-field="speedCurve"]') as HTMLSelectElement
    expect(select).toBeTruthy()
    expect(select.value).toBe('')
    const clip = () => host.timelines[0]?.tracks.find(track => track.kind === 'video')?.clips[0]

    fireEvent.change(select, { target: { value: 'in-out' } })
    await waitFor(() => { expect(clip()?.speedCurve).toBe('in-out') })
    const before = clip()!.durationMs
    expect(before).toBeGreaterThan(0)

    // 改回「匀速」= 删字段（缺省即匀速），片段时长不受影响
    fireEvent.change(select, { target: { value: '' } })
    await waitFor(() => { expect(clip()?.speedCurve).toBeUndefined() })
    expect(clip()?.durationMs).toBe(before)
  })

  it('writes per-keyframe easing and clears it back to linear', async () => {
    const { host, view } = await renderTimelineWithVideoClip()
    fireEvent.click(view.container.querySelector('[data-timeline-kf-add="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-timeline-kf-row]')).toHaveLength(1) })

    const ease = view.container.querySelector('[data-timeline-kf-field="ease"]') as HTMLSelectElement
    expect(ease).toBeTruthy()
    expect(ease.value).toBe('')
    fireEvent.change(ease, { target: { value: 'in-out' } })
    const frame = () => host.timelines[0]?.tracks.find(track => track.kind === 'video')?.clips[0]?.keyframes?.[0]
    await waitFor(() => { expect(frame()?.ease).toBe('in-out') })

    // 改回「线性」= 删字段（旧文档口径：缺省即线性），同帧其它属性保留
    fireEvent.change(ease, { target: { value: '' } })
    await waitFor(() => { expect(frame()?.ease).toBeUndefined() })
    expect(frame()?.opacity).toBe(1)
  })

  it('writes a color preset and clears it back to none', async () => {
    const { host, view } = await renderTimelineWithVideoClip()
    const preset = view.container.querySelector('[data-timeline-color-preset="true"]') as HTMLSelectElement
    expect(preset).toBeTruthy()
    fireEvent.change(preset, { target: { value: 'warm' } })
    await waitFor(() => {
      const saved = host.timelines[0]
      expect(saved?.tracks.find(track => track.kind === 'video')?.clips[0]?.color?.preset).toBe('warm')
    })
    fireEvent.change(preset, { target: { value: 'none' } })
    await waitFor(() => {
      expect(host.timelines[0]?.tracks.find(track => track.kind === 'video')?.clips[0]?.color).toBeUndefined()
    })
  })
})

describe('custom LUT in the inspector (P1-3)', () => {
  it('writes a .cube file name into the clip color and clears it back', async () => {
    const { host, view } = await renderTimelineWithVideoClip()
    const input = view.container.querySelector('[data-timeline-color-lut="true"]') as HTMLInputElement
    expect(input).toBeTruthy()
    fireEvent.change(input, { target: { value: 'film.cube' } })
    const color = () => host.timelines[0]?.tracks.find(track => track.kind === 'video')?.clips[0]?.color
    await waitFor(() => { expect(color()?.lutFile).toBe('film.cube') })
    fireEvent.change(view.container.querySelector('[data-timeline-color-lut="true"]') as HTMLInputElement, { target: { value: '' } })
    await waitFor(() => { expect(color()?.lutFile).toBeUndefined() })
  })
})

describe('subtitle presets (P1-3)', () => {
  it('applies outline / box presets to the subtitle clip and keeps the font size', async () => {
    const { host, view } = await renderTimelineWithVideoClip()
    const subtitleInput = view.container.querySelector('[data-timeline-track="subtitle"] input.iv-input') as HTMLInputElement
    fireEvent.change(subtitleInput, { target: { value: '一行字幕' } })
    fireEvent.click(view.container.querySelector('[data-timeline-track="subtitle"] button[aria-label^="Add subtitle"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-subtitle-presets="true"]')).toBeTruthy() })

    fireEvent.click(view.container.querySelector('[data-timeline-subtitle-preset="outline"]') as HTMLElement)
    await waitFor(() => {
      const clip = host.timelines[0]?.tracks.find(track => track.kind === 'subtitle')?.clips[0]
      expect(clip?.style?.outlineWidth).toBe(4)
    })
    fireEvent.click(view.container.querySelector('[data-timeline-subtitle-preset="box"]') as HTMLElement)
    await waitFor(() => {
      const style = host.timelines[0]?.tracks.find(track => track.kind === 'subtitle')?.clips[0]?.style
      expect(style?.backgroundColor).toBe('#000000')
      // 换预设要清掉上一个预设带的描边，不能叠加残留
      expect(style?.outlineWidth).toBeUndefined()
    })
  })

  it('keeps the chosen font file when switching presets', async () => {
    const { host, view } = await renderTimelineWithVideoClip()
    const subtitleInput = view.container.querySelector('[data-timeline-track="subtitle"] input.iv-input') as HTMLInputElement
    fireEvent.change(subtitleInput, { target: { value: '带字体的字幕' } })
    fireEvent.click(view.container.querySelector('[data-timeline-track="subtitle"] button[aria-label^="Add subtitle"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-timeline-subtitle-font-file="true"]')).toBeTruthy() })

    fireEvent.change(view.container.querySelector('[data-timeline-subtitle-font-file="true"]') as HTMLInputElement, {
      target: { value: 'C:\\Windows\\Fonts\\msyh.ttc' },
    })
    const style = () => host.timelines[0]?.tracks.find(track => track.kind === 'subtitle')?.clips[0]?.style
    await waitFor(() => { expect(style()?.fontFile).toBe('C:\\Windows\\Fonts\\msyh.ttc') })

    fireEvent.click(view.container.querySelector('[data-timeline-subtitle-preset="box"]') as HTMLElement)
    await waitFor(() => { expect(style()?.backgroundColor).toBe('#000000') })
    // 换预设不该把用户选的字体清掉
    expect(style()?.fontFile).toBe('C:\\Windows\\Fonts\\msyh.ttc')
  })
})
