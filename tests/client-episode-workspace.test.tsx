// @vitest-environment jsdom
/**
 * M2：本集工作区（剧本 → 分段 → 分镜 → 就地生成）。
 *
 * 覆盖：剧本失焦保存、分段时长快捷、分段提示词拆镜落库、逐镜编辑与按镜生成、
 * 分段折叠/展开、引用选择面板（图片/视频 + 缩略图 + 搜索）、引用 chip 与 `[@n]` 插入、
 * 一键生成图片/视频、镜头级模型选择与生成按钮。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'
import type { EpisodeRecord, SegmentRecord, ShotRecord, StoryboardRecord } from '../src/workbench/episodes.ts'
import type { AssetRecord, ResourceRecord } from '../src/workbench/records.ts'
import type { SkillRecord } from '../src/workbench/skills.ts'

afterEach(cleanup)

const STAMP = '2026-11-09T00:00:00.000Z'

/** 一个剧集（工作台要求有 activeProject 才会加载集）。 */
function project(): Record<string, unknown> {
  return { schemaVersion: 1, id: 'prj-1', name: '测试剧', createdAt: STAMP, updatedAt: STAMP }
}

function segment(id: string, order: number, extra: Partial<SegmentRecord> = {}): SegmentRecord {
  return {
    schemaVersion: 1, id, episodeId: 'ep-1', order, durationSec: 5,
    promptText: '开场', refs: [], ...extra,
  }
}

function shot(id: string, order: number, extra: Partial<ShotRecord> = {}): ShotRecord {
  return {
    id, order, durationSec: 3,
    imagePrompt: `图片 ${order}`, videoPrompt: `视频 ${order}`, refs: [], ...extra,
  }
}

function storyboard(segmentId: string, shots: ShotRecord[]): StoryboardRecord {
  return { schemaVersion: 1, id: 'sb-1', episodeId: 'ep-1', segmentId, shots, updatedAt: STAMP }
}

/** 一集；默认一段、可选分镜与引用。 */
function episode(options: {
  segments?: readonly SegmentRecord[]
  storyboards?: readonly StoryboardRecord[]
  resourceRefs?: EpisodeRecord['resourceRefs']
  assetRefs?: EpisodeRecord['assetRefs']
  card?: EpisodeRecord['card']
  script?: string
} = {}): EpisodeRecord {
  return {
    schemaVersion: 1, id: 'ep-1', projectId: 'prj-1', no: 1, title: '第1集',
    ...options.card === undefined ? {} : { card: options.card },
    script: { text: options.script ?? '', updatedAt: STAMP },
    segments: options.segments ?? [segment('seg-1', 1)],
    storyboards: options.storyboards ?? [],
    resourceRefs: options.resourceRefs ?? [],
    assetRefs: options.assetRefs ?? [],
    createdAt: STAMP, updatedAt: STAMP,
  }
}

function resource(id: string, name: string, extra: Partial<ResourceRecord> = {}): ResourceRecord {
  return {
    schemaVersion: 1, id, projectId: 'prj-1', kind: 'role', name, scope: 'project',
    createdAt: STAMP, updatedAt: STAMP, ...extra,
  } as ResourceRecord
}

function asset(id: string, path: string, kind: AssetRecord['kind'] = 'image'): AssetRecord {
  return {
    schemaVersion: 4, id, projectId: 'prj-1', kind, path, bytes: 2048,
    createdAt: STAMP,
  } as AssetRecord
}

/** 挂载到「剧本生成」页的「本集工作区」出现为止。 */
async function renderWorkspace(
  options: Parameters<typeof episode>[0] & {
    skills?: readonly SkillRecord[]
    resources?: readonly ResourceRecord[]
    modelCards?: ReadonlyArray<{ id: string; name: string }>
  } = {},
) {
  const host = fakeApi({
    episodes: [episode(options)],
    assets: [asset('ast-1', '/tmp/outputs/ref.png'), asset('ast-2', '/tmp/outputs/clip.mp4', 'video')],
    ...options.skills === undefined ? {} : { skills: options.skills },
  })
  host.modelCards.push(...(options.modelCards ?? []))
  host.projects.push(project() as never)
  host.resources.push(...(options.resources ?? [resource('res-1', '主角')]))
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
  await waitFor(() => { expect(view.container.querySelector('[data-episode-workspace="ep-1"]')).toBeTruthy() })
  return { host, view }
}

