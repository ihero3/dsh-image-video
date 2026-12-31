/**
 * 一键发布：插件直连发布专用浏览器的 CDP（P2-5.7 / 2026-12-29 用户选定方案 C）。
 *
 * 边界说明：本模块绕过宿主 Agent 的 `mcp__chrome-devtools-mcp__*`，直接连接
 * `--remote-debugging-port=9223` 的专用 Edge（attach 仍按 Session 独占，必须复用同一个
 * user-data-dir 的登录态）。不读写账号凭据、不绕过验证码/滑块/短信验证，遇到任何风控
 * 立即停在发布前交用户本人处理；小红书恒 `prefill-only`，请在小红书后台点击发布。
 *
 * 配方选择器来源于 `docs/P2-5-平台DOM配方.md` 的五平台真机验证记录。
 * 无新增第三方依赖：只用 Node 内置 `fetch` / `WebSocket` / `fs/promises` / `child_process`。
 */
import { spawn } from 'node:child_process'
import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, extname } from 'node:path'
import { probeFfmpeg } from '../media/ffmpeg.ts'

/** 默认 CDP attach 端点（与 dev home cordis.patch.yml 的 endpoint 一致）。 */
export const DEFAULT_PUBLISH_CDP_ENDPOINT = 'http://127.0.0.1:9223'

export type CdpWebSocketLike = {
  readonly readyState: number
  send(data: string): void
  close(): void
  addEventListener(type: 'message', listener: (event: { readonly data: unknown }) => void): void
  addEventListener(type: 'open' | 'close' | 'error', listener: () => void): void
}

export interface PublishCdpOptions {
  readonly endpoint?: string
  readonly fetchImpl?: typeof fetch
  readonly webSocket?: new (url: string) => CdpWebSocketLike
  readonly timeoutMs?: number
  /** 单步轮询超时（上传/页面加载），默认 60s。 */
  readonly waitTimeoutMs?: number
  /** 注入时钟以便测试（毫秒）。 */
  readonly sleep?: (ms: number) => Promise<void>
  /** 阶段进度回调：面板进度条实时显示当前阶段与百分比。 */
  readonly onProgress?: (event: PublishCdpProgressEvent) => void
  /** 取消检测：返回 true 时在下一个安全点中止，且绝不点击发布终态按钮。 */
  readonly shouldAbort?: () => boolean
  /** ffmpeg 执行器（测试注入；默认用 Node child_process.spawn）。 */
  readonly runFfmpeg?: (command: string, args: readonly string[]) => Promise<void>
  /** 指定 ffmpeg 路径（默认 probeFfmpeg）。 */
  readonly ffmpegPath?: string
}

export type PublishCdpPhase =
  | 'prepare' | 'attach' | 'page' | 'open-upload' | 'upload' | 'upload-verify'
  | 'title' | 'description' | 'tags' | 'declaration' | 'publish' | 'verify' | 'cancel' | 'error'

export interface PublishCdpProgressEvent {
  readonly key: PublishCdpPhase
  readonly status: 'running' | 'ok' | 'skipped' | 'blocked'
  readonly percent: number
  readonly detail?: string
}

/** 各阶段起始/完成百分比：上传等待与回填是最耗时的两段，给足可见区间。 */
const PHASE_PERCENT: Readonly<Record<PublishCdpPhase, readonly [number, number]>> = {
  prepare: [0, 6],
  attach: [6, 12],
  page: [12, 18],
  'open-upload': [18, 22],
  upload: [22, 30],
  'upload-verify': [30, 46],
  title: [46, 62],
  description: [62, 76],
  tags: [76, 80],
  declaration: [80, 84],
  publish: [84, 90],
  verify: [90, 100],
  cancel: [90, 100],
  error: [90, 100],
}

export type PublishCdpStatus = 'published' | 'awaiting-user' | 'failed'

export interface OneClickPublishInput {
  readonly platform: string
  readonly videoPath: string
  readonly copy: {
    readonly title: string
    readonly description: string
    readonly tags: readonly string[]
  }
  /** 面板 `auto-publish` 授权 + 授权时间 + 未发过，三者同时满足才允许点终态。 */
  readonly allowPublish: boolean
  readonly authorizedAt?: string
  readonly coverAtMs?: number
  readonly plannedAt?: string
}

export interface OneClickStep {
  readonly key: string
  readonly status: 'ok' | 'skipped' | 'blocked'
  readonly detail?: string
}

export interface OneClickPublishResult {
  readonly status: PublishCdpStatus
  readonly platform: string
  readonly pageUrl?: string
  readonly postUrl?: string
  readonly fields?: Readonly<Record<string, string>>
  readonly steps: readonly OneClickStep[]
  readonly stopReason?: string
  readonly fallbackText?: string
}

export interface PublishCdpTarget {
  readonly id: string
  readonly type: string
  readonly title?: string
  readonly url: string
  readonly webSocketDebuggerUrl?: string
}

export class PublishCdpError extends Error {
  readonly code: 'UNREACHABLE' | 'NO_PAGE' | 'TIMEOUT' | 'SELECTOR' | 'STOP_SIGNAL' | 'ABORTED'
  constructor(code: PublishCdpError['code'], message: string) {
    super(message)
    this.name = 'PublishCdpError'
    this.code = code
  }
}

interface PlatformRecipe {
  readonly id: string
  readonly origin: string
  readonly studioUrl: string
  readonly assistPolicy: 'prefill-only' | 'confirm-to-publish'
  readonly fallbackText: string
  /** 上传前需先点击的按钮（YouTube 需先开模态框）。 */
  readonly openUploadText?: string
  /** 上传完成判据（页面可见文本正则，命中任一）。 */
  readonly uploadedText?: readonly string[]
  /** studioUrl 是否为精确入口（YouTube 根路径下 /video/.../edit 等草稿页需导航回首页）。 */
  readonly studioUrlExact?: boolean
  /** 上传后是否要求页面出现 video 元素或时长文本。 */
  readonly expectPreview?: boolean
  /** 上传完成判据：页面有常驻 video/预览元素时，以该表单字段出现作为真正就绪信号。 */
  readonly uploadDoneSelector?: string
  readonly fileSelector: string
  readonly titleSelector?: string
  readonly descriptionSelector?: string
  /** 标签输入方式：逐条回车（B 站 / 视频号话题）。 */
  readonly tagsSelector?: string
  readonly titleMax?: number
  readonly descriptionMax?: number
  readonly publishText?: string
  /** 多步投稿向导的「继续」按钮文案（YouTube 上传后需逐步走到最后的「发布」页）。 */
  readonly wizardNextText?: string
  /** 向导最多自动推进的步数，防止页面异常时无限点击。 */
  readonly wizardMaxSteps?: number
  /** 投稿前必填封面的推荐候选选择器（B 站封面为空会被「请先上传封面」拦截）。 */
  readonly autoCoverSelector?: string
  /** 封面已设置的判据选择器，用于跳过已选封面并确认自动选择生效。 */
  readonly coverReadySelector?: string
  /** 封面编辑器入口 / 上传控件 / 完成按钮：用于上传发布配置 coverAtMs 抽出的封面帧。 */
  readonly coverEditorOpenSelector?: string
  readonly coverEditorFileSelector?: string
  readonly coverEditorSubmitSelector?: string
  /** 向导每步点击「继续」前需自动勾选的必填单选（仅当存在且未选中时点击）。 */
  readonly wizardRequiredRadios?: readonly string[]
  /** 点击终态发布前需选中的可见性单选（YouTube 未选时按钮显示「保存」而非「发布」）。 */
  readonly publishVisibilityRadio?: string
  /** 投稿前必填下拉（B 站「创作声明」，添加后不可再次编辑，按用户确认项自动选择）。 */
  readonly requiredSelect?: {
    readonly fieldLabel: string
    readonly inputSelector: string
    readonly optionSelector: string
    readonly optionText: string
  }
  /** 终态按钮可点前页面必须出现的文案，避免向导前误命中同名按钮。 */
  readonly publishReadyText?: string
  /** 配置后 verify 只认这些明确成功文案，不再仅凭页面已有作品链接判成功。 */
  readonly verifySuccessText?: readonly string[]
  /** 标题清洗（视频号短标题对逗号报特殊字符校验）。 */
  readonly cleanTitle?: (title: string) => string
}

/** 视频号短标题：上传完成前后 Wujie 会重挂载表单，兼容 placeholder / data-placeholder 两种写法。 */
const CHANNELS_TITLE_SELECTOR = 'input[placeholder*="短标题"], input[placeholder*="填写标题"], input[data-placeholder*="短标题"], input[data-placeholder*="填写标题"]'

