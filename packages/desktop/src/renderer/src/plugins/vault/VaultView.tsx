import type { AppRow } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, errText } from '../../api'
import { useApp } from '../../context'
import { formatRelative } from '../../lib/format'
import { askBadge, blankFields, fieldsBody, KIND_FIELDS, KIND_LABELS, logLine, parseSites, showFor, type LogRow, type SecretBody, type SecretKind, type SecretRow, type VaultTool } from './lib'
import { ErrorBanner, Sec } from '../../pages/common'
import { Banner, EmptyState, Field, Modal, Select, Skeleton, Switch, Button, Checkbox } from '../../ui'
import { useSecretProviders } from '../secrets/SecretSourceInput'
import { ImportLogins } from './ImportLogins'
import { Icon } from '../../components/icons'
import { isMac } from '../../components/ShortcutList'
import { t, t as tl } from '../../../../shared/i18n'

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
  const gone = blankFields(secret, kind, fieldVals)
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
    <Modal title={secret ? `Edit ${secret.name}` : t('Add secret')} onClose={onClose} footer={
      <><Button onClick={onClose}>{t('Cancel')}</Button><Button disabled={busy || !valid} loading={busy} onClick={() => void save()} variant="primary">{t('Save')}</Button></>
    }>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <Field label={t('Name')} error={name && !SLUG.test(name) ? 'Use a-z, 0-9, - or _ (up to 40)' : undefined}>
        {(id) => <input id={id} className="input" value={name} placeholder={t('github')} autoComplete="off" spellCheck={false} onChange={(e) => setName(e.target.value.toLowerCase())} />}
      </Field>
      <p className="hint">{t('The Bot writes')} <span className="mono">{`{{vault:${name || 'name'}${defs ? '.field' : ''}}}`}</span> {defs ? t('where the secret goes, or fills a field into its browser.') : t('where the secret goes.')}</p>
      <Field label={t('Kind')}>
        {(id) => <select id={id} className="select" value={kind} onChange={(e) => { const k = e.target.value as SecretKind; setKind(k); setFieldVals({}); if (k !== secret?.kind) setReplace(true); if (KIND_FIELDS[k]) setFromOp(false) }}>{KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}</select>}
      </Field>
      {!defs && (
        <div className="row gap"><Switch label={t('From 1Password')} checked={fromOp} onChange={(v) => { setFromOp(v); if (v) setReplace(true) }} /><span>{t('From 1Password')}</span></div>
      )}
      {fromOp && !defs ? (
        <>
          {providers.length > 0 && <Field label={t('Account')}>{(id) => <Select id={id} label={t('Account')} value={provider} options={[{ value: '', label: t('1Password app on this Mac') }, ...providers.map((p) => ({ value: p.name, label: p.name }))]} onChange={setProvider} />}</Field>}
          <Field label={t('1Password reference')}>
            {(id) => <input id={id} className="input mono" value={ref} placeholder={t('op://Private/GitHub/password')} autoComplete="off" spellCheck={false} onChange={(e) => setRef(e.target.value.trim())} />}
          </Field>
          <p className="hint">{opOk === false ? t('The 1Password CLI (op) is not installed or not signed in. Install it and turn on its desktop app integration.') : t('Read with the op command each time it is used. Tabs never stores the value.')}</p>
        </>
      ) : defs && replace ? (
        <fieldset className="stack">
          <legend className="hint">{t('{v0} details', { v0: KIND_LABELS[kind] })}</legend>
          {defs.map((d) => (
            <Field key={d.key} label={d.label}>
              {(id) => <input id={id} className="input mono" type={d.secret && !shown ? 'password' : 'text'} value={fieldVals[d.key] ?? ''} autoComplete="off" spellCheck={false} onChange={(e) => setFieldVals((v) => ({ ...v, [d.key]: e.target.value }))} />}
            </Field>
          ))}
          {gone.length > 0 && <p className="hint" role="status">{t('Saving replaces all of these. Left blank, so removed: {fields}.', { fields: gone.join(', ') })}</p>}
          {defs.some((d) => d.secret) && <Button type="button" onClick={() => setShown((v) => !v)} aria-pressed={shown} size="sm">{shown ? t('Hide') : t('Show')}</Button>}
        </fieldset>
      ) : (
        <Field label={t('Value')}>
          {(id) => replace ? (
            <div className="row gap">
              <input id={id} className="input grow mono" type={shown ? 'text' : 'password'} value={value} autoComplete="off" spellCheck={false} onChange={(e) => setValue(e.target.value)} />
              <Button type="button" onClick={() => setShown((v) => !v)} aria-pressed={shown}>{shown ? t('Hide') : t('Show')}</Button>
            </div>
          ) : (
            <div className="row gap"><span id={id} className="hint grow">{t('Unchanged {hint}{v1}', { hint: secret?.hint, v1: secret?.fields ? ` (${secret.fields.join(', ')})` : '' })}</span><Button type="button" onClick={() => setReplace(true)}>{t('Replace')}</Button></div>
          )}
        </Field>
      )}
      <fieldset className="stack vault-tools"><legend className="hint">{t('Allowed tools')}</legend>
        {tools.map((t) => (
          <Checkbox key={t.name} checked={picked.has(t.name)} onChange={() => toggle(t.name)} label={<><span className="mono">{t.name}</span>{!t.site && <span className="hint">{tl('no site check')}</span>}</>} />
        ))}
        {!tools.length && <span className="hint">{t('No tool can take secrets yet.')}</span>}
        <span className="hint">{t('None selected means no tool can use it yet.')}</span>
      </fieldset>
      <Field label={t('Allowed sites')}>
        {(id) => <input id={id} className="input" value={sites} placeholder={t('api.github.com, *.example.com (empty = any)')} autoComplete="off" spellCheck={false} onChange={(e) => setSites(e.target.value)} />}
      </Field>
      <Field label={t('Note for the Bot (optional)')}>
        {(id) => <input id={id} className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />}
      </Field>
      <div className="row gap"><Switch label={t('Use without asking')} checked={needTouch ? false : free} disabled={needTouch} onChange={setFree} /><span>{t('Use without asking')}</span></div>
      <div className="row gap"><Switch label={isMac() ? t('Require Touch ID') : t('Require a confirmation')} checked={needTouch} disabled={card} onChange={setFp} /><span>{isMac() ? t('Require Touch ID') : t('Require a confirmation')}</span></div>
      {card && <p className="hint">{isMac() ? t('Cards always need Touch ID.') : t('Cards always need a confirmation.')}</p>}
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
        <span className="row gap wrap"><strong>{s.name}</strong><span className="badge">{KIND_LABELS[s.kind]}</span>{s.source === 'op' && <span className="badge">{t('1Password')}</span>}{s.hint && <span className="mono hint">{s.hint}</span>}
          {badge === 'touchid' && <span className="badge warn"><Icon name="fingerprint" size={12} /> {isMac() ? t('Touch ID') : t('Confirms')}</span>}
          {badge === 'free' && <span className="badge ok">{t('Use without asking')}</span>}
          {badge === 'ask' && <span className="badge">{t('Asks each time')}</span>}</span>
        <span className="chip-row">
          {s.tools.length === 0 && <span className="badge warn">{t('no tools yet')}</span>}
          {s.tools.map((t) => <span key={t} className="badge mono">{t}</span>)}
          {s.sites.map((h) => <span key={h} className="badge mono">{h}</span>)}
        </span>
        {s.fields && <span className="hint">{t('Fields: {v0}', { v0: s.fields.join(', ') })}</span>}
        <span className="hint">{s.lastUsedAt ? `Used ${formatRelative(s.lastUsedAt, Date.now())}` : t('Never used')}{s.note ? ` · ${s.note}` : ''}</span>
        {value !== null && <span className="mono vault-reveal" role="status" style={{ whiteSpace: 'pre-wrap' }}>{value}</span>}
        {confirm && <span className="hint" role="status">{t('Tasks that use {v0} will fail.', { v0: `{{vault:${s.name}}}` })}</span>}
      </div>
      <div className="row gap">
        {canReveal && <Button aria-label={`Reveal ${s.name}`} onClick={() => void reveal()} variant="ghost" size="sm"><Icon name="fingerprint" size={14} /></Button>}
        <Button onClick={onEdit} size="sm">{t('Edit')}</Button>
        {confirm
          ? <><Button onClick={() => void del()} variant="danger" size="sm">{t('Delete {name}', { name: s.name })}</Button><Button onClick={() => setConfirm(false)} size="sm">{t('Keep')}</Button></>
          : <Button onClick={() => void del()} variant="danger" size="sm">{t('Delete')}</Button>}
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
      <summary>{t('Access log')}</summary>
      {failed && <p className="hint">{t('Couldn\'t load the log.')}</p>}
      {rows && rows.length === 0 && <p className="hint">{t('Nothing yet.')}</p>}
      {rows && rows.length > 0 && (
        <ul className="list">{rows.map((r) => (
          <li key={r.id} className="row gap"><span className="grow">{logLine(r)}{r.authorizedBy && r.kind === 'vault_use' ? <span className="hint"> · {r.authorizedBy}</span> : null}</span><span className="hint">{r.agentName ?? t('You')} · {formatRelative(r.ts, Date.now())}</span></li>
        ))}</ul>
      )}
    </details>
  )
}

