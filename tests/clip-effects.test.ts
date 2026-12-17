/**
 * P1-3 片段属性关键帧 / 调色 / 字幕预设（域层）：
 * 曲线插值只有一处定义，所以这里同时锁住「表达式」与「插值结果」两条路径的一致性。
 */
import { describe, expect, it } from 'vitest'
import {
  COLOR_PRESETS, KEYFRAME_LIMITS, SUBTITLE_PRESETS, applySubtitlePreset, applySubtitlePresetToClips,
  colorGradeFilters, fitKeyframesToClip, hasTransform, interpolateKeyframes, keyframeExpression,
  lut3dFilter, maxTransformScale, normalizeColorGrade, normalizeFontFile, normalizeKeyframes,
  normalizeLutFile, subtitlePresetOf,
  type ClipKeyframe,
} from '../src/workbench/clip-effects.ts'
import { normalizeTimelineTracks, normalizeSubtitleStyle } from '../src/workbench/timeline.ts'

describe('clip keyframes (P1-3)', () => {
  it('sorts by time and keeps sparse properties', () => {
    const keys = normalizeKeyframes([
      { atMs: 800, opacity: 0.2 },
      { atMs: 0, scale: 1.4 },
      { atMs: 400, x: -20, volume: 0.5 },
    ], 'c1', 1000)
    expect(keys.map(key => key.atMs)).toEqual([0, 400, 800])
    expect(keys[0]).toEqual({ atMs: 0, scale: 1.4 })
    expect(keys[1]).toEqual({ atMs: 400, x: -20, volume: 0.5 })
  })

  it('rejects duplicate times, out-of-clip times, bad values and empty rows', () => {
    expect(() => normalizeKeyframes([{ atMs: 0, opacity: 0.5 }, { atMs: 0, scale: 2 }], 'c1', 1000))
      .toThrow(/two keyframes at 0ms/)
    expect(() => normalizeKeyframes([{ atMs: 1200, opacity: 0.5 }], 'c1', 1000)).toThrow(/outside the clip/)
    expect(() => normalizeKeyframes([{ atMs: 10, opacity: 1.5 }], 'c1', 1000)).toThrow(/opacity must be between/)
    expect(() => normalizeKeyframes([{ atMs: 10, scale: 0.5 }], 'c1', 1000)).toThrow(/scale must be between/)
    expect(() => normalizeKeyframes([{ atMs: 10 }], 'c1', 1000)).toThrow(/at least one property/)
    expect(() => normalizeKeyframes(new Array(KEYFRAME_LIMITS.count + 1).fill({ atMs: 1, opacity: 0.5 }), 'c1', 5000))
      .toThrow(/more than/)
  })

  it('interpolates linearly and holds the end values', () => {
    const keys: ClipKeyframe[] = [{ atMs: 0, opacity: 0 }, { atMs: 1000, opacity: 1 }, { atMs: 2000, opacity: 0.5 }]
    expect(interpolateKeyframes(keys, 'opacity', -100)).toBe(0)
    expect(interpolateKeyframes(keys, 'opacity', 500)).toBeCloseTo(0.5, 5)
    expect(interpolateKeyframes(keys, 'opacity', 1500)).toBeCloseTo(0.75, 5)
    expect(interpolateKeyframes(keys, 'opacity', 99999)).toBe(0.5)
    expect(interpolateKeyframes(keys, 'scale', 500)).toBeUndefined()
  })

  it('emits one expression per property, with segment ramps and a leading hold', () => {
    const keys: ClipKeyframe[] = [{ atMs: 500, opacity: 0.2 }, { atMs: 1500, opacity: 1 }]
    const expression = keyframeExpression(keys, 'opacity')
    expect(expression).toBeDefined()
    // 起点之前保持首值（500ms = 0.5s），段内线性，末段之后取末值
    expect(expression).toContain('if(lt(t,0.5),0.2,')
    expect(expression).toContain('if(lt(t,1.5),0.2+0.8*(t-0.5)/1,1)')
    // 单点 = 常量，未定义属性 = undefined
    expect(keyframeExpression([{ atMs: 0, scale: 1.5 }], 'scale')).toBe('1.5')
    expect(keyframeExpression(keys, 'scale')).toBeUndefined()
    expect(keyframeExpression(undefined, 'opacity')).toBeUndefined()
  })

  it('reports transform usage and the widest scale', () => {
    expect(hasTransform([{ atMs: 0, opacity: 0.5 }])).toBe(false)
    expect(hasTransform([{ atMs: 0, x: 10 }])).toBe(true)
    expect(maxTransformScale([{ atMs: 0, scale: 1.2 }, { atMs: 500, scale: 2.4 }])).toBe(2.4)
    expect(maxTransformScale([{ atMs: 0, opacity: 1 }])).toBe(1)
  })
})