export const PLATFORM_CDP_RECIPES: Readonly<Record<string, PlatformRecipe>> = {
  douyin: {
    id: 'douyin',
    origin: 'creator.douyin.com',
    studioUrl: 'https://creator.douyin.com/creator-micro/content/upload',
    assistPolicy: 'confirm-to-publish',
    fallbackText: '抖音创作页需要人工核对，已停在发布前；请按就绪包「文案.txt」手动粘贴并发布。',
    uploadedText: ['上传成功', '视频素材已按原始分辨率上传'],
    expectPreview: true,
    fileSelector: 'input[type=file]',
    titleSelector: 'input.semi-input[placeholder*="填写作品标题"]',
    descriptionSelector: 'textarea[placeholder*="作品简介"], div[data-placeholder*="作品简介"]',
    titleMax: 30,
    publishText: '发布',
  },
  channels: {
    id: 'channels',
    origin: 'channels.weixin.qq.com',
    studioUrl: 'https://channels.weixin.qq.com/platform/post/create',
    assistPolicy: 'confirm-to-publish',
    fallbackText: '视频号助手需要人工核对，已停在发布前；请打开创作页并按就绪包手动上传。',
    // 实测页面常驻 4 个 shadow <video> 占位，不能只以 video 元素判定上传完成；
    // 短标题字段挂载才代表上传进入可编辑态（30s 高清片可能需 20-60s）。
    uploadDoneSelector: CHANNELS_TITLE_SELECTOR,
    expectPreview: true,
    fileSelector: 'input[type=file]',
    titleSelector: CHANNELS_TITLE_SELECTOR,
    // 2026-12-29 实测：视频号描述是 `<div contenteditable="" data-placeholder="添加描述" class="input-editor">`，
    // `contenteditable="true"` 匹配不到空属性；必须按 data-placeholder 或 contenteditable 属性匹配。
    descriptionSelector: 'div[contenteditable][data-placeholder*="描述"], textarea[placeholder*="描述"], div[contenteditable][data-placeholder*="添加描述"]',
    titleMax: 20,
    cleanTitle: title => title.replace(/[,，]/g, ' ').trim(),
    publishText: '发表',
  },
  bilibili: {
    id: 'bilibili',
    origin: 'member.bilibili.com',
    studioUrl: 'https://member.bilibili.com/platform/upload/video/frame',
    assistPolicy: 'confirm-to-publish',
    fallbackText: 'B 站投稿页需要人工核对，已停在发布前；请按就绪包手动填写并投稿。',
    uploadedText: ['上传完成', '上传成功', '视频已上传'],
    // 2026-12-31 实测：投稿页同时存在隐藏 `.bcc-upload-wrapper input[type=file]`（BccUpload）
    // 与微前端 `micro-app` 内可见的 `input[name=buploader]`（BUploader）；
    // findEl 偏好可见节点会选中后者，DOM.setFileInputFiles 后零上传请求、页面无反应并静默清空 files，
    // 导致长时间卡在「等待上传完成与表单就绪」。必须精确命中隐藏 BccUpload input 才能触发
    // `POST /upload/file` 并进入带「上传完成」的编辑器。
    fileSelector: '.bcc-upload-wrapper input[type=file][accept*=".mp4"]',
    titleSelector: 'input[placeholder*="标题"]',
    // 2026-12-29 实测：简介是 Quill 富文本 `<div class="ql-editor" contenteditable="true" data-placeholder="填写更全面的相关信息...">`，没有 textarea
    descriptionSelector: '.ql-editor[contenteditable="true"], div[contenteditable="true"][data-placeholder*="填写更全面"]',
    tagsSelector: 'input[placeholder*="标签"]',
    titleMax: 80,
    descriptionMax: 2000,
    publishText: '立即投稿',
    // 2026-12-31 实测：封面为必填项，未设置时点「立即投稿」只弹「请先上传封面」；
    // 优先按发布配置 coverAtMs 抽帧经「封面制作」编辑器上传，失败再退回系统推荐封面。
    autoCoverSelector: '.cover-ai .img-item-cover:not(.img-item-cover-selected)',
    coverReadySelector: '.cover-main .cover-img',
    coverEditorOpenSelector: '.cover-empty-pill',
    coverEditorFileSelector: '.cover-editor-panel-select .cover-upload input[type=file]',
    coverEditorSubmitSelector: '.cover-editor-button .submit',
    // 2026-12-31 实测：新增必填「创作声明」，未选时点「立即投稿」弹「请添加创作声明」；
    // 声明添加后不可再次编辑且会在播放时展示，默认按用户确认选「含AI生成内容」。
    requiredSelect: {
      fieldLabel: '创作声明',
      inputSelector: 'input.bcc-select-input-inner[placeholder*="创作声明"]',
      optionSelector: 'li.bcc-option',
      optionText: '含AI生成内容',
    },
  },
  xiaohongshu: {
    id: 'xiaohongshu',
    origin: 'creator.xiaohongshu.com',
    studioUrl: 'https://creator.xiaohongshu.com/publish/publish',
    assistPolicy: 'prefill-only',
    fallbackText: '已预填到发布前，请在小红书后台点击发布。',
    expectPreview: true,
    fileSelector: 'input.upload-input[type=file]',
    titleSelector: 'input[placeholder*="标题"]',
    descriptionSelector: '.ProseMirror, div[contenteditable="true"]',
    titleMax: 20,
  },
  youtube: {
    id: 'youtube',
    origin: 'studio.youtube.com',
    studioUrl: 'https://studio.youtube.com/',
    studioUrlExact: true,
    assistPolicy: 'confirm-to-publish',
    fallbackText: 'YouTube Studio 需要人工核对，已停在发布前；请按就绪包手动上传与发布。',
    openUploadText: '上传视频',
    // 2026-12-31 实测：长视频上传后先进入「详细信息」页（右上「已保存为私享视频」），
    // 处理耗时可达数分钟；以详情页标题字段出现或保存文案作为真正上传就绪信号，
    // 否则会把已上传成功的作品误判为「等待上传完成超时 / 未通过预填校验」。
    uploadDoneSelector: '#title-textarea #textbox',
    uploadedText: ['已保存为私享视频', '检查完毕'],
    // 2026-12-29 实测：列表页常驻 `input#file-loader[accept="image/jpeg,image/png"]` 是缩略图上传；
    // 点击「上传视频」后初始上传步骤才是 `input[type=file][name="Filedata"]`（无 accept 属性）。
    fileSelector: 'input[type=file][name="Filedata"], input[type=file][accept*="video"], input[type=file][accept*=".mp4"]',
    titleSelector: '#title-textarea #textbox',
    descriptionSelector: '#description-textarea #textbox',
    titleMax: 100,
    descriptionMax: 5000,
    publishText: '发布',
    // 2026-12-31 实测：上传回填后停在「详细信息」页，右下角是「继续」，
    // 需依次经过「视频元素」「检查」「公开范围」才出现终态「发布」按钮。
    wizardNextText: '继续',
    wizardMaxSteps: 4,
    // 「此视频是面向儿童的内容吗？（必填）」未选时点「继续」只会弹红框校验，页面不推进；
    // 选「不，内容不是面向儿童的」后才真正进入「视频元素」。
    wizardRequiredRadios: ['tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]'],
    // 公开范围页默认未选可见性时按钮是「保存」，选「公开」后才变为「发布」。
    publishVisibilityRadio: 'tp-yt-paper-radio-button[name="PUBLIC"]',
    publishReadyText: '保存或发布',
    // 草稿「详细信息」页就已显示 https://youtu.be/<id>，不能仅凭链接判发布成功；
    // 只有点击终态「发布」后出现明确成功文案才算真正发布。
    verifySuccessText: ['发布成功', '视频已发布', '发布完成', '已发布'],
  },
}

