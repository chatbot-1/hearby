import { ArrowLeft, SendHorizontal } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Avatar, Empty, Eq } from '../components/bits'
import { usePersonSheet } from '../components/PersonSheet'
import { errorText, useToast } from '../components/Toasts'
import { api, ApiError } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { Person } from '../lib/types'
import { clockTime, usePolling } from '../lib/util'
import '../styles/chat.css'

export function Chat() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const openPerson = usePersonSheet()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const { data, error, loading, reload } = usePolling(() => api.chat(id), 3000, id)
  const count = data?.messages.length ?? 0

  useLayoutEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [count])

  useEffect(() => {
    setText('')
  }, [id])

  if (loading && !data) {
    return (
      <div className="page chat">
        <div className="skeleton" style={{ height: 64 }} />
      </div>
    )
  }

  if (error && !data) {
    const locked = error instanceof ApiError && error.status === 403
    return (
      <div className="page">
        <Empty
          title={locked ? 'Messages open after a mutual connect' : 'Couldn’t open this chat'}
          action={
            <Link to="/people" className="btn btn-primary">
              Back to People
            </Link>
          }
        >
          {locked ? 'You can message someone once you have both chosen to connect.' : errorText(error)}
        </Empty>
      </div>
    )
  }

  if (!data) return null
  const { person, messages } = data
  const np = person.nowPlaying

  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    const body = text.trim()
    if (!body) return
    setSending(true)
    try {
      await api.sendMessage(person.id, body)
      setText('')
      await reload()
    } catch (err) {
      toast(errorText(err), 'error')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="chat">
      <header className="chat-head">
        <button type="button" className="btn btn-icon" onClick={() => navigate('/people')} aria-label="Back to People" title="Back">
          <ArrowLeft size={20} />
        </button>
        <button
          type="button"
          className="chat-who"
          onClick={() => openPerson(person, { context: 'chat', onChange: () => void reload() })}
          aria-label={`Open ${person.name}’s profile`}
        >
          <Avatar id={person.id} name={person.name} size={40} photo={person.photo} />
          <span className="stack" style={{ gap: 0, minWidth: 0 }}>
            <strong>{person.name}</strong>
            {np ? (
              <span className="tiny muted row truncate" style={{ gap: 6 }}>
                <Eq playing={np.playing} /> {np.title}, {np.artist}
              </span>
            ) : (
              <span className="tiny muted">Connected</span>
            )}
          </span>
        </button>
      </header>

      <div className="chat-list" ref={listRef} aria-live="polite">
        <ChatIntro person={person} />
        {messages.length === 0 ? (
          <p className="chat-start muted">Say hi.</p>
        ) : (
          messages.map((m, i) => {
            const prev = messages[i - 1]
            const grouped = prev && prev.fromMe === m.fromMe
            return (
              <div key={m.id} className={`msg${m.fromMe ? ' msg-me' : ''}${grouped ? ' msg-grouped' : ''}`}>
                <p className="msg-bubble">{m.text}</p>
                {!messages[i + 1] || messages[i + 1].fromMe !== m.fromMe ? <span className="msg-time tiny faint">{clockTime(m.createdAt)}</span> : null}
              </div>
            )
          })
        )}
      </div>

      <form className="chat-compose" onSubmit={send}>
        <label htmlFor="msg" className="visually-hidden">
          Message {person.name}
        </label>
        <input
          id="msg"
          className="input"
          value={text}
          maxLength={500}
          autoComplete="off"
          placeholder={`Message ${person.name}`}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="btn btn-primary btn-icon chat-send" disabled={sending || !text.trim()} aria-label="Send message" title="Send">
          <SendHorizontal size={20} />
        </button>
      </form>
    </div>
  )
}

/** Why you two connected: both records side by side, the match, and what you share. */
function ChatIntro({ person }: { person: Person }) {
  const { me } = useAuth()
  const m = person.match
  return (
    <div className="chat-intro">
      <div className="chat-intro-pair" aria-hidden="true">
        {me && <Avatar id={me.id} name={me.name} size={72} photo={me.showPhoto ? me.photo : null} />}
        <Avatar id={person.id} name={person.name} size={72} photo={person.photo} />
      </div>
      {m && m.score > 0 ? (
        <>
          <strong className="chat-intro-score">{Math.round(m.score * 100)}% match</strong>
          {m.sharedArtists.length + m.sharedGenres.length > 0 && (
            <div className="chips" style={{ justifyContent: 'center' }}>
              {[...m.sharedArtists.slice(0, 4), ...m.sharedGenres.slice(0, 2)].map((a) => (
                <span key={a} className="chip">
                  {a}
                </span>
              ))}
            </div>
          )}
        </>
      ) : (
        <strong className="chat-intro-score">You and {person.name}</strong>
      )}
    </div>
  )
}
