/**
 * 逐行配音领域层：台词拆解（`dub-lines.ts`）与音频轨排布（`audio-track.ts`）。
 *
 * 钉住的都是「写错就会静默出错」的点：
 * 1. 说话人前缀只认显式冒号，绝不把台词首词当人名；
 * 2. 引号包裹的台词要剥干净，字数按净台词算；
 * 3. 无台词的镜头进 `silentShots`，不占行；
 * 4. 音频起点对齐画面片段、时长不超过镜头；
 * 5. 已有同镜音频片段时跳过，重复点击不堆副本；
 * 6. 没有可铺行时返回**同一个** tracks 数组（调用方据此跳过落库）。
 */
import { describe, expect, it } from 'vitest'
import type { ShotRecord } from '../src/workbench/episodes.ts'
import type { TimelineTrack } from '../src/workbench/timeline.ts'
import { planDubAudioTrack, videoStartsByShot, overdubOverflowMs } from '../src/workbench/audio-track.ts'
import { planDubLines, splitDialogue } from '../src/workbench/dub-lines.ts'

function shot(id: string, order: number, dialogue?: string, durationSec = 3): ShotRecord {
  return {
    id, order, durationSec,
    imagePrompt: `img-${id}`, videoPrompt: `vid-${id}`,
    refs: [],
    ...dialogue === undefined ? {} : { dialogue },
  }
}

describe('splitDialogue', () => {
  it('拆出显式说话人前缀', () => {
    expect(splitDialogue('林夏：快走，别回头')).toEqual({ speaker: '林夏', text: '快走，别回头' })
    expect(splitDialogue('旁白: 这是最后一场雨')).toEqual({ speaker: '旁白', text: '这是最后一场雨' })
  })

  it('剥掉包裹的引号，且引号与说话人前缀可叠加', () => {
    expect(splitDialogue('“快走”').text).toBe('快走')
    expect(splitDialogue('林夏：“快走”')).toEqual({ speaker: '林夏', text: '快走' })
    expect(splitDialogue('「他说『别动』」').text).toBe('他说『别动』')
  })

  it('没有冒号就不猜说话人（避免了把台词首词当人名）', () => {
    expect(splitDialogue('快走 别回头')).toEqual({ text: '快走 别回头' })
    expect(splitDialogue('但是，我不同意')).toEqual({ text: '但是，我不同意' })
  })

  it('冒号后面为空时退回原句，不产出空台词', () => {
    expect(splitDialogue('林夏：')).toEqual({ text: '林夏：' })
  })
})

describe('planDubLines', () => {
  it('按镜号排序，无台词的镜头进 silentShots 且不占行', () => {
    const plan = planDubLines([
      shot('s3', 3, '第三句'),
      shot('s1', 1, '第一句'),
      shot('s2', 2),
      shot('s4', 4, '   '),
    ])
    expect(plan.lines.map(line => line.shotId)).toEqual(['s1', 's3'])
    expect(plan.silentShots).toEqual(['s2', 's4'])
    expect(plan.lines[0]!.id).toBe('dub-s1')
    expect(plan.lines[0]!.slotMs).toBe(3000)
  })

  it('字数按净台词算，说话人前缀不计入', () => {
    const plan = planDubLines([shot('s1', 1, '林夏：快走')])
    expect(plan.lines[0]!.text).toBe('快走')
    expect(plan.lines[0]!.chars).toBe(2)
    expect(plan.totalChars).toBe(2)
  })

  it('结构化 speaker 优先于台词前缀，台词仍按同一口径洗干净', () => {
    // 镜头带 speaker 字段时不再靠前缀猜；台词里的显式前缀照样剥掉（复用 splitDialogue）
    const plan = planDubLines([
      { ...shot('s1', 1, '林夏：快走'), speaker: '旁白' },
      { ...shot('s2', 2, '你终于来了'), speaker: '林夏' },
    ])
    expect(plan.lines[0]!.speaker).toBe('旁白')
    expect(plan.lines[0]!.text).toBe('快走')
    expect(plan.lines[1]!.speaker).toBe('林夏')
    expect(plan.lines[1]!.text).toBe('你终于来了')
  })

  it('估算明显长于镜头时给 long 提醒，短很多时给 short', () => {
    const long = planDubLines([shot('s1', 1, '这是一句非常非常非常长的台词，怎么也念不完，还要继续念', 2)])
    expect(long.lines[0]!.warning).toBe('long')
    const short = planDubLines([shot('s2', 2, '嗯', 10)])
    expect(short.lines[0]!.warning).toBe('short')
    const fit = planDubLines([shot('s3', 3, '一二三四五六七八九', 2)])
    expect(fit.lines[0]!.warning).toBeUndefined()
  })
})

