import type { Book, Chapter, ChatApp, EditSource, PasteJob } from '../types'
import * as ai from './ai'
import { FriendlyError } from './importer'
import { countWords, docWords } from './text'

/*
 * Works with a free ChatGPT or Claude account. Neither company lets another app sign in to a
 * free chat account, so the author carries the question over and the answer back.
 */

export const CHAT_APPS: Record<ChatApp, { name: string; url: string }> = {
  chatgpt: { name: 'ChatGPT', url: 'https://chatgpt.com/' },
  claude: { name: 'Claude', url: 'https://claude.ai/new' },
}

/** Free chat accounts hold about 12 pages, and the answer has to fit as well. */
export const PASTE_LIMIT = 6000
const PASTE_PART = 1800

// Plain labelled lines, because a stray quote mark in the manuscript would break JSON.
const LAYOUT = `Reply with one code block and nothing else, so it can be copied with one tap. Use exactly these labels, in English, one per line, and never break a value across lines.`

const EDIT_LAYOUT = `${LAYOUT} Write one group per edit:

EDIT
PARAGRAPH: the paragraph number
ORIGINAL: exact words copied from that paragraph
REPLACEMENT: what they should become, or (delete)
KIND: spelling, grammar, punctuation, clarity, wordiness, repetition, flow or word choice
WHY: one short plain sentence

If nothing needs changing, write only NO CHANGES in the code block.`

const REPEAT_LAYOUT = `${LAYOUT} Start with:

OVERALL: two or three sentences on how much repetition there is and whether it matters

Then one group per finding, with two or more PLACE lines in each:

REPEAT
THEME: the repeated idea, in under ten words
EXPLANATION: what the passages share and how a reader would feel it
ADVICE: which passage is strongest, and what to cut, merge or make distinct
IMPORTANCE: high, medium or low
PLACE: chapter:paragraph | exact words copied from it, one sentence at most | a few words on what it does`

const OPINION_LAYOUT = `${LAYOUT} Repeat a label for each item:

OVERVIEW: a short letter to the author, three to five sentences
STRENGTH: something specific that works (three to five of these)
PRIORITY: the change to make, in under ten words | why it matters and how to go about it | chapter numbers, such as 1, 3 (three to six of these, most important first)
CHAPTER: chapter number | what it does, in one sentence | the most useful thing to know about it`

const NOTES_PROMPT = (title: string) => `I am moving my book${title ? `, "${title}",` : ''} to a separate editing app, and I want its editor to know what you already know about how I like to work.

Using your memory of me and our past conversations, write notes for a new editor. Cover only what helps with editing my book:
- What the book is, who it is for, and how it should sound
- How I like suggestions to be made, and how much you should change
- Spelling, punctuation and formatting I prefer
- Words, phrases, passages or ideas I want kept, and things I have asked you not to do
- Decisions we have already made about the book, and anything left unfinished

Leave out anything personal that an editor does not need. Do not guess: if you do not remember something, leave it out, and if you remember nothing about my book, say only NOTHING REMEMBERED.

Reply with the notes in one code block and nothing else, in plain short sentences, under 400 words.`

const compose = (book: Book, chapters: Chapter[], numbers: number[], task: string, layout: string, only?: Set<number>) =>
  `${ai.persona(book)}\n\n${ai.manuscript(chapters, numbers, only)}\n\n${task}\n\n${layout}`

const job = (kind: PasteJob['kind'], chapterId: string | null, prompts: string[]): PasteJob => ({
  kind,
  chapterId,
  prompts,
  at: 0,
  copied: false,
  found: 0,
  startedAt: Date.now(),
})

const tooLong = (chapters: Chapter[]) => {
  if (chapters.reduce((n, c) => n + docWords(c.doc), 0) > PASTE_LIMIT)
    throw new FriendlyError(`A free account can read about ${PASTE_LIMIT.toLocaleString()} words at a time, and this is longer. Choose “This chapter”, or connect a Claude key in Settings to read it all at once.`)
}

