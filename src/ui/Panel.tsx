import { type ReactNode, useEffect, useRef, useState } from 'react'
import { estimateCost, formatCost, type Task } from '../lib/ai'
import { isOpen } from '../lib/duplicates'
import { CHAT_APPS } from '../lib/paste'
import { wordDiff } from '../lib/text'
import type { Book, Chapter, Passage, Settings, Suggestion, Turn } from '../types'
import { Icon, plural, when } from './common'
import { Direction, type DirectionActions } from './Direction'
import { type DuplicateActions, Duplicates, outsideName } from './Duplicates'
import { ChooseHelp, isReady } from './Settings'
import { CopyAndOpen } from './PasteDialog'

export type Page = 'home' | 'edits' | 'direction' | Task

export interface RunState {
  task: Task | 'request' | 'duplicate' | 'direction'
  label: string
  cost: number
}

export interface PanelProps extends DuplicateActions, DirectionActions {
  book: Book
  chapters: Chapter[]
  chapter: Chapter
  settings: Settings
  onSettings: (s: Settings) => void
  page: Page
  onPage: (p: Page) => void
  run: RunState | null
  error: string
  notice: string
  onStart: (task: Task, whole: boolean) => void
  onStop: () => void
  activeId: string | null
  /** Suggestions whose text can still be found in the chapter. */
  placed: Set<string>
  onShow: (s: Suggestion) => void
  onDecide: (s: Suggestion, status: 'accepted' | 'skipped') => void
  onAcceptAll: () => void
  onOpenChapter: (id: string) => void
  /** An answer about a duplicate as it is being written. */
  streaming: string | null
  turns: Turn[]
  onAsk: (text: string, whole: boolean) => void
  onClearChat: () => void
  words: (whole: boolean) => number
  /** How many messages this would take with a free account. */
  pastes: (task: Task, whole: boolean) => number
  askPrompt: (text: string, whole: boolean) => string
  onContinuePaste: () => void
  onSettingsOpen: () => void
  onClose: () => void
}

const TASKS: Record<Task, { title: string; short: string; about: string; start: string; whole: 'choice' | 'always' }> = {
  grammar: {
    title: 'Fix spelling and grammar',
    short: 'Typos, punctuation and slips',
    about: 'Your editor proofreads your words and suggests corrections. You decide on each one, and nothing changes until you say so.',
    start: 'Check it',
    whole: 'choice',
  },
  improve: {
    title: 'Improve the writing',
    short: 'Clearer, tighter sentences',
    about: 'Your editor looks for sentences that are tangled, wordy or awkward and suggests another way to put them, in your own voice.',
    start: 'Suggest improvements',
    whole: 'choice',
  },
  repeats: {
    title: 'Find duplicate paragraphs',
    short: 'Places that say the same thing twice',
    about: 'Your editor reads through your book for paragraphs that more or less say the same thing, even in different words. It highlights them, and you go through them one at a time.',
    start: 'Look for duplicates',
    whole: 'choice',
  },
  opinion: {
    title: 'Get an editor’s opinion',
    short: 'What works and what to do next',
    about: 'Your editor reads the whole book, then writes you a letter: what works, what would help most, and a note on every chapter.',
    start: 'Read my book',
    whole: 'always',
  },
  ask: {
    title: 'Ask a question',
    short: 'Talk it over with your editor',
    about: 'Ask anything about your book, such as “Is my opening strong enough?”',
    start: 'Ask',
    whole: 'choice',
  },
}

