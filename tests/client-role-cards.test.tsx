// @vitest-environment jsdom
/**
 * 剧本生成页的角色分区：共享输入 + 角色提取配置 + 角色卡生成落库。
 *
 * 钉住产品口径：
 * - 四个分区共用同一份剧本文本与导入文件，按剧集保存；
 * - 角色提取有自己的文本模型、Skill 与提示词输入框，Skill token 不会发给模型；
 * - 提取结果变成可折叠的角色卡，卡上能改提示词 / 选生图模型 / Skill / 尺寸 / 风格 / 默认值；
 * - 「生成角色图」写素材库、本剧资源库与本集资源引用，点缩略图进右侧预览。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { switchPipelineEpisode } from '../src/client/workbench-store.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import { resourceImagePaths } from '../src/workbench/shot-refs.ts'
import type { ResourceRecord } from '../src/workbench/records.ts'

afterEach(cleanup)

const stamp = '2026-11-25T00:00:00.000Z'

async function renderRoles(preloaded: readonly ResourceRecord[] = []) {
  const host = fakeApi({
    episodes: [{
      schemaVersion: 1, id: 'ep-1', projectId: 'prj-1', no: 0, title: '第0集',
      script: { text: '雨夜街头，林夏撑伞走来。老周在屋檐下等她。', updatedAt: stamp },
      segments: [], storyboards: [], resourceRefs: [], assetRefs: [], createdAt: stamp, updatedAt: stamp,
    }],
  })
  host.projects.push({ schemaVersion: 1, id: 'prj-1', name: '剧', createdAt: stamp, updatedAt: stamp } as never)
  host.resources.push(...preloaded)
  // 角色类已改为「以已有资源自动建卡」，不再显示候选框；夹具不预置角色资源，
  // 这样提取出的林夏才是列表里的第一张卡。「已在库」标记由场景类候选列表覆盖。
  host.skills.push({
    schemaVersion: 1, id: 'skl-role', kind: 'production', name: '导演技能',
    description: '', prompt: '导演提示词', builtin: false, enabled: true,
    createdAt: stamp, updatedAt: stamp,
  } as never)
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
  await waitFor(() => { expect(view.container.querySelector('[data-script-tabs]')).toBeTruthy() })
  fireEvent.click(view.container.querySelector('[data-script-tab="extract"]') as HTMLElement)
  await waitFor(() => { expect(view.container.querySelector('[data-script-extract="role"]')).toBeTruthy() })
  return { host, view }
}

/** 选模型 → 填角色提取提示词 → 提取出角色卡。 */
async function extractRoles(view: { container: HTMLElement }, instructions = '只提取有台词的人物') {
  fireEvent.change(view.container.querySelector('[data-role-extract-model]') as HTMLSelectElement, {
    target: { value: 'fake::fake-text' },
  })
  const prompt = view.container.querySelector('[data-role-extract-prompt]') as HTMLTextAreaElement
  fireEvent.change(prompt, { target: { value: instructions } })
  fireEvent.click(view.container.querySelector('[data-extract-run]') as HTMLButtonElement)
  await waitFor(() => { expect(view.container.querySelectorAll('[data-role-card]').length).toBeGreaterThan(0) })
}

