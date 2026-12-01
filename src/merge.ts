import type { Image } from './galleryTypes'

type Candidate = Pick<Image, 'id' | 'width' | 'height' | 'imported_at'> & { file_size: number }

export function defaultKeep(images: Candidate[]): number {
  const order = (a: Candidate, b: Candidate) =>
    b.width * b.height - a.width * a.height || b.file_size - a.file_size || a.imported_at - b.imported_at
  return [...images].sort(order)[0].id
}

export const unionTags = (images: Pick<Image, 'tags'>[]) => [...new Set(images.flatMap((i) => i.tags))]
