import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { useRef, useState } from 'react'
import { CategorySelect, TagEditor } from './Classify'
import { useFlush } from './flush'
import { Icon, ICONS } from './icons'
import { dateTime } from './dateTime'
import { previewPath } from './preview'
import Status from './Status'
import type { Category, Detail as DetailData, Image, Tag } from './galleryTypes'
import './Detail.css'

const previewStyle = (image: Image) => ({
  width: `min(100%, calc(var(--size-detail) * ${image.width / image.height}))`,
  aspectRatio: `${image.width} / ${image.height}`,
  background: image.color,
})

type Props = {
  root: string
  categories: Category[]
  tags: Tag[]
  ids: number[]
  selected: Image[]
  image: Image | null
  detail: DetailData | null
  error: string | null
  onRate: (id: number, rating: number) => Promise<void>
  onAssign: (ids: number[], category: number | null) => Promise<void>
  onRename: (id: number, stem: string) => Promise<void>
  onTagCreated: (tag: Tag) => void
  recentTags: number[]
  recentLimit: number
  onTagged: (tag: number, ids: number[]) => void
  onUntagged: (tag: number, ids: number[]) => void
  onMemo: (id: number, memo: string) => void
  onTrash: (ids: number[]) => void
  onMark: (ids: number[], hidden: boolean) => void
  onAddToBoard?: () => void
  onMerge?: () => void
  onFindSimilar?: () => void
  onReveal: (id: number) => void
  onOpenInApp?: (id: number) => void
  video?: boolean
  onOpen: () => void
  onClose: () => void
}

export const NOT_COMPUTED = '特徴量を計算するまで探せません'

function fileSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

const format = (fileName: string) => {
  const ext = fileName.slice(fileName.lastIndexOf('.') + 1).toUpperCase()
  return ext === 'JPG' ? 'JPEG' : ext
}

function Rating({ image, onRate }: { image: Image; onRate: Props['onRate'] }) {
  const [error, setError] = useState<string | null>(null)
  const rate = (n: number) =>
    onRate(image.id, n === image.rating ? 0 : n).then(
      () => setError(null),
      (e) => setError(String(e)),
    )
  return (
    <>
      <span className="rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            className="rating__star"
            aria-label={`評価 ${n}`}
            aria-pressed={n <= image.rating}
            onClick={() => rate(n)}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill={n <= image.rating ? 'currentColor' : 'none'}
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1 6.3L12 17.5l-5.5 2.9 1-6.3L3 9.7l6.2-.9z" />
            </svg>
          </button>
        ))}
      </span>
      {error && <Status kind="error">評価を保存できません（{error}）</Status>}
    </>
  )
}

function FileName({ image, onRename }: { image: Image; onRename: Props['onRename'] }) {
  const [editing, setEditing] = useState<{ stem: string; error?: string }>()
  const dot = image.file_name.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [image.file_name.slice(0, dot), image.file_name.slice(dot)] : [image.file_name, '']
  if (!editing)
    return (
      <h2 className="detail__name" title="ダブルクリックで名前を変える" onDoubleClick={() => setEditing({ stem })}>
        {image.file_name}
      </h2>
    )
  const commit = () =>
    onRename(image.id, editing.stem).then(
      () => setEditing(undefined),
      (e) => setEditing({ ...editing, error: String(e) }),
    )
  return (
    <>
      <h2 className="detail__name detail__rename">
        <input
          autoCorrect="off"
          autoCapitalize="off"
          className={editing.error ? 'detail__input detail__input--error' : 'detail__input'}
          aria-label="ファイル名（拡張子を除く）"
          aria-invalid={!!editing.error}
          aria-describedby={editing.error ? 'detail-name-error' : undefined}
          value={editing.stem}
          autoFocus
          onFocus={(e) => e.target.select()}
          onChange={(e) => setEditing({ stem: e.target.value })}
          onKeyDown={(e) => {
            // かな漢字変換を確定する Enter では変えない
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) commit()
            if (e.key === 'Escape') setEditing(undefined)
          }}
          onBlur={() => setEditing(undefined)}
        />
        {ext}
      </h2>
      {editing.error && (
        <span id="detail-name-error">
          <Status kind="error">{editing.error}</Status>
        </span>
      )}
    </>
  )
}

