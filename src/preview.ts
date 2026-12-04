const PLAYS_ORIGINAL = /\.(gif|webp)$/i

export function previewPath(
  root: string,
  image: { file_name: string; hash: string },
  originalPath: string | undefined,
): string {
  if (originalPath && PLAYS_ORIGINAL.test(image.file_name)) return originalPath
  return `${root}/.kura/thumbs/${image.hash}.jpg`
}
