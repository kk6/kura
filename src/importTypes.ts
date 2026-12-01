export type Skipped = { path: string } & (
  | { kind: 'duplicate'; existing: number }
  | { kind: 'unsupported' }
  | { kind: 'setAside'; to: string }
  | { kind: 'error'; message: string }
)

export type SourceNote = { path: string; message: string }

export type Report = { added: number; moved: number; skipped: Skipped[]; source_notes: SourceNote[] }

export type ImportProgress = { done: number; total: number }

export type BackfillCounts = {
  total: number
  done: number
  filled: number
  none: number
  failed: number
  excluded: number
  cancelled: boolean
}

export type Backfill = { running: boolean; counts: BackfillCounts | null; error: string | null }

export type FeaturesStatus = { running: boolean; done: number; total: number; failed: number; error: string | null }

export type MissingModels = { aspects: string[]; size: number }

export type ModelFetch = { running: boolean; progress: ImportProgress | null; error: string | null }

export type ScanReport = {
  added: number
  moved: number
  updated: number
  missing: number
  returned: number
  categories_added: number
  categories_removed: number
  skipped: Skipped[]
  source_notes: SourceNote[]
}
