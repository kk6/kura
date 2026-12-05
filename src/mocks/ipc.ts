import { emit } from '@tauri-apps/api/event'
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { subtree } from '../categoryTree'
import type {
  Assigned,
  Category,
  Done,
  Gallery,
  Image,
  LibraryKind,
  RecentLibrary,
  Restored,
  Settings,
} from '../galleryTypes'
import type { FeaturesStatus, Report, ScanReport, Skipped } from '../importTypes'
import type { Added, BoardSummary, EditingBoard, Item, Snapshot, Target, Viewport } from '../board/types'
import photos from 'virtual:docs-photos'

type Handler = (args: Record<string, unknown> | undefined) => unknown

const RECENT: RecentLibrary[] = [
  { path: '/Volumes/外付けSSD/参考資料', kind: 'image' },
  { path: '/Users/me/Pictures/Kura ライブラリ', kind: 'image' },
  { path: '/Users/me/Documents/CLIP 作業', kind: 'clip' },
]

let opened: LibraryKind = 'image'

let created: LibraryKind | null = null

const openLibrary: Handler = (args) => {
  const path = String(args?.path)
  if (path.startsWith('/Volumes/')) throw `ライブラリが見つかりません（${path}）`
  created = null
  opened = RECENT.find((r) => r.path === path)?.kind ?? 'image'
  return path
}

const createLibrary: Handler = (args) => {
  const kind = args?.kind as LibraryKind
  if (!['image', 'clip', 'video'].includes(kind)) throw `ライブラリの種類が分かりません（${kind}）`
  console.info(`create_library: ${kind}`)
  created = kind
  return args?.path
}

const SIZES = [
  [320, 480],
  [320, 427],
  [320, 320],
  [320, 213],
  [320, 569],
  [320, 240],
]
let seed = 1
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const COUNT = photos ? photos.length - 4 : Number(new URLSearchParams(location.search).get('images') ?? 2000)
const PHOTO_CATEGORIES = [
  ...new Set(photos?.flatMap((p) => p.category.map((_, i) => p.category.slice(0, i + 1).join('/')))),
].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b, 'ja'))
const IMAGES: Image[] = Array.from({ length: COUNT }, (_, i) => {
  const [width, height] = SIZES[Math.floor(random() * SIZES.length)]
  const channel = () => Math.floor(120 + random() * 100).toString(16)
  const photo = photos?.[i]
  return {
    id: i + 1,
    file_name: photo?.file_name ?? `ref_${String(i + 1).padStart(5, '0')}.jpg`,
    hash: `hash${i + 1}`,
    width: photo?.width ?? width,
    height: photo?.height ?? height,
    color: `#${channel()}${channel()}${channel()}`,
    category_id: photo ? PHOTO_CATEGORIES.indexOf(photo.category.join('/')) + 1 : i % 4 === 0 ? null : (i % 5) + 1,
    rating: i % 6,
    imported_at: 1_700_000_000_000 + ((i * 7919) % 2000) * 60_000,
    memo: i === 0 ? (photo ? '毛並みの流れと\n光の当たり方を見る' : '腕の角度と\n肩の線を見る') : '',
    tags: i === 0 ? [1, 2] : i < 10 ? [] : [1, 2, 3].filter((t) => (i + 1) % (t * 2 + 1) === 0),
    hidden: false,
  }
})

const GALLERY: Gallery = {
  kind: 'image',
  images: IMAGES,
  categories: photos
    ? PHOTO_CATEGORIES.map((path, i) => ({
        id: i + 1,
        name: path.split('/').at(-1)!,
        parent_id: PHOTO_CATEGORIES.indexOf(path.split('/').slice(0, -1).join('/')) + 1 || null,
        collapsed: false,
      }))
    : [
        { id: 1, name: 'ポーズ', parent_id: null, collapsed: false },
        { id: 2, name: '座り', parent_id: 1, collapsed: false, reading: 'すわり' },
        { id: 3, name: '振り返り', parent_id: 1, collapsed: false },
        { id: 4, name: '服飾', parent_id: null, collapsed: false },
        { id: 5, name: '制服', parent_id: 4, collapsed: false },
        { id: 6, name: '背景', parent_id: null, collapsed: false },
      ],
  tags: [
    { id: 1, name: 'あおり' },
    { id: 2, name: '座り', reading: 'すわり' },
    { id: 3, name: '振り返り' },
  ],
}

const REPORT: Report = {
  added: 477,
  moved: 3,
  skipped: [
    { path: '/Users/me/Downloads/資料/ポーズ/座り/ref_00012.jpg', kind: 'duplicate', existing: 3 },
    { path: '/Users/me/Downloads/資料/_重複/ref_00012 のコピー.jpg', kind: 'duplicate', existing: 3 },
    { path: '/Users/me/Downloads/資料/服飾/scan.heic', kind: 'unsupported' },
    {
      path: '/Users/me/Downloads/資料/背景/壊れた.png',
      kind: 'error',
      message: '画像を読めません（Format error decoding Png）',
    },
  ],
  source_notes: [
    {
      path: '/Users/me/Downloads/資料/ポーズ/立ち/ref_00020.jpg',
      message: 'ダウンロード元の記録を解析できません',
    },
    {
      path: '/Users/me/Downloads/資料/ポーズ/立ち/ref_00021.jpg',
      message: 'ダウンロード元の記録の画像URLが不正なため、掲載ページURLだけを保存しました',
    },
  ],
}

const importPaths: Handler = async () => {
  const total = REPORT.added + REPORT.skipped.length
  await emit('import-progress', { done: 0, total })
  await emit('import-progress', { done: 240, total })
  await new Promise((r) => setTimeout(r, Number(sessionStorage.getItem('mock.importDelay') ?? 800)))
  await emit('import-progress', { done: total, total })
  return REPORT
}

const SOURCES: Record<number, { image_url: string | null; page_url: string | null; link: string | null }> = {
  1: {
    image_url: 'https://example.com/images/ref_00001.jpg',
    page_url: 'https://example.com/gallery/pose',
    link: 'https://example.com/gallery/pose',
  },
  3: {
    image_url: 'https://example.com/images/ref_00003.jpg',
    page_url: null,
    link: 'https://example.com/images/ref_00003.jpg',
  },
  4: { image_url: 'ftp://example.com/images/ref_00004.jpg', page_url: null, link: null },
}

