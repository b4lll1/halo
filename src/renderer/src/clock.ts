import { useEffect, useState } from 'react'

// One shared requestAnimationFrame loop for every animated component.
type Sub = (now: number) => void
const subs = new Set<Sub>()
let running = false

function loop(): void {
  if (!subs.size) {
    running = false
    return
  }
  const now = performance.now()
  for (const s of subs) s(now)
  requestAnimationFrame(loop)
}

export function subscribe(fn: Sub): () => void {
  subs.add(fn)
  if (!running) {
    running = true
    requestAnimationFrame(loop)
  }
  return () => subs.delete(fn)
}

/** Re-renders the caller every frame (optionally capped fps). Returns performance.now(). */
export function useFrameTime(active = true, fps = 0): number {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (!active) return
    let last = 0
    const minDt = fps ? 1000 / fps : 0
    return subscribe((n) => {
      if (minDt && n - last < minDt) return
      last = n
      setNow(n)
    })
  }, [active, fps])
  return now
}
