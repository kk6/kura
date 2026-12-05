export type Image = {
  id: number
  file_name: string
  hash: string
  width: number
  height: number
  color: string
  category_id: number | null
  rating: number
  imported_at: number
  memo: string
  tags: number[]
  hidden: boolean
}

export type Category = { id: number; name: string; parent_id: number | null; collapsed: boolean; reading?: string }

export type Tag = { id: number; name: string; reading?: string }

export type LibraryKind = 'image' | 'clip' | 'video'

export type RecentLibrary = { path: string; kind: LibraryKind | null }

export type Gallery = { kind: LibraryKind; images: Image[]; categories: Category[]; tags: Tag[] }

export type Detail = {
  path: string
  file_size: number
  source: { image_url: string | null; page_url: string | null; link: string | null } | null
  similar: boolean
  palette: { color: string; share: number }[]
}

export type CountedTag = Tag & { count: number }

export type Assigned = {
  moved: { id: number; file_name: string }[]
  failed: { id: number; message: string }[]
}

export type Deleted = Assigned & { error: string | null }

export type MergedCategory = { moved: number; failed: Assigned['failed']; error: string | null }

export type Done = { done: number[]; failed: { id: number; message: string }[] }

export type Merged = { trashed: number[]; failed: { id: number; message: string }[] }

export type Restored = Assigned & { uncategorized: number[] }

export type Inspected = {
  exported_at: number
  images: number
  current: number
  found: number
  other_library: boolean
}

export type Settings = {
  confirm_category_move: boolean
  set_aside_unsupported: boolean
  thumb_width: number
  tags_collapsed: boolean
  category_children: boolean
  recent_tags: boolean
  recent_tags_count: number
  board_enabled: boolean
  similarity_enabled: boolean
  similarity_weights: Record<string, number>
  board_window: BoardDisplay & { frame: { x: number; y: number; width: number; height: number } | null }
  hide_mode: boolean
}

export type BoardDisplay = { always_on_top: boolean; opacity: number }
