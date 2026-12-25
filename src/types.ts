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
  /** Set when this change was suggested to settle a duplicate. */
  findingId?: string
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

export interface Turn {
  role: 'user' | 'assistant'
  text: string
}

/** Paragraphs that say much the same thing. */
export interface Repetition {
  id: string
  theme: string
  explanation: string
  advice: string
  importance: 'high' | 'medium' | 'low'
  passages: Passage[]
  /** What the author decided. Not set until they do. */
  status?: 'kept' | 'fixed'
  /** What the author and the AI have said about it. */
  turns?: Turn[]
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
  kind: EditSource | 'repeats' | 'opinion' | 'instructions' | 'direction' | 'rewrite' | 'discuss'
  /** null means the whole book. */
  chapterId: string | null
  prompts: string[]
  /** Which prompt is waiting for an answer. */
  at: number
  /** The current prompt has been copied. */
  copied: boolean
  /** The chat app has been asked to correct the layout of its answer. */
  asked?: boolean
  found: number
  findingId?: string
  /** Main points gathered so far, when a long book is compared in rounds. */
  points?: { gist: string; passages: Passage[] }[]
  /** Which step a long book is at: reading parts, comparing what they say, or checking likely matches in full. */
  round?: 'read' | 'compare' | 'check'
  /** More likely duplicates turned up than one message can hold. */
  more?: boolean
  /** The editor's notes on each part read so far, for an opinion on a long book. */
  readerNotes?: string[]
  /** Chapter ids in the order they were numbered when the messages were written. */
  order?: string[]
  startedAt: number
}

export interface Book {
  id: string
  title: string
  author: string
  /** The editorial direction: the author's standing instructions, sent with every AI request. */
  notes: string
  /** A new version of the direction from the AI, waiting for the author to accept it. */
  suggestedNotes?: string
  chapterIds: string[]
  createdAt: number
  updatedAt: number
  repetition?: RepetitionReport
  /** What each paragraph says, by a fingerprint of its words, so a free account only reads new or changed ones again. */
  read?: Record<string, string[]>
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
