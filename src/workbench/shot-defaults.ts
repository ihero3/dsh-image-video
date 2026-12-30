/**
 * 分镜默认值的单一真源：宿主落库、客户端新建分镜、打开分镜时的兜底共用。
 *
 * 只做确定性规则，不调模型、不生成图片。手改过的逐秒帧（manualEdited）
 * 与用户已有的 refs 永远不被覆盖；没有任何变化时返回原对象（幂等，避免无谓落库）。
 */
import type { SegmentRef, ShotFrame, ShotRecord, StoryboardRecord } from './episodes.ts'
import type { ResourceKind, ResourceRecord } from './records.ts'
import { autoLinkResourceRefs, type SegmentEntityHints } from './auto-link.ts'
import { fallbackFramePrompts } from './frame-prompt.ts'
import { composeFinalPrompt, GENERATED_FINAL_PROMPT_LABELS } from './episodes.ts'

/** 从镜头提示词里取出用于匹配资源名的文本。 */
export function shotDefaultText(shot: Pick<ShotRecord, 'imagePrompt' | 'videoPrompt'>): string {
  return `${shot.imagePrompt} ${shot.videoPrompt}`
}

/** 按资源种类把 refs 转成资产名，供逐秒帧的 assets 字段使用。 */
function assetNames(
  refs: readonly SegmentRef[],
  resources: readonly ResourceRecord[],
  kinds: readonly ResourceKind[],
): string[] {
  return refs
    .filter(ref => ref.kind === 'resource')
    .map(ref => resources.find(resource => resource.id === ref.id))
    .filter((resource): resource is ResourceRecord => resource !== undefined && kinds.includes(resource.kind))
    .map(resource => resource.name)
}

/** 逐秒帧拆分/补帧时带上的资产名（与宿主落库口径一致）。 */
export function frameAssets(refs: readonly SegmentRef[], resources: readonly ResourceRecord[]) {
  return {
    roles: assetNames(refs, resources, ['role']),
    scenes: assetNames(refs, resources, ['scene']),
    props: assetNames(refs, resources, ['costume', 'prop', 'brand', 'style']),
    trajectories: assetNames(refs, resources, ['motion-track']),
  }
}

/**
 * 新建分镜时预填：无歧义资源引用 + 规则逐秒帧。
 * 同名冲突不自动挑，留用户手选；没有画面提示词时不硬编帧。
 */
export function prepareShotDefaults(
  text: string,
  resources: readonly ResourceRecord[],
  durationSec: number,
  structured?: Pick<ShotRecord, 'shotSize' | 'lighting' | 'camera' | 'dialogue' | 'sound'>,
  hints?: SegmentEntityHints,
): { refs: SegmentRef[]; frames: ShotFrame[] } {
  const refs = autoLinkResourceRefs(text, resources, [], hints)
  const rule = fallbackFramePrompts({
    durationSec,
    imagePrompt: text,
    ...structured === undefined ? {} : {
      shotSize: structured.shotSize, lighting: structured.lighting, camera: structured.camera,
      dialogue: structured.dialogue, sound: structured.sound,
    },
    assets: frameAssets(refs, resources),
  }, '生成分镜时默认按规则拆分逐秒提示词')
  return { refs, frames: [...rule.frames] }
}

/**
 * 给已有镜头补默认值：追加无歧义引用、补齐缺失的逐秒帧。
 * 用于客户端三条新建分镜路径（生成分镜脚本 / 规则分段 / 手动加镜头）。
 */
export function fillShotDefaults(
  shot: ShotRecord,
  resources: readonly ResourceRecord[],
  hints?: SegmentEntityHints,
): ShotRecord {
  const text = shotDefaultText(shot)
  const addedRefs = autoLinkResourceRefs(text, resources, shot.refs, hints)
  const refs = addedRefs.length === 0 ? shot.refs : [...shot.refs, ...addedRefs]
  const defaults = prepareShotDefaults(text, resources, shot.durationSec, shot)
  const needFrames = (shot.frames === undefined || shot.frames.length === 0) && defaults.frames.length > 0
  if (refs === shot.refs && !needFrames) return shot
  const next: ShotRecord = {
    ...shot,
    refs,
    ...needFrames ? { frames: [...defaults.frames] } : {},
  }
  return needFrames ? { ...next, framesSource: 'rule' } : next
}

/**
 * 时长变化后把逐秒帧收进新范围。
 *
 * 逐秒帧的 `second` 必须落在 `1..durationSec`，而改时长（段内重均分、手填单镜秒数）会让原本
 * 合法的帧越界，宿主 `normalizeShotFrames` 会直接拒收，用户看到的是「保存失败」。这里丢掉
 * 超出新时长的秒并同步重算最终提示词；不擅自补帧——补全由用户显式生成。
 */
export function resizeShotFrames(shot: ShotRecord): ShotRecord {
  const frames = shot.frames
  if (frames === undefined || frames.length === 0) return shot
  const kept = frames.filter(frame => frame.second <= shot.durationSec)
  if (kept.length === frames.length) return shot
  const next: ShotRecord = { ...shot, frames: kept }
  return { ...next, finalPrompt: composeFinalPrompt(next, GENERATED_FINAL_PROMPT_LABELS) }
}

/**
 * 打开分镜时的兜底：只补逐秒帧，不动 refs。
 * 用户手删过的引用不会被自动加回来；已有帧（含手改帧）一律保留。
 * @returns 补齐后的分镜表与是否发生变化（changed 为 false 时不要落库）。
 */
export function fillStoryboardFrames(
  storyboards: readonly StoryboardRecord[],
  resources: readonly ResourceRecord[],
): { readonly storyboards: readonly StoryboardRecord[]; readonly changed: boolean } {
  let changed = false
  const next = storyboards.map(storyboard => {
    let shotChanged = false
    const shots = storyboard.shots.map(shot => {
      if (shot.frames !== undefined && shot.frames.length > 0) return shot
      const rule = fallbackFramePrompts({
        durationSec: shot.durationSec,
        imagePrompt: shotDefaultText(shot),
        shotSize: shot.shotSize, lighting: shot.lighting, camera: shot.camera,
        dialogue: shot.dialogue, sound: shot.sound,
        assets: frameAssets(shot.refs, resources),
      }, '打开分镜时按规则补齐逐秒提示词')
      if (rule.frames.length === 0) return shot
      shotChanged = true
      return { ...shot, frames: [...rule.frames], framesSource: 'rule' as const }
    })
    if (!shotChanged) return storyboard
    changed = true
    return { ...storyboard, shots }
  })
  return { storyboards: next, changed }
}
