import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, tokenStore, UNAUTHORIZED_EVENT } from './api'
import type { AppConfig, Me } from './types'
import { stopWebPlayer } from './webplayer'

type Status = 'loading' | 'anon' | 'ready'

interface AuthValue {
  status: Status
  me: Me | null
  config: AppConfig
  setMe: (me: Me) => void
  refresh: () => Promise<Me | null>
  signIn: (token: string) => Promise<Me | null>
  signOut: () => Promise<void>
}

const DEFAULT_CONFIG: AppConfig = { spotify: false, lastfm: false, demo: false }

const AuthContext = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading')
  const [me, setMeState] = useState<Me | null>(null)
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG)

  const refresh = useCallback(async () => {
    if (!tokenStore.get()) {
      setMeState(null)
      setStatus('anon')
      return null
    }
    try {
      const { me } = await api.me()
      setMeState(me)
      setStatus('ready')
      return me
    } catch {
      setMeState(null)
      setStatus(tokenStore.get() ? 'ready' : 'anon')
      return null
    }
  }, [])

  useEffect(() => {
    api.config().then(setConfig).catch(() => undefined)
    void refresh()
    const onUnauthorized = () => {
      // The session ended: this tab's player goes quiet with it.
      stopWebPlayer()
      setMeState(null)
      setStatus('anon')
    }
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
  }, [refresh])

  const signIn = useCallback(
    async (token: string) => {
      tokenStore.set(token)
      return refresh()
    },
    [refresh],
  )

  const signOut = useCallback(async () => {
    // Silence this tab straight away; the server pauses Spotify everywhere else.
    stopWebPlayer()
    await api.logout().catch(() => undefined)
    tokenStore.clear()
    setMeState(null)
    setStatus('anon')
  }, [])

  const setMe = useCallback((next: Me) => setMeState(next), [])

  const value = useMemo(
    () => ({ status, me, config, setMe, refresh, signIn, signOut }),
    [status, me, config, setMe, refresh, signIn, signOut],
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
