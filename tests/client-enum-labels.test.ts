/**
 * 中文界面里「内部枚举直显英文」的收口守卫。
 *
 * 字幕位置（top/middle/bottom/bottom-safe）与分镜版本类型（image/video）存进文档的是内部
 * 枚举值，下拉/opt 的 value 必须保留它们；展示名走本地化字典。这里同时测展示名映射和
 * 渲染点接线，避免有人图省事把 `{t(...)}` 又改回裸枚举。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { en, shotTakeKindLabel, subtitlePositionLabel, zh } from '../src/client/locales.ts'

const enT = (key: keyof typeof en) => en[key]
const zhT = (key: keyof typeof zh) => zh[key]

describe('字幕位置展示名', () => {
  it('中文界面读本地化位置名，英文界面读英文名', () => {
    expect(subtitlePositionLabel('top', zhT)).toBe(zh.stylePositionTop)
    expect(subtitlePositionLabel('middle', zhT)).toBe(zh.stylePositionMiddle)
    expect(subtitlePositionLabel('bottom', zhT)).toBe(zh.stylePositionBottom)
    expect(subtitlePositionLabel('bottom-safe', zhT)).toBe(zh.stylePositionBottomSafe)
    expect(subtitlePositionLabel('top', enT)).toBe(en.stylePositionTop)
    expect(subtitlePositionLabel('bottom-safe', enT)).toBe(en.stylePositionBottomSafe)
  })

  it('未知取值原样返回，不吞掉历史数据', () => {
    expect(subtitlePositionLabel('custom', zhT)).toBe('custom')
  })

  it('渲染点用 subtitlePositionLabel，而不是裸枚举文本', () => {
    const src = readFileSync(new URL('../src/client/Workbench.tsx', import.meta.url), 'utf8')
    expect(src).toContain('subtitlePositionLabel(position, t)')
    expect(src).not.toContain('<option value="top">top</option>')
    expect(src).not.toContain('<option value="middle">middle</option>')
    expect(src).not.toContain('<option value="bottom">bottom</option>')
  })
})

describe('分镜版本类型展示名', () => {
  it('中文界面把 image / video 显示为图片 / 视频', () => {
    expect(shotTakeKindLabel('image', zhT)).toBe(zh.shotTakeImage)
    expect(shotTakeKindLabel('video', zhT)).toBe(zh.shotTakeVideo)
    expect(shotTakeKindLabel('image', enT)).toBe(en.shotTakeImage)
    expect(shotTakeKindLabel('video', enT)).toBe(en.shotTakeVideo)
  })

  it('未知类型原样返回', () => {
    expect(shotTakeKindLabel('other', zhT)).toBe('other')
  })

  it('渲染点用 shotTakeKindLabel，且 option.value 仍是内部 id', () => {
    const src = readFileSync(new URL('../src/client/panels/EpisodeWorkspace.tsx', import.meta.url), 'utf8')
    expect(src).toContain('shotTakeKindLabel(item.kind, t)')
    expect(src).toMatch(/<option key=\{item\.id\} value=\{item\.id\}>\{takeIndex \+ 1\} · \{shotTakeKindLabel\(item\.kind, t\)\}<\/option>/)
  })
})
