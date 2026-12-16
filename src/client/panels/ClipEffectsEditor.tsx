/**
 * P1-3 片段表现力编辑：**片段属性关键帧**、**调色**、**字幕预设**。
 *
 * 三块都只在片段检查器里出现，纯粹是「改数据」的受控组件：
 * 校验仍在域层（`clip-effects.ts`），这里只负责把越界输入挡在写回之前，
 * 免得用户敲一个 999 就触发宿主校验失败。
 */
import type { ReactElement } from 'react'
import { Icon } from '../icons.tsx'
import {
  COLOR_GRADE_DEFAULTS, COLOR_GRADE_RANGES, COLOR_PRESETS, KEYFRAME_LIMITS, KEYFRAME_PROPS, SUBTITLE_PRESETS,
  applySubtitlePreset, subtitlePresetOf, type ClipColorGrade, type ClipKeyframe, type ColorPreset,
  type KeyframeProp, type SubtitlePresetId,
} from '../../workbench/clip-effects.ts'
import type { SubtitleStyle, TrackKind } from '../../workbench/timeline.ts'
import type { WorkbenchLocaleKey } from '../locales.ts'

type Translate = (key: WorkbenchLocaleKey) => string

/** 把输入框文本夹到范围内；非法输入返回 undefined（调用方直接忽略这次编辑）。 */
function clamp(value: string, min: number, max: number, step = 1): number | undefined {
  if (value.trim() === '') return undefined
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return undefined
  const bounded = Math.min(max, Math.max(min, parsed))
  return Math.round(bounded / step) * step
}

/** 把一行里的某个属性换成新值（其余属性原样保留）。 */
function replaceProp(row: ClipKeyframe, prop: KeyframeProp, value: number): ClipKeyframe {
  const next: { atMs: number } & Partial<Record<KeyframeProp, number>> = { ...row }
  next[prop] = value
  return next
}

/** 抹掉某个属性（稀疏曲线：这一帧不再定义它），缓动与其它属性保留。 */
function removeProp(row: ClipKeyframe, prop: KeyframeProp): ClipKeyframe {
  const next: { atMs: number; ease?: ClipKeyframe['ease'] } & Partial<Record<KeyframeProp, number>> = {
    atMs: row.atMs,
    ...row.ease === undefined ? {} : { ease: row.ease },
  }
  for (const key of KEYFRAME_PROPS) {
    if (key === prop) continue
    const value = row[key]
    if (value !== undefined) next[key] = value
  }
  return next
}

/** 换掉某一帧的缓动；选「线性」就把字段删掉（旧文档口径：缺省 = 线性）。 */
function replaceEase(row: ClipKeyframe, value: string): ClipKeyframe {
  if (value === 'in' || value === 'out' || value === 'in-out') return { ...row, ease: value }
  const { ease: _dropped, ...rest } = row
  return rest
}

/** 音频片段只有音量可做自动化；视频片段才有变换与不透明度。 */
const PROPS_BY_KIND: Record<'video' | 'audio', { prop: KeyframeProp; label: WorkbenchLocaleKey; min: number; max: number; step: number }[]> = {
  video: [
    { prop: 'scale', label: 'kfScale', min: KEYFRAME_LIMITS.scale.min, max: KEYFRAME_LIMITS.scale.max, step: 0.05 },
    { prop: 'opacity', label: 'kfOpacity', min: KEYFRAME_LIMITS.opacity.min, max: KEYFRAME_LIMITS.opacity.max, step: 0.05 },
    { prop: 'x', label: 'kfOffsetX', min: KEYFRAME_LIMITS.offset.min, max: KEYFRAME_LIMITS.offset.max, step: 1 },
    { prop: 'y', label: 'kfOffsetY', min: KEYFRAME_LIMITS.offset.min, max: KEYFRAME_LIMITS.offset.max, step: 1 },
  ],
  audio: [
    { prop: 'volume', label: 'kfVolume', min: KEYFRAME_LIMITS.volume.min, max: KEYFRAME_LIMITS.volume.max, step: 0.05 },
  ],
}

interface ClipKeyframesEditorProps {
  readonly kind: TrackKind
  /** 片段在时间轴上占用的时长（变速折算后），关键帧时间不得超过它。 */
  readonly durationMs: number
  /** 播放头相对片段起点的位置（用于「在播放头加一帧」）。 */
  readonly playheadMs?: number
  readonly keyframes: readonly ClipKeyframe[] | undefined
  readonly onChange: (next: ClipKeyframe[]) => void
  readonly t: Translate
}

