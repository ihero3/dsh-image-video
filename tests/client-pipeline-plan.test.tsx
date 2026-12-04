// @vitest-environment jsdom
/**
 * `P0-2` 对话式计划卡：计划阶段零花费、参数只来自明确表达、确认后才执行。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { cleanup, clientProps, fakeApi, fireEvent, render, screen, waitFor } from './client-fake-api.ts'

afterEach(cleanup)

function renderScriptPage() {
  const host = fakeApi()
  host.projects.push({
    schemaVersion: 1, id: 'prj-1', name: '雨夜',
    createdAt: '2026-12-04T00:00:00.000Z', updatedAt: '2026-12-04T00:00:00.000Z',
  })
  const view = render(<Workbench {...clientProps({ api: host.api })} />)
  fireEvent.click(screen.getByRole('button', { name: en.modeScript }))
  return { host, view }
}

async function fillScript(view: ReturnType<typeof renderScriptPage>['view'], text: string): Promise<void> {
  const input = await waitFor(() => {
    const found = view.container.querySelector<HTMLTextAreaElement>('[data-pipeline-script="true"]')
    expect(found).toBeTruthy()
    return found as HTMLTextAreaElement
  })
  fireEvent.change(input, { target: { value: text } })
}

describe('P0-2 对话式计划卡', () => {
  it('生成计划只调 pipelines/compose，不碰付费生成；确认后才执行', async () => {
    const { host, view } = renderScriptPage()
    await fillScript(view, '雨夜。男人撑伞走过巷口。车灯亮起。')
    const details = view.container.querySelector<HTMLDetailsElement>('[data-pipeline-plan-details="true"]')
    expect(details).toBeTruthy()
    if (details !== null) details.open = true

    fireEvent.change(view.container.querySelector('[data-pipeline-intent-input="true"]') as HTMLTextAreaElement, {
      target: { value: '把这段剧本做成 30 秒竖屏成片' },
    })
    fireEvent.click(view.container.querySelector('[data-pipeline-intent-compose="true"]') as HTMLButtonElement)

    await waitFor(() => {
      expect(view.container.querySelector('[data-pipeline-intent-plan="true"]')).toBeTruthy()
    })
    expect(host.calls).toContain('pipelines/compose')
    expect(host.calls).not.toContain('media/generate')
    expect(view.container.querySelector('[data-pipeline-intent-recognized="true"]')?.textContent)
      .toContain('9:16')
    expect(view.container.querySelector('[data-pipeline-intent-recognized="true"]')?.textContent)
      .toContain('每镜 10 秒')
    expect(view.container.querySelector('[data-pipeline-intent-budget="true"]')?.textContent)
      .toContain('8')

    fireEvent.click(view.container.querySelector('[data-pipeline-intent-run="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(host.calls).toContain('workflows/run') })
  })

  it('没有剧本时不发编排请求', async () => {
    const { host, view } = renderScriptPage()
    // 等剧本卡挂载（项目加载完成后按钮才可用），否则点的是还没接线的按钮
    await fillScript(view, '')
    const details = view.container.querySelector<HTMLDetailsElement>('[data-pipeline-plan-details="true"]')
    if (details !== null) details.open = true
    fireEvent.click(view.container.querySelector('[data-pipeline-intent-compose="true"]') as HTMLButtonElement)
    await waitFor(() => { expect(view.container.textContent).toContain(en.pipelinePlanNoScript) })
    expect(host.calls).not.toContain('pipelines/compose')
  })
})