const imageDetail: Handler = (args) => {
  const image = IMAGES.find((i) => i.id === args?.id)
  if (!image) throw `画像が見つかりません（${args?.id}）`
  return {
    path: `/Users/me/Pictures/Kura ライブラリ/_未分類/${image.file_name}`,
    file_size: 180_000 + image.id * 1000,
    source: SOURCES[image.id] ?? null,
    similar: stored('mock.settings', DEFAULT_SETTINGS).similarity_enabled && computedImages().includes(image),
    palette: photos
      ? []
      : [0.46, 0.27, 0.15].map((share, k) => {
          const [r, g, b] = [1, 3, 5].map((at) => image.color.slice(at, at + 2))
          return { color: `#${[r + g + b, g + b + r, b + r + g][k]}`, share }
        }),
  }
}

const openSourceUrl: Handler = (args) => {
  if (args?.id === 3) throw 'exit status: 1'
  console.info(`browser: ${SOURCES[Number(args?.id)]?.link}`)
}

const searchGoogle: Handler = (args) => {
  const url = SOURCES[Number(args?.id)]?.image_url
  const image = url && /^https?:\/\//.test(url) ? url : null
  if (image) console.info(`browser: https://lens.google.com/uploadbyurl?url=${encodeURIComponent(image)}`)
  else console.info(`clipboard: ${args?.id}\nbrowser: https://lens.google.com/`)
  return !image
}

const setMemo: Handler = (args) => {
  const memo = String(args?.memo)
  if (memo.includes('失敗')) throw 'disk I/O error'
  IMAGES.find((i) => i.id === args?.id)!.memo = memo
}

const setRating: Handler = (args) => {
  const image = IMAGES.find((i) => i.id === args?.id)!
  image.rating = Number(args?.rating)
}

const setHidden: Handler = (args) => {
  const ids = new Set(args?.ids as number[])
  for (const image of [...IMAGES, ...TRASH, ...MISSING]) if (ids.has(image.id)) image.hidden = Boolean(args?.hidden)
}

const setCategory: Handler = (args) => {
  const category = args?.category as number | null
  if (category !== null && !GALLERY.categories.some((c) => c.id === category))
    throw `カテゴリが見つかりません（${category}）`
  const out: Assigned = { moved: [], failed: [] }
  for (const id of args?.ids as number[]) {
    const image = IMAGES.find((i) => i.id === id)!
    if (id === 7) {
      out.failed.push({ id, message: `移動元が見つかりません（_未分類/${image.file_name}）` })
      continue
    }
    image.category_id = category
    out.moved.push({ id, file_name: image.file_name })
  }
  return out
}

const checkCategory = (id: number, parent: number | null, name: string) => {
  if (!name) throw 'カテゴリ名を入力してください'
  if (/[/:]/.test(name)) throw 'カテゴリ名に / と : は使えません'
  if (name.startsWith('.')) throw 'カテゴリ名を . で始めることはできません'
  if (name === '_未分類') throw '_未分類 はカテゴリ名に使えません'
  const k = key(name)
  if (GALLERY.categories.some((c) => c.id !== id && c.parent_id === parent && key(c.name) === k))
    throw `同じ名前のファイルかフォルダがあります（${name}）`
}

const categoryOf = (id: unknown) => {
  const c = GALLERY.categories.find((c) => c.id === id)
  if (!c) throw `カテゴリが見つかりません（${id}）`
  return c
}

const createCategory: Handler = (args) => {
  const parent = (args?.parent as number | null) ?? null
  if (parent !== null) categoryOf(parent)
  const name = String(args?.name).normalize('NFC')
  checkCategory(0, parent, name)
  const id = Math.max(...GALLERY.categories.map((c) => c.id)) + 1
  GALLERY.categories.push({ id, name, parent_id: parent, collapsed: false })
  return id
}

const renameCategory: Handler = (args) => {
  const c = categoryOf(args?.id)
  const name = String(args?.name).normalize('NFC')
  checkCategory(c.id, c.parent_id, name)
  c.name = name
}

const reading = (raw: unknown) =>
  String(raw)
    .trim()
    .normalize('NFKC')
    .replace(/[ァ-ヶヽヾ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))

const setCategoryReading: Handler = (args) => (categoryOf(args?.id).reading = reading(args?.reading))

const moveCategory: Handler = (args) => {
  const c = categoryOf(args?.id)
  const parent = (args?.parent as number | null) ?? null
  for (let p = parent; p !== null; p = categoryOf(p).parent_id)
    if (p === c.id) throw 'カテゴリを自分自身や子孫の下へは移せません'
  checkCategory(c.id, parent, c.name)
  c.parent_id = parent
}

const deleteCategory: Handler = (args) => {
  const c = categoryOf(args?.id)
  const ids = subtree(GALLERY.categories, c.id)
  const images = IMAGES.filter((i) => i.category_id !== null && ids.has(i.category_id)).map((i) => i.id)
  const out = setCategory({ ids: images, category: null }) as Assigned
  if (out.failed.length) return { ...out, error: '未分類へ移せない画像があるので、カテゴリを削除しませんでした' }
  GALLERY.categories = GALLERY.categories.filter((x) => !ids.has(x.id))
  return { ...out, error: null }
}