/** 页面内共享的查找 / 输入辅助脚本：支持穿透 open shadowRoot（微信视频号 Wujie）。 */
export const PAGE_HELPERS = `
const collectMatches = (selector, root, out) => {
  if (!root) return out;
  try { out.push(...root.querySelectorAll(selector)); } catch (_) {}
  for (const node of root.querySelectorAll('*')) {
    if (node.shadowRoot) collectMatches(selector, node.shadowRoot, out);
  }
  return out;
};
// 优先返回可见且仍挂在文档上的匹配项，避免 shadowRoot 重挂载时命中隐藏/游离的旧节点。
// visibleOnly=true 时绝不回退到隐藏节点（如 YouTube 残留的上一个上传对话框）；
// 默认仍允许隐藏节点，以便命中 B 站隐藏 BccUpload input。
const findEl = (selector, root = document, visibleOnly = false) => {
  const list = collectMatches(selector, root, []);
  return list.find((el) => el.isConnected && Boolean(el.offsetParent || el.getClientRects().length))
    ?? (visibleOnly ? null : (list.find((el) => el.isConnected) ?? list[0] ?? null));
};
// 视频号 Wujie 等微前端把整个子应用挂在 shadowRoot 内，按钮与提示文本都必须穿透读取。
// 同一文案常被多层容器包裹（视频号「发表」外层 popover wrp / span / button / loading__word
// 的 innerText 都等于「发表」），按文档顺序精确匹配会命中最外层容器，点击它不会触发
// button 上的 Vue click handler —— 必须先选真正的 button/[role=button]，回退时取最内层叶节点。
const findButton = (text) => {
  // 2026-12-31 实测：YouTube 频道信息中心的「上传视频」是纯图标按钮
  // ytcp-icon-button[id=upload-icon][role=button][aria-label=上传视频]，
  // 可见文本为空，只能靠 aria-label / title 识别；纯文本按钮优先取可见文本。
  const labelOf = (el) => (el.innerText || el.textContent || '').trim()
    || (el.getAttribute('aria-label') || el.getAttribute('title') || '').trim();
  const short = collectMatches('button, [role=button], span, div, a', document, [])
    .filter((el) => !el.shadowRoot && Boolean(el.offsetParent || el.getClientRects().length))
    .filter((el) => {
      const label = labelOf(el);
      return label.length > 0 && label.length <= 24;
    });
  const pick = (list) => list.find((el) => labelOf(el) === text)
    ?? list.find((el) => labelOf(el).includes(text))
    ?? null;
  const interactive = short.filter((el) => el.tagName === 'BUTTON' || el.getAttribute('role') === 'button');
  const hitButton = pick(interactive);
  if (hitButton) return hitButton;
  // 非按钮实现（如 B 站 span.submit-add）：排除包裹按钮的容器，倒序取最内层元素，
  // 避免命中「视频管理/发表动态」这类含关键词的外层容器或只点中 wrapper。
  const leaf = short.filter((el) => el.querySelector?.('button, [role=button]') === null
    && (el.shadowRoot === null || el.shadowRoot.querySelector('button, [role=button]') === null));
  return pick([...leaf].reverse());
};
// 视频号在文件上传/处理期间给按钮挂 weui-desktop-btn_disabled（disabled 属性仍为 false），
// 或 weui-desktop-btn_loading；只有同时脱离两者才真正可点。
const buttonState = (text) => {
  const b = findButton(text);
  if (!b) return 'missing';
  if (b.disabled || b.getAttribute('aria-disabled') === 'true' || (b.className || '').includes('disabled')) return 'disabled';
  if ((b.className || '').includes('loading') || b.querySelector?.('[class*="loading-icon"]')) return 'loading';
  return 'ready';
};
const visibleText = () => {
  const parts = [];
  const walk = (root) => {
    if (!root) return;
    const body = root.body ?? root.querySelector?.('body');
    if (body) parts.push(body.innerText || '');
    else parts.push([...root.children].map((el) => el.innerText || '').join('\\n'));
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(document);
  return parts.join('\\n');
};
const stopSignal = () => {
  const text = visibleText();
  const head = text.slice(0, 6000);
  if (/登录二维码|扫码登录|请登录|微信扫码/.test(head)) return '页面要求登录，请在专用 Edge 窗口登录后再试';
  if (/短信验证|验证码|滑块|安全验证|请完成短信验证|v_voucher|code:\\s*601|code:\\s*244001|上传视频过快|实名校验|风控/.test(head)) {
    return '触发平台验证或风控（短信/滑块/upload 限流），请本人在专用 Edge 窗口完成后再试';
  }
  return '';
};
`

function defaultSleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** 极简 CDP WebSocket 会话：按消息 id 关联请求与响应。 */
export class CdpSession {
  private readonly ws: CdpWebSocketLike
  private nextId = 1
  private readonly pending = new Map<number, { resolve: (value: Record<string, unknown>) => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout> }>()
  private readonly timeoutMs: number

  private constructor(ws: CdpWebSocketLike, timeoutMs: number) {
    this.ws = ws
    this.timeoutMs = timeoutMs
  }

  static async connect(wsUrl: string, options: { webSocket?: new (url: string) => CdpWebSocketLike, timeoutMs?: number } = {}): Promise<CdpSession> {
    const Ctor = options.webSocket ?? (globalThis.WebSocket as unknown as new (url: string) => CdpWebSocketLike)
    if (typeof Ctor !== 'function') throw new PublishCdpError('UNREACHABLE', '当前 Node 不支持 WebSocket，无法直连 CDP')
    const timeoutMs = options.timeoutMs ?? 10_000
    const ws = new Ctor(wsUrl)
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new PublishCdpError('UNREACHABLE', '连接 CDP 超时')) }, timeoutMs)
      ws.addEventListener('open', () => { clearTimeout(timer); resolve() })
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new PublishCdpError('UNREACHABLE', '连接 CDP 失败')) })
    })
    const session = new CdpSession(ws, timeoutMs)
    ws.addEventListener('message', event => {
      let message: { id?: number, result?: Record<string, unknown>, error?: { message?: string } }
      try {
        message = typeof event.data === 'string' ? JSON.parse(event.data) : JSON.parse(String(event.data))
      } catch { return }
      if (message.id === undefined) return
      const entry = session.pending.get(message.id)
      if (entry === undefined) return
      session.pending.delete(message.id)
      clearTimeout(entry.timer)
      if (message.error !== undefined) entry.reject(new Error(message.error.message ?? 'CDP 调用失败'))
      else entry.resolve(message.result ?? {})
    })
    return session
  }

  async send(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const id = this.nextId++
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new PublishCdpError('TIMEOUT', `CDP ${method} 超时`))
      }, this.timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      try { this.ws.send(JSON.stringify({ id, method, params })) } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  async evaluate<T>(expression: string): Promise<T> {
    const response = await this.send('Runtime.evaluate', {
      expression: `(() => { ${PAGE_HELPERS}; ${expression} })()`,
      returnByValue: true,
      awaitPromise: true,
    })
    // CDP 的 exceptionDetails 与 result 同级（不是 result.exceptionDetails）；
    // 读错层级会把 SyntaxError / Illegal invocation 静默吞成 undefined。
    const exception = (response.exceptionDetails
      ?? (response.result as Record<string, unknown> | undefined)?.exceptionDetails) as
      { text?: string, exception?: { description?: string } } | undefined
    if (exception !== undefined) {
      throw new Error(`页面脚本异常：${exception.exception?.description ?? exception.text ?? 'unknown'}`)
    }
    const result = response.result as { value?: T } | undefined
    return result?.value as T
  }

  close(): void { this.ws.close() }
}

/** 探测 CDP 端点是否可达，并列出可 attach 的页面。 */
export async function listPublishCdpTargets(options: PublishCdpOptions = {}): Promise<PublishCdpTarget[]> {
  const endpoint = (options.endpoint ?? DEFAULT_PUBLISH_CDP_ENDPOINT).replace(/\/$/, '')
  const fetchImpl = options.fetchImpl ?? fetch
  let response: Response
  try {
    response = await fetchImpl(`${endpoint}/json/list`)
  } catch {
    throw new PublishCdpError('UNREACHABLE', `无法连接发布浏览器（${endpoint}）：请确认专用 Edge 已以 --remote-debugging-port=9223 启动`)
  }
  if (!response.ok) throw new PublishCdpError('UNREACHABLE', `CDP 端点返回 HTTP ${response.status}`)
  const raw: unknown = await response.json()
  if (!Array.isArray(raw)) return []
  return raw.filter((entry): entry is PublishCdpTarget =>
    entry !== null && typeof entry === 'object' && typeof (entry as PublishCdpTarget).url === 'string'
    && typeof (entry as PublishCdpTarget).id === 'string')
}

/** 找到平台已打开的创作页，或让 CDP 打开一个新标签页。 */
async function connectRecipePage(recipe: PlatformRecipe, options: PublishCdpOptions): Promise<{ session: CdpSession, url: string, wsUrl: string }> {
  const endpoint = (options.endpoint ?? DEFAULT_PUBLISH_CDP_ENDPOINT).replace(/\/$/, '')
  const fetchImpl = options.fetchImpl ?? fetch
  const targets = await listPublishCdpTargets(options)
  let target = targets.find(entry => entry.type === 'page' && entry.url.includes(recipe.origin)
    && entry.webSocketDebuggerUrl !== undefined)
  if (target === undefined) {
    let created: PublishCdpTarget | undefined
    try {
      const response = await fetchImpl(`${endpoint}/json/new?${encodeURIComponent(recipe.studioUrl)}`, { method: 'PUT' })
      if (response.ok) created = await response.json() as PublishCdpTarget
    } catch { /* 下方统一报错 */ }
    if (created?.webSocketDebuggerUrl === undefined || created === undefined) {
      throw new PublishCdpError('NO_PAGE', `专用浏览器没有 ${recipe.origin} 页面，且无法自动打开创作页`)
    }
    target = created
  }
  const wsUrl = target.webSocketDebuggerUrl!
  const session = await CdpSession.connect(wsUrl, { webSocket: options.webSocket, timeoutMs: options.timeoutMs })
  return { session, url: target.url, wsUrl }
}

