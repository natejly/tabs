import type { AppRow, ImsgPerson, ImsgRecipient } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { fixIt, permissionRows, personOptions, type ImsgPermissions, type PermRow } from '../../lib/imessage'
import { Banner, Combobox, Field, Switch } from '../../ui'
import { Icon } from '../icons'

const DOT = { ok: 'ok', missing: 'bad', unknown: 'warn', unavailable: 'idle' } as const
const STATE_LABEL = { ok: 'Allowed', missing: 'Not allowed yet', unknown: 'Not checked yet', unavailable: 'Unavailable' } as const

function PermissionRow({ row, hostApp }: { row: PermRow; hostApp?: string }) {
  const fix = fixIt(row, hostApp)
  return (
    <li className={`imsg-perm ${row.state}`}>
      <span className="row gap">
        <span className={`dot ${DOT[row.state]}`} aria-hidden="true" />
        <strong className="grow">{row.label}</strong>
        <span className="hint">{row.required}</span>
        <span className="hint" role="status">{STATE_LABEL[row.state]}</span>
      </span>
      {row.state === 'unknown' && row.key === 'automation' && <span className="hint">Checked the first time a text is sent, or when you press Check again.</span>}
      {fix && (
        <div className="card imsg-fix" role="group" aria-label={`Fix ${row.label}`}>
          <p className="hint">{fix.steps}</p>
          <button type="button" className="btn" onClick={() => void window.desktop.openPrivacyPane(fix.pane)}>{fix.button}</button>
        </div>
      )}
    </li>
  )
}

function AddRecipient({ onAdded }: { onAdded(): void }) {
  const [people, setPeople] = useState<ImsgPerson[] | null>(null)
  const [name, setName] = useState('')
  const [handle, setHandle] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { api.imessageContacts('').then((r) => setPeople(r.people)).catch((e) => { setPeople([]); setErr(errText(e)) }) }, [])
  const opts = personOptions(people ?? [])
  const person = opts.find((o) => o.label === name)?.person
  const handles = person?.handles ?? []
  const chosen = handles.length === 1 ? handles[0]! : handle
  const add = async () => {
    if (!person || !chosen) return
    setBusy(true); setErr(null)
    try { await api.addImessageRecipient({ handle: chosen, label: person.name }); setName(''); setHandle(''); onAdded() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="imsg-add stack">
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <Field label="Person">{(id) => <Combobox id={id} label="Person" value={name} options={opts.map((o) => o.label)} onChange={(v) => { setName(v); setHandle('') }} />}</Field>
      {handles.length > 1 && (
        <Field label="Number or email">{(id) => (
          <select id={id} className="select" value={handle} onChange={(e) => setHandle(e.target.value)}>
            <option value="">Pick one…</option>
            {handles.map((h) => <option key={h} value={h}>{h}</option>)}
          </select>
        )}</Field>
      )}
      <div><button type="button" className="btn primary" disabled={!person || !chosen || busy} aria-busy={busy} onClick={() => void add()}>Add</button></div>
    </div>
  )
}

/** Apps > Messages: permissions with fix-it cards, and the people the Bot may text. Shown even before the app is ready. */
export function MessagesView(_: { plugin: AppRow }) {
  const [perm, setPerm] = useState<ImsgPermissions | null>(null)
  const [recips, setRecips] = useState<ImsgRecipient[]>([])
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const loadRecips = useCallback(() => { api.imessageRecipients().then(setRecips).catch(() => setRecips([])) }, [])
  useEffect(() => {
    api.imessagePermissions().then(setPerm).catch((e) => { setPerm({ available: false }); setErr(errText(e)) })
    loadRecips()
  }, [loadRecips])

  const guard = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await fn() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const available = perm?.available === true
  const rows = permissionRows(perm?.status, available)

  return (
    <>
      <section className="sec" aria-label="Permissions">
        <h2 className="sec-title">Permissions</h2>
        {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
        {perm && !available && <div className="card imsg-off"><strong>Needs Boathouse running on your Mac</strong>{perm.hint && <span className="hint">{perm.hint}</span>}</div>}
        {perm && (
          <ul className={`list${available ? '' : ' imsg-greyed'}`} aria-label="Permission status">
            {rows.map((r) => <PermissionRow key={r.key} row={r} hostApp={perm.status?.hostApp} />)}
          </ul>
        )}
        <div className="row gap">
          <button type="button" className="btn" disabled={busy || !available} aria-busy={busy} onClick={() => void guard(async () => setPerm(await api.imessageCheck()))}>Check again</button>
          <span className="hint">Reading is local: texts reach the server only as results to Bots you enabled.</span>
        </div>
      </section>

      <section className="sec" aria-label="Allowed recipients">
        <h2 className="sec-title">Allowed recipients</h2>
        <p className="hint">A Bot can only text people on this list.</p>
        {recips.length === 0 ? <p className="hint">Nobody yet.</p> : (
          <ul className="list">
            {recips.map((r) => (
              <li key={r.id}>
                <span className="imsg-name stack"><strong className="truncate">{r.label}</strong><span className="hint mono truncate">{r.handle}</span></span>
                <span className="stack imsg-free">
                  <span className="row gap"><span>Send without asking</span>
                    <Switch label={`Send without asking to ${r.label}`} checked={r.withoutAsking} disabled={busy} onChange={(v) => void guard(async () => { await api.updateImessageRecipient(r.id, { withoutAsking: v }); loadRecips() })} /></span>
                  <span className="hint">Texts still wait 90 seconds so you can cancel.</span>
                </span>
                <button type="button" className="btn ghost sm" aria-label={`Remove ${r.label}`} disabled={busy} onClick={() => void guard(async () => { await api.deleteImessageRecipient(r.id); loadRecips() })}><Icon name="trash" size={14} /></button>
              </li>
            ))}
          </ul>
        )}
        {adding
          ? <AddRecipient onAdded={() => { setAdding(false); loadRecips() }} />
          : <div><button type="button" className="btn" disabled={!available} onClick={() => setAdding(true)}><Icon name="plus" size={14} /> Add</button></div>}
      </section>
    </>
  )
}
MessagesView.showWhenNotReady = true
