import { SETTINGS_PATHS, type AppRow } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { errText, req } from '../../api'
import { formatRelative } from '../../lib/format'
import { Sec } from '../../pages/common'
import { SettingRow } from '../../pages/settingRow'
import { askConfirm, Banner, Button, Checkbox, Field, SegmentedControl, Select, Spinner, Switch } from '../../ui'

// Client types for /api/apps/librarybackup (server: packages/server/src/plugins/librarybackup).
type Schedule = 'off' | 'daily' | 'weekly'
type Config = { enabled: boolean; accountId: string | null; bots: string[] | null; crews: boolean; schedule: Schedule }
type Run = { startedAt: number; finishedAt: number; ok: boolean; account?: string; uploaded: number; skipped: number; failed: number; removed: number; error?: string }
type RestoreRun = { at: number; scope: string; restored: number; unchanged: number; copies: number; failed: number; error?: string }
type State = {
  config: Config; running: boolean; lastRun?: Run; lastRestore?: RestoreRun
  accounts: { id: string; email: string; label?: string; invalid: boolean; canWrite: boolean }[]
  bots: { id: string; name: string }[]
}
type RemoteItem = { id: string; type: 'file' | 'canvas' | 'doc'; path: string; title: string; size: number; modified: number }
type Remote = { scope: string; kind: 'bot' | 'crew'; name: string; updatedAt: number; items: RemoteItem[] }
type Restored = { restored: number; unchanged: number; copies: number; failed: number; items: { path: string; outcome: string; as?: string; error?: string }[] }

const base = '/api/apps/librarybackup'
const api = {
  get: () => req<State>('GET', base),
  save: (c: Config) => req<State>('PUT', base, c),
  run: () => req<State>('POST', `${base}/run`, {}),
  remote: () => req<Remote[]>('GET', `${base}/remote`),
  restore: (b: { scope: string; into?: string; itemId?: string }) => req<Restored>('POST', `${base}/restore`, b),
}
const SCHEDULES: { value: Schedule; label: string }[] = [{ value: 'off', label: 'Off' }, { value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }]

const restoredText = (r: Restored) => {
  const parts = [`${r.restored} restored`, `${r.unchanged} already up to date`, ...(r.copies ? [`${r.copies} kept beside a newer local copy as "(restored)"`] : []), ...(r.failed ? [`${r.failed} failed`] : [])]
  const bad = r.items.find((i) => i.outcome === 'failed')
  return `${parts.join(', ')}.${bad ? ` ${bad.path}: ${bad.error}` : ''}`
}

function RestorePanel({ bots, enabled }: { bots: State['bots']; enabled: boolean }) {
  const [remote, setRemote] = useState<Remote[] | null>(null)
  const [into, setInto] = useState<Record<string, string>>({})
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const load = async () => {
    setBusy(true); setMsg(null)
    try { setRemote(await api.remote()) } catch (e) { setMsg({ ok: false, text: errText(e) }) } finally { setBusy(false) }
  }
  const target = (r: Remote) => into[r.scope] ?? (r.kind === 'bot' ? (bots.find((b) => `bot:${b.id}` === r.scope)?.id ?? '') : r.scope.slice('crew:'.length))
  const restore = async (r: Remote, item?: RemoteItem) => {
    const to = target(r)
    const toName = bots.find((b) => b.id === to)?.name ?? r.name
    if (!(await askConfirm({ title: item ? `Restore ${item.title}?` : `Restore ${r.name}'s Library?`, body: `Into ${toName}. Items that are newer here are never overwritten: the backup copy is saved beside them with "(restored)" in the name.`, confirmLabel: 'Restore' }))) return
    setBusy(true); setMsg(null)
    try { setMsg({ ok: true, text: restoredText(await api.restore({ scope: r.scope, into: to, ...(item ? { itemId: item.id } : {}) })) }) } catch (e) { setMsg({ ok: false, text: errText(e) }) } finally { setBusy(false) }
  }
  return (
    <div className="stack">
      <strong>Restore from Drive</strong>
      <span className="row gap"><Button size="sm" disabled={busy || !enabled} loading={busy && !remote} onClick={() => void load()}>{remote ? 'Refresh' : 'Show what is in Drive'}</Button></span>
      {!enabled && <span className="hint">Turn on Library backup and choose its account to see what is in Drive.</span>}
      {remote && !remote.length && <span className="hint">No Library backup in this account's Drive yet.</span>}
      {remote?.map((r) => (
        <div key={r.scope} className="card stack">
          <span className="row gap"><span>{r.name}</span><span className="hint">{r.items.length} items, backed up {formatRelative(r.updatedAt, Date.now())}</span></span>
          {r.kind === 'bot' && (
            <Field label="Restore into">{(id) => <Select id={id} label="Restore into" value={target(r)} placeholder="Choose a Bot" options={bots.map((b) => ({ value: b.id, label: b.name }))} onChange={(v) => setInto({ ...into, [r.scope]: v })} />}</Field>
          )}
          <span className="row gap">
            <Button size="sm" variant="primary" disabled={busy || !target(r)} onClick={() => void restore(r)}>Restore all</Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen(open === r.scope ? null : r.scope)}>{open === r.scope ? 'Hide items' : 'Pick one item'}</Button>
          </span>
          {open === r.scope && (
            <ul className="stack">{r.items.map((i) => (
              <li key={i.id} className="row gap"><span className="mono">{i.path}</span><Button size="sm" variant="ghost" disabled={busy || !target(r)} onClick={() => void restore(r, i)}>Restore</Button></li>
            ))}</ul>
          )}
        </div>
      ))}
      {msg && <span className={`badge ${msg.ok ? 'ok' : 'bad'} pre-wrap`} role="status">{msg.text}</span>}
    </div>
  )
}

