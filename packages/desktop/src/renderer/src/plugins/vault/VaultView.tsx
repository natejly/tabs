import type { AppRow } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, errText } from '../../api'
import { useApp } from '../../context'
import { formatRelative } from '../../lib/format'
import { askBadge, fieldsBody, KIND_FIELDS, KIND_LABELS, logLine, parseSites, showFor, type LogRow, type SecretBody, type SecretKind, type SecretRow, type VaultTool } from './lib'
import { ErrorBanner, Sec } from '../../pages/common'
import { Banner, EmptyState, Field, Modal, Select, Switch, Button, Checkbox } from '../../ui'
import { useSecretProviders } from '../secrets/SecretSourceInput'
import { Icon } from '../../components/icons'

const KINDS = Object.keys(KIND_LABELS) as SecretKind[]
const SLUG = /^[a-z0-9_-]{1,40}$/

/** Add / edit. The value lives only in this component's state, is never shown back, and is dropped on submit and on unmount. */
function SecretDialog({ secret, tools, onClose, onSaved }: { secret?: SecretRow; tools: VaultTool[]; onClose(): void; onSaved(): void }) {
  const [name, setName] = useState(secret?.name ?? '')
  const [kind, setKind] = useState<SecretKind>(secret?.kind ?? 'api_key')
  const [value, setValue] = useState('')
  const [fieldVals, setFieldVals] = useState<Record<string, string>>({})
  const [fromOp, setFromOp] = useState(secret?.source === 'op')
  const [ref, setRef] = useState(secret?.ref ?? '')
  const [provider, setProvider] = useState(secret?.provider ?? '')
  const providers = useSecretProviders()
  const [opOk, setOpOk] = useState<boolean | null>(null)
  const [replace, setReplace] = useState(!secret || secret.source === 'op')
  const [shown, setShown] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set(secret?.tools ?? []))
  const [sites, setSites] = useState(secret?.sites.join(', ') ?? '')
  const [note, setNote] = useState(secret?.note ?? '')
  const [free, setFree] = useState(secret?.useWithoutAsking ?? false)
  const [fp, setFp] = useState(secret?.touchid ?? false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => () => { setValue(''); setFieldVals({}) }, [])
  useEffect(() => { if (fromOp && opOk === null) api.vaultOp().then((r) => setOpOk(r.installed)).catch(() => setOpOk(false)) }, [fromOp, opOk])

  const defs = KIND_FIELDS[kind]
  const card = kind === 'card'
  const needTouch = card || fp
  const toggle = (n: string) => setPicked((s) => { const x = new Set(s); x.has(n) ? x.delete(n) : x.add(n); return x })
  const valid = SLUG.test(name) && (!replace || (defs ? !!fieldsBody(fieldVals) : fromOp ? ref.startsWith('op://') : value.length > 0))

  const save = async () => {
    setBusy(true); setErr(null)
    const body: SecretBody = { name, kind, tools: [...picked], sites: parseSites(sites), note, useWithoutAsking: needTouch ? false : free, touchid: needTouch, ...(!replace ? {} : defs ? { fields: fieldsBody(fieldVals) ?? {} } : fromOp ? { source: 'op' as const, ref, provider } : { value }) }
    setValue(''); setFieldVals({}) // the values leave React state before the request goes out
    try {
      if (!secret) await api.saveSecret(body)
      else {
        try { await api.updateSecret(secret.id, body) } catch (e) {
          // Loosening a Touch ID secret needs a fresh proof: prompt, then retry once with it.
          if (!(e instanceof ApiError && e.status === 403 && /Touch ID/.test(e.message)) || !window.desktop.touchid) throw e
          await api.updateSecret(secret.id, { ...body, ...(await window.desktop.touchid.authorize(secret.id, `Tabs: lower the protection on ${secret.name}`)) })
        }
      }
      onSaved()
    } catch (e) {
      setErr(errText(e)) // the message comes from the server and never echoes the value
      setReplace(true)
    } finally { setBusy(false) }
  }

  return (
    <Modal title={secret ? `Edit ${secret.name}` : 'Add secret'} onClose={onClose} footer={
      <><Button onClick={onClose}>Cancel</Button><Button disabled={busy || !valid} loading={busy} onClick={() => void save()} variant="primary">Save</Button></>
    }>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <Field label="Name" error={name && !SLUG.test(name) ? 'Use a-z, 0-9, - or _ (up to 40)' : undefined}>
        {(id) => <input id={id} className="input" value={name} placeholder="github" autoComplete="off" spellCheck={false} onChange={(e) => setName(e.target.value.toLowerCase())} />}
      </Field>
      <p className="hint">The Bot writes <span className="mono">{`{{vault:${name || 'name'}${defs ? '.field' : ''}}}`}</span> where the secret goes{defs ? ', or fills a field into its browser' : ''}.</p>
      <Field label="Kind">
        {(id) => <select id={id} className="select" value={kind} onChange={(e) => { const k = e.target.value as SecretKind; setKind(k); setFieldVals({}); if (k !== secret?.kind) setReplace(true); if (KIND_FIELDS[k]) setFromOp(false) }}>{KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}</select>}
      </Field>
      {!defs && (
        <div className="row gap"><Switch label="From 1Password" checked={fromOp} onChange={(v) => { setFromOp(v); if (v) setReplace(true) }} /><span>From 1Password</span></div>
      )}
      {fromOp && !defs ? (
        <>
          {providers.length > 0 && <Field label="Account">{(id) => <Select id={id} label="Account" value={provider} options={[{ value: '', label: '1Password app on this Mac' }, ...providers.map((p) => ({ value: p.name, label: p.name }))]} onChange={setProvider} />}</Field>}
          <Field label="1Password reference">
            {(id) => <input id={id} className="input mono" value={ref} placeholder="op://Private/GitHub/password" autoComplete="off" spellCheck={false} onChange={(e) => setRef(e.target.value.trim())} />}
          </Field>
          <p className="hint">{opOk === false ? 'The 1Password CLI (op) is not installed or not signed in. Install it and turn on its desktop app integration.' : 'Read with the op command each time it is used. Tabs never stores the value.'}</p>
        </>
      ) : defs && replace ? (
        <fieldset className="stack">
          <legend className="hint">{KIND_LABELS[kind]} details</legend>
          {defs.map((d) => (
            <Field key={d.key} label={d.label}>
              {(id) => <input id={id} className="input mono" type={d.secret && !shown ? 'password' : 'text'} value={fieldVals[d.key] ?? ''} autoComplete="off" spellCheck={false} onChange={(e) => setFieldVals((v) => ({ ...v, [d.key]: e.target.value }))} />}
            </Field>
          ))}
          {defs.some((d) => d.secret) && <Button type="button" onClick={() => setShown((v) => !v)} aria-pressed={shown} size="sm">{shown ? 'Hide' : 'Show'}</Button>}
        </fieldset>
      ) : (
        <Field label="Value">
          {(id) => replace ? (
            <div className="row gap">
              <input id={id} className="input grow mono" type={shown ? 'text' : 'password'} value={value} autoComplete="off" spellCheck={false} onChange={(e) => setValue(e.target.value)} />
              <Button type="button" onClick={() => setShown((v) => !v)} aria-pressed={shown}>{shown ? 'Hide' : 'Show'}</Button>
            </div>
          ) : (
            <div className="row gap"><span id={id} className="hint grow">Unchanged {secret?.hint}{secret?.fields ? ` (${secret.fields.join(', ')})` : ''}</span><Button type="button" onClick={() => setReplace(true)}>Replace</Button></div>
          )}
        </Field>
      )}
      <fieldset className="stack vault-tools"><legend className="hint">Allowed tools</legend>
        {tools.map((t) => (
          <Checkbox key={t.name} checked={picked.has(t.name)} onChange={() => toggle(t.name)} label={<><span className="mono">{t.name}</span>{!t.site && <span className="hint">no site check</span>}</>} />
        ))}
        {!tools.length && <span className="hint">No tool can take secrets yet.</span>}
        <span className="hint">None selected means no tool can use it yet.</span>
      </fieldset>
      <Field label="Allowed sites">
        {(id) => <input id={id} className="input" value={sites} placeholder="api.github.com, *.example.com (empty = any)" autoComplete="off" spellCheck={false} onChange={(e) => setSites(e.target.value)} />}
      </Field>
      <Field label="Note for the Bot (optional)">
        {(id) => <input id={id} className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />}
      </Field>
      <div className="row gap"><Switch label="Use without asking" checked={needTouch ? false : free} disabled={needTouch} onChange={setFree} /><span>Use without asking</span></div>
      <div className="row gap"><Switch label="Require Touch ID" checked={needTouch} disabled={card} onChange={setFp} /><span>Require Touch ID</span></div>
      {card && <p className="hint">Cards always need Touch ID.</p>}
    </Modal>
  )
}

