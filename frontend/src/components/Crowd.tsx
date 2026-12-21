import { useEffect, useRef, useState } from 'react'
import { Avatar } from './bits'

export interface CrowdPerson {
  name: string
  artist: string
  match: number
}

/*
  The landing story, drawn as a halftone crowd: one dot per listener.

  Hero: every dot ticks to its own tempo, parties drift through as blobs
  beating together, and a couple of listeners pop up, always clear of the words.
  Scroll: a scan frame closes in and the crowd flies together into a real room QR code.
  Scroll on: the code breaks back into the crowd, and listeners fade to empty
  seats as the radar countdown runs out.

  The pointer is "you": the crowd swells around it, and resting it in the
  hero pops someone up. Dot positions are decoration, never a location.
*/

/** Scroll timeline for the story section, 0..1. The page copy fades on the same marks,
    and each hand-off is short so there's always something to read. */
export const STORY = {
  heroOut: [0.02, 0.07],
  toQr: [0.04, 0.24],
  roomIn: [0.07, 0.12],
  roomOut: [0.45, 0.5],
  fromQr: [0.45, 0.535],
  radarIn: [0.5, 0.55],
  countdown: [0.56, 0.9],
} as const

/** The scan frame around the code: closes in as the flight starts, lets go as the code breaks */
const FRAME_IN = [0.06, 0.13] as const
const FRAME_OUT = [0.45, 0.5] as const

const COUNTDOWN_FROM = 47 * 60 + 12

interface Dot {
  gx: number
  gy: number
  tone: number
  bpm: number
  phase: number
  born: number
  /** Under the hero words: steps aside as they arrive */
  q0: boolean
  ex: number
  ey: number
  /** Under the radar words */
  q2: boolean
  /** Part of the QR code */
  qr: boolean
  qx: number
  qy: number
  /** Stagger for the flight, 0..1 */
  k: number
  curve: number
  /** When it disappears in the countdown, 0..1 */
  fade: number
  sx: number
  sy: number
  swell: number
}

interface Party {
  x: number
  y: number
  vx: number
  vy: number
  r: number
  bpm: number
  phase: number
}

interface Rect {
  l: number
  t: number
  r: number
  b: number
}

interface Pop {
  key: number
  dot: number
  who: CrowdPerson
  below: boolean
  shift: number
  rect: Rect
  until: number
  hovered: boolean
  leaving: boolean
}

/** Room for a pop card when placing it: a little wider than the widest card */
const CARD_W = 272
const CARD_H = 48
const STEM = 18
/** How far a pop card keeps from the words and buttons */
const POP_GAP = 48
const POP_GAP_SMALL = 24
/** On wide screens pops stay this far right of the copy */
const POP_COLUMN_GAP = 96
/** An empty seat once someone's gone: a faint, even grid */
const SEAT_R = 1
const SEAT_A = 0.2
const PART_START = 0.35
const PART_END = 1.5
const BUCKETS = 7
const TAU = Math.PI * 2

const frac = (n: number) => n - Math.floor(n)
const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n)
const easeOut = (n: number) => 1 - Math.pow(1 - n, 3)
const easeInOut = (n: number) => (n < 0.5 ? 4 * n * n * n : 1 - Math.pow(-2 * n + 2, 3) / 2)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const span = (p: number, [a, b]: readonly [number, number]) => clamp01((p - a) / (b - a))
const overlaps = (a: Rect, b: Rect) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t
const inside = (x: number, y: number, q: Rect) => x > q.l && x < q.r && y > q.t && y < q.b