describe('本集工作区（剧本 → 分段 → 分镜）', () => {
  it('separates the segment action row from the model and skill selectors', async () => {
    const { view } = await renderWorkspace()
    expect(view.container.querySelector('[data-script-selectors] + .iv-sb-segment-head')).toBeTruthy()
  })

  it('autosaves the episode script on blur and shows the save state', async () => {
    const { host, view } = await renderWorkspace()
    const script = view.container.querySelector('[data-episode-script]') as HTMLTextAreaElement
    fireEvent.change(script, { target: { value: '第一场：雨夜街头' } })
    await waitFor(() => {
      expect(view.container.querySelector('[data-episode-script-state]')?.getAttribute('data-episode-script-state')).toBe('dirty')
    })
    fireEvent.blur(script)
    await waitFor(() => {
      expect(view.container.querySelector('[data-episode-script-state]')?.getAttribute('data-episode-script-state')).toBe('saved')
      expect(host.episodes[0]?.script.text).toBe('第一场：雨夜街头')
    })
  })

  it('folds the outline and the episode card into one disclosure', async () => {
    const { view } = await renderWorkspace({ card: { logline: '一句话梗概' } })
    // 只有一个「分集表」折叠块：建集工具与本集编剧卡共用它，卡片区降为块内分隔。
    expect(view.container.querySelectorAll('[data-episode-outline-block]')).toHaveLength(1)
    expect(view.container.querySelector('.iv-sc-card')).toBeNull()
    const cardSection = view.container.querySelector('[data-episode-card-block="true"]') as HTMLElement
    expect(cardSection).toBeTruthy()
    expect(cardSection.querySelector('[data-episode-card="logline"]')).toBeTruthy()
    // 分隔区仍留在建集块内部，不另起一个 <details>。
    expect(cardSection.closest('[data-episode-outline-block]')).toBeTruthy()
    expect(cardSection.closest('details')?.querySelectorAll('[data-episode-outline-generate]')).toHaveLength(1)
  })

  it('shows the episode card and saves an edited field on blur', async () => {
    const { host, view } = await renderWorkspace({ card: { logline: '一句话梗概', hook: '他会不会回头' } })
    const logline = view.container.querySelector('[data-episode-card="logline"]') as HTMLInputElement
    expect(logline.value).toBe('一句话梗概')
    const goal = view.container.querySelector('[data-episode-card="goal"]') as HTMLInputElement
    fireEvent.change(goal, { target: { value: '活着离开码头' } })
    fireEvent.blur(goal)
    await waitFor(() => {
      expect(host.episodes[0]?.card).toEqual({
        logline: '一句话梗概', hook: '他会不会回头', goal: '活着离开码头',
      })
    })
    // 付费卡点是布尔字段：勾上后落库 paywall: true
    const paywall = view.container.querySelector('[data-episode-card="paywall"]') as HTMLInputElement
    fireEvent.click(paywall)
    fireEvent.blur(paywall)
    await waitFor(() => {
      expect(host.episodes[0]?.card).toEqual({
        logline: '一句话梗概', hook: '他会不会回头', goal: '活着离开码头', paywall: true,
      })
    })
    // 清空一个字段后再失焦：该字段从卡片里消失，其余字段不动
    fireEvent.change(goal, { target: { value: '' } })
    fireEvent.blur(goal)
    await waitFor(() => {
      expect(host.episodes[0]?.card).toEqual({
        logline: '一句话梗概', hook: '他会不会回头', paywall: true,
      })
    })
  })

  it('generates an outline and creates the episodes right away (title + card, dropdown refreshes)', async () => {
    const { host, view } = await renderWorkspace({ script: '第1集 雨夜\n林夏撑伞。' })
    const before = host.episodes.length
    fireEvent.click(view.container.querySelector('[data-episode-outline-generate="true"]') as HTMLButtonElement)
    // 生成即建集：outline 的每一行都落成独立集，卡片随之写入，零额外模型调用。
    await waitFor(() => {
      expect(host.episodes.length).toBe(before + 3)
    })
    const created = host.episodes.slice(before)
    expect(created.map(episode => episode.title)).toEqual(['第1集要点', '第2集要点', '第3集要点'])
    expect(created.every(episode => episode.card?.logline !== undefined)).toBe(true)
    // 顶部集下拉框刷新并切到第一集新建的集
    const picker = view.container.querySelector('[data-module-episode-select="true"]') as HTMLSelectElement
    await waitFor(() => {
      expect(picker.options.length).toBe(before + 3)
      expect(picker.value).toBe(created[0]!.id)
    })
    // 不再有草稿手改 / 逐行展开入口
    expect(view.container.querySelector('[data-episode-outline-expand="0"]')).toBeNull()
    expect(view.container.querySelector('[data-episode-outline-target-sec="true"]')).toBeNull()
  })

  it('edits the scene heading and characters on the segment', async () => {
    const { host, view } = await renderWorkspace({ segments: [segment('seg-1', 1)] })
    const toggle = view.container.querySelector('[data-segment-toggle="seg-1"]') as HTMLElement | null
    if (toggle?.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle)
    const intExt = view.container.querySelector('[data-scene-int-ext="seg-1"]') as HTMLSelectElement
    fireEvent.change(intExt, { target: { value: 'ext' } })
    await waitFor(() => { expect(host.episodes[0]?.segments[0]?.sceneHeading?.intExt).toBe('ext') })
    const location = view.container.querySelector('[data-scene-location="seg-1"]') as HTMLInputElement
    fireEvent.blur(location, { target: { value: '天台' } })
    await waitFor(() => { expect(host.episodes[0]?.segments[0]?.sceneHeading?.location).toBe('天台') })
    const time = view.container.querySelector('[data-scene-time="seg-1"]') as HTMLSelectElement
    fireEvent.change(time, { target: { value: 'night' } })
    await waitFor(() => { expect(host.episodes[0]?.segments[0]?.sceneHeading?.timeOfDay).toBe('night') })
    const characters = view.container.querySelector('[data-scene-characters="seg-1"]') as HTMLInputElement
    fireEvent.blur(characters, { target: { value: '林夏、追兵' } })
    await waitFor(() => {
      expect(host.episodes[0]?.segments[0]?.charactersPresent).toEqual(['林夏', '追兵'])
    })
    expect(host.episodes[0]?.segments[0]?.sceneHeading).toEqual({ intExt: 'ext', location: '天台', timeOfDay: 'night' })
  })

  it('runs the rule-only rhythm check and shows the empty state', async () => {
    const { view } = await renderWorkspace()
    fireEvent.click(view.container.querySelector('[data-episode-rhythm-run="true"]') as HTMLButtonElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-episode-rhythm-empty="true"]')).toBeTruthy()
    })
    expect(view.container.querySelector('[data-episode-rhythm-checked="true"]')?.textContent).toContain('0')
  })

  it('changes the segment duration with a preset and keeps 30/60/180 available', async () => {
    const { host, view } = await renderWorkspace()
    const preset = view.container.querySelector('[data-segment-duration="60"]') as HTMLElement
    expect(preset.textContent).toBe('60s')
    fireEvent.click(preset)
    await waitFor(() => {
      expect(host.episodes[0]?.segments[0]?.durationSec).toBe(60)
      expect((view.container.querySelector('[data-segment-duration-input="seg-1"]') as HTMLInputElement).value).toBe('60')
    })
    expect([...view.container.querySelectorAll('[data-segment-duration]')].map(button => button.textContent))
      .toEqual(['30s', '60s', '180s'])
  })

  it('段级主按钮禁用时给出原因 title，可用时移除', async () => {
    const { view } = await renderWorkspace()
    // 默认夹具：段有提示词、无分镜 →「生成分镜脚本」可用无 title，
    //「一键生成图片」禁用且解释原因
    const plan = view.container.querySelector('[data-segment-plan="seg-1"]') as HTMLButtonElement
    const genImages = view.container.querySelector('[data-segment-generate-all-images="seg-1"]') as HTMLButtonElement
    // disabled 按钮不触发原生 hover，原因挂包装层上（按钮自身不再有 title）
    const planWrap = view.container.querySelector('[data-segment-plan-wrap="seg-1"]') as HTMLElement
    const genWrap = view.container.querySelector('[data-segment-gen-images-wrap="seg-1"]') as HTMLElement
    expect(plan.disabled).toBe(false)
    expect(planWrap.getAttribute('title')).toBeNull()
    expect(genImages.disabled).toBe(true)
    expect(genWrap.getAttribute('title')).toBeTruthy()
    view.unmount()

    // 造出分镜后「一键生成图片」可用，title 撤掉
    const withShots = await renderWorkspace({ storyboards: [storyboard('seg-1', [shot('shot-1', 1)])] })
    const genEnabled = withShots.view.container.querySelector('[data-segment-generate-all-images="seg-1"]') as HTMLButtonElement
    const genEnabledWrap = withShots.view.container.querySelector('[data-segment-gen-images-wrap="seg-1"]') as HTMLElement
    await waitFor(() => { expect(genEnabled.disabled).toBe(false) })
    expect(genEnabledWrap.getAttribute('title')).toBeNull()
    withShots.view.unmount()

    // 提示词为空的段：「生成分镜脚本」禁用且解释原因
    const noPrompt = await renderWorkspace({ segments: [segment('seg-empty', 1, { promptText: '' })] })
    const planDisabled = noPrompt.view.container.querySelector('[data-segment-plan="seg-empty"]') as HTMLButtonElement
    const planDisabledWrap = noPrompt.view.container.querySelector('[data-segment-plan-wrap="seg-empty"]') as HTMLElement
    expect(planDisabled.disabled).toBe(true)
    expect(planDisabledWrap.getAttribute('title')).toBeTruthy()
  })

  it('autoSplit 在缺文本模型时把禁用原因挂包装层（按钮自身无 title）', async () => {
    const { view } = await renderWorkspace()
    const auto = view.container.querySelector('[data-segment-auto]') as HTMLButtonElement
    const autoWrap = view.container.querySelector('[data-segment-auto-wrap]') as HTMLElement
    expect(autoWrap).toBeTruthy()
    expect(auto.getAttribute('title')).toBeNull()
    // 默认夹具走 scriptSplitHint（模型模式关），包装层恒有说明；按钮自身不挂 title
    expect(autoWrap.getAttribute('title')).toBeTruthy()
  })

  it('总时长只累加有镜头的段，新增的空段不计入', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1)])],
    })
    const total = () => Number((view.container.querySelector('[data-episode-duration]') as HTMLElement)
      .getAttribute('data-episode-total-seconds'))
    expect(total()).toBe(5)

    fireEvent.click(view.container.querySelector('[data-segment-duration="60"]') as HTMLElement)
    await waitFor(() => { expect(total()).toBe(60) })

    // 新段是空段（0 镜），不该把它的 30s 算进总时长，否则又和成片 / 时间轴对不上
    fireEvent.click(view.container.querySelector('[data-segment-add]') as HTMLElement)
    await waitFor(() => {
      expect(host.episodes[0]?.segments).toHaveLength(2)
      expect(total()).toBe(60)
    })
  })

  it('plans a storyboard from the segment prompt and lands the shots', async () => {
    const { host, view } = await renderWorkspace()
    fireEvent.click(view.container.querySelector('[data-segment-plan="seg-1"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-segment-storyboard="seg-1"]')).toBeTruthy()
      expect(view.container.querySelectorAll('[data-shot]').length).toBe(2)
    })
    expect(host.storyboardPayloads[0]?.script).toBe('开场')
    expect(host.episodes[0]?.storyboards[0]?.shots.length).toBe(2)
  })

  it('拆出的分镜自动带上资源引用与逐秒帧，不用先手动加引用', async () => {
    // 用户口径：生成剧本 / 分镜时就把角色、服化道引用与逐秒提示词一起处理好。
    const { host, view } = await renderWorkspace({
      segments: [segment('seg-1', 1, {
        promptText: '林夏在天台撑伞',
        durationSec: 6,
        refs: [{ kind: 'resource', id: 'res-1', order: 1 }],
      })],
      resources: [resource('res-1', '林夏')],
    })
    fireEvent.click(view.container.querySelector('[data-segment-plan="seg-1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-shot]').length).toBeGreaterThan(0) })
    const shots = host.episodes[0]?.storyboards[0]?.shots ?? []
    // 段上的资源引用带到每一镜；逐秒帧只按真实画面句出帧、不填占位（本镜 3 句画面 → 3 帧）
    expect(shots[0]?.refs.map(ref => ref.id)).toContain('res-1')
    expect(shots[0]?.frames).toHaveLength(3)
    expect(shots[0]?.frames.every(frame => frame.framePrompt !== '延续上一秒画面')).toBe(true)
    expect(shots[0]?.framesSource).toBe('rule')
  })

  it('打开本集时给没有逐秒帧的旧镜头按规则补齐', async () => {
    // 旧数据里的镜头只有 imagePrompt / videoPrompt，界面会显示「0/5」；打开时补一次。
    // 只补界面不写盘：写盘会跟用户随后加 / 删镜头抢写，把新镜头覆盖回去。
    const { view } = await renderWorkspace({
      segments: [segment('seg-1', 1, { durationSec: 4 })],
      storyboards: [storyboard('seg-1', [shot('shot-1', 1, { durationSec: 4 })])],
    })
    await waitFor(() => {
      expect(view.container.querySelector('[data-shot-frames-empty="shot-1"]')).toBeNull()
    })
    // 一句画面只出 1 条真实帧，不填「延续上一秒」占位；不足秒数由 AI 按秒补齐
    expect(view.container.querySelectorAll('[data-shot-frame-prompt^="shot-1:"]').length).toBe(1)
  })

  it('splits storyboard shots so their durations sum exactly to the segment duration', async () => {
    const { host, view } = await renderWorkspace({ segments: [segment('seg-1', 1, { durationSec: 5 })] })
    fireEvent.click(view.container.querySelector('[data-segment-plan="seg-1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-shot]').length).toBe(2) })
    const durations = host.episodes[0]?.storyboards[0]?.shots.map(shot => shot.durationSec) ?? []
    expect(durations.reduce((sum, value) => sum + value, 0)).toBe(5)
    expect(durations).toEqual([3, 2]) // 余数给靠前镜头
  })

  it('changing segment duration redistributes shot durations and keeps the sum equal', async () => {
    const { host, view } = await renderWorkspace({
      segments: [segment('seg-1', 1, { durationSec: 5 })],
      storyboards: [storyboard('seg-1', [shot('shot-1', 1), shot('shot-2', 2)])],
    })
    fireEvent.click(view.container.querySelector('[data-segment-duration="60"]') as HTMLElement)
    await waitFor(() => {
      const durations = host.episodes[0]?.storyboards[0]?.shots.map(item => item.durationSec) ?? []
      expect(durations.reduce((sum, value) => sum + value, 0)).toBe(60)
      expect(host.episodes[0]?.segments[0]?.durationSec).toBe(60)
    })
    // 两个镜头平分 60 → 各 30
    expect(host.episodes[0]?.storyboards[0]?.shots.map(item => item.durationSec)).toEqual([30, 30])
  })

  it('changing one shot duration makes the segment duration follow the sum of all shots', async () => {
    const { host, view } = await renderWorkspace({
      segments: [segment('seg-1', 1, { durationSec: 6 })],
      storyboards: [storyboard('seg-1', [shot('shot-1', 1, { durationSec: 3 }), shot('shot-2', 2, { durationSec: 3 })])],
    })
    const input = view.container.querySelector('[data-shot-duration="shot-1"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: '10' } })
    fireEvent.blur(input)
    await waitFor(() => {
      expect(host.episodes[0]?.segments[0]?.durationSec).toBe(13) // 10 + 3
      const durations = host.episodes[0]?.storyboards[0]?.shots.map(item => item.durationSec) ?? []
      expect(durations.reduce((sum, value) => sum + value, 0)).toBe(13)
    })
  })

  it('adding or removing a shot redistributes durations so sum stays equal to the segment', async () => {
    const { host, view } = await renderWorkspace({
      segments: [segment('seg-1', 1, { durationSec: 6 })],
      storyboards: [storyboard('seg-1', [shot('shot-1', 1, { durationSec: 3 }), shot('shot-2', 2, { durationSec: 3 })])],
    })
    // 加一镜：6 秒 / 3 = 各 2 秒
    fireEvent.click(view.container.querySelector('[data-shot-add="seg-1"]') as HTMLElement)
    await waitFor(() => {
      const durations = host.episodes[0]?.storyboards[0]?.shots.map(item => item.durationSec) ?? []
      expect(durations).toEqual([2, 2, 2])
    })
    // 删一镜（删掉原来的 shot-1）：剩 2 镜，6 秒重新平分 → 各 3 秒
    fireEvent.click(view.container.querySelector('[data-shot-remove="shot-1"]') as HTMLElement)
    await waitFor(() => {
      const durations = (host.episodes[0]?.storyboards[0]?.shots ?? []).map(item => item.durationSec)
      expect(durations).toEqual([3, 3])
      const sum = durations.reduce((total, value) => total + value, 0)
      expect(sum).toBe(host.episodes[0]?.segments[0]?.durationSec)
      expect(sum).toBe(6)
    })
  })

  it('generates a shot image with episode/segment/shot attribution', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1), shot('shot-2', 2)])],
    })
    // 逐镜生成按钮与分段操作按钮共用同一套 action 样式
    for (const selector of ['[data-shot-generate-image="shot-1"]']) {
      const button = view.container.querySelector(selector) as HTMLElement
      expect(button.classList.contains('iv-btn--action')).toBe(true)
      expect(button.classList.contains('iv-btn--action--soft')).toBe(true)
    }
    fireEvent.click(view.container.querySelector('[data-shot-generate-image="shot-2"]') as HTMLElement)
    await waitFor(() => { expect(host.generatePayloads.length).toBe(1) })
    expect(host.generatePayloads[0]).toMatchObject({
      mediaMode: 'image', prompt: '图片 2', episodeId: 'ep-1', segmentId: 'seg-1', shotId: 'shot-2',
    })
    await waitFor(() => { expect(view.container.textContent).toContain(en.shotImageDone.replace('{n}', '2')) })
  })

  it('分镜的模型标签、下拉、生成按钮同处一行容器（标签不再独占一行）', async () => {
    const { view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1)])],
    })
    // 图像模型是一个紧凑行容器，标签 span 与下拉、按钮都在其中
    for (const [selectSel, buttonSel, label] of [
      ['[data-shot-image-model="shot-1"]', '[data-shot-generate-image="shot-1"]', en.generateImageModel],
    ] as const) {
      const select = view.container.querySelector(selectSel) as HTMLElement
      const button = view.container.querySelector(buttonSel) as HTMLElement
      const row = select.closest('.iv-shot-tool-row') as HTMLElement
      expect(row, selectSel).not.toBeNull()
      expect(row.contains(button)).toBe(true)
      expect(row.textContent).toContain(label)
      // 旧结构里把标签包成 iv-sb-field 导致独占一行，新结构不再有
      expect(row.querySelector('.iv-sb-field')).toBeNull()
    }
  })

  it('分镜主区按「分镜提示词 → 图像模型/生成 → 逐秒关键帧」排列，没有视频生成行', async () => {
    const { view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1)])],
    })
    const main = view.container.querySelector('.iv-shot-prompt-main') as HTMLElement
    expect(main).not.toBeNull()
    const order = Array.from(main.children).map(child => (
      child.classList.contains('iv-sb-field') ? 'field'
        : child.classList.contains('iv-shot-tool-row') ? 'tool' : 'other'
    ))
    expect(order).toEqual(['field', 'tool', 'other'])
    expect(main.querySelectorAll(':scope > .iv-sb-field')).toHaveLength(1)
    expect(main.querySelectorAll(':scope > .iv-shot-tool-row')).toHaveLength(1)
    expect(main.querySelector('[data-shot-generate-video]')).toBeNull()
    expect(main.querySelector('[data-shot-final-prompt]')).toBeNull()
  })

  it('逐秒提示词自动生成，手改过的秒数在重新生成后仍保留', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1)])],
    })
    fireEvent.click(view.container.querySelector('[data-shot-generate-frames="shot-1"]') as HTMLElement)
    await waitFor(() => {
      expect(host.episodes[0]?.storyboards[0]?.shots[0]?.frames?.length).toBe(3)
    })
    expect(view.container.querySelectorAll('[data-shot-frame-prompt^="shot-1:"]')).toHaveLength(3)
    const first = view.container.querySelector('[data-shot-frame-prompt="shot-1:1"]') as HTMLTextAreaElement
    fireEvent.change(first, { target: { value: '手改的第一秒' } })
    await waitFor(() => {
      expect(host.episodes[0]?.storyboards[0]?.shots[0]?.frames?.[0]?.framePrompt).toBe('手改的第一秒')
    })
    fireEvent.click(view.container.querySelector('[data-shot-generate-frames="shot-1"]') as HTMLElement)
    await waitFor(() => {
      expect(host.episodes[0]?.storyboards[0]?.shots[0]?.frames?.[0]?.framePrompt).toBe('手改的第一秒')
      expect(host.episodes[0]?.storyboards[0]?.shots[0]?.frames?.[1]?.framePrompt).toContain('第 2 秒')
    })
    expect(view.container.querySelector('[data-shot-final-prompt]')).toBeNull()
  })

  it('逐秒提示词下拉只有真实模型，选中后把 provider/model 交给宿主', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1)])],
    })
    const select = view.container.querySelector('[data-shot-frames-text-model="shot-1"]') as HTMLSelectElement
    expect(select).toBeTruthy()
    // 已移除「默认规则」：下拉里不应有 rules / 空值选项
    expect([...select.options].map(option => option.value)).not.toContain('rules')
    expect([...select.options].map(option => option.value)).not.toContain('')

    fireEvent.change(select, { target: { value: 'fake::fake-text' } })
    fireEvent.click(view.container.querySelector('[data-shot-generate-frames="shot-1"]') as HTMLElement)
    await waitFor(() => { expect(host.framePromptInputs).toHaveLength(1) })
    expect(host.framePromptInputs[0]).toEqual({ durationSec: 3, provider: 'fake', model: 'fake-text' })
  })

  it('逐秒下拉不手动选时也带首个模型，不再空 state 导致宿主报错', async () => {
    // 回归：删掉空值选项后 React 会显示首个 option，但 state 仍是 ''；
    // 若不同步 state，请求不带 provider/model，宿主会抛「请先配置文本模型」。
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1)])],
    })
    fireEvent.click(view.container.querySelector('[data-shot-generate-frames="shot-1"]') as HTMLElement)
    await waitFor(() => { expect(host.framePromptInputs).toHaveLength(1) })
    expect(host.framePromptInputs[0]).toMatchObject({ provider: 'fake', model: 'fake-text' })
  })

  it('saves a shot prompt edit on blur', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1)])],
    })
    const prompt = view.container.querySelector('[data-shot-image-prompt="shot-1"]') as HTMLTextAreaElement
    fireEvent.change(prompt, { target: { value: '雨夜霓虹，主角回头' } })
    fireEvent.blur(prompt)
    await waitFor(() => {
      expect(host.episodes[0]?.storyboards[0]?.shots[0]?.imagePrompt).toBe('雨夜霓虹，主角回头')
    })
  })

  it('站位字段失焦即存，点短语只把文本插进去（不做坐标绑定）', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1)])],
    })
    const input = view.container.querySelector('[data-shot-meta="blocking:shot-1"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: '双人相对，左高右低' } })
    fireEvent.blur(input)
    await waitFor(() => {
      expect(host.episodes[0]?.storyboards[0]?.shots[0]?.blocking).toBe('双人相对，左高右低')
    })
    // 预设短语追加在后面，不覆盖已填内容
    const foregroundChip = view.container.querySelector('[data-shot-blocking-preset="foreground:shot-1"]') as HTMLElement
    expect(foregroundChip.classList.contains('on')).toBe(false)
    fireEvent.click(foregroundChip)
    await waitFor(() => {
      expect(host.episodes[0]?.storyboards[0]?.shots[0]?.blocking)
        .toBe('双人相对，左高右低；前后景：主角近景在前，对手虚化在后')
    })
    // 命中字段的短语持久高亮；可叠多个而非互斥单选
    const litChip = view.container.querySelector('[data-shot-blocking-preset="foreground:shot-1"]') as HTMLElement
    expect(litChip.classList.contains('on')).toBe(true)
    fireEvent.click(view.container.querySelector('[data-shot-blocking-preset="surround:shot-1"]') as HTMLElement)
    await waitFor(() => {
      const chips = view.container.querySelectorAll('[data-shot-blocking-preset$=":shot-1"]')
      expect([...chips].filter(chip => chip.classList.contains('on'))).toHaveLength(2)
    })
    // 再点一次已选中的短语 = 取消选中：只移除这一句并取消高亮，其余保留
    fireEvent.click(view.container.querySelector('[data-shot-blocking-preset="foreground:shot-1"]') as HTMLElement)
    await waitFor(() => {
      expect(host.episodes[0]?.storyboards[0]?.shots[0]?.blocking)
        .toBe('双人相对，左高右低；合围：三人呈三角围住主角，主角居中')
      const chips = view.container.querySelectorAll('[data-shot-blocking-preset$=":shot-1"]')
      expect([...chips].filter(chip => chip.classList.contains('on'))).toHaveLength(1)
    })
    // 取消后再点重新叠加，不重复插
    fireEvent.click(view.container.querySelector('[data-shot-blocking-preset="foreground:shot-1"]') as HTMLElement)
    await waitFor(() => {
      expect(host.episodes[0]?.storyboards[0]?.shots[0]?.blocking)
        .toBe('双人相对，左高右低；合围：三人呈三角围住主角，主角居中；前后景：主角近景在前，对手虚化在后')
    })
    // 镜头语言短语插进「运镜」，同样只动文本并高亮
    const lensChip = view.container.querySelector('[data-shot-lens-preset="aperture-wide:shot-1"]') as HTMLElement
    expect(lensChip.classList.contains('on')).toBe(false)
    fireEvent.click(lensChip)
    await waitFor(() => {
      expect(host.episodes[0]?.storyboards[0]?.shots[0]?.camera).toBe('f/1.8 大光圈，焦点落在眼睛')
      expect((view.container.querySelector('[data-shot-lens-preset="aperture-wide:shot-1"]') as HTMLElement).classList.contains('on')).toBe(true)
    })
  })

  it('suggests a resource mentioned in the shot prompt and inserts it on click (P1-4)', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1, { imagePrompt: '雨夜街头，主角撑伞走来' })])],
    })
    // 替身里固定有一个叫「主角」的资源；提示词含其名称 → 出建议（只建议，不自动绑定）
    await waitFor(() => { expect(view.container.querySelector('[data-shot-ref-suggest="true"]')).toBeTruthy() })
    // 有建议但无引用时也必须走带引用列布局，否则窄 auto 列会把建议 chip 挤成竖排
    expect((view.container.querySelector('.iv-shot-prompt-row') as HTMLElement)
      .classList.contains('iv-shot-prompt-row--with-refs')).toBe(true)
    expect(host.episodes[0]?.storyboards[0]?.shots[0]?.refs).toEqual([])
    const chip = view.container.querySelector('[data-shot-ref-suggest-id="res-1"]') as HTMLElement
    expect(chip).toBeTruthy()
    fireEvent.click(chip)
    await waitFor(() => {
      expect(host.episodes[0]?.storyboards[0]?.shots[0]?.refs[0]).toMatchObject({ kind: 'resource', id: 'res-1', order: 1 })
      // 已引用后不再建议
      expect(view.container.querySelector('[data-shot-ref-suggest="true"]')).toBeNull()
    })
  })

  it('picks an image asset for a single shot and saves it as a shot ref', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1)])],
    })
    // 无引用时右侧只保留添加按钮，不占额外宽度
    const promptRow = view.container.querySelector('.iv-shot-prompt-row') as HTMLElement
    expect(promptRow.classList.contains('iv-shot-prompt-row--with-refs')).toBe(false)
    expect(view.container.querySelector('[data-shot-refs="shot-1"]')).toBeNull()
    expect(promptRow.querySelector('[data-shot-image-prompt="shot-1"]')).toBeTruthy()
    expect(promptRow.querySelector('[data-shot-generate-frames="shot-1"]')).toBeTruthy()

    fireEvent.click(view.container.querySelector('[data-shot-ref-add="shot-1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-ref-picker="shot-1"]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-ref-picker="shot-1"] [data-ref-option="asset:ast-1"]') as HTMLElement)
    await waitFor(() => {
      expect(host.episodes[0]?.storyboards[0]?.shots[0]?.refs[0]).toMatchObject({ kind: 'asset', id: 'ast-1', order: 1 })
      // 有引用后列表出现在添加按钮下方，和两段提示词同处一行
      const row = view.container.querySelector('.iv-shot-prompt-row') as HTMLElement
      const addButton = view.container.querySelector('[data-shot-ref-add="shot-1"]') as HTMLElement
      const refsBlock = view.container.querySelector('[data-shot-refs="shot-1"]') as HTMLElement
      expect(row.classList.contains('iv-shot-prompt-row--with-refs')).toBe(true)
      expect(refsBlock?.closest('.iv-shot-ref-side')).toBeTruthy()
      expect(addButton.compareDocumentPosition(refsBlock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      // 同一素材不会重复出现在选择器里
      expect(view.container.querySelector('[data-ref-picker="shot-1"] [data-ref-option="asset:ast-1"]')).toBeNull()
    })
  })

  it('asks before rebuilding the canvas and offers an undo (2026-11-26)', async () => {
    const host = fakeApi({
      episodes: [episode({ storyboards: [storyboard('seg-1', [shot('shot-1', 1)])] })],
      workflows: [{
        schemaVersion: 1, id: 'wfl-ep-ep-1', projectId: 'prj-1', name: '旧图',
        nodes: [], edges: [], createdAt: STAMP, updatedAt: STAMP,
      }],
    })
    host.projects.push(project() as never)
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    fireEvent.click(await screen.findByRole('button', { name: en.modeScript }))
    await waitFor(() => { expect(view.container.querySelector('[data-episode-workspace="ep-1"]')).toBeTruthy() })

    fireEvent.click(view.container.querySelector('[data-episode-sync-workflow="true"]') as HTMLElement)
    expect(view.container.querySelector('[role="dialog"]')).toBeTruthy()
    expect(host.workflows.find(item => item.id === 'wfl-ep-ep-1')?.nodes).toHaveLength(0)
    fireEvent.click(view.container.querySelector('[data-episode-sync-cancel="true"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-episode-sync-confirm="true"]')).toBeNull() })

    fireEvent.click(view.container.querySelector('[data-episode-sync-workflow="true"]') as HTMLElement)
    fireEvent.click(view.container.querySelector('[data-episode-sync-confirm="true"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-episode-sync-undo-notice]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-episode-sync-undo="true"]') as HTMLElement)
    await waitFor(() => { expect(host.calls).toContain('workflows/save') })
    expect(host.workflows.find(item => item.id === 'wfl-ep-ep-1')?.nodes).toHaveLength(0)
  })

  it('syncs the storyboard to one workflow and exports only this episode', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1)])],
    })
    fireEvent.click(view.container.querySelector('[data-episode-sync-workflow="true"]') as HTMLElement)
    fireEvent.click(view.container.querySelector('[data-episode-sync-confirm="true"]') as HTMLElement)
    await waitFor(() => { expect(host.workflows.some(item => item.id === 'wfl-ep-ep-1')).toBe(true) })
    await waitFor(() => { expect(view.container.textContent).toContain(en.episodeSyncWorkflowDone.replace('{name}', '第1集 分镜')) })

    // 再点一次仍是同一份工作流（幂等由宿主保证）
    fireEvent.click(view.container.querySelector('[data-episode-sync-workflow="true"]') as HTMLElement)
    fireEvent.click(view.container.querySelector('[data-episode-sync-confirm="true"]') as HTMLElement)
    await waitFor(() => { expect(host.workflows.filter(item => item.id === 'wfl-ep-ep-1')).toHaveLength(1) })

    fireEvent.click(view.container.querySelector('[data-episode-export="true"]') as HTMLElement)
    await waitFor(() => {
      expect(host.calls).toContain('episodes/export')
      expect(view.container.textContent).toContain(en.episodeExportDone.replace('{path}', '/tmp/outputs/episodes/ep-1/episode.json'))
    })

    // 编剧协作包：分集表 / 人物小传 / 场景表 / 连续性清单一次导出，回显落盘路径
    fireEvent.click(view.container.querySelector('[data-episode-screenplay-export="true"]') as HTMLElement)
    await waitFor(() => {
      expect(host.calls).toContain('episodes/export-screenplay')
      expect(view.container.textContent)
        .toContain(en.screenplayExportDone.replace('{path}', '/tmp/outputs/screenplay/prj-1/screenplay.md'))
    })
  })

  it('imports an episode.json into a new episode without touching the current one', async () => {
    const { host, view } = await renderWorkspace()
    const input = view.container.querySelector('[data-episode-import-file="true"]') as HTMLInputElement
    const manifest = {
      plugin: 'dsh-image-video', formatVersion: 2, exportedAt: STAMP, projectId: 'prj-1',
      episode: { id: 'ep-source', no: 0, title: '导入的集', script: '导入剧本', durationSec: 0 },
      segments: [], storyboards: [], resourceRefs: [], assetRefs: [], files: [], missing: [],
    }
    const file = new File([JSON.stringify(manifest)], 'episode.json', { type: 'application/json' })
    fireEvent.change(input, { target: { files: [file] } })

    await waitFor(() => {
      expect(host.calls).toContain('episodes/import')
      expect(host.episodes.some(item => item.title === '导入的集')).toBe(true)
      expect(view.container.textContent).toContain(en.episodeImportDone.replace('{no}', '2').replace('{title}', '导入的集'))
    })
  })

  it('starts splitting by default rules without needing a text model', async () => {
    const { host, view } = await renderWorkspace({ segments: [] })
    const auto = view.container.querySelector('[data-segment-auto]') as HTMLButtonElement
    // 剧本为空时不能分段
    expect(auto.disabled).toBe(true)
    fireEvent.change(view.container.querySelector('[data-episode-script]') as HTMLTextAreaElement, {
      target: { value: '第一场：雨夜街头\n\n第二场：清晨客厅' },
    })
    // 默认按规则分段：没有文本模型也能开始分段
    expect(auto.disabled).toBe(false)
    fireEvent.click(auto)

    await waitFor(() => { expect(host.episodes[0]?.segments).toHaveLength(2) })
    const created = host.episodes[0]?.segments ?? []
    expect(created.map(segment => segment.promptText)).toEqual(['第一场：雨夜街头', '第二场：清晨客厅'])
    expect(view.container.textContent).toContain(en.scriptSplitDone.replace('{n}', '2'))
  })

  it('重新分段是重建而非追加：再点一次不会复制内容、不会多出分段', async () => {
    const { host, view } = await renderWorkspace({ segments: [] })
    const script = () => view.container.querySelector('[data-episode-script]') as HTMLTextAreaElement
    const auto = () => view.container.querySelector('[data-segment-auto]') as HTMLButtonElement
    // 用户现场：一段多行的剧本（没有空行分隔），不应凭空多出内容
    const source = '等等阿斯特拉和希芬爆旦法\n可以啊，可以啊。'
    fireEvent.change(script(), { target: { value: source } })
    fireEvent.blur(script())
    await waitFor(() => { expect(host.episodes[0]?.script.text).toContain('阿斯特拉') })

    // 第一次分段：得到 1 段
    fireEvent.click(auto())
    await waitFor(() => { expect(host.episodes[0]?.segments).toHaveLength(1) })
    const first = (host.episodes[0]?.segments ?? [])[0]?.promptText

    // 再点一次「开始分段」：仍是 1 段，内容不翻倍
    fireEvent.click(auto())
    await waitFor(() => {
      expect(host.episodes[0]?.segments).toHaveLength(1)
      expect((host.episodes[0]?.segments ?? [])[0]?.promptText).toBe(first)
    })
    // 剧本框展示的分段文本也不重复
    const editor = script().value
    expect(editor.split('阿斯特拉').length - 1).toBe(1)
    expect(editor).not.toContain('可以啊，可以啊。\n\n等等阿斯特拉')
    expect(host.episodes[0]?.script.text?.split('阿斯特拉').length).toBe(2)
  })

  it('splits with the chosen text model when a real model replaces default rules', async () => {
    const { host, view } = await renderWorkspace({ segments: [] })
    const auto = () => view.container.querySelector('[data-segment-auto]') as HTMLButtonElement
    expect(auto().disabled).toBe(true)
    // 分段方式和文本模型合并成一个下拉；已移除「默认规则」，只列真实模型。
    expect(view.container.querySelector('[data-script-split-mode]')).toBeNull()
    const modelSelect = view.container.querySelector('[data-script-text-model]') as HTMLSelectElement
    await waitFor(() => { expect([...modelSelect.options].map(option => option.value)).toContain('fake::fake-text') })
    expect([...modelSelect.options].map(option => option.value)).not.toContain('rules')

    fireEvent.change(view.container.querySelector('[data-episode-script]') as HTMLTextAreaElement, {
      target: { value: '第一场：雨夜街头\n\n第二场：清晨客厅' },
    })
    fireEvent.change(modelSelect, { target: { value: 'fake::fake-text' } })
    expect(auto().disabled).toBe(false)

    fireEvent.click(auto())
    await waitFor(() => { expect(host.episodes[0]?.segments).toHaveLength(2) })
    expect(view.container.textContent).toContain(en.scriptSplitDone.replace('{n}', '2'))
  })

  it('有模型时即使未手动选，自定义段数也走模型而非本地规则切段', async () => {
    // 已移除「默认规则」与「无模型走规则」：目录里有模型时自动选中首个，
    // 「开始分段」一律走模型，不再按标点在本地合并句子。
    const { host, view } = await renderWorkspace({ segments: [] })
    fireEvent.change(view.container.querySelector('[data-episode-script]') as HTMLTextAreaElement, {
      target: { value: '第一场：雨夜街头\n\n第二场：清晨客厅\n\n第三场：天台\n\n第四场：地铁' },
    })
    const count = view.container.querySelector('[data-segment-count]') as HTMLInputElement
    expect(count.placeholder).toBe(en.pipelineAuto)
    fireEvent.change(count, { target: { value: '2' } })
    fireEvent.click(view.container.querySelector('[data-segment-auto]') as HTMLButtonElement)

    await waitFor(() => { expect(host.episodes[0]?.segments).toHaveLength(2) })
    // 走模型路径：段正文按模型拆分，不再是规则模式那种「两两拼接」
    expect(host.episodes[0]?.segments?.map(segment => segment.promptText)).toEqual([
      '第一场：雨夜街头',
      '第二场：清晨客厅',
    ])
    expect(view.container.textContent).toContain(en.scriptSplitDone.replace('{n}', '2'))
    expect(host.episodes[0]?.storyboards).toHaveLength(2)
    expect(host.episodes[0]?.storyboards.every(board => board.shots.some(shot => shot.finalPrompt !== undefined))).toBe(true)
  })

  it('passes the custom segment count to the text model', async () => {
    const { host, view } = await renderWorkspace({ segments: [] })
    const modelSelect = view.container.querySelector('[data-script-text-model]') as HTMLSelectElement
    await waitFor(() => { expect([...modelSelect.options].map(option => option.value)).toContain('fake::fake-text') })
    fireEvent.change(view.container.querySelector('[data-episode-script]') as HTMLTextAreaElement, {
      target: { value: '第一场：雨夜街头\n\n第二场：清晨客厅' },
    })
    fireEvent.change(modelSelect, { target: { value: 'fake::fake-text' } })
    fireEvent.change(view.container.querySelector('[data-segment-count]') as HTMLInputElement, {
      target: { value: '3' },
    })
    fireEvent.click(view.container.querySelector('[data-segment-auto]') as HTMLButtonElement)

    await waitFor(() => { expect(host.episodes[0]?.segments).toHaveLength(3) })
    expect(view.container.textContent).toContain(en.scriptSplitDone.replace('{n}', '3'))
    // 集生成段顺带出分镜：不用再点「生成分镜脚本」，每镜都带最终提示词
    expect(host.episodes[0]?.storyboards).toHaveLength(3)
    expect(host.episodes[0]?.storyboards.every(board => board.shots.some(shot => shot.finalPrompt !== undefined))).toBe(true)
  })

  it('refuses an out-of-range count without deleting existing segments', async () => {
    const { host, view } = await renderWorkspace()
    fireEvent.change(view.container.querySelector('[data-episode-script]') as HTMLTextAreaElement, {
      target: { value: '第一场：雨夜街头' },
    })
    fireEvent.change(view.container.querySelector('[data-segment-count]') as HTMLInputElement, {
      target: { value: '999' },
    })
    fireEvent.click(view.container.querySelector('[data-segment-auto]') as HTMLButtonElement)

    await waitFor(() => {
      expect(view.container.textContent).toContain(en.scriptSplitCountInvalid.replace('{max}', '40'))
    })
    expect(host.episodes[0]?.segments).toHaveLength(1)
    expect(host.calls).not.toContain('episodes/split')
  })

  it('shows all segment prompts in the large editor and syncs edits back, creating a new segment', async () => {
    const { host, view } = await renderWorkspace({
      segments: [
        segment('seg-1', 1, { promptText: '第一场' }),
        segment('seg-2', 2, { promptText: '第二场', durationSec: 10 }),
      ],
    })
    const script = view.container.querySelector('[data-episode-script]') as HTMLTextAreaElement
    expect(script.rows).toBe(10)
    expect(script.value).toBe('第一场\n\n第二场')
    const jump = view.container.querySelector('[data-episode-script-jump]') as HTMLSelectElement
    expect([...jump.options].map(option => option.value)).toContain('seg-2')

    fireEvent.change(script, { target: { value: '改第一场\n\n改第二场\n\n新第三场' } })
    await waitFor(() => {
      expect((view.container.querySelector('[data-segment-prompt="seg-1"]') as HTMLTextAreaElement).value).toBe('改第一场')
      expect((view.container.querySelector('[data-segment-prompt="seg-2"]') as HTMLTextAreaElement).value).toBe('改第二场')
    })
    fireEvent.blur(script)
    await waitFor(() => {
      expect(host.episodes[0]?.segments.map(candidate => candidate.promptText))
        .toEqual(['改第一场', '改第二场', '新第三场'])
      expect(host.episodes[0]?.script.text).toBe('改第一场\n\n改第二场\n\n新第三场')
    })
  })

  it('inserts a director skill into the text area and restores it to the dropdown when deleted', async () => {
    const skill: SkillRecord = {
      schemaVersion: 1, id: 'skl-1', kind: 'production', name: '电影感分镜',
      description: '', prompt: '用电影镜头语言拆解', builtin: false, enabled: true,
      createdAt: STAMP, updatedAt: STAMP,
    }
    const { host, view } = await renderWorkspace({ skills: [skill] })
    const select = () => view.container.querySelector('[data-script-skill]') as HTMLSelectElement
    const script = () => view.container.querySelector('[data-episode-script]') as HTMLTextAreaElement
    expect([...select().options].map(option => option.value)).toContain('skl-1')

    fireEvent.change(select(), { target: { value: 'skl-1' } })
    await waitFor(() => {
      expect(script().value).toContain('【@电影感分镜】')
      expect([...select().options].map(option => option.value)).not.toContain('skl-1')
    })
    // token 不进模型正文，只作为界面里的技能标记
    fireEvent.click(view.container.querySelector('[data-segment-plan="seg-1"]') as HTMLElement)
    await waitFor(() => { expect(host.storyboardPayloads[0]?.script).toBe('开场') })

    fireEvent.change(script(), { target: { value: '开场' } })
    await waitFor(() => { expect([...select().options].map(option => option.value)).toContain('skl-1') })
  })

  it('段内的分镜文本模型与技能选择器可用，技能会随分镜拆解送出', async () => {
    const skill: SkillRecord = {
      schemaVersion: 1, id: 'skl-seg', kind: 'production', name: '段内技能',
      description: '', prompt: '用极简镜头语言拆解', builtin: false, enabled: true,
      createdAt: STAMP, updatedAt: STAMP,
    }
    const { host, view } = await renderWorkspace({ skills: [skill] })
    const modelSelect = view.container.querySelector('[data-segment-text-model="seg-1"]') as HTMLSelectElement
    const skillSelect = view.container.querySelector('[data-segment-skill="seg-1"]') as HTMLSelectElement
    expect(modelSelect.disabled).toBe(false)
    expect(skillSelect.disabled).toBe(false)
    expect([...modelSelect.options].some(option => option.value !== '')).toBe(true)
    expect([...skillSelect.options].some(option => option.value === 'skl-seg')).toBe(true)

    fireEvent.change(skillSelect, { target: { value: 'skl-seg' } })
    await waitFor(() => { expect(host.episodes[0]?.segments[0]?.skillId).toBe('skl-seg') })
    fireEvent.click(view.container.querySelector('[data-segment-plan="seg-1"]') as HTMLElement)
    await waitFor(() => { expect(host.storyboardPayloads[0]?.skillId).toBe('skl-seg') })
  })

  it('分段技能可 1 主 + 2 增强叠加，删主技能后原第二条升为主并随分镜拆解送出', async () => {
    const make = (id: string, name: string): SkillRecord => ({
      schemaVersion: 1, id, kind: 'production', name,
      description: '', prompt: `${name}规则`, builtin: false, enabled: true,
      createdAt: STAMP, updatedAt: STAMP,
    })
    const { host, view } = await renderWorkspace({
      skills: [make('skl-a', '主技能'), make('skl-b', '增强甲'), make('skl-c', '增强乙')],
    })
    const slot = (index: number): HTMLSelectElement => view.container.querySelector(
      `select[data-segment-skill-slot="seg-1"][data-segment-skill-index="${index}"]`,
    ) as HTMLSelectElement

    fireEvent.change(slot(0), { target: { value: 'skl-a' } })
    await waitFor(() => { expect(host.episodes[0]?.segments[0]?.skillIds).toEqual(['skl-a']) })
    fireEvent.change(slot(1), { target: { value: 'skl-b' } })
    await waitFor(() => { expect(host.episodes[0]?.segments[0]?.skillIds).toEqual(['skl-a', 'skl-b']) })
    expect(host.episodes[0]?.segments[0]?.skillId).toBe('skl-a')

    fireEvent.click(view.container.querySelector('[data-segment-plan="seg-1"]') as HTMLElement)
    await waitFor(() => { expect(host.storyboardPayloads[0]?.skillIds).toEqual(['skl-a', 'skl-b']) })
    expect(host.storyboardPayloads[0]?.skillId).toBe('skl-a')
    await waitFor(() => { expect(host.episodes[0]?.storyboards[0]?.skillIds).toEqual(['skl-a', 'skl-b']) })

    fireEvent.change(slot(0), { target: { value: '' } })
    await waitFor(() => { expect(host.episodes[0]?.segments[0]?.skillIds).toEqual(['skl-b']) })
    expect(host.episodes[0]?.segments[0]?.skillId).toBe('skl-b')
    expect(slot(0).value).toBe('skl-b')
  })

  it('picks the image model on the segment, not at module level', async () => {
    const { host, view } = await renderWorkspace()
    fireEvent.click(view.container.querySelector('[data-segment-add]') as HTMLElement)
    await waitFor(() => { expect(host.episodes[0]?.segments).toHaveLength(2) })
    const created = host.episodes[0]?.segments[1]
    expect(created?.imageModel).toBeUndefined()

    // 段级图像模型选择器直接落库到该分段
    const picker = view.container.querySelector(`[data-segment-image-model="${created?.id}"]`) as HTMLSelectElement
    await waitFor(() => { expect([...picker.options].some(option => option.value !== '')).toBe(true) })
    const imageModel = [...picker.options].find(option => option.value !== '')!.value
    fireEvent.change(picker, { target: { value: imageModel } })
    await waitFor(() => { expect(host.episodes[0]?.segments[1]?.imageModel).toBe(imageModel) })
  })

  it('段级视频模型用实时目录，并保存分辨率', async () => {
    const { host, view } = await renderWorkspace({
      modelCards: [{ id: 'happywan', name: 'HappyWan' }, { id: 'minimax-h3', name: 'MiniMax H3' }],
    })
    const modelSelect = await waitFor(() => {
      const element = view.container.querySelector(`[data-segment-video-model="seg-1"]`)
      if (element === null) throw new Error('视频模型下拉没出现')
      return element as HTMLSelectElement
    })
    expect([...modelSelect.options].map(option => option.value)).toContain('happywan')
    fireEvent.change(modelSelect, { target: { value: 'happywan' } })
    await waitFor(() => { expect(host.episodes[0]?.segments[0]?.videoModel).toBe('happywan') })

    const resolution = await waitFor(() => {
      const element = view.container.querySelector(`[data-segment-video-resolution="seg-1"]`)
      if (element === null) throw new Error('分辨率下拉没出现')
      return element as HTMLSelectElement
    })
    expect([...resolution.options].map(option => option.value)).toEqual(['', '480P', '720P', '1080P'])
    fireEvent.change(resolution, { target: { value: '720P' } })
    await waitFor(() => { expect(host.episodes[0]?.segments[0]?.videoResolution).toBe('720P') })
  })

  it('adds references from the picker (assets and resources), inserts [@n] into the prompt, and reorders them', async () => {
    const { host, view } = await renderWorkspace()
    // 没有引用时不占右侧空间，分段提示词保持原宽度
    expect(view.container.querySelector('.iv-seg-prompt-row')?.classList.contains('iv-seg-prompt-row--with-refs')).toBe(false)
    expect(view.container.querySelector('[data-segment-refs="seg-1"]')).toBeNull()
    // 选择器列素材库的图片与视频，也列剧集资源（`F13`：提取出来的角色/场景得能引用）
    fireEvent.click(view.container.querySelector('[data-segment-ref-add="seg-1"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-ref-picker="seg-1"]')).toBeTruthy()
      expect(view.container.querySelector('[data-ref-option="resource:res-1"]')).toBeTruthy()
      expect(view.container.querySelector('[data-ref-option="asset:ast-1"]')).toBeTruthy()
      expect(view.container.querySelector('[data-ref-option="asset:ast-2"]')).toBeTruthy()
    })
    // 资源独立分组，且带「资源」标记（角色没挂定妆照时用占位缩略图）
    expect(view.container.textContent).toContain(en.segmentRefRoles)
    expect(view.container.querySelector('[data-ref-option="resource:res-1"]')?.textContent).toContain(en.segmentRefResource)
    // 分组与缩略图：图片用 <img>、视频用 <video> 抽帧，自动命名的文件靠画面辨认
    expect(view.container.textContent).toContain(en.segmentRefImages)
    expect(view.container.textContent).toContain(en.segmentRefVideos)
    expect(view.container.querySelector('[data-ref-option="asset:ast-1"] img')?.getAttribute('src')).toBe('/outputs/ref.png')
    expect(view.container.querySelector('[data-ref-option="asset:ast-2"] video')?.getAttribute('src')).toBe('/outputs/clip.mp4#t=0.1')
    fireEvent.click(view.container.querySelector('[data-ref-option="asset:ast-1"]') as HTMLElement)
    fireEvent.click(view.container.querySelector('[data-ref-option="asset:ast-2"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-ref-chip="ast-1"][data-ref-owner="segment:seg-1"]')).toBeTruthy()
      expect(view.container.querySelector('[data-ref-chip="ast-2"][data-ref-owner="segment:seg-1"]')).toBeTruthy()
      // 有引用后列表出现在「添加引用」下方，并与提示词同处一行
      const row = view.container.querySelector('.iv-seg-prompt-row') as HTMLElement
      const addButton = view.container.querySelector('[data-segment-ref-add="seg-1"]') as HTMLElement
      const refsBlock = view.container.querySelector('[data-segment-refs="seg-1"]') as HTMLElement
      expect(row.classList.contains('iv-seg-prompt-row--with-refs')).toBe(true)
      expect(refsBlock).toBeTruthy()
      expect(refsBlock.closest('.iv-seg-ref-side')).toBeTruthy()
      expect(addButton.compareDocumentPosition(refsBlock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      // 选过的项从候选消失
      expect(view.container.querySelector('[data-ref-option="asset:ast-1"]')).toBeNull()
      expect(view.container.querySelector('[data-ref-option="asset:ast-2"]')).toBeNull()
    })
    // 顺序号 chip 点击 → 提示词追加 [@1]
    fireEvent.click(view.container.querySelector('[data-ref-token="1"]') as HTMLElement)
    await waitFor(() => {
      expect((view.container.querySelector('[data-segment-prompt="seg-1"]') as HTMLTextAreaElement).value).toContain('[@1]')
    })
    // 引用上下移箭头已移除：chip 行内只剩 [@n]、名称与删除
    expect(view.container.querySelector('[data-ref-chip="ast-2"] [data-ref-up]')).toBeNull()
    expect(view.container.querySelector('[data-ref-chip="ast-2"] [data-ref-down]')).toBeNull()
    // 添加顺序即顺序号：ast-1 是 [@1]、ast-2 是 [@2]
    expect(view.container.querySelector('[data-ref-chip="ast-1"] [data-ref-token="1"]')?.textContent).toBe('[@1]')
    expect(view.container.querySelector('[data-ref-chip="ast-2"] [data-ref-token="2"]')?.textContent).toBe('[@2]')
  })

  it('引用剧集资源后落库、chip 显示资源名，并计入 [@n] 顺序号（F13）', async () => {
    const { host, view } = await renderWorkspace()
    fireEvent.click(view.container.querySelector('[data-segment-ref-add="seg-1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-ref-option="resource:res-1"]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-ref-option="resource:res-1"]') as HTMLElement)

    // 落库的是 kind=resource（不是 style 一样的 asset），chip 用资源名而不是 id
    await waitFor(() => {
      expect(host.episodes[0]?.segments[0]?.refs[0]).toMatchObject({ kind: 'resource', id: 'res-1' })
      expect(view.container.querySelector('[data-ref-chip="res-1"][data-ref-owner="segment:seg-1"]')).toBeTruthy()
    })
    const chip = view.container.querySelector('[data-ref-chip="res-1"]') as HTMLElement
    expect(chip.textContent).toContain('主角')
    expect(chip.textContent).toContain('[@1]')
    // 已引用的资源从候选消失
    expect(view.container.querySelector('[data-ref-option="resource:res-1"]')).toBeNull()
  })

  it('引用按资源类型分节展示，空节不出现，序号沿用 ref.order', async () => {
    // 混合引用：角色(res-1)/场景(res-2)/道具(res-3)，添加顺序打乱以验证按类型而非添加顺序分组
    const { view } = await renderWorkspace({
      segments: [segment('seg-1', 1, {
        refs: [
          { kind: 'resource', id: 'res-3', order: 1 },
          { kind: 'resource', id: 'res-1', order: 2 },
          { kind: 'resource', id: 'res-2', order: 3 },
        ],
      })],
      resources: [
        resource('res-1', '父亲', { kind: 'role' }),
        resource('res-2', '娘家', { kind: 'scene' }),
        resource('res-3', '碗', { kind: 'prop' }),
      ],
    })
    const groups = [...view.container.querySelectorAll('[data-ref-group]')].map(node => node.getAttribute('data-ref-group'))
    // 有引用的三个类型出现，且顺序为角色→场景→道具；服装/其他为空不渲染
    expect(groups).toEqual([en.segmentRefRoles, en.segmentRefScenes, en.segmentRefProps])
    // 序号用 ref.order：碗是 1、父亲是 2、娘家是 3，不随分组重排改变
    expect(view.container.querySelector('[data-ref-chip="res-3"]')?.textContent).toContain('[@1]')
    expect(view.container.querySelector('[data-ref-chip="res-1"]')?.textContent).toContain('[@2]')
    expect(view.container.querySelector('[data-ref-chip="res-2"]')?.textContent).toContain('[@3]')
  })

  it('collapses a segment to a prompt preview and expands it back, keeping delete last', async () => {
    const { view } = await renderWorkspace()
    // 行内动作只剩折叠切换与删除，删除在最右；分段排序入口已移除
    const actions = view.container.querySelector('.iv-sb-seg-actions') as HTMLElement
    const order = [...actions.querySelectorAll('button')].map(button => {
      if (button.getAttribute('data-segment-toggle') !== null) return 'toggle'
      if (button.getAttribute('data-segment-remove') !== null) return 'remove'
      return 'other'
    })
    expect(order).toEqual(['toggle', 'remove'])

    fireEvent.click(view.container.querySelector('[data-segment-toggle="seg-1"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-segment-preview="seg-1"]')?.textContent).toBe('开场')
      expect(view.container.querySelector('[data-segment-prompt="seg-1"]')).toBeNull()
      expect(view.container.querySelector('[data-segment-toggle="seg-1"]')?.getAttribute('aria-expanded')).toBe('false')
    })

    fireEvent.click(view.container.querySelector('[data-segment-toggle="seg-1"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-segment-preview="seg-1"]')).toBeNull()
      expect(view.container.querySelector('[data-segment-prompt="seg-1"]')).toBeTruthy()
    })
  })

  it('点击整条分段标题行都能折叠/展开，行内按钮不误触', async () => {
    const { view } = await renderWorkspace()
    const head = () => view.container.querySelector('[data-segment-head="seg-1"]') as HTMLElement
    const name = () => view.container.querySelector('[data-segment-name="seg-1"]') as HTMLElement
    const collapsed = () => view.container.querySelector('[data-segment-preview="seg-1"]') !== null

    expect(view.container.querySelector('[data-segment-toggle="seg-1"]')?.getAttribute('aria-expanded')).toBe('true')
    // 点名称（行内空白处同样在标题行上）→ 收起
    fireEvent.click(name())
    await waitFor(() => { expect(collapsed()).toBe(true) })
    expect(view.container.querySelector('[data-segment-toggle="seg-1"]')?.getAttribute('aria-expanded')).toBe('false')
    // 再点整行 → 展开
    fireEvent.click(head())
    await waitFor(() => { expect(collapsed()).toBe(false) })

    // 折叠按钮点一次只切换一次（不因冒泡到整行再切一次）
    fireEvent.click(view.container.querySelector('[data-segment-toggle="seg-1"]') as HTMLElement)
    expect(collapsed()).toBe(true)
    // 点标题行里的动作簇空白处（非按钮）仍属于整行，可切换
    fireEvent.click(view.container.querySelector('.iv-sb-seg-actions') as HTMLElement)
    expect(collapsed()).toBe(false)
  })

  it('分段卡不再显示独占一行的序号圆点，折叠仍走标题行', async () => {
    const { view } = await renderWorkspace()
    expect(view.container.querySelector('[data-segment-index-toggle="seg-1"]')).toBeNull()
    const card = view.container.querySelector('[data-segment="seg-1"]') as HTMLElement
    // 只查分段卡的顶层子元素：镜头卡标题行里的序号圆点是另一处，保留。
    expect([...card.children].some(child => child.classList.contains('iv-sb-shot-index'))).toBe(false)
    const head = view.container.querySelector('[data-segment-head="seg-1"]') as HTMLElement
    expect(head).toBeTruthy()
    fireEvent.click(head)
    await waitFor(() => { expect(view.container.querySelector('[data-segment-preview="seg-1"]')).toBeTruthy() })
  })

  it('filters picker candidates by search and closes on Escape or outside click', async () => {
    const { view } = await renderWorkspace()
    fireEvent.click(view.container.querySelector('[data-segment-ref-add="seg-1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-ref-picker-search="seg-1"]')).toBeTruthy() })
    const search = view.container.querySelector('[data-ref-picker-search="seg-1"]') as HTMLInputElement

    fireEvent.change(search, { target: { value: 'ref' } })
    await waitFor(() => {
      expect(view.container.querySelector('[data-ref-option="asset:ast-1"]')).toBeTruthy()
      expect(view.container.querySelector('[data-ref-option="asset:ast-2"]')).toBeNull()
      // 搜索按文件名，资源名不含 'ref'，也不该命中
      expect(view.container.querySelector('[data-ref-option="resource:res-1"]')).toBeNull()
    })
    fireEvent.change(search, { target: { value: 'zzz' } })
    await waitFor(() => { expect(view.container.querySelector('[data-ref-picker-empty="seg-1"]')).toBeTruthy() })
    fireEvent.change(search, { target: { value: 'mp4' } })
    await waitFor(() => {
      expect(view.container.querySelector('[data-ref-option="asset:ast-2"]')).toBeTruthy()
      expect(view.container.querySelector('[data-ref-option="asset:ast-1"]')).toBeNull()
    })

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => { expect(view.container.querySelector('[data-ref-picker="seg-1"]')).toBeNull() })

    fireEvent.click(view.container.querySelector('[data-segment-ref-add="seg-1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-ref-picker="seg-1"]')).toBeTruthy() })
    fireEvent.mouseDown(document.body)
    await waitFor(() => { expect(view.container.querySelector('[data-ref-picker="seg-1"]')).toBeNull() })
  })

  it('generates every shot at once — images from the image button, no video button in the storyboard pane', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [
        shot('shot-1', 1, { imageModel: 'fake-image@fake' }),
        shot('shot-2', 2),
      ])],
    })
    fireEvent.click(view.container.querySelector('[data-segment-generate-all-images="seg-1"]') as HTMLElement)
    await waitFor(() => { expect(host.generatePayloads.filter(payload => payload.mediaMode === 'image')).toHaveLength(2) })
    const images = host.generatePayloads.filter(payload => payload.mediaMode === 'image')
    expect(images.map(payload => payload.shotId)).toEqual(['shot-1', 'shot-2'])
    // 镜头自己的模型优先，没选就跟随模块默认
    expect(images[0]?.model).toBe('fake-image@fake')
    expect(images[1]?.model).toBeUndefined()
    await waitFor(() => {
      expect(view.container.textContent)
        .toContain(en.segmentGenerateAllImagesDone.replace('{done}', '2').replace('{total}', '2'))
    })

  })

  it('lets one shot override the image model and regenerate just that shot', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1), shot('shot-2', 2)])],
    })
    const modelPicker = view.container.querySelector('[data-shot-image-model="shot-2"]') as HTMLSelectElement
    await waitFor(() => { expect([...modelPicker.options].some(option => option.value !== '')).toBe(true) })
    const value = [...modelPicker.options].map(option => option.value).find(option => option !== '') as string
    fireEvent.change(modelPicker, { target: { value } })
    await waitFor(() => { expect(host.episodes[0]?.storyboards[0]?.shots[1]?.imageModel).toBe(value) })
    fireEvent.click(view.container.querySelector('[data-shot-generate-image="shot-2"]') as HTMLElement)
    await waitFor(() => { expect(host.generatePayloads).toHaveLength(1) })
    expect(host.generatePayloads[0]).toMatchObject({ shotId: 'shot-2', mediaMode: 'image', model: value })
  })

  it('单镜图片模型没单独选时继承分段模型', async () => {
    const { host, view } = await renderWorkspace({
      segments: [segment('seg-1', 1, { imageModel: 'segment-image' })],
      storyboards: [storyboard('seg-1', [shot('shot-1', 1)])],
    })
    fireEvent.click(view.container.querySelector('[data-shot-generate-image="shot-1"]') as HTMLElement)
    await waitFor(() => { expect(host.generatePayloads).toHaveLength(1) })
    expect(host.generatePayloads[0]).toMatchObject({
      shotId: 'shot-1', mediaMode: 'image', model: 'segment-image',
    })
  })

  it('把分镜引用解析成参考图带进图片生成', async () => {
    const { host, view } = await renderWorkspace({
      resources: [resource('res-1', '主角', { assetPaths: ['/tmp/outputs/role-front.png', '/tmp/outputs/role-side.png'] })],
      storyboards: [storyboard('seg-1', [shot('shot-1', 1, {
        refs: [
          { kind: 'resource', id: 'res-1', order: 1 },
          { kind: 'asset', id: 'ast-1', order: 2 },
          { kind: 'asset', id: 'ast-2', order: 3 },
        ],
      })])],
    })
    // 界面上如实说明「会带几张、几条没带上」（ast-2 是视频，带不了）
    const hint = view.container.querySelector('[data-shot-ref-images="shot-1"]')
    expect(hint?.textContent).toContain(en.shotRefImagesHint.replace('{n}', '3'))
    expect(hint?.textContent).toContain(en.shotRefSkipped.replace('{n}', '1'))

    fireEvent.click(view.container.querySelector('[data-shot-generate-image="shot-1"]') as HTMLElement)
    await waitFor(() => { expect(host.generatePayloads).toHaveLength(1) })
    expect(host.generatePayloads[0]).toMatchObject({ mediaMode: 'image', shotId: 'shot-1' })
    // 顺序 = 引用 order：资源两张（底图在前）→ 素材图片；视频素材被跳过
    expect(host.generatePayloads[0]?.images)
      .toEqual(['/tmp/outputs/role-front.png', '/tmp/outputs/role-side.png', '/tmp/outputs/ref.png'])

  })

  it('把引用资源的名称与备注拼进分镜提示词', async () => {
    const { host, view } = await renderWorkspace({
      resources: [
        resource('res-role', '林夏', { note: '红衣长发' }),
        resource('res-scene', '雨夜街道', { kind: 'scene', note: '霓虹灯' }),
      ],
      storyboards: [storyboard('seg-1', [shot('shot-1', 1, {
        imagePrompt: '林夏走进雨夜街道', videoPrompt: '林夏缓缓抬头',
        refs: [
          { kind: 'resource', id: 'res-role', order: 1 },
          { kind: 'resource', id: 'res-scene', order: 2 },
        ],
      })])],
    })
    // 界面如实披露拼了几条，标题说明只作用于图片
    expect(view.container.querySelector('[data-shot-prompt-subjects="shot-1"]')?.textContent)
      .toContain(en.shotPromptSubjectsHint.replace('{n}', '2'))

    fireEvent.click(view.container.querySelector('[data-shot-generate-image="shot-1"]') as HTMLElement)
    await waitFor(() => { expect(host.generatePayloads).toHaveLength(1) })
    expect(host.generatePayloads[0]?.prompt)
      .toBe('林夏走进雨夜街道\nrole「林夏」：红衣长发\nscene「雨夜街道」：霓虹灯')

  })

  it('引用全都拿不到参考图时只提示、不发参考图', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1, {
        refs: [{ kind: 'resource', id: 'res-1', order: 1 }],
      })])],
    })
    expect(view.container.querySelector('[data-shot-ref-images="shot-1"]')?.textContent).toContain(en.shotRefImagesNone)
    fireEvent.click(view.container.querySelector('[data-shot-generate-image="shot-1"]') as HTMLElement)
    await waitFor(() => { expect(host.generatePayloads).toHaveLength(1) })
    expect(host.generatePayloads[0]?.images).toBeUndefined()
    await waitFor(() => {
      expect(view.container.textContent).toContain(en.shotRefSkipped.replace('{n}', '1'))
    })
  })
})