describe('keyframes follow the clip when it is trimmed (P1-3)', () => {
  it('squeezes out-of-range frames onto the new end instead of dropping them', () => {
    const keys: ClipKeyframe[] = [{ atMs: 0, opacity: 0 }, { atMs: 1200, scale: 2 }, { atMs: 1800, opacity: 1 }]
    const fitted = fitKeyframesToClip(keys, 1000)
    expect(fitted.map(frame => frame.atMs)).toEqual([0, 1000])
    // 两帧都被压到末尾 → 合并成一条，属性取并集（后一条覆盖同名属性）
    expect(fitted[1]).toEqual({ atMs: 1000, scale: 2, opacity: 1 })
    // 时长变长不用动关键帧
    expect(fitKeyframesToClip(keys, 2000).map(frame => frame.atMs)).toEqual([0, 1200, 1800])
    expect(fitKeyframesToClip(undefined, 1000)).toEqual([])
  })
})

describe('clip color grade (P1-3)', () => {
  it('keeps preset looks and manual hsl values apart', () => {
    expect(COLOR_PRESETS).toContain('warm')
    expect(colorGradeFilters(undefined)).toEqual([])
    expect(colorGradeFilters(normalizeColorGrade({ preset: 'none' }, 'c1'))).toEqual([])
    expect(colorGradeFilters(normalizeColorGrade({ preset: 'warm' }, 'c1'))[0]).toContain('colorbalance=')
    expect(colorGradeFilters(normalizeColorGrade({ preset: 'mono' }, 'c1'))).toContain('hue=s=0')
    const manual = colorGradeFilters(normalizeColorGrade({ contrast: 1.2, saturation: 0.8, hue: 30 }, 'c1'))
    expect(manual).toEqual(['eq=contrast=1.2:saturation=0.8', 'hue=h=30'])
  })

  it('rejects out-of-range hsl and unknown presets', () => {
    expect(() => normalizeColorGrade({ saturation: 9 }, 'c1')).toThrow(/saturation must be between/)
    expect(() => normalizeColorGrade({ preset: 'neon' }, 'c1')).toThrow(/preset must be one of/)
    expect(normalizeColorGrade({ brightness: 0, contrast: 1, saturation: 1, hue: 0 }, 'c1')).toBeUndefined()
  })
})

describe('subtitle presets (P1-3)', () => {
  it('ships five presets that only touch style fields', () => {
    expect(SUBTITLE_PRESETS.map(preset => preset.id)).toEqual(['plain', 'outline', 'box', 'flower', 'vertical'])
    const styled = applySubtitlePreset({ fontSize: 48, position: 'top', color: '#ff0000' }, 'outline')
    expect(styled).toEqual({ fontSize: 48, position: 'top', color: '#ffffff', outlineColor: '#000000', outlineWidth: 4 })
    // 套回纯白必须清掉描边/底色，否则会残留上一次的样式
    expect(applySubtitlePreset(styled, 'plain')).toEqual({ fontSize: 48, position: 'top', color: '#ffffff' })
    expect(applySubtitlePreset(styled, 'box').backgroundColor).toBe('#000000')
    // 花字：高饱和字色 + 更粗的深色描边；字号/位置仍沿用片段已有的值
    expect(applySubtitlePreset(styled, 'flower')).toEqual({
      fontSize: 48, position: 'top', color: '#ffe14d', outlineColor: '#2b1400', outlineWidth: 8,
    })
    // 竖屏安全区是唯一的版式模板：只覆盖字号与位置，字体仍保留片段自己的选择
    expect(applySubtitlePreset({ fontSize: 30, position: 'top', fontFile: 'C:\\fonts\\a.ttf' }, 'vertical')).toEqual({
      fontSize: 48, position: 'bottom-safe', fontFile: 'C:\\fonts\\a.ttf',
      color: '#ffffff', outlineColor: '#000000', outlineWidth: 6,
    })
  })

  it('validates outline/box and fills defaults for a bare background color', () => {
    expect(normalizeSubtitleStyle({ outlineWidth: 3, outlineColor: '#112233' }, 'c1'))
      .toEqual({ outlineWidth: 3, outlineColor: '#112233' })
    expect(normalizeSubtitleStyle({ backgroundColor: '#000000' }, 'c1'))
      .toEqual({ backgroundOpacity: 0.6, boxPadding: 8, backgroundColor: '#000000' })
    expect(normalizeSubtitleStyle({ outlineWidth: 0, outlineColor: '#000000' }, 'c1')).toEqual({})
    expect(() => normalizeSubtitleStyle({ outlineWidth: 40 }, 'c1')).toThrow(/outlineWidth must be between/)
    expect(() => normalizeSubtitleStyle({ backgroundColor: 'rgba(0,0,0,.5)' }, 'c1')).toThrow(/backgroundColor must be/)
  })

  it('carries keyframes and color through timeline normalization', () => {
    const [track] = normalizeTimelineTracks([{
      id: 'v1', kind: 'video', clips: [{
        id: 'c1', assetPath: '/tmp/a.mp4', startMs: 0, durationMs: 2000,
        keyframes: [{ atMs: 0, opacity: 0 }, { atMs: 1000, scale: 1.5, x: 10 }, { atMs: 1800, opacity: 1 }],
        color: { preset: 'cool', saturation: 1.2 },
      }],
    }])
    expect(track?.clips[0]?.keyframes).toHaveLength(3)
    expect(track?.clips[0]?.color).toEqual({ preset: 'cool', saturation: 1.2 })
    // 变速后关键帧上限按折算时长算（2 倍速 → 1000ms）
    expect(() => normalizeTimelineTracks([{
      id: 'v1', kind: 'video', clips: [{
        id: 'c1', assetPath: '/tmp/a.mp4', startMs: 0, durationMs: 2000, speed: 2,
        keyframes: [{ atMs: 1500, opacity: 0.5 }],
      }],
    }])).toThrow(/outside the clip/)
  })
})

