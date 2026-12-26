import type { CustomTheme } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errText, type EnvThemeInfo, type OpenVsxHit } from '../api'
import { Button, Select, askConfirm } from '../ui'
import { t, t as tl } from '../../../shared/i18n'
import './theme-editor.css'

const SORTS = [{ value: 'downloads', get label() { return t('Most downloaded') } }, { value: 'rating', get label() { return t('Best rated') } }, { value: 'newest', get label() { return t('Newest') } }, { value: 'relevance', get label() { return t('Most relevant') } }]
const compact = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n))

/** The Open VSX extensions installed as custom themes, with their variants. */
export function collections(themes: readonly CustomTheme[]): Map<string, { version: string; url: string; variants: CustomTheme[] }> {
  const m = new Map<string, { version: string; url: string; variants: CustomTheme[] }>()
  for (const t of themes) {
    if (t.source?.kind !== 'openvsx') continue
    const c = m.get(t.source.ext) ?? { version: t.source.version, url: t.source.url, variants: [] }
    c.variants.push(t)
    m.set(t.source.ext, c)
  }
  return m
}

/**
 * Search community themes: VS Code theme extensions on Open VSX (open-vsx.org; only this search and the chosen extension's files are fetched, through the server).
 * Browse Popular, sort, then Install or Update. One extension installs as a collection of variants; each is picked or removed like any custom theme.
 */
export function CommunityThemes({ themes, onChange }: { themes: CustomTheme[]; onChange: (next: CustomTheme[]) => void }) {
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('downloads')
  const [hits, setHits] = useState<OpenVsxHit[] | null>(null)
  const [total, setTotal] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const seq = useRef(0)
  const [all, setAll] = useState(false) // a few until asked: the full list pushed the rest of Appearance far down
  const installed = collections(themes)
  const search = useCallback(async (query: string, by: string, offset = 0): Promise<void> => {
    const n = ++seq.current
    setErr(null); setBusy('search')
    try {
      const r = await api.openVsxSearch(query, by, offset)
      if (n !== seq.current) return
      setHits((cur) => (offset ? [...(cur ?? []), ...r.items] : r.items)); setTotal(r.total)
    } catch (e) { if (n === seq.current) setErr(errText(e)) } finally { if (n === seq.current) setBusy(null) }
  }, [])
  const install = async (h: OpenVsxHit): Promise<void> => {
    setErr(null); setNote(null); setBusy(h.ext)
    try {
      const r = await api.openVsxInstall(h.ext)
      setNote(`${h.name} ${r.version}: ${r.ids.length} theme${r.ids.length === 1 ? '' : 's'} added${r.skipped.length ? `. Skipped: ${r.skipped.join('; ')}` : ''}.`)
    } catch (e) { setErr(errText(e)) } finally { setBusy(null) }
  }
  const removeAll = async (ext: string): Promise<void> => {
    if (await askConfirm({ title: `Remove ${ext}?`, body: 'Every theme from this extension is deleted.', confirmLabel: t('Remove'), danger: true })) onChange(themes.filter((t) => !(t.source?.kind === 'openvsx' && t.source.ext === ext)))
  }
  useEffect(() => { if (hits === null) void search('', sort) }, []) // eslint-disable-line react-hooks/exhaustive-deps -- Popular on first show
  return (
    <div className="te-list">
      <form className="te-search" role="search" onSubmit={(e) => { e.preventDefault(); void search(q, sort) }}>
        <input className="input" type="search" aria-label={t('Search community themes')} value={q} placeholder={t('Search community themes')} onChange={(e) => setQ(e.target.value)} />
        <Select label={t('Sort by')} value={sort} options={SORTS} onChange={(v) => { setSort(v); void search(q, v) }} />
        <Button variant="secondary" size="sm" type="submit" disabled={busy === 'search'}>{t('Search')}</Button>
      </form>
      {err && <p className="hint te-err" role="alert">{err}</p>}
      {note && <p className="hint" role="status">{note}</p>}
      {(all ? hits : hits?.slice(0, 4))?.map((h) => {
        const have = installed.get(h.ext)
        const stale = have && have.version !== h.version
        return (
          <div key={h.ext} className="te-item te-hit">
            <span className="te-name">{h.name}<span className="hint"> {t('{ext} · {v1} installs{v2}{v3}', { ext: h.ext, v1: compact(h.downloads), v2: h.ratings ? ` · ${h.rating.toFixed(1)} (${h.ratings})` : '', v3: h.description ? ` · ${h.description}` : '' })}</span></span>
            <a className="hint" href={h.url} target="_blank" rel="noreferrer">{t('Source')}</a>
            <Button variant={have && !stale ? 'ghost' : 'secondary'} size="sm" disabled={busy === h.ext || (!!have && !stale)} onClick={() => void install(h)}>{busy === h.ext ? t('Installing') : have ? (stale ? t('Update') : t('Installed')) : t('Install')}</Button>
          </div>
        )
      })}
      {hits && !hits.length && !busy && <p className="hint">{t('Nothing matched. Try another word.')}</p>}
      {hits && (all ? hits.length < total : hits.length > 4) && <Button variant="ghost" size="sm" disabled={busy === 'search'} onClick={() => (all ? void search(q, sort, hits.length) : setAll(true))}>{t('Show more')}</Button>}
      {installed.size > 0 && <h3 className="te-sub">{t('Installed collections')}</h3>}
      {[...installed].map(([ext, c]) => (
        <div key={ext} className="te-item">
          <span className="te-name">{ext}<span className="hint"> {c.version} · {c.variants.map((v) => v.label).join(', ')}</span></span>
          <a className="hint" href={c.url} target="_blank" rel="noreferrer">{t('Source')}</a>
          <Button variant="ghost" size="sm" icon="trash" aria-label={`Remove ${ext}`} onClick={() => void removeAll(ext)} />
        </div>
      ))}
    </div>
  )
}

