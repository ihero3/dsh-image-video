/** Prompt library (A-5): CRUD over a sibling JSON file, no schema migration. */
import { describe, expect, it } from 'vitest'
import { mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DEFAULT_PROMPTS, PROMPT_CATEGORIES, PromptLibrary } from '../src/workbench/prompts.ts'

async function library() {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-prompts-'))
  return new PromptLibrary({ directory })
}

describe('PromptLibrary', () => {
  it('starts empty and saves, lists, updates and removes prompts', async () => {
    const lib = await library()
    expect(await lib.list()).toEqual([])

    const created = await lib.save({ name: '雨夜霓虹', text: '雨夜霓虹街头，电影感' })
    expect(created.source).toBe('manual')
    expect(await lib.list()).toHaveLength(1)

    const updated = await lib.save({ id: created.id, name: '雨夜霓虹（改）', text: '雨夜霓虹街头，浅景深' })
    expect(updated.id).toBe(created.id)
    expect(await lib.list()).toHaveLength(1)
    expect((await lib.list())[0]!.name).toBe('雨夜霓虹（改）')

    expect(await lib.remove(updated.id)).toBe(true)
    expect(await lib.list()).toEqual([])
    expect(await lib.remove('prm-nope')).toBe(false)
  })

  it('persists across instances (same file)', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-prompts-'))
    const first = new PromptLibrary({ directory })
    await first.save({ name: '封面', text: '竖版封面，主体偏右' })
    const second = new PromptLibrary({ directory })
    expect(await second.list()).toHaveLength(1)
  })

  it('rejects empty name/text and survives a corrupt file', async () => {
    const lib = await library()
    await expect(lib.save({ name: '  ', text: 'x' })).rejects.toThrow('名称不能为空')
    await expect(lib.save({ name: 'x', text: '  ' })).rejects.toThrow('内容不能为空')

    const { writeFile } = await import('node:fs/promises')
    const directory = await mkdtemp(join(tmpdir(), 'dsh-prompts-'))
    await writeFile(join(directory, 'prompts.json'), '{not json')
    expect(await new PromptLibrary({ directory }).list()).toEqual([])
  })

  it('reads prompts from the legacy outputs-parent file and migrates on the next write', async () => {
    const legacyDir = await mkdtemp(join(tmpdir(), 'dsh-prompts-legacy-'))
    const dataDir = await mkdtemp(join(tmpdir(), 'dsh-prompts-data-'))
    await new PromptLibrary({ directory: legacyDir }).save({ name: '旧提示词', text: 'legacy prompt' })

    const upgraded = new PromptLibrary({ directory: dataDir, legacyDirectory: legacyDir })
    expect(await upgraded.list()).toHaveLength(1)
    await upgraded.save({ name: '新提示词', text: 'migrated prompt' })

    const fresh = new PromptLibrary({ directory: dataDir })
    const names = (await fresh.list()).map(prompt => prompt.name)
    expect(names).toHaveLength(2)
    expect(names).toContain('旧提示词')
    expect(names).toContain('新提示词')
  })

  it('persists the category and keeps old records ungrouped', async () => {
    const lib = await library()
    const created = await lib.save({ name: '推镜', text: '镜头缓慢向前', category: 'camera' })
    expect(created.category).toBe('camera')

    const legacy = await lib.save({ id: 'prm-legacy', name: '老提示词', text: '没有分类字段' })
    expect(legacy.category).toBeUndefined()

    const updated = await lib.save({ id: legacy.id, name: '老提示词', text: '没有分类字段', category: 'shot' })
    expect(updated.category).toBe('shot')
    expect((await lib.list()).find(prompt => prompt.id === created.id)?.category).toBe('camera')
  })

  it('ships ten distinct default prompts for project packages', () => {
    expect(DEFAULT_PROMPTS).toHaveLength(10)
    expect(new Set(DEFAULT_PROMPTS.map(prompt => prompt.id)).size).toBe(10)
    expect(DEFAULT_PROMPTS.every(prompt => prompt.source === 'template' && prompt.text.length > 0)).toBe(true)
    // 分类是下拉筛选的单一口径，默认提示词不能写出列表外的值
    expect(DEFAULT_PROMPTS.every(prompt => PROMPT_CATEGORIES.includes(prompt.category as never))).toBe(true)
  })
})
