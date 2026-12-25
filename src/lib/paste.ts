import type { Book, Chapter, ChatApp, EditSource, Passage, PasteJob, Repetition } from '../types'
import * as ai from './ai'
import { live } from './duplicates'
import { FriendlyError } from './importer'
import { toNode } from './schema'
import { countWords, docParagraphs, docWords, locate } from './text'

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
/** Leaves room for the instructions around each part. */
const ROUND_PART = 5000
export const ROUNDS_LIMIT = 100_000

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

const PLACED_LAYOUT = EDIT_LAYOUT.replace('PARAGRAPH: the paragraph number', 'PARAGRAPH: chapter:paragraph, for example 2:14')

// The numbers come first, because chat apps tend to drop them from the end of a line.
const POINTS_LAYOUT = `${LAYOUT} One line per point, with the paragraph numbers first, copied from the square brackets, then what those paragraphs say:

POINT: 2:14 | what paragraph 2:14 says
POINT: 2:15, 2:17 | what paragraphs 2:15 and 2:17 both say

Every line must start with POINT: and the numbers. The app cannot use a line without its numbers, so check that none are missing before you answer.`

const MATCH_LAYOUT = `${LAYOUT} One line per match:

MATCH: the numbers of the matching points, such as 3, 17

If nothing matches, write only NO MATCHES in the code block.`

const REPEAT_LAYOUT = `${LAYOUT} Start with:

OVERALL: two or three sentences on how much repetition there is and whether it matters

Then one group per finding, with two or more PLACE lines in each:

REPEAT
THEME: the repeated idea, in under ten words
EXPLANATION: what the passages share and how a reader would feel it
ADVICE: which passage is strongest, and what to cut, merge or make distinct
IMPORTANCE: high, medium or low
PLACE: the number in square brackets, such as 2:14 | exact words copied from it, one sentence at most | a few words on what it does`

const OPINION_LAYOUT = `${LAYOUT} Repeat a label for each item:

OVERVIEW: a short letter to the author, three to five sentences
STRENGTH: something specific that works (three to five of these)
PRIORITY: the change to make, in under ten words | why it matters and how to go about it | chapter numbers, such as 1, 3 (three to six of these, most important first)
CHAPTER: chapter number | what it does, in one sentence | the most useful thing to know about it`

const INSTRUCTIONS_PROMPT = `I am moving my book to a separate editing app, and I want its editor to follow the way I already like to work with you.

Using your memory of me and our past conversations, write my editing instructions for that editor. Cover only what helps with editing my writing:
- What I am writing, who it is for, and how it should sound
- How I like suggestions to be made, and how much should be changed
- Spelling, punctuation and formatting I prefer
- Words, phrases, passages or ideas I want kept, and things I have asked you not to do
- Decisions we have already made, and anything left unfinished

Leave out anything personal that an editor does not need. Do not guess: if you do not remember something, leave it out, and if you remember nothing about my writing, say only NOTHING REMEMBERED.

Reply with the instructions in one code block and nothing else, in plain short sentences, under 400 words.`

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
  if (total(chapters) > PASTE_LIMIT)
    throw new FriendlyError(`A free account can read about ${PASTE_LIMIT.toLocaleString()} words at a time, and this is longer. Choose “This chapter”, or connect a Claude key in Settings to read it all at once.`)
}

export const instructionsJob = () => job('instructions', null, [INSTRUCTIONS_PROMPT])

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

export const directionJob = (book: Book, all: Chapter[], wish: string) =>
  job('direction', null, [`${ai.persona({ ...book, notes: '' })}\n\n${ai.openingOf(all, PASTE_LIMIT - 1500)}\n\n${ai.directionTask(book.notes, wish)}\n\nReply with the complete new direction in one code block and nothing else, so it can be copied with one tap.`])

// --- Long books -------------------------------------------------------------------

/*
 * A free account cannot hold a long book, so it is read in parts. Comparing every part with every
 * other would take far too many messages. Instead each part comes back as a line per paragraph, the
 * lines are compared together, and only the likely matches are read again in full.
 */

const total = (chapters: Chapter[]) => chapters.reduce((n, c) => n + docWords(c.doc), 0)
const fingerprint = (text: string) => {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761)
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677)
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36)
}

type Part = { chapter: Chapter; only?: Set<number> }[]

