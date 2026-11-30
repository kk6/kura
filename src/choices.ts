import { toHiragana } from 'wanakana'
import type { Filter } from './filter'
import type { Category, Tag } from './galleryTypes'

export const tagKey = (name: string) => name.trim().normalize('NFC').toLowerCase()

const hira = (s: string) => s.replace(/[ァ-ヶヽヾ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))

// ローマ字は wanakana でひらがなに直しても照らす。かなにならない末尾（打ち途中の「suwar」の「r」）は除く
export function matches(typed: string, name: string, reading = ''): boolean {
  const key = hira(tagKey(typed))
  if (!key) return false
  const romaji = toHiragana(key).replace(/[a-z]+$/, '')
  const targets = [hira(tagKey(name)), hira(tagKey(reading))]
  return targets.some((t) => t.includes(key) || (romaji !== '' && romaji !== key && t.includes(romaji)))
}

export function candidates(tags: Tag[], typed: string, onAll: Set<number>, limit = 8): Tag[] {
  const rest = tags.filter((t) => !onAll.has(t.id))
  return tagKey(typed) ? rest.filter((t) => matches(typed, t.name, t.reading)).slice(0, limit) : rest
}

export function tagsByName(tags: Tag[], typed: string, keep: Set<number>): Tag[] {
  return tagKey(typed) ? tags.filter((t) => keep.has(t.id) || matches(typed, t.name, t.reading)) : tags
}

export const rememberTag = (recent: number[], id: number) => [id, ...recent.filter((r) => r !== id)]

export const RECENT_TAG_COUNTS = [5, 10, 15]
export const recentLimit = (count: number) => (RECENT_TAG_COUNTS.includes(count) ? count : RECENT_TAG_COUNTS[0])

export function recentCandidates(tags: Tag[], recent: number[], onAll: Set<number>, limit = 5): Tag[] {
  const byId = new Map(tags.map((t) => [t.id, t]))
  return recent
    .filter((id) => !onAll.has(id))
    .flatMap((id) => byId.get(id) ?? [])
    .slice(0, limit)
}

export function categoryOptions(categories: Category[]): { id: number; label: string }[] {
  return categoryPaths(categories).map(({ id, label }) => ({ id, label }))
}

function categoryPaths(categories: Category[]): { id: number; label: string; reading: string }[] {
  const children = new Map<number | null, Category[]>()
  for (const c of categories) children.set(c.parent_id, [...(children.get(c.parent_id) ?? []), c])
  const walk = (
    parent: number | null,
    prefix: string,
    rprefix: string,
  ): { id: number; label: string; reading: string }[] =>
    (children.get(parent) ?? []).flatMap((c) => {
      const label = prefix + c.name
      const reading = rprefix + (c.reading || c.name)
      return [{ id: c.id, label, reading }, ...walk(c.id, `${label} / `, `${reading} / `)]
    })
  return walk(null, '', '')
}

export function categoryCandidates(
  categories: Category[],
  typed: string,
  uncategorized = true,
): { id: number | null; label: string }[] {
  const all = [...(uncategorized ? [{ id: null, label: '未分類', reading: '' }] : []), ...categoryPaths(categories)]
  const shown = tagKey(typed) ? all.filter((c) => matches(typed, c.label, c.reading)) : all
  return shown.map(({ id, label }) => ({ id, label }))
}

export type FilterCandidate = { kind: 'category' | 'tag'; id: number; label: string }

export function filterCandidates(
  categories: Category[],
  tags: Tag[],
  typed: string,
  filter: Filter,
  limit = 5,
): FilterCandidate[] {
  if (!tagKey(typed)) return []
  return [
    ...categoryPaths(categories)
      .filter(
        (c) =>
          c.id !== filter.category && !filter.excludeCategories.includes(c.id) && matches(typed, c.label, c.reading),
      )
      .slice(0, limit)
      .map((c) => ({ kind: 'category' as const, id: c.id, label: c.label })),
    ...tags
      .filter(
        (t) => !filter.tags.includes(t.id) && !filter.excludeTags.includes(t.id) && matches(typed, t.name, t.reading),
      )
      .slice(0, limit)
      .map((t) => ({ kind: 'tag' as const, id: t.id, label: t.name })),
  ]
}

export function moveActive(key: string, shift: boolean, active: number, count: number): number | null {
  if (!count) return null
  const by = { ArrowDown: 1, ArrowUp: -1 }[key]
  if (by) return ((active + 1 + by + count + 1) % (count + 1)) - 1
  if (key !== 'Tab') return null
  const next = active + (shift ? -1 : 1)
  return next >= -1 && next < count ? next : null
}
