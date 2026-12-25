import type { Doc } from '../types'
import { emptyDoc } from './schema'

export interface Draft {
  title: string
  content: Doc[]
}

const NUMBER =
  '(?:\\d{1,3}|[ivxlc]{1,7}|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?|the (?:first|second|third|fourth|fifth|last))'
const NUMBERED = new RegExp(`^(?:chapter|part|book)\\s+${NUMBER}(?=$|[\\s.:,\\u2013\\u2014-])`, 'i')
const NAMED =
  /^(?:prologue|epilogue|introduction|preface|foreword|afterword|acknowledge?ments|dedication|interlude|conclusion|postscript|about the author|author[’']s note|appendix(?: [a-z\d])?)\s*(?:$|[:.\u2013\u2014-].*$)/i
const CONTENTS_LINE = /(?:\t|\.{3,}|…|\s{3,})\s*\d+\s*$/

export const plain = (node: Doc): string =>
  node.type === 'hardBreak' ? ' ' : (node.text ?? (node.content ?? []).map(plain).join(''))

const isBold = (node: Doc) => {
  const parts = (node.content ?? []).filter((n) => n.text?.trim())
  return parts.length > 0 && parts.every((n) => n.marks?.some((m) => m.type === 'bold'))
}

function looksLikeChapter(node: Doc) {
  if (node.type !== 'paragraph' && node.type !== 'heading') return false
  const text = plain(node).trim()
  if (!text || text.length > 90 || CONTENTS_LINE.test(text)) return false
  if (NAMED.test(text)) return true
  if (!NUMBERED.test(text)) return false
  // "Chapter two was hard to write, he said." is a sentence, not a title.
  if (node.type === 'heading' || isBold(node)) return true
  const rest = text.replace(NUMBERED, '').trim()
  return !rest || /^[.:\u2013\u2014-]/.test(rest) || !/[.!?,;]["”’']?$/.test(text)
}

const hasText = (nodes: Doc[]) => nodes.some((n) => plain(n).trim())

/** Splits a manuscript at its chapter titles, whether or not they use heading styles. */
export function splitIntoChapters(nodes: Doc[]): Draft[] {
  const level = (n: Doc) => (n.type === 'heading' && plain(n).trim() ? ((n.attrs?.level as number) ?? 1) : 0)
  let starts = nodes.flatMap((n, i) => (looksLikeChapter(n) ? [i] : []))

  // A typed contents page is a run of chapter titles with nothing between them.
  starts = starts.filter((_, i) => {
    const empty = (k: number) =>
      k >= 0 && k + 1 < starts.length && !hasText(nodes.slice(starts[k]! + 1, starts[k + 1]!))
    const run = (empty(i) && empty(i + 1) && empty(i + 2)) || (empty(i - 1) && empty(i) && empty(i + 1)) || (empty(i - 2) && empty(i - 1) && empty(i))
    return !run || !empty(i)
  })

  if (starts.length >= 2) {
    // Unnumbered titles in the same heading style are chapters too.
    const levels = starts.map((i) => level(nodes[i]!)).filter(Boolean)
    if (levels.length >= starts.length / 2) {
      const deepest = Math.max(...levels)
      const first = starts[0]!
      starts = nodes.flatMap((n, i) => (starts.includes(i) || (i > first && level(n) > 0 && level(n) <= deepest) ? [i] : []))
    }
  } else {
    for (const l of [1, 2, 3]) {
      const heads = nodes.flatMap((n, i) => (level(n) === l ? [i] : []))
      if (heads.length >= 2) {
        starts = [...new Set([...starts, ...heads])].sort((a, b) => a - b)
        break
      }
    }
  }

  const drafts: Draft[] = []
  const front = nodes.slice(0, starts[0] ?? nodes.length)
  if (hasText(front)) drafts.push({ title: starts.length ? 'Opening pages' : 'Chapter 1', content: front })

  starts.forEach((start, i) => {
    let title = plain(nodes[start]!).trim()
    let from = start + 1
    const next = nodes[from]
    // "Chapter 1" with its name on the next line.
    if (next && from < (starts[i + 1] ?? nodes.length) && NUMBERED.test(title) && !title.replace(NUMBERED, '').trim()) {
      const name = plain(next).trim()
      if (name && name.length < 80 && (next.type === 'heading' || isBold(next))) {
        title = `${title}: ${name}`
        from++
      }
    }
    drafts.push({ title, content: nodes.slice(from, starts[i + 1] ?? nodes.length) })
  })
  return drafts.map((d) => ({ ...d, content: trimBlank(d.content) }))
}

function trimBlank(nodes: Doc[]) {
  const blank = (n?: Doc) => n?.type === 'paragraph' && !plain(n).trim()
  let a = 0
  let b = nodes.length
  while (a < b && blank(nodes[a])) a++
  while (b > a && blank(nodes[b - 1])) b--
  return nodes.slice(a, b)
}

export const draftDoc = (d: Draft): Doc => (d.content.length ? { type: 'doc', content: d.content } : emptyDoc())