/** Splits chapters into messages, sharing one between short chapters. */
function parts(chapters: Chapter[], skip: (text: string) => boolean = () => false): Part[] {
  const out: Part[] = []
  let room = 0
  for (const chapter of chapters) {
    const text = docParagraphs(chapter.doc)
    for (const piece of ai.splitWork(chapter, ROUND_PART)) {
      const only = new Set([...piece].filter((i) => text[i - 1]!.text.trim() && !skip(text[i - 1]!.text)))
      if (!only.size) continue
      const words = [...only].reduce((n, i) => n + countWords(text[i - 1]!.text), 0)
      if (words > room) {
        out.push([])
        room = ROUND_PART
      }
      out.at(-1)!.push({ chapter, only })
      room -= words
    }
  }
  return out
}

const partText = (part: Part, all: Chapter[]) => `<manuscript>\n${part.map((x) => ai.chapterText(x.chapter, all.indexOf(x.chapter) + 1, x.only, true)).join('\n\n')}\n</manuscript>`

const unread = (book: Book, chapters: Chapter[]) => parts(chapters, (text) => !!book.read?.[fingerprint(text)])

/** How many messages a search for duplicates takes. */
export const repeatMessages = (book: Book, chapters: Chapter[]) => (total(chapters) <= PASTE_LIMIT ? 1 : unread(book, chapters).length + 2)

/** How many messages an opinion on the whole book takes. */
export const opinionMessages = (all: Chapter[]) => (total(all) <= PASTE_LIMIT ? 1 : parts(all).length + 1)

const checkRounds = (chapters: Chapter[]) => {
  if (total(chapters) > ROUNDS_LIMIT)
    throw new FriendlyError(`This is more than ${ROUNDS_LIMIT.toLocaleString()} words, which is too much to carry across by hand. Work on one chapter at a time, or connect a Claude key in Settings to read the whole book at once.`)
}

const readPrompts = (book: Book, chapters: Chapter[], all: Chapter[]) =>
  unread(book, chapters).map((part) => `${ai.persona(book)}\n\n${partText(part, all)}\n\n${ai.POINTS_TASK}\n\n${POINTS_LAYOUT}`)

export function repeatsJob(book: Book, all: Chapter[], only: Chapter | null): PasteJob {
  const chapters = only ? [only] : all
  if (total(chapters) <= PASTE_LIMIT) {
    return job('repeats', only?.id ?? null, [`${ai.persona(book)}\n\n${partText(chapters.map((chapter) => ({ chapter })), all)}\n\n${ai.REPEATS_TASK}\n\n${REPEAT_LAYOUT}`])
  }
  checkRounds(chapters)
  const prompts = readPrompts(book, chapters, all)
  // The last two messages depend on the answers to these, so they are written later.
  const j: PasteJob = { ...job('repeats', only?.id ?? null, [...prompts, '', '']), round: 'read', order: all.map((c) => c.id) }
  return prompts.length ? j : toCompare(j, book.read ?? {}, all)
}

