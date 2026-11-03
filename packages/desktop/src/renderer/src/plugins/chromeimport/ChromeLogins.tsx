import type { ChromeLogin } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api } from '../../api'
import { useApp } from '../../context'
import { requestPane } from '../../lib/bus'
import { confirmRevoke, groupByBot, loginLine, needsRenew, requestRenew } from '../../lib/chromeimport'
import { ErrorBanner } from '../../pages/common'
import { askConfirm, EmptyState, useNow } from '../../ui'

/** Settings › Computer › Logins: every Bot's imported logins in one list. Revoke here; Renew opens that Bot's Computer tab on the picker. */
export function ChromeLogins() {
  const { select } = useApp()
  const now = useNow(30_000)
  const [rows, setRows] = useState<ChromeLogin[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const reload = () => api.chromeGrantsAll().then(setRows).catch(setErr)
  useEffect(() => { void reload() }, [])
  const revoke = async (l: ChromeLogin) => {
    if (!await askConfirm({ title: 'Revoke login?', body: confirmRevoke(l.site), confirmLabel: 'Revoke', danger: true })) return
    setBusy(true)
    try { await api.chromeRevoke(l.id); await reload() } catch (e) { setErr(e) } finally { setBusy(false) }
  }
  const renew = (l: ChromeLogin) => { requestRenew(l.agentId, l.site); select(l.agentId); requestPane('Computer') }
  return (
    <div className="stack">
      <ErrorBanner error={err} onRetry={() => { setErr(null); void reload() }} onDismiss={() => setErr(null)} />
      {rows && rows.length === 0 && <EmptyState title="No logins yet" desc="Import a site's login from a Bot's Computer tab." />}
      {groupByBot(rows ?? []).map((g) => (
        <div key={g.agentId}>
          <strong>{g.agentName}</strong>
          <ul className="list compact" aria-label={`Logins for ${g.agentName}`}>
            {g.rows.map((l) => (
              <li key={l.id} className="item-col">
                <div><strong>{l.site}</strong><div className="hint">{loginLine(l, now)}</div></div>
                <div className="row gap">
                  {needsRenew(l) && <button className="btn sm" onClick={() => renew(l)}>Renew</button>}
                  <button className="btn sm danger" disabled={busy} onClick={() => void revoke(l)}>Revoke</button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}
