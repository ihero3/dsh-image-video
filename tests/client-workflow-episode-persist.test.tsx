// @vitest-environment jsdom
/**
 * 分镜节点属性跨「切剧 / 切集」的持久化回归（2026-12-03）。
 *
 * 用户现场：填完分镜节点的属性，切到别的剧再切回来，属性就空了。
 * 这里把整条链路走一遍——检视器改字段 → 800ms 去抖落库 → 切集 → 切回 → 卡片/检视器还在。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import type { EpisodeRecord } from '../src/workbench/episodes.ts'
import { defaultParams, normalizeGraph, WORKFLOW_SOURCE_HANDLE, WORKFLOW_TARGET_HANDLE, type WorkflowRecord } from '../src/workbench/workflow.ts'
import { clientProps, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

const STAMP = '2026-11-09T00:00:00.000Z'

function episode(id: string, no: number): EpisodeRecord {
  return {
    schemaVersion: 1, id, projectId: 'prj-1', no, title: `第${no}集`,
    script: { text: '', updatedAt: STAMP },
    segments: [], storyboards: [], resourceRefs: [], assetRefs: [],
    createdAt: STAMP, updatedAt: STAMP,
  }
}

/** 每集一张图：分镜 → 图片 → 视频，和「导入本集工作流」同步出来的形状一致。 */
function episodeWorkflow(episodeId: string): WorkflowRecord {
  const sb = `sb-${episodeId}`
  const img = `img-${episodeId}`
  const vid = `vid-${episodeId}`
  return {
    schemaVersion: 1, id: `wfl-ep-${episodeId}`, projectId: 'prj-1', name: `${episodeId} 分镜`,
    nodes: [
      {
        id: sb, kind: 'storyboard', position: { x: 0, y: 0 },
        params: { ...defaultParams('storyboard'), shotId: `shot-${episodeId}`, prompt: `原始提示词 ${episodeId}` },
      },
      {
        id: img, kind: 'image-generate', position: { x: 260, y: 0 },
        params: { ...defaultParams('image-generate'), prompt: '图', shotId: `shot-${episodeId}` },
      },
      {
        id: vid, kind: 'video-generate', position: { x: 520, y: 0 },
        params: { ...defaultParams('video-generate'), prompt: '视', shotId: `shot-${episodeId}` },
      },
    ],
    edges: [
      { id: `${sb}-${img}`, source: sb, target: img, sourceHandle: WORKFLOW_SOURCE_HANDLE, targetHandle: WORKFLOW_TARGET_HANDLE },
      { id: `${sb}-${vid}`, source: sb, target: vid, sourceHandle: WORKFLOW_SOURCE_HANDLE, targetHandle: WORKFLOW_TARGET_HANDLE },
      { id: `${img}-${vid}`, source: img, target: vid, sourceHandle: WORKFLOW_SOURCE_HANDLE, targetHandle: WORKFLOW_TARGET_HANDLE },
    ],
    createdAt: STAMP, updatedAt: STAMP,
  }
}

async function setup() {
  const host = fakeApi({
    episodes: [episode('ep-1', 1), episode('ep-2', 2)],
    workflows: [episodeWorkflow('ep-1'), episodeWorkflow('ep-2')],
  })
  // 真实宿主的 `saveWorkflow` 有两处和测试替身不一样，缺了任何一处都复现不出
  // 「输入一闪就没了」——这也正是这个 bug 之前能逃过用例的原因：
  // ① 会过一遍 `normalizeGraph`（按节点目录白名单重建 params、抹掉 undefined）；
  // ② 真的是一次跨进程往返，有延迟。替身是同步 resolve 的，`pending` 快照来不及变旧。
  const saveWorkflow = host.api.saveWorkflow.bind(host.api)
  host.api.saveWorkflow = async input => {
    // 逐字段深拷贝，模拟跨进程序列化：替身原本把调用方的对象引用直接塞回记录里
    const payload = JSON.parse(JSON.stringify({ nodes: input.nodes, edges: input.edges })) as {
      nodes: unknown; edges: unknown
    }
    await new Promise(resolve => setTimeout(resolve, 120))
    return saveWorkflow({ ...input, ...normalizeGraph(payload.nodes, payload.edges) })
  }
  host.projects.push({ schemaVersion: 1, id: 'prj-1', name: '测试剧', createdAt: STAMP, updatedAt: STAMP } as never)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  await waitFor(() => { expect(view.container.querySelector('[data-episode-select]')).toBeTruthy() })
  fireEvent.click(screen.getByRole('button', { name: en.modeWorkflow }))
  const canvas = (): HTMLElement => view.container.querySelector('[data-workbench-pane="paneCanvas"]') as HTMLElement
  await waitFor(() => { expect(canvas().getAttribute('data-workflow-id')).toBe('wfl-ep-ep-1') })
  return { host, view, canvas }
}

