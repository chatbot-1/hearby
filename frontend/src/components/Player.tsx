import {
  AppWindow,
  ChevronLeft,
  Heart,
  Laptop,
  Library,
  ListMusic,
  ListPlus,
  MonitorSpeaker,
  Pause,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Smartphone,
  Speaker,
} from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { useLocation } from 'react-router-dom'
import { api, ApiError } from '../lib/api'
import { nextStore, useAuth } from '../lib/auth'
import type { Device, Me, PlayFrom, Playlist, SpotifyTrack, Track } from '../lib/types'
import { startWebPlayer, webDeviceId, webPlayerSupported } from '../lib/webplayer'
import { Art, preloadArt } from './bits'
import { Sheet } from './Sheet'
import { errorText, useToast } from './Toasts'
import '../styles/player.css'

/** m:ss */
export function formatTime(ms: number | null | undefined): string {
  if (ms == null || ms < 0) return ''
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Runs a player command with the usual toasts. If no Spotify device is on, it turns this browser into one
 * and tries again, so the host never has to reach for their phone.
 */
export function usePlayerAction(onDone?: () => unknown) {
  const toast = useToast()
  const { setMe } = useAuth()
  const [busy, setBusy] = useState(false)
  const doneRef = useRef(onDone)
  doneRef.current = onDone

  const run = useCallback(
    async <T,>(fn: (deviceId?: string) => Promise<T>, done?: (result: T) => string | void): Promise<T | undefined> => {
      setBusy(true)
      try {
        let result: T
        let here = false
        try {
          result = await fn()
        } catch (e) {
          if (!(e instanceof ApiError && e.code === 'no_device') || !webPlayerSupported()) throw e
          result = await fn(await startWebPlayer())
          here = true
        }
        const me = (result as { me?: Me } | undefined)?.me
        if (me) setMe(me)
        const msg = done?.(result)
        if (here) toast(msg ? `${msg}, in this browser` : 'Playing in this browser')
        else if (msg) toast(msg)
        await doneRef.current?.()
        return result
      } catch (e) {
        toast(errorText(e), 'error')
        return undefined
      } finally {
        setBusy(false)
      }
    },
    [toast, setMe],
  )

  return { run, busy }
}

/**
 * The song's running bar. It counts on locally from the last position the server gave, and re-syncs when a new
 * one differs by more than a second and a half. With onSeek, drag it or tap anywhere to jump there.
 */
export function SongProgress({ track, onSeek }: { track: Track; onSeek?: (ms: number) => unknown }) {
  const duration = track.durationMs ?? 0
  const server = track.progressMs ?? 0
  const song = `${track.title}\u0000${track.artist}`
  const anchor = useRef({ pos: server, at: performance.now(), playing: track.playing, song })
  const [drag, setDrag] = useState<number | null>(null)
  const [, setTick] = useState(0)
  const keyTimer = useRef<number | undefined>(undefined)

  const estimate = () => {
    const a = anchor.current
    const pos = a.pos + (a.playing ? performance.now() - a.at : 0)
    return Math.max(0, Math.min(duration || pos, pos))
  }

  useEffect(() => {
    const a = anchor.current
    if (a.song !== song || a.playing !== track.playing || Math.abs(estimate() - server) > 1500) {
      anchor.current = { pos: server, at: performance.now(), playing: track.playing, song }
      setTick((t) => t + 1)
    }
    // estimate reads the ref; only fresh server values should re-sync
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, song, track.playing])

  useEffect(() => {
    if (!track.playing || drag !== null) return
    const id = window.setInterval(() => setTick((t) => t + 1), 500)
    return () => window.clearInterval(id)
  }, [track.playing, drag])

  useEffect(() => () => window.clearTimeout(keyTimer.current), [])

  if (!duration) return null
  const pos = drag ?? estimate()
  const pct = `${Math.min(100, (pos / duration) * 100)}%`

  const commit = (value: number | null) => {
    if (value === null || !onSeek) return
    anchor.current = { pos: value, at: performance.now(), playing: anchor.current.playing, song }
    setDrag(null)
    onSeek(value)
  }

  return (
    <div className="seek">
      {onSeek ? (
        <input
          type="range"
          className="seek-range"
          min={0}
          max={duration}
          step={1000}
          value={pos}
          style={{ '--pct': pct } as CSSProperties}
          aria-label="Song position"
          aria-valuetext={`${formatTime(pos)} of ${formatTime(duration)}`}
          onChange={(e) => setDrag(Number(e.target.value))}
          onPointerUp={(e) => commit(Number(e.currentTarget.value))}
          onKeyUp={(e) => {
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) return
            const value = Number(e.currentTarget.value)
            window.clearTimeout(keyTimer.current)
            keyTimer.current = window.setTimeout(() => commit(value), 400)
          }}
        />
      ) : (
        <div
          className="seek-bar"
          role="progressbar"
          aria-label="Song position"
          aria-valuemin={0}
          aria-valuemax={duration}
          aria-valuenow={Math.round(pos)}
          aria-valuetext={`${formatTime(pos)} of ${formatTime(duration)}`}
        >
          <span style={{ width: pct }} />
        </div>
      )}
      <div className="seek-times numeric">
        <span>{formatTime(pos)}</span>
        <span>{formatTime(duration)}</span>
      </div>
    </div>
  )
}

