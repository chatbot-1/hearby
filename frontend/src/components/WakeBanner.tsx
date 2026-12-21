import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import { getServerStatus, subscribeServerStatus } from '../lib/api'

/** Once up, it stays this long so a quick wake doesn't flash. */
const MIN_SHOW_MS = 1200
/** Matches the leave animation in global.css. */
const LEAVE_MS = 220

type Phase = 'hidden' | 'in' | 'out'

/**
 * "Waking up the server…" while free hosting spins the API back up. It sits where toasts do (they move up
 * above it), and while it shows the page gets room at the bottom (--wake-h) so nothing stays covered.
 * Not on the landing page: nothing there waits on the server.
 */
export function WakeBanner() {
  const status = useSyncExternalStore(subscribeServerStatus, getServerStatus)
  const { pathname } = useLocation()
  const want = status === 'waking' && pathname !== '/'
  const [phase, setPhase] = useState<Phase>('hidden')
  const shownAt = useRef(0)
  const cardRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (want) {
      shownAt.current = Date.now()
      setPhase('in')
      return
    }
    let leave = 0
    const hold = window.setTimeout(
      () => {
        setPhase((p) => (p === 'hidden' ? p : 'out'))
        leave = window.setTimeout(() => setPhase('hidden'), LEAVE_MS)
      },
      Math.max(0, shownAt.current + MIN_SHOW_MS - Date.now()),
    )
    return () => {
      window.clearTimeout(hold)
      window.clearTimeout(leave)
    }
  }, [want])

  const mounted = phase !== 'hidden'
  useLayoutEffect(() => {
    const card = cardRef.current
    if (!mounted || !card) return
    const root = document.documentElement
    const measure = () => root.style.setProperty('--wake-h', `${card.offsetHeight}px`)
    measure()
    root.dataset.waking = ''
    const ro = new ResizeObserver(measure)
    ro.observe(card)
    return () => {
      ro.disconnect()
      delete root.dataset.waking
      root.style.removeProperty('--wake-h')
    }
  }, [mounted])

  return (
    <div className="wake" role="status" aria-live="polite">
      {mounted && (
        <div ref={cardRef} className="wake-card" data-leaving={phase === 'out' ? '' : undefined}>
          <span className="wake-spin" aria-hidden="true" />
          <span className="wake-text">
            <strong>Waking up the server…</strong>
            <span>Free hosting sleeps when idle. Up to a minute.</span>
          </span>
        </div>
      )}
    </div>
  )
}
