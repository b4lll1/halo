import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { HaloApi } from '@shared/api'
import type { AppState, Level } from '@shared/types'

const api: HaloApi = {
  getState: () => ipcRenderer.invoke('state:get'),
  onState: (cb) => {
    const h = (_e: IpcRendererEvent, s: AppState): void => cb(s)
    ipcRenderer.on('state', h)
    return () => ipcRenderer.removeListener('state', h)
  },
  onLevel: (cb) => {
    const h = (_e: IpcRendererEvent, l: Level): void => cb(l)
    ipcRenderer.on('level', h)
    return () => ipcRenderer.removeListener('level', h)
  },
  sendLevel: (l) => ipcRenderer.send('level', l),
  setAudioStatus: (s) => ipcRenderer.send('audio:status', s),
  setSettings: (p) => ipcRenderer.send('settings:set', p),
  connectSpotify: () => ipcRenderer.invoke('spotify:connect'),
  disconnectSpotify: () => ipcRenderer.send('spotify:disconnect'),
  openMotion: () => ipcRenderer.send('motion:open'),
  closeMotion: () => ipcRenderer.send('motion:close'),
  toggleMotionFullscreen: () => ipcRenderer.send('motion:fullscreen'),
  hidePanel: () => ipcRenderer.send('panel:hide'),
  quit: () => ipcRenderer.send('app:quit'),
  openExternal: (u) => ipcRenderer.send('open:external', u),
  getLoginItem: () => ipcRenderer.invoke('login-item:get'),
  setLoginItem: (on) => ipcRenderer.send('login-item:set', on)
}

contextBridge.exposeInMainWorld('halo', api)
