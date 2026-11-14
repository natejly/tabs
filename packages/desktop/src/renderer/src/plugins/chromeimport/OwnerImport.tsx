import type { OwnerCounts, OwnerLoginInfo, OwnerProfile, OwnerWant } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { askConfirm, Banner } from '../../ui'

const STEP: Record<keyof OwnerWant, string> = { cookies: 'Reading cookies…', passwords: 'Reading passwords…', bookmarks: 'Reading bookmarks…', history: 'Reading history…' }
const LABEL: [keyof OwnerWant, string][] = [['cookies', 'Cookies (signed-in sites)'], ['passwords', 'Passwords'], ['bookmarks', 'Bookmarks'], ['history', 'History (last 90 days)']]
export const summaryOf = (c: OwnerCounts, w: OwnerWant): string =>
  [w.cookies && `${c.cookies} cookies for ${c.sites} sites`, w.passwords && `${c.passwords} passwords`, w.bookmarks && `${c.bookmarks} bookmarks`, w.history && `${c.history} pages of history`].filter(Boolean).join(', ')

/** Settings > Browser: import the owner's own Chrome profile into the Browser tab. Passwords stay in the desktop app; this list shows site and username only. */
export function OwnerImport() {
  const api = window.desktop.chromeOwner
  const [profiles, setProfiles] = useState<OwnerProfile[]>([])
  const [profile, setProfile] = useState('Default')
  const [want, setWant] = useState<OwnerWant>({ cookies: true, passwords: true, bookmarks: true, history: true })
  const [step, setStep] = useState<keyof OwnerWant | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)
  const [logins, setLogins] = useState<OwnerLoginInfo[]>([])
  const [has, setHas] = useState(false)
  const [visits, setVisits] = useState(0)
  const reload = () => { void api?.passwords.list().then(setLogins).catch(() => {}); void api?.status().then((s) => { setHas(s.importedAt > 0); setVisits(s.history) }).catch(() => {}) }
  useEffect(() => {
    if (!api) return
    void api.profiles().then((p) => { setProfiles(p); if (p[0] && !p.some((x) => x.dir === 'Default')) setProfile(p[0].dir) }).catch(() => {})
    reload()
    return api.onProgress(setStep)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!api) return null
  const go = async () => {
    setBusy(true); setMsg(null)
    const r = await api.run(profile, want).catch((e) => ({ ok: false as const, error: String(e?.message ?? e) }))
    setBusy(false); setStep(null)
    setMsg(r.ok ? { kind: 'info', text: `Imported ${summaryOf(r.counts, want)}.${r.skipped ? ` ${r.skipped} cookies could not be read.` : ''}` } : { kind: 'error', text: r.error })
    reload()
  }
  const removeAll = async () => {
    if (!await askConfirm({ title: 'Remove imported Chrome data?', body: 'Removes the imported cookies from the Browser tab, and the saved passwords, bookmarks and history. Your Chrome profile is not touched.', confirmLabel: 'Remove', danger: true })) return
    await api.removeAll(); setMsg({ kind: 'info', text: 'Removed the imported Chrome data.' }); reload()
  }
  const clearHistory = async () => {
    if (!await askConfirm({ title: 'Clear browsing history?', body: 'Removes every visited page, imported or browsed here. Bookmarks stay.', confirmLabel: 'Clear', danger: true })) return
    await api.clearHistory(); reload()
  }
  const removeLogin = async (l: OwnerLoginInfo) => {
    if (!await askConfirm({ title: 'Remove saved password?', body: `${l.username || 'No username'} on ${l.host}`, confirmLabel: 'Remove', danger: true })) return
    await api.passwords.remove(l.id); reload()
  }
  const removeLogins = async () => {
    if (!await askConfirm({ title: 'Remove all saved passwords?', body: 'They cannot be filled into pages afterwards.', confirmLabel: 'Remove all', danger: true })) return
    await api.passwords.removeAll(); reload()
  }
  return (
    <div className="stack">
      <div>
        <strong>Import from Chrome</strong>
        <div className="hint">Brings your own Chrome browsing into the Browser tab. Bots never get it: it stays on this Mac, in this app. macOS will ask for Keychain access to Chrome&rsquo;s data (cookies and passwords).</div>
      </div>
      {msg && <Banner kind={msg.kind === 'error' ? 'error' : 'info'} onDismiss={() => setMsg(null)}>{msg.text}</Banner>}
      <label className="row gap">Chrome profile
        <select aria-label="Chrome profile" value={profile} disabled={busy} onChange={(e) => setProfile(e.target.value)}>
          {profiles.map((p) => <option key={p.dir} value={p.dir}>{p.email ? `${p.name} (${p.email})` : p.name}</option>)}
          {!profiles.length && <option value="Default">Default</option>}
        </select>
      </label>
      {LABEL.map(([k, l]) => <label key={k} className="row gap"><input type="checkbox" checked={want[k]} disabled={busy} onChange={(e) => setWant({ ...want, [k]: e.target.checked })} /> {l}</label>)}
      <div className="row gap">
        <button className="btn" disabled={busy || !Object.values(want).some(Boolean)} onClick={() => void go()}>{busy ? (step ? STEP[step] : 'Importing…') : 'Import'}</button>
        {has && <button className="btn danger" disabled={busy} onClick={() => void removeAll()}>Remove imported Chrome data</button>}
      </div>
      <div className="row gap">
        <span className="hint">{visits} pages in your browsing history (kept on this Mac, used for address-bar suggestions).</span>
        <button className="btn sm" disabled={busy || visits === 0} onClick={() => void clearHistory()}>Clear browsing history</button>
      </div>
      <div>
        <strong>Saved passwords</strong>
        {logins.length === 0 ? <div className="hint">None. Passwords are filled only when you click the key in the Browser tab.</div> : (
          <>
            <ul className="list compact" aria-label="Saved passwords">
              {logins.map((l) => (
                <li key={l.id} className="item-col">
                  <div><strong>{l.host}</strong><div className="hint">{l.username || 'No username'}</div></div>
                  <button className="btn sm danger" onClick={() => void removeLogin(l)}>Remove</button>
                </li>
              ))}
            </ul>
            <button className="btn sm danger" onClick={() => void removeLogins()}>Remove all</button>
          </>
        )}
      </div>
    </div>
  )
}
