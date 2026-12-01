export type Size = { width: number; height: number }
export type Point = { x: number; y: number }
export type View = { zoom: number; x: number; y: number }

export const FIT: View = { zoom: 1, x: 0, y: 0 }
const MAX_SCALE = 8

const fitScale = (image: Size, frame: Size) => Math.min(frame.width / image.width, frame.height / image.height)
const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max)

export const scaleOf = (v: View, image: Size, frame: Size) => fitScale(image, frame) * v.zoom

export function zoomRange(image: Size, frame: Size) {
  const fit = fitScale(image, frame)
  return { min: Math.min(1, 1 / fit), max: Math.max(1, MAX_SCALE / fit) }
}

export function clampView(v: View, image: Size, frame: Size): View {
  const { min, max } = zoomRange(image, frame)
  const zoom = clamp(v.zoom, min, max)
  const scale = fitScale(image, frame) * zoom
  const limitX = Math.max(0, (image.width * scale - frame.width) / 2)
  const limitY = Math.max(0, (image.height * scale - frame.height) / 2)
  // -0 を 0 にそろえる（比べるときに食い違わないように）
  return { zoom, x: clamp(v.x, -limitX, limitX) || 0, y: clamp(v.y, -limitY, limitY) || 0 }
}

export function zoomViewAt(v: View, image: Size, frame: Size, point: Point, factor: number): View {
  const { min, max } = zoomRange(image, frame)
  const zoom = clamp(v.zoom * factor, min, max)
  const k = zoom / v.zoom
  return clampView({ zoom, x: point.x - (point.x - v.x) * k, y: point.y - (point.y - v.y) * k }, image, frame)
}

export const panView = (v: View, image: Size, frame: Size, dx: number, dy: number) =>
  clampView({ ...v, x: v.x + dx, y: v.y + dy }, image, frame)

export const actualSize = (v: View, image: Size, frame: Size) =>
  zoomViewAt(v, image, frame, { x: 0, y: 0 }, 1 / scaleOf(v, image, frame))
