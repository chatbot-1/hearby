import type { ReactNode } from 'react'
import type { Person } from '../lib/types'
import { Avatar, Eq, MatchRing } from './bits'
import { usePersonSheet } from './PersonSheet'

/** One person in a list: tap anywhere to open their sheet. */
export function PersonRow({
  person,
  context,
  onChange,
  aside,
  meta,
}: {
  person: Person
  context: string
  onChange?: () => void
  aside?: ReactNode
  meta?: ReactNode
}) {
  const open = usePersonSheet()
  const np = person.nowPlaying
  return (
    <div className="prow">
      <button type="button" className="prow-main" onClick={() => open(person, { context, onChange })}>
        <Avatar id={person.id} name={person.name} size={48} photo={person.photo} />
        <span className="prow-text">
          <span className="prow-name">
            {person.name}
            {person.isDemo && <span className="prow-demo">demo</span>}
          </span>
          <span className="prow-line">
            {np ? (
              <>
                <Eq playing={np.playing} />
                <span className="truncate">
                  {np.title} <span className="faint">by</span> {np.artist}
                </span>
              </>
            ) : person.vibe.artists.length > 0 ? (
              <span className="truncate muted">Into {person.vibe.artists.slice(0, 3).join(', ')}</span>
            ) : (
              <span className="faint">Quiet right now</span>
            )}
          </span>
          {meta && <span className="prow-meta">{meta}</span>}
        </span>
        {person.match && person.match.score > 0 && <MatchRing score={person.match.score} size={48} />}
      </button>
      {aside && <div className="prow-aside">{aside}</div>}
    </div>
  )
}