/** Reads what one part says. `read` is remembered with the book, so stopping loses nothing. */
export function takePoints(j: PasteJob, answer: string, book: Book, all: Chapter[]): { job: PasteJob; read: Record<string, string[]> } {
  const prompt = j.prompts[j.at]!
  // In "POINT 2:14 | ..." the 2 is a chapter, and not the number of the point.
  const found = lines(check(answer, prompt).replace(/\bPOINT\s+(?=\d+\s*:\s*\d)/g, 'POINT: '), ['POINT']).map((l) => l[1])
  if (!found.length) throw /^\W*(MATCH|OVERALL|EDIT)\b/m.test(tidy(answer)) ? new FriendlyError(OTHER) : new LayoutError(WRONG)
  if (addedBefore(found, new Set(Object.values(book.read ?? {}).flat()))) throw new AlreadyAdded()

  const part = readPart(prompt)
  // The numbers may point outside this message, if the answer belongs to another one.
  const rest = asSent(j, all).flatMap((c, i) =>
    c ? docParagraphs(c.doc).flatMap((p): Sent[] => (p.text.trim() && !part.some((x) => x.chapter === i + 1 && x.number === p.number) ? [{ chapter: i + 1, number: p.number, text: p.text, gists: [] }] : [])) : [],
  )
  const points = found.map(readPoint).filter((x) => x.gist)
  const pick = (from: Sent[]) =>
    points.map(({ gist, places }) =>
      places.flatMap(([c, n]) => {
        const numbered = from.filter((p) => p.number === n && (c === null || c === p.chapter))
        // A number without its chapter can fit several chapters, so go by the words.
        return numbered.length > 1 ? best(gist, numbered, from) : numbered
      }),
    )
  let meant = pick(part)
  const outside = pick(rest)
  const numbered = meant.filter((m) => m.length).length
  const words = inOrder(points.map((x) => x.gist), part)
  if (words) {
    // The numbers can be sound and still count from the wrong chapter. Then the words disagree with them.
    if (numbered && agreement(points, meant, part) < words.score / 3) meant = words.places.map((p) => [p])
    // Where a number is missing or wrong, the wording and the order still show what is meant.
    else meant = meant.map((m, i) => (m.length || outside[i]!.length ? m : [words.places[i]!]))
  }
  const note = (chosen: Sent[][]) => chosen.forEach((m, i) => new Set(m).forEach((p) => p.gists.includes(points[i]!.gist) || p.gists.push(points[i]!.gist)))
  const placed = meant.filter((m) => m.length).length
  const known = outside.filter((m) => m.length).length
  if (!placed) {
    if (known > points.length / 2) {
      // A good answer to another message. Keep it, and stay on this one.
      if (agreement(points, outside, rest) < FITS) throw new FriendlyError(OTHER)
      note(outside)
      throw new AlreadyAdded(remember(book, all, rest.filter((p) => p.gists.length)))
    }
    throw new LayoutError(
      'The app could not tell which paragraphs this answer is about.',
      `${points.length} points read, the first for ${points[0]?.places.map(([c, n]) => `${c ?? '?'}:${n}`).join(', ') || 'no paragraph'}. This message holds ${part.length} paragraphs, from ${part[0]?.chapter}:${part[0]?.number} to ${part.at(-1)?.chapter}:${part.at(-1)?.number}.`,
    )
  }
  // A few stray points are no reason to turn a good answer away. Ask once if most are lost.
  if (placed + known < points.length / 2 && !j.asked) throw new LayoutError('Most of this answer does not say which paragraphs it is about.')
  note(meant)
  note(outside)
  const read = remember(book, all, [...part, ...rest.filter((p) => p.gists.length)])
  return { read, job: afterPart(j, read, all) }
}

/** Adds what paragraphs say to the book's memory, and forgets paragraphs that are no longer in it. */
function remember(book: Book, all: Chapter[], said: Sent[]): Record<string, string[]> {
  const now = new Set(all.flatMap((c) => docParagraphs(c.doc).map((p) => fingerprint(p.text))))
  return Object.fromEntries([...Object.entries(book.read ?? {}), ...said.map((p) => [fingerprint(p.text), p.gists] as const)].filter(([k]) => now.has(k)))
}

function afterPart(j: PasteJob, read: Record<string, string[]>, all: Chapter[]): PasteJob {
  const next = { ...j, at: j.at + 1, copied: false, asked: false }
  return next.at < j.prompts.length - 2 ? next : toCompare(next, read, all)
}

interface Sent {
  chapter: number
  number: number
  text: string
  gists: string[]
}

/** The paragraphs a message holds. Its own words count, since the chapter may have been edited since. */
function readPart(prompt: string): Sent[] {
  const out: Sent[] = []
  let chapter = 0
  let inside = false
  for (const line of prompt.slice(prompt.indexOf('<manuscript>\n'), prompt.lastIndexOf('</manuscript>')).split('\n')) {
    const c = /^<chapter number="(\d+)"/.exec(line)
    if (c) chapter = Number(c[1])
    if (c || line === '</chapter>') {
      inside = !!c
      continue
    }
    // [^] and not a dot: a book can hold other line separators, and a dot stops at those.
    const p = /^\[(?:(\d+):)?(\d+)\] ([^]*)$/.exec(line)
    if (p) out.push({ chapter: Number(p[1] ?? chapter), number: Number(p[2]), text: p[3]!, gists: [] })
    // The rest of a paragraph with a line break in it.
    else if (inside && out.length) out.at(-1)!.text += `\n${line}`
  }
  return out
}

/** The start of each longer word, so "forgetting" and "forgotten" count as the same. */
const stems = (text: string) => new Set((text.toLowerCase().match(/\p{L}{4,}/gu) ?? []).map((w) => w.slice(0, 5)))

/** How well a summary fits each paragraph, from 0 to 1, by the unusual words they share. */
function fits(gist: string, part: Sent[], all = part.map((p) => stems(p.text))) {
  const words = [...stems(gist)].map((w) => ({ w, weight: Math.log((part.length + 1) / (all.filter((s) => s.has(w)).length + 1)) }))
  const whole = words.reduce((n, x) => n + x.weight, 0) || 1
  return all.map((s) => words.reduce((n, x) => n + (s.has(x.w) ? x.weight : 0), 0) / whole)
}

