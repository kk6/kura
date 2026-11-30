import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEffect, useRef } from 'react'

type Saver = () => Promise<void>
const savers = new Set<Saver>()

export async function flushAll() {
  const results = await Promise.allSettled([...savers].map((save) => save()))
  const failed = results.find((r) => r.status === 'rejected')
  if (failed) throw failed.reason
}

export function useFlush(save: Saver) {
  const ref = useRef(save)
  ref.current = save
  useEffect(() => {
    const saver = () => ref.current()
    savers.add(saver)
    return () => {
      savers.delete(saver)
    }
  }, [])
}

// listen は宛先に関係なくイベントを受けるので、このウィンドウ宛ての依頼だけを受ける。
export async function serveFlush() {
  await getCurrentWindow().listen<number>('flush', (e) =>
    flushAll().then(
      () => invoke('flush_done', { id: e.payload, error: null }),
      (error) => invoke('flush_done', { id: e.payload, error: String(error) }),
    ),
  )
  await invoke('flush_ready')
}
