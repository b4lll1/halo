import { app, BrowserWindow, desktopCapturer, ipcMain, Menu, nativeImage, powerSaveBlocker, screen, session, shell, Tray } from 'electron'
import { join } from 'path'
import { JsonStore } from './store'
import { Spotify, type SpotifyNowPlaying } from './spotify'
import { WinMedia, type SystemNowPlaying } from './winmedia'
import { paletteFromUrl } from './colors'
import { DEFAULT_SETTINGS, type AppState, type DisplayInfo, type Level, type Playback, type Settings, type Status } from '@shared/types'

const isDev = !app.isPackaged && !!process.env['ELECTRON_RENDERER_URL']

if (!app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}
app.setAppUserModelId('com.umeraamir.halo')
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')

let settingsStore: JsonStore<Settings>
let spotify: Spotify
let winMedia: WinMedia

const edges = new Map<number, BrowserWindow>()
let audioWin: BrowserWindow | null = null
let panelWin: BrowserWindow | null = null
let motionWin: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
let keepAwakeId: number | null = null
let panelHiddenAt = 0

let playback: Playback = { track: null, playing: false, positionMs: 0, at: Date.now(), source: null }
let palette: AppState['palette'] = null
let spNow: SpotifyNowPlaying | null = null
let sysNow: SystemNowPlaying | null = null
let audioStatus: Status['audio'] = { state: 'starting' }
let soundActive = false
let lastSoundAt = 0

// ───────────────────────────── state ─────────────────────────────

function displays(): DisplayInfo[] {
  const primary = screen.getPrimaryDisplay().id
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id,
    label: d.label || (d.internal ? 'Built-in display' : d.id === primary ? 'Primary display' : `Display ${i + 1}`),
    primary: d.id === primary,
    internal: !!d.internal,
    width: d.size.width,
    height: d.size.height
  }))
}

function fullState(): AppState {
  const s = settingsStore.data
  return {
    settings: s,
    playback,
    palette,
    displays: displays(),
    motionOpen: !!motionWin && !motionWin.isDestroyed(),
    platform: process.platform,
    status: {
      spotify: { configured: !!s.spotifyClientId, connected: spotify.connected, user: spotify.user, error: spotify.lastError, running: !!spNow?.track },
      system: { available: winMedia.available, running: winMedia.running && !!sysNow?.track, app: sysNow?.app, error: winMedia.error },
      audio: audioStatus
    }
  }
}

let queued = false
function broadcast(): void {
  if (queued) return
  queued = true
  setImmediate(() => {
    queued = false
    const st = fullState()
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('state', st)
    syncEdgeVisibility()
    syncKeepAwake()
    rebuildTray()
  })
}

// ───────────────────────────── playback ─────────────────────────────

function choosePlayback(): void {
  let next: Playback
  if (spotify.connected && spNow?.track) next = { track: spNow.track, playing: spNow.playing, positionMs: spNow.positionMs, at: spNow.at, source: 'spotify', app: 'Spotify' }
  else if (sysNow?.track) next = { track: sysNow.track, playing: sysNow.playing, positionMs: sysNow.positionMs, at: sysNow.at, source: 'system', app: sysNow.app }
  else next = { track: null, playing: false, positionMs: 0, at: Date.now(), source: null }

  const prev = playback
  const trackChanged = prev.track?.id !== next.track?.id
  const artChanged = prev.track?.artUrl !== next.track?.artUrl
  playback = next
  if (trackChanged || artChanged) refreshPalette()
  if (trackChanged || artChanged || prev.playing !== next.playing) broadcast()
}

let paletteReq = 0
function refreshPalette(): void {
  const url = playback.track?.artUrl
  const req = ++paletteReq
  if (!url) {
    if (!playback.track) palette = null
    broadcast()
    return
  }
  paletteFromUrl(url).then((p) => {
    if (req !== paletteReq) return
    palette = p
    broadcast()
  })
}

let pollTimer: NodeJS.Timeout | null = null
async function pollSpotify(): Promise<void> {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = null
  if (spotify.connected) {
    const np = await spotify.nowPlaying()
    if (np) {
      spNow = np
      choosePlayback()
    } else broadcast()
  }
  // colours only need the track, so poll gently
  pollTimer = setTimeout(pollSpotify, !spotify.connected ? 5000 : spNow?.playing ? 2500 : 4000)
}

