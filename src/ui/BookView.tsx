import type { Editor as TiptapEditor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { TextSelection } from '@tiptap/pm/state'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as ai from '../lib/ai'
import { addSnapshot, listSnapshots, newId, saveBook, saveChapter, saveSettings } from '../lib/db'
import { backupFile, shareFile, wordFile } from '../lib/exporter'
import { FriendlyError, importFiles, type ImportResult } from '../lib/importer'
import * as paste from '../lib/paste'
import { toNode } from '../lib/schema'
import { docParagraphs, docWords, locate, paragraphs, replaceText } from '../lib/text'
import type { Book, Chapter, Doc, Passage, PasteJob, Settings, Snapshot, Suggestion } from '../types'
import { Confirm, Dialog, Icon, plural, when } from './common'
import { Editor, type Selected } from './Editor'
import { highlightKey, type Mark } from './highlights'
import { ImportReview } from './ImportReview'
import { type Page, Panel, type RunState } from './Panel'
import { PasteDialog } from './PasteDialog'
import { isReady, SettingsDialog } from './Settings'

interface Props {
  book: Book
  chapters: Chapter[]
  settings: Settings
  onSettings: (s: Settings) => void
  onExit: () => void
}

interface Jump {
  chapterId: string
  paragraph: number
  quote: string
  id?: string
}

interface Toast {
  text: string
  undo?: () => void
}

const WISHES = ['Fix any mistakes', 'Make it clearer', 'Make it shorter', 'Make it flow better', 'Make it warmer']

export function BookView(props: Props) {
  const { settings, onSettings } = props
  const [book, setBook] = useState(props.book)
  const [chapters, setChapters] = useState(props.chapters)
  const [currentId, setCurrentId] = useState(props.chapters[0]!.id)
  const [editing, setEditing] = useState(false)
  const [side, setSide] = useState(() => matchMedia('(min-width: 1000px)').matches)
  const [panel, setPanel] = useState(() => matchMedia('(min-width: 1000px)').matches)
  const [page, setPage] = useState<Page>('home')
  const [run, setRun] = useState<RunState | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [turns, setTurns] = useState<ai.Turn[]>([])
  const [selected, setSelected] = useState<Selected | null>(null)
  const [wishing, setWishing] = useState<Selected | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [spot, setSpot] = useState<Jump | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const [dialog, setDialog] = useState<'settings' | 'share' | 'about' | 'history' | 'delete' | null>(null)
  const [adding, setAdding] = useState<ImportResult | null>(null)
  const [pasting, setPasting] = useState(!!props.book.paste)
  const [revision, setRevision] = useState(0)
  const [editor, setEditor] = useState<TiptapEditor | null>(null)

  const bookRef = useRef(book)
  const chaptersRef = useRef(chapters)
  const editorRef = useRef<TiptapEditor | null>(null)
  const jump = useRef<Jump | null>(null)
  const abort = useRef<AbortController | null>(null)
  const unsaved = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const touched = useRef(new Set<string>())
  const fileInput = useRef<HTMLInputElement>(null)
  const pageArea = useRef<HTMLDivElement>(null)

  const index = Math.max(0, chapters.findIndex((c) => c.id === currentId))
  const chapter = chapters[index]!

  // --- Saving ---------------------------------------------------------------

  const failed = useCallback(() => setError('This change could not be saved. The device may be out of space. Make a backup now.'), [])

  const write = useCallback(
    (id: string) => {
      clearTimeout(unsaved.current.get(id))
      unsaved.current.delete(id)
      const c = chaptersRef.current.find((x) => x.id === id)
      if (!c) return
      saveChapter(c).catch(failed)
      bookRef.current = { ...bookRef.current, updatedAt: Date.now() }
      saveBook(bookRef.current).catch(failed)
    },
    [failed],
  )

  const updateBook = useCallback(
    (patch: Partial<Book>) => {
      bookRef.current = { ...bookRef.current, ...patch, updatedAt: Date.now() }
      setBook(bookRef.current)
      saveBook(bookRef.current).catch(failed)
    },
    [failed],
  )

  /** Every chapter change goes through here, so late results never overwrite newer typing. */
  const updateChapter = useCallback(
    (id: string, change: (c: Chapter) => Partial<Chapter>, soon = false) => {
      chaptersRef.current = chaptersRef.current.map((c) => (c.id === id ? { ...c, ...change(c), updatedAt: Date.now() } : c))
      setChapters(chaptersRef.current)
      if (!soon) return write(id)
      clearTimeout(unsaved.current.get(id))
      unsaved.current.set(id, setTimeout(() => write(id), 500))
    },
    [write],
  )

  const setOrder = (next: Chapter[]) => {
    chaptersRef.current = next
    setChapters(next)
    updateBook({ chapterIds: next.map((c) => c.id) })
  }

  useEffect(() => {
    const flush = () => {
      for (const id of [...unsaved.current.keys()]) write(id)
    }
    const hidden = () => document.visibilityState === 'hidden' && flush()
    document.addEventListener('visibilitychange', hidden)
    addEventListener('pagehide', flush)
    return () => {
      flush()
      document.removeEventListener('visibilitychange', hidden)
      removeEventListener('pagehide', flush)
      abort.current?.abort()
    }
  }, [write])

  const onDoc = (doc: Doc) => {
    const c = chaptersRef.current.find((x) => x.id === currentId)
    // Keep one copy from before today's first change to each chapter.
    if (c && !touched.current.has(c.id)) {
      touched.current.add(c.id)
      addSnapshot(c, 'Before you started editing').catch(failed)
    }
    updateChapter(currentId, () => ({ doc }), true)
  }

  const say = (text: string, undo?: () => void) => setToast({ text, undo })
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 8000)
    return () => clearTimeout(t)
  }, [toast])

  // --- Moving around ----------------------------------------------------------

  const land = useCallback(() => {
    const e = editorRef.current
    const j = jump.current
    if (!e || e.isDestroyed || !j) return
    jump.current = null
    const place = j.quote ? locate(e.state.doc, j.quote, j.paragraph) : null
    const start = place?.from ?? paragraphs(e.state.doc)[j.paragraph - 1]?.start
    if (start === undefined) return
    setSpot(j)
    requestAnimationFrame(() => {
      if (e.isDestroyed) return
      const { node } = e.view.domAtPos(start)
      ;(node instanceof Element ? node : node.parentElement)?.scrollIntoView({ block: 'center' })
    })
  }, [])

  const openChapter = useCallback((id: string) => {
    setCurrentId(id)
    setSelected(null)
    setActiveId(null)
    setSpot(null)
    if (!matchMedia('(min-width: 1000px)').matches) setSide(false)
    if (!jump.current) pageArea.current?.scrollTo(0, 0)
  }, [])

  const goTo = (j: Jump) => {
    jump.current = j
    if (!matchMedia('(min-width: 760px)').matches) setPanel(false)
    if (j.chapterId !== currentId) openChapter(j.chapterId)
    else land()
  }

  const ready = useCallback(
    (e: TiptapEditor | null) => {
      editorRef.current = e
      setEditor(e)
      if (e) land()
    },
    [land],
  )

  // --- Suggestions ------------------------------------------------------------

  const pending = useMemo(() => chapter.suggestions.filter((s) => s.status === 'pending'), [chapter.suggestions])
  const places = useMemo(() => {
    const doc = toNode(chapter.doc)
    return new Map(pending.flatMap((s) => {
      const place = locate(doc, s.original, s.paragraph)
      return place ? [[s.id, place] as const] : []
    }))
  }, [pending, chapter.doc])

  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const doc = editor.state.doc
    const marks: Mark[] = pending.flatMap((s) => {
      const p = locate(doc, s.original, s.paragraph)
      return p ? [{ id: s.id, from: p.from, to: p.to, active: s.id === activeId }] : []
    })
    if (spot && spot.chapterId === currentId && !spot.id) {
      const p = spot.quote ? locate(doc, spot.quote, spot.paragraph) : null
      const whole = paragraphs(doc)[spot.paragraph - 1]
      if (p) marks.push({ id: '', from: p.from, to: p.to, active: true })
      else if (whole?.text) marks.push({ id: '', from: whole.start, to: whole.start + whole.text.length, active: true })
    }
    editor.view.dispatch(editor.state.tr.setMeta(highlightKey, marks).setMeta('addToHistory', false))
  }, [editor, pending, activeId, spot, currentId])

  const setStatus = (ids: string[], status: Suggestion['status']) =>
    updateChapter(currentId, (c) => ({ suggestions: c.suggestions.map((s) => (ids.includes(s.id) ? { ...s, status } : s)) }))

  /** Applies edits as a single step that Undo reverses together. */
  const apply = (list: Suggestion[]) => {
    const e = editorRef.current
    if (!e) return []
    let tr = closeHistory(e.state.tr)
    const done: string[] = []
    for (const s of list) {
      const place = locate(tr.doc, s.original, s.paragraph)
      if (!place) continue
      const before = paragraphs(tr.doc).length
      tr = replaceText(tr, place, s.replacement)
      // A whole paragraph was removed, so the numbers after it have shifted.
      if (paragraphs(tr.doc).length < before) list = list.map((x) => (x.paragraph > s.paragraph ? { ...x, paragraph: x.paragraph - 1 } : x))
      done.push(s.id)
    }
    e.view.dispatch(tr)
    e.view.dispatch(closeHistory(e.state.tr))
    return done
  }

  const undoApply = (ids: string[], id: string, before: Doc) => () => {
    if (chaptersRef.current.find((c) => c.id === id)) {
      updateChapter(id, (c) => ({ doc: before, suggestions: c.suggestions.map((s) => (ids.includes(s.id) ? { ...s, status: 'pending' } : s)) }))
      setRevision((r) => r + 1)
    }
    setToast(null)
  }

  const decide = (s: Suggestion, status: 'accepted' | 'skipped') => {
    const rest = pending.filter((x) => x.id !== s.id && places.has(x.id))
    const next = rest.find((x) => x.paragraph >= s.paragraph) ?? rest[0]
    const before = chapter.doc
    if (status === 'accepted') {
      const done = apply([s])
      if (!done.length) return setError('Those words have changed, so this suggestion no longer fits.')
      say('Change made.', undoApply(done, currentId, before))
    }
    setStatus([s.id], status)
    if (next) show(next)
    else setActiveId(null)
  }

  const acceptAll = async () => {
    const before = chapter.doc
    await addSnapshot(chapter, 'Before accepting all corrections').catch(failed)
    const done = apply(pending.filter((s) => s.source === 'grammar'))
    setStatus(done, 'accepted')
    say(`${plural(done.length, 'change')} made.`, undoApply(done, currentId, before))
  }

  const show = (s: Suggestion) => {
    setActiveId(s.id)
    goTo({ chapterId: currentId, paragraph: s.paragraph, quote: s.original, id: s.id })
  }

  // --- Claude -----------------------------------------------------------------

  const work = async (task: RunState['task'], label: string, job: (r: ai.Run) => Promise<string>) => {
    if (abort.current) return
    const control = new AbortController()
    abort.current = control
    let cost = 0
    setError('')
    setNotice('')
    setRun({ task, label, cost })
    const spent = () => (cost ? ` This cost ${ai.formatCost(cost)}.` : '')
    try {
      const done = await job({ settings, signal: control.signal, onCost: (d) => (cost += d) })
      setNotice(done + spent())
    } catch (e) {
      if (e instanceof ai.Cancelled) setNotice(`Stopped.${spent()}`)
      else setError(ai.friendly(e).message)
    }
    abort.current = null
    setRun(null)
  }

  const addSuggestions = (id: string, found: Suggestion[]) =>
    updateChapter(id, (c) => {
      const same = (a: Suggestion, b: Suggestion) => a.original === b.original && a.replacement === b.replacement
      const fresh = found.filter((f) => !c.suggestions.some((s) => s.status !== 'accepted' && same(s, f)))
      return { suggestions: [...c.suggestions, ...fresh].sort((a, b) => a.paragraph - b.paragraph) }
    })

  /** Prepares the messages for a free account and opens the step-by-step guide. */
  const begin = (make: () => PasteJob) => {
    setError('')
    setNotice('')
    try {
      updateBook({ paste: make() })
      setPasting(true)
    } catch (e) {
      setError(ai.friendly(e).message)
    }
  }

  const takeAnswer = (text: string) => {
    const job = bookRef.current.paste!
    const prompt = job.prompts[job.at]!
    const all = chaptersRef.current
    const target = all.find((c) => c.id === job.chapterId) ?? null
    if (job.chapterId && !target) throw new FriendlyError('That chapter has since been deleted, so this answer no longer fits. Tap Cancel to clear it.')
    const finish = (message: string) => {
      setNotice(message)
      setPanel(true)
      setPasting(false)
      updateBook({ paste: undefined })
    }
    if (job.kind === 'notes') {
      const notes = paste.readNotes(text, prompt)
      updateBook({ notes: [bookRef.current.notes.trim(), notes].filter(Boolean).join('\n\n') })
      finish('Your notes are saved. Your editor will follow them from now on.')
      setDialog('about')
    } else if (job.kind === 'repeats') {
      const report = paste.readRepeats(text, prompt, all, target)
      updateBook({ repetition: report })
      setPage('repeats')
      finish(report.findings.length ? `Found ${plural(report.findings.length, 'repeated idea')}.` : 'No repeated ideas stood out.')
    } else if (job.kind === 'opinion') {
      updateBook({ opinion: paste.readOpinion(text, prompt, all) })
      setPage('opinion')
      finish('Your editor’s letter is ready.')
    } else {
      const found = paste.readEdits(text, prompt, target!, job.kind)
      const { kind } = job
      if (job.at === 0 && kind !== 'request') updateChapter(target!.id, (c) => ({ suggestions: c.suggestions.filter((s) => s.source !== kind || s.status === 'skipped') }))
      addSuggestions(target!.id, found)
      const total = job.found + found.length
      if (job.at + 1 < job.prompts.length) return updateBook({ paste: { ...job, at: job.at + 1, copied: false, found: total } })
      openChapter(target!.id)
      setPage('edits')
      finish(total ? `Your editor suggested ${plural(total, 'change')}.` : 'Your editor found nothing that needs changing.')
    }
  }

  const start = (task: ai.Task, whole: boolean) => {
    if (settings.way === 'paste') {
      const now = chaptersRef.current.find((c) => c.id === currentId)!
      const all = chaptersRef.current
      if (task === 'grammar' || task === 'improve') begin(() => paste.editJob(bookRef.current, all, now, task))
      if (task === 'repeats') begin(() => paste.repeatsJob(bookRef.current, all, whole ? null : now))
      if (task === 'opinion') begin(() => paste.opinionJob(bookRef.current, all))
      return
    }
    if (task === 'grammar' || task === 'improve') {
      const list = (whole ? chaptersRef.current : [chapter]).filter((c) => docWords(c.doc))
      setPage('edits')
      return void work(task, 'Claude is reading…', async (r) => {
        let found = 0
        for (const [i, c] of list.entries()) {
          const name = list.length > 1 ? `${c.title} (${i + 1} of ${list.length})` : c.title
          setRun((x) => x && { ...x, label: `Reading ${name}…` })
          // Read the newest text, since the author may have kept writing.
          const now = chaptersRef.current.find((x) => x.id === c.id)
          if (!now) continue
          updateChapter(c.id, (x) => ({ suggestions: x.suggestions.filter((s) => s.source !== task || s.status === 'skipped') }))
          await ai.suggestEdits(r, bookRef.current, now, chaptersRef.current.indexOf(now) + 1, task, (part, done, total) => {
            found += part.length
            addSuggestions(c.id, part)
            if (total > 1) setRun((x) => x && { ...x, label: `Reading ${name}, ${Math.round((done / total) * 100)}% done…` })
          })
        }
        return found ? `Claude suggested ${plural(found, 'change')}.` : 'Claude found nothing that needs changing.'
      })
    }
    if (task === 'repeats') {
      return void work(task, 'Looking for repeated ideas. This can take a few minutes…', async (r) => {
        const report = await ai.findRepeats(r, bookRef.current, chaptersRef.current, whole ? null : chaptersRef.current.find((c) => c.id === currentId)!)
        updateBook({ repetition: report })
        return report.findings.length ? `Found ${plural(report.findings.length, 'repeated idea')}.` : 'No repeated ideas stood out.'
      })
    }
    if (task === 'opinion') {
      return void work(task, 'Reading your whole book. This can take a few minutes…', async (r) => {
        updateBook({ opinion: await ai.getOpinion(r, bookRef.current, chaptersRef.current) })
        return 'Your editor’s letter is ready.'
      })
    }
  }

  const ask = (text: string, whole: boolean) => {
    const history: ai.Turn[] = [...turns, { role: 'user', text }]
    setTurns([...history, { role: 'assistant', text: '' }])
    void work('ask', 'Claude is thinking…', async (r) => {
      let answered = false
      try {
        const only = whole ? null : chaptersRef.current.find((c) => c.id === currentId)!
        await ai.chat(r, bookRef.current, chaptersRef.current, only, history, (t) => setTurns([...history, { role: 'assistant', text: t }]))
        answered = true
      } finally {
        // An unfinished exchange would confuse the next question.
        if (!answered) setTurns(turns)
      }
      return 'Answered.'
    })
  }

  const request = (id: string, numbers: number[], passage: string, wish: string) => {
    if (settings.way === 'paste') {
      const c = chaptersRef.current.find((x) => x.id === id)!
      return begin(() => paste.requestJob(bookRef.current, chaptersRef.current, c, numbers, passage, wish))
    }
    setPanel(true)
    setPage('edits')
    void work('request', 'Claude is working on it…', async (r) => {
      const c = chaptersRef.current.find((x) => x.id === id)!
      const found = await ai.requestEdits(r, bookRef.current, c, chaptersRef.current.indexOf(c) + 1, numbers, passage, wish)
      addSuggestions(id, found)
      if (found[0]) setActiveId(found[0].id)
      return found.length ? `Claude suggested ${plural(found.length, 'change')}.` : 'Claude had no change to suggest for that.'
    })
  }

  const wish = (sel: Selected, text: string) => {
    setWishing(null)
    request(currentId, sel.paragraphs, sel.text, text)
  }

  const fixPassage = (p: Passage, advice: string) => {
    const c = chaptersRef.current.find((x) => x.id === p.chapterId)
    if (!c) return
    const place = locate(toNode(c.doc), p.quote, p.paragraph)
    if (!place) return setError('Those words have changed since Claude read them. Look for repeats again.')
    goTo({ chapterId: p.chapterId, paragraph: place.paragraph.number, quote: p.quote })
    request(p.chapterId, [place.paragraph.number], place.paragraph.text, `This passage repeats an idea found elsewhere in the book. ${advice} Reduce the repetition here.`)
  }

  // --- Chapters ----------------------------------------------------------------

  const blankChapter = (title: string, doc: Doc): Chapter => ({ id: newId(), bookId: book.id, title, doc, updatedAt: Date.now(), suggestions: [] })

  const insert = async (added: Chapter[], at: number) => {
    await Promise.all(added.map(saveChapter))
    setOrder([...chaptersRef.current.slice(0, at), ...added, ...chaptersRef.current.slice(at)])
    openChapter(added[0]!.id)
  }

  const move = (by: number) => {
    const next = [...chapters]
    next.splice(index, 1)
    next.splice(index + by, 0, chapter)
    setOrder(next)
  }

  const split = async () => {
    const e = editorRef.current
    if (!e) return
    const at = e.state.selection.$from.index(0)
    const content = (e.getJSON() as Doc).content ?? []
    if (at === 0) return say('Tap in the paragraph where the new chapter should begin, then try again.')
    await addSnapshot(chapter, 'Before splitting the chapter').catch(failed)
    const first = content[at]!
    const isTitle = first.type === 'heading'
    const title = isTitle ? docParagraphs({ type: 'doc', content: [first] })[0]!.text.trim() : ''
    const rest = content.slice(isTitle ? at + 1 : at)
    const added = blankChapter(title || 'New chapter', { type: 'doc', content: rest.length ? rest : [{ type: 'paragraph' }] })
    await saveChapter(added)
    updateChapter(chapter.id, () => ({ doc: { type: 'doc', content: content.slice(0, at) } }))
    setRevision((r) => r + 1)
    await insert([added], index + 1)
    say('New chapter started. You can rename it at the top of the page.')
  }

  const joinAbove = async () => {
    const above = chapters[index - 1]!
    await addSnapshot(above, `Before joining “${chapter.title}”`).catch(failed)
    updateChapter(above.id, (c) => ({
      doc: {
        type: 'doc',
        content: [...(c.doc.content ?? []), { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: chapter.title || 'Untitled' }] }, ...(chapter.doc.content ?? [])],
      },
    }))
    setOrder(chaptersRef.current.filter((c) => c.id !== chapter.id))
    openChapter(above.id)
  }

  const remove = () => {
    const gone = chapter
    const at = index
    const next = chapters.filter((c) => c.id !== gone.id)
    setOrder(next)
    openChapter(next[Math.min(at, next.length - 1)]!.id)
    say(`“${gone.title}” deleted.`, () => {
      setOrder([...chaptersRef.current.slice(0, at), gone, ...chaptersRef.current.slice(at)])
      openChapter(gone.id)
      setToast(null)
    })
  }

  const restore = async (s: Snapshot) => {
    await addSnapshot(chapter, 'Before going back to an earlier version').catch(failed)
    updateChapter(chapter.id, () => ({ doc: s.doc }))
    setRevision((r) => r + 1)
    setDialog(null)
    say('Earlier version restored.')
  }

  const addFiles = async (files: File[]) => {
    if (!files.length) return
    try {
      setAdding(await importFiles(files))
    } catch (e) {
      setPanel(true)
      setError(e instanceof FriendlyError ? e.message : 'That file could not be opened.')
    }
  }

  const counts = useMemo(() => new Map(chapters.map((c) => [c.id, docWords(c.doc)])), [chapters])
  const totalWords = [...counts.values()].reduce((a, b) => a + b, 0)

  if (adding) {
    return (
      <ImportReview
        result={adding}
        addingTo={book.title}
        onCancel={() => setAdding(null)}
        onSave={(_t, _a, drafts) => {
          setAdding(null)
          void insert(
            drafts.map((d) => blankChapter(d.title, { type: 'doc', content: d.content.length ? d.content : [{ type: 'paragraph' }] })),
            chapters.length,
          )
        }}
      />
    )
  }

  return (
    <div className={`book-view ${side ? 'with-side' : ''} ${panel ? 'with-panel' : ''}`} style={{ '--text-size': `${settings.textSize}px` } as React.CSSProperties}>
      <header className="topbar">
        <div>
          <button className="plain" onClick={props.onExit}>
            <Icon name="back" /> Books
          </button>
          <button className="icon-button" aria-label="Chapters" aria-pressed={side} onClick={() => setSide(!side)}>
            <Icon name="chapters" />
          </button>
        </div>
        <button className="doc-title" onClick={() => setDialog('about')} title="Book details">
          {book.title}
        </button>
        <div>
          <div className="segmented" role="group" aria-label="Read or edit">
            <button aria-pressed={!editing} onClick={() => setEditing(false)}>
              Read
            </button>
            <button aria-pressed={editing} onClick={() => setEditing(true)}>
              Edit
            </button>
          </div>
          <button className="icon-button" aria-label="Save or share" onClick={() => setDialog('share')}>
            <Icon name="share" />
          </button>
          <button className="icon-button" aria-label="Settings" onClick={() => setDialog('settings')}>
            <Icon name="settings" />
          </button>
          <button className="editor-button" aria-pressed={panel} onClick={() => setPanel(!panel)}>
            <Icon name="pen" /> Editor
          </button>
        </div>
      </header>

      {side && (
        <nav className="side" aria-label="Chapters">
          <ol>
            {chapters.map((c, i) => {
              const n = c.suggestions.filter((s) => s.status === 'pending').length
              return (
                <li key={c.id}>
                  <button className="thumb" aria-current={c.id === chapter.id} onClick={() => openChapter(c.id)}>
                    <span className="mini" aria-hidden="true">
                      <b>{c.title}</b>
                      {docParagraphs(c.doc)
                        .slice(0, 8)
                        .map((p) => p.text)
                        .join('\n')
                        .slice(0, 420)}
                    </span>
                    <span className="thumb-title">
                      {i + 1}. {c.title || 'Untitled'}
                    </span>
                    <span className="quiet">{plural(counts.get(c.id) ?? 0, 'word')}</span>
                    {n > 0 && (
                      <span className="badge" aria-label={plural(n, 'suggested change')}>
                        {n}
                      </span>
                    )}
                  </button>
                </li>
              )
            })}
          </ol>
          <div className="side-actions">
            <button onClick={() => void insert([blankChapter('New chapter', { type: 'doc', content: [{ type: 'paragraph' }] })], index + 1)}>
              <Icon name="add" /> New chapter
            </button>
            <button onClick={() => fileInput.current?.click()}>
              <Icon name="add" /> Add from a file
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              data-testid="add-file"
              onChange={(e) => {
                const files = [...(e.target.files ?? [])]
                e.target.value = ''
                void addFiles(files)
              }}
            />
            <p className="quiet">{plural(totalWords, 'word')} in all</p>
          </div>
        </nav>
      )}

      <main className="desk" ref={pageArea}>
        <article className="sheet" key={`${chapter.id}:${revision}`}>
          {editing ? (
            <input
              className="chapter-title"
              aria-label="Chapter title"
              value={chapter.title}
              onChange={(e) => {
                const title = e.target.value
                updateChapter(chapter.id, () => ({ title }), true)
              }}
            />
          ) : (
            <h1 className="chapter-title">{chapter.title}</h1>
          )}
          <Editor
            doc={chapter.doc}
            editable={editing}
            onChange={onDoc}
            onReady={ready}
            onSelect={setSelected}
            onPick={(id) => {
              if (!id) return
              setActiveId(id)
              setPage('edits')
              setPanel(true)
            }}
            onSplit={() => void split()}
          />
        </article>
        <footer className="chapter-foot">
          <div className="row">
            {chapters[index - 1] && <button onClick={() => openChapter(chapters[index - 1]!.id)}>Previous chapter</button>}
            {chapters[index + 1] && (
              <button className="primary" onClick={() => openChapter(chapters[index + 1]!.id)}>
                Next: {chapters[index + 1]!.title}
              </button>
            )}
          </div>
          {editing && (
            <div className="row">
              <button onClick={() => setDialog('history')}>Earlier versions</button>
              {index > 0 && (
                <>
                  <button onClick={() => move(-1)}>
                    <Icon name="up" /> Move earlier
                  </button>
                  <button onClick={() => void joinAbove()}>Join to chapter before</button>
                </>
              )}
              {index < chapters.length - 1 && (
                <button onClick={() => move(1)}>
                  <Icon name="down" /> Move later
                </button>
              )}
              {chapters.length > 1 && <button onClick={() => setDialog('delete')}>Delete chapter</button>}
            </div>
          )}
        </footer>
      </main>

      {panel && (
        <Panel
          book={book}
          chapters={chapters}
          chapter={chapter}
          settings={settings}
          onSettings={onSettings}
          page={page}
          onPage={(p) => {
            setPage(p)
            setError('')
            setNotice('')
          }}
          run={run}
          error={error}
          notice={notice}
          onStart={start}
          onStop={() => abort.current?.abort()}
          activeId={activeId}
          placed={new Set(places.keys())}
          onShow={show}
          onDecide={decide}
          onAcceptAll={() => void acceptAll()}
          onOpenChapter={openChapter}
          onGo={(p) => goTo(p)}
          onFixPassage={fixPassage}
          onRepeatDone={(id, done) =>
            book.repetition && updateBook({ repetition: { ...book.repetition, findings: book.repetition.findings.map((f) => (f.id === id ? { ...f, done } : f)) } })
          }
          turns={turns}
          onAsk={ask}
          onClearChat={() => setTurns([])}
          words={(whole) => (whole ? totalWords : (counts.get(chapter.id) ?? 0))}
          pastes={(task) => (task === 'grammar' || task === 'improve' ? Math.max(1, paste.editJob(book, chapters, chapter, task).prompts.length) : 1)}
          askPrompt={(text, whole) => paste.askPrompt(book, chapters, whole ? null : chapter, text)}
          onContinuePaste={() => setPasting(true)}
          onAbout={() => setDialog('about')}
          onClose={() => setPanel(false)}
        />
      )}

      {selected && !wishing && (
        <div className="selection-bar">
          <button
            className="primary"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (!isReady(settings)) return setDialog('settings')
              setWishing(selected)
              const e = editorRef.current
              if (e) e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, e.state.selection.from)))
              setSelected(null)
            }}
          >
            <Icon name="pen" /> Edit with AI
          </button>
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast.text}
          {toast.undo && <button onClick={toast.undo}>Undo</button>}
        </div>
      )}

      {pasting && book.paste && !dialog && (
        <PasteDialog
          job={book.paste}
          app={settings.chatApp}
          onApp={(chatApp) => onSettings({ ...settings, chatApp })}
          onCopied={(copied) => updateBook({ paste: { ...bookRef.current.paste!, copied } })}
          onAnswer={takeAnswer}
          onClose={() => {
            setPasting(false)
            setPanel(true)
          }}
          onCancel={() => {
            setPasting(false)
            updateBook({ paste: undefined })
          }}
        />
      )}
      {wishing && <WishDialog free={settings.way === 'paste'} selected={wishing} busy={!!run} onWish={(t) => wish(wishing, t)} onClose={() => setWishing(null)} />}
      {dialog === 'settings' && <SettingsDialog settings={settings} onChange={onSettings} onClose={() => setDialog(null)} />}
      {dialog === 'share' && <ShareDialog book={book} chapters={chapters} onClose={() => setDialog(null)} />}
      {dialog === 'about' && (
        <AboutDialog
          book={book}
          onChange={updateBook}
          size={settings.textSize}
          onSize={(textSize) => {
            onSettings({ ...settings, textSize })
            void saveSettings({ ...settings, textSize })
          }}
          onBring={() => {
            setDialog(null)
            begin(() => paste.notesJob(bookRef.current))
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'history' && <HistoryDialog chapter={chapter} onRestore={(s) => void restore(s)} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && (
        <Confirm title={`Delete “${chapter.title}”?`} text="This removes the chapter from this book on this device." action="Delete chapter" onYes={remove} onClose={() => setDialog(null)} />
      )}
    </div>
  )
}

function WishDialog({ free, selected, busy, onWish, onClose }: { free: boolean; selected: Selected; busy: boolean; onWish: (t: string) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  return (
    <Dialog title="What would you like done?" onClose={onClose}>
      <blockquote className="passage">{selected.text.length > 260 ? `${selected.text.slice(0, 260)}…` : selected.text}</blockquote>
      <div className="wishes">
        {WISHES.map((w) => (
          <button key={w} disabled={busy} onClick={() => onWish(w)}>
            {w}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim()) onWish(text.trim())
        }}
      >
        <label>
          Or say it in your own words
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Explain this for someone new to it" />
        </label>
        <button className="primary" disabled={!text.trim() || busy}>
          Ask
        </button>
      </form>
      <p className="quiet">{busy ? 'Claude is still busy with something else.' : `You will see the suggestion first, and decide whether to use it.${free ? '' : ' Sends this chapter to Claude.'}`}</p>
    </Dialog>
  )
}

function ShareDialog({ book, chapters, onClose }: { book: Book; chapters: Chapter[]; onClose: () => void }) {
  // Prepared ahead of the tap, because Safari only opens its share sheet straight from one.
  const [word, setWord] = useState<File | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    wordFile(book, chapters).then(setWord, () => setFailed(true))
  }, [book, chapters])
  return (
    <Dialog title="Save or share" onClose={onClose}>
      <section>
        <h3>For Pages or Word</h3>
        <p>Makes a Word file that Pages opens. Each chapter starts on a new page, with its title as a heading.</p>
        <button className="primary" disabled={!word} onClick={() => word && void shareFile(word)}>
          {failed ? 'Could not make the file' : word ? 'Save for Pages or Word' : 'Getting it ready…'}
        </button>
      </section>
      <section>
        <h3>Backup</h3>
        <p>Saves everything, including suggestions you have not looked at yet. Open it in Second Draft on any device.</p>
        <button onClick={() => void shareFile(backupFile(book, chapters))}>Save a backup</button>
      </section>
    </Dialog>
  )
}

