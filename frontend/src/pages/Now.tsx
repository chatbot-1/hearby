import { AudioLines, Check, Disc3, EyeOff, KeyRound, Pencil, Radar as RadarIcon, Users } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Art, Eq, sourceName } from '../components/bits'
import { PersonTile } from '../components/PersonTile'
import { PlayerBar } from '../components/Player'
import { Sonar } from '../components/Sonar'
import { errorText, useToast } from '../components/Toasts'
import { api, cached } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { ShareMode } from '../lib/types'
import { formatLeft, greeting, parseDate, timeAgo, useNow, usePolling } from '../lib/util'

/** What people nearby see of your music: this song, or only the artists you play. Rooms you host show the song either way. */
function ShareSwitch() {
  const { me, setMe } = useAuth()
  const toast = useToast()
  const [want, setWant] = useState<ShareMode | null>(null)
  if (!me) return null
  const mode = want ?? me.shareMode
  const pick = async (next: ShareMode) => {
    if (next === mode) return
    setWant(next)
    try {
      const { me: saved } = await api.updateMe({ shareMode: next })
      setMe(saved)
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setWant(null)
    }
  }
  return (
    <div className="share-switch">
      <span className="small muted" id="share-switch-label">
        Others see
      </span>
      <div className="seg" role="group" aria-labelledby="share-switch-label">
        <button type="button" aria-pressed={mode === 'live'} onClick={() => pick('live')}>
          <AudioLines aria-hidden="true" /> This song
        </button>
        <button type="button" aria-pressed={mode === 'vibe'} onClick={() => pick('vibe')}>
          <Users aria-hidden="true" /> Artists only
        </button>
      </div>
    </div>
  )
}

