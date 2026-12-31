/**
 * The channel contract shared by the host and browser halves of the workbench.
 *
 * It holds no runtime dependency of either side, so the browser bundle can carry
 * the channel name and the health shape without pulling in host code. The host
 * handler (`src/host/rpc.ts`) and the client plugin (`src/client/plugin.ts`) both
 * read it, which is what keeps "the two halves agree on the channel" from being
 * a comment nobody checks.
 */

/**
 * Channel of the workbench RPC, as `connection.rpc.handle`/`call` name it.
 *
 * **One path segment only**: the connection transport validates channels against
 * `/^\/[A-Za-z0-9._~-]+$/` and rejects `/api` (see `rpc-host.ts` `assertChannel`),
 * on the host and in the browser caller alike. A channel like
 * `/image-video/workbench` throws at registration and every call is refused.
 */
export const WORKBENCH_RPC_CHANNEL = '/image-video'

/**
 * 默认值编辑器的下拉可选项，由宿主下发。
 *
 * 浏览器半边不内置服务商名：部署可换服务商，内置一份就是「只在本机正确」的
 * 配置（`T2-11`，`tests/client-no-hardcoding.test.ts` 会扫描构建产物）。
 */
export interface WorkbenchOptions {
  /** 可作图片生成的服务商（已剔除无图片能力的）。 */
  imageProviders: readonly string[]
  /** 可作视频生成的服务商。 */
  videoProviders: readonly string[]
  /** 图片尺寸白名单；`size` 是协议值（'宽*高'）。 */
  imageSizes: ReadonlyArray<{ id: string; label: string; size: string }>
  /** 图片风格 id（不含 '' 自动）。 */
  imageStyles: readonly string[]
  /** 视频宽高比白名单。 */
  videoAspectRatios: readonly string[]
  /** 视频时长范围（秒，闭区间）。 */
  videoDuration: { readonly min: number; readonly max: number }
  /** 每个视频模型的时长范围（秒，闭区间）；模型不在表中时回退全局 videoDuration。 */
  videoDurationOptions?: Readonly<Record<string, { readonly min: number; readonly max: number }>>
  /** 视频分辨率档位并集（兼容旧调用方；不含空串「跟随默认」）。 */
  videoResolutions?: readonly string[]
  /** 支持分辨率选择的视频模型名单（旧字段；新界面优先看 videoResolutionOptions）。 */
  videoResolutionModels?: readonly string[]
  /** 每个视频模型可选的 3 档分辨率；模型不在表中时界面不显示分辨率下拉。 */
  videoResolutionOptions?: Readonly<Record<string, readonly string[]>>
  /** 每个视频模型未选择时的默认分辨率（与工具/适配器同源）。 */
  videoResolutionDefaults?: Readonly<Record<string, string>>
}

/** Facts a freshly mounted workbench needs before it can show anything. */
export interface WorkbenchHealth {
  /** Stable plugin identity (the package name). */
  plugin: 'dsh-image-video'
  /** Plugin version, from `src/version.ts`. */
  version: string
  /** The channel these facts came from, so the client can log the pair. */
  channel: string
  /** Active generation provider as configured for this deployment. */
  provider: string
  /** Absolute directory generated media lands in (already resolved by the entry). */
  outputsDir: string
  /** Answer timestamp (ISO 8601), for staleness checks in the client. */
  at: string
  /**
   * 当前生效的默认值（运行时覆盖 ?? settings 持久默认，7 字段）。
   * 工作台只读展示，避免"界面上看不出这一轮到底按什么参数生成"（`R-NFR-1`/`R-BIND-3`）。
   */
  defaults?: Record<string, string | number | boolean | null>
  /**
   * 每个默认值字段的来源：`override` = 工作台/composer 改过（内存覆盖）、
   * `settings` = 来自 settings 持久默认、`none` = 都没有（工具内置默认）。
   * 界面据此在值后面标「已覆盖 / 默认」，解决"看不出这个 1024*1024 是谁设的"。
   */
  defaultsSources?: Record<string, 'override' | 'settings' | 'none'>
  /** 默认值编辑器的可选项（与宿主白名单同源）；缺省时编辑器只给「未设置」。 */
  options?: WorkbenchOptions
}

/**
 * 一次「有没有新版本」的答案（`update/check` 端点）。
 *
 * 宿主去 npm registry 问本包的最新版本，与运行中的版本比较；界面只读这一份，
 * 不自己拼 registry 地址（与「服务商名由宿主下发」同一条口径）。
 */
export interface PluginUpdateStatus {
  /** 被查询的包名，固定 `dsh-image-video`。 */
  package: string
  /** 当前运行的版本（`src/version.ts`）。 */
  installed: string
  /** registry 上 `latest` 的版本；查询失败时缺省。 */
  latest?: string
  /** `latest` 是否比 `installed` 新。 */
  newer: boolean
  /** 这次检查的时间（ISO 8601）；命中宿主缓存时是缓存时间。 */
  checkedAt: string
  /** 回答的 registry 源（便于排障："为什么国内说没有新版"）。 */
  registry?: string
  /** 更新说明（npm 包页 / Releases），由宿主下发，界面不写死 URL。 */
  notesUrl?: string
  /** 查询失败的原因类别；缺省表示成功。 */
  problem?: 'network' | 'not-found' | 'unknown'
  /** 失败的可读细节（不面向最终用户，用于日志与悬停提示）。 */
  detail?: string
}