/** Play, pause and skip your own Spotify, plus your music and devices. Spotify only lets Premium do this. */
export function PlayerBar({ track, onChanged }: { track: Track | null; onChanged?: () => unknown }) {
  const { me } = useAuth()
  const { run, busy } = usePlayerAction(onChanged)
  const [sheet, setSheet] = useState<'music' | 'devices' | null>(null)
  const [optimistic, setOptimistic] = useState<boolean | null>(null)
  const [shuffleWant, setShuffleWant] = useState<boolean | null>(null)
  const current = track && track.source === 'spotify' ? track : null
  const playing = optimistic ?? !!current?.playing
  const shuffled = shuffleWant ?? !!current?.shuffle
  const device = current?.device?.trim() || null
  const cover = current?.art ?? null

  // Fetch the next songs' covers while this one plays, so Next swaps the picture with the title.
  useEffect(() => {
    if (!cover) return
    let gone = false
    const t = window.setTimeout(() => {
      api
        .upNextArt()
        .then((r) => !gone && preloadArt(r.art))
        .catch(() => {})
    }, 800)
    return () => {
      gone = true
      window.clearTimeout(t)
    }
  }, [cover])

  const toggle = async () => {
    setOptimistic(!playing)
    await run((d) => (playing ? api.pause() : api.resume(d)))
    setOptimistic(null)
  }

  const toggleShuffle = async () => {
    const on = !shuffled
    setShuffleWant(on)
    await run(() => api.shuffle(on))
    setShuffleWant(null)
  }

  return (
    <div className="player">
      {current && <SongProgress track={current} onSeek={(ms) => run(() => api.seek(ms))} />}
      <div className="player-row">
        <div className="player-controls">
          {current && (
            <button
              type="button"
              className="btn btn-icon player-shuffle"
              aria-pressed={shuffled}
              aria-label="Shuffle"
              title="Shuffle"
              disabled={busy}
              onClick={toggleShuffle}
            >
              <Shuffle size={20} aria-hidden="true" />
            </button>
          )}
          <button type="button" className="btn btn-icon" aria-label="Previous song" title="Previous" disabled={busy} onClick={() => run((d) => api.previous(d))}>
            <SkipBack size={20} aria-hidden="true" />
          </button>
          <button type="button" className="player-play" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause' : 'Play'} disabled={busy} onClick={toggle}>
            {playing ? <Pause size={22} aria-hidden="true" /> : <Play size={22} aria-hidden="true" />}
          </button>
          <button type="button" className="btn btn-icon" aria-label="Next song" title="Next" disabled={busy} onClick={() => run((d) => api.next(d))}>
            <SkipForward size={20} aria-hidden="true" />
          </button>
        </div>
        <div className="player-extras">
          <button type="button" className="btn btn-small" onClick={() => setSheet('music')}>
            <Library size={16} aria-hidden="true" /> Your music
          </button>
          <button
            type="button"
            className="btn btn-small btn-quiet player-device"
            aria-label={device ? `Play on another device, now ${device}` : undefined}
            title={device ? `Playing on ${device}` : 'Play on another device'}
            onClick={() => setSheet('devices')}
          >
            <MonitorSpeaker size={16} aria-hidden="true" />
            <span className="player-device-name">{device ?? 'Devices'}</span>
          </button>
        </div>
      </div>
      {me?.sources.spotify.needsUpgrade && <ReconnectSpotify compact />}
      <Sheet open={sheet === 'music'} onClose={() => setSheet(null)} title="Your music">
        <MusicBrowser run={run} busy={busy} onPlayed={() => setSheet(null)} />
      </Sheet>
      <Sheet open={sheet === 'devices'} onClose={() => setSheet(null)} title="Play on">
        <DeviceList run={run} busy={busy} onPicked={() => setSheet(null)} />
      </Sheet>
    </div>
  )
}

