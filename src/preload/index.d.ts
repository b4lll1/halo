import type { HaloApi } from '../shared/api'
declare global {
  interface Window {
    halo?: HaloApi
  }
}
export {}
