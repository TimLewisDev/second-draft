import type { Node } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { diffWordsWithSpace } from 'diff'
import type { Doc } from '../types'
import { toNode } from './schema'

export interface Paragraph {
  /** 1-based position among the chapter's paragraphs, counting blank ones. */
  number: number
  /** Editor position of the first character. */
  start: number
  text: string
}

/** Lists every paragraph. One character of `text` is always one editor position. */
export function paragraphs(doc: Node): Paragraph[] {
  const out: Paragraph[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    const text = node.textBetween(0, node.content.size, '', () => '\n')
    out.push({ number: out.length + 1, start: pos + 1, text })
    return false
  })
  return out
}

export const docParagraphs = (doc: Doc) => paragraphs(toNode(doc))

export const countWords = (text: string) => text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0

export const docWords = (doc: Doc) => docParagraphs(doc).reduce((n, p) => n + countWords(p.text), 0)

/** Makes quotes, dashes and spaces comparable without changing the length. */
const normalize = (s: string) =>
  s
    .replace(/[\u2018\u2019\u201b]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u00a0\u202f\u2028\u2029\u0085\n\r\v\t]/g, ' ')
    .replace(/[\u2010\u2011]/g, '-')

function occurrences(haystack: string, needle: string) {
  const found: number[] = []
  for (let i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + 1)) found.push(i)
  return found
}

export interface Place {
  from: number
  to: number
  paragraph: Paragraph
}

/**
 * Finds quoted text in the current chapter. Returns null when it is missing or when it
 * appears more than once with no way to tell which was meant, so nothing is changed by guess.
 */
export function locate(doc: Node, quote: string, hint: number): Place | null {
  const needle = normalize(quote).trim()
  if (!needle) return null
  const all = paragraphs(doc)
  const place = (p: Paragraph, at: number): Place => ({
    from: p.start + at,
    to: p.start + at + needle.length,
    paragraph: p,
  })
  const hinted = all[hint - 1]
  if (hinted) {
    const hits = occurrences(normalize(hinted.text), needle)
    if (hits.length === 1) return place(hinted, hits[0]!)
    if (hits.length > 1) return null
  }
  const hits = all.flatMap((p) => occurrences(normalize(p.text), needle).map((at) => place(p, at)))
  return hits.length === 1 ? hits[0]! : null
}

/** Uses the author's curly quotes when the surrounding text does. */
export function matchQuoteStyle(replacement: string, context: string) {
  if (!/[\u2018\u2019\u201c\u201d]/.test(context)) return replacement
  return replacement
    .replace(/(^|[\s([{\u2014\u2013-])"/g, '$1\u201c')
    .replace(/"/g, '\u201d')
    .replace(/(^|[\s([{\u2014\u2013\u201c-])'(?=\S)/g, '$1\u2018')
    .replace(/'/g, '\u2019')
}

export const wordDiff = (before: string, after: string) => diffWordsWithSpace(before, after)

/** Changes only the words that differ, so italics and bold around them survive. */
export function replaceText(tr: Transaction, place: Place, replacement: string): Transaction {
  const p = place.paragraph
  const before = p.text.slice(place.from - p.start, place.to - p.start)
  const after = matchQuoteStyle(replacement.replace(/\s*\n\s*/g, ' ').trim(), p.text)

  if (!after && before.trim() === p.text.trim()) {
    const $pos = tr.doc.resolve(place.from)
    if ($pos.parent.isTextblock && $pos.node($pos.depth - 1).childCount > 1) {
      return tr.delete($pos.before(), $pos.after())
    }
  }

  const changes = wordDiff(before, after)
  const hunks: { from: number; to: number; text: string }[] = []
  let at = place.from
  for (const c of changes) {
    if (!c.added && !c.removed) {
      at += c.value.length
      continue
    }
    const last = hunks.at(-1)
    const hunk = last && last.to === at ? last : { from: at, to: at, text: '' }
    if (hunk !== last) hunks.push(hunk)
    if (c.removed) {
      at += c.value.length
      hunk.to = at
    } else {
      hunk.text += c.value
    }
  }
  for (const h of hunks.reverse()) {
    if (h.text) tr.insertText(h.text, h.from, h.to)
    else tr.delete(h.from, h.to)
  }
  return tr
}
