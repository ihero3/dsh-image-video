/**
 * P1-4 分镜引用建议：从提示词里识别资源名/别名/标签，给一键插入入口。
 *
 * 只做建议，不自动绑定（文档 P1-4 口径）；同名与无参考图显式标注，
 * 用户点一下才写入引用槽。纯匹配逻辑在 `workbench/auto-link.ts`。
 */
import { suggestResourceLinks } from '../../workbench/auto-link.ts'
import type { SegmentRef } from '../../workbench/episodes.ts'
import type { ResourceRecord } from '../../workbench/records.ts'
import type { WorkbenchLocaleKey } from '../locales.ts'

export interface ShotRefSuggestionsProps {
  readonly text: string
  readonly resources: readonly ResourceRecord[]
  readonly used: readonly SegmentRef[]
  readonly t: (key: WorkbenchLocaleKey) => string
  readonly disabled?: boolean
  /** 点击一条建议时把资源 id 交给上层写入引用槽。 */
  readonly onPick: (resourceId: string) => void
}

/** 把匹配方式翻成当前语言的一小段提示。 */
function viaLabel(via: 'name' | 'alias' | 'folder', t: ShotRefSuggestionsProps['t']): string {
  return t(`autoLinkVia${via.charAt(0).toUpperCase()}${via.slice(1)}` as WorkbenchLocaleKey)
}

export function ShotRefSuggestions(props: ShotRefSuggestionsProps) {
  const { text, resources, used, t, disabled, onPick } = props
  const suggestions = suggestResourceLinks(text, resources, used)
  if (suggestions.length === 0) return null
  return (
    <div className="iv-ref-suggest" data-shot-ref-suggest="true">
      <span className="iv-meta">{t('autoLinkSuggestions')}</span>
      {suggestions.map(suggestion => {
        const notes = [
          `${viaLabel(suggestion.via, t)}：${suggestion.term}`,
          ...suggestion.hasReference ? [] : [t('autoLinkNoReference')],
          ...suggestion.ambiguous ? [t('autoLinkAmbiguous')] : [],
        ]
        return (
          <button
            key={suggestion.id}
            type="button"
            className="iv-chip"
            data-shot-ref-suggest-id={suggestion.id}
            data-shot-ref-suggest-kind={suggestion.resourceKind}
            title={notes.join(' · ')}
            disabled={disabled === true}
            onClick={() => { onPick(suggestion.id) }}
          >
            {suggestion.name}
            <span className="iv-meta"> · {t('autoLinkInsert')}</span>
          </button>
        )
      })}
    </div>
  )
}
