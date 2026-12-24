import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { Check, Copy, ExternalLink, Film, Music2, Power, X } from 'lucide-react'
import type { AppState, Settings } from '@shared/types'
import { DEFAULT_SETTINGS, SPOTIFY_REDIRECT_URI } from '@shared/types'
import { api, useAppState, useLevelRef } from '@/api'
import { EdgeCanvas } from '@/edge/EdgeCanvas'
import { subscribe } from '@/clock'

/** Tray flyout: everything about the light in one scrollable panel. */
export function Panel(): ReactElement | null {
  const s = useAppState()
  const levelRef = useLevelRef()
  useEffect(() => {
    if (window.halo) document.documentElement.classList.add('transparent')
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') api.hidePanel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  if (!s) return null
  const st = s.settings
  const set = (p: Partial<Settings>): void => api.setSettings(p)

  return (
    <div className="panel">
      <header className="ph">
        <div className="brand">
          <span className="halo-dot" />
          Halo
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="muted small">{st.enabled ? 'On' : 'Off'}</span>
          <Switch on={st.enabled} onChange={(v) => set({ enabled: v })} />
          <button className="ghost" onClick={() => api.hidePanel()} aria-label="Close">
            <X size={16} />
          </button>
        </div>
      </header>

      <div className="pscroll">
        {/* live preview of the light */}
        <div className="preview">
          <div className="preview-screen">
            <NowPlaying s={s} levelRef={levelRef} />
          </div>
          <EdgeCanvas settings={st} palette={s.palette} levelRef={levelRef} glowing audioLive={s.status.audio.state === 'live'} scale={0.42} radius={14} />
        </div>

        <Section title="Make your screen your mood">
          <Field label="Light">
            <Seg value={st.gradient ? 'g' : 's'} onChange={(v) => set({ gradient: v === 'g' })} options={[{ v: 's', l: 'One colour' }, { v: 'g', l: 'Gradient' }]} />
          </Field>
          <Field label="Motion">
            <Seg value={st.dance ? 'd' : 's'} onChange={(v) => set({ dance: v === 'd' })} options={[{ v: 'd', l: 'Dance to the beat' }, { v: 's', l: 'Hold still' }]} />
          </Field>
          <Slider label="Thickness" value={st.thickness} min={2} max={40} onChange={(v) => set({ thickness: v })} fmt={(v) => `${v}px`} />
          <Slider label="Glow" value={st.glow} min={0} max={160} onChange={(v) => set({ glow: v })} fmt={(v) => `${v}`} />
          <Slider label="Brightness" value={Math.round(st.brightness * 100)} min={20} max={100} onChange={(v) => set({ brightness: v / 100 })} fmt={(v) => `${v}%`} />
          {st.dance && <Slider label="Beat sensitivity" value={Math.round(st.sensitivity * 100)} min={0} max={100} onChange={(v) => set({ sensitivity: v / 100 })} fmt={(v) => `${v}%`} />}
          {st.gradient && <Slider label="Colour flow" value={Math.round(st.flow * 100)} min={0} max={100} onChange={(v) => set({ flow: v / 100 })} fmt={(v) => (v === 0 ? 'Still' : `${v}%`)} />}
        </Section>

        <Section title="Colours">
          <Seg value={st.colorMode} onChange={(v) => set({ colorMode: v as Settings['colorMode'] })} options={[{ v: 'album', l: 'From album art' }, { v: 'custom', l: 'Custom' }]} />
          {st.colorMode === 'album' ? (
            <div className="hint" style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
              {s.palette ? (
                <>
                  <i className="sw" style={{ background: s.palette.primary }} />
                  <i className="sw" style={{ background: s.palette.secondary }} />
                  Colours picked from the current cover
                </>
              ) : (
                'Play something with album art — your custom colours are used until then.'
              )}
            </div>
          ) : (
            <div className="wheels">
              <Wheel label="Primary" color={st.primary} bright={st.primaryBrightness} onColor={(c) => set({ primary: c })} onBright={(b) => set({ primaryBrightness: b })} />
              {st.gradient && <Wheel label="Secondary" color={st.secondary} bright={st.secondaryBrightness} onColor={(c) => set({ secondary: c })} onBright={(b) => set({ secondaryBrightness: b })} />}
            </div>
          )}
        </Section>

        <Section title="Displays">
          <div className="group">
            {s.displays.map((d) => {
              const v = st.displays[String(d.id)]
              const on = v === undefined ? d.primary : v
              return (
                <Row key={d.id} title={d.label} hint={`${d.width} × ${d.height}${d.primary ? ' · primary' : ''}`}>
                  <Switch on={on} onChange={(nv) => set({ displays: { ...st.displays, [String(d.id)]: nv } })} />
                </Row>
              )
            })}
            {s.displays.length > 1 && (
              <Row title="All displays">
                <button className="btn" onClick={() => set({ displays: Object.fromEntries(s.displays.map((d) => [String(d.id), true])) })}>
                  Light all
                </button>
              </Row>
            )}
          </div>
          <Slider label="Rounded corners" value={st.cornerRadius} min={0} max={40} onChange={(v) => set({ cornerRadius: v })} fmt={(v) => (v === 0 ? 'Square' : `${v}px`)} />
        </Section>

        <Section title="Built to stay out of the way">
          <div className="group">
            <Row title="Keep screen awake" hint="While music is playing">
              <Switch on={st.keepAwake} onChange={(v) => set({ keepAwake: v })} />
            </Row>
            <StartupRow />
            <Row title="Sound" hint={audioHint(s)}>
              <span className={`dot ${s.status.audio.state === 'live' ? 'ok' : s.status.audio.state === 'starting' ? 'wait' : 'bad'}`} />
            </Row>
            <Row title="Now playing from" hint={s.status.system.available ? 'Windows media controls (any app)' : 'Spotify'}>
              <span className={`dot ${s.playback.track ? 'ok' : 'bad'}`} />
            </Row>
          </div>
        </Section>

        <SpotifySection s={s} />

        <button className="motion-btn" onClick={() => api.openMotion()}>
          <Film size={17} /> Motion artwork
          <span className="muted small" style={{ marginLeft: 'auto' }}>Fullscreen</span>
        </button>

        <div className="pfoot">
          <button className="btn" onClick={() => set({ ...DEFAULT_SETTINGS, displays: st.displays, spotifyClientId: st.spotifyClientId })}>
            Reset look
          </button>
          <button className="btn" onClick={() => api.quit()}>
            <Power size={13} /> Quit Halo
          </button>
        </div>
      </div>
    </div>
  )
}

function audioHint(s: AppState): string {
  const a = s.status.audio
  if (a.state === 'live') return 'Listening to system audio (not the mic)'
  if (a.state === 'starting') return 'Connecting to system audio…'
  return `Unavailable${a.error ? ` — ${a.error}` : ''}. Breathing mode instead.`
}

function NowPlaying({ s, levelRef }: { s: AppState; levelRef: ReturnType<typeof useLevelRef> }): ReactElement {
  const tr = s.playback.track
  const bars = useRef<HTMLDivElement>(null)
  useEffect(
    () =>
      subscribe(() => {
        const el = bars.current
        if (!el) return
        const l = levelRef.current.level
        const kids = el.children
        for (let i = 0; i < kids.length; i++) {
          const v = i === 0 ? l.bass : i === 1 ? l.beat : i === 2 ? l.energy : (l.bass + l.energy) / 2
          ;(kids[i] as HTMLElement).style.transform = `scaleY(${0.12 + 0.88 * Math.min(1, v)})`
        }
      }),
    [levelRef]
  )
  return (
    <div className="np">
      {tr?.artUrl ? (
        <img src={tr.artUrl} alt="" />
      ) : (
        <div className="art">
          <Music2 size={18} opacity={0.6} />
        </div>
      )}
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="t">{tr ? tr.title : 'Nothing playing'}</div>
        <div className="a">{tr ? `${tr.artist}${s.playback.app ? ` · ${s.playback.app}` : ''}` : 'Press play — the light follows the music'}</div>
      </div>
      <div className="meter" ref={bars}>
        <i />
        <i />
        <i />
        <i />
      </div>
    </div>
  )
}

function SpotifySection({ s }: { s: AppState }): ReactElement {
  const sp = s.status.spotify
  const [open, setOpen] = useState(false)
  const [id, setId] = useState(s.settings.spotifyClientId)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string>()
  const [copied, setCopied] = useState(false)
  return (
    <Section title="Spotify (optional)">
      <div className="group">
        {sp.connected ? (
          <Row title={`Connected${sp.user ? ` as ${sp.user}` : ''}`} hint="Sharper album art and colours">
            <button className="btn" onClick={() => api.disconnectSpotify()}>
              Disconnect
            </button>
          </Row>
        ) : (
          <Row title="Connect Spotify" hint="Not needed — Windows media works with any player">
            <button className="btn" onClick={() => setOpen((o) => !o)}>
              {open ? 'Hide' : 'Set up'}
            </button>
          </Row>
        )}
        {!sp.connected && open && (
          <div style={{ padding: '6px 0 12px' }}>
            <ol className="steps">
              <li>
                Create an app in the Spotify dashboard.{' '}
                <button className="link" onClick={() => api.openExternal('https://developer.spotify.com/dashboard')}>
                  Open <ExternalLink size={11} />
                </button>
              </li>
              <li>
                Add this Redirect URI:
                <div className="code-box">
                  <span style={{ flex: 1 }}>{SPOTIFY_REDIRECT_URI}</span>
                  <button
                    className="ghost"
                    onClick={() => {
                      navigator.clipboard.writeText(SPOTIFY_REDIRECT_URI)
                      setCopied(true)
                      setTimeout(() => setCopied(false), 1200)
                    }}
                  >
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                </div>
              </li>
              <li>
                Paste the Client ID:
                <input className="text-input" value={id} onChange={(e) => setId(e.target.value)} placeholder="Client ID" spellCheck={false} />
              </li>
            </ol>
            <button
              className="btn green"
              style={{ width: '100%', justifyContent: 'center', height: 36 }}
              disabled={!id.trim() || busy}
              onClick={async () => {
                api.setSettings({ spotifyClientId: id.trim() })
                setBusy(true)
                setErr(undefined)
                await new Promise((r) => setTimeout(r, 120))
                const r = await api.connectSpotify()
                setBusy(false)
                if (!r.ok) setErr(r.error)
              }}
            >
              {busy ? 'Waiting for browser…' : 'Connect Spotify'}
            </button>
            {(err || sp.error) && <div className="err">{err || sp.error}</div>}
          </div>
        )}
      </div>
    </Section>
  )
}

function StartupRow(): ReactElement {
  const [on, setOn] = useState(false)
  useEffect(() => {
    api.getLoginItem().then(setOn)
  }, [])
  return (
    <Row title="Open at startup" hint="Starts quietly in the tray">
      <Switch
        on={on}
        onChange={(v) => {
          setOn(v)
          api.setLoginItem(v)
        }}
      />
    </Row>
  )
}

// ───────────── small controls ─────────────

function Section({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <section className="sec">
      <h4>{title}</h4>
      {children}
    </section>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <div className="field">
      <div className="flabel">{label}</div>
      {children}
    </div>
  )
}

function Row({ title, hint, children }: { title: ReactNode; hint?: ReactNode; children?: ReactNode }): ReactElement {
  return (
    <div className="row">
      <div style={{ flex: 1, minWidth: 0 }}>
        <div>{title}</div>
        {hint && <div className="hint">{hint}</div>}
      </div>
      {children}
    </div>
  )
}

function Switch({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }): ReactElement {
  return <button role="switch" aria-checked={on} className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)} />
}

