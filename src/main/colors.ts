import { nativeImage } from 'electron'
import type { Palette } from '@shared/types'

/**
 * Picks two vivid, distinct colours from an album cover for the light:
 * the strongest vivid colour, then the best one at least ~40° of hue away.
 */

type RGB = [number, number, number]
type HSL = [number, number, number]

function rgbToHsl([r, g, b]: RGB): HSL {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h / 6, s, l]
}

function hslToHex(h: number, s: number, l: number): string {
  const f = (n: number): string => {
    const k = (n + h * 12) % 12
    const a = s * Math.min(l, 1 - l)
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, '0')
  }
  return `#${f(0)}${f(8)}${f(4)}`
}

const cache = new Map<string, Palette | null>()

export async function paletteFromUrl(url: string): Promise<Palette | null> {
  if (cache.has(url)) return cache.get(url)!
  let buf: Buffer
  try {
    if (url.startsWith('data:')) buf = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
    else {
      const r = await fetch(url, { signal: AbortSignal.timeout(6000) })
      if (!r.ok) return null
      buf = Buffer.from(await r.arrayBuffer())
    }
  } catch {
    return null
  }
  const p = paletteFromBuffer(buf)
  if (cache.size > 100) cache.clear()
  cache.set(url, p)
  return p
}

export function paletteFromBuffer(buf: Buffer): Palette | null {
  const img = nativeImage.createFromBuffer(buf)
  if (img.isEmpty()) return null
  const bmp = img.resize({ width: 48, height: 48, quality: 'good' }).toBitmap() // BGRA
  const buckets = new Map<string, { n: number; r: number; g: number; b: number }>()
  for (let i = 0; i + 3 < bmp.length; i += 4) {
    const b = bmp[i]
    const g = bmp[i + 1]
    const r = bmp[i + 2]
    const k = `${r >> 4},${g >> 4},${b >> 4}`
    const e = buckets.get(k)
    if (e) {
      e.n++
      e.r += r
      e.g += g
      e.b += b
    } else buckets.set(k, { n: 1, r, g, b })
  }
  const cols = [...buckets.values()].map((e) => {
    const hsl = rgbToHsl([e.r / e.n, e.g / e.n, e.b / e.n])
    const [, s, l] = hsl
    const score = l < 0.1 || l > 0.94 ? 0 : e.n * s * s * (1 - Math.abs(l - 0.55))
    return { hsl, score, n: e.n }
  })
  cols.sort((a, b) => b.score - a.score)
  const first = cols[0]
  if (!first || first.hsl[1] < 0.14) {
    // greyscale cover: soft white with a cool tint
    return { primary: '#f2f4ff', secondary: '#9fb4ff' }
  }
  const hueDist = (a: number, b: number): number => {
    const d = Math.abs(a - b)
    return Math.min(d, 1 - d)
  }
  const second = cols.find((c) => c.score > first.score * 0.08 && hueDist(c.hsl[0], first.hsl[0]) > 0.11) ?? null
  const vivid = (h: HSL): string => hslToHex(h[0], Math.max(0.7, Math.min(1, h[1] * 1.25)), 0.6)
  const primary = vivid(first.hsl)
  // no distinct second hue on the cover → rotate the hue for a tasteful partner
  const secondary = second ? vivid(second.hsl) : hslToHex((first.hsl[0] + 0.08) % 1, Math.max(0.7, first.hsl[1]), 0.68)
  return { primary, secondary }
}
