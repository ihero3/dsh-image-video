/**
 * `P1-2` 宫格故事板预演：把当前集分镜排成 3×3 / 5×5 联络表。
 *
 * 这里只负责画：排版、单格产物取值、审核统计全部来自 `workbench/storyboard-grid.ts`
 * 的纯函数，重生成 / 换 take / 入轨由 `Workbench` 传回调进来（它才有 api 与落库路径）。
 *
 * 几条界面口径：
 * - 缩略图一律 `object-fit:contain` + `var(--iv-monitor)` 底色（项目硬约定），
 *   视频画首帧而不是文件名条带，和画布节点同一套判断；
 * - 点缩略图走统一预览入口（`previewAsset`），视频带播放意图，不自建播放器；
 * - 空格留白不画占位图标：联络表的作用是「一眼看出还差几镜」；
 * - 「通过 / 打回」是内存态（按集快照，不入库），所以文案不承诺持久化。
 */
import { useState } from 'react'
import { Icon } from '../icons.tsx'
import type { WorkbenchLocaleKey } from '../locales.ts'
import {
  buildStoryboardGrid, gridReviewSummary, GRID_COLUMN_OPTIONS, resolveGridMedia,
  type GridColumns, type GridMedia, type GridShot, type ShotReview,
} from '../../workbench/storyboard-grid.ts'
import type { ShotRecord } from '../../workbench/episodes.ts'

export interface StoryboardGridPanelProps {
  readonly t: (key: WorkbenchLocaleKey) => string
  readonly shots: readonly GridShot[]
  /** 任务账本 / 画布产物算出的兜底产物（按镜头 id）。 */
  readonly mediaByShot: Readonly<Record<string, GridMedia | undefined>>
  readonly columns: GridColumns
  readonly onColumns: (columns: GridColumns) => void
  /** 按镜头 id 的审核态（当前集的内存快照）。 */
  readonly reviews: Readonly<Record<string, ShotReview>>
  readonly onReview: (shotId: string, review: ShotReview | undefined) => void
  readonly onPreview: (path: string, kind: 'image' | 'video', autoplay?: boolean) => void
  readonly onRegenerate: (shot: ShotRecord, mode: 'image' | 'video') => void
  readonly onTake: (shot: ShotRecord, takeId: string) => void
  readonly onSyncTimeline: () => void
  /** 正在重生成 / 入轨的镜头 id（按钮置灰防重复提交）。 */
  readonly busyShotId?: string
  readonly busy?: boolean
}

/** `/outputs/<文件名>`：与预览面板、画布节点同一口径。 */
function outputUrl(path: string): string {
  return `/outputs/${encodeURIComponent(path.split(/[\\/]/).pop() ?? path)}`
}