/** One tap to grant the permissions added since this Spotify login was made. Comes back to this screen. */
export function ReconnectSpotify({ compact = false }: { compact?: boolean }) {
  const toast = useToast()
  const location = useLocation()
  const [busy, setBusy] = useState(false)
  return (
    <div className={`reconnect${compact ? ' reconnect-compact' : ''}`}>
      <p className="small">Reconnect Spotify once to open your playlists and liked songs, and to play in this browser.</p>
      <button
        type="button"
        className="btn btn-small btn-primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            nextStore.set(location.pathname + location.search)
            const { url } = await api.oauthStart('spotify', 'link')
            window.location.assign(url)
          } catch (e) {
            toast(errorText(e), 'error')
            setBusy(false)
          }
        }}
      >
        Reconnect Spotify
      </button>
    </div>
  )
}

type Run = ReturnType<typeof usePlayerAction>['run']
type Tab = 'liked' | 'playlists' | 'search'

const TABS: { id: Tab; label: string; icon: typeof Heart }[] = [
  { id: 'liked', label: 'Liked', icon: Heart },
  { id: 'playlists', label: 'Playlists', icon: ListMusic },
  { id: 'search', label: 'Search', icon: Search },
]

function MusicBrowser({ run, busy, onPlayed }: { run: Run; busy: boolean; onPlayed: () => void }) {
  const [tab, setTab] = useState<Tab>('liked')
  const [open, setOpen] = useState<Playlist | null>(null)

  const play = async (t: SpotifyTrack, from: PlayFrom, label?: string) => {
    const ok = await run(
      (d) => api.play(t.uri, from, d),
      (r) => (r.queued ? `${t.title} is in your queue, after the songs already there` : (label ?? `Playing ${t.title}`)),
    )
    if (ok) onPlayed()
  }
  const queue = (t: SpotifyTrack) => run((d) => api.queue(t.uri, d), (r) => (r.started ? `Playing ${t.title}` : `${t.title} added to your queue`))

  return (
    <div className="music">
      <div className="tabs music-tabs" role="tablist" aria-label="Your music">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={tab === id}
            onClick={() => {
              setTab(id)
              setOpen(null)
            }}
          >
            <Icon size={16} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
      {tab === 'liked' && <LikedPane busy={busy} onPlay={play} onQueue={queue} />}
      {tab === 'playlists' &&
        (open ? (
          <PlaylistPane playlist={open} busy={busy} onBack={() => setOpen(null)} onPlay={play} onQueue={queue} />
        ) : (
          <PlaylistsPane onOpen={setOpen} />
        ))}
      {tab === 'search' && <SearchPane busy={busy} onPlay={play} onQueue={queue} />}
    </div>
  )
}

interface PaneProps {
  busy: boolean
  /** label replaces the "Playing …" toast, for when the first song isn't known yet. */
  onPlay: (t: SpotifyTrack, from: PlayFrom, label?: string) => void
  onQueue: (t: SpotifyTrack) => void
}

/**
 * A random place to start a shuffle. With the full count known it can land past the loaded songs; the server
 * starts at the position, so the uri then only has to be a real track and the first loaded one does.
 */
function shufflePick(tracks: SpotifyTrack[], count?: number | null): { track: SpotifyTrack; position: number } {
  if (count && count > 0) {
    const position = Math.floor(Math.random() * count)
    const track = tracks.find((t, i) => (t.position ?? i) === position) ?? tracks[0]
    return { track, position }
  }
  const i = Math.floor(Math.random() * tracks.length)
  return { track: tracks[i], position: tracks[i].position ?? i }
}

