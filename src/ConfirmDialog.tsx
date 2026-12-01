import { useEffect, useRef, type ReactNode } from 'react'
import './SkipDialog.css'

export default function ConfirmDialog({
  title,
  confirm,
  children,
  onConfirm,
  onClose,
}: {
  title: string
  confirm: string
  children: ReactNode
  onConfirm: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    ref.current?.showModal()
    cancel.current?.focus()
  }, [])

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="confirm-title" onClose={onClose}>
      <h2 id="confirm-title" className="dialog__title">
        {title}
      </h2>
      <p>{children}</p>
      <form method="dialog" className="dialog__actions">
        <button ref={cancel} className="button">
          キャンセル
        </button>
        <button
          className="button button--primary"
          onClick={(e) => {
            e.preventDefault()
            onConfirm()
          }}
        >
          {confirm}
        </button>
      </form>
    </dialog>
  )
}
