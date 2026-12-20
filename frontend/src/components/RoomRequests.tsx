import { AudioLines, ListPlus, Play, X } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { Room, SongRequest } from '../lib/types'
import { timeAgo } from '../lib/util'
import { Avatar, Eq } from './bits'
import { usePlayerAction } from './Player'
import { errorText, useToast } from './Toasts'
import '../styles/room.css'

const PLAYED_PREVIEW = 3

/** "Lover by Diljit Dosanjh" → title and artist, split on the last " by ". */
function splitSong(text: string): { title: string; artist: string | null } {
  const m = /^(.+)\s+by\s+(.+)$/i.exec(text.trim())
  if (!m || !m[1].trim() || !m[2].trim()) return { title: text.trim(), artist: null }
  return { title: m[1].trim(), artist: m[2].trim() }
}

export function RoomRequests({ room, reload }: { room: Room; reload: () => Promise<void> }) {
  const { me } = useAuth()
  const toast = useToast()
  const { run, busy: playerBusy } = usePlayerAction(reload)
  const [working, setWorking] = useState(false)
  const [text, setText] = useState('')
  const [allPlayed, setAllPlayed] = useState(false)
  const uid = useId()

  const busy = playerBusy || working
  const host = room.isHost
  const canPlay = host && room.hostCanQueue

  const live = room.requests.filter((r) => r.status !== 'dismissed')
  const playingNow = live.filter((r) => r.playing)
  const rest = live.filter((r) => !r.playing)
  // In the order Spotify will play them: first queued, first up
  const upNext = rest
    .filter((r) => r.status === 'queued')
    .sort((a, b) => (a.queuedAt ?? a.createdAt).localeCompare(b.queuedAt ?? b.createdAt))
  const requested = rest.filter((r) => r.status === 'open')
  const played = rest.filter((r) => r.status === 'played')
  const playedShown = allPlayed ? played : played.slice(0, PLAYED_PREVIEW)

  const send = async () => {
    const value = text.trim()
    if (!value) return
    setWorking(true)
    try {
      await api.requestSong(room.code, value)
      setText('')
      toast('Request sent to the host')
      await reload()
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setWorking(false)
    }
  }

  const dismiss = async (r: SongRequest) => {
    setWorking(true)
    try {
      await api.dismissRequest(room.code, r.id)
      await reload()
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setWorking(false)
    }
  }

  const playNow = (r: SongRequest) =>
    run(
      (d) => api.playRequest(room.code, r.id, d),
      (res) =>
        res.queued
          ? `${res.queued} is next in line, after the songs already in your queue`
          : `Playing ${res.playing ?? splitSong(r.text).title}`,
    )

  const queue = (r: SongRequest) =>
    run(
      (d) => api.queueRequest(room.code, r.id, d),
      (res) => (res.playing ? `Nothing was on, so ${res.playing} is playing now` : 'Added to your queue'),
    )

  const titleId = (r: SongRequest) => `${uid}-song-${r.id}`

  const row = (r: SongRequest, end: ReactNode) => {
    const { title, artist } = splitSong(r.text)
    const who = r.by.id === me?.id ? 'You' : r.by.name
    return (
      <li key={r.id} className={`req ${r.playing ? 'req-playing' : `req-${r.status}`}`}>
        <Avatar id={r.by.id} name={r.by.name} size={32} />
        <div className="req-text">
          <span className="req-title" id={titleId(r)}>
            {title}
          </span>
          <span className="req-meta">
            {artist && (
              <>
                <span className="req-artist">{artist}</span>
                <span aria-hidden="true"> · </span>
              </>
            )}
            {who}, {timeAgo(r.createdAt)}
          </span>
        </div>
        {end && <div className="req-end">{end}</div>}
      </li>
    )
  }

  const playButton = (r: SongRequest) => (
    <button type="button" className="btn btn-small" disabled={busy} aria-describedby={titleId(r)} onClick={() => playNow(r)}>
      <Play size={16} aria-hidden="true" /> Play now
    </button>
  )

  const upNextEnd = (r: SongRequest) =>
    canPlay ? playButton(r) : <span className="chip tiny req-status">Up next</span>

  const requestedEnd = (r: SongRequest) => {
    if (!host) return null
    return (
      <>
        {canPlay && playButton(r)}
        {canPlay && (
          <button type="button" className="btn btn-small btn-quiet" disabled={busy} aria-describedby={titleId(r)} onClick={() => queue(r)}>
            <ListPlus size={16} aria-hidden="true" /> Queue
          </button>
        )}
        <button
          type="button"
          className="btn btn-icon req-dismiss"
          aria-label="Dismiss"
          title="Dismiss"
          aria-describedby={titleId(r)}
          disabled={busy}
          onClick={() => dismiss(r)}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </>
    )
  }

  const playingEnd = () => (
    <span className="chip tiny req-status req-now">
      <Eq playing /> Playing
    </span>
  )

  const playedEnd = () =>
    host ? (
      <AudioLines size={16} className="req-played-icon" aria-hidden="true" />
    ) : (
      <span className="chip tiny req-status">
        <AudioLines size={12} aria-hidden="true" /> Played
      </span>
    )

  const group = (key: string, label: string, items: SongRequest[], children: ReactNode, after?: ReactNode) => {
    if (items.length === 0) return null
    const id = `${uid}-${key}`
    return (
      <div className="req-group">
        <h3 id={id} className="req-group-title">
          {label} <span className="req-count numeric">{items.length}</span>
        </h3>
        <ul id={`${id}-list`} className="req-list" aria-labelledby={id}>
          {children}
        </ul>
        {after}
      </div>
    )
  }

  return (
    <section className="requests" aria-labelledby={`${uid}-title`}>
      <div className="req-head">
        <h2 id={`${uid}-title`} className="section-title">
          Song requests
        </h2>
        {host && !room.hostCanQueue && <p className="small muted">Connect Spotify Premium in You to play requests.</p>}
        {canPlay && requested.length > 0 && (
          <p className="small muted">Play now plays it right away. Queue adds it to Up next. Your playlist carries on after.</p>
        )}
      </div>

      {!host && (
        <form
          className="req-form"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <label htmlFor={`${uid}-input`} className="visually-hidden">
            Song and artist
          </label>
          <input
            id={`${uid}-input`}
            className="input"
            value={text}
            maxLength={120}
            placeholder="Song and artist"
            autoComplete="off"
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={busy || !text.trim()}>
            Request
          </button>
        </form>
      )}

      {live.length === 0 ? (
        <p className="small muted">
          {host ? 'No requests yet. Guests can ask for songs here.' : 'No requests yet. Ask the host for a song.'}
        </p>
      ) : (
        <div className="req-groups">
          {group('now', 'Playing now', playingNow, playingNow.map((r) => row(r, playingEnd())))}
          {group('next', 'Up next', upNext, upNext.map((r) => row(r, upNextEnd(r))))}
          {group('open', 'Requested', requested, requested.map((r) => row(r, requestedEnd(r))))}
          {group(
            'played',
            'Played',
            played,
            playedShown.map((r) => row(r, playedEnd())),
            played.length > PLAYED_PREVIEW && (
              <button
                type="button"
                className="btn btn-small btn-quiet req-more"
                aria-expanded={allPlayed}
                aria-controls={`${uid}-played-list`}
                onClick={() => setAllPlayed((v) => !v)}
              >
                {allPlayed ? 'Show fewer' : `Show all ${played.length}`}
              </button>
            ),
          )}
        </div>
      )}
    </section>
  )
}
