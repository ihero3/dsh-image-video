/**
 * 服务商健康度（`P2-1` 后半段）：只认宿主回报的实际服务商，只数连续失败。
 *
 * 这里的断言刻意写死阈值数字而不是引用常量——阈值本身是产品口径（连续 2 次可疑、
 * 3 次在挂），改常量就不该悄悄改行为。
 */
import { describe, expect, it } from 'vitest'
import {
  createProviderHealth, providerHealthFor, providerHealthStatus, recordProviderResult,
  resetProviderHealth, troubledProviders,
} from '../src/workbench/provider-health.ts'

describe('provider-health', () => {
  it('成功累加 attempts 并清零连续失败', () => {
    let health = createProviderHealth()
    health = recordProviderResult(health, 'threevideo', { ok: true })
    health = recordProviderResult(health, 'threevideo', { ok: true })
    expect(providerHealthFor(health, 'threevideo')).toMatchObject({ attempts: 2, failures: 0, consecutiveFailures: 0 })
    expect(providerHealthStatus(providerHealthFor(health, 'threevideo'))).toBe('healthy')
  })

  it('连续两次失败算「可疑」，三次算「在挂」，成功一次即回到健康', () => {
    let health = createProviderHealth()
    health = recordProviderResult(health, 'wanx', { ok: false, error: '429 限流' })
    expect(providerHealthStatus(providerHealthFor(health, 'wanx'))).toBe('healthy')
    health = recordProviderResult(health, 'wanx', { ok: false, error: '429 限流' })
    expect(providerHealthStatus(providerHealthFor(health, 'wanx'))).toBe('suspect')
    expect(providerHealthFor(health, 'wanx')).toMatchObject({ attempts: 2, failures: 2, consecutiveFailures: 2 })
    health = recordProviderResult(health, 'wanx', { ok: false, error: '502' })
    expect(providerHealthStatus(providerHealthFor(health, 'wanx'))).toBe('failing')
    // 中间插进一次成功就说明不是这家坏了：连续计数清零，累计失败仍在
    health = recordProviderResult(health, 'wanx', { ok: true })
    expect(providerHealthFor(health, 'wanx')).toMatchObject({ attempts: 4, failures: 3, consecutiveFailures: 0 })
    expect(providerHealthStatus(providerHealthFor(health, 'wanx'))).toBe('healthy')
  })

  it('provider 缺失或空串时整条丢弃——没回执就不归因，也不新建条目', () => {
    let health = createProviderHealth()
    health = recordProviderResult(health, undefined, { ok: false, error: '502' })
    health = recordProviderResult(health, '   ', { ok: false, error: '502' })
    expect(health.entries).toEqual({})
    expect(providerHealthStatus(providerHealthFor(health, 'threevideo'))).toBe('healthy')
  })

  it('lastError 记录最近一次失败，成功不清空（便于事后看它挂过什么）', () => {
    let health = createProviderHealth()
    health = recordProviderResult(health, 'seedance', { ok: false, error: '任务超时' })
    health = recordProviderResult(health, 'seedance', { ok: true })
    expect(providerHealthFor(health, 'seedance')?.lastError).toBe('任务超时')
  })

  it('多家互不干扰，troubledProviders 只列需要提示的，连续失败多的在前', () => {
    let health = createProviderHealth()
    health = recordProviderResult(health, 'ok-one', { ok: true })
    health = recordProviderResult(health, 'suspect-one', { ok: false, error: 'a' })
    health = recordProviderResult(health, 'suspect-one', { ok: false, error: 'b' })
    health = recordProviderResult(health, 'failing-one', { ok: false, error: 'c' })
    health = recordProviderResult(health, 'failing-one', { ok: false, error: 'd' })
    health = recordProviderResult(health, 'failing-one', { ok: false, error: 'e' })
    const troubled = troubledProviders(health)
    expect(troubled.map(item => item.provider)).toEqual(['failing-one', 'suspect-one'])
    expect(troubled.map(item => item.status)).toEqual(['failing', 'suspect'])
    expect(providerHealthFor(health, 'ok-one')).toMatchObject({ attempts: 1, failures: 0 })
  })

  it('resetProviderHealth 给空快照（换项目/换一轮时清统计）', () => {
    expect(resetProviderHealth()).toEqual({ entries: {} })
  })
})
