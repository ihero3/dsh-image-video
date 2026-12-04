/**
 * 节点目录（`T4-2` + `R-FLW-2`）。
 *
 * 目录是画布与宿主共用的静态事实：V1 十个节点 + `subtitle`/`render` 本方案实现，
 * `voice-synthesize` 已落地（P0-3，复用 generate_speech），`lip-sync`/`face-swap`
 * 仍须是 `planned`（可见、不可运行、带原因）。
 * 模型名等部署值不得出现在这里（`T2-11`）。
 */
import { describe, expect, it } from 'vitest'
import {
  NODE_CATALOG, WORKFLOW_TEMPLATES, catalogSummary, defaultParams, isRunnable, nodeSpec, portsCompatible,
  validateWorkflow,
  type NodeParamValue, type WorkflowEdge, type WorkflowNode, type WorkflowNodeKind,
} from '../src/workbench/workflow.ts'

const V1: WorkflowNodeKind[] = [
  'creative-input', 'script', 'storyboard', 'asset-reference', 'resource-reference',
  'motion-track', 'image-generate', 'video-generate', 'preview', 'publish-asset',
]

describe('node catalog', () => {
  it('keeps the R-FLW-2 split', () => {
    expect(catalogSummary()).toEqual({ runnable: 13, planned: 2 })
    for (const kind of V1) expect(isRunnable(kind)).toBe(true)
    expect(isRunnable('subtitle')).toBe(true)
    expect(isRunnable('render')).toBe(true)
    // P0-3：语音节点已可执行，参数里带台词/音色/语气/语速（复用语音工具）。
    expect(isRunnable('voice-synthesize')).toBe(true)
    const ids = nodeSpec('voice-synthesize').params.map(field => field.id)
    expect(ids).toEqual(['text', 'voice', 'model', 'instruction', 'speed'])
    for (const kind of ['lip-sync', 'face-swap'] as const) {
      expect(isRunnable(kind)).toBe(false)
      expect(nodeSpec(kind).reasonKey).toBeTruthy()
    }
  })

  it('gives every runnable node at least a label and a port pair', () => {
    for (const spec of NODE_CATALOG) {
      expect(spec.labelKey.startsWith('node')).toBe(true)
      expect(spec.input).toBeTruthy()
      expect(spec.output).toBeTruthy()
      expect(spec.params.length).toBeGreaterThanOrEqual(0)
    }
  })

  it('gives video-generate the D7 reference-video and compare fields', () => {
    const ids = nodeSpec('video-generate').params.map(field => field.id)
    expect(ids).toContain('referenceVideo')
    expect(ids).toContain('compare')
    expect(defaultParams('video-generate')).toMatchObject({ duration: 5, compare: false })
  })

  it('offers exactly the three video resolutions the owner specified', () => {
    const field = nodeSpec('video-generate').params.find(candidate => candidate.id === 'resolution')
    expect(field?.type).toBe('select')
    // 第一项是"模型默认"（空值不发），随后就是 owner 指定的三档
    expect(field?.options?.map(option => option.value)).toEqual(['', '480P', '768P', '2K'])
    expect(field?.default).toBe('')
  })

  it('keeps deployment values out of the catalog', () => {
    const masthead = JSON.stringify(NODE_CATALOG)
    for (const needle of ['threevideo', 'minimax', 'wanx', 'qwen']) expect(masthead).not.toContain(needle)
  })

  it('answers "can these two ports be connected" the same way validation does', () => {
    // 文案 → 分镜 / 图片：文本端口能接
    expect(portsCompatible('script', 'storyboard')).toBe(true)
    expect(portsCompatible('script', 'image-generate')).toBe(true)
    // 图片 → 视频 / 预览：媒体端口能接
    expect(portsCompatible('image-generate', 'video-generate')).toBe(true)
    expect(portsCompatible('image-generate', 'preview')).toBe(true)
    // 图 → 文案：接不上（ComfyUI 也是拖线当刻就拒绝）
    expect(portsCompatible('image-generate', 'script')).toBe(false)
    // 素材能当媒体用（asset 可喂 video 的 media 输入）
    expect(portsCompatible('asset-reference', 'video-generate')).toBe(true)
    // any 端口全收
    expect(portsCompatible('script', 'creative-input')).toBe(true)
    // 以图生图：上游图片/素材能接进 image-generate
    expect(portsCompatible('image-generate', 'image-generate')).toBe(true)
    expect(portsCompatible('asset-reference', 'image-generate')).toBe(true)
    // 但视频产物接不回生图（B1 跨镜回连护栏）：要的是图，不是视频帧
    expect(portsCompatible('video-generate', 'image-generate')).toBe(false)
    // 图片照旧能喂视频的首帧
    expect(portsCompatible('image-generate', 'video-generate')).toBe(true)
  })

  it('every catalog entry declares a library group', () => {
    for (const spec of NODE_CATALOG) {
      expect(['input', 'story', 'generate', 'finish', 'planned']).toContain(spec.group)
    }
  })

  it('rejects an unknown kind loudly', () => {
    expect(() => nodeSpec('nope' as WorkflowNodeKind)).toThrow(/unknown workflow node kind/)
  })
})

