import { Icon, ICONS } from './icons'
import './Detail.css'

export default function MissingPanel({
  selected,
  name,
  onForget,
}: {
  selected: number
  name?: string
  onForget: () => void
}) {
  return (
    <aside className="gallery__detail" aria-label="見つからない画像">
      <h2 className="detail__name">{name ?? (selected ? `${selected}枚を選んでいます` : '見つからない画像')}</h2>
      <p className="detail__note">
        Finder
        で消したか、ライブラリの外へ移した画像です。ファイルを元の場所に戻すか、ライブラリの中に置いて、サイドバーの「カテゴリ」の見出しにある
        ↻（差分を確認）を押すと、タグとメモを残したまま一覧に戻ります。
      </p>
      <div className="detail__actions">
        <button type="button" className="button" disabled={!selected} onClick={onForget}>
          <Icon d={ICONS.listX} />
          一覧から外す
        </button>
      </div>
    </aside>
  )
}
