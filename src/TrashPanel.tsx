import { Icon, ICONS } from './icons'
import './Detail.css'

export default function TrashPanel({
  count,
  selected,
  name,
  onRestore,
  onPurge,
  onEmpty,
}: {
  count: number
  selected: number
  name?: string
  onRestore: () => void
  onPurge: () => void
  onEmpty: () => void
}) {
  return (
    <aside className="gallery__detail" aria-label="ゴミ箱">
      <h2 className="detail__name">{name ?? (selected ? `${selected}枚を選んでいます` : 'ゴミ箱')}</h2>
      <p className="detail__note">
        削除した画像は、ゴミ箱を空にするまで元に戻せます。元のカテゴリが削除されていれば、未分類に戻します。
      </p>
      <div className="detail__actions">
        <button type="button" className="button" disabled={!selected} onClick={onRestore}>
          <Icon d={ICONS.undo} />
          元に戻す
        </button>
        <button type="button" className="button" disabled={!selected} onClick={onPurge}>
          <Icon d={ICONS.x} />
          完全に削除
        </button>
        <button type="button" className="button" disabled={!count} onClick={onEmpty}>
          <Icon d={ICONS.trash} />
          ゴミ箱を空にする
        </button>
      </div>
    </aside>
  )
}
