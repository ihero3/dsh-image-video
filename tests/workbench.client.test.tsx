// @vitest-environment jsdom
/**
 * Workbench surface behaviour: the phase-1 skeleton facts (header, modes, panes,
 * seat data) plus the phase-2 slice actually being *usable* — create a project,
 * register an output as its asset, preview it, and remove records with the
 * two-step confirmation.
 *
 * The API is an in-memory fake, so the assertions are about this component's
 * behaviour; the host side of the contract is covered by the host tests and by
 * the real-transport test.
 */
import { cleanup } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import type { AssetRecord, ProjectRecord, ResourceRecord, TaskRecord } from '../src/workbench/records.ts'
import type { WorkflowRecord, WorkflowRunRecord } from '../src/workbench/workflow.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'
import {
  OUTPUT_IMAGE, OUTPUT_VIDEO, clientProps, createProject, fakeApi,
  fireEvent, refreshAssets, render, screen, waitFor,
} from './client-fake-api.ts'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('workbench skeleton', () => {
  it('renders the header, four modes and four panes', async () => {
    const view = render(<Workbench {...clientProps()} />)
    expect(view.container.querySelector('[data-workbench-kind]')?.getAttribute('data-workbench-kind'))
      .toBe('dsh-image-video-workbench')
    expect(screen.getByText(en.sectionProject)).toBeTruthy()
    for (const mode of [en.modeQuick, en.modeScript, en.modeWorkflow, en.modeTimeline]) {
      expect(screen.getByRole('button', { name: mode })).toBeTruthy()
    }
    for (const pane of [en.paneAssets, en.paneResources, en.panePreview, en.paneTasks]) {
      expect(screen.getByRole('heading', { name: pane })).toBeTruthy()
    }
    // 阶段 2 起：素材与预览面可交互，只剩创作资源与任务仍是占位
    expect(view.container.querySelector('[data-workbench-pane=paneAssets]')?.getAttribute('data-workbench-planned')).toBe('false')
    expect(view.container.querySelector('[data-workbench-pane=paneTasks]')?.getAttribute('data-workbench-planned')).toBe('false')
    // 阶段 2 起四个面板都是真的（不再有"不可运行"占位）
    expect(screen.queryByText(en.panePlanned)).toBeNull()
    for (const pane of ['paneAssets', 'paneResources', 'panePreview', 'paneTasks']) {
      expect(view.container.querySelector(`[data-workbench-pane=${pane}]`)?.getAttribute('data-workbench-planned')).toBe('false')
    }
    // 版本号只在帮助浮层里展示，头部不再占位；健康检查成功后头部无状态提示
    const root = view.container.querySelector('[data-workbench-kind]')!
    await waitFor(() => { expect(root.getAttribute('data-workbench-health')).toBe('ok') })
    expect(view.container.querySelector('.iv-top-meta')?.textContent ?? '').not.toContain('0.3.1')
  })

  it('switches the current mode without losing the panes', () => {
    render(<Workbench {...clientProps()} />)
    const quick = screen.getByRole('button', { name: en.modeQuick })
    const workflow = screen.getByRole('button', { name: en.modeWorkflow })
    expect(quick.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(workflow)
    expect(workflow.getAttribute('aria-pressed')).toBe('true')
    expect(quick.getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('region', { name: en.modeWorkflow })).toBeTruthy()
  })

  it('reports the seat facts it was handed', () => {
    const view = render(<Workbench {...clientProps({ visible: false, fullscreen: true })} />)
    const root = view.container.querySelector('[data-workbench-kind]')!
    expect(root.getAttribute('data-workbench-visible')).toBe('false')
    expect(root.getAttribute('data-workbench-fullscreen')).toBe('true')
  })

  it('reports a refused health check without breaking the surface', async () => {
    const view = render(<Workbench {...clientProps({ api: fakeApi({ failHealth: 'boom' }).api })} />)
    const root = view.container.querySelector('[data-workbench-kind]')!
    await screen.findByText(en.healthFailed)
    expect(root.getAttribute('data-workbench-health')).toBe('failed')
    expect(screen.getByTitle('boom')).toBeTruthy()
    expect(screen.getByRole('heading', { name: en.paneTasks })).toBeTruthy()
  })
})

describe('workbench project and asset flow', () => {
  it('creates a project and shows it in the picker', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)

    await createProject(host, '我的第一个项目')

    expect(host.calls).toContain('projects/create')
    expect(view.container.querySelector('[data-workbench-projects]')?.getAttribute('data-workbench-projects')).toBe('1')
    // 顶栏项目选择器里出现新项目（导出历史面板也有项目下拉，用 aria-label 限定范围）
    const picker = screen.getByRole('combobox', { name: en.sectionProject })
    expect([...picker.querySelectorAll('option')].some(option => option.textContent === '我的第一个项目')).toBe(true)
  })

  it('refreshes the assets pane by registering every output and previews one', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '素材项目')

    fireEvent.click(await refreshAssets(view.container))
    await waitFor(() => { expect(host.assets).toHaveLength(2) })
    expect(host.assets.map(asset => asset.path)).toEqual([OUTPUT_IMAGE.path, OUTPUT_VIDEO.path])
    expect(view.container.querySelector('[data-workbench-assets]')?.getAttribute('data-workbench-assets')).toBe('2')

    // 点素材行 → 预览面用只读媒体路由渲染该文件
    fireEvent.click(await screen.findByRole('button', { name: `${en.panePreview} shot.png` }))
    const image = await screen.findByRole('img', { name: 'shot.png' })
    expect(image.getAttribute('src')).toBe('/outputs/shot.png')
  })

  it('gives image and video assets the same fixed-size thumbnail', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '缩略图项目')
    fireEvent.click(await refreshAssets(view.container))
    await waitFor(() => { expect(host.assets).toHaveLength(2) })

    const pane = view.container.querySelector('[data-workbench-pane=paneAssets]')
    const thumbs = pane?.querySelectorAll('.iv-asset-thumb') ?? []
    // 图片走 <img>，视频取首帧走 <video>，两者同一个缩略图容器
    expect(thumbs).toHaveLength(2)
    expect(pane?.querySelector('.iv-asset-thumb img')?.getAttribute('src')).toBe('/outputs/shot.png')
    expect(pane?.querySelector('.iv-asset-thumb video')?.getAttribute('src')).toBe('/outputs/clip.mp4#t=0.1')
  })

  it('lets the pane title toggle the fold, not just the tiny chevron', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    const toggle = await waitFor(() => {
      const found = view.container.querySelector<HTMLElement>('[data-pane-toggle=assets]')
      expect(found).toBeTruthy()
      return found!
    })
    const pane = () => view.container.querySelector('[data-workbench-pane=paneAssets]')
    expect(toggle.textContent).toContain(en.paneAssets)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')

    // 点标题（含图标）收起；再点一次展开
    fireEvent.click(toggle)
    expect(pane()?.className).toContain('iv-pane--folded')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle.querySelector('.iv-pane-tile') ?? toggle)
    expect(pane()?.className).not.toContain('iv-pane--folded')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
  })

  it('imports picked files through the desktop host path bridge', async () => {
    vi.stubGlobal('__DSH_HOST_PATHS__', { pathFor: () => '/Users/me/pics/imported.png' })
    const host = fakeApi()
    const importSpy = vi.fn(host.api.importMedia)
    host.api.importMedia = importSpy
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '导入项目')
    // 等当前项目就绪（刷新按钮可用即可），否则导入会因为 activeProject 未定而静默跳过
    await refreshAssets(view.container)

    const input = view.container.querySelector<HTMLInputElement>('[data-workbench-pane=paneAssets] input[type=file]')
    expect(input).toBeTruthy()
    // Electron 32+ 的 File 没有 path，必须走桥；这里模拟壳给出的真实路径
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'imported.png', { type: 'image/png' })], configurable: true })
    fireEvent.change(input!)

    await waitFor(() => { expect(importSpy).toHaveBeenCalledTimes(1) })
    expect(importSpy.mock.calls[0]![0].paths).toEqual(['/Users/me/pics/imported.png'])
    expect(await screen.findByText(new RegExp(en.importDone), { selector: '.iv-notice span' })).toBeTruthy()
  })

  it('reports the file name when the desktop path bridge returns nothing', async () => {
    // Windows 上如果壳没把路径放出来，旧实现静默过滤文件，用户只看到一句笼统提示。
    vi.stubGlobal('__DSH_HOST_PATHS__', { pathFor: () => '' })
    const host = fakeApi()
    const importSpy = vi.fn(host.api.importMedia)
    host.api.importMedia = importSpy
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '诊断项目')
    await refreshAssets(view.container)

    const input = view.container.querySelector<HTMLInputElement>('[data-workbench-pane=paneAssets] input[type=file]')
    Object.defineProperty(input, 'files', { value: [new File(['x'], '无法导入.png', { type: 'image/png' })], configurable: true })
    fireEvent.change(input!)

    expect(await screen.findByText(new RegExp('无法导入.png'), { selector: '.iv-notice span' })).toBeTruthy()
    expect(importSpy).not.toHaveBeenCalled()
  })

  it('shows the host skip reason instead of only a count', async () => {
    vi.stubGlobal('__DSH_HOST_PATHS__', { pathFor: () => 'C:/pics/bad.bmp' })
    const host = fakeApi()
    host.api.importMedia = vi.fn(async () => ({
      imported: 0,
      assets: [],
      skipped: [{ path: 'C:/pics/bad.bmp', reason: '不支持的扩展名 .bmp' }],
    }))
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '诊断项目2')
    await refreshAssets(view.container)

    const input = view.container.querySelector<HTMLInputElement>('[data-workbench-pane=paneAssets] input[type=file]')
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'bad.bmp', { type: 'image/bmp' })], configurable: true })
    fireEvent.change(input!)

    expect(await screen.findByText(new RegExp('不支持的扩展名'), { selector: '.iv-notice span' })).toBeTruthy()
  })

  it('removes an asset only after the confirmation click', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '待删除')
    fireEvent.click(await refreshAssets(view.container))
    await waitFor(() => { expect(host.assets).toHaveLength(2) })

    // 素材的删除按钮带文件名，便于与项目级删除区分
    fireEvent.click(screen.getByRole('button', { name: `${en.remove} shot.png` }))
    expect(host.calls).not.toContain('assets/remove')
    fireEvent.click(screen.getByRole('button', { name: `${en.confirmRemove} shot.png` }))
    await waitFor(() => { expect(host.calls).toContain('assets/remove') })
    expect(host.assets).toHaveLength(1)
  })

  it('lists recorded generations and files one into the active project', async () => {
    const task: TaskRecord = {
      schemaVersion: 1, id: 'tsk-1', kind: 'video', status: 'succeeded', provider: 'threevideo',
      model: 'minimax-h3', outputPath: '/tmp/outputs/clip.mp4', bytes: 4_096_000,
      createdAt: '2026-10-14T10:30:00.000Z', updatedAt: '2026-10-14T10:30:00.000Z',
    }
    const host = fakeApi({ tasks: [task] })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)

    // 任务面板：状态/模型/大小/时间都可读
    expect(await screen.findByText(new RegExp(`${en.statusSucceeded} · minimax-h3`))).toBeTruthy()
    expect(view.container.querySelector('[data-workbench-tasks]')?.getAttribute('data-workbench-tasks')).toBe('1')

    await createProject(host, '任务项目')
    fireEvent.click(await screen.findByRole('button', { name: `${en.registerAsAsset} tsk-1` }))
    await waitFor(() => { expect(host.assets).toHaveLength(1) })
    expect(host.calls).toContain('assets/attach')
    expect(host.calls).toContain('tasks/assign')
    expect(host.assets[0]?.path).toBe(task.outputPath)
    expect(host.tasks[0]?.projectId).toBe(host.projects[0]?.id)
  })

  it('registers a series resource when an asset is added to the current episode', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '资源项目')
    fireEvent.click(await refreshAssets(view.container))
    await waitFor(() => { expect(host.assets).toHaveLength(2) })

    // 高级「新建资源」入口已删除：资源从「素材加入本集」这条路径自动登记到本剧
    fireEvent.click(view.container.querySelector('[data-episode-create="true"]') as HTMLElement)
    const add = await waitFor(() => {
      const node = view.container.querySelector('[data-episode-add-asset]')
      expect(node).toBeTruthy()
      return node as HTMLElement
    })
    const assetId = add.getAttribute('data-episode-add-asset')!
    const asset = host.assets.find(candidate => candidate.id === assetId)!
    fireEvent.click(add)

    await waitFor(() => { expect(host.resources).toHaveLength(1) })
    expect(host.resources[0]).toMatchObject({
      kind: asset.kind === 'audio' ? 'voice' : 'scene',
      name: asset.path.split(/[\\/]/).pop(),
    })
    expect(view.container.querySelector('[data-workbench-resources]')?.getAttribute('data-workbench-resources')).toBe('1')
    expect(screen.queryByLabelText(en.resourceNamePlaceholder)).toBeNull()
  })

  it('renames a project through the save-state four states', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '旧名')

    const root = view.container.querySelector('[data-workbench-kind]')!
    expect(root.getAttribute('data-workbench-save')).toBe('saved')

    fireEvent.click(screen.getByRole('button', { name: en.rename }))
    const input = await screen.findByLabelText(en.rename)
    expect((input as HTMLInputElement).value).toBe('旧名')

    fireEvent.change(input, { target: { value: '新名字' } })
    expect(root.getAttribute('data-workbench-save')).toBe('dirty')

    fireEvent.click(screen.getByRole('button', { name: en.save }))
    await waitFor(() => { expect(host.calls).toContain('projects/rename') })
    await waitFor(() => { expect(root.getAttribute('data-workbench-save')).toBe('saved') })
    expect(host.projects[0]?.name).toBe('新名字')
    const picker = screen.getByRole('combobox', { name: en.sectionProject })
    expect([...picker.querySelectorAll('option')].some(option => option.textContent === '新名字')).toBe(true)
  })

  it('loads the stored workflow when entering the workflow mode', async () => {
    const host = fakeApi({
      workflows: [{
        schemaVersion: 1, id: 'wfl-seed', projectId: 'prj-1', name: '既有流程',
        nodes: [{ id: 'n1', kind: 'script', position: { x: 12, y: 34 }, params: { text: '第一句' } }],
        edges: [],
        createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
      }],
    })
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '流程项目',
      createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    fireEvent.click(await screen.findByRole('button', { name: en.modeWorkflow }))

    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-canvas]')?.getAttribute('data-workflow-nodes')).toBe('1')
    })
    expect(host.calls).toContain('workflows/list')
    expect(view.container.querySelector('[data-workflow-node="script"]')).toBeTruthy()
  })

  it('edits a three-track timeline, autosaves it and restores it on reopen', async () => {
    const clip: AssetRecord = {
      schemaVersion: 1, id: 'ast-v', projectId: 'prj-1', kind: 'video',
      path: '/tmp/outputs/clip.mp4', bytes: 1024, createdAt: '2026-10-16T00:00:00.000Z',
    }
    const host = fakeApi({ assets: [clip] })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '时间轴项目')
    fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
    await waitFor(() => { expect(view.container.querySelector('[data-workbench-pane="paneTimeline"]')).toBeTruthy() })

    // 三轨齐全
    expect(view.container.querySelectorAll('[data-timeline-track]')).toHaveLength(3)

    // 视频轨：从素材里加入一个 clip
    const picker = view.container.querySelector('[data-timeline-track="video"] select') as HTMLSelectElement
    fireEvent.change(picker, { target: { value: '/tmp/outputs/clip.mp4' } })
    fireEvent.click(view.container.querySelector('[data-timeline-track="video"] button[aria-label^="Add to track"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-timeline-track="video"] [data-timeline-clip]')).toHaveLength(1)
    })

    // 字幕轨：加一条字幕
    fireEvent.change(view.container.querySelector('[data-timeline-track="subtitle"] input') as HTMLElement, {
      target: { value: '第一句字幕' },
    })
    fireEvent.click(view.container.querySelector('[aria-label="Add subtitle"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-timeline-clip]')).toHaveLength(2) })

    // 顺序预览：播放头移动会切换"当前片段"（字幕）
    const firstSubtitle = view.container.querySelector('[data-timeline-active-subtitle]')?.getAttribute('data-timeline-active-subtitle')
    expect(firstSubtitle).toBeTruthy()
    fireEvent.change(view.container.querySelector('[data-timeline-playhead]') as HTMLElement, { target: { value: '3500' } })
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-active-subtitle]')?.getAttribute('data-timeline-active-subtitle')).not.toBe(firstSubtitle)
    })

    // 字幕样式 + 烧录开关都会落库
    fireEvent.change(view.container.querySelector('[data-timeline-clip-inspector] input[type="color"]') as HTMLElement, {
      target: { value: '#ffcc00' },
    })
    fireEvent.click(view.container.querySelector('[data-timeline-burn]') as HTMLElement)
    // 去抖 800ms + 异步保存，给足时间
    await waitFor(() => {
      expect(host.timelines[0]?.burnSubtitles).toBe(false)
      expect(host.timelines[0]?.tracks[2]?.clips[0]?.style?.color).toBe('#ffcc00')
    }, { timeout: 4000 })

    // 自动保存：文档落库且是三轨结构
    await waitFor(() => { expect(host.calls).toContain('timelines/save') })
    await waitFor(() => {
      expect(host.timelines[0]?.tracks.map(track => track.clips.length)).toEqual([1, 0, 1])
    })
    expect(host.timelines[0]?.tracks.map(track => track.kind)).toEqual(['video', 'audio', 'subtitle'])

    // 重开（重新挂载）后恢复：重新进入时间轴模式读回文档
    view.unmount()
    const reopened = render(<Workbench {...clientProps({ api: host.api })} />)
    fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
    await waitFor(() => { expect(reopened.container.querySelectorAll('[data-timeline-clip]')).toHaveLength(2) })
  })

  it('keeps project, canvas nodes and timeline clips across mode round-trips (T6-2)', async () => {
    const seededWorkflow: WorkflowRecord = {
      schemaVersion: 1, id: 'wfl-1', projectId: 'prj-1', name: '往返', edges: [],
      nodes: [{ id: 'n1', kind: 'image-generate', position: { x: 123, y: 45 }, params: { prompt: '猫' } }],
      createdAt: '2026-10-16T00:00:00.000Z', updatedAt: '2026-10-16T00:00:00.000Z',
    }
    const seededTimeline: TimelineRecord = {
      schemaVersion: 1, id: 'tml-1', projectId: 'prj-1', name: '往返成片', frameRate: 30, burnSubtitles: true,
      tracks: [
        { id: 'v1', kind: 'video', clips: [{ id: 'clip-1', assetPath: '/tmp/outputs/a.mp4', startMs: 0, durationMs: 1000 }] },
        { id: 'a1', kind: 'audio', clips: [] },
        { id: 's1', kind: 'subtitle', clips: [{ id: 'clip-2', text: '字幕', startMs: 0, durationMs: 800 }] },
      ],
      createdAt: '2026-10-16T00:00:00.000Z', updatedAt: '2026-10-16T00:00:00.000Z',
    }
    const host = fakeApi({ workflows: [seededWorkflow], timelines: [seededTimeline] })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '往返项目')

    const switchTo = async (label: string): Promise<void> => {
      fireEvent.click(await screen.findByRole('button', { name: label }))
      await new Promise(resolve => { setTimeout(resolve, 50) })
    }

    // A：画布
    await switchTo(en.modeWorkflow)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-workflow-node]')).toHaveLength(1) })
    // C：时间轴
    await switchTo(en.modeTimeline)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-timeline-clip]')).toHaveLength(2) })
    // B：快速创作（离开两个编辑面）
    await switchTo(en.modeQuick)
    // 回到画布与时间轴：节点位置与 clip 必须一模一样
    await switchTo(en.modeWorkflow)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-workflow-node]')).toHaveLength(1) })
    expect(host.workflows[0]?.nodes[0]?.position).toEqual({ x: 123, y: 45 })
    await switchTo(en.modeTimeline)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-timeline-clip]')).toHaveLength(2) })
    expect(host.timelines[0]?.tracks[0]?.clips[0]?.id).toBe('clip-1')
    expect(host.timelines[0]?.tracks[2]?.clips[0]?.id).toBe('clip-2')
    // 项目本身也还在
    expect(host.projects).toHaveLength(1)
  })

  it('polls the host so changes made by the agent show up without a manual refresh (T6-4)', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    // 先有一个项目，项目下拉才会出现
    await createProject(host, '我的项目')
    const projectSelect = (): Element | null => view.container.querySelector(`select[aria-label="${en.sectionProject}"]`)
    await waitFor(() => { expect(projectSelect()).toBeTruthy() })
    const before = projectSelect()?.textContent ?? ''
    expect(before).toContain('我的项目')
    expect(before).not.toContain('Agent 建的项目')

    // 模拟 Agent（工具）在宿主侧新建了一个项目：客户端不点刷新也该看到（口径：≤5 秒）
    host.projects.push({
      schemaVersion: 1, id: 'prj-agent', name: 'Agent 建的项目',
      createdAt: '2026-10-16T05:00:00.000Z', updatedAt: '2026-10-16T05:00:00.000Z',
    })
    await waitFor(() => {
      expect(projectSelect()?.textContent).toContain('Agent 建的项目')
    }, { timeout: 12_000 })
  }, 30_000)

  it('shows the effective defaults from the host, grouped by media type', async () => {
    const host = fakeApi({
      defaults: {
        mediaMode: null, imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: 'photo',
        imageModel: 'qwen-image-3.0', videoProvider: 'threevideo', videoModel: 'minimax-h3',
        videoResolution: '768P', videoAspectRatio: '16:9', videoDuration: 10,
        watermarkEnabled: false, watermarkText: 'Threevideo',
      },
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => {
      expect(view.container.querySelector('[data-workbench-defaults]')).toBeTruthy()
    })
    const rows = [...view.container.querySelectorAll('[data-workbench-default]')]
    // 当前生效参数条：图像 4 项 + 视频 5 项 + 水印 2 项（mediaMode 不展示）
    expect(rows).toHaveLength(11)
    expect(view.container.querySelector('[data-workbench-default="defaultMediaMode"]')).toBeNull()
    expect(view.container.querySelector('[data-workbench-default="defaultImageProvider"]')).toBeTruthy()
    expect(view.container.querySelector('[data-workbench-default="defaultVideoProvider"]')).toBeTruthy()
    expect(view.container.querySelector('[data-workbench-default="defaultWatermarkEnabled"]')).toBeTruthy()
    // 标题为「当前生效参数」
    expect(view.container.querySelector('.iv-defaults-title')?.textContent).toBe(en.defaultsTitle)
    // 尺寸存协议串 1024*1024，展示要反查成 1:1；风格存 id 要显示中文「摄影」
    expect(view.container.textContent).toContain('1:1')
    expect(view.container.textContent).toContain('16:9')
    expect(view.container.querySelector('[data-workbench-default="defaultImageStyle"]')?.textContent).toContain(en.optStylePhoto)
    expect(view.container.querySelector('[data-workbench-default="defaultImageSize"]')?.textContent).toContain('1:1')
    // 模型与分辨率默认值也要显示
    expect(view.container.querySelector('[data-workbench-default="defaultImageModel"]')?.textContent).toContain('qwen-image-3.0')
    expect(view.container.querySelector('[data-workbench-default="defaultVideoModel"]')?.textContent).toContain('minimax-h3')
    expect(view.container.querySelector('[data-workbench-default="defaultVideoResolution"]')?.textContent).toContain('768P')
  })

  it('只给「已覆盖」挂徽章，来自设置/兜底值都不标（T2-11 修订）', async () => {
    const host = fakeApi({
      defaults: {
        // 宿主改造后这 6 项永远有值（没配 = 内置默认），所以这里不再出现 null
        mediaMode: null,
        imageProvider: 'threevideo',
        imageSize: '1024*1024',
        imageStyle: 'photo',
        videoProvider: 'threevideo',
        videoAspectRatio: '16:9',
        videoDuration: 5,
      },
      defaultsSources: {
        mediaMode: 'none',
        imageProvider: 'none',
        imageSize: 'settings',
        imageStyle: 'none',
        videoProvider: 'none',
        videoAspectRatio: 'override',
        videoDuration: 'settings',
      },
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => { expect(view.container.querySelector('[data-workbench-defaults]')).toBeTruthy() })

    // 只给「已覆盖」挂徽章：来自设置与兜底值都不标
    const badges = [...view.container.querySelectorAll('[data-default-source-label]')]
      .map(element => element.getAttribute('data-default-source-label'))
    expect(badges).toEqual(['override'])

    // 工作台/composer 改过的值：来源仍如实记在 data 属性上
    const aspect = view.container.querySelector('[data-workbench-default="defaultVideoAspectRatio"]') as HTMLElement
    expect(aspect.getAttribute('data-default-source')).toBe('override')
    expect(aspect.querySelector('[data-default-source-label]')?.textContent).toBe(en.defaultsSourceOverride)

    // 来自设置：来源仍如实记在 data 属性上（排障口径）
    const duration = view.container.querySelector('[data-workbench-default="defaultVideoDuration"]') as HTMLElement
    expect(duration.getAttribute('data-default-source')).toBe('settings')
    expect(duration.querySelector('[data-default-source-label]')).toBeNull()
    expect(duration.textContent).toContain('5')

    // 来源 none = 都没配 → 值就是兜底值本身
    const style = view.container.querySelector('[data-workbench-default="defaultImageStyle"]') as HTMLElement
    expect(style.getAttribute('data-default-source')).toBe('none')
  })

  it('reloads the whitelist when the health snapshot carried none (T2-15 现场问题的回归)', async () => {
    const host = fakeApi({
      omitHealthOptions: true,
      defaults: { mediaMode: null, imageProvider: null, imageSize: '1024*1024', imageStyle: null, videoProvider: null, videoAspectRatio: null, videoDuration: null },
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => { expect(view.container.querySelector('[data-workbench-defaults]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-workbench-defaults-edit]') as HTMLElement)
    // 打开编辑器就补取一次白名单，而不是让每个下拉只剩「未设置」
    await waitFor(() => { expect(host.calls).toContain('defaults/options') })
    const provider = view.container.querySelector('select[aria-label="Image provider"]') as HTMLSelectElement
    await waitFor(() => { expect(provider.options.length).toBeGreaterThan(1) })
    expect(view.container.querySelector('[data-defaults-options-missing]')).toBeNull()
  })

  it('says what to do when the host cannot provide the whitelist at all', async () => {
    const host = fakeApi({
      omitHealthOptions: true,
      defaults: { mediaMode: null, imageProvider: null, imageSize: '1024*1024', imageStyle: null, videoProvider: null, videoAspectRatio: null, videoDuration: null },
    })
    host.api.defaultsOptions = async () => { throw new Error('no whitelist') }
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => { expect(view.container.querySelector('[data-workbench-defaults]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-workbench-defaults-edit]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-defaults-options-missing]')).toBeTruthy() })
  })

  it('hands the full dictionary back to the entry once the chunk is loaded (N5)', async () => {
    const seen: Array<{ zh: Record<string, string>; en: Record<string, string> }> = []
    const host = fakeApi()
    render(<Workbench {...clientProps({ api: host.api, registerDictionaries: dicts => { seen.push(dicts) } })} />)
    await waitFor(() => { expect(seen.length).toBeGreaterThan(0) })
    // 交回的是完整字典（不是入口那 2 条壳文案），且 zh/en 键集合一致
    expect(Object.keys(seen[0]!.zh).length).toBeGreaterThan(100)
    expect(Object.keys(seen[0]!.zh).sort()).toEqual(Object.keys(seen[0]!.en).sort())
  })

  it('orders the dock by user flow and hides the maintenance panes', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => { expect(view.container.querySelector('.iv-dock')).toBeTruthy() })
    const panes = [...view.container.querySelectorAll('.iv-dock [data-workbench-pane]')]
    // DOM 顺序不动，视觉顺序由 data-dock-order 决定（改顺序不用搬大块 JSX）
    // `paneSync`（P2-3 L2-E 云端同步）排最前：它是「项目发到云端了没」的唯一入口。
    expect(panes.map(pane => pane.getAttribute('data-workbench-pane')))
      .toEqual(['paneExports', 'paneAssets', 'paneSync', 'paneSkills', 'panePromptLibrary', 'panePreview', 'paneResources', 'paneTasks'])
    expect(panes.map(pane => pane.getAttribute('data-dock-order'))).toEqual(['6', '3', '0', '4', '5', '2', '1', '7'])
    // 两个运维面板（素材库体检 / 诊断）默认不展示：对创作没有价值
    expect(view.container.querySelector('[data-workbench-pane="paneHealth"]')).toBeNull()
    expect(view.container.querySelector('[data-workbench-pane="paneDiagnostics"]')).toBeNull()
    // 左栏入口同步移除，避免"点了没反应"
    expect(view.container.querySelector(`[aria-label="${en.railHealth}"]`)).toBeNull()
  })

  it('edits the effective defaults from the workbench (R-CFG-2)', async () => {
    const host = fakeApi({
      defaults: {
        mediaMode: 'image', imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: null,
        videoProvider: 'threevideo', videoAspectRatio: '16:9', videoDuration: 5,
      },
    })
      const view = render(<Workbench {...clientProps({ api: host.api })} />)
      await waitFor(() => { expect(view.container.querySelector('[data-workbench-defaults]')).toBeTruthy() })
      fireEvent.click(view.container.querySelector('[data-workbench-defaults-edit]') as HTMLElement)
      await waitFor(() => { expect(view.container.querySelector('[data-workbench-defaults-editor]')).toBeTruthy() })
      // 文本模型也能在这里配置，但它走界面状态即时生效，不混进 saveDefaults 的补丁
      const textModelSelect = view.container.querySelector('[data-workbench-defaults-editor] [data-workbench-defaults-text-model]') as HTMLSelectElement
      expect(textModelSelect).toBeInstanceOf(HTMLSelectElement)
      expect([...textModelSelect.options].some(option => option.value === 'fake::fake-text')).toBe(true)
      fireEvent.change(textModelSelect, { target: { value: 'fake::fake-text' } })
      // 新增的默认模型/分辨率下拉：图片模型、视频模型走 ModelPicker，分辨率按视频模型联动
      expect(view.container.querySelector('[data-workbench-defaults-editor] [data-workbench-defaults-model="imageModel"]')).toBeTruthy()
      expect(view.container.querySelector('[data-workbench-defaults-editor] [data-workbench-defaults-model="videoModel"]')).toBeTruthy()
      expect(view.container.querySelector('[data-workbench-defaults-editor] select[aria-label="Resolution"]')).toBeTruthy()
      // 默认值编辑器全部为下拉选择（白名单内），不再提供自由输入
      // 作用域限定在弹层里：模块② 也有一个 aria-label 相同的"本次尺寸"下拉
      const sizeSelect = view.container.querySelector('[data-workbench-defaults-editor] select[aria-label="Image size"]') as HTMLSelectElement
      expect(sizeSelect).toBeInstanceOf(HTMLSelectElement)
      expect([...sizeSelect.options].every(option => option.value === '' || /^(\d+\*\d+)$/.test(option.value))).toBe(true)
      fireEvent.change(sizeSelect, { target: { value: '1152*864' } })
      fireEvent.click(view.container.querySelector('[data-workbench-defaults-save]') as HTMLElement)
      await waitFor(() => { expect(host.savedDefaults).toHaveLength(1) })
      // 只下发改动过的字段，字段名与 composer/settings 同一口径（不是界面文案键）
      expect(host.savedDefaults[0]).toEqual({ imageSize: '1152*864' })
      await waitFor(() => { expect(view.container.querySelector('[data-workbench-defaults-editor]')).toBeNull() })
  })

  it('tells the user what to do when the host is not loopback (T2-9)', async () => {
    const original = window.location
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { hostname: '192.168.1.9', href: 'http://192.168.1.9:65323/', protocol: 'http:' },
    })
    try {
      const host = fakeApi()
      const view = render(<Workbench {...clientProps({ api: host.api })} />)
      await waitFor(() => {
        expect(view.container.querySelector('[data-workbench-host-hint="remote"]')).toBeTruthy()
      })
      expect(view.container.querySelector('[data-workbench-host-hint="remote"]')?.textContent).toContain('127.0.0.1')
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original })
    }
  })

  it('exports the timeline, shows progress and then the artifact', async () => {
    const host = fakeApi({
      timelines: [{
        schemaVersion: 1, id: 'tml-1', projectId: 'prj-1', name: '成片', frameRate: 30, burnSubtitles: true,
        tracks: [
          { id: 'v1', kind: 'video', clips: [{ id: 'c1', assetPath: '/tmp/outputs/clip.mp4', startMs: 0, durationMs: 1000 }] },
          { id: 'a1', kind: 'audio', clips: [] },
          { id: 's1', kind: 'subtitle', clips: [] },
        ],
        createdAt: '2026-10-16T00:00:00.000Z', updatedAt: '2026-10-16T00:00:00.000Z',
      }],
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '导出项目')
    fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
    await waitFor(() => { expect(view.container.querySelectorAll('[data-timeline-clip]')).toHaveLength(1) })

    // 没在跑时"取消导出"不可用
    expect((view.container.querySelector('[data-timeline-export-cancel]') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(view.container.querySelector('[data-timeline-export]') as HTMLElement)
    await waitFor(() => { expect(host.calls).toContain('timelines/render') })
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-render]')?.getAttribute('data-timeline-render')).toBe('succeeded')
    }, { timeout: 4000 })
    expect(view.container.querySelector('[data-timeline-render]')?.getAttribute('data-timeline-render-percent')).toBe('100')
    expect(view.container.querySelector('[data-timeline-render]')?.textContent).toContain('movie.mp4')
  })

  it('shows an actionable ffmpeg status in the timeline pane', async () => {
    const host = fakeApi({
      ffmpeg: { available: false, code: 'MEDIA_FFMPEG_UNAVAILABLE', message: '未找到可用的 ffmpeg。请用包管理器安装（如 brew/winget install ffmpeg），或设 DSH_FFMPEG_PATH=/path/to/ffmpeg 后重试。' },
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, 'ffmpeg 项目')
    fireEvent.click(await screen.findByRole('button', { name: en.modeTimeline }))
    await waitFor(() => {
      expect(view.container.querySelector('[data-timeline-ffmpeg]')?.getAttribute('data-timeline-ffmpeg')).toBe('MEDIA_FFMPEG_UNAVAILABLE')
    })
    // 文案里必须给出下一步动作（指向 DSH_FFMPEG_PATH），而不是一句看不出怎么办的英文
    expect(view.container.querySelector('[data-timeline-ffmpeg]')?.textContent).toContain('DSH_FFMPEG_PATH')
    const before = host.calls.filter(call => call === 'media/ffmpeg').length
    fireEvent.click(screen.getByRole('button', { name: en.ffmpegRecheck }))
    await waitFor(() => {
      expect(host.calls.filter(call => call === 'media/ffmpeg').length).toBeGreaterThan(before)
    })
  })

  it('applies a built-in template into the canvas', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '模板项目')
    fireEvent.click(await screen.findByRole('button', { name: en.modeWorkflow }))
    await waitFor(() => { expect(view.container.querySelector('[data-workflow-canvas]')).toBeTruthy() })

    // 默认选中第一个模板（文案→分镜→图→视频），套用后应有 6 个节点且校验通过
    const picker = view.container.querySelector('[data-workflow-template]') as HTMLSelectElement
    expect(picker.value).toBe('copy-to-video')
    fireEvent.click(view.container.querySelector('[data-workflow-action="apply-template"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-canvas]')?.getAttribute('data-workflow-nodes')).toBe('6')
    })
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-validation="ok"]')).toBeTruthy()
    })
    // 模板自带示例值：运行按钮可用
    expect((view.container.querySelector('[data-workflow-run-action="start"]') as HTMLButtonElement).disabled).toBe(false)
  })

  it('lists past runs and shows the node results of the selected one', async () => {
    const made = (id: string, status: WorkflowRunRecord['status'], nodeStatus: 'succeeded' | 'failed', startedAt: string): WorkflowRunRecord => ({
      schemaVersion: 1, id, workflowId: 'wfl-1', projectId: 'prj-1', status,
      graph: { nodes: [], edges: [] },
      nodeRuns: [{
        nodeId: 'i', kind: 'image-generate', status: nodeStatus, startedAt,
        ...nodeStatus === 'succeeded' ? { outputPath: '/tmp/out/shot.png' } : { error: 'provider said no' },
      }],
      startedAt, finishedAt: startedAt,
    })
    const host = fakeApi({
      runs: [
        made('run-new', 'succeeded', 'succeeded', '2026-10-15T02:00:00.000Z'),
        made('run-old', 'failed', 'failed', '2026-10-15T01:00:00.000Z'),
      ],
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '回看项目')
    fireEvent.click(await screen.findByRole('button', { name: en.modeWorkflow }))
    await waitFor(() => { expect(view.container.querySelectorAll('[data-workflow-run-item]').length).toBe(2) })

    // 默认看最新一次
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-run]')?.getAttribute('data-workflow-run')).toBe('succeeded')
    })
    // 点旧的那次 → 切到它的结果（失败节点 + 原因）
    fireEvent.click(view.container.querySelector('[data-workflow-run-item="run-old"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-run]')?.getAttribute('data-workflow-run')).toBe('failed')
    })
    expect(view.container.querySelector('[data-workflow-node-run="i"]')?.getAttribute('data-workflow-node-status')).toBe('failed')
    expect(view.container.querySelector('[data-workflow-run-item="run-old"]')?.getAttribute('data-workflow-run-item-selected')).toBe('true')
  })

  it('runs the workflow from the canvas once the graph validates', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '运行项目')
    fireEvent.click(await screen.findByRole('button', { name: en.modeWorkflow }))
    await waitFor(() => { expect(view.container.querySelector('[data-workflow-canvas]')).toBeTruthy() })

    // 禁用原因要挂在包装层上：disabled 按钮本身不触发 hover，用户得看得到为什么灰
    const runWrap = () => view.container.querySelector('[data-workflow-run-disabled]') as HTMLElement
    expect((runWrap()).getAttribute('data-workflow-run-disabled')).toBe('true')
    expect(runWrap().getAttribute('title')).toBe(en.runDisabledEmpty)

    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeImageGenerate}` }))
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-run-action="start"]')).toBeTruthy()
    })
    // 加入节点但必填为空 → 原因变成校验问题，不再是"先加节点"
    await waitFor(() => {
      expect(runWrap().getAttribute('title')).toBe(en.runDisabledIssues.replace('{count}', '1'))
    })
    // F2：画布唯一 CTA 必须落在真实的主按钮类上（`iv-btn--primary` 全仓无定义）
    expect((view.container.querySelector('[data-workflow-run-action="start"]') as HTMLElement).classList.contains('iv-btn--acc')).toBe(true)
    // 三页主按钮统一 34px（2026-11-29 打磨）
    expect((view.container.querySelector('[data-workflow-run-action="start"]') as HTMLElement).classList.contains('iv-btn--cta')).toBe(true)
    // 图不合法（必填提示词为空）时不能起跑
    expect((view.container.querySelector('[data-workflow-run-action="start"]') as HTMLButtonElement).disabled).toBe(true)

    fireEvent.change(await screen.findByLabelText(en.paramPrompt), { target: { value: '一只猫' } })
    await waitFor(() => {
      expect((view.container.querySelector('[data-workflow-run-action="start"]') as HTMLButtonElement).disabled).toBe(false)
    })
    expect(runWrap().getAttribute('data-workflow-run-disabled')).toBe('false')
    expect(runWrap().getAttribute('title')).toBe(en.runStart)
    fireEvent.click(view.container.querySelector('[data-workflow-run-action="start"]') as HTMLElement)

    await waitFor(() => { expect(host.calls).toContain('workflows/run') })
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-run]')?.getAttribute('data-workflow-run')).toBe('succeeded')
    })
    expect(view.container.querySelector('[data-workflow-node-run="i"]')?.getAttribute('data-workflow-node-status')).toBe('succeeded')
  })

  it('sends a canvas artifact thumbnail to the preview pane', async () => {
    const record: WorkflowRecord = {
      schemaVersion: 1, id: 'wfl-preview', projectId: 'prj-1', name: '预览回传',
      nodes: [{ id: 'i', kind: 'image-generate', position: { x: 0, y: 0 }, params: { prompt: '一只猫' } }],
      edges: [], createdAt: '2026-10-15T00:00:00.000Z', updatedAt: '2026-10-15T00:00:00.000Z',
    }
    const host = fakeApi({
      workflows: [record],
      runs: [{
        schemaVersion: 1, id: 'run-preview', workflowId: record.id, projectId: 'prj-1', status: 'succeeded',
        graph: { nodes: [], edges: [] },
        nodeRuns: [{
          nodeId: 'i', kind: 'image-generate', status: 'succeeded',
          startedAt: '2026-10-15T00:00:00.000Z', outputPath: '/tmp/out/shot.png',
        }],
        startedAt: '2026-10-15T00:00:00.000Z',
      }],
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '预览项目')
    fireEvent.click(await screen.findByRole('button', { name: en.modeWorkflow }))
    const thumbnail = await waitFor(() => {
      const element = view.container.querySelector('[data-workflow-node-media="image"]')
      if (element === null) throw new Error('缩略图没出来')
      return element as HTMLElement
    })
    fireEvent.click(thumbnail)
    await waitFor(() => {
      const preview = view.container.querySelector('[data-dock-preview="true"] img')
      expect(preview?.getAttribute('src')).toBe('/outputs/shot.png')
    })
  })

  it('auto-saves canvas edits into the stored workflow', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '画布项目')
    fireEvent.click(await screen.findByRole('button', { name: en.modeWorkflow }))
    await waitFor(() => { expect(view.container.querySelector('[data-workflow-canvas]')).toBeTruthy() })

    // 节点库精简后 `script` 已隐藏（libraryHidden），改用仍在节点库里的 `image-generate`
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeImageGenerate}` }))
    await waitFor(() => { expect(host.calls).toContain('workflows/save') }, { timeout: 4000 })
    expect(host.workflows[0]?.nodes).toHaveLength(1)
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-save]')?.getAttribute('data-workflow-save')).toBe('saved')
    }, { timeout: 4000 })
  })

  it('merges duplicate asset records when the assets pane refreshes', async () => {
    const duplicate = (id: string): AssetRecord => ({
      schemaVersion: 1, id, projectId: 'prj-1', kind: 'image', path: '/tmp/outputs/dup.png',
      bytes: 1024, createdAt: '2026-10-14T00:00:00.000Z',
    })
    const host = fakeApi({ assets: [duplicate('ast-a'), duplicate('ast-b')] })
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '去重项目',
      createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => {
      expect(view.container.querySelector('[data-workbench-assets]')?.getAttribute('data-workbench-assets')).toBe('2')
    })

    fireEvent.click(await refreshAssets(view.container))
    await waitFor(() => { expect(host.calls).toContain('maintenance/compact') })
    // 重复记录合并成一条，目录里另外两个产物也一并登记进来
    expect(host.assets.filter(asset => asset.path === '/tmp/outputs/dup.png')).toHaveLength(1)
    expect(host.assets).toHaveLength(3)
    expect(await screen.findByText(new RegExp(en.refreshAssetsDone.replace('{created}', '2').replace('{removed}', '1')), { selector: '.iv-notice span' })).toBeTruthy()
  })

  it('filters assets by media kind', async () => {
    const seededImage: AssetRecord = {
      schemaVersion: 1, id: 'ast-img', projectId: 'prj-1', kind: 'image', path: '/tmp/outputs/shot.png',
      bytes: 2048, createdAt: '2026-10-14T00:00:01.000Z',
    }
    const seededVideo: AssetRecord = {
      schemaVersion: 1, id: 'ast-vid', projectId: 'prj-1', kind: 'video', path: '/tmp/outputs/clip.mp4',
      bytes: 4096, createdAt: '2026-10-14T00:00:02.000Z',
    }
    const host = fakeApi({ assets: [seededImage, seededVideo] })
    // 直接以一个已存在的项目 id 作为活动项目：先建项目并使 id 对齐
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '既有项目',
      createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => { expect(view.container.querySelector('[data-workbench-assets]')?.getAttribute('data-workbench-assets')).toBe('2') })

    fireEvent.change(screen.getByLabelText(en.filterAll), { target: { value: 'image' } })
    await waitFor(() => { expect(screen.queryByRole('button', { name: `${en.panePreview} clip.mp4` })).toBeNull() })
    expect(screen.getByRole('button', { name: `${en.panePreview} shot.png` })).toBeTruthy()

    fireEvent.change(screen.getByLabelText(en.filterAll), { target: { value: 'video' } })
    expect(await screen.findByRole('button', { name: `${en.panePreview} clip.mp4` })).toBeTruthy()
    expect(screen.queryByRole('button', { name: `${en.panePreview} shot.png` })).toBeNull()
  })

  it('auto-saves the rename shortly after typing stops', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '自动保存前')
    const root = view.container.querySelector('[data-workbench-kind]')!

    fireEvent.click(screen.getByRole('button', { name: en.rename }))
    fireEvent.change(await screen.findByLabelText(en.rename), { target: { value: '自动保存后' } })
    expect(root.getAttribute('data-workbench-save')).toBe('dirty')

    // 不点「保存」：等去抖自己落盘
    await waitFor(() => { expect(host.calls).toContain('projects/rename') }, { timeout: 4000 })
    await waitFor(() => { expect(root.getAttribute('data-workbench-save')).toBe('saved') }, { timeout: 4000 })
    expect(host.projects[0]?.name).toBe('自动保存后')
  })

  it('shows an informational notice without the failure prefix', async () => {
    const host = fakeApi()
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    await createProject(host, '提示项目')
    // 刷新是纯信息提示：登记几条、合并几条，不是失败
    fireEvent.click(await refreshAssets(view.container))
    await waitFor(() => { expect(host.assets).toHaveLength(2) })
    const info = await screen.findByText(new RegExp(en.refreshAssetsDone.replace('{created}', '2').replace('{removed}', '0')), { selector: '.iv-notice span' })
    expect(info.textContent).not.toContain(en.failed)
  })

  it('is idempotent when the same output is registered twice', async () => {
    const path = '/tmp/outputs/from-task.png'
    const finished: TaskRecord = {
      schemaVersion: 1, id: 'tsk-dup', kind: 'image', status: 'succeeded', provider: 'threevideo',
      model: 'minimax-image-01', outputPath: path, bytes: 512,
      createdAt: '2026-10-14T11:00:00.000Z', updatedAt: '2026-10-14T11:00:00.000Z',
    }
    const already: AssetRecord = {
      schemaVersion: 1, id: 'ast-dup', projectId: 'prj-1', kind: 'image', path,
      bytes: 512, createdAt: '2026-10-14T11:00:01.000Z',
    }
    const host = fakeApi({ tasks: [finished], assets: [already] })
    host.projects.push({
      schemaVersion: 1, id: 'prj-1', name: '幂等项目',
      createdAt: '2026-10-14T11:00:00.000Z', updatedAt: '2026-10-14T11:00:00.000Z',
    })
    render(<Workbench {...clientProps({ api: host.api })} />)

    fireEvent.click(await screen.findByRole('button', { name: `${en.registerAsAsset} tsk-dup` }))
    // 同一路径第二次登记：不新增素材，并提示"已登记过"
    expect(await screen.findByText(new RegExp(en.alreadyRegistered), { selector: '.iv-notice span' })).toBeTruthy()
    expect(host.assets).toHaveLength(1)
    expect(host.calls.filter(call => call === 'assets/attach')).toHaveLength(1)
  })

  it('previews a task output registered in another project by path', async () => {
    const path = '/tmp/outputs/other-project.png'
    const finished: TaskRecord = {
      schemaVersion: 1, id: 'tsk-other', kind: 'image', status: 'succeeded', provider: 'threevideo',
      model: 'minimax-image-01', outputPath: path, bytes: 512,
      createdAt: '2026-10-14T11:00:00.000Z', updatedAt: '2026-10-14T11:00:00.000Z',
    }
    // 该产出登记在别的项目：当前项目的 assets 里没有它，预览仍应按路径显示
    const host = fakeApi({ tasks: [finished] })
    host.projects.push({
      schemaVersion: 1, id: 'prj-other', name: '别的项目',
      createdAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z',
    })
    render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(new RegExp(en.statusSucceeded))

    fireEvent.click(await screen.findByRole('button', { name: `${en.previewOutput} tsk-other` }))
    const image = await screen.findByRole('img', { name: 'other-project.png' })
    expect(image.getAttribute('src')).toBe('/outputs/other-project.png')
  })

  it('previews a task output straight from the task row', async () => {
    const finished: TaskRecord = {
      schemaVersion: 1, id: 'tsk-out', kind: 'image', status: 'succeeded', provider: 'threevideo',
      model: 'minimax-image-01', outputPath: '/tmp/outputs/from-task.png', bytes: 512,
      createdAt: '2026-10-14T11:00:00.000Z', updatedAt: '2026-10-14T11:00:00.000Z',
    }
    const host = fakeApi({ tasks: [finished] })
    render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(new RegExp(en.statusSucceeded))

    // 未登记为素材时，点任务行也能直接看产出（走只读媒体路由）
    fireEvent.click(await screen.findByRole('button', { name: `${en.previewOutput} tsk-out` }))
    const image = await screen.findByRole('img', { name: 'from-task.png' })
    expect(image.getAttribute('src')).toBe('/outputs/from-task.png')
  })

  it('offers cancel only for a running generation and files the result', async () => {
    const running: TaskRecord = {
      schemaVersion: 1, id: 'tsk-run', kind: 'video', status: 'running', provider: 'threevideo',
      model: 'minimax-h3', createdAt: '2026-10-14T11:00:00.000Z', updatedAt: '2026-10-14T11:00:00.000Z',
    }
    const host = fakeApi({ tasks: [running] })
    render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(new RegExp(en.statusRunning))

    const cancel = await screen.findByRole('button', { name: `${en.cancelTask} tsk-run` })
    fireEvent.click(cancel)
    await waitFor(() => { expect(host.calls).toContain('tasks/cancel') })
    expect(await screen.findByText(new RegExp(en.statusCancelled))).toBeTruthy()
    // 取消后不再提供取消按钮
    expect(screen.queryByRole('button', { name: `${en.cancelTask} tsk-run` })).toBeNull()
  })

  it('surfaces a host failure as a notice instead of crashing', async () => {
    const host = fakeApi()
    host.api.createProject = async () => { throw new Error('host said no') }
    render(<Workbench {...clientProps({ api: host.api })} />)
    await screen.findByText(en.projectNone)
    fireEvent.change(screen.getByLabelText(en.newProject), { target: { value: '坏项目' } })
    fireEvent.click(screen.getByRole('button', { name: en.create }))
    const failure = await screen.findByText(new RegExp(`host said no`), { selector: '.iv-notice span' })
    // 失败提示要带「操作失败」前缀（信息类提示不带，见下一条用例）
    expect(failure.textContent).toContain(en.failed)
  })
})