const mergeCategory: Handler = (args) => {
  const from = categoryOf(args?.id)
  const into = categoryOf(args?.into)
  if (subtree(GALLERY.categories, from.id).has(into.id)) throw 'カテゴリを自分自身や子孫へは統合できません'
  const out = { moved: 0, failed: [] as Assigned['failed'], error: null as string | null }
  const merge = (src: Category, dst: Category): boolean => {
    const r = setCategory({
      ids: IMAGES.filter((i) => i.category_id === src.id).map((i) => i.id),
      category: dst.id,
    }) as Assigned
    out.moved += r.moved.length
    out.failed.push(...r.failed)
    let keep = r.failed.length > 0
    for (const child of GALLERY.categories.filter((c) => c.parent_id === src.id)) {
      const twin = GALLERY.categories.find(
        (c) => c.parent_id === dst.id && c.id !== from.id && key(c.name) === key(child.name),
      )
      if (twin) keep = !merge(child, twin) || keep
      else {
        const ids = subtree(GALLERY.categories, child.id)
        out.moved += IMAGES.filter((i) => i.category_id !== null && ids.has(i.category_id)).length
        child.parent_id = dst.id
      }
    }
    if (keep) {
      out.error ??= `移せないものがあるので、${src.name} を残しました`
      return false
    }
    GALLERY.categories = GALLERY.categories.filter((c) => c.id !== src.id)
    return true
  }
  merge(from, into)
  return out
}

const renameImage: Handler = (args) => {
  const stem = String(args?.stem)
  if (!stem) throw 'ファイル名を入力してください'
  if (/[/:]/.test(stem)) throw 'ファイル名に / と : は使えません'
  if (stem.startsWith('.')) throw 'ファイル名を . で始めることはできません'
  const image = IMAGES.find((i) => i.id === args?.id)
  if (!image) throw `画像が見つかりません（${args?.id}）`
  const dot = image.file_name.lastIndexOf('.')
  const name = (dot > 0 ? stem + image.file_name.slice(dot) : stem).normalize('NFC')
  const k = key(name)
  if (IMAGES.some((i) => i !== image && i.category_id === image.category_id && key(i.file_name) === k))
    throw `同じ名前のファイルかフォルダがあります（${name}）`
  image.file_name = name
  return name
}

const tagsOf = (id: number) => IMAGES.find((i) => i.id === id)!.tags

const countTags: Handler = (args) => {
  const ids = args?.ids as number[]
  return GALLERY.tags
    .map((t) => ({ ...t, count: ids.filter((id) => tagsOf(id).includes(t.id)).length }))
    .filter((t) => t.count > 0)
}

const key = (name: string) => name.trim().normalize('NFC').toLowerCase()
const addTag: Handler = (args) => {
  const name = String(args?.name).trim().normalize('NFC')
  if (!name) throw 'タグ名を入力してください'
  let tag = GALLERY.tags.find((t) => key(t.name) === key(name))
  if (!tag) {
    tag = { id: Math.max(...GALLERY.tags.map((t) => t.id)) + 1, name, reading: '' }
    GALLERY.tags.push(tag)
    GALLERY.tags.sort((a, b) => (a.name < b.name ? -1 : 1))
  }
  for (const id of args?.ids as number[]) if (!tagsOf(id).includes(tag.id)) tagsOf(id).push(tag.id)
  return tag
}

const removeTag: Handler = (args) => {
  for (const i of IMAGES) if ((args?.ids as number[]).includes(i.id)) i.tags = i.tags.filter((t) => t !== args?.tagId)
}

const tagOf = (id: unknown) => {
  const t = GALLERY.tags.find((t) => t.id === id)
  if (!t) throw `タグが見つかりません（${id}）`
  return t
}

const renameTag: Handler = (args) => {
  const tag = tagOf(args?.id)
  const name = String(args?.name).trim().normalize('NFC')
  if (!name) throw 'タグ名を入力してください'
  if (GALLERY.tags.some((t) => t !== tag && key(t.name) === key(name)))
    throw `同じ名前のタグがあります（${name}）。1つにまとめるときは統合してください`
  tag.name = name
  GALLERY.tags.sort((a, b) => (a.name < b.name ? -1 : 1))
  return { ...tag }
}

const setTagReading: Handler = (args) => (tagOf(args?.id).reading = reading(args?.reading))

const mergeTag: Handler = (args) => {
  const from = tagOf(args?.from).id
  const into = tagOf(args?.into).id
  if (from === into) throw '同じタグには統合できません'
  for (const i of IMAGES) if (i.tags.includes(from)) i.tags = [...new Set(i.tags.map((t) => (t === from ? into : t)))]
  GALLERY.tags = GALLERY.tags.filter((t) => t.id !== from)
}

const deleteTag: Handler = (args) => {
  const id = tagOf(args?.id).id
  for (const i of IMAGES) i.tags = i.tags.filter((t) => t !== id)
  GALLERY.tags = GALLERY.tags.filter((t) => t.id !== id)
}

type SmartFolder = { id: number; name: string; filter: string }
const smartFolders = () => JSON.parse(sessionStorage.getItem('mock.smartFolders') ?? '[]') as SmartFolder[]
const saveSmartFolders = (list: SmartFolder[]) =>
  sessionStorage.setItem(
    'mock.smartFolders',
    JSON.stringify(list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id - b.id))),
  )
const smartName = (args: Record<string, unknown> | undefined, except?: number) => {
  const name = String(args?.name).trim().normalize('NFC')
  if (!name || name.length > 100) throw 'スマートフォルダの名前は前後の空白を除いて1〜100文字で入力してください'
  if (smartFolders().some((f) => f.id !== except && key(f.name) === key(name)))
    throw '同じ名前のスマートフォルダがあります'
  return name
}
const smartOf = (id: unknown) => {
  const folder = smartFolders().find((f) => f.id === id)
  if (!folder) throw `スマートフォルダが見つかりません（${id}）`
  return folder
}
const createSmartFolder: Handler = (args) => {
  const list = smartFolders()
  const folder = { id: Math.max(0, ...list.map((f) => f.id)) + 1, name: smartName(args), filter: String(args?.filter) }
  saveSmartFolders([...list, folder])
  return folder
}
const renameSmartFolder: Handler = (args) => {
  const folder = { ...smartOf(args?.id), name: smartName(args, args?.id as number) }
  saveSmartFolders(smartFolders().map((f) => (f.id === folder.id ? folder : f)))
  return folder
}
const deleteSmartFolder: Handler = (args) => {
  const id = smartOf(args?.id).id
  saveSmartFolders(smartFolders().filter((f) => f.id !== id))
}