async function selectNode(view: ReturnType<typeof render>, nodeId: string): Promise<void> {
  // 画布是异步渲染的（React Flow 首帧后才挂卡片），等卡片出现再点
  const card = await waitFor(() => {
    const found = view.container.querySelector(`[data-id="${nodeId}"]`)
    expect(found).toBeTruthy()
    return found as HTMLElement
  })
  fireEvent.keyDown(card, { key: 'Enter' })
  await waitFor(() => {
    expect(view.container.querySelector('[data-workflow-param="shotSize"]')).toBeTruthy()
  })
}

function setParam(view: ReturnType<typeof render>, id: string, value: string): void {
  const field = view.container.querySelector(`[data-workflow-param="${id}"]`) as HTMLInputElement | HTMLTextAreaElement
  expect(field).toBeTruthy()
  fireEvent.change(field, { target: { value } })
}

describe('画布输入不被回写回灌', () => {
  /**
   * 用户现场：「输入后一闪就啥都没了」，连节点属性框都闪没了。
   *
   * 根因是播种 effect 按「内容指纹」判换代——画布每次 `onChange` 回写都让 `record`
   * 变成新对象，指纹一变就重播，盘上的旧内容盖回刚敲进去的字。这里逐字符输入并
   * 在每一次 `change` 之后**立刻**断言（不给 React 冲刷的机会），字段必须还在、
   * 检视器必须还开着、值必须是刚敲的那个。
   */
  it('连续输入分镜属性时，检视器不会闪没、字符不会被回灌清空', async () => {
    const { view } = await setup()
    await selectNode(view, 'sb-ep-1')
    const field = (): HTMLTextAreaElement => {
      const found = view.container.querySelector('[data-workflow-param="prompt"]') as HTMLTextAreaElement | null
      expect(found).not.toBeNull()
      return found as HTMLTextAreaElement
    }
    // 一个字一个字敲：每次 change 后立刻核对，模拟真实的输入法/键入节奏
    for (const value of ['雨', '雨夜', '雨夜街', '雨夜街头']) {
      fireEvent.change(field(), { target: { value } })
      expect(field().value).toBe(value)
      // 检视器不能因为重播种被清掉（清掉的表现就是「点开后没了」）
      expect(view.container.querySelector('[data-workflow-param="shotSize"]')).not.toBeNull()
    }
    // 输入停顿后（去抖落库跑过一轮）值仍然在，且真的落到了盘上
    await waitFor(() => {
      expect(field().value).toBe('雨夜街头')
    })
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-save]')?.getAttribute('data-workflow-save')).toBe('saved')
    }, { timeout: 4000 })
    expect(field().value).toBe('雨夜街头')
    const card = view.container.querySelector('[data-id="sb-ep-1"]')
    expect(card?.querySelector('[data-workflow-node-final-prompt="true"]')?.textContent).toContain('雨夜街头')
  })

  /**
   * 跨过多次去抖保存窗口持续输入（每 900ms 一个字）。
   *
   * 落库结果用 `pending`（800ms 前的快照）回流会把手快的用户正在敲的字换回旧值；
   * 这条用例确保「UI 值」和「盘上的值」最终都等于最后一次输入。
   */
  it('跨多次自动保存持续输入，界面与盘上都不丢最后一个字', async () => {
    const { host, view } = await setup()
    await selectNode(view, 'sb-ep-1')
    const field = (): HTMLTextAreaElement =>
      view.container.querySelector('[data-workflow-param="prompt"]') as HTMLTextAreaElement
    const values = ['雨', '雨夜', '雨夜街', '雨夜街头', '雨夜街头，']
    for (const value of values) {
      fireEvent.change(field(), { target: { value } })
      // 900ms > 800ms 去抖，每一轮都真的会触发一次 saveWorkflow
      await new Promise(resolve => setTimeout(resolve, 900))
      expect(field().value).toBe(value)
    }
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-save]')?.getAttribute('data-workflow-save')).toBe('saved')
    }, { timeout: 5000 })
    expect(field().value).toBe('雨夜街头，')
    const stored = host.workflows.find(row => row.id === 'wfl-ep-ep-1')
    expect(stored?.nodes.find(node => node.id === 'sb-ep-1')?.params.prompt).toBe('雨夜街头，')
  }, 30_000)

  it('图片 / 视频生成节点的提示词同样不会被回灌清空', async () => {    const { view } = await setup()
    for (const nodeId of ['img-ep-1', 'vid-ep-1']) {
      await selectNode(view, nodeId)
      const field = (): HTMLTextAreaElement =>
        view.container.querySelector('[data-workflow-param="prompt"]') as HTMLTextAreaElement
      fireEvent.change(field(), { target: { value: '一' } })
      expect(field().value).toBe('一')
      fireEvent.change(field(), { target: { value: '一个镜头' } })
      expect(field().value).toBe('一个镜头')
      await waitFor(() => { expect(field().value).toBe('一个镜头') })
    }
  })
})

