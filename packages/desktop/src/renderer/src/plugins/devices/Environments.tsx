import type { BackendView, DiagReport, RouteProbe } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../../api'
import { hostOf, statusLabel, statusOf, useBackends, type Status } from '../../lib/backends'
import { Sec } from '../../pages/common'
import { Banner, Button, Dialog, Field } from '../../ui'
import { t } from '../../../../shared/i18n'

/** Move item `i` by `d` places (a new array; unchanged when it would fall off either end). */
export function moveItem<T>(list: readonly T[], i: number, d: number): T[] {
  const j = i + d
  if (j < 0 || j >= list.length) return [...list]
  const out = [...list]
  ;[out[i], out[j]] = [out[j]!, out[i]!]
  return out
}

/** This computer on the left, every server it knows on the right; the line shows whether it answers. */
function EnvMap({ list, status }: { list: readonly BackendView[]; status: ReturnType<typeof useBackends>['status'] }) {
  const h = Math.max(60, list.length * 36 + 12)
  return (
    <svg role="img" aria-label={t('Map of this computer and its servers')} width="100%" viewBox={`0 0 420 ${h}`} style={{ maxWidth: 420 }}>
      <circle cx="40" cy={h / 2} r="10" fill="var(--accent)" />
      <text x="40" y={h / 2 + 28} textAnchor="middle" fontSize="11" fill="var(--text-2)">{t('This computer')}</text>
      {list.map((b, i) => {
        const y = 24 + i * 36
        const st = statusOf(status, b.id)
        const color = st === 'online' ? 'var(--ok)' : st === 'offline' ? 'var(--bad)' : 'var(--border-strong)'
        return (
          <g key={b.id}>
            <line x1="50" y1={h / 2} x2="250" y2={y} stroke={color} strokeWidth="2" />
            <circle cx="260" cy={y} r="7" fill={color} />
            <text x="276" y={y + 4} fontSize="12" fill="var(--text)">{b.name.slice(0, 28)}{b.pinned ? t(' (pinned)') : ''}</text>
          </g>
        )
      })}
    </svg>
  )
}

function CheckDialog({ b, onClose }: { b: BackendView; onClose(): void }) {
  const [rep, setRep] = useState<DiagReport | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const go = (): void => { setBusy(true); setErr(null); setRep(null); setCopied(false); window.desktop.diagnoseBackend!(b.id).then(setRep).catch((e) => setErr(errText(e))).finally(() => setBusy(false)) }
  useEffect(go, []) // eslint-disable-line react-hooks/exhaustive-deps
  const icon = { ok: 'OK', fail: 'Failed', skip: 'Skipped' } as const
  return (
    <Dialog title={`Check connection: ${b.name}`} size="md" onClose={onClose} footer={<>
      <Button variant="ghost" disabled={busy} onClick={go}>{t('Run again')}</Button>
      <Button disabled={!rep} onClick={() => { if (rep) void navigator.clipboard.writeText(rep.text).then(() => setCopied(true)) }}>{copied ? t('Copied') : t('Copy report')}</Button>
    </>}>
      {busy && <p className="hint" role="status">{t('Checking…')}</p>}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {rep && (
        <div className="stack gap">
          <ol className="plain stack gap">
            {rep.stages.map((s) => (
              <li key={s.id} className="row gap-3">
                <span className={`badge ${s.status === 'ok' ? 'ok' : s.status === 'fail' ? 'bad' : ''}`}>{icon[s.status]}</span>
                <div className="grow stack"><span className="item-title">{s.label}</span><span className="hint">{s.detail}</span></div>
              </li>
            ))}
          </ol>
          <span className="hint mono">{t('Trace {traceId}', { traceId: rep.traceId })}</span>
        </div>
      )}
    </Dialog>
  )
}

