import { useEffect, useRef, useState } from 'react'
import { CHAT_APPS } from '../lib/paste'
import type { Book, Settings } from '../types'
import { isReady } from './Settings'

const OUTLINE = `Who it is for:

How it should sound:

Always:

Never change:

Spelling and style:

Where the book is heading:
`

export interface DirectionActions {
  onDirection: (text: string) => void
  onBring: () => void
  onRefine: (wish: string) => void
  onUseSuggested: (use: boolean) => void
}

export function Direction(p: DirectionActions & { book: Book; settings: Settings; busy: boolean; onHelp: () => void }) {
  const [wish, setWish] = useState('')
  const { notes, suggestedNotes } = p.book
  const fresh = useRef<HTMLDivElement>(null)
  useEffect(() => void fresh.current?.scrollIntoView({ block: 'start' }), [suggestedNotes])
  const app = CHAT_APPS[p.settings.chatApp].name
  return (
    <>
      <p>These are your standing instructions. Your editor reads them before every piece of help with this book, and follows them.</p>

      {suggestedNotes !== undefined && (
        <div className="finding" ref={fresh}>
          <h4>A new version to look at</h4>
          <p className="suggested">{suggestedNotes}</p>
          <div className="choices">
            <button className="primary" onClick={() => p.onUseSuggested(true)}>
              Use this version
            </button>
            <button onClick={() => p.onUseSuggested(false)}>Keep mine</button>
          </div>
        </div>
      )}

      <label>
        {suggestedNotes === undefined ? 'Editorial direction' : 'Your version now'}
        <textarea
          className="direction"
          rows={14}
          value={notes}
          onChange={(e) => p.onDirection(e.target.value)}
          placeholder="For example: This is a memoir for general readers. Keep my British spelling and short paragraphs. Never soften what I believe."
        />
      </label>
      <p className="quiet">Saved as you type.{notes.trim() ? '' : ' You can write it yourself, paste it in, or use one of the ways below.'}</p>
      {!notes.trim() && <button onClick={() => p.onDirection(OUTLINE)}>Start from an outline</button>}

      <section className="way">
        <h3>Bring it from ChatGPT</h3>
        <p>If you have been editing with ChatGPT or Claude, it can write these instructions from what it remembers about how you like to work.</p>
        <button onClick={p.onBring}>Bring my instructions from {app}</button>
      </section>

      <section className="way">
        <h3>Refine it with your editor</h3>
        <p>Say what you would like different, or leave it blank for ideas drawn from your book. You see the new version before anything changes.</p>
        <textarea aria-label="What would you like different?" rows={2} value={wish} onChange={(e) => setWish(e.target.value)} placeholder="Make it firmer about keeping my voice" />
        <button
          disabled={p.busy}
          onClick={() => {
            if (!isReady(p.settings)) return p.onHelp()
            p.onRefine(wish)
            setWish('')
          }}
        >
          Suggest a new version
        </button>
      </section>
    </>
  )
}
