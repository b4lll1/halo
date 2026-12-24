import type { AppState, Level, Settings, Status } from './types'

export interface HaloApi {
  getState(): Promise<AppState>
  onState(cb: (s: AppState) => void): () => void
  onLevel(cb: (l: Level) => void): () => void
  sendLevel(l: Level): void
  setAudioStatus(s: Status['audio']): void
  setSettings(patch: Partial<Settings>): void
  connectSpotify(): Promise<{ ok: boolean; error?: string }>
  disconnectSpotify(): void
  openMotion(): void
  closeMotion(): void
  toggleMotionFullscreen(): void
  hidePanel(): void
  quit(): void
  openExternal(url: string): void
  getLoginItem(): Promise<boolean>
  setLoginItem(on: boolean): void
}
