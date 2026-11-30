import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import ConfirmDialog from '../ConfirmDialog'
import { Icon, ICONS } from '../icons'
import { useFlush } from '../flush'
import Status from '../Status'
import Canvas from './Canvas'
import NameDialog from '../NameDialog'
import { defaultName } from './names'
import { arrange } from './arrange'
import { replacedGeometry, type Point } from './geometry'
import { saveQueue, type SaveState } from './saveQueue'
import { restack, type Restack } from './stack'
import type { BoardDisplay, Settings } from '../galleryTypes'
import type {
  Added,
  BoardSummary,
  Boards,
  Edit,
  EditingBoard,
  Geometry,
  Item,
  Snapshot,
  Source,
  Viewport,
} from './types'
import './Board.css'

type View = { kind: 'loading' } | { kind: 'empty' } | { kind: 'choose' } | { kind: 'board'; board: EditingBoard }
type Dialog = 'create' | 'rename' | 'delete' | null
type Moment = { items: Item[]; selected: Set<number> }

const VIEW_SETTLE = 300

const OPACITY_MIN = 30
const OPACITY_MAX = 100

const shownImages = (items: Item[]) => [
  ...new Set(items.filter((i) => i.source.status === 'available').map((i) => i.source.image_id!)),
]

const locate = async (ids: number[]): Promise<Record<number, string>> =>
  Object.fromEntries(
    await Promise.all(
      ids.map((id) =>
        invoke<{ path: string }>('image_detail', { id }).then(
          (d) => [id, d.path] as const,
          () => [id, ''] as const,
        ),
      ),
    ),
  )

