import { invoke } from '@tauri-apps/api/core'
import { ask, open } from '@tauri-apps/plugin-dialog'
import { useEffect, useState } from 'react'
import type { LibraryKind, RecentLibrary } from './galleryTypes'
import Status from './Status'
import './LibrarySelect.css'

export type OpenCommand = 'create_library' | 'open_library'

const KINDS: [LibraryKind, string][] = [
  ['image', '画像のライブラリ'],
  ['clip', '.clip のライブラリ'],
  ['video', '動画のライブラリ'],
]
const KIND_LABELS = Object.fromEntries(KINDS) as Record<LibraryKind, string>

type Props = {
  recent: RecentLibrary[]
  error?: string
  onOpen: (command: OpenCommand, path: string, kind?: LibraryKind) => void
  onForget: (path: string) => void
}

async function gatherLooseClips(path: string) {
  const count = await invoke<number>('loose_clips', { path })
  if (count === 0) return true
  return ask(
    `フォルダの直下にある .clip ${count}件を _未分類 フォルダへ移します。` +
      '移した .clip は、CLIP STUDIO PAINT の「最近使ったファイル」から開けなくなります。\n移してライブラリを作りますか？',
    { title: 'Kura', kind: 'warning', okLabel: '移して作る', cancelLabel: 'キャンセル' },
  )
}

const folderName = (path: string) => path.split('/').filter(Boolean).pop() ?? path

export default function LibrarySelect({ recent, error, onOpen, onForget }: Props) {
  const [missing, setMissing] = useState<string[]>([])
  const [kind, setKind] = useState<LibraryKind>('image')
  useEffect(() => {
    let current = true
    invoke<string[]>('missing_recent_libraries').then((m) => current && setMissing(m))
    return () => {
      current = false
    }
  }, [recent])

  async function pick(command: OpenCommand) {
    const creating = command === 'create_library'
    const title = !creating
      ? 'ライブラリのフォルダを選ぶ'
      : kind === 'clip'
        ? '作業フォルダを選ぶ'
        : '空のフォルダを選ぶ'
    const path = await open({ directory: true, canCreateDirectories: true, title })
    if (!path) return
    const warning = await invoke<string | null>('location_warning', { path })
    if (warning) {
      const ok = await ask(`注意：${warning}\n続けますか？`, {
        title: 'Kura',
        kind: 'warning',
        okLabel: '続ける',
        cancelLabel: 'キャンセル',
      })
      if (!ok) return
    }
    if (creating && kind === 'clip' && !(await gatherLooseClips(path))) return
    onOpen(command, path, creating ? kind : undefined)
  }

  return (
    <main className="select" aria-label="ライブラリ選択">
      <div className="select__panel">
        <h1 className="select__title">Kura</h1>

        {error && (
          <p className="select__error" role="alert">
            <Status kind="error">{error}</Status>
          </p>
        )}

        <div className="select__actions">
          <select
            className="select__kind"
            aria-label="作るライブラリの種類"
            value={kind}
            onChange={(e) => setKind(e.target.value as LibraryKind)}
          >
            {KINDS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <button type="button" className="button button--primary" onClick={() => pick('create_library')}>
            新しいライブラリを作る
          </button>
          <button type="button" className="button" onClick={() => pick('open_library')}>
            ライブラリを開く
          </button>
        </div>

        <h2 className="select__heading">最近使ったライブラリ</h2>
        {recent.length ? (
          <ul className="select__recent">
            {recent.map(({ path, kind }) => (
              <li key={path} className="select__row">
                <button type="button" className="select__item" onClick={() => onOpen('open_library', path)}>
                  <span className="select__name">{folderName(path)}</span>
                  {kind && <span className="select__type">{KIND_LABELS[kind]}</span>}
                  <span className="select__path">{path}</span>
                  {missing.includes(path) && <span className="select__missing">見つかりません</span>}
                </button>
                {missing.includes(path) && (
                  <button
                    type="button"
                    className="button select__forget"
                    aria-label={`${folderName(path)}を一覧から外す`}
                    onClick={() => onForget(path)}
                  >
                    一覧から外す
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="select__empty">まだありません</p>
        )}
      </div>
    </main>
  )
}
