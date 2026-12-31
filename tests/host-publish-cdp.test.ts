/**
 * 一键发布（方案 C：插件直连 CDP）核心门禁与流程回归。
 * 用注入的假 fetch + 假 WebSocket 模拟 CDP 页面，不依赖真实浏览器。
 */
// @vitest-environment jsdom
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  CdpSession, DEFAULT_PUBLISH_CDP_ENDPOINT, PAGE_HELPERS, PLATFORM_CDP_RECIPES,
  extractCoverFrame, listPublishCdpTargets, runOneClickPublish,
} from '../src/host/publish-cdp.ts'
import type { CdpWebSocketLike, OneClickPublishInput, PublishCdpOptions, PublishCdpProgressEvent } from '../src/host/publish-cdp.ts'

const dirs: string[] = []
afterAll(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))) })
async function tempVideo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-cdp-test-'))
  dirs.push(dir)
  const path = join(dir, '霓虹雨夜.mp4')
  await writeFile(path, Buffer.from('fake-mp4'))
  return path
}

interface FakePageState {
  url: string
  text: string
  stop: string
  values: Record<string, string>
  clicks: string[]
  uploadedFiles: string[]
  filledSelectors: string[]
  publishedUrl?: string
  /** 模拟表单字段异步挂载：前 N 次存在性轮询返回 false。 */
  fieldReadyAfter?: number
  /** 模拟 Wujie 表单重挂载：前 N 次写入返回 false（节点游离/已卸载）。 */
  fillReadyAfter?: number
  /** 模拟发布按钮 loading：前 N 次探测返回 loading。 */
  buttonLoadingAttempts?: number
  /** 模拟视频号按钮 weui-desktop-btn_disabled（disabled 属性为 false）：前 N 次探测返回 disabled。 */
  buttonDisabledAttempts?: number
  /** 按钮持续禁用时 popover 给出的原因提示。 */
  buttonDisabledHint?: string
  /** 模拟大文件上传中：不自动追加「上传成功」文案。 */
  suppressUploadSuccess?: boolean
  /** 模拟 YouTube 多步向导：还需点击几次「继续」才出现「发布」按钮。 */
  youtubeWizardContinue?: number
  /** 模拟点击「继续」后页面无变化（检查项未通过 / 按钮无效）。 */
  wizardStalled?: boolean
  /** 记录上传控件查找时实际使用的选择器，防止选错隐藏/可见 input。 */
  fileSelectors?: string[]
  /** 记录向导/终态自动勾选的单选，按首次点击视为选中。 */
  radioClicks?: string[]
  /** 模拟 B 站封面为空，需要自动选系统推荐封面。 */
  bilibiliNeedCover?: boolean
  /** 模拟无可用推荐封面或选择未生效。 */
  bilibiliNoCoverCandidate?: boolean
  /** 模拟点击投稿后页面弹出表单校验（如「请先上传封面」）。 */
  publishFormError?: string
  /** 记录自动选择推荐封面的次数。 */
  coverClicks?: number
  /** 按发布配置上传封面帧后，是否成功写入主封面槽。 */
  coverEditorSuccess?: boolean
  /** 封面编辑器文件输入派发 change 的次数。 */
  coverEditorChanges?: number
  /** 记录注入到封面编辑器的封面文件路径。 */
  coverFile?: string
  /** 模拟 B 站创作声明下拉不可用或选项未生效。 */
  bilibiliNoStatement?: boolean
  /** 记录当前创作声明选中值。 */
  statementValue?: string
  /** 模拟小红书 closed shadow DOM 内终态「发布」按钮状态。 */
  shadowPublish?: 'ready' | 'disabled' | 'missing'
  /** 模拟抖音点击「发布」后前 N 次 visibleText 仍停在「作品上传中」弹层（即便同屏有成功词/链接）。 */
  douyinUploadingProbes?: number
  /** 模拟终态按钮几何信息（有值则走 CDP 真实鼠标点击）。 */
  publishButtonRect?: { x: number, y: number, width: number, height: number }
  /** 记录 CDP Input.dispatchMouseEvent 派发的真实鼠标事件。 */
  mouseClicks?: { type: string, x: number, y: number }[]
  /** 模拟抖音「设置封面」弹窗可用并成功回填封面槽。 */
  douyinCoverDialog?: boolean
  /** 模拟抖音封面弹窗上传后未回填封面槽。 */
  douyinCoverDialogFail?: boolean
  /** 抖音封面上传控件派发 change 的次数。 */
  douyinCoverChanges?: number
  /** 模拟小红书「编辑封面」弹窗可用并成功回填主封面槽。 */
  xhsCoverDialog?: boolean
  /** 模拟小红书封面弹窗上传后未回填主封面槽。 */
  xhsCoverDialogFail?: boolean
  /** 小红书封面上传控件收到文件的次数（不依赖 change 事件）。 */
  xhsCoverChanges?: number
}

/** 最小 CDP WebSocket 替身：按表达式识别页面操作并记录副作用。 */
/** 从 CDP 表达式中提取 findEl 的第一个 JSON 字符串参数（兼容转义引号与 visibleOnly 参数）。 */
function selectorAfter(expression: string, marker: string): string {
  const at = expression.indexOf(marker)
  if (at < 0) return ''
  const match = expression.slice(at + marker.length).match(/^"(?:[^"\\]|\\.)*"/)
  return match === null ? '' : JSON.parse(match[0]) as string
}

class FakeCdpSocket implements CdpWebSocketLike {
  readonly readyState = 1
  private readonly listeners: Record<string, ((event: { readonly data: unknown }) => void)[]> = {}
  private fieldProbes = 0
  private fillAttempts = 0
  private buttonProbes = 0
  private verifyProbes = 0
  private publishClicked = false
  constructor(private readonly state: FakePageState) {}

  addEventListener(type: string, listener: (event: { readonly data: unknown }) => void): void {
    ;(this.listeners[type] ??= []).push(listener)
  }
  close(): void { /* 测试替身无需状态 */ }
  send(data: string): void {
    const request = JSON.parse(data) as { id: number, method: string, params: Record<string, unknown> }
    let result: Record<string, unknown> = {}
    if (request.method === 'Runtime.evaluate') {
      const raw = String(request.params.expression ?? '')
      // 真实 Chrome 会先解析整段表达式；正则替身用 new Function 做同样的语法门禁，
      // 防止重复 const 声明之类的问题被掩盖成「未找到字段」。
      try {
        new Function(raw)
      } catch (error) {
        result = {
          result: { type: 'object', subtype: 'error' },
          exceptionDetails: { text: 'Uncaught', exception: { description: String(error) } },
        }
        queueMicrotask(() => {
          for (const listener of this.listeners.message ?? []) {
            listener({ data: JSON.stringify({ id: request.id, result }) })
          }
        })
        return
      }
      const byValue = request.params.returnByValue !== false
      // 剥掉 CdpSession.evaluate 注入的 PAGE_HELPERS 前缀，避免 helper 内关键字干扰分支识别
      const prefix = `(() => { ${PAGE_HELPERS}; `
      const suffix = ' })()'
      const expression = raw.startsWith(prefix) && raw.endsWith(suffix)
        ? raw.slice(prefix.length, -suffix.length)
        : raw
      if (!byValue && expression.includes('return findEl(')) {
        this.state.fileSelectors?.push(selectorAfter(expression, 'return findEl('))
        result = { result: { objectId: 'file-node' } }
      } else {
        result = { result: { value: this.evaluate(expression, byValue) } }
      }
    } else if (request.method === 'DOM.setFileInputFiles') {
      const files = [...(request.params.files as string[])]
      this.state.uploadedFiles = files
      const cover = files.find(file => /cover\.jpg$/i.test(file))
      if (cover !== undefined) {
        this.state.coverFile = cover
        if (this.state.xhsCoverDialog === true) {
          this.state.xhsCoverChanges = (this.state.xhsCoverChanges ?? 0) + 1
        }
      }
      if (this.state.suppressUploadSuccess !== true) this.state.text += '\n上传成功'
    } else if (request.method === 'DOM.getDocument') {
      const hasBtn = this.state.shadowPublish !== undefined && this.state.shadowPublish !== 'missing'
      result = {
        root: {
          nodeId: 1, nodeName: '#document',
          children: hasBtn ? [{
            nodeId: 10, nodeName: 'XHS-PUBLISH-BTN',
            shadowRoots: [{
              document: {
                nodeId: 11, nodeName: '#document-fragment',
                children: [{
                  nodeId: 12, nodeName: 'BUTTON', attributes: ['class', 'ce-btn bg-red'],
                  children: [{ nodeId: 13, nodeName: '#text', nodeValue: '发布' }],
                }],
              },
            }],
          }] : [],
        },
      }
    } else if (request.method === 'DOM.resolveNode') {
      result = { object: { objectId: 'xhs-shadow-publish' } }
    } else if (request.method === 'Runtime.callFunctionOn') {
      if (String(request.params.functionDeclaration).includes('clickable')) {
        result = {
          result: {
            value: {
              text: '发布',
              cls: this.state.shadowPublish === 'disabled' ? 'ce-btn bg-red disabled' : 'ce-btn bg-red',
              disabled: this.state.shadowPublish === 'disabled',
              clickable: true,
            },
          },
        }
      } else {
        this.state.clicks.push('发布')
        this.publishClicked = true
        if (this.state.publishFormError !== undefined) this.state.text += `\n${this.state.publishFormError}`
        else if (this.state.publishedUrl !== undefined) {
          this.state.url = this.state.publishedUrl
          this.state.text += '\n发布成功'
        }
        result = { result: { value: 'ok' } }
      }
    } else if (request.method === 'Input.dispatchMouseEvent') {
      (this.state.mouseClicks ??= []).push({
        type: String(request.params.type), x: Number(request.params.x), y: Number(request.params.y),
      })
      if (request.params.type === 'mouseReleased' && this.state.publishButtonRect !== undefined
        && this.state.publishedUrl !== undefined) {
        this.publishClicked = true
        this.state.url = this.state.publishedUrl
        this.state.text += '\n发布成功'
      }
    } else if (request.method === 'Page.navigate') {
      this.state.url = String(request.params.url)
      // 重置导航前文本，但保留向导/终态要素（YouTube 回到 Studio 首页后弹窗仍承载向导 DOM）
      const preserved = this.state.text.split('\n')
        .filter(line => /保存或发布|已保存为私享视频|检查完毕|详细信息|youtu\.be/.test(line))
        .join('\n')
      this.state.text = preserved === '' ? '页面加载完成' : `页面加载完成\n${preserved}`
    }
    queueMicrotask(() => {
      for (const listener of this.listeners.message ?? []) {
        listener({ data: JSON.stringify({ id: request.id, result }) })
      }
    })
  }

