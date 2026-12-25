import { type ReactNode, use, useEffect, useRef } from 'react'
import { UpdateContext } from './update'

const PATHS = {
  back: 'M15 5l-7 7 7 7',
  close: 'M6 6l12 12M18 6L6 18',
  chapters: 'M4 6h16M4 12h16M4 18h10',
  settings: 'M4 7h9m5 0h2M4 17h2m5 0h9M13 7a2.5 2.5 0 105 0 2.5 2.5 0 00-5 0zM6 17a2.5 2.5 0 105 0 2.5 2.5 0 00-5 0z',
  share: 'M12 15V4m0 0L8 8m4-4l4 4M5 12v6a2 2 0 002 2h10a2 2 0 002-2v-6',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3',
  up: 'M12 19V6m0 0l-6 6m6-6l6 6',
  down: 'M12 5v13m0 0l6-6m-6 6l-6-6',
  add: 'M12 5v14M5 12h14',
  copy: 'M9 9h10v11H9zM15 9V4H5v11h4',
  check: 'M5 13l4.5 4.5L19 7',
  next: 'M9 5l7 7-7 7',
  pen: 'M4 20l1-4L16 5l3 3L8 19l-4 1zM14 7l3 3',
  split: 'M4 5h16M4 9h16M4 19h16M4 14h3m3 0h4m3 0h3',
} as const

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  )
}

export function UpdateNotice() {
  const { apply, later } = use(UpdateContext)
  return (
    <div className="update" role="status">
      <span>A new version of Second Draft is ready.</span>
      <button onClick={later}>Later</button>
      <button className="primary" onClick={() => void apply()}>
        Update now
      </button>
    </div>
  )
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  const { ready } = use(UpdateContext)
  useEffect(() => {
    const d = ref.current!
    if (!d.open) d.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'dialog wide' : 'dialog'}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div className="dialog-body">
        <header>
          <h2>{title}</h2>
          <button className="icon-button" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        {/* An open dialog blocks everything behind it, so the notice is repeated here. */}
        {ready && <UpdateNotice />}
        {children}
      </div>
    </dialog>
  )
}

export function Confirm({ title, text, action, onYes, onClose }: { title: string; text: string; action: string; onYes: () => void; onClose: () => void }) {
  return (
    <Dialog title={title} onClose={onClose}>
      <p>{text}</p>
      <div className="row end">
        <button onClick={onClose}>Keep it</button>
        <button
          className="danger"
          onClick={() => {
            onClose()
            onYes()
          }}
        >
          {action}
        </button>
      </div>
    </Dialog>
  )
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

export const when = (at: number) =>
  new Date(at).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
