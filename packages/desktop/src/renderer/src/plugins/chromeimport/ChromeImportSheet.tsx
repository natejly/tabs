import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { BrowserSourceId, OwnerCounts, OwnerProfile, OwnerSource, OwnerWant } from '@boathouse/protocol'
import { useEffect, useState, type CSSProperties } from 'react'
import { Icon } from '../../components/icons'
import { useWebProfiles } from '../../lib/webProfiles'
import { Banner, Modal, Button, Checkbox } from '../../ui'
import { COOKIES_ONLY, DEFAULT_WANT, doneLine, profileOption, sourceNote, stepsOf, STAYS_LOCAL, tiles, WANTS } from './ownerLib'
import { t, localeTag } from '../../../../shared/i18n'
import './chromeimport.css'

/**
 * "Bring your Chrome into Boathouse": profile, what to bring, progress, then counts. The import runs in desktop main (window.desktop.chromeOwner);
 * nothing here sees a password or cookie value, and nothing talks to a Bot or a model. `onOpenFavorites` fires from the done state's "Open my favorites".
 */
export function ChromeImportSheet({ onClose, onImported, onOpenFavorites, inline = false }: { onClose(): void; onImported?(c: OwnerCounts): void; onOpenFavorites?(): void; /** First-run step: the same body in the page instead of a Modal. Skip and Continue both call `onClose`. */ inline?: boolean }) {
  const api = window.desktop.chromeOwner
  const [sources, setSources] = useState<OwnerSource[]>([])
  const [source, setSource] = useState<BrowserSourceId>('chrome')
  const [profiles, setProfiles] = useState<OwnerProfile[]>([])
  const [profile, setProfile] = useState('Default')
  const [want, setWant] = useState<OwnerWant>({ ...DEFAULT_WANT })
  const [phase, setPhase] = useState<'pick' | 'run' | 'done'>('pick')
  const [at, setAt] = useState<keyof OwnerWant | null>(null)
  const [res, setRes] = useState<{ counts: OwnerCounts; skipped: number; note?: string; want: OwnerWant } | null>(null)
  const [err, setErr] = useState('')
  const [weak, setWeak] = useState(false) // Linux with no keyring: warn, and leave passwords unticked
  useEffect(() => { void api?.weakStorage?.().then((w) => { setWeak(w); if (w) setWant((x) => ({ ...x, passwords: false })) }).catch(() => {}) }, [api])
  const web = useWebProfiles()
  const [into, setInto] = useState('default') // the Browser profile the cookies go to; a named profile gets cookies only
  useEffect(() => {
    if (!api) return
    void api.sources().then((l) => { setSources(l); if (l.length && !l.some((x) => x.id === 'chrome')) setSource(l[0]!.id) }).catch(() => {})
    return api.onProgress(setAt)
  }, [api])
  useEffect(() => {
    if (!api) return
    let dead = false
    void api.profiles(source).then((p) => { if (dead) return; setProfiles(p); setProfile(p.some((x) => x.dir === 'Default') ? 'Default' : p[0]?.dir ?? 'Default') }).catch(() => {})
    return () => { dead = true }
  }, [api, source])
  if (!api) return null
  const cur = sources.find((x) => x.id === source)
  const name = cur?.name ?? 'Chrome'
  const named = web.list.some((x) => x.id === into)
  const cookiesOnly = (!!cur && cur.engine !== 'chromium') || named
  const eff: OwnerWant = cookiesOnly ? { ...want, ...COOKIES_ONLY } : want // Firefox, Zen and Safari bring cookies only
  const steps = stepsOf(eff)
  const go = async () => {
    setPhase('run'); setErr(''); setAt(steps[0]?.key ?? null)
    const r = await api.run(profile, eff, source, named ? into : undefined).catch((e) => ({ ok: false as const, error: String(e?.message ?? e) }))
    if (!r.ok) { setErr(r.error); setPhase('pick'); return }
    setRes({ counts: r.counts, skipped: r.skipped, note: r.note, want: { ...eff } })
    setPhase('done'); onImported?.(r.counts)
  }
  const title = phase === 'run' ? `Importing from ${name}` : phase === 'done' ? `Imported from ${name}` : inline ? 'Bring your browser' : `Bring your ${name} into Tabs`
  const sub = phase === 'run' ? 'This takes a few seconds.' : phase === 'done' ? (inline ? `You are signed in where you were in ${name}.` : 'Tabs is ready to use as your browser.') : inline ? 'Optional. Import from your browser so you stay signed in. Tabs is your browser too.' : 'Pick a profile and what to bring over.'
  const now = Math.max(0, steps.findIndex((s) => s.key === at))
  const body = (
      <div className="cis">
        <p className="cis-sub">{sub}</p>
        {err && <Banner kind="error" onDismiss={() => setErr('')}>{err}</Banner>}
        {phase === 'pick' && (
          <>
            {sources.length > 1 && (
              <label className="cis-field">{t('Browser')}
                <select aria-label={t('Browser')} value={source} onChange={(e) => setSource(e.target.value as BrowserSourceId)}>
                  {sources.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </label>
            )}
            <label className="cis-field">{t('{name} profile', { name })}
              <select aria-label={`${name} profile`} value={profile} onChange={(e) => setProfile(e.target.value)}>
                {profiles.map((p) => <option key={p.dir} value={p.dir}>{profileOption(p)}</option>)}
                {!profiles.length && <option value="Default">{t('Default')}</option>}
              </select>
            </label>
            {web.list.length > 0 && (
              <label className="cis-field">{t('Bring into Tabs profile')}
                <select aria-label={t('Tabs profile')} value={into} onChange={(e) => setInto(e.target.value)}>
                  <option value="default">{t('Default')}</option>
                  {web.list.map((x) => <option key={x.id} value={x.id}>{t('{name} (sign-ins only)', { name: x.name })}</option>)}
                </select>
              </label>
            )}
            <div className="cis-wants">
              {WANTS.filter((w) => !cookiesOnly || w.key === 'cookies').map((w) => (
                <Checkbox key={w.key} className="cis-want" checked={want[w.key]} onChange={(v) => setWant({ ...want, [w.key]: v })} label={<><span><strong>{w.title}</strong><span className="cis-s">{w.sub}</span></span></>} />
              ))}
            </div>
            <p className="cis-note">{STAYS_LOCAL}</p>
            <p className="cis-note">{sourceNote(cur ?? { id: 'chrome', name: 'Chrome', engine: 'chromium' })}</p>
            {weak && <Banner kind="warn">{t('This computer has no system keyring, so what you import is only lightly protected on disk: other programs running as you could read it.')}</Banner>}
            <div className="cis-act"><Button type="button" onClick={onClose} size="sm">{inline ? t('Skip for now') : t('Cancel')}</Button><Button type="button" disabled={!steps.length} onClick={() => void go()} variant="primary" size="sm">{t('Import')}</Button></div>
          </>
        )}
        {phase === 'run' && (
          <>
            <ul className="cis-steps" aria-label={t('Progress')}>
              {steps.map((s, i) => <li key={s.key} className={i < now ? 'done' : i === now ? 'now' : ''} aria-current={i === now ? 'step' : undefined}>{i < now ? <Icon name="check" size={12} /> : <span className="cis-dot" />}{i < now ? s.done : s.step}</li>)}
            </ul>
            <div className="cis-bar" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={now}><span style={{ '--p': Math.min(now + 0.5, steps.length) / Math.max(1, steps.length) } as CSSProperties} /></div>
            <p className="cis-note">{t('Only counts are kept in the log. Nothing here talks to a Bot or a model.')}</p>
          </>
        )}
        {phase === 'done' && res && (
          <>
            <div className="cis-tiles">{tiles(res.counts, res.want).map((t) => <div key={t.l}><strong>{t.n}</strong><span>{t.l}</span></div>)}</div>
            <p className="cis-line" role="status">{doneLine(res.counts, res.want)}</p>
            {res.note && <Banner kind="warn">{res.note}</Banner>}
            {res.skipped > 0 && <p className="cis-note">{t('{v0} cookies could not be read.', { v0: res.skipped.toLocaleString(localeTag()) })}</p>}
            <p className="cis-note">{t('Remove it any time in {browser}. Your {name} profile is not touched.', { browser: SETTINGS_PATHS.browser, name })}</p>
            <div className="cis-act">
              <button type="button" className={inline ? 'btn sm primary' : 'btn sm'} onClick={onClose}>{inline ? t('Continue') : t('Done')}</button>
              {!inline && res.want.bookmarks && <Button type="button" onClick={() => { onOpenFavorites?.(); onClose() }} variant="primary" size="sm">{t('Open my favorites')}</Button>}
            </div>
          </>
        )}
      </div>
  )
  if (inline) return <section className="cis cis-inline" aria-label={title}><h2 className="cis-title">{title}</h2>{body}</section>
  return <Modal title={title} onClose={onClose} size="sm" dismissable={phase !== 'run'}>{body}</Modal>
}
