import { BROWSER_SOURCES, isSensitiveSite, type Agent, type ChromeExpiry, type ChromeGrant, ChromeOrigin, ChromeProfile } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { emit } from '../../lib/bus'
import { api } from '../../api'
import { useApp } from '../../context'
import { confirmForget, confirmRevoke, confirmSensitive, consumeRenew, EXPIRY_OPTIONS, grantLine, importLabel, KEYCHAIN, offered, ONLY_COOKIES, previewOf, profileLabel, reimportSites, resultLines, SENSITIVE_WARNING, SIGNIN_DONE, SIGNIN_LINK, signinHint, signinNeedsName, WARNING } from './lib'
import { ErrorBanner } from '../../pages/common'
import { askConfirm, Banner, Combobox, Field, Modal, useNow, Button, Checkbox } from '../../ui'

/** Computer tab: import logins from Chrome on this Mac, then revoke or re-import them. */
export function ChromeImport({ agent }: { agent: Agent }) {
  const now = useNow(30_000)
  const [grants, setGrants] = useState<ChromeGrant[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [preset, setPreset] = useState<string[]>([])
  const [signing, setSigning] = useState<string | null>(null) // the site being signed in on the Bot's computer
  const reload = () => api.chromeGrants(agent.id).then(setGrants).catch(setErr)
  useEffect(() => { void reload() }, [agent.id])
  useEffect(() => { const site = consumeRenew(agent.id); if (site) { setPreset([site]); setOpen(true) } }, [agent.id]) // Renew from Settings > Logins
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); await reload() } catch (e) { setErr(e) } finally { setBusy(false) } }
  const again = grants ? reimportSites(grants) : []
  const reimport = async () => {
    if (!again.length || !await askConfirm({ title: 'Re-import logins?', body: KEYCHAIN, confirmLabel: 'Re-import' })) return
    void act(() => api.chromeImport({ agentId: agent.id, sites: again }))
  }
  // Renew = import again. A sensitive site is renewed by name in the picker.
  const renew = (site: string) => {
    if (isSensitiveSite(site)) { setPreset([site]); setOpen(true); return }
    void askConfirm({ title: 'Renew login?', body: KEYCHAIN, confirmLabel: 'Renew' }).then((ok) => { if (ok) void act(() => api.chromeImport({ agentId: agent.id, sites: [site] })) })
  }
  return (
    <section className="pane-section" aria-label="Chrome logins">
      {signing && <SigninBar agentId={agent.id} site={signing} onClose={() => { setSigning(null); void reload() }} />}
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
                    <strong>{g.site}</strong>{g.status !== 'active' && <> <span className="badge warn">{g.status === 'revoking' ? 'Removing' : g.status === 'expired' ? 'Expired' : 'Not there'}</span></>}
                    <div className="hint">{grantLine(g, now)}</div>
                  </div>
                  <div className="row gap">
                    <Button disabled={busy} onClick={() => setSigning(g.site)} variant="ghost" size="sm">{SIGNIN_LINK}</Button>
                    {g.status === 'expired' && <Button disabled={busy} onClick={() => renew(g.site)} size="sm">Renew</Button>}
                    <Button disabled={busy} onClick={() => void askConfirm({ title: 'Revoke login?', body: confirmRevoke(g.site), confirmLabel: 'Revoke', danger: true }).then((ok) => { if (ok) void act(() => api.chromeRevoke(g.id)) })} variant="danger" size="sm">Revoke</Button>
                  </div>
                </li>
              ))}
            </ul>
            <div className="row gap wrap">
              <Button disabled={busy || !again.length} loading={busy} onClick={reimport} size="sm">Re-import</Button>
              <Button disabled={busy} onClick={() => void askConfirm({ title: 'Forget sessions?', body: confirmForget(grants.length), confirmLabel: 'Forget', danger: true }).then((ok) => { if (ok) void act(() => api.chromeForget(agent.id)) })} variant="danger" size="sm">Forget imported sessions</Button>
            </div>
          </>
        )}
        <div><Button disabled={busy} onClick={() => { setPreset([]); setOpen(true) }} size="sm">Import from Chrome…</Button></div>
      </div>
      {open && <ImportDialog agentId={agent.id} preset={preset} granted={(grants ?? []).map((g) => g.site)} onSignin={(site) => { setOpen(false); setSigning(site) }} onClose={() => { setOpen(false); void reload() }} />}
    </section>
  )
}