function best(gist: string, choices: Sent[], part: Sent[]) {
  const score = fits(gist, part)
  return [choices.reduce((a, b) => (score[part.indexOf(b)]! > score[part.indexOf(a)]! ? b : a))]
}

/** How well summaries fit the paragraphs chosen for them, from 0 to 1. */
function agreement(points: { gist: string }[], chosen: Sent[][], part: Sent[]) {
  const all = part.map((p) => stems(p.text))
  const scores = chosen.flatMap((m, i) => {
    if (!m.length) return []
    const score = fits(points[i]!.gist, part, all)
    return [Math.max(...m.map((p) => score[part.indexOf(p)]!))]
  })
  return scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0
}

/**
 * Places summaries by their words alone. They are written in reading order, so this finds the path
 * through the part that fits them best. Returns null if they fit badly.
 */
function inOrder(gists: string[], part: Sent[]): { places: Sent[]; score: number } | null {
  if (!gists.length || !part.length) return null
  const all = part.map((p) => stems(p.text))
  const score = gists.map((g) => fits(g, part, all))
  const sum: number[][] = []
  const from: number[][] = []
  for (const [i, row] of score.entries()) {
    sum.push([])
    from.push([])
    let top = 0
    for (let k = 0; k < row.length; k++) {
      if (i && sum[i - 1]![k]! > sum[i - 1]![top]!) top = k
      sum[i]!.push(row[k]! + (i ? sum[i - 1]![top]! : 0))
      from[i]!.push(top)
    }
  }
  let k = sum.at(-1)!.reduce((a, x, i, l) => (x > l[a]! ? i : a), 0)
  const mean = sum.at(-1)![k]! / gists.length
  if (mean < FITS) return null
  const places: Sent[] = []
  for (let i = gists.length - 1; i >= 0; i--) {
    places.unshift(part[k]!)
    k = from[i]![k]!
  }
  return { places, score: mean }
}
/** A real answer without its numbers scores about 0.4 here, and one about other pages far less. */
const FITS = 0.2

/** Goes on without an answer. That part is offered again the next time. */
export function skipPart(j: PasteJob, book: Book, all: Chapter[]): PasteJob | null {
  if (j.round === 'read') {
    const next = afterPart(j, book.read ?? {}, all)
    return next.round === 'compare' && next.points!.length < 2 ? null : next
  }
  const next = afterNotes(j, j.readerNotes!, book)
  return next.at === j.prompts.length - 1 && !next.readerNotes!.length ? null : next
}

/** Writes the waiting messages of a long book again, so a book that is part way through gets the current wording. */
export function renew(book: Book, all: Chapter[]): Book {
  const j = book.paste
  if (j?.round !== 'read' || j.prompts[j.at]!.endsWith(POINTS_LAYOUT)) return book
  const only = all.find((c) => c.id === j.chapterId) ?? null
  if (j.chapterId && !only) return book
  const fresh = readPrompts(book, only ? [only] : all, all)
  if (!fresh.length) return book
  return { ...book, paste: { ...j, prompts: [...j.prompts.slice(0, j.at), ...fresh, '', ''], order: all.map((c) => c.id) } }
}

/** A message that asks the chat app to put its last answer right, or null where any layout will do. */
export function followUp(j: PasteJob): string | null {
  const layout =
    j.round === 'read'
      ? POINTS_LAYOUT
      : j.round === 'compare'
        ? MATCH_LAYOUT
        : j.kind === 'repeats'
          ? REPEAT_LAYOUT
          : j.kind === 'opinion'
            ? j.at === j.prompts.length - 1 && OPINION_LAYOUT
            : j.kind === 'rewrite' || j.kind === 'discuss'
              ? PLACED_LAYOUT
              : j.kind === 'instructions' || j.kind === 'direction'
                ? null
                : EDIT_LAYOUT
  return layout ? `My app could not read your last answer, because it is not laid out the way it needs. Please write the whole answer again from the message I sent before it, in exactly this layout.\n\n${layout}` : null
}

const addedBefore = (points: string[], known: Set<string>) => {
  const gists = points.map((l) => readPoint(l).gist).filter(Boolean)
  return gists.length > 0 && gists.every((g) => known.has(g))
}

