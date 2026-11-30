declare module 'virtual:docs-photos' {
  const photos: { file_name: string; category: string[]; width: number; height: number; url: string }[] | null
  export default photos
}
