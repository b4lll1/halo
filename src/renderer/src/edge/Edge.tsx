import { useEffect, type ReactElement } from 'react'
import { useAppState, useLevelRef } from '@/api'
import { EdgeCanvas } from './EdgeCanvas'

/** Full-screen, transparent, click-through light layer (one per display). */
export function Edge(): ReactElement | null {
  const s = useAppState()
  const levelRef = useLevelRef()
  useEffect(() => {
    if (window.halo) document.documentElement.classList.add('transparent')
  }, [])
  if (!s) return null
  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <EdgeCanvas settings={s.settings} palette={s.palette} levelRef={levelRef} glowing={s.playback.playing} audioLive={s.status.audio.state === 'live'} />
    </div>
  )
}
