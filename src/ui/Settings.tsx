import { use, useEffect, useState } from 'react'
import { checkKey, MODELS } from '../lib/ai'
import type { ModelChoice, Settings } from '../types'
import { CHAT_APPS } from '../lib/paste'
import { Dialog, Icon } from './common'
import { latestVersion, UpdateContext, VERSION, type Version } from './update'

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

function VersionSection() {
  const { apply } = use(UpdateContext)
  const [latest, setLatest] = useState<Version | 'looking' | 'offline'>('looking')
  const [updating, setUpdating] = useState(false)
  const look = () => {
    setLatest('looking')
    latestVersion().then(setLatest, () => setLatest('offline'))
  }
  useEffect(look, [])
  const newer = typeof latest === 'object' && latest.number !== VERSION.number
  return (
    <section>
      <h3>App version</h3>
      <dl className="versions">
        <dt>Your version</dt>
        <dd>
          <strong>{VERSION.number}</strong> <span className="quiet">{VERSION.built}</span>
        </dd>
        <dt>Latest version</dt>
        <dd>
          {typeof latest === 'object' ? (
            <>
              <strong>{latest.number}</strong> <span className="quiet">{latest.built}</span>
            </>
          ) : (
            <span className="quiet">{latest === 'looking' ? 'Looking…' : 'Could not check'}</span>
          )}
        </dd>
      </dl>
      <p role="status">
        {newer && 'A newer version is ready for you.'}
        {typeof latest === 'object' && !newer && 'You have the latest version.'}
        {latest === 'offline' && 'Make sure you are connected to the internet, then check again.'}
      </p>
      <div className="row">
        {newer ? (
          <button
            className="primary"
            disabled={updating}
            onClick={() => {
              setUpdating(true)
              void apply()
            }}
          >
            {updating ? 'Updating…' : 'Update now'}
          </button>
        ) : (
          <button disabled={latest === 'looking'} onClick={look}>
            Check again
          </button>
        )}
      </div>
      <p className="quiet">Updating reopens the app. Your books and settings stay as they are.</p>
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
      <VersionSection />
    </Dialog>
  )
}
