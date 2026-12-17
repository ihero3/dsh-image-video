// @vitest-environment node
/**
 * 分镜结构化字段（景别 / 光照 / 对白 / 音效 / 运镜 / 最终提示词）。
 *
 * 钉住两条口径：老数据没有这些字段时形状不变；合成是纯字符串拼接、可重复执行。
 */
import { describe, expect, it } from 'vitest'
import {
  composeFinalPrompt, normalizeShots, withGeneratedFinalPrompt, withShotFieldFallback,
  type FinalPromptLabels,
} from '../src/workbench/episodes.ts'

const labels: FinalPromptLabels = {
  shotSize: '景别', lighting: '光照氛围', dialogue: '对白/旁白', sound: '音效',
  camera: '运镜', blocking: '角色站位', trajectory: '角色轨迹',
  imagePrompt: '画面提示词', videoPrompt: '视频提示词',
}

const baseShot = {
  id: 'shot-1', order: 1, durationSec: 5,
  imagePrompt: '雨夜街头，主角回头', videoPrompt: '缓慢推镜',
  refs: [],
}

describe('分镜结构化字段', () => {
  it('老镜头没有新字段时原样保留，不塞空字符串', () => {
    const [shot] = normalizeShots([baseShot])
    expect(shot).toEqual(baseShot)
  })

  it('落库保留新字段并去空白', () => {
    const [shot] = normalizeShots([{
      ...baseShot,
      shotSize: '  中景  ', lighting: '冷蓝月光', dialogue: '“走吧”',
      sound: '雨声', camera: '跟拍', finalPrompt: '合成结果',
    }])
    expect(shot?.shotSize).toBe('中景')
    expect(shot?.lighting).toBe('冷蓝月光')
    expect(shot?.dialogue).toBe('“走吧”')
    expect(shot?.sound).toBe('雨声')
    expect(shot?.camera).toBe('跟拍')
    expect(shot?.finalPrompt).toBe('合成结果')
  })

  it('机位角度落库不被规范化丢弃（短语点选后刷新还在）', () => {
    const [shot] = normalizeShots([{ ...baseShot, angle: '  俯拍，机位略高于角色，压出弱势  ' }])
    expect(shot?.angle).toBe('俯拍，机位略高于角色，压出弱势')
    const [withoutAngle] = normalizeShots([baseShot])
    expect(withoutAngle?.angle).toBeUndefined()
  })

  it('单项超过 500 字直接拒绝，不静默截断', () => {
    expect(() => normalizeShots([{ ...baseShot, shotSize: 'x'.repeat(501) }])).toThrow(/景别最多/)
    expect(() => normalizeShots([{ ...baseShot, lighting: 42 }])).toThrow(/光照氛围必须是字符串/)
  })

  it('最终提示词按字段顺序拼一行一条，空字段整行略过', () => {
    const shot = { ...baseShot, shotSize: '中景', lighting: '冷蓝月光', camera: '跟拍' }
    const first = composeFinalPrompt(shot, labels)
    expect(first).toBe([
      '景别：中景',
      '光照氛围：冷蓝月光',
      '运镜：跟拍',
      '画面提示词：雨夜街头，主角回头',
      '视频提示词：缓慢推镜',
    ].join('\n'))
    expect(composeFinalPrompt(shot, labels)).toBe(first)
  })

  it('站位落库并排在运镜之后进最终提示词；没有站位时合成结果不变', () => {
    const [shot] = normalizeShots([{ ...baseShot, blocking: '  双人对峙，相距一步  ', camera: '跟拍' }])
    expect(shot?.blocking).toBe('双人对峙，相距一步')
    expect(composeFinalPrompt(shot!, labels)).toBe([
      '运镜：跟拍',
      '角色站位：双人对峙，相距一步',
      '画面提示词：雨夜街头，主角回头',
      '视频提示词：缓慢推镜',
    ].join('\n'))
    // 老镜头没有站位：不出现空行
    expect(composeFinalPrompt({ ...baseShot, camera: '跟拍' }, labels))
      .toBe(composeFinalPrompt({ ...baseShot, camera: '跟拍', blocking: '' }, labels))
  })

  it('说话人落库并与对白合成一行；没有说话人时合成结果不变', () => {
    const [withSpeaker] = normalizeShots([{ ...baseShot, speaker: '  林夏  ', dialogue: '你来了' }])
    expect(withSpeaker?.speaker).toBe('林夏')
    expect(composeFinalPrompt(withSpeaker!, labels)).toContain('对白/旁白：林夏：你来了')
    const [plain] = normalizeShots([{ ...baseShot, dialogue: '你来了' }])
    expect(composeFinalPrompt(plain!, labels)).toContain('对白/旁白：你来了')
    expect(composeFinalPrompt(plain!, labels)).not.toContain('：林夏')
  })

  it('全空字段返回空串', () => {
    expect(composeFinalPrompt({ ...baseShot, imagePrompt: '', videoPrompt: '' }, labels)).toBe('')
  })

  it('旧数据 finalPrompt 为 null 时不炸，照常合成', () => {
    const shot = { ...baseShot, finalPrompt: null as unknown as string }
    expect(withGeneratedFinalPrompt(shot).finalPrompt).toContain('分镜提示词：雨夜街头，主角回头')
  })

  it('缺字段时补确定性默认值与最终提示词，已有值不覆盖', () => {
    const filled = withShotFieldFallback(baseShot)
    expect(filled.shotSize).toBe('中景')
    expect(filled.lighting).toBe('光影统一')
    expect(filled.camera).toBe('镜头运动克制，画面连贯')
    expect(filled.dialogue).toBeUndefined()
    // 提示词含「雨」→ 音效兜底为雨声（有明确文本信号才补，不凭空编造）
    expect(filled.sound).toBe('雨声')
    expect(filled.finalPrompt).toContain('景别：中景')

    const custom = withShotFieldFallback({ ...baseShot, shotSize: '特写', lighting: '暖光', camera: '拉远', finalPrompt: '手改版' })
    expect(custom.shotSize).toBe('特写')
    expect(custom.lighting).toBe('暖光')
    expect(custom.camera).toBe('拉远')
    expect(custom.finalPrompt).toBe('手改版')
  })

  it('有明确文本信号时补说话人/音效/走位，模型已给的值不覆盖', () => {
    const shot = {
      ...baseShot,
      dialogue: '林夏：你终于来了',
      imagePrompt: '雨夜街头，林夏转身走向门口',
      videoPrompt: '缓慢推镜',
    }
    const filled = withShotFieldFallback(shot)
    expect(filled.speaker).toBe('林夏')
    expect(filled.sound).toBe('雨声')
    expect(filled.trajectory).toBe('镜头内走向') // moves 列表按序取首个命中
    // 模型/用户已给的值优先
    const declared = withShotFieldFallback({
      ...shot, speaker: '包拯', sound: '鼓声', trajectory: '用户手填轨迹',
    })
    expect(declared.speaker).toBe('包拯')
    expect(declared.sound).toBe('鼓声')
    expect(declared.trajectory).toBe('用户手填轨迹')
  })

  it('字段齐全时不产生新对象（幂等）', () => {
    const shot = { ...baseShot, shotSize: '中景', lighting: '光影统一', camera: '跟拍', finalPrompt: '完成', sound: '雨声', trajectory: '无' }
    expect(withShotFieldFallback(shot)).toBe(shot)
  })
})
