import { useEffect, useRef } from 'react'
import { Avatar } from './bits'

export interface PoolPerson {
  id: string
  name: string
  score: number
}

interface Body {
  x: number
  y: number
  /** Where it was last frame: velocity is the difference, so a bump stops a bubble instead of building up */
  px: number
  py: number
  r: number
}

interface Size {
  w: number
  h: number
}

/** Render size of each bubble before scaling; avatars are SVG, so scaling stays crisp. */
const BASE = 120
/** Space kept between two bubbles, and around every name tag */
const GAP = 14
const TAG_GAP = 8
/** Space kept from the stage's edges */
const EDGE = 12
/** Bubbles and tags never cover more of the stage than this, so everyone fits without touching */
const FILL = 0.34
const FILL_WITH_TAGS = 0.5
const PASSES = 10

/**
 * Listeners as bubbles. Size is taste overlap: the more you share, the bigger
 * they get and the closer they drift to the middle. Bubbles and their name tags
 * keep clear of each other and of the edges. Simple springs, no library.
 */
export function TastePool({ people }: { people: PoolPerson[] }) {
  const stageRef = useRef<HTMLDivElement>(null)
  const data = useRef(people)
  const bodies = useRef(new Map<string, Body>())
  const bubbleEls = useRef(new Map<string, HTMLElement>())
  const tagEls = useRef(new Map<string, HTMLElement>())
  const tagSizes = useRef(new Map<string, Size>())
  const wake = useRef<() => void>(() => {})

  const measureTags = () => {
    for (const [id, el] of tagEls.current) tagSizes.current.set(id, { w: el.offsetWidth, h: el.offsetHeight })
  }

  useEffect(() => {
    data.current = people
    // A tag's width changes with its percentage
    measureTags()
    wake.current()
  }, [people])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let w = stage.clientWidth
    let h = stage.clientHeight
    let raf = 0
    let visible = false
    let calm = 0

    const step = (settle: boolean) => {
      if (w < 40 || h < 40) return 0
      const list = data.current
      const small = w < 520
      const m = Math.min(w, h)
      const minR = m * (small ? 0.075 : 0.065)
      const maxR = m * (small ? 0.24 : 0.25)
      const goals = list.map((p) => minR + (maxR - minR) * Math.pow(p.score, 0.85))
      const area = goals.reduce((sum, r) => sum + Math.PI * r * r, 0)
      // Name tags take room too: on a small stage the bubbles shrink to leave it
      let tagArea = 0
      for (const p of list) {
        const s = p.score > 0 ? tagSizes.current.get(p.id) : undefined
        if (s) tagArea += (s.w + TAG_GAP * 2) * (s.h + TAG_GAP * 2)
      }
      const budget = Math.max(w * h * 0.14, Math.min(FILL * w * h, FILL_WITH_TAGS * w * h - tagArea))
      const fit = Math.min(1, Math.sqrt(budget / area))
      const cx = w / 2
      const cy = h / 2

      const all = list.map((p, i) => {
        let b = bodies.current.get(p.id)
        if (!b) {
          const a = (i / list.length) * Math.PI * 2 + 0.4
          const x = cx + Math.cos(a) * w * 0.3
          const y = cy + Math.sin(a) * h * 0.3
          b = { x, y, px: x, py: y, r: minR * fit }
          bodies.current.set(p.id, b)
        }
        const tag = p.score > 0 ? (tagSizes.current.get(p.id) ?? null) : null
        return { b, p, goal: goals[i] * fit, tag }
      })

      let energy = 0
      for (const { b, p, goal } of all) {
        const dr = goal - b.r
        b.r = settle ? goal : b.r + dr * 0.12
        energy += Math.abs(dr)
        const vx = (b.x - b.px) * 0.8
        const vy = (b.y - b.py) * 0.8
        b.px = b.x
        b.py = b.y
        const pull = 0.001 + p.score * 0.0045
        b.x += vx + (cx - b.x) * pull
        b.y += vy + (cy - b.y) * pull * 1.15
      }

      // The tag sits on the bottom edge of its bubble
      const tagBox = (b: Body, s: Size) => ({ l: b.x - s.w / 2, r: b.x + s.w / 2, t: b.y + b.r - s.h / 2, b: b.y + b.r + s.h / 2 })

      for (let pass = 0; pass < PASSES; pass++) {
        for (let i = 0; i < all.length; i++) {
          const A = all[i]
          for (let j = i + 1; j < all.length; j++) {
            const C = all[j]
            const a = A.b
            const c = C.b

            // Bubble against bubble; the bigger one moves less
            let dx = c.x - a.x
            let dy = c.y - a.y
            let d = Math.hypot(dx, dy)
            if (d < 0.01) {
              dx = Math.random() - 0.5
              dy = Math.random() - 0.5
              d = Math.hypot(dx, dy)
            }
            const min = a.r + c.r + GAP
            if (d < min) {
              const push = min - d
              const share = c.r / (a.r + c.r)
              a.x -= (dx / d) * push * share
              a.y -= (dy / d) * push * share
              c.x += (dx / d) * push * (1 - share)
              c.y += (dy / d) * push * (1 - share)
            }

            // A name tag against the other bubble, both ways round
            if (A.tag) pushTag(a, tagBox(a, A.tag), c)
            if (C.tag) pushTag(c, tagBox(c, C.tag), a)

            // Tag against tag
            if (A.tag && C.tag) {
              const p = tagBox(a, A.tag)
              const q = tagBox(c, C.tag)
              const ox = Math.min(p.r, q.r) - Math.max(p.l, q.l) + TAG_GAP
              const oy = Math.min(p.b, q.b) - Math.max(p.t, q.t) + TAG_GAP
              if (ox > 0 && oy > 0) {
                if (ox < oy) {
                  const s = c.x >= a.x ? 1 : -1
                  a.x -= (s * ox) / 2
                  c.x += (s * ox) / 2
                } else {
                  const s = c.y >= a.y ? 1 : -1
                  a.y -= (s * oy) / 2
                  c.y += (s * oy) / 2
                }
              }
            }
          }
        }

        // Inside the stage, tag included
        for (const { b, tag } of all) {
          const half = Math.max(b.r, tag ? tag.w / 2 : 0)
          const below = tag ? b.r + tag.h / 2 : b.r
          b.x = Math.min(Math.max(b.x, half + EDGE), w - half - EDGE)
          b.y = Math.min(Math.max(b.y, b.r + EDGE), h - below - EDGE)
        }
      }

      for (const { b, p } of all) {
        energy += Math.abs(b.x - b.px) + Math.abs(b.y - b.py)
        const bubble = bubbleEls.current.get(p.id)
        if (bubble) bubble.style.transform = `translate3d(${b.x - BASE}px, ${b.y - BASE}px, 0) scale(${b.r / BASE})`
        const tag = tagEls.current.get(p.id)
        if (tag) tag.style.transform = `translate3d(${b.x}px, ${b.y + b.r}px, 0) translate(-50%, -50%)`
      }
      return energy
    }

    const frame = () => {
      raf = 0
      const energy = step(false)
      calm = energy < 0.3 ? calm + 1 : 0
      if (visible && calm < 30) raf = requestAnimationFrame(frame)
    }

    const run = () => {
      calm = 0
      if (reduce) {
        for (let i = 0; i < 240; i++) step(i > 180)
        return
      }
      if (!raf && visible) raf = requestAnimationFrame(frame)
    }
    wake.current = run

    const ro = new ResizeObserver(() => {
      w = stage.clientWidth
      h = stage.clientHeight
      measureTags()
      run()
    })
    ro.observe(stage)

    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible) run()
    })
    io.observe(stage)

    // Tag widths depend on the fonts
    let live = true
    document.fonts.ready.then(() => {
      if (!live) return
      measureTags()
      run()
    })

    // Settle once so the first paint isn't a pile in the corner
    for (let i = 0; i < 120; i++) step(false)

    return () => {
      live = false
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      wake.current = () => {}
    }
  }, [])

  return (
    <div ref={stageRef} className="pool" aria-hidden="true">
      {people.map((p) => (
        <div
          key={p.id}
          ref={(el) => {
            if (el) bubbleEls.current.set(p.id, el)
            else bubbleEls.current.delete(p.id)
          }}
          className={`pool-bubble${p.score > 0 ? '' : ' pool-faint'}`}
          style={{ zIndex: 1 + Math.round(p.score * 10) }}
        >
          <Avatar id={p.id} name={p.name} size={BASE * 2} />
        </div>
      ))}
      {people.map((p) => (
        <span
          key={p.id}
          ref={(el) => {
            if (el) tagEls.current.set(p.id, el)
            else tagEls.current.delete(p.id)
          }}
          className={`pool-tag${p.score > 0 ? ' on' : ''}`}
          style={{ zIndex: 20 + Math.round(p.score * 10) }}
        >
          <span>{p.name}</span>
          <b>{Math.round(p.score * 100)}%</b>
        </span>
      ))}
    </div>
  )
}

/** Push bubble `c` off the name tag `box` of bubble `a`, splitting the move by size */
function pushTag(a: Body, box: { l: number; r: number; t: number; b: number }, c: Body) {
  const qx = Math.min(Math.max(c.x, box.l), box.r)
  const qy = Math.min(Math.max(c.y, box.t), box.b)
  let dx = c.x - qx
  let dy = c.y - qy
  const d = Math.hypot(dx, dy)
  const min = c.r + TAG_GAP
  if (d >= min) return
  if (d < 0.01) {
    // Centre inside the tag: send it away from the tag's middle
    dx = c.x - (box.l + box.r) / 2
    dy = c.y - (box.t + box.b) / 2 || 1
  }
  const len = Math.hypot(dx, dy)
  const push = min - d
  const share = a.r / (a.r + c.r)
  c.x += (dx / len) * push * share
  c.y += (dy / len) * push * share
  a.x -= (dx / len) * push * (1 - share)
  a.y -= (dy / len) * push * (1 - share)
}
