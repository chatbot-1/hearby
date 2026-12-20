import type { ReactNode } from 'react'
import type { Person } from '../lib/types'
import { Avatar, Eq } from './bits'
import { usePersonSheet } from './PersonSheet'

/** A person as a big tile in a grid. The whole tile opens their sheet; actions sit on top. */
export function PersonTile({
  person,
  context,
  onChange,
  actions,
  meta,
  featured = false,
}: {
  person: Person
  context: string
  onChange?: () => void
  actions?: ReactNode
  meta?: ReactNode
  featured?: boolean
}) {
  const open = usePersonSheet()
  const np = person.nowPlaying
  const score = person.match?.score ?? 0
  return (
    <article className={`ptile${featured ? ' inverted ptile-featured' : ''}`}>
      <div className="ptile-top">
        <Avatar id={person.id} name={person.name} size={featured ? 84 : 64} photo={person.photo} />
        {score > 0 && (
          <span className="ptile-match" aria-label={`${Math.round(score * 100)}% taste match`}>
            {Math.round(score * 100)}
            <small>%</small>
          </span>
        )}
      </div>
      <button type="button" className="ptile-open" onClick={() => open(person, { context, onChange })}>
        <span className="ptile-name">{person.name}</span>
        {person.isDemo && <span className="prow-demo">demo</span>}
      </button>
      <div className="ptile-line">
        {np ? (
          <>
            <Eq playing={np.playing} />
            <span className="truncate">{np.title}</span>
          </>
        ) : person.vibe.artists.length > 0 ? (
          <span className="truncate">{person.vibe.artists.slice(0, 2).join(', ')}</span>
        ) : (
          <span className="faint">Quiet right now</span>
        )}
      </div>
      {meta && <div className="ptile-meta">{meta}</div>}
      {actions && <div className="ptile-actions">{actions}</div>}
    </article>
  )
}
