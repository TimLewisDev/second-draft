import { expect, test } from 'vitest'
import { AlreadyAdded, askPrompt, followUp, LayoutError, asSent, duplicateJob, editJob, opinionJob, opinionMessages, PASTE_LIMIT, readDuplicateEdits, readEdits, readInstructions, readOpinion, readRepeats, repeatMessages, renew, repeatsJob, skipPart, takeMatches, takePoints, takeReaderNotes } from '../src/lib/paste'
import type { Book, Chapter, Repetition } from '../src/types'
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
  expect(() => readInstructions('NOTHING REMEMBERED', PROMPT)).toThrow(/does not remember/)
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
  expect(() => askPrompt(book, [huge], null, 'Why?')).toThrow(/free account/)
  expect(repeatsJob(book, [one, two], null).prompts).toHaveLength(1)
})

// 40 paragraphs of 300 words over two chapters: too long for one message.
const words = (name: string) => `${name} ${'word '.repeat(299)}`.trim()
const big = [1, 2].map((c) => make(String(c), ...Array.from({ length: 20 }, (_, i) => words(`C${c}P${i + 1}`))))

test('a long book is read in parts, compared, then checked in full', () => {
  let j = repeatsJob(book, big, null)
  expect(j.prompts).toHaveLength(repeatMessages(book, big))
  const reading = j.prompts.slice(0, -2)
  expect(reading.length).toBeGreaterThan(2)
  for (const c of [1, 2]) for (let i = 1; i <= 20; i++) expect(reading.filter((x) => x.includes(`C${c}P${i} `))).toHaveLength(1)
  for (const x of reading) expect(x.split(/\s+/).length).toBeLessThan(PASTE_LIMIT + 500)

  let current = book
  let first = ''
  while (j.round === 'read') {
    // Each part's answer names the paragraphs in that part only.
    const answer = [...j.prompts[j.at]!.matchAll(/^\[(\d):(\d+)\] C/gm)].map((m) => `POINT: Gist ${m[1]}-${m[2]} | ${m[1]}:${m[2]}`).join('\n')
    if (first) expect(() => takePoints(j, first, current, big)).toThrow(/already saved/)
    first ||= answer
    const r = takePoints(j, answer, current, big)
    current = { ...current, read: r.read }
    j = r.job
  }
  expect(j.points).toHaveLength(40)
  expect(() => takeMatches(j, first, current, big)).toThrow(/already saved/)
  expect(j.prompts[j.at]).toContain('22. Gist 2-2')
  expect(takeMatches(j, 'NO MATCHES', current, big)).toBeNull()

  const last = takeMatches(j, '```\nMATCH: 1, 22\nMATCH: 5\n```', current, big)!
  const prompt = last.prompts[last.at]!
  expect(last.at).toBe(last.prompts.length - 1)
  expect(prompt).toContain('- 1:1, 2:2')
  expect(prompt).toContain('C2P2 word')
  expect(prompt).not.toContain('C2P3')

  // The chapters have changed places since the message was written.
  const moved = [big[1]!, big[0]!]
  const report = readRepeats('OVERALL: Yes.\nREPEAT\nTHEME: Same\nIMPORTANCE: high\nPLACE: 1:1 | C1P1 word word | a\nPLACE: 2:2 | C2P2 word word | b', prompt, asSent(last, moved), null)
  expect(report.findings[0]!.passages.map((x) => [x.chapterId, x.paragraph])).toEqual([['1', 1], ['2', 2]])

  // Looking again only reads what is new.
  expect(repeatsJob(current, big, null).round).toBe('compare')
  const edited = [big[0]!, make('2', ...Array.from({ length: 20 }, (_, i) => words(i === 4 ? 'New' : `C2P${i + 1}`)))]
  const again = repeatsJob(current, edited, null)
  expect(again.prompts).toHaveLength(3)
  expect(again.prompts[0]).toContain('[2:5] New')
  expect(again.prompts[0]).not.toContain('C2P4')
})

test('too many matches for one message are left for the next look', () => {
  const points = big.flatMap((c) => c.doc.content!.map((_, i) => ({ gist: 'g', passages: [{ chapterId: c.id, paragraph: i + 1, quote: `C${c.id}P${i + 1} word`, note: '' }] })))
  const j = { ...repeatsJob(book, big, null), round: 'compare' as const, points }
  const answer = Array.from({ length: 20 }, (_, i) => `MATCH: ${i + 1}, ${i + 21}`).join('\n')
  const r = takeMatches({ ...j, at: j.prompts.length - 2, prompts: j.prompts.map((x) => x || PROMPT) }, answer, book, big)!
  expect(r.more).toBe(true)
  expect(r.prompts.at(-1)!.split(/\s+/).length).toBeLessThan(PASTE_LIMIT + 900)
})

