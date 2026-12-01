import { Icon, ICONS } from './icons'
import { convertFileSrc } from '@tauri-apps/api/core'
import { type MouseEvent, type ReactNode, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { Image } from './galleryTypes'
import { type Arrow, layout, neighbor, visible, within } from './layout'
import { enclose, type Selection } from './selection'
import './Masonry.css'

type Props = {
  root: string
  images: Image[]
  scrollKey: unknown
  scrollTo?: number
  onScrolled?: (top: number) => void
  empty: string
  thumbWidth: number
  sections?: { start: number; header: ReactNode }[]
  selected: Set<number>
  onSelect: (id: number | null, e: MouseEvent) => void
  onEnclose: (selection: Selection) => void
  onOpen: () => void
  onContextMenu?: (id: number, e: MouseEvent) => void
  onDragStart?: (id: number, e: React.DragEvent) => void
  active: number | null
  reveal: { id: number } | null
  keys: boolean
  onMove: (id: number) => void
}

const ARROWS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])
const DRAG_START = 4

type Point = { x: number; y: number }

export default function Masonry({
  root,
  images,
  scrollKey,
  scrollTo,
  onScrolled,
  empty,
  thumbWidth,
  sections,
  selected,
  onSelect,
  onEnclose,
  onContextMenu,
  onDragStart,
  onOpen,
  active,
  reveal,
  keys,
  onMove,
}: Props) {
  const ref = useRef<HTMLElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewport, setViewport] = useState({ width: 0, height: 0, gap: 0, header: 0 })

  useEffect(() => {
    const el = ref.current!
    const measure = () =>
      setViewport({
        width: el.clientWidth,
        height: el.clientHeight,
        gap: parseFloat(getComputedStyle(el).getPropertyValue('--space-2')),
        header: parseFloat(getComputedStyle(el).getPropertyValue('--size-toolbar')),
      })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const restoreScroll = useEffectEvent(() => {
    ref.current!.scrollTop = scrollTo ?? 0
  })
  useEffect(() => restoreScroll(), [scrollKey])

  const { width, height, gap, header } = viewport
  const starts = useMemo(() => sections?.map((s) => s.start), [sections])
  const l = useMemo(
    () => (width ? layout(images, width - gap * 2, thumbWidth, gap, starts && { starts, header }) : undefined),
    [images, width, gap, thumbWidth, starts, header],
  )

  const following = useRef<{ id: number } | null>(null)
  useEffect(() => {
    following.current = reveal
    if (!reveal) return
    const stop = () => (following.current = null)
    const inputs = ['pointerdown', 'keydown', 'wheel'] as const
    inputs.forEach((type) => window.addEventListener(type, stop, true))
    return () => inputs.forEach((type) => window.removeEventListener(type, stop, true))
  }, [reveal])
  useEffect(() => {
    const id = following.current?.id
    const at = id === undefined ? -1 : images.findIndex((i) => i.id === id)
    if (at < 0 || !l) return
    ref.current!.scrollTop = Math.max(0, l.y[at] + gap - (height - l.h[at]) / 2)
  }, [reveal, l, images, gap, height])

  useEffect(() => {
    if (!keys || !l) return
    const onKey = (e: KeyboardEvent) => {
      if (!ARROWS.has(e.key) || e.metaKey || e.ctrlKey || e.altKey) return
      if ((e.target as Element).closest('input, textarea, select, dialog')) return
      const at = active === null ? -1 : images.findIndex((i) => i.id === active)
      const next = at < 0 ? 0 : neighbor(l, at, e.key as Arrow)
      if (next === undefined || !images[next]) return
      e.preventDefault()
      const el = ref.current!
      const top = l.y[next] + gap
      const bottom = top + l.h[next]
      if (top < el.scrollTop) el.scrollTop = top - gap
      else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom + gap - el.clientHeight
      onMove(images[next].id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [keys, l, images, active, gap, onMove])

  const press = useRef<{ from: Point; to: Point; base: Selection; additive: boolean; moved: boolean } | null>(null)
  const [band, setBand] = useState<{ left: number; top: number; right: number; bottom: number } | null>(null)
  const [live, setLive] = useState<Selection | null>(null)
  const shownSelected = live?.ids ?? selected
  const enclosed = useRef(false)
  const frame = useRef(0)
  const toLayout = (client: Point): Point => {
    const el = ref.current!
    const r = el.getBoundingClientRect()
    return { x: client.x - r.left + el.scrollLeft - gap, y: client.y - r.top + el.scrollTop - gap }
  }
  const apply = () => {
    const p = press.current
    if (!p || !l) return
    const to = toLayout(p.to)
    const rect = {
      left: Math.min(p.from.x, to.x),
      top: Math.min(p.from.y, to.y),
      right: Math.max(p.from.x, to.x),
      bottom: Math.max(p.from.y, to.y),
    }
    const next = enclose(
      p.base,
      within(l, rect).map((i) => images[i].id),
      p.additive,
    )
    setBand(rect)
    setLive(next)
    return next
  }
  const stretch = () => {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      apply()
    })
  }
  const endBand = () => {
    press.current = null
    cancelAnimationFrame(frame.current)
    frame.current = 0
    setBand(null)
    setLive(null)
  }

  const onScroll = () => {
    const el = ref.current!
    if (press.current?.moved) stretch()
    requestAnimationFrame(() => {
      setScrollTop(el.scrollTop)
      onScrolled?.(el.scrollTop)
    })
  }

  const shown = l ? visible(l, scrollTop - gap - height, scrollTop - gap + height * 2) : []

  return (
    <main
      ref={ref}
      className="gallery__list"
      aria-label="画像の一覧"
      onScroll={onScroll}
      onPointerDown={(e) => {
        const el = ref.current!
        const target = e.target as HTMLElement
        if (e.button !== 0 || e.ctrlKey || target.dataset.id || target.closest('.list__section') || !l) return
        if (e.clientX - el.getBoundingClientRect().left >= el.clientWidth) return
        const at = { x: e.clientX, y: e.clientY }
        press.current = {
          from: toLayout(at),
          to: at,
          base: { ids: selected, anchor: active },
          additive: e.metaKey || e.shiftKey,
          moved: false,
        }
        el.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const p = press.current
        if (!p) return
        p.to = { x: e.clientX, y: e.clientY }
        const to = toLayout(p.to)
        p.moved ||= Math.hypot(to.x - p.from.x, to.y - p.from.y) >= DRAG_START
        if (p.moved) stretch()
      }}
      onPointerUp={() => {
        enclosed.current = !!press.current?.moved
        const last = enclosed.current && apply()
        endBand()
        if (last) onEnclose(last)
      }}
      onPointerCancel={endBand}
      onClick={(e) => {
        if (enclosed.current) return void (enclosed.current = false)
        const id = (e.target as HTMLElement).dataset.id
        onSelect(id ? Number(id) : null, e)
      }}
      onContextMenu={(e) => {
        const id = (e.target as HTMLElement).dataset.id
        if (id && onContextMenu) onContextMenu(Number(id), e)
      }}
      onDragStart={(e) => {
        const id = (e.target as HTMLElement).dataset.id
        if (id && onDragStart) onDragStart(Number(id), e)
      }}
      onDoubleClick={(e) => (e.target as HTMLElement).dataset.id && !e.shiftKey && !e.metaKey && onOpen()}
    >
      {images.length === 0 ? (
        <p className="list__empty">{empty}</p>
      ) : (
        l && (
          <div className="list__canvas" style={{ height: l.height + gap * 2 }}>
            {sections?.map(
              (section, k) =>
                Math.abs(l.headers[k] - scrollTop) < height * 2 && (
                  <div
                    key={section.start}
                    className={k ? 'list__section' : 'list__section list__section--first'}
                    style={{ width: width - gap * 2, transform: `translate(${gap}px, ${l.headers[k] + gap}px)` }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {section.header}
                  </div>
                ),
            )}
            {band && (
              <div
                className="list__band"
                style={{
                  width: band.right - band.left,
                  height: band.bottom - band.top,
                  transform: `translate(${band.left + gap}px, ${band.top + gap}px)`,
                }}
              />
            )}
            {shown.map((i) => [
              <img
                key={images[i].id}
                className={shownSelected.has(images[i].id) ? 'list__thumb list__thumb--selected' : 'list__thumb'}
                src={convertFileSrc(`${root}/.kura/thumbs/${images[i].hash}.jpg`)}
                alt={images[i].file_name}
                decoding="async"
                data-id={images[i].id}
                style={{
                  width: l.columnWidth,
                  height: l.h[i],
                  transform: `translate(${l.x[i] + gap}px, ${l.y[i] + gap}px)`,
                  background: images[i].color,
                }}
              />,
              shownSelected.has(images[i].id) && (
                <span
                  key={`check${images[i].id}`}
                  className="list__check"
                  aria-hidden="true"
                  style={{ transform: `translate(${l.x[i] + gap}px, ${l.y[i] + gap}px)` }}
                >
                  <Icon d={ICONS.check} size={12} />
                </span>
              ),
            ])}
          </div>
        )
      )}
    </main>
  )
}
