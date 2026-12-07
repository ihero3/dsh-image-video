/**
 * P1-3 字体族 / LUT 的渲染参数（纯函数）：
 * 自定义字体与 LUT 只在导出时生效，这里钉住「有文件就用、没文件就退回」的参数拼装。
 * 文件存在性由 RenderService.start 校验（缺失给 warnings），不在这个用例里重复。
 */
import { describe, expect, it } from 'vitest'
import { buildRenderArgs, freezeTimeline } from '../src/media/render.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

function timeline(withSubtitle: boolean, withColor: boolean): TimelineRecord {
  return {
    schemaVersion: 3, id: 'tml-fl', projectId: 'prj-1', name: '字体与LUT', frameRate: 30,
    burnSubtitles: withSubtitle,
    tracks: [
      {
        id: 'v1', kind: 'video',
        clips: [{
          id: 'c1', assetPath: '/tmp/a.mp4', startMs: 0, durationMs: 1000,
          ...withColor ? { color: { preset: 'warm', lutFile: 'film.cube' } } : {},
        }],
      },
      ...withSubtitle
        ? [{
            id: 's1', kind: 'subtitle' as const,
            clips: [{
              id: 'sub1', text: '测试字幕', startMs: 0, durationMs: 1000,
              style: { fontSize: 32, fontFile: 'C:\\Windows\\Fonts\\msyh.ttc' },
            }],
          }]
        : [],
    ],
    createdAt: '', updatedAt: '',
  }
}

describe('字幕字体族渲染参数 (P1-3)', () => {
  it('片段指定且文件存在时用自定义 fontfile', () => {
    const args = buildRenderArgs(freezeTimeline(timeline(true, false)), {
      outputPath: '/tmp/out.mp4', fontFile: '/System/PingFang.ttc',
      clipFontFiles: { sub1: 'C:\\Windows\\Fonts\\msyh.ttc' },
    })
    const joined = args.join(' ')
    // escapeDrawtext 会把冒号转成 \: —— ffmpeg filter_complex 里冒号是参数分隔符
    expect(joined).toContain("fontfile='C\\:\\\\Windows\\\\Fonts\\\\msyh.ttc'")
    expect(joined).not.toContain('/System/PingFang.ttc')
  })

  it('文件缺失（不在表里）退回全局字体，不出现无效 fontfile', () => {
    const args = buildRenderArgs(freezeTimeline(timeline(true, false)), {
      outputPath: '/tmp/out.mp4', fontFile: '/System/PingFang.ttc', clipFontFiles: {},
    })
    expect(args.join(' ')).toContain("fontfile='/System/PingFang.ttc'")
  })

  it('没开字幕烧录时不带 drawtext，也不受自定义字体影响', () => {
    const args = buildRenderArgs(freezeTimeline(timeline(false, false)), {
      outputPath: '/tmp/out.mp4', clipFontFiles: { sub1: 'x.ttf' },
    })
    expect(args.join(' ')).not.toContain('drawtext')
  })
})

describe('自定义 LUT 渲染参数 (P1-3)', () => {
  it('片段带 lutFile 且文件存在时拼进 lut3d 滤镜（在调色之后）', () => {
    const args = buildRenderArgs(freezeTimeline(timeline(false, true)), {
      outputPath: '/tmp/out.mp4',
      clipLutFiles: { c1: '/outputs/film.cube' },
    })
    const joined = args.join(' ')
    expect(joined).toContain("lut3d=file='/outputs/film.cube'")
    // 预设调色仍在（LUT 是叠加不是替换）
    expect(joined).toContain('colorbalance=')
    expect(joined.indexOf('colorbalance=')).toBeLessThan(joined.indexOf('lut3d='))
  })

  it('LUT 文件缺失（不在表里）不拼 lut3d，但保留预设调色', () => {
    const args = buildRenderArgs(freezeTimeline(timeline(false, true)), {
      outputPath: '/tmp/out.mp4', clipLutFiles: {},
    })
    const joined = args.join(' ')
    expect(joined).not.toContain('lut3d=')
    expect(joined).toContain('colorbalance=')
  })

  it('无调色的片段不带任何 colorbalance/lut3d（旧时间轴字节不变）', () => {
    const args = buildRenderArgs(freezeTimeline(timeline(false, false)), { outputPath: '/tmp/out.mp4' })
    const joined = args.join(' ')
    expect(joined).not.toContain('colorbalance=')
    expect(joined).not.toContain('lut3d=')
  })
})
