// @vitest-environment jsdom
/**
 * B9 i18n 完整性：zh / en 的 key 集合必须一致（缺键测试），且每条文案都是非空字符串。
 *
 * 类型层面 `en` / `zh` 都是 `Record<WorkbenchLocaleKey, string>`，缺键会编译失败；
 * 这里再做一次运行时校验，作为回归护栏。
 */
import { describe, expect, it } from 'vitest'
import { en, zh, type WorkbenchLocaleKey } from '../src/client/locales.ts'
import { CHROME_NS, chromeEn, chromeZh, type ChromeLocaleKey } from '../src/client/chrome-locales.ts'

const ENF = en as Record<WorkbenchLocaleKey, string>
const ZHF = zh as Record<WorkbenchLocaleKey, string>

describe('B9 i18n completeness', () => {
  it('zh and en expose the same set of locale keys', () => {
    const keysEn = Object.keys(ENF).sort()
    const keysZh = Object.keys(ZHF).sort()
    expect(keysZh).toEqual(keysEn)
  })

  it('every key maps to a non-empty string in both locales', () => {
    for (const key of Object.keys(ENF) as WorkbenchLocaleKey[]) {
      expect(typeof ENF[key]).toBe('string')
      expect(ENF[key].length).toBeGreaterThan(0)
      expect(typeof ZHF[key]).toBe('string')
      expect(ZHF[key].length).toBeGreaterThan(0)
    }
  })
})

/**
 * `N5` 后的文案 key 预算护栏（台账 §五 #9）。入口字典只有 5 条壳文案随入口包下载；
 * 界面 1600+ 条随 chunk 惰性加载。真正会把入口体积顶爆的不是界面新增 key，而是
 * 有人把界面文案误加进 chrome 字典 —— 这条测试把「入口字典保持极小」钉死。
 */
describe('N5 入口字典预算（台账 #9）', () => {
  it('入口壳字典固定 5 条、zh/en 一致且非空', () => {
    expect(CHROME_NS).toBe('image-video-workbench-chrome')
    const keysEn = Object.keys(chromeEn).sort()
    const keysZh = Object.keys(chromeZh).sort()
    expect(keysZh).toEqual(keysEn)
    expect(keysEn.length).toBeLessThanOrEqual(5)
    for (const key of Object.keys(chromeEn) as ChromeLocaleKey[]) {
      expect(chromeEn[key].length).toBeGreaterThan(0)
      expect(chromeZh[key].length).toBeGreaterThan(0)
    }
  })

  it('新增的界面文案没有混进入口字典', () => {
    // 这几个是最近几轮新加的界面 key；若有人图省事加到入口字典会顶爆入口体积
    for (const key of ['generateResultSource', 'generateResultSourceUnknown', 'generateParamAuto'] as const) {
      expect(Object.keys(chromeEn)).not.toContain(key)
      expect(Object.keys(ENF)).toContain(key)
    }
  })
})

/** `P2-5.8` 内容出口术语统一：创作者把作品上线到平台一律叫「发布」，不用「发行」。 */
describe('内容出口术语统一', () => {
  it('中英文案统一使用「发布」，不出现「发行」', () => {
    for (const text of [...Object.values(ZHF), ...Object.values(chromeZh)]) {
      expect(text).not.toContain('发行')
    }
    expect(ZHF.panePublish).toContain('发布')
  })
})
