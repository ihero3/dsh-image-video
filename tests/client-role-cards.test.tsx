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

afterEach(cleanup)

const stamp = '2026-11-25T00:00:00.000Z'

async function renderRoles() {
  const host = fakeApi({
    episodes: [{
      schemaVersion: 1, id: 'ep-1', projectId: 'prj-1', no: 0, title: '第0集',
      script: { text: '雨夜街头，林夏撑伞走来。老周在屋檐下等她。', updatedAt: stamp },
      segments: [], storyboards: [], resourceRefs: [], assetRefs: [], createdAt: stamp, updatedAt: stamp,
    }],
  })
  host.projects.push({ schemaVersion: 1, id: 'prj-1', name: '剧', createdAt: stamp, updatedAt: stamp } as never)
  host.resources.push({
    schemaVersion: 1, id: 'res-existing', projectId: 'prj-1', kind: 'role', name: '老周',
    note: '伞铺老板', scope: 'project', createdAt: stamp, updatedAt: stamp,
  })
  host.skills.push({
    schemaVersion: 1, id: 'skl-role', kind: 'director', name: '导演技能',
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

  it('三视图字段可编辑，一致性提示随缺图变化（P1-1）', async () => {
    const { view } = await renderRoles()
    await extractRoles(view)
    const head = view.container.querySelector('[data-role-card] [data-role-card-head]') as HTMLElement
    const cardId = head.getAttribute('data-role-card-head')!
    // 新卡无三视图 → 提示缺三张；提示只做建议，不阻断生成
    const hint = (): HTMLElement =>
      view.container.querySelector(`[data-role-card-consistency="${cardId}"]`) as HTMLElement
    await waitFor(() => { expect(hint()).toBeTruthy() })
    expect(hint().textContent).toContain(en.roleViewFront)
    expect(hint().textContent).toContain(en.roleViewSide)
    expect(hint().textContent).toContain(en.roleViewBack)

    const setView = (field: string, value: string): void => {
      const input = view.container.querySelector(
        `[data-role-card-views="${cardId}"] [data-role-card-view="${field}"]`,
      ) as HTMLInputElement
      fireEvent.change(input, { target: { value } })
    }
    setView('front', '/outputs/front.png')
    setView('side', '/outputs/side.png')
    setView('back', '/outputs/back.png')
    await waitFor(() => { expect(hint().textContent).toContain(en.roleConsistencyNoReference) })
    // 补主参考图后只剩「一致性仍取决于模型」的如实说明
    fireEvent.change(view.container.querySelector(`[data-role-card-primary-view="${cardId}"]`) as HTMLInputElement, {
      target: { value: '/outputs/front.png' },
    })
    await waitFor(() => { expect(hint().textContent).toBe(en.roleConsistencyOk) })
  })

  it('候选可直接加入本集提示词库（不再只有「加入资源库」一条路）', async () => {
    const { host, view } = await renderRoles()
    await extractRoles(view)
    // 提取结果里「老周」已在资源库，但仍应给「加入本集提示词库」
    expect(view.container.querySelector('[data-extract-add-prompt="老周"]')).toBeTruthy()
    fireEvent.click(view.container.querySelector('[data-extract-add-prompt="林夏"]') as HTMLButtonElement)
    await waitFor(() => { expect(host.prompts.some(row => row.name === '林夏' && row.episodeId === 'ep-1')).toBe(true) })
    const saved = host.prompts.find(row => row.name === '林夏' && row.episodeId === 'ep-1')!
    expect(saved.projectId).toBe('prj-1')
    expect(saved.category).toBe('character')
    // 存提示词不该顺手建资源
    expect(host.resources.some(item => item.name === '林夏')).toBe(false)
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

  it('三视图批量出图：按正面/侧面/背面顺序生成并写回视图与主参考图（P1-1）', async () => {
    const { host, view } = await renderRoles()
    await extractRoles(view)
    const cardId = view.container.querySelector('[data-role-card-head]')!.getAttribute('data-role-card-head')!
    // 替身默认三张都返回同一路径，看不出「各自落到哪个字段」；这里按序给不同路径
    const inputs: Array<{ prompt: string }> = []
    let generated = 0
    host.api.generateMedia = async input => {
      generated += 1
      inputs.push({ prompt: input.prompt })
      const path = `/tmp/outputs/view-${generated}.png`
      return {
        mediaMode: 'image', path, bytes: 100,
        asset: { schemaVersion: 4, id: `ast-view-${generated}`, projectId: 'prj-1', kind: 'image', path, bytes: 100, createdAt: stamp },
      } as never
    }
    fireEvent.click(view.container.querySelector(`[data-role-card-generate-views="${cardId}"]`) as HTMLButtonElement)

    await waitFor(() => { expect(inputs).toHaveLength(3) })
    expect(inputs[0]?.prompt).toContain(en.roleViewPromptFront)
    expect(inputs[1]?.prompt).toContain(en.roleViewPromptSide)
    expect(inputs[2]?.prompt).toContain(en.roleViewPromptBack)

    const viewValue = (field: string): string => {
      const input = view.container.querySelector(
        `[data-role-card-view-id="${cardId}"][data-role-card-view="${field}"]`,
      ) as HTMLInputElement
      return input.value
    }
    await waitFor(() => {
      expect(viewValue('front')).toBe('/tmp/outputs/view-1.png')
      expect(viewValue('side')).toBe('/tmp/outputs/view-2.png')
      expect(viewValue('back')).toBe('/tmp/outputs/view-3.png')
    })
    // 主参考图自动取正面（原先为空）；资源库只更新一张主图，不重复建条目
    expect((view.container.querySelector(`[data-role-card-primary-view="${cardId}"]`) as HTMLInputElement).value)
      .toBe('/tmp/outputs/view-1.png')
    await waitFor(() => {
      expect(host.resources.filter(item => item.name === '林夏')).toHaveLength(1)
      expect(host.resources.find(item => item.name === '林夏')?.assetPath).toBe('/tmp/outputs/view-1.png')
    })
    // 三视图齐 + 主参考齐 → 一致性提示回到「参考齐备」
    await waitFor(() => { expect(view.container.textContent).toContain(en.roleConsistencyOk) })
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
