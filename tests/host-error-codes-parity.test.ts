/**
 * 宿主静态中文错误码化的三处对拍门禁：
 * 宿主 `HOST_ERROR_MESSAGES` ↔ 客户端 `HOST_ERROR_LOCALE_KEYS` ↔ `locales.ts`（en/zh）。
 *
 * 背景：R5「宿主错误码化」。宿主信封早就有 `code`，但中文 throw 没带码统一落成
 * `workbench/failed`，EN 界面在出错时刻显示中文。本门禁防止新增码漏接任一侧，
 * 并钉住 zh 文案与宿主中文原文**逐字一致**（zh 用户与既有宿主测试零变化）。
 */
import { describe, expect, it } from 'vitest'
import { HOST_ERROR_MESSAGES, WorkbenchHostError } from '../src/host/error-codes.ts'
import { createWorkbenchHandler } from '../src/host/rpc.ts'
import { clientErrorKey } from '../src/client/client-error-locale.ts'
import { HOST_ERROR_LOCALE_KEYS } from '../src/client/host-error-locale.ts'
import { en, zh, type WorkbenchLocaleKey } from '../src/client/locales.ts'
import { WorkbenchRpcError } from '../src/client/api.ts'

describe('宿主错误码三处对拍', () => {
  it('宿主码集合与客户端码表完全一致', () => {
    expect(Object.keys(HOST_ERROR_LOCALE_KEYS).sort()).toEqual(Object.keys(HOST_ERROR_MESSAGES).sort())
  })

  it('每条码的 zh 文案与宿主中文原文逐字一致，en 不含中文且占位符对齐', () => {
    for (const [code, original] of Object.entries(HOST_ERROR_MESSAGES)) {
      const key = HOST_ERROR_LOCALE_KEYS[code as keyof typeof HOST_ERROR_LOCALE_KEYS] as WorkbenchLocaleKey
      expect(zh[key], `${code} zh 与宿主原文漂移`).toBe(original)
      expect(en[key], `${code} 英文仍含中文`).not.toMatch(/[\u4e00-\u9fff]/)
      const placeholders = (text: string): string[] =>
        [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort()
      expect(placeholders(en[key]), `${code} 占位符不一致`).toEqual(placeholders(zh[key]))
    }
  })

  it('宿主信封原样透出 code 与中文 message，客户端按码取本地文案 key', async () => {
    const handler = createWorkbenchHandler({} as Parameters<typeof createWorkbenchHandler>[0])
    const envelope = await handler('episodes/outline', {})
    expect(envelope.ok).toBe(false)
    if (envelope.ok) return
    expect(envelope.error.code).toBe('HOST_SCRIPT_OR_BRIEF_REQUIRED')
    expect(envelope.error.message).toBe(HOST_ERROR_MESSAGES.HOST_SCRIPT_OR_BRIEF_REQUIRED)

    const rpcError = new WorkbenchRpcError(envelope.error.message, envelope.error.code)
    const key = clientErrorKey(rpcError)
    expect(key).toBe(HOST_ERROR_LOCALE_KEYS.HOST_SCRIPT_OR_BRIEF_REQUIRED)
    expect(zh[key!]).toBe(envelope.error.message)
    expect(en[key!]).not.toMatch(/[\u4e00-\u9fff]/)

    // 未码化错误回落原 message，不编造翻译
    expect(clientErrorKey(new WorkbenchRpcError('some unknown failure', 'workbench/failed'))).toBeUndefined()
    expect(clientErrorKey(new WorkbenchHostError('HOST_TASK_CANCELLED'))).toBe('hostErrTaskCancelled')
  })
})