// ───────────────────────────── windows ─────────────────────────────

const preload = join(__dirname, '../preload/index.js')
const webPreferences = { preload, sandbox: false, contextIsolation: true, backgroundThrottling: false }

function loadRoute(win: BrowserWindow, route: string): void {
  if (isDev) win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}#${route}`)
  else win.loadFile(join(__dirname, '../renderer/index.html'), { hash: route })
}

function iconPath(): string {
  return app.isPackaged ? join(process.resourcesPath, 'resources', 'icon.png') : join(__dirname, '../../resources/icon.png')
}

function createAudioWindow(): void {
  audioWin = new BrowserWindow({ show: false, width: 200, height: 200, skipTaskbar: true, webPreferences })
  loadRoute(audioWin, '/audio')
  audioWin.on('closed', () => {
    audioWin = null
    if (!quitting) setTimeout(createAudioWindow, 2000)
  })
}

function enabledDisplayIds(): Set<number> {
  const s = settingsStore.data
  const primary = screen.getPrimaryDisplay().id
  const ids = new Set<number>()
  for (const d of screen.getAllDisplays()) {
    const flag = s.displays[String(d.id)]
    if (flag === true || (flag === undefined && d.id === primary)) ids.add(d.id)
  }
  return ids
}

function syncEdges(): void {
  const want = enabledDisplayIds()
  for (const [id, w] of edges) {
    if (!want.has(id) || w.isDestroyed()) {
      if (!w.isDestroyed()) w.destroy()
      edges.delete(id)
    }
  }
  for (const d of screen.getAllDisplays()) {
    if (!want.has(d.id)) continue
    const existing = edges.get(d.id)
    if (existing) {
      existing.setBounds(d.bounds)
      continue
    }
    const w = new BrowserWindow({
      ...d.bounds,
      transparent: true,
      backgroundColor: '#00000000',
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      show: false,
      title: 'Halo Light',
      webPreferences
    })
    w.setAlwaysOnTop(true, 'screen-saver')
    w.setIgnoreMouseEvents(true)
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    w.setMenu(null)
    loadRoute(w, `/edge?display=${d.id}`)
    w.webContents.once('did-finish-load', () => syncEdgeVisibility(true))
    edges.set(d.id, w)
  }
}

/** Light is shown while enabled and music plays or sound is heard; rests otherwise. */
function shouldGlow(): boolean {
  const s = settingsStore.data
  if (!s.enabled) return false
  const recentSound = Date.now() - lastSoundAt < 2500
  return playback.playing || recentSound
}

let hideTimer: NodeJS.Timeout | null = null
function syncEdgeVisibility(force = false): void {
  const glow = shouldGlow()
  if (glow) {
    if (hideTimer) {
      clearTimeout(hideTimer)
      hideTimer = null
    }
    for (const w of edges.values()) {
      if (w.isDestroyed()) continue
      if (!w.isVisible() || force) {
        w.showInactive()
        w.setAlwaysOnTop(true, 'screen-saver')
      }
    }
  } else if (!hideTimer) {
    // let the renderer fade out first, then stop drawing entirely
    hideTimer = setTimeout(() => {
      hideTimer = null
      if (shouldGlow()) return
      for (const w of edges.values()) if (!w.isDestroyed() && w.isVisible()) w.hide()
    }, 1600)
  }
}

function syncKeepAwake(): void {
  const want = settingsStore.data.keepAwake && settingsStore.data.enabled && (playback.playing || soundActive)
  if (want && keepAwakeId === null) keepAwakeId = powerSaveBlocker.start('prevent-display-sleep')
  if (!want && keepAwakeId !== null) {
    powerSaveBlocker.stop(keepAwakeId)
    keepAwakeId = null
  }
}

const PANEL_W = 400
const PANEL_H = 720

