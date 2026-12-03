/**
 * Prompt library (A-5).
 *
 * Stores reusable prompt entries next to the workbench data (a small JSON file),
 * so the feature ships without a schema migration: the project document keeps
 * its v4 shape and only gains a sibling file.
 *
 * @module dsh-image-video/workbench/prompts
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** 提示词分类（列表筛选与打包默认值都按这套口径）。 */
export const PROMPT_CATEGORIES = [
  'general', 'character', 'scene', 'shot', 'camera', 'dialogue', 'sound', 'style', 'other',
] as const
export type PromptCategory = typeof PROMPT_CATEGORIES[number]

/** 未指定分类时的落点。 */
export const DEFAULT_PROMPT_CATEGORY: PromptCategory = 'general'

/** One saved prompt. */
export interface PromptRecord {
  readonly id: string
  /** Short label shown in the UI. */
  readonly name: string
  /** Prompt text (editable). */
  readonly text: string
  /** 单值分类；老数据缺字段时按「通用」展示。 */
  readonly category?: string
  /** Where it came from: manual entry, image extraction, or a template. */
  readonly source: 'manual' | 'extract' | 'template'
  /** Optional structure captured by extraction (style/subject/material/detail). */
  readonly fields?: Readonly<Record<string, string>>
  /** 归属剧集；缺省为全局提示词（旧工坊留下的记录保持全局）。 */
  readonly projectId?: string
  /** 归属集：本集提示词库按它过滤。 */
  readonly episodeId?: string
  readonly createdAt: string
  readonly updatedAt: string
}

/** File format of the prompt library. */
interface PromptFile {
  readonly version: 1
  readonly prompts: PromptRecord[]
}

/** Bounded library size — prompts are small, but keep the file sane. */
const MAX_PROMPTS = 500

const DEFAULT_STAMP = '2026-12-02T00:00:00.000Z'

/**
 * 项目包默认携带的 10 条提示词（2026-12-02）。
 *
 * 不写进运行中的提示词库：用户没存过提示词时界面仍然干净，导出包里才会补上，
 * 导入新项目后这 10 条就真的落库、可改可删。固定 id 保证重复导入不会堆出副本。
 */
export const DEFAULT_PROMPTS: readonly PromptRecord[] = [
  { id: 'prm-default-cinematic-street', name: '电影感街拍', category: 'general', text: '夜间街道，霓虹反射在湿润地面，浅景深，35mm 电影镜头，柔和胶片颗粒', source: 'template', createdAt: DEFAULT_STAMP, updatedAt: DEFAULT_STAMP },
  { id: 'prm-default-product-clean', name: '干净产品图', category: 'general', text: '纯色背景，柔和棚拍布光，主体居中，保留产品细节与材质，商业摄影', source: 'template', createdAt: DEFAULT_STAMP, updatedAt: DEFAULT_STAMP },
  { id: 'prm-default-character-sheet', name: '角色定妆照', category: 'character', text: '同一角色的正面、侧面、背面三视图，中性表情，统一服装与配色，清晰线稿', source: 'template', createdAt: DEFAULT_STAMP, updatedAt: DEFAULT_STAMP },
  { id: 'prm-default-character-closeup', name: '角色近景表情', category: 'character', text: '角色近景，眼神有故事，自然皮肤质感，背景虚化，电影级布光', source: 'template', createdAt: DEFAULT_STAMP, updatedAt: DEFAULT_STAMP },
  { id: 'prm-default-rainy-scene', name: '雨夜街道场景', category: 'scene', text: '雨夜老街，暖色橱窗与冷色街灯对比，地面倒影，轻度雾气，写实风格', source: 'template', createdAt: DEFAULT_STAMP, updatedAt: DEFAULT_STAMP },
  { id: 'prm-default-interior-scene', name: '室内氛围场景', category: 'scene', text: '靠窗室内，午后侧光穿过百叶窗，空气中有微尘，安静克制的构图', source: 'template', createdAt: DEFAULT_STAMP, updatedAt: DEFAULT_STAMP },
  { id: 'prm-default-slow-push', name: '缓慢推镜', category: 'camera', text: '镜头缓慢向前推进，主体始终保持清晰，背景逐渐压缩，节奏平稳', source: 'template', createdAt: DEFAULT_STAMP, updatedAt: DEFAULT_STAMP },
  { id: 'prm-default-dialogue', name: '对白字幕', category: 'dialogue', text: '角色对白自然口语化，字幕简洁居中，语气与画面情绪一致', source: 'template', createdAt: DEFAULT_STAMP, updatedAt: DEFAULT_STAMP },
  { id: 'prm-default-ambience', name: '环境音氛围', category: 'sound', text: '轻微环境底噪，远处人声与脚步，音量低于对白，转场处平滑淡入淡出', source: 'template', createdAt: DEFAULT_STAMP, updatedAt: DEFAULT_STAMP },
  { id: 'prm-default-illustration', name: '插画风格封面', category: 'style', text: '手绘插画质感，柔和纸张纹理，低饱和配色，竖版构图，主体偏右留出标题空间', source: 'template', createdAt: DEFAULT_STAMP, updatedAt: DEFAULT_STAMP },
]

