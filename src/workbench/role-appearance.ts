/**
 * 跨集角色外貌锁定：让同一角色在所有集、所有镜头里外貌一致，服饰可随剧情更换。
 *
 * 生成剧本时资产库尚未富化，且各集分镜由模型各自生成，容易出现「上一集红衣、
 * 这一集黑衣」「上一集青年、这一集白发」这类外貌漂移。本模块在多集展开前先让
 * 模型从剧本里抽一份角色外貌表，再注入每一集的提示词，作为全剧共享的锁定基线。
 *
 * 业务口径（用户确认）：外貌（五官、发色、体型、年龄感等生理特征）必须逐字一致；
 * 服饰（衣冠、配色、装扮）可随剧情更换，不作为锁定项。
 *
 * @module dsh-image-video/workbench/role-appearance
 */

/** 一个角色的外貌锁定项。 */
export interface RoleAppearance {
  readonly name: string
  /** 生理外貌锁定词（不含服饰），在所有集 / 镜里逐字一致。 */
  readonly appearance: string
}

/** 让模型抽取全剧角色外貌表的提示词。 */
export function buildRoleAppearancePrompt(script: string): string {
  return [
    '你是短剧的选角与造型统筹。读下面的剧本，列出所有出场角色，给每个角色定一句「外貌锁定词」。',
    '外貌锁定词只写生理特征：五官、脸型、发色、发型、体型、年龄感、神态气质等，用于全剧跨集一致。',
    '严禁把服饰 / 衣冠 / 配色 / 武器写进外貌锁定词——服饰要随剧情更换，不属于外貌。',
    '只输出 JSON，不要 Markdown 代码块与任何前后缀文字。格式：',
    '{"roles":[{"name":"展昭","appearance":"二十五岁上下，眉目清正，黑发束起，身形挺拔"}]}',
    '按出场顺序给，最多 20 个角色；没有明确外貌线索的角色也给出合理且稳定的描述，不要留空。',
    '',
    '剧本：',
    script.trim(),
  ].join('\n')
}

/** 从模型输出里解析角色外貌表；解析失败返回空数组，由调用方决定降级。 */
export function parseRoleAppearance(raw: string): readonly RoleAppearance[] {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start === -1 || end <= start) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return []
  }
  const root = parsed as { roles?: unknown }
  if (!Array.isArray(root.roles)) return []
  const seen = new Set<string>()
  const roles: RoleAppearance[] = []
  for (const entry of root.roles) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as { name?: unknown, appearance?: unknown }
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    const appearance = typeof record.appearance === 'string' ? stripWardrobe(record.appearance).trim() : ''
    if (name === '' || appearance === '' || seen.has(name)) continue
    seen.add(name)
    roles.push({ name, appearance })
  }
  return roles.slice(0, 20)
}

/** 兜底剔除误写进外貌词里的服饰 / 配色片段，避免把服装锁死。 */
function stripWardrobe(text: string): string {
  const wardrobe = /(?:劲装|长衫|公服|官服|袍|衫|衣|甲|装|服|斗篷|披风|软巾|冠|帽)/u
  return text
    .split(/[，,、；;]/u)
    .map(part => part.trim())
    .filter(part => part !== '' && !wardrobe.test(part))
    .join('，')
}

/**
 * 把角色外貌表拼成交给分集 / 分镜模型的文字块，明确「外貌逐字一致、服饰可换」。
 * 没有角色表时返回空串，提示词逐字节不变。
 */
export function roleAppearanceRule(roles: readonly RoleAppearance[]): string {
  if (roles.length === 0) return ''
  const lines = roles.map(role => `- ${role.name}：${role.appearance}`).join('\n')
  return [
    '全剧角色外貌锁定表（下面每个角色的外貌在所有集、所有镜头里必须逐字一致，一字不改）：',
    lines,
    '服饰（衣物、配色、装扮）可以按剧情更换，不锁定；但五官、发色、发型、体型、年龄感等生理外貌必须严格沿用上表，不许跨集变化，也不许把「御猫」写成白发老者。',
  ].join('\n')
}

/** 服饰 / 动作起始词：角色名之后遇到这些词，说明外貌描述已结束、进入服饰或动作。 */
const WARDROBE_OR_ACTION_START = /(?:穿|着|身(?:着|穿)|披|外罩|外披|腰(?:系|束|悬)|头戴|手持|手捧|手持|负手|站在|立于|坐于|斜倚|抬手|提步|拱手|抱拳|负手而立|一袭|一身)/u

/**
 * 把一条 imagePrompt 里某个角色名后、模型自写的外貌短语替换为锁定词。
 *
 * 模型写法不统一（「展昭三十岁青年男子，剑眉如刀…穿青色武官袍」／
 * 「古装侠客展昭，二十七八岁青年男子，面容俊朗方正…」），因此以「角色名后到
 * 首个服饰或动作词之间的外貌片段」为替换区；替换不到时退化为在角色名后直接插入锁定词。
 * 只动外貌，服饰 / 场景 / 动作一律保留，确保「外貌一致、服饰可换」。
 */