function createPanel(): void {
  panelWin = new BrowserWindow({
    width: PANEL_W,
    height: PANEL_H,
    show: false,
    frame: false,
    resizable: false,
    transparent: true,
    backgroundColor: '#00000000',
    skipTaskbar: true,
    alwaysOnTop: true,
    fullscreenable: false,
    title: 'Halo',
    icon: iconPath(),
    webPreferences
  })
  panelWin.setMenu(null)
  panelWin.on('blur', () => {
    if (!panelWin || panelWin.webContents.isDevToolsOpened()) return
    panelWin.hide()
    panelHiddenAt = Date.now()
  })
  panelWin.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      panelWin?.hide()
    }
  })
  panelWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  loadRoute(panelWin, '/panel')
}

function showPanel(): void {
  if (!panelWin || panelWin.isDestroyed()) createPanel()
  const w = panelWin!
  const tb = tray?.getBounds()
  const point = tb && tb.width ? { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 } : screen.getCursorScreenPoint()
  const wa = screen.getDisplayNearestPoint(point).workArea
  const h = Math.min(PANEL_H, wa.height - 16)
  let x = Math.round(point.x - PANEL_W / 2)
  x = Math.max(wa.x + 8, Math.min(x, wa.x + wa.width - PANEL_W - 8))
  // taskbar at top → open downwards, otherwise sit above it
  const y = point.y < wa.y + wa.height / 2 ? wa.y + 8 : wa.y + wa.height - h - 8
  w.setBounds({ x, y, width: PANEL_W, height: h })
  w.show()
  w.focus()
}

function togglePanel(): void {
  // a click on the tray blurs (and hides) the panel first; don't instantly reopen it
  if (panelWin?.isVisible()) panelWin.hide()
  else if (Date.now() - panelHiddenAt > 250) showPanel()
}

function openMotion(): void {
  if (motionWin && !motionWin.isDestroyed()) {
    motionWin.show()
    motionWin.focus()
    return
  }
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  motionWin = new BrowserWindow({ ...d.bounds, frame: false, show: false, backgroundColor: '#000000', title: 'Halo — Motion artwork', icon: iconPath(), webPreferences })
  motionWin.setMenu(null)
  motionWin.once('ready-to-show', () => {
    motionWin?.setFullScreen(true)
    motionWin?.show()
    motionWin?.focus()
  })
  motionWin.on('closed', () => {
    motionWin = null
    broadcast()
  })
  loadRoute(motionWin, '/motion')
  panelWin?.hide()
  broadcast()
}

// ───────────────────────────── tray ─────────────────────────────

let trayKey = ''
function rebuildTray(): void {
  if (!tray) return
  const s = settingsStore.data
  const key = JSON.stringify([s.enabled, playback.track?.id])
  if (key === trayKey) return
  trayKey = key
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: playback.track ? `♪  ${playback.track.title} — ${playback.track.artist}`.slice(0, 60) : 'Nothing playing', enabled: false },
      { type: 'separator' },
      { label: 'Light on', type: 'checkbox', checked: s.enabled, click: (i) => setSettings({ enabled: i.checked }) },
      { label: 'Motion artwork', click: openMotion },
      { label: 'Settings…', click: showPanel },
      { type: 'separator' },
      {
        label: 'Quit Halo',
        click: () => {
          quitting = true
          app.quit()
        }
      }
    ])
  )
  tray.setToolTip(playback.track ? `Halo — ${playback.track.title}` : 'Halo')
}

function createTray(): void {
  tray = new Tray(nativeImage.createFromPath(iconPath()).resize({ width: 16, height: 16 }))
  tray.on('click', togglePanel)
  rebuildTray()
}

// ───────────────────────────── settings & IPC ─────────────────────────────

function setSettings(patch: Partial<Settings>): void {
  const s = settingsStore.data
  const displaysChanged = patch.displays && JSON.stringify(patch.displays) !== JSON.stringify(s.displays)
  Object.assign(s, patch)
  settingsStore.save()
  if (displaysChanged) syncEdges()
  broadcast()
}

function relayLevel(l: Level): void {
  if (l.active) lastSoundAt = Date.now()
  if (l.active !== soundActive) {
    soundActive = l.active
    broadcast()
  }
  for (const w of edges.values()) if (!w.isDestroyed() && w.isVisible()) w.webContents.send('level', l)
  if (panelWin && !panelWin.isDestroyed() && panelWin.isVisible()) panelWin.webContents.send('level', l)
  if (motionWin && !motionWin.isDestroyed()) motionWin.webContents.send('level', l)
}

