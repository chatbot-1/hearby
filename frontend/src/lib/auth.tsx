import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, cacheStore, tokenStore, UNAUTHORIZED_EVENT } from './api'
import type { AppConfig, Me } from './types'
import { stopWebPlayer } from './webplayer'

type Status = 'loading' | 'anon' | 'ready'

interface AuthValue {
  status: Status
  me: Me | null
  /** me is last visit's copy (shown while a sleeping server wakes); the live one hasn't arrived yet. */
  stale: boolean
  config: AppConfig
  setMe: (me: Me) => void
  refresh: () => Promise<Me | null>
  signIn: (token: string) => Promise<Me | null>
  signOut: () => Promise<void>
}

const DEFAULT_CONFIG: AppConfig = { spotify: false, lastfm: false, demo: false }

const AuthContext = createContext<AuthValue | null>(null)

const ME_CACHE = 'me'

export function AuthProvider({ children }: { children: ReactNode }) {
  // Signed in before: start from the last me this browser saw. No token, no copy (read() checks).
  const [cachedMe] = useState(() => cacheStore.read<Me>(ME_CACHE))
  const [status, setStatus] = useState<Status>(cachedMe ? 'ready' : 'loading')
  const [me, setMeState] = useState<Me | null>(cachedMe)
  const [stale, setStale] = useState(cachedMe !== null)
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG)

  const refresh = useCallback(async () => {
    if (!tokenStore.get()) {
      cacheStore.clear()
      setMeState(null)
      setStale(false)
      setStatus('anon')
      return null
    }
    try {
      const { me } = await api.me()
      setMeState(me)
      setStale(false)
      setStatus('ready')
      return me
    } catch {
      // A 401 already cleared the token. Anything else keeps what's showing, e.g. the copy while the server wakes.
      if (!tokenStore.get()) {
        setMeState(null)
        setStale(false)
      }
      setStatus(tokenStore.get() ? 'ready' : 'anon')
      return null
    }
  }, [])

  // Keep the copy current. Not the song: that's live player state, and a stale one would show as playing.
  useEffect(() => {
    if (me) cacheStore.write(ME_CACHE, { ...me, nowPlaying: null })
  }, [me])

  useEffect(() => {
    api.config().then(setConfig).catch(() => undefined)
    void refresh()
    const onUnauthorized = () => {
      // The session ended: this tab's player goes quiet with it.
      stopWebPlayer()
      setMeState(null)
      setStale(false)
      setStatus('anon')
    }
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
  }, [refresh])

  const signIn = useCallback(
    async (token: string) => {
      if (tokenStore.get() !== token) {
        // Another account: never show the one before while this one loads
        setMeState(null)
        setStale(false)
      }
      tokenStore.set(token)
      return refresh()
    },
    [refresh],
  )

  const signOut = useCallback(async () => {
    // Silence this tab straight away; the server pauses Spotify everywhere else.
    stopWebPlayer()
    // A sleeping server can hold the request for a minute; signing out here doesn't wait for it.
    await Promise.race([api.logout().catch(() => undefined), new Promise((resolve) => window.setTimeout(resolve, 4000))])
    tokenStore.clear() // the cached copies go with it
    setMeState(null)
    setStale(false)
    setStatus('anon')
  }, [])

  const setMe = useCallback((next: Me) => {
    setMeState(next)
    setStale(false)
  }, [])

  const value = useMemo(
    () => ({ status, me, stale, config, setMe, refresh, signIn, signOut }),
    [status, me, stale, config, setMe, refresh, signIn, signOut],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}

/** Where to go after onboarding or sign-in, e.g. a room someone scanned into. */
const NEXT_KEY = 'hearby.next'
export const nextStore = {
  set: (path: string) => sessionStorage.setItem(NEXT_KEY, path),
  take: () => {
    const v = sessionStorage.getItem(NEXT_KEY)
    sessionStorage.removeItem(NEXT_KEY)
    return v
  },
  peek: () => sessionStorage.getItem(NEXT_KEY),
}