export function StoryboardGridPanel(props: StoryboardGridPanelProps) {
  const {
    t, shots, mediaByShot, columns, onColumns, reviews, onReview,
    onPreview, onRegenerate, onTake, onSyncTimeline, busyShotId, busy,
  } = props
  // 分段渲染（P1-2）：先铺满一个方阵（3 列 3 行 / 5 列 5 行），点「显示更多」再展开，
  // 避免 120 格一次全塞进 DOM。列数变了重新从首段开始。
  const [page, setPage] = useState(1)
  const totalRows = Math.max(columns, Math.ceil(shots.length / columns))
  const shownRows = Math.min(page * columns, totalRows)
  const grid = buildStoryboardGrid(shots, columns, shownRows)
  const summary = gridReviewSummary(shots, reviews)
  const hasMore = shownRows < totalRows && grid.cells.length < shots.length

  if (shots.length === 0) {
    return (
      <div className="iv-grid-wrap" data-storyboard-grid="empty">
        <div className="iv-empty" data-grid-empty="true">{t('gridEmpty')}</div>
      </div>
    )
  }

  return (
    <div className="iv-grid-wrap" data-storyboard-grid={String(shots.length)}>
      <div className="iv-grid-head">
        {/* 列数是同一组互斥选择，用 aria-pressed 的普通按钮而不是嵌套 tablist：
            外层已经是「宫格预演」页签的 tabpanel，再套一层 tab 会让读屏多出一层页签。 */}
        <div className="iv-pane-actions iv-pane-actions--lead iv-quick-tabs iv-quick-tabs--minor"
          role="group" aria-label={t('gridColumnsLabel')} data-grid-columns="true">
          {GRID_COLUMN_OPTIONS.map(option => (
            <button
              key={option}
              type="button"
              aria-pressed={columns === option}
              className={`iv-btn${columns === option ? ' is-active' : ''}`}
              data-grid-column={option}
              onClick={() => { setPage(1); onColumns(option) }}
            >
              {option}×{option}
            </button>
          ))}
        </div>
        <span className="iv-meta" data-grid-summary={shots.length}>
          {t('gridSummary')
            .replace('{n}', String(shots.length))
            .replace('{a}', String(summary.approved))
            .replace('{r}', String(summary.rejected))}
        </span>
        <button
          type="button"
          className="iv-btn iv-btn--sm"
          data-grid-sync="true"
          title={t('gridSyncHint')}
          disabled={busy === true}
          onClick={() => { onSyncTimeline() }}
        >
          <Icon name="film" size={11} />{t('gridSync')}
        </button>
      </div>

      <div className="iv-grid" data-grid-cells={grid.cells.length} style={{ gridTemplateColumns: `repeat(${grid.columns}, minmax(0, 1fr))` }}>
        {grid.cells.map(cell => {
          const entry = cell.shot
          if (entry === undefined) {
            return <div className="iv-grid-cell iv-grid-cell--empty" key={`empty-${cell.index}`} data-grid-cell-empty={cell.index} />
          }
          const shot = entry.shot
          const media = resolveGridMedia(shot, mediaByShot)
          const review = reviews[shot.id]
          const takes = shot.takes ?? []
          const generating = busyShotId === shot.id
          return (
            <div
              className={`iv-grid-cell${review === undefined ? '' : ` iv-grid-cell--${review}`}`}
              key={shot.id}
              data-grid-cell={shot.id}
              data-grid-media={media?.kind ?? 'none'}
              data-grid-review={review}
            >
              <button
                type="button"
                className="iv-grid-thumb"
                data-grid-preview={shot.id}
                title={media === undefined ? t('gridNoMedia') : t('canvasOutputPreview')}
                onClick={() => {
                  if (media === undefined) return
                  if (media.kind === 'video') onPreview(media.path, 'video', true)
                  else onPreview(media.path, 'image')
                }}
              >
                <span className="iv-grid-index" aria-hidden="true">{shot.order}</span>
                {media === undefined
                  ? <span className="iv-grid-none">{t('gridNoMedia')}</span>
                  : media.kind === 'image'
                    ? <img src={outputUrl(media.path)} alt="" loading="lazy" draggable={false} />
                    : (
                      <>
                        <video src={`${outputUrl(media.path)}#t=0.1`} preload="metadata" muted playsInline aria-hidden />
                        <i className="iv-grid-play" aria-hidden="true"><Icon name="play" size={12} /></i>
                      </>
                    )}
              </button>
              <div className="iv-grid-meta">
                <span className="iv-grid-meta-main">{t('shotName').replace('{n}', String(shot.order))}</span>
                <span className="iv-meta">{shot.shotSize ?? '—'}</span>
                <span className="iv-meta">{shot.durationSec}s</span>
              </div>
              <div className="iv-grid-actions">
                <button
                  type="button"
                  className="iv-btn iv-btn--sm"
                  data-grid-regenerate={shot.id}
                  data-grid-regenerate-mode="image"
                  disabled={busy === true || generating}
                  aria-label={t('gridRegenerateImage')}
                  title={t('gridRegenerateImage')}
                  onClick={() => { onRegenerate(shot, 'image') }}
                >
                  <Icon name="image" size={10} />
                </button>
                <button
                  type="button"
                  className="iv-btn iv-btn--sm"
                  data-grid-regenerate={shot.id}
                  data-grid-regenerate-mode="video"
                  disabled={busy === true || generating}
                  aria-label={t('gridRegenerateVideo')}
                  title={t('gridRegenerateVideo')}
                  onClick={() => { onRegenerate(shot, 'video') }}
                >
                  <Icon name="video" size={10} />
                </button>
                {/* 有两条以上 take 才出现版本选择：一条时切换没有意义，只是噪音 */}
                {takes.length < 2 ? null : (
                  <select
                    className="iv-input iv-grid-take"
                    data-grid-take={shot.id}
                    aria-label={t('gridTakeLabel')}
                    value={shot.activeTakeId ?? takes[takes.length - 1]!.id}
                    onChange={event => { onTake(shot, event.target.value) }}
                  >
                    {takes.map((item, takeIndex) => (
                      <option key={item.id} value={item.id}>{takeIndex + 1} · {item.kind}</option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  className="iv-btn iv-btn--sm"
                  data-grid-approve={shot.id}
                  aria-pressed={review === 'approved'}
                  aria-label={t('gridApprove')}
                  title={t('gridApprove')}
                  onClick={() => { onReview(shot.id, review === 'approved' ? undefined : 'approved') }}
                >
                  <Icon name="check" size={10} />
                </button>
                <button
                  type="button"
                  className="iv-btn iv-btn--sm"
                  data-grid-reject={shot.id}
                  aria-pressed={review === 'rejected'}
                  aria-label={t('gridReject')}
                  title={t('gridReject')}
                  onClick={() => { onReview(shot.id, review === 'rejected' ? undefined : 'rejected') }}
                >
                  <Icon name="x" size={10} />
                </button>
              </div>
            </div>
          )
        })}
      </div>
      {grid.hiddenShots === 0 ? null : (
        <div className="iv-meta" data-grid-truncated={grid.hiddenShots}>
          {t('gridTruncated')
            .replace('{shown}', String(grid.cells.length))
            .replace('{n}', String(shots.length))}
        </div>
      )}
      {hasMore ? (
        <div className="iv-grid-more">
          <button type="button" className="iv-btn iv-btn--sm"
            data-grid-show-more="true"
            onClick={() => { setPage(current => current + 1) }}>
            {t('gridShowMore').replace('{n}', String(Math.min(columns, totalRows - shownRows)))}
          </button>
        </div>
      ) : null}
    </div>
  )
}
