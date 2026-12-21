import { Disc3, EyeOff, Handshake, MapPinOff, ShieldCheck, Trash2 } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useMemo, useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { Crowd, STORY, type CrowdPerson } from '../components/Crowd'
import { TastePool } from '../components/TastePool'
import { Logo } from '../components/bits'
import { useAuth } from '../lib/auth'
import '../styles/landing.css'

/* The same demo listeners the server uses, so the try-it matches what you'll see in the app. */
const LISTENERS = [
  { id: 'demo_mira', name: 'Mira', artists: ['Khruangbin', 'Tame Impala', 'Frank Ocean', 'Bon Iver', 'Prateek Kuhad', 'The Local Train', 'Arooj Aftab'] },
  { id: 'demo_kabir', name: 'Kabir', artists: ['Prateek Kuhad', 'The Local Train', 'Anuv Jain', 'Ritviz', 'Arijit Singh'] },
  { id: 'demo_zoya', name: 'Zoya', artists: ['Fred again..', 'Ritviz', 'Daft Punk', 'Four Tet', 'Jamie xx'] },
  { id: 'demo_arjun', name: 'Arjun', artists: ['Seedhe Maut', 'Kendrick Lamar', 'Diljit Dosanjh', 'Divine', 'Hanumankind'] },
  { id: 'demo_tara', name: 'Tara', artists: ['Arooj Aftab', 'Bon Iver', 'Khruangbin', 'Nina Simone', 'A.R. Rahman'] },
  { id: 'demo_neel', name: 'Neel', artists: ['Arctic Monkeys', 'Radiohead', 'Tame Impala', 'The Local Train', 'The Strokes'] },
  { id: 'demo_ishaan', name: 'Ishaan', artists: ['Taylor Swift', 'SZA', 'Frank Ocean', 'Billie Eilish', 'Arijit Singh'] },
  { id: 'demo_riya', name: 'Riya', artists: ['Arijit Singh', 'A.R. Rahman', 'Diljit Dosanjh', 'Anuv Jain', 'Ritviz'] },
]

const PICKS = [
  'Arijit Singh', 'Prateek Kuhad', 'Khruangbin', 'Fred again..', 'Tame Impala', 'Seedhe Maut', 'Taylor Swift', 'Arctic Monkeys',
  'The Local Train', 'Frank Ocean', 'Diljit Dosanjh', 'Radiohead', 'Ritviz', 'Arooj Aftab', 'Kendrick Lamar', 'SZA',
]

/* Who pops up in the crowd */
const CROWD: CrowdPerson[] = [
  { name: 'Kabir', artist: 'Prateek Kuhad', match: 72 },
  { name: 'Mira', artist: 'Khruangbin', match: 64 },
  { name: 'Zoya', artist: 'Fred again..', match: 54 },
  { name: 'Neel', artist: 'Tame Impala', match: 47 },
  { name: 'Riya', artist: 'Arijit Singh', match: 58 },
  { name: 'Arjun', artist: 'Seedhe Maut', match: 31 },
  { name: 'Tara', artist: 'Arooj Aftab', match: 38 },
  { name: 'Ishaan', artist: 'SZA', match: 43 },
  { name: 'Aanya', artist: 'Anuv Jain', match: 81 },
  { name: 'Dev', artist: 'Ritviz', match: 66 },
  { name: 'Sana', artist: 'Frank Ocean', match: 59 },
  { name: 'Rohan', artist: 'Arctic Monkeys', match: 35 },
  { name: 'Meher', artist: 'Taylor Swift', match: 27 },
  { name: 'Vikram', artist: 'Diljit Dosanjh', match: 52 },
  { name: 'Noor', artist: 'Bon Iver', match: 69 },
  { name: 'Kiara', artist: 'Jamie xx', match: 45 },
]

const PROMISES = [
  { icon: EyeOff, label: 'Invisible by default' },
  { icon: MapPinOff, label: 'No distance, no direction' },
  { icon: Handshake, label: 'Messages after a mutual yes' },
  { icon: Disc3, label: 'Share the vibe, not the track' },
  { icon: ShieldCheck, label: '18+ only' },
  { icon: Trash2, label: 'Delete everything, instantly' },
]

const CODE = 'K7RX2Q'

/** Fade window for a chapter of the story, on the same scroll marks the crowd uses. */
function windowFor(fadeIn: readonly [number, number], fadeOut: readonly [number, number]): CSSProperties {
  return { ['--a' as string]: fadeIn[0], ['--b' as string]: fadeIn[1], ['--c' as string]: fadeOut[0], ['--d' as string]: fadeOut[1] }
}

const ALWAYS_IN = [-1, 0] as const
const NEVER_OUT = [2, 3] as const

