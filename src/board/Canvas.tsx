import { convertFileSrc } from '@tauri-apps/api/core'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useContextMenu } from '../contextMenu'
import { Icon, ICONS } from '../icons'
import {
  anchorOf,
  angleOf,
  bounds,
  centerOf,
  cropOf,
  fitView,
  intersects,
  pinned,
  resizeFactor,
  scaleAbout,
  snap,
  toBoard,
  turned,
  visible,
  zoomAt,
  type Box,
  type Corner,
  type Point,
} from './geometry'
import { restack, type Restack } from './stack'
import { IMAGE_DRAG, readDragged } from '../imageDrag'
import type { Board, Geometry, Item, Viewport } from './types'

const STATUS = { trashed: 'ゴミ箱にあります', missing: '見つからない', deleted: '削除された画像' } as const

const FIT_MARGIN = 48
const DRAG_START = 3
const MIN_SIDE = 16
// ホイールの動き1あたりの倍率の変わり方。ピンチは動きが小さく届くので強くする
const WHEEL_ZOOM = 0.002
const PINCH_ZOOM = 0.01
const WHEEL_MAX = 100
const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se']
const RESTACKS: [Restack, string][] = [
  ['front', '最前面へ'],
  ['forward', '1つ前へ'],
  ['backward', '1つ後ろへ'],
  ['back', '最背面へ'],
]
const EDITS: {
  label: string
  checked?: (g: Geometry) => boolean
  enabled?: (g: Geometry) => boolean
  to?: (g: Geometry) => Geometry
}[] = [
  { label: '左右反転', checked: (g) => g.flipped, to: (g) => pinned(g, { ...g, flipped: !g.flipped }) },
  { label: 'グレースケール', checked: (g) => g.grayscale, to: (g) => ({ ...g, grayscale: !g.grayscale }) },
  { label: '右へ90度回転', to: (g) => turned(g, g.rotation + 90) },
  { label: '回転をリセット', enabled: (g) => g.rotation !== 0, to: (g) => turned(g, 0) },
  { label: 'トリミング' },
  { label: 'トリミングを解除', enabled: (g) => g.crop !== null, to: (g) => ({ ...g, crop: null }) },
]
const NOT_CANVAS = 'input, textarea, select, button, [contenteditable], dialog, [popover]'

type Gesture = { pointer: number; start: Point } & (
  | { kind: 'move'; to: Point; collapse: number | null }
  | { kind: 'marquee'; to: Point; base: number[] }
  | { kind: 'pan'; from: Viewport }
  | { kind: 'resize'; corner: Corner; box: Box; factor: number }
  | { kind: 'rotate'; about: Point; from: number; rotation: number }
  | { kind: 'crop'; to: Point }
)

// WebKit がトラックパッドのピンチで出すイベント。標準の型にはない
type GestureEvent = Event & { scale: number; clientX?: number; clientY?: number }