describe('剧本生成页 · 角色提取与角色卡', () => {
  it('四个分区共用一套剧本输入；角色提取模型和 Skill 独立配置，token 不发给模型', async () => {
    const { host, view } = await renderRoles()
    const rolePanel = (): HTMLElement =>
      view.container.querySelector('[data-script-extract="role"]') as HTMLElement
    // 四个分区渲染的是同一份输入：写进去的内容切到场景分区再回来还在
    expect(rolePanel().querySelector('[data-shared-script-input] [data-pipeline-script]')).toBeTruthy()
    fireEvent.change(rolePanel().querySelector('[data-pipeline-script]') as HTMLTextAreaElement, {
      target: { value: '共享剧本正文' },
    })
    fireEvent.click(view.container.querySelector('[data-extract-kind="scene"]') as HTMLElement)
    await waitFor(() => {
      expect((view.container.querySelector('[data-script-extract="scene"] [data-pipeline-script]') as HTMLTextAreaElement)?.value)
        .toBe('共享剧本正文')
    })
    fireEvent.click(view.container.querySelector('[data-extract-kind="role"]') as HTMLElement)
    await waitFor(() => { expect(rolePanel()).toBeTruthy() })
    expect((rolePanel().querySelector('[data-pipeline-script]') as HTMLTextAreaElement).value).toBe('共享剧本正文')
    expect(rolePanel().querySelector('[data-role-extract-prompt]')).toBeTruthy()
    expect(rolePanel().querySelector('[data-role-extract-model]')).toBeTruthy()

    await extractRoles(view, '只提取有台词的人物')
    fireEvent.change(rolePanel().querySelector('[data-role-extract-skill]') as HTMLSelectElement, {
      target: { value: '' },
    })
    // Skill 通过统一的 token 插入到提取提示词
    fireEvent.change(rolePanel().querySelector('[data-role-extract-skill]') as HTMLSelectElement, {
      target: { value: 'skl-role' },
    })
    expect((rolePanel().querySelector('[data-role-extract-prompt]') as HTMLTextAreaElement).value)
      .toContain('【@导演技能】')
    fireEvent.click(rolePanel().querySelector('[data-extract-run]') as HTMLButtonElement)
    await waitFor(() => { expect(host.entityExtractInputs.length).toBe(2) })
    expect(host.entityExtractInputs[0]).toMatchObject({ category: 'role', provider: 'fake', model: 'fake-text' })
    expect(host.entityExtractInputs[0]?.instructions).toBe('只提取有台词的人物')
    expect(host.entityExtractInputs[1]?.instructions).toBe('只提取有台词的人物')
    expect(host.entityExtractInputs[1]?.instructions).not.toContain('【@导演技能】')
    expect(host.entityExtractInputs[1]?.skillId).toBe('skl-role')
    // 提取结果直接变成角色卡，默认值取自提取说明
    expect(view.container.querySelectorAll('[data-role-card]').length).toBe(2)
  })

  it('主参考图接受素材拖入：解析 JSON 载荷填路径，而不是粘进整段文本', async () => {
    const { view } = await renderRoles()
    await extractRoles(view)
    const input = view.container.querySelector('[data-role-card-primary-view]') as HTMLInputElement
    const payload = JSON.stringify({ path: '/outputs/设定板.png', kind: 'image' })
    const dataTransfer = {
      data: {} as Record<string, string>,
      dropEffect: 'none',
      effectAllowed: 'all',
      types: ['application/x-iv-asset'],
      getData(type: string) { return this.data[type] ?? '' },
      setData(type: string, value: string) { this.data[type] = value },
    }
    dataTransfer.setData('application/x-iv-asset', payload)
    fireEvent.dragOver(input, { dataTransfer })
    fireEvent.drop(input, { dataTransfer })
    await waitFor(() => { expect(input.value).toBe('/outputs/设定板.png') })
    expect(input.value).not.toContain('{')
  })

  it('设主参考图会把该图写回角色资源首位，生成取图的首图就是它（D5）', async () => {
    const { host, view } = await renderRoles([{
      schemaVersion: 5, id: 'res-lin', projectId: 'prj-1', kind: 'role', name: '林夏',
      scope: 'project', assetPath: '/tmp/outputs/old.png', createdAt: stamp, updatedAt: stamp,
    }])
    await extractRoles(view)
    const head = view.container.querySelector('[data-role-card] [data-role-card-head]') as HTMLElement
    const cardId = head.getAttribute('data-role-card-head')!
    const input = view.container.querySelector(`[data-role-card-primary-view="${cardId}"]`) as HTMLInputElement

    fireEvent.change(input, { target: { value: '/outputs/设定板.png' } })
    // onChange 只改草稿、不打 RPC：失焦才提交，避免每敲一个字符打一次请求
    expect(host.calls).not.toContain('resources/update')
    fireEvent.blur(input)

    await waitFor(() => {
      expect(host.calls).toContain('resources/update')
      expect(host.resources.find(item => item.id === 'res-lin')?.assetPaths?.[0]).toBe('/outputs/设定板.png')
    })
    const updated = host.resources.find(item => item.id === 'res-lin')!
    expect(updated.assetPaths).toEqual(['/outputs/设定板.png', '/tmp/outputs/old.png'])
    // 生成取图首图=底图：主参考真的进了 resolveRefImages 的输入，不是只在卡上显示
    expect(resourceImagePaths(updated)[0]).toBe('/outputs/设定板.png')
  })

  it('角色卡可折叠编辑；生成角色图写入素材库、本剧资源库与本集引用，并可预览', async () => {
    const { host, view } = await renderRoles()
    await extractRoles(view)
    const head = view.container.querySelector('[data-role-card] [data-role-card-head]') as HTMLElement
    const cardId = head.getAttribute('data-role-card-head')!
    const prompt = (): HTMLTextAreaElement =>
      view.container.querySelector(`[data-role-card-prompt="${cardId}"]`) as HTMLTextAreaElement
    expect(prompt()).toBeTruthy()

    // 整行折叠 / 展开
    fireEvent.click(head)
    await waitFor(() => { expect(prompt()).toBeNull() })
    fireEvent.click(view.container.querySelector(`[data-role-card-head="${cardId}"]`) as HTMLElement)
    await waitFor(() => { expect(prompt()).toBeTruthy() })

    // 图像模型候选来自 models/catalog 的真实模型 id，不能是 provider（threevideo 会触发 400）
    const modelSelect = view.container.querySelector(`[data-role-card-image-model="${cardId}"]`) as HTMLSelectElement
    await waitFor(() => {
      expect([...modelSelect.options].map(option => option.value)).toEqual(['', 'm1', 'm2'])
    })

    // 默认值回填 + 提示词、模型、尺寸、风格都可改
    fireEvent.change(prompt(), { target: { value: '林夏，撑红伞的短发女孩' } })
    fireEvent.change(view.container.querySelector(`[data-role-card-image-model="${cardId}"]`) as HTMLSelectElement, {
      target: { value: 'm1' },
    })
    fireEvent.change(view.container.querySelector(`[data-role-card-size="${cardId}"]`) as HTMLSelectElement, {
      target: { value: '1024*1024' },
    })
    fireEvent.change(view.container.querySelector(`[data-role-card-style="${cardId}"]`) as HTMLSelectElement, {
      target: { value: 'photo' },
    })
    fireEvent.click(view.container.querySelector(`[data-role-card-generate="${cardId}"]`) as HTMLButtonElement)
    await waitFor(() => { expect(host.generatePayloads.length).toBe(1) })
    expect(host.generatePayloads[0]).toMatchObject({
      mediaMode: 'image', model: 'm1', size: '1024*1024',
      projectId: 'prj-1', episodeId: 'ep-1',
    })
    expect(host.generatePayloads[0]?.prompt).toContain('林夏，撑红伞的短发女孩')
    expect(host.generatePayloads[0]?.prompt).toContain('风格：photo')

    // 图片进素材库 + 本剧资源库 + 本集资源引用
    await waitFor(() => { expect(host.resources.some(item => item.name === '林夏')).toBe(true) })
    const created = host.resources.find(item => item.name === '林夏')!
    expect(created.kind).toBe('role')
    expect(created.assetPath).toBe('/tmp/outputs/generated.png')
    await waitFor(() => {
      expect(host.episodes[0]?.resourceRefs.some(ref => ref.resourceId === created.id)).toBe(true)
    })

    // 点卡片缩略图 → 右侧预览
    fireEvent.click(view.container.querySelector(`[data-role-card-preview="${cardId}"]`) as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-preview-actions="image"]')).toBeTruthy() })
  })

  it('角色卡的姿态/镜头/风格备注/场景裁剪作为融合生图参数生效', async () => {
    const { host, view } = await renderRoles()
    await extractRoles(view)
    const head = view.container.querySelector('[data-role-card] [data-role-card-head]') as HTMLElement
    const cardId = head.getAttribute('data-role-card-head')!
    fireEvent.click(view.container.querySelector(`[data-role-card-pose="${cardId}"][data-pose="standing"]`) as HTMLElement)
    fireEvent.click(view.container.querySelector(`[data-role-card-lens="${cardId}"][data-lens="closeup"]`) as HTMLElement)
    fireEvent.change(view.container.querySelector(`[data-role-card-style-note="${cardId}"]`) as HTMLTextAreaElement, {
      target: { value: '电影感光影' },
    })
    fireEvent.click(view.container.querySelector(`[data-role-card-crop-enable="${cardId}"]`) as HTMLInputElement)
    const widthField = (): HTMLInputElement =>
      view.container.querySelector(`[data-role-card-compose="${cardId}"] [data-role-card-crop-field="width"]`) as HTMLInputElement
    await waitFor(() => { expect(widthField()).toBeTruthy() })
    fireEvent.change(widthField(), { target: { value: '0.5' } })
    fireEvent.click(view.container.querySelector(`[data-role-card-generate="${cardId}"]`) as HTMLButtonElement)

    await waitFor(() => { expect(host.composePayloads.length).toBe(1) })
    expect(host.generatePayloads.length).toBe(0)
    expect(host.composePayloads[0]).toMatchObject({
      projectId: 'prj-1',
      pose: 'standing',
      lens: 'closeup',
      styleNote: '电影感光影',
      cropScene: { x: 0.1, y: 0.1, width: 0.5, height: 0.8 },
    })
    expect(host.composePayloads[0]?.resourceIds).toHaveLength(1)
    // 融合结果同样写进本剧资源库与本集引用
    await waitFor(() => {
      expect(host.resources.find(item => item.name === '林夏')?.assetPath).toBe('/tmp/outputs/composed.png')
    })
    const created = host.resources.find(item => item.name === '林夏')!
    expect(host.episodes[0]?.resourceRefs.some(ref => ref.resourceId === created.id)).toBe(true)
  })

  it('场景候选可直接加入本集提示词库（角色类已改为角色卡，不再走候选框）', async () => {
    const { host, view } = await renderRoles()
    // 角色类已无候选框：这一路改由场景类验证「存提示词」仍可用
    fireEvent.click(view.container.querySelector('[data-extract-kind="scene"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-script-extract="scene"]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-extract-run]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.querySelector('[data-extract-add-prompt="雨夜街头"]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-extract-add-prompt="雨夜街头"]') as HTMLButtonElement)
    await waitFor(() => { expect(host.prompts.some(row => row.name === '雨夜街头' && row.episodeId === 'ep-1')).toBe(true) })
    // 存提示词不该顺手建资源
    expect(host.resources.some(item => item.name === '雨夜街头')).toBe(false)
  })

  it('生成角色提示词：自动回填并存入本集提示词库，改过的提示词可手动再存', async () => {
    const { host, view } = await renderRoles()
    await extractRoles(view)
    const cardId = view.container.querySelector('[data-role-card-head]')!.getAttribute('data-role-card-head')!
    // 角色提取模型已选：生成提示词按钮可用
    await waitFor(() => { expect((view.container.querySelector(`[data-role-card-write-prompt="${cardId}"]`) as HTMLButtonElement).disabled).toBe(false) })
    fireEvent.click(view.container.querySelector(`[data-role-card-write-prompt="${cardId}"]`) as HTMLButtonElement)

    await waitFor(() => { expect(host.promptGenerateInputs.length).toBe(1) })
    expect(host.promptGenerateInputs[0]).toMatchObject({ subject: '林夏', kind: 'role', provider: 'fake', model: 'fake-text' })
    expect(host.promptGenerateInputs[0]?.note).toBe('role 说明')

    // 提示词回填到卡上，并自动进了本集提示词库
    await waitFor(() => {
      expect((view.container.querySelector(`[data-role-card-prompt="${cardId}"]`) as HTMLTextAreaElement).value)
        .toContain('林夏')
    })
    await waitFor(() => { expect(host.prompts.some(row => row.name === '林夏' && row.episodeId === 'ep-1')).toBe(true) })

    // 改过提示词后手动存：同名同集只更新那一行，不堆副本
    fireEvent.change(view.container.querySelector(`[data-role-card-prompt="${cardId}"]`) as HTMLTextAreaElement, {
      target: { value: '林夏：红雨衣、撑伞，冷色路灯' },
    })
    fireEvent.click(view.container.querySelector(`[data-role-card-prompt-library="${cardId}"]`) as HTMLButtonElement)
    await waitFor(() => {
      expect(host.prompts.filter(row => row.name === '林夏' && row.episodeId === 'ep-1')).toHaveLength(1)
    })
    expect(host.prompts.find(row => row.name === '林夏' && row.episodeId === 'ep-1')?.text).toBe('林夏：红雨衣、撑伞，冷色路灯')
  })

  it('人设卡五项失焦即写同名角色资源：首次建、再改走更新、清空即删该项', async () => {
    const { host, view } = await renderRoles()
    await extractRoles(view)
    const cardId = view.container.querySelector('[data-role-card-head]')!.getAttribute('data-role-card-head')!
    const field = (name: string): HTMLTextAreaElement =>
      view.container.querySelector(`[data-role-card-field="${cardId}-${name}"]`) as HTMLTextAreaElement
    expect(field('identity')).toBeTruthy()

    field('identity').value = '考古系研究生'
    fireEvent.blur(field('identity'))
    await waitFor(() => {
      expect(host.resources.find(item => item.name === '林夏' && item.kind === 'role')?.roleCard)
        .toMatchObject({ identity: '考古系研究生' })
    })
    expect(host.calls).toContain('resources/create')

    // 第二次改另一项：走更新，不再新建同名资源
    const before = host.resources.length
    field('secret').value = '她就是十年前失踪的姐姐'
    fireEvent.blur(field('secret'))
    await waitFor(() => {
      expect(host.resources.find(item => item.name === '林夏')?.roleCard).toMatchObject({
        identity: '考古系研究生',
        secret: '她就是十年前失踪的姐姐',
      })
    })
    expect(host.resources.length).toBe(before)
    expect(host.calls).toContain('resources/update')

    // 清空一项即从卡上删该项，整卡空了才传 null 清字段
    field('identity').value = ''
    fireEvent.blur(field('identity'))
    await waitFor(() => {
      expect(host.resources.find(item => item.name === '林夏')?.roleCard).toEqual({ secret: '她就是十年前失踪的姐姐' })
    })
  })

  it('角色卡与提取配置按剧集保存，切集后互不串台', async () => {
    const { host, view } = await renderRoles()
    await extractRoles(view)
    expect(view.container.querySelectorAll('[data-role-card]').length).toBe(2)
    act(() => { switchPipelineEpisode(host.api, 'ep-2') })
    await waitFor(() => { expect(view.container.querySelectorAll('[data-role-card]').length).toBe(0) })
    act(() => { switchPipelineEpisode(host.api, 'ep-1') })
    await waitFor(() => { expect(view.container.querySelectorAll('[data-role-card]').length).toBe(2) })
  })
})
