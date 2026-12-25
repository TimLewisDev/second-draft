import { expect, test } from 'vitest'
import { editJob, opinionJob, PASTE_LIMIT, readEdits, readNotes, readOpinion, readRepeats, repeatsJob } from '../src/lib/paste'
import type { Book, Chapter } from '../src/types'
import { p } from './helpers'

const make = (id: string, ...text: string[]): Chapter => ({ id, bookId: 'b', title: `Title ${id}`, doc: { type: 'doc', content: text.map((t) => p(t)) }, updatedAt: 0, suggestions: [] })
const one = make('1', 'He could not bare it.', 'She said “it’s | over” and left.', 'Cut this line.')
const two = make('2', 'He could not stand it.')
const book: Book = { id: 'b', title: 'T', author: '', notes: 'Keep it plain.', chapterIds: ['1', '2'], createdAt: 0, updatedAt: 0 }
const PROMPT = 'x'.repeat(300)

test('reads edits despite the formatting chat apps add', () => {
  const answer = `Here you go!
**EDIT 1**
- **PARAGRAPH:** [1]
- **ORIGINAL:** "He could not bare it."
- **REPLACEMENT:** "He could not bear it."
- **KIND:** Spelling
- **WHY:** Wrong word: "bear" is right.

EDIT
Paragraph: 2
Original: She said "it's | over" and left.
Replacement: She said "it's over"
and left.
Kind: punctuation
Why: Stray mark.

EDIT
PARAGRAPH: 3
ORIGINAL: Cut this line.
REPLACEMENT: (delete)
KIND: tidying
WHY: Not needed.`
  const r = readEdits(answer, PROMPT, one, 'grammar')
  expect(r.map((e) => [e.paragraph, e.original, e.replacement, e.kind])).toEqual([
    [1, 'He could not bare it.', 'He could not bear it.', 'spelling'],
    [2, `She said "it's | over" and left.`, `She said "it's over" and left.`, 'punctuation'],
    [3, 'Cut this line.', '', 'clarity'],
  ])
  expect(r[0]!.why).toBe('Wrong word: "bear" is right.')
})

test('a cut-off answer never deletes text', () => {
  expect(readEdits('EDIT\nPARAGRAPH: 1\nORIGINAL: He could not bare it.\nREPLACEMENT:', PROMPT, one, 'grammar')).toEqual([])
  expect(readEdits('EDIT\nPARAGRAPH: 1\nORIGINAL: He could not bare it.', PROMPT, one, 'grammar')).toEqual([])
})

test('says what went wrong', () => {
  expect(readEdits('```\nNO CHANGES\n```', PROMPT, one, 'grammar')).toEqual([])
  expect(() => readEdits('  ', PROMPT, one, 'grammar')).toThrow(/nothing to paste/)
  expect(() => readEdits(PROMPT, PROMPT, one, 'grammar')).toThrow(/the question, not the answer/)
  expect(() => readEdits('A shopping list', PROMPT, one, 'grammar')).toThrow(/does not look like/)
  expect(() => readNotes('NOTHING REMEMBERED', PROMPT)).toThrow(/does not remember/)
})

test('reads repeats and opinions', () => {
  const r = readRepeats(
    'OVERALL: A little.\nREPEAT\nTHEME: Endurance\nEXPLANATION: Same.\nADVICE: Keep one.\nIMPORTANCE: High\nPLACE: 1:1 | He could not bare it | first\nPLACE: 2:1 | "He could not stand it." | again\nREPEAT\nTHEME: Lost\nPLACE: 9:9 | nowhere | x',
    PROMPT,
    [one, two],
    null,
  )
  expect(r.findings).toHaveLength(1)
  expect(r.findings[0]!.passages.map((x) => x.chapterId)).toEqual(['1', '2'])
  const o = readOpinion('OVERVIEW: Good.\nSTRENGTH: Voice\nSTRENGTH: Pace\nPRIORITY: Trim | Too long. | 1, 2\nCHAPTER: 2 | Ends it. | Fine.', PROMPT, [one, two])
  expect(o.strengths).toEqual(['Voice', 'Pace'])
  expect(o.priorities[0]).toEqual({ title: 'Trim', detail: 'Too long.', chapterIds: ['1', '2'] })
  expect(o.chapters).toEqual([{ chapterId: '2', summary: 'Ends it.', note: 'Fine.' }])
})

test('long chapters go across in parts that cover every paragraph once', () => {
  const long = make('1', ...Array.from({ length: 50 }, (_, i) => `Start${i} ${'word '.repeat(99)}`.trim()))
  const { prompts } = editJob(book, [long], long, 'grammar')
  expect(prompts).toHaveLength(3)
  for (let i = 0; i < 50; i++) expect(prompts.filter((x) => x.includes(`Start${i} `))).toHaveLength(1)
  expect(prompts[0]).toContain('Keep it plain.')
})

test('refuses what a free account cannot hold', () => {
  const huge = make('1', 'word '.repeat(PASTE_LIMIT + 1))
  expect(() => opinionJob(book, [huge])).toThrow(/free account/)
  expect(repeatsJob(book, [one, two], null).prompts).toHaveLength(1)
})
