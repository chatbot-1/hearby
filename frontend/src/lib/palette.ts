/**
 * Two-colour palettes. The whole UI is built from --ground and --ink and
 * mixes of the two, so swapping a pair recolours everything.
 */
export interface Palette {
  id: string
  name: string
  ground: string
  ink: string
}

export const PALETTES: Palette[] = [
  { id: 'spotify', name: 'Spotify green on black', ground: '#121212', ink: '#1ed760' },
  { id: 'volt', name: 'Lemon on violet', ground: '#1e0a3c', ink: '#ffe94a' },
  { id: 'ice', name: 'Ice on midnight', ground: '#071330', ink: '#a6f2ff' },
  { id: 'coral', name: 'Coral on deep teal', ground: '#05292d', ink: '#ff9b85' },
  { id: 'chalk', name: 'Chalk on cobalt', ground: '#1435c4', ink: '#f3efe4' },
  { id: 'blush', name: 'Blush on ultramarine', ground: '#2a22c9', ink: '#ffb3d6' },
  { id: 'apricot', name: 'Apricot on oxblood', ground: '#3b0a12', ink: '#ffd0a6' },
]

export const DEFAULT_PALETTE = PALETTES[0]
export const PALETTE_EVENT = 'hearby:palette'
const KEY = 'hearby.palette'

export function currentPalette(): Palette {
  const id = localStorage.getItem(KEY)
  return PALETTES.find((p) => p.id === id) ?? DEFAULT_PALETTE
}

export function applyPalette(p: Palette, persist = true): void {
  const root = document.documentElement
  root.style.setProperty('--c-dark', p.ground)
  root.style.setProperty('--c-light', p.ink)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', p.ground)
  if (persist) localStorage.setItem(KEY, p.id)
  window.dispatchEvent(new Event(PALETTE_EVENT))
}

export function initPalette(): void {
  applyPalette(currentPalette(), false)
}
