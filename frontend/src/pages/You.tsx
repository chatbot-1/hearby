import { AudioLines, CircleUserRound, EyeOff, Music2, Radio, RefreshCw, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Avatar, Eq } from '../components/bits'
import { Confirm } from '../components/Sheet'
import { TasteEditor } from '../components/TasteEditor'
import { errorText, useToast } from '../components/Toasts'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { BlockedPerson, Me } from '../lib/types'
import { timeAgo } from '../lib/util'

export function You() {
  const { me, setMe, signOut, config } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const [name, setName] = useState(me?.name ?? '')
  const [tagline, setTagline] = useState(me?.tagline ?? '')
  const [artists, setArtists] = useState<string[]>(me?.taste.artists ?? [])
  const [genres, setGenres] = useState<string[]>(me?.taste.genres ?? [])
  const [hideDraft, setHideDraft] = useState('')
  const [blocks, setBlocks] = useState<BlockedPerson[]>([])
  const [confirm, setConfirm] = useState<null | 'delete' | 'spotify' | 'lastfm'>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api
      .blocks()
      .then((r) => setBlocks(r.blocks))
      .catch(() => undefined)
  }, [])

  if (!me) return null
  const synced = me.sources.spotify.connected || me.sources.lastfm.connected

  const run = async (fn: () => Promise<{ me: Me }>, done?: string) => {
    setBusy(true)
    try {
      const { me: next } = await fn()
      setMe(next)
      if (done) toast(done)
      return next
    } catch (e) {
      toast(errorText(e), 'error')
      return null
    } finally {
      setBusy(false)
    }
  }

  const link = async (provider: 'spotify' | 'lastfm') => {
    try {
      const { url } = await api.oauthStart(provider, 'link')
      window.location.assign(url)
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }

  const profileDirty = name.trim() !== me.name || tagline.trim() !== me.tagline
  const tasteDirty = artists.join('|') !== me.taste.artists.join('|') || genres.join('|') !== me.taste.genres.join('|')

  return (
    <div className="page you">
      <div className="you-layout">
        <aside className="you-aside">
          <p className="you-aside-label">How others see you</p>
          <MyCard me={me} />
          <div className="mode-tiles">
            <button
              type="button"
              role="switch"
              aria-checked={me.shareMode === 'live'}
              className="mode-tile"
              disabled={busy || me.privateSession}
              onClick={() => run(() => api.updateMe({ shareMode: me.shareMode === 'live' ? 'vibe' : 'live' }))}
            >
              <AudioLines size={24} aria-hidden="true" />
              <span className="mode-tile-label">Live track</span>
              <span className="mode-tile-state">{me.shareMode === 'live' ? 'On' : 'Off, vibe only'}</span>
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={me.privateSession}
              className="mode-tile"
              disabled={busy}
              onClick={() => run(() => api.updateMe({ privateSession: !me.privateSession }), me.privateSession ? 'Private session off' : 'Private session on')}
            >
              <EyeOff size={24} aria-hidden="true" />
              <span className="mode-tile-label">Private session</span>
              <span className="mode-tile-state">{me.privateSession ? 'On, music hidden' : 'Off'}</span>
            </button>
            {me.photo && (
              <button
                type="button"
                role="switch"
                aria-checked={me.showPhoto}
                className="mode-tile mode-tile-wide"
                disabled={busy}
                onClick={() => run(() => api.updateMe({ showPhoto: !me.showPhoto }))}
              >
                <CircleUserRound size={24} aria-hidden="true" />
                <span className="mode-tile-label">Spotify photo</span>
                <span className="mode-tile-state">{me.showPhoto ? 'Rooms and connections. Never the radar.' : 'Off, pattern for everyone'}</span>
              </button>
            )}
          </div>
        </aside>

        <div className="you-main">
          <section className="settings-block" aria-labelledby="profile-title">
            <h2 id="profile-title" className="section-title">
              Profile
            </h2>
            <form
              className="profile-form"
              onSubmit={(e) => {
                e.preventDefault()
                void run(() => api.updateMe({ name: name.trim(), tagline: tagline.trim() }), 'Profile saved')
              }}
            >
              <div className="field">
                <label htmlFor="p-name">Name</label>
                <input id="p-name" className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="p-tag">One line about you</label>
                <input
                  id="p-tag"
                  className="input"
                  value={tagline}
                  maxLength={80}
                  placeholder="e.g. Vinyl on weekends"
                  onChange={(e) => setTagline(e.target.value)}
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy || !profileDirty || name.trim().length < 2}>
                Save
              </button>
            </form>
          </section>

          <section className="settings-block" aria-labelledby="music-title">
            <h2 id="music-title" className="section-title">
              Music accounts
            </h2>
            <div className="source-tiles">
              <SourceTile
                icon={<Music2 size={26} aria-hidden="true" />}
                name="Spotify"
                status={
                  me.sources.spotify.connected
                    ? me.sources.spotify.needsReauth
                      ? 'Signed out. Connect again.'
                      : me.sources.spotify.name ?? 'Connected'
                    : config.spotify
                      ? 'Live track, top artists, queue requests'
                      : 'Not set up on this server yet'
                }
                connected={me.sources.spotify.connected && !me.sources.spotify.needsReauth}
                available={config.spotify}
                onConnect={() => link('spotify')}
                onDisconnect={() => setConfirm('spotify')}
              />
              <SourceTile
                icon={<Radio size={26} aria-hidden="true" />}
                name="Last.fm"
                status={
                  me.sources.lastfm.connected
                    ? me.sources.lastfm.name ?? 'Connected'
                    : config.lastfm
                      ? 'Any player that scrobbles'
                      : 'Not set up on this server yet'
                }
                connected={me.sources.lastfm.connected}
                available={config.lastfm}
                onConnect={() => link('lastfm')}
                onDisconnect={() => setConfirm('lastfm')}
              />
            </div>
          </section>

          <section className="settings-block" aria-labelledby="taste-title">
            <div className="row-between">
              <h2 id="taste-title" className="section-title">
                Your taste
              </h2>
              {synced && (
                <button type="button" className="btn btn-small" disabled={busy} onClick={() => run(() => api.sync(), 'Taste updated')}>
                  <RefreshCw size={16} /> Sync now
                </button>
              )}
            </div>
            {synced ? (
              <div className="stack">
                <p className="small muted">
                  From {me.taste.source === 'spotify' ? 'Spotify' : 'Last.fm'}
                  {me.taste.updatedAt ? `, updated ${timeAgo(me.taste.updatedAt)}` : ''}
                </p>
                <div className="chips">
                  {me.taste.artists.map((a) => (
                    <span key={a} className="chip">
                      {a}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="stack-l">
                <TasteEditor
                  artists={artists}
                  genres={genres}
                  onChange={(a, g) => {
                    setArtists(a)
                    setGenres(g)
                  }}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: 'fit-content' }}
                  disabled={busy || !tasteDirty || artists.length < 3}
                  onClick={() => run(() => api.setTaste(artists, genres), 'Taste saved')}
                >
                  Save taste
                </button>
              </div>
            )}
          </section>

          <section className="settings-block" aria-labelledby="hidden-title">
            <h2 id="hidden-title" className="section-title">
              Never show
            </h2>
            <form
              className="row"
              onSubmit={async (e) => {
                e.preventDefault()
                const v = hideDraft.trim()
                if (!v) return
                const ok = await run(() => api.hide('artist', v), `${v} is hidden`)
                if (ok) setHideDraft('')
              }}
            >
              <label htmlFor="hide-input" className="visually-hidden">
                Artist to hide
              </label>
              <input id="hide-input" className="input" value={hideDraft} maxLength={80} placeholder="Artist name" onChange={(e) => setHideDraft(e.target.value)} />
              <button type="submit" className="btn" disabled={!hideDraft.trim() || busy}>
                Hide artist
              </button>
            </form>
            {(me.hidden.artists.length + me.hidden.tracks.length > 0 || (me.nowPlaying && !me.nowPlaying.hidden)) && (
              <div className="chips">
                {me.hidden.artists.map((a) => (
                  <button key={`a-${a}`} type="button" className="chip chip-on" onClick={() => run(() => api.unhide('artist', a), `${a} is visible again`)} aria-label={`Unhide ${a}`}>
                    {a} <X aria-hidden="true" />
                  </button>
                ))}
                {me.hidden.tracks.map((t) => (
                  <button key={`t-${t}`} type="button" className="chip chip-on" onClick={() => run(() => api.unhide('track', t), 'Track is visible again')} aria-label={`Unhide ${t}`}>
                    {t} <X aria-hidden="true" />
                  </button>
                ))}
                {me.nowPlaying && !me.nowPlaying.hidden && (
                  <button
                    type="button"
                    className="chip"
                    onClick={() => run(() => api.hide('track', `${me.nowPlaying!.title} — ${me.nowPlaying!.artist}`), 'Track hidden')}
                  >
                    <EyeOff aria-hidden="true" /> Hide “{me.nowPlaying.title}”
                  </button>
                )}
              </div>
            )}
          </section>

          <section className="settings-block" aria-labelledby="blocked-title">
            <h2 id="blocked-title" className="section-title">
              Blocked
            </h2>
            {blocks.length === 0 ? (
              <p className="small muted">Nobody.</p>
            ) : (
              <ul className="blocked-list">
                {blocks.map((b) => (
                  <li key={b.id} className="row-between">
                    <span>{b.name}</span>
                    <button
                      type="button"
                      className="btn btn-small btn-quiet"
                      onClick={async () => {
                        try {
                          await api.unblock(b.id)
                          setBlocks((list) => list.filter((x) => x.id !== b.id))
                          toast(`Unblocked ${b.name}`)
                        } catch (e) {
                          toast(errorText(e), 'error')
                        }
                      }}
                    >
                      Unblock
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="settings-block" aria-labelledby="account-title">
            <h2 id="account-title" className="section-title">
              Account
            </h2>
            {!synced && <p className="small muted">Signed in on this browser only. Connect Spotify or Last.fm to sign in anywhere.</p>}
            <div className="row wrap">
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  navigate('/', { replace: true })
                  await signOut()
                }}
              >
                Sign out
              </button>
              <button type="button" className="btn btn-danger" onClick={() => setConfirm('delete')}>
                Delete account
              </button>
            </div>
          </section>
        </div>
      </div>

      <Confirm
        open={confirm === 'delete'}
        title="Delete your Hearby account?"
        body="Your profile, taste, rooms, connections and messages are deleted now. This can’t be undone."
        confirmLabel="Delete account"
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          setBusy(true)
          try {
            await api.deleteMe()
            setConfirm(null)
            navigate('/', { replace: true })
            await signOut()
          } catch (e) {
            toast(errorText(e), 'error')
          } finally {
            setBusy(false)
          }
        }}
      />
      <Confirm
        open={confirm === 'spotify' || confirm === 'lastfm'}
        title={`Disconnect ${confirm === 'spotify' ? 'Spotify' : 'Last.fm'}?`}
        body="Hearby deletes the tokens and the taste data it pulled from this account straight away."
        confirmLabel="Disconnect"
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          const provider = confirm as 'spotify' | 'lastfm'
          const next = await run(() => api.disconnect(provider), `${provider === 'spotify' ? 'Spotify' : 'Last.fm'} disconnected`)
          if (next) {
            setArtists(next.taste.artists)
            setGenres(next.taste.genres)
          }
          setConfirm(null)
        }}
      />
    </div>
  )
}

