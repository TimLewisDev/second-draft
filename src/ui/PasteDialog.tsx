import { useEffect, useRef, useState } from 'react'
import { VERSION } from './update'
import { AlreadyAdded, CHAT_APPS, followUp, LayoutError, PASTE_LIMIT } from '../lib/paste'
import type { ChatApp, PasteJob } from '../types'
import { Dialog, Icon, plural } from './common'

const TITLES: Record<PasteJob['kind'], string> = {
  grammar: 'Spelling and grammar',
  improve: 'Improve the writing',
  request: 'Your request',
  repeats: 'Duplicate paragraphs',
  opinion: 'An editor’s opinion',
  instructions: 'Bring your instructions across',
  direction: 'Refine your editorial direction',
  rewrite: 'Settle a duplicate',
  discuss: 'Talk over a duplicate',
}

/** Copies, then lets the link open the chat app. Both happen in one tap. */
export function CopyAndOpen({ text, app, onCopied, className = 'primary big' }: { text: string; app: ChatApp; onCopied: () => void; className?: string }) {
  const [failed, setFailed] = useState(false)
  return (
    <>
      <a
        className={`button ${className}`}
        href={CHAT_APPS[app].url}
        target="_blank"
        rel="noreferrer"
        onClick={() => {
          navigator.clipboard.writeText(text).catch(() => setFailed(true))
          onCopied()
        }}
      >
        <Icon name="copy" /> Copy and open {CHAT_APPS[app].name}
      </a>
      {failed && (
        <label>
          Copying did not work. Tap the box, choose Select All, then Copy.
          <textarea readOnly rows={4} value={text} onFocus={(e) => e.target.select()} />
        </label>
      )}
    </>
  )
}

/** What a pasted answer looked like on arrival, with characters that cannot be seen spelled out. */
const peek = (text: string) =>
  `What arrived: ${text.length.toLocaleString()} characters on ${plural(text.trim().split('\n').length, 'line')}, starting “${text.trim().slice(0, 140).replace(/[\p{Cf}\p{Cc}\p{Zl}\p{Zp}]/gu, (c) => (c === '\n' ? ' ' : `‹${c.codePointAt(0)!.toString(16)}›`))}” (version ${VERSION.number})`

interface Props {
  job: PasteJob
  app: ChatApp
  onApp: (a: ChatApp) => void
  onCopied: (copied: boolean) => void
  /** Throws an error with a friendly message when the answer cannot be used. */
  onAnswer: (text: string) => void
  onAsked: () => void
  onSkip: () => void
  onClose: () => void
  onCancel: () => void
}

