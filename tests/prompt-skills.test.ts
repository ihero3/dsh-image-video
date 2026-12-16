/**
 * 提示词辅助 skill：四个内置 skill 的文件、注册、解析与统一改写管道。
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import {
  BUNDLED_PROMPT_SKILLS, DEFAULT_PROMPT_SKILL, DEFAULT_VIDEO_PROMPT_SKILL, PromptSkillService, detectExplicitSkillInSession, registerPromptSkills,
} from '../src/prompt-skills.ts'
import { createWorkbenchHandler } from '../src/host/rpc.ts'

const ROOT = join(import.meta.dirname, '..')

interface SkillDef {
  readonly content: string
  readonly description?: string
}

function skillsService(defs: Record<string, SkillDef> = {}, options: { throwOnRegister?: boolean; record?: unknown[] } = {}) {
  const registered: unknown[] = options.record ?? []
  let attempts = 0
  const get = vi.fn(async (name: string) => {
    const found = defs[name]
    return found === undefined ? undefined : { name, description: found.description ?? '', content: found.content, provider: 'dsh-image-video', source: 'bundled' }
  })
  return {
    registered,
    get,
    attempts: () => attempts,
    service: {
      register(skill: unknown) {
        attempts += 1
        if (options.throwOnRegister === true) throw new Error('register failed')
        registered.push(skill)
        return vi.fn()
      },
      get,
    },
  }
}

function fakeLlm(reply = '扩写后的提示词', options: { fail?: boolean } = {}) {
  const systems: string[] = []
  const listProviders = vi.fn(() => [{ id: 'deepseek' }])
  const llm = {
    listProviders,
    listModels: async () => [{ id: 'deepseek-chat', inputModalities: ['text'] }],
    prepareCall: vi.fn(async () => ({
      config: {},
      stream: async function* (request: { system?: string }) {
        if (options.fail === true) throw new Error('llm offline')
        systems.push(request.system ?? '')
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: reply }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
        yield { type: 'finish', reason: 'stop' }
      },
    })),
  }
  return { llm, systems, listProviders }
}

function contextWith(services: { skills?: unknown; llm?: unknown }) {
  const effects: Array<() => void> = []
  const ctx = {
    get: (name: string) => name === 'skills' ? services.skills : name === 'llm' ? services.llm : undefined,
    effect: (callback: () => unknown) => {
      const dispose = callback()
      if (typeof dispose === 'function') effects.push(dispose as () => void)
    },
  }
  return { ctx: ctx as unknown as Context, effects }
}

describe('bundled prompt skill files', () => {
  it('places the four independent SKILL.md files with frontmatter and trimmed rules', async () => {
    const [expand, optimize, visualize, video] = await Promise.all(
      BUNDLED_PROMPT_SKILLS.map(async name => readFile(join(ROOT, 'skills', name, 'SKILL.md'), 'utf8')),
    )
    expect(expand).toContain('name: prompt-expand')
    expect(expand).toContain('中文优先')
    expect(expand).toContain('复杂度')
    // 丢弃图像反推与变量模板
    expect(expand).not.toContain('图像反推')
    expect(expand).not.toContain('{{')

    expect(optimize).toContain('name: prompt-optimize')
    for (const dimension of ['主体', '环境', '光线', '构图']) expect(optimize).toContain(dimension)
    // 不保留固定模型名、质量口号与具体参数
    for (const forbidden of ['Midjourney', 'Stable Diffusion', 'SDXL', 'Flux', 'DALL-E', '--ar', 'f/2.8', '8k', 'masterpiece']) {
      expect(optimize).not.toContain(forbidden)
    }

    expect(visualize).toContain('name: prompt-visualize')
    expect(visualize).toContain('抽象情绪')
    for (const method of ['状态找载体', '关系说故事', '缺席暗示', '尺度反差', '概念碰撞', '痕迹叙事']) {
      expect(visualize).toContain(method)
    }
    expect(visualize).not.toContain('Midjourney')
    expect(visualize).not.toContain('Stable Diffusion')

    expect(video).toContain('name: video-prompt-assist')
    expect(video).toContain('禁止使用 `@图片1`')
    expect(video).toContain('首帧素材')
    expect(video).toContain('尾帧素材')
    expect(video).toContain('参考视频')
    expect(video).toContain('Generation Settings')
    // 只保留提示词生成部分，不带 API / CLI 调用代码
    expect(video).not.toContain('dreamina')
    expect(video).not.toContain('CLI')
  })
})

describe('registerPromptSkills', () => {
  it('registers each bundled skill separately with provider/source/invocation contract', () => {
    const skills = skillsService()
    const { ctx, effects } = contextWith({ skills: skills.service })
    registerPromptSkills(ctx)
    expect(skills.registered.map((item) => (item as { name: string }).name)).toEqual([
      'prompt-expand', 'prompt-optimize', 'prompt-visualize', 'video-prompt-assist',
    ])
    for (const item of skills.registered as Array<Record<string, unknown>>) {
      expect(item.provider).toBe('dsh-image-video')
      expect(item.source).toBe('bundled')
      expect(item.invocation).toEqual({ modelInvocable: true, userInvocable: true })
      expect(typeof item.content).toBe('string')
      expect(String(item.content).length).toBeGreaterThan(50)
    }
    expect(effects).toHaveLength(4)
  })

  it('skips silently when the skills service is absent', () => {
    const { ctx } = contextWith({})
    expect(() => { registerPromptSkills(ctx) }).not.toThrow()
  })

  it('skips failures per skill without throwing', () => {
    const skills = skillsService()
    const { ctx } = contextWith({ skills: { register() { throw new Error('boom') } } })
    expect(() => { registerPromptSkills(ctx) }).not.toThrow()
    // 每个 skill 各自独立尝试，不会因为第一个失败就中断
    const failing = skillsService()
    const { ctx: ctx2 } = contextWith({ skills: failing.service })
    registerPromptSkills(ctx2)
    expect(failing.registered).toHaveLength(4)
  })
})

describe('PromptSkillService', () => {
  const defs: Record<string, SkillDef> = {
    'prompt-expand': { content: 'EXPAND_RULE', description: 'expand' },
    'prompt-optimize': { content: 'OPTIMIZE_RULE', description: 'optimize' },
    'prompt-visualize': { content: 'VISUALIZE_RULE', description: 'visualize' },
    'video-prompt-assist': { content: 'VIDEO_RULE', description: 'video' },
    'cloud-skill': { content: 'CLOUD_RULE', description: 'cloud' },
  }

  it('lists the four bundled skills with their media mode and default per mode', () => {
    const skills = skillsService(defs)
    const { ctx } = contextWith({ skills: skills.service })
    const service = new PromptSkillService(ctx)
    expect(service.list().map(item => item.name)).toEqual([...BUNDLED_PROMPT_SKILLS])
    expect(service.list().filter(item => item.default).map(item => item.name)).toEqual([
      DEFAULT_PROMPT_SKILL, DEFAULT_VIDEO_PROMPT_SKILL,
    ])
    expect(service.list().find(item => item.name === 'video-prompt-assist')?.mediaMode).toBe('video')
    expect(service.list().find(item => item.name === 'prompt-expand')?.mediaMode).toBe('image')
    expect(new PromptSkillService(contextWith({}).ctx).list()).toEqual([])
  })

  it('loads only the explicitly selected skill, otherwise defaults to prompt-expand', async () => {
    const skills = skillsService(defs)
    const { ctx } = contextWith({ skills: skills.service })
    const service = new PromptSkillService(ctx)
    expect((await service.resolve())?.content).toBe('EXPAND_RULE')
    expect((await service.resolve({ mediaMode: 'video' }))?.content).toBe('VIDEO_RULE')
    expect((await service.resolve({ skill: 'prompt-optimize' }))?.content).toBe('OPTIMIZE_RULE')
    // 云端/其它 provider 注册的 skill 也按名解析
    expect((await service.resolve({ skill: 'cloud-skill' }))?.content).toBe('CLOUD_RULE')
    // 显式选了不存在的 skill 时不回落默认
    const unknown = await service.resolve({ skill: 'missing-skill' })
    expect(unknown).toBeUndefined()
  })

  it('applies only the selected skill through the text model and reports the skill', async () => {
    const skills = skillsService(defs)
    const { llm, systems } = fakeLlm('优化后的提示词')
    const { ctx } = contextWith({ skills: skills.service, llm })
    const service = new PromptSkillService(ctx)
    const result = await service.apply({ prompt: '一只猫', skill: 'prompt-optimize', mediaMode: 'image' })
    expect(result.applied).toBe(true)
    expect(result.prompt).toBe('优化后的提示词')
    expect(result.skill?.name).toBe('prompt-optimize')
    expect(systems[0]).toContain('OPTIMIZE_RULE')
    expect(systems[0]).not.toContain('EXPAND_RULE')
  })

  it('uses prompt-expand by default when no skill is selected', async () => {
    const skills = skillsService(defs)
    const { llm, systems } = fakeLlm('扩写后的提示词')
    const { ctx } = contextWith({ skills: skills.service, llm })
    const service = new PromptSkillService(ctx)
    const result = await service.apply({ prompt: '一只猫' })
    expect(result.applied).toBe(true)
    expect(result.skill?.name).toBe('prompt-expand')
    expect(systems[0]).toContain('EXPAND_RULE')
    expect(systems[0]).not.toContain('OPTIMIZE_RULE')
  })

  it('uses video-prompt-assist by default and passes material/settings context to the text model', async () => {
    const skills = skillsService(defs)
    const { llm, systems } = fakeLlm('视频提示词正文')
    const { ctx } = contextWith({ skills: skills.service, llm })
    const service = new PromptSkillService(ctx)
    const result = await service.apply({
      prompt: '接着拍',
      mediaMode: 'video',
      parameters: {
        provider: 'threevideo', model: 'wan3.0-video', aspectRatio: '16:9', duration: 5, resolution: '720P',
        firstFrame: true, lastFrame: true, referenceImages: 2,
        referenceVideoMode: 'continuation', referenceVideoTailAsFirstFrame: true,
      },
    })
    expect(result.applied).toBe(true)
    expect(result.skill?.name).toBe('video-prompt-assist')
    expect(systems[0]).toContain('VIDEO_RULE')
    expect(systems[0]).toContain('首帧素材')
    expect(systems[0]).toContain('尾帧素材')
    expect(systems[0]).toContain('参考图素材')
    expect(systems[0]).toContain('参考图1、参考图2')
    expect(systems[0]).toContain('从首帧到尾帧')
    expect(systems[0]).toContain('参考视频（续写模式）')
    expect(systems[0]).toContain('以参考视频尾帧的构图和动作为基础')
    expect(systems[0]).toContain('禁止使用 @图片1')
    expect(systems[0]).toContain('Aspect Ratio: 16:9')
    expect(result.prompt).toBe(
      '视频提示词正文\n\nGeneration Settings\n- Aspect Ratio: 16:9\n- Duration: 5s\n- Resolution: 720P\n- Model: wan3.0-video',
    )
  })

  it('still calls AI with parameters when the skills service is missing (video degradation)', async () => {
    const { llm, systems } = fakeLlm('降级生成的视频提示词')
    const service = new PromptSkillService(contextWith({ llm }).ctx)
    const result = await service.apply({
      prompt: '海面日落',
      mediaMode: 'video',
      parameters: {
        provider: 'threevideo', model: 'minimax-h3', aspectRatio: '9:16', duration: 4, resolution: '1080P',
        firstFrame: true, referenceVideoMode: 'replicate',
      },
    })
    expect(result.applied).toBe(true)
    expect(result.skill).toBeUndefined()
    expect(systems[0]).toContain('video-prompt-assist')
    expect(systems[0]).toContain('首帧素材')
    expect(systems[0]).toContain('参考视频（复刻模式）')
    expect(result.prompt).toContain('降级生成的视频提示词')
    expect(result.prompt).toContain('Generation Settings')
    expect(result.prompt).toContain('- Aspect Ratio: 9:16')
    expect(result.prompt).toContain('- Duration: 4s')
    expect(result.prompt).toContain('- Resolution: 1080P')
    expect(result.prompt).toContain('- Model: minimax-h3')
  })

  it('passes the selected generation parameters and skill name into the text model', async () => {
    const skills = skillsService(defs)
    const { llm, systems } = fakeLlm('协调后的提示词')
    const { ctx } = contextWith({ skills: skills.service, llm })
    const service = new PromptSkillService(ctx)
    await service.apply({
      prompt: '一张海报',
      skill: 'prompt-optimize',
      parameters: {
        provider: 'threevideo', model: 'minimax-image-01', size: '1280*720', style: '摄影', referenceImages: 2,
      },
    })
    expect(systems[0]).toContain('prompt-optimize')
    expect(systems[0]).toContain('threevideo')
    expect(systems[0]).toContain('minimax-image-01')
    expect(systems[0]).toContain('1280*720')
    expect(systems[0]).toContain('摄影')
    expect(systems[0]).toContain('参考图：2 张')
  })

  it('silently degrades when the skills service is missing or the default rewrite fails', async () => {
    const { llm, listProviders } = fakeLlm()
    const missing = new PromptSkillService(contextWith({ llm }).ctx)
    expect(await missing.apply({ prompt: '一只猫' })).toEqual({ prompt: '一只猫', applied: false })
    expect(listProviders).not.toHaveBeenCalled()

    const skills = skillsService(defs)
    const failing = fakeLlm('ignored', { fail: true })
    const broken = new PromptSkillService(contextWith({ skills: skills.service, llm: failing.llm }).ctx)
    expect(await broken.apply({ prompt: '一只猫' })).toEqual({ prompt: '一只猫', applied: false })
  })

  it('resolves cloud/workbench skills from the shared skill library', async () => {
    const library = {
      get: vi.fn(async (id: string) => ({ id, name: '云端技能', description: 'cloud', prompt: 'LIBRARY_CLOUD_RULE', enabled: true })),
    }
    const { llm, systems } = fakeLlm('云端改写')
    const service = new PromptSkillService(contextWith({ llm }).ctx, { library })
    const result = await service.apply({ prompt: '一只猫', skill: 'cloud-pack-1' })
    expect(result.applied).toBe(true)
    expect(result.skill?.name).toBe('cloud-pack-1')
    expect(systems[0]).toContain('LIBRARY_CLOUD_RULE')
  })
})

describe('prompt-skills/list endpoint', () => {
  it('returns the four bundled skills from the injected service, or an empty list without one', async () => {
    const service = new PromptSkillService(contextWith({ skills: skillsService({ 'prompt-expand': { content: 'x' } }).service }).ctx)
    const handler = createWorkbenchHandler({
      provider: 'threevideo', outputsDir: '/tmp/outputs',
      store: {} as never, registry: {} as never, runner: {} as never, renders: {} as never,
      promptSkills: service,
    })
    const result = await handler('prompt-skills/list', {}, new AbortController().signal, {} as never)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect((result.value as { skills: Array<{ name: string; default: boolean }> }).skills.map(item => item.name))
        .toEqual([...BUNDLED_PROMPT_SKILLS])
      expect((result.value as { skills: Array<{ name: string; default: boolean }> }).skills.filter(item => item.default).map(item => item.name))
        .toEqual([DEFAULT_PROMPT_SKILL, DEFAULT_VIDEO_PROMPT_SKILL])
    }
    const fallback = createWorkbenchHandler({
      provider: 'threevideo', outputsDir: '/tmp/outputs',
      store: {} as never, registry: {} as never, runner: {} as never, renders: {} as never,
    })
    const empty = await fallback('prompt-skills/list', {}, new AbortController().signal, {} as never)
    expect(empty.ok).toBe(true)
    if (empty.ok) expect((empty.value as { skills: unknown[] }).skills).toEqual([])
  })
})

describe('detectExplicitSkillInSession', () => {
  it('detects a /skill gesture or a skill tool load but ignores older turns', () => {
    expect(detectExplicitSkillInSession({
      agent: { session: { deriveMessages: () => [
        { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '/prompt-optimize 画一只猫' }] },
      ] } },
    })).toBe('prompt-optimize')

    expect(detectExplicitSkillInSession({
      agent: { session: { deriveMessages: () => [
        { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '画一只猫' }] },
        { role: 'user', source: { kind: 'skill-invocation', name: 'prompt-visualize' }, content: [{ type: 'text', text: '<skill_content name="prompt-visualize">' }] },
      ] } },
    })).toBe('prompt-visualize')

    expect(detectExplicitSkillInSession({
      agent: { session: { deriveMessages: () => [
        { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '/prompt-expand 旧请求' }] },
        { role: 'assistant', content: [{ type: 'text', text: '好的' }] },
        { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '画一只猫' }] },
      ] } },
    })).toBeUndefined()
  })
})