describe('引用列表 → 右侧预览面板', () => {
  it('点分段引用的缩略图或名称，右侧直接展示图片', async () => {
    const { view } = await renderWorkspace({
      segments: [segment('seg-1', 1, { refs: [{ kind: 'asset', id: 'ast-1', order: 1 }] })],
    })
    fireEvent.click(view.container.querySelector('[data-ref-thumb="ast-1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-preview-actions="image"]')).toBeTruthy() })
    expect((view.container.querySelector('.iv-dock-preview img') as HTMLImageElement).getAttribute('src'))
      .toBe('/outputs/ref.png')
    // 不再弹局部放大浮层，统一落到右侧预览
    expect(view.container.querySelector('.iv-ref-zoom')).toBeNull()

    fireEvent.click(view.container.querySelector('[data-ref-preview="asset:ast-1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('.iv-dock-preview img')).toBeTruthy() })
  })

  it('点分镜的视频引用先出缩略图，点播放才在预览里播放', async () => {
    const { view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1, {
        refs: [{ kind: 'asset', id: 'ast-2', order: 1 }],
      })])],
    })
    fireEvent.click(view.container.querySelector('[data-ref-thumb="ast-2"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-preview-video-thumb]')).toBeTruthy() })
    expect((view.container.querySelector('[data-preview-video-thumb] video') as HTMLVideoElement).getAttribute('src'))
      .toBe('/outputs/clip.mp4#t=0.1')
    expect(view.container.querySelector('[data-preview-actions="video"]')).toBeTruthy()

    fireEvent.click(view.container.querySelector('[data-preview-play]') as HTMLElement)
    await waitFor(() => {
      const player = view.container.querySelector('.iv-dock-preview video') as HTMLVideoElement
      expect(player).toBeTruthy()
      expect(player.hasAttribute('controls')).toBe(true)
      expect(player.getAttribute('src')).toBe('/outputs/clip.mp4')
    })
  })

  it('选择器里的预览按钮只看不引用，且会收起选择器', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1)])],
    })
    fireEvent.click(view.container.querySelector('[data-shot-ref-add="shot-1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-ref-preview-option="asset:ast-1"]')).toBeTruthy() })
    fireEvent.click(view.container.querySelector('[data-ref-preview-option="asset:ast-1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-preview-actions="image"]')).toBeTruthy() })
    expect(view.container.querySelector('[data-ref-picker="shot-1"]')).toBeNull()
    expect(host.episodes[0]?.storyboards[0]?.shots[0]?.refs).toHaveLength(0)
  })
})