test('an opinion on a long book is built from notes on each part', () => {
  let j = opinionJob(book, big)
  expect(j.prompts).toHaveLength(opinionMessages(big))
  const notes = (n: number) => `Note ${n}. ` + 'It works well here and there. '.repeat(5)
  for (let n = 1; j.at < j.prompts.length - 1; n++) {
    if (n > 1) expect(() => takeReaderNotes(j, notes(n - 1), book)).toThrow(/already saved/)
    j = takeReaderNotes(j, notes(n), book)
  }
  expect(j.prompts.at(-1)).toContain('Note 1.')
  expect(j.prompts.at(-1)).toContain('OVERVIEW:')
})

test('a duplicate can be talked over and its changes read back', () => {
  const f: Repetition = { id: 'f', theme: 'Endurance', explanation: '', advice: '', importance: 'high', passages: [{ chapterId: '1', paragraph: 1, quote: 'He could not bare it.', note: '' }, { chapterId: '2', paragraph: 1, quote: 'He could not stand it.', note: '' }] }
  const j = duplicateJob(book, [one, two], f, 'discuss')
  expect(j.prompts[0]).toContain('write it up')
  const [placed] = readDuplicateEdits('EDIT\nPARAGRAPH: 2:1\nORIGINAL: He could not stand it.\nREPLACEMENT: (delete)\nKIND: repetition\nWHY: Said before.', j, [two, one], f)
  expect(placed).toMatchObject({ chapterId: '2', found: [{ paragraph: 1, replacement: '', findingId: 'f' }] })
})

test('understands the ways a chat app may write its points', () => {
  const j = repeatsJob(book, big, null)
  const gists = (answer: string, job = j) => {
    const r = takePoints(job, answer, book, big)
    return Object.values(r.read).flat().sort()
  }
  const three = ['He left home', 'It rained', 'She stayed']
  for (const answer of [
    'POINT: He left home | 1:1\nPOINT: She stayed | 1:2, 1:4\nPOINT: It rained | 1:3',
    '**POINT 1:** He left home | [1:1]\n\n**POINT 2:** She stayed | [1:2]\n\n**POINT 3:** It rained | [1:3]',
    '- POINT: He left home (1:1)\n- POINT: She stayed (1:2)\n- POINT: It rained (1:3)',
    'POINT: He left home — 1:1\nPOINT: She stayed — 1:2\nPOINT: It rained — 1:3',
    'POINT: He left home\n1:1\nPOINT: She stayed\n1:2\nPOINT: It rained\n1:3',
    'POINT: He left home | Chapter 1, paragraph 1\nPOINT: She stayed | Chapter 1, paragraph 2\nPOINT: It rained | Ch 1 para 3',
    'POINT: He left home | 1:1 POINT: She stayed | 1:2 POINT: It rained | 1:3',
    'POINT: 1:1 | He left home\nPOINT: 1:2 | She stayed\nPOINT: 1:3 | It rained',
    'POINT 1:1 | He left home\nPOINT 1:2 | She stayed\nPOINT 1:3 | It rained',
    'POINT: He left home | 1\nPOINT: She stayed | 2\nPOINT: It rained | 3',
  ]) {
    expect([...new Set(gists(answer))], answer).toEqual(three)
  }
  expect(gists('POINT: Two years pass in 1990 | 1:2-4, 6')).toEqual(Array(4).fill('Two years pass in 1990'))
  expect(() => gists('POINT: He left home\nPOINT: She stayed')).toThrow(/which paragraphs/)
  expect(() => gists('MATCH: 1, 2')).toThrow(/different message/)
  expect(() => gists('POINT: He left home | 9:1')).toThrow(LayoutError)

})

