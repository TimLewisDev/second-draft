import { type DBSchema, type IDBPDatabase, openDB } from 'idb'
import type { Book, Chapter, Repetition, Settings, Snapshot } from '../types'

interface Schema extends DBSchema {
  books: { key: string; value: Book }
  chapters: { key: string; value: Chapter; indexes: { bookId: string } }
  snapshots: { key: string; value: Snapshot; indexes: { chapterId: string; bookId: string } }
  settings: { key: string; value: Settings }
}

const MAX_SNAPSHOTS = 25

let opened: Promise<IDBPDatabase<Schema>> | undefined
const connect = () =>
  (opened ??= openDB<Schema>('second-draft', 1, {
    upgrade(d) {
      d.createObjectStore('books', { keyPath: 'id' })
      d.createObjectStore('chapters', { keyPath: 'id' }).createIndex('bookId', 'bookId')
      const snaps = d.createObjectStore('snapshots', { keyPath: 'id' })
      snaps.createIndex('chapterId', 'chapterId')
      snaps.createIndex('bookId', 'bookId')
      d.createObjectStore('settings')
    },
  }))

export const newId = () => crypto.randomUUID()

export const defaultSettings: Settings = { way: null, chatApp: 'chatgpt', apiKey: '', model: 'best', textSize: 19 }

export async function loadSettings(): Promise<Settings> {
  return { ...defaultSettings, ...(await (await connect()).get('settings', 'main')) }
}

export async function saveSettings(s: Settings) {
  await (await connect()).put('settings', s, 'main')
}

export async function listBooks(): Promise<Book[]> {
  return (await (await connect()).getAll('books')).map(upgradeBook).sort((a, b) => b.updatedAt - a.updatedAt)
}

/** The first version marked a repeated idea as "done" instead of recording what was decided. */
export function upgradeBook(book: Book): Book {
  if (!book.repetition) return book
  const findings = book.repetition.findings.map(({ done, ...f }: Repetition & { done?: boolean }) => (done && !f.status ? { ...f, status: 'kept' as const } : f))
  return { ...book, repetition: { ...book.repetition, findings } }
}

export async function saveBook(book: Book) {
  await (await connect()).put('books', book)
}

/** Saves a book and its chapters together, so a failed import leaves nothing half-written. */
export async function saveNewBook(book: Book, chapters: Chapter[]) {
  const tx = (await connect()).transaction(['books', 'chapters'], 'readwrite')
  void tx.objectStore('books').put(book)
  for (const c of chapters) void tx.objectStore('chapters').put(c)
  await tx.done
}

/** Loads chapters in order and clears out ones deleted in an earlier visit. */
export async function loadChapters(book: Book): Promise<Chapter[]> {
  const d = await connect()
  const all = new Map((await d.getAllFromIndex('chapters', 'bookId', book.id)).map((c) => [c.id, c]))
  const ordered = book.chapterIds.flatMap((id) => all.get(id) ?? [])
  for (const id of all.keys()) if (!book.chapterIds.includes(id)) await d.delete('chapters', id)
  return ordered
}

export async function saveChapter(chapter: Chapter) {
  await (await connect()).put('chapters', chapter)
}

export async function deleteBook(id: string) {
  const tx = (await connect()).transaction(['books', 'chapters', 'snapshots'], 'readwrite')
  void tx.objectStore('books').delete(id)
  for (const store of ['chapters', 'snapshots'] as const) {
    const s = tx.objectStore(store)
    for (const key of await s.index('bookId').getAllKeys(id)) void s.delete(key)
  }
  await tx.done
}

export async function addSnapshot(chapter: Chapter, reason: string) {
  const d = await connect()
  await d.put('snapshots', {
    id: newId(),
    bookId: chapter.bookId,
    chapterId: chapter.id,
    at: Date.now(),
    reason,
    title: chapter.title,
    doc: chapter.doc,
  })
  for (const old of (await listSnapshots(chapter.id)).slice(MAX_SNAPSHOTS)) await d.delete('snapshots', old.id)
}

export async function listSnapshots(chapterId: string): Promise<Snapshot[]> {
  return (await (await connect()).getAllFromIndex('snapshots', 'chapterId', chapterId)).sort((a, b) => b.at - a.at)
}
