import { useMemo, useState } from 'react'
import { hashString, initials, seeded } from '../lib/util'
import type { Track } from '../lib/types'

/** Resolved value of a CSS custom property, for libraries that need a real colour. */
export function cssVar(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

/* ---------- Wordmark ---------- */

export function Logo({ size = 'm' }: { size?: 's' | 'm' | 'l' }) {
  const px = size === 'l' ? 40 : size === 's' ? 24 : 30
  return (
    <span className={`logo logo-${size}`}>
      <svg width={px} height={px} viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="20" r="5" fill="currentColor" />
        <path d="M11.5 11.5a12 12 0 0 0 0 17M28.5 11.5a12 12 0 0 1 0 17" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        <path d="M5.5 5.5a20.5 20.5 0 0 0 0 29M34.5 5.5a20.5 20.5 0 0 1 0 29" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" opacity=".55" />
      </svg>
      <span className="logo-word">hearby</span>
    </span>
  )
}

/* ---------- Equalizer ---------- */

export function Eq({ playing = true, label }: { playing?: boolean; label?: string }) {
  return (
    <span className={`eq${playing ? '' : ' paused'}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <span />
      <span />
      <span />
      <span />
    </span>
  )
}

/* ---------- Duotone album art ---------- */

/** Covers fetched ahead of time (the next songs in the queue), kept so the browser holds them ready. */
const warmArt = new Map<string, HTMLImageElement>()

export function preloadArt(urls: (string | null | undefined)[]) {
  for (const url of urls) {
    if (!url || warmArt.has(url)) continue
    const img = new Image()
    img.referrerPolicy = 'no-referrer'
    img.decoding = 'async'
    img.src = url
    warmArt.set(url, img)
    if (warmArt.size > 24) warmArt.delete(warmArt.keys().next().value as string)
  }
}

export function Art({
  track,
  className = '',
  label,
  eager = false,
}: {
  track?: Pick<Track, 'art' | 'album' | 'title'> | null
  className?: string
  label?: string
  /** On screen from the start (the deck): load right away instead of lazily. */
  eager?: boolean
}) {
  const text = label ?? track?.album ?? track?.title ?? '?'
  const src = track?.art || null
  // The cover that has finished loading and fading in. When the song changes it stays underneath, so the
  // new cover fades in over it rather than the old one sitting there next to the new title.
  const [shown, setShown] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<string | null>(null)
  const settle = (url: string) => {
    setLoaded(url)
    window.setTimeout(() => setShown(url), 220)
  }
  if (src) {
    return (
      <div className={`duo ${className}`}>
        {shown && shown !== src && <img key={shown} src={shown} alt="" referrerPolicy="no-referrer" />}
        <img
          key={src}
          src={src}
          alt=""
          className={loaded === src ? undefined : 'duo-loading'}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => settle(src)}
          onError={() => settle(src)}
        />
      </div>
    )
  }
  return (
    <div className={`duo duo-empty ${className}`}>
      <div className="duo-fallback">
        <span>{initials(text)}</span>
      </div>
    </div>
  )
}

/* ---------- Generative avatar ---------- */

type Pattern = 'rings' | 'stripes' | 'dots' | 'arcs' | 'grooves' | 'split'
const PATTERNS: Pattern[] = ['rings', 'stripes', 'dots', 'arcs', 'grooves', 'split']

/**
 * Each person is a record label: a stable pattern in the two inks, with their
 * initials on a solid centre disc. Where a photo is allowed, it is drawn in the same two inks.
 */
export function Avatar({
  id,
  name,
  size = 44,
  ring = false,
  photo,
}: {
  id: string
  name: string
  size?: number
  ring?: boolean
  /** A real photo, shown in the two inks like album art. Falls back to the pattern if it fails to load. */
  photo?: string | null
}) {
  const [broken, setBroken] = useState<string | null>(null)
  const shape = useMemo(() => {
    const rand = seeded(hashString(id))
    return {
      pattern: PATTERNS[Math.floor(rand() * PATTERNS.length)],
      inverted: rand() > 0.45,
      angle: Math.floor(rand() * 8) * 22.5,
      a: rand(),
      b: rand(),
    }
  }, [id])

  const bg = shape.inverted ? 'var(--ink)' : 'var(--ground)'
  const fg = shape.inverted ? 'var(--ground)' : 'var(--ink)'
  const label = size >= 40 ? 27 : 30
  const fs = initials(name).length > 1 ? label * 0.86 : label * 1.1

  if (photo && broken !== photo) {
    return (
      <span className={`avatar avatar-photo${ring ? ' avatar-ring' : ''}`} style={{ width: size, height: size }} aria-hidden="true">
        <img src={photo} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(photo)} />
      </span>
    )
  }

  return (
    <span className={`avatar${ring ? ' avatar-ring' : ''}`} style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 100 100" width={size} height={size}>
        <rect width="100" height="100" style={{ fill: bg }} />
        <g style={{ fill: fg, stroke: fg }} transform={`rotate(${shape.angle} 50 50)`}>
          <AvatarPattern pattern={shape.pattern} a={shape.a} b={shape.b} />
        </g>
        <circle cx="50" cy="50" r={label} style={{ fill: bg }} />
        <text
          x="50"
          y="50"
          dy="0.35em"
          textAnchor="middle"
          style={{ fill: fg, font: `800 ${fs}px var(--font-display)`, letterSpacing: '-0.04em' }}
        >
          {initials(name)}
        </text>
      </svg>
    </span>
  )
}

function AvatarPattern({ pattern, a, b }: { pattern: Pattern; a: number; b: number }) {
  switch (pattern) {
    case 'rings': {
      const cx = 20 + a * 60
      const gap = 9 + b * 5
      return (
        <>
          {Array.from({ length: 9 }, (_, i) => (
            <circle key={i} cx={cx} cy={50} r={(i + 1) * gap} fill="none" strokeWidth={gap * 0.42} />
          ))}
        </>
      )
    }
    case 'stripes': {
      const w = 6 + Math.floor(a * 6)
      return (
        <>
          {Array.from({ length: Math.ceil(160 / (w * 2)) }, (_, i) => (
            <rect key={i} x={-30 + i * w * 2} y={-30} width={w} height={160} stroke="none" />
          ))}
        </>
      )
    }
    case 'dots': {
      const step = 13 + Math.floor(a * 5)
      const r = step * (0.26 + b * 0.12)
      const n = Math.ceil(140 / step)
      return (
        <>
          {Array.from({ length: n * n }, (_, i) => (
            <circle key={i} cx={-20 + (i % n) * step} cy={-20 + Math.floor(i / n) * step} r={r} stroke="none" />
          ))}
        </>
      )
    }
    case 'arcs': {
      const gap = 10 + a * 4
      return (
        <>
          {Array.from({ length: 11 }, (_, i) => (
            <circle key={i} cx={0} cy={0} r={(i + 1) * gap} fill="none" strokeWidth={gap * 0.5} />
          ))}
        </>
      )
    }
    case 'grooves':
      return (
        <>
          {Array.from({ length: 12 }, (_, i) => (
            <circle key={i} cx={50} cy={50} r={30 + i * 3.2} fill="none" strokeWidth={1.4} />
          ))}
          <path d={`M50 50 L150 ${20 + a * 30} L150 ${60 + b * 30} Z`} stroke="none" opacity={0.9} />
        </>
      )
    case 'split':
    default:
      return (
        <>
          <rect x={-30} y={50 + (a - 0.5) * 20} width={160} height={100} stroke="none" />
          <circle cx={50} cy={50 + (a - 0.5) * 20} r={36 + b * 8} fill="none" strokeWidth={5} />
        </>
      )
  }
}

/* ---------- Match ring ---------- */

export function MatchRing({ score, size = 56 }: { score: number; size?: number }) {
  const pct = Math.round(score * 100)
  const stroke = size > 70 ? 6 : 4
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  return (
    <span className="match-ring" style={{ width: size, height: size }} role="img" aria-label={`${pct}% taste match`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" style={{ stroke: 'var(--p20)' }} strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          style={{ stroke: 'var(--ink)' }}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${(c * Math.max(0.02, score)).toFixed(2)} ${c.toFixed(2)}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span className="match-ring-num" style={{ fontSize: size > 70 ? 'var(--t-l)' : 'var(--t-xs)' }}>
        {pct}
        <small>%</small>
      </span>
    </span>
  )
}

/* ---------- Source label ---------- */

export function sourceName(source: string | null | undefined): string {
  switch (source) {
    case 'spotify':
      return 'Spotify'
    case 'lastfm':
      return 'Last.fm'
    case 'demo':
      return 'demo'
    case 'manual':
      return 'shared by hand'
    default:
      return ''
  }
}

/* ---------- Empty state ---------- */

export function Empty({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="empty">
      <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
        <circle cx="28" cy="28" r="4" fill="currentColor" />
        <circle cx="28" cy="28" r="13" fill="none" stroke="currentColor" strokeWidth="2" opacity=".6" />
        <circle cx="28" cy="28" r="25" fill="none" stroke="currentColor" strokeWidth="2" opacity=".3" />
      </svg>
      <h3>{title}</h3>
      {children && <p className="muted">{children}</p>}
      {action}
    </div>
  )
}
