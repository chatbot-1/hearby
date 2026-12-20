import { Avatar } from './bits'

export interface Blip {
  who: string
  what: string
  x: number
  y: number
  match?: number
}

export const HERO_BLIPS: Blip[] = [
  { who: 'Arjun', what: 'Seedhe Maut', x: 40, y: 11, match: 31 },
  { who: 'Zoya', what: 'Fred again..', x: 60, y: 82, match: 54 },
  { who: 'Kabir', what: 'Prateek Kuhad', x: 77, y: 9, match: 72 },
  { who: 'Mira', what: 'Khruangbin', x: 89, y: 46, match: 64 },
  { who: 'Neel', what: 'Tame Impala', x: 15, y: 10, match: 47 },
  { who: 'Tara', what: 'Arooj Aftab', x: 84, y: 90, match: 38 },
]

export const SIDE_BLIPS: Blip[] = [
  { who: 'Riya', what: 'Arijit Singh', x: 30, y: 18, match: 58 },
  { who: 'Mira', what: 'Khruangbin', x: 66, y: 34, match: 64 },
  { who: 'Neel', what: 'Arctic Monkeys', x: 34, y: 52, match: 41 },
  { who: 'Zoya', what: 'Fred again..', x: 64, y: 66, match: 54 },
  { who: 'Kabir', what: 'The Local Train', x: 38, y: 82, match: 72 },
  { who: 'Tara', what: 'Arooj Aftab', x: 66, y: 10, match: 38 },
]

/** Listeners popping in and out, one after another. Positions are decorative, never a location. */
export function Blips({ items, className = '' }: { items: Blip[]; className?: string }) {
  return (
    <div className={`blips ${className}`} aria-hidden="true">
      {items.map((b, i) => (
        <span key={`${b.who}-${i}`} className="blip" style={{ left: `${b.x}%`, top: `${b.y}%`, animationDelay: `${i * 2.1 - 9}s` }}>
          <Avatar id={`demo_${b.who.toLowerCase()}`} name={b.who} size={34} />
          <span className="blip-text">
            <span className="blip-who">{b.who}</span>
            <span className="blip-what">{b.what}</span>
          </span>
          {b.match !== undefined && <span className="blip-match">{b.match}%</span>}
        </span>
      ))}
    </div>
  )
}
