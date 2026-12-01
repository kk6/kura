export const nameKey = (name: string) => name.trim().normalize('NFC').toLowerCase()

const BASE = '新しいボード'

export function defaultName(used: string[]) {
  const keys = new Set(used.map(nameKey))
  for (let n = 1; ; n++) {
    const name = n === 1 ? BASE : `${BASE} ${n}`
    if (!keys.has(nameKey(name))) return name
  }
}
