/**
 * 关键帧缓动（`P2`）：把线性插值升级成二次缓动，预览与导出必须同一条曲线。
 *
 * 三层证据：
 * ① 域层：`ease` 是加法字段（缺省不写、旧文档零迁移），白名单之外一律拒；
 * ② 插值：`easeRatio` 与 `interpolateKeyframes` 的数值在半程点上有确定结果；
 * ③ 表达式：`keyframeExpression` 生成的四则运算与插值同形，并用真机 ffmpeg 跑一遍
 *    含嵌套 `if` 的表达式，确认滤镜参数能被解析（预览顺滑、成片却报错是最难查的那类问题）。
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  easeRatio, interpolateKeyframes, keyframeExpression, normalizeKeyframes, type ClipKeyframe,
} from '../src/workbench/clip-effects.ts'
import { FFMPEG } from './ffmpeg-path.ts'

const dirs: string[] = []
afterAll(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true, maxRetryDelay: 50, maxRetries: 5 }))) })

/** 0 → 1000ms，不透明度 0 → 1。 */
function fade(ease?: ClipKeyframe['ease']): ClipKeyframe[] {
  return [
    { atMs: 0, opacity: 0, ...ease === undefined ? {} : { ease } },
    { atMs: 1000, opacity: 1 },
  ]
}

describe('ease 字段归一化', () => {
  it('三种缓动都接受；缺省不写字段（旧文档零差异）', () => {
    for (const ease of ['in', 'out', 'in-out'] as const) {
      expect(normalizeKeyframes([{ atMs: 0, opacity: 0, ease }], 'c', 1000)[0]!.ease).toBe(ease)
    }
    expect('ease' in normalizeKeyframes([{ atMs: 0, opacity: 0 }], 'c', 1000)[0]!).toBe(false)
  })

  it('白名单之外的取值直接拒收', () => {
    expect(() => normalizeKeyframes([{ atMs: 0, opacity: 0, ease: 'bounce' }], 'c', 1000)).toThrow(/ease/)
    expect(() => normalizeKeyframes([{ atMs: 0, opacity: 0, ease: 1 }], 'c', 1000)).toThrow(/ease/)
  })
})

describe('easeRatio 与插值', () => {
  it('半程点：缓入 0.25、缓出 0.75、缓入缓出 0.5、线性 0.5', () => {
    expect(easeRatio(0.5, 'in')).toBeCloseTo(0.25)
    expect(easeRatio(0.5, 'out')).toBeCloseTo(0.75)
    expect(easeRatio(0.5, 'in-out')).toBeCloseTo(0.5)
    expect(easeRatio(0.5, undefined)).toBeCloseTo(0.5)
    // 越界进度夹到 0–1（缓动不能把值带出两端）
    expect(easeRatio(-1, 'in')).toBe(0)
    expect(easeRatio(2, 'out')).toBe(1)
  })

  it('interpolateKeyframes 用「左侧那一帧」的缓动，四种结果符合预期', () => {
    expect(interpolateKeyframes(fade(), 'opacity', 500)).toBeCloseTo(0.5)
    expect(interpolateKeyframes(fade('in'), 'opacity', 500)).toBeCloseTo(0.25)
    expect(interpolateKeyframes(fade('out'), 'opacity', 500)).toBeCloseTo(0.75)
    expect(interpolateKeyframes(fade('in-out'), 'opacity', 500)).toBeCloseTo(0.5)
    // 两端点不受缓动影响
    expect(interpolateKeyframes(fade('in'), 'opacity', 0)).toBe(0)
    expect(interpolateKeyframes(fade('in'), 'opacity', 1000)).toBe(1)
  })

  it('缓动只作用于它所在的那一段', () => {
    const frames: ClipKeyframe[] = [
      { atMs: 0, opacity: 0 },
      { atMs: 1000, opacity: 1, ease: 'in' },
      { atMs: 2000, opacity: 0 },
    ]
    // 第一段线性；第二段缓入（半程只走 25%）
    expect(interpolateKeyframes(frames, 'opacity', 500)).toBeCloseTo(0.5)
    expect(interpolateKeyframes(frames, 'opacity', 1500)).toBeCloseTo(0.75)
  })
})

describe('keyframeExpression 与缓动同形', () => {
  it('没有 ease 时表达式逐字节同旧版（线性）', () => {
    expect(keyframeExpression(fade(), 'opacity')).toBe('if(lt(t,0),0,if(lt(t,1),0+1*(t-0)/1,1))')
  })

  it('缓入 / 缓出 / 缓入缓出各自出现在表达式里', () => {
    expect(keyframeExpression(fade('in'), 'opacity')).toContain('((t-0)/1)*((t-0)/1)')
    expect(keyframeExpression(fade('out'), 'opacity')).toContain('1-(1-(t-0)/1)*(1-(t-0)/1)')
    expect(keyframeExpression(fade('in-out'), 'opacity')).toContain('if(lt((t-0)/1,0.5),2*((t-0)/1)*((t-0)/1)')
  })

  it('真机 ffmpeg 能解析含嵌套 if 的缓动表达式', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kf-ease-'))
    dirs.push(dir)
    const expression = keyframeExpression(
      [{ atMs: 0, volume: 1, ease: 'in-out' }, { atMs: 200, volume: 0.2 }],
      'volume',
    )
    expect(expression).toBeTruthy()
    const output = join(dir, 'ease.wav')
    await new Promise<void>((resolve, reject) => {
      execFile(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.2',
        '-af', `volume=volume='${expression}':eval=frame`, '-c:a', 'pcm_s16le', output],
        error => { error === null ? resolve() : reject(error) })
    })
  })
})
