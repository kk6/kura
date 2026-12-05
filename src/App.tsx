import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useEffect, useState } from 'react'
import Gallery from './Gallery'
import type { LibraryKind, RecentLibrary, Settings } from './galleryTypes'
import LibrarySelect, { type OpenCommand } from './LibrarySelect'

type Screen =
  { kind: 'loading' } | { kind: 'select'; error?: string } | { kind: 'gallery'; path: string; opened: number }

export default function App() {
  const [screen, setScreen] = useState<Screen>({ kind: 'loading' })
  const [recent, setRecent] = useState<RecentLibrary[]>([])
  const [settings, setSettings] = useState<Settings | null>(null)

  async function saveSettings(next: Settings) {
    const before = settings
    setSettings(next)
    try {
      await invoke('save_settings', { settings: next })
    } catch (e) {
      setSettings(before)
      throw e
    }
  }

  async function openLibrary(command: OpenCommand, path: string, kind?: LibraryKind) {
    try {
      const args = kind ? { path, kind } : { path }
      setScreen({ kind: 'gallery', path: await invoke<string>(command, args), opened: Date.now() })
    } catch (e) {
      setScreen({ kind: 'select', error: String(e) })
    }
    setRecent(await invoke<RecentLibrary[]>('list_recent_libraries'))
  }

  async function forgetLibrary(path: string) {
    try {
      setRecent(await invoke<RecentLibrary[]>('forget_recent_library', { path }))
    } catch (e) {
      setScreen({ kind: 'select', error: String(e) })
    }
  }

  useEffect(() => {
    const off = listen<boolean>('hide-mode', (e) => setSettings((s) => s && { ...s, hide_mode: e.payload }))
    return () => void off.then((f) => f())
  }, [])

  useEffect(() => {
    invoke<Settings>('load_settings').then(setSettings)
    invoke<RecentLibrary[]>('list_recent_libraries').then((list) => {
      setRecent(list)
      if (list[0]) openLibrary('open_library', list[0].path)
      else setScreen({ kind: 'select' })
    })
  }, [])

  if (screen.kind === 'loading' || !settings) return null
  if (screen.kind === 'gallery')
    return (
      <Gallery
        key={`${screen.path}#${screen.opened}`}
        root={screen.path}
        recent={recent}
        settings={settings}
        onSettings={saveSettings}
        onSwitch={(path) => (path ? openLibrary('open_library', path) : setScreen({ kind: 'select' }))}
        onReopen={() => setScreen({ ...screen, opened: Date.now() })}
      />
    )
  return <LibrarySelect recent={recent} error={screen.error} onOpen={openLibrary} onForget={forgetLibrary} />
}