describe('分镜节点属性跨切集保留', () => {  it('填完属性 → 等落库 → 切到别集 → 切回来，属性还在', async () => {
    const { host, view, canvas } = await setup()
    await selectNode(view, 'sb-ep-1')
    setParam(view, 'prompt', '雨夜便利店门口，主角推门而入')
    setParam(view, 'shotSize', '中景')
    setParam(view, 'lighting', '冷色调雨夜')
    setParam(view, 'dialogue', '「还有热咖啡吗」')
    setParam(view, 'sound', '雨声与门铃')
    setParam(view, 'camera', '推镜')

    // 等去抖自动保存落库（800ms + 一轮异步）
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-save]')?.getAttribute('data-workflow-save')).toBe('saved')
    }, { timeout: 4000 })
    const stored = host.workflows.find(row => row.id === 'wfl-ep-ep-1')
    expect(stored?.nodes.find(node => node.id === 'sb-ep-1')?.params.shotSize).toBe('中景')

    // 切到第二集（换图会清选择态，这是正确行为）
    fireEvent.change(view.container.querySelector('[data-episode-select]') as HTMLSelectElement, { target: { value: 'ep-2' } })
    await waitFor(() => { expect(canvas().getAttribute('data-workflow-id')).toBe('wfl-ep-ep-2') })
    expect(view.container.querySelector('[data-workflow-param="shotSize"]')).toBeNull()

    // 切回第一集
    fireEvent.change(view.container.querySelector('[data-episode-select]') as HTMLSelectElement, { target: { value: 'ep-1' } })
    await waitFor(() => { expect(canvas().getAttribute('data-workflow-id')).toBe('wfl-ep-ep-1') })

    // 卡片上合成出来的最终提示词应该带上刚填的字段
    await waitFor(() => {
      const card = view.container.querySelector('[data-id="sb-ep-1"]')
      expect(card?.querySelector('[data-workflow-node-final-prompt="true"]')?.textContent).toContain('景别：中景')
    })
    // 检视器里也还在
    await selectNode(view, 'sb-ep-1')
    const shotSize = view.container.querySelector('[data-workflow-param="shotSize"]') as HTMLInputElement
    const camera = view.container.querySelector('[data-workflow-param="camera"]') as HTMLInputElement
    expect(shotSize.value).toBe('中景')
    expect(camera.value).toBe('推镜')
  })

  it('填完属性立刻切集（去抖没跑完），也不能丢', async () => {
    const { host, view, canvas } = await setup()
    await selectNode(view, 'sb-ep-1')
    setParam(view, 'lighting', '暖黄路灯')

    // 不等保存，直接切集：切集路径要先 await 落库
    fireEvent.change(view.container.querySelector('[data-episode-select]') as HTMLSelectElement, { target: { value: 'ep-2' } })
    await waitFor(() => { expect(canvas().getAttribute('data-workflow-id')).toBe('wfl-ep-ep-2') })
    const stored = host.workflows.find(row => row.id === 'wfl-ep-ep-1')
    expect(stored?.nodes.find(node => node.id === 'sb-ep-1')?.params.lighting).toBe('暖黄路灯')

    fireEvent.change(view.container.querySelector('[data-episode-select]') as HTMLSelectElement, { target: { value: 'ep-1' } })
    await waitFor(() => { expect(canvas().getAttribute('data-workflow-id')).toBe('wfl-ep-ep-1') })
    await selectNode(view, 'sb-ep-1')
    expect((view.container.querySelector('[data-workflow-param="lighting"]') as HTMLInputElement).value).toBe('暖黄路灯')
  })
})

