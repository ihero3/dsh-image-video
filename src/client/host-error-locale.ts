/**
 * 宿主静态中文报错的「错误码 → 本地文案 key」映射。
 *
 * 与 `src/host/error-codes.ts` 的 `HOST_ERROR_MESSAGES` 一一对应；zh 文案逐字取自该表
 * （由 `tests/host-error-codes-parity.test.ts` 钉住不漂移），en 为可操作的英文提示。
 * 只做类型导入，保持独立 chunk 不拉入宿主代码。
 */
import type { HostErrorCode } from '../host/error-codes.ts'
import type { WorkbenchLocaleKey } from './locales.ts'

/** 宿主错误码 → 本地文案 key。 */
export const HOST_ERROR_LOCALE_KEYS = {
  HOST_NOT_SIGNED_IN_CLOUD_SKILLS: 'hostErrNotSignedInCloudSkills',
  HOST_NOT_SIGNED_IN_CLOUD_SYNC: 'hostErrNotSignedInCloudSync',
  HOST_NOT_SIGNED_IN_REVIEW: 'hostErrNotSignedInReview',
  HOST_NO_TEXT_MODEL_SERVICE: 'hostErrNoTextModelService',
  HOST_NO_TEXT_MODEL_SPLIT: 'hostErrNoTextModelSplit',
  HOST_SELECT_TEXT_MODEL: 'hostErrSelectTextModel',
  HOST_SCRIPT_OR_BRIEF_REQUIRED: 'hostErrScriptOrBriefRequired',
  HOST_GATEWAY_CREDENTIALS_UNAVAILABLE: 'hostErrGatewayCredentialsUnavailable',
  HOST_NO_TEXT_MODEL_FOR_SKILL: 'hostErrNoTextModelForSkill',
  HOST_CONFIGURE_TEXT_MODEL_STORYBOARD: 'hostErrConfigureTextModelStoryboard',
  HOST_SELECT_TEXT_MODEL_REWRITE: 'hostErrSelectTextModelRewrite',
  HOST_NO_MODEL_FOR_REVERSE: 'hostErrNoModelForReverse',
  HOST_SELECT_TEXT_MODEL_EXTRACT: 'hostErrSelectTextModelExtract',
  HOST_SELECT_TEXT_MODEL_AUTO: 'hostErrSelectTextModelAuto',
  HOST_SELECT_TEXT_MODEL_REFINE: 'hostErrSelectTextModelRefine',
  HOST_NO_TEXT_MODEL_REFINE: 'hostErrNoTextModelRefine',
  HOST_CONFIGURE_TEXT_MODEL_FRAMES: 'hostErrConfigureTextModelFrames',
  HOST_SCRIPT_OR_BRIEF_FOR_PLAN: 'hostErrScriptOrBriefForPlan',
  HOST_EPISODE_SAVE_FAILED: 'hostErrEpisodeSaveFailed',
  HOST_MODEL_NO_EPISODE_PLAN: 'hostErrModelNoEpisodePlan',
  HOST_TASK_NOT_FOUND: 'hostErrTaskNotFound',
  HOST_TASK_CANCELLED: 'hostErrTaskCancelled',
  HOST_MODEL_NO_STORYBOARD: 'hostErrModelNoStoryboard',
  HOST_MODEL_NO_SHOTS: 'hostErrModelNoShots',
  HOST_MODEL_NO_SHOT: 'hostErrModelNoShot',
  HOST_LOCAL_REPLAN_NEEDS_STORYBOARD: 'hostErrLocalReplanNeedsStoryboard',
  HOST_REVIEW_NO_PROXY_PATH: 'hostErrReviewNoProxyPath',
  HOST_REVIEW_NEEDS_VIDEO: 'hostErrReviewNeedsVideo',
  HOST_RENDER_NOT_REVIEW_PACKAGE: 'hostErrRenderNotReviewPackage',
  HOST_REVIEW_NO_FINISHED_PACKAGE: 'hostErrReviewNoFinishedPackage',
  HOST_REVIEW_NOTES_INVALID_JSON: 'hostErrReviewNotesInvalidJson',
  HOST_IMPORT_INVALID_JSON: 'hostErrImportInvalidJson',
  HOST_NO_SUBTITLE_TRACK: 'hostErrNoSubtitleTrack',
  HOST_SRT_NO_CUES: 'hostErrSrtNoCues',
  HOST_NO_STABLE_BEAT: 'hostErrNoStableBeat',
  HOST_CLOUD_MEDIA_OUTPUT_SCOPE: 'hostErrCloudMediaOutputScope',
  HOST_BACKGROUND_SCHEDULER_MISSING: 'hostErrBackgroundSchedulerMissing',
  HOST_GENERATION_CANCELLED: 'hostErrGenerationCancelled',
  HOST_GENERATION_NO_OUTPUT: 'hostErrGenerationNoOutput',
  HOST_GENERATION_ADAPTER_MISSING: 'hostErrGenerationAdapterMissing',
  HOST_CROP_NEEDS_REFERENCE: 'hostErrCropNeedsReference',
  HOST_SKILL_SUBMIT_NEEDS_TEAM: 'hostErrSkillSubmitNeedsTeam',
  HOST_SKILL_SUBMIT_EMPTY: 'hostErrSkillSubmitEmpty',
  HOST_SKILL_REVIEW_DECISION: 'hostErrSkillReviewDecision',
  HOST_SCRIPT_IMPORT_DOCX_EMPTY: 'hostErrScriptImportDocxEmpty',
  HOST_SCRIPT_IMPORT_PDF_NO_TEXT: 'hostErrScriptImportPdfNoText',
  HOST_SCRIPT_IMPORT_NO_TEXT: 'hostErrScriptImportNoText',
} as const satisfies Record<HostErrorCode, WorkbenchLocaleKey>

/** 认得的宿主错误码给文案 key；不认得返回 undefined，调用方回落原 message。 */
export function hostErrorKey(code: string | undefined): WorkbenchLocaleKey | undefined {
  if (code === undefined) return undefined
  const table: Record<string, WorkbenchLocaleKey> = HOST_ERROR_LOCALE_KEYS
  return table[code]
}
