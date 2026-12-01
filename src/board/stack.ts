import type { Item } from './types'

export type Restack = 'front' | 'forward' | 'backward' | 'back'

export function restack(items: Item[], selected: Set<number>, to: Restack): Item[] | null {
  const from = [...items].sort((a, b) => a.geometry.stack_order - b.geometry.stack_order || a.id - b.id)
  const picked = (i: Item) => selected.has(i.id)
  let next = [...from]
  if (to === 'front') next = [...from.filter((i) => !picked(i)), ...from.filter(picked)]
  else if (to === 'back') next = [...from.filter(picked), ...from.filter((i) => !picked(i))]
  else {
    const step = to === 'forward' ? 1 : -1
    for (let n = step > 0 ? next.length - 2 : 1; n >= 0 && n < next.length; n -= step) {
      if (picked(next[n]) && !picked(next[n + step])) [next[n], next[n + step]] = [next[n + step], next[n]]
    }
  }
  if (next.every((i, n) => i === from[n])) return null
  const order = new Map(next.map((i, n) => [i.id, n]))
  return items.map((i) => {
    const stack_order = order.get(i.id)!
    return i.geometry.stack_order === stack_order ? i : { ...i, geometry: { ...i.geometry, stack_order } }
  })
}