describe('本集工作区头部排版', () => {
  it('头部依次是集选择器、总时长、同步/导出/导入块、已保存，技能行三块同排', async () => {
    const { view } = await renderWorkspace()
    const head = view.container.querySelector('[data-episode-status="true"]') as HTMLElement
    const order = Array.from(head.children).map(child => (
      child.matches('[data-module-episode-picker]') ? 'picker'
        : child.matches('[data-episode-duration]') ? 'duration'
          : child.matches('[data-episode-actions]') ? 'actions'
            : child.matches('[data-episode-script-state]') ? 'save' : 'other'
    ))
    expect(order).toEqual(['picker', 'duration', 'actions', 'save'])

    const actions = head.querySelector('[data-episode-actions]') as HTMLElement
    expect(actions.classList.contains('iv-row')).toBe(true)
    for (const selector of ['[data-episode-sync-workflow]', '[data-episode-export]', '[data-episode-import]']) {
      expect(actions.querySelector(selector), selector).toBeTruthy()
    }
    const selectorRow = view.container.querySelector('.iv-sb-selector-row') as HTMLElement
    const rowOrder = Array.from(selectorRow.children).map(child => (
      child.matches('[data-script-text-model="true"]') ? 'model'
        : child.querySelector('[data-script-text-model="true"]') !== null ? 'model'
          : child.querySelector('[data-script-skill="true"]') !== null ? 'skill'
            : child.querySelector('[data-segment-count]') !== null ? 'count'
              : child.matches('.iv-sb-selector-actions') ? 'actions' : 'other'
    ))
    expect(rowOrder).toEqual(['model', 'skill', 'count', 'actions'])
    expect(selectorRow.textContent).toContain(en.scriptDirectorSkill)
    expect(selectorRow.querySelector('[data-segment-auto]')).toBeTruthy()
    expect(selectorRow.querySelector('[data-segment-add]')).toBeTruthy()
    const segmentHead = view.container.querySelector('.iv-sb-segment-head') as HTMLElement
    expect(segmentHead.children).toHaveLength(1)
    expect(segmentHead.querySelector('[data-segment-auto]')).toBeNull()
    expect(segmentHead.querySelector('[data-segment-add]')).toBeNull()
  })
})