  private evaluate(expression: string, byValue: boolean): unknown {
    const state = this.state
    if (expression.includes('return stopSignal()')) return state.stop
    if (expression.includes('document.readyState')) return 'complete'
    if (expression.includes('scrollIntoView')) {
      // 抖音 / 小红书封面弹窗的真实鼠标点击：按表达式区分目标并记录，避免与终态按钮坐标混淆
      if (expression.includes('.coverControl-CjlzqC')) {
        if (state.douyinCoverDialog !== true) return null
        state.clicks.push('打开封面槽')
        return { x: 10, y: 20 }
      }
      if (expression.includes('.cover-plugin-preview .default')) {
        return state.xhsCoverDialog === true ? { x: 5, y: 6 } : null
      }
      if (expression.includes('.cover-edit-entry-text')) {
        if (state.xhsCoverDialog !== true) return null
        state.clicks.push('打开编辑封面')
        return { x: 15, y: 25 }
      }
      if (expression.includes('buttonState("完成")')) {
        if ((state.douyinCoverDialog === true || state.xhsCoverDialog === true)
          && state.douyinCoverDialogFail !== true && state.xhsCoverDialogFail !== true) {
          state.clicks.push('完成')
          return { x: 30, y: 40 }
        }
        return null
      }
      if (expression.includes('findButton("暂不设置")')) {
        if (state.douyinCoverDialog === true) {
          state.clicks.push('暂不设置')
          return { x: 50, y: 60 }
        }
        return null
      }
      return state.publishButtonRect ?? null
    }
    if (expression.includes('return slots.length > 0 && slots.some(')) {
      return state.douyinCoverDialog === true && state.douyinCoverDialogFail !== true
        && (state.douyinCoverChanges ?? 0) > 0 && state.clicks.includes('完成')
    }
    if (expression.includes('.cover-edit-entry-text")') && expression.includes('getBoundingClientRect()')) {
      return state.xhsCoverDialog === true ? { width: 40, height: 20 } : null
    }
    if (expression.includes('bg !== "url(old-cover)"')) {
      return state.xhsCoverDialog === true && state.xhsCoverDialogFail !== true
        && (state.xhsCoverChanges ?? 0) > 0 && state.clicks.includes('完成')
    }
    if (expression.includes('return el ? String(el.style?.backgroundImage')) {
      return 'url(old-cover)'
    }
    // 超时诊断表达式同时含 location.href 与 visibleText()，先按上传中状态拼诊断
    if (expression.includes('visibleText().replace(')) {
      const uploading = this.publishClicked && state.douyinUploadingProbes !== undefined
        && this.verifyProbes < state.douyinUploadingProbes
        ? '\n作品上传中，请勿关闭页面\n上传速度 0.0MB/s 剩余 100 秒' : ''
      return `${state.publishedUrl ?? state.url} | ${(state.text + uploading).replace(/\s+/g, ' ')}`
    }
    if (expression.includes('return location.href') || expression.includes('const href = location.href')) {
      return state.publishedUrl ?? state.url
    }
    if (expression.includes('return visibleText()')) {
      if (this.publishClicked && state.douyinUploadingProbes !== undefined
        && this.verifyProbes < state.douyinUploadingProbes) {
        this.verifyProbes += 1
        return `${state.text}\n作品上传中，请勿关闭页面\n上传速度 0.0MB/s 剩余 100 秒`
      }
      return state.text
    }
    if (expression.includes('aria-checked') && expression.includes("return 'clicked'")) {
      const selector = selectorAfter(expression, 'const el = findEl(')
      if (state.radioClicks?.includes(selector)) return 'checked'
      state.radioClicks?.push(selector)
      return 'clicked'
    }
    if (expression.includes('return Boolean(findEl("video"')) return state.uploadedFiles.length > 0
    if (expression.includes("!findEl('.cover-editor-panel') && Boolean(findEl('.cover-main .cover-img'))")) {
      return state.coverEditorSuccess === true && (state.coverEditorChanges ?? 0) > 0
    }
    if (expression.includes("dispatchEvent(new E('change'")) {
      if (expression.includes('semi-upload.upload-BvM5FF')) {
        state.douyinCoverChanges = (state.douyinCoverChanges ?? 0) + 1
        return true
      }
      state.coverEditorChanges = (state.coverEditorChanges ?? 0) + 1
      return true
    }
    if (expression.includes('const b = findEl(".cover-editor-button .submit"')) {
      state.clicks.push('完成封面')
      return true
    }
    if (expression.includes('const b = findEl(".cover-empty-pill"')) {
      state.clicks.push('添加封面')
      return true
    }
    if (expression.includes("findEl('.cover-delete-btn')")) return state.bilibiliNeedCover !== true
    if (expression.includes("return Boolean(findEl('.cover-main .cover-img'))")) {
      return state.coverEditorSuccess === true && (state.coverEditorChanges ?? 0) > 0
    }
    if (expression.includes('const inp = findEl(') && expression.includes('const option = collectMatches(')) {
      if (state.bilibiliNoStatement === true) return { found: true, value: '', clicked: false }
      state.statementValue = '含AI生成内容'
      state.clicks.push('选择创作声明')
      return { found: true, value: '', clicked: true }
    }
    if (expression.includes('const inp = findEl(') && expression.includes('return inp ? String(inp.value')) {
      return state.statementValue ?? ''
    }
    if (expression.includes('return Boolean(findEl(')) {
      const selector = selectorAfter(expression, 'return Boolean(findEl(')
      // 上传控件始终可用；fieldReadyAfter 仅用于模拟上传后表单字段异步挂载
      if (selector.includes('semi-upload.upload-BvM5FF input.semi-upload-hidden-input')) {
        return state.douyinCoverDialog === true
      }
      if (selector.includes('outer-img-wrap-ItpQQ9 img[src^="data:image/"]')) {
        return state.douyinCoverDialog === true && (state.douyinCoverChanges ?? 0) > 0
      }
      if (selector.includes('.cover-modal input.upload-input[accept*="image/"]')) {
        return state.xhsCoverDialog === true
      }
      if (selector.includes('.cover-modal img[src^="blob:"]')) {
        return state.xhsCoverDialog === true && (state.xhsCoverChanges ?? 0) > 0
      }
      if (selector.includes('input[type=file]')) return true
      if (selector.includes('.cover-main .cover-img')) {
        return (state.coverEditorSuccess === true && (state.coverEditorChanges ?? 0) > 0)
          || (state.bilibiliNoCoverCandidate !== true
            && (state.bilibiliNeedCover !== true || (state.coverClicks ?? 0) > 0))
      }
      this.fieldProbes += 1
      return this.fieldProbes > (state.fieldReadyAfter ?? 0)
    }
    if (expression.includes('createImageBitmap')) {
      return state.bilibiliNoCoverCandidate === true ? -1 : 0
    }
    if (expression.includes('collectMatches(') && expression.includes('el.click(); return true;')) {
      if (state.bilibiliNoCoverCandidate === true) return false
      state.coverClicks = (state.coverClicks ?? 0) + 1
      return true
    }
    if (expression.includes('findEl(') && !byValue) return { objectId: 'file-node' }
    if (expression.includes('buttonState(') && !expression.includes('b.click()')) {
      this.buttonProbes += 1
      const labelMatch = expression.match(/buttonState\(("[^"]+")\)/)
      const label = labelMatch?.[1] ? JSON.parse(labelMatch[1]) as string : ''
      const left = state.youtubeWizardContinue ?? 0
      if (left > 0) {
        if (label === '继续') return 'ready'
        if (label === '发布') return 'missing'
      } else if (state.youtubeWizardContinue !== undefined && label === '继续') {
        return 'missing'
      }
      if (this.buttonProbes <= (state.buttonLoadingAttempts ?? 0)) return 'loading'
      if (this.buttonProbes <= (state.buttonLoadingAttempts ?? 0) + (state.buttonDisabledAttempts ?? 0)) return 'disabled'
      return 'ready'
    }
    if (expression.includes('weui-desktop-popover__desc')) return state.buttonDisabledHint ?? ''
    if (expression.includes('b.click()') || expression.includes('findButton(')) {
      const match = expression.match(/findButton\(("[^"]+")\)/)
      const label = match?.[1] ? JSON.parse(match[1]) as string : ''
      state.clicks.push(label)
      if (['发布', '发表', '立即投稿'].includes(label)) this.publishClicked = true
      if (label === '继续' && state.youtubeWizardContinue !== undefined && state.youtubeWizardContinue > 0 && state.wizardStalled !== true) {
        state.youtubeWizardContinue -= 1
        state.text += `\n向导第 ${4 - state.youtubeWizardContinue} 步完成`
      }
      if (state.publishFormError !== undefined && ['发布', '发表', '立即投稿'].includes(label)) {
        state.text += `\n${state.publishFormError}`
      } else if (label === '立即投稿' && state.publishedUrl !== undefined) {
        state.url = state.publishedUrl
        state.text += '\n投稿成功'
      } else if ((label === '发布' || label === '发表') && state.publishedUrl !== undefined) {
        state.url = state.publishedUrl
        state.text += label === '发表' ? '\n视频 (1)\n已发表' : '\n发布成功'
      }
      return 'ok'
    }
    if (expression.includes('if (!el) return false;') && expression.includes('const el = findEl(')) {
      if (state.fillReadyAfter !== undefined && this.fillAttempts < state.fillReadyAfter) {
        this.fillAttempts += 1
        return false
      }
      const selector = selectorAfter(expression, 'const el = findEl(')
      const valueMatch = expression.match(/const v = ("(?:[^"\\]|\\.)*");/)
      const value = valueMatch?.[1] ? JSON.parse(valueMatch[1]) as string : ''
      state.values[selector] = value
      state.filledSelectors.push(selector)
      state.text += `\n${value}`
      return true
    }
    if (expression.includes('; return el ? String') && expression.includes('const el = findEl(')) {
      return state.values[selectorAfter(expression, 'const el = findEl(')] ?? ''
    }
    return null
  }
}

function fakeOptions(state: FakePageState, endpoint = DEFAULT_PUBLISH_CDP_ENDPOINT): PublishCdpOptions {
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/json/list')) {
      return new Response(JSON.stringify([{
        id: 'tab-1', type: 'page', title: '创作页', url: state.url,
        webSocketDebuggerUrl: 'ws://127.0.0.1:9223/devtools/page/tab-1',
      }]), { status: 200 })
    }
    if (url.includes('/json/new')) {
      state.url = decodeURIComponent(url.split('/json/new?')[1] ?? '')
      return new Response(JSON.stringify({
        id: 'tab-new', type: 'page', title: '创作页', url: state.url,
        webSocketDebuggerUrl: 'ws://127.0.0.1:9223/devtools/page/tab-new',
      }), { status: 200 })
    }
    void init
    return new Response('not found', { status: 404 })
  }) as typeof fetch
  return {
    endpoint,
    fetchImpl,
    webSocket: class {
      readonly readyState = 1
      private readonly socket = new FakeCdpSocket(state)
      addEventListener(type: string, listener: (event: { readonly data: unknown }) => void): void {
        this.socket.addEventListener(type, listener)
        if (type === 'open') queueMicrotask(() => listener({ data: '' }))
      }
      send(data: string): void { this.socket.send(data) }
      close(): void { this.socket.close() }
    } as unknown as PublishCdpOptions['webSocket'],
    sleep: async ms => { void ms },
    waitTimeoutMs: 1000,
    verifyTimeoutMs: 1000,
  }
}

function baseInput(videoPath: string, overrides: Partial<OneClickPublishInput> = {}): OneClickPublishInput {
  return {
    platform: 'douyin', videoPath, allowPublish: true, authorizedAt: '2026-12-29T03:00:00.000Z',
    copy: { title: '霓虹雨夜测试', description: '雨天氛围', tags: ['氛围', '夜景'] },
    ...overrides,
  }
}

describe('一键发布直连 CDP（方案 C）', () => {
  it('探测 CDP 端点不可达时给出明确原因', async () => {
    const fetchImpl = (async () => { throw new Error('ECONNREFUSED') }) as typeof fetch
    await expect(listPublishCdpTargets({ endpoint: 'http://127.0.0.1:9223', fetchImpl }))
      .rejects.toMatchObject({ code: 'UNREACHABLE' })
  })

  it('已授权且未命中风控时完成上传/回填/代点并读回作品链接', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://creator.douyin.com/creator-micro/content/upload',
      text: '抖音创作者中心', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://www.douyin.com/video/1234567890',
    }
    const result = await runOneClickPublish(baseInput(videoPath), fakeOptions(state))
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(result.postUrl).toBe('https://www.douyin.com/video/1234567890')
    expect(state.uploadedFiles).toHaveLength(1)
    // 复制到系统临时目录、使用 ASCII 文件名
    expect(state.uploadedFiles[0]).toMatch(/dsh-publish-[^/\\]+[/\\]video\.mp4$/)
    expect(state.filledSelectors).toContain(PLATFORM_CDP_RECIPES.douyin.titleSelector)
    expect(state.clicks).toContain('发布')
    expect(result.steps.some(step => step.key === 'publish' && step.status === 'ok')).toBe(true)
  })