describe('font family and custom LUT (P1-3)', () => {
  it('font file accepts absolute ttf/otf/ttc, rejects relative and other extensions', () => {
    expect(normalizeFontFile('C:\\Windows\\Fonts\\msyh.ttc', 'c1')).toBe('C:\\Windows\\Fonts\\msyh.ttc')
    expect(normalizeFontFile('/usr/share/fonts/NotoSansCJK.otf', 'c1')).toBe('/usr/share/fonts/NotoSansCJK.otf')
    expect(() => normalizeFontFile('fonts/a.ttf', 'c1')).toThrow(/absolute/)
    expect(() => normalizeFontFile('/tmp/a.png', 'c1')).toThrow(/\.ttf/)
    expect(() => normalizeFontFile('/tmp/a.ttf\0x', 'c1')).toThrow(/NUL/)
    expect(normalizeFontFile(undefined, 'c1')).toBeUndefined()
  })

  it('font file survives timeline normalization and subtitle preset switches', () => {
    const style = normalizeSubtitleStyle({ fontFile: 'C:\\Windows\\Fonts\\msyh.ttc', outlineWidth: 3 }, 'c1')
    expect(style.fontFile).toBe('C:\\Windows\\Fonts\\msyh.ttc')
    const next = applySubtitlePreset(style, 'box')
    expect(next.fontFile).toBe('C:\\Windows\\Fonts\\msyh.ttc')
    expect(next.outlineWidth).toBeUndefined()
  })

  it('LUT file accepts bare .cube name inside outputs, rejects paths and traversal', () => {
    expect(normalizeLutFile('film.cube', 'c1')).toBe('film.cube')
    expect(() => normalizeLutFile('../secret.cube', 'c1')).toThrow(/not a path/)
    expect(() => normalizeLutFile('C:\\x\\film.cube', 'c1')).toThrow(/not a path/)
    expect(() => normalizeLutFile('film.3dl', 'c1')).toThrow(/\.cube/)
    expect(normalizeColorGrade({ lutFile: 'film.cube', preset: 'warm' }, 'c1'))
      .toEqual({ preset: 'warm', lutFile: 'film.cube' })
  })

  it('lut3d filter escapes single quotes and is absent when file is missing', () => {
    expect(lut3dFilter(undefined)).toEqual([])
    expect(lut3dFilter('/outputs/film.cube')).toEqual(["lut3d=file='/outputs/film.cube'"])
    expect(lut3dFilter("/outputs/it's.cube")).toEqual(["lut3d=file='/outputs/it\\'s.cube'"])
  })
})

