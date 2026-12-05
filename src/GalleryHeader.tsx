import type { Filter } from './filter'
import type { Category, LibraryKind, RecentLibrary, Tag } from './galleryTypes'
import { Icon, ICONS } from './icons'
import SearchBox from './SearchBox'
import './GalleryHeader.css'

export const SEARCH_BY_IMAGE = 'search-by-image'
const KIND_SUFFIX: Record<LibraryKind, string> = { image: '', clip: '（.clip）', video: '（動画）' }

type Props = {
  root: string
  recent: RecentLibrary[]
  kind: LibraryKind
  filter: Filter
  categories: Category[]
  tags: Tag[]
  onFilter: (filter: Filter) => void
  busy: 'scan' | 'import' | null
  onPick: (directory: boolean) => void
  searchByImage?: { onPick: () => void; drag: 'outside' | 'over' | null; searching: boolean }
  onOpenBoard?: () => void
  settingsOpen: boolean
  onSettings: () => void
  onLeave: (path?: string) => void
}

export default function GalleryHeader(props: Props) {
  const { root, recent, kind, busy } = props
  const libraries = recent.some((r) => r.path === root) ? recent : [{ path: root, kind }, ...recent]
  return (
    <header className="gallery__header">
      <span className="gallery__brand">
        <span className="gallery__mark">
          <Icon d={ICONS.kura} size={28} />
        </span>
        <span className="gallery__brand-text">
          <span className="gallery__logo">Kura</span>
          {/* ネイティブのメニューにすると、今のライブラリに macOS のチェックが付く */}
          <select
            className="gallery__library"
            aria-label="ライブラリ"
            title={root}
            value={root}
            onChange={(e) => props.onLeave(e.target.value || undefined)}
          >
            <optgroup label="最近使ったライブラリ">
              {libraries.map((r) => (
                <option key={r.path} value={r.path}>
                  {baseName(r.path)}
                  {KIND_SUFFIX[r.kind ?? 'image']}
                </option>
              ))}
            </optgroup>
            <option value="">ほかのライブラリを開く…</option>
          </select>
        </span>
      </span>
      <SearchBox filter={props.filter} categories={props.categories} tags={props.tags} onFilter={props.onFilter} />
      {props.searchByImage && <SearchByImage {...props.searchByImage} />}
      <span className="gallery__import">
        <span className="gallery__import-buttons" hidden={busy !== null}>
          <button type="button" className="button" onClick={() => props.onPick(false)}>
            <Icon d={ICONS.imagePlus} />
            {kind === 'image' ? '画像を取り込む' : 'ファイルを取り込む'}
          </button>
          <button type="button" className="button" onClick={() => props.onPick(true)}>
            <Icon d={ICONS.folderPlus} />
            フォルダを取り込む
          </button>
        </span>
        {busy && (
          <span className="gallery__busy" role="status">
            <Spinner />
            {busy === 'scan' ? 'Finder での変更を反映中…' : '取り込み中…'}
          </span>
        )}
      </span>
      {props.onOpenBoard && (
        <button
          type="button"
          className="button button--primary"
          title="アイデアボード（⌘B）"
          onClick={props.onOpenBoard}
        >
          <Icon d={ICONS.board} />
          アイデアボード
        </button>
      )}
      <button
        type="button"
        className="button button--icon"
        aria-label="設定"
        aria-pressed={props.settingsOpen}
        title="設定（⌘,）"
        onClick={props.onSettings}
      >
        <Icon d={ICONS.settings} />
      </button>
    </header>
  )
}

function SearchByImage({ onPick, drag, searching }: NonNullable<Props['searchByImage']>) {
  return (
    <button
      id={SEARCH_BY_IMAGE}
      type="button"
      className={'button search-by-image' + (drag ? ` search-by-image--${drag}` : '')}
      title="ファイルを選ぶか、ここに画像を1枚ドロップして、似た画像を探します"
      disabled={searching}
      onClick={onPick}
    >
      {searching ? <Spinner /> : <Icon d={ICONS.scanSearch} />}
      {searching ? '探しています…' : '画像で探す'}
    </button>
  )
}

const baseName = (path: string) => path.split('/').filter(Boolean).pop() ?? path

const Spinner = () => (
  <svg
    className="spinner"
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M12 3a9 9 0 1 1-9 9" />
  </svg>
)
