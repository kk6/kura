import { getCurrentWindow } from '@tauri-apps/api/window'

type Edit = 'undo' | 'redo' | 'select-all' | 'settings' | 'find' | 'detail' | 'trash'

const EDITS: Record<Edit, { command?: string; key: KeyboardEventInit }> = {
  undo: { command: 'undo', key: { key: 'z', code: 'KeyZ', metaKey: true } },
  redo: { command: 'redo', key: { key: 'z', code: 'KeyZ', metaKey: true, shiftKey: true } },
  'select-all': { command: 'selectAll', key: { key: 'a', code: 'KeyA', metaKey: true } },
  settings: { key: { key: ',', code: 'Comma', metaKey: true } },
  find: { key: { key: 'f', code: 'KeyF', metaKey: true } },
  detail: { key: { key: 'i', code: 'KeyI', metaKey: true } },
  trash: { key: { key: 'Backspace', code: 'Backspace', metaKey: true } },
}

const TEXT = 'textarea, input:is([type=text], [type=search], :not([type])), [contenteditable]'

// 画面がキーを受けて止めたときは、メニューには届かないので二重には効かない
export async function serveEditMenu() {
  await getCurrentWindow().listen<Edit>('edit-menu', ({ payload }) => {
    const edit = EDITS[payload]
    const at = document.activeElement ?? document.body
    // 自前のメニューの項目からは、入力欄の標準の取り消しなどを呼べないので execCommand で行う
    if (edit.command && at.matches(TEXT)) document.execCommand(edit.command)
    else at.dispatchEvent(new KeyboardEvent('keydown', { ...edit.key, bubbles: true, cancelable: true }))
  })
}
