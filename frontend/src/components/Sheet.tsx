import { X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'

/**
 * Slide-over built on <dialog>: the browser handles the focus trap, Escape,
 * and returning focus to whatever opened it.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={title}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      {open && (
        <>
          <div className="sheet-head">
            <h2 style={{ fontSize: 'var(--t-l)' }}>{title}</h2>
            <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close" title="Close (Esc)">
              <X size={20} />
            </button>
          </div>
          <div className="sheet-body">{children}</div>
        </>
      )}
    </dialog>
  )
}

/** Small centred dialog for confirmations. */
export function Confirm({
  open,
  title,
  body,
  confirmLabel,
  onConfirm,
  onCancel,
  busy = false,
  children,
}: {
  open: boolean
  title: string
  body: ReactNode
  confirmLabel: string
  onConfirm: () => void
  onCancel: () => void
  busy?: boolean
  children?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog ref={ref} className="dialog" onClose={onCancel} aria-labelledby="confirm-title">
      {open && (
        <div className="stack">
          <h2 id="confirm-title" style={{ fontSize: 'var(--t-xl)' }}>
            {title}
          </h2>
          <div className="muted">{body}</div>
          {children}
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 'var(--s3)' }}>
            <button type="button" className="btn btn-quiet" onClick={onCancel}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={onConfirm} disabled={busy}>
              {confirmLabel}
            </button>
          </div>
        </div>
      )}
    </dialog>
  )
}
