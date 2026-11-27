import type { ProviderInfo } from '@boathouse/protocol'
import { useState } from 'react'
import { api, errText } from '../api'
import { askConfirm, Field } from '../ui'

/** Common OpenAI-compatible endpoints. Picking one only fills the name and address below; both stay editable. */
const PRESETS: { name: string; url: string }[] = [
  { name: 'OpenRouter', url: 'https://openrouter.ai/api/v1' },
  { name: 'Groq', url: 'https://api.groq.com/openai/v1' },
  { name: 'Together', url: 'https://api.together.xyz/v1' },
  { name: 'Mistral', url: 'https://api.mistral.ai/v1' },
  { name: 'DeepSeek', url: 'https://api.deepseek.com/v1' },
  { name: 'xAI', url: 'https://api.x.ai/v1' },
  { name: 'Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { name: 'LM Studio', url: 'http://localhost:1234/v1' },
  { name: 'Ollama', url: 'http://localhost:11434/v1' },
]

/** Plain-text http to a non-local host sends the key unencrypted. */
export function insecure(url: string): boolean {
  try { const u = new URL(url); return u.protocol === 'http:' && !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(u.hostname) } catch { return false }
}
const validUrl = (url: string) => { try { return /^https?:$/.test(new URL(url).protocol) } catch { return false } }

type Note = { ok: boolean; text: string } | null

/** The name, address and key fields shared by Add and Edit. `keep` = a key is already saved (blank leaves it). */
function ProviderForm({ id, init, keep, submitLabel, onSubmit, onCancel }: {
  id?: string
  init?: { name: string; baseUrl: string }
  keep?: boolean
  submitLabel: string
  onSubmit(v: { name: string; baseUrl: string; key: string }): Promise<void>
  onCancel?(): void
}) {
  const [name, setName] = useState(init?.name ?? '')
  const [baseUrl, setBaseUrl] = useState(init?.baseUrl ?? '')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<Note>(null)
  const url = baseUrl.trim()
  const run = async (fn: () => Promise<void>) => { setBusy(true); setNote(null); try { await fn() } catch (e) { setNote({ ok: false, text: errText(e) }) } finally { setBusy(false) } }
  const test = () => run(async () => {
    const r = await api.testCustomProvider({ baseUrl: url, ...(key.trim() ? { key: key.trim() } : {}), ...(id ? { id } : {}) })
    setNote(r.ok ? { ok: true, text: r.models.length ? `Connected. ${r.models.length} models found.` : 'Connected, but it listed no models. You can add a model by ID after saving.' } : { ok: false, text: r.error })
  })
  return (
    <div className="stack gap">
      {!init && (
        <Field label="Start from">
          {(fid) => (
            <select id={fid} defaultValue="" onChange={(e) => { const p = PRESETS.find((x) => x.name === e.target.value); if (p) { setName(p.name); setBaseUrl(p.url) } }}>
              <option value="">Custom endpoint</option>
              {PRESETS.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
            </select>
          )}
        </Field>
      )}
      <Field label="Name">{(fid) => <input id={fid} value={name} maxLength={60} placeholder="My provider" onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label="Base URL" error={url && !validUrl(url) ? 'The address must start with http:// or https://' : undefined}>
        {(fid) => <input id={fid} value={baseUrl} placeholder="https://api.example.com/v1" spellCheck={false} onChange={(e) => setBaseUrl(e.target.value)} />}
      </Field>
      {insecure(url) && <p className="hint">This address is not https, so the key would travel unencrypted. Only use it on a network you trust.</p>}
      <Field label="API key">
        {(fid) => <input id={fid} type="password" autoComplete="off" value={key} placeholder={keep ? 'Leave blank to keep the saved key' : 'Optional for local servers'} onChange={(e) => setKey(e.target.value)} />}
      </Field>
      <div className="row gap">
        <button type="button" className="btn sm" disabled={busy || !validUrl(url)} aria-busy={busy} onClick={test}>Test connection</button>
        <button type="button" className="btn sm primary" disabled={busy || !name.trim() || !validUrl(url)} onClick={() => run(() => onSubmit({ name: name.trim(), baseUrl: url, key: key.trim() }))}>{submitLabel}</button>
        {onCancel && <button type="button" className="btn sm ghost" disabled={busy} onClick={onCancel}>Cancel</button>}
      </div>
      {note && <div className={note.ok ? 'hint' : 'error-text'} role={note.ok ? 'status' : 'alert'}>{note.text}</div>}
    </div>
  )
}

/** "Add provider": a form behind one button. */
export function AddProvider({ reload }: { reload(): Promise<unknown> }) {
  const [open, setOpen] = useState(false)
  if (!open) return <div className="row gap"><button type="button" className="btn sm" onClick={() => setOpen(true)}>Add provider</button></div>
  return (
    <div className="card" role="group" aria-label="Add provider" data-setting="models.custom-providers">
      <strong>Add provider</strong>
      <p className="hint">Any service that speaks the OpenAI chat API. The key is stored encrypted and not shown again.</p>
      <ProviderForm submitLabel="Add provider" onCancel={() => setOpen(false)}
        onSubmit={async (v) => { await api.addCustomProvider({ name: v.name, baseUrl: v.baseUrl, ...(v.key ? { key: v.key } : {}) }); await reload(); setOpen(false) }} />
    </div>
  )
}

/** One saved custom provider: status, Edit, Remove, and a model-by-ID box when its model list could not be read. */
export function CustomProviderCard({ p, reload }: { p: ProviderInfo; reload(): Promise<unknown> }) {
  const [editing, setEditing] = useState(false)
  const [model, setModel] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<Note>(null)
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setNote(null); try { await fn(); await reload() } catch (e) { setNote({ ok: false, text: errText(e) }) } finally { setBusy(false) } }
  const remove = () => run(async () => {
    const u = await api.customProviderUsers(p.id)
    const who = [...u.bots.map((n) => `Bot ${n}`), ...u.settings]
    if (who.length && !(await askConfirm({ title: `Remove ${p.name}?`, body: `${who.join(', ')} use${who.length === 1 ? 's' : ''} it and will go back to the default model.`, confirmLabel: 'Remove', danger: true }))) return
    await api.removeCustomProvider(p.id, true)
  })
  const pill = p.connected ? <span className="badge ok">Connected</span> : p.error ? <span className="badge bad">Not working</span> : <span className="badge">Not connected</span>
  return (
    <div className="card" role="group" aria-label={p.name}>
      <div className="row gap"><strong className="grow">{p.name}</strong>{pill}</div>
      <div className="hint"><span className="mono">{p.baseUrl}</span>{p.last4 ? <> · Key <span className="mono">•••• {p.last4}</span></> : ' · No key'}{p.models.length ? ` · ${p.models.length} models` : ''}</div>
      {p.error && <div className="error-text" role="alert">{p.error}</div>}
      {editing ? (
        <ProviderForm id={p.id} init={{ name: p.name, baseUrl: p.baseUrl ?? '' }} keep={!!p.last4} submitLabel="Save" onCancel={() => setEditing(false)}
          onSubmit={async (v) => { await api.editCustomProvider(p.id, { name: v.name, baseUrl: v.baseUrl, ...(v.key ? { key: v.key } : {}) }); await reload(); setEditing(false) }} />
      ) : (
        <>
          {!p.connected && (
            <div className="row gap">
              <input aria-label={`Add a model to ${p.name} by ID`} className="grow" placeholder="Model ID, for example gpt-4o" value={model} onChange={(e) => setModel(e.target.value)} />
              <button type="button" className="btn sm" disabled={busy || !model.trim()} onClick={() => run(async () => { await api.addCustomModel(p.id, model.trim()); setModel('') })}>Add model</button>
            </div>
          )}
          <div className="row gap">
            <button type="button" className="btn sm" disabled={busy} onClick={() => setEditing(true)}>Edit</button>
            <button type="button" className="btn sm ghost danger" disabled={busy} onClick={remove}>Remove</button>
          </div>
        </>
      )}
      {note && <div className={note.ok ? 'hint' : 'error-text'} role={note.ok ? 'status' : 'alert'}>{note.text}</div>}
    </div>
  )
}
