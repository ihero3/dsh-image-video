import { describe, it, expect } from 'vitest'
import { GenerationError, classifyErrorForTest, isModelNotAcceptedError, isQuotaExhaustedError } from '../src/http-client.ts'
import { canTryNextModel } from '../src/model-fallback.ts'

describe('GenerationError 异常分类', () => {
  it('401 → auth, 不可重试', () => {
    const e = classifyErrorForTest(401, { message: 'Invalid key' }, '/x')
    expect(e.kind).toBe('auth')
    expect(e.retryable).toBe(false)
    expect(e.status).toBe(401)
    expect(e.message).toContain('鉴权失败')
  })

  it('403 → auth, 不可重试', () => {
    const e = classifyErrorForTest(403, { error: { message: 'No perm' } }, '/x')
    expect(e.kind).toBe('auth')
    expect(e.retryable).toBe(false)
  })

  it('429 → quota, 可按 Retry-After 有限重试', () => {
    const e = classifyErrorForTest(429, { error_message: 'rate limit' }, '/x')
    expect(e.kind).toBe('quota')
    expect(e.retryable).toBe(true)
    expect(e.message).toContain('配额耗尽')
  })

  it('402 与 400/403 的余额不足文案都识别为额度不足', () => {
    const payment = classifyErrorForTest(402, { error: { message: 'payment required' } }, '/x')
    expect(payment.kind).toBe('quota')
    expect(isQuotaExhaustedError(payment)).toBe(true)

    const balance = classifyErrorForTest(400, { error: { message: 'insufficient_quota' } }, '/x')
    expect(balance.kind).toBe('quota')
    expect(isQuotaExhaustedError(balance)).toBe(true)

    const chinese = classifyErrorForTest(403, { error: { message: '账户余额不足，请充值' } }, '/x')
    expect(chinese.kind).toBe('quota')
    expect(isQuotaExhaustedError(chinese)).toBe(true)
  })

  it('isQuotaExhaustedError 按文案识别；状态未知的 5xx 不允许换模型', () => {
    expect(isQuotaExhaustedError(new Error('quota exceeded'))).toBe(true)
    const network = classifyErrorForTest(503, { message: 'insufficient balance' }, '/x')
    expect(network.kind).toBe('network')
    expect(canTryNextModel(network)).toBe(false)
    expect(isQuotaExhaustedError(new GenerationError('task', 'bad request', false, 400))).toBe(false)
  })

  it('500 / 502 / 503 → network, 可重试', () => {
    for (const s of [500, 502, 503]) {
      const e = classifyErrorForTest(s, { message: 'boom' }, '/x')
      expect(e.kind).toBe('network')
      expect(e.retryable).toBe(true)
      expect(e.status).toBe(s)
    }
  })

  it('400 / 404 / 422 → task, 不可重试', () => {
    for (const s of [400, 404, 422]) {
      const e = classifyErrorForTest(s, { message: 'bad' }, '/x')
      expect(e.kind).toBe('task')
      expect(e.retryable).toBe(false)
    }
  })

  it('提取 error_message / msg / code 字段', () => {
    const a = classifyErrorForTest(400, { error_message: 'bad param' }, '/x')
    expect(a.message).toContain('bad param')
    const b = classifyErrorForTest(400, { msg: 'invalid' }, '/x')
    expect(b.message).toContain('invalid')
    const c = classifyErrorForTest(400, { code: 'E_999' }, '/x')
    expect(c.message).toContain('错误码: E_999')
    const d = classifyErrorForTest(400, { error: { message: 'nested' } }, '/x')
    expect(d.message).toContain('nested')
    const e = classifyErrorForTest(400, { error: { code: 'X' } }, '/x')
    expect(e.message).toContain('错误码: X')
  })

  it('data 非 object 时不崩溃', () => {
    const e = classifyErrorForTest(500, null, '/x')
    expect(e.kind).toBe('network')
    const e2 = classifyErrorForTest(400, 'plain text', '/x')
    expect(e2.kind).toBe('task')
  })
})

