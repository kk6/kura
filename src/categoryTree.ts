import type { Category } from './galleryTypes'

export function subtree(categories: Category[], id: number): Set<number> {
  const ids = new Set([id])
  for (let size = 0; size !== ids.size;) {
    size = ids.size
    for (const c of categories) if (c.parent_id !== null && ids.has(c.parent_id)) ids.add(c.id)
  }
  return ids
}
