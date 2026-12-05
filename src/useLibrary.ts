import { invoke } from '@tauri-apps/api/core'
import { useCallback, useState } from 'react'
import { addCategory, editCategories, editImages, moveImages, named, removeCategory, replaceTag } from './galleryData'
import type { Assigned, Deleted, Gallery, Image, MergedCategory, Tag } from './galleryTypes'
import type { Failed, Result } from './StatusbarResult'

const EMPTY: Gallery = { kind: 'image', images: [], categories: [], tags: [] }

export function useLibrary(report: (result: Result) => void) {
  const [data, setData] = useState(EMPTY)
  const [trash, setTrash] = useState<Image[]>([])
  const [missing, setMissing] = useState<Image[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    try {
      const g = await invoke<Gallery>('load_gallery')
      setData(g)
      setLoadError(null)
      return g.images
    } catch (e) {
      setLoadError(String(e))
      return []
    }
  }, [])
  const reloadTrash = useCallback(async () => {
    try {
      const t = await invoke<Image[]>('load_trash')
      setTrash(t)
      return t
    } catch (e) {
      setLoadError(String(e))
      return []
    }
  }, [])
  const reloadMissing = useCallback(async () => {
    try {
      const m = await invoke<Image[]>('load_missing')
      setMissing(m)
      return m
    } catch (e) {
      setLoadError(String(e))
      return []
    }
  }, [])

  function applyMoved(r: Assigned, category: number | null) {
    setData((d) => moveImages(d, r.moved, category))
    return named(r.failed, data.images)
  }

  const assign = (targets: number[], category: number | null) => assignEach([{ category, ids: targets }])

  async function assignEach(groups: { category: number | null; ids: number[] }[]) {
    let moved = 0
    const failed: Failed = []
    for (const { category, ids } of groups) {
      const r = await invoke<Assigned>('set_category', { ids, category })
      moved += r.moved.length
      failed.push(...applyMoved(r, category))
    }
    report({ kind: 'assigned', moved, failed })
  }

  async function renameImage(id: number, stem: string) {
    const file_name = await invoke<string>('rename_image', { id, stem })
    setData((d) => editImages(d, [id], (i) => ({ ...i, file_name })))
  }

  async function rate(id: number, rating: number) {
    await invoke('set_rating', { id, rating })
    setData((d) => editImages(d, [id], (i) => ({ ...i, rating })))
  }

  async function renameCategory(id: number, name: string, reading?: string) {
    await invoke('rename_category', { id, name })
    const nfc = name.normalize('NFC')
    setData((d) => editCategories(d, [id], (c) => ({ ...c, name: nfc })))
    if (reading === undefined) return
    const saved = await invoke<string>('set_category_reading', { id, reading })
    setData((d) => editCategories(d, [id], (c) => ({ ...c, reading: saved })))
  }

  async function createCategory(parent: number | null, name: string) {
    const id = await invoke<number>('create_category', { parent, name })
    setData((d) => addCategory(d, { id, name: name.normalize('NFC'), parent_id: parent, collapsed: false }))
    return id
  }

  async function moveCategory(id: number, parent: number | null) {
    try {
      await invoke('move_category', { id, parent })
      setData((d) => editCategories(d, [id], (c) => ({ ...c, parent_id: parent })))
    } catch (e) {
      report({ kind: 'error', message: `カテゴリを移せません（${e}）` })
    }
  }

  async function collapseCategories(ids: number[], collapsed: boolean) {
    setData((d) => editCategories(d, ids, (c) => ({ ...c, collapsed })))
    await invoke('set_categories_collapsed', { ids, collapsed }).catch((e) =>
      report({ kind: 'error', message: `カテゴリの開閉を保存できません（${e}）` }),
    )
  }

  async function deleteCategory(id: number) {
    const name = data.categories.find((c) => c.id === id)?.name ?? ''
    let r: Deleted
    try {
      r = await invoke<Deleted>('delete_category', { id })
    } catch (e) {
      report({ kind: 'error', message: `カテゴリを削除できません（${e}）` })
      return
    }
    const failed = applyMoved(r, null)
    if (r.error !== null) {
      report({ kind: 'error', message: `「${name}」を削除できません（${r.error}）`, failed })
      return
    }
    setData((d) => removeCategory(d, id))
    report({ kind: 'deleted', name, moved: r.moved.length })
  }

  async function mergeCategory(id: number, into: number) {
    const nameOf = (c: number) => data.categories.find((x) => x.id === c)?.name ?? ''
    let r: MergedCategory
    try {
      r = await invoke<MergedCategory>('merge_category', { id, into })
    } catch (e) {
      report({ kind: 'error', message: `カテゴリを統合できません（${e}）` })
      return
    }
    const failed = named(r.failed, data.images)
    await reload()
    await reloadTrash()
    if (r.error !== null) {
      report({ kind: 'error', message: `「${nameOf(id)}」を統合しきれません（${r.error}）`, failed })
      return
    }
    report({ kind: 'categoryMerged', name: nameOf(id), into: nameOf(into), moved: r.moved })
  }

  async function renameTag(id: number, name: string) {
    const tag = await invoke<Tag>('rename_tag', { id, name })
    setData((d) => replaceTag(d, tag))
  }

  async function setTagReading(id: number, reading: string) {
    const saved = await invoke<string>('set_tag_reading', { id, reading })
    setData((d) => ({ ...d, tags: d.tags.map((t) => (t.id === id ? { ...t, reading: saved } : t)) }))
  }

  return {
    data,
    trash,
    missing,
    loadError,
    reload,
    reloadTrash,
    reloadMissing,
    update: setData,
    assign,
    assignEach,
    renameImage,
    rate,
    renameCategory,
    createCategory,
    moveCategory,
    collapseCategories,
    deleteCategory,
    mergeCategory,
    renameTag,
    setTagReading,
  }
}
