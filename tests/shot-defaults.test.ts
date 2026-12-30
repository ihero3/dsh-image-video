/**
 * 分镜默认值的单一真源（`F-19` / `F-21`）。
 *
 * 起因：主机端 `episodes/generate` / `episodes/split` 早就预填了 refs 与逐秒帧，
 * 但客户端三条新建分镜路径（生成分镜脚本 / 规则分段 / 手动加镜头）只写 `refs: []` 且不带 frames，
 * 于是界面上出现「2/2 与 0/5 并存」。这里收口成一套规则，两边共用。
 *
 * 三条不变量：无歧义才自动引用、手改帧与已有帧不被覆盖、无变化返回原对象（幂等不落库）。
 */
import { describe, expect, it } from 'vitest'
import {
  fillShotDefaults,
  fillStoryboardFrames,
  prepareShotDefaults,
  resizeShotFrames,
  shotDefaultText,
} from '../src/workbench/shot-defaults.ts'
import {
  MAX_SEGMENT_PROMPT_LENGTH,
  normalizeShotFrames,
  withShotFieldFallback,
} from '../src/workbench/episodes.ts'
import type { ShotRecord, StoryboardRecord } from '../src/workbench/episodes.ts'
import type { ResourceRecord } from '../src/workbench/records.ts'

function resource(id: string, name: string, kind: ResourceRecord['kind'], note?: string): ResourceRecord {
  return {
    schemaVersion: 1,
    id,
    projectId: 'project-1',
    kind,
    name,
    ...note === undefined ? {} : { note },
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  }
}

function shot(patch: Partial<ShotRecord> = {}): ShotRecord {
  return {
    id: 'shot-1',
    order: 1,
    durationSec: 3,
    imagePrompt: '林夏在天台撑伞',
    videoPrompt: '雨点打伞面',
    refs: [],
    ...patch,
  }
}

describe('超长画面提示词不再让整镜落库失败', () => {
  it('规则逐秒帧每帧不超过 800 字，normalizeShotFrames 可直接通过', () => {
    const long = '林夏在雨夜天台撑伞，霓虹倒影在水里。'.repeat(80)
    const defaults = prepareShotDefaults(long, [], 5)
    expect(defaults.frames.length).toBeGreaterThan(0)
    for (const frame of defaults.frames) expect(frame.framePrompt.length).toBeLessThanOrEqual(800)
    expect(() => normalizeShotFrames(defaults.frames, 5)).not.toThrow()
  })

  it('30 秒满帧时自动合成的最终提示词也不会超过 20000 字上限', () => {
    const frames = Array.from({ length: 30 }, (_, index) => ({
      second: index + 1,
      framePrompt: '长'.repeat(800),
    }))
    const next = withShotFieldFallback(shot({ durationSec: 30, frames }))
    expect(next.finalPrompt!.length).toBeLessThanOrEqual(MAX_SEGMENT_PROMPT_LENGTH)
  })
})

function storyboard(shots: readonly ShotRecord[]): StoryboardRecord {
  return {
    schemaVersion: 1,
    id: 'board-1',
    episodeId: 'episode-1',
    segmentId: 'seg-1',
    shots,
    updatedAt: '2026-12-09T00:00:00.000Z',
  }
}

describe('shotDefaultText', () => {
  it('把两段提示词拼成匹配资源名用的文本', () => {
    expect(shotDefaultText({ imagePrompt: '林夏', videoPrompt: '撑伞' })).toBe('林夏 撑伞')
    expect(shotDefaultText({ imagePrompt: '', videoPrompt: '' })).toBe(' ')
  })
})

describe('prepareShotDefaults', () => {
  it('命中无歧义资源时预填 refs，并按真实画面句拆出逐秒帧（不填占位）', () => {
    const resources = [resource('res-role', '林夏', 'role'), resource('res-scene', '天台', 'scene')]
    const result = prepareShotDefaults('林夏在天台撑伞', resources, 3)
    expect(result.refs.map(ref => ref.id)).toEqual(['res-role', 'res-scene'])
    expect(result.refs.map(ref => ref.order)).toEqual([1, 2])
    // 一句画面只出一条真实帧，不填「延续上一秒」占位；不足秒数由落库阶段 AI 按秒补齐
    expect(result.frames).toHaveLength(1)
    expect(result.frames[0]?.framePrompt).toContain('林夏')
  })

  it('多句画面按句拆帧、不超镜头秒数', () => {
    const result = prepareShotDefaults('林夏在天台撑伞。雨点打湿肩头。远处霓虹亮起。', [], 2)
    expect(result.frames).toHaveLength(2)
    expect(result.frames.map(frame => frame.framePrompt).join(' ')).toContain('远处霓虹亮起')
  })

  it('同名冲突不自动挑，refs 留空但帧照拆', () => {
    // 两个同名角色：交用户手选，绝不猜一个
    const resources = [resource('res-a', '林夏', 'role'), resource('res-b', '林夏', 'role')]
    const result = prepareShotDefaults('林夏走来', resources, 2)
    expect(result.refs).toEqual([])
    expect(result.frames).toHaveLength(1)
  })

  it('没有画面提示词时不硬编帧', () => {
    expect(prepareShotDefaults('   ', [], 3).frames).toEqual([])
  })
})

