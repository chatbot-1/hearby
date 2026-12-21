import type {
  AppConfig,
  BlockedPerson,
  ChatResult,
  ConnectsResult,
  Encounter,
  Me,
  Message,
  Device,
  Person,
  PlayFrom,
  Playlist,
  RadarResult,
  Room,
  NearbyRoom,
  RoomPreview,
  RoomSummary,
  ShareMode,
  SpotifyTrack,
} from './types'

/** Same origin in development (Vite proxies /api); the API's own address in production builds. */
const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '')

/** Full address of an API path, e.g. apiUrl('/api/health'). */
export const apiUrl = (path: string) => `${API_BASE}${path}`

const TOKEN_KEY = 'hearby.token'
const CACHE_PREFIX = 'hearby.cache.'

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token: string) => {
    // Another account's copies must never show
    if (localStorage.getItem(TOKEN_KEY) !== token) cacheStore.clear()
    localStorage.setItem(TOKEN_KEY, token)
  },
  /** Signing out and a 401 both land here, so the cached copies go with the token. */
  clear: () => {
    localStorage.removeItem(TOKEN_KEY)
    cacheStore.clear()
  },
}

/** Last good answers for the first screens, shown at once while a sleeping server wakes. Kept only while signed in. */
export const cacheStore = {
  read<T>(name: string): T | null {
    if (!tokenStore.get()) return null
    try {
      const raw = localStorage.getItem(CACHE_PREFIX + name)
      return raw ? (JSON.parse(raw) as T) : null
    } catch {
      return null
    }
  },
  write(name: string, value: unknown) {
    if (!tokenStore.get()) return
    try {
      localStorage.setItem(CACHE_PREFIX + name, JSON.stringify(value))
    } catch {
      // Storage full or blocked: the copy is only a nicety
    }
  },
  clear() {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i)
      if (key?.startsWith(CACHE_PREFIX)) localStorage.removeItem(key)
    }
  },
}

const keep =
  <T>(name: string) =>
  (data: T) => {
    cacheStore.write(name, data)
    return data
  }

/** Cached lists for usePolling to start from. */
export const cached = {
  rooms: () => {
    const data = cacheStore.read<{ rooms: RoomSummary[] }>('rooms')
    const now = Date.now()
    return data && { rooms: data.rooms.filter((r) => !r.endedAt && Date.parse(r.expiresAt) > now) }
  },
  connects: () => cacheStore.read<ConnectsResult>('connects'),
}

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export const UNAUTHORIZED_EVENT = 'hearby:unauthorized'

/* ---------- Server status ----------
   Free hosting puts the API to sleep when idle and takes up to a minute to wake. Meanwhile requests hang,
   fail at the network level, or come back as the host's own 502/503/504 page (HTML, no CORS headers). */

export type ServerStatus = 'ok' | 'waking'

const SLOW_MS = 2500 // pending this long with no answer lately: it's waking
const AWAKE_MS = 14 * 60_000 // answered this recently, so it can't be asleep yet (the host sleeps after 15 min idle)
const GIVE_UP_MS = 90_000 // GETs retry for this long; nothing waits longer
const BACKOFF_MS = [1000, 2000, 4000] // then every 5 s
const BACKOFF_MAX_MS = 5000
const ASLEEP = new Set([502, 503, 504])
const WAKING_TEXT = 'Hearby is waking up. Try again in a few seconds.'
const TOO_LONG_TEXT = 'Hearby is taking too long to answer. Try again in a moment.'

let serverStatus: ServerStatus = 'ok'
let lastAnswer = 0
const statusListeners = new Set<() => void>()

export const getServerStatus = () => serverStatus

export function subscribeServerStatus(cb: () => void) {
  statusListeners.add(cb)
  return () => {
    statusListeners.delete(cb)
  }
}

function setServerStatus(next: ServerStatus) {
  if (next === serverStatus) return
  serverStatus = next
  statusListeners.forEach((cb) => cb())
  if (next === 'waking') void probe()
}