export const notesJob = (book: Book) => job('notes', null, [NOTES_PROMPT(/^untitled/i.test(book.title) ? '' : book.title)])

export function editJob(book: Book, all: Chapter[], chapter: Chapter, source: 'grammar' | 'improve') {
  const n = all.indexOf(chapter) + 1
  const parts = ai.splitWork(chapter, PASTE_PART)
  return job(source, chapter.id, parts.map((only) => compose(book, [chapter], [n], ai.TASKS[source], EDIT_LAYOUT, only)))
}

export function requestJob(book: Book, all: Chapter[], chapter: Chapter, paragraphs: number[], passage: string, wish: string) {
  // The neighbours are enough for context, and keep the message short.
  const near = new Set(paragraphs.flatMap((p) => [p - 2, p - 1, p, p + 1, p + 2]))
  return job('request', chapter.id, [compose(book, [chapter], [all.indexOf(chapter) + 1], ai.requestTask(paragraphs, passage, wish), EDIT_LAYOUT, near)])
}

export function repeatsJob(book: Book, all: Chapter[], only: Chapter | null) {
  const chapters = only ? [only] : all
  tooLong(chapters)
  return job('repeats', only?.id ?? null, [compose(book, chapters, chapters.map((c) => all.indexOf(c) + 1), ai.REPEATS_TASK, REPEAT_LAYOUT)])
}

export function opinionJob(book: Book, all: Chapter[]) {
  tooLong(all)
  return job('opinion', null, [compose(book, all, all.map((_, i) => i + 1), ai.OPINION_TASK, OPINION_LAYOUT)])
}

/** A question to talk over in the chat app itself. Nothing needs to come back. */
export function askPrompt(book: Book, all: Chapter[], only: Chapter | null, question: string) {
  const chapters = only ? [only] : all
  tooLong(chapters)
  return `${ai.persona(book)}\n\n${ai.manuscript(chapters, chapters.map((c) => all.indexOf(c) + 1))}\n\nAnswer the author's question in plain words, and keep it short unless they ask for more. The author asks: ${question}`
}

// --- Reading answers ---------------------------------------------------------------

type Line = [label: string, value: string]

