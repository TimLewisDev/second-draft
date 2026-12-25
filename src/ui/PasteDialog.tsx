import { useEffect, useState } from 'react'
import { CHAT_APPS } from '../lib/paste'
import type { ChatApp, PasteJob } from '../types'
import { Dialog, Icon } from './common'

const TITLES: Record<PasteJob['kind'], string> = {
  grammar: 'Spelling and grammar',
  improve: 'Improve the writing',
  request: 'Your request',
  repeats: 'Repeated ideas',
  opinion: 'An editor’s opinion',
  notes: 'Bring your notes across',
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

interface Props {
  job: PasteJob
  app: ChatApp
  onApp: (a: ChatApp) => void
  onCopied: (copied: boolean) => void
  /** Throws an error with a friendly message when the answer cannot be used. */
  onAnswer: (text: string) => void
  onClose: () => void
  onCancel: () => void
}

export function PasteDialog({ job, app, onApp, onCopied, onAnswer, onClose, onCancel }: Props) {
  const [error, setError] = useState('')
  const [typing, setTyping] = useState(false)
  const { name } = CHAT_APPS[app]
  const other: ChatApp = app === 'chatgpt' ? 'claude' : 'chatgpt'
  const parts = job.prompts.length
  useEffect(() => {
    setError('')
    setTyping(false)
  }, [job.at])

  const use = (text: string) => {
    setError('')
    try {
      onAnswer(text)
    } catch (e) {
      setError((e as Error).message)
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
            Part {job.at + 1} of {parts}
          </strong>
          <progress max={parts} value={job.at} aria-label="Parts finished" />
          <span className="quiet">Your chapter is long, so it goes across in {parts} parts. You can stop after any of them.</span>
        </div>
      )}
      <ol className="steps">
        <li className={job.copied ? 'done' : 'now'}>
          <h3>Copy the message</h3>
          <p>{job.kind === 'notes' ? `It asks ${name} what it remembers about your book and how you like to work.` : `We have written it for you, with your words inside.`}</p>
          <CopyAndOpen text={job.prompts[job.at]!} app={app} onCopied={() => onCopied(true)} className={job.copied ? 'big' : 'primary big'} />
          <button className="link" onClick={() => onApp(other)}>
            Use {CHAT_APPS[other].name} instead
          </button>
        </li>
        <li className={job.copied ? 'now' : ''}>
          <h3>Paste it into {name}</h3>
          <p>
            Press and hold the message box, tap <strong>Paste</strong>, and send it. When the answer is finished, tap <strong>Copy</strong> <Icon name="copy" /> on the answer.
          </p>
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
              {error}
            </p>
          )}
        </li>
      </ol>
      <div className="row end">
        <button onClick={onCancel}>{job.at ? 'Stop here' : 'Cancel'}</button>
      </div>
    </Dialog>
  )
}
