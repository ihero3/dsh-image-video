/**
 * 编剧协作包导出（体检报告 9.4 P2）：分集表 / 人物小传 / 场景表 / 连续性清单，纯 Markdown。
 *
 * 为什么不做成新字段或新画布（报告 13.4 的口径）：这四份东西都是**已有数据的重排**——
 * 分集表来自 `EpisodeRecord.card`，人物小传来自 `ResourceRecord.roleCard` + `note`，
 * 场景表来自分段的 `sceneHeading` / `charactersPresent`，连续性清单是按场次生成的核对模板。
 * 缺什么就如实写「—」或「未填」，导出永远成功，不阻塞创作。
 *
 * 本模块只有纯函数，不碰网络与存储：落盘在 `host/rpc.ts`。
 *
 * @module dsh-image-video/workbench/screenplay-export
 */

import type { EpisodeRecord } from './episodes.ts'
import type { ResourceRecord } from './records.ts'

/** 单元格里的空值占位：导出表必须整齐，空着会让人误以为漏行。 */
const EMPTY = '—'

/** 编剧协作包导出结果（落盘路径 + 正文 + 集数）。 */
export interface ScreenplayExportResult {
  readonly path: string
  readonly markdown: string
  readonly episodes: number
}

/**
 * Markdown 表格单元格清洗：换行折成空格、竖线转义、空串给占位。
 * @param value - 原始文本。
 * @returns 可直接放进表格的一格。
 */
function cell(value: string | undefined): string {
  const text = (value ?? '').replace(/\s+/gu, ' ').trim()
  if (text === '') return EMPTY
  return text.replace(/\|/gu, '\\|')
}

/** 内联文本清洗（非表格场景）：去首尾空白，空串给占位。 */
function inline(value: string | undefined): string {
  const text = (value ?? '').trim()
  return text === '' ? EMPTY : text
}

/** 场次标头 → 一行人类可读文本。 */
function sceneLine(segment: EpisodeRecord['segments'][number]): string {
  const heading = segment.sceneHeading
  const where = heading === undefined
    ? '未标场次'
    : [heading.intExt === 'int' ? '内景' : heading.intExt === 'ext' ? '外景' : '内外景', heading.location, heading.timeOfDay]
      .filter(part => part !== '')
      .join(' · ')
  const cast = (segment.charactersPresent ?? []).join('、')
  return `${where}${cast === '' ? '' : `（${cast}）`}`
}

/** 某集的镜头总数（分镜表挂在集上，按 `segmentId` 归属分段）。 */
function shotCount(episode: EpisodeRecord): number {
  return (episode.storyboards ?? []).reduce((total, storyboard) => total + storyboard.shots.length, 0)
}

/** 分段 id → 镜头数。 */
function shotCountBySegment(episode: EpisodeRecord): Map<string, number> {
  return new Map((episode.storyboards ?? []).map(storyboard => [storyboard.segmentId, storyboard.shots.length]))
}

/** 每集的人均出场：角色名 → 集号集合。 */
function episodeAppearances(episodes: readonly EpisodeRecord[], resources: readonly ResourceRecord[]): Map<string, Set<number>> {
  const nameById = new Map(resources.map(resource => [resource.id, resource.name]))
  const result = new Map<string, Set<number>>()
  const add = (name: string, no: number): void => {
    const bucket = result.get(name) ?? new Set<number>()
    bucket.add(no)
    result.set(name, bucket)
  }
  for (const episode of episodes) {
    for (const segment of episode.segments) {
      for (const name of segment.charactersPresent ?? []) add(name, episode.no)
    }
    for (const storyboard of episode.storyboards ?? []) {
      for (const shot of storyboard.shots) {
        for (const ref of shot.refs) {
          if (ref.kind !== 'resource') continue
          const name = nameById.get(ref.id)
          if (name !== undefined) add(name, episode.no)
        }
      }
    }
  }
  return result
}

/**
 * 分集表：每集一行，字段直接取 `EpisodeRecord.card`。
 * @param episodes - 已按集号排序的剧集。
 * @returns Markdown 表格（含标题）。
 */