function Row({ s, canReveal, onEdit, onDeleted, onError }: { s: SecretRow; canReveal: boolean; onEdit(): void; onDeleted(): void; onError(e: unknown): void }) {
  const [confirm, setConfirm] = useState(false)
  const [value, setValue] = useState<string | null>(null)
  const cancel = useRef<() => void>()
  useEffect(() => () => cancel.current?.(), [])
  const badge = askBadge(s)
  const del = async () => {
    if (!confirm) { setConfirm(true); return }
    try { await api.deleteSecret(s.id); onDeleted() } catch (e) { onError(e) }
  }
  const reveal = async () => {
    try { cancel.current = showFor(setValue, await window.desktop.touchid!.reveal(s.id, `Tabs: show ${s.name}`)) } catch (e) { onError(e) }
  }
  return (
    <li className="vault-row">
      <Icon name="lock" size={16} />
      <div className="grow stack">
        <span className="row gap wrap"><strong>{s.name}</strong><span className="badge">{KIND_LABELS[s.kind]}</span>{s.source === 'op' && <span className="badge">1Password</span>}{s.hint && <span className="mono hint">{s.hint}</span>}
          {badge === 'touchid' && <span className="badge warn"><Icon name="fingerprint" size={12} /> Touch ID</span>}
          {badge === 'free' && <span className="badge ok">Use without asking</span>}
          {badge === 'ask' && <span className="badge">Asks each time</span>}</span>
        <span className="chip-row">
          {s.tools.length === 0 && <span className="badge warn">no tools yet</span>}
          {s.tools.map((t) => <span key={t} className="badge mono">{t}</span>)}
          {s.sites.map((h) => <span key={h} className="badge mono">{h}</span>)}
        </span>
        {s.fields && <span className="hint">Fields: {s.fields.join(', ')}</span>}
        <span className="hint">{s.lastUsedAt ? `Used ${formatRelative(s.lastUsedAt, Date.now())}` : 'Never used'}{s.note ? ` · ${s.note}` : ''}</span>
        {value !== null && <span className="mono vault-reveal" role="status" style={{ whiteSpace: 'pre-wrap' }}>{value}</span>}
        {confirm && <span className="hint" role="status">Tasks that use {`{{vault:${s.name}}}`} will fail.</span>}
      </div>
      <div className="row gap">
        {canReveal && <Button aria-label={`Reveal ${s.name}`} onClick={() => void reveal()} variant="ghost" size="sm"><Icon name="fingerprint" size={14} /></Button>}
        <Button onClick={onEdit} size="sm">Edit</Button>
        {confirm
          ? <><Button onClick={() => void del()} variant="danger" size="sm">Delete {s.name}</Button><Button onClick={() => setConfirm(false)} size="sm">Keep</Button></>
          : <Button onClick={() => void del()} variant="danger" size="sm">Delete</Button>}
      </div>
    </li>
  )
}

