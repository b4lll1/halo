import { useEffect, useRef, type ReactElement } from 'react'
import type { Level, Palette, Settings } from '@shared/types'
import { api } from '@/api'

/**
 * The light itself: a WebGL fragment shader that measures each pixel's distance
 * to the (rounded) screen edge and draws a bright core plus a soft glow.
 * Colours travel around the frame; the beat widens and brightens the light.
 */

const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uTime, uThick, uGlow, uRadius, uLevel, uPulse, uFlow, uGrad;
uniform vec3 uC1, uC2;

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

void main() {
  vec2 p = gl_FragCoord.xy - uRes * 0.5;
  float d = -sdRoundBox(p, uRes * 0.5, uRadius); // distance in from the edge
  float thick = uThick * (1.0 + 0.9 * uPulse);
  float glow = max(1.0, uGlow * (0.7 + 0.9 * uPulse));
  if (d < 0.0 || d > thick + glow * 6.0) { gl_FragColor = vec4(0.0); return; }

  float core = 1.0 - smoothstep(thick * 0.45, thick, d);
  // soft-min of the distances to the nearest edges: no diagonal creases in the glow
  vec2 e = uRes * 0.5 - abs(p);
  float kk = max(1.0, glow * 0.7);
  float ds = -kk * log(exp(-e.x / kk) + exp(-e.y / kk));
  float halo = exp(-max(ds, 0.0) / glow) * 0.8;
  float a = clamp(core + halo * (1.0 - core), 0.0, 1.0);

  // position around the frame (0..1), aspect-corrected, travelling over time
  float ang = atan(p.y / uRes.y, p.x / uRes.x);
  float t = ang / 6.2831853 + 0.5 + uTime * uFlow * 0.06;
  float m = 0.5 + 0.5 * sin(t * 6.2831853 * 2.0);
  vec3 col = mix(uC1, mix(uC1, uC2, m), uGrad);
  col = mix(col, vec3(1.0), core * 0.3 * (0.35 + uPulse)); // hot core on hits

  a *= uLevel;
  gl_FragColor = vec4(col * a, a);
}
`

function hexToRgb(hex: string, k = 1): [number, number, number] {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16)
  return [(((n >> 16) & 255) / 255) * k, (((n >> 8) & 255) / 255) * k, ((n & 255) / 255) * k]
}

export interface EdgeProps {
  settings: Settings
  palette: Palette | null
  levelRef: React.MutableRefObject<{ level: Level; at: number }>
  glowing: boolean // music playing / sound heard
  audioLive: boolean
  scale?: number // shrink thickness & glow for small previews
  radius?: number // override corner radius (px)
}

export function EdgeCanvas(props: EdgeProps): ReactElement {
  const canvas = useRef<HTMLCanvasElement>(null)
  const live = useRef(props)
  live.current = props
  const wake = useRef<() => void>(() => {})

  useEffect(() => {
    const cv = canvas.current!
    const gl = cv.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false })
    if (!gl) return
    const sh = (type: number, src: string): WebGLShader => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s))
      return s
    }
    const prog = gl.createProgram()!
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT))
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG))
    gl.linkProgram(prog)
    gl.useProgram(prog)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    const loc = gl.getAttribLocation(prog, 'aPos')
    gl.enableVertexAttribArray(loc)
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
    const u = (n: string): WebGLUniformLocation | null => gl.getUniformLocation(prog, n)
    const U = {
      res: u('uRes'), time: u('uTime'), thick: u('uThick'), glow: u('uGlow'), radius: u('uRadius'),
      level: u('uLevel'), pulse: u('uPulse'), flow: u('uFlow'), grad: u('uGrad'), c1: u('uC1'), c2: u('uC2')
    }

    let raf = 0
    let running = false
    let fade = 0
    let pulse = 0
    let energy = 0
    let last = performance.now()
    const t0 = last

    const frame = (now: number): void => {
      const p = live.current
      const s = p.settings
      const dt = Math.min(64, now - last)
      last = now

      // size canvas to the device pixels
      const dpr = window.devicePixelRatio || 1
      const w = Math.round(cv.clientWidth * dpr)
      const h = Math.round(cv.clientHeight * dpr)
      if (cv.width !== w || cv.height !== h) {
        cv.width = w
        cv.height = h
      }
      gl.viewport(0, 0, w, h)

      // fade in while glowing, rest otherwise
      const heard = now - p.levelRef.current.at < 500 && p.levelRef.current.level.active
      const target = s.enabled && (p.glowing || heard) ? 1 : 0
      fade += (target - fade) * (1 - Math.exp(-dt / (target ? 260 : 520)))

      // beat → pulse (fast attack, slow release)
      const fresh = now - p.levelRef.current.at < 500
      let pt: number
      let et: number
      if (!s.dance) {
        pt = 0.35
        et = 0.85
      } else if (p.audioLive && fresh) {
        const l = p.levelRef.current.level
        pt = Math.min(1, Math.max(l.beat, l.bass * 0.75))
        et = l.energy
      } else {
        // no audio available: gentle breathing so the light still feels alive
        const b = 0.5 + 0.5 * Math.sin((now - t0) / 900)
        pt = 0.15 + 0.3 * b
        et = 0.6 + 0.3 * b
      }
      pulse += (pt - pulse) * (pt > pulse ? 0.55 : 1 - Math.exp(-dt / 220))
      energy += (et - energy) * (1 - Math.exp(-dt / 160))

      const useAlbum = s.colorMode === 'album' && p.palette
      const c1 = useAlbum ? hexToRgb(p.palette!.primary) : hexToRgb(s.primary, s.primaryBrightness)
      const c2 = useAlbum ? hexToRgb(p.palette!.secondary) : hexToRgb(s.secondary, s.secondaryBrightness)
      const k = (p.scale ?? 1) * dpr

      gl.uniform2f(U.res, w, h)
      gl.uniform1f(U.time, (now - t0) / 1000)
      gl.uniform1f(U.thick, s.thickness * k)
      gl.uniform1f(U.glow, s.glow * k)
      gl.uniform1f(U.radius, (p.radius ?? s.cornerRadius) * dpr)
      gl.uniform1f(U.level, fade * s.brightness * (s.dance ? 0.55 + 0.45 * energy : 1))
      gl.uniform1f(U.pulse, pulse)
      gl.uniform1f(U.flow, s.flow)
      gl.uniform1f(U.grad, s.gradient ? 1 : 0)
      gl.uniform3f(U.c1, c1[0], c1[1], c1[2])
      gl.uniform3f(U.c2, c2[0], c2[1], c2[2])
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

      // fully rested → stop drawing until woken
      if (target === 0 && fade < 0.003) {
        running = false
        gl.clear(gl.COLOR_BUFFER_BIT)
        return
      }
      raf = requestAnimationFrame(frame)
    }

    wake.current = () => {
      if (running) return
      running = true
      last = performance.now()
      raf = requestAnimationFrame(frame)
    }
    wake.current()
    return () => {
      cancelAnimationFrame(raf)
      running = false
    }
  }, [])

  // restart the loop whenever inputs change or sound starts
  useEffect(() => {
    wake.current()
  })
  useEffect(
    () =>
      api.onLevel((l) => {
        if (l.active) wake.current()
      }),
    []
  )

  return <canvas ref={canvas} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />
}
