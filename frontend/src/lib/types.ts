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
}

export interface Match {
  score: number
  sharedArtists: string[]
  sharedGenres: string[]
}

export interface Person {
  id: string
  name: string
  tagline: string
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
}

export interface Me {
  id: string
  name: string
  tagline: string
  ageVerified: boolean
  shareMode: ShareMode
  privateSession: boolean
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
  status: 'open' | 'queued' | 'dismissed'
  by: { id: string; name: string }
  createdAt: string
}

export interface RoomSummary {
  code: string
  name: string
  hostName: string
  isHost: boolean
  memberCount: number
  expiresAt: string
  endedAt: string | null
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
