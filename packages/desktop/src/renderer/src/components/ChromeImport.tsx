import type { Agent, ChromeGrant, ChromeOrigin, ChromeProfile } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { confirmForget, confirmRevoke, grantLine, importLabel, KEYCHAIN, offered, ONLY_COOKIES, previewOf, profileLabel, reimportSites, resultLines, WARNING } from '../lib/chromeimport'
import { ErrorBanner } from '../pages/common'
import { askConfirm, Banner, Combobox, Field, Modal, useNow } from '../ui'

/** Computer tab: import logins from Chrome on this Mac, then revoke or re-import them. */
export function ChromeImport({ agent }: { agent: Agent }) {
  const now = useNow(30_000)
  const [grants, setGrants] = useState<ChromeGrant[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const reload = () => api.chromeGrants(agent.id).then(setGrants).catch(setErr)
  useEffect(() => { void reload() }, [agent.id])
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); await reload() } catch (e) { setErr(e) } finally { setBusy(false) } }
  const again = grants ? reimportSites(grants) : []
  const reimport = async () => {
    if (!again.length || !await askConfirm({ title: 'Re-import logins?', body: KEYCHAIN, confirmLabel: 'Re-import' })) return
    void act(() => api.chromeImport({ agentId: agent.id, sites: again }))
  }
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
                    <button className="btn sm danger" disabled={busy} onClick={() => void askConfirm({ title: 'Revoke login?', body: confirmRevoke(g.site), confirmLabel: 'Revoke', danger: true }).then((ok) => { if (ok) void act(() => api.chromeRevoke(g.id)) })}>Revoke</button>
                  </div>
                </li>
              ))}
            </ul>
            <div className="row gap wrap">
              <button className="btn sm" disabled={busy || !again.length} aria-busy={busy} onClick={reimport}>Re-import</button>
              <button className="btn sm danger" disabled={busy} onClick={() => void askConfirm({ title: 'Forget sessions?', body: confirmForget(grants.length), confirmLabel: 'Forget', danger: true }).then((ok) => { if (ok) void act(() => api.chromeForget(agent.id)) })}>Forget imported sessions</button>
            </div>
          </>
        )}
        <div><button className="btn sm" disabled={busy} onClick={() => setOpen(true)}>Import from Chrome…</button></div>
      </div>
      {open && <ImportDialog agentId={agent.id} granted={(grants ?? []).map((g) => g.site)} onClose={() => { setOpen(false); void reload() }} />}
    </section>
  )
}

function ImportDialog({ agentId, granted, onClose }: { agentId: string; granted: string[]; onClose(): void }) {
  const { devMode } = useApp()
  const now = useNow(60_000)
  const [ok, setOk] = useState(false)
  const [hint, setHint] = useState<string | null>(null)
  const [profile, setProfile] = useState('')
  const [profiles, setProfiles] = useState<ChromeProfile[]>([])
  const [origins, setOrigins] = useState<ChromeOrigin[]>([])
  const [chosen, setChosen] = useState<string[]>([])
  const [err, setErr] = useState<unknown>(null)
  const [running, setRunning] = useState(false)
  const [done, setDone] = useState<string[] | null>(null)
  useEffect(() => {
    let dead = false
    api.chromeStatus().then((s) => { if (!dead) { if (s.available) setOk(true); else setHint(s.hint || 'Not available yet') } }).catch((e) => { if (!dead) setErr(e) })
    return () => { dead = true }
  }, [])
  useEffect(() => {
    if (!ok) return
    let dead = false
    api.chromeOrigins(profile || undefined).then((o) => {
      if (dead) return
      setProfiles(o.profiles)
      setOrigins(o.origins)
      if (!profile && o.profiles[0]) setProfile(o.profiles[0].dir)
    }).catch((e) => { if (!dead) setErr(e) })
    return () => { dead = true }
  }, [ok, profile])
  const { labels, siteOf } = offered(origins, chosen, now)
  const rows = previewOf(origins, chosen, granted)
  const go = async () => {
    setRunning(true); setErr(null)
    try {
      const r = await api.chromeImport({ agentId, sites: rows.map((x) => x.site), ...(profile ? { profile } : {}) })
      const lines = resultLines(r)
      setDone(lines.length ? lines : ['Nothing was copied.'])
      setRunning(false)
    } catch (e) { setErr(e); setRunning(false) }
  }
  return (
    <Modal title="Import from Chrome" onClose={onClose}>
      <div className="stack gap">
        <ErrorBanner error={err} onRetry={() => setErr(null)} onDismiss={() => setErr(null)} />
        {hint && <p className="hint">{hint}</p>}
        {done && <ul className="plain">{done.map((l) => <li key={l}>{l}</li>)}</ul>}
        {ok && !done && (
          <>
            <Banner kind="warn">{WARNING}</Banner>
            {profiles.length > 1 && (
              <Field label="Chrome profile">{(id) => (
                <select id={id} value={profile} onChange={(e) => { setProfile(e.target.value); setChosen([]) }}>
                  {profiles.map((p) => <option key={p.dir} value={p.dir}>{profileLabel(p)}</option>)}
                </select>
              )}</Field>
            )}
            <Field label="Add a site">{(id) => (
              <Combobox id={id} value="" options={labels} label="Add a site" onChange={(label) => { const s = siteOf.get(label); if (s) setChosen((c) => [...c, s]) }} />
            )}</Field>
            {rows.length > 0 && (
              <ul className="list compact" aria-label="Sites to import">
                {rows.map((r) => (
                  <li key={r.site} className="item-col">
                    <div>
                      <strong>{r.site}</strong>
                      <div className="hint">{r.cookies} cookie{r.cookies === 1 ? '' : 's'}{r.imported ? ' · already imported' : ''}</div>
                      {devMode && <div className="hint">{r.hosts.join(', ')}</div>}
                    </div>
                    <button className="btn sm ghost" onClick={() => setChosen((c) => c.filter((s) => s !== r.site))}>Remove</button>
                  </li>
                ))}
              </ul>
            )}
            <p className="hint">{KEYCHAIN}</p>
            <p className="hint">{ONLY_COOKIES}</p>
            <div><button className="btn primary" disabled={running || !rows.length} aria-busy={running} onClick={() => void go()}>{importLabel(rows.length, running)}</button></div>
          </>
        )}
      </div>
    </Modal>
  )
}