function Seg({ value, options, onChange }: { value: string; options: { v: string; l: string }[]; onChange: (v: string) => void }): ReactElement {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={o.v} className={o.v === value ? 'on' : ''} onClick={() => onChange(o.v)}>
          {o.l}
        </button>
      ))}
    </div>
  )
}

function Slider({ label, value, min, max, onChange, fmt }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; fmt: (v: number) => string }): ReactElement {
  const pct = ((value - min) / (max - min)) * 100
  return (
    <div className="slider-row">
      <div className="slabel">
        <span>{label}</span>
        <b>{fmt(value)}</b>
      </div>
      <input type="range" className="slider" min={min} max={max} value={value} onChange={(e) => onChange(+e.target.value)} style={{ background: `linear-gradient(90deg, #fff ${pct}%, rgba(255,255,255,.14) ${pct}%)` }} />
    </div>
  )
}

function Wheel({ label, color, bright, onColor, onBright }: { label: string; color: string; bright: number; onColor: (c: string) => void; onBright: (b: number) => void }): ReactElement {
  return (
    <div className="wheel">
      <label className="wheel-ring" style={{ ['--c' as string]: color }}>
        <span className="wheel-dot" style={{ background: color, opacity: 0.35 + 0.65 * bright }} />
        <input type="color" value={color} onChange={(e) => onColor(e.target.value)} />
      </label>
      <div style={{ flex: 1 }}>
        <div className="slabel">
          <span>{label}</span>
          <b>{color.toUpperCase()}</b>
        </div>
        <input
          type="range"
          className="slider"
          min={10}
          max={100}
          value={Math.round(bright * 100)}
          onChange={(e) => onBright(+e.target.value / 100)}
          style={{ background: `linear-gradient(90deg, #000, ${color})` }}
        />
        <div className="hint" style={{ marginTop: 4 }}>
          Brightness {Math.round(bright * 100)}%
        </div>
      </div>
    </div>
  )
}
