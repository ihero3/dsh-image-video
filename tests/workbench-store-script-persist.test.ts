// @vitest-environment jsdom
/**
 * 剧本是**本剧（项目）一份**：剧本文本 / 导入文件按项目存本地草稿，切集不变、切项目各自恢复。
 * 用不同的 owner 对象模拟页面重载（内存 WeakMap 快照随之销毁）。
 *
 * 2026-12-09 之前按剧集 id 存，切到第 1 集就换成那一集的正文，用户看到的「本剧剧本」忽长忽短。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  getWorkbenchField, setWorkbenchField, switchPipelineEpisode, switchPipelineProject,
} from '../src/client/workbench-store.ts'

describe('本剧剧本草稿持久化', () => {
  beforeEach(() => { localStorage.clear() })

  it('重启后剧本文本还在（内存快照丢失也不影响）', () => {
    const before = {}
    setWorkbenchField(before, 'pipelineScript', '雨夜街头，林夏撑伞走来')

    const after = {}
    expect(getWorkbenchField(after, 'pipelineScript')).toBe('雨夜街头，林夏撑伞走来')
  })

  it('切换剧集时本剧剧本不变，重启后仍是同一份', () => {
    // 用户口径：「每次切换集，应该本剧整体剧本不变的」
    const owner = {}
    switchPipelineProject(owner, 'prj-1')
    setWorkbenchField(owner, 'pipelineScript', '悟空 · 古装奇幻短剧 · 10 集 x 2 分钟')
    switchPipelineEpisode(owner, 'ep-1')
    expect(getWorkbenchField(owner, 'pipelineScript')).toBe('悟空 · 古装奇幻短剧 · 10 集 x 2 分钟')
    switchPipelineEpisode(owner, 'ep-2')
    expect(getWorkbenchField(owner, 'pipelineScript')).toBe('悟空 · 古装奇幻短剧 · 10 集 x 2 分钟')

    const reloaded = {}
    switchPipelineProject(reloaded, 'prj-1')
    expect(getWorkbenchField(reloaded, 'pipelineScript')).toBe('悟空 · 古装奇幻短剧 · 10 集 x 2 分钟')
  })

  it('切换项目后各自恢复自己的剧本，不把上一部带过去', () => {
    const owner = {}
    switchPipelineProject(owner, 'prj-1')
    setWorkbenchField(owner, 'pipelineScript', '第一部的剧本')
    switchPipelineProject(owner, 'prj-2')
    expect(getWorkbenchField(owner, 'pipelineScript')).toBe('')
    setWorkbenchField(owner, 'pipelineScript', '第二部的剧本')

    switchPipelineProject(owner, 'prj-1')
    expect(getWorkbenchField(owner, 'pipelineScript')).toBe('第一部的剧本')
    switchPipelineProject(owner, 'prj-2')
    expect(getWorkbenchField(owner, 'pipelineScript')).toBe('第二部的剧本')
  })

  it('用户清空剧本后切集仍是空的，不会被旧内容塞回来', () => {
    const owner = {}
    switchPipelineProject(owner, 'prj-1')
    setWorkbenchField(owner, 'pipelineScript', '原来的本剧剧本')
    setWorkbenchField(owner, 'pipelineScript', '')
    switchPipelineEpisode(owner, 'ep-2')
    expect(getWorkbenchField(owner, 'pipelineScript')).toBe('')
  })

  it('角色卡 / 分区提取设置仍按集隔离', () => {
    const owner = {}
    switchPipelineEpisode(owner, 'ep-1')
    setWorkbenchField(owner, 'roleExtractPrompt', '第 1 集的提取要求')
    switchPipelineEpisode(owner, 'ep-2')
    expect(getWorkbenchField(owner, 'roleExtractPrompt')).toBe('')
    switchPipelineEpisode(owner, 'ep-1')
    expect(getWorkbenchField(owner, 'roleExtractPrompt')).toBe('第 1 集的提取要求')
  })

  it('旧版按集草稿迁移：挑内容最全的一份，旧 key 保留不删', () => {
    localStorage.setItem('image-video:script-draft:ep-1', JSON.stringify({
      pipelineScript: '第 1 集正文', pipelineImportedFiles: [],
    }))
    localStorage.setItem('image-video:script-draft:ep-0', JSON.stringify({
      pipelineScript: '整本剧本：悟空 · 古装奇幻短剧 · 10 集 x 2 分钟', pipelineImportedFiles: [],
    }))
    const owner = {}
    switchPipelineProject(owner, 'prj-1')
    expect(getWorkbenchField(owner, 'pipelineScript')).toBe('整本剧本：悟空 · 古装奇幻短剧 · 10 集 x 2 分钟')
    expect(localStorage.getItem('image-video:script-draft:ep-0')).not.toBeNull()
    expect(localStorage.getItem('image-video:series-draft:prj-1')).not.toBeNull()
  })

  it('项目级草稿已存在时不再被旧草稿覆盖', () => {
    localStorage.setItem('image-video:script-draft:ep-1', JSON.stringify({
      pipelineScript: '旧版按集草稿', pipelineImportedFiles: [],
    }))
    localStorage.setItem('image-video:series-draft:prj-1', JSON.stringify({
      pipelineScript: '新版项目档', pipelineImportedFiles: [],
    }))
    const owner = {}
    switchPipelineProject(owner, 'prj-1')
    expect(getWorkbenchField(owner, 'pipelineScript')).toBe('新版项目档')
  })

  it('导入中断的文件标成失败而不是假装完成', () => {
    const owner = {}
    setWorkbenchField(owner, 'pipelineImportedFiles', [
      { name: 'script.txt', text: '正文', status: 'importing' },
    ])
    const reloaded = {}
    const files = getWorkbenchField(reloaded, 'pipelineImportedFiles')
    expect(files[0]?.status).toBe('failed')
    expect(files[0]?.error).toContain('重新导入')
  })

  it('localStorage 不可用时编辑仍然正常', () => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = () => { throw new Error('quota exceeded') }
    try {
      const owner = {}
      expect(() => setWorkbenchField(owner, 'pipelineScript', '继续写')).not.toThrow()
      expect(getWorkbenchField(owner, 'pipelineScript')).toBe('继续写')
    } finally {
      Storage.prototype.setItem = original
    }
  })
})
