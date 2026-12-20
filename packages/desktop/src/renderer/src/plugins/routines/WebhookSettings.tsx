import { useEffect, useState } from 'react'
import { api, type HookCfg, type HookDelivery } from '../../api'
import { ErrorBanner } from '../../pages/common'
import { formatRelative } from '../../lib/format'
import { Button, Dialog, Field, Select } from '../../ui'

type Filter = NonNullable<HookCfg['filters']>[number]
const OPS: { value: Filter['op']; label: string }[] = [
  { value: 'eq', label: 'equals' }, { value: 'ne', label: 'does not equal' }, { value: 'contains', label: 'contains' },
  { value: 'startsWith', label: 'starts with' }, { value: 'in', label: 'is one of (comma list)' }, { value: 'exists', label: 'exists' },
]
const PRESETS = [
  { value: 'none', label: 'Custom' },
  { value: 'github', label: 'GitHub (X-Hub-Signature-256)' },
  { value: 'b64', label: 'Base64 in X-Signature' },
]
const preset = (c: HookCfg) => (c.hmacHeader === 'x-hub-signature-256' && c.hmacPrefix === 'sha256=' ? 'github' : c.hmacEncoding === 'base64' ? 'b64' : 'none')
const num = (v: string) => (v === '' ? undefined : Math.max(0, Math.round(Number(v)) || 0))

