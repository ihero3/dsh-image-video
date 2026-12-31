/** 一键发布宿主侧面向用户的文案（进度详情 / 停止原因 / 兜底提示）。默认中文，英文界面须传 locale='en'。 */
export type PublishCdpLocale = 'zh' | 'en'

export interface PublishCdpMessages {
  readonly stopLogin: string
  readonly stopVerify: string
  readonly noWebSocket: string
  readonly connectTimeout: string
  readonly connectFailed: string
  readonly cdpCallFailed: string
  readonly cdpTimeout: (method: string) => string
  readonly pageScriptError: (detail: string) => string
  readonly unreachable: (endpoint: string) => string
  readonly endpointHttp: (status: number) => string
  readonly noPage: (origin: string) => string
  readonly coverClearTimeout: string
  readonly coverUploadTimeout: string
  readonly unsupportedPlatform: (platform: string) => string
  readonly timeoutPublishedHint: string
  readonly timeoutUploadHint: string
  readonly xhsPublishHint: string
  readonly loginHint: string
  readonly xhsLoginHint: string
  readonly coverFallback: string
  readonly statementFallback: string
  readonly aborted: string
  readonly videoMissing: (path: string) => string
  readonly videoUnreadable: (path: string, message: string) => string
  readonly preparedCopy: string
  readonly connecting: (origin: string) => string
  readonly connected: (origin: string) => string
  readonly pageLoadTimeout: string
  readonly pageReloadTimeout: string
  readonly clickOpenUpload: (label: string) => string
  readonly openUploadMissingBtn: (label: string) => string
  readonly openUploadMissingEntry: (label: string) => string
  readonly openUploadDialogNoInput: string
  readonly openUploadWaitMissing: (selector: string) => string
  readonly submitFile: string
  readonly fileInputWaitMissing: (selector: string) => string
  readonly fileInputMissing: (selector: string) => string
  readonly submittedFile: string
  readonly waitUploadReady: string
  readonly waitUploadElapsed: (sec: number) => string
  readonly waitUploadTimeout: string
  readonly uploadConfirmed: (bySelector: boolean) => string
  readonly fillTitle: string
  readonly fillTitleFailed: (selector: string, visible: string) => string
  readonly titleFailed: string
  readonly fillDescription: string
  readonly fillDescriptionFailed: (selector: string, visible: string) => string
  readonly descriptionFailed: string
  readonly addTags: string
  readonly declaration: (field: string, option: string) => string
  readonly declarationFailed: (field: string, option: string) => string
  readonly uploadCoverFrame: string
  readonly coverFrameSet: string
  readonly coverFrameFallback: string
  readonly coverFrameDefault: string
  readonly choosingRecommendedCover: string
  readonly coverNoCandidate: string
  readonly recommendedCoverSet: string
  readonly prefillStopped: string
  readonly noAuthStopped: string
  readonly noPublishBtnStopped: string
  readonly wizardWait: (next: string, publish: string, step: number, processing: boolean) => string
  readonly wizardWaitTimeout: (next: string, publish: string, step: number, state: string, hint: string) => string
  readonly wizardRequiredSelected: string
  readonly wizardBtnChanged: (label: string, disabled: boolean) => string
  readonly wizardNextClicked: (label: string, step: number) => string
  readonly wizardStalled: (label: string) => string
  readonly publicSelected: string
  readonly clickPublish: (label: string) => string
  readonly waitPublishDisabled: (label: string) => string
  readonly waitPublishLoading: (label: string) => string
  readonly waitPublishMissing: (label: string) => string
  readonly publishStillDisabled: (label: string, hint: string) => string
  readonly publishUnavailable: (label: string, state: string) => string
  readonly publishCheckPage: (reason: string) => string
  readonly publishBtnChanged: (label: string, disabled: boolean) => string
  readonly publishClicked: (label: string) => string
  readonly publishRetry: (label: string) => string
  readonly publishNoEffect: (label: string) => string
  readonly publishNoEffectFallback: string
  readonly verifyRunning: string
  readonly formError: (detail: string) => string
  readonly formErrorCover: string
  readonly formErrorStatement: string
  readonly verifyTimeout: string
  readonly verifyUploadingTimeout: string
  readonly verifyUploadingFallback: string
  readonly verifiedWithUrl: (url: string) => string
  readonly verifiedNoUrl: string
  readonly pageDiagnosis: (diag: string) => string
  readonly fallbackByPlatform: Readonly<Record<string, string>>
}

