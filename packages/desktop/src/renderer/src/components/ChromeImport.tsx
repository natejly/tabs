import type { Agent, ChromeGrant, ChromeImportResult, ChromeOrigin, ChromeProfile } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { confirmForget, confirmRevoke, grantLine, importLabel, KEYCHAIN, offered, ONLY_COOKIES, previewOf, profileLabel, resultLines, SCREEN_ASKS, totalCookies, WARNING } from '../lib/chromeimport'
import { ErrorBanner } from '../pages/common'
import { Banner, Combobox, Modal, Skeleton, useNow } from '../ui'

type Step = 'choose' | 'confirm' | 'done'
const GAP = { gap: 'var(--s-3)', marginTop: 'var(--s-3)' }

/** The picker, the exact preview, the macOS explainer and the result: one modal, three steps. Nothing is copied before the last click. */
function ImportDialog({ agent, granted, initial, onClose, onDone }: { agent: Agent; granted: string[]; initial: string[]; onClose(): void; onDone(): void }) {
  const { advancedMode } = useApp()
  const now = useNow(60_000)
  const [profiles, setProfiles] = useState<ChromeProfile[]>([])
  const [profile, setProfile] = useState<string>()
  const [origins, setOrigins] = useState<ChromeOrigin[] | null>(null)
  const [machine, setMachine] = useState('')
  const [chosen, setChosen] = useState<string[]>(initial)
  const [step, setStep] = useState<Step>('choose')
  const [err, setErr] = useState<unknown>(null)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<ChromeImportResult | null>(null)

  const load = useCallback((p?: string) => {
    setOrigins(null); setErr(null)
    api.chromeOrigins(p).then((r) => { setProfiles(r.profiles); setOrigins(r.origins); setMachine(r.machine); setProfile((cur) => cur ?? p ?? r.profiles[0]?.dir) }).catch((e) => { setErr(e); setOrigins([]) })
  }, [])
  useEffect(() => load(), [load])

  const profileOf = useMemo(() => new Map(profiles.map((p) => [profileLabel(p), p.dir])), [profiles])
  const pick = useMemo(() => offered(origins ?? [], chosen, now), [origins, chosen, now])
  const rows = useMemo(() => previewOf(origins ?? [], chosen, granted), [origins, chosen, granted])
  const ready = rows.length > 0

  const run = async () => {
    setRunning(true); setErr(null)
    try { setResult(await api.chromeImport({ agentId: agent.id, sites: rows.map((r) => r.site), ...(profile ? { profile } : {}) })); setStep('done'); onDone() } catch (e) { setErr(e) } finally { setRunning(false) }
  }

  const warning = <Banner kind="warn">{WARNING}</Banner>
  return (
    <Modal
      title="Import from Chrome" size="lg" onClose={onClose} dismissable={!running}
      footer={step === 'done' ? <button className="btn primary" onClick={onClose}>Done</button> : (
        <>
          <button className="btn" onClick={step === 'confirm' ? () => { setStep('choose'); setErr(null) } : onClose} disabled={running}>{step === 'confirm' ? 'Back' : 'Cancel'}</button>
          {step === 'choose'
            ? <button className="btn primary" disabled={!ready} onClick={() => setStep('confirm')}>Review</button>
            : <button className="btn primary" disabled={running || !ready} aria-busy={running} onClick={run}>{importLabel(rows.length, running)}</button>}
        </>
      )}
    >
      {step !== 'done' && warning}
      {step === 'choose' && (
        <div className="stack" style={GAP}>
          <p className="hint">Copy the logins of sites you choose from Chrome on {machine || 'your Mac'} into {agent.name}'s browser. Nothing is copied until you press Import on the next step.</p>
          <ErrorBanner error={err} onRetry={() => load(profile)} onDismiss={() => setErr(null)} />
          {origins === null ? <Skeleton lines={3} /> : (
            <>
              {profiles.length > 1 && (
                <div className="field">
                  <label htmlFor="chrome-profile">Chrome profile</label>
                  <Combobox id="chrome-profile" label="Chrome profile" value={profiles.find((p) => p.dir === profile) ? profileLabel(profiles.find((p) => p.dir === profile)!) : ''} options={profiles.map(profileLabel)}
                    onChange={(l) => { const dir = profileOf.get(l); if (dir && dir !== profile) { setProfile(dir); setChosen([]); load(dir) } }} />
                </div>
              )}
              <div className="field">
                <label htmlFor="chrome-site">Sites</label>
                <Combobox id="chrome-site" label="Add a site" value="" options={pick.labels} onChange={(l) => { const s = pick.siteOf.get(l); if (s) setChosen((c) => [...c, s]) }} />
                <div className="hint">{origins.length === 0 ? 'Chrome has no cookies for this profile.' : `${origins.length} site${origins.length === 1 ? '' : 's'} found. Search, then pick one at a time.`}</div>
              </div>
              <div className="chip-row" aria-label="Chosen sites">
                {chosen.map((s) => <button key={s} className="chip" style={{ textTransform: 'none' }} aria-label={`Remove ${s}`} onClick={() => setChosen((c) => c.filter((x) => x !== s))}>{s} ✕</button>)}
                {chosen.length === 0 && <span className="hint">No sites chosen yet.</span>}
              </div>
            </>
          )}
        </div>
      )}
      {step === 'confirm' && (
        <div className="stack" style={GAP}>
          <h3 className="pane-title">What will be copied</h3>
          <ul className="list" aria-label="What will be copied">
            {rows.map((r) => (
              <li key={r.site} className="list-item">
                <div className="grow">
                  <div><strong>{r.site}</strong> <span className="hint">· {r.cookies} cookie{r.cookies === 1 ? '' : 's'}</span> {r.imported && <span className="badge info">Imported · replaced</span>}</div>
                  {advancedMode && <div className="hint mono">{r.hosts.join(', ')}</div>}
                </div>
              </li>
            ))}
          </ul>
          <p className="hint">{totalCookies(rows)} cookies from {rows.length} site{rows.length === 1 ? '' : 's'}, from Chrome profile {profileLabel(profiles.find((p) => p.dir === profile) ?? { dir: profile ?? 'Default', name: profile ?? 'Default' })}. {ONLY_COOKIES}{!advancedMode && ' Tweaker mode also lists the cookie hosts here.'}</p>
          <h3 className="pane-title">Before macOS asks</h3>
          <p>{KEYCHAIN}</p>
          <p className="hint">{SCREEN_ASKS}</p>
          <ErrorBanner error={err} onDismiss={() => setErr(null)} />
        </div>
      )}
      {step === 'done' && result && (
        <div className="stack" style={{ gap: 'var(--s-3)' }}>
          <Banner kind="info">Imported into {agent.name}'s browser.</Banner>
          <ul className="list">{resultLines(result).map((l) => <li key={l} className="list-item">{l}</li>)}</ul>
          <p className="hint">{result.asking ? 'Its screen actions and shell commands were set to ask you first (change this in its settings). ' : ''}Open the screen above to see it signed in.</p>
        </div>
      )}
    </Modal>
  )
}

