import { app } from 'electron'
import { spawn, ChildProcessWithoutNullStreams } from 'child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { Track } from '@shared/types'

/**
 * Reads "what's playing" from Windows' System Media Transport Controls
 * (the same API the volume flyout uses). Works with Spotify, Apple Music,
 * browsers, etc. Implemented with a long-lived Windows PowerShell 5.1 process
 * (which can project WinRT types) so no native Node module is needed.
 */

const SCRIPT = String.raw`
param([string]$artDir)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + '`' + String.raw`1'
})[0]
function Await($op, [Type]$t) {
  $task = $asTaskGeneric.MakeGenericMethod($t).Invoke($null, @($op))
  $null = $task.Wait(3000)
  return $task.Result
}
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
$mgrType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
$propType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType=WindowsRuntime]
$streamType = [Windows.Storage.Streams.IRandomAccessStreamWithContentType]
$lastArtKey = ''
$artPath = ''
$artCounter = 0
$mgr = Await ($mgrType::RequestAsync()) $mgrType
[Console]::Out.WriteLine('{"ready":true}'); [Console]::Out.Flush()
$last = ''
$lastSent = [DateTime]::MinValue
while ($true) {
  try {
    $sessions = @($mgr.GetSessions())
    $pick = $null
    foreach ($s in $sessions) {
      $st = $s.GetPlaybackInfo().PlaybackStatus.ToString()
      $id = $s.SourceAppUserModelId
      $score = 0
      if ($st -eq 'Playing') { $score += 10 }
      if ($id -match 'Spotify') { $score += 3 }
      if ($id -match 'AppleMusic|AppleInc') { $score += 2 }
      if ($pick -eq $null -or $score -gt $pick.score) { $pick = @{ s = $s; score = $score } }
    }
    if ($pick -eq $null) { $out = '{"none":true}' }
    else {
      $s = $pick.s
      $p = Await ($s.TryGetMediaPropertiesAsync()) $propType
      $tl = $s.GetTimelineProperties()
      $key = [string]$p.Title + '|' + [string]$p.Artist
      if ($key -ne $lastArtKey) {
        $lastArtKey = $key
        $artPath = ''
        try {
          if ($p.Thumbnail -ne $null -and $artDir) {
            $stream = Await ($p.Thumbnail.OpenReadAsync()) $streamType
            $net = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
            $artCounter++
            $artPath = Join-Path $artDir ('art-' + ($artCounter % 4) + '.img')
            $fs = [System.IO.File]::Create($artPath)
            $net.CopyTo($fs)
            $fs.Close()
            $net.Dispose()
          }
        } catch { $artPath = '' }
      }
      $o = [ordered]@{
        app = $s.SourceAppUserModelId
        title = $p.Title
        artist = $p.Artist
        album = $p.AlbumTitle
        status = $s.GetPlaybackInfo().PlaybackStatus.ToString()
        posMs = [int64]$tl.Position.TotalMilliseconds
        endMs = [int64]$tl.EndTime.TotalMilliseconds
        updatedMs = [int64]$tl.LastUpdatedTime.ToUnixTimeMilliseconds()
        art = $artPath
      }
      $out = $o | ConvertTo-Json -Compress
    }
    $now = Get-Date
    if ($out -ne $last -or ($now - $lastSent).TotalSeconds -ge 5) {
      [Console]::Out.WriteLine($out); [Console]::Out.Flush()
      $last = $out
      $lastSent = $now
    }
  } catch {
    [Console]::Out.WriteLine('{"error":' + (ConvertTo-Json ([string]$_.Exception.Message) -Compress) + '}'); [Console]::Out.Flush()
    Start-Sleep -Milliseconds 1500
  }
  Start-Sleep -Milliseconds 350
}
`

export interface SystemNowPlaying {
  track: Track | null
  playing: boolean
  positionMs: number
  at: number
  app?: string
}

export class WinMedia {
  available = process.platform === 'win32'
  running = false
  error: string | undefined
  current: SystemNowPlaying | null = null
  onUpdate: (np: SystemNowPlaying | null) => void = () => {}
  private proc: ChildProcessWithoutNullStreams | null = null
  private buf = ''
  private restarts = 0
  private artFile = ''
  private artData: string | undefined

  start(): void {
    if (!this.available || this.proc) return
    const file = join(app.getPath('userData'), 'media-watch.ps1')
    writeFileSync(file, '﻿' + SCRIPT, 'utf8')
    const artDir = join(app.getPath('userData'), 'art')
    if (!existsSync(artDir)) mkdirSync(artDir, { recursive: true })
    const proc = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file, '-artDir', artDir], {
      windowsHide: true
    })
    this.proc = proc
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (chunk: string) => {
      this.buf += chunk
      let nl: number
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl).trim()
        this.buf = this.buf.slice(nl + 1)
        if (line) this.handle(line)
      }
    })
    proc.stderr.on('data', (d) => {
      this.error = String(d).slice(0, 300)
    })
    proc.on('exit', () => {
      this.proc = null
      this.running = false
      if (this.restarts++ < 20) setTimeout(() => this.start(), 3000)
    })
  }

  stop(): void {
    this.restarts = 999
    this.proc?.kill()
    this.proc = null
  }

  private handle(line: string): void {
    let j: any
    try {
      j = JSON.parse(line.replace(/^﻿/, ''))
    } catch {
      return
    }
    if (j.ready) {
      this.running = true
      this.error = undefined
      this.restarts = 0
      return
    }
    if (j.error) {
      this.error = j.error
      return
    }
    if (j.none || !j.title) {
      this.current = null
      this.onUpdate(null)
      return
    }
    const playing = j.status === 'Playing'
    const now = Date.now()
    // Extrapolate from the timeline's last update when playing.
    let pos = Number(j.posMs) || 0
    const upd = Number(j.updatedMs) || now
    if (playing && upd > 0 && upd <= now) pos += Math.min(now - upd, 30_000)
    const dur = Number(j.endMs) || 0
    if (dur > 0) pos = Math.min(pos, dur)
    // album art thumbnail written by the script → data URL
    const artFile = String(j.art ?? '')
    if (artFile !== this.artFile) {
      this.artFile = artFile
      this.artData = undefined
      if (artFile) {
        try {
          const buf = readFileSync(artFile)
          const png = buf[0] === 0x89 && buf[1] === 0x50
          this.artData = `data:image/${png ? 'png' : 'jpeg'};base64,${buf.toString('base64')}`
        } catch {
          this.artData = undefined
        }
      }
    }
    const artist = String(j.artist ?? '')
    const title = String(j.title ?? '')
    this.current = {
      track: {
        id: `sys:${title.toLowerCase()}|${artist.toLowerCase()}`,
        title,
        artist,
        album: String(j.album ?? ''),
        durationMs: dur,
        artUrl: this.artData
      },
      playing,
      positionMs: pos,
      at: now,
      app: prettyApp(String(j.app ?? ''))
    }
    this.onUpdate(this.current)
  }
}

function prettyApp(id: string): string {
  if (/spotify/i.test(id)) return 'Spotify'
  if (/apple/i.test(id)) return 'Apple Music'
  if (/chrome/i.test(id)) return 'Chrome'
  if (/msedge/i.test(id)) return 'Edge'
  if (/firefox/i.test(id)) return 'Firefox'
  if (/zune|media/i.test(id)) return 'Media Player'
  return id.replace(/\.exe$/i, '').split(/[!\\]/).pop() || id
}
