/**
 * 视频逆向提取：文本模型收到的必须是「多帧 + 时间点」，不是第 1 秒的一帧。
 *
 * 这条用例真跑 ffmpeg 造一段 3 秒测试片，再断言：
 * - 3 帧（每帧 1 张图片）按时间顺序进入模型；
 * - 提示词里带时间点并明确说明这是按时间轴抽取；
 * - 选中逆向技能时，技能正文进入用户消息。
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createReadStream } from 'node:fs'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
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

/** 真跑 ffmpeg 造一段 3 秒测试片。 */
async function makeClip(directory: string): Promise<string> {
  const source = join(directory, 'clip.mp4')
  await execFileAsync(FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'color=c=gray:s=160x120:d=3:r=10',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', source,
  ])
  return source
}

/** 假 rea-video CLI：decompose 写出报告所需文件，summary 打印固定取证摘要。 */
async function writeFakeReaVideo(directory: string): Promise<string> {
  const script = join(directory, 'fake-rea-video.cjs')
  await writeFile(script, `#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
if (args[0] === 'summary') { console.log('FAKE-EVIDENCE-SUMMARY'); process.exit(0) }
if (args[0] === 'decompose') {
  const out = args[args.indexOf('-o') + 1]
  fs.mkdirSync(path.join(out, 'video'), { recursive: true })
  fs.mkdirSync(path.join(out, 'shots'), { recursive: true })
  fs.writeFileSync(path.join(out, 'shots', 'shot_001.jpg'), Buffer.from([255, 216, 255, 217]))
  fs.writeFileSync(path.join(out, 'shots', 'shot_002.jpg'), Buffer.from([255, 216, 255, 217]))
  fs.writeFileSync(path.join(out, 'VIDEO.md'), '# VIDEO\\nFAKE-VIDEO-MD')
  fs.writeFileSync(path.join(out, 'video', 'timeline.md'), '# timeline\\nFAKE-TIMELINE')
  fs.writeFileSync(path.join(out, 'report.md'), '# report')
  fs.writeFileSync(path.join(out, 'report.html'), '<html>fake report</html>')
  fs.writeFileSync(path.join(out, 'breakdown.json'), '{}')
  console.log('done')
  process.exit(0)
}
process.exit(1)
`)
  if (process.platform === 'win32') {
    // Windows 不能直接 spawn 带 shebang 的 .cjs，交给 .cmd 转发给 node。
    const shim = join(directory, 'fake-rea-video.cmd')
    await writeFile(shim, `@echo off\r\nnode "${script}" %*\r\nexit /b %ERRORLEVEL%\r\n`)
    return shim
  }
  await chmod(script, 0o755)
  return script
}