function registerIpc(): void {
  ipcMain.handle('state:get', () => fullState())
  ipcMain.on('settings:set', (_e, patch: Partial<Settings>) => setSettings(patch))
  ipcMain.on('level', (_e, l: Level) => relayLevel(l))
  ipcMain.on('audio:status', (_e, st: Status['audio']) => {
    audioStatus = st
    broadcast()
  })
  ipcMain.handle('spotify:connect', async () => {
    try {
      await spotify.connect(settingsStore.data.spotifyClientId)
      pollSpotify()
      return { ok: true }
    } catch (e: any) {
      spotify.lastError = e?.message
      broadcast()
      return { ok: false, error: e?.message }
    }
  })
  ipcMain.on('spotify:disconnect', () => {
    spotify.disconnect()
    spNow = null
    choosePlayback()
  })
  ipcMain.on('motion:open', openMotion)
  ipcMain.on('motion:close', () => motionWin?.close())
  ipcMain.on('motion:fullscreen', () => motionWin && motionWin.setFullScreen(!motionWin.isFullScreen()))
  ipcMain.on('panel:hide', () => panelWin?.hide())
  ipcMain.on('app:quit', () => {
    quitting = true
    app.quit()
  })
  ipcMain.on('open:external', (_e, url: string) => {
    if (/^https:\/\/(developer\.spotify\.com)\//.test(url)) shell.openExternal(url)
  })
  ipcMain.handle('login-item:get', () => app.getLoginItemSettings().openAtLogin)
  ipcMain.on('login-item:set', (_e, on: boolean) => app.setLoginItemSettings({ openAtLogin: !!on, args: ['--hidden'] }))
}

/** System audio for beat detection: answer the audio window's capture request with loopback audio. */
function setupAudioCapture(): void {
  session.defaultSession.setDisplayMediaRequestHandler(
    (_req, callback) => {
      desktopCapturer
        .getSources({ types: ['screen'] })
        .then((sources) => {
          if (!sources.length) return callback({})
          callback({ video: sources[0], audio: 'loopback' })
        })
        .catch(() => callback({}))
    },
    { useSystemPicker: false }
  )
}

// ───────────────────────────── boot ─────────────────────────────

app.on('second-instance', showPanel)
app.on('before-quit', () => {
  quitting = true
  winMedia?.stop()
})
app.on('window-all-closed', () => {
  /* tray app */
})

app.whenReady().then(() => {
  settingsStore = new JsonStore<Settings>('settings.json', DEFAULT_SETTINGS)
  spotify = new Spotify()
  spotify.onChange = () => broadcast()
  winMedia = new WinMedia()
  winMedia.onUpdate = (np) => {
    const prev = sysNow
    sysNow = np
    if (spotify.connected && prev?.track?.id !== np?.track?.id) pollSpotify()
    choosePlayback()
  }

  registerIpc()
  setupAudioCapture()
  winMedia.start()
  createTray()
  createAudioWindow()
  syncEdges()
  createPanel()
  if (!process.argv.includes('--hidden')) panelWin!.once('ready-to-show', () => showPanel())
  pollSpotify()

  if (process.env.HALO_DEMO === '1') {
    // dev aid: pretend a song is playing so the light can be checked without music
    sysNow = { track: { id: 'demo', title: 'Demo Song', artist: 'Halo', album: '', durationMs: 200000 }, playing: true, positionMs: 0, at: Date.now(), app: 'Demo' }
    palette = { primary: '#7c5cff', secondary: '#ff5ca8' }
    winMedia.available = false
    choosePlayback()
  }

  // heartbeat: lets the light rest after sound stops
  setInterval(() => syncEdgeVisibility(), 1000)

  screen.on('display-added', () => {
    syncEdges()
    broadcast()
  })
  screen.on('display-removed', () => {
    syncEdges()
    broadcast()
  })
  screen.on('display-metrics-changed', () => syncEdges())
  broadcast()
})