const backoff = (attempt: number) => BACKOFF_MS[attempt] ?? BACKOFF_MAX_MS
const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

type Outcome =
  | { kind: 'answer'; status: number; ok: boolean; data: unknown }
  | { kind: 'asleep' } // no answer, or the host's own 502/503/504 page
  | { kind: 'timeout' }

/** One fetch. Any real answer, errors included, means the server is up. */
async function call(url: string, init: RequestInit, timeoutMs: number): Promise<Outcome> {
  const ctrl = new AbortController()
  const timer = window.setTimeout(() => ctrl.abort(), Math.max(0, timeoutMs))
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal })
    const text = await res.text()
    let data: unknown = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      // Not JSON: the host's error pages are HTML
    }
    // Hearby's own 502s (Spotify trouble) are JSON with an error; the host's aren't.
    if (ASLEEP.has(res.status) && !(data as { error?: unknown } | null)?.error) return { kind: 'asleep' }
    lastAnswer = Date.now()
    setServerStatus('ok')
    return { kind: 'answer', status: res.status, ok: res.ok, data }
  } catch {
    return ctrl.signal.aborted ? { kind: 'timeout' } : { kind: 'asleep' }
  } finally {
    window.clearTimeout(timer)
  }
}

const ping = () => call(apiUrl('/api/health'), { cache: 'no-store' }, GIVE_UP_MS)

/** While waking, check the health route until it answers, so the banner clears even when nothing else is loading. */
let probing = false
async function probe() {
  if (probing) return
  probing = true
  for (let attempt = 0; serverStatus === 'waking'; attempt++) {
    await sleep(backoff(attempt))
    if (serverStatus === 'waking' && document.visibilityState === 'visible') await ping()
  }
  probing = false
}

/** Starts a sleeping server waking. Quiet: no banner, errors ignored. */
export function wakeServer() {
  void ping()
}

/** Wakes it again when the tab comes back after a long break. */
export function wakeServerOnReturn(afterMs = 10 * 60_000) {
  let hiddenAt = 0
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now()
    else if (hiddenAt && Date.now() - hiddenAt > afterMs) wakeServer()
  })
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const token = tokenStore.get()
  if (token) headers.Authorization = `Bearer ${token}`
  const init: RequestInit = { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }

  // GETs are safe to repeat, so they wait out a sleeping server. Anything else fails fast instead.
  const started = Date.now()
  const deadline = started + GIVE_UP_MS
  let troubled = false
  const flag = () => {
    if (troubled || Date.now() - lastAnswer > AWAKE_MS) setServerStatus('waking')
  }
  const slow = window.setTimeout(flag, SLOW_MS)

  let out: Outcome
  try {
    for (let attempt = 0; ; attempt++) {
      out = await call(apiUrl(`/api${path}`), init, deadline - Date.now())
      if (out.kind === 'answer') break
      if (out.kind === 'timeout') throw new ApiError(0, 'network', TOO_LONG_TEXT)
      troubled = true
      if (method !== 'GET') {
        setServerStatus('waking')
        throw new ApiError(0, 'waking', WAKING_TEXT)
      }
      if (Date.now() - started >= SLOW_MS) flag()
      const wait = backoff(attempt)
      if (Date.now() + wait >= deadline) throw new ApiError(0, 'network', TOO_LONG_TEXT)
      await sleep(wait)
    }
  } finally {
    window.clearTimeout(slow)
  }

  const data = out.data as { error?: { code?: string; message?: string } } | null
  if (!out.ok) {
    if (out.status === 401 && token) {
      tokenStore.clear()
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
    }
    const err = data?.error
    throw new ApiError(out.status, err?.code ?? 'error', err?.message ?? 'Something went wrong. Try again.')
  }
  if (data === null) throw new ApiError(out.status, 'bad_reply', "Hearby's answer didn't come through. Try again.")
  return data as T
}

