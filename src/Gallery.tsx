import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { message, open } from '@tauri-apps/plugin-dialog'
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { recentLimit, rememberTag } from './choices'
import ConfirmDialog from './ConfirmDialog'
import { ACTION_LABELS, type ImageAction, imageMenu, parentMoves, useContextMenu } from './contextMenu'
import CategoryDialog from './CategoryDialog'
import MergeDialog from './MergeDialog'
import { flushAll } from './flush'
import { Icon, ICONS } from './icons'
import GalleryHeader, { SEARCH_BY_IMAGE } from './GalleryHeader'
import GalleryToolbar, { THUMB_MAX, THUMB_MIN, ThumbSlider, WeightSliders } from './GalleryToolbar'
import { addTag, dropTag, editImages, hideMarked, named, removeImages, swapTag } from './galleryData'
import Detail, { NOT_COMPUTED } from './Detail'
import { countImages, type Filter, filterImages, NO_FILTER } from './filter'
import MoveFailDialog from './MoveFailDialog'
import Masonry from './Masonry'
import SettingsPage, { type SettingsKind } from './SettingsPage'
import Sidebar from './Sidebar'
import NameDialog from './NameDialog'
import { readSmartFolder, type SmartFolder, writeSmartFolder } from './smartFolder'
import SkipDialog from './SkipDialog'
import TidyDialog from './TidyDialog'
import Status from './Status'
import StatusbarResult, { FeaturesProgress, OriginProgress, type Result } from './StatusbarResult'
import MissingPanel from './MissingPanel'
import TrashPanel from './TrashPanel'
import type { Boards } from './board/types'
import type { Detail as DetailData, Done, Image, Merged, RecentLibrary, Restored, Settings, Tag } from './galleryTypes'
import type {
  Backfill,
  BackfillCounts,
  FeaturesStatus,
  ImportProgress,
  ModelFetch,
  Report,
  ScanReport,
  Skipped,
} from './importTypes'
import { showGroups } from './origin'
import { EMPTY_SELECTION, keepOnly, select } from './selection'
import { changeWeight, fillWeights, rankSimilar, type Similar, type Weights } from './similarity'
import { type SortKey, sortImages } from './sort'
import { useLibrary } from './useLibrary'
import type { PoseOf } from './pose'
import { useZoom, ZOOM_STEP } from './useZoom'
import { IMAGE_DRAG } from './imageDrag'
import { actualSize, FIT } from './zoomView'
import ZoomPanel, { ZoomSlider } from './ZoomPanel'
import './Gallery.css'

const AddDialog = lazy(() => import('./board/AddDialog'))

type Props = {
  root: string
  recent: RecentLibrary[]
  settings: Settings
  onSettings: (settings: Settings) => Promise<void>
  onSwitch: (path?: string) => void
  onReopen: () => void
}

const FEATURES_IDLE: FeaturesStatus = { running: false, done: 0, total: 0, failed: 0, error: null }

