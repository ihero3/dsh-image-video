/**
 * P1-3 音频波形：采样折桶 / 多声道折叠 / 缓存键 / 片段内切片。
 * 这些是纯计算，界面只负责把结果画到 canvas——所以正确性必须在这里锁住。
 */
import { describe, expect, it } from 'vitest'
import {
  MAX_WAVEFORM_BUCKETS, computeWaveformPeaks, sliceWaveform, toMonoSamples, waveformCacheKey,
} from '../src/workbench/waveform.ts'

describe('computeWaveformPeaks (P1-3)', () => {
  it('keeps the loudest sample of each bucket and clamps to 1', () => {
    const samples = new Float32Array([0, 0.5, -0.9, 0.1, 1.4, -0.2])
    const peaks = computeWaveformPeaks(samples, 3)
    expect(peaks).toHaveLength(3)
    expect(peaks[0]).toBeCloseTo(0.5, 5)
    expect(peaks[1]).toBeCloseTo(0.9, 5)
    // 超过 1 的采样夹到 1（削波不该把波形画出画布）
    expect(peaks[2]).toBe(1)
  })

  it('handles empty audio and degenerate bucket counts', () => {
    expect(computeWaveformPeaks(new Float32Array(0), 4)).toEqual([0, 0, 0, 0])
    expect(computeWaveformPeaks(new Float32Array([0.3]), 0)[0]).toBeCloseTo(0.3, 5)
    expect(computeWaveformPeaks(new Float32Array([0.3, 0.6]), MAX_WAVEFORM_BUCKETS * 5)).toHaveLength(MAX_WAVEFORM_BUCKETS)
  })

  it('folds interleaved channels to a single mono track by peak', () => {
    const stereo = new Float32Array([0.1, -0.8, 0.5, 0.2])
    const folded = Array.from(toMonoSamples(stereo, 2))
    expect(folded[0]).toBeCloseTo(0.8, 5)
    expect(folded[1]).toBeCloseTo(0.5, 5)
    // 单声道原样返回（不重新量化，避免 Float32 往返掉精度）
    expect(Array.from(toMonoSamples(new Float32Array([0.1, 0.2]), 1))[0]).toBeCloseTo(0.1, 6)
  })
})

describe('waveform slicing and cache (P1-3)', () => {
  it('takes the part of the asset the clip actually uses', () => {
    const peaks = new Array<number>(100).fill(0)
    for (let index = 50; index < 60; index += 1) peaks[index] = 1
    const slice = sliceWaveform(peaks, 10_000, 5_000, 1_000, 10)
    // 素材后一半的 10% → 命中有声那一段
    expect(Math.max(...slice)).toBe(1)
    // 入点 0 且时长 = 全片 → 从头到尾都覆盖
    const full = sliceWaveform(peaks, 10_000, 0, 10_000, 100)
    expect(full.filter(value => value > 0)).toHaveLength(10)
    expect(sliceWaveform([], 10_000, 0, 1_000, 6)).toEqual([0, 0, 0, 0, 0, 0])
    expect(sliceWaveform(peaks, 0, 0, 1_000, 3)).toEqual([0, 0, 0])
  })

  it('keys the cache by file name and bucket count (not by clip id)', () => {
    expect(waveformCacheKey('/a/b/take-1.wav', 240)).toBe('take-1.wav@240')
    expect(waveformCacheKey('D:\\outputs\\take-1.wav', 240)).toBe('take-1.wav@240')
    expect(waveformCacheKey('/a/b/take-1.wav', 480)).not.toBe(waveformCacheKey('/a/b/take-1.wav', 240))
  })
})
