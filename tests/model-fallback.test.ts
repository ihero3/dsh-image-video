import { describe, expect, it } from 'vitest'
import { GenerationError } from '../src/http-client.ts'
import { canTryNextModel, fallbackModelCandidates } from '../src/model-fallback.ts'

describe('fallbackModelCandidates（额度不足时的备选模型）', () => {
  it('视频默认模型 happywan 失败后列出能力兼容的其它视频模型（不含已尝试）', () => {
    const models = fallbackModelCandidates({
      kind: 'video', provider: 'threevideo', tried: 'happywan',
      aspectRatio: '16:9', duration: 5,
    })
    expect(models).toContain('wan3.0-video')
    expect(models).toContain('minimax-h3')
    expect(models).toContain('MiniMax-H3-Highspeed')
    expect(models).not.toContain('happywan')
    expect(models.at(-1)).toBe('MiniMax-H3-Highspeed')
  })

  it('参考视频请求只保留支持参考视频的模型', () => {
    const models = fallbackModelCandidates({
      kind: 'video', provider: 'threevideo', tried: 'happywan',
      hasReferenceVideo: true, hasMedia: true, aspectRatio: 'adaptive', duration: -1,
    })
    expect(models).toEqual(['wan3.0-video'])
  })

  it('多关键帧请求只保留支持多关键帧的模型', () => {
    const models = fallbackModelCandidates({
      kind: 'video', provider: 'threevideo', tried: 'happywan',
      hasMedia: true, duration: 5,
    })
    expect(models).toContain('wan3.0-video')
    expect(models).toContain('minimax-h3')
  })

  it('按分辨率与宽高比过滤不兼容模型', () => {
    const models768 = fallbackModelCandidates({
      kind: 'video', provider: 'threevideo', tried: 'happywan',
      resolution: '768P', aspectRatio: '16:9', duration: 5,
    })
    expect(models768).toContain('minimax-h3')
    expect(models768).not.toContain('wan3.0-video')

    const models720 = fallbackModelCandidates({
      kind: 'video', provider: 'threevideo', tried: 'happywan',
      resolution: '720P', aspectRatio: '16:9', duration: 5,
    })
    expect(models720).toContain('wan3.0-video')
    expect(models720).not.toContain('minimax-h3')

    const models43 = fallbackModelCandidates({
      kind: 'video', provider: 'threevideo', tried: 'happywan',
      aspectRatio: '4:3', duration: 5,
    })
    expect(models43).toEqual([])
  })

  it('图片：文生图与带参考图使用不同默认候选', () => {
    expect(fallbackModelCandidates({
      kind: 'image', provider: 'threevideo', tried: 'qwen-image-3.0',
    })).toEqual(['minimax-image-01'])
    expect(fallbackModelCandidates({
      kind: 'image', provider: 'threevideo', tried: 'qwen-image-3.0-pro', hasReferenceImage: true,
    })).toEqual(['qwen-image-3.0', 'minimax-image-01'])
  })
})

describe('canTryNextModel（换模型的安全性）', () => {
  it('明确额度不足的 4xx 可以换模型', () => {
    expect(canTryNextModel(new GenerationError('quota', '额度不足（HTTP 402）', false, 402))).toBe(true)
    expect(canTryNextModel(new GenerationError('quota', '配额耗尽（HTTP 429）', true, 429))).toBe(true)
    expect(canTryNextModel(new GenerationError('task', 'model not found', false, 404))).toBe(true)
  })

  it('提交状态未知 / 普通错误 / 5xx 不换模型，避免重复扣费', () => {
    expect(canTryNextModel(new GenerationError('network', '服务端错误（HTTP 502）', true, 502))).toBe(false)
    expect(canTryNextModel(new GenerationError('timeout', '请求超时', true))).toBe(false)
    expect(canTryNextModel(new Error('quota exceeded'))).toBe(false)
    expect(canTryNextModel(new GenerationError('auth', 'API Key 无效', false, 401))).toBe(false)
  })
})