/** Recent vault events, loaded when opened. Names, tools, sites and fields only. */
function AccessLog() {
  const [rows, setRows] = useState<LogRow[] | null>(null)
  const [failed, setFailed] = useState(false)
  const load = () => api.vaultLog(50).then((r) => { setRows(r); setFailed(false) }).catch(() => setFailed(true))
  return (
    <details className="vault-log" onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) void load() }}>
      <summary>Access log</summary>
      {failed && <p className="hint">Couldn't load the log.</p>}
      {rows && rows.length === 0 && <p className="hint">Nothing yet.</p>}
      {rows && rows.length > 0 && (
        <ul className="list">{rows.map((r) => (
          <li key={r.id} className="row gap"><span className="grow">{logLine(r)}{r.authorizedBy && r.kind === 'vault_use' ? <span className="hint"> · {r.authorizedBy}</span> : null}</span><span className="hint">{r.agentName ?? 'You'} · {formatRelative(r.ts, Date.now())}</span></li>
        ))}</ul>
      )}
    </details>
  )
}

export function VaultView({ setting }: { plugin: AppRow; setting?: string }) {
  const { devMode } = useApp()
  const [rows, setRows] = useState<SecretRow[] | null>(null)
  const [tools, setTools] = useState<VaultTool[]>([])
  const [err, setErr] = useState<unknown>(null)
  const [dlg, setDlg] = useState<'new' | SecretRow | null>(null)
  const [touch, setTouch] = useState(false)
  const load = useCallback(() => {
    api.vault().then(setRows).catch((e) => { setErr(e); setRows((r) => r ?? []) })
    api.vaultTools().then(setTools).catch(() => setTools([]))
  }, [])
  useEffect(load, [load])
  useEffect(() => { window.desktop.touchid?.available().then(setTouch).catch(() => setTouch(false)) }, [])
  return (
    <Sec title="Secrets" setting={setting} actions={<Button onClick={() => setDlg('new')} variant="primary"><Icon name="plus" size={14} /> Add secret</Button>}>
      <p className="hint">The Bot can use these without ever seeing them. Turn Vault on for a Bot under "Used by".</p>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      {rows && rows.length === 0 && <EmptyState title="No secrets yet" />}
      {rows && rows.length > 0 && (
        <ul className="list">{rows.map((s) => <Row key={s.id} s={s} canReveal={touch} onEdit={() => setDlg(s)} onDeleted={load} onError={setErr} />)}</ul>
      )}
      {devMode && <AccessLog />}
      {dlg && <SecretDialog secret={dlg === 'new' ? undefined : dlg} tools={tools} onClose={() => setDlg(null)} onSaved={() => { setDlg(null); load() }} />}
    </Sec>
  )
}