async function waitUntil(
  check: () => Promise<boolean>,
  timeoutMs: number,
  sleep: (ms: number) => Promise<void>,
  failMessage: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return
    await sleep(400)
  }
  throw new PublishCdpError('TIMEOUT', failMessage)
}

/** 命中登录/验证码/风控信号立即抛出，由 runOneClickPublish 归类为 awaiting-user。 */
async function checkStopOrThrow(session: CdpSession): Promise<void> {
  const signal = await session.evaluate<string>('return stopSignal()')
  if (signal !== '') throw new PublishCdpError('STOP_SIGNAL', signal)
}

/** 上传完成后表单字段可能异步挂载，先轮询等待，避免把「还没渲染出来」误判为「平台改版」。 */
async function waitForField(
  session: CdpSession,
  selector: string,
  attempts: number,
  sleep: (ms: number) => Promise<void>,
): Promise<boolean> {
  for (let i = 0; i < attempts; i += 1) {
    await checkStopOrThrow(session)
    if (await session.evaluate<boolean>(`return Boolean(findEl(${JSON.stringify(selector)}));`)) return true
    await sleep(400)
  }
  return false
}

/**
 * 轮询「写入 + 读回校验」直到稳定成功：上传过程中 Wujie 表单可能多次重挂载，
 * 单纯先等字段出现再写一次，会遇到「等到旧节点、写入时已卸载」的竞态。
 */
async function fillField(
  session: CdpSession,
  selector: string,
  value: string,
  attempts: number,
  sleep: (ms: number) => Promise<void>,
): Promise<string | undefined> {
  const check = value.slice(0, 12)
  for (let i = 0; i < attempts; i += 1) {
    await checkStopOrThrow(session)
    if (await setValue(session, selector, value)) {
      const readBack = await readValue(session, selector)
      if (readBack.includes(check)) return readBack
    }
    await sleep(400)
  }
  return undefined
}

/** 字段确实找不到时，附上当前可见表单字段摘要，方便定位平台改版。 */
async function describeVisibleFields(session: CdpSession): Promise<string> {
  try {
    return await session.evaluate<string>(`
      const out = [];
      const walk = (root) => {
        if (!root) return;
        for (const el of root.querySelectorAll('*')) {
          const tag = el.tagName.toLowerCase();
          if (tag === 'input' || tag === 'textarea' || el.hasAttribute('contenteditable')) {
            const visible = Boolean(el.offsetParent || el.getClientRects().length);
            const attr = el.hasAttribute('placeholder') ? 'placeholder' : 'data-placeholder';
            const ph = el.getAttribute(attr) || '';
            if (visible && ph) out.push(tag + '[' + attr + '="' + ph + '"]');
          }
          if (el.shadowRoot) walk(el.shadowRoot);
        }
      };
      walk(document);
      return out.slice(0, 8).join(', ');
    `)
  } catch { return '' }
}

const defaultFfmpegRun: NonNullable<PublishCdpOptions['runFfmpeg']> = (command, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, [...args], { stdio: 'ignore' })
    child.on('error', reject)
    child.on('close', code => {
      if (code === 0) resolve()
      else reject(new Error(`${command} exit code ${String(code)}`))
    })
  })

/** 按发布配置的 coverAtMs 从成片抽一帧 JPEG；失败返回 undefined，由调用方回退系统推荐封面。 */
export async function extractCoverFrame(
  videoPath: string,
  atMs: number,
  destPath: string,
  options: { ffmpegPath?: string, run?: NonNullable<PublishCdpOptions['runFfmpeg']> } = {},
): Promise<string | undefined> {
  const ffmpegPath = options.ffmpegPath ?? (await probeFfmpeg()).path
  if (ffmpegPath === undefined) return undefined
  const run = options.run ?? defaultFfmpegRun
  try {
    await run(ffmpegPath, [
      '-hide_banner', '-loglevel', 'error', '-ss', (Math.max(0, atMs) / 1000).toFixed(3),
      '-i', videoPath, '-frames:v', '1', '-q:v', '2', '-y', destPath,
    ])
    return (await stat(destPath)).size > 0 ? destPath : undefined
  } catch {
    return undefined
  }
}

/** 取隐藏 file input 的 CDP objectId，供 DOM.setFileInputFiles 使用。 */
async function fileInputObjectId(session: CdpSession, selector: string): Promise<string | undefined> {
  const raw = await session.send('Runtime.evaluate', {
    expression: `(() => { ${PAGE_HELPERS}; return findEl(${JSON.stringify(selector)}); })()`,
    returnByValue: false,
  })
  return (raw.result as { objectId?: string } | undefined)?.objectId
}

/**
 * 通过 B 站「封面制作」编辑器上传发布配置指定的封面帧。
 *
 * 2026-12-31 真机事件链：`DOM.setFileInputFiles` 写入 `.cover-editor-panel-select
 * .cover-upload input[type=file]` **不会**派发 change，必须手动 dispatch；随后
 * `bcc-upload.onFileSelected → verifyAndLoadCoverFile → handleUploadChange` 把 blobUrl
 * 写入编辑器（此时 DOM 无 blob 字符串，画布由 canvas 绘制），点「完成」才真正
 * `POST /x/vu/web/cover/up` 并回填 `.cover-main .cover-img`。
 */
async function uploadCoverViaEditor(
  session: CdpSession,
  recipe: PlatformRecipe,
  coverPath: string,
  sleep: (ms: number) => Promise<void>,
  checkStop: () => Promise<void>,
): Promise<boolean> {
  const openSel = recipe.coverEditorOpenSelector
  const fileSel = recipe.coverEditorFileSelector
  const submitSel = recipe.coverEditorSubmitSelector
  if (openSel === undefined || fileSel === undefined || submitSel === undefined) return false
  try {
    // 已有封面时先删除，保证以发布配置为准而不是沿用上一轮草稿封面
    const hadCover = await session.evaluate<boolean>(`return Boolean(findEl('.cover-main .cover-img'));`)
    if (hadCover) {
      await session.evaluate(`const b = findEl('.cover-delete-btn'); if (b) b.click(); return Boolean(b);`)
      await waitUntil(
        () => session.evaluate<boolean>(`return Boolean(findEl(${JSON.stringify(openSel)}));`),
        4000, sleep, '封面清空超时',
      )
    }
    await checkStop()
    const opened = await session.evaluate<boolean>(
      `const b = findEl(${JSON.stringify(openSel)}); if (!b) return false; b.click(); return true;`,
    )
    if (!opened) return false
    if (!await waitForField(session, fileSel, Math.ceil(10_000 / 400), sleep)) return false
    await checkStop()
    const objectId = await fileInputObjectId(session, fileSel)
    if (objectId === undefined) return false
    await session.send('DOM.setFileInputFiles', { files: [coverPath], objectId })
    await session.evaluate<boolean>(`
      const el = findEl(${JSON.stringify(fileSel)});
      if (!el) return false;
      const E = el.ownerDocument?.defaultView?.Event || Event;
      el.dispatchEvent(new E('change', { bubbles: true }));
      return true;
    `)
    // verifyAndLoadCoverFile 是本地 blob 读取与 canvas 预览，留 600ms 再点「完成」
    await sleep(600)
    await checkStop()
    const submitted = await session.evaluate<boolean>(`
      const b = findEl(${JSON.stringify(submitSel)}, document, true);
      if (!b || String(b.className || '').includes('submit-disabled')) return false;
      b.click(); return true;
    `)
    if (!submitted) return false
    await waitUntil(
      async () => {
        await checkStop()
        return await session.evaluate<boolean>(
          `return !findEl('.cover-editor-panel') && Boolean(findEl('.cover-main .cover-img'));`,
        )
      },
      30_000, sleep, '封面上传超时',
    )
    return true
  } catch {
    return false
  }
}

