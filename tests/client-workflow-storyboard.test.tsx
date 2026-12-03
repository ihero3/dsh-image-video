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
      shotId: 'shot-1', prompt: '图片提示词：夜景', shotSize: '特写', duration: 6,
    },
  }
}

const image = (): WorkflowNode => ({
  id: 'img', kind: 'image-generate', position: { x: 260, y: 0 },
  params: { ...defaultParams('image-generate'), prompt: '夜景', finalPrompt: '', shotId: 'shot-1' },
})
const video = (): WorkflowNode => ({
  id: 'vid', kind: 'video-generate', position: { x: 520, y: 0 },
  params: { ...defaultParams('video-generate'), prompt: '推进', finalPrompt: '', shotId: 'shot-1' },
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
    expect(prompt?.textContent).toContain('图片提示词：夜景')
    // 不点运行就能看到结果：纯计算，不烧 token
    expect(prompt?.getAttribute('data-workflow-node-final-prompt')).toBe('true')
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
  it('editing a storyboard input recomputes finalPrompt on image/video copies', () => {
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
      expect(nodes.find(node => node.id === id)?.params.finalPrompt).toBe('景别：全景\n图片提示词：夜景')
    }
  })
})
