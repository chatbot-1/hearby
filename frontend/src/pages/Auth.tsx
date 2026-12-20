import { Music2, Radio } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Logo } from '../components/bits'
import { Blips, HERO_BLIPS } from '../components/Blips'
import { errorText } from '../components/Toasts'
import { api } from '../lib/api'
import { nextStore, useAuth } from '../lib/auth'
import { ONBOARDING_RESUME } from './Onboarding'

function CenterStage({ children }: { children: React.ReactNode }) {
  return (
    <div className="center-stage">
      <Blips items={HERO_BLIPS.slice(0, 4).map((b, i) => ({ ...b, x: [14, 86, 18, 84][i], y: [22, 30, 78, 72][i] }))} />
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
  const ran = useRef(false)

  useEffect(() => {
    if (ran.current) return
    ran.current = true
    const params = new URLSearchParams(window.location.hash.slice(1))
    window.history.replaceState(null, '', window.location.pathname)
    const err = params.get('error')
    if (err) {
      setError(err)
      return
    }
    const token = params.get('token')
    ;(async () => {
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
      {error ? (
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
