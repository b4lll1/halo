// Shared types for Halo (main process ↔ windows).

export interface Track {
  id: string
  title: string
  artist: string
  album: string
  durationMs: number
  artUrl?: string // https (Spotify) or data: URL (Windows media thumbnail)
}

export type SourceName = 'spotify' | 'system'

export interface Playback {
  track: Track | null
  playing: boolean
  positionMs: number
  at: number
  source: SourceName | null
  app?: string
}

export interface DisplayInfo {
  id: number
  label: string
  primary: boolean
  internal: boolean
  width: number
  height: number
}

export interface Settings {
  enabled: boolean
  colorMode: 'album' | 'custom'
  primary: string
  secondary: string
  primaryBrightness: number // 0..1
  secondaryBrightness: number // 0..1
  gradient: boolean // two-colour gradient vs single colour
  dance: boolean // follow the beat vs hold still
  thickness: number // px, 2..40
  glow: number // px, 0..160
  brightness: number // 0.2..1
  sensitivity: number // 0..1
  flow: number // gradient travel speed 0..1
  cornerRadius: number // px
  displays: Record<string, boolean> // missing = primary only
  keepAwake: boolean
  spotifyClientId: string
}

export interface Palette {
  primary: string
  secondary: string
}

/** Audio analysis frame, ~60 per second. */
export interface Level {
  beat: number // 0..1 decaying onset pulse
  energy: number // 0..1 smoothed loudness (auto-gained)
  bass: number // 0..1 smoothed low-end
  active: boolean // sound is present
}

export interface Status {
  spotify: { configured: boolean; connected: boolean; user?: string; error?: string; running: boolean }
  system: { available: boolean; running: boolean; app?: string; error?: string }
  audio: { state: 'starting' | 'live' | 'unavailable'; error?: string }
}

export interface AppState {
  settings: Settings
  playback: Playback
  palette: Palette | null
  status: Status
  displays: DisplayInfo[]
  motionOpen: boolean
  platform: string
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  colorMode: 'album',
  primary: '#7c5cff',
  secondary: '#ff5ca8',
  primaryBrightness: 1,
  secondaryBrightness: 1,
  gradient: true,
  dance: true,
  thickness: 6,
  glow: 45,
  brightness: 0.9,
  sensitivity: 0.6,
  flow: 0.35,
  cornerRadius: 10,
  displays: {},
  keepAwake: true,
  spotifyClientId: ''
}

export const SPOTIFY_REDIRECT_PORT = 8899
export const SPOTIFY_REDIRECT_URI = `http://127.0.0.1:${SPOTIFY_REDIRECT_PORT}/callback`
