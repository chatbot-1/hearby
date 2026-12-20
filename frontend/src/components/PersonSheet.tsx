import { Ban, Check, Flag, MessageCircle, UserPlus, X } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import type { Person } from '../lib/types'
import { Art, Avatar, Eq, MatchRing, sourceName } from './bits'
import { Confirm, Sheet } from './Sheet'
import { errorText, useToast } from './Toasts'

interface OpenOptions {
  context: string
  onChange?: () => void
}

const PersonSheetContext = createContext<(p: Person, opts: OpenOptions) => void>(() => undefined)

export function usePersonSheet() {
  return useContext(PersonSheetContext)
}

const REASONS = [
  'Harassment or unwanted contact',
  'Fake profile or spam',
  'Looks under 18',
  'Hateful or explicit content',
  'Something else',
]

export function PersonSheetProvider({ children }: { children: ReactNode }) {
  const [person, setPerson] = useState<Person | null>(null)
  const [open, setOpen] = useState(false)
  const opts = useRef<OpenOptions>({ context: '' })
  const { pathname } = useLocation()

  // Going to another screen always closes the drawer.
  useEffect(() => setOpen(false), [pathname])

  const show = useCallback((p: Person, o: OpenOptions) => {
    opts.current = o
    setPerson(p)
    setOpen(true)
  }, [])

  const value = useMemo(() => show, [show])

  return (
    <PersonSheetContext.Provider value={value}>
      {children}
      <Sheet open={open} onClose={() => setOpen(false)} title={person?.name ?? 'Person'}>
        {person && (
          <PersonDetail
            key={person.id}
            person={person}
            context={opts.current.context}
            onUpdate={(p) => {
              setPerson(p)
              setOpen(false)
              opts.current.onChange?.()
            }}
            onClose={() => setOpen(false)}
            onRemoved={() => {
              setOpen(false)
              opts.current.onChange?.()
            }}
          />
        )}
      </Sheet>
    </PersonSheetContext.Provider>
  )
}

