import { useEffect, useRef, useState } from 'react'
import { deleteBook, listBooks, loadChapters, newId, saveNewBook } from '../lib/db'
import { backupFile, shareFile } from '../lib/exporter'
import { FriendlyError, type ImportResult, importFiles, readBackup } from '../lib/importer'
import { sampleBook } from '../lib/sample'
import { emptyDoc } from '../lib/schema'
import type { Book } from '../types'
import { Confirm, Icon, plural, when } from './common'

const isAppleTouch = () => /iPad|iPhone/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

interface Props {
  onOpen: (book: Book) => void
  onImported: (result: ImportResult) => void
  onSettings: () => void
}

export function Library({ onOpen, onImported, onSettings }: Props) {
  const [books, setBooks] = useState<Book[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [doomed, setDoomed] = useState<Book | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const refresh = () => listBooks().then(setBooks)
  useEffect(() => void refresh(), [])

  const open = async (files: File[]) => {
    if (!files.length) return
    setBusy(true)
    setError('')
    try {
      if (files.length === 1 && files[0]!.name.endsWith('.json')) {
        const { book, chapters } = readBackup(await files[0]!.text())
        await saveNewBook(book, chapters)
        onOpen(book)
      } else onImported(await importFiles(files))
    } catch (e) {
      setError(e instanceof FriendlyError ? e.message : 'That file could not be opened.')
    }
    setBusy(false)
  }

  const blank = async () => {
    const now = Date.now()
    const id = newId()
    const chapterId = newId()
    const book: Book = { id, title: 'Untitled book', author: '', notes: '', chapterIds: [chapterId], createdAt: now, updatedAt: now }
    await saveNewBook(book, [{ id: chapterId, bookId: id, title: 'Chapter 1', doc: emptyDoc(), updatedAt: now, suggestions: [] }])
    onOpen(book)
  }

  return (
    <main className="library">
      <header className="library-head">
        <h1>Second Draft</h1>
        <button onClick={onSettings}>
          <Icon name="settings" /> Settings
        </button>
      </header>

      {isAppleTouch() && !isInstalled() && (
        <aside className="install">
          <h2>Install the app before you start</h2>
          <p>
            Tap the Share button in Safari, then <strong>Add to Home Screen</strong>. Open Second Draft from its new icon and add your book there. Books opened here in Safari do not move across.
          </p>
        </aside>
      )}

      <section className="open-book">
        <h2>{books?.length ? 'Add another book' : 'Open your book'}</h2>
        <p>Choose a Pages or Word file. If each chapter is its own file, choose them all together. Your original files are never changed.</p>
        <div className="row">
          <button className="primary" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? 'Reading your book…' : 'Choose files'}
          </button>
          <button onClick={() => void blank()}>Start a new book</button>
          <button onClick={() => onImported(sampleBook())}>Try a sample</button>
        </div>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          data-testid="file"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])]
            e.target.value = ''
            void open(files)
          }}
        />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>

      {!!books?.length && (
        <section>
          <h2>Your books</h2>
          <ul className="books">
            {books.map((b) => (
              <li key={b.id}>
                <button className="book" onClick={() => onOpen(b)}>
                  <strong>{b.title}</strong>
                  <span>
                    {plural(b.chapterIds.length, 'chapter')}, last changed {when(b.updatedAt)}
                  </span>
                </button>
                <button onClick={async () => void shareFile(backupFile(b, await loadChapters(b)))}>Back up</button>
                <button onClick={() => setDoomed(b)}>Delete</button>
              </li>
            ))}
          </ul>
          <p className="quiet">Your books are stored only on this device. Back up often, and save the file to iCloud Drive. To restore a backup, open it with “Choose files”.</p>
        </section>
      )}
      {doomed && (
        <Confirm
          title={`Delete “${doomed.title}”?`}
          text="This removes the book and its saved versions from this device. It cannot be undone. Your original files and any backups are not touched."
          action="Delete book"
          onClose={() => setDoomed(null)}
          onYes={() => void deleteBook(doomed.id).then(refresh)}
        />
      )}
    </main>
  )
}
