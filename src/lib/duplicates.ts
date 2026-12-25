import { EditorState } from '@tiptap/pm/state'
import type { Chapter, Doc, Passage, Repetition, RepetitionReport } from '../types'
import { toNode } from './schema'
import { docParagraphs, locate, type Paragraph, replaceText } from './text'

export const isOpen = (f: Repetition) => !f.status

/** The paragraph a passage points to as it reads now, or null if it was removed or rewritten. */
export function live(chapters: Chapter[], p: Passage): { chapter: Chapter; paragraph: Paragraph } | null {
  const chapter = chapters.find((c) => c.id === p.chapterId)
  const place = chapter && locate(toNode(chapter.doc), p.quote, p.paragraph)
  return place ? { chapter, paragraph: place.paragraph } : null
}

export function removeParagraphs(doc: Doc, numbers: number[]): Doc {
  const { tr } = EditorState.create({ doc: toNode(doc) })
  const all = docParagraphs(doc)
  for (const n of [...numbers].sort((a, b) => b - a)) {
    const paragraph = all[n - 1]
    if (paragraph?.text) replaceText(tr, { from: paragraph.start, to: paragraph.start + paragraph.text.length, paragraph }, '')
  }
  return tr.doc.toJSON() as Doc
}

/** After a second look, does not ask again about paragraphs the author already chose to keep. */
export function rememberKept(report: RepetitionReport, before: RepetitionReport | undefined, chapters: Chapter[]): RepetitionReport {
  const keys = (f: Repetition) =>
    f.passages.flatMap((p) => {
      const l = live(chapters, p)
      return l ? [`${l.chapter.id}:${l.paragraph.number}`] : []
    })
  const kept = (before?.findings ?? []).filter((f) => f.status === 'kept').map((f) => new Set(keys(f)))
  return {
    ...report,
    findings: report.findings.map((f) => (kept.some((k) => keys(f).every((x) => k.has(x))) ? { ...f, status: 'kept' as const } : f)),
  }
}
