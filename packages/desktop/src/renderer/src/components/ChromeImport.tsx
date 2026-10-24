import type { Agent, ChromeGrant } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { confirmForget, confirmRevoke, grantLine, WARNING } from '../lib/chromeimport'
import { ErrorBanner } from '../pages/common'
import { Banner, useNow } from '../ui'

/** Computer tab: logins already imported. The agent imports more from chat; this list is view-only aside from revoke. */
export function ChromeImport({ agent }: { agent: Agent }) {
  const now = useNow(30_000)
  const [grants, setGrants] = useState<ChromeGrant[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const reload = useCallback(() => api.chromeGrants(agent.id).then(setGrants).catch(setErr), [agent.id])
  useEffect(() => { void reload() }, [reload])
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); await reload() } catch (e) { setErr(e) } finally { setBusy(false) } }
  if (!err && grants && grants.length === 0) return null
  return (
    <section className="pane-section" aria-label="Chrome logins">
      <h3 className="pane-title">Chrome logins</h3>
      <div className="card">
        <ErrorBanner error={err} onRetry={() => { setErr(null); void reload() }} onDismiss={() => setErr(null)} />
        {grants && grants.length > 0 && (
          <>
            <Banner kind="warn">{WARNING}</Banner>
            <ul className="list compact" aria-label="Imported logins">
              {grants.map((g) => (
                <li key={g.id} className="item-col">
                  <div>
                    <strong>{g.site}</strong>{g.status !== 'active' && <> <span className="badge warn">{g.status === 'revoking' ? 'Removing' : 'Not there'}</span></>}
                    <div className="hint">{grantLine(g, now)}</div>
                  </div>
                  <div className="row gap">
                    <button className="btn sm danger" disabled={busy} onClick={() => { if (confirm(confirmRevoke(g.site))) void act(() => api.chromeRevoke(g.id)) }}>Revoke</button>
                  </div>
                </li>
              ))}
            </ul>
            <div className="row gap wrap">
              <button className="btn sm danger" disabled={busy} onClick={() => { if (confirm(confirmForget(grants.length))) void act(() => api.chromeForget(agent.id)) }}>Forget imported sessions</button>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
