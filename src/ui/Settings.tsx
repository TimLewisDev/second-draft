import { use, useState } from 'react'
import { checkKey, MODELS } from '../lib/ai'
import type { ModelChoice, Settings } from '../types'
import { CHAT_APPS } from '../lib/paste'
import { Dialog, Icon } from './common'
import { UpdateContext, VERSION } from './update'

interface Props {
  settings: Settings
  onChange: (s: Settings) => void
}

export const isReady = (s: Settings) => s.way === 'paste' || (s.way === 'key' && !!s.apiKey)

/** The one choice an author has to make before getting help. */
export function ChooseHelp({ settings, onChange }: Props) {
  const [keyOpen, setKeyOpen] = useState(settings.way === 'key')
  return (
    <div className="ways">
      <section className={settings.way === 'paste' ? 'way chosen' : 'way'}>
        <h3>Use a free account</h3>
        <p>Works with a free ChatGPT or Claude account. You carry a message across and bring the answer back, and we guide you each time.</p>
        <div className="row">
          {(['chatgpt', 'claude'] as const).map((a) => {
            const on = settings.way === 'paste' && settings.chatApp === a
            return (
              <button key={a} className={on ? 'primary' : ''} aria-pressed={on} onClick={() => onChange({ ...settings, way: 'paste', chatApp: a })}>
                Use {CHAT_APPS[a].name}
              </button>
            )
          })}
        </div>
      </section>
      <section className={settings.way === 'key' && settings.apiKey ? 'way chosen' : 'way'}>
        <h3>Do it automatically</h3>
        <p>No copying, and your whole book can be read at once. Needs a paid Claude key, and usually costs a few cents a chapter.</p>
        {keyOpen || settings.way === 'key' ? (
          <ConnectClaude settings={settings} onChange={onChange} />
        ) : settings.apiKey ? (
          <button onClick={() => onChange({ ...settings, way: 'key' })}>Use my Claude key</button>
        ) : (
          <button onClick={() => setKeyOpen(true)}>Set up a Claude key</button>
        )}
      </section>
    </div>
  )
}

function ConnectClaude({ settings, onChange }: Props) {
  const [key, setKey] = useState('')
  const [state, setState] = useState<'idle' | 'checking'>('idle')
  const [error, setError] = useState('')
  if (settings.apiKey) {
    return (
      <div className="connected">
        <p>
          <strong>Claude is connected.</strong> Your key ends in {settings.apiKey.slice(-4)}.
        </p>
        <button onClick={() => onChange({ ...settings, apiKey: '', way: null })}>Disconnect</button>
      </div>
    )
  }
  const save = async () => {
    setState('checking')
    setError('')
    try {
      await checkKey(key.trim())
      onChange({ ...settings, apiKey: key.trim(), way: 'key' })
    } catch (e) {
      setError((e as Error).message)
    }
    setState('idle')
  }
  return (
    <form
      className="connect"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <ol>
        <li>
          Open{' '}
          <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer">
            platform.claude.com
          </a>{' '}
          and sign up. This is separate from a Claude chat account or subscription.
        </li>
        <li>Add a little credit under Billing. Five dollars goes a long way.</li>
        <li>Under API keys, create a key and copy it. It starts with “sk-ant-”.</li>
        <li>Paste it here.</li>
      </ol>
      <label>
        Your key
        <input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="primary" disabled={!key.trim() || state === 'checking'}>
        {state === 'checking' ? 'Checking…' : 'Connect Claude'}
      </button>
      <p className="quiet">The key is kept on this device only. Treat it like a password.</p>
    </form>
  )
}

interface Direction {
  books: { id: string; title: string; notes: string }[]
  onOpen: (id: string) => void
}

function Version() {
  const { ready, check } = use(UpdateContext)
  const [state, setState] = useState<'idle' | 'looking' | 'newest' | 'found' | 'offline'>('idle')
  const look = async () => {
    setState('looking')
    setState(await check().then((found) => (found ? 'found' : 'newest'), () => 'offline' as const))
  }
  return (
    <section>
      <h3>About this app</h3>
      <p>Version {VERSION}</p>
      {!ready && (
        <button disabled={state === 'looking'} onClick={() => void look()}>
          {state === 'looking' ? 'Looking…' : 'Check for an update'}
        </button>
      )}
      <p className="quiet" role="status">
        {state === 'newest' && 'You have the newest version.'}
        {state === 'found' && !ready && 'A new version is downloading. A button to switch to it will appear in a moment.'}
        {state === 'offline' && 'Could not check. Make sure you are connected to the internet.'}
      </p>
    </section>
  )
}

export function SettingsDialog({ settings, onChange, onClose, direction }: Props & { onClose: () => void; direction?: Direction }) {
  return (
    <Dialog title="Settings" onClose={onClose}>
      <section>
        <h3>How you get help</h3>
        <ChooseHelp settings={settings} onChange={onChange} />
      </section>
      {!!direction?.books.length && (
        <section>
          <h3>Editorial direction</h3>
          <p>The editing instructions your editor follows. Each book has its own, and you can bring them over from ChatGPT.</p>
          <ul className="links">
            {direction.books.map((b) => (
              <li key={b.id}>
                <button onClick={() => direction.onOpen(b.id)}>
                  <span>
                    <strong>{b.title}</strong>
                    <span className="quiet clamp">{b.notes.trim() || 'No instructions yet'}</span>
                  </span>
                  <Icon name="next" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {settings.way === 'key' && <fieldset>
        <legend>Which Claude to use</legend>
        {(Object.keys(MODELS) as ModelChoice[]).map((m) => (
          <label key={m} className="choice">
            <input type="radio" name="model" checked={settings.model === m} onChange={() => onChange({ ...settings, model: m })} />
            <span>
              <strong>{MODELS[m].label}</strong>
              <br />
              {MODELS[m].note}
            </span>
          </label>
        ))}
      </fieldset>}
      <section>
        <h3>Your privacy</h3>
        <p>
          Your books are stored on this device, not on a website. With a free account, only what you paste is shared, and that company’s own settings decide whether it may learn from your chats. With a Claude key, the chapter or book you choose is sent to Anthropic, who keep it for a limited time under their{' '}
          <a href="https://www.anthropic.com/legal/privacy" target="_blank" rel="noreferrer">
            privacy policy
          </a>
          . Nothing is sent until you tap a button that says so.
        </p>
      </section>
      <Version />
    </Dialog>
  )
}
