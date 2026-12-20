import { Check, Hand, Radio, Music2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Logo } from '../components/bits'
import { Blips, SIDE_BLIPS } from '../components/Blips'
import { TasteEditor } from '../components/TasteEditor'
import { errorText, useToast } from '../components/Toasts'
import { api } from '../lib/api'
import { nextStore, useAuth } from '../lib/auth'
import type { Me, ShareMode } from '../lib/types'
import '../styles/onboarding.css'

type Step = 'you' | 'music' | 'taste' | 'sharing'
const STEPS: Step[] = ['you', 'music', 'taste', 'sharing']
// Signing up through Spotify or Last.fm fills in your taste, so those people skip the music and taste steps.
const QUICK_STEPS: Step[] = ['you', 'sharing']

const musicReady = (m: Me | null) =>
  Boolean(m && (m.sources.spotify.connected || m.sources.lastfm.connected) && m.taste.artists.length > 0)
const TITLES: Record<Step, string> = {
  you: 'First, who’s listening?',
  music: 'Where does your music come from?',
  taste: 'What do you play?',
  sharing: 'What should people see?',
}

export const ONBOARDING_RESUME = 'hearby.onboarding'

function ageFrom(iso: string): number | null {
  const d = new Date(iso + 'T00:00:00')
  if (Number.isNaN(d.getTime())) return null
  const now = new Date()
  let age = now.getFullYear() - d.getFullYear()
  const m = now.getMonth() - d.getMonth()
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--
  return age
}

export function Onboarding() {
  const { me, status, config, signIn, setMe } = useAuth()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const toast = useToast()
  const [manual, setManual] = useState(params.get('manual') === '1')

  // Remember where to land afterwards (e.g. a room someone scanned into)
  useEffect(() => {
    const next = params.get('next')
    if (next && next.startsWith('/')) nextStore.set(next)
  }, [params])

  const requested = params.get('step') as Step | null
  const step: Step = useMemo(() => {
    if (!me || !me.ageVerified) return 'you'
    if (requested && STEPS.includes(requested) && requested !== 'you') return requested
    return 'music'
  }, [me, requested])

  // Someone already set up who opens this page goes straight in. Checked once on arrival only: finishing the
  // age step with a Spotify taste must move on to sharing, not skip it.
  const arrivalChecked = useRef(false)
  useEffect(() => {
    if (status !== 'ready' || arrivalChecked.current) return
    arrivalChecked.current = true
    if (me?.ageVerified && !requested && me.taste.artists.length > 0) {
      navigate(nextStore.take() ?? '/now', { replace: true })
    }
  }, [status, me, requested, navigate])

  const go = (s: Step) => setParams({ step: s })
  const finish = () => navigate(nextStore.take() ?? '/now', { replace: true })

  if (status === 'loading') return <div className="onb-loading" aria-busy="true" />

  const steps = musicReady(me) && step !== 'music' && step !== 'taste' ? QUICK_STEPS : STEPS
  const index = steps.indexOf(step)
  // Signed out, with a music service available: pick how to join before any form.
  const choosing = !me && !manual && (config.spotify || config.lastfm)

  return (
    <div className="onb">
      <aside className="onb-aside" aria-hidden="true">
        <Blips items={SIDE_BLIPS} />
        {!choosing && (
          <div className="onb-aside-copy">
            <span className="onb-aside-step numeric">
              {index + 1}
              <small>/{steps.length}</small>
            </span>
          </div>
        )}
      </aside>

      <div className="onb-main">
        <header className="row-between">
          <Link to="/" aria-label="Hearby home">
            <Logo size="s" />
          </Link>
          {!choosing && (
            <span className="small muted">
              Step {index + 1} of {steps.length}
            </span>
          )}
        </header>

        {!choosing && (
          <div className="onb-progress" aria-hidden="true">
            {steps.map((s, i) => (
              <span key={s} className={i <= index ? 'on' : ''} />
            ))}
          </div>
        )}

        <h1 className="onb-title">{TITLES[step]}</h1>

        {step === 'you' && choosing && <StepStart onManual={() => setManual(true)} />}

        {step === 'you' && !choosing && (
          <StepYou
            initialName={me?.name ?? ''}
            existing={Boolean(me)}
            onDone={async (input) => {
              if (me) {
                const { me: next } = await api.verifyAge(input)
                setMe(next)
                go(musicReady(next) ? 'sharing' : 'music')
              } else {
                const { token } = await api.signup(input)
                await signIn(token)
                go('music')
              }
            }}
          />
        )}

        {step === 'music' && me && (
          <div className="stack-l">
            <p className="lede">Hearby only reads what you play. It never posts.</p>
            <div className="choice-list">
              {me.sources.spotify.connected ? (
                <div className="choice choice-done">
                  <Music2 aria-hidden="true" />
                  <span>
                    <strong>Spotify connected</strong>
                    <span className="muted small">{me.sources.spotify.name}</span>
                  </span>
                  <Check aria-hidden="true" />
                </div>
              ) : (
                config.spotify && (
                  <button
                    type="button"
                    className="choice"
                    onClick={async () => {
                      try {
                        sessionStorage.setItem(ONBOARDING_RESUME, 'taste')
                        const { url } = await api.oauthStart('spotify', 'link')
                        window.location.assign(url)
                      } catch (e) {
                        toast(errorText(e), 'error')
                      }
                    }}
                  >
                    <Music2 aria-hidden="true" />
                    <span>
                      <strong>Connect Spotify</strong>
                      <span className="muted small">Your top artists, and your track if you choose.</span>
                    </span>
                  </button>
                )
              )}

              {me.sources.lastfm.connected ? (
                <div className="choice choice-done">
                  <Radio aria-hidden="true" />
                  <span>
                    <strong>Last.fm connected</strong>
                    <span className="muted small">{me.sources.lastfm.name}</span>
                  </span>
                  <Check aria-hidden="true" />
                </div>
              ) : (
                config.lastfm && (
                  <button
                    type="button"
                    className="choice"
                    onClick={async () => {
                      try {
                        sessionStorage.setItem(ONBOARDING_RESUME, 'taste')
                        const { url } = await api.oauthStart('lastfm', 'link')
                        window.location.assign(url)
                      } catch (e) {
                        toast(errorText(e), 'error')
                      }
                    }}
                  >
                    <Radio aria-hidden="true" />
                    <span>
                      <strong>Connect Last.fm</strong>
                      <span className="muted small">Works with Apple Music and YouTube Music too.</span>
                    </span>
                  </button>
                )
              )}

              <button type="button" className="choice" onClick={() => go('taste')}>
                <Hand aria-hidden="true" />
                <span>
                  <strong>Add artists by hand</strong>
                  <span className="muted small">Pick the artists you love, and share what you’re playing whenever you like.</span>
                </span>
              </button>
            </div>
            {(me.sources.spotify.connected || me.sources.lastfm.connected) && (
              <button type="button" className="btn btn-primary btn-big" onClick={() => go('taste')}>
                Continue
              </button>
            )}
          </div>
        )}

        {step === 'taste' && me && <StepTaste onDone={() => go('sharing')} />}

        {step === 'sharing' && me && <StepSharing initial={me.shareMode} onDone={finish} />}
      </div>
    </div>
  )
}

