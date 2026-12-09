// @vitest-environment jsdom
/**
 * 首次打开自动加载演示数据。
 *
 * 演示不是一张静态海报：项目 / 集 / 分段 / 分镜 / 资源 / 工作流 / 时间轴都经 RPC 落库，
 * 和用户手动创建的数据同构。这组用例守住三件事：
 * 1. 首次启动真的装齐全套数据；
 * 2. 只装一次，且不碰用户已有剧集；
 * 3. 清除与重新载入都走得通。
 *
 * `tests/setup-dom.ts` 只清 `image-video:script-draft:*`，演示标记要在这里自己清。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { DEMO_EPISODE_TITLE, DEMO_PROJECT_NAME, DEMO_STORAGE_KEY, seedDemo } from '../src/client/demo-data.ts'
import { getWorkbenchField } from '../src/client/workbench-store.ts'
import { normalizeTimelineTracks } from '../src/workbench/timeline.ts'
import { clientProps, cleanup, fakeApi, render, OUTPUT_VIDEO } from './client-fake-api.ts'

beforeEach(() => {
  localStorage.removeItem(DEMO_STORAGE_KEY)
})

afterEach(() => {
  cleanup()
  localStorage.removeItem(DEMO_STORAGE_KEY)
})

describe('首次启动演示数据', () => {
  it('loads a complete, editable demo dataset when the host is empty', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} seedDemo />)

    await waitFor(() => { expect(host.projects).toHaveLength(1) })
    expect(host.projects[0]!.name).toBe(DEMO_PROJECT_NAME)

    const episode = host.episodes[0]
    expect(host.episodes).toHaveLength(1)
    expect(episode?.title).toBe(DEMO_EPISODE_TITLE)
    expect(episode?.script.text).toContain('霓虹雨夜')
    expect(episode?.segments).toHaveLength(3)
    expect(episode?.storyboards).toHaveLength(3)
    expect(episode?.storyboards.flatMap(storyboard => storyboard.shots)).toHaveLength(6)
    const firstShot = episode?.storyboards[0]?.shots[0]
    expect(firstShot?.imagePrompt).toContain('霓虹')
    expect(firstShot?.videoPrompt).not.toBe('')
    expect(firstShot?.refs.length).toBeGreaterThan(0)

    expect(host.resources).toHaveLength(5)
    expect(host.resources.map(resource => resource.kind)).toEqual(['role', 'scene', 'prop', 'style', 'motion-track'])
    expect(host.workflows).toHaveLength(1)
    expect(host.workflows[0]!.nodes.length).toBeGreaterThanOrEqual(5)
    expect(host.timelines).toHaveLength(1)
    expect(host.timelines[0]!.tracks.map(track => track.kind)).toEqual(['video', 'audio', 'subtitle'])
    expect(host.timelines[0]!.tracks[2]!.clips).toHaveLength(3)
    // 用宿主同一份校验器过一遍：测试替身不校验 assetPath，真宿主会拒。
    expect(() => normalizeTimelineTracks(host.timelines[0]!.tracks)).not.toThrow()
    const videoClips = host.timelines[0]!.tracks[0]!.clips
    expect(videoClips).toHaveLength(3)
    expect(videoClips.every(clip => clip.assetPath === OUTPUT_VIDEO.path)).toBe(true)

    // 剧本页四个分区与快速创作页也有内容，不是只有"剧本"一条腿
    expect(getWorkbenchField(host.api, 'pipelineScript')).toContain('霓虹雨夜')
    expect(getWorkbenchField(host.api, 'roleCards')).toHaveLength(1)
    expect(getWorkbenchField(host.api, 'voiceCards')).toHaveLength(1)
    expect(getWorkbenchField(host.api, 'motionCards')).toHaveLength(2)
    // 本剧剧本按项目（不是按集）存草稿：落在项目档上，切集不会被空草稿覆盖。
    const seriesDraft = JSON.parse(
      localStorage.getItem(`image-video:series-draft:${host.projects[0]!.id}`) ?? '{}',
    ) as { pipelineScript?: string }
    expect(seriesDraft.pipelineScript).toContain('霓虹雨夜')

    expect(localStorage.getItem(DEMO_STORAGE_KEY)).toBe('1')
    expect(view.container.querySelector('[data-workbench-demo-banner="true"]')?.getAttribute('data-demo-present')).toBe('true')
    expect(view.container.textContent).toContain(en.demoBanner)

    // 三个模式直达入口：一键从剧本走到画布、时间轴
    for (const target of ['script', 'workflow', 'timeline']) {
      expect(view.container.querySelector(`[data-workbench-demo-goto="${target}"]`)).not.toBeNull()
    }
    fireEvent.click(view.container.querySelector('[data-workbench-demo-goto="timeline"]') as HTMLButtonElement)
    expect(getWorkbenchField(host.api, 'mode')).toBe('timeline')
  })

  it('does not seed again on the next open', async () => {
    localStorage.setItem(DEMO_STORAGE_KEY, '1')
    const host = fakeApi()
    render(<Workbench {...clientProps({ api: host.api })} seedDemo />)

    await waitFor(() => { expect(host.calls).toContain('projects/list') })
    expect(host.calls).not.toContain('projects/create')
    expect(host.projects).toHaveLength(0)
  })

  it('leaves the user’s existing series untouched', async () => {
    const host = fakeApi()
    host.projects.push({
      schemaVersion: 1, id: 'prj-mine', name: '我自己的剧集',
      createdAt: '2026-11-29T00:00:00.000Z', updatedAt: '2026-11-29T00:00:00.000Z',
    } as never)
    render(<Workbench {...clientProps({ api: host.api })} seedDemo />)

    await waitFor(() => { expect(host.calls).toContain('projects/list') })
    expect(host.projects).toHaveLength(1)
    expect(host.projects[0]!.name).toBe('我自己的剧集')
    expect(host.calls).not.toContain('projects/create')
    expect(localStorage.getItem(DEMO_STORAGE_KEY)).toBe('1')
  })

  it('stays off when seedDemo is not enabled (test default)', async () => {
    const host = fakeApi()
    render(<Workbench {...clientProps({ api: host.api })} />)

    await waitFor(() => { expect(host.calls).toContain('projects/list') })
    expect(host.calls).not.toContain('projects/create')
    expect(host.episodes).toHaveLength(0)
  })

  it('removes only the demo project and keeps the one-time marker', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} seedDemo />)
    await waitFor(() => { expect(host.projects).toHaveLength(1) })

    const clear = view.container.querySelector('[data-workbench-demo-clear="true"]') as HTMLButtonElement | null
    expect(clear).not.toBeNull()
    fireEvent.click(clear!)

    await waitFor(() => { expect(host.projects).toHaveLength(0) })
    expect(localStorage.getItem(DEMO_STORAGE_KEY)).toBe('1')
    expect(host.calls).toContain('projects/remove')
    expect(view.container.querySelector('[data-workbench-demo-reload="true"]')).not.toBeNull()
    expect(view.container.textContent).toContain(en.demoBannerMissing)
  })

  it('can load the demo again on demand after clearing it', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} seedDemo />)
    await waitFor(() => { expect(host.projects).toHaveLength(1) })

    fireEvent.click(view.container.querySelector('[data-workbench-demo-clear="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(host.projects).toHaveLength(0) })

    fireEvent.click(view.container.querySelector('[data-workbench-demo-reload="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(host.projects).toHaveLength(1) })
    expect(host.projects[0]!.name).toBe(DEMO_PROJECT_NAME)
    // 宿主的 removeProject 只清项目 / 素材 / 资源 / 工作流 / 时间轴，集记录会留成孤儿；
    // 所以按新项目 id 找集，而不是断言全局集数。
    const fresh = host.episodes.find(episode => episode.projectId === host.projects[0]!.id)
    expect(fresh?.title).toBe(DEMO_EPISODE_TITLE)
    expect(fresh?.segments).toHaveLength(3)
    // 此处不断言 storyboards 归属：测试替身按集内序号生成 seg-1/2/3（跨集重复），
    // saveStoryboard 又按 id 反查所属集，会写回第一次载入那一集。真实宿主 id 全局唯一。
    expect(localStorage.getItem(DEMO_STORAGE_KEY)).toBe('1')
  })

  it('keeps the timeline valid when the host has no media yet', async () => {
    const host = fakeApi()
    Object.assign(host.api, { listOutputs: async () => [] })

    await seedDemo(host.api)

    expect(host.timelines).toHaveLength(1)
    const tracks = host.timelines[0]!.tracks
    expect(tracks.map(track => track.kind)).toEqual(['video', 'audio', 'subtitle'])
    expect(tracks[0]!.clips).toHaveLength(0)
    expect(tracks[1]!.clips).toHaveLength(0)
    expect(tracks[2]!.clips).toHaveLength(3)
    expect(() => normalizeTimelineTracks(tracks)).not.toThrow()
  })

  it('lets the user hide the banner, remembers it, and can bring it back from help', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} seedDemo />)
    await waitFor(() => { expect(host.projects).toHaveLength(1) })

    // 提示条上有关掉的出口：看过一遍就成了噪音，不该一直占着顶栏
    const close = view.container.querySelector('[data-workbench-demo-banner-close="true"]') as HTMLButtonElement | null
    expect(close).not.toBeNull()
    fireEvent.click(close!)
    await waitFor(() => { expect(view.container.querySelector('[data-workbench-demo-banner="true"]')).toBeNull() })
    expect(localStorage.getItem('image-video:demo-banner-hidden')).toBe('1')

    // 重新打开也不顶回来（记忆的是"我不想看"，不是本次会话）
    view.unmount()
    const again = render(<Workbench {...clientProps({ api: host.api })} seedDemo />)
    await waitFor(() => { expect(again.container.querySelector('[data-workbench-demo-banner="true"]')).toBeNull() })

    // 想找回来走「帮助」：那里有恢复提示的入口，点完提示条立刻回来
    fireEvent.click(again.container.querySelector('[data-workbench-help-toggle="true"]') as HTMLButtonElement)
    const restore = again.container.querySelector('[data-workbench-help-demo-restore="true"]') as HTMLButtonElement | null
    expect(restore).not.toBeNull()
    fireEvent.click(restore!)
    await waitFor(() => { expect(again.container.querySelector('[data-workbench-demo-banner="true"]')).not.toBeNull() })
    expect(localStorage.getItem('image-video:demo-banner-hidden')).toBeNull()
  })

  it('rolls back the half-built project when a later step fails', async () => {
    const host = fakeApi()
    Object.assign(host.api, {
      saveTimeline: async () => { throw new Error('宿主拒绝片段') },
    })

    await expect(seedDemo(host.api)).rejects.toThrow('宿主拒绝片段')
    expect(host.projects).toHaveLength(0)
    expect(host.calls).toContain('projects/remove')
  })
})