const TRASH: Image[] = [COUNT + 1, COUNT + 2].map((id, i) => ({
  ...IMAGES[i],
  id,
  file_name: `deleted_${i + 1}.jpg`,
  hash: `hash${id}`,
  category_id: i === 0 ? null : 4,
  tags: [],
  memo: '',
}))
const CATEGORY_GONE = new Set([COUNT + 1])

const trashImages: Handler = (args) => {
  const out: Done = { done: [], failed: [] }
  for (const id of args?.ids as number[]) {
    const at = IMAGES.findIndex((i) => i.id === id)
    if (id === 7 || at < 0) {
      out.failed.push({ id, message: `移動元が見つかりません（${id}）` })
      continue
    }
    TRASH.unshift(...IMAGES.splice(at, 1))
    out.done.push(id)
  }
  return out
}

const mergeImages: Handler = (args) => {
  const keep = IMAGES.find((i) => i.id === args?.keep)
  if (!keep) throw `画像が見つかりません（${args?.keep}）`
  keep.category_id = args?.category as number | null
  keep.tags = args?.tags as number[]
  const done = trashImages({ ids: args?.remove }) as Done
  return { trashed: done.done, failed: done.failed, replaced: [], boards: [] }
}

const restoreImages: Handler = (args) => {
  const out: Restored = { moved: [], failed: [], uncategorized: [] }
  for (const id of args?.ids as number[]) {
    const at = TRASH.findIndex((i) => i.id === id)
    if (at < 0) {
      out.failed.push({ id, message: `ゴミ箱に画像が見つかりません（${id}）` })
      continue
    }
    const [image] = TRASH.splice(at, 1)
    if (CATEGORY_GONE.delete(id)) out.uncategorized.push(id)
    IMAGES.push(image)
    out.moved.push({ id, file_name: image.file_name })
  }
  return out
}

const purgeImages: Handler = (args) => {
  const ids = new Set(args?.ids as number[])
  const done = TRASH.filter((i) => ids.has(i.id)).map((i) => i.id)
  TRASH.splice(0, TRASH.length, ...TRASH.filter((i) => !ids.has(i.id)))
  return { done, failed: [] }
}

const emptyTrash: Handler = () => ({ done: TRASH.splice(0).map((i) => i.id), failed: [] })

const MISSING: Image[] = [COUNT + 3, COUNT + 4].map((id, i) => ({
  ...IMAGES[i + 2],
  id,
  file_name: `missing_${i + 1}.jpg`,
  hash: `hash${id}`,
  tags: [],
  memo: '',
}))
const SCAN: ScanReport = {
  added: 3,
  moved: 1,
  updated: 0,
  missing: 2,
  returned: 0,
  categories_added: 1,
  categories_removed: 0,
  skipped: [
    { path: '/Users/me/Pictures/Kura ライブラリ/ポーズ/座り/ref_00001 のコピー.jpg', kind: 'duplicate', existing: 1 },
    { path: '/Users/me/Pictures/Kura ライブラリ/_未分類/メモ.txt', kind: 'unsupported' },
    { path: '/Users/me/Pictures/Kura ライブラリ/服飾/clip.mp4', kind: 'unsupported' },
  ],
  source_notes: [
    {
      path: '/Users/me/Pictures/Kura ライブラリ/_未分類/ref_00030.jpg',
      message: 'ダウンロード元の記録に、保存できるURLがありません',
    },
  ],
}

const scanLibrary: Handler = async () => {
  if (created) return { ...SCAN, added: 0, moved: 0, missing: 0, categories_added: 0, skipped: [], source_notes: [] }
  await emit('scan-progress', { done: 0, total: 4 })
  await emit('scan-progress', { done: 2, total: 4 })
  await new Promise((r) => setTimeout(r, 500))
  await emit('scan-progress', { done: 4, total: 4 })
  if (sessionStorage.getItem('mock.returnMissing')) IMAGES.push(...MISSING.splice(0, 1))
  const report = structuredClone(SCAN)
  if (stored('mock.settings', DEFAULT_SETTINGS).set_aside_unsupported) {
    const paths = report.skipped.filter((s) => s.kind === 'unsupported').map((s) => s.path)
    const moved = new Map((setAsideUnsupported({ paths }) as Skipped[]).map((s) => [s.path, s]))
    report.skipped = report.skipped.map((s) => moved.get(s.path) ?? s)
  }
  return report
}

const setAsideUnsupported: Handler = (args) => {
  const taken = new Set<string>()
  return (args?.paths as string[]).map((path) => {
    const name = path.slice(path.lastIndexOf('/') + 1)
    const free = taken.has(name) ? name.replace(/(\.[^.]*)?$/, ' (2)$1') : name
    taken.add(free)
    return { path, kind: 'setAside', to: `/Users/me/Pictures/Kura ライブラリ/_未対応ファイル/${free}` }
  })
}

const tidyDuplicate: Handler = (args) => {
  const image = IMAGES.find((i) => i.id === args?.existing)
  if (!image) throw '画像が見つかりません'
  if (!args?.keepRegistered) {
    const dir = (args?.path as string).split('/').slice(5, -1)
    image.category_id =
      dir[0] === '_未分類' ? null : (GALLERY.categories.find((c) => c.name === dir.at(-1))?.id ?? null)
  }
  return null
}

let backfillCancelled = false
const backfillSources: Handler = async () => {
  backfillCancelled = false
  const c = { total: 6, done: 0, filled: 0, none: 0, failed: 0, excluded: 1994, cancelled: false }
  await emit('backfill-progress', { ...c })
  for (const kind of ['filled', 'filled', 'none', 'failed', 'filled', 'none'] as const) {
    await new Promise((r) => setTimeout(r, 300))
    if (backfillCancelled) return { ...c, cancelled: true }
    c[kind]++
    c.done++
    await emit('backfill-progress', { ...c })
  }
  return c
}

const forgetImages: Handler = (args) => {
  const ids = new Set(args?.ids as number[])
  const done = MISSING.filter((i) => ids.has(i.id)).map((i) => i.id)
  MISSING.splice(0, MISSING.length, ...MISSING.filter((i) => !ids.has(i.id)))
  return { done, failed: [] }
}

