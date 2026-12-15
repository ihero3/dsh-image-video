/**
 * 角色站位 / 角色轨迹：两个新字段要能落库、进最终提示词、进分镜节点提示词。
 */
import { describe, expect, it } from 'vitest'
import {
  composeFinalPrompt, GENERATED_FINAL_PROMPT_LABELS, normalizeShots,
} from '../src/workbench/episodes.ts'
import { composeStoryboardPrompt } from '../src/workbench/storyboard-prompt.ts'

const BASE = {
  id: 'shot-1', order: 1, durationSec: 5,
  imagePrompt: '两人对峙', videoPrompt: '缓慢推近',
  refs: [],
}

describe('角色站位与轨迹', () => {
  it('落库时保留两个新字段', () => {
    const shots = normalizeShots([{ ...BASE, blocking: '白玉堂左侧前景，展昭右侧后景', trajectory: '0-2s 白玉堂走向中央' }])
    expect(shots[0]!.blocking).toBe('白玉堂左侧前景，展昭右侧后景')
    expect(shots[0]!.trajectory).toBe('0-2s 白玉堂走向中央')
  })

  it('最终提示词包含两个字段，空字段不产生空行', () => {
    const full = composeFinalPrompt(
      { ...BASE, blocking: '左前景', trajectory: '走向中央' },
      GENERATED_FINAL_PROMPT_LABELS,
    )
    expect(full).toContain('角色站位：左前景')
    expect(full).toContain('角色轨迹：走向中央')
    const empty = composeFinalPrompt(BASE, GENERATED_FINAL_PROMPT_LABELS)
    expect(empty).not.toContain('角色站位')
    expect(empty).not.toContain('角色轨迹')
  })

  it('分镜节点提示词包含两个字段', () => {
    const text = composeStoryboardPrompt({
      blocking: '左前景', trajectory: '走向中央', prompt: '分镜提示词：对峙',
    })
    expect(text).toContain('角色站位：左前景')
    expect(text).toContain('角色轨迹：走向中央')
  })

  it('老数据没有新字段时行为不变', () => {
    const shots = normalizeShots([BASE])
    expect(shots[0]!.blocking).toBeUndefined()
    expect(shots[0]!.trajectory).toBeUndefined()
  })
})