/** Live preview of your card, exactly as other people get it. */
function MyCard({ me }: { me: Me }) {
  const np = me.nowPlaying
  const showTrack = !me.privateSession && me.shareMode === 'live' && np && !np.hidden
  const hidden = new Set(me.hidden.artists.map((a) => a.toLowerCase()))
  const artists = me.taste.artists.filter((a) => !hidden.has(a.toLowerCase())).slice(0, 6)
  return (
    <div className="mycard inverted">
      <Avatar id={me.id} name={me.name} size={96} photo={me.showPhoto ? me.photo : null} />
      <div className="stack" style={{ gap: 4 }}>
        <h1 className="mycard-name">{me.name}</h1>
        {me.tagline && <p className="mycard-tag">{me.tagline}</p>}
      </div>
      {me.privateSession ? (
        <div className="mycard-state">
          <EyeOff size={20} aria-hidden="true" /> Private session
        </div>
      ) : showTrack ? (
        <div className="mycard-track">
          <Eq playing={np.playing} />
          <span className="truncate">
            <strong>{np.title}</strong> {np.artist}
          </span>
        </div>
      ) : artists.length > 0 ? (
        <div className="chips">
          {artists.map((a) => (
            <span key={a} className="chip">
              {a}
            </span>
          ))}
        </div>
      ) : (
        <div className="mycard-state">Add artists so people can match with you</div>
      )}
    </div>
  )
}

function SourceTile({
  icon,
  name,
  status,
  connected,
  available,
  onConnect,
  onDisconnect,
}: {
  icon: React.ReactNode
  name: string
  status: string
  connected: boolean
  available: boolean
  onConnect: () => void
  onDisconnect: () => void
}) {
  return (
    <div className={`source-tile${connected ? ' source-on' : ''}`}>
      <div className="row-between">
        {icon}
        {connected && <span className="live-dot" aria-label="Connected" />}
      </div>
      <div className="stack" style={{ gap: 2 }}>
        <strong className="source-name">{name}</strong>
        <span className="small muted truncate">{status}</span>
      </div>
      {connected ? (
        <button type="button" className="btn btn-small" onClick={onDisconnect}>
          Disconnect
        </button>
      ) : (
        <button type="button" className="btn btn-small btn-primary" disabled={!available} onClick={onConnect}>
          Connect
        </button>
      )}
    </div>
  )
}