const stored = <T>(key: string, init: T): T => JSON.parse(sessionStorage.getItem(key) ?? 'null') ?? init
const store = (key: string, value: unknown) => sessionStorage.setItem(key, JSON.stringify(value))
const DEFAULT_SETTINGS: Settings = {
  confirm_category_move: true,
  set_aside_unsupported: false,
  thumb_width: 200,
  tags_collapsed: false,
  category_children: true,
  recent_tags: true,
  recent_tags_count: 5,
  board_enabled: true,
  similarity_enabled: false,
  similarity_weights: {},
  board_window: { always_on_top: false, opacity: 100, frame: null },
  hide_mode: false,
}

const POSE_SIZE = 69687555
const MODEL_SIZE = 371807752 + POSE_SIZE
const missingModels = () => {
  if (!sessionStorage.getItem('mock.modelReady')) return { aspects: ['content', 'pose'], size: MODEL_SIZE }
  if (sessionStorage.getItem('mock.missingPose')) return { aspects: ['pose'], size: POSE_SIZE }
  return { aspects: [], size: 0 }
}
const prepareModels: Handler = async () => {
  const total = missingModels().size
  if (total === 0) return
  await emit('model-progress', { done: 0, total })
  await new Promise((r) => setTimeout(r, 300))
  await emit('model-progress', { done: total / 2, total })
  await new Promise((r) => setTimeout(r, 300))
  if (sessionStorage.getItem('mock.failModel'))
    throw 'モデルをダウンロードできません（curl: (6) Could not resolve host: download.openmmlab.com）'
  await emit('model-progress', { done: total, total })
  sessionStorage.setItem('mock.modelReady', '1')
  sessionStorage.removeItem('mock.missingPose')
}

const FEATURES_IDLE: FeaturesStatus = { running: false, done: 0, total: 0, failed: 0, error: null }
const featuresStatus = (): FeaturesStatus =>
  stored('mock.settings', DEFAULT_SETTINGS).similarity_enabled
    ? stored('mock.features', { ...FEATURES_IDLE, done: IMAGES.length, total: IMAGES.length })
    : FEATURES_IDLE
async function runFeatures() {
  const total = IMAGES.length
  const stop = sessionStorage.getItem('mock.stopFeatures')
  const end = stop ? total - 2 : total
  for (let done = 0; done < end; done += Math.ceil(total / 4)) {
    await emit('features-progress', { ...FEATURES_IDLE, running: true, done, total })
    await new Promise((r) => setTimeout(r, 300))
  }
  const last: FeaturesStatus = stop
    ? {
        running: false,
        done: end,
        total,
        failed: 1,
        error: '特徴量の計算が止まりました。設定の「再計算」でもう一度試せます',
      }
    : { ...FEATURES_IDLE, done: total, total }
  store('mock.features', last)
  await emit('features-progress', last)
}

const UNCOMPUTED = 3
const computedImages = () => IMAGES.slice(0, Math.max(IMAGES.length - UNCOMPUTED, 0))
const mockPose = (id: number) => (id % 4 === 0 ? 'none' : id % 4 === 2 ? 'few' : 'ok')
const similarImages: Handler = (args) => {
  const base = Number(args?.id)
  const computed = computedImages()
  if (!computed.some((i) => i.id === base)) throw 'この画像の特徴量はまだ計算していません'
  const score = (id: number, k: number) => (id === base ? 3 : Math.sin(id * k + base))
  const shared = (id: number) => {
    const [a, b] = [photos![base - 1].category, photos![id - 1].category]
    let n = 0
    while (n < a.length && a[n] === b[n]) n++
    return n
  }
  const content = (id: number) => (photos && id !== base ? shared(id) + score(id, 0.7) / 4 : score(id, 0.7))
  const ids = computed.map((i) => i.id)
  const result = {
    aspects: ['content', 'composition'],
    ids,
    scores: [ids.map(content), ids.map((id) => score(id, 1.3))],
    uncomputed: IMAGES.length - computed.length,
    skipped: {},
  }
  const status = sessionStorage.getItem('mock.missingPose') ? 'missing_models' : mockPose(base)
  if (status !== 'ok') return { ...result, skipped: { pose: status } }
  const pose = ids.map((id) => (mockPose(id) === 'ok' ? score(id, 1.9) : 0))
  return { ...result, aspects: [...result.aspects, 'pose'], scores: [...result.scores, pose] }
}