const ZH: PublishCdpMessages = {
  stopLogin: '页面要求登录，请在专用 Edge 窗口登录后再试',
  stopVerify: '触发平台验证或风控（短信/滑块/upload 限流），请本人在专用 Edge 窗口完成后再试',
  noWebSocket: '当前 Node 不支持 WebSocket，无法直连 CDP',
  connectTimeout: '连接 CDP 超时',
  connectFailed: '连接 CDP 失败',
  cdpCallFailed: 'CDP 调用失败',
  cdpTimeout: method => `CDP ${method} 超时`,
  pageScriptError: detail => `页面脚本异常：${detail}`,
  unreachable: endpoint => `无法连接发布浏览器（${endpoint}）：请确认专用 Edge 已以 --remote-debugging-port=9223 启动`,
  endpointHttp: status => `CDP 端点返回 HTTP ${status}`,
  noPage: origin => `专用浏览器没有 ${origin} 页面，且无法自动打开创作页`,
  coverClearTimeout: '封面清空超时',
  coverUploadTimeout: '封面上传超时',
  unsupportedPlatform: platform => `不支持的平台：${platform}`,
  timeoutPublishedHint: '已点击发布但超时未读到成功提示；请到专用浏览器创作页或作品列表核对是否已发布，避免重复投稿。',
  timeoutUploadHint: '上传或平台后台处理超时，作品可能仍在上传/转码；请到专用浏览器创作页核对，如已上传请按就绪包手动填写并发布。',
  xhsPublishHint: '请到小红书创作页核对是否已发布，避免重复投稿。',
  loginHint: '页面需要本人登录或完成安全验证，请本人在专用浏览器完成后再试，或按就绪包手动发布。',
  xhsLoginHint: '页面需要本人登录或完成安全验证，请在小红书创作页完成后再试。',
  coverFallback: '投稿页要求先设置封面，已停在发布前；请在发布配置的「封面取帧」选一个时间点，或在创作页选择系统推荐封面或上传自制封面后再投稿。',
  statementFallback: '投稿页要求先选择「创作声明」（添加后不可再次编辑），已停在发布前；请在创作页本人确认后选择并投稿。',
  aborted: '用户已停止一键发布，已停在发布前',
  videoMissing: path => `成片文件不存在或不是文件：${path}`,
  videoUnreadable: (path, message) => `成片文件不存在或无法读取：${path}（${message}）`,
  preparedCopy: '已准备上传副本',
  connecting: origin => `连接 ${origin}`,
  connected: origin => `已连接 ${origin}`,
  pageLoadTimeout: '创作页加载超时',
  pageReloadTimeout: '创作页刷新超时',
  clickOpenUpload: label => `点击「${label}」`,
  openUploadMissingBtn: label => `未找到「${label}」按钮`,
  openUploadMissingEntry: label => `未找到「${label}」入口`,
  openUploadDialogNoInput: '上传对话框未出现视频文件输入，请先关闭已打开的详情窗口再试',
  openUploadWaitMissing: selector => `未等到视频上传控件：${selector}`,
  submitFile: '提交视频文件',
  fileInputWaitMissing: selector => `未等到上传控件：${selector}`,
  fileInputMissing: selector => `未找到上传控件：${selector}`,
  submittedFile: '已提交文件',
  waitUploadReady: '等待上传完成与表单就绪',
  waitUploadElapsed: sec => `等待平台上传与处理完成（已用 ${sec} 秒）`,
  waitUploadTimeout: '等待上传完成超时',
  uploadConfirmed: bySelector => bySelector ? '已确认表单字段就绪' : '已确认预览/上传完成',
  fillTitle: '回填标题并读回校验',
  fillTitleFailed: (selector, visible) => `未找到或无法回填标题字段：${selector}${visible === '' ? '' : `；当前可见字段：${visible}`}`,
  titleFailed: '标题字段定位或回填失败，请核对创作页/平台是否改版',
  fillDescription: '回填简介并读回校验',
  fillDescriptionFailed: (selector, visible) => `未找到或无法回填简介字段：${selector}${visible === '' ? '' : `；当前可见字段：${visible}`}`,
  descriptionFailed: '简介字段定位或回填失败，请核对创作页/平台是否改版',
  addTags: '添加话题',
  declaration: (field, option) => `选择${field}：${option}`,
  declarationFailed: (field, option) => `请添加${field}：未能自动选择「${option}」，已停在发布前，请在创作页本人确认后选择`,
  uploadCoverFrame: '按发布配置上传封面帧',
  coverFrameSet: '已按发布配置设置封面',
  coverFrameFallback: '配置封面未生效，尝试系统推荐封面',
  coverFrameDefault: '配置封面未生效，沿用平台默认封面',
  choosingRecommendedCover: '正在选择系统推荐封面',
  coverNoCandidate: '请先上传封面：未找到可用的系统推荐封面或选择未生效，请在发布配置的「封面取帧」选一个时间点后再试',
  recommendedCoverSet: '已选择系统推荐封面',
  prefillStopped: '已预填到发布前，请核对后手动发布',
  noAuthStopped: '未取得面板代点授权，已停在发布按钮前',
  noPublishBtnStopped: '未配置发布终态按钮，已停在发布前',
  wizardWait: (next, publish, step, processing) => `等待「${next}」或「${publish}」按钮（向导第 ${step} 步${processing ? '，平台处理中' : ''}）`,
  wizardWaitTimeout: (next, publish, step, state, hint) => `等待「${next}」或「${publish}」按钮超时（向导第 ${step} 步，状态 ${state}${hint === '' ? '' : `，提示：${hint}`}）`,
  wizardRequiredSelected: '已自动选择平台必填项',
  wizardBtnChanged: (label, disabled) => `「${label}」按钮在点击前变为${disabled ? '禁用' : '不可用'}`,
  wizardNextClicked: (label, step) => `已点击「${label}」，进入向导下一步（第 ${step} 步）`,
  wizardStalled: label => `已点击「${label}」但页面未推进，请核对检查项或按就绪包手动发布`,
  publicSelected: '已选择「公开」可见性',
  clickPublish: label => `点击「${label}」`,
  waitPublishDisabled: label => `等待「${label}」按钮解除禁用（文件上传/处理中）`,
  waitPublishLoading: label => `等待「${label}」按钮结束加载`,
  waitPublishMissing: label => `等待「${label}」按钮出现`,
  publishStillDisabled: (label, hint) => `「${label}」按钮仍为禁用${hint === '' ? '' : `（${hint}）`}`,
  publishUnavailable: (label, state) => `「${label}」按钮不可用（${state}）`,
  publishCheckPage: reason => `${reason}，请等待平台处理完成或到创作页核对`,
  publishBtnChanged: (label, disabled) => `「${label}」按钮在点击前变为${disabled ? '禁用' : '不可用'}`,
  publishClicked: label => `已点击「${label}」`,
  publishRetry: label => `点击「${label}」后页面无响应，尝试真实鼠标点击`,
  publishNoEffect: label => `已点击「${label}」但页面无上传或成功迹象，未确认发布；请检查封面/声明等必填项，或到创作页手动点击「${label}」`,
  publishNoEffectFallback: '一键发布未确认成功，请先到创作页核对是否已有投稿，避免重复投稿；如仍为草稿，请检查必填项后手动点击发布或重试。',
  verifyRunning: '核对发布结果与作品链接',
  formError: detail => `投稿页表单校验未通过：${detail}`,
  formErrorCover: '请先上传封面',
  formErrorStatement: '请添加创作声明',
  verifyTimeout: '点击发布后未读到成功提示或作品链接，请到创作页核对',
  verifyUploadingTimeout: '点击发布后作品仍在上传中，尚未读到发布成功提示',
  verifyUploadingFallback: '作品仍在上传或平台处理中，未确认发布成功；请到创作页核对上传是否完成，避免重复投稿。',
  verifiedWithUrl: url => `作品链接：${url}`,
  verifiedNoUrl: '已显示发布成功，作品链接待读回',
  pageDiagnosis: diag => `（当前页面：${diag}）`,
  fallbackByPlatform: {
    douyin: '抖音创作页需要人工核对，已停在发布前；请按就绪包「文案.txt」手动粘贴并发布。',
    channels: '视频号助手需要人工核对，已停在发布前；请打开创作页并按就绪包手动上传。',
    bilibili: 'B 站投稿页需要人工核对，已停在发布前；请按就绪包手动填写并投稿。',
    xiaohongshu: '小红书创作页需要人工核对，已停在发布前；请按就绪包手动填写并发布。',
    youtube: 'YouTube Studio 需要人工核对，已停在发布前；请按就绪包手动上传与发布。',
  },
}

