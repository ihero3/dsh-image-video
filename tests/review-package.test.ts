/**
 * 审片包（`P2-3` L1 本地侧）：代理档位、评论锚点、清单内容、外部评论的校验与去重。
 *
 * 全是纯函数，不碰文件系统：渲不渲得出来是 `tests/render-review.test.ts` 的事，
 * 这里只钉「清单写什么、什么该拒」。
 */
import { describe, expect, it } from 'vitest'
import {
  MAX_REVIEW_BODY, MAX_REVIEW_NOTES, REVIEW_PROXY_BITRATE_KBPS,
  buildReviewFileName, buildReviewManifest, buildReviewProxyFormat, notesAt,
  parseReviewNotes, planReviewTargets,
  type ReviewManifest,
} from '../src/workbench/review-package.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

function timeline(patch: Partial<TimelineRecord> = {}): TimelineRecord {
  return {
    schemaVersion: 4, id: 'tml-1', projectId: 'prj-1', name: '第1集', frameRate: 30, burnSubtitles: false,
    exportFormat: { width: 1920, height: 1080, frameRate: 30 },
    tracks: [
      {
        id: 'v1', kind: 'video', clips: [
          { id: 'c2', shotId: 's2', assetPath: '/o/b.mp4', startMs: 3000, durationMs: 2000 },
          { id: 'c1', shotId: 's1', assetPath: '/o/a.mp4', startMs: 0, durationMs: 3000 },
        ],
      },
      { id: 'a1', kind: 'audio', clips: [{ id: 'a1c', assetPath: '/o/a.wav', startMs: 0, durationMs: 5000 }] },
      { id: 's1', kind: 'subtitle', clips: [{ id: 'sub', text: '第一句', startMs: 0, durationMs: 1200 }] },
    ],
    createdAt: '', updatedAt: '',
    ...patch,
  }
}

function manifest(overrides: Partial<TimelineRecord> = {}): ReviewManifest {
  return buildReviewManifest({
    timeline: timeline(overrides),
    project: { id: 'prj-1', name: '霓虹雨夜' },
    fileName: '霓虹雨夜-第1集-审片.mp4',
    now: () => new Date('2026-12-05T10:00:00.000Z'),
  })
}

describe('审片代理档位（buildReviewProxyFormat）', () => {
  it('横屏压到 640 宽、竖屏压到 640 高，帧率沿用时间轴', () => {
    expect(buildReviewProxyFormat(timeline())).toEqual({ width: 640, height: 360, frameRate: 30, bitrateKbps: REVIEW_PROXY_BITRATE_KBPS })
    const vertical = timeline({ exportFormat: { width: 1080, height: 1920, frameRate: 25, }, frameRate: 25 })
    expect(buildReviewProxyFormat(vertical)).toEqual({ width: 360, height: 640, frameRate: 25, bitrateKbps: REVIEW_PROXY_BITRATE_KBPS })
  })

  it('非 16:9 保持画幅比例，且宽高一律取偶（yuv420p 不收奇数）', () => {
    // 4:5 竖屏 = 1080x1350：**长边**压到 640，所以是 512x640（不是 640x800）
    expect(buildReviewProxyFormat(timeline({ exportFormat: { width: 1080, height: 1350, frameRate: 30 } })))
      .toMatchObject({ width: 512, height: 640 })
    // 1:1 = 1080x1080 → 640x640
    expect(buildReviewProxyFormat(timeline({ exportFormat: { width: 1080, height: 1080, frameRate: 30 } })))
      .toMatchObject({ width: 640, height: 640 })
    // 源本身是 320x181（奇数高）→ 目标也必须是偶数
    const odd = buildReviewProxyFormat(timeline({ exportFormat: { width: 320, height: 181, frameRate: 30 } }))
    expect(odd.height % 2).toBe(0)
    expect(odd.width % 2).toBe(0)
  })
})

