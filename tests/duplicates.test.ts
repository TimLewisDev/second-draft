import { expect, test } from 'vitest'
import { upgradeBook } from '../src/lib/db'
import { live, rememberKept, removeParagraphs } from '../src/lib/duplicates'
import { docParagraphs } from '../src/lib/text'
import type { Book, Chapter, Repetition, RepetitionReport } from '../src/types'
import { p } from './helpers'

const chapter = (id: string, ...text: string[]): Chapter => ({ id, bookId: 'b', title: id, doc: { type: 'doc', content: text.map((t) => p(t)) }, updatedAt: 0, suggestions: [] })
const all = [chapter('1', 'One.', 'Two.', 'Three.'), chapter('2', 'Four.')]
const finding = (id: string, status: Repetition['status'], ...at: [string, number, string][]): Repetition => ({
  id, theme: '', explanation: '', advice: '', importance: 'high', status,
  passages: at.map(([chapterId, paragraph, quote]) => ({ chapterId, paragraph, quote, note: '' })),
})
const report = (...findings: Repetition[]): RepetitionReport => ({ at: 0, chapterId: null, overall: '', findings })

test('removes whole paragraphs and leaves the rest', () => {
  expect(docParagraphs(removeParagraphs(all[0]!.doc, [1, 3])).map((x) => x.text)).toEqual(['Two.'])
  expect(live(all, { chapterId: '1', paragraph: 9, quote: 'Two.', note: '' })?.paragraph.number).toBe(2)
  expect(live(all, { chapterId: '1', paragraph: 2, quote: 'Gone.', note: '' })).toBeNull()
})

test('does not ask again about duplicates the author kept', () => {
  const before = report(finding('a', 'kept', ['1', 1, 'One.'], ['2', 1, 'Four.']), finding('b', 'fixed', ['1', 2, 'Two.'], ['1', 3, 'Three.']))
  const after = report(finding('c', undefined, ['1', 1, 'One.'], ['2', 1, 'Four.']), finding('d', undefined, ['1', 2, 'Two.'], ['1', 3, 'Three.']))
  expect(rememberKept(after, before, all).findings.map((f) => f.status)).toEqual(['kept', undefined])
})

test('reads books saved by the first version', () => {
  const old = { ...finding('a', undefined), done: true }
  const book = { repetition: report(old, finding('b', undefined)) } as Book
  expect(upgradeBook(book).repetition!.findings.map((f) => f.status)).toEqual(['kept', undefined])
})