const EN: PublishCdpMessages = {
  stopLogin: 'The page requires sign-in. Please sign in in the dedicated Edge window and try again.',
  stopVerify: 'Platform verification or rate limiting triggered (SMS / CAPTCHA / upload limit). Please complete it yourself in the dedicated Edge window and try again.',
  noWebSocket: 'WebSocket is unavailable in this Node runtime; cannot connect to CDP directly',
  connectTimeout: 'Timed out connecting to CDP',
  connectFailed: 'Failed to connect to CDP',
  cdpCallFailed: 'CDP call failed',
  cdpTimeout: method => `CDP ${method} timed out`,
  pageScriptError: detail => `Page script error: ${detail}`,
  unreachable: endpoint => `Cannot reach the publishing browser (${endpoint}): make sure dedicated Edge is running with --remote-debugging-port=9223`,
  endpointHttp: status => `CDP endpoint returned HTTP ${status}`,
  noPage: origin => `No ${origin} page in the dedicated browser, and the studio page could not be opened automatically`,
  coverClearTimeout: 'Timed out clearing the cover',
  coverUploadTimeout: 'Timed out uploading the cover',
  unsupportedPlatform: platform => `Unsupported platform: ${platform}`,
  timeoutPublishedHint: 'Publish was clicked but no success message was detected before timeout. Check the studio or your video list in the dedicated browser to avoid duplicate submissions.',
  timeoutUploadHint: 'Upload or platform processing timed out; the video may still be uploading or transcoding. Check the studio page; if it is already uploaded, fill in and publish using the ready package.',
  xhsPublishHint: 'Check the Xiaohongshu studio to see whether it was published and avoid duplicate submissions.',
  loginHint: 'The page requires sign-in or security verification. Complete it yourself in the dedicated browser, then retry or publish using the ready package.',
  xhsLoginHint: 'The page requires sign-in or security verification. Complete it in the Xiaohongshu studio and try again.',
  coverFallback: 'The studio requires a cover before publishing. Stopped before publishing; pick a timestamp under "Cover frame" in Publish setup, or select a recommended cover / upload your own on the studio page.',
  statementFallback: 'The studio requires a creation statement (cannot be edited after adding). Stopped before publishing; confirm and select it yourself on the studio page.',
  aborted: 'One-click publish stopped by user before publishing',
  videoMissing: path => `Video file is missing or not a file: ${path}`,
  videoUnreadable: (path, message) => `Video file is missing or unreadable: ${path} (${message})`,
  preparedCopy: 'Upload copy prepared',
  connecting: origin => `Connecting to ${origin}`,
  connected: origin => `Connected to ${origin}`,
  pageLoadTimeout: 'Timed out loading the studio page',
  pageReloadTimeout: 'Timed out refreshing the studio page',
  clickOpenUpload: label => `Clicking "${label}"`,
  openUploadMissingBtn: label => `"${label}" button not found`,
  openUploadMissingEntry: label => `"${label}" entry not found`,
  openUploadDialogNoInput: 'No video file input in the upload dialog; close any open detail window and try again',
  openUploadWaitMissing: selector => `Video upload input not found: ${selector}`,
  submitFile: 'Submitting video file',
  fileInputWaitMissing: selector => `Upload input not found: ${selector}`,
  fileInputMissing: selector => `Upload input not found: ${selector}`,
  submittedFile: 'File submitted',
  waitUploadReady: 'Waiting for upload and form to be ready',
  waitUploadElapsed: sec => `Waiting for platform upload and processing (${sec}s elapsed)`,
  waitUploadTimeout: 'Timed out waiting for upload to finish',
  uploadConfirmed: bySelector => bySelector ? 'Form fields ready' : 'Preview / upload confirmed',
  fillTitle: 'Filling title and verifying read-back',
  fillTitleFailed: (selector, visible) => `Title field not found or could not be filled: ${selector}${visible === '' ? '' : `; visible fields: ${visible}`}`,
  titleFailed: 'Could not locate or fill the title field; check the studio page for layout changes',
  fillDescription: 'Filling description and verifying read-back',
  fillDescriptionFailed: (selector, visible) => `Description field not found or could not be filled: ${selector}${visible === '' ? '' : `; visible fields: ${visible}`}`,
  descriptionFailed: 'Could not locate or fill the description field; check the studio page for layout changes',
  addTags: 'Adding tags',
  declaration: (field, option) => `Selecting ${field}: ${option}`,
  declarationFailed: (field, option) => `Please add ${field}: could not automatically select "${option}". Stopped before publishing; confirm and select it yourself on the studio page`,
  uploadCoverFrame: 'Uploading cover frame from publish settings',
  coverFrameSet: 'Cover set from publish settings',
  coverFrameFallback: 'Configured cover did not apply; trying a recommended cover',
  coverFrameDefault: 'Configured cover did not apply; keeping the platform default cover',
  choosingRecommendedCover: 'Selecting a recommended cover',
  coverNoCandidate: 'Please upload a cover: no recommended cover available or selection did not apply; pick a timestamp under "Cover frame" in Publish setup and try again',
  recommendedCoverSet: 'Recommended cover selected',
  prefillStopped: 'Prefilled before publishing; check the page and publish manually',
  noAuthStopped: 'Publishing authorization was not granted; stopped before the publish button',
  noPublishBtnStopped: 'No publish button configured; stopped before publishing',
  wizardWait: (next, publish, step, processing) => `Waiting for "${next}" or "${publish}" (wizard step ${step}${processing ? ', processing' : ''})`,
  wizardWaitTimeout: (next, publish, step, state, hint) => `Timed out waiting for "${next}" or "${publish}" (wizard step ${step}, state ${state}${hint === '' ? '' : `, hint: ${hint}`})`,
  wizardRequiredSelected: 'Required platform option selected automatically',
  wizardBtnChanged: (label, disabled) => `"${label}" became ${disabled ? 'disabled' : 'unavailable'} before clicking`,
  wizardNextClicked: (label, step) => `Clicked "${label}", advanced to wizard step ${step}`,
  wizardStalled: label => `Clicked "${label}" but the page did not advance; check the required items or publish using the ready package`,
  publicSelected: 'Selected "Public" visibility',
  clickPublish: label => `Clicking "${label}"`,
  waitPublishDisabled: label => `Waiting for "${label}" to become enabled (upload / processing)`,
  waitPublishLoading: label => `Waiting for "${label}" to finish loading`,
  waitPublishMissing: label => `Waiting for "${label}" to appear`,
  publishStillDisabled: (label, hint) => `"${label}" is still disabled${hint === '' ? '' : ` (${hint})`}`,
  publishUnavailable: (label, state) => `"${label}" is unavailable (${state})`,
  publishCheckPage: reason => `${reason}; wait for platform processing or check the studio page`,
  publishBtnChanged: (label, disabled) => `"${label}" became ${disabled ? 'disabled' : 'unavailable'} before clicking`,
  publishClicked: label => `Clicked "${label}"`,
  publishRetry: label => `No page response after clicking "${label}"; retrying with a real mouse click`,
  publishNoEffect: label => `Clicked "${label}" but no upload or success indication appeared; publishing is not confirmed. Check required fields such as cover/statement or click "${label}" manually in the studio`,
  publishNoEffectFallback: 'Publishing was not confirmed. Check the studio first to avoid duplicate submissions; if it is still a draft, review required fields and click Publish manually or retry.',
  verifyRunning: 'Verifying publish result and post link',
  formError: detail => `Studio form validation failed: ${detail}`,
  formErrorCover: 'a cover must be added first',
  formErrorStatement: 'a creation statement must be added first',
  verifyTimeout: 'No success message or post link detected after clicking publish; check the studio page',
  verifyUploadingTimeout: 'The video is still uploading after clicking publish; no success message was detected',
  verifyUploadingFallback: 'The video is still uploading or being processed; publishing is not confirmed. Check the studio page before retrying to avoid duplicate posts.',
  verifiedWithUrl: url => `Post link: ${url}`,
  verifiedNoUrl: 'Publish confirmed; post link not yet available',
  pageDiagnosis: diag => ` (current page: ${diag})`,
  fallbackByPlatform: {
    douyin: 'Douyin studio needs manual review. Stopped before publishing; paste the copy text from the ready package and publish manually.',
    channels: 'WeChat Channels studio needs manual review. Stopped before publishing; open the studio and upload using the ready package.',
    bilibili: 'Bilibili studio needs manual review. Stopped before publishing; fill in and submit manually using the ready package.',
    xiaohongshu: 'Xiaohongshu studio needs manual review. Stopped before publishing; fill in and submit manually using the ready package.',
    youtube: 'YouTube Studio needs manual review. Stopped before publishing; upload and publish manually using the ready package.',
  },
}

/** 一键发布宿主文案：默认中文，英文界面传 'en'。 */
export function cdpMessages(locale: PublishCdpLocale = 'zh'): PublishCdpMessages {
  return locale === 'en' ? EN : ZH
}
