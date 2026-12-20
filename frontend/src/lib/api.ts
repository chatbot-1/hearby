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

const TOKEN_KEY = 'hearby.token'

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token: string) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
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

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const token = tokenStore.get()
  if (token) headers.Authorization = `Bearer ${token}`

  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'network', "Can't reach the Hearby server. Check that it's running, then try again.")
  }

  const data = await res.json().catch(() => null)
  if (!res.ok) {
    if (res.status === 401 && token) {
      tokenStore.clear()
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
    }
    const err = data?.error
    throw new ApiError(res.status, err?.code ?? 'error', err?.message ?? `The server answered with ${res.status}.`)
  }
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
  rooms: () => get<{ rooms: RoomSummary[] }>('/rooms'),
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
  connects: () => get<ConnectsResult>('/connects'),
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