export function PasteDialog({ job, app, onApp, onCopied, onAnswer, onAsked, onSkip, onClose, onCancel }: Props) {
  const [error, setError] = useState('')
  const [fix, setFix] = useState<'offer' | 'copied' | 'failed' | null>(null)
  const [had, setHad] = useState(false)
  const [arrived, setArrived] = useState('')
  const [typing, setTyping] = useState(false)
  const { name } = CHAT_APPS[app]
  const other: ChatApp = app === 'chatgpt' ? 'claude' : 'chatgpt'
  const parts = job.prompts.length
  const long = !!job.round || !!job.readerNotes
  const about =
    job.round === 'compare'
      ? 'Your book has been read. This message compares what every part says.'
      : job.round === 'check'
        ? 'Last one. This looks closely at the paragraphs that seem alike.'
        : long && job.at + 1 === parts
          ? 'Last one. This brings together what your editor noticed in every part.'
          : long
            ? `A free account reads about ${PASTE_LIMIT.toLocaleString()} words at a time, so your book goes across in parts. Take a break whenever you like. Your place is kept.`
            : `Your chapter is long, so it goes across in ${parts} parts. You can stop after any of them.`
  const mend = followUp(job)
  const saved = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    saved.current?.scrollIntoView({ block: 'center' })
    setError('')
    setFix(null)
    setHad(false)
    setTyping(false)
  }, [job.at])
  useEffect(() => {
    if (had) saved.current?.scrollIntoView({ block: 'center' })
  }, [had, job.copied])

  const use = (text: string) => {
    setError('')
    try {
      onAnswer(text)
    } catch (e) {
      setFix(null)
      if (e instanceof AlreadyAdded) {
        setHad(true)
        return onCopied(false)
      }
      setError((e as Error).message)
      setArrived(`${peek(text)} ${e instanceof LayoutError ? e.detail : ''}`)
      setFix(e instanceof LayoutError ? 'offer' : null)
    }
  }
  const paste = async () => {
    let text: string
    try {
      text = await navigator.clipboard.readText()
    } catch {
      return setTyping(true)
    }
    use(text)
  }

  return (
    <Dialog title={TITLES[job.kind]} onClose={onClose}>
      {parts > 1 && (
        <div className="parts">
          <strong>
            {long ? 'Message' : 'Part'} {job.at + 1} of {parts}
          </strong>
          <progress max={parts} value={job.at} aria-label="Parts finished" />
          <span className="quiet">{about}</span>
        </div>
      )}
      {(job.at > 0 || had) && !job.copied && (
        <p className="saved" role="status" ref={saved}>
          <strong>{had ? 'You have already added that answer, and it is saved.' : 'Got it. That answer is saved.'}</strong> Now do the same with {long ? 'message' : 'part'} {job.at + 1}, which is a new message.
        </p>
      )}
      <ol className="steps">
        <li className={job.copied ? 'done' : 'now'}>
          <h3>{parts > 1 ? `Copy ${long ? 'message' : 'part'} ${job.at + 1}` : 'Copy the message'}</h3>
          <p>{job.kind === 'instructions' ? `It asks ${name} what it remembers about how you like your writing edited.` : `We have written it for you, with your words inside.`}</p>
          <CopyAndOpen text={job.prompts[job.at]!} app={app} onCopied={() => onCopied(true)} className={job.copied ? 'big' : 'primary big'} />
          <button className="link" onClick={() => onApp(other)}>
            Use {CHAT_APPS[other].name} instead
          </button>
        </li>
        <li className={job.copied ? 'now' : ''}>
          <h3>{job.kind === 'discuss' ? `Talk it over in ${name}` : `Paste it into ${name}`}</h3>
          {job.kind === 'discuss' ? (
            <p>
              Press and hold the message box, tap <strong>Paste</strong>, and send it. Then chat for as long as you like. When you agree, send the words <strong>write it up</strong>, and tap <strong>Copy</strong> <Icon name="copy" /> on that answer.
            </p>
          ) : (
            <p>
              Press and hold the message box, tap <strong>Paste</strong>, and send it. When the answer is finished, tap <strong>Copy</strong> <Icon name="copy" /> on the answer.
            </p>
          )}
        </li>
        <li className={job.copied ? 'now' : ''}>
          <h3>Come back here</h3>
          <button className={job.copied ? 'primary big' : 'big'} disabled={!job.copied} onClick={() => void paste()}>
            Paste the answer
          </button>
          {job.copied && !typing && <p className="quiet">If your iPad shows a small Paste button, tap that too.</p>}
          {typing && (
            <label>
              Press and hold in this box, then tap Paste.
              <textarea rows={4} value="" onChange={(e) => use(e.target.value)} />
            </label>
          )}
          {error && (
            <p className="error" role="alert">
              {error.replaceAll('ChatGPT', name)}
            </p>
          )}
          {fix && mend && (
            <div className="mend">
              <p className="quiet">{arrived}</p>
              <h4>{name} can put this right</h4>
              <p>
                Copy this short message. Go back to <strong>the same chat</strong>, paste it and send it. Then copy the new answer and tap <strong>Paste the answer</strong> again.
              </p>
              <button
                className="primary"
                onClick={() => {
                  navigator.clipboard.writeText(mend).then(
                    () => setFix('copied'),
                    () => setFix('failed'),
                  )
                  onAsked()
                }}
              >
                <Icon name="copy" /> {fix === 'copied' ? `Copied. Now go to ${name}` : 'Copy the fix-it message'}
              </button>
              {fix === 'failed' && <textarea aria-label="The fix-it message" readOnly rows={4} value={mend} onFocus={(e) => e.target.select()} />}
              {long && (job.round === 'read' || (!job.round && job.at + 1 < parts)) && (
                <button className="link" onClick={onSkip}>
                  Skip this part for now
                </button>
              )}
            </div>
          )}
        </li>
      </ol>
      <div className="row end">
        {long && <button onClick={onClose}>Carry on later</button>}
        <button onClick={onCancel}>{job.at && !long ? 'Stop here' : 'Cancel'}</button>
      </div>
    </Dialog>
  )
}