const similarToFile: Handler = async (args) => {
  const name = String(args?.path).split('/').pop()!
  if (!name.includes('.')) throw 'フォルダでは探せません。画像を1枚選んでください'
  if (!['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(name.split('.').pop()!.toLowerCase()))
    throw '対応していない形式のファイルでは探せません'
  await new Promise((r) => setTimeout(r, Number(sessionStorage.getItem('mock.searchWait') ?? 0)))
  const base = computedImages()[0].id
  const r = similarImages({ id: base }) as { ids: number[]; scores: number[][] }
  const keep = r.ids.flatMap((id, i) => (id === base ? [] : [i]))
  return {
    ...r,
    ids: keep.map((i) => r.ids[i]),
    scores: r.scores.map((row) => keep.map((i) => row[i])),
    thumb: [...(await mockThumb(base))],
  }
}
async function mockThumb(id: number): Promise<Uint8Array> {
  if (photos) return new Uint8Array(await (await fetch(photos[id - 1].url)).arrayBuffer())
  const canvas = document.createElement('canvas')
  ;[canvas.width, canvas.height] = [240, 160]
  const g = canvas.getContext('2d')!
  g.fillStyle = 'gray'
  g.fillRect(0, 0, 240, 160)
  return Uint8Array.from(atob(canvas.toDataURL('image/jpeg').split(',')[1]), (c) => c.charCodeAt(0))
}

const STANDING = [
  [0.5, 0.08], [0.53, 0.06], [0.47, 0.06], [0.57, 0.08], [0.43, 0.08], [0.65, 0.2], [0.35, 0.2], [0.75, 0.35],
  [0.22, 0.12], [0.8, 0.5], [0.18, 0], [0.6, 0.52], [0.4, 0.52], [0.63, 0.75], [0.37, 0.75], [0.65, 1], [0.35, 1],
] // prettier-ignore
const imagePose: Handler = (args) => {
  const id = Number(args?.id)
  const image = IMAGES.find((i) => i.id === id)!
  const status = !computedImages().includes(image)
    ? 'uncomputed'
    : sessionStorage.getItem('mock.missingPose')
      ? 'missing_models'
      : mockPose(id)
  if (status !== 'ok') return { people: [], skipped: status }
  const long = Math.max(image.width, image.height)
  const [w, h] = [image.width / long, image.height / long]
  const centers = id % 4 === 1 ? [0.5] : [0.3, 0.7]
  const people = centers.map((cx) =>
    STANDING.flatMap(([x, y], j) => [w * cx + (x - 0.5) * h * 0.28, h * 0.15 + y * h * 0.7, j === 3 ? 0.1 : 0.9]),
  )
  return { people, skipped: null }
}

let originCancelled = false
const findOriginGroups: Handler = async () => {
  originCancelled = false
  const ids = computedImages().map((i) => i.id)
  const total = (ids.length * (ids.length - 1)) / 2
  const wait = sessionStorage.getItem('mock.originSlow') ? 2000 : 100
  for (const done of [0, total / 3, (total * 2) / 3]) {
    await emit('origin-progress', { done: Math.round(done), total })
    await new Promise((r) => setTimeout(r, wait))
    if (originCancelled) return null
  }
  await emit('origin-progress', { done: total, total })
  return [ids.slice(0, 2), ids.slice(2, 5), ids.slice(5, 7)].filter((g) => g.length >= 2)
}

type MockBoard = BoardSummary & { items?: Item[]; removed?: Item[]; viewport?: Viewport; revision?: number }
type MockBoards = {
  boards: MockBoard[]
  last: number | null
  added?: number | null
  next: number
  reveal?: Added | null
}
const boardStore = () => stored<MockBoards>('mock.boards', { boards: [], last: null, next: 1 })
const SESSION = 1

const checkBoardName = (data: MockBoards, raw: unknown, except?: number) => {
  const name = String(raw).trim().normalize('NFC')
  if (name.length < 1 || [...name].length > 100) throw 'ボード名は前後の空白を除いて1〜100文字で入力してください'
  if (data.boards.some((b) => b.id !== except && key(b.name) === key(name))) throw '同じ名前のボードがあります'
  return name
}

const checkSession = (args: Record<string, unknown> | undefined) => {
  if (args?.session !== SESSION) throw 'ライブラリが切り替わったため、ボードの操作を中止しました'
}

const boardOf = (data: MockBoards, args: Record<string, unknown> | undefined) => {
  checkSession(args)
  const board = data.boards.find((b) => b.id === args?.id)
  if (!board) throw `ボードが見つかりません（${args?.id}）`
  return board
}

const summary = ({ id, name, items, placement_count, updated_at }: MockBoard): BoardSummary => ({
  id,
  name,
  placement_count: items?.length ?? placement_count,
  updated_at,
})

const editing = (b: MockBoard): EditingBoard => ({
  edit: { library_session: SESSION, board_id: b.id, token: 1 },
  board: {
    id: b.id,
    name: b.name,
    viewport: b.viewport ?? { x: 0, y: 0, scale: 1 },
    updated_at: b.updated_at,
    revision: b.revision ?? 0,
    items: b.items ?? [],
  },
})

const listBoards: Handler = () => {
  const data = boardStore()
  const boards = [...data.boards].sort((a, b) => b.updated_at - a.updated_at || b.id - a.id).map(summary)
  return { session: SESSION, boards, last_board_id: data.last, last_added_board_id: data.added ?? null }
}

const openBoard: Handler = (args) => {
  const data = boardStore()
  const board = boardOf(data, args)
  if (board.name === '開けない') throw 'database disk image is malformed'
  store('mock.boards', { ...data, last: board.id })
  return editing(board)
}

const newBoard = (data: MockBoards, name: unknown): MockBoard => ({
  id: data.next,
  name: checkBoardName(data, name),
  placement_count: 0,
  updated_at: Date.now(),
})

const createBoard: Handler = (args) => {
  const data = boardStore()
  checkSession(args)
  const board = newBoard(data, args?.name)
  store('mock.boards', { ...data, boards: [...data.boards, board], last: board.id, next: data.next + 1 })
  return editing(board)
}

const renameBoard: Handler = (args) => {
  const data = boardStore()
  const board = boardOf(data, args)
  board.name = checkBoardName(data, args?.name, board.id)
  store('mock.boards', data)
  return summary(board)
}

const deleteBoard: Handler = (args) => {
  const data = boardStore()
  const board = boardOf(data, args)
  if (board.name === '削除できない') throw 'database is locked'
  store('mock.boards', {
    ...data,
    boards: data.boards.filter((b) => b !== board),
    last: data.last === board.id ? null : data.last,
    added: data.added === board.id ? null : data.added,
  })
}

const saveBoard: Handler = (args) => {
  const data = boardStore()
  const board = data.boards.find((b) => b.id === (args?.edit as EditingBoard['edit']).board_id)
  if (!board) throw 'このボードの編集は終了しています'
  if (board.name === '保存できない' || sessionStorage.getItem('mock.failBoardSave'))
    throw 'attempt to write a readonly database'
  const snapshot = args?.snapshot as Snapshot
  const old = new Map([...(board.removed ?? []), ...(board.items ?? [])].map((i) => [i.id, i]))
  board.items = snapshot.items.map((d) => {
    const item = old.get(d.id!)
    if (item?.source.id !== d.source_id) throw '配置のボード・元画像は変更できません'
    return { ...item, geometry: d.geometry }
  })
  const kept = new Set(board.items.map((i) => i.id))
  board.removed = [...old.values()].filter((i) => !kept.has(i.id))
  board.viewport = snapshot.viewport
  board.revision = args?.revision as number
  store('mock.boards', data)
  return editing(board)
}

const CELL = 240
const GAP = 24
const MARGIN = 96
const placeImages = (data: MockBoards, board: MockBoard, ids: number[], at?: { x: number; y: number }) => {
  if (!ids.length) throw 'ボードに追加する画像を選んでください'
  const images = ids.map((id) => {
    const image = IMAGES.find((i) => i.id === id)
    if (!image) throw 'ゴミ箱・見つからない・削除された画像はボードに追加できません'
    return image
  })
  const items = board.items ?? []
  const columns = Math.ceil(Math.sqrt(images.length))
  const span = (n: number) => n * CELL + (n - 1) * GAP
  const rows = Math.ceil(images.length / columns)
  const left = at
    ? at.x - span(columns) / 2
    : items.length
      ? Math.max(...items.map((i) => i.geometry.x + i.geometry.width * i.geometry.scale)) + MARGIN
      : -span(columns) / 2
  const top = at ? at.y - span(rows) / 2 : items.length ? Math.min(...items.map((i) => i.geometry.y)) : -span(rows) / 2
  let next = Math.max(0, ...data.boards.flatMap((b) => [...(b.items ?? []), ...(b.removed ?? [])].map((i) => i.id))) + 1
  const order = Math.max(-1, ...items.map((i) => i.geometry.stack_order)) + 1
  const added = images.map((image, n): Item => {
    const scale = CELL / Math.max(image.width, image.height)
    return {
      id: next++,
      source: {
        id: image.id,
        image_id: image.id,
        file_name: image.file_name,
        width: image.width,
        height: image.height,
        status: 'available',
        hidden: image.hidden,
      },
      geometry: {
        width: image.width,
        height: image.height,
        x: left + (n % columns) * (CELL + GAP) + (CELL - image.width * scale) / 2,
        y: top + Math.floor(n / columns) * (CELL + GAP) + (CELL - image.height * scale) / 2,
        scale,
        rotation: 0,
        flipped: false,
        grayscale: false,
        crop: null,
        stack_order: order + n,
      },
    }
  })
  board.items = [...items, ...added]
  board.revision = (board.revision ?? 0) + 1
  return added
}

const addToBoard: Handler = (args) => {
  const data = boardStore()
  checkSession(args)
  const target = args?.target as Target
  const board = 'new' in target ? newBoard(data, target.new) : data.boards.find((b) => b.id === target.board)
  if (!board) throw `ボードが見つかりません（${(target as { board: number }).board}）`
  const added = placeImages(data, board, args?.images as number[])
  const boards = 'new' in target ? [...data.boards, board] : data.boards
  const reveal = { board_id: board.id, placements: added.map((i) => i.id) }
  store('mock.boards', {
    boards,
    last: board.id,
    added: board.id,
    next: 'new' in target ? data.next + 1 : data.next,
    reveal,
  })
  console.info('board window')
}

const dropOnBoard: Handler = (args) => {
  const data = boardStore()
  const board = data.boards.find((b) => b.id === (args?.edit as EditingBoard['edit']).board_id)
  if (!board) throw 'このボードの編集は終了しています'
  if ((args?.revision as number) <= (board.revision ?? 0)) throw '古いボードの保存要求のため、保存を中止しました'
  placeImages(data, board, args?.images as number[], args?.at as { x: number; y: number })
  board.revision = args?.revision as number
  store('mock.boards', { ...data, added: board.id })
  return editing(board)
}

const takeBoardReveal: Handler = () => {
  const data = boardStore()
  store('mock.boards', { ...data, reveal: null })
  return data.reveal ?? null
}

const showBoardWindow: Handler = () => console.info('board window')

const loadGallery: Handler = () => {
  if (created) return { kind: created, images: [], categories: [], tags: [] }
  const collapsed = new Set(stored<number[]>('mock.collapsed', []))
  // 本物の IPC と同じく複製を返す。画面の state とモックの値を同じ配列にしないため
  const g = { ...structuredClone(GALLERY), kind: (sessionStorage.getItem('mock.kind') as LibraryKind) ?? opened }
  g.categories.forEach((c) => (c.collapsed = collapsed.has(c.id)))
  return g
}

const setCollapsed: Handler = (args) => {
  const ids = args?.ids as number[]
  const set = new Set(stored<number[]>('mock.collapsed', []))
  ids.forEach((id) => (args?.collapsed ? set.add(id) : set.delete(id)))
  store('mock.collapsed', [...set])
}

const handlers: Record<string, Handler> = {
  list_recent_libraries: () => [...RECENT],
  missing_recent_libraries: () => RECENT.filter((r) => r.path.startsWith('/Volumes/')).map((r) => r.path),
  forget_recent_library: (args) => {
    RECENT.splice(
      RECENT.findIndex((r) => r.path === String(args?.path)),
      1,
    )
    return [...RECENT]
  },
  model_size: () => MODEL_SIZE,
  missing_models: missingModels,
  prepare_models: prepareModels,
  load_settings: () => stored('mock.settings', DEFAULT_SETTINGS),
  save_settings: (args) => {
    if (sessionStorage.getItem('mock.failSettings')) throw '設定を保存できません（Permission denied）'
    const before = stored('mock.settings', DEFAULT_SETTINGS)
    const next = { ...(args?.settings as Settings), board_window: before.board_window, hide_mode: before.hide_mode }
    store('mock.settings', next)
    if (!before.similarity_enabled && next.similarity_enabled) {
      sessionStorage.removeItem('mock.features')
      runFeatures()
    }
    if (before.similarity_enabled && !next.similarity_enabled) emit('features-progress', FEATURES_IDLE)
  },
  features_status: featuresStatus,
  similar_images: similarImages,
  similar_to_file: similarToFile,
  image_pose: imagePose,
  find_origin_groups: findOriginGroups,
  cancel_origin_groups: () => {
    originCancelled = true
  },
  retry_features: () => {
    sessionStorage.removeItem('mock.stopFeatures')
    runFeatures()
  },
  set_board_display: (args) => {
    if (sessionStorage.getItem('mock.failSettings')) throw '表示の設定を保存できません（Permission denied）'
    const { alwaysOnTop, opacity } = args as { alwaysOnTop: boolean; opacity: number }
    if (opacity < 30 || opacity > 100) throw '不透明度は30〜100%の範囲で指定してください'
    const settings = stored('mock.settings', DEFAULT_SETTINGS)
    store('mock.settings', {
      ...settings,
      board_window: { ...settings.board_window, always_on_top: alwaysOnTop, opacity },
    })
  },
  location_warning: () => null,
  open_library: openLibrary,
  create_library: createLibrary,
  loose_clips: () => Number(sessionStorage.getItem('mock.looseClips') ?? 0),
  import_paths: importPaths,
  load_gallery: loadGallery,
  report_gallery: (args) => console.info(`report_gallery: ${args?.addable} ${args?.similar} ${args?.dialog}`),
  image_detail: imageDetail,
  show_in_finder: (args) => console.info(`finder: ${args?.id ?? 'root'}`),
  open_in_app: (args) => console.info(`open_in_app: ${args?.id}`),
  open_source_url: openSourceUrl,
  search_google: searchGoogle,
  open_help_link: (args) => console.info(`browser: ${args?.url}`),
  set_memo: setMemo,
  set_rating: setRating,
  set_hidden: setHidden,
  set_category: setCategory,
  rename_image: renameImage,
  create_category: createCategory,
  rename_category: renameCategory,
  move_category: moveCategory,
  delete_category: deleteCategory,
  merge_category: mergeCategory,
  set_categories_collapsed: setCollapsed,
  image_tags: countTags,
  add_tag: addTag,
  remove_tag: removeTag,
  rename_tag: renameTag,
  set_tag_reading: setTagReading,
  set_category_reading: setCategoryReading,
  merge_tag: mergeTag,
  delete_tag: deleteTag,
  list_smart_folders: smartFolders,
  create_smart_folder: createSmartFolder,
  rename_smart_folder: renameSmartFolder,
  delete_smart_folder: deleteSmartFolder,
  load_trash: () => structuredClone(TRASH),
  trash_images: trashImages,
  merge_images: mergeImages,
  restore_images: restoreImages,
  purge_images: purgeImages,
  empty_trash: emptyTrash,
  load_missing: () => (created ? [] : structuredClone(MISSING)),
  scan_library: scanLibrary,
  set_aside_unsupported: setAsideUnsupported,
  tidy_duplicate: tidyDuplicate,
  forget_images: forgetImages,
  backup_library: () => null,
  inspect_backup: (args) => {
    const path = String(args?.path)
    if (path.includes('画像'))
      throw '管理情報のファイルではありません。「管理情報をエクスポート…」でエクスポートしたファイルを選んでください'
    if (path.includes('新しい版'))
      throw 'アプリより新しい版でエクスポートした管理情報です。アプリを更新してからインポートしてください'
    const other = path.includes('別のライブラリ')
    return {
      exported_at: 1795100000000,
      images: 1990,
      current: IMAGES.length,
      found: other ? 12 : 1985,
      other_library: other,
    }
  },
  restore_library: (args) => {
    const path = String(args?.path)
    if (path.includes('開けない'))
      throw 'インポートした管理情報を開けないので、インポートする前の管理情報に戻しました（no such table: board_state）'
    console.info(`restore: ${path}`)
  },
  backfill_sources: backfillSources,
  cancel_backfill: () => {
    backfillCancelled = true
  },
  list_boards: listBoards,
  open_board: openBoard,
  create_board: createBoard,
  rename_board: renameBoard,
  delete_board: deleteBoard,
  save_board: saveBoard,
  add_to_board: addToBoard,
  drop_on_board: dropOnBoard,
  take_board_reveal: takeBoardReveal,
  board_sources: (args) => {
    checkSession(args)
    const all = boardStore().boards.flatMap((b) => [...(b.items ?? []), ...(b.removed ?? [])].map((i) => i.source))
    return (args?.ids as number[]).map((id) => all.find((s) => s.id === id))
  },
  show_in_gallery: (args) => console.info(`gallery: ${args?.id}`),
  show_board_window: showBoardWindow,
  close_board_window: () => null,
  flush_ready: () => null,
  flush_done: (args) => console.info(`flush_done: ${args?.error ?? 'ok'}`),
  'plugin:dialog|save': (args) => `/Users/me/Documents/${(args?.options as { defaultPath?: string })?.defaultPath}`,
  'plugin:dialog|message': (args) => {
    console.info(`dialog: ${args?.message}`)
    return sessionStorage.getItem('mock.answer') ?? undefined
  },
  'plugin:dialog|open': (args) =>
    sessionStorage.getItem('mock.openPath') ??
    ((args?.options as { multiple?: boolean })?.multiple
      ? ['/Users/me/Downloads/資料']
      : '/Users/me/Pictures/新しいライブラリ'),
}

export function installMockIPC() {
  // ドラッグ＆ドロップは getCurrentWebview() で受けるので、ウィンドウの情報も用意する
  if (new URLSearchParams(location.search).has('board')) mockWindows('board', 'main')
  else if (new URLSearchParams(location.search).has('help')) mockWindows('help', 'main')
  else mockWindows('main')
  mockIPC(
    (cmd, args) => {
      const handler = handlers[cmd]
      if (!handler) throw new Error(`モックが未定義のコマンド: ${cmd}`)
      return handler(args as Record<string, unknown> | undefined)
    },
    { shouldMockEvents: true },
  )
  // ブラウザは asset: のURLを読めないので透明な画像を返し、代表色が見えるようにする。
  const internals = (window as unknown as { __TAURI_INTERNALS__: { convertFileSrc: (path: string) => string } })
    .__TAURI_INTERNALS__
  const urls = new Map(photos?.map((p, i) => [`hash${i + 1}.jpg`, p.url]))
  for (const image of [...IMAGES, ...TRASH, ...MISSING]) {
    const url = urls.get(`${image.hash}.jpg`)
    if (url) urls.set(image.file_name, url)
  }
  internals.convertFileSrc = (path) => urls.get(path.split('/').pop()!) ?? `${BLANK}#${path}`
}

const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='
