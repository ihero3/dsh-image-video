/**
 * 分镜 → 工作流的确定性映射（集重构 M5）。
 *
 * 每条镜头对应一支 `storyboard → image-generate → video-generate` 链：
 * - `storyboard` 是**一镜一节点**，承载该镜的提示词/比例/尺寸/引用/景别/光照/对白/音效/运镜/秒数，
 *   执行时把这些输入合成最终提示词；
 * - `image-generate` / `video-generate` 引用分镜节点的最终提示词，各自产出首帧图与镜头视频；
 * - 各镜的 `video-generate` 按整集镜头顺序**串成一条链**（`vid-1 → vid-2 → …`），
 *   让上一镜的尾帧成为下一镜的首帧（跨段连续），链上每个节点也都汇聚到同一个 `preview`。
 *
 * 早期版本把镜头串成 `img1 → vid1 → img2 → vid2 → preview`，但 `video-generate` 的输出是
 * `media`，`image-generate` 的输入只收文本/图片，端口不兼容 → `validateWorkflow` 产出
 * `port-mismatch` → 画布运行按钮禁用（评审清单 B1）。现在只把**视频串视频**（`media → media`），
 * 生图节点仍是各自的并行分支：不匹配消失，也不会把上一镜的成片误当下一镜的生图提示词。
 *
 * 节点 id 由镜头 id 推导，因此同一份分镜重复同步得到**完全相同**的图（幂等），
 * 而增删镜头会自然反映到下一次同步结果里。工作流 id 按集固定，重复同步只更新同一份文档。
 *
 * @module dsh-image-video/workbench/storyboard-workflow
 */

import type { EpisodeRecord } from './episodes.ts'
import { storyboardPromptText } from './storyboard-prompt.ts'
import { defaultParams, WORKFLOW_SOURCE_HANDLE, WORKFLOW_TARGET_HANDLE, type WorkflowEdge, type WorkflowNode } from './workflow.ts'

/** 工作流 id：一集一份，重复同步复用。 */
export function episodeWorkflowId(episodeId: string): string {
  return `wfl-ep-${episodeId}`
}

/**
 * 画布上分镜字段的签名：用于判断一次画布保存是否真的改过分镜属性。
 *
 * 只取带 `shotId` 的 storyboard/image/video 节点上的可回写字段，与位置/连线/自定义名无关——
 * 拖节点不该触发「画布→剧本」回写。客户端与宿主不共享状态，签名用稳定顺序拼接即可。
 */
export function shotFieldsSignature(
  nodes: readonly { readonly kind: string; readonly params: Readonly<Record<string, string | number | boolean>> }[],
): string {
  const fields = ['shotSize', 'lighting', 'dialogue', 'sound', 'camera', 'blocking', 'duration', 'prompt', 'ratio', 'size'] as const
  return nodes
    .filter(node => node.kind === 'storyboard' || node.kind === 'image-generate' || node.kind === 'video-generate')
    .map(node => {
      const id = typeof node.params.shotId === 'string' ? node.params.shotId : ''
      return `${id}:${fields.map(field => String(node.params[field] ?? '')).join('|')}`
    })
    .sort()
    .join(';')
}

/** 同步结果：可直接交给 `store.saveWorkflow`。 */
export interface EpisodeWorkflowGraph {
  readonly id: string
  readonly name: string
  readonly nodes: readonly WorkflowNode[]
  readonly edges: readonly WorkflowEdge[]
}

/**
 * 把一集的分镜映射成工作流图。
 * @param episode - 集记录（分镜取自 `storyboards`）。
 * @param ratio - 视频比例（如 `9:16`）：跟随宿主运行时的视频比例设置；缺省保持旧的 `16:9`。
 * @returns 固定的工作流 id、名称与画布图。
 * @throws {Error} 本集没有镜头时（同步空图没有意义，如实拒绝而不是产出空画布）。
 */
