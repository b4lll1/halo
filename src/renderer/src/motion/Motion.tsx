import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Maximize, Music2, X } from 'lucide-react'
import { api, useAppState, useLevelRef } from '@/api'
import { subscribe } from '@/clock'

/**
 * Motion artwork: the album cover fills the screen as a living piece —
 * a blurred, drifting backdrop, and the cover floating in 3D, breathing with the beat.
 */
export function Motion(): ReactElement | null {
  const s = useAppState()
  const levelRef = useLevelRef()
  const cover = useRef<HTMLDivElement>(null)
  const glow = useRef<HTMLDivElement>(null)
  const [idle, setIdle] = useState(false)
  const idleTimer = useRef(0)

  useEffect(() => {
    const wake = (): void => {
      setIdle(false)
      clearTimeout(idleTimer.current)
      idleTimer.current = window.setTimeout(() => setIdle(true), 2600)
    }
    wake()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') api.closeMotion()
      if (e.key.toLowerCase() === 'f' || e.key === 'F11') {
        e.preventDefault()
        api.toggleMotionFullscreen()
      }
    }
    window.addEventListener('mousemove', wake)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousemove', wake)
      window.removeEventListener('keydown', onKey)
      clearTimeout(idleTimer.current)
    }
  }, [])

  // per-frame motion without React re-renders
  useEffect(() => {
    let pulse = 0
    const t0 = performance.now()
    return subscribe((now) => {
      const t = (now - t0) / 1000
      const l = levelRef.current.level
      const fresh = now - levelRef.current.at < 500
      const target = fresh ? Math.max(l.beat, l.bass * 0.6) : 0.2 + 0.15 * Math.sin(t * 1.4)
      pulse += (target - pulse) * (target > pulse ? 0.5 : 0.08)
      const rx = Math.sin(t * 0.31) * 7
      const ry = Math.cos(t * 0.23) * 10
      const tz = Math.sin(t * 0.17) * 20
      if (cover.current) cover.current.style.transform = `translate(-50%, -50%) perspective(1400px) rotateX(${rx}deg) rotateY(${ry}deg) translateZ(${tz}px) scale(${1 + pulse * 0.035})`
      if (glow.current) glow.current.style.opacity = String(0.35 + pulse * 0.5)
    })
  }, [levelRef])

  if (!s) return null
  const tr = s.playback.track
  const art = tr?.artUrl
  const c1 = s.palette?.primary ?? s.settings.primary
  const c2 = s.palette?.secondary ?? s.settings.secondary

  return (
    <div className="motion" style={{ cursor: idle ? 'none' : 'default' }}>
      <div className="m-bg">
        {art ? (
          <>
            <img src={art} alt="" />
            <img src={art} alt="" className="b" />
          </>
        ) : (
          <div className="m-grad" style={{ background: `radial-gradient(60% 70% at 25% 30%, ${c1}, transparent 70%), radial-gradient(60% 70% at 80% 75%, ${c2}, transparent 70%), #050508` }} />
        )}
      </div>
      <div className="m-shade" />
      <div ref={glow} className="m-glow" style={{ background: `radial-gradient(closest-side, ${c1}, transparent)` }} />
      <div ref={cover} className="m-cover">
        {art ? (
          <img src={art} alt="" />
        ) : (
          <div className="m-noart" style={{ background: `linear-gradient(135deg, ${c1}, ${c2})` }}>
            <Music2 size={96} strokeWidth={1.2} />
          </div>
        )}
        <div className="m-sheen" />
      </div>
      <div className="m-info">
        <div className="t">{tr ? tr.title : 'Nothing playing'}</div>
        <div className="a">{tr ? tr.artist : 'Press play and the artwork comes alive'}</div>
      </div>
      <div className="m-ctl" style={{ opacity: idle ? 0 : 1, pointerEvents: idle ? 'none' : 'auto' }}>
        <button className="round" title="Fullscreen (F)" onClick={() => api.toggleMotionFullscreen()}>
          <Maximize size={16} />
        </button>
        <button className="round" title="Close (Esc)" onClick={() => api.closeMotion()}>
          <X size={18} />
        </button>
      </div>
    </div>
  )
}