/**
 * 关键帧编辑：一行一帧，值为空表示「该属性这一帧没有定义」。
 *
 * 稀疏是关键设计：允许只在第 0ms 设不透明度、第 800ms 设缩放，
 * 两条曲线各走各的（与 `keyframeExpression` 的插值口径一致）。
 */
export function ClipKeyframesEditor({ kind, durationMs, playheadMs, keyframes, onChange, t }: ClipKeyframesEditorProps) {
  if (kind === 'subtitle') return null
  const rows = keyframes ?? []
  const props = PROPS_BY_KIND[kind === 'audio' ? 'audio' : 'video']
  const at = playheadMs === undefined ? Math.round(durationMs / 2) : Math.round(Math.min(durationMs, Math.max(0, playheadMs)))

  const addRow = (): void => {
    // 同一时间点不允许两帧（域层会拒）；已经在播放头上有帧就什么都不做
    if (rows.some(row => row.atMs === at)) return
    if (rows.length >= KEYFRAME_LIMITS.count) return
    // 新帧只带一个「不改变画面」的属性（不透明度/音量 = 1）：
    // 稀疏是这套模型的关键——加一帧只为设缩放，不该顺手把不透明度也钉死。
    const seeded: ClipKeyframe = {
      atMs: at,
      ...kind === 'audio' ? { volume: 1 } : { opacity: 1 },
    }
    onChange([...rows, seeded].sort((left, right) => left.atMs - right.atMs))
  }

  return (
    <div className="iv-kf" data-timeline-keyframes={rows.length}>
      <div className="iv-kf-head">
        <span className="iv-kf-title">{t('kfTitle')}</span>
        <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm" data-timeline-kf-add="true"
          aria-label={t('kfAdd')} title={t('kfAddHint')}
          disabled={rows.length >= KEYFRAME_LIMITS.count || rows.some(row => row.atMs === at)}
          onClick={addRow}>
          <Icon name="plus" size={11} />{t('kfAdd')}
        </button>
      </div>
      {rows.length === 0
        ? <p className="iv-meta iv-kf-empty">{t('kfEmpty')}</p>
        : (
          <div className="iv-kf-rows">
            <div className="iv-kf-row iv-kf-row--head">
              <span>{t('kfTime')}</span>
              {props.map(item => <span key={item.prop}>{t(item.label)}</span>)}
              <span className="iv-kf-ease-col">{t('kfEase')}</span>
              <span />
            </div>
            {rows.map((row, index) => (
              <div className="iv-kf-row" key={`${row.atMs}-${index}`} data-timeline-kf-row={row.atMs}>
                <input type="number" className="iv-input" min={0} max={durationMs} step={10}
                  value={row.atMs} aria-label={`${t('kfTime')} ${index + 1}`}
                  data-timeline-kf-field="atMs"
                  onChange={event => {
                    const next = clamp(event.target.value, 0, durationMs, 10)
                    // 撞时间就忽略这次编辑（比静默合并更可预期）
                    if (next === undefined || rows.some((other, position) => position !== index && other.atMs === next)) return
                    onChange(rows
                      .map((item, position) => (position === index ? { ...item, atMs: next } : item))
                      .sort((left, right) => left.atMs - right.atMs))
                  }} />
                {props.map(item => (
                  <input key={item.prop} type="number" className="iv-input"
                    min={item.min} max={item.max} step={item.step}
                    value={row[item.prop] ?? ''}
                    placeholder="—"
                    aria-label={`${t(item.label)} ${index + 1}`}
                    data-timeline-kf-field={item.prop}
                    onChange={event => {
                      if (event.target.value.trim() === '') {
                        // 清空 = 移除该属性（稀疏曲线），而不是写成 0
                        onChange(rows.map((value, position) => (position === index ? removeProp(row, item.prop) : value)))
                        return
                      }
                      const next = clamp(event.target.value, item.min, item.max, item.step)
                      if (next === undefined) return
                      onChange(rows.map((value, position) => (position === index ? replaceProp(row, item.prop, next) : value)))
                    }} />
                ))}
                <select className="iv-select iv-select--sm iv-kf-ease" data-timeline-kf-field="ease"
                  aria-label={`${t('kfEase')} ${index + 1}`}
                  value={row.ease ?? ''}
                  onChange={event => {
                    const value = event.target.value
                    onChange(rows.map((item, position) => (position === index ? replaceEase(row, value) : item)))
                  }}>
                  <option value=''>{t('kfEaseLinear')}</option>
                  <option value="in">{t('kfEaseIn')}</option>
                  <option value="out">{t('kfEaseOut')}</option>
                  <option value="in-out">{t('kfEaseInOut')}</option>
                </select>
                <button type="button" className="iv-btn iv-btn--ghost iv-btn--sm" data-timeline-kf-remove={row.atMs}
                  aria-label={`${t('remove')} ${index + 1}`} title={t('remove')}
                  onClick={() => { onChange(rows.filter((_value, position) => position !== index)) }}>
                  <Icon name="x" size={11} />
                </button>
              </div>
            ))}
          </div>
        )}
      <p className="iv-meta iv-kf-hint">{t('kfHint')}</p>
    </div>
  )
}

