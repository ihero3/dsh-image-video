/**
 * 视频逆向提取：文本模型收到的必须是「多帧 + 时间点」，不是第 1 秒的一帧。
 *
 * 这条用例真跑 ffmpeg 造一段 3 秒测试片，再断言：
 * - 3 帧（每帧 1 张图片）按时间顺序进入模型；
 * - 提示词里带时间点并明确说明这是按时间轴抽取；
 * - 选中逆向技能时，技能正文进入用户消息。
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { createWorkbenchHandler } from '../src/host/rpc.ts'
import { SkillLibrary } from '../src/workbench/skills.ts'
import { FFMPEG, hasFfmpeg } from './ffmpeg-path.ts'

const execFileAsync = promisify(execFile)

const temps: string[] = []
afterEach(async () => {
  await Promise.all(temps.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

async function tempDir(prefix: string): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), prefix))
  temps.push(path)
  return path
}

describe.skipIf(!hasFfmpeg)('prompts/extract 视频多帧', () => {
  it('按时间轴抽多帧并带时间点交给文本模型', async () => {
    const directory = await tempDir('dsh-extract-video-')
    const source = join(directory, 'clip.mp4')
    await execFileAsync(FFMPEG, [
      '-y', '-v', 'error',
      '-f', 'lavfi', '-i', 'color=c=gray:s=160x120:d=3:r=10',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', source,
    ])

    const requests: Array<{ messages: Array<{ content: Array<Record<string, unknown>> }> }> = []
    const savedImages: string[] = []
    const llm = {
      prepareCall: async () => ({
        config: {},
        stream: async function* (options: { messages: Array<{ content: Array<Record<string, unknown>> }> }) {
          requests.push(options)
          const text = '{"shots":[]}'
          yield { type: 'text-delta', index: 0, text }
          yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        },
      }),
    }
    const attachments = {
      saveImage: async (input: { name: string }) => {
        savedImages.push(input.name)
        return { id: `att-${savedImages.length}`, mediaType: 'image/jpeg', name: input.name }
      },
    }
    const handler = createWorkbenchHandler({
      skills: new SkillLibrary({ directory }),
      llm,
      attachments,
    } as unknown as Parameters<typeof createWorkbenchHandler>[0])

    const result = await handler('prompts/extract', {
      path: source,
      skillId: 'builtin-reverse-storyboard',
      provider: 'fake',
      model: 'fake-vision',
    }, new AbortController().signal, {} as never)

    expect(result.ok).toBe(true)
    expect(savedImages).toHaveLength(3)
    expect(requests).toHaveLength(1)
    const content = requests[0]!.messages[0]!.content
    expect(content.filter(part => part.type === 'image')).toHaveLength(3)
    const text = content.filter(part => part.type === 'text').map(part => String(part.text)).join('\n')
    expect(text).toContain('分镜剧本逆向分析师')
    expect(text).toContain('参考视频')
    expect(text).toContain('按时间顺序抽取了 3 帧')
    expect(text).toContain('第 1 帧 0.5 秒')
    expect(text).toContain('第 2 帧 1.5 秒')
    expect(text).toContain('第 3 帧 2.5 秒')
  })
})