const PLACE = String.raw`(?:\d+\s*[:.]\s*)?\d+(?:\s*[-–—]\s*(?:\d+\s*:\s*)?\d+(?!\s*[:.]?\d))?`
const NUMBERS_FIRST = new RegExp(String.raw`^[\s*[(]*(${PLACE}(?:[\s,;&*\][()]*(?:and\s+)?${PLACE})*)[\s*\])]*([|:.,–—-])?\s*(.*\p{L}.*)$`, 'u')

/** Reads "2:14, 2:17 | what is said", and the other ways a chat app may write it. The chapter is null if left out. */
function readPoint(line: string): { gist: string; places: [number | null, number][] } {
  // "chapter 2, paragraph 14" means the same as 2:14.
  const text = line
    .replace(/\bch(?:apter|\.)?\s*(\d+)\s*[,:;]?\s*(?:para(?:graph)?s?|p|¶)\.?\s*(\d+)/gi, '$1:$2')
    .replace(/(?:\bpara(?:graph)?s?\.?|¶)\s*(?=\d)/gi, '')
  const clean = (t: string) => t.replace(/^[\s*|]+|[\s*([|–—-]+$/g, '')
  const head = NUMBERS_FIRST.exec(text)
  // Without a chapter or a divider, a leading number may be part of the sentence.
  if (head && (head[2] === '|' || /\d\s*:\s*\d/.test(head[1]!))) return { gist: clean(head[3]!), places: readPlaces(head[1]!) }
  const at = text.lastIndexOf('|')
  const cut = at >= 0 ? at : (/[[(]?\s*\d+\s*:\s*\d+|[[(]\s*\d+[\d\s,]*[\])]\W*$/.exec(text)?.index ?? text.length)
  return { gist: clean(text.slice(0, cut)), places: readPlaces(text.slice(cut)) }
}

function readPlaces(where: string) {
  const places: [number | null, number][] = []
  let chapter: number | null = null
  for (const m of where.matchAll(/(?:(\d+)\s*[:.]\s*)?(\d+)(?:\s*[-–—]\s*(?:\d+\s*:\s*)?(\d+))?/g)) {
    // In "2:14, 17" the second number belongs to the same chapter.
    if (m[1]) chapter = Number(m[1])
    const from = Number(m[2])
    // "2:14-16" is three paragraphs.
    const to = Math.min(Number(m[3] ?? from), from + 50)
    for (let n = from; n <= Math.max(from, to); n++) places.push([chapter, n])
  }
  return places
}

function toCompare(j: PasteJob, read: Record<string, string[]>, all: Chapter[]): PasteJob {
  const byGist = new Map<string, Passage[]>()
  for (const c of all) {
    if (j.chapterId && c.id !== j.chapterId) continue
    for (const p of docParagraphs(c.doc)) {
      for (const gist of read[fingerprint(p.text)] ?? []) {
        if (!byGist.has(gist)) byGist.set(gist, [])
        byGist.get(gist)!.push({ chapterId: c.id, paragraph: p.number, quote: opening(p.text), note: gist })
      }
    }
  }
  const points = [...byGist].map(([gist, passages]) => ({ gist, passages }))
  const list = points.map((p, i) => `${i + 1}. ${p.gist}${p.passages.length > 1 ? ` (said in ${p.passages.length} paragraphs)` : ''}`).join('\n')
  const prompt = `${ai.MATCH_TASK} A point that is already said in several paragraphs can be a match by itself.\n\n<points>\n${list}\n</points>\n\n${MATCH_LAYOUT}`
  return { ...j, round: 'compare', points, prompts: [...j.prompts.slice(0, -2), prompt, ''] }
}

const opening = (text: string) => (text.length <= 200 ? text : text.slice(0, text.lastIndexOf(' ', 200)))

/** Turns the likely matches into a last message that shows them in full, or null if there were none. */
export function takeMatches(j: PasteJob, answer: string, book: Book, all: Chapter[]): PasteJob | null {
  const text = check(answer, j.prompts[j.at]!)
  const found = lines(text, ['MATCH'])
  if (addedBefore(lines(text, ['POINT']).map((l) => l[1]), new Set(j.points!.map((p) => p.gist)))) throw new AlreadyAdded()
  if (!found.length && !/no matches/i.test(text)) throw /^\W*(POINT|OVERALL)\b/m.test(text) ? new FriendlyError(OTHER) : new LayoutError(WRONG)
  if (found.length && !found.some(([, v]) => (v.match(/\d+/g) ?? []).some((n) => j.points![Number(n) - 1]))) throw new LayoutError(WRONG)
  let room = PASTE_LIMIT
  let more = false
  const shown = new Map<Chapter, Set<number>>()
  const matches: string[] = []
  for (const [, numbers] of found) {
    const places = new Map<string, { chapter: Chapter; number: number; words: number }>()
    for (const n of numbers.match(/\d+/g) ?? []) {
      for (const p of j.points![Number(n) - 1]?.passages ?? []) {
        const l = live(all, p)
        if (l) places.set(`${j.order!.indexOf(l.chapter.id) + 1}:${l.paragraph.number}`, { chapter: l.chapter, number: l.paragraph.number, words: countWords(l.paragraph.text) })
      }
    }
    if (places.size < 2) continue
    const fresh = [...places.values()].filter((x) => !shown.get(x.chapter)?.has(x.number))
    const words = fresh.reduce((n, x) => n + x.words, 0)
    if (words > room) {
      more = true
      continue
    }
    room -= words
    for (const x of fresh) shown.set(x.chapter, (shown.get(x.chapter) ?? new Set()).add(x.number))
    matches.push(`- ${[...places.keys()].join(', ')}`)
  }
  if (!matches.length) return null
  const chapters = all.filter((c) => shown.has(c))
  const manuscript = chapters.map((c) => ai.chapterText(c, j.order!.indexOf(c.id) + 1, shown.get(c), true)).join('\n\n')
  const prompt = `${ai.persona(book)}\n\n<manuscript>\n${manuscript}\n</manuscript>\n\n${ai.CHECK_TASK}\n\nThe likely matches, as chapter:paragraph:\n${matches.join('\n')}\n\n${REPEAT_LAYOUT}`
  return { ...j, round: 'check', more, points: undefined, at: j.at + 1, copied: false, asked: false, prompts: [...j.prompts.slice(0, -1), prompt] }
}

/** The chapters as they were numbered when the messages were written. */
export const asSent = (j: PasteJob, all: Chapter[]): (Chapter | undefined)[] => (j.order ? j.order.map((id) => all.find((c) => c.id === id)) : all)

/** Keeps the notes on one part, and asks for the opinion itself after the last. */
export function takeReaderNotes(j: PasteJob, answer: string, book: Book): PasteJob {
  const text = check(answer, j.prompts[j.at]!).replace(/^\s*```.*$/gm, '').trim()
  // Pasting the part before again is an easy slip.
  if (countWords(text) < 15 || j.readerNotes!.includes(text)) throw j.readerNotes!.includes(text) ? new AlreadyAdded() : new LayoutError(WRONG)
  return afterNotes(j, [...j.readerNotes!, text], book)
}

function afterNotes(j: PasteJob, readerNotes: string[], book: Book): PasteJob {
  const next = { ...j, readerNotes, at: j.at + 1, copied: false, asked: false }
  if (next.at === j.prompts.length - 1) {
    const notes = readerNotes.map((n, i) => `<part number="${i + 1}">\n${n}\n</part>`).join('\n\n')
    const prompt = `${ai.persona(book)}\n\nYou have read this whole book, a part at a time. These are the notes you made:\n\n${notes}\n\n${ai.OPINION_TASK}\n\n${OPINION_LAYOUT}`
    next.prompts = [...j.prompts.slice(0, -1), prompt]
  }
  return next
}

/** Asks for a rewrite, or for a conversation that ends in one. */
export function duplicateJob(book: Book, all: Chapter[], f: Repetition, kind: 'rewrite' | 'discuss'): PasteJob {
  const { places, chapters, numbers, about } = ai.duplicateContext(all, f)
  // The neighbours are enough for context, and keep the message short.
  const near = (c: Chapter) => new Set(places.filter((x) => x.chapter.id === c.id).flatMap((x) => [-3, -2, -1, 0, 1, 2, 3].map((d) => x.paragraph.number + d)))
  const text = chapters.map((c, i) => ai.chapterText(c, numbers[i]!, near(c), true)).join('\n\n')
  const start = `${ai.persona(book)}\n\n<manuscript>\n${text}\n</manuscript>\n\n`
  const task =
    kind === 'rewrite'
      ? `${ai.rewriteTask(about, f.turns ?? [])}\n\n${PLACED_LAYOUT}`
      : `${ai.discussGuide(about)} Begin with your own view in a few sentences, then ask me what I think.\n\nOnly when I write "write it up", stop talking and do this instead: ${ai.rewriteTask('settle it the way we agreed.', [])}\n\n${PLACED_LAYOUT}`
  return { ...job(kind, null, [start + task]), findingId: f.id, order: all.map((c) => c.id) }
}

export function opinionJob(book: Book, all: Chapter[]): PasteJob {
  if (total(all) <= PASTE_LIMIT) return job('opinion', null, [compose(book, all, all.map((_, i) => i + 1), ai.OPINION_TASK, OPINION_LAYOUT)])
  checkRounds(all)
  const prompts = parts(all).map((part) => `${ai.persona(book)}\n\n${partText(part, all)}\n\n${ai.READER_TASK}\n\nReply with the notes in one code block and nothing else, so they can be copied with one tap.`)
  return { ...job('opinion', null, [...prompts, '']), readerNotes: [], order: all.map((c) => c.id) }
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
  const any = labels.join('|')
  const start = new RegExp(`^[\\s>*#\\d.)•-]*(${any})\\**\\s*\\d*\\**\\s*(?::\\**\\s*(.*))?$`, 'i')
  // Copying can lose line breaks, so that one line runs into the next.
  if (labels.length === 1 || answer.split('\n').length < 3) {
    answer = answer.replace(new RegExp(`([\\p{L}\\p{N}.,;!?)\\]|])[ \\t]*(?=(?:${any})(?:\\s*\\d*\\s*:|\\s+(?:${any})\\b))`, 'gu'), '$1\n')
  }
  const out: Line[] = []
  for (const raw of answer.split('\n')) {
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

/** The answer is there, but not laid out in a way the app can read. The chat app can put that right. */
export class LayoutError extends FriendlyError {
  /** `detail` is for whoever has to work out what went wrong. */
  constructor(message: string, readonly detail = '') {
    super(message)
  }
}

const WRONG = 'That does not look like the answer. In the chat, wait until it has finished writing, then tap Copy under the answer and come back.'

/** Not a mistake worth an error: the answer is safe, and the next message is waiting. */
export class AlreadyAdded extends FriendlyError {
  /** `read` holds anything new the answer said about other parts of the book. */
  constructor(readonly read?: Record<string, string[]>) {
    super('That answer is already saved.')
  }
}
const OTHER = 'This looks like the answer to a different message. Tap “Copy and open” again, send the new message in the chat, and copy the answer to that one.'

/**
 * Safari takes copied text that opens with a word and a colon, such as "POINT: 1:1", for a web
 * address, and hands it over as `point:%201%3A1...` on one line. This turns it back into text.
 */
function fromAddress(s: string) {
  const m = /^([a-z][a-z\d+.-]*):(\S*%(?:20|0A)\S*)$/i.exec(s.trim())
  if (!m) return s
  const rest = m[2]!.replace(/(?:%[\da-f]{2})+/gi, (codes) => {
    try {
      return decodeURIComponent(codes)
    } catch {
      return codes
    }
  })
  const word = m[1]!
  // The first word also loses its capitals.
  return `${/^(point|match|overall|overview|edit)$/i.test(word) ? word.toUpperCase() : word[0]!.toUpperCase() + word.slice(1)}:${rest}`
}

/** Copying between apps can swap line endings and dividers for look-alikes, or add characters nobody can see. */
const tidy = (s: string) =>
  fromAddress(s)
    .replace(/\r\n?|[\u0085\u2028\u2029\v\f]/g, '\n')
    .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad]/g, '')
    .replace(/[\uff5c\u2223\u2502\u01c0\u00a6]/g, '|')
    .replace(/[\uff1a\u2236\ua789\u02d0\ufe55\u0589]/g, ':')
    .replace(/[\u0660-\u0669\uff10-\uff19]/g, (d) => String(d.charCodeAt(0) & 15))
    .trim()

/** Catches the usual slips before anything is read from the answer. */
function check(answer: string, prompt: string) {
  const text = tidy(answer)
  if (!text) throw new FriendlyError('There is nothing to paste yet. In the chat, tap Copy under the answer, then come back.')
  if (text === prompt.trim() || text.includes(prompt.slice(0, 200)))
    throw new FriendlyError('That is the question, not the answer. In the chat, tap Copy under the answer, then come back.')
  return text
}

const KINDS = ai.Edits.shape.edits.element.shape.kind.options

function parseEdits(answer: string, prompt: string) {
  const text = check(answer, prompt)
  const found = groups(lines(text, ['EDIT', 'PARAGRAPH', 'ORIGINAL', 'REPLACEMENT', 'KIND', 'WHY']), 'EDIT')
  if (!found.length) {
    if (/no changes/i.test(text)) return []
    throw new LayoutError(WRONG)
  }
  return found.flatMap((g) => {
    const replacement = unquote(value(g, 'REPLACEMENT'))
    const kind = value(g, 'KIND').toLowerCase()
    // A missing replacement is a cut-off answer, not a request to delete.
    if (!value(g, 'ORIGINAL') || !replacement) return []
    return [
      {
        where: (value(g, 'PARAGRAPH').match(/\d+/g) ?? []).map(Number),
        original: unquote(value(g, 'ORIGINAL')),
        replacement: /^\(?delete\)?\.?$/i.test(replacement) ? '' : replacement,
        kind: KINDS.find((k) => kind.startsWith(k)) ?? ('clarity' as const),
        why: value(g, 'WHY'),
      },
    ]
  })
}

export const readEdits = (answer: string, prompt: string, chapter: Chapter, source: EditSource) =>
  ai.toSuggestions(chapter, source, parseEdits(answer, prompt).map(({ where, ...e }) => ({ ...e, paragraph: where.at(-1) ?? 0 })))

export function readDuplicateEdits(answer: string, j: PasteJob, all: Chapter[], f: Repetition) {
  const edits = parseEdits(answer, j.prompts[0]!).map(({ where, ...e }) => ({
    ...e,
    // Chapters may have moved since the message was written.
    chapter: all.findIndex((c) => c.id === j.order![(where[0] ?? 0) - 1]) + 1,
    paragraph: where[1] ?? 0,
  }))
  return ai.toPlaced(all, f, edits)
}

/** Goes by the quoted words if the numbers beside them are missing or wrong, and the other way round. */
function findQuote(all: (Chapter | undefined)[], chapter: number, paragraph: number, quote: string) {
  const within = (c?: Chapter) => !!c && !!quote && !!locate(toNode(c.doc), quote, paragraph)
  if (within(all[chapter - 1])) return { chapter, paragraph, quote }
  const other = all.findIndex(within)
  if (other >= 0) return { chapter: other + 1, paragraph, quote }
  const text = all[chapter - 1] && docParagraphs(all[chapter - 1]!.doc)[paragraph - 1]?.text
  return { chapter, paragraph, quote: text ? opening(text) : quote }
}

export function readRepeats(answer: string, prompt: string, all: (Chapter | undefined)[], only: Chapter | null) {
  const found = lines(check(answer, prompt), ['OVERALL', 'REPEAT', 'THEME', 'EXPLANATION', 'ADVICE', 'IMPORTANCE', 'PLACE'])
  if (!value(found, 'OVERALL')) throw new LayoutError(WRONG)
  const findings = groups(found, 'REPEAT').map((g) => ({
    theme: value(g, 'THEME'),
    explanation: value(g, 'EXPLANATION'),
    advice: value(g, 'ADVICE'),
    importance: (['high', 'medium', 'low'] as const).find((i) => value(g, 'IMPORTANCE').toLowerCase().includes(i)) ?? ('medium' as const),
    passages: g
      .filter((l) => l[0] === 'PLACE')
      .map((l) => {
        const [where = '', quote = '', note = ''] = cells(l[1])
        const [chapter = 0, paragraph = 0] = (where.match(/\d+/g) ?? []).map(Number)
        return { ...findQuote(all, chapter, paragraph, unquote(quote)), note }
      }),
  }))
  const report = ai.toRepetition({ overall: value(found, 'OVERALL'), findings }, all, only)
  // Something was found, but not one place can be traced back to the book.
  if (findings.length && !report.findings.length) throw new LayoutError(WRONG)
  return report
}

export function readOpinion(answer: string, prompt: string, all: (Chapter | undefined)[]) {
  const found = lines(check(answer, prompt), ['OVERVIEW', 'STRENGTH', 'PRIORITY', 'CHAPTER'])
  if (!value(found, 'OVERVIEW')) throw new LayoutError(WRONG)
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

export function readInstructions(answer: string, prompt: string) {
  const text = check(answer, prompt)
    .replace(/^\s*```.*$/gm, '')
    .trim()
  if (/nothing remembered/i.test(text) && countWords(text) < 40)
    throw new FriendlyError('It does not remember anything about your writing. Check that Memory is on in its settings, or write a few instructions yourself.')
  return text
}
