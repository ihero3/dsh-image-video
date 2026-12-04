/**
 * P1-3 音频波形：把素材解码成峰值桶，再用 canvas 画在时间轴片段上。
 *
 * 三条取舍：
 * - **峰值只解码一次**：按 `素材名@桶数` 缓存在模块级 Map 里，切页面、拖片段都不重解码；
 *   解码失败（格式不支持、文件被删）就记成 `undefined`，不反复重试拖慢界面。
 * - **不进 React state**：桶数组挂在 ref 上，`setState` 只用来触发一次「已就绪」重绘。
 * - **画布按 CSS 像素 × dpr**：Retina 上不糊；宽度变化用 `ResizeObserver` 重画，不监听 scroll。
 */
import { useEffect, useRef, useState } from 'react'
import { computeWaveformPeaks, sliceWaveform, waveformCacheKey } from '../../workbench/waveform.ts'

/** 解码后的波形（整段素材）。 */
interface DecodedWaveform {
  readonly peaks: readonly number[]
  readonly durationMs: number
}

/** 峰值桶数：够细（时间轴片段通常 < 600px 宽），又不至于解码后占内存。 */
const PEAK_BUCKETS = 600

/** 模块级缓存：`素材名@桶数` → 解码任务（含失败结果）。 */
const waveformCache = new Map<string, Promise<DecodedWaveform | undefined>>()
/** 复用一个解码上下文：每次 `decodeAudioData` 都新建 AudioContext 会耗尽音频设备。 */
let decodeContext: AudioContext | undefined

function audioContext(): AudioContext | undefined {
  if (typeof window === 'undefined') return undefined
  const Ctor = window.AudioContext
    ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (Ctor === undefined) return undefined
  decodeContext ??= new Ctor()
  return decodeContext
}

/** `/outputs/<文件名>`：与其它预览入口同口径，只认 basename（宿主的 Windows 路径带反斜杠）。 */
function outputUrl(path: string): string {
  return `/outputs/${encodeURIComponent(path.split(/[\\/]/).pop() ?? '')}`
}

async function decodeWaveform(assetPath: string): Promise<DecodedWaveform | undefined> {
  const key = waveformCacheKey(assetPath, PEAK_BUCKETS)
  const cached = waveformCache.get(key)
  if (cached !== undefined) return cached
  const task = (async (): Promise<DecodedWaveform | undefined> => {
    const context = audioContext()
    if (context === undefined) return undefined
    const response = await fetch(outputUrl(assetPath))
    if (!response.ok) return undefined
    const bytes = await response.arrayBuffer()
    const buffer = await context.decodeAudioData(bytes)
    // 多声道按「取绝对值最大」折成单声道：左右声道交替出现的峰值都不丢
    const mono = new Float32Array(buffer.length)
    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
      const data = buffer.getChannelData(channel)
      for (let index = 0; index < data.length; index += 1) {
        const value = Math.abs(data[index] ?? 0)
        if (value > mono[index]!) mono[index] = value
      }
    }
    return { peaks: computeWaveformPeaks(mono, PEAK_BUCKETS), durationMs: Math.round(buffer.duration * 1000) }
  })().catch(() => undefined)
  waveformCache.set(key, task)
  return task
}

interface ClipWaveformProps {
  /** 素材路径。 */
  readonly assetPath: string | undefined
  /** 片段在素材内的入点（毫秒）。 */
  readonly inMs?: number
  /** 片段截取的素材长度（毫秒，未变速折算）。 */
  readonly durationMs: number
}

/**
 * 片段内的波形条。没有解码结果时不画任何东西（不占位、不闪烁）。
 */
export function ClipWaveform({ assetPath, inMs, durationMs }: ClipWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const peaksRef = useRef<DecodedWaveform | undefined>(undefined)
  const [ready, setReady] = useState(false)

  // 解码：只在素材换名时重新发起（切片是画的时候算的）
  useEffect(() => {
    peaksRef.current = undefined
    setReady(false)
    if (assetPath === undefined || assetPath === '') return
    let alive = true
    void decodeWaveform(assetPath).then(decoded => {
      if (!alive || decoded === undefined) return
      peaksRef.current = decoded
      setReady(true)
    })
    return () => { alive = false }
  }, [assetPath])

  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null) return
    const draw = (): void => {
      const decoded = peaksRef.current
      const context = canvas.getContext('2d')
      if (decoded === undefined || context === null) return
      const ratio = Math.min(3, Math.max(1, window.devicePixelRatio || 1))
      const width = Math.max(1, Math.round(canvas.clientWidth * ratio))
      const height = Math.max(1, Math.round(canvas.clientHeight * ratio))
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      context.clearRect(0, 0, width, height)
      // 颜色跟随主题：画布的 `color` 在样式表里取 `--iv-tx3`，深浅色主题都自动适配
      context.fillStyle = getComputedStyle(canvas).color || '#888888'
      const buckets = Math.max(1, Math.floor(width / 2))
      const peaks = sliceWaveform(decoded.peaks, decoded.durationMs, inMs ?? 0, durationMs, buckets)
      const step = width / buckets
      const middle = height / 2
      for (let index = 0; index < buckets; index += 1) {
        const amplitude = Math.max(0.02, peaks[index] ?? 0) * middle * 0.92
        context.fillRect(index * step, middle - amplitude, Math.max(1, step * 0.7), amplitude * 2)
      }
    }
    draw()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => { draw() })
    observer.observe(canvas)
    return () => { observer.disconnect() }
  }, [ready, inMs, durationMs])

  return <canvas className="iv-clip-wave" data-clip-wave={ready ? 'ready' : 'pending'} aria-hidden="true" ref={canvasRef} />
}