describe('分镜节点属性跨切剧保留', () => {
  it('填完属性 → 切到另一部剧 → 切回来，属性还在', async () => {
    const host = fakeApi({
      episodes: [episode('ep-1', 1)],
      workflows: [episodeWorkflow('ep-1')],
    })
    host.projects.push(
      { schemaVersion: 1, id: 'prj-1', name: '测试剧', createdAt: STAMP, updatedAt: STAMP } as never,
      { schemaVersion: 1, id: 'prj-2', name: '另一部剧', createdAt: STAMP, updatedAt: STAMP } as never,
    )
    // 第二部剧也有自己的集与图
    host.episodes.push({
      ...episode('ep-9', 1), projectId: 'prj-2', title: '另一部第1集',
    } as never)
    host.workflows.push({ ...episodeWorkflow('ep-9'), projectId: 'prj-2' })

    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => { expect(view.container.querySelector('[data-episode-select]')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: en.modeWorkflow }))
    const canvas = (): HTMLElement => view.container.querySelector('[data-workbench-pane="paneCanvas"]') as HTMLElement
    await waitFor(() => { expect(canvas().getAttribute('data-workflow-id')).toBe('wfl-ep-ep-1') })

    await selectNode(view, 'sb-ep-1')
    setParam(view, 'shotSize', '特写')
    setParam(view, 'camera', '跟拍')

    const projectSelect = (): HTMLSelectElement => {
      const select = view.container.querySelector('[data-project-select="true"]') as HTMLSelectElement | null
      expect(select).not.toBeNull()
      return select as HTMLSelectElement
    }
    fireEvent.change(projectSelect(), { target: { value: 'prj-2' } })
    await waitFor(() => { expect(canvas().getAttribute('data-workflow-id')).toContain('ep-9') })

    // 切回原剧（切项目会触发一轮重拉，画布短暂卸载后再挂回，等它稳下来）
    fireEvent.change(projectSelect(), { target: { value: 'prj-1' } })
    await waitFor(() => {
      const pane = view.container.querySelector('[data-workbench-pane="paneCanvas"]')
      expect(pane?.getAttribute('data-workflow-id')).toBe('wfl-ep-ep-1')
    }, { timeout: 5000 })

    await waitFor(() => {
      const card = view.container.querySelector('[data-id="sb-ep-1"]')
      expect(card?.querySelector('[data-workflow-node-final-prompt="true"]')?.textContent).toContain('景别：特写')
    })
    await selectNode(view, 'sb-ep-1')
    expect((view.container.querySelector('[data-workflow-param="camera"]') as HTMLInputElement).value).toBe('跟拍')
    const stored = host.workflows.find(row => row.id === 'wfl-ep-ep-1')
    expect(stored?.nodes.find(node => node.id === 'sb-ep-1')?.params.shotSize).toBe('特写')
  })
})
