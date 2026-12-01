export function showGroups<T extends { id: number }>(
  groups: number[][],
  byId: Map<number, T>,
  matches: Set<number> | null,
): T[][] {
  return groups
    .map((g) => g.flatMap((id) => byId.get(id) ?? []))
    .filter((g) => g.length >= 2 && (!matches || g.some((i) => matches.has(i.id))))
}