/** Settings > Connections > Library backup (also the plugin's app page in Dev mode): the owner's switch, account, Bots and schedule; Back up now; status; restore. */
export function LibraryBackupView({ setting }: { plugin?: AppRow; onChanged?(): void; setting?: string }) {
  const [st, setSt] = useState<State | null>(null)
  const [cfg, setCfg] = useState<Config | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api.get().then((s) => { setSt(s); setCfg(s.config) }).catch((e) => setErr(errText(e))), [])
  useEffect(() => { void load() }, [load])
  if (!st || !cfg) return <Sec title="Library backup" setting={setting}>{err ? <Banner kind="error" onRetry={() => { setErr(null); void load() }}>{err}</Banner> : <Spinner label="Loading…" />}</Sec>

  const act = async (fn: () => Promise<string | void>) => {
    setBusy(true); setErr(null); setNote(null)
    try { const m = await fn(); if (m) setNote(m) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const set = (p: Partial<Config>) => setCfg({ ...cfg, ...p })
  const usable = st.accounts.filter((a) => !a.invalid)
  const acct = st.accounts.find((a) => a.id === cfg.accountId)
  const picked = new Set(cfg.bots ?? st.bots.map((b) => b.id))
  const toggleBot = (id: string, on: boolean) => { const next = new Set(picked); if (on) next.add(id); else next.delete(id); set({ bots: [...next] }) }
  const r = st.lastRun

  return (
    <Sec title="Library backup" setting={setting}>
      <p className="hint desc">Copies each Bot's Library (files, canvases and crew files) into a "Tabs Backup" folder in your Google Drive, so it survives a lost computer. Only what changed is uploaded. Off by default.</p>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {!usable.length && <Banner kind="info">Connect a Google account in {SETTINGS_PATHS.google} first.</Banner>}
      <div className="stack gap-3">
        <SettingRow label="Back up Library to Google Drive"><Switch label="Back up Library to Google Drive" checked={cfg.enabled} onChange={(v) => set({ enabled: v })} /></SettingRow>
        <Field label="Google account">
          {(id) => <Select id={id} label="Google account" value={cfg.accountId ?? ''} placeholder="Choose an account" options={st.accounts.map((a) => ({ value: a.id, label: a.label ? `${a.email} (${a.label})` : a.email, disabled: a.invalid }))} onChange={(v) => set({ accountId: v || null })} />}
        </Field>
        {acct && !acct.canWrite && <Banner kind="warn">{acct.email} can't write to Drive yet. In {SETTINGS_PATHS.google}, set Drive to Full for it and grant access.</Banner>}
        <div className="stack">
          <Checkbox label="All Bots" checked={cfg.bots === null} onChange={(v) => set({ bots: v ? null : st.bots.map((b) => b.id) })} />
          {cfg.bots !== null && st.bots.map((b) => <Checkbox key={b.id} label={b.name} checked={picked.has(b.id)} onChange={(v) => toggleBot(b.id, v)} />)}
          <Checkbox label="Crew (shared) files" checked={cfg.crews} onChange={(v) => set({ crews: v })} />
        </div>
        <Field label="Back up automatically">{() => <SegmentedControl label="Back up automatically" value={cfg.schedule} options={SCHEDULES} onChange={(v) => set({ schedule: v })} />}</Field>
        <span className="row gap">
          <Button variant="primary" disabled={busy} loading={busy && !st.running} onClick={() => void act(async () => { const s = await api.save(cfg); setSt(s); setCfg(s.config); return 'Saved.' })}>Save</Button>
          <Button disabled={busy || st.running || !st.config.enabled} onClick={() => void act(async () => { const s = await api.run(); setSt(s); return s.lastRun?.ok ? 'Backup finished.' : undefined })}>Back up now</Button>
        </span>
        {note && <span className="badge ok" role="status">{note}</span>}
      </div>
      <div className="stack">
        <strong>Last backup</strong>
        {r ? (
          <>
            <span className="row gap"><span className={`badge ${r.ok ? 'ok' : 'bad'}`}>{r.ok ? 'ok' : 'problem'}</span><span className="hint">{formatRelative(r.finishedAt, Date.now())}{r.account ? ` to ${r.account}` : ''}</span></span>
            <span className="hint">{r.uploaded} uploaded, {r.skipped} unchanged, {r.removed} moved to _removed, {r.failed} failed</span>
            {r.error && <span className="hint pre-wrap">Last error: {r.error}</span>}
          </>
        ) : <span className="hint">Never</span>}
        {st.lastRestore && <span className="hint">Last restore {formatRelative(st.lastRestore.at, Date.now())}: {st.lastRestore.error ?? `${st.lastRestore.restored} restored, ${st.lastRestore.copies} copies, ${st.lastRestore.failed} failed`}</span>}
      </div>
      <RestorePanel bots={st.bots} enabled={st.config.enabled && !!st.config.accountId} />
    </Sec>
  )
}
LibraryBackupView.showWhenNotReady = true
