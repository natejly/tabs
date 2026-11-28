import type { ProviderInfo } from '@boathouse/protocol'
import { useState } from 'react'
import { api, errText } from '../api'
import { keyState } from '../lib/providerStates'
import { askConfirm, Field, Button } from '../ui'
import { providerRemoveCopy } from '../lib/undoDelete'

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
              <option value="">Other (enter its address)</option>
              {PRESETS.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
            </select>
          )}
        </Field>
      )}
      <Field label="Name">{(fid) => <input id={fid} value={name} maxLength={60} placeholder="For example, OpenRouter" onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label="Address" error={url && !validUrl(url) ? 'The address must start with http:// or https://' : undefined}>
        {(fid) => <input id={fid} value={baseUrl} placeholder="https://api.example.com/v1" spellCheck={false} onChange={(e) => setBaseUrl(e.target.value)} />}
      </Field>
      {insecure(url) && <p className="hint">This address is not https, so the key would travel unencrypted. Only use it on a network you trust.</p>}
      <Field label="API key">
        {(fid) => <input id={fid} type="password" autoComplete="off" value={key} placeholder={keep ? 'Leave blank to keep the saved key' : 'Optional for local servers'} onChange={(e) => setKey(e.target.value)} />}
      </Field>
      <div className="row gap">
        <Button type="button" disabled={busy || !validUrl(url)} loading={busy} onClick={test} size="sm">Test connection</Button>
        <Button type="button" disabled={busy || !name.trim() || !validUrl(url)} onClick={() => run(() => onSubmit({ name: name.trim(), baseUrl: url, key: key.trim() }))} variant="primary" size="sm">{submitLabel}</Button>
        {onCancel && <Button type="button" disabled={busy} onClick={onCancel} variant="ghost" size="sm">Cancel</Button>}
      </div>
      {!busy && (!name.trim() || !validUrl(url)) && <p className="hint" data-testid="provider-why">{formWhy(name, url)}</p>}
      {note && <div className={note.ok ? 'hint' : 'error-text'} role={note.ok ? 'status' : 'alert'}>{note.text}</div>}
    </div>
  )
}

/** Why Add and Test are greyed out. */
export function formWhy(name: string, url: string): string {
  const needName = !name.trim(), needUrl = !url.trim()
  if (needName && needUrl) return 'Enter a name and an address to continue.'
  if (needName) return 'Enter a name to add the provider.'
  if (needUrl) return "Enter the provider's address to continue."
  return 'Fix the address to continue. It must start with http:// or https://.'
}

/** "Add another provider": a form behind one button. */
export function AddProvider({ reload }: { reload(): Promise<unknown> }) {
  const [open, setOpen] = useState(false)
  if (!open) return <div className="row gap"><Button type="button" onClick={() => setOpen(true)} size="sm">Add another provider</Button></div>
  return (
    <div className="card" role="group" aria-label="Add another provider" data-setting="models.custom-providers">
      <strong>Add another provider</strong>
      <p className="hint">Works with most other AI services (OpenRouter, Groq, Together, Mistral and more). Pick one or enter its address.</p>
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
    if (!(await askConfirm({ ...providerRemoveCopy(p.name, who), danger: true }))) return
    await api.removeCustomProvider(p.id, true)
  })
  const k = keyState(p)
  return (
    <div className="key-row" role="group" aria-label={p.name}>
      <div className="row gap"><strong className="grow">{p.name}</strong><span className={`badge ${k.badge.cls}`.trim()}>{k.badge.text}</span></div>
      <div className="hint"><span className="mono">{p.baseUrl}</span> · {k.line ?? 'No key'}</div>
      {p.error && <div className="error-text" role="alert">{p.error}</div>}
      {editing ? (
        <ProviderForm id={p.id} init={{ name: p.name, baseUrl: p.baseUrl ?? '' }} keep={!!p.last4} submitLabel="Save" onCancel={() => setEditing(false)}
          onSubmit={async (v) => { await api.editCustomProvider(p.id, { name: v.name, baseUrl: v.baseUrl, ...(v.key ? { key: v.key } : {}) }); await reload(); setEditing(false) }} />
      ) : (
        <>
          {!p.connected && <p className="hint">{p.name} didn't list its models, so type one exactly as the provider names it, then press Add model.</p>}
          {!p.connected && (
            <div className="row gap">
              <input aria-label={`Model name for ${p.name}`} className="grow" placeholder="Model name, exactly as the provider lists it" value={model} onChange={(e) => setModel(e.target.value)} />
              <Button type="button" disabled={busy || !model.trim()} onClick={() => run(async () => { await api.addCustomModel(p.id, model.trim()); setModel('') })} size="sm">Add model</Button>
            </div>
          )}
          <div className="row gap">
            <Button type="button" disabled={busy} onClick={() => setEditing(true)} size="sm">Edit</Button>
            <Button type="button" disabled={busy} onClick={remove} variant="danger" size="sm">Remove</Button>
          </div>
        </>
      )}
      {note && <div className={note.ok ? 'hint' : 'error-text'} role={note.ok ? 'status' : 'alert'}>{note.text}</div>}
    </div>
  )
}