export default function BoardApp() {
  const [session, setSession] = useState(0)
  const [boards, setBoards] = useState<BoardSummary[]>([])
  const [view, setView] = useState<View>({ kind: 'loading' })
  const [dialog, setDialog] = useState<Dialog>(null)
  const [error, setError] = useState<string | null>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, scale: 1 })
  const viewNow = useRef(viewport)
  const viewTimer = useRef<number>(undefined)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [fit, setFit] = useState<number[] | null>(null)
  const fitted = useCallback(() => setFit(null), [])
  const [paths, setPaths] = useState<Record<number, string>>({})
  const revision = useRef(0)
  const [save, setSave] = useState<SaveState>({ kind: 'saved' })
  const queue = useRef(
    saveQueue<{ edit: Edit; snapshot: Snapshot }>(async ({ edit, snapshot }) => {
      const saved = await invoke<EditingBoard>('save_board', { edit, revision: revision.current + 1, snapshot })
      revision.current = saved.board.revision
      const sources = new Map(saved.board.items.map((i) => [i.id, i.source]))
      const stale = (i: Item) => sources.has(i.id) && sources.get(i.id)!.status !== i.source.status
      setView((v) =>
        v.kind === 'board' && v.board.board.id === saved.board.id && v.board.board.items.some(stale)
          ? {
              kind: 'board',
              board: {
                ...v.board,
                board: {
                  ...v.board.board,
                  items: v.board.board.items.map((i) => (stale(i) ? { ...i, source: sources.get(i.id)! } : i)),
                },
              },
            }
          : v,
      )
    }, setSave),
  ).current
  const held = useRef(false)
  const revealing = useRef(0)
  const locked = useCallback(() => held.current || revealing.current > 0, [])
  const history = useRef<{ past: Moment[]; future: Moment[] }>({ past: [], future: [] })
  useFlush(async () => {
    settleView()
    held.current = true
    await queue.flush()
  })

  const [display, setDisplay] = useState<BoardDisplay>({ always_on_top: false, opacity: OPACITY_MAX })
  const [hideMode, setHideMode] = useState(false)
  const applied = useRef(display)
  const displayQueue = useRef(
    saveQueue<BoardDisplay>(
      async (next) => {
        await invoke('set_board_display', { alwaysOnTop: next.always_on_top, opacity: next.opacity })
        applied.current = next
        setError(null)
      },
      (state) => {
        if (state.kind !== 'failed') return
        displayQueue.clear()
        setDisplay(applied.current)
        setError(state.error)
      },
    ),
  ).current
  function changeDisplay(change: Partial<BoardDisplay>) {
    const next = { ...display, ...change }
    setDisplay(next)
    displayQueue.push(next)
  }

  const current = view.kind === 'board' ? view.board.board : null
  const latest = useRef(view)
  latest.current = view

  function commit(edit: Edit, items: Item[]) {
    clearTimeout(viewTimer.current)
    viewTimer.current = undefined
    queue.push({
      edit,
      snapshot: {
        viewport: viewNow.current,
        items: items.map((i) => ({ id: i.id, source_id: i.source.id, geometry: i.geometry })),
      },
    })
  }

  function settleView() {
    if (viewTimer.current === undefined) return
    const v = latest.current
    if (v.kind === 'board') commit(v.board.edit, v.board.board.items)
  }
  const settleRef = useRef(settleView)
  settleRef.current = settleView

  const look = useCallback(
    (update: (viewport: Viewport) => Viewport) => {
      if (locked()) return
      viewNow.current = update(viewNow.current)
      setViewport(viewNow.current)
      clearTimeout(viewTimer.current)
      viewTimer.current = window.setTimeout(() => settleRef.current(), VIEW_SETTLE)
    },
    [locked],
  )
  useEffect(() => () => clearTimeout(viewTimer.current), [])
  const summary = boards.find((b) => b.id === current?.id)

  function loaded(list: Boards) {
    setSession(list.session)
    setBoards(list.boards)
    return list
  }
  async function reload() {
    return loaded(await invoke<Boards>('list_boards'))
  }

  function show(board: EditingBoard, added: number[] = []) {
    const before = latest.current
    if (before.kind !== 'board' || before.board.board.id !== board.board.id) history.current = { past: [], future: [] }
    if (added.length) {
      history.current.past.push({
        items: board.board.items.filter((i) => !added.includes(i.id)),
        selected: new Set(),
      })
      history.current.future = []
    }
    setView({ kind: 'board', board })
    clearTimeout(viewTimer.current)
    viewTimer.current = undefined
    viewNow.current = board.board.viewport
    setViewport(board.board.viewport)
    setSelected(new Set(added))
    revision.current = board.board.revision
  }

  async function open(id: number, s = session, added: number[] = []) {
    setError(null)
    settleView()
    try {
      await queue.flush()
    } catch {
      return false
    }
    try {
      show(await invoke<EditingBoard>('open_board', { session: s, id }), added)
      return true
    } catch (e) {
      setError(String(e))
      return false
    }
  }

  // 開いたときの分は1度だけ受け取る。開発時の StrictMode が開く処理を2回流しても、2回目に追加を失わないため
  const mounted = useRef<Promise<Added | null>>(null)
  async function reveal(s: number, onMount = false) {
    const take = () => invoke<Added | null>('take_board_reveal')
    const added = await (onMount ? (mounted.current ??= take()) : take())
    if (!added) return false
    if (await open(added.board_id, s, added.placements)) setFit(added.placements)
    return true
  }
  async function revealAfterAdd() {
    revealing.current++
    try {
      await reveal((await reload()).session)
    } catch (e) {
      setError(String(e))
    } finally {
      revealing.current--
    }
  }
  const onReveal = useEffectEvent(() => revealAfterAdd())
  const onImagesChanged = useEffectEvent(() => refresh().catch((e) => setError(String(e))))
  const onReplaced = useEffectEvent((replaced: { from: number; to: Source }[]) => replace(replaced))
  const load = useEffectEvent(() => {
    invoke<Boards>('list_boards')
      .then(loaded)
      .then(async (list) => {
        if (await reveal(list.session, true)) return
        if (list.last_board_id !== null && (await open(list.last_board_id, list.session))) return
        setView({ kind: list.boards.length ? 'choose' : 'empty' })
      })
      .catch((e) => {
        setError(String(e))
        setView({ kind: 'choose' })
      })
    invoke<Settings>('load_settings').then(({ board_window: { always_on_top, opacity }, hide_mode }) => {
      applied.current = { always_on_top, opacity }
      setDisplay(applied.current)
      setHideMode(hide_mode)
    })
  })
  useEffect(() => {
    load()
    const unlisten = [
      getCurrentWindow().listen('board-reveal', () => onReveal()),
      getCurrentWindow().listen('release', () => (held.current = false)),
      getCurrentWindow().listen('images-changed', () => onImagesChanged()),
      getCurrentWindow().listen<{ from: number; to: Source }[]>('board-replaced', (e) => onReplaced(e.payload)),
      getCurrentWindow().listen<boolean>('hide-mode', (e) => setHideMode(e.payload)),
    ]
    return () => unlisten.forEach((p) => p.then((f) => f()))
  }, [])

  const items = view.kind === 'board' ? view.board.board.items : null
  useEffect(() => {
    const ids = shownImages(items ?? []).filter((id) => !(id in paths))
    if (ids.length) locate(ids).then((found) => setPaths((p) => ({ ...p, ...found })))
  }, [items, paths])

  async function refresh() {
    const v = latest.current
    if (v.kind !== 'board') return
    const moments = [...history.current.past, ...history.current.future]
    const ids = [...new Set([v.board.board.items, ...moments.map((m) => m.items)].flat().map((i) => i.source.id))]
    if (!ids.length) return
    const found = await invoke<Source[]>('board_sources', { session: v.board.edit.library_session, ids })
    const sources = new Map(found.map((s) => [s.id, s]))
    const renew = (items: Item[]) => items.map((i) => ({ ...i, source: sources.get(i.source.id) ?? i.source }))
    const located = await locate(shownImages(renew(v.board.board.items)))
    const { past, future } = history.current
    const renewAll = (list: Moment[]) => list.map((m) => ({ ...m, items: renew(m.items) }))
    history.current = { past: renewAll(past), future: renewAll(future) }
    setView((now) =>
      now.kind === 'board' && now.board.board.id === v.board.board.id
        ? { kind: 'board', board: { ...now.board, board: { ...now.board.board, items: renew(now.board.board.items) } } }
        : now,
    )
    setPaths((p) => ({ ...p, ...located }))
  }

  async function replace(replaced: { from: number; to: Source }[]) {
    const v = latest.current
    if (v.kind !== 'board') return
    revealing.current++
    try {
      const to = new Map(replaced.map((r) => [r.from, r.to]))
      const renew = (items: Item[]) =>
        items.map((i) => {
          const source = to.get(i.source.id)
          return source ? { ...i, source, geometry: replacedGeometry(i.geometry, source) } : i
        })
      const { past, future } = history.current
      const renewAll = (list: Moment[]) => list.map((m) => ({ ...m, items: renew(m.items) }))
      history.current = { past: renewAll(past), future: renewAll(future) }
      await open(v.board.board.id)
    } finally {
      revealing.current--
    }
  }

  function put({ edit, board }: EditingBoard, items: Item[]) {
    setView({ kind: 'board', board: { edit, board: { ...board, items } } })
    commit(edit, items)
    setBoards((list) => list.map((b) => (b.id === board.id ? { ...b, placement_count: items.length } : b)))
  }

  function apply(change: (items: Item[]) => Item[]) {
    if (view.kind !== 'board' || locked()) return
    history.current.past.push({ items: view.board.board.items, selected })
    history.current.future = []
    put(view.board, change(view.board.board.items))
  }

  function travel(from: 'past' | 'future') {
    if (view.kind !== 'board' || locked()) return
    const moment = history.current[from].pop()
    if (!moment) return
    history.current[from === 'past' ? 'future' : 'past'].push({ items: view.board.board.items, selected })
    put(view.board, moment.items)
    setSelected(moment.selected)
  }

  async function dropImages(images: number[], at: Point) {
    const v = latest.current
    if (v.kind !== 'board' || locked()) return
    revealing.current++
    try {
      setError(null)
      settleView()
      try {
        await queue.flush()
      } catch {
        return
      }
      const before = latest.current
      if (before.kind !== 'board' || before.board.board.id !== v.board.board.id) return
      let dropped: EditingBoard
      try {
        dropped = await invoke<EditingBoard>('drop_on_board', {
          edit: before.board.edit,
          revision: revision.current + 1,
          images,
          at,
        })
      } catch (e) {
        setError(`ボードに追加できません（${e}）`)
        return
      }
      revision.current = dropped.board.revision
      const old = new Set(before.board.board.items.map((i) => i.id))
      history.current.past.push({ items: before.board.board.items, selected })
      history.current.future = []
      setView({ kind: 'board', board: dropped })
      setSelected(new Set(dropped.board.items.filter((i) => !old.has(i.id)).map((i) => i.id)))
      setBoards((list) =>
        list.map((b) => (b.id === dropped.board.id ? { ...b, placement_count: dropped.board.items.length } : b)),
      )
    } finally {
      revealing.current--
    }
  }

  function reshape(changed: Map<number, Geometry>) {
    apply((items) => items.map((i) => (changed.has(i.id) ? { ...i, geometry: changed.get(i.id)! } : i)))
  }

  function align() {
    if (view.kind !== 'board') return
    const all = view.board.board.items
    const picked = all.filter((i) => selected.has(i.id))
    reshape(arrange(new Map((picked.length ? picked : all).map((i) => [i.id, i.geometry]))))
  }

  function discard() {
    if (locked()) return
    apply((items) => items.filter((i) => !selected.has(i.id)))
    setSelected(new Set())
  }

  function reorder(to: Restack) {
    if (view.kind !== 'board') return
    const next = restack(view.board.board.items, selected, to)
    if (next) apply(() => next)
  }

  function select(ids: number[]) {
    if (!locked()) setSelected(new Set(ids))
  }

  async function create(name: string) {
    settleView()
    await queue.flush().catch(() => {
      throw '今のボードを保存できないため、新しいボードを作れません'
    })
    const board = await invoke<EditingBoard>('create_board', { session, name })
    setDialog(null)
    setError(null)
    show(board)
    await reload()
  }

  async function rename(name: string) {
    const renamed = await invoke<BoardSummary>('rename_board', { session, id: current!.id, name })
    setDialog(null)
    setBoards((list) => list.map((b) => (b.id === renamed.id ? renamed : b)))
    setView((v) =>
      v.kind === 'board'
        ? { kind: 'board', board: { ...v.board, board: { ...v.board.board, name: renamed.name } } }
        : v,
    )
  }

  async function remove() {
    setDialog(null)
    try {
      await invoke('delete_board', { session, id: current!.id })
    } catch (e) {
      setError(String(e))
      return
    }
    setError(null)
    clearTimeout(viewTimer.current)
    viewTimer.current = undefined
    queue.clear()
    const list = await reload().catch(() => ({ boards: boards.filter((b) => b.id !== current!.id) }))
    setView({ kind: list.boards.length ? 'choose' : 'empty' })
  }

  function openMenu(e: React.MouseEvent<HTMLButtonElement>) {
    // ポップオーバーは最前面の層に出るので、ボタンの真下へ置く
    const r = e.currentTarget.getBoundingClientRect()
    menu.current?.style.setProperty('top', `${r.bottom}px`)
    menu.current?.style.setProperty('left', `${r.left}px`)
  }

  function act(next: Dialog) {
    menu.current?.hidePopover()
    setDialog(next)
  }

  const names = boards.map((b) => b.name)
  const placementCount = summary?.placement_count ?? current?.items.length ?? 0

  if (view.kind === 'loading') return null
  return (
    <div className="board">
      {view.kind === 'empty' ? (
        <main className="board__empty" aria-label="アイデアボード">
          <p>ボードはまだありません。</p>
          <button type="button" className="button button--primary" onClick={() => setDialog('create')}>
            <Icon d={ICONS.plus} />
            ボードを作成
          </button>
          {error && (
            <span role="alert">
              <Status kind="error">{error}</Status>
            </span>
          )}
        </main>
      ) : (
        <>
          <header className="board__toolbar">
            <select
              className="board__select"
              aria-label="ボード"
              value={current?.id ?? ''}
              onChange={(e) => open(Number(e.target.value))}
            >
              {!current && (
                <option value="" disabled>
                  ボードを選ぶ
                </option>
              )}
              {boards.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            {current && (
              <>
                <button
                  type="button"
                  className="button button--icon"
                  aria-label="ボードの操作"
                  title="ボードの操作"
                  aria-haspopup="menu"
                  popoverTarget="board-menu"
                  onClick={openMenu}
                >
                  <Icon d={ICONS.ellipsis} />
                </button>
                <div ref={menu} id="board-menu" className="menu" role="menu" popover="auto">
                  <button type="button" role="menuitem" className="menu__item" onClick={() => act('rename')}>
                    名前を変更…
                  </button>
                  <button type="button" role="menuitem" className="menu__item" onClick={() => act('delete')}>
                    削除…
                  </button>
                </div>
              </>
            )}
            <button type="button" className="button" onClick={() => setDialog('create')}>
              <Icon d={ICONS.plus} />
              新しいボード
            </button>
            {current && (
              <>
                <button
                  type="button"
                  className="button"
                  disabled={!current.items.length}
                  onClick={() => setFit(current.items.map((i) => i.id))}
                >
                  <Icon d={ICONS.maximize} />
                  全体を表示
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={!selected.size}
                  onClick={() => setFit([...selected])}
                >
                  <Icon d={ICONS.scan} />
                  選択画像を表示
                </button>
                <button type="button" className="button" disabled={!current.items.length} onClick={align}>
                  <Icon d={ICONS.layoutGrid} />
                  整列
                </button>
              </>
            )}
            <button
              type="button"
              className="button board__pin"
              aria-pressed={display.always_on_top}
              onClick={() => changeDisplay({ always_on_top: !display.always_on_top })}
            >
              <Icon d={ICONS.pin} />
              最前面に固定
            </button>
            <label className="board__opacity">
              不透明度
              <input
                className="slider"
                type="range"
                min={OPACITY_MIN}
                max={OPACITY_MAX}
                value={display.opacity}
                onChange={(e) => changeDisplay({ opacity: Number(e.target.value) })}
              />
              {/* 値はスライダーが読み上げる。output にすると role="status" が保存の状態と重なる */}
              <span className="board__percent" aria-hidden="true">
                {display.opacity}%
              </span>
            </label>
            <button
              type="button"
              className="button"
              disabled={display.opacity === OPACITY_MAX}
              onClick={() => changeDisplay({ opacity: OPACITY_MAX })}
            >
              100%に戻す
            </button>
            {current && save.kind !== 'failed' && (
              <span className="board__save" role="status">
                {save.kind === 'saving' ? '保存中…' : '保存済み'}
              </span>
            )}
          </header>
          {current && save.kind === 'failed' && (
            <div className="board__error" role="alert">
              <Status kind="error">保存できませんでした（{save.error}）</Status>
              <button type="button" className="button" onClick={() => queue.retry()}>
                再試行
              </button>
            </div>
          )}
          {error && (
            <div className="board__error" role="alert">
              <Status kind="error">{error}</Status>
            </div>
          )}
          {current ? (
            <Canvas
              board={current}
              paths={paths}
              viewport={viewport}
              selected={selected}
              fit={fit}
              locked={locked}
              onViewport={look}
              onFitted={fitted}
              onSelect={select}
              onGeometry={reshape}
              onRemove={discard}
              onUndo={() => travel('past')}
              onRedo={() => travel('future')}
              onRestack={reorder}
              onArrange={align}
              onReveal={(id) => invoke('show_in_gallery', { id }).catch((e) => setError(String(e)))}
              onDropImages={dropImages}
              hideMode={hideMode}
            />
          ) : (
            <main className="board__choose" aria-label="ボードを選ぶ">
              <p>開くボードを選んでください。</p>
              <ul className="board__list">
                {boards.map((b) => (
                  <li key={b.id}>
                    <button type="button" className="board__list-item" onClick={() => open(b.id)}>
                      <span>{b.name}</span>
                      <span className="board__count">{b.placement_count}枚</span>
                    </button>
                  </li>
                ))}
              </ul>
            </main>
          )}
        </>
      )}
      {dialog === 'create' && (
        <NameDialog
          title="新しいボード"
          action="作成"
          initial={defaultName(names)}
          onSubmit={create}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'rename' && current && (
        <NameDialog
          title="ボードの名前を変更"
          action="変更"
          initial={current.name}
          onSubmit={rename}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'delete' && current && (
        <ConfirmDialog title="ボードを削除" confirm="削除する" onConfirm={remove} onClose={() => setDialog(null)}>
          「{current.name}」と、置いた画像 {placementCount}
          枚の配置を削除します。元の画像はライブラリに残ります。削除は取り消せません。
        </ConfirmDialog>
      )}
    </div>
  )
}
