import { useState } from 'react'
import { type Draft, plain } from '../lib/chapters'
import type { ImportResult } from '../lib/importer'
import { countWords } from '../lib/text'
import { plural } from './common'

interface Props {
  result: ImportResult
  /** The book these chapters are being added to, if there is one. */
  addingTo?: string
  onSave: (title: string, author: string, drafts: Draft[]) => void
  onCancel: () => void
}

export function ImportReview({ result, addingTo, onSave, onCancel }: Props) {
  const [title, setTitle] = useState(result.title)
  const [author, setAuthor] = useState('')
  const [drafts, setDrafts] = useState(result.drafts)
  const words = (d: Draft) => d.content.reduce((n, c) => n + countWords(plain(c)), 0)
  const total = drafts.reduce((n, d) => n + words(d), 0)

  const rename = (i: number, name: string) => setDrafts(drafts.map((d, k) => (k === i ? { ...d, title: name } : d)))
  const join = (i: number) => {
    const above = drafts[i - 1]!
    const d = drafts[i]!
    const heading = { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: d.title }] }
    const merged = { ...above, content: [...above.content, ...(d.title.trim() ? [heading] : []), ...d.content] }
    setDrafts([...drafts.slice(0, i - 1), merged, ...drafts.slice(i + 1)])
  }

  return (
    <main className="review">
      <h1>{addingTo ? `Add to “${addingTo}”` : 'Does this look right?'}</h1>
      <p>
        We found {plural(drafts.length, 'chapter')} and {plural(total, 'word')}. {drafts.length > 1 ? 'You can rename them, or join one to the chapter above it. ' : ''}Everything can still be changed later.
      </p>
      {result.warnings.map((w) => (
        <p key={w} className="note">
          {w}
        </p>
      ))}
      {!addingTo && (
        <div className="fields">
          <label>
            Book title
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Untitled book" />
          </label>
          <label>
            Author
            <input value={author} onChange={(e) => setAuthor(e.target.value)} />
          </label>
        </div>
      )}
      <ol className="drafts">
        {drafts.map((d, i) => (
          <li key={i}>
            <div>
              <input aria-label={`Name of chapter ${i + 1}`} value={d.title} onChange={(e) => rename(i, e.target.value)} />
              <p>{d.content.map(plain).join(' ').trim().slice(0, 140) || 'No text'}</p>
            </div>
            <span className="quiet">{plural(words(d), 'word')}</span>
            {i > 0 && <button onClick={() => join(i)}>Join to above</button>}
          </li>
        ))}
      </ol>
      <div className="row end sticky">
        <button onClick={onCancel}>Cancel</button>
        <button className="primary" onClick={() => onSave(title.trim() || 'Untitled book', author.trim(), drafts)}>
          {addingTo ? 'Add these chapters' : 'Save my book'}
        </button>
      </div>
    </main>
  )
}
