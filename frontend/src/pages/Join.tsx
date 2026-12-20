import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Logo } from '../components/bits'
import { Blips, HERO_BLIPS } from '../components/Blips'

/** Public code entry. Signed-out guests go through onboarding and land in the room. */
export function Join() {
  const navigate = useNavigate()
  const [code, setCode] = useState('')

  return (
    <div className="center-stage">
      <Blips items={HERO_BLIPS.slice(0, 4).map((b, i) => ({ ...b, x: [14, 86, 18, 84][i], y: [22, 30, 78, 72][i] }))} />
      <header className="center-stage-top">
        <Link to="/" aria-label="Hearby home">
          <Logo size="s" />
        </Link>
      </header>
      <form
        className="center-stage-body"
        onSubmit={(e) => {
          e.preventDefault()
          if (code.length === 6) navigate(`/r/${code}`)
        }}
      >
        <h1 className="center-title">Got a room code?</h1>
        <p className="lede">It’s the six characters under the host’s QR code.</p>
        <div className="stack" style={{ width: 'min(360px, 100%)' }}>
          <label htmlFor="join-code" className="visually-hidden">
            Room code
          </label>
          <input
            id="join-code"
            className="input input-code"
            value={code}
            maxLength={6}
            autoFocus
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="ABC123"
            onChange={(e) => setCode(e.target.value.replace(/[^a-z0-9]/gi, '').toUpperCase())}
          />
          <button type="submit" className="btn btn-primary btn-big btn-block" disabled={code.length !== 6}>
            Join room
          </button>
        </div>
      </form>
    </div>
  )
}
