export const IMAGE_DRAG = 'application/x-kura-images'

export function readDragged(raw: string): number[] | null {
  try {
    const ids: unknown = JSON.parse(raw)
    return Array.isArray(ids) && ids.length > 0 && ids.every(Number.isInteger) ? ids : null
  } catch {
    return null
  }
}
