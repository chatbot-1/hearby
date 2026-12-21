import { useCallback, useEffect, useRef, useState } from 'react'

/* ---------- Geohash ---------- */

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz'

/**
 * Encode a position as a geohash cell, the only location Hearby ever sends to the server.
 * Precision 6 is roughly 1.2 km x 0.6 km (rooms nearby); 7 is roughly 150 m x 150 m (the radar).
 */
export function geohash(lat: number, lon: number, precision = 6): string {
  let latLo = -90
  let latHi = 90
  let lonLo = -180
  let lonHi = 180
  let hash = ''
  let bit = 0
  let ch = 0
  let even = true
  while (hash.length < precision) {
    if (even) {
      const mid = (lonLo + lonHi) / 2
      if (lon >= mid) {
        ch = (ch << 1) | 1
        lonLo = mid
      } else {
        ch = ch << 1
        lonHi = mid
      }
    } else {
      const mid = (latLo + latHi) / 2
      if (lat >= mid) {
        ch = (ch << 1) | 1
        latLo = mid
      } else {
        ch = ch << 1
        latHi = mid
      }
    }
    even = !even
    if (++bit === 5) {
      hash += BASE32[ch]
      bit = 0
      ch = 0
    }
  }
  return hash
}

export const ROOM_CELL = 6
export const RADAR_CELL = 7

/** Your rough area, the only location that leaves the browser: about 1 km for rooms, about 150 m for the radar.
 * `instead`: what to suggest if location is blocked. */
export function currentCell(instead = 'to use the radar, or join a room instead', precision = ROOM_CELL): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error("This browser can't share a location. Join a room with its code instead."))
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve(geohash(pos.coords.latitude, pos.coords.longitude, precision)),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(new Error(`Location is blocked for this site. Allow it in your browser settings ${instead}.`))
        } else {
          reject(new Error("Couldn't get your location. Check that location services are on, then try again."))
        }
      },
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 120000 },
    )
  })
}

/* ---------- Hashing for stable generative visuals ---------- */

export function hashString(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export function seeded(seed: number) {
  let t = seed
  return () => {
    t += 0x6d2b79f5
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

/* ---------- Time ---------- */

export function parseDate(iso: string | null | undefined): number | null {
  if (!iso) return null
  const t = Date.parse(iso)
  return Number.isNaN(t) ? null : t
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`
}

export function formatLeft(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60000))
  if (mins < 1) return 'less than a minute'
  if (mins < 60) return `${mins} min`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m ? `${h} h ${m} min` : `${h} h`
}

export function timeAgo(iso: string | null): string {
  const t = parseDate(iso)
  if (t === null) return ''
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  return d === 1 ? 'yesterday' : `${d} days ago`
}

export function clockTime(iso: string): string {
  const t = parseDate(iso)
  if (t === null) return ''
  return new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export function greeting(): string {
  const h = new Date().getHours()
  if (h < 5) return 'Up late'
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

/* ---------- Hooks ---------- */

/** Ticks every `ms` so countdowns re-render. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms)
    return () => window.clearInterval(id)
  }, [ms])
  return now
}

/**
 * Loads data now, then again every `ms` while the tab is visible. A tick is skipped while the last load
 * is still out (a waking server can hold one for a minute). Stale responses from an earlier key are dropped.
 * `initial`: a cached copy to show until the first answer, so `loading && !data` skips the skeleton.
 */
export function usePolling<T>(load: (() => Promise<T>) | null, ms: number, key: string, initial?: () => T | null) {
  const [data, setData] = useState<T | null>(() => (load ? (initial?.() ?? null) : null))
  const [error, setError] = useState<Error | null>(null)
  const [loading, setLoading] = useState(true)
  const loadRef = useRef(load)
  loadRef.current = load
  const initialRef = useRef(initial)
  initialRef.current = initial
  const runId = useRef(0)
  const inFlight = useRef(0)

  const reload = useCallback(async () => {
    const fn = loadRef.current
    if (!fn) return
    const id = ++runId.current
    inFlight.current = id
    try {
      const result = await fn()
      if (id !== runId.current) return
      setData(result)
      setError(null)
    } catch (e) {
      if (id !== runId.current) return
      setError(e as Error)
    } finally {
      if (id === runId.current) setLoading(false)
      if (inFlight.current === id) inFlight.current = 0
    }
  }, [])

  useEffect(() => {
    setLoading(true)
    setData(loadRef.current ? (initialRef.current?.() ?? null) : null)
    setError(null)
    if (!loadRef.current) {
      setLoading(false)
      return
    }
    void reload()
    const tick = () => {
      if (document.visibilityState === 'visible' && !inFlight.current) void reload()
    }
    const id = window.setInterval(tick, ms)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
      runId.current++
    }
  }, [key, ms, reload])

  return { data, setData, error, loading, reload }
}

export function usePrefersReducedMotion(): boolean {
  const [reduce, setReduce] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const on = () => setReduce(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return reduce
}
