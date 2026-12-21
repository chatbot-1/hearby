import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

/** The five tabs: top-level pages with nothing above them. */
export const TAB_ROOTS = new Set(['/now', '/rooms', '/radar', '/people', '/you'])

/** Where back goes when this visit started on the page (an opened link, a reload, a sign-in). */
function parentOf(path: string) {
  if (path.startsWith('/r/')) return '/rooms'
  if (path.startsWith('/chat/')) return '/people'
  return '/now'
}

/**
 * In-app back: the previous screen of this visit, or the page above when there isn't one.
 * Never steps out of Hearby, e.g. back to Spotify's sign-in page.
 */
export function useBack() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  // React Router numbers this visit's history entries; 0 is the one the visit started on.
  const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
  const inApp = idx > 0
  const back = useCallback(() => {
    if (inApp) navigate(-1)
    else navigate(parentOf(pathname), { replace: true })
  }, [inApp, navigate, pathname])
  return { show: inApp || !TAB_ROOTS.has(pathname), back }
}
