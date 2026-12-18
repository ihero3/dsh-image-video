/**
 * 分镜引用 → 生成请求的参考图（`P1-4` 补全 / `P1-1` 注入链路）。
 *
 * 在此之前，分镜卡上的「引用」只是记账：`shot.refs` 存了资源 / 素材 id，但
 * `media/generate` 从来没有收到过任何参考图，所谓「一键插入后带上参考图」并不成立。
 * 本模块把引用按 `order` 展开成**有序去重的本地路径**，交给 `media/generate` 的
 * `images`（首图=底图，其余=风格/脸部参考，语义见 `docs/API-SURFACE.md`）。
 *
 * 三条口径：
 * - **只给图片生成**：视频模式宿主只收单张 `image` 且语义是「图生视频」，把角色定妆照
 *   塞进首帧会把画面钉死在定妆照上，所以视频这一侧不做隐式注入。
 * - **不猜**：引用指向的资源没有参考图、素材不是图片、超出张数上限，都如实记进
 *   `skipped` 由界面说明，不静默丢弃也不拿别的图顶上。
 * - **不改提示词**：本模块只产出图片路径。提示词由用户的分镜输入决定，
 *   资源描述拼词是 `media/compose` 那条链的事，两条链不要互相污染。
 */
import type { SegmentRef } from './episodes.ts'
import type { AssetRecord, ResourceRecord } from './records.ts'

/**
 * 一次生成最多带几张参考图。
 *
 * 上游工具对张数没有硬上限，但每张都是实打实的输入成本与排队时间；4 张足够
 * 「一张底图 + 两张角色 + 一张场景」这种常见组合，再多基本是在赌模型不会糊。
 */
export const MAX_REFERENCE_IMAGES = 4

/** 一条引用没能变成参考图的原因。 */
export type RefSkipReason =
  /** 引用的资源/素材已经不存在，或资源没挂参考图。 */
  | 'missing'
  /** 素材不是图片（视频/音频不能当图片参考输入）。 */
  | 'not-image'
  /** 张数已满，后面的引用没带。 */
  | 'limit'

/** 被跳过的一条引用；界面按 `reason` 给不同文案。 */
export interface RefImageSkip {
  readonly kind: SegmentRef['kind']
  readonly id: string
  /** 尽力给出的可读名（资源名 / 素材文件名）；拿不到时退回 id。 */
  readonly name: string
  readonly reason: RefSkipReason
}

/** 解析结果：能带的路径（按引用顺序、已去重）与被跳过的引用。 */
export interface ResolvedRefImages {
  readonly images: readonly string[]
  readonly skipped: readonly RefImageSkip[]
}

/** 去重键：Windows 宿主给反斜杠路径，同一张图两种写法不能被当成两张。 */
function pathKey(path: string): string {
  return path.replace(/\\/g, '/')
}

/** 素材展示名：取 basename（同样要认反斜杠）。 */
function assetLabel(path: string): string {
  const parts = path.split(/[\\/]/)
  return parts[parts.length - 1] ?? path
}

/**
 * 资源挂的参考图：`assetPaths` 优先，兼容旧的单张 `assetPath`。
 *
 * @param resource - 资源记录。
 * @returns 去掉空串后的路径（保持原顺序，首张即底图）。
 */
export function resourceImagePaths(resource: ResourceRecord): string[] {
  const raw = resource.assetPaths ?? (resource.assetPath === undefined ? [] : [resource.assetPath])
  return raw.map(path => path.trim()).filter(path => path !== '')
}

/**
 * 把用户指定的主参考图挪到首位，其余保序去重（`resourceImagePaths` 的首图即底图）。
 *
 * 角色卡的 `primaryView` 只存在客户端草稿里，生成取图读的是 `ResourceRecord.assetPaths`；
 * 这个函数是两者之间唯一的重排口径——界面设主参考时用它写回资源，之后 `resolveRefImages`
 * 自然拿主参考当底图。Windows 反斜杠与正斜杠视为同一张（`pathKey`）。
 *
 * @param paths - 资源原有参考图（可含空串，会被过滤）。
 * @param primaryView - 用户指定的主参考图；空串/未指定时原样返回、不改变顺序。
 * @returns 主参考在首位的有序去重路径。
 */