export function Now() {
  const { me, setMe, stale } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const now = useNow(30000)
  const [code, setCode] = useState('')

  // Keep the now-playing fresh while this screen is open.
  usePolling(
    async () => {
      const { me: next } = await api.me()
      setMe(next)
      return next
    },
    5000,
    'now',
  )
  const { data: rooms } = usePolling(() => api.rooms(), 30000, 'rooms', cached.rooms)
  const { data: connects, reload: reloadConnects } = usePolling(() => api.connects(), 20000, 'connects', cached.connects)

  if (!me) return null
  const np = me.nowPlaying
  const until = parseDate(me.visibleUntil)
  const visible = until !== null && until > now
  const activeRooms = rooms?.rooms ?? []
  const canPlay = me.sources.spotify.connected && !me.sources.spotify.needsReauth

  return (
    <div className="page now">
      <header className="page-head">
        <p className="muted">{greeting()},</p>
        <h1 className="page-title">{me.name}.</h1>
      </header>

      <section className="np-stage" aria-label="Now playing">
        {me.privateSession ? (
          <div className="np-private">
            <EyeOff size={28} aria-hidden="true" />
            <div className="stack" style={{ gap: 'var(--s2)' }}>
              <strong className="np-private-title">Private session is on</strong>
              <Link to="/you" className="btn btn-small" style={{ width: 'fit-content' }}>
                Change in You
              </Link>
            </div>
          </div>
        ) : np ? (
          <>
            <Art track={np} className={`np-art${np.playing ? ' spinning' : ''}`} eager />
            <div className="np-info">
              <span className="row small muted">
                <Eq playing={np.playing} />
                {np.playing ? 'Playing now' : `Last played ${timeAgo(np.updatedAt)}`}
                <span className="faint">via {sourceName(np.source)}</span>
              </span>
              <h2 className="np-title">{np.title}</h2>
              <p className="np-artist">{np.artist}</p>
              {np.hidden ? (
                <p className="small chip" style={{ width: 'fit-content' }}>
                  <EyeOff aria-hidden="true" /> Hidden from others
                </p>
              ) : (
                <ShareSwitch />
              )}
              {np.source === 'manual' && (
                <button
                  type="button"
                  className="btn btn-small"
                  style={{ width: 'fit-content' }}
                  onClick={async () => {
                    try {
                      const { me: next } = await api.clearNowPlaying()
                      setMe(next)
                      toast('Stopped sharing this track')
                    } catch (e) {
                      toast(errorText(e), 'error')
                    }
                  }}
                >
                  Stop sharing this track
                </button>
              )}
              {canPlay && <PlayerBar track={np} />}
            </div>
          </>
        ) : stale ? (
          // Last visit's copy has no song in it: hold the space until the live one says what's on
          <>
            <div className="np-art skeleton" aria-hidden="true" />
            <div className="np-info" aria-hidden="true">
              <div className="skeleton" style={{ height: 14, width: 120 }} />
              <div className="skeleton" style={{ height: 34, width: '70%' }} />
              <div className="skeleton" style={{ height: 22, width: '40%' }} />
            </div>
          </>
        ) : (
          <NothingPlaying />
        )}
      </section>

      <section className="quick" aria-label="Quick actions">
        <button type="button" className="quick-card quick-room inverted" onClick={() => navigate('/rooms?new=1')}>
          <Disc3 aria-hidden="true" className="quick-big-icon" />
          <strong>Start a room</strong>
        </button>
        <form
          className="quick-card quick-join"
          onSubmit={(e) => {
            e.preventDefault()
            const c = code.trim().toUpperCase()
            if (c.length >= 4) navigate(`/r/${c}`)
          }}
        >
          <KeyRound aria-hidden="true" />
          <label htmlFor="quick-code">
            <strong>Join with a code</strong>
          </label>
          <div className="quick-join-row">
            <input
              id="quick-code"
              className="input input-code-s"
              value={code}
              maxLength={6}
              autoComplete="off"
              autoCapitalize="characters"
              placeholder="ABC123"
              onChange={(e) => setCode(e.target.value.replace(/[^a-z0-9]/gi, '').toUpperCase())}
            />
            <button type="submit" className="btn btn-primary" disabled={code.length < 6}>
              Join
            </button>
          </div>
        </form>
        <button type="button" className={`quick-card quick-radar${visible ? ' quick-on' : ''}`} onClick={() => navigate('/radar')}>
          <Sonar className="quick-sonar" rings={4} pulses={visible ? 2 : 1} period={3.5} sweep={visible} contain intensity={visible ? 0.9 : 0.5} />
          <RadarIcon aria-hidden="true" />
          <strong>{visible ? 'On the radar' : 'Radar'}</strong>
          <span className="quick-sub numeric">{visible ? `${formatLeft(until! - now)} left` : 'Off'}</span>
        </button>
      </section>

      {activeRooms.length > 0 && (
        <section className="stack" aria-labelledby="your-rooms">
          <h2 id="your-rooms" className="section-title">
            Your rooms
          </h2>
          <div className="room-list">
            {activeRooms.map((r) => (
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

      {connects && connects.incoming.length > 0 && (
        <section className="stack" aria-labelledby="waiting">
          <div className="row-between">
            <h2 id="waiting" className="section-title">
              Want to connect
            </h2>
            <span className="count-badge">{connects.incoming.length}</span>
          </div>
          <div className="pgrid">
            {connects.incoming.map((p) => (
              <PersonTile
                key={p.id}
                person={p}
                context="request"
                onChange={reloadConnects}
                actions={
                  <button
                    type="button"
                    className="btn btn-small btn-primary"
                    onClick={async () => {
                      try {
                        await api.accept(p.id)
                        toast(`Connected with ${p.name}`)
                        await reloadConnects()
                      } catch (e) {
                        toast(errorText(e), 'error')
                      }
                    }}
                  >
                    <Check size={16} /> Accept
                  </button>
                }
              />
            ))}
          </div>
        </section>
      )}

      {me.taste.artists.length === 0 && (
        <Link to="/you" className="nudge">
          <Pencil aria-hidden="true" />
          <span>
            <strong>Add a few artists</strong>
            <span className="small muted">Matching needs something to compare.</span>
          </span>
        </Link>
      )}
    </div>
  )
}

function NothingPlaying() {
  const { me, setMe } = useAuth()
  const toast = useToast()
  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  const [busy, setBusy] = useState(false)
  if (!me) return null
  const manual = !me.sources.spotify.connected && !me.sources.lastfm.connected

  if (!manual) {
    const canPlay = me.sources.spotify.connected && !me.sources.spotify.needsReauth
    return (
      <div className="np-empty">
        <Eq playing={false} />
        <h2 className="np-title">Nothing playing.</h2>
        <p className="muted">
          {canPlay ? 'Press play, or pick a song from Your music.' : 'Play something on a scrobbling app and it lands here.'}
        </p>
        {canPlay && <PlayerBar track={null} />}
      </div>
    )
  }

  return (
    <form
      className="np-empty"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          const { me: next } = await api.setNowPlaying(title.trim(), artist.trim())
          setMe(next)
          toast('Shared for the next 45 minutes')
        } catch (err) {
          toast(errorText(err), 'error')
        } finally {
          setBusy(false)
        }
      }}
    >
      <h2 className="np-title">What are you listening to?</h2>
      <p className="muted">Shows for 45 minutes.</p>
      <div className="np-form">
        <div className="field">
          <label htmlFor="np-title">Song</label>
          <input id="np-title" className="input" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="np-artist">Artist</label>
          <input id="np-artist" className="input" value={artist} maxLength={120} onChange={(e) => setArtist(e.target.value)} />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy || !title.trim() || !artist.trim()}>
          Share track
        </button>
      </div>
    </form>
  )
}
