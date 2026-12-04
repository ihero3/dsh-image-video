/**
 * 发布级导出在队列里的透传（`P2-4`）。
 *
 * 队列是「导出条 → 渲染器」之间唯一的中转：`publish` 没被存下来/没传给渲染器，
 * 用户就会看到「选了平台但文件名还是时间戳」——参数在 RPC 层看着对、产物却不对。
 */
import { describe, expect, it } from 'vitest'
import { RenderRegistry } from '../src/media/render-registry.ts'
import type { RenderPublishOptions, RenderResult, RenderService } from '../src/media/render.ts'
import type { TimelineRecord } from '../src/workbench/timeline.ts'

function timeline(id = 'tml-1'): TimelineRecord {
  return {
    schemaVersion: 4, id, projectId: 'prj-1', name: '第1集', frameRate: 30, burnSubtitles: false,
    tracks: [{ id: 'v1', kind: 'video', clips: [{ id: 'c', assetPath: '/tmp/a.mp4', startMs: 0, durationMs: 1000 }] }],
    createdAt: '', updatedAt: '',
  }
}

const flush = async (): Promise<void> => { await new Promise(resolve => { setTimeout(resolve, 0) }) }

describe('publish options through the queue (P2-4)', () => {
  it('passes publish to the renderer and surfaces cover/manifest paths on the job', async () => {
    const seen: Array<RenderPublishOptions | undefined> = []
    const service = {
      render: async (_timeline: TimelineRecord, options: { publish?: RenderPublishOptions }): Promise<RenderResult> => {
        seen.push(options.publish)
        return {
          outputPath: '/tmp/霓虹雨夜-第1集.mp4', bytes: 100, durationMs: 1000,
          ...options.publish === undefined
            ? {}
            : {
                coverPath: '/tmp/霓虹雨夜-第1集.jpg',
                manifestPath: '/tmp/霓虹雨夜-第1集.json',
              },
        }
      },
    } as unknown as RenderService
    const registry = new RenderRegistry({ render: service })
    const job = registry.start(timeline(), {
      publish: {
        fileName: '霓虹雨夜-第1集-douyin.mp4',
        cover: { width: 1080, height: 1440, atMs: 200 },
        manifest: { platform: 'douyin' },
      },
    })
    await flush()
    await flush()
    expect(seen).toHaveLength(1)
    expect(seen[0]?.fileName).toBe('霓虹雨夜-第1集-douyin.mp4')
    expect(seen[0]?.cover).toEqual({ width: 1080, height: 1440, atMs: 200 })
    const finished = registry.get(job.id)
    expect(finished?.status).toBe('succeeded')
    // 加法字段：客户端据此显示「封面/清单已生成」
    expect(finished?.coverPath).toBe('/tmp/霓虹雨夜-第1集.jpg')
    expect(finished?.manifestPath).toBe('/tmp/霓虹雨夜-第1集.json')
  })

  it('does not invent publish options when the caller passes none', async () => {
    const seen: Array<RenderPublishOptions | undefined> = []
    const service = {
      render: async (_timeline: TimelineRecord, options: { publish?: RenderPublishOptions }): Promise<RenderResult> => {
        seen.push(options.publish)
        return { outputPath: '/tmp/x.mp4', bytes: 10, durationMs: 1000 }
      },
    } as unknown as RenderService
    const registry = new RenderRegistry({ render: service })
    const job = registry.start(timeline())
    await flush()
    await flush()
    expect(seen).toEqual([undefined])
    expect(registry.get(job.id)?.coverPath).toBeUndefined()
    expect(registry.get(job.id)?.manifestPath).toBeUndefined()
  })
})
