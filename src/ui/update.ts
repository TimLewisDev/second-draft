import { createContext } from 'react'

export interface Update {
  /** A newer version has been downloaded and is waiting. */
  ready: boolean
  apply: () => void
  later: () => void
  /** Looks for a newer version now. Returns whether there is one. */
  check: () => Promise<boolean>
}

export const UpdateContext = createContext<Update>({ ready: false, apply: () => {}, later: () => {}, check: async () => false })

/** When this version was built, such as "25 Dec 2026, 16:20 (a546f66)". */
export const VERSION = __VERSION__