test('a paragraph can make several points, and a point can span chapters', () => {
  const small = [make('1', ...Array.from({ length: 25 }, (_, i) => `A${i} ${'word '.repeat(30)}`)), make('2', ...Array.from({ length: 41 }, (_, i) => `B${i} ${'word '.repeat(60)}`)), make('3', ...Array.from({ length: 40 }, (_, i) => `C${i} ${'word '.repeat(90)}`))]
  const first = 'POINT: Rain; it always returns. | 1:1, 1:2, 1:12, 2:38\nPOINT: Boats need care. | 1:12, 1:16, 2:38\nPOINT: The sea is ALL. | 1:25, 2:20, 2:21, 2:29'
  let r = takePoints(repeatsJob(book, small, null), first, book, small)
  const b = { ...book, read: r.read }
  while (r.job.round === 'read') r = takePoints(r.job, `POINT: Rain again ${r.job.at}. | ${/^\[(3:\d+)\]/m.exec(r.job.prompts[r.job.at]!)![1]}`, { ...b, read: r.read }, small)
  const last = takeMatches(r.job, 'MATCH: 1, 2', b, small)!
  expect(last.prompts.at(-1)).toContain('- 1:1, 1:2, 1:12, 2:38, 1:16')
})

const story = [
  'The harbour froze over in January and nobody could launch a boat for nine weeks.',
  'My aunt sold bread from her kitchen window to anyone who knocked.',
  'A lighthouse keeper has to like silence, or at least forgive it.',
  'We burned the broken oars for firewood when the coal ran out.',
  'In spring the first herring came back, thin and quick as knives.',
  'She taught me to read using the backs of seed packets.',
]
const tale = [make('1', ...story), make('2', ...Array.from({ length: 30 }, (_, i) => words(`D${i}`)))]
const said = ['The frozen harbour stopped every boat', 'An aunt sold bread from her window', 'Lighthouse keepers must accept silence', 'Broken oars became firewood', 'Herring returned in spring', 'Seed packets taught reading']

test('an answer without its numbers is placed by its words and order', () => {
  const j = repeatsJob(book, tale, null)
  for (const line of [(g: string) => `POINT: ${g}`, (g: string) => `POINT: ${g} |`, (g: string, i: number) => `POINT: ${g} | 9:${i + 1}`, (g: string, i: number) => `POINT: ${g} | 2:${i + 1}`]) {
    const { read } = takePoints(j, said.map(line).join('\n'), book, tale)
    expect(Object.values(read).slice(0, 6)).toEqual(said.map((g) => [g]))
  }
})

test('characters that copying swaps or hides do not matter', () => {
  const j = repeatsJob(book, tale, null)
  for (const [colon, bar, end] of [[':\u2060', '|', '\r'], ['\u2236', '\uff5c', '\u2028'], ['\ua789', '\u2502', '\r\n']]) {
    const { read } = takePoints(j, said.map((g, i) => `POINT: ${g} ${bar} 1${colon}${i + 1}`).join(end), book, tale)
    expect(Object.values(read).slice(0, 6)).toEqual(said.map((g) => [g]))
  }
})

test('an answer that Safari takes for a web address is read as text', () => {
  const j = repeatsJob(book, tale, null)
  // What `new URL` does on an iPad: capitals go from the first word, and the rest is encoded.
  const asAddress = (s: string) => s.replace(/^\w+/, (w) => w.toLowerCase()).replace(/:([^]*)/, (_, rest) => `:${encodeURIComponent(rest).replace(/%2C/g, ',')}`)
  const answer = said.map((g, i) => `POINT: 1:${i + 1} | ${g} It’s 100% “so”, naïve.`).join('\n')
  expect(asAddress(answer)).toMatch(/^point:%201%3A1%20%7C%20\S+$/)
  expect(takePoints(j, asAddress(answer), book, tale)).toEqual(takePoints(j, answer, book, tale))
  expect(Object.values(takePoints(j, asAddress(answer), book, tale).read).slice(0, 6)).toEqual(said.map((g) => [`${g} It’s 100% “so”, naïve.`]))
  expect(readInstructions(asAddress('Voice: keep it plain.\n\nNever cut the jokes, please.'), PROMPT)).toBe('Voice: keep it plain.\n\nNever cut the jokes, please.')
  const repeats = 'OVERALL: Yes.\nREPEAT\nTHEME: Same\nPLACE: 1:1 | He could not bare it. | a\nPLACE: 2:1 | He could not bare it. | b'
  expect(readRepeats(asAddress(repeats), PROMPT, [one, two], null).findings[0]!.passages).toEqual(readRepeats(repeats, PROMPT, [one, two], null).findings[0]!.passages)
})

