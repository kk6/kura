import Status from './Status'
import type {
  BackfillCounts,
  FeaturesStatus,
  ImportProgress,
  Report,
  ScanReport,
  Skipped,
  SourceNote,
} from './importTypes'
import './StatusbarResult.css'

export type Failed = { file_name: string; message: string }[]
export type Result =
  | { kind: 'report'; report: Report }
  | { kind: 'scan'; report: ScanReport }
  | { kind: 'error'; message: string; failed?: Failed }
  | { kind: 'info'; message: string }
  | { kind: 'deleted'; name: string; moved: number }
  | { kind: 'categoryMerged'; name: string; into: string; moved: number }
  | { kind: 'assigned'; moved: number; failed: Failed }
  | { kind: 'trashed'; count: number; failed: Failed }
  | { kind: 'merged'; count: number; failed: Failed }
  | { kind: 'emptied'; count: number; failed: Failed }
  | { kind: 'forgotten'; count: number; failed: Failed }
  | { kind: 'restored'; count: number; uncategorized: number; failed: Failed }

type Props = {
  backfill: { counts: BackfillCounts | null } | null
  scanning: ImportProgress | null
  progress: ImportProgress | null
  result: Result | null
  onShowFailed: () => void
  onShowMissing: () => void
  onShowNotes: () => void
}

export default function StatusbarResult(props: Props) {
  return (
    <span className="statusbar__import" role="status">
      <Content {...props} />
    </span>
  )
}

function Content({ backfill, scanning, progress, result, onShowFailed, onShowMissing, onShowNotes }: Props) {
  if (backfill) {
    const c = backfill.counts
    return (
      <>
        {c ? `元URLを補完中 ${c.done} / ${c.total}枚` : '元URLを補完する画像を確認中…'}
        <Progress label="元URLを補完する進み具合" value={c ?? { done: 0, total: 0 }} />
      </>
    )
  }
  const now = scanning ?? progress
  if (now) {
    return (
      <>
        {scanning
          ? scanning.total
            ? `Finder での変更を反映中 ${scanning.done} / ${scanning.total}枚`
            : 'Finder での変更を確認中…'
          : `取り込み中 ${now.done} / ${now.total}枚`}
        <Progress label={scanning ? 'Finder での変更を反映する進み具合' : '取り込みの進み具合'} value={now} />
      </>
    )
  }
  if (!result) return null
  const failedLink = (label: string, failed: Failed | undefined) =>
    !!failed?.length && (
      <button type="button" className="statusbar__link" onClick={onShowFailed}>
        <Status kind="error">
          {label} {failed.length}枚
        </Status>
      </button>
    )
  switch (result.kind) {
    case 'error':
      return (
        <>
          <Status kind="error">{result.message}</Status>
          {failedLink('移せない', result.failed)}
        </>
      )
    case 'info':
      return <Status kind="info">{result.message}</Status>
    case 'deleted':
      return (
        <Status kind="success">
          「{result.name}」を削除。未分類へ {result.moved}枚
        </Status>
      )
    case 'categoryMerged':
      return (
        <Status kind="success">
          「{result.name}」を「{result.into}」に統合。移した画像 {result.moved}枚
        </Status>
      )
    case 'assigned':
      return (
        <>
          <Status kind="success">カテゴリを変更 {result.moved}枚</Status>
          {failedLink('移せない', result.failed)}
        </>
      )
    case 'scan':
      return (
        <>
          <Status kind="success">{scanSummary(result.report)}</Status>
          {result.report.missing > 0 && (
            <button type="button" className="statusbar__link" onClick={onShowMissing}>
              <Status kind="warning">見つからない画像 {result.report.missing}枚</Status>
            </button>
          )}
          <SkippedLinks skipped={result.report.skipped} errorLabel="登録できない" onShow={onShowFailed} />
          <NotesLink notes={result.report.source_notes} onShow={onShowNotes} />
        </>
      )
    case 'report':
      return (
        <>
          <Status kind="success">取り込み {result.report.added}枚</Status>
          {result.report.moved > 0 && <Status kind="success">未分類から移した {result.report.moved}枚</Status>}
          <SkippedLinks skipped={result.report.skipped} errorLabel="取り込めない" onShow={onShowFailed} />
          <NotesLink notes={result.report.source_notes} onShow={onShowNotes} />
        </>
      )
    default:
      return (
        <>
          <Status kind="success">
            {TRASH_DONE[result.kind]} {result.count}枚
          </Status>
          {result.kind === 'restored' && result.uncategorized > 0 && (
            <Status kind="info">元のカテゴリがないため未分類に戻した {result.uncategorized}枚</Status>
          )}
          {failedLink(
            result.kind === 'emptied' ? '削除できない' : result.kind === 'forgotten' ? '外せない' : '移せない',
            result.failed,
          )}
        </>
      )
  }
}