function clock(seconds: number) {
  const s = Math.max(0, Math.round(seconds))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/** Dark modules of the QR code rendered (hidden) in the host, read from its SVG path. */
function readQr(host: Element): boolean[][] | null {
  const svg = host.querySelector('[data-qr] svg')
  const n = Number(svg?.getAttribute('viewBox')?.split(' ')[2])
  const d = svg?.querySelectorAll('path')[1]?.getAttribute('d')
  if (!n || !d) return null
  const grid = Array.from({ length: n }, () => Array<boolean>(n).fill(false))
  for (const m of d.matchAll(/M(\d+)[ ,](\d+)\s*h(\d+)/g)) {
    const x = Number(m[1])
    const y = Number(m[2])
    for (let i = 0; i < Number(m[3]); i++) if (grid[y]) grid[y][x + i] = true
  }
  return grid
}

function build(w: number, h: number, zones: { q0: Rect[]; q2: Rect[] }, pitch: number, qr: boolean[][] | null, small: boolean, seen = h) {
  const rowH = pitch * 0.866
  const k1 = Math.random() * 10
  const k2 = Math.random() * 10
  const k3 = Math.random() * 10
  // The crowd is thickest around one spot opposite the words, where the pops land:
  // right of the copy on wide screens, between the headline and the buttons on phones
  const fx = small ? w * 0.62 : w * 0.75
  const fy = small ? h * 0.56 : h * 0.5
  const reachF = Math.max(w, h) * 0.62
  const dots: Dot[] = []

  for (let row = 0; row * rowH < h + rowH; row++) {
    const y = row * rowH + rowH * 0.4
    const offset = row % 2 ? pitch / 2 : 0
    for (let col = 0; col * pitch < w + pitch; col++) {
      const x = col * pitch + offset + pitch * 0.25
      if (x > w - 2 || y > h - 2) continue
      const waves = 0.5 + 0.34 * Math.sin(x * 0.0058 + k1) * Math.cos(y * 0.0074 + k2) + 0.2 * Math.sin((x - y) * 0.0041 + k3)
      const focus = Math.pow(clamp01(1 - Math.hypot(x - fx, y - fy) / reachF), 1.6)
      const tone = clamp01(waves * 0.62 + focus * 0.62 - 0.08 + (Math.random() - 0.5) * 0.14)
      const zone0 = zones.q0.find((q) => inside(x, y, q))
      let ex = 0
      let ey = 0
      if (zone0) {
        const cy = (zone0.t + zone0.b) / 2
        ey = (y < cy ? -1 : 1) * (22 + Math.random() * 40)
        ex = (Math.random() - 0.5) * 24
      }
      dots.push({
        gx: x,
        gy: y,
        tone,
        bpm: 70 + Math.random() * 60,
        phase: Math.random(),
        born: 0.05 + (x / w) * 0.55 + Math.random() * 0.25,
        q0: Boolean(zone0),
        ex,
        ey,
        q2: zones.q2.some((q) => inside(x, y, q)),
        qr: false,
        qx: x,
        qy: y,
        k: 0,
        curve: 0,
        fade: 0.02 + Math.random() * 0.98,
        sx: x,
        sy: y,
        swell: 0,
      })
    }
  }

  // Fly the nearest dots into the QR code's dark modules
  if (qr) {
    const n = qr.length
    // Sized to the part of the stage on screen: a phone on its side shows less than the stage's minimum height
    const size = small ? Math.min(w * 0.74, seen * 0.4) : Math.min(seen * 0.6, w * 0.36)
    const cx = small ? w / 2 : w * 0.71
    const cy = small ? seen * 0.33 : seen * 0.53
    const mod = size / n
    const cells: { x: number; y: number }[] = []
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr[y][x]) cells.push({ x: cx - size / 2 + (x + 0.5) * mod, y: cy - size / 2 + (y + 0.5) * mod })

    const pool = dots
      .map((d, i) => ({ i, dist: Math.hypot(d.gx - cx, d.gy - cy) }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, cells.length)
    // Match by angle around the centre so paths don't cross much
    const angle = (x: number, y: number) => Math.atan2(y - cy, x - cx)
    pool.sort((a, b) => angle(dots[a.i].gx, dots[a.i].gy) - angle(dots[b.i].gx, dots[b.i].gy))
    cells.sort((a, b) => angle(a.x, a.y) - angle(b.x, b.y))
    pool.forEach(({ i }, j) => {
      const d = dots[i]
      d.qr = true
      d.qx = cells[j].x
      d.qy = cells[j].y
      d.k = Math.random()
      d.curve = (Math.random() - 0.5) * 120
    })
    return { dots, mod, code: { cx, cy, size } }
  }
  return { dots, mod: 0, code: null }
}

/** A camera's scan frame: four corners around the code */
function drawFrame(ctx: CanvasRenderingContext2D, code: { cx: number; cy: number; size: number }, mod: number, scale: number, width: number) {
  const half = (code.size / 2 + mod * 1.6) * scale
  const arm = Math.max(18, code.size * 0.12)
  const x0 = code.cx - half
  const y0 = code.cy - half
  const x1 = code.cx + half
  const y1 = code.cy + half
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(x0, y0 + arm)
  ctx.lineTo(x0, y0)
  ctx.lineTo(x0 + arm, y0)
  ctx.moveTo(x1 - arm, y0)
  ctx.lineTo(x1, y0)
  ctx.lineTo(x1, y0 + arm)
  ctx.moveTo(x1, y1 - arm)
  ctx.lineTo(x1, y1)
  ctx.lineTo(x1 - arm, y1)
  ctx.moveTo(x0 + arm, y1)
  ctx.lineTo(x0, y1)
  ctx.lineTo(x0, y1 - arm)
  ctx.stroke()
}

function makeParties(w: number, h: number, small: boolean): Party[] {
  return Array.from({ length: small ? 3 : 5 }, () => {
    const a = Math.random() * TAU
    const speed = 8 + Math.random() * 12
    return {
      x: Math.random() * w,
      y: Math.random() * h,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed,
      r: (small ? 70 : 110) + Math.random() * (small ? 50 : 90),
      bpm: 100 + Math.random() * 28,
      phase: Math.random(),
    }
  })
}

export function Crowd({ people, maxPops = 2, every = 2800 }: { people: CrowdPerson[]; maxPops?: number; every?: number }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const youRef = useRef<HTMLDivElement>(null)
  const popEls = useRef(new Map<number, HTMLDivElement>())
  const dotsRef = useRef<Dot[]>([])
  const popsRef = useRef<Pop[]>([])
  const [pops, setPops] = useState<Pop[]>([])

  useEffect(() => {
    const root = rootRef.current
    const canvas = canvasRef.current
    const host = root?.parentElement
    const story = root?.closest<HTMLElement>('.story') ?? null
    const ctx = canvas?.getContext('2d')
    if (!root || !canvas || !host || !ctx) return

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches
    const countdownEl = host.querySelector<HTMLElement>('[data-countdown]')
    let w = 0
    let h = 0
    /** The size the dots were laid out for. Measuring again (a font swap) must not hide a real resize. */
    let builtW = 0
    let builtH = 0
    let dpr = 1
    let small = false
    let pitch = 24
    let mod = 0
    let code: { cx: number; cy: number; size: number } | null = null
    let zones: { q0: Rect[]; q2: Rect[] } = { q0: [], q2: [] }
    /** Hero words and buttons with a margin around them: pops never land here */
    let calm: Rect[] = []
    /** On wide screens pops stay right of the copy */
    let popMinX = 0
    let parties: Party[] = []
    let ink = '#1ed760'
    let t0 = performance.now()
    let last = t0
    let raf = 0
    let visible = true
    let nextSpawn = 0
    let restAt = 0
    let keySeq = 0
    let progress = 0
    let shownClock = ''
    let personSeq = Math.floor(Math.random() * people.length)
    const rest = { x: -999, y: -999 }
    const ptr = { x: -999, y: -999, nx: 0, ny: 0, inside: false, onControl: false, dirty: false }
    const par = { x: 0, y: 0 }
    const timers = new Set<number>()

    const commit = () => setPops([...popsRef.current])
    const cap = () => (small ? Math.min(maxPops, 1) : maxPops)
    const inHero = () => progress < STORY.heroOut[0]

    /* ---------- Scroll progress through the story ---------- */

    const readProgress = () => {
      if (!story) return
      const box = story.getBoundingClientRect()
      const total = box.height - window.innerHeight
      progress = total > 0 ? clamp01(-box.top / total) : 0
      story.style.setProperty('--p', progress.toFixed(4))
      // How far the crowd has flown into the code: the room code's letters fill in on it
      story.style.setProperty('--q', span(progress, STORY.toQr).toFixed(3))
      story.dataset.chapter = progress < STORY.heroOut[1] ? '0' : progress < STORY.roomOut[1] ? '1' : '2'
      if (countdownEl) {
        const left = 1 - span(progress, STORY.countdown)
        countdownEl.closest<HTMLElement>('.chapter-clock')?.toggleAttribute('data-off', left <= 0)
        const text = clock(COUNTDOWN_FROM * left)
        if (text !== shownClock) {
          shownClock = text
          countdownEl.textContent = text
        }
      }
    }

    /* ---------- Layout ---------- */

    const measure = () => {
      const box = root.getBoundingClientRect()
      w = box.width
      h = box.height
      small = w < 760
      pitch = small ? 19 : 23
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      const pad = small ? 8 : 14
      const gap = small ? POP_GAP_SMALL : POP_GAP
      const q0: Rect[] = []
      const q2: Rect[] = []
      calm = []
      popMinX = 0
      for (const el of Array.from(host.querySelectorAll<HTMLElement>('[data-quiet]'))) {
        const r = el.getBoundingClientRect()
        const l = r.left - box.left
        const t = r.top - box.top
        const rect = { l: l - pad, t: t - pad, r: l + r.width + pad, b: t + r.height + pad }
        // data-quiet="0 2" names chapters; a bare data-quiet (React writes "true") means the hero copy
        const value = el.dataset.quiet
        const hero = !value || value === 'true'
        const which = hero ? ['0'] : value.split(' ')
        if (which.includes('0')) {
          q0.push(rect)
          calm.push({ l: l - gap, t: t - gap, r: l + r.width + gap, b: t + r.height + gap })
        }
        if (which.includes('2')) q2.push(rect)
        if (hero && !small) popMinX = Math.max(popMinX, l + r.width + POP_COLUMN_GAP)
      }
      zones = { q0, q2 }
      ink = getComputedStyle(root).getPropertyValue('--ink').trim() || ink
    }

    const rebuild = (fresh: boolean) => {
      measure()
      builtW = w
      builtH = h
      const built = build(w, h, zones, pitch, readQr(host), small, Math.min(h, window.innerHeight))
      dotsRef.current = built.dots
      mod = built.mod
      code = built.code
      parties = makeParties(w, h, small)
      if (fresh) t0 = performance.now()
      else for (const d of dotsRef.current) d.born = 0
      popsRef.current = []
      commit()
      nextSpawn = performance.now() + (fresh && !reduce ? 1200 : 0)
      readProgress()
      if (reduce) {
        if (inHero()) for (let i = 0; i < 3; i++) spawn(performance.now(), Infinity)
        draw(performance.now())
      }
    }

    /* ---------- Pops (hero only) ---------- */

    const nextPerson = () => {
      const showing = new Set(popsRef.current.filter((p) => !p.leaving).map((p) => p.who.name))
      for (let i = 0; i < people.length; i++) {
        personSeq = (personSeq + 1) % people.length
        if (!showing.has(people[personSeq].name)) return people[personSeq]
      }
      return people[personSeq]
    }

    const place = (x: number, y: number) => {
      const cw = Math.min(CARD_W, w - 16)
      const make = (below: boolean) => {
        let shift = 0
        const left = x - cw / 2
        if (left < 12) shift = 12 - left
        if (left + cw > w - 12) shift = w - 12 - (left + cw)
        const t = below ? y + STEM : y - STEM - CARD_H
        return { below, shift, rect: { l: left + shift, r: left + shift + cw, t, b: t + CARD_H } }
      }
      const above = make(false)
      const below = make(true)
      const fits = (s: typeof above) =>
        s.rect.t > 70 && s.rect.b < h - 4 && s.rect.l > popMinX && !calm.some((q) => overlaps(s.rect, q))
      if (fits(above)) return { ...above, ok: true }
      if (fits(below)) return { ...below, ok: true }
      return { ...(above.rect.t > 4 ? above : below), ok: false }
    }

    const leave = (p: Pop) => {
      if (p.leaving) return
      p.leaving = true
      commit()
      const id = window.setTimeout(() => {
        timers.delete(id)
        popsRef.current = popsRef.current.filter((x) => x !== p)
        commit()
      }, 280)
      timers.add(id)
    }

    const add = (i: number, until: number, hovered: boolean) => {
      const d = dotsRef.current[i]
      const { ok: _ok, ...spot } = place(d.sx, d.sy)
      for (const other of popsRef.current) if (!other.leaving && overlaps(other.rect, spot.rect)) leave(other)
      const pop: Pop = { key: ++keySeq, dot: i, who: nextPerson(), until, hovered, leaving: false, ...spot }
      popsRef.current = [...popsRef.current, pop]
      const showing = popsRef.current.filter((p) => !p.leaving)
      const over = showing.length - (cap() + (hovered ? 1 : 0))
      for (const old of showing.filter((p) => p !== pop).slice(0, Math.max(0, over))) leave(old)
      commit()
    }

    const poppable = (d: Dot, t: number) =>
      !d.q0 && t - d.born > 0.4 && d.sx > popMinX && !calm.some((q) => inside(d.sx, d.sy, q))

    const spawn = (now: number, life: number) => {
      const t = reduce ? 99 : (now - t0) / 1000
      const dots = dotsRef.current
      const showing = popsRef.current.filter((p) => !p.leaving)
      if (showing.length >= cap() || !dots.length) return
      for (let tries = 0; tries < 80; tries++) {
        const i = Math.floor(Math.random() * dots.length)
        const d = dots[i]
        if (!poppable(d, t) || d.sx < 28 || d.sx > w - 28 || d.sy < 16 || d.sy > h - 16) continue
        const spot = place(d.sx, d.sy)
        if (!spot.ok) continue
        const grow = 28
        if (showing.some((p) => overlaps({ l: p.rect.l - grow, t: p.rect.t - grow, r: p.rect.r + grow, b: p.rect.b + grow }, spot.rect))) continue
        add(i, now + life, false)
        return
      }
    }

    const hover = (now: number) => {
      const t = (now - t0) / 1000
      const dots = dotsRef.current
      const over = (p: Pop) => {
        const d = dots[p.dot]
        const onCard = ptr.x > p.rect.l - 8 && ptr.x < p.rect.r + 8 && ptr.y > p.rect.t - 8 && ptr.y < p.rect.b + 8
        return ptr.inside && !ptr.onControl && (onCard || Math.hypot(d.sx - ptr.x, d.sy - ptr.y) < 36)
      }
      // A card you're pointing at stays until you move off it
      for (const p of popsRef.current) {
        if (p.leaving) continue
        if (over(p)) {
          if (!p.hovered && ptr.x > p.rect.l && ptr.x < p.rect.r && ptr.y > p.rect.t && ptr.y < p.rect.b) {
            p.hovered = true
            p.until = Infinity
          }
        } else if (p.hovered) {
          p.hovered = false
          p.until = now + 900
        }
      }
      // Only a resting pointer pops someone, so moving across the page stays calm
      if (!inHero() || !ptr.inside || ptr.onControl || now - restAt < 550) return
      if (popsRef.current.some((p) => p.hovered && !p.leaving)) return
      let best = -1
      let bestD = pitch * 0.6
      for (let i = 0; i < dots.length; i++) {
        const d = dots[i]
        const dx = d.sx - ptr.x
        const dy = d.sy - ptr.y
        if (Math.abs(dx) > bestD || Math.abs(dy) > bestD || !poppable(d, t)) continue
        const dist = Math.hypot(dx, dy)
        if (dist < bestD) {
          bestD = dist
          best = i
        }
      }
      if (best < 0) return
      const existing = popsRef.current.find((p) => p.dot === best && !p.leaving)
      if (existing) {
        existing.hovered = true
        existing.until = Infinity
        return
      }
      if (popsRef.current.some((p) => !p.leaving && ptr.x > p.rect.l && ptr.x < p.rect.r && ptr.y > p.rect.t && ptr.y < p.rect.b)) return
      if (!place(dots[best].sx, dots[best].sy).ok) return
      add(best, Infinity, true)
    }

    /* ---------- Drawing ---------- */

    const paths: Path2D[] = []

    const draw = (now: number) => {
      const t = reduce ? 99 : (now - t0) / 1000
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      par.x += (ptr.nx - par.x) * 0.05
      par.y += (ptr.ny - par.y) * 0.05
      // One bad number would hide the whole crowd until the page reloads
      if (!Number.isFinite(par.x) || !Number.isFinite(par.y)) par.x = par.y = 0

      if (!reduce) {
        for (const p of parties) {
          p.x += p.vx * dt
          p.y += p.vy * dt
          if (p.x < -p.r * 0.3 || p.x > w + p.r * 0.3) p.vx *= -1
          if (p.y < -p.r * 0.3 || p.y > h + p.r * 0.3) p.vy *= -1
        }
      }
      const partyEnv = parties.map((p) => (reduce ? 0.3 : Math.exp(-frac(t * (p.bpm / 60) + p.phase) * 5)))
      const roomEnv = reduce ? 0 : Math.exp(-frac(t * (118 / 60)) * 5)
      const popped = new Set(popsRef.current.filter((p) => !p.leaving).map((p) => p.dot))
      const reach = small ? 110 : 160
      const lensMax = pitch * 0.34
      const part = easeOut(clamp01((t - PART_START) / (PART_END - PART_START)))

      // Story weights
      let gIn = span(progress, STORY.toQr)
      let gOut = span(progress, STORY.fromQr)
      if (reduce) {
        gIn = gIn < 0.5 ? 0 : 1
        gOut = gOut < 0.5 ? 0 : 1
      }
      const qrMix = gIn * (1 - gOut)
      const tm = span(progress, STORY.countdown)
      // The radar words arrive while the code is still breaking up: keep the flying dots off them
      const radarWords = reduce ? (progress >= STORY.radarIn[0] ? 1 : 0) : span(progress, STORY.radarIn)
      const heroHide = part * (1 - gIn)

      for (let b = 0; b < BUCKETS; b++) paths[b] = new Path2D()
      const halos = new Path2D()
      const cores = new Path2D()

      const dots = dotsRef.current
      for (let i = 0; i < dots.length; i++) {
        const d = dots[i]
        const life = reduce ? 1 : clamp01((t - d.born) / 0.5)
        if (life <= 0) continue

        let x = d.gx + par.x * (0.4 + d.tone) * 10
        let y = d.gy + par.y * (0.4 + d.tone) * 8
        let hide = 0
        if (d.q0) {
          x += d.ex * heroHide
          y += d.ey * heroHide
          hide = heroHide
        }
        if (d.q2) hide = Math.max(hide, gOut)

        // Flight into the code and back
        let fly = 0
        if (d.qr && qrMix > 0) {
          const wi = reduce ? gIn : easeInOut(clamp01((gIn - d.k * 0.4) / 0.6))
          const wo = reduce ? gOut : easeInOut(clamp01((gOut - d.k * 0.4) / 0.6))
          fly = wi * (1 - wo)
          const bend = Math.sin(Math.PI * fly) * d.curve
          x = lerp(x, d.qx, fly) + bend
          y = lerp(y, d.qy, fly) - bend * 0.4
          if (d.q0) hide *= 1 - fly
          if (radarWords > 0 && zones.q2.some((q) => inside(x, y, q))) hide = Math.max(hide, Math.min(1, radarWords * 3))
        }
        d.sx = x
        d.sy = y

        if (popped.has(i)) {
          const env = reduce ? 0 : Math.exp(-frac(t * (d.bpm / 60) + d.phase) * 6)
          halos.moveTo(x + 12 + env * 4, y)
          halos.arc(x, y, 12 + env * 4, 0, TAU)
          cores.moveTo(x + 5 + env * 1.5, y)
          cores.arc(x, y, 5 + env * 1.5, 0, TAU)
          continue
        }

        let crowd = 0
        let hit = 0
        for (let p = 0; p < parties.length; p++) {
          const q = parties[p]
          const dx = x - q.x
          const dy = y - q.y
          if (Math.abs(dx) > q.r || Math.abs(dy) > q.r) continue
          const k = 1 - Math.hypot(dx, dy) / q.r
          if (k <= 0) continue
          const kk = k * k
          if (kk > crowd) {
            crowd = kk
            hit = partyEnv[p]
          }
        }

        const own = reduce ? 0 : Math.exp(-frac(t * (d.bpm / 60) + d.phase) * 7)
        const near = ptr.inside && !ptr.onControl ? Math.pow(Math.max(0, 1 - Math.hypot(x - ptr.x, y - ptr.y) / reach), 1.6) : 0
        d.swell += (near - d.swell) * 0.16

        let r = 0.55 + d.tone * 1.95 + own * 0.5 + crowd * (1.5 + hit * 3.4) + d.swell * lensMax
        let a = 0.13 + d.tone * 0.52 + crowd * (0.3 + hit * 0.35) + d.swell * 0.55

        if (d.qr) {
          // In the code every dot is a solid module, beating with the room
          r = lerp(r, mod * 0.44 * (1 + roomEnv * 0.06), fly)
          a = lerp(a, 1, fly)
        } else {
          r *= 1 - 0.35 * qrMix
          a *= 1 - 0.62 * qrMix
        }

        // The radar countdown: people drop off one by one, leaving an even field of empty seats
        if (gOut > 0) {
          const stay = lerp(1, clamp01((d.fade - tm) / 0.05), gOut)
          r = lerp(SEAT_R, r, stay)
          a = lerp(SEAT_A, a, stay)
        }

        r *= 0.35 + 0.65 * easeOut(life)
        a = clamp01(a * life * (1 - hide))
        if (a < 0.03 || r < 0.2) continue
        const bucket = Math.min(BUCKETS - 1, Math.floor(a * BUCKETS))
        paths[bucket].moveTo(x + r, y)
        paths[bucket].arc(x, y, r, 0, TAU)
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = ink
      for (let b = 0; b < BUCKETS; b++) {
        ctx.globalAlpha = (b + 0.75) / BUCKETS
        ctx.fill(paths[b])
      }
      ctx.globalAlpha = 0.18
      ctx.fill(halos)
      ctx.globalAlpha = 1
      ctx.fill(cores)

      // The scan frame: it closes in on the code as the crowd flies in, and lets go as it breaks
      if (code) {
        let frameIn = span(progress, FRAME_IN)
        let frameOut = span(progress, FRAME_OUT)
        if (reduce) {
          frameIn = frameIn < 0.5 ? 0 : 1
          frameOut = frameOut < 0.5 ? 0 : 1
        }
        const show = frameIn * (1 - frameOut)
        if (show > 0.01) {
          ctx.strokeStyle = ink
          ctx.globalAlpha = show
          drawFrame(ctx, code, mod, 1 + 0.16 * (1 - easeOut(frameIn)) + 0.08 * easeInOut(frameOut), small ? 2 : 2.5)
          ctx.globalAlpha = 1
        }
      }

      for (const p of popsRef.current) {
        const el = popEls.current.get(p.key)
        const d = dots[p.dot]
        if (el && d) el.style.transform = `translate3d(${d.sx}px, ${d.sy}px, 0)`
      }

      const you = youRef.current
      if (you) {
        you.style.transform = `translate3d(${ptr.x}px, ${ptr.y}px, 0)`
        you.classList.toggle('on', ptr.inside && !ptr.onControl)
      }
    }

    const frame = (now: number) => {
      raf = 0
      if (!visible || document.hidden) return
      if (ptr.dirty || ptr.inside) {
        ptr.dirty = false
        hover(now)
      }
      if (inHero()) {
        if (now >= nextSpawn) {
          spawn(now, 5200)
          nextSpawn = now + every * (0.75 + Math.random() * 0.5)
        }
        for (const p of popsRef.current) if (!p.leaving && !p.hovered && now > p.until) leave(p)
      } else {
        for (const p of popsRef.current) leave(p)
        nextSpawn = now + 600
      }
      draw(now)
      raf = requestAnimationFrame(frame)
    }

    const start = () => {
      if (reduce || raf || !visible || document.hidden) return
      last = performance.now()
      raf = requestAnimationFrame(frame)
    }

    /* ---------- Input ---------- */

    const onScroll = () => {
      readProgress()
      // Without the animation loop, pops come and go with the hero here instead
      if (reduce) {
        if (!inHero()) for (const p of popsRef.current) leave(p)
        else if (!popsRef.current.some((p) => !p.leaving)) for (let i = 0; i < 3; i++) spawn(performance.now(), Infinity)
      }
      if (reduce && !raf) {
        raf = requestAnimationFrame((now) => {
          raf = 0
          draw(now)
        })
      }
    }

    const onMove = (e: PointerEvent) => {
      const box = root.getBoundingClientRect()
      ptr.x = e.clientX - box.left
      ptr.y = e.clientY - box.top
      // Measured here, not from the layout: the mouse can move before the crowd is laid out (w = 0),
      // and dividing by that would leave every dot at NaN for good
      ptr.nx = box.width > 0 ? clamp01(ptr.x / box.width) - 0.5 : 0
      ptr.ny = box.height > 0 ? clamp01(ptr.y / box.height) - 0.5 : 0
      ptr.inside = e.pointerType === 'mouse' || e.pointerType === 'pen'
      ptr.onControl = Boolean((e.target as Element | null)?.closest?.('a, button, input, [data-control]'))
      if (Math.hypot(ptr.x - rest.x, ptr.y - rest.y) > 8) {
        rest.x = ptr.x
        rest.y = ptr.y
        restAt = performance.now()
      }
      ptr.dirty = true
    }
    const onLeave = () => {
      ptr.inside = false
      ptr.nx = 0
      ptr.ny = 0
      ptr.dirty = true
      youRef.current?.classList.remove('on')
    }
    const onDown = (e: PointerEvent) => {
      if (!inHero() || e.pointerType === 'mouse' || (e.target as Element | null)?.closest?.('a, button, input')) return
      const box = root.getBoundingClientRect()
      const x = e.clientX - box.left
      const y = e.clientY - box.top
      const t = (performance.now() - t0) / 1000
      let best = -1
      let bestD = 36
      dotsRef.current.forEach((d, i) => {
        const dist = Math.hypot(d.sx - x, d.sy - y)
        if (poppable(d, t) && dist < bestD) {
          bestD = dist
          best = i
        }
      })
      if (best < 0 || popsRef.current.some((p) => p.dot === best && !p.leaving)) return
      const d = dotsRef.current[best]
      if (place(d.sx, d.sy).ok) add(best, performance.now() + 3600, false)
    }

    if (!reduce && fine) {
      host.addEventListener('pointermove', onMove)
      host.addEventListener('pointerleave', onLeave)
    }
    if (!reduce) host.addEventListener('pointerdown', onDown)
    window.addEventListener('scroll', onScroll, { passive: true })

    let resizeTimer = 0
    let built = false
    // Mobile URL bars change the height a little while scrolling: ignore that
    const outgrown = () => {
      const box = root.getBoundingClientRect()
      return Math.abs(box.width - builtW) > 2 || Math.abs(box.height - builtH) > 120
    }
    const ro = new ResizeObserver(() => {
      if (!built) return
      window.clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(() => {
        if (outgrown()) {
          rebuild(false)
          start()
        }
      }, 160)
    })
    ro.observe(root)

    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible) start()
    })
    io.observe(root)

    let cancelled = false
    const boot = () => {
      if (cancelled || built) return
      built = true
      rebuild(true)
      start()
    }
    // Quiet zones come from the headline, so wait for the display font itself
    // (fonts.status can read "loaded" before the headline's font was even requested)
    const fonts = document.fonts
    const fallback = window.setTimeout(boot, 2000)
    Promise.all([fonts.load('700 80px "Unbounded Variable"'), fonts.ready])
      .catch(() => undefined)
      .then(() => {
        window.clearTimeout(fallback)
        if (!built) boot()
      })
    // A late font swap moves the words: re-mark which dots sit under them
    const onFonts = () => {
      if (!built) return
      // The screen changed size too (a phone turned, a browser settling its width): lay everything out again
      if (outgrown()) {
        window.clearTimeout(resizeTimer)
        rebuild(false)
        start()
        return
      }
      measure()
      for (const d of dotsRef.current) {
        const zone0 = zones.q0.find((q) => inside(d.gx, d.gy, q))
        if (zone0 && !d.q0) {
          d.ey = (d.gy < (zone0.t + zone0.b) / 2 ? -1 : 1) * (22 + Math.random() * 40)
          d.ex = (Math.random() - 0.5) * 24
        }
        d.q0 = Boolean(zone0)
        d.q2 = zones.q2.some((q) => inside(d.gx, d.gy, q))
      }
      for (const p of popsRef.current) if (zones.q0.some((q) => overlaps(p.rect, q))) leave(p)
      // Measuring resets the canvas; with reduced motion no frame loop repaints it
      if (reduce) draw(performance.now())
    }
    fonts.addEventListener('loadingdone', onFonts)

    const onVisibility = () => {
      if (!document.hidden) start()
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      window.clearTimeout(resizeTimer)
      for (const id of timers) window.clearTimeout(id)
      host.removeEventListener('pointermove', onMove)
      host.removeEventListener('pointerleave', onLeave)
      host.removeEventListener('pointerdown', onDown)
      window.removeEventListener('scroll', onScroll)
      document.removeEventListener('visibilitychange', onVisibility)
      fonts.removeEventListener('loadingdone', onFonts)
      window.clearTimeout(fallback)
    }
  }, [people, maxPops, every])

  return (
    <div ref={rootRef} className="crowd" aria-hidden="true">
      <canvas ref={canvasRef} className="crowd-canvas" />
      <div className="crowd-pops">
        {pops.map((p) => (
          <div
            key={p.key}
            ref={(el) => {
              if (!el) {
                popEls.current.delete(p.key)
                return
              }
              popEls.current.set(p.key, el)
              if (!el.dataset.placed) {
                const d = dotsRef.current[p.dot]
                if (d) el.style.transform = `translate3d(${d.sx}px, ${d.sy}px, 0)`
                el.dataset.placed = '1'
              }
            }}
            className={`pop${p.below ? ' pop-below' : ''}${p.leaving ? ' pop-out' : ''}`}
            style={{ ['--shift' as string]: `${p.shift}px` }}
          >
            <span className="pop-stem" />
            <span className="pop-card">
              <Avatar id={`demo_${p.who.name.toLowerCase()}`} name={p.who.name} size={36} />
              <span className="pop-text">
                <span className="pop-who">{p.who.name}</span>
                <span className="pop-what">{p.who.artist}</span>
              </span>
              <span className="pop-match">{p.who.match}%</span>
            </span>
          </div>
        ))}
      </div>
      <div ref={youRef} className="crowd-you">
        <span className="crowd-you-dot" />
        <span className="crowd-you-tag">You</span>
      </div>
    </div>
  )
}
