import { X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'

// Safety net in case animationend never fires (animations off, hidden tab). Just over the 220ms exit.
const EXIT_FALLBACK_MS = 300

/**
 * Drives a modal <dialog> from an `open` prop. Closing sets data-closing so the
 * CSS exit plays, and only calls close() once it ends: content stays mounted
 * meanwhile, and the browser still returns focus to whatever opened it.
 * Escape goes through `dismiss` like every other way of closing.
 */
function useDialogMotion(open: boolean, dismiss: () => void) {
  const ref = useRef<HTMLDialogElement>(null)
  const [shown, setShown] = useState(open)
  if (open && !shown) setShown(true)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open) {
      if (!d.open) d.showModal()
      return
    }
    if (!d.open) {
      setShown(false)
      return
    }
    const finish = () => {
      stop()
      d.close()
      setShown(false)
    }
    // Content and the ::backdrop fade fire animationend here too; only the panel's own exit counts.
    const onEnd = (e: AnimationEvent) => {
      if (e.target === d && !e.pseudoElement) finish()
    }
    const timer = window.setTimeout(finish, EXIT_FALLBACK_MS)
    const stop = () => {
      window.clearTimeout(timer)
      d.removeEventListener('animationend', onEnd)
    }
    d.addEventListener('animationend', onEnd)
    // Runs if `open` flips back to true mid-exit (the panel just animates back in) or on unmount.
    return stop
  }, [open])

  return {
    ref,
    visible: open || shown,
    closing: !open && shown,
    onCancel: (e: SyntheticEvent<HTMLDialogElement>) => {
      e.preventDefault()
      dismiss()
    },
    // The browser can still close it outright (e.g. a cancel it won't let us prevent); sync the parent.
    onClose: () => {
      setShown(false)
      if (open) dismiss()
    },
  }
}

/** The values from the last render while open, so a parent clearing its state can't rewrite the dialog as it animates out. */
function useHeld<T extends unknown[]>(open: boolean, ...values: T): T {
  const [held, setHeld] = useState(values)
  if (open && values.some((v, i) => v !== held[i])) setHeld(values)
  return open ? values : held
}

/** Slide-over built on <dialog>: the browser handles the focus trap and returning focus. */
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
  const m = useDialogMotion(open, onClose)
  const [heldChildren] = useHeld(open, children)

  return (
    <dialog
      ref={m.ref}
      className="sheet"
      aria-label={title}
      data-closing={m.closing || undefined}
      onCancel={m.onCancel}
      onClose={m.onClose}
      onClick={(e) => {
        if (e.target === m.ref.current) onClose()
      }}
    >
      {m.visible && (
        <>
          <div className="sheet-head">
            <h2 style={{ fontSize: 'var(--t-l)' }}>{title}</h2>
            <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close" title="Close (Esc)">
              <X size={20} />
            </button>
          </div>
          {/* Live content while it slides out, unless the parent has already cleared it. */}
          <div className="sheet-body">{children || heldChildren}</div>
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
  const m = useDialogMotion(open, onCancel)
  // Callers often derive the title from state they reset on close; keep the question as it was asked.
  const [shownTitle, shownBody, shownLabel, shownExtra] = useHeld(open, title, body, confirmLabel, children)
  const titleId = useId()

  return (
    <dialog
      ref={m.ref}
      className="dialog"
      aria-labelledby={titleId}
      data-closing={m.closing || undefined}
      onCancel={m.onCancel}
      onClose={m.onClose}
    >
      {m.visible && (
        <div className="stack">
          <h2 id={titleId} style={{ fontSize: 'var(--t-xl)' }}>
            {shownTitle}
          </h2>
          <div className="muted">{shownBody}</div>
          {shownExtra}
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 'var(--s3)' }}>
            <button type="button" className="btn btn-quiet" onClick={onCancel}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={onConfirm} disabled={busy}>
              {shownLabel}
            </button>
          </div>
        </div>
      )}
    </dialog>
  )
}