describe('isModelNotAcceptedError（候选回退判定）', () => {
  it('模型不存在类 task 错误 → true', () => {
    const notFound = classifyErrorForTest(400, { error: { message: 'model foo-bar not found' } }, '/x')
    expect(isModelNotAcceptedError(notFound)).toBe(true)
    const unknown = new GenerationError('task', '任务报错：unknown model baz', false, 400)
    expect(isModelNotAcceptedError(unknown)).toBe(true)
    const chinese = new GenerationError('task', '模型不存在', false, 404)
    expect(isModelNotAcceptedError(chinese)).toBe(true)
  })

  it('参数级 400（如 duration 档位问题）→ false，不触发换家', () => {
    // threevideo 实测的时长拒绝报错：含 "invalid params" 与 "model"，但语义是参数不支持
    const duration = classifyErrorForTest(400, {
      error: { message: 'invalid params, model MiniMax-H3 does not support duration 1s, supported durations: 4s...' },
    }, '/x')
    expect(isModelNotAcceptedError(duration)).toBe(false)
  })

  it('鉴权（Key 无效）/ 配额 / 网络 / 超时错误 → false（响亮失败，不回退）', () => {
    expect(isModelNotAcceptedError(classifyErrorForTest(401, { message: 'bad key' }, '/x'))).toBe(false)
    expect(isModelNotAcceptedError(classifyErrorForTest(403, { message: 'forbidden' }, '/x'))).toBe(false)
    expect(isModelNotAcceptedError(classifyErrorForTest(429, { message: 'rate limit' }, '/x'))).toBe(false)
    expect(isModelNotAcceptedError(classifyErrorForTest(500, { message: 'boom' }, '/x'))).toBe(false)
    expect(isModelNotAcceptedError(new GenerationError('timeout', '请求超时', true))).toBe(false)
  })

  it('403 分组未开通生图 → true（2026-09 实测：threevideo permission_error，文档语义 403=无分组/模型权限）', () => {
    // www/api 两 host 一致的真实响应形态
    const notEnabled = classifyErrorForTest(403, {
      error: { message: 'Image generation is not enabled for this group', type: 'permission_error' },
    }, '/x')
    expect(notEnabled.kind).toBe('auth')
    expect(isModelNotAcceptedError(notEnabled)).toBe(true)
    // 中文同义形态（未开通生图 / 无该分组）同样命中
    const chinese = classifyErrorForTest(403, { message: '该分组未开通生图（allow_image_generation）' }, '/x')
    expect(isModelNotAcceptedError(chinese)).toBe(true)
  })

  it('threevideo「无可用渠道」503 capacity_error → true（2026-09 实测：未知模型返回此形态）', () => {
    const noChannel = classifyErrorForTest(503, {
      error: { message: 'No available media generation channels', type: 'capacity_error' },
    }, '/x')
    expect(noChannel.kind).toBe('network')
    expect(isModelNotAcceptedError(noChannel)).toBe(true)
    // 泛化 503（无 capacity_error 语义）仍不回退
    const generic = classifyErrorForTest(503, { message: 'service unavailable' }, '/x')
    expect(isModelNotAcceptedError(generic)).toBe(false)
  })

  it('能力缺失类（如「不支持图片生成」）→ true', () => {
    const unsupported = new GenerationError('task', 'MiniMax 不支持图片生成', false)
    expect(isModelNotAcceptedError(unsupported)).toBe(true)
  })

  it('非 GenerationError → false', () => {
    expect(isModelNotAcceptedError(new Error('plain error'))).toBe(false)
    expect(isModelNotAcceptedError('string error')).toBe(false)
  })
})

describe('模型不可用（分组未开通该模型）', () => {
  it('404 + "is not available for this group" → 换模型/开通模型的可操作提示，保留原文', () => {
    const e = classifyErrorForTest(404, {
      error: { message: 'Model "qwen-image-3.0" is not available for this group' },
    }, 'https://www.threevideo.com/v1/images/generations')
    expect(e.kind).toBe('task')
    expect(e.retryable).toBe(false)
    expect(e.status).toBe(404)
    expect(e.message).toContain('模型不可用')
    expect(e.message).toContain('defaultImageModel')
    // 原文保留，用户/售后能对着服务商后台核对
    expect(e.message).toContain('qwen-image-3.0')
    // 语义是「该候选无法服务此请求」，允许换下一候选；没有候选时这条提示直接给用户
    expect(isModelNotAcceptedError(e)).toBe(true)
  })

  it('任务级 404（按 request_id 反查不到）不误判成模型问题', () => {
    const e = classifyErrorForTest(404, { error: { message: 'task not found' } }, '/x')
    expect(e.message).toContain('任务报错')
    expect(e.message).not.toContain('模型不可用')
  })
})
