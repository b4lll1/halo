import { useEffect, type ReactElement } from 'react'
import { api } from '@/api'
import type { Level } from '@shared/types'

/**
 * Hidden window: captures system audio (loopback — never the microphone),
 * detects beats and loudness, and streams ~60 levels per second to the main
 * process, which relays them to the light windows.
 *
 * Beat detection = spectral flux onset detector with an adaptive threshold,
 * weighted toward the low end, plus auto-gained loudness and bass envelopes.
 */

let sensitivity = 0.6

export function AudioEngine(): ReactElement {
  useEffect(() => {
    const offState = api.onState((s) => {
      sensitivity = s.settings.sensitivity
    })
    api.getState().then((s) => (sensitivity = s.settings.sensitivity))
    let stop = (): void => {}
    let cancelled = false

    const start = async (attempt = 0): Promise<void> => {
      api.setAudioStatus({ state: 'starting' })
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
        stream.getVideoTracks().forEach((t) => t.stop()) // only the sound is used
        const tracks = stream.getAudioTracks()
        if (!tracks.length) throw new Error('No system audio track was provided')
        if (cancelled) {
          tracks.forEach((t) => t.stop())
          return
        }
        stop = analyse(new MediaStream(tracks))
        tracks[0].addEventListener('ended', () => {
          stop()
          if (!cancelled) setTimeout(() => start(), 2000)
        })
        api.setAudioStatus({ state: 'live' })
      } catch (e: any) {
        api.setAudioStatus({ state: 'unavailable', error: e?.message ?? String(e) })
        // device changes etc. — retry with backoff
        if (!cancelled) setTimeout(() => start(attempt + 1), Math.min(30000, 3000 * (attempt + 1)))
      }
    }
    start()
    return () => {
      cancelled = true
      stop()
      offState()
    }
  }, [])
  return <div />
}

function analyse(stream: MediaStream): () => void {
  const ctx = new AudioContext({ latencyHint: 'interactive' })
  const src = ctx.createMediaStreamSource(stream)
  const an = ctx.createAnalyser()
  an.fftSize = 2048
  an.smoothingTimeConstant = 0.2
  src.connect(an) // not connected to the speakers — analysis only

  const bins = an.frequencyBinCount
  const binHz = ctx.sampleRate / an.fftSize
  const freq = new Uint8Array(bins)
  const prev = new Float32Array(bins)
  const wave = new Float32Array(an.fftSize)
  const bassTo = Math.max(2, Math.round(160 / binHz))
  const fluxTo = Math.min(bins, Math.round(9000 / binHz))

  const hist: number[] = []
  let beat = 0
  let lastOnset = 0
  let peakRms = 0.02
  let peakBass = 0.1
  let energy = 0
  let bass = 0
  let lastSound = 0
  let last = performance.now()

  const timer = setInterval(() => {
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
    const now = performance.now()
    const dt = Math.min(100, now - last)
    last = now

    an.getByteFrequencyData(freq)
    an.getFloatTimeDomainData(wave)

    // loudness
    let sum = 0
    for (let i = 0; i < wave.length; i++) sum += wave[i] * wave[i]
    const rms = Math.sqrt(sum / wave.length)
    if (rms > 0.0035) lastSound = now
    const active = now - lastSound < 1200

    // spectral flux (bass weighted)
    let flux = 0
    let bassSum = 0
    for (let i = 1; i < fluxTo; i++) {
      const m = freq[i] / 255
      const d = m - prev[i]
      if (d > 0) flux += d * (i < bassTo ? 3 : i < bassTo * 4 ? 1.4 : 0.6)
      prev[i] = m
      if (i < bassTo) bassSum += m
    }
    const bassNow = bassSum / bassTo

    // adaptive threshold over ~0.8 s of history
    hist.push(flux)
    if (hist.length > 48) hist.shift()
    const mean = hist.reduce((a, b) => a + b, 0) / hist.length
    const sd = Math.sqrt(hist.reduce((a, b) => a + (b - mean) * (b - mean), 0) / hist.length)
    const k = 1.75 - sensitivity * 1.1 // more sensitive → lower threshold
    if (active && flux > mean + k * sd && flux > 0.6 && now - lastOnset > 120) {
      lastOnset = now
      beat = Math.min(1, 0.55 + (flux - mean) / (sd * 4 + 0.001))
    }
    beat *= Math.exp(-dt / 170)

    // auto-gain envelopes
    peakRms = Math.max(rms, peakRms * Math.exp(-dt / 6000), 0.01)
    peakBass = Math.max(bassNow, peakBass * Math.exp(-dt / 6000), 0.05)
    const eT = active ? Math.min(1, rms / peakRms) : 0
    const bT = active ? Math.min(1, bassNow / peakBass) : 0
    energy += (eT - energy) * (eT > energy ? 0.35 : 0.08)
    bass += (bT - bass) * (bT > bass ? 0.5 : 0.12)

    const lvl: Level = { beat, energy, bass, active }
    api.sendLevel(lvl)
  }, 16)

  return () => {
    clearInterval(timer)
    stream.getTracks().forEach((t) => t.stop())
    ctx.close().catch(() => {})
  }
}
