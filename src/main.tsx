import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/tokens.css'
import './styles/base.css'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { serveFlush } from './flush'
import { serveEditMenu } from './editMenu'

if (import.meta.env.MODE === 'mock') {
  const { installMockIPC } = await import('./mocks/ipc.ts')
  installMockIPC()
}

// リリース用のビルドは最上位の await を使えないので then でつなぐ
const label = getCurrentWindow().label
const root =
  label === 'board'
    ? import('./board/BoardApp.tsx')
    : label === 'help'
      ? import('./help/HelpApp.tsx')
      : import('./App.tsx')
root.then(({ default: Root }) => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  )
  if (label !== 'help') serveFlush().catch((e) => console.error(e))
  serveEditMenu().catch((e) => console.error(e))
})