/** Computer tab: the Bot's imported Chrome logins. Per Bot; remount (key) when the Bot changes. */
export function ChromeImport({ agent }: { agent: Agent }) {
  const now = useNow(30_000)
  const [status, setStatus] = useState<{ available: boolean; hint?: string } | null>(null)
  const [grants, setGrants] = useState<ChromeGrant[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [dialog, setDialog] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const reload = useCallback(() => api.chromeGrants(agent.id).then(setGrants).catch(setErr), [agent.id])
  useEffect(() => { api.chromeStatus().then(setStatus).catch((e) => setStatus({ available: false, hint: errText(e) })); void reload() }, [reload])
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); await reload() } catch (e) { setErr(e) } finally { setBusy(false) } }

  return (
    <section className="pane-section" aria-label="Chrome logins">
      <h3 className="pane-title">Chrome logins</h3>
      <div className="card">
        <ErrorBanner error={err} onRetry={() => { setErr(null); void reload() }} onDismiss={() => setErr(null)} />
        {grants === null || status === null ? <Skeleton lines={2} /> : grants.length === 0 ? (
          <p className="hint">Let the Bot use your Chrome logins on sites you choose.</p>
        ) : (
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
                    <button className="btn sm" disabled={busy || !status.available || g.status === 'revoking'} onClick={() => setDialog([g.site])}>Re-import</button>
                    <button className="btn sm danger" disabled={busy} onClick={() => { if (confirm(confirmRevoke(g.site))) void act(() => api.chromeRevoke(g.id)) }}>Revoke</button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="row gap wrap">
          <button className="btn sm primary" disabled={!status?.available || busy} onClick={() => setDialog([])}>Import from Chrome…</button>
          {grants && grants.length > 0 && <button className="btn sm danger" disabled={busy} onClick={() => { if (confirm(confirmForget(grants.length))) void act(() => api.chromeForget(agent.id)) }}>Forget imported sessions</button>}
        </div>
        {status && !status.available && <p className="hint">Not available yet: importing Chrome logins needs Chrome on a Mac that runs the Boathouse desktop app.</p>}
      </div>
      {dialog && <ImportDialog agent={agent} granted={(grants ?? []).map((g) => g.site)} initial={dialog} onClose={() => setDialog(null)} onDone={() => void reload()} />}
    </section>
  )
}
