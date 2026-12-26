import { SEARCH_ENGINES, SETTINGS_PATHS } from '@boathouse/protocol'
import type { BrowserSourceId, OwnerCounts, OwnerPeek, OwnerProfile, OwnerRunResult, OwnerSource, OwnerWant } from '@boathouse/protocol'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Icon } from '../../components/icons'
import { notifyError, useApp } from '../../context'
import { copyImported } from '../../lib/bookmarks'
import { useWebProfiles } from '../../lib/webProfiles'
import { Banner, Modal, Button, Checkbox } from '../../ui'
import { DEFAULT_WANT, doneLine, fmt, profileOption, SECRET_WANTS, sourceNote, stepsOf, STAYS_LOCAL, tiles, WANTS, WINDOWS } from './ownerLib'
import { t, tn } from '../../../../shared/i18n'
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
  const [at, setAt] = useState<keyof OwnerWant | 'save' | null>(null)
  const [res, setRes] = useState<(Extract<OwnerRunResult, { ok: true }> & { want: OwnerWant }) | null>(null)
  const [peek, setPeek] = useState<OwnerPeek | null>(null)
  const { settings, patchSettings } = useApp()
  const [err, setErr] = useState('')
  const [weak, setWeak] = useState(false) // Linux with no keyring: warn, and leave passwords unticked
  const picked = useRef(false) // the owner's own tick is never undone by the keyring answer arriving after it
  useEffect(() => { void api?.weakStorage?.().then((w) => { setWeak(w); if (w && !picked.current) setWant((x) => ({ ...x, passwords: false })) }).catch(() => {}) }, [api])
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
  useEffect(() => setPeek(null), [source, profile])
  if (!api) return null
  const cur = sources.find((x) => x.id === source)
  const name = cur?.name ?? 'Chrome'
  const named = web.list.some((x) => x.id === into)
  const chromium = !cur || cur.engine === 'chromium'
  /** What this browser and destination can bring: Firefox, Zen, Safari and a named profile take sign-ins only; Windows Chromium browsers give only bookmarks and history. */
  const can = (k: keyof OwnerWant): boolean => (!chromium || named ? k === 'cookies' : true) && !(WINDOWS && chromium && SECRET_WANTS.includes(k))
  const offered = WANTS.filter((w) => can(w.key))
  const eff: OwnerWant = { cookies: can('cookies') && want.cookies, passwords: can('passwords') && want.passwords, bookmarks: can('bookmarks') && want.bookmarks, history: can('history') && want.history }
  const steps = stepsOf(eff)
  const go = async () => {
    setPhase('run'); setErr(''); setAt(steps[0]?.key ?? null)
    const r = await api.run(profile, eff, source, named ? into : undefined).catch((e) => ({ ok: false as const, error: String(e?.message ?? e) }))
    if (!r.ok) { setErr(r.error); setPhase('pick'); return }
    if (eff.bookmarks && !r.failed?.includes('bookmarks')) await copyImported().catch(notifyError) // into the bar and manager now, not at the next launch
    setRes({ ...r, want: { ...eff } })
    setPhase('done'); onImported?.(r.counts)
  }
  const count = () => void api.peek?.(profile, source).then(setPeek).catch(notifyError)
  const engine = res?.searchEngine && res.searchEngine !== (settings.searchEngine ?? 'google') ? SEARCH_ENGINES.find((e) => e.id === res.searchEngine) : undefined
  const failed = res?.failed?.map((k) => WANTS.find((w) => w.key === k)!.title.toLowerCase()) ?? []
  /** A part that could not be read gets no tile: its count would be the old one. */
  const shown = (r: NonNullable<typeof res>): OwnerWant => Object.fromEntries(Object.entries(r.want).map(([k, v]) => [k, v && !r.failed?.includes(k as keyof OwnerWant)])) as unknown as OwnerWant
  const row = (w: (typeof WANTS)[number]) => (
    <Checkbox key={w.key} className="cis-want" checked={want[w.key]} onChange={(v) => { if (w.key === 'passwords') picked.current = true; setWant((x) => ({ ...x, [w.key]: v })) }} label={<><span><strong>{w.title}</strong>{peek?.[w.key] !== undefined && <span className="cis-n">{fmt(peek[w.key]!)}</span>}<span className="cis-s">{w.sub}</span></span></>} />
  )
  const title = phase === 'run' ? `Importing from ${name}` : phase === 'done' ? (failed.length ? `Partly imported from ${name}` : `Imported from ${name}`) : inline ? 'Bring your browser' : `Bring your ${name} into Tabs`
  const sub = phase === 'run' ? 'This takes a few seconds.' : phase === 'done' ? (res?.want.cookies && !failed.includes('sign-ins (cookies)') ? `You are signed in where you were in ${name}.` : 'Tabs is ready to use as your browser.') : inline ? 'Optional. Bring over your sign-ins, bookmarks and history, so Tabs is your browser too.' : 'Pick a profile and what to bring over.'
  const now = at === 'save' ? steps.length : Math.max(0, steps.findIndex((s) => s.key === at))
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
            {offered.some((w) => !SECRET_WANTS.includes(w.key)) && <div className="cis-wants">{offered.filter((w) => !SECRET_WANTS.includes(w.key)).map(row)}</div>}
            {offered.some((w) => SECRET_WANTS.includes(w.key)) && (
              <div className="cis-wants" role="group" aria-label={t('Sign-ins and passwords')}>
                <p className="cis-group">{t('Sign-ins and passwords')}</p>
                <p className="cis-note">{t('They stay on this computer, never in sync or backups. Untick what you do not want.')}</p>
                {offered.filter((w) => SECRET_WANTS.includes(w.key)).map(row)}
              </div>
            )}
            {api.peek && <Button type="button" size="sm" className="cis-count" onClick={count}>{t('Count what is there')}</Button>}
            <p className="cis-note">{t('Open tabs and extensions are not brought over.')}</p>
            <p className="cis-note">{STAYS_LOCAL}</p>
            <p className="cis-note">{sourceNote(cur ?? { id: 'chrome', name: 'Chrome', engine: 'chromium' })}</p>
            {weak && (eff.cookies || eff.passwords) && <Banner kind="warn">{t('This computer has no system keyring, so what you import is only lightly protected on disk: other programs running as you could read it.')}</Banner>}
            <div className="cis-act"><Button type="button" onClick={onClose} size="sm">{inline ? t('Skip for now') : t('Cancel')}</Button><Button type="button" disabled={!steps.length} onClick={() => void go()} variant="primary" size="sm">{t('Import')}</Button></div>
          </>
        )}
        {phase === 'run' && (
          <>
            <ul className="cis-steps" aria-label={t('Progress')}>
              {steps.map((s, i) => <li key={s.key} className={i < now ? 'done' : i === now ? 'now' : ''} aria-current={i === now ? 'step' : undefined}>{i < now ? <Icon name="check" size={12} /> : <span className="cis-dot" />}{i < now ? s.done : s.step}</li>)}
            </ul>
            <div className="cis-bar" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={now}><span style={{ '--p': Math.min(now + 0.5, steps.length) / Math.max(1, steps.length) } as CSSProperties} /></div>
            <p className="cis-note">{at === 'save' ? t('Saving…') : t('Only counts are kept in the log. Nothing here talks to a Bot or a model.')}</p>
            {api.cancel && at !== 'save' && <div className="cis-act"><Button type="button" size="sm" onClick={() => void api.cancel!()}>{t('Cancel')}</Button></div>}
          </>
        )}
        {phase === 'done' && res && (
          <>
            <div className="cis-tiles">{tiles(res.counts, shown(res)).map((t) => <div key={t.l}><strong>{t.n}</strong><span>{t.l}</span></div>)}</div>
            <p className="cis-line" role="status">{doneLine(res.counts, shown(res))}</p>
            {res.note && <Banner kind="warn">{res.note}</Banner>}
            {failed.length > 0 && <Banner kind="warn">{t('Could not read: {what}. Anything imported before was kept. Quit {name} and import again.', { what: failed.join(', '), name })}</Banner>}
            {!!res.unsupported && <Banner kind="warn">{tn(res.unsupported, '{n} sign-in is locked in a way Tabs cannot open. Sign in to that site here instead.', '{n} sign-ins are locked in a way Tabs cannot open. Sign in to those sites here instead.')}</Banner>}
            {res.skipped > (res.unsupported ?? 0) && <p className="cis-note">{t('{v0} cookies could not be read.', { v0: fmt(res.skipped - (res.unsupported ?? 0)) })}</p>}
            {engine && <div className="cis-engine"><span>{t('{name} searches with {engine}.', { name, engine: engine.label })}</span><Button type="button" size="sm" onClick={() => void patchSettings({ searchEngine: engine.id }).catch(notifyError)}>{t('Use {engine} here too', { engine: engine.label })}</Button></div>}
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