describe('fillShotDefaults', () => {
  it('追加引用并补帧；不改动调用方传入的镜头对象', () => {
    const resources = [resource('res-role', '林夏', 'role')]
    const before = shot()
    const after = fillShotDefaults(before, resources)
    expect(before.refs).toEqual([])
    expect(before.frames).toBeUndefined()
    expect(after.refs.map(ref => ref.id)).toEqual(['res-role'])
    expect(after.frames).toHaveLength(1)
    expect(after.framesSource).toBe('rule')
  })

  it('已有逐秒帧时不覆盖（含手改帧）', () => {
    const manual = [{ second: 1, framePrompt: '我自己写的第 1 秒', manualEdited: true }]
    const after = fillShotDefaults(shot({ frames: manual, framesSource: 'manual' }), [])
    expect(after.frames).toEqual(manual)
    expect(after.framesSource).toBe('manual')
  })

  it('已有引用不重复写入', () => {
    const resources = [resource('res-role', '林夏', 'role')]
    const existing = [{ kind: 'resource' as const, id: 'res-role', order: 1 }]
    const after = fillShotDefaults(shot({ refs: existing }), resources)
    expect(after.refs).toEqual(existing)
  })

  it('没有任何变化时返回原对象，避免无谓落库', () => {
    const withFrames = shot({
      frames: [{ second: 1, framePrompt: '一秒' }, { second: 2, framePrompt: '二秒' }, { second: 3, framePrompt: '三秒' }],
      framesSource: 'rule',
    })
    expect(fillShotDefaults(withFrames, [])).toBe(withFrames)
  })
})

describe('resizeShotFrames', () => {
  it('时长缩短后丢掉越界秒数并重算最终提示词', () => {
    // 宿主 normalizeShotFrames 要求 second 落在 1..durationSec，越界会直接拒收成「保存失败」
    const before = shot({
      durationSec: 2,
      frames: [
        { second: 1, framePrompt: '一秒' },
        { second: 2, framePrompt: '二秒' },
        { second: 3, framePrompt: '三秒' },
      ],
      framesSource: 'rule',
    })
    const after = resizeShotFrames(before)
    expect(after.frames?.map(frame => frame.second)).toEqual([1, 2])
    expect(after.finalPrompt).not.toBe(before.finalPrompt)
  })

  it('手改帧只要还在新时长内就保留', () => {
    const after = resizeShotFrames(shot({
      durationSec: 2,
      frames: [
        { second: 1, framePrompt: '手写的', manualEdited: true },
        { second: 4, framePrompt: '越界的' },
      ],
      framesSource: 'manual',
    }))
    expect(after.frames).toEqual([{ second: 1, framePrompt: '手写的', manualEdited: true }])
    expect(after.framesSource).toBe('manual')
  })

  it('没有帧、或帧全在范围内时返回原对象', () => {
    const bare = shot()
    expect(resizeShotFrames(bare)).toBe(bare)
    const fits = shot({ durationSec: 3, frames: [{ second: 1, framePrompt: '一' }] })
    expect(resizeShotFrames(fits)).toBe(fits)
  })
})

describe('fillStoryboardFrames', () => {
  it('只给没有帧的镜头补规则帧，不动 refs', () => {
    // 用户手删过的引用不该被「打开时补齐」偷偷加回来
    const resources = [resource('res-role', '林夏', 'role')]
    const filled = fillStoryboardFrames([storyboard([shot()])], resources)
    expect(filled.changed).toBe(true)
    expect(filled.storyboards[0]?.shots[0]?.frames).toHaveLength(1)
    expect(filled.storyboards[0]?.shots[0]?.refs).toEqual([])
  })

  it('已有帧的镜头原样返回，整体无变化时 changed 为 false', () => {
    const board = storyboard([shot({ frames: [{ second: 1, framePrompt: '一秒' }], framesSource: 'manual' })])
    const filled = fillStoryboardFrames([board], [])
    expect(filled.changed).toBe(false)
    expect(filled.storyboards[0]).toBe(board)
  })

  it('混合分镜表里只替换真正补了帧的那一张', () => {
    const untouched = storyboard([shot({ id: 'shot-ok', frames: [{ second: 1, framePrompt: '有帧' }] })])
    const pending = { ...storyboard([shot({ id: 'shot-empty' })]), id: 'board-2' }
    const filled = fillStoryboardFrames([untouched, pending], [])
    expect(filled.storyboards[0]).toBe(untouched)
    expect(filled.storyboards[1]).not.toBe(pending)
    expect(filled.storyboards[1]?.shots[0]?.frames).toHaveLength(1)
  })

  it('空分镜表不报错也不声称有变化', () => {
    const filled = fillStoryboardFrames([], [])
    expect(filled.changed).toBe(false)
    expect(filled.storyboards).toEqual([])
  })

  it('只补帧、不重算 finalPrompt：这是视图层兜底，不是提示词生成入口', () => {
    // D4 复核：单镜生成读 imagePrompt/videoPrompt，工作流同步读 finalPrompt；
    // 补帧不碰 finalPrompt，所以「补帧只在内存里」不会让下游拿到半截提示词。
    const original = shot({ finalPrompt: '用户手改过的最终提示词' })
    const filled = fillStoryboardFrames([storyboard([original])], [])
    expect(filled.storyboards[0]?.shots[0]?.frames).toHaveLength(1)
    expect(filled.storyboards[0]?.shots[0]?.finalPrompt).toBe('用户手改过的最终提示词')
  })
})
