/**
 * 素材拖拽载荷的共享解析口径。
 *
 * 素材行拖拽时会把 {path, kind} 序列化写进自定义 MIME 与 text/plain
 * （见 Workbench.tsx 的 onAssetDragStart）。普通文本输入框会直接把 text/plain
 * 当字符串粘贴，出现一整段 JSON；需要在落点显式解析成路径。
 */

/** 素材拖拽的自定义 MIME 类型（与 Workbench 内的常量同值）。 */
export const ASSET_DRAG_TYPE = 'application/x-iv-asset'

/** 从 dataTransfer 读取素材条目；只读数据、不改状态，便于复用与单测。 */
export function readAssetDragData(data: {
  readonly getData: (type: string) => string
}): { readonly path: string; readonly kind: string } | undefined {
  const payload = data.getData(ASSET_DRAG_TYPE) !== '' ? data.getData(ASSET_DRAG_TYPE) : data.getData('text/plain')
  if (payload === '') return undefined
  try {
    const entry = JSON.parse(payload) as { path?: unknown; kind?: unknown }
    if (typeof entry.path !== 'string' || entry.path.trim() === '' || typeof entry.kind !== 'string') return undefined
    return { path: entry.path, kind: entry.kind }
  } catch {
    return undefined
  }
}
