import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { OwnerCounts, OwnerProfile, OwnerWant } from '@boathouse/protocol'
import { useEffect, useState, type CSSProperties } from 'react'
import { Icon } from '../../components/icons'
import { Banner, Modal, Button, Checkbox } from '../../ui'
import { doneLine, KEYCHAIN_NOTE, profileOption, stepsOf, STAYS_LOCAL, tiles, WANTS } from './ownerLib'
import './chromeimport.css'

/**
 * "Bring your Chrome into Boathouse": profile, what to bring, progress, then counts. The import runs in desktop main (window.desktop.chromeOwner);
 * nothing here sees a password or cookie value, and nothing talks to a Bot or a model. `onOpenFavorites` fires from the done state's "Open my favorites".
 */
export function ChromeImportSheet({ onClose, onImported, onOpenFavorites, inline = false }: { onClose(): void; onImported?(c: OwnerCounts): void; onOpenFavorites?(): void; /** First-run step: the same body in the page instead of a Modal. Skip and Continue both call `onClose`. */ inline?: boolean }) {
  const api = window.desktop.chromeOwner
  const [profiles, setProfiles] = useState<OwnerProfile[]>([])
  const [profile, setProfile] = useState('Default')
  const [want, setWant] = useState<OwnerWant>({ cookies: true, passwords: false, bookmarks: true, history: true })
  const [phase, setPhase] = useState<'pick' | 'run' | 'done'>('pick')
  const [at, setAt] = useState<keyof OwnerWant | null>(null)
  const [res, setRes] = useState<{ counts: OwnerCounts; skipped: number; want: OwnerWant } | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!api) return
    void api.profiles().then((p) => { setProfiles(p); if (p[0] && !p.some((x) => x.dir === 'Default')) setProfile(p[0].dir) }).catch(() => {})
    return api.onProgress(setAt)
  }, [api])
  if (!api) return null
  const steps = stepsOf(want)
  const go = async () => {
    setPhase('run'); setErr(''); setAt(steps[0]?.key ?? null)
    const r = await api.run(profile, want).catch((e) => ({ ok: false as const, error: String(e?.message ?? e) }))
    if (!r.ok) { setErr(r.error); setPhase('pick'); return }
    setRes({ counts: r.counts, skipped: r.skipped, want: { ...want } })
    setPhase('done'); onImported?.(r.counts)
  }
  const title = phase === 'run' ? 'Importing from Chrome' : phase === 'done' ? 'Imported from Chrome' : inline ? 'Bring your browser' : 'Bring your Chrome into Tabs'
  const sub = phase === 'run' ? 'This takes a few seconds.' : phase === 'done' ? (inline ? 'You are signed in where you were in Chrome.' : 'Tabs is ready to use as your browser.') : inline ? 'Optional. Import from Chrome so you stay signed in. Tabs is your browser too.' : 'Pick a profile and what to bring over.'
  const now = Math.max(0, steps.findIndex((s) => s.key === at))
  const body = (
      <div className="cis">
        <p className="cis-sub">{sub}</p>
        {err && <Banner kind="error" onDismiss={() => setErr('')}>{err}</Banner>}
        {phase === 'pick' && (
          <>
            <label className="cis-field">Chrome profile
              <select aria-label="Chrome profile" value={profile} onChange={(e) => setProfile(e.target.value)}>
                {profiles.map((p) => <option key={p.dir} value={p.dir}>{profileOption(p)}</option>)}
                {!profiles.length && <option value="Default">Default</option>}
              </select>
            </label>
            <div className="cis-wants">
              {WANTS.map((w) => (
                <Checkbox key={w.key} className="cis-want" checked={want[w.key]} onChange={(v) => setWant({ ...want, [w.key]: v })} label={<><span><strong>{w.title}</strong><span className="cis-s">{w.sub}</span></span></>} />
              ))}
            </div>
            <p className="cis-note">{STAYS_LOCAL}</p>
            <p className="cis-note">{KEYCHAIN_NOTE}</p>
            <div className="cis-act"><Button type="button" onClick={onClose} size="sm">{inline ? 'Skip for now' : 'Cancel'}</Button><Button type="button" disabled={!steps.length} onClick={() => void go()} variant="primary" size="sm">Import</Button></div>
          </>
        )}
        {phase === 'run' && (
          <>
            <ul className="cis-steps" aria-label="Progress">
              {steps.map((s, i) => <li key={s.key} className={i < now ? 'done' : i === now ? 'now' : ''} aria-current={i === now ? 'step' : undefined}>{i < now ? <Icon name="check" size={12} /> : <span className="cis-dot" />}{i < now ? s.done : s.step}</li>)}
            </ul>
            <div className="cis-bar" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={now}><span style={{ '--p': Math.min(now + 0.5, steps.length) / Math.max(1, steps.length) } as CSSProperties} /></div>
            <p className="cis-note">Only counts are kept in the log. Nothing here talks to a Bot or a model.</p>
          </>
        )}
        {phase === 'done' && res && (
          <>
            <div className="cis-tiles">{tiles(res.counts, res.want).map((t) => <div key={t.l}><strong>{t.n}</strong><span>{t.l}</span></div>)}</div>
            <p className="cis-line" role="status">{doneLine(res.counts, res.want)}</p>
            {res.skipped > 0 && <p className="cis-note">{res.skipped.toLocaleString('en-US')} cookies could not be read.</p>}
            <p className="cis-note">Remove it any time in {SETTINGS_PATHS.browser}. Your Chrome profile is not touched.</p>
            <div className="cis-act">
              <button type="button" className={inline ? 'btn sm primary' : 'btn sm'} onClick={onClose}>{inline ? 'Continue' : 'Done'}</button>
              {!inline && res.want.bookmarks && <Button type="button" onClick={() => { onOpenFavorites?.(); onClose() }} variant="primary" size="sm">Open my favorites</Button>}
            </div>
          </>
        )}
      </div>
  )
  if (inline) return <section className="cis cis-inline" aria-label={title}><h2 className="cis-title">{title}</h2>{body}</section>
  return <Modal title={title} onClose={onClose} size="sm" dismissable={phase !== 'run'}>{body}</Modal>
}