/** Play and Shuffle for a whole list, Spotify style. */
function ListActions({ name, busy, onPlay, onShuffle }: { name: string; busy: boolean; onPlay: () => void; onShuffle: () => void }) {
  return (
    <div className="music-actions">
      <button type="button" className="btn btn-small btn-primary" aria-label={`Play ${name}`} disabled={busy} onClick={onPlay}>
        <Play size={16} aria-hidden="true" /> Play
      </button>
      <button type="button" className="btn btn-small" aria-label={`Shuffle ${name}`} disabled={busy} onClick={onShuffle}>
        <Shuffle size={16} aria-hidden="true" /> Shuffle
      </button>
    </div>
  )
}

/** A list that loads in pages of 50 from Spotify. */
function usePaged<T>(load: (offset: number) => Promise<{ items: T[]; next: number | null }>, key: string) {
  const [items, setItems] = useState<T[]>([])
  const [next, setNext] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const loadRef = useRef(load)
  loadRef.current = load
  const runId = useRef(0)

  const fetchPage = useCallback(async (offset: number) => {
    const id = ++runId.current
    setLoading(true)
    try {
      const r = await loadRef.current(offset)
      if (id !== runId.current) return
      setItems((prev) => (offset === 0 ? r.items : [...prev, ...r.items]))
      setNext(r.next)
      setError(null)
    } catch (e) {
      if (id === runId.current) setError(e)
    } finally {
      if (id === runId.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    setItems([])
    setNext(null)
    void fetchPage(0)
  }, [key, fetchPage])

  return { items, next, loading, error, more: () => next !== null && fetchPage(next), retry: () => fetchPage(0) }
}

function PaneState({ loading, error, empty, retry }: { loading: boolean; error: unknown; empty: string; retry: () => void }) {
  if (error) {
    if (error instanceof ApiError && error.code === 'spotify_scope') return <ReconnectSpotify />
    return (
      <div className="pane-note">
        <p className="small muted">{errorText(error)}</p>
        <button type="button" className="btn btn-small" onClick={retry}>
          <RefreshCw size={16} aria-hidden="true" /> Try again
        </button>
      </div>
    )
  }
  if (loading) return <div className="skeleton" style={{ height: 240 }} aria-label="Loading" />
  return <p className="small muted pane-note">{empty}</p>
}

function MoreButton({ show, loading, onClick }: { show: boolean; loading: boolean; onClick: () => void }) {
  if (!show) return null
  return (
    <button type="button" className="btn btn-small btn-quiet music-more" disabled={loading} onClick={onClick}>
      {loading ? 'Loading…' : 'Show more'}
    </button>
  )
}

function TrackList({ tracks, busy, onPlay, onQueue }: { tracks: SpotifyTrack[]; busy: boolean; onPlay: (t: SpotifyTrack, i: number) => void; onQueue: (t: SpotifyTrack) => void }) {
  return (
    <ul className="trk-list">
      {tracks.map((t, i) => (
        <li key={`${t.uri}-${i}`} className="trk">
          <button
            type="button"
            className="trk-main"
            disabled={busy}
            onPointerDown={() => preloadArt([t.cover])}
            onClick={() => {
              preloadArt([t.cover])
              onPlay(t, i)
            }}
            aria-label={`Play ${t.title} by ${t.artist}`}
          >
            <Art track={t} className="trk-art" />
            <span className="trk-text">
              <span className="trk-title">{t.title}</span>
              <span className="trk-artist">{t.artist}</span>
            </span>
            <span className="trk-time numeric">{formatTime(t.durationMs)}</span>
          </button>
          <button type="button" className="btn btn-icon" aria-label={`Add ${t.title} to your queue`} title="Add to queue" disabled={busy} onClick={() => onQueue(t)}>
            <ListPlus size={18} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  )
}

function LikedPane({ busy, onPlay, onQueue }: PaneProps) {
  const headingId = useId()
  const [source, setSource] = useState<'liked' | 'top'>('liked')
  const list = usePaged(
    (offset) =>
      api.liked(offset).then((r) => {
        setSource(r.source)
        return { items: r.tracks, next: r.next }
      }),
    'liked',
  )
  if (list.items.length === 0) {
    return <PaneState loading={list.loading} error={list.error} retry={list.retry} empty="No liked songs yet. Tap the heart on a song in Spotify and it shows here." />
  }
  const first = list.items[0]
  return (
    <section className="stack" aria-labelledby={headingId}>
      {source === 'top' ? (
        <>
          <ReconnectSpotify />
          <h3 id={headingId} className="music-heading">
            Your top songs
          </h3>
        </>
      ) : (
        <div className="music-head music-head-flat">
          <h3 id={headingId} className="music-heading truncate">
            Liked songs
          </h3>
          <ListActions
            name="your liked songs"
            busy={busy}
            onPlay={() => onPlay(first, { kind: 'liked', position: 0 })}
            onShuffle={() => {
              const { track, position } = shufflePick(list.items)
              onPlay(track, { kind: 'liked', position, shuffle: true }, 'Shuffling your liked songs')
            }}
          />
        </div>
      )}
      <TrackList
        tracks={list.items}
        busy={busy}
        onPlay={(t, i) => onPlay(t, source === 'liked' ? { kind: 'liked', position: i } : { kind: 'top' })}
        onQueue={onQueue}
      />
      <MoreButton show={list.next !== null} loading={list.loading} onClick={list.more} />
    </section>
  )
}

function PlaylistsPane({ onOpen }: { onOpen: (p: Playlist) => void }) {
  const list = usePaged((offset) => api.playlists(offset).then((r) => ({ items: r.playlists, next: r.next })), 'playlists')
  if (list.items.length === 0) {
    return <PaneState loading={list.loading} error={list.error} retry={list.retry} empty="No playlists yet. Make or follow one in Spotify and it shows here." />
  }
  return (
    <section className="stack" aria-label="Playlists">
      <ul className="trk-list">
        {list.items.map((p) => (
          <li key={p.id} className="trk">
            <button type="button" className="trk-main" onClick={() => onOpen(p)}>
              <Art track={{ art: p.art, album: p.name, title: p.name }} className="trk-art" />
              <span className="trk-text">
                <span className="trk-title">{p.name}</span>
                <span className="trk-artist">
                  {p.count != null ? `${p.count} ${p.count === 1 ? 'song' : 'songs'}` : 'Playlist'}
                  {p.owner ? ` · ${p.owner}` : ''}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <MoreButton show={list.next !== null} loading={list.loading} onClick={list.more} />
    </section>
  )
}

function PlaylistPane({ playlist, busy, onBack, onPlay, onQueue }: PaneProps & { playlist: Playlist; onBack: () => void }) {
  const list = usePaged((offset) => api.playlist(playlist.id, offset).then((r) => ({ items: r.tracks, next: r.next })), playlist.id)
  const first = list.items[0]
  return (
    <section className="stack" aria-label={playlist.name}>
      <div className="music-head">
        <button type="button" className="btn btn-icon" aria-label="Back to playlists" title="Back" onClick={onBack}>
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <h3 className="music-heading truncate">{playlist.name}</h3>
        {first && (
          <ListActions
            name={playlist.name}
            busy={busy}
            onPlay={() => onPlay(first, { kind: 'playlist', id: playlist.id, position: first.position ?? 0 })}
            onShuffle={() => {
              const { track, position } = shufflePick(list.items, playlist.count)
              onPlay(track, { kind: 'playlist', id: playlist.id, position, shuffle: true }, `Shuffling ${playlist.name}`)
            }}
          />
        )}
      </div>
      {list.items.length === 0 ? (
        <PaneState loading={list.loading} error={list.error} retry={list.retry} empty="This playlist is empty." />
      ) : (
        <>
          <TrackList
            tracks={list.items}
            busy={busy}
            onPlay={(t, i) => onPlay(t, { kind: 'playlist', id: playlist.id, position: t.position ?? i })}
            onQueue={onQueue}
          />
          <MoreButton show={list.next !== null} loading={list.loading} onClick={list.more} />
        </>
      )}
    </section>
  )
}

function SearchPane({ busy, onPlay, onQueue }: PaneProps) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<SpotifyTrack[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const query = q.trim()
    if (query.length < 2) {
      setResults(null)
      setError(null)
      return
    }
    let stale = false
    setLoading(true)
    const id = window.setTimeout(async () => {
      try {
        const r = await api.searchTracks(query)
        if (!stale) {
          setResults(r.tracks)
          setError(null)
        }
      } catch (e) {
        if (!stale) setError(e)
      } finally {
        if (!stale) setLoading(false)
      }
    }, 350)
    return () => {
      stale = true
      window.clearTimeout(id)
    }
  }, [q, attempt])

  return (
    <section className="stack" aria-label="Search Spotify">
      <label htmlFor="music-search" className="visually-hidden">
        Search Spotify
      </label>
      <input
        id="music-search"
        className="input"
        type="search"
        value={q}
        maxLength={100}
        autoFocus
        autoComplete="off"
        placeholder="Song or artist"
        onChange={(e) => setQ(e.target.value)}
      />
      {error ? (
        <PaneState loading={false} error={error} retry={() => setAttempt((a) => a + 1)} empty="" />
      ) : results === null ? (
        loading && <p className="small muted pane-note">Searching…</p>
      ) : results.length === 0 ? (
        <p className="small muted pane-note">{loading ? 'Searching…' : `Nothing on Spotify for “${q.trim()}”.`}</p>
      ) : (
        <TrackList tracks={results} busy={busy} onPlay={(t) => onPlay(t, { kind: 'search' })} onQueue={onQueue} />
      )}
    </section>
  )
}

const DEVICE_ICONS: Record<string, typeof Speaker> = { smartphone: Smartphone, computer: Laptop, speaker: Speaker }

function DeviceList({ run, busy, onPicked }: { run: Run; busy: boolean; onPicked: () => void }) {
  const [devices, setDevices] = useState<Device[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const here = webDeviceId()

  const load = useCallback(async () => {
    setError(null)
    try {
      setDevices((await api.devices()).devices)
    } catch (e) {
      setError(e)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const pick = async (fn: () => Promise<{ me: Me }>, name: string) => {
    const ok = await run(fn, () => `Playing on ${name}`)
    if (ok) onPicked()
  }

  const others = (devices ?? []).filter((d) => d.id !== here)
  const thisActive = !!here && !!devices?.some((d) => d.id === here && d.active)

  return (
    <div className="stack">
      <ul className="device-list">
        {webPlayerSupported() && (
          <li>
            <button
              type="button"
              className={`device${thisActive ? ' device-on' : ''}`}
              disabled={busy}
              onClick={() => pick(async () => api.transfer(await startWebPlayer()), 'this browser')}
            >
              <AppWindow size={22} aria-hidden="true" />
              <span className="trk-text">
                <span className="trk-title">This browser</span>
                <span className="trk-artist">{thisActive ? 'Playing here' : 'Play through this computer’s speakers'}</span>
              </span>
            </button>
          </li>
        )}
        {others.map((d) => {
          const Icon = DEVICE_ICONS[d.type] ?? MonitorSpeaker
          return (
            <li key={d.id}>
              <button type="button" className={`device${d.active ? ' device-on' : ''}`} disabled={busy} onClick={() => pick(() => api.transfer(d.id), d.name)}>
                <Icon size={22} aria-hidden="true" />
                <span className="trk-text">
                  <span className="trk-title">{d.web ? 'Hearby in another tab' : d.name}</span>
                  <span className="trk-artist">{d.active ? 'Playing now' : d.type ? d.type[0].toUpperCase() + d.type.slice(1) : 'Speaker'}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {error ? (
        <PaneState loading={false} error={error} retry={load} empty="" />
      ) : devices === null ? (
        <div className="skeleton" style={{ height: 120 }} aria-label="Loading" />
      ) : (
        others.length === 0 && <p className="small muted">Open Spotify on your phone, computer or speaker and it shows up here.</p>
      )}
      <button type="button" className="btn btn-small btn-quiet" style={{ width: 'fit-content' }} onClick={load}>
        <RefreshCw size={16} aria-hidden="true" /> Refresh
      </button>
    </div>
  )
}