describe('审片锚点（planReviewTargets）', () => {
  it('只取视频轨，按起点排序，有 shotId 的算分镜、没有的算片段', () => {
    const targets = planReviewTargets(timeline({
      tracks: [
        { id: 'v1', kind: 'video', clips: [
          { id: 'c3', assetPath: '/o/c.mp4', startMs: 4000, durationMs: 1000 },
          { id: 'c1', shotId: 's1', assetPath: '/o/a.mp4', startMs: 0, durationMs: 3000 },
        ] },
        { id: 'a1', kind: 'audio', clips: [{ id: 'a1c', assetPath: '/o/a.wav', startMs: 0, durationMs: 9000 }] },
      ],
    }))
    expect(targets).toEqual([
      { targetKind: 'shot', targetId: 's1', index: 1, startMs: 0, endMs: 3000 },
      { targetKind: 'clip', targetId: 'c3', index: 2, startMs: 4000, endMs: 5000 },
    ])
  })

  it('变速片段用时间轴占用（durationMs / speed），不是源内时长', () => {
    const [target] = planReviewTargets(timeline({
      tracks: [{ id: 'v1', kind: 'video', clips: [
        { id: 'c1', shotId: 's1', assetPath: '/o/a.mp4', startMs: 0, durationMs: 4000, speed: 2 },
      ] }],
    }))
    // 源内 4000ms 按 2 倍速播 → 时间轴上只占 2000ms
    expect(target?.endMs).toBe(2000)
  })

  it('空时间轴给空数组（调用方据此拒绝生成）', () => {
    expect(planReviewTargets(timeline({ tracks: [] }))).toEqual([])
  })
})

describe('审片清单（buildReviewManifest）', () => {
  it('代理、字幕、锚点、时长都写进去；有字幕才给 srt 文件名', () => {
    const review = manifest()
    expect(review.kind).toBe('review-package')
    expect(review.exportedAt).toBe('2026-12-05T10:00:00.000Z')
    expect(review.proxy).toEqual({ fileName: '霓虹雨夜-第1集-审片.mp4', width: 640, height: 360, bitrateKbps: REVIEW_PROXY_BITRATE_KBPS })
    // 与成片同基名：proxy / srt / review.json 是一组
    expect(review.subtitle).toEqual({ fileName: '霓虹雨夜-第1集-审片.srt' })
    // 时长按时间轴占用算（视频到 5000ms）
    expect(review.timeline.durationMs).toBe(5000)
    expect(review.targets.map(target => target.targetId)).toEqual(['s1', 's2'])
    expect(review.notes).toEqual([])
  })

  it('没有字幕片段时 subtitle 是 null，不写一个不存在的文件名', () => {
    const review = manifest({ tracks: [{ id: 'v1', kind: 'video', clips: [{ id: 'c1', assetPath: '/o/a.mp4', startMs: 0, durationMs: 1000 }] }] })
    expect(review.subtitle).toBeNull()
  })

  it('再次导出时带上已有评论，不覆盖评审人写过的东西', () => {
    const review = buildReviewManifest({
      timeline: timeline(), project: { id: 'prj-1', name: '霓虹雨夜' }, fileName: 'x.mp4',
      existing: [{ id: 'n1', targetKind: 'shot', targetId: 's1', author: '导演', body: '这里再慢一点' }],
    })
    expect(review.notes).toHaveLength(1)
  })

  it('文件名去掉非法字符（只给文件名，不含路径）', () => {
    // `safeName` 会把 `/`、`：`、空格统一换成 `-`（与项目包目录名同一口径）
    expect(buildReviewFileName({ projectName: '霓虹/雨夜', timelineName: '第 1 集：开篇' })).toBe('霓虹-雨夜-第-1-集-开篇-审片.mp4')
  })
})