export function buildEpisodeTableMarkdown(episodes: readonly EpisodeRecord[]): string {
  const lines = [
    '## 一、分集表',
    '',
    '| 集 | 标题 | 一句话梗概 | 本集目标 | 核心矛盾 | 爽点兑现 | 集尾钩子 | 付费卡点 |',
    '|---|---|---|---|---|---|---|---|',
  ]
  if (episodes.length === 0) {
    lines.push(`| ${EMPTY} | ${EMPTY} | 还没有分集：先跑「分集表」步一 | ${EMPTY} | ${EMPTY} | ${EMPTY} | ${EMPTY} | ${EMPTY} |`)
    return lines.join('\n')
  }
  for (const episode of episodes) {
    const card = episode.card
    lines.push([
      `| 第 ${episode.no + 1} 集`,
      cell(episode.title),
      cell(card?.logline),
      cell(card?.goal),
      cell(card?.conflict),
      cell(card?.payoff),
      cell(card?.hook),
      card?.paywall === true ? '是' : '否',
    ].join(' | ') + ' |')
  }
  return lines.join('\n')
}

/**
 * 人物小传：每个角色资源一段，人设卡五项 + 外观 + 出场集。
 * @param resources - 项目资源库（只取 `role`）。
 * @param episodes - 用于统计出场集。
 * @returns Markdown 段落（含标题）。
 */