/** 选择必填下拉项（B 站创作声明）：先读当前值，已吻合则跳过；否则必要时展开下拉，再点可见选项并读回确认。 */
async function selectRequiredOption(
  session: CdpSession,
  spec: NonNullable<PlatformRecipe['requiredSelect']>,
  sleep: (ms: number) => Promise<void>,
  checkStop: () => Promise<void>,
): Promise<boolean> {
  const inputSel = JSON.stringify(spec.inputSelector)
  const optionSel = JSON.stringify(spec.optionSelector)
  const target = JSON.stringify(spec.optionText)
  for (let i = 0; i < 25; i += 1) {
    await checkStop()
    const outcome = await session.evaluate<{ found: boolean, value: string, clicked: boolean }>(`
      const inp = findEl(${inputSel}, document, true);
      if (!inp) return { found: false, value: '', clicked: false };
      const value = String(inp.value || '');
      if (value === ${target}) return { found: true, value, clicked: true };
      const option = collectMatches(${optionSel}, document, [])
        .find((el) => el.isConnected && Boolean(el.offsetParent || el.getClientRects().length)
          && (el.innerText || el.textContent || '').trim() === ${target});
      if (option && typeof option.click === 'function') {
        option.click();
        return { found: true, value, clicked: true };
      }
      // 下拉未展开时点输入框触发 Vue 渲染选项
      if (typeof inp.click === 'function') inp.click();
      return { found: true, value, clicked: false };
    `)
    if (!outcome.found) {
      await sleep(400)
      continue
    }
    if (outcome.clicked) {
      for (let j = 0; j < 10; j += 1) {
        await sleep(200)
        const value = await session.evaluate<string>(
          `const inp = findEl(${inputSel}, document, true); return inp ? String(inp.value || '') : '';`,
        )
        if (value === spec.optionText) return true
      }
    } else {
      await sleep(300)
    }
  }
  return false
}

/**
 * 执行一键发布。返回结构化结果，绝不抛出用户不可读的底层异常。
 * 任何风控/登录/验证码信号都立即停在当前步骤并返回 `awaiting-user`。
 */