/** What a webhook routine does with a request: template, signature, filters, repeats, coalescing. */
export function WebhookSettings({ id, onClose }: { id: string; onClose: () => void }) {
  const [cfg, setCfg] = useState<HookCfg | null>(null)
  const [secret, setSecret] = useState('')
  const [clear, setClear] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { void api.routineHook(id).then(setCfg).catch(setErr) }, [id])
  const set = (p: Partial<HookCfg>) => setCfg((c) => ({ ...c, ...p }))
  const setFilter = (i: number, p: Partial<Filter>) => set({ filters: (cfg?.filters ?? []).map((f, j) => (j === i ? { ...f, ...p } : f)) })
  const save = () => {
    if (!cfg) return
    setBusy(true)
    const { hmac: _h, ...rest } = cfg
    void api.saveRoutineHook(id, { ...rest, ...(clear ? { hmacSecret: '' } : secret ? { hmacSecret: secret } : {}) }).then(onClose).catch((e) => { setErr(e); setBusy(false) })
  }
  const applyPreset = (v: string) => set(v === 'github' ? { hmacHeader: 'x-hub-signature-256', hmacPrefix: 'sha256=', hmacEncoding: 'hex' } : v === 'b64' ? { hmacHeader: 'x-signature', hmacPrefix: '', hmacEncoding: 'base64' } : {})
  return (
    <Dialog title="Webhook settings" size="lg" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!cfg} onClick={save}>Save</Button></>}>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      {cfg && <div className="stack">
        <Field label="What the run is told">{(fid) => <textarea id={fid} className="textarea" rows={4} maxLength={4000} placeholder="Empty = the request body. Slots: {{body.x}} {{headers.x}} {{query.x}} {{body}} {{request}}" value={cfg.template ?? ''} onChange={(e) => set({ template: e.target.value })} />}</Field>
        <div className="hint">Values from the request are marked as data, so a sender cannot give your Bot orders.</div>
        <Field label="Signature check">{(fid) => <Select id={fid} label="Signature check" value={preset(cfg)} onChange={applyPreset} options={PRESETS} />}</Field>
        <div className="row gap">
          <Field label="Header">{(fid) => <input id={fid} className="input" value={cfg.hmacHeader ?? ''} placeholder="x-hub-signature-256" onChange={(e) => set({ hmacHeader: e.target.value || undefined })} />}</Field>
          <Field label="Prefix">{(fid) => <input id={fid} className="input" value={cfg.hmacPrefix ?? ''} placeholder="sha256=" onChange={(e) => set({ hmacPrefix: e.target.value || undefined })} />}</Field>
          <Field label="Encoding">{(fid) => <Select id={fid} label="Encoding" value={cfg.hmacEncoding ?? 'hex'} onChange={(v) => set({ hmacEncoding: v as 'hex' | 'base64' })} options={[{ value: 'hex', label: 'Hex' }, { value: 'base64', label: 'Base64' }]} />}</Field>
        </div>
        <Field label={cfg.hmac && !clear ? 'Shared secret (set; type to replace)' : 'Shared secret'}>{(fid) => <div className="row gap"><input id={fid} className="input grow" type="password" autoComplete="off" value={secret} placeholder={cfg.hmac && !clear ? 'Saved' : 'Empty = no signature check'} onChange={(e) => setSecret(e.target.value)} />{cfg.hmac && <Button size="sm" onClick={() => setClear(!clear)}>{clear ? 'Keep' : 'Remove'}</Button>}</div>}</Field>
        <div className="stack">
          <div className="row"><strong className="grow">Only run when</strong><Button size="sm" disabled={(cfg.filters?.length ?? 0) >= 16} onClick={() => set({ filters: [...(cfg.filters ?? []), { path: 'body.', op: 'eq', value: '' }] })}>Add filter</Button></div>
          {(cfg.filters ?? []).map((f, i) => (
            <div className="row gap" key={i}>
              <input className="input grow" aria-label="Path" placeholder="body.action or headers.x-github-event or body.items[].name" value={f.path} onChange={(e) => setFilter(i, { path: e.target.value })} />
              <Select label="Operator" value={f.op} onChange={(v) => setFilter(i, { op: v as Filter['op'] })} options={OPS} />
              {f.op !== 'exists' && <input className="input grow" aria-label="Value" value={f.value ?? ''} onChange={(e) => setFilter(i, { value: e.target.value })} />}
              <Button size="sm" onClick={() => set({ filters: (cfg.filters ?? []).filter((_, j) => j !== i) })}>Remove</Button>
            </div>
          ))}
        </div>
        <Field label="Ignore repeats (path of a delivery id, kept 7 days)">{(fid) => <input id={fid} className="input" placeholder="headers.x-github-delivery" value={cfg.dedupePath ?? ''} onChange={(e) => set({ dedupePath: e.target.value || undefined })} />}</Field>
        <div className="row gap">
          <Field label="Merge bursts into one run (seconds, 0 or 10-3600)">{(fid) => <input id={fid} className="input" type="number" min={0} max={3600} value={cfg.coalesceSec ?? ''} placeholder="0 = off" onChange={(e) => set({ coalesceSec: num(e.target.value) })} />}</Field>
          <Field label="Merge per (path, empty = all)">{(fid) => <input id={fid} className="input" placeholder="body.pull_request.number" value={cfg.coalescePath ?? ''} onChange={(e) => set({ coalescePath: e.target.value || undefined })} />}</Field>
          <Field label="Skip held requests older than (seconds)">{(fid) => <input id={fid} className="input" type="number" min={0} max={86400} value={cfg.skipOlderSec ?? ''} placeholder="0 = never" onChange={(e) => set({ skipOlderSec: num(e.target.value) })} />}</Field>
        </div>
      </div>}
    </Dialog>
  )
}

/** The last requests this webhook got and what happened to each. */
export function WebhookDeliveries({ id, onClose }: { id: string; onClose: () => void }) {
  const [rows, setRows] = useState<HookDelivery[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  useEffect(() => { void api.routineDeliveries(id).then(setRows).catch(setErr) }, [id])
  return (
    <Dialog title="Webhook deliveries" size="lg" onClose={onClose} footer={<Button variant="ghost" onClick={onClose}>Close</Button>}>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      {rows?.length === 0 && <div className="hint">Nothing has been sent to this link yet.</div>}
      <div className="stack">
        {rows?.map((d, i) => (
          <details key={i} className="item-col">
            <summary className="row gap"><span className="grow">{d.outcome.replace(/_/g, ' ')}</span><span className="hint">signature {d.signature}</span><span className="hint">{formatRelative(d.at, Date.now())}</span></summary>
            {d.prompt && <><div className="hint">What the run was told</div><pre className="mono">{d.prompt}</pre></>}
            <div className="hint">Headers and query</div><pre className="mono">{JSON.stringify({ headers: d.headers, query: d.query }, null, 2)}</pre>
            <div className="hint">Body</div><pre className="mono">{d.body}</pre>
          </details>
        ))}
      </div>
    </Dialog>
  )
}
