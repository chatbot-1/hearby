import { Check, Copy, LogOut, MapPin, Power } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Art, Avatar, cssVar, Empty, Eq, preloadArt } from '../components/bits'
import { PersonTile } from '../components/PersonTile'
import { usePersonSheet } from '../components/PersonSheet'
import { PlayerBar, SongProgress } from '../components/Player'
import { RoomRequests } from '../components/RoomRequests'
import { Confirm } from '../components/Sheet'
import { errorText, useToast } from '../components/Toasts'
import { api, ApiError } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { Room as RoomT } from '../lib/types'
import { currentCell, formatLeft, parseDate, timeAgo, useNow, usePolling } from '../lib/util'
import '../styles/room.css'

export function Room() {
  const { code = '' } = useParams()
  const upper = code.toUpperCase()
  const { data, error, loading, reload, setData } = usePolling(
    async () => {
      try {
        const { room } = await api.room(upper)
        return { kind: 'member' as const, room }
      } catch (e) {
        if (e instanceof ApiError && e.code === 'not_member') {
          const { room } = await api.roomPreview(upper)
          return { kind: 'preview' as const, room }
        }
        throw e
      }
    },
    4000,
    upper,
  )

  if (loading && !data) {
    return (
      <div className="page">
        <div className="skeleton" style={{ height: 120 }} />
        <div className="skeleton" style={{ height: 320 }} />
      </div>
    )
  }

  if (error && !data) {
    const notFound = error instanceof ApiError && error.status === 404
    return (
      <div className="page">
        <Empty
          title={notFound ? `No room called ${upper}` : 'Couldn’t open this room'}
          action={
            <Link to="/rooms" className="btn btn-primary">
              Back to rooms
            </Link>
          }
        >
          {notFound ? 'Check the code with the host. Codes stop working when a room ends.' : errorText(error)}
        </Empty>
      </div>
    )
  }

  if (!data) return null

  if (data.kind === 'preview') {
    const p = data.room
    if (!p.active) {
      return (
        <div className="page">
          <Empty
            title={`${p.name} has ended`}
            action={
              <Link to="/rooms?new=1" className="btn btn-primary">
                Start your own room
              </Link>
            }
          >
            Rooms disappear when the host ends them or their time runs out.
          </Empty>
        </div>
      )
    }
    return <JoinGate preview={p} onJoined={(room) => setData({ kind: 'member', room })} />
  }

  return <RoomView room={data.room} reload={reload} />
}

function JoinGate({
  preview,
  onJoined,
}: {
  preview: { code: string; name: string; hostName: string; memberCount: number; expiresAt: string }
  onJoined: (room: RoomT) => void
}) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const now = useNow(30000)

  return (
    <div className="page join-gate">
      <div className="join-gate-card">
        <p className="muted">{preview.hostName} invited you to</p>
        <h1 className="join-gate-title">{preview.name}</h1>
        <p className="muted">
          {preview.memberCount} {preview.memberCount === 1 ? 'person' : 'people'} inside. Ends in{' '}
          {formatLeft((parseDate(preview.expiresAt) ?? now) - now)}.
        </p>
        <p className="small">Everyone inside sees your name and music until you leave.</p>
        <button
          type="button"
          className="btn btn-primary btn-big"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              const { room } = await api.joinRoom(preview.code)
              onJoined(room)
              toast(`You’re in ${room.name}`)
            } catch (e) {
              toast(errorText(e), 'error')
            } finally {
              setBusy(false)
            }
          }}
        >
          Join room
        </button>
      </div>
    </div>
  )
}