function PersonDetail({
  person,
  context,
  onUpdate,
  onClose,
  onRemoved,
}: {
  person: Person
  context: string
  /** An action finished: keep the new state and close the drawer. */
  onUpdate: (p: Person) => void
  onClose: () => void
  onRemoved: () => void
}) {
  const toast = useToast()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<'view' | 'report'>('view')
  const [confirmBlock, setConfirmBlock] = useState(false)
  const [reason, setReason] = useState(REASONS[0])
  const [details, setDetails] = useState('')
  const [alsoBlock, setAlsoBlock] = useState(true)

  const run = async (fn: () => Promise<{ person: Person }>, done: string) => {
    setBusy(true)
    try {
      const { person: next } = await fn()
      onUpdate(next)
      toast(done)
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const block = async () => {
    setBusy(true)
    try {
      await api.block(person.id)
      toast(`Blocked ${person.name}`)
      setConfirmBlock(false)
      onRemoved()
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const sendReport = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await api.report({ userId: person.id, reason, details, block: alsoBlock, context })
      toast(alsoBlock ? `Report sent and ${person.name} blocked` : 'Report sent')
      if (alsoBlock) onRemoved()
      else setMode('view')
    } catch (err) {
      toast(errorText(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  if (mode === 'report') {
    return (
      <form className="stack-l" onSubmit={sendReport}>
        <div className="stack">
          <h3 style={{ fontSize: 'var(--t-xl)' }}>Report {person.name}</h3>
          <p className="muted">Reports go to the Hearby team. {person.name} isn't told who sent it.</p>
        </div>
        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="field-label" style={{ marginBottom: 'var(--s3)' }}>
            What's wrong?
          </legend>
          {REASONS.map((r) => (
            <label key={r} className="radio-row">
              <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} />
              <span>{r}</span>
            </label>
          ))}
        </fieldset>
        <div className="field">
          <label htmlFor="report-details">Details</label>
          <textarea
            id="report-details"
            className="textarea"
            value={details}
            maxLength={1000}
            onChange={(e) => setDetails(e.target.value)}
          />
          <span className="field-hint">Optional. What happened, and where.</span>
        </div>
        <label className="check">
          <input type="checkbox" checked={alsoBlock} onChange={(e) => setAlsoBlock(e.target.checked)} />
          <span>Also block {person.name}, so you stop seeing each other everywhere in Hearby</span>
        </label>
        <div className="row">
          <button type="button" className="btn btn-quiet" onClick={() => setMode('view')}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Send report
          </button>
        </div>
      </form>
    )
  }

  const np = person.nowPlaying
  const m = person.match

  return (
    <div className="person">
      <div className="person-head">
        <Avatar id={person.id} name={person.name} size={96} ring photo={person.photo} />
        <div className="stack" style={{ gap: 'var(--s2)' }}>
          <h3 className="person-name">{person.name}</h3>
          {person.tagline && <p className="muted">{person.tagline}</p>}
          {person.isDemo && <span className="chip tiny" style={{ width: 'fit-content' }}>Demo listener</span>}
        </div>
      </div>

      {np ? (
        <section className="person-np" aria-label="Now playing">
          <Art track={np} className="person-np-art" />
          <div className="stack" style={{ gap: 2, minWidth: 0 }}>
            <span className="row small muted" style={{ gap: 'var(--s2)' }}>
              <Eq playing={np.playing} /> {np.playing ? 'Playing now' : 'Last played'}
            </span>
            <strong className="truncate person-np-title">{np.title}</strong>
            <span className="truncate muted">{np.artist}</span>
          </div>
        </section>
      ) : (
        <p className="small muted">
          {person.shareMode === 'vibe' ? `${person.name} shares their vibe, not the live track.` : 'Nothing playing right now.'}
        </p>
      )}

      {m && (
        <section className="person-match" aria-label="Taste match">
          <MatchRing score={m.score} size={88} />
          <div className="stack" style={{ gap: 'var(--s2)' }}>
            <strong>
              {m.sharedArtists.length === 0
                ? 'No artists in common yet'
                : m.sharedArtists.length === 1
                  ? 'You both play 1 artist'
                  : `You both play ${m.sharedArtists.length} artists`}
            </strong>
            {m.sharedGenres.length > 0 && <span className="small muted">Overlap in {m.sharedGenres.slice(0, 3).join(', ')}</span>}
          </div>
        </section>
      )}

      {(person.vibe.artists.length > 0 || person.vibe.genres.length > 0) && (
        <section className="stack" style={{ gap: 'var(--s3)' }}>
          <h4 className="section-title">Their vibe</h4>
          <div className="chips">
            {person.vibe.artists.map((a) => (
              <span key={a} className={`chip${m?.sharedArtists.includes(a) ? ' chip-on' : ''}`}>
                {a}
              </span>
            ))}
          </div>
          {person.vibe.genres.length > 0 && (
            <div className="chips">
              {person.vibe.genres.map((g) => (
                <span key={g} className="chip faint">
                  {g}
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="person-actions">
        {person.connection === 'none' && (
          <button className="btn btn-primary btn-block" disabled={busy} onClick={() => run(() => api.connect(person.id), 'Request sent')}>
            <UserPlus size={18} /> Connect
          </button>
        )}
        {person.connection === 'outgoing' && (
          <>
            <p className="small muted">Request sent. You can message once {person.name} connects back.</p>
            <button className="btn btn-block" disabled={busy} onClick={() => run(() => api.disconnectPerson(person.id), 'Request withdrawn')}>
              Withdraw request
            </button>
          </>
        )}
        {person.connection === 'incoming' && (
          <>
            <p className="small muted">{person.name} wants to connect.</p>
            <div className="row">
              <button className="btn btn-primary" style={{ flex: 1 }} disabled={busy} onClick={() => run(() => api.accept(person.id), `Connected with ${person.name}`)}>
                <Check size={18} /> Accept
              </button>
              <button className="btn" style={{ flex: 1 }} disabled={busy} onClick={() => run(() => api.decline(person.id), 'Request declined')}>
                <X size={18} /> Decline
              </button>
            </div>
          </>
        )}
        {person.connection === 'mutual' && (
          <>
            <button
              className="btn btn-primary btn-block"
              onClick={() => {
                onClose()
                navigate(`/chat/${person.id}`)
              }}
            >
              <MessageCircle size={18} /> Message {person.name}
            </button>
            <button className="btn btn-quiet btn-block" disabled={busy} onClick={() => run(() => api.disconnectPerson(person.id), 'Connection removed')}>
              Remove connection
            </button>
          </>
        )}
      </section>

      <hr className="rule" />

      <div className="row wrap">
        <button className="btn btn-quiet btn-small" onClick={() => setConfirmBlock(true)}>
          <Ban size={16} /> Block
        </button>
        <button className="btn btn-quiet btn-small" onClick={() => setMode('report')}>
          <Flag size={16} /> Report
        </button>
        {np && <span className="tiny faint" style={{ marginLeft: 'auto' }}>via {sourceName(np.source)}</span>}
      </div>

      <Confirm
        open={confirmBlock}
        title={`Block ${person.name}?`}
        body={`You won't see each other in rooms, on the radar, or in messages. ${person.name} isn't told. You can unblock from You → Blocked people.`}
        confirmLabel={`Block ${person.name}`}
        busy={busy}
        onConfirm={block}
        onCancel={() => setConfirmBlock(false)}
      />
    </div>
  )
}
