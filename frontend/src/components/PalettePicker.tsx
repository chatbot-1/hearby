import { useEffect, useRef, useState } from 'react'
import { applyPalette, currentPalette, PALETTES, type Palette } from '../lib/palette'

function Swatch({ p, size = 28 }: { p: Palette; size?: number }) {
  return (
    <span className="swatch" style={{ width: size, height: size, background: `linear-gradient(135deg, ${p.ground} 50%, ${p.ink} 50%)` }} aria-hidden="true" />
  )
}

/** Development-only control for trying the two-colour pairs live. */
export function PalettePicker() {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(currentPalette())
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="palette" ref={ref}>
      {open && (
        <div className="palette-pop" role="menu" aria-label="Colour pairs">
          <p className="tiny muted">Colour pair (dev only)</p>
          {PALETTES.map((p) => (
            <button
              key={p.id}
              type="button"
              role="menuitemradio"
              aria-checked={active.id === p.id}
              className="palette-item"
              onClick={() => {
                applyPalette(p)
                setActive(p)
              }}
            >
              <Swatch p={p} />
              <span>{p.name}</span>
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className="palette-btn"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="Change colour pair"
        title="Change colour pair"
      >
        <Swatch p={active} size={30} />
      </button>
    </div>
  )
}
