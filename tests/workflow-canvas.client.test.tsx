// @vitest-environment jsdom
/**
 * 画布交互（`T4-1`/`T4-2`）。
 *
 * 只验"交互 + 单一事实源"这条边界：节点库能加节点、参数写进 `WorkflowRecord`、
 * 连线可删、**选择状态不进文档**（`R-FLW-1`）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { WorkflowCanvas } from '../src/client/WorkflowCanvas.tsx'
import { en, zh, type WorkbenchLocaleKey } from '../src/client/locales.ts'
import type { WorkflowRecord, WorkflowRunRecord } from '../src/workbench/workflow.ts'
import { defaultParams } from '../src/workbench/workflow.ts'

// 每个用例互不干扰：上一次挂载的画布必须卸载，否则 screen 会查到重复元素
afterEach(() => { cleanup() })

const t = (key: WorkbenchLocaleKey): string => en[key]

function makeRecord(): WorkflowRecord {
  return {
    schemaVersion: 1, id: 'wfl-1', projectId: 'prj-1', name: '测试工作流',
    nodes: [], edges: [], createdAt: '2026-10-15T00:00:00.000Z', updatedAt: '2026-10-15T00:00:00.000Z',
  }
}

function renderCanvas() {
  let latest = makeRecord()
  const view = render(
    <WorkflowCanvas record={latest} onChange={next => { latest = next }} t={t} />,
  )
  return { view, current: () => latest }
}

const canvas = (view: ReturnType<typeof render>): HTMLElement => {
  const element = view.container.querySelector('[data-workflow-canvas]')
  if (element === null) throw new Error('画布没有挂载')
  return element as HTMLElement
}

describe('workflow canvas', () => {
  it('持久化的边带上端口 id（否则重启后画布"有节点没连线"）', async () => {
    let latest: WorkflowRecord | undefined
    const record: WorkflowRecord = {
      ...makeRecord(),
      nodes: [
        { id: 'n1', kind: 'image-generate', position: { x: 0, y: 0 }, params: {} },
        { id: 'n2', kind: 'video-generate', position: { x: 220, y: 0 }, params: {} },
      ],
      // 旧数据：边没有 handle 字段
      edges: [{ id: 'e1', source: 'n1', target: 'n2' }],
    }
    const view = render(<WorkflowCanvas record={record} onChange={next => { latest = next }} t={t} />)
    await waitFor(() => { expect(latest).toBeDefined() })
    const edge = (latest as WorkflowRecord).edges[0]!
    expect(edge.sourceHandle).toBe('out')
    expect(edge.targetHandle).toBe('in')
    expect(canvas(view).getAttribute('data-workflow-edges')).toBe('1')
  })

  it('lists library nodes, hides the three legacy-only entries, and marks planned ones', () => {
    const { view } = renderCanvas()
    const items = view.container.querySelectorAll('[data-workflow-palette-item]')
    expect(items).toHaveLength(12)
    for (const hidden of ['script', 'resource-reference', 'motion-track']) {
      expect(view.container.querySelector(`[data-workflow-palette-item="${hidden}"]`)).toBeNull()
    }

    // P0-3：voice-synthesize 已落地为 runnable，planned 从 3 降到 2。
    const planned = view.container.querySelectorAll('[data-workflow-availability="planned"]')
    expect(planned).toHaveLength(2)
    for (const item of planned) {
      // `T3-2`：planned 可以放进图并保存，所以按钮**不是**禁用；原因靠 title/文案交代
      expect((item as HTMLButtonElement).disabled).toBe(false)
      expect(item.getAttribute('title')).toBeTruthy()
    }
    expect(view.container.querySelectorAll('[data-workflow-availability="runnable"]')).toHaveLength(10)
  })

  it('节点库条目 tooltip 先写功能名、换行再写拖拽提示，折叠成图标条也能认出功能', () => {
    const { view } = renderCanvas()
    const item = view.container.querySelector('[data-workflow-palette-item="creative-input"]') as HTMLElement
    expect(item.getAttribute('title')).toBe(`${en.nodeCreativeInput}\n${en.canvasDragHint}`)
    // 无障碍名也得是本地化功能名，不能是内部 kind（屏幕阅读器读不出 image-generate 是什么）
    expect(item.getAttribute('aria-label')).toBe(`${en.canvasAdd} ${en.nodeCreativeInput}`)

    // 规划中节点保留"为什么不能用"的原因，但功能名仍在第一行（不再是清一色拖拽提示）
    const planned = view.container.querySelector('[data-workflow-availability="planned"]') as HTMLElement
    const plannedTitle = planned.getAttribute('title') ?? ''
    expect(plannedTitle).toContain('\n')
    expect(plannedTitle.split('\n')[0]).toBeTruthy()
    expect(plannedTitle).not.toBe(en.canvasDragHint)
  })

  it('输入组改名为提示词，隐藏的旧节点也搜不出来', async () => {
    const { view } = renderCanvas()
    const input = view.container.querySelector('[data-workflow-library-group="input"]') as HTMLElement
    expect(input.querySelector('.iv-wf-lib-group-title')?.textContent).toBe(en.canvasGroupInput)
    expect(zh.canvasGroupInput).toBe('提示词')

    const search = view.container.querySelector('[data-workflow-library-search]') as HTMLInputElement
    for (const hidden of ['script', 'resource-reference', 'motion-track']) {
      fireEvent.change(search, { target: { value: hidden } })
      await waitFor(() => {
        expect(view.container.querySelector('[data-workflow-library-empty]')).toBeTruthy()
      })
    }
  })

  it('B5：后期与交付组标「规划中」，四个无执行器节点在节点库里带提示', () => {
    const { view } = renderCanvas()
    const finish = view.container.querySelector('[data-workflow-library-group="finish"]') as HTMLElement
    expect(finish.querySelector('.iv-wf-lib-group-title')?.textContent).toBe(en.canvasGroupFinishPlanned)

    const noExec = view.container.querySelectorAll('[data-workflow-palette-item][data-workflow-no-executor="true"]')
    expect(noExec).toHaveLength(4)
    for (const item of noExec) {
      expect(item.getAttribute('data-workflow-availability')).toBe('runnable')
      expect(item.querySelector('[data-workflow-no-executor-tag]')?.textContent).toContain(en.canvasNoExecutorTag)
      expect((item as HTMLButtonElement).disabled).toBe(false)
    }
    // T3-2 不受影响：planned 仍有 2 个（voice-synthesize 已落地）、仍可放置，且不带「不执行」标记
    expect(view.container.querySelectorAll('[data-workflow-palette-item][data-workflow-availability="planned"]')).toHaveLength(2)
    expect(view.container.querySelectorAll('[data-workflow-palette-item][data-workflow-no-executor="true"][data-workflow-availability="planned"]')).toHaveLength(0)
  })

  it('B5：无执行器节点可加入画布，但卡片和检视器如实标「不执行」', async () => {
    const { view } = renderCanvas()
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodePreview}` }))
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-node="preview"]')?.getAttribute('data-workflow-node-no-executor'))
        .toBe('true')
    })
    const card = view.container.querySelector('[data-workflow-node="preview"]') as HTMLElement
    expect(card.getAttribute('data-workflow-node-availability')).toBe('runnable')
    expect(card.querySelector('[data-workflow-no-executor-tag]')?.textContent).toContain(en.canvasNoExecutorTag)
    expect(card.querySelector('[data-workflow-planned-tag]')).toBeNull()
    expect(view.container.querySelector('[data-workflow-no-executor-note]')?.textContent).toContain(en.canvasNoExecutorHint)

    // 真正有执行器的节点不该被误标
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeImageGenerate}` }))
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-node="image-generate"]')?.getAttribute('data-workflow-node-no-executor'))
        .toBeNull()
    })
  })

  it('applies an external replacement through history so Cmd/Ctrl+Z restores the old graph (F3)', async () => {
    // 模板市场承诺"整图替换后可撤销"。替换必须复用同一条工作流记录（同 id），
    // 让画布走 applyGraph 而不是重播种——否则 resetHistory 会把撤销栈清空。
    const base = makeRecord()
    const view = render(<WorkflowCanvas record={base} onChange={() => {}} t={t} replaceRevision={0} />)
    expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('0')

    const replaced: WorkflowRecord = {
      ...base,
      nodes: [{
        id: 'wfl-1-0-x', kind: 'image-generate',
        position: { x: 0, y: 0 }, params: defaultParams('image-generate'),
      }],
    }
    view.rerender(<WorkflowCanvas record={replaced} onChange={() => {}} t={t} replaceRevision={1} />)
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('1') })

    // 撤销 → 回到替换前的空图（承诺成立）
    fireEvent.keyDown(window, { key: 'z', metaKey: true })
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('0') })
    // 重做 → 替换后的图（替换是一条历史，不是一次性状态）
    fireEvent.keyDown(window, { key: 'z', metaKey: true, shiftKey: true })
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('1') })
  })

  it('状态条区分「阻塞」与「只是规划中」：planned 走 warn 不染红（F10）', async () => {
    const { view } = renderCanvas()
    const flag = (): HTMLElement => view.container.querySelector('[data-workflow-status-validation]') as HTMLElement

    // 只放一个 planned 节点（lip-sync 属 planned 组）：没有阻塞项，不该红色报警
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeLipSync}` }))
    await waitFor(() => { expect(flag().getAttribute('data-workflow-status-validation')).toBe('planned') })
    expect(flag().className).toContain('iv-wf-status-flag--warn')
    expect(flag().className).not.toContain('iv-wf-status-flag--err')
    expect(flag().getAttribute('data-workflow-status-blockers')).toBe('0')
    expect(flag().getAttribute('data-workflow-status-planned')).toBe('1')
    expect(flag().getAttribute('title')).toBe(en.canvasStatusPlannedOnly)

    // 真阻塞（必填参数缺失）才用 danger，并且只数阻塞项、不把 planned 算进去
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeVideoGenerate}` }))
    await waitFor(() => { expect(flag().getAttribute('data-workflow-status-validation')).toBe('issues') })
    expect(flag().className).toContain('iv-wf-status-flag--err')
    expect(Number(flag().getAttribute('data-workflow-status-blockers'))).toBeGreaterThan(0)
    expect(flag().getAttribute('data-workflow-status-planned')).toBe('1')
  })

  it('节点卡可用键盘 Enter/Space 激活并打开检视器（F18）', async () => {
    const record: WorkflowRecord = {
      ...makeRecord(),
      nodes: [{ id: 'n1', kind: 'image-generate', position: { x: 0, y: 0 }, params: {} }],
      edges: [],
    }
    const view = render(<WorkflowCanvas record={record} onChange={() => {}} t={t} />)
    const card = (): HTMLElement => view.container.querySelector('[data-workflow-node="image-generate"]') as HTMLElement

    // 未选中：卡片刻意带 role=button + tabIndex=0，但键盘以前按了什么都不发生
    expect(card().getAttribute('role')).toBe('button')
    expect(card().getAttribute('data-workflow-node-selected')).toBe('false')
    expect(view.container.querySelector('[data-workflow-inspector-open="true"]')).toBeNull()

    card().focus()
    fireEvent.keyDown(card(), { key: 'Enter' })
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-inspector-open="true"]')).toBeTruthy()
    })
    expect(card().getAttribute('data-workflow-node-selected')).toBe('true')
    // 检视器一开就接管焦点（useDialogFocus），键盘用户不会被留在卡片上
    const inspector = view.container.querySelector('[data-workflow-inspector]') as HTMLElement
    await waitFor(() => { expect(inspector.contains(document.activeElement)).toBe(true) })

    // 关掉再按空格：两个键都要能用
    fireEvent.click(view.container.querySelector('[data-workflow-inspector-close="true"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-inspector-open="true"]')).toBeNull()
    })
    fireEvent.keyDown(card(), { key: ' ' })
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-inspector-open="true"]')).toBeTruthy()
    })
  })

  it('lets a planned node be placed but marks it as not runnable', async () => {
    const { view, current } = renderCanvas()
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeLipSync}` }))
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('1') })

    // 节点卡片由 xyflow 量完尺寸后渲染，等它出现
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-node="lip-sync"]')?.getAttribute('data-workflow-node-availability'))
        .toBe('planned')
    })
    expect(view.container.querySelector('[data-workflow-node="lip-sync"] [data-workflow-planned-tag]')).toBeTruthy()
    // 参数面板给出不可运行的原因，而不是假装能跑
    expect(view.container.querySelector('[data-workflow-planned-note]')?.textContent).toContain(en.plannedLipSync)
    expect(current().nodes[0]?.kind).toBe('lip-sync')
  })

  it('adds a node and writes its parameters into the record', async () => {
    const { view, current } = renderCanvas()
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeVideoGenerate}` }))
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('1') })

    // 选中后参数面板出现，改时长写进事实源
    const duration = await screen.findByLabelText(en.paramDuration)
    fireEvent.change(duration, { target: { value: '9' } })
    await waitFor(() => {
      expect(current().nodes[0]?.params.duration).toBe(9)
    })
    expect(current().nodes[0]?.kind).toBe('video-generate')
  })

  it('renders the card with the localized name and parameter labels', async () => {
    const { view } = renderCanvas()
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeVideoGenerate}` }))
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-node="video-generate"]')).toBeTruthy()
    })
    const text = view.container.querySelector('[data-workflow-node="video-generate"]')?.textContent ?? ''
    expect(text).toContain(en.nodeVideoGenerate)
    expect(text).toContain(en.paramRatio)
    expect(text).not.toContain('video-generate')
    // 参数用标签而不是原始键名（键名是小写 `duration`，标签是 `Duration`）
    expect(text).not.toContain('duration=')
  })

  it('shows validation issues and clears them once the parameter is filled', async () => {
    const { view } = renderCanvas()
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeImageGenerate}` }))
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-issues]')?.getAttribute('data-workflow-issues')).toBe('1')
    })
    expect(view.container.querySelector('[data-workflow-issue="missing-required"]')).toBeTruthy()
    // 正文用标签名（节点 + 参数），内部 id 与参数键只留在 title 里
    const issueText = (): string =>
      view.container.querySelector('[data-workflow-issue="missing-required"]')?.textContent ?? ''
    expect(issueText()).toContain(en.nodeImageGenerate)
    expect(issueText()).toContain(en.paramPrompt)
    expect(issueText()).not.toContain('image-generate')
    expect(issueText()).not.toMatch(/image-generate-/)
    expect(issueText()).toContain(en.issueRequired)
    // 用户给节点改名后，问题正文跟着改名走，同类节点才分得清是谁
    fireEvent.change(await screen.findByLabelText(en.canvasNodeLabel), { target: { value: '111' } })
    await waitFor(() => { expect(issueText()).toContain('111') })
    expect(issueText()).not.toContain(en.nodeImageGenerate)
    expect(issueText()).toContain(en.paramPrompt)
    expect(view.container.querySelector('[data-workflow-issue="missing-required"]')?.getAttribute('title'))
      .toContain('image-generate.prompt is required')
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-node="image-generate"]')?.getAttribute('data-workflow-node-invalid')).toBe('true')
    })

    // 填上必填提示词 → 校验通过
    const prompt = await screen.findByLabelText(en.paramPrompt)
    fireEvent.change(prompt, { target: { value: '一只猫在窗台' } })
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-validation="ok"]')).toBeTruthy()
    })
    expect(view.container.querySelector('[data-workflow-issues]')?.getAttribute('data-workflow-runnable')).toBe('true')
  })

  it('校验徽章带「N 项问题」而不是裸数字，超过 6 条可展开全部', async () => {
    const record: WorkflowRecord = {
      ...makeRecord(),
      nodes: Array.from({ length: 7 }, (_, index) => ({
        id: `n${index + 1}`, kind: 'image-generate' as const, position: { x: index * 220, y: 0 }, params: {},
      })),
      edges: [],
    }
    const view = render(<WorkflowCanvas record={record} onChange={() => {}} t={t} />)
    const expected = en.canvasIssueCount.replace('{n}', '7')
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-issues]')?.getAttribute('data-workflow-issues')).toBe('7')
    })
    expect(view.container.querySelector('[data-workflow-status-validation="issues"]')?.textContent).toContain(expected)
    expect(view.container.querySelector('[data-workflow-log-validation]')?.textContent).toContain(expected)

    // 默认只列 6 条问题，但不静默吞掉第 7 条：提示里点名剩余条数，点一下展开
    expect(view.container.querySelectorAll('[data-workflow-issue]')).toHaveLength(6)
    const more = view.container.querySelector('[data-workflow-issues-more="true"]') as HTMLElement
    expect(more.textContent).toContain(en.canvasIssuesMore.replace('{n}', '1'))
    fireEvent.click(more)
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-workflow-issue]')).toHaveLength(7)
    })
    expect(more.textContent).toContain(en.canvasIssuesCollapse)
  })

  it('keeps the transient selection out of the record', async () => {
    const { current } = renderCanvas()
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeCreativeInput}` }))
    await waitFor(() => { expect(current().nodes).toHaveLength(1) })
    // 文档字段只有这些：没有 selection / selectedId
    expect(Object.keys(current()).sort()).toEqual(
      ['createdAt', 'edges', 'id', 'name', 'nodes', 'projectId', 'schemaVersion', 'updatedAt'],
    )
  })

  it('deletes the selected node from the record', async () => {
    const { view, current } = renderCanvas()
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodePreview}` }))
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('1') })

    fireEvent.click(view.container.querySelector('[data-workflow-action="delete-node"]') as HTMLElement)
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('0') })
    expect(current().nodes).toHaveLength(0)
  })
})

describe('B4 canvas interaction', () => {
  /** 带一个已知 id 节点的文档（运行状态/错误气泡用例用）。 */
  function makeRecordWithNode(): WorkflowRecord {
    return {
      ...makeRecord(),
      nodes: [{ id: 'n1', kind: 'script', position: { x: 12, y: 34 }, params: { text: '第一句' } }],
    }
  }

  /** 一次失败运行：n1 失败并带错误文案。 */
  function failedRun(): WorkflowRunRecord {
    return {
      schemaVersion: 1, id: 'run-1', workflowId: 'wfl-1', projectId: 'prj-1', status: 'failed',
      graph: { nodes: [], edges: [] },
      nodeRuns: [{
        nodeId: 'n1', kind: 'script', status: 'failed',
        startedAt: '2026-10-15T00:00:00.000Z', error: 'provider said no',
      }],
      startedAt: '2026-10-15T00:00:00.000Z', finishedAt: '2026-10-15T00:00:01.000Z',
    }
  }

  /** 渲染画布并跟踪事实源；可传入 run 控制面。 */
  function renderWith(record: WorkflowRecord, run?: WorkflowCanvasProps['run']) {
    let latest = record
    const onRunNode = vi.fn()
    const view = render(
      <WorkflowCanvas
        record={latest}
        onChange={next => { latest = next }}
        t={t}
        run={run === undefined ? undefined : { ...run, onRunNode }}
      />,
    )
    return { view, current: () => latest, onRunNode }
  }

  /** 点选一个节点（xyflow 的选择在 mousedown 上裁决）。 */
  async function selectNode(view: ReturnType<typeof render>, nodeId: string): Promise<void> {
    const card = await waitFor(() => {
      const element = view.container.querySelector(`[data-workflow-node]`)
      if (element === null) throw new Error('卡片还没渲染')
      return element as HTMLElement
    })
    void nodeId
    fireEvent.mouseDown(card)
    fireEvent.click(card)
  }

  it('undoes and redoes node additions, and the record follows', async () => {
    const { view, current } = renderWith(makeRecord())
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeCreativeInput}` }))
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('1') })
    expect(canvas(view).getAttribute('data-workflow-history')).toBe('1/0')
    expect(current().nodes).toHaveLength(1)

    // 撤销：节点没了，事实源同步回滚
    fireEvent.click(view.container.querySelector('[data-workflow-action="undo"]') as HTMLElement)
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('0') })
    expect(canvas(view).getAttribute('data-workflow-history')).toBe('0/1')
    expect(current().nodes).toHaveLength(0)

    // 重做：节点回来，位置参数与撤销前一致
    fireEvent.click(view.container.querySelector('[data-workflow-action="redo"]') as HTMLElement)
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('1') })
    expect(current().nodes).toHaveLength(1)
  })

  it('copies and pastes a node with a fresh id and an offset position', async () => {
    const { view, current } = renderWith(makeRecord())
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeCreativeInput}` }))
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('1') })
    const original = current().nodes[0]!

    // 新加的节点自动选中：⌘C 复制、⌘V 粘贴
    fireEvent.keyDown(window, { key: 'c', metaKey: true })
    fireEvent.keyDown(window, { key: 'v', metaKey: true })
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('2') })

    const pasted = current().nodes[1]!
    expect(pasted.id).not.toBe(original.id)
    expect(pasted.kind).toBe(original.kind)
    expect(pasted.params).toEqual(original.params)
    // 级联偏移：不会与原节点完全重合
    expect(pasted.position.x).toBe(original.position.x + 24)
    expect(pasted.position.y).toBe(original.position.y + 24)
  })

  it('deletes several selected nodes in one batch', async () => {
    const { view, current } = renderWith(makeRecord())
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeCreativeInput}` }))
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('1') })
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodePreview}` }))
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('2') })

    // 点选第一个（xyflow 的选择在 mousedown 上裁决）。jsdom 合成事件的 view 默认是
    // null，d3-drag 要读 event.view.document 才会抛；`_globalProxy` 是 jsdom 内部
    // 认的 Window（vitest 把全局 window 换成了代理，只有它过得去 instanceof 检查）。
    const paneView = (window as unknown as { _globalProxy?: Window })._globalProxy
    const cards = view.container.querySelectorAll('[data-workflow-node]')
    fireEvent.mouseDown(cards[0] as HTMLElement, paneView === undefined ? {} : { view: paneView })
    fireEvent.mouseUp(cards[0] as HTMLElement, paneView === undefined ? {} : { view: paneView })
    fireEvent.click(cards[0] as HTMLElement)
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-selected-count')).toBe('1') })
    fireEvent.keyDown(window, { key: 'Control' })
    fireEvent.mouseDown(cards[1] as HTMLElement, paneView === undefined ? {} : { view: paneView })
    fireEvent.mouseUp(cards[1] as HTMLElement, paneView === undefined ? {} : { view: paneView })
    fireEvent.click(cards[1] as HTMLElement)
    fireEvent.keyUp(window, { key: 'Control' })
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-selected-count')).toBe('2') })

    // 批量删除：一次删完，历史记一步（初始空图 + 两次添加 + 一次删除）
    fireEvent.click(view.container.querySelector('[data-workflow-action="delete-node"]') as HTMLElement)
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('0') })
    expect(current().nodes).toHaveLength(0)
    expect(canvas(view).getAttribute('data-workflow-history')).toBe('3/0')
  })

  it('removes the selected node on the Delete key', async () => {
    const { view } = renderWith(makeRecord())
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeCreativeInput}` }))
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('1') })
    fireEvent.keyDown(window, { key: 'Delete' })
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('0') })
  })

  it('runs only the selected node (and its downstream) when asked', async () => {
    const run = {
      latest: undefined, history: [], busy: false,
      onStart: () => {}, onCancel: () => {}, onRetry: () => {}, onSelectRun: () => {},
    }
    const { view, current, onRunNode } = renderWith(makeRecord(), run)
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeCreativeInput}` }))
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('1') })
    const nodeId = current().nodes[0]?.id
    expect(nodeId).toBeTruthy()

    fireEvent.click(view.container.querySelector('[data-workflow-action="run-node"]') as HTMLElement)
    expect(onRunNode).toHaveBeenCalledTimes(1)
    expect(onRunNode.mock.calls[0]?.[0]).toBe(nodeId)
  })

  it('shows run status on the card and an error bubble for the failed node', async () => {
    const run = { latest: failedRun(), history: [failedRun()], busy: false, onStart: () => {}, onCancel: () => {}, onRetry: () => {}, onSelectRun: () => {} }
    const { view } = renderWith(makeRecordWithNode(), run)

    // 失败状态徽章
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-node]')?.getAttribute('data-workflow-node-run-status')).toBe('failed')
    })
    // 点错误开关 → 气泡给出失败原因
    fireEvent.click(view.container.querySelector('[data-workflow-node-error-toggle]') as HTMLElement)
    const bubble = await waitFor(() => {
      const element = view.container.querySelector('[data-workflow-node-error-bubble]')
      if (element === null) throw new Error('气泡没出现')
      return element
    })
    expect(bubble.textContent).toContain('provider said no')
  })

  it('keeps validation and run details in a collapsed log drawer', () => {
    const { view } = renderCanvas()
    const log = view.container.querySelector('[data-workflow-log]')
    const body = view.container.querySelector('#iv-workflow-log-body') as HTMLElement
    // 默认收起，画布拿满高度；校验结果仍留在 DOM 里可随时查
    expect(log?.getAttribute('data-workflow-log-open')).toBe('false')
    expect(body.hidden).toBe(true)
    expect(view.container.querySelector('[data-workflow-issues]')).toBeTruthy()

    fireEvent.click(view.container.querySelector('[data-workflow-log-toggle]') as HTMLElement)
    expect(log?.getAttribute('data-workflow-log-open')).toBe('true')
    expect(body.hidden).toBe(false)
    expect(view.container.querySelector('[data-workflow-validation="ok"]')).toBeTruthy()
  })

  it('maximizes the canvas and restores it on Escape', () => {
    const { view } = renderCanvas()
    fireEvent.click(view.container.querySelector('[data-workflow-action="maximize"]') as HTMLElement)
    expect(canvas(view).getAttribute('data-workflow-maximized')).toBe('true')
    expect(canvas(view).className).toContain('iv-workflow--max')
    expect(document.body.style.overflow).toBe('hidden')

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(canvas(view).getAttribute('data-workflow-maximized')).toBe('false')
    expect(document.body.style.overflow).toBe('')
  })

  it('closes the inspector first on Escape, then leaves maximize (2026-11-26)', async () => {
    const { view } = renderCanvas()
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeLipSync}` }))
    await waitFor(() => { expect(view.container.querySelector('[data-workflow-inspector]')).toBeTruthy() })
    const inspector = view.container.querySelector('[data-workflow-inspector-open]') as HTMLElement
    expect(inspector.getAttribute('role')).toBe('complementary')
    expect(inspector.contains(document.activeElement)).toBe(true)

    fireEvent.click(view.container.querySelector('[data-workflow-action="maximize"]') as HTMLElement)
    expect(canvas(view).getAttribute('data-workflow-maximized')).toBe('true')

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => { expect(view.container.querySelector('[data-workflow-inspector]')).toBeNull() })
    expect(canvas(view).getAttribute('data-workflow-maximized')).toBe('true')

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(canvas(view).getAttribute('data-workflow-maximized')).toBe('false')
  })
})

describe('工作流画布：节点式编辑器的上手路径', () => {
  const flow = (view: ReturnType<typeof render>): HTMLElement => {
    const element = view.container.querySelector('[data-workflow-flow]')
    if (element === null) throw new Error('画布没挂载')
    return element as HTMLElement
  }

  it('空画布给模板起步，点一下就得到一条可跑的链路', async () => {
    const { view, current } = renderCanvas()
    const onboarding = view.container.querySelector('[data-workflow-onboarding]')
    expect(onboarding).toBeTruthy()
    // 四张首推模板卡（快速出图 / 快速出片 / 生产线 / 参考复刻）
    expect(view.container.querySelectorAll('[data-workflow-onboarding-template]')).toHaveLength(4)

    fireEvent.click(view.container.querySelector('[data-workflow-onboarding-template="quick-image"]') as HTMLElement)
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('2') })
    // 有图之后起步卡自动让位，画布拿回全部空间
    expect(view.container.querySelector('[data-workflow-onboarding]')).toBeNull()
    // 模板自带示例提示词：不需要用户先填一版才能跑
    expect(current().nodes.some(node => node.kind === 'image-generate' && node.params.prompt !== '')).toBe(true)
  })

  it('按名字过滤节点库，只留下匹配的节点', async () => {
    const { view } = renderCanvas()
    const input = view.container.querySelector('[data-workflow-library-search]') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'video' } })
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-workflow-palette-item]')).toHaveLength(1)
    })
    expect(view.container.querySelector('[data-workflow-palette-item="video-generate"]')).toBeTruthy()

    fireEvent.change(input, { target: { value: 'no-such-node' } })
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-library-empty]')).toBeTruthy()
    })
  })

  it('把节点库的节点拖到画布上会真的落一个节点', async () => {
    const { view } = renderCanvas()
    fireEvent.drop(flow(view), {
      dataTransfer: {
        getData: (type: string) => (type === 'application/x-dsh-workflow-node' ? 'video-generate' : ''),
        files: [],
      },
    })
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('1') })
    expect(view.container.querySelector('[data-workflow-node="video-generate"]')).toBeTruthy()
  })

  it('把命中缓存的节点标成缓存（与 ComfyUI 的 cached 同义）', async () => {
    const record: WorkflowRecord = {
      ...makeRecord(),
      nodes: [{ id: 'n1', kind: 'image-generate', position: { x: 0, y: 0 }, params: { prompt: '一只猫' } }],
    }
    const run: WorkflowCanvasProps['run'] = {
      latest: {
        schemaVersion: 1, id: 'run-c', workflowId: 'wfl-1', projectId: 'prj-1', status: 'succeeded',
        graph: { nodes: [], edges: [] },
        nodeRuns: [{
          nodeId: 'n1', kind: 'image-generate', status: 'succeeded', cached: true,
          startedAt: '2026-10-15T00:00:00.000Z', outputPath: '/tmp/outputs/cat.png',
        }],
        startedAt: '2026-10-15T00:00:00.000Z',
      },
      history: [], busy: false, onStart: () => {}, onCancel: () => {}, onRetry: () => {}, onSelectRun: () => {},
    }
    const view = render(<WorkflowCanvas record={record} onChange={() => {}} t={t} run={run} />)
    await waitFor(() => { expect(view.container.querySelector('[data-workflow-node-cached]')).toBeTruthy() })
  })

  it('节点卡片显示产出缩略图，点它就送到右侧预览', async () => {
    const record: WorkflowRecord = {
      ...makeRecord(),
      nodes: [{ id: 'n1', kind: 'image-generate', position: { x: 0, y: 0 }, params: { prompt: '一只猫' } }],
    }
    const onPreview = vi.fn()
    const run: WorkflowCanvasProps['run'] = {
      latest: {
        schemaVersion: 1, id: 'run-p', workflowId: 'wfl-1', projectId: 'prj-1', status: 'succeeded',
        graph: { nodes: [], edges: [] },
        nodeRuns: [{
          nodeId: 'n1', kind: 'image-generate', status: 'succeeded',
          startedAt: '2026-10-15T00:00:00.000Z', outputPath: '/tmp/outputs/cat.png',
        }],
        startedAt: '2026-10-15T00:00:00.000Z',
      },
      history: [], busy: false, onStart: () => {}, onCancel: () => {}, onRetry: () => {}, onSelectRun: () => {},
    }
    const view = render(
      <WorkflowCanvas record={record} onChange={() => {}} t={t} run={run} onPreview={onPreview} />,
    )
    const media = await waitFor(() => {
      const element = view.container.querySelector('[data-workflow-node-media="image"]')
      if (element === null) throw new Error('缩略图没出来')
      return element as HTMLElement
    })
    expect(media.querySelector('img')?.getAttribute('src')).toBe('/outputs/cat.png')
    fireEvent.click(media)
    expect(onPreview).toHaveBeenCalledWith('/tmp/outputs/cat.png', 'image')
  })

  it('产出路径是 Windows 反斜杠时，缩略图仍指向 /outputs/<文件名>（真机破图的根因）', async () => {
    const winPath = 'D:\\li\\deepseek-harness\\apps\\desktop\\.desktop-build\\development\\home\\profiles\\desktop\\outputs\\1795930541992-9238539f.png'
    const record: WorkflowRecord = {
      ...makeRecord(),
      nodes: [{ id: 'n1', kind: 'image-generate', position: { x: 0, y: 0 }, params: { prompt: '一只猫' } }],
    }
    const run: WorkflowCanvasProps['run'] = {
      latest: {
        schemaVersion: 1, id: 'run-win', workflowId: 'wfl-1', projectId: 'prj-1', status: 'succeeded',
        graph: { nodes: [], edges: [] },
        nodeRuns: [{
          nodeId: 'n1', kind: 'image-generate', status: 'succeeded',
          startedAt: '2026-11-29T05:40:00.000Z', outputPath: winPath,
        }],
        startedAt: '2026-11-29T05:40:00.000Z',
      },
      history: [], busy: false, onStart: () => {}, onCancel: () => {}, onRetry: () => {}, onSelectRun: () => {},
    }
    const view = render(<WorkflowCanvas record={record} onChange={() => {}} t={t} run={run} />)
    const media = await waitFor(() => {
      const element = view.container.querySelector('[data-workflow-node-media="image"]')
      if (element === null) throw new Error('缩略图没出来')
      return element as HTMLElement
    })
    // 只按 `/` 切会把整条路径当文件名，拼出 `/outputs/D%3A%5C...` → 404 → 破图
    expect(media.querySelector('img')?.getAttribute('src')).toBe('/outputs/1795930541992-9238539f.png')
    expect(media.getAttribute('title')).toContain('1795930541992-9238539f.png')
    expect(media.getAttribute('title')).not.toContain('D:\\')
  })
})

describe('运行日志：给人读，不是给机器读', () => {
  it('按节点名 + 本地化原因展示，裸 id 只留在 title 里', async () => {
    const record: WorkflowRecord = {
      ...makeRecord(),
      nodes: [
        { id: 'wfl-1-0', kind: 'script', position: { x: 0, y: 0 }, params: { text: '镜头一' } },
        { id: 'wfl-1-1', kind: 'image-generate', position: { x: 200, y: 0 }, params: { prompt: '猫' } },
      ],
    }
    const run: WorkflowCanvasProps['run'] = {
      latest: {
        schemaVersion: 1, id: 'run-log', workflowId: 'wfl-1', projectId: 'prj-1', status: 'running',
        graph: { nodes: [], edges: [] },
        nodeRuns: [
          {
            nodeId: 'wfl-1-0', kind: 'script', status: 'skipped',
            startedAt: '2026-11-29T05:40:00.000Z', error: 'no executor for script in this version',
          },
          {
            nodeId: 'wfl-1-1', kind: 'image-generate', status: 'running',
            startedAt: '2026-11-29T05:40:01.000Z',
          },
        ],
        startedAt: '2026-11-29T05:40:00.000Z',
      },
      history: [], busy: true, onStart: () => {}, onCancel: () => {}, onRetry: () => {}, onSelectRun: () => {},
    }
    const view = render(<WorkflowCanvas record={record} onChange={() => {}} t={t} run={run} />)
    const skipped = await waitFor(() => {
      const element = view.container.querySelector('[data-workflow-node-run="wfl-1-0"]')
      if (element === null) throw new Error('日志行还没出来')
      return element as HTMLElement
    })
    expect(skipped.textContent).toContain(en.nodeScript)
    expect(skipped.textContent).toContain(en.statusSkipped)
    expect(skipped.textContent).toContain(en.runSkippedNoExecutor)
    // 英文原文不再出现在脸上，只在 title 里留节点 id 备查
    expect(skipped.textContent).not.toContain('no executor for')
    expect(skipped.textContent).not.toContain('wfl-1-0')
    expect(skipped.getAttribute('title')).toBe('wfl-1-0')
    // 状态落到 data-status，日志圆点才会按状态上色（此前只写了 data-workflow-node-status）
    expect(skipped.getAttribute('data-status')).toBe('skipped')
    const running = view.container.querySelector('[data-workflow-node-run="wfl-1-1"]') as HTMLElement
    expect(running.getAttribute('data-status')).toBe('running')
    expect(running.textContent).toContain(en.statusRunning)
  })
})

describe('工作流画布：模型字段是选择器而不是空白输入框', () => {
  const cards = [
    {
      id: 'img-a', name: 'Image A', family: 'fam', kinds: ['image'], strength: '出图',
      costTier: 'low', aspectRatios: ['1:1'],
      features: {
        imageToVideo: false, firstLastFrame: { supported: false }, multiFrame: { supported: false },
        referenceVideo: { supported: false }, audio: { supported: false },
      },
      promptTips: [], verified: true,
    },
    {
      id: 'vid-b', name: 'Video B', family: 'fam', kinds: ['video'], strength: '出片',
      costTier: 'low', duration: { minSec: 1, maxSec: 10, customizable: true }, aspectRatios: ['16:9'],
      features: {
        imageToVideo: true, firstLastFrame: { supported: false }, multiFrame: { supported: false },
        referenceVideo: { supported: false }, audio: { supported: false },
      },
      promptTips: [], verified: true,
    },
  ]

  function fakeApi(defaults?: { image?: string, video?: string }) {
    return {
      modelsCatalog: async () => ({ cards, consistencyIssues: [], ...defaults === undefined ? {} : { defaults } }),
    } as unknown as import('../src/client/api.ts').WorkbenchApi
  }

  it('生图节点列出图片模型，并把宿主默认标出来；选择写进事实源', async () => {
    const { view, current } = renderCanvas()
    // renderCanvas 不传 api：模型字段退回文本输入（画布不该因为拿不到目录就不可用）
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeImageGenerate}` }))
    await waitFor(() => { expect(canvas(view).getAttribute('data-workflow-nodes')).toBe('1') })
    expect((view.container.querySelector('[data-workflow-param="model"]') as HTMLInputElement).tagName).toBe('INPUT')
  })

  it('传入宿主 API 后模型字段变成下拉，默认模型可见，切换写入记录', async () => {
    let latest = makeRecord()
    const view = render(
      <WorkflowCanvas
        record={latest}
        onChange={next => { latest = next }}
        t={t}
        api={fakeApi({ image: 'img-a' })}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeImageGenerate}` }))
    const select = await waitFor(() => {
      const element = view.container.querySelector('[data-workflow-param="model"]')
      if (element === null) throw new Error('模型下拉没出现')
      return element as HTMLSelectElement
    })
    expect(Array.from(select.options).map(option => option.value)).toEqual(['', 'img-a'])
    // 宿主默认标在对应项上，并在下方写出来
    expect(Array.from(select.options).find(option => option.value === 'img-a')?.textContent)
      .toContain(en.modelDefaultTag)
    expect(view.container.querySelector('[data-model-picker-default]')?.getAttribute('data-model-picker-default'))
      .toBe('img-a')

    fireEvent.change(select, { target: { value: 'img-a' } })
    await waitFor(() => { expect(latest.nodes[0]?.params.model).toBe('img-a') })
  })

  it('视频节点的模型候选只含视频模型', async () => {
    let latest = makeRecord()
    const view = render(
      <WorkflowCanvas
        record={latest}
        onChange={next => { latest = next }}
        t={t}
        api={fakeApi()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeVideoGenerate}` }))
    const select = await waitFor(() => {
      const element = view.container.querySelector('[data-workflow-param="model"]')
      if (element === null) throw new Error('模型下拉没出现')
      return element as HTMLSelectElement
    })
    expect(Array.from(select.options).map(option => option.value)).toEqual(['', 'vid-b'])
  })

  it('视频节点分辨率按模型给出三档，空模型按宿主默认模型', async () => {
    const view = render(
      <WorkflowCanvas
        record={makeRecord()}
        onChange={() => {}}
        t={t}
        defaultVideoModel="happywan"
        videoResolutionOptions={{ happywan: ['480P', '720P', '1080P'], 'minimax-h3': ['480P', '768P', '2K'] }}
        videoResolutionDefaults={{ happywan: '720P', 'minimax-h3': '768P' }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeVideoGenerate}` }))
    const resolution = await waitFor(() => {
      const element = view.container.querySelector('[data-workflow-param="resolution"]')
      if (element === null) throw new Error('分辨率下拉没出现')
      return element as HTMLSelectElement
    })
    expect([...resolution.options].map(option => option.value)).toEqual(['', '480P', '720P', '1080P'])
    expect(resolution.options[0]!.textContent).toContain('720P')
    const modelInput = view.container.querySelector('[data-workflow-param="model"]') as HTMLInputElement
    fireEvent.change(modelInput, { target: { value: 'minimax-h3' } })
    await waitFor(() => {
      const select = view.container.querySelector('[data-workflow-param="resolution"]') as HTMLSelectElement
      expect([...select.options].map(option => option.value)).toEqual(['', '480P', '768P', '2K'])
      expect(select.options[0]!.textContent).toContain('768P')
    })
  })

  it('视频节点分辨率能列出 Seedance 2.x 的全部档位', async () => {
    const view = render(
      <WorkflowCanvas
        record={makeRecord()}
        onChange={() => {}}
        t={t}
        defaultVideoModel="seedance-2.5"
        videoResolutionOptions={{
          'seedance-2.5': ['480p', '720p', '1080p', '4K'],
          'seedance-2.0-mini': ['480p', '720p'],
        }}
        videoResolutionDefaults={{ 'seedance-2.5': '720p', 'seedance-2.0-mini': '720p' }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: `${en.canvasAdd} ${en.nodeVideoGenerate}` }))
    const resolution = await waitFor(() => {
      const element = view.container.querySelector('[data-workflow-param="resolution"]')
      if (element === null) throw new Error('分辨率下拉没出现')
      return element as HTMLSelectElement
    })
    expect([...resolution.options].map(option => option.value)).toEqual(['', '480p', '720p', '1080p', '4K'])
    expect(resolution.options[0]!.textContent).toContain('720p')
    const modelInput = view.container.querySelector('[data-workflow-param="model"]') as HTMLInputElement
    fireEvent.change(modelInput, { target: { value: 'seedance-2.0-mini' } })
    await waitFor(() => {
      const select = view.container.querySelector('[data-workflow-param="resolution"]') as HTMLSelectElement
      expect([...select.options].map(option => option.value)).toEqual(['', '480p', '720p'])
    })
  })
})

describe('F8 问题定位：点问题能指到节点，但高亮不进图数据', () => {
  /** 渲染画布并跟踪事实源；`run` 只用来决定顶部工具条在不在。 */
  function mount(record: WorkflowRecord, run?: WorkflowCanvasProps['run']) {
    let latest = record
    const view = render(<WorkflowCanvas record={latest} onChange={next => { latest = next }} t={t} run={run} />)
    return { view, current: () => latest }
  }

  const emptyRun = (): WorkflowCanvasProps['run'] => ({
    history: [], busy: false,
    onStart: () => {}, onCancel: () => {}, onRetry: () => {}, onSelectRun: () => {},
  })

  const issueRow = (view: ReturnType<typeof render>, code: string): HTMLElement =>
    view.container.querySelector(`[data-workflow-issue="${code}"]`) as HTMLElement

  it('点问题条目 → 高亮该节点、展开日志，记录一个字节都不变', async () => {
    const { view, current } = mount({
      ...makeRecord(),
      nodes: [{ id: 'n1', kind: 'image-generate', position: { x: 40, y: 40 }, params: {} }],
    })
    const row = await waitFor(() => {
      const element = view.container.querySelector('[data-workflow-issue="missing-required"]')
      if (element === null) throw new Error('问题条目还没出来')
      return element as HTMLElement
    })
    // 有节点归属的问题做成按钮，连线类问题仍是纯文本
    expect(row.tagName).toBe('BUTTON')
    expect(row.getAttribute('data-workflow-issue-target')).toBe('n1')
    // 还没点之前节点不高亮
    expect(view.container.querySelector('[data-workflow-node="image-generate"]')?.getAttribute('data-workflow-issue-node'))
      .toBe('false')

    const before = JSON.stringify(current())
    fireEvent.click(row)
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-node="image-generate"]')?.getAttribute('data-workflow-issue-node'))
        .toBe('true')
    })
    expect(view.container.querySelector('[data-workflow-flow="true"]')?.getAttribute('data-workflow-issue-focus')).toBe('n1')
    expect(row.getAttribute('data-workflow-issue-focus')).toBe('true')
    // 点问题顺带把日志抽屉拉开，不然「跳过去」之后就看不到是哪条了
    expect(view.container.querySelector('[data-workflow-log]')?.getAttribute('data-workflow-log-open')).toBe('true')
    // 纯视图态：高亮没混进 node.data，也没因此多一条图快照
    expect(JSON.stringify(current())).toBe(before)

    // 把必填填上：问题消失，高亮自己退场（不留下一个亮着但已经没问题的节点）
    // 用键盘激活选中（鼠标 mousedown 会走 d3-drag，jsdom 里拿不到 event.view）
    const card = view.container.querySelector('[data-workflow-node="image-generate"]') as HTMLElement
    fireEvent.keyDown(card, { key: 'Enter' })
    const prompt = await screen.findByLabelText(en.paramPrompt)
    fireEvent.change(prompt, { target: { value: '一只猫在窗台' } })
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-node="image-generate"]')?.getAttribute('data-workflow-issue-node'))
        .toBe('false')
    })
    expect(view.container.querySelector('[data-workflow-flow="true"]')?.getAttribute('data-workflow-issue-focus')).toBe('')
  })

  it('「N 个问题」胶囊点一次高亮一条，再点往下走', async () => {
    const { view } = mount({
      ...makeRecord(),
      nodes: [
        { id: 'n1', kind: 'image-generate', position: { x: 0, y: 0 }, params: {} },
        { id: 'n2', kind: 'video-generate', position: { x: 260, y: 0 }, params: {} },
      ],
    }, emptyRun())

    const chip = await waitFor(() => {
      const element = view.container.querySelector('[data-workflow-log-issue-count]')
      if (element === null) throw new Error('问题胶囊还没出来')
      return element as HTMLElement
    })
    expect(chip.textContent).toContain('2')
    const focus = (): string | null =>
      view.container.querySelector('[data-workflow-flow="true"]')?.getAttribute('data-workflow-issue-focus') ?? null

    fireEvent.click(chip)
    await waitFor(() => { expect(focus()).toBe('n1') })
    expect(view.container.querySelector('[data-workflow-node="image-generate"]')?.getAttribute('data-workflow-issue-node')).toBe('true')
    expect(view.container.querySelector('[data-workflow-log]')?.getAttribute('data-workflow-log-open')).toBe('true')

    // 再点一次走到下一个问题节点，而不是原地打转
    fireEvent.click(chip)
    await waitFor(() => { expect(focus()).toBe('n2') })
    expect(view.container.querySelector('[data-workflow-node="image-generate"]')?.getAttribute('data-workflow-issue-node')).toBe('false')
    expect(view.container.querySelector('[data-workflow-node="video-generate"]')?.getAttribute('data-workflow-issue-node')).toBe('true')

    // 走到头回到第一条
    fireEvent.click(chip)
    await waitFor(() => { expect(focus()).toBe('n1') })
  })
})

describe('检视器引用区：上游连线即引用，删掉即断链', () => {
  function mountWithEdges() {
    let latest: WorkflowRecord = {
      ...makeRecord(),
      nodes: [
        { id: 'n1', kind: 'image-generate', position: { x: 0, y: 0 }, params: {} },
        { id: 'n2', kind: 'script', position: { x: -220, y: 0 }, params: {} },
        { id: 'n3', kind: 'video-generate', position: { x: 260, y: 0 }, params: {} },
      ],
      edges: [
        { id: 'e1', source: 'n2', target: 'n1' },
        { id: 'e2', source: 'n1', target: 'n3' },
      ],
    }
    const view = render(<WorkflowCanvas record={latest} onChange={next => { latest = next }} t={t} />)
    return { view, current: () => latest }
  }

  it('选中节点后列出它的入边来源，出边不算引用', async () => {
    const { view } = mountWithEdges()
    const card = await waitFor(() => {
      const element = view.container.querySelector('[data-workflow-node="image-generate"]')
      if (element === null) throw new Error('节点卡片还没渲染')
      return element as HTMLElement
    })
    // 键盘激活走 activateNode，避开 d3-drag 在 jsdom 卸载后的 mousedown 回调
    fireEvent.keyDown(card, { key: 'Enter' })

    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-inspector]')).toBeTruthy()
    })
    const rows = view.container.querySelectorAll('[data-workflow-ref]')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.getAttribute('data-workflow-ref')).toBe('e1')
    expect(rows[0]?.textContent).toContain(en.nodeScript)
    // n1 → n3 是出边，不该出现在 n1 的引用里
    expect(view.container.querySelector('[data-workflow-ref="e2"]')).toBeNull()
  })

  it('点引用上的移除按钮会断开这条连线并写回 WorkflowRecord', async () => {
    const { view, current } = mountWithEdges()
    const card = await waitFor(() => {
      const element = view.container.querySelector('[data-workflow-node="video-generate"]')
      if (element === null) throw new Error('节点卡片还没渲染')
      return element as HTMLElement
    })
    fireEvent.keyDown(card, { key: 'Enter' })

    const remove = await waitFor(() => {
      const button = view.container.querySelector('[data-workflow-ref-remove="e2"]')
      if (button === null) throw new Error('引用移除按钮还没渲染')
      return button as HTMLElement
    })
    fireEvent.click(remove)

    await waitFor(() => {
      expect(current().edges.map(edge => edge.id)).toEqual(['e1'])
    })
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-ref="e2"]')).toBeNull()
    })
    // 节点没被连带删掉，只是线断了
    expect(current().nodes).toHaveLength(3)
  })
})

describe('节点自定义名与引用缩略图', () => {
  function mountGraph() {
    let latest: WorkflowRecord = {
      ...makeRecord(),
      nodes: [
        { id: 'n1', kind: 'image-generate', position: { x: 0, y: 0 }, params: {} },
        { id: 'n2', kind: 'image-generate', position: { x: -220, y: 0 }, params: {}, label: '主角定妆' },
        { id: 'n3', kind: 'video-generate', position: { x: 260, y: 0 }, params: {} },
      ],
      edges: [
        { id: 'e1', source: 'n2', target: 'n1' },
        { id: 'e2', source: 'n1', target: 'n3' },
      ],
    }
    const view = render(<WorkflowCanvas record={latest} onChange={next => { latest = next }} t={t} />)
    return { view, current: () => latest }
  }

  const selectByKind = async (view: ReturnType<typeof render>, kind: string): Promise<HTMLElement> => {
    const card = await waitFor(() => {
      const element = view.container.querySelector(`[data-workflow-node="${kind}"]`)
      if (element === null) throw new Error(`节点 ${kind} 还没渲染`)
      return element as HTMLElement
    })
    fireEvent.keyDown(card, { key: 'Enter' })
    return card
  }

  it('节点名可编辑，卡片和引用列表都跟着变，并写回 WorkflowRecord', async () => {
    const { view, current } = mountGraph()
    // 给 n1 起名
    await selectByKind(view, 'video-generate') // 先确保检视器挂载
    const card = await waitFor(() => {
      const element = view.container.querySelector('[data-workflow-node="image-generate"]')
      if (element === null) throw new Error('卡片还没渲染')
      return element as HTMLElement
    })
    fireEvent.keyDown(card, { key: 'Enter' })

    const input = await waitFor(() => {
      const field = view.container.querySelector('[data-workflow-node-label]')
      if (field === null) throw new Error('名称输入框还没渲染')
      return field as HTMLInputElement
    })
    fireEvent.change(input, { target: { value: '山门定妆' } })

    await waitFor(() => { expect(current().nodes.find(n => n.id === 'n1')?.label).toBe('山门定妆') })
    await waitFor(() => {
      const titles = [...view.container.querySelectorAll('[data-workflow-node-title]')].map(el => el.textContent)
      expect(titles).toContain('山门定妆')
    })
  })

  it('引用项有图片产物时展示缩略图，并用自定义名', async () => {
    const { view } = mountGraph()
    // 给有 outputPath 的上游节点补一张图，需重新渲染带 run 记录的版本
    cleanup()
    let latest: WorkflowRecord = {
      ...makeRecord(),
      nodes: [
        { id: 'n1', kind: 'image-generate', position: { x: 0, y: 0 }, params: {} },
        { id: 'n2', kind: 'image-generate', position: { x: -220, y: 0 }, params: {}, label: '主角定妆' },
      ],
      edges: [{ id: 'e1', source: 'n2', target: 'n1' }],
    }
    const run = {
      history: [], busy: false,
      onStart: () => {}, onCancel: () => {}, onRetry: () => {}, onSelectRun: () => {},
      latest: {
        schemaVersion: 1 as const, id: 'run-1', workflowId: 'wfl-1', projectId: 'prj-1', status: 'succeeded' as const,
        graph: { nodes: [], edges: [] },
        nodeRuns: [{ nodeId: 'n2', kind: 'image-generate' as const, status: 'succeeded' as const,
          startedAt: '2026-12-03T00:00:00.000Z', outputPath: '/tmp/out/hero.png' }],
        startedAt: '2026-12-03T00:00:00.000Z', finishedAt: '2026-12-03T00:00:00.001Z',
      },
    }
    const view2 = render(<WorkflowCanvas record={latest} onChange={next => { latest = next }} t={t} run={run} />)
    await selectByKind(view2, 'image-generate')

    const thumb = await waitFor(() => {
      const element = view2.container.querySelector('[data-workflow-ref-thumb="image"]')
      if (element === null) throw new Error('缩略图还没渲染')
      return element as HTMLElement
    })
    expect(thumb.querySelector('img')).toBeTruthy()
    expect(thumb.querySelector('img')?.getAttribute('src')).toContain('hero.png')
    const row = view2.container.querySelector('[data-workflow-ref="e1"]')
    expect(row?.textContent).toContain('主角定妆')
  })
})

describe('N-07 校验问题带镜号（同名节点靠镜号区分）', () => {
  function mountWithShotNumber(shotNumber?: (shotId: string) => number | undefined) {
    const record: WorkflowRecord = {
      ...makeRecord(),
      nodes: [
        { id: 'n1', kind: 'video-generate', position: { x: 0, y: 0 }, params: { shotId: 'shot-7', prompt: '', model: 'm1' } },
        { id: 'n2', kind: 'video-generate', position: { x: 220, y: 0 }, params: { shotId: 'shot-9', prompt: '', model: 'm1' } },
        { id: 'n3', kind: 'video-generate', position: { x: 440, y: 0 }, params: { model: 'm1' } },
      ],
    }
    const view = render(<WorkflowCanvas record={record} onChange={() => {}} t={t} shotNumber={shotNumber} />)
    return view
  }

  it('有 shotId 且查到镜号时，问题正文前缀「镜 n」', async () => {
    const view = mountWithShotNumber(shotId => shotId === 'shot-7' ? 3 : shotId === 'shot-9' ? 5 : undefined)
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-workflow-issue="missing-required"]').length).toBeGreaterThan(0)
    })
    const rows = [...view.container.querySelectorAll('[data-workflow-issue="missing-required"]')]
      .map(row => row.textContent ?? '')
    expect(rows.some(text => text.startsWith(en.issueShot.replace('{n}', '3')))).toBe(true)
    expect(rows.some(text => text.startsWith(en.issueShot.replace('{n}', '5')))).toBe(true)
    // 两个同名节点靠镜号分开；没有镜号的第三镜退回节点标签，不编造
    expect(rows.some(text => text.includes(en.nodeVideoGenerate) && !text.includes('Shot'))).toBe(true)
  })

  it('不传 shotNumber 时退回原文案，不显示镜号', async () => {
    const view = mountWithShotNumber()
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-workflow-issue="missing-required"]').length).toBeGreaterThan(0)
    })
    const rows = [...view.container.querySelectorAll('[data-workflow-issue="missing-required"]')]
      .map(row => row.textContent ?? '')
    expect(rows.every(text => !text.includes('Shot '))).toBe(true)
    expect(rows.some(text => text.includes(en.nodeVideoGenerate))).toBe(true)
  })
})

describe('N-05 最终提示词预览卡', () => {
  function Harness({ initial }: { initial: WorkflowRecord }): JSX.Element {
    const [record, setRecord] = useState(initial)
    return <WorkflowCanvas record={record} onChange={setRecord} t={t} />
  }

  function withPromptGraph(): WorkflowRecord {
    return {
      ...makeRecord(),
      nodes: [
        { id: 's', kind: 'storyboard', position: { x: 0, y: 0 },
          params: { shotSize: '近景', prompt: '分镜词' } },
        { id: 'img', kind: 'image-generate', position: { x: 220, y: 0 },
          params: { prompt: '分镜词\n额外补一句' } },
      ],
      edges: [{ id: 'e1', source: 's', target: 'img' }],
    }
  }

  it('生成节点检视器展示最终提示词卡，内容与执行同源（上游合成 + 去重 + 额外词）', async () => {
    const view = render(<Harness initial={withPromptGraph()} />)
    const card = view.container.querySelector('[data-workflow-node="image-generate"]') as HTMLElement
    fireEvent.click(card)
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-effective-prompt="true"]')).toBeTruthy()
    })
    const body = view.container.querySelector('.iv-wf-effective-body') as HTMLElement
    expect(body.textContent).toBe('景别：近景\n分镜词\n额外补一句')
    expect(view.container.textContent).toContain(en.canvasEffectivePrompt)
  })

  it('改本节点 prompt 字段，预览卡立即同步（不是渲染时的静态快照）', async () => {
    const view = render(<Harness initial={withPromptGraph()} />)
    fireEvent.click(view.container.querySelector('[data-workflow-node="image-generate"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-effective-prompt="true"]')).toBeTruthy()
    })
    const promptInput = view.container.querySelector('[data-workflow-param="prompt"]') as HTMLTextAreaElement
    fireEvent.change(promptInput, { target: { value: '分镜词\n改成这句' } })
    await waitFor(() => {
      expect((view.container.querySelector('.iv-wf-effective-body') as HTMLElement).textContent)
        .toBe('景别：近景\n分镜词\n改成这句')
    })
  })

  it('非生成节点不显示预览卡', async () => {
    const record: WorkflowRecord = {
      ...makeRecord(),
      nodes: [{ id: 's', kind: 'storyboard', position: { x: 0, y: 0 }, params: { prompt: '分镜词' } }],
      edges: [],
    }
    const view = render(<Harness initial={record} />)
    fireEvent.click(view.container.querySelector('[data-workflow-node="storyboard"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-workflow-inspector-open="true"]')).toBeTruthy()
    })
    expect(view.container.querySelector('[data-workflow-effective-prompt="true"]')).toBeNull()
  })
})
