import { useEffect, useRef, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { type Draft, draftDoc } from './lib/chapters'
import { defaultSettings, listBooks, loadChapters, loadSettings, newId, saveNewBook, saveSettings } from './lib/db'
import type { ImportResult } from './lib/importer'
import type { Book, Chapter, Settings } from './types'
import { BookView } from './ui/BookView'
import { ImportReview } from './ui/ImportReview'
import { UpdateNotice } from './ui/common'
import { Library } from './ui/Library'
import { SettingsDialog } from './ui/Settings'
import { download, startFresh, type Update, UpdateContext } from './ui/update'

type View = { name: 'library' } | { name: 'review'; result: ImportResult } | { name: 'book'; book: Book; chapters: Chapter[]; page?: 'direction' }

const HOUR = 60 * 60 * 1000

export function App() {
  const update = useUpdate()
  const [view, setView] = useState<View>({ name: 'library' })
  const [settings, setSettings] = useState<Settings>(defaultSettings)
  const [showSettings, setShowSettings] = useState(false)
  const [books, setBooks] = useState<Book[]>([])

  useEffect(() => void loadSettings().then(setSettings), [])
  // The iPad may close this app while the author is in ChatGPT. Go straight back to where they were.
  useEffect(() => {
    void listBooks().then((books) => {
      const waiting = books.find((b) => b.paste?.copied && Date.now() - b.updatedAt < 12 * HOUR)
      if (waiting) void loadChapters(waiting).then((chapters) => setView((v) => (v.name === 'library' ? { name: 'book', book: waiting, chapters } : v)))
    })
  }, [])
  // Asks the device not to clear the author's books when space runs low.
  useEffect(() => void navigator.storage?.persist?.(), [])

  const changeSettings = (s: Settings) => {
    setSettings(s)
    void saveSettings(s)
  }

  const open = async (book: Book, page?: 'direction') => {
    const chapters = await loadChapters(book)
    setView({ name: 'book', book, chapters, page })
  }

  const save = async (title: string, author: string, drafts: Draft[]) => {
    const now = Date.now()
    const id = newId()
    const chapters: Chapter[] = drafts.map((d) => ({ id: newId(), bookId: id, title: d.title, doc: draftDoc(d), updatedAt: now, suggestions: [] }))
    const book: Book = { id, title, author, notes: '', chapterIds: chapters.map((c) => c.id), createdAt: now, updatedAt: now }
    await saveNewBook(book, chapters)
    setView({ name: 'book', book, chapters })
  }

  return (
    <UpdateContext value={update}>
      {update.ready && <UpdateNotice />}
      {view.name === 'library' && (
        <Library onOpen={(b) => void open(b)} onImported={(result) => setView({ name: 'review', result })} onSettings={() => void listBooks().then(setBooks).then(() => setShowSettings(true))} />
      )}
      {view.name === 'review' && (
        <ImportReview result={view.result} onCancel={() => setView({ name: 'library' })} onSave={(t, a, d) => void save(t, a, d)} />
      )}
      {view.name === 'book' && (
        <BookView key={view.book.id} book={view.book} page={view.page} chapters={view.chapters} settings={settings} onSettings={changeSettings} onExit={() => setView({ name: 'library' })} />
      )}
      {showSettings && (
        <SettingsDialog
          settings={settings}
          onChange={changeSettings}
          direction={{
            books,
            onOpen: (id) => {
              setShowSettings(false)
              void open(books.find((b) => b.id === id)!, 'direction')
            },
          }}
          onClose={() => setShowSettings(false)}
        />
      )}
    </UpdateContext>
  )
}

/** How long after opening a new version may still take over by itself. */
const SETTLING = 20_000

/**
 * Looks for a newer version from GitHub. One that is ready as the app opens is used straight away,
 * because everything is saved. Later on, the author chooses when to switch.
 */
function useUpdate(): Update {
  const registration = useRef<ServiceWorkerRegistration | undefined>(undefined)
  const touched = useRef(false)
  const {
    needRefresh: [ready, setReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW: (_url, r) => {
      registration.current = r
    },
  })
  useEffect(() => {
    const touch = () => {
      touched.current = true
    }
    const look = () => {
      if (navigator.onLine && document.visibilityState === 'visible') registration.current?.update().catch(() => {})
    }
    const timer = setInterval(look, HOUR)
    document.addEventListener('visibilitychange', look)
    addEventListener('pointerdown', touch)
    addEventListener('keydown', touch)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', look)
      removeEventListener('pointerdown', touch)
      removeEventListener('keydown', touch)
    }
  }, [])
  const apply = async () => {
    const r = registration.current ?? (await navigator.serviceWorker?.getRegistration())
    if (await download(r)) {
      void updateServiceWorker(true)
      // The switch reopens the app at once. If that does not happen, do it the thorough way.
      await new Promise((done) => setTimeout(done, 4000))
    }
    await startFresh(r)
  }
  useEffect(() => {
    if (ready && !touched.current && performance.now() < SETTLING) void apply()
  }, [ready])
  return {
    ready,
    apply,
    later: () => setReady(false),
  }
}
