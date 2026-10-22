import type { AppRow } from '@grokbot/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { AddMcpDialog } from '../components/apps/AddMcpDialog'
import { AppDetail } from '../components/apps/AppDetail'
import { AppIcon } from '../components/apps/AppIcon'
import { pillOf } from '../lib/apps'
import { groupSettingsApps } from '../lib/plugins'
import { SkeletonList } from '../ui'
import { ErrorBanner } from './common'

function Row({ r, onOpen }: { r: AppRow; onOpen(): void }) {
  const p = pillOf(r)
  return (
    <li className="plug-row">
      <AppIcon icon={r.icon} name={r.name} size={36} />
      <button type="button" className="plug-main" onClick={onOpen}>
        <span className="row gap wrap"><strong className="truncate">{r.name}</strong><span className={`badge ${p.tone}`}>{p.label}</span></span>
        <span className="hint truncate">{r.description || r.account?.label}</span>
      </button>
      <button type="button" className="btn ghost sm" aria-label={`Open ${r.name}`} onClick={onOpen}>›</button>
    </li>
  )
}

/** Settings > Apps: connected services and accounts (sign in, add accounts, per-Bot use) and MCP servers. Uses the same detail as the Apps view. */
export function SettingsAppsPage() {
  const [rows, setRows] = useState<AppRow[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [dialog, setDialog] = useState(false)
  const load = useCallback(() => { setErr(null); api.apps().then(setRows).catch((e) => { setErr(e); setRows((r) => r ?? []) }) }, [])
  useEffect(load, [load])

  const cur = open ? rows?.find((r) => r.id === open) : undefined
  if (cur) return <AppDetail row={cur} onBack={() => setOpen(null)} onChanged={load} />
  const g = groupSettingsApps(rows ?? [])
  const list = (r: AppRow[]) => <ul className="list">{r.map((x) => <Row key={x.id} r={x} onOpen={() => setOpen(x.id)} />)}</ul>

  return (
    <section className="sec" aria-label="Apps">
      <h2 className="sec-title">Apps</h2>
      <p className="hint">Connected services and accounts, such as Google Workspace: sign in, add accounts and choose which Bots use them.</p>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      {rows === null ? <SkeletonList rows={4} /> : (
        <>
          <section className="stack gap" aria-label="Accounts">
            <h3 className="sec-title">Accounts</h3>
            {g.accounts.length ? list(g.accounts) : <p className="hint">No account apps yet.</p>}
          </section>
          <section className="stack gap" aria-label="MCP servers">
            <div className="row gap"><h3 className="sec-title grow">MCP servers</h3><button type="button" className="btn" onClick={() => setDialog(true)}>Add server</button></div>
            {g.mcp.length > 0 && list(g.mcp)}
          </section>
        </>
      )}
      {dialog && <AddMcpDialog onClose={() => setDialog(false)} onAdded={(id) => { setDialog(false); load(); setOpen(id) }} />}
    </section>
  )
}
