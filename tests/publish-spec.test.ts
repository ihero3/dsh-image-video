/**
 * 发布规格（`P2-4`）：平台表 / 文件名规范 / 元数据模板 / 交付清单 / 入参校验。
 *
 * 这一层全是纯函数——平台规格会变，改表就该有单测立刻指出哪里越界。
 */
import { describe, expect, it } from 'vitest'
import { EXPORT_DIMENSION_RANGE, EXPORT_FRAME_RATES } from '../src/workbench/timeline.ts'
import {
  FILE_NAME_MAX, PLATFORM_IDS, PUBLISH_PLATFORMS, PUBLISH_PLATFORM_REV,
  buildPublishFileName, buildPublishMeta, charCount, normalizePublishRequest, normalizeTags,
  planPublishBundle, resolvePlatform, sanitizeFileNamePart, truncateChars,
} from '../src/workbench/publish-spec.ts'

describe('platform presets (P2-4)', () => {
  it('keeps every preset inside the export dimension range with even sizes', () => {
    for (const platform of PUBLISH_PLATFORMS) {
      for (const size of [platform.width, platform.height, platform.coverWidth, platform.coverHeight]) {
        expect(size % 2).toBe(0)
        expect(size).toBeGreaterThanOrEqual(EXPORT_DIMENSION_RANGE.min)
        expect(size).toBeLessThanOrEqual(EXPORT_DIMENSION_RANGE.max)
      }
      expect(EXPORT_FRAME_RATES).toContain(platform.frameRate)
    }
    expect(PUBLISH_PLATFORM_REV).toMatch(/^\d{4}-\d{2}-\d{2}$/u)
  })

  it('maps each platform to an export preset it can actually reach', () => {
    // generic 不覆盖用户选择；其余都要有档位映射，否则「选了抖音还是 720p 横屏」
    expect(resolvePlatform('generic').exportSelection).toBeUndefined()
    for (const id of PLATFORM_IDS.filter(id => id !== 'generic')) {
      const platform = resolvePlatform(id)
      expect(platform.exportSelection).toBeDefined()
      expect(['480', '768', '1080', '2k']).toContain(platform.exportSelection!.resolution)
    }
  })

  it('rejects unknown platform ids with the allowed list', () => {
    expect(() => resolvePlatform('weibo')).toThrow(/没有平台预设 weibo；可选：/u)
  })
})

describe('publish file names (P2-4)', () => {
  it('builds project-episode-platform names without separators', () => {
    const name = buildPublishFileName({
      project: '霓虹雨夜', episode: '第1集 雨夜/初遇', platform: resolvePlatform('douyin'),
    })
    expect(name).toBe('霓虹雨夜-第1集-雨夜-初遇-douyin.mp4')
    expect(name).not.toMatch(/[\\/]/u)
  })

  it('strips reserved characters and keeps Chinese readable', () => {
    expect(sanitizeFileNamePart('  a/b\\c:d*e?f"g<h>i|j  ')).toBe('a-b-c-d-e-f-g-h-i-j')
    // 全角冒号在三大平台上都是合法文件名字符，按「保留可读性」原样留着，不折成横线
    expect(sanitizeFileNamePart('雨夜：初遇')).toBe('雨夜：初遇')
    expect(sanitizeFileNamePart('...')).toBe('')
  })

  it('caps the total length and never returns an empty name', () => {
    const long = buildPublishFileName({ project: '长'.repeat(200), episode: '集'.repeat(200), extension: 'mp4' })
    expect([...long.replace(/\.mp4$/u, '')].length).toBeLessThanOrEqual(FILE_NAME_MAX)
    expect(buildPublishFileName({})).toBe('export.mp4')
    expect(buildPublishFileName({ project: '///' })).toBe('export.mp4')
  })

  it('drops the project prefix when the episode name already starts with it', () => {
    // 默认时间轴名就是「<项目>-成片」：不去重会拼成 `霓虹雨夜-霓虹雨夜-成片`
    expect(buildPublishFileName({ project: '霓虹雨夜', episode: '霓虹雨夜-成片' })).toBe('霓虹雨夜-成片.mp4')
    expect(buildPublishFileName({ project: '霓虹雨夜', episode: '第1集' })).toBe('霓虹雨夜-第1集.mp4')
  })

  it('appends slice variants so multi-ratio exports do not overwrite each other', () => {
    const platform = resolvePlatform('douyin')
    expect(buildPublishFileName({ project: '片', platform, variant: '9x16' })).toBe('片-douyin-9x16.mp4')
    expect(buildPublishFileName({ project: '片', platform, variant: '9x16', extension: 'jpg' })).toBe('片-douyin-9x16.jpg')
  })
})