// a 要素にしない。WebKit の右クリックメニューの「リンクを開く」で、アプリのウィンドウが外のページへ移ってしまうため
function SourceLink({ id, url }: { id: number; url: string }) {
  const [error, setError] = useState<string | null>(null)
  const open = () => {
    setError(null)
    invoke('open_source_url', { id }).catch((e) => setError(String(e)))
  }
  return (
    <>
      <button type="button" role="link" className="detail__link" onClick={open}>
        {url}
      </button>
      {error && <Status kind="error">ブラウザで開けません（{error}）</Status>}
    </>
  )
}

function Memo({ id, initial, onSaved }: { id: number; initial: string; onSaved: (memo: string) => void }) {
  const [saved, setSaved] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const save = async (memo: string) => {
    if (memo === saved) return
    try {
      await invoke('set_memo', { id, memo })
    } catch (e) {
      setError(String(e))
      throw `メモを保存できません（${e}）`
    }
    setSaved(memo)
    setError(null)
    onSaved(memo)
  }
  useFlush(() => (input.current ? save(input.current.value) : Promise.resolve()))
  return (
    <>
      <textarea
        autoCorrect="off"
        autoCapitalize="off"
        id="detail-memo"
        className={error ? 'detail__memo detail__memo--error' : 'detail__memo'}
        ref={input}
        defaultValue={initial}
        onBlur={(e) => save(e.target.value).catch(() => {})}
        aria-invalid={!!error}
        aria-describedby={error ? 'detail-memo-error' : undefined}
      />
      {error && (
        <span id="detail-memo-error">
          <Status kind="error">メモを保存できません（{error}）</Status>
        </span>
      )}
    </>
  )
}