const SEARCH_FROM = 10 // rows before the list gets a search field
const EMPTY_H = 64 // the "No secrets yet" box, kept while the list loads

export function VaultView({ setting }: { plugin: AppRow; setting?: string }) {
  const { devMode } = useApp()
  const [rows, setRows] = useState<SecretRow[] | null>(null)
  const [tools, setTools] = useState<VaultTool[]>([])
  const [err, setErr] = useState<unknown>(null)
  const [dlg, setDlg] = useState<'new' | SecretRow | null>(null)
  const [importing, setImporting] = useState(false)
  const [q, setQ] = useState('')
  const [touch, setTouch] = useState(false)
  const load = useCallback(() => {
    api.vault().then(setRows).catch((e) => { setErr(e); setRows((r) => r ?? []) })
    api.vaultTools().then(setTools).catch(() => setTools([]))
  }, [])
  useEffect(load, [load])
  useEffect(() => { window.desktop.touchid?.available().then(setTouch).catch(() => setTouch(false)) }, [])
  const find = q.trim().toLowerCase()
  const shown = (rows ?? []).filter((s) => !find || [s.name, s.note, ...s.sites].some((x) => x.toLowerCase().includes(find)))
  return (
    <Sec title={t('Secrets')} setting={setting} actions={<><Button onClick={() => setImporting(true)}>{t('Import logins…')}</Button><Button onClick={() => setDlg('new')} variant="primary"><Icon name="plus" size={14} /> {t('Add secret')}</Button></>}>
      <p className="hint">{t('Bots use these without seeing them. Turn Vault on in a Bot\'s settings, under Apps.')}</p>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      {!rows && <div aria-busy="true" style={{ height: EMPTY_H }}><Skeleton lines={1} /></div>}
      {rows && rows.length === 0 && <EmptyState title={t('No secrets yet')} />}
      {rows && (rows.length > SEARCH_FROM || find) && <input className="input" type="search" aria-label={t('Search secrets')} placeholder={t('Search secrets')} value={q} onChange={(e) => setQ(e.target.value)} />}
      {rows && rows.length > 0 && !shown.length && <p className="hint">{t('No secret matches that.')}</p>}
      {shown.length > 0 && (
        <ul className="list">{shown.map((s) => <Row key={s.id} s={s} canReveal={touch} onEdit={() => setDlg(s)} onDeleted={load} onError={setErr} />)}</ul>
      )}
      {devMode && <AccessLog />}
      {dlg && <SecretDialog secret={dlg === 'new' ? undefined : dlg} tools={tools} onClose={() => setDlg(null)} onSaved={() => { setDlg(null); load() }} />}
      {importing && <ImportLogins onClose={() => setImporting(false)} onImported={load} />}
    </Sec>
  )
}
