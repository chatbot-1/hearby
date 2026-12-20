import { useEffect, useRef } from 'react'
import { PALETTE_EVENT } from '../lib/palette'

interface SonarProps {
  className?: string
  /** Faint guide rings drawn under the pulses. */
  rings?: number
  /** Pulses travelling outward at once. */
  pulses?: number
  /** Seconds for one pulse to travel to the edge. */
  period?: number
  /** Rotating radar beam. */
  sweep?: boolean
  /** Throbbing glow at the centre, like a speaker cone on the beat. */
  beat?: boolean
  /** 0..1, dims the whole field (used when the radar is off). */
  intensity?: number
  /** Fit the rings to the shorter side instead of the corners. */
  contain?: boolean
}

function readInk(): [number, number, number] {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#1ed760'
  const hex = raw.replace('#', '')
  const n = parseInt(hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/**
 * Concentric sound rings drawn on a canvas in the ink colour.
 * With reduced motion it draws one still frame.
 */
export function Sonar({
  className,
  rings = 8,
  pulses = 3,
  period = 5,
  sweep = false,
  beat = false,
  intensity = 1,
  contain = false,
}: SonarProps) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let [r, g, b] = readInk()
    const ink = (a: number) => `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a * intensity))})`
    const onPalette = () => {
      ;[r, g, b] = readInk()
      if (reduce) draw(performance.now())
    }
    window.addEventListener(PALETTE_EVENT, onPalette)
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let w = 0
    let h = 0
    let raf = 0

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      w = rect.width
      h = rect.height
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (reduce) draw(performance.now())
    }

    const start = performance.now()

    const draw = (now: number) => {
      // rAF timestamps can precede `start`, which would make radii negative.
      const t = Math.max(0, now - start) / 1000
      ctx.clearRect(0, 0, w, h)
      if (w < 4 || h < 4) {
        if (!reduce) raf = requestAnimationFrame(draw)
        return
      }
      const cx = w / 2
      const cy = h / 2
      const maxR = contain ? Math.min(w, h) / 2 : Math.hypot(cx, cy)

      // Guide rings
      for (let i = 1; i <= rings; i++) {
        const rr = (maxR * i) / rings
        ctx.beginPath()
        ctx.arc(cx, cy, rr, 0, Math.PI * 2)
        ctx.strokeStyle = ink(i % 2 === 0 ? 0.16 : 0.09)
        ctx.lineWidth = 1
        ctx.stroke()
      }

      // Beat glow at ~118 bpm
      if (beat) {
        const phase = (t * 118) / 60
        const kick = Math.pow(Math.max(0, Math.cos(phase * Math.PI * 2)), 12)
        const glowR = maxR * (0.16 + kick * 0.05)
        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, glowR)
        grad.addColorStop(0, ink(0.32 + kick * 0.25))
        grad.addColorStop(1, ink(0))
        ctx.fillStyle = grad
        ctx.beginPath()
        ctx.arc(cx, cy, glowR, 0, Math.PI * 2)
        ctx.fill()
      }

      // Outward pulses
      for (let k = 0; k < pulses; k++) {
        const p = (t / period + k / pulses) % 1
        const rr = p * maxR
        const fade = Math.pow(1 - p, 1.5)
        ctx.beginPath()
        ctx.arc(cx, cy, rr, 0, Math.PI * 2)
        ctx.strokeStyle = ink(0.7 * fade)
        ctx.lineWidth = 1 + 2.5 * fade
        ctx.stroke()
      }

      // Radar beam
      if (sweep && 'createConicGradient' in ctx) {
        const angle = (t * Math.PI * 2) / 6 - Math.PI / 2
        const cone = ctx.createConicGradient(angle, cx, cy)
        cone.addColorStop(0, ink(0.38))
        cone.addColorStop(0.1, ink(0.06))
        cone.addColorStop(0.25, ink(0))
        cone.addColorStop(1, ink(0))
        ctx.fillStyle = cone
        ctx.beginPath()
        ctx.arc(cx, cy, maxR, 0, Math.PI * 2)
        ctx.fill()
        ctx.beginPath()
        ctx.moveTo(cx, cy)
        ctx.lineTo(cx + Math.cos(angle) * maxR, cy + Math.sin(angle) * maxR)
        ctx.strokeStyle = ink(0.55)
        ctx.lineWidth = 1.5
        ctx.stroke()
      }

      if (!reduce) raf = requestAnimationFrame(draw)
    }

    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    resize()
    if (!reduce) raf = requestAnimationFrame(draw)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      window.removeEventListener(PALETTE_EVENT, onPalette)
    }
  }, [rings, pulses, period, sweep, beat, intensity, contain])

  return <canvas ref={ref} className={className} aria-hidden="true" />
}
