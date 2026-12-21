import { ArrowLeft, AudioLines, CircleUser, Disc3, Radar, Users } from 'lucide-react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { api, cached } from '../lib/api'
import { useBack } from '../lib/nav'
import { formatCountdown, parseDate, useNow, usePolling } from '../lib/util'
import { Logo } from './bits'

const NAV = [
  { to: '/now', label: 'Now', icon: AudioLines },
  { to: '/rooms', label: 'Rooms', icon: Disc3 },
  { to: '/radar', label: 'Radar', icon: Radar },
  { to: '/people', label: 'People', icon: Users },
  { to: '/you', label: 'You', icon: CircleUser },
]

export function AppShell() {
  const { me } = useAuth()
  // Light poll so the People tab can show waiting requests anywhere in the app.
  const { data: connects } = usePolling(me ? () => api.connects() : null, 20000, me?.id ?? 'anon', cached.connects)
  const incoming = connects?.incoming.length ?? 0

  return (
    <div className="shell">
      <aside className="rail" aria-label="Main">
        <div className="rail-top">
          <Link to="/" className="rail-logo" aria-label="Hearby home">
            <Logo />
          </Link>
          <BackButton />
        </div>
        <nav className="rail-nav">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} className="rail-link">
              <Icon size={22} strokeWidth={1.75} aria-hidden="true" />
              <span>{label}</span>
              {to === '/people' && incoming > 0 && (
                <span className="badge" aria-label={`${incoming} waiting`}>
                  {incoming}
                </span>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="rail-foot">
          <VisibilityBadge />
        </div>
      </aside>

      <header className="topbar">
        <div className="topbar-start">
          <BackButton />
          <Link to="/" className="topbar-logo" aria-label="Hearby home">
            <Logo size="s" />
          </Link>
        </div>
        <VisibilityBadge />
      </header>

      <main className="main" id="main">
        <Outlet />
      </main>

      <nav className="tabbar" aria-label="Main">
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} className="tab">
            <span className="tab-icon">
              <Icon size={22} strokeWidth={1.75} aria-hidden="true" />
              {to === '/people' && incoming > 0 && <span className="badge badge-dot" aria-label={`${incoming} waiting`} />}
            </span>
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}

/** Back to the previous screen. A chat has its own back in its header, so none here. */
function BackButton() {
  const { show, back } = useBack()
  const { pathname } = useLocation()
  if (!show || pathname.startsWith('/chat/')) return null
  return (
    <button type="button" className="btn btn-icon back-btn" onClick={back} aria-label="Back" title="Back">
      <ArrowLeft size={20} aria-hidden="true" />
    </button>
  )
}

/** Always-on reminder of whether you're on the radar, with time left. */
export function VisibilityBadge() {
  const { me } = useAuth()
  const navigate = useNavigate()
  const now = useNow(1000)
  const until = parseDate(me?.visibleUntil)
  const visible = until !== null && until > now

  return (
    <button
      type="button"
      className={`vis${visible ? ' vis-on' : ''}`}
      onClick={() => navigate('/radar')}
      title={visible ? 'You are visible on the radar. Open the radar to stop.' : 'You are hidden from the radar.'}
    >
      {visible ? <span className="live-dot" aria-hidden="true" /> : <span className="vis-off-dot" aria-hidden="true" />}
      <span>{visible ? 'Visible' : 'Hidden'}</span>
      {visible && <span className="numeric vis-time">{formatCountdown(until! - now)}</span>}
    </button>
  )
}