  it('抖音点发布后「作品上传中」期间不误报成功，上传结束后才判发布成功', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://creator.douyin.com/creator-micro/content/upload',
      text: '抖音创作者中心', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://www.douyin.com/video/1234567890',
      // 前 3 次核对仍显示上传中弹层；同屏还有 state.text 里的「发布成功」与作品链接
      douyinUploadingProbes: 3,
    }
    const result = await runOneClickPublish(baseInput(videoPath), fakeOptions(state))
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(result.postUrl).toBe('https://www.douyin.com/video/1234567890')
  })

  it('抖音停留在「作品上传中」时不误报成功，按真实上传中原因提示核对', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://creator.douyin.com/creator-micro/content/upload',
      text: '抖音创作者中心', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://www.douyin.com/video/1234567890',
      douyinUploadingProbes: 9999,
    }
    const result = await runOneClickPublish(baseInput(videoPath), {
      ...fakeOptions(state), verifyTimeoutMs: 200,
    })
    expect(result.status, JSON.stringify(result)).toBe('awaiting-user')
    expect(result.stopReason).toContain('作品仍在上传中')
    expect(result.fallbackText).toContain('避免重复投稿')
    expect(result.fallbackText).not.toContain('风控')
  })

  it('英文界面抖音上传中提示全英文不混中文', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://creator.douyin.com/creator-micro/content/upload',
      text: 'Douyin Studio', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://www.douyin.com/video/1234567890',
      douyinUploadingProbes: 9999,
    }
    const result = await runOneClickPublish(baseInput(videoPath, { locale: 'en' }), {
      ...fakeOptions(state), verifyTimeoutMs: 200,
    })
    expect(result.status, JSON.stringify(result)).toBe('awaiting-user')
    expect(result.stopReason).toMatch(/still uploading/i)
    expect(result.stopReason).not.toMatch(/[\u4e00-\u9fff]/)
    expect(result.fallbackText).not.toMatch(/[\u4e00-\u9fff]/)
  })

  it('抖音终态按钮优先走 CDP 真实鼠标点击，不再依赖合成 click', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://creator.douyin.com/creator-micro/content/upload',
      text: '抖音创作者中心', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://www.douyin.com/video/9876543210',
      publishButtonRect: { x: 377, y: 690, width: 120, height: 32 },
      mouseClicks: [],
    }
    const result = await runOneClickPublish(baseInput(videoPath), fakeOptions(state))
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(state.mouseClicks?.map(e => e.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
    expect(state.mouseClicks?.[0]).toEqual({ type: 'mouseMoved', x: 377, y: 690 })
    expect(state.clicks).not.toContain('发布')
  })

  it('抖音点击「发布」后页面无上传/成功迹象时短窗口早停，说明未确认发布', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://creator.douyin.com/creator-micro/content/post/video',
      text: '抖音创作者中心\n作品未见异常', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
    }
    const result = await runOneClickPublish(baseInput(videoPath), {
      ...fakeOptions(state), publishNoEffectMs: 200,
    })
    expect(result.status, JSON.stringify(result)).toBe('awaiting-user')
    expect(result.stopReason).toContain('未确认发布')
    expect(result.fallbackText).toContain('避免重复投稿')
    expect(result.fallbackText).not.toContain('风控')
    expect(state.clicks.filter(label => label === '发布')).toHaveLength(2)
  })

  it('未授权时停在发布按钮前，不点终态', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://creator.douyin.com/creator-micro/content/upload',
      text: '抖音创作者中心', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
    }
    const result = await runOneClickPublish(
      baseInput(videoPath, { allowPublish: false, authorizedAt: undefined }), fakeOptions(state),
    )
    expect(result.status).toBe('awaiting-user')
    expect(result.stopReason).toContain('未取得面板代点授权')
    expect(state.clicks).not.toContain('发布')
    expect(state.uploadedFiles).toHaveLength(1)
  })

  it('小红书授权后穿透 closed shadow DOM 点击「发布」并按成功文案判成功', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://creator.xiaohongshu.com/publish/publish',
      text: '小红书创作服务平台', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      shadowPublish: 'ready',
      publishedUrl: 'https://creator.xiaohongshu.com/publish/success',
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'xiaohongshu' }), fakeOptions(state))
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(state.clicks).toContain('发布')
    expect(result.steps.find(step => step.key === 'verify')?.status).toBe('ok')
  })

  it('小红书未授权时停在发布前，不点 closed shadow DOM 的终态发布', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://creator.xiaohongshu.com/publish/publish',
      text: '小红书创作服务平台', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      shadowPublish: 'ready',
    }
    const result = await runOneClickPublish(
      baseInput(videoPath, { platform: 'xiaohongshu', allowPublish: false, authorizedAt: undefined }),
      fakeOptions(state),
    )
    expect(result.status).toBe('awaiting-user')
    expect(result.stopReason).toContain('授权')
    expect(state.clicks).not.toContain('发布')
  })

  it('小红书终态发布按钮禁用时等待后停点，不盲点', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://creator.xiaohongshu.com/publish/publish',
      text: '小红书创作服务平台', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      shadowPublish: 'disabled',
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'xiaohongshu' }), fakeOptions(state))
    expect(result.status).toBe('awaiting-user')
    expect(result.stopReason).toContain('禁用')
    expect(state.clicks).not.toContain('发布')
  })

  it('命中短信验证/风控信号立即停，不反复试错', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://member.bilibili.com/platform/upload/video/frame',
      text: '创作中心', stop: '触发平台验证或风控（短信/滑块/upload 限流）',
      values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'bilibili' }), fakeOptions(state))
    expect(result.status).toBe('awaiting-user')
    expect(result.stopReason).toContain('风控')
    expect(result.fallbackText).toContain('安全验证')
    expect(result.fallbackText).not.toContain('超时')
    expect(state.clicks).not.toContain('立即投稿')
  })

  it('视频号表单异步挂载时等待字段出现，按实测 contenteditable 空属性回填描述', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://channels.weixin.qq.com/platform/post/create',
      text: '视频号助手', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      fieldReadyAfter: 3, publishedUrl: 'https://channels.weixin.qq.com/platform/post/detail',
    }
    const result = await runOneClickPublish(
      baseInput(videoPath, { platform: 'channels', copy: { title: '雨夜,霓虹', description: '雨天氛围', tags: [] } }),
      fakeOptions(state),
    )
    expect(result.status).toBe('published')
    expect(PLATFORM_CDP_RECIPES.channels.uploadDoneSelector).toContain('短标题')
    expect(result.steps.find(step => step.key === 'upload-verify')?.detail).toContain('表单字段就绪')
    expect(PLATFORM_CDP_RECIPES.channels.descriptionSelector).toContain('div[contenteditable][data-placeholder*="描述"]')
    expect(state.filledSelectors).toContain(PLATFORM_CDP_RECIPES.channels.titleSelector)
    expect(state.filledSelectors).toContain(PLATFORM_CDP_RECIPES.channels.descriptionSelector)
    expect(result.fields?.title).toBe('雨夜 霓虹')
    expect(state.clicks).toContain('发表')
  })

  it('视频号表单重挂载导致写入竞态时，轮询重试写入并读回而不是误报平台改版', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://channels.weixin.qq.com/platform/post/create',
      text: '视频号助手', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      fieldReadyAfter: 1, fillReadyAfter: 5, publishedUrl: 'https://channels.weixin.qq.com/platform/post/detail',
    }
    const result = await runOneClickPublish(
      baseInput(videoPath, { platform: 'channels', copy: { title: '雨夜霓虹', description: '雨天氛围', tags: [] } }),
      fakeOptions(state),
    )
    expect(result.status).toBe('published')
    expect(result.fields?.title).toBe('雨夜霓虹')
    expect(result.steps.find(step => step.key === 'title')?.status).toBe('ok')
    expect(result.steps.find(step => step.key === 'description')?.status).toBe('ok')
  })

  it('五平台配方选择器对齐 2026-12-29 实测 DOM（B 站 Quill / YouTube Filedata）', () => {
    expect(PLATFORM_CDP_RECIPES.channels.titleSelector).toContain('input[data-placeholder*="短标题"]')
    expect(PLATFORM_CDP_RECIPES.channels.uploadDoneSelector).toBe(PLATFORM_CDP_RECIPES.channels.titleSelector)
    expect(PLATFORM_CDP_RECIPES.channels.descriptionSelector).toContain('div[contenteditable][data-placeholder*="描述"]')
    expect(PLATFORM_CDP_RECIPES.bilibili.descriptionSelector).toContain('.ql-editor[contenteditable="true"]')
    expect(PLATFORM_CDP_RECIPES.bilibili.fileSelector).toBe('.bcc-upload-wrapper input[type=file][accept*=".mp4"]')
    expect(PLATFORM_CDP_RECIPES.youtube.fileSelector).toContain('input[type=file][name="Filedata"]')
    expect(PLATFORM_CDP_RECIPES.xiaohongshu.assistPolicy).toBe('confirm-to-publish')
    expect(PLATFORM_CDP_RECIPES.xiaohongshu.shadowPublishButton?.hostTag).toBe('XHS-PUBLISH-BTN')
  })

  it('实时上报阶段进度，百分比单调上升直到 100%', async () => {
    const videoPath = await tempVideo()
    const events: PublishCdpProgressEvent[] = []
    const state: FakePageState = {
      url: 'https://creator.douyin.com/creator-micro/content/upload',
      text: '抖音创作者中心', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://www.douyin.com/video/1234567890',
    }
    const result = await runOneClickPublish(baseInput(videoPath), {
      ...fakeOptions(state),
      onProgress: event => { events.push(event) },
    })
    expect(result.status).toBe('published')
    expect(events.length).toBeGreaterThan(6)
    expect(events[0]).toMatchObject({ key: 'prepare', status: 'running', percent: 0 })
    expect(events.some(event => event.key === 'upload-verify' && event.status === 'running')).toBe(true)
    expect(events.some(event => event.key === 'title' && event.status === 'running')).toBe(true)
    expect(events.at(-1)).toMatchObject({ key: 'verify', status: 'ok', percent: 100 })
    for (let i = 1; i < events.length; i += 1) {
      expect(events[i]!.percent).toBeGreaterThanOrEqual(events[i - 1]!.percent)
    }
  })

  it('停止请求在安全点中止，不点击发布终态按钮', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://creator.douyin.com/creator-micro/content/upload',
      text: '抖音创作者中心', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://www.douyin.com/video/1234567890',
    }
    let abort = false
    const result = await runOneClickPublish(baseInput(videoPath), {
      ...fakeOptions(state),
      onProgress: event => { if (event.key === 'upload-verify' && event.status === 'running') abort = true },
      shouldAbort: () => abort,
    })
    expect(result.status).toBe('awaiting-user')
    expect(result.stopReason).toContain('用户已停止')
    expect(state.clicks).not.toContain('发布')
    expect(result.steps.some(step => step.key === 'cancel' && step.status === 'blocked')).toBe(true)
  })

  it('CDP 顶层 exceptionDetails 不被静默吞掉，页面脚本错误可读', async () => {
    class ExceptionCdpSocket implements CdpWebSocketLike {
      readonly readyState = 1
      private onMessage: ((event: { readonly data: unknown }) => void) | undefined
      addEventListener(type: 'message', listener: (event: { readonly data: unknown }) => void): void
      addEventListener(type: 'open' | 'close' | 'error', listener: () => void): void
      addEventListener(type: string, listener: ((event: { readonly data: unknown }) => void) | (() => void)): void {
        if (type === 'message') this.onMessage = listener as (event: { readonly data: unknown }) => void
        else if (type === 'open') queueMicrotask(() => (listener as () => void)())
      }
      close(): void { /* noop */ }
      send(data: string): void {
        const request = JSON.parse(data) as { id: number }
        queueMicrotask(() => this.onMessage?.({ data: JSON.stringify({
          id: request.id,
          result: {
            result: { type: 'object', subtype: 'error' },
            exceptionDetails: {
              text: 'Uncaught',
              exception: { description: "SyntaxError: Identifier 'el' has already been declared" },
            },
          },
        }) }))
      }
    }
    const session = await CdpSession.connect('ws://127.0.0.1:9223/devtools/page/exception', {
      webSocket: ExceptionCdpSocket,
    })
    await expect(session.evaluate('return 1')).rejects.toThrow("页面脚本异常：SyntaxError: Identifier 'el' has already been declared")
    session.close()
  })

  it('视频号发表按钮 loading 时等待就绪，跳到作品列表且显示「已发表」判定成功', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://channels.weixin.qq.com/platform/post/create',
      text: '视频号助手 你还没有发表过视频', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      buttonLoadingAttempts: 2, publishedUrl: 'https://channels.weixin.qq.com/platform/post/list',
    }
    const result = await runOneClickPublish(
      baseInput(videoPath, { platform: 'channels', copy: { title: '雨夜霓虹', description: '雨天氛围', tags: [] } }),
      fakeOptions(state),
    )
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(result.pageUrl).toBe('https://channels.weixin.qq.com/platform/post/list')
    expect(state.clicks.filter(click => click === '发表')).toHaveLength(1)
    expect(result.steps.find(step => step.key === 'publish')?.detail).toBe('已点击「发表」')
  })

  it('视频号发表按钮带 weui-desktop-btn_disabled（disabled 属性为 false）时等待解除后才点击', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://channels.weixin.qq.com/platform/post/create',
      text: '视频号助手 你还没有发表过视频', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      buttonDisabledAttempts: 2, publishedUrl: 'https://channels.weixin.qq.com/platform/post/list',
    }
    const result = await runOneClickPublish(
      baseInput(videoPath, { platform: 'channels', copy: { title: '雨夜霓虹', description: '雨天氛围', tags: [] } }),
      fakeOptions(state),
    )
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(state.clicks.filter(click => click === '发表')).toHaveLength(1)
    expect(result.steps.find(step => step.key === 'publish')?.detail).toBe('已点击「发表」')
  })

  it('视频号按钮持续禁用时停在发布前并带平台 popover 提示，不误报已点击', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://channels.weixin.qq.com/platform/post/create',
      text: '视频号助手', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      buttonDisabledAttempts: 999, buttonDisabledHint: '文件上传中，请等待完成后再发表。',
    }
    const result = await runOneClickPublish(
      baseInput(videoPath, { platform: 'channels', copy: { title: '雨夜霓虹', description: '雨天氛围', tags: [] } }),
      fakeOptions(state),
    )
    expect(result.status).toBe('awaiting-user')
    expect(state.clicks.filter(click => click === '发表')).toHaveLength(0)
    expect(result.steps.find(step => step.key === 'publish')?.detail).toContain('文件上传中，请等待完成后再发表。')
    expect(result.stopReason).toContain('文件上传中')
  })

  it('视频号「发表」被多层 popover 包裹时命中真正的 button，非按钮实现仍可取最内层', () => {
    const original = Element.prototype.getClientRects
    Element.prototype.getClientRects = () => [{ width: 1, height: 1 } as DOMRect]
    try {
      document.body.innerHTML = `
        <div class="main-body-title">视频管理/发表动态</div>
        <div class="weui-desktop-popover__wrp pure-text-popover">
          <span class="weui-desktop-popover__target">
            <div class="weui-desktop-btn_wrp">
              <button type="button" class="weui-desktop-btn weui-desktop-btn_primary">
                <div class="weui-desktop-loading__word">发表</div>
                <span class="weui-desktop-loading-icon"></span>
              </button>
            </div>
          </span>
        </div>`
      const helpers = new Function(`${PAGE_HELPERS}; return { findButton, buttonState };`)() as {
        findButton: (text: string) => Element | null
        buttonState: (text: string) => string
      }
      const hit = helpers.findButton('发表')
      expect(hit?.tagName).toBe('BUTTON')
      expect(hit?.classList.contains('weui-desktop-btn_primary')).toBe(true)
      expect(helpers.buttonState('发表')).toBe('loading')
      hit?.querySelector('.weui-desktop-loading-icon')?.remove()
      // 真机视频号禁用态：disabled 属性为 false，仅 class 带 weui-desktop-btn_disabled
      hit?.classList.add('weui-desktop-btn_disabled')
      expect(hit?.disabled).toBe(false)
      expect(helpers.buttonState('发表')).toBe('disabled')
      hit?.classList.remove('weui-desktop-btn_disabled')
      expect(helpers.buttonState('发表')).toBe('ready')
      document.body.innerHTML = '<div class="bili-wrap"><span class="submit-add">立即投稿</span></div>'
      expect(helpers.findButton('立即投稿')?.className).toBe('submit-add')
    } finally {
      Element.prototype.getClientRects = original
      document.body.innerHTML = ''
    }
  })

  it('YouTube 纯图标上传按钮无可见文本时按 aria-label 命中', () => {
    const original = Element.prototype.getClientRects
    Element.prototype.getClientRects = () => [{ width: 37, height: 37 } as DOMRect]
    try {
      // 2026-12-31 频道信息中心：右上角上传箭头为 <ytcp-icon-button role="button" aria-label="上传视频">
      document.body.innerHTML = `
        <ytcp-icon-button id="upload-icon" role="button" aria-label="上传视频">
          <svg></svg>
        </ytcp-icon-button>
        <button type="button" aria-label="关闭"></button>`
      const helpers = new Function(`${PAGE_HELPERS}; return { findButton, buttonState };`)() as {
        findButton: (text: string) => Element | null
        buttonState: (text: string) => string
      }
      expect(helpers.findButton('上传视频')?.id).toBe('upload-icon')
      expect(helpers.buttonState('上传视频')).toBe('ready')
      expect(helpers.findButton('关闭')?.tagName).toBe('BUTTON')
    } finally {
      Element.prototype.getClientRects = original
      document.body.innerHTML = ''
    }
  })

  it('不支持的平台与缺失成片均返回失败而不抛异常', async () => {
    const videoPath = await tempVideo()
    const unknown = await runOneClickPublish(baseInput(videoPath, { platform: 'unknown' }), fakeOptions({
      url: 'https://example.com', text: '', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
    }))
    expect(unknown.status).toBe('failed')
    expect(unknown.stopReason).toContain('不支持的平台')
    const missing = await runOneClickPublish(baseInput(join(dirname(videoPath), 'missing.mp4')), fakeOptions({
      url: 'https://creator.douyin.com/creator-micro/content/upload',
      text: '', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
    }))
    expect(missing.status).toBe('failed')
    expect(missing.stopReason).toContain('成片文件不存在')
  })

  it('YouTube 长视频进入「详细信息」页即视为上传完成，继续回填并点击发布', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      // 停在草稿编辑页时也必须导航回 Studio 首页，否则找不到「上传视频」入口
      url: 'https://studio.youtube.com/video/VIDEO123/edit',
      text: 'YouTube Studio 已保存为私享视频 检查完毕。未发现任何问题 保存或发布',
      stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://studio.youtube.com/channel/UC599ikSgS6qEgZUVpk3KQ',
      suppressUploadSuccess: true,
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'youtube' }), fakeOptions(state))
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(result.steps.find(step => step.key === 'upload-verify')?.detail).toBe('已确认表单字段就绪')
    expect(state.filledSelectors).toContain(PLATFORM_CDP_RECIPES.youtube.titleSelector)
    expect(state.filledSelectors).toContain(PLATFORM_CDP_RECIPES.youtube.descriptionSelector)
    expect(state.clicks).toContain('发布')
  })

  it('YouTube 向导先点「继续」走完详细信息/视频元素/检查，再到终态「发布」', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://studio.youtube.com/channel/UC599ikSgS6qEgZUVpk3KQ',
      text: '详细信息 已保存为私享视频 检查完毕。未发现任何问题 保存或发布',
      stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://studio.youtube.com/channel/UC599ikSgS6qEgZUVpk3KQ',
      suppressUploadSuccess: true,
      youtubeWizardContinue: 3,
    }
    const progress: PublishCdpProgressEvent[] = []
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'youtube' }), {
      ...fakeOptions(state), onProgress: event => progress.push(event),
    })
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(state.clicks).toEqual(['上传视频', '继续', '继续', '继续', '发布'])
    expect(progress.filter(event => event.detail?.includes('已点击「继续」'))).toHaveLength(3)
  })

  it('YouTube 点击「继续」后页面无推进时停下，不盲点终态「发布」', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://studio.youtube.com/channel/UC599ikSgS6qEgZUVpk3KQ',
      text: '详细信息 已保存为私享视频 保存或发布',
      stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      suppressUploadSuccess: true,
      youtubeWizardContinue: 2,
      wizardStalled: true,
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'youtube' }), fakeOptions(state))
    expect(result.status).toBe('awaiting-user')
    expect(result.stopReason).toContain('页面未推进')
    expect(state.clicks).not.toContain('发布')
  })

  it('YouTube 向导自动勾选面向儿童必填项与公开可见性，再点发布', async () => {
    const videoPath = await tempVideo()
    const radioClicks: string[] = []
    const state: FakePageState = {
      url: 'https://studio.youtube.com/channel/UC599ikJSgS6qEgZUVpk3KQ',
      text: '详细信息 已保存为私享视频 保存或发布 https://youtu.be/draft123 检查完毕。未发现任何问题',
      stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [], radioClicks,
      publishedUrl: 'https://studio.youtube.com/channel/UC599ikJSgS6qEgZUVpk3KQ',
      suppressUploadSuccess: true,
      youtubeWizardContinue: 3,
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'youtube' }), fakeOptions(state))
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(radioClicks).toEqual([
      PLATFORM_CDP_RECIPES.youtube.wizardRequiredRadios![0],
      PLATFORM_CDP_RECIPES.youtube.publishVisibilityRadio,
    ])
    expect(state.clicks).toEqual(['上传视频', '继续', '继续', '继续', '发布'])
  })

  it('英文界面 locale=en 时一键发布进度与停止原因全英文，不混中文', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://studio.youtube.com/channel/UC599ikJSgS6qEgZUVpk3KQ',
      text: '详细信息 已保存为私享视频 保存或发布',
      stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      suppressUploadSuccess: true,
      buttonDisabledAttempts: 9999,
      buttonDisabledHint: '文件上传中，请等待完成后再发表。',
    }
    const progress: PublishCdpProgressEvent[] = []
    const result = await runOneClickPublish(
      baseInput(videoPath, {
        platform: 'youtube', locale: 'en',
        copy: { title: 'Neon Rain', description: 'Rainy mood', tags: ['mood'] },
      }),
      { ...fakeOptions(state), onProgress: event => progress.push(event) },
    )
    expect(result.status, JSON.stringify(result)).toBe('awaiting-user')
    expect(result.stopReason, JSON.stringify(result)).toMatch(/disabled/i)
    expect(result.stopReason, JSON.stringify(result)).not.toMatch(/[\u4e00-\u9fff]/)
    expect(result.fallbackText).toMatch(/timed out/i)
    expect(result.fallbackText).not.toMatch(/[\u4e00-\u9fff]/)
    const details = progress.map(event => event.detail ?? '').filter(Boolean)
    expect(details.length).toBeGreaterThan(5)
    expect(details.join(' | ')).not.toMatch(/[\u4e00-\u9fff]/)
  })

  it('英文界面 B 站表单校验提示同样输出英文', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://member.bilibili.com/platform/upload/video/frame',
      text: '创作中心 上传成功', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishFormError: 'Σ( ° △ °|||) 请添加创作声明',
    }
    const result = await runOneClickPublish(
      baseInput(videoPath, { platform: 'bilibili', locale: 'en' }),
      fakeOptions(state),
    )
    expect(result.status).toBe('awaiting-user')
    expect(result.stopReason).toMatch(/creation statement must be added first/i)
    expect(result.stopReason).not.toMatch(/[\u4e00-\u9fff]/)
    expect(result.fallbackText).toMatch(/creation statement/i)
    expect(result.fallbackText).not.toMatch(/[\u4e00-\u9fff]/)
  })

  it('YouTube 点击发布后弹「正在处理视频」对话框即判发布成功', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://studio.youtube.com/channel/UC599ikJSgS6qEgZUVpk3KQ',
      text: '详细信息 已保存为私享视频 保存或发布 https://youtu.be/draft123 检查完毕。未发现任何问题',
      stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      suppressUploadSuccess: true,
      youtubeWizardContinue: 3,
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'youtube' }), {
      ...fakeOptions(state),
      onProgress: event => {
        // 模拟点击「发布」后平台弹出「正在处理视频」成功对话框
        if (event.key === 'publish' && event.status === 'ok') {
          state.text += '\n正在处理视频 视频的标清 (SD) 版处理完毕后，你的视频才会在 YouTube 上线（公开范围：公开）'
        }
      },
    })
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(state.clicks).toEqual(['上传视频', '继续', '继续', '继续', '发布'])
    expect(result.steps.find(step => step.key === 'verify')?.status).toBe('ok')
  })

  it('YouTube 草稿页早有作品链接但发布按钮禁用时，绝不误报发布成功', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://studio.youtube.com/channel/UC599ikJSgS6qEgZUVpk3KQ',
      text: '详细信息 已保存为私享视频 https://youtu.be/draft123 保存或发布 你需要回答此问题',
      stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      suppressUploadSuccess: true,
      buttonDisabledAttempts: 9999,
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'youtube' }), fakeOptions(state))
    expect(result.status).toBe('awaiting-user')
    expect(result.stopReason).toContain('disabled')
    expect(result.stopReason).not.toContain('发布成功')
    expect(state.clicks).not.toContain('发布')
  })

  it('B 站只向隐藏 BccUpload 控件提交文件，不误选微前端可见 BUploader', async () => {
    const videoPath = await tempVideo()
    const fileSelectors: string[] = []
    const state: FakePageState = {
      url: 'https://member.bilibili.com/platform/upload/video/frame',
      text: '创作中心 点击上传或将视频拖拽到此区域', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      fileSelectors,
    }
    const result = await runOneClickPublish(
      baseInput(videoPath, { platform: 'bilibili', allowPublish: false }),
      fakeOptions(state),
    )
    expect(fileSelectors).toEqual([PLATFORM_CDP_RECIPES.bilibili.fileSelector])
    expect(fileSelectors[0]).toContain('.bcc-upload-wrapper')
    expect(result.steps.find(step => step.key === 'upload-verify')?.status).toBe('ok')
    expect(result.steps.find(step => step.key === 'title')?.status).toBe('ok')
    expect(result.steps.find(step => step.key === 'description')?.status).toBe('ok')
    expect(state.clicks).not.toContain('立即投稿')
  })

  it('B 站上传超时按真实原因提示核对，不误报风控或短信验证拦截', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://member.bilibili.com/platform/upload/video/frame',
      text: '创作中心 上传中 37%', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      suppressUploadSuccess: true,
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'bilibili' }), fakeOptions(state))
    expect(result.status).toBe('awaiting-user')
    expect(result.stopReason).toContain('等待上传完成超时')
    expect(result.fallbackText).toContain('超时')
    expect(result.fallbackText).toContain('核对')
    expect(result.fallbackText).not.toContain('风控')
    expect(result.fallbackText).not.toContain('短信验证')
  })

  it('B 站自动选择必填创作声明「含AI生成内容」并读回确认', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://member.bilibili.com/platform/upload/video/frame',
      text: '创作中心 上传成功', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://member.bilibili.com/video/BV1xx411c7mD',
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'bilibili' }), fakeOptions(state))
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(state.statementValue).toBe('含AI生成内容')
    expect(state.clicks).toContain('选择创作声明')
    expect(state.clicks.indexOf('选择创作声明')).toBeLessThan(state.clicks.indexOf('立即投稿'))
    expect(result.steps.find(step => step.key === 'declaration')?.detail).toBe('含AI生成内容')
    expect(result.fields?.['创作声明']).toBe('含AI生成内容')
  })

  it('B 站创作声明下拉不可用时停在发布前，交本人确认且不点投稿', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://member.bilibili.com/platform/upload/video/frame',
      text: '创作中心 上传成功 请添加创作声明', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      bilibiliNoStatement: true,
      publishFormError: 'Σ( ° △ °|||) 请添加创作声明',
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'bilibili' }), fakeOptions(state))
    expect(result.status, JSON.stringify(result)).toBe('awaiting-user')
    expect(result.stopReason).toContain('请添加创作声明')
    expect(result.fallbackText).toContain('添加后不可再次编辑')
    expect(state.clicks).not.toContain('立即投稿')
  })

  it('B 站点击投稿后弹「请添加创作声明」时立即停下，不空等超时', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://member.bilibili.com/platform/upload/video/frame',
      text: '创作中心 上传成功', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishFormError: 'Σ( ° △ °|||) 请添加创作声明',
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'bilibili' }), fakeOptions(state))
    expect(result.status, JSON.stringify(result)).toBe('awaiting-user')
    expect(result.stopReason).toContain('请添加创作声明')
    expect(result.fallbackText).toContain('添加后不可再次编辑')
    expect(result.stopReason).not.toContain('超时')
  })

  it('B 站封面为空时自动选择系统推荐封面，再点「立即投稿」', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://member.bilibili.com/platform/upload/video/frame',
      text: '创作中心 上传成功', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://member.bilibili.com/video/BV1xx411c7mD',
      bilibiliNeedCover: true,
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'bilibili' }), fakeOptions(state))
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(state.coverClicks).toBe(1)
    expect(state.clicks).toContain('立即投稿')
  })

  it('B 站没有可用推荐封面时停在发布前，提示上传封面且不点投稿', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://member.bilibili.com/platform/upload/video/frame',
      text: '创作中心 上传成功', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      bilibiliNeedCover: true,
      bilibiliNoCoverCandidate: true,
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'bilibili' }), fakeOptions(state))
    expect(result.status, JSON.stringify(result)).toBe('awaiting-user')
    expect(result.stopReason).toContain('请先上传封面')
    expect(result.fallbackText).toContain('选择系统推荐封面或上传自制封面')
    expect(state.clicks).not.toContain('立即投稿')
  })

  it('B 站点击投稿后弹「请先上传封面」时立即停下，不空等超时', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://member.bilibili.com/platform/upload/video/frame',
      text: '创作中心 上传成功', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishFormError: 'Σ( ° △ °|||) 请先上传封面',
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'bilibili' }), fakeOptions(state))
    expect(result.status, JSON.stringify(result)).toBe('awaiting-user')
    expect(result.stopReason).toContain('请先上传封面')
    expect(result.fallbackText).toContain('要求先设置封面')
    expect(result.stopReason).not.toContain('超时')
  })

  it('B 站按发布配置 coverAtMs 抽帧并经封面编辑器上传，不走系统推荐封面', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://member.bilibili.com/platform/upload/video/frame',
      text: '创作中心 上传成功', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://member.bilibili.com/video/BV1xx411c7mD',
      bilibiliNeedCover: true,
      coverEditorSuccess: true,
    }
    const ffmpegCalls: string[][] = []
    const options: PublishCdpOptions = {
      ...fakeOptions(state),
      ffmpegPath: 'ffmpeg',
      runFfmpeg: async (_command, args) => {
        ffmpegCalls.push([...args])
        const out = args[args.length - 1]
        if (typeof out === 'string') await writeFile(out, 'fake-cover-jpeg')
      },
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'bilibili', coverAtMs: 2500 }), options)
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(ffmpegCalls.some(args => args.includes('-ss') && args[args.indexOf('-ss') + 1] === '2.500')).toBe(true)
    expect(state.coverFile).toMatch(/cover\.jpg$/)
    expect(state.coverEditorChanges).toBe(1)
    expect(state.clicks).toContain('添加封面')
    expect(state.clicks).toContain('完成封面')
    expect(state.clicks).toContain('立即投稿')
    expect(state.coverClicks ?? 0).toBe(0)
  })

  it('B 站未显式选 Cover frame 时仍按默认 0ms 抽帧上传首页封面', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://member.bilibili.com/platform/upload/video/frame',
      text: '创作中心 上传成功', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://member.bilibili.com/video/BV1xx411c7mD',
      bilibiliNeedCover: true,
      coverEditorSuccess: true,
    }
    const ffmpegCalls: string[][] = []
    const options: PublishCdpOptions = {
      ...fakeOptions(state),
      ffmpegPath: 'ffmpeg',
      runFfmpeg: async (_command, args) => {
        ffmpegCalls.push([...args])
        const out = args[args.length - 1]
        if (typeof out === 'string') await writeFile(out, 'fake-cover-jpeg')
      },
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'bilibili' }), options)
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(ffmpegCalls.some(args => args.includes('-ss') && args[args.indexOf('-ss') + 1] === '0.000')).toBe(true)
    expect(state.coverEditorChanges).toBe(1)
    expect(state.clicks).toContain('完成封面')
    expect(state.coverClicks ?? 0).toBe(0)
  })

  it('B 站点击投稿后弹「请上传首页图片」时立即停下并指向封面取帧', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://member.bilibili.com/platform/upload/video/frame',
      text: '创作中心 上传成功', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishFormError: 'Σ( ° △ °|||) 请上传首页图片',
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'bilibili' }), fakeOptions(state))
    expect(result.status, JSON.stringify(result)).toBe('awaiting-user')
    expect(result.stopReason).toContain('请上传首页图片')
    expect(result.fallbackText).toContain('封面取帧')
    expect(result.stopReason).not.toContain('超时')
  })

  it('英文界面 B 站「请上传首页图片」输出英文且不混中文', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://member.bilibili.com/platform/upload/video/frame',
      text: '创作中心 上传成功', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishFormError: 'Σ( ° △ °|||) 请上传首页图片',
    }
    const result = await runOneClickPublish(
      baseInput(videoPath, { platform: 'bilibili', locale: 'en' }),
      fakeOptions(state),
    )
    expect(result.status).toBe('awaiting-user')
    expect(result.stopReason).toMatch(/a cover must be added first/i)
    expect(result.stopReason).not.toMatch(/[\u4e00-\u9fff]/)
    expect(result.fallbackText).toMatch(/Cover frame/i)
    expect(result.fallbackText).not.toMatch(/[\u4e00-\u9fff]/)
  })

  it('B 站封面抽帧失败时回退系统推荐封面，仍可完成投稿', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://member.bilibili.com/platform/upload/video/frame',
      text: '创作中心 上传成功', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://member.bilibili.com/video/BV1xx411c7mD',
      bilibiliNeedCover: true,
    }
    const options: PublishCdpOptions = {
      ...fakeOptions(state),
      ffmpegPath: 'ffmpeg',
      runFfmpeg: async () => { throw new Error('ffmpeg unavailable') },
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'bilibili', coverAtMs: 2500 }), options)
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(state.coverFile).toBeUndefined()
    expect(state.coverClicks).toBe(1)
    expect(state.clicks).toContain('立即投稿')
  })

  it('抖音按发布配置 coverAtMs 抽帧并经「设置封面」弹窗上传后再发布', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://creator.douyin.com/creator-micro/content/upload',
      text: '抖音创作者中心', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://www.douyin.com/video/1234567890',
      douyinCoverDialog: true,
    }
    const ffmpegCalls: string[][] = []
    const options: PublishCdpOptions = {
      ...fakeOptions(state),
      ffmpegPath: 'ffmpeg',
      runFfmpeg: async (_command, args) => {
        ffmpegCalls.push([...args])
        const out = args[args.length - 1]
        if (typeof out === 'string') await writeFile(out, 'fake-cover-jpeg')
      },
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'douyin', coverAtMs: 3300 }), options)
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(ffmpegCalls.some(args => args.includes('-ss') && args[args.indexOf('-ss') + 1] === '3.300')).toBe(true)
    expect(state.coverFile).toMatch(/cover\.jpg$/)
    expect(state.douyinCoverChanges).toBe(1)
    expect(state.clicks).toEqual(expect.arrayContaining(['打开封面槽', '完成', '暂不设置', '发布']))
    expect(state.clicks.indexOf('打开封面槽')).toBeLessThan(state.clicks.indexOf('完成'))
    expect(state.clicks.indexOf('完成')).toBeLessThan(state.clicks.indexOf('暂不设置'))
    expect(state.clicks.indexOf('暂不设置')).toBeLessThan(state.clicks.indexOf('发布'))
  })

  it('抖音未显式选 Cover frame 时仍按默认 0ms 抽帧设置封面', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://creator.douyin.com/creator-micro/content/upload',
      text: '抖音创作者中心', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://www.douyin.com/video/1234567890',
      douyinCoverDialog: true,
    }
    const ffmpegCalls: string[][] = []
    const options: PublishCdpOptions = {
      ...fakeOptions(state),
      ffmpegPath: 'ffmpeg',
      runFfmpeg: async (_command, args) => {
        ffmpegCalls.push([...args])
        const out = args[args.length - 1]
        if (typeof out === 'string') await writeFile(out, 'fake-cover-jpeg')
      },
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'douyin' }), options)
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(ffmpegCalls.some(args => args.includes('-ss') && args[args.indexOf('-ss') + 1] === '0.000')).toBe(true)
    expect(state.douyinCoverChanges).toBe(1)
    expect(state.clicks).toContain('完成')
  })

  it('抖音封面弹窗未回填时沿用平台默认封面，不阻断发布', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://creator.douyin.com/creator-micro/content/upload',
      text: '抖音创作者中心', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      publishedUrl: 'https://www.douyin.com/video/1234567890',
      douyinCoverDialog: true,
      douyinCoverDialogFail: true,
    }
    const details: string[] = []
    const options: PublishCdpOptions = {
      ...fakeOptions(state),
      onProgress: event => { if (event.detail !== undefined) details.push(event.detail) },
      ffmpegPath: 'ffmpeg',
      runFfmpeg: async (_command, args) => {
        const out = args[args.length - 1]
        if (typeof out === 'string') await writeFile(out, 'fake-cover-jpeg')
      },
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'douyin', coverAtMs: 2500 }), options)
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(state.clicks).toContain('打开封面槽')
    expect(state.clicks).not.toContain('完成')
    expect(details.some(detail => detail.includes('沿用平台默认封面'))).toBe(true)
  })

  it('小红书按发布配置 coverAtMs 抽帧并经「编辑封面」弹窗上传后再发布', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://creator.xiaohongshu.com/publish/publish',
      text: '小红书创作服务平台', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      shadowPublish: 'ready',
      publishedUrl: 'https://creator.xiaohongshu.com/publish/success',
      xhsCoverDialog: true,
    }
    const ffmpegCalls: string[][] = []
    const options: PublishCdpOptions = {
      ...fakeOptions(state),
      ffmpegPath: 'ffmpeg',
      runFfmpeg: async (_command, args) => {
        ffmpegCalls.push([...args])
        const out = args[args.length - 1]
        if (typeof out === 'string') await writeFile(out, 'fake-cover-jpeg')
      },
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'xiaohongshu', coverAtMs: 4400 }), options)
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(ffmpegCalls.some(args => args.includes('-ss') && args[args.indexOf('-ss') + 1] === '4.400')).toBe(true)
    expect(state.coverFile).toMatch(/cover\.jpg$/)
    expect(state.xhsCoverChanges).toBe(1)
    expect(state.douyinCoverChanges ?? 0).toBe(0)
    expect(state.clicks).toEqual(expect.arrayContaining(['打开编辑封面', '完成', '发布']))
    expect(state.clicks.indexOf('打开编辑封面')).toBeLessThan(state.clicks.indexOf('完成'))
    expect(state.clicks.indexOf('完成')).toBeLessThan(state.clicks.indexOf('发布'))
  })

  it('小红书封面弹窗未回填时沿用平台第一帧，不阻断发布', async () => {
    const videoPath = await tempVideo()
    const state: FakePageState = {
      url: 'https://creator.xiaohongshu.com/publish/publish',
      text: '小红书创作服务平台', stop: '', values: {}, clicks: [], uploadedFiles: [], filledSelectors: [],
      shadowPublish: 'ready',
      publishedUrl: 'https://creator.xiaohongshu.com/publish/success',
      xhsCoverDialog: true,
      xhsCoverDialogFail: true,
    }
    const details: string[] = []
    const options: PublishCdpOptions = {
      ...fakeOptions(state),
      onProgress: event => { if (event.detail !== undefined) details.push(event.detail) },
      ffmpegPath: 'ffmpeg',
      runFfmpeg: async (_command, args) => {
        const out = args[args.length - 1]
        if (typeof out === 'string') await writeFile(out, 'fake-cover-jpeg')
      },
    }
    const result = await runOneClickPublish(baseInput(videoPath, { platform: 'xiaohongshu', coverAtMs: 2500 }), options)
    expect(result.status, JSON.stringify(result)).toBe('published')
    expect(state.clicks).toContain('打开编辑封面')
    expect(state.clicks).not.toContain('完成')
    expect(details.some(detail => detail.includes('沿用平台默认封面'))).toBe(true)
  })

  it('extractCoverFrame 按 coverAtMs 抽帧并校验输出非空', async () => {
    const videoPath = await tempVideo()
    const out = join(dirname(videoPath), 'cover.jpg')
    const calls: string[][] = []
    const ok = await extractCoverFrame(videoPath, 1250, out, {
      ffmpegPath: 'ffmpeg',
      run: async (_command, args) => { calls.push([...args]); await writeFile(out, 'fake-jpeg') },
    })
    expect(ok).toBe(out)
    expect(calls[0]).toContain('1.250')
    const missing = join(dirname(videoPath), 'cover-missing.jpg')
    expect(await extractCoverFrame(videoPath, 0, missing, {
      ffmpegPath: 'ffmpeg',
      run: async () => {},
    })).toBeUndefined()
  })
})