describe('subtitle preset batch apply (P1-7 套用这一跳)', () => {
  const clips = [
    { id: 's1', text: '第一句', startMs: 0, durationMs: 900, style: { fontSize: 44, position: 'top' as const } },
    { id: 's2', text: '第二句', startMs: 900, durationMs: 900, style: { fontSize: 30, position: 'bottom' as const } },
    { id: 's3', text: '第三句', startMs: 1800, durationMs: 900 },
  ]

  it('applies one preset to every clip and keeps each one’s font size and position', () => {
    const result = applySubtitlePresetToClips(clips, 'outline')
    expect(result.changed).toBe(3)
    expect(result.clips.map(clip => clip.style)).toEqual([
      { fontSize: 44, position: 'top', color: '#ffffff', outlineColor: '#000000', outlineWidth: 4 },
      { fontSize: 30, position: 'bottom', color: '#ffffff', outlineColor: '#000000', outlineWidth: 4 },
      { color: '#ffffff', outlineColor: '#000000', outlineWidth: 4 },
    ])
    // 入参不被改写（纯函数）
    expect(clips[0]!.style).toEqual({ fontSize: 44, position: 'top' })
  })

  it('counts only the clips it actually changed and leaves already-matching ones as-is', () => {
    const mixed = [
      { id: 'a', text: 'A', startMs: 0, durationMs: 500, style: { color: '#ffffff', outlineColor: '#000000', outlineWidth: 4 } },
      { id: 'b', text: 'B', startMs: 500, durationMs: 500 },
      { id: 'c', text: 'C', startMs: 1000, durationMs: 500, style: { color: '#ffffff' } },
    ]
    const result = applySubtitlePresetToClips(mixed, 'outline')
    expect(result.changed).toBe(2)
    // 已经是描边的 a 原样返回（同一个对象引用，不重建）
    expect(result.clips[0]).toBe(mixed[0])
    expect(result.clips[1]).toMatchObject({ id: 'b', style: { outlineWidth: 4 } })
    expect(result.clips[2]).toMatchObject({ id: 'c', style: { outlineWidth: 4 } })
  })

  it('returns the input array untouched when every clip already uses the preset', () => {
    const same = [{ id: 'a', text: 'A', startMs: 0, durationMs: 500, style: { color: '#ffffff' } }]
    const result = applySubtitlePresetToClips(same, 'plain')
    expect(result.changed).toBe(0)
    expect(result.clips).toBe(same)
  })

  it('handles an empty track and switching presets clears the previous one', () => {
    expect(applySubtitlePresetToClips([], 'box')).toEqual({ clips: [], changed: 0 })
    const outlined = applySubtitlePresetToClips(clips, 'outline').clips
    const boxed = applySubtitlePresetToClips(outlined, 'box').clips
    expect(boxed[1]!.style).toMatchObject({ backgroundColor: '#000000', backgroundOpacity: 0.6, boxPadding: 8 })
    // 描边是上一套留下的，必须清掉（否则底色块外面还挂一圈黑边）
    expect(boxed[1]!.style?.outlineWidth).toBeUndefined()
    expect(boxed[1]!.style?.outlineColor).toBeUndefined()
  })

  it('reads back which preset a style belongs to', () => {
    expect(subtitlePresetOf(undefined)).toBe('plain')
    expect(subtitlePresetOf({ color: '#ffffff' })).toBe('plain')
    expect(subtitlePresetOf({ outlineWidth: 4 })).toBe('outline')
    // 描边优先：两套字段都在时按描边算，与单条按钮高亮同口径
    expect(subtitlePresetOf({ outlineWidth: 2, backgroundColor: '#000000' })).toBe('outline')
    expect(subtitlePresetOf({ backgroundColor: '#000000', backgroundOpacity: 0.6 })).toBe('box')
    // 花字与描边都带描边宽度：精确比对要先命中花字，而不是回落成描边
    expect(subtitlePresetOf({ color: '#ffe14d', outlineColor: '#2b1400', outlineWidth: 8 })).toBe('flower')
    expect(subtitlePresetOf(applySubtitlePreset({ fontSize: 40 }, 'flower'))).toBe('flower')
    // 竖屏安全区与描边只差字号/位置：套用后的完整样式必须反查成版式模板本身
    expect(subtitlePresetOf(applySubtitlePreset({ fontSize: 40 }, 'vertical'))).toBe('vertical')
    expect(normalizeSubtitleStyle({ position: 'bottom-safe' }, 'c1')).toEqual({ position: 'bottom-safe' })
  })
})
