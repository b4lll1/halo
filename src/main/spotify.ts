import { shell } from 'electron'
import { createServer, Server } from 'http'
import { createHash, randomBytes } from 'crypto'
import { SecretStore } from './store'
import { SPOTIFY_REDIRECT_PORT, SPOTIFY_REDIRECT_URI, type Track } from '@shared/types'

/**
 * Spotify Web API connection (Authorization Code + PKCE — no client secret needed).
 * The user creates their own app at developer.spotify.com and pastes the Client ID.
 */

const SCOPES = ['user-read-currently-playing', 'user-read-playback-state']

interface Tokens {
  access: string
  refresh: string
  expiresAt: number
  clientId: string
  user?: string
}

export interface SpotifyNowPlaying {
  track: Track | null
  playing: boolean
  positionMs: number
  at: number
}

const b64url = (buf: Buffer): string => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export class Spotify {
  private secrets = new SecretStore('spotify.bin')
  private tokens: Tokens | null = this.secrets.read<Tokens>()
  private server: Server | null = null
  private retryAfter = 0
  lastError: string | undefined
  onChange: () => void = () => {}

  get connected(): boolean {
    return !!this.tokens?.refresh
  }
  get user(): string | undefined {
    return this.tokens?.user
  }

  disconnect(): void {
    this.tokens = null
    this.secrets.clear()
    this.lastError = undefined
    this.onChange()
  }

  /** Opens the browser for login; resolves once the callback is handled. */
  connect(clientId: string): Promise<void> {
    clientId = clientId.trim()
    if (!clientId) return Promise.reject(new Error('Add your Spotify Client ID first.'))
    const verifier = b64url(randomBytes(48))
    const challenge = b64url(createHash('sha256').update(verifier).digest())
    const state = b64url(randomBytes(16))

    this.server?.close()
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.server?.close()
        reject(new Error('Spotify login timed out.'))
      }, 5 * 60 * 1000)

      const server = createServer(async (req, res) => {
        const url = new URL(req.url ?? '/', SPOTIFY_REDIRECT_URI)
        if (url.pathname !== '/callback') {
          res.writeHead(404).end()
          return
        }
        const finish = (ok: boolean, msg: string): void => {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(page(ok, msg))
          clearTimeout(timeout)
          setTimeout(() => server.close(), 300)
        }
        const err = url.searchParams.get('error')
        if (err) {
          finish(false, `Spotify said: ${err}`)
          reject(new Error(err))
          return
        }
        if (url.searchParams.get('state') !== state) {
          finish(false, 'Login state did not match. Please try again.')
          reject(new Error('state mismatch'))
          return
        }
        try {
          const code = url.searchParams.get('code') ?? ''
          const json = await tokenRequest({
            grant_type: 'authorization_code',
            code,
            redirect_uri: SPOTIFY_REDIRECT_URI,
            client_id: clientId,
            code_verifier: verifier
          })
          this.tokens = {
            access: json.access_token,
            refresh: json.refresh_token,
            expiresAt: Date.now() + (json.expires_in - 60) * 1000,
            clientId
          }
          this.tokens.user = await this.fetchUser().catch(() => undefined)
          this.secrets.write(this.tokens)
          this.lastError = undefined
          finish(true, 'Spotify is connected. You can close this tab and press play.')
          this.onChange()
          resolve()
        } catch (e: any) {
          finish(false, e?.message ?? 'Token exchange failed')
          reject(e)
        }
      })
      server.on('error', (e) => {
        clearTimeout(timeout)
        reject(new Error(`Could not open port ${SPOTIFY_REDIRECT_PORT}: ${e.message}`))
      })
      server.listen(SPOTIFY_REDIRECT_PORT, '127.0.0.1', () => {
        const q = new URLSearchParams({
          response_type: 'code',
          client_id: clientId,
          scope: SCOPES.join(' '),
          redirect_uri: SPOTIFY_REDIRECT_URI,
          code_challenge_method: 'S256',
          code_challenge: challenge,
          state
        })
        shell.openExternal(`https://accounts.spotify.com/authorize?${q}`)
      })
      this.server = server
    })
  }

  private async accessToken(): Promise<string | null> {
    if (!this.tokens) return null
    if (Date.now() < this.tokens.expiresAt) return this.tokens.access
    try {
      const json = await tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: this.tokens.refresh,
        client_id: this.tokens.clientId
      })
      this.tokens.access = json.access_token
      if (json.refresh_token) this.tokens.refresh = json.refresh_token
      this.tokens.expiresAt = Date.now() + (json.expires_in - 60) * 1000
      this.secrets.write(this.tokens)
      return this.tokens.access
    } catch (e: any) {
      this.lastError = 'Session expired — reconnect Spotify.'
      if (/invalid_grant/.test(String(e?.message))) this.disconnect()
      return null
    }
  }

  private async fetchUser(): Promise<string | undefined> {
    const tok = this.tokens?.access
    if (!tok) return undefined
    const r = await fetch('https://api.spotify.com/v1/me', { headers: { Authorization: `Bearer ${tok}` } })
    if (!r.ok) return undefined
    const j: any = await r.json()
    return j.display_name || j.id
  }

  /** Returns null when not connected / rate limited (caller keeps previous state). */
  async nowPlaying(): Promise<SpotifyNowPlaying | null> {
    if (!this.connected || Date.now() < this.retryAfter) return null
    const tok = await this.accessToken()
    if (!tok) return null
    const t0 = Date.now()
    let r: Response
    try {
      r = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
        headers: { Authorization: `Bearer ${tok}` },
        signal: AbortSignal.timeout(4000)
      })
    } catch {
      this.lastError = 'Network error reaching Spotify'
      return null
    }
    const t1 = Date.now()
    if (r.status === 204) {
      this.lastError = undefined
      return { track: null, playing: false, positionMs: 0, at: t1 }
    }
    if (r.status === 401) {
      if (this.tokens) this.tokens.expiresAt = 0
      return null
    }
    if (r.status === 429) {
      const ra = Number(r.headers.get('retry-after') ?? '5')
      this.retryAfter = Date.now() + Math.min(120, Math.max(1, ra)) * 1000
      this.lastError = 'Spotify rate limit — backing off'
      return null
    }
    if (r.status === 403) {
      this.lastError = 'Spotify refused access (dev apps need the owner on Premium and your account added under User Management).'
      return null
    }
    if (!r.ok) {
      this.lastError = `Spotify error ${r.status}`
      return null
    }
    const j: any = await r.json()
    this.lastError = undefined
    const item = j.item
    if (!item || j.currently_playing_type !== 'track') return { track: null, playing: false, positionMs: 0, at: t1 }
    const images: any[] = item.album?.images ?? []
    const art = images.sort((a, b) => (a.width ?? 0) - (b.width ?? 0)).find((i) => (i.width ?? 0) >= 250) ?? images[images.length - 1]
    return {
      track: {
        id: `sp:${item.id}`,
        title: item.name,
        artist: (item.artists ?? []).map((a: any) => a.name).join(', '),
        album: item.album?.name ?? '',
        durationMs: item.duration_ms ?? 0,
        artUrl: art?.url
      },
      playing: !!j.is_playing,
      positionMs: j.progress_ms ?? 0,
      at: Math.round((t0 + t1) / 2) // compensate for request latency
    }
  }
}

async function tokenRequest(body: Record<string, string>): Promise<any> {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body)
  })
  const j: any = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error_description || j.error || `token error ${r.status}`)
  return j
}

function page(ok: boolean, msg: string): string {
  const color = ok ? '#1ed760' : '#ff5c5c'
  return `<!doctype html><meta charset="utf-8"><title>Halo</title>
<style>body{margin:0;height:100vh;display:grid;place-items:center;background:radial-gradient(circle at 30% 20%,#1b2b22,#050505 60%);color:#fff;font:16px system-ui,Segoe UI,sans-serif}
.c{text-align:center}.d{width:14px;height:14px;border-radius:50%;background:${color};box-shadow:0 0 24px ${color};margin:0 auto 18px}
h1{font:400 40px Georgia,serif;margin:0 0 8px}p{opacity:.7}</style>
<div class="c"><div class="d"></div><h1>${ok ? 'Connected' : 'Something went wrong'}</h1><p>${msg.replace(/</g, '&lt;')}</p></div>`
}