export async function runOneClickPublish(
  input: OneClickPublishInput,
  options: PublishCdpOptions = {},
): Promise<OneClickPublishResult> {
  const recipe = PLATFORM_CDP_RECIPES[input.platform]
  const steps: OneClickStep[] = []
  const fields: Record<string, string> = {}
  const rawSleep = options.sleep ?? defaultSleep
  const waitTimeoutMs = options.waitTimeoutMs ?? 60_000
  // 长时间视频的平台转码可超过 60s（实测 10 分钟 YouTube 视频仍在后台处理）；
  // 默认上传等待给到 180s，调用方显式传 waitTimeoutMs 时以调用方为准。
  const uploadWaitMs = options.waitTimeoutMs ?? 180_000
  const base: OneClickPublishResult = { status: 'failed', platform: input.platform, steps }
  if (recipe === undefined) return { ...base, stopReason: `不支持的平台：${input.platform}` }
  /** 按实际失败原因给提示，不把上传超时猜成风控/短信验证或预填校验失败。 */
  const fallbackFor = (reason: string | undefined): string => {
    if (reason !== undefined && /超时/.test(reason)) {
      const hint = /点击发布后|作品链接/.test(reason)
        ? '已点击发布但超时未读到成功提示；请到专用浏览器创作页或作品列表核对是否已发布，避免重复投稿。'
        : '上传或平台后台处理超时，作品可能仍在上传/转码；请到专用浏览器创作页核对，如已上传请按就绪包手动填写并发布。'
      return recipe.assistPolicy === 'prefill-only' ? `${hint}请在小红书后台点击发布。` : hint
    }
    if (reason !== undefined && /登录|验证|风控|短信|滑块/.test(reason)) {
      return recipe.assistPolicy === 'prefill-only'
        ? '页面需要本人登录或完成安全验证，请在小红书后台完成后点击发布。'
        : '页面需要本人登录或完成安全验证，请本人在专用浏览器完成后再试，或按就绪包手动发布。'
    }
    if (reason !== undefined && /请先上传封面|请上传封面|选择封面/.test(reason)) {
      return '投稿页要求先设置封面，已停在发布前；请在创作页选择系统推荐封面或上传自制封面后再投稿。'
    }
    if (reason !== undefined && /请添加创作声明|创作声明/.test(reason)) {
      return '投稿页要求先选择「创作声明」（添加后不可再次编辑），已停在发布前；请在创作页本人确认后选择并投稿。'
    }
    return recipe.fallbackText
  }
  const stopAt = (partial: { stopReason: string, pageUrl?: string, fields?: Record<string, string> }): OneClickPublishResult => ({
    ...base,
    status: 'awaiting-user',
    stopReason: partial.stopReason,
    ...partial.pageUrl === undefined ? {} : { pageUrl: partial.pageUrl },
    ...partial.fields === undefined ? {} : { fields: partial.fields },
    fallbackText: fallbackFor(partial.stopReason),
  })

  let currentPercent = 0
  const emit = (key: PublishCdpPhase, status: PublishCdpProgressEvent['status'], detail?: string): void => {
    currentPercent = PHASE_PERCENT[key][status === 'running' ? 0 : 1]
    options.onProgress?.({ key, status, percent: currentPercent, ...detail === undefined ? {} : { detail } })
  }
  const emitStep = (key: PublishCdpPhase, status: 'ok' | 'skipped' | 'blocked', detail?: string): void => {
    steps.push({ key, status, ...detail === undefined ? {} : { detail } })
    emit(key, status, detail)
  }
  const assertNotAborted = (): void => {
    if (options.shouldAbort?.() === true) {
      throw new PublishCdpError('ABORTED', '用户已停止一键发布，已停在发布前')
    }
  }
  // 拆成 ≤200ms 的短睡眠，停止请求发出后最多 200ms 即退出等待，不点终态按钮
  const sleep = async (ms: number): Promise<void> => {
    assertNotAborted()
    let left = ms
    while (left > 0) {
      const chunk = Math.min(left, 200)
      await rawSleep(chunk)
      assertNotAborted()
      left -= chunk
    }
  }
  emit('prepare', 'running')

  // 授权门禁：面板授权时间 + allowPublish（前端已确保「未发过」与二次确认）。
  const mayClickPublish = recipe.assistPolicy === 'confirm-to-publish'
    && input.allowPublish && typeof input.authorizedAt === 'string' && input.authorizedAt.trim() !== ''

  // 复制视频到系统临时目录并使用 ASCII 文件名，规避中文/特殊字符与路径长度问题。
  let tempDir: string | undefined
  let uploadPath = input.videoPath
  try {
    const source = await stat(input.videoPath)
    if (!source.isFile()) return { ...base, stopReason: `成片文件不存在或不是文件：${input.videoPath}` }
    tempDir = await mkdtemp(join(tmpdir(), 'dsh-publish-'))
    uploadPath = join(tempDir, `video${extname(input.videoPath) || '.mp4'}`)
    await copyFile(input.videoPath, uploadPath)
    emitStep('prepare', 'ok', '已准备上传副本')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ...base, stopReason: `成片文件不存在或无法读取：${input.videoPath}（${message}）` }
  }

  // 按发布配置的封面取帧时间点从成片抽帧；抽不到就以 undefined 走平台推荐封面兜底
  let coverPath: string | undefined
  if (tempDir !== undefined && typeof input.coverAtMs === 'number'
    && Number.isFinite(input.coverAtMs) && input.coverAtMs >= 0
    && recipe.coverEditorFileSelector !== undefined) {
    const candidate = join(tempDir, 'cover.jpg')
    coverPath = await extractCoverFrame(uploadPath, input.coverAtMs, candidate, {
      ffmpegPath: options.ffmpegPath,
      run: options.runFfmpeg,
    })
  }

  let session: CdpSession | undefined
  try {
    emit('attach', 'running', `连接 ${recipe.origin}`)
    const connected = await connectRecipePage(recipe, options)
    session = connected.session
    let pageUrl = connected.url
    emitStep('attach', 'ok', `已连接 ${recipe.origin}`)

    // 若尚未在创作页则导航过去：只匹配 origin 会停在「视频管理/作品列表」等页，
    // 那里没有 input[type=file]，上传步骤会误报「平台改版」。
    if (!pageUrl.startsWith(recipe.studioUrl)
      || (recipe.studioUrlExact === true && pageUrl !== recipe.studioUrl)) {
      await session.send('Page.navigate', { url: recipe.studioUrl })
      // SPA 导航（如视频号从作品列表切到创作页）不会重新触发 readyState=complete，
      // 以目标 URL 到达为准；具体控件由后续 waitForField 轮询等待。
      await waitUntil(
        async () => {
          await checkStopOrThrow(session!)
          const href = await session!.evaluate<string>('return location.href')
          return href.startsWith(recipe.studioUrl)
        },
        waitTimeoutMs, sleep, '创作页加载超时',
      )
      pageUrl = recipe.studioUrl
    }
    if (recipe.studioUrlExact === true) {
      // YouTube 关闭上传对话框后仍残留隐藏 ytcp-uploads-dialog DOM（含不可见的 #title-textarea），
      // 会让隐藏旧字段误判上传就绪并导致新上传打不开；强制刷新拿到干净创作页。
      await session.send('Page.reload', { ignoreCache: false })
      await waitUntil(
        async () => {
          await checkStopOrThrow(session!)
          const href = await session!.evaluate<string>('return location.href')
          return href.startsWith(recipe.studioUrl)
        },
        waitTimeoutMs, sleep, '创作页刷新超时',
      )
      await sleep(600)
    }
    await checkStopOrThrow(session)
    emitStep('page', 'ok', pageUrl)

    // YouTube：先点「上传视频」打开模态框
    if (recipe.openUploadText !== undefined) {
      emit('open-upload', 'running', `点击「${recipe.openUploadText}」`)
      // SPA 导航后 URL 先到、入口按钮后渲染；上一轮遗留的对话框也会遮挡首页入口。
      // 轮询等待入口出现，若只有「关闭」则先关闭残留对话框再继续等。
      const clickExpr = (label: string): string =>
        `const b = findButton(${JSON.stringify(label)}); if (!b) return false; b.click(); return true;`
      let clicked = false
      for (let i = 0; i < 30; i += 1) {
        await checkStopOrThrow(session)
        clicked = await session.evaluate<boolean>(clickExpr(recipe.openUploadText))
        if (clicked) break
        if (await session.evaluate<boolean>(`return Boolean(findButton('关闭'));`)) {
          await session.evaluate<boolean>(clickExpr('关闭'))
          await sleep(600)
        } else {
          await sleep(400)
        }
      }
      if (!clicked) {
        emitStep('open-upload', 'blocked', `未找到「${recipe.openUploadText}」按钮`)
        return stopAt({ pageUrl, stopReason: `未找到「${recipe.openUploadText}」入口` })
      }
      await sleep(600)
      // 上传对话框/文件输入异步渲染；若仍停在已上传的「详细信息」页则明确提示而不误传缩略图
      if (!await waitForField(session, recipe.fileSelector, 15, sleep)) {
        emitStep('open-upload', 'blocked', `未等到视频上传控件：${recipe.fileSelector}`)
        return stopAt({ pageUrl, stopReason: '上传对话框未出现视频文件输入，请先关闭已打开的详情窗口再试' })
      }
    }

    // 上传文件：Runtime.evaluate 用 returnByValue=false 取 input 的 objectId，再调 DOM.setFileInputFiles
    emit('upload', 'running', '提交视频文件')
    // Wujie/SPA 导航后上传控件随微前端异步挂载，先轮询等到再取 objectId
    if (!await waitForField(session, recipe.fileSelector, Math.ceil(waitTimeoutMs / 400), sleep)) {
      emitStep('upload', 'blocked', `未等到上传控件：${recipe.fileSelector}`)
      return stopAt({ pageUrl, fields, stopReason: `未等到上传控件（${recipe.fileSelector}），请确认创作页已打开` })
    }
    const raw = await session.send('Runtime.evaluate', {
      expression: `(() => { ${PAGE_HELPERS}; return findEl(${JSON.stringify(recipe.fileSelector)}); })()`,
      returnByValue: false,
    })
    const fileNode = (raw.result as { objectId?: string } | undefined)?.objectId
    if (fileNode === undefined) {
      emitStep('upload', 'blocked', `未找到上传控件：${recipe.fileSelector}`)
      return stopAt({ pageUrl, stopReason: `未找到上传控件（${recipe.fileSelector}），平台可能改版` })
    }
    assertNotAborted()
    await session.send('DOM.setFileInputFiles', { files: [uploadPath], objectId: fileNode })
    emitStep('upload', 'ok', '已提交文件')

    // 等待上传完成 + 实时监听风控信号；长视频处理期间按秒更新进度详情
    const uploadStart = Date.now()
    let lastReportSec = -1
    emit('upload-verify', 'running', '等待上传完成与表单就绪')
    await waitUntil(
      async () => {
        await checkStopOrThrow(session!)
        const elapsedSec = Math.floor((Date.now() - uploadStart) / 1000)
        if (elapsedSec >= 5 && elapsedSec !== lastReportSec && elapsedSec % 5 === 0) {
          lastReportSec = elapsedSec
          emit('upload-verify', 'running', `等待平台上传与处理完成（已用 ${elapsedSec} 秒）`)
        }
        const text = await session!.evaluate<string>('return visibleText()')
        const byText = (recipe.uploadedText ?? []).some(word => text.includes(word))
        const byDoneSelector = recipe.uploadDoneSelector === undefined ? false
          : await session!.evaluate<boolean>(`return Boolean(findEl(${JSON.stringify(recipe.uploadDoneSelector)}, document, true));`)
        const byPreview = recipe.uploadDoneSelector !== undefined ? byDoneSelector
          : recipe.expectPreview === true
            ? await session!.evaluate<boolean>('return Boolean(findEl("video", document, true)) || /\\d+:\\d{2}/.test(visibleText())')
            : false
        return byText || byPreview
      },
      uploadWaitMs, sleep, '等待上传完成超时',
    )
    emitStep('upload-verify', 'ok', recipe.uploadDoneSelector === undefined ? '已确认预览/上传完成' : '已确认表单字段就绪')

    const title = recipe.cleanTitle !== undefined ? recipe.cleanTitle(input.copy.title) : input.copy.title
    const description = input.copy.description
    const titleValue = recipe.titleMax === undefined ? title : title.slice(0, recipe.titleMax)
    const descValue = recipe.descriptionMax === undefined ? description : description.slice(0, recipe.descriptionMax)

    // 表单随上传进度异步挂载/重挂载，等待窗口 15-120s，每 400ms 重试写入并读回
    const fieldAttempts = Math.ceil(Math.max(15_000, Math.min(uploadWaitMs, 120_000)) / 400)
    if (recipe.titleSelector !== undefined) {
      emit('title', 'running', '回填标题并读回校验')
      const readBack = await fillField(session, recipe.titleSelector, titleValue, fieldAttempts, sleep)
      if (readBack === undefined) {
        const visible = await describeVisibleFields(session)
        emitStep('title', 'blocked', `未找到或无法回填标题字段：${recipe.titleSelector}${visible === '' ? '' : `；当前可见字段：${visible}`}`)
        return stopAt({ pageUrl, fields, stopReason: '标题字段定位或回填失败，请核对创作页/平台是否改版' })
      }
      fields.title = readBack
      emitStep('title', 'ok', readBack)
    }
    if (recipe.descriptionSelector !== undefined && descValue !== '') {
      emit('description', 'running', '回填简介并读回校验')
      const readBack = await fillField(session, recipe.descriptionSelector, descValue, fieldAttempts, sleep)
      if (readBack === undefined) {
        const visible = await describeVisibleFields(session)
        emitStep('description', 'blocked', `未找到或无法回填简介字段：${recipe.descriptionSelector}${visible === '' ? '' : `；当前可见字段：${visible}`}`)
        return stopAt({ pageUrl, fields, stopReason: '简介字段定位或回填失败，请核对创作页/平台是否改版' })
      }
      fields.description = readBack
      emitStep('description', 'ok', readBack.slice(0, 80))
    }
    if (recipe.tagsSelector !== undefined && input.copy.tags.length > 0) {
      emit('tags', 'running', '添加话题')
      for (const tag of input.copy.tags) {
        assertNotAborted()
        await setValue(session, recipe.tagsSelector, tag)
        await session.evaluate(`const el = findEl(${JSON.stringify(recipe.tagsSelector)}); if (el) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return Boolean(el);`)
      }
      emitStep('tags', 'ok', input.copy.tags.join(' / '))
      fields.tags = input.copy.tags.join(',')
    }

    // B 站必填「创作声明」：未选时点「立即投稿」只弹「请添加创作声明」；
    // 声明添加后不可再次编辑，按用户确认的默认项选择并读回，失败则停在发布前交本人选择。
    if (recipe.requiredSelect !== undefined) {
      emit('declaration', 'running', `选择${recipe.requiredSelect.fieldLabel}：${recipe.requiredSelect.optionText}`)
      const selected = await selectRequiredOption(
        session, recipe.requiredSelect, sleep, () => checkStopOrThrow(session!),
      )
      if (!selected) {
        const reason = `请添加${recipe.requiredSelect.fieldLabel}：未能自动选择「${recipe.requiredSelect.optionText}」，已停在发布前，请在创作页本人确认后选择`
        emitStep('declaration', 'blocked', reason)
        return stopAt({ pageUrl, fields, stopReason: reason })
      }
      fields[recipe.requiredSelect.fieldLabel] = recipe.requiredSelect.optionText
      emitStep('declaration', 'ok', recipe.requiredSelect.optionText)
    }

    // B 站封面为必填项：未设置时点「立即投稿」只会弹「请先上传封面」。
    // 优先按发布配置 coverAtMs 抽帧，走「封面制作」编辑器上传；失败再退回
    // 系统推荐封面里按亮度挑最亮的一张（排除黑帧），确认落到主封面槽后再继续。
    if (recipe.autoCoverSelector !== undefined) {
      let coverReady = recipe.coverReadySelector === undefined ? false
        : await session.evaluate<boolean>(`return Boolean(findEl(${JSON.stringify(recipe.coverReadySelector)}));`)
      if (coverPath !== undefined && recipe.coverEditorFileSelector !== undefined) {
        emit('publish', 'running', '按发布配置上传封面帧')
        const uploaded = await uploadCoverViaEditor(session, recipe, coverPath, sleep, () => checkStopOrThrow(session!))
        if (uploaded) {
          coverReady = true
          emit('publish', 'running', '已按发布配置设置封面')
        } else {
          emit('publish', 'running', '配置封面未生效，尝试系统推荐封面')
        }
      }
      if (!coverReady) {
        emit('publish', 'running', '正在选择系统推荐封面')
        const bestIndex = await session.evaluate<number>(`
          const items = collectMatches(${JSON.stringify(recipe.autoCoverSelector)}, document, []);
          return (async () => {
            let best = -1, bestLum = -1;
            for (let i = 0; i < items.length; i += 1) {
              const m = String(items[i].style?.background || '').match(/url\\("?([^")]+)"?\\)/);
              let lum = 0;
              if (m?.[1]) {
                try {
                  const blob = await (await fetch(m[1])).blob();
                  const bmp = await createImageBitmap(blob);
                  const c = document.createElement('canvas'); c.width = 16; c.height = 16;
                  const ctx = c.getContext('2d'); ctx?.drawImage(bmp, 0, 0, 16, 16);
                  const d = ctx?.getImageData(0, 0, 16, 16).data;
                  if (d) {
                    let sum = 0;
                    for (let j = 0; j < d.length; j += 4) sum += (d[j] + d[j + 1] + d[j + 2]) / 3;
                    lum = sum / (d.length / 4);
                  }
                } catch (_) { lum = 0; }
              }
              if (lum > bestLum) { bestLum = lum; best = i; }
            }
            return best;
          })();
        `)
        const clicked = bestIndex >= 0 ? await session.evaluate<boolean>(`
          const items = collectMatches(${JSON.stringify(recipe.autoCoverSelector)}, document, []);
          const el = items[${bestIndex}];
          if (!el || typeof el.click !== 'function') return false;
          el.click(); return true;
        `) : false
        coverReady = clicked
        if (clicked && recipe.coverReadySelector !== undefined) {
          for (let i = 0; i < 25; i += 1) {
            await checkStopOrThrow(session)
            coverReady = await session.evaluate<boolean>(`return Boolean(findEl(${JSON.stringify(recipe.coverReadySelector)}));`)
            if (coverReady) break
            await sleep(400)
          }
        }
        if (!coverReady) {
          const reason = '请先上传封面：未找到可用的系统推荐封面或选择未生效'
          emitStep('publish', 'blocked', reason)
          return stopAt({ pageUrl, fields, stopReason: reason })
        }
        emit('publish', 'running', '已选择系统推荐封面')
      }
    }

    await checkStopOrThrow(session)

    if (!mayClickPublish || recipe.publishText === undefined) {
      const reason = recipe.assistPolicy === 'prefill-only'
        ? '已预填到发布前，请在小红书后台点击发布'
        : !input.allowPublish || typeof input.authorizedAt !== 'string' || input.authorizedAt.trim() === ''
          ? '未取得面板代点授权，已停在发布按钮前'
          : '未配置发布终态按钮，已停在发布前'
      emitStep('publish', 'skipped', reason)
      return stopAt({ pageUrl, fields, stopReason: reason })
    }

    // 视频号在视频 CDN 上传/处理未结束时给按钮挂 weui-desktop-btn_loading 或
    // weui-desktop-btn_disabled（后者 disabled 属性仍为 false，popover 提示
    // 「文件上传中，请等待完成后再发表。」），此时点击不会发起 post_create；
    // 必须等按钮真正脱离 loading/disabled 再点，且点击瞬间再复核一次。
    const buttonHintExpr = (label: string): string =>
      `const btn = collectMatches('button', document, []).find((el) => (el.innerText || el.textContent || '').trim() === ${JSON.stringify(label)});`
      + ` const wrp = btn?.closest('.weui-desktop-popover__wrp');`
      + ` const tips = collectMatches('.weui-desktop-popover__desc', wrp ?? document, [])`
      + `   .map((el) => (el.textContent || '').trim())`
      + `   .filter((t) => /上传|等待|请|不可|无法|失败|限制|稍后/.test(t));`
      + ` return tips[0] || '';`
    // 30s 高清片上传 + CDN 处理可超过 60s，默认按钮等待给足 120s，每轮短睡可随时停止
    const buttonWaitMs = options.waitTimeoutMs === undefined ? 120_000 : Math.max(waitTimeoutMs, 10_000)
    /** 仅当单选存在且未选中时点击，返回 'clicked' | 'checked' | 'missing'。 */
    const ensureRadio = async (selector: string): Promise<string> => session!.evaluate<string>(
      `const el = findEl(${JSON.stringify(selector)}); if (!el) return 'missing';`
      + ` if (el.getAttribute('aria-checked') === 'true') return 'checked';`
      + ` el.click(); return 'clicked';`,
    )
    /** 终态按钮就绪判定：部分平台（YouTube）向导前也有隐藏同名按钮，需页面进入终态步骤才算。 */
    const publishReady = async (): Promise<boolean> => {
      if (recipe.publishReadyText !== undefined) {
        const text = await session!.evaluate<string>('return visibleText()')
        if (!text.includes(recipe.publishReadyText)) return false
      }
      return await session!.evaluate<string>(`return buttonState(${JSON.stringify(recipe.publishText!)})`) === 'ready'
    }

    // YouTube Studio 上传并完成回填后停在多步向导的「详细信息」页，右下角只有「继续」，
    // 需依次走完「视频元素」「检查」「公开范围」才出现终态「发布」按钮；
    // 每步都复核按钮状态并实时上报进度，连续两步无页面变化则停下交用户核对。
    if (recipe.wizardNextText !== undefined) {
      const nextText = recipe.wizardNextText
      const maxSteps = recipe.wizardMaxSteps ?? 4
      let stalled = 0
      for (let step = 0; step < maxSteps; step += 1) {
        await checkStopOrThrow(session)
        if (await publishReady()) break
        let nextState = 'missing'
        for (let i = 0; i < Math.ceil(buttonWaitMs / 400); i += 1) {
          await checkStopOrThrow(session)
          nextState = await session.evaluate<string>(`return buttonState(${JSON.stringify(nextText)});`)
          if (nextState === 'ready') break
          if (await publishReady()) { nextState = 'missing'; break }
          emit('publish', 'running', `等待「${nextText}」或「${recipe.publishText}」按钮（向导第 ${step + 1} 步${nextState === 'disabled' ? '，平台处理中' : ''}）`)
          await sleep(400)
        }
        if (nextState !== 'ready') {
          if (await publishReady()) break
          const hint = (await session.evaluate<string>(buttonHintExpr(nextText)).catch(() => '')) ?? ''
          const reason = `等待「${nextText}」或「${recipe.publishText}」按钮超时（向导第 ${step + 1} 步，状态 ${nextState}${hint === '' ? '' : `，提示：${hint}`}）`
          emitStep('publish', 'blocked', reason)
          return stopAt({ pageUrl, fields, stopReason: `${reason}，请到创作页核对` })
        }
        // YouTube「面向儿童」等平台必填项不勾时点「继续」只弹校验红框、页面不推进
        for (const required of recipe.wizardRequiredRadios ?? []) {
          const radioState = await ensureRadio(required)
          if (radioState === 'clicked') {
            emit('publish', 'running', '已自动选择平台必填项')
            await sleep(300)
          }
        }
        const before = await session.evaluate<string>('return visibleText()')
        const advanced = await session.evaluate<string>(
          `if (buttonState(${JSON.stringify(nextText)}) !== 'ready') return 'disabled';`
          + ` const b = findButton(${JSON.stringify(nextText)}); b.click(); return 'ok';`,
        )
        if (advanced !== 'ok') {
          const detail = `「${nextText}」按钮在点击前变为${advanced === 'disabled' ? '禁用' : '不可用'}`
          emitStep('publish', 'blocked', detail)
          return stopAt({ pageUrl, fields, stopReason: `${detail}，请到创作页核对` })
        }
        emit('publish', 'running', `已点击「${nextText}」，进入向导下一步（第 ${step + 1} 步）`)
        await sleep(600)
        await checkStopOrThrow(session)
        const after = await session.evaluate<string>('return visibleText()')
        stalled = after === before ? stalled + 1 : 0
        if (stalled >= 2) {
          const reason = `已点击「${nextText}」但页面未推进，请核对检查项或按就绪包手动发布`
          emitStep('publish', 'blocked', reason)
          return stopAt({ pageUrl, fields, stopReason: reason })
        }
      }
    }

    // 终态「公开范围」页默认未选可见性时按钮仍是「保存」，选「公开」后才出现「发布」
    if (recipe.publishVisibilityRadio !== undefined) {
      const radioState = await ensureRadio(recipe.publishVisibilityRadio)
      if (radioState === 'clicked') {
        emit('publish', 'running', '已选择「公开」可见性')
        await sleep(300)
      }
    }

    emit('publish', 'running', `点击「${recipe.publishText}」`)
    assertNotAborted()
    let btnState = 'missing'
    for (let i = 0; i < Math.ceil(buttonWaitMs / 400); i += 1) {
      await checkStopOrThrow(session)
      btnState = await session.evaluate<string>(`return buttonState(${JSON.stringify(recipe.publishText!)});`)
      const readyTextOk = recipe.publishReadyText === undefined
        || (await session.evaluate<string>('return visibleText()')).includes(recipe.publishReadyText)
      if (btnState === 'ready' && readyTextOk) break
      emit('publish', 'running', btnState === 'disabled'
        ? `等待「${recipe.publishText}」按钮解除禁用（文件上传/处理中）`
        : btnState === 'loading'
          ? `等待「${recipe.publishText}」按钮结束加载`
          : `等待「${recipe.publishText}」按钮出现`)
      await sleep(400)
    }
    if (btnState !== 'ready') {
      const hint = (await session.evaluate<string>(buttonHintExpr(recipe.publishText!)).catch(() => '')) ?? ''
      const reason = btnState === 'disabled'
        ? `「${recipe.publishText}」按钮仍为禁用${hint === '' ? '' : `（${hint}）`}`
        : `「${recipe.publishText}」按钮不可用（${btnState}）`
      emitStep('publish', 'blocked', reason)
      return stopAt({ pageUrl, fields, stopReason: `${reason}，请等待平台处理完成或到创作页核对` })
    }
    const clicked = await session.evaluate<string>(
      `if (buttonState(${JSON.stringify(recipe.publishText!)}) !== 'ready') return 'disabled';`
      + ` const b = findButton(${JSON.stringify(recipe.publishText!)}); b.click(); return 'ok';`,
    )
    if (clicked !== 'ok') {
      const detail = `「${recipe.publishText}」按钮在点击前变为${clicked === 'disabled' ? '禁用' : '不可用'}`
      emitStep('publish', 'blocked', detail)
      return stopAt({ pageUrl, fields, stopReason: `${detail}，请到创作页核对` })
    }
    emitStep('publish', 'ok', `已点击「${recipe.publishText}」`)

    // 等待发布结果或作品链接；命中风控立即停
    emit('verify', 'running', '核对发布结果与作品链接')
    await waitUntil(
      async () => {
        await checkStopOrThrow(session!)
        const text = await session!.evaluate<string>('return visibleText()')
        const href = await session!.evaluate<string>('return location.href')
        // 视频号「已发表」toast 可能出现在页面文本末尾，不能只截前 3000 字
        if (recipe.verifySuccessText !== undefined) {
          if (recipe.verifySuccessText.some(word => text.includes(word))) return true
        } else {
          if (/发布成功|发布完成|投稿成功|发表成功|已发布|已发表|审核中/.test(text)) return true
          // 视频号发表成功后直接跳到作品列表页，未出现「发表成功」文案；
          // 列表非空（不再显示「你还没有发表过视频」）即代表作品已入账。
          if (recipe.id === 'channels' && /\/platform\/post\/(list|detail)/.test(href)
            && !text.includes('你还没有发表过视频')) return true
        }
        // 投稿页表单校验（如 B 站「请先上传封面」「请添加创作声明」）会阻止真正投稿，立即按真实原因停下，不空等超时
        const formError = text.match(/请先上传封面|请上传封面|请先选择封面|请选择封面|请添加封面|请添加创作声明|请选择创作声明/)
        if (formError !== null) {
          throw new PublishCdpError('STOP_SIGNAL', `投稿页表单校验未通过：${formError[0]}`)
        }
        // 配了严格成功文案的平台（如 YouTube 草稿页已有 youtu.be 链接）不凭作品链接判成功
        if (recipe.verifySuccessText !== undefined) return false
        const post = await readPostUrl(session!)
        return post !== ''
      },
      60_000, sleep, '点击发布后未读到成功提示或作品链接，请到创作页核对',
    )
    const postUrl = await readPostUrl(session)
    const finalUrl = await session.evaluate<string>('return location.href')
    emitStep('verify', 'ok', postUrl === '' ? '已显示发布成功，作品链接待读回' : `作品链接：${postUrl}`)
    return {
      status: 'published', platform: input.platform, pageUrl: finalUrl,
      ...postUrl === '' ? {} : { postUrl }, fields, steps,
    }
  } catch (error) {
    let message = error instanceof Error ? error.message : String(error)
    const code = error instanceof PublishCdpError ? error.code : 'SELECTOR'
    // 超时统一附当前页面诊断，区分「上传/转码中」与「已点击发布待核对」，避免误判
    if (code === 'TIMEOUT' && session !== undefined) {
      const diag = await session.evaluate<string>(
        `return location.href + ' | ' + visibleText().replace(/\\s+/g, ' ').slice(0, 240);`,
      ).catch(() => '')
      if (typeof diag === 'string' && diag !== '' && diag !== 'null') message = `${message}（当前页面：${diag}）`
    }
    if (code === 'ABORTED') {
      steps.push({ key: 'cancel', status: 'blocked', detail: message })
      options.onProgress?.({ key: 'cancel', status: 'blocked', percent: currentPercent, detail: message })
      return {
        ...base, status: 'awaiting-user', fields, stopReason: message,
        fallbackText: fallbackFor(message),
      }
    }
    emitStep('error', 'blocked', message)
    const softStop = code === 'STOP_SIGNAL' || code === 'TIMEOUT'
    return {
      ...base,
      status: softStop ? 'awaiting-user' : 'failed',
      fields,
      stopReason: message,
      fallbackText: fallbackFor(message),
    }
  } finally {
    session?.close()
    if (tempDir !== undefined) await rm(tempDir, { recursive: true, force: true }).catch(() => {})
  }
}