export function Panel(p: PanelProps) {
  // Duplicates are mostly found between chapters, so that search starts with the whole book.
  const [scopes, setScopes] = useState<Partial<Record<Page, boolean>>>({ repeats: true })
  const whole = scopes[p.page] ?? false
  const setWhole = (w: boolean) => setScopes({ ...scopes, [p.page]: w })
  const pending = waiting(p.chapter)
  const title = p.page === 'home' ? 'Your editor' : p.page === 'edits' ? 'Suggested changes' : p.page === 'direction' ? 'Editorial direction' : TASKS[p.page].title
  return (
    <aside className="panel" aria-label="Your editor">
      <header className="panel-head">
        {p.page !== 'home' ? (
          <button className="icon-button" aria-label="Back to all help" onClick={() => p.onPage('home')}>
            <Icon name="back" />
          </button>
        ) : (
          <span className="spacer" />
        )}
        <h2>{title}</h2>
        <button className="icon-button" aria-label="Close editor panel" onClick={p.onClose}>
          <Icon name="close" />
        </button>
      </header>
      {p.book.paste && (
        <div className="running">
          <span>Waiting for an answer from {CHAT_APPS[p.settings.chatApp].name}</span>
          <button onClick={p.onContinuePaste}>Continue</button>
        </div>
      )}
      {p.run && (
        <div className="running" role="status">
          <span className="pulse" />
          <span>{p.run.label}</span>
          <button onClick={p.onStop}>Stop</button>
        </div>
      )}
      {p.error && (
        <p className="error" role="alert">
          {p.error}
        </p>
      )}
      {p.notice && !p.run && (
        <p className="note" role="status">
          {p.notice}
        </p>
      )}
      <div className="panel-body">
        {p.page === 'home' && <Home {...p} pending={pending.length} />}
        {p.page === 'edits' && <Edits {...p} pending={pending} />}
        {p.page === 'direction' && <Direction {...p} busy={!!p.run} onHelp={p.onSettingsOpen} />}
        {p.page !== 'home' && p.page !== 'edits' && p.page !== 'direction' && (
          <TaskPage {...p} task={p.page} whole={TASKS[p.page].whole === 'always' || whole} setWhole={setWhole} pending={pending.length} />
        )}
      </div>
    </aside>
  )
}

/** Changes that settle a duplicate are shown with that duplicate instead. */
export const waiting = (c: Chapter) => c.suggestions.filter((s) => s.status === 'pending' && !s.findingId)

function Home(p: PanelProps & { pending: number }) {
  const duplicates = p.book.repetition?.findings.filter(isOpen).length ?? 0
  return (
    <>
      {p.pending > 0 && (
        <button className="waiting" onClick={() => p.onPage('edits')}>
          <strong>{plural(p.pending, 'suggested change')} to look at</strong>
          <span>in {p.chapter.title}</span>
          <Icon name="next" />
        </button>
      )}
      {duplicates > 0 && (
        <button className="waiting" onClick={() => p.onPage('repeats')}>
          <strong>{plural(duplicates, 'duplicate')} to decide</strong>
          <span>Go through them one at a time</span>
          <Icon name="next" />
        </button>
      )}
      <p className="lead">What would you like help with?</p>
      <ul className="tasks">
        {(Object.keys(TASKS) as Task[]).map((t) => (
          <li key={t}>
            <button onClick={() => p.onPage(t)}>
              <strong>{TASKS[t].title}</strong>
              <span>{TASKS[t].short}</span>
              <Icon name="next" />
            </button>
          </li>
        ))}
      </ul>
      <button className={p.book.notes.trim() ? 'waiting plain-card' : 'waiting'} onClick={() => p.onPage('direction')}>
        <strong>Editorial direction</strong>
        <span className="clamp">{p.book.notes.trim() || 'Tell your editor how to work on this book, or bring your instructions from ChatGPT'}</span>
        <Icon name="next" />
      </button>
      <p className="quiet">You can also select words on the page and tap “Edit with AI”.</p>
    </>
  )
}

const messagesNote = (n: number, chapterOnly: boolean) =>
  n === 1
    ? 'Takes one message.'
    : chapterOnly
      ? `Takes ${n} messages for this chapter.`
      : `Takes ${n} short messages, because a free account reads about 6,000 words at a time. The app keeps your place, so you can stop and carry on later.`

function Scope({ whole, setWhole, chapter }: { whole: boolean; setWhole: (w: boolean) => void; chapter: string }) {
  return (
    <div className="segmented" role="group" aria-label="How much to read">
      <button aria-pressed={!whole} onClick={() => setWhole(false)} title={chapter}>
        This chapter
      </button>
      <button aria-pressed={whole} onClick={() => setWhole(true)}>
        Whole book
      </button>
    </div>
  )
}