export function Landing() {
  const { me } = useAuth()
  const signedIn = Boolean(me?.ageVerified)
  const startHref = signedIn ? '/rooms?new=1' : '/start?next=%2Frooms%3Fnew%3D1'
  const joinUrl = `${window.location.origin}/join`

  return (
    <div className="land">
      <section className="story" data-chapter="0" aria-labelledby="hero-title">
        <div className="story-stage">
          <Crowd people={CROWD} />
          {/* The crowd reads this code's modules and flies into them */}
          <div data-qr hidden>
            <QRCodeSVG value={joinUrl} level="M" marginSize={0} />
          </div>

          <header className="land-top">
            <Link to="/" aria-label="Hearby home" data-quiet="0 2">
              <Logo />
            </Link>
            <nav className="row" data-quiet="0 2">
              {signedIn ? (
                <Link to="/now" className="btn btn-small">
                  Open Hearby
                </Link>
              ) : (
                <>
                  <Link to="/signin" className="btn btn-quiet btn-small">
                    Sign in
                  </Link>
                  <Link to="/start" className="btn btn-small land-signup">
                    Create account
                  </Link>
                </>
              )}
            </nav>
          </header>

          <div className="chapter chapter-hero" style={windowFor(ALWAYS_IN, STORY.heroOut)}>
            <div className="hero-copy">
              <h1 id="hero-title" className="hero-title">
                <span className="hero-line" data-quiet>
                  <span className="hero-line-in">Hear who’s</span>
                </span>
                <span className="hero-line" data-quiet>
                  <span className="hero-line-in">
                    near<i className="hero-dot" aria-hidden="true" />
                  </span>
                </span>
              </h1>
              <p className="hero-lede" data-quiet>
                Rooms for the party. A radar for everywhere else.
              </p>
            </div>
            <div className="hero-cta" data-quiet>
              <Link to={startHref} className="btn btn-primary btn-big">
                Start a room
              </Link>
              <Link to="/join" className="btn btn-big">
                Join with a code
              </Link>
            </div>
          </div>

          <div className="chapter chapter-room" style={windowFor(STORY.roomIn, STORY.roomOut)}>
            <h2 className="chapter-title">One code. Whole room.</h2>
            <p className="chapter-line">Scan it and you’re in. Everyone sees what’s playing.</p>
            {/* The letters fill in as the crowd flies into the code */}
            <div className="chapter-code" role="img" aria-label={`Room code ${CODE}`}>
              {CODE.split('').map((c, i) => (
                <span key={c + i} style={{ ['--i' as string]: i }}>
                  <b>{c}</b>
                </span>
              ))}
            </div>
          </div>

          <div className="chapter chapter-radar" style={windowFor(STORY.radarIn, NEVER_OUT)}>
            <h2 className="chapter-title" data-quiet="2">
              Radar on for as long as you say.
            </h2>
            <div className="chapter-clock" data-quiet="2">
              <span className="clock-pill">
                <span className="clock-dot" />
                <span className="clock-on">Visible</span>
                <span className="clock-off">Hidden</span>
              </span>
              <span className="clock-num numeric" data-countdown>
                47:12
              </span>
            </div>
            <p className="chapter-line clock-end" data-quiet="2">
              Then you’re gone.
            </p>
          </div>
        </div>
      </section>

      <TryIt startHref={startHref} />

      <section className="land-section promises" aria-labelledby="safe-title">
        <h2 id="safe-title" className="land-h2">
          Nobody follows you home.
        </h2>
        <ul className="promise-grid">
          {PROMISES.map(({ icon: Icon, label }) => (
            <li key={label} className="promise">
              <span className="promise-icon">
                <Icon size={24} strokeWidth={1.8} aria-hidden="true" />
              </span>
              <span className="promise-label">{label}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="land-close inverted" aria-labelledby="close-title">
        <h2 id="close-title" className="land-close-title">
          Someone here loves that song too.
        </h2>
        <Link to={startHref} className="btn btn-primary btn-big">
          Start a room
        </Link>
      </section>

      <footer className="land-foot">
        <Logo size="s" />
        <p className="small muted">18+ prototype. Not affiliated with Spotify or Last.fm.</p>
      </footer>
    </div>
  )
}

/* ---------- Try it: tap artists, watch the bubbles grow ---------- */

function TryIt({ startHref }: { startHref: string }) {
  const [picked, setPicked] = useState<string[]>(['Prateek Kuhad', 'Khruangbin'])

  const people = useMemo(() => {
    const set = new Set(picked)
    return LISTENERS.map((l) => ({
      id: l.id,
      name: l.name,
      score: picked.length ? l.artists.filter((a) => set.has(a)).length / picked.length : 0,
    }))
  }, [picked])

  const best = people.reduce((a, b) => (b.score > a.score ? b : a), people[0])
  const toggle = (a: string) => setPicked((p) => (p.includes(a) ? p.filter((x) => x !== a) : [...p, a]))

  return (
    <section className="try inverted" aria-labelledby="try-title">
      <h2 id="try-title" className="land-h2 try-title">
        Tap what you play.
      </h2>

      {/* On a phone this sits between the heading and the chips, so every tap shows right here */}
      <div className="try-stage normal">
        <p className="try-best" aria-live="polite">
          {picked.length === 0 ? (
            'Tap an artist'
          ) : best.score > 0 ? (
            <>
              <strong>{best.name}</strong> plays {Math.round(best.score * 100)}% of yours
            </>
          ) : (
            'Nobody here plays those yet'
          )}
        </p>
        <TastePool people={people} />
      </div>

      <div className="try-chips" role="group" aria-label="Artists">
        {PICKS.map((a) => (
          <button key={a} type="button" className="try-chip" aria-pressed={picked.includes(a)} onClick={() => toggle(a)}>
            {a}
          </button>
        ))}
      </div>

      <Link to={startHref} className="btn btn-primary btn-big try-cta">
        Find them for real
      </Link>
    </section>
  )
}