describe('workbench state across remounts', () => {
  it('keeps the mode and the half-written prompt after the panel unmounts and comes back (T2)', async () => {
    const host = fakeApi()
    const first = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => {
      expect(first.container.querySelector('[data-workbench-kind]')?.getAttribute('data-workbench-health')).toBe('ok')
    })

    fireEvent.click(screen.getByRole('button', { name: en.modeQuick }))
    const prompt = screen.getByPlaceholderText(en.generatePromptPlaceholder)
    fireEvent.change(prompt, { target: { value: '一只在雨里跑的白猫' } })
    expect((prompt as HTMLTextAreaElement).value).toBe('一只在雨里跑的白猫')

    first.unmount()
    // 主面板是 keyed slot：卸载后组件状态清零，提示词必须从跨挂载 store 里读回来
    const second = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => {
      expect(second.container.querySelector('[data-workbench-kind]')?.getAttribute('data-workbench-health')).toBe('ok')
    })
    expect((screen.getByPlaceholderText(en.generatePromptPlaceholder) as HTMLTextAreaElement).value)
      .toBe('一只在雨里跑的白猫')
  })
})

describe('workbench dock rail', () => {
  it('点展示列标题整行即可收起，右侧窄条点一下再展开', async () => {
    const host = fakeApi({
      defaults: {
        mediaMode: null, imageProvider: 'threevideo', imageSize: '1024*1024', imageStyle: 'photo',
        videoProvider: 'threevideo', videoAspectRatio: '16:9', videoDuration: 10,
      },
    })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => { expect(view.container.querySelector('[data-workbench-dock-collapse]')).toBeTruthy() })

    const head = view.container.querySelector('[data-workbench-dock-collapse]') as HTMLElement
    expect(head.textContent).toContain(en.dockTitle)
    expect(head.getAttribute('aria-label')).toContain(en.moduleCollapse)
    fireEvent.click(head)

    const rail = view.container.querySelector('[data-workbench-dock-expand]') as HTMLElement
    expect(rail).toBeTruthy()
    expect(rail.getAttribute('aria-label')).toContain(en.moduleExpand)
    expect(view.container.querySelector('.iv-dock-col--off')).toBeTruthy()

    fireEvent.click(rail)
    expect(view.container.querySelector('[data-workbench-dock-expand]')).toBeNull()
    expect(view.container.querySelector('.iv-dock-col--off')).toBeNull()
  })
})
