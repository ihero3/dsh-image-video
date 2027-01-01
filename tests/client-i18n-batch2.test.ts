/**
 * R5 第二批英文文案收口：非 React 层的错误文案按语言输出，
 * 并让草稿恢复的中断提示能经 clientErrorKey 翻译成对应语言。
 *
 * 口径：默认不传 t 时保持中文（保证纯函数既有调用与测试零变化），
 * UI 传入当前语言的 t 后输出对应语言；zh 文案与原文一字不差。
 */
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { clientErrorKey } from '../src/client/client-error-locale.ts'
import { en, zh } from '../src/client/locales.ts'
import { getWorkbenchField, setWorkbenchField } from '../src/client/workbench-store.ts'
import { parseWorkflowFile, WORKFLOW_FILE_FORMAT } from '../src/client/workflow-io.ts'

describe('客户端错误文案按语言输出（R5 第二批）', () => {
  beforeEach(() => { localStorage.clear() })

  it('workflow-io 默认中文与原文一致，传入 en 输出英文', () => {
    const native = JSON.stringify({ format: WORKFLOW_FILE_FORMAT })
    expect(() => parseWorkflowFile('not json')).toThrow('不是合法的 JSON 文件')
    expect(() => parseWorkflowFile('not json', key => en[key])).toThrow(en.workflowInvalidJson)
    expect(() => parseWorkflowFile('[]')).toThrow('工作流文件必须是 JSON 对象')
    expect(() => parseWorkflowFile('[]', key => en[key])).toThrow(en.workflowMustBeObject)
    expect(() => parseWorkflowFile(native)).toThrow('工作流文件需要 nodes 与 edges 数组')
    expect(() => parseWorkflowFile(native, key => en[key])).toThrow(en.workflowNeedsNodesEdges)
    const versioned = JSON.stringify({ format: WORKFLOW_FILE_FORMAT, version: 99 })
    expect(() => parseWorkflowFile(versioned)).toThrow('不支持的工作流文件版本：99')
    expect(() => parseWorkflowFile(versioned, key => en[key]))
      .toThrow(en.workflowUnsupportedVersion.replace('{version}', '99'))
  })

  it('草稿恢复的中断提示带稳定错误码并可双语显示', () => {
    const owner = {}
    setWorkbenchField(owner, 'pipelineImportedFiles', [
      { name: 'script.txt', text: '正文', status: 'importing' },
    ])
    const reloaded = {}
    const file = getWorkbenchField(reloaded, 'pipelineImportedFiles')[0]
    expect(file?.status).toBe('failed')
    expect(file?.error).toBe(zh.draftImportInterrupted)
    const key = clientErrorKey(file)
    expect(key).toBe('draftImportInterrupted')
    expect(en[key!]).toBe('Import was interrupted — please import again')
    expect(zh[key!]).toBe('导入中断，请重新导入')
  })

  it('新增 key 的 zh/en 占位符集合完全一致', () => {
    const keys = [
      'timelineDefaultName', 'workflowDefaultName', 'workflowEpisodeDefaultName',
      'publishExitsNeedSignIn', 'workflowInvalidJson', 'workflowMustBeObject',
      'workflowUnsupportedVersion', 'workflowNeedsNodesEdges', 'pipelineFallbackShot',
      'pipelineDeliverName', 'voiceLongTaskTimeout', 'voiceTaskStatus',
      'voiceSampleReadFailed', 'draftImportInterrupted', 'skillPackDefaultName',
    ] as const
    for (const key of keys) {
      const placeholders = (text: string): string[] =>
        [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort()
      expect(placeholders(en[key])).toEqual(placeholders(zh[key]))
    }
  })
})