export default function Gallery({ root, recent, settings, onSettings, onSwitch, onReopen }: Props) {
  const [sort, setSort] = useState<SortKey>('imported')
  const [recentTags, setRecentTags] = useState<number[]>([])
  const [filter, setFilter] = useState(NO_FILTER)
  const [progress, setProgress] = useState<ImportProgress | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const lib = useLibrary(setResult)
  const { loadError, reload, reloadTrash, reloadMissing } = lib
  const hiding = settings.hide_mode
  const data = useMemo(() => ({ ...lib.data, images: hideMarked(lib.data.images, hiding) }), [lib.data, hiding])
  const imageLibrary = lib.data.kind === 'image'
  const videoLibrary = lib.data.kind === 'video'
  const boardOn = settings.board_enabled && imageLibrary
  const similarityOn = settings.similarity_enabled && imageLibrary
  const trash = useMemo(() => hideMarked(lib.trash, hiding), [lib.trash, hiding])
  const missing = useMemo(() => hideMarked(lib.missing, hiding), [lib.missing, hiding])
  const hiddenCount =
    lib.data.images.length - data.images.length + lib.trash.length - trash.length + lib.missing.length - missing.length
  const [showSkipped, setShowSkipped] = useState(false)
  const [showNotes, setShowNotes] = useState(false)
  const [tidying, setTidying] = useState<(Skipped & { kind: 'duplicate' }) | null>(null)
  const [selection, setSelection] = useState(EMPTY_SELECTION)
  const [zoom, setZoom] = useState(false)
  const [settingsKind, setSettingsKind] = useState<SettingsKind | null>(null)
  const settingsOpen = settingsKind !== null
  const [detailOpen, setDetailOpen] = useState(true)
  const [detailMotion, setDetailMotion] = useState<'opening' | 'closing' | null>(null)
  const detailShown = detailOpen && detailMotion !== 'closing'
  function toggleDetail(open = !detailShown) {
    // 動きを減らす設定では animationend が来ないので、すぐ切り替える
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (open) {
      setDetailOpen(true)
      setDetailMotion(still ? null : 'opening')
    } else if (still) setDetailOpen(false)
    else setDetailMotion('closing')
  }
  const [detail, setDetail] = useState<{ id: number; detail?: DetailData; error?: string } | null>(null)
  const busy = useRef(false)
  const [aside, setAside] = useState<'trash' | 'missing' | null>(null)
  const inTrash = aside === 'trash'
  const inMissing = aside === 'missing'
  const [scanning, setScanning] = useState<ImportProgress | null>(null)
  const [backfill, setBackfill] = useState<Backfill | null>(null)
  const [backfilled, setBackfilled] = useState(0)
  const [modelFetch, setModelFetch] = useState<ModelFetch | null>(null)
  const [originSearch, setOriginSearch] = useState<ImportProgress | null>(null)
  const [groups, setGroups] = useState<number[][] | null>(null)
  const [features, setFeatures] = useState<FeaturesStatus>(FEATURES_IDLE)
  useEffect(() => {
    invoke<FeaturesStatus>('features_status')
      .then(setFeatures)
      .catch((e) => console.error(e))
  }, [settingsOpen])

  const thumbWidth = Math.min(THUMB_MAX, Math.max(THUMB_MIN, settings.thumb_width))
  function changeSettings(next: Partial<Settings>) {
    onSettings({ ...settings, ...next }).catch((e) => setResult({ kind: 'error', message: String(e) }))
  }

  async function scan() {
    if (busy.current) return
    busy.current = true
    setScanning({ done: 0, total: 0 })
    try {
      setResult({ kind: 'scan', report: await invoke<ScanReport>('scan_library') })
    } catch (e) {
      setResult({ kind: 'error', message: `差分を確認できません（${e}）` })
    }
    busy.current = false
    setScanning(null)
    await Promise.all([reload(), reloadTrash(), reloadMissing()])
  }

  useEffect(() => {
    Promise.all([reload(), reloadTrash(), reloadMissing()]).then(() => latest.current.scan())
  }, [reload, reloadTrash, reloadMissing])

  const [similar, setSimilar] = useState<(Similar & { base: number | null; lead: Lead }) | null>(null)
  const leadSrc = similar?.lead.src
  useEffect(() => () => void (leadSrc?.startsWith('blob:') && URL.revokeObjectURL(leadSrc)), [leadSrc])
  const [weights, setWeights] = useState<Weights>({})
  const ranking = useDeferredValue(weights)
  const rankedIds = useMemo(() => similar && rankSimilar(similar, ranking), [similar, ranking])
  const byId = useMemo(() => new Map(data.images.map((i) => [i.id, i])), [data.images])
  const ranked = useMemo(() => rankedIds?.flatMap((id) => byId.get(id) ?? []), [rankedIds, byId])

  const sorted = useMemo(() => sortImages(data.images, sort), [data.images, sort])
  const matched = useMemo(
    () => filterImages(ranked ?? sorted, data.categories, data.tags, filter, settings.category_children),
    [ranked, sorted, data.categories, data.tags, filter, settings.category_children],
  )
  const allGroups = useMemo(() => groups && showGroups(groups, byId, null), [groups, byId])
  const shownGroups = useMemo(
    () => groups && showGroups(groups, byId, new Set(matched.map((i) => i.id))),
    [groups, byId, matched],
  )
  const images = useMemo(() => shownGroups?.flat() ?? matched, [shownGroups, matched])
  const counts = useMemo(
    () => countImages(data.images, data.categories, settings.category_children),
    [data.images, data.categories, settings.category_children],
  )
  const whole = useMemo(() => allGroups?.flat() ?? ranked ?? data.images, [allGroups, ranked, data.images])
  const filtered = images.length !== whole.length

  function changeFilter(next: Filter) {
    setFilter(next)
    setSettingsKind(null)
    if (aside) {
      setAside(null)
      setSelection(EMPTY_SELECTION)
    }
  }

  const [smartFolders, setSmartFolders] = useState<SmartFolder[]>([])
  const [opened, setOpened] = useState<{ id: number; saved: string } | null>(null)
  const [savingSmart, setSavingSmart] = useState(false)
  const currentSmart = writeSmartFolder({ filter, sort, children: settings.category_children })
  const openedSmart = (opened?.saved === currentSmart && smartFolders.find((f) => f.id === opened.id)) || null
  useEffect(() => {
    invoke<SmartFolder[]>('list_smart_folders')
      .then(setSmartFolders)
      .catch((e) => setResult({ kind: 'error', message: `スマートフォルダを読めません（${e}）` }))
  }, [])
  const reloadSmart = async () => setSmartFolders(await invoke<SmartFolder[]>('list_smart_folders'))
  function openSmart(folder: SmartFolder) {
    const { saved, dropped } = readSmartFolder(folder.filter, data.categories, data.tags)
    changeFilter(saved.filter)
    setSort(saved.sort)
    if (saved.children !== settings.category_children) changeSettings({ category_children: saved.children })
    setOpened({ id: folder.id, saved: writeSmartFolder(saved) })
    if (dropped)
      setResult({
        kind: 'info',
        message: `「${folder.name}」の条件から、なくなったタグとカテゴリ ${dropped}件を外しました`,
      })
  }
  const canSaveSmart =
    currentSmart !== writeSmartFolder({ filter: NO_FILTER, sort: 'imported', children: settings.category_children })

  const listed = inTrash ? trash : inMissing ? missing : images
  const listKey = JSON.stringify([sort, filter, aside, similar?.lead.src ?? null, groups !== null])
  const scrolled = useRef(0)
  const entryTop = useRef(0)
  const restoreTop = useRef<number | undefined>(undefined)
  useEffect(() => {
    restoreTop.current = undefined
  }, [listKey])
  const order = useMemo(() => listed.map((i) => i.id), [listed])
  const ids = useMemo(() => [...selection.ids], [selection.ids])
  useEffect(() => setSelection((s) => keepOnly(s, new Set(order))), [order])
  const pool = listed === images ? data.images : listed
  const selected = useMemo(() => pool.filter((i) => selection.ids.has(i.id)), [pool, selection.ids])
  const only = !aside && ids.length === 1 ? ids[0] : null
  const selectedImage = only === null ? null : (selected[0] ?? null)
  const shown = detail && detail.id === only ? detail : null
  const place = selectedImage && `${selectedImage.category_id}/${selectedImage.file_name}`

  useEffect(() => {
    if (only === null) return
    let current = true
    invoke<DetailData>('image_detail', { id: only }).then(
      (d) => current && setDetail({ id: only, detail: d }),
      (e) => current && setDetail({ id: only, error: String(e) }),
    )
    return () => {
      current = false
    }
  }, [only, place, backfilled, features.done])

  const zoomed = zoom ? selectedImage : null
  const at = zoomed ? order.indexOf(zoomed.id) : -1
  const moveTo = useCallback((id: number) => setSelection({ ids: new Set([id]), anchor: id }), [])
  const zoomView = useZoom(zoomed)
  const { changeView, zoomBy } = zoomView
  const [poseOn, setPoseOn] = useState(false)
  const [pose, setPose] = useState<{ id: number; people: number[][] } | null>(null)
  const zoomedId = zoomed?.id ?? null
  useEffect(() => {
    if (zoomedId === null || !similarityOn) return
    let current = true
    invoke<PoseOf>('image_pose', { id: zoomedId }).then(
      (p) => current && setPose({ id: zoomedId, people: p.people }),
      () => current && setPose({ id: zoomedId, people: [] }),
    )
    return () => {
      current = false
    }
  }, [zoomedId, similarityOn, features.done])
  const people = similarityOn && pose && pose.id === zoomedId ? pose.people : []
  const step = (by: number) => {
    const id = order[at + by]
    if (id !== undefined) moveTo(id)
  }

  const onKey = (e: KeyboardEvent) => {
    if ((e.target as Element).closest('dialog')) return
    const key = e.key.toLowerCase()
    // ⇧⌘F はメニューの「似た画像を探す」。ここで止めるとメニューに届かない
    if (e.metaKey && !e.shiftKey && key === 'f') {
      e.preventDefault()
      document.getElementById('search')?.focus()
      return
    }
    if (e.metaKey && key === ',') {
      e.preventDefault()
      setSettingsKind((k) => k ?? 'general')
      return
    }
    if (settingsOpen) {
      if (e.key === 'Escape') setSettingsKind(null)
      else if (e.metaKey && key === 'a' && !(e.target as Element).closest('input, textarea, select')) e.preventDefault()
      return
    }
    if ((e.target as Element).closest('input, textarea, select')) return
    if (e.metaKey && key === 'i') {
      e.preventDefault()
      toggleDetail()
      return
    }
    // 拡大表示の倍率（プレビューと同じキー）。JIS 配列の ⌘＋ は ; のキーで届く
    if (zoomed && e.metaKey && ['=', '+', ';', '-', '0', '9'].includes(e.key)) {
      e.preventDefault()
      if (e.key === '-') zoomBy(1 / ZOOM_STEP)
      else if (e.key === '0') changeView(actualSize)
      else if (e.key === '9') changeView(() => FIT)
      else zoomBy(ZOOM_STEP)
      return
    }
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (e.key === 'Escape') {
      if (zoomed) setZoom(false)
      else if (selection.ids.size) setSelection(EMPTY_SELECTION)
      else if (groups) closeGroups()
      else closeSimilar()
    } else if (by && zoomed) {
      e.preventDefault()
      step(by)
    } else if (e.key === ' ') {
      e.preventDefault()
      if (zoomed) setZoom(false)
      else if (selectedImage && !aside) setZoom(true)
    } else if (e.metaKey && key === 'a' && !zoomed) {
      e.preventDefault()
      setSelection({ ids: new Set(order), anchor: order[0] ?? null })
    } else if (e.metaKey && e.key === 'Backspace' && !aside && selection.ids.size) {
      e.preventDefault()
      trashImages([...selection.ids])
    } else if (key === 't' && !e.metaKey && !e.ctrlKey && !e.altKey && selection.ids.size && !aside) {
      e.preventDefault()
      document.getElementById('detail-tag')?.focus()
    }
  }
  useEffect(() => {
    const listener = (e: KeyboardEvent) => latest.current.onKey(e)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  async function start(paths: string[]) {
    if (busy.current || !paths.length) return
    busy.current = true
    setProgress({ done: 0, total: 0 })
    try {
      setResult({ kind: 'report', report: await invoke<Report>('import_paths', { paths, category: null }) })
    } catch (e) {
      setResult({ kind: 'error', message: String(e) })
    }
    busy.current = false
    setProgress(null)
    reload()
  }

  async function startBackfill() {
    setBackfill({ running: true, counts: null, error: null })
    try {
      const counts = await invoke<BackfillCounts>('backfill_sources')
      setBackfill({ running: false, counts, error: null })
    } catch (e) {
      setBackfill((b) => ({ running: false, counts: b?.counts ?? null, error: String(e) }))
    }
    setBackfilled((n) => n + 1)
  }

  async function fetchModels() {
    setModelFetch({ running: true, progress: null, error: null })
    try {
      await invoke('prepare_models')
    } catch (e) {
      setModelFetch({ running: false, progress: null, error: String(e) })
      return
    }
    setModelFetch(null)
    latest.current.changeSettings({ similarity_enabled: true })
  }

  async function restoreLibrary(path: string) {
    if (busy.current) throw '取り込みか Finder での変更の反映が終わってから、もう一度選んでください'
    try {
      await flushAll()
    } catch {
      throw 'メモを保存できないため、管理情報をインポートできません'
    }
    try {
      await invoke('close_board_window')
    } catch (e) {
      throw `ボードを保存できないため、管理情報をインポートできません（${e}）`
    }
    await invoke('restore_library', { path })
    onReopen()
  }

  function leave(path?: string) {
    // メニューのショートカットはダイアログの間も届く。ほかのショートカットと同じく、ダイアログの間は効かせない
    if (document.querySelector('dialog[open]')) return
    if (busy.current) {
      message('取り込みか Finder での変更の反映が終わってから、もう一度選んでください。', {
        title: 'ライブラリを切り替えられません',
        kind: 'warning',
      })
      return
    }
    flushAll()
      .then(
        () =>
          invoke('close_board_window').catch((e) => {
            throw `ボードを保存できないため、ライブラリを切り替えられません（${e}）`
          }),
        () => {
          throw 'メモを保存できないため、ライブラリを切り替えられません'
        },
      )
      .then(
        () => onSwitch(path),
        (e) => setResult({ kind: 'error', message: String(e) }),
      )
  }

  function openBoard() {
    if (!boardOn) return
    invoke('show_board_window').catch((e) => setResult({ kind: 'error', message: String(e) }))
  }

  const [adding, setAdding] = useState<number[] | null>(null)
  const canAdd = boardOn && !aside && !settingsOpen && ids.length > 0
  function addToBoard() {
    // メニューのショートカットはダイアログの間も届く。ほかのショートカットと同じく、ダイアログの間は効かせない
    if (!canAdd || document.querySelector('dialog[open]')) return
    setMenuAt(null)
    setAdding(ids)
  }
  const canFindSimilar = similarityOn && only !== null && !!shown?.detail?.similar
  const canTrash = !aside && !settingsOpen && ids.length > 0
  const canGoogle = imageLibrary && only !== null && !settingsOpen
  const dialogOpen = useDialogOpen()
  useEffect(() => {
    invoke('report_gallery', {
      gallery: true,
      addable: canAdd,
      similar: canFindSimilar,
      trash: canTrash,
      google: canGoogle,
      dialog: dialogOpen,
    }).catch((e) => console.error(e))
  }, [canAdd, canFindSimilar, canTrash, canGoogle, dialogOpen])
  useEffect(
    () => () => {
      const off = { gallery: false, addable: false, similar: false, trash: false, google: false, dialog: false }
      invoke('report_gallery', off).catch((e) => console.error(e))
    },
    [],
  )

  async function searchGoogle(id: number) {
    try {
      if (await invoke<boolean>('search_google', { id }))
        setResult({ kind: 'info', message: '画像をコピーしました。開いたページで ⌘V を押してください' })
    } catch (e) {
      setResult({ kind: 'error', message: `Google 画像検索で探せません（${e}）` })
    }
  }
  function searchGoogleFromMenu() {
    if (only === null || !canGoogle || document.querySelector('dialog[open]')) return
    setMenuAt(null)
    searchGoogle(only)
  }

  const { at: menuAt, setAt: setMenuAt, ref: contextMenu } = useContextMenu()
  const [lastBoard, setLastBoard] = useState<{ session: number; id: number; name: string } | null>(null)
  async function openContextMenu(id: number, e: React.MouseEvent) {
    e.preventDefault()
    if (!selection.ids.has(id)) setSelection({ ids: new Set([id]), anchor: id })
    const at = { x: e.clientX, y: e.clientY }
    let last = null
    if (boardOn && !aside) {
      try {
        const list = await invoke<Boards>('list_boards')
        const board = list.boards.find((b) => b.id === list.last_added_board_id)
        if (board) last = { session: list.session, id: board.id, name: board.name }
      } catch (err) {
        console.error(err)
      }
    }
    setLastBoard(last)
    setMenuAt(at)
  }
  function startDrag(id: number, e: React.DragEvent) {
    if (aside) return e.preventDefault()
    const dragged = selection.ids.has(id) ? order.filter((i) => selection.ids.has(i)) : [id]
    if (!selection.ids.has(id)) setSelection({ ids: new Set([id]), anchor: id })
    carrying.current = dragged
    e.dataTransfer.setData(IMAGE_DRAG, JSON.stringify(dragged))
    e.dataTransfer.effectAllowed = 'copy'
  }
  // 運んでいる画像。ドラッグが終わっても消さない。Tauri の drop は dragend より後に届くことがあり、
  // 次のページの中のドラッグは必ず dragstart で入れ直すため
  const carrying = useRef<number[]>([])
  const [classifyOver, setClassifyOver] = useState<string | null>(null)
  async function classify(target: string) {
    const ids = carrying.current
    const [kind, id] = target.split(':')
    if (kind === 'uncategorized' || kind === 'category') {
      await lib
        .assign(ids, kind === 'category' ? Number(id) : null)
        .catch((e) => setResult({ kind: 'error', message: `カテゴリを変えられません（${e}）` }))
      return
    }
    const tag = data.tags.find((t) => t.id === Number(id))
    if (!tag) return
    try {
      await invoke<Tag>('add_tag', { ids, name: tag.name })
    } catch (e) {
      setResult({ kind: 'error', message: `タグを付けられません（${e}）` })
      return
    }
    setRecentTags((r) => rememberTag(r, tag.id))
    lib.update((d) => editImages(d, ids, (i) => (i.tags.includes(tag.id) ? i : { ...i, tags: [...i.tags, tag.id] })))
  }
  function carry(type: 'enter' | 'over' | 'drop' | 'leave', at: { x: number; y: number } | null) {
    const target = at && classifyAt(at)
    setClassifyOver(type === 'drop' ? null : target)
    if (type === 'drop' && target) classify(target)
  }
  async function addToLastBoard() {
    if (!lastBoard || !canAdd) return
    try {
      await invoke('add_to_board', { session: lastBoard.session, target: { board: lastBoard.id }, images: ids })
    } catch (e) {
      setResult({ kind: 'error', message: `ボードに追加できません（${e}）` })
    }
  }
  async function findSimilar() {
    const image = selectedImage
    if (!image || !canFindSimilar || document.querySelector('dialog[open]')) return
    setMenuAt(null)
    let r: Similar
    try {
      r = await invoke<Similar>('similar_images', { id: image.id })
    } catch (e) {
      setResult({ kind: 'error', message: `似た画像を探せません（${e}）` })
      return
    }
    if (!similar && !groups) entryTop.current = scrolled.current
    setWeights(fillWeights(r.aspects, settings.similarity_weights))
    setSimilar({
      ...r,
      base: image.id,
      lead: {
        src: convertFileSrc(`${root}/.kura/thumbs/${image.hash}.jpg`),
        name: image.file_name,
        ratio: `${image.width} / ${image.height}`,
        color: image.color,
      },
    })
    setGroups(null)
    setZoom(false)
  }
  const [searchingFile, setSearchingFile] = useState(false)
  async function searchByImage(paths: string[]) {
    if (searchingFile || !similarityOn) return
    if (paths.length !== 1) {
      setResult({
        kind: 'error',
        message: paths.length ? '画像で探せるのは1枚だけです' : '画像のファイルではないので探せません',
      })
      return
    }
    setSearchingFile(true)
    let r: Similar & { thumb: number[] }
    try {
      r = await invoke<Similar & { thumb: number[] }>('similar_to_file', { path: paths[0] })
    } catch (e) {
      setResult({ kind: 'error', message: `画像で探せません（${e}）` })
      return
    } finally {
      setSearchingFile(false)
    }
    const { thumb, ...found } = r
    if (!similar && !groups && !aside) entryTop.current = scrolled.current
    setWeights(fillWeights(found.aspects, settings.similarity_weights))
    setSimilar({
      ...found,
      base: null,
      lead: {
        src: URL.createObjectURL(new Blob([new Uint8Array(thumb)], { type: 'image/jpeg' })),
        name: paths[0].split('/').pop()!,
      },
    })
    setGroups(null)
    setSettingsKind(null)
    setAside(null)
    setZoom(false)
    setSelection(EMPTY_SELECTION)
  }
  async function pickSearchImage() {
    const path = await open({
      title: '似た画像を探す画像を選ぶ',
      filters: [{ name: '画像', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }],
    })
    if (path) searchByImage([path])
  }
  const [fileDrag, setFileDrag] = useState<'outside' | 'over' | null>(null)
  function closeSimilar() {
    if (!similar) return
    restoreTop.current = entryTop.current
    setSimilar(null)
  }
  function findSimilarFromMenu() {
    if (!document.hasFocus() || document.activeElement?.closest('input, textarea, select')) return
    findSimilar()
  }
  async function findGroups() {
    if (!similarityOn || originSearch || document.querySelector('dialog[open]')) return
    setSettingsKind(null)
    setOriginSearch({ done: 0, total: 0 })
    let found: number[][] | null
    try {
      found = await invoke<number[][] | null>('find_origin_groups')
    } catch (e) {
      setResult({ kind: 'error', message: `元が同じ画像の組を探せません（${e}）` })
      found = null
    }
    setOriginSearch(null)
    if (!found) return
    if (!similar && !groups && !aside) entryTop.current = scrolled.current
    setGroups(found)
    setSimilar(null)
    setAside(null)
    setZoom(false)
    setSelection(EMPTY_SELECTION)
  }
  function closeGroups() {
    restoreTop.current = entryTop.current
    setGroups(null)
  }
  const saveWeights = () => changeSettings({ similarity_weights: { ...settings.similarity_weights, ...weights } })
  if (similar && !similarityOn) setSimilar(null)
  if (groups && !similarityOn) setGroups(null)
  if (hiding && similar && similar.base !== null && lib.data.images.some((i) => i.id === similar.base && i.hidden))
    setSimilar(null)

  const [revealed, setRevealed] = useState<{ id: number } | null>(null)
  function revealImage(id: number) {
    if (document.querySelector('dialog[open]')) return
    const next = trash.some((i) => i.id === id) ? 'trash' : missing.some((i) => i.id === id) ? 'missing' : null
    if (!next && !data.images.some((i) => i.id === id)) {
      setResult({ kind: 'error', message: '画像がギャラリーにありません。差分を確認してから、もう一度試してください' })
      return
    }
    setMenuAt(null)
    setZoom(false)
    setSimilar(null)
    setGroups(null)
    setAside(next)
    if (!next) setFilter(NO_FILTER)
    setSelection({ ids: new Set([id]), anchor: id })
    setRevealed({ id })
  }
  const handlers = {
    scan,
    onKey,
    start,
    leave,
    openBoard,
    addToBoard,
    revealImage,
    changeSettings,
    findSimilarFromMenu,
    searchGoogleFromMenu,
    findGroups,
    searchByImage,
    carry,
  }
  const latest = useRef(handlers)
  latest.current = handlers
  useEffect(() => {
    const unlisten = [
      // このウィンドウ宛てのイベントは、ウィンドウの listen で受ける
      getCurrentWindow().listen<number>('gallery-reveal', (e) => latest.current.revealImage(e.payload)),
      getCurrentWindow().listen<BackfillCounts>('backfill-progress', (e) =>
        setBackfill((b) => (b?.running ? { ...b, counts: e.payload } : b)),
      ),
      getCurrentWindow().listen<FeaturesStatus>('features-progress', (e) => setFeatures(e.payload)),
      getCurrentWindow().listen<ImportProgress>('model-progress', (e) =>
        setModelFetch((m) => (m?.running ? { ...m, progress: e.payload } : m)),
      ),
      listen<ImportProgress>('import-progress', (e) => setProgress(e.payload)),
      listen<ImportProgress>('scan-progress', (e) => setScanning((s) => s && e.payload)),
      listen('switch-library', () => latest.current.leave()),
      listen('open-board', () => latest.current.openBoard()),
      listen('add-to-board', () => document.hasFocus() && latest.current.addToBoard()),
      listen('find-similar', () => latest.current.findSimilarFromMenu()),
      listen('find-origin-groups', () => latest.current.findGroups()),
      listen('search-google', () => latest.current.searchGoogleFromMenu()),
      getCurrentWindow().listen<ImportProgress>('origin-progress', (e) => setOriginSearch((s) => s && e.payload)),
      getCurrentWebview().onDragDropEvent((e) => {
        const p = e.payload
        if (p.type === 'enter') {
          measureTitleBar()
          // ページの中の画像のドラッグ（ボードへの追加とサイドバーへの分類。FR-514）は paths が空。over と leave は paths を持たない
          pageDrag = !p.paths.length
        }
        if (pageDrag) return latest.current.carry(p.type, p.type === 'leave' ? null : p.position)
        if (p.type === 'leave') return setFileDrag(null)
        const over = onSearchByImage(p.position)
        if (p.type === 'drop') {
          setFileDrag(null)
          if (over) latest.current.searchByImage(p.paths)
          else latest.current.start(p.paths)
        } else if (p.type === 'over') setFileDrag((d) => d && (over ? 'over' : 'outside'))
        else setFileDrag(over ? 'over' : 'outside')
      }),
    ]
    return () => unlisten.forEach((p) => p.then((f) => f()))
  }, [])

  async function pick(directory: boolean) {
    const title = directory ? '取り込むフォルダを選ぶ' : imageLibrary ? '取り込む画像を選ぶ' : '取り込むファイルを選ぶ'
    const paths = await open({ multiple: true, directory, title })
    if (paths) start(paths)
  }

  async function trashImages(targets: number[]) {
    let r: Done
    try {
      r = await invoke<Done>('trash_images', { ids: targets })
    } catch (e) {
      setResult({ kind: 'error', message: `ゴミ箱へ移せません（${e}）` })
      return
    }
    const gone = new Set(r.done)
    lib.update((d) => removeImages(d, gone))
    setSelection((s) => ({ ids: new Set([...s.ids].filter((id) => !gone.has(id))), anchor: null }))
    setResult({ kind: 'trashed', count: r.done.length, failed: named(r.failed, data.images) })
    reloadTrash()
  }

  const [merging, setMerging] = useState<Image[] | null>(null)
  const canMerge = !!similar && !aside && selected.length >= 2
  async function mergeImages(keep: number, category: number | null, tags: number[]) {
    const remove = merging!.filter((i) => i.id !== keep).map((i) => i.id)
    let r: Merged
    try {
      r = await invoke<Merged>('merge_images', { keep, remove, category, tags })
    } finally {
      reload()
      reloadTrash()
    }
    setSelection({ ids: new Set([keep]), anchor: keep })
    setResult({ kind: 'merged', count: r.trashed.length, failed: named(r.failed, data.images) })
  }

  function openAside(next: 'trash' | 'missing') {
    setSettingsKind(null)
    setAside(next)
    setZoom(false)
    setSimilar(null)
    setGroups(null)
    setSelection(EMPTY_SELECTION)
    if (next === 'trash') reloadTrash()
    else reloadMissing()
  }

  async function forget() {
    let r: Done
    try {
      r = await invoke<Done>('forget_images', { ids })
    } catch (e) {
      setResult({ kind: 'error', message: `一覧から外せません（${e}）` })
      return
    }
    setSelection(EMPTY_SELECTION)
    setResult({ kind: 'forgotten', count: r.done.length, failed: named(r.failed, missing) })
    reloadMissing()
  }

  async function restoreImages() {
    let r: Restored
    try {
      r = await invoke<Restored>('restore_images', { ids })
    } catch (e) {
      setResult({ kind: 'error', message: `元に戻せません（${e}）` })
      return
    }
    setSelection(EMPTY_SELECTION)
    setResult({
      kind: 'restored',
      count: r.moved.length,
      uncategorized: r.uncategorized.length,
      failed: named(r.failed, trash),
    })
    reload()
    reloadTrash()
  }

  async function purge(targets?: number[]) {
    let r: Done
    try {
      r = await invoke<Done>(targets ? 'purge_images' : 'empty_trash', targets && { ids: targets })
    } catch (e) {
      setResult({ kind: 'error', message: `完全に削除できません（${e}）` })
      return
    }
    setSelection(EMPTY_SELECTION)
    setResult({ kind: 'emptied', count: r.done.length, failed: named(r.failed, lib.trash) })
    reloadTrash()
  }

  function forgetTag(from: number, into: number | null) {
    lib.update((d) => dropTag(d, from, into))
    setFilter((f) => {
      const tags = swapTag(f.tags, from, into)
      return { ...f, tags, excludeTags: swapTag(f.excludeTags, from, into).filter((t) => !tags.includes(t)) }
    })
  }
  async function mergeTag(from: number, into: number) {
    await invoke('merge_tag', { from, into })
    forgetTag(from, into)
  }
  async function deleteTag(id: number) {
    await invoke('delete_tag', { id })
    forgetTag(id, null)
  }

  async function mark(targets: number[], hidden: boolean) {
    try {
      await invoke('set_hidden', { ids: targets, hidden })
    } catch (e) {
      setResult({ kind: 'error', message: `隠す印を${hidden ? '付けられ' : '外せ'}ません（${e}）` })
      return
    }
    lib.update((d) => editImages(d, targets, (i) => ({ ...i, hidden })))
  }

  const reveal = (id?: number) =>
    invoke('show_in_finder', { id }).catch((e) => setResult({ kind: 'error', message: `Finder で開けません（${e}）` }))
  const openInApp = (id: number) =>
    invoke('open_in_app', { id }).catch((e) => setResult({ kind: 'error', message: `アプリで開けません（${e}）` }))

  const [asking, setAsking] = useState<'purge' | 'empty' | 'forget' | null>(null)
  const askedName = selected.length === 1 ? `「${selected[0].file_name}」` : `選んだ画像 ${ids.length}枚`
  const menu = imageMenu(aside ?? 'gallery', {
    count: ids.length,
    board: boardOn,
    lastBoard: !!lastBoard,
    similarity: similarityOn,
    google: imageLibrary,
    merge: canMerge,
    unmarked: selected.some((i) => !i.hidden),
    marked: selected.some((i) => i.hidden),
  })
  const [changingCategory, setChangingCategory] = useState<Image[] | null>(null)
  const up = parentMoves(selected, data.categories)
  async function moveUp() {
    if (!up) return
    try {
      await lib.assignEach(up)
    } catch (e) {
      setResult({ kind: 'error', message: `カテゴリを変えられません（${e}）` })
    }
  }
  function runMenu(action: ImageAction) {
    setMenuAt(null)
    if (action === 'similar') findSimilar()
    else if (action === 'category') setChangingCategory(selected)
    else if (action === 'parent') moveUp()
    else if (action === 'board') addToBoard()
    else if (action === 'lastBoard') addToLastBoard()
    else if (action === 'reveal') reveal(ids[0])
    else if (action === 'google') searchGoogle(ids[0])
    else if (action === 'hide') mark(ids, true)
    else if (action === 'unhide') mark(ids, false)
    else if (action === 'merge') setMerging(selected)
    else if (action === 'trash') trashImages(ids)
    else if (action === 'restore') restoreImages()
    else setAsking(action)
  }

  const title = similar
    ? '似た画像'
    : groups
      ? '元が同じ画像'
      : inTrash
        ? 'ゴミ箱'
        : inMissing
          ? '見つからない'
          : openedSmart
            ? openedSmart.name
            : filter.category === 'all'
              ? 'すべての画像'
              : filter.category === 'uncategorized'
                ? '未分類'
                : (data.categories.find((c) => c.id === filter.category)?.name ?? '')

  const skipped = result?.kind === 'report' || result?.kind === 'scan' ? result.report.skipped : []

  const editSkipped = (edit: (list: Skipped[]) => Skipped[]) =>
    setResult((r) => (r?.kind === 'scan' ? { ...r, report: { ...r.report, skipped: edit(r.report.skipped) } } : r))
  async function setAsideFiles(paths: string[]) {
    let next: Skipped[]
    try {
      next = await invoke<Skipped[]>('set_aside_unsupported', { paths })
    } catch (e) {
      next = paths.map((path) => ({ path, kind: 'error', message: String(e) }))
    }
    const byPath = new Map(next.map((s) => [s.path, s]))
    editSkipped((list) => list.map((s) => byPath.get(s.path) ?? s))
  }
  async function tidy(keepRegistered: boolean) {
    const s = tidying!
    try {
      await invoke('tidy_duplicate', { path: s.path, existing: s.existing, keepRegistered })
    } finally {
      reload()
    }
    editSkipped((list) => list.filter((x) => x.path !== s.path))
  }
  const sections = useMemo(() => {
    let start = 0
    return shownGroups?.map((g) => {
      const section = {
        start,
        header: (
          <>
            <span className="list__section-count">{g.length}枚</span>
            <button type="button" className="button" onClick={() => setMerging(g)}>
              1枚にまとめる…
            </button>
            <button
              type="button"
              className="button"
              onClick={() => setGroups((all) => all && all.filter((ids) => !g.some((i) => ids.includes(i.id))))}
            >
              一覧から外す
            </button>
          </>
        ),
      }
      start += g.length
      return section
    })
  }, [shownGroups])
  const tidyExisting = tidying && data.images.find((i) => i.id === tidying.existing)

  return (
    <div
      className={
        'gallery' +
        (similar ? ' gallery--similar' : '') +
        (detailOpen ? '' : ' gallery--no-detail') +
        (detailMotion ? ` gallery--detail-${detailMotion}` : '')
      }
      onAnimationEnd={(e) => {
        if (e.animationName === 'detail-out') setDetailOpen(false)
        if (e.animationName === 'detail-in' || e.animationName === 'detail-out') setDetailMotion(null)
      }}
    >
      <GalleryHeader
        root={root}
        recent={recent}
        kind={lib.data.kind}
        filter={filter}
        categories={data.categories}
        tags={data.tags}
        onFilter={changeFilter}
        busy={scanning ? 'scan' : progress ? 'import' : null}
        onPick={pick}
        searchByImage={similarityOn ? { onPick: pickSearchImage, drag: fileDrag, searching: searchingFile } : undefined}
        onOpenBoard={boardOn ? openBoard : undefined}
        settingsOpen={settingsOpen}
        onSettings={() => setSettingsKind((k) => (k ? null : 'general'))}
        onLeave={leave}
      />

      <div className="gallery__main" inert={settingsOpen}>
        <Sidebar
          gallery={data}
          filter={filter}
          counts={counts}
          onFilter={changeFilter}
          onManageTags={() => setSettingsKind('tags')}
          onRename={lib.renameCategory}
          onTagReading={lib.setTagReading}
          onCreate={async (parent, name) => void (await lib.createCategory(parent, name))}
          onMove={lib.moveCategory}
          onDelete={lib.deleteCategory}
          onMerge={lib.mergeCategory}
          onCollapse={lib.collapseCategories}
          confirmMove={settings.confirm_category_move}
          onSkipConfirm={() => changeSettings({ confirm_category_move: false })}
          trashCount={trash.length}
          missingCount={missing.length}
          aside={aside}
          onAside={openAside}
          scanning={!!scanning || !!progress}
          onScan={scan}
          root={root}
          onReveal={() => reveal()}
          tagsCollapsed={settings.tags_collapsed}
          onTagsCollapse={(tags_collapsed) => changeSettings({ tags_collapsed })}
          categoryChildren={settings.category_children}
          onCategoryChildren={(category_children) => changeSettings({ category_children })}
          smartFolders={smartFolders}
          openedSmart={openedSmart?.id ?? null}
          onOpenSmart={openSmart}
          onRenameSmart={async (id, name) => {
            await invoke('rename_smart_folder', { id, name })
            await reloadSmart()
          }}
          classifyOver={classifyOver}
          onDeleteSmart={(id) =>
            invoke('delete_smart_folder', { id })
              .then(reloadSmart)
              .catch((e) => setResult({ kind: 'error', message: `スマートフォルダを削除できません（${e}）` }))
          }
        />
        <GalleryToolbar
          title={title}
          count={shownGroups?.length ?? listed.length}
          unit={shownGroups ? '組' : '枚'}
          sort={aside || similar || groups ? undefined : sort}
          onSort={setSort}
          onSaveSmart={!aside && !similar && !groups && canSaveSmart ? () => setSavingSmart(true) : undefined}
          lead={
            similar && (
              <img
                className="toolbar__base"
                src={similar.lead.src}
                alt={`基準の画像 ${similar.lead.name}`}
                style={{ aspectRatio: similar.lead.ratio, background: similar.lead.color }}
              />
            )
          }
          note={similar?.uncomputed ? `未計算 ${similar.uncomputed}枚` : undefined}
          detailShown={detailShown}
          onToggleDetail={() => toggleDetail()}
        >
          {zoomed && zoomView.frame ? (
            <>
              {people.length > 0 && (
                <button type="button" className="button" aria-pressed={poseOn} onClick={() => setPoseOn((on) => !on)}>
                  骨格を重ねる
                </button>
              )}
              <ZoomSlider zoom={zoomView} image={zoomed} frame={zoomView.frame} />
            </>
          ) : (
            !zoomed && <ThumbSlider width={thumbWidth} onChange={(thumb_width) => changeSettings({ thumb_width })} />
          )}
          {(zoomed || similar || groups) && (
            <button
              type="button"
              className="button"
              title="閉じる（esc）"
              onClick={zoomed ? () => setZoom(false) : groups ? closeGroups : closeSimilar}
            >
              <Icon d={ICONS.x} />
              閉じる
            </button>
          )}
        </GalleryToolbar>
        {similar && (
          <WeightSliders
            aspects={similar.aspects}
            skipped={similar.skipped}
            weights={weights}
            onChange={(a, v) => setWeights((w) => changeWeight(w, a, v))}
            onCommit={saveWeights}
          />
        )}

        <Masonry
          root={root}
          images={listed}
          scrollKey={listKey}
          scrollTo={restoreTop.current}
          onScrolled={(top) => (scrolled.current = top)}
          empty={
            groups && !allGroups?.length
              ? '元が同じ画像の組は見つかりませんでした'
              : !aside && filtered
                ? '条件に合う画像がありません'
                : imageLibrary
                  ? '画像がありません。「画像を取り込む」を押すか、画像をここにドロップしてください'
                  : videoLibrary
                    ? '動画がありません。「ファイルを取り込む」を押すか、動画をここにドロップしてください'
                    : '.clip がありません。「ファイルを取り込む」を押すか、.clip をここにドロップしてください'
          }
          thumbWidth={thumbWidth}
          sections={sections}
          selected={selection.ids}
          onSelect={(id, e) =>
            setSelection((s) =>
              id === null ? EMPTY_SELECTION : select(s, order, id, { shift: e.shiftKey, meta: e.metaKey }),
            )
          }
          onOpen={() => !aside && setZoom(true)}
          onContextMenu={openContextMenu}
          onEnclose={setSelection}
          onDragStart={startDrag}
          active={selection.anchor}
          reveal={revealed}
          keys={!zoomed && !settingsOpen}
          onMove={moveTo}
        />

        {zoomed && (
          <ZoomPanel
            zoom={zoomView}
            image={zoomed}
            src={convertFileSrc(
              ((imageLibrary || videoLibrary) && shown?.detail?.path) || `${root}/.kura/thumbs/${zoomed.hash}.jpg`,
            )}
            video={videoLibrary && !!shown?.detail?.path}
            onPrev={at > 0 ? () => step(-1) : undefined}
            onNext={at < order.length - 1 ? () => step(1) : undefined}
            onContextMenu={(e) => openContextMenu(zoomed.id, e)}
            people={poseOn ? people : []}
          />
        )}

        <div className="gallery__detail-slot" inert={detailMotion === 'closing'}>
          {!detailOpen ? null : inTrash ? (
            <TrashPanel
              count={trash.length}
              selected={ids.length}
              name={selected.length === 1 ? selected[0].file_name : undefined}
              onRestore={restoreImages}
              onPurge={() => setAsking('purge')}
              onEmpty={() => setAsking('empty')}
            />
          ) : inMissing ? (
            <MissingPanel
              selected={ids.length}
              name={selected.length === 1 ? selected[0].file_name : undefined}
              onForget={() => setAsking('forget')}
            />
          ) : (
            <Detail
              root={root}
              categories={data.categories}
              tags={data.tags}
              ids={ids}
              selected={selected}
              image={selectedImage}
              detail={shown?.detail ?? null}
              error={shown?.error ?? null}
              onRate={lib.rate}
              onAssign={lib.assign}
              onRename={lib.renameImage}
              onTagCreated={(tag) => lib.update((d) => addTag(d, tag))}
              recentTags={recentTags}
              recentLimit={settings.recent_tags ? recentLimit(settings.recent_tags_count) : 0}
              onTagged={(tag, ids) => {
                setRecentTags((r) => rememberTag(r, tag))
                lib.update((d) =>
                  editImages(d, ids, (i) => (i.tags.includes(tag) ? i : { ...i, tags: [...i.tags, tag] })),
                )
              }}
              onUntagged={(tag, ids) =>
                lib.update((d) => editImages(d, ids, (i) => ({ ...i, tags: i.tags.filter((t) => t !== tag) })))
              }
              onMemo={(id, memo) => lib.update((d) => editImages(d, [id], (i) => ({ ...i, memo })))}
              onTrash={trashImages}
              onMark={mark}
              onReveal={reveal}
              onOpenInApp={lib.data.kind === 'clip' ? openInApp : undefined}
              video={videoLibrary}
              onOpen={() => setZoom(true)}
              onAddToBoard={boardOn ? addToBoard : undefined}
              onFindSimilar={similarityOn ? findSimilar : undefined}
              onMerge={canMerge ? () => setMerging(selected) : undefined}
              onClose={() => toggleDetail(false)}
            />
          )}
        </div>
      </div>

      {savingSmart && (
        <NameDialog
          title="スマートフォルダとして保存"
          label="名前"
          action="保存"
          initial=""
          onSubmit={async (name) => {
            const folder = await invoke<SmartFolder>('create_smart_folder', { name, filter: currentSmart })
            await reloadSmart()
            setOpened({ id: folder.id, saved: currentSmart })
            setSavingSmart(false)
          }}
          onClose={() => setSavingSmart(false)}
        />
      )}

      <footer className="gallery__statusbar">
        <span>
          {inTrash
            ? `ゴミ箱 ${trash.length}枚`
            : inMissing
              ? `見つからない ${missing.length}枚`
              : filtered
                ? `${images.length} / ${whole.length}枚`
                : `${whole.length}枚`}
          {ids.length > 0 && ` ・ ${ids.length}枚を選択`}
          {hiding && hiddenCount > 0 && ` ・ 隠している画像 ${hiddenCount}枚`}
        </span>
        {loadError && <Status kind="error">一覧を読めません（{loadError}）</Status>}
        <StatusbarResult
          backfill={backfill?.running ? backfill : null}
          scanning={scanning}
          progress={progress}
          result={result}
          onShowFailed={() => setShowSkipped(true)}
          onShowMissing={() => openAside('missing')}
          onShowNotes={() => setShowNotes(true)}
        />
        <FeaturesProgress status={features} />
        {originSearch && <OriginProgress progress={originSearch} onCancel={() => invoke('cancel_origin_groups')} />}
      </footer>

      {menuAt && (
        <div ref={contextMenu} className="menu" role="menu" popover="manual" style={{ top: menuAt.y, left: menuAt.x }}>
          {menu.map((action, i) =>
            action === 'rule' ? (
              <hr key={i} className="menu__rule" />
            ) : (
              <button
                key={action}
                type="button"
                role="menuitem"
                className="menu__item"
                disabled={(action === 'similar' && !canFindSimilar) || (action === 'parent' && !up)}
                title={
                  action === 'similar' && ids.length === 1 && shown?.detail && !canFindSimilar
                    ? NOT_COMPUTED
                    : undefined
                }
                onClick={() => runMenu(action)}
              >
                {action === 'lastBoard' ? `「${lastBoard?.name}」に追加` : ACTION_LABELS[action]}
              </button>
            ),
          )}
        </div>
      )}
      {asking && (
        <ConfirmDialog
          title={
            asking === 'purge'
              ? '選んだ画像を完全に削除する'
              : asking === 'empty'
                ? 'ゴミ箱を空にする'
                : '選んだ画像を一覧から外す'
          }
          confirm={asking === 'purge' ? '削除する' : asking === 'empty' ? '空にする' : '外す'}
          onConfirm={() => {
            setAsking(null)
            if (asking === 'purge') purge(ids)
            else if (asking === 'empty') purge()
            else forget()
          }}
          onClose={() => setAsking(null)}
        >
          {asking === 'forget'
            ? `${askedName}のタグ、メモ、評価を削除します。元に戻せません。`
            : `${asking === 'purge' ? askedName : `ゴミ箱の画像 ${lib.trash.length}枚`}を完全に削除します。元に戻せません。`}
        </ConfirmDialog>
      )}
      {changingCategory && (
        <CategoryDialog
          selected={changingCategory}
          categories={data.categories}
          onAssign={lib.assign}
          onCreate={lib.createCategory}
          onClose={() => setChangingCategory(null)}
        />
      )}
      {merging && (
        <MergeDialog
          root={root}
          images={merging}
          categories={data.categories}
          tags={data.tags}
          onMerge={mergeImages}
          onClose={() => setMerging(null)}
        />
      )}
      {adding && (
        <Suspense fallback={null}>
          <AddDialog images={adding} onClose={() => setAdding(null)} />
        </Suspense>
      )}

      {settingsKind && (
        <SettingsPage
          kind={settingsKind}
          onKind={setSettingsKind}
          onClose={() => setSettingsKind(null)}
          tags={data.tags}
          tagCounts={counts.tags}
          onRenameTag={lib.renameTag}
          onTagReading={lib.setTagReading}
          onMergeTag={mergeTag}
          onDeleteTag={deleteTag}
          root={root}
          settings={settings}
          onSettings={changeSettings}
          backfill={backfill}
          busy={!!(scanning || progress)}
          onBackfill={startBackfill}
          onCancelBackfill={() => invoke('cancel_backfill')}
          modelFetch={modelFetch}
          features={features}
          onFetchModels={fetchModels}
          onFindGroups={findGroups}
          onRestore={restoreLibrary}
        />
      )}

      {showNotes && (result?.kind === 'report' || result?.kind === 'scan') && (
        <MoveFailDialog
          title="元URLの注意"
          kind="warning"
          failed={result.report.source_notes.map((n) => ({ file_name: n.path, message: n.message }))}
          onClose={() => setShowNotes(false)}
        />
      )}
      {showSkipped &&
        (result &&
        result.kind !== 'report' &&
        result.kind !== 'scan' &&
        result.kind !== 'deleted' &&
        result.kind !== 'categoryMerged' &&
        result.kind !== 'info' ? (
          <MoveFailDialog
            title={
              result.kind === 'emptied'
                ? '削除できなかった画像'
                : result.kind === 'forgotten'
                  ? '一覧から外せなかった画像'
                  : undefined
            }
            failed={result.failed ?? []}
            onClose={() => setShowSkipped(false)}
          />
        ) : (
          <SkipDialog
            title={result?.kind === 'scan' ? '登録しなかったファイル' : undefined}
            skipped={skipped}
            {...(result?.kind === 'scan' && {
              canTidy: (s) => data.images.some((i) => i.id === s.existing),
              onTidy: setTidying,
              onSetAside: setAsideFiles,
            })}
            onClose={() => setShowSkipped(false)}
          />
        ))}
      {tidying && tidyExisting && (
        <TidyDialog
          name={tidying.path.slice(tidying.path.lastIndexOf('/') + 1)}
          dir={tidying.path.slice(root.length + 1, tidying.path.lastIndexOf('/'))}
          existing={tidyExisting}
          categories={data.categories}
          onTidy={tidy}
          onClose={() => setTidying(null)}
        />
      )}
    </div>
  )
}

function useDialogOpen() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const observer = new MutationObserver(() => setOpen(document.querySelector('dialog[open]') !== null))
    observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ['open'] })
    return () => observer.disconnect()
  }, [])
  return open
}

type Lead = { src: string; name: string; ratio?: string; color?: string }

// macOS の wry はドラッグの位置を、型は PhysicalPosition だがポイント（CSS のピクセルと同じ）で、
// ページの上端ではなくウィンドウのタイトルバーを含む上端から数えて渡す（実アプリで測った）。
// その差を、ドラッグが入るたびにウィンドウの外側の高さとページの高さから求める。全画面ではタイトルバーがなく0になる
let titleBar = 0
function measureTitleBar() {
  const win = getCurrentWindow()
  Promise.all([win.outerSize(), win.scaleFactor()]).then(
    ([size, scale]) => (titleBar = Math.max(0, size.height / scale - innerHeight)),
    () => (titleBar = 0),
  )
}

let pageDrag = false

function classifyAt({ x, y }: { x: number; y: number }) {
  return document.elementFromPoint(x, y - titleBar)?.closest<HTMLElement>('[data-classify]')?.dataset.classify ?? null
}

function onSearchByImage({ x, y }: { x: number; y: number }) {
  const r = document.getElementById(SEARCH_BY_IMAGE)?.getBoundingClientRect()
  return !!r && x >= r.left && x <= r.right && y - titleBar >= r.top && y - titleBar <= r.bottom
}
