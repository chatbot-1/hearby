import { Check, Copy, Mail, Music2, Radio } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Logo } from '../components/bits'
import { DotField } from '../components/DotField'
import { errorText, useToast } from '../components/Toasts'
import { api, ApiError } from '../lib/api'
import { nextStore, useAuth } from '../lib/auth'
import { WAITLIST_EMAIL, waitlistGmail, waitlistMailto } from '../lib/waitlist'
import { ONBOARDING_RESUME } from './Onboarding'

function CenterStage({ children }: { children: React.ReactNode }) {
  return (
    <div className="center-stage">
      <DotField clear=".center-stage-body, .center-stage-top a" focus={[0.84, 0.22]} />
      <header className="center-stage-top">
        <Link to="/" aria-label="Hearby home">
          <Logo size="s" />
        </Link>
      </header>
      <div className="center-stage-body">{children}</div>
    </div>
  )
}

export function SignIn() {
  const { config, me } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState('')

  useEffect(() => {
    if (me?.ageVerified) navigate('/now', { replace: true })
  }, [me, navigate])

  const start = async (provider: 'spotify' | 'lastfm') => {
    setError('')
    try {
      const { url } = await api.oauthStart(provider, 'login')
      window.location.assign(url)
    } catch (e) {
      setError(errorText(e))
    }
  }

  const none = !config.spotify && !config.lastfm

  return (
    <CenterStage>
      <h1 className="center-title">Welcome back.</h1>
      {none ? (
        <p className="lede">Your account lives in the browser that created it.</p>
      ) : (
        <p className="lede">Sign in with the music account you connected before.</p>
      )}
      <div className="stack" style={{ width: 'min(380px, 100%)' }}>
        {config.spotify && (
          <button type="button" className="btn btn-primary btn-big btn-block" onClick={() => start('spotify')}>
            <Music2 size={20} /> Sign in with Spotify
          </button>
        )}
        {config.lastfm && (
          <button type="button" className={`btn btn-big btn-block${config.spotify ? '' : ' btn-primary'}`} onClick={() => start('lastfm')}>
            <Radio size={20} /> Sign in with Last.fm
          </button>
        )}
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        <Link to="/start" className={`btn btn-block${none ? ' btn-primary btn-big' : ' btn-quiet'}`}>
          Create a new account
        </Link>
      </div>
    </CenterStage>
  )
}

/** Spotify and Last.fm send people back here with a token in the URL fragment. */
export function AuthCallback() {
  const { me, signIn, refresh } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [notInvited, setNotInvited] = useState(false)
  const ran = useRef(false)

  useEffect(() => {
    if (ran.current) return
    ran.current = true
    const fromSpotify = window.location.pathname === '/auth/spotify/callback'
    const sent = new URLSearchParams(fromSpotify ? window.location.search : window.location.hash.slice(1))
    // Drop the one-time code or token from the address bar (and from history)
    window.history.replaceState(null, '', window.location.pathname)
    ;(async () => {
      let params = sent
      if (fromSpotify) {
        try {
          params = new URLSearchParams(await finishSpotify(sent))
        } catch (e) {
          setError(errorText(e))
          return
        }
      }
      const err = params.get('error')
      if (err) {
        setError(err)
        // Spotify only admits accounts added by hand while Hearby is on its Personal tier
        setNotInvited(params.get('reason') === 'not_invited')
        return
      }
      const token = params.get('token')
      const me = token ? await signIn(token) : await refresh()
      if (!me) {
        setError('That sign-in didn’t finish. Try again.')
        return
      }
      const resume = sessionStorage.getItem(ONBOARDING_RESUME)
      sessionStorage.removeItem(ONBOARDING_RESUME)
      if (!me.ageVerified) navigate('/start', { replace: true })
      else if (resume) navigate(`/start?step=${resume}`, { replace: true })
      else if (params.get('linked')) navigate(nextStore.take() ?? '/you', { replace: true })
      else navigate(nextStore.take() ?? '/now', { replace: true })
    })()
  }, [signIn, refresh, navigate])

  return (
    <CenterStage>
      {notInvited ? (
        <Waitlist signedIn={Boolean(me)} />
      ) : error ? (
        <>
          <h1 className="center-title">Sign-in didn’t finish.</h1>
          <p className="lede">{error}</p>
          <div className="row wrap" style={{ justifyContent: 'center' }}>
            <Link to="/signin" className="btn btn-primary">
              Try again
            </Link>
            {me ? (
              <Link to="/" className="btn btn-quiet">
                Go home
              </Link>
            ) : (
              <Link to="/start?manual=1" className="btn btn-quiet">
                Add artists by hand
              </Link>
            )}
          </div>
        </>
      ) : (
        <>
          <h1 className="center-title">Tuning in…</h1>
          <p className="lede">Connecting your music.</p>
        </>
      )}
    </CenterStage>
  )
}

/**
 * In production Spotify sends people back to this app (not to the API's address, which Chrome once flagged),
 * and the API finishes the sign-in from here. A sleeping server can turn the first try away before it
 * reaches Hearby, so that case is tried again; the one-time code is only spent once Hearby has it.
 */
async function finishSpotify(sent: URLSearchParams): Promise<Record<string, string>> {
  const input = { code: sent.get('code') ?? '', state: sent.get('state') ?? '', error: sent.get('error') ?? '' }
  for (let attempt = 0; ; attempt++) {
    try {
      return (await api.spotifyFinish(input)).back
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'waking') || attempt >= 5) throw e
      await new Promise((resolve) => window.setTimeout(resolve, Math.min(2000 * 2 ** attempt, 10000)))
    }
  }
}

/** Spotify said no because this account isn't on the app's list yet: ask for a spot by email. */
function Waitlist({ signedIn }: { signedIn: boolean }) {
  const toast = useToast()
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(WAITLIST_EMAIL)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      toast('Copy didn’t work here. Select the address instead.', 'error')
    }
  }

  return (
    <>
      <h1 className="center-title">
        Spotify is <span className="nowrap">invite-only</span> for now.
      </h1>
      <p className="lede">While Hearby is new, Spotify lets in only the people we add. Email us and we’ll add you.</p>
      <a href={waitlistMailto} className="btn btn-primary btn-big">
        <Mail size={20} aria-hidden="true" /> Email to join
      </a>
      <div className="waitlist-address">
        <span className="waitlist-email">{WAITLIST_EMAIL}</span>
        <button type="button" className="btn btn-quiet btn-small" onClick={copy}>
          {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />} {copied ? 'Copied' : 'Copy'}
        </button>
        <a href={waitlistGmail} target="_blank" rel="noopener noreferrer" className="btn btn-quiet btn-small">
          Open Gmail
        </a>
      </div>
      <div className="row wrap" style={{ justifyContent: 'center' }}>
        {signedIn ? (
          <Link to="/you" className="btn">
            Back to your profile
          </Link>
        ) : (
          <Link to="/start?manual=1" className="btn">
            Add artists by hand
          </Link>
        )}
        <Link to={signedIn ? '/you' : '/signin'} className="btn btn-quiet">
          Added already? Try again
        </Link>
      </div>
    </>
  )
}

export function NotFound() {
  return (
    <CenterStage>
      <h1 className="center-title">Nothing playing here.</h1>
      <p className="lede">This page doesn’t exist. If someone shared a room link, check the code with them.</p>
      <div className="row wrap" style={{ justifyContent: 'center' }}>
        <Link to="/join" className="btn btn-primary">
          Enter a room code
        </Link>
        <Link to="/" className="btn btn-quiet">
          Go home
        </Link>
      </div>
    </CenterStage>
  )
}
