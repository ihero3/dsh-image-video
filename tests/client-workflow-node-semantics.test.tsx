// @vitest-environment jsdom
/** 画布检视器的节点语义：引用文件选择器 + 分镜字段成对同步 + 内部字段不外露。 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { WorkflowCanvas } from '../src/client/WorkflowCanvas.tsx'
import { en, type WorkbenchLocaleKey } from '../src/client/locales.ts'
import { defaultParams, type WorkflowRecord } from '../src/workbench/workflow.ts'

afterEach(() => { cleanup() })
const t = (key: WorkbenchLocaleKey): string => en[key]

function record(nodes: WorkflowRecord['nodes']): WorkflowRecord {
  return {
    schemaVersion: 1, id: 'wfl-x', projectId: 'prj-1', name: '节点语义',
    nodes, edges: [], createdAt: '', updatedAt: '',
  }
}

function selectNode(view: ReturnType<typeof render>, dataId: string): HTMLElement {
  const card = view.container.querySelector(`[data-id="${dataId}"]`)
  if (card === null) throw new Error(`找不到节点 ${dataId}`)
  fireEvent.keyDown(card, { key: 'Enter' })
  return card as HTMLElement
}

describe('reference node inspector', () => {
  it('renders an asset picker that writes the chosen file path', () => {
    let latest: WorkflowRecord | undefined
    const view = render(
      <WorkflowCanvas
        record={record([{ id: 'ref', kind: 'asset-reference', position: { x: 0, y: 0 }, params: defaultParams('asset-reference') }])}
        onChange={next => { latest = next }}
        t={t}
        referenceSources={{ assets: [{ id: 'a1', name: '参考图', path: '/outputs/ref.png', kind: 'image' }] }}
      />,
    )
    selectNode(view, 'ref')
    fireEvent.click(view.container.querySelector('[data-workflow-ref-picker="asset"] .iv-wf-pick-trigger')!)
    const option = view.container.querySelector('[data-workflow-ref-pick="a1"]') as HTMLElement
    expect(option).toBeTruthy()
    // 列表项带缩略图：靠图辨认自动命名的文件
    expect(option.querySelector('img.iv-wf-pick-thumb')?.getAttribute('src')).toBe('/outputs/ref.png')
    fireEvent.click(option)
    const node = latest?.nodes.find(item => item.id === 'ref')!
    expect(node?.params.assetId).toBe('a1')
    expect(node?.params.path).toBe('/outputs/ref.png')
  })

  it('renders a resource picker and does not expose shotId/path as editable fields', () => {
    let latest: WorkflowRecord | undefined
    const view = render(
      <WorkflowCanvas
        record={record([{ id: 'ref', kind: 'resource-reference', position: { x: 0, y: 0 }, params: defaultParams('resource-reference') }])}
        onChange={next => { latest = next }}
        t={t}
        referenceSources={{ resources: [{ id: 'r1', name: '角色', path: '/outputs/role.png', kind: 'role' }] }}
      />,
    )
    selectNode(view, 'ref')
    expect(view.container.querySelector('[data-workflow-ref-picker="resource"]')).toBeTruthy()
    expect(view.container.querySelector('[data-workflow-param="path"]')).toBeNull()
    fireEvent.click(view.container.querySelector('[data-workflow-ref-picker="resource"] .iv-wf-pick-trigger')!)
    expect(view.container.querySelector('[data-workflow-ref-picker-search="resource"]')).toBeTruthy()
    fireEvent.click(view.container.querySelector('[data-workflow-ref-pick="r1"]')!)
    expect(latest?.nodes.find(item => item.id === 'ref')?.params.path).toBe('/outputs/role.png')
  })
})

describe('reference node card thumbnail', () => {
  it('shows the selected file thumbnail on the node card without a run record', () => {
    const view = render(<WorkflowCanvas
      record={record([{ id: 'ref', kind: 'asset-reference', position: { x: 0, y: 0 },
        params: { ...defaultParams('asset-reference'), assetId: 'a1', path: '/outputs/ref.png' } }])}
      onChange={() => undefined} t={t}
      referenceSources={{ assets: [{ id: 'a1', name: '参考图', path: '/outputs/ref.png', kind: 'image' }] }}
    />)
    const media = view.container.querySelector('[data-workflow-node-media="image"] img')
    expect(media).toBeTruthy()
    expect(media?.getAttribute('src')).toBe('/outputs/ref.png')
  })

  it('shows a video first-frame play entry for a selected video', () => {
    const view = render(<WorkflowCanvas
      record={record([{ id: 'ref', kind: 'asset-reference', position: { x: 0, y: 0 },
        params: { ...defaultParams('asset-reference'), assetId: 'a2', path: '/outputs/clip.mp4' } }])}
      onChange={() => undefined} t={t}
    />)
    expect(view.container.querySelector('[data-workflow-node-media="video"]')).toBeTruthy()
  })
})

describe('shot fields on generate nodes', () => {
  it('editing a shot field on one node updates its paired node too', () => {
    let latest: WorkflowRecord | undefined
    const pair: WorkflowRecord['nodes'] = [
      { id: 'img', kind: 'image-generate', position: { x: 0, y: 0 }, params: { ...defaultParams('image-generate'), prompt: 'p', shotId: 'shot-1', shotSize: '特写' } },
      { id: 'vid', kind: 'video-generate', position: { x: 220, y: 0 }, params: { ...defaultParams('video-generate'), prompt: 'p', shotId: 'shot-1', shotSize: '特写' } },
    ]
    const view = render(<WorkflowCanvas record={record(pair)} onChange={next => { latest = next }} t={t} />)
    selectNode(view, 'img')
    const fields = view.container.querySelectorAll('[data-workflow-param="shotSize"]')
    expect(fields.length).toBeGreaterThan(0)
    fireEvent.change(fields[0]!, { target: { value: '全景' } })
    expect(latest?.nodes.find(node => node.id === 'img')?.params.shotSize).toBe('全景')
    expect(latest?.nodes.find(node => node.id === 'vid')?.params.shotSize).toBe('全景')
  })
})

describe('reference card thumbnail fallback', () => {
  it('resolves a thumbnail from assetId when the node has no stored path', () => {
    const view = render(<WorkflowCanvas
      record={record([{ id: 'ref', kind: 'asset-reference', position: { x: 0, y: 0 },
        params: { ...defaultParams('asset-reference'), assetId: 'a1' } }])}
      onChange={() => undefined} t={t}
      referenceSources={{ assets: [{ id: 'a1', name: '自动命名', path: '/outputs/abc123.png', kind: 'image' }] }}
    />)
    expect(view.container.querySelector('[data-workflow-node-media="image"] img')?.getAttribute('src'))
      .toBe('/outputs/abc123.png')
  })

  it('shows the video first frame on the card instead of a filename bar', () => {
    const view = render(<WorkflowCanvas
      record={record([{ id: 'ref', kind: 'asset-reference', position: { x: 0, y: 0 },
        params: { ...defaultParams('asset-reference'), assetId: 'a2', path: '/outputs/clip.mp4' } }])}
      onChange={() => undefined} t={t}
    />)
    const media = view.container.querySelector('[data-workflow-node-ref-thumb="true"]')
    expect(media).toBeTruthy()
    expect(media?.querySelector('video')?.getAttribute('src')).toContain('#t=0.1')
    expect(media?.querySelector('.iv-node-media-play')).toBeTruthy()
    expect(media?.querySelector('.iv-node-media-name')).toBeNull()
  })
})

describe('reference picker usability', () => {
  const options = [
    { id: 'a1', name: '咖啡杯', path: '/outputs/a1.png', kind: 'image' },
    { id: 'a2', name: '夜景', path: '/outputs/a2.mp4', kind: 'video' },
  ]

  function openPicker(): ReturnType<typeof render> {
    const view = render(<WorkflowCanvas
      record={record([{ id: 'ref', kind: 'asset-reference', position: { x: 0, y: 0 }, params: defaultParams('asset-reference') }])}
      onChange={() => undefined} t={t} referenceSources={{ assets: options }}
    />)
    selectNode(view, 'ref')
    fireEvent.click(view.container.querySelector('[data-workflow-ref-picker="asset"] .iv-wf-pick-trigger')!)
    return view
  }

  it('opens a card grid with a heading, close button and clear entry', () => {
    const view = openPicker()
    const pop = view.container.querySelector('[data-workflow-ref-picker-pop]')!
    expect(pop.getAttribute('role')).toBe('dialog')
    expect(pop.querySelector('.iv-wf-pick-grid')).toBeTruthy()
    expect(pop.querySelector('[data-workflow-ref-picker-close]')).toBeTruthy()
    expect(pop.querySelector('[data-workflow-ref-pick=""]')?.textContent).toBe(en.canvasPickNone)
    // 每项大缩略图 + 文件名 + 路径兜底
    const card = pop.querySelector('[data-workflow-ref-pick="a2"]')!
    expect(card.querySelector('img.iv-wf-pick-thumb')).toBeNull()
    expect(card.querySelector('video.iv-wf-pick-thumb')?.getAttribute('src')).toContain('#t=0.1')
    expect(card.querySelector('.iv-wf-pick-card-meta')?.textContent).toBe('a2.mp4')
  })

  it('positions the picker as a viewport-level panel that is not clipped by the inspector', () => {
    const view = openPicker()
    const pop = view.container.querySelector('[data-workflow-ref-picker-pop]') as HTMLElement
    // 宽度/坐标由组件按视口内联给出，不再继承 266px 检视器的宽度
    expect(pop.style.width).toBeTruthy()
    expect(pop.style.left).toBeTruthy()
    expect(pop.style.top).toBeTruthy()
  })

  it('repaints the node card after picking a different asset', () => {
    let latest: WorkflowRecord | undefined
    const sources = [
      { id: 'a1', name: '旧图', path: '/outputs/old.png', kind: 'image' },
      { id: 'a2', name: '新图', path: '/outputs/new.png', kind: 'image' },
    ]
    const view = render(<WorkflowCanvas
      record={record([{ id: 'ref', kind: 'asset-reference', position: { x: 0, y: 0 },
        params: { ...defaultParams('asset-reference'), assetId: 'a1' } }])}
      onChange={next => { latest = next }} t={t} referenceSources={{ assets: sources }}
    />)
    expect(view.container.querySelector('[data-workflow-node-media="image"] img')?.getAttribute('src'))
      .toBe('/outputs/old.png')
    selectNode(view, 'ref')
    fireEvent.click(view.container.querySelector('[data-workflow-ref-picker="asset"] .iv-wf-pick-trigger')!)
    fireEvent.click(view.container.querySelector('[data-workflow-ref-pick="a2"]')!)
    expect(latest?.nodes.find(node => node.id === 'ref')?.params.assetId).toBe('a2')
    // 现场 bug：改了 params 但卡片 outputPath 没重算，缩略图停在旧文件
    expect(view.container.querySelector('[data-workflow-node-media="image"] img')?.getAttribute('src'))
      .toBe('/outputs/new.png')
  })

  it('searches by path and confirms the highlighted option with Enter', () => {
    let latest: WorkflowRecord | undefined
    const view = render(<WorkflowCanvas
      record={record([{ id: 'ref', kind: 'asset-reference', position: { x: 0, y: 0 }, params: defaultParams('asset-reference') }])}
      onChange={next => { latest = next }} t={t} referenceSources={{ assets: options }}
    />)
    selectNode(view, 'ref')
    fireEvent.click(view.container.querySelector('[data-workflow-ref-picker="asset"] .iv-wf-pick-trigger')!)
    const search = view.container.querySelector('[data-workflow-ref-picker-search="asset"]') as HTMLInputElement
    fireEvent.change(search, { target: { value: 'a2.mp4' } })
    expect(view.container.querySelectorAll('.iv-wf-pick-card').length).toBe(1)
    expect(search.value).toBe('a2.mp4')
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(latest?.nodes.find(node => node.id === 'ref')?.params.assetId).toBe('a2')
    expect(latest?.nodes.find(node => node.id === 'ref')?.params.path).toBe('/outputs/a2.mp4')
  })
})