describe('publish meta (P2-4)', () => {
  it('fills placeholders and falls back to project + episode when the title is empty', () => {
    const meta = buildPublishMeta(
      { platform: resolvePlatform('bilibili'), title: '{project} · {episode}', tags: ['#科幻', '科幻', '  '] },
      { project: '霓虹雨夜', episode: '第1集', date: '2026-12-04', shots: 6 },
    )
    expect(meta.title).toBe('霓虹雨夜 · 第1集')
    // `#科幻` 与 `科幻` 归一化后是同一个话题，重复的要去掉
    expect(meta.tags).toEqual(['科幻'])
    expect(meta.warnings).toEqual([])

    const empty = buildPublishMeta({ platform: resolvePlatform('douyin') }, { project: '霓虹雨夜', episode: '第1集' })
    expect(empty.title).toBe('霓虹雨夜 第1集')
    const nothing = buildPublishMeta({ platform: resolvePlatform('douyin') })
    expect(nothing.title).toBe('未命名成片')
  })

  it('warns instead of silently truncating over-limit copy', () => {
    const platform = resolvePlatform('channels')
    const long = '标'.repeat(platform.titleMax + 5)
    const meta = buildPublishMeta({ platform, title: long, tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'] })
    // 原文保持不动：悄悄截断会让用户以为发出去的是整句
    expect(meta.title).toBe(long)
    const titleWarning = meta.warnings.find(warning => warning.field === 'title')
    expect(titleWarning?.message).toContain(String(platform.titleMax))
    expect([...titleWarning!.suggestion!].length).toBe(platform.titleMax)
    expect(meta.warnings.some(warning => warning.field === 'tags')).toBe(true)
  })

  it('flags placeholders it could not fill', () => {
    const meta = buildPublishMeta({ platform: resolvePlatform('douyin'), title: '{shots} 个镜头', description: '{unknown}' })
    // `{unknown}` 不在占位符表里，原样保留且不当成错误
    expect(meta.description).toBe('{unknown}')
    expect(meta.warnings.some(warning => warning.message.includes('{shots}'))).toBe(true)
    expect(meta.warnings.some(warning => warning.message.includes('{unknown}'))).toBe(false)
  })

  it('counts characters, not bytes (Chinese 1 char = 1)', () => {
    expect(charCount('霓虹雨夜')).toBe(4)
    expect(charCount('abc')).toBe(3)
    expect(truncateChars('霓虹雨夜', 2)).toBe('霓虹')
    expect(normalizeTags(['#a b', 'a b', '#', ''])).toEqual(['ab'])
  })
})

describe('publish bundle (P2-4)', () => {
  it('lists video, cover, subtitle, slices and manifest in delivery order', () => {
    const bundle = planPublishBundle({
      platform: resolvePlatform('douyin'), project: '霓虹雨夜', episode: '第1集', hasSubtitles: true, slices: ['16:9'],
    })
    expect(bundle.map(file => file.kind)).toEqual(['video', 'cover', 'subtitle', 'slice', 'manifest'])
    expect(bundle[0]!.fileName).toBe('霓虹雨夜-第1集-douyin.mp4')
    expect(bundle[1]!.fileName).toBe('霓虹雨夜-第1集-douyin.jpg')
    expect(bundle[2]!.fileName).toBe('霓虹雨夜-第1集-douyin.srt')
    expect(bundle[3]!.fileName).toBe('霓虹雨夜-第1集-douyin-16x9.mp4')
    expect(bundle[4]!.fileName).toBe('霓虹雨夜-第1集-douyin.json')
  })

  it('skips the subtitle entry when the timeline has none', () => {
    const bundle = planPublishBundle({ platform: resolvePlatform('youtube'), hasSubtitles: false })
    expect(bundle.some(file => file.kind === 'subtitle')).toBe(false)
    expect(bundle.map(file => file.kind)).toEqual(['video', 'cover', 'manifest'])
  })
})

describe('publish request validation (P2-4)', () => {
  it('accepts a minimal request and drops empty optionals', () => {
    expect(normalizePublishRequest({ platform: 'douyin' })).toEqual({ platform: 'douyin' })
    expect(normalizePublishRequest(undefined)).toBeUndefined()
  })

  it('rejects path separators in a custom file name (RPC payload is untrusted)', () => {
    expect(() => normalizePublishRequest({ platform: 'douyin', fileName: '../evil.mp4' })).toThrow(/路径分隔符/u)
    expect(() => normalizePublishRequest({ platform: 'douyin', fileName: 'ok.mp4' })).not.toThrow()
  })

  it('rejects wrong types and negative cover positions', () => {
    expect(() => normalizePublishRequest({ platform: 'douyin', tags: 'a,b' })).toThrow(/字符串数组/u)
    expect(() => normalizePublishRequest({ platform: 'douyin', coverAtMs: -1 })).toThrow(/非负数字/u)
    expect(() => normalizePublishRequest({ platform: 'douyin', title: 42 })).toThrow(/必须是字符串/u)
    expect(normalizePublishRequest({ platform: 'douyin', coverAtMs: 1500.4 })?.coverAtMs).toBe(1500)
  })
})