interface ClipColorEditorProps {
  readonly color: ClipColorGrade | undefined
  readonly onChange: (next: ClipColorGrade | undefined) => void
  readonly t: Translate
}

/** 调色：预设 look + 四个手动旋钮；全部回到默认值就把字段删掉（旧工程字节不变）。 */
export function ClipColorEditor({ color, onChange, t }: ClipColorEditorProps) {
  const write = (patch: Partial<ClipColorGrade>): void => {
    const merged: ClipColorGrade = { ...color, ...patch }
    const next: {
      preset?: ColorPreset
      brightness?: number
      contrast?: number
      saturation?: number
      hue?: number
      lutFile?: string
    } = {}
    if (merged.preset !== undefined && merged.preset !== 'none') next.preset = merged.preset
    const lut = merged.lutFile?.trim() ?? ''
    if (lut !== '') next.lutFile = lut
    // 恒等值不落库：否则「拖回来又拖走」会在文档里留下一个没意义的字段
    for (const key of ['brightness', 'contrast', 'saturation', 'hue'] as const) {
      const value = merged[key]
      if (value !== undefined && value !== COLOR_GRADE_DEFAULTS[key]) next[key] = value
    }
    onChange(Object.keys(next).length === 0 ? undefined : next)
  }
  const field = (key: 'brightness' | 'contrast' | 'saturation' | 'hue', label: WorkbenchLocaleKey): ReactElement => {
    const range = COLOR_GRADE_RANGES[key]
    return (
      <label className="iv-clip-ins-field iv-clip-ins-field--tight">
        <span>{t(label)}</span>
        <input type="number" className="iv-input" min={range.min} max={range.max}
          step={key === 'hue' ? 1 : 0.05}
          value={color?.[key] ?? COLOR_GRADE_DEFAULTS[key]}
          aria-label={t(label)}
          data-timeline-color-field={key}
          onChange={event => {
            const next = clamp(event.target.value, range.min, range.max, key === 'hue' ? 1 : 0.001)
            if (next === undefined) return
            write({ [key]: next })
          }} />
      </label>
    )
  }
  return (
    <>
      <label className="iv-clip-ins-field">
        <span>{t('colorPreset')}</span>
        <select className="iv-select" data-timeline-color-preset="true"
          value={color?.preset ?? 'none'} aria-label={t('colorPreset')}
          onChange={event => { write({ preset: event.target.value as ColorPreset }) }}>
          {COLOR_PRESETS.map(preset => (
            <option key={preset} value={preset}>{t(`colorPreset_${preset}` as WorkbenchLocaleKey)}</option>
          ))}
        </select>
      </label>
      {field('brightness', 'colorBrightness')}
      {field('contrast', 'colorContrast')}
      {field('saturation', 'colorSaturation')}
      {field('hue', 'colorHue')}
      <label className="iv-clip-ins-field iv-clip-ins-field--tight">
        <span>{t('colorLut')}</span>
        <input type="text" className="iv-input" placeholder="look.cube"
          value={color?.lutFile ?? ''} aria-label={t('colorLut')} title={t('colorLutHint')}
          data-timeline-color-lut="true"
          onChange={event => { write({ lutFile: event.target.value.trim() === '' ? undefined : event.target.value.trim() }) }} />
      </label>
    </>
  )
}

interface SubtitleStylePresetsProps {
  readonly style: SubtitleStyle | undefined
  readonly onChange: (next: SubtitleStyle) => void
  readonly t: Translate
}