export function buildCharacterSheetMarkdown(
  resources: readonly ResourceRecord[],
  episodes: readonly EpisodeRecord[],
): string {
  const lines = ['## 二、人物小传', '']
  const roles = resources.filter(resource => resource.kind === 'role')
  if (roles.length === 0) {
    lines.push('还没有角色资源：先在剧集资源库建角色，再补人设卡（身份 / 目标 / 秘密 / 关系 / 反转身份）。')
    return lines.join('\n')
  }
  const appearances = episodeAppearances(episodes, resources)
  for (const role of roles) {
    const card = role.roleCard
    const nos = [...appearances.get(role.name) ?? []].sort((left, right) => left - right)
    lines.push(`### ${role.name}`, '')
    lines.push(`- 身份：${inline(card?.identity)}`)
    lines.push(`- 目标：${inline(card?.goal)}`)
    lines.push(`- 秘密：${inline(card?.secret)}`)
    lines.push(`- 与主角关系：${inline(card?.relation)}`)
    lines.push(`- 反转身份：${inline(card?.twistIdentity)}`)
    lines.push(`- 外观（定妆口径）：${inline(role.note)}`)
    lines.push(`- 出场集：${nos.length === 0 ? '未统计到（分镜未引用该角色）' : nos.map(no => `第 ${no + 1} 集`).join('、')}`)
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}

/**
 * 场景表：每集每场一行（场次号取分段 order）。
 * @param episodes - 剧集。
 * @returns Markdown 表格（含标题）。
 */
export function buildSceneTableMarkdown(episodes: readonly EpisodeRecord[]): string {
  const lines = [
    '## 三、场景表',
    '',
    '| 集 | 场次 | 内外景 / 地点 / 日夜 | 出场角色 | 镜数 | 时长（秒） |',
    '|---|---|---|---|---|---|',
  ]
  const rows: string[] = []
  for (const episode of episodes) {
    const counts = shotCountBySegment(episode)
    for (const segment of episode.segments) {
      const heading = segment.sceneHeading
      rows.push([
        `| 第 ${episode.no + 1} 集`,
        String(segment.order),
        cell(heading === undefined
          ? '未标'
          : `${heading.intExt === 'int' ? '内景' : heading.intExt === 'ext' ? '外景' : '内外景'} · ${heading.location} · ${heading.timeOfDay}`),
        cell((segment.charactersPresent ?? []).join('、')),
        String(counts.get(segment.id) ?? 0),
        String(segment.durationSec),
      ].join(' | ') + ' |')
    }
  }
  if (rows.length === 0) {
    lines.push(`| ${EMPTY} | ${EMPTY} | 还没有分段：先写正文再分段 | ${EMPTY} | ${EMPTY} | ${EMPTY} |`)
  } else {
    lines.push(...rows)
  }
  return lines.join('\n')
}

/**
 * 连续性清单：按集生成人工核对模板（谁知道什么 / 道具在谁手 / 服装伤痕 / 时间线）。
 *
 * 只给「要核对什么」和已有线索，不替用户判断——判错了比不判更糟。
 * @param episodes - 剧集。
 * @param resources - 资源库（道具名来自镜头引用）。
 * @returns Markdown 清单（含标题）。
 */
export function buildContinuityChecklistMarkdown(
  episodes: readonly EpisodeRecord[],
  resources: readonly ResourceRecord[],
): string {
  const lines = [
    '## 四、连续性清单',
    '',
    '> 零付费模板：导出后人工过一遍。软件只整理已有线索，不替你判断信息差与道具交接。',
  ]
  const propName = new Map(resources.filter(resource => resource.kind === 'prop').map(resource => [resource.id, resource.name]))
  for (const episode of episodes) {
    lines.push('', `### 第 ${episode.no + 1} 集 · ${episode.title}`, '')
    const segments = [...episode.segments].sort((left, right) => left.order - right.order)
    if (segments.length === 0) {
      lines.push('- [ ] 本集还没有分段：先分场，再核对连续性。')
      continue
    }
    lines.push('- [ ] **谁知道什么**：逐场核对信息差有没有突变（谁知道秘密、谁被蒙在鼓里）。')
    for (const segment of segments) {
      lines.push(`  - 第 ${segment.order} 场（${cell(sceneLine(segment))}）：__ 此刻知道什么？秘密是否已说破？`)
    }
    lines.push('- [ ] **道具在谁手**：核对每次交接前后是否连续。')
    for (const segment of segments) {
      const storyboard = (episode.storyboards ?? []).find(item => item.segmentId === segment.id)
      const props = [...new Set((storyboard?.shots ?? []).flatMap(shot => shot.refs)
        .filter(ref => ref.kind === 'resource')
        .map(ref => propName.get(ref.id))
        .filter((name): name is string => name !== undefined))]
      lines.push(`  - 第 ${segment.order} 场：${props.length === 0 ? '未引用道具资源' : `出现 ${props.join('、')}`}`)
    }
    const cast = [...new Set(segments.flatMap(segment => segment.charactersPresent ?? []))]
    lines.push('- [ ] **服装 / 伤痕**：核对出场服装、雨湿、血迹、伤痕是否连续且不被无故复原。',
      `  - 本集出场：${cast.length === 0 ? '未标出场角色' : cast.join('、')}`)
    const timeline = segments.map(segment => {
      const time = segment.sceneHeading?.timeOfDay
      return time === undefined ? '未标' : time
    })
    lines.push('- [ ] **时间线**：核对日夜与场次顺序是否成立。', `  - 场次顺序：${timeline.join(' → ')}`)
    lines.push(`  - 本集镜头：${shotCount(episode)} 个，分段时长合计 ${episode.segments.reduce((total, segment) => total + segment.durationSec, 0)} 秒（估算，未拍摄 / 未实测）`)
  }
  return lines.join('\n')
}

/**
 * 编剧协作包：分集表 + 人物小传 + 场景表 + 连续性清单，一份 Markdown。
 * @param input.projectName - 项目名（标题用）。
 * @param input.episodes - 全剧集（按集号排序）。
 * @param input.resources - 项目资源库。
 * @returns 可直接写盘的 Markdown 文本。
 */
export function buildScreenplayPackMarkdown(input: {
  readonly projectName: string
  readonly episodes: readonly EpisodeRecord[]
  readonly resources: readonly ResourceRecord[]
}): string {
  const episodes = [...input.episodes].sort((left, right) => left.no - right.no)
  const sections = [
    `# ${input.projectName} · 编剧协作包`,
    '',
    '> 本文件由工作台按已有数据生成：分集表取分集卡片、人物小传取角色资源与人设卡、场景表取分段场次标头、连续性清单按场次生成核对模板。',
    '> 缺失字段标「—」，剧本与时长均为估算口径（未拍摄 / 未实测），导出不阻断创作。',
    '',
    buildEpisodeTableMarkdown(episodes),
    '',
    buildCharacterSheetMarkdown(input.resources, episodes),
    '',
    buildSceneTableMarkdown(episodes),
    '',
    buildContinuityChecklistMarkdown(episodes, input.resources),
    '',
  ]
  return sections.join('\n')
}