describe('镜头卡片折叠与操作按钮排布', () => {
  it('点整条镜头标题行或折叠按钮都能收起/展开，收起后只留摘要', async () => {
    const { view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1)])],
    })
    const head = view.container.querySelector('[data-shot-head="shot-1"]') as HTMLElement
    expect(head).toBeTruthy()
    fireEvent.click(head)
    await waitFor(() => {
      expect(view.container.querySelector('[data-shot-preview="shot-1"]')).toBeTruthy()
      expect(view.container.querySelector('[data-shot-image-prompt="shot-1"]')).toBeNull()
      // 景别/光照/对白/音效/运镜这行也要收进去，不能留在折叠卡外面
      expect(view.container.querySelector('[data-shot-details="shot-1"]')).toBeNull()
    })
    fireEvent.click(head)
    await waitFor(() => {
      expect(view.container.querySelector('[data-shot-image-prompt="shot-1"]')).toBeTruthy()
      expect(view.container.querySelector('[data-shot-details="shot-1"]')).toBeTruthy()
    })
    fireEvent.click(view.container.querySelector('[data-shot-toggle="shot-1"]') as HTMLElement)
    await waitFor(() => { expect(view.container.querySelector('[data-shot-preview="shot-1"]')).toBeTruthy() })
  })

  it('镜头编号、镜头名、秒数与操作小按钮同处标题行，秒数标签在输入框后面', async () => {
    const { view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1)])],
    })
    const head = view.container.querySelector('[data-shot-head="shot-1"]') as HTMLElement
    const order = Array.from(head.children).map(child => (
      child.matches('.iv-sb-shot-index') ? 'index'
        : child.matches('.iv-micro') ? 'name'
          : child.matches('.iv-shot-duration') ? 'duration'
            : child.matches('.iv-shot-actions') ? 'actions' : 'other'
    ))
    expect(order).toEqual(['index', 'name', 'duration', 'actions'])
    const actions = head.querySelector('[data-shot-actions="shot-1"]') as HTMLElement
    // 镜头上下移箭头已移除；行内动作只剩折叠切换与删除，删除在最右
    expect([...actions.querySelectorAll('button')].map(button => (
      button.getAttribute('data-shot-toggle') !== null ? 'toggle'
        : button.getAttribute('data-shot-remove') !== null ? 'remove' : 'other'
    ))).toEqual(['toggle', 'remove'])
    expect(actions.querySelector('[data-shot-up]')).toBeNull()
    expect(actions.querySelector('[data-shot-down]')).toBeNull()

    const duration = head.querySelector('.iv-shot-duration') as HTMLElement
    expect((duration.children[0] as HTMLElement).matches('[data-shot-duration]')).toBe(true)
    expect((duration.children[1] as HTMLElement).textContent).toBe(en.segmentDurationLabel)
  })
})

