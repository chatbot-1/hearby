import { MapPin, RefreshCw, Users } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Art, Avatar, Empty, Eq } from '../components/bits'
import { errorText, useToast } from '../components/Toasts'
import { api, cached } from '../lib/api'
import type { NearbyRoom } from '../lib/types'
import { currentCell, formatLeft, parseDate, useNow, usePolling } from '../lib/util'

const DURATIONS = [
  { hours: 2, label: '2 hours' },
  { hours: 4, label: '4 hours' },
  { hours: 6, label: '6 hours' },
  { hours: 12, label: '12 hours' },
]

const LIST_KEY = 'hearby.listRooms'
const ROOMS_INSTEAD = 'to see rooms near you, or join with a code'

/** Your rough area for finding rooms. Looks it up straight away if you asked to find a room or already allowed location. */
function useNearbyCell(asked: boolean) {
  const [cell, setCell] = useState<string | null>(null)
  const [locating, setLocating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const locate = useCallback(async () => {
    setLocating(true)
    setError(null)
    try {
      setCell(await currentCell(ROOMS_INSTEAD))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLocating(false)
    }
  }, [])

  useEffect(() => {
    let gone = false
    if (asked) {
      void locate()
      return
    }
    navigator.permissions
      ?.query({ name: 'geolocation' as PermissionName })
      .then((p) => {
        if (!gone && p.state === 'granted') void locate()
      })
      .catch(() => {})
    return () => {
      gone = true
    }
  }, [asked, locate])

  return { cell, locating, error, locate }
}

export function Rooms() {
  const navigate = useNavigate()
  const toast = useToast()
  const [params] = useSearchParams()
  const now = useNow(30000)
  const nameRef = useRef<HTMLInputElement>(null)
  const nearRef = useRef<HTMLElement>(null)
  const [name, setName] = useState('')
  const [hours, setHours] = useState(4)
  const [listed, setListed] = useState(() => localStorage.getItem(LIST_KEY) !== 'off')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const { data } = usePolling(() => api.rooms(), 15000, 'rooms-page', cached.rooms)
  const find = !!params.get('find')
  const near = useNearbyCell(find)

  useEffect(() => {
    if (params.get('new')) nameRef.current?.focus()
    if (params.get('find')) nearRef.current?.scrollIntoView({ block: 'start' })
  }, [params])

  const toggleListed = () => {
    setListed((on) => {
      localStorage.setItem(LIST_KEY, on ? 'off' : 'on')
      return !on
    })
  }

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      let cell: string | null = null
      if (listed) {
        try {
          cell = near.cell ?? (await currentCell('to let people nearby find your room'))
        } catch (err) {
          toast(`${(err as Error).message} Your room still works with its code.`, 'error')
        }
      }
      const { room } = await api.createRoom(name.trim(), hours, cell)
      toast(cell ? `Started ${room.name}. People nearby can find it.` : `Started ${room.name}`)
      navigate(`/r/${room.code}`)
    } catch (err) {
      toast(errorText(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  const rooms = data?.rooms ?? []

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title">Rooms</h1>
      </header>

      {rooms.length > 0 && (
        <section className="stack" aria-labelledby="active-title">
          <h2 id="active-title" className="section-title">
            Your rooms
          </h2>
          <div className="room-list">
            {rooms.map((r) => (
              <Link key={r.code} to={`/r/${r.code}`} className="room-link">
                <span className="live-dot" aria-hidden="true" />
                <span className="room-link-name">{r.name}</span>
                <span className="small muted">
                  {r.isHost ? 'Hosting' : r.hostName}, ends in {formatLeft((parseDate(r.expiresAt) ?? now) - now)}
                </span>
                <span className="room-link-count" aria-label={`${r.memberCount} in the room`}>
                  {r.memberCount}
                  <Users aria-hidden="true" />
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="stack near" aria-labelledby="near-title" ref={nearRef}>
        <h2 id="near-title" className="section-title">
          Near you
        </h2>
        <NearbyList cell={near.cell} locating={near.locating} error={near.error} onLocate={near.locate} />
      </section>

      <div className="rooms-grid">
        <form className="panel stack-l inverted start-panel" onSubmit={create} aria-labelledby="start-title">
          <h2 id="start-title" className="panel-title">
            Start a room
          </h2>
          <div className="field">
            <label htmlFor="room-name">Room name</label>
            <input
              id="room-name"
              ref={nameRef}
              className="input"
              value={name}
              maxLength={60}
              placeholder="e.g. Rooftop, Friday night"
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="field">
            <span className="field-label" id="dur-label">
              Ends after
            </span>
            <div className="seg" role="group" aria-labelledby="dur-label">
              {DURATIONS.map((d) => (
                <button key={d.hours} type="button" aria-pressed={hours === d.hours} onClick={() => setHours(d.hours)}>
                  {d.label}
                </button>
              ))}
            </div>
          </div>
          <div className="listing-row">
            <span className="listing-text">
              <span id="listed-label" className="listing-title">
                People nearby can find it
              </span>
              <span className="small muted">{listed ? 'Shows in Near you for people around you.' : 'Code only: share it or the QR.'}</span>
            </span>
            <button type="button" role="switch" className="switch" aria-checked={listed} aria-labelledby="listed-label" onClick={toggleListed} />
          </div>
          <button type="submit" className="btn btn-primary btn-big" disabled={busy || name.trim().length < 2}>
            Start room
          </button>
          <p className="small muted">Guests see the song you’re playing.</p>
        </form>

        <form
          className="panel-flat stack-l"
          aria-labelledby="join-title"
          onSubmit={(e) => {
            e.preventDefault()
            if (code.length === 6) navigate(`/r/${code}`)
          }}
        >
          <h2 id="join-title" className="panel-title">
            Join with a code
          </h2>
          <div className="field">
            <label htmlFor="room-code">Room code</label>
            <input
              id="room-code"
              className="input input-code"
              value={code}
              maxLength={6}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="ABC123"
              onChange={(e) => setCode(e.target.value.replace(/[^a-z0-9]/gi, '').toUpperCase())}
            />
            <span className="field-hint">Or scan the host’s QR with your camera.</span>
          </div>
          <button type="submit" className="btn btn-big" disabled={code.length !== 6}>
            Join room
          </button>
        </form>
      </div>
    </div>
  )
}

function NearbyList({ cell, locating, error, onLocate }: { cell: string | null; locating: boolean; error: string | null; onLocate: () => void }) {
  const navigate = useNavigate()
  const toast = useToast()
  const [joining, setJoining] = useState<string | null>(null)
  const nearby = usePolling(cell ? () => api.nearbyRooms(cell) : null, 20000, `nearby:${cell}`)

  if (!cell) {
    if (locating) return <NearbySkeleton />
    return (
      <div className="near-ask">
        <MapPin aria-hidden="true" />
        <div className="near-ask-text">
          <p className="near-ask-title">See open rooms around you</p>
          <p className="small muted">{error ?? 'Uses your rough area, about a kilometre. Never your exact spot.'}</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={onLocate}>
          {error ? <RefreshCw size={18} aria-hidden="true" /> : <MapPin size={18} aria-hidden="true" />}
          {error ? 'Try again' : 'Look nearby'}
        </button>
      </div>
    )
  }
  if (nearby.loading && !nearby.data) return <NearbySkeleton />
  if (nearby.error && !nearby.data) {
    return (
      <div className="near-ask">
        <div className="near-ask-text">
          <p className="small muted">{errorText(nearby.error)}</p>
        </div>
        <button type="button" className="btn" onClick={() => void nearby.reload()}>
          <RefreshCw size={18} aria-hidden="true" /> Try again
        </button>
      </div>
    )
  }
  const rooms = nearby.data?.rooms ?? []
  if (rooms.length === 0) {
    return <Empty title="No open rooms nearby">Start one below and let people around you find it.</Empty>
  }

  const join = async (r: NearbyRoom) => {
    setJoining(r.code)
    try {
      await api.joinRoom(r.code)
      navigate(`/r/${r.code}`)
    } catch (e) {
      toast(errorText(e), 'error')
      void nearby.reload()
      setJoining(null)
    }
  }

  return (
    <ul className="near-list">
      {rooms.map((r) => (
        <li key={r.code} className="near-room">
          <Art
            track={r.nowPlaying ? { art: r.nowPlaying.art, album: r.nowPlaying.title, title: r.nowPlaying.title } : null}
            className="near-art"
            label={r.name}
          />
          <div className="near-text">
            <span className="near-name">{r.name}</span>
            {r.nowPlaying ? (
              <span className="near-song">
                <Eq playing={r.nowPlaying.playing} />
                <span className="near-song-text">
                  {r.nowPlaying.title} · {r.nowPlaying.artist}
                </span>
              </span>
            ) : (
              <span className="near-song muted">Nothing playing yet</span>
            )}
            <span className="near-meta small muted">
              <Avatar id={r.host.id} name={r.host.name} photo={r.host.photo} size={20} />
              <span>
                {r.hostName} · {r.memberCount} inside · {r.zone === 'here' ? 'Right here' : 'Close by'}
              </span>
            </span>
          </div>
          <button
            type="button"
            className="btn btn-primary near-join"
            disabled={joining !== null}
            onClick={() => join(r)}
            aria-label={`Join ${r.name}`}
          >
            {joining === r.code ? 'Joining…' : 'Join'}
          </button>
        </li>
      ))}
    </ul>
  )
}

function NearbySkeleton() {
  return (
    <div className="near-list" aria-label="Looking for rooms near you">
      {[0, 1].map((i) => (
        <div key={i} className="skeleton" style={{ height: 96, borderRadius: 'var(--r-panel)' }} />
      ))}
    </div>
  )
}