/**
 * Themes published from this computer's themes folder (`tabs theme`, or a Bot's restyle with your approval). Follow keeps a copy that `tabs theme set` refreshes;
 * Duplicate makes a copy that is yours. Only Use switches your theme.
 */
export function EnvironmentThemes({ themes }: { themes: CustomTheme[] }) {
  const [info, setInfo] = useState<{ current: { id: string } | null; themes: EnvThemeInfo[] } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => { api.envThemes().then(setInfo, (e) => setErr(errText(e))) }, [])
  useEffect(load, [load, themes.length])
  const act = async (id: string, follow: boolean, pick: boolean): Promise<void> => {
    setErr(null); setBusy(true)
    try { await api.envThemeAdd(id, follow, pick) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  if (!info) return <p className="hint">{err ?? t('Loading')}</p>
  return (
    <div className="te-list">
      {err && <p className="hint te-err" role="alert">{err}</p>}
      {!info.themes.length && <p className="hint">{t('No themes yet. Put a theme file in the themes folder of your data folder, or run `tabs theme set theme.json`.')}</p>}
      {info.themes.map((t) => {
        const mine = themes.some((c) => c.source?.kind === 'env' && c.source.id === t.id)
        return (
          <div key={t.id} className="te-item">
            <span className="te-name">{t.name}<span className="hint"> {t.error ? `can't be read: ${t.error}` : `${t.base}${t.image ? ' · background image' : ''}${info.current?.id === t.id ? ' · default' : ''}${mine ? ' · followed' : ''}`}</span></span>
            {!t.error && <>
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => void act(t.id, true, true)}>{tl('Use')}</Button>
              <Button variant="ghost" size="sm" disabled={busy || mine} onClick={() => void act(t.id, true, false)}>{tl('Follow')}</Button>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => void act(t.id, false, false)}>{tl('Duplicate')}</Button>
            </>}
          </div>
        )
      })}
    </div>
  )
}
