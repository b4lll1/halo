import { useEffect, useRef, useState } from 'react'
import type { HaloApi } from '@shared/api'
import type { AppState, Level, Settings } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/types'

/** Bridge to the main process, with a browser mock (synthetic beat) for design previews. */
function makeMock(): HaloApi {
  const listeners = new Set<(s: AppState) => void>()
  const levelListeners = new Set<(l: Level) => void>()
  const state: AppState = {
    settings: { ...DEFAULT_SETTINGS },
    playback: { track: { id: 'demo', title: 'Midnight Static', artist: 'Demo Artist', album: 'Preview', durationMs: 200000 }, playing: true, positionMs: 0, at: Date.now(), source: 'system', app: 'Spotify' },
    palette: { primary: '#7c5cff', secondary: '#ff5ca8' },
    status: {
      spotify: { configured: false, connected: false, running: false },
      system: { available: true, running: true, app: 'Spotify' },
      audio: { state: 'live' }
    },
    displays: [
      { id: 1, label: 'Built-in display', primary: true, internal: true, width: 2560, height: 1600 },
      { id: 2, label: 'DELL U2723QE', primary: false, internal: false, width: 3840, height: 2160 }
    ],
    motionOpen: false,
    platform: 'browser'
  }
  const emit = (): void => listeners.forEach((l) => l({ ...state, settings: { ...state.settings } }))
  // synthetic 120 bpm beat
  const start = performance.now()
  setInterval(() => {
    const t = (performance.now() - start) / 1000
    const phase = (t * 2) % 1
    const beat = Math.exp(-phase * 6)
    const lvl: Level = { beat, energy: 0.55 + 0.25 * Math.sin(t * 0.7), bass: 0.4 + 0.5 * beat, active: true }
    levelListeners.forEach((l) => l(lvl))
  }, 16)
  return {
    getState: async () => state,
    onState: (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    onLevel: (cb) => {
      levelListeners.add(cb)
      return () => levelListeners.delete(cb)
    },
    sendLevel: () => {},
    setAudioStatus: () => {},
    setSettings: (p: Partial<Settings>) => {
      Object.assign(state.settings, p)
      emit()
    },
    connectSpotify: async () => ({ ok: false, error: 'Only available in the desktop app' }),
    disconnectSpotify: () => {},
    openMotion: () => {
      location.hash = '/motion'
      location.reload()
    },
    closeMotion: () => {
      location.hash = '/panel'
      location.reload()
    },
    toggleMotionFullscreen: () => {},
    hidePanel: () => {},
    quit: () => {},
    openExternal: (u) => window.open(u, '_blank'),
    getLoginItem: async () => false,
    setLoginItem: () => {}
  }
}

export const api: HaloApi = window.halo ?? makeMock()

export function useAppState(): AppState | null {
  const [s, setS] = useState<AppState | null>(null)
  useEffect(() => {
    let alive = true
    api.getState().then((st) => alive && setS(st))
    const off = api.onState(setS)
    return () => {
      alive = false
      off()
    }
  }, [])
  return s
}

/** Latest audio level in a ref (no re-render per frame) plus when it last arrived. */
export function useLevelRef(): React.MutableRefObject<{ level: Level; at: number }> {
  const ref = useRef({ level: { beat: 0, energy: 0, bass: 0, active: false } as Level, at: 0 })
  useEffect(
    () =>
      api.onLevel((l) => {
        ref.current = { level: l, at: performance.now() }
      }),
    []
  )
  return ref
}
