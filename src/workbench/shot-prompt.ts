/**
 * `P1-4` 资源描述拼词：把分镜引用到的资源描述并进生成提示词。
 *
 * 背景：引用到参考图那条链（`shot-refs.ts`）已经接通，但提示词仍以用户填的
 * `imagePrompt` 为准——模型只收到「林夏走进雨夜街道」，不知道「林夏」是谁、
 * 长什么样。资源卡上的名称/备注（外观、性格、用法）一直躺在项目里没进请求。
 *
 * 为什么不放进 `shot-refs.ts`：那个模块只产出图片路径，且刻意不碰提示词；
 * 为什么不改用 `media/compose`：它会按资源 id 拼图拼词，但**不写任务账本、
 * 不带 `shotId`**，换过去会丢掉 `P0-4` 的 take 登记与取消能力。所以这里只借
 * `compose.ts` 的拼词纯函数（`buildComposePrompt`，与 `media/compose` 同一套
 * 措辞），产出的文本仍走 `media/generate`——账本、队列、`shotId` 一个不动。
 *
 * 口径：
 * - **只描述资源**：素材没有语义名（只有文件路径/字节数），按文件名猜描述
 *   误报率高，`P1-4` 早就定过「素材建议不做」，这里同样不碰；
 * - **按引用顺序、按资源 id 去重**：首条引用最重要，同一资源挂多次只描述一次；
 * - **不编**：引用失效的资源、素材引用都记进 `skipped`，由界面点名，不静默丢；
 * - **不用时逐字节等于原提示词**：没有资源引用时结果就是入参本身，老镜头不受影响。
 *
 * @module dsh-image-video/workbench/shot-prompt
 */
import type { SegmentRef } from './episodes.ts'
import type { ResourceRecord } from './records.ts'
import { buildComposePrompt, type ComposeSubject } from './compose.ts'

/** 一条没能变成资源描述的引用。 */
export interface PromptSubjectSkip {
  readonly kind: SegmentRef['kind']
  readonly id: string
  readonly reason: 'missing' | 'asset'
}

/** 拼词结果：最终提示词、真正拼进去的主体、被跳过的引用。 */
export interface ComposedShotPrompt {
  readonly prompt: string
  readonly subjects: readonly ComposeSubject[]
  readonly skipped: readonly PromptSubjectSkip[]
}

/**
 * 把分镜引用到的资源描述拼进提示词。
 *
 * @param input.prompt - 用户填写的提示词（调用方已 trim；无主体时原样返回）。
 * @param input.refs - 该分镜的引用，`order` 决定描述顺序。
 * @param input.resources - 项目资源，用于还原资源名/备注。
 * @returns 最终提示词与可回退的主体清单、跳过原因。
 */
export function composeShotPrompt(input: {
  readonly prompt: string
  readonly refs: readonly SegmentRef[]
  readonly resources: readonly ResourceRecord[]
}): ComposedShotPrompt {
  const byId = new Map(input.resources.map(resource => [resource.id, resource]))
  const subjects: ComposeSubject[] = []
  const skipped: PromptSubjectSkip[] = []
  const seen = new Set<string>()

  // 稳定排序：`order` 相同的保持原数组顺序（与 `resolveRefImages` 同一口径）
  const ordered = input.refs
    .map((ref, index) => ({ ref, index }))
    .sort((left, right) => left.ref.order - right.ref.order || left.index - right.index)

  for (const { ref } of ordered) {
    if (ref.kind === 'asset') {
      skipped.push({ kind: 'asset', id: ref.id, reason: 'asset' })
      continue
    }
    const resource = byId.get(ref.id)
    if (resource === undefined) {
      skipped.push({ kind: 'resource', id: ref.id, reason: 'missing' })
      continue
    }
    if (seen.has(resource.id)) continue
    seen.add(resource.id)
    subjects.push({
      kind: resource.kind,
      name: resource.name,
      ...resource.note === undefined || resource.note.trim() === '' ? {} : { note: resource.note },
    })
  }

  if (subjects.length === 0) return { prompt: input.prompt, subjects, skipped }
  return { prompt: buildComposePrompt({ prompt: input.prompt, subjects }), subjects, skipped }
}
