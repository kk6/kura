export type Layout = {
  columnWidth: number
  x: Float64Array
  y: Float64Array
  h: Float64Array
  columns: number[][]
  height: number
  headers: Float64Array
}

export function layout(
  sizes: readonly { width: number; height: number }[],
  width: number,
  targetWidth: number,
  gap: number,
  sections?: { starts: readonly number[]; header: number },
): Layout {
  const count = Math.max(1, Math.round((width + gap) / (targetWidth + gap)))
  const columnWidth = (width - gap * (count - 1)) / count
  const n = sizes.length
  const x = new Float64Array(n)
  const y = new Float64Array(n)
  const h = new Float64Array(n)
  const bottoms = new Array<number>(count).fill(0)
  const columns: number[][] = Array.from({ length: count }, () => [])
  const headers = new Float64Array(sections?.starts.length ?? 0)
  let next = 0
  for (let i = 0; i < n; i++) {
    if (sections && sections.starts[next] === i) {
      headers[next++] = Math.max(...bottoms)
      bottoms.fill(headers[next - 1] + sections.header)
    }
    let c = 0
    for (let k = 1; k < count; k++) if (bottoms[k] < bottoms[c]) c = k
    x[i] = c * (columnWidth + gap)
    y[i] = bottoms[c]
    h[i] = (columnWidth * sizes[i].height) / sizes[i].width
    bottoms[c] += h[i] + gap
    columns[c].push(i)
  }
  return { columnWidth, x, y, h, columns, headers, height: Math.max(0, Math.max(...bottoms) - gap) }
}

export function visible(l: Layout, top: number, bottom: number): number[] {
  const out: number[] = []
  for (const column of l.columns) {
    let lo = 0
    let hi = column.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (l.y[column[mid]] + l.h[column[mid]] < top) lo = mid + 1
      else hi = mid
    }
    for (let k = lo; k < column.length && l.y[column[k]] <= bottom; k++) out.push(column[k])
  }
  return out
}

export function within(l: Layout, r: { left: number; top: number; right: number; bottom: number }): number[] {
  return visible(l, r.top, r.bottom)
    .filter((i) => l.x[i] <= r.right && l.x[i] + l.columnWidth >= r.left)
    .sort((a, b) => a - b)
}

export type Arrow = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'

export function neighbor(l: Layout, i: number, key: Arrow): number | undefined {
  const n = l.x.length
  if (key === 'ArrowLeft') return i > 0 ? i - 1 : undefined
  if (key === 'ArrowRight') return i < n - 1 ? i + 1 : undefined
  const column = l.columns.find((c) => c.includes(i))!
  return column[column.indexOf(i) + (key === 'ArrowUp' ? -1 : 1)]
}
