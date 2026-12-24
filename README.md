# Halo

Ambient light around the edges of your screen that follows your music. The colours come from the album art, and the light pulses to the beat.

![Halo edge light pulsing around the screen](assets/demo.gif)

| Settings panel | Motion artwork |
|---|---|
| <img src="assets/panel.png" alt="Halo settings panel" width="260"> | <img src="assets/motion-artwork.png" alt="Halo motion artwork view" width="520"> |

**Built with** Electron, React, TypeScript, WebGL and the Web Audio API, for Windows.

## Run it (Windows)

1. Install **Node.js 20+** from https://nodejs.org.
2. Double-click `Start Halo.bat`, or run this in a terminal in this folder:
   ```
   npm install
   npm run dev
   ```
3. Build an installer (`dist\Halo-Setup-1.0.0.exe`) with `npm run dist`.

Halo lives in the **system tray**. Click the icon to open the settings panel. Right-click it to turn the light on or off, open Motion artwork, or quit.

## What it does

- **Edge light:** a click-through glow on the screen edges, drawn with a GPU shader. You can choose one colour or a two-colour gradient that slowly travels around the frame.
- **Dance to the beat:** reads your **system audio** (what's playing, never the microphone, nothing recorded or saved), detects beats and loudness, and widens and brightens the light on each hit. **Hold still** keeps it steady.
- **Shaping:** thickness, glow, brightness, beat sensitivity, colour flow speed, rounded corners.
- **Colours:** picked from the current album art automatically, or set your own with two colour wheels and brightness sliders.
- **Displays:** light the built-in screen, an external monitor, or all of them.
- **Rests when silent:** the light fades out and stops drawing when nothing plays.
- **Keep awake:** keeps the screen on while music plays.
- **Motion artwork:** the album cover fills the screen, floating in 3D over a blurred, drifting backdrop and breathing with the beat. **Esc** closes it, **F** toggles fullscreen.

## Where it gets "what's playing"

- **Windows media controls** (default): any app that shows up in the Windows volume flyout, such as Spotify, Apple Music, browsers or Media Player. Album art comes from there too.
- **Spotify (optional):** sharper cover art. Same setup as [Lyriq](https://github.com/b4lll1/lyriq). In your Spotify developer app, add a second Redirect URI: `http://127.0.0.1:8899/callback` (you can reuse the same app and Client ID).

## Files

| File | Purpose |
|---|---|
| `src/main/index.ts` | Tray, panel, one light window per display, motion window, system-audio permission, keep-awake |
| `src/renderer/src/audio/AudioEngine.tsx` | System-audio capture and beat detection (spectral flux with an adaptive threshold, auto-gain) |
| `src/renderer/src/edge/EdgeCanvas.tsx` | The WebGL light shader |
| `src/renderer/src/panel/Panel.tsx` | Settings panel |
| `src/renderer/src/motion/Motion.tsx` | Motion artwork |
| `src/main/colors.ts` | Two-colour palette from album art |
| `src/main/winmedia.ts` | Windows media session and album thumbnail |

Preview without music: `set HALO_DEMO=1 && npm run dev`.

---

Designed and built by [M. Umer Aamir](https://github.com/b4lll1).