describe('生成队列（P2-1）', () => {
  /** 把 `generateMedia` 换成手动放行的闸门，用来观察真实并发。 */
  function gateGenerate(host: Awaited<ReturnType<typeof renderWorkspace>>['host']) {
    const started: string[] = []
    const gates: Array<() => void> = []
    let inFlight = 0
    let peak = 0
    const original = host.api.generateMedia
    host.api.generateMedia = async input => {
      started.push(String(input.shotId))
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await new Promise<void>(resolve => {
        gates.push(() => { inFlight -= 1; resolve() })
      })
      return { mediaMode: input.mediaMode, path: '/tmp/outputs/generated.png', bytes: 1 }
    }
    /** 放行最早的一条并等它真的结算。 */
    const release = async (): Promise<void> => {
      await waitFor(() => { expect(gates.length).toBeGreaterThan(0) })
      gates.shift()!()
    }
    return { started, release, peak: () => peak, original }
  }

  it('一键生成最多两条同时在飞，第三条排队并显示位次', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1), shot('shot-2', 2), shot('shot-3', 3)])],
    })
    const gate = gateGenerate(host)
    fireEvent.click(view.container.querySelector('[data-segment-generate-all-images="seg-1"]') as HTMLElement)

    await waitFor(() => { expect(gate.started).toHaveLength(2) })
    expect(gate.peak()).toBe(2)
    // 第三条还没发出去，按钮上如实写排队位次
    expect(gate.started).not.toContain('shot-3')
    const queued = view.container.querySelector('[data-shot-generate-image="shot-3"]') as HTMLElement
    expect(queued.getAttribute('data-shot-generate-state')).toBe('queued')
    expect(queued.textContent).toContain(en.shotQueuePosition.replace('{n}', '1'))
    // 队列行给出在跑/排队/完成三段计数
    const line = view.container.querySelector('[data-segment-queue="seg-1"]') as HTMLElement
    expect(line.textContent).toContain(en.segmentQueueStatus
      .replace('{running}', '2').replace('{queued}', '1').replace('{done}', '0').replace('{total}', '3'))

    await gate.release()
    await waitFor(() => { expect(gate.started).toHaveLength(3) })
    expect(gate.peak()).toBe(2)

    // 放完剩下的两条，收尾汇总按成功数报（三条各需放行一次）
    await gate.release()
    await gate.release()
    await waitFor(() => {
      expect(view.container.textContent).toContain(
        en.segmentGenerateAllImagesDone.replace('{done}', '3').replace('{total}', '3'),
      )
    })
  })

  it('点排队中的生成按钮即取消，被取消的一条不会再发出去', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1), shot('shot-2', 2), shot('shot-3', 3)])],
    })
    const gate = gateGenerate(host)
    fireEvent.click(view.container.querySelector('[data-segment-generate-all-images="seg-1"]') as HTMLElement)
    await waitFor(() => { expect(gate.started).toHaveLength(2) })

    fireEvent.click(view.container.querySelector('[data-shot-generate-image="shot-3"]') as HTMLElement)
    await waitFor(() => {
      const button = view.container.querySelector('[data-shot-generate-image="shot-3"]') as HTMLElement
      expect(button.getAttribute('data-shot-generate-state')).toBe('cancelled')
    })

    await gate.release()
    await gate.release()
    // 两条跑完就收尾，第三条始终没发
    await waitFor(() => {
      expect(view.container.textContent).toContain(
        en.segmentGenerateAllImagesDone.replace('{done}', '2').replace('{total}', '3'),
      )
    })
    expect(gate.started).toEqual(['shot-1', 'shot-2'])
    // 取消的一条进入「重试失败」入口，而不是被静默忘掉
    expect(view.container.querySelector('[data-segment-queue-retry="seg-1"]')?.textContent)
      .toContain(en.segmentQueueRetry.replace('{n}', '1'))
  })

  it('F5：在跑时「取消排队中」只停未发出的，已发出的结果照常登记', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1), shot('shot-2', 2), shot('shot-3', 3)])],
    })
    const gate = gateGenerate(host)
    fireEvent.click(view.container.querySelector('[data-segment-generate-all-images="seg-1"]') as HTMLElement)
    await waitFor(() => { expect(gate.started).toHaveLength(2) })

    // running 时按钮改文案为「取消排队中（1）」，title 明示在飞任务无法中断
    const cancel = view.container.querySelector('[data-segment-queue-cancel="seg-1"]') as HTMLElement
    expect(cancel.textContent).toContain(en.segmentQueueCancelQueued.replace('{n}', '1'))
    expect(cancel.getAttribute('title')).toContain(en.segmentQueueCancelQueuedHint.replace('{n}', '2'))

    fireEvent.click(cancel)
    // 第三镜（排队）被取消，不会发出
    await waitFor(() => {
      const queued = view.container.querySelector('[data-shot-generate-image="shot-3"]') as HTMLElement
      expect(queued.getAttribute('data-shot-generate-state')).toBe('cancelled')
    })
    // 在飞的两条不被取消：放行后结果照常登记（图不会被丢弃）
    await gate.release()
    await gate.release()
    await waitFor(() => { expect(gate.started).toEqual(['shot-1', 'shot-2']) })
    await waitFor(() => {
      expect(view.container.textContent).toContain(
        en.segmentGenerateAllImagesDone.replace('{done}', '2').replace('{total}', '3'),
      )
    })
  })

  it('单条失败只报该镜，失败的任务可重试且计数按累计口径', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1), shot('shot-2', 2)])],
    })
    let failFirst = true
    host.api.generateMedia = async input => {
      if (input.shotId === 'shot-1' && failFirst) {
        failFirst = false
        throw new Error('服务商限流')
      }
      return { mediaMode: input.mediaMode, path: '/tmp/outputs/generated.png', bytes: 1 }
    }
    fireEvent.click(view.container.querySelector('[data-segment-generate-all-images="seg-1"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.textContent).toContain(`${en.shotName.replace('{n}', '1')} · ${en.shotGenerateFailed}：服务商限流`)
    })
    // 一成一败：汇总用错误色，且给重试入口
    await waitFor(() => {
      expect(view.container.textContent).toContain(
        en.segmentGenerateAllImagesDone.replace('{done}', '1').replace('{total}', '2'),
      )
    })
    const retry = view.container.querySelector('[data-segment-queue-retry="seg-1"]') as HTMLElement
    expect(retry.textContent).toContain(en.segmentQueueRetry.replace('{n}', '1'))

    fireEvent.click(retry)
    await waitFor(() => {
      // 重试成功：累计 2/2，重试按钮消失
      expect(view.container.textContent).toContain(
        en.segmentGenerateAllImagesDone.replace('{done}', '2').replace('{total}', '1'),
      )
    })
    expect(view.container.querySelector('[data-segment-queue-retry="seg-1"]')).toBeNull()
  })

  it('单镜生成成功后按钮 title 写实际服务商与模型（provider 回执）', async () => {
    const { view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1)])],
    })
    fireEvent.click(view.container.querySelector('[data-shot-generate-image="shot-1"]') as HTMLElement)
    await waitFor(() => {
      const button = view.container.querySelector('[data-shot-generate-image="shot-1"]') as HTMLElement
      expect(button.getAttribute('data-shot-generate-state')).toBe('succeeded')
    })
    const button = view.container.querySelector('[data-shot-generate-image="shot-1"]') as HTMLElement
    // 替身回报 provider=threevideo / model=wan2.5-t2i（宿主真实回执的形状）
    expect(button.getAttribute('title')).toContain(en.shotRunsOn.replace('{provider}', 'threevideo'))
    expect(button.getAttribute('title')).toContain('wan2.5-t2i')
  })

  it('一键生成收尾后队列行仍保留「本批由谁跑」', async () => {
    const { view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1), shot('shot-2', 2)])],
    })
    fireEvent.click(view.container.querySelector('[data-segment-generate-all-images="seg-1"]') as HTMLElement)
    await waitFor(() => {
      const runs = view.container.querySelector('[data-segment-queue-providers="seg-1"]') as HTMLElement
      expect(runs).not.toBeNull()
      expect(runs.textContent).toContain(en.segmentQueueProviders.replace('{list}', 'threevideo ×2'))
    })
    // 收尾后（队列 idle）这一行依然在——成功场景下它是唯一的服务商信息
    await waitFor(() => {
      expect(view.container.textContent).toContain(
        en.segmentGenerateAllImagesDone.replace('{done}', '2').replace('{total}', '2'),
      )
    })
    expect(view.container.querySelector('[data-segment-queue-providers="seg-1"]')).not.toBeNull()
  })

  it('宿主不回报 provider 时不编服务商：不显示统计，按钮也没有 title', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1)])],
    })
    host.api.generateMedia = async input => ({ mediaMode: input.mediaMode, path: '/tmp/outputs/generated.png', bytes: 1 })
    fireEvent.click(view.container.querySelector('[data-shot-generate-image="shot-1"]') as HTMLElement)
    await waitFor(() => {
      const button = view.container.querySelector('[data-shot-generate-image="shot-1"]') as HTMLElement
      expect(button.getAttribute('data-shot-generate-state')).toBe('succeeded')
    })
    const button = view.container.querySelector('[data-shot-generate-image="shot-1"]') as HTMLElement
    expect(button.getAttribute('title')).toBeNull()
    expect(view.container.querySelector('[data-segment-queue-providers]')).toBeNull()
  })

  it('连续失败两条给一条可操作的「先核对服务商」提示', async () => {
    const { host, view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [shot('shot-1', 1), shot('shot-2', 2)])],
    })
    host.api.generateMedia = async () => { throw new Error('429 限流') }
    fireEvent.click(view.container.querySelector('[data-segment-generate-all-images="seg-1"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.textContent).toContain(en.segmentQueueStalling.replace('{n}', '2'))
    })
    // 失败不归因：没有回执就不该冒出「本批由某某跑」的统计
    expect(view.container.querySelector('[data-segment-queue-providers]')).toBeNull()
  })

  it('同镜引用多个角色时给出可操作提示，单角色不提示（P1-1）', async () => {
    const { view } = await renderWorkspace({
      storyboards: [storyboard('seg-1', [
        shot('shot-multi', 1, {
          refs: [
            { kind: 'resource', id: 'res-1', order: 1 },
            { kind: 'resource', id: 'res-2', order: 2 },
          ],
        }),
        shot('shot-single', 2, { refs: [{ kind: 'resource', id: 'res-1', order: 1 }] }),
      ])],
      resources: [resource('res-1', '主角'), resource('res-2', '配角')],
    })
    const hint = await waitFor(() => {
      const node = view.container.querySelector('[data-shot-multi-role="shot-multi"]')
      if (node === null) throw new Error('missing multi-role hint')
      return node as HTMLElement
    })
    expect(hint.textContent).toBe(en.shotMultiRoleRoles.replace('{names}', '主角、配角'))
    expect(hint.getAttribute('title')).toBe(en.shotMultiRoleHint)
    expect(view.container.querySelector('[data-shot-multi-role="shot-single"]')).toBeNull()
  })
})
