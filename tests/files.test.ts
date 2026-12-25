import { expect, test } from 'vitest'
import { backupFile, wordFile } from '../src/lib/exporter'
import { importFile, importFiles, importText, readBackup } from '../src/lib/importer'
import { readPages } from '../src/lib/pages'
import type { Book, Chapter, Doc } from '../src/types'
import { fakePages, h, p } from './helpers'

const file = (data: BlobPart, name: string) => new File([data], name)
const text = (n: Doc): string => n.text ?? (n.content ?? []).map(text).join('')

const chapter = (id: string, title: string, content: Doc[]): Chapter => ({ id, bookId: 'b', title, doc: { type: 'doc', content }, updatedAt: 0, suggestions: [] })
const book: Book = { id: 'b', title: 'My Book', author: 'A. Writer', notes: '', chapterIds: ['1', '2'], createdAt: 0, updatedAt: 0 }
const chapters = [
  chapter('1', 'Chapter 1', [
    { type: 'paragraph', content: [{ type: 'text', text: 'Plain, ' }, { type: 'text', text: 'slanted', marks: [{ type: 'italic' }] }, { type: 'text', text: ' and “quoted”.' }] },
    h('A subheading', 2),
    { type: 'orderedList', content: [{ type: 'listItem', content: [p('First item')] }] },
  ]),
  chapter('2', 'A Letter Home', [p('Dear all,'), { type: 'horizontalRule' }, p('Goodbye.')]),
]

test('a book saved for Word opens again with the same chapters and italics', async () => {
  const saved = await wordFile(book, chapters)
  const r = await importFile(file(await saved.arrayBuffer(), saved.name))
  expect(r.title).toBe('My Book')
  expect(r.drafts.map((d) => d.title)).toEqual(['Opening pages', 'Chapter 1', 'A Letter Home'])
  expect(r.drafts[1]!.content[0]).toEqual(chapters[0]!.doc.content![0])
  expect(r.drafts[1]!.content.map(text)).toEqual(['Plain, slanted and “quoted”.', 'A subheading', 'First item'])
  expect(r.drafts[2]!.content.map(text)).toEqual(['Dear all,', '* * *', 'Goodbye.'])
})

test('reads a Pages document', async () => {
  const words = 'My Memoir\nChapter 1\nIt was very cold.\u2028Truly.\nBold line\nFirst\nSecond\nChapter 2\nThe end\ufffc.'
  const at = (s: string) => words.indexOf(s)
  const r = await readPages(
    await fakePages(words, {
      paragraphs: [[0, 11], [at('Chapter 1'), 12], [at('It was'), 10], [at('Bold'), 13], [at('First'), 10], [at('Chapter 2'), 12], [at('The end'), 10]],
      characters: [[at('very'), 20], [at(' cold'), null]],
      lists: [[0, 30], [at('First'), 31], [at('Chapter 2'), 30]],
    }),
  )
  expect(r.title).toBe('My Memoir')
  expect(r.pictures).toBe(1)
  expect(r.nodes).toEqual([
    h('Chapter 1'),
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'It was ' },
        { type: 'text', text: 'very', marks: [{ type: 'italic' }] },
        { type: 'text', text: ' cold.' },
        { type: 'hardBreak' },
        { type: 'text', text: 'Truly.' },
      ],
    },
    p('Bold line', 'bold'),
    { type: 'orderedList', content: [{ type: 'listItem', content: [p('First')] }, { type: 'listItem', content: [p('Second')] }] },
    h('Chapter 2'),
    p('The end.'),
  ])
})

test('leaves out words deleted with tracked changes in Pages, and says so', async () => {
  const data = await fakePages('Keep this. Not this. And this.', { deleted: [[0, null], [10, 99], [20, null]] })
  const r = await importFile(file(data, 'Draft.pages'))
  expect(text(r.drafts[0]!.content[0]!)).toBe('Keep this. And this.')
  expect(r.warnings).toHaveLength(1)
})

test('several files open in number order', async () => {
  const r = await importFiles([file('Ten.', 'Part 10.txt'), file('Two.', 'Part 2.txt')])
  expect(r.drafts.map((d) => d.title)).toEqual(['Part 2', 'Part 10'])
})

test('explains files it cannot read', async () => {
  await expect(importFile(file('x', 'book.pdf'))).rejects.toThrow(/PDF/)
  await expect(importFile(file('x', 'book.pages'))).rejects.toThrow(/Export/)
  await expect(importFile(file('x', 'book.docx'))).rejects.toThrow(/could not be read/)
  await expect(importFile(file('  ', 'book.txt'))).rejects.toThrow(/no text/)
})

test('reads Markdown', async () => {
  const r = await importFile(file('# Chapter 1\n\nSome *slanted* <b>text</b>.\n\n# Chapter 2\n\nMore.', 'b.md'))
  expect(r.drafts.map((d) => d.title)).toEqual(['Chapter 1', 'Chapter 2'])
  expect(text(r.drafts[0]!.content[0]!)).toBe('Some slanted <b>text</b>.')
})

test('rejoins hard-wrapped lines but keeps verse', () => {
  const [d] = importText('This line was wrapped by an old text editor at a width\nof about sixty letters.\n\nShort line\nand another').drafts
  expect(d!.content[0]!.content).toHaveLength(1)
  expect(d!.content[1]!.content!.map((n) => n.type)).toEqual(['text', 'hardBreak', 'text'])
})

test('a backup restores as a separate copy with its reports intact', async () => {
  const full: Book = {
    ...book,
    repetition: { at: 1, chapterId: null, overall: '', findings: [{ id: 'f', theme: 't', explanation: '', advice: '', importance: 'low', passages: [{ chapterId: '2', paragraph: 1, quote: '', note: '' }] }] },
  }
  const r = readBackup(await backupFile(full, chapters).text())
  expect(r.book.id).not.toBe('b')
  expect(r.book.chapterIds).toEqual(r.chapters.map((c) => c.id))
  expect(r.book.repetition!.findings[0]!.passages[0]!.chapterId).toBe(r.chapters[1]!.id)
  expect(r.chapters.map((c) => c.doc)).toEqual(chapters.map((c) => c.doc))
  expect(() => readBackup('{}')).toThrow(/not a Second Draft backup/)
})
