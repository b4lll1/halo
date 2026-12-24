import type { ReactElement } from 'react'
import { Panel } from './panel/Panel'
import { Edge } from './edge/Edge'
import { AudioEngine } from './audio/AudioEngine'
import { Motion } from './motion/Motion'

export function App(): ReactElement {
  const route = location.hash.replace(/^#/, '')
  if (route.startsWith('/edge')) return <Edge />
  if (route.startsWith('/audio')) return <AudioEngine />
  if (route.startsWith('/motion')) return <Motion />
  return <Panel />
}