function TaskPage(p: PanelProps & { task: Task; whole: boolean; setWhole: (w: boolean) => void; pending: number }) {
  const t = TASKS[p.task]
  if (!isReady(p.settings)) {
    return (
      <>
        <p>{t.about}</p>
        <h3>First, choose how to get help</h3>
        <ChooseHelp settings={p.settings} onChange={p.onSettings} />
      </>
    )
  }
  const words = p.words(p.whole)
  const cost = formatCost(estimateCost(p.task, words, p.settings.model))
  const paste = p.settings.way === 'paste'
  const app = CHAT_APPS[p.settings.chatApp].name
  const chapterOnly = paste && (p.task === 'grammar' || p.task === 'improve')
  const scope = t.whole === 'choice' && !chapterOnly && <Scope whole={p.whole} setWhole={p.setWhole} chapter={p.chapter.title} />
  if (p.task === 'ask') return <Ask {...p} scope={scope} cost={cost} />
  return (
    <>
      {!(p.task === 'repeats' && p.book.repetition) && <p>{t.about}</p>}
      {p.task === 'repeats' && p.book.repetition && (
        <Duplicates {...p} report={p.book.repetition} busy={!!p.run} outside={outsideName(p.settings.way, p.settings.chatApp)} />
      )}
      {p.task === 'repeats' && p.book.repetition && <h3>Look again</h3>}
      {scope}
      <button className="primary big" disabled={!!p.run || !words} onClick={() => p.onStart(p.task, p.whole && !chapterOnly)}>
        {t.start}
      </button>
      <p className="quiet">
        {paste
          ? `Free with ${app}. ${messagesNote(p.pastes(p.task, p.whole), chapterOnly)}`
          : `Sends ${plural(words, 'word')} to Claude. Likely to cost ${cost}.`}
      </p>
      {(p.task === 'grammar' || p.task === 'improve') && p.pending > 0 && (
        <button className="waiting" onClick={() => p.onPage('edits')}>
          <strong>{plural(p.pending, 'suggested change')} to look at</strong>
          <span>in {p.chapter.title}</span>
          <Icon name="next" />
        </button>
      )}
      {p.task === 'opinion' && <OpinionView {...p} />}
    </>
  )
}

export function Diff({ s }: { s: Suggestion }) {
  return (
    <p className="diff">
      {wordDiff(s.original, s.replacement).map((c, i) =>
        c.removed ? <del key={i}>{c.value}</del> : c.added ? <ins key={i}>{c.value}</ins> : <span key={i}>{c.value}</span>,
      )}
    </p>
  )
}

