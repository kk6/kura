import { bounds, scaleAbout } from './geometry'
import type { Geometry } from './types'

export const ARRANGE_GAP = 16

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length / 2
  return sorted.length % 2 ? sorted[Math.floor(mid)] : (sorted[mid - 1] + sorted[mid]) / 2
}

export function arrange(items: Map<number, Geometry>): Map<number, Geometry> {
  const range = bounds([...items.values()])
  const out = new Map<number, Geometry>()
  if (!range) return out
  const placed = [...items].map(([id, g]) => ({ id, g, b: bounds([g])! }))
  placed.sort((p, q) => p.b.top - q.b.top || p.b.left - q.b.left)
  const height = median(placed.map((p) => p.b.bottom - p.b.top))
  let [x, y] = [range.left, range.top]
  for (const { id, g, b } of placed) {
    const factor = height / (b.bottom - b.top)
    const width = (b.right - b.left) * factor
    if (x > range.left && x + width > range.right) [x, y] = [range.left, y + height + ARRANGE_GAP]
    const scaled = scaleAbout(g, { x: b.left, y: b.top }, factor)
    out.set(id, { ...scaled, x: scaled.x + x - b.left, y: scaled.y + y - b.top })
    x += width + ARRANGE_GAP
  }
  return out
}