/**
 * Prompt library backed by a JSON file.
 */
export class PromptLibrary {
  readonly #file: string
  /** 旧版把 prompts.json 放在 outputs 的父目录；升级后只读一次并写到新位置。 */
  readonly #legacyFile: string | undefined
  readonly #now: () => Date

  /**
   * @param options - `directory` is the workbench data dir; `now` is injectable for tests.
   */
  constructor(options: { directory: string; legacyDirectory?: string; now?: () => Date }) {
    this.#file = join(options.directory, 'prompts.json')
    this.#legacyFile = options.legacyDirectory === undefined
      ? undefined
      : join(options.legacyDirectory, 'prompts.json')
    this.#now = options.now ?? (() => new Date())
  }

  /**
   * Read the library (missing/corrupt file reads as empty).
   * @param filter - `episodeId` 只要本集提示词；`projectId` 只要该剧集的提示词；缺省返回全部。
   * @returns 提示词（新的在前）。
   */
  async list(filter: { readonly projectId?: string; readonly episodeId?: string } = {}): Promise<PromptRecord[]> {
    return (await this.#readAll())
      .filter(entry => filter.episodeId === undefined || entry.episodeId === filter.episodeId)
      .filter(entry => filter.projectId === undefined || entry.projectId === filter.projectId)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  }

  async #readAll(): Promise<PromptRecord[]> {
    const current = await this.#readFile(this.#file)
    if (current !== undefined) return current
    // 只读迁移：老文件保留在原处，第一次保存/删除时才写进新目录。
    return this.#legacyFile === undefined ? [] : await this.#readFile(this.#legacyFile) ?? []
  }

  async #readFile(file: string): Promise<PromptRecord[] | undefined> {
    try {
      const raw = await readFile(file, 'utf8')
      const parsed = JSON.parse(raw) as Partial<PromptFile>
      if (!Array.isArray(parsed.prompts)) return undefined
      return parsed.prompts.filter((entry): entry is PromptRecord =>
        typeof entry === 'object' && entry !== null
        && typeof (entry as PromptRecord).id === 'string'
        && typeof (entry as PromptRecord).name === 'string'
        && typeof (entry as PromptRecord).text === 'string')
    } catch {
      return undefined
    }
  }

  /** Insert or update one prompt; `id` is generated when omitted. */
  async save(input: {
    id?: string
    name: string
    text: string
    category?: string
    source?: PromptRecord['source']
    fields?: Readonly<Record<string, string>>
    projectId?: string
    episodeId?: string
  }): Promise<PromptRecord> {
    const prompts = await this.#readAll()
    const name = input.name.trim()
    const text = input.text.trim()
    if (name === '') throw new Error('提示词名称不能为空')
    if (text === '') throw new Error('提示词内容不能为空')
    const stamp = this.#now().toISOString()
    const existing = input.id === undefined ? undefined : prompts.find(entry => entry.id === input.id)
    const category = input.category ?? existing?.category
    const record: PromptRecord = {
      id: existing?.id ?? input.id ?? `prm-${stamp.replace(/[-:.TZ]/gu, '')}-${String(Math.random()).slice(2, 8)}`,
      name,
      text,
      ...category === undefined ? {} : { category },
      source: input.source ?? existing?.source ?? 'manual',
      ...input.fields === undefined ? (existing?.fields === undefined ? {} : { fields: existing.fields }) : { fields: input.fields },
      ...(input.projectId ?? existing?.projectId) === undefined
        ? {}
        : { projectId: input.projectId ?? existing?.projectId },
      ...(input.episodeId ?? existing?.episodeId) === undefined
        ? {}
        : { episodeId: input.episodeId ?? existing?.episodeId },
      createdAt: existing?.createdAt ?? stamp,
      updatedAt: stamp,
    }
    const next = [...prompts.filter(entry => entry.id !== record.id), record]
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .slice(0, MAX_PROMPTS)
    await this.#write(next)
    return record
  }

  /** Remove one prompt; returns whether it existed. */
  async remove(id: string): Promise<boolean> {
    const prompts = await this.#readAll()
    const next = prompts.filter(entry => entry.id !== id)
    if (next.length === prompts.length) return false
    await this.#write(next)
    return true
  }

  async #write(prompts: readonly PromptRecord[]): Promise<void> {
    await mkdir(dirname(this.#file), { recursive: true })
    const payload: PromptFile = { version: 1, prompts: [...prompts] }
    await writeFile(this.#file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  }
}
