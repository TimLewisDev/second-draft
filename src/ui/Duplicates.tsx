import { useEffect, useRef, useState } from 'react'
import { CHAT_APPS } from '../lib/paste'
import { isOpen, live } from '../lib/duplicates'
import type { Chapter, Passage, Repetition, RepetitionReport, Suggestion } from '../types'
import { plural, when } from './common'
import { Answer, Diff } from './Panel'

export interface DuplicateActions {
  dupId: string | null
  onOpenDup: (id: string) => void
  onGo: (p: Passage) => void
  /** Leaves every paragraph as it is. */
  onKeepAll: (f: Repetition) => void
  onKeepOnly: (f: Repetition, index: number) => void
  onRewrite: (f: Repetition) => void
  onDiscuss: (f: Repetition, question: string) => void
  /** Continues in the chat app, for a free account. */
  onDiscussOutside: (f: Repetition) => void
  onReopen: (f: Repetition) => void
  onDecideChange: (f: Repetition, chapterId: string, s: Suggestion, use: boolean) => void
}

interface Props extends DuplicateActions {
  report: RepetitionReport
  chapters: Chapter[]
  busy: boolean
  /** The chat app in use, or null when a Claude key does the work. */
  outside: string | null
  streaming: string | null
}

const IMPORTANCE = { high: 'Clear duplicate', medium: 'Probably a duplicate', low: 'May be on purpose' }

export function Duplicates(p: Props) {
  const { findings } = p.report
  const left = findings.filter(isOpen)
  const current = findings.find((f) => f.id === p.dupId) ?? left[0]
  const at = current ? findings.indexOf(current) : -1
  const card = useRef<HTMLDivElement>(null)
  const shown = useRef(current?.id)
  useEffect(() => {
    if (shown.current !== current?.id) card.current?.scrollIntoView({ block: 'start' })
    shown.current = current?.id
  }, [current?.id])
  const step = (by: number) => p.onOpenDup(findings[(at + by + findings.length) % findings.length]!.id)
  return (
    <section className="report" aria-label="Duplicates found">
      <h3>
        {p.report.chapterId ? (p.chapters.find((c) => c.id === p.report.chapterId)?.title ?? 'A deleted chapter') : 'Whole book'} <span className="quiet">{when(p.report.at)}</span>
      </h3>
      <p>{p.report.overall}</p>
      {findings.length > 0 && (
        <div className="parts">
          <strong>{left.length ? `${left.length} of ${plural(findings.length, 'duplicate')} left to decide` : 'You have been through them all.'}</strong>
          <progress max={findings.length} value={findings.length - left.length} aria-label="Duplicates decided" />
        </div>
      )}
      <div ref={card}>{current && <Finding key={current.id} {...p} f={current} />}</div>
      {findings.length > 1 && current && (
        <div className="row pager">
          <button onClick={() => step(-1)}>Previous</button>
          <span className="quiet">
            {at + 1} of {findings.length}
          </span>
          <button onClick={() => step(1)}>Next</button>
        </div>
      )}
    </section>
  )
}

