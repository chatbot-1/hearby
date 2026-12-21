export type Source = 'spotify' | 'lastfm' | 'manual' | 'demo'
export type ShareMode = 'live' | 'vibe'
export type Connection = 'none' | 'outgoing' | 'incoming' | 'mutual'

export interface Track {
  title: string
  artist: string
  album: string | null
  art: string | null
  url: string | null
  playing: boolean
  source: Source
  hidden?: boolean
  updatedAt: string | null
  /** Song length, and how far in it is as of this response. Spotify only. */
  durationMs?: number | null
  progressMs?: number | null
  /** Your own song only: Spotify shuffle, and the name of the device playing. */
  shuffle?: boolean | null
  device?: string | null
}

/** A song from your Spotify library or a search. */
export interface SpotifyTrack {
  uri: string
  title: string
  artist: string
  album: string | null
  art: string | null
  /** The big cover the deck shows, fetched ahead when you pick the song. */
  cover?: string | null
  durationMs: number | null
  /** Place in the playlist it came from. */
  position?: number
}

export interface Playlist {
  id: string
  name: string
  art: string | null
  count: number | null
  owner: string
}

export interface Device {
  id: string
  name: string
  type: string
  active: boolean
  /** Hearby's own player in a browser tab. */
  web: boolean
}

/** With shuffle, the server turns Spotify shuffle on and starts the list at position. */
export type PlayFrom =
  | { kind: 'playlist'; id: string; position: number; shuffle?: boolean }
  | { kind: 'liked'; position: number; shuffle?: boolean }
  | { kind: 'search' | 'top' }

export interface Match {
  score: number
  sharedArtists: string[]
  sharedGenres: string[]
}

export interface Person {
  id: string
  name: string
  tagline: string
  /** Spotify photo, sent only to connections and people in a live room with you. */
  photo: string | null
  isDemo: boolean
  shareMode: ShareMode
  nowPlaying: Track | null
  vibe: { artists: string[]; genres: string[] }
  match: Match | null
  connection: Connection
  zone?: 'here' | 'around'
}

export interface SourceStatus {
  connected: boolean
  name: string | null
  needsReauth?: boolean
  /** Spotify: connected before playlists, liked songs and the browser player were added. Reconnect once. */
  needsUpgrade?: boolean
}

export interface Me {
  id: string
  name: string
  tagline: string
  ageVerified: boolean
  shareMode: ShareMode
  privateSession: boolean
  photo: string | null
  showPhoto: boolean
  visibleUntil: string | null
  sources: { spotify: SourceStatus; lastfm: SourceStatus }
  taste: { artists: string[]; genres: string[]; source: Source | null; updatedAt: string | null }
  hidden: { artists: string[]; tracks: string[] }
  nowPlaying: Track | null
  createdAt: string
}

export interface AppConfig {
  spotify: boolean
  lastfm: boolean
  demo: boolean
}

export interface SongRequest {
  id: string
  text: string
  status: 'open' | 'queued' | 'played' | 'dismissed'
  by: { id: string; name: string }
  createdAt: string
  /** When it went into the host's Spotify queue. Up next plays in this order. */
  queuedAt?: string | null
  /** The host's song right now. Status is then 'played', or sometimes 'queued'. */
  playing?: boolean
}

export interface RoomSummary {
  code: string
  name: string
  hostName: string
  isHost: boolean
  memberCount: number
  expiresAt: string
  endedAt: string | null
  /** People nearby can find it on their Rooms page. */
  listed?: boolean
}

/** An open room someone nearby listed: in your area ("here") or the one next to it ("around"). */
export interface NearbyRoom {
  code: string
  name: string
  hostName: string
  host: Person
  memberCount: number
  expiresAt: string
  zone: 'here' | 'around'
  nowPlaying: { title: string; artist: string; art: string | null; playing: boolean } | null
}

export interface RoomPreview {
  code: string
  name: string
  hostName: string
  memberCount: number
  expiresAt: string
  active: boolean
  isMember: boolean
}

export interface Room extends RoomSummary {
  isMember: true
  host: Person
  members: Person[]
  requests: SongRequest[]
  hostCanQueue: boolean
  /** Covers of the host's next songs, fetched ahead so the picture changes with the song. */
  nextArt?: string[]
  active: boolean
}

export interface RadarResult {
  people: Person[]
  cell: string
  visibleUntil: string | null
}

export interface ConnectsResult {
  mutual: Person[]
  incoming: Person[]
  outgoing: Person[]
}

export interface Encounter {
  person: Person
  context: string
  day: string
}

export interface Message {
  id: string
  fromMe: boolean
  text: string
  createdAt: string
}

export interface ChatResult {
  person: Person
  messages: Message[]
}

export interface BlockedPerson {
  id: string
  name: string
  blockedAt: string
}