describe('评论回传（parseReviewNotes）', () => {
  const base = manifest()

  it('合法评论全部收下，时间码取整、缺作者记「匿名」', () => {
    const result = parseReviewNotes([
      { targetKind: 'shot', targetId: 's2', atMs: 3120.6, author: '剪辑', body: ' 这一刀太快 ' },
      { targetKind: 'timeline', body: '整体节奏可以', createdAt: '2026-12-05T09:00:00.000Z' },
    ], base)
    expect(result.added).toBe(2)
    expect(result.rejected).toEqual([])
    expect(result.notes[0]).toMatchObject({ targetKind: 'shot', targetId: 's2', atMs: 3121, author: '剪辑', body: '这一刀太快' })
    expect(result.notes[1]).toMatchObject({ targetKind: 'timeline', targetId: 'timeline', author: '匿名' })
    expect(result.notes[1]?.createdAt).toBe('2026-12-05T09:00:00.000Z')
  })

  it('时间码越界就拒，不夹到边界（夹出来是假位置）', () => {
    const result = parseReviewNotes([{ targetKind: 'timeline', targetId: 'timeline', atMs: 5999, body: '超出片尾' }], base)
    expect(result.added).toBe(0)
    expect(result.rejected[0]).toMatchObject({ index: 0, reason: 'out-of-range' })
    // 边界本身是合法的
    expect(parseReviewNotes([{ targetKind: 'timeline', targetId: 'timeline', atMs: 5000, body: '正好片尾' }], base).added).toBe(1)
  })

  it('不认识的锚点拒收并说清是哪一条，不塞进「整条时间轴」凑数', () => {
    const result = parseReviewNotes([
      { targetKind: 'shot', targetId: 's9', body: '指向不存在的镜头' },
      { targetKind: 'segment', targetId: 's1', body: '锚点类型不对' },
      { body: '   ' },
      { targetKind: 'shot', targetId: 's1', body: 'x'.repeat(MAX_REVIEW_BODY + 1) },
    ], base)
    expect(result.added).toBe(0)
    expect(result.rejected.map(entry => entry.reason))
      .toEqual(['unknown-target', 'unknown-target-kind', 'empty-body', 'body-too-long'])
    // 每条都要带下标与人话，界面才能点名
    expect(result.rejected[0]?.message).toContain('第 1 条')
  })

  it('重复的（同锚点同位置同人同句）计成 duplicates，不让时间轴上叠两层', () => {
    const existing = [{ id: 'n1', targetKind: 'shot' as const, targetId: 's1', atMs: 100, author: '导演', body: '再慢一点' }]
    const result = parseReviewNotes([
      { targetKind: 'shot', targetId: 's1', atMs: 100, author: '导演', body: '再慢一点' },
      { targetKind: 'shot', targetId: 's1', atMs: 900, author: '导演', body: '再慢一点' },
    ], base, existing)
    expect(result.duplicates).toBe(1)
    expect(result.added).toBe(1)
    expect(result.notes).toHaveLength(2)
  })

  it('网页表单常返回 { notes: [...] }，两种形状都收；都不像就直接报格式错', () => {
    expect(parseReviewNotes({ notes: [{ targetKind: 'timeline', body: '好' }] }, base).added).toBe(1)
    expect(() => parseReviewNotes({ items: [] }, base)).toThrow(/格式不对/)
    expect(() => parseReviewNotes('[]', base)).toThrow(/格式不对/)
  })

  it('超过一包上限的部分拒收，不截断也不静默丢', () => {
    const many = Array.from({ length: MAX_REVIEW_NOTES + 2 }, (_, index) => ({ targetKind: 'timeline', body: `第 ${index} 条` }))
    const result = parseReviewNotes(many, base)
    expect(result.added).toBe(MAX_REVIEW_NOTES)
    expect(result.rejected.map(entry => entry.reason)).toEqual(['too-many', 'too-many'])
  })

  it('resolved 只认 true；字符串 "true" 不算', () => {
    const result = parseReviewNotes([
      { targetKind: 'timeline', body: 'a', resolved: true },
      { targetKind: 'timeline', body: 'b', resolved: 'true' },
    ], base)
    expect(result.notes[0]?.resolved).toBe(true)
    expect(result.notes[1]?.resolved).toBeUndefined()
  })
})

describe('按播放位置取评论（notesAt）', () => {
  it('命中窗口内才返回，没有时间码的整段评论不挂在任何时刻', () => {
    const notes = [
      { id: 'n1', targetKind: 'shot' as const, targetId: 's1', atMs: 1000, author: 'a', body: 'x' },
      { id: 'n2', targetKind: 'timeline' as const, targetId: 'timeline', author: 'a', body: '整段' },
    ]
    expect(notesAt(notes, 1050).map(note => note.id)).toEqual(['n1'])
    expect(notesAt(notes, 3000)).toEqual([])
  })
})