export function withPrimaryViewFirst(paths: readonly string[], primaryView: string | undefined): string[] {
  const primary = primaryView?.trim() ?? ''
  if (primary === '') return paths.map(path => path.trim()).filter(path => path !== '')
  const rest = paths
    .map(path => path.trim())
    .filter(path => path !== '' && pathKey(path) !== pathKey(primary))
  return [primary, ...rest]
}

/**
 * 把分镜引用展开成参考图路径。
 *
 * @param input.refs - 该分镜的引用（`order` 是用户排的顺序，首条最重要）。
 * @param input.resources - 项目资源，用于把 `kind=resource` 的引用还原成参考图。
 * @param input.assets - 项目素材，用于把 `kind=asset` 的引用还原成路径。
 * @param input.limit - 张数上限，缺省 {@link MAX_REFERENCE_IMAGES}。
 * @returns 有序去重的图片路径与被跳过的引用。
 */
export function resolveRefImages(input: {
  readonly refs: readonly SegmentRef[]
  readonly resources: readonly ResourceRecord[]
  readonly assets: readonly AssetRecord[]
  readonly limit?: number
}): ResolvedRefImages {
  const limit = Math.max(0, input.limit ?? MAX_REFERENCE_IMAGES)
  const images: string[] = []
  const skipped: RefImageSkip[] = []
  const seen = new Set<string>()
  const byId = new Map(input.resources.map(resource => [resource.id, resource]))
  const assetById = new Map(input.assets.map(asset => [asset.id, asset]))

  // 稳定排序：`order` 相同的保持原数组顺序，避免同 order 的两条随机换位
  const ordered = input.refs
    .map((ref, index) => ({ ref, index }))
    .sort((left, right) => left.ref.order - right.ref.order || left.index - right.index)

  for (const { ref } of ordered) {
    if (ref.kind === 'resource') {
      const resource = byId.get(ref.id)
      if (resource === undefined) {
        skipped.push({ kind: 'resource', id: ref.id, name: ref.id, reason: 'missing' })
        continue
      }
      const paths = resourceImagePaths(resource)
      if (paths.length === 0) {
        skipped.push({ kind: 'resource', id: ref.id, name: resource.name, reason: 'missing' })
        continue
      }
      let used = 0
      for (const path of paths) {
        const key = pathKey(path)
        if (seen.has(key)) continue
        if (images.length >= limit) break
        seen.add(key)
        images.push(path)
        used += 1
      }
      if (used === 0 && images.length >= limit) {
        skipped.push({ kind: 'resource', id: ref.id, name: resource.name, reason: 'limit' })
      }
      continue
    }

    const asset = assetById.get(ref.id)
    if (asset === undefined) {
      skipped.push({ kind: 'asset', id: ref.id, name: ref.id, reason: 'missing' })
      continue
    }
    const name = assetLabel(asset.path)
    if (asset.kind !== 'image') {
      skipped.push({ kind: 'asset', id: ref.id, name, reason: 'not-image' })
      continue
    }
    const key = pathKey(asset.path)
    if (seen.has(key)) continue
    if (images.length >= limit) {
      skipped.push({ kind: 'asset', id: ref.id, name, reason: 'limit' })
      continue
    }
    seen.add(key)
    images.push(asset.path)
  }

  return { images, skipped }
}

/**
 * 组装 `media/generate` 的参考图入参。
 *
 * 口径：只有**图片模式**带参考图。视频模式返回空对象——宿主那边的 `image` 是
 * 「图生视频」的首帧，不是参考图，隐式传它会改变用户预期（详见模块注释）。
 *
 * @param mediaMode - 目标媒体类型。
 * @param images - {@link resolveRefImages} 的结果。
 * @returns 可直接展开进 `media/generate` 的字段；没有图时返回空对象。
 */
export function generateRefArgs(
  mediaMode: 'image' | 'video',
  images: readonly string[],
): { readonly images?: readonly string[] } {
  if (mediaMode !== 'image' || images.length === 0) return {}
  return { images }
}