function RoomView({ room, reload }: { room: RoomT; reload: () => Promise<void> }) {
  const { me } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const openPerson = usePersonSheet()
  const now = useNow(1000)
  const [confirm, setConfirm] = useState<'end' | 'leave' | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [listing, setListing] = useState(false)
  const nextArt = room.nextArt?.join(' ') ?? ''

  // Fetch the host's next covers ahead, so when they skip, the record changes with the title.
  useEffect(() => {
    if (nextArt) preloadArt(nextArt.split(' '))
  }, [nextArt])

  // Host: let people nearby find the room in their Near you list (at your area now), or go back to code only.
  const toggleListing = async () => {
    setListing(true)
    try {
      const cell = room.listed ? null : await currentCell('to let people nearby find your room')
      const { room: next } = await api.setRoomListing(room.code, cell)
      await reload()
      toast(next.listed ? 'People nearby can find this room' : 'Code only now')
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setListing(false)
    }
  }

  const joinUrl = `${window.location.origin}/r/${room.code}`
  const left = (parseDate(room.expiresAt) ?? now) - now
  const host = room.host
  const np = host.nowPlaying
  const others = room.members.filter((m) => m.id !== me?.id && m.id !== host.id)

  if (!room.active) {
    return (
      <div className="page">
        <Empty
          title={`${room.name} has ended`}
          action={
            <Link to="/rooms" className="btn btn-primary">
              Back to rooms
            </Link>
          }
        >
          {room.isHost ? 'You ended this room.' : 'The host ended this room or its time ran out.'} Connections you made stay in People.
        </Empty>
      </div>
    )
  }

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    try {
      await fn()
      if (done) toast(done)
      await reload()
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page room">
      <section className="room-top">
        <div className="room-heading">
          <h1 className="room-name">{room.name}</h1>
          <div className="room-meta">
            <span className="row" style={{ gap: 'var(--s2)' }}>
              <span className="live-dot" aria-hidden="true" /> Live
            </span>
            <span>{room.isHost ? 'You’re hosting' : `Hosted by ${host.name}`}</span>
            <span className="numeric">Ends in {formatLeft(left)}</span>
            <span>
              {room.memberCount} {room.memberCount === 1 ? 'person' : 'people'}
            </span>
          </div>
        </div>
        <div className="room-controls row wrap">
          {room.isHost && (
            <button
              type="button"
              className="btn btn-small"
              aria-pressed={!!room.listed}
              disabled={listing}
              onClick={toggleListing}
              title={room.listed ? 'People nearby see this room. Tap to make it code only.' : 'Let people nearby find this room'}
            >
              <MapPin size={16} /> {room.listed ? 'Listed nearby' : 'List nearby'}
            </button>
          )}
          {room.isHost ? (
            <button type="button" className="btn btn-small" onClick={() => setConfirm('end')}>
              <Power size={16} /> End room
            </button>
          ) : (
            <button type="button" className="btn btn-small btn-quiet" onClick={() => setConfirm('leave')}>
              <LogOut size={16} /> Leave room
            </button>
          )}
        </div>
      </section>

      <div className="room-stage">
        <section className="host-deck" aria-label={`${host.name} is playing`}>
          <div className="vinyl-wrap">
            <div className={`vinyl${np?.playing ? ' spinning' : ''}`} aria-hidden="true">
              <Art track={np} className="vinyl-label" label={host.name} eager />
            </div>
          </div>
          <div className="host-deck-info">
            <button type="button" className="host-chip" onClick={() => !room.isHost && openPerson(host, { context: `room:${room.code}`, onChange: reload })}>
              <Avatar id={host.id} name={host.name} size={28} photo={host.photo} />
              <span>{room.isHost ? 'You’re playing' : `${host.name} is playing`}</span>
            </button>
            {np ? (
              <>
                <h2 className="deck-title">{np.title}</h2>
                <p className="deck-artist">
                  <Eq playing={np.playing} /> {np.artist}
                </p>
                {!np.playing && <p className="small muted">{room.isHost ? 'Paused' : `Paused, last update ${timeAgo(np.updatedAt)}`}</p>}
              </>
            ) : (
              <>
                <h2 className="deck-title deck-title-quiet">Between songs.</h2>
                <p className="muted">
                  {room.isHost
                    ? room.hostCanQueue
                      ? 'Press play, or pick a song from Your music.'
                      : 'Play something and it shows here.'
                    : `${host.name} isn’t sharing a track.`}
                </p>
              </>
            )}
            {room.isHost && room.hostCanQueue ? (
              <PlayerBar track={np} onChanged={reload} />
            ) : (
              np?.durationMs ? <SongProgress track={np} /> : null
            )}
          </div>
        </section>

        <aside className="ticket" aria-label="Invite people">
          <div className="ticket-qr">
            <QRCodeSVG value={joinUrl} size={176} bgColor={cssVar('--ink', '#1ed760')} fgColor={cssVar('--ground', '#121212')} level="M" marginSize={0} title={`QR code to join ${room.name}`} />
          </div>
          <div className="ticket-code">
            <span className="small muted">Room code</span>
            <span className="ticket-code-value">{room.code}</span>
          </div>
          <button
            type="button"
            className="btn btn-small"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(joinUrl)
                setCopied(true)
                toast('Invite link copied')
                window.setTimeout(() => setCopied(false), 2000)
              } catch {
                toast('Copy didn’t work here. Share the code instead.', 'error')
              }
            }}
          >
            {copied ? <Check size={16} /> : <Copy size={16} />} Copy invite link
          </button>
        </aside>
      </div>

      <div className="room-body">
        <section className="stack" aria-labelledby="crowd-title">
          <div className="row-between">
            <h2 id="crowd-title" className="section-title">
              In the room
            </h2>
            <span className="count-badge">{others.length}</span>
          </div>
          {others.length === 0 ? (
            <Empty title="Waiting for people to scan in">Show the QR code, or share the code.</Empty>
          ) : (
            <div className="pgrid">
              {[...others]
                .sort((a, b) => (b.match?.score ?? 0) - (a.match?.score ?? 0))
                .map((p, i) => (
                  <PersonTile
                    key={p.id}
                    person={p}
                    context={`room:${room.code}`}
                    onChange={reload}
                    featured={i === 0 && (p.match?.score ?? 0) > 0 && others.length > 2}
                    meta={p.match && p.match.sharedArtists.length > 0 ? `Both play ${p.match.sharedArtists.slice(0, 2).join(' and ')}` : undefined}
                  />
                ))}
            </div>
          )}
        </section>

        <RoomRequests room={room} reload={reload} />
      </div>

      <Confirm
        open={confirm === 'end'}
        title={`End ${room.name}?`}
        body="Everyone is removed and the code stops working. Connections people made stay."
        confirmLabel="End room"
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() =>
          act(async () => {
            await api.endRoom(room.code)
            setConfirm(null)
            navigate('/rooms')
          }, 'Room ended')
        }
      />
      <Confirm
        open={confirm === 'leave'}
        title={`Leave ${room.name}?`}
        body="People in the room stop seeing you. You can rejoin with the code while the room is live."
        confirmLabel="Leave room"
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() =>
          act(async () => {
            await api.leaveRoom(room.code)
            setConfirm(null)
            navigate('/rooms')
          }, `Left ${room.name}`)
        }
      />
    </div>
  )
}
