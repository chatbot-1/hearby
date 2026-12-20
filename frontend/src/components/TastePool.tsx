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
  vx: number
  vy: number
  r: number
}

/** Render size of each bubble before scaling; avatars are SVG, so scaling stays crisp. */
const BASE = 120

/**
 * Listeners as bubbles. Size is taste overlap: the more you share, the bigger
 * they get and the closer they drift to the middle. Simple springs, no library.
 */
export function TastePool({ people }: { people: PoolPerson[] }) {
  const stageRef = useRef<HTMLDivElement>(null)
  const data = useRef(people)
  const bodies = useRef(new Map<string, Body>())
  const bubbleEls = useRef(new Map<string, HTMLElement>())
  const tagEls = useRef(new Map<string, HTMLElement>())
  const wake = useRef<() => void>(() => {})

  useEffect(() => {
    data.current = people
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
      const list = data.current
      const m = Math.min(w, h)
      const minR = m * (w < 520 ? 0.075 : 0.065)
      const maxR = m * (w < 520 ? 0.25 : 0.27)
      const cx = w / 2
      const cy = h / 2
      const all: { b: Body; p: PoolPerson; rt: number }[] = []

      list.forEach((p, i) => {
        let b = bodies.current.get(p.id)
        if (!b) {
          const a = (i / list.length) * Math.PI * 2 + 0.4
          b = { x: cx + Math.cos(a) * w * 0.3, y: cy + Math.sin(a) * h * 0.3, vx: 0, vy: 0, r: minR }
          bodies.current.set(p.id, b)
        }
        all.push({ b, p, rt: minR + (maxR - minR) * Math.pow(p.score, 0.85) })
      })

      let energy = 0
      for (const { b, p, rt } of all) {
        const dr = rt - b.r
        b.r = settle ? rt : b.r + dr * 0.11
        energy += Math.abs(dr)
        const pull = 0.0016 + p.score * 0.0062
        b.vx = (b.vx + (cx - b.x) * pull) * 0.85
        b.vy = (b.vy + (cy - b.y) * pull * 1.15) * 0.85
        b.x += b.vx
        b.y += b.vy
      }

      // Keep everyone apart; bigger bubbles push harder
      for (let pass = 0; pass < 4; pass++) {
        for (let i = 0; i < all.length; i++) {
          for (let j = i + 1; j < all.length; j++) {
            const a = all[i].b
            const c = all[j].b
            let dx = c.x - a.x
            let dy = c.y - a.y
            let d = Math.hypot(dx, dy)
            if (d < 0.01) {
              dx = Math.random() - 0.5
              dy = Math.random() - 0.5
              d = Math.hypot(dx, dy)
            }
            const min = a.r + c.r + 10
            if (d >= min) continue
            const push = min - d
            const share = c.r / (a.r + c.r)
            const nx = dx / d
            const ny = dy / d
            a.x -= nx * push * share
            a.y -= ny * push * share
            c.x += nx * push * (1 - share)
            c.y += ny * push * (1 - share)
          }
        }
        for (const { b } of all) {
          b.x = Math.min(Math.max(b.x, b.r + 10), w - b.r - 10)
          b.y = Math.min(Math.max(b.y, b.r + 10), h - b.r - 22)
        }
      }

      for (const { b, p } of all) {
        energy += Math.abs(b.vx) + Math.abs(b.vy)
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
      calm = energy < 0.4 ? calm + 1 : 0
      if (visible && calm < 40) raf = requestAnimationFrame(frame)
    }

    const run = () => {
      calm = 0
      if (reduce) {
        for (let i = 0; i < 160; i++) step(i > 120)
        return
      }
      if (!raf && visible) raf = requestAnimationFrame(frame)
    }
    wake.current = run

    const ro = new ResizeObserver(() => {
      w = stage.clientWidth
      h = stage.clientHeight
      run()
    })
    ro.observe(stage)

    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible) run()
    })
    io.observe(stage)

    // Settle once so the first paint isn't a pile in the corner
    for (let i = 0; i < 90; i++) step(false)

    return () => {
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