function Finding(p: Props & { f: Repetition }) {
  const { f } = p
  const [mode, setMode] = useState<'decide' | 'fix' | 'talk'>(f.turns?.length ? 'talk' : 'decide')
  const places = f.passages.map((passage) => ({ passage, now: live(p.chapters, passage) }))
  const standing = places.filter((x) => x.now).length
  const changes = p.chapters.flatMap((c) => c.suggestions.filter((s) => s.findingId === f.id && s.status === 'pending').map((s) => ({ c, s })))

  return (
    <article className="finding">
      <div>
        <span className="kind">{f.status === 'kept' ? 'You kept these' : f.status === 'fixed' ? 'Fixed' : IMPORTANCE[f.importance]}</span>
        <h4>{f.theme}</h4>
      </div>
      <p>{f.explanation}</p>
      <ol className="twins">
        {places.map(({ passage, now }, i) => (
          <li key={i}>
            {now ? (
              <>
                <button className="twin" onClick={() => p.onGo(passage)}>
                  <strong>{now.chapter.title}</strong>
                  <span className="words">{now.paragraph.text}</span>
                  <span className="see">Show on the page</span>
                </button>
                {mode === 'fix' && !f.status && standing > 1 && (
                  <button className="small" onClick={() => p.onKeepOnly(f, i)}>
                    {standing === 2 ? 'Keep this one, remove the other' : 'Keep this one, remove the others'}
                  </button>
                )}
              </>
            ) : (
              <p className="quiet">This paragraph has been changed or removed.</p>
            )}
          </li>
        ))}
      </ol>
      {!!f.advice && (
        <p>
          <strong>Your editor’s advice.</strong> {f.advice}
        </p>
      )}

      {changes.length > 0 && (
        <div className="changes">
          <h4>Suggested change</h4>
          {changes.map(({ c, s }) => (
            <div key={s.id} className="change">
              <span className="quiet">{c.title}</span>
              {s.replacement ? <Diff s={s} /> : <p className="diff"><del>{s.original}</del></p>}
              <span className="why">{s.why}</span>
              <div className="row">
                <button className="accept" onClick={() => p.onDecideChange(f, c.id, s, true)}>
                  {s.replacement ? 'Use this change' : 'Remove it'}
                </button>
                <button onClick={() => p.onDecideChange(f, c.id, s, false)}>Keep mine</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {f.status ? (
        <button className="small" onClick={() => p.onReopen(f)}>
          Look at this again
        </button>
      ) : (
        <>
          {mode === 'talk' && <Talk {...p} />}
          {mode === 'fix' && (
            <div className="choices">
              <p>Keep one of the paragraphs above and remove the rest, or let your editor blend them.</p>
              <button className="primary" disabled={p.busy} onClick={() => p.onRewrite(f)}>
                Suggest a rewrite
              </button>
            </div>
          )}
          <div className="choices">
            {mode !== 'fix' && standing > 1 && <button className={mode === 'talk' ? '' : 'primary'} onClick={() => setMode('fix')}>Yes, fix this duplicate</button>}
            <button onClick={() => p.onKeepAll(f)}>No, keep them all</button>
            {mode !== 'talk' && (
              <button
                onClick={() => {
                  setMode('talk')
                  if (p.outside) p.onDiscussOutside(f)
                }}
              >
                Talk it over{p.outside ? ` in ${p.outside}` : ''}
              </button>
            )}
          </div>
        </>
      )}
    </article>
  )
}

const OPENERS = ['Is this really a duplicate?', 'Which one is stronger?', 'What would I lose by cutting one?']

function Talk(p: Props & { f: Repetition }) {
  const { f } = p
  const [text, setText] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const turns = f.turns ?? []
  useEffect(() => void end.current?.scrollIntoView({ block: 'nearest' }), [turns.length, p.streaming])
  if (p.outside) {
    return (
      <div className="choices">
        <p>
          Talk it over in {p.outside} for as long as you like. When you agree, send it the words <strong>write it up</strong>, copy that answer, and bring it back here.
        </p>
        <button onClick={() => p.onDiscussOutside(f)}>Open the steps</button>
      </div>
    )
  }
  const send = (q: string) => {
    if (!q.trim() || p.busy) return
    p.onDiscuss(f, q.trim())
    setText('')
  }
  return (
    <div className="talk">
      {turns.map((t, i) => (
        <div key={i} className={`turn ${t.role}`}>
          {t.role === 'user' ? <p>{t.text}</p> : <Answer text={t.text} chapters={p.chapters} onGo={p.onGo} />}
        </div>
      ))}
      {p.streaming !== null && (
        <div className="turn assistant">
          <Answer text={p.streaming} chapters={p.chapters} onGo={p.onGo} />
        </div>
      )}
      {!turns.length && p.streaming === null && (
        <div className="row">
          {OPENERS.map((q) => (
            <button key={q} className="small" disabled={p.busy} onClick={() => send(q)}>
              {q}
            </button>
          ))}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          send(text)
        }}
      >
        <textarea aria-label="Your message about this duplicate" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Say what you think" />
        <button disabled={!text.trim() || p.busy}>Send</button>
      </form>
      {turns.length > 0 && (
        <button className="primary" disabled={p.busy} onClick={() => p.onRewrite(f)}>
          Suggest the change
        </button>
      )}
      <div ref={end} />
    </div>
  )
}

export const outsideName = (way: string | null, app: keyof typeof CHAT_APPS) => (way === 'paste' ? CHAT_APPS[app].name : null)