/** Signed-out start: join through a music account, or fall back to the form and pick artists by hand. */
function StepStart({ onManual }: { onManual: () => void }) {
  const { config } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const start = async (provider: 'spotify' | 'lastfm') => {
    setBusy(true)
    setError('')
    try {
      const { url } = await api.oauthStart(provider, 'login')
      window.location.assign(url)
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <div className="stack-l">
      <div className="stack">
        {config.spotify && (
          <button type="button" className="btn btn-primary btn-big btn-block" disabled={busy} onClick={() => start('spotify')}>
            <Music2 size={20} aria-hidden="true" /> Continue with Spotify
          </button>
        )}
        {config.lastfm && (
          <button
            type="button"
            className={`btn btn-big btn-block${config.spotify ? '' : ' btn-primary'}`}
            disabled={busy}
            onClick={() => start('lastfm')}
          >
            <Radio size={20} aria-hidden="true" /> Continue with Last.fm
          </button>
        )}
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <button type="button" className="btn btn-quiet" onClick={onManual}>
        <Hand size={18} aria-hidden="true" /> {config.spotify ? 'No Spotify? Add artists by hand' : 'Add artists by hand instead'}
      </button>
    </div>
  )
}

function StepYou({
  initialName,
  existing,
  onDone,
}: {
  initialName: string
  existing: boolean
  onDone: (input: { name: string; birthdate: string; consent: boolean }) => Promise<void>
}) {
  const [name, setName] = useState(initialName)
  const [birthdate, setBirthdate] = useState('')
  const [consent, setConsent] = useState(false)
  const [touched, setTouched] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')

  const age = birthdate ? ageFrom(birthdate) : null
  const errors = {
    name: name.trim().length < 2 ? 'Enter a name of at least 2 characters.' : '',
    birthdate: !birthdate
      ? 'Enter your date of birth.'
      : age === null || age > 120
        ? 'Enter a real date of birth.'
        : age < 18
          ? 'Hearby is for people 18 and over.'
          : '',
    consent: consent ? '' : 'Tick this box to continue.',
  }
  const show = (k: keyof typeof errors) => (touched[k] ? errors[k] : '')
  const today = new Date().toISOString().slice(0, 10)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setTouched({ name: true, birthdate: true, consent: true })
    if (errors.name || errors.birthdate || errors.consent) return
    setBusy(true)
    setFormError('')
    try {
      await onDone({ name: name.trim(), birthdate, consent })
    } catch (err) {
      setFormError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="stack-l" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="name">Name people will see</label>
        <input
          id="name"
          className="input"
          value={name}
          maxLength={40}
          autoComplete="nickname"
          aria-invalid={Boolean(show('name'))}
          aria-describedby="name-hint"
          onChange={(e) => setName(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, name: true }))}
        />
        {show('name') ? (
          <span id="name-hint" className="field-error">
            {show('name')}
          </span>
        ) : (
          <span id="name-hint" className="field-hint">
            A first name or nickname is plenty.
          </span>
        )}
      </div>

      <div className="field">
        <label htmlFor="dob">Date of birth</label>
        <input
          id="dob"
          type="date"
          className="input"
          value={birthdate}
          max={today}
          aria-invalid={Boolean(show('birthdate'))}
          aria-describedby="dob-hint"
          onChange={(e) => setBirthdate(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, birthdate: true }))}
        />
        {show('birthdate') ? (
          <span id="dob-hint" className="field-error">
            {show('birthdate')}
          </span>
        ) : (
          <span id="dob-hint" className="field-hint">
            18+ only. We keep just the year.
          </span>
        )}
      </div>

      <div className="stack" style={{ gap: 'var(--s2)' }}>
        <label className="check">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => {
              setConsent(e.target.checked)
              setTouched((t) => ({ ...t, consent: true }))
            }}
          />
          <span>
            Show my name and the music I choose to share to people in rooms I join, and on the radar while I’m visible. I can
            delete everything at any time.
          </span>
        </label>
        {show('consent') && <span className="field-error">{show('consent')}</span>}
      </div>

      {formError && (
        <p className="field-error" role="alert">
          {formError}
        </p>
      )}

      <div className="row wrap">
        <button type="submit" className="btn btn-primary btn-big" disabled={busy}>
          {existing ? 'Continue' : 'Create account'}
        </button>
        {!existing && (
          <Link to="/signin" className="btn btn-quiet">
            I already have an account
          </Link>
        )}
      </div>
    </form>
  )
}