function Edits(p: PanelProps & { pending: Suggestion[] }) {
  const elsewhere = p.chapters.filter((c) => c.id !== p.chapter.id && waiting(c).length > 0)
  const simple = p.pending.filter((s) => s.source === 'grammar' && p.placed.has(s.id))
  const active = useRef<HTMLLIElement>(null)
  useEffect(() => void active.current?.scrollIntoView({ block: 'nearest' }), [p.activeId])
  return (
    <>
      {!p.pending.length && <p className="empty">{p.run ? 'Suggestions will appear here as your editor reads.' : 'Nothing left to look at in this chapter.'}</p>}
      {simple.length > 1 && (
        <div className="accept-all">
          <button onClick={p.onAcceptAll}>Accept all {simple.length} corrections</button>
          <p className="quiet">Spelling and grammar only. A copy of the chapter is saved first.</p>
        </div>
      )}
      <ul className="cards">
        {p.pending.map((s) => {
          const on = s.id === p.activeId
          const placed = p.placed.has(s.id)
          return (
            <li key={s.id} ref={on ? active : undefined} className={on ? 'card active' : 'card'}>
              <button className="card-body" onClick={() => p.onShow(s)} disabled={!placed}>
                <span className="kind">{s.kind}</span>
                <Diff s={s} />
                <span className="why">{placed ? s.why : 'You have changed these words since, so this no longer fits.'}</span>
              </button>
              <div className="row">
                {placed && (
                  <button className="accept" onClick={() => p.onDecide(s, 'accepted')}>
                    Accept
                  </button>
                )}
                <button onClick={() => p.onDecide(s, 'skipped')}>{placed ? 'Keep mine' : 'Dismiss'}</button>
              </div>
            </li>
          )
        })}
      </ul>
      {elsewhere.length > 0 && (
        <>
          <h3>In other chapters</h3>
          <ul className="links">
            {elsewhere.map((c) => (
              <li key={c.id}>
                <button onClick={() => p.onOpenChapter(c.id)}>
                  {c.title} <span className="badge">{waiting(c).length}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}

const chapterName = (p: PanelProps, id: string) => p.chapters.find((c) => c.id === id)?.title ?? 'A deleted chapter'
function OpinionView(p: PanelProps) {
  const o = p.book.opinion
  if (!o) return null
  return (
    <section className="report">
      <h3>
        Your editor’s letter <span className="quiet">{when(o.at)}</span>
      </h3>
      <p>{o.overview}</p>
      <h4>What works</h4>
      <ul>
        {o.strengths.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
      <h4>What would help most</h4>
      <ol>
        {o.priorities.map((x) => (
          <li key={x.title}>
            <strong>{x.title}.</strong> {x.detail}
            {x.chapterIds.length > 0 && (
              <span className="chips">
                {x.chapterIds.map((id) => (
                  <button key={id} className="small" onClick={() => p.onOpenChapter(id)}>
                    {chapterName(p, id)}
                  </button>
                ))}
              </span>
            )}
          </li>
        ))}
      </ol>
      <h4>Chapter by chapter</h4>
      {o.chapters.map((c) => (
        <div key={c.chapterId} className="chapter-note">
          <button onClick={() => p.onOpenChapter(c.chapterId)}>{chapterName(p, c.chapterId)}</button>
          <p>
            <em>{c.summary}</em> {c.note}
          </p>
        </div>
      ))}
    </section>
  )
}

const STARTERS = ['Is my opening strong enough?', 'What is this chapter really about?', 'Where might a reader lose interest?']

function Ask(p: PanelProps & { scope: ReactNode; cost: string; whole: boolean }) {
  const [text, setText] = useState('')
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => void end.current?.scrollIntoView({ block: 'end' }), [p.turns])
  const paste = p.settings.way === 'paste'
  let prompt = ''
  let tooLong = ''
  if (paste && text.trim()) {
    try {
      prompt = p.askPrompt(text.trim(), p.whole)
    } catch (e) {
      tooLong = (e as Error).message
    }
  }
  const send = (q: string) => {
    if (paste) return setText(q)
    if (!q.trim() || p.run) return
    p.onAsk(q.trim(), p.whole)
    setText('')
  }
  return (
    <div className="ask">
      {p.scope}
      <div className="turns">
        {(paste || !p.turns.length) && (
          <>
            <p>Ask anything about your book. For example:</p>
            {STARTERS.map((s) => (
              <button key={s} disabled={!!p.run} onClick={() => send(s)}>
                {s}
              </button>
            ))}
          </>
        )}
        {!paste && p.turns.map((t, i) => (
          <div key={i} className={`turn ${t.role}`}>
            {t.role === 'user' ? <p>{t.text}</p> : <Answer text={t.text} chapters={p.chapters} onGo={p.onGo} />}
          </div>
        ))}
        {!paste && p.turns.length > 1 && !p.run && (
          <button className="small" onClick={p.onClearChat}>
            Start a new conversation
          </button>
        )}
        <div ref={end} />
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          send(text)
        }}
      >
        <textarea aria-label="Your question" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Type your question" />
        {!paste && (
          <button className="primary" disabled={!text.trim() || !!p.run}>
            Ask
          </button>
        )}
      </form>
      {tooLong && <p className="note">{tooLong}</p>}
      {prompt && <CopyAndOpen text={prompt} app={p.settings.chatApp} onCopied={() => {}} />}
      {paste && <p className="quiet">Paste the message into {CHAT_APPS[p.settings.chatApp].name} and send it. The conversation carries on there, so there is nothing to bring back.</p>}
      {!paste && <p className="quiet">Likely to cost {p.cost} for the first question, and less after that.</p>}
    </div>
  )
}

/** Shows an answer's simple formatting and turns [2:14] into a link to that paragraph. */
export function Answer({ text, chapters, onGo }: { text: string; chapters: Chapter[]; onGo: (p: Passage) => void }) {
  const inline = (s: string) =>
    s.split(/(\*\*[^*]+\*\*|\[\d+:\d+\])/).map((part, i) => {
      if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>
      const ref = /^\[(\d+):(\d+)\]$/.exec(part)
      const chapter = ref && chapters[Number(ref[1]) - 1]
      if (!ref || !chapter) return part
      return (
        <button key={i} className="ref" onClick={() => onGo({ chapterId: chapter.id, paragraph: Number(ref[2]), quote: '', note: '' })}>
          chapter {ref[1]}, paragraph {ref[2]}
        </button>
      )
    })
  const blocks = text.split(/\n{2,}|\n(?=- )/)
  return (
    <>
      {blocks.map((b, i) => (b.startsWith('- ') ? <p key={i} className="bullet">{inline(b.slice(2))}</p> : <p key={i}>{inline(b)}</p>))}
      {!text && <p className="quiet">Reading…</p>}
    </>
  )
}
