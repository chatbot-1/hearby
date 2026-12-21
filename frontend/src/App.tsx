import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AppShell } from './components/AppShell'
import { useAuth } from './lib/auth'
import { AuthCallback, NotFound, SignIn } from './pages/Auth'
import { Chat } from './pages/Chat'
import { Join } from './pages/Join'
import { Landing } from './pages/Landing'
import { Now } from './pages/Now'
import { Onboarding } from './pages/Onboarding'
import { People } from './pages/People'
import { Radar } from './pages/Radar'
import { Room } from './pages/Room'
import { Rooms } from './pages/Rooms'
import { You } from './pages/You'

/** Signed-in, age-checked people only. Everyone else goes through onboarding and comes back. */
function RequireAccount({ children }: { children: React.ReactNode }) {
  const { status, me } = useAuth()
  const location = useLocation()
  if (status === 'loading') return <div className="boot" aria-busy="true" />
  if (!me || !me.ageVerified) {
    const next = encodeURIComponent(location.pathname + location.search)
    return <Navigate to={`/start?next=${next}`} replace />
  }
  return <>{children}</>
}

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/start" element={<Onboarding />} />
      <Route path="/signin" element={<SignIn />} />
      <Route path="/auth/callback" element={<AuthCallback />} />
      <Route path="/auth/spotify/callback" element={<AuthCallback />} />
      <Route path="/join" element={<Join />} />
      <Route path="/join/:code" element={<JoinRedirect />} />
      <Route
        element={
          <RequireAccount>
            <AppShell />
          </RequireAccount>
        }
      >
        <Route path="/now" element={<Now />} />
        <Route path="/rooms" element={<Rooms />} />
        <Route path="/r/:code" element={<Room />} />
        <Route path="/radar" element={<Radar />} />
        <Route path="/people" element={<People />} />
        <Route path="/chat/:id" element={<Chat />} />
        <Route path="/you" element={<You />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}

function JoinRedirect() {
  const code = useLocation().pathname.split('/').pop() ?? ''
  return <Navigate to={`/r/${code.toUpperCase()}`} replace />
}
