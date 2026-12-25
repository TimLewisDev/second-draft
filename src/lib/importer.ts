import { generateJSON } from '@tiptap/core'
import type { Book, Chapter, Doc } from '../types'
import { type Draft, splitIntoChapters } from './chapters'
import { newId } from './db'
import { PagesError, readPages } from './pages'
import { extensions, toNode } from './schema'

export interface ImportResult {
  title: string
  drafts: Draft[]
  /** Things in the file that this app cannot carry over. */
  warnings: string[]
}

/** An error whose message is written for the person using the app. */
export class FriendlyError extends Error {}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function textToHtml(raw: string, markdown = false): string {
  const text = raw.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  const filled = lines.filter((l) => l.trim())
  const spaced = /\n[ \t]*\n/.test(text.trim())
  const long = filled.filter((l) => l.length > 120).length
  // With blank lines between them, blocks are paragraphs. Otherwise every line is one.
  const blocks = spaced && long < filled.length / 3 ? text.split(/\n[ \t]*\n+/) : lines
  const inline = (s: string) => {
    const safe = escapeHtml(s)
    if (!markdown) return safe
    return safe
      .replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^\w*])\*(\S(?:[^*]*?\S)?)\*(?!\w)/g, '$1<em>$2</em>')
      .replace(/(^|[^\w])_(\S(?:[^_]*?\S)?)_(?!\w)/g, '$1<em>$2</em>')
  }
  return blocks
    .flatMap((block) => {
      const parts = block.split('\n').map((l) => l.trim()).filter(Boolean)
      if (!parts.length) return []
      if (markdown) {
        const h = /^(#{1,6})\s+(.*?)\s*#*$/.exec(parts[0]!)
        if (h) {
          const lvl = Math.min(h[1]!.length, 3)
          const rest = parts.slice(1)
          return [`<h${lvl}>${inline(h[2]!)}</h${lvl}>`, ...(rest.length ? [`<p>${inline(rest.join(' '))}</p>`] : [])]
        }
        if (parts.length === 1 && /^([-*_])(\s*\1){2,}$/.test(parts[0]!)) return ['<hr>']
      }
      // Rejoin lines wrapped at a fixed width; keep short lines, such as verse, apart.
      const wrapped = parts.slice(0, -1).every((l) => l.length > 45)
      return [`<p>${parts.map(inline).join(wrapped ? ' ' : '<br>')}</p>`]
    })
    .join('')
}

export function htmlToNodes(html: string): Doc[] {
  return (generateJSON(html, extensions) as Doc).content ?? []
}

async function readDocx(data: ArrayBuffer) {
  const mammoth = (await import('mammoth')).default
  // Node reads `buffer`, browsers read `arrayBuffer`.
  const input = (typeof process !== 'undefined' && process.versions?.node
    ? { buffer: Buffer.from(data) }
    : { arrayBuffer: data }) as { arrayBuffer: ArrayBuffer }
  const { value } = await mammoth.convertToHtml(input, {
    styleMap: ["p[style-name='Title'] => p.book-title:fresh", "p[style-name='Subtitle'] => p:fresh", 'u => u'],
  })
  const dom = new DOMParser().parseFromString(value, 'text/html')
  const warnings: string[] = []
  const pictures = dom.querySelectorAll('img').length
  const tables = dom.querySelectorAll('table').length
  const notes = dom.querySelectorAll('[id^="footnote-"], [id^="endnote-"]').length
  if (pictures) warnings.push(`${pictures === 1 ? 'A picture was' : `${pictures} pictures were`} left out. Your original file still has them.`)
  if (tables) warnings.push(`${tables === 1 ? 'A table was' : `${tables} tables were`} turned into plain paragraphs.`)
  if (notes) warnings.push('Footnotes were moved to the end of the last chapter.')
  dom.querySelectorAll('img').forEach((e) => e.remove())
  const titleElement = dom.querySelector('p.book-title')
  const title = titleElement?.textContent?.trim() ?? ''
  titleElement?.remove()
  return { html: dom.body.innerHTML, title, warnings }
}

const count = (n: number, one: string, many: string) => (n === 1 ? one : many.replace('#', String(n)))

async function readPagesFile(data: ArrayBuffer) {
  try {
    const r = await readPages(data)
    const warnings: string[] = []
    if (r.pictures) warnings.push(count(r.pictures, 'A picture was left out.', '# pictures were left out.') + ' Your Pages file still has them.')
    if (r.tables) warnings.push(count(r.tables, 'A table was left out.', '# tables were left out.') + ' Your Pages file still has them.')
    if (r.textBoxes) warnings.push(count(r.textBoxes, 'Words inside a text box were left out.', 'Words inside # text boxes were left out.'))
    if (r.footnotes) warnings.push(count(r.footnotes, 'A footnote was left out.', '# footnotes were left out.') + ' Your Pages file still has them.')
    if (r.trackedDeletions) warnings.push('Words you had marked as deleted in Pages were left out.')
    return { nodes: r.nodes, title: r.title, warnings }
  } catch (e) {
    const reason = e instanceof PagesError ? e.reason : 'unreadable'
    if (reason === 'locked') throw new FriendlyError('This Pages file has a password. Remove the password in Pages, then open it here again.')
    throw new FriendlyError('This Pages file could not be read. In Pages, open it, choose Export, then Word, and open that Word file here.')
  }
}