/** 假 video-downloader：按真实 skill 的 CLI 接收 URL，把测试片复制成 skill 产物并打印 JSON。 */
async function writeFakeVideoDownloader(directory: string, source: string): Promise<string> {
  const script = join(directory, 'fake-video-downloader.cjs')
  await writeFile(script, `#!/usr/bin/env node
// --vision --download-quality --output-dir
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
const outRoot = args[args.indexOf('--output-dir') + 1]
const folder = path.join(outRoot, 'youtube-fake')
fs.mkdirSync(folder, { recursive: true })
const target = path.join(folder, 'video.mp4')
fs.copyFileSync(${JSON.stringify(source)}, target)
console.log(JSON.stringify({ status: 'done', video_path: target, output_dir: folder }))
`)
  await chmod(script, 0o755)
  return script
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
  it('提取时关闭模型的思考，避免推理模型只输出思考、正文为空', async () => {
    const directory = await tempDir('dsh-extract-reasoning-')
    const source = await makeClip(directory)
    let selectedReasoning: unknown

    const llm = {
      prepareCall: async (config: unknown, _signal: unknown, configure?: (controls: Record<string, unknown>, model: unknown) => Record<string, unknown>) => {
        // 模拟 deepseek-flash 这类可关闭思考的模型：交给宿主的选择器应选 off。
        const selected = configure?.({}, {
          reasoning: {
            efforts: [
              { id: 'off', name: 'Off' },
              { id: 'high', name: 'High' },
            ],
          },
        })
        selectedReasoning = selected?.reasoningEffort
        return {
          config,
          stream: async function* () {
            const text = 'REASONING-OFF-OK'
            yield { type: 'text-delta', index: 0, text }
            yield { type: 'block-end', index: 0, block: { type: 'text', text } }
          },
        }
      },
    }
    const handler = createWorkbenchHandler({
      skills: new SkillLibrary({ directory }),
      llm,
      attachments: { saveImage: async (input: { name: string }) => ({ id: `att-${input.name}`, mediaType: 'image/jpeg', name: input.name }) },
    } as unknown as Parameters<typeof createWorkbenchHandler>[0])

    const result = await handler('prompts/extract', {
      path: source, provider: 'fake', model: 'deepseek-flash',
    }, new AbortController().signal, {} as never)

    expect(result.ok).toBe(true)
    expect(selectedReasoning).toBe('off')
  })

  it('模型只返回思考时，报错带 finish 原因和思考字数', async () => {
    const directory = await tempDir('dsh-extract-empty-')
    const image = join(directory, 'frame.jpg')
    await writeFile(image, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
    const llm = {
      prepareCall: async () => ({
        config: {},
        stream: async function* () {
          yield { type: 'block-start', index: 0, blockType: 'reasoning' }
          yield { type: 'reasoning-delta', index: 0, text: 'THINKING-ONLY' }
          yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'THINKING-ONLY' } }
          yield { type: 'finish', reason: { kind: 'max-tokens' } }
        },
      }),
    }
    const handler = createWorkbenchHandler({
      skills: new SkillLibrary({ directory }),
      llm,
      attachments: { saveImage: async (input: { name: string }) => ({ id: `att-${input.name}`, mediaType: 'image/jpeg', name: input.name }) },
    } as unknown as Parameters<typeof createWorkbenchHandler>[0])

    const result = await handler('prompts/extract', {
      path: image, provider: 'fake', model: 'deepseek-flash',
    }, new AbortController().signal, {} as never)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.message).toContain('输出达到上限')
    expect(result.error.message).toContain('思考内容 13 字')
  })

  it('深度逆向：跑 rea-video CLI，把取证喂给模型，并回传报告链接', async () => {
    const directory = await tempDir('dsh-extract-deep-')
    const source = await makeClip(directory)
    const outputs = await tempDir('dsh-extract-deep-out-')
    const cli = await writeFakeReaVideo(directory)

    const requests: Array<{ messages: Array<{ content: Array<Record<string, unknown>> }>, system?: string }> = []
    const llm = {
      prepareCall: async () => ({
        config: {},
        stream: async function* (options: { messages: Array<{ content: Array<Record<string, unknown>> }>, system?: string }) {
          requests.push(options)
          const text = '# 深度报告\nFAKE-LLM-REPORT'
          yield { type: 'text-delta', index: 0, text }
          yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        },
      }),
    }
    const attachments = { saveImage: async (input: { name: string }) => ({ id: `att-${input.name}`, mediaType: 'image/jpeg', name: input.name }) }
    const handler = createWorkbenchHandler({
      skills: new SkillLibrary({ directory }),
      llm,
      attachments,
      outputsDir: outputs,
      reaVideo: { command: cli, vlm: false },
    } as unknown as Parameters<typeof createWorkbenchHandler>[0])

    const result = await handler('prompts/extract', {
      path: source,
      skillId: 'builtin-reverse-storyboard',
      provider: 'fake',
      model: 'fake-vision',
      reaVideo: true,
    }, new AbortController().signal, {} as never)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(requests).toHaveLength(1)
    const prompt = requests[0]!.messages[0]!.content
      .filter(part => part.type === 'text').map(part => String(part.text)).join('\n')
    expect(requests[0]!.messages[0]!.content.filter(part => part.type === 'image')).toHaveLength(2)
    expect(prompt).toContain('rea-video 镜头 #1 联系表')
    expect(prompt).toContain('FAKE-EVIDENCE-SUMMARY')
    expect(prompt).toContain('FAKE-VIDEO-MD')
    expect(prompt).toContain('FAKE-TIMELINE')
    expect(prompt).not.toContain('分镜剧本逆向分析师')
    expect(requests[0]!.system).toContain('逐镜判断底层画面')
    const value = result.value as { text: string }
    expect(value.text).toContain('FAKE-LLM-REPORT')
    expect(value.text).toContain('rea-video 工具取证摘要')
    expect(value.text).toContain('report.html')
  })

  it('深度逆向：CLI 缺失时退回模型同口径分析，并如实说明未找到', async () => {
    const directory = await tempDir('dsh-extract-deep-fallback-')
    const source = await makeClip(directory)
    const outputs = await tempDir('dsh-extract-deep-fallback-out-')

    const prompts: string[] = []
    const llm = {
      prepareCall: async () => ({
        config: {},
        stream: async function* (options: { messages: Array<{ content: Array<Record<string, unknown>> }> }) {
          prompts.push(options.messages[0]!.content.filter(part => part.type === 'text').map(part => String(part.text)).join('\n'))
          const text = '# 模型报告\nFALLBACK-REPORT'
          yield { type: 'text-delta', index: 0, text }
          yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        },
      }),
    }
    const handler = createWorkbenchHandler({
      skills: new SkillLibrary({ directory }),
      llm,
      attachments: { saveImage: async (input: { name: string }) => ({ id: `att-${input.name}`, mediaType: 'image/jpeg', name: input.name }) },
      outputsDir: outputs,
      reaVideo: { command: '/definitely/not/rea-video', vlm: false },
    } as unknown as Parameters<typeof createWorkbenchHandler>[0])

    const result = await handler('prompts/extract', {
      path: source, provider: 'fake', model: 'fake-vision', reaVideo: true,
    }, new AbortController().signal, {} as never)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(prompts[0]).toContain('未安装或未取得 CLI 结果')
    expect((result.value as { text: string }).text).toContain('未找到 rea-video CLI')
    expect((result.value as { text: string }).text).toContain('FALLBACK-REPORT')
  })


  it('URL 源：先跑 video-downloader 下载，再把视频交给常规提取', async () => {
    const directory = await tempDir('dsh-extract-url-')
    const source = await makeClip(directory)
    const outputs = await tempDir('dsh-extract-url-out-')
    const downloader = await writeFakeVideoDownloader(directory, source)
    const requests: Array<{ messages: Array<{ content: Array<Record<string, unknown>> }> }> = []
    const llm = {
      prepareCall: async () => ({
        config: {},
        stream: async function* (options: { messages: Array<{ content: Array<Record<string, unknown>> }> }) {
          requests.push(options)
          const text = 'URL 提取结果'
          yield { type: 'text-delta', index: 0, text }
          yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        },
      }),
    }
    const handler = createWorkbenchHandler({
      skills: new SkillLibrary({ directory }),
      llm,
      attachments: { saveImage: async (input: { name: string }) => ({ id: `att-${input.name}`, mediaType: 'image/jpeg', name: input.name }) },
      outputsDir: outputs,
      videoDownloader: { script: downloader, python: process.execPath, quality: '1080p' },
    } as unknown as Parameters<typeof createWorkbenchHandler>[0])

    const result = await handler('prompts/extract', {
      url: 'https://www.youtube.com/watch?v=fake',
      provider: 'fake',
      model: 'fake-vision',
    }, new AbortController().signal, {} as never)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(requests).toHaveLength(1)
    expect(requests[0]!.messages[0]!.content.filter(part => part.type === 'image')).toHaveLength(3)
    const value = result.value as { text: string; sourcePath?: string }
    expect(value.text).toContain('URL 提取结果')
    expect(value.sourcePath).toBeTruthy()
    expect(existsSync(value.sourcePath!)).toBe(true)
    expect(value.sourcePath!.startsWith(outputs)).toBe(true)
  })

  it('URL 源：非平台直链直接 HTTP 下载，不依赖 video-downloader', async () => {
    const directory = await tempDir('dsh-extract-direct-')
    const source = await makeClip(directory)
    const outputs = await tempDir('dsh-extract-direct-out-')
    const server = createServer((request, response) => {
      if (request.url !== '/clip.mp4') {
        response.writeHead(404)
        response.end()
        return
      }
      response.writeHead(200, { 'content-type': 'video/mp4' })
      createReadStream(source).pipe(response)
    })
    await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', () => { resolve() }) })
    const port = (server.address() as AddressInfo).port
    try {
      const llm = {
        prepareCall: async () => ({
          config: {},
          stream: async function* () {
            const text = 'DIRECT 提取结果'
            yield { type: 'text-delta', index: 0, text }
            yield { type: 'block-end', index: 0, block: { type: 'text', text } }
          },
        }),
      }
      const handler = createWorkbenchHandler({
        skills: new SkillLibrary({ directory }),
        llm,
        attachments: { saveImage: async (input: { name: string }) => ({ id: `att-${input.name}`, mediaType: 'image/jpeg', name: input.name }) },
        outputsDir: outputs,
      } as unknown as Parameters<typeof createWorkbenchHandler>[0])

      const result = await handler('prompts/extract', {
        url: `http://127.0.0.1:${port}/clip.mp4`,
        provider: 'fake',
        model: 'fake-vision',
      }, new AbortController().signal, {} as never)
      expect(result.ok).toBe(true)
      if (!result.ok) return
      const value = result.value as { text: string; sourcePath?: string }
      expect(value.text).toContain('DIRECT 提取结果')
      expect(value.sourcePath).toBeTruthy()
      expect(existsSync(value.sourcePath!)).toBe(true)
    } finally {
      await new Promise<void>(resolve => { server.close(() => { resolve() }) })
    }
  })

  it('URL 源：找不到 video-downloader 时明确报错，不假装已下载', async () => {
    const directory = await tempDir('dsh-extract-url-missing-')
    const handler = createWorkbenchHandler({
      skills: new SkillLibrary({ directory }),
      outputsDir: await tempDir('dsh-extract-url-missing-out-'),
      videoDownloader: { script: '/definitely/not/video-downloader.py', python: process.execPath },
    } as unknown as Parameters<typeof createWorkbenchHandler>[0])

    const result = await handler('prompts/extract', {
      url: 'https://www.youtube.com/watch?v=fake',
    }, new AbortController().signal, {} as never)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toContain('video-downloader')
  })
})
