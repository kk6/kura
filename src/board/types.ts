export type BoardSummary = { id: number; name: string; placement_count: number; updated_at: number }

export type Boards = {
  session: number
  boards: BoardSummary[]
  last_board_id: number | null
  last_added_board_id: number | null
}

export type Viewport = { x: number; y: number; scale: number }

export type Geometry = {
  width: number
  height: number
  x: number
  y: number
  scale: number
  rotation: number
  flipped: boolean
  grayscale: boolean
  crop: { x: number; y: number; width: number; height: number } | null
  stack_order: number
}

export type Source = {
  id: number
  image_id: number | null
  file_name: string
  width: number
  height: number
  status: 'available' | 'trashed' | 'missing' | 'deleted'
  hidden: boolean
}

export type Item = { id: number; source: Source; geometry: Geometry }

export type Edit = { library_session: number; board_id: number; token: number }

export type Snapshot = { viewport: Viewport; items: { id: number | null; source_id: number; geometry: Geometry }[] }

export type Board = {
  id: number
  name: string
  viewport: Viewport
  updated_at: number
  revision: number
  items: Item[]
}

export type EditingBoard = { edit: Edit; board: Board }

export type Target = { board: number } | { new: string }

export type Added = { board_id: number; placements: number[] }
