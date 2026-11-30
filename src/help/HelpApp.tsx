import { invoke } from '@tauri-apps/api/core'
import { useEffect, useMemo } from 'react'
import guide from '../../docs/user-guide.md?raw'
import { renderGuide } from './guide'
import './Help.css'

const images = import.meta.glob<string>('../../docs/images/*', { eager: true, query: '?url', import: 'default' })

export default function HelpApp() {
  const html = useMemo(() => renderGuide(guide, images), [])
  useEffect(() => {
    const selectAll = (e: KeyboardEvent) => {
      if (e.metaKey && e.key.toLowerCase() === 'a' && !e.isTrusted) document.execCommand('selectAll')
    }
    window.addEventListener('keydown', selectAll)
    return () => window.removeEventListener('keydown', selectAll)
  }, [])
  return (
    <main
      className="help"
      aria-label="Kura ヘルプ"
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        const href = (e.target as Element).closest('a')?.getAttribute('href')
        if (!href || href.startsWith('#')) return
        e.preventDefault()
        invoke('open_help_link', { url: href }).catch((err) => console.error(err))
      }}
    />
  )
}
