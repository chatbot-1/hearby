import { DoorOpen, EyeOff, Hourglass, MapPin, MapPinOff, Shuffle, Users } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Avatar, Empty } from '../components/bits'
import { PersonRow } from '../components/PersonRow'
import { usePersonSheet } from '../components/PersonSheet'
import { Sonar } from '../components/Sonar'
import { errorText, useToast } from '../components/Toasts'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { Person } from '../lib/types'
import { currentCell, formatCountdown, RADAR_CELL, hashString, parseDate, seeded, useNow, usePolling } from '../lib/util'
import '../styles/radar.css'

const DURATIONS = [
  { minutes: 30, label: '30 min' },
  { minutes: 60, label: '1 hour' },
  { minutes: 120, label: '2 hours' },
]

/**
 * Spots on the scope: shuffled every hour and spread into even slots so nobody
 * overlaps. They say nothing about real direction or distance.
 */
function spots(people: Person[]) {
  const hour = Math.floor(Date.now() / 3_600_000)
  const key = (id: string) => hashString(`${id}:${hour}`)
  const order = [...people].sort((a, b) => key(a.id) - key(b.id))
  const base = seeded(hashString(`base:${hour}`))() * Math.PI * 2
  const slot = (Math.PI * 2) / Math.max(order.length, 1)
  const out = new Map<string, { x: number; y: number }>()
  order.forEach((p, i) => {
    const rand = seeded(key(p.id))
    const angle = base + i * slot + (rand() - 0.5) * slot * 0.4
    const [lo, hi] = p.zone === 'here' ? [0.4, 0.55] : [0.66, 0.8]
    const r = (lo + rand() * (hi - lo) + (i % 2 ? 0.04 : 0)) * 50
    out.set(p.id, { x: 50 + Math.cos(angle) * r, y: 50 + Math.sin(angle) * r })
  })
  return out
}

const PROMISES = [
  { icon: MapPinOff, text: 'Only a rough area leaves your phone' },
  { icon: Shuffle, text: 'Spots shuffle every hour' },
  { icon: Users, text: 'You see people only while they see you' },
  { icon: Hourglass, text: 'Gone the moment your timer ends' },
]

export function Radar() {
  const { me, setMe } = useAuth()
  const toast = useToast()
  const openPerson = usePersonSheet()
  const now = useNow(1000)
  const [minutes, setMinutes] = useState(60)
  const [cell, setCell] = useState<string | null>(null)
  const [locError, setLocError] = useState('')
  const [busy, setBusy] = useState(false)

  const until = parseDate(me?.visibleUntil)
  const visible = until !== null && until > now

  const locate = useCallback(async () => {
    try {
      const c = await currentCell(undefined, RADAR_CELL)
      setCell(c)
      setLocError('')
      return c
    } catch (e) {
      setLocError(errorText(e))
      return null
    }
  }, [])

  // While visible, refresh the coarse cell every few minutes.
  useEffect(() => {
    if (!visible) return
    if (!cell) void locate()
    const id = window.setInterval(() => void locate(), 180_000)
    return () => window.clearInterval(id)
  }, [visible, cell, locate])

  const { data, reload } = usePolling(visible && cell ? () => api.radar(cell) : null, 12000, `${visible}:${cell}`)
  const people = useMemo(() => (visible ? (data?.people ?? []) : []), [data, visible])
  const placed = useMemo(() => spots(people), [people])

  const goVisible = async () => {
    setBusy(true)
    try {
      const c = cell ?? (await currentCell(undefined, RADAR_CELL))
      setCell(c)
      setLocError('')
      const { me: next } = await api.goVisible(minutes, c)
      setMe(next)
      toast(`Visible for ${DURATIONS.find((d) => d.minutes === minutes)?.label}`)
    } catch (e) {
      setLocError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const goHidden = async () => {
    setBusy(true)
    try {
      const { me: next } = await api.goInvisible()
      setMe(next)
      toast('You’re hidden')
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const open = (p: Person) => openPerson(p, { context: 'radar', onChange: reload })

  if (!me) return null

  return (
    <div className="page radar-page">
      <header className="page-head row-between wrap">
        <h1 className="page-title">Radar</h1>
        {visible && (
          <div className="radar-status">
            <span className="live-dot" aria-hidden="true" />
            <span>
              Visible for <strong className="numeric">{formatCountdown(until! - now)}</strong>
            </span>
            <button type="button" className="btn btn-small" onClick={goHidden} disabled={busy}>
              <EyeOff size={16} /> Hide me now
            </button>
          </div>
        )}
      </header>

      <div className="radar-layout">
        <div className={`scope${visible ? ' scope-on' : ''}`}>
          <Sonar className="scope-canvas" rings={5} pulses={visible ? 2 : 1} period={4} sweep={visible} contain intensity={visible ? 1 : 0.45} />
          <span className="scope-you">
            <Avatar id={me.id} name={me.name} size={visible ? 56 : 48} ring />
          </span>
          {people.map((p) => {
            const s = placed.get(p.id) ?? { x: 50, y: 50 }
            return (
              <button
                key={p.id}
                type="button"
                className="scope-blip"
                style={{ left: `${s.x}%`, top: `${s.y}%` }}
                onClick={() => open(p)}
                aria-label={`${p.name}${p.match ? `, ${Math.round(p.match.score * 100)}% match` : ''}`}
              >
                <Avatar id={p.id} name={p.name} size={52} />
                <span className="scope-blip-name">{p.name}</span>
              </button>
            )
          })}

          {!visible && (
            <div className="scope-off">
              <h2 className="scope-off-title">You’re hidden.</h2>
              <div className="seg" role="group" aria-label="How long to stay visible">
                {DURATIONS.map((d) => (
                  <button key={d.minutes} type="button" aria-pressed={minutes === d.minutes} onClick={() => setMinutes(d.minutes)}>
                    {d.label}
                  </button>
                ))}
              </div>
              <button type="button" className="btn btn-primary btn-big" onClick={goVisible} disabled={busy}>
                <MapPin size={18} /> Go visible
              </button>
              {locError && (
                <p className="field-error" role="alert">
                  {locError}
                </p>
              )}
            </div>
          )}
        </div>

        <aside className="radar-side">
          {visible ? (
            <section className="stack" aria-labelledby="near-title">
              <div className="row-between">
                <h2 id="near-title" className="section-title">
                  Around you
                </h2>
                <span className="count-badge">{people.length}</span>
              </div>
              {locError && (
                <p className="field-error" role="alert">
                  {locError}
                </p>
              )}
              {people.length === 0 ? (
                <Empty
                  title="Nobody else yet"
                  action={
                    <Link to="/rooms?new=1" className="btn btn-small">
                      <DoorOpen size={16} /> Start a room instead
                    </Link>
                  }
                >
                  Works best at gigs and on campus.
                </Empty>
              ) : (
                <div className="plist">
                  {[...people]
                    .sort((a, b) => (b.match?.score ?? 0) - (a.match?.score ?? 0))
                    .map((p) => (
                      <PersonRow
                        key={p.id}
                        person={p}
                        context="radar"
                        onChange={reload}
                        meta={<span className="zone-tag">{p.zone === 'here' ? 'Your area' : 'Next area over'}</span>}
                      />
                    ))}
                </div>
              )}
            </section>
          ) : (
            <section className="stack" aria-label="How the radar protects you">
              <ul className="promise-tiles">
                {PROMISES.map(({ icon: Icon, text }) => (
                  <li key={text}>
                    <Icon size={26} strokeWidth={1.75} aria-hidden="true" />
                    <span>{text}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </div>
  )
}