/** 造一个节点。 */
function node(id: string, kind: WorkflowNodeKind, params: Record<string, NodeParamValue> = {}): WorkflowNode {
  return { id, kind, position: { x: 0, y: 0 }, params }
}

/** 造一条连线。 */
function edge(source: string, target: string): WorkflowEdge {
  return { id: `${source}->${target}`, source, target }
}

describe('graph validation (T4-3)', () => {
  it('accepts a well-formed chain', () => {
    const result = validateWorkflow(
      [node('a', 'script', { text: '开场白' }), node('b', 'image-generate', { prompt: '一只猫' })],
      [edge('a', 'b')],
    )
    expect(result).toEqual({ ok: true, issues: [] })
  })

  it('flags empty required parameters', () => {
    const result = validateWorkflow([node('a', 'image-generate', { prompt: '' })], [])
    expect(result.issues.map(issue => issue.code)).toContain('missing-required')
    expect(result.issues[0]?.nodeId).toBe('a')
  })

  it('flags port mismatches (resource into text)', () => {
    const result = validateWorkflow(
      [node('a', 'resource-reference', { resourceId: 'res-1' }), node('b', 'script', { text: 'x' })],
      [edge('a', 'b')],
    )
    expect(result.issues.some(issue => issue.code === 'port-mismatch')).toBe(true)
  })

  it('ships templates that instantiate into runnable graphs (R-FLW-7)', () => {
    expect(WORKFLOW_TEMPLATES.length).toBeGreaterThanOrEqual(3)
    for (const template of WORKFLOW_TEMPLATES) {
      expect(template.nodes.length).toBeGreaterThanOrEqual(2)
      const nodes = template.nodes.map((spec, index) => node(`t${index}`, spec.kind, spec.params ?? {}))
      const edges = template.edges.map(([from, to]) => edge(`t${from}`, `t${to}`))
      // 下标必须在范围内
      for (const [from, to] of template.edges) {
        expect(from).toBeGreaterThanOrEqual(0)
        expect(to).toBeLessThan(template.nodes.length)
      }
      // 实例化后必须通过校验（模板要能直接跑）
      expect(validateWorkflow(nodes, edges)).toEqual({ ok: true, issues: [] })
    }
  })

  it('detects a cycle and names the loop', () => {
    const result = validateWorkflow(
      [node('a', 'script', { text: 'x' }), node('b', 'script', { text: 'y' })],
      [edge('a', 'b'), edge('b', 'a')],
    )
    const cycle = result.issues.find(issue => issue.code === 'cycle')
    expect(cycle?.message).toMatch(/a -> b -> a/)
  })

  it('flags self loops and dangling edges', () => {
    const result = validateWorkflow(
      [node('a', 'preview')],
      [edge('a', 'a'), { id: 'ghost', source: 'a', target: 'missing' }],
    )
    const codes = result.issues.map(issue => issue.code)
    expect(codes).toContain('self-loop')
    expect(codes).toContain('dangling-edge')
  })

  it('marks planned nodes as not runnable so nothing can pretend to succeed', () => {
    const result = validateWorkflow([node('a', 'lip-sync')], [])
    expect(result.issues.map(issue => issue.code)).toEqual(['not-runnable'])
    expect(result.ok).toBe(false)
  })
})