function AboutDialog({ book, onChange, onBring, size, onSize, onClose }: { onBring: () => void; book: Book; onChange: (b: Partial<Book>) => void; size: number; onSize: (n: number) => void; onClose: () => void }) {
  return (
    <Dialog title="About this book" onClose={onClose}>
      <label>
        Title
        <input value={book.title} onChange={(e) => onChange({ title: e.target.value })} />
      </label>
      <label>
        Author
        <input value={book.author} onChange={(e) => onChange({ author: e.target.value })} />
      </label>
      <label>
        What should your editor know?
        <textarea
          rows={5}
          value={book.notes}
          onChange={(e) => onChange({ notes: e.target.value })}
          placeholder="Who is it for? How should it sound? Is there anything to leave alone?"
        />
      </label>
      <div className="bring">
        <button onClick={onBring}>Bring my notes from ChatGPT</button>
        <p className="quiet">If you have worked on your book with ChatGPT or Claude before, it can write these notes for you from what it remembers. You can change them afterwards.</p>
      </div>
      <label>
        Size of the text on the page
        <input type="range" min={15} max={30} value={size} onChange={(e) => onSize(Number(e.target.value))} />
      </label>
    </Dialog>
  )
}

function HistoryDialog({ chapter, onRestore, onClose }: { chapter: Chapter; onRestore: (s: Snapshot) => void; onClose: () => void }) {
  const [list, setList] = useState<Snapshot[] | null>(null)
  const [open, setOpen] = useState<Snapshot | null>(null)
  useEffect(() => void listSnapshots(chapter.id).then(setList), [chapter.id])
  if (open) {
    return (
      <Dialog title={when(open.at)} onClose={onClose} wide>
        <div className="old-version">
          {docParagraphs(open.doc).map((p) => (
            <p key={p.number}>{p.text}</p>
          ))}
        </div>
        <div className="row end">
          <button onClick={() => setOpen(null)}>Back</button>
          <button className="primary" onClick={() => onRestore(open)}>
            Go back to this version
          </button>
        </div>
      </Dialog>
    )
  }
  return (
    <Dialog title="Earlier versions" onClose={onClose}>
      <p>A copy of a chapter is kept before your first change each time you open the book, and before any big change.</p>
      {list && !list.length && <p className="empty">There are no earlier versions of this chapter yet.</p>}
      <ul className="links">
        {list?.map((s) => (
          <li key={s.id}>
            <button onClick={() => setOpen(s)}>
              <strong>{when(s.at)}</strong> {s.reason}
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
