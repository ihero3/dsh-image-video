/**
 * 工作流 JSON 导入/导出：往返一致；格式、版本、节点种类、连线端点逐一校验；
 * ComfyUI 原生格式（type/pos/widgets_values）不属于本节点目录，必须明确拒绝。
 */
import { describe, expect, it } from 'vitest'
import { defaultParams, type WorkflowRecord } from '../src/workbench/workflow.ts'
import { parseWorkflowFile, serializeWorkflow, WORKFLOW_FILE_FORMAT } from '../src/client/workflow-io.ts'

const STAMP = '2026-11-09T00:00:00.000Z'

function sample(): WorkflowRecord {
  return {
    schemaVersion: 1, id: 'wfl-1', projectId: 'prj-1', name: '测试流',
    nodes: [
      { id: 'n1', kind: 'script', position: { x: 10, y: 20 }, params: { ...defaultParams('script'), text: '开场' } },
      { id: 'n2', kind: 'preview', position: { x: 300, y: 20 }, params: defaultParams('preview') },
    ],
    edges: [{ id: 'e1', source: 'n1', target: 'n2' }],
    createdAt: STAMP, updatedAt: STAMP,
  }
}

describe('workflow-io', () => {
  it('roundtrip 保留节点、参数、位置与连线', () => {
    const parsed = parseWorkflowFile(serializeWorkflow(sample()))
    expect(parsed.name).toBe('测试流')
    expect(parsed.nodes).toEqual(sample().nodes.map(node => ({
      ...node,
      params: node.kind === 'script' ? { ...defaultParams('script'), text: '开场' } : defaultParams('preview'),
    })))
    expect(parsed.edges).toEqual([{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' }])
  })

  it('接受 links 作为 edges 的兼容字段名', () => {
    const file = JSON.parse(serializeWorkflow(sample())) as Record<string, unknown>
    file['links'] = file['edges']
    delete file['edges']
    expect(parseWorkflowFile(JSON.stringify(file)).edges).toHaveLength(1)
  })

  it('拒绝非 JSON / 非对象 / 其他格式 / 不支持的版本', () => {
    expect(() => parseWorkflowFile('not json')).toThrow('不是合法的 JSON')
    expect(() => parseWorkflowFile('[]')).toThrow('必须是 JSON 对象')
    expect(() => parseWorkflowFile(JSON.stringify({ format: 'other', nodes: [], edges: [] }))).toThrow('不支持的工作流格式')
    expect(() => parseWorkflowFile(JSON.stringify({ format: WORKFLOW_FILE_FORMAT, version: 99, nodes: [], edges: [] })))
      .toThrow('不支持的工作流文件版本')
  })

  it('ComfyUI 节点走适配层，原生格式仍拒绝未知 kind 与悬空连线', () => {
    // ComfyUI UI 格式现在会被适配成外部节点，而不是被拒绝（见 workflow-adapters.test.ts）
    const comfy = parseWorkflowFile(JSON.stringify({
      nodes: [{ id: '1', type: 'KSampler', pos: [0, 0], widgets_values: [20] }], links: [],
    }))
    expect(comfy.report?.format).toBe('comfy-ui')
    expect(comfy.nodes[0]?.kind).toBe('image-generate')

    // 原生格式里凭空写一个不存在的 kind，仍然拒绝
    const native = JSON.parse(serializeWorkflow(sample())) as Record<string, unknown>
    const bogus = native['nodes'] as Record<string, unknown>[]
    bogus[0]!['kind'] = 'not-a-real-kind'
    expect(() => parseWorkflowFile(JSON.stringify(native))).toThrow('unknown workflow node kind')

    const file = JSON.parse(serializeWorkflow(sample())) as Record<string, unknown>
    file['edges'] = [{ id: 'bad', source: 'n1', target: 'missing' }]
    expect(() => parseWorkflowFile(JSON.stringify(file))).toThrow('connect two nodes')
  })

  it('往返保留自定义节点名（空白名回落为未设置）', () => {
    const record: WorkflowRecord = {
      ...sample(),
      nodes: [
        { ...sample().nodes[0]!, label: '开场旁白' },
        { ...sample().nodes[1]!, label: '   ' },
      ],
    }
    const parsed = parseWorkflowFile(serializeWorkflow(record))
    expect(parsed.nodes[0]?.label).toBe('开场旁白')
    expect(parsed.nodes[1]?.label).toBeUndefined()
  })

  it('导出内容带格式标识与版本', () => {
    const file = JSON.parse(serializeWorkflow(sample())) as Record<string, unknown>
    expect(file['format']).toBe(WORKFLOW_FILE_FORMAT)
    expect(file['version']).toBe(1)
    expect(file['exportedAt']).toBeTypeOf('string')
  })
})