function StepTaste({ onDone }: { onDone: () => void }) {
  const { me, setMe } = useAuth()
  const toast = useToast()
  const synced = me?.taste.source === 'spotify' || me?.taste.source === 'lastfm'
  const [artists, setArtists] = useState<string[]>(synced ? [] : (me?.taste.artists ?? []))
  const [genres, setGenres] = useState<string[]>(synced ? [] : (me?.taste.genres ?? []))
  const [busy, setBusy] = useState(false)

  if (synced && me) {
    return (
      <div className="stack-l">
        <p className="lede">
          From {me.taste.source === 'spotify' ? 'Spotify' : 'Last.fm'}.
        </p>
        <div className="chips">
          {me.taste.artists.slice(0, 20).map((a) => (
            <span key={a} className="chip chip-on">
              {a}
            </span>
          ))}
        </div>
        {me.taste.genres.length > 0 && (
          <div className="chips">
            {me.taste.genres.slice(0, 10).map((g) => (
              <span key={g} className="chip">
                {g}
              </span>
            ))}
          </div>
        )}
        {me.taste.artists.length === 0 && (
          <p className="muted">No top artists yet. Listen for a while and sync again from the You tab.</p>
        )}
        <button type="button" className="btn btn-primary btn-big" onClick={onDone}>
          Continue
        </button>
      </div>
    )
  }

  const save = async () => {
    setBusy(true)
    try {
      const { me: next } = await api.setTaste(artists, genres)
      setMe(next)
      onDone()
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack-l">
      <TasteEditor
        artists={artists}
        genres={genres}
        onChange={(a, g) => {
          setArtists(a)
          setGenres(g)
        }}
      />
      <div className="row wrap">
        <button type="button" className="btn btn-primary btn-big" disabled={busy || artists.length < 3} onClick={save}>
          Save my taste
        </button>
        {artists.length < 3 && <span className="small muted">Add {3 - artists.length} more to continue</span>}
      </div>
    </div>
  )
}

function StepSharing({ initial, onDone }: { initial: ShareMode; onDone: () => void }) {
  const { setMe } = useAuth()
  const toast = useToast()
  const [mode, setMode] = useState<ShareMode>(initial)
  const [busy, setBusy] = useState(false)

  const save = async () => {
    setBusy(true)
    try {
      const { me } = await api.updateMe({ shareMode: mode })
      setMe(me)
      onDone()
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack-l">
      <div className="mode-pick" role="radiogroup" aria-label="What people see">
        <button type="button" role="radio" aria-checked={mode === 'vibe'} className="mode-card" onClick={() => setMode('vibe')}>
          <strong>Vibe only</strong>
          <span>Your top artists. Never the song.</span>
        </button>
        <button type="button" role="radio" aria-checked={mode === 'live'} className="mode-card" onClick={() => setMode('live')}>
          <strong>Live track</strong>
          <span>The song you’re playing right now.</span>
        </button>
      </div>
      <p className="small muted">Change it any time in You.</p>
      <button type="button" className="btn btn-primary btn-big" disabled={busy} onClick={save}>
        Finish
      </button>
    </div>
  )
}
