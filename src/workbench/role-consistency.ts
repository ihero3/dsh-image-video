/**
 * 一致性检查（建议态）。
 *
 * 角色卡提供主参考图后，检查「参考输入是否齐备」。
 * 这里只判断**输入一致性**，不承诺像素级一致——模型本身的一致性有限，文案要如实。
 *
 * 输入用结构化接口而非具体 RoleCard/ResourceRecord 类型，便于领域层单测与复用。
 */

/** 角色卡的参考资产（缺省视作无）。旧数据的 views 字段被忽略，兼容读取。 */
export interface RoleConsistencyInput {
  readonly id: string
  readonly name: string
  readonly primaryView?: string
  readonly assetPath?: string
  readonly assetPaths?: readonly string[]
}

/** 一条检查提示；`code` 供 UI 翻译，避免领域层写死文案。 */
export interface ConsistencyIssue {
  readonly code: 'no-reference' | 'multi-role'
  /** 关联角色 id（multi-role 时为空）。 */
  readonly roleId?: string
  /** 可替换进文案的补充信息，如缺哪几张视图 / 几个角色名。 */
  readonly detail: string
}

/** 视图是否存在且非空路径。 */
function hasPath(path: string | undefined): boolean {
  return path !== undefined && path.trim() !== ''
}

/**
 * 检查一张角色卡的参考输入：没有主参考图（或可作为锚点的资产图）→ `no-reference`。
 * @param card - 角色卡的结构化视图。
 * @returns 检查提示，空数组表示齐备。
 */
export function checkRoleConsistency(card: RoleConsistencyInput): ConsistencyIssue[] {
  const hasAsset = hasPath(card.primaryView)
    || hasPath(card.assetPath)
    || (card.assetPaths?.some(hasPath) ?? false)
  if (!hasAsset) {
    return [{ code: 'no-reference', roleId: card.id, detail: card.name }]
  }
  return []
}

/**
 * 检查一组资源 id 里是否混入多个角色（同镜多角色会 competing 参考图）。
 *
 * @param refs - 分镜/分段的资源引用，只认 `kind: 'resource'`。
 * @param resources - 项目资源列表，用于把 id 映射到 kind/name。
 * @returns 多于一个角色时给一条 `multi-role`；0/1 个角色不提示。
 */
export function checkMultiRole(
  refs: readonly { readonly kind: 'resource' | 'asset'; readonly id: string }[],
  resources: readonly { readonly id: string; readonly kind: string; readonly name: string }[],
): ConsistencyIssue[] {
  const roles = resources.filter(resource =>
    resource.kind === 'role'
    && refs.some(ref => ref.kind === 'resource' && ref.id === resource.id),
  )
  return roles.length > 1
    ? [{ code: 'multi-role', detail: roles.map(role => role.name).join('、') }]
    : []
}