export function buildEpisodeWorkflow(episode: EpisodeRecord, ratio?: string): EpisodeWorkflowGraph {
  const shots = episode.storyboards.flatMap(storyboard => [...storyboard.shots].sort((left, right) => left.order - right.order))
  if (shots.length === 0) throw new Error('本集还没有分镜镜头，无法同步到工作流')

  const nodes: WorkflowNode[] = []
  const edges: WorkflowEdge[] = []
  const videoIds: string[] = []
  const link = (source: string, target: string): void => {
    edges.push({ id: `edg-${source}-${target}`, source, target, sourceHandle: WORKFLOW_SOURCE_HANDLE, targetHandle: WORKFLOW_TARGET_HANDLE })
  }

  shots.forEach((shot, index) => {
    const storyboardId = `sb-${shot.id}`
    const imageId = `img-${shot.id}`
    const videoId = `vid-${shot.id}`
    // 本镜的资源引用（只认 refs 里的 resource id，不凭空造）：每条引用一个 resource-reference
    // 节点，连到本镜 image/video 作为上游输入，让视频生成节点有更丰富的上游资源上下文。
    const resourceRefs = shot.refs.filter(ref => ref.kind === 'resource')
    // 最终提示词才是送工作流节点的提示词：结构化字段、两段提示词与用户手改都在这份里。
    // 老数据没有 finalPrompt 时回落到原来的两段提示词，不让同步失败。
    const finalPrompt = shot.finalPrompt?.trim() === '' ? undefined : shot.finalPrompt
    const imagePrompt = finalPrompt ?? shot.imagePrompt
    const videoPrompt = finalPrompt ?? shot.videoPrompt
    // 模型写进节点参数：不改变图结构，但让同步过去的工作流能看到每镜用的是哪个模型。
    // 按镜引用（shot.refs）不再落进节点参数——画布上的引用就是连线，
    // 节点上的 refs JSON 既不能编辑也不参与执行，已经移除。
    // 分镜的七项属性都落到 storyboard 节点上：提示词、比例、尺寸、秒数、
    // 景别、光照、对白、音效、运镜；最终提示词是这些输入合出来的结果，不是另一个输入。
    // 逐秒帧与资产引用作为分镜节点的输入属性带进工作流：下游视频节点读的是这里合成的结果，
    // 引用只给 id（界面上才有资源名），不在这里凭空补名字。
    const frameText = shot.frames === undefined || shot.frames.length === 0
      ? ''
      : shot.frames.map(frame => `${frame.second}s ${frame.framePrompt}`).join('；')
    const assetRefsText = shot.refs.filter(ref => ref.kind === 'resource').map(ref => ref.id).join('、')
    const storyboardParams = {
      shotId: shot.id,
      prompt: storyboardPromptText(shot.imagePrompt, shot.videoPrompt),
      frames: frameText,
      assetRefs: assetRefsText,
      // 比例跟随宿主设置（缺省 16:9 只给老数据兜底）：竖屏短剧不再被写死成横屏
      ratio: ratio ?? '16:9',
      size: '',
      duration: shot.durationSec,
      shotSize: shot.shotSize ?? '',
      lighting: shot.lighting ?? '',
      dialogue: shot.dialogue ?? '',
      sound: shot.sound ?? '',
      camera: shot.camera ?? '',
      blocking: shot.blocking ?? '',
    }
    // image/video 节点保留同一份字段副本：既有工作流、手工加的节点与反向回写都还认它。
    // 提示词副本是同步那一刻的全量文本（老图里还留着一份 `finalPrompt` 由 normalizeGraph 折进来），
    // 执行时以上游 storyboard 合成的文本为准，副本只补用户额外加的词。
    const shotParams = {
      shotId: shot.id,
      prompt: imagePrompt,
      shotSize: shot.shotSize ?? '',
      lighting: shot.lighting ?? '',
      dialogue: shot.dialogue ?? '',
      sound: shot.sound ?? '',
      camera: shot.camera ?? '',
      blocking: shot.blocking ?? '',
    }
    nodes.push({
      id: storyboardId,
      kind: 'storyboard',
      position: { x: 0, y: index * 220 },
      params: { ...defaultParams('storyboard'), ...storyboardParams },
    })
    nodes.push({
      id: imageId,
      kind: 'image-generate',
      position: { x: 260, y: index * 220 },
      params: {
        ...defaultParams('image-generate'),
        ...shotParams,
        ...shot.imageModel === undefined ? {} : { model: shot.imageModel },
      },
    })
    nodes.push({
      id: videoId,
      kind: 'video-generate',
      position: { x: 520, y: index * 220 },
      params: {
        ...defaultParams('video-generate'),
        ...shotParams,
        prompt: videoPrompt,
        duration: shot.durationSec,
        compare: false,
        ...shot.videoModel === undefined ? {} : { model: shot.videoModel },
        ...shot.videoResolution === undefined ? {} : { resolution: shot.videoResolution },
      },
    })
    // 分镜节点同时喂给图片与视频节点：两者都从它读最终提示词。
    // storyboard.output='any' 与 image(input=image)/video(input=media) 都兼容；
    // 图片节点的产物再作为视频节点的首帧，沿用既有语义。
    link(storyboardId, imageId)
    link(storyboardId, videoId)
    link(imageId, videoId)
    // 每条资源引用一个 resource-reference 节点：放在分镜左侧当上游，连到本镜 image/video。
    // 输出 asset 与 image(image)/video(media) 端口都兼容；resourceId 是执行时解析文件用的必填键，
    // shotId 是画布→剧本回写定位用的键，只写 refs 里已有的资源 id，不凭空造。
    resourceRefs.forEach((ref, refIndex) => {
      const refNodeId = `ref-${shot.id}-${ref.id}`
      nodes.push({
        id: refNodeId,
        kind: 'resource-reference',
        position: { x: -260, y: index * 220 + refIndex * 90 },
        params: {
          ...defaultParams('resource-reference'),
          resourceId: ref.id,
          shotId: shot.id,
        },
      })
      link(refNodeId, imageId)
      link(refNodeId, videoId)
    })
    videoIds.push(videoId)
  })

  const previewId = 'prv-episode'
  // 预览放在所有分支的纵向中点，多镜头时连线不会一边倒。
  nodes.push({
    id: previewId,
    kind: 'preview',
    position: { x: 780, y: Math.round((shots.length - 1) * 110) },
    params: defaultParams('preview'),
  })
  // 视频按整集镜头顺序串成一条链（跨段连续）：`vid-1 → vid-2 → …`。
  // 目的就是"上一镜的尾帧是下一镜的首帧"——执行时下游视频节点会抽上游视频的尾帧当首帧
  // （抽不到才回落本镜首帧图，见 `runner.ts`）。`media → media` 端口兼容，校验不受影响。
  // 首镜没有上游视频，仍走自己的首帧图。
  for (let index = 1; index < videoIds.length; index += 1) {
    const previous = videoIds[index - 1] as string
    const current = videoIds[index] as string
    // 同一镜 id 重复出现在两处（脏数据/复用 id）时不串：自环或回边会让整张图变成环，
    // 校验一报 cycle 这一集就整个跑不了，比少一条连续性更糟。
    if (previous === current || edges.some(item => item.source === current && item.target === previous)) continue
    link(previous, current)
  }
  // media → media，端口兼容；每个镜头各自产出一路预览输入。
  for (const videoId of videoIds) link(videoId, previewId)

  return {
    id: episodeWorkflowId(episode.id),
    name: `第${episode.no + 1}集 分镜`,
    nodes,
    edges,
  }
}
