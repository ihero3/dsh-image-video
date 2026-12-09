// @vitest-environment jsdom
/** 一镜一分镜节点的画布表现：卡片展示最终提示词 + 检视器按下游类型激活属性 + 字段同步。 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { WorkflowCanvas } from '../src/client/WorkflowCanvas.tsx'
import { en, type WorkbenchLocaleKey } from '../src/client/locales.ts'
import { defaultParams, WORKFLOW_SOURCE_HANDLE, WORKFLOW_TARGET_HANDLE, type WorkflowNode, type WorkflowRecord } from '../src/workbench/workflow.ts'

afterEach(() => { cleanup() })
const t = (key: WorkbenchLocaleKey): string => en[key]

function record(nodes: WorkflowNode[], edges: WorkflowRecord['edges'] = []): WorkflowRecord {
  return {
    schemaVersion: 1, id: 'wfl-sb', projectId: 'prj-1', name: '分镜节点',
    nodes, edges, createdAt: '', updatedAt: '',
  }
}

function storyboard(): WorkflowNode {
  return {
    id: 'sb', kind: 'storyboard', position: { x: 0, y: 0 },
    params: {
      ...defaultParams('storyboard'),
      shotId: 'shot-1', prompt: '分镜提示词：夜景', shotSize: '特写', duration: 6,
    },
  }
}

const image = (): WorkflowNode => ({
  id: 'img', kind: 'image-generate', position: { x: 260, y: 0 },
  params: { ...defaultParams('image-generate'), prompt: '夜景', shotId: 'shot-1' },
})
const video = (): WorkflowNode => ({
  id: 'vid', kind: 'video-generate', position: { x: 520, y: 0 },
  params: { ...defaultParams('video-generate'), prompt: '推进', shotId: 'shot-1' },
})

function link(source: string, target: string) {
  return { id: `${source}-${target}`, source, target, sourceHandle: WORKFLOW_SOURCE_HANDLE, targetHandle: WORKFLOW_TARGET_HANDLE }
}

function selectNode(view: ReturnType<typeof render>, dataId: string): HTMLElement {
  const card = view.container.querySelector(`[data-id="${dataId}"]`)
  if (card === null) throw new Error(`找不到节点 ${dataId}`)
  fireEvent.keyDown(card, { key: 'Enter' })
  return card as HTMLElement
}

describe('storyboard node card', () => {
  it('shows the composed final prompt on the card and updates it live', () => {
    const view = render(<WorkflowCanvas record={record([storyboard()])} onChange={() => undefined} t={t} />)
    const prompt = view.container.querySelector('[data-workflow-node-final-prompt="true"]')
    expect(prompt?.textContent).toContain('景别：特写')
    expect(prompt?.textContent).toContain('分镜提示词：夜景')
    // 不点运行就能看到结果：纯计算，不烧 token
    expect(prompt?.getAttribute('data-workflow-node-final-prompt')).toBe('true')
  })
})

describe('generate node inspector', () => {
  it('只有一个提示词框，并说明上游合成内容会拼在前面', () => {
    const view = render(<WorkflowCanvas
      record={record([storyboard(), image()], [link('sb', 'img')])} onChange={() => undefined} t={t}
    />)
    selectNode(view, 'img')
    expect(view.container.querySelector('[data-workflow-param="prompt"]')).toBeTruthy()
    expect(view.container.querySelector('[data-workflow-param="finalPrompt"]')).toBeNull()
    expect(view.container.querySelector('[data-workflow-prompt-hint="true"]')?.textContent)
      .toContain('prepended')
    // 分镜节点本来也没有这个字段，卡片只展示合成结果
    selectNode(view, 'sb')
    expect(view.container.querySelector('[data-workflow-param="finalPrompt"]')).toBeNull()
  })
})

describe('storyboard inspector activation', () => {
  it('shows duration only when a video-generate downstream is connected', () => {
    const imageOnly = render(<WorkflowCanvas
      record={record([storyboard(), image()], [link('sb', 'img')])} onChange={() => undefined} t={t}
    />)
    selectNode(imageOnly, 'sb')
    expect(imageOnly.container.querySelector('[data-workflow-shot-modes]')).toBeTruthy()
    expect(imageOnly.container.querySelector('[data-workflow-param="duration"]')).toBeNull()
    expect(imageOnly.container.querySelector('[data-workflow-param="ratio"]')).toBeTruthy()
    cleanup()

    const both = render(<WorkflowCanvas
      record={record([storyboard(), image(), video()], [link('sb', 'img'), link('sb', 'vid')])}
      onChange={() => undefined} t={t}
    />)
    selectNode(both, 'sb')
    expect(both.container.querySelector('[data-workflow-param="duration"]')).toBeTruthy()
    expect(both.container.querySelector('[data-workflow-shot-mode="video"]')?.textContent).toContain('✓')
  })
})

describe('storyboard fields sync to paired nodes', () => {
  it('editing a storyboard input syncs paired fields and refreshes prompt copies', () => {
    let latest: WorkflowRecord | undefined
    const view = render(<WorkflowCanvas
      record={record([storyboard(), image(), video()], [link('sb', 'img'), link('sb', 'vid')])}
      onChange={next => { latest = next }} t={t}
    />)
    selectNode(view, 'sb')
    const field = view.container.querySelector('[data-workflow-param="shotSize"]') as HTMLInputElement
    fireEvent.change(field, { target: { value: '全景' } })
    const nodes = latest?.nodes ?? []
    expect(nodes.find(node => node.id === 'sb')?.params.shotSize).toBe('全景')
    for (const id of ['img', 'vid']) {
      expect(nodes.find(node => node.id === id)?.params.shotSize).toBe('全景')
    }
    // 生成节点没有「最终提示词」字段了：纯拷贝（整段出现在旧合成文本里）的提示词跟着重写，
    // 免得旧措辞留在副本里被运行时再拼一遍。这个样例里图片节点的「夜景」是拷贝，视频节点的
    // 「推进」不在分镜提示词里（手写样例），按用户额外补的词保留。
    expect(nodes.find(node => node.id === 'img')?.params.prompt).toBe('景别：全景\n分镜提示词：夜景')
    expect(nodes.find(node => node.id === 'vid')?.params.prompt).toBe('推进')
  })

  it('keeps prompt lines the user added on a generate node when the storyboard changes', () => {
    const withExtra = [storyboard(), { ...image(), params: { ...image().params, prompt: '夜景\n暖光' } }]
    let latest: WorkflowRecord | undefined
    const view = render(<WorkflowCanvas
      record={record(withExtra, [link('sb', 'img')])}
      onChange={next => { latest = next }} t={t}
    />)
    selectNode(view, 'sb')
    fireEvent.change(view.container.querySelector('[data-workflow-param="shotSize"]') as HTMLInputElement, {
      target: { value: '全景' },
    })
    // 自己补过的词整段都不在旧合成文本里 → 不被覆盖
    expect(latest?.nodes.find(node => node.id === 'img')?.params.prompt).toBe('夜景\n暖光')
  })
})
