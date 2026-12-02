// @vitest-environment jsdom
/**
 * 安装插件后没完全重启 DSH 时，浏览器侧能看到界面但宿主没注册 `/image-video`
 * 通道，所有 RPC 都返回 HTTP 405。此时要把可操作的重启提示给用户，而不是
 * 甩一条 `transport failure ... HTTP 405`。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { Workbench } from '../src/client/Workbench.tsx'
import { en } from '../src/client/locales.ts'
import { clientProps, cleanup, fakeApi, render } from './client-fake-api.ts'

afterEach(cleanup)

describe('宿主 RPC 未注册（HTTP 405）', () => {
  it('启动健康检查失败时提示完全重启 DSH', async () => {
    const host = fakeApi({ failHealth: 'transport failure for /image-video/health: HTTP 405' })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => {
      expect(view.container.querySelector(`[title="${en.hostRpcNotReady}"]`)).not.toBeNull()
    })
    expect(view.container.querySelector('[title*="transport failure for /image-video/health"]')).toBeNull()
  })

  it('其它健康失败仍保留原文', async () => {
    const host = fakeApi({ failHealth: 'provider said no' })
    const view = render(<Workbench {...clientProps({ api: host.api })} />)
    await waitFor(() => {
      expect(view.container.querySelector('[title="provider said no"]')).not.toBeNull()
    })
  })
})
