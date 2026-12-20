import { useEffect, useState } from 'react'
import { api, type HookCfg, type HookDelivery } from '../../api'
import { ErrorBanner } from '../../pages/common'
import { formatRelative } from '../../lib/format'
import { Button, Dialog, Field, Select } from '../../ui'
import { t } from '../../../../shared/i18n'
import { SecretSourceInput } from '../secrets/SecretSourceInput'

type Filter = NonNullable<HookCfg['filters']>[number]
const OPS: { value: Filter['op']; label: string }[] = [
  { value: 'eq', get label() { return t('equals') } }, { value: 'ne', get label() { return t('does not equal') } }, { value: 'contains', get label() { return t('contains') } },
  { value: 'startsWith', get label() { return t('starts with') } }, { value: 'in', get label() { return t('is one of (comma list)') } }, { value: 'exists', get label() { return t('exists') } },
]
const PRESETS = [
  { value: 'none', get label() { return t('Custom') } },
  { value: 'github', get label() { return t('GitHub (X-Hub-Signature-256)') } },
  { value: 'b64', get label() { return t('Base64 in X-Signature') } },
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
    <Dialog title={t('Webhook settings')} size="lg" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" loading={busy} disabled={!cfg} onClick={save}>{t('Save')}</Button></>}>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      {cfg && <div className="stack">
        <Field label={t('What the run is told')}>{(fid) => <textarea id={fid} className="textarea" rows={4} maxLength={4000} placeholder={t('Empty = the request body. Slots: {{body.x}} {{headers.x}} {{query.x}} {{body}} {{request}}')} value={cfg.template ?? ''} onChange={(e) => set({ template: e.target.value })} />}</Field>
        <div className="hint">{t('Values from the request are marked as data, so a sender cannot give your Bot orders.')}</div>
        <Field label={t('Signature check')}>{(fid) => <Select id={fid} label={t('Signature check')} value={preset(cfg)} onChange={applyPreset} options={PRESETS} />}</Field>
        <div className="row gap">
          <Field label={t('Header')}>{(fid) => <input id={fid} className="input" value={cfg.hmacHeader ?? ''} placeholder={t('x-hub-signature-256')} onChange={(e) => set({ hmacHeader: e.target.value || undefined })} />}</Field>
          <Field label={t('Prefix')}>{(fid) => <input id={fid} className="input" value={cfg.hmacPrefix ?? ''} placeholder={t('sha256=')} onChange={(e) => set({ hmacPrefix: e.target.value || undefined })} />}</Field>
          <Field label={t('Encoding')}>{(fid) => <Select id={fid} label={t('Encoding')} value={cfg.hmacEncoding ?? 'hex'} onChange={(v) => set({ hmacEncoding: v as 'hex' | 'base64' })} options={[{ value: 'hex', label: t('Hex') }, { value: 'base64', label: t('Base64') }]} />}</Field>
        </div>
        <Field label={cfg.hmac && !clear ? t('Shared secret (set; type to replace)') : t('Shared secret')}>{(fid) => <div className="row gap"><SecretSourceInput id={fid} label={t('Shared secret')} value={secret} onChange={setSecret} input={(p) => <input id={fid} className="input grow" type="password" autoComplete="off" value={p.value} placeholder={cfg.hmac && !clear ? t('Saved') : t('Empty = no signature check')} onChange={(e) => p.onChange(e.target.value)} />} />{cfg.hmac && <Button size="sm" onClick={() => setClear(!clear)}>{clear ? t('Keep') : t('Remove')}</Button>}</div>}</Field>
        <div className="stack">
          <div className="row"><strong className="grow">{t('Only run when')}</strong><Button size="sm" disabled={(cfg.filters?.length ?? 0) >= 16} onClick={() => set({ filters: [...(cfg.filters ?? []), { path: 'body.', op: 'eq', value: '' }] })}>{t('Add filter')}</Button></div>
          {(cfg.filters ?? []).map((f, i) => (
            <div className="row gap" key={i}>
              <input className="input grow" aria-label={t('Path')} placeholder={t('body.action or headers.x-github-event or body.items[].name')} value={f.path} onChange={(e) => setFilter(i, { path: e.target.value })} />
              <Select label={t('Operator')} value={f.op} onChange={(v) => setFilter(i, { op: v as Filter['op'] })} options={OPS} />
              {f.op !== 'exists' && <input className="input grow" aria-label={t('Value')} value={f.value ?? ''} onChange={(e) => setFilter(i, { value: e.target.value })} />}
              <Button size="sm" onClick={() => set({ filters: (cfg.filters ?? []).filter((_, j) => j !== i) })}>{t('Remove')}</Button>
            </div>
          ))}
        </div>
        <Field label={t('Ignore repeats (path of a delivery id, kept 7 days)')}>{(fid) => <input id={fid} className="input" placeholder={t('headers.x-github-delivery')} value={cfg.dedupePath ?? ''} onChange={(e) => set({ dedupePath: e.target.value || undefined })} />}</Field>
        <div className="row gap">
          <Field label={t('Merge bursts into one run (seconds, 0 or 10-3600)')}>{(fid) => <input id={fid} className="input" type="number" min={0} max={3600} value={cfg.coalesceSec ?? ''} placeholder={t('0 = off')} onChange={(e) => set({ coalesceSec: num(e.target.value) })} />}</Field>
          <Field label={t('Merge per (path, empty = all)')}>{(fid) => <input id={fid} className="input" placeholder={t('body.pull_request.number')} value={cfg.coalescePath ?? ''} onChange={(e) => set({ coalescePath: e.target.value || undefined })} />}</Field>
          <Field label={t('Skip held requests older than (seconds)')}>{(fid) => <input id={fid} className="input" type="number" min={0} max={86400} value={cfg.skipOlderSec ?? ''} placeholder={t('0 = never')} onChange={(e) => set({ skipOlderSec: num(e.target.value) })} />}</Field>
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
    <Dialog title={t('Webhook deliveries')} size="lg" onClose={onClose} footer={<Button variant="ghost" onClick={onClose}>{t('Close')}</Button>}>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      {rows?.length === 0 && <div className="hint">{t('Nothing has been sent to this link yet.')}</div>}
      <div className="stack">
        {rows?.map((d, i) => (
          <details key={i} className="item-col">
            <summary className="row gap"><span className="grow">{d.outcome.replace(/_/g, ' ')}</span><span className="hint">{t('signature {signature}', { signature: d.signature })}</span><span className="hint">{formatRelative(d.at, Date.now())}</span></summary>
            {d.prompt && <><div className="hint">{t('What the run was told')}</div><pre className="mono">{d.prompt}</pre></>}
            <div className="hint">{t('Headers and query')}</div><pre className="mono">{JSON.stringify({ headers: d.headers, query: d.query }, null, 2)}</pre>
            <div className="hint">{t('Body')}</div><pre className="mono">{d.body}</pre>
          </details>
        ))}
      </div>
    </Dialog>
  )
}
