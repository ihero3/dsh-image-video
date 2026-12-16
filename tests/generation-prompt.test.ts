/**
 * N-05：生成节点「最终提示词」同源纯函数。
 *
 * 钉住画布预览与 runner 执行共用同一份文本：storyboard 合成前置、副本逐行去重、
 * 文本节点并入、空字段跳过。这里变了，预览和执行一起变——不允许两套口径。
 */
import { describe, expect, it } from 'vitest'
import {
  composeGenerationPrompt, composeStoryboardPrompt, composeUpstreamPrompt,
  type PromptGraph,
} from '../src/workbench/storyboard-prompt.ts'

function graph(
  nodes: readonly { id: string; kind: string; params: Record<string, string | number | boolean> }[],
  edges: readonly [string, string][],
): PromptGraph {
  return { nodes, edges: edges.map(([source, target]) => ({ source, target })) }
}

describe('composeStoryboardPrompt（分镜节点自身结果）', () => {
  it('按固定字段顺序合成，空字段整行略过，幂等', () => {
    const params = { shotSize: '近景', lighting: '夜', prompt: '林夏走进雨夜', dialogue: '' }
    const once = composeStoryboardPrompt(params)
    expect(once).toBe('景别：近景\n光照氛围：夜\n林夏走进雨夜')
    // prompt 字段原样追加，不套「提示词：」前缀
    expect(once).not.toContain('提示词：')
    expect(composeStoryboardPrompt(params)).toBe(once)
  })
})

describe('composeUpstreamPrompt（上游文本，执行口径）', () => {
  it('按入边顺序取直接上游：storyboard 取合成结果、文本节点取 text/brief，其它跳过', () => {
    const g = graph([
      { id: 's', kind: 'storyboard', params: { shotSize: '特写', prompt: '分镜词' } },
      { id: 'sc', kind: 'script', params: { text: '剧本词' } },
      { id: 'brief', kind: 'creative-input', params: { brief: '创意词' } },
      { id: 'img', kind: 'image-generate', params: { outputPath: 'x.png' } },
      { id: 'i', kind: 'image-generate', params: { prompt: '本镜' } },
    ], [['s', 'i'], ['sc', 'i'], ['brief', 'i'], ['img', 'i']])
    expect(composeUpstreamPrompt('i', g)).toBe('景别：特写\n分镜词\n剧本词\n创意词')
  })

  it('视频节点当上游时带上它的全部结构化属性，不只 prompt 一个字段', () => {
    // 「所有属性都要送入 AI」：直连视频节点时，景别/光照/运镜这些曾全被丢掉
    const g = graph([
      { id: 'v', kind: 'video-generate', params: { prompt: '推镜', shotSize: '特写', lighting: '夜', camera: '推' } },
      { id: 'v2', kind: 'video-generate', params: { prompt: '本镜' } },
    ], [['v', 'v2']])
    expect(composeUpstreamPrompt('v2', g)).toBe('景别：特写\n光照氛围：夜\n运镜：推\n推镜')
  })

  it('引用节点带上可读的文字描述，图片本身仍由执行器当首帧送', () => {
    const g = graph([
      { id: 'r', kind: 'resource-reference', params: { resourceId: 'res-1', resourceName: '林夏', resourceDescription: '短发，黑色风衣' } },
      { id: 'a', kind: 'asset-reference', params: { assetId: 'ast-1', assetName: '雨夜街头参考' } },
      { id: 'v', kind: 'video-generate', params: { prompt: '走进雨里' } },
    ], [['r', 'v'], ['a', 'v']])
    expect(composeUpstreamPrompt('v', g)).toBe('资源引用：林夏\n资源设定：短发，黑色风衣\n素材引用：雨夜街头参考')
  })

  it('引用节点没填名字时不编造文字', () => {
    const g = graph([
      { id: 'a', kind: 'asset-reference', params: { assetId: 'ast-1' } },
      { id: 'v', kind: 'video-generate', params: {} },
    ], [['a', 'v']])
    expect(composeUpstreamPrompt('v', g)).toBe('')
  })

  it('非直接上游（两级之外）不并入', () => {
    const g = graph([
      { id: 's', kind: 'storyboard', params: { prompt: '根分镜' } },
      { id: 'mid', kind: 'image-generate', params: {} },
      { id: 'i', kind: 'image-generate', params: {} },
    ], [['s', 'mid'], ['mid', 'i']])
    expect(composeUpstreamPrompt('i', g)).toBe('')
  })
})

describe('composeGenerationPrompt（送模型的最终文本）', () => {
  it('上游分镜合成在前，节点补充词逐行去重后追加', () => {
    const g = graph([
      { id: 's', kind: 'storyboard', params: { shotSize: '近景', prompt: '分镜词' } },
      // 同步副本带了两行：一行与上游重合、一行是用户额外补的
      { id: 'i', kind: 'image-generate', params: { prompt: '分镜词\n额外补一句' } },
    ], [['s', 'i']])
    expect(composeGenerationPrompt('i', g.nodes[1]!.params, g)).toBe('景别：近景\n分镜词\n额外补一句')
  })

  it('无 storyboard 上游时不去重，本节点词整段 trim 后原样使用', () => {
    const g = graph([
      { id: 'sc', kind: 'script', params: { text: '剧本词' } },
      { id: 'i', kind: 'image-generate', params: { prompt: '  剧本词  ' } },
    ], [['sc', 'i']])
    // 没有 storyboard → own.trim()，与上游重合的「剧本词」仍保留（执行同口径）
    expect(composeGenerationPrompt('i', g.nodes[1]!.params, g)).toBe('剧本词\n剧本词')
  })

  it('旧图 finalPrompt 优先于 prompt，空文本不产生占位', () => {
    const g = graph([{ id: 'i', kind: 'video-generate', params: { finalPrompt: '旧最终词', prompt: '新词' } }], [])
    expect(composeGenerationPrompt('i', g.nodes[0]!.params, g)).toBe('旧最终词')
    const empty = graph([{ id: 'v', kind: 'video-generate', params: {} }], [])
    expect(composeGenerationPrompt('v', empty.nodes[0]!.params, empty)).toBe('')
  })

  it('storyboard 节点自身不套用生成节点合成（它在画布上展示的是自身结果）', () => {
    const g = graph([{ id: 's', kind: 'storyboard', params: { prompt: '只是分镜' } }], [])
    // 分镜节点的卡片展示用 composeStoryboardPrompt；composeGenerationPrompt 只服务 image/video
    expect(composeStoryboardPrompt(g.nodes[0]!.params)).toBe('只是分镜')
  })
})
