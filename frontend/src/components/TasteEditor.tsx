import { Plus, X } from 'lucide-react'
import { useState } from 'react'

export const SUGGESTED_ARTISTS = [
  'Prateek Kuhad',
  'The Local Train',
  'Anuv Jain',
  'Ritviz',
  'Arijit Singh',
  'A.R. Rahman',
  'Seedhe Maut',
  'Diljit Dosanjh',
  'When Chai Met Toast',
  'Taylor Swift',
  'The Weeknd',
  'Frank Ocean',
  'Tame Impala',
  'Radiohead',
  'Arctic Monkeys',
  'Kendrick Lamar',
  'SZA',
  'Fred again..',
  'Billie Eilish',
  'Khruangbin',
  'Nujabes',
  'Bon Iver',
  'Phoebe Bridgers',
  'Daft Punk',
  'Arooj Aftab',
  'Anoushka Shankar',
]

export const GENRES = [
  'indie',
  'pop',
  'hip hop',
  'desi hip hop',
  'bollywood',
  'punjabi',
  'electronic',
  'house',
  'techno',
  'r&b',
  'soul',
  'rock',
  'alt rock',
  'lo-fi',
  'jazz',
  'folk',
  'indian classical',
  'ambient',
  'metal',
]

export function TasteEditor({
  artists,
  genres,
  onChange,
}: {
  artists: string[]
  genres: string[]
  onChange: (artists: string[], genres: string[]) => void
}) {
  const [draft, setDraft] = useState('')

  const has = (a: string) => artists.some((x) => x.toLowerCase() === a.toLowerCase())

  const add = (name: string) => {
    const clean = name.trim().replace(/\s+/g, ' ')
    if (!clean || has(clean) || artists.length >= 30) return
    onChange([...artists, clean], genres)
  }

  const remove = (name: string) =>
    onChange(
      artists.filter((a) => a !== name),
      genres,
    )

  const toggleGenre = (g: string) =>
    onChange(artists, genres.includes(g) ? genres.filter((x) => x !== g) : [...genres, g].slice(0, 10))

  const suggestions = SUGGESTED_ARTISTS.filter((a) => !has(a)).slice(0, 14)

  return (
    <div className="stack-l">
      <div className="field">
        <label htmlFor="artist-input">Artists you play a lot</label>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            add(draft)
            setDraft('')
          }}
        >
          <input
            id="artist-input"
            className="input"
            value={draft}
            maxLength={80}
            autoComplete="off"
            placeholder="Type an artist and press Enter"
            onChange={(e) => setDraft(e.target.value)}
          />
          <button type="submit" className="btn" disabled={!draft.trim()} aria-label="Add artist" title="Add artist">
            <Plus size={18} /> Add
          </button>
        </form>
        <span className="field-hint">
          At least 3. {artists.length} of 30
        </span>
      </div>

      {artists.length > 0 && (
        <div className="chips" aria-label="Your artists">
          {artists.map((a) => (
            <button key={a} type="button" className="chip chip-on" onClick={() => remove(a)} aria-label={`Remove ${a}`}>
              {a} <X aria-hidden="true" />
            </button>
          ))}
        </div>
      )}

      {suggestions.length > 0 && (
        <div className="stack" style={{ gap: 'var(--s3)' }}>
          <span className="field-label">Popular picks</span>
          <div className="chips">
            {suggestions.map((a) => (
              <button key={a} type="button" className="chip" onClick={() => add(a)}>
                <Plus aria-hidden="true" /> {a}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="stack" style={{ gap: 'var(--s3)' }}>
        <span className="field-label">Genres</span>
        <div className="chips">
          {GENRES.map((g) => (
            <button key={g} type="button" className="chip" aria-pressed={genres.includes(g)} onClick={() => toggleGenre(g)}>
              {g}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
