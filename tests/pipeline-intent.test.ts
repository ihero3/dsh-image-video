/**
 * `P0-2` 对话式入口：自然语言只解析明确写出的参数，不编造模型/参考片；
 * 预算按编排规则算调用次数，不估价格。
 */
import { describe, expect, it } from 'vitest'
import { estimatePipelineBudget, estimateShotCount, parsePipelineIntent } from '../src/workbench/pipeline-intent.ts'

const script = '雨夜。男人撑伞走过巷口。车灯亮起。'

describe('parsePipelineIntent', () => {
  it('把「30 秒竖屏成片」按剧本句数确定性均摊', () => {
    const intent = parsePipelineIntent('把这段剧本做成 30 秒竖屏成片', script)
    expect(intent.options.ratio).toBe('9:16')
    expect(intent.options.shots).toBeUndefined()
    expect(intent.options.duration).toBe(10)
    expect(intent.recognized).toContain('总时长 30 秒 ÷ 3 镜 = 每镜 10 秒')
    expect(intent.notes.some(note => note.includes('按剧本 3 句估算'))).toBe(true)
  })

  it('显式镜数与每镜时长优先，模式/比例照识别', () => {
    const intent = parsePipelineIntent('文生视频，4 个镜头，每镜 5 秒，横屏')
    expect(intent.options).toMatchObject({ mode: 'text-to-video', shots: 4, duration: 5, ratio: '16:9' })
    expect(intent.notes.some(note => note.includes('均摊'))).toBe(false)
  })

  it('超出单镜上限时收敛并说明，不静默改数', () => {
    const intent = parsePipelineIntent('每镜 90 秒')
    expect(intent.options.duration).toBe(30)
    expect(intent.notes.some(note => note.includes('收敛为 30 秒'))).toBe(true)
  })

  it('不编造模型、尺寸与参考视频', () => {
    const intent = parsePipelineIntent('用最好的模型做一条视频')
    expect(intent.options.model).toBeUndefined()
    expect(intent.options.referenceVideo).toBeUndefined()
    expect(intent.notes.some(note => note.includes('模型与参考视频不从自然语言推断'))).toBe(true)
  })

  it('没有识别到参数时如实说明', () => {
    const intent = parsePipelineIntent('随便做点什么')
    expect(intent.recognized).toEqual([])
    expect(intent.notes.some(note => note.includes('默认值'))).toBe(true)
  })

  it('复刻语义归到 video-to-video', () => {
    expect(parsePipelineIntent('拿一段参考视频复刻').options.mode).toBe('video-to-video')
  })
})

describe('estimateShotCount / estimatePipelineBudget', () => {
  it('按句数估镜，空文本为 0', () => {
    expect(estimateShotCount(script)).toBe(3)
    expect(estimateShotCount('   \n\n ')).toBe(0)
  })

  it('图生视频每镜两次调用，其余模式一次', () => {
    expect(estimatePipelineBudget('image-to-video', 4)).toEqual({ imageCalls: 4, videoCalls: 4, totalCalls: 8 })
    expect(estimatePipelineBudget('text-to-video', 4)).toEqual({ imageCalls: 0, videoCalls: 4, totalCalls: 4 })
    expect(estimatePipelineBudget(undefined, 0)).toEqual({ imageCalls: 0, videoCalls: 0, totalCalls: 0 })
  })
})
