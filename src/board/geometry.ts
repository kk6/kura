import type { Geometry, Viewport } from './types'

export type Box = { left: number; top: number; right: number; bottom: number }
export type Point = { x: number; y: number }
export type Size = { width: number; height: number }
export type Corner = 'nw' | 'ne' | 'sw' | 'se'

export const MIN_ZOOM = 0.01
export const MAX_ZOOM = 64

const rotate = (p: Point, about: Point, degrees: number): Point => {
  const r = (degrees * Math.PI) / 180
  const [dx, dy] = [p.x - about.x, p.y - about.y]
  return { x: about.x + dx * Math.cos(r) - dy * Math.sin(r), y: about.y + dx * Math.sin(r) + dy * Math.cos(r) }
}

const pivot = (g: Geometry): Point => ({ x: g.x + (g.width * g.scale) / 2, y: g.y + (g.height * g.scale) / 2 })

export function visible(g: Geometry): Box {
  const [w, h] = [g.width * g.scale, g.height * g.scale]
  const c = g.crop ?? { x: 0, y: 0, width: 1, height: 1 }
  const left = g.x + (g.flipped ? 1 - c.x - c.width : c.x) * w
  const top = g.y + c.y * h
  return { left, top, right: left + c.width * w, bottom: top + c.height * h }
}

export function centerOf(g: Geometry): Point {
  const v = visible(g)
  return rotate({ x: (v.left + v.right) / 2, y: (v.top + v.bottom) / 2 }, pivot(g), g.rotation)
}

const cornersOf = (box: Box): Point[] => [
  { x: box.left, y: box.top },
  { x: box.right, y: box.top },
  { x: box.right, y: box.bottom },
  { x: box.left, y: box.bottom },
]

const around = (points: Point[]): Box => ({
  left: Math.min(...points.map((p) => p.x)),
  top: Math.min(...points.map((p) => p.y)),
  right: Math.max(...points.map((p) => p.x)),
  bottom: Math.max(...points.map((p) => p.y)),
})

export function bounds(items: Geometry[]): Box | null {
  if (!items.length) return null
  return around(items.flatMap((g) => cornersOf(visible(g)).map((p) => rotate(p, pivot(g), g.rotation))))
}

export function pinned(g: Geometry, next: Geometry): Geometry {
  const [from, to] = [centerOf(g), centerOf(next)]
  return { ...next, x: next.x + from.x - to.x, y: next.y + from.y - to.y }
}

export function turned(g: Geometry, rotation: number): Geometry {
  return pinned(g, { ...g, rotation: ((rotation % 360) + 360) % 360 })
}

export function replacedGeometry(g: Geometry, size: Size): Geometry {
  const center = centerOf(g)
  const v = visible(g)
  const scale = (v.right - v.left) / size.width
  return {
    ...g,
    ...size,
    scale,
    crop: null,
    x: center.x - (size.width * scale) / 2,
    y: center.y - (size.height * scale) / 2,
  }
}

export const snap = (degrees: number) => Math.round(degrees / 15) * 15

export const angleOf = (about: Point, point: Point) =>
  (Math.atan2(point.y - about.y, point.x - about.x) * 180) / Math.PI

export function cropOf(g: Geometry, a: Point, b: Point): NonNullable<Geometry['crop']> | null {
  const unit = (p: Point) => {
    const local = rotate(p, pivot(g), -g.rotation)
    const x = Math.min(Math.max((local.x - g.x) / (g.width * g.scale), 0), 1)
    return { x: g.flipped ? 1 - x : x, y: Math.min(Math.max((local.y - g.y) / (g.height * g.scale), 0), 1) }
  }
  const box = around([unit(a), unit(b)])
  const crop = { x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top }
  return crop.width > 0 && crop.height > 0 ? crop : null
}

const clampZoom = (scale: number) => Math.min(Math.max(scale, MIN_ZOOM), MAX_ZOOM)

export function fitView(box: Box, size: Size, margin: number): Viewport {
  const scale = Math.min(
    (size.width - margin * 2) / (box.right - box.left),
    (size.height - margin * 2) / (box.bottom - box.top),
  )
  return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2, scale: clampZoom(scale) }
}

export function toBoard(v: Viewport, size: Size, point: Point): Point {
  return { x: v.x + (point.x - size.width / 2) / v.scale, y: v.y + (point.y - size.height / 2) / v.scale }
}

export function zoomAt(v: Viewport, size: Size, point: Point, factor: number): Viewport {
  const scale = clampZoom(v.scale * factor)
  const at = toBoard(v, size, point)
  return { x: at.x - (point.x - size.width / 2) / scale, y: at.y - (point.y - size.height / 2) / scale, scale }
}

export function anchorOf(box: Box, corner: Corner): Point {
  return { x: corner.includes('w') ? box.right : box.left, y: corner.includes('n') ? box.bottom : box.top }
}

export function resizeFactor(box: Box, corner: Corner, pointer: Point, min: number): number {
  const anchor = anchorOf(box, corner)
  const from = { x: corner.includes('w') ? box.left : box.right, y: corner.includes('n') ? box.top : box.bottom }
  return Math.max((pointer.x - anchor.x) / (from.x - anchor.x), (pointer.y - anchor.y) / (from.y - anchor.y), min)
}

export function scaleAbout(g: Geometry, anchor: Point, factor: number): Geometry {
  return {
    ...g,
    x: anchor.x + (g.x - anchor.x) * factor,
    y: anchor.y + (g.y - anchor.y) * factor,
    scale: g.scale * factor,
  }
}

const overlaps = (a: Box, b: Box) => a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top

export function intersects(box: Box, g: Geometry): boolean {
  return (
    overlaps(box, bounds([g])!) &&
    overlaps(around(cornersOf(box).map((p) => rotate(p, pivot(g), -g.rotation))), visible(g))
  )
}
