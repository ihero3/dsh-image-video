/**
 * 宿主中文报错的「稳定错误码 → 中文原文」单一真源。
 *
 * 为什么需要这一层：宿主 `answer()` 的错误信封本来就有 `code` 字段，但绝大多数
 * `throw new Error('中文...')` 没带 code，统一落成 `workbench/failed`；EN 界面因此
 * 在出错时刻直接显示中文。参照 `auth.ts` 的 `AuthFailure(code, message)` 与
 * `ProjectCloudError.code` 的成熟做法：抛 `WorkbenchHostError(code)`，
 * **message 仍保留中文原文**（zh 用户零变化、既有宿主测试零回归），
 * code 随信封穿到浏览器，由 `src/client/host-error-locale.ts` 按语言换文案。
 *
 * 约束：
 * - 本表只收**静态、无动态插值**的用户可见错误；带路径 / 数字 / ID 插值的报错
 *   继续走普通 Error，避免字典丢信息或把常量写死在文案里。
 * - 每条 code 必须在客户端码表与 locales.ts 三处同步；
 *   `tests/host-error-codes-parity.test.ts` 逐字钉住 zh 文案与本表原文不漂移。
 */
export const HOST_ERROR_MESSAGES = {
  // 登录与模型前置
  HOST_NOT_SIGNED_IN_CLOUD_SKILLS: '还没登录 threevideo 网站：先登录再拉取云端技能库',
  HOST_NOT_SIGNED_IN_CLOUD_SYNC: '还没登录 threevideo 网站：先登录再同步云端项目',
  HOST_NOT_SIGNED_IN_REVIEW: '还没登录 threevideo 网站账号：审片要上传到主站，先在「登录」里登一次再上传',
  HOST_NO_TEXT_MODEL_SERVICE: '当前宿主未提供文本模型服务',
  HOST_NO_TEXT_MODEL_SPLIT: '当前宿主未提供文本模型服务，无法自动拆段',
  HOST_SELECT_TEXT_MODEL: '请先选择一个文本模型',
  HOST_SCRIPT_OR_BRIEF_REQUIRED: '请先写剧本，或写一句创意',
  HOST_GATEWAY_CREDENTIALS_UNAVAILABLE: '网关文本凭证不可用',
  HOST_NO_TEXT_MODEL_FOR_SKILL: '当前没有可用的文本模型，无法按技能改写提示词',
  HOST_CONFIGURE_TEXT_MODEL_STORYBOARD: '请先配置文本模型，再生成分镜表',
  HOST_SELECT_TEXT_MODEL_REWRITE: '请选择文本模型后再生成提示词',
  HOST_NO_MODEL_FOR_REVERSE: '深度逆向需要可用的文本模型：请先选择文本模型，或配置一个可用的文本模型服务',
  HOST_SELECT_TEXT_MODEL_EXTRACT: '请选择文本模型后再提取',
  HOST_SELECT_TEXT_MODEL_AUTO: '请选择文本模型后再自动生成角色 / 场景 / 道具',
  HOST_SELECT_TEXT_MODEL_REFINE: '局部重拆需要选择一个文本模型',
  HOST_NO_TEXT_MODEL_REFINE: '当前宿主未提供文本模型服务，无法局部重拆',
  HOST_CONFIGURE_TEXT_MODEL_FRAMES: '请先配置文本模型，再生成逐秒关键帧',

  // 剧本、分集与任务
  HOST_SCRIPT_OR_BRIEF_FOR_PLAN: '请先写剧本，或写一句创意让模型生成剧本',
  HOST_EPISODE_SAVE_FAILED: '本集落库失败',
  HOST_MODEL_NO_EPISODE_PLAN: '模型没有返回可用的分段分镜',
  HOST_TASK_NOT_FOUND: '任务不存在',
  HOST_TASK_CANCELLED: '任务已取消',
  HOST_MODEL_NO_STORYBOARD: '模型没有给出可用的分镜',
  HOST_MODEL_NO_SHOTS: '模型拆解没有产出分镜',
  HOST_MODEL_NO_SHOT: '模型没有给出可用的镜头',
  HOST_LOCAL_REPLAN_NEEDS_STORYBOARD: '局部重拆需要先有分镜表',

  // 审片包、渲染与导入
  HOST_REVIEW_NO_PROXY_PATH: '渲染任务没有产物路径：先重新导出审片包',
  HOST_REVIEW_NEEDS_VIDEO: '这条时间轴还没有画面片段，审片包无从生成：先铺画面再导出',
  HOST_RENDER_NOT_REVIEW_PACKAGE: '这条渲染不是审片包：先点「审片包」导出，再上传',
  HOST_REVIEW_NO_FINISHED_PACKAGE: '还没有导出完成的审片包：先点「审片包」导出，好了再上传',
  HOST_REVIEW_NOTES_INVALID_JSON: '评论文件不是合法 JSON',
  HOST_IMPORT_INVALID_JSON: '导入失败：文件不是合法的 JSON',

  // 字幕、节奏与素材边界
  HOST_NO_SUBTITLE_TRACK: '这条时间轴没有字幕轨（或指定的轨不是字幕轨）',
  HOST_SRT_NO_CUES: 'SRT 里没有解析出任何字幕：检查时间码格式（如 00:00:01,000 --> 00:00:02,500）',
  HOST_NO_STABLE_BEAT: '没听出稳定的节拍：换一段鼓点更清晰的 BGM 再试',
  HOST_CLOUD_MEDIA_OUTPUT_SCOPE: '只能上传 outputs 目录里的成片',
  HOST_BACKGROUND_SCHEDULER_MISSING: '当前宿主未装配后台任务调度器',

  // 生成、技能与剧本导入
  HOST_GENERATION_CANCELLED: '生成已取消',
  HOST_GENERATION_NO_OUTPUT: '生成工具没有返回产物路径',
  HOST_GENERATION_ADAPTER_MISSING: '生成能力未装配：此宿主没有注入图片生成适配器',
  HOST_CROP_NEEDS_REFERENCE: 'cropScene 需要至少一张场景/参考图：先给选中的场景资源挂参考图',
  HOST_SKILL_SUBMIT_NEEDS_TEAM: '投稿需要先选一个团队',
  HOST_SKILL_SUBMIT_EMPTY: '这份包里没有可投稿的条目',
  HOST_SKILL_REVIEW_DECISION: '审核决定只能是 approve 或 reject',
  HOST_SCRIPT_IMPORT_DOCX_EMPTY: '这个 docx 里没有可读的正文（可能已加密或不是 Word 文档）',
  HOST_SCRIPT_IMPORT_PDF_NO_TEXT: '这份 PDF 提取不到可读文字（可能是扫描件或使用了嵌入字体编码）：请改用 Word / txt，或先做文字识别',
  HOST_SCRIPT_IMPORT_NO_TEXT: '文件里没有可读的文字',
} as const

export type HostErrorCode = keyof typeof HOST_ERROR_MESSAGES

/** 宿主抛错带稳定 code，message 为中文原文（信封透出 code，UI 按语言翻译）。 */
export class WorkbenchHostError extends Error {
  constructor(readonly code: HostErrorCode) {
    super(HOST_ERROR_MESSAGES[code])
    this.name = 'WorkbenchHostError'
  }
}
