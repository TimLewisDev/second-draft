import type { JSONContent } from '@tiptap/core'

export type Doc = JSONContent

export type EditSource = 'grammar' | 'improve' | 'request'

export interface Suggestion {
  id: string
  source: EditSource
  /** Number of the paragraph when Claude read it. Only a hint: text can move afterwards. */
  paragraph: number
  original: string
  replacement: string
  kind: string
  why: string
  status: 'pending' | 'accepted' | 'skipped'
}

export interface Chapter {
  id: string
  bookId: string
  title: string
  doc: Doc
  updatedAt: number
  suggestions: Suggestion[]
}

export interface Passage {
  chapterId: string
  paragraph: number
  quote: string
  note: string
}

export interface Repetition {
  id: string
  theme: string
  explanation: string
  advice: string
  importance: 'high' | 'medium' | 'low'
  passages: Passage[]
  done?: boolean
}

export interface RepetitionReport {
  at: number
  /** null means the whole book. */
  chapterId: string | null
  overall: string
  findings: Repetition[]
}

export interface OpinionReport {
  at: number
  overview: string
  strengths: string[]
  priorities: { title: string; detail: string; chapterIds: string[] }[]
  chapters: { chapterId: string; summary: string; note: string }[]
}

/** Work handed to a chat app by copy and paste. Saved with the book, so it survives the iPad closing this app. */
export interface PasteJob {
  kind: EditSource | 'repeats' | 'opinion' | 'notes'
  /** null means the whole book. */
  chapterId: string | null
  prompts: string[]
  /** Which prompt is waiting for an answer. */
  at: number
  /** The current prompt has been copied. */
  copied: boolean
  found: number
  startedAt: number
}

export interface Book {
  id: string
  title: string
  author: string
  /** What the author wants the AI editor to know: audience, tone, things to leave alone. */
  notes: string
  chapterIds: string[]
  createdAt: number
  updatedAt: number
  repetition?: RepetitionReport
  opinion?: OpinionReport
  paste?: PasteJob
}

export interface Snapshot {
  id: string
  bookId: string
  chapterId: string
  at: number
  reason: string
  title: string
  doc: Doc
}

export type ModelChoice = 'best' | 'economy'

export type ChatApp = 'chatgpt' | 'claude'

export interface Settings {
  /** How the author reaches an AI: their own Claude key, or copy and paste. null until they choose. */
  way: 'key' | 'paste' | null
  chatApp: ChatApp
  apiKey: string
  model: ModelChoice
  textSize: number
}
