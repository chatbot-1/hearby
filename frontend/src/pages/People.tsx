import { Check, DoorOpen, MessageCircle, Radar as RadarIcon, X } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Empty } from '../components/bits'
import { PersonTile } from '../components/PersonTile'
import { errorText, useToast } from '../components/Toasts'
import { api, cached } from '../lib/api'
import { usePolling } from '../lib/util'

type Tab = 'connections' | 'requests' | 'crossed'

export function People() {
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as Tab) || 'connections'
  const toast = useToast()
  const [busyId, setBusyId] = useState<string | null>(null)
  const connects = usePolling(() => api.connects(), 10000, 'people-connects', cached.connects)
  const encounters = usePolling(tab === 'crossed' ? () => api.encounters() : null, 30000, `enc:${tab}`)

  const incoming = connects.data?.incoming ?? []
  const outgoing = connects.data?.outgoing ?? []
  const mutual = [...(connects.data?.mutual ?? [])].sort((a, b) => (b.match?.score ?? 0) - (a.match?.score ?? 0))

  const respond = async (id: string, accept: boolean) => {
    setBusyId(id)
    try {
      await (accept ? api.accept(id) : api.decline(id))
      toast(accept ? 'Connected' : 'Request declined')
      await connects.reload()
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusyId(null)
    }
  }

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'connections', label: 'Connections', count: mutual.length },
    { id: 'requests', label: 'Requests', count: incoming.length },
    { id: 'crossed', label: 'Crossed paths' },
  ]

  const day = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString([], { day: 'numeric', month: 'short' })

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title">People</h1>
      </header>

      <div className="tabs" role="tablist" aria-label="People">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className="tab-btn"
            onClick={() => setParams({ tab: t.id })}
          >
            {t.label}
            {t.count ? <span className="tab-count">{t.count}</span> : null}
          </button>
        ))}
      </div>

      <div role="tabpanel">
        {connects.loading && !connects.data ? (
          <div className="pgrid">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton" style={{ height: 236, borderRadius: 'var(--r-panel)' }} />
            ))}
          </div>
        ) : tab === 'connections' ? (
          mutual.length === 0 ? (
            <Empty
              title="No connections yet"
              action={
                <div className="row wrap" style={{ justifyContent: 'center' }}>
                  <Link to="/rooms?find=1" className="btn btn-primary">
                    <DoorOpen size={18} /> Find a room
                  </Link>
                  <Link to="/radar" className="btn">
                    <RadarIcon size={18} /> Open the radar
                  </Link>
                </div>
              }
            >
              Connect in a room or on the radar. Once it’s mutual, you can chat.
            </Empty>
          ) : (
            <div className="pgrid">
              {mutual.map((p, i) => (
                <PersonTile
                  key={p.id}
                  person={p}
                  context="connections"
                  onChange={connects.reload}
                  featured={i === 0 && (p.match?.score ?? 0) > 0 && mutual.length > 2}
                  actions={
                    <Link to={`/chat/${p.id}`} className="btn btn-small">
                      <MessageCircle size={16} /> Message
                    </Link>
                  }
                />
              ))}
            </div>
          )
        ) : tab === 'requests' ? (
          <div className="stack-l">
            {incoming.length === 0 ? (
              <Empty title="No requests waiting">New requests land here.</Empty>
            ) : (
              <div className="pgrid">
                {incoming.map((p) => (
                  <PersonTile
                    key={p.id}
                    person={p}
                    context="request"
                    onChange={connects.reload}
                    actions={
                      <>
                        <button
                          type="button"
                          className="btn btn-small btn-primary"
                          disabled={busyId === p.id}
                          onClick={() => respond(p.id, true)}
                        >
                          <Check size={16} /> Accept
                        </button>
                        <button
                          type="button"
                          className="btn btn-small btn-icon"
                          aria-label={`Decline ${p.name}`}
                          title="Decline"
                          disabled={busyId === p.id}
                          onClick={() => respond(p.id, false)}
                        >
                          <X size={16} />
                        </button>
                      </>
                    }
                  />
                ))}
              </div>
            )}
            {outgoing.length > 0 && (
              <section className="stack" aria-labelledby="sent-title">
                <h2 id="sent-title" className="section-title">
                  Waiting on them
                </h2>
                <div className="pgrid">
                  {outgoing.map((p) => (
                    <PersonTile key={p.id} person={p} context="request" onChange={connects.reload} meta="Request sent" />
                  ))}
                </div>
              </section>
            )}
          </div>
        ) : encounters.loading && !encounters.data ? (
          <div className="skeleton" style={{ height: 236, borderRadius: 'var(--r-panel)' }} />
        ) : (encounters.data?.encounters.length ?? 0) === 0 ? (
          <Empty title="No crossed paths yet">People from your rooms and the radar stay here for 30 days.</Empty>
        ) : (
          <div className="pgrid">
            {encounters.data!.encounters.map((e) => (
              <PersonTile
                key={`${e.person.id}-${e.day}-${e.context}`}
                person={e.person}
                context="crossed"
                onChange={() => void encounters.reload()}
                meta={`${e.context}, ${day(e.day)}`}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