describe('planDubAudioTrack', () => {
  const videoTracks: TimelineTrack[] = [{
    id: 'track-video', kind: 'video',
    clips: [
      { id: 'clip-shot-s1', shotId: 's1', startMs: 0, durationMs: 4000, assetPath: '/outputs/s1.mp4' },
      { id: 'clip-shot-s2', shotId: 's2', startMs: 4000, durationMs: 3000, assetPath: '/outputs/s2.mp4' },
    ],
  }]

  it('音频起点对齐画面片段，时长不超过镜头时长', () => {
    const starts = videoStartsByShot(videoTracks)
    const plan = planDubAudioTrack({
      tracks: videoTracks,
      videoStartByShot: starts,
      shotSlotMs: { s1: 4000, s2: 3000 },
      audios: [
        { shotId: 's1', path: '/outputs/d1.mp3', durationMs: 2500 },
        // 音频比画面长：裁到镜头时长，避免挤压下一句
        { shotId: 's2', path: '/outputs/d2.mp3', durationMs: 5000 },
      ],
    })
    expect(plan.added).toBe(2)
    const audio = plan.tracks.find(track => track.kind === 'audio')!
    expect(audio.clips.map(clip => [clip.shotId, clip.startMs, clip.durationMs])).toEqual([
      ['s1', 0, 2500],
      ['s2', 4000, 3000],
    ])
    // 原视频轨未被改动（同一个对象）
    expect(plan.tracks.find(track => track.kind === 'video')).toBe(videoTracks[0])
  })

  it('重复铺同一批音频：跳过已有片段，且不落库（返回同一数组）', () => {
    const first = planDubAudioTrack({
      tracks: videoTracks, videoStartByShot: videoStartsByShot(videoTracks), shotSlotMs: { s1: 4000 },
      audios: [{ shotId: 's1', path: '/outputs/d1.mp3', durationMs: 2000 }],
    })
    const second = planDubAudioTrack({
      tracks: first.tracks, videoStartByShot: videoStartsByShot(first.tracks), shotSlotMs: { s1: 4000 },
      audios: [{ shotId: 's1', path: '/outputs/d1.mp3', durationMs: 2000 }],
    })
    expect(second.tracks).toBe(first.tracks)
    expect(second.added).toBe(0)
    expect(second.skipped).toBe(1)
  })

  it('没有画面片段时按顺序接在音频轨末尾', () => {
    const plan = planDubAudioTrack({
      tracks: [], videoStartByShot: {}, audios: [
        { shotId: 's1', path: '/outputs/d1.mp3', durationMs: 1200 },
        { shotId: 's2', path: '/outputs/d2.mp3', durationMs: 900 },
      ],
    })
    const audio = plan.tracks.find(track => track.kind === 'audio')!
    expect(audio.clips.map(clip => [clip.shotId, clip.startMs])).toEqual([['s1', 0], ['s2', 1200]])
    // 新建轨道用固定 id：导出与界面都按它找
    expect(audio.id).toBe('track-audio')
  })

  it('无画面片段的音频接在音频轨末尾，不重叠、不拖到画面之外', () => {
    const tracks: TimelineTrack[] = [{
      id: 'track-video', kind: 'video',
      clips: [
        { id: 'clip-shot-s1', shotId: 's1', startMs: 0, durationMs: 3000, assetPath: '/outputs/s1.mp4' },
        // s3 的画面在 3000 起：s2 没有画面，若把它的音频塞进 0~3000 会盖住 s1 的画面
        { id: 'clip-shot-s3', shotId: 's3', startMs: 3000, durationMs: 2000, assetPath: '/outputs/s3.mp4' },
      ],
    }]
    const plan = planDubAudioTrack({
      tracks, videoStartByShot: videoStartsByShot(tracks),
      audios: [
        { shotId: 's1', path: '/outputs/d1.mp3', durationMs: 3000 },
        // s2 还没有画面片段：延后到对齐行之后接上（voice-over），不覆盖 s1/s3 的画面
        { shotId: 's2', path: '/outputs/d2.mp3', durationMs: 2000 },
        { shotId: 's3', path: '/outputs/d3.mp3', durationMs: 1000 },
      ],
    })
    const audio = plan.tracks.find(track => track.kind === 'audio')!
    expect(audio.clips.map(clip => [clip.shotId, clip.startMs])).toEqual([['s1', 0], ['s3', 3000], ['s2', 4000]])
  })

  it('空路径与无效时长不铺', () => {
    const plan = planDubAudioTrack({
      tracks: videoTracks, videoStartByShot: videoStartsByShot(videoTracks),
      audios: [
        { shotId: 's1', path: '   ', durationMs: 1000 },
        { shotId: 's2', path: '/outputs/d2.mp3', durationMs: 0 },
      ],
    })
    expect(plan.added).toBe(0)
    expect(plan.tracks).toBe(videoTracks)
  })

  it('音频超出画面总长时给出越界毫秒', () => {
    const plan = planDubAudioTrack({
      tracks: videoTracks, videoStartByShot: {}, audios: [
        { shotId: 's9', path: '/outputs/long.mp3', durationMs: 9000 },
      ],
    })
    expect(overdubOverflowMs(plan.tracks)).toBe(2000)
  })
})