/** Reads "LABEL: value" lines, forgiving the bold, bullets and wrapped lines chat apps add. */
function lines(answer: string, labels: string[]): Line[] {
  const start = new RegExp(`^[\\s>*#\\d.)•-]*(${labels.join('|')})\\**\\s*(?::\\**\\s*(.*)|\\d*\\**\\s*)$`, 'i')
  const out: Line[] = []
  for (const raw of answer.replace(/\r/g, '').split('\n')) {
    if (/^\s*(```.*|-{3,})\s*$/.test(raw)) continue
    const m = start.exec(raw)
    if (m) out.push([m[1]!.toUpperCase(), (m[2] ?? '').trim()])
    else if (raw.trim() && out.length) out.at(-1)![1] += `${out.at(-1)![1] ? ' ' : ''}${raw.trim()}`
  }
  return out
}

/** Splits lines into groups, each beginning with `head`. */
function groups(all: Line[], head: string) {
  const out: Line[][] = []
  for (const l of all) {
    if (l[0] === head) out.push([])
    else out.at(-1)?.push(l)
  }
  return out
}
const value = (g: Line[], label: string) => g.find((l) => l[0] === label)?.[1] ?? ''
const number = (s: string) => Number(/\d+/.exec(s)?.[0] ?? NaN)
const cells = (s: string) => s.split(/\s*\|\s*/)
const unquote = (s: string) => {
  const t = s.trim()
  return /^(".*"|`.*`)$/s.test(t) && !/["`]/.test(t.slice(1, -1)) ? t.slice(1, -1) : t
}

const WRONG = 'That does not look like the answer. In the chat, wait until it has finished writing, then tap Copy under the answer and come back.'

/** Catches the usual slips before anything is read from the answer. */
function check(answer: string, prompt: string) {
  const text = answer.trim()
  if (!text) throw new FriendlyError('There is nothing to paste yet. In the chat, tap Copy under the answer, then come back.')
  if (text === prompt.trim() || text.includes(prompt.slice(0, 200)))
    throw new FriendlyError('That is the question, not the answer. In the chat, tap Copy under the answer, then come back.')
  return text
}

const KINDS = ai.Edits.shape.edits.element.shape.kind.options

export function readEdits(answer: string, prompt: string, chapter: Chapter, source: EditSource) {
  const text = check(answer, prompt)
  const found = groups(lines(text, ['EDIT', 'PARAGRAPH', 'ORIGINAL', 'REPLACEMENT', 'KIND', 'WHY']), 'EDIT')
  if (!found.length) {
    if (/no changes/i.test(text)) return []
    throw new FriendlyError(WRONG)
  }
  const edits = found.flatMap((g) => {
    const replacement = unquote(value(g, 'REPLACEMENT'))
    const kind = value(g, 'KIND').toLowerCase()
    // A missing replacement is a cut-off answer, not a request to delete.
    if (!value(g, 'ORIGINAL') || !replacement) return []
    return [
      {
        paragraph: number(value(g, 'PARAGRAPH')) || 0,
        original: unquote(value(g, 'ORIGINAL')),
        replacement: /^\(?delete\)?\.?$/i.test(replacement) ? '' : replacement,
        kind: KINDS.find((k) => kind.startsWith(k)) ?? ('clarity' as const),
        why: value(g, 'WHY'),
      },
    ]
  })
  return ai.toSuggestions(chapter, source, edits)
}

export function readRepeats(answer: string, prompt: string, all: Chapter[], only: Chapter | null) {
  const found = lines(check(answer, prompt), ['OVERALL', 'REPEAT', 'THEME', 'EXPLANATION', 'ADVICE', 'IMPORTANCE', 'PLACE'])
  if (!value(found, 'OVERALL')) throw new FriendlyError(WRONG)
  const findings = groups(found, 'REPEAT').map((g) => ({
    theme: value(g, 'THEME'),
    explanation: value(g, 'EXPLANATION'),
    advice: value(g, 'ADVICE'),
    importance: (['high', 'medium', 'low'] as const).find((i) => value(g, 'IMPORTANCE').toLowerCase().includes(i)) ?? ('medium' as const),
    passages: g
      .filter((l) => l[0] === 'PLACE')
      .map((l) => {
        const [where = '', quote = '', note = ''] = cells(l[1])
        const [chapter, paragraph] = (where.match(/\d+/g) ?? []).map(Number)
        return { chapter: chapter ?? 0, paragraph: paragraph ?? 0, quote: unquote(quote), note }
      }),
  }))
  return ai.toRepetition({ overall: value(found, 'OVERALL'), findings }, all, only)
}

export function readOpinion(answer: string, prompt: string, all: Chapter[]) {
  const found = lines(check(answer, prompt), ['OVERVIEW', 'STRENGTH', 'PRIORITY', 'CHAPTER'])
  if (!value(found, 'OVERVIEW')) throw new FriendlyError(WRONG)
  const every = (label: string) => found.filter((l) => l[0] === label).map((l) => l[1])
  return ai.toOpinion(
    {
      overview: value(found, 'OVERVIEW'),
      strengths: every('STRENGTH'),
      priorities: every('PRIORITY').map((p) => {
        const [title = '', detail = '', chapters = ''] = cells(p)
        return { title: title.replace(/\.$/, ''), detail, chapters: (chapters.match(/\d+/g) ?? []).map(Number) }
      }),
      chapterNotes: every('CHAPTER').map((c) => {
        const [n = '', summary = '', note = ''] = cells(c)
        return { chapter: number(n), summary, note }
      }),
    },
    all,
  )
}

export function readNotes(answer: string, prompt: string) {
  const text = check(answer, prompt)
    .replace(/^\s*```.*$/gm, '')
    .trim()
  if (/nothing remembered/i.test(text) && countWords(text) < 40)
    throw new FriendlyError('It does not remember anything about your book. Check that Memory is on in its settings, or write a few notes yourself.')
  return text
}
