import { useEffect, useRef } from 'react'

/*
  A calm slice of the landing's halftone crowd, for the quiet screens
  (sign in, join, onboarding). No pops: the dots just breathe, a slow wave
  of light rolling across them.

  `fill` lights the crowd from its busiest spot outwards, 0..1; onboarding
  uses it to show how far along you are. `clear` is a selector for what the
  dots keep off (a form, the logo), fading out around it.

  With reduced motion it's drawn once and stays still.
*/

interface Dot {
  x: number
  y: number
  tone: number
  /** When this dot lights up as `fill` grows, 0..1 */
  rank: number
}

interface Box {
  l: number
  t: number
  r: number
  b: number
}

const BUCKETS = 6
const TAU = Math.PI * 2
/** Seconds for one breath of the wave */
const BREATH = 7
const FRAME_MS = 1000 / 30

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n)
const smooth = (n: number) => n * n * (3 - 2 * n)

export function DotField({
  fill = 1,
  clear,
  focus = [0.72, 0.32],
}: {
  fill?: number
  clear?: string
  focus?: [number, number]
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const target = useRef(fill)
  const kick = useRef<() => void>(() => {})

  useEffect(() => {
    target.current = clamp01(fill)
    kick.current()
  }, [fill])

  const [fx, fy] = focus

  useEffect(() => {
    const root = rootRef.current
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    const host = root?.parentElement
    if (!root || !canvas || !ctx || !host) return

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let w = 0
    let h = 0
    let dpr = 1
    let dots: Dot[] = []
    let keep: Box[] = []
    let ink = '#1ed760'
    let shown = reduce ? target.current : 0
    let raf = 0
    let last = 0
    let visible = true
    const t0 = performance.now()
    const paths: Path2D[] = []

    const build = () => {
      const box = root.getBoundingClientRect()
      w = box.width
      h = box.height
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ink = getComputedStyle(root).getPropertyValue('--ink').trim() || ink

      const pitch = w < 560 ? 18 : 22
      const rowH = pitch * 0.866
      const cx = w * fx
      const cy = h * fy
      const reach = Math.max(w, h) * 0.7
      const k1 = Math.random() * 10
      const k2 = Math.random() * 10
      const list: (Dot & { order: number })[] = []
      for (let row = 0; row * rowH < h + rowH; row++) {
        const y = row * rowH + rowH * 0.4
        const offset = row % 2 ? pitch / 2 : 0
        for (let col = 0; col * pitch < w + pitch; col++) {
          const x = col * pitch + offset + pitch * 0.25
          if (x > w - 2 || y > h - 2) continue
          const near = Math.hypot(x - cx, y - cy) / reach
          const waves = 0.5 + 0.34 * Math.sin(x * 0.006 + k1) * Math.cos(y * 0.0072 + k2)
          const focusTone = Math.pow(clamp01(1 - near), 1.7)
          const tone = clamp01(waves * 0.55 + focusTone * 0.75 - 0.1 + (Math.random() - 0.5) * 0.14)
          list.push({ x, y, tone, rank: 0, order: near * 0.65 + Math.random() * 0.35 })
        }
      }
      // Light up from the busiest spot outwards
      list.sort((a, b) => a.order - b.order)
      list.forEach((d, i) => (d.rank = i / Math.max(1, list.length - 1)))
      dots = list
      measureKeep()
    }

    const keepEls = () => (clear ? Array.from(host.querySelectorAll<HTMLElement>(clear)) : [])

    const measureKeep = () => {
      const box = root.getBoundingClientRect()
      keep = keepEls().map((el) => {
        const r = el.getBoundingClientRect()
        return { l: r.left - box.left, t: r.top - box.top, r: r.right - box.left, b: r.bottom - box.top }
      })
    }

    const draw = (now: number) => {
      const t = (now - t0) / 1000
      const goal = target.current
      shown = reduce ? goal : shown + (goal - shown) * 0.06
      if (Math.abs(goal - shown) < 0.001) shown = goal

      for (let b = 0; b < BUCKETS; b++) paths[b] = new Path2D()
      const span = w + h
      for (const d of dots) {
        // Around the form: nothing at all close in, fading back over ~100px
        let room = 1
        for (const k of keep) {
          const dx = Math.max(k.l - d.x, 0, d.x - k.r)
          const dy = Math.max(k.t - d.y, 0, d.y - k.b)
          room = Math.min(room, smooth(clamp01((Math.hypot(dx, dy) - 16) / 100)))
        }
        if (room <= 0) continue
        const lit = clamp01((shown - d.rank) / 0.08)
        const wave = reduce ? 0 : Math.sin(TAU * (t / BREATH - ((d.x + d.y) / span) * 1.3))
        const breath = 1 + 0.22 * wave * lit
        let r = 0.85 + (0.6 + d.tone * 2.3 - 0.85) * lit
        let a = 0.16 + (0.18 + d.tone * 0.65 - 0.16) * lit
        r *= breath
        a = clamp01(a * (1 + 0.3 * wave * lit) * room)
        if (a < 0.04) continue
        const bucket = Math.min(BUCKETS - 1, Math.floor(a * BUCKETS))
        paths[bucket].moveTo(d.x + r, d.y)
        paths[bucket].arc(d.x, d.y, r, 0, TAU)
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = ink
      for (let b = 0; b < BUCKETS; b++) {
        ctx.globalAlpha = (b + 0.75) / BUCKETS
        ctx.fill(paths[b])
      }
      ctx.globalAlpha = 1
    }

    const frame = (now: number) => {
      raf = 0
      if (!visible || document.hidden) return
      if (now - last >= FRAME_MS) {
        last = now
        draw(now)
      }
      raf = requestAnimationFrame(frame)
    }

    const start = () => {
      if (reduce) {
        draw(performance.now())
        return
      }
      if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame)
    }
    kick.current = start

    build()
    start()

    let resizeTimer = 0
    const ro = new ResizeObserver(() => {
      window.clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(() => {
        const box = root.getBoundingClientRect()
        if (Math.abs(box.width - w) > 1 || Math.abs(box.height - h) > 1) build()
        else measureKeep()
        if (reduce) draw(performance.now())
      }, 120)
    })
    ro.observe(root)
    for (const el of keepEls()) ro.observe(el)

    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible) start()
    })
    io.observe(root)

    const onVisibility = () => {
      if (!document.hidden) start()
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(resizeTimer)
      ro.disconnect()
      io.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
      kick.current = () => {}
    }
  }, [clear, fx, fy])

  return (
    <div ref={rootRef} aria-hidden="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
    </div>
  )
}
