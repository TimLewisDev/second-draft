import { createContext } from 'react'

export interface Version {
  number: string
  built: string
}

export interface Update {
  /** A newer version has been downloaded and is waiting. */
  ready: boolean
  /** Switches to the newest version and reopens the app. Books are not touched. */
  apply: () => Promise<void>
  later: () => void
}

export const UpdateContext = createContext<Update>({ ready: false, apply: async () => {}, later: () => {} })

/** The version that is running. */
export const VERSION: Version = __VERSION__

/** The newest version published, straight from the website and never from a saved copy. */
export async function latestVersion(): Promise<Version> {
  const r = await fetch(`./version.json?${Date.now()}`, { cache: 'no-store' })
  if (!r.ok) throw new Error('No version file')
  return (await r.json()) as Version
}

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** Downloads the newest version if it is not here yet. Returns whether one is ready to switch to. */
export async function download(r: ServiceWorkerRegistration | undefined): Promise<boolean> {
  await r?.update().catch(() => {})
  const coming = r?.installing
  if (coming) {
    const settled = new Promise<void>((done) => coming.addEventListener('statechange', () => coming.state !== 'installing' && done()))
    await Promise.race([settled, wait(30_000)])
  }
  return !!r?.waiting
}

/** Drops the saved copy of the app, so it has to be fetched again. Books live elsewhere and stay. */
export async function startFresh(r: ServiceWorkerRegistration | undefined) {
  for (const key of await caches.keys()) await caches.delete(key)
  await r?.unregister()
  location.reload()
}