test('hidden separators in the book itself do not hide its paragraphs', () => {
  for (const c of ['\u2028', '\u2029', '\r', '\n', '\v', '\u0085', '\n<', '\n\n']) {
    for (const every of [1, 2, 3]) {
      const odd = [make('1', ...story.map((t, i) => (i % every ? t : `${t.replace(' ', `${c} `)}${c}`))), tale[1]!]
      const j = repeatsJob(book, odd, null)
      const { read } = takePoints(j, said.map((g, i) => `POINT: 1:${i + 1} | ${g}`).join('\n'), book, odd)
      // Every paragraph is remembered under its own exact words, so it is not read again.
      expect(Object.values(read).slice(0, 6), JSON.stringify([c, every])).toEqual(said.map((g) => [g]))
    }
  }
})

test('numbers that exist in the book are always enough', () => {
  // The summaries share no words with the text, and half of them belong to another message.
  const long = [make('1', ...Array.from({ length: 12 }, (_, i) => words(`E${i}`))), make('2', ...Array.from({ length: 30 }, (_, i) => words(`F${i}`)))]
  const j = repeatsJob(book, long, null)
  const answer = [1, 2].flatMap((c) => Array.from({ length: 12 }, (_, i) => `POINT: ${c}:${i + 1} | Gist number ${c}-${i}`)).join('\n')
  expect(takePoints(j, answer, book, long).job.at).toBe(1)
})

test('lost line breaks do not lose points', () => {
  const j = repeatsJob(book, tale, null)
  for (const line of [(g: string, i: number) => `POINT: ${g} | 1:${i + 1}`, (g: string, i: number) => `POINT: 1:${i + 1} | ${g}`]) {
    const { read } = takePoints(j, said.map(line).join(''), book, tale)
    expect(Object.values(read).slice(0, 6)).toEqual(said.map((g) => [g]))
  }
})

test('a good answer to another message is kept', () => {
  const j = { ...repeatsJob(book, [tale[1]!, tale[0]!], null) }
  const at = j.prompts.findIndex((x) => x.includes('D0 '))
  try {
    takePoints({ ...j, at }, said.map((g, i) => `POINT: 2:${i + 1} | ${g}`).join('\n'), book, [tale[1]!, tale[0]!])
    expect.fail()
  } catch (e) {
    expect(e).toBeInstanceOf(AlreadyAdded)
    expect(Object.values((e as AlreadyAdded).read!)).toEqual(said.map((g) => [g]))
  }
})

test('there is always a way on from an answer that cannot be read', () => {
  const j = repeatsJob(book, tale, null)
  const odd = 'POINT: Onions need butter\nPOINT: Knead the dough twice'
  expect(() => takePoints(j, odd, book, tale)).toThrow(LayoutError)
  expect(() => takePoints(j, 'Here is a summary of your book.', book, tale)).toThrow(LayoutError)
  expect(followUp(j)).toContain('POINT: 2:14 |')
  // After asking again, whatever can be used is used.
  expect(takePoints({ ...j, asked: true }, `${odd}\nPOINT: 1:2 | Bread was sold`, book, tale).job.at).toBe(1)
  expect(skipPart(j, book, tale)!.at).toBe(1)
  expect(skipPart({ ...j, at: j.prompts.length - 3 }, book, tale)).toBeNull()
  expect(() => takeMatches({ ...j, at: 0, points: [{ gist: 'a', passages: [] }] }, 'MATCH: the bread ones', book, tale)).toThrow(LayoutError)
})

test('a book that is part way through gets the current wording', () => {
  const j = repeatsJob(book, big, null)
  const old = { ...book, paste: { ...j, at: 1, copied: true, prompts: j.prompts.map((x) => x.replace(/POINT: 2:14[^]*$/, 'old layout')) }, read: takePoints(j, 'POINT: 1:1 | First', book, big).read }
  const now = renew(old, big).paste!
  expect(now.prompts[1]).toBe(j.prompts[1])
  expect([now.at, now.copied, now.prompts.length]).toEqual([1, true, j.prompts.length])
  expect(renew({ ...book, paste: j }, big).paste).toBe(j)
})

test('a duplicate is found by its words when its number is wrong or missing', () => {
  const r = readRepeats('OVERALL: Yes.\nREPEAT\nTHEME: Same\nPLACE: He could not bare it.\nPLACE: | He could not bare it. | a\nPLACE: 1:7 | He could not stand it. | b', PROMPT, [one, two], null)
  expect(r.findings[0]!.passages.map((x) => x.chapterId)).toEqual(['1', '2'])
  expect(() => readRepeats('OVERALL: Yes.\nREPEAT\nTHEME: Same\nPLACE: 9:9 | Not in the book | a', PROMPT, [one, two], null)).toThrow(LayoutError)
})