/** 字幕预设 + 描边 / 底色：点预设整组覆盖样式字段（字号与位置保留）。 */
export function SubtitleStylePresets({ style, onChange, t }: SubtitleStylePresetsProps) {
  // 判定收在域层（`subtitlePresetOf`）：单条高亮与「套用到全部」共用同一份口径。
  const active: SubtitlePresetId = subtitlePresetOf(style)
  return (
    <>
      <div className="iv-preset-row" data-timeline-subtitle-presets="true">
        <span className="iv-clip-ins-field-label">{t('subtitlePreset')}</span>
        {SUBTITLE_PRESETS.map(preset => (
          <button key={preset.id} type="button"
            className={`iv-btn iv-btn--sm${active === preset.id ? ' iv-btn--on' : ''}`}
            data-timeline-subtitle-preset={preset.id}
            aria-pressed={active === preset.id}
            title={t(`subtitlePreset_${preset.id}` as WorkbenchLocaleKey)}
            onClick={() => { onChange(applySubtitlePreset(style, preset.id)) }}>
            {t(`subtitlePreset_${preset.id}` as WorkbenchLocaleKey)}
          </button>
        ))}
      </div>
      <label className="iv-clip-ins-field iv-clip-ins-field--tight">
        <span>{t('subtitleOutline')}</span>
        <input type="number" className="iv-input" min={0} max={20} step={1}
          value={style?.outlineWidth ?? 0} aria-label={t('subtitleOutline')}
          data-timeline-subtitle-outline="true"
          onChange={event => {
            const width = clamp(event.target.value, 0, 20, 1)
            if (width === undefined) return
            onChange({
              ...style,
              ...width === 0 ? { outlineWidth: undefined } : { outlineWidth: width, outlineColor: style?.outlineColor ?? '#000000' },
            })
          }} />
      </label>
      <label className="iv-clip-ins-field iv-clip-ins-field--tight">
        <span>{t('subtitleOutlineColor')}</span>
        <input type="color" className="iv-color" value={style?.outlineColor ?? '#000000'}
          aria-label={t('subtitleOutlineColor')} data-timeline-subtitle-outline-color="true"
          onChange={event => { onChange({ ...style, outlineWidth: style?.outlineWidth ?? 4, outlineColor: event.target.value }) }} />
      </label>
      <label className="iv-clip-ins-field iv-clip-ins-field--tight">
        <span>{t('subtitleBackground')}</span>
        <span className="iv-inline-check">
          <input type="checkbox" data-timeline-subtitle-background="true"
            checked={style?.backgroundColor !== undefined} aria-label={t('subtitleBackground')}
            onChange={event => {
              onChange({
                ...style,
                ...event.target.checked
                  ? { backgroundColor: style?.backgroundColor ?? '#000000', backgroundOpacity: style?.backgroundOpacity ?? 0.6 }
                  : { backgroundColor: undefined, backgroundOpacity: undefined },
              })
            }} />
          <input type="color" className="iv-color" value={style?.backgroundColor ?? '#000000'}
            disabled={style?.backgroundColor === undefined} aria-label={`${t('subtitleBackground')} ${t('styleColor')}`}
            onChange={event => { onChange({ ...style, backgroundColor: event.target.value }) }} />
        </span>
      </label>
      <label className="iv-clip-ins-field iv-clip-ins-field--tight">
        <span>{t('subtitleBackgroundOpacity')}</span>
        <input type="number" className="iv-input" min={0} max={1} step={0.05}
          value={style?.backgroundOpacity ?? 0.6} aria-label={t('subtitleBackgroundOpacity')}
          data-timeline-subtitle-background-opacity="true"
          disabled={style?.backgroundColor === undefined}
          onChange={event => {
            const opacity = clamp(event.target.value, 0, 1, 0.01)
            if (opacity === undefined) return
            onChange({ ...style, backgroundOpacity: opacity })
          }} />
      </label>
      <label className="iv-clip-ins-field iv-clip-ins-field--tight">
        <span>{t('subtitleFontFile')}</span>
        <input type="text" className="iv-input" placeholder="C:\\Windows\\Fonts\\msyh.ttc"
          value={style?.fontFile ?? ''} aria-label={t('subtitleFontFile')} title={t('subtitleFontFileHint')}
          data-timeline-subtitle-font-file="true"
          onChange={event => {
            const next = event.target.value.trim()
            onChange({ ...style, ...next === '' ? { fontFile: undefined } : { fontFile: next } })
          }} />
      </label>
    </>
  )
}