export default function Canvas({
  board,
  paths,
  viewport,
  selected,
  fit,
  locked,
  onViewport,
  onFitted,
  onSelect,
  onGeometry,
  onRemove,
  onUndo,
  onRedo,
  onRestack,
  onArrange,
  onReveal,
  onDropImages,
  hideMode,
}: {
  board: Board
  paths: Record<number, string>
  viewport: Viewport
  selected: Set<number>
  fit: number[] | null
  hideMode: boolean
  locked: () => boolean
  onViewport: (update: (viewport: Viewport) => Viewport) => void
  onFitted: () => void
  onSelect: (ids: number[]) => void
  onGeometry: (changed: Map<number, Geometry>) => void
  onRemove: () => void
  onUndo: () => void
  onRedo: () => void
  onRestack: (to: Restack) => void
  onArrange: () => void
  onReveal: (imageId: number) => void
  onDropImages: (imageIds: number[], at: Point) => void
}) {
  const ref = useRef<HTMLElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [gesture, setGesture] = useState<Gesture | null>(null)
  const [space, setSpace] = useState(false)
  const [cropping, setCropping] = useState<number | null>(null)
  const pointer = useRef<Point | null>(null)
  const menu = useContextMenu()

  useLayoutEffect(() => {
    const el = ref.current!
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight })
    // 最初は ResizeObserver の通知を待たずに測る。待つと、それまで大きさ 0 のキャンバスとして配置を置いてしまう
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (!fit || !size.width) return
    const box = bounds(board.items.filter((i) => fit.includes(i.id)).map((i) => i.geometry))
    if (box) onViewport(() => fitView(box, size, FIT_MARGIN))
    onFitted()
  }, [fit, size, board.items, onViewport, onFitted])

  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = ref.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  // React の onWheel は preventDefault できない登録になるので、自分で登録する
  useEffect(() => {
    const el = ref.current!
    const zoom = (at: Point, factor: number) => {
      if (!locked()) onViewport((v) => zoomAt(v, size, at, factor))
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const delta = Math.max(-WHEEL_MAX, Math.min(WHEEL_MAX, e.deltaY))
      zoom(local(e), Math.exp(-delta * (e.ctrlKey ? PINCH_ZOOM : WHEEL_ZOOM)))
    }
    // scale はピンチを始めてからの倍率なので、前の値との比を使う
    let last = 1
    const pinch = (e: Event) => {
      e.preventDefault()
      const g = e as GestureEvent
      if (e.type === 'gesturestart') last = 1
      const at =
        g.clientX === undefined || g.clientY === undefined
          ? (pointer.current ?? { x: size.width / 2, y: size.height / 2 })
          : local({ clientX: g.clientX, clientY: g.clientY })
      zoom(at, g.scale / last)
      last = g.scale
    }
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('gesturestart', pinch)
    el.addEventListener('gesturechange', pinch)
    return () => {
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('gesturestart', pinch)
      el.removeEventListener('gesturechange', pinch)
    }
  }, [size, locked, onViewport])

  const keys = useRef({ board, selected, gesture, cropping, locked, onSelect, onRemove, onUndo, onRedo })
  keys.current = { board, selected, gesture, cropping, locked, onSelect, onRemove, onUndo, onRedo }
  useEffect(() => {
    const outside = (e: KeyboardEvent) =>
      (e.target instanceof Element && e.target.closest(NOT_CANVAS) !== null) ||
      document.querySelector('dialog[open], :popover-open') !== null
    const down = (e: KeyboardEvent) => {
      if (outside(e)) return
      const k = keys.current
      if (e.key === 'Escape' && k.cropping !== null && !k.gesture) return setCropping(null)
      const select = e.key === 'a' && e.metaKey && !e.shiftKey && !e.altKey
      // ⇧ を押していると、キーの文字は大文字で届くことがある
      const undo = e.key.toLowerCase() === 'z' && e.metaKey && !e.altKey
      // Mac の delete キーは Backspace として届く
      const remove = e.key === 'Delete' || e.key === 'Backspace'
      if (e.code !== 'Space' && !select && !undo && !remove) return
      // 何もしないと、Space はスクロール、Backspace は前のページへ戻る操作になり、⌘A と ⌘Z はメニューの項目から
      // もう一度届く（src/editMenu.ts）。編集を受け付けない間も止める
      e.preventDefault()
      if (e.code === 'Space') setSpace(true)
      else if (k.locked()) return
      else if (select) k.onSelect(k.board.items.map((i) => i.id))
      else if (undo) {
        if (!k.gesture) (e.shiftKey ? k.onRedo : k.onUndo)()
      } else if (k.selected.size) k.onRemove()
    }
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpace(false)
    // ほかのウィンドウで Space を離すと keyup が届かない
    const blur = () => setSpace(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [])

  const toScreen = (x: number, y: number) => ({
    left: size.width / 2 + (x - viewport.x) * viewport.scale,
    top: size.height / 2 + (y - viewport.y) * viewport.scale,
  })

  const chosen = board.items.filter((i) => selected.has(i.id))
  const one = chosen.length === 1 ? chosen[0] : null
  const veiled = (item: Item) => hideMode && item.source.hidden
  const editable = one?.source.status === 'available' && !veiled(one) ? one : null
  useEffect(() => {
    if (cropping !== null && editable?.id !== cropping) setCropping(null)
  }, [cropping, editable])

  function live(item: Item): Geometry {
    const g = item.id === cropping ? { ...item.geometry, crop: null } : item.geometry
    if (!gesture || !selected.has(item.id)) return g
    if (gesture.kind === 'rotate') return turned(g, gesture.rotation)
    if (gesture.kind === 'move')
      return {
        ...g,
        x: g.x + (gesture.to.x - gesture.start.x) / viewport.scale,
        y: g.y + (gesture.to.y - gesture.start.y) / viewport.scale,
      }
    if (gesture.kind === 'resize') return scaleAbout(g, anchorOf(gesture.box, gesture.corner), gesture.factor)
    return g
  }

  function down(e: React.PointerEvent<HTMLElement>) {
    if (gesture || locked()) return
    // control＋クリックは右クリックとして届く。メニューを出すだけにして、選択をまとめ直したり動かしたりしない
    if (e.ctrlKey && e.button === 0) return
    const pan = e.button === 1 || (e.button === 0 && space)
    if (!pan && e.button !== 0) return
    const target = e.target as Element
    const base = { pointer: e.pointerId, start: local(e) }
    const begin = (g: Gesture) => {
      e.currentTarget.setPointerCapture(e.pointerId)
      setGesture(g)
    }
    if (pan) return begin({ ...base, kind: 'pan', from: viewport })
    if (cropping !== null) return begin({ ...base, kind: 'crop', to: base.start })

    if (editable && target.closest('[data-rotate]')) {
      const about = centerOf(editable.geometry)
      const from = angleOf(about, toBoard(viewport, size, base.start))
      return begin({ ...base, kind: 'rotate', about, from, rotation: editable.geometry.rotation })
    }
    const corner = target.closest<HTMLElement>('[data-corner]')?.dataset.corner as Corner | undefined
    const box = bounds(chosen.map((i) => i.geometry))
    if (corner && box) return begin({ ...base, kind: 'resize', corner, box, factor: 1 })

    const add = e.metaKey || e.shiftKey
    const hit = target.closest<HTMLElement>('[data-id]')
    if (!hit) {
      const kept = add ? [...selected] : []
      onSelect(kept)
      return begin({ ...base, kind: 'marquee', to: base.start, base: kept })
    }
    const id = Number(hit.dataset.id)
    const was = selected.has(id)
    if (add && was) return onSelect([...selected].filter((s) => s !== id))
    if (add) onSelect([...selected, id])
    else if (!was) onSelect([id])
    begin({ ...base, kind: 'move', to: base.start, collapse: !add && was && selected.size > 1 ? id : null })
  }

  function move(e: React.PointerEvent<HTMLElement>) {
    const at = local(e)
    pointer.current = at
    if (gesture?.pointer !== e.pointerId) return
    const dx = at.x - gesture.start.x
    const dy = at.y - gesture.start.y
    if (gesture.kind === 'pan') {
      const { from } = gesture
      onViewport(() => ({ ...from, x: from.x - dx / from.scale, y: from.y - dy / from.scale }))
    } else if (gesture.kind === 'rotate') {
      const to = one!.geometry.rotation + angleOf(gesture.about, toBoard(viewport, size, at)) - gesture.from
      setGesture({ ...gesture, rotation: e.shiftKey ? snap(to) : to })
    } else if (gesture.kind === 'resize') {
      const longer = Math.max(gesture.box.right - gesture.box.left, gesture.box.bottom - gesture.box.top)
      const min = MIN_SIDE / (longer * viewport.scale)
      setGesture({
        ...gesture,
        factor: resizeFactor(gesture.box, gesture.corner, toBoard(viewport, size, at), Math.min(min, 1)),
      })
    } else if (gesture.to !== gesture.start || Math.hypot(dx, dy) >= DRAG_START) {
      setGesture({ ...gesture, to: at })
      if (gesture.kind === 'marquee') {
        const a = toBoard(viewport, size, gesture.start)
        const b = toBoard(viewport, size, at)
        const box = {
          left: Math.min(a.x, b.x),
          top: Math.min(a.y, b.y),
          right: Math.max(a.x, b.x),
          bottom: Math.max(a.y, b.y),
        }
        const hits = board.items.filter((i) => intersects(box, i.geometry)).map((i) => i.id)
        onSelect([...new Set([...gesture.base, ...hits])])
      }
    }
  }

  function up(e: React.PointerEvent<HTMLElement>, cancelled = false) {
    if (gesture?.pointer !== e.pointerId) return
    setGesture(null)
    if (cancelled) return
    if (gesture.kind === 'crop') {
      setCropping(null)
      const crop = gesture.to !== gesture.start && one ? cropTo(one, gesture.start, gesture.to) : null
      if (crop) onGeometry(new Map([[one!.id, { ...one!.geometry, crop }]]))
      return
    }
    const changed =
      (gesture.kind === 'move' && gesture.to !== gesture.start) ||
      (gesture.kind === 'resize' && gesture.factor !== 1) ||
      (gesture.kind === 'rotate' && live(one!).rotation !== one!.geometry.rotation)
    if (changed) onGeometry(new Map(chosen.map((i) => [i.id, live(i)])))
    else if (gesture.kind === 'move' && gesture.collapse !== null) onSelect([gesture.collapse])
  }

  const cropTo = (item: Item, a: Point, b: Point) =>
    cropOf(live(item), toBoard(viewport, size, a), toBoard(viewport, size, b))

  function context(e: React.MouseEvent) {
    const hit = (e.target as Element).closest<HTMLElement>('[data-id]')
    if (!hit) return
    e.preventDefault()
    if (gesture || locked() || cropping !== null) return
    const id = Number(hit.dataset.id)
    if (!selected.has(id)) onSelect([id])
    menu.setAt({ x: e.clientX, y: e.clientY })
  }

  function place(g: Geometry) {
    const v = visible(g)
    const k = viewport.scale
    return {
      ...toScreen(v.left, v.top),
      width: (v.right - v.left) * k,
      height: (v.bottom - v.top) * k,
      transform: g.rotation ? `rotate(${g.rotation}deg)` : undefined,
      transformOrigin: `${(g.x + (g.width * g.scale) / 2 - v.left) * k}px ${(g.y + (g.height * g.scale) / 2 - v.top) * k}px`,
    }
  }

  const frame = cropping === null ? bounds(chosen.map(live)) : null
  const frameAt = frame && toScreen(frame.left, frame.top)
  const preview =
    gesture?.kind === 'crop' && gesture.to !== gesture.start && one ? cropTo(one, gesture.start, gesture.to) : null
  const classes = ['board__canvas']
  if (space || gesture?.kind === 'pan') classes.push('board__canvas--pan')

  return (
    <>
      <main
        ref={ref}
        className={classes.join(' ')}
        aria-label={`キャンバス：${board.name}`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={(e) => up(e)}
        onPointerCancel={(e) => up(e, true)}
        onContextMenu={context}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(IMAGE_DRAG) || locked()) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
        }}
        onDrop={(e) => {
          const ids = readDragged(e.dataTransfer.getData(IMAGE_DRAG))
          if (!ids) return
          e.preventDefault()
          onDropImages(ids, toBoard(viewport, size, local(e)))
        }}
      >
        <div className="board__items">
          {board.items.map((item) => {
            const g = live(item)
            const v = visible(g)
            const path = item.source.image_id === null ? undefined : paths[item.source.image_id]
            const status = item.source.status === 'available' ? null : STATUS[item.source.status]
            const blank = veiled(item)
            return (
              <div
                key={item.id}
                className={selected.has(item.id) ? 'board__item board__item--selected' : 'board__item'}
                role="img"
                aria-label={
                  blank ? '隠している画像' : status ? `${item.source.file_name}（${status}）` : item.source.file_name
                }
                aria-selected={selected.has(item.id)}
                data-id={item.id}
                style={{ ...place(g), zIndex: g.stack_order }}
              >
                {blank ? null : status ? (
                  <span className="board__status">
                    <span>{status}</span>
                    <span>{item.source.file_name}</span>
                  </span>
                ) : (
                  path && (
                    <img
                      className="board__image"
                      src={convertFileSrc(path)}
                      alt=""
                      draggable={false}
                      style={{
                        left: (g.x - v.left) * viewport.scale,
                        top: (g.y - v.top) * viewport.scale,
                        width: g.width * g.scale * viewport.scale,
                        height: g.height * g.scale * viewport.scale,
                        transform: g.flipped ? 'scaleX(-1)' : undefined,
                        filter: g.grayscale ? 'grayscale(1)' : undefined,
                      }}
                    />
                  )
                )}
              </div>
            )
          })}
        </div>
        {frame && frameAt && (
          <div
            className={
              chosen.length > 1 || chosen[0].geometry.rotation % 90 || gesture?.kind === 'rotate'
                ? 'board__frame board__frame--outlined'
                : 'board__frame'
            }
            style={{
              ...frameAt,
              width: (frame.right - frame.left) * viewport.scale,
              height: (frame.bottom - frame.top) * viewport.scale,
            }}
          >
            {CORNERS.map((c) => (
              <span key={c} className={`board__handle board__handle--${c}`} data-corner={c} />
            ))}
            {editable && <span className="board__handle board__handle--rotate" data-rotate title="回転" />}
          </div>
        )}
        {preview && one && <div className="board__marquee" style={place({ ...live(one), crop: preview })} />}
        {cropping !== null && <p className="board__hint">切り抜く範囲をドラッグしてください。Esc でやめます</p>}
        {gesture?.kind === 'marquee' && gesture.to !== gesture.start && (
          <div
            className="board__marquee"
            style={{
              left: Math.min(gesture.start.x, gesture.to.x),
              top: Math.min(gesture.start.y, gesture.to.y),
              width: Math.abs(gesture.to.x - gesture.start.x),
              height: Math.abs(gesture.to.y - gesture.start.y),
            }}
          />
        )}
      </main>
      {menu.at && (
        <div ref={menu.ref} className="menu" role="menu" popover="manual" style={{ top: menu.at.y, left: menu.at.x }}>
          {RESTACKS.map(([to, label]) => (
            <button
              key={to}
              type="button"
              role="menuitem"
              className="menu__item"
              disabled={!restack(board.items, selected, to)}
              onClick={() => {
                menu.setAt(null)
                onRestack(to)
              }}
            >
              {label}
            </button>
          ))}
          <hr className="menu__rule" />
          <button
            type="button"
            role="menuitem"
            className="menu__item"
            onClick={() => {
              menu.setAt(null)
              onArrange()
            }}
          >
            整列
          </button>
          <hr className="menu__rule" />
          {EDITS.map(({ label, checked, enabled, to }) => {
            const on = checked ? editable !== null && checked(editable.geometry) : undefined
            return (
              <button
                key={label}
                type="button"
                role={checked ? 'menuitemcheckbox' : 'menuitem'}
                aria-checked={on}
                className="menu__item"
                disabled={!editable || enabled?.(editable.geometry) === false}
                onClick={() => {
                  menu.setAt(null)
                  if (!editable) return
                  if (to) onGeometry(new Map([[editable.id, to(editable.geometry)]]))
                  else setCropping(editable.id)
                }}
              >
                {label}
                {on && <Icon d={ICONS.check} />}
              </button>
            )
          })}
          <hr className="menu__rule" />
          <button
            type="button"
            role="menuitem"
            className="menu__item"
            disabled={!one || one.source.image_id === null || veiled(one)}
            onClick={() => {
              menu.setAt(null)
              if (one && one.source.image_id !== null && !veiled(one)) onReveal(one.source.image_id)
            }}
          >
            ギャラリーで表示
          </button>
        </div>
      )}
    </>
  )
}