/** 展开前由调用方在页面作用域声明 `el`；不得重复声明，否则整段脚本会 SyntaxError。 */
function setValueScript(value: string): string {
  return `
    const v = ${JSON.stringify(value)};
    // Wujie/iframe 子应用的元素属于另一个 document realm，setter 与事件构造器都取自元素自身 realm。
    const doc = el.ownerDocument || document;
    const win = doc.defaultView || window;
    const EventCtor = win.Event || Event;
    if (el.isContentEditable) {
      el.focus();
      // 只选中当前可编辑元素的内容（视频号描述 input-editor 位于 Wujie shadowRoot 内）
      const range = doc.createRange();
      range.selectNodeContents(el);
      const selection = win.getSelection?.();
      selection?.removeAllRanges();
      selection?.addRange(range);
      doc.execCommand?.('insertText', false, v);
      // execCommand 在部分内嵌微前端里静默失败，读回为空时兜底直接写文本并冒泡 input
      if (String(el.innerText ?? '').trim() === '' && v !== '') {
        el.textContent = v;
        el.dispatchEvent(new EventCtor('input', { bubbles: true, composed: true }));
      }
    } else {
      const proto = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      setter?.call(el, v);
      el.dispatchEvent(new EventCtor('input', { bubbles: true, composed: true }));
      el.dispatchEvent(new EventCtor('change', { bubbles: true, composed: true }));
    }
  `
}

async function setValue(session: CdpSession, selector: string, value: string): Promise<boolean> {
  return await session.evaluate<boolean>(
    `const el = findEl(${JSON.stringify(selector)}, document, true); if (!el) return false; ${setValueScript(value)} return true;`,
  )
}

async function readValue(session: CdpSession, selector: string): Promise<string> {
  return await session.evaluate<string>(
    `const el = findEl(${JSON.stringify(selector)}, document, true); return el ? String(el.value ?? el.innerText ?? '') : '';`,
  )
}

async function readPostUrl(session: CdpSession): Promise<string> {
  return await session.evaluate<string>(`
    const href = location.href;
    if (/\\/video\\/BV|\\/video\\/\\d+|watch\\?v=|youtu\\.be\\//.test(href)) return href;
    const text = visibleText();
    const urls = text.match(/https?:\\/\\/[^\\s"'<>]+/g) || [];
    const hit = urls.find((u) => /(bilibili\\.com\\/video\\/|youtube\\.com\\/watch\\?v=|youtu\\.be\\/|douyin\\.com\\/video\\/|xiaohongshu\\.com\\/explore\\/)/.test(u));
    return hit || '';
  `)
}