const get = <T>(path: string) => request<T>('GET', path)
const post = <T>(path: string, body: unknown = {}) => request<T>('POST', path, body)
const put = <T>(path: string, body: unknown) => request<T>('PUT', path, body)
const patch = <T>(path: string, body: unknown) => request<T>('PATCH', path, body)
const del = <T>(path: string, body?: unknown) => request<T>('DELETE', path, body)

export const api = {
  config: () => get<AppConfig>('/config'),

  // Account
  signup: (input: { name: string; birthdate: string; consent: boolean }) =>
    post<{ token: string; me: Me }>('/auth/signup', input),
  verifyAge: (input: { name: string; birthdate: string; consent: boolean }) => post<{ me: Me }>('/auth/verify-age', input),
  logout: () => post<{ ok: true }>('/auth/logout'),
  oauthStart: (provider: 'spotify' | 'lastfm', mode: 'login' | 'link') =>
    post<{ url: string }>(`/auth/${provider}/start`, { mode }),
  /** Spotify sent the person back to this app: hand its answer to the API. `back` holds token, linked or error. */
  spotifyFinish: (input: { code: string; state: string; error: string }) =>
    post<{ back: Record<string, string> }>('/auth/spotify/finish', input),

  me: () => get<{ me: Me }>('/me'),
  updateMe: (input: Partial<{ name: string; tagline: string; shareMode: ShareMode; privateSession: boolean; showPhoto: boolean }>) =>
    patch<{ me: Me }>('/me', input),
  deleteMe: () => del<{ ok: true }>('/me'),
  setTaste: (artists: string[], genres: string[]) => put<{ me: Me }>('/me/taste', { artists, genres }),
  setNowPlaying: (title: string, artist: string) => post<{ me: Me }>('/me/now-playing', { title, artist }),
  clearNowPlaying: () => del<{ me: Me }>('/me/now-playing'),
  sync: () => post<{ me: Me }>('/me/sync'),
  disconnect: (provider: 'spotify' | 'lastfm') => del<{ me: Me }>(`/me/sources/${provider}`),
  hide: (kind: 'artist' | 'track', value: string) => post<{ me: Me }>('/me/hidden', { kind, value }),
  unhide: (kind: 'artist' | 'track', value: string) => del<{ me: Me }>('/me/hidden', { kind, value }),

  // Radar
  goVisible: (minutes: number, cell: string) => post<{ me: Me }>('/visibility', { minutes, cell }),
  goInvisible: () => del<{ me: Me }>('/visibility'),
  radar: (cell: string) => get<RadarResult>(`/radar?cell=${encodeURIComponent(cell)}`),

  // Rooms
  rooms: () => get<{ rooms: RoomSummary[] }>('/rooms').then(keep('rooms')),
  /** cell: the host's coarse area, so people nearby can find the room. Leave it out for code only. */
  createRoom: (name: string, hours: number, cell?: string | null) => post<{ room: Room }>('/rooms', { name, hours, cell: cell ?? null }),
  nearbyRooms: (cell: string) => get<{ rooms: NearbyRoom[] }>(`/rooms/nearby?cell=${encodeURIComponent(cell)}`),
  setRoomListing: (code: string, cell: string | null) => post<{ room: Room }>(`/rooms/${code}/listing`, { cell }),
  roomPreview: (code: string) => get<{ room: RoomPreview }>(`/rooms/${code}/preview`),
  room: (code: string) => get<{ room: Room }>(`/rooms/${code}`),
  joinRoom: (code: string) => post<{ room: Room }>(`/rooms/${code}/join`),
  leaveRoom: (code: string) => post<{ ok: true }>(`/rooms/${code}/leave`),
  endRoom: (code: string) => post<{ ok: true }>(`/rooms/${code}/end`),
  requestSong: (code: string, text: string) => post<{ room: Room }>(`/rooms/${code}/requests`, { text }),
  /** Queue a request. With nothing playing it starts straight away, and `playing` comes back instead of `queued`. */
  queueRequest: (code: string, id: string, deviceId?: string) =>
    post<{ room: Room; queued?: string; playing?: string }>(`/rooms/${code}/requests/${id}/queue`, { deviceId }),
  dismissRequest: (code: string, id: string) => post<{ room: Room }>(`/rooms/${code}/requests/${id}/dismiss`),
  /** `queued` comes back instead when Spotify's queue was too long to jump, so it went in the queue. */
  playRequest: (code: string, id: string, deviceId?: string) =>
    post<{ room: Room; playing?: string; queued?: string }>(`/rooms/${code}/requests/${id}/play`, { deviceId }),

  // Your Spotify (control needs Premium, a Spotify rule)
  liked: (offset = 0) => get<{ tracks: SpotifyTrack[]; next: number | null; source: 'liked' | 'top' }>(`/player/liked?offset=${offset}`),
  playlists: (offset = 0) => get<{ playlists: Playlist[]; next: number | null }>(`/player/playlists?offset=${offset}`),
  playlist: (id: string, offset = 0) =>
    get<{ tracks: SpotifyTrack[]; next: number | null }>(`/player/playlists/${encodeURIComponent(id)}?offset=${offset}`),
  searchTracks: (q: string) => get<{ tracks: SpotifyTrack[] }>(`/player/search?q=${encodeURIComponent(q)}`),
  devices: () => get<{ devices: Device[] }>('/player/devices'),
  /** Covers of the next songs in your Spotify queue. */
  upNextArt: () => get<{ art: string[] }>('/player/up-next'),
  /** A single song jumps the queue, so the list that was playing carries on after it. queued: the queue was too long to jump. */
  play: (uri: string, from: PlayFrom, deviceId?: string) => post<{ me: Me; queued?: boolean }>('/player/play', { uri, from, deviceId }),
  /** With nothing playing, the song starts instead (started: true). */
  queue: (uri: string, deviceId?: string) => post<{ me: Me; started: boolean }>('/player/queue', { uri, deviceId }),
  pause: () => post<{ me: Me }>('/player/pause'),
  resume: (deviceId?: string) => post<{ me: Me }>('/player/resume', { deviceId }),
  next: (deviceId?: string) => post<{ me: Me }>('/player/next', { deviceId }),
  previous: (deviceId?: string) => post<{ me: Me }>('/player/previous', { deviceId }),
  seek: (positionMs: number) => post<{ me: Me }>('/player/seek', { positionMs }),
  shuffle: (on: boolean) => post<{ me: Me }>('/player/shuffle', { on }),
  transfer: (deviceId: string) => post<{ me: Me }>('/player/transfer', { deviceId }),
  keepGoing: (deviceId?: string) => post<{ me: Me }>('/player/keep-going', { deviceId }),
  playerToken: () => get<{ accessToken: string; expiresIn: number }>('/player/token'),

  // People
  person: (id: string) => get<{ person: Person }>(`/people/${id}`),
  connects: () => get<ConnectsResult>('/connects').then(keep('connects')),
  connect: (id: string) => post<{ person: Person }>(`/connects/${id}`),
  accept: (id: string) => post<{ person: Person }>(`/connects/${id}/accept`),
  decline: (id: string) => post<{ person: Person }>(`/connects/${id}/decline`),
  disconnectPerson: (id: string) => del<{ person: Person }>(`/connects/${id}`),
  encounters: () => get<{ encounters: Encounter[] }>('/encounters'),
  chat: (id: string) => get<ChatResult>(`/chats/${id}`),
  sendMessage: (id: string, text: string) => post<{ message: Message }>(`/chats/${id}`, { text }),

  // Safety
  blocks: () => get<{ blocks: BlockedPerson[] }>('/blocks'),
  block: (id: string) => post<{ ok: true }>(`/blocks/${id}`),
  unblock: (id: string) => del<{ ok: true }>(`/blocks/${id}`),
  report: (input: { userId: string; reason: string; details: string; block: boolean; context: string }) =>
    post<{ ok: true }>('/reports', input),
}