function ImportDialog({ agentId, granted, preset, onSignin, onClose }: { agentId: string; granted: string[]; preset: string[]; onSignin(site: string): void; onClose(): void }) {
  const { devMode } = useApp()
  const now = useNow(60_000)
  const [ok, setOk] = useState(false)
  const [hint, setHint] = useState<string | null>(null)
  const [browser, setBrowser] = useState('chrome')
  const [profile, setProfile] = useState('')
  const [profiles, setProfiles] = useState<ChromeProfile[]>([])
  const [origins, setOrigins] = useState<ChromeOrigin[]>([])
  const [chosen, setChosen] = useState<string[]>(preset)
  const [expiry, setExpiry] = useState<ChromeExpiry>('7d')
  const [typed, setTyped] = useState<Record<string, string>>({}) // sensitive site -> what the owner typed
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
    api.chromeOrigins(profile || undefined, browser).then((o) => {
      if (dead) return
      setProfiles(o.profiles)
      setOrigins(o.origins)
      if (!profile && o.profiles[0]) setProfile(o.profiles[0].dir)
    }).catch((e) => { if (!dead) setErr(e) })
    return () => { dead = true }
  }, [ok, profile, browser])
  const { labels, siteOf } = offered(origins, chosen, now)
  const rows = previewOf(origins, chosen, granted)
  const sensitiveOffered = origins.filter((o) => isSensitiveSite(o.site))
  const unconfirmed = rows.some((r) => r.sensitive && typed[r.site]?.trim() !== r.site)
  const go = async () => {
    setRunning(true); setErr(null)
    try {
      const r = await api.chromeImport({ agentId, sites: rows.map((x) => x.site), expiry, allowSensitive: rows.filter((x) => x.sensitive).map((x) => x.site), ...(profile ? { profile } : {}), browser })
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
            <Field label="Browser">{(id) => (
              <select id={id} value={browser} onChange={(e) => { setBrowser(e.target.value); setProfile(''); setChosen([]) }}>
                {BROWSER_SOURCES.filter((b) => b.engine === 'chromium').map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            )}</Field>
            {profiles.length > 1 && (
              <Field label="Profile">{(id) => (
                <select id={id} value={profile} onChange={(e) => { setProfile(e.target.value); setChosen([]) }}>
                  {profiles.map((p) => <option key={p.dir} value={p.dir}>{profileLabel(p)}</option>)}
                </select>
              )}</Field>
            )}
            <Field label="Add a site">{(id) => (
              <Combobox id={id} value="" options={labels} label="Add a site" onChange={(label) => { const s = siteOf.get(label); if (s) setChosen((c) => [...c, s]) }} />
            )}</Field>
            {sensitiveOffered.length > 0 && (
              <details>
                <summary>Sensitive sites ({sensitiveOffered.length})</summary>
                <p className="hint">Banks, payments, password managers and other sign-in providers. Off by default.</p>
                <ul className="plain">
                  {sensitiveOffered.map((o) => (
                    <li key={o.site}><Checkbox checked={chosen.includes(o.site)} onChange={(v) => setChosen((c) => (v ? [...c, o.site] : c.filter((s) => s !== o.site)))} label={<>{o.site}</>} /></li>
                  ))}
                </ul>
              </details>
            )}
            {rows.length > 0 && (
              <ul className="list compact" aria-label="Sites to import">
                {rows.map((r) => (
                  <li key={r.site} className="item-col">
                    <div>
                      <strong>{r.site}</strong>
                      <div className="hint">{r.cookies} cookie{r.cookies === 1 ? '' : 's'}{r.imported ? ' · already imported' : ''}</div>
                      {devMode && <div className="hint">{r.hosts.join(', ')}</div>}
                      {r.sensitive && (
                        <div className="stack">
                          <div className="hint">{SENSITIVE_WARNING}</div>
                          <input aria-label={confirmSensitive(r.site)} placeholder={confirmSensitive(r.site)} value={typed[r.site] ?? ''} onChange={(e) => setTyped((t) => ({ ...t, [r.site]: e.target.value }))} />
                        </div>
                      )}
                    </div>
                    <div className="row gap">
                      <Button onClick={() => onSignin(r.site)} variant="ghost" size="sm">{SIGNIN_LINK}</Button>
                      <Button onClick={() => setChosen((c) => c.filter((s) => s !== r.site))} variant="ghost" size="sm">Remove</Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="hint">{KEYCHAIN}</p>
            <p className="hint">{ONLY_COOKIES}</p>
            <div className="row gap">
              <select aria-label="How long" value={expiry} onChange={(e) => setExpiry(e.target.value as ChromeExpiry)}>
                {EXPIRY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <Button disabled={running || !rows.length || unconfirmed} loading={running} onClick={() => void go()} variant="primary">{importLabel(rows.length, running)}</Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}

/** Inline, not a modal: the Bot's screen is the live view just above. Start opens the page on it; Done reads what the Bot's browser now holds. */
function SigninBar({ agentId, site, onClose }: { agentId: string; site: string; onClose(): void }) {
  const [started, setStarted] = useState(false)
  const [expiry, setExpiry] = useState<ChromeExpiry>('7d')
  const [typed, setTyped] = useState('')
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const sensitive = signinNeedsName(site)
  const b = { agentId, site, expiry, ...(sensitive ? { allowSensitive: [site] } : {}) }
  const run = async (fn: () => Promise<unknown>, after: () => void) => { setBusy(true); setErr(null); try { await fn(); after() } catch (e) { setErr(e) } finally { setBusy(false) } }
  return (
    <div className="card" role="group" aria-label="Sign in on the Bot's computer">
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <div><strong>{site}</strong> <span className="hint">{started ? signinHint(site) : "Opens the page on the Bot's screen so you can sign in yourself."}</span></div>
      {!started && sensitive && (
        <div className="stack">
          <div className="hint">{SENSITIVE_WARNING}</div>
          <input aria-label={confirmSensitive(site)} placeholder={confirmSensitive(site)} value={typed} onChange={(e) => setTyped(e.target.value)} />
        </div>
      )}
      <div className="row gap wrap">
        <select aria-label="How long" value={expiry} onChange={(e) => setExpiry(e.target.value as ChromeExpiry)}>
          {EXPIRY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        {started
          ? <Button disabled={busy} loading={busy} onClick={() => void run(() => api.chromeSigninDone(b), onClose)} variant="primary">{SIGNIN_DONE}</Button>
          : <Button disabled={busy || (sensitive && typed.trim() !== site)} loading={busy} onClick={() => void run(() => api.chromeSignin(b), () => { setStarted(true); emit('open-computer') })} variant="primary">Open on the Bot&apos;s screen</Button>}
        <Button disabled={busy} onClick={onClose} variant="ghost" size="sm">Cancel</Button>
      </div>
    </div>
  )
}
