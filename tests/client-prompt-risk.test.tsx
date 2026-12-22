// @vitest-environment jsdom
/**
 * 快速路径的提示词风控（`T5`）**已于 2026-11-05 按产品要求删除**。
 *
 * 用户原话：「保留 没看到这个风控预检，删了吧，也不需要这个」。
 * 断链体检复核后（2026-12-22）进一步清掉客户端残留：`api.checkPrompt`、
 * `PromptRiskView` 类型、`promptRisk*` 文案、`.iv-risk` 样式全部删除；宿主
 * `prompts/check` 端点与 `scanPrompt` / `assertPromptAllowed` 兜底保留（那是
 * `media/generate` 提交前的真实安全网，有 host 契约测试）。
 *
 * 所以本文件从"断言风控行为"改成"断言风控不再发生"：
 * 1. `WorkbenchApi` 上不再有 `checkPrompt`（客户端封装已删）；
 * 2. 界面上不出现 `[data-generate-risk]` 提示条，也不再有 `data-generate-blocked`；
 * 3. 生成按钮只由"没提示词 / 没剧集 / 正在生成"三种状态禁用，不受风控影响。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, openCreateTab, render } from './client-fake-api.ts'

afterEach(cleanup)

/** 渲染快速创作页。 */
function renderQuick() {
  const host = fakeApi({})
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '风控已删',
    createdAt: '2026-10-21T00:00:00.000Z', updatedAt: '2026-10-21T00:00:00.000Z',
  })
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  return { host, view }
}

describe('快速路径不再做提示词风控（2026-11-05 删除，2026-12-22 清残留）', () => {
  it('客户端 API 不再暴露 checkPrompt，输入提示词也不出现风控提示', async () => {
    const { host, view } = renderQuick()
    expect('checkPrompt' in host.api).toBe(false)
    const box = await screen.findByPlaceholderText(en.generatePromptPlaceholder)
    fireEvent.change(box, { target: { value: '生成国家领导人的肖像' } })
    // 给足防抖时间（原实现是 400ms）
    await new Promise(resolve => setTimeout(resolve, 700))
    expect(view.container.querySelector('[data-generate-risk]')).toBeNull()
    expect(view.container.querySelector('[data-generate-blocked]')).toBeNull()
  })

  it('keeps both generate buttons enabled once a prompt exists', async () => {
    const { view } = renderQuick()
    const box = await screen.findByPlaceholderText(en.generatePromptPlaceholder)
    fireEvent.change(box, { target: { value: '雨夜街头的橘猫' } })
    await waitFor(() => {
      expect((screen.getByRole('button', { name: en.generateImage }) as HTMLButtonElement).disabled).toBe(false)
    })
    // 生视频是独立页签：提示词各管各的，写完视频自己的提示词后按钮同样可用
    await openCreateTab(view, 'video')
    fireEvent.change(await screen.findByPlaceholderText(en.generatePromptPlaceholder), { target: { value: '海面日落' } })
    expect((screen.getByRole('button', { name: en.generateVideo }) as HTMLButtonElement).disabled).toBe(false)
  })
})