function lockAppearanceInPrompt(prompt: string, role: RoleAppearance): string {
  const nameAt = prompt.indexOf(role.name)
  if (nameAt === -1) return prompt
  const afterName = nameAt + role.name.length
  const tail = prompt.slice(afterName)
  // 找服饰 / 动作起点，作为模型自写外貌的结束位置
  const stop = WARDROBE_OR_ACTION_START.exec(tail)
  const appearanceEnd = stop === null ? tail.length : stop.index
  const selfWritten = tail.slice(0, appearanceEnd)
  // 角色名与外貌之间的标点（如「展昭，二十七八岁…」）保留在前面
  const leadMatch = /^[，,、\s]*/u.exec(selfWritten)?.[0] ?? ''
  const locked = `${leadMatch}${role.appearance}，`
  return prompt.slice(0, afterName) + locked + tail.slice(appearanceEnd)
}

/**
 * 确定性外貌锁定：把外貌锁定词强制写进每条含该角色的 imagePrompt，不依赖模型自觉。
 *
 * 提示词层的「外貌逐字一致」是软约束，实测模型仍会跨集改写五官与年龄。
 * 本函数在落库前对整份草案逐镜执行替换：只替换角色名后的生理外貌短语，服饰与动作原样保留，
 * 从而同时满足「外貌严格一致」与「服饰可更换」。返回新的 plan，不改动入参。
 */
export function enforceRoleAppearance<T extends {
  readonly segments: readonly { readonly shots: readonly { readonly imagePrompt: string }[] }[]
}>(plan: readonly T[], roles: readonly RoleAppearance[]): readonly T[] {
  if (roles.length === 0) return plan
  return plan.map(episode => ({
    ...episode,
    segments: episode.segments.map(segment => ({
      ...segment,
      shots: segment.shots.map(shot => {
        let imagePrompt = shot.imagePrompt
        // 长外貌词优先替换，避免「白玉堂」先于「白玉堂某别名」之类短名误命中
        for (const role of [...roles].sort((a, b) => b.name.length - a.name.length)) {
          if (imagePrompt.includes(role.name)) imagePrompt = lockAppearanceInPrompt(imagePrompt, role)
        }
        return { ...shot, imagePrompt }
      }),
    })),
  }))
}

/** 判定一个短语是否是「生理外貌」描述（区别于服饰、场景、动作）。 */
const APPEARANCE_HINT = /(?:岁|年上下|眉|眼|目|脸|面|唇|鼻|发|髯|须|身形|体态|身材|气质|神情|容|俊|清|秀|威严|沉稳|魁梧|修长|挺拔|方正|圆脸)/u

/**
 * 从已生成的第一集分镜里自动推断每个角色的外貌基线，不依赖额外的模型调用。
 *
 * 外貌表若靠单独一次模型抽取，遇到网关 403 / 429 就会静默失效（实测）。
 * 首集分镜里已经含有每个角色的外貌描述，直接用它当全剧基线：取角色名后到首个
 * 服饰 / 动作词之间的外貌短语，剔除服饰后再统一套用到所有集，零额外请求、不会因限流失效。
 * @param firstEpisode - 第一集草案（含 charactersPresent 与 shots）。
 * @returns 角色外貌基线表；提取不到时返回空数组。
 */
export function inferRoleAppearanceFromPlan<T extends {
  readonly segments: readonly {
    readonly charactersPresent?: readonly string[]
    readonly shots: readonly { readonly imagePrompt: string }[]
  }[]
}>(firstEpisode: T): readonly RoleAppearance[] {
  const names: string[] = []
  for (const segment of firstEpisode.segments) {
    for (const name of segment.charactersPresent ?? []) {
      if (name.trim() !== '' && !names.includes(name)) names.push(name)
    }
  }
  const found = new Map<string, string>()
  for (const segment of firstEpisode.segments) {
    for (const shot of segment.shots) {
      const prompt = shot.imagePrompt
      for (const name of names) {
        if (found.has(name)) continue
        const at = prompt.indexOf(name)
        if (at === -1) continue
        const tail = prompt.slice(at + name.length)
        const stop = WARDROBE_OR_ACTION_START.exec(tail)
        const chunk = tail.slice(0, stop === null ? tail.length : stop.index)
          .replace(/^[，,、\s]*/u, '')
        const appearance = stripWardrobe(chunk)
          .split(/[，,、]/u).map(part => part.trim()).filter(part => APPEARANCE_HINT.test(part)).join('，')
        if (appearance !== '') found.set(name, appearance)
      }
    }
  }
  return [...found.entries()].map(([name, appearance]) => ({ name, appearance }))
}