export default function Detail(props: Props) {
  const { root, categories, tags, ids, selected, image, detail, error, onRate, onAssign, onRename } = props
  const classify = (
    <>
      <dt>
        <label htmlFor="detail-category">カテゴリ</label>
      </dt>
      <dd>
        <CategorySelect selected={selected} categories={categories} onAssign={onAssign} />
      </dd>
      <dt>
        <label htmlFor="detail-tag">タグ</label>
      </dt>
      <dd>
        <TagEditor
          key={ids.join(',')}
          ids={ids}
          tags={tags}
          stamp={selected.map((i) => i.tags.join('.')).join(',')}
          recent={props.recentTags}
          recentLimit={props.recentLimit}
          onCreated={props.onTagCreated}
          onTagged={props.onTagged}
          onUntagged={props.onUntagged}
        />
      </dd>
    </>
  )
  const add = props.onAddToBoard && (
    <button type="button" className="button" title="ボードに追加（⇧⌘B）" onClick={props.onAddToBoard}>
      <Icon d={ICONS.board} />
      ボードに追加
    </button>
  )
  const mark = (
    <>
      {selected.some((i) => !i.hidden) && (
        <button type="button" className="button" onClick={() => props.onMark(ids, true)}>
          NSFWとしてマークする
        </button>
      )}
      {selected.some((i) => i.hidden) && (
        <button type="button" className="button" onClick={() => props.onMark(ids, false)}>
          隠す印を外す
        </button>
      )}
    </>
  )
  const trash = (
    <button type="button" className="button" onClick={() => props.onTrash(ids)}>
      <Icon d={ICONS.trash} />
      ゴミ箱へ移す
    </button>
  )
  return (
    <aside className="gallery__detail" aria-label="詳細">
      <div className="detail__header">
        <span className="detail__title">画像の詳細</span>
        <button
          type="button"
          className="button button--icon button--bare"
          aria-label="詳細パネルを閉じる"
          title="詳細パネルを閉じる（⌘I）"
          onClick={props.onClose}
        >
          <Icon d={ICONS.x} />
        </button>
      </div>
      {!selected.length ? (
        <p className="detail__empty">画像を選ぶと、ここに詳細が出ます</p>
      ) : !image ? (
        <>
          <h2 className="detail__name">{selected.length}枚を選んでいます</h2>
          <dl className="detail__fields">{classify}</dl>
          <div className="detail__actions">
            {add}
            {props.onMerge && (
              <button type="button" className="button" onClick={props.onMerge}>
                1枚にまとめる…
              </button>
            )}
            {mark}
            {trash}
          </div>
        </>
      ) : (
        <>
          <div className="detail__preview">
            {props.video && detail ? (
              <video
                key={image.id}
                src={convertFileSrc(detail.path)}
                controls
                aria-label={`${image.file_name} のプレビュー`}
                style={previewStyle(image)}
              />
            ) : (
              <img
                src={convertFileSrc(previewPath(root, image, detail?.path))}
                alt={`${image.file_name} のプレビュー`}
                title="ダブルクリックで拡大表示"
                onDoubleClick={props.onOpen}
                style={previewStyle(image)}
              />
            )}
          </div>
          <FileName key={image.id} image={image} onRename={onRename} />
          <p className="detail__meta">
            {format(image.file_name)} ・ {image.width} × {image.height}
            {detail && ` ・ ${fileSize(detail.file_size)}`}
          </p>
          {!!detail?.palette.length && (
            <ul className="detail__palette" aria-label="主要な色">
              {detail.palette.map((s, i) => {
                const label = `${s.color}（${Math.round(s.share * 100)}%）`
                return <li key={i} style={{ background: s.color }} title={label} aria-label={label} />
              })}
            </ul>
          )}
          <Rating image={image} onRate={onRate} />
          {error && <Status kind="error">詳細を読めません（{error}）</Status>}
          <dl className="detail__fields">
            {classify}
            <dt>元URL</dt>
            <dd className="detail__url">
              {detail &&
                (detail.source?.link ? (
                  <SourceLink key={image.id} id={image.id} url={detail.source.link} />
                ) : (
                  (detail.source?.page_url ?? detail.source?.image_url ?? 'なし')
                ))}
            </dd>
            <dt>
              <label htmlFor="detail-memo">メモ</label>
            </dt>
            <dd>
              <Memo
                key={image.id}
                id={image.id}
                initial={image.memo}
                onSaved={(memo) => props.onMemo(image.id, memo)}
              />
            </dd>
            <dt>取り込み日</dt>
            <dd>{dateTime(image.imported_at)}</dd>
          </dl>
          <div className="detail__actions">
            {props.onFindSimilar && (
              <button
                type="button"
                className="button"
                disabled={!detail?.similar}
                aria-describedby={detail && !detail.similar ? 'detail-similar-note' : undefined}
                onClick={props.onFindSimilar}
              >
                <Icon d={ICONS.scanSearch} />
                似た画像を探す
              </button>
            )}
            {add}
            {props.onOpenInApp && (
              <button type="button" className="button" onClick={() => props.onOpenInApp?.(image.id)}>
                <Icon d={ICONS.externalLink} />
                CLIP STUDIO PAINTで開く
              </button>
            )}
            <button type="button" className="button" onClick={() => props.onReveal(image.id)}>
              <Icon d={ICONS.folder} />
              Finderで表示
            </button>
            {mark}
            {trash}
          </div>
          {props.onFindSimilar && detail && !detail.similar && (
            <p id="detail-similar-note" className="detail__hint">
              {NOT_COMPUTED}
            </p>
          )}
        </>
      )}
    </aside>
  )
}