const HOW_TO: Record<string, string> = {
  doc: 'This is an older Word file. Open it in Word, save it as .docx, and open that file here.',
  rtf: 'This is a Rich Text file. Open it in Word or Pages, save it as .docx, and open that file here.',
  pdf: 'PDF files lose where paragraphs begin and end. Please use the Word file the PDF was made from.',
  gdoc: 'This is only a link to a Google Doc. In Google Docs, choose Download, then Microsoft Word, and open that file here.',
}

export async function importFile(file: File): Promise<ImportResult> {
  // Safari sends some Pages documents as "Name.pages.zip".
  const fileName = file.name.replace(/\.pages\.zip$/i, '.pages')
  const ext = fileName.split('.').pop()?.toLowerCase() ?? ''
  const name = fileName.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim()
  if (HOW_TO[ext]) throw new FriendlyError(HOW_TO[ext])
  if (ext === 'pages') {
    const { nodes, title, warnings } = await readPagesFile(await file.arrayBuffer())
    return finish(nodes, title || name, warnings)
  }
  if (ext === 'docx') {
    try {
      const { html, title, warnings } = await readDocx(await file.arrayBuffer())
      return finish(htmlToNodes(html), title || name, warnings)
    } catch (e) {
      if (e instanceof FriendlyError) throw e
      throw new FriendlyError('This Word file could not be read. If it has a password, remove the password in Word and try again.')
    }
  }
  if (['txt', 'md', 'markdown', 'text'].includes(ext)) {
    return finish(htmlToNodes(textToHtml(await file.text(), ext.startsWith('m'))), name, [])
  }
  throw new FriendlyError('Second Draft opens Pages, Word (.docx), Markdown and plain text files. Please save your book as one of those.')
}

/** Reads several files, such as one per chapter, in the order a person would number them. */
export async function importFiles(files: File[]): Promise<ImportResult> {
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  const results: ImportResult[] = []
  for (const f of sorted) {
    try {
      results.push(await importFile(f))
    } catch (e) {
      if (sorted.length > 1 && e instanceof FriendlyError) throw new FriendlyError(`${f.name}: ${e.message}`)
      throw e
    }
  }
  if (results.length === 1) return results[0]!
  const names = sorted.map((f) => f.name.replace(/(\.pages\.zip|\.[^.]+)$/i, ''))
  return {
    title: '',
    drafts: results.flatMap((r, i) => r.drafts.map((d) => (r.drafts.length === 1 && d.title === 'Chapter 1' ? { ...d, title: names[i]! } : d))),
    warnings: results.flatMap((r, i) => r.warnings.map((w) => `${sorted[i]!.name}: ${w}`)),
  }
}

export const importText = (text: string): ImportResult => finish(htmlToNodes(textToHtml(text)), '', [])

function finish(nodes: Doc[], title: string, warnings: string[]): ImportResult {
  const drafts = splitIntoChapters(nodes)
  if (!drafts.length) throw new FriendlyError('There was no text to read in that file.')
  // A file called "Chapter 1" names a chapter, not the book.
  return { title: /^(chapter|part)\b/i.test(title) ? '' : title, drafts, warnings }
}

export interface Backup {
  format: 'second-draft-backup'
  version: 1
  book: Book
  chapters: Chapter[]
}

/** Restores a backup as a separate copy, so it never overwrites a book on the device. */
export function readBackup(text: string): { book: Book; chapters: Chapter[] } {
  try {
    const data = JSON.parse(text) as Backup
    if (data.format !== 'second-draft-backup' || data.version !== 1) throw new Error('format')
    const ids = new Map(data.chapters.map((c) => [c.id, newId()]))
    const id = (old: string) => ids.get(old) ?? old
    const bookId = newId()
    const chapters = data.chapters.map((c) => {
      toNode(c.doc).check()
      return { ...c, id: id(c.id), bookId }
    })
    const { repetition, opinion, ...rest } = data.book
    const book: Book = {
      ...rest,
      id: bookId,
      chapterIds: data.book.chapterIds.filter((c) => ids.has(c)).map(id),
      updatedAt: Date.now(),
      ...(repetition && {
        repetition: {
          ...repetition,
          chapterId: repetition.chapterId && id(repetition.chapterId),
          findings: repetition.findings.map((f) => ({ ...f, passages: f.passages.map((p) => ({ ...p, chapterId: id(p.chapterId) })) })),
        },
      }),
      ...(opinion && {
        opinion: {
          ...opinion,
          priorities: opinion.priorities.map((p) => ({ ...p, chapterIds: p.chapterIds.map(id) })),
          chapters: opinion.chapters.map((c) => ({ ...c, chapterId: id(c.chapterId) })),
        },
      }),
    }
    return { book, chapters }
  } catch {
    throw new FriendlyError('That file is not a Second Draft backup, or it is damaged.')
  }
}