function AddressesDialog({ b, onClose, onSaved }: { b: BackendView; onClose(): void; onSaved(): void }) {
  const [addrs, setAddrs] = useState<string[]>([b.url, ...b.routes])
  const [draft, setDraft] = useState('')
  const [probes, setProbes] = useState<RouteProbe[] | null>(null)
  const [best, setBest] = useState<string | undefined>()
  const [err, setErr] = useState<string | null>(null)
  const test = () => { setProbes(null); window.desktop.probeRoutes!(b.id).then((r) => { setProbes(r.probes); setBest(r.best) }).catch((e) => setErr(errText(e))) }
  const save = async () => {
    const r = await window.desktop.setBackendRoutes!(b.id, addrs).catch((e) => ({ ok: false, error: errText(e) }))
    if (!r.ok) return setErr(r.error ?? 'Could not save')
    onSaved(); onClose()
  }
  const add = () => { const t = draft.trim(); if (t && !addrs.includes(t)) setAddrs([...addrs, t]); setDraft('') }
  return (
    <Dialog title={`Addresses: ${b.name}`} size="md" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" onClick={() => void save()}>{t('Save')}</Button></>}>
      <p className="hint">{t('Tabs tries every address when it starts and connects by the fastest one. The first address is the preferred one: it stays unless another is clearly faster. Saved addresses apply on the next start.')}</p>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <ul className="plain stack gap">
        {addrs.map((a, i) => {
          const p = probes?.find((x) => x.url === a)
          return (
            <li key={a} className="row gap-3">
              <span className="grow mono">{a}</span>
              {p && <span className={`badge ${p.ok ? 'ok' : 'bad'}`}>{p.ok ? `${p.rttMs} ms` : t('No answer')}{best === a ? t(' · used') : ''}</span>}
              <Button size="sm" variant="ghost" aria-label={`Move ${a} up`} disabled={i === 0} onClick={() => setAddrs(moveItem(addrs, i, -1))}>{t('Up')}</Button>
              <Button size="sm" variant="ghost" aria-label={`Move ${a} down`} disabled={i === addrs.length - 1} onClick={() => setAddrs(moveItem(addrs, i, 1))}>{t('Down')}</Button>
              <Button size="sm" variant="ghost" aria-label={`Remove ${a}`} disabled={addrs.length === 1} onClick={() => setAddrs(addrs.filter((x) => x !== a))}>{t('Remove')}</Button>
            </li>
          )
        })}
      </ul>
      <Field label={t('Add an address')}>{(id) => <input id={id} value={draft} placeholder={t('https://my-server.example.com')} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />}</Field>
      <div className="row gap"><Button size="sm" disabled={!draft.trim()} onClick={add}>{t('Add')}</Button><Button size="sm" variant="ghost" onClick={test}>{t('Test speed')}</Button></div>
    </Dialog>
  )
}

/** Settings > Serving > Environments: every server this computer knows, with a map, pinning, the MCP address, Check connection and addresses. */
export function Environments({ setting, again = 0 }: { setting?: string; again?: number }) {
  const { list, status, refresh, reload } = useBackends()
  useEffect(() => { if (again) { reload(); refresh() } }, [again, reload, refresh])
  const [check, setCheck] = useState<BackendView | null>(null)
  const [addrs, setAddrs] = useState<BackendView | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const d = window.desktop
  if (!d.diagnoseBackend) return null
  return (
    <Sec title={t('Environments')} setting={setting}>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {list.length > 1 && <div><EnvMap list={list} status={status} /></div>}
      <ul className="plain stack gap">
        {list.map((b) => {
          const st: Status = statusOf(status, b.id)
          return (
            <li key={b.id} className="row gap-3" data-env={b.id}>
              <span className={`dot ${st === 'online' ? 'ok' : 'idle'}`} role="img" aria-label={statusLabel(st)} />
              <div className="grow stack">
                <span className="item-title">{b.name}{b.pinned ? t(' · Pinned') : ''}</span>
                <span className="hint">{b.kind === 'local' ? t('This computer’s own server') : `${hostOf(b.url)}${b.routes.length ? ` · ${b.routes.length + 1} addresses` : ''}`} · {statusLabel(st)}</span>
                <span className="hint mono">{t('MCP {mcpUrl}', { mcpUrl: b.mcpUrl })}</span>
              </div>
              <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(b.mcpUrl).then(() => { setCopied(b.id); setTimeout(() => setCopied((c) => (c === b.id ? null : c)), 1500) })}>{copied === b.id ? t('Copied') : t('Copy MCP URL')}</Button>
              <Button size="sm" variant="ghost" onClick={() => setCheck(b)}>{t('Check connection')}</Button>
              {b.kind === 'remote' && <Button size="sm" variant="ghost" onClick={() => setAddrs(b)}>{t('Addresses')}</Button>}
              <Button size="sm" variant="ghost" onClick={() => void d.pinBackend!(b.id, !b.pinned).then(reload).catch((e) => setErr(errText(e)))}>{b.pinned ? t('Unpin') : t('Pin')}</Button>
            </li>
          )
        })}
      </ul>
      {check && <CheckDialog b={check} onClose={() => setCheck(null)} />}
      {addrs && <AddressesDialog b={addrs} onClose={() => setAddrs(null)} onSaved={() => { reload(); refresh() }} />}
    </Sec>
  )
}
