import type { ReactNode } from 'react'
import { Icon, ICONS } from './icons'
import { ASPECTS, SKIP_REASONS, WEIGHT_MAX, type Skip, type Weights } from './similarity'
import { SORTS, type SortKey } from './sort'
import './GalleryToolbar.css'

export const THUMB_MIN = 100
export const THUMB_MAX = 320
const THUMB_STEP = 10

type Props = {
  title: string
  count: number
  unit?: string
  lead?: ReactNode
  note?: string
  sort?: SortKey
  onSort: (sort: SortKey) => void
  onSaveSmart?: () => void
  detailShown: boolean
  onToggleDetail: () => void
  children: ReactNode
}

export default function GalleryToolbar({
  title,
  count,
  unit = '枚',
  lead,
  note,
  sort,
  onSort,
  onSaveSmart,
  detailShown,
  onToggleDetail,
  children,
}: Props) {
  return (
    <div className="gallery__toolbar">
      {lead}
      <h1 className="toolbar__title">{title}</h1>
      <span className="toolbar__count">
        {count}
        {unit}
      </span>
      {note && <span className="toolbar__count">{note}</span>}
      <span className="toolbar__spacer" />
      {onSaveSmart && (
        <button type="button" className="button" onClick={onSaveSmart}>
          スマートフォルダとして保存…
        </button>
      )}
      {sort && (
        <select
          className="gallery__sort"
          aria-label="並べ替え"
          value={sort}
          onChange={(e) => onSort(e.target.value as SortKey)}
        >
          {Object.entries(SORTS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      )}
      {children}
      <button
        type="button"
        className="button button--icon"
        aria-label={detailShown ? '詳細パネルを閉じる' : '詳細パネルを開く'}
        aria-pressed={detailShown}
        title={`詳細パネルを${detailShown ? '閉じる' : '開く'}（⌘I）`}
        onClick={onToggleDetail}
      >
        <Icon d={ICONS.panelRight} />
      </button>
    </div>
  )
}

export function ThumbSlider({ width, onChange }: { width: number; onChange: (width: number) => void }) {
  return (
    <span className="toolbar__size">
      <button
        type="button"
        className="toolbar__step"
        aria-label="サムネイルを小さくする"
        disabled={width <= THUMB_MIN}
        onClick={() => onChange(Math.max(THUMB_MIN, width - THUMB_STEP))}
      >
        <Icon d={ICONS.masonryMany} />
      </button>
      <input
        className="slider"
        type="range"
        aria-label="サムネイルの大きさ"
        min={THUMB_MIN}
        max={THUMB_MAX}
        step={THUMB_STEP}
        value={width}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <button
        type="button"
        className="toolbar__step"
        aria-label="サムネイルを大きくする"
        disabled={width >= THUMB_MAX}
        onClick={() => onChange(Math.min(THUMB_MAX, width + THUMB_STEP))}
      >
        <Icon d={ICONS.masonryFew} />
      </button>
    </span>
  )
}

export function WeightSliders({
  aspects,
  skipped,
  weights,
  onChange,
  onCommit,
}: {
  aspects: string[]
  skipped: Record<string, Skip>
  weights: Weights
  onChange: (aspect: string, value: number) => void
  onCommit: () => void
}) {
  return (
    <div className="gallery__weights" role="group" aria-label="観点ごとの重み">
      {aspects.map((a) => (
        <div key={a} className="toolbar__weight">
          <span className="toolbar__weight-text">
            <label htmlFor={`weight-${a}`} className="toolbar__weight-label">
              {ASPECTS[a]?.label ?? a}
            </label>
            {ASPECTS[a] && <span id={`weight-${a}-hint`}>{ASPECTS[a].hint}</span>}
          </span>
          <input
            id={`weight-${a}`}
            aria-describedby={ASPECTS[a] ? `weight-${a}-hint` : undefined}
            className="slider"
            type="range"
            min={0}
            max={WEIGHT_MAX}
            value={weights[a]}
            onChange={(e) => onChange(a, Number(e.target.value))}
            onPointerUp={onCommit}
            onKeyUp={onCommit}
          />
        </div>
      ))}
      {Object.entries(skipped).map(([a, why]) => (
        <div key={a} className="toolbar__weight toolbar__weight--off">
          <span className="toolbar__weight-text">
            <span className="toolbar__weight-label">{ASPECTS[a]?.label ?? a}</span>
            <span>{SKIP_REASONS[why]}</span>
          </span>
        </div>
      ))}
    </div>
  )
}