function SkippedLinks({ skipped, errorLabel, onShow }: { skipped: Skipped[]; errorLabel: string; onShow: () => void }) {
  const errors = skipped.filter((s) => s.kind === 'error').length
  return (
    <>
      {skipped.length > errors && (
        <button type="button" className="statusbar__link" onClick={onShow}>
          <Status kind="warning">スキップ {skipped.length - errors}枚</Status>
        </button>
      )}
      {errors > 0 && (
        <button type="button" className="statusbar__link" onClick={onShow}>
          <Status kind="error">
            {errorLabel} {errors}件
          </Status>
        </button>
      )}
    </>
  )
}

const NotesLink = ({ notes, onShow }: { notes: SourceNote[]; onShow: () => void }) =>
  notes.length > 0 && (
    <button type="button" className="statusbar__link" onClick={onShow}>
      <Status kind="warning">元URLの注意 {notes.length}件</Status>
    </button>
  )

const TRASH_DONE = {
  trashed: 'ゴミ箱へ移した',
  merged: '1枚にまとめ、ゴミ箱へ移した',
  restored: '元に戻した',
  emptied: 'ゴミ箱から削除した',
  forgotten: '一覧から外した',
}

function scanSummary(r: ScanReport) {
  const parts = [
    ['登録', r.added, '枚'],
    ['移動', r.moved, '枚'],
    ['更新', r.updated, '枚'],
    ['見つかった', r.returned, '枚'],
    ['カテゴリ追加', r.categories_added, '件'],
    ['カテゴリ削除', r.categories_removed, '件'],
  ]
    .filter(([, n]) => n)
    .map(([label, n, unit]) => `${label} ${n}${unit}`)
  return parts.length ? `差分を反映（${parts.join('、')}）` : 'Finder での変更はありません'
}

export const Progress = ({ label, value }: { label: string; value: ImportProgress }) => (
  <span
    className="progress"
    role="progressbar"
    aria-label={label}
    aria-valuemin={0}
    aria-valuemax={value.total}
    aria-valuenow={value.done}
  >
    <span className="progress__done" style={{ width: `${value.total ? (value.done / value.total) * 100 : 0}%` }} />
  </span>
)

export function FeaturesProgress({ status }: { status: FeaturesStatus }) {
  if (!status.running && !status.error) return null
  return (
    <span className="statusbar__import" role="status">
      {status.running && (
        <>
          特徴量を計算中 {status.done} / {status.total}枚
          <Progress label="特徴量を計算する進み具合" value={status} />
        </>
      )}
      {status.error && <Status kind="error">{status.error}</Status>}
    </span>
  )
}

export function OriginProgress({ progress, onCancel }: { progress: ImportProgress; onCancel: () => void }) {
  return (
    <span className="statusbar__import" role="status">
      元が同じ画像の組を探し中
      <Progress label="元が同じ画像の組を探す進み具合" value={progress} />
      <button type="button" className="statusbar__link statusbar__cancel" onClick={onCancel}>
        中止
      </button>
    </span>
  )
}
