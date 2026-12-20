import { Users } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Empty } from '../components/bits'
import { errorText, useToast } from '../components/Toasts'
import { api } from '../lib/api'
import { formatLeft, parseDate, useNow, usePolling } from '../lib/util'

const DURATIONS = [
  { hours: 2, label: '2 hours' },
  { hours: 4, label: '4 hours' },
  { hours: 6, label: '6 hours' },
  { hours: 12, label: '12 hours' },
]

export function Rooms() {
  const navigate = useNavigate()
  const toast = useToast()
  const [params] = useSearchParams()
  const now = useNow(30000)
  const nameRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [hours, setHours] = useState(4)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const { data, loading } = usePolling(() => api.rooms(), 15000, 'rooms-page')

  useEffect(() => {
    if (params.get('new')) nameRef.current?.focus()
  }, [params])

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      const { room } = await api.createRoom(name.trim(), hours)
      toast(`Started ${room.name}`)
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
            Join a room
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

      <section className="stack" aria-labelledby="active-title">
        <h2 id="active-title" className="section-title">
          Your active rooms
        </h2>
        {loading && !data ? (
          <div className="skeleton" style={{ height: 72 }} />
        ) : rooms.length === 0 ? (
          <Empty title="No rooms yet">Start one above, or join with a code from the host.</Empty>
        ) : (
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
        )}
      </section>
    </div>
  )
}
